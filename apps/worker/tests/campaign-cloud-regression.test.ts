/**
 * Prueba de regresión — Incidente "Campaign inválido" en Cloud.
 *
 * Verifica el flujo completo contra Worker + D1 LOCAL (sin red):
 *   POST /api/v1/campaigns → GET /api/v1/campaigns → GET /api/v1/campaigns/:id
 *   → PUT /api/v1/campaigns/:id → GET /api/v1/campaigns/:id
 *
 * Usa exactamente los datos reportados por el usuario:
 *   nombre "Prueba Cloud LinDev", objetivo "generar clientes",
 *   audiencia "dueños de negocios", fechas 2026-10-31 → 2026-11-02,
 *   estado "Planificada".
 *
 * Ejecutar con: pnpm --filter worker run test
 * (se incluye en el suite `test` existente)
 */

import assert from "node:assert/strict";
import test from "node:test";

import worker from "../src/index";
import { issueSession } from "../src/session";
import { CSRF_COOKIE, SESSION_COOKIE } from "../src/session";
import { LocalD1Database } from "./sqlite-local.cjs";
import type { Env } from "../src/index";

const HOST = "https://office.test";
const SECRET = "regresion-secreto-local-no-produccion";
const CLIENT_ID = "Ov23liTESTREGRESION000";
const CLIENT_SECRET = "ghs_TEST_REGRESION_LOCAL";
const OWNER_ID = "262129558";

interface TestEnv extends Env {
  ASSETS?: { fetch: typeof fetch };
}

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

function envBase(overrides: Partial<TestEnv> = {}): TestEnv {
  return {
    SESSION_SECRET: SECRET,
    GH_CLIENT_ID: CLIENT_ID,
    GH_CLIENT_SECRET: CLIENT_SECRET,
    OWNER_GITHUB_ID: OWNER_ID,
    ASSETS: { fetch: async () => new Response("<html></html>", { status: 200 }) },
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

async function ownerEnv(): Promise<{ env: TestEnv; sessionCookie: string; csrfValue: string }> {
  const issued = await issueSession({ secret: SECRET, githubId: OWNER_ID, login: "cristian", ttlSeconds: 3600 });
  const db = LocalD1Database.fromMigrations();
  const env = envBase({ DB: db as unknown as Env["DB"] });
  const csrfRes = await fetchWith(env, new Request(`${HOST}/api/auth/csrf`, {
    headers: { cookie: `ldev_session=${issued.token}`, origin: HOST },
  }));
  assert.equal(csrfRes.status, 200);
  const csrfBody = await csrfRes.json() as { ok: boolean; token: string };
  assert.equal(csrfBody.ok, true);
  const csrfCookie = setCookieRaw(csrfRes)[CSRF_COOKIE];
  const csrfValue = valueOf(csrfCookie);
  assert.equal(csrfBody.token, csrfValue, "el token CSRF del body debe coincidir con la cookie");
  return { env, sessionCookie: issued.token, csrfValue };
}

function authHeaders(sessionCookie: string, csrfValue: string): Record<string, string> {
  return {
    cookie: `ldev_session=${sessionCookie}; ldev_csrf=${csrfValue}`,
    origin: HOST,
    "x-lindev-csrf": csrfValue,
  };
}

const CAMPAIGN_PAYLOAD = {
  name: "Prueba Cloud LinDev",
  objective: "generar clientes",
  targetAudience: "dueños de negocios",
  startDate: "2026-10-31",
  endDate: "2026-11-02",
  status: "Planificada" as const,
};

test("regresion: campaña con datos del usuario se guarda y recupera en Worker + D1 local", async () => {
  const { env, sessionCookie, csrfValue } = await ownerEnv();

  // ── 1) Crear campaña ──
  const createRes = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns`, {
    method: "POST",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({
      ...CAMPAIGN_PAYLOAD,
      id: "camp-prueba-cloud-lindev",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  }));
  assert.equal(createRes.status, 201, `crear campaña: esperaba 201, obtuvo ${createRes.status}`);
  const createBody = await createRes.json() as { ok: boolean; id: string; source: string };
  assert.equal(createBody.ok, true);
  assert.equal(createBody.id, "camp-prueba-cloud-lindev");
  assert.equal(createBody.source, "api");

  // ── 2) Consultar lista ──
  const listRes = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  assert.equal(listRes.status, 200, `listar campañas: esperaba 200, obtuvo ${listRes.status}`);
  const listBody = await listRes.json() as { ok: boolean; items: Array<Record<string, unknown>>; source: string[] };
  assert.equal(listBody.ok, true);
  assert.equal(listBody.items.length, 1, "debería haber exactamente 1 campaña");
  assert.equal(listBody.items[0].name, "Prueba Cloud LinDev");
  assert.equal(listBody.items[0].objective, "generar clientes");
  assert.equal(listBody.items[0].targetAudience, "dueños de negocios");
  assert.equal(listBody.items[0].startDate, "2026-10-31");
  assert.equal(listBody.items[0].endDate, "2026-11-02");
  assert.equal(listBody.items[0].status, "Planificada");

  // ── 3) Consultar individual ──
  const getRes = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns/camp-prueba-cloud-lindev`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  assert.equal(getRes.status, 200, `obtener campaña: esperaba 200, obtuvo ${getRes.status}`);
  const getBody = await getRes.json() as { ok: boolean; record: Record<string, unknown>; source: string };
  assert.equal(getBody.ok, true);
  assert.equal(getBody.record.name, "Prueba Cloud LinDev");
  assert.equal(getBody.record.objective, "generar clientes");
  assert.equal(getBody.record.targetAudience, "dueños de negocios");
  assert.equal(getBody.record.startDate, "2026-10-31");
  assert.equal(getBody.record.endDate, "2026-11-02");
  assert.equal(getBody.record.status, "Planificada");

  // ── 4) Editar (cambiar estado a Activa) ──
  const updateRes = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns/camp-prueba-cloud-lindev`, {
    method: "PUT",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({
      ...CAMPAIGN_PAYLOAD,
      id: "camp-prueba-cloud-lindev",
      name: "Prueba Cloud LinDev (Editada)",
      status: "Activa",
      createdAt: getBody.record.createdAt,
      updatedAt: Date.now(),
    }),
  }));
  assert.equal(updateRes.status, 200, `editar campaña: esperaba 200, obtuvo ${updateRes.status}`);

  // ── 5) Recuperar tras edición ──
  const getRes2 = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns/camp-prueba-cloud-lindev`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  assert.equal(getRes2.status, 200, `obtener campaña editada: esperaba 200, obtuvo ${getRes2.status}`);
  const getBody2 = await getRes2.json() as { ok: boolean; record: Record<string, unknown> };
  assert.equal(getBody2.record.name, "Prueba Cloud LinDev (Editada)", "el nombre editado es visible");
  assert.equal(getBody2.record.status, "Activa", "el estado editado es visible");
  assert.equal(getBody2.record.objective, "generar clientes", "el objetivo se preserva");
  assert.equal(getBody2.record.targetAudience, "dueños de negocios", "la audiencia se preserva");
  assert.equal(getBody2.record.startDate, "2026-10-31", "la fecha de inicio se preserva");
  assert.equal(getBody2.record.endDate, "2026-11-02", "la fecha de fin se preserva");

  // ── 6) Verificar que persiste en la lista ──
  const listRes2 = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  const listBody2 = await listRes2.json() as { ok: boolean; items: Array<Record<string, unknown>> };
  assert.equal(listBody2.items.length, 1, "la campaña persiste en la lista tras editar");
  assert.equal(listBody2.items[0].name, "Prueba Cloud LinDev (Editada)");
  assert.equal(listBody2.items[0].status, "Activa");
});
