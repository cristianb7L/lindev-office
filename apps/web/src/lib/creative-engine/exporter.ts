import JSZip from "jszip";
import type { CreativeDesignRecord } from "./types";
import { renderCreativeSvg } from "./renderers";

type ExportFrame = { index: number; time: number; filename: string };
type CreativeZipOptions = { includePng?: boolean };

function exportFrames(design: CreativeDesignRecord): ExportFrame[] {
  const count = design.format === "carousel"
    ? Math.max(1, design.content.slides?.length || 0)
    : design.format === "reel" ? 3 : 1;

  return Array.from({ length: count }, (_, index) => ({
    index,
    time: index * 3 + 1,
    filename: `${design.format === "reel" ? "escena" : "diseno"}-${index + 1}`,
  }));
}

function creativeDimensions(design: CreativeDesignRecord): { width: number; height: number } {
  return {
    width: 1080,
    height: design.format === "post" || design.format === "carousel" ? 1350 : 1920,
  };
}

/**
 * Convierte el SVG del mismo renderizador del editor en un PNG real.
 * Solo se ejecuta en el navegador; no hace peticiones a servicios externos.
 */
export async function renderCreativePng(
  design: CreativeDesignRecord,
  options: { slide?: number; time?: number } = {},
): Promise<Blob> {
  const svg = renderCreativeSvg(design, options);
  return rasterizeCreativeSvg(svg, creativeDimensions(design));
}

async function rasterizeCreativeSvg(
  svg: string,
  dimensions: { width: number; height: number },
  mime: "image/png" | "image/jpeg" = "image/png",
): Promise<Blob> {
  if (typeof document === "undefined" || typeof Image === "undefined" || typeof URL.createObjectURL !== "function") {
    throw new Error("La exportación PNG requiere un navegador con soporte para Canvas.");
  }

  // Asegura que las fuentes del documento hayan terminado de cargar. Para una
  // portabilidad tipográfica exacta entre dispositivos habrá que incrustar WOFF2.
  if (document.fonts) await document.fonts.ready;

  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    image.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("El navegador no pudo cargar el SVG para exportarlo como PNG."));
      image.src = url;
    });

    if (image.naturalWidth !== dimensions.width || image.naturalHeight !== dimensions.height) {
      throw new Error("La imagen cargada no tiene las dimensiones esperadas.");
    }

    const canvas = document.createElement("canvas");
    canvas.width = dimensions.width;
    canvas.height = dimensions.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No se pudo crear el contexto Canvas 2D.");
    context.drawImage(image, 0, 0, dimensions.width, dimensions.height);

    const png = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob && blob.type === mime) resolve(blob);
        else reject(new Error("El navegador no pudo codificar el PNG."));
      }, mime, 0.9);
    });
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * En el navegador, el ZIP incluye PNG y SVG para todas las diapositivas/escenas.
 * En pruebas de Node se conserva el ZIP de SVG anterior, sin depender de Canvas.
 * Si includePng=true se exige disponer del renderizador del navegador.
 */
export async function buildCreativeZip(
  design: CreativeDesignRecord,
  options: CreativeZipOptions = {},
): Promise<Blob> {
  const zip = new JSZip();
  const includePng = options.includePng ?? (typeof document !== "undefined" && typeof Image !== "undefined");
  const frames = exportFrames(design);

  for (const frame of frames) {
    const svg = renderCreativeSvg(design, { slide: frame.index, time: frame.time });
    zip.file(`${frame.filename}.svg`, svg);
    if (includePng) {
      // Procesamiento secuencial para evitar varios Canvas grandes al mismo tiempo.
      const png = await rasterizeCreativeSvg(svg, creativeDimensions(design));
      zip.file(`${frame.filename}.png`, new Uint8Array(await png.arrayBuffer()));
    }
  }

  zip.file("design.json", JSON.stringify(design, null, 2));
  zip.file(
    "LEEME.txt",
    `LinDev AI Studio — Creative Engine 2.1\n` +
    `Originales SVG editables${includePng ? " y PNG de 1080 px de ancho" : ""}.\n` +
    `Tipografía: Montserrat (Arial como alternativa). La fuente no está incrustada y puede variar entre dispositivos.\n` +
    `Reel: tres fotogramas de referencia; este ZIP NO contiene un video ni un MP4.\n`,
  );
  return zip.generateAsync({ type: "blob" });
}

function downloadBlob(blob: Blob, name: string): void {
  if (typeof document === "undefined") throw new Error("Las descargas requieren un navegador.");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

/** Descarga un PNG individual. La interfaz puede usarlo para un botón «PNG». */
export async function downloadCreativePng(
  design: CreativeDesignRecord,
  options: { slide?: number; time?: number } = {},
): Promise<void> {
  const png = await renderCreativePng(design, options);
  const index = design.format === "reel"
    ? Math.min(3, Math.max(1, Math.floor((options.time ?? 1) / 3) + 1))
    : Math.max(1, Math.floor(options.slide ?? 0) + 1);
  downloadBlob(png, `lindev-${design.format}-${index}.png`);
}

export async function downloadCreativeZip(design: CreativeDesignRecord): Promise<void> {
  const blob = await buildCreativeZip(design);
  downloadBlob(blob, `lindev-${design.format}-${design.visualFamilyId.slice(0, 3)}.zip`);
}

/** JPEGs for Meta, using the existing editor renderer. Reels are not videos. */
export async function renderPublishJpegs(design: CreativeDesignRecord): Promise<Blob[]> {
  if (design.format === "reel") throw new Error("Creative Engine genera fotogramas de referencia, no MP4. Reel no disponible.");
  const count = design.format === "carousel" ? design.content.slides?.length ?? 0 : 1;
  if (design.format === "carousel" && (count < 2 || count > 10)) throw new Error("Carrusel requiere entre 2 y 10 diapositivas.");
  const files: Blob[] = [];
  for (let slide = 0; slide < count; slide++) {
    const blob = await rasterizeCreativeSvg(renderCreativeSvg(design, { slide }), creativeDimensions(design), "image/jpeg");
    if (blob.size > 900000) throw new Error("JPEG excede 900 KB; simplifica el diseño antes de programar.");
    files.push(blob);
  }
  return files;
}
