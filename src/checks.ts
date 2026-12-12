// Validity checks K-01 to K-04 (K-05 is built in experiment 2; K-06 in experiment 6).

import { pointCount, triangleCount, type Mesh } from './mesh.js';

export interface CheckResult {
  id: 'K-01' | 'K-02' | 'K-03' | 'K-04';
  name: string;
  pass: boolean;
  /** Number of failing edges (K-01) or triangles (K-02, K-04); 0 or 1 for K-03. */
  failures: number;
  /** A short description of the first failures, or the measured value. */
  detail: string;
}

const MAX_EXAMPLES = 5;

/**
 * K-01: every edge is used by exactly two triangles, in opposite directions.
 *
 * Each directed edge a→b becomes one number: the unordered pair (min, max) as
 * min · N + max, doubled, plus 1 when the edge runs from max to min. After a
 * numeric sort, a sound edge is exactly two neighbouring entries 2u and 2u + 1.
 * The largest key is about 2N², exact in a double while N < 6 · 10^7.
 */
export function checkEdgePairing(mesh: Mesh): CheckResult {
  const n = pointCount(mesh);
  if (n >= 6e7) throw new Error(`K-01: the key encoding supports fewer than 6e7 points, got ${n}`);
  const idx = mesh.indices;
  const keys = new Float64Array(idx.length);
  let used = 0;
  let selfEdges = 0;
  for (let t = 0; t < idx.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = idx[t + e];
      const b = idx[t + (e === 2 ? 0 : e + 1)];
      if (a === b) {
        selfEdges++; // reported by K-02; it cannot pair
        continue;
      }
      keys[used++] = a < b ? (a * n + b) * 2 : (b * n + a) * 2 + 1;
    }
  }
  const sorted = keys.subarray(0, used).sort();

  let failures = selfEdges;
  const examples: string[] = [];
  if (selfEdges > 0) examples.push(`${selfEdges} edge(s) from a point to itself`);
  let i = 0;
  while (i < used) {
    const pair = Math.floor(sorted[i] / 2);
    let j = i + 1;
    while (j < used && Math.floor(sorted[j] / 2) === pair) j++;
    const ok = j - i === 2 && sorted[i] === 2 * pair && sorted[i + 1] === 2 * pair + 1;
    if (!ok) {
      failures++;
      if (examples.length < MAX_EXAMPLES) {
        const lo = Math.floor(pair / n);
        const hi = pair - lo * n;
        let forward = 0;
        for (let q = i; q < j; q++) if (sorted[q] === 2 * pair) forward++;
        examples.push(`edge ${lo}-${hi}: used ${forward}× as ${lo}→${hi} and ${j - i - forward}× as ${hi}→${lo}`);
      }
    }
    i = j;
  }
  return {
    id: 'K-01',
    name: 'Edge pairing',
    pass: failures === 0,
    failures,
    detail: failures === 0 ? `${used / 2} edges, each used twice in opposite directions` : examples.join('; '),
  };
}

/** K-02: each triangle names three different points. */
export function checkDistinctPoints(mesh: Mesh): CheckResult {
  const idx = mesh.indices;
  let failures = 0;
  const examples: string[] = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t];
    const b = idx[t + 1];
    const c = idx[t + 2];
    if (a === b || b === c || a === c) {
      failures++;
      if (examples.length < MAX_EXAMPLES) examples.push(`triangle ${t / 3}: ${a}, ${b}, ${c}`);
    }
  }
  return {
    id: 'K-02',
    name: 'Distinct points',
    pass: failures === 0,
    failures,
    detail: failures === 0 ? `${triangleCount(mesh)} triangles` : examples.join('; '),
  };
}

/**
 * K-03: the signed volume is positive. Points are taken relative to the centre
 * of the bounding box, which keeps the sum's rounding small.
 */
export function checkVolume(mesh: Mesh): CheckResult {
  const volume = signedVolume(mesh);
  return {
    id: 'K-03',
    name: 'Volume',
    pass: volume > 0,
    failures: volume > 0 ? 0 : 1,
    detail: `signed volume ${volume.toFixed(3)} mm³`,
  };
}

export function signedVolume(mesh: Mesh): number {
  const p = mesh.positions;
  const idx = mesh.indices;
  const [cx, cy, cz] = boxCentre(p);
  let sum = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = 3 * idx[t];
    const b = 3 * idx[t + 1];
    const c = 3 * idx[t + 2];
    const ax = p[a] - cx, ay = p[a + 1] - cy, az = p[a + 2] - cz;
    const bx = p[b] - cx, by = p[b + 1] - cy, bz = p[b + 2] - cz;
    const qx = p[c] - cx, qy = p[c + 1] - cy, qz = p[c + 2] - cz;
    // a · (b × c)
    sum += ax * (by * qz - bz * qy) + ay * (bz * qx - bx * qz) + az * (bx * qy - by * qx);
  }
  return sum / 6;
}

/** K-04: no triangle has an area under 10⁻¹² mm². */
export function checkArea(mesh: Mesh, minArea = 1e-12): CheckResult {
  const p = mesh.positions;
  const idx = mesh.indices;
  const limit = 2 * minArea; // compared with the cross product's length, twice the area
  const limitSq = limit * limit;
  let failures = 0;
  let smallest = Infinity;
  const examples: string[] = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = 3 * idx[t];
    const b = 3 * idx[t + 1];
    const c = 3 * idx[t + 2];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const lenSq = nx * nx + ny * ny + nz * nz;
    if (lenSq < smallest) smallest = lenSq;
    if (lenSq < limitSq) {
      failures++;
      if (examples.length < MAX_EXAMPLES) examples.push(`triangle ${t / 3}: area ${(Math.sqrt(lenSq) / 2).toExponential(3)} mm²`);
    }
  }
  const smallestArea = idx.length === 0 ? 0 : Math.sqrt(smallest) / 2;
  return {
    id: 'K-04',
    name: 'Area',
    pass: failures === 0,
    failures,
    detail: failures === 0 ? `smallest area ${smallestArea.toExponential(3)} mm²` : examples.join('; '),
  };
}

/** Runs K-01 to K-04 and times each. `now` returns milliseconds. */
export function runBasicChecks(mesh: Mesh, now: () => number): { results: CheckResult[]; ms: Record<string, number> } {
  const ms: Record<string, number> = {};
  const results: CheckResult[] = [];
  for (const check of [checkEdgePairing, checkDistinctPoints, checkVolume, checkArea]) {
    const t0 = now();
    const result = check(mesh);
    ms[result.id] = now() - t0;
    results.push(result);
  }
  return { results, ms };
}

function boxCentre(p: Float64Array): [number, number, number] {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity;
  let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  if (p.length === 0) return [0, 0, 0];
  return [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
}
