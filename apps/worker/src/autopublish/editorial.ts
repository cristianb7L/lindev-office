/**
 * Motor editorial determinista de LinDev AI Studio (Fase 3, Worker).
 *
 * - NO es IA generativa: combinación determinista de bancos editoriales de
 *   calidad con semilla diaria (America/Bogota), sin servicios de IA de pago.
 * - Identidad: páginas web profesionales, chatbots con IA y automatización.
 * - Mensaje de marca: «El que responde primero, vende.»
 * - Reglas: sin hashtags, sin testimonios inventados, sin cifras sin fundamento
 *   ni resultados falsos, sin repetir el tema de los últimos días.
 * - Persistencia: contents + designs en D1 (estado Borrador) con id estable
 *   `auto_<fecha>`; el pipeline de render aprueba los registros al confirmar
 *   el JPEG y entonces se crea el trabajo autónomo.
 */

import { contentItemSchema, designRecordSchema } from "@office/shared/backup";
import { StoreError, type OwnerStore, nowMs } from "../db/types";
import * as autopublishStore from "../db/autopublish-store";
import * as marketing from "../db/store";
import type { AutoPublishJobRecord } from "../db/autopublish-store";
import type { ContentType } from "./types";

// ── Reglas de dominio ───────────────────────────────────────────────────────

export const AUTO_PREFIX = "auto_";
/** Formatos elegibles para el pipeline autónomo. Reel jamás (no hay MP4). */
export const AUTONOMOUS_FORMATS = new Set<ContentType>(["post", "carousel"]);
/** El carrusel se habilita tras validar su flujo end-to-end (config en D1). */
export const DEFAULT_AUTONOMOUS_CONFIG: AutonomousConfig = { carouselEnabled: false, lookAheadDays: 3 };
const MAX_LOOK_AHEAD_DAYS = 6;

export interface AutonomousConfig {
  carouselEnabled: boolean;
  lookAheadDays: number;
}

export async function getAutonomousConfig(st: OwnerStore): Promise<AutonomousConfig> {
  try {
    const raw = await marketing.metaGet(st, "autopublish_autonomous_config");
    if (!raw) return { ...DEFAULT_AUTONOMOUS_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AutonomousConfig>;
    return {
      carouselEnabled: parsed.carouselEnabled === true,
      lookAheadDays: typeof parsed.lookAheadDays === "number" && Number.isInteger(parsed.lookAheadDays) && parsed.lookAheadDays >= 1 && parsed.lookAheadDays <= MAX_LOOK_AHEAD_DAYS
        ? parsed.lookAheadDays
        : DEFAULT_AUTONOMOUS_CONFIG.lookAheadDays,
    };
  } catch {
    return { ...DEFAULT_AUTONOMOUS_CONFIG };
  }
}

// ── Bancos editoriales (sin hashtags, sin métricas inventadas) ─────────────

interface Topic {
  title: string;
  subtitle?: string;
  body: string;
  cta: string;
}

interface TopicBank {
  category: string;
  topics: Topic[];
}

const BRAND = "lindev.ai";

const TOPIC_BANKS: TopicBank[] = [
  {
    category: "Desarrollo web",
    topics: [
      { title: "Tu web no necesita más elementos: necesita claridad", body: "Una página profesional carga rápido, explica qué haces en cinco segundos y termina en una acción concreta. Menos ruido, más dirección.", cta: `Cuéntanos qué necesita tu web en ${BRAND}` },
      { title: "La primera impresión es técnica, no solo estética", body: "Un formulario que falla, un botón muerto o una carga eterna pierde clientes antes que un mal logotipo. Primero se arregla el fondo; el frente se ajusta después.", cta: "Revisemos tu sitio actual" },
      { title: "Una página que trabaja mientras usted descansa", body: "Una web bien construida explica, agenda y responde sola. Si tu sitio solo describe, está apagado. Recuerda: el que responde primero, vende.", cta: "Activa tu página con LinDev" },
      { title: "Tu web es tu primer empleado", subtitle: "Y trabaja 24/7", body: "Defínele un único trabajo: qué vendes, a quién y qué debe lograr el visitante. Después construimos la página para ese objetivo.", cta: "Define el trabajo de tu web" },
    ],
  },
  {
    category: "Chatbots inteligentes",
    topics: [
      { title: "Un chatbot sin memoria repite como loro", body: "Lo que hace útil un asistente es el contexto acumulado: recuerda conversaciones, tareas y decisiones previas. Ese es el diseño que construimos.", cta: `Diseñemos tu asistente en ${BRAND}` },
      { title: "Los chatbots responden. Los bien diseñados resuelven.", body: "Pregunta exacta, flujo corto y una salida clara hacia un humano. Así se automatiza WhatsApp sin enojar al cliente.", cta: "Automatiza tu WhatsApp" },
      { title: "Antes de automatizar respuestas, define criterio", body: "Un asistente útil necesita reglas: qué responde, qué escala y qué registra de cada conversación. Saber cuándo callarse es parte del diseño.", cta: "Definamos el criterio de tu servicio" },
      { title: "Equipo pequeño, atención de nivel grande", body: "Un asistente bien construido resuelve lo repetitivo y deriva lo importante. Tu equipo se enfoca en cerrar la venta, no en abrir chats sin dueño.", cta: "Hablemos de tu flujo de atención" },
    ],
  },
  {
    category: "IA aplicada a negocios",
    topics: [
      { title: "La IA necesita dirección.", subtitle: "Defínela antes de comprarla", body: "Elige un proceso real, define el resultado esperado y agrega revisión humana donde equivocarse cuesta dinero. Ese es el orden correcto.", cta: "Elige tu proceso y construyamos" },
      { title: "La IA no reemplaza tu proceso: lo disciplina", body: "Documentar un flujo para automatizarlo revela los pasos que nadie quería admitir. La IA solo hace visible el orden que faltaba.", cta: "Documentemos tu proceso" },
      { title: "Automatizar no es magia: es ingeniería", body: "Un modelo de moda sin estructura ni revisión produce promesas. Un sistema con datos ordenados, registros y criterios produce resultados revisables.", cta: "Revisemos tu base antes de la moda" },
      { title: "Empieza por el proceso que odias hacer a mano", body: "El mejor lugar para automatizar es lo repetitivo y verificado. Ahí el ahorro es de minutos reales y de caminos de comunicación contados.", cta: "Identifica tu paso repetitivo" },
    ],
  },
  {
    category: "Automatización empresarial",
    topics: [
      { title: "El que responde primero, vende.", body: "Cada minuto en responder un mensaje es una ventaja que otro se lleva. Los sistemas automatizados completan el flujo: saludo, seguimiento y registro.", cta: `Midamos tu tiempo de respuesta en ${BRAND}` },
      { title: "Automatización silenciosa, equipos enfocados", body: "Deja que el software copie, pegue, recuerde y agenda. Tu equipo decide y diferencia. El sistema sostiene la tarea; el humano sostiene el criterio.", cta: "Hablemos de tus tareas manuales" },
      { title: "Un flujo sin dueño es una promesa sin registro", body: "Antes de automatizar exige cuatro elementos: responsable, entrada, resultado y bitácora. Sin ellos, la automatización solo acelera el desorden.", cta: "Documenta tu automatización con nosotros" },
      { title: "Reinicia cuando quieras: el sistema sigue en su punto", body: "Automatización bien montada guarda su estado. Si hay un corte, el flujo continúa en un punto conocido, sin recordar contactos dos veces.", cta: "Revisemos tus puntos de quiebre" },
    ],
  },
  {
    category: "Productividad y tecnología",
    topics: [
      { title: "Menos botones, mejor flujo", body: "La productividad no se resuelve con más herramientas: se resuelve con menos pasos, menos pantallas y un único lugar para decidir.", cta: "Diseñemos tu flujo en el estudio" },
      { title: "Tus herramientas ya deciden por ti", body: "Valores por defecto, campos duplicados y datos desactualizados en tres tabs distintas. Un sistema bien diseñado corrige ese circuito con una sola entrada.", cta: `Auditemos tu pila de herramientas en ${BRAND}` },
      { title: "Lo barato que se rompe sale caro", body: "Un sistema que cruje a la semana siguiente no entendió tu negocio. Mejor una base pequeña y revisable que una plataforma decorada que pierde datos.", cta: "Diagnóstico honesto: hablemos" },
      { title: "Servicios que funcionan sin ventanas abiertas", body: "Un sistema bien construido corre en la nube: tus flujos, tus agendamientos y las revisiones diarias no dependen de que una computadora esté encendida.", cta: "Cuéntanos qué debe correr solo" },
    ],
  },
  {
    category: "Consejos para emprendedores",
    topics: [
      { title: "Vende el resultado, no el manual", body: "Emprender es ordenar el argumento: ¿qué resuelve tu producto, con qué criterios y cómo puede el cliente verlo funcionar hoy?", cta: `Refine tu mensaje con ${BRAND}` },
      { title: "Documenta hoy lo que mañana automatizarás", body: "El sistema deseado no se inventa en una tarde: se escribe paso a paso, con responsables y tiempos. Esa documentación es la base del ahorro.", cta: "Sácale el manual a tu negocio" },
      { title: "Un equipo pequeño no es desventaja técnica", body: "Define un onboarding claro, revisiones periódicas y un único lugar de registros. Con un estándar simple, tu proveedor trabaja como tu equipo.", cta: "Define tu estándar con el estudio" },
      { title: "Cada canal una sola obra", body: "WhatsApp para conversar, la web para presentar, el correo para comprometerte. Cada canal con un propósito y una acción clara. Dejemos de decir todo en todos lados.", cta: "Definamos tu mapa de canales" },
    ],
  },
  {
    category: "Errores que cometen los negocios en internet",
    topics: [
      { title: "Formularios con más campos que preguntas reales", body: "Cada campo extra baja el volumen de contactos. Pide solo lo indispensable y valida al enviar, con un mensaje claro de confirmación.", cta: "Reparemos tu primer contacto" },
      { title: "El botón de contacto que lleva a ninguna parte", body: "Si el correo de tu web rebotar o el WhatsApp no responde, la campaña se derrama en silencio. Prueba tus propios enlaces en condiciones reales antes de invertir en anuncios.", cta: "Prueba tu propio embudo hoy" },
      { title: "\u00abPágina pendiente de terminar\u00bb (para siempre)", body: "Publicar a medias confunde dos veces: ni te cree ni te contacta. Si algo no está listo, no lo anuncies; cuando lo esté, publícalo completo y con una sola voz.", cta: `Revisemos tu página en ${BRAND}` },
      { title: "Sin respuesta el lunes, cliente perdido el domingo", body: "El interesado escribió el viernes; el sábado comparó opciones y el domingo compró en otro lado. El que responde primero, vende.", cta: "Configuremos tu primera respuesta" },
    ],
  },
  {
    category: "Experiencias digitales",
    topics: [
      { title: "Tu cliente no ve el código: ve su propio camino", body: "Una experiencia digital se mide en cuatro pasos: entender qué ofreces, decidir, actuar y pedir ayuda sin obstáculos. Diseñar es quitar los tropiezos.", cta: `Diseñemos su camino en ${BRAND}` },
      { title: "Lo llamativo interrumpe; el orden convence", body: "Una jerarquía clara de información, un solo término por pantalla y respaldo visual de tu marca: eso genera credibilidad sin gritar.", cta: "Ordenemos tu producto" },
      { title: "El detalle técnico que frena la decisión", body: "Una pantalla lenta o un error en la ruta del pago cuesta más que toda la campaña que trajo ese visitante. Mide y arregla tu punto de salida.", cta: "Revisemos tu punto de salida" },
      { title: "Accesible también es profesional", body: "Contraste real, textos legibles y navegación con teclado. Un diseño limpio amplía tu audiencia en lugar de dejarla fuera.", cta: "Diseñemos sin barreras" },
    ],
  },
  {
    category: "WhatsApp y atención al cliente",
    topics: [
      { title: "WhatsApp es tu recepción, no tu bodega", body: "Si los mensajes se acumulan sin dueño ni hora, el cliente siente que nadie atiende. Un sistema saluda, filtra, registra y deriva.", cta: `Ordena tu WhatsApp con ${BRAND}` },
      { title: "Responder rápido es un lujo automatizable", body: "Un asistente responde en segundos lo frecuente y envía lo complejo a tu equipo. Tu tiempo queda en las decisiones, no en el saludo repetido.", cta: "Da la primera respuesta en segundos" },
      { title: "Servicio medible, no sentimental", body: "Cada conversación queda con fecha, tema y cierre. Así mejoras el servicio con revisiones periódicas, no con suposiciones ni presión de tono.", cta: `Mide tu servicio con ${BRAND}` },
      { title: "El cliente de hoy no espera al día siguiente", body: "Horarios claros y una primera respuesta automatizada sostienen la promesa que haces; el resto es conversación real con tu equipo.", cta: "Automatiza tu primera respuesta" },
    ],
  },
  {
    category: "Promoción de LinDev",
    topics: [
      { title: "LinDev AI Studio: software con criterio", body: "Páginas web profesionales, chatbots con memoria y automatización de procesos, diseñados con revisión humana y registros verificables.", cta: `Conoce el estudio en ${BRAND}` },
      { title: "Construimos sistemas que corren sin vigilar", body: "Automatizaciones que preparan, programan y registran solas, con reportes que revisas cuando decidas. Autonomía con control.", cta: `Planifica tu sistema en ${BRAND}` },
      { title: "Revisión humana en cada punto crítico", body: "La automatización bien hecha no elimina el control: lo concentra en las decisiones que sí dependen de tu criterio.", cta: `Conversemos tu punto crítico en ${BRAND}` },
      { title: "De la primera conversación al sistema en producción", body: "Del chat al flujo: alcance, diseño, construcción y plan de lanzamiento con fechas concretas, no con promesas vagas.", cta: `Comienza en ${BRAND}` },
    ],
  },
];

const banks = TOPIC_BANKS;

// ── PRNG determinista ───────────────────────────────────────────────────────

function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

// ── Variaciones visuales (P01 / C01: renderizador existente y verificado) ──

interface VisualVariant {
  layout: "asymmetric" | "centered" | "grid" | "split";
  accent: string;
  secondary: string;
  glowIntensity: number;
  titleSizePx: number;
  weight: 300 | 700;
  gridLines: boolean;
  connectingLines: boolean;
  heroElement: "typography" | "mockup" | "chart" | "geometric_shape";
  density: "spacious" | "dense";
}

const VISUAL_VARIANTS: VisualVariant[] = [
  { layout: "asymmetric", accent: "#00C2FF", secondary: "#7B2FFF", glowIntensity: 0.55, titleSizePx: 56, weight: 700, gridLines: true, connectingLines: false, heroElement: "typography", density: "spacious" },
  { layout: "centered", accent: "#7B2FFF", secondary: "#00C2FF", glowIntensity: 0.35, titleSizePx: 48, weight: 300, gridLines: false, connectingLines: false, heroElement: "geometric_shape", density: "dense" },
  { layout: "split", accent: "#00C2FF", secondary: "#9D5CFF", glowIntensity: 0.65, titleSizePx: 42, weight: 700, gridLines: false, connectingLines: true, heroElement: "mockup", density: "spacious" },
  { layout: "grid", accent: "#5BD7FF", secondary: "#7B2FFF", glowIntensity: 0.45, titleSizePx: 52, weight: 700, gridLines: true, connectingLines: false, heroElement: "chart", density: "dense" },
  { layout: "asymmetric", accent: "#8F7BFF", secondary: "#00C2FF", glowIntensity: 0.3, titleSizePx: 42, weight: 300, gridLines: false, connectingLines: true, heroElement: "typography", density: "spacious" },
  { layout: "centered", accent: "#00C2FF", secondary: "#4B1FFF", glowIntensity: 0.6, titleSizePx: 46, weight: 700, gridLines: true, connectingLines: false, heroElement: "geometric_shape", density: "dense" },
];

// ── Selección sin repetición reciente ───────────────────────────────────────

async function recentTitles(st: OwnerStore, days = 14): Promise<Set<string>> {
  const since = Date.now() - days * 86400_000;
  const rows = await st.db
    .prepare("SELECT data FROM contents WHERE owner_id = ? AND id LIKE ? AND updated_at >= ?")
    .bind(st.ownerId, `${AUTO_PREFIX}%`, since)
    .all<{ data: string }>();
  const titles = new Set<string>();
  for (const row of rows.results) {
    try {
      const record = JSON.parse(row.data) as { title?: unknown };
      if (typeof record.title === "string") titles.add(record.title);
    } catch { /* fila dañada: se ignora para la selección */ }
  }
  return titles;
}

interface TopicSelection {
  bankIndex: number;
  topicIndex: number;
  topic: Topic;
}

function pickTopic(seed: number, exclude: Set<string>): TopicSelection {
  for (let bankIndex = 0; bankIndex < banks.length; bankIndex++) {
    const bank = banks[bankIndex]!;
    const rotate = (seed >>> bankIndex) % bank.topics.length;
    for (let offset = 0; offset < bank.topics.length; offset++) {
      const topicIndex = (rotate + offset) % bank.topics.length;
      const topic = bank.topics[topicIndex]!;
      if (!exclude.has(topic.title)) return { bankIndex, topicIndex, topic };
    }
  }
  // Todo usado en 14 días: reutilizar el banco del día (nunca duplicar caption).
  const bankIndex = seed % banks.length;
  return { bankIndex, topicIndex: 0, topic: banks[bankIndex]!.topics[0]! };
}

// ── Caption ────────────────────────────────────────────────────────────────

export function composeCaption(topic: Topic, dateKey: string, seed = fnv1a(dateKey)): string {
  const lines: string[] = [`${topic.title}.`];
  if (topic.subtitle && seed % 3 !== 2) lines.push(topic.subtitle);
  lines.push(topic.body);
  if (seed % 7 === 0) lines.push("El que responde primero, vende.");
  lines.push(topic.cta);
  const caption = lines.join("\n\n").replace(/#[\p{L}\p{N}_]+/gu, "").replace(/\n{3,}/g, "\n\n").trim();
  return caption.slice(0, 2200);
}

/** Formato autónomo para una fecha Bogotá; null = ese día no se publica. */
export function autonomousFormatForDate(schedule: Record<string, string[]>, dateKey: string, config: AutonomousConfig): "post" | "carousel" | null {
  const weekday = new Date(`${dateKey}T17:00:00.000Z`).getUTCDay();
  const dayKeys = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
  const allowed = schedule[dayKeys[weekday]!] ?? [];
  if (allowed.includes("post")) return "post";
  if (allowed.includes("carousel") && config.carouselEnabled) return "carousel";
  return null;
}

const DESIGN_FAMILY: Record<"post" | "carousel", string> = {
  post: "P01_editorial_impact",
  carousel: "C01_infinite_canvas",
};

function badgedEyebrow(bankIndex: number): string {
  const code = String((bankIndex + 1) % 10).padStart(2, "0");
  return `${code} // ${banks[bankIndex]!.category.toUpperCase().slice(0, 26)}`;
}

export function buildSlides(topic: Topic): { slideNumber: number; eyebrow: string; title: string; bodyText: string; visualHighlight: string }[] {
  const words = topic.body.split(/\s+/).filter(Boolean);
  const thirds = (which: 0 | 1 | 2): string => {
    const size = Math.max(1, Math.ceil(words.length / 3));
    return words.slice(which * size, which === 2 ? words.length : (which + 1) * size).join(" ") || "…";
  };
  return [
    { slideNumber: 1, eyebrow: "EL CONTEXTO", title: topic.title, bodyText: topic.subtitle ?? thirds(0), visualHighlight: "IDEA CENTRAL" },
    { slideNumber: 2, eyebrow: "EL PROBLEMA", title: "Sin orden, la automatización amplifica lo irregular.", bodyText: thirds(1), visualHighlight: "PUNTO DE DOLOR" },
    { slideNumber: 3, eyebrow: "LA CONSTRUCCIÓN", title: "Un flujo con criterios, registro y revisión.", bodyText: thirds(2), visualHighlight: "SISTEMA LINDEV" },
    { slideNumber: 4, eyebrow: "EL EQUIPO", title: "La revisión sigue siendo humana.", bodyText: "Tu equipo decide; el software sostiene la carga repetitiva y registra la evidencia.", visualHighlight: "CONTROL" },
    { slideNumber: 5, eyebrow: "LINDEV AI STUDIO", title: "El que responde primero, vende.", bodyText: topic.cta, visualHighlight: "LINDEV.AI" },
  ];
}

// ── Fechas Bogotá ──────────────────────────────────────────────────────────

export function bogotaDate(dateMs: number): string {
  return new Date(dateMs - 5 * 3600_000).toISOString().slice(0, 10);
}

function addDays(dateKey: string, days: number): string {
  const value = new Date(`${dateKey}T17:00:00.000Z`);
  if (Number.isNaN(value.getTime())) throw new StoreError("validation", "fecha base inválida");
  return new Date(value.getTime() + days * 86400_000).toISOString().slice(0, 10);
}

async function weeklySchedule(st: OwnerStore): Promise<Record<string, string[]>> {
  const raw = await marketing.metaGet(st, "autopublish_weekly_schedule");
  if (!raw) return {};
  try { return JSON.parse(raw) as Record<string, string[]>; } catch { return {}; }
}

// ── Persistencia del plan ──────────────────────────────────────────────────

export interface DraftPlan {
  date: string;
  format: "post" | "carousel";
  contentId: string;
  designId: string;
  title: string;
}

function parseOrThrow(schema: { safeParse: (v: unknown) => { success: true; data: unknown } | { success: false; error: { issues: { path: (string | number | symbol)[]; message: string }[] } } }, value: unknown, label: string): unknown {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const detail = parsed.error.issues.map(issue => `${issue.path.map(String).join(".")}: ${issue.message}`).join("; ");
    throw new StoreError("validation", `${label} inválido: ${detail}`);
  }
  return parsed.data;
}

interface DesignInput {
  date: string;
  format: "post" | "carousel";
  bankIndex: number;
  topic: Topic;
  seed: number;
  nowTs: number;
}

function contentInput(plan: DesignInput, caption: string): Record<string, unknown> {
  return {
    id: `${AUTO_PREFIX}${plan.date}`,
    designId: `${AUTO_PREFIX}${plan.date}`,
    title: plan.topic.title,
    format: plan.format === "carousel" ? "carrusel" : "post",
    status: "Borrador",
    scheduledDate: plan.date,
    caption,
    slides: plan.format === "carousel" ? buildSlides(plan.topic) : undefined,
    createdAt: plan.nowTs,
    updatedAt: plan.nowTs,
  };
}

function designInput(plan: DesignInput, caption: string): Record<string, unknown> {
  const family = DESIGN_FAMILY[plan.format];
  const variant = VISUAL_VARIANTS[(plan.seed >>> 3) % VISUAL_VARIANTS.length]!;
  return {
    id: `${AUTO_PREFIX}${plan.date}`,
    title: plan.topic.title,
    format: plan.format,
    visualFamilyId: family,
    artDirection: {
      visualFamilyId: family,
      composition: { layout: variant.layout, density: variant.density, heroElement: variant.heroElement },
      colorStrategy: { accent: variant.accent, secondary: variant.secondary, glowIntensity: variant.glowIntensity },
      typographyHierarchy: { titleFont: "Montserrat", titleSizePx: variant.titleSizePx, letterSpacingEm: 0.02, weight: variant.weight },
      visualAssets: { showLinDevStar: true, showHandleBadge: true, connectingLines: variant.connectingLines, gridLines: variant.gridLines },
    },
    content: {
      eyebrow: badgedEyebrow(plan.bankIndex),
      title: plan.topic.title,
      subtitle: plan.topic.subtitle ?? (plan.format === "carousel" ? undefined : "Arquitectura privada de agentes y automatización sin fricción."),
      bodyText: plan.topic.body,
      badge: "EL QUE RESPONDE PRIMERO, VENDE.",
      ctaText: plan.topic.cta,
      slides: plan.format === "carousel" ? buildSlides(plan.topic) : undefined,
    },
    status: "Borrador",
    createdAt: plan.nowTs,
    updatedAt: plan.nowTs,
    scheduledDate: plan.date,
  };
}

/** Crea (idempotente por fecha) los borradores `auto_<fecha>` de los próximos días. */
export async function ensureAutonomousPlan(st: OwnerStore, now: number, config: AutonomousConfig): Promise<DraftPlan[]> {
  const schedule = await weeklySchedule(st);
  const today = bogotaDate(now);
  const exclude = await recentTitles(st);
  const created: DraftPlan[] = [];
  for (let offset = 1; offset <= config.lookAheadDays; offset++) {
    const date = addDays(today, offset);
    const contentId = `${AUTO_PREFIX}${date}`;
    const exists = await st.db.prepare("SELECT id FROM contents WHERE owner_id = ? AND id = ?")
      .bind(st.ownerId, contentId).first();
    if (exists) continue;
    const format = autonomousFormatForDate(schedule, date, config);
    if (!format) continue;
    const seed = fnv1a(`${date}|${format}|lindev`);
    const selection = pickTopic(seed, exclude);
    const caption = composeCaption(selection.topic, date, seed);
    const nowTs = nowMs(st);
    const plan: DesignInput = { date, format, bankIndex: selection.bankIndex, topic: selection.topic, seed, nowTs };
    // El diseño primero: createContent valida que designId exista en el owner.
    await marketing.createDesign(st, designRecordSchema.parse(designInput(plan, caption)));
    await marketing.createContent(st, contentItemSchema.parse(contentInput(plan, caption)));
    created.push({ date, format, contentId, designId: contentId, title: selection.topic.title });
  }
  await marketing.metaSet(st, "autopublish_last_planned", today);
  return created;
}

/** Borradores (Borrador, sin trabajo y dentro de la ventana) listos para render. */
export interface PendingPlan {
  date: string;
  format: "post" | "carousel";
  contentId: string;
  designId: string;
  caption: string;
  title: string;
  /** CreativeDesignRecord completo, tal como el renderizador lo consume. */
  design: unknown;
}

export async function listPendingDesigns(st: OwnerStore, limit = 3): Promise<PendingPlan[]> {
  const config = await getAutonomousConfig(st);
  await ensureAutonomousPlan(st, Date.now(), config);
  const rows = await st.db
    .prepare("SELECT data FROM contents WHERE owner_id = ? AND id LIKE ? AND status = 'Borrador' ORDER BY id ASC LIMIT ?")
    .bind(st.ownerId, `${AUTO_PREFIX}%`, limit)
    .all<{ data: string }>();
  const pending: PendingPlan[] = [];
  for (const row of rows.results) {
    try {
      const content = JSON.parse(row.data) as { id: string; format: string; caption: string; title: string; designId?: string };
      const format = content.format === "carrusel" ? "carousel" : content.format === "post" ? "post" : null;
      if (!format || !content.designId) continue;
      const designRow = await st.db.prepare("SELECT data, status FROM designs WHERE owner_id = ? AND id = ?")
        .bind(st.ownerId, content.designId).first<{ data: string; status: string }>();
      if (!designRow || designRow.status !== "Borrador") continue;
      const date = content.id.slice(AUTO_PREFIX.length);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      if (await autopublishStore.jobByOriginRef(st, date)) continue; // ya programado
      pending.push({
        date,
        format,
        contentId: content.id,
        designId: content.designId,
        caption: content.caption,
        title: content.title,
        design: JSON.parse(designRow.data),
      });
    } catch { continue; }
  }
  return pending;
}

/** Regenera un borrador pendiente: no toca piezas aprobadas ni trabajos programados. */
export async function regeneratePendingDesign(st: OwnerStore, date: string): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new StoreError("validation", "fecha inválida: usa YYYY-MM-DD");
  const contentId = `${AUTO_PREFIX}${date}`;
  const designId = `${AUTO_PREFIX}${date}`;
  if (await autopublishStore.jobByOriginRef(st, date)) {
    throw new StoreError("duplicate", "La fecha ya tiene un trabajo programado; cancela el trabajo antes de regenerar");
  }
  const contentRow = await st.db.prepare("SELECT status FROM contents WHERE owner_id = ? AND id = ?")
    .bind(st.ownerId, contentId).first<{ status: string }>();
  if (!contentRow) throw new StoreError("not-found", "No hay borrador para esa fecha");
  if (contentRow!.status === "Aprobado") {
    throw new StoreError("validation", "La pieza ya está aprobada; cancela el trabajo para poder regenerarla");
  }
  const config = await getAutonomousConfig(st);
  const schedule = await weeklySchedule(st);
  const format = autonomousFormatForDate(schedule, date, config);
  if (!format) throw new StoreError("validation", "El calendario semanal no permite un formato autónomo esa fecha");
  const rotateSeed = fnv1a(`${date}#${Math.floor(Date.now() / 1000)}|REGEN`);
  const selection = pickTopic(rotateSeed, await recentTitles(st));
  const caption = composeCaption(selection.topic, `${date}#`+ (Math.floor(Date.now() / 1000) % 10_000), rotateSeed);
  const nowTs = nowMs(st);
  const plan: DesignInput = { date, format, bankIndex: selection.bankIndex, topic: selection.topic, seed: rotateSeed, nowTs };
  parseOrThrow(contentItemSchema, contentInput(plan, caption), "ContentItem");
  parseOrThrow(designRecordSchema, designInput(plan, caption), "Design");
  await marketing.updateContent(st, contentId, contentItemSchema.parse(contentInput(plan, caption)));
  await marketing.updateDesign(st, designId, designRecordSchema.parse(designInput(plan, caption)));
}

/** Vista del panel: estado por fecha de los próximos días. */
export interface PlanningDay {
  date: string;
  format: string | null;
  stage: "listo" | "pendiente_render" | "sin_formato" | "publicado" | "otro";
  jobStatus?: AutoPublishJobRecord["status"];
}

export async function planningOverview(st: OwnerStore, now = Date.now(), days = 5): Promise<{ dates: PlanningDay[] }> {
  const config = await getAutonomousConfig(st);
  const schedule = await weeklySchedule(st);
  const today = bogotaDate(now);
  const dates: PlanningDay[] = [];
  for (let offset = 1; offset <= days; offset++) {
    const date = addDays(today, offset);
    const format = autonomousFormatForDate(schedule, date, config);
    if (!format) { dates.push({ date, format: null, stage: "sin_formato" }); continue; }
    const job = await autopublishStore.jobByOriginRef(st, date);
    if (job) {
      dates.push({ date, format, jobStatus: job.status, stage: job.status === "published" ? "publicado" : job.status === "pending" || job.status === "processing" ? "listo" : "otro" });
      continue;
    }
    dates.push({ date, format, stage: "pendiente_render" });
  }
  return { dates };
}
