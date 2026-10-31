import assert from "node:assert/strict";
import test from "node:test";
import { approvedContentOptions, mergeById } from "../src/lib/autopublish-catalogue";

test("mergeById: local y cloud se combinan sin duplicar id; gana el más reciente", () => {
  const merged = mergeById(
    [
      { id: "c1", title: "LOCAL", status: "Aprobado", scheduledDate: "2026-11-05", updatedAt: 100 },
      { id: "c2", title: "Solo local", status: "Aprobado", scheduledDate: "2026-11-06", updatedAt: 50 },
    ],
    [
      // Copia cloud más antigua del mismo id: debe perder con la local.
      { id: "c1", title: "CLOUD viejo", status: "Borrador", scheduledDate: "2026-11-05", updatedAt: 60 },
      // Copia cloud más nueva: debe ganar sobre la local.
      { id: "c3", title: "Solo cloud", status: "Aprobado", scheduledDate: "2026-11-07", updatedAt: 900 },
    ],
  );
  assert.equal(merged.length, 3);
  assert.deepEqual(merged.map(i => [i.id, i.title]), [["c1", "LOCAL"], ["c2", "Solo local"], ["c3", "Solo cloud"]]);
});

test("approvedContentOptions: nunca incluye Borrador ni Revisión, ordenadas por fecha y título", () => {
  const options = approvedContentOptions([
    { id: "c-draft", title: "Z borradores no", status: "Borrador", scheduledDate: "2026-11-01" },
    { id: "c-review", title: "Y en revisión no", status: "Revisión", scheduledDate: "2026-11-02" },
    { id: "c-b", title: "Zeta", status: "Aprobado", scheduledDate: "2026-11-05" },
    { id: "c-a", title: "Alfa mismo día", status: "Aprobado", scheduledDate: "2026-11-05" },
    { id: "c-aa", title: "Primera", status: "Aprobado", scheduledDate: "2026-11-04" },
  ]);
  assert.deepEqual(options.map(o => o.id), ["c-aa", "c-a", "c-b"], "fecha ascendente, títulos alfabéticos en empate");
  assert.ok(options.every(o => o.status === "Aprobado"));
});

test("integración biblioteca→AutoPublish: contenido aprobado con diseño vinculado queda seleccionable", () => {
  // El caso reportado: «La IA necesita dirección.» era local (localStorage),
  // AutoPublish solo leía D1 y el selector quedaba vacío.
  const stored = [{ id: "c_1", title: "La IA necesita dirección.", status: "Aprobado", scheduledDate: "2026-11-05", updatedAt: 200, designId: "d_1" }];
  const cloud: Array<Array<typeof stored[number]>> = [];
  const catalogue = approvedContentOptions(mergeById(stored, ...cloud));
  assert.equal(catalogue.length, 1);
  assert.equal(catalogue[0].title, "La IA necesita dirección.");
});

test("mostrar JPEG manual solo cuando no hay contenido aprobado", () => {
  assert.equal(approvedContentOptions([]).length, 0);
  // Con un aprobado, el selector debe listar el contenido además del manual.
  const catalogue = approvedContentOptions([{ id: "c_1", title: "La IA necesita dirección.", status: "Aprobado", scheduledDate: "" }]);
  assert.equal(catalogue.length, 1);
});
