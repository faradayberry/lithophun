// Panel (S1): a flat upright plate whose thickness follows one photo.
// Rules PA-06, PA-09 to PA-17 and the open sheet M-10 to M-18, M-31, with the
// border test of PA-11 or, for the nightlight shade, the bottom band of NL-21.

import type { Mesh } from './mesh.js';
import type { Rgba8 } from './png.js';
import { luminance, resample, toneMapper, type LuminanceImage, type ToneSettings } from './photo.js';

export interface PanelInput {
  width: number;
  height: number;
  pitch: number;
  /** Side and top border width w_b. */
  borderWidth: number;
  /** Bottom border height b: w_b for PA-11, max(w_b, h_c + 1, h_r + 1) for NL-21. */
  bottomBand: number;
  borderValue: number;
  /** PA-12: Fill, or lock on, uses the whole picture area. */
  wholePictureArea: boolean;
  tone: ToneSettings;
  /** False to leave the mesh empty, for the band join, which writes its own parts (BJ-02, BJ-03). Default true. */
  mesh?: boolean;
}

export interface PhotoRect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export interface Panel {
  nU: number;
  nV: number;
  /** D: the largest thickness in the map (PA-09). */
  depth: number;
  rect: PhotoRect;
  /** t(i, j) at j · (n_u + 1) + i, rows from the top. */
  thickness: Float64Array;
  inPhoto: Uint8Array;
  mesh: Mesh;
}

/** M-18: triangles and points of the open sheet. */
export function panelCounts(nU: number, nV: number): { triangles: number; points: number } {
  return { triangles: 2 * nU * nV + 6 * nU + 6 * nV - 2, points: (nU + 1) * (nV + 1) + 2 * nU + 2 * nV };
}

/** PA-10: grid size. */
export function panelGrid(width: number, height: number, pitch: number): { nU: number; nV: number } {
  return { nU: Math.max(2, Math.floor(width / pitch + 0.5)), nV: Math.max(1, Math.floor(height / pitch + 0.5)) };
}

/** PA-12: the photo rectangle inside the picture area x w_b..W − w_b, z b..H − w_b. */
export function photoRect(input: PanelInput, aspect: number): PhotoRect {
  const x0 = input.borderWidth, x1 = input.width - input.borderWidth;
  const z0 = input.bottomBand, z1 = input.height - input.borderWidth;
  if (input.wholePictureArea) return { x0, x1, z0, z1 };
  const aw = x1 - x0, ah = z1 - z0;
  if (aw / ah > aspect) {
    const w = aspect * ah; // height-limited, centred across
    return { x0: x0 + (aw - w) / 2, x1: x0 + (aw + w) / 2, z0, z1 };
  }
  const h = aw / aspect; // width-limited, centred up and down
  return { x0, x1, z0: z0 + (ah - h) / 2, z1: z0 + (ah + h) / 2 };
}

export function buildPanel(photo: Rgba8, input: PanelInput): Panel {
  const { width: W, height: H, borderWidth: wb, bottomBand: b } = input;
  const { nU, nV } = panelGrid(W, H, input.pitch);
  const rect = photoRect(input, photo.width / photo.height);
  const { x0, x1, z0, z1 } = rect;
  const img: LuminanceImage = { width: photo.width, height: photo.height, y: luminance(photo) };
  const fu = (photo.width * (W / nU)) / (x1 - x0); // PA-14
  const fv = (photo.height * (H / nV)) / (z1 - z0);
  const eps = 1e-9;
  const mapTone = toneMapper(input.tone);

  const cols = nU + 1;
  const thickness = new Float64Array(cols * (nV + 1));
  const inPhoto = new Uint8Array(cols * (nV + 1));
  for (let j = 0; j <= nV; j++) {
    const z = H - (j * H) / nV;
    const rowBorder = H - z < wb - eps || z < b - eps; // NL-21 (PA-11 when b = w_b)
    const rowInRect = z >= z0 - eps && z <= z1 + eps; // PA-13, edges included
    const cv = (photo.height * (z1 - z)) / (z1 - z0);
    for (let i = 0; i <= nU; i++) {
      const x = (i * W) / nU;
      const k = j * cols + i;
      const border = rowBorder || x < wb - eps || W - x < wb - eps;
      if (!border && rowInRect && x >= x0 - eps && x <= x1 + eps) {
        const cu = (photo.width * (x - x0)) / (x1 - x0); // viewed from the relief side: no mirror (PA-15)
        thickness[k] = mapTone(resample(img, cu, cv, fu, fv));
        inPhoto[k] = 1;
      } else {
        thickness[k] = input.borderValue;
      }
    }
  }
  let depth = 0;
  for (let k = 0; k < thickness.length; k++) if (thickness[k] > depth) depth = thickness[k];

  const mesh = input.mesh === false ? { positions: new Float64Array(0), indices: new Uint32Array(0) } : panelMesh(nU, nV, W, H, depth, thickness);
  return { nU, nV, depth, rect, thickness, inPhoto, mesh };
}

export interface PanelMeshOptions {
  /** The heights of rows 0 … n_v when they are not evenly spaced (BJ-03's upper part); otherwise row j is at H − j · H / n_v. */
  rowZ?: Float64Array;
  /** False to leave out the bottom edge wall (M-15), so the sheet is open along its bottom row (BJ-03). Default true. */
  bottomWall?: boolean;
}

/**
 * M-10 to M-17 with points in M-31 order: relief points row by row, then the
 * smooth top row, the bottom row, and the left and right columns without
 * their end points. Relief points are (x, D − t, z), smooth points (x, D, z).
 */
export function panelMesh(nU: number, nV: number, W: number, H: number, D: number, thickness: Float64Array, options: PanelMeshOptions = {}): Mesh {
  const cols = nU + 1;
  const bottomWall = options.bottomWall ?? true;
  const rowZ = options.rowZ;
  if (rowZ && rowZ.length !== nV + 1) throw new Error('row heights have the wrong size');
  const { points } = panelCounts(nU, nV);
  const triangles = panelCounts(nU, nV).triangles - (bottomWall ? 0 : 2 * nU);
  const positions = new Float64Array(3 * points);
  let w = 0;
  const put = (x: number, y: number, z: number) => {
    positions[w++] = x;
    positions[w++] = y;
    positions[w++] = z;
  };
  const xs = (i: number) => (i * W) / nU;
  const zs = rowZ ? (j: number) => rowZ[j] : (j: number) => H - (j * H) / nV;
  for (let j = 0; j <= nV; j++) for (let i = 0; i <= nU; i++) put(xs(i), D - thickness[j * cols + i], zs(j));
  const topBase = cols * (nV + 1);
  const bottomBase = topBase + cols;
  const leftBase = bottomBase + cols;
  const rightBase = leftBase + (nV - 1);
  for (let i = 0; i <= nU; i++) put(xs(i), D, zs(0));
  for (let i = 0; i <= nU; i++) put(xs(i), D, zs(nV));
  for (let j = 1; j < nV; j++) put(xs(0), D, zs(j));
  for (let j = 1; j < nV; j++) put(xs(nU), D, zs(j));
  if (w !== positions.length) throw new Error('panel point count mismatch');

  const r = (i: number, j: number) => j * cols + i;
  const s = (i: number, j: number): number => {
    if (j === 0) return topBase + i;
    if (j === nV) return bottomBase + i;
    if (i === 0) return leftBase + j - 1;
    if (i === nU) return rightBase + j - 1;
    throw new Error(`smooth point (${i}, ${j}) is not kept`);
  };

  const indices = new Uint32Array(3 * triangles);
  let k = 0;
  const tri = (a: number, b: number, c: number) => {
    indices[k++] = a;
    indices[k++] = b;
    indices[k++] = c;
  };
  for (let j = 0; j < nV; j++) {
    for (let i = 0; i < nU; i++) {
      const a = r(i, j), b = r(i + 1, j), c = r(i + 1, j + 1), d = r(i, j + 1);
      if ((i + j) % 2 === 0) {
        tri(a, d, c);
        tri(a, c, b);
      } else {
        tri(a, d, b);
        tri(b, d, c);
      }
    }
  }
  for (let i = 1; i <= nU - 2; i++) {
    tri(s(i, 0), s(i + 1, 0), s(i + 1, nV));
    tri(s(i, 0), s(i + 1, nV), s(i, nV));
  }
  for (let j = 0; j < nV; j++) tri(s(0, j), s(1, 0), s(0, j + 1));
  tri(s(0, nV), s(1, 0), s(1, nV));
  for (let j = 0; j < nV; j++) tri(s(nU - 1, 0), s(nU, j), s(nU, j + 1));
  tri(s(nU - 1, 0), s(nU, nV), s(nU - 1, nV));
  for (let i = 0; i < nU; i++) {
    tri(r(i, 0), r(i + 1, 0), s(i + 1, 0));
    tri(r(i, 0), s(i + 1, 0), s(i, 0));
  }
  if (bottomWall) {
    for (let i = 0; i < nU; i++) {
      tri(r(i, nV), s(i + 1, nV), r(i + 1, nV));
      tri(r(i, nV), s(i, nV), s(i + 1, nV));
    }
  }
  for (let j = 0; j < nV; j++) {
    tri(r(0, j), s(0, j), s(0, j + 1));
    tri(r(0, j), s(0, j + 1), r(0, j + 1));
  }
  for (let j = 0; j < nV; j++) {
    tri(r(nU, j), r(nU, j + 1), s(nU, j + 1));
    tri(r(nU, j), s(nU, j + 1), s(nU, j));
  }
  if (k !== indices.length) throw new Error('panel triangle count mismatch');
  return { positions, indices };
}
