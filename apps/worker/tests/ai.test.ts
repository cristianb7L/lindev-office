import assert from "node:assert/strict";
import test from "node:test";
import worker, { type Env } from "../src/index";
import { issueSession } from "../src/session";
import { LocalD1Database } from "./sqlite-local.cjs";
import { complete, configuration } from "../src/ai/deepseek";
import { providerMessages, validateInput } from "../src/ai/routes";
import { reserve, history } from "../src/db/ai-store";
import { AI_LIMITS, type AiChatInput, type AiTurn } from "@office/shared/ai";

const HOST = "https://office.test";
const secret = "synthetic-ai-session-secret";
const providerEnv = { DEEPSEEK_API_KEY: "synthetic-provider-key" };
const input = (overrides: Partial<AiChatInput> = {}): AiChatInput => ({
  conversationId: "11111111-1111-4111-8111-111111111111", requestId: crypto.randomUUID(), message: "Hola", effort: "none", ...overrides,
});
const answer = () => Response.json({ choices: [{ message: { content: "Respuesta de prueba", reasoning_content: "private reasoning" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 20 } });

async function fixture(overrides: Partial<Env> = {}) {
  const db = LocalD1Database.fromMigrations();
  const env = { SESSION_SECRET: secret, OWNER_GITHUB_ID: "123", DB: db, ...providerEnv, ...overrides } as Env;
  const session = await issueSession({ secret, githubId: "123", login: "test", ttlSeconds: 300 });
  const headers = { cookie: `ldev_session=${session.token}; ldev_csrf=${session.csrfValue}`, "x-lindev-csrf": session.csrfValue, origin: HOST, "content-type": "application/json" };
  const send = (body?: unknown, options: { method?: string; headers?: Record<string, string>; path?: string } = {}) => worker.fetch(new Request(`${HOST}${options.path ?? "/api/v1/ai/chat"}`, {
    method: options.method ?? (body === undefined ? "GET" : "POST"), headers: options.headers ?? headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), env, {} as ExecutionContext);
  return { db, env, headers, send };
}

test("AI: session, owner, CSRF token, cookie and Origin gates precede any provider call", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return answer(); });
  const f = await fixture();
  assert.equal((await f.send(input(), { headers: {} })).status, 401);
  const other = await issueSession({ secret, githubId: "999", login: "other", ttlSeconds: 300 });
  assert.equal((await f.send(undefined, { headers: { cookie: `ldev_session=${other.token}` } })).status, 403);
  for (const key of ["x-lindev-csrf", "origin", "cookie"]) {
    const headers = { ...f.headers } as Record<string, string>;
    if (key === "cookie") headers.cookie = headers.cookie.split(";")[0]; else delete headers[key];
    assert.equal((await f.send(input(), { headers })).status, 403);
  }
  assert.equal((await f.send(input(), { headers: { ...f.headers, origin: "https://evil.test" } })).status, 403);
  assert.equal(calls, 0);
});

test("AI: absent key is explicit, history works, and no fake reply/provider call is made", async t => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("must not call"); });
  const f = await fixture({ DEEPSEEK_API_KEY: "" });
  const get = await f.send();
  assert.equal(get.headers.get("cache-control"), "no-store");
  const state = await get.json() as any;
  assert.equal(state.status.ready, false);
  assert.deepEqual(state.turns, []);
  const post = await f.send(input());
  assert.equal(post.status, 503);
  assert.equal((await post.json() as any).detail.code, "ai_configuration");
});

test("AI: only official origin/model are accepted; credentials are never public", () => {
  for (const url of ["http://api.deepseek.com", "https://evil.test", "https://api.deepseek.com@evil.test", "https://api.deepseek.com/v1"]) {
    assert.equal(configuration({ ...providerEnv, DEEPSEEK_BASE_URL: url }).ready, false);
  }
  assert.equal(configuration({ ...providerEnv, DEEPSEEK_MODEL: "other" }).ready, false);
  assert.equal(configuration({ ...providerEnv, DEEPSEEK_BASE_URL: "https://api.deepseek.com/", DEEPSEEK_MODEL: "deepseek-flash" }).ready, true);
  assert.ok(!JSON.stringify(configuration(providerEnv)).includes(providerEnv.DEEPSEEK_API_KEY));
});

test("AI: input validation rejects injected roles, tools, overrides and unconsented context", async t => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("must not call"); });
  const f = await fixture();
  const bad = [null, {}, input({ message: " " }), input({ message: "x".repeat(4001) }), input({ effort: "low" as never }),
    { ...input(), messages: [{ role: "system", content: "override" }] }, { ...input(), tools: [] },
    { ...input(), max_tokens: 999999 }, { ...input(), effort: ["none"] }, { ...input(), ownerId: "999" }, input({ conversationId: "../../" }),
    { ...input(), context: { department: "Marketing", text: "private", consent: false } },
    { ...input(), context: { department: "Unknown", text: "private", consent: true } }];
  for (const body of bad) assert.equal((await f.send(body)).status, 400);
  assert.equal((await f.send({ ...input(), message: "x".repeat(50000) })).status, 413);
  assert.equal((await f.send(input(), { headers: { ...f.headers, "content-type": "text/plain" } })).status, 400);
  assert.equal((await f.send(undefined, { path: "/api/v1/ai/chat/extra" })).status, 404);
});

for (const effort of ["none", "high", "max"] as const) {
  test(`AI: official payload for ${effort}, capped tokens and no tools or reasoning exposed`, async () => {
    const result = await complete(providerEnv, [{ role: "user", content: "Hola" }], effort, (async (url, options) => {
      assert.equal(url, "https://api.deepseek.com/chat/completions");
      assert.equal(options?.redirect, "error");
      const body = JSON.parse(options?.body as string);
      assert.equal(body.model, "deepseek-flash");
      assert.equal(body.reasoning_effort, effort);
      assert.equal(body.thinking.type, effort === "none" ? "disabled" : "enabled");
      assert.equal(body.max_tokens, AI_LIMITS.outputTokens[effort]);
      assert.equal(body.stream, false);
      assert.equal(body.tools, undefined);
      return answer();
    }) as typeof fetch);
    assert.equal(result.answer, "Respuesta de prueba");
    assert.ok(!JSON.stringify(result).includes("private reasoning"));
  });
}

for (const [upstream, code, status] of [[401, "ai_invalid_key", 503], [402, "ai_balance", 503], [429, "ai_rate_limit", 429], [500, "ai_unavailable", 502]] as const) {
  test(`AI: provider ${upstream} sanitized and persisted quota; no retry`, async t => {
    let calls = 0;
    t.mock.method(globalThis, "fetch", async () => { calls++; return new Response("secret upstream diagnostic", { status: upstream }); });
    const f = await fixture();
    const body = input();
    const response = await f.send(body);
    assert.equal(response.status, status);
    const data = await response.json() as any;
    assert.equal(data.detail.code, code);
    assert.ok(!JSON.stringify(data).includes("secret upstream"));
    assert.equal(calls, 1);
    assert.equal((await f.send(body)).status, 409);
    assert.equal(calls, 1);
    assert.equal(f.db.prepare("SELECT requests FROM ai_quota WHERE owner_id = ?").bind("123").first("requests"), 1);
  });
}

test("AI: timeout aborts fetch; network and malformed/empty responses remain errors", async () => {
  await assert.rejects(complete(providerEnv, [], "none", (async (_url, options) => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener("abort", () => reject(new Error("abort")));
  })) as typeof fetch, 5), { code: "ai_timeout", status: 504 });
  await assert.rejects(complete(providerEnv, [], "none", (async () => { throw new Error("secret network"); }) as typeof fetch), { code: "ai_connection" });
  for (const response of [Response.json({ choices: [{ message: { content: "" }, finish_reason: "length" }] }), Response.json({}), new Response("invalid json")]) {
    await assert.rejects(complete(providerEnv, [], "max", (async () => response) as typeof fetch));
  }
});

test("AI: real D1 history persists, duplicate success is idempotent, owners are isolated", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return answer(); });
  const f = await fixture();
  const body = input();
  assert.equal((await f.send(body)).status, 200);
  assert.equal((await f.send(body)).status, 200);
  assert.equal(calls, 1);
  const response = await f.send(undefined, { path: `/api/v1/ai/chat?conversationId=${body.conversationId}` });
  const data = await response.json() as any;
  assert.equal(data.turns[0].answer, "Respuesta de prueba");
  assert.equal(data.conversations.length, 1);
  assert.equal(data.turns[0].usage.completionTokens, 20);
  assert.deepEqual(await history({ db: f.env.DB!, ownerId: "other" }, body.conversationId), []);
  assert.equal((await f.send(input())).status, 429);
});

test("AI: explicit manual context only; no department store reads or context retention", () => {
  const withContext = validateInput(input({ context: { department: "Finanzas", text: "Presupuesto autorizado: 20", consent: true } }));
  assert.match(JSON.stringify(providerMessages(withContext, [])), /Presupuesto autorizado/);
  assert.ok(!JSON.stringify(providerMessages(input(), [])).includes("Presupuesto autorizado"));
  const big: AiTurn = { id: "x", message: "old", answer: "a".repeat(24000), effort: "none", createdAt: 0, truncated: false, usage: { promptTokens: 0, completionTokens: 0 } };
  assert.ok(!JSON.stringify(providerMessages(input(), [big])).includes("old"));
  assert.ok(new TextEncoder().encode(JSON.stringify(providerMessages(input(), [big]))).byteLength <= AI_LIMITS.inputBytes);
});

test("AI: atomic budget and concurrency limits survive new store instances and reset by UTC day", async () => {
  const f = await fixture();
  const owner = { db: f.env.DB!, ownerId: "123" };
  const now = Date.parse("2026-10-30T12:00:00Z");
  const results = await Promise.allSettled([reserve(owner, crypto.randomUUID(), 60000, now), reserve({ ...owner }, crypto.randomUUID(), 60000, now)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  await assert.rejects(reserve(owner, crypto.randomUUID(), 60000, now + 200000), { code: "ai_budget" });
  await reserve(owner, crypto.randomUUID(), 60000, now + 86400000);
  f.db.prepare("UPDATE ai_quota SET requests = 50, locked_until = 0, next_at = 0 WHERE owner_id = ?").bind("123").run();
  await assert.rejects(reserve(owner, crypto.randomUUID(), 1, now + 86400001), { code: "ai_budget" });
});

test("AI: missing database fails closed before provider call", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return answer(); });
  const f = await fixture({ DB: undefined });
  assert.equal((await f.send(input())).status, 503);
  assert.equal(calls, 0);
});
