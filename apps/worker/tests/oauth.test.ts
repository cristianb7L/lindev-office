import assert from "node:assert/strict";
import test from "node:test";
import type { Env } from "../src/index";
import worker from "../src/index";
import { base64UrlDecode, base64UrlEncode, issueSession, OAUTH_COOKIE, SESSION_COOKIE } from "../src/session";

// GitHub simulado: intercambio + api.github.com/user con ID configurable.
let githubUserId = 9901;
let githubLogin = "cristian";
let lastTokenRequestBody: unknown = null;

const fakeGithubFetch: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (url === "https://github.com/login/oauth/access_token" && init?.method === "POST") {
    lastTokenRequestBody = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ access_token: "gho_test_token", token_type: "bearer" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  if (url === "https://api.github.com/user") {
    const auth = init?.headers && (init.headers as Record<string, string>).authorization ?? "";
    if (!auth.includes("Bearer gho_test_token")) {
      return new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 });
    }
    return new Response(JSON.stringify({ id: githubUserId, login: githubLogin }), {
      status: 200,
      headers: { "content-type": "application/vnd.github+json" },
    });
  }
  return new Response(JSON.stringify({ ok: false, unexpectedUrl: url }), { status: 500 });
};

const ORIGINAL_FETCH = globalThis.fetch;

test.beforeEach(() => {
  globalThis.fetch = fakeGithubFetch;
  githubUserId = 9901;
  githubLogin = "cristian";
});
test.afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  lastTokenRequestBody = null;
});

const SECRET = "secreto-de-test-largo-para-hmac-sha256-32b";
const OWNER_ID = "9901";

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    SESSION_SECRET: SECRET,
    GH_CLIENT_ID: "Iv1_test_client_id",
    GH_CLIENT_SECRET: "ghs_test_secret",
    OWNER_GITHUB_ID: OWNER_ID,
    ASSETS: {
      fetch: async () => new Response("<html>PRIVADO-officina</html>", { headers: { "content-type": "text/html" } }),
    },
    ...overrides,
  };
}

function origin(): string {
  return "https://office.example.dev";
}

async function startLogin(): Promise<{ state: string; verifier: string; oauthCookie: string; response: Response }> {
  const response = await worker.fetch(new Request(`${origin()}/api/auth/login?next=/easy`), makeEnv(), makeCtx());
  assert.equal(response.status, 302, "login debe redirigir a GitHub");
  const authorizeUrl = new URL(response.headers.get("location")!);
  const state = authorizeUrl.searchParams.get("state")!;
  const oauthSetCookie = response.headers.getSetCookie().find((c) => c.startsWith(`${OAUTH_COOKIE}=`))!;
  // Extraer el verifier del payload firmado de la cookie (solo para el flujo del test).
  const token = oauthSetCookie.split("=")[1].split(";")[0];
  const [, signaturePart] = token.split(".");
  const claimsPart = token.split(".")[0];
  const parsed = JSON.parse(new TextDecoder().decode(base64UrlDecode(claimsPart))) as { state: string; v: string };
  assert.equal(typeof signaturePart === "string" && signaturePart.length > 0, true, "el flujo lleva firma");
  return { state, verifier: parsed.v, oauthCookie: oauthSetCookie.split(";")[0], response };
}

function makeCtx(): ExecutionContext {
  return {
    waitUntil(_promise: Promise<unknown>) { return; },
    passThroughOnException() { return; },
    props: {},
  } as unknown as ExecutionContext;
}

function setCookieValues(response: Response, name: string): string[] {
  return response.headers
    .getSetCookie()
    .filter((raw) => raw.startsWith(`${name}=`))
    .map((raw) => raw.slice(`${name}=`.length));
}

test("PKCE genera verifier de ≥43 chars y challenge S256 coherente", async () => {
  const { generatePkce } = await import("../src/github-oauth");
  const { verifier, challenge } = await generatePkce();
  assert.ok(verifier.length >= 43, `verifier corto: ${verifier.length}`);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const expected = base64UrlEncode(new Uint8Array(digest));
  assert.equal(challenge, expected);
});

test("sin sesión: el HTML PRIVADO no se sirve, redirige a login (requisito 5)", async () => {
  const response = await worker.fetch(new Request(`${origin()}/`), makeEnv(), makeCtx());
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get("location")!, origin());
  assert.equal(location.pathname, "/api/auth/login", `location: ${location}`);
  const body = await response.text();
  assert.ok(!body.includes("PRIVADO"), "ningún estático antes de la sesión");
});

test("sin sesión: la API privada responde 401 con loginUrl", async () => {
  const response = await worker.fetch(new Request(`${origin()}/api/whoami`), makeEnv(), makeCtx());
  assert.equal(response.status, 401);
  const body = (await response.json()) as { error: string; loginUrl: string };
  assert.equal(body.error, "sesión requerida");
  assert.equal(body.loginUrl, "/api/auth/login");
});

test("/api/health es público (diagnóstico mínimo)", async () => {
  const response = await worker.fetch(new Request(`${origin()}/api/health`), makeEnv(), makeCtx());
  assert.equal(response.status, 200);
});

test("login redirige a GitHub con state+PKCE y cookie OAuth HttpOnly/Secure/Lax", async () => {
  const { response } = await startLogin();
  const authorizeUrl = new URL(response.headers.get("location")!);
  assert.equal(authorizeUrl.origin, "https://github.com");
  assert.equal(authorizeUrl.pathname, "/login/oauth/authorize");
  assert.equal(authorizeUrl.searchParams.get("client_id"), "Iv1_test_client_id");
  assert.equal(authorizeUrl.searchParams.get("code_challenge_method"), "S256");
  assert.equal(authorizeUrl.searchParams.get("allow_signup"), "false");
  assert.equal(authorizeUrl.searchParams.get("redirect_uri"), `${origin()}/api/auth/callback`);
  assert.ok(authorizeUrl.searchParams.get("code_challenge")!.length >= 43);
  assert.ok(authorizeUrl.searchParams.get("state")!.length >= 16);

  const oauthCookie = response.headers.getSetCookie().find((c) => c.startsWith(`${OAUTH_COOKIE}=`))!;
  assert.ok(oauthCookie.includes("HttpOnly"), "el verifier NO puede leerlo el frontend");
  assert.ok(oauthCookie.includes("Secure"));
  assert.ok(oauthCookie.includes("SameSite=Lax"));
  assert.ok(oauthCookie.includes("Max-Age="), String(oauthCookie));
});

test("callback happy path: intercambio con code_verifier, sesión + CSRF, redirect interno", async () => {
  const { state, oauthCookie } = await startLogin();
  const response = await worker.fetch(
    new Request(`${origin()}/api/auth/callback?code=abc123&state=${encodeURIComponent(state)}`, {
      headers: { cookie: oauthCookie },
    }),
    makeEnv(),
    makeCtx(),
  );
  assert.equal(response.status, 302, `status ${response.status}: ${await response.text()}`);
  assert.ok(response.headers.get("location")!.startsWith("/"), "next interno");

  // La petición de intercambio DEBE llevar el code_verifier (PKCE).
  const exchangeBody = lastTokenRequestBody as { code_verifier?: string; code?: string } | null;
  assert.ok(exchangeBody?.code_verifier && exchangeBody.code_verifier.length >= 43, "code_verifier en el intercambio");
  assert.equal(exchangeBody?.code, "abc123");

  const sessionCookie = response.headers.getSetCookie().find((raw) => raw.startsWith(`${SESSION_COOKIE}=`))!;
  assert.ok(sessionCookie.includes("HttpOnly"));
  assert.ok(sessionCookie.includes("Secure"));
  assert.ok(sessionCookie.includes("SameSite=Lax"));
  const csrfCookie = response.headers.getSetCookie().find((raw) => raw.startsWith("ldev_csrf="))!;
  assert.ok(!csrfCookie.includes("HttpOnly"), "el CSRF cookie ES legible por el frontend (doble-submit)");
  assert.ok(csrfCookie.length > 15);
});

test("con la sesión entregada, los estáticos privados SÍ se sirven", async () => {
  const { state, oauthCookie } = await startLogin();
  const callback = await worker.fetch(
    new Request(`${origin()}/api/auth/callback?code=x&state=${encodeURIComponent(state)}`, {
      headers: { cookie: oauthCookie },
    }),
    makeEnv(),
    makeCtx(),
  );
  const sessionPair = `${SESSION_COOKIE}=${setCookieValues(callback, SESSION_COOKIE)[0].split(";")[0]}`;
  const authenticated = await worker.fetch(
    new Request(`${origin()}/`, { headers: { cookie: sessionPair } }),
    makeEnv(),
    makeCtx(),
  );
  assert.equal(authenticated.status, 200);
  assert.ok((await authenticated.text()).includes("PRIVADO"), "assets tras sesión válida");
});

test("/api/whoami expone la identidad verificada VÍA api.github.com", async () => {
  const { state, oauthCookie } = await startLogin();
  const callback = await worker.fetch(
    new Request(`${origin()}/api/auth/callback?code=x&state=${encodeURIComponent(state)}`, {
      headers: { cookie: oauthCookie },
    }),
    makeEnv(),
    makeCtx(),
  );
  const response = await worker.fetch(
    new Request(`${origin()}/api/whoami`, { headers: { cookie: `${SESSION_COOKIE}=${setCookieValues(callback, SESSION_COOKIE)[0].split(";")[0]}` } }),
    makeEnv(),
    makeCtx(),
  );
  assert.equal(response.status, 200);
  const body = (await response.json()) as { id: string; login: string };
  assert.equal(body.id, "9901", "id numérico verificado contra la API");
  assert.equal(body.login, "cristian");
});

test("CALLBACK con STATE alterado → 403 y ninguna sesión", async () => {
  const { oauthCookie } = await startLogin();
  const response = await worker.fetch(
    new Request(`${origin()}/api/auth/callback?code=x&state=${encodeURIComponent("otro-state")}`, {
      headers: { cookie: oauthCookie },
    }),
    makeEnv(),
    makeCtx(),
  );
  assert.equal(response.status, 403);
  assert.ok(!setCookieValues(response, SESSION_COOKIE).some(Boolean), "sin cookies de sesión");
  void oauthCookie;
});

test("AUTORIZADO pero NO-OWNER (id GitHub distinto) → 403 sin sesión", async () => {
  githubUserId = 55555;
  githubLogin = "intruso";
  const { state, oauthCookie } = await startLogin();
  const response = await worker.fetch(
    new Request(`${origin()}/api/auth/callback?code=x&state=${encodeURIComponent(state)}`, {
      headers: { cookie: oauthCookie },
    }),
    makeEnv(),
    makeCtx(),
  );
  assert.equal(response.status, 403);
  assert.ok(!setCookieValues(response, SESSION_COOKIE).some(Boolean), "ninguna sesión para no-propietarios");
});

test("cookie de sesión manipulada: vuelva a un estado no-autenticado", async () => {
  const { state, oauthCookie } = await startLogin();
  const callback = await worker.fetch(
    new Request(`${origin()}/api/auth/callback?code=x&state=${encodeURIComponent(state)}`, {
      headers: { cookie: oauthCookie },
    }),
    makeEnv(),
    makeCtx(),
  );
  const sessionValue = setCookieValues(callback, SESSION_COOKIE)[0].split(";")[0];
  const tampered = sessionValue.slice(0, -4) + (sessionValue.endsWith("AAAA") ? "BBBB" : "AAAA");
  const response = await worker.fetch(
    new Request(`${origin()}/`, { headers: { cookie: `${SESSION_COOKIE}=${tampered}` } }),
    makeEnv(),
    makeCtx(),
  );
  assert.equal(response.status, 302, "firma inválida => sin acceso");
});

test("sesión expirada: rechazada", async () => {
  const issued = await issueSession({ secret: SECRET, githubId: OWNER_ID, login: "c", ttlSeconds: -1 });
  const response = await worker.fetch(
    new Request(`${origin()}/`, { headers: { cookie: issued.cookie } }),
    makeEnv(),
    makeCtx(),
  );
  assert.equal(response.status, 302, "exp en el pasado => no autenticado");
});

test("CSRF: logout exige doble-submit y Origin; el escrito falla y el correcto libera cookies", async () => {
  const { state, oauthCookie } = await startLogin();
  const callback = await worker.fetch(
    new Request(`${origin()}/api/auth/callback?code=x&state=${encodeURIComponent(state)}`, {
      headers: { cookie: oauthCookie },
    }),
    makeEnv(),
    makeCtx(),
  );
  const sessionToken = setCookieValues(callback, SESSION_COOKIE)[0].split(";")[0];
  const csrfValue = setCookieValues(callback, "ldev_csrf")[0].split(";")[0];

  const withoutCsrf = await worker.fetch(
    new Request(`${origin()}/api/auth/logout`, {
      method: "POST",
      headers: { cookie: `${SESSION_COOKIE}=${sessionToken}`, origin: origin() },
    }),
    makeEnv(),
    makeCtx(),
  );
  assert.equal(withoutCsrf.status, 403, "sin header x-lindev-csrf => 403");

  const withWrongCsrf = await worker.fetch(
    new Request(`${origin()}/api/auth/logout`, {
      method: "POST",
      headers: {
        cookie: `${SESSION_COOKIE}=${sessionToken}; ldev_csrf=tokenIncorrecto`,
        origin: origin(),
        "x-lindev-csrf": "tokenIncorrecto",
      },
    }),
    makeEnv(),
    makeCtx(),
  );
  assert.equal(withWrongCsrf.status, 403, "CSRF incorrecto => 403");

  const withRightCsrfBadOrigin = await worker.fetch(
    new Request(`${origin()}/api/auth/logout`, {
      method: "POST",
      headers: {
        cookie: `${SESSION_COOKIE}=${sessionToken}; ldev_csrf=${csrfValue}`,
        origin: "https://sitio-trampa.dev",
        "x-lindev-csrf": csrfValue,
      },
    }),
    makeEnv(),
    makeCtx(),
  );
  assert.equal(withRightCsrfBadOrigin.status, 403, "Origin foráneo => 403");

  const good = await worker.fetch(
    new Request(`${origin()}/api/auth/logout`, {
      method: "POST",
      headers: {
        cookie: `${SESSION_COOKIE}=${sessionToken}; ldev_csrf=${csrfValue}`,
        origin: origin(),
        "x-lindev-csrf": csrfValue,
      },
    }),
    makeEnv(),
    makeCtx(),
  );
  assert.equal(good.status, 200);
  const sessionDropped = good.headers.getSetCookie().find((raw) => raw.startsWith(`${SESSION_COOKIE}=`) && raw.includes("Max-Age=0"));
  assert.ok(sessionDropped, `sesión borrada: ${good.headers.getSetCookie().join(" | ")}`);
});
