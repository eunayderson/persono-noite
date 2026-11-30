// Fluxo da noite com o sensor simulado e um armazenamento em memória.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NightRecorder } from "../js/recorder.js";
import { MockSensor } from "../js/mock-sensor.js";
import { DEFAULT_SETTINGS } from "../js/night.js";

const MIN = 60000;
const until = async (cond, ms = 2000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error("tempo esgotado esperando condição");
    await new Promise((r) => setTimeout(r, 5));
  }
};

function setup() {
  let t = Date.UTC(2026, 10, 30, 1, 0, 0);
  const now = () => t;
  const nights = new Map(), downloads = [];
  const store = {
    saveNight: async (n) => { nights.set(n.id, structuredClone(n)); },
    addDownload: async (d) => { downloads.push(d); return downloads.length; },
  };
  const sensor = new MockSensor({ now, delayMs: 0 });
  const rec = new NightRecorder({ sensor, store, now, getSettings: () => DEFAULT_SETTINGS, mock: true, backoff: () => 5 });
  return { rec, sensor, nights, downloads, advance: (ms) => { t += ms; }, now };
}

test("grava, baixa no intervalo, reconecta sozinho e encerra com download final", async () => {
  const { rec, sensor, nights, downloads, advance } = setup();
  await rec.start();
  assert.equal(downloads.length, 1);
  assert.equal(rec.status, "conectado");

  advance(5 * MIN); rec.tick();
  assert.equal(downloads.length, 1, "não baixa antes do intervalo");

  advance(5 * MIN); rec.tick();
  await until(() => downloads.length === 2 && !rec.busy);

  // conexão cai e o sensor recusa 2 tentativas
  advance(7 * MIN);
  sensor.refuse = 2;
  sensor.disconnect();
  assert.equal(rec.status, "reconectando");
  await until(() => downloads.length === 3 && rec.status === "conectado");
  assert.equal(rec.attempt, 0);

  advance(3 * MIN);
  await rec.end();
  assert.equal(rec.status, "encerrado");
  assert.equal(downloads.length, 4);
  assert.equal(sensor.connected, false);
  const saved = [...nights.values()][0];
  assert.ok(saved.endedAt);
  assert.equal(saved.minutes.length, 20);
  assert.ok(saved.minutes.every((m) => m.n >= 1450 && m.n <= 1550), saved.minutes.map((m) => m.n).join(" "));
  assert.equal(saved.level, 95);
});
