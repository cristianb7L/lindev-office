import { AI_LIMITS, type AiTurn } from "@office/shared/ai";
import type { OwnerStore } from "./types";
import { AiError } from "../ai/deepseek";

export async function history(store: OwnerStore, conversationId: string): Promise<AiTurn[]> {
  const rows = await store.db.prepare(`SELECT data FROM ai_turns WHERE owner_id = ? AND conversation_id = ?
    ORDER BY created_at DESC, request_id DESC LIMIT ?`).bind(store.ownerId, conversationId, AI_LIMITS.historyTurns).all<{ data: string }>();
  return rows.results.reverse().map(row => JSON.parse(row.data) as AiTurn);
}

export async function conversations(store: OwnerStore) {
  const rows = await store.db.prepare(`SELECT conversation_id AS id, MAX(created_at) AS latest
    FROM ai_turns WHERE owner_id = ? GROUP BY conversation_id ORDER BY latest DESC LIMIT 50`)
    .bind(store.ownerId).all<{ id: string }>();
  return rows.results.map(row => ({ id: row.id, title: `Conversación ${row.id.slice(0, 8)}` }));
}

export async function existingTurn(store: OwnerStore, id: string, conversationId: string): Promise<AiTurn | null> {
  const row = await store.db.prepare("SELECT data FROM ai_turns WHERE owner_id = ? AND request_id = ? AND conversation_id = ?")
    .bind(store.ownerId, id, conversationId).first<{ data: string }>();
  return row ? JSON.parse(row.data) as AiTurn : null;
}

export async function reserve(store: OwnerStore, requestId: string, tokens: number, now = Date.now()) {
  if (!Number.isSafeInteger(tokens) || tokens < 1 || tokens > AI_LIMITS.dailyTokenBudget) {
    throw new AiError(429, "ai_budget", "La solicitud excede el presupuesto de tokens permitido.");
  }
  const attempted = await store.db.prepare("SELECT request_id FROM ai_requests WHERE owner_id = ? AND request_id = ?")
    .bind(store.ownerId, requestId).first();
  if (attempted) throw new AiError(409, "ai_attempted", "Esta solicitud ya se intentó. Revisa el historial antes de enviar otra.");
  const day = new Date(now).toISOString().slice(0, 10);
  const reserved = await store.db.prepare(`INSERT INTO ai_quota (owner_id, day, tokens, requests, next_at, locked_until, lock_id)
    VALUES (?, ?, ?, 1, ?, ?, ?)
    ON CONFLICT(owner_id) DO UPDATE SET
      day = excluded.day,
      tokens = CASE WHEN ai_quota.day = excluded.day THEN ai_quota.tokens ELSE 0 END + excluded.tokens,
      requests = CASE WHEN ai_quota.day = excluded.day THEN ai_quota.requests ELSE 0 END + 1,
      next_at = excluded.next_at, locked_until = excluded.locked_until, lock_id = excluded.lock_id
    WHERE ai_quota.next_at <= ? AND ai_quota.locked_until <= ?
      AND (CASE WHEN ai_quota.day = excluded.day THEN ai_quota.tokens ELSE 0 END) + excluded.tokens <= ?
      AND (CASE WHEN ai_quota.day = excluded.day THEN ai_quota.requests ELSE 0 END) < ?`)
    .bind(store.ownerId, day, tokens, now + AI_LIMITS.intervalMs, now + AI_LIMITS.timeoutMs + 30000, requestId,
      now, now, AI_LIMITS.dailyTokenBudget, AI_LIMITS.dailyRequests).run();
  if (!reserved.meta.changes) throw new AiError(429, "ai_budget", "Solicitud en curso o límite de consumo alcanzado. Espera 12 segundos; el cupo diario se renueva a las 00:00 UTC.");
  await store.db.prepare("INSERT INTO ai_requests (owner_id, request_id) VALUES (?, ?)").bind(store.ownerId, requestId).run();
}

export async function release(store: OwnerStore, requestId: string) {
  await store.db.prepare("UPDATE ai_quota SET locked_until = 0 WHERE owner_id = ? AND lock_id = ?")
    .bind(store.ownerId, requestId).run();
}

export async function saveTurn(store: OwnerStore, conversationId: string, turn: AiTurn) {
  await store.db.prepare("INSERT INTO ai_turns (owner_id, request_id, conversation_id, created_at, data) VALUES (?, ?, ?, ?, ?)")
    .bind(store.ownerId, turn.id, conversationId, turn.createdAt, JSON.stringify(turn)).run();
}
