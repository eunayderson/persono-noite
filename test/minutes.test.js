import { test } from "node:test";
import assert from "node:assert/strict";
import {
  pieceTimes, createAccumulator, addSample, minuteSeries, buildNight, summarize, anchorOf, DEFAULT_SETTINGS,
} from "../js/night.js";
import { makePacket } from "../js/packets.js";

const S = { ...DEFAULT_SETTINGS };
const T0 = Date.UTC(2026, 10, 30, 2, 0, 0);

test("tempo pela taxa quando não há marcadores", () => {
  const { times, mode } = pieceTimes(50, [], 10000, { ...S, hz: 25 });
  assert.equal(mode, "hz");
  assert.equal(times[49], 10000 - 40);
  assert.equal(times[0], 10000 - 2000);
});

test("tempo pelos marcadores: cada 58 00 vale 1 segundo", () => {
  // 10 amostras, marcadores depois da 2 e da 7 (5 amostras = 1 s entre eles)
  const { times, mode } = pieceTimes(10, [2, 7], 100000, { ...S, hz: 25 });
  assert.equal(mode, "marcadores");
  // última amostra 1 passo antes do fim, marcador 7 três passos antes
  assert.equal(times[9], 100000 - 40);
  assert.equal(times[7], 100000 - 3 * 40);
  assert.equal(times[2], times[7] - 1000);
  assert.equal(times[4], times[2] + 400);
  assert.equal(times[0], times[2] - 80);
});

test("marcadores desligados nos ajustes usam a taxa", () => {
  const { mode } = pieceTimes(10, [2, 7], 0, { ...S, useMarkers: false });
  assert.equal(mode, "hz");
});

test("agregação por minuto: atividade, contagem e orientação", () => {
  const acc = createAccumulator();
  for (let i = 0; i < 10; i++) addSample(acc, T0 + i * 1000, 0, 0, 64, 64); // parado: 0 mg
  addSample(acc, T0 + 60000, 0, 0, 128, 64); // 2 g: 1000 mg
  addSample(acc, T0 + 61000, 0, 0, 64, 64);
  const m = minuteSeries(acc, T0, T0 + 3 * 60000);
  assert.equal(m.length, 3);
  assert.deepEqual(m[0], { t: T0, n: 10, mg: 0, x: 0, y: 0, z: 1 });
  assert.equal(m[1].n, 2);
  assert.equal(m[1].mg, 500);
  assert.equal(m[1].z, 1.5);
  assert.deepEqual(m[2], { t: T0 + 120000, n: 0, mg: null, x: null, y: null, z: null });
});

test("orientação mostra a posição do travesseiro", () => {
  const acc = createAccumulator();
  addSample(acc, T0, 64, 0, 0, 64);
  const [m] = minuteSeries(acc, T0, T0 + 60000);
  assert.deepEqual([m.x, m.y, m.z], [1, 0, 0]);
  assert.equal(m.mg, 0);
});

test("relógio do sensor absurdo cai para o do celular", () => {
  assert.equal(anchorOf({ sensorClock: 5000, phoneAtClock: T0, at: T0 }), T0);
  assert.equal(anchorOf({ sensorClock: T0 - 30000, phoneAtClock: T0, at: T0 }), T0 - 30000);
});

test("noite com dois downloads: ancorada no relógio, sem duplicar, lacuna sem dado", () => {
  // 3 endereços de 78 amostras; 1 marcador a cada 25 amostras
  const payload = (start, n) => {
    const b = [];
    for (let i = 0; i < n; i++) {
      if ((start + i) % 25 === 0 && start + i > 0) b.push(0x58, 0x00);
      b.push(1, 0, 64);
    }
    return Uint8Array.from(b);
  };
  const p = (slot, start, n) => makePacket(slot, slot * 300, payload(start, n));
  const d1 = { at: T0, phoneAtClock: T0, sensorClock: T0, packets: [p(0, 0, 78), p(1, 78, 78), p(2, 156, 78)] };
  const d2 = { at: T0 + 60000, phoneAtClock: T0 + 60000, sensorClock: T0 + 60000, packets: [p(0, 234, 78), p(1, 78, 78), p(2, 156, 78)] };
  const { minutes, diag } = buildNight([d2, d1], S, { from: T0 - 120000, to: T0 + 120000 });
  assert.equal(diag.downloads[1].packetsUsed, 1);
  assert.equal(diag.totalSamples, 234 + 78);
  assert.equal(diag.samplesPerMarker, 25);
  assert.equal(minutes.length, 4);
  const n = minutes.reduce((a, m) => a + m.n, 0);
  assert.equal(n, 312);
  assert.ok(minutes.every((m) => m.n === 0 ? m.mg === null : m.mg >= 0));
});

test("resumo com cobertura", () => {
  const night = { startedAt: T0, endedAt: T0 + 4 * 60000, minutes: [
    { t: T0, n: 10 }, { t: T0 + 60000, n: 0 }, { t: T0 + 120000, n: 5 }, { t: T0 + 180000, n: 0 },
  ] };
  const s = summarize(night);
  assert.equal(s.durationMin, 4);
  assert.equal(s.withData, 2);
  assert.equal(s.coverage, 0.5);
});
