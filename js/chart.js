// Gráfico SVG da atividade por minuto. Minuto sem dado aparece como faixa hachurada.

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const hhmm = (t) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

function niceTop(v) {
  const steps = [20, 50, 100, 200, 300, 500, 1000, 2000];
  return steps.find((s) => s >= v) ?? Math.ceil(v / 1000) * 1000;
}

export function activityChart(minutes, { width = 640, height = 220 } = {}) {
  if (!minutes.length) return `<p class="vazio">Sem minutos para mostrar.</p>`;
  const padL = 40, padR = 8, padT = 22, padB = 26;
  const pw = width - padL - padR, ph = height - padT - padB;
  const vals = minutes.filter((m) => m.mg != null).map((m) => m.mg).sort((a, b) => a - b);
  const top = niceTop(vals.length ? Math.max(20, vals[Math.floor((vals.length - 1) * 0.98)]) : 20);
  const bw = pw / minutes.length;
  const base = padT + ph;
  let bars = "";
  let gaps = "";
  let gapStart = -1;
  const flushGap = (end) => {
    if (gapStart < 0) return;
    gaps += `<rect x="${(padL + gapStart * bw).toFixed(2)}" y="${padT}" width="${((end - gapStart) * bw).toFixed(2)}" height="${ph}"/>`;
    gapStart = -1;
  };
  minutes.forEach((m, i) => {
    if (m.mg == null) { if (gapStart < 0) gapStart = i; return; }
    flushGap(i);
    const h = Math.max(1, Math.min(1, m.mg / top) * ph);
    bars += `M${(padL + i * bw).toFixed(2)} ${base}v${(-h).toFixed(2)}h${Math.max(bw, 0.6).toFixed(2)}v${h.toFixed(2)}z`;
  });
  flushGap(minutes.length);

  // marcas de hora cheia (no máximo ~8 rótulos)
  const t0 = minutes[0].t;
  const span = minutes.length;
  const every = [1, 2, 3, 4, 6].find((h) => span / (60 * h) <= 8) ?? 12;
  let xTicks = "";
  const firstHour = Math.ceil(t0 / 3600000) * 3600000;
  for (let t = firstHour; t < t0 + span * 60000; t += 3600000) {
    if (new Date(t).getHours() % every) continue;
    const x = padL + ((t - t0) / 60000) * bw;
    xTicks += `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${base}" class="grade"/>` +
      `<text x="${x.toFixed(1)}" y="${height - 8}" text-anchor="middle">${esc(hhmm(t))}</text>`;
  }
  const yTicks = [0, top / 2, top].map((v) => {
    const y = base - (v / top) * ph;
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" class="grade"/>` +
      `<text x="${padL - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end">${v}</text>`;
  }).join("");

  return `<svg class="grafico" viewBox="0 0 ${width} ${height}" role="img" aria-label="Atividade por minuto em mg, de ${esc(hhmm(t0))}">` +
    `<defs><pattern id="hachura" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" class="hachura"/></pattern></defs>` +
    `<g class="lacunas">${gaps}</g>${yTicks}${xTicks}<path class="barras" d="${bars}"/>` +
    `<text x="${padL - 6}" y="12" text-anchor="end" class="unidade">mg</text></svg>`;
}
