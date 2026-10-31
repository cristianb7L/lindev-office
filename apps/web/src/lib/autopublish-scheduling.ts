/**
 * Evalúa en el formulario (antes de enviar) las mismas reglas que valida el
 * Worker en POST /api/v1/autopublish/jobs (apps/worker/src/autopublish):
 * - formato YYYY-MM-DD real
 * - mediodía fijo de Bogotá (UTC-5, sin DST) — idéntico a la fecha de Marketing Studio
 * - fecha futura dentro de los 90 días
 * - calendario semanal del propietario (D1)
 * No se desactiva ninguna validación del servidor: aquí solo se anticipan.
 */


import type { WeeklySchedule } from "@/lib/autopublish-storage";
const WORKER_DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const DAY_LABELS: Record<string, string> = {
  sunday: "domingo", monday: "lunes", tuesday: "martes", wednesday: "miércoles",
  thursday: "jueves", friday: "viernes", saturday: "sábado",
};
const FORMAT_LABELS: Record<string, string> = { post: "Post", carousel: "Carrusel", historia: "Historia", reel: "Reel" };

export const SCHEDULE_MAX_DAYS = 90;

/** Mediodía UTC de la fecha dada (12:00 p. m. Bogotá, UTC-5 fijo). Idéntico a bogotaNoon del Worker. */
export function bogotaNoonUtc(date: string): Date {
  const value = new Date(`${date}T17:00:00.000Z`);
  return value;
}

function weekdayKeyOf(date: string): string {
  // El Worker usa getUTCDay del instante 17:00Z; coincide con el día de la fecha (12:00 local, sin cruce).
  return WORKER_DAYS[bogotaNoonUtc(date).getUTCDay()];
}

export function bogotaToday(nowMs: number = Date.now()): string {
  return new Date(nowMs - 5 * 3600_000).toISOString().slice(0, 10);
}

export function formatSpanishDate(date: string): string {
  const value = bogotaNoonUtc(date);
  const label = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(value);
  return `${DAY_LABELS[weekdayKeyOf(date)]}, ${label}`;
}

export function formatLabel(format: string): string {
  return FORMAT_LABELS[format] ?? format;
}

export interface ScheduleAssessment {
  /** La fecha es un YYYY-MM-DD válido. */
  valid: boolean;
  /** Posterior a ahora (Bogotá) — rule del servidor. */
  future: boolean;
  /** No más de 90 días. */
  within90: boolean;
  /** La fecha es posterior, dentro de la ventana y en fecha válida. */
  submittable: boolean;
  /** Pasa el calendario semanal para el formato elegido (null si no hay calendario cargado). */
  allowsFormat: boolean | null;
  /** Día de la semana del calendario semanal del D1. */
  weekday: string;
  /** Mediodía Bogotá efectivo del job (ISO). */
  scheduledAt: string;
  /** Conflicto / explicaciones. Alguna coincidida con contenido D1 @ muestra la resincronización. */
  conflicts: string[];
}

export function assessScheduledDate(date: string, contentType: string, schedule: WeeklySchedule | null, nowMs: number = Date.now()): ScheduleAssessment {
  const conflicts: string[] = [];
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(bogotaNoonUtc(date).getTime()) && bogotaNoonUtc(date).toISOString().slice(0, 10) === date;
  const scheduledAt = valid ? bogotaNoonUtc(date).toISOString() : "";
  const weekday = valid ? weekdayKeyOf(date) : "";
  const future = valid && bogotaNoonUtc(date).getTime() > nowMs;
  const within90 = valid && bogotaNoonUtc(date).getTime() <= nowMs + SCHEDULE_MAX_DAYS * 86400_000;
  const allowsFormat = schedule && weekday ? (((schedule as unknown) as Record<string,string[]>)[weekday] ?? []).includes(contentType) : null;
  const submittable = valid && future && within90;

  if (!valid) conflicts.push("Formato de fecha inválido: usa YYYY-MM-DD (por ejemplo 2026-12-01).");
  if (valid && !future) conflicts.push(`La fecha es pasada o de hoy: el mediodía Bogotá de ${date} (${scheduledAt}) ya pasó. Programa una fecha futura, como máximo dentro de los próximos 90 días.`);
  if (valid && future && !within90) conflicts.push(`La fecha supera la ventana de 90 días (límite ${bogotaToday(nowMs + SCHEDULE_MAX_DAYS * 86400_000)}).`);
  if (allowsFormat === false) conflicts.push(`El calendario semanal no permite ${formatLabel(contentType)} el ${DAY_LABELS[weekday]}; permite ${((((schedule as unknown) as Record<string,string[]>)[weekday]) ?? []).map(formatLabel).join(", ") || "ningún formato"}. Ajusta el calendario en AutoPublish o elige otro día.`);
  return { valid, future, within90, submittable, allowsFormat, weekday, scheduledAt, conflicts };
}

/** Explicación de conflictos en el enlace con el contenido aprobado en D1. */
export function linkConflicts(date: string, content: { scheduledDate: string } | undefined, assess: ScheduleAssessment): string[] {
  if (!assess.valid) return ["Corrige la fecha antes de continuar."];
  if (!content || content.scheduledDate === date) return [];
  if (!content.scheduledDate) return [`El contenido aprobado en D1 no tiene fecha; al enviar se fijará ${date}.`];
  return [
    `El contenido aprobado en D1 está programado para ${content.scheduledDate}; al enviar se reprogramará a ${date}, manteniendo el mismo contenido, el mismo diseño y su estado de aprobado.`,
  ];
}
