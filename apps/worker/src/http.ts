/**
 * Utilidades HTTP compartidas: respuestas JSON, lectura de cuerpo y manejo seguro.
 *
 * Módulo independiente (sin imports de index.ts ni de routes) para evitar
 * dependencias circulares. index.ts y autopublish/routes.ts lo importan.
 */

import { StoreError, httpStatusForStoreError } from "./db/types";

/** Respuesta JSON codificada con charset utf-8. */
export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}

/** Lee el cuerpo de una solicitud como JSON, con límite de bytes. */
export async function readJsonBody(request: Request, limitBytes = 8 * 1024 * 1024): Promise<unknown> {
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  if (reader) {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > limitBytes) {
          await reader.cancel();
          throw new StoreError("validation", `cuerpo demasiado grande (máximo ${limitBytes} bytes)`);
        }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } finally { reader.releaseLock(); }
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new StoreError("validation", "cuerpo no es JSON válido");
  }
}

/** Traduce StoreError → Response; valida también que no sea otro error. */
export function safeApi(handler: () => Promise<Response>): Promise<Response> {
  return handler().catch((err: unknown) => {
    if (err instanceof StoreError) return storeErrorToResponse(err);
    return json(500, { ok: false, error: "error interno de la API" });
  });
}

function storeErrorToResponse(err: StoreError): Response {
  return json(httpStatusForStoreError(err), {
    ok: false,
    error: err.message,
    ...(err.detail ? { detail: err.detail } : {}),
  });
}
