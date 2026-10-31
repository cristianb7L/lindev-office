"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  RefreshCw,
  Camera as Instagram,
  Share2,
  Clock,
  Target,
  AlertCircle,
  CheckCircle2,
  Plus,
  Trash2,
  Edit2,
  Link,
  Phone,
  Settings,
  Play,
  Pause,
} from "lucide-react";
import type {
  AutoPublishConnection,
  AutoPublishJob,
  AutoPublishContentType,
  AutoPublishPlatform,
  WeeklySchedule,
} from "@/lib/autopublish-storage";
import {
  listAutoPublishConnections,
  startMetaAuthorization,
  validateMetaConnectionToken,
  disconnectMetaPlatform,
  listAutoPublishJobs,
  createAutoPublishJob,
  retryAutoPublishJob,
  cancelAutoPublishJob,
  getWeeklySchedule,
  setWeeklySchedule,
  publishNow, publishTestNow, autoPublishStatus, pendingMetaAccounts, completeMetaConnection, uploadPublishJpeg, getJobEvents, resolvePublishJob,
} from "@/lib/autopublish-storage";

import { apiGetContents, apiRescheduleContent } from "@/lib/api-marketing-storage";
import { apiGetCreativeDesigns } from "@/lib/api-creative-storage";
import { assessScheduledDate, formatSpanishDate, formatLabel, linkConflicts } from "@/lib/autopublish-scheduling";
import { approvedContentOptions } from "@/lib/autopublish-catalogue";
import type { ContentItem } from "@/lib/marketing-storage";
import type { CreativeDesignRecord } from "@/lib/creative-engine/types";
import { renderPublishJpegs } from "@/lib/creative-engine/exporter";

type Tab = "overview" | "connections" | "schedule" | "jobs";

const DAYS: Array<{ key: keyof WeeklySchedule; label: string; short: string }> = [
  { key: "monday", label: "Lunes", short: "Lun" },
  { key: "tuesday", label: "Martes", short: "Mar" },
  { key: "wednesday", label: "Miércoles", short: "Mié" },
  { key: "thursday", label: "Jueves", short: "Jue" },
  { key: "friday", label: "Viernes", short: "Vie" },
  { key: "saturday", label: "Sábado", short: "Sáb" },
  { key: "sunday", label: "Domingo", short: "Dom" },
];

const FORMAT_LABELS: Record<AutoPublishContentType, { label: string; color: string }> = {
  post: { label: "Post", color: "bg-[#00C2FF]/15 border-[#00C2FF]/40 text-[#00C2FF]" },
  carousel: { label: "Carrusel", color: "bg-[#7B2FFF]/15 border-[#7B2FFF]/40 text-[#c4b5fd]" },
  reel: { label: "Reel", color: "bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]" },
  historia: { label: "Historia", color: "bg-[#EC4899]/15 border-[#EC4899]/40 text-[#f472b6]" },
};

const PLATFORM_LABELS: Record<AutoPublishPlatform, { label: string; color: string }> = {
  instagram: { label: "Instagram", color: "bg-[#EC4899]/15 border-[#EC4899]/40 text-[#f472b6]" },
  facebook: { label: "Facebook", color: "bg-[#3B82F6]/15 border-[#3B82F6]/40 text-[#60a5fa]" },
};

const STATUS_LABELS: Record<AutoPublishJob["status"], { label: string; color: string }> = {
  processing: { label: "Procesando", color: "text-blue-300" },
  needs_review: { label: "Revisar en Meta (no reenviar)", color: "text-orange-300" },
  pending: { label: "Pendiente", color: "bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B]" },
  published: { label: "Publicado", color: "bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]" },
  failed: { label: "Fallido", color: "bg-[#EF4444]/15 border-[#EF4444]/40 text-[#EF4444]" },
  skipped: { label: "Omitido", color: "bg-[#6B7280]/15 border-[#6B7280]/40 text-[#9CA3AF]" },
  cancelled: { label: "Cancelado", color: "bg-[#6B7280]/15 border-[#6B7280]/40 text-[#9CA3AF]" },
};

const FORMAT_OPTIONS: readonly AutoPublishContentType[] = ["post", "carousel", "reel", "historia"];


export default function AutoPublishView() {
  const handlePublishTestNow = async () => {
    const ok = window.confirm("Esta acción publicará contenido real en @lindev.ai (IG 17841423623287091).\nJPEG: c01769fe-939a-42df-a6e8-dc861d441d37 (1080x1350).\nCaption:\nLa IA necesita dirección.\n\nDefine el objetivo. Conecta el contexto. Mantén la revisión humana en cada decisión importante.\n\nExploremos tu próximo proyecto\n\n¿Confirmar publicación?");
    if (!ok) return;
    setPublishingTest(true);
    try {
      const job = await createAutoPublishJob({ platform: "instagram", contentType: "post", immediate: true, caption: "La IA necesita dirección.\n\nDefine el objetivo. Conecta el contexto. Mantén la revisión humana en cada decisión importante.\n\nExploremos tu próximo proyecto", connectionId: "instagram_1306868555839171", mediaIds: ["c01769fe-939a-42df-a6e8-dc861d441d37"] } as any);
      const res = await publishTestNow(job.id);
      if (res.job.status === "published" && res.job.metaPostId) setLastAction(`Publicado: ${res.job.metaPostId}`);
      else setLastAction(`No publicado (${res.job.status}): ${res.job.errorMessage ?? "sin detalle"}`);
      await loadJobs();
    } catch (e: any) { setLastAction(e?.message ?? "Error"); }
    finally { setPublishingTest(false); }
  };

  const [tab, setTab] = useState<Tab>("overview");
  const [connections, setConnections] = useState<AutoPublishConnection[]>([]);
  const [jobs, setJobs] = useState<AutoPublishJob[]>([]);
  const [schedule, setScheduleState] = useState<WeeklySchedule | null>(null);
  const [publishingTest, setPublishingTest] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastAction, setLastAction] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Modal states
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [connectPlatform, setConnectPlatform] = useState<AutoPublishPlatform>("instagram");
  const [enabled, setEnabled] = useState(false);
  const [contents, setContents] = useState<ContentItem[]>([]);
  const [designs, setDesigns] = useState<CreativeDesignRecord[]>([]);
  const [selectedContentId, setSelectedContentId] = useState("");
  const [connectionId, setConnectionId] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [ticket, setTicket] = useState("");
  const [pages, setPages] = useState<{ id: string; name: string; instagramAccountId?: string }[]>([]);
  const [eventText, setEventText] = useState("");

  const [showCreateJobModal, setShowCreateJobModal] = useState(false);
  const [newJob, setNewJob] = useState({
    platform: "instagram" as AutoPublishPlatform,
    contentType: "post" as AutoPublishContentType,
    scheduledAt: "",
    caption: "",
  });

  useEffect(() => {
    loadAll();
  }, []);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      await Promise.all([loadConnections(), loadJobs(), loadSchedule()]);
      const status = await autoPublishStatus(); setEnabled(status.enabled);
      // Jobs run in D1: local copies must be explicitly synchronized in Creative Engine.
      const [cloudContents, cloudDesigns] = await Promise.all([apiGetContents(), apiGetCreativeDesigns()]);
      setContents(approvedContentOptions(cloudContents));
      setDesigns(cloudDesigns);
      const pendingTicket = new URL(window.location.href).searchParams.get("meta_ticket");
      if (pendingTicket) { setTicket(pendingTicket); setPages((await pendingMetaAccounts(pendingTicket)).pages); }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cargar AutoPublish");
    } finally {
      setLoading(false);
    }
  };

  const loadConnections = async () => {
    const data = await listAutoPublishConnections();
    setConnections(data);
  };

  const loadJobs = async () => {
    const data = await listAutoPublishJobs();
    setJobs(data);
  };

  const loadSchedule = async () => {
    const data = await getWeeklySchedule();
    setScheduleState(data.schedule);
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const { authorizeUrl } = await startMetaAuthorization({
        platform: connectPlatform,
      });
      // Redirect in the same tab so popup blocking cannot interrupt OAuth.
      window.location.assign(authorizeUrl);
      setLastAction(`Autorización de ${connectPlatform} iniciada. Completa el flujo de Meta.`);
      setShowConnectModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al iniciar autorización de Meta");
    } finally {
      setSaving(false);
    }
  };

  const handleValidateToken = async (connection: AutoPublishConnection) => {
    setError(null);
    try {
      const result = await validateMetaConnectionToken(connection.id, connection.platform);
      if (result.valid) {
        setLastAction(`Token de ${connection.platform} válido hasta ${result.expiresAt ? new Date(result.expiresAt).toLocaleDateString() : "desconocida"}`);
      } else {
        setError(result.error || "Token inválido o expirado");
      }
      await loadConnections();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al validar token");
    }
  };

  const handleDisconnect = async (connection: AutoPublishConnection) => {
    if (!confirm(`¿Desconectar ${connection.platform}? Los trabajos conservarán su historial y requerirán reconexión.`)) return;
    setSaving(true);
    setError(null);
    try {
      await disconnectMetaPlatform(connection.id);
      setLastAction(`${connection.platform} desconectado`);
      await loadConnections();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al desconectar");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSchedule = async () => {
    if (!schedule) return;
    setSaving(true);
    setError(null);
    try {
      const result = await setWeeklySchedule(schedule);
      setScheduleState(result.schedule);
      setLastAction("Calendario semanal guardado");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al guardar calendario");
    } finally {
      setSaving(false);
    }
  };

  const toggleFormat = (day: keyof WeeklySchedule, format: AutoPublishContentType) => {
    if (!schedule) return;
    const current = schedule[day] || [];
    if (current.includes(format)) {
      setScheduleState({ ...schedule, [day]: current.filter((f) => f !== format) });
    } else {
      setScheduleState({ ...schedule, [day]: [...current, format] });
    }
  };

  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const content = contents.find(c => c.id === selectedContentId);
      const design = content ? designs.find(d => d.id === content.designId) : undefined;
      if (content && !design) throw new Error("El contenido necesita un diseño de Creative Engine guardado en D1.");
      if (design && design.status !== "Aprobado") throw new Error(`El contenido está aprobado, pero su diseño vinculado está «${design.status}»; apruébalo en Creative Studio antes de programar.`);
      // Pre-validación con las mismas reglas del Worker; ninguna validación del
      // servidor se desactiva. Solo se reproduce antes de subir JPEGs.
      const assess = assessScheduledDate(newJob.scheduledAt, newJob.contentType, schedule);
      if (!assess.submittable || assess.allowsFormat === false) {
        throw new Error(assess.conflicts.join(" ") || "La fecha no cumple las reglas de AutoPublish.");
      }
      // Si la fecha elegida difiere de la fecha del contenido en D1, se
      // reprograma el MISMO registro (id/designId intactos) antes de crear el
      // trabajo; el servidor exige esta coincidencia.
      let contentState = content;
      if (content && content.scheduledDate !== newJob.scheduledAt) {
        contentState = await apiRescheduleContent(content.id, newJob.scheduledAt);
        setContents(prev => prev.map(c => (c.id === contentState!.id ? contentState! : c)));
      }
      const blobs = design ? await renderPublishJpegs(design) : files;
      if (!blobs.length) throw new Error("Selecciona contenido aprobado o adjunta JPEG reales.");
      const mediaIds: string[] = [];
      for (const blob of blobs) mediaIds.push(await uploadPublishJpeg(blob));
      await createAutoPublishJob({ platform: newJob.platform, contentType: newJob.contentType,
        scheduledDate: newJob.scheduledAt, caption: newJob.caption, connectionId, mediaIds,
        ...(contentState && design ? { contentId: contentState.id, designId: design.id, contentUpdatedAt: contentState.updatedAt, designUpdatedAt: design.updatedAt } : {}),
      });
      setLastAction(`Trabajo de publicación creado para el ${formatSpanishDate(newJob.scheduledAt)}, 12:00 p. m. Bogotá`);
      setShowCreateJobModal(false);
      setNewJob({ platform: "instagram", contentType: "post", scheduledAt: "", caption: "" });
      await loadJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al crear trabajo de publicación");
    } finally {
      setSaving(false);
    }
  };

  const handleRetryJob = async (job: AutoPublishJob) => {
    setSaving(true);
    setError(null);
    try {
      await retryAutoPublishJob(job.id);
      setLastAction(`Trabajo reintentado (intento ${job.retryCount + 1})`);
      await loadJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al reintentar");
    } finally {
      setSaving(false);
    }
  };

  const handleCancelJob = async (job: AutoPublishJob) => {
    setSaving(true);
    setError(null);
    try {
      await cancelAutoPublishJob(job.id);
      setLastAction("Trabajo cancelado");
      await loadJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cancelar");
    } finally {
      setSaving(false);
    }
  };

  const handlePublishNow = async (job: AutoPublishJob) => {
    setSaving(true); setError(null);
    try {
      const result = await publishNow(job.id);
      setLastAction(`Estado: ${STATUS_LABELS[result.job.status].label}`);
      await loadJobs();
    } catch (err) { setError(err instanceof Error ? err.message : "Error al publicar"); }
    finally { setSaving(false); }
  };
  const selectPage = async (pageId: string) => {
    setSaving(true);
    try {
      await completeMetaConnection(ticket, pageId); setPages([]); setTicket("");
      window.history.replaceState({}, "", "/office"); await loadConnections(); setLastAction("Cuenta conectada; revisa y programa el contenido.");
    } catch (err) { setError(err instanceof Error ? err.message : "Error de conexión"); }
    finally { setSaving(false); }
  };

  const pendingCount = jobs.filter((j) => j.status === "pending").length;
  const failedCount = jobs.filter((j) => j.status === "failed").length;
  const publishedCount = jobs.filter((j) => j.status === "published").length;
  const connectedPlatforms = connections.filter((c) => c.connected).length;

  const getStatusBadge = (status: AutoPublishJob["status"]) => {
    const cfg = STATUS_LABELS[status];
    return `px-2 py-0.5 rounded-full text-[10px] font-mono border ${cfg.color}`;
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20">
        <div className="w-8 h-8 border-4 border-[#252552] border-t-[#00C2FF] rounded-full animate-spin"></div>
        <p className="mt-4 text-xs text-[#a5a5cf]">Cargando AutoPublish…</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 font-sans">
      <p className="rounded-lg border border-[#252552] p-3 text-xs text-[#a5a5cf]">
        {enabled ? "Envío habilitado. La ejecución automática requiere cron configurado en Cloudflare." : "Envío real deshabilitado. Puedes preparar la cola sin publicar."}
        {" "}Posts y carruseles: JPEG. Historia: JPEG 9:16 en Instagram Business. Reel y Facebook Stories: no disponibles.
      </p>
      {pages.length > 0 && <div className="p-4 border border-[#252552] rounded-lg text-white"><p>Selecciona la página autorizada:</p>{pages.map(p => <button className="block p-2" disabled={saving} key={p.id} onClick={() => selectPage(p.id)}>{p.name} ({p.id}) {p.instagramAccountId ? `· IG ${p.instagramAccountId}` : ""}</button>)}</div>}
      {eventText && <pre className="text-xs text-[#a5a5cf] whitespace-pre-wrap border border-[#252552] p-3">{eventText}<button className="block p-2" onClick={() => setEventText("")}>Cerrar historial</button></pre>}
      {/* Error */}
      {error && (
        <div className="rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/5 p-4 space-y-2">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-[#EF4444]" />
            <div>
              <p className="text-sm text-[#EF4444] font-medium">Error</p>
              <p className="text-xs text-[#a5a5cf]">{error}</p>
            </div>
            <button
              onClick={() => setError(null)}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded border border-[#00C2FF]/40 bg-[#00C2FF]/10 text-[#00C2FF] text-xs font-medium hover:bg-[#00C2FF]/20 transition-all"
            >
              <RefreshCw className="w-4 h-4" /> Reintentar
            </button>
          </div>
        </div>
      )}

      {/* Success toast */}
      {lastAction && (
        <div className="rounded-xl border border-[#10B981]/30 bg-[#10B981]/5 p-4 space-y-2">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[#10B981]" />
            <div>
              <p className="text-sm text-[#10B981] font-medium">{lastAction}</p>
            </div>
          </div>
          <button
            onClick={() => setLastAction(null)}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded border border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981] text-xs font-medium hover:bg-[#10B981]/20 transition-all"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#252552] pb-4">
        <div>
          <h2 className="text-base font-medium text-white flex items-center gap-2">
            <Share2 className="w-4 h-4 text-[#7B2FFF]" />
            <span>AutoPublish — LinDev AI Studio</span>
          </h2>
          <p className="text-xs text-[#a5a5cf]">
            Publicación automática en Instagram y Facebook. Calendario semanal, cola de trabajos, prevención de duplicados y reintentos seguros.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={loadAll}
            className="p-1.5 rounded-md border border-[#252552] bg-[#101026] hover:bg-[#161638] text-[#a5a5cf] hover:text-white transition-colors"
            title="Actualizar"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 overflow-x-auto border-b border-[#252552]/80 pb-2">
        {[
          { id: "overview" as Tab, label: "Resumen", icon: Target },
          { id: "connections" as Tab, label: "Conexiones", icon: Link },
          { id: "schedule" as Tab, label: "Calendario", icon: Clock },
          { id: "jobs" as Tab, label: "Trabajos", icon: Play },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex shrink-0 items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 transition-all ${
              tab === t.id
                ? "border-[#00C2FF] text-[#00C2FF]"
                : "border-transparent text-[#a5a5cf] hover:text-white"
            }`}
          >
            <t.icon className="w-3.5 h-3.5" />
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {/* Overview Tab */}
      {tab === "overview" && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] text-[#a5a5cf] font-mono">Conexiones activas</p>
                <p className="text-2xl font-medium text-white">{connectedPlatforms}</p>
              </div>
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${connectedPlatforms > 0 ? "bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]" : "bg-[#252552] text-[#71719c]"}`}>
                <Link className="w-5 h-5" />
              </div>
            </div>
            <p className="mt-3 text-xs text-[#71719c]">Instagram y Facebook conectados</p>
          </div>
          <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] text-[#a5a5cf] font-mono">Trabajos pendientes</p>
                <p className="text-2xl font-medium text-white">{pendingCount}</p>
              </div>
              <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B]">
                <Clock className="w-5 h-5" />
              </div>
            </div>
            <p className="mt-3 text-xs text-[#71719c]">Esperando su hora programada</p>
          </div>
          <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] text-[#a5a5cf] font-mono">Publicados hoy</p>
                <p className="text-2xl font-medium text-white">{publishedCount}</p>
              </div>
              <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            </div>
            <p className="mt-3 text-xs text-[#71719c]">En Instagram y Facebook</p>
          </div>
          <div className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] text-[#a5a5cf] font-mono">Trabajos fallidos</p>
                <p className="text-2xl font-medium text-white">{failedCount}</p>
              </div>
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${failedCount > 0 ? "bg-[#EF4444]/15 border-[#EF4444]/40 text-[#EF4444]" : "bg-[#252552] text-[#71719c]"}`}>
                <AlertCircle className="w-5 h-5" />
              </div>
            </div>
            <p className="mt-3 text-xs text-[#71719c]">Revisar causa y disponibilidad de reintento</p>
          </div>
        </div>
      )}

      {/* Connections Tab */}
      {tab === "connections" && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-medium text-white">Conexiones de Meta</h3>
              <p className="text-xs text-[#a5a5cf]">Conecta Instagram y Facebook para habilitar AutoPublish.</p>
            </div>
            <button
              onClick={() => {
                setShowConnectModal(true);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white text-xs font-medium shadow-md hover:opacity-95 transition-all"
            >
              <Plus className="w-4 h-4" />
              <span>Conectar plataforma</span>
            </button>
          </div>

          {connections.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#252552] bg-[#101026]/40 p-12 text-center space-y-4">
              <div className="mx-auto w-12 h-12 rounded-xl bg-[#7B2FFF]/10 border border-[#7B2FFF]/20 flex items-center justify-center text-[#7B2FFF]">
                <Link className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-medium text-white">Sin conexiones de Meta</h3>
                <p className="text-xs text-[#a5a5cf] max-w-md mx-auto">
                  Conecta tu cuenta de Instagram profesional y tu Página de Facebook para comenzar a publicar automáticamente.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {connections.map((conn) => (
                <div
                  key={conn.id}
                  className="rounded-xl border border-[#252552] bg-[#101026]/80 p-5 space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${conn.platform === "instagram" ? "bg-[#EC4899]/20 text-[#f472b6]" : "bg-[#3B82F6]/20 text-[#60a5fa]"}`}>
                        {conn.platform === "instagram" ? <Instagram className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
                      </div>
                      <div>
                        <p className="text-sm font-medium text-white flex items-center gap-1">
                          <span className={`w-2 h-2 rounded-full ${conn.connected ? "bg-[#10B981]" : "bg-[#EF4444]"}`} />
                          {conn.platform === "instagram" ? "Instagram" : "Facebook"}
                        </p>
                        <p className="text-[10px] text-[#71719c] font-mono">
                          {conn.pageId || conn.instagramAccountId || "ID pendiente"}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleValidateToken(conn)}
                        className="p-1.5 rounded border border-[#252552] text-[#a5a5cf] hover:text-[#00C2FF] hover:border-[#00C2FF]/50 transition-colors"
                        title="Validar token"
                      >
                        <RefreshCw className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => handleDisconnect(conn)}
                        className="p-1.5 rounded border border-[#252552] text-[#71719c] hover:text-[#EF4444] transition-colors"
                        title="Desconectar"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[#a5a5cf]">Estado</span>
                      <span className={conn.connected ? "px-2 py-0.5 rounded bg-[#10B981]/15 text-[#10B981] border-[#10B981]/40" : "px-2 py-0.5 rounded bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/40"}>
                        {conn.connected ? "Conectado" : "Desconectado"}
                      </span>
                    </div>
                    {conn.expiresAt && (
                      <div className="flex items-center justify-between">
                        <span className="text-[#a5a5cf]">Expira</span>
                        <span className={`text-white ${conn.tokenExpiresSoon ? "text-[#EF4444] font-medium" : ""}`}>
                          {new Date(conn.expiresAt).toLocaleDateString()}
                          {conn.tokenExpiresSoon && " (próximo)"}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between">
                      <span className="text-[#a5a5cf]">Alcances</span>
                      <span className="text-white text-[10px] font-mono">{conn.scopes.join(", ") || "ninguno"}</span>
                    </div>
                  </div>

                  {!conn.connected && (
                    <button
                      onClick={() => {
                        setConnectPlatform(conn.platform);
                        setShowConnectModal(true);
                      }}
                      className="w-full py-1.5 rounded-lg border border-[#00C2FF]/40 bg-[#00C2FF]/10 text-[#00C2FF] text-xs font-medium hover:bg-[#00C2FF]/20 transition-all"
                    >
                      Volver a conectar
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Connect Modal */}
          {showConnectModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
              <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-[#252552] bg-[#0E0E22] p-6 shadow-2xl space-y-5">
                <div className="flex items-center justify-between border-b border-[#252552] pb-3">
                  <h3 className="text-base font-medium text-white">Conectar {connectPlatform === "instagram" ? "Instagram" : "Facebook"}</h3>
                  <button
                    onClick={() => setShowConnectModal(false)}
                    className="text-[#a5a5cf] hover:text-white text-xs"
                  >
                    Cerrar
                  </button>
                </div>
                <form onSubmit={handleConnect} className="space-y-4 text-xs">
                  <p>Autoriza los permisos en Meta y selecciona la página que deseas conectar. La aplicación y el callback se configuran en el servidor.</p>
                  <div className="space-y-2">
                    <span className="text-[10px] uppercase tracking-wider text-[#71719c]">Plataforma</span>
                    <div className="grid grid-cols-2 gap-2">
                      {(["instagram", "facebook"] as const).map((p) => {
                        const active = connectPlatform === p;
                        return (
                          <button
                            type="button"
                            key={p}
                            onClick={() => setConnectPlatform(p)}
                            className={`flex items-center justify-center gap-2 py-2.5 rounded-lg border text-xs font-medium transition-all ${active ? "border-[#7B2FFF]/60 bg-[#7B2FFF]/15 text-white" : "border-[#252552] text-[#a5a5cf] hover:text-white"}`}
                          >
                            {p === "instagram" ? <Instagram className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
                            <span>{p === "instagram" ? "Instagram" : "Facebook"}</span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[10px] text-[#71719c]">
                      {connectPlatform === "instagram"
                        ? "Página autorizada con su cuenta profesional de Instagram vinculada."
                        : "Página de Facebook autorizada; publicación en el feed de la página."}
                    </p>
                  </div>
                  <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#252552]">
                    <button
                      type="button"
                      onClick={() => setShowConnectModal(false)}
                      className="px-4 py-2 rounded-lg border border-[#252552] text-[#a5a5cf] hover:text-white"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white font-medium shadow-md disabled:opacity-50"
                    >
                      {saving ? "Conectando…" : "Autorizar en Meta"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Schedule Tab */}
      {tab === "schedule" && (
        <div className="space-y-6">
          <div>
            <h3 className="text-sm font-medium text-white">Calendario semanal de publicación</h3>
            <p className="text-xs text-[#a5a5cf]">
              Hora fija: 12:00 p. m. Bogotá (17:00 UTC). Define los formatos permitidos por día y prepara los trabajos. Este calendario no genera contenido ni activa el cron.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            {DAYS.map((day) => {
              const current = schedule?.[day.key] || [];
              return (
                <div key={day.key} className="rounded-xl border border-[#252552] bg-[#101026]/80 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-white">{day.label}</span>
                    <span className="text-[10px] font-mono text-[#71719c]">12:00</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {FORMAT_OPTIONS.map((fmt) => {
                      const active = current.includes(fmt);
                      const cfg = FORMAT_LABELS[fmt];
                      return (
                        <button
                          key={fmt}
                          onClick={() => toggleFormat(day.key, fmt)}
                          className={`px-2 py-1 rounded text-[10px] font-medium transition-all ${
                            active
                              ? cfg.color
                              : "border-[#252552] bg-[#0E0E22] text-[#71719c] hover:border-[#00C2FF]/50"
                          }`}
                        >
                          {cfg.label}
                        </button>
                      );
                    })}
                  </div>
                  {current.length === 0 && (
                    <p className="text-[10px] text-[#71719c] italic">Sin publicaciones</p>
                  )}
                </div>
              );
            })}
          </div>

          <div className="pt-4 border-t border-[#252552]">
            <button
              onClick={handleSaveSchedule}
              disabled={saving}
              className="w-full py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white font-medium shadow-md disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? "Guardando…" : "Guardar calendario semanal"}
            </button>
          </div>
        </div>
      )}

      {/* Jobs Tab */}
      {tab === "jobs" && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-medium text-white">Cola de publicaciones</h3>
              <p className="text-xs text-[#a5a5cf]">Todos los trabajos programados, con estados, reintentos y prevención de duplicados.</p>
            </div>
            <button
              onClick={() => setShowCreateJobModal(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white text-xs font-medium shadow-md hover:opacity-95 transition-all"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo trabajo</span>
            </button>
            <button
              onClick={handlePublishTestNow}
              disabled={publishingTest}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#EF4444] text-white text-xs font-medium shadow-md hover:opacity-95 transition-all disabled:opacity-50"
            >
              <Play className="w-4 h-4" />
              <span>{publishingTest ? "Publicando…" : "Publicar prueba ahora"}</span>
            </button>
          </div>

          {jobs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#252552] bg-[#101026]/40 p-12 text-center space-y-4">
              <div className="mx-auto w-12 h-12 rounded-xl bg-[#7B2FFF]/10 border border-[#7B2FFF]/20 flex items-center justify-center text-[#7B2FFF]">
                <Play className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-medium text-white">Sin trabajos programados</h3>
                <p className="text-xs text-[#a5a5cf] max-w-md mx-auto">
                  Crea un trabajo con contenido aprobado y archivos preparados. El calendario semanal define qué formatos puedes programar.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {jobs.map((job) => {
                const cfg = STATUS_LABELS[job.status];
                const pCfg = PLATFORM_LABELS[job.platform];
                const fCfg = FORMAT_LABELS[job.contentType];
                return (
                  <div
                    key={job.id}
                    className="rounded-xl border border-[#252552] bg-[#101026]/80 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${job.platform === "instagram" ? "bg-[#EC4899]/20 text-[#f472b6]" : "bg-[#3B82F6]/20 text-[#60a5fa]"}`}>
                          {job.platform === "instagram" ? <Instagram className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
                        </div>
                        <div className="flex items-center gap-1">
                          <span className="text-sm font-medium text-white">{job.contentType}</span>
                          <span className={`px-1.5 py-0 rounded text-[10px] ${pCfg.color}`}>{job.platform}</span>
                        </div>
                      </div>
                      <span className={getStatusBadge(job.status)}>{job.status}</span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] font-mono text-[#71719c]">
                      <div className="flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>{new Date(job.scheduledAt).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short", timeZone: "America/Bogota" })}</span>
                      </div>
                      {job.metaPostId && (
                        <div className="flex items-center gap-1">
                          <Link className="w-3 h-3" />
                          <a
                            href={`https://${job.platform}.com/${job.metaPostId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#00C2FF] hover:underline"
                          >
                            Ver en {job.platform}
                          </a>
                        </div>
                      )}
                    </div>

                    {job.caption && (
                      <p className="text-sm text-[#a5a5cf] line-clamp-2">{job.caption}</p>
                    )}

                    <div className="flex items-center gap-2 pt-3 border-t border-[#252552]">
                      {job.status === "pending" && (
                        <>
                          <button
                            onClick={() => handlePublishNow(job)}
                            disabled={saving || !enabled || Date.parse(job.scheduledAt) > Date.now()}
                            className="flex-1 py-1.5 rounded-lg border border-[#00C2FF]/40 bg-[#00C2FF]/10 text-[#00C2FF] text-xs font-medium hover:bg-[#00C2FF]/20 disabled:opacity-50 transition-colors"
                          >
                            Publicar ahora
                          </button>
                          <button
                            onClick={() => {
                              setNewJob({
                                platform: job.platform,
                                contentType: job.contentType,
                                scheduledAt: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
                                caption: job.caption || "",
                              });
                              setShowCreateJobModal(true);
                            }}
                            className="flex-1 py-1.5 rounded-lg border border-[#7B2FFF]/40 bg-[#7B2FFF]/10 text-[#c4b5fd] text-xs font-medium hover:bg-[#7B2FFF]/20 disabled:opacity-50 transition-colors"
                            disabled={saving}
                          >
                            Duplicar
                          </button>
                        </>
                      )}
                      {job.status === "needs_review" && <>
                        <button className="text-xs text-orange-300 p-2" disabled={saving} onClick={async () => {
                          const metaPostId = prompt("Comprueba la publicación en Meta e introduce su ID numérico:");
                          if (!metaPostId) return; setSaving(true);
                          try { await resolvePublishJob(job.id, "published", metaPostId); await loadJobs(); }
                          catch (err) { setError(err instanceof Error ? err.message : "No se pudo resolver"); } finally { setSaving(false); }
                        }}>Confirmar publicada</button>
                        <button className="text-xs text-orange-300 p-2" disabled={saving} onClick={async () => {
                          if (!confirm("¿Comprobaste en Meta que NO se publicó? Confirmar autoriza otro intento y puede duplicarla si ya existe.")) return;
                          setSaving(true); try { await resolvePublishJob(job.id, "not_published"); await loadJobs(); }
                          catch (err) { setError(err instanceof Error ? err.message : "No se pudo resolver"); } finally { setSaving(false); }
                        }}>Confirmar no publicada</button>
                      </>}
                      {job.status === "failed" && job.retryable && (
                        <button
                          onClick={() => handleRetryJob(job)}
                          disabled={saving || job.retryCount >= job.maxRetries}
                          className="flex-1 py-1.5 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 text-[#EF4444] text-xs font-medium hover:bg-[#EF4444]/20 disabled:opacity-50 transition-colors"
                          title={job.retryCount >= job.maxRetries ? "Reintentos agotados" : "Reintentar publicación"}
                        >
                          {job.retryCount >= job.maxRetries ? "Sin reintentos" : `Reintentar (${job.retryCount}/${job.maxRetries})`}
                        </button>
                      )}
                      {(job.status === "pending" || job.status === "failed") && (
                        <button
                          onClick={() => handleCancelJob(job)}
                          disabled={saving}
                          className="py-1.5 rounded-lg border border-[#252552] text-[#71719c] hover:text-[#EF4444] text-xs transition-colors disabled:opacity-50"
                          title="Cancelar trabajo"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    <button className="text-xs text-[#a5a5cf] p-2" onClick={async () => {
                      try { const { events } = await getJobEvents(job.id); setEventText(events.length ? events.map(e => `${new Date(e.created_at).toLocaleString("es-CO", { timeZone: "America/Bogota" })} ${e.status}: ${e.detail}`).join("\n") : "Sin intentos de publicación"); }
                      catch (err) { setError(err instanceof Error ? err.message : "No se pudo cargar historial"); }
                    }}>Ver historial</button>
                    {job.errorMessage && (
                      <div className="mt-2 rounded-lg border border-[#EF4444]/30 bg-[#EF4444]/5 p-3">
                        <p className="text-[10px] text-[#EF4444] font-mono">{job.errorMessage}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Create Job Modal */}
      {showCreateJobModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-[#252552] bg-[#0E0E22] p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-[#252552] pb-3">
              <h3 className="text-base font-medium text-white">Nuevo trabajo de publicación</h3>
              <button
                onClick={() => setShowCreateJobModal(false)}
                className="text-[#a5a5cf] hover:text-white text-xs"
              >
                Cerrar
              </button>
            </div>
            <form onSubmit={handleCreateJob} className="space-y-4 text-xs">
              <div>
                <label className="block text-[#a5a5cf] mb-1">Contenido aprobado en Marketing Studio (D1)</label>
                <p className="mb-2 text-xs text-[#a5a5cf]">Si tu pieza solo existe en este navegador, usa «Sincronizar copia local con D1» en Creative Engine antes de seleccionarla.</p>
                <select className="w-full bg-[#101026] text-white p-2" value={selectedContentId} onChange={e => {
                  setSelectedContentId(e.target.value); const c = contents.find(c => c.id === e.target.value);
                  if (c) setNewJob({ ...newJob, caption: c.caption, contentType: c.format === "carrusel" ? "carousel" : c.format as AutoPublishContentType, scheduledAt: c.scheduledDate });
                }}><option value="">JPEG manual</option>{contents.map(c => <option key={c.id} value={c.id}>{c.title} · {c.scheduledDate}</option>)}</select>
              </div>
              <div><label className="block text-[#a5a5cf] mb-1">Cuenta de destino</label>
                <select required className="w-full bg-[#101026] text-white p-2" value={connectionId} onChange={e => setConnectionId(e.target.value)}>
                  <option value="">Selecciona una cuenta</option>{connections.filter(c => c.platform === newJob.platform && c.connected).map(c => <option key={c.id} value={c.id}>{c.platform} · {c.instagramAccountId || c.pageId}</option>)}
                </select></div>
              {!selectedContentId && <div><label className="block text-[#a5a5cf] mb-1">Archivos JPEG (máximo 900 KB cada uno)</label><input type="file" accept="image/jpeg" multiple onChange={e => setFiles(Array.from(e.target.files || []))} /></div>}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[#a5a5cf] mb-1 font-mono">PLATAFORMA</label>
                  <select
                    value={newJob.platform}
                    onChange={(e) => setNewJob({ ...newJob, platform: e.target.value as AutoPublishPlatform })}
                    className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white focus:border-[#00C2FF] focus:outline-none"
                  >
                    <option value="instagram">Instagram</option>
                    <option value="facebook">Facebook</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[#a5a5cf] mb-1 font-mono">FORMATO</label>
                  <select
                    value={newJob.contentType}
                    onChange={(e) => setNewJob({ ...newJob, contentType: e.target.value as AutoPublishContentType })}
                    className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white focus:border-[#00C2FF] focus:outline-none"
                  >
                    <option value="post">Post</option>
                    <option value="carousel">Carrusel</option>
                    <option value="reel" disabled>Reel — requiere MP4, no disponible</option>
                    <option value="historia" disabled={newJob.platform === "facebook"}>Historia JPEG — Instagram Business</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">FECHA — 12:00 P. M. BOGOTÁ</label>
                <input
                  type="date"
                  required
                  value={newJob.scheduledAt}
                  onChange={(e) => setNewJob({ ...newJob, scheduledAt: e.target.value })}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white font-mono focus:border-[#00C2FF] focus:outline-none"
                />
                {(() => {
                  const content = contents.find(c => c.id === selectedContentId);
                  const assess = assessScheduledDate(newJob.scheduledAt, newJob.contentType, schedule);
                  const conflicts = [...assess.conflicts, ...linkConflicts(newJob.scheduledAt, content, assess)];
                  if (content && newJob.caption.trim() !== content.caption.trim()) {
                    conflicts.push("El texto/editado difiere del caption aprobado en Marketing Studio; el servidor exige que coincida. Restaura el texto original (borra y vuelve a seleccionar el contenido) o reprograma solo la fecha.");
                  }
                  return (
                    <div className="mt-2 space-y-1.5" role="status">
                      <p className="text-[11px] text-[#a5a5cf]">
                        {assess.valid
                          ? <>Entrega efectiva: <span className="text-white">{formatSpanishDate(newJob.scheduledAt)}, 12:00 p. m. Bogotá</span> — {assess.future ? "dentro de la ventana de 90 días" : "fecha pasada o de hoy en Bogotá"}. Hora fija 12:00; no se puede cambiar la hora.</>
                          : "Ingresa una fecha para ver la entrega efectiva (12:00 p. m. Bogotá) y los conflictos antes de enviar."}
                      </p>
                      {conflicts.length > 0 && (
                        <ul className="list-none space-y-1">
                          {conflicts.map((message) => (
                            <li key={message} className={`flex items-start gap-2 rounded border p-2 text-[11px] ${(assess.submittable && assess.allowsFormat !== false) ? "border-[#F59E0B]/40 bg-[#F59E0B]/5 text-[#F6D68D]" : "border-[#EF4444]/40 bg-[#EF4444]/5 text-[#F3B1B1]"}`}>
                              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {message}
                            </li>
                          ))}
                        </ul>
                      )}
                      {assess.valid && assess.future && assess.within90 && assess.allowsFormat === true && conflicts.length === 0 && (
                        <p className="text-[11px] text-[#10B981]">✓ La fecha cumple la ventana de 90 días y el calendario semanal del {formatLabel(newJob.contentType)} en {formatSpanishDate(newJob.scheduledAt).split(",")[0]}.</p>
                      )}
                    </div>
                  );
                })()}
              </div>
              <div>
                <label className="block text-[#a5a5cf] mb-1 font-mono">CAPTION / TEXTO</label>
                <textarea
                  rows={3}
                  required
                  placeholder="Texto persuasivo sin hashtags, con CTA para captar clientes."
                  value={newJob.caption}
                  onChange={(e) => setNewJob({ ...newJob, caption: e.target.value })}
                  className="w-full rounded-lg border border-[#252552] bg-[#101026] px-3 py-2 text-white focus:border-[#00C2FF] focus:outline-none"
                />
              </div>
              <p className="text-[10px] text-[#71719c]">
                Los archivos se preparan y guardan ahora. El Worker podrá enviarlos a las 12:00 Bogotá después de habilitar el envío y el cron. Reels no disponibles: Creative Engine exporta fotogramas, no video.
              </p>
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#252552]">
                <button
                  type="button"
                  onClick={() => setShowCreateJobModal(false)}
                  className="px-4 py-2 rounded-lg border border-[#252552] text-[#a5a5cf] hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white font-medium shadow-md disabled:opacity-50"
                >
                  {saving ? "Creando…" : "Crear trabajo"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
