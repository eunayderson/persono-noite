// Noite inteira com o sensor simulado: confere que a série por minuto não duplica
// nem perde dado quando os downloads são regulares, e que uma pausa longa vira lacuna.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MockRing } from "../js/mock-sensor.js";
import { buildNight, DEFAULT_SETTINGS, summarize } from "../js/night.js";

const MIN = 60000;
const T0 = Date.UTC(2026, 10, 30, 2, 0, 0);

function simulate(downloadMinutes) {
  const ring = new MockRing({ startMs: T0 - 40 * MIN });
  return downloadMinutes.map((m) => {
    const t = T0 + m * MIN;
    ring.generateUntil(t);
    return { at: t + 30000, phoneAtClock: t, sensorClock: t, packets: ring.packets() };
  });
}

test("downloads a cada 10 min: cada minuto completo tem ~1500 amostras (25 Hz)", () => {
  const ds = simulate([0, 10, 20, 30, 40, 50, 60]);
  const { minutes, diag } = buildNight(ds, DEFAULT_SETTINGS, { from: T0, to: T0 + 60 * MIN });
  assert.equal(minutes.length, 60);
  assert.equal(diag.samplesPerMarker, 25);
  assert.ok(diag.downloads.every((d) => d.mode === "marcadores"));
  for (const m of minutes) {
    assert.ok(m.n >= 1450 && m.n <= 1550, `minuto ${new Date(m.t).toISOString()} com ${m.n} amostras`);
    assert.ok(m.mg != null && m.z > 0.8);
  }
});

test("pausa maior que a memória vira lacuna sem dado, e o resto continua certo", () => {
  const ds = simulate([0, 10, 20, 60, 70]);
  const { minutes } = buildNight(ds, DEFAULT_SETTINGS, { from: T0, to: T0 + 70 * MIN });
  const at = (m) => minutes[m];
  for (let m = 0; m < 20; m++) assert.ok(at(m).n >= 1450 && at(m).n <= 1550, `minuto ${m}: ${at(m).n}`);
  // memória cobre ~28 min: entre 20 e ~32 não sobrou nada
  for (let m = 21; m < 31; m++) assert.equal(at(m).mg, null, `minuto ${m} deveria estar sem dado`);
  for (let m = 34; m < 70; m++) assert.ok(at(m).n >= 1450 && at(m).n <= 1550, `minuto ${m}: ${at(m).n}`);
  const s = summarize({ startedAt: T0, endedAt: T0 + 70 * MIN, minutes });
  assert.ok(s.coverage > 0.75 && s.coverage < 0.9);
});

test("taxa sem marcadores usa os ajustes (25 Hz bate com o simulado)", () => {
  const ds = simulate([0, 10, 20]);
  const { minutes } = buildNight(ds, { ...DEFAULT_SETTINGS, useMarkers: false }, { from: T0, to: T0 + 20 * MIN });
  for (const m of minutes) assert.ok(m.n >= 1450 && m.n <= 1550);
});
