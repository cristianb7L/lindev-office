/**
 * Worker privado de LinDev Office — Fase 1b: sesión propia GitHub OAuth.
 *
 * Reglas de exposición (requisito 5): NADA se sirve antes de la verificación.
 * Con `assets.run_worker_first = true` TODOS los requests (estáticos y API)
 * pasan por este worker:
 *   - /api/health y /api/auth/* → únicos endpoints públicos (mínimos).
 *   - Estáticos → se sirven SOLO con sesión válida, vía binding ASSETS.
 *   - /api/* privado → sesión válida + CSRF en métodos que mutan estado.
 *
 * Lo que NO hace este archivo: tocar D1 (aún no creada), llamar a Meta,
 * exponer secretos (GH_CLIENT_SECRET / SESSION_SECRET = Worker Secrets).
 */

import {
  buildAuthorizeUrl,
  exchangeCodeForToken,
  fetchGithubIdentity,
  generatePkce,
  generateState,
  isAllowedOwner,
} from "./github-oauth";
import {
  assertCsrf,
  base64UrlDecode,
  base64UrlEncode,
  CSRF_COOKIE,
  extractSessionClaims,
  issueSession,
  OAUTH_COOKIE,
  parseCookieHeader,
  safeEqual,
  serializeCookie,
  SESSION_COOKIE,
  type SessionClaims,
} from "./session";

export interface Env {
  /** Binding de assets estáticos: requerido con run_worker_first=true. */
  ASSETS?: { fetch: typeof fetch };

  // Identificadores PÚBLICOS (variables, no secretos):
  /** Client ID de la GitHub OAuth App (público por diseño). */
  GH_CLIENT_ID?: string;
  /** Tu id numérico de GitHub: https://api.github.com/users/<login> → .id */
  OWNER_GITHUB_ID?: string;

  // SECRETOS — nunca en el repo ni en el frontend:
  /** Clave HMAC para firmar cookies (wrangler secret put SESSION_SECRET). */
  SESSION_SECRET?: string;
  /** Client secret de la OAuth App (wrangler secret put GH_CLIENT_SECRET). */
  GH_CLIENT_SECRET?: string;
}

const OAUTH_FLOW_TTL_SECONDS = 600; // el code de GitHub vive 10 min
const SESSION_TTL_SECONDS = 12 * 3600; // 12 h; cierro por logout o por expiración

function authPath(pathname: string): boolean {
  return pathname.startsWith("/api/auth/");
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function responseWithCookies(base: Response, setCookies: string[]): Response {
  for (const setCookie of setCookies) base.headers.append("Set-Cookie", setCookie);
  return base;
}

function redirect(location: string, setCookies: string[] = []): Response {
  return responseWithCookies(new Response(null, { status: 302, headers: { location } }), setCookies);
}

/** Solo paths internos empezando con "/", nunca "//" ni "\" (open-redirect duro). */
function sanitizeNextPath(value: string | null): string {
  if (!value) return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\") || value.includes("\r") || value.includes("\n")) return "/";
  return value;
}

// ── Token de flujo OAuth: cookie firmada HTPPOnly con state + PKCE ─────────

interface OauthFlowClaims {
  state: string;
  /** PKCE code_verifier (solo se usa dentro del intercambio, nunca expuesto). */
  v: string;
  /** Destino post-login saneado. */
  to: string;
  iat: number;
  exp: number;
}

async function signHmac(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return base64UrlEncode(new Uint8Array(signature));
}

async function issueFlowToken(secret: string, claims: OauthFlowClaims): Promise<string> {
  const payloadPart = base64UrlEncode(JSON.stringify(claims));
  const signature = await signHmac(secret, payloadPart);
  return `${payloadPart}.${signature}`;
}

async function parseFlowToken(secret: string, token: string | undefined): Promise<OauthFlowClaims | null> {
  if (!token || !token.includes(".")) return null;
  const [payloadPart, signature] = token.split(".");
  const expected = await signHmac(secret, payloadPart);
  if (!safeEqual(signature, expected)) return null;
  try {
    const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadPart))) as OauthFlowClaims;
    if (typeof claims.state !== "string" || typeof claims.v !== "string") return null;
    if (typeof claims.exp !== "number" || claims.exp < Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}

const dropOAuthCookie = serializeCookie(OAUTH_COOKIE, "", { maxAge: 0, sameSite: "Lax" });

// ── Rutas auth (únicas públicas) ───────────────────────────────────────────

async function handleAuthRoutes(request: Request, url: URL, env: Env): Promise<Response> {
  const path = url.pathname;

  // GET /api/auth/login → redirige a GitHub con state + PKCE S256.
  if (path === "/api/auth/login" && request.method === "GET") {
    if (!env.GH_CLIENT_ID || !env.SESSION_SECRET) {
      return json(503, {
        ok: false,
        error: "autenticación no configurada (faltan GH_CLIENT_ID o SESSION_SECRET como variables/secret del Worker)",
      });
    }
    const { verifier, challenge } = await generatePkce();
    const state = generateState();
    const claims: OauthFlowClaims = {
      state,
      v: verifier,
      to: sanitizeNextPath(url.searchParams.get("next")),
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + OAUTH_FLOW_TTL_SECONDS,
    };
    // Cookie firmada HttpOnly: el verifier NUNCA llega al frontend.
    const flowCookie = serializeCookie(OAUTH_COOKIE, await issueFlowToken(env.SESSION_SECRET, claims), {
      maxAge: OAUTH_FLOW_TTL_SECONDS,
      sameSite: "Lax",
    });
    const authorizeUrl = buildAuthorizeUrl({
      clientId: env.GH_CLIENT_ID,
      redirectUri: `${url.origin}/api/auth/callback`,
      state,
      challenge,
    });
    return redirect(authorizeUrl, [flowCookie]);
  }

  // GET /api/auth/callback → valida state, intercambia code con code_verifier,
  // verifica identidad vía api.github.com y exige el id del propietario.
  if (path === "/api/auth/callback" && request.method === "GET") {
    const githubError = url.searchParams.get("error");
    if (githubError) {
      return json(400, { ok: false, error: `GitHub rechazó el inicio de sesión: ${githubError}` });
    }
    if (!env.SESSION_SECRET || !env.GH_CLIENT_ID || !env.GH_CLIENT_SECRET || !env.OWNER_GITHUB_ID) {
      return json(503, { ok: false, error: "autenticación no configurada" });
    }
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const cookies = parseCookieHeader(request.headers.get("cookie"));
    const flow = await parseFlowToken(env.SESSION_SECRET, cookies[OAUTH_COOKIE]);
    if (!code || !state || !flow || flow.state !== state) {
      return responseWithCookies(
        json(403, { ok: false, error: "state inválido o expirado (posible CSRF); inicia de nuevo" }),
        [dropOAuthCookie],
      );
    }

    const exchange = await exchangeCodeForToken({
      code,
      verifier: flow.v,
      clientId: env.GH_CLIENT_ID,
      clientSecret: env.GH_CLIENT_SECRET,
      redirectUri: `${url.origin}/api/auth/callback`,
    });
    if (!exchange.ok) {
      return responseWithCookies(json(400, { ok: false, error: `intercambio rechazado: ${exchange.error}` }), [
        dropOAuthCookie,
      ]);
    }
    const identity = await fetchGithubIdentity(exchange.accessToken);
    if (!isAllowedOwner(identity, env.OWNER_GITHUB_ID)) {
      // Sin sesión ni detalles reveladores hacia no-propietarios.
      return responseWithCookies(json(403, { ok: false, error: "acceso denegado" }), [dropOAuthCookie]);
    }
    const session = await issueSession({
      secret: env.SESSION_SECRET,
      githubId: identity.id,
      login: identity.login,
      ttlSeconds: SESSION_TTL_SECONDS,
    });
    return redirect(sanitizeNextPath(flow.to), [session.cookie, session.csrfCookie, dropOAuthCookie]);
  }

  // GET /api/auth/csrf → devuelve el token doble-submit (cookie no HttpOnly).
  if (path === "/api/auth/csrf" && request.method === "GET") {
    const cookies = parseCookieHeader(request.headers.get("cookie"));
    return json(200, { ok: true, token: cookies[CSRF_COOKIE] ?? null });
  }

  // POST /api/auth/logout → exige sesión + CSRF; borra cookies.
  if (path === "/api/auth/logout" && request.method === "POST") {
    if (!env.SESSION_SECRET) return json(503, { ok: false, error: "autenticación no configurada" });
    const session: SessionClaims | null = await extractSessionClaims(request, env.SESSION_SECRET);
    if (!session) return json(401, { ok: false, error: "sin sesión activa" });
    if (!(await assertCsrf(request, session))) {
      return json(403, { ok: false, error: "CSRF: token u Origin ausente/incorrecto" });
    }
    const dropSession = serializeCookie(SESSION_COOKIE, "", { maxAge: 0, sameSite: "Lax" });
    const dropCsrf = serializeCookie(CSRF_COOKIE, "", { maxAge: 0, sameSite: "Lax", httpOnly: false });
    return responseWithCookies(json(200, { ok: true, loggedOut: true }), [dropSession, dropCsrf]);
  }

  return json(404, { ok: false, error: `ruta auth no encontrada: ${request.method} ${path}` });
}

// ── Fetch principal ────────────────────────────────────────────────────────

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // 1) Diagnóstico público mínimo, sin datos.
    if (url.pathname === "/api/health") {
      return json(200, {
        ok: true,
        service: "lindev-office-worker",
        phase: "1b-github-oauth",
        auth: "github-oauth-pkce",
        publishCron: "0 17 * * * (12:00 Bogotá)",
        dataBound: false,
      });
    }

    // 2) Rutas auth (públicas y mínimas).
    if (authPath(url.pathname)) {
      return handleAuthRoutes(request, url, env);
    }

    // 3) TODO lo demás exige sesión.
    if (!env.SESSION_SECRET) {
      return json(503, { ok: false, error: "autenticación no configurada" });
    }
    const session = await extractSessionClaims(request, env.SESSION_SECRET);
    const isApi = url.pathname === "/api" || url.pathname.startsWith("/api/");

    if (!session) {
      if (isApi) {
        return json(401, { ok: false, error: "sesión requerida", loginUrl: "/api/auth/login" });
      }
      const loginUrl = new URL("/api/auth/login", url.origin);
      loginUrl.searchParams.set("next", url.pathname + url.search);
      return redirect(loginUrl.toString());
    }

    // 4) CSRF en TODO método que muta estado (fuera de las rutas auth).
    if (request.method !== "GET" && request.method !== "HEAD" && !authPath(url.pathname)) {
      if (!(await assertCsrf(request, session))) {
        return json(403, { ok: false, error: "CSRF: token u Origin ausente/incorrecto" });
      }
    }

    // 5) API privada.
    if (isApi) {
      if (url.pathname === "/api/whoami") {
        return json(200, {
          ok: true,
          id: session.id,
          login: session.login,
          signedInAt: new Date(session.iat * 1000).toISOString(),
          expiresAt: new Date(session.exp * 1000).toISOString(),
        });
      }
      return json(404, { ok: false, error: `ruta no encontrada: ${request.method} ${url.pathname}` });
    }

    // 6) Estático privado: se sirve SOLO tras sesión válida.
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return json(503, {
      ok: false,
      error: "assets no configurados: corre `pnpm --filter web build` (canario usa ./canary)",
    });
  },

  async scheduled(_event: ScheduledController, _env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        console.log(JSON.stringify({
          cron: "autopublish",
          env: "dry-run",
          firedAt: new Date().toISOString(),
          note: "12:00 Bogotá — sin bindings: no se publicó nada por diseño",
        }));
      })(),
    );
  },
};
