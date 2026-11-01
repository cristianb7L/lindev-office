/** Tests exercise the production runner + connector, with only HTTP transport mocked. */
import assert from "node:assert/strict";
import test from "node:test";
import { runAutoPublish, setRuntimeMode } from "../src/autopublish/runner";
import * as store from "../src/db/autopublish-store";
import { fixture, mockGraph, NOW } from "./autopublish-helpers";
import { bogotaDate, bogotaNoon } from "../src/autopublish/types";
import worker from "../src/index";

test("Bogotá noon and midnight across year boundaries are independent of Mac timezone", () => {
  assert.equal(bogotaNoon("2027-01-01"), "2027-01-01T17:00:00.000Z");
  assert.equal(bogotaDate(Date.parse("2027-01-01T04:59:00Z")), "2026-12-31");
  assert.throws(() => bogotaNoon("2026-02-30"));
});
test("disabled cron/manual gate makes zero network calls", async () => {
  const { env, st } = await fixture(); const mock = mockGraph();
  try {
    await setRuntimeMode(st, "paused", NOW);
    assert.equal((await runAutoPublish({ ...env, AUTOPUBLISH_ENABLED: undefined }, NOW)).processed, 0);
    assert.equal(mock.calls.length, 0); assert.equal((await store.getAutoPublishJob(st, "job"))?.record.status, "pending");
  } finally { mock.restore(); }
});
test("actual scheduled handler publishes only at/after 12 Bogotá and concurrent runs publish once", async () => {
  const { env, st } = await fixture(); const mock = mockGraph();
  try {
    await runAutoPublish(env, NOW - 1); assert.equal(mock.calls.length, 0);
    const tasks: Promise<unknown>[] = [];
    await worker.scheduled({ scheduledTime: NOW } as ScheduledController, env, { waitUntil: (p: Promise<unknown>) => tasks.push(p) } as ExecutionContext);
    await Promise.all([...tasks, runAutoPublish(env, NOW)]);
    const job = (await store.getAutoPublishJob(st, "job"))!.record;
    assert.equal(job.status, "published"); assert.equal(job.metaPostId, "published-id");
    assert.equal(mock.calls.filter(c => c.path === "page/feed").length, 1);
    assert.equal(mock.calls[0].body.published, false);
    assert.deepEqual(mock.calls[1].body.attached_media, [{ media_fbid: "photo-1" }]);
    assert.equal(mock.calls[1].body.message, "Texto completo de prueba");
    assert.ok((await store.jobEvents(st, "job")).length >= 3);
    // El probe de confirmación Graph (GET) forma parte de la publicación; el
    // segundo cron concilia 0 (permalink ya registrado) y no repite POST.
    await runAutoPublish(env, NOW + 600000); assert.equal(mock.calls.length, 3);
  } finally { mock.restore(); }
});
test("transient rejection backs off and preserves unpublished photo ID", async () => {
  const { env, st } = await fixture(); let attempts = 0;
  const mock = mockGraph((path) => path.endsWith("/feed") && attempts++ === 0 ? Response.json({ error: { code: 4, is_transient: true, message: "synthetic-page-token MUST NOT LEAK" } }, { status: 429 }) : undefined);
  try {
    await runAutoPublish(env, NOW);
    const retry = (await store.getAutoPublishJob(st, "job"))!.record;
    assert.equal(retry.status, "pending"); assert.equal(retry.retryCount, 1);
    assert.equal(retry.nextAttemptAt, new Date(NOW + 300000).toISOString());
    await runAutoPublish(env, NOW + 299999); assert.equal(mock.calls.length, 2);
    await runAutoPublish(env, NOW + 300000);
    assert.equal((await store.getAutoPublishJob(st, "job"))!.record.status, "published");
    assert.equal(mock.calls.filter(c => c.path.endsWith("/photos")).length, 1);
    assert.ok(!JSON.stringify(await store.jobEvents(st, "job")).includes("synthetic-page-token"));
  } finally { mock.restore(); }
});
test("ambiguous publish timeout is never automatically retried", async () => {
  const { env, st } = await fixture();
  const mock = mockGraph(path => { if (path.endsWith("/feed")) throw new Error("timeout after remote commit"); });
  try {
    await runAutoPublish(env, NOW); await runAutoPublish(env, NOW + 86400000);
    assert.equal((await store.getAutoPublishJob(st, "job"))!.record.status, "needs_review");
    assert.equal(mock.calls.filter(c => c.path.endsWith("/feed")).length, 1);
  } finally { mock.restore(); }
});
test("permanent auth errors stop; transient failures have bounded retries", async () => {
  for (const code of [190, 4]) {
    const { env, st } = await fixture();
    const mock = mockGraph(() => Response.json({ error: { code } }, { status: code === 4 ? 429 : 400 }));
    try {
      for (let i = 0; i < 6; i++) await runAutoPublish(env, NOW + i * 3600000);
      const job = (await store.getAutoPublishJob(st, "job"))!.record;
      assert.equal(job.status, "failed"); assert.equal(mock.calls.length, code === 4 ? 3 : 1);
    } finally { mock.restore(); }
  }
});
test("Instagram container processing resumes same container, then publishes", async () => {
  const { env, st } = await fixture(undefined, "instagram"); let ready = false;
  const mock = mockGraph((path, body) => !body ? Response.json({ status_code: ready ? "FINISHED" : "IN_PROGRESS" }) : undefined);
  try {
    await runAutoPublish(env, NOW);
    assert.equal((await store.getAutoPublishJob(st, "job"))!.record.status, "pending");
    ready = true; await runAutoPublish(env, NOW + 300000);
    assert.equal((await store.getAutoPublishJob(st, "job"))!.record.status, "published");
    assert.equal(mock.calls.filter(c => c.path === "ig/media").length, 1);
    assert.equal(mock.calls.filter(c => c.path === "ig/media_publish").length, 1);
  } finally { mock.restore(); }
});
test("worker interruption and cancellation races cannot replay a claimed job", async () => {
  const { env, st } = await fixture(); const mock = mockGraph();
  try {
    const claim = await store.claimJob(st, "job", NOW); assert.ok(claim);
    assert.equal(await store.transitionJob(st, { ...claim.job, status: "cancelled" }, "pending"), false);
    await runAutoPublish(env, NOW + 16 * 60000);
    assert.equal((await store.getAutoPublishJob(st, "job"))!.record.status, "needs_review"); assert.equal(mock.calls.length, 0);
  } finally { mock.restore(); }
});
test("D1 failure after remote success leaves review state, never a second publish", async () => {
  const { env, st } = await fixture(); const mock = mockGraph();
  const original = st.db.batch.bind(st.db); let batches = 0;
  st.db.batch = async statements => { if (++batches === 3) throw new Error("D1 unavailable after publish"); return original(statements); };
  try {
    await runAutoPublish(env, NOW); await runAutoPublish(env, NOW + 86400000);
    assert.equal((await store.getAutoPublishJob(st, "job"))!.record.status, "needs_review");
    assert.equal(mock.calls.filter(c => c.path.endsWith("/feed")).length, 1);
  } finally { mock.restore(); }
});
