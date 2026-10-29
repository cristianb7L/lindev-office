"use client";

import React, { useState } from "react";
import { LinDevStar } from "@/components/brand/LinDevLogo";
import CaptionEditor from "./CaptionEditor";
import { downloadCarouselZip } from "@/lib/carousel-exporter";
import type { ContentItem, CarouselSlideData, ContentStatus } from "@/lib/marketing-storage";
import {
  Download,
  Save,
  Eye,
  Columns,
  Layers,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  Calendar,
  CheckCircle2,
} from "lucide-react";

interface PanoramicCarouselEditorProps {
  content: ContentItem;
  onSave: (updated: ContentItem) => void;
  onCancel?: () => void;
}

export default function PanoramicCarouselEditor({
  content: initialContent,
  onSave,
  onCancel,
}: PanoramicCarouselEditorProps) {
  const [content, setContent] = useState<ContentItem>(initialContent);
  const [activeSlideIndex, setActiveSlideIndex] = useState<number>(0);
  const [previewMode, setPreviewMode] = useState<"single" | "panoramic">("single");
  const [isSaving, setIsSaving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [saveToast, setSaveToast] = useState(false);

  // Creative Engine-linked pieces without panoramic slides (reel/historia) are edited in Creative Studio instead.
  if (!content.slides) {
    return (
      <div className="flex-1 px-6 py-16 max-w-7xl mx-auto w-full text-center space-y-2">
        <p className="text-sm text-white">Este contenido se edita desde Creative Engine.</p>
        <p className="text-xs text-[#a5a5cf]">Ábrelo con «Editar diseño» en la Biblioteca de Contenido.</p>
      </div>
    );
  }
  const slides = content.slides;
  const currentSlide = slides[activeSlideIndex];

  const updateSlideField = (field: keyof CarouselSlideData, value: string) => {
    setContent((prev) => {
      const nextSlides = [...(prev.slides ?? [])] as NonNullable<ContentItem["slides"]>;
      nextSlides[activeSlideIndex] = {
        ...nextSlides[activeSlideIndex],
        [field]: value,
      };
      return {
        ...prev,
        slides: nextSlides,
      };
    });
  };

  const handleSave = () => {
    setIsSaving(true);
    onSave(content);
    setSaveToast(true);
    setTimeout(() => {
      setIsSaving(false);
      setTimeout(() => setSaveToast(false), 2000);
    }, 400);
  };

  const handleDownloadZip = async () => {
    try {
      setIsExporting(true);
      await downloadCarouselZip(content);
    } catch (err) {
      console.error("Export zip error:", err);
      alert("Error al generar el archivo ZIP del carrusel.");
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-6 max-w-7xl mx-auto w-full space-y-6 font-sans">
      {/* Top Bar with Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#252552] pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-gradient-to-tr from-[#00C2FF]/10 to-[#7B2FFF]/20 border border-[#7B2FFF]/30">
            <Layers className="w-5 h-5 text-[#00C2FF]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={content.title}
                onChange={(e) => setContent((prev) => ({ ...prev, title: e.target.value }))}
                className="bg-transparent text-lg font-medium text-white border-b border-transparent hover:border-[#252552] focus:border-[#00C2FF] focus:outline-none transition-all px-1 py-0.5"
                placeholder="Título del Carrusel..."
              />
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full border border-[#00C2FF]/40 bg-[#00C2FF]/10 text-[#00C2FF]">
                5 Slides Panorámicos
              </span>
            </div>
            <p className="text-xs text-[#a5a5cf] px-1">
              Diseño continuo 4:5 para Instagram con ambientación LinDev y HTML estructurado.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* Status Selector */}
          <select
            value={content.status}
            onChange={(e) => setContent((prev) => ({ ...prev, status: e.target.value as ContentStatus }))}
            className="rounded-lg border border-[#252552] bg-[#101026] text-xs text-white px-3 py-2 font-mono focus:border-[#00C2FF] focus:outline-none"
          >
            <option value="Borrador">Estado: Borrador</option>
            <option value="Revisión">Estado: Revisión</option>
            <option value="Aprobado">Estado: Aprobado</option>
          </select>

          {/* Scheduled Date */}
          <div className="flex items-center gap-1.5 rounded-lg border border-[#252552] bg-[#101026] text-xs text-white px-2.5 py-1.5 font-mono">
            <Calendar className="w-3.5 h-3.5 text-[#a5a5cf]" />
            <input
              type="date"
              value={content.scheduledDate || ""}
              onChange={(e) => setContent((prev) => ({ ...prev, scheduledDate: e.target.value }))}
              className="bg-transparent text-white focus:outline-none text-xs"
            />
          </div>

          {/* Download ZIP */}
          <button
            onClick={handleDownloadZip}
            disabled={isExporting}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#7B2FFF]/50 bg-[#7B2FFF]/10 hover:bg-[#7B2FFF]/20 text-white text-xs font-medium shadow-md transition-all"
            title="Descargar ZIP con HTML panorámico, slides individuales y caption"
          >
            <Download className="w-4 h-4 text-[#00C2FF]" />
            <span>{isExporting ? "Empaquetando ZIP..." : "Descargar ZIP"}</span>
          </button>

          {/* Save Button */}
          <button
            onClick={handleSave}
            disabled={isSaving}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white text-xs font-medium shadow-lg hover:opacity-95 transition-all"
          >
            <Save className="w-4 h-4" />
            <span>{isSaving ? "Guardando..." : "Guardar"}</span>
          </button>

          {onCancel && (
            <button
              onClick={onCancel}
              className="px-3 py-2 rounded-lg border border-[#252552] text-xs text-[#a5a5cf] hover:text-white"
            >
              Volver
            </button>
          )}
        </div>
      </div>

      {saveToast && (
        <div className="flex items-center gap-2 p-3 rounded-lg border border-[#10B981]/40 bg-[#10B981]/15 text-xs text-[#10B981] font-mono animate-fadeIn">
          <CheckCircle2 className="w-4 h-4" />
          <span>Carrusel y caption guardados correctamente en almacenamiento local.</span>
        </div>
      )}

      {/* Main Workspace: Left Editor / Right Real Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Slide Controls & Form (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          {/* Slide Navigation Tabs */}
          <div className="flex items-center justify-between border-b border-[#252552] pb-2">
            <span className="text-xs font-mono text-[#a5a5cf] uppercase tracking-wider">
              Diapositivas (5)
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setPreviewMode("single")}
                className={`p-1.5 rounded text-xs flex items-center gap-1 ${
                  previewMode === "single"
                    ? "bg-[#181838] text-[#00C2FF] border border-[#00C2FF]/30"
                    : "text-[#71719c] hover:text-white"
                }`}
                title="Vista Slide Individual"
              >
                <Eye className="w-3.5 h-3.5" />
                <span className="text-[10px]">Individual</span>
              </button>
              <button
                onClick={() => setPreviewMode("panoramic")}
                className={`p-1.5 rounded text-xs flex items-center gap-1 ${
                  previewMode === "panoramic"
                    ? "bg-[#181838] text-[#7B2FFF] border border-[#7B2FFF]/30"
                    : "text-[#71719c] hover:text-white"
                }`}
                title="Vista Panorámica Continua"
              >
                <Columns className="w-3.5 h-3.5" />
                <span className="text-[10px]">Panorámica</span>
              </button>
            </div>
          </div>

          {/* 5 Slide Buttons */}
          <div className="grid grid-cols-5 gap-2">
            {slides.map((s, idx) => (
              <button
                key={s.slideNumber}
                onClick={() => {
                  setActiveSlideIndex(idx);
                  setPreviewMode("single");
                }}
                className={`py-2 px-1 rounded-lg border text-xs font-mono text-center transition-all ${
                  activeSlideIndex === idx
                    ? "border-[#00C2FF] bg-[#00C2FF]/15 text-white shadow-[0_0_10px_rgba(0,194,255,0.2)]"
                    : "border-[#252552] bg-[#101026] text-[#71719c] hover:text-[#a5a5cf]"
                }`}
              >
                Slide {s.slideNumber}
              </button>
            ))}
          </div>

          {/* Slide Fields Form */}
          <div className="rounded-xl border border-[#252552] bg-[#101026]/90 p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#252552] pb-2">
              <h3 className="text-xs font-mono uppercase text-[#00C2FF]">
                Editando Slide 0{currentSlide.slideNumber} de 05
              </h3>
              <span className="text-[10px] text-[#71719c] font-mono">
                {activeSlideIndex === 0
                  ? "Portada"
                  : activeSlideIndex === 4
                  ? "Cierre & CTA"
                  : "Desarrollo de Valor"}
              </span>
            </div>

            <div>
              <label className="block text-[11px] font-mono text-[#a5a5cf] mb-1">
                SUB-ENCABEZADO / EYEBROW
              </label>
              <input
                type="text"
                value={currentSlide.eyebrow}
                onChange={(e) => updateSlideField("eyebrow", e.target.value)}
                className="w-full rounded-lg border border-[#252552] bg-[#0E0E22] px-3 py-2 text-xs text-white focus:border-[#00C2FF] focus:outline-none"
                placeholder="Ej: LINDEV AI STUDIO"
              />
            </div>

            <div>
              <label className="block text-[11px] font-mono text-white mb-1">
                TÍTULO PRINCIPAL DE LA DIAPOSITIVA
              </label>
              <input
                type="text"
                value={currentSlide.title}
                onChange={(e) => updateSlideField("title", e.target.value)}
                className="w-full rounded-lg border border-[#252552] bg-[#0E0E22] px-3 py-2 text-xs text-white focus:border-[#00C2FF] focus:outline-none font-medium"
                placeholder="Título impactante..."
              />
            </div>

            <div>
              <label className="block text-[11px] font-mono text-[#a5a5cf] mb-1">
                TEXTO DE VALOR / CUERPO
              </label>
              <textarea
                rows={4}
                value={currentSlide.bodyText}
                onChange={(e) => updateSlideField("bodyText", e.target.value)}
                className="w-full rounded-lg border border-[#252552] bg-[#0E0E22] p-3 text-xs text-white placeholder-[#71719c] leading-relaxed focus:border-[#00C2FF] focus:outline-none"
                placeholder="Explicación clara del concepto o solución..."
              />
            </div>

            <div>
              <label className="block text-[11px] font-mono text-[#c4b5fd] mb-1">
                DESTACADO VISUAL / BADGE
              </label>
              <input
                type="text"
                value={currentSlide.visualHighlight}
                onChange={(e) => updateSlideField("visualHighlight", e.target.value)}
                className="w-full rounded-lg border border-[#252552] bg-[#0E0E22] px-3 py-2 text-xs text-white focus:border-[#7B2FFF] focus:outline-none"
                placeholder="Ej: 01 // ARQUITECTURA"
              />
            </div>

            {activeSlideIndex === 4 && (
              <div>
                <label className="block text-[11px] font-mono text-[#00C2FF] mb-1">
                  LLAMADA A LA ACCIÓN (CTA FINAL)
                </label>
                <input
                  type="text"
                  value={currentSlide.callToAction || ""}
                  onChange={(e) => updateSlideField("callToAction", e.target.value)}
                  className="w-full rounded-lg border border-[#00C2FF]/40 bg-[#0E0E22] px-3 py-2 text-xs text-white focus:border-[#00C2FF] focus:outline-none"
                  placeholder="Ej: Visita lindev.ai para explorar la arquitectura..."
                />
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Real Preview Canvas (7 cols) */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between border-b border-[#252552] pb-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono uppercase text-[#71719c]">
                Vista Previa Renderizada (Formato Instagram 4:5)
              </span>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <button
                onClick={() => setActiveSlideIndex((prev) => Math.max(0, prev - 1))}
                disabled={activeSlideIndex === 0 || previewMode === "panoramic"}
                className="p-1 rounded bg-[#101026] text-[#a5a5cf] hover:text-white disabled:opacity-30"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono text-[11px] text-[#00C2FF]">
                {activeSlideIndex + 1} / 5
              </span>
              <button
                onClick={() => setActiveSlideIndex((prev) => Math.min(4, prev + 1))}
                disabled={activeSlideIndex === 4 || previewMode === "panoramic"}
                className="p-1 rounded bg-[#101026] text-[#a5a5cf] hover:text-white disabled:opacity-30"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Render Area */}
          {previewMode === "single" ? (
            /* Single Slide (4:5 Ratio) */
            <div className="flex justify-center items-center py-2">
              <div
                className="w-full max-w-[420px] aspect-[4/5] rounded-2xl border border-[#252552] p-8 flex flex-col justify-between relative overflow-hidden shadow-2xl"
                style={{
                  background: "linear-gradient(180deg, #0E0E22 0%, #08081A 50%, #05050F 100%)",
                }}
              >
                {/* Background Ambient Glow */}
                <div
                  className="absolute -top-16 -right-16 w-48 h-48 rounded-full pointer-events-none"
                  style={{
                    background: "radial-gradient(circle, rgba(0, 194, 255, 0.18) 0%, transparent 70%)",
                  }}
                />
                <div
                  className="absolute -bottom-16 -left-16 w-56 h-56 rounded-full pointer-events-none"
                  style={{
                    background: "radial-gradient(circle, rgba(123, 47, 255, 0.2) 0%, transparent 70%)",
                  }}
                />
                {/* Continuous Ribbon Line */}
                <div className="absolute top-1/2 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-[#00C2FF]/30 to-transparent pointer-events-none" />

                {/* Slide Header */}
                <div className="relative z-10 flex items-center justify-between border-b border-white/10 pb-4">
                  <div className="flex items-center gap-2.5">
                    <LinDevStar size={22} />
                    <span className="font-montserrat font-light text-white text-xs tracking-[0.25em] uppercase">
                      LINDEV
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-[#00C2FF] bg-[#00C2FF]/10 px-2 py-0.5 rounded-full border border-[#00C2FF]/30">
                    @lindev.ai
                  </span>
                </div>

                {/* Slide Body */}
                <div className="relative z-10 space-y-4 my-auto">
                  <div className="flex items-center gap-2">
                    <span className="w-4 h-[2px] bg-[#00C2FF]" />
                    <span className="text-[10px] font-mono uppercase tracking-widest text-[#00C2FF]">
                      {currentSlide.eyebrow}
                    </span>
                  </div>

                  <h2 className="text-xl md:text-2xl font-bold text-white leading-tight tracking-tight">
                    {currentSlide.title}
                  </h2>

                  <p className="text-xs text-[#a5a5cf] leading-relaxed">
                    {currentSlide.bodyText}
                  </p>

                  <div className="pt-2">
                    <span className="inline-block text-[10px] font-mono px-2.5 py-1 rounded-md border border-[#7B2FFF]/40 bg-[#7B2FFF]/15 text-[#c4b5fd]">
                      {currentSlide.visualHighlight}
                    </span>
                  </div>

                  {currentSlide.callToAction && (
                    <div className="mt-2 p-3 rounded-xl border border-[#00C2FF]/40 bg-[#00C2FF]/10">
                      <p className="text-xs font-semibold text-[#00C2FF]">
                        {currentSlide.callToAction}
                      </p>
                    </div>
                  )}
                </div>

                {/* Slide Footer */}
                <div className="relative z-10 flex items-center justify-between border-t border-white/10 pt-4 text-[10px] font-mono">
                  <span className="text-[#00C2FF] font-semibold">
                    0{currentSlide.slideNumber} / 05
                  </span>
                  <span className="text-[#71719c]">
                    {currentSlide.slideNumber < 5 ? "Desliza →" : "Fin del Carrusel"}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            /* Panoramic View: All 5 slides connected horizontally */
            <div className="overflow-x-auto pb-4 pt-2">
              <div
                className="flex gap-4 p-4 rounded-2xl border border-[#252552] w-max"
                style={{
                  background: "linear-gradient(90deg, #0E0E22 0%, #08081A 50%, #05050F 100%)",
                }}
              >
                {slides.map((slide, idx) => (
                  <div
                    key={slide.slideNumber}
                    onClick={() => {
                      setActiveSlideIndex(idx);
                      setPreviewMode("single");
                    }}
                    className="w-[240px] aspect-[4/5] rounded-xl border border-[#252552] p-4 flex flex-col justify-between relative overflow-hidden bg-[#0E0E22]/90 cursor-pointer hover:border-[#00C2FF] transition-all"
                  >
                    <div className="flex items-center justify-between text-[9px] border-b border-white/10 pb-2">
                      <LinDevStar size={14} />
                      <span className="font-mono text-[#00C2FF]">@lindev.ai</span>
                    </div>

                    <div className="space-y-1.5 my-auto">
                      <span className="text-[8px] font-mono text-[#00C2FF] uppercase block truncate">
                        {slide.eyebrow}
                      </span>
                      <h4 className="text-xs font-semibold text-white line-clamp-2">
                        {slide.title}
                      </h4>
                      <p className="text-[9px] text-[#a5a5cf] line-clamp-3">
                        {slide.bodyText}
                      </p>
                    </div>

                    <div className="flex items-center justify-between text-[9px] font-mono border-t border-white/10 pt-2 text-[#71719c]">
                      <span className="text-[#00C2FF]">0{slide.slideNumber} / 05</span>
                      <span>Desliza →</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Caption Editor Section */}
      <div className="pt-2">
        <CaptionEditor
          value={content.caption}
          onChange={(newCaption) => setContent((prev) => ({ ...prev, caption: newCaption }))}
        />
      </div>
    </div>
  );
}
