/**
 * Fase 1/2: guard rails del orígen. El cron autónomo jamás toca trabajos
 * manuales o de test (históricos incluidos), seca sin POST en dry_run,
 * concilia publicaciones con GET (permalink/publishedAt) y el ingest de la
 * Action de render es idempotente por fecha. Solo se mockea el transporte HTTP.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { runAutoPublish, setRuntimeMode } from "../src/autopublish/runner";
import * as store from "../src/db/autopublish-store";
import { fixture, mockGraph, NOW, jpeg } from "./autopublish-helpers";
import * as editorial from "../src/autopublish/editorial";
import { handleAutopublishIngest } from "../src/autopublish/routes";
import * as marketing from "../src/db/store";
import { LocalD1Database } from "./sqlite-local.cjs";

const INGEST_SECRET = "synthetic-ingest-secret";
const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const dailyPostSchedule = (st: import("../src/db/types").OwnerStore) =>
  marketing.metaSet(st, "autopublish_weekly_schedule", JSON.stringify(Object.fromEntries(DAYS.map(d => [d, ["post"]]))));

test("el cron en modo active no toca trabajos históricos manual/test pendientes", async () => {
  const f = await fixture(); const mock = mockGraph();
  const { st, env } = f;
  try {
    await store.deleteAutoPublishJob(st, "job");
    await marketing.metaSet(st, "autopublish_weekly_schedule", JSON.stringify({})); // plan sin formatos: cero borradores
    const shared = { platform: "facebook" as const, contentType: "post" as const, connectionId: "facebook_page",
      caption: "Caption histórica pendiente", mediaIds: [], scheduledAt: new Date(NOW).toISOString(),
      status: "pending" as const, retryCount: 1, maxRetries: 3, createdAt: NOW, updatedAt: NOW };
    await store.createAutoPublishJob(st, { ...shared, id: "job_manual_hist", dedupeKey: "hist-manual", origin: "manual" });
    await store.createAutoPublishJob(st, { ...shared, id: "job_test_hist", dedupeKey: "hist-test", origin: "test" });
    const report = await runAutoPublish(env, NOW);
    assert.equal(report.gate, "active");
    assert.equal(report.processed, 0);
    assert.equal(mock.calls.length, 0);
    assert.equal((await store.getAutoPublishJob(st, "job_manual_hist"))?.record.status, "pending");
    assert.equal((await store.getAutoPublishJob(st, "job_test_hist"))?.record.status, "pending");
  } finally { mock.restore(); }
});

test("dry_run valida la cadena completa (claim, media, conexión) y marca 'skipped' sin POST a Meta", async () => {
  const { env, st } = await fixture(); const mock = mockGraph();
  try {
    await setRuntimeMode(st, "dry_run", NOW);
    const report = await runAutoPublish(env, NOW);
    assert.equal(report.gate, "dry_run");
    assert.equal(report.processed, 1);
    assert.equal(mock.calls.length, 0);
    const job = (await store.getAutoPublishJob(st, "job"))!.record;
    assert.equal(job.status, "skipped");
    assert.ok(job.errorMessage?.includes("dry_run"));
    assert.ok(!job.metaPostId);
  } finally { mock.restore(); }
});

test("la conciliación usa GET de Graph para permalink/publishedAt y nunca repite el POST", async () => {
  const { env, st } = await fixture(); const mock = mockGraph();
  try {
    // Estado histórico real: 31 oct publicado con metaPostId pero sin confirmación visible.
    await store.deleteAutoPublishJob(st, "job");
    await store.createAutoPublishJob(st, { id: "job_oct31", platform: "facebook", contentType: "post", connectionId: "facebook_page",
      caption: "La IA necesita dirección.", scheduledAt: new Date(NOW - 86400000).toISOString(), status: "published",
      metaPostId: "18197058385393558", retryCount: 0, maxRetries: 3, dedupeKey: "oct31", origin: "autonomous", createdAt: NOW, updatedAt: NOW });
    const report = await runAutoPublish(env, NOW);
    assert.equal(report.reconciled, 1);
    const job = (await store.getAutoPublishJob(st, "job_oct31"))!.record;
    assert.equal(job.permalink, "https://facebook.com/office/posts/published-id");
    assert.ok(job.publishedAt);
    // Sólo GET (body null): jamás un POST de publicación repetido.
    assert.ok(mock.calls.every(c => c.body === null), `unexpected POSTs: ${JSON.stringify(mock.calls)}`);
  } finally { mock.restore(); }
});

test("ingest HMAC idempotente por fecha: reenvío del pipeline no duplica el trabajo", async () => {
  const f = await fixture(LocalD1Database.fromMigrations(), "instagram");
  const { st, env } = f;
  const ingestEnv = { ...env, AUTOPUBLISH_INGEST_SECRET: INGEST_SECRET };
  const mock = mockGraph();
  try {
    await store.deleteAutoPublishJob(st, "job");
    await dailyPostSchedule(st);
    // Sin secreto y con secreto incorrecto: rechazo.
    const url = "https://office.test/api/autopublish-ingest";
    assert.equal((await handleAutopublishIngest(new Request(url, { method: "GET" }), ingestEnv)).status, 401);
    assert.equal((await handleAutopublishIngest(new Request(url, { headers: { "x-lindev-ingest": "wrong" }, method: "GET" }), ingestEnv)).status, 401);
    const listing = await (await handleAutopublishIngest(new Request(url, { headers: { "x-lindev-ingest": INGEST_SECRET }, method: "GET" }), ingestEnv)).json() as { pending: { date: string; format: string }[] };
    assert.ok(listing.pending.length > 0, "plan editorial debe generar borradores pendientes");
    const target = listing.pending.find(p => p.format === "post");
    assert.ok(target);
    const post = (base64: string) => handleAutopublishIngest(new Request(url, {
      method: "POST", headers: { "x-lindev-ingest": INGEST_SECRET, "content-type": "application/json" },
      body: JSON.stringify({ date: target!.date, imagesBase64: [base64] }),
    }), ingestEnv);
    const first = await (await post(jpeg.toString("base64"))).json() as { jobId: string; alreadyScheduled?: boolean };
    assert.ok(first.jobId); assert.ok(!first.alreadyScheduled);
    // Reenvío idéntico del pipeline: mismo jobId, nada duplicado.
    const second = await (await post(jpeg.toString("base64"))).json() as { jobId: string; alreadyScheduled?: boolean };
    assert.equal(second.jobId, first.jobId);
    assert.equal(second.alreadyScheduled, true);
    const all = await store.listAutoPublishJobs(st);
    assert.equal(all.filter(j => j.originRef === target!.date).length, 1);
    const job = all.find(j => j.originRef === target!.date)!;
    assert.equal(job.origin, "autonomous");
    assert.equal(job.platform, "instagram");
    assert.equal(job.connectionId, "instagram_page");
    assert.equal(job.contentType, "post");
    assert.equal(job.status, "pending");
    // El propio motor ya lo aprueba: content+design "Aprobado" al momento del ingest.
    const content = (await marketing.getContent(st, job.contentId!)).record;
    assert.equal(content.status, "Aprobado");
    assert.ok(!job.caption?.includes("#"), "sin hashtags");
  } finally { mock.restore(); }
});

test("el plan editorial de dos semanas no repite títulos ni caption, y es idempotente por fecha", async () => {
  const { st } = await fixture(LocalD1Database.fromMigrations(), "instagram");
  try {
    await dailyPostSchedule(st);
    const config = { carouselEnabled: false, lookAheadDays: 2 };
    for (let i = 0; i < 16; i++) await editorial.ensureAutonomousPlan(st, Date.now() + i * 86400_000, config);
    // Idempotente: re-plan del mismo día no crea duplicados.
    const before = await st.db.prepare("SELECT COUNT(*) AS n FROM contents WHERE owner_id = ? AND id LIKE 'auto_%'").bind(st.ownerId).first<{ n: number }>();
    await editorial.ensureAutonomousPlan(st, Date.now() + 15 * 86400_000, config);
    const after = await st.db.prepare("SELECT COUNT(*) AS n FROM contents WHERE owner_id = ? AND id LIKE 'auto_%'").bind(st.ownerId).first<{ n: number }>();
    assert.equal(after?.n, before?.n);
    const rows = (await st.db.prepare("SELECT data FROM contents WHERE owner_id = ? AND id LIKE 'auto_%'").bind(st.ownerId).all<{ data: string }>())
      .results.map(r => JSON.parse(r.data) as { title: string; caption: string });
    assert.ok(rows.length >= 14, `plan insuficiente: ${rows.length}`);
    assert.equal(new Set(rows.map(r => r.title)).size, rows.length, "títulos repetidos");
    assert.equal(new Set(rows.map(r => r.caption)).size, rows.length, "caption repetidas");
    for (const row of rows) {
      assert.ok(!row.caption.includes("#"), `caption con hashtag: ${row.title}`);
      assert.ok(row.caption.length <= 2200);
    }
  } finally { /* estado aislado por test */ }
});

test("kill-switch AUTOPUBLISH_ENABLED=false desactiva todo aunque el modo sea active", async () => {
  const { env, st } = await fixture(); const mock = mockGraph();
  try {
    const report = await runAutoPublish({ ...env, AUTOPUBLISH_ENABLED: "false" }, NOW);
    assert.equal(report.enabled, false);
    assert.equal(mock.calls.length, 0);
    assert.equal((await store.getAutoPublishJob(st, "job"))?.record.status, "pending");
  } finally { mock.restore(); }
});
