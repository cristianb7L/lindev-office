import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { issueSession } from "../src/session";
import { syntheticBackup } from "./fixtures/synthetic";

test("Worker HTTP local: auth/CSRF, importación ficticia y persistencia después de reiniciar", async (t) => {
  const { getPlatformProxy, unstable_splitSqlQuery, unstable_dev } = require("wrangler");
  const config = path.join(__dirname, "../wrangler.d1local.jsonc");
  const envFiles = [path.join(__dirname, "fixtures/empty.env")];
  const persistPath = mkdtempSync(path.join(tmpdir(), "lindev-d1-http-test-"));
  // Wrangler dev añade /v3; getPlatformProxy usa la ruta tal cual.
  const proxy = await getPlatformProxy({ configPath: config, envFiles, persist: { path: path.join(persistPath, "v3") }, remoteBindings: false });
  try {
    const migrationDir = path.join(__dirname, "../migrations");
    for (const name of readdirSync(migrationDir).filter((p) => p.endsWith(".sql")).sort()) {
      const sql = unstable_splitSqlQuery(readFileSync(path.join(migrationDir, name), "utf8"));
      await proxy.env.DB.batch(sql.map((statement: string) => proxy.env.DB.prepare(statement)));
    }
  } finally { await proxy.dispose(); }

  const secret = "synthetic-local-http-secret-only";
  const start = () => unstable_dev(path.join(__dirname, "../src/index.ts"), {
    config, envFiles, ip: "127.0.0.1", port: 0, inspectorPort: 0,
    local: true, persist: true, persistTo: persistPath, logLevel: "error",
    vars: { SESSION_SECRET: secret, OWNER_GITHUB_ID: "111111", GH_CLIENT_ID: "synthetic-client-only" },
    experimental: { forceLocal: true, disableDevRegistry: true, disableExperimentalWarning: true, watch: false },
  });
  let running = await start();
  t.after(() => running.stop());
  // unstable_dev conserva la URL original; evitar su origen "placeholder".
  const send = (route: string, init?: RequestInit) => running.fetch(`http://${running.address}:${running.port}${route}`, init);
  const session = await issueSession({ secret, githubId: "111111", login: "synthetic", ttlSeconds: 300 });
  const headers = () => ({
    cookie: `${session.cookie.split(";")[0]}; ldev_csrf=${session.csrfValue}`,
    "x-lindev-csrf": session.csrfValue,
    origin: `http://${running.address}:${running.port}`,
    "content-type": "application/json",
  });
  assert.equal((await send("/", { redirect: "manual" })).status, 302);
  assert.equal((await send("/api/whoami")).status, 401);
  assert.equal((await send("/", { headers: headers() })).status, 200);
  const deniedHeaders = headers();
  delete (deniedHeaders as Partial<typeof deniedHeaders>)["x-lindev-csrf"];
  const file = await syntheticBackup("http-test");
  assert.equal((await send("/api/v1/import", { method: "POST", headers: deniedHeaders, body: JSON.stringify({ file, mode: "apply" }) })).status, 403);
  const imported = await send("/api/v1/import", { method: "POST", headers: headers(), body: JSON.stringify({ file, mode: "apply" }) });
  assert.equal(imported.status, 200, await imported.clone().text());
  assert.equal((await imported.json()).imported, 4);
  await running.stop();
  running = await start();
  const summary = await send("/api/v1/summary", { headers: headers() });
  assert.equal(summary.status, 200);
  assert.deepEqual((await summary.json()).counts, { campaigns: 1, contents: 1, designs: 1, history: 1 });
  const integrity = await send("/api/v1/integrity", { headers: headers() });
  assert.equal((await integrity.json()).clean, true);
  const health = await send("/api/health");
  assert.equal((await health.json()).dataBound, true);
  // Solo queda una BD ficticia en tmp; no se borra ni toca el estado local del usuario.
});
