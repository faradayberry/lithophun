// Auto tone's face finder (Auto tone addendum v1.1, AT-32 to AT-36), as the addendum gives it: a cascade of small
// decision trees, each comparing pairs of gray values in a square window (AT-32, AT-33), run over windows of
// rising size on a photo's working picture (AT-34). The windows that score over 0 are clustered by their overlap
// (AT-35), and a cluster scoring 20 or more is a face (AT-36). Its cascade is input F1.

import type { WorkingPicture } from './auto-tone.js';

/** AT-32: a cascade of trees, each of depth `depth`. */
export interface Cascade {
  depth: number;
  trees: number;
  /** Each tree's 4 · 2^d − 4 test codes in turn; node k's four are at 4k − 4 to 4k − 1 of its tree's. */
  codes: Int8Array;
  /** Each tree's 2^d leaf values in turn. */
  leaves: Float64Array;
  /** Each tree's threshold. */
  thresholds: Float64Array;
}

/**
 * AT-32: 8 bytes skipped; the depth d and the number of trees m, each a 32-bit signed integer, least significant
 * byte first; then each tree: its test codes as signed bytes, its 2^d leaf values and its threshold, each a 32-bit
 * float, least significant byte first. Bytes that are not exactly that are no cascade.
 */
export function readCascade(bytes: Uint8Array): Cascade {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 16) throw new Error(`a cascade of ${bytes.byteLength} bytes is too short`);
  const depth = view.getInt32(8, true), trees = view.getInt32(12, true);
  if (!(depth >= 1 && depth <= 16 && trees >= 1)) throw new Error(`a cascade of ${trees} trees of depth ${depth} is not one`);
  const nCodes = 4 * 2 ** depth - 4, nLeaves = 2 ** depth;
  const size = 16 + trees * (nCodes + 4 * nLeaves + 4);
  if (bytes.byteLength !== size) throw new Error(`a cascade of ${trees} trees of depth ${depth} is ${size} bytes, not ${bytes.byteLength}`);
  const codes = new Int8Array(trees * nCodes), leaves = new Float64Array(trees * nLeaves), thresholds = new Float64Array(trees);
  let at = 16;
  for (let t = 0; t < trees; t++) {
    for (let k = 0; k < nCodes; k++) codes[t * nCodes + k] = view.getInt8(at + k);
    at += nCodes;
    for (let l = 0; l < nLeaves; l++) leaves[t * nLeaves + l] = view.getFloat32(at + 4 * l, true);
    at += 4 * nLeaves;
    thresholds[t] = view.getFloat32(at, true);
    at += 4;
  }
  return { depth, trees, codes, leaves, thresholds };
}

/** AT-34: a gray picture, one value from 0 to 255 for each block, row by row. */
export interface GrayPicture {
  width: number;
  height: number;
  gray: Uint8Array;
}

/** AT-34: the working picture's gray values, round(255 · v). */
export function grayOf(p: WorkingPicture): GrayPicture {
  return { width: p.width, height: p.height, gray: Uint8Array.from(p.v, (v) => Math.round(255 * v)) };
}

/**
 * AT-33: the score of the window of size s centered on row r and column c: −1 as soon as the running sum of the
 * trees' leaf values is not over a tree's threshold, else that sum less the last tree's threshold.
 */
export function windowScore(cascade: Cascade, picture: GrayPicture, r: number, c: number, s: number): number {
  const { depth, trees, codes, leaves, thresholds } = cascade;
  const { width, gray } = picture;
  const nCodes = 4 * 2 ** depth - 4, nLeaves = 2 ** depth;
  const R = 256 * r, C = 256 * c;
  let o = 0;
  for (let t = 0; t < trees; t++) {
    let k = 1;
    for (let step = 0; step < depth; step++) {
      const a = t * nCodes + 4 * k - 4;
      const first = gray[Math.floor((R + codes[a] * s) / 256) * width + Math.floor((C + codes[a + 1] * s) / 256)];
      const second = gray[Math.floor((R + codes[a + 2] * s) / 256) * width + Math.floor((C + codes[a + 3] * s) / 256)];
      k = first <= second ? 2 * k + 1 : 2 * k;
    }
    o += leaves[t * nLeaves + k - nLeaves];
    if (o <= thresholds[t]) return -1;
  }
  return o - thresholds[trees - 1];
}

/** A window that scores over 0 (AT-34), or a cluster of them (AT-35): its center, its size and its score. */
export interface Detection {
  row: number;
  col: number;
  size: number;
  score: number;
}

/** AT-34: the window sizes, 20 and then each 1.1 times the one before, while 1000 or less. */
export function windowSizes(): number[] {
  const sizes: number[] = [];
  for (let s = 20; s <= 1000; s *= 1.1) sizes.push(s);
  return sizes;
}

/**
 * AT-34: every window that scores over 0, in the order of the scan: sizes rising, then rows, then columns. For each
 * size the step is ⌊max(0.1 · s, 1)⌋ and the margin ⌊s / 2 + 1⌋; the centers run from the margin to the side less
 * the margin.
 */
export function detections(cascade: Cascade, picture: GrayPicture): Detection[] {
  const found: Detection[] = [];
  for (const s of windowSizes()) {
    const step = Math.floor(Math.max(0.1 * s, 1)), margin = Math.floor(s / 2 + 1);
    for (let r = margin; r <= picture.height - margin; r += step) {
      for (let c = margin; c <= picture.width - margin; c += step) {
        const score = windowScore(cascade, picture, r, c, s);
        if (score > 0) found.push({ row: r, col: c, size: s, score });
      }
    }
  }
  return found;
}

/** AT-35: the area two square windows share over the area they cover together. */
export function overlap(a: Detection, b: Detection): number {
  const along = (x: number, s: number, y: number, t: number) => Math.max(0, Math.min(x + s / 2, y + t / 2) - Math.max(x - s / 2, y - t / 2));
  const shared = along(a.row, a.size, b.row, b.size) * along(a.col, a.size, b.col, b.size);
  return shared / (a.size * a.size + b.size * b.size - shared);
}

/**
 * AT-35: the detections by score, highest first, ties in the order of the scan. Each not yet in a cluster starts
 * one, which every later one not yet in a cluster joins if it overlaps the first by over 0.2. A cluster's center
 * and size are its detections' averages, and its score their sum.
 */
export function clusters(found: readonly Detection[]): Detection[] {
  const order = found.map((d, k) => ({ d, k })).sort((x, y) => y.d.score - x.d.score || x.k - y.k).map((x) => x.d);
  const taken = new Uint8Array(order.length);
  const out: Detection[] = [];
  for (let i = 0; i < order.length; i++) {
    if (taken[i]) continue;
    taken[i] = 1;
    const first = order[i];
    let row = first.row, col = first.col, size = first.size, score = first.score, n = 1;
    for (let j = i + 1; j < order.length; j++) {
      if (taken[j] || !(overlap(first, order[j]) > 0.2)) continue;
      taken[j] = 1;
      row += order[j].row;
      col += order[j].col;
      size += order[j].size;
      score += order[j].score;
      n++;
    }
    out.push({ row: row / n, col: col / n, size: size / n, score });
  }
  return out;
}

/** AT-36: a cluster scoring this or more is a face. */
export const FACE_SCORE = 20;
/** AT-36: a face's area is the square of this times its size, and a block in it weighs FACE_WEIGHT. */
export const FACE_AREA = 1.5;
export const FACE_WEIGHT = 5;

/** AT-34 to AT-36: the clusters of a photo's working picture, and its faces among them. */
export function findFaces(cascade: Cascade, picture: WorkingPicture): { clusters: Detection[]; faces: Detection[] } {
  const all = clusters(detections(cascade, grayOf(picture)));
  return { clusters: all, faces: all.filter((c) => c.score >= FACE_SCORE) };
}

/**
 * AT-36: each block's weight: 5 if its center, at column x + 0.5 and row y + 0.5, lies in a face's area, edges
 * included, else 1.
 */
export function faceWeights(picture: WorkingPicture, faces: readonly Detection[]): Float64Array {
  const weights = new Float64Array(picture.width * picture.height).fill(1);
  for (const f of faces) {
    const half = (FACE_AREA * f.size) / 2;
    for (let y = 0; y < picture.height; y++) {
      if (!(y + 0.5 >= f.row - half && y + 0.5 <= f.row + half)) continue;
      for (let x = 0; x < picture.width; x++) if (x + 0.5 >= f.col - half && x + 0.5 <= f.col + half) weights[y * picture.width + x] = FACE_WEIGHT;
    }
  }
  return weights;
}
