/**
 * Worker privado de LinDev Office — Fase 0 (estructura, sin bindings).
 *
 * - fetch: sirve /api/* (arroja JSON) + assets estáticos de apps/web/out.
 * - scheduled: se dispara el Cron `0 17 * * *` (12:00 Bogotá), en DRY-RUN.
 *
 * Lo que NO hace este archivo (por diseño):
 * - No llama a Meta, no tiene ni toca secretos, no accede a D1 (bindings no
 *   creados aún), no despliega nada por su cuenta.
 */

export interface Env {
  /**
   * ASSETS es inyectado por Wrangler cuando `assets` está configurado.
   * Declarado opcional para tests sin binding.
   */
  ASSETS?: { fetch: typeof fetch };
  // DB?: D1Database;      // Fase 2 — con aprobación
  // MEDIA_BUCKET?: R2Bucket; // NO usado: R2 exige suscripción; medios van al media-worker público

  /**
   * Variables PÚBLICAS de Access (no secretos). Se completan tras
   * "Protect this Worker behind Access" en el dashboard de Cloudflare.
   */
  TEAM_DOMAIN?: string;
  POLICY_AUD?: string;
}

import { verifyAccessRequest } from "./auth";

const API_BASE_PATH = "/api";

interface ApiRouteContext {
  request: Request;
  url: URL;
  env: Env;
  ctx: ExecutionContext;
}

type ApiRoute = {
  method: string;
  match: (url: URL) => boolean;
  handler: (routeCtx: ApiRouteContext) => Promise<Response> | Response;
};

// ── Rutas de diagnóstico de Fase 0 (públicas y sin datos; Access las tapará) ──

const ROUTES: ApiRoute[] = [
  {
    method: "GET",
    match: (url) => url.pathname === `${API_BASE_PATH}/health`,
    handler: ({ env }) =>
      new Response(
        JSON.stringify({
          ok: true,
          service: "lindev-office-worker",
          phase: "0-estructura",
          dryRun: true,
          hasAssets: Boolean(env.ASSETS),
          publishCron: "0 17 * * * (12:00 Bogotá)",
          dataBound: false,
        }, null, 2),
        { status: 200, headers: { "content-type": "application/json; charset=utf-8" } },
      ),
  },
  {
    method: "GET",
    match: (url) => url.pathname === `${API_BASE_PATH}/whoami`,
    handler: async ({ request, env }) => {
      const verification = await verifyAccessRequest(request, {
        teamDomain: env.TEAM_DOMAIN,
        policyAud: env.POLICY_AUD,
      });
      if ("configPending" in verification) {
        // Canario: mejor mensaje accionable que un 403 confuso.
        return new Response(
          JSON.stringify({
            ok: false,
            configPending: true,
            message: "Access conectado en el edge, pero el Worker aún no recibe TEAM_DOMAIN/POLICY_AUD.",
          }, null, 2),
          { status: 200, headers: { "content-type": "application/json; charset=utf-8" } },
        );
      }
      if (!verification.ok) {
        return jsonError(verification.status ?? 403, verification.reason ?? "no autorizado");
      }
      return new Response(
        JSON.stringify({ ok: true, email: verification.identity?.email, verifiedAt: verification.identity?.verifiedAt }, null, 2),
        { status: 200, headers: { "content-type": "application/json; charset=utf-8" } },
      );
    },
  },
];

async function handleApiRequest(routeCtx: ApiRouteContext): Promise<Response> {
  for (const route of ROUTES) {
    if (route.method === routeCtx.request.method && route.match(routeCtx.url)) {
      return route.handler(routeCtx);
    }
  }
  return jsonError(404, `ruta no encontrada: ${routeCtx.request.method} ${routeCtx.url.pathname}`);
}

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ ok: false, error: message }, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

// ── Entradas de la plataforma ─────────────────────────────────────────────

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === `${API_BASE_PATH}` || url.pathname.startsWith(`${API_BASE_PATH}/`)) {
      return handleApiRequest({ request, url, env, ctx });
    }
    // Fuera de /api/*: comportamiento de assets estáticos (Next export, SPA).
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return jsonError(503, "assets no configurados: corre `pnpm --filter web build` antes de wrangler dev");
  },

  /**
   * Cron de AutoPublish (17:00 UTC = 12:00 Bogotá).
   * FASE 0: DRY-RUN observacional. No consulta Meta ni D1; solo deja un
   * registro auditable del disparo. La lógica real llega tras la aprobación
   * de despliegue y la verificación con cuentas reales de Meta.
   */
  async scheduled(_event: ScheduledController, _env: Env, ctx: ExecutionContext): Promise<void> {
    // waitUntil deja el trabajo en cola sin bloquear el runtime.
    ctx.waitUntil(
      (async () => {
        const firedAt = new Date().toISOString();
        console.log(JSON.stringify({
          cron: "autopublish",
          env: "dry-run",
          firedAt,
          note: "12:00 Bogotá — sin bindings: no se publicó nada por diseño",
        }));
      })(),
    );
  },
};
