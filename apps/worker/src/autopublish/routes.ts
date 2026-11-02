/** Authenticated owner routes; index.ts supplies session, CSRF and safeApi. */
import { json, readJsonBody } from "../http";
import { safeEqual } from "../session";
import { StoreError, type OwnerStore } from "../db/types";
import * as store from "../db/autopublish-store";
import * as marketing from "../db/store";
import { buildMetaAuthorizeUrl, exchangeMetaCodeForToken, fetchMetaAccounts, fetchMetaPermissions, validateMetaToken, encryptToken, decryptToken, requiredScopes, logMetaDiagnostics, type MetaPage } from "../meta/connector";
import { DEFAULT_SCHEDULE, DAYS, bogotaNoon, supportedFormat, type AutoPublishEnv, type Platform, type ContentType, type WeeklySchedule } from "./types";
import { saveMedia, mediaUrls, publicOrigin, sha256 } from "./media";
import { runAutoPublish, runtimeState, setRuntimeMode, type RuntimeMode } from "./runner";
import * as editorial from "./editorial";

const fail = (message: string): never => { throw new StoreError("validation", message); };
const platformOf = (value: unknown): Platform => value === "instagram" || value === "facebook" ? value : fail("Plataforma inválida");
const formatOf = (value: unknown): ContentType => ["post", "carousel", "reel", "historia"].includes(String(value)) ? value as ContentType : fail("Formato inválido");
const stringOf = (value: unknown, name: string): string => typeof value === "string" && value.trim() ? value.trim() : fail(`${name} requerido`);
/** Nonces de ingest usados en la ventana de validez (anti-replay en memoria). */
const INGEST_NONCE_TTL_SECONDS = 300;
const ingestNonceStore = new Map<string, { usedAt: number }>();
function ingestNonceCleanup(): void {
  const now = Date.now();
  for (const [nonce, entry] of ingestNonceStore.entries()) {
    if (now - entry.usedAt > INGEST_NONCE_TTL_SECONDS * 1000) ingestNonceStore.delete(nonce);
  }
}

ingestNonceCleanup();


async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Autenticación HMAC del pipeline autónomo (Action ↔ Worker).
 *
 * Corrige la afirmación previa del informe: el esquema anterior solo
 * comparaba SHA-256(secreto) contra el valor enviado, sin timestamp ni
 * nonce, por lo que era vulnerable a replay. Este esquema firma método,
 * ruta, timestamp, nonce y cuerpo, con ventana de validez corta (±5 min)
 * y detección de nonce reutilizado.
 *
 * Cabeceras: x-lindev-ingest-ts, x-lindev-ingest-nonce, x-lindev-ingest-sig
 */
async function ingestAuthorized(request: Request, env: AutoPublishEnv): Promise<boolean> {
  const secret = (env as { AUTOPUBLISH_INGEST_SECRET?: string }).AUTOPUBLISH_INGEST_SECRET ?? "";
  if (!secret) return false;
  const tsHeader = request.headers.get("x-lindev-ingest-ts");
  const nonce = request.headers.get("x-lindev-ingest-nonce");
  const sig = request.headers.get("x-lindev-ingest-sig");
  if (!tsHeader || !nonce || !sig) return false;
  const ts = Number(tsHeader);
  if (!Number.isFinite(ts)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > INGEST_NONCE_TTL_SECONDS) return false;
  // Anti-replay: el nonce no debe haberse usado dentro de la ventana.
setInterval(ingestNonceCleanup, INGEST_NONCE_TTL_SECONDS * 1000);
ingestNonceCleanup();
  if (ingestNonceStore.has(nonce)) return false;
  // Cuerpo: leer del clone para no consumir el stream original.
  const bodyText = await request.clone().text();
  const bodyHash = await sha256Hex(bodyText);
  const url = new URL(request.url);
  const canonical = `${request.method.toUpperCase()}\n${url.pathname}\n${ts}\n${nonce}\n${bodyHash}`;
  const expected = await hmacSha256Hex(secret, canonical);
  if (!safeEqual(expected, sig)) return false;
  ingestNonceStore.set(nonce, { usedAt: nowSec * 1000 });
  return true;
}
async function bodyOf(request: Request): Promise<Record<string, unknown>> {
  const body = await readJsonBody(request, 1_250_000);
  if (!body || typeof body !== "object" || Array.isArray(body)) fail("Se requiere un objeto JSON");
  return body as Record<string, unknown>;
}
function oauthConfig(env: AutoPublishEnv) {
  if (!env.META_APP_ID || !env.META_APP_SECRET || !env.META_ENCRYPTION_SECRET) throw new StoreError("storage", "Configurar META_APP_ID, META_APP_SECRET y META_ENCRYPTION_SECRET en el Worker");
  return { clientId: env.META_APP_ID, clientSecret: env.META_APP_SECRET, secret: env.META_ENCRYPTION_SECRET, loginConfigId: env.META_LOGIN_CONFIG_ID, redirectUri: `${publicOrigin(env)}/api/v1/autopublish/connections/callback` };
}
async function getSchedule(st: OwnerStore): Promise<WeeklySchedule> {
  const saved = await marketing.metaGet(st, "autopublish_weekly_schedule");
  if (!saved) return DEFAULT_SCHEDULE;
  try { return validateSchedule(JSON.parse(saved)); } catch { return DEFAULT_SCHEDULE; }
}
function validateSchedule(input: Record<string, unknown>): WeeklySchedule {
  if (Object.keys(input).some(k => !DAYS.includes(k as typeof DAYS[number]))) fail("Día de calendario inválido");
  const schedule = { ...DEFAULT_SCHEDULE, ...input };
  for (const day of DAYS) {
    const formats = schedule[day];
    if (!Array.isArray(formats) || formats.length > 4) fail(`Formatos inválidos en ${day}`);
    schedule[day] = [...new Set(formats.map(f => formatOf(String(f) === "story" ? "historia" : f)))];
  }
  return schedule as WeeklySchedule;
}

export async function handleAutopublishApi(request: Request, url: URL, session: { id: string; login: string }, env: AutoPublishEnv): Promise<Response> {
  if (!env.DB) return json(503, { ok: false, error: "base de datos no configurada" });
  const st: OwnerStore = { db: env.DB, ownerId: session.id };
  const [resource, id, action, extra] = url.pathname.split("/").filter(Boolean).slice(3);
  if (extra) return json(404, { ok: false, error: "ruta no encontrada" });
  if (resource === "status" && request.method === "GET") {
    const runtime = await runtimeState(st);
    return json(200, { ok: true, enabled: runtime.mode === "active" && env.AUTOPUBLISH_ENABLED !== "false", mode: runtime.mode, killSwitch: env.AUTOPUBLISH_ENABLED === "false", timezone: "America/Bogota", time: "12:00", formats: { instagram: ["post", "carousel", "historia"], facebook: ["post", "carousel"] }, configured: !!(env.META_APP_ID && env.META_APP_SECRET && env.META_ENCRYPTION_SECRET && env.AUTOPUBLISH_PUBLIC_ORIGIN), unifiedLogin: !!env.META_LOGIN_CONFIG_ID, ingestConfigured: !!(env as { AUTOPUBLISH_INGEST_SECRET?: string }).AUTOPUBLISH_INGEST_SECRET });
  }
  // ── Modo del cron: activar / pausar / dry-run desde el panel (persistente) ──
  if (resource === "runtime" && !id) {
    if (request.method === "GET") {
      const state = await runtimeState(st);
      return json(200, { ok: true, ...state, killSwitch: env.AUTOPUBLISH_ENABLED === "false", configured: !!(env.DB && env.OWNER_GITHUB_ID && env.META_ENCRYPTION_SECRET) });
    }
    if (request.method === "POST") {
      const body = await bodyOf(request);
      const mode = body.mode;
      if (mode !== "active" && mode !== "paused" && mode !== "dry_run") fail("mode debe ser active | paused | dry_run");
      const state = await setRuntimeMode(st, mode as RuntimeMode);
      return json(200, { ok: true, ...state });
    }
  }
  // ── Panel de planificación (Fase 3): qué fechas están listas / pendientes ──
  if (resource === "planning" && !id && request.method === "GET") {
    const overview = await editorial.planningOverview(st);
    const pending = await editorial.listPendingDesigns(st);
    return json(200, { ok: true, ...overview, pendingPrepare: pending.map(p => ({ date: p.date, format: p.format })), carouselEnabled: editorial.DEFAULT_AUTONOMOUS_CONFIG.carouselEnabled });
  }
  if (resource === "planning" && id === "regenerate" && request.method === "POST") {
    const body = await bodyOf(request);
    await editorial.regeneratePendingDesign(st, stringOf(body.date, "date"));
    return json(200, { ok: true, regenerated: true });
  }
  // ── Pipeline de render autónomo (Action GitHub) — sin sesión, con HMAC ──
  // La Action no tiene sesión del propietario: entra por handleAutopublishIngest
  // (index.ts la deriva aquí antes del gate de sesión).
  if (resource === "media" && !id && request.method === "POST") {
    const body = await bodyOf(request);
    return json(201, { ok: true, media: await saveMedia(st, body.base64) });
  }
  if (resource === "connections") {
    if (!id && request.method === "GET") return json(200, { ok: true, connections: await store.listMetaConnections(st) });
    if (!id || id === "authorize") {
      if (request.method !== "POST") return json(404, { ok: false, error: "ruta no encontrada" });
      const body = await bodyOf(request);
      const platform = platformOf(body.platform);
      const cfg = oauthConfig(env);
      logMetaDiagnostics({ stage: "authorize_start", detail: `${platform}|config_id:${cfg.loginConfigId ? "set" : "unset"}` });
      const state = crypto.randomUUID();
      // Bounded ephemeral state cleanup; never touches marketing or publication data.
      await st.db.prepare("DELETE FROM auto_publish_oauth WHERE owner_id = ? AND expires_at < ?").bind(st.ownerId, Date.now()).run();
      await st.db.prepare("INSERT INTO auto_publish_oauth(state, owner_id, data, expires_at) VALUES (?, ?, ?, ?)")
        .bind(state, st.ownerId, JSON.stringify({ kind: "authorize", platform, redirectUri: cfg.redirectUri }), Date.now() + 600_000).run();
      return json(200, { ok: true, authorizeUrl: buildMetaAuthorizeUrl({ clientId: cfg.clientId, redirectUri: cfg.redirectUri, state, platform, loginConfigId: cfg.loginConfigId }), state });
    }
    if (id === "callback" && request.method === "GET") {
      const cfg = oauthConfig(env);
      const state = url.searchParams.get("state") ?? "";
      const flow = await (async () => {
        try {
          return await st.db.prepare("DELETE FROM auto_publish_oauth WHERE state = ? AND owner_id = ? AND expires_at > ? RETURNING data").bind(state, st.ownerId, Date.now()).first<{ data: string }>();
        } catch {
          logMetaDiagnostics({ stage: "state_check", detail: "d1_error" });
          throw new Error("Consulta de estado OAuth fallida");
        }
      })();
      if (!flow) { logMetaDiagnostics({ stage: "state_check", detail: "invalid_expired_or_owner_mismatch" }); fail("State OAuth inválido, vencido o ya utilizado"); }
      const claims = JSON.parse(flow!.data);
      if (claims.kind !== "authorize") { logMetaDiagnostics({ stage: "state_check", detail: "unexpected_kind" }); fail("State OAuth incorrecto"); }
      if (url.searchParams.has("error")) { logMetaDiagnostics({ stage: "state_check", detail: "meta_reported_user_cancel" }); fail("Autorización de Meta cancelada"); }
      const code = stringOf(url.searchParams.get("code"), "code");
      logMetaDiagnostics({ stage: "config_check", detail: `app_id:${cfg.clientId ? "set" : "unset"}|app_secret:${cfg.clientSecret ? "set" : "unset"}|redirect:${cfg.redirectUri ? "set" : "unset"}|config_id:${cfg.loginConfigId ? "set" : "unset"}` });
      logMetaDiagnostics({ stage: "state_check", detail: "ok" });
      const exchanged = await exchangeMetaCodeForToken({ code, clientId: cfg.clientId, clientSecret: cfg.clientSecret, redirectUri: claims.redirectUri });
      if (!exchanged.ok) return json(400, { ok: false, error: exchanged.error });
      logMetaDiagnostics({ stage: "exchange", detail: exchanged.systemUser === true ? "ok_system_user" : "ok_user_token" });
      // SUAT tokens: /me/permissions does not apply; debug_token scopes are the
      // authoritative record of the permissions delegated at authorization.
      let granted: string[] = [];
      try { granted = await fetchMetaPermissions(exchanged.accessToken!); } catch { /* probe below */ }
      let permissionSource = "me_permissions";
      if (!requiredScopes(claims.platform).every(s => granted.includes(s))) {
        permissionSource = "debug_token";
        const info = await validateMetaToken({ accessToken: exchanged.accessToken!, appId: cfg.clientId, appSecret: cfg.clientSecret });
        granted = info.scopes ?? [];
      }
      const missing = requiredScopes(claims.platform).filter(s => !granted.includes(s));
      logMetaDiagnostics({ stage: "permissions", detail: `${permissionSource}|granted:${granted.length}` + (missing.length ? `|missing:${missing.join("+")}` : "") });
      if (missing.length) fail(cfg.loginConfigId ? "La configuración de Unified Login en Meta no incluye todos los permisos requeridos; edítala en el panel de Meta" : "Meta no concedió todos los permisos requeridos");
      const accounts = await fetchMetaAccounts({ accessToken: exchanged.accessToken! });
      if (!accounts.ok) { logMetaDiagnostics({ stage: "accounts", detail: "request_failed" }); return json(400, { ok: false, error: accounts.error }); }
      // SUAT pages may arrive without their own access token: the delegated
      // system user token acts on designated assets directly.
      let linked = 0, unlinked = 0, linkRejected = 0, noPublish = 0;
      const pages = accounts.pages.filter(p => {
        const publishable = (p.access_token || exchanged.systemUser === true) && (!p.tasks || p.tasks.some(t => ["CREATE_CONTENT", "MANAGE", "PROFILE_PLUS_FULL_CONTROL", "PROFILE_PLUS_CREATE_CONTENT"].includes(t)));
        if (!publishable) { noPublish++; return false; }
        if (p.instagram_business_account?.id) { linked++; return true; }
        if (accounts.igLinkRejected) { linkRejected++; return false; }
        unlinked++;
        return claims.platform === "facebook";
      });
      logMetaDiagnostics({ stage: "accounts", detail: `classification|linked:${linked}|unlinked:${unlinked}|link_rejected:${linkRejected}|no_publish:${noPublish}|eligible:${pages.length}` });
      if (!pages.length) {
        logMetaDiagnostics({ stage: "accounts", detail: `no_eligible_pages|total:${accounts.pages.length}` });
        fail(`No hay página apta: vinculadas a Instagram profesional ${linked}, sin Instagram ${unlinked}, vínculo rechazado por Meta ${linkRejected}, sin permiso de publicación ${noPublish}`);
      }
      const ticket = crypto.randomUUID();
      // SUAT tokens never expire; user tokens keep the long-lived expiry.
      const expiresAt = exchanged.systemUser === true || !exchanged.expiresIn ? undefined : Date.now() + exchanged.expiresIn * 1000;
      const encrypted = await encryptToken(cfg.secret, JSON.stringify({ platform: claims.platform, pages, scopes: granted, expiresAt, systemUser: exchanged.systemUser === true, accessToken: exchanged.accessToken }));
      try {
        await st.db.prepare("INSERT INTO auto_publish_oauth(state, owner_id, data, expires_at) VALUES (?, ?, ?, ?)")
          .bind(ticket, st.ownerId, JSON.stringify({ kind: "selection", encrypted }), Date.now() + 600_000).run();
      } catch (error) {
        logMetaDiagnostics({ stage: "persist_selection", detail: "d1_failed" });
        throw error;
      }
      return new Response(null, { status: 303, headers: { location: `/office?meta_ticket=${ticket}`, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
    }
    if (id === "pending" && request.method === "GET") {
      const cfg = oauthConfig(env);
      const row = await st.db.prepare("SELECT data FROM auto_publish_oauth WHERE state = ? AND owner_id = ? AND expires_at > ?")
        .bind(url.searchParams.get("ticket") ?? "", st.ownerId, Date.now()).first<{ data: string }>();
      if (!row) fail("Selección expirada; vuelve a autorizar Meta");
      const pending = JSON.parse(row!.data);
      if (pending.kind !== "selection") fail("Ticket incorrecto");
      const data = JSON.parse(await decryptToken(cfg.secret, pending.encrypted));
      return json(200, { ok: true, platform: data.platform, pages: (data.pages as MetaPage[]).map(p => ({ id: p.id, name: p.name, instagramAccountId: p.instagram_business_account?.id })) });
    }
    if (id === "complete" && request.method === "POST") {
      const cfg = oauthConfig(env);
      const body = await bodyOf(request);
      const ticket = stringOf(body.ticket, "ticket");
      const row = await st.db.prepare("SELECT data FROM auto_publish_oauth WHERE state = ? AND owner_id = ? AND expires_at > ?").bind(ticket, st.ownerId, Date.now()).first<{ data: string }>();
      if (!row) fail("Selección expirada; vuelve a autorizar Meta");
      const pending = JSON.parse(row!.data);
      if (pending.kind !== "selection") fail("Ticket incorrecto");
      const data = JSON.parse(await decryptToken(cfg.secret, pending.encrypted));
      const page = (data.pages as MetaPage[]).find(p => p.id === body.pageId);
      if (!page) fail("Página no autorizada");
      const platform = platformOf(data.platform);
      // SUAT pages may rely on the delegated system user token for publishing.
      const connectionId = `${platform}_${page!.id}`;
      const pageToken = page!.access_token || (data.systemUser === true ? stringOf(data.accessToken, "accessToken") : fail("La página no proporcionó token de acceso"));
      const record: store.MetaConnectionRecord = { id: connectionId, platform, pageId: page!.id, instagramAccountId: page!.instagram_business_account?.id,
        accountType: page!.instagram_business_account?.account_type, tokenEncrypted: await encryptToken(cfg.secret, pageToken), tokenExpiresAt: data.expiresAt,
        tokenSystemUser: data.systemUser === true, scopes: data.scopes, createdAt: Date.now(), updatedAt: Date.now() };
      // Single-use selection + upsert transaction. Concurrent completion cannot reuse ticket.
      try {
        await st.db.batch([
          st.db.prepare(`INSERT INTO meta_connections(id, owner_id, platform, page_id, instagram_account_id, token_encrypted, token_expires_at, scopes, created_at, updated_at, data)
            SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS(SELECT 1 FROM auto_publish_oauth WHERE state = ? AND owner_id = ? AND expires_at > ?)
            ON CONFLICT(owner_id, id) DO UPDATE SET token_encrypted = excluded.token_encrypted, token_expires_at = excluded.token_expires_at, scopes = excluded.scopes,
            page_id = excluded.page_id, instagram_account_id = excluded.instagram_account_id, updated_at = excluded.updated_at, data = excluded.data`)
            .bind(record.id, st.ownerId, platform, record.pageId!, record.instagramAccountId ?? null, record.tokenEncrypted, record.tokenExpiresAt ?? null, record.scopes.join(","), record.createdAt, record.updatedAt, JSON.stringify(record), ticket, st.ownerId, Date.now()),
          st.db.prepare("DELETE FROM auto_publish_oauth WHERE state = ? AND owner_id = ?").bind(ticket, st.ownerId),
        ]);
      } catch (error) {
        logMetaDiagnostics({ stage: "connection_persist", detail: "d1_failed" });
        throw error;
      }
      logMetaDiagnostics({ stage: "connection_persist", detail: `ok|${platform}` });
      return json(200, { ok: true, id: connectionId });
    }
    if (id && !action && request.method === "DELETE") {
      const connections = await store.listMetaConnections(st);
      const connection = connections.find(c => c.id === id);
      if (!connection) throw new StoreError("not-found", "Conexión no encontrada");
      await store.deleteMetaConnection(st, id, connection.platform);
      return json(200, { ok: true, disconnected: true, platform: connection.platform });
    }
    if (id && action === "token" && request.method === "GET") {
      const cfg = oauthConfig(env);
      const connection = (await store.listMetaConnections(st)).find(c => c.id === id);
      if (!connection) throw new StoreError("not-found", "Conexión no encontrada");
      const token = await store.getDecryptedToken(st, id, connection.platform, cfg.secret);
      if (!token) return json(200, { ok: true, valid: false });
      const result = await validateMetaToken({ accessToken: token, appId: cfg.clientId, appSecret: cfg.clientSecret });
      return json(200, result);
    }
  }
  if (resource === "schedule" && !id) {
    if (request.method === "GET") return json(200, { ok: true, schedule: await getSchedule(st) });
    if (request.method === "POST") {
      const schedule = validateSchedule(await bodyOf(request));
      await marketing.metaSet(st, "autopublish_weekly_schedule", JSON.stringify(schedule));
      return json(200, { ok: true, schedule });
    }
  }
  if (resource === "jobs") {
    if (!id && request.method === "GET") return json(200, { ok: true, jobs: await store.listAutoPublishJobs(st) });
    if (!id && request.method === "POST") return createJob(await bodyOf(request), st, env);
    if (id) {
      const found = await store.getAutoPublishJob(st, id);
      if (!found) throw new StoreError("not-found", "Trabajo no encontrado");
      const job = found.record;
      if (!action && request.method === "GET") return json(200, { ok: true, job, events: await store.jobEvents(st, id) });
      if (action === "resolve" && request.method === "POST") {
        const body = await bodyOf(request);
        if (job.status !== "needs_review" || body.checkedInMeta !== true) fail("Requiere comprobar el resultado en Meta antes de resolver");
        let resolved: store.AutoPublishJobRecord;
        if (body.outcome === "published") {
          const metaPostId = stringOf(body.metaPostId, "metaPostId");
          if (!/^[0-9_]{1,100}$/.test(metaPostId)) fail("ID de publicación Meta inválido");
          resolved = { ...job, status: "published", metaPostId, retryable: false, errorMessage: "Publicación verificada manualmente en Meta" };
        } else if (body.outcome === "not_published") {
          if (job.retryCount >= job.maxRetries) fail("Reintentos agotados");
          resolved = { ...job, status: "pending", progress: undefined, nextAttemptAt: new Date().toISOString(), retryable: true,
            errorMessage: "Propietario confirmó en Meta que NO se publicó; reenvío autorizado manualmente" };
        } else return json(400, { ok: false, error: "Resultado inválido" });
        if (!await store.transitionJob(st, resolved, "needs_review")) throw new StoreError("duplicate", "El trabajo ya fue resuelto");
        return json(200, { ok: true, job: resolved });
      }
      if (action === "retry" && request.method === "POST") {
        if (job.status !== "failed" || !job.retryable || job.retryCount >= job.maxRetries || job.progress?.publishStarted) fail("Este trabajo no admite reintento seguro");
        if (!await store.transitionJob(st, { ...job, status: "pending", errorMessage: undefined, nextAttemptAt: new Date().toISOString() }, "failed")) throw new StoreError("duplicate", "El trabajo cambió durante la solicitud");
        return json(200, { ok: true, retried: true, retryCount: job.retryCount });
      }
      if (!action && request.method === "DELETE") {
        if (!["pending", "failed"].includes(job.status)) fail("Solo se pueden cancelar trabajos pendientes o fallidos");
        if (!await store.transitionJob(st, { ...job, status: "cancelled" }, job.status)) throw new StoreError("duplicate", "El trabajo ya está en ejecución");
        return json(200, { ok: true, cancelled: true });
      }
    }
  }
  if (resource === "publish-now" && !id && request.method === "POST") {
    const body = await bodyOf(request);
    const jobId = stringOf(body.jobId, "jobId");
    const result = await runAutoPublish(env, Date.now(), { onlyJobId: jobId });
    if (!result.enabled) return json(409, { ok: false, error: "La automatización está deshabilitada (AUTOPUBLISH_ENABLED=false)" });
    if (result.processed !== 1) return json(409, { ok: false, error: result.note ?? `La automatización está en modo ${result.gate}` });
    return json(200, { ok: true, job: (await store.getAutoPublishJob(st, jobId))?.record });
  }
  if (resource === "publish-test-now" && !id && request.method === "POST") {
    const body = await bodyOf(request);
    const jobId = stringOf(body.jobId, "jobId");
    const result = await runAutoPublish(env, Date.now(), { onlyJobId: jobId, force: true });
    if (!result.enabled) return json(409, { ok: false, error: "La automatización está deshabilitada (AUTOPUBLISH_ENABLED=false)" });
    if (result.processed !== 1) return json(409, { ok: false, error: result.note ?? "Trabajo no encontrado" });
    return json(200, { ok: true, job: (await store.getAutoPublishJob(st, jobId))?.record });
  }
  return json(404, { ok: false, error: "ruta autopublish no encontrada" });
}

/** Ingest del pipeline autónomo: HMAC-only, propietario implícito (OWNER_GITHUB_ID). */
export async function handleAutopublishIngest(request: Request, env: AutoPublishEnv): Promise<Response> {
  if (!env.DB || !env.OWNER_GITHUB_ID) return json(503, { ok: false, error: "base de datos no configurada" });
  const st: OwnerStore = { db: env.DB, ownerId: env.OWNER_GITHUB_ID.trim() };
  if (!(await ingestAuthorized(request, env))) return json(401, { ok: false, error: "secreto de ingest ausente o incorrecto" });
  if (request.method === "GET") {
    const pending = await editorial.listPendingDesigns(st);
    return json(200, { ok: true, pending: pending.map(p => ({
      date: p.date, format: p.format, contentId: p.contentId, designId: p.designId, caption: p.caption, title: p.title, design: p.design,
      requirements: p.format === "carousel" ? "JPEG 1080x1350 por diapositiva (2-10), máx 900 KB" : "JPEG 1080x1350, máx 900 KB",
    })) });
  }
  if (request.method !== "POST") return json(405, { ok: false, error: "método no permitido" });
  return handleIngestResult(request, st, env);
}

async function handleIngestResult(request: Request, st: OwnerStore, env: AutoPublishEnv): Promise<Response> {
  const text = await request.text();
  if (text.length > 16_000_000) return json(413, { ok: false, error: "cuerpo demasiado grande" });
  let body: Record<string, unknown>;
  try { body = JSON.parse(text) as Record<string, unknown>; } catch { return json(400, { ok: false, error: "JSON inválido" }); }
  const date = stringOf(body.date, "date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json(400, { ok: false, error: "fecha inválida: usa YYYY-MM-DD" });
  const images = (Array.isArray(body.imagesBase64) ? body.imagesBase64 : body.imageBase64 !== undefined ? [body.imageBase64] : [])
    .filter((value): value is string => typeof value === "string");
  // Idempotencia por fecha: un refresco del pipeline no debe duplicar el trabajo.
  const existing = await store.jobByOriginRef(st, date);
  if (existing) return json(200, { ok: true, jobId: existing.id, alreadyScheduled: true });
  const pending = (await editorial.listPendingDesigns(st)).find(p => p.date === date);
  if (!pending) return json(409, { ok: false, error: "No existe un borrador pendiente para esa fecha (ya renderizado, regenerado o fuera de ventana)" });
  let imagesBase64 = images;
  if (imagesBase64.length === 0) {
    // El Worker nunca renderiza (superaría el límite de CPU del plan Free).
    // La Action de GitHub debe renderizar y subir el JPEG con esta misma petición.
    return json(400, { ok: false, error: "JPEG requerido: renderiza el diseño en GitHub Actions y súbelo con imagesBase64" });
  }
  if (pending.format === "carousel" ? (imagesBase64.length < 2 || imagesBase64.length > 10) : imagesBase64.length !== 1) {
    return json(400, { ok: false, error: `Cantidad inválida de JPEG para ${pending.format}` });
  }
  const result = await scheduleFromRender(st, env, pending, imagesBase64);
  if (!result) return json(409, { ok: false, error: "Instagram no está conectado" });
  return json(201, { ok: true, jobId: result.jobId });
}

/** Guarda medios, aprueba contenido/diseño y crea el trabajo autónomo (idempotente). */
async function scheduleFromRender(
  st: OwnerStore,
  env: AutoPublishEnv,
  pending: editorial.PendingPlan,
  imagesBase64: string[],
): Promise<{ jobId: string } | null> {
  const platform: Platform = "instagram";
  const connections = await store.listMetaConnections(st);
  const connection = connections.find(c => c.platform === platform && c.connected);
  if (!connection) return null;
  const mediaIds: string[] = [];
  for (const imageBase64 of imagesBase64) {
    const media = await saveMedia(st, imageBase64);
    mediaIds.push(media.id);
  }
  await mediaUrls(st, mediaIds, env, false);
  const nowTs = Date.now();
  const contentRecord = (await marketing.getContent(st, pending.contentId)).record;
  const designRecord = (await marketing.getDesign(st, pending.designId)).record;
  await marketing.updateContent(st, pending.contentId, { ...contentRecord, status: "Aprobado", updatedAt: nowTs });
  await marketing.updateDesign(st, pending.designId, { ...designRecord, status: "Aprobado", updatedAt: nowTs });
  const scheduledAt = bogotaNoon(pending.date);
  const identity = [pending.contentId];
  const dedupeKey = await sha256(JSON.stringify([platform, connection.id, pending.format, identity, scheduledAt]));
  const jobId = `job_${crypto.randomUUID()}`;
  try {
    await store.createAutoPublishJob(st, {
      id: jobId, platform, contentType: pending.format, connectionId: connection.id,
      contentId: pending.contentId, designId: pending.designId, contentUpdatedAt: nowTs, designUpdatedAt: nowTs,
      caption: pending.caption, mediaIds, scheduledAt, status: "pending", retryCount: 0, maxRetries: 3,
      dedupeKey, origin: "autonomous", originRef: pending.date, createdAt: nowTs, updatedAt: nowTs,
    });
  } catch (error) {
    if (error instanceof StoreError && error.kind === "duplicate") {
      return { jobId: (await store.jobByOriginRef(st, pending.date))?.id ?? jobId };
    }
    throw error;
  }
  return { jobId };
}

async function createJob(body: Record<string, unknown>, st: OwnerStore, env: AutoPublishEnv): Promise<Response> {
  const platform = platformOf(body.platform);
  const contentType = formatOf(body.contentType);
  if (!supportedFormat(platform, contentType)) fail("Formato no disponible: reels requieren MP4 real; historias de Facebook no están implementadas");
  const caption = stringOf(body.caption, "caption");
  if (caption.length > 2200) fail("Caption máximo 2200 caracteres");
  const immediate = body.immediate === true;
  let scheduledAt: string;
  try { scheduledAt = immediate ? new Date().toISOString() : bogotaNoon(body.scheduledDate !== undefined ? stringOf(body.scheduledDate, "scheduledDate") : stringOf(body.scheduledAt, "scheduledAt").slice(0, 10)); }
  catch { return json(400, { ok: false, error: "Fecha inválida: usa YYYY-MM-DD" }); }
  if (body.scheduledAt && body.scheduledAt !== scheduledAt) fail("Usa scheduledDate YYYY-MM-DD; hora fija 12:00 Bogotá");
  if (!immediate && (Date.parse(scheduledAt) <= Date.now() || Date.parse(scheduledAt) > Date.now() + 90 * 86400_000)) fail("Programa una fecha futura dentro de los próximos 90 días");
  if (!immediate) {
    const day = DAYS[new Date(scheduledAt).getUTCDay()];
    if (!(await getSchedule(st))[day].includes(contentType)) fail("El calendario semanal no permite este formato en esa fecha");
  }
  const connectionId = stringOf(body.connectionId, "connectionId");
  const connection = await store.getMetaConnection(st, connectionId, platform);
  if (!connection) fail("Selecciona una cuenta autorizada de la plataforma");
  if (contentType === "historia" && connection!.record.accountType !== "BUSINESS") fail("Historias requieren Instagram Business");
  if (!Array.isArray(body.mediaIds) || body.mediaIds.some(id => typeof id !== "string")) fail("mediaIds requerido: subir JPEG primero");
  const mediaIds = body.mediaIds as string[];
  if (contentType === "carousel" ? mediaIds.length < 2 || mediaIds.length > 10 : mediaIds.length !== 1) fail("Post/historia requiere 1 JPEG; carrusel entre 2 y 10");
  if (new Set(mediaIds).size !== mediaIds.length) fail("El carrusel contiene archivos duplicados");
  await mediaUrls(st, mediaIds, env, contentType === "historia");
  let contentUpdatedAt: number | undefined;
  let designUpdatedAt: number | undefined;
  let contentId: string | undefined;
  let designId: string | undefined;
  if (body.contentId || body.designId) {
    contentId = stringOf(body.contentId, "contentId"); designId = stringOf(body.designId, "designId");
    const content = await marketing.getContent(st, contentId);
    const design = await marketing.getDesign(st, designId);
    if (!content || !design || content.record.designId !== designId || content.record.status !== "Aprobado" || design.record.status !== "Aprobado") fail("Contenido y diseño vinculado deben estar aprobados en D1");
    const normalized = content!.record.format === "carrusel" ? "carousel" : content!.record.format;
    if (normalized !== contentType || (design!.record.format === "story" ? "historia" : design!.record.format) !== contentType || content!.record.caption.trim() !== caption) fail("El formato/texto debe coincidir con Marketing Studio");
    if (body.contentUpdatedAt !== content!.record.updatedAt || body.designUpdatedAt !== design!.record.updatedAt) fail("El contenido cambió durante la preparación; vuelve a cargarlo");
    if (content!.record.scheduledDate !== scheduledAt.slice(0, 10)) fail("La fecha debe coincidir con Marketing Studio");
    contentUpdatedAt = content!.record.updatedAt; designUpdatedAt = design!.record.updatedAt;
  }
  const identity = contentId ? [contentId] : [caption, mediaIds];
  const dedupeKey = await sha256(JSON.stringify([platform, connectionId, contentType, identity, scheduledAt]));
  const now = Date.now();
  const origin = body.origin === "test" ? "test" as const : "manual" as const;
  const id = `job_${crypto.randomUUID()}`;
  await store.createAutoPublishJob(st, { id, platform, contentType, connectionId, contentId, designId, contentUpdatedAt, designUpdatedAt,
    caption, mediaIds, scheduledAt, status: "pending", retryCount: 0, maxRetries: 3, dedupeKey, origin, createdAt: now, updatedAt: now });
  return json(201, { ok: true, id, dedupeKey, origin });
}
