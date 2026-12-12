// M-41 (and K-05): no two triangles cross or overlap, except along the edges
// and points they share. A geometric test, not an index test.
//
// Candidate pairs come from a bounding-volume tree over the triangles' boxes.
// Each pair is then tested by the triangles' planes:
//  - not coplanar: each triangle meets the other's plane in an interval of
//    the planes' common line; the triangles meet where the intervals overlap.
//    That overlap may only be the shared point (one shared vertex) and is
//    always the shared edge (two shared vertices).
//  - coplanar: a 2D test in the plane: edge crossings and containment, the
//    wedges at a shared vertex, and the sides of a shared edge.
// Any contact other than at shared points and edges is a failure, touching
// included. Distances under 1e-9 mm count as zero. Two triangles whose points
// all lie within 1e-4 mm of each other's planes are tested as coplanar, in
// their plane.

import type { Mesh } from './mesh.js';

const EPS = 1e-9; // mm: a point this close to a plane lies on it
/**
 * mm: two triangles whose points all lie this close to each other's planes
 * are tested in their plane. The kernel hands back 32-bit coordinates, which
 * can move a point of a flat area off its plane by up to about 3e-5 mm at
 * 500 mm. Tested by their planes' common line, which is then ill-defined,
 * such nearly flat pairs gave crossings that were not there.
 */
const COPLANAR = 1e-4;
const BOX_PAD = 1e-7; // mm: boxes are grown so that touching triangles are tested
const LEAF = 4;

export interface SelfIntersectionResult {
  pass: boolean;
  detail: string;
  pairs: number;
  examples: [number, number][];
  candidates: number;
}

export function checkSelfIntersection(mesh: Mesh): SelfIntersectionResult {
  const p = mesh.positions;
  const idx = mesh.indices;
  const nT = idx.length / 3;
  const box = new Float64Array(6 * nT);
  const centre = new Float64Array(3 * nT);
  for (let t = 0; t < nT; t++) {
    const a = 3 * idx[3 * t], b = 3 * idx[3 * t + 1], c = 3 * idx[3 * t + 2];
    for (let k = 0; k < 3; k++) {
      const lo = Math.min(p[a + k], p[b + k], p[c + k]) - BOX_PAD;
      const hi = Math.max(p[a + k], p[b + k], p[c + k]) + BOX_PAD;
      box[6 * t + k] = lo;
      box[6 * t + 3 + k] = hi;
      centre[3 * t + k] = (lo + hi) / 2;
    }
  }
  const tree = buildTree(box, centre, nT);

  let pairs = 0;
  let candidates = 0;
  const examples: [number, number][] = [];
  const stack = new Int32Array(128);
  for (let t = 0; t < nT; t++) {
    const x0 = box[6 * t], y0 = box[6 * t + 1], z0 = box[6 * t + 2];
    const x1 = box[6 * t + 3], y1 = box[6 * t + 4], z1 = box[6 * t + 5];
    let top = 0;
    stack[top++] = 0;
    while (top > 0) {
      const node = stack[--top];
      const nb = 6 * node;
      const bb = tree.bounds;
      if (bb[nb] > x1 || bb[nb + 3] < x0 || bb[nb + 1] > y1 || bb[nb + 4] < y0 || bb[nb + 2] > z1 || bb[nb + 5] < z0) continue;
      const count = tree.count[node];
      if (count === 0) {
        stack[top++] = tree.left[node];
        stack[top++] = tree.left[node] + 1;
        continue;
      }
      const start = tree.left[node];
      for (let q = start; q < start + count; q++) {
        const u = tree.order[q];
        if (u <= t) continue;
        const ub = 6 * u;
        if (box[ub] > x1 || box[ub + 3] < x0 || box[ub + 1] > y1 || box[ub + 4] < y0 || box[ub + 2] > z1 || box[ub + 5] < z0) continue;
        candidates++;
        if (!quickClear(p, idx, t, u) && trianglesConflict(p, idx, t, u)) {
          pairs++;
          if (examples.length < 5) examples.push([t, u]);
        }
      }
    }
  }
  return {
    pass: pairs === 0,
    pairs,
    examples,
    candidates,
    detail: pairs === 0 ? `${candidates.toLocaleString('en-US')} nearby pairs tested, none cross` : `${pairs} crossing pairs, first ${examples.map(([a, b]) => `${a}/${b}`).join(', ')}`,
  };
}

interface Tree {
  bounds: Float64Array;
  /** For an inner node, the index of its first child (the second follows); for a leaf, the start in `order`. */
  left: Int32Array;
  /** 0 for an inner node; the number of triangles for a leaf. */
  count: Int32Array;
  order: Uint32Array;
}

function buildTree(box: Float64Array, centre: Float64Array, n: number): Tree {
  const maxNodes = 2 * Math.ceil(n / LEAF) * 2 + 1;
  const bounds = new Float64Array(6 * maxNodes);
  const left = new Int32Array(maxNodes);
  const count = new Int32Array(maxNodes);
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  let nodes = 1;
  const work: number[] = [0, 0, n]; // node, start, end
  while (work.length > 0) {
    const end = work.pop()!, start = work.pop()!, node = work.pop()!;
    let bx0 = Infinity, by0 = Infinity, bz0 = Infinity, bx1 = -Infinity, by1 = -Infinity, bz1 = -Infinity;
    let cx0 = Infinity, cy0 = Infinity, cz0 = Infinity, cx1 = -Infinity, cy1 = -Infinity, cz1 = -Infinity;
    for (let q = start; q < end; q++) {
      const t = order[q];
      bx0 = Math.min(bx0, box[6 * t]); by0 = Math.min(by0, box[6 * t + 1]); bz0 = Math.min(bz0, box[6 * t + 2]);
      bx1 = Math.max(bx1, box[6 * t + 3]); by1 = Math.max(by1, box[6 * t + 4]); bz1 = Math.max(bz1, box[6 * t + 5]);
      const x = centre[3 * t], y = centre[3 * t + 1], z = centre[3 * t + 2];
      cx0 = Math.min(cx0, x); cy0 = Math.min(cy0, y); cz0 = Math.min(cz0, z);
      cx1 = Math.max(cx1, x); cy1 = Math.max(cy1, y); cz1 = Math.max(cz1, z);
    }
    const nb = 6 * node;
    bounds[nb] = bx0; bounds[nb + 1] = by0; bounds[nb + 2] = bz0;
    bounds[nb + 3] = bx1; bounds[nb + 4] = by1; bounds[nb + 5] = bz1;
    const size = end - start;
    const ex = cx1 - cx0, ey = cy1 - cy0, ez = cz1 - cz0;
    if (size <= LEAF || Math.max(ex, ey, ez) === 0) {
      left[node] = start;
      count[node] = size;
      continue;
    }
    const axis = ex >= ey && ex >= ez ? 0 : ey >= ez ? 1 : 2;
    const mid = (start + end) >> 1;
    select(order, centre, axis, start, end - 1, mid);
    const child = nodes;
    nodes += 2;
    left[node] = child;
    count[node] = 0;
    work.push(child, start, mid, child + 1, mid, end);
  }
  return { bounds, left, count, order };
}

/** Partially sorts order[lo..hi] by centre on `axis` so that order[k] is in its sorted place. */
function select(order: Uint32Array, centre: Float64Array, axis: number, lo: number, hi: number, k: number): void {
  while (hi > lo) {
    const pivot = centre[3 * order[(lo + hi) >> 1] + axis];
    let i = lo, j = hi;
    while (i <= j) {
      while (centre[3 * order[i] + axis] < pivot) i++;
      while (centre[3 * order[j] + axis] > pivot) j--;
      if (i <= j) {
        const tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
        i++;
        j--;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else return;
  }
}

/**
 * Fast, allocation-free proof that two triangles cannot conflict: one of them
 * lies strictly on one side of the other's plane, apart from shared vertices.
 * With no shared vertex that separates them; with one, they can meet only at
 * it; with two, the planes differ and they meet only along the shared edge.
 * Returns false when it cannot decide; the full test then runs.
 */
function quickClear(p: Float64Array, idx: Uint32Array, t: number, u: number): boolean {
  const a0 = idx[3 * t], a1 = idx[3 * t + 1], a2 = idx[3 * t + 2];
  const b0 = idx[3 * u], b1 = idx[3 * u + 1], b2 = idx[3 * u + 2];
  const sb0 = b0 === a0 || b0 === a1 || b0 === a2;
  const sb1 = b1 === a0 || b1 === a1 || b1 === a2;
  const sb2 = b2 === a0 || b2 === a1 || b2 === a2;
  const sa0 = a0 === b0 || a0 === b1 || a0 === b2;
  const sa1 = a1 === b0 || a1 === b1 || a1 === b2;
  const sa2 = a2 === b0 || a2 === b1 || a2 === b2;
  if (sb0 && sb1 && sb2) return false;
  if (sideClear(p, a0, a1, a2, b0, b1, b2, sb0, sb1, sb2) || sideClear(p, b0, b1, b2, a0, a1, a2, sa0, sa1, sa2)) return true;
  // Neither lies off the other's plane: when they are coplanar, a line in the plane may still part them.
  return coplanarClear(p, idx, t, u);
}

/** Margins of the coplanar proof, far above the full test's tolerances (1e-12 relative, 1e-9 mm), so the two always agree. */
const SEPARATION_SINE = 1e-6;
const SEPARATION_MM = 1e-6;
const QA = new Int32Array(3);
const QB = new Int32Array(3);

/** The unit normal of a triangle, or null when it has no area. */
function unitNormal(p: Float64Array, q: Int32Array): [number, number, number] | null {
  const o = 3 * q[0], a = 3 * q[1], b = 3 * q[2];
  const ux = p[a] - p[o], uy = p[a + 1] - p[o + 1], uz = p[a + 2] - p[o + 2];
  const vx = p[b] - p[o], vy = p[b + 1] - p[o + 1], vz = p[b + 2] - p[o + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
  return nl > 0 ? [nx / nl, ny / nl, nz / nl] : null;
}

/** True when every point of `q` not in `other` lies within COPLANAR of the plane through other[0] with unit normal n. */
function within(p: Float64Array, q: Int32Array, other: Int32Array, n: readonly number[]): boolean {
  const o = 3 * other[0];
  for (let k = 0; k < 3; k++) {
    const v = q[k];
    if (v === other[0] || v === other[1] || v === other[2]) continue;
    const d = (p[3 * v] - p[o]) * n[0] + (p[3 * v + 1] - p[o + 1]) * n[1] + (p[3 * v + 2] - p[o + 2]) * n[2];
    if (!(Math.abs(d) <= COPLANAR)) return false;
  }
  return true;
}

/**
 * Fast, allocation-free proof for two triangles that the full test would
 * take as coplanar (every point not shared within COPLANAR of the other's
 * plane). With no shared point: a line in the plane, along one of the six
 * edges, with each triangle strictly on its own side by a clear margin.
 * With one or two: a line through a shared point V along an edge at V of
 * either triangle, with the rest of one triangle strictly on one side and
 * the rest of the other strictly on the other, each by a clear margin,
 * except points lying on the line itself. With one shared point, the two may
 * touch the line only on opposite rays from V, so they meet only at V; with a
 * shared edge, the line runs along it and they meet only along it. That is
 * what the full test would find. Returns false when it cannot decide; the
 * full test then runs.
 */
function coplanarClear(p: Float64Array, idx: Uint32Array, t: number, u: number): boolean {
  for (let k = 0; k < 3; k++) {
    QA[k] = idx[3 * t + k];
    QB[k] = idx[3 * u + k];
  }
  const nA = unitNormal(p, QA), nB = unitNormal(p, QB);
  if (!nA || !nB || !within(p, QB, QA, nA) || !within(p, QA, QB, nB)) return false;
  const [nx, ny, nz] = nA;
  let shared = 0;
  for (let k = 0; k < 3; k++) if (QA[k] === QB[0] || QA[k] === QB[1] || QA[k] === QB[2]) shared++;
  if (shared === 0) return partedByEdge(p, nx, ny, nz);
  for (let i = 0; i < 3; i++) {
    const V = QA[i];
    if (V !== QB[0] && V !== QB[1] && V !== QB[2]) continue; // V must be shared
    for (let s = 0; s < 6; s++) {
      const X = s < 3 ? QA[s] : QB[s - 3];
      if (X === V) continue;
      // With a shared edge, only the line along it: the third points on opposite sides (the full test's fold rule).
      const inA = X === QA[0] || X === QA[1] || X === QA[2];
      const inB = X === QB[0] || X === QB[1] || X === QB[2];
      if (shared === 2 && !(inA && inB)) continue;
      if (splitBy(p, V, X, nx, ny, nz, shared === 2)) return true;
    }
  }
  return false;
}

/** Two coplanar triangles with no shared point, parted by a line along one of their six edges with a clear gap (in the plane of unit normal n). */
function partedByEdge(p: Float64Array, nx: number, ny: number, nz: number): boolean {
  for (let e = 0; e < 6; e++) {
    const T = e < 3 ? QA : QB;
    const i = e % 3;
    const a = 3 * T[i], b = 3 * T[(i + 1) % 3];
    const ex = p[b] - p[a], ey = p[b + 1] - p[a + 1], ez = p[b + 2] - p[a + 2];
    // m = n × e lies in the plane, across the edge.
    const mx = ny * ez - nz * ey, my = nz * ex - nx * ez, mz = nx * ey - ny * ex;
    const ml = Math.sqrt(mx * mx + my * my + mz * mz);
    if (!(ml > 0)) continue;
    let loA = Infinity, hiA = -Infinity, loB = Infinity, hiB = -Infinity;
    for (let k = 0; k < 3; k++) {
      const qa = 3 * QA[k], qb = 3 * QB[k];
      const da = ((p[qa] - p[a]) * mx + (p[qa + 1] - p[a + 1]) * my + (p[qa + 2] - p[a + 2]) * mz) / ml;
      const db = ((p[qb] - p[a]) * mx + (p[qb + 1] - p[a + 1]) * my + (p[qb + 2] - p[a + 2]) * mz) / ml;
      if (da < loA) loA = da;
      if (da > hiA) hiA = da;
      if (db < loB) loB = db;
      if (db > hiB) hiB = db;
    }
    if (hiA < loB - SEPARATION_MM || hiB < loA - SEPARATION_MM) return true;
  }
  return false;
}

/**
 * True when the line V–X, in the plane of unit normal n, has QA's other points
 * on one side and QB's on the other, each strictly by the margins or else on
 * the line. Points on the line count only with one shared point, and then
 * QA's and QB's must lie on opposite rays from V.
 */
function splitBy(p: Float64Array, V: number, X: number, nx: number, ny: number, nz: number, sharedEdge: boolean): boolean {
  const vx = p[3 * V], vy = p[3 * V + 1], vz = p[3 * V + 2];
  const ex = p[3 * X] - vx, ey = p[3 * X + 1] - vy, ez = p[3 * X + 2] - vz;
  const el = Math.sqrt(ex * ex + ey * ey + ez * ez);
  if (!(el > 0)) return false;
  // Each point other than V: +1 or −1 for its side, or ±2 for its ray from V when it lies on the line; 0 when undecided.
  const place = (k: number): number => {
    const dx = p[3 * k] - vx, dy = p[3 * k + 1] - vy, dz = p[3 * k + 2] - vz;
    const dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
    // (e × d) · n / |e|: the signed distance of the point from the line.
    const s = ((ey * dz - ez * dy) * nx + (ez * dx - ex * dz) * ny + (ex * dy - ey * dx) * nz) / el;
    if (Math.abs(s) > SEPARATION_MM && Math.abs(s) > SEPARATION_SINE * dl) return Math.sign(s);
    if (sharedEdge || Math.abs(s) > 1e-12 * Math.max(1, dl)) return 0;
    const along = (ex * dx + ey * dy + ez * dz) / el;
    return along > SEPARATION_MM ? 2 : along < -SEPARATION_MM ? -2 : 0;
  };
  let sideA = 0, sideB = 0, rayA = 0, rayB = 0;
  for (let k = 0; k < 6; k++) {
    const q = k < 3 ? QA[k] : QB[k - 3];
    if (q === V || (sharedEdge && q === X)) continue;
    const m = place(q);
    if (m === 0) return false;
    if (Math.abs(m) === 1) {
      const side = k < 3 ? sideA : sideB;
      if (side !== 0 && side !== m) return false;
      if (k < 3) sideA = m;
      else sideB = m;
    } else {
      const ray = k < 3 ? rayA : rayB;
      if (ray !== 0 && ray !== m) return false;
      if (k < 3) rayA = m;
      else rayB = m;
    }
  }
  return sideA !== 0 && sideB !== 0 && sideA === -sideB && !(rayA !== 0 && rayA === rayB);
}

/** True when every vertex of Q that is not shared lies strictly on one side of P's plane. */
function sideClear(p: Float64Array, p0: number, p1: number, p2: number, q0: number, q1: number, q2: number, s0: boolean, s1: boolean, s2: boolean): boolean {
  const ox = p[3 * p0], oy = p[3 * p0 + 1], oz = p[3 * p0 + 2];
  const ux = p[3 * p1] - ox, uy = p[3 * p1 + 1] - oy, uz = p[3 * p1 + 2] - oz;
  const vx = p[3 * p2] - ox, vy = p[3 * p2 + 1] - oy, vz = p[3 * p2 + 2] - oz;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (len === 0) return false;
  // Each non-shared vertex scores +1 above the plane, −1 below; 0 (on it) means undecided.
  const side = (q: number) => {
    const i = 3 * q;
    const d = (nx * (p[i] - ox) + ny * (p[i + 1] - oy) + nz * (p[i + 2] - oz)) / len;
    return d > EPS ? 1 : d < -EPS ? -1 : 0;
  };
  const k0 = s0 ? 2 : side(q0);
  const k1 = s1 ? 2 : side(q1);
  const k2 = s2 ? 2 : side(q2);
  if (k0 === 0 || k1 === 0 || k2 === 0) return false;
  const anyPos = k0 === 1 || k1 === 1 || k2 === 1;
  const anyNeg = k0 === -1 || k1 === -1 || k2 === -1;
  return !(anyPos && anyNeg);
}

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3) => Math.sqrt(dot(a, a));

function point(p: Float64Array, i: number): V3 {
  return [p[3 * i], p[3 * i + 1], p[3 * i + 2]];
}

/** True when triangles t and u cross, overlap or touch anywhere other than at what they share. */
export function trianglesConflict(p: Float64Array, idx: Uint32Array, t: number, u: number): boolean {
  const ia = [idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]];
  const ib = [idx[3 * u], idx[3 * u + 1], idx[3 * u + 2]];
  const sharedA: number[] = []; // positions in A of shared vertices
  const sharedB: number[] = [];
  for (let i = 0; i < 3; i++) {
    const j = ib.indexOf(ia[i]);
    if (j >= 0) {
      sharedA.push(i);
      sharedB.push(j);
    }
  }
  if (sharedA.length === 3) return true; // the same triangle twice
  const A = ia.map((i) => point(p, i)) as [V3, V3, V3];
  const B = ib.map((i) => point(p, i)) as [V3, V3, V3];

  const nA = cross(sub(A[1], A[0]), sub(A[2], A[0]));
  const nB = cross(sub(B[1], B[0]), sub(B[2], B[0]));
  const lenA = norm(nA), lenB = norm(nB);
  if (lenA === 0 || lenB === 0) return false; // zero-area triangles are M-41's area check
  const uA: V3 = [nA[0] / lenA, nA[1] / lenA, nA[2] / lenA];
  const uB: V3 = [nB[0] / lenB, nB[1] / lenB, nB[2] / lenB];
  // Signed distances to the other triangle's plane; shared vertices lie on it exactly.
  const rawB = B.map((q, j) => (sharedB.includes(j) ? 0 : dot(sub(q, A[0]), uA)));
  const rawA = A.map((q, i) => (sharedA.includes(i) ? 0 : dot(sub(q, B[0]), uB)));
  // Nearly coplanar: the test in the plane, which stays sound when the planes' common line does not.
  const coplanar = rawB.every((d) => Math.abs(d) <= COPLANAR) && rawA.every((d) => Math.abs(d) <= COPLANAR);
  if (coplanar) return coplanarConflict(A, B, uA, sharedA, sharedB);
  const dB = rawB.map(snap);
  const dA = rawA.map(snap);
  if (sameStrictSide(dB) || sameStrictSide(dA)) return false;
  // Not coplanar: each triangle meets the other's plane in an interval of the planes' common line.
  if (sharedA.length === 2) return false; // two planes through a shared edge meet only along it
  let dir = cross(uA, uB);
  const dl = norm(dir);
  if (dl === 0) return false;
  dir = [dir[0] / dl, dir[1] / dl, dir[2] / dl];
  const origin = sharedA.length === 1 ? A[sharedA[0]] : A[0];
  const ia0 = interval(A, dA, dir, origin);
  const ib0 = interval(B, dB, dir, origin);
  if (!ia0 || !ib0) return false;
  const lo = Math.max(ia0[0], ib0[0]);
  const hi = Math.min(ia0[1], ib0[1]);
  if (lo > hi + EPS) return false;
  if (sharedA.length === 0) return true;
  // One shared vertex at parameter 0: only that point may be common.
  return hi - lo > EPS || Math.abs(lo) > EPS;
}

function snap(d: number): number {
  return Math.abs(d) <= EPS ? 0 : d;
}

function sameStrictSide(d: number[]): boolean {
  return (d[0] > 0 && d[1] > 0 && d[2] > 0) || (d[0] < 0 && d[1] < 0 && d[2] < 0);
}

/** The interval, along `dir` from `origin`, where triangle T meets the other plane. */
function interval(T: [V3, V3, V3], d: number[], dir: V3, origin: V3): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  const take = (q: V3) => {
    const s = dot(sub(q, origin), dir);
    if (s < lo) lo = s;
    if (s > hi) hi = s;
  };
  for (let i = 0; i < 3; i++) {
    if (d[i] === 0) take(T[i]);
    const j = (i + 1) % 3;
    if ((d[i] > 0 && d[j] < 0) || (d[i] < 0 && d[j] > 0)) {
      const f = d[i] / (d[i] - d[j]);
      take([T[i][0] + f * (T[j][0] - T[i][0]), T[i][1] + f * (T[j][1] - T[i][1]), T[i][2] + f * (T[j][2] - T[i][2])]);
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

type V2 = [number, number];

function coplanarConflict(A: [V3, V3, V3], B: [V3, V3, V3], n: V3, sharedA: number[], sharedB: number[]): boolean {
  // Drop the axis along which the normal is largest.
  const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
  const keep: [number, number] = ax >= ay && ax >= az ? [1, 2] : ay >= az ? [2, 0] : [0, 1];
  const a = A.map((q) => [q[keep[0]], q[keep[1]]] as V2);
  const b = B.map((q) => [q[keep[0]], q[keep[1]]] as V2);

  if (sharedA.length === 2) {
    // Shared edge: a fold when the two third vertices lie on the same side of it.
    const v = a[sharedA[0]], w = a[sharedA[1]];
    const oa = a[3 - sharedA[0] - sharedA[1]];
    const ob = b[3 - sharedB[0] - sharedB[1]];
    const sa = orient2(v, w, oa), sb = orient2(v, w, ob);
    return (sa > 0 && sb > 0) || (sa < 0 && sb < 0);
  }
  if (sharedA.length === 1) {
    // Shared vertex: the triangles overlap near it when their wedges overlap.
    const v = a[sharedA[0]];
    const [a1, a2] = others(a, sharedA[0]);
    const [b1, b2] = others(b, sharedB[0]);
    if (wedgesOverlap(v, a1, a2, b1, b2)) return true;
    // Away from the shared vertex: the edges opposite it, and edges crossing them.
    const edgesA: [V2, V2][] = [[a1, a2], [v, a1], [v, a2]];
    const edgesB: [V2, V2][] = [[b1, b2], [v, b1], [v, b2]];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        if (i > 0 && j > 0) continue; // two edges from v meet only at v unless the wedges overlap
        if (segmentsMeet(edgesA[i][0], edgesA[i][1], edgesB[j][0], edgesB[j][1])) return true;
      }
    }
    return false;
  }
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      if (segmentsMeet(a[i], a[(i + 1) % 3], b[j], b[(j + 1) % 3])) return true;
    }
  }
  return insideOrOn(a[0], b) || insideOrOn(b[0], a);
}

function others(t: V2[], k: number): [V2, V2] {
  return [t[(k + 1) % 3], t[(k + 2) % 3]];
}

/** Twice the signed area of (p, q, r), set to 0 when within tolerance. */
function orient2(p: V2, q: V2, r: V2): number {
  const ux = q[0] - p[0], uy = q[1] - p[1], vx = r[0] - p[0], vy = r[1] - p[1];
  const area = ux * vy - uy * vx;
  const scale = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  return Math.abs(area) <= 1e-12 * scale + 1e-18 ? 0 : area;
}

function wedgesOverlap(v: V2, a1: V2, a2: V2, b1: V2, b2: V2): boolean {
  // Order each wedge counter-clockwise.
  if (orient2(v, a1, a2) < 0) [a1, a2] = [a2, a1];
  if (orient2(v, b1, b2) < 0) [b1, b2] = [b2, b1];
  const strictlyInside = (x: V2, p1: V2, p2: V2) => orient2(v, p1, x) > 0 && orient2(v, x, p2) > 0;
  const sameRay = (x: V2, y: V2) => orient2(v, x, y) === 0 && (x[0] - v[0]) * (y[0] - v[0]) + (x[1] - v[1]) * (y[1] - v[1]) > 0;
  if (strictlyInside(b1, a1, a2) || strictlyInside(b2, a1, a2) || strictlyInside(a1, b1, b2) || strictlyInside(a2, b1, b2)) return true;
  // Edges from v along the same ray overlap along a segment that is not shared.
  return sameRay(a1, b1) || sameRay(a1, b2) || sameRay(a2, b1) || sameRay(a2, b2);
}

function onSegment(p: V2, q: V2, r: V2): boolean {
  return Math.min(p[0], q[0]) - EPS <= r[0] && r[0] <= Math.max(p[0], q[0]) + EPS && Math.min(p[1], q[1]) - EPS <= r[1] && r[1] <= Math.max(p[1], q[1]) + EPS;
}

/** True when the closed segments pq and rs have any point in common. */
function segmentsMeet(p: V2, q: V2, r: V2, s: V2): boolean {
  const d1 = orient2(r, s, p), d2 = orient2(r, s, q), d3 = orient2(p, q, r), d4 = orient2(p, q, s);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return (d1 === 0 && onSegment(r, s, p)) || (d2 === 0 && onSegment(r, s, q)) || (d3 === 0 && onSegment(p, q, r)) || (d4 === 0 && onSegment(p, q, s));
}

function insideOrOn(x: V2, t: V2[]): boolean {
  const o1 = orient2(t[0], t[1], x), o2 = orient2(t[1], t[2], x), o3 = orient2(t[2], t[0], x);
  const hasNeg = o1 < 0 || o2 < 0 || o3 < 0;
  const hasPos = o1 > 0 || o2 > 0 || o3 > 0;
  return !(hasNeg && hasPos);
}
