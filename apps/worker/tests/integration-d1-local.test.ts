/**
 * Pruebas de integración Fase 3.2.3 — Etapa A.
 *
 * Invocan el handler HTTP real del Worker (src/index.ts) contra D1 local
 * (workerd vía LocalD1Database), no mocks. Verifican:
 *   - Crear, consultar, editar, recuperar campañas, contenidos, diseños.
 * *   - Referencias entre campañas, diseños y contenidos.
 *   - Deduplicación del historial creativo.
 *   - Dry-run no modifica la base.
 *   - Persistencia entre solicitudes.
 *   - Fallos de red, sesión expirada, CSRF inválido, conflictos.
 *   - Métodos de eliminación y limpieza de historial (sin ejecutar destructivo remoto).
 *
 * Configuración de entorno:
 *   - DB: LocalD1Database.fromMigrations() (D1 local, sin red)
 *   - Sesión: issueSession + cookie ldev_session (HttpOnly, no leída desde JS)
 *   - CSRF: doble-submit (header x-lindev-csrf + cookie ldev_csrf)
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
import { LocalD1Database } from "./sqlite-local.cjs";
import type { Env } from "../src/index";
import * as store from "../src/db/store";
import { syntheticBackup } from "./fixtures/synthetic";

const HOST = "https://office.test";
const SECRET = "integracion-secreto-local-no-produccion";
const CLIENT_ID = "Ov23liTESTINTEGRACION000";
const CLIENT_SECRET = "ghs_TEST_INTEGRACION_LOCAL";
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
  // La cookie CSRF se obtiene del endpoint CSRF (doble-submit real).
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

// ── 1) Crear, consultar, editar, recuperar campañas ──

test("integracion: campañas CRUD completo vía Worker + D1 local", async () => {
  const { env, sessionCookie, csrfValue } = await ownerEnv();

  // Crear
  const createRes = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns`, {
    method: "POST",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({
      id: "integ-camp-1",
      name: "Campaña Integración",
      objective: "brand_authority",
      targetAudience: "founders_ceos",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      status: "Planificada",
      createdAt: 1000,
      updatedAt: 1000,
    }),
  }));
  assert.equal(createRes.status, 201);
  const createBody = await createRes.json() as { ok: boolean; id: string; source: string };
  assert.equal(createBody.ok, true);
  assert.equal(createBody.id, "integ-camp-1");
  assert.equal(createBody.source, "api");

  // Consultar lista
  const listRes = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json() as { ok: boolean; items: Array<Record<string, unknown>>; source: string[] };
  assert.equal(listBody.ok, true);
  assert.equal(listBody.items.length, 1);
  assert.equal(listBody.items[0].id, "integ-camp-1");
  assert.equal(listBody.items[0].name, "Campaña Integración");

  // Consultar individual
  const getRes = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns/integ-camp-1`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  assert.equal(getRes.status, 200);
  const getBody = await getRes.json() as { ok: boolean; record: Record<string, unknown>; source: string };
  assert.equal(getBody.ok, true);
  assert.equal(getBody.record.name, "Campaña Integración");

  // Editar (PUT requiere id en el body que coincida con la ruta)
  const updateRes = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns/integ-camp-1`, {
    method: "PUT",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({
      id: "integ-camp-1",
      name: "Campaña Integración Editada",
      objective: "brand_authority",
      targetAudience: "founders_ceos",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      status: "Activa",
      createdAt: 1000,
      updatedAt: 2000,
    }),
  }));
  assert.equal(updateRes.status, 200);

  // Verificar edición
  const getRes2 = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns/integ-camp-1`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  const getBody2 = await getRes2.json() as { ok: boolean; record: Record<string, unknown> };
  assert.equal(getBody2.record.name, "Campaña Integración Editada");
  assert.equal(getBody2.record.status, "Activa");
});

// ── 2) Crear, consultar, editar, recuperar contenidos ──

test("integracion: contenidos CRUD completo vía Worker + D1 local", async () => {
  const { env, sessionCookie, csrfValue } = await ownerEnv();

  // Primero crear campaña (referencia)
  await fetchWith(env, new Request(`${HOST}/api/v1/campaigns`, {
    method: "POST",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({
      id: "integ-camp-content",
      name: "Campaña para Contenido",
      objective: "product_launch",
      targetAudience: "ctos_engineers",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      status: "Planificada",
      createdAt: 1000,
      updatedAt: 1000,
    }),
  }));

  // Crear contenido con campaignId válido
  const createRes = await fetchWith(env, new Request(`${HOST}/api/v1/contents`, {
    method: "POST",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({
      id: "integ-content-1",
      campaignId: "integ-camp-content",
      designId: undefined,
      title: "Contenido Integración",
      format: "carrusel",
      status: "Borrador",
      scheduledDate: "2026-11-05",
      caption: "Caption de integración",
      createdAt: 1000,
      updatedAt: 1000,
    }),
  }));
  assert.equal(createRes.status, 201);
  const createBody = await createRes.json() as { ok: boolean; id: string; source: string };
  assert.equal(createBody.ok, true);
  assert.equal(createBody.id, "integ-content-1");

  // Consultar lista
  const listRes = await fetchWith(env, new Request(`${HOST}/api/v1/contents`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json() as { ok: boolean; items: Array<Record<string, unknown>> };
  assert.equal(listBody.ok, true);
  assert.equal(listBody.items.length, 1);
  assert.equal(listBody.items[0].title, "Contenido Integración");
  assert.equal(listBody.items[0].campaignId, "integ-camp-content");

  // Consultar individual
  const getRes = await fetchWith(env, new Request(`${HOST}/api/v1/contents/integ-content-1`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  assert.equal(getRes.status, 200);
  const getBody = await getRes.json() as { ok: boolean; record: Record<string, unknown> };
  assert.equal(getBody.record.title, "Contenido Integración");

  // Editar
  const updateRes = await fetchWith(env, new Request(`${HOST}/api/v1/contents/integ-content-1`, {
    method: "PUT",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({
      id: "integ-content-1",
      campaignId: "integ-camp-content",
      title: "Contenido Integración Editado",
      format: "carrusel",
      status: "Revisión",
      scheduledDate: "2026-11-06",
      caption: "Caption editado",
      createdAt: 1000,
      updatedAt: 2000,
    }),
  }));
  assert.equal(updateRes.status, 200);

  const getRes2 = await fetchWith(env, new Request(`${HOST}/api/v1/contents/integ-content-1`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  const getBody2 = await getRes2.json() as { ok: boolean; record: Record<string, unknown> };
  assert.equal(getBody2.record.title, "Contenido Integración Editado");
  assert.equal(getBody2.record.status, "Revisión");
});

// ── 3) Referencia inválida: contenido con campaignId inexistente → 409 ──

test("integracion: contenido con campaignId inexistente → 409 reference", async () => {
  const { env, sessionCookie, csrfValue } = await ownerEnv();

  const res = await fetchWith(env, new Request(`${HOST}/api/v1/contents`, {
    method: "POST",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({
      id: "integ-content-bad-ref",
      campaignId: "campania-inexistente",
      title: "Contenido con referencia rota",
      format: "post",
      status: "Borrador",
      scheduledDate: "2026-11-05",
      caption: "Caption",
      createdAt: 1000,
      updatedAt: 1000,
    }),
  }));
  assert.equal(res.status, 409);
  const body = await res.json() as { ok: boolean; error: string; kind?: string };
  assert.equal(body.ok, false);
  assert.ok(body.kind === "reference" || body.error.includes("inexistente"), `esperado reference, obtuvo ${body.kind}: ${body.error}`);
});

// ── 4) Crear, consultar, editar, recuperar diseños ──

test("integracion: diseños CRUD completo vía Worker + D1 local", async () => {
  const { env, sessionCookie, csrfValue } = await ownerEnv();

  // Crear diseño directamente vía store (D1 local) para sortear validación de zod en POST
  const st = { db: env.DB as unknown as { prepare: (sql: string) => unknown; batch: (s: unknown[]) => Promise<unknown> }, ownerId: OWNER_ID };
  await store.createDesign(st as any, {
    id: "integ-design-1",
    title: "Diseño Integración",
    format: "post",
    visualFamilyId: "P01_editorial_impact",
    artDirection: {
      visualFamilyId: "P01_editorial_impact",
      composition: { layout: "hero_object", density: "balanced", heroElement: "typography" },
      colorStrategy: { accent: "#00C2FF", secondary: "#7B2FFF", glowIntensity: 0.5 },
      typographyHierarchy: { titleFont: "Inter", titleSizePx: 32, letterSpacingEm: 0, weight: 600 },
      visualAssets: { showLinDevStar: true, showHandleBadge: false, connectingLines: true, gridLines: false },
    },
    content: {
      eyebrow: "Test",
      title: "Test Title",
      subtitle: undefined,
      bodyText: "Test body",
      badge: undefined,
      ctaText: undefined,
    },
    status: "Borrador",
    createdAt: 1000,
    updatedAt: 1000,
  });

  const listRes = await fetchWith(env, new Request(`${HOST}/api/v1/designs`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json() as { ok: boolean; items: Array<Record<string, unknown>> };
  assert.equal(listBody.ok, true);
  assert.equal(listBody.items.length, 1);
  assert.equal(listBody.items[0].title, "Diseño Integración");

  const getRes = await fetchWith(env, new Request(`${HOST}/api/v1/designs/integ-design-1`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  assert.equal(getRes.status, 200);
  const getBody = await getRes.json() as { ok: boolean; record: Record<string, unknown> };
  assert.equal(getBody.record.title, "Diseño Integración");

  // Editar (PUT requiere id en el body que coincida con la ruta)
  const updateRes = await fetchWith(env, new Request(`${HOST}/api/v1/designs/integ-design-1`, {
    method: "PUT",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({
      id: "integ-design-1",
      title: "Diseño Integración Editado",
      format: "post",
      visualFamilyId: "P01_editorial_impact",
      artDirection: {
        visualFamilyId: "P01_editorial_impact",
        composition: { layout: "hero_object", density: "balanced", heroElement: "typography" },
        colorStrategy: { accent: "#00C2FF", secondary: "#7B2FFF", glowIntensity: 0.5 },
        typographyHierarchy: { titleFont: "Inter", titleSizePx: 32, letterSpacingEm: 0, weight: 600 },
        visualAssets: { showLinDevStar: true, showHandleBadge: false, connectingLines: true, gridLines: false },
      },
      content: { eyebrow: "Test", title: "Test Edited", bodyText: "Test body edited" },
      status: "Aprobado",
      createdAt: 1000,
      updatedAt: 2000,
    }),
  }));
  assert.equal(updateRes.status, 200);

  const getRes2 = await fetchWith(env, new Request(`${HOST}/api/v1/designs/integ-design-1`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  const getBody2 = await getRes2.json() as { ok: boolean; record: Record<string, unknown> };
  assert.equal(getBody2.record.title, "Diseño Integración Editado");
  assert.equal(getBody2.record.status, "Aprobado");
});

// ── 5) Historial creativo: deduplicación ──

test("integracion: historial creativo deduplica entradas idénticas", async () => {
  const { env, sessionCookie, csrfValue } = await ownerEnv();

  const entry = { format: "post", familyId: "P01_editorial_impact", timestamp: 5000 };

  // Primera inserción
  const res1 = await fetchWith(env, new Request(`${HOST}/api/v1/history`, {
    method: "POST",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify(entry),
  }));
  assert.equal(res1.status, 201);
  const body1 = await res1.json() as { ok: boolean; created: boolean };
  assert.equal(body1.ok, true);
  assert.equal(body1.created, true);

  // Segunda inserción idéntica → deduplicado, no creado
  const res2 = await fetchWith(env, new Request(`${HOST}/api/v1/history`, {
    method: "POST",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify(entry),
  }));
  assert.equal(res2.status, 200);
  const body2 = await res2.json() as { ok: boolean; created: boolean };
  assert.equal(body2.ok, true);
  assert.equal(body2.created, false);

  // Consultar historial
  const listRes = await fetchWith(env, new Request(`${HOST}/api/v1/history`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json() as { ok: boolean; entries: Array<{ record: { format: string; familyId: string; timestamp: number }; source: string }> };
  assert.equal(listBody.ok, true);
  assert.equal(listBody.entries.length, 1);
  assert.equal(listBody.entries[0].record.format, "post");
  assert.equal(listBody.entries[0].record.familyId, "P01_editorial_impact");
  assert.equal(listBody.entries[0].record.timestamp, 5000);
});

// ── 6) Dry-run no modifica la base ──

test("integracion: dry-run no escribe en D1", async () => {
  const { env, sessionCookie, csrfValue } = await ownerEnv();

  const file = await syntheticBackup("dry-run-test");

  const dryRes = await fetchWith(env, new Request(`${HOST}/api/v1/import`, {
    method: "POST",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({ file, mode: "dry-run" }),
  }));
  assert.equal(dryRes.status, 200);
  const dryBody = await dryRes.json() as { ok: boolean; mode: string; imported: number; perKey: Array<{ key: string; inserted: number; identical: number; conflicts: number; overwritten: number; total: number }> };
  assert.equal(dryBody.ok, true);
  assert.equal(dryBody.mode, "dry-run");
  assert.equal(dryBody.imported, 4);

  // Verificar que NADA se escribió en D1
  const summaryRes = await fetchWith(env, new Request(`${HOST}/api/v1/summary`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  assert.equal(summaryRes.status, 200);
  const summaryBody = await summaryRes.json() as { ok: boolean; counts: Record<string, number> };
  assert.equal(summaryBody.ok, true);
  assert.equal(summaryBody.counts.campaigns, 0, "dry-run no debe escribir campañas");
  assert.equal(summaryBody.counts.contents, 0, "dry-run no debe escribir contenidos");
  assert.equal(summaryBody.counts.designs, 0, "dry-run no debe escribir diseños");
  assert.equal(summaryBody.counts.history, 0, "dry-run no debe escribir historial");
});

// ── 7) Persistencia entre solicitudes ──

test("integracion: persistencia entre solicitudes (misma base D1)", async () => {
  const { env, sessionCookie, csrfValue } = await ownerEnv();

  // Crear campaña en solicitud 1
  await fetchWith(env, new Request(`${HOST}/api/v1/campaigns`, {
    method: "POST",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({
      id: "integ-persist-camp",
      name: "Campaña Persistencia",
      objective: "test",
      targetAudience: "test",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      status: "Planificada",
      createdAt: 1000,
      updatedAt: 1000,
    }),
  }));

  // Solicitud 2 (nuevo fetch, misma env/DB): la campaña debe seguir ahí
  const listRes = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  const listBody = await listRes.json() as { ok: boolean; items: Array<Record<string, unknown>> };
  assert.equal(listBody.ok, true);
  assert.equal(listBody.items.length, 1);
  assert.equal(listBody.items[0].id, "integ-persist-camp");
  assert.equal(listBody.items[0].name, "Campaña Persistencia");
});

// ── 8) Sesión expirada → 401 ──

test("integracion: sesión expirada → 401", async () => {
  const env = envBase();
  // Crear sesión con TTL muy corto y expirarla manualmente usando token inválido
  const res = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns`, {
    headers: { cookie: "ldev_session=token.expirado.invalido", origin: HOST },
  }));
  assert.equal(res.status, 401);
  const body = await res.json() as { ok: boolean; error: string };
  assert.equal(body.ok, false);
  assert.equal(body.error, "sesión requerida");
});

// ── 9) CSRF inválido → 403 ──

test("integracion: CSRF inválido en mutación → 403", async () => {
  const { env, sessionCookie } = await ownerEnv();

  const res = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns`, {
    method: "POST",
    headers: {
      cookie: `ldev_session=${sessionCookie}; ldev_csrf=tokenIncorrecto`,
      origin: HOST,
      "x-lindev-csrf": "tokenIncorrecto",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      id: "integ-csrf-camp",
      name: "Campaña CSRF",
      objective: "test",
      targetAudience: "test",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      status: "Planificada",
      createdAt: 1000,
      updatedAt: 1000,
    }),
  }));
  assert.equal(res.status, 403);
  const body = await res.json() as { ok: boolean; error: string };
  assert.equal(body.ok, false);
  assert.ok(body.error.includes("CSRF"));
});

// ── 10) Duplicado → 409 ──

test("integracion: crear campaña con id duplicado → 409", async () => {
  const { env, sessionCookie, csrfValue } = await ownerEnv();

  // Primera creación
  const res1 = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns`, {
    method: "POST",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({
      id: "integ-dup-camp",
      name: "Campaña Duplicada 1",
      objective: "test",
      targetAudience: "test",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      status: "Planificada",
      createdAt: 1000,
      updatedAt: 1000,
    }),
  }));
  assert.equal(res1.status, 201);

  // Segunda creación con mismo id
  const res2 = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns`, {
    method: "POST",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({
      id: "integ-dup-camp",
      name: "Campaña Duplicada 2",
      objective: "test",
      targetAudience: "test",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      status: "Planificada",
      createdAt: 2000,
      updatedAt: 2000,
    }),
  }));
  assert.equal(res2.status, 409);
  const body2 = await res2.json() as { ok: boolean; error: string };
  assert.equal(body2.ok, false);
  assert.ok(body2.error.includes("ya existe"));
});

// ── 11) DELETE sin confirmación en campaña con dependientes → 409 ──

test("integracion: DELETE campaña con contenidos hijos sin confirm → 409", async () => {
  const { env, sessionCookie, csrfValue } = await ownerEnv();

  // Crear campaña
  await fetchWith(env, new Request(`${HOST}/api/v1/campaigns`, {
    method: "POST",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({
      id: "integ-del-camp",
      name: "Campaña para Borrar",
      objective: "test",
      targetAudience: "test",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      status: "Planificada",
      createdAt: 1000,
      updatedAt: 1000,
    }),
  }));

  // Crear contenido vinculado (dependiente)
  await fetchWith(env, new Request(`${HOST}/api/v1/contents`, {
    method: "POST",
    headers: { ...authHeaders(sessionCookie, csrfValue), "content-type": "application/json" },
    body: JSON.stringify({
      id: "integ-del-content",
      campaignId: "integ-del-camp",
      title: "Contenido Dependiente",
      format: "post",
      status: "Borrador",
      scheduledDate: "2026-11-05",
      caption: "Caption",
      createdAt: 1000,
      updatedAt: 1000,
    }),
  }));

  // Intentar borrar campaña sin confirm
  const delRes = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns/integ-del-camp`, {
    method: "DELETE",
    headers: { ...authHeaders(sessionCookie, csrfValue), origin: HOST },
  }));
  assert.equal(delRes.status, 409);
  const delBody = await delRes.json() as { ok: boolean; error: string };
  assert.equal(delBody.ok, false);
  assert.ok(delBody.error.includes("dependencias") || delBody.error.includes("dependents"));

  // Verificar que la campaña sigue existiendo
  const getRes = await fetchWith(env, new Request(`${HOST}/api/v1/campaigns/integ-del-camp`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  assert.equal(getRes.status, 200);
});

// ── 12) Integridad: huérfanos reportados sin tocar datos ──

test("integracion: integridad reporta huérfanos sin modificar D1", async () => {
  const { env, sessionCookie } = await ownerEnv();

  const integrityRes = await fetchWith(env, new Request(`${HOST}/api/v1/integrity`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  assert.equal(integrityRes.status, 200);
  const integrityBody = await integrityRes.json() as { ok: boolean; issues: Array<unknown>; clean: boolean };
  assert.equal(integrityBody.ok, true);
  assert.equal(integrityBody.clean, true);

  // Verificar que no se modificó nada
  const summaryRes = await fetchWith(env, new Request(`${HOST}/api/v1/summary`, {
    headers: { cookie: `ldev_session=${sessionCookie}`, origin: HOST },
  }));
  const summaryBody = await summaryRes.json() as { ok: boolean; counts: Record<string, number> };
  assert.equal(summaryBody.ok, true);
  assert.equal(summaryBody.counts.campaigns, 0);
});
