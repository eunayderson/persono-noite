// Da lista de downloads brutos para a série da noite, 1 ponto por minuto.
//
// Para cada download:
//   1. ring.js diz quais pacotes são novos e em que ordem (do mais antigo ao mais recente);
//   2. o fim do trecho é ancorado no relógio do sensor lido logo antes do download;
//   3. o tempo anda para trás: com marcadores "58 00" suficientes, cada um vale 1 segundo;
//      sem eles, usa a taxa configurada (25 Hz por padrão);
//   4. pacote que faltou no meio vira um buraco com a duração média de um pacote.
// Minuto sem amostra fica com mg null (sem dado), nunca zero.

import { orderDownloads } from "./ring.js";
import { decodePayload, trimFiller, median } from "./decode.js";
import { packetPayload } from "./packets.js";

export const DEFAULT_SETTINGS = { hz: 25, useMarkers: true, lsbPerG: 64, intervalMin: 10 };

const MINUTE = 60000;
const MAX_CLOCK_SKEW = 12 * 3600 * 1000;

// Relógio do sensor, se parecer certo; senão o do celular no mesmo instante.
export function anchorOf(d) {
  const phone = d.phoneAtClock ?? d.at;
  if (d.sensorClock != null && Math.abs(d.sensorClock - phone) < MAX_CLOCK_SKEW) return d.sensorClock;
  return phone;
}

// Junta os pacotes presentes consecutivos em pedaços contínuos (amostras + marcadores).
export function decodeArc(arc) {
  const pieces = [];
  let piece = null;
  let missing = 0;
  for (const e of arc) {
    if (!e.packet) {
      if (piece) { pieces.push(piece); piece = null; }
      missing++;
      continue;
    }
    if (!piece) { piece = { xyz: [], markers: [], packets: 0, missingBefore: missing }; missing = 0; }
    const p = trimFiller(packetPayload(e.packet));
    const { xyz, markers } = decodePayload(p);
    let s0 = 0, m0 = 0;
    if (e.skipBytes) {
      const done = decodePayload(p.subarray(0, e.skipBytes));
      s0 = done.xyz.length / 3;
      m0 = done.markers.length;
    }
    const base = piece.xyz.length / 3 - s0;
    for (let k = s0 * 3; k < xyz.length; k++) piece.xyz.push(xyz[k]);
    for (let k = m0; k < markers.length; k++) piece.markers.push(markers[k] + base);
    piece.packets++;
  }
  if (piece) pieces.push(piece);
  pieces.missingAfter = missing;
  return pieces;
}

// Tempo (ms) de cada amostra de um pedaço com n amostras que termina em endMs.
export function pieceTimes(n, markers, endMs, s) {
  const dt = 1000 / s.hz;
  const t = new Float64Array(n);
  const useMarkers = s.useMarkers && markers.length >= 2;
  if (!useMarkers) {
    for (let k = 0; k < n; k++) t[k] = endMs - (n - k) * dt;
    return { times: t, mode: "hz" };
  }
  const M = markers.length;
  const last = markers[M - 1];
  const tLast = endMs - (n - last) * dt;
  const tm = (j) => tLast - (M - 1 - j) * 1000;
  let j = 0;
  for (let k = 0; k < n; k++) {
    if (k < markers[0]) { t[k] = tm(0) - (markers[0] - k) * dt; continue; }
    if (k >= last) { t[k] = tLast + (k - last) * dt; continue; }
    while (markers[j + 1] <= k) j++;
    const span = markers[j + 1] - markers[j];
    t[k] = tm(j) + (span ? ((k - markers[j]) / span) * 1000 : 0);
  }
  return { times: t, mode: "marcadores" };
}

// Acumulador por minuto (chave = início do minuto em ms).
export function createAccumulator() {
  return new Map();
}

export function addSample(acc, t, x, y, z, lsbPerG) {
  const key = Math.floor(t / MINUTE) * MINUTE;
  let a = acc.get(key);
  if (!a) { a = { n: 0, dev: 0, x: 0, y: 0, z: 0 }; acc.set(key, a); }
  const gx = x / lsbPerG, gy = y / lsbPerG, gz = z / lsbPerG;
  a.n++;
  a.dev += Math.abs(Math.sqrt(gx * gx + gy * gy + gz * gz) - 1);
  a.x += gx; a.y += gy; a.z += gz;
}

// Série contínua de minutos em [from, to). Minuto sem amostra: n 0 e o resto null.
export function minuteSeries(acc, from, to) {
  const out = [];
  const start = Math.floor(from / MINUTE) * MINUTE;
  for (let t = start; t < to; t += MINUTE) {
    const a = acc.get(t);
    if (!a || !a.n) { out.push({ t, n: 0, mg: null, x: null, y: null, z: null }); continue; }
    const r3 = (v) => Math.round(v * 1000) / 1000;
    out.push({ t, n: a.n, mg: Math.round((a.dev / a.n) * 10000) / 10, x: r3(a.x / a.n), y: r3(a.y / a.n), z: r3(a.z / a.n) });
  }
  return out;
}

// downloads: [{ at, phoneAtClock, sensorClock, packets }] (qualquer ordem).
// Devolve { minutes, diag } com a série na janela [from, to).
export function buildNight(downloads, settings = DEFAULT_SETTINGS, { from, to } = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const sorted = [...downloads].sort((a, b) => a.at - b.at);
  const ordered = orderDownloads(sorted);
  const acc = createAccumulator();
  const perMarker = [];
  const diag = [];
  let first = Infinity, last = -Infinity, total = 0;

  ordered.forEach((o, i) => {
    const pieces = decodeArc(o.arc);
    const samples = pieces.reduce((n, p) => n + p.xyz.length / 3, 0);
    const packetsUsed = pieces.reduce((n, p) => n + p.packets, 0);
    let cursor = anchorOf(sorted[i]);
    let secPerPacket = null;
    cursor -= (pieces.missingAfter || 0) * (78 / s.hz) * 1000;
    const modes = new Set();
    for (let k = pieces.length - 1; k >= 0; k--) {
      const p = pieces[k];
      const n = p.xyz.length / 3;
      for (let m = 1; m < p.markers.length; m++) perMarker.push(p.markers[m] - p.markers[m - 1]);
      if (n) {
        const { times, mode } = pieceTimes(n, p.markers, cursor, s);
        modes.add(mode);
        for (let q = 0; q < n; q++) addSample(acc, times[q], p.xyz[q * 3], p.xyz[q * 3 + 1], p.xyz[q * 3 + 2], s.lsbPerG);
        const startT = times[0];
        if (secPerPacket == null && p.packets) secPerPacket = (cursor - startT) / 1000 / p.packets;
        cursor = startT;
        first = Math.min(first, startT);
        last = Math.max(last, times[n - 1]);
      }
      if (p.missingBefore) cursor -= p.missingBefore * (secPerPacket ?? 78 / s.hz) * 1000;
    }
    total += samples;
    diag.push({ at: sorted[i].at, how: o.how, newPackets: o.newPackets, packetsUsed, samples, mode: [...modes].join("+") || null });
  });

  const lo = from ?? (Number.isFinite(first) ? first : 0);
  const hi = to ?? (Number.isFinite(last) ? last + 1 : lo);
  return {
    minutes: minuteSeries(acc, lo, hi),
    diag: { downloads: diag, totalSamples: total, samplesPerMarker: median(perMarker), first: Number.isFinite(first) ? first : null, last: Number.isFinite(last) ? last : null },
  };
}

// Resumo de uma noite já processada.
export function summarize(night) {
  const mins = night.minutes || [];
  const withData = mins.filter((m) => m.n > 0).length;
  const end = night.endedAt ?? (mins.length ? mins[mins.length - 1].t + MINUTE : night.startedAt);
  return {
    start: night.startedAt,
    end,
    durationMin: Math.max(0, Math.round((end - night.startedAt) / MINUTE)),
    totalMinutes: mins.length,
    withData,
    coverage: mins.length ? withData / mins.length : 0,
  };
}
