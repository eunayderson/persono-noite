// Gera os ícones PNG do app (lua crescente) sem dependências: node tools/gerar-icones.mjs
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { crc32 } from "../js/crc32.js";

function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) raw.set(pixel(x / size, y / size), y * (size * 4 + 1) + 1 + x * 4);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// Fundo escuro em tela cheia (serve como "maskable") e lua dentro da área segura.
const BG = [5, 6, 11, 255], MOON = [175, 162, 245, 255];
const moon = (u, v) => {
  const d1 = Math.hypot(u - 0.5, v - 0.5), d2 = Math.hypot(u - 0.62, v - 0.4);
  const a = Math.min(1, Math.max(0, (0.26 - d1) * 300)) * Math.min(1, Math.max(0, (d2 - 0.22) * 300));
  return BG.map((c, i) => (i === 3 ? 255 : Math.round(c + (MOON[i] - c) * a)));
};
for (const s of [192, 512]) writeFileSync(new URL(`../icons/icone-${s}.png`, import.meta.url), png(s, moon));
console.log("ícones gerados");
