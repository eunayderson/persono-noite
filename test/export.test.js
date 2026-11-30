import { test } from "node:test";
import assert from "node:assert/strict";
import { minutesCsv, rawJson, localIso } from "../js/export.js";
import { sanitize } from "../js/settings.js";

test("hora local ISO com fuso", () => {
  assert.match(localIso(Date.UTC(2026, 10, 30, 2, 5, 0)), /^\d{4}-\d{2}-\d{2}T\d{2}:05:00[+-]\d{2}:\d{2}$/);
});

test("csv por minuto deixa vazio o minuto sem dado", () => {
  const csv = minutesCsv([
    { t: 0, n: 1500, mg: 4.2, x: 0, y: 0, z: 1 },
    { t: 60000, n: 0, mg: null, x: null, y: null, z: null },
  ]).trim().split("\n");
  assert.equal(csv[0], "hora_local,mg,amostras,x_g,y_g,z_g");
  assert.match(csv[1], /,4\.2,1500,0,0,1$/);
  assert.match(csv[2], /,,0,,,$/);
});

test("json bruto leva pacotes em hex e não a série", () => {
  const j = JSON.parse(rawJson({ id: "n1", startedAt: 0, minutes: [1] }, [{ at: 0, packets: [Uint8Array.of(1, 255)] }]));
  assert.equal(j.downloads[0].pacotes[0], "01ff");
  assert.equal(j.noite.minutes, undefined);
});

test("ajustes fora da faixa voltam ao padrão", () => {
  assert.deepEqual(sanitize({ hz: "abc", useMarkers: false, lsbPerG: 64, intervalMin: 99 }), { hz: 25, useMarkers: false, lsbPerG: 64, intervalMin: 10 });
});
