// Panel (S1): a flat upright plate whose thickness follows one photo.
// Rules PA-06, PA-09 to PA-17 and the open sheet M-10 to M-18, M-31, as the
// nightlight shade has them: its bottom band (NL-21), round corners (NL-31,
// NL-32), the window the photo shows in (NL-33), how the picture meets the
// border, at its sides (NL-37) and at its top (NL-34), the flat piece its band
// join is made with (NL-35), and the seam groove in its side edges (NL-38,
// NL-39).

import type { Mesh } from './mesh.js';
import type { Rgba8 } from './png.js';
import { luminance, resample, slopedUp, softEdge, softened, toneMapper, type LuminanceImage, type ToneSettings } from './photo.js';

export interface PanelInput {
  width: number;
  height: number;
  pitch: number;
  /** Side and top border width w_b. */
  borderWidth: number;
  /** Bottom border height b: max(w_b, h_c + 1, h_r + 1) (NL-21). */
  bottomBand: number;
  borderValue: number;
  /** NL-14: r_k, the radius of the four corners; 0, or left out, they are square. */
  cornerRadius?: number;
  /** PA-12: Fill, or lock on, uses the whole picture area. */
  wholePictureArea: boolean;
  tone: ToneSettings;
}

export interface PhotoRect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** The panel's grid and its thickness map; panelMesh makes a mesh of them. */
export interface Panel {
  nU: number;
  nV: number;
  /** D: the largest thickness in the map (PA-09). */
  depth: number;
  rect: PhotoRect;
  /** NL-31: ℓ(z_j) of each row, how far the outline lies in from x = 0 and x = W there. */
  insets: Float64Array;
  /** t(i, j) at j · (n_u + 1) + i, rows from the top. */
  thickness: Float64Array;
  inPhoto: Uint8Array;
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

/** How far a quarter circle of radius r lies in from its tangent, at `d` along it from the circle's centre; rounding can take d a hair past r. */
const arcInset = (r: number, d: number): number => r - Math.sqrt(Math.max(0, r * r - d * d));

/** NL-31: the lean from vertical at which a bottom corner's arc turns into a straight line. */
const STEEPEST = Math.PI / 3;

/**
 * NL-31: ℓ(z). At height z a panel H tall with corners of radius r runs from
 * x = ℓ(z) to W − ℓ(z). A top corner is a quarter circle. A bottom one is the
 * same arc down to where it leans 60° out from vertical, then a straight line
 * at that lean to the bed.
 */
export function cornerInset(z: number, H: number, r: number): number {
  if (!(r > 0)) return 0;
  const up = z - H + r;
  if (up > 0) return arcInset(r, up);
  const v = r - z;
  if (v <= 0) return 0;
  return v <= r * Math.sin(STEEPEST) ? arcInset(r, v) : Math.sqrt(3) * v - r;
}

/** NL-32: the x of column i in a row that runs from x = inset to W − inset. */
export function columnX(i: number, nU: number, W: number, inset: number): number {
  return inset + (i * (W - 2 * inset)) / nU;
}

/**
 * How far the edge of a rectangle with its corners rounded by r lies inside
 * the rectangle's own, at `at` along a side that runs from `from` to `to`.
 * Along the window's top and bottom it is NL-33's c(x).
 */
function cornerDrop(at: number, from: number, to: number, r: number): number {
  const d = Math.max(from + r - at, at - to + r);
  return d > 0 && r > 0 ? arcInset(r, d) : 0;
}

export function buildPanel(photo: Rgba8, input: PanelInput): Panel {
  const { width: W, height: H, borderValue: B } = input;
  const rk = input.cornerRadius ?? 0;
  const { nU, nV } = panelGrid(W, H, input.pitch);
  const rect = photoRect(input, photo.width / photo.height);
  const { x0, x1, z0, z1 } = rect;
  // NL-33: the window's corners are rounded too, so that the border keeps its width round the panel's.
  const rw = Math.min(Math.max(0, rk - input.borderWidth), (x1 - x0) / 2, (z1 - z0) / 2);
  const over = softEdge(x1 - x0); // NL-37
  const img: LuminanceImage = { width: photo.width, height: photo.height, y: luminance(photo) };
  const fu = (photo.width * (W / nU)) / (x1 - x0); // PA-14
  const fv = (photo.height * (H / nV)) / (z1 - z0);
  const eps = 1e-9;
  const mapTone = toneMapper(input.tone);

  const cols = nU + 1;
  const thickness = new Float64Array(cols * (nV + 1)).fill(B);
  const inPhoto = new Uint8Array(cols * (nV + 1));
  const insets = new Float64Array(nV + 1);
  for (let j = 0; j <= nV; j++) {
    const z = H - (j * H) / nV;
    insets[j] = cornerInset(z, H, rk);
    if (z < z0 - eps || z > z1 + eps) continue;
    const cv = (photo.height * (z1 - z)) / (z1 - z0);
    // NL-37: the window's sides here: along the arcs of its two bottom corners, and straight up from there. Where the
    // panel's own side is the window's, there is no border beside it. The photo is centred, so both sides are alike.
    const arc = z0 + rw - z > 0 ? arcInset(rw, z0 + rw - z) : 0;
    const bordered = x0 + cornerDrop(z, z0, z1, rw) > insets[j] + eps;
    for (let i = 0; i <= nU; i++) {
      const x = columnX(i, nU, W, insets[j]);
      if (x < x0 - eps || x > x1 + eps) continue;
      const c = cornerDrop(x, x0, x1, rw);
      if (z < z0 + c - eps || z > z1 - c + eps) continue;
      // NL-33: the sample lies in the window, its ends included, so it takes the photo; every other has the border value.
      const k = j * cols + i;
      const cu = (photo.width * (x - x0)) / (x1 - x0); // viewed from the relief side: no mirror (PA-15)
      const own = mapTone(resample(img, cu, cv, fu, fv));
      const t = bordered ? softened(own, B, Math.min(x - (x0 + arc), x1 - arc - x), over) : own;
      // NL-34: the slope under the border above the window. Where the window reaches the panel's top edge, there is none.
      const top = z1 - c;
      thickness[k] = top < H - cornerDrop(x, 0, W, rk) - eps ? slopedUp(t, B, top - z) : t;
      inPhoto[k] = 1;
    }
  }
  let depth = 0;
  for (let k = 0; k < thickness.length; k++) if (thickness[k] > depth) depth = thickness[k];
  return { nU, nV, depth, rect, insets, thickness, inPhoto };
}

/** The point of column i in row j, by its index. */
type PointAt = (i: number, j: number) => number;
type AddTriangle = (a: number, b: number, c: number) => void;

/** M-11 to M-13: a flat face with points along its edges only, cut into the middle strips and the two fans. */
function flatFace(nU: number, nV: number, s: PointAt, tri: AddTriangle): void {
  for (let i = 1; i <= nU - 2; i++) {
    tri(s(i, 0), s(i + 1, 0), s(i + 1, nV));
    tri(s(i, 0), s(i + 1, nV), s(i, nV));
  }
  for (let j = 0; j < nV; j++) tri(s(0, j), s(1, 0), s(0, j + 1));
  tri(s(0, nV), s(1, 0), s(1, nV));
  for (let j = 0; j < nV; j++) tri(s(nU - 1, 0), s(nU, j), s(nU, j + 1));
  tri(s(nU - 1, 0), s(nU, nV), s(nU - 1, nV));
}

/**
 * M-16, and where `mirrored` M-17: the wall along a side edge, from each row's
 * points to the next row's. `row` gives a row's points from front to back: two,
 * five where the seam groove is, and three where it closes (NL-38). NL-39: two
 * rows alike are joined strip by strip, each cut in two as M-16 and M-17 cut
 * theirs, and beside a row where the groove closes there are triangles of its
 * own.
 */
function sideWall(nV: number, row: (j: number) => readonly number[], mirrored: boolean, tri: AddTriangle): void {
  const turned: AddTriangle = (a, b, c) => tri(a, c, b);
  for (let j = 0; j < nV; j++) {
    const up = row(j), low = row(j + 1);
    if (up.length === low.length) {
      for (let q = 1; q < up.length; q++) {
        if (mirrored) {
          tri(up[q - 1], low[q - 1], low[q]);
          tri(up[q - 1], low[q], up[q]);
        } else {
          tri(up[q - 1], up[q], low[q]);
          tri(up[q - 1], low[q], low[q - 1]);
        }
      }
      continue;
    }
    const closes = up.length === 3 ? up : low, beside = closes === up ? low : up;
    const [f, m, k] = closes;
    const grooved = beside.length === 5;
    // As NL-39 lists them, they face out of the left side where the groove is above the row that closes it, and a row
    // without it below.
    const add = (grooved === (beside === up)) !== mirrored ? tri : turned;
    if (grooved) {
      const [F, p1, p2, p3, K] = beside;
      add(f, F, p1);
      add(f, p1, m);
      add(m, p1, p2);
      add(m, p2, p3);
      add(m, p3, k);
      add(k, p3, K);
    } else {
      const [F, K] = beside;
      add(f, m, F);
      add(m, K, F);
      add(m, k, K);
    }
  }
}

/** The points a row of a side edge has between its front and its back (NL-38); `mirrored` for the right side. */
type PointsBetween = (mirrored: boolean, j: number) => readonly number[];
const NONE: PointsBetween = () => [];

/** M-14 to M-17: the walls between the front face's edges, r, and the smooth face's, s; `bottom` false leaves out M-15. */
function edgeWalls(nU: number, nV: number, r: PointAt, s: PointAt, tri: AddTriangle, bottom: boolean, between: PointsBetween = NONE): void {
  for (let i = 0; i < nU; i++) {
    tri(r(i, 0), r(i + 1, 0), s(i + 1, 0));
    tri(r(i, 0), s(i + 1, 0), s(i, 0));
  }
  if (bottom) {
    for (let i = 0; i < nU; i++) {
      tri(r(i, nV), s(i + 1, nV), r(i + 1, nV));
      tri(r(i, nV), s(i, nV), s(i + 1, nV));
    }
  }
  sideWall(nV, (j) => [r(0, j), ...between(false, j), s(0, j)], false, tri);
  sideWall(nV, (j) => [r(nU, j), ...between(true, j), s(nU, j)], true, tri);
}

/**
 * The points of a face that has them along its edges only, in M-31's order for
 * the smooth face: its top row, its bottom row, then its left and right columns
 * without their end points. `base` is the first one's index.
 */
function edgePoints(nU: number, nV: number, base: number): PointAt {
  const bottom = base + nU + 1, left = bottom + nU + 1, right = left + nV - 1;
  return (i, j) => {
    if (j === 0) return base + i;
    if (j === nV) return bottom + i;
    if (i === 0) return left + j - 1;
    if (i === nU) return right + j - 1;
    throw new Error(`smooth point (${i}, ${j}) is not kept`);
  };
}

/** Writes those points, at y, in the same order. */
function putEdgePoints(nU: number, nV: number, y: number, xs: (i: number, j: number) => number, zs: (j: number) => number, put: (x: number, y: number, z: number) => void): void {
  for (let i = 0; i <= nU; i++) put(xs(i, 0), y, zs(0));
  for (let i = 0; i <= nU; i++) put(xs(i, nV), y, zs(nV));
  for (let j = 1; j < nV; j++) put(xs(0, j), y, zs(j));
  for (let j = 1; j < nV; j++) put(xs(nU, j), y, zs(j));
}

/** A mesh of a known size, written point by point and triangle by triangle. */
function meshWriter(points: number, triangles: number) {
  const positions = new Float64Array(3 * points);
  const indices = new Uint32Array(3 * triangles);
  let w = 0, k = 0;
  return {
    put(x: number, y: number, z: number): void {
      positions[w++] = x;
      positions[w++] = y;
      positions[w++] = z;
    },
    tri(a: number, b: number, c: number): void {
      indices[k++] = a;
      indices[k++] = b;
      indices[k++] = c;
    },
    mesh(): Mesh {
      if (w !== positions.length) throw new Error('panel point count mismatch');
      if (k !== indices.length) throw new Error('panel triangle count mismatch');
      return { positions, indices };
    },
  };
}

/**
 * NL-38: the seam groove, V-shaped as seen from above, in both of the panel's
 * side edges: its rows, from `first` down, and how deep it is in each. It is
 * 5/3 as wide as it is deep. In the row above them and in the row below them it
 * closes.
 */
export interface SeamGroove {
  /** y_m: the middle of the side edges. */
  y: number;
  first: number;
  depths: readonly number[];
}

export interface PanelMeshOptions {
  /** The heights of rows 0 … n_v when they are not evenly spaced (BJ-03's upper part); otherwise row j is at H − j · H / n_v. */
  rowZ?: Float64Array;
  /** False to leave out the bottom edge wall (M-15), so the sheet is open along its bottom row (BJ-03). Default true. */
  bottomWall?: boolean;
  /** NL-31: ℓ(z), how far the outline lies in from each side at height z; without it the sides are straight. */
  inset?: (z: number) => number;
  /** NL-38: the seam groove, if the panel has one. */
  groove?: SeamGroove;
}

/**
 * M-10 to M-17 with points in M-31 order: relief points row by row, then the
 * smooth top row, the bottom row, and the left and right columns without
 * their end points. Relief points are (x, D − t, z), smooth points (x, D, z),
 * with the x of NL-32. The seam groove's points come last (NL-39): the left
 * side's from the top row down, each row's from front to back, then the right
 * side's.
 */
export function panelMesh(nU: number, nV: number, W: number, H: number, D: number, thickness: Float64Array, options: PanelMeshOptions = {}): Mesh {
  const cols = nU + 1;
  const bottomWall = options.bottomWall ?? true;
  const { rowZ, inset, groove } = options;
  if (rowZ && rowZ.length !== nV + 1) throw new Error('row heights have the wrong size');
  const counts = panelCounts(nU, nV);
  // NL-38, NL-39: on each side, three points a row and one in each row where it closes, and the triangles they add.
  const deep = groove ? groove.depths.length : 0;
  const grooveSide = groove ? 3 * deep + 2 : 0;
  const { put, tri, mesh } = meshWriter(counts.points + 2 * grooveSide, counts.triangles - (bottomWall ? 0 : 2 * nU) + (groove ? 2 * (6 * deep + 4) : 0));
  const zs = rowZ ? (j: number) => rowZ[j] : (j: number) => H - (j * H) / nV;
  const insets = Float64Array.from({ length: nV + 1 }, (_, j) => (inset ? inset(zs(j)) : 0));
  const xs = (i: number, j: number) => columnX(i, nU, W, insets[j]);
  for (let j = 0; j <= nV; j++) for (let i = 0; i <= nU; i++) put(xs(i, j), D - thickness[j * cols + i], zs(j));
  putEdgePoints(nU, nV, D, xs, zs, put);
  if (groove) {
    for (const [i, inward] of [[0, 1], [nU, -1]]) {
      put(xs(i, groove.first - 1), groove.y, zs(groove.first - 1));
      for (const [q, g] of groove.depths.entries()) {
        const j = groove.first + q, x = xs(i, j);
        put(x, groove.y - (5 / 6) * g, zs(j));
        put(x + inward * g, groove.y, zs(j));
        put(x, groove.y + (5 / 6) * g, zs(j));
      }
      put(xs(i, groove.first + deep), groove.y, zs(groove.first + deep));
    }
  }
  const between: PointsBetween = !groove ? NONE : (mirrored, j) => {
    const q = j - groove.first, first = counts.points + (mirrored ? grooveSide : 0);
    if (q === -1) return [first];
    if (q === deep) return [first + grooveSide - 1];
    return q >= 0 && q < deep ? [first + 3 * q + 1, first + 3 * q + 2, first + 3 * q + 3] : [];
  };

  const r: PointAt = (i, j) => j * cols + i;
  const s = edgePoints(nU, nV, cols * (nV + 1));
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
  flatFace(nU, nV, s, tri);
  edgeWalls(nU, nV, r, s, tri, bottomWall, between);
  return mesh();
}

/**
 * NL-35: the outline's own solid, flat in front at y = `front` and behind at
 * y = `back`, with rows at the heights `rowZ` from the top down. Each face has
 * points along its edges only: all n_u + 1 columns in its top and bottom rows,
 * and the two sides' in the rows between. Both are cut as M-11 to M-13 cut the
 * smooth face, the front one turned to face outward; the edge walls are those
 * of M-14 to M-17.
 */
export function flatPanelMesh(nU: number, W: number, front: number, back: number, rowZ: Float64Array, inset: (z: number) => number): Mesh {
  const nV = rowZ.length - 1;
  const facePoints = 2 * (nU + 1) + 2 * (nV - 1);
  const { put, tri, mesh } = meshWriter(2 * facePoints, 8 * nU + 8 * nV - 4);
  const insets = rowZ.map(inset);
  const xs = (i: number, j: number) => columnX(i, nU, W, insets[j]);
  for (const y of [front, back]) putEdgePoints(nU, nV, y, xs, (j) => rowZ[j], put);
  const r = edgePoints(nU, nV, 0), s = edgePoints(nU, nV, facePoints);
  flatFace(nU, nV, r, (a, b, c) => tri(a, c, b));
  flatFace(nU, nV, s, tri);
  edgeWalls(nU, nV, r, s, tri, true);
  return mesh();
}
