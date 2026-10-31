import type { AutoPublishEnv } from "./types";
import { StoreError, type OwnerStore } from "../db/types";
import * as store from "../db/autopublish-store";
import * as marketing from "../db/store";
import { publishToMeta, requiredScopes } from "../meta/connector";
import { mediaUrls } from "./media";

async function optionalRecord<T>(promise: Promise<T>): Promise<T | null> {
  try { return await promise; } catch (error) {
    if (error instanceof StoreError && error.kind === "not-found") return null;
    throw error;
  }
}

/** Same executor for scheduled and manual jobs. Defaults to OFF even with credentials. */
export async function runAutoPublish(env: AutoPublishEnv, now = Date.now(), onlyJobId?: string, force = false) {
  if (!force && env.AUTOPUBLISH_ENABLED !== "true") return { enabled: false, processed: 0 };
  if (!env.DB || !env.OWNER_GITHUB_ID || !env.META_ENCRYPTION_SECRET) return { enabled: true, processed: 0, error: "Configuración incompleta" };
  const st: OwnerStore = { db: env.DB, ownerId: env.OWNER_GITHUB_ID.trim(), now: () => now };
  await store.recoverInterruptedJobs(st, now);
  const jobs = onlyJobId ? [(await store.getAutoPublishJob(st, onlyJobId))?.record].filter((j): j is store.AutoPublishJobRecord => !!j) : await store.dueJobs(st, now);
  let processed = 0;
  for (const candidate of jobs) {
    const claimed = await store.claimJob(st, candidate.id, now);
    if (!claimed) continue;
    processed++;
    let job = claimed.job;
    const finish = async (updates: Partial<store.AutoPublishJobRecord>) => {
      job = { ...job, ...updates };
      if (!await store.transitionJob(st, job, "processing", claimed.claim)) throw new Error("claim lost");
    };
    try {
      // Old Kilo jobs lacking persisted payload are intentionally blocked.
      if (!job.caption || !job.mediaIds?.length || !job.connectionId) {
        await finish({ status: "failed", retryable: false, errorMessage: "Trabajo incompleto: preparar de nuevo texto, cuenta y JPEG desde Marketing Studio." }); continue;
      }
      if (job.contentId) {
        const content = await optionalRecord(marketing.getContent(st, job.contentId));
        const design = job.designId ? await optionalRecord(marketing.getDesign(st, job.designId)) : null;
        const campaign = content?.record.campaignId ? await optionalRecord(marketing.getCampaign(st, content.record.campaignId)) : null;
        if (!content || content.record.status !== "Aprobado" || !design || design.record.status !== "Aprobado" ||
          content.record.updatedAt !== job.contentUpdatedAt || design.record.updatedAt !== job.designUpdatedAt ||
          (content.record.campaignId && (!campaign || ["Pausada", "Completada"].includes(campaign.record.status)))) {
          await finish({ status: "failed", retryable: false, errorMessage: "Contenido/diseño cambió, dejó de estar aprobado o campaña pausada; preparar un nuevo trabajo." }); continue;
        }
      }
      const connection = await store.getMetaConnection(st, job.connectionId, job.platform);
      const record = connection?.record;
      if (!record || (record.tokenExpiresAt && record.tokenExpiresAt <= now) || !requiredScopes(job.platform).every(s => record.scopes.includes(s))) {
        await finish({ status: "failed", retryable: true, errorMessage: "Conexión expirada, ausente o sin permisos; volver a autorizar Meta." }); continue;
      }
      const token = await store.getDecryptedToken(st, record.id, job.platform, env.META_ENCRYPTION_SECRET);
      if (!token) { await finish({ status: "failed", retryable: true, errorMessage: "Token no disponible; volver a autorizar Meta." }); continue; }
      const urls = await mediaUrls(st, job.mediaIds, env, job.contentType === "historia");
      const result = await publishToMeta({
        config: { platform: job.platform, accessToken: token, pageId: record.pageId, instagramAccountId: record.instagramAccountId, accountType: record.accountType },
        contentType: job.contentType, caption: job.caption, mediaUrls: urls, progress: job.progress,
        checkpoint: async progress => { await finish({ progress }); },
      });
      if (result.ok && result.metaPostId) {
        await finish({ status: "published", metaPostId: result.metaPostId, errorMessage: undefined, retryable: false });
      } else if (result.uncertain) {
        await finish({ status: "needs_review", retryable: false, errorMessage: result.error });
      } else {
        const retries = job.retryCount + (result.waiting ? 0 : 1);
        const polls = (job.pollCount ?? 0) + (result.waiting ? 1 : 0);
        const retryable = result.needsRetry && retries < job.maxRetries && polls < 24;
        const reconnectable = [190, 10, 200].includes(result.errorCode ?? 0) && retries < job.maxRetries;
        await finish({ status: retryable ? "pending" : "failed", retryCount: retries, pollCount: polls,
          retryable: retryable || reconnectable, nextAttemptAt: retryable ? new Date(now + (result.waiting ? 5 : Math.min(60, 5 * 2 ** (retries - 1))) * 60_000).toISOString() : undefined,
          errorMessage: result.waiting ? "Instagram está procesando el archivo" : `${result.error ?? "Meta rechazó la operación"}${result.errorStage ? ` [etapa:${result.errorStage}]` : ""}${typeof result.httpStatus === "number" ? ` [http:${result.httpStatus}]` : ""}${typeof result.errorCode === "number" ? ` [code:${result.errorCode}]` : ""}${typeof result.errorSubcode === "number" ? ` [subcode:${result.errorSubcode}]` : ""}${result.errorType ? ` [type:${result.errorType}]` : ""}${result.transport ? " [transporte]" : ""}` });
      }
    } catch {
      // Includes D1 failure after Meta success. Preserve claim; never blindly resend.
      try { await finish({ status: "needs_review", retryable: false, errorMessage: "Ejecución incompleta; revisar Meta y el historial antes de reenviar." }); } catch { /* stale lease recovery on next run */ }
    }
  }
  console.log(JSON.stringify({ component: "autopublish", processed, scheduledTime: new Date(now).toISOString() }));
  return { enabled: true, processed };
}
