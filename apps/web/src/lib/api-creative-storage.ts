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
import { apiClient } from "./api-client";

type DesignInput = Omit<CreativeDesignRecord, "id" | "createdAt" | "updatedAt"> & {
  id?: string;
  createdAt?: number;
  updatedAt?: number;
};

// ── Designs (API) ──

export async function apiGetCreativeDesigns(): Promise<CreativeDesignRecord[]> {
  const items = await apiClient.listDesigns();
  return items.map((item) => ({
    id: String(item.id),
    title: String(item.title),
    format: (item.format as ContentFormat) ?? "post",
    visualFamilyId: (item.visualFamilyId as VisualFamilyId) ?? "",
    artDirection: (item.artDirection as unknown) as CreativeDesignRecord["artDirection"],
    content: (item.content as unknown) as CreativeDesignRecord["content"],
    status: (item.status as "Borrador" | "Revisión" | "Aprobado") ?? "Borrador",
    createdAt: Number(item.createdAt) ?? Date.now(),
    updatedAt: Number(item.updatedAt) ?? Date.now(),
    ...(item.campaignId ? { campaignId: String(item.campaignId) } : {}),
    ...(item.scheduledDate ? { scheduledDate: String(item.scheduledDate) } : {}),
  })) as unknown as CreativeDesignRecord[];
}

export async function apiSaveCreativeDesign(input: DesignInput): Promise<CreativeDesignRecord> {
  const now = Date.now();
  const payload: Record<string, unknown> = {
    title: input.title,
    format: input.format,
    visualFamilyId: input.visualFamilyId,
    artDirection: input.artDirection,
    content: input.content,
    status: input.status,
    ...(input.campaignId ? { campaignId: input.campaignId } : {}),
    ...(input.scheduledDate ? { scheduledDate: input.scheduledDate } : {}),
    ...(input.id ? { id: input.id } : {}),
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    ...(input.updatedAt ? { updatedAt: input.updatedAt } : {}),
  };
  const result = await apiClient.createDesign(payload);
  const record = await apiClient.getDesign(result.id);
  return {
    id: String(record.record.id),
    title: String(record.record.title),
    format: (record.record.format as ContentFormat) ?? "post",
    visualFamilyId: (record.record.visualFamilyId as VisualFamilyId) ?? "",
    artDirection: (record.record.artDirection as unknown) as CreativeDesignRecord["artDirection"],
    content: (record.record.content as unknown) as CreativeDesignRecord["content"],
    status: (record.record.status as "Borrador" | "Revisión" | "Aprobado") ?? "Borrador",
    createdAt: Number(record.record.createdAt) ?? now,
    updatedAt: Number(record.record.updatedAt) ?? now,
    ...(record.record.campaignId ? { campaignId: String(record.record.campaignId) } : {}),
    ...(record.record.scheduledDate ? { scheduledDate: String(record.record.scheduledDate) } : {}),
  };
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
