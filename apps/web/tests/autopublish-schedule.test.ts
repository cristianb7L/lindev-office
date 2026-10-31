import assert from "node:assert/strict";
import { test } from "node:test";
import { assessScheduledDate, bogotaNoonUtc, bogotaToday, formatSpanishDate, linkConflicts } from "../src/lib/autopublish-scheduling";

const schedule: Record<string, string[]> = {
  sunday: ["post"], monday: ["carousel", "historia"], tuesday: ["post"], wednesday: ["carousel", "post"],
  thursday: ["post"], friday: ["carousel", "historia"], saturday: ["post"],
};

// Ahora de referencia: lunes 2026-11-02, 09:00 Bogotá = 14:00 UTC.
const NOW = Date.parse("2026-11-02T14:00:00.000Z");

test("bogotaNoonUtc هي fija 12:00 Bogotá (17:00Z) sin que el DST la mueva", () => {
  assert.equal(bogotaNoonUtc("2026-12-01").toISOString(), "2026-12-01T17:00:00.000Z");
  // Cambio de año, día 31 de enero: la zona de Bogotá no cambia (UTC-5 fijo).
  assert.equal(bogotaNoonUtc("2027-01-31").toISOString(), "2027-01-31T17:00:00.000Z");
});

test("2026-12-01 (martes) permite Post y la fecha efectiva se explain", () => {
  const a = assessScheduledDate("2026-12-01", "post", schedule, NOW);
  assert.equal(a.valid, true);
  assert.equal(a.weekday, "tuesday");
  assert.equal(a.scheduledAt, "2026-12-01T17:00:00.000Z");
  assert.equal(a.allowsFormat, true);
  assert.equal(a.submittable, true);
  assert.deepEqual(a.conflicts, []);
  assert.match(formatSpanishDate("2026-12-01"), /martes, 1 de diciembre de 2026/);
});

test("la fecha de Marketing Studio en el pasado rechaza; mañana es válida", () => {
  // Fecha real en D1 del contenido aprobado: 2026-10-31 ya pasó su mediodía.
  const a = assessScheduledDate("2026-10-31", "post", schedule, NOW);
  assert.equal(a.submittable, false);
  assert.match(a.conflicts.join(" "), /pasada o de hoy/);
  // 2026-11-03 es martes: el calendario permite post → fecha válida.
  const b = assessScheduledDate("2026-11-03", "post", schedule, NOW);
  assert.equal(b.submittable, true);
  assert.equal(b.weekday, "tuesday");
  assert.equal(b.allowsFormat, true);
});

test("el calendario semanal registra el formato en una fecha futura válida", () => {
  // 2026-12-07 es lunes (solo carousel/historia) → Post no permitido.
  const a = assessScheduledDate("2026-12-07", "post", schedule, NOW);
  assert.equal(a.allowsFormat, false);
  assert.match(a.conflicts.join(" "), /El calendario semanal no permite Post el lunes/);
  // El formulario bloquea el envío por conflicto de calendario aunque la ventana sea válida.
  const blocked = !a.submittable || a.allowsFormat === false;
  assert.equal(blocked, true);
});

test("la ventana de 90 días sobrevive los saltos de mes y fin de año", () => {
  // Límite exacto del Worker: Bogotá-noon(date) <= NOW + 90d.
  const tooFar = bogotaToday(NOW + 90 * 86400000); // su mediodía queda 3 h después del límite
  const a = assessScheduledDate(tooFar, "post", schedule, NOW);
  assert.equal(a.within90, false);
  assert.equal(a.submittable, false);
  assert.match(a.conflicts.join(" "), /90 días/);
  const within = bogotaToday(NOW + 89 * 86400000);
  const b = assessScheduledDate(within, "post", schedule, NOW);
  assert.equal(b.within90, true);
  assert.equal(b.submittable, b.allowsFormat !== false);
});

test("formato inválido es detectado sin excepciones", () => {
  const a = assessScheduledDate("31 de diciembre", "post", schedule, NOW);
  assert.equal(a.valid, false);
  assert.equal(a.submittable, false);
  assert.match(a.conflicts.join(" "), /YYYY-MM-DD/);
  // Fecha inexistente (30 de febrero)
  const b = assessScheduledDate("2027-02-30", "post", schedule, NOW);
  assert.equal(b.valid, false);
});

test("linkConflicts explica el reprogramado sin perder el vínculo", () => {
  const a = assessScheduledDate("2026-12-01", "post", schedule, NOW);
  assert.deepEqual(linkConflicts("2026-12-01", { scheduledDate: "2026-10-31" }, a), [
    "El contenido aprobado en D1 está programado para 2026-10-31; al enviar se reprogramará a 2026-12-01, manteniendo el mismo contenido, el mismo diseño y su estado de aprobado.",
  ]);
  assert.deepEqual(linkConflicts("2026-12-01", { scheduledDate: "2026-12-01" }, a), []);
  assert.deepEqual(linkConflicts("2026-12-01", undefined, a), []);
});
