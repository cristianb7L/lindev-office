"use client";

export type CampaignStatus = "Planificada" | "Activa" | "Completada" | "Pausada";
export type ContentStatus = "Borrador" | "Revisión" | "Aprobado";

export interface Campaign {
  id: string;
  name: string;
  objective: string;
  targetAudience: string;
  startDate: string;
  endDate: string;
  status: CampaignStatus;
  createdAt: number;
  updatedAt: number;
}

export interface CarouselSlideData {
  slideNumber: 1 | 2 | 3 | 4 | 5;
  eyebrow: string;
  title: string;
  bodyText: string;
  visualHighlight: string;
  callToAction?: string;
}

/** Row formats accepted by the content library. Reel/story items come from Creative Engine designs. */
export type ContentItemFormat = "carrusel" | "post" | "reel" | "historia";

export interface ContentItem {
  id: string;
  campaignId?: string;
  /** Creative Engine design record linked to this item; its artwork drives previews and exports. */
  designId?: string;
  title: string;
  format: ContentItemFormat;
  status: ContentStatus;
  scheduledDate: string;
  caption: string;
  /** Fixed 5-slide panoramic structure for carousels and posts. Undefined for reel/story pieces created from Creative Engine. */
  slides?: [
    CarouselSlideData,
    CarouselSlideData,
    CarouselSlideData,
    CarouselSlideData,
    CarouselSlideData
  ];
  createdAt: number;
  updatedAt: number;
}

const STORAGE_KEY_CAMPAIGNS = "lindev_marketing_campaigns";
const STORAGE_KEY_CONTENTS = "lindev_marketing_contents";

/**
 * Clean any hashtags from text to strictly enforce LinDev brand guidelines.
 */
export function sanitizeNoHashtags(text: string, trim = true): string {
  const clean = text.replace(/#[\p{L}\p{N}_]+/gu, "").replace(/#+/g, "");
  return trim ? clean.trim() : clean;
}

/**
 * Returns default 5-slide structure for a new panoramic carousel.
 */
export function createDefaultSlides(title: string = "Nuevo Carrusel"): [
  CarouselSlideData,
  CarouselSlideData,
  CarouselSlideData,
  CarouselSlideData,
  CarouselSlideData
] {
  return [
    {
      slideNumber: 1,
      eyebrow: "LINDEV AI STUDIO",
      title: title || "Arquitectura de Agentes Autónomos",
      bodyText: "Cómo diseñar sistemas de software que operan en paralelo con memoria persistente y validación automática.",
      visualHighlight: "01 // PORTADA PANORÁMICA",
    },
    {
      slideNumber: 2,
      eyebrow: "EL PROBLEMA",
      title: "Los agentes aislados fallan sin contexto",
      bodyText: "Cuando una IA no conserva memoria de sesión ni control de versiones, genera código inconsistente y loops infinitos de corrección.",
      visualHighlight: "02 // DIAGNÓSTICO",
    },
    {
      slideNumber: 3,
      eyebrow: "LA SOLUCIÓN LINDEV",
      title: "Aislamiento por Git Worktrees",
      bodyText: "Cada agente trabaja en una rama física aislada. Ningún cambio toca la rama principal hasta ser verificado por un reviewer.",
      visualHighlight: "03 // INGENIERÍA",
    },
    {
      slideNumber: 4,
      eyebrow: "MEMORIA CUÁDRUPLE",
      title: "Desde L0 hasta Conocimiento Compartido",
      bodyText: "Memoria estructurada en 4 capas: ventana efímera, resumen de sesión, hechos aprendidos con deduplicación y conocimiento global.",
      visualHighlight: "04 // ARQUITECTURA",
    },
    {
      slideNumber: 5,
      eyebrow: "CONCLUSIÓN & CTA",
      title: "Construye tu Agencia con LinDev",
      bodyText: "Controla agentes locales sin dependencias de nube innecesarias. Guarda este carrusel y visita lindev.ai.",
      visualHighlight: "05 // LLAMADA A LA ACCIÓN",
      callToAction: "Visita lindev.ai para explorar la arquitectura completa.",
    },
  ];
}

// ── Campaigns Operations ──────────────────────────────────────────

export function getCampaigns(): Campaign[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CAMPAIGNS);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (err) {
    console.error("[MarketingStorage] Failed to read campaigns:", err);
    return [];
  }
}

export function saveCampaign(campaign: Omit<Campaign, "id" | "createdAt" | "updatedAt"> & { id?: string }): Campaign {
  const campaigns = getCampaigns();
  const now = Date.now();

  if (campaign.id) {
    const index = campaigns.findIndex((c) => c.id === campaign.id);
    if (index !== -1) {
      const updated: Campaign = {
        ...campaigns[index],
        ...campaign,
        id: campaign.id,
        updatedAt: now,
      };
      campaigns[index] = updated;
      localStorage.setItem(STORAGE_KEY_CAMPAIGNS, JSON.stringify(campaigns));
      return updated;
    }
  }

  const newCampaign: Campaign = {
    ...campaign,
    id: campaign.id || `camp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    createdAt: now,
    updatedAt: now,
  };
  campaigns.unshift(newCampaign);
  localStorage.setItem(STORAGE_KEY_CAMPAIGNS, JSON.stringify(campaigns));
  return newCampaign;
}

export function deleteCampaign(id: string): void {
  const campaigns = getCampaigns().filter((c) => c.id !== id);
  localStorage.setItem(STORAGE_KEY_CAMPAIGNS, JSON.stringify(campaigns));
}

// ── Contents Operations ───────────────────────────────────────────

export function getContents(): ContentItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CONTENTS);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (err) {
    console.error("[MarketingStorage] Failed to read contents:", err);
    return [];
  }
}

export function getContentById(id: string): ContentItem | null {
  const contents = getContents();
  return contents.find((c) => c.id === id) || null;
}

export function saveContent(content: Omit<ContentItem, "id" | "createdAt" | "updatedAt"> & { id?: string }): ContentItem {
  const contents = getContents();
  const now = Date.now();

  const cleanCaption = sanitizeNoHashtags(content.caption || "");

  if (content.id) {
    const index = contents.findIndex((c) => c.id === content.id);
    if (index !== -1) {
      const updated: ContentItem = {
        ...contents[index],
        ...content,
        caption: cleanCaption,
        id: content.id,
        updatedAt: now,
      };
      contents[index] = updated;
      localStorage.setItem(STORAGE_KEY_CONTENTS, JSON.stringify(contents));
      return updated;
    }
  }

  const newContent: ContentItem = {
    ...content,
    id: content.id || `content_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    caption: cleanCaption,
    createdAt: now,
    updatedAt: now,
  };
  contents.unshift(newContent);
  localStorage.setItem(STORAGE_KEY_CONTENTS, JSON.stringify(contents));
  return newContent;
}

export function deleteContent(id: string): void {
  const contents = getContents().filter((c) => c.id !== id);
  localStorage.setItem(STORAGE_KEY_CONTENTS, JSON.stringify(contents));
}
