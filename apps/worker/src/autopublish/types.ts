export type Platform = "instagram" | "facebook";
export type ContentType = "post" | "carousel" | "reel" | "historia";
export interface AutoPublishEnv {
  DB?: D1Database;
  OWNER_GITHUB_ID?: string;
  META_APP_ID?: string;
  META_APP_SECRET?: string;
  /** Unified Login (Facebook Login for Business) config_id; optional legacy-compat. */
  META_LOGIN_CONFIG_ID?: string;
  META_ENCRYPTION_SECRET?: string;
  /** Explicit opt-in; absent/false means NO publishing, including manual calls. */
  AUTOPUBLISH_ENABLED?: string;
  /** Existing public Worker origin, never inferred from an incoming Host. */
  AUTOPUBLISH_PUBLIC_ORIGIN?: string;
  /** Secreto compartido del pipeline de render autónomo (secrets de GitHub Action). */
  AUTOPUBLISH_INGEST_SECRET?: string;
}
export const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
export type WeeklySchedule = Record<typeof DAYS[number], ContentType[]>;
export const DEFAULT_SCHEDULE: WeeklySchedule = {
  monday: ["carousel", "historia"], tuesday: ["post"], wednesday: ["carousel", "post"],
  thursday: ["post"], friday: ["carousel", "historia"], saturday: ["post"], sunday: ["post"],
};
/** Bogotá has a fixed UTC-5 offset, including year/day boundaries. */
export function bogotaNoon(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("fecha debe ser YYYY-MM-DD");
  const value = new Date(`${date}T17:00:00.000Z`);
  if (!Number.isFinite(value.getTime()) || value.toISOString().slice(0, 10) !== date) throw new Error("fecha inválida");
  return value.toISOString();
}
export function bogotaDate(time: number): string {
  return new Date(time - 5 * 3600_000).toISOString().slice(0, 10);
}
export function supportedFormat(platform: Platform, format: ContentType): boolean {
  return format === "post" || format === "carousel" || (platform === "instagram" && format === "historia");
}
