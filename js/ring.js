// Deduplicação e ordem no tempo dos pacotes da memória circular.
//
// Cada download (40 00) devolve a memória inteira (cerca de 545 pacotes, 128 KB).
// Entre dois downloads, só mudam os endereços que o sensor reescreveu. Esses endereços
// novos formam um trecho contíguo da volta (podendo passar do fim para o começo), e o
// mais recente termina onde o sensor está escrevendo agora.
//
// Regras:
//   - um pacote é "novo" se o endereço nunca foi visto ou se o crc mudou;
//   - o trecho novo é a volta inteira menos o maior trecho contínuo de não novos
//     (assim um pacote reescrito com conteúdo igual, sensor muito parado, não quebra o trecho);
//   - se tudo mudou (primeiro download, ou ficou mais de ~20 min sem baixar) não dá para
//     saber onde o sensor está escrevendo pelo próprio download. Então usamos o começo do
//     trecho novo do download seguinte; sem ele, o pacote com enchimento no fim; sem isso,
//     o maior endereço (ordem crescente);
//   - o pacote em que o sensor estava escrevendo pode ser completado depois. Se o trecho
//     novo começa exatamente nele, os bytes já entregues (prefixo igual) são descontados.

import { packetOffset, packetCrc, packetPayload } from "./packets.js";
import { trimFiller } from "./decode.js";

export function commonPrefix(a, b) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  return i;
}

// Bytes do começo de "next" que já tinham sido entregues na versão anterior do mesmo
// endereço (o pacote em que o sensor estava escrevendo e que foi completado depois).
// Com enchimento na versão anterior, só vale se o trecho escrito reaparece inteiro.
export function continuedBytes(prev, next) {
  if (!prev) return 0;
  const full = packetPayload(prev);
  const kept = trimFiller(full);
  const same = commonPrefix(kept, packetPayload(next));
  if (kept.length < full.length) return same === kept.length ? same : 0;
  return same;
}

// A versão nova é a mesma escrita, só que completada? Exige enchimento na versão
// anterior: com o sensor parado, amostras iguais repetem muito e um prefixo igual
// por coincidência é comum, então prefixo sozinho não basta.
export function isContinuation(prev, next) {
  const full = packetPayload(prev);
  const kept = trimFiller(full);
  return kept.length < full.length && kept.length > 0 && commonPrefix(kept, packetPayload(next)) === kept.length;
}

// Maior trecho circular contínuo de posições com flag falsa. null se não houver nenhuma.
export function largestGap(isNew) {
  const n = isNew.length;
  if (!isNew.includes(false)) return null;
  if (!isNew.includes(true)) return { start: 0, len: n };
  let best = { start: -1, len: 0 };
  let run = 0;
  let runStart = 0;
  for (let k = 0; k < 2 * n; k++) {
    const j = k % n;
    if (isNew[j]) { run = 0; continue; }
    if (run === 0) runStart = j;
    run++;
    if (run > best.len && run < n) best = { start: runStart, len: run };
  }
  return best;
}

// downloads: [{ packets: Uint8Array[] }] em ordem cronológica.
// Devolve, para cada download, { how, newPackets, endOffset, arc } onde arc é a lista de
// { offset, packet (null se faltou), skipBytes } do mais antigo para o mais recente.
export function orderDownloads(downloads) {
  const offsets = [...new Set(downloads.flatMap((d) => d.packets.map(packetOffset)))].sort((a, b) => a - b);
  const N = offsets.length;
  const slotOf = new Map(offsets.map((o, i) => [o, i]));
  const lastKnown = new Map();

  const infos = downloads.map((d) => {
    const cur = new Map();
    for (const p of d.packets) cur.set(packetOffset(p), p);
    const isNew = new Array(N).fill(false);
    const prev = new Array(N).fill(null);
    for (const [off, p] of cur) {
      const j = slotOf.get(off);
      const old = lastKnown.get(off) ?? null;
      prev[j] = old;
      isNew[j] = !old || packetCrc(old) !== packetCrc(p);
    }
    for (const [off, p] of cur) lastKnown.set(off, p);
    return { cur, isNew, prev, newCount: isNew.filter(Boolean).length };
  });

  // 1) fim (onde o sensor escrevia) e tamanho do trecho novo de cada download
  const res = infos.map((info) => {
    if (!info.newCount) return { how: "sem-novos", end: -1, len: 0 };
    const gap = largestGap(info.isNew);
    if (!gap) return { how: null, end: -1, len: N }; // tudo mudou: resolve abaixo
    return { how: "mudancas", end: (gap.start - 1 + N) % N, len: N - gap.len };
  });

  // 2) tudo mudou: infere o fim pelos downloads seguintes
  res.forEach((r, i) => {
    if (r.how) return;
    const next = res[i + 1];
    if (next && next.how === "mudancas") {
      const start = (next.end - next.len + 1 + N) % N;
      const p = infos[i + 1].cur.get(offsets[start]);
      const mine = infos[i].cur.get(offsets[start]);
      const continued = p && mine && isContinuation(mine, p);
      r.end = continued ? start : (start - 1 + N) % N;
      r.how = "proximo";
      return;
    }
    const filled = offsets.findIndex((o) => {
      const p = infos[i].cur.get(o);
      return p && trimFiller(packetPayload(p)).length < packetPayload(p).length;
    });
    if (filled >= 0) { r.end = filled; r.how = "enchimento"; return; }
    r.end = N - 1;
    r.how = "maior-endereco";
  });

  // 3) monta os trechos, descontando o pacote que foi completado depois
  let prevEnd = -1;
  return res.map((r, i) => {
    const info = infos[i];
    const arc = [];
    const start = (r.end - r.len + 1 + N) % N;
    for (let k = 0; k < r.len; k++) {
      const j = (start + k) % N;
      const packet = info.cur.get(offsets[j]) ?? null;
      let skipBytes = 0;
      if (k === 0 && packet && j === prevEnd) skipBytes = continuedBytes(info.prev[j], packet);
      arc.push({ offset: offsets[j], packet, skipBytes });
    }
    if (r.end >= 0) prevEnd = r.end;
    return { how: r.how, newPackets: info.newCount, endOffset: r.end >= 0 ? offsets[r.end] : null, arc };
  });
}
