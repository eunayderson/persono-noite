// Exportação: CSV por minuto e JSON com os pacotes brutos em hex.

import { toHex } from "./packets.js";

const pad = (n) => String(n).padStart(2, "0");

// Hora local em ISO 8601 com o fuso, ex.: 2026-11-30T23:15:00-03:00
export function localIso(t) {
  const d = new Date(t);
  const off = -d.getTimezoneOffset();
  const a = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${off >= 0 ? "+" : "-"}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

export function minutesCsv(minutes) {
  const rows = ["hora_local,mg,amostras,x_g,y_g,z_g"];
  const f = (v) => (v == null ? "" : String(v));
  for (const m of minutes) rows.push([localIso(m.t), f(m.mg), m.n, f(m.x), f(m.y), f(m.z)].join(","));
  return rows.join("\n") + "\n";
}

export function rawJson(night, downloads) {
  const { minutes, ...meta } = night;
  return JSON.stringify({
    app: "persono-noite",
    formato: 1,
    noite: meta,
    downloads: downloads.map((d) => ({
      at: d.at,
      at_local: localIso(d.at),
      relogio_sensor: d.sensorClock,
      relogio_celular: d.phoneAtClock,
      info: d.info,
      nivel: d.level,
      pacotes_ruins: d.bad,
      interrompido: d.interrupted,
      pacotes: d.packets.map(toHex),
    })),
  });
}

export function fileName(night, ext) {
  const d = new Date(night.startedAt);
  return `persono-noite-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.${ext}`;
}

export function saveFile(name, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function shareFile(name, text, type) {
  const file = new File([text], name, { type });
  if (!navigator.canShare?.({ files: [file] })) return false;
  try { await navigator.share({ files: [file], title: name }); } catch { /* cancelado */ }
  return true;
}
