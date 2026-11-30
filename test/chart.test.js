import { test } from "node:test";
import assert from "node:assert/strict";
import { activityChart } from "../js/chart.js";

test("gráfico mostra lacuna para minuto sem dado e barras para o resto", () => {
  const t = Date.UTC(2026, 10, 30, 3, 0, 0);
  const minutes = [10, null, null, 40].map((mg, i) => ({ t: t + i * 60000, mg, n: mg == null ? 0 : 1500 }));
  const svg = activityChart(minutes);
  assert.match(svg, /^<svg/);
  assert.equal((svg.match(/<g class="lacunas"><rect/g) || []).length, 1);
  assert.equal((svg.match(/M\d/g) || []).length, 2);
});

test("sem minutos devolve aviso", () => {
  assert.match(activityChart([]), /Sem minutos/);
});
