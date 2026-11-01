import { readFileSync } from "node:fs";
import path from "node:path";
import { LocalD1Database } from "./sqlite-local.cjs";
import { encryptToken, requiredScopes } from "../src/meta/connector";
import * as store from "../src/db/autopublish-store";
import { saveMedia } from "../src/autopublish/media";
import { setRuntimeMode } from "../src/autopublish/runner";
import type { AutoPublishEnv, Platform } from "../src/autopublish/types";
import type { OwnerStore } from "../src/db/types";
export const NOW = Date.parse("2026-11-01T17:00:00.000Z");
export const jpeg = readFileSync(path.join(__dirname, "fixtures/autopublish.jpg"));
export async function fixture(db: D1Database = LocalD1Database.fromMigrations(), platform: Platform = "facebook") {
  const st: OwnerStore = { db, ownerId: "test-owner", now: () => NOW };
  const env: AutoPublishEnv = { DB: db, OWNER_GITHUB_ID: st.ownerId, META_APP_ID: "123", META_APP_SECRET: "synthetic-app-secret", META_ENCRYPTION_SECRET: "synthetic-encryption-secret", META_LOGIN_CONFIG_ID: "987654321", AUTOPUBLISH_ENABLED: "true", AUTOPUBLISH_PUBLIC_ORIGIN: "https://office.test" };
  await store.createMetaConnection(st, { id: `${platform}_page`, platform, pageId: "page", instagramAccountId: "ig", accountType: "BUSINESS", tokenEncrypted: await encryptToken(env.META_ENCRYPTION_SECRET!, "synthetic-page-token"), scopes: requiredScopes(platform), createdAt: NOW, updatedAt: NOW });
  const media = await saveMedia(st, jpeg.toString("base64"));
  // Origen y runtime coherentes con producción: el cron solo procesa
  // origin='autonomous' y por defecto el modo runtime está pausado.
  await store.createAutoPublishJob(st, { id: "job", platform, contentType: "post", connectionId: `${platform}_page`, caption: "Texto completo de prueba", mediaIds: [media.id], scheduledAt: new Date(NOW).toISOString(), status: "pending", retryCount: 0, maxRetries: 3, dedupeKey: "test-job", origin: "autonomous", createdAt: NOW, updatedAt: NOW });
  await setRuntimeMode(st, "active", NOW);
  return { st, env, media };
}
export function mockGraph(handler?: (path: string, body: any, index: number) => Response | undefined) {
  const original = globalThis.fetch;
  const calls: { path: string; body: any }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname !== "graph.facebook.com") throw new Error(`Unexpected network ${url.hostname}`);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const route = url.pathname.replace(/^\/v\d+\.0\//, "");
    calls.push({ path: route, body });
    // GET (probe de confirmación Graph): respuesta con permalink/timestamp,
    // igual que Meta para un medio ya publicado.
    return handler?.(route, body, calls.length) ?? (body === null
      ? Response.json({ status_code: "FINISHED", permalink: "https://facebook.com/office/posts/published-id", timestamp: new Date(NOW).toISOString() })
      : Response.json(route.endsWith("/photos") ? { id: `photo-${calls.length}` } : route.endsWith("/feed") || route.endsWith("/media_publish") ? { id: "published-id" } : route.endsWith("/media") ? { id: `container-${calls.length}` } : { status_code: "FINISHED" }));
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}
