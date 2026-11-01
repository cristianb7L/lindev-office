import type { AutoPublishEnv } from "./types";
import { StoreError, type OwnerStore } from "../db/types";
import * as store from "../db/autopublish-store";
import type { AutoPublishJobRecord, StructuredError } from "../db/autopublish-store";
import * as marketing from "../db/store";
import { publishToMeta, requiredScopes, confirmMetaPublication } from "../meta/connector";
import * as editorial from "./editorial";
import { mediaUrls } from "./media";
import { prepareAutonomousJobs } from "./routes";

export type RuntimeMode = "active" | "paused" | "dry_run";
const RUNTIME_KEY = "autopublish_runtime";

export interface RuntimeState {
  mode: RuntimeMode;
  updatedAt?: number;
  /** Último cron: hora programada, resultado y nota de bloqueo (sin contenido, p. ej.). */
  lastCron?: { scheduledTime: number; processed: number; note?: string; at: number };
  activatedAt?: number;
}

/** Modo de runtime persistido en D1: el panel activa/pausa sin redesplegar. */
export async function runtimeState(st: OwnerStore): Promise<RuntimeState> {
  if (!st.db) return { mode: "paused" };
  const raw = await marketing.metaGet(st, RUNTIME_KEY).catch(() => null);
  if (!raw) return { mode: "paused" };
  try {
    const parsed = JSON.parse(raw) as Partial<RuntimeState>;
    const mode: RuntimeMode = parsed.mode === "active" || parsed.mode === "dry_run" ? parsed.mode : "paused";
    return { mode, updatedAt: parsed.updatedAt, lastCron: parsed.lastCron, activatedAt: parsed.activatedAt };
  } catch {
    return { mode: "paused" };
  }
}

export async function setRuntimeMode(st: OwnerStore, mode: RuntimeMode, now = Date.now()): Promise<RuntimeState> {
  const previous = await runtimeState(st);
  const state: RuntimeState = {
    ...previous,
    mode,
    updatedAt: now,
    activatedAt: mode === "active" ? previous.activatedAt ?? now : undefined,
  };
  await marketing.metaSet(st, RUNTIME_KEY, JSON.stringify(state));
  return state;
}

async function recordLastCron(st: OwnerStore, entry: NonNullable<RuntimeState["lastCron"]>): Promise<void> {
  await marketing.metaSet(st, RUNTIME_KEY, JSON.stringify({ ...await runtimeState(st), lastCron: entry }));
}

/**
 * Peaje efectivo del cron (Fase 2):
 * - env.AUTOPUBLISH_ENABLED === "false" → interruptor maestro apagado (cero red).
 * - D1 runtime: "active" publica; "dry_run" valida sin POST; "paused" (default) nunca publica.
 */
function cronGate(env: AutoPublishEnv, runtime: RuntimeState): "active" | "paused" | "dry_run" | "disabled" {
  if (env.AUTOPUBLISH_ENABLED === "false") return "disabled";
  return runtime.mode;
}

async function optionalRecord<T>(promise: Promise<T>): Promise<T | null> {
  try { return await promise; } catch (error) {
    if (error instanceof StoreError && error.kind === "not-found") return null;
    throw error;
  }
}

export interface CronReport {
  gate: "active" | "paused" | "dry_run" | "disabled";
  processed: number;
  reconciled: number;
  prepared: number;
  rendered: number;
  note?: string;
}

/** Confirmación de solo lectura del estado "published" en Meta (GET del medio). */
async function reconcilePublishedJob(st: OwnerStore, job: AutoPublishJobRecord, env: AutoPublishEnv): Promise<boolean> {
  if (!job.metaPostId || !job.connectionId) return false;
  try {
    const connection = await store.getMetaConnection(st, job.connectionId, job.platform);
    const record = connection?.record;
    if (!record) return false;
    const token = await store.getDecryptedToken(st, record.id, job.platform, env.META_ENCRYPTION_SECRET!);
    if (!token) return false;
    const confirmation = await confirmMetaPublication(token, job.metaPostId);
    if (!confirmation) return false;
    const updates: Partial<AutoPublishJobRecord> = { status: "published" };
    if (confirmation.permalink) updates.permalink = confirmation.permalink;
    if (confirmation.timestamp) updates.publishedAt = confirmation.timestamp;
    if (job.errorMessage?.includes("Confirmación")) updates.errorMessage = undefined;
    if (!updates.permalink && !updates.publishedAt) return false;
    await store.transitionJob(st, { ...job, ...updates }, "published");
    return true;
  } catch {
    // GET fallido (red/permiso/transitorio): se reintenta en el siguiente cron; jamás reenvía el POST.
    return false;
  }
}

function structuredErrorOf(result: { errorStage?: string; httpStatus?: number; errorCode?: number; errorSubcode?: number; errorType?: string; transport?: boolean }): StructuredError | undefined {
  if (result.errorStage === undefined && result.httpStatus === undefined && result.errorCode === undefined &&
    result.errorSubcode === undefined && result.errorType === undefined && !result.transport) return undefined;
  return {
    stage: result.errorStage,
    httpStatus: result.httpStatus,
    metaCode: result.errorCode,
    metaSubcode: result.errorSubcode,
    type: result.errorType,
    transport: result.transport,
  };
}

function errorText(base: string, details?: StructuredError): string {
  if (!details) return base;
  const parts = [
    details.stage ? `[etapa:${details.stage}]` : "",
    typeof details.httpStatus === "number" ? `[http:${details.httpStatus}]` : "",
    typeof details.metaCode === "number" ? `[code:${details.metaCode}]` : "",
    typeof details.metaSubcode === "number" ? `[subcode:${details.metaSubcode}]` : "",
    details.type ? `[type:${details.type}]` : "",
    details.transport ? "[transporte]" : "",
  ].filter(Boolean);
  return details.stage || details.metaCode !== undefined ? `${base} ${parts.join(" ")}`.trim() : base;
}

/**
 * Único ejecutor de trabajos. Los llamadores:
 * - cron scheduled(): sin onlyJobId; analiza gate (D1) y SOLO toca origin='autonomous'.
 * - publish-now / publish-test-now (rutas manuales): onlyJobId explícito.
 */
export async function runAutoPublish(
  env: AutoPublishEnv,
  now = Date.now(),
  options: { onlyJobId?: string; force?: boolean } = {},
): Promise<{ enabled: false; gate: "disabled" } | CronReport & { enabled: true }> {
  const inline = typeof options.onlyJobId === "string";
  const killSwitch = env.AUTOPUBLISH_ENABLED === "false";

  if (!env.DB || !env.OWNER_GITHUB_ID || !env.META_ENCRYPTION_SECRET) {
    return { enabled: true, gate: "disabled", processed: 0, reconciled: 0, prepared: 0, rendered: 0, note: "Configuración incompleta" };
  }
  const st: OwnerStore = { db: env.DB, ownerId: env.OWNER_GITHUB_ID.trim(), now: () => now };
  const runtime = await runtimeState(st);

  // Interrupciones heredadas: nunca reenvían, marcan needs_review con lease vencido.
  await store.recoverInterruptedJobs(st, now);

  // ── Ruta manual explícita (publicar un trabajo puntual desde el panel) ──
  if (inline) {
    if (killSwitch) return { enabled: false, gate: "disabled" };
    if (options.force !== true && runtime.mode !== "active") {
      return { enabled: true, gate: runtime.mode, processed: 0, reconciled: 0, prepared: 0, rendered: 0, note: "La automatización está pausada; activa el modo automatico para publicar." };
    }
    const target = await optionalRecord(store.getAutoPublishJob(st, options.onlyJobId!));
    if (!target) return { enabled: true, gate: runtime.mode, processed: 0, reconciled: 0, prepared: 0, rendered: 0, note: "trabajo no encontrado" };
    await processJob(st, env, target.record, now, runtime.mode === "dry_run");
    return { enabled: true, gate: runtime.mode, processed: 1, reconciled: 0, prepared: 0, rendered: 0 };
  }

  // ── Ruta cron (Fase 2) ──
  const gate = cronGate(env, runtime);
  if (gate === "disabled") return { enabled: false, gate };

  // Contenido nuevo de hoy (solo D1: textos y diseño borrador, breve y barato).
  let prepared = 0;
  try {
    const config = await editorial.getAutonomousConfig(st);
    const drafts = await editorial.ensureAutonomousPlan(st, now, config);
    prepared = drafts.length;
  } catch { /* plan fallido: el render/pipeline decide con lo existente */ }

  // Conciliación de publicaciones sin confirmación visible (GETs de solo lectura).
  let reconciled = 0;
  for (const job of await store.publishedAwaitingConfirmation(st, 3)) {
    if (await reconcilePublishedJob(st, job, env)) reconciled++;
  }

  // Publicación autónoma real/secado: SOLO origin='autonomous'.
  let processed = 0;
  let rendered = 0;
  let note: string | undefined;
  if (gate === "active" || gate === "dry_run") {
    // Fase 3: render autónomo de borradores pendientes cuyo turno llegó (JPEG + trabajo).
    try {
      const preparedRender = await prepareAutonomousJobs(st, env, now);
      rendered = preparedRender.prepared;
    } catch { /* render fallido: se reintenta en el siguiente cron */ }
    const due = await store.dueJobs(st, now, "autonomous");
    if (gate === "active" && due.length === 0 && rendered === 0) {
      note = "Sin contenido autónomo listo para esta ventana (pipeline de render pendiente)";
    }
    for (const candidate of due) {
      await processJob(st, env, candidate, now, gate === "dry_run");
      processed++;
    }
  } else {
    note = "Pausado: revisa el panel y activa la automatización";
  }

  await recordLastCron(st, { scheduledTime: now, processed, at: now, note });
  if (!inline) console.log(JSON.stringify({ component: "autopublish", gate, processed, reconciled, prepared, rendered, scheduledTime: new Date(now).toISOString() }));
  return { enabled: true, gate, processed, reconciled, prepared, rendered, note };
}

async function processJob(st: OwnerStore, env: AutoPublishEnv, candidate: AutoPublishJobRecord, now: number, dryRun: boolean): Promise<void> {
  const claimed = await store.claimJob(st, candidate.id, now);
  if (!claimed) return;
  let job = claimed.job;
  const claim = claimed.claim;
  const finish = async (updates: Partial<AutoPublishJobRecord>) => {
    job = { ...job, ...updates };
    if (!await store.transitionJob(st, job, "processing", claim)) throw new Error("claim lost");
  };
  try {
    if (!job.caption || !job.mediaIds?.length || !job.connectionId) {
      await finish({ status: "failed", retryable: false, errorMessage: "Trabajo incompleto: preparar de nuevo texto, cuenta y JPEG desde Marketing Studio." });
      return;
    }
    if (job.contentId) {
      const content = await optionalRecord(marketing.getContent(st, job.contentId));
      const design = job.designId ? await optionalRecord(marketing.getDesign(st, job.designId)) : null;
      const campaign = content?.record.campaignId ? await optionalRecord(marketing.getCampaign(st, content.record.campaignId)) : null;
      if (!content || content.record.status !== "Aprobado" || !design || design.record.status !== "Aprobado" ||
        content.record.updatedAt !== job.contentUpdatedAt || design.record.updatedAt !== job.designUpdatedAt ||
        (content.record.campaignId && (!campaign || ["Pausada", "Completada"].includes(campaign.record.status)))) {
        await finish({ status: "failed", retryable: false, errorMessage: "Contenido/diseño cambió, dejó de estar aprobado o campaña pausada; preparar un nuevo trabajo." });
        return;
      }
    }
    const connection = await store.getMetaConnection(st, job.connectionId, job.platform);
    const record = connection?.record;
    if (!record || (record.tokenExpiresAt && record.tokenExpiresAt <= now) || !requiredScopes(job.platform).every(s => record.scopes.includes(s))) {
      await finish({ status: "failed", retryable: true, errorMessage: "Conexión expirada, ausente o sin permisos; volver a autorizar Meta." });
      return;
    }
    const token = await store.getDecryptedToken(st, record.id, job.platform, env.META_ENCRYPTION_SECRET!);
    if (!token) { await finish({ status: "failed", retryable: true, errorMessage: "Token no disponible; volver a autorizar Meta." }); return; }

    // Control de ElevenLabs del JPEG/URL pública: la misma validación que el conector,
    // antes de cualquier POST, tanto en real como en dry-run.
    const urls = await mediaUrls(st, job.mediaIds, env, job.contentType === "historia");

    if (dryRun) {
      // Fase 2/validación: todo el camino excepto el POST a Meta.
      await finish({ status: "skipped", retryable: false, errorMessage: "dry_run: validación completa sin POST a Meta" });
      return;
    }

    const result = await publishToMeta({
      config: { platform: job.platform, accessToken: token, pageId: record.pageId, instagramAccountId: record.instagramAccountId, accountType: record.accountType },
      contentType: job.contentType, caption: job.caption, mediaUrls: urls, progress: job.progress,
      checkpoint: async progress => { await finish({ progress }); },
    });
    if (result.ok && result.metaPostId) {
      // POST confirmado por Meta con id de medio. Confirmación de solo lectura
      // (GET) para permalink/publishedAt; si falla, el cron concilia después.
      const confirmation = await confirmMetaPublication(token, result.metaPostId);
      await finish({
        status: "published",
        metaPostId: result.metaPostId,
        permalink: confirmation?.permalink,
        publishedAt: confirmation?.timestamp,
        errorMessage: confirmation ? undefined : "Confirmación pendiente: el cron conciliará permalink/publishedAt vía Graph",
        errorDetails: undefined,
        retryable: false,
      });
    } else if (result.uncertain) {
      const details = structuredErrorOf(result);
      await finish({ status: "needs_review", retryable: false, errorMessage: errorText("Resultado de publicación incierto: revisar Meta antes de cualquier reenvío", details), errorDetails: details });
    } else {
      const details = structuredErrorOf(result);
      const retries = job.retryCount + (result.waiting ? 0 : 1);
      const polls = (job.pollCount ?? 0) + (result.waiting ? 1 : 0);
      const retryable = result.needsRetry && retries < job.maxRetries && polls < 24;
      const reconnectable = [190, 10, 200].includes(result.errorCode ?? 0) && retries < job.maxRetries;
      await finish({
        status: retryable ? "pending" : "failed",
        retryCount: retries,
        pollCount: polls,
        errorDetails: details,
        retryable: retryable || reconnectable,
        nextAttemptAt: retryable ? new Date(now + (result.waiting ? 5 : Math.min(60, 5 * 2 ** (retries - 1))) * 60_000).toISOString() : undefined,
        errorMessage: result.waiting
          ? "Instagram está procesando el archivo"
          : errorText(`${result.error ?? "Meta rechazó la operación"}`, details),
      });
    }
  } catch (error) {
    // Incluye D1/dry failure tras éxito en Meta: conserva claim, jamás reenvía a ciegas.
    void error;
    try { await finish({ status: "needs_review", retryable: false, errorMessage: "Ejecución interrumpida; verificar en Meta y el historial antes de reenviar." }); } catch { /* lease: se recupera en el siguiente cron */ }
  }
}
