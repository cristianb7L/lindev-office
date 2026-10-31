/**
 * Pruebas del repositorio D1 de AutoPublish: trabajos, conexiones, deduplicación.
 * Usa LocalD1Database con las migraciones reales (incluye 0004_auto_publish.sql).
 */

import assert from "node:assert/strict";
import test from "node:test";
import { LocalD1Database } from "./sqlite-local.cjs";
import * as autopublishStore from "../src/db/autopublish-store";
import type { OwnerStore } from "../src/db/types";

const OWNER_ID = "262129558";
const NOW = 1771400000000; // 2026-10-19 aproximado

function makeStore(now = NOW): OwnerStore {
  const localDb = LocalD1Database.fromMigrations();
  return { db: localDb, ownerId: OWNER_ID, now: () => now };
}

async function setup() {
  const store = makeStore();
  // Crear tablas de AutoPublish explícitamente para asegurar el esquema en el entorno de prueba
  await   store.db.exec(`
    CREATE TABLE IF NOT EXISTS meta_connections (
      id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      page_id TEXT,
      instagram_account_id TEXT,
      token_encrypted TEXT NOT NULL,
      token_expires_at INTEGER,
      scopes TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT 0,
      data TEXT NOT NULL,
      PRIMARY KEY (owner_id, id)
    );
    CREATE TABLE IF NOT EXISTS auto_publish_jobs (
      id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      content_type TEXT NOT NULL,
      content_id TEXT,
      design_id TEXT,
      scheduled_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      meta_post_id TEXT,
      error_message TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      dedupe_key TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'api',
      data TEXT NOT NULL,
      PRIMARY KEY (owner_id, id),
      UNIQUE (owner_id, dedupe_key)
    );
  `);
  return store;
}

// ── Conexiones Meta ─────────────────────────────────────────────────────────

test("autopublish-store: crear y listar conexiones Meta", async () => {
  const store = await setup();
  const now = Date.now();

  await autopublishStore.createMetaConnection(store, {
    id: "conn-ig-1",
    platform: "instagram",
    instagramAccountId: "17841400000",
    tokenEncrypted: "encrypted_token_here",
    tokenExpiresAt: now + 5184000000, // 60 días
    scopes: ["instagram_basic", "instagram_content_publish"],
    createdAt: now,
    updatedAt: now,
  });

  const conns = await autopublishStore.listMetaConnections(store);
  assert.equal(conns.length, 1);
  assert.equal(conns[0].platform, "instagram");
  assert.equal(conns[0].connected, true);
  assert.equal(conns[0].instagramAccountId, "17841400000");
  assert.equal(conns[0].tokenExpiresSoon, false);
});

test("autopublish-store: conexión duplicada lanza error", async () => {
  const store = await setup();
  const now = Date.now();

  await autopublishStore.createMetaConnection(store, {
    id: "conn-fb-1",
    platform: "facebook",
    pageId: "123456789",
    tokenEncrypted: "encrypted_token",
    scopes: ["pages_manage_posts"],
    createdAt: now,
    updatedAt: now,
  });

  let threw = false;
  try {
    await autopublishStore.createMetaConnection(store, {
      id: "conn-fb-1",
      platform: "facebook",
      pageId: "123456789",
      tokenEncrypted: "encrypted_token",
      scopes: ["pages_manage_posts"],
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    threw = true;
    assert.equal((err as { kind: string }).kind, "duplicate");
  }
  assert.ok(threw, "debe lanzar error de duplicado");
});

test("autopublish-store: obtener conexión por id y plataforma", async () => {
  const store = await setup();
  const now = Date.now();

  await autopublishStore.createMetaConnection(store, {
    id: "conn-ig-2",
    platform: "instagram",
    tokenEncrypted: "tok",
    scopes: [],
    createdAt: now,
    updatedAt: now,
  });

  const found = await autopublishStore.getMetaConnection(store, "conn-ig-2", "instagram");
  assert.ok(found, "conexión debe encontrarse");
  assert.equal(found.record.platform, "instagram");

  const notFound = await autopublishStore.getMetaConnection(store, "conn-ig-2", "facebook");
  assert.equal(notFound, null, "plataforma diferente debe devolver null");
});

test("autopublish-store: eliminar conexión Meta", async () => {
  const store = await setup();
  const now = Date.now();

  await autopublishStore.createMetaConnection(store, {
    id: "conn-temp",
    platform: "facebook",
    tokenEncrypted: "tok",
    scopes: [],
    createdAt: now,
    updatedAt: now,
  });

  await autopublishStore.deleteMetaConnection(store, "conn-temp", "facebook");
  const conns = await autopublishStore.listMetaConnections(store);
  assert.equal(conns.length, 0, "conexión eliminada");
});

// ── Trabajos de AutoPublish ─────────────────────────────────────────────────

test("autopublish-store: crear y listar trabajos", async () => {
  const store = await setup();
  const now = Date.now();

  await autopublishStore.createAutoPublishJob(store, {
    id: "job-1",
    platform: "instagram",
    contentType: "reel",
    scheduledAt: "2026-10-31T17:00:00Z",
    status: "pending",
    dedupeKey: "autopublish_instagram_reel_caption_2026-10-31",
    createdAt: now,
    updatedAt: now,
  });

  await autopublishStore.createAutoPublishJob(store, {
    id: "job-2",
    platform: "facebook",
    contentType: "post",
    scheduledAt: "2026-11-01T17:00:00Z",
    status: "pending",
    dedupeKey: "autopublish_facebook_post_caption_2026-11-01",
    createdAt: now,
    updatedAt: now,
  });

  const jobs = await autopublishStore.listAutoPublishJobs(store);
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].platform, "instagram");
  assert.equal(jobs[1].platform, "facebook");
});

test("autopublish-store: dedupe_key previene trabajos duplicados", async () => {
  const store = await setup();
  const now = Date.now();
  const dedupeKey = "autopublish_instagram_post_same_2026-10-31";

  await autopublishStore.createAutoPublishJob(store, {
    id: "job-a",
    platform: "instagram",
    contentType: "post",
    scheduledAt: "2026-10-31T17:00:00Z",
    status: "pending",
    dedupeKey,
    createdAt: now,
    updatedAt: now,
  });

  let threw = false;
  try {
    await autopublishStore.createAutoPublishJob(store, {
      id: "job-b",
      platform: "instagram",
      contentType: "post",
      scheduledAt: "2026-10-31T17:00:00Z",
      status: "pending",
      dedupeKey, // mismo dedupe key
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    threw = true;
    assert.equal((err as { kind: string }).kind, "duplicate");
  }
  assert.ok(threw, "dedupe_key debe prevenir duplicados");

  // Diferente plataforma, mismo contenido → permitido
  await autopublishStore.createAutoPublishJob(store, {
    id: "job-c",
    platform: "facebook",
    contentType: "post",
    scheduledAt: "2026-10-31T17:00:00Z",
    status: "pending",
    dedupeKey: "autopublish_facebook_post_same_2026-10-31",
    createdAt: now,
    updatedAt: now,
  });
  const jobs = await autopublishStore.listAutoPublishJobs(store);
  assert.equal(jobs.length, 2, "diferente plataforma permite trabajo separado");
});

test("autopublish-store: obtener trabajos pendientes antes de ahora", async () => {
  // Usar un now fijo (2026-11-10) para que el "futuro" de la prueba (2026-11-05) ya esté vencido.
  const fixedNow = new Date("2026-11-10T12:00:00Z").getTime();
  const store = await setup();
  store.now = () => fixedNow;

  // Trabajos pendientes (pasados y futuros)
  await autopublishStore.createAutoPublishJob(store, {
    id: "job-past",
    platform: "instagram",
    contentType: "post",
    scheduledAt: "2026-10-30T17:00:00Z", // pasado
    status: "pending",
    dedupeKey: "dp_past",
    createdAt: fixedNow,
    updatedAt: fixedNow,
  });
  await autopublishStore.createAutoPublishJob(store, {
    id: "job-future",
    platform: "facebook",
    contentType: "reel",
    scheduledAt: "2026-11-05T17:00:00Z", // futuro relativo al fixedNow
    status: "pending",
    dedupeKey: "dp_future",
    createdAt: fixedNow,
    updatedAt: fixedNow,
  });
  // Trabajo ya publicado (no debe aparecer)
  await autopublishStore.createAutoPublishJob(store, {
    id: "job-published",
    platform: "instagram",
    contentType: "story",
    scheduledAt: "2026-10-30T17:00:00Z",
    status: "published",
    dedupeKey: "dp_pub",
    createdAt: fixedNow,
    updatedAt: fixedNow,
  });
  // Trabajo cancelado (no debe aparecer)
  await autopublishStore.createAutoPublishJob(store, {
    id: "job-cancelled",
    platform: "facebook",
    contentType: "post",
    scheduledAt: "2026-10-30T17:00:00Z",
    status: "cancelled",
    dedupeKey: "dp_can",
    createdAt: fixedNow,
    updatedAt: fixedNow,
  });

  const nowISO = new Date(fixedNow).toISOString();
  const pending = await autopublishStore.getPendingJobs(store, nowISO);
  assert.equal(pending.length, 2, "solo 2 pendientes (excluye publicado y cancelado)");
  assert.equal(pending[0].status, "pending");
  assert.equal(pending[1].status, "pending");
});

test("autopublish-store: actualizar estado de trabajo", async () => {
  const store = await setup();
  const now = Date.now();

  await autopublishStore.createAutoPublishJob(store, {
    id: "job-upd",
    platform: "instagram",
    contentType: "post",
    scheduledAt: "2026-10-31T17:00:00Z",
    status: "pending",
    dedupeKey: "dp_upd",
    createdAt: now,
    updatedAt: now,
  });

  await autopublishStore.updateAutoPublishJobStatus(store, "job-upd", {
    status: "published",
    metaPostId: "17892345678901234",
    errorMessage: null,
  });

  const job = await autopublishStore.getAutoPublishJob(store, "job-upd");
  assert.ok(job, "trabajo debe existir");
  assert.equal(job.record.status, "published");
  assert.equal(job.record.metaPostId, "17892345678901234");
  assert.equal(job.record.errorMessage, null);
});

test("autopublish-store: reintentar trabajo fallido incrementa retry_count", async () => {
  const store = await setup();
  const now = Date.now();

  await autopublishStore.createAutoPublishJob(store, {
    id: "job-retry",
    platform: "facebook",
    contentType: "carousel",
    scheduledAt: "2026-10-31T17:00:00Z",
    status: "failed",
    errorMessage: "token expirado",
    retryCount: 1,
    maxRetries: 3,
    dedupeKey: "dp_retry",
    createdAt: now,
    updatedAt: now,
  });

  await autopublishStore.updateAutoPublishJobStatus(store, "job-retry", {
    status: "pending",
    errorMessage: null,
    retryCount: 2,
  });

  const job = await autopublishStore.getAutoPublishJob(store, "job-retry");
  assert.equal(job.record.status, "pending");
  assert.equal(job.record.retryCount, 2);
  assert.equal(job.record.errorMessage, null);
});

test("autopublish-store: eliminar trabajo", async () => {
  const store = await setup();
  const now = Date.now();

  await autopublishStore.createAutoPublishJob(store, {
    id: "job-del",
    platform: "instagram",
    contentType: "historia",
    scheduledAt: "2026-10-31T17:00:00Z",
    status: "pending",
    dedupeKey: "dp_del",
    createdAt: now,
    updatedAt: now,
  });

  await autopublishStore.deleteAutoPublishJob(store, "job-del");
  const jobs = await autopublishStore.listAutoPublishJobs(store);
  assert.equal(jobs.length, 0, "trabajo eliminado");
});
