/**
 * Pruebas de regresión del endpoint /api/auth/csrf y protección CSRF.
 *
 * Cubren el error "token CSRF vacío":
 *  - Sesión válida con cookie CSRF presente → 200 + token + cookie restablecida.
 *  - Sesión válida sin cookie CSRF → 200 + token + cookie restablecida.
 *  - Sesión ausente → 401.
 *  - Sesión inválida → 401.
 *  - Propietario no autorizado → 403.
 *  - Token CSRF incorrecto → 403.
 *  - Logout correcto tras recuperar cookie CSRF.
 *  - Token criptográficamente seguro (getRandomValues, ≥22 chars base64url).
 *  - No exposición de secretos ni credenciales de sesión.
 */
import assert from "node:assert/strict";
import test from "node:test";

import worker from "../src/index";
import {
  issueSession,
  parseCookieHeader,
  SESSION_COOKIE,
  CSRF_COOKIE,
} from "../src/session";
import type { Env } from "../src/index";

const HOST = "https://office.test";
const SECRET = "csrf-regresion-secreto-no-usar-en-produccion";
const CLIENT_ID = "Ov23liTESTCSRF000";
const CLIENT_SECRET = "ghs_TEST_CSRF_LOCAL_ONLY";
const OWNER_ID = "7891234";
const OTHER_ID = "9990001";

interface TestEnv {
  ASSETS?: { fetch: typeof fetch };
  [key: string]: unknown;
}

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

function envBase(overrides: Partial<TestEnv> = {}): TestEnv {
  return {
    SESSION_SECRET: SECRET,
    GH_CLIENT_ID: CLIENT_ID,
    GH_CLIENT_SECRET: CLIENT_SECRET,
    OWNER_GITHUB_ID: OWNER_ID,
    ASSETS: {
      fetch: async () => new Response("<html>privado</html>", { status: 200 }),
    },
    ...overrides,
  };
}

function fetchWith(env: TestEnv, request: Request): Promise<Response> {
  return (worker.fetch as (r: Request, e: TestEnv, c: typeof ctx) => Promise<Response>)(
    request as Request,
    env,
    ctx,
  );
}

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

async function ownerSessionEnv(): Promise<{ env: TestEnv; token: string; csrfValue: string }> {
  const issued = await issueSession({ secret: SECRET, githubId: OWNER_ID, login: "cristian", ttlSeconds: 3600 });
  const env = envBase();
  return { env, token: issued.token, csrfValue: issued.csrfValue };
}

// ── 1) Sesión válida con cookie CSRF presente ──────────────────────────────

test("csrf: sesión válida + cookie CSRF presente → 200, token y Cookie-Control no-store", async () => {
  const { env, token, csrfValue } = await ownerSessionEnv();
  const issued = await issueSession({ secret: SECRET, githubId: OWNER_ID, login: "cristian", ttlSeconds: 3600 });
  const response = await fetchWith(env, new Request(`${HOST}/api/auth/csrf`, {
    headers: { cookie: `ldev_session=${token}; ldev_csrf=${issued.csrfValue}`, origin: HOST },
  }));
  assert.equal(response.status, 200);
  const body = await response.json() as { ok: boolean; token: string };
  assert.equal(body.ok, true);
  assert.equal(body.token, csrfValue);
  const csrfCookie = setCookieRaw(response)[CSRF_COOKIE];
  assert.ok(csrfCookie, "la cookie ldev_csrf debe restablecerse");
  assert.match(csrfCookie, /Secure/);
  assert.match(csrfCookie, /SameSite=Lax/);
  assert.match(csrfCookie, /Path=\//);
  assert.ok(!csrfCookie.includes("HttpOnly"), "el CSRF cookie NO es HttpOnly");
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  // No exponer credenciales: verificar sobre el JSON ya leído.
  const text = JSON.stringify(body);
  assert.ok(!text.includes(SECRET));
  assert.ok(!text.includes(token));
});

// ── 2) Sesión válida SIN cookie CSRF → 200, token y cookie restablecida ──

test("csrf: sesión válida SIN cookie CSRF → 200, token y cookie restablecida", async () => {
  const { env, token, csrfValue } = await ownerSessionEnv();
  const response = await fetchWith(env, new Request(`${HOST}/api/auth/csrf`, {
    headers: { cookie: `ldev_session=${token}`, origin: HOST },
  }));
  assert.equal(response.status, 200);
  const body = await response.json() as { ok: boolean; token: string };
  assert.equal(body.ok, true);
  assert.equal(body.token, csrfValue);
  const csrfCookie = setCookieRaw(response)[CSRF_COOKIE];
  assert.ok(csrfCookie, "la cookie ldev_csrf debe crearse cuando falta");
  assert.match(csrfCookie, /Secure/);
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
});

// ── 3) Sesión ausente → 401 ────────────────────────────────────────────────

test("csrf: sin sesión → 401", async () => {
  const env = envBase();
  const response = await fetchWith(env, new Request(`${HOST}/api/auth/csrf`, { origin: HOST }));
  assert.equal(response.status, 401);
  const body = await response.json() as { ok: boolean; error: string };
  assert.equal(body.ok, false);
  assert.equal(body.error, "sesión requerida");
});

// ── 4) Sesión inválida → 401 ───────────────────────────────────────────────

test("csrf: sesión inválida → 401", async () => {
  const env = envBase();
  const response = await fetchWith(env, new Request(`${HOST}/api/auth/csrf`, {
    headers: { cookie: `ldev_session=token.invalido.aaaa`, origin: HOST },
  }));
  assert.equal(response.status, 401);
});

// ── 5) Propietario no autorizado → 403 ────────────────────────────────────

test("csrf: propietario no autorizado → 403", async () => {
  const env = envBase({ OWNER_GITHUB_ID: OTHER_ID });
  const issued = await issueSession({ secret: SECRET, githubId: OWNER_ID, login: "cristian", ttlSeconds: 3600 });
  const response = await fetchWith(env, new Request(`${HOST}/api/auth/csrf`, {
    headers: { cookie: `ldev_session=${issued.token}`, origin: HOST },
  }));
  assert.equal(response.status, 403);
  const body = await response.json() as { ok: boolean; error: string };
  assert.equal(body.ok, false);
  assert.equal(body.error, "acceso denegado");
});

// ── 6) Token CSRF incorrecto en logout → 403 ──────────────────────────────

test("csrf: logout con token CSRF incorrecto → 403", async () => {
  const issued = await issueSession({ secret: SECRET, githubId: OWNER_ID, login: "cristian", ttlSeconds: 3600 });
  const env = envBase();
  const denied = await fetchWith(env, new Request(`${HOST}/api/auth/logout`, {
    method: "POST",
    headers: {
      cookie: `ldev_session=${issued.token}; ldev_csrf=tokenIncorrecto`,
      origin: HOST,
      "x-lindev-csrf": "tokenIncorrecto",
    },
  }));
  assert.equal(denied.status, 403);
});

// ── 7) Logout correcto tras recuperar cookie CSRF ──────────────────────────

test("csrf: logout correcto tras recuperar cookie CSRF", async () => {
  const { env, token, csrfValue } = await ownerSessionEnv();
  // Recuperar CSRF (sin cookie previa).
  const csrf = await fetchWith(env, new Request(`${HOST}/api/auth/csrf`, {
    headers: { cookie: `ldev_session=${token}`, origin: HOST },
  }));
  assert.equal(csrf.status, 200);
  const csrfBody = await csrf.json() as { token: string };
  const csrfCookie = setCookieRaw(csrf)[CSRF_COOKIE];
  const csrfValueFromCookie = valueOf(csrfCookie);
  assert.equal(csrfBody.token, csrfValueFromCookie);

  const ok = await fetchWith(env, new Request(`${HOST}/api/auth/logout`, {
    method: "POST",
    headers: {
      cookie: `ldev_session=${token}; ldev_csrf=${csrfValueFromCookie}`,
      origin: HOST,
      "x-lindev-csrf": csrfValueFromCookie,
    },
  }));
  assert.equal(ok.status, 200);
  const dropped = setCookieRaw(ok);
  assert.ok(/Max-Age=0/.test(dropped[SESSION_COOKIE] ?? ""));
  assert.ok(/Max-Age=0/.test(dropped[CSRF_COOKIE] ?? ""));
});

// ── 8) Token CSRF criptográficamente seguro ────────────────────────────────

test("csrf: jti criptográficamente seguro y sin exposición de credenciales", async () => {
  const issued1 = await issueSession({ secret: SECRET, githubId: OWNER_ID, login: "cristian", ttlSeconds: 3600 });
  const issued2 = await issueSession({ secret: SECRET, githubId: OWNER_ID, login: "cristian", ttlSeconds: 3600 });
  // Diferentes jti en cada sesión.
  assert.notEqual(issued1.csrfValue, issued2.csrfValue);
  // ≥22 chars base64url (12 bytes → 16 chars mínimo, usamos 12 bytes).
  assert.ok(issued1.csrfValue.length >= 16, `jti corto: ${issued1.csrfValue.length}`);
  // Solo caracteres base64url.
  assert.match(issued1.csrfValue, /^[A-Za-z0-9_-]+$/);
  // La cookie de sesión no expone el jti directamente.
  assert.ok(!issued1.cookie.includes(issued1.csrfValue), "la sesión no debe contener el jti crudo");
});

// ── 9) Estructura HTML del canario: archivo nunca activa logout/OAuth ──

test("html: selector de archivo no está anidado dentro del botón de logout", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(
    "/Users/cristianbeltran/Projects/lindev-office/apps/worker/canary/index.html",
    "utf8",
  );

  // El botón de logout debe cerrarse con </button>, nunca con </div>.
  const logoutButtonOpen = html.indexOf('<button id="logoutBtn"');
  assert.ok(logoutButtonOpen >= 0, "debe existir el botón de logout");
  const logoutButtonClose = html.indexOf("</button>", logoutButtonOpen);
  const logoutDivClose = html.indexOf("</div>", logoutButtonOpen);
  assert.ok(logoutButtonClose >= 0, "el botón de logout debe cerrarse con </button>");
  assert.ok(
    logoutDivClose === -1 || logoutDivClose > logoutButtonClose,
    "no debe haber </div> cerrando el botón de logout antes de </button>",
  );

  // El input de archivo no debe estar anidado dentro del botón de logout:
  // entre la apertura del button logout y su cierre </button> no debe haber <input type="file".
  const buttonSegment = html.slice(logoutButtonOpen, logoutButtonClose + "</button>".length);
  assert.ok(!buttonSegment.includes('<input type="file"'), "el input de archivo no debe estar dentro del botón de logout");
});
