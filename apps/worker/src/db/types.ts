/**
 * Tipos de dominio del repositorio D1 (Fase 2).
 *
 * Base de los contratos de `@office/shared/backup`; se mantienen aquí como
 * interfaces estructurales (index signature) para conservar los campos extra
 * `passthrough` de los registros existentes sin dependencias de runtime.
 *
 * Reglas del repositorio:
 * - TODA consulta filtra por `owner_id` (id numérico de GitHub de la sesión),
 *   además del gate de sesión del Worker (defensa en profundidad).
 * - La columna `data` es el JSON completo del registro (lossless); las demás
 *   columnas son proyecciones para índices y consultas.
 * - Los errores son `StoreError` con `kind` clasificado: el HTTP handler lo
 *   traduce a 404/409/400/500 sin filtrar detalles internos.
 */

export interface CampaignRecord {
  id: string;
  name: string;
  objective: string;
  targetAudience: string;
  startDate: string;
  endDate: string;
  status: string; // "Planificada" | "Activa" | "Completada" | "Pausada"
  createdAt: number;
  updatedAt: number;
  [key: string]: unknown;
}

export interface ContentItemRecord {
  id: string;
  campaignId?: string;
  designId?: string;
  title: string;
  format: string; // "carrusel" | "post" | "reel" | "historia"
  status: string; // "Borrador" | "Revisión" | "Aprobado"
  scheduledDate: string; // YYYY-MM-DD
  caption: string;
  slides?: unknown[];
  createdAt: number;
  updatedAt: number;
  [key: string]: unknown;
}

export interface DesignRecord {
  id: string;
  title: string;
  format: string; // "post" | "carousel" | "reel" | "story"
  visualFamilyId: string;
  artDirection: Record<string, unknown>;
  content: Record<string, unknown>;
  status: string;
  createdAt: number;
  updatedAt: number;
  campaignId?: string;
  scheduledDate?: string;
  [key: string]: unknown;
}

export interface HistoryEntryRecord {
  format: string;
  familyId: string;
  timestamp: number;
  [key: string]: unknown;
}

/** Registro persistido: objeto completo + metadatos de fila. */
export interface PersistedRecord<T> {
  record: T;
  /** Datos de fila ligeramente normalizados (fechas) salen del propio `record`. */
  source: "backup" | "api";
}

export const OWNER_TABLES = ["campaigns", "contents", "designs", "creative_history"] as const;
export type OwnerTable = (typeof OWNER_TABLES)[number];

export type StoreErrorKind =
  | "duplicate" // id o dedupe_key ya existe → HTTP 409
  | "not-found" // id inexistente para este owner → HTTP 404
  | "validation" // registro inválido según contrato shared → HTTP 400
  | "reference" // FK declarada inexistente → HTTP 409
  | "has-dependents" // borrado con hijos sin confirmación → HTTP 409
  | "storage" // D1 no disponible o fallo del motor → HTTP 503/500
  | "forbidden"; // owner no coincide → HTTP 403

export class StoreError extends Error {
  kind: StoreErrorKind;
  detail?: Record<string, unknown>;

  constructor(kind: StoreErrorKind, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.name = "StoreError";
    this.kind = kind;
    this.detail = detail;
  }
}

export function httpStatusForStoreError(err: StoreError): number {
  switch (err.kind) {
    case "duplicate":
    case "reference":
    case "has-dependents":
      return 409;
    case "not-found":
      return 404;
    case "validation":
      return 400;
    case "forbidden":
      return 403;
    case "storage":
      return 503;
    default:
      return 500;
  }
}

/** Contexto de store: la sesión YA está verificada; ownerId viene de ella. */
export interface OwnerStore {
  db: D1Database;
  ownerId: string;
  /** now() por columna updated_at/coherencia en pruebas (ms). */
  now?: () => number;
}

export function nowMs(store: OwnerStore): number {
  return store.now ? store.now() : Date.now();
}
