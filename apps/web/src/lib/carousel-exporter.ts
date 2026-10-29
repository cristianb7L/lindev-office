"use client";

import JSZip from "jszip";
import type { ContentItem, CarouselSlideData } from "./marketing-storage";
import { createDefaultSlides } from "./marketing-storage";

/** Legacy carousels always carry the fixed 5-slide structure; Creative Engine-linked pieces use their own renderer instead. */
function resolveSlides(content: ContentItem): CarouselSlideData[] {
  return content.slides ?? createDefaultSlides(content.title);
}

export function generatePanoramicCarouselHtml(content: ContentItem): string {
  const slides = resolveSlides(content);

  const starSvg = `
    <svg width="32" height="32" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="starGrad" x1="4" y1="4" x2="60" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#00C2FF" />
          <stop offset="100%" stop-color="#7B2FFF" />
        </linearGradient>
      </defs>
      <path d="M32 4 L36 28 L60 32 L36 36 L32 60 L28 36 L4 32 L28 28 Z" fill="url(#starGrad)" />
    </svg>
  `;

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(content.title)} - LinDev AI Studio</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #08081A;
      font-family: 'Montserrat', sans-serif;
      color: #f0f0ff;
      display: flex;
      justify-content: flex-start;
      align-items: center;
      min-height: 100vh;
      overflow-x: auto;
      scroll-snap-type: x mandatory;
    }
    .carousel-container {
      display: flex;
      width: max-content;
      position: relative;
      background: linear-gradient(90deg, #0E0E22 0%, #08081A 50%, #05050F 100%);
      box-shadow: 0 25px 60px rgba(0, 0, 0, 0.7);
    }
    /* Ambient continuous gradients spanning seamlessly across all 5 slides */
    .ambient-glow-1 {
      position: absolute;
      top: -10%;
      left: 8%;
      width: 900px;
      height: 900px;
      border-radius: 50%;
      background: radial-gradient(circle, rgba(0, 194, 255, 0.14) 0%, transparent 70%);
      pointer-events: none;
      z-index: 1;
    }
    .ambient-glow-2 {
      position: absolute;
      bottom: -15%;
      left: 35%;
      width: 1200px;
      height: 1200px;
      border-radius: 50%;
      background: radial-gradient(circle, rgba(123, 47, 255, 0.16) 0%, transparent 70%);
      pointer-events: none;
      z-index: 1;
    }
    .ambient-glow-3 {
      position: absolute;
      top: -5%;
      right: 10%;
      width: 1000px;
      height: 1000px;
      border-radius: 50%;
      background: radial-gradient(circle, rgba(0, 194, 255, 0.15) 0%, transparent 70%);
      pointer-events: none;
      z-index: 1;
    }
    /* Continuous connecting bridge between slides */
    .panoramic-ribbon {
      position: absolute;
      top: 52%;
      left: 0;
      width: 100%;
      height: 2px;
      background: linear-gradient(90deg,
        transparent 0%,
        rgba(0, 194, 255, 0.25) 20%,
        rgba(123, 47, 255, 0.4) 50%,
        rgba(0, 194, 255, 0.3) 80%,
        transparent 100%
      );
      pointer-events: none;
      z-index: 2;
    }
    .slide {
      width: 1080px;
      height: 1350px; /* Standard 4:5 Instagram Carousel aspect ratio */
      scroll-snap-align: start;
      position: relative;
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 100px 90px;
      border-right: 1px solid rgba(123, 47, 255, 0.18);
      overflow: hidden;
      z-index: 3;
    }
    .slide:last-child {
      border-right: none;
    }
    .slide-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      padding-bottom: 30px;
    }
    .brand-wrap {
      display: flex;
      align-items: center;
      gap: 16px;
    }
    .brand-title {
      font-size: 20px;
      font-weight: 300;
      letter-spacing: 0.28em;
      text-transform: uppercase;
      color: #ffffff;
    }
    .brand-handle {
      font-family: 'JetBrains Mono', monospace;
      font-size: 14px;
      color: #00C2FF;
      background: rgba(0, 194, 255, 0.1);
      padding: 6px 14px;
      border-radius: 9999px;
      border: 1px solid rgba(0, 194, 255, 0.3);
    }
    .slide-content {
      margin: auto 0;
      display: flex;
      flex-direction: column;
      gap: 36px;
      max-width: 900px;
    }
    .slide-eyebrow {
      font-family: 'JetBrains Mono', monospace;
      font-size: 15px;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      color: #00C2FF;
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .slide-eyebrow::before {
      content: '';
      display: inline-block;
      width: 24px;
      height: 2px;
      background: #00C2FF;
    }
    .slide-title {
      font-size: 58px;
      font-weight: 700;
      line-height: 1.15;
      letter-spacing: -0.01em;
      color: #ffffff;
    }
    .slide-body {
      font-size: 26px;
      font-weight: 400;
      line-height: 1.6;
      color: #a5a5cf;
    }
    .slide-badge {
      display: inline-block;
      font-family: 'JetBrains Mono', monospace;
      font-size: 14px;
      padding: 10px 20px;
      border-radius: 10px;
      border: 1px solid rgba(123, 47, 255, 0.4);
      background: rgba(123, 47, 255, 0.12);
      color: #c4b5fd;
      width: fit-content;
    }
    .cta-box {
      margin-top: 20px;
      padding: 30px;
      border-radius: 16px;
      background: linear-gradient(135deg, rgba(0, 194, 255, 0.1) 0%, rgba(123, 47, 255, 0.15) 100%);
      border: 1px solid rgba(0, 194, 255, 0.3);
    }
    .cta-box p {
      font-size: 24px;
      font-weight: 600;
      color: #00C2FF;
    }
    .slide-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      padding-top: 30px;
      font-family: 'JetBrains Mono', monospace;
      font-size: 16px;
      color: #71719c;
    }
    .slide-counter {
      color: #00C2FF;
      font-weight: 600;
    }
    .swipe-hint {
      display: flex;
      align-items: center;
      gap: 10px;
      color: #a5a5cf;
    }
  </style>
</head>
<body>
  <div class="carousel-container">
    <div class="ambient-glow-1"></div>
    <div class="ambient-glow-2"></div>
    <div class="ambient-glow-3"></div>
    <div class="panoramic-ribbon"></div>

    ${slides
      .map(
        (slide) => `
    <section class="slide" id="slide-${slide.slideNumber}">
      <header class="slide-header">
        <div class="brand-wrap">
          ${starSvg}
          <span class="brand-title">LINDEV</span>
        </div>
        <span class="brand-handle">@lindev.ai</span>
      </header>

      <div class="slide-content">
        <div class="slide-eyebrow">${escapeHtml(slide.eyebrow)}</div>
        <h2 class="slide-title">${escapeHtml(slide.title)}</h2>
        <p class="slide-body">${escapeHtml(slide.bodyText)}</p>
        <div class="slide-badge">${escapeHtml(slide.visualHighlight)}</div>
        ${
          slide.callToAction
            ? `<div class="cta-box"><p>${escapeHtml(slide.callToAction)}</p></div>`
            : ""
        }
      </div>

      <footer class="slide-footer">
        <span class="slide-counter">0${slide.slideNumber} / 05</span>
        <span class="swipe-hint">${slide.slideNumber < 5 ? "Desliza →" : "Fin del Carrusel"}</span>
      </footer>
    </section>
    `
      )
      .join("\n")}
  </div>
</body>
</html>`;
}

export function generateSingleSlideHtml(content: ContentItem, slide: CarouselSlideData): string {
  const fullHtml = generatePanoramicCarouselHtml(content);
  return fullHtml;
}

export async function downloadCarouselZip(content: ContentItem): Promise<void> {
  const zip = new JSZip();

  // 1. Panoramic full carousel document
  const fullHtml = generatePanoramicCarouselHtml(content);
  zip.file("carousel-panoramico.html", fullHtml);

  // 2. Individual slide files
  resolveSlides(content).forEach((slide) => {
    zip.file(`slide-${slide.slideNumber}.html`, fullHtml);
  });

  // 3. Caption file (without hashtags)
  zip.file("caption.txt", content.caption || "");

  // 4. Metadata manifest
  const manifest = {
    title: content.title,
    format: "carrusel-5-slides",
    status: content.status,
    scheduledDate: content.scheduledDate,
    exportedAt: new Date().toISOString(),
    aspectRatio: "4:5 (1080x1350)",
    slidesCount: 5,
    agency: "LinDev AI Studio",
    account: "@lindev.ai",
  };
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));

  // Generate zip binary
  const blob = await zip.generateAsync({ type: "blob" });

  // Browser download trigger
  const safeFilename = content.title
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 40);

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `lindev-carousel-${safeFilename || "content"}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function escapeHtml(str: string): string {
  if (!str) return "";
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
