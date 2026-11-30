// Tela do app: início, noite (gravando) e resultado.
// ?mock=1 usa o sensor simulado; &vel=60 acelera o relógio (1 s real = 1 min);
// &queda=1 derruba a conexão de vez em quando para testar a reconexão.

import { PersonoSensor, bluetoothSupport, bluetoothErrorText } from "./ble.js";
import { MockSensor } from "./mock-sensor.js";
import { NightRecorder } from "./recorder.js";
import { buildNight, summarize } from "./night.js";
import { activityChart } from "./chart.js";
import { minutesCsv, rawJson, fileName, saveFile, shareFile } from "./export.js";
import { loadSettings, saveSettings } from "./settings.js";
import { keepAwake, wakeState, onWakeChange } from "./wakelock.js";
import { now, setSpeed, getSpeed, resumeFrom } from "./clock.js";
import * as store from "./store.js";

const params = new URLSearchParams(location.search);
const MOCK = params.get("mock") === "1";
if (MOCK) {
  setSpeed(Number(params.get("vel")) || 1);
  try {
    resumeFrom(Number(sessionStorage.getItem("relogio-simulado")));
    setInterval(() => sessionStorage.setItem("relogio-simulado", String(now())), 1000);
  } catch { /* armazenamento bloqueado */ }
}

const $ = (id) => document.getElementById(id);
const log = (m) => console.log(`[persono-noite] ${m}`);

let settings = loadSettings();
const sensor = MOCK ? new MockSensor({ now, log, drop: params.get("queda") === "1" }) : new PersonoSensor({ log });
const recorder = new NightRecorder({ sensor, store, now, getSettings: () => settings, log, mock: MOCK });

// ---------- formatação ----------
const hhmm = (t) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const dia = (t) => new Date(t).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });
function duracao(ms) {
  const min = Math.max(0, Math.floor(ms / 60000));
  const h = Math.floor(min / 60);
  return h ? `${h} h ${String(min % 60).padStart(2, "0")} min` : `${min} min`;
}
const pct = (v) => `${Math.round(v * 100)}%`;

// ---------- navegação ----------
let currentNightId = null;
let timer = null;
function show(name) {
  for (const t of ["inicio", "noite", "resultado"]) $(`tela-${t}`).hidden = t !== name;
  document.body.classList.toggle("modo-noite", name === "noite");
  if (name !== "noite") document.body.classList.remove("breu");
  window.scrollTo(0, 0);
}

// ---------- início ----------
async function showHome() {
  show("inicio");
  $("erro-inicio").textContent = "";
  const aviso = $("aviso-suporte");
  aviso.hidden = true;
  if (!MOCK) {
    const sup = await bluetoothSupport();
    if (sup !== "ok") {
      aviso.hidden = false;
      aviso.textContent = sup === "off"
        ? "O Bluetooth parece desligado. Ligue e recarregue a página."
        : "Este navegador não tem Web Bluetooth. Use o Chrome no Android ou o app Bluefy no iPhone (abrindo por HTTPS).";
    }
  }
  const active = await store.getActiveNight();
  $("cartao-retomar").hidden = !active;
  $("bt-comecar").hidden = !!active;
  if (active) $("retomar-desde").textContent = `${dia(active.startedAt)}, ${hhmm(active.startedAt)}`;
  await renderList();
}

async function renderList() {
  const ul = $("lista-noites");
  const nights = await store.listNights();
  ul.replaceChildren();
  if (!nights.length) {
    const li = document.createElement("li");
    li.className = "vazio";
    li.textContent = "Nenhuma noite gravada ainda.";
    ul.append(li);
    return;
  }
  for (const n of nights) {
    const s = summarize(n);
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "bt";
    const fim = n.endedAt ? hhmm(n.endedAt) : "em andamento";
    b.innerHTML = `<span>${dia(n.startedAt)}, ${hhmm(n.startedAt)} a ${fim}` +
      `<span class="sub">${duracao(s.end - s.start)}${n.mock ? " · simulado" : ""}</span></span>` +
      `<span class="pct">${n.endedAt ? `${pct(s.coverage)} com dado` : ""}</span>`;
    b.addEventListener("click", () => (n.endedAt ? showResult(n.id) : null));
    if (!n.endedAt) b.disabled = true;
    li.append(b);
    ul.append(li);
  }
}

$("bt-comecar").addEventListener("click", async () => {
  $("erro-inicio").textContent = "";
  enterNight();
  try {
    await recorder.start();
  } catch (e) {
    leaveNight();
    await showHome();
    const t = bluetoothErrorText(e);
    if (t) $("erro-inicio").textContent = t;
  }
});

$("bt-retomar").addEventListener("click", async () => {
  const night = await store.getActiveNight();
  if (!night) return showHome();
  const downloads = await store.getDownloads(night.id);
  enterNight();
  try {
    await recorder.resume(night, downloads);
  } catch (e) {
    $("msg-noite").textContent = bluetoothErrorText(e) ?? "Escolha o sensor para continuar.";
  }
});

$("bt-encerrar-salva").addEventListener("click", async () => {
  if (!confirm("Encerrar a noite salva sem conectar ao sensor? Fica só o que já foi baixado.")) return;
  const night = await store.getActiveNight();
  if (!night) return showHome();
  await recorder.endOffline(night, await store.getDownloads(night.id));
  showResult(night.id);
});

// ---------- ajustes ----------
const form = $("form-ajustes");
function fillSettings() {
  form.hz.value = settings.hz;
  form.useMarkers.checked = settings.useMarkers;
  form.intervalMin.value = settings.intervalMin;
  form.lsbPerG.value = settings.lsbPerG;
}
form.addEventListener("change", () => {
  settings = saveSettings({
    hz: form.hz.value, useMarkers: form.useMarkers.checked, intervalMin: form.intervalMin.value, lsbPerG: form.lsbPerG.value,
  });
  fillSettings();
});
form.addEventListener("submit", (e) => e.preventDefault());

// ---------- noite ----------
const STATUS = {
  parado: ["Parado", ""],
  conectando: ["Conectando ao sensor...", "alerta"],
  conectado: ["Conectado", "ok"],
  baixando: ["Baixando a memória...", "ok"],
  reconectando: ["Reconectando...", "alerta"],
  desconectado: ["Desconectado", "erro"],
  encerrando: ["Encerrando...", "alerta"],
  encerrado: ["Noite encerrada", ""],
};

function enterNight() {
  show("noite");
  $("msg-noite").textContent = "";
  $("progresso").textContent = "";
  keepAwake(true);
  clearInterval(timer);
  timer = setInterval(() => { recorder.tick(); renderNight(); }, 1000);
  renderNight();
}

function leaveNight() {
  clearInterval(timer);
  timer = null;
  keepAwake(false);
}

function renderNight() {
  if ($("tela-noite").hidden) return;
  const t = now();
  $("relogio").textContent = hhmm(t);
  const [texto, tipo] = STATUS[recorder.status] ?? [recorder.status, ""];
  let estado = texto;
  if (recorder.status === "reconectando") {
    const espera = recorder.nextRetryAt ? Math.max(0, Math.ceil((recorder.nextRetryAt - Date.now()) / 1000)) : null;
    estado = recorder.attempt
      ? `Reconectando (tentativa ${recorder.attempt}${espera != null ? `, próxima em ${espera} s` : ""})`
      : "Reconectando...";
  }
  $("estado-texto").textContent = estado;
  $("estado").dataset.tipo = tipo;

  const n = recorder.night;
  $("n-tempo").textContent = n ? duracao(t - n.startedAt) : "-";
  $("n-minutos").textContent = n ? String(n.minutes.filter((m) => m.n > 0).length) : "-";
  $("n-ultimo").textContent = n?.lastDownloadAt ? hhmm(n.lastDownloadAt) : "ainda não";
  $("n-nivel").textContent = n?.level != null ? `${n.level}` : "-";
  $("n-tela").textContent = wakeState();
  $("n-proximo").textContent = recorder.busy ? "agora"
    : recorder.nextDueAt && sensor.connected ? hhmm(recorder.nextDueAt) : "ao reconectar";
  $("progresso").textContent = recorder.progress;
  const alerta = recorder.status === "reconectando"
    ? "A conexão caiu. Se não voltar, mexa no sensor para acordá-lo ou toque em Escolher o sensor de novo."
    : recorder.status === "desconectado" ? "Sem conexão. Mexa no sensor e toque em Escolher o sensor de novo." : recorder.message;
  if (alerta !== undefined) $("msg-noite").textContent = alerta ?? "";
  $("bt-reescolher").hidden = !["reconectando", "desconectado"].includes(recorder.status);
  $("bt-baixar").disabled = recorder.busy || !sensor.connected || !recorder.active;
  $("bt-encerrar").disabled = recorder.status === "encerrando";
}
recorder.addEventListener("change", renderNight);
onWakeChange(renderNight);

$("bt-baixar").addEventListener("click", () => recorder.downloadNow());
$("bt-escurecer").addEventListener("click", () => {
  const on = document.body.classList.toggle("breu");
  $("bt-escurecer").textContent = on ? "Clarear" : "Escurecer mais";
});
$("bt-reescolher").addEventListener("click", async () => {
  try { await recorder.connectAgain(); } catch (e) {
    const t = bluetoothErrorText(e);
    if (t) $("msg-noite").textContent = t;
  }
});
$("bt-encerrar").addEventListener("click", async () => {
  if (!confirm("Encerrar a noite? Vou baixar a memória do sensor uma última vez.")) return;
  await recorder.end();
  leaveNight();
  showResult(recorder.night.id);
});

window.addEventListener("beforeunload", (e) => {
  if (recorder.active) { e.preventDefault(); e.returnValue = ""; }
});

// ---------- resultado ----------
async function showResult(id) {
  const night = await store.getNight(id);
  if (!night) return showHome();
  currentNightId = id;
  show("resultado");
  renderResult(night);
}

function renderResult(night) {
  const s = summarize(night);
  $("res-titulo").textContent = `Noite de ${dia(night.startedAt)}${night.mock ? " (simulada)" : ""}`;
  const itens = [
    ["Início", hhmm(s.start)],
    ["Fim", hhmm(s.end)],
    ["Duração", duracao(s.end - s.start)],
    ["Minutos com dado", `${s.withData} de ${s.totalMinutes}`],
    ["Cobertura", pct(s.coverage)],
    ["Downloads", String(night.downloadCount ?? 0)],
  ];
  $("res-resumo").replaceChildren(...itens.map(([k, v]) => {
    const div = document.createElement("div");
    const dt = document.createElement("dt"); dt.textContent = k;
    const dd = document.createElement("dd"); dd.textContent = v;
    div.append(dt, dd);
    return div;
  }));
  // largura real da caixa: o texto do SVG fica no tamanho certo em qualquer tela
  const largura = Math.max(300, Math.round($("res-grafico").clientWidth - 8));
  $("res-grafico").innerHTML = activityChart(night.minutes || [], { width: largura, height: 210 });
  const d = night.diag || {};
  $("res-diag").textContent = [
    `sensor: ${night.sensorName ?? "?"}  nível final: ${night.level ?? "?"}`,
    `ajustes: ${JSON.stringify(night.settings ?? {})}`,
    `amostras: ${d.totalSamples ?? "?"}  amostras entre marcadores 58 00 (mediana): ${d.samplesPerMarker ?? "sem marcadores"}`,
    ...(d.downloads || []).map((x) =>
      `${hhmm(x.at)}  ordem: ${x.how}  novos: ${x.newPackets}  usados: ${x.packetsUsed}  amostras: ${x.samples}  tempo por: ${x.mode ?? "-"}`),
  ].join("\n");
  $("bt-compartilhar").hidden = !navigator.canShare;
}

const currentNight = () => store.getNight(currentNightId);

$("bt-csv").addEventListener("click", async () => {
  const n = await currentNight();
  saveFile(fileName(n, "csv"), minutesCsv(n.minutes), "text/csv");
});
$("bt-compartilhar").addEventListener("click", async () => {
  const n = await currentNight();
  const ok = await shareFile(fileName(n, "csv"), minutesCsv(n.minutes), "text/csv");
  if (!ok) saveFile(fileName(n, "csv"), minutesCsv(n.minutes), "text/csv");
});
$("bt-json").addEventListener("click", async () => {
  const n = await currentNight();
  saveFile(fileName(n, "json"), rawJson(n, await store.getDownloads(n.id)), "application/json");
});
$("bt-recalcular").addEventListener("click", async () => {
  const n = await currentNight();
  const r = buildNight(await store.getDownloads(n.id), settings, { from: n.startedAt, to: n.endedAt ?? now() });
  Object.assign(n, { minutes: r.minutes, diag: r.diag, settings });
  await store.saveNight(n);
  renderResult(n);
});
$("bt-apagar").addEventListener("click", async () => {
  if (!confirm("Apagar esta noite e os dados brutos dela? Não dá para desfazer.")) return;
  await store.deleteNight(currentNightId);
  showHome();
});
$("bt-voltar").addEventListener("click", () => showHome());

// ---------- partida ----------
if (MOCK) {
  const sel = $("selo-mock");
  sel.hidden = false;
  sel.textContent = getSpeed() > 1 ? `Simulado ${getSpeed()}x` : "Simulado";
}
fillSettings();
store.persist();
showHome();
