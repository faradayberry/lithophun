// The band join, BJ-01 to BJ-07. The parts
// kernel unites the joined parts with lower part A only: a short piece of the
// bottom band, z_s tall. Upper part B, the rest of the wall, is written
// directly and joined to the kernel's result A′ along the cut at z = z_s.

import type { Mesh } from './mesh.js';

/** BJ-04: points within this distance, in mm, match; A′'s top face lies within it of the cut. */
export const JOIN_DISTANCE = 1e-3;

/** BJ-01: the cut's height, z_s = h_j + 0.5 mm, with h_j the height of the tallest joined part. */
export function cutHeight(tallestPart: number): number {
  return tallestPart + 0.5;
}

/**
 * BJ-05: the join's match failed. A defect, not a limit: the export is
 * refused, naming the join, and in the random-settings tests it fails the
 * run, as an invalid mesh does.
 */
export class JoinFailed extends Error {
  constructor(detail: string) {
    super(`BJ-05: the band join failed: ${detail}`);
    this.name = 'JoinFailed';
  }
}

export interface JoinedBody {
  mesh: Mesh;
  /** A′'s top face: its triangles dropped by BJ-04. */
  topFace: number;
  /** The points B shares with A′: its open points, each matched to one of A′'s. */
  shared: number;
}

/** Directed edges as keys u · n + v, which stay exact below 2^53. */
function edgeKey(u: number, v: number, n: number): number {
  return u * n + v;
}

/**
 * BJ-04 and BJ-06: drops A′'s top face, matches B's open points to A′'s, and
 * writes the joined body: A′'s points in the kernel's order, then B's in its
 * own order without its points on the cut; A′'s triangles without the top
 * face, then B's, using A′'s points where B's open points were.
 *
 * B is built closed everywhere but along the cut (BJ-03), so only its
 * triangles with two or more points on the cut can hold an open edge: those
 * are the ones searched. The validator, which runs on the joined body before
 * any byte is written (BJ-07), checks every edge.
 */
export function bandJoin(lower: Mesh, upper: Mesh, zs: number): JoinedBody {
  const pA = lower.positions, iA = lower.indices;
  const nA = pA.length / 3;
  const onCut = (p: Float64Array, k: number) => Math.abs(p[3 * k + 2] - zs) <= JOIN_DISTANCE;

  // A′'s top face: every triangle whose three points all lie on the cut.
  const tA = iA.length / 3;
  const keep = new Uint8Array(tA);
  let kept = 0;
  for (let t = 0; t < tA; t++) {
    if (onCut(pA, iA[3 * t]) && onCut(pA, iA[3 * t + 1]) && onCut(pA, iA[3 * t + 2])) continue;
    keep[t] = 1;
    kept++;
  }
  const topFace = tA - kept;
  if (topFace === 0) throw new JoinFailed(`the kernel's result has no top face at z = ${zs} mm`);

  // A′'s open edges: directed edges of the kept triangles whose reverse no kept triangle has.
  const edgesA = new Set<number>();
  const used = new Uint8Array(nA);
  for (let t = 0; t < tA; t++) {
    if (!keep[t]) continue;
    for (let e = 0; e < 3; e++) {
      const u = iA[3 * t + e], v = iA[3 * t + ((e + 1) % 3)];
      edgesA.add(edgeKey(u, v, nA));
      used[u] = 1;
    }
  }
  for (let k = 0; k < nA; k++) if (!used[k]) throw new JoinFailed(`point ${k} of the kernel's result belongs to no triangle once the top face is dropped`);
  const openA = new Set<number>(); // keys of open edges
  const openPointsA = new Set<number>();
  for (let t = 0; t < tA; t++) {
    if (!keep[t]) continue;
    for (let e = 0; e < 3; e++) {
      const u = iA[3 * t + e], v = iA[3 * t + ((e + 1) % 3)];
      if (edgesA.has(edgeKey(v, u, nA))) continue;
      openA.add(edgeKey(u, v, nA));
      openPointsA.add(u);
      openPointsA.add(v);
    }
  }

  // B's open edges, among its triangles with two or more points on the cut.
  const pB = upper.positions, iB = upper.indices;
  const nB = pB.length / 3;
  const tB = iB.length / 3;
  const cutB = new Uint8Array(nB);
  for (let k = 0; k < nB; k++) cutB[k] = onCut(pB, k) ? 1 : 0;
  const edgesB = new Set<number>();
  const nearCut: number[] = [];
  for (let t = 0; t < tB; t++) {
    const a = iB[3 * t], b = iB[3 * t + 1], c = iB[3 * t + 2];
    if (cutB[a] + cutB[b] + cutB[c] < 2) continue;
    nearCut.push(t);
    edgesB.add(edgeKey(a, b, nB));
    edgesB.add(edgeKey(b, c, nB));
    edgesB.add(edgeKey(c, a, nB));
  }
  const openB: [number, number][] = [];
  const openPointsB: number[] = [];
  const isOpenPointB = new Uint8Array(nB);
  for (const t of nearCut) {
    for (let e = 0; e < 3; e++) {
      const u = iB[3 * t + e], v = iB[3 * t + ((e + 1) % 3)];
      if (!cutB[u] || !cutB[v] || edgesB.has(edgeKey(v, u, nB))) continue;
      openB.push([u, v]);
      for (const w of [u, v]) {
        if (isOpenPointB[w]) continue;
        isOpenPointB[w] = 1;
        openPointsB.push(w);
      }
    }
  }
  if (openPointsB.length === 0) throw new JoinFailed('the upper part has no open edge along the cut');

  // The match: a grid of cells JOIN_DISTANCE wide over A′'s open points.
  const h = JOIN_DISTANCE;
  const cells = new Map<string, number[]>();
  const cellKey = (x: number, y: number, z: number) => `${Math.floor(x / h)},${Math.floor(y / h)},${Math.floor(z / h)}`;
  for (const k of openPointsA) {
    const key = cellKey(pA[3 * k], pA[3 * k + 1], pA[3 * k + 2]);
    const list = cells.get(key);
    if (list) list.push(k);
    else cells.set(key, [k]);
  }
  const match = new Int32Array(nB).fill(-1);
  const taken = new Int32Array(nA).fill(-1);
  const h2 = h * h;
  for (const k of openPointsB) {
    const x = pB[3 * k], y = pB[3 * k + 1], z = pB[3 * k + 2];
    const cx = Math.floor(x / h), cy = Math.floor(y / h), cz = Math.floor(z / h);
    let found = -1;
    let count = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          for (const a of cells.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
            const ex = pA[3 * a] - x, ey = pA[3 * a + 1] - y, ez = pA[3 * a + 2] - z;
            if (ex * ex + ey * ey + ez * ez > h2) continue;
            found = a;
            count++;
          }
        }
      }
    }
    const at = `(${x.toFixed(4)}, ${y.toFixed(4)}, ${z.toFixed(4)})`;
    if (count !== 1) throw new JoinFailed(`the upper part's open point at ${at} has ${count} open points of the kernel's result within ${h} mm, not one`);
    if (taken[found] >= 0) throw new JoinFailed(`two open points of the upper part match the same point of the kernel's result, at ${at}`);
    taken[found] = k;
    match[k] = found;
  }
  if (openPointsB.length !== openPointsA.size) {
    throw new JoinFailed(`${openPointsA.size - openPointsB.length} open point(s) of the kernel's result match no point of the upper part`);
  }
  for (const [u, v] of openB) {
    const a = match[u], b = match[v];
    if (!openA.has(edgeKey(a, b, nA)) && !openA.has(edgeKey(b, a, nA))) {
      throw new JoinFailed(`the upper part's open edge from (${pB[3 * u].toFixed(4)}, ${pB[3 * u + 1].toFixed(4)}) to (${pB[3 * v].toFixed(4)}, ${pB[3 * v + 1].toFixed(4)}) has no open edge of the kernel's result between its matches`);
    }
  }

  // BJ-06: A′'s points, then B's without its open points; A′'s kept triangles, then B's.
  const index = new Int32Array(nB);
  let next = nA;
  for (let k = 0; k < nB; k++) index[k] = isOpenPointB[k] ? match[k] : next++;
  const positions = new Float64Array(3 * next);
  positions.set(pA);
  for (let k = 0; k < nB; k++) if (!isOpenPointB[k]) positions.set(pB.subarray(3 * k, 3 * k + 3), 3 * index[k]);
  const indices = new Uint32Array(3 * (kept + tB));
  let w = 0;
  for (let t = 0; t < tA; t++) {
    if (!keep[t]) continue;
    indices[w++] = iA[3 * t];
    indices[w++] = iA[3 * t + 1];
    indices[w++] = iA[3 * t + 2];
  }
  for (let i = 0; i < iB.length; i++) indices[w++] = index[iB[i]];
  return { mesh: { positions, indices }, topFace, shared: openPointsB.length };
}
