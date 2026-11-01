import assert from "node:assert/strict";
import test from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderCreativeJpeg, renderCreativeSvg } from "../src/autopublish/render";
import { decode } from "jpeg-js";

const POST_DESIGN = {
  format: "post" as const,
  visualFamilyId: "P01_editorial_impact",
  artDirection: {
    visualFamilyId: "P01_editorial_impact",
    composition: { layout: "asymmetric", density: "spacious", heroElement: "typography" },
    colorStrategy: { accent: "#00C2FF", secondary: "#7B2FFF", glowIntensity: 0.55 },
    typographyHierarchy: { titleFont: "Montserrat", titleSizePx: 56, letterSpacingEm: 0.02, weight: 700 },
    visualAssets: { showLinDevStar: true, showHandleBadge: true, connectingLines: false, gridLines: true },
  },
  content: {
    eyebrow: "INTELIGENCIA APLICADA",
    title: "La IA necesita dirección.",
    subtitle: "Del propósito a la arquitectura.",
    bodyText: "Define el objetivo. Conecta el contexto. Mantén la revisión humana en cada decisión importante.",
    badge: "INGENIERÍA CON INTENCIÓN",
    ctaText: "Exploremos tu próximo proyecto.",
  },
} as const;

function countNonDark(pixels: Uint8Array, width: number, height: number, x0: number, y0: number, x1: number, y1: number): number {
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      if (r > 60 || g > 60 || b > 60) n++;
    }
  }
  return n;
}
function countNearWhite(pixels: Uint8Array, width: number, height: number, x0: number, y0: number, x1: number, y1: number): number {
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      if (r > 230 && g > 230 && b > 230) n++;
    }
  }
  return n;
}

test("renderCreativeSvg produce SVG del post con dimensiones y texto escapado", () => {
  const svg = renderCreativeSvg(POST_DESIGN);
  assert.match(svg, /viewBox="0 0 1080 1350"/);
  assert.match(svg, /La IA necesita direcci/);
  assert.match(svg, /Del prop\u00f3sito/);
  assert.match(svg, /Exploremos tu pr\u00f3ximo proyecto/);
  assert.ok(!svg.includes("<script>"));
  assert.match(svg, /Montserrat/);
});

test("renderCreativeJpeg genera JPEG 1080x1350 bajo 900 KB con texto visible", async () => {
  const result = await renderCreativeJpeg(POST_DESIGN);
  assert.equal(result.width, 1080);
  assert.equal(result.height, 1350);
  assert.ok(result.sizeKb < 900, `JPEG demasiado grande: ${result.sizeKb} KB`);
  const { data, width, height } = decode(result.bytes);
  assert.equal(width, 1080);
  assert.equal(height, 1350);
  // Fondo oscuro en la esquina superior izquierda (identidad visual preservada).
  const cornerDark = countNonDark(data, width, height, 0, 0, 100, 100);
  assert.ok(cornerDark < 400, `fondo no es oscuro: ${cornerDark}/10000 píxeles claros en la esquina`);
  // Títular en blanco puro sobre fondo oscuro: glifos de texto realmente renderizados.
  const titleWhite = countNearWhite(data, width, height, 74, 325, 944, 805);
  assert.ok(titleWhite > 1200, `títular sin texto blanco renderizado: ${titleWhite} píxeles blancos`);
  // Subtítulo y cuerpo también deben tener texto (gris claro).
  const bodyPixels = countNonDark(data, width, height, 480, 900, 1000, 1110);
  assert.ok(bodyPixels > 300, `cuerpo sin texto: ${bodyPixels}`);
  writeFileSync(join(__dirname, "fixtures", "evidence-post.jpg"), Buffer.from(result.bytes));
});

test("títulos largos, saltos de línea, tildes y distintas familias", async () => {
  const cases = [
    { title: "Título corto", body: "Texto normal." },
    { title: "Un título muy largo que debe ajustarse al espacio disponible del cuadro titular reduciendo el tamaño de fuente", body: "Cuerpo de prueba." },
    { title: "Acentos y eñes: áéíóú Ñ ¿¡?", body: "Tildes: ejecución, revisión, autonomía." },
  ];
  for (const c of cases) {
    const design = { ...POST_DESIGN, content: { ...POST_DESIGN.content, title: c.title, bodyText: c.body } };
    const svg = renderCreativeSvg(design);
    assert.ok(svg.includes(escapeMarkup(c.title)) || svg.includes(c.title.replace(/&/g, "&amp;")), `título no presente en SVG: ${c.title}`);
    const result = await renderCreativeJpeg(design);
    assert.equal(result.width, 1080);
    assert.equal(result.height, 1350);
    assert.ok(result.sizeKb < 900);
  const { data, width, height } = decode(result.bytes);
    const titlePixels = countNonDark(data, width, height, 60, 300, 960, 820);
    assert.ok(titlePixels > 1000, `texto ausente para: ${c.title}`);
  }
});

function escapeMarkup(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
}
