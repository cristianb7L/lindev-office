"use client";

/**
 * Adaptador de Marketing Storage basado en API /api/v1 (D1).
 *
 * Estas funciones son ASÍNCRONAS y consumen el Worker de Cloudflare.
 * Las funciones síncronas originales de marketing-storage.ts (localStorage)
 * permanecen intactas. Este archivo es una capa paralela que se activa
 * únicamente cuando el modo de almacenamiento se configura a "cloud".
 *
 * Tipos de dominio: Campaign, ContentItem (importados de marketing-storage).
 */

import type { Campaign, CampaignStatus, ContentItem, ContentItemFormat, ContentStatus } from "./marketing-storage";
import { apiClient, type StorageMode } from "./api-client";

type CampaignInput = Omit<Campaign, "id" | "createdAt" | "updatedAt"> & {
  id?: string;
  createdAt?: number;
  updatedAt?: number;
};

type ContentInput = Omit<ContentItem, "id" | "createdAt" | "updatedAt"> & {
  id?: string;
  createdAt?: number;
  updatedAt?: number;
};

export const API_STORAGE_KEY = "lindev_storage_mode";
export const DEFAULT_STORAGE_MODE: StorageMode = "local";

export function getStorageMode(): StorageMode {
  if (typeof window === "undefined") return DEFAULT_STORAGE_MODE;
  try {
    const raw = localStorage.getItem(API_STORAGE_KEY);
    if (raw === "cloud" || raw === "local") return raw;
  } catch { /* ignore */ }
  return DEFAULT_STORAGE_MODE;
}

export function setStorageMode(mode: StorageMode): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(API_STORAGE_KEY, mode);
  } catch { /* ignore */ }
}

// ── Campaigns (API) ──

export async function apiGetCampaigns(): Promise<Campaign[]> {
  const items = await apiClient.listCampaigns();
  return items.map((item) => ({
    id: String(item.id),
    name: String(item.name),
    objective: String(item.objective),
    targetAudience: String(item.targetAudience),
    startDate: String(item.startDate),
    endDate: String(item.endDate),
    status: (item.status as CampaignStatus) ?? "Planificada",
    createdAt: Number(item.createdAt) ?? Date.now(),
    updatedAt: Number(item.updatedAt) ?? Date.now(),
  })) as unknown as Campaign[];
}

export async function apiSaveCampaign(input: CampaignInput): Promise<Campaign> {
  const now = Date.now();
  const payload: Record<string, unknown> = {
    name: input.name,
    objective: input.objective,
    targetAudience: input.targetAudience,
    startDate: input.startDate,
    endDate: input.endDate,
    status: input.status,
    ...(input.id ? { id: input.id } : {}),
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    ...(input.updatedAt ? { updatedAt: input.updatedAt } : {}),
  };
  const result = await apiClient.createCampaign(payload);
  const record = await apiClient.getCampaign(result.id);
  return {
    id: String(record.record.id),
    name: String(record.record.name),
    objective: String(record.record.objective),
    targetAudience: String(record.record.targetAudience),
    startDate: String(record.record.startDate),
    endDate: String(record.record.endDate),
    status: (record.record.status as CampaignStatus) ?? "Planificada",
    createdAt: Number(record.record.createdAt) ?? now,
    updatedAt: Number(record.record.updatedAt) ?? now,
  };
}

export async function apiDeleteCampaign(id: string): Promise<void> {
  await apiClient.deleteCampaign(id);
}

// ── Contents (API) ──

export async function apiGetContents(): Promise<ContentItem[]> {
  const items = await apiClient.listContents();
  return items.map((item) => ({
    id: String(item.id),
    campaignId: (item.campaignId as string) ?? undefined,
    designId: (item.designId as string) ?? undefined,
    title: String(item.title),
    format: (item.format as ContentItemFormat) ?? "post",
    status: (item.status as ContentStatus) ?? "Borrador",
    scheduledDate: String(item.scheduledDate),
    caption: String(item.caption),
    slides: (item.slides as ContentItem["slides"] | undefined),
    createdAt: Number(item.createdAt) ?? Date.now(),
    updatedAt: Number(item.updatedAt) ?? Date.now(),
  })) as unknown as ContentItem[];
}

export async function apiSaveContent(input: ContentInput): Promise<ContentItem> {
  const now = Date.now();
  const payload: Record<string, unknown> = {
    ...(input.campaignId ? { campaignId: input.campaignId } : {}),
    ...(input.designId ? { designId: input.designId } : {}),
    title: input.title,
    format: input.format,
    status: input.status,
    scheduledDate: input.scheduledDate,
    caption: input.caption,
    ...(input.slides ? { slides: input.slides } : {}),
    ...(input.id ? { id: input.id } : {}),
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    ...(input.updatedAt ? { updatedAt: input.updatedAt } : {}),
  };
  const result = await apiClient.createContent(payload);
  const record = await apiClient.getContent(result.id);
  return {
    id: String(record.record.id),
    campaignId: (record.record.campaignId as string) ?? undefined,
    designId: (record.record.designId as string) ?? undefined,
    title: String(record.record.title),
    format: (record.record.format as ContentItemFormat) ?? "post",
    status: (record.record.status as ContentStatus) ?? "Borrador",
    scheduledDate: String(record.record.scheduledDate),
    caption: String(record.record.caption),
    slides: (record.record.slides as ContentItem["slides"] | undefined),
    createdAt: Number(record.record.createdAt) ?? now,
    updatedAt: Number(record.record.updatedAt) ?? now,
  };
}

export async function apiDeleteContent(id: string): Promise<void> {
  await apiClient.deleteContent(id);
}

/** Reprograma un contenido aprobado sin crear copias: PATCH semántico sobre el
 * mismo registro (mismo id, mismo designId, mismas campañas y estado). Solo
 * cambian la fecha programada y updatedAt. Confirma con una lectura de vuelta;
 * si la fecha no quedó aplicada, lanza error sin retroceder a local. */
export async function apiRescheduleContent(id: string, date: string): Promise<ContentItem> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Fecha inválida: usa YYYY-MM-DD");
  const current = await apiClient.getContent(id);
  const record = { ...current.record, scheduledDate: date, updatedAt: Date.now() };
  await apiClient.updateContent(id, record);
  const confirmed = await apiClient.getContent(id);
  if (String(confirmed.record.scheduledDate) !== date) {
    throw new Error("No se pudo confirmar la nueva fecha en D1; no se creó ningún trabajo.");
  }
  return {
    id: String(confirmed.record.id),
    campaignId: (confirmed.record.campaignId as string) ?? undefined,
    designId: (confirmed.record.designId as string) ?? undefined,
    title: String(confirmed.record.title),
    format: (confirmed.record.format as ContentItemFormat) ?? "post",
    status: (confirmed.record.status as ContentStatus) ?? "Borrador",
    scheduledDate: String(confirmed.record.scheduledDate),
    caption: String(confirmed.record.caption),
    slides: (confirmed.record.slides as ContentItem["slides"] | undefined),
    createdAt: Number(confirmed.record.createdAt) ?? Date.now(),
    updatedAt: Number(confirmed.record.updatedAt) ?? Date.now(),
  };
}
