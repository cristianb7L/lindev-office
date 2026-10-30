import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { computeSha256Hex } from "@office/shared/backup";
import { creativeDirector } from "../src/lib/creative-engine/director";
import { INITIAL_FAMILIES } from "../src/lib/creative-engine/renderers";
import {
  getCreativeDesigns,
  getRecentFamilyUsage,
  saveCreativeDesign,
} from "../src/lib/creative-engine/storage";
import {
  buildBackupFile,
  computeImportConflicts,
  importVerifiedBackup,
  verifyBackup,
  type BackupFile,
} from "../src/lib/backup";
import { createDefaultSlides, saveCampaign, saveContent } from "../src/lib/marketing-storage";

const memory = new Map<string, string>();
const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => { memory.set(key, value); } };
Object.defineProperty(globalThis, "window", { value: {}, configurable: true });
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
beforeEach(() => memory.clear());

/**
 * Semilla completa y realista: 2 campañas, 3 piezas (carrusel con 5 slides +
 * reel linkeado a diseño + post aprobado), 2 diseños e historial de familias.
 */
function seedFullStorage(): void {
  saveCampaign({ name: "Lanzamiento Studio", objective: "Autoridad técnica", targetAudience: "Founders/CEOs", startDate: "2026-11-01", endDate: "2026-11-30", status: "Activa" });
  saveCampaign({ name: "Carrusel educativo", objective: "Educación", targetAudience: "CTOs e ingenieros", startDate: "2026-12-01", endDate: "2026-12-15", status: "Planificada" });

  saveContent({ title: "Carrusel panorámico", format: "carrusel", status: "Borrador", scheduledDate: "2026-11-05", caption: "Caption con etiqueta suelta #sinhashtag para demostrar conservación", campaignId: "camp_seed", slides: createDefaultSlides("Carrusel panorámico") });
  const reelProposal = creativeDirector.generateProposals({ format: "reel", topic: "Arquitectura multiagente", objective: "brand_authority", audience: "founders_ceos", manualFamilyId: INITIAL_FAMILIES.reel })[0];
  const reelDesign = saveCreativeDesign({ title: reelProposal.content.title, format: "reel", visualFamilyId: reelProposal.family.id, artDirection: reelProposal.artDirection, content: reelProposal.content, status: "Borrador" });
  saveContent({ title: "Reel de apertura", format: "reel", status: "Revisión", scheduledDate: "2026-11-06", caption: "\nCaption  procedente del  diseño\n", campaignId: "camp_seed", designId: reelDesign.id });
  saveContent({ title: "Post estático", format: "post", status: "Aprobado", scheduledDate: "2026-11-07", caption: "Post aprobado sin contenido dinámico", campaignId: "camp_seed", slides: createDefaultSlides("Post estático") });

  // Datos legacy: una pieza guardada antes de la sanitización conserva hashtags.
  const legacyContents = JSON.parse(memory.get("lindev_marketing_contents")!) as Array<{ id: string; caption: string }>;
  legacyContents[0].caption = "Caption legacy #throwback con historial";
  memory.set("lindev_marketing_contents", JSON.stringify(legacyContents));

  const carouselProposal = creativeDirector.generateProposals({ format: "carousel", topic: "Automatización de campañas", objective: "lead_generation", audience: "agency_owners", manualFamilyId: INITIAL_FAMILIES.carousel })[0];
  saveCreativeDesign({ title: carouselProposal.content.title, format: "carousel", visualFamilyId: carouselProposal.family.id, artDirection: carouselProposal.artDirection, content: carouselProposal.content, status: "Borrador" });
}

function clone(value: unknown): BackupFile {
  return JSON.parse(JSON.stringify(value)) as BackupFile;
}

test("el backup captura las cadenas crudas de localStorage byte a byte", async () => {
  seedFullStorage();
  const rawCampaigns = memory.get("lindev_marketing_campaigns")!;
  const rawContents = memory.get("lindev_marketing_contents")!;
  const file = await buildBackupFile("mac-cristian-test");

  assert.equal(file.format, "lindev-office-backup-v1");
  assert.equal(file.version, 1);
  assert.equal(file.entries.lindev_marketing_campaigns.raw, rawCampaigns);
  assert.equal(file.entries.lindev_marketing_contents.raw, rawContents);
  assert.equal(file.entries.lindev_marketing_campaigns.checksum, await computeSha256Hex(rawCampaigns));

  const { valid, report } = await verifyBackup(file);
  assert.equal(valid, true);
  assert.deepEqual(
    report.keys.map((k) => k.itemCount),
    [2, 3, 2, 2],
    "2 campañas, 3 contenidos, 2 diseños, 2 usos de familia",
  );
  assert.equal(report.totalItems, 9);
});

test("la restauración es fiel: reconstruye el estado completo sin normalizar nada", async () => {
  seedFullStorage();
  const file = await buildBackupFile("mac-cristian");
  const snapshotDesigns = memory.get("lindev_creative_designs")!;
  const snapshotContents = memory.get("lindev_marketing_contents")!;

  memory.clear(); // simula pérdida total del dispositivo
  const report = await importVerifiedBackup(file);

  assert.deepEqual(
    [...report.written].sort(),
    ["lindev_creative_designs", "lindev_creative_history", "lindev_marketing_campaigns", "lindev_marketing_contents"],
  );
  assert.deepEqual(report.conflicts, []);

  assert.equal(memory.get("lindev_marketing_contents"), snapshotContents, "contenido byte a byte");
  assert.equal(memory.get("lindev_creative_designs"), snapshotDesigns, "diseños byte a byte");

  const campaigns = JSON.parse(memory.get("lindev_marketing_campaigns")!) as { status: string }[];
  assert.equal(campaigns.length, 2);
  assert.ok(campaigns.some((c) => c.status === "Activa"));

  const contents = JSON.parse(memory.get("lindev_marketing_contents")!) as { caption: string }[];
  assert.ok(
    contents.some((c) => c.caption.includes("#throwback")),
    "el hashtag del dato legacy se conserva tal cual (el backup no reescribe datos)",
  );

  assert.equal(getRecentFamilyUsage("reel").length, 1, "el historial de familias restaure la penalización de repetición");
  assert.deepEqual(getCreativeDesigns().map((d) => d.format), ["carousel", "reel"], "más reciente primero, tal como los guardó la app");
});

test("la verificación detecta manipulación (checksum) y bloquea la importación", async () => {
  seedFullStorage();
  const file = clone(await buildBackupFile());
  const raw = JSON.parse(file.entries.lindev_marketing_campaigns.raw!) as Array<Record<string, unknown>>;
  const tamperedRaw = (file.entries.lindev_marketing_campaigns.raw as string).replace('"Activa"', '"Pausada"');
  assert.notEqual(tamperedRaw, file.entries.lindev_marketing_campaigns.raw, "el test manipula una cadena válida");
  void raw;

  file.entries.lindev_marketing_campaigns.raw = tamperedRaw;
  const { valid, report } = await verifyBackup(file);
  assert.equal(valid, false);
  const campaignsKey = report.keys.find((k) => k.key === "lindev_marketing_campaigns")!;
  assert.ok(campaignsKey.issues.some((i) => i.message.includes("checksum")), `issue de checksum: ${JSON.stringify(campaignsKey.issues)}`);

  const contentsKey = report.keys.find((k) => k.key === "lindev_marketing_contents")!;
  assert.equal(contentsKey.valid, true, "las piezas intocadas siguen válidas");

  await assert.rejects(
    () => importVerifiedBackup(file, { overwrite: true }),
    /no pasó la verificación/,
    "importación bloqueada con el archivo adulterado",
  );
});

test("conflicto entre dispositivos no sobrescribe sin confirmación explícita", async () => {
  seedFullStorage();
  const file = await buildBackupFile("mac-cristian");
  const localAnterior = memory.get("lindev_marketing_campaigns")!;

  // Trabajo divergente originado en otro dispositivo.
  saveCampaign({ name: "Campaña de otro dispositivo", objective: "otro", targetAudience: "n/d", startDate: "2027-01-01", endDate: "2027-01-08", status: "Planificada" });

  const conflicts = await computeImportConflicts(file);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].key, "lindev_marketing_campaigns");

  const sinConfirmar = await importVerifiedBackup(file, { overwrite: false });
  assert.deepEqual(
    sinConfirmar.written,
    [],
    "restauración atómica: con conflicto pendiente no se escribe ninguna clave",
  );
  assert.ok(sinConfirmar.skipped.some((s) => s.key === "lindev_marketing_campaigns"));
  assert.ok(memory.get("lindev_marketing_campaigns")!.includes("otro dispositivo"), "estado local divergente intacto");

  const confirmado = await importVerifiedBackup(file, { overwrite: true });
  assert.ok(confirmado.written.includes("lindev_marketing_campaigns"));
  assert.ok(memory.get("lindev_marketing_campaigns")!.includes("Lanzamiento Studio"), "tras confirmación, gana el backup");
  assert.equal(localAnterior, file.entries.lindev_marketing_campaigns.raw, "el backup restauró el estado original");
});

test("un registro corrupto invalida el backup sin destruir los datos válidos", async () => {
  seedFullStorage();
  const designs = JSON.parse(memory.get("lindev_creative_designs")!) as unknown[];
  designs.push({ id: "cd_roto", title: "diseño antiguo incompleto" });
  memory.set("lindev_creative_designs", JSON.stringify(designs));

  const file = await buildBackupFile();
  assert.equal(file.entries.lindev_creative_designs.checksum, await computeSha256Hex(memory.get("lindev_creative_designs")!), "el backup refleja el estado corrupto tal cual");

  const { valid, report } = await verifyBackup(file);
  assert.equal(valid, false, "un diseño roto invalida el backup completo");
  const designsKey = report.keys.find((k) => k.key === "lindev_creative_designs")!;
  assert.ok(designsKey.issues.some((i) => i.id === "cd_roto"), "el reporte apunta al id del registro responsable");

  const contentsKey = report.keys.find((k) => k.key === "lindev_marketing_contents")!;
  assert.equal(contentsKey.valid, true, "las piezas válidas no se dañan por el registro corrupto");
});

test("dispositivo vacío: claves ausentes se representan con raw null y son válidas", async () => {
  const file = await buildBackupFile("nuevo-dispositivo");
  assert.equal(file.entries.lindev_marketing_campaigns.raw, null);
  assert.equal(file.entries.lindev_creative_history.checksum, "");
  const { valid, report, file: parsed } = await verifyBackup(file);
  assert.equal(valid, true);
  assert.equal(report.totalItems, 0);
  assert.ok(parsed, "la verificación devuelve el archivo tolerado");
});

test("campos futuros desconocidos sobreviven a la verificación (passthrough sin pérdida)", async () => {
  seedFullStorage();
  const file = clone(await buildBackupFile());
  const enriched = (file.entries.lindev_marketing_campaigns.raw as string).replace(
    '"objective":"Autoridad técnica"',
    '"objective":"Autoridad técnica","canalExterno":"google-ads"',
  );
  assert.notEqual(enriched, file.entries.lindev_marketing_campaigns.raw, "el test ajusta una cadena a JSON compatible");
  file.entries.lindev_marketing_campaigns.raw = enriched;
  file.entries.lindev_marketing_campaigns.checksum = await computeSha256Hex(enriched);

  const { valid, file: parsed } = await verifyBackup(file);
  assert.equal(valid, true);
  const campaigns = JSON.parse(parsed!.entries.lindev_marketing_campaigns.raw!) as Array<Record<string, string>>;
  assert.ok(
    campaigns.some((c) => c.canalExterno === "google-ads"),
    "los campos nuevos se conservan sin rechazo",
  );
});
