"use client";

import { useStorageMode } from "@/lib/use-storage-mode";

import React, { useState, useEffect, useRef } from "react";
import {
  Sparkles,
  Layers,
  Calendar,
  Target,
  Plus,
  BookOpen,
  AlertCircle,
  RefreshCw,
  Check,
} from "lucide-react";
import ContentLibrary from "./marketing/ContentLibrary";
import PanoramicCarouselEditor from "./marketing/PanoramicCarouselEditor";
import CampaignManager from "./marketing/CampaignManager";
import EditorialCalendar from "./marketing/EditorialCalendar";
import CreativeStudio from "./marketing/CreativeStudio";
import {
  getContents,
  getCreativeDesign,
  getCampaigns,
  saveContent,
  createDefaultSlides,
  type ContentItem,
  type Campaign,
} from "@/lib/storage-provider";
import { persistDesignAndLinkedContents, persistLibraryItem } from "@/lib/creative-persistence";
import type { CreativeDesignRecord } from "@/lib/creative-engine/types";

type MarketingTab = "creative" | "library" | "editor" | "campaigns" | "calendar";

export default function MarketingStudioView() {
  const storageMode = useStorageMode();
  const [activeTab, setActiveTab] = useState<MarketingTab>("creative");
  const [contents, setContents] = useState<ContentItem[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);

  // Selected content for editor
  const [editingContent, setEditingContent] = useState<ContentItem | null>(null);

  // Design loaded from the Library to continue editing in Creative Engine
  const [pendingDesign, setPendingDesign] = useState<CreativeDesignRecord | null>(null);

  // Brief preset (campaign/schedule) waiting for the next Creative Engine design
  const [creativeBrief, setCreativeBrief] = useState<{ campaignId?: string; scheduledDate?: string } | null>(null);

  // Estados de carga y error
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Prevención de guardados duplicados
  const saveLockRef = useRef(false);

  // Load real data from storage on mount
  const refreshData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [contentsList, campaignsList] = await Promise.all([getContents(), getCampaigns()]);
      setContents(contentsList);
      setCampaigns(campaignsList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cargar los datos");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshData();
  }, [storageMode]);

  const handleRetry = () => {
    setError(null);
    refreshData();
  };

  const handleStartNewCarousel = (defaultDate?: string, campaignId?: string) => {
    const today = defaultDate || new Date().toISOString().split("T")[0];
    const newCarousel: ContentItem = {
      id: "",
      campaignId: campaignId || undefined,
      title: "Nuevo Carrusel Panorámico",
      format: "carrusel",
      status: "Borrador",
      scheduledDate: today,
      caption: "¿Por qué la mayoría de agencias fallan al escalar agentes de IA?\n\nNo es un problema de modelos, es un problema de arquitectura de software.\n\nEn LinDev AI Studio desarrollamos una oficina virtual con 4 capas de memoria y aislamiento estricto por Git Worktrees.\n\nDesliza para ver la arquitectura completa o visita lindev.ai.",
      slides: createDefaultSlides("Arquitectura de Agentes Autónomos"),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    setEditingContent(newCarousel);
    setActiveTab("editor");
  };

  const handleSelectContentForEdit = async (item: ContentItem) => {
    // Piezas vinculadas a Creative Engine vuelven al estudio; conservan su diseño.
    if (item.designId) {
      try {
        const stored = await getCreativeDesign(item.designId);
        if (!stored) throw new Error("El diseño vinculado no está disponible en el almacenamiento seleccionado.");
        setPendingDesign(stored);
        setActiveTab("creative");
      } catch (err) { setSaveError(err instanceof Error ? err.message : "Error al cargar el diseño"); }
      return;
    }
    setEditingContent(item);
    setActiveTab("editor");
  };

  const handleDesignSaved = async (design: CreativeDesignRecord) => {
    setSaveError(null);
    setLastSaved(null);
    const stored = await persistDesignAndLinkedContents(design);
    setContents(await getContents());
    return stored;
  };

  const handleSaveFromEditor = async (updated: ContentItem) => {
    if (saveLockRef.current) return;
    saveLockRef.current = true;
    setSaveError(null);
    try {
      const saved = await saveContent(updated);
      setEditingContent(saved);
      setLastSaved(saved.title);
      setTimeout(() => setLastSaved(null), 3000);
      refreshData();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Error al guardar el contenido");
    } finally {
      saveLockRef.current = false;
    }
  };

  const handleSendToLibrary = async (item: ContentItem) => {
    if (saveLockRef.current) throw new Error("Hay otro guardado en curso. Reintenta cuando termine.");
    saveLockRef.current = true;
    setSaveError(null);
    setLastSaved(null);
    try {
      const stored = await persistLibraryItem(item);
      const refreshed = await getContents();
      setContents(refreshed);
      setLastSaved(stored.title);
      setTimeout(() => setLastSaved(null), 3000);
      setEditingContent(null);
      setActiveTab("library");
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Error al enviar a la biblioteca");
      throw err;
    } finally {
      saveLockRef.current = false;
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-6 max-w-7xl mx-auto w-full space-y-6 font-sans">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#252552] pb-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-[#7B2FFF]/15 text-[#7B2FFF] border border-[#7B2FFF]/30">
              <Sparkles className="w-5 h-5 text-[#00C2FF]" />
            </span>
            <h1 className="text-2xl font-light tracking-wide text-white">
              Marketing Studio
            </h1>
          </div>
          <p className="mt-1 text-xs text-[#a5a5cf]">
            Dirección creativa y producción de contenido para LinDev AI Studio.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => setActiveTab("creative")}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white text-xs font-medium shadow-lg hover:opacity-95 transition-all"
          >
            <Plus className="w-4 h-4" />
            <span>Crear diseño</span>
          </button>
        </div>
      </div>

      {/* Loading state */}
      {loading && (
        <div className="flex flex-col items-center justify-center py-20">
          <div className="w-8 h-8 border-4 border-[#252552] border-t-[#00C2FF] rounded-full animate-spin"></div>
          <p className="mt-4 text-xs text-[#a5a5cf]">Cargando datos…</p>
        </div>
      )}

      {/* Error state */}
      {error && !loading && (
        <div className="rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/5 p-4 space-y-2">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-[#EF4444]" />
            <div>
              <p className="text-sm text-[#EF4444] font-medium">Error al cargar datos</p>
              <p className="text-xs text-[#a5a5cf]">{error}</p>
            </div>
          </div>
          <button
            onClick={handleRetry}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded border border-[#00C2FF]/40 bg-[#00C2FF]/10 text-[#00C2FF] text-xs font-medium hover:bg-[#00C2FF]/20 transition-all"
          >
            <RefreshCw className="w-4 h-4" /> Reintentar
          </button>
        </div>
      )}

      {/* Success toast */}
      {lastSaved && !saveError && (
        <div className="rounded-xl border border-[#10B981]/30 bg-[#10B981]/5 p-4 space-y-2">
          <div className="flex items-start gap-3">
            <Check className="w-5 h-5 text-[#10B981]" />
            <div>
              <p className="text-sm text-[#10B981] font-medium">Guardado correctamente</p>
              <p className="text-xs text-[#a5a5cf]">{lastSaved}</p>
            </div>
          </div>
        </div>
      )}

      {/* Save error toast */}
      {saveError && (
        <div className="rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/5 p-4 space-y-2">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-[#EF4444]" />
            <div>
              <p className="text-sm text-[#EF4444] font-medium">Error al guardar</p>
              <p className="text-xs text-[#a5a5cf]">{saveError}</p>
            </div>
          </div>
        </div>
      )}

      {/* Main Tabs Navigation */}
      <div className="flex items-center gap-2 overflow-x-auto border-b border-[#252552]/80">
        <button onClick={() => setActiveTab("creative")} className={`flex shrink-0 items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 ${activeTab === "creative" ? "border-[#00C2FF] text-[#00C2FF]" : "border-transparent text-[#a5a5cf] hover:text-white"}`}>
          <Sparkles className="w-4 h-4" />Creative Engine
        </button>
        <button
          onClick={() => setActiveTab("library")}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-all ${
            activeTab === "library"
              ? "border-[#00C2FF] text-[#00C2FF]"
              : "border-transparent text-[#a5a5cf] hover:text-white"
          }`}
        >
          <BookOpen className="w-4 h-4" />
          <span>Biblioteca de Contenido ({contents.length})</span>
        </button>

        {editingContent && (
          <button
            onClick={() => setActiveTab("editor")}
            className={`flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-all ${
              activeTab === "editor"
                ? "border-[#7B2FFF] text-[#7B2FFF]"
                : "border-transparent text-[#a5a5cf] hover:text-white"
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>Editor Activo ({editingContent.title.slice(0, 18)}...)</span>
          </button>
        )}

        <button
          onClick={() => setActiveTab("campaigns")}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-all ${
            activeTab === "campaigns"
              ? "border-[#7B2FFF] text-[#7B2FFF]"
              : "border-transparent text-[#a5a5cf] hover:text-white"
          }`}
        >
          <Target className="w-4 h-4" />
          <span>Campañas ({campaigns.length})</span>
        </button>

        <button
          onClick={() => setActiveTab("calendar")}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-all ${
            activeTab === "calendar"
              ? "border-[#10B981] text-[#10B981]"
              : "border-transparent text-[#a5a5cf] hover:text-white"
          }`}
        >
          <Calendar className="w-4 h-4" />
          <span>Calendario Editorial</span>
        </button>
      </div>

      {/* Tab Contents */}
      <div hidden={activeTab !== "creative"}>
        <CreativeStudio active={activeTab === "creative"} campaigns={campaigns} initialBrief={creativeBrief} pendingDesign={pendingDesign} onSendToLibrary={handleSendToLibrary} onDesignSaved={handleDesignSaved} onSynced={async () => { setContents(await getContents()); setCampaigns(await getCampaigns()); }} />
      </div>
      {activeTab === "library" && (
        <ContentLibrary
          contents={contents}
          onSelectContent={handleSelectContentForEdit}
          onCreateNew={() => handleStartNewCarousel()}
          onRefresh={refreshData}
        />
      )}

      {activeTab === "editor" && editingContent && (
        <PanoramicCarouselEditor
          content={editingContent}
          onSave={handleSaveFromEditor}
          onCancel={() => setActiveTab("library")}
        />
      )}

      {activeTab === "campaigns" && (
        <CampaignManager
          campaigns={campaigns}
          contents={contents}
          onRefresh={refreshData}
          onSelectCampaignForNewContent={(campId) => {
            setPendingDesign(null);
            setCreativeBrief({ campaignId: campId });
            setActiveTab("creative");
          }}
        />
      )}

      {activeTab === "calendar" && (
        <EditorialCalendar
          contents={contents}
          campaigns={campaigns}
          onSelectContent={handleSelectContentForEdit}
          onCreateForDate={(dateStr) => handleStartNewCarousel(dateStr)}
          onCreateCreativeForDate={(dateStr) => {
            setPendingDesign(null);
            setCreativeBrief({ scheduledDate: dateStr });
            setActiveTab("creative");
          }}
        />
      )}
    </div>
  );
}
