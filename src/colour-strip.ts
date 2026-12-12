// The colour strip (CO-60): twelve steps side
// by side, numbered 1 to 12 from the thin end at x = 0, each 10 mm wide along
// X and 20 mm deep along Y; step n is n layers of height h thick. It prints
// lying flat, the bed at z = 0. The mesh is built face by face from the exact
// corner points, so it is closed with no further work.

import type { Mesh } from './mesh.js';

export const COLOUR_STRIP_STEPS = 12;
export const COLOUR_STEP_WIDTH = 10;
export const COLOUR_STRIP_DEPTH = 20;

/** The colour strip's job name, for its file names. */
export const COLOUR_STRIP_JOB = 'lithophun-color-strip'; // WR-78: the files' name, in American spelling

/** CO-60, with CO-72's layer rule: the colour strip's print note. */
export function colourStripNote(h: number): string {
  return (
    `Print it lying flat in the color filament to be measured, at 100% infill, with a layer height of ${+h.toFixed(3)} mm for every layer, ` +
    'the first included, as the color panel prints. Print one strip per filament.'
  );
}

export const COLOUR_STRIP_NOTE = colourStripNote(0.08);

type V3 = readonly [number, number, number];

/** CO-60: the strip as one closed solid with the minimum corner of its bounding box at the origin (G-02). */
export function buildColourStrip(h = 0.08): Mesh {
  if (!(h >= 0.04 && h <= 0.4)) throw new RangeError(`layer height ${h} is outside 0.04 to 0.4`);
  const positions: number[] = [];
  const indices: number[] = [];
  const known = new Map<string, number>();
  const pt = (x: number, y: number, z: number): number => {
    const key = `${x} ${y} ${z}`;
    let k = known.get(key);
    if (k === undefined) {
      k = positions.length / 3;
      positions.push(x, y, z);
      known.set(key, k);
    }
    return k;
  };
  // A fan over a flat face whose first point sees every other point; each
  // triangle is turned to face `out`, counter-clockwise seen from outside (D-06).
  const fan = (ring: number[], out: V3) => {
    for (let i = 1; i + 1 < ring.length; i++) {
      const a = ring[0], b = ring[i], c = ring[i + 1];
      const ux = positions[3 * b] - positions[3 * a], uy = positions[3 * b + 1] - positions[3 * a + 1], uz = positions[3 * b + 2] - positions[3 * a + 2];
      const vx = positions[3 * c] - positions[3 * a], vy = positions[3 * c + 1] - positions[3 * a + 1], vz = positions[3 * c + 2] - positions[3 * a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (nx * out[0] + ny * out[1] + nz * out[2] > 0) indices.push(a, b, c);
      else indices.push(a, c, b);
    }
  };
  const N = COLOUR_STRIP_STEPS, D = COLOUR_STRIP_DEPTH;
  const X = (k: number) => COLOUR_STEP_WIDTH * k;
  const t = (n: number) => n * h;
  for (let n = 1; n <= N; n++) {
    const x0 = X(n - 1), x1 = X(n), tn = t(n);
    // The bed face under step n.
    fan([pt(x0, 0, 0), pt(x1, 0, 0), pt(x1, D, 0), pt(x0, D, 0)], [0, 0, -1]);
    // Step n's top.
    fan([pt(x0, 0, tn), pt(x1, 0, tn), pt(x1, D, tn), pt(x0, D, tn)], [0, 0, 1]);
    // The long sides, y = 0 and y = 20, with a point where the thinner step's top meets the riser.
    for (const [y, out] of [[0, [0, -1, 0]], [D, [0, 1, 0]]] as [number, V3][]) {
      fan(n === 1 ? [pt(x0, y, 0), pt(x1, y, 0), pt(x1, y, tn), pt(x0, y, tn)] : [pt(x1, y, 0), pt(x1, y, tn), pt(x0, y, tn), pt(x0, y, t(n - 1)), pt(x0, y, 0)], out);
    }
    // The riser up to step n + 1, at x = 10 · n, facing the thinner step; or the thick end.
    if (n < N) fan([pt(x1, 0, tn), pt(x1, D, tn), pt(x1, D, t(n + 1)), pt(x1, 0, t(n + 1))], [-1, 0, 0]);
    else fan([pt(x1, 0, 0), pt(x1, D, 0), pt(x1, D, tn), pt(x1, 0, tn)], [1, 0, 0]);
  }
  // The thin end, x = 0.
  fan([pt(0, 0, 0), pt(0, D, 0), pt(0, D, t(1)), pt(0, 0, t(1))], [-1, 0, 0]);
  return { positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
}
