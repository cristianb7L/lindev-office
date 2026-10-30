/**
 * Verificación de la sesión de Cloudflare Access (defensa en profundidad).
 *
 * Cloudflare Access intercepta cada request ANTES del Worker y adjunta un JWT
 * RS256 en el header `Cf-Access-Jwt-Assertion`. Aunque el edge bloquea a los
 * no autorizados, el Worker verifica la firma para que ninguna
 * configuración pasada por alto (dominio nuevo, ruta cambiada) exponga la API.
 *
 * TEAM_DOMAIN y POLICY_AUD son identificadores PÚBLICOS (no secretos): se
 * configuran como variables del Worker, no como secretos del repo.
 */

const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;
const CLOCK_SKEW_S = 60;

interface JwkKey {
  kid?: string;
  alg?: string;
  kty?: string;
  n?: string;
  e?: string;
}

interface Jwks {
  keys: JwkKey[];
}

export interface AccessIdentity {
  email: string;
  /** Audience en el JWT; verificado contra POLICY_AUD cuando está configurada. */
  identityAud?: string;
  /** ISO del momento de verificación. */
  verifiedAt: string;
}

export interface AccessVerification {
  ok: boolean;
  status: 200 | 401 | 403;
  reason?: string;
  identity?: AccessIdentity;
}

export interface AccessEnvConfig {
  /**
   * Ej. "https://mi-equipo.cloudflareaccess.com" (con https y sin / final).
   * Normalmente corresponde a <nombre-de-equipo>.cloudflareaccess.com.
   */
  teamDomain?: string;
  /** AUD tag de la aplicación Access; visible al habilitar Access en el Worker. */
  policyAud?: string;
}

const jwksCache = new Map<string, { jwks: Jwks; fetchedAt: number }>();

function base64UrlDecodeToBytes(part: string): Uint8Array {
  const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJsonPart<T>(token: string, index: 0 | 1): T {
  const part = token.split(".")[index];
  return JSON.parse(new TextDecoder().decode(base64UrlDecodeToBytes(part))) as T;
}

async function fetchJwks(teamDomain: string, fetchJwksImpl?: () => Promise<Jwks>): Promise<Jwks> {
  const cached = jwksCache.get(teamDomain);
  const now = Date.now();
  if (cached && now - cached.fetchedAt < JWKS_CACHE_TTL_MS) return cached.jwks;

  const jwks =
    fetchJwksImpl
      ? await fetchJwksImpl()
      : await (async () => {
          const response = await fetch(`${teamDomain}/cdn-cgi/access/certs`, { cf: { cacheTtl: 600 } } as RequestInit);
          if (!response.ok) {
            throw new Error(`no se pudo descargar el JWKS de ${teamDomain}: HTTP ${response.status}`);
          }
          return (await response.json()) as Jwks;
        })();

  jwksCache.set(teamDomain, { jwks, fetchedAt: now });
  return jwks;
}

async function importVerificationKey(jwk: JwkKey): Promise<CryptoKey> {
  if (jwk.kty !== "RSA" || !jwk.n || !jwk.e) {
    throw new Error(`clave JWKS no soportada (kty=${jwk.kty ?? "?"})`);
  }
  return crypto.subtle.importKey(
    "jwk",
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: jwk.alg ?? "RS256" },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
}

/** Verifica firma, audiencia y vigencia de un token de Access. Lanza en fracaso. */
export async function verifyToken(
  token: string,
  config: AccessEnvConfig & { policyAud: string },
  options: { jwksSource?: () => Promise<Jwks>; now?: number } = {}
): Promise<AccessIdentity> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("formato de token inválido");

  const header = decodeJsonPart<{ kid?: string; alg?: string }>(token, 0);
  if (header.alg !== "RS256") throw new Error(`algoritmo inesperado: ${header.alg ?? "?"}`);

  const jwks = await fetchJwks(config.teamDomain ?? "", options.jwksSource);
  const kid = header.kid ?? "";
  const jwk = jwks.keys.find((k) => k.kid === kid) ?? jwks.keys[0];
  if (!jwk) throw new Error(`ninguna clave del JWKS coincide con kid=${kid}`);

  const key = await importVerificationKey(jwk);
  const signature = base64UrlDecodeToBytes(parts[2]);
  const signedInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const validSignature = await crypto.subtle.verify(
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    key,
    signature,
    signedInput,
  );
  if (!validSignature) throw new Error("firma inválida: el token no proviene del edge de Access");

  const now = Math.floor((options.now ?? Date.now()) / 1000);
  const payload = decodeJsonPart<{ email?: string; aud?: string | string[]; exp?: number }>(token, 1);
  const audiences = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
  if (audiences.length === 0 || !audiences.includes(config.policyAud)) {
    throw new Error("audience del token no corresponde a la aplicación Access");
  }
  if (typeof payload.exp !== "number" || payload.exp + CLOCK_SKEW_S < now) {
    throw new Error("token vencido o sin exp");
  }
  if (!payload.email || typeof payload.email !== "string") {
    throw new Error("token sin email identificado");
  }

  return {
    email: payload.email,
    identityAud: audiences[0],
    verifiedAt: new Date((options.now ?? Date.now())).toISOString(),
  };
}

/**
 * Verifica el request contra Access:
 *  - sin TEAM_DOMAIN configurado → `configPending` (el canario avisa en vez de fallar);
 *  - sin JWT → 401 (Access no encabezó el request);
 *  - JWT inválido → 403 (algo está mal configurado); válida → identidad.
 */
export async function verifyAccessRequest(
  request: Request,
  config: AccessEnvConfig,
  options: { jwksSource?: () => Promise<Jwks>; now?: number } = {}
): Promise<AccessVerification | { ok: false; configPending: true }> {
  if (!config.teamDomain || !config.policyAud) {
    return { ok: false, configPending: true };
  }
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) {
    return { ok: false, status: 401, reason: "sin sesión Access en el request" };
  }
  try {
    const identity = await verifyToken(token, { teamDomain: config.teamDomain, policyAud: config.policyAud }, options);
    return { ok: true, status: 200, identity };
  } catch (err) {
    return { ok: false, status: 403, reason: err instanceof Error ? err.message : "token inválido" };
  }
}
