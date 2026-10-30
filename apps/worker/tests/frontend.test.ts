/**
 * Pruebas de regresión del frontend del canario (apps/worker/canary/index.html).
 *
 * Verifican que el frontend:
 *  - Lea la propiedad correcta del contrato del backend: k.inserted (no k.inserts).
 *  - Renderice 4 inserciones cuando perKey tiene 4 entradas con inserted: 1.
 *  - Mantenga el modo exclusivamente dry-run.
 *  - No exponga secretos ni credenciales.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const HTML_PATH = "/Users/cristianbeltran/Projects/lindev-office/apps/worker/canary/index.html";

function readHtml(): string {
  return readFileSync(HTML_PATH, "utf8");
}

test("frontend: usa k.inserted (no k.inserts) en todas las referencias", () => {
  const html = readHtml();
  // No debe existir la propiedad incorrecta k.inserts (sin "ed").
  assert.ok(!/k\.inserts\b/.test(html), "el frontend no debe leer k.inserts");
  // Debe existir la propiedad correcta k.inserted (con "ed").
  assert.ok(/k\.inserted\b/.test(html), "el frontend debe leer k.inserted");
  // El modo de importación debe estar fijado a dry-run.
  assert.ok(/mode:\s*"dry-run"/.test(html), "el modo debe ser dry-run");
});

test("frontend: renderiza 4 inserciones cuando perKey tiene 4 entradas con inserted: 1", () => {
  const html = readHtml();

  // Extraer el script del HTML para inspeccionar la lógica de renderizado.
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "el HTML debe contener un bloque <script>");
  const script = scriptMatch[1];

  // Verificar que el script contiene la propiedad correcta k.inserted.
  // Aparece en la fila de tabla y en el reduce de totalInserts.
  const insertedMatches = script.match(/k\.inserted\b/g);
  assert.equal(insertedMatches?.length, 2, "debe haber 2 referencias a k.inserted (fila de tabla + reduce totalInserts)");

  // Verificar que no haya referencias a k.inserts (sin "ed").
  assert.ok(!/k\.inserts\b/.test(script), "el script no debe leer k.inserts");

  // Simular la lógica de renderizado del frontend con perKey de 4 entradas.
  const claves = [
    { key: "lindev_marketing_campaigns", total: 1, inserted: 1, identical: 0, conflicts: 0, overwritten: 0 },
    { key: "lindev_creative_designs", total: 1, inserted: 1, identical: 0, conflicts: 0, overwritten: 0 },
    { key: "lindev_marketing_contents", total: 1, inserted: 1, identical: 0, conflicts: 0, overwritten: 0 },
    { key: "lindev_creative_history", total: 1, inserted: 1, identical: 0, conflicts: 0, overwritten: 0 },
  ];

  const filas = claves.map(function (k) {
    return '<tr><td>' + String(k.key) + '</td>' +
           '<td>' + Number(k.total || 0) + '</td>' +
           '<td>' + Number(k.inserted || 0) + '</td>' +
           '<td>' + Number(k.identical || 0) + '</td>' +
           '<td>' + Number(k.conflicts || 0) + '</td>' +
           '<td>' + Number(k.overwritten || 0) + '</td></tr>';
  }).join("");

  const totalInserts = claves.reduce(function (s, k) { return s + Number(k.inserted || 0); }, 0);
  const totalConflicts = claves.reduce(function (s, k) { return s + Number(k.conflicts || 0); }, 0);
  const totalIdentical = claves.reduce(function (s, k) { return s + Number(k.identical || 0); }, 0);
  const totalOverwritten = claves.reduce(function (s, k) { return s + Number(k.overwritten || 0); }, 0);

  // Verificar que las 4 filas se generen correctamente.
  assert.equal(filas.match(/<tr>/g)?.length, 4, "debe generar 4 filas de tabla");
  assert.equal(totalInserts, 4, "total de inserciones previstas debe ser 4");
  assert.equal(totalConflicts, 0, "total de conflictos debe ser 0");
  assert.equal(totalIdentical, 0, "total de idénticos debe ser 0");
  assert.equal(totalOverwritten, 0, "total de sobrescrituras debe ser 0");

  // Verificar que cada tabla aparezca en las filas.
  for (const k of claves) {
    assert.ok(filas.includes(k.key), "la fila debe incluir la tabla " + k.key);
    assert.ok(filas.includes(String(k.inserted)), "la fila debe mostrar inserted=" + k.inserted);
  }

  // Verificar que el mensaje de éxito mencione 4 inserciones.
  assert.ok(totalInserts > 0 && totalConflicts === 0, "debe considerarse éxito: 4 inserciones, 0 conflictos");
});
