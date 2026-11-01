import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index";
import { issueSession } from "../src/session";
import { fixture, jpeg, mockGraph, NOW } from "./autopublish-helpers";
import * as jobs from "../src/db/autopublish-store";
import { encryptToken, decryptToken, requiredScopes, publishToMeta, buildMetaAuthorizeUrl, exchangeMetaCodeForToken, fetchMetaAccounts } from "../src/meta/connector";
import { mediaUrls, saveMedia, jpegDimensions } from "../src/autopublish/media";
import { LocalD1Database } from "./sqlite-local.cjs";
import { safeApi } from "../src/http";
import { handleAutopublishApi } from "../src/autopublish/routes";
import { runAutoPublish } from "../src/autopublish/runner";
import * as marketing from "../src/db/store";
const origin = "https://office.test";
async function api() {
  const f = await fixture();
  const env = { ...f.env, SESSION_SECRET: "synthetic-session-secret", AUTOPUBLISH_ENABLED: "false" };
  const session = await issueSession({ secret: env.SESSION_SECRET, githubId: f.st.ownerId, login: "test", ttlSeconds: 3600 });
  const cookie = `ldev_session=${session.token}`;
  const context = { waitUntil() {}, passThroughOnException() {} } as ExecutionContext;
  const csrfResponse = await worker.fetch(new Request(`${origin}/api/auth/csrf`, { headers: { cookie, origin } }), env, context);
  const csrf = (await csrfResponse.json() as any).token;
  const call = (path: string, body?: unknown, method = body === undefined ? "GET" : "POST", headers: Record<string, string> = {}) => worker.fetch(new Request(`${origin}${path.startsWith("/api/") ? path : `/api/v1/autopublish${path}`}`, {
    method, headers: { cookie: `${cookie}; ldev_csrf=${csrf}`, origin, "x-lindev-csrf": csrf, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
  }), env, context);
  return { ...f, env, call, context };
}

test("real Worker routes enforce session, CSRF and payload validation; media capability only exposes JPEG", async () => {
  const { env, call, st, media, context } = await api();
  assert.equal((await worker.fetch(new Request(`${origin}/api/v1/autopublish/jobs`), env, context)).status, 401);
  assert.equal((await call("/jobs", {}, "POST", { "x-lindev-csrf": "wrong" })).status, 403);
  assert.equal((await call("/jobs", null)).status, 400);
  assert.equal((await call("/schedule", { monday: "post" })).status, 400);
  assert.equal((await call("/connections", { platform: "unknown" })).status, 400);
  assert.equal((await call("/publish-now", { jobId: "job" })).status, 409);
  const listed = await (await call("/connections")).text();
  assert.ok(!listed.includes("synthetic-page-token")); assert.ok(!listed.includes("tokenEncrypted"));
  const urls = await mediaUrls(st, [media.id], env, false);
  const publicFile = await worker.fetch(new Request(urls[0]), env, context);
  assert.equal(publicFile.status, 200); assert.equal(publicFile.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await publicFile.arrayBuffer()), jpeg);
  assert.equal((await worker.fetch(new Request(urls[0].split("?")[0]), env, context)).status, 404);
  assert.equal((await worker.fetch(new Request(urls[0], { method: "POST" }), env, context)).status, 404);
  assert.equal((await call("/media", { base64: Buffer.from("<svg>not a jpeg</svg>").toString("base64") })).status, 400);
  assert.deepEqual(jpegDimensions(jpeg), { width: 1080, height: 1350 });
  assert.throws(() => jpegDimensions(jpeg.subarray(0, -2)));
  assert.equal((await saveMedia(st, jpeg.toString("base64"))).id, media.id);
  await assert.rejects(mediaUrls({ ...st, ownerId: "other" }, [media.id], env, false));
});

test("job API persists full payload, collision-resistant identity and cancellation audit", async () => {
  const { env, call, st, media } = await api();
  const date = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const schedule = Object.fromEntries(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map(d => [d, ["post", "carousel"]]));
  await call("/schedule", schedule);
  const body = { platform: "facebook", contentType: "post", scheduledDate: date, caption: "Texto preservado " + "á".repeat(90), connectionId: "facebook_page", mediaIds: [media.id] };
  const res = await call("/jobs", body); assert.equal(res.status, 201, await res.clone().text());
  const id = (await res.json() as any).id;
  const job = (await jobs.getAutoPublishJob(st, id))!.record;
  assert.equal(job.caption, body.caption); assert.deepEqual(job.mediaIds, [media.id]); assert.equal(job.scheduledAt, `${date}T17:00:00.000Z`);
  const duplicates = await Promise.all([call("/jobs", body), call("/jobs", body)]); assert.ok(duplicates.every(r => r.status === 409));
  assert.equal((await call("/jobs", { ...body, caption: body.caption + "texto distinto" })).status, 201);
  assert.equal((await call("/jobs", { ...body, contentType: "reel" })).status, 400);
  assert.equal((await call(`/jobs/${id}`, undefined, "DELETE")).status, 200);
  assert.equal((await jobs.getAutoPublishJob(st, id))!.record.status, "cancelled");
  assert.equal((await jobs.jobEvents(st, id))[0].status, "cancelled");
  assert.equal((await jobs.listAutoPublishJobs({ ...st, ownerId: "other" })).length, 0);
});

test("OAuth state is owner-bound, one-use, expiry checked; page selection encrypts tokens", async () => {
  const { call, env, st } = await api();
  const start = await call("/connections", { platform: "instagram", clientId: "attacker", redirectUri: "https://attacker.test" });
  assert.equal(start.status, 200);
  const { state, authorizeUrl } = await start.json() as any;
  assert.equal(new URL(authorizeUrl).searchParams.get("client_id"), "123");
  assert.equal(new URL(authorizeUrl).searchParams.get("redirect_uri"), `${origin}/api/v1/autopublish/connections/callback`);
  // Unified Login: config_id replaces scope; permissions come from the Meta login configuration.
  assert.equal(new URL(authorizeUrl).searchParams.get("config_id"), "987654321");
  assert.equal(new URL(authorizeUrl).searchParams.get("scope"), null);
  // Legacy Facebook Login: scope requested inline when no config_id is configured.
  const legacy = buildMetaAuthorizeUrl({ clientId: "123", redirectUri: `${origin}/callback`, state: "s", platform: "facebook" });
  assert.equal(new URL(legacy).searchParams.get("scope"), "pages_read_engagement,pages_manage_posts,pages_show_list");
  assert.equal(new URL(legacy).searchParams.get("config_id"), null);
  const original = globalThis.fetch; let exchanges = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input)); assert.equal(url.hostname, "graph.facebook.com");
    if (url.pathname.endsWith("/oauth/access_token")) { exchanges++; return Response.json({ access_token: "synthetic-user-token", expires_in: 3600 }); }
    if (url.pathname.endsWith("/me") && url.searchParams.get("fields") === "client_business_id") return Response.json({ id: "app-scoped-id", name: "Usuario de prueba" });
    if (url.pathname.endsWith("/me/permissions")) return Response.json({ data: requiredScopes("instagram").map(permission => ({ permission, status: "granted" })) });
    if (url.pathname.endsWith("/me/accounts")) return Response.json({ data: [{ id: "authorized", name: "Test Page", access_token: "sensitive-page-token", tasks: ["CREATE_CONTENT"], instagram_business_account: { id: "ig", account_type: "BUSINESS" } }] });
    throw new Error("Unexpected network");
  };
  try {
    const foreign = new Request(`${origin}/api/v1/autopublish/connections/callback?state=${state}&code=synthetic`);
    const other = await safeApi(() => handleAutopublishApi(foreign, new URL(foreign.url), { id: "other", login: "other" }, env));
    assert.equal(other.status, 400); assert.equal(exchanges, 0);
    const callback = await call(`/connections/callback?state=${state}&code=synthetic`);
    assert.equal(callback.status, 303); assert.equal(exchanges, 2);
    const ticket = new URL(callback.headers.get("location")!, origin).searchParams.get("meta_ticket");
    const pending = await call(`/connections/pending?ticket=${ticket}`); assert.equal(pending.status, 200);
    const text = await pending.text(); assert.ok(text.includes("Test Page")); assert.ok(!text.includes("sensitive-page-token"));
    assert.equal((await call("/connections/complete", { ticket, pageId: "unauthorized" })).status, 400);
    assert.equal((await call("/connections/complete", { ticket, pageId: "authorized" })).status, 200);
    assert.equal((await call("/connections/complete", { ticket, pageId: "authorized" })).status, 400);
    const connection = (await jobs.getMetaConnection(st, "instagram_authorized", "instagram"))!.record;
    assert.equal(await decryptToken(env.META_ENCRYPTION_SECRET!, connection.tokenEncrypted), "sensitive-page-token");
    assert.ok(!connection.tokenEncrypted.includes("sensitive-page-token"));
    assert.equal((await call(`/connections/callback?state=${state}&code=synthetic`)).status, 400); assert.equal(exchanges, 2);
    const expired = await (await call("/connections", { platform: "facebook" })).json() as any;
    await st.db.prepare("UPDATE auto_publish_oauth SET expires_at = 0 WHERE state = ?").bind(expired.state).run();
    assert.equal((await call(`/connections/callback?state=${expired.state}&code=synthetic`)).status, 400);
  } finally { globalThis.fetch = original; }
});

test("Unified Login SUAT: no fb_exchange_token, delegated page token, permissions via debug_token", async () => {
  const { call, st, env } = await api();
  const start = await call("/connections", { platform: "facebook" });
  const { state } = await start.json() as any;
  const original = globalThis.fetch;
  let exchanges = 0, permissionCalls = 0, debugCalls = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input)); assert.equal(url.hostname, "graph.facebook.com");
    if (url.pathname.endsWith("/oauth/access_token")) { exchanges++; return Response.json({ access_token: "synthetic-suat-token" }); }
    if (url.pathname.endsWith("/me") && url.searchParams.get("fields") === "client_business_id") return Response.json({ client_business_id: "biz-999", id: "su" });
    if (url.pathname.endsWith("/me/permissions")) { permissionCalls++; return Response.json({ error: { code: 190, message: "not applicable" } }, { status: 400 }); }
    if (url.pathname.endsWith("/debug_token")) {
      debugCalls++;
      assert.equal(url.searchParams.get("input_token"), "synthetic-suat-token");
      assert.equal((init?.headers as Record<string, string>).authorization, "Bearer 123|synthetic-app-secret", "debug_token uses the app access token");
      return Response.json({ data: { is_valid: true, app_id: "123", scopes: requiredScopes("facebook") } });
    }
    if (url.pathname.endsWith("/me/accounts")) {
      assert.equal((init?.headers as Record<string, string>).authorization, "Bearer synthetic-suat-token");
      return Response.json({ data: [{ id: "lindev-page", name: "LinDev AI Studio", tasks: ["CREATE_CONTENT"], instagram_business_account: { id: "ig-lindev", account_type: "BUSINESS" } }] });
    }
    throw new Error(`Unexpected network ${url.pathname}`);
  };
  try {
    const callback = await call(`/connections/callback?state=${state}&code=synthetic`);
    assert.equal(callback.status, 303, await callback.clone().text());
    assert.equal(exchanges, 1, "SUAT tokens must NOT be extended via fb_exchange_token");
    assert.equal(permissionCalls, 1, "SUAT: me/permissions attempted once, then fallback");
    assert.ok(debugCalls >= 1, "permissions verified via debug_token");
    const ticket = new URL(callback.headers.get("location")!, origin).searchParams.get("meta_ticket");
    const complete = await call("/connections/complete", { ticket, pageId: "lindev-page" });
    assert.equal(complete.status, 200, await complete.clone().text());
    const connection = (await jobs.getMetaConnection(st, "facebook_lindev-page", "facebook"))!.record;
    assert.equal(await decryptToken(env.META_ENCRYPTION_SECRET!, connection.tokenEncrypted), "synthetic-suat-token");
    assert.equal(connection.tokenSystemUser, true);
    assert.equal(connection.tokenExpiresAt, undefined);
    const listed = await (await call("/connections")).json() as any;
    const view = listed.connections.find((c: any) => c.id === "facebook_lindev-page");
    assert.equal(view.connected, true, "SUAT has no expiry; connection stays valid");
    assert.equal(view.tokenExpiresSoon, false);
  } finally { globalThis.fetch = original; }
});

function page(id: string) { return { id, name: `Page ${id}`, access_token: `pt-secret-${id}`, tasks: ["CREATE_CONTENT"] }; }

test("me/accounts follows cursors.after across pages without paging.next", async () => {
  const original = globalThis.fetch; const seenUrls: string[] = [];
  globalThis.fetch = async input => {
    const url = new URL(String(input)); seenUrls.push(`${url.pathname}${url.search}`);
    if (!url.searchParams.has("after")) return Response.json({ data: [page("p1"), page("p2")], paging: { cursors: { after: "cursor-2" } } });
    return Response.json({ data: [page("p3")] });
  };
  try {
    const result = await fetchMetaAccounts({ accessToken: "user-token" });
    assert.equal(result.ok, true);
    assert.equal(result.pages.map(p => p.id).join(","), "p1,p2,p3");
  } finally { globalThis.fetch = original; }
  assert.equal(seenUrls.length, 2);
  assert.equal(new URL(`https://graph.facebook.com${seenUrls[0]}`).pathname, "/v25.0/me/accounts");
  assert.equal(new URL(`https://graph.facebook.com${seenUrls[1]}`).searchParams.get("after"), "cursor-2");
  assert.ok(seenUrls.every(u => u.includes("fields=id%2Cname") && u.includes("limit=100")), "fields and limit on every page request");
});

test("me/accounts falls back to validated paging.next cursor when cursors are absent (version-mismatched link)", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input)); calls++;
    if (calls === 1) return Response.json({ data: [page("a")], paging: { next: `https://graph.facebook.com/v23.0/me/accounts?limit=100&after=a2` } });
    assert.equal(url.hostname, "graph.facebook.com"); assert.equal(url.pathname, "/v25.0/me/accounts");
    return Response.json({ data: [page("b")] });
  };
  try {
    const result = await fetchMetaAccounts({ accessToken: "user-token" });
    assert.equal(result.ok, true);
    assert.equal(result.pages.map(p => p.id).join(","), "a,b");
  } finally { globalThis.fetch = original; }
});

test("me/accounts rejects off-host paging.next links: no fetch beyond graph.facebook.com", async () => {
  const original = globalThis.fetch; const originalLog = console.log; const lines: string[] = [];
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  let foreignFetches = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.hostname !== "graph.facebook.com") { foreignFetches++; return Response.json({}); }
    return Response.json({ data: [page("a")], paging: { next: "https://evil.example.com/me/accounts?token=leaked" } });
  };
  try {
    const result = await fetchMetaAccounts({ accessToken: "user-token" });
    assert.equal(result.ok, false);
    assert.equal(foreignFetches, 0, "never follows a foreign paging link");
  } finally { globalThis.fetch = original; console.log = originalLog; }
  const diags = lines.filter(l => l.includes("autopublish-oauth")).map(l => JSON.parse(l) as any);
  assert.ok(diags.some(d => d.detail === "paging_link_rejected"), "rejected link recorded");
  assert.ok(!lines.join(" ").includes("leaked") && !lines.join(" ").includes("evil.example.com"), "rejected link URL never logged");
});

test("me/accounts second page survives TypeError via minimal transport", async () => {
  const original = globalThis.fetch; const originalLog = console.log; const lines: string[] = [];
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  let callCount = 0, minimalRecoveries = 0;
  globalThis.fetch = async(input, init) => {
    callCount++;
    // From the second page on, the runtime rejects the full request init (not a network fault).
    if (callCount > 1 && init && "signal" in init && init.signal) { const e = new TypeError("init rejected"); throw e; }
    else if (callCount > 1) minimalRecoveries++;
    const url = new URL(String(input));
    if (!url.searchParams.has("after")) return Response.json({ data: [page("p1")], paging: { cursors: { after: "c2" } } });
    return Response.json({ data: [page("p2")] });
  };
  try {
    const result = await fetchMetaAccounts({ accessToken: "user-token" });
    assert.equal(result.ok, true);
    assert.equal(result.pages.map(p => p.id).join(","), "p1,p2");
    assert.ok(minimalRecoveries >= 1);
  } finally { globalThis.fetch = original; console.log = originalLog; }
  const diags = lines.filter(l => l.includes("autopublish-oauth")).map(l => JSON.parse(l) as any);
  assert.ok(diags.some(d => d.stage === "accounts_paging" && d.detail === "transport_error" && d.errorName === "TypeError"));
  assert.ok(diags.some(d => d.stage === "accounts_paging_minimal" && d.detail === "minimal_fetch_recovered"), "paging call recovered on minimal transport");
});

test("transport_error self-heals: minimal fetch (no signal/redirect) recovers the exchange", async () => {
  const { call } = await api();
  const start = await call("/connections", { platform: "facebook" });
  const { state } = await start.json() as any;
  const original = globalThis.fetch; const originalLog = console.log; const lines: string[] = [];
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  let noisyAttempts = 0, minimalAttempts = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (!url.pathname.endsWith("/oauth/access_token") && !url.pathname.endsWith("/me/permissions") && !url.pathname.endsWith("/me/accounts") && !url.pathname.endsWith("/me")) throw new Error(`Unexpected network ${url.pathname}`);
    if (url.pathname.endsWith("/oauth/access_token")) {
      if (init && "signal" in init && init.signal) {
        noisyAttempts++;
        // Simulate a runtime that rejects a fetch init option (not a network fault).
        const rejection = new TypeError("fetch init rejected"); rejection.name = "TypeError"; throw rejection;
      }
      minimalAttempts++;
      if (url.searchParams.get("grant_type") === "fb_exchange_token") return Response.json({ access_token: "user-long", expires_in: 5184000 });
      return Response.json({ access_token: "user-short-ok", expires_in: 3600 });
    }
    if (url.pathname.endsWith("/me")) return Response.json({});
    if (url.pathname.endsWith("/me/permissions")) return Response.json({ data: requiredScopes("facebook").map(permission => ({ permission, status: "granted" })) });
    return Response.json({ data: [{ id: "p-ok", name: "Page", access_token: "pt", tasks: ["CREATE_CONTENT"] }] });
  };
  try {
    const res = await call(`/connections/callback?state=${state}&code=secret-code-value`);
    assert.equal(res.status, 303, await res.clone().text());
    assert.equal(noisyAttempts, 2, "code exchange and fb_exchange_token hit the noisy transport");
    assert.ok(minimalAttempts >= 2, "minimal transport recovered the exchanges");
  } finally { globalThis.fetch = original; console.log = originalLog; }
  const diags = lines.filter(l => l.includes("autopublish-oauth")).map(l => JSON.parse(l) as any);
  const noisy = diags.filter(d => d.detail === "transport_error");
  assert.ok(noisy.length >= 2 && noisy.every(d => d.errorName === "TypeError"), "original exception name logged, no message");
  assert.ok(diags.filter(d => d.detail === "minimal_fetch_recovered").length >= 2, "recovery recorded");
  assert.ok(!lines.join(" ").includes("secret-code-value") && !lines.join(" ").includes(state), "no secrets in diagnostics");
});

test("SUAT /me/accounts code 100: probe ladder isolates the incompatible field and proceeds", async () => {
  const original = globalThis.fetch; const originalLog = console.log; const lines: string[] = [];
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  const urls: string[] = [];
  globalThis.fetch = async input => {
    const url = new URL(String(input)); urls.push(`${url.pathname}?${url.searchParams}`);
    if (url.pathname.endsWith("/me")) return Response.json({ id: "sys", metadata: { type: "SystemUser" } });
    if (url.pathname.endsWith("/me/accounts") || url.pathname.endsWith("/me/assigned_pages")) {
      const fields = url.searchParams.get("fields") ?? "";
      if (fields.includes("access_token")) return Response.json({ error: { code: 100, error_subcode: 2102006 } }, { status: 400 });
      return Response.json({ data: [{ id: "lindev-page", name: "LinDev AI Studio", tasks: ["CREATE_CONTENT"], instagram_business_account: { id: "ig-1", account_type: "BUSINESS" } }] });
    }
    throw new Error(`Unexpected network ${url.pathname}`);
  };
  try {
    const result = await fetchMetaAccounts({ accessToken: "suat-token" });
    assert.equal(result.ok, true);
    assert.deepEqual(result.pages.map(p => p.id), ["lindev-page"]);
  } finally { globalThis.fetch = original; console.log = originalLog; }
  const diags = lines.filter(l => l.includes("autopublish-oauth")).map(l => JSON.parse(l) as any);
  assert.ok(diags.some(d => d.stage === "accounts" && d.detail === "meta_rejected" && d.metaErrorCode === 100 && d.metaErrorSubcode === 2102006), "code+subcode of the original failure");
  assert.ok(diags.some(d => d.stage === "accounts_node_type" && d.detail === "type:SystemUser"), "node type probed");
  assert.ok(diags.some(d => d.stage === "accounts_probe" && d.detail === "minimal_ok|path:me/accounts"), "minimal fields work");
  assert.ok(diags.some(d => d.stage === "accounts_field_probe" && d.detail === "accepted:tasks"), "tasks accepted");
  assert.ok(diags.some(d => d.stage === "accounts_field_probe" && d.detail === "rejected:access_token"), "access_token field isolated as the failure");
  assert.ok(diags.some(d => d.stage === "accounts" && d.detail === "fallback_route|path:me/accounts"), "same route reused with compatible fields");
  // instagram_business_account is accepted after access_token was rejected.
  assert.ok(diags.some(d => d.stage === "accounts_field_probe" && d.detail?.startsWith("accepted:instagram")), "page fields end with the compatible set");
  const lastCallPath = urls[urls.length - 1];
  assert.ok(!lastCallPath.includes("access_token"), "final request omits the rejected field");
  assert.ok(!lines.join(" ").includes("suat-token") && !lines.join(" ").includes("lindev-page") && !lines.join(" ").includes("ig-1"), "no token or asset ids in diagnostics");
});

test("SUAT: /me/accounts unsupported entirely resolves to /me/assigned_pages for designated assets", async () => {
  const original = globalThis.fetch; const originalLog = console.log; const lines: string[] = [];
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  let assignedCalls = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/me")) return Response.json({ id: "sys", metadata: { type: "SystemUser" } });
    if (url.pathname.endsWith("/me/accounts")) return Response.json({ error: { code: 100, error_subcode: 3345020 } }, { status: 400 });
    if (url.pathname.endsWith("/me/assigned_pages")) {
      assignedCalls++;
      if (!url.searchParams.has("after")) return Response.json({ data: [{ id: "assigned-1", name: "ASigned", tasks: ["CREATE_CONTENT"], instagram_business_account: { id: "ig-as", account_type: "BUSINESS" } }], paging: { cursors: { after: "c2" } } });
      return Response.json({ data: [{ id: "assigned-2", name: "P2", tasks: ["CREATE_CONTENT"] }] });
    }
    throw new Error(`Unexpected network ${url.pathname}`);
  };
  try {
    const result = await fetchMetaAccounts({ accessToken: "suat-token" });
    assert.equal(result.ok, true);
    assert.deepEqual(result.pages.map(p => p.id), ["assigned-1", "assigned-2"], "assigned_pages paginated via validated cursor");
  } finally { globalThis.fetch = original; console.log = originalLog; }
  const diags = lines.filter(l => l.includes("autopublish-oauth")).map(l => JSON.parse(l) as any);
  assert.ok(diags.some(d => d.stage === "accounts_probe" && d.detail === "minimal_rejected|path:me/accounts"));
  assert.ok(diags.some(d => d.stage === "accounts_probe" && d.detail === "minimal_ok|path:me/assigned_pages"));
  assert.ok(diags.some(d => d.stage === "accounts" && d.detail === "fallback_route|path:me/assigned_pages"));
  assert.ok(diags.some(d => d.stage === "accounts_paging" && d.detail === "meta_rejected") === false, "paging itself must not be rejected");
  assert.ok(assignedCalls >= 2);
  assert.ok(!lines.join(" ").includes("assigned-1") && !lines.join(" ").includes("ig-as"), "no asset ids leaked");
});

test("SUAT: flat instagram_business_account accepted first try; account_type probed on the IG node separately", async () => {
  const original = globalThis.fetch; const originalLog = console.log; const lines: string[] = [];
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  let firstFields = "", probeCalls = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/me/accounts")) {
      if (!firstFields) firstFields = url.searchParams.get("fields") ?? "";
      return Response.json({ data: [{ id: "p-ig", name: "Con IG", access_token: "pt", tasks: ["CREATE_CONTENT"], instagram_business_account: { id: "ig-node" } }] });
    }
    if (url.pathname.endsWith("/ig-node") && url.searchParams.has("fields")) { probeCalls++; return Response.json({ account_type: "PROFESIONAL" }); }
    throw new Error(`Unexpected network ${url.pathname}`);
  };
  try {
    const result = await fetchMetaAccounts({ accessToken: "suat-token" });
    assert.equal(result.ok, true);
    assert.equal(result.igLinkRejected, false);
    assert.equal(result.pages[0]?.instagram_business_account?.account_type, "PROFESIONAL", "account_type confirmed on the IG node");
    assert.ok(firstFields.includes("instagram_business_account") && !firstFields.includes("{"), "flat field, no nested subfield syntax");
    assert.equal(probeCalls, 1, "account_type read from the Instagram node, not the accounts query");
  } finally { globalThis.fetch = original; console.log = originalLog; }
  const diags = lines.filter(l => l.includes("autopublish-oauth")).map(l => JSON.parse(l) as any);
  assert.ok(diags.some(d => d.stage === "ig_account_type_probe" && d.detail === "ok:1|rejected:0"));
  assert.ok(diags.every(d => d.stage !== "accounts_probe"), "no ladder on the accepted flat field set");
  assert.ok(!lines.join(" ").includes("pt") && !lines.join(" ").includes("ig-node"), "no token or asset ids in diagnostics");
});

test("SUAT: IG account_type probe failure never blocks page discovery or linking", async () => {
  const original = globalThis.fetch; const originalLog = console.log; const lines: string[] = [];
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/me/accounts")) return Response.json({ data: [{ id: "p-ig", name: "Con IG", access_token: "pt", tasks: ["CREATE_CONTENT"], instagram_business_account: { id: "ig-node" } }] });
    if (url.pathname.endsWith("/ig-node") && url.searchParams.has("fields")) return Response.json({ error: { code: 100, error_subcode: 2102006 } }, { status: 400 });
    throw new Error(`Unexpected network ${url.pathname}`);
  };
  try {
    const result = await fetchMetaAccounts({ accessToken: "suat-token" });
    assert.equal(result.ok, true, "page still discovered with the IG link");
    assert.equal(result.pages[0]?.instagram_business_account?.account_type, undefined);
  } finally { globalThis.fetch = original; console.log = originalLog; }
  const diags = lines.filter(l => l.includes("autopublish-oauth")).map(l => JSON.parse(l) as any);
  assert.ok(diags.some(d => d.stage === "ig_account_type_probe" && d.detail === "ok:0|rejected:1"));
});

test("SUAT callback (instagram): linked page classified, connection completable with delegated account_type", async () => {
  const { call, st, env } = await api();
  const start = await call("/connections", { platform: "instagram" });
  const { state } = await start.json() as any;
  const original = globalThis.fetch; const originalLog = console.log; const lines: string[] = [];
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/oauth/access_token")) return Response.json({ access_token: "synthetic-suat-token-2" });
    if (url.pathname.endsWith("/me") && url.searchParams.get("fields") === "client_business_id") return Response.json({ client_business_id: "biz-2", id: "su" });
    if (url.pathname.endsWith("/me/permissions")) return Response.json({ error: { code: 190 } }, { status: 400 });
    if (url.pathname.endsWith("/debug_token")) return Response.json({ data: { is_valid: true, app_id: "123", scopes: requiredScopes("instagram") } });
    if (url.pathname.endsWith("/me/accounts")) return Response.json({ data: [{ id: "ig-page", name: "Página IG", access_token: "pt", tasks: ["CREATE_CONTENT"], instagram_business_account: { id: "ig-node-2" } }] });
    if (url.pathname.endsWith("/ig-node-2") && url.searchParams.has("fields")) return Response.json({ account_type: "PROFESIONAL" });
    throw new Error(`Unexpected network ${url.pathname}`);
  };
  try {
    const callback = await call(`/connections/callback?state=${state}&code=synthetic`);
    assert.equal(callback.status, 303, await callback.clone().text());
    const ticket = new URL(callback.headers.get("location")!, origin).searchParams.get("meta_ticket");
    const pending = await call(`/connections/pending?ticket=${ticket}`);
    assert.ok((await pending.text()).includes("ig-page"), "page with linked IG account is listed");
    const complete = await call("/connections/complete", { ticket, pageId: "ig-page" });
    assert.equal(complete.status, 200, await complete.clone().text());
    const connection = (await jobs.getMetaConnection(st, "instagram_ig-page", "instagram"))!.record;
    assert.equal(connection.instagramAccountId, "ig-node-2");
    assert.equal(connection.accountType, "PROFESIONAL");
    assert.equal(connection.tokenSystemUser, true);
  } finally { globalThis.fetch = original; console.log = originalLog; }
  const diags = lines.filter(l => l.includes("autopublish-oauth")).map(l => JSON.parse(l) as any);
  assert.ok(diags.some(d => d.stage === "accounts" && d.detail === `classification|linked:1|unlinked:0|link_rejected:0|no_publish:0|eligible:1`), "explicit linked classification");
});

test("SUAT callback (instagram): IG link query rejected by Meta is reported with the page never silently dropped", async () => {
  const { call } = await api();
  const start = await call("/connections", { platform: "instagram" });
  const { state } = await start.json() as any;
  const original = globalThis.fetch; const originalLog = console.log; const lines: string[] = [];
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  let ladderProbes = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/oauth/access_token")) return Response.json({ access_token: "synthetic-suat-token-3" });
    if (url.pathname.endsWith("/me") && url.searchParams.get("fields") === "client_business_id") return Response.json({ client_business_id: "biz-3", id: "su" });
    if (url.pathname.endsWith("/me/permissions")) return Response.json({ error: { code: 190 } }, { status: 400 });
    if (url.pathname.endsWith("/debug_token")) return Response.json({ data: { is_valid: true, app_id: "123", scopes: requiredScopes("instagram") } });
    if (url.pathname.endsWith("/me/accounts")) {
      const fields = url.searchParams.get("fields") ?? "";
      if (fields === "id,name") return Response.json({ data: [] });
      if (fields.includes("instagram_business_account")) { ladderProbes++; return Response.json({ error: { code: 100, error_subcode: 2102006 } }, { status: 400 }); }
      ladderProbes++;
      return Response.json({ data: [{ id: "p-fb", name: "Solo FB", access_token: "pt", tasks: ["CREATE_CONTENT"] }] });
    }
    throw new Error(`Unexpected network ${url.pathname}`);
  };
  try {
    const callback = await call(`/connections/callback?state=${state}&code=synthetic`);
    assert.equal(callback.status, 400);
    const body = await callback.json() as any;
    assert.ok(body.error.includes("vínculo rechazado por Meta 1"), "explicit rejection cause, no silent drop");
  } finally { globalThis.fetch = original; console.log = originalLog; }
  const diags = lines.filter(l => l.includes("autopublish-oauth")).map(l => JSON.parse(l) as any);
  assert.ok(diags.some(d => d.stage === "accounts_field_probe" && d.detail === "rejected:instagram_business_account"), "flat link field rejected by Meta");
  assert.ok(diags.some(d => d.stage === "accounts" && d.detail === `classification|linked:0|unlinked:0|link_rejected:1|no_publish:0|eligible:0`));
  assert.ok(diags.some(d => d.stage === "accounts" && d.detail === "no_eligible_pages|total:1"), "page counted, not vanished");
});

test("me/accounts cursors.after pagination remains untouched (no ladder without code 100)", async () => {
  const original = globalThis.fetch; const originalLog = console.log; const lines: string[] = [];
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  let calls = 0;
  globalThis.fetch = async input => {
    calls++;
    const url = new URL(String(input));
    if (!url.searchParams.has("after")) return Response.json({ data: [page("p1")], paging: { cursors: { after: "c2" } } });
    return Response.json({ data: [page("p2")] });
  };
  try {
    const result = await fetchMetaAccounts({ accessToken: "user-token" });
    assert.equal(result.ok, true);
    assert.equal(calls, 2, "exactly the two paginated requests, no probe ladder");
    const diags = lines.filter(l => l.includes("autopublish-oauth"));
    assert.equal(diags.length, 0, "no probes on the happy path");
  } finally { globalThis.fetch = original; console.log = originalLog; }
});

test("SUAT probe self-heals transport error and never passes a system user through fb_exchange_token", async () => {
  const original = globalThis.fetch; const originalLog = console.log; const lines: string[] = [];
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  let fbExchangeCalls = 0, probeMinimalRecovered = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/oauth/access_token")) {
      if (init && "signal" in init && init.signal) { const reject = new TypeError("init"); throw reject; }
      if (url.searchParams.get("grant_type") === "fb_exchange_token") { fbExchangeCalls++; return Response.json({ access_token: "wrong" }); }
      return Response.json({ access_token: "suat-short" });
    }
    if (url.pathname.endsWith("/me")) {
      if (init && "signal" in init && init.signal) { const reject = new TypeError("init"); throw reject; }
      probeMinimalRecovered++;
      return Response.json({ client_business_id: "biz-1", id: "su" });
    }
    throw new Error(`Unexpected network ${url.pathname}`);
  };
  try {
    const exchanged = await exchangeMetaCodeForToken({ code: "c", clientId: "1", clientSecret: "2", redirectUri: "https://x/y" });
    assert.equal(exchanged.ok, true);
    assert.equal(exchanged.systemUser, true, "SUAT detected through recovered probe");
    assert.equal(exchanged.accessToken, "suat-short");
    assert.equal(fbExchangeCalls, 0, "system user token must NOT reach fb_exchange_token");
    assert.ok(probeMinimalRecovered >= 1, "probe recovered on minimal transport");
  } finally { globalThis.fetch = original; console.log = originalLog; }
  const diags = lines.filter(l => l.includes("autopublish-oauth")).map(l => JSON.parse(l) as any);
  assert.ok(diags.some(d => d.stage === "token_type_probe" && d.detail === "transport_error" && d.errorName === "TypeError"));
  assert.ok(!diags.some(d => d.stage === "longlived_exchange"), "no long-lived extension for SUAT");
  assert.ok(!lines.join(" ").includes("suat-short") && !lines.join(" ").includes("biz-1"), "tokens and business ids never logged");
});

test("OAuth failure exposes only safe diagnostics: stages and Meta error codes, never secrets", async () => {  const { call } = await api();
  const start = await call("/connections", { platform: "facebook" });
  const { state } = await start.json() as any;
  const original = globalThis.fetch;
  const originalLog = console.log; const lines: string[] = [];
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/oauth/access_token")) return Response.json({ error: { code: 100, message: "invalid redirect" } }, { status: 400 });
    throw new Error(`Unexpected network ${url.pathname}`);
  };
  try {
    const res = await call(`/connections/callback?state=${state}&code=secret-code-value`);
    assert.equal(res.status, 400);
    const body = await res.json() as any;
    assert.equal(body.error, "No se pudo completar OAuth de Meta; vuelve a autorizar.");
    assert.ok(!body.error.includes("100") && !body.error.includes("redirect"), "browser never sees Meta internals");
  } finally { globalThis.fetch = original; console.log = originalLog; }
  const diags = lines.filter(l => l.includes("autopublish-oauth")).map(l => JSON.parse(l) as any);
  assert.ok(diags.some(d => d.stage === "state_check" && d.detail === "ok"));
  assert.equal(diags.find(d => d.stage === "code_exchange_with_redirect_uri")?.metaErrorCode, 100);
  assert.equal(diags.find(d => d.stage === "code_exchange_with_redirect_uri")?.httpStatus, 400);
  assert.ok(diags.some(d => d.stage === "code_exchange_without_redirect_uri" && d.metaErrorCode === 100));
  for (const d of diags) {
    assert.ok(!JSON.stringify(d).includes("secret-code-value"), "code never logged");
    assert.ok(!JSON.stringify(d).includes(state), "state never logged");
    assert.ok(!JSON.stringify(d).includes("synthetic-app-secret"), "secret never logged");
    const allowed = new Set(["diag", "stage", "detail", "httpStatus", "metaErrorCode"]);
    assert.ok(Object.keys(d).every(k => allowed.has(k)), `diagnostic keys are stage/category only: ${JSON.stringify(d)}`);
  }
});

test("Marketing references must remain approved and unchanged at delivery", async () => {
  const { st, env } = await fixture(); const mock = mockGraph();
  const record = (await jobs.getAutoPublishJob(st, "job"))!.record;
  await jobs.transitionJob(st, { ...record, contentId: "missing", designId: "missing", contentUpdatedAt: NOW }, "pending");
  try { await runAutoPublish(env, NOW); assert.equal(mock.calls.length, 0); assert.equal((await jobs.getAutoPublishJob(st, "job"))!.record.status, "failed"); }
  finally { mock.restore(); }
});

test("Instagram carousel uses is_carousel_item and parent CAROUSEL; FB uses attached photos, no link", async () => {
  const mock = mockGraph(); const checkpoints: unknown[] = [];
  try {
    const result = await publishToMeta({ config: { platform: "instagram", accessToken: "fixture", instagramAccountId: "ig" }, contentType: "carousel", caption: "Prueba", mediaUrls: ["https://office.test/1.jpg", "https://office.test/2.jpg"], checkpoint: async p => { checkpoints.push(structuredClone(p)); } });
    assert.equal(result.ok, true);
    const children = mock.calls.filter(c => c.body?.is_carousel_item);
    assert.equal(children.length, 2); assert.ok(children.every(c => c.body.media_type !== "CAROUSEL_ITEM"));
    const parent = mock.calls.find(c => c.body?.media_type === "CAROUSEL"); assert.deepEqual(parent?.body.children, ["container-1", "container-2"]);
    assert.ok(checkpoints.some((c: any) => c.publishStarted));
  } finally { mock.restore(); }
});
test("unsupported reels / Facebook stories cannot silently become feed posts; IG stories require Business", async () => {
  const mock = mockGraph();
  try {
    for (const [platform, contentType] of [["instagram", "reel"], ["facebook", "historia"]] as const) {
      const result = await publishToMeta({ config: { platform, accessToken: "fixture", pageId: "page", instagramAccountId: "ig" }, contentType, caption: "test", mediaUrls: ["https://office.test/fake.mp4"] });
      assert.equal(result.ok, false); assert.equal(result.needsRetry, false);
    }
    const result = await publishToMeta({ config: { platform: "instagram", accessToken: "fixture", instagramAccountId: "ig", accountType: "MEDIA_CREATOR" }, contentType: "historia", caption: "test", mediaUrls: ["https://office.test/story.jpg"] });
    assert.equal(result.ok, false); assert.equal(mock.calls.length, 0);
  } finally { mock.restore(); }
});

test("approved Marketing + Creative Engine content is snapshotted, and later edits block delivery", async () => {
  const { call, st, env, media } = await api();
  const { creativeDirector } = require("../../web/src/lib/creative-engine/director");
  const { createStarterContent, INITIAL_FAMILIES } = require("../../web/src/lib/creative-engine/renderers");
  const proposal = creativeDirector.generateProposals({ format: "post", topic: "Prueba", objective: "brand_authority", audience: "founders_ceos", manualFamilyId: INITIAL_FAMILIES.post, existingContent: createStarterContent("post") })[0];
  const date = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const design = { id: "design-approved", title: "Diseño", format: "post", visualFamilyId: proposal.family.id, artDirection: proposal.artDirection, content: proposal.content, status: "Aprobado", createdAt: NOW, updatedAt: NOW };
  await marketing.createDesign(st, design);
  const content = { id: "content-approved", designId: design.id, title: "Contenido", format: "post", status: "Aprobado", scheduledDate: date, caption: "Texto aprobado", createdAt: NOW, updatedAt: NOW };
  await marketing.createContent(st, content);
  await call("/schedule", Object.fromEntries(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map(d => [d, ["post"]])));
  const input = { connectionId: "facebook_page", platform: "facebook", contentType: "post", contentId: content.id, designId: design.id, contentUpdatedAt: NOW, designUpdatedAt: NOW, mediaIds: [media.id], caption: content.caption, scheduledDate: date };
  assert.equal((await call("/jobs", { ...input, caption: "No aprobado" })).status, 400);
  const response = await call("/jobs", input); assert.equal(response.status, 201, await response.clone().text());
  const id = (await response.json() as any).id;
  await marketing.updateDesign({ ...st, now: () => NOW + 1000 }, design.id, { ...design, status: "Borrador" });
  const mock = mockGraph();
  try {
    await runAutoPublish({ ...env, AUTOPUBLISH_ENABLED: "true" }, Date.parse(`${date}T17:00:00Z`), { onlyJobId: id });
    assert.equal((await jobs.getAutoPublishJob(st, id))!.record.status, "failed"); assert.equal(mock.calls.length, 0);
    assert.equal((await marketing.getContent(st, content.id)).record.caption, content.caption);
    assert.equal((await marketing.getDesign(st, design.id)).record.status, "Borrador");
  } finally { mock.restore(); }
});

test("uncertain outcomes need explicit human reconciliation and remain in audit log", async () => {
  const { call, st } = await api();
  const job = (await jobs.getAutoPublishJob(st, "job"))!.record;
  await jobs.transitionJob(st, { ...job, status: "needs_review", progress: { publishStarted: true } }, "pending");
  assert.equal((await call("/jobs/job/retry", {})).status, 400);
  assert.equal((await call("/jobs/job/resolve", { outcome: "not_published" })).status, 400);
  assert.equal((await call("/jobs/job/resolve", { outcome: "published", checkedInMeta: true, metaPostId: "123_456" })).status, 200);
  assert.equal((await jobs.getAutoPublishJob(st, "job"))!.record.metaPostId, "123_456");
  assert.equal((await call("/jobs/job/resolve", { outcome: "not_published", checkedInMeta: true })).status, 400);
  assert.equal((await jobs.jobEvents(st, "job"))[0].status, "published");
});
