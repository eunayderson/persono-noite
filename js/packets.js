// Pacotes do canal de dados (char 81cf8768):
//   [seq u8][offset u24 LE][payload, normalmente 236 bytes][crc32 LE do resto]
// O offset é o endereço na memória circular do sensor (128 KB).

import { crc32 } from "./crc32.js";

export const HEADER = 4;
export const TAIL = 4;

export const packetOffset = (b) => b[1] | (b[2] << 8) | (b[3] << 16);

export const packetCrc = (b) => {
  const n = b.length;
  return (b[n - 4] | (b[n - 3] << 8) | (b[n - 2] << 16) | (b[n - 1] << 24)) >>> 0;
};

export const packetPayload = (b) => b.subarray(HEADER, b.length - TAIL);

export const packetIsValid = (b) =>
  b.length > HEADER + TAIL && crc32(b.subarray(0, b.length - TAIL)) === packetCrc(b);

// Monta um pacote válido (usado pelo sensor simulado e pelos testes).
export function makePacket(seq, offset, payload) {
  const b = new Uint8Array(HEADER + payload.length + TAIL);
  b[0] = seq & 0xff;
  b[1] = offset & 0xff;
  b[2] = (offset >> 8) & 0xff;
  b[3] = (offset >> 16) & 0xff;
  b.set(payload, HEADER);
  const n = b.length;
  new DataView(b.buffer).setUint32(n - TAIL, crc32(b.subarray(0, n - TAIL)), true);
  return b;
}

export const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function fromHex(s) {
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}
