import { AI_LIMITS, type AiStatus, type ReasoningEffort } from "@office/shared/ai";

export interface DeepSeekEnv {
  DEEPSEEK_API_KEY?: string;
  DEEPSEEK_BASE_URL?: string;
  DEEPSEEK_MODEL?: string;
}

export class AiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export function configuration(env: DeepSeekEnv): AiStatus {
  const base = (env.DEEPSEEK_BASE_URL?.trim() || "https://api.deepseek.com").replace(/\/$/, "");
  const model = env.DEEPSEEK_MODEL?.trim() || "deepseek-flash";
  // Never send credentials to a configurable third party or a redirected host.
  const valid = base === "https://api.deepseek.com" && model === "deepseek-flash";
  const ready = valid && Boolean(env.DEEPSEEK_API_KEY?.trim());
  return {
    ready, model: "deepseek-flash", limits: AI_LIMITS,
    message: !valid ? "Configuración inválida: usa la URL oficial y el modelo deepseek-flash."
      : !ready ? "LinDev AI no operativo: falta DEEPSEEK_API_KEY en el servidor."
        : "Configurado. La clave y el saldo se comprobarán al enviar un mensaje.",
  };
}

export type ProviderMessage = { role: "system" | "user" | "assistant"; content: string };

export async function complete(env: DeepSeekEnv, messages: ProviderMessage[], effort: ReasoningEffort,
  fetcher: typeof fetch = fetch, timeoutMs: number = AI_LIMITS.timeoutMs) {
  const config = configuration(env);
  if (!config.ready) throw new AiError(503, "ai_configuration", config.message);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const base = (env.DEEPSEEK_BASE_URL?.trim() || "https://api.deepseek.com").replace(/\/$/, "");
    const response = await fetcher(`${base}/chat/completions`, {
      method: "POST", redirect: "error", signal: controller.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${env.DEEPSEEK_API_KEY!.trim()}` },
      body: JSON.stringify({
        model: config.model, messages, stream: false,
        reasoning_effort: effort,
        thinking: { type: effort === "none" ? "disabled" : "enabled" },
        max_tokens: AI_LIMITS.outputTokens[effort],
        // No tools, web search, actions or automatic retries.
      }),
    });
    if (!response.ok) {
      const errors: Record<number, [number, string, string]> = {
        401: [503, "ai_invalid_key", "DeepSeek rechazó la API key. Revisa la configuración privada del servidor."],
        402: [503, "ai_balance", "LinDev AI no operativo: saldo insuficiente en DeepSeek."],
        429: [429, "ai_rate_limit", "DeepSeek alcanzó el límite de solicitudes. Espera antes de volver a enviar."],
        400: [502, "ai_parameters", "DeepSeek rechazó los parámetros de la solicitud."],
        422: [502, "ai_parameters", "DeepSeek rechazó los parámetros de la solicitud."],
      };
      const [status, code, message] = errors[response.status] ?? [502, "ai_unavailable", "DeepSeek no está disponible. Inténtalo más tarde."];
      // Never echo/log upstream bodies, which may contain credentials or input.
      await response.body?.cancel();
      throw new AiError(status, code, message);
    }
    const body = await response.json() as {
      choices?: Array<{ message?: { content?: unknown; tool_calls?: unknown }; finish_reason?: string }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const choice = body.choices?.[0];
    if (choice?.message?.tool_calls) throw new AiError(502, "ai_response", "Respuesta no admitida: LinDev AI es de solo lectura.");
    const answer = choice?.message?.content;
    if (typeof answer !== "string" || !answer.trim() || answer.length > 64000) {
      throw new AiError(502, "ai_empty", choice?.finish_reason === "length"
        ? "Se agotó el límite de tokens antes de obtener una respuesta. Prueba el modo rápido."
        : "DeepSeek no devolvió una respuesta de texto válida.");
    }
    const count = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : 0;
    return {
      answer, truncated: choice?.finish_reason === "length",
      usage: { promptTokens: count(body.usage?.prompt_tokens), completionTokens: count(body.usage?.completion_tokens) },
    };
  } catch (error) {
    if (error instanceof AiError) throw error;
    throw new AiError(controller.signal.aborted ? 504 : 502,
      controller.signal.aborted ? "ai_timeout" : "ai_connection",
      controller.signal.aborted ? "DeepSeek superó el tiempo de espera. No se reintentó la solicitud."
        : "No se pudo conectar con DeepSeek. No se reintentó la solicitud.");
  } finally { clearTimeout(timer); }
}
