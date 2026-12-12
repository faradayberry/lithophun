// The calibration strip, FC-10 to FC-14:
// twelve steps from 0.4 to 4.8 mm thick, standing on a foot, with the back
// of every part in the plane y = 0. The mesh is built face by face from the
// exact corner points, so it is closed with no further work.

import type { Mesh } from './mesh.js';

/** FC-11: twelve steps, each 10 mm wide, numbered 1 to 12 from the thin end. */
export const STRIP_STEPS = 12;
export const STEP_WIDTH = 10;
/** FC-11, FC-12: the strip is 120 mm long and 25 mm tall; the foot is 5 mm tall and 8 mm deep. */
export const STRIP_LENGTH = 120;
export const STRIP_HEIGHT = 25;
export const FOOT_HEIGHT = 5;
export const FOOT_DEPTH = 8;

/** FC-11: step n is 0.4 · n mm thick. */
export function stepThickness(n: number): number {
  return (4 * n) / 10;
}

/** The strip's job name, for its file names (EX-11 names a job after its photo, and the strip has none). */
export const STRIP_JOB = 'lithophun-calibration-strip';

/** FC-14: the strip's print note. */
export const STRIP_NOTE =
  'Print it standing on its foot, at 100% infill, with the filament, layer height and line width used for lithophanes, and print one strip per filament.';

/** FC-20: how to photograph the strip, shown beside the photo loader; the White window is FC-21's, its rule's ID gone (RC-02). */
export const PHOTO_STEPS: readonly string[] = [
  'Darken the room. Open the White window on a monitor or tablet; the screen may lie flat or stand upright.',
  'Lay or hold the strip flat against the white area, on its back. Hold it by its foot, or tape its two ends to the screen. Leave clear white screen at least 15 mm beyond its free edge, and beyond the foot too if the foot is not held.',
  'Size the white area to reach about 2 cm beyond the strip, with the rest of the screen black. Less bright screen means less glare.',
  "Hold the camera square to the strip, about 30 cm away. Turn HDR off if the camera allows it. Lock the exposure and lower it until the white is just short of pure white; if that is not enough, lower the White window's brightness.",
  'Take the photo and load it.',
];

type V3 = readonly [number, number, number];

/**
 * FC-11 to FC-13: the strip as one closed solid, standing on its foot (z up),
 * with the minimum corner of its bounding box at the origin (G-02).
 */
export function buildStrip(): Mesh {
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
  const L = STRIP_LENGTH, H = STRIP_HEIGHT, F = FOOT_HEIGHT, D = FOOT_DEPTH, N = STRIP_STEPS;
  const X = (k: number) => STEP_WIDTH * k;
  const t = stepThickness;
  const along = (y: number, z: number) => Array.from({ length: N + 1 }, (_, k) => pt(X(N - k), y, z)); // x from 120 down to 0

  // The back, y = 0: one face from the foot's bottom to the steps' top edge,
  // with a point under each step boundary to meet the steps' tops.
  fan([pt(0, 0, 0), pt(L, 0, 0), ...along(0, H)], [0, -1, 0]);
  // The bottom of the foot, z = 0.
  fan([pt(0, 0, 0), pt(L, 0, 0), pt(L, D, 0), pt(0, D, 0)], [0, 0, -1]);
  // The front of the foot, y = 8, with a point at each step boundary to meet the foot's top.
  fan([pt(0, D, 0), pt(L, D, 0), ...along(D, F)], [0, 1, 0]);
  // The two ends: the foot's end and the end step's end make one L-shaped face.
  fan([pt(0, 0, 0), pt(0, D, 0), pt(0, D, F), pt(0, t(1), F), pt(0, t(1), H), pt(0, 0, H)], [-1, 0, 0]);
  fan([pt(L, 0, 0), pt(L, D, 0), pt(L, D, F), pt(L, t(N), F), pt(L, t(N), H), pt(L, 0, H)], [1, 0, 0]);
  for (let n = 1; n <= N; n++) {
    const x0 = X(n - 1), x1 = X(n), tn = t(n);
    const riser = n < N;
    // The foot's top in front of step n, z = 5.
    fan([pt(x0, D, F), pt(x0, tn, F), pt(x1, tn, F), ...(riser ? [pt(x1, t(n + 1), F)] : []), pt(x1, D, F)], [0, 0, 1]);
    // Step n's front, y = 0.4 · n.
    fan([pt(x0, tn, F), pt(x1, tn, F), pt(x1, tn, H), pt(x0, tn, H)], [0, 1, 0]);
    // The riser from step n up to step n + 1, at x = 10 · n, facing the thinner step.
    if (riser) fan([pt(x1, tn, F), pt(x1, t(n + 1), F), pt(x1, t(n + 1), H), pt(x1, tn, H)], [-1, 0, 0]);
    // Step n's top, z = 25.
    fan(
      n === 1
        ? [pt(x0, 0, H), pt(x1, 0, H), pt(x1, tn, H), pt(x0, tn, H)]
        : [pt(x1, 0, H), pt(x1, tn, H), pt(x0, tn, H), pt(x0, t(n - 1), H), pt(x0, 0, H)],
      [0, 0, 1],
    );
  }
  return { positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
}
