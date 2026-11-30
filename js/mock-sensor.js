// Sensor simulado (?mock=1): mesma interface de PersonoSensor (ble.js), sem hardware.
// Imita a memória circular de 128 KB: 555 endereços de 236 bytes, amostras xyz int8
// a 25 Hz e um marcador "58 00" por segundo. O endereço em que está escrevendo fica com
// enchimento 0xff no fim. Cada download devolve a memória inteira, como o sensor real.

import { makePacket } from "./packets.js";

export const MOCK_NAME = "Persono-SIMULADO";

// Gerador determinístico (mulberry32).
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (n) => rng(n * 2654435761)();

// Posições do travesseiro (x, y, z ~64 por g). x fica entre -40 e 40 para não ser
// confundido com marcador pelo decodificador.
const POSES = [[0, 0, 64], [18, 4, 61], [-22, 10, 58], [6, -30, 56]];

export class MockRing {
  constructor({ slots = 555, slotBytes = 236, hz = 25, startMs = 0, seed = 7 } = {}) {
    this.slots = slots;
    this.B = slotBytes;
    this.hz = hz;
    this.t0 = startMs;
    this.mem = new Uint8Array(slots * slotBytes).fill(0xff);
    this.written = new Uint8Array(slots);
    this.slot = 0;
    this.pos = 0;
    this.g = 0; // amostras já geradas
    this.rand = rng(seed ^ Math.floor(startMs / 1000));
  }

  // Movimento do minuto: quase sempre parado, às vezes vira (troca de posição) ou se mexe.
  sampleAt(g) {
    const minute = Math.floor(g / (this.hz * 60));
    const pose = POSES[Math.floor(hash(Math.floor(minute / 23) + 1) * POSES.length)];
    const h = hash(minute + 1000);
    const amp = h < 0.06 ? 22 : h < 0.16 ? 6 : 0;
    const noise = () => (amp ? Math.round((this.rand() - 0.5) * 2 * amp) : this.rand() < 0.08 ? (this.rand() < 0.5 ? -1 : 1) : 0);
    const x = Math.max(-40, Math.min(40, pose[0] + noise()));
    return [x, pose[1] + noise(), pose[2] + noise()];
  }

  #byte(b) {
    if (this.pos === 0) {
      this.mem.fill(0xff, this.slot * this.B, (this.slot + 1) * this.B);
      this.written[this.slot] = 1;
    }
    this.mem[this.slot * this.B + this.pos] = b & 0xff;
    this.pos++;
    if (this.pos === this.B) { this.pos = 0; this.slot = (this.slot + 1) % this.slots; }
  }

  // Grava um registro sem quebrá-lo entre dois endereços (sobra fica 0xff).
  #record(bytes) {
    if (this.pos + bytes.length > this.B) { this.pos = 0; this.slot = (this.slot + 1) % this.slots; }
    for (const b of bytes) this.#byte(b);
  }

  generateUntil(tMs) {
    const target = Math.floor(((tMs - this.t0) / 1000) * this.hz);
    for (; this.g < target; this.g++) {
      if (this.g > 0 && this.g % this.hz === 0) this.#record([0x58, 0x00]);
      this.#record(this.sampleAt(this.g));
    }
  }

  packets() {
    const out = [];
    let seq = 0;
    for (let s = 0; s < this.slots; s++) {
      if (!this.written[s]) continue;
      out.push(makePacket(seq++, s * this.B, this.mem.subarray(s * this.B, (s + 1) * this.B)));
    }
    return out;
  }
}

const sleep = (ms) => (ms ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

export class MockSensor extends EventTarget {
  // drop: derruba a conexão a cada ~47 min simulados e recusa 2 tentativas de reconectar.
  constructor({ now = () => Date.now(), log = () => {}, drop = false, delayMs = 300, name = MOCK_NAME } = {}) {
    super();
    this.now = now;
    this.log = log;
    this.opts = { drop, delayMs, name };
    this.device = null;
    this.ring = null;
    this._connected = false;
    this.refuse = 0;
    this.nextDropAt = null;
    this.timer = null;
  }

  get connected() { return this._connected; }

  async connect() {
    await sleep(this.opts.delayMs);
    if (!this.ring) {
      const t = this.now();
      this.ring = new MockRing({ startMs: t - 40 * 60000 });
      this.ring.generateUntil(t);
      this.startedAt = t;
    }
    this.device = { name: this.opts.name };
    this.#up();
    return this.opts.name;
  }

  async reconnect() {
    await sleep(this.opts.delayMs);
    if (this.refuse > 0) {
      this.refuse--;
      throw Object.assign(new Error("simulado: sensor não respondeu"), { name: "NetworkError" });
    }
    this.#up();
  }

  #up() {
    this._connected = true;
    this.log(`sensor simulado conectado (${this.opts.name})`);
    if (this.opts.drop) {
      this.nextDropAt = this.now() + 47 * 60000;
      clearInterval(this.timer);
      this.timer = setInterval(() => {
        if (this._connected && this.now() >= this.nextDropAt) {
          this.refuse = 2;
          this.log("simulado: conexão caiu");
          this.disconnect();
        }
      }, 500);
    }
    this.dispatchEvent(new Event("connect"));
  }

  disconnect() {
    clearInterval(this.timer);
    if (!this._connected) return;
    this._connected = false;
    this.dispatchEvent(new Event("disconnect"));
  }

  #check() { if (!this._connected) throw Object.assign(new Error("desconectado"), { name: "NetworkError" }); }

  async readClock() { this.#check(); return new Date(Math.floor(this.now() / 1000) * 1000); }

  async readInfo() {
    this.#check();
    const hours = (this.now() - (this.startedAt ?? this.now())) / 3600000;
    return new Uint8Array([0x0f, 0x62, 0x02, 0x00, 0x01, 0x1d, 0x61, Math.max(0, Math.round(95 - hours))]);
  }

  async download({ onProgress } = {}) {
    this.#check();
    this.ring.generateUntil(this.now());
    const all = this.ring.packets();
    const packets = [];
    const step = Math.ceil(all.length / 8);
    for (let i = 0; i < all.length; i += step) {
      if (!this._connected) break;
      packets.push(...all.slice(i, i + step));
      onProgress?.({ packets: packets.length, bad: 0, expected: all.length });
      await sleep(this.opts.delayMs / 3);
    }
    this.log(`download simulado: ${packets.length} pacotes`);
    return { packets, bad: 0, expected: all.length, interrupted: !this._connected };
  }
}
