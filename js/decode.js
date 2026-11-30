// Decodificação (provisória) do payload dos pacotes.
//
// Hipótese, a partir de dados reais com o sensor parado (ver docs/protocolo.md da referência):
//   - amostras de 3 bytes: x, y, z em int8 (cerca de 64 unidades por g)
//   - marcadores intercalados que não são amostras:
//       "4x 00" / "5x 00"     (2 bytes); "58 00" parece ser 1 por segundo
//       "78 .. .."            (3 bytes)
//       "38 .. .. .. 32"      (5 bytes)
// Os pacotes brutos ficam guardados para refazer a conta se a hipótese mudar.

export const SECOND_MARKER = 0x58;

const int8 = (v) => (v > 127 ? v - 256 : v);

// Corta o enchimento no fim do payload (memória ainda não escrita).
// Dois "pontos" seguidos de 0xff (-1,-1,-1) ou de 0x00 (0,0,0) não existem fisicamente
// num travesseiro parado (seria queda livre), então uma sequência de 6 bytes ou mais
// iguais a 0xff ou 0x00 no fim é tratada como enchimento.
export function trimFiller(p) {
  for (const fill of [0xff, 0x00]) {
    let k = p.length;
    while (k > 0 && p[k - 1] === fill) k--;
    if (p.length - k >= 6) {
      // não corta o 00 de um marcador "58 00" logo antes do enchimento
      if (fill === 0x00 && k > 0 && p[k - 1] >= 0x40 && p[k - 1] <= 0x5f) k++;
      return p.subarray(0, k);
    }
  }
  return p;
}

// Devolve as amostras (xyz achatado) e a posição de cada marcador "58 00",
// medida em número de amostras antes dele.
export function decodePayload(p) {
  const xyz = [];
  const markers = [];
  let i = 0;
  while (i < p.length) {
    const b = p[i];
    if (b >= 0x40 && b <= 0x5f && i + 1 < p.length && p[i + 1] === 0x00) {
      if (b === SECOND_MARKER) markers.push(xyz.length / 3);
      i += 2;
      continue;
    }
    if (i + 3 > p.length) break;
    if (b === 0x78) { i += 3; continue; }
    if (b === 0x38 && p[i + 4] === 0x32) { i += 5; continue; }
    xyz.push(int8(b), int8(p[i + 1]), int8(p[i + 2]));
    i += 3;
  }
  return { xyz, markers };
}

export function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
