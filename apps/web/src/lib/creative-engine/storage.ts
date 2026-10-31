"use client";

import type { CreativeDesignRecord, ContentFormat, VisualFamilyId } from "./types";
import { getFamilyById } from "./families";

const STORAGE_KEY_DESIGNS = "lindev_creative_designs";
const STORAGE_KEY_HISTORY = "lindev_creative_history";

interface HistoryEntry {
  format: ContentFormat;
  familyId: VisualFamilyId;
  timestamp: number;
}

function isDesignRecord(value: unknown): value is CreativeDesignRecord {
  if (!value || typeof value !== "object") return false;
  const d = value as CreativeDesignRecord;
  const baseValidation = typeof d.id === "string" && typeof d.title === "string"
    && getFamilyById(d.visualFamilyId)?.format === d.format
    && !!d.artDirection?.composition && !!d.artDirection?.visualAssets
    && !!d.artDirection?.colorStrategy && !!d.artDirection?.typographyHierarchy
    && d.artDirection.visualFamilyId === d.visualFamilyId
    && typeof d.content?.title === "string" && typeof d.content?.eyebrow === "string"
    && typeof d.content?.bodyText === "string"
    && [d.content.subtitle, d.content.badge, d.content.ctaText].every((text) => text === undefined || typeof text === "string")
    && (d.format !== "carousel" || (Array.isArray(d.content.slides) && d.content.slides.length > 0 && d.content.slides.every((slide) =>
      slide && [slide.title, slide.eyebrow, slide.bodyText, slide.visualHighlight].every((text) => typeof text === "string"))));
  const linkFields = value as { campaignId?: unknown; scheduledDate?: unknown };
  return baseValidation
    && (linkFields.campaignId === undefined || typeof linkFields.campaignId === "string")
    && (linkFields.scheduledDate === undefined || typeof linkFields.scheduledDate === "string");
}

export function getCreativeDesigns(): CreativeDesignRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DESIGNS);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isDesignRecord) : [];
  } catch (err) {
    console.error("[CreativeStorage] Failed to read designs:", err);
    return [];
  }
}

export function saveCreativeDesign(
  design: Omit<CreativeDesignRecord, "id" | "createdAt" | "updatedAt"> & { id?: string; createdAt?: number; updatedAt?: number }
): CreativeDesignRecord {
  const designs = getCreativeDesigns();
  const now = Date.now();

  if (design.id) {
    const idx = designs.findIndex((d) => d.id === design.id);
    if (idx !== -1) {
      const updated: CreativeDesignRecord = {
        ...designs[idx],
        ...design,
        id: design.id,
        updatedAt: now,
      };
      designs[idx] = updated;
      localStorage.setItem(STORAGE_KEY_DESIGNS, JSON.stringify(designs));
      recordFamilyUsage(design.format, design.visualFamilyId);
      return updated;
    }
  }

  const newDesign: CreativeDesignRecord = {
    ...design,
    id: design.id || `cd_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    createdAt: design.createdAt || now,
    updatedAt: now,
  };
  designs.unshift(newDesign);
  localStorage.setItem(STORAGE_KEY_DESIGNS, JSON.stringify(designs));
  recordFamilyUsage(design.format, design.visualFamilyId);
  return newDesign;
}

export function deleteCreativeDesign(id: string): void {
  const designs = getCreativeDesigns().filter((d) => d.id !== id);
  localStorage.setItem(STORAGE_KEY_DESIGNS, JSON.stringify(designs));
}

// ── Family History & Repetition Penalty ────────────────────────────

export function recordFamilyUsage(format: ContentFormat, familyId: VisualFamilyId): void {
  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_HISTORY);
    const history: HistoryEntry[] = raw ? JSON.parse(raw) : [];

    history.unshift({
      format,
      familyId,
      timestamp: Date.now(),
    });

    // Keep last 30 entries
    const trimmed = history.slice(0, 30);
    localStorage.setItem(STORAGE_KEY_HISTORY, JSON.stringify(trimmed));
  } catch (err) {
    console.error("[CreativeStorage] Failed to record family usage:", err);
  }
}

export function getRecentFamilyUsage(format: ContentFormat, count: number = 4): VisualFamilyId[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY_HISTORY);
    if (!raw) return [];
    const history: HistoryEntry[] = JSON.parse(raw);
    const formatEntries = history.filter((h) => h.format === format);
    // Unique in order of recency
    const seen = new Set<VisualFamilyId>();
    const result: VisualFamilyId[] = [];
    for (const entry of formatEntries) {
      if (!seen.has(entry.familyId)) {
        seen.add(entry.familyId);
        result.push(entry.familyId);
        if (result.length >= count) break;
      }
    }
    return result;
  } catch (err) {
    console.error("[CreativeStorage] Failed to get recent usage:", err);
    return [];
  }
}
