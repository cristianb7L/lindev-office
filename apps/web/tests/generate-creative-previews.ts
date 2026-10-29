import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { creativeDirector } from "../src/lib/creative-engine/director";
import { createStarterContent, FORMAT_LABELS, INITIAL_FAMILIES, renderCreativeSvg } from "../src/lib/creative-engine/renderers";
import type { ContentFormat } from "../src/lib/creative-engine/types";

// Use Next's existing Sharp dependency; no additional runtime package required.
const requireFromNext = createRequire(require.resolve("next/package.json"));
const sharp = requireFromNext("sharp") as typeof import("sharp");

async function main() {
  const output = resolve(__dirname, "../../../artifacts/creative-engine");
  await mkdir(output, { recursive: true });
  const cards: string[] = [];
  for (const format of Object.keys(INITIAL_FAMILIES) as ContentFormat[]) {
    const p = creativeDirector.generateProposals({ format, topic: "", objective: "brand_authority", audience: "founders_ceos", manualFamilyId: INITIAL_FAMILIES[format], existingContent: createStarterContent(format) })[0];
    const d = { format, visualFamilyId: p.family.id, artDirection: p.artDirection, content: p.content };
    const svg = renderCreativeSvg(d, { time: 1, idPrefix: format });
    await writeFile(resolve(output, `${format}.svg`), svg);
    await sharp(Buffer.from(svg)).resize(540).png().toFile(resolve(output, `${format}.png`));
    cards.push(`<article><h2>${FORMAT_LABELS[format]}</h2><p>${p.family.code} · ${p.family.name}</p>${svg}</article>`);
    if (format === "carousel") {
      for (let slide = 0; slide < 5; slide++) await writeFile(resolve(output, `carousel-${slide + 1}.svg`), renderCreativeSvg(d, { slide, idPrefix: `slide${slide}` }));
    }
    if (format === "reel") {
      for (let scene = 0; scene < 3; scene++) await writeFile(resolve(output, `reel-scene-${scene + 1}.svg`), renderCreativeSvg(d, { time: scene * 3 + 1, idPrefix: `scene${scene}` }));
    }
  }
  await writeFile(resolve(output, "index.html"), `<!doctype html><html lang="es"><meta charset="utf-8"><title>LinDev — cuatro direcciones creativas</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{background:#08081A;color:#f0f0ff;font-family:Montserrat,Arial,sans-serif;margin:0;padding:40px}h1{font-weight:400}p{color:#a5a5cf;font-size:13px}main{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:24px}article svg{border:1px solid #252552}h2{font-size:18px}@media(max-width:900px){main{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:500px){main{grid-template-columns:1fr}}</style><h1>LinDev AI Studio / Creative Engine 2.0</h1><p>Originales renderizados con el mismo código del editor. Reel: fotograma de la primera escena; no es un MP4.</p><main>${cards.join("")}</main></html>`);
  console.log(`Previews generated: ${output}`);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
