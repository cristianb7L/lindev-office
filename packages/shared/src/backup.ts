/**
 * Contrato de respaldo de datos de LinDev Office.
 *
 * Este módulo es la fuente única de verdad para el backup y la futura
 * migración localStorage → D1 → Worker. Debe mantenerse puro (sin DOM ni
 * APIs del navegador): corre igual en el navegador, en Node (tests) y en
 * el Worker de Cloudflare.
 *
 * Principios:
 * - El backup captura las cadenas EXACTAS de localStorage (sin normalizar
 *   nada), garantizada por checksum SHA-256 por clave.
 * - La validación estructural no altera datos: solo decide si el backup
 *   es apto para migrar. Ningún dato se destruye ni se completa en silencio.
 */

import { z } from "zod";

export const BACKUP_FORMAT = "lindev-office-backup-v1";
export const BACKUP_VERSION = 1;

/** Claves de localStorage que componen el respaldo completo de datos de negocio. */
export const BACKUP_STORAGE_KEYS = [
  "lindev_marketing_campaigns",
  "lindev_marketing_contents",
  "lindev_creative_designs",
  "lindev_creative_history",
] as const;

export type BackupStorageKey = (typeof BACKUP_STORAGE_KEYS)[number];

// ── Schemas de dominio (tolerantes: passthrough conserva campos futuros) ──

export const campaignStatusSchema = z.enum(["Planificada", "Activa", "Completada", "Pausada"]);
export const contentStatusSchema = z.enum(["Borrador", "Revisión", "Aprobado"]);
export const contentItemFormatSchema = z.enum(["carrusel", "post", "reel", "historia"]);
export const contentFormatSchema = z.enum(["post", "carousel", "reel", "story"]);

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "debe ser fecha YYYY-MM-DD");
/** Epoch en milisegundos. Los timestamps siguen el contrato de marketing-storage.ts. */
const epochMs = z.number().int().nonnegative();

export const carouselSlideSchema = z
  .object({
    slideNumber: z.number().int().min(1).max(5),
    eyebrow: z.string(),
    title: z.string(),
    bodyText: z.string(),
    visualHighlight: z.string(),
    callToAction: z.string().optional(),
  })
  .passthrough();

export const campaignSchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    objective: z.string(),
    targetAudience: z.string(),
    startDate: z.string(),
    endDate: z.string(),
    status: campaignStatusSchema,
    createdAt: epochMs,
    updatedAt: epochMs,
  })
  .passthrough();

export const contentItemSchema = z
  .object({
    id: z.string().min(1),
    campaignId: z.string().optional(),
    designId: z.string().optional(),
    title: z.string(),
    format: contentItemFormatSchema,
    status: contentStatusSchema,
    scheduledDate: isoDate,
    caption: z.string(),
    /** Estructura panorámica fija; para reel/historia puede estar ausente. */
    slides: z.array(carouselSlideSchema).max(5).optional(),
    createdAt: epochMs,
    updatedAt: epochMs,
  })
  .passthrough();

export const artDirectionSchema = z
  .object({
    visualFamilyId: z.string().min(1),
    composition: z.object({
      layout: z.string(),
      density: z.string(),
      heroElement: z.string(),
    }).passthrough(),
    colorStrategy: z.object({
      accent: z.string(),
      secondary: z.string(),
      glowIntensity: z.number(),
    }).passthrough(),
    typographyHierarchy: z.object({
      titleFont: z.string(),
      titleSizePx: z.number(),
      letterSpacingEm: z.number(),
      weight: z.number(),
    }).passthrough(),
    visualAssets: z.object({
      showLinDevStar: z.boolean(),
      showHandleBadge: z.boolean(),
      connectingLines: z.boolean(),
      gridLines: z.boolean(),
      techMockupType: z.enum(["chat", "terminal", "dashboard", "flowchart"]).optional(),
    }).passthrough(),
  })
  .passthrough();

export const structuredContentSchema = z
  .object({
    eyebrow: z.string(),
    title: z.string(),
    subtitle: z.string().optional(),
    bodyText: z.string(),
    badge: z.string().optional(),
    ctaText: z.string().optional(),
    dataPoints: z
      .array(z.object({ label: z.string(), value: z.string(), unit: z.string().optional() }).passthrough())
      .optional(),
    codeSnippet: z.string().optional(),
    chatMessages: z
      .array(z.object({ sender: z.enum(["user", "lindev"]), text: z.string() }).passthrough())
      .optional(),
    slides: z
      .array(
        z
          .object({
            slideNumber: z.number().int(),
            eyebrow: z.string(),
            title: z.string(),
            bodyText: z.string(),
            visualHighlight: z.string(),
          })
          .passthrough()
      )
      .optional(),
  })
  .passthrough();

export const designRecordSchema = z
  .object({
    id: z.string().min(1),
    title: z.string(),
    format: contentFormatSchema,
    visualFamilyId: z.string().min(1),
    artDirection: artDirectionSchema,
    content: structuredContentSchema,
    status: contentStatusSchema,
    createdAt: epochMs,
    updatedAt: epochMs,
    campaignId: z.string().optional(),
    scheduledDate: isoDate.optional(),
  })
  .passthrough()
  .superRefine((value, ctx) => {
    if (value.artDirection.visualFamilyId !== value.visualFamilyId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["artDirection", "visualFamilyId"],
        message: "artDirection.visualFamilyId no coincide con visualFamilyId del registro",
      });
    }
  });

export const historyEntrySchema = z
  .object({
    format: contentFormatSchema,
    familyId: z.string().min(1),
    timestamp: epochMs,
  })
  .passthrough();

// ── Schemas del archivo de respaldo ──────────────────────────────────────

/** Un checksum vacío representa una clave ausente en el dispositivo origen. */
export const backupEntrySchema = z
  .object({
    /** Cadena EXACTA de localStorage (o null si la clave no existía). */
    raw: z.string().nullable(),
    /** Hex SHA-256 de `raw`, o "" cuando raw es null. */
    checksum: z.string(),
  })
  .passthrough();

export type BackupEntry = z.infer<typeof backupEntrySchema>;

/** Las cuatro claves son obligatorias en el archivo: una clave ausente se representa con `raw: null`. */
export const backupEntriesSchema = z
  .object({
    lindev_marketing_campaigns: backupEntrySchema,
    lindev_marketing_contents: backupEntrySchema,
    lindev_creative_designs: backupEntrySchema,
    lindev_creative_history: backupEntrySchema,
  })
  .passthrough();

export const backupFileSchema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    version: z.literal(BACKUP_VERSION),
    /** ISO 8601 del momento de exportación. */
    createdAt: z.string().min(1),
    /** Etiqueta opcional del dispositivo de origen (ej. "mac-cristian"). */
    deviceLabel: z.string().optional(),
    entries: backupEntriesSchema,
  })
  .passthrough();

export type BackupFile = z.infer<typeof backupFileSchema>;

// ──Checksum ───────────────────────────────────────────────────────────────

/** SHA-256 en hex. Web Crypto: disponible en navegador, Node ≥18 y Workers. */
export async function computeSha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Eso llena todos los checksums de un objeto de entradas ya construido. */
export async function completeBackupChecksums(
  entries: Record<string, BackupEntry>
): Promise<Record<string, BackupEntry>> {
  const completed: Record<string, BackupEntry> = {};
  for (const [key, entry] of Object.entries(entries)) {
    completed[key] = {
      ...entry,
      checksum: entry.raw === null ? "" : await computeSha256Hex(entry.raw),
    };
  }
  return completed;
}

// ── Validación y verificación ─────────────────────────────────────────────

export interface BackupIssue {
  key: BackupStorageKey | "file";
  /** Índice del elemento dentro del arreglo de la clave, cuando aplica. */
  index?: number;
  /** id del elemento cuando es legible. */
  id?: string;
  message: string;
}

export interface BackupKeyReport {
  key: BackupStorageKey;
  present: boolean;
  itemCount: number;
  valid: boolean;
  issues: BackupIssue[];
}

export interface BackupVerificationReport {
  valid: boolean;
  totalItems: number;
  keys: BackupKeyReport[];
  /** Claves adicionales dentro del archivo (informativo, no invalida). */
  extras: string[];
}

interface KeySchemaMap {
  schema: z.ZodTypeAny;
  singular: string;
}

const KEY_SCHEMAS: Record<BackupStorageKey, KeySchemaMap> = {
  lindev_marketing_campaigns: { schema: z.array(campaignSchema), singular: "Campaign" },
  lindev_marketing_contents: { schema: z.array(contentItemSchema), singular: "ContentItem" },
  lindev_creative_designs: { schema: z.array(designRecordSchema), singular: "CreativeDesignRecord" },
  lindev_creative_history: { schema: z.array(historyEntrySchema), singular: "HistoryEntry" },
};

/** Genera el esquema por clave para uso externo (Worker de migración). */
export function schemaForBackupKey(key: BackupStorageKey): z.ZodTypeAny {
  return KEY_SCHEMAS[key].schema;
}

/**
 * Verifica integridad (checksums) y estructura del archivo de respaldo.
 * Nunca muta datos: `raw === null` cuenta como clave ausente y es válido.
 */
export async function verifyBackupFile(file: unknown): Promise<{
  valid: boolean;
  report: BackupVerificationReport;
  file?: BackupFile;
}> {
  const reported: BackupKeyReport[] = [];
  const extras: string[] = [];

  const parsed = backupFileSchema.safeParse(file);
  if (!parsed.success) {
    return {
      valid: false,
      file: undefined,
      report: {
        valid: false,
        totalItems: 0,
        keys: reported,
        extras,
      },
    };
  }

  const backup = parsed.data;
  for (const key of BACKUP_STORAGE_KEYS) {
    const entry: BackupEntry | undefined = (backup.entries as Record<string, BackupEntry>)[key];
    const issues: BackupIssue[] = [];
    const expected = backup.entries as Record<string, BackupEntry>;
    if (!Object.prototype.hasOwnProperty.call(expected, key)) {
      issues.push({ key, message: `clave ${key} ausente en el archivo de respaldo` });
      reported.push({ key, present: false, itemCount: 0, valid: false, issues });
      continue;
    }

    if (entry.raw === null) {
      issues.push({ key, message: `clave ${key} no existía en el dispositivo de origen` });
      reported.push({ key, present: false, itemCount: 0, valid: true, issues });
      continue;
    }

    const actualChecksum = await computeSha256Hex(entry.raw);
    if (entry.checksum !== actualChecksum) {
      issues.push({
        key,
        message: `checksum inválido: esperado ${entry.checksum.slice(0, 8)}…, real ${actualChecksum.slice(0, 8)}…`,
      });
      reported.push({ key, present: true, itemCount: 0, valid: false, issues });
      continue;
    }

    let items: unknown;
    try {
      items = JSON.parse(entry.raw);
    } catch {
      issues.push({ key, message: "raw no es JSON válido" });
      reported.push({ key, present: true, itemCount: 0, valid: false, issues });
      continue;
    }

    const validated = KEY_SCHEMAS[key].schema.safeParse(items);
    if (!validated.success) {
      for (const issue of validated.error.issues) {
        const index = typeof issue.path[0] === "number" ? issue.path[0] : undefined;
        const item = Array.isArray(items) && typeof index === "number" ? items[index] : undefined;
        const id =
          item && typeof item === "object" && item !== null && "id" in item && typeof item.id === "string"
            ? item.id
            : undefined;
        issues.push({
          key,
          index,
          id,
          message: `${KEY_SCHEMAS[key].singular} inválido: ${issue.message} (${issue.path.join(".")})`,
        });
      }
      const count = Array.isArray(items) ? items.length : 0;
      reported.push({ key, present: true, itemCount: count, valid: false, issues });
      continue;
    }

    const count = Array.isArray(validated.data) ? validated.data.length : 0;
    reported.push({ key, present: true, itemCount: count, valid: true, issues });
  }

  for (const extraKey of Object.keys(backup.entries as Record<string, unknown>)) {
    if (!(BACKUP_STORAGE_KEYS as readonly string[]).includes(extraKey)) extras.push(extraKey);
  }

  const totalItems = reported.reduce((sum, keyReport) => sum + keyReport.itemCount, 0);
  const valid = reported.every((keyReport) => keyReport.valid);
  return { valid, file: backup, report: { valid, totalItems, keys: reported, extras } };
}
