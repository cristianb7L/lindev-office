"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { AI_DEPARTMENTS, AI_LIMITS, type AiDepartment, type AiHistory, type AiStatus, type AiTurn, type ReasoningEffort } from "@office/shared/ai";
import { apiClient, ApiRequestError } from "@/lib/api-client";
import { Bot, Send, Plus, LoaderCircle } from "lucide-react";

function errorMessage(error: unknown) {
  if (error instanceof ApiRequestError) {
    if (error.status === 401) return "Sesión requerida o expirada. Inicia sesión para usar LinDev AI.";
    if (error.status === 404) return "La API de LinDev AI no está disponible en este servidor. Inicia Office con el Worker local.";
    return error.message;
  }
  return "No se pudo acceder a LinDev AI. Comprueba la conexión y que Office se sirve desde el Worker.";
}

const field = "w-full rounded-lg border border-[#353560] bg-[#11112a] px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-[#00C2FF] disabled:opacity-50";

export default function LinDevAiView() {
  const [conversationId, setConversationId] = useState("");
  const [conversations, setConversations] = useState<AiHistory["conversations"]>([]);
  const [turns, setTurns] = useState<AiTurn[]>([]);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [message, setMessage] = useState("");
  const [effort, setEffort] = useState<ReasoningEffort>("none");
  const [department, setDepartment] = useState<AiDepartment>("Marketing");
  const [context, setContext] = useState("");
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const busy = useRef(false);
  const sequence = useRef(0);
  const end = useRef<HTMLDivElement>(null);

  async function load(id?: string, preserveDraft = false) {
    const seq = ++sequence.current;
    setLoading(true); setError("");
    try {
      let data = await apiClient.getAiChat(id);
      const selected = id ?? data.conversations[0]?.id ?? crypto.randomUUID();
      if (!id && data.conversations.length) data = await apiClient.getAiChat(selected);
      if (seq !== sequence.current) return;
      setStatus(data.status); setConversations(data.conversations); setTurns(data.turns);
      setConversationId(selected); setBlocked(false);
      if (!preserveDraft) { setContext(""); setConsent(false); setMessage(""); }
    } catch (err) {
      if (seq === sequence.current) { setError(errorMessage(err)); setBlocked(true); }
    } finally { if (seq === sequence.current) setLoading(false); }
  }

  useEffect(() => {
    void load();
    return () => { sequence.current += 1; };
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [turns, pending]);
  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setInterval(() => setCooldown(n => Math.max(0, n - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown > 0]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy.current || loading || blocked || cooldown || !status?.ready || !message.trim()) return;
    busy.current = true;
    const seq = sequence.current;
    setSending(true); setPending(message.trim()); setError("");
    // The current closure retains this send's permission; every new send needs a new check.
    setConsent(false);
    try {
      const result = await apiClient.sendAiChat({
        conversationId, requestId: crypto.randomUUID(), message: message.trim(), effort,
        ...(consent && context.trim() ? { context: { department, text: context.trim(), consent: true as const } } : {}),
      });
      if (seq !== sequence.current) return;
      setTurns(previous => [...previous, result.turn].slice(-AI_LIMITS.historyTurns)); setMessage("");
      setConversations(previous => [{ id: conversationId, title: `Conversación ${conversationId.slice(0, 8)}` }, ...previous.filter(c => c.id !== conversationId)].slice(0, 50));
    } catch (err) {
      if (seq !== sequence.current) return;
      setError(errorMessage(err));
      if (err instanceof ApiRequestError && ["ai_invalid_key", "ai_balance", "ai_configuration"].includes(String(err.detail?.code))) setBlocked(true);
    } finally {
      busy.current = false;
      if (seq === sequence.current) { setSending(false); setPending(""); setCooldown(12); }
    }
  }

  const disabled = loading || sending;
  return (
    <section className="flex h-full flex-col overflow-y-auto bg-[#0b0b20] p-4 text-slate-200 select-text sm:p-6">
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div><h1 className="flex items-center gap-2 text-xl font-semibold"><Bot className="text-[#00C2FF]" /> LinDev AI</h1>
            <p className="mt-1 text-sm text-slate-400">DeepSeek V4.1 Flash 1017 · Solo lectura</p></div>
          <button type="button" disabled={disabled} onClick={() => void load(crypto.randomUUID())} className="flex items-center gap-2 rounded-lg border border-[#353560] px-3 py-2 text-sm disabled:opacity-50"><Plus size={16} /> Nueva conversación</button>
        </header>
        <p className="text-sm text-slate-400">Tus mensajes se envían a DeepSeek desde el servidor. No se leen departamentos ni se ejecutan acciones automáticamente. El historial se guarda en D1, también al usar el Worker local.</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-48 flex-1 text-sm">Historial
            <select aria-label="Conversación" className={`${field} mt-1`} value={conversationId} disabled={disabled} onChange={e => void load(e.target.value)}>
              {!conversations.some(c => c.id === conversationId) && <option value={conversationId}>Nueva conversación</option>}
              {conversations.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select></label>
          <label className="min-w-48 flex-1 text-sm">Esfuerzo de razonamiento
            <select className={`${field} mt-1`} value={effort} disabled={disabled} onChange={e => setEffort(e.target.value as ReasoningEffort)}>
              <option value="none">Rápido (none)</option><option value="high">Avanzado (high)</option><option value="max">Máximo (max)</option>
            </select></label>
        </div>
        <details className="rounded-xl border border-[#303052] p-3">
          <summary className="cursor-pointer text-sm">Contexto opcional por departamento</summary>
          <div className="mt-3 space-y-3">
            <label className="block text-sm">Departamento<select className={`${field} mt-1`} value={department} disabled={disabled} onChange={e => { setDepartment(e.target.value as AiDepartment); setConsent(false); }}>
              {AI_DEPARTMENTS.map(d => <option key={d}>{d}</option>)}
            </select></label>
            <label className="block text-sm">Texto que deseas compartir<textarea className={`${field} mt-1`} rows={3} maxLength={AI_LIMITS.contextChars} value={context} disabled={disabled} onChange={e => { setContext(e.target.value); setConsent(false); }} placeholder="Pega únicamente la información que autorizas compartir." /></label>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={consent} disabled={disabled || !context.trim()} onChange={e => setConsent(e.target.checked)} /> Autorizo enviar este texto a DeepSeek con el próximo mensaje. No autorizo acceso al resto del departamento.</label>
            <p className="text-xs text-slate-400">El permiso se desmarca tras cada envío. Las respuestas previas pueden contener información derivada del contexto; inicia otra conversación para excluirlas.</p>
          </div>
        </details>
        {status && <div className="flex flex-wrap gap-2 text-sm"><p role="status" className={status.ready ? "text-slate-400" : "text-amber-300"}>{status.message}</p>
          <button type="button" className="text-cyan-300 underline" disabled={disabled} onClick={() => void load(conversationId || undefined, true)}>Actualizar estado</button></div>}
        {error && <div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">{error}
          <div className="mt-2 flex gap-3">{error.includes("Sesión") && <a className="underline" href="/api/auth/login?next=/office">Iniciar sesión</a>}
            <button type="button" disabled={disabled} className="underline" onClick={() => void load(conversationId || undefined, true)}>Revisar estado e historial</button></div>
        </div>}
        <div role="log" aria-label="Mensajes del chat" aria-live="polite" aria-busy={disabled} className="min-h-48 flex-1 space-y-4 rounded-xl border border-[#252552] bg-[#101027] p-4">
          {loading && <p className="text-sm text-slate-400">Cargando historial…</p>}
          {!loading && !turns.length && !pending && <p className="text-sm text-slate-400">Escribe tu primera consulta. Solo aparecerán respuestas recibidas de DeepSeek.</p>}
          {turns.map(turn => <div key={turn.id} className="space-y-3">
            <article className="ml-6 rounded-lg bg-[#25254a] p-3"><h2 className="mb-1 text-xs text-cyan-300">Tú</h2><p className="whitespace-pre-wrap break-words text-sm">{turn.message}</p></article>
            <article className="mr-6 rounded-lg border border-[#353560] p-3"><h2 className="mb-1 text-xs text-violet-300">LinDev AI · {turn.effort}{turn.department ? ` · contexto ${turn.department}` : ""}</h2><p className="whitespace-pre-wrap break-words text-sm">{turn.answer}</p>
              <p className="mt-2 text-xs text-slate-400">Tokens: {turn.usage.promptTokens} entrada · {turn.usage.completionTokens} salida{turn.truncated ? " · Respuesta cortada por el límite de tokens." : ""}</p></article>
          </div>)}
          {pending && <><p className="whitespace-pre-wrap break-words text-sm">Tú: {pending}</p><p className="flex items-center gap-2 text-sm text-cyan-300"><LoaderCircle size={16} className="animate-spin" /> Esperando respuesta de DeepSeek…</p></>}
          <div ref={end} />
        </div>
        <form onSubmit={send} className="space-y-2">
          <label className="block text-sm">Mensaje<textarea className={`${field} mt-1`} rows={3} maxLength={AI_LIMITS.messageChars} value={message} onChange={e => setMessage(e.target.value)} disabled={disabled} placeholder="¿En qué puedo ayudarte?" /></label>
          <div className="flex items-center justify-between gap-3"><p className="text-xs text-slate-400">{message.length}/4000 · Hasta {AI_LIMITS.outputTokens[effort]} tokens de salida, incluido razonamiento.</p>
            <button type="submit" disabled={disabled || blocked || !status?.ready || !message.trim() || cooldown > 0} className="flex items-center gap-2 rounded-lg bg-[#6631cb] px-4 py-2 text-sm text-white disabled:opacity-40"><Send size={16} />{sending ? "Enviando…" : cooldown ? `Espera ${cooldown}s` : "Enviar"}</button></div>
          <p className="text-xs text-slate-500">Últimos 10 turnos por conversación; el contexto se acorta si excede 24 KB. Cupo diario: 100.000 unidades conservadoras de tokens y 50 intentos. Máximo puede consumir más tokens. No hay reintentos automáticos.</p>
        </form>
      </div>
    </section>
  );
}
