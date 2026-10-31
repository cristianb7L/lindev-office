"use client";

import type {
  Campaign,
  CampaignStatus,
  ContentItem,
  ContentStatus,
  ContentItemFormat,
  CarouselSlideData,
} from "@/lib/marketing-storage";
import { sanitizeNoHashtags, createDefaultSlides } from "@/lib/marketing-storage";
import { apiClient, type StorageMode } from "@/lib/api-client";

const STORAGE_MODE_KEY = "lindev_storage_mode";

function readStorageMode(): StorageMode {
  if (typeof window === "undefined") return "local";
  try {
    const raw = localStorage.getItem(STORAGE_MODE_KEY);
    if (raw === "local" || raw === "cloud") return raw;
  } catch { /* ignore */ }
  return "local";
}

let storageMode: StorageMode = readStorageMode();

export function getStorageMode(): StorageMode {
  return storageMode;
}

export function setStorageMode(mode: StorageMode) {
  storageMode = mode;
  apiClient.setMode(mode);
  if (typeof window !== "undefined") {
    try { localStorage.setItem(STORAGE_MODE_KEY, mode); } catch { /* ignore */ }
  }
}

function toCampaign(record: Record<string, unknown>): Campaign {
  return {
    id: String(record.id ?? ""),
    name: String(record.name ?? ""),
    objective: String(record.objective ?? ""),
    targetAudience: String(record.targetAudience ?? ""),
    startDate: String(record.startDate ?? ""),
    endDate: String(record.endDate ?? ""),
    status: (record.status ?? "Planificada") as CampaignStatus,
    createdAt: Number(record.createdAt ?? Date.now()),
    updatedAt: Number(record.updatedAt ?? Date.now()),
  };
}

function toContentItem(record: Record<string, unknown>): ContentItem {
  return {
    id: String(record.id ?? ""),
    campaignId: record.campaignId ? String(record.campaignId) : undefined,
    designId: record.designId ? String(record.designId) : undefined,
    title: String(record.title ?? ""),
    format: (record.format ?? "carrusel") as ContentItemFormat,
    status: (record.status ?? "Borrador") as ContentStatus,
    scheduledDate: String(record.scheduledDate ?? ""),
    caption: String(record.caption ?? ""),
    slides: record.slides as ContentItem["slides"],
    createdAt: Number(record.createdAt ?? Date.now()),
    updatedAt: Number(record.updatedAt ?? Date.now()),
  };
}

export async function getCampaigns(): Promise<Campaign[]> {
  if (storageMode === "local") {
    const { getCampaigns: getLocalCampaigns } = await import("@/lib/marketing-storage");
    return getLocalCampaigns();
  }
  const items = await apiClient.listCampaigns();
  return items.map(toCampaign);
}

/** Datos de entrada para guardar una campaña (modo cloud requiere id/createdAt/updatedAt). */
type CampaignSaveInput = {
  name: string;
  objective: string;
  targetAudience: string;
  startDate: string;
  endDate: string;
  status: CampaignStatus;
  id?: string;
  createdAt?: number;
  updatedAt?: number;
};

export async function saveCampaign(campaign: CampaignSaveInput): Promise<Campaign> {
  if (storageMode === "local") {
    const { saveCampaign: saveLocalCampaign } = await import("@/lib/marketing-storage");
    return saveLocalCampaign(campaign as Parameters<typeof saveLocalCampaign>[0]);
  }
  const now = Date.now();
  const id = campaign.id || `camp_${now}_${Math.random().toString(36).substring(2, 6)}`;

  if (campaign.id) {
    await apiClient.updateCampaign(campaign.id, {
      id: campaign.id,
      name: campaign.name,
      objective: campaign.objective,
      targetAudience: campaign.targetAudience,
      startDate: campaign.startDate,
      endDate: campaign.endDate,
      status: campaign.status,
      createdAt: campaign.createdAt ?? now,
      updatedAt: now,
    });
    const { record } = await apiClient.getCampaign(campaign.id);
    return toCampaign(record);
  }
  const { id: createdId } = await apiClient.createCampaign({
    id,
    name: campaign.name,
    objective: campaign.objective,
    targetAudience: campaign.targetAudience,
    startDate: campaign.startDate,
    endDate: campaign.endDate,
    status: campaign.status,
    createdAt: now,
    updatedAt: now,
  });
  const { record } = await apiClient.getCampaign(createdId);
  return toCampaign(record);
}

export async function deleteCampaign(id: string): Promise<void> {
  if (storageMode === "local") {
    const { deleteCampaign: deleteLocalCampaign } = await import("@/lib/marketing-storage");
    return deleteLocalCampaign(id);
  }
  await apiClient.deleteCampaign(id);
}

export async function getContents(): Promise<ContentItem[]> {
  if (storageMode === "local") {
    const { getContents: getLocalContents } = await import("@/lib/marketing-storage");
    return getLocalContents();
  }
  const items = await apiClient.listContents();
  return items.map(toContentItem);
}

export async function getContentById(id: string): Promise<ContentItem | null> {
  if (storageMode === "local") {
    const { getContentById: getLocalContentById } = await import("@/lib/marketing-storage");
    return getLocalContentById(id);
  }
  try {
    const { record } = await apiClient.getContent(id);
    return toContentItem(record);
  } catch {
    return null;
  }
}

/** Datos de entrada para guardar un contenido (modo cloud requiere id/createdAt/updatedAt). */
type ContentSaveInput = {
  campaignId?: string;
  designId?: string;
  title: string;
  format: ContentItemFormat;
  status: ContentStatus;
  scheduledDate: string;
  caption: string;
  slides?: unknown[];
  id?: string;
  createdAt?: number;
  updatedAt?: number;
};

export async function saveContent(content: ContentSaveInput): Promise<ContentItem> {
  if (storageMode === "local") {
    const { saveContent: saveLocalContent } = await import("@/lib/marketing-storage");
    return saveLocalContent(content as Parameters<typeof saveLocalContent>[0]);
  }
  const cleanCaption = sanitizeNoHashtags(content.caption || "");
  const now = Date.now();
  const id = content.id || `content_${now}_${Math.random().toString(36).substring(2, 6)}`;
  const payload: Record<string, unknown> = {
    ...content,
    id,
    caption: cleanCaption,
    createdAt: content.createdAt ?? now,
    updatedAt: now,
  };

  if (content.id) {
    await apiClient.updateContent(content.id, payload);
    const { record } = await apiClient.getContent(content.id);
    return toContentItem(record);
  }
  const { id: createdId } = await apiClient.createContent(payload);
  const { record } = await apiClient.getContent(createdId);
  return toContentItem(record);
}

export async function deleteContent(id: string): Promise<void> {
  if (storageMode === "local") {
    const { deleteContent: deleteLocalContent } = await import("@/lib/marketing-storage");
    return deleteLocalContent(id);
  }
  await apiClient.deleteContent(id);
}

export { sanitizeNoHashtags, createDefaultSlides };
export type { Campaign, CampaignStatus, ContentItem, ContentStatus, ContentItemFormat, CarouselSlideData, StorageMode };
