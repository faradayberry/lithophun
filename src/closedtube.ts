// A closed upright tube with open ends: a relief face at radius R + t, a
// smooth face at radius R that keeps only its top and bottom rings, and two
// rims. Shared by the experiments' test tube (D-07 to D-10) and the slice-1
// cylinder (M-20 to M-24, M-31), which use the same triangle tables. The
// cylinder's smooth face can have grooves from ring to ring (CE-05).

import type { Mesh } from './mesh.js';

export interface ClosedTubeInput {
  nU: number;
  nV: number;
  /** Radius of the smooth face. */
  radius: number;
  /** Height of row j is height − j · rowPitch. */
  height: number;
  rowPitch: number;
  /** t(i, j) at index j · n_u + i, for j = 0 … n_v. */
  thickness: Float64Array;
  /** Angle φ of column i, in radians. */
  angle: (i: number) => number;
  /** Leave out the bottom rim (experiment 2 joins). Default true. */
  bottomRim?: boolean;
  /** Inside relief (CY-20, M-30): relief points at R − t, and every triangle's last two points swapped. */
  inside?: boolean;
  /** The heights of rows 0 … n_v when they are not evenly spaced (BJ-03's upper part); otherwise row j is at height − j · rowPitch. */
  rowZ?: Float64Array;
  /** CE-05: how deep the smooth face is cut into the wall at each column, in both its rings; without it the face is round. */
  smoothCut?: Float64Array;
}

/** 2 · n_u · (n_v + 3) triangles with both rims (M-24, D-10). */
export function closedTubeTriangleCount(nU: number, nV: number, bottomRim = true): number {
  return 2 * nU * (nV + 3) - (bottomRim ? 0 : 2 * nU);
}

/** n_u · (n_v + 3) points (M-24, D-10). */
export function closedTubePointCount(nU: number, nV: number): number {
  return nU * (nV + 3);
}

export function closedTubeMesh(input: ClosedTubeInput): Mesh {
  const { nU, nV, radius, height, rowPitch, thickness } = input;
  const bottomRim = input.bottomRim ?? true;
  const side = input.inside ? -1 : 1;
  const rows = nV + 1;
  if (thickness.length !== rows * nU) throw new Error('thickness map has the wrong size');

  // x = ρ sin φ, y = −ρ cos φ (D-04, and the formula under Coordinates and terms).
  const sinPhi = new Float64Array(nU);
  const cosPhi = new Float64Array(nU);
  for (let i = 0; i < nU; i++) {
    const phi = input.angle(i);
    sinPhi[i] = Math.sin(phi);
    cosPhi[i] = Math.cos(phi);
  }

  // Points: relief rows j = 0 … n_v by rising i, then the smooth top and bottom rings.
  const positions = new Float64Array(3 * closedTubePointCount(nU, nV));
  const rowZ = input.rowZ;
  if (rowZ && rowZ.length !== rows) throw new Error('row heights have the wrong size');
  let w = 0;
  for (let j = 0; j < rows; j++) {
    const z = rowZ ? rowZ[j] : height - j * rowPitch;
    for (let i = 0; i < nU; i++) {
      const rho = radius + side * thickness[j * nU + i];
      positions[w++] = rho * sinPhi[i];
      positions[w++] = -rho * cosPhi[i];
      positions[w++] = z;
    }
  }
  const { smoothCut } = input;
  for (const z of rowZ ? [rowZ[0], rowZ[nV]] : [height, height - nV * rowPitch]) {
    for (let i = 0; i < nU; i++) {
      const rho = smoothCut ? radius + side * smoothCut[i] : radius;
      positions[w++] = rho * sinPhi[i];
      positions[w++] = -rho * cosPhi[i];
      positions[w++] = z;
    }
  }

  const r = (i: number, j: number) => j * nU + (i === nU ? 0 : i); // column n_u is column 0
  const topBase = rows * nU;
  const bottomBase = (rows + 1) * nU;
  const sTop = (i: number) => topBase + (i === nU ? 0 : i);
  const sBottom = (i: number) => bottomBase + (i === nU ? 0 : i);

  const indices = new Uint32Array(3 * closedTubeTriangleCount(nU, nV, bottomRim));
  let k = 0;
  const tri = (a: number, b: number, c: number) => {
    indices[k++] = a;
    indices[k++] = b;
    indices[k++] = c;
  };
  // Relief face (M-03, M-20; D-07), row by row, each row by rising i.
  for (let j = 0; j < nV; j++) {
    for (let i = 0; i < nU; i++) {
      const a = r(i, j);
      const b = r(i + 1, j);
      const c = r(i + 1, j + 1);
      const d = r(i, j + 1);
      if ((i + j) % 2 === 0) {
        tri(a, d, c);
        tri(a, c, b);
      } else {
        tri(a, d, b);
        tri(b, d, c);
      }
    }
  }
  // Smooth face (M-21 as M-11; D-08).
  for (let i = 0; i < nU; i++) {
    tri(sTop(i), sTop(i + 1), sBottom(i + 1));
    tri(sTop(i), sBottom(i + 1), sBottom(i));
  }
  // Top rim (M-22 as M-14), then bottom rim (M-23 as M-15); D-09.
  for (let i = 0; i < nU; i++) {
    tri(r(i, 0), r(i + 1, 0), sTop(i + 1));
    tri(r(i, 0), sTop(i + 1), sTop(i));
  }
  if (bottomRim) {
    for (let i = 0; i < nU; i++) {
      tri(r(i, nV), sBottom(i + 1), r(i + 1, nV));
      tri(r(i, nV), sBottom(i), sBottom(i + 1));
    }
  }
  if (k !== indices.length) throw new Error('closed tube triangle count mismatch');
  if (input.inside) {
    // M-30: after the lists are built, the last two points of every triangle are swapped.
    for (let t = 0; t < indices.length; t += 3) {
      const b = indices[t + 1];
      indices[t + 1] = indices[t + 2];
      indices[t + 2] = b;
    }
  }
  return { positions, indices };
}

/** G-02: moves the mesh so the minimum corner of its bounding box is at the origin. */
export function moveToOrigin(mesh: Mesh): { min: [number, number, number]; size: [number, number, number] } {
  const p = mesh.positions;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = p[i + a];
      if (v < lo[a]) lo[a] = v;
      if (v > hi[a]) hi[a] = v;
    }
  }
  for (let i = 0; i < p.length; i += 3) {
    p[i] -= lo[0];
    p[i + 1] -= lo[1];
    p[i + 2] -= lo[2];
  }
  return { min: [lo[0], lo[1], lo[2]], size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] };
}
