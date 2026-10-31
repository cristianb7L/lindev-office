import assert from "node:assert/strict";
import { test, before, beforeEach, afterEach } from "node:test";
import worker from "../src/index";
import { issueSession } from "../src/session";
import { fixture } from "./autopublish-helpers";
import { creativeDirector } from "../../web/src/lib/creative-engine/director";
import { INITIAL_FAMILIES, createStarterContent } from "../../web/src/lib/creative-engine/renderers";
import { designToContentItem } from "../../web/src/lib/creative-engine/bridge";
import type { CreativeDesignRecord } from "../../web/src/lib/creative-engine/types";
import * as provider from "../../web/src/lib/storage-provider";
import * as persistence from "../../web/src/lib/creative-persistence";
import * as cloud from "../../web/src/lib/api-creative-storage";
import * as autopublish from "../../web/src/lib/autopublish-storage";
import { apiClient } from "../../web/src/lib/api-client";

const memory = new Map<string, string>();
Object.defineProperty(globalThis, "window", { value: {}, configurable: true });
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => memory.set(key, value),
  removeItem: (key: string) => memory.delete(key),
} });
const origin = "https://office.test";
const originalFetch = globalThis.fetch;
let session: Awaited<ReturnType<typeof issueSession>>;
let f: Awaited<ReturnType<typeof fixture>>;
let requests: string[];
let fault: ((path: string, method: string, response?: Response) => void) | undefined;
before(async () => {
  session = await issueSession({ secret: "test-session-secret", githubId: "test-owner", login: "test", ttlSeconds: 3600 });
});
beforeEach(async () => {
  f = await fixture(); requests = []; memory.clear(); fault = undefined;
  provider.setStorageMode("cloud");
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), origin);
    assert.equal(url.origin, origin, "tests must never contact Meta or a remote Worker");
    const method = init?.method ?? "GET";
    requests.push(`${method} ${url.pathname}`);
    fault?.(url.pathname, method);
    const headers = new Headers(init?.headers);
    const csrf = headers.get("x-lindev-csrf") ?? "";
    headers.set("cookie", `ldev_session=${session.token}; ldev_csrf=${csrf}`);
    headers.set("origin", origin);
    const result = await worker.fetch(new Request(url, { ...init, headers }), {
      ...f.env, SESSION_SECRET: "test-session-secret", AUTOPUBLISH_ENABLED: "false",
    }, { waitUntil() {}, passThroughOnException() {} } as ExecutionContext);
    fault?.(url.pathname, method, result);
    return result;
  };
});
afterEach(() => { globalThis.fetch = originalFetch; });
function design(overrides: Partial<CreativeDesignRecord> = {}): CreativeDesignRecord {
  const proposal = creativeDirector.generateProposals({ format: "post", topic: "La IA necesita dirección.", objective: "brand_authority", audience: "founders_ceos", manualFamilyId: INITIAL_FAMILIES.post, existingContent: createStarterContent("post") })[0];
  return { id: "original-design", title: "La IA necesita dirección.", format: "post", visualFamilyId: proposal.family.id,
    artDirection: proposal.artDirection, content: proposal.content, status: "Borrador", createdAt: 1000, updatedAt: 1000, ...overrides };
}
function seedLocal() {
  const d = design({ scheduledDate: "2026-12-01" });
  const content = { ...designToContentItem(d, { scheduledDate: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10) }), id: "original-content", status: "Aprobado" as const, caption: "Mi caption aprobado", createdAt: 1200 };
  memory.set("lindev_creative_designs", JSON.stringify([d]));
  memory.set("lindev_marketing_contents", JSON.stringify([content]));
  return { d, content };
}

test("Cloud creates, reads and updates designs with stable ID, creation time, format and links", async () => {
  const first = await provider.saveCreativeDesign(design({ scheduledDate: "2026-12-01" }));
  const updated = await provider.saveCreativeDesign({ ...first, title: "Editado", createdAt: 9999 });
  assert.equal(updated.id, first.id); assert.equal(updated.createdAt, 1000);
  assert.equal(updated.scheduledDate, "2026-12-01"); assert.equal(updated.format, "post");
  assert.deepEqual(updated.content, first.content); assert.equal(updated.status, "Borrador");
  assert.ok(updated.updatedAt > first.updatedAt);
  assert.equal((await provider.getCreativeDesigns()).length, 1);
  assert.equal(requests.filter(r => r === "POST /api/v1/designs").length, 1);
  assert.ok(requests.includes("PUT /api/v1/designs/original-design"));
  assert.equal(memory.get("lindev_creative_designs"), undefined);
});

test("approval persists in D1 before linked content, preserving approved editorial content", async () => {
  const d = await provider.saveCreativeDesign(design());
  const item = await provider.saveContent({ ...designToContentItem(d), status: "Aprobado", caption: "Editorial aprobado" });
  requests = [];
  const approved = await persistence.persistDesignAndLinkedContents({ ...d, status: "Aprobado" });
  assert.equal(approved.status, "Aprobado");
  const reloaded = await provider.getContentById(item.id);
  assert.equal(reloaded?.status, "Aprobado"); assert.equal(reloaded?.caption, "Editorial aprobado");
  assert.equal(reloaded?.designId, d.id); assert.equal(reloaded?.createdAt, item.createdAt);
  assert.ok(requests.indexOf(`GET /api/v1/designs/${d.id}`, 1) < requests.indexOf(`PUT /api/v1/contents/${item.id}`));
});

test("explicit local→D1 sync preserves IDs, approvals, local originals and is repeatable", async () => {
  const { d, content } = seedLocal(); const localSnapshot = new Map(memory);
  await persistence.syncLocalCreativeDesign(d.id);
  await persistence.syncLocalCreativeDesign(d.id);
  assert.deepEqual(memory, localSnapshot);
  const [remote] = await cloud.apiGetCreativeDesigns();
  assert.equal(remote.id, d.id); assert.equal(remote.createdAt, d.createdAt);
  const [item] = await provider.getContents();
  assert.equal(item.id, content.id); assert.equal(item.caption, content.caption);
  assert.equal(item.status, "Aprobado"); assert.equal(item.createdAt, content.createdAt);
  assert.equal(item.designId, d.id);
  await persistence.persistDesignAndLinkedContents({ ...remote, status: "Aprobado" });
  const before = await provider.getCreativeDesign(d.id);
  await persistence.syncLocalCreativeDesign(d.id);
  assert.deepEqual(await provider.getCreativeDesign(d.id), before, "sync never overwrites an existing remote version");
});

test("sync copies missing campaigns before design/content without dropping links", async () => {
  const { d, content } = seedLocal();
  memory.set("lindev_marketing_campaigns", JSON.stringify([{ id: "campaign", name: "Campaña", objective: "Objetivo", targetAudience: "Audiencia", startDate: "2026-11-01", endDate: "2026-12-31", status: "Activa", createdAt: 500, updatedAt: 500 }]));
  memory.set("lindev_creative_designs", JSON.stringify([{ ...d, campaignId: "campaign" }]));
  memory.set("lindev_marketing_contents", JSON.stringify([{ ...content, campaignId: "campaign" }]));
  await persistence.syncLocalCreativeDesign(d.id);
  assert.equal((await provider.getCreativeDesign(d.id))?.campaignId, "campaign");
  assert.equal((await provider.getContents())[0].campaignId, "campaign");
  assert.ok(requests.indexOf("POST /api/v1/campaigns") < requests.indexOf("POST /api/v1/designs"));
});

test("sending twice updates linked content without duplicate rows or changing original content ID", async () => {
  const { d, content } = seedLocal();
  const remote = await persistence.syncLocalCreativeDesign(d.id);
  await persistence.persistLibraryItem(designToContentItem(remote));
  await persistence.persistLibraryItem(designToContentItem(remote));
  assert.equal((await provider.getContents()).length, 1);
  assert.equal((await provider.getContents())[0].id, content.id);
  assert.equal((await provider.getContents())[0].status, "Aprobado");
});

test("new library sends use a stable ID even when the response is lost", async () => {
  const d = await persistence.persistDesignAndLinkedContents(design());
  fault = (path, method, response) => { if (path === "/api/v1/contents" && method === "POST" && response) throw new TypeError("Network lost after commit"); };
  await assert.rejects(persistence.persistLibraryItem(designToContentItem(d)), /Network lost/);
  fault = undefined;
  await persistence.persistLibraryItem(designToContentItem(d));
  assert.equal((await provider.getContents()).length, 1);
});

for (const code of [401, 403, 500, 503]) test(`Cloud read error ${code} never falls back to local or creates a duplicate`, async () => {
  seedLocal(); const snapshot = new Map(memory);
  globalThis.fetch = async () => Response.json({ error: "Unavailable" }, { status: code });
  await assert.rejects(provider.saveCreativeDesign(design()));
  await assert.rejects(provider.getCreativeDesigns());
  await assert.rejects(provider.getContentById("original-content"));
  assert.deepEqual(memory, snapshot);
});

test("failed design write/read-back never writes content or claims approval; retry retains ID", async () => {
  const { d } = seedLocal(); const snapshot = new Map(memory);
  fault = (path, method, response) => { if (path === "/api/v1/designs" && method === "POST" && response) throw new TypeError("Response lost"); };
  await assert.rejects(persistence.persistDesignAndLinkedContents({ ...d, status: "Aprobado" }), /Response lost/);
  assert.equal((await provider.getContents()).length, 0); assert.deepEqual(memory, snapshot);
  fault = undefined;
  await persistence.persistDesignAndLinkedContents({ ...d, status: "Aprobado" });
  assert.equal((await provider.getCreativeDesigns()).length, 1);
  assert.equal((await provider.getCreativeDesign(d.id))?.status, "Aprobado");
});

test("partial local sync failure can resume without duplicate designs or deleting local data", async () => {
  const { d, content } = seedLocal(); const snapshot = new Map(memory);
  fault = (path, method) => { if (path === "/api/v1/contents" && method === "POST") throw new TypeError("Offline"); };
  await assert.rejects(persistence.syncLocalCreativeDesign(d.id), /Offline/);
  assert.equal((await provider.getCreativeDesigns()).length, 1);
  fault = undefined;
  await persistence.syncLocalCreativeDesign(d.id);
  assert.equal((await provider.getContents())[0].id, content.id); assert.deepEqual(memory, snapshot);
});

test("D1 reference validation still rejects a missing design", async () => {
  await assert.rejects(provider.saveContent(designToContentItem(design())), /designId inexistente/);
  assert.equal((await provider.getContents()).length, 0);
});

test("Local mode retains localStorage and never calls the network", async () => {
  provider.setStorageMode("local");
  globalThis.fetch = async () => { throw new Error("Unexpected network"); };
  const d = await persistence.persistDesignAndLinkedContents(design());
  await persistence.persistLibraryItem(designToContentItem(d));
  await persistence.persistDesignAndLinkedContents({ ...d, status: "Aprobado" });
  assert.equal((await provider.getCreativeDesign(d.id))?.status, "Aprobado");
  assert.equal((await provider.getCreativeDesigns()).length, 1);
  assert.equal((await provider.getContents())[0].designId, d.id);
});

test("after reload, synced approved records create a pending AutoPublish job with publishing disabled", async () => {
  const { d } = seedLocal();
  const synced = await persistence.syncLocalCreativeDesign(d.id);
  await persistence.persistDesignAndLinkedContents({ ...synced, status: "Aprobado" });
  // Remove the browser's business data from this test fixture only: remote reads
  // and job creation must not depend on a browser copy.
  memory.clear(); provider.setStorageMode("cloud");
  const [remote] = await cloud.apiGetCreativeDesigns();
  const [content] = await provider.getContents();
  const input = { platform: "facebook" as const, contentType: "post" as const,
    connectionId: "facebook_page", mediaIds: [f.media.id], contentId: content.id, designId: remote.id,
    contentUpdatedAt: content.updatedAt, designUpdatedAt: remote.updatedAt, caption: content.caption,
    scheduledDate: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10) };
  const created = await autopublish.createAutoPublishJob(input);
  const job = (await autopublish.listAutoPublishJobs()).find(j => j.id === created.id)!;
  assert.equal(job.status, "pending"); assert.equal(job.designId, d.id); assert.equal(job.contentId, content.id);
  assert.equal((await autopublish.autoPublishStatus()).enabled, false);
  await assert.rejects(autopublish.createAutoPublishJob(input), /existe|duplicad/i);
  await assert.rejects(autopublish.publishNow(created.id), /deshabilitada/);
  assert.ok(requests.every(r => !r.includes("graph.facebook.com")));
});


test("changing mode during a remote save rejects instead of writing dependent content locally", async () => {
  const d = await provider.saveCreativeDesign(design());
  fault = (path, method, response) => {
    if (path === `/api/v1/designs/${d.id}` && method === "PUT" && response) provider.setStorageMode("local");
  };
  await assert.rejects(persistence.persistDesignAndLinkedContents({ ...d, status: "Aprobado" }), /Cambió el modo/);
  assert.equal(memory.get("lindev_marketing_contents"), undefined);
  assert.equal(memory.get("lindev_creative_designs"), undefined);
});

test("failed read-back and failed dependent update propagate, then retry repairs the same records", async () => {
  const d = await provider.saveCreativeDesign(design());
  const content = await provider.saveContent(designToContentItem(d));
  let committed = false;
  fault = (path, method, response) => {
    if (method === "PUT" && path === `/api/v1/designs/${d.id}` && response) committed = true;
    if (committed && method === "GET" && path === `/api/v1/designs/${d.id}`) throw new Error("Read-back failed");
  };
  await assert.rejects(persistence.persistDesignAndLinkedContents({ ...d, status: "Aprobado" }), /Read-back failed/);
  assert.ok(!requests.includes(`PUT /api/v1/contents/${content.id}`));
  fault = (path, method) => {
    if (method === "PUT" && path === `/api/v1/contents/${content.id}`) throw new Error("Content update failed");
  };
  await assert.rejects(persistence.persistDesignAndLinkedContents({ ...d, status: "Aprobado" }), /Content update failed/);
  fault = undefined;
  await persistence.persistDesignAndLinkedContents({ ...d, status: "Aprobado" });
  assert.equal((await provider.getCreativeDesigns()).length, 1);
  assert.equal((await provider.getContents()).length, 1);
});
