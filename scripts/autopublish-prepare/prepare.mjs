/**
 * LinDev Office — preparador de autopublish (GitHub Actions Free, USD 0).
 *
 * Flujo:
 *   1. GET /api/autopublish-ingest  →  lista de diseños pendientes (D1 + motor editorial en el Worker)
 *   2. Renderiza cada diseño a JPEG localmente (resvg-wasm + jpeg-js; no hay límite de 10 ms de CPU)
 *   3. POST /api/autopublish-ingest  →  sube el JPEG y crea el trabajo autónomo (HMAC, idempotente)
 *
 * Nunca toca tokens de Meta: el Worker los guarda cifrados en D1 y es el único
 * que publica hacia Instagram. Esta Action solo prepara y transfiere el JPEG.
 *
 * renderCreativeSvg es una copia intencional de
 * apps/worker/src/autopublish/render.ts (puro, sin D1). Mantener sincronizado.
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Resvg, initWasm } from "@resvg/resvg-wasm";
import { encode as encodeJpeg } from "jpeg-js";

const WIDTH = 1080;
const HEIGHT = 1350;

const AVAILABLE_FORMATS = new Set(["post", "carousel"]);
const DEFAULT_QUALITY = 85;
const MAX_JPEG_KB = 900;
const INGEST_NONCE_TTL_SECONDS = 300;

function sha256Hex(input) {
  return crypto.createHash("sha256").update(input).digest("hex");
}
function hmacSha256Hex(secret, message) {
  return crypto.createHmac("sha256", secret).update(message).digest("hex");
}

/** Firma la petición de ingest vinculando método, ruta, timestamp, nonce y cuerpo.
 * Ventana de validez corta (±5 min) y nonce de un solo uso en el Worker. */
function signIngest(secret, method, pathname, bodyText) {
  const ts = Math.floor(Date.now() / 1000);
  const nonce = crypto.randomBytes(16).toString("hex");
  const bodyHash = sha256Hex(bodyText);
  const canonical = `${method.toUpperCase()}\n${pathname}\n${ts}\n${nonce}\n${bodyHash}`;
  const sig = hmacSha256Hex(secret, canonical);
  return {
    headers: {
      "x-lindev-ingest-ts": String(ts),
      "x-lindev-ingest-nonce": nonce,
      "x-lindev-ingest-sig": sig,
    },
    ts,
  };
}

async function signedFetch(ingestUrl, secret, method, pathname, bodyText = "", extraHeaders = {}) {
  const { headers: authHeaders } = signIngest(secret, method, pathname, bodyText);
  const res = await fetch(`${ingestUrl.replace(/\/$/, "")}${pathname}`, {
    method,
    headers: { ...authHeaders, ...extraHeaders },
    body: bodyText || undefined,
  });
  return res;
}

function sanitizeNoHashtags(text, trim = true) {
  const clean = String(text).replace(/#[\p{L}\p{N}_]+/gu, "").replace(/#+/g, "");
  return trim ? clean.trim() : clean;
}

export function escapeMarkup(value) {
  return sanitizeNoHashtags(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char] || ""));
}

function wrap(value, maxChars) {
  const lines = [];
  for (const paragraph of String(value).split("\n")) {
    let line = "";
    for (const word of String(paragraph).split(/\s+/).filter(Boolean)) {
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

function textBlock(value, x, y, width, height, preferredSize, color = "#f0f0ff", weight = 500, anchor = "start", spacing = 0) {
  const longestWord = Math.max(1, ...String(value).split(/\s+/).map((word) => word.length));
  let size = Math.min(preferredSize, width / ((Math.min(longestWord, 30) + 0.5) * 0.65));
  let lines = wrap(value, Math.max(1, Math.floor(width / (size * 0.65))));
  while (lines.length * size * 1.2 > height && size > 10) {
    size -= 1;
    lines = wrap(value, Math.max(1, Math.floor(width / (size * 0.65))));
  }
  return `<text fill="${color}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" letter-spacing="${spacing}">${lines.map((line, i) => `<tspan x="${x}" y="${y + size + i * size * 1.2}">${escapeMarkup(line)}</tspan>`).join("")}</text>`;
}

const label = (value, x, y, color = "#a5a5cf") => `<text x="${x}" y="${y}" fill="${color}" font-family="'JetBrains Mono',monospace" font-size="20" letter-spacing="2">${escapeMarkup(value)}</text>`;
const star = (x, y, size, fill) => `<g transform="translate(${x} ${y}) scale(${size / 64})"><path d="M32 4 L36 28 L60 32 L36 36 L32 60 L28 36 L4 32 L28 28 Z" fill="${fill}"/></g>`;

export function renderCreativeSvg(design, options = {}) {
  const { format, content: c, artDirection: art } = design;
  if (!AVAILABLE_FORMATS.has(format) || art.visualFamilyId !== design.visualFamilyId) {
    throw new Error("Esta familia todavía no tiene un renderizador compatible.");
  }
  const prefix = (options.idPrefix || "creative").replace(/[^a-zA-Z0-9_-]/g, "");
  const id = (name) => `${prefix}-${name}`;
  const paint = (name) => `url(#${id(name)})`;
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
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="${height}" viewBox="0 0 1080 ${height}" role="img" aria-label="${escapeMarkup(accessibleTitle)}" style="display:block;width:100%;height:auto;font-family:Montserrat,Arial,sans-serif">
    <defs><linearGradient id="${id("bg")}" x2="0" y2="1"><stop stop-color="#0E0E22"/><stop offset="1" stop-color="#05050F"/></linearGradient>
    <linearGradient id="${id("brand")}" x2="1" y2="1"><stop stop-color="#00C2FF"/><stop offset="1" stop-color="#7B2FFF"/></linearGradient>
    <radialGradient id="${id("glow")}"><stop stop-color="${secondary}" stop-opacity="${glow * 0.5}"/><stop offset="1" stop-color="${secondary}" stop-opacity="0"/></radialGradient></defs>
    <rect width="1080" height="${height}" fill="${paint("bg")}"/>${ambient}
    ${brand}${body}${footer}</svg>`;
}

async function loadWasmAndFonts() {
  const wasmPath = path.resolve("node_modules/@resvg/resvg-wasm/index_bg.wasm");
  const fontsDir = path.resolve("../../apps/worker/assets/fonts");
  const [wasm, mont, jet] = await Promise.all([
    fs.promises.readFile(wasmPath),
    fs.promises.readFile(path.join(fontsDir, "Montserrat.ttf")),
    fs.promises.readFile(path.join(fontsDir, "JetBrainsMono.ttf")),
  ]);
  await initWasm(wasm);
  return [new Uint8Array(mont.buffer, mont.byteOffset, mont.byteLength),
          new Uint8Array(jet.buffer, jet.byteOffset, jet.byteLength)];
}

async function renderDesignToJpegBase64(design, fontBuffers, slide = 0) {
  const svg = renderCreativeSvg(design, { slide });
  const resvg = new Resvg(svg, {
    font: { fontBuffers, defaultFontFamily: "Montserrat", monospaceFamily: "JetBrains Mono" },
    fitTo: { mode: "original" },
  });
  const rendered = resvg.render();
  const pixels = rendered.pixels;
  rendered.free();
  const width = resvg.width ?? WIDTH;
  const height = resvg.height ?? HEIGHT;
  let quality = DEFAULT_QUALITY;
  let encoded = encodeJpeg({ data: pixels, width, height }, quality);
  let bytes = new Uint8Array(encoded.data);
  if (bytes.length > MAX_JPEG_KB * 1024) {
    encoded = encodeJpeg({ data: pixels, width, height }, 60);
    bytes = new Uint8Array(encoded.data);
    quality = 60;
  }
  return Buffer.from(bytes).toString("base64");
}

function bogotaDate(timeMs) {
  return new Date(timeMs - 5 * 3600_000).toISOString().slice(0, 10);
}

async function main() {
  const ingestUrl = process.env.INGEST_URL;
  const ingestSecret = process.env.INGEST_SECRET;
  if (!ingestUrl || !ingestSecret) {
    console.error("Faltan INGEST_URL o INGEST_SECRET");
    process.exit(1);
  }

  const [mont, jet] = await loadWasmAndFonts();

  // Obtener diseños pendientes del Worker (D1 + motor editorial, sin render).
  const listRes = await signedFetch(ingestUrl, ingestSecret, "GET", "/api/autopublish-ingest");
  if (!listRes.ok) {
    console.error(`GET /api/autopublish-ingest falló: ${listRes.status} ${await listRes.text()}`);
    process.exit(1);
  }
  const { pending = [] } = await listRes.json();
  if (!Array.isArray(pending) || pending.length === 0) {
    console.log("No hay diseños pendientes para preparar.");
    return;
  }

  let prepared = 0;
  for (const p of pending) {
    const { date, format, caption, design } = p;
    const count = format === "carousel" ? (design?.content?.slides?.length ?? 1) : 1;
    const imagesBase64 = [];
    for (let s = 0; s < count; s++) {
      const b64 = await renderDesignToJpegBase64(design, [mont, jet], s);
      imagesBase64.push(b64);
      console.log(`Renderizado ${date} slide ${s + 1}/${count} (${Math.round(Buffer.from(b64, "base64").length / 1024)} KB)`);
    }

    const postBody = JSON.stringify({ date, imagesBase64, caption });
    const postRes = await signedFetch(ingestUrl, ingestSecret, "POST", "/api/autopublish-ingest", postBody, {
      "content-type": "application/json",
    });
    const body = await postRes.json();
    if (postRes.ok) {
      console.log(`Preparado ${date} (${format}): job ${body.jobId || body.id} ${body.alreadyScheduled ? "(ya existía)" : ""}`);
      prepared++;
    } else {
      console.error(`Fallo al preparar ${date}: ${postRes.status} ${JSON.stringify(body)}`);
    }
  }

  console.log(`Preparados ${prepared} trabajo(s).`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
