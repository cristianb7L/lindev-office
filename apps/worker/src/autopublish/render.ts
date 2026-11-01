/**
 * Renderizador de Creative Engine para el Worker (Cloudflare Workers / workerd).
 *
 * Genera un JPEG real (1080 × 1350 para post) sin navegador y sin Canvas:
 *   1. renderCreativeSvg (misma lógica que el editor) → SVG
 *   2. @resvg/resvg-wasm → PNG (WASM, fuentes embebidas)
 *   3. jpeg-js (JS puro) → JPEG
 *
 * El Worker no tiene sistema de ficheros en runtime: wasm y fuentes viajan
 * embebidas en base64 (render-assets.ts, generado por scripts/gen-render-assets.mjs).
 *
 * Fuentes (licencia OFL, uso gratuito y comercial; plan Workers Free, USD 0):
 *   - Montserrat (cuerpo/titulares, identidad visual de Creative Engine)
 *   - JetBrains Mono (etiquetas, badge, pie de página)
 *
 * Esta función es el puerto al servidor del renderizador de aplicaciones
 * (`apps/web/src/lib/creative-engine/renderers.ts`). Produce el mismo SVG que
 * el editor, por lo que la identidad visual de Creative Engine se conserva.
 * El rasterizado del navegador (document/Canvas) no es compartible con el
 * Worker, de ahí este puerto independiente de generación de JPEG.
 *
 * Corrección respecto al laboratorio de OpenCode: las fuentes se cargan con
 * `fontBuffers` (bytes explícitos). La alternativa `fontFiles` (rutas de
 * archivo) no resuelve en este entorno y por eso el texto no se pintaba.
 */

import { Resvg, initWasm } from "@resvg/resvg-wasm";
import { encode as encodeJpeg } from "jpeg-js";
import { WASM_B64, MONTSERRAT_B64, JETBRAINS_MONO_B64 } from "./render-assets";

export type ContentFormat = "post" | "carousel" | "reel" | "story";

const WIDTH = 1080;
const HEIGHT = 1350;
const DEFAULT_QUALITY = 85;
const MAX_JPEG_KB = 900;

export interface ArtDirection {
  visualFamilyId: string;
  colorStrategy: { accent: string; secondary: string; glowIntensity: number };
  typographyHierarchy: {
    titleFont: string;
    titleSizePx: number;
    letterSpacingEm: number;
    weight: number;
  };
  visualAssets: {
    showLinDevStar: boolean;
    showHandleBadge: boolean;
    connectingLines: boolean;
    gridLines: boolean;
  };
}

interface StructuredContent {
  eyebrow: string;
  title: string;
  subtitle?: string;
  bodyText: string;
  badge?: string;
  ctaText?: string;
  slides?: Array<{
    slideNumber: number;
    eyebrow: string;
    title: string;
    bodyText: string;
    visualHighlight: string;
  }>;
}

export interface RenderableDesign {
  format: ContentFormat;
  visualFamilyId: string;
  artDirection: ArtDirection;
  content: StructuredContent;
}

const AVAILABLE_FAMILY_IDS: ContentFormat[] = ["post", "carousel", "reel", "story"];

const INITIAL_FAMILIES: Record<ContentFormat, string> = {
  post: "P01_editorial_impact",
  carousel: "C01_infinite_canvas",
  reel: "R01_kinetic_typography",
  story: "S01_quick_insight",
};

function sanitizeNoHashtags(text: string, trim = true): string {
  const clean = text.replace(/#[\p{L}\p{N}_]+/gu, "").replace(/#+/g, "");
  return trim ? clean.trim() : clean;
}

export function escapeMarkup(value: string): string {
  return sanitizeNoHashtags(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
}

function wrap(value: string, maxChars: number): string[] {
  const lines: string[] = [];
  for (const paragraph of sanitizeNoHashtags(value).split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const chunks = word.length > maxChars ? word.match(new RegExp(`.{1,${maxChars}}`, "gu")) || [] : [word];
      for (const chunk of chunks) {
        if (line && line.length + chunk.length + 1 > maxChars) { lines.push(line); line = ""; }
        line += (line ? " " : "") + chunk;
      }
    }
    lines.push(line);
  }
  return lines;
}

function textBlock(
  value: string,
  x: number,
  y: number,
  width: number,
  height: number,
  preferredSize: number,
  color = "#f0f0ff",
  weight = 500,
  anchor = "start",
  spacing = 0,
): string {
  const longestWord = Math.max(1, ...value.split(/\s+/).map((word) => word.length));
  let size = Math.min(preferredSize, width / ((Math.min(longestWord, 30) + 0.5) * 0.65));
  let lines = wrap(value, Math.max(1, Math.floor(width / (size * 0.65))));
  while (lines.length * size * 1.2 > height && size > 10) {
    size -= 1;
    lines = wrap(value, Math.max(1, Math.floor(width / (size * 0.65))));
  }
  return `<text fill="${color}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" letter-spacing="${spacing}">${lines.map((line, i) => `<tspan x="${x}" y="${y + size + i * size * 1.2}">${escapeMarkup(line)}</tspan>`).join("")}</text>`;
}

const label = (value: string, x: number, y: number, color = "#a5a5cf") => `<text x="${x}" y="${y}" fill="${color}" font-family="'JetBrains Mono',monospace" font-size="20" letter-spacing="2">${escapeMarkup(value)}</text>`;
const star = (x: number, y: number, size: number, fill: string) => `<g transform="translate(${x} ${y}) scale(${size / 64})"><path d="M32 4 L36 28 L60 32 L36 36 L32 60 L28 36 L4 32 L28 28 Z" fill="${fill}"/></g>`;

export function renderCreativeSvg(design: RenderableDesign, options: { slide?: number; time?: number; idPrefix?: string } = {}): string {
  const { format, content: c, artDirection: art } = design;
  if (!AVAILABLE_FAMILY_IDS.includes(format as ContentFormat) || art.visualFamilyId !== design.visualFamilyId) {
    throw new Error("Esta familia todavía no tiene un renderizador compatible.");
  }
  const prefix = (options.idPrefix || "creative").replace(/[^a-zA-Z0-9_-]/g, "");
  const id = (name: string) => `${prefix}-${name}`;
  const paint = (name: string) => `url(#${id(name)})`;
  const height = format === "post" || format === "carousel" ? 1350 : 1920;
  const accent = /^#[a-f\d]{6}$/i.test(art.colorStrategy.accent) ? art.colorStrategy.accent : "#00C2FF";
  const secondary = /^#[a-f\d]{6}$/i.test(art.colorStrategy.secondary) ? art.colorStrategy.secondary : "#7B2FFF";
  const titleSize = Math.min(64, Math.max(28, art.typographyHierarchy.titleSizePx || 42));
  const glow = Math.min(1, Math.max(0, art.colorStrategy.glowIntensity || 0));
  const weight = art.typographyHierarchy.weight === 300 ? 300 : 700;
  const headerY = height === 1920 ? 260 : 82;
  const brand = `${art.visualAssets.showLinDevStar ? star(74, headerY - 34, 48, paint("brand")) : ""}<text x="140" y="${headerY}" fill="#ffffff" font-size="24" font-weight="300" letter-spacing="6.7">LINDEV</text>${label("AI STUDIO", 140, headerY + 30)}${art.visualAssets.showHandleBadge ? label("@lindev.ai", 810, headerY) : ""}`;
  const footer = `<path d="M80 ${height - 112} H1000" stroke="#ffffff" opacity=".15"/>${label("LINDEV AI STUDIO", 80, height - 65)}${label("lindev.ai ↗", 810, height - 65, accent)}`;
  let body = "";
  let accessibleTitle = c.title;
  let ambient = `<ellipse cx="1000" cy="550" rx="650" ry="700" fill="${paint("glow")}"/>`;
  if (format === "post") {
    body = `<rect x="0" y="190" width="16" height="750" fill="${accent}"/>
      ${textBlock(c.eyebrow, 80, 215, 880, 60, 23, accent)}
      ${textBlock(c.title, 74, 325, 870, 480, titleSize * 2.35, "#ffffff", weight, "start", -3)}
      <path d="M80 885 H320" stroke="${accent}" stroke-width="4"/>
      ${textBlock(c.subtitle || "", 80, 925, 360, 155, 32, accent)}
      ${textBlock(c.bodyText, 495, 925, 505, 175, 28, "#b7b7d5", 400)}
      ${textBlock(c.ctaText || "", 80, 1150, 900, 55, 25)}
      <circle cx="1020" cy="290" r="210" fill="none" stroke="${secondary}" stroke-width="1" opacity=".65"/>`;
  } else if (format === "carousel") {
    const slides = c.slides?.length ? c.slides : [{ slideNumber: 1, eyebrow: "", title: "", bodyText: "", visualHighlight: "" }];
    const index = Math.min(slides.length - 1, Math.max(0, Math.floor(options.slide || 0)));
    const slide = slides[index];
    accessibleTitle = slide.title;
    ambient = `<ellipse cx="${slides.length * 540 - index * 1080}" cy="600" rx="${slides.length * 600}" ry="1100" fill="${paint("glow")}"/>`;
    body = `<g transform="translate(${-index * 1080} 0)">
      ${art.visualAssets.connectingLines ? `<path d="M0 780 ${slides.map((_, i) => `C${i * 1080 + 280} 780 ${i * 1080 + 240} 1020 ${i * 1080 + 540} 1020 S${i * 1080 + 820} 780 ${i * 1080 + 1080} 780`).join(" ")}" fill="none" stroke="${accent}" stroke-width="4"/>
      <path d="M0 820 H${slides.length * 1080}" stroke="${secondary}" opacity=".6"/>` : ""}</g>
      ${textBlock(slide.eyebrow, 80, 205, 800, 70, 23, accent)}
      ${textBlock(slide.title, 80, 310, 895, 360, titleSize * 1.95, "#ffffff", weight)}
      <circle cx="540" cy="875" r="128" fill="#08081A" stroke="${accent}" stroke-width="2"/>
      <circle cx="540" cy="875" r="108" fill="none" stroke="${secondary}"/>
      ${textBlock(String(index + 1).padStart(2, "0"), 540, 810, 200, 130, 98, "#ffffff", 300, "middle")}
      ${textBlock(slide.bodyText, 80, 1080, 890, 110, 28, "#b7b7d5", 400)}
      ${textBlock(slide.visualHighlight, 720, 720, 290, 100, 21, accent)}
      ${label(`${index + 1} / ${slides.length}`, 80, 740, accent)}
      ${index === slides.length - 1 ? textBlock(c.ctaText || "", 80, 1195, 900, 38, 22, accent) : label("CONTINÚA →", 790, 1200)}`;
  } else if (format === "reel") {
    const time = Math.min(9 - 0.001, Math.max(0, options.time || 0));
    const scene = Math.floor(time / 3);
    const phrases = [c.title, c.subtitle || c.title, c.ctaText || c.title];
    body = `<path d="M-120 560 L1200 340 M-120 1630 L1200 1580" stroke="${accent}" stroke-width="2" opacity=".45"/>
      <rect x="78" y="400" width="924" height="6" fill="#252552"/><rect x="78" y="400" width="${924 * time / 9}" height="6" fill="${accent}"/>
      ${textBlock(c.eyebrow, 540, 475, 850, 80, 23, accent, 500, "middle")}
      <text x="540" y="1270" text-anchor="middle" fill="none" stroke="${secondary}" stroke-width="2" opacity=".45" font-size="700" font-weight="700">${scene + 1}</text>
      <g transform="translate(540 930) scale(1) translate(-540 -930)">
      ${textBlock(phrases[scene], 540, 670, 850, 580, titleSize * 2.3, scene === 1 ? accent : "#ffffff", weight, "middle", -3)}</g>
      ${textBlock(c.bodyText, 540, 1370, 810, 160, 31, "#b7b7d5", 400, "middle")}
      ${textBlock(c.badge || "", 540, 1630, 800, 60, 21, accent, 500, "middle")}`;
  } else {
    body = `<circle cx="970" cy="940" r="540" fill="none" stroke="${secondary}" stroke-width="2"/>
      <circle cx="970" cy="940" r="460" fill="none" stroke="${accent}" opacity=".3"/>
      <rect x="80" y="410" width="920" height="950" rx="36" fill="#11112a" stroke="#33335b"/>
      <rect x="80" y="410" width="920" height="12" rx="6" fill="${accent}"/>
      ${textBlock(c.eyebrow, 145, 485, 790, 85, 22, accent)}
      ${textBlock(c.title, 145, 650, 770, 380, titleSize * 2.0, "#ffffff", weight)}
      <path d="M145 1090 H250" stroke="${accent}" stroke-width="3"/>
      ${textBlock(c.bodyText, 145, 1140, 760, 150, 30, "#b7b7d5", 400)}
      <rect x="80" y="1460" width="920" height="150" rx="75" fill="${accent}"/>
      ${textBlock(c.ctaText || "", 540, 1500, 790, 85, 31, "#08081A", 700, "middle")}
      ${textBlock(c.badge || "", 540, 1680, 820, 55, 21, "#b7b7d5", 500, "middle")}`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="${height}" viewBox="0 0 1080 ${height}" role="img" aria-label="${escapeMarkup(accessibleTitle)}" style="display:block;width:100%;height:auto;font-family:Montserrat,Arial,sans-serif">
    <defs><linearGradient id="${id("bg")}" x2="0" y2="1"><stop stop-color="#0E0E22"/><stop offset="1" stop-color="#05050F"/></linearGradient>
    <linearGradient id="${id("brand")}" x2="1" y2="1"><stop stop-color="#00C2FF"/><stop offset="1" stop-color="#7B2FFF"/></linearGradient>
    <radialGradient id="${id("glow")}"><stop stop-color="${secondary}" stop-opacity="${glow * 0.5}"/><stop offset="1" stop-color="${secondary}" stop-opacity="0"/></radialGradient></defs>
    <rect width="1080" height="${height}" fill="${paint("bg")}"/>${ambient}
    ${brand}${body}${footer}</svg>`;
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

let wasmInitialized = false;
let montserratBytes: Uint8Array | null = null;
let jetbrainsBytes: Uint8Array | null = null;

async function ensureWasm(): Promise<void> {
  if (wasmInitialized) return;
  const [wasm, mont, jet] = [b64ToBytes(WASM_B64), b64ToBytes(MONTSERRAT_B64), b64ToBytes(JETBRAINS_MONO_B64)];
  await initWasm(wasm);
  montserratBytes = mont;
  jetbrainsBytes = jet;
  wasmInitialized = true;
}

export interface RenderResult {
  bytes: Uint8Array;
  width: number;
  height: number;
  sizeKb: number;
  quality: number;
}

/** Renderiza un diseño de Creative Engine a JPEG. Sin document, sin Canvas, sin navegador. */
export async function renderCreativeJpeg(
  design: RenderableDesign,
  options: { slide?: number; quality?: number } = {},
): Promise<RenderResult> {
  await ensureWasm();
  const svg = renderCreativeSvg(design, { slide: options.slide });
  const resvg = new Resvg(svg, {
    font: {
      fontBuffers: [montserratBytes!, jetbrainsBytes!],
      defaultFontFamily: "Montserrat",
      monospaceFamily: "JetBrains Mono",
    },
    fitTo: { mode: "original" },
  });
  const rendered = resvg.render();
  const pixels = rendered.pixels;
  rendered.free();
  const width = resvg.width ?? WIDTH;
  const height = resvg.height ?? HEIGHT;
  const quality = options.quality ?? DEFAULT_QUALITY;
  const encoded = encodeJpeg({ data: pixels, width, height }, quality);
  const bytes = new Uint8Array(encoded.data);
  if (bytes.length > MAX_JPEG_KB * 1024) {
    const reduced = encodeJpeg({ data: pixels, width, height }, 60);
    const reducedBytes = new Uint8Array(reduced.data);
    return { bytes: reducedBytes, width, height, sizeKb: Math.round(reducedBytes.length / 1024), quality: 60 };
  }
  return { bytes, width, height, sizeKb: Math.round(bytes.length / 1024), quality };
}
