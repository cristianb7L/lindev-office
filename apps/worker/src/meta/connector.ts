/** Official Facebook Login / Graph API connector. No credentials in browser responses/logs. */
import type { Platform, ContentType } from "../autopublish/types";
import { supportedFormat } from "../autopublish/types";
export const META_API_VERSION = "v25.0";
const META_GRAPH_BASE = `https://graph.facebook.com/${META_API_VERSION}`;
const META_OAUTH_BASE = `https://www.facebook.com/${META_API_VERSION}/dialog/oauth`;
export interface MetaConnectionView {
  id: string; platform: Platform; pageId?: string; instagramAccountId?: string;
  scopes: string[]; connected: boolean; expiresAt?: number; tokenExpiresSoon: boolean;
  createdAt: number; updatedAt: number; accountType?: string;
}
export interface MetaPublishConfig {
  platform: Platform; accessToken: string; pageId?: string; instagramAccountId?: string; accountType?: string;
}
export interface PublishProgress { children?: string[]; containerId?: string; photoIds?: string[]; publishStarted?: boolean }
export interface MetaPublishResult {
  ok: boolean; platform: Platform; contentType: ContentType; metaPostId?: string;
  error?: string; errorCode?: number; errorSubcode?: number; errorType?: string; httpStatus?: number; errorStage?: string; transport?: boolean; needsRetry: boolean; uncertain?: boolean; waiting?: boolean;
}
export const requiredScopes = (platform: Platform): string[] => platform === "instagram"
  ? ["instagram_basic", "instagram_content_publish", "pages_show_list", "pages_read_engagement"]
  : ["pages_show_list", "pages_read_engagement", "pages_manage_posts"];
function base64UrlEncode(data: string | Uint8Array): string {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(input: string): Uint8Array {
  let base64 = input.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4) base64 += "=";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Cifra un token de Meta con una clave derivada del Worker Secret.
 * Usa AES-GCM con Web Crypto (disponible en Workers, Node ≥18, navegador).
 */
async function encryptToken(secret: string, plaintext: string): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HKDF", hash: "SHA-256" },
    false,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode("lindev-meta-token-v1"),
      info: new TextEncoder().encode("aes-gcm"),
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  const combined = new Uint8Array(iv.byteLength + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ciphertext), iv.byteLength);
  return base64UrlEncode(combined);
}

async function decryptToken(secret: string, ciphertextB64: string): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HKDF", hash: "SHA-256" },
    false,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode("lindev-meta-token-v1"),
      info: new TextEncoder().encode("aes-gcm"),
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const combined = base64UrlDecode(ciphertextB64);
  const iv = combined.slice(0, 12);
  const ciphertext = combined.slice(12);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return new TextDecoder().decode(plaintext);
}

/**
 * Construye la URL de autorización de Meta para el flujo de código.
 * El Worker redirige al navegador del usuario a Meta; Meta vuelve al callback.
 */
export function buildMetaAuthorizeUrl({
  clientId,
  redirectUri,
  state,
  platform,
  loginConfigId,
}: {
  clientId: string;
  redirectUri: string;
  state: string;
  platform: "instagram" | "facebook";
  /** Unified Login (Facebook Login for Business) configuration ID; e.g. "1850930915959519". */
  loginConfigId?: string;
}): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    state,
    response_type: "code",
    auth_type: "rerequest",
    display: "page",
  });
  if (loginConfigId) {
    // Unified Login: permissions come from the login configuration in the Meta
    // App Dashboard; scope must not be sent alongside config_id.
    params.set("config_id", loginConfigId);
    params.set("override_default_response_type", "true");
  } else {
    params.set("scope", platform === "instagram"
      ? "instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement"
      : "pages_read_engagement,pages_manage_posts,pages_show_list");
  }
  return `${META_OAUTH_BASE}?${params.toString()}`;
}


export { encryptToken, decryptToken };

class GraphFailure extends Error {
  constructor(public code: number | undefined, public transient: boolean, public uncertain: boolean, public httpStatus?: number, public subcode?: number, public type?: string, public stage = "publish") {
    super(`Meta rechazó la operación${code ? ` (código ${code})` : ""}. Revisar permisos, token y formato.`);
  }
}
/** No raw Meta message is persisted: error messages can contain access tokens/URLs. */
async function graph(path: string, token: string, body?: Record<string, unknown>, commit = false, stage = "publish"): Promise<any> {
  let response: Response | undefined;
  let data: any;
  response = await metaFetch(stage, `${META_GRAPH_BASE}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response) { logMetaDiagnostics({ stage, detail: `unresolved_after_retry|commit:${commit ? 1 : 0}` }); throw new GraphFailure(undefined, !commit, commit, undefined, undefined, undefined, stage); }
  try { data = await response.json(); } catch { throw new GraphFailure(undefined, !commit, commit, response.status, undefined, undefined, stage); }
  if (!response.ok || data.error) {
    const code = data.error?.code;
    const type = typeof data.error?.type === "string" ? data.error.type : undefined;
    // Only numeric identifiers from the Meta error object reach diagnostics.
    const subcode = typeof data.error?.error_subcode === "number" ? data.error.error_subcode : undefined;
    const transient = response.status === 429 || response.status >= 500 || data.error?.is_transient === true || [1, 2, 4, 17, 32, 613].includes(code);
    logMetaDiagnostics({ stage, detail: "meta_rejected", httpStatus: response.status, metaErrorCode: code, metaErrorSubcode: subcode });
    // A 5xx/transport failure after submitting a publish may have committed remotely.
    throw new GraphFailure(code, transient && !(commit && response.status >= 500), commit && response.status >= 500, response.status, subcode, type, stage);
  }
  return data;
}

export interface MetaExchange { ok: boolean; accessToken?: string; expiresIn?: number; systemUser?: boolean; error?: string }
/**
 * Safe OAuth diagnostics: stage, failure category, HTTP status and Meta error
 * CODE only. Never logs tokens, codes, state, cookies, secrets, authorization
 * headers or response bodies.
 */
export interface MetaDiag { stage: string; detail?: string; httpStatus?: number; metaErrorCode?: number; metaErrorSubcode?: number }
export function logMetaDiagnostics(event: MetaDiag): void {
  console.log(JSON.stringify({ diag: "autopublish-oauth", ...event, detail: event.detail, metaErrorCode: event.metaErrorCode ?? undefined, metaErrorSubcode: event.metaErrorSubcode ?? undefined }));
}
class ExchangeFailure extends Error {
  constructor(public httpStatus: number | undefined, public metaErrorCode: number | undefined) { super("Meta rechazó el intercambio OAuth"); }
}
/** Timeout signal evaluated safely: an unsupported AbortSignal.timeout must not
 *  be mistaken for a network failure inside fetch's try/catch. */
function exchangeTimeoutSignal(): AbortSignal | undefined {
  try { return typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(20_000) : undefined; }
  catch { logMetaDiagnostics({ stage: "timeout_signal", detail: "unsupported" }); return undefined; }
}
/** Never logs raw messages/URLs: only exception shape (name, cause code). */
function diagnosticFromError(error: unknown): { errorName?: string; causeName?: string; causeCode?: string | number } {
  const err = error as { name?: unknown; cause?: { name?: unknown; code?: unknown } };
  return { errorName: typeof err?.name === "string" ? err.name : undefined,
    causeName: typeof err?.cause?.name === "string" ? err.cause.name : undefined,
    causeCode: (typeof err?.cause?.code === "string" || typeof err?.cause?.code === "number") ? err.cause.code : undefined };
}
/**
 * Unified Meta transport: full init first; if the runtime rejects an init
 * option (signal/redirect), retry once with core options only. Proven by
 * production diagnostics: minimal fetch recovers every rejected full call.
 */
async function metaFetch(stage: string, url: string, init: RequestInit): Promise<Response | undefined> {
  let response: Response | undefined;
  const isRead = (init.method ?? "GET") === "GET";
  try { response = await fetch(url, { ...init, signal: exchangeTimeoutSignal(), redirect: "manual" }); }
  catch (error) {
    logMetaDiagnostics({ stage, detail: "transport_error", ...diagnosticFromError(error) });
    // Self-heal: si el runtime rechaza una opción del init (o falla la
    // configuración de la solicitud), reintenta UNA vez solo con lo mínimo.
    // Solo lecturas (GET): un POST puede haberse comprometido en Meta; su
    // reenvío automático reintroduciría la doble publicación.
    if (!isRead) return undefined;
    try {
      response = await fetch(url);
      logMetaDiagnostics({ stage: `${stage}_minimal`, detail: "minimal_fetch_recovered" });
    } catch (minimalError) {
      logMetaDiagnostics({ stage: `${stage}_minimal`, detail: "transport_error", ...diagnosticFromError(minimalError) });
      return undefined;
    }
  }
  if (response && response.status >= 300 && response.status < 400) {
    logMetaDiagnostics({ stage, detail: "redirect_rejected", httpStatus: response.status });
    return undefined;
  }
  return response;
}
export async function exchangeMetaCodeForToken(input: { code: string; clientId: string; clientSecret: string; redirectUri: string }): Promise<MetaExchange> {
  const exchange = async (params: Record<string, string>, stage: string) => {
    const url = `${META_GRAPH_BASE}/oauth/access_token?${new URLSearchParams(params)}`;
    const response = await metaFetch(stage, url, { method: "GET" });
    if (!response) throw new TypeError("outgoing fetch unavailable");
    let data: { access_token?: string; expires_in?: number; error?: { code?: number } } = {};
    try { data = await response.json() as typeof data; } catch { logMetaDiagnostics({ stage, detail: "non_json_response", httpStatus: response.status }); }
    if (!response.ok || data.error || !data.access_token) {
      logMetaDiagnostics({ stage, detail: !data.access_token && !data.error ? "missing_access_token" : "meta_rejected", httpStatus: response.status, metaErrorCode: data.error?.code });
      throw new ExchangeFailure(response.status, data.error?.code);
    }
    return data as { access_token: string; expires_in?: number };
  };
  try {
    // Some Unified Login (config_id) code exchanges omit redirect_uri.
    let short: { access_token: string };
    try { short = await exchange({ client_id: input.clientId, client_secret: input.clientSecret, code: input.code, redirect_uri: input.redirectUri }, "code_exchange_with_redirect_uri"); }
    catch { short = await exchange({ client_id: input.clientId, client_secret: input.clientSecret, code: input.code }, "code_exchange_without_redirect_uri"); }
    // SUAT (business integration system user) tokens never expire: they expose
    // client_business_id via /me, and fb_exchange_token must NOT be attempted.
    // The probe returning undefined aborts without guessing the token type.
    const systemUser = await probeBusinessIntegrationToken(short.access_token);
    logMetaDiagnostics({ stage: "token_type_probe", detail: systemUser === undefined ? "indeterminate" : systemUser ? "system_user_suat" : "user_token" });
    if (systemUser === true) {
      return { ok: true, accessToken: short.access_token, expiresIn: undefined, systemUser: true };
    }
    const long = await exchange({ client_id: input.clientId, client_secret: input.clientSecret, grant_type: "fb_exchange_token", fb_exchange_token: short.access_token }, "longlived_exchange");
    logMetaDiagnostics({ stage: "code_exchange", detail: "ok", metaErrorCode: undefined });
    return { ok: true, accessToken: long.access_token!, expiresIn: long.expires_in ?? 3600, systemUser: false };
  } catch { return { ok: false, error: "No se pudo completar OAuth de Meta; vuelve a autorizar." }; }
}
/**
 * BISU/SUAT tokens expose the client business ID via /me; user tokens do not.
 * Returns undefined when the probe cannot be interpreted; the caller then falls
 * back to fb_exchange_token, which fails harmlessly if the token is a SUAT.
 */
async function probeBusinessIntegrationToken(accessToken: string): Promise<boolean | undefined> {
  const response = await metaFetch("token_type_probe", `${META_GRAPH_BASE}/me?fields=client_business_id`, { headers: { authorization: `Bearer ${accessToken}` } });
  if (!response) return undefined;
  let data: { client_business_id?: unknown; error?: { code?: number } } = {};
  try { data = await response.json() as typeof data; } catch { logMetaDiagnostics({ stage: "token_type_probe", detail: "non_json_response", httpStatus: response.status }); return undefined; }
  if (typeof data.client_business_id === "string" && data.client_business_id.length > 0) return true;
  if (!response.ok || data.error) logMetaDiagnostics({ stage: "token_type_probe", detail: "probe_rejected", httpStatus: response.status, metaErrorCode: data.error?.code });
  else logMetaDiagnostics({ stage: "token_type_probe", detail: "no_client_business_id", httpStatus: response.status });
  return undefined;
}
export async function fetchMetaPermissions(accessToken: string): Promise<string[]> {
  const data = await graph("me/permissions", accessToken, undefined, false, "permissions_probe");
  return (data.data ?? []).filter((p: any) => p.status === "granted").map((p: any) => p.permission);
}
export interface MetaPage { id: string; name: string; access_token?: string; tasks?: string[]; instagram_business_account?: { id: string; account_type?: string } }
// Flat field only: SUAT tokens reject nested subfield syntax (Graph code 100).
const ACCOUNTS_FULL_FIELDS = "id,name,access_token,tasks,instagram_business_account";
export async function fetchMetaAccounts({ accessToken }: { accessToken: string }) {
  const pages: MetaPage[] = [];
  try {
    // Full field set on the canonical route first. Only a Graph code 100
    // (invalid parameter) triggers an all-GET probe ladder that finds the
    // route/field combination this SUAT actually supports.
    let route: { path: string; fields: string; igLinkRejected: boolean } = { path: "me/accounts", fields: ACCOUNTS_FULL_FIELDS, igLinkRejected: false };
    let after: string | undefined;
    for (let pageNumber = 1; pageNumber <= 25; pageNumber++) {
      const params = new URLSearchParams({ fields: route.fields, limit: "100", ...(after ? { after } : {}) });
      // Always a URL we build ourselves; paging links only feed a validated cursor.
      let data: any;
      try {
        data = await graph(`${route.path}?${params}`, accessToken, undefined, false, after ? "accounts_paging" : "accounts");
      } catch (error) {
        if ((error as { code?: unknown })?.code !== 100 || after) throw error;
        route = await resolveAccountsRoute(accessToken);
        logMetaDiagnostics({ stage: "accounts", detail: `fallback_route|path:${route.path}` });
        continue;
      }
      pages.push(...(data.data ?? []));
      const cursor = typeof data.paging?.cursors?.after === "string" ? data.paging.cursors.after : undefined;
      if (cursor) { after = cursor; continue; }
      const link = typeof data.paging?.next === "string" ? data.paging.next : undefined;
      if (link) { after = validatedPagingAfter(link); continue; }
      // Non-blocking: account_type is confirmed per Instagram node afterwards.
      await probeInstagramAccountTypes(pages, accessToken);
      return { ok: true as const, pages, igLinkRejected: route.igLinkRejected };
    }
    throw new Error("demasiadas páginas");
  } catch (error) {
    const failureCode = (error as { code?: unknown })?.code;
    logMetaDiagnostics({ stage: "accounts", detail: `query_failed|pages:${pages.length}` + (typeof failureCode === "number" ? `|graph_code:${failureCode}` : "") });
    return { ok: false as const, error: "No se pudieron consultar todas las páginas autorizadas.", igLinkRejected: false };
  }
}
/** Field names only (never data) are safe to log; account_type comes from the Instagram node separately. */
const ACCOUNTS_OPTIONAL_FIELDS = ["tasks", "access_token", "instagram_business_account"];
/**
 * One-off probe ladder after a Graph 100 on the full request, per the
 * documented SUAT constraint: system-user tokens may reject unsupported
 * fields on /me/accounts and use /me/assigned_pages for designated assets.
 * Every probe is a read-only GET; pagination and permissions are untouched.
 */
async function resolveAccountsRoute(accessToken: string): Promise<{ path: string; fields: string; igLinkRejected: boolean }> {
  try {
    const me = await graph("me?metadata=1", accessToken, undefined, false, "accounts_node_type");
    logMetaDiagnostics({ stage: "accounts_node_type", detail: `type:${me?.metadata?.type ?? "unknown"}` });
  } catch {
    logMetaDiagnostics({ stage: "accounts_node_type", detail: "type_unknown" });
  }
  let path: string | undefined;
  for (const candidate of ["me/accounts", "me/assigned_pages"]) {
    try {
      await graph(`${candidate}?${new URLSearchParams({ fields: "id,name", limit: "100" })}`, accessToken, undefined, false, "accounts_probe");
      logMetaDiagnostics({ stage: "accounts_probe", detail: `minimal_ok|path:${candidate}` });
      path = candidate;
      break;
    } catch {
      logMetaDiagnostics({ stage: "accounts_probe", detail: `minimal_rejected|path:${candidate}` });
    }
  }
  if (!path) throw new Error("ninguna ruta de activos compatible");
  let fields = "id,name";
  let igLinkRejected = false;
  for (const field of ACCOUNTS_OPTIONAL_FIELDS) {
    const candidate = `${fields},${field}`;
    try {
      await graph(`${path}?${new URLSearchParams({ fields: candidate, limit: "100" })}`, accessToken, undefined, false, "accounts_field_probe");
      fields = candidate;
      logMetaDiagnostics({ stage: "accounts_field_probe", detail: `accepted:${field}` });
    } catch {
      logMetaDiagnostics({ stage: "accounts_field_probe", detail: `rejected:${field}` });
      if (field === "instagram_business_account") igLinkRejected = true;
    }
  }
  return { path, fields, igLinkRejected };
}
/**
 * account_type is confirmed per Instagram node with a separate read-only GET
 * (SUAT tokens reject nested subfield syntax). Failure never blocks the page
 * from being discovered or linked: it only leaves account_type unset.
 */
async function probeInstagramAccountTypes(pages: MetaPage[], accessToken: string): Promise<void> {
  let ok = 0, rejected = 0;
  for (const page of pages) {
    const igId = page.instagram_business_account?.id;
    if (!igId || page.instagram_business_account!.account_type) continue;
    try {
      const data = await graph(`${igId}?fields=account_type`, page.access_token ?? accessToken, undefined, false, "ig_account_type_probe");
      if (typeof data?.account_type === "string" && data.account_type) { page.instagram_business_account!.account_type = data.account_type; ok++; }
      else rejected++;
    } catch { rejected++; }
  }
  if (ok + rejected) logMetaDiagnostics({ stage: "ig_account_type_probe", detail: `ok:${ok}|rejected:${rejected}` });
}
/**
 * paging.next is never fetched directly: only its `after` cursor is extracted,
 * and only from an https link to graph.facebook.com ending in an accounts edge
 * (/me/accounts or /me/assigned_pages).
 */
function validatedPagingAfter(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.hostname !== "graph.facebook.com" || (!url.pathname.endsWith("/me/accounts") && !url.pathname.endsWith("/me/assigned_pages"))) throw new Error("rejected");
    const after = url.searchParams.get("after");
    if (!after) throw new Error("no cursor");
    return after;
  } catch (error) {
    if (error instanceof RangeError) throw error;
    logMetaDiagnostics({ stage: "accounts", detail: "paging_link_rejected" });
    throw new Error("Enlace de paginación no autorizado");
  }
}
export async function validateMetaToken({ accessToken, appId, appSecret }: { accessToken: string; appId?: string; appSecret?: string }): Promise<MetaTokenValidation> {
  if (!appId || !appSecret) return { ok: false as const, error: "App de Meta no configurada" };
  let result: any;
  try {
    result = await graph(`debug_token?${new URLSearchParams({ input_token: accessToken })}`, `${appId}|${appSecret}`, undefined, false, "debug_token");
  } catch {
    logMetaDiagnostics({ stage: "debug_token", detail: "request_failed_not_zero" });
    return { ok: false as const, error: "No se pudo validar el token de Meta" };
  }
  const d = result?.data;
  // Safe parser: never equate a failed/incomplete response with "zero permissions".
  const scopes = Array.isArray(d?.scopes) ? d.scopes.filter((s: unknown): s is string => typeof s === "string" && s.length > 0) : undefined;
  const granular = Array.isArray(d?.granular_scopes) ? d.granular_scopes.filter((g: unknown): g is { scope: string } => typeof (g as any)?.scope === "string" && !!(g as any).scope).map((g: { scope: string }) => g.scope) : undefined;
  const all = [...new Set([...(scopes ?? []), ...(granular ?? [])])];
  const now = Date.now();
  const valid = d?.is_valid === true && d?.app_id === appId && (!d.expires_at || d.expires_at * 1000 > now) && (!d.data_access_expires_at || d.data_access_expires_at * 1000 > now);
  if (!d) logMetaDiagnostics({ stage: "debug_token", detail: "incomplete_response_no_data" });
  else logMetaDiagnostics({ stage: "debug_token", detail: `valid:${valid ? 1 : 0}|app_match:${d.app_id === appId ? 1 : 0}|scopes_field:${scopes === undefined ? "absent" : scopes.length}|granular_field:${granular === undefined ? "absent" : granular.length}|total:${all.length}` });
  return { ok: true as const, valid, scopes: all.length ? all : undefined,
    expiresAt: d?.expires_at ? d.expires_at * 1000 : undefined, dataAccessExpiresAt: d?.data_access_expires_at ? d.data_access_expires_at * 1000 : undefined };
}
export interface MetaTokenValidation {
  ok: boolean; valid?: boolean; scopes?: string[]; expiresAt?: number; dataAccessExpiresAt?: number; error?: string;
}

export interface MetaConfirmation { permalink: string; timestamp: string }
/**
 * Confirmación de solo lectura del medio publicado: permalink + timestamp.
 * Se usa tras un commit exitoso y en la conciliación del cron. GET puro:
 * nunca repite el POST de publicación.
 */
export async function confirmMetaPublication(accessToken: string, mediaId: string): Promise<MetaConfirmation | null> {
  try {
    const data = await graph(`${mediaId}?${new URLSearchParams({ fields: "permalink,timestamp" })}`, accessToken, undefined, false, "published_probe");
    const permalink = typeof data?.permalink === "string" && data.permalink.startsWith("https://") ? data.permalink : undefined;
    const timestamp = typeof data?.timestamp === "string" && !Number.isNaN(Date.parse(data.timestamp)) ? new Date(Date.parse(data.timestamp)).toISOString() : undefined;
    if (!permalink && !timestamp) { logMetaDiagnostics({ stage: "published_probe", detail: "incomplete_response" }); return null; }
    return { permalink: permalink ?? "", timestamp: timestamp ?? "" };
  } catch (error) {
    const code = (error as { code?: unknown })?.code;
    logMetaDiagnostics({ stage: "published_probe", detail: "probe_failed", metaErrorCode: typeof code === "number" ? code : undefined });
    return null;
  }
}

/** Each checkpoint is durably stored BEFORE the irreversible publish request. */
export async function publishToMeta({ config, contentType, caption, mediaUrls = [], progress = {}, checkpoint = async () => {} }: {
  config: MetaPublishConfig; contentType: ContentType; caption: string; mediaUrls?: string[];
  progress?: PublishProgress; checkpoint?: (progress: PublishProgress) => Promise<void>;
}): Promise<MetaPublishResult> {
  const base = { platform: config.platform, contentType };
  if (!supportedFormat(config.platform, contentType)) return { ...base, ok: false, error: "Formato no disponible: Creative Engine no exporta MP4; historias de Facebook no implementadas.", needsRetry: false };
  if ((contentType === "carousel" ? mediaUrls.length < 2 || mediaUrls.length > 10 : mediaUrls.length !== 1) || caption.length > 2200) return { ...base, ok: false, error: "Se requiere 1 JPEG o 2–10 JPEG para carrusel; texto máximo 2200 caracteres.", needsRetry: false };
  if (mediaUrls.some(u => { try { const x = new URL(u); return x.protocol !== "https:" || !!x.username || !!x.password; } catch { return true; } })) return { ...base, ok: false, error: "Los archivos requieren URLs HTTPS públicas.", needsRetry: false };
  if (progress.publishStarted) return { ...base, ok: false, error: "Resultado de publicación incierto: revisar Meta antes de reenviar.", needsRetry: false, uncertain: true };
  let committing = false;
  const save = async () => checkpoint({ ...progress });
  const commit = async (path: string, body: Record<string, unknown>) => {
    progress.publishStarted = true;
    await save();
    committing = true;
    try { return await graph(path, config.accessToken, body, true); }
    catch (e) {
      if (e instanceof GraphFailure && !e.uncertain) { committing = false; progress.publishStarted = false; await save(); }
      throw e;
    }
  };
  const idOf = (data: any): string => {
    if (typeof data.id !== "string" || !data.id) throw new GraphFailure(undefined, !committing, committing);
    return data.id;
  };
  try {
    if (config.platform === "facebook") {
      if (!config.pageId) throw new Error("Falta página de Facebook");
      progress.photoIds ??= [];
      while (progress.photoIds.length < mediaUrls.length) {
        const photo = await graph(`${config.pageId}/photos`, config.accessToken, { url: mediaUrls[progress.photoIds.length], published: false });
        progress.photoIds.push(idOf(photo));
      }
      await save();
      const post = await commit(`${config.pageId}/feed`, { message: caption, attached_media: progress.photoIds.map(id => ({ media_fbid: id })) });
      return { ...base, ok: true, metaPostId: idOf(post), needsRetry: false };
    }
    if (!config.instagramAccountId) throw new Error("Falta cuenta profesional de Instagram");
    if (contentType === "historia" && config.accountType !== "BUSINESS") throw new Error("Historias requieren cuenta Instagram Business");
    const ready = async (id: string) => {
      const status = await graph(`${id}?fields=status_code`, config.accessToken);
      if (status.status_code === "FINISHED") return true;
      if (status.status_code === "IN_PROGRESS") return false;
      throw new Error("Contenedor de Instagram expirado, rechazado o en estado inesperado; revisar Meta.");
    };
    if (!progress.containerId) {
      if (contentType === "carousel") {
        progress.children ??= [];
        while (progress.children.length < mediaUrls.length) {
          const child = await graph(`${config.instagramAccountId}/media`, config.accessToken, { image_url: mediaUrls[progress.children.length], is_carousel_item: true });
          progress.children.push(idOf(child));
        }
        await save();
        for (const id of progress.children) if (!await ready(id)) return { ...base, ok: false, waiting: true, needsRetry: true };
      }
      const body = contentType === "carousel" ? { media_type: "CAROUSEL", children: progress.children, caption }
        : contentType === "historia" ? { media_type: "STORIES", image_url: mediaUrls[0] } : { image_url: mediaUrls[0], caption };
      const container = await graph(`${config.instagramAccountId}/media`, config.accessToken, body);
      progress.containerId = idOf(container); await save();
    }
    if (!await ready(progress.containerId)) return { ...base, ok: false, waiting: true, needsRetry: true };
    const post = await commit(`${config.instagramAccountId}/media_publish`, { creation_id: progress.containerId });
    return { ...base, ok: true, metaPostId: idOf(post), needsRetry: false };
  } catch (error) {
    const graphError = error instanceof GraphFailure ? error : null;
    const transport = !(error instanceof GraphFailure);
    return { ...base, ok: false, error: graphError?.message ?? (committing ? "Resultado incierto; revisar Meta." : "No se pudo preparar el contenido; revisar conexión y formato."), errorCode: graphError?.code,
      errorSubcode: graphError?.subcode, errorType: graphError?.type, httpStatus: graphError?.httpStatus, errorStage: graphError?.stage, transport,
      needsRetry: !committing && !!graphError?.transient, uncertain: committing || graphError?.uncertain };
  }
}
