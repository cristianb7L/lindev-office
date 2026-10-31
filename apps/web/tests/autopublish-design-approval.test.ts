import assert from "node:assert/strict";
import test from "node:test";

// Shim de localStorage ANTES de cargar el módulo de storage (usa el global).
const backing = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (key: string) => (backing.has(key) ? backing.get(key)! : null),
  setItem: (key: string, value: string) => { backing.set(key, String(value)); },
  removeItem: (key: string) => { backing.delete(key); },
};
// storage.ts exige window (typeof window === "undefined" devuelve vacío en Node).
(globalThis as Record<string, unknown>).window = (globalThis as Record<string, unknown>).window ?? (globalThis as Record<string, unknown>);

// eslint-disable-next-line @typescript-eslint/no-var-requires
const storage = require("../src/lib/creative-engine/storage");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { approvedContentOptions, mergeById } = require("../src/lib/autopublish-catalogue");

function designRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: "d_1",
    title: "La IA necesita dirección.",
    format: "post",
    visualFamilyId: "P01_editorial_impact",
    artDirection: {
      visualFamilyId: "P01_editorial_impact",
      composition: { layout: "asymmetric", density: "spacious", heroElement: "typography" },
      colorStrategy: { accent: "#00C2FF", secondary: "#7B2FFF", glowIntensity: 0.4 },
      typographyHierarchy: { titleFont: "Inter", titleSizePx: 96, letterSpacingEm: -0.04, weight: 800 },
      visualAssets: { showLinDevStar: true, showHandleBadge: true, connectingLines: true, gridLines: false },
    },
    content: { eyebrow: "LinDev", title: "La IA necesita dirección.", bodyText: "El arte sin dirección no comunica." },
    status: "Borrador",
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

/** Puerta que aplica AutoPublishView al crear un trabajo (mismo predicado). */
function autopublishGate(content: { status: string; designId?: string; design?: { status?: string } }) {
  const design = content.designId ? content.design : undefined;
  if (!design) return false;
  return design.status === "Aprobado";
}

test("aprobar un diseño existente conserva id, vínculo y no duplica", () => {
  const stored = storage.saveCreativeDesign(designRecord({ campaignId: undefined, scheduledDate: "2026-11-05" }));
  const approved = storage.saveCreativeDesign({ ...stored, status: "Aprobado" });
  assert.equal(approved.id, "d_1", "id original intacto");
  assert.ok(approved.updatedAt > approved.createdAt, "actualización registrada");
  const designs = storage.getCreativeDesigns();
  assert.equal(designs.length, 1, "sin duplicados: el existente se actualiza");
  assert.equal(designs[0].status, "Aprobado");
  assert.equal(designs[0].scheduledDate, "2026-11-05", "vínculo con la biblioteca conservado");
});

test("después de recargar: AutoPublish reconoce diseño aprobado vía catálogo fusionado", () => {
  // Simula recarga: el proveedor local relee localStorage; el cloud no aporta copia.
  const designs = storage.getCreativeDesigns();
  const content = { id: "c_1", title: "La IA necesita dirección.", status: "Aprobado", scheduledDate: "2026-11-05", updatedAt: 2000, designId: "d_1" };
  const catalogued = approvedContentOptions(mergeById([content as never], []));
  const design = designs.find((d: { id: string }) => d.id === catalogued[0].designId);
  assert.ok(design, "el diseño vinculado existe tras recargar");
  assert.ok(autopublishGate({ status: catalogued[0].status, designId: catalogued[0].designId, design }), "la puerta de AutoPublish pasa: diseño aprobado");
});

test("la puerta sigue cerrada para diseños en Borrador o sin diseño", () => {
  assert.equal(autopublishGate({ status: "Aprobado", designId: "d_x", design: { status: "Borrador" } }), false);
  assert.equal(autopublishGate({ status: "Aprobado", designId: undefined }), false);
});
