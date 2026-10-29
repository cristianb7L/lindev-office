"use client";

import React, { useState } from "react";
import { TrendingUp, Plus, UserPlus, DollarSign, Building2, Mail, Phone } from "lucide-react";

interface Lead {
  id: string;
  clientName: string;
  company: string;
  service: "Desarrollo Web" | "Chatbot de IA" | "Automatización de Procesos";
  stage: "Prospecto" | "Calificado" | "Propuesta Enviada" | "En Negociación" | "Cerrado Ganado";
  contact: string;
}

export default function SalesCenterView() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [showAddLead, setShowAddLead] = useState(false);

  const [clientName, setClientName] = useState("");
  const [company, setCompany] = useState("");
  const [service, setService] = useState<Lead["service"]>("Desarrollo Web");
  const [stage, setStage] = useState<Lead["stage"]>("Prospecto");
  const [contact, setContact] = useState("");

  const stages: Lead["stage"][] = [
    "Prospecto",
    "Calificado",
    "Propuesta Enviada",
    "En Negociación",
    "Cerrado Ganado",
  ];

  const handleCreateLead = (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientName.trim()) return;
    setLeads((prev) => [
      ...prev,
      {
        id: Date.now().toString(),
        clientName,
        company,
        service,
        stage,
        contact,
      },
    ]);
    setClientName("");
    setCompany("");
    setContact("");
    setShowAddLead(false);
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-8 max-w-7xl mx-auto w-full space-y-6 font-sans">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#252552] pb-6">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-lg bg-[#10B981]/10 text-[#10B981] border border-[#10B981]/30">
              <TrendingUp className="w-5 h-5" />
            </span>
            <h1 className="text-2xl font-light tracking-wide text-white">
              Sales Center
            </h1>
          </div>
          <p className="mt-1 text-xs text-[#a5a5cf]">
            Gestión comercial y pipeline de prospectos para LinDev AI Studio: Desarrollo Web, Chatbots de IA y Automatizaciones.
          </p>
        </div>

        <button
          onClick={() => setShowAddLead(true)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white text-xs font-medium shadow-lg hover:opacity-95 transition-all"
        >
          <UserPlus className="w-4 h-4" />
          <span>Registrar Prospecto</span>
        </button>
      </div>

      {/* Services Overview */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-4">
          <span className="text-[10px] font-mono text-[#00C2FF] uppercase tracking-wider">Línea de Servicio</span>
          <h3 className="text-sm font-medium text-white mt-1">Desarrollo Web con IA</h3>
          <p className="text-xs text-[#a5a5cf] mt-1">Sitios web de alta velocidad, arquitecturas modernas y plataformas web a medida.</p>
        </div>

        <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-4">
          <span className="text-[10px] font-mono text-[#7B2FFF] uppercase tracking-wider">Línea de Servicio</span>
          <h3 className="text-sm font-medium text-white mt-1">Chatbots & Asistentes</h3>
          <p className="text-xs text-[#a5a5cf] mt-1">Agentes conversacionales inteligentes con RAG, soporte 24/7 y lógica personalizada.</p>
        </div>

        <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-4">
          <span className="text-[10px] font-mono text-[#10B981] uppercase tracking-wider">Línea de Servicio</span>
          <h3 className="text-sm font-medium text-white mt-1">Automatizaciones</h3>
          <p className="text-xs text-[#a5a5cf] mt-1">Integración de procesos empresariales, pipelines de datos y webhooks eficientes.</p>
        </div>
      </div>

      {/* Pipeline Kanban */}
      <div className="space-y-3">
        <h2 className="text-xs font-mono uppercase tracking-wider text-[#71719c]">
          Pipeline de Seguimiento Comercial
        </h2>

        {leads.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#252552] bg-[#101026]/40 p-12 text-center space-y-4">
            <div className="mx-auto w-12 h-12 rounded-xl bg-[#10B981]/10 border border-[#10B981]/20 flex items-center justify-center text-[#10B981]">
              <TrendingUp className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-medium text-white">Pipeline comercial limpio</h3>
              <p className="text-xs text-[#a5a5cf] max-w-md mx-auto">
                No hay prospectos ni negociaciones ficticias. Registra clientes o prospectos reales para comenzar el seguimiento de propuestas.
              </p>
            </div>
            <button
              onClick={() => setShowAddLead(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#00C2FF]/40 bg-[#00C2FF]/10 text-[#00C2FF] text-xs font-medium hover:bg-[#00C2FF]/20 transition-all"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nuevo Prospecto</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            {stages.map((stageName) => {
              const stageLeads = leads.filter((l) => l.stage === stageName);
              return (
                <div
                  key={stageName}
                  className="rounded-xl border border-[#252552] bg-[#101026]/60 p-3 space-y-3 min-h-[220px]"
                >
                  <div className="flex items-center justify-between border-b border-[#252552] pb-2">
                    <span className="text-xs font-medium text-white">{stageName}</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#252552] text-[#a5a5cf]">
                      {stageLeads.length}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {stageLeads.map((lead) => (
                      <div
                        key={lead.id}
                        className="rounded-lg border border-[#252552] bg-[#0E0E22] p-3 space-y-1.5"
                      >
                        <h4 className="text-xs font-medium text-white">{lead.clientName}</h4>
                        {lead.company && (
                          <div className="flex items-center gap-1 text-[11px] text-[#71719c]">
                            <Building2 className="w-3 h-3" />
                            <span>{lead.company}</span>
                          </div>
                        )}
                        <span className="inline-block text-[10px] font-mono px-1.5 py-0.5 rounded border border-[#00C2FF]/30 bg-[#00C2FF]/10 text-[#00C2FF]">
                          {lead.service}
                        </span>
                        {lead.contact && (
                          <p className="text-[10px] text-[#a5a5cf] font-mono">{lead.contact}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add Lead Modal */}
      {showAddLead && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#252552] bg-[#0E0E22] p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-[#252552] pb-3">
              <h3 className="text-base font-medium text-white">Registrar Prospecto Real</h3>
              <button onClick={() => setShowAddLead(false)} className="text-[#a5a5cf] hover:text-white text-xs">
                Cerrar
              </button>
            </div>

            <form onSubmit={handleCreateLead} className="space-y-4 text-xs">
              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">NOMBRE DEL CONTACTO / CLIENTE</label>
                <input
                  type="text"
                  required
                  placeholder="Ej: Carlos Méndez"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white placeholder-[#71719c] focus:border-[#00C2FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">EMPRESA / PROYECTO</label>
                <input
                  type="text"
                  placeholder="Ej: InnovaTech"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white placeholder-[#71719c] focus:border-[#00C2FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">SERVICIO SOLICITADO</label>
                <select
                  value={service}
                  onChange={(e) => setService(e.target.value as any)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white focus:border-[#00C2FF] focus:outline-none"
                >
                  <option value="Desarrollo Web">Desarrollo Web con IA</option>
                  <option value="Chatbot de IA">Chatbot & Asistente Autónomo</option>
                  <option value="Automatización de Procesos">Automatización de Procesos</option>
                </select>
              </div>

              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">ETAPA COMERCIAL</label>
                <select
                  value={stage}
                  onChange={(e) => setStage(e.target.value as any)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white focus:border-[#00C2FF] focus:outline-none"
                >
                  {stages.map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">CANAL DE CONTACTO / EMAIL</label>
                <input
                  type="text"
                  placeholder="Ej: correo@empresa.com / Telegram"
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white placeholder-[#71719c] focus:border-[#00C2FF] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#252552]">
                <button
                  type="button"
                  onClick={() => setShowAddLead(false)}
                  className="px-4 py-2 rounded-lg border border-[#252552] text-[#a5a5cf] hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white font-medium"
                >
                  Guardar Prospecto
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
