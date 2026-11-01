import assert from "node:assert/strict";
import test from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderCreativeJpeg, renderCreativeSvg } from "../src/autopublish/render";
import { decode } from "jpeg-js";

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

const base: any = {
  format: "post",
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
};

async function renderAndCheck(name: string, design: any, region: [number, number, number, number]): Promise<void> {
  const result = await renderCreativeJpeg(design);
  assert.equal(result.width, 1080);
  assert.equal(result.height, 1350);
  assert.ok(result.sizeKb < 900, `${name}: ${result.sizeKb} KB`);
  const { data, width, height } = decode(result.bytes);
  assert.equal(width, 1080);
  assert.equal(height, 1350);
  const pixels = countNonDark(data, width, height, ...region);
  assert.ok(pixels > 1500, `${name}: texto no renderizado (${pixels} píxeles en región)`);
  writeFileSync(join(__dirname, "fixtures", name), Buffer.from(result.bytes));
  console.log(`EVIDENCE ${name}: ${result.sizeKb} KB, ${width}x${height}, texto-px=${pixels}`);
}

test("genera 3 JPEG de evidencia con texto legible (post, título largo, carrusel)", async () => {
  // 1. Post obligatorio
  await renderAndCheck("evidence-post.jpg", base, [60, 300, 960, 820]);
  // 2. Título largo + tildes + salto de línea
  await renderAndCheck("evidence-long-title.jpg", {
    ...base,
    content: { ...base.content, title: "Título muy largo que debe ajustarse reduciendo el tamaño de fuente automáticamente y respetando tildes: áéíóú, ñ, ¿¡?" },
  }, [60, 300, 960, 820]);
  // 3. Carrusel (diapositiva 0 de 5)
  await renderAndCheck("evidence-carousel.jpg", {
    ...base,
    format: "carousel",
    content: {
      ...base.content,
      slides: [
        { slideNumber: 1, eyebrow: "01 // INTRO", title: "Orquestación en ramas físicas", bodyText: "Aislamiento de git y revisión automática previa al merge.", visualHighlight: "INGENIERÍA LINDEV" },
        { slideNumber: 2, eyebrow: "02 // MEMORIA", title: "Memoria persistente", bodyText: "Los agentes mantienen estado entre ejecuciones sin perder contexto.", visualHighlight: "DETERMINISMO" },
        { slideNumber: 3, eyebrow: "03 // SEGURIDAD", title: "Idempotencia y aislamiento", bodyText: "Cada trabajo se ejecuta en su propio worktree sin tocar ramas antiguas.", visualHighlight: "FASE 1" },
        { slideNumber: 4, eyebrow: "04 // CRON", title: "Publicación a las 17:00 UTC", bodyText: "Equivalente a las 12:00 de Bogotá, sin Mac y sin servicios pagos.", visualHighlight: "FASE 2" },
        { slideNumber: 5, eyebrow: "05 // IA", title: "Contenido autónomo", bodyText: "Diseños, JPEG y captions generados por Creative Engine y persistidos en D1.", visualHighlight: "FASE 3" },
      ],
    },
  }, [60, 280, 960, 700]);
});
