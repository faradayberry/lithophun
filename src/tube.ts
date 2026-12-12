// The test tube of the brief's shared definitions, rules D-01 to D-10.

import { Lcg, testThickness } from './rng.js';
import type { Mesh } from './mesh.js';
import { closedTubeMesh, closedTubePointCount, closedTubeTriangleCount } from './closedtube.js';

/** The four named sizes: columns round (n_u) and cells in height (n_v). */
export const TUBE_SIZES = {
  '1M': { nU: 1000, nV: 497 },
  '2M': { nU: 2000, nV: 497 },
  '4M': { nU: 2000, nV: 997 },
  '10M': { nU: 2500, nV: 1997 },
} as const;

export type TubeSizeName = keyof typeof TUBE_SIZES;

export interface TubeOptions {
  nU: number;
  nV: number;
  /** Radius of the smooth face. D-01: 50. */
  radius?: number;
  /** D-05 seed. Default 1. */
  seed?: number;
  /**
   * Replaces each D-05 thickness, for jobs that cap or fix it (experiment 2).
   * Called once per relief sample, in D-05 order.
   */
  shapeThickness?: (t: number, i: number, j: number, z: number) => number;
  /** Include the bottom rim triangles of D-09. Default true. */
  bottomRim?: boolean;
}

export interface Tube {
  mesh: Mesh;
  nU: number;
  nV: number;
  radius: number;
  /** Pitch p = 2πR / n_u. */
  pitch: number;
  /** Height H = n_v · p. */
  height: number;
  /** t(i, j) at index j · n_u + i. */
  thickness: Float64Array;
}

/** D-10: 2 · n_u · (n_v + 3) triangles with both rims. */
export function tubeTriangleCount(nU: number, nV: number, bottomRim = true): number {
  return closedTubeTriangleCount(nU, nV, bottomRim);
}

/** D-10: n_u · (n_v + 3) points. */
export function tubePointCount(nU: number, nV: number): number {
  return closedTubePointCount(nU, nV);
}

export function buildTube(options: TubeOptions): Tube {
  const { nU, nV } = options;
  const radius = options.radius ?? 50;
  const bottomRim = options.bottomRim ?? true;
  if (!Number.isInteger(nU) || !Number.isInteger(nV) || nU < 3 || nV < 1) {
    throw new Error(`tube needs whole n_u >= 3 and n_v >= 1, got ${nU} and ${nV}`);
  }

  const pitch = (2 * Math.PI * radius) / nU; // D-01
  const height = nV * pitch;

  // D-05: thickness assigned row by row from j = 0, each row by rising i.
  const rng = new Lcg(options.seed ?? 1);
  const rows = nV + 1;
  const thickness = new Float64Array(rows * nU);
  for (let j = 0; j < rows; j++) {
    const z = height - j * pitch;
    for (let i = 0; i < nU; i++) {
      let t = testThickness(rng.next());
      if (options.shapeThickness) t = options.shapeThickness(t, i, j, z);
      thickness[j * nU + i] = t;
    }
  }

  // D-02, D-04, D-07 to D-10: angle φ = 2π · i / n_u, height z = H − j · p.
  const mesh = closedTubeMesh({
    nU,
    nV,
    radius,
    height,
    rowPitch: pitch,
    thickness,
    angle: (i) => (2 * Math.PI * i) / nU,
    bottomRim,
  });
  return { mesh, nU, nV, radius, pitch, height, thickness };
}
