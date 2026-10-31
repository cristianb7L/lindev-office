import assert from "node:assert/strict";
import { test, before, beforeEach, afterEach } from "node:test";
import worker from "../src/index";
import { issueSession } from "../src/session";
import { fixture } from "./autopublish-helpers";
import { creativeDirector } from "../../web/src/lib/creative-engine/director";
import { INITIAL_FAMILIES, createStarterContent } from "../../web/src/lib/creative-engine/renderers";
import { designToContentItem } from "../../web/src/lib/creative-engine/bridge";
import * as writer from "../../web/src/lib/api-marketing-storage";
import { apiClient } from "../../web/src/lib/api-client";
import * as cloudDesigns from "../../web/src/lib/api-creative-storage";
import * as autopublish from "../../web/src/lib/autopublish-storage";
import { bogotaNoonUtc } from "../../web/src/lib/autopublish-scheduling";
import type { CreativeDesignRecord } from "../../web/src/lib/creative-engine/types";

const memory = new Map<string, string>();
Object.defineProperty(globalThis, "window", { value: {}, configurable: true });
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (_key: string, _value: string) => { throw new Error("localStorage no debe usarse en modo cloud"); },
  removeItem: (key: string) => memory.delete(key),
} });
const origin = "https://office.test";
const originalFetch = globalThis.fetch;
let session: Awaited<ReturnType<typeof issueSession>>;
let f: Awaited<ReturnType<typeof fixture>>;
let requests: string[];
before(async () => {
  session = await issueSession({ secret: "test-session-secret", githubId: "test-owner", login: "test", ttlSeconds: 3600 });
});
beforeEach(async () => {
  f = await fixture(); requests = []; memory.clear();
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), origin);
    assert.equal(url.origin, origin, "tests must never contact Meta or a remote Worker");
    const method = init?.method ?? "GET";
    if (url.origin === origin) requests.push(`${method} ${url.pathname}`);
    const headers = new Headers(init?.headers);
    const csrf = headers.get("x-lindev-csrf") ?? "";
    headers.set("cookie", `ldev_session=${session.token}; ldev_csrf=${csrf}`);
    headers.set("origin", origin);
    const result = await worker.fetch(new Request(url, { ...init, headers }), {
      ...f.env, SESSION_SECRET: "test-session-secret", AUTOPUBLISH_ENABLED: "false",
    }, { waitUntil() {}, passThroughOnException() {} } as ExecutionContext);
    return result;
  };
});
afterEach(() => { globalThis.fetch = originalFetch; });

function nextTuesday(minDaysAhead = 3): string {
  for (let i = minDaysAhead; i <= 12; i++) {
    const iso = new Date(Date.now() + i * 86400000).toISOString().slice(0, 10);
    if (bogotaNoonUtc(iso).getUTCDay() === 2) return iso;
  }
  throw new Error("no next tuesday");
}

/** Semilla vía API real: diseño aprobado + contenido aprobado vinculado (con fecha pasada). */
async function seedApproved() {
  const proposal = creativeDirector.generateProposals({ format: "post", topic: "La IA necesita dirección.", objective: "brand_authority", audience: "founders_ceos", manualFamilyId: INITIAL_FAMILIES.post, existingContent: createStarterContent("post") })[0];
  const design: CreativeDesignRecord = { id: "design-1", title: "La IA necesita dirección.", format: "post", visualFamilyId: proposal.family.id,
    artDirection: proposal.artDirection, content: proposal.content, status: "Aprobado", createdAt: 1000, updatedAt: 1000 };
  const storedDesign = await cloudDesigns.apiSaveCreativeDesign(design);
  const item = await writer.apiSaveContent({ ...designToContentItem(storedDesign), id: "content-1", status: "Aprobado", caption: "Caption aprobado", scheduledDate: "2026-10-31" });
  return { storedDesign, item };
}

test("browser reopen: re-schedule via PUT keeps id/design/status and a fresh read feeds the job", async () => {
  const { storedDesign, item } = await seedApproved();
  assert.equal(item.scheduledDate, "2026-10-31");
  assert.equal(item.status, "Aprobado");
  // Con la fecha vieja el servidor rechaza antes de crear nada.
  await assert.rejects(() => autopublish.createAutoPublishJob({
    platform: "facebook", contentType: "post", scheduledDate: "2026-12-01", caption: item.caption,
    connectionId: "facebook_page", mediaIds: [f.media.id], contentId: item.id, designId: item.designId!,
    contentUpdatedAt: item.updatedAt, designUpdatedAt: storedDesign.updatedAt,
  }), /coincidir con Marketing Studio/);
  // Reprogramación del MISMO registro (lo que hace el formulario ahora).
  const date = nextTuesday();
  const rescheduled = await writer.apiRescheduleContent(item.id, date);
  assert.equal(rescheduled.id, item.id);
  assert.equal(rescheduled.designId, item.designId);
  assert.equal(rescheduled.status, "Aprobado");
  assert.equal(rescheduled.scheduledDate, date);
  assert.ok(rescheduled.updatedAt > item.updatedAt);
  const readBack = (await apiClient.getContent(item.id)).record;
  assert.equal(readBack.scheduledDate, date);
  // Trabajo pendiente para el martes elegido, 12:00 Bogotá; sin publicar.
  const created = await autopublish.createAutoPublishJob({
    platform: "facebook", contentType: "post", scheduledDate: date, caption: rescheduled.caption,
    connectionId: "facebook_page", mediaIds: [f.media.id], contentId: rescheduled.id, designId: rescheduled.designId!,
    contentUpdatedAt: rescheduled.updatedAt, designUpdatedAt: storedDesign.updatedAt,
  });
  const job = (await autopublish.listAutoPublishJobs()).find(j => j.id === created.id)!;
  assert.equal(job.status, "pending");
  assert.equal(job.designId, item.designId);
  assert.equal(job.contentId, item.id);
  assert.equal(job.scheduledAt, bogotaNoonUtc(date).toISOString());
  assert.equal((await autopublish.autoPublishStatus()).enabled, false);
  // Duplicado protegido por dedupeKey (mismo platform/contenido/fecha).
  await assert.rejects(() => autopublish.createAutoPublishJob({
    platform: "facebook", contentType: "post", scheduledDate: date, caption: rescheduled.caption,
    connectionId: "facebook_page", mediaIds: [f.media.id], contentId: rescheduled.id, designId: rescheduled.designId!,
    contentUpdatedAt: rescheduled.updatedAt, designUpdatedAt: storedDesign.updatedAt,
  }), /existe|duplicad/i);
  // Publicar está deshabilitado incluso manualmente.
  await assert.rejects(() => autopublish.publishNow(created.id), /deshabilitada/);
  assert.ok(requests.every(r => !r.includes("graph.facebook.com")));
});

test("calendar and mismatch rules stay enforced even with a rescheduled future date", async () => {
  const { storedDesign, item } = await seedApproved();
  const date = nextTuesday();
  const rescheduled = await writer.apiRescheduleContent(item.id, date);
  requests = [];
  // Caso 1: el caption difiere del aprobado en Marketing Studio (se valida antes del updatedAt).
  await assert.rejects(() => autopublish.createAutoPublishJob({
    platform: "facebook", contentType: "post", scheduledDate: date, caption: "otro texto",
    connectionId: "facebook_page", mediaIds: [f.media.id], contentId: rescheduled.id, designId: rescheduled.designId!,
    contentUpdatedAt: rescheduled.updatedAt, designUpdatedAt: storedDesign.updatedAt,
  }), /coincidir con Marketing Studio/);
  // Caso 2: el calendario semanal del propietario no permite Carrusel los martes
  // (el martes solo permite post) — la ventana de 90 días sí se cumple.
  await assert.rejects(() => autopublish.createAutoPublishJob({
    platform: "facebook", contentType: "carousel", scheduledDate: date, caption: rescheduled.caption,
    connectionId: "facebook_page", mediaIds: [f.media.id, f.media.id],
  }), /calendario semanal|coincidir con Marketing Studio/);
  // Caso 3: más de 90 días.
  const tooFar = new Date(Date.now() + 100 * 86400000).toISOString().slice(0, 10);
  await assert.rejects(() => autopublish.createAutoPublishJob({
    platform: "facebook", contentType: "post", scheduledDate: tooFar, caption: rescheduled.caption,
    connectionId: "facebook_page", mediaIds: [f.media.id],
  }), /90 días/);
});
