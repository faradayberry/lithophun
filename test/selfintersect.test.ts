// M-41's crossing check on nearly coplanar triangles. The kernel hands back
// 32-bit coordinates, so the points of a flat area can lie up to about
// 3e-5 mm off their plane. Such pairs are tested in their plane; testing them
// by their planes' common line gave crossings that were not there (found by
// the random-settings runs, WR-60). Real overlaps and crossings must still fail.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { checkSelfIntersection, trianglesConflict } from '../src/selfintersect.js';
import { randomJob } from '../src/random-jobs.js';
import { squareUnion } from './join-compare.js';

type P = [number, number, number];

/** Two triangles as a mesh: points 0–2 and 3–5, unless `shared` maps a point of the second onto one of the first. */
function pair(a: [P, P, P], b: [P, P, P], shared: Record<number, number> = {}): { positions: Float64Array; indices: Uint32Array } {
  const positions = Float64Array.from([...a, ...b].flat());
  const second = [3, 4, 5].map((k, j) => shared[j] ?? k);
  return { positions, indices: Uint32Array.from([0, 1, 2, ...second]) };
}

const conflict = (m: { positions: Float64Array; indices: Uint32Array }) => trianglesConflict(m.positions, m.indices, 0, 1);

test('M-41: the nightlight pair that was reported crossing, 1.73 mm apart on one flat slope, does not conflict', async () => {
  // The job was found with the earlier seeds (BJ-10), and its triangles are numbered as in the union of the whole panel
  // as it was then: squareUnion.
  const job = randomJob('nightlight', 1253813684, 44, 1.0, 'd05');
  const mesh = await squareUnion(job.photo, job.settings);
  const corner = mesh.positions.subarray(3 * mesh.indices[3 * 3501], 3 * mesh.indices[3 * 3501] + 3);
  assert.ok(Math.hypot(corner[0] - 93.0307, corner[1] - 0.0143, corner[2] - 39.2081) < 1e-3, 'the triangles are still the ones that were reported');
  for (const [t, u] of [[3501, 3527], [3501, 3528], [3501, 3529]]) assert.equal(trianglesConflict(mesh.positions, mesh.indices, t, u), false, `${t}/${u}`);
  assert.equal(checkSelfIntersection(mesh).pass, true);
});

test('M-41: nearly coplanar triangles apart in their plane pass; overlapping in it, they fail', () => {
  const a: [P, P, P] = [[0, 0, 0], [10, 0, 0], [0, 10, 0]];
  // Points off the plane by 2e-9 mm: more than the 1e-9 mm that counts as on it, far less than 32-bit rounding at 100 mm.
  const apart = pair(a, [[10.5, 0.5, 2e-9], [20, 0.5, 0], [10.5, 10, -2e-9]]);
  assert.equal(conflict(apart), false);
  const overlapping = pair(a, [[5, 1, 2e-9], [15, 1, 0], [5, 11, -2e-9]]);
  assert.equal(conflict(overlapping), true);
  // Off by 5e-5 mm, still within 32-bit rounding, still tested in the plane.
  assert.equal(conflict(pair(a, [[5, 1, 5e-5], [15, 1, -5e-5], [5, 11, 5e-5]])), true);
  assert.equal(conflict(pair(a, [[10.5, 0.5, 5e-5], [20, 0.5, -5e-5], [10.5, 10, 5e-5]])), false);
});

test('M-41: a shallow crossing through the face still fails, and a shared vertex alone still passes', () => {
  const a: [P, P, P] = [[0, 0, 0], [10, 0, 0], [0, 10, 0]];
  // Tilted by 0.002 mm across 6 mm: not coplanar, and it passes through the face.
  assert.equal(conflict(pair(a, [[2, 2, -0.001], [8, 2, 0.001], [2, 8, 0.001]])), true);
  // The same tilt beside the face, not reaching it.
  assert.equal(conflict(pair(a, [[12, 2, -0.001], [18, 2, 0.001], [12, 8, 0.001]])), false);
  // Nearly coplanar, sharing one vertex, wedges apart: only the shared point is common.
  assert.equal(conflict(pair(a, [[0, 0, 0], [-10, 0, 3e-9], [0, -10, -3e-9]], { 0: 0 })), false);
  // Nearly coplanar, sharing one vertex, wedges overlapping: they overlap near it.
  assert.equal(conflict(pair(a, [[0, 0, 0], [8, 1, 3e-9], [1, 8, -3e-9]], { 0: 0 })), true);
});
