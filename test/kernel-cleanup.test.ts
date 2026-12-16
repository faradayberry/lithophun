// Kernel output clean-up: KC-01's merge
// and drop, KT-02 (the cleaned mesh against the kernel's result) and KT-03
// (no change where nothing is merged). KT-01 is the fixed tests in
// test/random.test.ts; KT-04 is the full random-settings run.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cleanKernelResult, MERGE_DISTANCE, observeKernel, type CleanedResult } from '../src/kernel.js';
import { buildNightlight } from '../src/nightlight.js';
import { buildCylinder } from '../src/cylinder.js';
import { failsRun, jobTimeLimitMs, randomJob } from '../src/random-jobs.js';
import type { Mesh } from '../src/mesh.js';
import type { Rgba8 } from '../src/png.js';
import { squareUnion } from './join-compare.js';

const mesh = (points: number[][], triangles: number[][]): Mesh => ({ positions: Float64Array.from(points.flat()), indices: Uint32Array.from(triangles.flat()) });

/** Six times the signed volume of a closed mesh. */
function volume6(m: Mesh): number {
  const p = m.positions, idx = m.indices;
  let v = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = 3 * idx[t], b = 3 * idx[t + 1], c = 3 * idx[t + 2];
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v;
}

test('KC-01: points closer than 10⁻⁶ mm merge into the first in the kernel\'s order; collapsed triangles are dropped; the order is kept', () => {
  const d = MERGE_DISTANCE;
  assert.equal(d, 1e-6);
  const points = [
    [0, 0, 0], // 0
    [10, 0, 0], // 1
    [0, 10, 0], // 2
    [0, 0, 10], // 3
    [10 + 0.5 * d, 0, 0], // 4: merges into 1
    [0, 10, 0.99 * d], // 5: merges into 2
    [0, 0, 10 + 2 * d], // 6: too far from 3, stays
  ];
  const before = mesh(points, [
    [0, 1, 2],
    [1, 4, 3], // collapses: 4 is 1
    [0, 4, 5], // becomes 0, 1, 2
    [2, 5, 6], // collapses: 5 is 2
    [3, 6, 0],
  ]);
  const { mesh: after, merged, dropped } = cleanKernelResult(before);
  assert.equal(merged, 2);
  assert.equal(dropped, 2);
  // Points 4 and 5 are gone; the rest keep their order.
  assert.deepEqual(Array.from(after.positions), [0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 10 + 2 * d]);
  // Triangles keep their order, with the merged points renamed.
  assert.deepEqual(Array.from(after.indices), [0, 1, 2, 0, 1, 2, 3, 4, 0]);
});

test('KC-01: a point merges into the one that comes first, even when it comes before the one it is nearest', () => {
  const d = MERGE_DISTANCE;
  const { mesh: after, merged } = cleanKernelResult(mesh([[5, 5, 5], [5 + 0.6 * d, 5, 5], [5 + 1.2 * d, 5, 5], [0, 0, 0]], [[0, 1, 3], [1, 2, 3], [0, 2, 3]]));
  // 1 is within reach of 0, and 2 of 1 (not of 0): 2 joins 1's group, whose first point is 0.
  assert.equal(merged, 2);
  assert.deepEqual(Array.from(after.positions), [5, 5, 5, 0, 0, 0]);
  assert.deepEqual(Array.from(after.indices), []);
});

test('KC-05: a cap is dropped and its neighbour across the longest edge split at the cap\'s point; the solid stays closed, and no count or point changes', () => {
  // A tetrahedron whose front face is split at P, the middle of edge AB, and whose bottom face is not:
  // the kernel's kind of result, with a cap (A, B, P) filling the gap along AB.
  const points = [
    [0, 0, 0], // A
    [10, 0, 0], // B
    [0, 10, 0], // C
    [0, 0, 10], // D
    [5, 0, 0], // P, on AB
  ];
  const before = mesh(points, [
    [0, 2, 1], // bottom: holds the edge B→A
    [0, 1, 4], // the cap: area 0
    [0, 4, 3], // front, A to P
    [4, 1, 3], // front, P to B
    [0, 3, 2], // left
    [1, 2, 3], // slanted
  ]);
  const { mesh: after, merged, dropped, caps } = cleanKernelResult(before);
  assert.deepEqual([merged, dropped, caps], [0, 0, 1]);
  assert.equal(after.positions, before.positions); // no point moves
  // The bottom (B, A, C), written from the shared edge B→A, becomes (B, P, C) then (P, A, C) in its place; the cap is gone.
  assert.deepEqual(Array.from(after.indices), [1, 4, 2, 4, 0, 2, 0, 4, 3, 4, 1, 3, 0, 3, 2, 1, 2, 3]);
  // Every edge is used twice, in opposite directions, and the volume is the tetrahedron's.
  const edges = new Map<string, number>();
  for (let t = 0; t < after.indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const key = `${after.indices[t + k]}>${after.indices[t + ((k + 1) % 3)]}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  for (const [key, count] of edges) {
    const [u, v] = key.split('>');
    assert.equal(count, 1, key);
    assert.equal(edges.get(`${v}>${u}`), 1, `${key} has no partner`);
  }
  assert.equal(volume6(after), 1000);
  assert.equal(volume6(before), 1000);
});

test('KC-01, KT-03: a result with nothing to merge or drop comes back as the same arrays', () => {
  const tetra = mesh([[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 10]], [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]]);
  const cleaned = cleanKernelResult(tetra);
  assert.equal(cleaned.mesh, tetra);
  assert.equal(cleaned.merged, 0);
  assert.equal(cleaned.dropped, 0);
  assert.equal(cleaned.caps, 0);
  // Points exactly 10⁻⁶ mm apart are not "closer than" it, so they stay.
  const apart = mesh([[0, 0, 0], [MERGE_DISTANCE, 0, 0], [0, 1, 0]], [[0, 1, 2]]);
  assert.equal(cleanKernelResult(apart).mesh, apart);
});

const copy = (m: Mesh): Mesh => ({ positions: m.positions.slice(), indices: m.indices.slice() });

/**
 * Runs a build and gives each union's result before and after KC-01, copied
 * as the kernel hands them over (the shapes then move their mesh in place),
 * and whether the cleaned mesh is the kernel's own arrays.
 */
async function observed(build: () => Promise<unknown>): Promise<{ raw: Mesh; cleaned: CleanedResult; same: boolean }[]> {
  const seen: { raw: Mesh; cleaned: CleanedResult; same: boolean }[] = [];
  observeKernel((raw, cleaned) => seen.push({ raw: copy(raw), cleaned: { ...cleaned, mesh: copy(cleaned.mesh) }, same: cleaned.mesh === raw }));
  try {
    await build();
  } finally {
    observeKernel(null);
  }
  return seen;
}

test('KT-02: in each job that left zero-area triangles, every cleaned point is a point of the kernel\'s result, the volume is kept to one part in a million, and KC-05 changes no count', async () => {
  // The jobs were found with the earlier seeds (BJ-10), in the union of the whole panel as it was then: squareUnion.
  for (const index of [27, 69, 70, 152, 193]) {
    const job = randomJob('nightlight', 777, index, 1.0, 'd05');
    const unions = await observed(() => squareUnion(job.photo, job.settings));
    assert.equal(unions.length, 1, `job ${index}`);
    const { raw, cleaned } = unions[0];
    assert.ok(cleaned.merged > 0 && cleaned.dropped > 0, `job ${index}: something to clean`);
    // KC-01 removes the dropped triangles; KC-05's splits change the count by nothing.
    assert.equal(cleaned.mesh.indices.length / 3, raw.indices.length / 3 - cleaned.dropped, `job ${index}`);
    if (index === 193) assert.equal(cleaned.caps, 1);
    const rawPoints = new Set<string>();
    for (let i = 0; i < raw.positions.length; i += 3) rawPoints.add(`${raw.positions[i]},${raw.positions[i + 1]},${raw.positions[i + 2]}`);
    const c = cleaned.mesh.positions;
    for (let i = 0; i < c.length; i += 3) assert.ok(rawPoints.has(`${c[i]},${c[i + 1]},${c[i + 2]}`), `job ${index}: point ${i / 3} is not one of the kernel's`);
    const before = volume6(raw), after = volume6(cleaned.mesh);
    assert.ok(Math.abs(after - before) < 1e-6 * Math.abs(before), `job ${index}: volume ${before / 6} before, ${after / 6} after`);
  }
});

test('KC-04: WR-60\'s limit is 60 s plus 10 s for each million triangles in the job\'s result', () => {
  assert.equal(jobTimeLimitMs(0), 60_000);
  assert.equal(jobTimeLimitMs(1_000_000), 70_000);
  assert.equal(jobTimeLimitMs(7_106_112), 131_061.12);
  // The 64.2 s job of 7.1 million triangles is inside it; a refusal, which has no result, still has 60 s.
  assert.equal(failsRun({ kind: 'mesh', triangles: 7_106_112, ms: 64_200 }), false);
  assert.equal(failsRun({ kind: 'mesh', triangles: 7_106_112, ms: 131_100 }), true);
  assert.equal(failsRun({ kind: 'refused', rule: 'C-37', message: 'C-37: …', ms: 61_000 }), true);
  assert.equal(failsRun({ kind: 'refused', rule: 'C-37', message: 'C-37: …', ms: 59_000 }), false);
});

function photo(width: number, height: number): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = Math.round(128 + 100 * Math.sin(x / 6) * Math.cos(y / 9));
    data.set([v, v, v, 255], 4 * (y * width + x));
  }
  return { width, height, data };
}

test('KT-03: at the defaults the kernel\'s results have nothing to merge, so the cleaned mesh is the same arrays and the files do not change', async () => {
  for (const [shape, build] of [
    ['cylinder', () => buildCylinder(photo(160, 120), {})],
    ['nightlight', () => buildNightlight(photo(120, 160), {})],
  ] as const) {
    const unions = await observed(build);
    assert.equal(unions.length, 1, shape);
    const { cleaned, same } = unions[0];
    assert.equal(cleaned.merged, 0, shape);
    assert.equal(cleaned.dropped, 0, shape);
    assert.equal(cleaned.caps, 0, shape);
    assert.equal(same, true, `${shape}: the same arrays go on to the export`);
  }
});
