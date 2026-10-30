/**
 * Inicio de sesión con GitHub OAuth — web application flow con state + PKCE.
 *
 * Sin dependencias. Los parámetros siguen la documentación oficial de GitHub
 * (PKCE S256 soportado y recomendado desde julio 2025 para OAuth Apps):
 *  - Autorización:  https://github.com/login/oauth/authorize
 *      ?client_id&redirect_uri&state&code_challenge&code_challenge_method=S256&allow_signup=false
 *  - Intercambio:   POST https://github.com/login/oauth/access_token
 *      { client_id, client_secret, code, redirect_uri, code_verifier }
 *  - Identidad:     GET https://api.github.com/user  (Bearer token)
 *
 * CLIENT_SECRET y SESSION_SECRET nunca se escriben en el repo: llegan como
 * Worker Secrets con `wrangler secret put`.
 */

import { base64UrlEncode } from "./session";

export const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_USER_API_URL = "https://api.github.com/user";

export interface PkcePair {
  verifier: string;
  challenge: string;
}

export async function generatePkce(): Promise<PkcePair> {
  const bytes = crypto.getRandomValues(new Uint8Array(48)); // 64 chars base64url
  const verifier = base64UrlEncode(bytes);
  const challenge = base64UrlEncode(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
  );
  return { verifier, challenge };
}

export function generateState(): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));
}

export interface AuthorizeParams {
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
  /** Sugerencia opcional de login (mejora UX; NO autoriza por sí sola). */
  suggestedLogin?: string;
}

export function buildAuthorizeUrl(params: AuthorizeParams): string {
  const url = new URL(GITHUB_AUTHORIZE_URL);
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("allow_signup", "false"); // solo cuentas existentes
  if (params.suggestedLogin) url.searchParams.set("login", params.suggestedLogin);
  return url.toString();
}

export interface CodeExchangeInput {
  code: string;
  verifier: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetcher?: typeof fetch;
}

export type CodeExchangeResult =
  | { ok: true; accessToken: string }
  | { ok: false; error: string };

/** Intercambia el code por access_token enviando el code_verifier (PKCE). */
export async function exchangeCodeForToken(input: CodeExchangeInput): Promise<CodeExchangeResult> {
  const doFetch = input.fetcher ?? fetch;
  const response = await doFetch(GITHUB_TOKEN_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      client_id: input.clientId,
      client_secret: input.clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.verifier,
    }),
  });
  let parsed: { access_token?: string; error?: string; error_description?: string };
  try {
    parsed = (await response.json()) as typeof parsed;
  } catch {
    return { ok: false, error: `respuesta no JSON del endpoint de token (HTTP ${response.status})` };
  }
  if (!response.ok || !parsed.access_token) {
    return {
      ok: false,
      error: parsed.error_description ?? parsed.error ?? `HTTP ${response.status} sin access_token`,
    };
  }
  return { ok: true, accessToken: parsed.access_token };
}

export interface GithubIdentity {
  id: string;
  login: string;
}

/** Obtiene la identidad VÍA la API oficial; nunca se confía en datos del navegador. */
export async function fetchGithubIdentity(
  accessToken: string,
  fetcher?: typeof fetch
): Promise<GithubIdentity> {
  const doFetch = fetcher ?? fetch;
  const response = await doFetch(GITHUB_USER_API_URL, {
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/vnd.github+json",
      "user-agent": "lindev-office-worker",
    },
  });
  if (!response.ok) {
    throw new Error(`api.github.com/user respondió HTTP ${response.status}`);
  }
  const user = (await response.json()) as { id?: number; login?: string };
  if (typeof user.id !== "number" || typeof user.login !== "string") {
    throw new Error("respuesta de la API sin id/login válidos");
  }
  return { id: String(user.id), login: user.login };
}

/** Exclusividad: solo pasa el OWNER declarado. Sin ninguna lista flexible. */
export function isAllowedOwner(identity: GithubIdentity, ownerGithubId: string | undefined): boolean {
  return ownerGithubId !== undefined && identity.id === String(ownerGithubId).trim();
}
