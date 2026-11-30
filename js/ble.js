// Comunicação com o sensor Persono via Web Bluetooth (adaptado do app de referência).
//   comando -> char 81cf8376 (write), resposta por indicação: 80 <op> <status> [dados]
//   dados   -> char 81cf8768 (notify), pacotes [seq][offset u24 LE][236 bytes][crc32 LE]
//   status  -> 01 ok, 02 comando desconhecido, 03 falta parâmetro
//
// Este app só LÊ: relógio (03), info (05) e memória (40 00). Comandos de configuração
// (6x/7x) e o serviço 7001 (OTA) nunca são usados; send() recusa qualquer outro opcode.

import { crc32 } from "./crc32.js";

export const SERVICE = "81cf8254-454d-11e8-adc0-fa7ae01bd428";
const CHAR_CMD = "81cf8376-454d-11e8-adc0-fa7ae01bd428";
const CHAR_DATA = "81cf8768-454d-11e8-adc0-fa7ae01bd428";
const EPOCH_2000_MS = Date.UTC(2000, 0, 1);
const ALLOWED_OPS = new Set([0x03, 0x05, 0x40]);

export async function bluetoothSupport() {
  if (!("bluetooth" in navigator)) return "unsupported";
  try {
    if (navigator.bluetooth.getAvailability && !(await navigator.bluetooth.getAvailability())) return "off";
  } catch { /* alguns navegadores não implementam */ }
  return "ok";
}

const timeout = (ms, text) => new Promise((_, reject) =>
  setTimeout(() => reject(Object.assign(new Error(text), { name: "TimeoutError" })), ms));

export class PersonoSensor extends EventTarget {
  #listening = new WeakSet();

  constructor({ log = () => {} } = {}) {
    super();
    this.log = log;
    this.device = null;
    this.cmd = null;
    this.data = null;
    this.pending = null;
    this.onPacket = null;
  }

  get connected() { return !!this.device?.gatt?.connected; }

  // Precisa de gesto do usuário (abre o seletor do navegador).
  async connect() {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: "Persono" }, { services: [SERVICE] }],
      optionalServices: [SERVICE],
    });
    this.#adopt(device);
    await this.#setup();
    return device.name;
  }

  // Reconecta no mesmo aparelho, sem gesto. Pode falhar se o sensor não estiver anunciando.
  async reconnect({ timeoutMs = 20000 } = {}) {
    if (!this.device) throw new Error("nenhum sensor escolhido");
    try {
      await Promise.race([this.#setup(), timeout(timeoutMs, "tempo esgotado reconectando")]);
    } catch (e) {
      try { if (this.device.gatt.connected) this.device.gatt.disconnect(); } catch { /* nada */ }
      throw e;
    }
  }

  #adopt(device) {
    if (this.device === device) return;
    this.device = device;
    device.addEventListener("gattserverdisconnected", () => {
      this.log("desconectado");
      if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(new Error("desconectado")); this.pending = null; }
      this.dispatchEvent(new Event("disconnect"));
    });
  }

  async #setup() {
    this.log(`conectando em ${this.device.name}`);
    const server = await this.device.gatt.connect();
    const svc = await server.getPrimaryService(SERVICE);
    this.cmd = await svc.getCharacteristic(CHAR_CMD);
    this.data = await svc.getCharacteristic(CHAR_DATA);
    // o navegador pode devolver o mesmo objeto depois de reconectar: não duplica o ouvinte
    if (!this.#listening.has(this.cmd)) {
      this.#listening.add(this.cmd);
      this.cmd.addEventListener("characteristicvaluechanged", (e) => this.#onCmd(e));
    }
    if (!this.#listening.has(this.data)) {
      this.#listening.add(this.data);
      this.data.addEventListener("characteristicvaluechanged", (e) => this.#onData(e));
    }
    await this.cmd.startNotifications();
    await this.data.startNotifications();
    this.log("conectado e inscrito nos canais");
    this.dispatchEvent(new Event("connect"));
  }

  disconnect() { if (this.connected) this.device.gatt.disconnect(); }

  #onCmd(e) {
    const b = new Uint8Array(e.target.value.buffer.slice(0));
    this.log(`<- ${hex(b)}`);
    if (this.pending && b[0] === 0x80 && b[1] === this.pending.op) {
      const p = this.pending; this.pending = null; clearTimeout(p.timer);
      p.resolve({ status: b[2], payload: b.slice(3) });
    }
  }

  #onData(e) {
    const b = new Uint8Array(e.target.value.buffer.slice(0));
    if (this.onPacket) this.onPacket(b);
  }

  async send(bytes, timeoutMs = 2500) {
    const op = bytes[0];
    if (!ALLOWED_OPS.has(op)) throw new Error(`comando ${op.toString(16)} bloqueado: o app só lê o sensor`);
    if (this.pending) throw new Error("comando anterior ainda pendente");
    const res = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending = null; reject(new Error(`sem resposta ao comando ${op.toString(16)}`)); }, timeoutMs);
      this.pending = { op, resolve, reject, timer };
    });
    this.log(`-> ${hex(bytes)}`);
    const buf = Uint8Array.from(bytes);
    if (this.cmd.writeValueWithResponse) await this.cmd.writeValueWithResponse(buf);
    else await this.cmd.writeValue(buf);
    return res;
  }

  async readClock() {
    const r = await this.send([0x03]);
    if (r.status !== 1 || r.payload.length < 4) return null;
    const secs = new DataView(r.payload.buffer, r.payload.byteOffset).getUint32(0, true);
    return new Date(EPOCH_2000_MS + secs * 1000);
  }

  async readInfo() {
    const r = await this.send([0x05]);
    return r.status === 1 ? r.payload : null;
  }

  // Descarrega a memória (40 00). Junta pacotes até o canal ficar quieto.
  async download({ onProgress, quietMs = 4000, maxMs = 5 * 60 * 1000 } = {}) {
    const packets = [];
    let bad = 0;
    let lastAt = Date.now();
    let expected = null;
    this.onPacket = (b) => {
      lastAt = Date.now();
      if (b.length < 9) return;
      const body = b.subarray(0, b.length - 4);
      const crc = new DataView(b.buffer, b.byteOffset + b.length - 4, 4).getUint32(0, true);
      if (crc32(body) !== crc) { bad++; return; }
      packets.push(b);
      onProgress?.({ packets: packets.length, bad, expected });
    };
    try {
      const r = await this.send([0x40, 0x00]);
      if (r.status !== 1) throw new Error(`sensor recusou o download (status ${r.status})`);
      if (r.payload.length >= 2) expected = r.payload[0] | (r.payload[1] << 8);
      this.log(`download iniciado, sensor anunciou ${expected ?? "?"}`);
      lastAt = Date.now();
      const t0 = Date.now();
      while (Date.now() - lastAt < quietMs && Date.now() - t0 < maxMs && this.connected) {
        await new Promise((r) => setTimeout(r, 250));
      }
    } finally {
      this.onPacket = null;
    }
    this.log(`download terminou: ${packets.length} pacotes válidos, ${bad} com CRC ruim`);
    return { packets, bad, expected, interrupted: !this.connected };
  }
}

export const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(" ");

// Erro do Bluetooth em frase curta. null = a pessoa cancelou o seletor.
export function bluetoothErrorText(e) {
  const name = e?.name || "", msg = String(e?.message || "");
  if (/adapter not available|bluetooth.*(off|disabled)|globally disabled/i.test(msg) || name === "NotSupportedError")
    return "Bluetooth indisponível. Confira se o Bluetooth do celular está ligado.";
  if (name === "NotFoundError" || /cancel/i.test(msg)) return null;
  if (/user gesture/i.test(msg)) return "Toque de novo no botão para escolher o sensor.";
  if (name === "NotAllowedError" || name === "SecurityError" || /permission|denied/i.test(msg))
    return "O navegador não deu permissão para o Bluetooth. Libere nas configurações do site.";
  if (name === "TimeoutError" || /timeout|tempo esgotado|sem resposta/i.test(msg))
    return "O sensor não respondeu. Mexa nele para acordar e tente de novo.";
  return "Não consegui falar com o sensor. Mexa nele para acordar e tente de novo.";
}
