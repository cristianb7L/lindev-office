"use client";

/**
 * Puente Creative Engine 2.1 → Marketing Studio.
 *
 * Convierte diseños estructurados (CreativeDesignRecord) en piezas de la
 * Biblioteca de Contenido (ContentItem) y viceversa, conservando el vínculo
 * mediante `designId` en la pieza y campos opcionales en el diseño. El
 * contenido legacy (carruseles de 5 slides sin diseño) sigue funcionando
 * sin cambios: la conversión inversa solo reconstruye un diseño editable.
 */
import { creativeDirector } from "./director";
import { INITIAL_FAMILIES, createStarterContent, FORMAT_LABELS } from "./renderers";
import { getCreativeDesigns } from "./storage";
import {
  sanitizeNoHashtags,
  type CarouselSlideData,
  type ContentItem,
  type ContentItemFormat,
} from "../marketing-storage";
import type { ContentFormat, CreativeDesignRecord, StructuredContent } from "./types";

export const CONTENT_FORMAT_TO_ROW: Record<ContentFormat, ContentItemFormat> = {
  post: "post",
  carousel: "carrusel",
  reel: "reel",
  story: "historia",
};

export const ROW_FORMAT_TO_CONTENT: Record<ContentItemFormat, ContentFormat> = {
  carrusel: "carousel",
  post: "post",
  reel: "reel",
  historia: "story",
};

export function rowFormatLabel(format: ContentItemFormat): string {
  return FORMAT_LABELS[ROW_FORMAT_TO_CONTENT[format]];
}

/** Row formats that should carry the fixed 5-slide panoramic structure. */
export function rowFormatHasSlides(format: ContentItemFormat): boolean {
  return format === "carrusel" || format === "post";
}

// ── Pieza → diseño ─────────────────────────────────────────────────────

/**
 * Devuelve el diseño vinculado si sigue existiendo; `null` si la pieza no
 * tiene diseño o fue eliminado (la biblioteca debe mostrar un estado de
 * respaldo en lugar de una referencia rota).
 */
export function getLinkedDesign(designId: string | undefined): CreativeDesignRecord | null {
  if (!designId) return null;
  return getCreativeDesigns().find((design) => design.id === designId) ?? null;
}

/**
 * Reconstruye un diseño editable desde una pieza de la biblioteca.
 * Si la pieza tiene un diseño vinculado y vigente, se devuelve ese registro.
 * Las piezas legacy de carrusel/post recuperan la familia base de su formato.
 */
export function contentItemToDesign(item: ContentItem): CreativeDesignRecord {
  const format = ROW_FORMAT_TO_CONTENT[item.format];
  const linked = getLinkedDesign(item.designId);
  if (linked) return linked;

  const starter = createStarterContent(format);
  const rowSlides = item.slides ?? [];
  const caption = sanitizeNoHashtags(item.caption || "");
  const lastSlide = rowSlides[rowSlides.length - 1];

  const content: StructuredContent = {
    eyebrow: rowSlides[0]?.eyebrow || starter.eyebrow,
    title: item.title || starter.title,
    subtitle: rowSlides[1]?.bodyText || undefined,
    bodyText: caption || rowSlides[0]?.bodyText || starter.bodyText,
    badge: starter.badge,
    ctaText: lastSlide?.callToAction || starter.ctaText,
    ...(item.format === "carrusel" && rowSlides.length === 5
      ? {
          slides: rowSlides.map((slide) => ({
            slideNumber: slide.slideNumber,
            eyebrow: slide.eyebrow,
            title: slide.title,
            bodyText: slide.bodyText,
            visualHighlight: slide.visualHighlight,
          })),
        }
      : {}),
  };

  const proposal = creativeDirector.generateProposals({
    format,
    topic: item.title || starter.title,
    objective: "brand_authority",
    audience: "founders_ceos",
    manualFamilyId: INITIAL_FAMILIES[format],
    existingContent: content,
  })[0];

  return {
    id: item.designId ?? "",
    title: item.title || proposal.content.title,
    format,
    visualFamilyId: proposal.family.id,
    artDirection: proposal.artDirection,
    content: proposal.content,
    status: item.status,
    createdAt: 0,
    updatedAt: 0,
  };
}

// ── Diseño → pieza ────────────────────────────────────────────────────

const SLIDE_COUNT = 5;

type FixedSlides = NonNullable<ContentItem["slides"]>;

function placeholderSlide(number: 1 | 2 | 3 | 4 | 5, title: string): CarouselSlideData {
  return {
    slideNumber: number,
    eyebrow: "LINDEV AI STUDIO",
    title: title || "Por definir",
    bodyText: "",
    visualHighlight: `0${number} // LINDEV`,
  };
}

/**
 * Normaliza el párrafo flexible de slides del diseño a la fila fija de 5
 * slides que exige la Biblioteca legacy. Rellena con placeholders neutros;
 * el CTA del diseño viaja al slide 5.
 */
export function normalizeDesignSlides(design: CreativeDesignRecord): FixedSlides {
  const source = design.content.slides ?? [];
  return [1, 2, 3, 4, 5].map((number) => {
    const slide = source[number - 1];
    if (!slide) return placeholderSlide(number as 1 | 2 | 3 | 4 | 5, design.content.title);
    return {
      slideNumber: number as 1 | 2 | 3 | 4 | 5,
      eyebrow: slide.eyebrow,
      title: slide.title,
      bodyText: slide.bodyText,
      visualHighlight: slide.visualHighlight,
      callToAction: number === SLIDE_COUNT ? design.content.ctaText || undefined : undefined,
    };
  }) as FixedSlides;
}

/** Caption derivada del contenido del diseño, siempre sin hashtags. */
export function deriveDesignCaption(design: CreativeDesignRecord): string {
  const { format, content } = design;
  const body = format === "carousel"
    ? (content.slides ?? []).map((slide) => slide.bodyText).filter(Boolean).join("\n\n")
    : content.bodyText;
  return [content.title, body, content.ctaText]
    .map((text) => sanitizeNoHashtags((text || "").trim()))
    .filter(Boolean)
    .join("\n\n");
}

export interface DesignToItemOptions {
  /** Campaign the piece gets attached to, if any. */
  campaignId?: string;
  /** Scheduled publication date (YYYY-MM-DD). */
  scheduledDate?: string;
  /** Existing library row id, when updating a linked row in place. */
  contentId?: string;
}

/**
 * Convierte un diseño en una pieza de la biblioteca conservando el vínculo
 * (`designId`). Reel e Historia no llevan la estructura de 5 slides: la pieza
 * referencia directamente el diseño de Creative Engine.
 */
export function designToContentItem(
  design: CreativeDesignRecord,
  options: DesignToItemOptions = {},
): ContentItem {
  const format = CONTENT_FORMAT_TO_ROW[design.format];
  const now = Date.now();
  return {
    id: options.contentId || `content_${now}_${Math.random().toString(36).substring(2, 6)}`,
    campaignId: options.campaignId || undefined,
    designId: design.id || undefined,
    title: design.title,
    format,
    status: design.status,
    scheduledDate: options.scheduledDate || new Date().toISOString().split("T")[0],
    caption: deriveDesignCaption(design),
    ...(rowFormatHasSlides(format) ? { slides: normalizeDesignSlides(design) } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Campos de la pieza que deben reproyectarse cuando se guarda una nueva
 * versión del diseño vinculado (título, estado, caption y slides).
 */
export function designFieldsForLinkedItem(design: CreativeDesignRecord): Partial<ContentItem> {
  const format = CONTENT_FORMAT_TO_ROW[design.format];
  return {
    title: design.title,
    status: design.status,
    caption: deriveDesignCaption(design),
    ...(rowFormatHasSlides(format) ? { slides: normalizeDesignSlides(design) } : {}),
  };
}
