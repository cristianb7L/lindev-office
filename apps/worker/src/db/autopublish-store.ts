/**
 * Repositorio D1 para AutoPublish: trabajos de publicación y conexiones Meta.
 *
 * Reglas:
 * 1. TODA consulta filtra por owner_id.
 * 2. dedupe_key con UNIQUE previene publicaciones duplicadas a nivel de motor.
 * 3. Bloqueo por job (status) para evitar doble publicación en red.
 * 4. Errores son StoreError con kind clasificado.
 */

import {
  OwnerStore,
  StoreError,
  nowMs,
} from "./types";
import type {
  MetaConnectionView,
} from "../meta/connector";

interface RawRow {
  data: string;
  source: string;
}

function parseRowData<Record_>(row: RawRow): { record: Record_; source: string } {
  let record: Record_;
  try {
    record = JSON.parse(row.data) as Record_;
  } catch {
    throw new StoreError("storage", "fila con data JSON inválida", { snippet: row.data.slice(0, 60) });
  }
  return { record, source: row.source === "backup" ? "backup" : "api" };
}

/** Origen del trabajo: manual (panel), test (prueba explícita), autonomous (pipeline 24/7). */
export type JobOrigin = "manual" | "test" | "autonomous";

export interface StructuredError {
  stage?: string;
  httpStatus?: number;
  metaCode?: number;
  metaSubcode?: number;
  type?: string;
  transport?: boolean;
}

interface AutoPublishJobRecord {
  id: string;
  platform: "instagram" | "facebook";
  contentType: "post" | "carousel" | "reel" | "historia";
  contentId?: string;
  designId?: string;
  connectionId?: string;
  caption?: string;
  mediaIds?: string[];
  progress?: import("../meta/connector").PublishProgress;
  nextAttemptAt?: string;
  pollCount?: number;
  retryable?: boolean;
  scheduledAt: string;
  status: "pending" | "processing" | "needs_review" | "published" | "failed" | "skipped" | "cancelled";
  metaPostId?: string;
  /** Confirmación real vía Graph API (GET del nodo del medio publicado). */
  permalink?: string;
  publishedAt?: string;
  origin: JobOrigin;
  /** Clave de idempotencia del pipeline autónomo (p. ej. fecha Bogotá), sin job repetido. */
  originRef?: string;
  /** Error estructurado: etapa, HTTP, código/ subcode Meta, tipo, transporte. */
  errorDetails?: StructuredError;
  errorMessage?: string;
  retryCount: number;
  maxRetries: number;
  dedupeKey: string;
  createdAt: number;
  updatedAt: number;
  [key: string]: unknown;
}

interface MetaConnectionRecord {
  id: string;
  platform: "instagram" | "facebook";
  pageId?: string;
  instagramAccountId?: string;
  tokenEncrypted: string;
  tokenExpiresAt?: number;
  /** Business integration system user (SUAT) token: delegated, never expires. */
  tokenSystemUser?: boolean;
  scopes: string[];
  accountType?: string;
  createdAt: number;
  updatedAt: number;
  [key: string]: unknown;
}

/** Dedupe key: hash simple basado en contenido + plataforma + fecha. */
export function computeDedupeKey({
  platform,
  contentType,
  contentId,
  designId,
  caption,
  scheduledDate,
}: {
  platform: "instagram" | "facebook";
  contentType: string;
  contentId?: string;
  designId?: string;
  caption: string;
  scheduledDate: string;
}): string {
  // Full canonical identity: no truncated captions, punctuation loss or hash collisions.
  return JSON.stringify([platform, contentType, contentId ?? "", designId ?? "", caption, scheduledDate]);
}

// ── Conexiones Meta ─────────────────────────────────────────────────────────

export async function listMetaConnections(store: OwnerStore): Promise<MetaConnectionView[]> {
  const rows = await store.db
    .prepare("SELECT data FROM meta_connections WHERE owner_id = ? ORDER BY updated_at DESC")
    .bind(store.ownerId)
    .all();
  return rows.results.map((row) => {
    const { record } = parseRowData<MetaConnectionRecord>({ data: String(row.data), source: "api" });
    const now = Date.now();
    const tokenExpiresSoon = record.tokenSystemUser === true ? false
      : record.tokenExpiresAt
      ? record.tokenExpiresAt - now < 7 * 24 * 60 * 60 * 1000 // expira en < 7 días
      : true;
    return {
      id: record.id,
      platform: record.platform,
      pageId: record.pageId,
      instagramAccountId: record.instagramAccountId,
      scopes: record.scopes || [],
      connected: !!record.tokenEncrypted && (!record.tokenExpiresAt || record.tokenExpiresAt > now),
      accountType: record.accountType,
      expiresAt: record.tokenExpiresAt,
      tokenExpiresSoon,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  });
}

export async function getMetaConnection(store: OwnerStore, id: string, platform: "instagram" | "facebook"): Promise<{ record: MetaConnectionRecord; source: string } | null> {
  const row = await store.db
    .prepare("SELECT data FROM meta_connections WHERE owner_id = ? AND id = ? AND platform = ?")
    .bind(store.ownerId, id, platform)
    .first();
  if (row === null) return null;
  return { record: parseRowData<MetaConnectionRecord>({ data: String(row.data), source: "api" }).record, source: "api" };
}

export async function createMetaConnection(store: OwnerStore, input: MetaConnectionRecord): Promise<void> {
  const existing = await store.db
    .prepare("SELECT id FROM meta_connections WHERE owner_id = ? AND id = ? AND platform = ?")
    .bind(store.ownerId, input.id, input.platform)
    .first();
  if (existing !== null) {
    throw new StoreError("duplicate", "conexión Meta ya existe", { id: input.id, platform: input.platform });
  }
  await store.db
    .prepare(
      `INSERT INTO meta_connections (id, owner_id, platform, page_id, instagram_account_id, token_encrypted, token_expires_at, scopes, created_at, updated_at, data)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.id,
      store.ownerId,
      input.platform,
      input.pageId ?? null,
      input.instagramAccountId ?? null,
      input.tokenEncrypted,
      input.tokenExpiresAt ?? null,
      input.scopes.join(","),
      input.createdAt ?? nowMs(store),
      input.updatedAt ?? nowMs(store),
      JSON.stringify(input),
    )
    .run();
}

export async function updateMetaConnection(store: OwnerStore, id: string, platform: "instagram" | "facebook", input: Partial<MetaConnectionRecord>): Promise<void> {
  const existing = await getMetaConnection(store, id, platform);
  if (!existing) throw new StoreError("not-found", "conexión Meta inexistente", { id, platform });
  const record = { ...existing.record, ...input, id, platform, updatedAt: nowMs(store) };
  await store.db
    .prepare(
      `UPDATE meta_connections
       SET page_id = ?, instagram_account_id = ?, token_encrypted = ?, token_expires_at = ?, scopes = ?, updated_at = ?, data = ?
       WHERE owner_id = ? AND id = ? AND platform = ?`,
    )
    .bind(
      record.pageId ?? null,
      record.instagramAccountId ?? null,
      record.tokenEncrypted,
      record.tokenExpiresAt ?? null,
      record.scopes.join(","),
      record.updatedAt,
      JSON.stringify(record),
      store.ownerId,
      id,
      platform,
    )
    .run();
}

export async function deleteMetaConnection(store: OwnerStore, id: string, platform: "instagram" | "facebook"): Promise<void> {
  await store.db
    .prepare("DELETE FROM meta_connections WHERE owner_id = ? AND id = ? AND platform = ?")
    .bind(store.ownerId, id, platform)
    .run();
}

export async function getDecryptedToken(store: OwnerStore, id: string, platform: "instagram" | "facebook", encryptionSecret: string): Promise<string | null> {
  const conn = await getMetaConnection(store, id, platform);
  if (!conn || !conn.record.tokenEncrypted) return null;
  try {
    const { decryptToken } = await import("../meta/connector");
    return await decryptToken(encryptionSecret, conn.record.tokenEncrypted);
  } catch {
    return null;
  }
}

// ── Trabajos de AutoPublish ─────────────────────────────────────────────────

export async function listAutoPublishJobs(store: OwnerStore): Promise<AutoPublishJobRecord[]> {
  const rows = await store.db
    .prepare("SELECT data FROM auto_publish_jobs WHERE owner_id = ? ORDER BY scheduled_at ASC, created_at ASC")
    .bind(store.ownerId)
    .all();
  return rows.results.map((row) => parseRowData<AutoPublishJobRecord>({ data: String(row.data), source: "api" }).record);
}

export async function getAutoPublishJob(store: OwnerStore, id: string): Promise<{ record: AutoPublishJobRecord; source: string } | null> {
  const row = await store.db
    .prepare("SELECT data, source FROM auto_publish_jobs WHERE owner_id = ? AND id = ?")
    .bind(store.ownerId, id)
    .first();
  if (row === null) return null;
  return parseRowData<AutoPublishJobRecord>({ data: String(row.data), source: String(row.source) });
}

const jobOriginOf = (value: unknown): JobOrigin =>
  value === "test" || value === "autonomous" ? value : "manual";

export async function createAutoPublishJob(store: OwnerStore, input: AutoPublishJobRecord): Promise<void> {
  const existing = await store.db
    .prepare("SELECT id FROM auto_publish_jobs WHERE owner_id = ? AND dedupe_key = ?")
    .bind(store.ownerId, input.dedupeKey)
    .first();
  if (existing !== null) {
    throw new StoreError("duplicate", "trabajo de publicación duplicado (mismo contenido, plataforma y fecha)", {
      id: input.dedupeKey,
      entity: "auto_publish_jobs",
    });
  }
  try { await store.db
    .prepare(
      `INSERT INTO auto_publish_jobs (id, owner_id, platform, content_type, content_id, design_id, scheduled_at, status, meta_post_id, error_message, retry_count, max_retries, dedupe_key, origin, origin_ref, created_at, updated_at, source, data)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.id,
      store.ownerId,
      input.platform,
      input.contentType,
      input.contentId ?? null,
      input.designId ?? null,
      input.scheduledAt,
      input.status,
      input.metaPostId ?? null,
      input.errorMessage ?? null,
      input.retryCount ?? 0,
      input.maxRetries ?? 3,
      input.dedupeKey,
      jobOriginOf(input.origin),
      input.originRef ?? null,
      input.createdAt ?? nowMs(store),
      input.updatedAt ?? nowMs(store),
      "api",
      JSON.stringify(input),
    )
    .run();
  } catch (error) {
    const duplicate = await store.db.prepare("SELECT id FROM auto_publish_jobs WHERE owner_id = ? AND dedupe_key = ?").bind(store.ownerId, input.dedupeKey).first();
    if (duplicate) throw new StoreError("duplicate", "Trabajo duplicado");
    throw error;
  }
}

export async function updateAutoPublishJobStatus(store: OwnerStore, id: string, updates: {
  status?: AutoPublishJobRecord["status"];
  metaPostId?: string;
  errorMessage?: string;
  retryCount?: number;
}): Promise<void> {
  const existing = await getAutoPublishJob(store, id);
  if (!existing) throw new StoreError("not-found", "trabajo de publicación inexistente", { id });
  const record = { ...existing.record, ...updates, updatedAt: nowMs(store) };
  await store.db
    .prepare(
      `UPDATE auto_publish_jobs
       SET status = ?, meta_post_id = ?, error_message = ?, retry_count = ?, updated_at = ?, data = ?
       WHERE owner_id = ? AND id = ?`,
    )
    .bind(
      record.status,
      record.metaPostId ?? null,
      record.errorMessage ?? null,
      record.retryCount ?? 0,
      record.updatedAt,
      JSON.stringify(record),
      store.ownerId,
      id,
    )
    .run();
}

export async function getPendingJobs(store: OwnerStore, beforeNow: string): Promise<AutoPublishJobRecord[]> {
  const rows = await store.db
    .prepare(
      `SELECT data FROM auto_publish_jobs
       WHERE owner_id = ? AND status = 'pending' AND scheduled_at <= ?
       ORDER BY scheduled_at ASC`,
    )
    .bind(store.ownerId, beforeNow)
    .all();
  return rows.results.map((row) => parseRowData<AutoPublishJobRecord>({ data: String(row.data), source: "api" }).record);
}

export async function deleteAutoPublishJob(store: OwnerStore, id: string): Promise<void> {
  await store.db
    .prepare("DELETE FROM auto_publish_jobs WHERE owner_id = ? AND id = ?")
    .bind(store.ownerId, id)
    .run();
}

export { type AutoPublishJobRecord, type MetaConnectionRecord };

/** Compare-and-swap plus audit event in one D1 transaction. */
export async function transitionJob(store: OwnerStore, record: AutoPublishJobRecord, expected: AutoPublishJobRecord["status"], claim?: string): Promise<boolean> {
  const stamp = crypto.randomUUID();
  const updated = { ...record, updatedAt: nowMs(store), transitionId: stamp };
  const results = await store.db.batch([
    store.db.prepare(`UPDATE auto_publish_jobs SET status = ?, meta_post_id = ?, permalink = ?, published_at = ?, error_message = ?, retry_count = ?, next_attempt_at = ?, updated_at = ?, data = ?
      WHERE owner_id = ? AND id = ? AND status = ? AND (? IS NULL OR claim_token = ?)`)
      .bind(updated.status, updated.metaPostId ?? null, updated.permalink ?? null, updated.publishedAt ?? null, updated.errorMessage ?? null, updated.retryCount, updated.nextAttemptAt ?? null, updated.updatedAt,
        JSON.stringify(updated), store.ownerId, updated.id, expected, claim ?? null, claim ?? null),
    store.db.prepare(`INSERT INTO auto_publish_events(owner_id, job_id, created_at, status, detail)
      SELECT owner_id, id, ?, status, ? FROM auto_publish_jobs WHERE owner_id = ? AND id = ? AND json_extract(data, '$.transitionId') = ?`)
      .bind(updated.updatedAt, JSON.stringify({ error: updated.errorMessage, retryCount: updated.retryCount, metaPostId: updated.metaPostId, containerId: updated.progress?.containerId }), store.ownerId, updated.id, stamp),
  ]);
  return results[0].meta.changes === 1;
}

export async function claimJob(store: OwnerStore, id: string, now: number): Promise<{ job: AutoPublishJobRecord; claim: string } | null> {
  const claim = crypto.randomUUID();
  const result = await store.db.prepare(`UPDATE auto_publish_jobs SET status = 'processing', claim_token = ?, lease_until = ?, updated_at = ?,
    data = json_set(data, '$.status', 'processing', '$.updatedAt', ?)
    WHERE owner_id = ? AND id = ? AND status = 'pending' AND scheduled_at <= ? AND (next_attempt_at IS NULL OR next_attempt_at <= ?)`)
    .bind(claim, now + 15 * 60_000, now, now, store.ownerId, id, new Date(now).toISOString(), new Date(now).toISOString()).run();
  if (result.meta.changes !== 1) return null;
  const found = await getAutoPublishJob(store, id);
  return found ? { job: found.record, claim } : null;
}

/**
 * Cron autónomo: SOLO trabajos origin='autonomous'. Los trabajos manuales y de
 * prueba (incluidos los históricos pendientes) nunca se ejecutan aquí.
 */
export async function dueJobs(store: OwnerStore, now: number, origin: JobOrigin = "autonomous"): Promise<AutoPublishJobRecord[]> {
  const iso = new Date(now).toISOString();
  const rows = await store.db.prepare(`SELECT data FROM auto_publish_jobs WHERE owner_id = ? AND status = 'pending'
    AND origin = ? AND scheduled_at <= ? AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY scheduled_at, created_at LIMIT 1`)
    .bind(store.ownerId, origin, iso, iso).all<{ data: string }>();
  return rows.results.map(row => JSON.parse(row.data));
}

/** Publicados que aún carecen de confirmación Graph (permalink/publishedAt). */
export async function publishedAwaitingConfirmation(store: OwnerStore, limit = 3): Promise<AutoPublishJobRecord[]> {
  const rows = await store.db.prepare(`SELECT data FROM auto_publish_jobs WHERE owner_id = ? AND status = 'published'
    AND meta_post_id IS NOT NULL AND (permalink IS NULL OR published_at IS NULL) ORDER BY updated_at ASC LIMIT ?`)
    .bind(store.ownerId, limit).all<{ data: string }>();
  return rows.results.map(row => JSON.parse(row.data));
}

/** Idempotencia del pipeline: el trabajo de un origin_ref debe existir exactamente una vez. */
export async function jobByOriginRef(store: OwnerStore, originRef: string): Promise<AutoPublishJobRecord | null> {
  const row = await store.db
    .prepare("SELECT data FROM auto_publish_jobs WHERE owner_id = ? AND origin_ref = ? ORDER BY created_at LIMIT 1")
    .bind(store.ownerId, originRef)
    .first<{ data: string }>();
  return row ? JSON.parse(row.data) : null;
}

export async function recoverInterruptedJobs(store: OwnerStore, now: number): Promise<void> {
  const rows = await store.db.prepare("SELECT data, claim_token FROM auto_publish_jobs WHERE owner_id = ? AND status = 'processing' AND lease_until < ? LIMIT 10")
    .bind(store.ownerId, now).all<{ data: string; claim_token: string }>();
  for (const row of rows.results) {
    // Never resend a job that may have reached Meta before a Worker interruption.
    await transitionJob(store, { ...JSON.parse(row.data), status: "needs_review", retryable: false, errorMessage: "Ejecución interrumpida; comprobar Meta antes de resolver este trabajo." }, "processing", row.claim_token);
  }
}

export async function jobEvents(store: OwnerStore, id: string) {
  return (await store.db.prepare("SELECT created_at, status, detail FROM auto_publish_events WHERE owner_id = ? AND job_id = ? ORDER BY id DESC LIMIT 100")
    .bind(store.ownerId, id).all()).results;
}
