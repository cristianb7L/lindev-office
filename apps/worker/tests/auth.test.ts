import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "node:crypto";
import test from "node:test";
import type { Jwks } from "../src/auth";
import { verifyAccessRequest, verifyToken } from "../src/auth";

const now = 1735689600000; // 2025-01-01T00:00:00Z (fijo, determinista)

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicJwk = {
  ...publicKey.export({ format: "jwk" }) as { n: string; e: string; kty: string },
  kid: "test-key-1",
  alg: "RS256",
};
const JWKS: Jwks = { keys: [publicJwk] };

const b64url = (input: Buffer | string): string => Buffer.from(input).toString("base64url");

function forgeToken(options: {
  kid?: string;
  email?: string;
  aud?: string | string[];
  expired?: boolean;
  signingKey?: ReturnType<typeof generateKeyPairSync>["privateKey"];
}): string {
  const header = { alg: "RS256", kid: options.kid ?? "test-key-1" };
  const payload = {
    email: options.email ?? "cristian@lin.dev",
    aud: options.aud ?? "aud-ok",
    exp: options.expired === true ? 1 : Math.floor(now / 1000) + 900,
  };
  const headerPart = b64url(JSON.stringify(header));
  const payloadPart = b64url(JSON.stringify(payload));
  const signer = createSign("SHA256");
  signer.update(`${headerPart}.${payloadPart}`);
  const signature = signer.sign(options.signingKey ?? privateKey, "base64url");
  return `${headerPart}.${payloadPart}.${signature}`;
}

const CONFIG = { teamDomain: "https://lindev.cloudflareaccess.com", policyAud: "aud-ok" };
const fetchStub = async (): Promise<Jwks> => JWKS;

test("token válido de Access es aceptado y expone el email identificado", async () => {
  const identity = await verifyToken(forgeToken({}), CONFIG, { jwksSource: fetchStub, now });
  assert.equal(identity.email, "cristian@lin.dev");
  assert.equal(identity.identityAud, "aud-ok");
});

test("un token firmado por otra clave (sobrepaso) es rechazado", async () => {
  const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
  await assert.rejects(
    () => verifyToken(forgeToken({ signingKey: other.privateKey }), CONFIG, { jwksSource: fetchStub, now }),
    /firma inválida/,
  );
});

test("audiencia errónea: rechazo (el token debe corresponder a NUESTRA app Access)", async () => {
  await assert.rejects(
    () => verifyToken(forgeToken({ aud: "aud-trampa" }), CONFIG, { jwksSource: fetchStub, now }),
    /audience.*no corresponde/,
  );
});

test("token vencido: rechazo", async () => {
  await assert.rejects(
    () => verifyToken(forgeToken({ expired: true }), CONFIG, { jwksSource: fetchStub, now }),
    /vencido/,
  );
});

test("request sin header Cf-Access-Jwt-Assertion → 401 con razón legible", async () => {
  const request = new Request("https://office.example.dev/api/whoami");
  const result = await verifyAccessRequest(request, CONFIG, { jwksSource: fetchStub, now });
  assert.equal(result.ok, false);
  assert.ok("status" in result && result.status === 401);
});

test("sin TEAM_DOMAIN/POLICY_AUD → configPending (avisable en el canario)", async () => {
  const request = new Request("https://office.example.dev/api/whoami");
  const result = await verifyAccessRequest(request, {}, { jwksSource: fetchStub, now });
  assert.ok("configPending" in result && result.configPending === true);
});
