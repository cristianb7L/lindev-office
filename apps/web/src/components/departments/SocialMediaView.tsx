"use client";

import React, { useState } from "react";
import { Calendar, Plus, Grid3X3, ListFilter, AlertCircle } from "lucide-react";

function InstagramIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="20" height="20" x="2" y="2" rx="5" ry="5"/>
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/>
      <line x1="17.5" x2="17.51" y1="6.5" y2="6.5"/>
    </svg>
  );
}

interface PostItem {
  id: string;
  title: string;
  format: "Reel" | "Carrusel" | "Post Único";
  status: "Borrador" | "Aprobado" | "Programado";
  scheduledDate: string;
}

export default function SocialMediaView() {
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [showPlanModal, setShowPlanModal] = useState(false);

  const [newTitle, setNewTitle] = useState("");
  const [newFormat, setNewFormat] = useState<"Reel" | "Carrusel" | "Post Único">("Reel");
  const [newDate, setNewDate] = useState("");

  const handleAddPost = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setPosts((prev) => [
      ...prev,
      {
        id: Date.now().toString(),
        title: newTitle,
        format: newFormat,
        status: "Programado",
        scheduledDate: newDate || new Date().toISOString().split("T")[0],
      },
    ]);
    setNewTitle("");
    setNewDate("");
    setShowPlanModal(false);
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-8 max-w-7xl mx-auto w-full space-y-6 font-sans">
      {/* Account Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#252552] pb-6">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-[#EC4899] via-[#7B2FFF] to-[#00C2FF] p-0.5 shadow-lg">
            <div className="w-full h-full rounded-[14px] bg-[#0E0E22] flex items-center justify-center text-white">
              <InstagramIcon className="w-7 h-7" />
            </div>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-medium text-white tracking-wide">
                @lindev.ai
              </h1>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full border border-[#00C2FF]/40 bg-[#00C2FF]/10 text-[#00C2FF]">
                Canal Oficial
              </span>
            </div>
            <p className="mt-1 text-xs text-[#a5a5cf]">
              Planificación editorial de Instagram para LinDev AI Studio.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center rounded-lg border border-[#252552] bg-[#101026] p-1 text-xs">
            <button
              onClick={() => setViewMode("grid")}
              className={`p-1.5 rounded ${viewMode === "grid" ? "bg-[#0E0E22] text-[#00C2FF]" : "text-[#71719c]"}`}
              title="Vista Cuadrícula 3x3"
            >
              <Grid3X3 className="w-4 h-4" />
            </button>
            <button
              onClick={() => setViewMode("list")}
              className={`p-1.5 rounded ${viewMode === "list" ? "bg-[#0E0E22] text-[#00C2FF]" : "text-[#71719c]"}`}
              title="Vista Lista"
            >
              <ListFilter className="w-4 h-4" />
            </button>
          </div>

          <button
            onClick={() => setShowPlanModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white text-xs font-medium shadow-lg hover:opacity-95 transition-all"
          >
            <Plus className="w-4 h-4" />
            <span>Planificar Post</span>
          </button>
        </div>
      </div>

      {/* Brand Note Banner */}
      <div className="flex items-center gap-3 p-4 rounded-xl border border-[#00C2FF]/20 bg-[#00C2FF]/5 text-xs text-[#a5a5cf]">
        <AlertCircle className="w-4 h-4 text-[#00C2FF] shrink-0" />
        <span>
          <strong>Directriz de Marca LinDev:</strong> Todas las publicaciones se centran en el valor técnico, arquitectura y demostración real de software. LinDev no utiliza hashtags en sus comunicaciones.
        </span>
      </div>

      {/* Grid or List View */}
      {viewMode === "grid" ? (
        <div className="space-y-4">
          <h2 className="text-xs font-mono uppercase tracking-wider text-[#71719c]">
            Vista Previa de Cuadrícula (Feed Preview)
          </h2>

          {posts.length === 0 ? (
            <div className="grid grid-cols-3 gap-3 max-w-xl mx-auto py-8">
              {Array.from({ length: 9 }).map((_, i) => (
                <div
                  key={i}
                  className="aspect-square rounded-xl border border-dashed border-[#252552] bg-[#101026]/40 flex flex-col items-center justify-center p-4 text-center group hover:border-[#00C2FF]/50 transition-colors"
                >
                  <span className="text-[10px] font-mono text-[#71719c]">Espacio #{i + 1}</span>
                  <span className="text-[11px] text-[#a5a5cf] mt-1">Disponible</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-3 max-w-xl mx-auto py-4">
              {posts.map((post) => (
                <div
                  key={post.id}
                  className="aspect-square rounded-xl border border-[#252552] bg-[#101026] p-4 flex flex-col justify-between hover:border-[#00C2FF] transition-all"
                >
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#00C2FF]">
                    <span>{post.format}</span>
                    <span>{post.scheduledDate}</span>
                  </div>
                  <h4 className="text-xs font-medium text-white line-clamp-3">{post.title}</h4>
                  <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#7B2FFF]/10 text-[#7B2FFF] self-start">
                    {post.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-[#252552] bg-[#101026]/60 overflow-hidden">
          {posts.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-sm text-white">No hay publicaciones en la cola editorial</p>
              <p className="text-xs text-[#a5a5cf]">Planifica la primera pieza de contenido para @lindev.ai.</p>
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#252552] bg-[#0E0E22] text-[#71719c] font-mono">
                <tr>
                  <th className="p-3">Título / Concepto</th>
                  <th className="p-3">Formato</th>
                  <th className="p-3">Estado</th>
                  <th className="p-3">Fecha</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#252552]/40">
                {posts.map((p) => (
                  <tr key={p.id} className="hover:bg-[#151535]">
                    <td className="p-3 text-white font-medium">{p.title}</td>
                    <td className="p-3 text-[#a5a5cf]">{p.format}</td>
                    <td className="p-3 text-[#00C2FF] font-mono">{p.status}</td>
                    <td className="p-3 text-[#71719c] font-mono">{p.scheduledDate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Plan Post Modal */}
      {showPlanModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#252552] bg-[#0E0E22] p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-[#252552] pb-3">
              <h3 className="text-base font-medium text-white">Planificar Publicación</h3>
              <button onClick={() => setShowPlanModal(false)} className="text-[#a5a5cf] hover:text-white text-xs">
                Cerrar
              </button>
            </div>

            <form onSubmit={handleAddPost} className="space-y-4 text-xs">
              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">TÍTULO O CONCEPTO TÉCNICO</label>
                <input
                  type="text"
                  required
                  placeholder="Ej: Demo: Creación de un agente autónomo de análisis"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white placeholder-[#71719c] focus:border-[#00C2FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">FORMATO DE CONTENIDO</label>
                <select
                  value={newFormat}
                  onChange={(e) => setNewFormat(e.target.value as any)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white focus:border-[#00C2FF] focus:outline-none"
                >
                  <option value="Reel">Reel (Video Vertical)</option>
                  <option value="Carrusel">Carrusel Deslizable</option>
                  <option value="Post Único">Post Único / Diagrama</option>
                </select>
              </div>

              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">FECHA DE PUBLICACIÓN</label>
                <input
                  type="date"
                  value={newDate}
                  onChange={(e) => setNewDate(e.target.value)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white focus:border-[#00C2FF] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#252552]">
                <button
                  type="button"
                  onClick={() => setShowPlanModal(false)}
                  className="px-4 py-2 rounded-lg border border-[#252552] text-[#a5a5cf] hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white font-medium"
                >
                  Agregar a Cola
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
