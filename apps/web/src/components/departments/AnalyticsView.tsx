"use client";

import React from "react";
import { useOfficeStore } from "@/store/office-store";
import { BarChart3, Cpu, Zap, Activity, HardDrive, Shield } from "lucide-react";

export default function AnalyticsView() {
  const agents = useOfficeStore((s) => s.agents);
  const connected = useOfficeStore((s) => s.connected);
  const projectList = useOfficeStore((s) => s.projectList);

  const agentsList = Array.from(agents.values());

  const totalInputTokens = agentsList.reduce(
    (acc, a) => acc + (a.tokenUsage?.inputTokens || 0),
    0
  );
  const totalOutputTokens = agentsList.reduce(
    (acc, a) => acc + (a.tokenUsage?.outputTokens || 0),
    0
  );
  const totalTokens = totalInputTokens + totalOutputTokens;

  return (
    <div className="flex-1 overflow-y-auto px-6 py-8 max-w-7xl mx-auto w-full space-y-6 font-sans">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#252552] pb-6">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-lg bg-[#F59E0B]/10 text-[#F59E0B] border border-[#F59E0B]/30">
              <BarChart3 className="w-5 h-5" />
            </span>
            <h1 className="text-2xl font-light tracking-wide text-white">
              Analytics & Telemetría de IA
            </h1>
          </div>
          <p className="mt-1 text-xs text-[#a5a5cf]">
            Medición y registro real del consumo de tokens, eventos del motor multiagente y estado del runtime local.
          </p>
        </div>

        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[#252552] bg-[#101026] text-xs font-mono text-[#a5a5cf]">
          <Shield className="w-3.5 h-3.5 text-[#00C2FF]" />
          <span>Datos de telemetría locales</span>
        </div>
      </div>

      {/* Primary Metrics Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5 space-y-2">
          <div className="flex items-center justify-between text-[#a5a5cf]">
            <span className="text-xs uppercase font-mono tracking-wider">Tokens Totales</span>
            <Cpu className="w-4 h-4 text-[#00C2FF]" />
          </div>
          <div className="text-3xl font-semibold text-white font-mono">
            {totalTokens.toLocaleString()}
          </div>
          <div className="flex items-center gap-3 text-xs text-[#71719c] font-mono pt-1">
            <span>In: {totalInputTokens.toLocaleString()}</span>
            <span>•</span>
            <span>Out: {totalOutputTokens.toLocaleString()}</span>
          </div>
        </div>

        <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5 space-y-2">
          <div className="flex items-center justify-between text-[#a5a5cf]">
            <span className="text-xs uppercase font-mono tracking-wider">Agentes Activos</span>
            <Zap className="w-4 h-4 text-[#7B2FFF]" />
          </div>
          <div className="text-3xl font-semibold text-white font-mono">
            {agentsList.length}
          </div>
          <p className="text-xs text-[#71719c]">
            {agentsList.length === 0
              ? "Sin agentes registrados en la sesión actual"
              : "Agentes monitoreados por el gateway"}
          </p>
        </div>

        <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5 space-y-2">
          <div className="flex items-center justify-between text-[#a5a5cf]">
            <span className="text-xs uppercase font-mono tracking-wider">Estado del Runtime</span>
            <Activity className="w-4 h-4 text-[#10B981]" />
          </div>
          <div className="text-xl font-semibold text-white font-mono flex items-center gap-2">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                connected ? "bg-[#10B981] shadow-[0_0_8px_#10B981]" : "bg-[#EF4444]"
              }`}
            />
            {connected ? "127.0.0.1 Conectado" : "Desconectado"}
          </div>
          <p className="text-xs text-[#71719c] font-mono">
            Socket Local • Aislamiento seguro
          </p>
        </div>
      </div>

      {/* Agent Token Breakdown Table */}
      <div className="rounded-xl border border-[#252552] bg-[#101026]/60 p-6 space-y-4">
        <h2 className="text-xs font-mono uppercase tracking-wider text-[#71719c]">
          Desglose Real de Consumo por Agente
        </h2>

        {agentsList.length === 0 ? (
          <div className="py-12 text-center space-y-2 border border-dashed border-[#252552] rounded-lg">
            <p className="text-sm text-white">Sin agentes activos en la sesión actual</p>
            <p className="text-xs text-[#a5a5cf]">
              A medida que los agentes se creen y ejecuten tareas en AI Office, aquí se registrará el volumen exacto de tokens.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="border-b border-[#252552] text-[#71719c]">
                <tr>
                  <th className="p-3">Agente</th>
                  <th className="p-3">Rol</th>
                  <th className="p-3">Estado</th>
                  <th className="p-3 text-right">Tokens Input</th>
                  <th className="p-3 text-right">Tokens Output</th>
                  <th className="p-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#252552]/40">
                {agentsList.map((agent) => {
                  const inTok = agent.tokenUsage?.inputTokens || 0;
                  const outTok = agent.tokenUsage?.outputTokens || 0;
                  return (
                    <tr key={agent.agentId} className="hover:bg-[#151535]">
                      <td className="p-3 font-medium text-white">{agent.name}</td>
                      <td className="p-3 text-[#a5a5cf]">{agent.role}</td>
                      <td className="p-3">
                        <span className="px-2 py-0.5 rounded text-[10px] bg-[#00C2FF]/10 text-[#00C2FF]">
                          {agent.status}
                        </span>
                      </td>
                      <td className="p-3 text-right text-[#a5a5cf]">{inTok.toLocaleString()}</td>
                      <td className="p-3 text-right text-[#a5a5cf]">{outTok.toLocaleString()}</td>
                      <td className="p-3 text-right font-semibold text-[#00C2FF]">
                        {(inTok + outTok).toLocaleString()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
