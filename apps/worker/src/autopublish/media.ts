import { StoreError, type OwnerStore } from "../db/types";
import type { AutoPublishEnv } from "./types";
import { safeEqual } from "../session";

export const MAX_MEDIA_BYTES = 900_000;
const OWNER_MEDIA_BUDGET = 40_000_000;
export async function sha256(value: string | Uint8Array): Promise<string> {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))).map(b => b.toString(16).padStart(2, "0")).join("");
}
/** Validate JPEG structure/dimensions, not filename or MIME supplied by the client. */
export function jpegDimensions(bytes: Uint8Array): { width: number; height: number } {
  const invalid = () => new StoreError("validation", "JPEG inválido, truncado o dimensiones no compatibles");
  if (bytes.length < 20 || bytes.length > MAX_MEDIA_BYTES || bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) throw invalid();
  let dimensions: { width: number; height: number } | undefined;
  for (let offset = 2; offset + 4 < bytes.length;) {
    if (bytes[offset++] !== 255) throw invalid();
    while (bytes[offset] === 255) offset++;
    const marker = bytes[offset++];
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) throw invalid();
    if (marker === 0xc0 || marker === 0xc2) {
      if (length < 8 || bytes[offset + 2] !== 8 || bytes[offset + 7] !== 3) throw invalid();
      dimensions = { height: (bytes[offset + 3] << 8) | bytes[offset + 4], width: (bytes[offset + 5] << 8) | bytes[offset + 6] };
    }
    if (marker === 0xda) {
      if (!dimensions || offset + length >= bytes.length - 2) throw invalid();
      const { width, height } = dimensions;
      if (width < 320 || width > 1440 || height < 320 || height > 2560) throw invalid();
      return dimensions;
    }
    offset += length;
  }
  throw invalid();
}
export function publicOrigin(env: AutoPublishEnv): string {
  try {
    const url = new URL(env.AUTOPUBLISH_PUBLIC_ORIGIN ?? "");
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash || /^(localhost|127\.|\[)/.test(url.hostname)) throw new Error();
    return url.origin;
  } catch { throw new StoreError("validation", "Configura AUTOPUBLISH_PUBLIC_ORIGIN con el origen HTTPS del Worker, accesible por Meta sin Cloudflare Access"); }
}
export async function saveMedia(store: OwnerStore, base64: unknown): Promise<{ id: string; width: number; height: number }> {
  if (typeof base64 !== "string" || base64.length > MAX_MEDIA_BYTES * 4 / 3 + 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new StoreError("validation", "archivo JPEG base64 requerido (máximo 900 KB)");
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0)); } catch { throw new StoreError("validation", "base64 inválido"); }
  const dimensions = jpegDimensions(bytes);
  const digest = await sha256(bytes);
  const existing = await store.db.prepare("SELECT id FROM auto_publish_media WHERE owner_id = ? AND sha256 = ?").bind(store.ownerId, digest).first<{ id: string }>();
  if (existing) return { id: existing.id, ...dimensions };
  const id = crypto.randomUUID();
  const result = await store.db.prepare(`INSERT OR IGNORE INTO auto_publish_media (id, owner_id, sha256, capability, bytes, width, height, base64, created_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT coalesce(sum(bytes), 0) FROM auto_publish_media WHERE owner_id = ?) + ? <= ?`)
    .bind(id, store.ownerId, digest, crypto.randomUUID() + crypto.randomUUID(), bytes.length, dimensions.width, dimensions.height, base64, Date.now(), store.ownerId, bytes.length, OWNER_MEDIA_BUDGET).run();
  if (!result.meta.changes) {
    const raced = await store.db.prepare("SELECT id FROM auto_publish_media WHERE owner_id = ? AND sha256 = ?").bind(store.ownerId, digest).first<{ id: string }>();
    if (raced) return { id: raced.id, ...dimensions };
    throw new StoreError("validation", "Límite local de multimedia alcanzado (40 MB); no se contratan recursos adicionales");
  }
  return { id, ...dimensions };
}
export async function mediaUrls(store: OwnerStore, ids: string[], env: AutoPublishEnv, story: boolean): Promise<string[]> {
  const origin = publicOrigin(env);
  if (!ids.length || ids.length > 10) throw new StoreError("validation", "Se requieren entre 1 y 10 archivos");
  const rows = await store.db.prepare(`SELECT id, width, height, capability FROM auto_publish_media WHERE owner_id = ? AND id IN (${ids.map(() => "?").join(",")})`)
    .bind(store.ownerId, ...ids).all<{ id: string; width: number; height: number; capability: string }>();
  const urls = [];
  for (const id of ids) {
    const row = rows.results.find(r => r.id === id);
    if (!row) throw new StoreError("reference", "Archivo multimedia no existe para este propietario");
    const ratio = row.width / row.height;
    if (story ? Math.abs(ratio - 9 / 16) > 0.01 : ratio < 0.8 || ratio > 1.91) throw new StoreError("validation", story ? "Historia requiere JPEG 9:16" : "Post/carrusel requiere relación 4:5 a 1.91:1");
    urls.push(`${origin}/api/autopublish-media/${id}?key=${row.capability}`);
  }
  return urls;
}
/** Capability-only GET: no cookies, no listing, no campaign/design data exposed. */
export async function serveMedia(request: Request, env: AutoPublishEnv): Promise<Response> {
  const url = new URL(request.url);
  const id = url.pathname.match(/^\/api\/autopublish-media\/([a-f0-9-]{36})$/)?.[1];
  const key = url.searchParams.get("key");
  const missing = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  if (!env.DB || !id || !key || !["GET", "HEAD"].includes(request.method)) return missing();
  const row = await env.DB.prepare("SELECT base64, capability, bytes FROM auto_publish_media WHERE id = ? AND owner_id = ?").bind(id, env.OWNER_GITHUB_ID?.trim() ?? "").first<{ base64: string; capability: string; bytes: number }>();
  if (!row || !safeEqual(row.capability, key)) return missing();
  return new Response(request.method === "HEAD" ? null : Uint8Array.from(atob(row.base64), c => c.charCodeAt(0)), { headers: {
    "content-type": "image/jpeg", "content-length": String(row.bytes), "cache-control": "private, no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
  } });
}
