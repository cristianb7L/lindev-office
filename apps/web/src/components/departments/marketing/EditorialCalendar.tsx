"use client";

import React, { useState } from "react";
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Plus,
  Layers,
  Sparkles,
} from "lucide-react";
import type { ContentItem, Campaign } from "@/lib/marketing-storage";
import { rowFormatLabel } from "@/lib/creative-engine/bridge";

interface EditorialCalendarProps {
  contents: ContentItem[];
  campaigns: Campaign[];
  onSelectContent: (content: ContentItem) => void;
  onCreateForDate: (dateStr: string) => void;
  /** Optional: create a Creative Engine design brief preset for this date. */
  onCreateCreativeForDate?: (dateStr: string) => void;
}

export default function EditorialCalendar({
  contents,
  campaigns,
  onSelectContent,
  onCreateForDate,
  onCreateCreativeForDate,
}: EditorialCalendarProps) {
  const [currentDate, setCurrentDate] = useState(() => new Date());

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const monthNames = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
  ];

  const daysOfWeek = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

  // Days in month
  const firstDayIndex = (new Date(year, month, 1).getDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const prevMonth = () => {
    setCurrentDate(new Date(year, month - 1, 1));
  };

  const nextMonth = () => {
    setCurrentDate(new Date(year, month + 1, 1));
  };

  const formatDayDate = (day: number) => {
    const mm = String(month + 1).padStart(2, "0");
    const dd = String(day).padStart(2, "0");
    return `${year}-${mm}-${dd}`;
  };

  const getStatusColor = (status: ContentItem["status"]) => {
    switch (status) {
      case "Aprobado":
        return "border-[#00C2FF] bg-[#00C2FF]/15 text-[#00C2FF]";
      case "Revisión":
        return "border-[#7B2FFF] bg-[#7B2FFF]/15 text-[#c4b5fd]";
      case "Borrador":
        return "border-[#F59E0B] bg-[#F59E0B]/15 text-[#F59E0B]";
      default:
        return "border-[#252552] text-white";
    }
  };

  return (
    <div className="space-y-4 font-sans">
      {/* Month Navigation Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#252552] pb-4">
        <div>
          <h2 className="text-base font-medium text-white flex items-center gap-2">
            <CalendarIcon className="w-4 h-4 text-[#00C2FF]" />
            <span>Calendario Editorial de LinDev AI Studio</span>
          </h2>
          <p className="text-xs text-[#a5a5cf]">
            Planificación y fechas de publicación para contenidos de Instagram @lindev.ai.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 rounded-lg border border-[#252552] bg-[#101026] p-1 text-xs">
            <button
              onClick={prevMonth}
              className="p-1 rounded text-[#a5a5cf] hover:text-white"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-3 font-mono font-medium text-white">
              {monthNames[month]} {year}
            </span>
            <button
              onClick={nextMonth}
              className="p-1 rounded text-[#a5a5cf] hover:text-white"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            onClick={() => onCreateForDate(formatDayDate(new Date().getDate()))}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Programar Hoy</span>
          </button>
        </div>
      </div>

      {/* Calendar Grid */}
      <div className="rounded-xl border border-[#252552] bg-[#101026]/90 overflow-hidden shadow-xl">
        {/* Days Header */}
        <div className="grid grid-cols-7 border-b border-[#252552] bg-[#0E0E22] text-center font-mono text-[11px] text-[#71719c] py-2.5">
          {daysOfWeek.map((day) => (
            <div key={day}>{day}</div>
          ))}
        </div>

        {/* Days Matrix */}
        <div className="grid grid-cols-7 auto-rows-fr divide-x divide-y divide-[#252552]/60">
          {/* Empty cells before month start */}
          {Array.from({ length: firstDayIndex }).map((_, i) => (
            <div key={`empty-${i}`} className="min-h-[105px] bg-[#0E0E22]/30 p-2" />
          ))}

          {/* Month days */}
          {Array.from({ length: daysInMonth }).map((_, i) => {
            const dayNumber = i + 1;
            const dateStr = formatDayDate(dayNumber);
            const dayContents = contents.filter((c) => c.scheduledDate === dateStr);

            const isToday =
              new Date().toISOString().split("T")[0] === dateStr;

            return (
              <div
                key={dateStr}
                onClick={() => {
                  if (dayContents.length === 0) {
                    onCreateForDate(dateStr);
                  }
                }}
                className={`min-h-[105px] p-2 flex flex-col justify-between transition-colors group cursor-pointer ${
                  isToday ? "bg-[#181838]/60" : "hover:bg-[#151535]/50"
                }`}
              >
                {/* Day Header */}
                <div className="flex items-center justify-between">
                  <span
                    className={`text-xs font-mono px-1.5 py-0.5 rounded ${
                      isToday
                        ? "bg-[#00C2FF] text-[#08081A] font-bold"
                        : "text-[#a5a5cf] group-hover:text-white"
                    }`}
                  >
                    {dayNumber}
                  </span>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onCreateForDate(dateStr);
                    }}
                    className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-[#00C2FF] hover:bg-[#00C2FF]/10 transition-opacity"
                    title={`Crear carrusel para el ${dateStr}`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                  {onCreateCreativeForDate && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onCreateCreativeForDate(dateStr);
                      }}
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-[#7B2FFF] hover:bg-[#7B2FFF]/10 transition-opacity"
                      title={`Programar un diseño de Creative Engine para el ${dateStr}`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Day Content Badges */}
                <div className="space-y-1 my-auto">
                  {dayContents.map((content) => (
                    <div
                      key={content.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectContent(content);
                      }}
                      className={`p-1.5 rounded border text-[10px] font-mono truncate hover:opacity-90 transition-all ${getStatusColor(
                        content.status
                      )}`}
                      title={`${content.title} (${content.status})`}
                    >
                      <span className="font-semibold block truncate">
                        {content.designId ? "◆ " : ""}{content.title}
                      </span>
                      <span className="text-[9px] opacity-75">{rowFormatLabel(content.format)}</span>
                    </div>
                  ))}
                </div>

                <div className="text-[9px] text-[#71719c] font-mono text-right">
                  {dayContents.length > 0 ? `${dayContents.length} pieza${dayContents.length > 1 ? "s" : ""}` : ""}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
