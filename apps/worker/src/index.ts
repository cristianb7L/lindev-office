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
 * D1 se accede solo después de validar sesión, propietario y CSRF.
 * No llama a Meta ni expone secretos (Worker Secrets).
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
import {
  OwnerStore,
  StoreError,
  httpStatusForStoreError,
} from "./db/types";
import * as store from "./db/store";
import * as migration from "./db/migration";

/** D1 binding (Fase 2). En pruebas locales es el stub de node:sqlite. */
interface D1DatabaseLike {
  prepare: (sql: string) => unknown;
  batch: (statements: unknown[]) => Promise<unknown>;
}

export interface Env {
  /** Binding de assets estáticos: requerido con run_worker_first=true. */
  ASSETS?: { fetch: typeof fetch };

  /** Binding D1 (Fase 2). Esquema vía wrangler d1 migrations — nunca en runtime. */
  DB?: D1Database;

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

/** Contexto de sesión ya verificada, listo para el repositorio. */
interface ApiContext {
  session: SessionClaims;
  env: Env;
}

function ownerStoreOf(ctx: ApiContext): OwnerStore {
  return { db: ctx.env.DB as D1Database, ownerId: ctx.session.id };
}

async function readJsonBody(request: Request, limitBytes = 8 * 1024 * 1024): Promise<unknown> {
  const text = await request.text();
  if (text.length > limitBytes) {
    throw new StoreError("validation", `cuerpo demasiado grande (${text.length} bytes)`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new StoreError("validation", "cuerpo no es JSON válido");
  }
}

function storeErrorToResponse(err: StoreError): Response {
  return json(httpStatusForStoreError(err), {
    ok: false,
    error: err.message,
    ...(err.detail ? { detail: err.detail } : {}),
  });
}

/** Traduce StoreError → Response; valida también que no sea otro error. */
function safeApi(handler: () => Promise<Response>): Promise<Response> {
  return handler().catch((err: unknown) => {
    if (err instanceof StoreError) return storeErrorToResponse(err);
    return json(500, { ok: false, error: "error interno de la API" });
  });
}

function idFromPath(url: URL, entity: string): string | null {
  const parts = url.pathname.split("/").filter(Boolean); // ["api","v1",entity, id?]
  const rest = parts.slice(3);
  if (rest.length === 0) return null;
  if (rest.length === 1) return decodeURIComponent(rest[0]);
  return null; // /api/v1/<entity>/a/b no existe
}

/** Handler /api/v1*: sesión verificada + owner + CSRF en mutaciones. */
async function handleApiV1(request: Request, url: URL, session: SessionClaims, env: Env): Promise<Response> {
  if (!env.DB) {
    return json(503, { ok: false, error: "base de datos no configurada (binding DB ausente)" });
  }
  // Defensa en profundidad: aunque el gate global ya lo garantiza en login,
  // cada operación de la API re-verifica el propietario explícitamente.
  if (!env.OWNER_GITHUB_ID?.trim()) {
    return json(503, { ok: false, error: "propietario no configurado" });
  }
  if (session.id !== env.OWNER_GITHUB_ID.trim()) {
    return json(403, { ok: false, error: "acceso denegado" });
  }
  const mutating = request.method !== "GET" && request.method !== "HEAD";
  const ctx: ApiContext = { session, env };

  // CSRF Independientemente del gate global (por si la política cambia).
  if (mutating && !(await assertCsrf(request, session))) {
    return json(403, { ok: false, error: "CSRF: token u Origin ausente/incorrecto" });
  }

  return safeApi(async () => {
    const parts = url.pathname.split("/").filter(Boolean);
    const resource = parts[2]; // campaigns | contents | designs | history | import | export | compare | integrity | wipe
    const id = parts.length > 3 ? decodeURIComponent(parts[3]) : null;

    switch (resource) {
      // ── Resumen ──
      case "summary": {
        if (request.method !== "GET") return json(405, { ok: false, error: "método no permitido" });
        const summary = await store.ownerSummary(ownerStoreOf(ctx));
        return json(200, { ok: true, ...summary, tables: ["campaigns", "contents", "designs", "creative_history"] });
      }

      // ── Importación / comparación / exportación ──
      case "import": {
        if (request.method !== "POST") return json(405, { ok: false, error: "método no permitido" });
        const body = (await readJsonBody(request)) as { file?: unknown; mode?: string; allowOverwrite?: boolean; confirmConflicts?: boolean };
        const allowOverwrite = body.allowOverwrite === true;
        const plan = await migration.planImport(ownerStoreOf(ctx), body.file, { allowOverwrite });
        const mode = body.mode === "apply" ? "apply" : "dry-run";
        if (mode === "apply" && allowOverwrite) {
          const conflicts = plan.keys.flatMap((k) => k.overwrites.map((c) => ({ key: k.key, id: c.id })));
          if (conflicts.length > 0 && body.confirmConflicts !== true) {
            return json(409, {
              ok: false,
              error: "conflictos detectados: sobrescribir exige confirmConflicts=true además de allowOverwrite=true",
              conflicts,
            });
          }
        }
        const summary = await migration.applyImport(ownerStoreOf(ctx), plan, mode);
        return json(200, summary);
      }

      case "compare": {
        if (request.method !== "POST") return json(405, { ok: false, error: "método no permitido" });
        const body = await readJsonBody(request);
        const result = await migration.compareBackup(ownerStoreOf(ctx), (body as { file?: unknown }).file);
        return json(200, { ok: true, ...result });
      }

      case "export": {
        if (request.method !== "GET") return json(405, { ok: false, error: "método no permitido" });
        const backup = await migration.exportBackup(ownerStoreOf(ctx));
        return json(200, { ok: true, backup });
      }

      case "integrity": {
        if (request.method !== "GET") return json(405, { ok: false, error: "método no permitido" });
        const issues = await store.integrityReport(ownerStoreOf(ctx));
        return json(200, { ok: true, issues, clean: issues.length === 0 });
      }

      case "wipe": {
        if (request.method !== "POST") return json(405, { ok: false, error: "método no permitido" });
        const body = (await readJsonBody(request)) as { confirm?: string };
        await migration.wipeOwnerData(ownerStoreOf(ctx), body.confirm);
        return json(200, { ok: true, wiped: true });
      }

      // ── Historial creativo ──
      case "history": {
        const st = ownerStoreOf(ctx);
        if (id === "clear" && request.method === "POST") {
          const body = (await readJsonBody(request)) as { confirm?: boolean };
          await store.clearHistory(st, body.confirm === true);
          return json(200, { ok: true, cleared: true });
        }
        if (request.method === "GET" && id === null) {
          return json(200, { ok: true, entries: await store.listHistory(st) });
        }
        if (request.method === "POST" && id === null) {
          const body = await readJsonBody(request);
          const result = await store.appendHistory(st, body as { format: string; familyId: string; timestamp: number });
          return json(result.created ? 201 : 200, { ok: true, ...result });
        }
        return json(405, { ok: false, error: "método o ruta no permitidos" });
      }

      // ── CRUD: campaigns / contents / designs ──
      case "campaigns":
      case "contents":
      case "designs": {
        const st = ownerStoreOf(ctx);
        if (id === null) {
          if (request.method === "GET") {
            const list =
              resource === "campaigns" ? await store.listCampaigns(st)
              : resource === "contents" ? await store.listContents(st)
              : await store.listDesigns(st);
            return json(200, { ok: true, items: list.map((entry) => entry.record), source: [...new Set(list.map((e) => e.source))] });
          }
          if (request.method === "POST") {
            const input = await readJsonBody(request);
            if (resource === "campaigns") await store.createCampaign(st, input as never);
            else if (resource === "contents") await store.createContent(st, input as never);
            else await store.createDesign(st, input as never);
            return json(201, { ok: true, id: (input as { id: string }).id, source: "api" });
          }
          return json(405, { ok: false, error: "método no permitido" });
        }
        // /api/v1/<entity>/<id>
        if (request.method === "GET") {
          return json(200, { ok: true, ...(await readById(st, resource, id)) });
        }
        if (request.method === "PUT") {
          const input = await readJsonBody(request);
          await updateById(st, resource, id, input);
          return json(200, { ok: true, id });
        }
        if (request.method === "DELETE") {
          const urlParams = url.searchParams;
          const confirm = urlParams.get("confirm") === "1" || urlParams.get("confirm") === "true";
          await deleteById(st, resource, id, confirm);
          return json(200, { ok: true, id, deleted: true });
        }
        return json(405, { ok: false, error: "método no permitido" });
      }

      default:
        return json(404, { ok: false, error: `ruta v1 no encontrada: ${request.method} ${url.pathname}` });
    }
  });
}

/** Fuente (backup/api) de un registro recién creado. */
async function readById(st: OwnerStore, resource: string, id: string): Promise<Record<string, unknown>> {
  if (resource === "campaigns") {
    const found = await store.getCampaign(st, id);
    return { record: found.record, source: found.source };
  }
  if (resource === "contents") {
    const found = await store.getContent(st, id);
    return { record: found.record, source: found.source };
  }
  const found = await store.getDesign(st, id);
  return { record: found.record, source: found.source };
}

async function updateById(st: OwnerStore, resource: string, id: string, input: unknown): Promise<void> {
  if (resource === "campaigns") await store.updateCampaign(st, id, input as never);
  else if (resource === "contents") await store.updateContent(st, id, input as never);
  else await store.updateDesign(st, id, input as never);
}

async function deleteById(st: OwnerStore, resource: string, id: string, confirmDependents: boolean): Promise<void> {
  if (resource === "campaigns") await store.deleteCampaign(st, id, confirmDependents);
  else if (resource === "contents") await store.deleteContent(st, id);
  else await store.deleteDesign(st, id, confirmDependents);
}

const OAUTH_FLOW_TTL_SECONDS = 600; // el code de GitHub vive 10 min
const SESSION_TTL_SECONDS = 12 * 3600; // 12 h; cierro por logout o por expiración

function authPath(pathname: string): boolean {
  return pathname.startsWith("/api/auth/");
}

function isApiV1(pathname: string): boolean {
  return pathname === "/api/v1" || pathname.startsWith("/api/v1/");
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function responseWithCookies(
    base: Response,
    setCookies: string[],
    extraHeaders: Record<string, string> = {},
): Response {
    for (const setCookie of setCookies) base.headers.append("Set-Cookie", setCookie);
    for (const [key, value] of Object.entries(extraHeaders)) {
        base.headers.append(key, value);
    }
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
  // Requiere sesión válida y propietario autorizado. Nunca expone la sesión ni
  // el secreto; solo devuelve el jti de la sesión como token CSRF y reestablece
  // la cookie ldev_csrf cuando falte.
  if (path === "/api/auth/csrf" && request.method === "GET") {
    if (!env.SESSION_SECRET) {
      return json(503, { ok: false, error: "autenticación no configurada" });
    }
    const session = await extractSessionClaims(request, env.SESSION_SECRET);
    if (!session) {
      return json(401, { ok: false, error: "sesión requerida" });
    }
    if (!env.OWNER_GITHUB_ID?.trim()) {
      return json(503, { ok: false, error: "propietario no configurado" });
    }
    if (session.id !== env.OWNER_GITHUB_ID.trim()) {
      return json(403, { ok: false, error: "acceso denegado" });
    }
    const csrfCookie = serializeCookie(CSRF_COOKIE, session.jti, {
      maxAge: SESSION_TTL_SECONDS,
      httpOnly: false,
      sameSite: "Lax",
    });
    return responseWithCookies(
      json(200, { ok: true, token: session.jti }),
      [csrfCookie],
      { "cache-control": "no-store" },
    );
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
        phase: env.DB ? "2-d1" : "1b-github-oauth",
        auth: "github-oauth-pkce",
        publishCron: "0 17 * * * (12:00 Bogotá)",
        dataBound: Boolean(env.DB),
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

    // Revalidar también sesiones anteriores si cambia o falta el propietario.
    if (!env.OWNER_GITHUB_ID?.trim()) {
      return json(503, { ok: false, error: "propietario no configurado" });
    }
    if (session.id !== env.OWNER_GITHUB_ID.trim()) {
      return json(403, { ok: false, error: "acceso denegado" });
    }

    // 4) CSRF en TODO método que muta estado (fuera de las rutas auth).
    if (request.method !== "GET" && request.method !== "HEAD" && !authPath(url.pathname)) {
      if (!(await assertCsrf(request, session))) {
        return json(403, { ok: false, error: "CSRF: token u Origin ausente/incorrecto" });
      }
    }

    // 5) API privada.
    if (isApi) {
      // Fase 2: D1 (campañas, contenidos, diseños, historial) — toda /api/v1
      // exige sesión + owner + CSRF (mutaciones) ya resueltos arriba.
      if (isApiV1(url.pathname)) {
        return handleApiV1(request, url, session, env);
      }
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
