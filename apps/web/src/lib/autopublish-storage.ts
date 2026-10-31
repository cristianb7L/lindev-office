/**
 * Cliente de API para AutoPublish (frontend).
 * Llama a /api/v1/autopublish/* del Worker. Requiere sesión activa (cookie).
 * Los tokens de Meta nunca viajan al frontend: el Worker los cifra y los usa
 * solo en el servidor al publicar.
 */

export type AutoPublishPlatform = "instagram" | "facebook";
export type AutoPublishContentType = "post" | "carousel" | "reel" | "historia";
export type AutoPublishJobStatus = "pending" | "processing" | "needs_review" | "published" | "failed" | "skipped" | "cancelled";

export interface AutoPublishConnection {
  id: string;
  platform: AutoPublishPlatform;
  pageId?: string;
  instagramAccountId?: string;
  scopes: string[];
  connected: boolean;
  expiresAt?: number;
  tokenExpiresSoon: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface AutoPublishJob {
  id: string;
  platform: AutoPublishPlatform;
  contentType: AutoPublishContentType;
  contentId?: string;
  designId?: string;
  scheduledAt: string;
  status: AutoPublishJobStatus;
  metaPostId?: string;
  errorMessage?: string;
  retryCount: number;
  maxRetries: number;
  dedupeKey: string;
  createdAt: number;
  updatedAt: number;
  connectionId?: string;
  mediaIds?: string[];
  retryable?: boolean;
  caption?: string;
  mediaUrls?: string[];
}

export interface WeeklySchedule {
  monday: AutoPublishContentType[];
  tuesday: AutoPublishContentType[];
  wednesday: AutoPublishContentType[];
  thursday: AutoPublishContentType[];
  friday: AutoPublishContentType[];
  saturday: AutoPublishContentType[];
  sunday: AutoPublishContentType[];
}

const API_BASE = "/api/v1/autopublish";

async function apiRequest(path: string, options: RequestInit = {}): Promise<Response> {
  const { ensureCsrfToken } = await import("./api-client");
  const mutating = options.method && !["GET", "HEAD"].includes(options.method);
  return fetch(`${API_BASE}${path}`, { ...options, credentials: "include", cache: "no-store", headers: {
    "content-type": "application/json", ...(mutating ? { "x-lindev-csrf": await ensureCsrfToken() } : {}),
  } });
}
async function call<T>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  const response = await apiRequest(path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Error ${response.status}`);
  return data;
}
export async function listAutoPublishConnections(): Promise<AutoPublishConnection[]> {
  return (await call<{ connections: AutoPublishConnection[] }>("/connections")).connections;
}
export function startMetaAuthorization(input: { platform: AutoPublishPlatform; clientId?: string; redirectUri?: string }) {
  return call<{ ok: boolean; authorizeUrl: string; state: string }>("/connections", { platform: input.platform });
}
export function validateMetaConnectionToken(id: string, _platform?: AutoPublishPlatform) {
  return call<{ ok: boolean; valid: boolean; expiresAt?: number; error?: string }>(`/connections/${encodeURIComponent(id)}/token`);
}
export function disconnectMetaPlatform(id: string) {
  return call<{ ok: boolean; disconnected: boolean; platform: AutoPublishPlatform }>(`/connections/${encodeURIComponent(id)}`, undefined, "DELETE");
}
export async function listAutoPublishJobs(): Promise<AutoPublishJob[]> {
  return (await call<{ jobs: AutoPublishJob[] }>("/jobs")).jobs;
}
export interface CreateJobInput {
  platform: AutoPublishPlatform; contentType: AutoPublishContentType; scheduledDate: string;
  caption: string; connectionId: string; mediaIds: string[]; contentId?: string; designId?: string;
  contentUpdatedAt?: number; designUpdatedAt?: number;
}
export function createAutoPublishJob(input: CreateJobInput) {
  return call<{ ok: boolean; id: string; dedupeKey: string }>("/jobs", input);
}
export function retryAutoPublishJob(id: string) { return call<{ ok: boolean; retried: boolean; retryCount: number }>(`/jobs/${encodeURIComponent(id)}/retry`, {}); }
export function cancelAutoPublishJob(id: string) { return call<{ ok: boolean; cancelled: boolean }>(`/jobs/${encodeURIComponent(id)}`, undefined, "DELETE"); }
export function getWeeklySchedule() { return call<{ ok: boolean; schedule: WeeklySchedule }>("/schedule"); }
export function setWeeklySchedule(schedule: Partial<WeeklySchedule>) { return call<{ ok: boolean; schedule: WeeklySchedule }>("/schedule", schedule); }
export function publishNow(jobId: string) { return call<{ ok: boolean; job: AutoPublishJob }>("/publish-now", { jobId }); }
export function publishTestNow(jobId: string) { return call<{ ok: boolean; job: AutoPublishJob }>("/publish-test-now", { jobId }); }
export function autoPublishStatus() { return call<{ enabled: boolean; configured: boolean }>("/status"); }
export function pendingMetaAccounts(ticket: string) { return call<{ platform: AutoPublishPlatform; pages: { id: string; name: string; instagramAccountId?: string }[] }>(`/connections/pending?ticket=${encodeURIComponent(ticket)}`); }
export function completeMetaConnection(ticket: string, pageId: string) { return call<{ ok: boolean }>("/connections/complete", { ticket, pageId }); }
export function getJobEvents(id: string) { return call<{ events: { created_at: number; status: string; detail: string }[] }>(`/jobs/${encodeURIComponent(id)}`); }
export async function uploadPublishJpeg(blob: Blob): Promise<string> {
  if (blob.type !== "image/jpeg" || blob.size > 900000) throw new Error("Sube JPEG real de máximo 900 KB.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return (await call<{ media: { id: string } }>("/media", { base64: btoa(binary) })).media.id;
}

export function resolvePublishJob(id: string, outcome: "published" | "not_published", metaPostId?: string) {
  return call<{ ok: boolean }>(`/jobs/${encodeURIComponent(id)}/resolve`, { outcome, metaPostId, checkedInMeta: true });
}
