"use client";

import React, { useState } from "react";
import { useOfficeStore } from "@/store/office-store";
import { FolderGit2, Plus, Globe, Bot, Workflow, ExternalLink, Calendar, Terminal } from "lucide-react";

interface ProjectsViewProps {
  onNavigateToOffice: () => void;
}

export default function ProjectsView({ onNavigateToOffice }: ProjectsViewProps) {
  const projectList = useOfficeStore((s) => s.projectList);
  const activeProjectId = useOfficeStore((s) => s.activeProjectId);
  const setActiveProject = useOfficeStore((s) => s.setActiveProject);

  const [filterType, setFilterType] = useState<"all" | "web" | "chatbot" | "automation">("all");

  return (
    <div className="flex-1 overflow-y-auto px-6 py-8 max-w-7xl mx-auto w-full space-y-6 font-sans">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#252552] pb-6">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-lg bg-[#3B82F6]/10 text-[#3B82F6] border border-[#3B82F6]/30">
              <FolderGit2 className="w-5 h-5" />
            </span>
            <h1 className="text-2xl font-light tracking-wide text-white">
              Projects Hub
            </h1>
          </div>
          <p className="mt-1 text-xs text-[#a5a5cf]">
            Desarrollo e ingeniería de soluciones de LinDev AI Studio: Sitios web, chatbots de IA y automatizaciones empresariales.
          </p>
        </div>

        <button
          onClick={onNavigateToOffice}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white text-xs font-medium shadow-lg hover:opacity-95 transition-all"
        >
          <Plus className="w-4 h-4" />
          <span>Iniciar Proyecto en AI Office</span>
        </button>
      </div>

      {/* Services Categories */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-4 flex items-start gap-3">
          <div className="p-2 rounded-lg bg-[#00C2FF]/10 text-[#00C2FF]">
            <Globe className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-xs font-medium text-white">Desarrollo Web</h3>
            <p className="text-[11px] text-[#a5a5cf] mt-0.5">Aplicaciones Next.js, PWAs y landing pages de alto rendimiento.</p>
          </div>
        </div>

        <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-4 flex items-start gap-3">
          <div className="p-2 rounded-lg bg-[#7B2FFF]/10 text-[#7B2FFF]">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-xs font-medium text-white">Chatbots & Asistentes</h3>
            <p className="text-[11px] text-[#a5a5cf] mt-0.5">Asistentes conversacionales inteligentes con memoria y RAG.</p>
          </div>
        </div>

        <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-4 flex items-start gap-3">
          <div className="p-2 rounded-lg bg-[#10B981]/10 text-[#10B981]">
            <Workflow className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-xs font-medium text-white">Automatizaciones</h3>
            <p className="text-[11px] text-[#a5a5cf] mt-0.5">Flujos autónomos de trabajo, pipelines de datos y webhooks.</p>
          </div>
        </div>
      </div>

      {/* Project List */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-mono uppercase tracking-wider text-[#71719c]">
            Proyectos Registrados en Repositorio Local
          </h2>
          <span className="text-xs font-mono text-[#00C2FF]">
            {projectList.length} Proyectos
          </span>
        </div>

        {projectList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#252552] bg-[#101026]/40 p-12 text-center space-y-4">
            <div className="mx-auto w-12 h-12 rounded-xl bg-[#3B82F6]/10 border border-[#3B82F6]/20 flex items-center justify-center text-[#3B82F6]">
              <FolderGit2 className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-medium text-white">No hay proyectos archivados en disco</h3>
              <p className="text-xs text-[#a5a5cf] max-w-md mx-auto">
                Los proyectos se crean de forma aislada mediante ramas de Git Worktrees en el motor multiagente.
                Entra a AI Office y aprueba un plan para crear el primer proyecto.
              </p>
            </div>
            <button
              onClick={onNavigateToOffice}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#00C2FF]/40 bg-[#00C2FF]/10 text-[#00C2FF] text-xs font-medium hover:bg-[#00C2FF]/20 transition-all"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Abrir AI Office y crear proyecto</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {projectList.map((project) => (
              <div
                key={project.id}
                className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5 space-y-3 hover:border-[#3B82F6] transition-all"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono text-[#00C2FF]">{project.id}</span>
                  <span className="text-[10px] text-[#71719c] font-mono">
                    {project.eventCount} eventos
                  </span>
                </div>
                <h3 className="text-sm font-medium text-white">{project.name}</h3>
                <div className="text-xs text-[#a5a5cf] space-y-1">
                  <p>Agentes involucrados: {project.agentNames?.join(", ") || "Ninguno"}</p>
                  {project.preview?.entryFile && (
                    <p className="text-[11px] text-[#10B981] font-mono">
                      Entry: {project.preview.entryFile}
                    </p>
                  )}
                </div>
                <button
                  onClick={onNavigateToOffice}
                  className="mt-2 w-full flex items-center justify-center gap-2 py-1.5 rounded-lg border border-[#252552] text-xs text-[#00C2FF] hover:bg-[#151535] transition-colors"
                >
                  <span>Abrir en AI Office</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
