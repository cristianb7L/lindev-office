import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { fixture, mockGraph, NOW, jpeg } from "./autopublish-helpers";
import { runAutoPublish } from "../src/autopublish/runner";
import * as store from "../src/db/autopublish-store";
import { serveMedia, mediaUrls } from "../src/autopublish/media";

test("D1 workerd real: additive migrations, atomic dedupe/claims, encrypted tokens, JPEGs and audit survive restart", async () => {
  const { getPlatformProxy, unstable_splitSqlQuery } = require("wrangler");
  const persistPath = mkdtempSync(path.join(tmpdir(), "lindev-autopublish-d1-"));
  const start = () => getPlatformProxy({ configPath: path.join(__dirname, "../wrangler.d1local.jsonc"),
    envFiles: [path.join(__dirname, "fixtures/empty.env")], persist: { path: persistPath }, remoteBindings: false });
  let proxy = await start(); const mock = mockGraph();
  try {
    for (const name of readdirSync(path.join(__dirname, "../migrations")).filter(n => n.endsWith(".sql")).sort()) {
      const sql = readFileSync(path.join(__dirname, "../migrations", name), "utf8");
      await proxy.env.DB.batch(unstable_splitSqlQuery(sql).map((s: string) => proxy.env.DB.prepare(s)));
    }
    const f = await fixture(proxy.env.DB);
    const record = (await store.getAutoPublishJob(f.st, "job"))!.record;
    const duplicates = await Promise.allSettled([store.createAutoPublishJob(f.st, { ...record, id: "duplicate1" }), store.createAutoPublishJob(f.st, { ...record, id: "duplicate2" })]);
    assert.ok(duplicates.every(r => r.status === "rejected" && r.reason.kind === "duplicate"));
    const url = (await mediaUrls(f.st, [f.media.id], f.env, false))[0];
    await Promise.all([runAutoPublish(f.env, NOW), runAutoPublish(f.env, NOW)]);
    assert.equal(mock.calls.filter(c => c.path === "page/feed").length, 1);
    await proxy.dispose(); proxy = await start();
    const restarted = { ...f.st, db: proxy.env.DB as D1Database };
    const env = { ...f.env, DB: proxy.env.DB as D1Database };
    assert.equal((await store.getAutoPublishJob(restarted, "job"))!.record.status, "published");
    assert.ok((await store.jobEvents(restarted, "job")).length >= 3);
    assert.equal(await store.getDecryptedToken(restarted, "facebook_page", "facebook", env.META_ENCRYPTION_SECRET!), "synthetic-page-token");
    assert.deepEqual(Buffer.from(await (await serveMedia(new Request(url), env)).arrayBuffer()), jpeg);
    assert.equal((await store.listAutoPublishJobs({ ...restarted, ownerId: "other" })).length, 0);
    await runAutoPublish(env, NOW + 86400000); assert.equal(mock.calls.filter(c => c.path === "page/feed").length, 1);
  } finally { mock.restore(); await proxy.dispose(); }
});
