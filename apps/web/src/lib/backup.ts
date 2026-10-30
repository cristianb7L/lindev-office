"use client";

import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  type BackupEntry,
  type BackupFile,
  type BackupStorageKey,
  BACKUP_STORAGE_KEYS,
  backupFileSchema,
  computeSha256Hex,
  verifyBackupFile,
  type BackupVerificationReport,
} from "@office/shared/backup";

/**
 * Exportación, verificación y protección de todo el backup de LinDev Office.
 *
 * Reglas de conservación (no destructiva):
 * - El backup guarda la cadena EXACTA de cada clave de localStorage; nada se
 *   normaliza ni se completa.
 * - Importar solo escribe si el archivo pasa verificación (checksum + estructura).
 * - Si una clave tiene datos locales distintos a los del backup, se pide
 *   confirmación explícita (`overwrite`) antes de sobrescribir.
 */

export type { BackupFile, BackupStorageKey, BackupVerificationReport };

const CURRENT_DEVICE_LABEL = typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 80) : "unknown";

// ── Lectura del estado actual ─────────────────────────────────────────────

function readRaw(key: BackupStorageKey): string | null {
  if (typeof window === "undefined" ||typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(key);
  } catch (err) {
    console.error("[Backup] No se pudo leer la clave", key, err);
    return null;
  }
}

export function currentStorageCounts(): Record<BackupStorageKey, number> {
  const counts = {} as Record<BackupStorageKey, number>;
  for (const key of BACKUP_STORAGE_KEYS) {
    const raw = readRaw(key);
    if (raw === null) {
      counts[key] = 0;
      continue;
    }
    try {
      const parsed = JSON.parse(raw);
      counts[key] = Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      counts[key] = 0;
    }
  }
  return counts;
}

export async function currentRawChecksums(): Promise<Record<BackupStorageKey, string | null>> {
  const result = {} as Record<BackupStorageKey, string | null>;
  for (const key of BACKUP_STORAGE_KEYS) {
    const raw = readRaw(key);
    result[key] = raw === null ? null : await computeSha256Hex(raw);
  }
  return result;
}

// ── Exportación ───────────────────────────────────────────────────────────

export async function buildBackupFile(deviceLabel?: string): Promise<BackupFile> {
  const entries = {} as Record<BackupStorageKey, BackupEntry>;
  for (const key of BACKUP_STORAGE_KEYS) {
    const raw = readRaw(key);
    entries[key] = {
      raw,
      checksum: raw === null ? "" : await computeSha256Hex(raw),
    };
  }
  const createdAt = new Date().toISOString();
  return backupFileSchema.parse({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt,
    deviceLabel: deviceLabel ?? CURRENT_DEVICE_LABEL,
    entries,
  });
}

export function backupFilename(file: BackupFile): string {
  const stamped = file.createdAt.replace(/[:.]/g, "-").slice(0, 19);
  return `lindev-office-backup-${stamped}.json`;
}

/** Descarga el backup como archivo JSON (solo en el navegador). */
export function downloadBackupFile(file: BackupFile): string {
  const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = backupFilename(file);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
  return backupFilename(file);
}

// ── Verificación ──────────────────────────────────────────────────────────

export async function verifyBackup(file: unknown): Promise<{
  valid: boolean;
  file?: BackupFile;
  report: BackupVerificationReport;
}> {
  const { valid, file: parsed, report } = await verifyBackupFile(file);
  return { valid, file: parsed, report };
}

export type BackupVerificationResult = Awaited<ReturnType<typeof verifyBackup>>;

// ── Importación (restaurar) protegida ─────────────────────────────────────

export interface BackupConflict {
  key: BackupStorageKey;
  localDescription: string;
  backupDescription: string;
}

export interface ImportReport {
  written: BackupStorageKey[];
  skipped: { key: BackupStorageKey; reason: string }[];
  conflicts: BackupConflict[];
}

function describeRaw(raw: string | null): string {
  if (raw === null) return "ausente";
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? `${parsed.length} elementos` : "archivo corrupto (no JSON de arreglo)";
  } catch {
    return "archivo corrupto (no JSON de arreglo)";
  }
}

/**
 * Compara el backup con el estado local actual. Un conflicto ocurre cuando
 * la clave local existe, carácter a carácter, con checksum distinto al del
 * backup (posible divergencia entre dispositivos).
 */
export async function computeImportConflicts(file: BackupFile): Promise<BackupConflict[]> {
  const local = await currentRawChecksums();
  const conflicts: BackupConflict[] = [];
  for (const key of BACKUP_STORAGE_KEYS) {
    const entry: BackupEntry | undefined = (file.entries as Record<string, BackupEntry>)[key];
    const backupRaw = entry?.raw ?? null;
    const backupChecksum = backupRaw === null ? null : entry!.checksum;
    const localChecksum = local[key];
    const presentLocally = readRaw(key) !== null;
    if (presentLocally && localChecksum !== backupChecksum && backupChecksum !== null) {
      conflicts.push({
        key,
        localDescription: describeRaw(readRaw(key)),
        backupDescription: describeRaw(backupRaw),
      });
    }
  }
  return conflicts;
}

/**
 * Restaura el backup en localStorage SIN normalizar nada, escribiendo las
 * cadenas crudas tal cual. Requiere verificación previa exitosa. Nunca borra
 * claves: si el backup no contiene una clave (raw null) pero existe localmente,
 * se conserva el estado local y se reporta como skip.
 */
export async function importVerifiedBackup(
  file: unknown,
  options: { overwrite?: boolean } = {}
): Promise<ImportReport> {
  const verification = await verifyBackup(file);
  if (!verification.valid || !verification.file) {
    throw new Error("[Backup] importación rechazada: el backup no pasó la verificación de integridad");
  }
  const verified = verification.file;
  const overwrite = options.overwrite === true;
  const report: ImportReport = { written: [], skipped: [], conflicts: await computeImportConflicts(verified) };

  if (report.conflicts.length > 0 && !overwrite) {
    // Política de conservación: ante CUALQUIER conflicto sin confirmar, la
    // restauración es atómica: nada se escribe, ni siquiera las claves
    // idénticas. El estado local queda intacto hasta decisión explícita.
    for (const conflict of report.conflicts) {
      report.skipped.push({
        key: conflict.key,
        reason: "restauración completa bloqueada: existen conflictos entre dispositivos sin confirmar",
      });
    }
    return report;
  }

  for (const key of BACKUP_STORAGE_KEYS) {
    const entry: BackupEntry = (verified.entries as Record<string, BackupEntry>)[key];
    if (entry.raw === null) {
      if (readRaw(key) !== null) {
        report.skipped.push({
          key,
          reason: "el backup no incluye esta clave; se conserva el estado local",
        });
      }
      continue;
    }
    try {
      localStorage.setItem(key, entry.raw);
      report.written.push(key);
    } catch (err) {
      report.skipped.push({ key, reason: `error de escritura: ${String(err)}` });
    }
  }
  return report;
}

export interface BackupKeySummary {
  key: BackupStorageKey;
  localItems: number;
  backupItems: number;
}
