"use client";

import React, { useState, useEffect } from "react";
import {
  Sparkles,
  Layers,
  Calendar,
  Target,
  Plus,
  BookOpen,
} from "lucide-react";
import ContentLibrary from "./marketing/ContentLibrary";
import PanoramicCarouselEditor from "./marketing/PanoramicCarouselEditor";
import CampaignManager from "./marketing/CampaignManager";
import EditorialCalendar from "./marketing/EditorialCalendar";
import CreativeStudio from "./marketing/CreativeStudio";
import {
  getContents,
  getCampaigns,
  saveContent,
  createDefaultSlides,
  type ContentItem,
  type Campaign,
} from "@/lib/marketing-storage";
import { contentItemToDesign, designFieldsForLinkedItem } from "@/lib/creative-engine/bridge";
import type { CreativeDesignRecord } from "@/lib/creative-engine/types";

type MarketingTab = "creative" | "library" | "editor" | "campaigns" | "calendar";

export default function MarketingStudioView() {
  const [activeTab, setActiveTab] = useState<MarketingTab>("creative");
  const [contents, setContents] = useState<ContentItem[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);

  // Selected content for editor
  const [editingContent, setEditingContent] = useState<ContentItem | null>(null);

  // Design loaded from the Library to continue editing in Creative Engine
  const [pendingDesign, setPendingDesign] = useState<CreativeDesignRecord | null>(null);

  // Brief preset (campaign/schedule) waiting for the next Creative Engine design
  const [creativeBrief, setCreativeBrief] = useState<{ campaignId?: string; scheduledDate?: string } | null>(null);

  // Load real data from storage on mount
  const refreshData = () => {
    setContents(getContents());
    setCampaigns(getCampaigns());
  };

  useEffect(() => {
    refreshData();
  }, []);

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

  const handleSelectContentForEdit = (item: ContentItem) => {
    // Piezas vinculadas a Creative Engine vuelven al estudio; conservan su diseño.
    if (item.designId) {
      setPendingDesign(contentItemToDesign(item));
      setActiveTab("creative");
      return;
    }
    setEditingContent(item);
    setActiveTab("editor");
  };

  const handleDesignSaved = (design: CreativeDesignRecord) => {
    // Proyecta título, estado, caption y slides del diseño en sus filas vinculadas.
    const linked = getContents().filter((item) => item.designId === design.id);
    for (const item of linked) saveContent({ ...item, ...designFieldsForLinkedItem(design) });
    if (linked.length > 0) refreshData();
  };

  const handleSaveFromEditor = (updated: ContentItem) => {
    const saved = saveContent(updated);
    setEditingContent(saved);
    refreshData();
  };

  const handleSendToLibrary = (item: ContentItem) => {
    saveContent(item);
    setEditingContent(null);
    refreshData();
    setActiveTab("library");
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
        <CreativeStudio active={activeTab === "creative"} campaigns={campaigns} initialBrief={creativeBrief} pendingDesign={pendingDesign} onSendToLibrary={handleSendToLibrary} onDesignSaved={handleDesignSaved} />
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
