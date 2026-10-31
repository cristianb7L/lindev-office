"use client";

import { useStorageMode } from "@/lib/use-storage-mode";

import { memo, useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, Check, Download, Pause, Play, Save, Send, Sparkles } from "lucide-react";
import { creativeDirector } from "@/lib/creative-engine/director";
import { getFamiliesByFormat, getFamilyById } from "@/lib/creative-engine/families";
import { getCreativeDesigns, getStorageMode, saveCreativeDesign } from "@/lib/storage-provider";
import { getCreativeDesigns as getLocalDesigns } from "@/lib/creative-engine/storage";
import { syncLocalCreativeDesign } from "@/lib/creative-persistence";
import { designToContentItem, deriveDesignCaption } from "@/lib/creative-engine/bridge";
import { AVAILABLE_FAMILY_IDS, createStarterContent, FORMAT_LABELS, INITIAL_FAMILIES, isFamilyAvailable, REEL_DURATION, renderCreativeSvg } from "@/lib/creative-engine/renderers";
import { downloadCreativeZip } from "@/lib/creative-engine/exporter";
import { sanitizeNoHashtags, type Campaign, type ContentItem } from "@/lib/storage-provider";
import type { CommercialObjective, ContentFormat, CreativeDesignRecord, CreativeProposal, StructuredContent, TargetAudience } from "@/lib/creative-engine/types";

const fieldClass = "w-full rounded-lg border border-[#303050] bg-[#09091b] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#00C2FF]";
const secondaryButton = "inline-flex items-center justify-center gap-2 rounded-lg border border-[#353557] px-3 py-2 text-xs text-[#d0d0e8] hover:bg-[#242442] disabled:opacity-40";

function newDesign(format: ContentFormat): CreativeDesignRecord {
  const proposal = creativeDirector.generateProposals({ format, topic: "", objective: "brand_authority", audience: "founders_ceos", manualFamilyId: INITIAL_FAMILIES[format], existingContent: createStarterContent(format) })[0];
  return { id: "", title: proposal.content.title, format, visualFamilyId: proposal.family.id, artDirection: proposal.artDirection, content: proposal.content, status: "Borrador", createdAt: 0, updatedAt: 0 };
}

const Artwork = memo(function Artwork({ design, slide = 0, time = 0 }: { design: CreativeDesignRecord; slide?: number; time?: number }) {
  const id = useId();
  return <div data-artwork={design.format} dangerouslySetInnerHTML={{ __html: renderCreativeSvg(design, { slide, time, idPrefix: id }) }} />;
});

export default function CreativeStudio({ active, campaigns = [], initialBrief, pendingDesign, onSendToLibrary, onDesignSaved, onSynced }: { active: boolean; campaigns?: Campaign[]; initialBrief?: { campaignId?: string; scheduledDate?: string } | null; pendingDesign?: CreativeDesignRecord | null; onSendToLibrary?: (item: ContentItem) => Promise<void>; onDesignSaved?: (design: CreativeDesignRecord) => Promise<CreativeDesignRecord>; onSynced?: () => Promise<void>; }) {
  const storageMode = useStorageMode();
  const [design, setDesign] = useState(() => newDesign("post"));
  const [localDesigns, setLocalDesigns] = useState<CreativeDesignRecord[]>([]);
  const [localId, setLocalId] = useState("");
  const [saved, setSaved] = useState<CreativeDesignRecord[]>([]);
  const [dirty, setDirty] = useState(false);
  const drafts = useRef<Partial<Record<ContentFormat, { design: CreativeDesignRecord; dirty: boolean }>>>({});
  const [slide, setSlide] = useState(0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [objective, setObjective] = useState<CommercialObjective>("brand_authority");
  const [audience, setAudience] = useState<TargetAudience>("founders_ceos");
  const [proposal, setProposal] = useState<CreativeProposal | null>(null);
  const [notice, setNotice] = useState("");
  const [exporting, setExporting] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [savingDesign, setSavingDesign] = useState(false);
  const [sendDate, setSendDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [sendCampaignId, setSendCampaignId] = useState("");
  const [sendCaption, setSendCaption] = useState("");
  const family = getFamilyById(design.visualFamilyId)!;
  const families = getFamiliesByFormat(design.format);

  // Prevención de guardados duplicados
  const saveLockRef = useRef(false);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setSaved([]);
    getCreativeDesigns().then(items => { if (!cancelled) setSaved(items); })
      .catch(error => { if (!cancelled) setNotice(`No se pudieron cargar los diseños: ${error.message}`); });
    setLocalDesigns(getLocalDesigns());
    return () => { cancelled = true; };
  }, [active, storageMode]);
  useEffect(() => { if (!active) setPlaying(false); }, [active]);
  useEffect(() => {
    if (!pendingDesign) return;
    if (dirty) {
      setNotice("Hay cambios sin guardar en el estudio. Guárdalos o descártalos antes de abrir otro diseño.");
      return;
    }
    setDesign(pendingDesign);
    setDirty(false);
    resetPreview();
  }, [pendingDesign]);
  useEffect(() => {
    if (!initialBrief) return;
    setSendCampaignId(initialBrief.campaignId || "");
    if (initialBrief.scheduledDate) setSendDate(initialBrief.scheduledDate);
  }, [initialBrief]);
  useEffect(() => {
    if (!playing) return;
    let frame: number;
    let previous: number | undefined;
    const tick = (now: number) => {
      const elapsed = previous === undefined ? 0 : Math.min((now - previous) / 1000, 0.1);
      setTime((value) => (value + elapsed) % REEL_DURATION);
      previous = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const update = (next: CreativeDesignRecord) => { setDesign(next); setDirty(true); setNotice(""); setProposal(null); };
  const resetPreview = () => { setSlide(0); setTime(0); setPlaying(false); setProposal(null); setNotice(""); };
  const switchFormat = (format: ContentFormat) => {
    if (format === design.format) return;
    drafts.current[design.format] = { design, dirty };
    const draft = drafts.current[format];
    setDesign(draft?.design || newDesign(format));
    setDirty(draft?.dirty || false);
    resetPreview();
  };
  const setCopy = (key: keyof StructuredContent, value: string) => {
    const clean = sanitizeNoHashtags(value, false);
    update({ ...design, content: { ...design.content, [key]: clean }, ...(key === "title" ? { title: clean } : {}) });
  };
  const setSlideCopy = (key: "eyebrow" | "title" | "bodyText" | "visualHighlight", value: string) => {
    const clean = sanitizeNoHashtags(value, false);
    const slides = design.content.slides!.map((item, index) => index === slide ? { ...item, [key]: clean } : item);
    update({ ...design, ...(slide === 0 && key === "title" ? { title: clean } : {}), content: { ...design.content, ...(slide === 0 && key === "title" ? { title: clean } : {}), slides } });
  };
  const suggest = () => {
    setProposal(creativeDirector.generateProposals({ format: design.format, topic: design.title, objective, audience, existingContent: design.content, availableFamilyIds: AVAILABLE_FAMILY_IDS })[0] || null);
  };
  // Allocate once before the request: a lost response or partial failure keeps
  // the same identity on retry, including for a newly created design.
  const prepareDesign = (input: CreativeDesignRecord) => {
    const prepared = { ...input, id: input.id || `cd_${crypto.randomUUID()}`, createdAt: input.createdAt || Date.now() };
    setDesign(prepared);
    return prepared;
  };
  const persist = (input: CreativeDesignRecord) => onDesignSaved ? onDesignSaved(input) : saveCreativeDesign(input);
  const remember = (stored: CreativeDesignRecord) => {
    setDesign(stored);
    setSaved(items => [stored, ...items.filter(item => item.id !== stored.id)]);
    setDirty(false);
  };
  const save = async () => {
    if (saveLockRef.current) return;
    saveLockRef.current = true;
    setSavingDesign(true); setNotice("");
    try {
      const result = await persist(prepareDesign(design));
      remember(result);
      setNotice(getStorageMode() === "cloud" ? "Diseño guardado en Cloud (D1)." : "Diseño guardado en este navegador.");
    } catch (error) {
      setDirty(true);
      setNotice(`No se completó el guardado: ${error instanceof Error ? error.message : "error de almacenamiento"}. Tus cambios siguen abiertos; puedes reintentar.`);
    } finally { setSavingDesign(false); saveLockRef.current = false; }
  };
  const setStatus = (status: CreativeDesignRecord["status"]) => update({ ...design, status });
  const approveDesign = async () => {
    if (saveLockRef.current) return;
    saveLockRef.current = true;
    setSavingDesign(true); setNotice("");
    try {
      const prepared = prepareDesign(design);
      const approved = await persist({ ...prepared, status: "Aprobado" });
      remember(approved);
      setNotice(getStorageMode() === "cloud" ? "Diseño aprobado en D1. Su contenido también debe estar aprobado en la biblioteca para AutoPublish." : "Diseño aprobado en este navegador. Sincronízalo con Cloud antes de usar AutoPublish.");
    } catch (error) {
      setDirty(true);
      setNotice(`No se completó la aprobación: ${error instanceof Error ? error.message : "error de almacenamiento"}. Reintenta para confirmar diseño y contenido.`);
    } finally { setSavingDesign(false); saveLockRef.current = false; }
  };
  const openSendModal = () => {
    setSendCaption(deriveDesignCaption(design));
    setSendCampaignId(design.campaignId || initialBrief?.campaignId || "");
    setSendDate(design.scheduledDate || initialBrief?.scheduledDate || new Date().toISOString().split("T")[0]);
    setSendOpen(true); setNotice("");
  };
  const confirmSend = async () => {
    if (!onSendToLibrary || saveLockRef.current) return;
    saveLockRef.current = true;
    setSending(true); setNotice("");
    try {
      const linked = prepareDesign({ ...design, campaignId: sendCampaignId || undefined, scheduledDate: sendDate || undefined });
      const stored = await persist(linked);
      const item = designToContentItem(stored, { campaignId: sendCampaignId || undefined, scheduledDate: sendDate || undefined });
      item.caption = sanitizeNoHashtags(sendCaption);
      await onSendToLibrary(item);
      remember(stored);
      setSendOpen(false);
      setNotice("Pieza enviada a la Biblioteca de Contenido con su diseño vinculado.");
    } catch (error) {
      setDirty(true);
      setNotice(`No se completó el envío: ${error instanceof Error ? error.message : "error de almacenamiento"}. Reintenta; se conservará el mismo diseño.`);
    } finally { setSending(false); saveLockRef.current = false; }
  };
  const syncLocal = async () => {
    if (saveLockRef.current || !localId) return;
    saveLockRef.current = true; setSavingDesign(true); setNotice("");
    try {
      const stored = await syncLocalCreativeDesign(localId);
      await onSynced?.();
      remember(stored);
      setNotice("Sincronización confirmada en D1. Se conservaron los IDs, las filas que ya existían en D1 y las copias locales.");
    } catch (error) {
      setNotice(`No se completó la sincronización: ${error instanceof Error ? error.message : "error de almacenamiento"}. Puedes reintentar sin crear copias.`);
    } finally { setSavingDesign(false); saveLockRef.current = false; }
  };
  const openSavedDesign = (id: string) => {
    const item = saved.find((item) => item.id === id);
    if (!item) return;
    if (item.format !== design.format && drafts.current[item.format]?.dirty) {
      setNotice(`Hay cambios sin guardar en ${FORMAT_LABELS[item.format]}. Abre ese formato y guárdalos antes de cargar otro diseño.`);
      return;
    }
    drafts.current[design.format] = { design, dirty };
    setDesign(item);
    setDirty(false);
    resetPreview();
  };
  const copyField = (label: string, key: "eyebrow" | "title" | "bodyText" | "subtitle" | "badge" | "ctaText" | "visualHighlight", limit: number, multiline = false) => {
    const isSlide = design.format === "carousel" && ["eyebrow", "title", "bodyText", "visualHighlight"].includes(key);
    const current = isSlide ? design.content.slides![slide] : design.content;
    const value = (current as unknown as Record<string, string>)[key] || "";
    const onChange = (value: string) => isSlide ? setSlideCopy(key as "title", value) : setCopy(key as keyof StructuredContent, value);
    return <label className="block space-y-1.5 text-[11px] text-[#b5b5d2]" key={key}><span>{label}</span>{multiline ? <textarea className={fieldClass} rows={3} maxLength={limit} value={value} onChange={(event) => onChange(event.target.value)} /> : <input className={fieldClass} maxLength={limit} value={value} onChange={(event) => onChange(event.target.value)} />}</label>;
  };

  return <section aria-label="Creative Engine 2.0"><fieldset disabled={savingDesign || sending} className="space-y-5 min-w-0">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-[10px] tracking-[.24em] text-[#00C2FF] mb-2">LINDEV / CREATIVE ENGINE 2.0</p><h2 className="text-xl text-white">Una idea. Cuatro formas de contarla.</h2><p className="mt-1 text-xs text-[#9999ba]">Dirección de arte, edición y originales en un mismo espacio.</p></div>
      <div className="flex gap-2"><button className={secondaryButton} disabled={exporting} onClick={async () => { setExporting(true); try { await downloadCreativeZip(design); setNotice("ZIP de originales SVG descargado."); } catch { setNotice("No se pudo exportar el diseño."); } finally { setExporting(false); } }}><Download size={14} />{exporting ? "Exportando…" : "Exportar SVG · ZIP"}</button><button className={secondaryButton} disabled={sending} onClick={openSendModal}><Send size={14} />Enviar a la biblioteca</button><select aria-label="Estado del diseño" className={`${fieldClass} w-auto`} value={design.status ?? "Borrador"} onChange={(event) => setStatus(event.target.value as CreativeDesignRecord["status"])}><option value="Borrador">Borrador</option><option value="Revisión">Revisión</option><option value="Aprobado">Aprobado</option></select><button className="flex items-center gap-2 rounded-lg border border-[#10B981]/50 bg-[#10B981]/10 px-3 py-2 text-xs font-semibold text-[#10B981] hover:bg-[#10B981]/20 disabled:opacity-40" onClick={approveDesign} disabled={savingDesign} title={design.status === "Aprobado" && !dirty ? "Este diseño ya está aprobado" : "Aprobar el diseño para AutoPublish"}>
<Check size={14} />{savingDesign ? "Procesando…" : design.status === "Aprobado" && !dirty && saved.some(item => item.id === design.id && item.status === "Aprobado") ? "Aprobado" : "Aprobar diseño"}</button>      <button className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#00C2FF] text-[#08081A] text-xs font-semibold" onClick={save} disabled={savingDesign}><Save size={14} />{savingDesign ? "Guardando…" : "Guardar diseño"}</button></div>
    </div>
    {getStorageMode() === "cloud" && localDesigns.length > 0 && <div className="rounded-lg border border-[#353557] p-3 space-y-2 text-xs text-[#b5b5d2]">
      <p>Recuperar copia local en Cloud: conserva los IDs y el contenido aprobado. Los registros que ya existen en D1 se conservan; las copias del navegador no se eliminan.</p>
      <div className="flex gap-2"><select aria-label="Diseño local para sincronizar" className={fieldClass} value={localId} onChange={event => setLocalId(event.target.value)}><option value="">Selecciona una copia local</option>{localDesigns.map(item => <option key={item.id} value={item.id}>{FORMAT_LABELS[item.format]} · {item.title} · {item.status} · {item.id}</option>)}</select><button className={secondaryButton} disabled={!localId || dirty} onClick={syncLocal}>Sincronizar copia local con D1</button></div>
    </div>}
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" aria-label="Formato">
      {(Object.keys(FORMAT_LABELS) as ContentFormat[]).map((format, index) => <button key={format} aria-pressed={design.format === format} onClick={() => switchFormat(format)} className={`text-left rounded-xl border px-4 py-3 transition-colors ${design.format === format ? "border-[#00C2FF] bg-[#00C2FF]/10" : "border-[#292945] bg-[#101024] hover:border-[#62628a]"}`}><span className="text-[10px] font-mono text-[#77779f]">0{index + 1} / </span><span className="text-sm text-white">{FORMAT_LABELS[format]}</span><span className="block mt-1 text-[10px] text-[#aaaac8]">{format === "post" || format === "carousel" ? "1080 × 1350 · 4:5" : "1080 × 1920 · 9:16"}{format === "reel" ? " · 9 s" : ""}</span></button>)}
    </div>
    <div className="flex flex-wrap items-center gap-3 text-xs">
      <label className="flex flex-1 min-w-48 items-center gap-2 text-[#aaaac8]">Guardados<select aria-label="Abrir diseño guardado" className={fieldClass} value={design.id} onChange={(event) => openSavedDesign(event.target.value)} disabled={dirty}><option value="">Nuevo diseño</option>{saved.filter((item) => isFamilyAvailable(item.visualFamilyId)).map((item) => <option key={item.id} value={item.id}>{FORMAT_LABELS[item.format]} · {item.title}</option>)}</select></label>
      <button className={secondaryButton} disabled={dirty} onClick={() => { setDesign(newDesign(design.format)); resetPreview(); }}>{design.format === "story" ? "Nueva" : "Nuevo"} {FORMAT_LABELS[design.format].toLowerCase()}</button>
      <span className={dirty ? "text-amber-300" : "text-[#9999ba]"}>{dirty ? "Cambios sin guardar" : saved.some(item => item.id === design.id) ? (storageMode === "cloud" ? "Guardado en D1" : "Guardado localmente") : "Sin guardar en este almacenamiento"}</span>
    </div>
    {notice && <p role="status" className="border border-[#00C2FF]/30 bg-[#00C2FF]/5 rounded-lg p-3 text-xs text-[#b9eaff]">{notice}</p>}
    <div className="grid lg:grid-cols-[minmax(260px,1fr)_minmax(0,1.55fr)] gap-5 items-start">
      <div className="space-y-4">
        <div className="p-4 rounded-xl border border-[#30304d] bg-[#101024] space-y-3">
          <div className="flex justify-between items-center"><h3 className="text-sm text-white">Dirección creativa</h3><Sparkles size={15} className="text-[#00C2FF]" /></div>
          <label className="block text-[11px] text-[#b5b5d2] space-y-1.5"><span>Objetivo</span><select className={fieldClass} value={objective} onChange={(e) => { setObjective(e.target.value as CommercialObjective); setProposal(null); }}><option value="brand_authority">Autoridad de marca</option><option value="technical_education">Educación técnica</option><option value="product_launch">Lanzamiento</option><option value="lead_generation">Generación de contactos</option><option value="direct_response">Respuesta directa</option></select></label>
          <label className="block text-[11px] text-[#b5b5d2] space-y-1.5"><span>Audiencia</span><select className={fieldClass} value={audience} onChange={(e) => { setAudience(e.target.value as TargetAudience); setProposal(null); }}><option value="founders_ceos">Fundadores y dirección</option><option value="ctos_engineers">Equipos de ingeniería</option><option value="operations_directors">Dirección de operaciones</option><option value="agency_owners">Agencias</option></select></label>
          <button onClick={suggest} className={`${secondaryButton} w-full`}><Sparkles size={14} />Proponer con Creative Director</button>
          {proposal && <div className="space-y-2 p-3 rounded-lg bg-[#7B2FFF]/10 text-xs text-[#c9c9e5]"><strong className="text-white">{proposal.family.code} · {proposal.family.name}</strong><p>{proposal.rationale}</p><p className="text-[10px] text-[#aaaac8]">Primera etapa: una familia disponible por formato. El Director conserva tu contenido.</p><button className={secondaryButton} onClick={() => { update({ ...design, visualFamilyId: proposal.family.id, artDirection: proposal.artDirection, content: proposal.content }); setNotice("Propuesta aplicada. Tu contenido se ha conservado."); }}><Check size={13} />Aplicar propuesta</button></div>}
        </div>
        <div className="p-4 rounded-xl border border-[#30304d] bg-[#101024] space-y-3">
          <h3 className="text-sm text-white">Contenido del diseño</h3>
          {design.format === "carousel" && <div className="flex gap-2" aria-label="Diapositivas">{design.content.slides?.map((item, index) => <button key={index} aria-label={`Editar diapositiva ${index + 1}`} aria-pressed={slide === index} onClick={() => setSlide(index)} className={`${secondaryButton} flex-1 ${slide === index ? "!border-[#00C2FF] !text-[#00C2FF]" : ""}`}>{item.slideNumber}</button>)}</div>}
          {copyField("Antetítulo", "eyebrow", 52)}
          {copyField("Título", "title", 100, true)}
          {design.format !== "carousel" && design.format !== "story" && copyField(design.format === "reel" ? "Segunda escena" : "Subtítulo", "subtitle", 100)}
          {copyField("Texto de apoyo", "bodyText", 240, true)}
          {design.format === "carousel" ? copyField("Destacado", "visualHighlight", 45) : (design.format === "reel" || design.format === "story") && copyField("Etiqueta", "badge", 45)}
          {copyField(design.format === "reel" ? "Tercera escena / llamada a la acción" : "Llamada a la acción", "ctaText", 80)}
          <label className="block space-y-1.5 text-[11px] text-[#b5b5d2]"><span>Escala del título</span><input className="w-full accent-[#00C2FF]" type="range" min="28" max="64" value={design.artDirection.typographyHierarchy.titleSizePx} onChange={(e) => update({ ...design, artDirection: { ...design.artDirection, typographyHierarchy: { ...design.artDirection.typographyHierarchy, titleSizePx: Number(e.target.value) } } })} /></label>
          <label className="block space-y-1.5 text-[11px] text-[#b5b5d2]"><span>Acento de marca</span><select className={fieldClass} value={design.artDirection.colorStrategy.accent} onChange={(e) => update({ ...design, artDirection: { ...design.artDirection, colorStrategy: { ...design.artDirection.colorStrategy, accent: e.target.value } } })}><option value="#00C2FF">Cian LinDev</option><option value="#7B2FFF">Violeta LinDev</option></select></label>
        </div>
      </div>
      <div className="min-w-0 rounded-xl border border-[#30304d] bg-[#0b0b1e] overflow-hidden lg:sticky lg:top-0">
        <div className="flex justify-between items-center px-4 py-3 border-b border-[#292945]"><div><span className="text-xs text-white">{family.code} / {family.name}</span><p className="text-[10px] text-[#9999ba] mt-1">Vista previa en vivo · {design.format === "reel" ? "animación de navegador" : "original vectorial"}</p></div><span className="w-2 h-2 rounded-full bg-[#00C2FF]" /></div>
        <div className="p-5 sm:p-7" style={{ backgroundImage: "radial-gradient(#292945 1px, transparent 1px)", backgroundSize: "16px 16px" }}>
          <div className={`mx-auto shadow-2xl border border-white/10 ${design.format === "story" || design.format === "reel" ? "max-w-[300px]" : "max-w-[440px]"}`}><Artwork design={design} slide={slide} time={time} /></div>
        </div>
        {design.format === "reel" && <div className="px-4 pb-4 space-y-3"><div className="flex gap-3 items-center"><button aria-label={playing ? "Pausar reel" : "Reproducir reel"} onClick={() => setPlaying(!playing)} className={secondaryButton}>{playing ? <Pause size={15} /> : <Play size={15} />}</button><input aria-label="Tiempo del reel" type="range" min="0" max="8.99" step="0.01" value={time} onChange={(e) => { setPlaying(false); setTime(Number(e.target.value)); }} className="flex-1 accent-[#00C2FF]" /><span className="text-[10px] font-mono text-[#aaaac8]">{time.toFixed(1)} / 9 s</span></div><p className="text-[10px] text-[#9999ba]">Tres escenas editables. Exportación de fotogramas SVG; video MP4 pendiente.</p></div>}
        {design.format === "carousel" && <div className="flex px-4 pb-4 overflow-x-auto" aria-label="Panorámica del carrusel">{design.content.slides?.map((_, index) => <button key={index} aria-label={`Ver diapositiva ${index + 1}`} onClick={() => setSlide(index)} className={`min-w-0 flex-1 border-b-2 ${slide === index ? "border-[#00C2FF]" : "border-transparent"}`}><Artwork design={design} slide={index} /></button>)}</div>}
      </div>
    </div>
    <div className="border-t border-[#30304d] pt-5 space-y-4">
      <div className="flex items-center justify-between"><div><h3 className="text-sm text-white">Galería de familias · {FORMAT_LABELS[design.format]}</h3><p className="text-xs text-[#9999ba] mt-1">1 disponible · 7 en desarrollo. Selecciona una dirección visual.</p></div><span className="text-xs font-mono text-[#00C2FF]">{families.length} familias</span></div>
      <div className="grid sm:grid-cols-[220px_1fr] gap-4">
        <button aria-label={`Seleccionar ${family.name}`} aria-pressed="true" className="text-left rounded-xl border border-[#00C2FF] bg-[#00C2FF]/5 p-3 space-y-3" onClick={() => { setProposal(null); setNotice(`${family.name} seleccionada manualmente.`); }}><div className="mx-auto max-w-[150px]"><Artwork design={design} time={1} /></div><div className="flex items-center justify-between"><span className="text-xs text-white">{family.code} · {family.name}</span><Check size={14} className="text-[#00C2FF]" /></div><p className="text-[10px] text-[#aaaac8]">{family.description}</p></button>
        <div className="grid sm:grid-cols-2 gap-2">{families.filter((item) => !isFamilyAvailable(item.id)).map((item) => <div key={item.id} className="p-3 rounded-lg border border-[#262640] bg-[#101024]"><div className="flex justify-between gap-2"><span className="text-xs text-[#c4c4de]">{item.code} · {item.name}</span><ArrowUpRight size={12} className="text-[#68688c]" /></div><p className="text-[10px] text-[#9999ba] mt-2">{item.description}</p><p className="text-[9px] uppercase tracking-wider text-[#77779f] mt-2">Renderizador pendiente</p></div>)}</div>
      </div>
    </div>
      {sendOpen && (
        <div role="dialog" aria-modal="true" aria-label="Enviar diseño a la Biblioteca de Contenido" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-[#252552] bg-[#0E0E22] p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#252552] pb-3">
              <h3 className="text-sm text-white">Enviar a la Biblioteca de Contenido</h3>
              <button aria-label="Cancelar envío" className="text-xs text-[#a5a5cf] hover:text-white" onClick={() => setSendOpen(false)}>Cerrar</button>
            </div>
            <p className="text-[11px] text-[#a5a5cf]">La pieza conserva el vínculo con este diseño: se actualizará aquí al editarlo y su miniatura usará el mismo renderizador.</p>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1.5 text-[11px] text-[#b5b5d2]"><span>Fecha programada</span><input aria-label="Fecha programada" type="date" className={fieldClass} value={sendDate} onChange={(e) => setSendDate(e.target.value)} /></label>
              <label className="block space-y-1.5 text-[11px] text-[#b5b5d2]"><span>Campaña</span><select aria-label="Campaña" className={fieldClass} value={sendCampaignId} onChange={(e) => setSendCampaignId(e.target.value)}><option value="">Sin campaña</option>{campaigns.map((camp) => <option key={camp.id} value={camp.id}>{camp.name}</option>)}</select></label>
            </div>
            <label className="block space-y-1.5 text-[11px] text-[#b5b5d2]"><span>Caption para publicación (sin hashtags)</span><textarea aria-label="Caption para publicación" rows={4} className={fieldClass} value={sendCaption} onChange={(e) => setSendCaption(e.target.value)} /></label>
            <div className="flex justify-end gap-2 border-t border-[#252552] pt-3">
              <button className={secondaryButton} onClick={() => setSendOpen(false)}>Cancelar</button>
              <button className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] px-4 py-2 text-xs font-medium text-white disabled:opacity-40" onClick={confirmSend}><Send size={13} />{sending ? "Enviando…" : "Enviar pieza"}</button>
            </div>
          </div>
        </div>
      )}
    </fieldset></section>;
}
