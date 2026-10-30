/**
 * Migración de backups JSON → D1 (Fase 2). USD 0: D1 Free (5 GB storage).
 *
 * Contrato de entrada: `@office/shared/backup` (format lindev-office-backup-v1)
 * con verificación de checksums SHA-256 y esquemas por clave. Principios:
 *
 * - IMPORTACIÓN SIN SOBREESCRITURA: por defecto SOLO inserta registros nuevos.
 *   Un id existente con datos distintos es "conflicto" y se omite con informe;
 *   sobrescribir exige allowOverwrite=true (confirmación explícita del owner).
 * - FIDELIDAD BYTE A BYTE: cada registro se guarda como la subcadena EXACTA de
 *   su elemento dentro de `raw` (localStorage JSON.stringify compacto). La
 *   exportación re-ensambla `[ elem, elem … ]` y los checksums vuelven a cuadrar.
 * - TRANSACCIÓN: applyImport escribe TODO en un único db.batch (átomico en D1).
 * - DEDUPLICACIÓN: ids por PK; el historial por (owner, dedupe_key) UNIQUE.
 */

import {
  type BackupFile,
  type BackupStorageKey,
  BACKUP_FORMAT,
  BACKUP_VERSION,
  completeBackupChecksums,
  verifyBackupFile,
} from "@office/shared/backup";

import {
  OwnerStore,
  StoreError,
  nowMs,
} from "./types";
import { metaSet } from "./store";
import type {
  CampaignRecord,
  ContentItemRecord,
  DesignRecord,
  HistoryEntryRecord,
} from "./types";

// ── Slicing exacto de elementos JSON dentro de un array crudo ──────────────

/**
 * Extrae los elementos de `raw` (cadena EXACTA de localStorage, formato
 * `[ obj, obj … ]`) como subcadenas originales, sin re-serializar nada.
 * Solo admite elementos de tipo objeto (el contrato de backup lo garantiza:
 * los cuatro schemas son arrays de objetos).
 */
export function sliceArrayElements(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[")) throw new StoreError("validation", "raw de respaldo no es un array JSON");
  if (!trimmed.endsWith("]")) throw new StoreError("validation", "raw de respaldo sin cierre de array");

  const elements: string[] = [];
  let depth = 0; // 1 = dentro del array, ≥2 = dentro de un objeto
  let inString = false;
  let escaped = false;
  let start = -1;
  let nonWhitespaceSeen = false;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      depth += 1;
      if (depth === 2) start = i;
      continue;
    }
    if (ch === "}") {
      if (depth === 2 && start >= 0) {
        elements.push(trimmed.slice(start, i + 1));
        start = -1;
      }
      depth -= 1;
      continue;
    }
    if (ch === "[") {
      depth += 1; // array externo o array anidado
      continue;
    }
    if (ch === "]") {
      depth -= 1;
      continue;
    }
    if (ch === ",") continue; // separador entre elementos (profundidad 1)
    if (depth === 1 && !/\s/.test(ch)) {
      nonWhitespaceSeen = true; // elementos no-objeto: detectado, se rechaza abajo
    }
  }
  if (nonWhitespaceSeen) {
    throw new StoreError("validation", "elemento no-objeto en raw de respaldo (contrato exige objetos)");
  }
  return elements;
}

// ── Entidades por clave de storage ────────────────────────────────────────

interface KeyConfig {
  table: "campaigns" | "contents" | "designs";
  columns: (record: Record<string, unknown>) => unknown[];
  /** Columnas de proyección (sin id/owner/sort) para el INSERT — orden del SQL. */
  insertSql: string;
  updateSql: string;
  projections: string[];
}

const KEY_CONFIG: Record<Exclude<BackupStorageKey, "lindev_creative_history">, KeyConfig> = {
  lindev_marketing_campaigns: {
    table: "campaigns",
    projections: ["name, status, created_at, updated_at"],
    insertSql:
      "INSERT INTO campaigns (id, owner_id, name, status, created_at, updated_at, sort_order, source, data) " +
      "VALUES (?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM campaigns WHERE owner_id = ?), 'backup', ?)",
    updateSql:
      "UPDATE campaigns SET name = ?, status = ?, created_at = ?, updated_at = ?, data = ? WHERE owner_id = ? AND id = ?",
    columns: (r) => [r.name ?? "", r.status ?? "", r.createdAt ?? 0, r.updatedAt ?? 0],
  },
  lindev_creative_designs: {
    table: "designs",
    projections: ["campaign_id, title, format, visual_family_id, status, scheduled_date, created_at, updated_at"],
    insertSql:
      "INSERT INTO designs (id, owner_id, campaign_id, title, format, visual_family_id, status, scheduled_date, " +
      "created_at, updated_at, sort_order, source, data) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM designs WHERE owner_id = ?), 'backup', ?)",
    updateSql:
      "UPDATE designs SET campaign_id = ?, title = ?, format = ?, visual_family_id = ?, status = ?, scheduled_date = ?, " +
      "created_at = ?, updated_at = ?, data = ? WHERE owner_id = ? AND id = ?",
    columns: (r) => [
      r.campaignId ?? null,
      r.title ?? "",
      r.format ?? "",
      r.visualFamilyId ?? "",
      r.status ?? "",
      r.scheduledDate ?? null,
      r.createdAt ?? 0,
      r.updatedAt ?? 0,
    ],
  },
  lindev_marketing_contents: {
    table: "contents",
    projections: ["campaign_id, design_id, title, format, status, scheduled_date, created_at, updated_at"],
    insertSql:
      "INSERT INTO contents (id, owner_id, campaign_id, design_id, title, format, status, scheduled_date, " +
      "created_at, updated_at, sort_order, source, data) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM contents WHERE owner_id = ?), 'backup', ?)",
    updateSql:
      "UPDATE contents SET campaign_id = ?, design_id = ?, title = ?, format = ?, status = ?, scheduled_date = ?, " +
      "created_at = ?, updated_at = ?, data = ? WHERE owner_id = ? AND id = ?",
    columns: (r) => [
      r.campaignId ?? null,
      r.designId ?? null,
      r.title ?? "",
      r.format ?? "",
      r.status ?? "",
      r.scheduledDate ?? null,
      r.createdAt ?? 0,
      r.updatedAt ?? 0,
    ],
  },
};

export interface KeyImportPlan {
  key: string;
  total: number;
  /** Elemento EXACTO + registro parsed + índice original (para sort_order). */
  inserts: { id: string; data: string; record: Record<string, unknown>; index: number }[];
  identical: { id: string }[]; // mismo id y bytes idénticos → sin acción
  conflicts: { id: string }[]; // id existe con datos distintos (sin overwrite: skip)
  overwrites: { id: string; data: string; record: Record<string, unknown> }[]; // solo con allowOverwrite
}

export interface ImportPlan {
  file: BackupFile;
  keys: KeyImportPlan[];
  dryRun: boolean;
  allowOverwrite: boolean;
}

function elementId(record: Record<string, unknown>): string {
  const id = record.id;
  if (typeof id !== "string" || id.length === 0) {
    throw new StoreError("validation", "elemento de respaldo sin id válido");
  }
  return id;
}

/** Planifica la importación: nunca escribe. Reglas: nuevo → insert; igual → skip; distinto → conflicto. */
export async function planImport(
  store: OwnerStore,
  backupFile: unknown,
  options: { allowOverwrite?: boolean } = {},
): Promise<ImportPlan> {
  const verified = await verifyBackupFile(backupFile);
  if (!verified.valid || !verified.file) {
    throw new StoreError("validation", "respaldo inválido: no pasa verificación de checksum/estructura", {
      report: verified.report,
    });
  }
  const file = verified.file;
  const allowOverwrite = options.allowOverwrite === true;

  const keys: KeyImportPlan[] = [];
  for (const key of Object.keys(KEY_CONFIG) as Exclude<BackupStorageKey, "lindev_creative_history">[]) {
    const entry = file.entries[key];
    const plan: KeyImportPlan = { key, total: 0, inserts: [], identical: [], conflicts: [], overwrites: [] };
    if (entry.raw === null) {
      keys.push(plan);
      continue;
    }
    const elements = sliceArrayElements(entry.raw);
    plan.total = elements.length;

    // ids existentes del owner en la tabla objetivo.
    const existingRows = await store.db
      .prepare(`SELECT id, data FROM ${KEY_CONFIG[key].table} WHERE owner_id = ?`)
      .bind(store.ownerId)
      .all();
    const existing = new Map<string, string>();
    for (const row of existingRows.results) existing.set(String(row.id), String(row.data));

    elements.forEach((data, index) => {
      const record = JSON.parse(data) as Record<string, unknown>;
      const id = elementId(record);
      const stored = existing.get(id);
      if (stored === undefined) {
        plan.inserts.push({ id, data, record, index });
      } else if (stored === data) {
        plan.identical.push({ id });
      } else if (allowOverwrite) {
        plan.overwrites.push({ id, data, record });
      } else {
        plan.conflicts.push({ id });
      }
    });
    keys.push(plan);
  }

  // Historial: elementos con dedupe propia (format|familyId|timestamp).
  const historyPlan: KeyImportPlan = { key: "lindev_creative_history", total: 0, inserts: [], identical: [], conflicts: [], overwrites: [] };
  const historyEntry = file.entries.lindev_creative_history;
  if (historyEntry.raw !== null) {
    const elements = sliceArrayElements(historyEntry.raw);
    historyPlan.total = elements.length;
    const existingRows = await store.db
      .prepare("SELECT dedupe_key FROM creative_history WHERE owner_id = ?")
      .bind(store.ownerId)
      .all();
    const existing = new Set(existingRows.results.map((row) => String(row.dedupe_key)));
    const seenInFile = new Set<string>();
    elements.forEach((data) => {
      const record = JSON.parse(data) as HistoryEntryRecord;
      const dedupeKey = `${record.format}|${record.familyId}|${record.timestamp}`;
      if (existing.has(dedupeKey) || seenInFile.has(dedupeKey)) {
        // Duplicado contra D1 o entre elementos del propio archivo: nunca se
        // inserta dos veces (evita violar UNIQUE dentro del batch).
        historyPlan.identical.push({ id: dedupeKey });
      } else {
        historyPlan.inserts.push({ id: dedupeKey, data, record: record as unknown as Record<string, unknown>, index: -1 });
      }
      seenInFile.add(dedupeKey);
    });
  }
  keys.push(historyPlan);

  return { file, keys, dryRun: false, allowOverwrite };
}

export interface ImportSummary {
  ok: true;
  mode: "dry-run" | "apply";
  allowOverwrite: boolean;
  imported: number;
  identical: number;
  conflicts: number; // ignorados (require allowOverwrite)
  overwritten: number;
  perKey: { key: string; inserted: number; identical: number; conflicts: number; overwritten: number; total: number }[];
  appliedAt: string;
}

/**
 * Aplica el plan en UNA transacción (db.batch es atómica en D1; el stub local
 * también hace BEGIN/COMMIT/ROLLBACK). Dry-run no escribe nada.
 */
export async function applyImport(store: OwnerStore, plan: ImportPlan, mode: "dry-run" | "apply"): Promise<ImportSummary> {
  const summary: ImportSummary = {
    ok: true,
    mode,
    allowOverwrite: plan.allowOverwrite,
    imported: 0,
    identical: 0,
    conflicts: 0,
    overwritten: 0,
    perKey: [],
    appliedAt: new Date(nowMs(store)).toISOString(),
  };

  const statements: D1PreparedStatement[] = [];
  const bindable = store.db;

  for (const keyPlan of plan.keys) {
    const perKey = {
      key: keyPlan.key,
      inserted: 0,
      identical: keyPlan.identical.length,
      conflicts: keyPlan.conflicts.length,
      overwritten: 0,
      total: keyPlan.total,
    };
    const isHistory = keyPlan.key === "lindev_creative_history";
    const config = isHistory ? undefined : KEY_CONFIG[keyPlan.key as keyof typeof KEY_CONFIG];

    for (const item of keyPlan.inserts) {
      if (mode === "dry-run") {
        perKey.inserted += 1; // conteo proyectado
        continue;
      }
      if (isHistory) {
        const record = JSON.parse(item.data) as HistoryEntryRecord;
        statements.push(
          bindable
            .prepare("INSERT INTO creative_history (owner_id, format, family_id, timestamp, dedupe_key, source, data) VALUES (?, ?, ?, ?, ?, 'backup', ?)")
            .bind(store.ownerId, record.format ?? "", record.familyId ?? "", record.timestamp ?? 0, item.id, item.data),
        );
      } else if (config) {
        const projections = config.columns(item.record);
        statements.push(
          bindable
            .prepare(config.insertSql)
            .bind(item.id, store.ownerId, ...projections, store.ownerId, item.data),
        );
      }
      perKey.inserted += 1;
    }

    for (const item of keyPlan.overwrites) {
      if (mode === "dry-run") {
        perKey.overwritten += 1;
        continue;
      }
      if (config) {
        statements.push(
          bindable
            .prepare(config.updateSql)
            .bind(...config.columns(item.record), item.data, store.ownerId, item.id),
        );
      }
      perKey.overwritten += 1;
    }

    summary.imported += perKey.inserted;
    summary.identical += perKey.identical;
    summary.conflicts += perKey.conflicts;
    summary.overwritten += perKey.overwritten;
    summary.perKey.push(perKey);
  }

  if (mode === "apply") {
    if (statements.length > 0) await store.db.batch(statements);
    await metaSet(store, "last_import", JSON.stringify({
      appliedAt: summary.appliedAt,
      imported: summary.imported,
      identical: summary.identical,
      conflicts: summary.conflicts,
      overwritten: summary.overwritten,
    }));
  }
  return summary;
}

// ── Exportación y comparación ─────────────────────────────────────────────

/**
 * Re-ensambla `raw` a partir de las subcadenas EXACTAS guardadas (orden
 * original preservado con sort_order). Sin cambios ⇒ checksum idéntico.
 */
function reassembleRaw(storedData: string[]): string {
  return `[${storedData.join(",")}]`;
}

export async function exportKeyRaw(store: OwnerStore, table: "campaigns" | "contents" | "designs"): Promise<string> {
  const rows = await store.db
    .prepare(`SELECT data FROM ${table} WHERE owner_id = ? ORDER BY sort_order ASC`)
    .bind(store.ownerId)
    .all();
  if (rows.results.length === 0) return ""; // clave ausente en el origen
  return reassembleRaw(rows.results.map((row) => String(row.data)));
}

export async function exportHistoryRaw(store: OwnerStore): Promise<string> {
  // seq AUTOINCREMENT preserva el orden original del array (import batch orden).
  const rows = await store.db
    .prepare("SELECT data FROM creative_history WHERE owner_id = ? ORDER BY seq ASC")
    .bind(store.ownerId)
    .all();
  if (rows.results.length === 0) return "";
  return reassembleRaw(rows.results.map((row) => String(row.data)));
}

/** Genera un archivo de respaldo completo válido (format v1, con checksums). */
export async function exportBackup(store: OwnerStore, deviceLabel = "cloudflare-d1"): Promise<BackupFile> {
  const raws: Record<BackupStorageKey, string> = {
    lindev_marketing_campaigns: await exportKeyRaw(store, "campaigns"),
    lindev_marketing_contents: await exportKeyRaw(store, "contents"),
    lindev_creative_designs: await exportKeyRaw(store, "designs"),
    lindev_creative_history: await exportHistoryRaw(store),
  };
  const rawEntries: Record<string, { raw: string | null; checksum: string }> = {};
  for (const [key, raw] of Object.entries(raws) as [BackupStorageKey, string][]) {
    rawEntries[key] = { raw: raw === "" ? null : raw, checksum: "" };
  }
  const completed = await completeBackupChecksums(rawEntries);
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: new Date(nowMs(store)).toISOString(),
    deviceLabel,
    entries: completed as unknown as BackupFile["entries"],
  };
}

export interface CompareKeyResult {
  key: string;
  backup: number;
  stored: number;
  identical: number;
  conflicts: { id: string }[]; // id en ambos pero bytes distintos
  missingInDb: string[]; // en respaldo, no en D1
  extraInDb: string[]; // en D1, no en respaldo
}

/** Compara un respaldo contra D1 SIN escribir: salida idéntica a restaure. */
export async function compareBackup(store: OwnerStore, backupFile: unknown): Promise<{ valid: boolean; keys: CompareKeyResult[] }> {
  const verified = await verifyBackupFile(backupFile);
  if (!verified.valid || !verified.file) {
    throw new StoreError("validation", "respaldo inválido", { report: verified.report });
  }
  const file = verified.file;
  const keys: CompareKeyResult[] = [];

  for (const key of Object.keys(KEY_CONFIG) as Exclude<BackupStorageKey, "lindev_creative_history">[]) {
    const config = KEY_CONFIG[key];
    const storedRows = await store.db
      .prepare(`SELECT id, data FROM ${config.table} WHERE owner_id = ?`)
      .bind(store.ownerId)
      .all();
    const stored = new Map<string, string>();
    for (const row of storedRows.results) stored.set(String(row.id), String(row.data));

    const result: CompareKeyResult = { key, backup: 0, stored: stored.size, identical: 0, conflicts: [], missingInDb: [], extraInDb: [] };
    const entry = file.entries[key];
    if (entry.raw !== null) {
      for (const element of sliceArrayElements(entry.raw)) {
        result.backup += 1;
        const record = JSON.parse(element) as Record<string, unknown>;
        const id = elementId(record);
        const storedData = stored.get(id);
        if (storedData === undefined) result.missingInDb.push(id);
        else if (storedData === element) result.identical += 1;
        else result.conflicts.push({ id });
      }
    }
    const seen = new Set([...(entry.raw !== null ? sliceArrayElements(entry.raw) : []).map((element) => {
      const record = JSON.parse(element) as Record<string, unknown>;
      return elementId(record);
    })]);
    for (const id of stored.keys()) {
      if (!seen.has(id)) result.extraInDb.push(id);
    }
    keys.push(result);
  }

  // Historial
  const storedHistory = await store.db
    .prepare("SELECT dedupe_key AS k FROM creative_history WHERE owner_id = ?")
    .bind(store.ownerId)
    .all();
  const storedKeys = new Set(storedHistory.results.map((row) => String(row.k)));
  const historyResult: CompareKeyResult = { key: "lindev_creative_history", backup: 0, stored: storedKeys.size, identical: 0, conflicts: [], missingInDb: [], extraInDb: [] };
  const historyEntry = file.entries.lindev_creative_history;
  if (historyEntry.raw !== null) {
    for (const element of sliceArrayElements(historyEntry.raw)) {
      historyResult.backup += 1;
      const record = JSON.parse(element) as HistoryEntryRecord;
      const dedupeKey = `${record.format}|${record.familyId}|${record.timestamp}`;
      if (storedKeys.has(dedupeKey)) historyResult.identical += 1;
      else historyResult.missingInDb.push(dedupeKey);
    }
  }
  keys.push(historyResult);
  return { valid: true, keys };
}

// ── Restauración (borrado total owner-scoped, con confirmación dura) ──────

/** Borra TODOS los datos del owner; exige `confirm === "CONFIRMAR"`. */
export async function wipeOwnerData(store: OwnerStore, confirm: string | undefined): Promise<void> {
  if (confirm !== "CONFIRMAR") {
    throw new StoreError("has-dependents", "borrado total exige confirmation='CONFIRMAR'", {});
  }
  await store.db.batch([
    store.db.prepare("DELETE FROM contents WHERE owner_id = ?").bind(store.ownerId),
    store.db.prepare("DELETE FROM designs WHERE owner_id = ?").bind(store.ownerId),
    store.db.prepare("DELETE FROM campaigns WHERE owner_id = ?").bind(store.ownerId),
    store.db.prepare("DELETE FROM creative_history WHERE owner_id = ?").bind(store.ownerId),
  ]);
  await metaSet(store, "wipe_at", new Date(nowMs(store)).toISOString());
}

// Utilizados arriba por imports de tipos (conservación de contratos).
export type { CampaignRecord, ContentItemRecord, DesignRecord, HistoryEntryRecord };
