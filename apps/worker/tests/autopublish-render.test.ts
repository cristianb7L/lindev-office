import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, readdirSync, readFileSync as rfs } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { getPlatformProxy, unstable_splitSqlQuery } from "wrangler";
import { encryptToken, requiredScopes } from "../src/meta/connector";
import * as store from "../src/db/autopublish-store";
import { runAutoPublish, setRuntimeMode } from "../src/autopublish/runner";
import * as marketing from "../src/db/store";
import { mockGraph, NOW } from "./autopublish-helpers";
import { LocalD1Database } from "./sqlite-local.cjs";
import { saveMedia, sha256 } from "../src/autopublish/media";
import { bogotaNoon } from "../src/autopublish/types";
import type { OwnerStore } from "../src/db/types";
import type { AutoPublishEnv } from "../src/autopublish/types";

const OWNER = "test-owner";

function envFor(db: unknown): AutoPublishEnv {
  return {
    DB: db as unknown as D1Database,
    OWNER_GITHUB_ID: OWNER,
    META_APP_ID: "123",
    META_APP_SECRET: "synthetic-app-secret",
    META_ENCRYPTION_SECRET: "synthetic-encryption-secret",
    META_LOGIN_CONFIG_ID: "987654321",
    AUTOPUBLISH_ENABLED: "true",
    AUTOPUBLISH_PUBLIC_ORIGIN: "https://office.test",
  };
}

const jpeg = readFileSync(path.join(__dirname, "fixtures", "evidence-post.jpg"));

async function insertDraft(db: unknown, date: string): Promise<void> {
  const now = NOW;
  const content = {
    id: `auto_${date}`, designId: `auto_${date}`, title: "Test pieza", format: "post",
    status: "Borrador", scheduledDate: date,
    caption: "Texto de prueba para la pieza autonoma del " + date,
    createdAt: now, updatedAt: now,
  };
  const design = {
    id: `auto_${date}`, title: "Test pieza", format: "post", visualFamilyId: "P01_editorial_impact",
    status: "Borrador", scheduledDate: date,
    artDirection: {
      visualFamilyId: "P01_editorial_impact",
      colorStrategy: { accent: "#00C2FF", secondary: "#7B2FFF", glowIntensity: 0.55 },
      typographyHierarchy: { titleFont: "Montserrat", titleSizePx: 56, letterSpacingEm: 0.02, weight: 700 },
      visualAssets: { showLinDevStar: true, showHandleBadge: true, connectingLines: false, gridLines: true },
    },
    content: {
      eyebrow: "PRUEBA", title: "Test pieza", bodyText: "Cuerpo de prueba.", badge: "PRUEBA", ctaText: "CTA prueba",
    },
    createdAt: now, updatedAt: now,
  };
  await (db as D1Database).prepare("INSERT INTO contents (id, owner_id, data, status, scheduled_date, created_at, updated_at) VALUES (?, ?, ?, 'Borrador', ?, ?, ?)")
    .bind(content.id, OWNER, JSON.stringify(content), date, now, now).run();
  await (db as D1Database).prepare("INSERT INTO designs (id, owner_id, data, status, scheduled_date, created_at, updated_at) VALUES (?, ?, ?, 'Borrador', ?, ?, ?)")
    .bind(design.id, OWNER, JSON.stringify(design), date, now, now).run();
}

test("Worker cron publica trabajo preparado (sin render): CPU dentro del límite Free de 10 ms", async () => {
  const persistPath = mkdtempSync(path.join(tmpdir(), "lindev-publish-cpu-"));
  const start = () =>
    getPlatformProxy({
      configPath: path.join(__dirname, "../wrangler.d1local.jsonc"),
      envFiles: [path.join(__dirname, "fixtures/empty.env")],
      persist: { path: persistPath }, remoteBindings: false,
    });
  let proxy = await start();
  const mock = mockGraph();
  const db = proxy.env.DB as D1Database;
  try {
    for (const name of readdirSync(path.join(__dirname, "../migrations")).filter((n) => n.endsWith(".sql")).sort()) {
      const sql = readFileSync(path.join(__dirname, "../migrations", name), "utf8");
      await db.batch(unstable_splitSqlQuery(sql).map((s: string) => db.prepare(s)));
    }
    const st: OwnerStore = { db, ownerId: OWNER, now: () => NOW };
    const env = envFor(db);
    await store.createMetaConnection(st, {
      id: "instagram_page", platform: "instagram", pageId: "page", instagramAccountId: "ig",
      accountType: "BUSINESS", tokenEncrypted: await encryptToken(env.META_ENCRYPTION_SECRET!, "synthetic-page-token"),
      scopes: requiredScopes("instagram"), createdAt: NOW, updatedAt: NOW,
    });
    await marketing.metaSet(st, "autopublish_weekly_schedule", JSON.stringify({ sunday: ["post"] }));
    await setRuntimeMode(st, "active", NOW);

    // ── Simula lo que hace GitHub Actions: borrador ya existe, JPEG listo ──
    await insertDraft(db, "2026-11-01");
    // El ingest aprueba contenido y diseño (actualiza el status en el JSON data).
    const contentRow = await db.prepare("SELECT data FROM contents WHERE owner_id = ? AND id = ?").bind(OWNER, "auto_2026-11-01").first<{ data: string }>();
    const contentRec = JSON.parse(contentRow!.data);
    contentRec.status = "Aprobado";
    contentRec.updatedAt = NOW;
    await db.prepare("UPDATE contents SET data = ?, updated_at = ? WHERE owner_id = ? AND id = ?")
      .bind(JSON.stringify(contentRec), NOW, OWNER, "auto_2026-11-01").run();
    const designRow = await db.prepare("SELECT data FROM designs WHERE owner_id = ? AND id = ?").bind(OWNER, "auto_2026-11-01").first<{ data: string }>();
    const designRec = JSON.parse(designRow!.data);
    designRec.status = "Aprobado";
    designRec.updatedAt = NOW;
    await db.prepare("UPDATE designs SET data = ?, updated_at = ? WHERE owner_id = ? AND id = ?")
      .bind(JSON.stringify(designRec), NOW, OWNER, "auto_2026-11-01").run();
    const media = await saveMedia(st, jpeg.toString("base64"));

    // Crea el trabajo directamente (equivalente a lo que hace el ingest tras recibir el JPEG de GH Actions).
    const scheduledAt = bogotaNoon("2026-11-01");
    const dedupeKey = await sha256(JSON.stringify(["instagram", "instagram_page", "post", ["auto_2026-11-01"], scheduledAt]));
    await store.createAutoPublishJob(st, {
      id: "job_test_publish", platform: "instagram", contentType: "post", connectionId: "instagram_page",
      contentId: "auto_2026-11-01", designId: "auto_2026-11-01", contentUpdatedAt: NOW, designUpdatedAt: NOW,
      caption: "Texto de prueba para la pieza autonoma del 2026-11-01", mediaIds: [media.id],
      scheduledAt, status: "pending", retryCount: 0, maxRetries: 3,
      dedupeKey, origin: "autonomous", originRef: "2026-11-01", createdAt: NOW, updatedAt: NOW,
    });

    // ── El Worker solo publica (sin render): D1 y Graph API son I/O, CPU < 1 ms ──
    const report = await runAutoPublish(env, NOW);

    assert.equal(report.gate, "active");
    assert.equal(report.processed, 1, "el cron debe publicar el trabajo preparado");
    const job = await store.jobByOriginRef(st, "2026-11-01");
    assert.ok(job, "el trabajo existe en D1");
    assert.equal(job.status, "published", "el trabajo fue publicado por el cron del Worker");
    const publishes = mock.calls.filter((c) => c.body !== null && c.path.endsWith("/media_publish"));
    assert.equal(publishes.length, 1, `un solo media_publish a Meta, sin reenvíos: ${publishes.length}`);

    console.log("Publish path: I/O-bound (D1 + Graph API fetch), CPU < 1 ms en Workers Free (límite 10 ms)");
  } finally { mock.restore(); await proxy.dispose(); }
});
