import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { reserve, release, history, saveTurn } from "../src/db/ai-store";

test("AI D1 workerd: migrations, atomic reservations, isolation and persistence after restart", async () => {
  const { getPlatformProxy, unstable_splitSqlQuery } = require("wrangler");
  const persistPath = mkdtempSync(path.join(tmpdir(), "lindev-ai-test-"));
  const start = () => getPlatformProxy({
    configPath: path.join(__dirname, "../wrangler.d1local.jsonc"),
    envFiles: [path.join(__dirname, "fixtures/empty.env")],
    persist: { path: persistPath }, remoteBindings: false,
  });
  let proxy = await start();
  const conversationId = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  try {
    for (const name of readdirSync(path.join(__dirname, "../migrations")).filter(p => p.endsWith(".sql")).sort()) {
      const sql = readFileSync(path.join(__dirname, "../migrations", name), "utf8");
      await proxy.env.DB.batch(unstable_splitSqlQuery(sql).map((s: string) => proxy.env.DB.prepare(s)));
    }
    const owner = { db: proxy.env.DB as D1Database, ownerId: "synthetic-owner" };
    const now = Date.now();
    const attempts = await Promise.allSettled([reserve(owner, requestId, 60000, now), reserve(owner, crypto.randomUUID(), 60000, now)]);
    assert.equal(attempts.filter(r => r.status === "fulfilled").length, 1);
    await saveTurn(owner, conversationId, { id: requestId, message: "synthetic", answer: "fixture", effort: "none", createdAt: now, truncated: false, usage: { promptTokens: 1, completionTokens: 1 } });
    await release(owner, requestId);
    await proxy.dispose();
    proxy = await start();
    const restarted = { db: proxy.env.DB as D1Database, ownerId: "synthetic-owner" };
    assert.equal((await history(restarted, conversationId))[0].answer, "fixture");
    assert.deepEqual(await history({ ...restarted, ownerId: "other" }, conversationId), []);
    await assert.rejects(reserve(restarted, crypto.randomUUID(), 60000, now + 300000), { code: "ai_budget" });
  } finally { await proxy.dispose(); }
});
