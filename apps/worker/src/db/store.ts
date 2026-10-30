/**
 * Repositorio D1 owner-scoped (Fase 2): campañas, contenidos, diseños e
 * historial creativo.
 *
 * Reglas inviolables:
 * 1. TODA consulta filtra por `owner_id`. Nunca existe camino corto sin owner.
 * 2. `data` es el JSON completo del registro; las demás columnas son
 *    proyecciones (índices/consultas) derivadas del propio registro.
 * 3. Duplicados prohibidos por PK (owner_id, id) y UNIQUE en el historial.
 * 4. Borrados que dejarían huérfanos exigen confirmación explícita.
 * 5. Los errores son `StoreError` con `kind` — el HTTP handler no expone SQL.
 */

import {
  campaignSchema,
  contentItemSchema,
  designRecordSchema,
  historyEntrySchema,
  computeSha256Hex,
} from "@office/shared/backup";

import {
  OwnerStore,
  StoreError,
  nowMs,
} from "./types";
import type {
  CampaignRecord,
  ContentItemRecord,
  DesignRecord,
  HistoryEntryRecord,
} from "./types";

// ── Utilidades de filas y validación ───────────────────────────────────────

interface RawRow {
  data: string;
  source: string;
}

/** Estructura mínima de un SafeParse error de zod, sin depender de zod aquí. */
interface ParsedErr {
  success: false;
  error: { issues: { path: Array<string | number | symbol>; message: string }[] };
}
type SafeSchema = { safeParse: (value: unknown) => { success: true; data: unknown } | ParsedErr };

function formatIssues(error: ParsedErr): string[] {
  return error.error.issues.map((issue) => `${issue.path.map(String).join(".")}: ${issue.message}`);
}

/** Valida con el contrato compartido (@office/shared/backup) o lanza 400. */
function parseOrThrow(schema: SafeSchema, record: unknown, entity: string): unknown {
  const parsed = schema.safeParse(record);
  if (!parsed.success) {
    throw new StoreError("validation", `${entity} inválido`, { issues: formatIssues(parsed) });
  }
  return parsed.data;
}

function parseRowData<Record_>(row: RawRow): { record: Record_; source: "backup" | "api" } {
  let record: Record_;
  try {
    record = JSON.parse(row.data) as Record_;
  } catch {
    throw new StoreError("storage", "fila con data JSON inválida", { snippet: row.data.slice(0, 60) });
  }
  return { record, source: row.source === "backup" ? "backup" : "api" };
}

// ── Campañas ───────────────────────────────────────────────────────────────

export async function listCampaigns(store: OwnerStore): Promise<{ record: CampaignRecord; source: string }[]> {
  const rows = await store.db
    .prepare("SELECT data, source FROM campaigns WHERE owner_id = ? ORDER BY sort_order ASC")
    .bind(store.ownerId)
    .all();
  return rows.results.map((row) => parseRowData<CampaignRecord>({ data: String(row.data), source: String(row.source) }));
}

export async function getCampaign(store: OwnerStore, id: string) {
  const row = await store.db
    .prepare("SELECT data, source FROM campaigns WHERE owner_id = ? AND id = ?")
    .bind(store.ownerId, id)
    .first();
  if (row === null) throw new StoreError("not-found", `campaña inexistente`, { id });
  return parseRowData<CampaignRecord>({ data: String((row as { data: string }).data), source: String((row as { source: string }).source) });
}

/** Crea; si el id ya existe lanza duplicate (prevención de sobreescritura). */
export async function createCampaign(store: OwnerStore, input: CampaignRecord): Promise<void> {
  const record = parseOrThrow(campaignSchema, input, "Campaign") as CampaignRecord;
  const existing = await store.db
    .prepare("SELECT id FROM campaigns WHERE owner_id = ? AND id = ?")
    .bind(store.ownerId, record.id)
    .first();
  if (existing !== null) {
    throw new StoreError("duplicate", "campaña ya existe (no se sobrescribe)", { id: record.id, entity: "campaigns" });
  }
  await store.db
    .prepare(
      `INSERT INTO campaigns (id, owner_id, name, status, created_at, updated_at, sort_order, source, data)
       VALUES (?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM campaigns WHERE owner_id = ?), ?, ?)`,
    )
    .bind(
      record.id,
      store.ownerId,
      record.name ?? "",
      record.status ?? "",
      record.createdAt ?? nowMs(store),
      record.updatedAt ?? nowMs(store),
      store.ownerId,
      "api",
      JSON.stringify(record),
    )
    .run();
}

export async function updateCampaign(store: OwnerStore, id: string, input: CampaignRecord): Promise<void> {
  const record = parseOrThrow(campaignSchema, input, "Campaign") as CampaignRecord;
  if (record.id !== id) {
    throw new StoreError("validation", "el id del cuerpo no coincide con el id de la ruta", { routeId: id, bodyId: record.id });
  }
  const updated = await store.db
    .prepare(
      `UPDATE campaigns
       SET name = ?, status = ?, created_at = ?, updated_at = ?, data = ?
       WHERE owner_id = ? AND id = ?`,
    )
    .bind(
      record.name ?? "",
      record.status ?? "",
      record.createdAt ?? 0,
      record.updatedAt ?? nowMs(store),
      JSON.stringify(record),
      store.ownerId,
      id,
    )
    .run();
  if (updated.meta.changes === 0) throw new StoreError("not-found", "campaña inexistente", { id });
}

export async function deleteCampaign(store: OwnerStore, id: string, confirmDependents = false): Promise<void> {
  const dependencies = await dependentsOf(store, "campaigns", id);
  if (dependencies.length > 0 && !confirmDependents) {
    throw new StoreError("has-dependents", "campaña tiene dependencias; exige confirmación explícita", {
      id,
      dependents: dependencies.length,
    });
  }
  await store.db
    .prepare("DELETE FROM campaigns WHERE owner_id = ? AND id = ?")
    .bind(store.ownerId, id)
    .run();
}

// ── Contenidos ─────────────────────────────────────────────────────────────

export async function listContents(store: OwnerStore): Promise<{ record: ContentItemRecord; source: string }[]> {
  const rows = await store.db
    .prepare("SELECT data, source FROM contents WHERE owner_id = ? ORDER BY scheduled_date ASC, sort_order ASC")
    .bind(store.ownerId)
    .all();
  return rows.results.map((row) => parseRowData<ContentItemRecord>({ data: String(row.data), source: String(row.source) }));
}

export async function getContent(store: OwnerStore, id: string) {
  const row = await store.db
    .prepare("SELECT data, source FROM contents WHERE owner_id = ? AND id = ?")
    .bind(store.ownerId, id)
    .first();
  if (row === null) throw new StoreError("not-found", "contenido inexistente", { id });
  return parseRowData<ContentItemRecord>({ data: String((row as { data: string }).data), source: String((row as { source: string }).source) });
}

function extractIds(value: Record<string, unknown>): { campaignId?: string; designId?: string } {
  const campaignId = typeof value.campaignId === "string" && value.campaignId.length > 0 ? value.campaignId : undefined;
  const designId = typeof value.designId === "string" && value.designId.length > 0 ? value.designId : undefined;
  return { campaignId, designId };
}

/** Valida las referencias de un contenido contra las tablas del mismo owner. */
async function assertContentReferences(
  store: OwnerStore,
  { campaignId, designId }: { campaignId?: string; designId?: string },
): Promise<void> {
  if (campaignId !== undefined) {
    const found = await store.db
      .prepare("SELECT id FROM campaigns WHERE owner_id = ? AND id = ?")
      .bind(store.ownerId, campaignId)
      .first();
    if (found === null) {
      throw new StoreError("reference", "contentItem.campaignId inexistente para este propietario", { campaignId });
    }
  }
  if (designId !== undefined) {
    const found = await store.db
      .prepare("SELECT id FROM designs WHERE owner_id = ? AND id = ?")
      .bind(store.ownerId, designId)
      .first();
    if (found === null) {
      throw new StoreError("reference", "contentItem.designId inexistente para este propietario", { designId });
    }
  }
}

export async function createContent(store: OwnerStore, input: ContentItemRecord): Promise<void> {
  const record = parseOrThrow(contentItemSchema, input, "ContentItem") as ContentItemRecord;
  const existing = await store.db
    .prepare("SELECT id FROM contents WHERE owner_id = ? AND id = ?")
    .bind(store.ownerId, record.id)
    .first();
  if (existing !== null) {
    throw new StoreError("duplicate", "contenido ya existe (no se sobrescribe)", { id: record.id, entity: "contents" });
  }
  await assertContentReferences(store, extractIds(record));
  await store.db
    .prepare(
      `INSERT INTO contents (id, owner_id, campaign_id, design_id, title, format, status, scheduled_date,
                             created_at, updated_at, sort_order, source, data)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM contents WHERE owner_id = ?), 'api', ?)`,
    )
    .bind(
      record.id,
      store.ownerId,
      record.campaignId ?? null,
      record.designId ?? null,
      record.title ?? "",
      record.format ?? "",
      record.status ?? "",
      record.scheduledDate ?? null,
      record.createdAt ?? nowMs(store),
      record.updatedAt ?? nowMs(store),
      store.ownerId,
      JSON.stringify(record),
    )
    .run();
}

export async function updateContent(store: OwnerStore, id: string, input: ContentItemRecord): Promise<void> {
  const record = parseOrThrow(contentItemSchema, input, "ContentItem") as ContentItemRecord;
  if (record.id !== id) {
    throw new StoreError("validation", "el id del cuerpo no coincide con el id de la ruta", { routeId: id, bodyId: record.id });
  }
  await assertContentReferences(store, extractIds(record));
  const updated = await store.db
    .prepare(
      `UPDATE contents
       SET campaign_id = ?, design_id = ?, title = ?, format = ?, status = ?, scheduled_date = ?,
           created_at = ?, updated_at = ?, data = ?
       WHERE owner_id = ? AND id = ?`,
    )
    .bind(
      record.campaignId ?? null,
      record.designId ?? null,
      record.title ?? "",
      record.format ?? "",
      record.status ?? "",
      record.scheduledDate ?? null,
      record.createdAt ?? 0,
      record.updatedAt ?? nowMs(store),
      JSON.stringify(record),
      store.ownerId,
      id,
    )
    .run();
  if (updated.meta.changes === 0) throw new StoreError("not-found", "contenido inexistente", { id });
}

export async function deleteContent(store: OwnerStore, id: string, confirmDependents = false): Promise<void> {
  // Ninguna tabla depende de contents (los diseños referencian campañas).
  void confirmDependents;
  await store.db
    .prepare("DELETE FROM contents WHERE owner_id = ? AND id = ?")
    .bind(store.ownerId, id)
    .run();
}

// ── Diseños ────────────────────────────────────────────────────────────────

export async function listDesigns(store: OwnerStore): Promise<{ record: DesignRecord; source: string }[]> {
  const rows = await store.db
    .prepare("SELECT data, source FROM designs WHERE owner_id = ? ORDER BY sort_order ASC")
    .bind(store.ownerId)
    .all();
  return rows.results.map((row) => parseRowData<DesignRecord>({ data: String(row.data), source: String(row.source) }));
}

export async function getDesign(store: OwnerStore, id: string) {
  const row = await store.db
    .prepare("SELECT data, source FROM designs WHERE owner_id = ? AND id = ?")
    .bind(store.ownerId, id)
    .first();
  if (row === null) throw new StoreError("not-found", "diseño inexistente", { id });
  return parseRowData<DesignRecord>({ data: String((row as { data: string }).data), source: String((row as { source: string }).source) });
}

export async function createDesign(store: OwnerStore, input: DesignRecord): Promise<void> {
  const record = parseOrThrow(designRecordSchema, input, "CreativeDesignRecord") as DesignRecord;
  const existing = await store.db
    .prepare("SELECT id FROM designs WHERE owner_id = ? AND id = ?")
    .bind(store.ownerId, record.id)
    .first();
  if (existing !== null) {
    throw new StoreError("duplicate", "diseño ya existe (no se sobrescribe)", { id: record.id, entity: "designs" });
  }
  if (record.campaignId !== undefined && record.campaignId !== "") {
    const found = await store.db
      .prepare("SELECT id FROM campaigns WHERE owner_id = ? AND id = ?")
      .bind(store.ownerId, record.campaignId)
      .first();
    if (found === null) {
      throw new StoreError("reference", "design.campaignId inexistente para este propietario", { campaignId: record.campaignId });
    }
  }
  await store.db
    .prepare(
      `INSERT INTO designs (id, owner_id, campaign_id, title, format, visual_family_id, status, scheduled_date,
                            created_at, updated_at, sort_order, source, data)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM designs WHERE owner_id = ?), 'api', ?)`,
    )
    .bind(
      record.id,
      store.ownerId,
      record.campaignId ?? null,
      record.title ?? "",
      record.format ?? "",
      record.visualFamilyId ?? "",
      record.status ?? "",
      record.scheduledDate ?? null,
      record.createdAt ?? nowMs(store),
      record.updatedAt ?? nowMs(store),
      store.ownerId,
      JSON.stringify(record),
    )
    .run();
}

export async function updateDesign(store: OwnerStore, id: string, input: DesignRecord): Promise<void> {
  const record = parseOrThrow(designRecordSchema, input, "CreativeDesignRecord") as DesignRecord;
  if (record.id !== id) {
    throw new StoreError("validation", "el id del cuerpo no coincide con el id de la ruta", { routeId: id });
  }
  await assertContentReferences(store, extractIds({ campaignId: record.campaignId }));
  const updated = await store.db
    .prepare(
      `UPDATE designs
       SET campaign_id = ?, title = ?, format = ?, visual_family_id = ?, status = ?, scheduled_date = ?,
           created_at = ?, updated_at = ?, data = ?
       WHERE owner_id = ? AND id = ?`,
    )
    .bind(
      record.campaignId ?? null,
      record.title ?? "",
      record.format ?? "",
      record.visualFamilyId ?? "",
      record.status ?? "",
      record.scheduledDate ?? null,
      record.createdAt ?? 0,
      record.updatedAt ?? nowMs(store),
      JSON.stringify(record),
      store.ownerId,
      id,
    )
    .run();
  if (updated.meta.changes === 0) throw new StoreError("not-found", "diseño inexistente", { id });
}

export async function deleteDesign(store: OwnerStore, id: string, confirmDependents = false): Promise<void> {
  const dependencies = await dependentsOf(store, "designs", id);
  if (dependencies.length > 0 && !confirmDependents) {
    throw new StoreError("has-dependents", "diseño tiene dependencias; exige confirmación explícita", {
      id,
      dependents: dependencies.length,
    });
  }
  await store.db
    .prepare("DELETE FROM designs WHERE owner_id = ? AND id = ?")
    .bind(store.ownerId, id)
    .run();
}

/** Contenido que referencia a (entity, id) — para borrar con confirmación. */
async function dependentsOf(store: OwnerStore, entity: "campaigns" | "designs", id: string): Promise<{ table: string; id: string }[]> {
  if (entity === "campaigns") {
    const rows = await store.db
      .prepare(
        `SELECT 'contents' AS table_from, id FROM contents WHERE owner_id = ? AND campaign_id = ?
         UNION
         SELECT 'designs' AS table_from, id FROM designs WHERE owner_id = ? AND campaign_id = ?`,
      )
      .bind(store.ownerId, id, store.ownerId, id)
      .all();
    return rows.results.map((row) => ({ table: String(row.table_from), id: String(row.id) }));
  }
  const rows = await store.db
    .prepare("SELECT id FROM contents WHERE owner_id = ? AND design_id = ?")
    .bind(store.ownerId, id)
    .all();
  return rows.results.map((row) => ({ table: "contents", id: String(row.id) }));
}

// ── Historial creativo ─────────────────────────────────────────────────────

function historyDedupeKey(entry: HistoryEntryRecord): string {
  // format + familyId + timestamp únicamente: dos entradas idénticas son
  // duplicado exacto; variaciones de otros campos son entradas legítimas.
  return `${entry.format}|${entry.familyId}|${entry.timestamp}`;
}

export async function appendHistory(store: OwnerStore, input: HistoryEntryRecord): Promise<{ created: boolean; dedupeKey: string }> {
  const record = parseOrThrow(historyEntrySchema, input, "HistoryEntry") as HistoryEntryRecord;
  const dedupeKey = historyDedupeKey(record);
  const existing = await store.db
    .prepare("SELECT seq FROM creative_history WHERE owner_id = ? AND dedupe_key = ?")
    .bind(store.ownerId, dedupeKey)
    .first();
  if (existing !== null) return { created: false, dedupeKey };
  await store.db
    .prepare(
      `INSERT INTO creative_history (owner_id, format, family_id, timestamp, dedupe_key, source, data)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(store.ownerId, record.format ?? "", record.familyId ?? "", record.timestamp ?? 0, dedupeKey, "api", JSON.stringify(record))
    .run();
  return { created: true, dedupeKey };
}

export async function listHistory(store: OwnerStore): Promise<{ record: HistoryEntryRecord; source: string }[]> {
  const rows = await store.db
    .prepare("SELECT data, source FROM creative_history WHERE owner_id = ? ORDER BY timestamp DESC, seq DESC")
    .bind(store.ownerId)
    .all();
  return rows.results.map((row) => parseRowData<HistoryEntryRecord>({ data: String(row.data), source: String(row.source) }));
}

/** Vacía el historial del owner; exige confirmación si no está vacío. */
export async function clearHistory(store: OwnerStore, confirm = false): Promise<void> {
  const count = await store.db
    .prepare("SELECT COUNT(*) AS n FROM creative_history WHERE owner_id = ?")
    .bind(store.ownerId)
    .first("n");
  const existing = Number(count ?? 0);
  if (existing > 0 && !confirm) {
    throw new StoreError("has-dependents", "historial no vacío; exige confirmación explícita", { existing });
  }
  await store.db
    .prepare("DELETE FROM creative_history WHERE owner_id = ?")
    .bind(store.ownerId)
    .run();
}

// ── Sumario e integridad ──────────────────────────────────────────────────

export interface OwnerSummary {
  ownerId: string;
  counts: { campaigns: number; contents: number; designs: number; history: number };
}

export async function ownerSummary(store: OwnerStore): Promise<OwnerSummary> {
  const one = async (table: string): Promise<number> => {
    const row = await store.db
      .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE owner_id = ?`)
      .bind(store.ownerId)
      .first("n");
    return Number(row ?? 0);
  };
  const counts = {
    campaigns: await one("campaigns"),
    contents: await one("contents"),
    designs: await one("designs"),
    history: await one("creative_history"),
  };
  return { ownerId: store.ownerId, counts };
}

export interface IntegrityIssue {
  kind: "orphan" | "invalid-json" | "invalid-record";
  table: string;
  id: string;
  detail: string;
}

/**
 * Reporte de integridad (SOLO lectura — nunca borra ni repara):
 * - huérfanos: referencias declaradas hacia filas inexistentes del mismo owner.
 * - data inválida: JSON roto (no debería ocurrir; se detecta en vez de fallar).
 */
export async function integrityReport(store: OwnerStore): Promise<IntegrityIssue[]> {
  const issues: IntegrityIssue[] = [];

  const orphanQuery = async (table: "contents" | "designs", column: "campaign_id" | "design_id", target: string): Promise<void> => {
    const rows = await store.db
      .prepare(
        `SELECT ${table}.id AS id FROM ${table}
         WHERE ${table}.owner_id = ? AND ${table}.${column} IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM ${target} WHERE ${target}.owner_id = ${table}.owner_id AND ${target}.id = ${table}.${column})`,
      )
      .bind(store.ownerId)
      .all();
    for (const row of rows.results) {
      issues.push({ kind: "orphan", table, id: String(row.id), detail: `${column} sin fila en ${target}` });
    }
  };

  await orphanQuery("contents", "campaign_id", "campaigns");
  await orphanQuery("contents", "design_id", "designs");
  await orphanQuery("designs", "campaign_id", "campaigns");

  const jsonQuery = async (table: string, idColumn = "id"): Promise<void> => {
    const rows = await store.db
      .prepare(`SELECT ${idColumn} AS id, data FROM ${table} WHERE owner_id = ?`)
      .bind(store.ownerId)
      .all();
    for (const row of rows.results) {
      try {
        JSON.parse(String(row.data));
      } catch {
        issues.push({ kind: "invalid-json", table, id: String(row.id), detail: "data no es JSON" });
      }
    }
  };

  await jsonQuery("campaigns");
  await jsonQuery("contents");
  await jsonQuery("designs");
  await jsonQuery("creative_history", "seq");

  return issues;
}

// ── utilidades exportadas para tests de transacciones ─────────────────────

/** Statement componible: datos y metadatos pueden compartir el mismo batch. */
export function metaStatement(store: OwnerStore, key: string, value: string): D1PreparedStatement {
  return store.db
    .prepare(
      `INSERT INTO lindev_owner_meta (owner_id, key, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(store.ownerId, key, value, nowMs(store));
}

export async function metaSet(store: OwnerStore, key: string, value: string): Promise<void> {
  await metaStatement(store, key, value).run();
}

export async function metaGet(store: OwnerStore, key: string): Promise<string | null> {
  const row = await store.db
    .prepare("SELECT value AS v FROM lindev_owner_meta WHERE owner_id = ? AND key = ?")
    .bind(store.ownerId, key)
    .first("v");
  return row === null ? null : String(row);
}

/** SHA-256 del estado completo del owner: comparación rápida antes/después. */
export async function ownerStateDigest(store: OwnerStore): Promise<string> {
  const summary = await ownerSummary(store);
  const rows: string[] = [];
  for (const table of ["campaigns", "contents", "designs", "creative_history"]) {
    // La clave lógica permanece estable incluso después de exportar/restaurar.
    const idColumn = table === "creative_history" ? "dedupe_key" : "id";
    const result = await store.db
      .prepare(`SELECT ${idColumn} AS id, data FROM ${table} WHERE owner_id = ? ORDER BY ${idColumn} ASC`)
      .bind(store.ownerId)
      .all();
    for (const row of result.results) rows.push(`${table}:${String(row.id)}=${String(row.data)}`);
  }
  rows.push(JSON.stringify(summary.counts));
  return computeSha256Hex(rows.join("\n"));
}
