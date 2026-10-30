/**
 * Sesión firmada HMAC-SHA256 en cookie, sin dependencias y sin almacenamiento
 * del lado servidor (el Worker es stateless: no introducimos KV/D1 para auth).
 *
 * Formato: base64url(JSON de claims) + "." + base64url(HMAC)
 * La clave de firma vive exclusivamente en un Worker Secret (SESSION_SECRET).
 */

export interface SessionClaims {
  /** id numérico de GitHub, verificado contra la API pública en el login. */
  id: string;
  login: string;
  iat: number;
  exp: number;
  jti: string;
}

export interface CookieOptions {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "Lax" | "Strict";
  path?: string;
  /** Segundos. 0 => borra la cookie (Max-Age=0). */
  maxAge?: number;
}

export const SESSION_COOKIE = "ldev_session";
export const OAUTH_COOKIE = "ldev_oauth";
export const CSRF_COOKIE = "ldev_csrf";

// ── Codificación base64url ─────────────────────────────────────────────────

export function base64UrlEncode(bytes: Uint8Array | string): string {
  let binary = typeof bytes === "string" ? bytes : String.fromCharCode(...bytes);
  binary = btoa(binary);
  return binary.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ── Firmado HMAC ───────────────────────────────────────────────────────────

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return base64UrlEncode(new Uint8Array(signature));
}

/** Comparación de misma longitud y tiempo casi constante (anti timing leak superficial). */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ── Cookies ────────────────────────────────────────────────────────────────

export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  const parts = [`${name}=${value}`, `Path=${options.path ?? "/"}`];
  if (options.httpOnly !== false) parts.push("HttpOnly");
  parts.push("Secure");
  parts.push(`SameSite=${options.sameSite ?? "Lax"}`);
  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
  return parts.join("; ");
}

export function parseCookieHeader(header: string | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const chunk of header.split(";")) {
    const eq = chunk.indexOf("=");
    if (eq === -1) continue;
    result[chunk.slice(0, eq).trim()] = chunk.slice(eq + 1).trim();
  }
  return result;
}

function cookieFrom(response: Response): string[] {
  // Estructura soporte: las Set-Cookie llegan como headers múltiples.
  return response.headers.getSetCookie();
}

export function getSetCookies(response: Response): string[] {
  return cookieFrom(response);
}

// ── Sesión ─────────────────────────────────────────────────────────────────

export interface SessionIssued {
  token: string;
  claims: SessionClaims;
  cookie: string;
  csrfCookie: string;
  csrfValue: string;
}

export function sessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return base64UrlEncode(bytes);
}

export async function issueSession(options: {
  secret: string;
  githubId: string;
  login: string;
  ttlSeconds: number;
  now?: number;
}): Promise<SessionIssued> {
  const now = options.now ?? Date.now();
  const claims: SessionClaims = {
    id: options.githubId,
    login: options.login,
    iat: Math.floor(now / 1000),
    exp: Math.floor(now / 1000) + options.ttlSeconds,
    jti: sessionId(),
  };
  const payloadPart = base64UrlEncode(JSON.stringify(claims));
  const signature = await hmac(options.secret, payloadPart);
  const token = `${payloadPart}.${signature}`;
  const csrfValue = claims.jti;
  return {
    token,
    claims,
    cookie: serializeCookie(SESSION_COOKIE, token, { maxAge: options.ttlSeconds, sameSite: "Lax" }),
    csrfValue,
    // El CSRF cookie NO es HttpOnly: el frontend lo lee para el doble-submit.
    csrfCookie: serializeCookie(CSRF_COOKIE, csrfValue, {
      maxAge: options.ttlSeconds,
      httpOnly: false,
      sameSite: "Lax",
    }),
  };
}

export async function verifySession(secret: string, token: string | null | undefined): Promise<SessionClaims | null> {
  if (!token || !token.includes(".")) return null;
  const [payloadPart, signature] = token.split(".");
  const expected = await hmac(secret, payloadPart);
  if (!safeEqual(signature, expected)) return null;
  try {
    const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadPart))) as SessionClaims;
    if (typeof claims.exp !== "number" || claims.exp < Math.floor(Date.now() / 1000)) return null;
    if (typeof claims.id !== "string" || typeof claims.login !== "string") return null;
    return claims;
  } catch {
    return null;
  }
}

export async function extractSessionClaims(
  request: Request,
  secret: string
): Promise<SessionClaims | null> {
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  return verifySession(secret, cookies[SESSION_COOKIE]);
}

/**
 * Protección CSRF por doble-submit + verificación de Origin en el mismo
 * host. Se exige en TODA operación que muta estado.
 */
export async function assertCsrf(
  request: Request,
  session: SessionClaims,
  options?: { requireOrigin?: boolean }
): Promise<boolean> {
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  const headerToken = request.headers.get("x-lindev-csrf");
  const cookieToken = cookies[CSRF_COOKIE];
  const headerOk = headerToken !== null && headerToken.length > 0 && safeEqual(headerToken, session.jti);
  const cookieOk = cookieToken !== undefined && cookieToken.length > 0 && safeEqual(cookieToken, session.jti);
  if (options?.requireOrigin !== false) {
    const origin = request.headers.get("origin");
    const selfOrigin = new URL(request.url).origin;
    if (!origin || origin !== selfOrigin) return false;
  }
  return headerOk && cookieOk;
}
