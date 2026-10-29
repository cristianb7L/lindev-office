"use client";

import React from "react";
import { useOfficeStore } from "@/store/office-store";
import { LinDevStar } from "@/components/brand/LinDevLogo";
import {
  Bot,
  Layers,
  Sparkles,
  TrendingUp,
  FolderGit2,
  BarChart3,
  ArrowRight,
  ShieldCheck,
  Terminal,
  Activity,
  Cpu,
} from "lucide-react";

function InstagramIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="20" height="20" x="2" y="2" rx="5" ry="5"/>
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/>
      <line x1="17.5" x2="17.51" y1="6.5" y2="6.5"/>
    </svg>
  );
}

interface DashboardViewProps {
  onNavigate: (department: string) => void;
}

export default function DashboardView({ onNavigate }: DashboardViewProps) {
  const agents = useOfficeStore((s) => s.agents);
  const connected = useOfficeStore((s) => s.connected);
  const teamMessages = useOfficeStore((s) => s.teamMessages);
  const projectList = useOfficeStore((s) => s.projectList);

  const activeAgentsCount = Array.from(agents.values()).filter(
    (a) => a.status === "working"
  ).length;

  const totalTokens = Array.from(agents.values()).reduce(
    (acc, a) => acc + (a.tokenUsage?.inputTokens || 0) + (a.tokenUsage?.outputTokens || 0),
    0
  );

  const departments = [
    {
      id: "office",
      name: "AI Office",
      desc: "Oficina virtual interactiva y terminales de ejecución multiagente.",
      icon: Bot,
      color: "#00C2FF",
      badge: "Motor Central",
    },
    {
      id: "marketing",
      name: "Marketing Studio",
      desc: "Creación y estructuración de guiones de reels, carruseles y campañas.",
      icon: Sparkles,
      color: "#7B2FFF",
      badge: "Contenido",
    },
    {
      id: "social",
      name: "Social Media",
      desc: "Planificación de publicaciones y cuadrícula visual para Instagram @lindev.ai.",
      icon: InstagramIcon,
      color: "#EC4899",
      badge: "@lindev.ai",
    },
    {
      id: "sales",
      name: "Sales Center",
      desc: "Pipeline de prospectos, cotizaciones y propuestas técnicas comerciales.",
      icon: TrendingUp,
      color: "#10B981",
      badge: "Comercial",
    },
    {
      id: "projects",
      name: "Projects",
      desc: "Desarrollo de sitios web, chatbots de IA y flujos de automatización.",
      icon: FolderGit2,
      color: "#3B82F6",
      badge: "Desarrollo",
    },
    {
      id: "analytics",
      name: "Analytics",
      desc: "Telemetría real, cómputo de tokens, latencias y costes de inferencia.",
      icon: BarChart3,
      color: "#F59E0B",
      badge: "Telemetría",
    },
  ];

  return (
    <div className="flex-1 overflow-y-auto px-6 py-8 max-w-7xl mx-auto w-full space-y-8 font-sans">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-[#252552] bg-gradient-to-r from-[#10102b] via-[#0E0E22] to-[#121235] p-8 shadow-2xl">
        <div className="absolute -right-8 -top-8 opacity-20 pointer-events-none">
          <LinDevStar size={240} />
        </div>
        <div className="relative z-10 max-w-2xl space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-[#00C2FF]/30 bg-[#00C2FF]/10 text-xs font-mono text-[#00C2FF]">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>PLATAFORMA PRIVADA • 127.0.0.1</span>
          </div>
          <h1 className="text-3xl font-light tracking-wide text-white">
            Panel Principal <span className="font-semibold text-transparent bg-clip-text bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF]">LinDev AI Studio</span>
          </h1>
          <p className="text-sm text-[#a5a5cf] leading-relaxed">
            Centro de control unificado para dirigir nuestra agencia de inteligencia artificial.
            Supervisa agentes autónomos, planifica campañas en @lindev.ai y gestiona desarrollos técnicos en un entorno local aislado y seguro.
          </p>
        </div>
      </div>

      {/* Real-time KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* KPI 1 */}
        <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5 backdrop-blur-sm">
          <div className="flex items-center justify-between text-[#a5a5cf]">
            <span className="text-xs uppercase tracking-wider font-mono">Agentes Contratados</span>
            <Bot className="w-4 h-4 text-[#00C2FF]" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-semibold text-white">{agents.size}</span>
            <span className="text-xs text-[#00C2FF]">
              ({activeAgentsCount} trabajando)
            </span>
          </div>
          <p className="mt-2 text-xs text-[#71719c]">
            {agents.size === 0
              ? "Sin agentes en la oficina"
              : `${agents.size} agentes listos en memoria`}
          </p>
        </div>

        {/* KPI 2 */}
        <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5 backdrop-blur-sm">
          <div className="flex items-center justify-between text-[#a5a5cf]">
            <span className="text-xs uppercase tracking-wider font-mono">Proyectos Registrados</span>
            <Layers className="w-4 h-4 text-[#7B2FFF]" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-semibold text-white">{projectList.length}</span>
            <span className="text-xs text-[#7B2FFF]">Locales</span>
          </div>
          <p className="mt-2 text-xs text-[#71719c]">
            {projectList.length === 0
              ? "No hay proyectos archivados aún"
              : `${projectList.length} proyectos en el historial`}
          </p>
        </div>

        {/* KPI 3 */}
        <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5 backdrop-blur-sm">
          <div className="flex items-center justify-between text-[#a5a5cf]">
            <span className="text-xs uppercase tracking-wider font-mono">Consumo de Tokens</span>
            <Cpu className="w-4 h-4 text-[#10B981]" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-semibold text-white font-mono">
              {totalTokens.toLocaleString()}
            </span>
            <span className="text-xs text-[#10B981]">tokens</span>
          </div>
          <p className="mt-2 text-xs text-[#71719c]">
            {totalTokens === 0
              ? "Sin inferencias en la sesión actual"
              : "Inferencia acumulada en la sesión"}
          </p>
        </div>

        {/* KPI 4 */}
        <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5 backdrop-blur-sm">
          <div className="flex items-center justify-between text-[#a5a5cf]">
            <span className="text-xs uppercase tracking-wider font-mono">Gateway Local</span>
            <Activity className="w-4 h-4 text-[#F59E0B]" />
          </div>
          <div className="mt-3 flex items-center gap-2">
            <span
              className={`w-3 h-3 rounded-full ${
                connected ? "bg-[#10B981] shadow-[0_0_10px_#10B981]" : "bg-[#EF4444]"
              }`}
            />
            <span className="text-xl font-semibold text-white font-mono">
              {connected ? "ONLINE" : "OFFLINE"}
            </span>
          </div>
          <p className="mt-2 text-xs text-[#71719c] font-mono">
            127.0.0.1 • Sandbox Activo
          </p>
        </div>
      </div>

      {/* Departments Grid */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-light tracking-wide text-white">
            Departamentos de la Agencia
          </h2>
          <span className="text-xs text-[#71719c]">LinDev Operations Architecture</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {departments.map((dept) => {
            const Icon = dept.icon;
            return (
              <div
                key={dept.id}
                onClick={() => onNavigate(dept.id)}
                className="group relative cursor-pointer overflow-hidden rounded-xl border border-[#252552] bg-[#101026]/60 p-6 transition-all duration-200 hover:border-[#7B2FFF]/50 hover:bg-[#151535]/80 hover:shadow-xl"
              >
                <div className="flex items-start justify-between">
                  <div
                    className="p-3 rounded-xl border border-white/10"
                    style={{ backgroundColor: `${dept.color}15`, color: dept.color }}
                  >
                    <Icon className="w-6 h-6" />
                  </div>
                  <span
                    className="text-[10px] font-mono tracking-wider px-2 py-0.5 rounded-full border border-white/10 uppercase"
                    style={{ color: dept.color, backgroundColor: `${dept.color}10` }}
                  >
                    {dept.badge}
                  </span>
                </div>

                <h3 className="mt-4 text-base font-medium text-white group-hover:text-[#00C2FF] transition-colors">
                  {dept.name}
                </h3>
                <p className="mt-1.5 text-xs text-[#a5a5cf] leading-relaxed line-clamp-2">
                  {dept.desc}
                </p>

                <div className="mt-5 flex items-center gap-1 text-xs text-[#00C2FF] font-medium group-hover:translate-x-1 transition-transform">
                  <span>Acceder al departamento</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Real-time Activity Feed */}
      <div className="rounded-xl border border-[#252552] bg-[#101026]/60 p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[#00C2FF]" />
            <h3 className="text-sm font-medium text-white uppercase tracking-wider font-mono">
              Flujo de Actividad en Tiempo Real
            </h3>
          </div>
          <span className="text-xs font-mono text-[#71719c]">
            {teamMessages.length} eventos registrados
          </span>
        </div>

        {teamMessages.length === 0 ? (
          <div className="py-8 text-center space-y-2 border border-dashed border-[#252552] rounded-lg">
            <p className="text-sm text-[#a5a5cf]">No hay actividad reciente del equipo multiagente.</p>
            <p className="text-xs text-[#71719c]">
              Al iniciar tareas o planificaciones en AI Office, los mensajes y delegaciones aparecerán aquí en vivo.
            </p>
          </div>
        ) : (
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {teamMessages.slice(-5).reverse().map((msg) => (
              <div
                key={msg.id}
                className="flex items-start gap-3 p-3 rounded-lg border border-[#252552]/60 bg-[#0E0E22]/60 text-xs font-mono"
              >
                <span className="text-[#00C2FF] font-semibold">[{msg.fromAgentName}]</span>
                <span className="text-[#71719c]">→</span>
                {msg.toAgentName && (
                  <span className="text-[#7B2FFF] font-semibold">@{msg.toAgentName}:</span>
                )}
                <span className="text-[#e2e8f0] flex-1 truncate">{msg.message}</span>
                <span className="text-[#71719c] text-[10px]">
                  {new Date(msg.timestamp).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
