// Gravação da noite: mantém a conexão aberta, baixa a memória a cada N minutos,
// reconecta sozinho (sem gesto) quando a conexão cai e baixa assim que volta.
//
// Estados: parado, conectando, conectado, baixando, reconectando, desconectado,
// encerrando, encerrado. Dispara "change" a cada mudança.

import { buildNight } from "./night.js";
import { toHex } from "./packets.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RETRY_AFTER_FAIL_MS = 60000;

export class NightRecorder extends EventTarget {
  constructor({ sensor, store, now = () => Date.now(), getSettings, log = () => {}, mock = false, backoff = (n) => Math.min(60000, 2000 * 2 ** Math.min(n, 5)) }) {
    super();
    Object.assign(this, { sensor, store, now, getSettings, log, mock, backoff });
    this.status = "parado";
    this.night = null;
    this.downloads = [];
    this.busy = false;
    this.ending = false;
    this.reconnecting = false;
    this.attempt = 0;
    this.nextRetryAt = null;
    this.nextDueAt = null;
    this.progress = "";
    this.message = "";
    sensor.addEventListener("disconnect", () => this.#onDisconnect());
  }

  get active() { return !!this.night && !this.night.endedAt; }

  #set(status, message) {
    this.status = status;
    if (message !== undefined) this.message = message;
    this.dispatchEvent(new Event("change"));
  }
  #emit() { this.dispatchEvent(new Event("change")); }

  // Começa uma noite nova. Precisa de gesto (escolha do sensor).
  async start() {
    this.#set("conectando", "Procurando o sensor...");
    try {
      await this.sensor.connect();
    } catch (e) {
      this.#set("parado", "");
      throw e;
    }
    const t = this.now();
    this.night = {
      id: `noite-${t}`, startedAt: t, endedAt: null, sensorName: this.sensor.device?.name ?? null,
      mock: this.mock, minutes: [], lastDownloadAt: null, level: null, downloadCount: 0, settings: this.getSettings(),
    };
    this.downloads = [];
    await this.store.saveNight(this.night);
    this.#set("conectado", "");
    await this.downloadNow();
  }

  // Retoma uma noite salva (após recarregar a página). Precisa de gesto.
  async resume(night, downloads) {
    this.night = night;
    this.downloads = downloads;
    this.recompute();
    await this.connectAgain();
  }

  // Escolher o sensor de novo pelo seletor (gesto), por exemplo quando a reconexão automática não volta.
  async connectAgain() {
    this.#set("conectando", "Procurando o sensor...");
    try {
      await this.sensor.connect();
    } catch (e) {
      this.#set(this.sensor.connected ? "conectado" : "desconectado", "");
      throw e;
    }
    this.attempt = 0;
    this.#set("conectado", "");
    await this.downloadNow();
  }

  // Chamado a cada segundo pela tela: baixa quando chega a hora.
  tick() {
    if (!this.active || this.busy || this.ending || !this.sensor.connected) return;
    if (this.nextDueAt != null && this.now() < this.nextDueAt) return;
    this.downloadNow();
  }

  async downloadNow() {
    if (this.busy || !this.active || !this.sensor.connected) return false;
    this.busy = true;
    this.progress = "Lendo o relógio do sensor...";
    this.#set("baixando");
    let ok = false;
    try {
      const phoneAtClock = this.now();
      let clock = null;
      try { clock = await this.sensor.readClock(); } catch (e) { this.log(`relógio: ${e.message}`); }
      let info = null;
      try { info = await this.sensor.readInfo(); } catch (e) { this.log(`info: ${e.message}`); }
      if (!this.sensor.connected) throw new Error("desconectado");
      const level = info?.length ? info[info.length - 1] : null;
      this.progress = "Baixando a memória...";
      this.#emit();
      const res = await this.sensor.download({
        onProgress: ({ packets, expected }) => {
          this.progress = `Baixando: ${packets}${expected ? ` de ~${expected}` : ""} pacotes`;
          this.#emit();
        },
      });
      const d = {
        nightId: this.night.id, at: this.now(), phoneAtClock, sensorClock: clock ? clock.getTime() : null,
        info: info ? toHex(info) : null, level, packets: res.packets, bad: res.bad, expected: res.expected, interrupted: res.interrupted,
      };
      if (res.packets.length) {
        d.id = await this.store.addDownload(d);
        this.downloads.push(d);
      }
      this.night.lastDownloadAt = d.at;
      if (level != null) this.night.level = level;
      this.night.downloadCount = this.downloads.length;
      this.recompute();
      await this.store.saveNight(this.night);
      this.progress = res.packets.length
        ? `${res.packets.length} pacotes${res.bad ? `, ${res.bad} com erro` : ""}${res.interrupted ? " (conexão caiu no meio)" : ""}`
        : "O sensor não mandou dados.";
      ok = res.packets.length > 0 && !res.interrupted;
    } catch (e) {
      this.log(`download: ${e.message}`);
      this.progress = `Falhou: ${e.message}`;
    } finally {
      this.busy = false;
      this.nextDueAt = this.now() + (ok ? this.getSettings().intervalMin * 60000 : RETRY_AFTER_FAIL_MS);
      if (this.active && !this.ending) this.#set(this.sensor.connected ? "conectado" : "reconectando");
      else this.#emit();
    }
    return ok;
  }

  recompute() {
    if (!this.night) return;
    const settings = this.getSettings();
    const to = this.night.endedAt ?? this.now();
    const r = buildNight(this.downloads, settings, { from: this.night.startedAt, to });
    this.night.minutes = r.minutes;
    this.night.diag = r.diag;
    this.night.settings = settings;
  }

  #onDisconnect() {
    if (!this.active || this.ending) return;
    this.#set("reconectando", "A conexão caiu. Tentando reconectar...");
    this.#reconnectLoop();
  }

  async #reconnectLoop() {
    if (this.reconnecting) return;
    this.reconnecting = true;
    this.attempt = 0;
    try {
      while (this.active && !this.ending && !this.sensor.connected) {
        const wait = this.backoff(this.attempt);
        this.nextRetryAt = Date.now() + wait;
        this.#emit();
        await sleep(wait);
        if (!this.active || this.ending || this.sensor.connected) break;
        this.attempt++;
        this.nextRetryAt = null;
        this.#emit();
        try { await this.sensor.reconnect(); } catch (e) { this.log(`reconectar (tentativa ${this.attempt}): ${e.message}`); }
      }
    } finally {
      this.reconnecting = false;
      this.nextRetryAt = null;
    }
    if (this.active && !this.ending && this.sensor.connected && !this.busy) {
      this.attempt = 0;
      this.#set("conectado", "Reconectado.");
      await this.downloadNow();
    }
  }

  // Encerra: espera o download em curso, baixa uma última vez e desconecta.
  async end({ finalDownload = true, endAt = null } = {}) {
    if (!this.night) return;
    this.ending = true;
    this.#set("encerrando", "Encerrando a noite...");
    while (this.busy) await sleep(200);
    if (finalDownload && this.sensor.connected) {
      this.ending = false; // deixa o download final rodar
      await this.downloadNow();
      this.ending = true;
    }
    this.night.endedAt = endAt ?? this.now();
    this.recompute();
    await this.store.saveNight(this.night);
    try { this.sensor.disconnect(); } catch { /* nada */ }
    this.ending = false;
    this.#set("encerrado", "");
  }

  // Encerra uma noite salva sem conectar (ex.: sensor perdido).
  async endOffline(night, downloads) {
    this.night = night;
    this.downloads = downloads;
    await this.end({ finalDownload: false, endAt: night.lastDownloadAt ?? this.now() });
  }
}
