"use client";

import React, { ReactNode } from "react";
import LinDevLogo from "@/components/brand/LinDevLogo";
import { useOfficeStore } from "@/store/office-store";
import {
  LayoutDashboard,
  Bot,
  Sparkles,
  TrendingUp,
  FolderGit2,
  BarChart3,
  Terminal,
  Settings,
  HelpCircle,
  Share2,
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

export type DepartmentKey =
  | "dashboard"
  | "office"
  | "marketing"
  | "social"
  | "sales"
  | "projects"
  | "analytics"
  | "ai"
  | "autopublish";

interface LinDevShellProps {
  currentDepartment: DepartmentKey;
  onDepartmentChange: (department: DepartmentKey) => void;
  officeContent: ReactNode;
  departmentContent: ReactNode;
  onOpenSettings?: () => void;
  onOpenCommandPalette?: () => void;
}

export default function LinDevShell({
  currentDepartment,
  onDepartmentChange,
  officeContent,
  departmentContent,
  onOpenSettings,
  onOpenCommandPalette,
}: LinDevShellProps) {
  const connected = useOfficeStore((s) => s.connected);
  const agents = useOfficeStore((s) => s.agents);

  const departments: Array<{
    id: DepartmentKey;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    accentColor: string;
  }> = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, accentColor: "#00C2FF" },
    { id: "office", label: "AI Office", icon: Bot, accentColor: "#00C2FF" },
    { id: "marketing", label: "Marketing Studio", icon: Sparkles, accentColor: "#7B2FFF" },
    { id: "social", label: "Social Media", icon: InstagramIcon, accentColor: "#EC4899" },
    { id: "sales", label: "Sales Center", icon: TrendingUp, accentColor: "#10B981" },
    { id: "projects", label: "Projects", icon: FolderGit2, accentColor: "#3B82F6" },
    { id: "analytics", label: "Analytics", icon: BarChart3, accentColor: "#F59E0B" },
    { id: "ai", label: "LinDev AI", icon: Bot, accentColor: "#00C2FF" },
    { id: "autopublish", label: "AutoPublish", icon: Share2, accentColor: "#EC4899" },
  ];

  return (
    <div
      className="h-screen w-screen overflow-hidden flex flex-col font-sans select-none"
      style={{
        background: "linear-gradient(180deg, #0E0E22 0%, #08081A 50%, #05050F 100%)",
        color: "#e2e8f0",
      }}
    >
      {/* ── Top Navigation Bar ── */}
      <header className="h-14 shrink-0 border-b border-[#252552]/80 bg-[#0E0E22]/90 backdrop-blur-md px-4 flex items-center justify-between z-30">
        {/* Left: Brand Logo & Wordmark */}
        <div className="flex items-center gap-6">
          <LinDevLogo size="sm" showWordmark={true} badge="OFFICE" />

          {/* Department Navigation Tabs (Desktop) */}
          <nav className="hidden 2xl:flex items-center gap-1">
            {departments.map((dept) => {
              const Icon = dept.icon;
              const isActive = currentDepartment === dept.id;
              return (
                <button
                  key={dept.id}
                  onClick={() => onDepartmentChange(dept.id)}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-150 ${
                    isActive
                      ? "bg-[#181838] text-white border border-[#7B2FFF]/50 shadow-[0_0_12px_rgba(123,47,255,0.25)]"
                      : "text-[#a5a5cf] hover:text-white hover:bg-[#141430]/60 border border-transparent"
                  }`}
                  style={{
                    color: isActive ? "#ffffff" : undefined,
                  }}
                >
                  <Icon
                    className={`w-3.5 h-3.5 ${
                      isActive ? "text-[#00C2FF]" : "text-[#71719c]"
                    }`}
                  />
                  <span>{dept.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Right: Runtime Status & Quick Actions */}
        <div className="flex items-center gap-3">
          {/* Mobile Department Selector */}
          <div className="2xl:hidden">
            <select
              value={currentDepartment}
              onChange={(e) => onDepartmentChange(e.target.value as DepartmentKey)}
              className="bg-[#141433] text-white text-xs px-2.5 py-1.5 rounded-lg border border-[#252552] focus:outline-none"
            >
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          {/* Local Gateway Badge */}
          <div className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-md border border-[#252552] bg-[#101026] text-[11px] font-mono">
            <span
              className={`w-2 h-2 rounded-full ${
                connected
                  ? "bg-[#10B981] shadow-[0_0_6px_#10B981]"
                  : "bg-[#EF4444] shadow-[0_0_6px_#EF4444]"
              }`}
            />
            <span className={connected ? "text-[#10B981]" : "text-[#EF4444]"}>
              {connected ? "127.0.0.1:ONLINE" : "127.0.0.1:OFFLINE"}
            </span>
          </div>

          {/* Active Agents Badge */}
          {agents.size > 0 && (
            <div className="hidden md:flex items-center gap-1.5 px-2 py-1 rounded-md border border-[#00C2FF]/30 bg-[#00C2FF]/10 text-[11px] font-mono text-[#00C2FF]">
              <Bot className="w-3.5 h-3.5" />
              <span>{agents.size} {agents.size === 1 ? "agente" : "agentes"}</span>
            </div>
          )}

          {/* Command Palette Button */}
          {onOpenCommandPalette && (
            <button
              onClick={onOpenCommandPalette}
              className="hidden sm:flex items-center gap-1.5 px-2 py-1 rounded-md border border-[#252552] bg-[#101026] hover:bg-[#161638] text-[11px] font-mono text-[#a5a5cf] hover:text-white transition-colors"
              title="Paleta de Comandos (⌘K)"
            >
              <span>⌘K</span>
            </button>
          )}

          {/* Settings Button */}
          {onOpenSettings && (
            <button
              onClick={onOpenSettings}
              className="p-1.5 rounded-md border border-[#252552] bg-[#101026] hover:bg-[#161638] text-[#a5a5cf] hover:text-white transition-colors"
              title="Ajustes de la Agencia"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* ── Main Viewport Area ── */}
      <div className="flex-1 relative overflow-hidden flex flex-col">
        {/* Office View (rendered when department is office, hidden otherwise to save CPU/RAM) */}
        <div
          className="w-full h-full"
          style={{
            display: currentDepartment === "office" ? "flex" : "none",
            height: "100%",
            width: "100%",
          }}
        >
          {officeContent}
        </div>

        {/* Other Department Views */}
        {currentDepartment !== "office" && (
          <div className="flex-1 overflow-hidden flex flex-col">
            {departmentContent}
          </div>
        )}
      </div>
    </div>
  );
}
