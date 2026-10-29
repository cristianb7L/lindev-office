import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { creativeDirector } from "../src/lib/creative-engine/director";
import { createStarterContent, INITIAL_FAMILIES } from "../src/lib/creative-engine/renderers";
import { getCreativeDesigns, saveCreativeDesign } from "../src/lib/creative-engine/storage";
import {
  CONTENT_FORMAT_TO_ROW,
  ROW_FORMAT_TO_CONTENT,
  contentItemToDesign,
  designFieldsForLinkedItem,
  designToContentItem,
  deriveDesignCaption,
  getLinkedDesign,
  normalizeDesignSlides,
  rowFormatHasSlides,
} from "../src/lib/creative-engine/bridge";
import type { ContentFormat, CreativeDesignRecord } from "../src/lib/creative-engine/types";
import type { ContentItem, ContentItemFormat } from "../src/lib/marketing-storage";

const memory = new Map<string, string>();
const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => { memory.set(key, value); } };
Object.defineProperty(globalThis, "window", { value: {}, configurable: true });
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
beforeEach(() => memory.clear());

function design(format: ContentFormat): CreativeDesignRecord {
  const proposal = creativeDirector.generateProposals({ format, topic: "Arquitectura multiagente", objective: "brand_authority", audience: "founders_ceos", manualFamilyId: INITIAL_FAMILIES[format], existingContent: createStarterContent(format) })[0];
  return { id: "", title: proposal.content.title, format, visualFamilyId: proposal.family.id, artDirection: proposal.artDirection, content: proposal.content, status: "Borrador", createdAt: 0, updatedAt: 0 };
}

function partialCarousel(): CreativeDesignRecord {
  const item = design("carousel");
  item.content.slides = item.content.slides!.slice(0, 2);
  return item;
}

test("format vocabularies stay synchronized in both directions", () => {
  const pairs: Array<[ContentItemFormat, ContentFormat]> = [["carrusel", "carousel"], ["post", "post"], ["reel", "reel"], ["historia", "story"]];
  for (const [row, creative] of pairs) assert.deepEqual(CONTENT_FORMAT_TO_ROW[creative], row);
  for (const [row, creative] of pairs) assert.deepEqual(ROW_FORMAT_TO_CONTENT[row], creative);
  assert.equal(rowFormatHasSlides("carrusel"), true);
  assert.equal(rowFormatHasSlides("post"), true);
  assert.equal(rowFormatHasSlides("reel"), false);
  assert.equal(rowFormatHasSlides("historia"), false);
});

test("carousel designs become library rows with the fixed 5-slide structure and untouched link", () => {
  const saved = saveCreativeDesign(design("carousel"));
  const item = designToContentItem(saved, { campaignId: "camp_1", scheduledDate: "2026-11-05" });
  assert.equal(item.designId, saved.id);
  assert.equal(item.campaignId, "camp_1");
  assert.equal(item.scheduledDate, "2026-11-05");
  assert.equal(item.format, "carrusel");
  assert.equal(item.status, "Borrador");
  assert.equal(item.slides!.length, 5);
  assert.deepEqual(item.slides!.map((slide) => slide.slideNumber), [1, 2, 3, 4, 5]);
  assert.equal(item.slides![4].callToAction, saved.content.ctaText);
  assert.ok(!item.caption?.includes("#"), "la caption no lleva hashtags");
});

test("designs with fewer slides get padded placeholders instead of broken rows", () => {
  const item = designToContentItem(partialCarousel());
  assert.equal(item.slides!.length, 5);
  assert.equal(item.slides![0].title, item.title);
  assert.equal(item.slides![2].eyebrow, "LINDEV AI STUDIO");
});

test("reel and story designs become linked rows without the panoramic structure", () => {
  for (const format of ["reel", "story"] as ContentFormat[]) {
    const saved = saveCreativeDesign(design(format));
    const item = designToContentItem(saved);
    assert.equal(item.designId, saved.id);
    assert.ok(!("slides" in item) || item.slides === undefined);
    const rowFormat = CONTENT_FORMAT_TO_ROW[format];
    assert.ok(!rowFormatHasSlides(rowFormat));
  }
});

test("caption derives title, body and CTA without hashtags", () => {
  const post = design("post");
  post.content.title = "Título #marketing";
  post.content.bodyText = "Cuerpo del texto";
  post.content.ctaText = "Visita lindev.ai #link";
  const caption = deriveDesignCaption(post);
  assert.equal(caption, "Título\n\nCuerpo del texto\n\nVisita lindev.ai");
});

test("round trip preserves title, format, status and the five slides", () => {
  const saved = saveCreativeDesign(design("carousel"));
  const item = designToContentItem(saved, { scheduledDate: "2026-11-20" });
  const rebuilt = contentItemToDesign(item);
  assert.equal(rebuilt.format, "carousel");
  assert.equal(rebuilt.title, saved.title);
  assert.equal(rebuilt.status, saved.status);
  assert.equal(rebuilt.content.slides!.length, 5);
  assert.deepEqual(rebuilt.content.slides!.map((slide) => slide.title), (saved.content.slides ?? []).map((slide) => slide.title));
  rebuilt.title = "Título nuevo";
  rebuilt.content = {
    ...rebuilt.content,
    title: "Título nuevo",
    slides: rebuilt.content.slides!.map((slide, index) => (index === 0 ? { ...slide, title: "Título nuevo" } : slide)),
  };
  const projected = designFieldsForLinkedItem(rebuilt);
  assert.equal(projected.title, "Título nuevo");
  assert.equal(projected.slides![0].title, "Título nuevo");
});

test("legacy carousel rows rebuild editable designs without losing slide copy", () => {
  const legacy: ContentItem = {
    id: "content_legacy",
    title: "Carrusel historia",
    format: "carrusel",
    status: "Revisión",
    scheduledDate: "2026-11-01",
    caption: "Caption sin hashtags",
    slides: normalizeDesignSlides(design("carousel")),
    createdAt: 1,
    updatedAt: 1,
  };
  const rebuilt = contentItemToDesign(legacy);
  assert.equal(rebuilt.format, "carousel");
  assert.equal(rebuilt.id, "", "las piezas legacy no inventan un designId");
  assert.equal(rebuilt.status, "Revisión");
  assert.equal(rebuilt.content.slides!.length, 5);
  assert.equal(rebuilt.content.slides![2].bodyText, legacy.slides![2].bodyText);
});

test("linked rows resolve to their live design; removed designs fail gracefully", () => {
  const saved = saveCreativeDesign(design("post"));
  const item = designToContentItem(saved);
  assert.equal(getLinkedDesign(item.designId)!.id, saved.id);
  assert.equal(getLinkedDesign(undefined), null);
  memory.set("lindev_creative_designs", "[]");
  assert.equal(getLinkedDesign(item.designId), null, "diseño eliminado: la biblioteca debe usar su estado de respaldo");
  const rebuilt = contentItemToDesign(item);
  assert.equal(rebuilt.format, "post");
  assert.equal(rebuilt.title, item.title);
});

test("sending updates existing linked rows in place when contentId is provided", () => {
  const saved = saveCreativeDesign(design("story"));
  const first = designToContentItem(saved, { campaignId: "camp_9" });
  Object.assign(first, designFieldsForLinkedItem({ ...saved, title: "Historia actualizada", status: "Aprobado" }));
  assert.equal(first.status, "Aprobado");
  assert.equal(first.title, "Historia actualizada");
  assert.deepEqual(getCreativeDesigns().map((d) => d.format), ["story"]);
});
