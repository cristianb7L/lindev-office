/**
 * Catálogo de AutoPublish: fusiona contenidos y diseños del almacenamiento
 * local (localStorage) con los persistidos en D1, sean del modo que sea el
 * selector del usuario. Así los contenidos aprobados de Marketing Studio
 * aparecen en AutoPublish estén donde estén, sin duplicados y sin incluir
 * borradores ni contenidos rechazados.
 */

interface IdentifiedRecord {
  id: string;
  updatedAt: number;
}

/** Fusiona listas por id; gana el registro con `updatedAt` más reciente. */
export function mergeById<T extends IdentifiedRecord>(...lists: T[][]): T[] {
  const byId = new Map<string, T>();
  for (const list of lists) {
    for (const item of list) {
      const existing = byId.get(item.id);
      if (!existing || (item.updatedAt ?? 0) > (existing.updatedAt ?? 0)) byId.set(item.id, item);
    }
  }
  return [...byId.values()];
}

export interface SelectableContent {
  id: string;
  title: string;
  status: string;
  scheduledDate: string;
}

/**
 * Solo contenidos aprobados (nunca Borrador ni Revisión), ordenados por fecha
 * y título para el selector de AutoPublish.
 */
export function approvedContentOptions<T extends SelectableContent>(items: T[]): T[] {
  return items
    .filter((item) => item.status === "Aprobado")
    .sort((a, b) =>
      (a.scheduledDate ?? "").localeCompare(b.scheduledDate ?? "")
      || (a.title ?? "").localeCompare(b.title ?? "")
      || a.id.localeCompare(b.id),
    );
}
