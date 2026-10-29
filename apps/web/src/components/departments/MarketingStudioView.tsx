"use client";

import React, { useState } from "react";
import { Sparkles, Video, Layers, Calendar, Plus, FileText, CheckCircle2 } from "lucide-react";

export default function MarketingStudioView() {
  const [activeTab, setActiveTab] = useState<"reels" | "carousels" | "campaigns">("reels");

  // Real local state for drafts (starts completely empty — no fake data)
  const [reels, setReels] = useState<Array<{ id: string; title: string; hook: string; body: string; cta: string; status: string }>>([]);
  const [carousels, setCarousels] = useState<Array<{ id: string; title: string; slidesCount: number; concept: string; status: string }>>([]);
  const [campaigns, setCampaigns] = useState<Array<{ id: string; name: string; objective: string; status: string }>>([]);

  const [showCreator, setShowCreator] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newHook, setNewHook] = useState("");
  const [newBody, setNewBody] = useState("");
  const [newCta, setNewCta] = useState("");

  const handleCreateReel = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setReels((prev) => [
      ...prev,
      {
        id: Date.now().toString(),
        title: newTitle,
        hook: newHook,
        body: newBody,
        cta: newCta,
        status: "Borrador",
      },
    ]);
    setNewTitle("");
    setNewHook("");
    setNewBody("");
    setNewCta("");
    setShowCreator(false);
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-8 max-w-7xl mx-auto w-full space-y-6 font-sans">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#252552] pb-6">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-lg bg-[#7B2FFF]/10 text-[#7B2FFF] border border-[#7B2FFF]/30">
              <Sparkles className="w-5 h-5" />
            </span>
            <h1 className="text-2xl font-light tracking-wide text-white">
              Marketing Studio
            </h1>
          </div>
          <p className="mt-1 text-xs text-[#a5a5cf]">
            Creación de contenido de alto impacto para LinDev AI Studio: Reels técnicos, carruseles de valor y campañas.
          </p>
        </div>

        <button
          onClick={() => setShowCreator(true)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white text-xs font-medium shadow-lg hover:opacity-95 transition-all"
        >
          <Plus className="w-4 h-4" />
          <span>Crear Nuevo Contenido</span>
        </button>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-[#252552]/80">
        <button
          onClick={() => setActiveTab("reels")}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-all ${
            activeTab === "reels"
              ? "border-[#00C2FF] text-[#00C2FF]"
              : "border-transparent text-[#a5a5cf] hover:text-white"
          }`}
        >
          <Video className="w-4 h-4" />
          <span>Reels & Guiones ({reels.length})</span>
        </button>

        <button
          onClick={() => setActiveTab("carousels")}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-all ${
            activeTab === "carousels"
              ? "border-[#7B2FFF] text-[#7B2FFF]"
              : "border-transparent text-[#a5a5cf] hover:text-white"
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>Carruseles ({carousels.length})</span>
        </button>

        <button
          onClick={() => setActiveTab("campaigns")}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-all ${
            activeTab === "campaigns"
              ? "border-[#10B981] text-[#10B981]"
              : "border-transparent text-[#a5a5cf] hover:text-white"
          }`}
        >
          <Calendar className="w-4 h-4" />
          <span>Campañas ({campaigns.length})</span>
        </button>
      </div>

      {/* Tab Contents with Real Empty States */}
      {activeTab === "reels" && (
        <div className="space-y-4">
          {reels.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#252552] bg-[#101026]/40 p-12 text-center space-y-4">
              <div className="mx-auto w-12 h-12 rounded-xl bg-[#7B2FFF]/10 border border-[#7B2FFF]/20 flex items-center justify-center text-[#7B2FFF]">
                <Video className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-medium text-white">No hay guiones de reels registrados</h3>
                <p className="text-xs text-[#a5a5cf] max-w-md mx-auto">
                  Estructura guiones profesionales para Instagram: Gancho en los primeros 3 segundos, desarrollo técnico y llamada a la acción clara.
                </p>
              </div>
              <button
                onClick={() => setShowCreator(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#00C2FF]/40 bg-[#00C2FF]/10 text-[#00C2FF] text-xs font-medium hover:bg-[#00C2FF]/20 transition-all"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Escribir primer guion</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {reels.map((reel) => (
                <div key={reel.id} className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono text-[#00C2FF] uppercase">{reel.status}</span>
                    <span className="text-[10px] text-[#71719c] font-mono">REEL</span>
                  </div>
                  <h4 className="text-sm font-medium text-white">{reel.title}</h4>
                  <div className="space-y-1 text-xs text-[#a5a5cf] bg-[#0E0E22] p-3 rounded-lg border border-[#252552]">
                    <p><strong className="text-[#00C2FF]">Gancho (0-3s):</strong> {reel.hook}</p>
                    <p><strong className="text-white">Desarrollo:</strong> {reel.body}</p>
                    <p><strong className="text-[#7B2FFF]">CTA:</strong> {reel.cta}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === "carousels" && (
        <div className="rounded-xl border border-dashed border-[#252552] bg-[#101026]/40 p-12 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-xl bg-[#7B2FFF]/10 border border-[#7B2FFF]/20 flex items-center justify-center text-[#7B2FFF]">
            <Layers className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-medium text-white">Sin carruseles en proceso</h3>
            <p className="text-xs text-[#a5a5cf] max-w-md mx-auto">
              Diseña carruseles educativos de 5 a 10 diapositivas sobre agentes, automatizaciones y arquitectura de software.
            </p>
          </div>
        </div>
      )}

      {activeTab === "campaigns" && (
        <div className="rounded-xl border border-dashed border-[#252552] bg-[#101026]/40 p-12 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-xl bg-[#10B981]/10 border border-[#10B981]/20 flex items-center justify-center text-[#10B981]">
            <Calendar className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-medium text-white">Sin campañas de marketing activas</h3>
            <p className="text-xs text-[#a5a5cf] max-w-md mx-auto">
              Planifica lanzamientos de nuevos servicios de IA, captación de prospectos y posicionamiento de marca.
            </p>
          </div>
        </div>
      )}

      {/* Creation Modal */}
      {showCreator && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl border border-[#252552] bg-[#0E0E22] p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-[#252552] pb-3">
              <h3 className="text-base font-medium text-white">Nuevo Guion de Reel</h3>
              <button onClick={() => setShowCreator(false)} className="text-[#a5a5cf] hover:text-white text-xs">
                Cerrar
              </button>
            </div>

            <form onSubmit={handleCreateReel} className="space-y-4 text-xs">
              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">TÍTULO DEL REEL</label>
                <input
                  type="text"
                  required
                  placeholder="Ej: Cómo desplegar un agente local en 60 segundos"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white placeholder-[#71719c] focus:border-[#00C2FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[#00C2FF] mb-1 font-mono">GANCHO / HOOK (0 - 3 SEGUNDOS)</label>
                <input
                  type="text"
                  required
                  placeholder="Ej: ¿Sigues programando agentes con herramientas en la nube lentas?"
                  value={newHook}
                  onChange={(e) => setNewHook(e.target.value)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white placeholder-[#71719c] focus:border-[#00C2FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">CUERPO / DESARROLLO TÉCNICO</label>
                <textarea
                  rows={3}
                  required
                  placeholder="Explica la solución o el proceso con claridad y valor..."
                  value={newBody}
                  onChange={(e) => setNewBody(e.target.value)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white placeholder-[#71719c] focus:border-[#00C2FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[#7B2FFF] mb-1 font-mono">LLAMADA A LA ACCIÓN (CTA)</label>
                <input
                  type="text"
                  required
                  placeholder="Ej: Comenta AGENTE para recibir la arquitectura completa."
                  value={newCta}
                  onChange={(e) => setNewCta(e.target.value)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white placeholder-[#71719c] focus:border-[#7B2FFF] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#252552]">
                <button
                  type="button"
                  onClick={() => setShowCreator(false)}
                  className="px-4 py-2 rounded-lg border border-[#252552] text-[#a5a5cf] hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white font-medium"
                >
                  Guardar Guion
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
