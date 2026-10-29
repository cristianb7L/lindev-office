import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import JSZip from "jszip";
import { creativeDirector } from "../src/lib/creative-engine/director";
import { VISUAL_FAMILIES } from "../src/lib/creative-engine/families";
import { getCreativeDesigns, getRecentFamilyUsage, saveCreativeDesign } from "../src/lib/creative-engine/storage";
import { AVAILABLE_FAMILY_IDS, createStarterContent, INITIAL_FAMILIES, renderCreativeSvg } from "../src/lib/creative-engine/renderers";
import { buildCreativeZip } from "../src/lib/creative-engine/exporter";
import { sanitizeNoHashtags } from "../src/lib/marketing-storage";
import type { ContentFormat, CreativeDesignRecord } from "../src/lib/creative-engine/types";

const memory = new Map<string, string>();
const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => { memory.set(key, value); } };
Object.defineProperty(globalThis, "window", { value: {}, configurable: true });
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
beforeEach(() => memory.clear());

function design(format: ContentFormat): CreativeDesignRecord {
  const proposal = creativeDirector.generateProposals({ format, topic: "Dirección creativa", objective: "brand_authority", audience: "founders_ceos", manualFamilyId: INITIAL_FAMILIES[format], existingContent: createStarterContent(format) })[0];
  return { id: "", title: proposal.content.title, format, visualFamilyId: proposal.family.id, artDirection: proposal.artDirection, content: proposal.content, status: "Borrador", createdAt: 0, updatedAt: 0 };
}

test("catalog remains at 32 families; recommendations only offer implemented renderers", () => {
  assert.equal(VISUAL_FAMILIES.length, 32);
  for (const format of Object.keys(INITIAL_FAMILIES) as ContentFormat[]) {
    const proposals = creativeDirector.generateProposals({ format, topic: "Prueba", objective: "technical_education", audience: "ctos_engineers", availableFamilyIds: AVAILABLE_FAMILY_IDS });
    assert.deepEqual(proposals.map((p) => p.family.id), [INITIAL_FAMILIES[format]]);
    assert.equal(proposals[0].content.dataPoints, undefined);
  }
  assert.deepEqual(creativeDirector.generateProposals({ format: "post", topic: "Prueba", objective: "brand_authority", audience: "founders_ceos", manualFamilyId: INITIAL_FAMILIES.story }), []);
});

test("director preserves edited content, including intentionally empty fields and extra structured assets", () => {
  const content = { ...createStarterContent("reel"), title: "", eyebrow: "", ctaText: "", codeSnippet: "const context = true", chatMessages: [{ sender: "user" as const, text: "Contexto" }] };
  const proposal = creativeDirector.generateProposals({ format: "reel", topic: "No sustituir", objective: "brand_authority", audience: "founders_ceos", existingContent: content, availableFamilyIds: AVAILABLE_FAMILY_IDS })[0];
  assert.deepEqual(proposal.content, { ...content, dataPoints: undefined });
});

test("four real compositions, correct dimensions and escaped editable content", () => {
  const renders = new Set<string>();
  for (const format of Object.keys(INITIAL_FAMILIES) as ContentFormat[]) {
    const item = design(format);
    const svg = renderCreativeSvg(item);
    assert.match(svg, new RegExp(`viewBox="0 0 1080 ${["post", "carousel"].includes(format) ? 1350 : 1920}"`));
    assert.match(svg, /LINDEV/);
    renders.add(svg);
  }
  assert.equal(renders.size, 4);
  const item = design("post");
  item.content.title = '<script>alert("x")</script> #métrica';
  const svg = renderCreativeSvg(item);
  assert.ok(!svg.includes("<script>"));
  assert.ok(!svg.includes("#métrica"));
  assert.match(svg, /&lt;script&gt;/);
  item.visualFamilyId = "P02_digital_sculpture";
  assert.throws(() => renderCreativeSvg(item), /renderizador/);
});

test("reel changes scenes over time and carousel renders every distinct slide", () => {
  const reel = design("reel");
  const frames = [0.5, 3.5, 6.5].map((time) => renderCreativeSvg(reel, { time }));
  assert.equal(new Set(frames).size, 3);
  assert.ok(frames.every((frame) => !/<tspan[^>]*>\.<\/tspan>/.test(frame)), "punctuation stays with its word");
  assert.match(frames[1], /Del propósito/);
  const carousel = design("carousel");
  assert.equal(new Set(carousel.content.slides!.map((_, slide) => renderCreativeSvg(carousel, { slide }))).size, 5);
  assert.match(renderCreativeSvg(carousel, { slide: 4 }), /5 \/ 5/);
  assert.equal(renderCreativeSvg(carousel, { slide: 999 }), renderCreativeSvg(carousel, { slide: 4 }));
});

test("save, update and reload preserve complete designs without duplicates", () => {
  for (const format of Object.keys(INITIAL_FAMILIES) as ContentFormat[]) {
    const saved = saveCreativeDesign(design(format));
    const updated = saveCreativeDesign({ ...saved, content: { ...saved.content, title: "Título editado" }, title: "Título editado" });
    assert.equal(saved.id, updated.id);
    assert.equal(saved.createdAt, updated.createdAt);
    assert.deepEqual(getCreativeDesigns().find((d) => d.id === saved.id), JSON.parse(JSON.stringify(updated)));
    assert.deepEqual(getRecentFamilyUsage(format), [INITIAL_FAMILIES[format]]);
  }
  assert.equal(getCreativeDesigns().length, 4);
});

test("malformed storage does not crash the editor; failed writes do not count as family usage", () => {
  memory.set("lindev_creative_designs", '{"invalid":true}');
  assert.deepEqual(getCreativeDesigns(), []);
  memory.set("lindev_creative_designs", '[null,{},42]');
  assert.deepEqual(getCreativeDesigns(), []);
  const original = storage.setItem;
  storage.setItem = () => { throw new Error("QuotaExceededError"); };
  try { assert.throws(() => saveCreativeDesign(design("post")), /Quota/); } finally { storage.setItem = original; }
  assert.deepEqual(getRecentFamilyUsage("post"), []);
});

test("copy sanitization removes Unicode hashtags without swallowing typing spaces", () => {
  assert.equal(sanitizeNoHashtags("Contexto ", false), "Contexto ");
  assert.equal(sanitizeNoHashtags("IA #diseño #innovación #人工智能"), "IA");
});

test("ZIP contains distinct SVG originals and full editable configuration, never fake video", async () => {
  for (const format of Object.keys(INITIAL_FAMILIES) as ContentFormat[]) {
    const item = design(format);
    const zip = await JSZip.loadAsync(await (await buildCreativeZip(item)).arrayBuffer());
    const names = Object.keys(zip.files);
    assert.equal(names.filter((name) => name.endsWith(".svg")).length, format === "carousel" ? 5 : format === "reel" ? 3 : 1);
    assert.ok(names.every((name) => !name.endsWith(".mp4")));
    assert.deepEqual(JSON.parse(await zip.file("design.json")!.async("string")), JSON.parse(JSON.stringify(item)));
    if (format === "carousel") assert.notEqual(await zip.file("diseno-1.svg")!.async("string"), await zip.file("diseno-2.svg")!.async("string"));
  }
});
