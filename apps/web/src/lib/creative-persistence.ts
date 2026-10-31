"use client";

import { apiClient, ApiRequestError } from "./api-client";
import { apiGetCreativeDesign, apiSaveCreativeDesign } from "./api-creative-storage";
import { getCreativeDesigns as getLocalDesigns } from "./creative-engine/storage";
import { getCampaigns as getLocalCampaigns, getContents as getLocalContents } from "./marketing-storage";
import { getContents, getContentById, getCreativeDesign, getStorageMode, saveContent, saveCreativeDesign } from "./storage-provider";
import { CONTENT_FORMAT_TO_ROW, normalizeDesignSlides, rowFormatHasSlides } from "./creative-engine/bridge";
import type { CreativeDesignRecord } from "./creative-engine/types";
import type { ContentItem } from "./marketing-storage";

/** Design first, read-back confirmation, then dependent content. Errors propagate.
 * Content approval, editorial caption, identity and campaign links are independent.
 * Retrying a partial failure updates the same IDs instead of creating copies.
 */
function storageGuard() {
  const mode = getStorageMode();
  return () => {
    if (getStorageMode() !== mode) throw new Error("Cambió el modo de almacenamiento durante el guardado. Reintenta en el modo seleccionado.");
  };
}

export async function persistDesignAndLinkedContents(design: CreativeDesignRecord) {
  const checkMode = storageGuard();
  const stored = await saveCreativeDesign(design);
  checkMode();
  const linked = (await getContents()).filter(item => item.designId === stored.id);
  checkMode();
  for (const item of linked) {
    checkMode();
    const format = CONTENT_FORMAT_TO_ROW[stored.format];
    await saveContent({ ...item, title: stored.title, format,
      slides: rowFormatHasSlides(format) ? normalizeDesignSlides(stored) : undefined });
  }
  checkMode();
  return stored;
}

export async function persistLibraryItem(item: ContentItem) {
  const checkMode = storageGuard();
  if (!item.designId || !await getCreativeDesign(item.designId)) {
    throw new Error("Guarda el diseño en el almacenamiento seleccionado antes de enviarlo a la biblioteca.");
  }
  checkMode();
  const linked = (await getContents()).find(existing => existing.designId === item.designId);
  checkMode();
  const saved = await saveContent({ ...item, id: linked?.id ?? `content_${item.designId}`,
    createdAt: linked?.createdAt ?? item.createdAt, status: linked?.status ?? item.status });
  checkMode();
  return saved;
}

/** Explicit, non-destructive browser recovery. Existing D1 rows win; local data
 * is never deleted. Missing campaigns are copied before their dependents.
 */
export async function syncLocalCreativeDesign(id: string) {
  if (getStorageMode() !== "cloud") throw new Error("Selecciona Cloud para sincronizar con D1.");
  const checkMode = storageGuard();
  const local = getLocalDesigns().find(d => d.id === id);
  if (!local) throw new Error("La copia local del diseño no está disponible.");
  const linked = getLocalContents().filter(item => item.designId === id);
  const remoteDesign = await apiGetCreativeDesign(id);
  checkMode();
  const remoteContents = await Promise.all(linked.map(item => getContentById(item.id)));
  for (let i = 0; i < linked.length; i++) {
    if (remoteContents[i] && remoteContents[i]!.designId !== id) {
      throw new Error("El ID de un contenido local ya está vinculado a otro diseño en D1; no se sobrescribió.");
    }
  }
  const campaignIds = new Set([
    ...(!remoteDesign ? [local.campaignId] : []),
    ...linked.filter((_, i) => !remoteContents[i]).map(item => item.campaignId),
  ].filter((value): value is string => !!value));
  for (const campaignId of campaignIds) {
    try { await apiClient.getCampaign(campaignId); }
    catch (error) {
      if (!(error instanceof ApiRequestError) || error.status !== 404) throw error;
      const campaign = getLocalCampaigns().find(c => c.id === campaignId);
      if (!campaign) throw new Error(`Falta la campaña local ${campaignId}; no se eliminará su vínculo.`);
      await apiClient.createCampaign({ ...campaign });
      await apiClient.getCampaign(campaignId);
    }
  }
  checkMode();
  const stored = remoteDesign ?? await apiSaveCreativeDesign(local);
  for (let i = 0; i < linked.length; i++) {
    checkMode();
    if (!remoteContents[i]) await saveContent(linked[i]);
  }
  checkMode();
  return stored;
}
