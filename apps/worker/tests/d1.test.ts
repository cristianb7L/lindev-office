/**
 * Pruebas locales de Fase 2 (D1) — corren en node --test con el stub
 * node:sqlite (LocalD1Database) que ejecuta el MISMO SQL de las migraciones.
 *
 * Cubre: CRUD con validación de propietario, permisos, deduplicados,
 * conflictos de importación, transacciones (rollback), export/compare y
 * restauración byte-exacta. USD 0: sin llamadas a la nube.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  completeBackupChecksums,
  verifyBackupFile,
} from "@office/shared/backup";

import worker from "../src/index";
import { type SessionClaims, issueSession } from "../src/session";
// Helper en CommonJS a propósito (el loader de Node 22 detecta .ts como ESM).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { LocalD1Database } = require("./sqlite-local.cjs");
import { syntheticBackup } from "./fixtures/synthetic";

// ── Entorno de prueba ──────────────────────────────────────────────────────

const HOST = "https://office.test";
const SECRET = "secret-de-prueba-d1-local";
const OWNER = "7891234";
const OTHER = "9990001";

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

interface TestEnv {
  DB?: unknown;
  ASSETS?: unknown;
  [key: string]: unknown;
}

function envFor(db: unknown, owner: string = OWNER): TestEnv {
  return { SESSION_SECRET: SECRET, OWNER_GITHUB_ID: owner, ASSETS: { fetch: async () => new Response("x", { status: 200 }) }, DB: db };
}

/** Sesión ya firmada + cookies (sesión + CSRF) listas para inyectar. */
async function sessionFor(owner: string = OWNER): Promise<{ claims: SessionClaims; cookie: string; csrf: string }> {
  const issued = await issueSession({ secret: SECRET, githubId: owner, login: "cristian", ttlSeconds: 3600 });
  const sessionCookie = issued.cookie.split(";")[0]; // ldev_session=<token>
  return {
    claims: issued.claims,
    cookie: `${sessionCookie}; ldev_csrf=${issued.csrfValue}`, // doble-submit
    csrf: issued.csrfValue,
  };
}

async function call(
  env: TestEnv,
  method: string,
  path: string,
  session: { cookie: string; csrf: string } | null,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = { origin: HOST };
  if (session) {
    headers.cookie = session.cookie;
    headers["x-lindev-csrf"] = session.csrf;
  }
  if (body !== undefined) headers["content-type"] = "application/json";
  const request = new Request(`${HOST}${path}`, {
    method,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    headers,
  });
  return worker.fetch(request as Request, env as never, ctx as never) as unknown as Promise<Response>;
}

// ── Fijación de respaldo de prueba (compacto, como localStorage) ──────────

function backupFixture(): Record<string, unknown> {
  const campaigns = [
    { id: "c1", name: "Lanzamiento AI", objective: "adquisición", targetAudience: "devs", startDate: "2026-11-01", endDate: "2026-11-30", status: "Activa", createdAt: 1000, updatedAt: 1000 },
    { id: "c2", name: "Retención", objective: "retención", targetAudience: "usuarios", startDate: "2026-12-01", endDate: "2026-12-31", status: "Planificada", createdAt: 2000, updatedAt: 2000 },
  ];
  const designs = [
    { id: "d1", title: "Post IA", format: "post", visualFamilyId: "fam-1", artDirection: {
      visualFamilyId: "fam-1",
      composition: { layout: "hero", density: "media", heroElement: "estrella" },
      colorStrategy: { accent: "#7dd3fc", secondary: "#0a0e14", glowIntensity: 0.6 },
      typographyHierarchy: { titleFont: "Inter", titleSizePx: 48, letterSpacingEm: -0.02, weight: 800 },
      visualAssets: { showLinDevStar: true, showHandleBadge: false, connectingLines: true, gridLines: true },
    }, content: { eyebrow: "LINDEV", title: "IA para oficinas", bodyText: "texto" }, status: "Borrador", createdAt: 1000, updatedAt: 1000, campaignId: "c1" },
    { id: "d2", title: "Reel IA", format: "reel", visualFamilyId: "fam-1", artDirection: {
      visualFamilyId: "fam-1",
      composition: { layout: "centro", density: "baja", heroElement: "mockup" },
      colorStrategy: { accent: "#4ade80", secondary: "#0d1320", glowIntensity: 0.3 },
      typographyHierarchy: { titleFont: "Inter", titleSizePx: 40, letterSpacingEm: 0, weight: 700 },
      visualAssets: { showLinDevStar: true, showHandleBadge: true, connectingLines: true, gridLines: false },
    }, content: { eyebrow: "LINDEV", title: "Demo reel", bodyText: "texto" }, status: "Revisión", createdAt: 2000, updatedAt: 2000 },
  ];
  const contents = [
    { id: "t1", campaignId: "c1", designId: "d1", title: "Post", format: "post", status: "Borrador", scheduledDate: "2026-11-05", caption: "caption", createdAt: 1000, updatedAt: 1000 },
    { id: "t2", campaignId: "c2", title: "Carrusel", format: "carrusel", status: "Borrador", scheduledDate: "2026-12-10", caption: "cap", slides: [{ slideNumber: 1, eyebrow: "e", title: "t", bodyText: "b", visualHighlight: "v" }], createdAt: 2000, updatedAt: 2000 },
    { id: "t3", campaignId: "inexistente", title: "Post huérfano", format: "post", status: "Borrador", scheduledDate: "2026-12-20", caption: "c", createdAt: 3000, updatedAt: 3000 },
  ];
  const history = [
    { format: "post", familyId: "fam-1", timestamp: 11111 },
    { format: "carousel", familyId: "fam-1", timestamp: 22222 },
    { format: "post", familyId: "fam-1", timestamp: 11111 }, // duplicado intra-archivo
  ];
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: new Date(1700000000000).toISOString(),
    deviceLabel: "mac-test",
    entries: {
      lindev_marketing_campaigns: { raw: JSON.stringify(campaigns), checksum: "" },
      lindev_marketing_contents: { raw: JSON.stringify(contents), checksum: "" },
      lindev_creative_designs: { raw: JSON.stringify(designs), checksum: "" },
      lindev_creative_history: { raw: JSON.stringify(history), checksum: "" },
    },
  };
}

async function verifiedFixture(): Promise<Record<string, unknown>> {
  const fixture = backupFixture();
  const completed = await completeBackupChecksums(fixture.entries as Record<string, { raw: string | null; checksum: string }>);
  return { ...fixture, entries: completed };
}

// ── 1) Superficie pública y permisos básicos ──────────────────────────────

test("api/v1 sin sesión → 401 (nada de datos expuestos)", async () => {
  const db = LocalD1Database.fromMigrations();
  const response = await call(envFor(db), "GET", "/api/v1/summary", null);
  assert.equal(response.status, 401);
});

test("sin binding DB → 503 claro, nunca un error del motor", async () => {
  const session = await sessionFor();
  const env: TestEnv = { SESSION_SECRET: SECRET, OWNER_GITHUB_ID: OWNER };
  const response = await call(env, "GET", "/api/v1/summary", session);
  assert.equal(response.status, 503);
});

test("owner distinto de OWNER_GITHUB_ID → 403 (defensa en profundidad)", async () => {
  const db = LocalD1Database.fromMigrations();
  const session = await sessionFor(OTHER);
  const response = await call(envFor(db), "GET", "/api/v1/summary", session);
  assert.equal(response.status, 403);
});

test("mutación sin CSRF → 403", async () => {
  const db = LocalD1Database.fromMigrations();
  const session = await sessionFor();
  // Cookie de sesión presente, sin header x-lindev-csrf.
  const response = await call(envFor(db), "POST", "/api/v1/history", { cookie: session.cookie, csrf: "" }, { format: "post", familyId: "f", timestamp: 1 });
  assert.equal(response.status, 403);
});

// ── 2) CRUD con validación de propietario ─────────────────────────────────

const CAMPAIGN_C1 = {
  id: "c1", name: "Lanzamiento", objective: "adquisición", targetAudience: "devs",
  startDate: "2026-11-01", endDate: "2026-11-30", status: "Activa", createdAt: 1000, updatedAt: 1000,
};

test("campaña: crear → listar → leer → actualizar; duplicado prohibido", async () => {
  const db = LocalD1Database.fromMigrations();
  const env = envFor(db);
  const session = await sessionFor();

  const created = await call(env, "POST", "/api/v1/campaigns", session, CAMPAIGN_C1);
  assert.equal(created.status, 201);

  const duplicate = await call(env, "POST", "/api/v1/campaigns", session, { ...CAMPAIGN_C1, name: "otra" });
  assert.equal(duplicate.status, 409); // NUNCA sobrescrito

  const invalid = await call(env, "POST", "/api/v1/campaigns", session, { ...CAMPAIGN_C1, id: "c9", status: "NoEsStatus" });
  assert.equal(invalid.status, 400); // contrato compartido (status enum)

  const list = await call(env, "GET", "/api/v1/campaigns", session);
  const listBody = await list.json() as { items: Record<string, unknown>[] };
  assert.equal(listBody.items.length, 1);
  assert.equal(listBody.items[0].name, "Lanzamiento");

  const updated = await call(env, "PUT", "/api/v1/campaigns/c1", session, {
    ...CAMPAIGN_C1, name: "Lanzamiento v2", status: "Pausada",
  });
  assert.equal(updated.status, 200);
  const gotten = await call(env, "GET", "/api/v1/campaigns/c1", session);
  const gotBody = await gotten.json() as { record: Record<string, unknown> };
  assert.equal(gotBody.record.name, "Lanzamiento v2");
  assert.equal(gotBody.record.status, "Pausada");

  const missing = await call(env, "GET", "/api/v1/campaigns/nope", session);
  assert.equal(missing.status, 404);
});

test("owner-scoped: otro owner NO ve filas ajenas (403/404, jamás filtración)", async () => {
  const db = LocalD1Database.fromMigrations();
  const sessionA = await sessionFor(OWNER);
  const sessionB = await sessionFor(OTHER);

  await call(envFor(db, OWNER), "POST", "/api/v1/campaigns", sessionA, CAMPAIGN_C1);
  // sessionB.id ≠ OWNER_GITHUB_ID del env → 403 por el gate explícito.
  const response = await call(envFor(db, OWNER), "GET", "/api/v1/campaigns/c1", sessionB);
  assert.equal(response.status, 403);

  // Mismo gate pero filas de otro owner: el filtro interno limita a 404.
  const scopedDb = db; // Misma base: c1 de OWNER realmente existe.
  const sOther = await sessionFor(OTHER);
  await call(envFor(scopedDb, OTHER), "POST", "/api/v1/campaigns", sOther, { ...CAMPAIGN_C1, id: "c-otro" });
  const cross = await call(envFor(scopedDb, OTHER), "GET", "/api/v1/campaigns/c1", sOther);
  assert.equal(cross.status, 404); // filas de OWNER jamás visibles para OTHER
});

test("contenido con campaignId inexistente → 409 (referencias verificadas)", async () => {
  const db = LocalD1Database.fromMigrations();
  const env = envFor(db);
  const session = await sessionFor();

  const orphan = await call(env, "POST", "/api/v1/contents", session, {
    id: "t1", campaignId: "c1", title: "Post", format: "post", status: "Borrador",
    scheduledDate: "2026-11-05", caption: "", createdAt: 1, updatedAt: 1,
  });
  assert.equal(orphan.status, 409);
  // Con campaña existente → 201
  await call(env, "POST", "/api/v1/campaigns", session, CAMPAIGN_C1);
  const ok = await call(env, "POST", "/api/v1/contents", session, {
    id: "t1", campaignId: "c1", title: "Post", format: "post", status: "Borrador",
    scheduledDate: "2026-11-05", caption: "", createdAt: 1, updatedAt: 1,
  });
  assert.equal(ok.status, 201);
});

test("borrado de campaña con hijos exige ?confirm=1 (no-nuke accidental)", async () => {
  const db = LocalD1Database.fromMigrations();
  const env = envFor(db);
  const session = await sessionFor();

  await call(env, "POST", "/api/v1/campaigns", session, CAMPAIGN_C1);
  await call(env, "POST", "/api/v1/contents", session, {
    id: "t1", campaignId: "c1", title: "Post", format: "post", status: "Borrador",
    scheduledDate: "2026-11-05", caption: "", createdAt: 1, updatedAt: 1,
  });

  const denied = await call(env, "DELETE", "/api/v1/campaigns/c1", session);
  assert.equal(denied.status, 409);
  const still = await call(env, "GET", "/api/v1/campaigns/c1", session);
  assert.equal(still.status, 200);

  const allowed = await call(env, "DELETE", "/api/v1/campaigns/c1?confirm=1", session);
  assert.equal(allowed.status, 200);
  const gone = await call(env, "GET", "/api/v1/campaigns/c1", session);
  assert.equal(gone.status, 404);
});

// ── 3) Historial creativo: dedupe + borrado con confirmación ──────────────

test("historial: append idempotente (sin duplicados exactos), clear exige confirm", async () => {
  const db = LocalD1Database.fromMigrations();
  const env = envFor(db);
  const session = await sessionFor();

  const first = await call(env, "POST", "/api/v1/history", session, { format: "post", familyId: "fam-1", timestamp: 11111 });
  assert.equal(first.status, 201);
  const duplicate = await call(env, "POST", "/api/v1/history", session, { format: "post", familyId: "fam-1", timestamp: 11111 });
  assert.equal(duplicate.status, 200); // NO 201: dedupe a nivel motor
  const variant = await call(env, "POST", "/api/v1/history", session, { format: "post", familyId: "fam-1", timestamp: 22222 });
  assert.equal(variant.status, 201);

  const denied = await call(env, "POST", "/api/v1/history/clear", session, {});
  assert.equal(denied.status, 409);
  const cleared = await call(env, "POST", "/api/v1/history/clear", session, { confirm: true });
  assert.equal(cleared.status, 200);
  const list = await call(env, "GET", "/api/v1/history", session);
  const listBody = await list.json() as { entries: unknown[] };
  assert.equal(listBody.entries.length, 0);
});

// ── 4) Importación: dry-run, apply, duplicados, conflictos, sobrescritura ──

test("import dry-run NO escribe y proyecta el plan completo", async () => {
  const db = LocalD1Database.fromMigrations();
  const env = envFor(db);
  const session = await sessionFor();
  const file = await verifiedFixture();

  const dry = await call(env, "POST", "/api/v1/import", session, { file, mode: "dry-run" });
  assert.equal(dry.status, 200);
  const dryBody = await dry.json() as { imported: number; conflicts: number; overwritten: number; identical: number };
  assert.equal(dryBody.imported, 9); // 2 campañas + 3 contenidos + 2 diseños + 2 history (dedupe de 3)
  assert.equal(dryBody.identical, 1); // duplicado intra-archivo del historial
  assert.equal(dryBody.conflicts, 0);
  assert.equal(dryBody.overwritten, 0);

  const counts = (await (await call(env, "GET", "/api/v1/summary", session)).json() as { counts: Record<string, number> }).counts;
  assert.deepEqual(counts, { campaigns: 0, contents: 0, designs: 0, history: 0 }); // nada escrito
});

test("import apply: 9 registros (historial dedupe), re-import idempotente, archivo inválido 400", async () => {
  const db = LocalD1Database.fromMigrations();
  const env = envFor(db);
  const session = await sessionFor();
  const file = await verifiedFixture();

  const apply1 = await call(env, "POST", "/api/v1/import", session, { file, mode: "apply" });
  assert.equal(apply1.status, 200);
  const body1 = await apply1.json() as { imported: number; identical: number; conflicts: number };
  assert.equal(body1.imported, 9);
  assert.equal(body1.identical, 1); // tercer elemento del historial = duplicado exacto
  assert.equal(body1.conflicts, 0);

  const counts = (await (await call(env, "GET", "/api/v1/summary", session)).json() as { counts: Record<string, number> }).counts;
  assert.deepEqual(counts, { campaigns: 2, contents: 3, designs: 2, history: 2 });

  const apply2 = await call(env, "POST", "/api/v1/import", session, { file, mode: "apply" });
  const body2 = await apply2.json() as { imported: number };
  assert.equal(body2.imported, 0); // idempotente

  const bad = await call(env, "POST", "/api/v1/import", session, { file: { format: "otro", version: 1 } });
  assert.equal(bad.status, 400);
});

test("conflictos: sin confirmación NUNCA sobrescribe; con doble confirmación sí", async () => {
  const db = LocalD1Database.fromMigrations();
  const env = envFor(db);
  const session = await sessionFor();
  const file = await verifiedFixture() as { entries: Record<string, { raw: string | null; checksum: string }> };

  await call(env, "POST", "/api/v1/import", session, { file, mode: "apply" });

  // Modifica la campaña c1 (conflicto: id existente con datos distintos).
  const campaigns = JSON.parse(file.entries.lindev_marketing_campaigns.raw as string) as Array<Record<string, unknown>>;
  campaigns[0].name = "Lanzamiento EDITADO";
  const conflicted = {
    ...file,
    entries: {
      ...file.entries,
      lindev_marketing_campaigns: { ...file.entries.lindev_marketing_campaigns, raw: JSON.stringify(campaigns) },
    },
  };
  const completed = await completeBackupChecksums(conflicted.entries as Record<string, { raw: string | null; checksum: string }>);
  const conflictedFile = { ...conflicted, entries: completed };

  const dry = await call(env, "POST", "/api/v1/import", session, { file: conflictedFile, mode: "dry-run" });
  const dryBody = await dry.json() as { conflicts: number };
  assert.equal(dryBody.conflicts, 1);

  // apply CON allowOverwrite pero SIN confirmConflicts → 409 y SIN cambios.
  const denied = await call(env, "POST", "/api/v1/import", session, { file: conflictedFile, mode: "apply", allowOverwrite: true });
  assert.equal(denied.status, 409);
  const afterDenial = await call(env, "GET", "/api/v1/campaigns/c1", session);
  assert.equal((await afterDenial.json() as { record: Record<string, unknown> }).record.name, "Lanzamiento AI");

  // Doble confirmación → sobrescritura real.
  const allowed = await call(env, "POST", "/api/v1/import", session, {
    file: conflictedFile, mode: "apply", allowOverwrite: true, confirmConflicts: true,
  });
  assert.equal(allowed.status, 200);
  const overwrote = await call(env, "GET", "/api/v1/campaigns/c1", session);
  assert.equal((await overwrote.json() as { record: Record<string, unknown> }).record.name, "Lanzamiento EDITADO");
});

// ── 5) Integridad: huérfanos detectados (nunca borrados) ──────────────────

test("integridad: huérfanos reportados y sin tocar datos", async () => {
  const db = LocalD1Database.fromMigrations();
  const env = envFor(db);
  const session = await sessionFor();
  await call(env, "POST", "/api/v1/import", session, { file: await verifiedFixture(), mode: "apply" });

  const integrity = await call(env, "GET", "/api/v1/integrity", session);
  const issues = (await integrity.json() as { issues: { table: string; id: string; detail: string }[] }).issues;
  const orphan = issues.find((issue) => issue.id === "t3");
  assert.ok(orphan, `debe reportar t3 huérfano: ${JSON.stringify(issues)}`);
  assert.match(orphan.detail, /campaign_id sin fila en campaigns/);
  const still = await call(env, "GET", "/api/v1/contents/t3", session);
  assert.equal(still.status, 200); // NO se borra nada automáticamente
});

// ── 6) Transacciones: rollback atómico del batch ──────────────────────────

test("statement inválido a mitad del batch → ROLLBACK completo", async () => {
  const db = LocalD1Database.fromMigrations();
  await db.batch([
    db.prepare("INSERT INTO campaigns (id, owner_id, data) VALUES (?, ?, ?)").bind("ok1", OWNER, "{}"),
    // Falla: el mismo id ya fue insertado arriba dentro de la MISMA transacción.
    db.prepare("INSERT INTO campaigns (id, owner_id, data) VALUES (?, ?, ?)").bind("ok1", OWNER, "{}"),
  ]).then(
    () => { throw new Error("el batch debía fallar"); },
    (err: unknown) => assert.ok(err instanceof Error),
  );
  const remaining = db.prepare("SELECT COUNT(*) AS n FROM campaigns WHERE owner_id = ?").bind(OWNER).first("n");
  assert.equal(Number(remaining), 0); // la fila "ok1" fue deshecha (rollback)
});

// ── 7) Export/compare + restauración byte-exacta ──────────────────────────

test("export→wipe→import→compare byte-exacto y checksums válidos", async () => {
  const db = LocalD1Database.fromMigrations();
  const env = envFor(db);
  const session = await sessionFor();
  const original = await verifiedFixture();

  await call(env, "POST", "/api/v1/import", session, { file: original, mode: "apply" });

  // Export produce un archivo de respaldo VÁLIDO (checksums correctos).
  const exported = (await (await call(env, "GET", "/api/v1/export", session)).json()) as { backup: Record<string, unknown> };
  const verified = await verifyBackupFile(exported.backup);
  assert.ok(verified.valid, JSON.stringify(verified.report));

  // Restauración: wipe → import del export → todo vuelve.
  const wipe = await call(env, "POST", "/api/v1/wipe", session, { confirm: "CONFIRMAR" });
  assert.equal(wipe.status, 200);
  const countsAfterWipe = (await (await call(env, "GET", "/api/v1/summary", session)).json() as { counts: Record<string, number> }).counts;
  assert.deepEqual(countsAfterWipe, { campaigns: 0, contents: 0, designs: 0, history: 0 });

  const restored = await call(env, "POST", "/api/v1/import", session, { file: exported.backup, mode: "apply" });
  const restoredBody = await restored.json() as { imported: number; conflicts: number };
  assert.equal(restoredBody.imported, 9);
  assert.equal(restoredBody.conflicts, 0);

  // compare: respaldo original vs D1 restaurado → idénticos, sin conflictos ni faltantes.
  const comparison = await call(env, "POST", "/api/v1/compare", session, { file: original });
  const compareBody = await comparison.json() as { keys: Array<{ key: string; identical: number; conflicts: unknown[]; missingInDb: string[]; extraInDb: string[] }> };
  for (const key of compareBody.keys) {
    assert.deepEqual(key.conflicts, [], `${key.key} conflictos`);
    assert.deepEqual(key.missingInDb, [], `${key.key} faltantes`);
    assert.deepEqual(key.extraInDb, [], `${key.key} extras`);
  }
  const byKey = new Map(compareBody.keys.map((k) => [k.key, k]));
  assert.equal(byKey.get("lindev_marketing_campaigns")?.identical, 2);
  assert.equal(byKey.get("lindev_marketing_contents")?.identical, 3);
  assert.equal(byKey.get("lindev_creative_designs")?.identical, 2);
  assert.equal(byKey.get("lindev_creative_history")?.identical, 3); // 3 elementos, todos dedupe-identicos
});

test("wipe sin confirmación imposible (protección de dato duro)", async () => {
  const db = LocalD1Database.fromMigrations();
  const env = envFor(db);
  const session = await sessionFor();
  await call(env, "POST", "/api/v1/import", session, { file: await verifiedFixture(), mode: "apply" });

  const denied = await call(env, "POST", "/api/v1/wipe", session, { confirm: "no" });
  assert.equal(denied.status, 409);
  const counts = (await (await call(env, "GET", "/api/v1/summary", session)).json() as { counts: Record<string, number> }).counts;
  assert.equal(counts.campaigns, 2); // intacto
});

test("presencia de relaciones: contenidos vinculan campaña+diseño tras restore", async () => {
  const db = LocalD1Database.fromMigrations();
  const env = envFor(db);
  const session = await sessionFor();
  const original = await verifiedFixture();
  await call(env, "POST", "/api/v1/import", session, { file: original, mode: "apply" });

  const content = await call(env, "GET", "/api/v1/contents/t1", session);
  const body = await content.json() as { record: Record<string, unknown> };
  assert.equal(body.record.campaignId, "c1");
  assert.equal(body.record.designId, "d1");
  assert.equal(body.record.title, "Post"); // datos lossless (passthrough) intactos
  const design = await call(env, "GET", "/api/v1/designs/d1", session);
  const designBody = await design.json() as { record: Record<string, unknown> };
  assert.equal(designBody.record.campaignId, "c1");
  assert.deepEqual((designBody.record.artDirection as Record<string, unknown>).composition, {
    layout: "hero", density: "media", heroElement: "estrella",
  });
});

// ── Regresión: endpoint /api/v1/import devuelve perKey (no keys) ──

test("import dry-run devuelve perKey con 4 entradas y contadores correctos", async () => {
  const db = LocalD1Database.fromMigrations();
  const env = envFor(db);
  const session = await sessionFor();
  const file = await syntheticBackup("reg-perkey");

  const dry = await call(env, "POST", "/api/v1/import", session, { file, mode: "dry-run" });
  assert.equal(dry.status, 200);
  const body = await dry.json() as { ok: boolean; mode: string; perKey: Array<{ key: string; inserted: number; identical: number; conflicts: number; overwritten: number; total: number }>; imported: number };
  assert.equal(body.ok, true);
  assert.equal(body.mode, "dry-run");
  assert.equal(body.perKey.length, 4, "debe haber 4 entradas (una por tabla)");

  const claves = new Map(body.perKey.map((k) => [k.key, k]));
  assert.ok(claves.has("lindev_marketing_campaigns"), "campaigns");
  assert.ok(claves.has("lindev_creative_designs"), "designs");
  assert.ok(claves.has("lindev_marketing_contents"), "contents");
  assert.ok(claves.has("lindev_creative_history"), "history");

  for (const k of body.perKey) {
    assert.equal(k.inserted, 1, k.key + " debe tener 1 inserción prevista");
    assert.equal(k.identical, 0, k.key + " no debe tener idénticos");
    assert.equal(k.conflicts, 0, k.key + " no debe tener conflictos");
    assert.equal(k.overwritten, 0, k.key + " no debe tener sobrescrituras");
    assert.equal(k.total, 1, k.key + " total debe ser 1");
  }

  assert.equal(body.imported, 4, "total importado debe ser 4");

  // dry-run no escribe nada
  const counts = (await (await call(env, "GET", "/api/v1/summary", session)).json() as { counts: Record<string, number> }).counts;
  assert.deepEqual(counts, { campaigns: 0, contents: 0, designs: 0, history: 0 }, "dry-run no debe escribir en D1");
});
