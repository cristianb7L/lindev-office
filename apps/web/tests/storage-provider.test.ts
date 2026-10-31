/**
 * Pruebas de storage-provider (Fase 3.2.4).
 *
 * Verifican:
 *   - El modo por defecto es 'local'.
 * *   - Local mode delega en marketing-storage (localStorage).
 *   - Cloud mode delega en apiClient (mocked).
 *   - localStorage NO se toca en modo cloud.
 *   - Cambiar de modo NO sincroniza ni migra datos automáticamente.
 *   - Los errores de cloud se propagan (no fallback silencioso).
 *   - Operaciones CRUD de campañas y contenidos en modo local.
 *   - Datos vacíos se manejan correctamente.
 */
import assert from "node:assert/strict";
import { test, beforeEach, afterEach } from "node:test";

// ── Mock de window y localStorage ──────────────────────────────────────

const memory = new Map<string, string>();
Object.defineProperty(globalThis, "window", { value: {}, configurable: true });
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => { memory.set(key, value); },
    removeItem: (key: string) => { memory.delete(key); },
    get length() { return memory.size; },
  },
  configurable: true,
});

beforeEach(() => memory.clear());
afterEach(() => {
  memory.clear();
  // Restaurar modo por defecto entre pruebas
  // (se hace importando y reseteando el módulo tras cada prueba)
});

// ── Helper para re-cargar storage-provider con estado limpio ──

async function loadStorageProvider() {
  // Eliminar de require.cache para re-cargar con estado fresco
  const mod = require.resolve("../src/lib/storage-provider.ts");
  delete require.cache[mod];
  const mod2 = require.resolve("../src/lib/api-client.ts");
  delete require.cache[mod2];
  const sp = await import("../src/lib/storage-provider.ts");
  const ac = await import("../src/lib/api-client.ts");
  return { sp, ac };
}

// ── Prueba 1: modo por defecto es 'local' ──

test("storage-provider: modo por defecto es 'local'", async () => {
  const { sp } = await loadStorageProvider();
  assert.equal(sp.getStorageMode(), "local", "el modo inicial debe ser 'local'");
});

// ── Prueba 2: setStorageMode/getStorageMode funcionan ──

test("storage-provider: setStorageMode y getStorageMode", async () => {
  const { sp } = await loadStorageProvider();
  sp.setStorageMode("cloud");
  assert.equal(sp.getStorageMode(), "cloud", "el modo debe ser 'cloud'");
  sp.setStorageMode("local");
  assert.equal(sp.getStorageMode(), "local", "el modo debe volver a 'local'");
});

// ── Prueba 3: localStorage NO se toca en modo cloud ──

test("storage-provider: cloud mode no lee ni escribe claves de negocio en localStorage", async () => {
  const { sp, ac } = await loadStorageProvider();

  // Mock de apiClient para modo cloud
  const campaignRecords: Record<string, unknown>[] = [];
  (ac.apiClient as any).listCampaigns = async () => campaignRecords;
  (ac.apiClient as any).createCampaign = async (input: any) => {
    const id = input.id || `camp_${Date.now()}`;
    campaignRecords.push({ ...input, id, source: "cloud" });
    return { id, source: "cloud" };
  };
  (ac.apiClient as any).getCampaign = async (id: string) => {
    const record = campaignRecords.find((r: any) => r.id === id);
    if (!record) throw new Error("not found");
    return { record, source: "cloud" };
  };
  (ac.apiClient as any).updateCampaign = async (id: string, input: any) => {
    const idx = campaignRecords.findIndex((r: any) => r.id === id);
    if (idx === -1) throw new Error("not found");
    campaignRecords[idx] = { ...campaignRecords[idx], ...input, source: "cloud" };
  };
  (ac.apiClient as any).deleteCampaign = async (id: string) => {
    const idx = campaignRecords.findIndex((r: any) => r.id === id);
    if (idx === -1) throw new Error("not found");
    campaignRecords.splice(idx, 1);
  };

  sp.setStorageMode("cloud");

  // Antes de guardar, localStorage no debe tener claves de negocio
  const businessKeys = ["lindev_marketing_campaigns", "lindev_marketing_contents"];
  for (const key of businessKeys) {
    assert.equal(localStorage.getItem(key), null, `${key} no debe escribirse en localStorage en modo cloud`);
  }

  // Guardar una campaña en modo cloud
  await sp.saveCampaign({ name: "Campaña Cloud", objective: "test", targetAudience: "test", startDate: "2026-01-01", endDate: "2026-12-31", status: "Planificada" });

  // Después de guardar, localStorage sigue sin tener claves de negocio
  for (const key of businessKeys) {
    assert.equal(localStorage.getItem(key), null, `${key} no debe escribirse en localStorage tras guardar en cloud`);
  }

  // Leer campañas en modo cloud no toca localStorage
  await sp.getCampaigns();
  for (const key of businessKeys) {
    assert.equal(localStorage.getItem(key), null, `${key} no debe escribirse en localStorage tras leer en cloud`);
  }

  sp.setStorageMode("local");
});

// ── Prueba 4: cambiar de modo NO sincroniza ni migra datos ──

test("storage-provider: cambiar de modo no borra ni sincroniza datos", async () => {
  const { sp, ac } = await loadStorageProvider();

  // Mock de apiClient para modo cloud (vacío, sin datos)
  (ac.apiClient as any).listCampaigns = async () => [];
  (ac.apiClient as any).createCampaign = async () => ({ id: "camp_mock", source: "cloud" });
  (ac.apiClient as any).getCampaign = async () => ({ record: {}, source: "cloud" });
  (ac.apiClient as any).updateCampaign = async () => {};
  (ac.apiClient as any).deleteCampaign = async () => {};

  // Guardar en local
  await sp.saveCampaign({ name: "Campaña Local", objective: "test", targetAudience: "test", startDate: "2026-01-01", endDate: "2026-12-31", status: "Planificada" });
  const localCampaigns = await sp.getCampaigns();
  assert.equal(localCampaigns.length, 1, "modo local tiene 1 campaña");

  // Cambiar a cloud (con apiClient mock vacío)
  sp.setStorageMode("cloud");
  const cloudCampaigns = await sp.getCampaigns();
  assert.equal(cloudCampaigns.length, 0, "modo cloud empieza vacío (no se migraron datos de local)");

  // Volver a local: los datos locales siguen ahí
  sp.setStorageMode("local");
  const localCampaigns2 = await sp.getCampaigns();
  assert.equal(localCampaigns2.length, 1, "modo local sigue teniendo 1 campaña tras volver de cloud");
});

// ── Prueba 5: errores de cloud se propagan (no fallback silencioso) ──

test("storage-provider: errores de cloud se propagan, no hay fallback silencioso a local", async () => {
  const { sp, ac } = await loadStorageProvider();

  sp.setStorageMode("cloud");

  // Forzar error en apiClient
  (ac.apiClient as any).listCampaigns = async () => { throw new Error("red caída"); };

  let threw = false;
  try {
    await sp.getCampaigns();
  } catch (err) {
    threw = true;
    assert.equal((err as Error).message, "red caída", "el error de red debe propagarse");
  }
  assert.ok(threw, "getCampaigns debe lanzar en cloud cuando la API falla");

  sp.setStorageMode("local");
});

// ── Prueba 6: CRUD de campañas en modo local ──

test("storage-provider: CRUD de campañas en modo local", async () => {
  const { sp } = await loadStorageProvider();
  sp.setStorageMode("local");

  const now = Date.now();

  // Crear
  const created = await sp.saveCampaign({
    name: "Campaña Test",
    objective: "brand_authority",
    targetAudience: "founders_ceos",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    status: "Planificada",
  });
  assert.ok(created.id, "la campaña creada tiene id");
  assert.equal(created.name, "Campaña Test");
  assert.ok(created.createdAt > 0);

  // Leer todas
  const all = await sp.getCampaigns();
  assert.equal(all.length, 1, "hay 1 campaña tras crear");
  assert.equal(all[0].id, created.id);

  // Leer por id
  const byId = await sp.getContentById(created.id);
  // getContentById es para contenidos, no campañas. Verificar que getCampaigns devuelve el dato correcto.
  assert.equal(all[0].name, "Campaña Test");

  // Actualizar
  const updated = await sp.saveCampaign({
    id: created.id,
    name: "Campaña Editada",
    objective: "technical_education",
    targetAudience: "ctos_engineers",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    status: "Activa",
  });
  assert.equal(updated.id, created.id, "el id se preserva al actualizar");
  assert.equal(updated.name, "Campaña Editada");
  assert.equal(updated.status, "Activa");
  assert.ok(updated.updatedAt >= created.createdAt, "updatedAt se actualiza");

  // Leer tras actualizar
  const all2 = await sp.getCampaigns();
  assert.equal(all2.length, 1, "sigue habiendo 1 campaña tras actualizar");
  assert.equal(all2[0].name, "Campaña Editada");

  // Eliminar
  await sp.deleteCampaign(created.id);
  const all3 = await sp.getCampaigns();
  assert.equal(all3.length, 0, "no hay campañas tras eliminar");

  sp.setStorageMode("local");
});

// ── Prueba 7: CRUD de contenidos en modo local ──

test("storage-provider: CRUD de contenidos en modo local", async () => {
  const { sp } = await loadStorageProvider();
  sp.setStorageMode("local");

  // Crear
  const created = await sp.saveContent({
    campaignId: "camp_1",
    title: "Contenido Test",
    format: "carrusel",
    status: "Borrador",
    scheduledDate: "2026-01-15",
    caption: "Caption de prueba",
  });
  assert.ok(created.id, "el contenido creado tiene id");
  assert.equal(created.title, "Contenido Test");
  assert.equal(created.caption, "Caption de prueba");

  // Leer todas
  const all = await sp.getContents();
  assert.equal(all.length, 1, "hay 1 contenido tras crear");
  assert.equal(all[0].id, created.id);

  // Leer por id
  const byId = await sp.getContentById(created.id);
  assert.ok(byId, "getContentById devuelve el contenido");
  assert.equal(byId?.id, created.id);
  assert.equal(byId?.title, "Contenido Test");

  // Actualizar
  const updated = await sp.saveContent({
    id: created.id,
    campaignId: "camp_1",
    title: "Contenido Editado",
    format: "carrusel",
    status: "Aprobado",
    scheduledDate: "2026-01-20",
    caption: "Caption editado",
  });
  assert.equal(updated.id, created.id);
  assert.equal(updated.title, "Contenido Editado");
  assert.equal(updated.status, "Aprobado");

  // Leer tras actualizar
  const byId2 = await sp.getContentById(created.id);
  assert.equal(byId2?.title, "Contenido Editado");
  assert.equal(byId2?.status, "Aprobado");

  // Eliminar
  await sp.deleteContent(created.id);
  const all2 = await sp.getContents();
  assert.equal(all2.length, 0, "no hay contenidos tras eliminar");
  assert.equal(await sp.getContentById(created.id), null, "getContentById devuelve null tras eliminar");

  sp.setStorageMode("local");
});

// ── Prueba 8: datos vacíos se manejan correctamente ──

test("storage-provider: datos vacíos en modo local", async () => {
  const { sp } = await loadStorageProvider();
  sp.setStorageMode("local");

  assert.deepEqual(await sp.getCampaigns(), [], "sin campañas devuelve array vacío");
  assert.deepEqual(await sp.getContents(), [], "sin contenidos devuelve array vacío");
  assert.equal(await sp.getContentById("inexistente"), null, "getContentById devuelve null para id inexistente");

  sp.setStorageMode("local");
});

// ── Prueba 9: local mode guarda en localStorage las claves de negocio ──

test("storage-provider: local mode escribe en localStorage las claves de negocio", async () => {
  const { sp } = await loadStorageProvider();
  sp.setStorageMode("local");

  await sp.saveCampaign({ name: "Campaña LS", objective: "test", targetAudience: "test", startDate: "2026-01-01", endDate: "2026-12-31", status: "Planificada" });
  assert.ok(localStorage.getItem("lindev_marketing_campaigns"), "lindev_marketing_campaigns se guarda en localStorage");

  await sp.saveContent({ title: "Contenido LS", format: "carrusel", status: "Borrador", scheduledDate: "2026-01-15", caption: "Caption" });
  assert.ok(localStorage.getItem("lindev_marketing_contents"), "lindev_marketing_contents se guarda en localStorage");

  sp.setStorageMode("local");
});

// ── Prueba 10: guardados rápidos sucesivos no crean duplicados (doble clic) ──
// La prevención de duplicados está en el componente (saveLockRef); aquí
// verificamos que la capa de datos acepta guardados legítimos consecutivos.

test("storage-provider: guardados sucesivos crean registros distintos, no duplicados", async () => {
  const { sp } = await loadStorageProvider();
  sp.setStorageMode("local");

  const c1 = await sp.saveCampaign({ name: "Campaña 1", objective: "test", targetAudience: "test", startDate: "2026-01-01", endDate: "2026-12-31", status: "Planificada" });
  const c2 = await sp.saveCampaign({ name: "Campaña 2", objective: "test", targetAudience: "test", startDate: "2026-01-01", endDate: "2026-12-31", status: "Planificada" });

  assert.notEqual(c1.id, c2.id, "guardados sucesivos generan ids diferentes");
  const all = await sp.getCampaigns();
  assert.equal(all.length, 2, "hay 2 campañas distintas");

  sp.setStorageMode("local");
});

// ── Prueba 11: recuperación tras error (el error no bloquea operaciones futuras) ──
// En modo cloud, si una operación falla, la siguiente debe poder ejecutarse.

test("storage-provider: cloud mode se recupera tras un error", async () => {
  const { sp, ac } = await loadStorageProvider();
  sp.setStorageMode("cloud");

  let shouldFail = true;
  (ac.apiClient as any).listCampaigns = async () => {
    if (shouldFail) { shouldFail = false; throw new Error("error temporal"); }
    return [];
  };

  // Primera llamada falla
  let threw = false;
  try { await sp.getCampaigns(); } catch { threw = true; }
  assert.ok(threw, "primera llamada falla");

  // Segunda llamada funciona (no hay fallback silencioso a local)
  const result = await sp.getCampaigns();
  assert.deepEqual(result, [], "segunda llamada funciona tras error");

  sp.setStorageMode("local");
});

// ── Prueba 12: consistencia de datos al navegar entre pestañas ──
// Los datos de campañas y contenidos se leen juntos y se mantienen consistentes.

test("storage-provider: consistencia de campañas y contenidos al navegar", async () => {
  const { sp } = await loadStorageProvider();
  sp.setStorageMode("local");

  // Crear campaña y contenido vinculado
  const camp = await sp.saveCampaign({ name: "Campaña Nav", objective: "test", targetAudience: "test", startDate: "2026-01-01", endDate: "2026-12-31", status: "Planificada" });
  await sp.saveContent({ campaignId: camp.id, title: "Contenido Nav", format: "carrusel", status: "Borrador", scheduledDate: "2026-01-15", caption: "Caption" });

  // Leer ambos juntos (como hace MarketingStudioView en refreshData)
  const [contents, campaigns] = await Promise.all([sp.getContents(), sp.getCampaigns()]);
  assert.equal(campaigns.length, 1, "1 campaña tras navegación");
  assert.equal(contents.length, 1, "1 contenido tras navegación");
  assert.equal(contents[0].campaignId, camp.id, "el contenido mantiene el vínculo con la campaña");

  sp.setStorageMode("local");
});

// ── Prueba 13: preservación de selección al actualizar datos ──
// Un contenido editado conserva su id y se refleja en la lista actualizada.

test("storage-provider: preservación de id al editar contenido", async () => {
  const { sp } = await loadStorageProvider();
  sp.setStorageMode("local");

  const created = await sp.saveContent({ title: "Original", format: "carrusel", status: "Borrador", scheduledDate: "2026-01-15", caption: "Caption" });
  const idBefore = created.id;

  const updated = await sp.saveContent({ id: created.id, title: "Editado", format: "carrusel", status: "Aprobado", scheduledDate: "2026-01-20", caption: "Caption editado" });

  assert.equal(updated.id, idBefore, "el id se preserva tras editar");
  const byId = await sp.getContentById(idBefore);
  assert.equal(byId?.title, "Editado", "el título actualizado es visible");
  assert.equal(byId?.status, "Aprobado", "el estado actualizado es visible");

  sp.setStorageMode("local");
});

// ── Prueba 14: cloud mode guarda y recupera campaña con datos reales del usuario ──
// Datos reportados en el incidente: nombre "Prueba Cloud LinDev", objetivo,
// audiencia, fechas 31/10/2026 → 02/11/2026, estado "Planificada".
// Verifica que el payload enviado al backend incluya id, createdAt y updatedAt
// (campos obligatorios del campaignSchema) para evitar "Campaign inválido".

test("storage-provider: cloud mode guarda campaña con datos del usuario y propaga id/createdAt/updatedAt", async () => {
  const { sp, ac } = await loadStorageProvider();
  sp.setStorageMode("cloud");

  const campaignRecords: Record<string, unknown>[] = [];
  (ac.apiClient as any).listCampaigns = async () => campaignRecords.map((r) => r.record);
  (ac.apiClient as any).createCampaign = async (input: any) => {
    // Simula validación del backend: requiere id, createdAt, updatedAt
    assert.ok(input.id, "el backend requiere id en el payload de campaña");
    assert.ok(typeof input.createdAt === "number" && input.createdAt > 0, "el backend requiere createdAt numérico");
    assert.ok(typeof input.updatedAt === "number" && input.updatedAt > 0, "el backend requiere updatedAt numérico");
    const id = input.id || `camp_${Date.now()}`;
    const record = { ...input, id, source: "cloud" };
    campaignRecords.push({ record, source: "cloud" });
    return { id, source: "cloud" };
  };
  (ac.apiClient as any).getCampaign = async (id: string) => {
    const entry = campaignRecords.find((r: any) => r.record.id === id);
    if (!entry) throw new Error("not found");
    return { record: entry.record, source: entry.source };
  };
  (ac.apiClient as any).updateCampaign = async (id: string, input: any) => {
    const idx = campaignRecords.findIndex((r: any) => r.record.id === id);
    if (idx === -1) throw new Error("not found");
    campaignRecords[idx] = { record: { ...campaignRecords[idx].record, ...input, source: "cloud" }, source: "cloud" };
  };
  (ac.apiClient as any).deleteCampaign = async (id: string) => {
    const idx = campaignRecords.findIndex((r: any) => r.record.id === id);
    if (idx === -1) throw new Error("not found");
    campaignRecords.splice(idx, 1);
  };

  const now = Date.now();
  const created = await sp.saveCampaign({
    name: "Prueba Cloud LinDev",
    objective: "generar clientes",
    targetAudience: "dueños de negocios",
    startDate: "2026-10-31",
    endDate: "2026-11-02",
    status: "Planificada",
  });

  assert.ok(created.id, "la campaña creada tiene id");
  assert.equal(created.name, "Prueba Cloud LinDev");
  assert.equal(created.objective, "generar clientes");
  assert.equal(created.targetAudience, "dueños de negocios");
  assert.equal(created.startDate, "2026-10-31");
  assert.equal(created.endDate, "2026-11-02");
  assert.equal(created.status, "Planificada");
  assert.ok(created.createdAt > 0, "createdAt es un timestamp válido");
  assert.ok(created.updatedAt > 0, "updatedAt es un timestamp válido");

  // Recuperar tras "recargar" (getCampaigns lee de la API)
  const all = await sp.getCampaigns();
  assert.equal(all.length, 1, "hay 1 campaña tras guardar en cloud");
  assert.equal(all[0].name, "Prueba Cloud LinDev", "la campaña aparece en la lista");
  assert.equal(all[0].id, created.id, "el id es consistente");

  // Editar la campaña (simula edición desde Marketing Studio)
  const updated = await sp.saveCampaign({
    id: created.id,
    name: "Prueba Cloud LinDev (Editada)",
    objective: "generar clientes",
    targetAudience: "dueños de negocios",
    startDate: "2026-10-31",
    endDate: "2026-11-02",
    status: "Activa",
    createdAt: created.createdAt,
    updatedAt: now,
  });

  assert.equal(updated.id, created.id, "el id se preserva al editar");
  assert.equal(updated.name, "Prueba Cloud LinDev (Editada)");
  assert.equal(updated.status, "Activa");
  assert.ok(updated.updatedAt >= created.createdAt, "updatedAt se actualiza al editar");

  // Recuperar tras edición
  const all2 = await sp.getCampaigns();
  assert.equal(all2.length, 1, "sigue habiendo 1 campaña tras editar");
  assert.equal(all2[0].name, "Prueba Cloud LinDev (Editada)", "el nombre editado es visible");

  sp.setStorageMode("local");
});

// ── Prueba 15: el modo Cloud persiste tras recargar la página ──
// readStorageMode lee de localStorage al inicializar el módulo.
// setStorageMode guarda en localStorage. Tras una "recarga" (re-carga del módulo),
// getStorageMode debe devolver el modo previamente guardado.

test("storage-provider: modo Cloud persiste en localStorage y se lee tras recarga", async () => {
  const { sp: sp1 } = await loadStorageProvider();
  sp1.setStorageMode("cloud");
  assert.equal(localStorage.getItem("lindev_storage_mode"), "cloud", "el modo cloud se guarda en localStorage");

  const mod = require.resolve("../src/lib/storage-provider.ts");
  delete require.cache[mod];
  const mod2 = require.resolve("../src/lib/api-client.ts");
  delete require.cache[mod2];
  const sp2 = await import("../src/lib/storage-provider.ts");

  assert.equal(sp2.getStorageMode(), "cloud", "tras recarga el modo sigue siendo cloud (leído de localStorage)");

  sp2.setStorageMode("local");
});

// ── Prueba 16: guardar dos campañas en Cloud y recuperarlas tras recarga ──
// Simula el flujo real del usuario: guardar campaña A y B, recargar la página,
// y que Marketing Studio las muestre desde D1 (no localStorage vacío).

test("storage-provider: guardar dos campañas en cloud y recuperarlas tras recarga", async () => {
  const campaignRecords: Record<string, unknown>[] = [];

  // Cargar módulo en modo cloud (simula página recién cargada con modo persistido)
  const { sp, ac } = await loadStorageProvider();
  sp.setStorageMode("cloud");

  (ac.apiClient as any).listCampaigns = async () => campaignRecords.map((r) => r.record);
  (ac.apiClient as any).createCampaign = async (input: any) => {
    assert.ok(input.id, "el backend requiere id");
    assert.ok(typeof input.createdAt === "number", "el backend requiere createdAt");
    assert.ok(typeof input.updatedAt === "number", "el backend requiere updatedAt");
    const id = input.id || `camp_${Date.now()}`;
    const record = { ...input, id, source: "cloud" };
    campaignRecords.push({ record, source: "cloud" });
    return { id, source: "cloud" };
  };
  (ac.apiClient as any).updateCampaign = async (id: string, input: any) => {
    const idx = campaignRecords.findIndex((r: any) => r.record.id === id);
    if (idx === -1) {
      // Si no existe, crear (como hace marketing-storage en modo local)
      const record = { ...input, id, source: "cloud" };
      campaignRecords.push({ record, source: "cloud" });
      return;
    }
    campaignRecords[idx] = { record: { ...campaignRecords[idx].record, ...input, source: "cloud" }, source: "cloud" };
  };
  (ac.apiClient as any).getCampaign = async (id: string) => {
    const entry = campaignRecords.find((r: any) => r.record.id === id);
    if (!entry) throw new Error("not found");
    return { record: entry.record, source: entry.source };
  };
  (ac.apiClient as any).deleteCampaign = async (id: string) => {
    const idx = campaignRecords.findIndex((r: any) => r.record.id === id);
    if (idx === -1) throw new Error("not found");
    campaignRecords.splice(idx, 1);
  };

  // Guardar dos campañas (como las "Test" que ya están en D1)
  await sp.saveCampaign({
    name: "Test",
    objective: "test",
    targetAudience: "test",
    startDate: "2026-10-31",
    endDate: "2026-11-02",
    status: "Planificada",
    id: "camp-test-1",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await sp.saveCampaign({
    name: "Test",
    objective: "test",
    targetAudience: "test",
    startDate: "2026-10-31",
    endDate: "2026-11-02",
    status: "Planificada",
    id: "camp-test-2",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  const before = await sp.getCampaigns();
  assert.equal(before.length, 2, "hay 2 campañas tras guardar");

  // Simular recarga de página: re-cargar módulos
  const mod = require.resolve("../src/lib/storage-provider.ts");
  delete require.cache[mod];
  const mod2 = require.resolve("../src/lib/api-client.ts");
  delete require.cache[mod2];
  const spReloaded = await import("../src/lib/storage-provider.ts");

  assert.equal(spReloaded.getStorageMode(), "cloud", "el modo cloud persiste tras recarga");

  const acReloaded = await import("../src/lib/api-client.ts");
  (acReloaded.apiClient as any).listCampaigns = async () => campaignRecords.map((r) => r.record);
  (acReloaded.apiClient as any).getCampaign = async (id: string) => {
    const entry = campaignRecords.find((r: any) => r.record.id === id);
    if (!entry) throw new Error("not found");
    return { record: entry.record, source: entry.source };
  };

  // Recuperar tras recarga: debe devolver las 2 campañas de D1
  const after = await spReloaded.getCampaigns();
  assert.equal(after.length, 2, "tras recarga hay 2 campañas recuperadas de D1");
  assert.equal(after[0].name, "Test", "primera campaña es Test");
  assert.equal(after[1].name, "Test", "segunda campaña es Test");

  spReloaded.setStorageMode("local");
});
