import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import worker from "../src/index";
import { issueSession } from "../src/session";
import * as store from "../src/db/store";
import * as migration from "../src/db/migration";
import { syntheticBackup, syntheticRecords } from "./fixtures/synthetic";

const OWNER = "111111";
const OTHER = "222222";
const SECRET = "synthetic-session-key-only-not-production";
const origin = "https://office.test";
const migrationsDir = path.join(__dirname, "../migrations");

// Misma suite contra SQLite y contra D1 real de workerd, siempre efímeros.
async function database(t: { after: (fn: () => unknown) => void }, beforeUpgrade = false): Promise<D1Database> {
  if (process.env.LINDEV_TEST_D1 === "workerd") {
    const { getPlatformProxy, unstable_splitSqlQuery } = require("wrangler");
    const proxy = await getPlatformProxy({
      configPath: path.join(__dirname, "../wrangler.d1local.jsonc"),
      envFiles: [path.join(__dirname, "fixtures/empty.env")],
      persist: false,
      remoteBindings: false,
    });
    t.after(() => proxy.dispose());
    const db = proxy.env.DB as D1Database;
    for (const name of readdirSync(migrationsDir).filter((p) => p.endsWith(".sql")).sort()) {
      if (beforeUpgrade && name !== "0001_creative_core.sql") continue;
      const statements = unstable_splitSqlQuery(readFileSync(path.join(migrationsDir, name), "utf8"));
      await db.batch(statements.map((sql: string) => db.prepare(sql)));
    }
    return db;
  }
  const { LocalD1Database } = require("./sqlite-local.cjs");
  const db = beforeUpgrade
    ? new LocalD1Database(new (require("node:sqlite").DatabaseSync)(":memory:"))
    : LocalD1Database.fromMigrations();
  if (beforeUpgrade) db.exec(readFileSync(path.join(migrationsDir, "0001_creative_core.sql"), "utf8"));
  t.after(() => db.db.close());
  return db;
}

function context(db: D1Database, ownerId = OWNER) { return { db, ownerId }; }

async function request(db: D1Database, method: string, route: string, options: {
  owner?: string; configuredOwner?: string; anonymous?: boolean; csrf?: boolean; body?: unknown;
} = {}) {
  const headers: Record<string, string> = { origin, "content-type": "application/json" };
  if (!options.anonymous) {
    const session = await issueSession({ secret: SECRET, githubId: options.owner ?? OWNER, login: "synthetic", ttlSeconds: 60 });
    headers.cookie = `${session.cookie.split(";")[0]}; ldev_csrf=${session.csrfValue}`;
    if (options.csrf !== false) headers["x-lindev-csrf"] = session.csrfValue;
  }
  return worker.fetch(new Request(`${origin}${route}`, {
    method, headers, ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  }), {
    DB: db, SESSION_SECRET: SECRET,
    OWNER_GITHUB_ID: options.configuredOwner === undefined ? OWNER : options.configuredOwner,
    ASSETS: { fetch: async () => new Response("synthetic-private-asset") },
  }, { waitUntil() {}, passThroughOnException() {} } as never);
}

test("sesiones: falta owner, owner cambiado, anónimo y CSRF no dan acceso privado", async (t) => {
  const db = await database(t);
  for (const route of ["/", "/private.css", "/api/whoami", "/api/v1/summary"]) {
    for (const configuredOwner of ["", "   "]) {
      assert.equal((await request(db, "GET", route, { configuredOwner })).status, 503);
    }
    assert.equal((await request(db, "GET", route, { owner: OTHER })).status, 403);
  }
  assert.equal((await request(db, "GET", "/", { anonymous: true })).status, 302);
  assert.equal((await request(db, "GET", "/api/whoami", { anonymous: true })).status, 401);
  assert.equal((await request(db, "POST", "/api/v1/campaigns", { csrf: false, body: syntheticRecords().campaign })).status, 403);
  assert.equal((await request(db, "GET", "/")).status, 200);
});

test("metadatos: dos propietarios con la misma clave quedan aislados y el legado se conserva", async (t) => {
  const db = await database(t, true);
  await db.prepare("INSERT INTO lindev_meta (key, value) VALUES (?, ?)").bind("last_import", "legacy").run();
  await store.createCampaign(context(db), syntheticRecords("before-upgrade").campaign);
  const before = await store.ownerStateDigest(context(db));
  await db.prepare(readFileSync(path.join(migrationsDir, "0002_owner_metadata.sql"), "utf8")).run();
  assert.equal(await store.ownerStateDigest(context(db)), before);
  assert.equal(await store.metaGet(context(db), "last_import"), null); // No atribuir legado a un owner supuesto.
  await store.metaSet(context(db), "last_import", "owner-a");
  assert.equal(await store.metaGet(context(db, OTHER), "last_import"), null);
  await store.metaSet(context(db, OTHER), "last_import", "owner-b");
  assert.equal(await store.metaGet(context(db), "last_import"), "owner-a");
  assert.equal(await store.metaGet(context(db, OTHER), "last_import"), "owner-b");
  assert.equal(await db.prepare("SELECT value FROM lindev_meta WHERE key = ?").bind("last_import").first("value"), "legacy");
});

test("misma D1: CRUD/export/import/historial no cruzan propietarios, incluso con IDs iguales", async (t) => {
  const db = await database(t);
  const a = context(db), b = context(db, OTHER);
  const file = await syntheticBackup();
  await migration.applyImport(a, await migration.planImport(a, file), "apply");
  assert.deepEqual((await store.ownerSummary(b)).counts, { campaigns: 0, contents: 0, designs: 0, history: 0 });
  for (const [entity, id] of [["campaigns", "campaign"], ["designs", "design"], ["contents", "content"]]) {
    assert.equal((await request(db, "GET", `/api/v1/${entity}/d1-test-${id}`, { owner: OTHER, configuredOwner: OTHER })).status, 404);
  }
  const exportedB = await migration.exportBackup(b);
  for (const entry of Object.values(exportedB.entries)) assert.equal(entry.raw, null);
  await migration.applyImport(b, await migration.planImport(b, file), "apply");
  const beforeA = await store.ownerStateDigest(a);
  await store.updateCampaign(b, "d1-test-campaign", { ...syntheticRecords().campaign, name: "solo B" });
  await store.clearHistory(b, true);
  assert.equal(await store.ownerStateDigest(a), beforeA);
  await migration.wipeOwnerData(b, "CONFIRMAR");
  assert.equal(await store.ownerStateDigest(a), beforeA);
  assert.deepEqual((await store.ownerSummary(b)).counts, { campaigns: 0, contents: 0, designs: 0, history: 0 });
});

test("actualizar diseño rechaza campañas ausentes o ajenas sin cambiar el original", async (t) => {
  const db = await database(t);
  const a = context(db), b = context(db, OTHER);
  const { campaign, design } = syntheticRecords();
  await store.createCampaign(a, campaign);
  await store.createDesign(a, design);
  await store.createCampaign(b, { ...campaign, id: "other-only" });
  for (const campaignId of ["missing", "other-only"]) {
    const res = await request(db, "PUT", `/api/v1/designs/${design.id}`, { body: { ...design, campaignId } });
    assert.equal(res.status, 409);
    assert.deepEqual((await store.getDesign(a, design.id)).record, design);
  }
  await store.createCampaign(a, { ...campaign, id: "new-own" });
  await store.updateDesign(a, design.id, { ...design, campaignId: "new-own" });
  assert.deepEqual(await store.integrityReport(a), []);
});

test("import: fallo de metadatos revierte TODAS las tablas y conserva registros previos", async (t) => {
  const db = await database(t);
  const a = context(db);
  await store.createCampaign(a, syntheticRecords("existing").campaign);
  await store.metaSet(a, "last_import", "previous");
  const before = await store.ownerStateDigest(a);
  await db.prepare("CREATE TRIGGER reject_meta BEFORE INSERT ON lindev_owner_meta BEGIN SELECT RAISE(ABORT, 'synthetic metadata failure'); END").run();
  const file = await syntheticBackup();
  const res = await request(db, "POST", "/api/v1/import", { body: { file, mode: "apply" } });
  assert.equal(res.status, 500);
  assert.equal(await store.ownerStateDigest(a), before);
  assert.equal(await store.metaGet(a, "last_import"), "previous");
});

test("import: conflicto aparecido después del plan revierte inserciones parciales", async (t) => {
  const db = await database(t);
  const a = context(db);
  const file = await syntheticBackup();
  const plan = await migration.planImport(a, file);
  const { design } = syntheticRecords();
  await store.createDesign(a, { ...design, campaignId: undefined });
  const before = await store.ownerStateDigest(a);
  await assert.rejects(() => migration.applyImport(a, plan, "apply"));
  assert.equal(await store.ownerStateDigest(a), before);
  assert.equal(await store.metaGet(a, "last_import"), null);
});

test("wipe local: fallo de metadatos revierte el borrado completo", async (t) => {
  const db = await database(t);
  const a = context(db);
  const file = await syntheticBackup();
  await migration.applyImport(a, await migration.planImport(a, file), "apply");
  const before = await store.ownerStateDigest(a);
  await db.prepare("CREATE TRIGGER reject_wipe_meta BEFORE INSERT ON lindev_owner_meta WHEN NEW.key = 'wipe_at' BEGIN SELECT RAISE(ABORT, 'synthetic wipe failure'); END").run();
  await assert.rejects(() => migration.wipeOwnerData(a, "CONFIRMAR"));
  assert.equal(await store.ownerStateDigest(a), before);
  assert.equal(await store.metaGet(a, "wipe_at"), null);
});

test("digest con historial es estable tras restauración, dry-run no escribe e integridad queda limpia", async (t) => {
  const db = await database(t);
  const a = context(db);
  const file = await syntheticBackup();
  const plan = await migration.planImport(a, file);
  await migration.applyImport(a, plan, "dry-run");
  assert.equal(await store.metaGet(a, "last_import"), null);
  assert.equal((await store.ownerSummary(a)).counts.campaigns, 0);
  await migration.applyImport(a, plan, "apply");
  const before = await store.ownerStateDigest(a);
  assert.deepEqual(await store.integrityReport(a), []);
  const exported = await migration.exportBackup(a);
  await migration.wipeOwnerData(a, "CONFIRMAR");
  await migration.applyImport(a, await migration.planImport(a, exported), "apply");
  assert.equal(await store.ownerStateDigest(a), before);
  assert.deepEqual((await store.getDesign(a, "d1-test-design")).record, syntheticRecords().design);
  assert.equal((await migration.applyImport(a, await migration.planImport(a, exported), "apply")).imported, 0);
});
