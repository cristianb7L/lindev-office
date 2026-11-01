import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, readdirSync, readFileSync as rfs } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { getPlatformProxy, unstable_splitSqlQuery } from "wrangler";
import { encryptToken, requiredScopes } from "../src/meta/connector";
import * as store from "../src/db/autopublish-store";
import { runAutoPublish, setRuntimeMode } from "../src/autopublish/runner";
import * as marketing from "../src/db/store";
import { mockGraph, NOW } from "./autopublish-helpers";
import { LocalD1Database } from "./sqlite-local.cjs";
import type { OwnerStore } from "../src/db/types";
import type { AutoPublishEnv } from "../src/autopublish/types";
import type { RenderableDesign } from "../src/autopublish/render";

const OWNER = "test-owner";
const DATE = "2026-11-01"; // domingo, 17:00 UTC = 12:00 Bogotá

function envFor(db: unknown, now = NOW): AutoPublishEnv {
  return {
    DB: db as unknown as D1Database,
    OWNER_GITHUB_ID: OWNER,
    META_APP_ID: "123",
    META_APP_SECRET: "synthetic-app-secret",
    META_ENCRYPTION_SECRET: "synthetic-encryption-secret",
    META_LOGIN_CONFIG_ID: "987654321",
    AUTOPUBLISH_ENABLED: "true",
    AUTOPUBLISH_PUBLIC_ORIGIN: "https://office.test",
  };
}

const DESIGN: RenderableDesign = {
  format: "post",
  visualFamilyId: "P01_editorial_impact",
  artDirection: {
    visualFamilyId: "P01_editorial_impact",
    composition: { layout: "asymmetric", density: "spacious", heroElement: "typography" },
    colorStrategy: { accent: "#00C2FF", secondary: "#7B2FFF", glowIntensity: 0.55 },
    typographyHierarchy: { titleFont: "Montserrat", titleSizePx: 56, letterSpacingEm: 0.02, weight: 700 },
    visualAssets: { showLinDevStar: true, showHandleBadge: true, connectingLines: false, gridLines: true },
  },
  content: {
    eyebrow: "INTELIGENCIA APLICADA",
    title: "La IA necesita dirección.",
    subtitle: "Del propósito a la arquitectura.",
    bodyText: "Define el objetivo. Conecta el contexto. Mantén la revisión humana en cada decisión importante.",
    badge: "INGENIERÍA CON INTENCIÓN",
    ctaText: "Exploremos tu próximo proyecto.",
  },
};

async function insertRow(db: unknown, table: string, data: Record<string, unknown>): Promise<void> {
  await (db as D1Database)
    .prepare(`INSERT INTO ${table} (id, owner_id, data, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(data.id, OWNER, JSON.stringify(data), data.status, data.createdAt ?? NOW, data.updatedAt ?? NOW)
    .run();
}

test("D1 workerd Fase 3: render autónomo del borrador → trabajo → publicación (sin navegador, sin acción externa)", async () => {
  const persistPath = mkdtempSync(path.join(tmpdir(), "lindev-render-phase3-"));
  const start = () =>
    getPlatformProxy({
      configPath: path.join(__dirname, "../wrangler.d1local.jsonc"),
      envFiles: [path.join(__dirname, "fixtures/empty.env")],
      persist: { path: persistPath }, remoteBindings: false,
    });
  let proxy = await start();
  const mock = mockGraph();
  const db = proxy.env.DB as D1Database;
  try {
    for (const name of readdirSync(path.join(__dirname, "../migrations")).filter((n) => n.endsWith(".sql")).sort()) {
      const sql = readFileSync(path.join(__dirname, "../migrations", name), "utf8");
      await db.batch(unstable_splitSqlQuery(sql).map((s: string) => db.prepare(s)));
    }
    const st: OwnerStore = { db, ownerId: OWNER, now: () => NOW };
    const env = envFor(db);
    // Conexión Instagram.
    await store.createMetaConnection(st, {
      id: "instagram_page", platform: "instagram", pageId: "page", instagramAccountId: "ig",
      accountType: "BUSINESS", tokenEncrypted: await encryptToken(env.META_ENCRYPTION_SECRET!, "synthetic-page-token"),
      scopes: requiredScopes("instagram"), createdAt: NOW, updatedAt: NOW,
    });
    // Calendario: post todos los días (hoy domingo es post).
    await marketing.metaSet(st, "autopublish_weekly_schedule", JSON.stringify({ sunday: ["post"] }));
    // Runtime activo.
    await setRuntimeMode(st, "active", NOW);
    // Borrador de hoy sin trabajo (la pieza del 31 oct ya se publicó y no se repite).
    await insertRow(db, "contents", {
      id: `auto_${DATE}`, designId: `auto_${DATE}`, title: DESIGN.content.title, format: "post", status: "Borrador",
      scheduledDate: DATE, caption: "La IA necesita dirección.\n\nDel propósito a la arquitectura.\n\nDefine el objetivo. Conecta el contexto. Mantén la revisión humana en cada decisión importante.\n\nExploremos tu próximo proyecto.",
      createdAt: NOW, updatedAt: NOW,
    });
    await insertRow(db, "designs", { id: `auto_${DATE}`, title: DESIGN.content.title, format: "post", visualFamilyId: DESIGN.visualFamilyId, status: "Borrador",
      artDirection: DESIGN.artDirection, content: DESIGN.content, createdAt: NOW, updatedAt: NOW, scheduledDate: DATE });

    const report = await runAutoPublish(env, NOW);
    assert.equal(report.gate, "active");
    assert.equal(report.rendered, 1, "debe renderizar un JPEG y crear el trabajo");
    assert.equal(report.processed, 1, "debe procesar el trabajo creado");
    const job = await store.jobByOriginRef(st, DATE);
    assert.ok(job, "trabajo autónomo creado por fecha");
    assert.equal(job.origin, "autonomous");
    assert.equal(job.platform, "instagram");
    assert.equal(job.contentType, "post");
    assert.equal(job.status, "published", "publicado tras render + POST + confirmación GET");
    assert.ok(job.mediaIds?.length, "con medios asociados");
    // Un solo commit de publicación (media_publish), sin repetición.
    const publishes = mock.calls.filter((c) => c.body !== null && c.path.endsWith("/media_publish"));
    assert.equal(publishes.length, 1, `commits de publicación inesperados: ${publishes.length}`);
    // El contenido y el diseño quedaron aprobados.
    const content = (await marketing.getContent(st, `auto_${DATE}`)).record;
    const design = (await marketing.getDesign(st, `auto_${DATE}`)).record;
    assert.equal(content.status, "Aprobado");
    assert.equal(design.status, "Aprobado");
  } finally { mock.restore(); await proxy.dispose(); }
});
