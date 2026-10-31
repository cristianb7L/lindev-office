"use client";

import React, { useState, useRef } from "react";
import {
  Calendar,
  Plus,
  Target,
  Users,
  Clock,
  Trash2,
  Edit2,
  CheckCircle2,
  Layers,
  Sparkles,
  AlertCircle,
  RefreshCw,
  Check,
} from "lucide-react";
import type { Campaign, CampaignStatus, ContentItem } from "@/lib/storage-provider";
import { saveCampaign, deleteCampaign } from "@/lib/storage-provider";

interface CampaignManagerProps {
  campaigns: Campaign[];
  contents: ContentItem[];
  onRefresh: () => void;
  onSelectCampaignForNewContent?: (campaignId: string) => void;
}

export default function CampaignManager({
  campaigns,
  contents,
  onRefresh,
  onSelectCampaignForNewContent,
}: CampaignManagerProps) {
  const [showModal, setShowModal] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<Campaign | null>(null);

  // Form State
  const [name, setName] = useState("");
  const [objective, setObjective] = useState("");
  const [targetAudience, setTargetAudience] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [status, setStatus] = useState<CampaignStatus>("Planificada");

  // Estados de carga y error
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<string | null>(null);

  // Prevención de guardados duplicados
  const saveLockRef = useRef(false);

  const openCreateModal = () => {
    setEditingCampaign(null);
    setName("");
    setObjective("");
    setTargetAudience("");
    setStartDate(new Date().toISOString().split("T")[0]);
    setEndDate("");
    setStatus("Planificada");
    setShowModal(true);
  };

  const openEditModal = (camp: Campaign) => {
    setEditingCampaign(camp);
    setName(camp.name);
    setObjective(camp.objective);
    setTargetAudience(camp.targetAudience);
    setStartDate(camp.startDate);
    setEndDate(camp.endDate);
    setStatus(camp.status);
    setShowModal(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (saveLockRef.current) return;

    saveLockRef.current = true;
    setSaving(true);
    setError(null);

    try {
      await saveCampaign({
        id: editingCampaign?.id,
        name,
        objective,
        targetAudience,
        startDate,
        endDate,
        status,
      });

      setLastSaved(editingCampaign ? "Campaña actualizada" : "Campaña creada");
      setTimeout(() => setLastSaved(null), 3000);

      setShowModal(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al guardar la campaña");
    } finally {
      setSaving(false);
      saveLockRef.current = false;
    }
  };

  const handleDelete = async (id: string) => {
    if (saveLockRef.current) return;
    if (confirm("¿Eliminar esta campaña? Los contenidos asociados permanecerán guardados.")) {
      saveLockRef.current = true;
      setSaving(true);
      setError(null);
      try {
        await deleteCampaign(id);
        setLastSaved("Campaña eliminada");
        setTimeout(() => setLastSaved(null), 3000);
        await onRefresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Error al eliminar la campaña");
      } finally {
        setSaving(false);
        saveLockRef.current = false;
      }
    }
  };

  const getStatusBadge = (st: CampaignStatus) => {
    switch (st) {
      case "Activa":
        return "bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]";
      case "Planificada":
        return "bg-[#00C2FF]/15 border-[#00C2FF]/40 text-[#00C2FF]";
      case "Completada":
        return "bg-[#7B2FFF]/15 border-[#7B2FFF]/40 text-[#c4b5fd]";
      case "Pausada":
        return "bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B]";
      default:
        return "bg-[#252552] text-white";
    }
  };

  return (
    <div className="space-y-6 font-sans">
      {/* Subheader */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#252552] pb-4">
        <div>
          <h2 className="text-base font-medium text-white flex items-center gap-2">
            <Target className="w-4 h-4 text-[#7B2FFF]" />
            <span>Gestor de Campañas de LinDev AI Studio</span>
          </h2>
          <p className="text-xs text-[#a5a5cf]">
            Planifica los lanzamientos estratégicos de la agencia, sus audiencias objetivo y períodos de ejecución.
          </p>
        </div>

        <button
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white text-xs font-medium shadow-md hover:opacity-95 transition-all self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Nueva Campaña</span>
        </button>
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
      {lastSaved && (
        <div className="rounded-xl border border-[#10B981]/30 bg-[#10B981]/5 p-4 space-y-2">
          <div className="flex items-start gap-3">
            <Check className="w-5 h-5 text-[#10B981]" />
            <div>
              <p className="text-sm text-[#10B981] font-medium">{lastSaved}</p>
            </div>
          </div>
        </div>
      )}

      {/* Campaigns Grid / List */}
      {campaigns.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#252552] bg-[#101026]/40 p-12 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-xl bg-[#7B2FFF]/10 border border-[#7B2FFF]/20 flex items-center justify-center text-[#7B2FFF]">
            <Target className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-medium text-white">No hay campañas registradas</h3>
            <p className="text-xs text-[#a5a5cf] max-w-md mx-auto">
              Crea tu primera campaña para agrupar reels, carruseles y piezas de contenido en torno a un objetivo real de la agencia.
            </p>
          </div>
          <button
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#00C2FF]/40 bg-[#00C2FF]/10 text-[#00C2FF] text-xs font-medium hover:bg-[#00C2FF]/20 transition-all"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Crear primera campaña</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {campaigns.map((camp) => {
            const pieces = contents.filter((item) => item.campaignId === camp.id);
            const linkedDesigns = pieces.filter((item) => item.designId).length;
            return (
            <div
              key={camp.id}
              className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5 space-y-4 flex flex-col justify-between hover:border-[#7B2FFF]/50 transition-all"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${getStatusBadge(
                      camp.status
                    )}`}
                  >
                    {camp.status}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => openEditModal(camp)}
                      className="p-1 rounded text-[#71719c] hover:text-white"
                      title="Editar Campaña"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleDelete(camp.id)}
                      className="p-1 rounded text-[#71719c] hover:text-[#EF4444]"
                      title="Eliminar Campaña"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <h3 className="text-sm font-medium text-white">{camp.name}</h3>

                <p className="text-xs text-[#a5a5cf] line-clamp-2">
                  <strong className="text-white">Objetivo:</strong> {camp.objective}
                </p>

                <div className="flex items-center gap-1.5 text-xs text-[#c4b5fd]">
                  <Users className="w-3.5 h-3.5 text-[#00C2FF]" />
                  <span>Audiencia: {camp.targetAudience}</span>
                </div>
              </div>

              <div className="pt-3 border-t border-[#252552] flex items-center justify-between text-[11px] font-mono text-[#71719c]">
                <div className="flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  <span>
                    {camp.startDate} {camp.endDate ? `→ ${camp.endDate}` : ""}
                  </span>
                </div>

                {onSelectCampaignForNewContent && (
                  <button
                    onClick={() => onSelectCampaignForNewContent(camp.id)}
                    className="text-[#00C2FF] hover:underline"
                    title="Crear un diseño en Creative Engine vinculado a esta campaña"
                  >
                    {pieces.length > 0
                      ? `${pieces.length} pieza${pieces.length > 1 ? "s" : ""} (${linkedDesigns} con diseño)`
                      : "+ Diseño"}
                  </button>
                )}
              </div>
            </div>
            );
          })}
        </div>
      )}

      {/* Modal Creación / Edición */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl border border-[#252552] bg-[#0E0E22] p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-[#252552] pb-3">
              <h3 className="text-base font-medium text-white">
                {editingCampaign ? "Editar Campaña" : "Nueva Campaña Estratégica"}
              </h3>
              <button
                onClick={() => setShowModal(false)}
                className="text-[#a5a5cf] hover:text-white text-xs"
              >
                Cerrar
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 text-xs">
              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">
                  NOMBRE DE LA CAMPAÑA
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ej: Lanzamiento Q1: Automatizaciones para Agencias"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white placeholder-[#71719c] focus:border-[#00C2FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">
                  OBJETIVO DE LA CAMPAÑA
                </label>
                <textarea
                  rows={3}
                  required
                  placeholder="Ej: Posicionar a LinDev AI Studio como referente de ingeniería multiagente y captar prospectos calificados para desarrollo de chatbots."
                  value={objective}
                  onChange={(e) => setObjective(e.target.value)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white placeholder-[#71719c] focus:border-[#00C2FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">
                  AUDIENCIA OBJETIVO (TARGET)
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ej: Fundadores, CTOs, Directores de Operaciones B2B"
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white placeholder-[#71719c] focus:border-[#00C2FF] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#a5a5cf] mb-1 font-mono">FECHA INICIO</label>
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white focus:border-[#00C2FF] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[#a5a5cf] mb-1 font-mono">FECHA FIN</label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white focus:border-[#00C2FF] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">ESTADO</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as CampaignStatus)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white focus:border-[#00C2FF] focus:outline-none"
                >
                  <option value="Planificada">Planificada</option>
                  <option value="Activa">Activa</option>
                  <option value="Completada">Completada</option>
                  <option value="Pausada">Pausada</option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#252552]">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 rounded-lg border border-[#252552] text-[#a5a5cf] hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white font-medium shadow-md disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {saving ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                      Guardando…
                    </>
                  ) : (
                    editingCampaign ? "Guardar Cambios" : "Crear Campaña"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
