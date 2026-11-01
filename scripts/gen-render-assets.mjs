import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve("apps/worker");
const WASM = path.join(ROOT, "node_modules", "@resvg", "resvg-wasm", "index_bg.wasm");
const MONTSERRAT = path.join(ROOT, "assets", "fonts", "Montserrat.ttf");
const JETBRAINS = path.join(ROOT, "assets", "fonts", "JetBrainsMono.ttf");
const OUT = path.join(ROOT, "src", "autopublish", "render-assets.ts");

function b64(file) {
  return fs.readFileSync(file).toString("base64");
}

const wasm = b64(WASM);
const mont = b64(MONTSERRAT);
const jet = b64(JETBRAINS);

const header = `// GENERATED AUTOMATICAMENTE por scripts/gen-render-assets.mjs. NO EDITAR A MANO.
// Contiene los recursos embebidos (base64) del renderizador de Creative Engine
// para el Worker (workerd): resvg-wasm (MPL-2.0) y las fuentes con licencia
// OFL Montserrat + JetBrains Mono. El Worker no tiene sistema de archivos en
// runtime, por lo tanto los bytes viajan embargados en el bundle.
//
// Licencias:
//   - @resvg/resvg-wasm: MPL-2.0
//   - Montserrat: SIL Open Font License 1.1
//   - JetBrains Mono: SIL Open Font License 1.1
// Todas compatibles con uso gratuito y comercial (plan Workers Free, USD 0).

export const WASM_B64 = "${wasm}";
export const MONTSERRAT_B64 = "${mont}";
export const JETBRAINS_MONO_B64 = "${jet}";
`;

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, header);
console.log("render-assets.ts written");
console.log({ wasmKb: Math.round(wasm.length * 3 / 4 / 1024), montserratKb: Math.round(mont.length * 3 / 4 / 1024), jetbrainsKb: Math.round(jet.length * 3 / 4 / 1024) });
