"use client";

/**
 * Adaptador de Creative Engine Storage basado en API /api/v1 (D1).
 *
 * Estas funciones son ASÍNCRONAS y consumen el Worker de Cloudflare.
 * Las funciones síncronas originales de creative-engine/storage.ts (localStorage)
 * permanecen intactas.
 *
 * Tipos de dominio: CreativeDesignRecord, ContentFormat, VisualFamilyId
 * (importados de creative-engine/types).
 */

import type { CreativeDesignRecord, ContentFormat, VisualFamilyId } from "./creative-engine/types";
import { apiClient, ApiRequestError } from "./api-client";

export type DesignInput = Omit<CreativeDesignRecord, "id" | "createdAt" | "updatedAt"> & {
  id?: string;
  createdAt?: number;
  updatedAt?: number;
};

function toDesign(item: Record<string, unknown>): CreativeDesignRecord {
  return { ...item, id: String(item.id), createdAt: Number(item.createdAt), updatedAt: Number(item.updatedAt) } as unknown as CreativeDesignRecord;
}

export async function apiGetCreativeDesigns(): Promise<CreativeDesignRecord[]> {
  return (await apiClient.listDesigns()).map(toDesign);
}

export async function apiGetCreativeDesign(id: string): Promise<CreativeDesignRecord | null> {
  try {
    return toDesign((await apiClient.getDesign(id)).record);
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 404) return null;
    throw error;
  }
}

export async function apiSaveCreativeDesign(input: DesignInput): Promise<CreativeDesignRecord> {
  const existing = input.id ? await apiGetCreativeDesign(input.id) : null;
  const now = Date.now();
  const id = input.id || `cd_${crypto.randomUUID()}`;
  const payload = {
    ...existing, ...input, id,
    createdAt: existing?.createdAt ?? (input.createdAt || now),
    updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
  };
  if (existing) await apiClient.updateDesign(id, payload);
  else await apiClient.createDesign(payload);
  // Only a confirmed remote read can become the UI's saved state.
  const stored = await apiGetCreativeDesign(id);
  if (!stored) throw new Error("No se pudo confirmar el diseño en D1.");
  return stored;
}

export async function apiDeleteCreativeDesign(id: string): Promise<void> {
  await apiClient.deleteDesign(id);
}

// ── History (API) ──

export interface HistoryEntry {
  format: ContentFormat;
  familyId: VisualFamilyId;
  timestamp: number;
}

export async function apiGetCreativeHistory(): Promise<HistoryEntry[]> {
  const entries = await apiClient.listHistory();
  return entries.map((e) => ({
    format: e.format as ContentFormat,
    familyId: e.familyId as VisualFamilyId,
    timestamp: e.timestamp,
  }));
}

export async function apiAppendCreativeHistory(entry: { format: ContentFormat; familyId: VisualFamilyId; timestamp: number }): Promise<{ created: boolean }> {
  const result = await apiClient.appendHistory(entry);
  return { created: result.created };
}

export async function apiClearCreativeHistory(confirm = false): Promise<void> {
  await apiClient.clearHistory(confirm);
}
