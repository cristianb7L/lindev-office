/**
 * Pruebas del cliente de API de AutoPublish (frontend).
 * Verifica transformaciones de solicitud/respuesta, URLs de endpoints y manejo de errores.
 * Usa un mock de fetch que intercepta llamadas relativas del cliente.
 */

import assert from "node:assert/strict";
import test from "node:test";

const origFetch = globalThis.fetch;

const mockResponses: Record<string, { status: number; body: unknown }> = {
  "GET /api/auth/csrf": { status: 200, body: { ok: true, token: "test-csrf" } },
  "GET /api/v1/autopublish/connections": { status: 200, body: { ok: true, connections: [] } },
  "POST /api/v1/autopublish/connections": { status: 200, body: { ok: true, authorizeUrl: "https://facebook.com/dialog/oauth?state=xyz", state: "xyz" } },
  "GET /api/v1/autopublish/connections/conn-1/token": { status: 200, body: { ok: true, valid: true, expiresAt: Date.now() + 5184000000 } },
  "DELETE /api/v1/autopublish/connections/conn-1": { status: 200, body: { ok: true, disconnected: true, platform: "instagram" } },
  "GET /api/v1/autopublish/jobs": { status: 200, body: { ok: true, jobs: [] } },
  "POST /api/v1/autopublish/jobs": { status: 201, body: { ok: true, id: "job_123", dedupeKey: "dk_123" } },
  "POST /api/v1/autopublish/jobs/job-1/retry": { status: 200, body: { ok: true, retried: true, retryCount: 1 } },
  "DELETE /api/v1/autopublish/jobs/job-1": { status: 200, body: { ok: true, cancelled: true } },
  "GET /api/v1/autopublish/schedule": { status: 200, body: { ok: true, schedule: { monday: ["carousel"], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: [], sunday: [] } } },
  "POST /api/v1/autopublish/schedule": { status: 200, body: { ok: true, schedule: { monday: ["carousel"], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: [], sunday: [] } } },
  "POST /api/v1/autopublish/publish-now": { status: 200, body: { ok: true, job: { status: "published", metaPostId: "1789234567" } } },
};

function setupFetchMock() {
  (globalThis as any).fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === "string" ? input : String(input);
    const absoluteUrl = urlStr.startsWith("http") ? urlStr : `http://localhost${urlStr}`;
    const parsedUrl = new URL(absoluteUrl);
    const method = (init?.method || "GET").toUpperCase();
    const key = `${method} ${parsedUrl.pathname}`;
    if (method !== "GET") assert.equal(new Headers(init?.headers).get("x-lindev-csrf"), "test-csrf");
    assert.equal(init?.credentials, "include");

    const mock = mockResponses[key];
    if (mock) {
      return new Response(JSON.stringify(mock.body), { status: mock.status, headers: { "content-type": "application/json" } });
    }

    // Error 404 para rutas no mockadas
    return new Response(JSON.stringify({ ok: false, error: "no encontrado" }), { status: 404, headers: { "content-type": "application/json" } });
  };
}

function teardownFetchMock() {
  globalThis.fetch = origFetch;
}

test("autopublish-frontend: listAutoPublishConnections devuelve array", async () => {
  setupFetchMock();
  try {
    const mod = await import("../src/lib/autopublish-storage");
    const conns = await mod.listAutoPublishConnections();
    assert.ok(Array.isArray(conns));
    assert.equal(conns.length, 0);
  } finally {
    teardownFetchMock();
  }
});

test("autopublish-frontend: startMetaAuthorization devuelve authorizeUrl", async () => {
  setupFetchMock();
  try {
    const mod = await import("../src/lib/autopublish-storage");
    const result = await mod.startMetaAuthorization({ platform: "instagram", clientId: "123", redirectUri: "https://example.com/callback" });
    assert.ok(result.ok);
    assert.ok(result.authorizeUrl);
    assert.ok(result.state);
  } finally {
    teardownFetchMock();
  }
});

test("autopublish-frontend: validateMetaConnectionToken devuelve valid", async () => {
  setupFetchMock();
  try {
    const mod = await import("../src/lib/autopublish-storage");
    const result = await mod.validateMetaConnectionToken("conn-1", "instagram");
    assert.ok(result.ok);
    assert.equal(result.valid, true);
  } finally {
    teardownFetchMock();
  }
});

test("autopublish-frontend: disconnectMetaPlatform devuelve disconnected", async () => {
  setupFetchMock();
  try {
    const mod = await import("../src/lib/autopublish-storage");
    const result = await mod.disconnectMetaPlatform("conn-1");
    assert.ok(result.ok);
    assert.equal(result.disconnected, true);
  } finally {
    teardownFetchMock();
  }
});

test("autopublish-frontend: listAutoPublishJobs devuelve array", async () => {
  setupFetchMock();
  try {
    const mod = await import("../src/lib/autopublish-storage");
    const jobs = await mod.listAutoPublishJobs();
    assert.ok(Array.isArray(jobs));
    assert.equal(jobs.length, 0);
  } finally {
    teardownFetchMock();
  }
});

test("autopublish-frontend: createAutoPublishJob devuelve id y dedupeKey", async () => {
  setupFetchMock();
  try {
    const mod = await import("../src/lib/autopublish-storage");
    const result = await mod.createAutoPublishJob({
      platform: "instagram",
      contentType: "post",
      scheduledDate: "2026-10-31", connectionId: "ig", mediaIds: ["media"],
      caption: "Prueba de publicación",
    });
    assert.ok(result.ok);
    assert.equal(result.id, "job_123");
    assert.equal(result.dedupeKey, "dk_123");
  } finally {
    teardownFetchMock();
  }
});

test("autopublish-frontend: retryAutoPublishJob devuelve retryCount", async () => {
  setupFetchMock();
  try {
    const mod = await import("../src/lib/autopublish-storage");
    const result = await mod.retryAutoPublishJob("job-1");
    assert.ok(result.ok);
    assert.equal(result.retried, true);
    assert.equal(result.retryCount, 1);
  } finally {
    teardownFetchMock();
  }
});

test("autopublish-frontend: cancelAutoPublishJob devuelve cancelled", async () => {
  setupFetchMock();
  try {
    const mod = await import("../src/lib/autopublish-storage");
    const result = await mod.cancelAutoPublishJob("job-1");
    assert.ok(result.ok);
    assert.equal(result.cancelled, true);
  } finally {
    teardownFetchMock();
  }
});

test("autopublish-frontend: getWeeklySchedule devuelve schedule", async () => {
  setupFetchMock();
  try {
    const mod = await import("../src/lib/autopublish-storage");
    const result = await mod.getWeeklySchedule();
    assert.ok(result.ok);
    assert.ok(result.schedule);
    assert.ok(Array.isArray(result.schedule.monday));
  } finally {
    teardownFetchMock();
  }
});

test("autopublish-frontend: setWeeklySchedule devuelve schedule guardado", async () => {
  setupFetchMock();
  try {
    const mod = await import("../src/lib/autopublish-storage");
    const result = await mod.setWeeklySchedule({ monday: ["carousel", "historia"] });
    assert.ok(result.ok);
    assert.ok(Array.isArray(result.schedule.monday));
  } finally {
    teardownFetchMock();
  }
});

test("autopublish-frontend: publishNow devuelve metaPostId", async () => {
  setupFetchMock();
  try {
    const mod = await import("../src/lib/autopublish-storage");
    const result = await mod.publishNow("job-1");
    assert.ok(result.ok);
    assert.equal(result.job.metaPostId, "1789234567");
  } finally {
    teardownFetchMock();
  }
});
