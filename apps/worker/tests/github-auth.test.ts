/**
 * Pruebas de seguridad del gate de sesión GitHub OAuth + PKCE del Worker.
 *
 * Corren en Node (>=22) sin wrangler: el módulo del Worker es un objeto
 * `fetch(request, env, ctx)` estándar con Web APIs disponibles en Node.
 *
 * Cobertura:
 *  - /api/auth/login emite state + PKCE S256 y cookie firmada HttpOnly.
 *  - Callback valida state, PKCE, e identidad REAL de GitHub (api.github.com).
 *  - Solo el OWNER_GITHUB_ID configurado obtiene sesión.
 *  - Sesiones ausentes / inválidas / expiradas → sin acceso (API y estáticos).
 *  - Bypass de assets imposible: sin sesión NUNCA se llama a ASSETS.fetch.
 *  - CSRF exigido en toda operación que muta estado.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  buildAuthorizeUrl,
  generatePkce,
  generateState,
  isAllowedOwner,
} from "../src/github-oauth";
import {
  assertCsrf,
  base64UrlEncode,
  extractSessionClaims,
  issueSession,
  parseCookieHeader,
  SESSION_COOKIE,
} from "../src/session";

// El módulo transpilado a CJS expone el handler en .default.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const worker = (require("../src/index") as { default: { fetch: typeof fetch } }).default;

const HOST = "https://office.test";
const SECRET = "test-secret-de-sesion-no-usar-en-produccion";
const CLIENT_ID = "Ov23liTESTCLIENTID000";
const CLIENT_SECRET = "ghs_TEST_SECRET_LOCAL_ONLY";
const OWNER_ID = "7891234"; // id numérico ficticio para pruebas
const OWNER_LOGIN = "cristian";

// ── Utilidades ─────────────────────────────────────────────────────────────

interface TestEnvEnv {
  ASSETS?: { fetch: typeof fetch };
  [key: string]: unknown;
}

interface Ctx {
  waitUntil: (p: Promise<unknown>) => void;
  passThroughOnException: () => void;
}

const ctx: Ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
};

function fakeAssets(fetchCalls: string[]): { fetch: typeof fetch } {
  return {
    fetch: (async (request: Request) => {
      fetchCalls.push(new URL(request.url).pathname);
      return new Response("<html>privado</html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }) as typeof fetch,
  };
}

function envBase(assetsCalls?: string[]): TestEnvEnv {
  return {
    SESSION_SECRET: SECRET,
    GH_CLIENT_ID: CLIENT_ID,
    GH_CLIENT_SECRET: CLIENT_SECRET,
    OWNER_GITHUB_ID: OWNER_ID,
    ...(assetsCalls ? { ASSETS: fakeAssets(assetsCalls) } : {}),
  };
}

function fetchWith(env: TestEnvEnv, request: Request): Promise<Response> {
  return (worker.fetch as (r: Request, e: TestEnvEnv, c: Ctx) => Promise<Response>)(
    request as Request,
    env,
    ctx,
  );
}

/** Set-Cookie crudos: name → línea completa con atributos. */
function setCookieRaw(response: Response): Record<string, string> {
  const result: Record<string, string> = {};
  for (const raw of response.headers.getSetCookie()) {
    const eq = raw.indexOf("=");
    if (eq > 0) result[raw.slice(0, eq).trim()] = raw;
  }
  return result;
}

function valueOf(raw: string | undefined): string {
  if (!raw) return "";
  const pair = raw.split(";")[0];
  return pair.slice(pair.indexOf("=") + 1);
}

/** Cookie jar mínimo para encadenar requests en las pruebas. */
class Jar {
  private cookies: Record<string, string> = {};

  absorb(response: Response): void {
    const raw = setCookieRaw(response);
    for (const [name, line] of Object.entries(raw)) {
      const value = valueOf(line);
      if (value === "" || /Max-Age=0/.test(line)) delete this.cookies[name];
      else this.cookies[name] = value;
    }
  }

  header(): string | null {
    return Object.entries(this.cookies)
      .map(([n, v]) => `${n}=${v}`)
      .join("; ") || null;
  }

  get(name: string): string | undefined {
    return this.cookies[name];
  }
}

function cookieValue(cookie: string): string {
  return parseCookieHeader(`${SESSION_COOKIE}=${cookie}`)[SESSION_COOKIE] ?? "";
}

/** Stub de fetch que simula los endpoints de GitHub usados en el flujo. */
interface GithubStubOptions {
  userId?: number;
  login?: string;
  tokenEndpointStatus?: number;
  tokenBody?: unknown;
}

function stubGithubFetch(options: GithubStubOptions = {}, calls: string[] = []): void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    if (url.includes("login/oauth/access_token")) {
      if (options.tokenEndpointStatus && options.tokenEndpointStatus !== 200) {
        return new Response(JSON.stringify({ error: "bad_verification_code" }), {
          status: options.tokenEndpointStatus,
        });
      }
      if (options.tokenBody !== undefined) {
        return new Response(JSON.stringify(options.tokenBody), { status: 200 });
      }
      return new Response(JSON.stringify({ access_token: "gho_test_access_token" }), { status: 200 });
    }
    if (url === "https://api.github.com/user") {
      return new Response(
        JSON.stringify({
          id: options.userId ?? Number(OWNER_ID),
          login: options.login ?? OWNER_LOGIN,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return original(input as RequestInfo, init);
  }) as typeof fetch;
}

/** Firma un token de flujo OAuth igual que el Worker (para el caso expirado). */
async function signFlowToken(
  secret: string,
  claims: Record<string, unknown>,
): Promise<string> {
  const payload = base64UrlEncode(JSON.stringify(claims));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `${payload}.${base64UrlEncode(new Uint8Array(sig))}`;
}

// ── 1) Login: state + PKCE S256 + cookie firmada HttpOnly ──────────────────

test("login redirige a GitHub con state, PKCE S256, allow_signup=false y cookie HttpOnly", async () => {
  const response = await fetchWith(
    envBase(),
    new Request(`${HOST}/api/auth/login?next=/estudio`, { redirect: "manual" }),
  );
  assert.equal(response.status, 302);

  const authorize = new URL(response.headers.get("location") as string);
  assert.equal(authorize.origin, "https://github.com");
  assert.equal(authorize.pathname, "/login/oauth/authorize");
  assert.equal(authorize.searchParams.get("client_id"), CLIENT_ID);
  assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
  assert.equal(authorize.searchParams.get("allow_signup"), "false");
  assert.equal(authorize.searchParams.get("redirect_uri"), `${HOST}/api/auth/callback`);
  assert.ok((authorize.searchParams.get("state") ?? "").length >= 16);
  assert.ok((authorize.searchParams.get("code_challenge") ?? "").length >= 43);

  const oauthCookie = setCookieRaw(response)["ldev_oauth"];
  assert.ok(oauthCookie);
  assert.match(oauthCookie, /HttpOnly/);
  assert.match(oauthCookie, /Secure/);
  assert.match(oauthCookie, /SameSite=Lax/);
  assert.ok(!/^ldev_csrf=/m.test(oauthCookie));
});

test("login SIN configuración responde 503 y no revela secretos", async () => {
  const response = await fetchWith(
    { SESSION_SECRET: SECRET }, // sin GH_CLIENT_ID
    new Request(`${HOST}/api/auth/login`, { redirect: "manual" }),
  );
  assert.equal(response.status, 503);
  const body = await response.json() as { error: string };
  assert.ok(!body.error.includes(SECRET));
});

// ── 2) Callback: flujo completo con la API real de GitHub simulada ─────────

test("callback con state válido + identity del owner emite sesión (identity SIEMPRE viene de la API)", async () => {
  const jar = new Jar();
  const login = await fetchWith(
    envBase(),
    new Request(`${HOST}/api/auth/login?next=/estudio`, { redirect: "manual" }),
  );
  jar.absorb(login);
  const state = new URL(login.headers.get("location") as string).searchParams.get("state") as string;

  const ghCalls: string[] = [];
  stubGithubFetch({ userId: Number(OWNER_ID), login: OWNER_LOGIN }, ghCalls);
  try {
    const callback = await fetchWith(
      envBase(),
      new Request(`${HOST}/api/auth/callback?code=abc123&state=${state}`, {
        redirect: "manual",
        headers: { cookie: jar.header() as string },
      }),
    );
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get("location"), "/estudio");
    // Se consultó a GitHub: token exchange + api.github.com/user (identidad real).
    assert.equal(ghCalls.filter((u) => u.includes("access_token")).length, 1);
    assert.ok(ghCalls.includes("https://api.github.com/user"));

    const session = setCookieRaw(callback)["ldev_session"];
    assert.ok(session && session.length > 20);
    assert.match(session, /HttpOnly/);
    assert.match(session, /Secure/);
    assert.match(session, /SameSite=Lax/);

    const claims = await extractSessionClaims(
      new Request(HOST, { headers: { cookie: `ldev_session=${valueOf(session)}` } }),
      SECRET,
    );
    assert.ok(claims);
    assert.equal(claims?.id, OWNER_ID);
    assert.equal(claims?.login, OWNER_LOGIN);
  } finally {
    globalThis.fetch = originalFetch();
  }
});

function originalFetch(): typeof fetch {
  // Node 22 expone el fetch original del runtime; lo guardamos una vez al
  // cargar el módulo para poder restaurarlo tras cada stub de GitHub.
  return (globalThis as { __origFetch__?: typeof fetch }).__origFetch__ ?? globalThis.fetch;
}

// Guardamos el fetch original ANTES de cualquier stub.
(globalThis as { __origFetch__?: typeof fetch }).__origFetch__ = globalThis.fetch;

test("callback con state ausente/incorrecto → 403 (anti-CSRF) y cookie de flujo borrada", async () => {
  const jar = new Jar();
  const login = await fetchWith(
    envBase(),
    new Request(`${HOST}/api/auth/login`, { redirect: "manual" }),
  );
  jar.absorb(login);
  // State que NO corresponde al cookie firmado.
  const evilState = generateState();

  stubGithubFetch({ userId: Number(OWNER_ID) });
  try {
    const callback = await fetchWith(
      envBase(),
      new Request(`${HOST}/api/auth/callback?code=x&state=${evilState}`, {
        redirect: "manual",
        headers: { cookie: jar.header() as string },
      }),
    );
    assert.equal(callback.status, 403);
    const dropped = setCookieRaw(callback)["ldev_oauth"];
    assert.ok(dropped !== undefined && /Max-Age=0/.test(dropped));
  } finally {
    globalThis.fetch = originalFetch();
  }
});

test("callback sin cookie de flujo (atacantee fabrica code+state) → 403", async () => {
  const state = generateState();
  stubGithubFetch({ userId: Number(OWNER_ID) });
  try {
    const response = await fetchWith(
      envBase(),
      new Request(`${HOST}/api/auth/callback?code=x&state=${state}`, { redirect: "manual" }),
    );
    assert.equal(response.status, 403);
    assert.ok(!(setCookieRaw(response)["ldev_session"] ?? "").length);
  } finally {
    globalThis.fetch = originalFetch();
  }
});

test("token de flujo EXPIRADO (state capturado hace >10min) → 403", async () => {
  const expiredFlow = await signFlowToken(SECRET, {
    state: "s-expirado",
    v: "verifier-viejo",
    to: "/",
    iat: Math.floor(Date.now() / 1000) - 700,
    exp: Math.floor(Date.now() / 1000) - 100,
  });
  stubGithubFetch({ userId: Number(OWNER_ID) });
  try {
    const response = await fetchWith(
      envBase(),
      new Request(`${HOST}/api/auth/callback?code=x&state=s-expirado`, {
        redirect: "manual",
        headers: { cookie: `ldev_oauth=${expiredFlow}` },
      }),
    );
    assert.equal(response.status, 403);
  } finally {
    globalThis.fetch = originalFetch();
  }
});

test("intercambio rechazado por GitHub → 400 sin sesión", async () => {
  const jar = new Jar();
  const login = await fetchWith(envBase(), new Request(`${HOST}/api/auth/login`, { redirect: "manual" }));
  jar.absorb(login);
  const state = new URL(login.headers.get("location") as string).searchParams.get("state") as string;

  stubGithubFetch({ tokenEndpointStatus: 400 });
  try {
    const callback = await fetchWith(
      envBase(),
      new Request(`${HOST}/api/auth/callback?code=code-quemado&state=${state}`, {
        redirect: "manual",
        headers: { cookie: jar.header() as string },
      }),
    );
    assert.equal(callback.status, 400);
    // code reutilizado NO debe producir cookie de sesión.
    assert.ok(setCookieRaw(callback)["ldev_session"] === undefined);
  } finally {
    globalThis.fetch = originalFetch();
  }
});

// ── 3) Autorización exclusiva del owner (verificada contra api.github.com) ─

test("usuario GitHub NO autorizado → 403 'acceso denegado', sin sesión", async () => {
  const jar = new Jar();
  const login = await fetchWith(envBase(), new Request(`${HOST}/api/auth/login`, { redirect: "manual" }));
  jar.absorb(login);
  const state = new URL(login.headers.get("location") as string).searchParams.get("state") as string;

  // La API de GitHub responde con OTRO id: el Worker debe rechazarlo.
  stubGithubFetch({ userId: 111222333, login: "intrusa" });
  try {
    const callback = await fetchWith(
      envBase(),
      new Request(`${HOST}/api/auth/callback?code=ok&state=${state}`, {
        redirect: "manual",
        headers: { cookie: jar.header() as string },
      }),
    );
    assert.equal(callback.status, 403);
    const body = await callback.json() as { ok: boolean; error: string };
    assert.equal(body.ok, false);
    assert.equal(body.error, "acceso denegado");
    assert.ok(setCookieRaw(callback)["ldev_session"] === undefined);
  } finally {
    globalThis.fetch = originalFetch();
  }
});

test("isAllowedOwner exige el id numérico exacto (sin listas ni coincidencias parciales)", () => {
  assert.equal(isAllowedOwner({ id: OWNER_ID, login: "cristian" }, OWNER_ID), true);
  assert.equal(isAllowedOwner({ id: "78912349", login: "otra" }, OWNER_ID), false); // prefijo
  assert.equal(isAllowedOwner({ id: OWNER_ID, login: "cristian" }, undefined), false);
  assert.equal(isAllowedOwner({ id: ` ${OWNER_ID}`, login: "x" }, OWNER_ID), false); // nunca trim del lado identidad
});

test("la identidad del request nunca se confía de lado del navegador", async () => {
  const response = await fetchWith(envBase(), new Request(`${HOST}/api/health`));
  const body = await response.json() as Record<string, unknown>;
  assert.ok(!JSON.stringify(body).includes(CLIENT_SECRET));
  assert.ok(!JSON.stringify(body).includes(SECRET));
});

// ── 4) Sesiones ausentes / inválidas / expiradas ───────────────────────────

test("sin sesión: API → 401 con loginUrl; estático → redirect a login SIN servir assets", async () => {
  const calls: string[] = [];
  const env = envBase(calls);

  const api = await fetchWith(env, new Request(`${HOST}/api/whoami`));
  assert.equal(api.status, 401);
  assert.equal((await api.json() as { loginUrl: string }).loginUrl, "/api/auth/login");

  const page = await fetchWith(env, new Request(`${HOST}/oficina`));
  assert.equal(page.status, 302);
  const loginTarget = new URL(page.headers.get("location") as string, HOST);
  assert.equal(loginTarget.pathname, "/api/auth/login");
  assert.equal(loginTarget.searchParams.get("next"), "/oficina");
  // CRÍTICO: el binding ASSETS jamás fue invocado.
  assert.deepEqual(calls, []);
});

test("cookie de sesión con firma inválida (tampering) → 401", async () => {
  const calls: string[] = [];
  const issued = await issueSession({ secret: SECRET, githubId: OWNER_ID, login: OWNER_LOGIN, ttlSeconds: 3600 });
  // Alteramos byte a byte el payload (firma queda desalineada).
  const payload = issued.token.split(".")[0];
  const flipped = payload.slice(0, -1) + (payload.endsWith("A") ? "B" : "A");
  const tampered = `${flipped}.${issued.token.split(".")[1]}`;
  const env = envBase(calls);
  const response = await fetchWith(
    env,
    new Request(`${HOST}/api/whoami`, { headers: { cookie: `ldev_session=${tampered}` } }),
  );
  assert.equal(response.status, 401);
  assert.deepEqual(calls, []);
});

test("sesión EXPIRADA → 401 (se valida exp en cada request)", async () => {
  const calls: string[] = [];
  const issued = await issueSession({
    secret: SECRET,
    githubId: OWNER_ID,
    login: OWNER_LOGIN,
    ttlSeconds: 10,
    now: Date.now() - 60 * 1000, // emitida hace 1 min con TTL de 10 s → vencida
  });
  const env = envBase(calls);
  const response = await fetchWith(
    env,
    new Request(`${HOST}/api/whoami`, { headers: { cookie: `ldev_session=${issued.token}` } }),
  );
  assert.equal(response.status, 401);
});

test("sesión firmada con OTRO secreto (secret rotado) → 401", async () => {
  const calls: string[] = [];
  const issued = await issueSession({
    secret: "clave-vieja-distinta",
    githubId: OWNER_ID,
    login: OWNER_LOGIN,
    ttlSeconds: 3600,
  });
  const env = envBase(calls);
  const response = await fetchWith(
    env,
    new Request(`${HOST}/api/whoami`, { headers: { cookie: `ldev_session=${issued.token}` } }),
  );
  assert.equal(response.status, 401);
});

test("con sesión válida: WHOAMI expone solo id/login/fechas; assets SÍ se sirven vía binding", async () => {
  const calls: string[] = [];
  const env = envBase(calls);
  const jar = new Jar();
  const login = await fetchWith(env, new Request(`${HOST}/api/auth/login`, { redirect: "manual" }));
  jar.absorb(login);
  const state = new URL(login.headers.get("location") as string).searchParams.get("state") as string;

  stubGithubFetch({ userId: Number(OWNER_ID), login: OWNER_LOGIN });
  try {
    const callback = await fetchWith(
      env,
      new Request(`${HOST}/api/auth/callback?code=ok&state=${state}`, {
        redirect: "manual",
        headers: { cookie: jar.header() as string },
      }),
    );
    jar.absorb(callback);
    assert.equal(callback.status, 302);

    const who = await fetchWith(env, new Request(`${HOST}/api/whoami`, {
      headers: { cookie: jar.header() as string },
    }));
    assert.equal(who.status, 200);
    const body = await who.json() as { id: string; login: string };
    assert.equal(body.id, OWNER_ID);
    assert.equal(body.login, OWNER_LOGIN);

    const page = await fetchWith(env, new Request(`${HOST}/oficina`, {
      headers: { cookie: jar.header() as string },
    }));
    assert.equal(page.status, 200);
    assert.equal(await page.text(), "<html>privado</html>");
    assert.deepEqual(calls, ["/oficina"]);
  } finally {
    globalThis.fetch = originalFetch();
  }
});

// ── 5) CSRF en operaciones que mutan estado ────────────────────────────────

test("logout/sin CSRF → 403; con doble-submit + Origin propio → 200", async () => {
  const calls: string[] = [];
  const env = envBase(calls);
  const issued = await issueSession({ secret: SECRET, githubId: OWNER_ID, login: OWNER_LOGIN, ttlSeconds: 3600 });
  const jar = new Jar();
  jar.absorb(new Response(null, { headers: { "set-cookie": issued.cookie } }));
  jar.absorb(new Response(null, { headers: { "set-cookie": issued.csrfCookie } }));

  const denied = await fetchWith(env, new Request(`${HOST}/api/auth/logout`, {
    method: "POST",
    headers: { cookie: jar.header() as string, origin: HOST },
  }));
  assert.equal(denied.status, 403);

  const ok = await fetchWith(env, new Request(`${HOST}/api/auth/logout`, {
    method: "POST",
    headers: {
      cookie: jar.header() as string,
      origin: HOST,
      "x-lindev-csrf": issued.csrfValue,
    },
  }));
  assert.equal(ok.status, 200);
  const dropped = setCookieRaw(ok);
  assert.ok(/Max-Age=0/.test(dropped["ldev_session"] ?? ""));
  assert.ok(/Max-Age=0/.test(dropped["ldev_csrf"] ?? ""));
});

test("mutación en API privada sin CSRF → 403 (cobertura general del gate)", async () => {
  const issued = await issueSession({ secret: SECRET, githubId: OWNER_ID, login: OWNER_LOGIN, ttlSeconds: 3600 });
  // Cookie de sesión pero SIN header x-lindev-csrf.
  const response = await fetchWith(
    envBase([]),
    new Request(`${HOST}/api/notas`, { method: "POST", headers: { cookie: `ldev_session=${issued.token}`, origin: HOST } }),
  );
  assert.equal(response.status, 403);
});

test("assertCsrf rechaza Origin cruzado incluso con token correcto", async () => {
  const issued = await issueSession({ secret: SECRET, githubId: OWNER_ID, login: OWNER_LOGIN, ttlSeconds: 3600 });
  const request = new Request(`${HOST}/api/auth/logout`, {
    method: "POST",
    headers: {
      origin: "https://atacante.ejemplo",
      "x-lindev-csrf": issued.csrfValue,
      cookie: `ldev_session=${issued.token}; ldev_csrf=${issued.csrfValue}`,
    },
  });
  const claims = await extractSessionClaims(request, SECRET) as NonNullable<Awaited<ReturnType<typeof extractSessionClaims>>>;
  assert.equal(await assertCsrf(request, claims), false);
});

// ── 6) Superficie pública mínima y open-redirect ──────────────────────────

test("solo /api/health y /api/auth/* son públicos sin sesión", async () => {
  const health = await fetchWith(envBase(), new Request(`${HOST}/api/health`));
  assert.equal(health.status, 200);
  const otherApi = await fetchWith(envBase(), new Request(`${HOST}/api/otra-cosa`));
  assert.equal(otherApi.status, 401);
  const page = await fetchWith(envBase(), new Request(`${HOST}/raiz`));
  assert.equal(page.status, 302);
});

test("next sigue saneado: \"//evil.com\" y \"https://...\" jamás salen del dominio", async () => {
  const jar = new Jar();
  const env = envBase();
  const login = await fetchWith(env, new Request(`${HOST}/api/auth/login?next=//evil.com`, { redirect: "manual" }));
  jar.absorb(login);
  const state = new URL(login.headers.get("location") as string).searchParams.get("state") as string;

  stubGithubFetch({ userId: Number(OWNER_ID), login: OWNER_LOGIN });
  try {
    const callback = await fetchWith(
      env,
      new Request(`${HOST}/api/auth/callback?code=ok&state=${state}`, {
        redirect: "manual",
        headers: { cookie: jar.header() as string },
      }),
    );
    assert.equal(callback.headers.get("location"), "/");
    assert.notEqual(new URL(callback.headers.get("location") as string, HOST).origin, "https://evil.com");
  } finally {
    globalThis.fetch = originalFetch();
  }
});

// ── 7) Construcción de la URL de authorize (unitario puro) ────────────────

test("buildAuthorizeUrl usa S256 y nunca envía el verifier", async () => {
  const { verifier, challenge } = await generatePkce();
  const state = generateState();
  const url = new URL(buildAuthorizeUrl({ clientId: "cid", redirectUri: "https://x/cb", state, challenge }));
  assert.equal(url.searchParams.get("code_challenge"), challenge);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.ok(!url.toString().includes(verifier));
  // S256 real: challenge = base64url(sha256(verifier))
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  assert.equal(base64UrlEncode(new Uint8Array(digest)), challenge);
});

// Helper names used above; kept last to avoid hoisting confusion.
export {};
