"use client";

import type { AiChatInput, AiHistory, AiTurn } from "@office/shared/ai";

/**
 * Cliente API centralizado para LinDev Office — Fase 3.2.2.
 *
 * Toda comunicación con el Worker de Cloudflare (D1) pasa por aquí.
 * Requisitos de seguridad:
 *   - credentials: "include" (envía ldev_session y ldev_csrf automáticamente).
 *   - Nunca leer ldev_session desde JavaScript (es HttpOnly).
 *   - Mutaciones requieren header x-lindev-csrf obtenido de /api/auth/csrf.
 *   - Errores tipados: ApiError con kind y status.
 */

export type StorageMode = "local" | "cloud";

export interface ApiError extends Error {
  kind: "duplicate" | "not-found" | "validation" | "reference" | "has-dependents" | "storage" | "forbidden" | "unknown";
  status: number;
  detail?: Record<string, unknown>;
}

function isApiError(err: unknown): err is ApiError {
  return err != null && typeof err === "object" && "kind" in err && "status" in err;
}

export class ApiRequestError extends Error implements ApiError {
  kind: ApiError["kind"];
  status: number;
  detail?: Record<string, unknown>;

  constructor(message: string, status: number, kind: ApiError["kind"] = "unknown", detail?: Record<string, unknown>) {
    super(message);
    this.name = "ApiRequestError";
    this.kind = kind;
    this.status = status;
    this.detail = detail;
  }
}

const BASE_PATH = "/api/v1";

function storeErrorKindToHttp(kind: string): number {
  switch (kind) {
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

function httpStatusToKind(status: number): ApiError["kind"] {
  switch (status) {
    case 400:
      return "validation";
    case 403:
      return "forbidden";
    case 404:
      return "not-found";
    case 409:
      return "duplicate";
    case 503:
      return "storage";
    default:
      return "unknown";
  }
}

async function getCsrfToken(): Promise<string> {
  const res = await fetch("/api/auth/csrf", {
    method: "GET",
    credentials: "include",
    headers: { "accept": "application/json" },
  });
  if (!res.ok) {
    throw new ApiRequestError("no se pudo obtener el token CSRF", res.status, httpStatusToKind(res.status));
  }
  const body = (await res.json()) as { ok: boolean; token: string };
  if (!body.ok || !body.token) {
    throw new ApiRequestError("token CSRF vacío", res.status, "unknown");
  }
  return body.token;
}

let csrfTokenCache: string | null = null;
let csrfCacheTime = 0;
const CSRF_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos

export async function ensureCsrfToken(): Promise<string> {
  const now = Date.now();
  if (csrfTokenCache && now - csrfCacheTime < CSRF_CACHE_TTL_MS) {
    return csrfTokenCache;
  }
  const token = await getCsrfToken();
  csrfTokenCache = token;
  csrfCacheTime = now;
  return token;
}

export interface ApiClientOptions {
  mode?: StorageMode;
  onSessionExpired?: () => void;
}

export class ApiClient {
  private mode: StorageMode;
  private onSessionExpired?: () => void;

  constructor(opts: ApiClientOptions = {}) {
    this.mode = opts.mode ?? "local";
    this.onSessionExpired = opts.onSessionExpired;
  }

  setMode(mode: StorageMode) {
    this.mode = mode;
  }

  getMode(): StorageMode {
    return this.mode;
  }

  private async request<T>(
    path: string,
    opts: Omit<RequestInit, "body"> & { body?: unknown },
  ): Promise<T> {
    const isMutating = opts.method !== "GET" && opts.method !== "HEAD";
    const headers: Record<string, string> = {
      accept: "application/json",
    };

    if (opts.body != null) {
      headers["content-type"] = "application/json";
    }

    if (isMutating) {
      headers["x-lindev-csrf"] = await ensureCsrfToken();
    }

    const res = await fetch(`${BASE_PATH}${path}`, {
      ...opts,
      credentials: "include",
      headers,
      body: opts.body != null ? JSON.stringify(opts.body) : undefined,
    });

    if (res.status === 401) {
      if (this.onSessionExpired) this.onSessionExpired();
      throw new ApiRequestError("sesión expirada o requerida", 401, "forbidden");
    }
    if (res.status === 403) {
      throw new ApiRequestError("acceso denegado", 403, "forbidden");
    }
    if (!res.ok) {
      let detail: Record<string, unknown> | undefined;
      let kind: ApiError["kind"] = httpStatusToKind(res.status);
      let message = `error ${res.status}`;
      try {
        const body = await res.json() as { error?: string; detail?: Record<string, unknown>; kind?: string };
        kind = body.kind ? (body.kind as ApiError["kind"]) : httpStatusToKind(res.status);
        detail = body.detail;
        message = body.error || message;
      } catch {
        // A non-JSON error still retains its HTTP status.
      }
      throw new ApiRequestError(message, res.status, kind, detail);
    }

    return (await res.json()) as T;
  }

  // ── LinDev AI (always authenticated server API) ──
  async getAiChat(conversationId?: string): Promise<AiHistory> {
    return this.request(`/ai/chat${conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : ""}`, { method: "GET", cache: "no-store" });
  }

  async sendAiChat(input: AiChatInput): Promise<{ ok: boolean; turn: AiTurn }> {
    return this.request("/ai/chat", { method: "POST", body: input });
  }

  // ── Campaigns ──
  async listCampaigns(): Promise<Array<Record<string, unknown>>> {
    const body = await this.request<{ ok: boolean; items: Array<Record<string, unknown>>; source: string[] }>("/campaigns", { method: "GET" });
    return body.items;
  }

  async createCampaign(input: Record<string, unknown>): Promise<{ id: string; source: string }> {
    const body = await this.request<{ ok: boolean; id: string; source: string }>("/campaigns", {
      method: "POST",
      body: input,
    });
    return { id: body.id, source: body.source };
  }

  async getCampaign(id: string): Promise<{ record: Record<string, unknown>; source: string }> {
    const body = await this.request<{ ok: boolean; record: Record<string, unknown>; source: string }>(`/campaigns/${encodeURIComponent(id)}`, { method: "GET" });
    return { record: body.record, source: body.source };
  }

  async updateCampaign(id: string, input: Record<string, unknown>): Promise<void> {
    await this.request<{ ok: boolean; id: string }>(`/campaigns/${encodeURIComponent(id)}`, { method: "PUT", body: input });
  }

  async deleteCampaign(id: string, confirmDependents = false): Promise<void> {
    const sep = confirmDependents ? "?confirm=1" : "";
    await this.request<{ ok: boolean; id: string; deleted: boolean }>(`/campaigns/${encodeURIComponent(id)}${sep}`, { method: "DELETE" });
  }

  // ── Contents ──
  async listContents(): Promise<Array<Record<string, unknown>>> {
    const body = await this.request<{ ok: boolean; items: Array<Record<string, unknown>>; source: string[] }>("/contents", { method: "GET" });
    return body.items;
  }

  async createContent(input: Record<string, unknown>): Promise<{ id: string; source: string }> {
    const body = await this.request<{ ok: boolean; id: string; source: string }>("/contents", {
      method: "POST",
      body: input,
    });
    return { id: body.id, source: body.source };
  }

  async getContent(id: string): Promise<{ record: Record<string, unknown>; source: string }> {
    const body = await this.request<{ ok: boolean; record: Record<string, unknown>; source: string }>(`/contents/${encodeURIComponent(id)}`, { method: "GET" });
    return { record: body.record, source: body.source };
  }

  async updateContent(id: string, input: Record<string, unknown>): Promise<void> {
    await this.request<{ ok: boolean; id: string }>(`/contents/${encodeURIComponent(id)}`, { method: "PUT", body: input });
  }

  async deleteContent(id: string): Promise<void> {
    await this.request<{ ok: boolean; id: string; deleted: boolean }>(`/contents/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  // ── Designs ──
  async listDesigns(): Promise<Array<Record<string, unknown>>> {
    const body = await this.request<{ ok: boolean; items: Array<Record<string, unknown>>; source: string[] }>("/designs", { method: "GET" });
    return body.items;
  }

  async createDesign(input: Record<string, unknown>): Promise<{ id: string; source: string }> {
    const body = await this.request<{ ok: boolean; id: string; source: string }>("/designs", {
      method: "POST",
      body: input,
    });
    return { id: body.id, source: body.source };
  }

  async getDesign(id: string): Promise<{ record: Record<string, unknown>; source: string }> {
    const body = await this.request<{ ok: boolean; record: Record<string, unknown>; source: string }>(`/designs/${encodeURIComponent(id)}`, { method: "GET" });
    return { record: body.record, source: body.source };
  }

  async updateDesign(id: string, input: Record<string, unknown>): Promise<void> {
    await this.request<{ ok: boolean; id: string }>(`/designs/${encodeURIComponent(id)}`, { method: "PUT", body: input });
  }

  async deleteDesign(id: string, confirmDependents = false): Promise<void> {
    const sep = confirmDependents ? "?confirm=1" : "";
    await this.request<{ ok: boolean; id: string; deleted: boolean }>(`/designs/${encodeURIComponent(id)}${sep}`, { method: "DELETE" });
  }

  // ── History ──
  async listHistory(): Promise<Array<{ format: string; familyId: string; timestamp: number }>> {
    const body = await this.request<{ ok: boolean; entries: Array<{ record: { format: string; familyId: string; timestamp: number }; source: string }> }>("/history", { method: "GET" });
    return body.entries.map((e) => e.record);
  }

  async appendHistory(entry: { format: string; familyId: string; timestamp: number }): Promise<{ ok: boolean; created: boolean }> {
    const body = await this.request<{ ok: boolean; created: boolean }>("/history", { method: "POST", body: entry });
    return { ok: body.ok, created: body.created };
  }

  async clearHistory(confirm = false): Promise<void> {
    await this.request<{ ok: boolean; cleared: boolean }>("/history/clear", { method: "POST", body: { confirm } });
  }

  // ── Summary ──
  async getSummary(): Promise<Record<string, unknown>> {
    const body = await this.request<{ ok: boolean; [key: string]: unknown }>("/summary", { method: "GET" });
    return body;
  }

  // ── Integrity ──
  async getIntegrity(): Promise<{ ok: boolean; issues: Array<unknown>; clean: boolean }> {
    const body = await this.request<{ ok: boolean; issues: Array<unknown>; clean: boolean }>("/integrity", { method: "GET" });
    return body;
  }

  // ── Export / Import ──
  async exportBackup(): Promise<{ ok: boolean; backup: Record<string, unknown> }> {
    const body = await this.request<{ ok: boolean; backup: Record<string, unknown> }>("/export", { method: "GET" });
    return body;
  }

  async importBackup(file: unknown, mode: "dry-run" | "apply" = "dry-run", allowOverwrite = false, confirmConflicts = false): Promise<{
    ok: boolean;
    mode: string;
    imported: number;
    perKey: Array<{ key: string; inserted: number; identical: number; conflicts: number; overwritten: number; total: number }>;
  }> {
    const body = await this.request<{
      ok: boolean;
      mode: string;
      imported: number;
      perKey: Array<{ key: string; inserted: number; identical: number; conflicts: number; overwritten: number; total: number }>;
    }>("/import", {
      method: "POST",
      body: { file, mode, allowOverwrite, confirmConflicts },
    });
    return body;
  }

  async whoami(): Promise<{ ok: boolean; id: string; login: string; signedInAt: string; expiresAt: string }> {
    const res = await fetch("/api/whoami", {
      method: "GET",
      credentials: "include",
      headers: { accept: "application/json" },
    });
    if (!res.ok) throw new ApiRequestError("sesión requerida", res.status, httpStatusToKind(res.status));
    return (await res.json()) as { ok: boolean; id: string; login: string; signedInAt: string; expiresAt: string };
  }
}

export const apiClient = new ApiClient();
