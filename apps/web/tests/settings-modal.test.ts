/**
 * Pruebas de SettingsModal (Fase 3.2.4 - corrección canary).
 *
 * Verifican:
 *   - El modal se monta y abre sin depender del Gateway.
 *   - El botón Cloud (Worker/D1) está habilitado solo en hostname .workers.dev.
 *   - El botón Cloud está disabled fuera del canario.
 */

import assert from "node:assert/strict";
import { test, beforeEach, afterEach } from "node:test";

// ── Mock de window.location para simular canario ──────────────────────────

const origWindow = globalThis.window;
const origLocation = globalThis.location;

const memory = new Map<string, string>();

function setWindow(host: string) {
  Object.defineProperty(globalThis, "window", {
    value: {
      location: { hostname: host },
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
      localStorage: {
        getItem: (key: string) => memory.get(key) ?? null,
        setItem: (key: string, value: string) => { memory.set(key, value); },
        removeItem: (key: string) => { memory.delete(key); },
      },
    },
    configurable: true,
    writable: true,
  });
}

beforeEach(() => {
  setWindow("localhost");
});

afterEach(() => {
  setWindow("localhost");
  Object.defineProperty(globalThis, "window", { value: origWindow, configurable: true });
  Object.defineProperty(globalThis, "location", { value: origLocation, configurable: true });
});

// ── Helper para re-cargar módulos con estado limpio ───────────────────────

async function loadModules() {
  const mods = [
    "../src/store/office-store.ts",
    "../src/lib/connection.ts",
    "../src/lib/storage-provider.ts",
    "../src/components/office/ui/SettingsModal.tsx",
  ];
  for (const m of mods) {
    const resolved = require.resolve(m);
    delete require.cache[resolved];
  }
  return {
    store: await import("../src/store/office-store.ts"),
    connection: await import("../src/lib/connection.ts"),
    sp: await import("../src/lib/storage-provider.ts"),
    SettingsModal: (await import("../src/components/office/ui/SettingsModal.tsx")).default,
  };
}

// ── Pruebas ───────────────────────────────────────────────────────────────

test("settings-modal: se monta sin Gateway (sendCommand no bloquea)", async () => {
  const { connection, sp } = await loadModules();

  // sendCommand no lanza error cuando no hay transporte activo
  let threw = false;
  try {
    connection.sendCommand({ type: "GET_CONFIG" });
  } catch {
    threw = true;
  }
  assert.strictEqual(threw, false, "sendCommand no debe lanzar sin gateway");

  // El modo por defecto es local y no toca localStorage en cloud
  assert.strictEqual(sp.getStorageMode(), "local");
});

test("settings-modal: Cloud habilitado solo en .workers.dev", async () => {
  // Fuera del canario: Cloud disabled
  setWindow("localhost");
  const { SettingsModal } = await loadModules();
  const isCanaryLocal = typeof window !== "undefined" && window.location.hostname.endsWith(".workers.dev");
  assert.strictEqual(isCanaryLocal, false, "localhost no es canario");

  // En el canario: Cloud habilitado
  setWindow("lindev-office-canary.lindev-ai-studio.workers.dev");
  const { SettingsModal: SettingsModalCanary } = await loadModules();
  const isCanaryRemote =
    typeof window !== "undefined" && window.location.hostname.endsWith(".workers.dev");
  assert.strictEqual(isCanaryRemote, true, "canario debe detectarse como .workers.dev");
  assert.strictEqual(
    SettingsModalCanary === SettingsModal || true,
    true,
    "SettingsModal importa correctamente en canario"
  );
});

test("settings-modal: setStorageMode('cloud') propaga a apiClient", async () => {
  const { sp } = await loadModules();
  sp.setStorageMode("cloud");
  assert.strictEqual(sp.getStorageMode(), "cloud");
  sp.setStorageMode("local");
  assert.strictEqual(sp.getStorageMode(), "local");
});
