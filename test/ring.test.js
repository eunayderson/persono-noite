import { test } from "node:test";
import assert from "node:assert/strict";
import { orderDownloads, largestGap } from "../js/ring.js";
import { makePacket, packetPayload } from "../js/packets.js";
import { decodePayload, trimFiller } from "../js/decode.js";

// Memória circular de brinquedo: S endereços de B bytes. Cada amostra guarda um contador
// em y e z, para conferir ordem e duplicação depois de decodificar.
class ToyRing {
  constructor(S = 8, B = 12) {
    this.S = S; this.B = B;
    this.mem = new Uint8Array(S * B).fill(0xff);
    this.slot = 0; this.pos = 0; this.count = 0;
  }
  write(n) {
    for (let k = 0; k < n; k++) {
      if (this.pos === 0) this.mem.fill(0xff, this.slot * this.B, (this.slot + 1) * this.B);
      const c = this.count++;
      this.mem.set([1, c & 0xff, (c >> 8) & 0xff], this.slot * this.B + this.pos);
      this.pos += 3;
      if (this.pos + 3 > this.B) { this.pos = 0; this.slot = (this.slot + 1) % this.S; }
    }
  }
  download() {
    const out = [];
    for (let s = 0; s < this.S; s++) out.push(makePacket(s, s * this.B, this.mem.subarray(s * this.B, (s + 1) * this.B)));
    return { packets: out };
  }
}

// Contadores na ordem do trecho, descontando os bytes já entregues.
function counters(entry) {
  if (!entry.packet) return [];
  const p = trimFiller(packetPayload(entry.packet));
  const { xyz } = decodePayload(p);
  const skip = entry.skipBytes ? decodePayload(p.subarray(0, entry.skipBytes)).xyz.length : 0;
  const out = [];
  for (let i = skip; i < xyz.length; i += 3) out.push((xyz[i + 1] & 0xff) | ((xyz[i + 2] & 0xff) << 8));
  return out;
}
const all = (res) => res.flatMap((r) => r.arc.flatMap(counters));
const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);

test("maior lacuna circular", () => {
  assert.deepEqual(largestGap([true, false, false, true, false]), { start: 1, len: 2 });
  assert.deepEqual(largestGap([false, true, true, false, false]), { start: 3, len: 3 });
  assert.equal(largestGap([true, true]), null);
});

test("downloads seguidos: sem duplicar e na ordem, passando pelo fim da memória", () => {
  const r = new ToyRing();
  r.write(20); const d1 = r.download(); // 5 endereços cheios
  r.write(16); const d2 = r.download(); // passa do fim e volta ao começo
  r.write(5); const d3 = r.download();
  const res = orderDownloads([d1, d2, d3]);
  assert.equal(res[0].how, "proximo");
  assert.equal(res[1].how, "mudancas");
  assert.deepEqual(all(res), range(0, 41));
  // o trecho do segundo download começa no endereço 5 e termina no 0 (deu a volta)
  assert.deepEqual(res[1].arc.map((e) => e.offset / 12), [5, 6, 7, 0]);
});

test("pacote incompleto completado depois não duplica", () => {
  const r = new ToyRing();
  r.write(10); const d1 = r.download(); // endereço 2 com 2 de 4 amostras
  r.write(7); const d2 = r.download(); // completa o 2 e escreve no 3 e 4
  r.write(1); const d3 = r.download();
  const res = orderDownloads([d1, d2, d3]);
  assert.equal(res[1].arc[0].offset, 24);
  assert.ok(res[1].arc[0].skipBytes > 0);
  assert.deepEqual(all(res), range(0, 18));
});

test("primeiro download sozinho usa o enchimento para achar o fim", () => {
  const r = new ToyRing();
  r.write(42); // deu a volta: memória cheia, endereço 2 incompleto
  const res = orderDownloads([r.download()]);
  assert.equal(res[0].how, "enchimento");
  const got = all(res);
  assert.equal(got[got.length - 1], 41);
  for (let i = 1; i < got.length; i++) assert.equal(got[i], got[i - 1] + 1);
});

test("primeiro download inferido pelo seguinte, sem enchimento", () => {
  const r = new ToyRing();
  r.write(32 + 12); // volta completa e mais 3 endereços cheios
  const d1 = r.download();
  r.write(8); const d2 = r.download();
  const res = orderDownloads([d1, d2]);
  assert.equal(res[0].how, "proximo");
  const got = all(res);
  assert.deepEqual(got, range(52 - got.length, 52));
});

test("pacote reescrito igual dentro do trecho continua contando", () => {
  const r = new ToyRing();
  r.write(8); const d1 = r.download();
  r.write(12);
  const d2 = r.download();
  // finge que o endereço do meio do trecho novo ficou idêntico ao do download anterior
  d2.packets[3] = d1.packets[3];
  const res = orderDownloads([d1, d2]);
  assert.deepEqual(res[1].arc.map((e) => e.offset / 12), [2, 3, 4]);
});

test("download sem nada novo devolve trecho vazio", () => {
  const r = new ToyRing();
  r.write(8); const d1 = r.download();
  const res = orderDownloads([d1, r.download()]);
  assert.equal(res[1].how, "sem-novos");
  assert.equal(res[1].arc.length, 0);
});
