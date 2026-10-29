import type { ContentFormat, CreativeDesignRecord, StructuredContent, VisualFamilyId } from "./types";
import { getFamilyById } from "./families";
import { sanitizeNoHashtags } from "../marketing-storage";

export const INITIAL_FAMILIES = {
  post: "P01_editorial_impact",
  carousel: "C01_infinite_canvas",
  reel: "R01_kinetic_typography",
  story: "S01_quick_insight",
} as const satisfies Record<ContentFormat, VisualFamilyId>;
export const AVAILABLE_FAMILY_IDS = Object.values(INITIAL_FAMILIES);
export const FORMAT_LABELS: Record<ContentFormat, string> = { post: "Post", carousel: "Carrusel", reel: "Reel", story: "Historia" };
export const REEL_DURATION = 9;
export type RenderableDesign = Pick<CreativeDesignRecord, "format" | "visualFamilyId" | "artDirection" | "content">;

export function isFamilyAvailable(id: VisualFamilyId): boolean {
  return AVAILABLE_FAMILY_IDS.some((available) => available === id);
}

export function createStarterContent(format: ContentFormat): StructuredContent {
  return {
    eyebrow: "INTELIGENCIA APLICADA",
    title: format === "story" ? "El contexto lo cambia todo." : format === "reel" ? "Diseña. Conecta. Evoluciona." : "La IA necesita dirección.",
    subtitle: "Del propósito a la arquitectura.",
    bodyText: "Define el objetivo. Conecta el contexto. Mantén la revisión humana en cada decisión importante.",
    badge: "INGENIERÍA CON INTENCIÓN",
    ctaText: "Exploremos tu próximo proyecto",
    slides: [
      ["EL PUNTO DE PARTIDA", "La IA necesita dirección.", "Antes de elegir un modelo, define el problema que quieres resolver.", "PROPÓSITO"],
      ["DALE CONTEXTO", "Conecta el conocimiento.", "Organiza las fuentes y determina qué información necesita cada tarea.", "CONTEXTO"],
      ["DISEÑA EL FLUJO", "Cada paso tiene una función.", "Delimita responsabilidades, entradas y criterios de aceptación.", "ARQUITECTURA"],
      ["REVISA EL RESULTADO", "El criterio sigue siendo humano.", "Valida las respuestas y registra lo que necesita mejorar.", "REVISIÓN"],
      ["EL SIGUIENTE PASO", "Construyamos con intención.", "Conversemos sobre el proceso que quieres transformar.", "LINDEV AI STUDIO"],
    ].map(([eyebrow, title, bodyText, visualHighlight], index) => ({ slideNumber: index + 1, eyebrow, title, bodyText, visualHighlight })),
  };
}

// Escape all editable copy before interpolating into SVG or standalone HTML.
export function escapeMarkup(value: string): string {
  return sanitizeNoHashtags(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
}

function wrap(value: string, maxChars: number): string[] {
  const lines: string[] = [];
  for (const paragraph of sanitizeNoHashtags(value).split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      // Split unbroken strings as well as ordinary copy to keep the artwork bounded.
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

function textBlock(value: string, x: number, y: number, width: number, height: number, preferredSize: number, color = "#f0f0ff", weight = 500, anchor = "start", spacing = 0): string {
  // First fit the longest word. Avoid a period or final letter on its own line.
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

/** Shared, deterministic artwork for live editing, thumbnails and SVG export. */
export function renderCreativeSvg(design: RenderableDesign, options: { slide?: number; time?: number; idPrefix?: string } = {}): string {
  const { format, content: c, artDirection: art } = design;
  if (!isFamilyAvailable(design.visualFamilyId) || getFamilyById(design.visualFamilyId)?.format !== format || art.visualFamilyId !== design.visualFamilyId) {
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
    const slides = c.slides?.length ? c.slides : createStarterContent("carousel").slides!;
    const index = Math.min(slides.length - 1, Math.max(0, Math.floor(options.slide || 0)));
    const slide = slides[index];
    accessibleTitle = slide.title;
    ambient = `<ellipse cx="${slides.length * 540 - index * 1080}" cy="600" rx="${slides.length * 600}" ry="1100" fill="${paint("glow")}"/>`;
    // A single world-space ribbon is sliced at each 1080px boundary.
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
    const time = Math.min(REEL_DURATION - 0.001, Math.max(0, options.time || 0));
    const scene = Math.floor(time / 3);
    const progress = (time % 3) / 3;
    const scale = 0.92 + Math.min(1, progress * 5) * 0.08;
    const phrases = [c.title, c.subtitle || c.title, c.ctaText || c.title];
    body = `<path d="M-120 560 L1200 340 M-120 1630 L1200 1580" stroke="${accent}" stroke-width="2" opacity=".45"/>
      <rect x="78" y="400" width="924" height="6" fill="#252552"/><rect x="78" y="400" width="${924 * time / REEL_DURATION}" height="6" fill="${accent}"/>
      ${textBlock(c.eyebrow, 540, 475, 850, 80, 23, accent, 500, "middle")}
      <text x="540" y="1270" text-anchor="middle" fill="none" stroke="${secondary}" stroke-width="2" opacity=".45" font-size="700" font-weight="700">${scene + 1}</text>
      <g transform="translate(540 930) scale(${scale}) translate(-540 -930)">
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
    ${art.visualAssets.gridLines ? `<path d="${Array.from({ length: 12 }, (_, i) => `M${i * 100} 0 V${height}`).join(" ")}" stroke="#ffffff" opacity=".04"/>` : ""}
    ${brand}${body}${footer}</svg>`;
}
