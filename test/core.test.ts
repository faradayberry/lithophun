import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, open, readFile } from 'node:fs/promises';

import { Lcg, testThickness } from '../src/rng.js';
import { buildTube, tubePointCount, tubeTriangleCount, TUBE_SIZES } from '../src/tube.js';
import { checkArea, checkDistinctPoints, checkEdgePairing, checkVolume, signedVolume } from '../src/checks.js';
import { crc32 } from '../src/crc32.js';
import { stlPieces, stlSize, writeStl } from '../src/stl.js';
import { formatCoord, write3mf } from '../src/threemf.js';
import { MemorySink, PieceSink, type ByteSink } from '../src/sink.js';
import type { Mesh } from '../src/mesh.js';
import { PYTHON, SKIP_WITHOUT_PYTHON } from './python.js';

const OUT = 'build/test-out';

function fileSink(handlePromise: ReturnType<typeof open>): ByteSink {
  return {
    async write(chunk) {
      await (await handlePromise).write(chunk);
    },
    async close() {
      await (await handlePromise).close();
    },
  };
}

function readback(file: string, ...expect: string[]): Record<string, unknown> {
  const run = spawnSync(PYTHON ?? 'python', ['-I', 'tools/readback.py', file, ...expect], { encoding: 'utf8' });
  assert.equal(run.error, undefined, `python did not start: ${run.error?.message}`);
  const lines = run.stdout.trim().split('\n');
  const result = JSON.parse(lines[lines.length - 1]) as Record<string, unknown>;
  assert.deepEqual(result.problems, [], `read-back problems: ${run.stdout}${run.stderr}`);
  assert.equal(run.status, 0);
  return result;
}

function copyMesh(m: Mesh): Mesh {
  return { positions: m.positions.slice(), indices: m.indices.slice() };
}

test('D-05: seed 1 gives 1.320 first', () => {
  const rng = new Lcg(1);
  assert.equal(testThickness(rng.next()), 1.32);
  // every value lies in 0.8 .. 3.0 and has three decimals
  for (let n = 0; n < 10000; n++) {
    const t = testThickness(rng.next());
    assert.ok(t >= 0.8 && t <= 3.0, `t = ${t}`);
    assert.equal(Math.round(t * 1000) / 1000, t);
  }
});

test('D-10: counts for the four named sizes', () => {
  const expected = { '1M': [1e6, 5e5], '2M': [2e6, 1e6], '4M': [4e6, 2e6], '10M': [1e7, 5e6] } as const;
  for (const [name, size] of Object.entries(TUBE_SIZES)) {
    const [t, p] = expected[name as keyof typeof expected];
    assert.equal(tubeTriangleCount(size.nU, size.nV), t, name);
    assert.equal(tubePointCount(size.nU, size.nV), p, name);
    assert.equal(stlSize(t), 84 + 50 * t);
  }
});

test('1M tube: first vertex and triangle match the F-02 example', () => {
  const tube = buildTube(TUBE_SIZES['1M']);
  const p = tube.mesh.positions;
  assert.equal(tube.mesh.indices.length / 3, 1e6);
  assert.equal(p.length / 3, 5e5);
  assert.deepEqual([formatCoord(p[0]), formatCoord(p[1]), formatCoord(p[2])], ['0', '-51.32', '156.1372']);
  assert.deepEqual(Array.from(tube.mesh.indices.subarray(0, 3)), [0, 1000, 1001]);
});

test('K-01 to K-04 pass on tubes', () => {
  for (const [nU, nV] of [[3, 1], [4, 2], [40, 10], [101, 7]]) {
    const { mesh } = buildTube({ nU, nV });
    for (const result of [checkEdgePairing(mesh), checkDistinctPoints(mesh), checkVolume(mesh), checkArea(mesh)]) {
      assert.ok(result.pass, `${nU}x${nV} ${result.id}: ${result.detail}`);
    }
  }
});

test('tube volume is close to the analytic shell volume', () => {
  // With constant thickness the solid is a prism between two regular polygons.
  const nU = 400, nV = 50, R = 50, t = 2;
  const { mesh, height } = buildTube({ nU, nV, shapeThickness: () => t });
  const polygon = (r: number) => 0.5 * nU * r * r * Math.sin((2 * Math.PI) / nU);
  const expected = (polygon(R + t) - polygon(R)) * height;
  assert.ok(Math.abs(signedVolume(mesh) - expected) / expected < 1e-9);
});

test('checks fail on broken meshes', () => {
  const { mesh } = buildTube({ nU: 12, nV: 3 });

  const flipped = copyMesh(mesh); // one triangle turned round
  [flipped.indices[0], flipped.indices[1]] = [flipped.indices[1], flipped.indices[0]];
  assert.equal(checkEdgePairing(flipped).pass, false);

  const missing = { positions: mesh.positions, indices: mesh.indices.slice(3) }; // a hole
  assert.equal(checkEdgePairing(missing).pass, false);

  const repeated = copyMesh(mesh);
  repeated.indices[2] = repeated.indices[0];
  assert.equal(checkDistinctPoints(repeated).pass, false);
  assert.equal(checkEdgePairing(repeated).pass, false);

  const inverted = copyMesh(mesh); // every triangle turned round: faces inward
  for (let t = 0; t < inverted.indices.length; t += 3) {
    [inverted.indices[t + 1], inverted.indices[t + 2]] = [inverted.indices[t + 2], inverted.indices[t + 1]];
  }
  assert.equal(checkEdgePairing(inverted).pass, true);
  assert.equal(checkVolume(inverted).pass, false);

  const collapsed = copyMesh(mesh); // one point moved onto another: zero-area triangles
  const [a, b] = [collapsed.indices[0], collapsed.indices[1]];
  collapsed.positions.set(collapsed.positions.subarray(3 * a, 3 * a + 3), 3 * b);
  assert.equal(checkArea(collapsed).pass, false);
});

test('F-02 number format', () => {
  const cases: [number, string][] = [
    [0, '0'], [-0, '0'], [0.00004, '0'], [-0.00004, '0'], [0.00005, '0.0001'],
    [-0.00006, '-0.0001'], [1, '1'], [-1, '-1'], [10.5, '10.5'], [-51.32, '-51.32'],
    [156.13715488, '156.1372'], [0.1, '0.1'], [99.99996, '100'], [-12.3456, '-12.3456'],
    [1234567.0001, '1234567.0001'], [0.0102, '0.0102'], [-0.25, '-0.25'],
  ];
  for (const [x, text] of cases) assert.equal(formatCoord(x), text, `${x}`);
});

test('CRC-32 check value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('F-01: STL header, count, size and pieces', async () => {
  const { mesh } = buildTube({ nU: 30, nV: 5 });
  const triangles = mesh.indices.length / 3;
  const whole = new MemorySink();
  const bytes = await writeStl(mesh, whole);
  const data = whole.bytes();
  assert.equal(bytes, stlSize(triangles));
  assert.equal(data.length, stlSize(triangles));
  assert.notEqual(new TextDecoder().decode(data.subarray(0, 5)).toLowerCase(), 'solid');
  assert.equal(new DataView(data.buffer).getUint32(80, true), triangles);
  // small pieces: each within the limit, same bytes overall
  const limit = 84 + 50 * 7;
  const pieces = [...stlPieces(mesh, limit)];
  assert.ok(pieces.every((p) => p.length <= limit));
  const joined = new Uint8Array(pieces.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of pieces) {
    joined.set(p, o);
    o += p.length;
  }
  assert.deepEqual(joined, data);
  // the normal of the first triangle has unit length
  const v = new DataView(data.buffer, 84);
  const n = [v.getFloat32(0, true), v.getFloat32(4, true), v.getFloat32(8, true)];
  assert.ok(Math.abs(Math.hypot(n[0], n[1], n[2]) - 1) < 1e-6);
});

test('PieceSink keeps every piece within its limit', async () => {
  const inner = new MemorySink();
  const sizes: number[] = [];
  const spy: ByteSink = { write: async (c) => { sizes.push(c.length); await inner.write(c); }, close: () => inner.close() };
  const sink = new PieceSink(spy, 1000);
  for (const n of [10, 600, 500, 999, 1000, 2500, 1, 1]) await sink.write(new Uint8Array(n).fill(n % 251));
  await sink.close();
  const total = 10 + 600 + 500 + 999 + 1000 + 2500 + 2;
  assert.ok(sizes.every((s) => s <= 1000), `pieces ${sizes}`);
  assert.ok(sizes.slice(0, -1).every((s) => s === 1000), `pieces ${sizes}`);
  assert.equal(inner.bytes().length, total);
  assert.equal(sink.bytes, total);
});

test('F-02, F-03: 3MF is byte-identical across runs and to the file written', async () => {
  await mkdir(OUT, { recursive: true });
  const { mesh } = buildTube({ nU: 64, nV: 20 });
  const runs: Uint8Array[] = [];
  for (let n = 0; n < 2; n++) {
    const sink = new MemorySink();
    await write3mf([mesh], sink);
    runs.push(sink.bytes());
  }
  assert.deepEqual(runs[0], runs[1]);

  const file = `${OUT}/tube-64x20-runs.3mf`;
  await write3mf([mesh], fileSink(open(file, 'w')));
  assert.deepEqual(new Uint8Array(await readFile(file)), runs[0]);
});

test('F-02, F-03: 3MF reads back independently', { skip: SKIP_WITHOUT_PYTHON }, async () => {
  await mkdir(OUT, { recursive: true });
  const { mesh } = buildTube({ nU: 64, nV: 20 });
  const file = `${OUT}/tube-64x20.3mf`;
  await write3mf([mesh], fileSink(open(file, 'w')));
  const result = readback(file, '--triangles', String(mesh.indices.length / 3), '--points', String(mesh.positions.length / 3), '--bodies', '1');
  assert.equal(result.triangles, 64 * 2 * 23);
});

test('3MF with several bodies has one object and one item per body', { skip: SKIP_WITHOUT_PYTHON }, async () => {
  await mkdir(OUT, { recursive: true });
  const a = buildTube({ nU: 10, nV: 2 }).mesh;
  const b = buildTube({ nU: 12, nV: 3, radius: 30, seed: 7 }).mesh;
  const file = `${OUT}/two-bodies.3mf`;
  await write3mf([a, b], fileSink(open(file, 'w')));
  const result = readback(file, '--bodies', '2', '--triangles', String((a.indices.length + b.indices.length) / 3));
  const bodies = result.bodies as { id: string; vertices: number; triangles: number }[];
  assert.deepEqual(bodies.map((x) => x.id), ['1', '2']);
  assert.deepEqual(bodies.map((x) => x.vertices), [a.positions.length / 3, b.positions.length / 3]);
});

test('STL reads back independently', { skip: SKIP_WITHOUT_PYTHON }, async () => {
  await mkdir(OUT, { recursive: true });
  const { mesh } = buildTube({ nU: 50, nV: 9 });
  const file = `${OUT}/tube-50x9.stl`;
  await writeStl(mesh, fileSink(open(file, 'w')));
  readback(file, '--triangles', String(mesh.indices.length / 3));
});
