// The project's own raw deflate (src/deflate.ts), which makes every platform
// write the same 3MF bytes (WR-20, WA-02). Node's zlib, an independent
// inflater, reads every stream back.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync, deflateRawSync as zlibDeflateRaw } from 'node:zlib';

import { codeLengths, Deflater, deflateRawSync } from '../src/deflate.js';
import { Lcg } from '../src/rng.js';
import { modelXmlChunks } from '../src/threemf.js';
import { buildStrip } from '../src/strip.js';
import type { Mesh } from '../src/mesh.js';

const ascii = (s: string) => new TextEncoder().encode(s);
/** zlib's inflater returns a Buffer; compared as plain bytes. */
const inflate = (packed: Uint8Array) => {
  const b = inflateRawSync(packed);
  return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
};

function joined(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function inChunks(data: Uint8Array, sizes: (k: number) => number): Uint8Array {
  const d = new Deflater();
  const parts: Uint8Array[] = [];
  for (let o = 0, k = 0; o < data.length; k++) {
    const n = Math.max(1, sizes(k));
    parts.push(...d.push(data.subarray(o, o + n)));
    o += n;
  }
  parts.push(...d.finish());
  return joined(parts);
}

function random(n: number, seed: number, alphabet = 256): Uint8Array {
  const r = new Lcg(seed);
  return Uint8Array.from({ length: n }, () => Math.floor(r.next() * alphabet));
}

/** A grid mesh of the kind the shapes export: nU × nV points with varying depth. */
function gridMesh(nU: number, nV: number, seed: number): Mesh {
  const r = new Lcg(seed);
  const positions = new Float64Array(3 * nU * nV);
  for (let j = 0; j < nV; j++) {
    for (let i = 0; i < nU; i++) {
      const k = 3 * (j * nU + i);
      positions[k] = i * 0.2;
      positions[k + 1] = 0.8 + 2.2 * r.next();
      positions[k + 2] = 100 - j * 0.2;
    }
  }
  const indices: number[] = [];
  for (let j = 0; j + 1 < nV; j++) {
    for (let i = 0; i + 1 < nU; i++) {
      const a = j * nU + i;
      indices.push(a, a + nU, a + nU + 1, a, a + nU + 1, a + 1);
    }
  }
  return { positions, indices: Uint32Array.from(indices) };
}

const xmlOf = (mesh: Mesh) => joined([...modelXmlChunks([mesh])]);

test('deflate: an independent inflater reads every stream back exactly', () => {
  const cases: [string, Uint8Array][] = [
    ['empty', new Uint8Array(0)],
    ['one byte', Uint8Array.of(65)],
    ['two bytes', ascii('ab')],
    ['a run of one byte', new Uint8Array(100_000).fill(7)],
    ['random bytes', random(200_000, 1)],
    ['four letters', random(150_000, 2, 4)],
    ['text', ascii('The quick brown fox jumps over the lazy dog. '.repeat(3000))],
    ['the strip as 3MF XML', xmlOf(buildStrip())],
    ['a grid mesh as 3MF XML', xmlOf(gridMesh(300, 200, 3))],
    ['window-sized repeats', joined(Array.from({ length: 8 }, (_, k) => random(40_000, 10 + (k % 2))))],
  ];
  for (const [name, data] of cases) {
    const packed = deflateRawSync(data);
    assert.deepEqual(inflate(packed), data, name);
  }
});

test('deflate: the bytes depend only on the input, never on how it arrives in chunks', () => {
  const data = joined([xmlOf(gridMesh(200, 150, 4)), random(70_000, 5), ascii('tail '.repeat(1000))]);
  const whole = deflateRawSync(data);
  const r = new Lcg(6);
  for (const sizes of [() => 1, () => 7, () => 4096, () => 65_536, () => 100_000, () => 1 + Math.floor(r.next() * 9000)]) {
    assert.deepEqual(inChunks(data, sizes), whole);
  }
  assert.deepEqual(inflate(whole), data);
  // Two runs give the same bytes.
  assert.deepEqual(deflateRawSync(data), whole);
});

test('deflate: 3MF XML compresses to within 15% of zlib at its default level', () => {
  for (const mesh of [gridMesh(400, 300, 7), buildStrip()]) {
    const xml = xmlOf(mesh);
    const ours = deflateRawSync(xml).length;
    const zlib = zlibDeflateRaw(xml, { level: 6 }).length;
    assert.ok(ours <= 1.15 * zlib + 64, `${xml.length} bytes: ours ${ours}, zlib ${zlib}`);
  }
});

test('deflate: Huffman lengths stay within the limit and make a complete code', () => {
  const kraft = (lengths: Uint8Array) => lengths.reduce((s, l) => s + (l > 0 ? 2 ** -l : 0), 0);
  // Frequencies that would give a tree deeper than 15 without the limit.
  const fib = [1, 1];
  while (fib.length < 30) fib.push(fib[fib.length - 1] + fib[fib.length - 2]);
  for (const [freq, limit] of [[fib, 15], [fib, 7], [[5, 0, 0], 15], [[0, 0, 3], 15], [new Array(286).fill(0), 15], [Array.from({ length: 286 }, (_, k) => k + 1), 15]] as [number[], number][]) {
    const lengths = codeLengths(freq, limit);
    assert.ok(Math.max(...lengths) <= limit);
    assert.equal(kraft(lengths), 1, `complete for ${freq.length} symbols`);
    freq.forEach((f, s) => {
      if (f > 0) assert.ok(lengths[s] > 0);
    });
  }
});
