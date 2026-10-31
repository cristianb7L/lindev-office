"use client";

import { useStorageMode } from "@/lib/use-storage-mode";

import React, { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Search,
  Filter,
  Layers,
  Copy,
  Download,
  Edit2,
  Trash2,
  Check,
  Calendar,
  Plus,
  Sparkles,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import type { ContentItem, ContentStatus } from "@/lib/storage-provider";
import { deleteContent, saveContent, sanitizeNoHashtags } from "@/lib/storage-provider";
import { downloadCarouselZip } from "@/lib/carousel-exporter";
import { getCreativeDesigns, getCreativeDesign } from "@/lib/storage-provider";
import { downloadCreativeZip } from "@/lib/creative-engine/exporter";
import { rowFormatLabel } from "@/lib/creative-engine/bridge";
import { renderCreativeSvg } from "@/lib/creative-engine/renderers";
import type { CreativeDesignRecord } from "@/lib/creative-engine/types";

interface ContentLibraryProps {
  contents: ContentItem[];
  onSelectContent: (content: ContentItem) => void;
  onCreateNew: () => void;
  onRefresh: () => void;
}

/**
 * Miniatura del diseño vinculado, generada por el mismo renderizador SVG del
 * editor (escape garantizado por `escapeMarkup`). Si el diseño fue eliminado
 * se muestra un estado de respaldo, nunca una referencia inválida.
 */
const DesignArtwork = memo(function DesignArtwork({ design }: { design: CreativeDesignRecord }) {
  const id = useId();
  const svg = useMemo(() => {
    try { return renderCreativeSvg(design, { slide: 0, idPrefix: id }); } catch { return ""; }
  }, [design, id]);
  if (!svg) {
    return (
      <div className="flex aspect-[4/5] items-center justify-center rounded-lg border border-dashed border-[#252552] bg-[#0E0E22] p-4 text-center text-[10px] font-mono text-[#71719c]">
        Diseño no disponible
      </div>
    );
  }
  return <div className="overflow-hidden rounded-lg border border-[#252552]" dangerouslySetInnerHTML={{ __html: svg }} />;
});

export default function ContentLibrary({
  contents,
  onSelectContent,
  onCreateNew,
  onRefresh,
}: ContentLibraryProps) {
  const storageMode = useStorageMode();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"Todos" | ContentStatus>("Todos");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [designs, setDesigns] = useState<CreativeDesignRecord[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<string | null>(null);

  // Prevención de guardados duplicados
  const saveLockRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    getCreativeDesigns().then(items => { if (!cancelled) setDesigns(items); })
      .catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : "Error al cargar los diseños"); });
    return () => { cancelled = true; };
  }, [contents, storageMode]);

  const linkedDesignOf = (item: ContentItem): CreativeDesignRecord | null =>
    item.designId ? designs.find((design) => design.id === item.designId) ?? null : null;

  const filtered = contents.filter((item) => {
    const matchesStatus = statusFilter === "Todos" || item.status === statusFilter;
    const query = searchQuery.toLowerCase().trim();
    if (!query) return matchesStatus;

    const matchesTitle = item.title.toLowerCase().includes(query);
    const matchesCaption = item.caption.toLowerCase().includes(query);
    const matchesSlides = (item.slides ?? []).some(
      (s) =>
        s.title.toLowerCase().includes(query) ||
        s.bodyText.toLowerCase().includes(query) ||
        s.eyebrow.toLowerCase().includes(query)
    );

    return matchesStatus && (matchesTitle || matchesCaption || matchesSlides);
  });

  const handleCopyCaption = async (item: ContentItem) => {
    try {
      const clean = sanitizeNoHashtags(item.caption);
      await navigator.clipboard.writeText(clean);
      setCopiedId(item.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch (err) {
      console.error("Failed to copy caption:", err);
    }
  };

  const handleDownload = async (item: ContentItem) => {
    try {
      const linked = item.designId ? await getCreativeDesign(item.designId) : null;
      if (item.designId && !linked) throw new Error("Diseño vinculado no disponible");
      if (linked) await downloadCreativeZip(linked);
      else await downloadCarouselZip(item);
    } catch (err) {
      console.error("Failed to download zip:", err);
      alert("Error al descargar el paquete ZIP.");
    }
  };

  const handleDelete = async (id: string) => {
    if (saveLockRef.current) return;
    if (confirm("¿Estás seguro de eliminar este contenido?")) {
      saveLockRef.current = true;
      setSaving(true);
      setError(null);
      try {
        await deleteContent(id);
        setLastSaved("Contenido eliminado");
        setTimeout(() => setLastSaved(null), 3000);
        onRefresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Error al eliminar el contenido");
      } finally {
        setSaving(false);
        saveLockRef.current = false;
      }
    }
  };

  const handleStatusChange = async (item: ContentItem, newStatus: ContentStatus) => {
    if (saveLockRef.current) return;
    saveLockRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await saveContent({
        ...item,
        status: newStatus,
      });
      setLastSaved("Estado actualizado");
      setTimeout(() => setLastSaved(null), 3000);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cambiar el estado");
    } finally {
      setSaving(false);
      saveLockRef.current = false;
    }
  };

  const handleDuplicate = async (item: ContentItem) => {
    if (saveLockRef.current) return;
    saveLockRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await saveContent({
        ...item,
        id: undefined,
        title: `${item.title} (Copia)`,
        status: "Borrador",
        ...(item.designId ? { designId: undefined } : {}),
      });
      setLastSaved("Contenido duplicado");
      setTimeout(() => setLastSaved(null), 3000);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al duplicar el contenido");
    } finally {
      setSaving(false);
      saveLockRef.current = false;
    }
  };

  const getStatusBadge = (st: ContentStatus) => {
    switch (st) {
      case "Aprobado":
        return "bg-[#00C2FF]/15 border-[#00C2FF]/40 text-[#00C2FF]";
      case "Revisión":
        return "bg-[#7B2FFF]/15 border-[#7B2FFF]/40 text-[#c4b5fd]";
      case "Borrador":
        return "bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B]";
      default:
        return "bg-[#252552] text-white";
    }
  };

  return (
    <div className="space-y-6 font-sans">
      {/* Top Search & Filter Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#252552] pb-4">
        <div className="flex flex-1 items-center gap-3 max-w-md">
          <div className="relative w-full">
            <Search className="w-4 h-4 text-[#71719c] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por título, contenido o slide..."
              className="w-full rounded-lg border border-[#252552] bg-[#101026] pl-9 pr-4 py-2 text-xs text-white placeholder-[#71719c] focus:border-[#00C2FF] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* Status Filter Chips */}
          <div className="flex items-center rounded-lg border border-[#252552] bg-[#101026] p-1 text-xs">
            {(["Todos", "Borrador", "Revisión", "Aprobado"] as const).map((st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1 rounded text-xs transition-all ${
                  statusFilter === st
                    ? "bg-[#0E0E22] text-white font-medium border border-[#7B2FFF]/40 shadow-sm"
                    : "text-[#71719c] hover:text-white"
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <button
            onClick={onCreateNew}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white text-xs font-medium shadow-md hover:opacity-95 transition-all"
          >
            <Plus className="w-4 h-4" />
            <span>Nuevo Carrusel</span>
          </button>
        </div>
      </div>

      {/* Error state */}
      {error && (
        <div className="rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/5 p-4 space-y-2">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-[#EF4444]" />
            <div>
              <p className="text-sm text-[#EF4444] font-medium">Error</p>
              <p className="text-xs text-[#a5a5cf]">{error}</p>
            </div>
          </div>
          <button
            onClick={() => setError(null)}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded border border-[#00C2FF]/40 bg-[#00C2FF]/10 text-[#00C2FF] text-xs font-medium hover:bg-[#00C2FF]/20 transition-all"
          >
            <RefreshCw className="w-4 h-4" /> Reintentar
          </button>
        </div>
      )}

      {/* Success toast */}
      {lastSaved && !error && (
        <div className="rounded-xl border border-[#10B981]/30 bg-[#10B981]/5 p-4 space-y-2">
          <div className="flex items-start gap-3">
            <Check className="w-5 h-5 text-[#10B981]" />
            <div>
              <p className="text-sm text-[#10B981] font-medium">{lastSaved}</p>
            </div>
          </div>
        </div>
      )}

      {/* Content Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#252552] bg-[#101026]/40 p-12 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-xl bg-[#00C2FF]/10 border border-[#00C2FF]/20 flex items-center justify-center text-[#00C2FF]">
            <Layers className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-medium text-white">
              {searchQuery || statusFilter !== "Todos"
                ? "No se encontraron contenidos con estos filtros"
                : "La biblioteca de contenido está vacía"}
            </h3>
            <p className="text-xs text-[#a5a5cf] max-w-md mx-auto">
              Crea carruseles panorámicos de 5 slides y guiones estructurados para Instagram sin hashtags.
            </p>
          </div>
          <button
            onClick={onCreateNew}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#00C2FF]/40 bg-[#00C2FF]/10 text-[#00C2FF] text-xs font-medium hover:bg-[#00C2FF]/20 transition-all"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Crear primer carrusel</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((item) => {
            const linked = linkedDesignOf(item);
            return (
            <div
              key={item.id}
              className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5 space-y-4 flex flex-col justify-between hover:border-[#00C2FF]/40 transition-all group"
            >
              {/* Header */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  {/* Status Dropdown */}
                  <select
                    value={item.status}
                    onChange={(e) => handleStatusChange(item, e.target.value as ContentStatus)}
                    disabled={saving}
                    className={`text-[10px] font-mono px-2 py-0.5 rounded-full border cursor-pointer focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed ${getStatusBadge(
                      item.status
                    )}`}
                  >
                    <option value="Borrador">Borrador</option>
                    <option value="Revisión">Revisión</option>
                    <option value="Aprobado">Aprobado</option>
                  </select>

                  <span className="text-[10px] font-mono text-[#71719c]">
                    {linked
                      ? `${rowFormatLabel(item.format).toUpperCase()} · DISEÑO`
                      : item.slides
                      ? `${item.slides.length} SLIDES (4:5)`
                      : "PIEZA CREATIVA"}
                  </span>
                </div>

                {/* Live artwork for Creative Engine-linked pieces */}
                {linked && <DesignArtwork design={linked} />}

                {/* Removed-design placeholder: content stays manageable */}
                {item.designId && !linked && !item.slides && (
                  <div className="flex aspect-[4/5] items-center justify-center rounded-lg border border-dashed border-[#252552] bg-[#0E0E22] p-4 text-center text-[10px] font-mono text-[#71719c]">
                    Diseño no disponible en el almacenamiento seleccionado
                  </div>
                )}

                <h3 className="text-sm font-medium text-white group-hover:text-[#00C2FF] transition-colors line-clamp-2 flex items-start gap-1.5">
                  {linked && <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00C2FF]" aria-label="Pieza de Creative Engine" />}
                  {item.title}
                </h3>

                {/* 5-Slide Mini Ribbon Indicator */}
                <div className="grid grid-cols-5 gap-1 py-1">
                  {(item.slides ?? []).map((s) => (
                    <div
                      key={s.slideNumber}
                      className="h-1.5 rounded-full bg-[#7B2FFF]/30 group-hover:bg-[#00C2FF]/60 transition-colors"
                      title={`Slide ${s.slideNumber}: ${s.title}`}
                    />
                  ))}
                </div>

                {/* Caption Snippet */}
                {item.caption && (
                  <p className="text-xs text-[#a5a5cf] line-clamp-3 bg-[#0E0E22]/80 p-2.5 rounded-lg border border-[#252552]/80">
                    {item.caption}
                  </p>
                )}
              </div>

              {/* Bottom Actions */}
              <div className="space-y-3 pt-3 border-t border-[#252552]">
                <div className="flex items-center justify-between text-[11px] font-mono text-[#71719c]">
                  <div className="flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>{item.scheduledDate || "Sin fecha"}</span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1 pt-1">
                  <button
                    onClick={() => onSelectContent(item)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#00C2FF]/40 bg-[#00C2FF]/10 text-white text-xs hover:bg-[#00C2FF]/20 transition-colors"
                  >
                    <Edit2 className="w-3 h-3 text-[#00C2FF]" />
                    <span>{linked ? "Editar diseño" : "Editar"}</span>
                  </button>

                  <button
                    onClick={() => handleCopyCaption(item)}
                    className="p-1.5 rounded-lg border border-[#252552] text-[#a5a5cf] hover:text-white"
                    title="Copiar Caption (sin hashtags)"
                  >
                    {copiedId === item.id ? (
                      <Check className="w-3.5 h-3.5 text-[#10B981]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>

                  <button
                    onClick={() => handleDownload(item)}
                    className="p-1.5 rounded-lg border border-[#252552] text-[#a5a5cf] hover:text-white"
                    title={linked ? "Descargar ZIP con PNG y SVG del diseño" : "Descargar ZIP con HTML y assets"}
                  >
                    <Download className="w-3.5 h-3.5 text-[#00C2FF]" />
                  </button>

                  {!linked && (
                    <button
                      onClick={() => handleDuplicate(item)}
                      disabled={saving}
                      className="p-1.5 rounded-lg border border-[#252552] text-[#a5a5cf] hover:text-white disabled:opacity-50 disabled:cursor-not-allowed"
                      title="Duplicar Carrusel"
                    >
                      <Layers className="w-3.5 h-3.5" />
                    </button>
                  )}

                  <button
                    onClick={() => handleDelete(item.id)}
                    disabled={saving}
                    className="p-1.5 rounded-lg border border-[#252552] text-[#71719c] hover:text-[#EF4444] disabled:opacity-50 disabled:cursor-not-allowed"
                    title="Eliminar"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
