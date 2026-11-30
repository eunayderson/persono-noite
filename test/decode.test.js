import { test } from "node:test";
import assert from "node:assert/strict";
import { decodePayload, trimFiller, median } from "../js/decode.js";
import { makePacket, packetIsValid, packetOffset, packetPayload, toHex, fromHex } from "../js/packets.js";

const bytes = (...a) => Uint8Array.from(a.map((v) => v & 0xff));

test("decodifica amostras xyz em int8", () => {
  const { xyz, markers } = decodePayload(bytes(0, 0, 64, -3, 2, 63));
  assert.deepEqual(xyz, [0, 0, 64, -3, 2, 63]);
  assert.deepEqual(markers, []);
});

test("pula marcadores e guarda a posição do 58 00", () => {
  const p = bytes(1, 2, 64, 0x58, 0x00, 3, 4, 65, 0x41, 0x00, 0x78, 9, 9, 0x38, 1, 1, 1, 0x32, 5, 6, 66, 0x58, 0x00);
  const { xyz, markers } = decodePayload(p);
  assert.deepEqual(xyz, [1, 2, 64, 3, 4, 65, 5, 6, 66]);
  assert.deepEqual(markers, [1, 3]);
});

test("38 sem o 32 na quinta posição é amostra", () => {
  const { xyz } = decodePayload(bytes(0x38, 1, 2, 3, 4, 5));
  assert.deepEqual(xyz, [56, 1, 2, 3, 4, 5]);
});

test("sobra de 1 ou 2 bytes no fim é ignorada", () => {
  assert.deepEqual(decodePayload(bytes(1, 2, 3, 0xff, 0xff)).xyz, [1, 2, 3]);
});

test("corta enchimento 0xff e 0x00 no fim, preservando marcador", () => {
  assert.equal(trimFiller(bytes(1, 2, 3, ...Array(10).fill(0xff))).length, 3);
  assert.equal(trimFiller(bytes(1, 2, 3, 0x58, ...Array(8).fill(0))).length, 5);
  assert.equal(trimFiller(bytes(1, 2, 3, 0xff, 0xff)).length, 5);
});

test("pacote com crc e offset", () => {
  const p = makePacket(7, 0x01a2b3, bytes(1, 2, 3));
  assert.ok(packetIsValid(p));
  assert.equal(packetOffset(p), 0x01a2b3);
  assert.deepEqual([...packetPayload(p)], [1, 2, 3]);
  const bad = p.slice(); bad[5] ^= 1;
  assert.ok(!packetIsValid(bad));
  assert.deepEqual(fromHex(toHex(p)), p);
});

test("mediana", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
});
