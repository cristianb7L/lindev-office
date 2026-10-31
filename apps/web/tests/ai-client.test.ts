import assert from "node:assert/strict";
import test from "node:test";
import { ApiClient, ApiRequestError } from "../src/lib/api-client";

test("AI client: same-origin server endpoint, session credentials and existing CSRF flow", async t => {
  const calls: Array<{ url: string; options?: RequestInit }> = [];
  t.mock.method(globalThis, "fetch", async (url: string, options?: RequestInit) => {
    calls.push({ url, options });
    if (url === "/api/auth/csrf") return Response.json({ ok: true, token: "synthetic-csrf" });
    if (options?.method === "GET") return Response.json({ ok: true, turns: [], conversations: [], status: { ready: false } });
    return Response.json({ ok: true, turn: { answer: "synthetic" } });
  });
  const client = new ApiClient();
  await client.getAiChat("11111111-1111-4111-8111-111111111111");
  const body = { conversationId: crypto.randomUUID(), requestId: crypto.randomUUID(), message: "Hola", effort: "none" as const };
  await client.sendAiChat(body);
  assert.equal(calls[0].options?.cache, "no-store");
  assert.ok(calls.every(c => c.options?.credentials === "include"));
  assert.ok(calls.every(c => c.url.startsWith("/api/")));
  const post = calls.find(c => c.options?.method === "POST")!;
  assert.equal(post.url, "/api/v1/ai/chat");
  assert.equal((post.options?.headers as Record<string, string>)["x-lindev-csrf"], "synthetic-csrf");
  assert.deepEqual(JSON.parse(post.options?.body as string), body);
  assert.ok(!JSON.stringify(calls).includes("Authorization"));
});

test("API client: preserves safe provider error message and code instead of swallowing them", async t => {
  t.mock.method(globalThis, "fetch", async (url: string) => url === "/api/auth/csrf"
    ? Response.json({ ok: true, token: "synthetic-csrf" })
    : Response.json({ ok: false, error: "Saldo insuficiente", detail: { code: "ai_balance" } }, { status: 503 }));
  await assert.rejects(new ApiClient().sendAiChat({ conversationId: crypto.randomUUID(), requestId: crypto.randomUUID(), message: "Hola", effort: "none" }),
    (error: unknown) => error instanceof ApiRequestError && error.status === 503 && error.message === "Saldo insuficiente" && error.detail?.code === "ai_balance");
});

test("API client: session expiry and non-JSON errors are actionable", async t => {
  let expired = false;
  t.mock.method(globalThis, "fetch", async () => new Response("expired", { status: 401 }));
  const client = new ApiClient({ onSessionExpired: () => { expired = true; } });
  await assert.rejects(client.getAiChat(), { status: 401 });
  assert.equal(expired, true);
  t.mock.method(globalThis, "fetch", async () => new Response("upstream internal details", { status: 502 }));
  await assert.rejects(client.getAiChat(), { status: 502, message: "error 502" });
});
