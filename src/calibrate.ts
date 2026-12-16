// Reading a photo of the calibration strip, FC-30 to FC-40, with FC-38 (a)
// refusing only true clipping and warning close to it. The photo becomes linear luminance (FC-30). Four clicked corners
// give a perspective map from the strip's own x and z, in mm, to the
// photo (FC-31, FC-32). The photo itself shows which long side is the foot
// and which end is thin (FC-33). Each step's measuring box is then compared
// with the clear screen on both sides of the strip (FC-34 to FC-36), and the
// reading is checked before it can become a profile (FC-38, FC-40).

import { dec, enc } from './photo.js';
import type { Rgba8 } from './png.js';
import { Refusal } from './refusal.js';
import { STEP_WIDTH, STRIP_HEIGHT, STRIP_LENGTH, STRIP_STEPS, stepThickness } from './strip.js';

export type Pt = [number, number];

/** FC-30: the photo as linear luminance, with what FC-38 (a) needs per pixel. */
export interface StripPhoto {
  width: number;
  height: number;
  /** I-03 luminance of each pixel, rows from the top. */
  y: Float32Array;
  /** The largest of the pixel's red, green and blue values, 0 to 255. */
  peak: Uint8Array;
  /** Source pixels per photo pixel along each side: 1, or more when FC-30 scaled the photo down. */
  scale: number;
  /** CO-61: R, G and B in linear light, over white, three per pixel; only for a colour strip. */
  rgb?: Float32Array;
  /** CO-61, FC-38 (a) per channel: each channel's 8-bit value, three per pixel; only for a colour strip. */
  rgb8?: Uint8Array;
}

/** FC-30: a photo larger than this on either side is first scaled down to it. */
export const LONGEST_SIDE = 4000;
/** FC-35: a box needs at least this many pixel centres inside it. */
export const MIN_BOX_PIXELS = 50;

const DEC8 = Float64Array.from({ length: 256 }, (_, q) => dec(q / 255));

/**
 * FC-30, I-03: luminance per pixel, with transparent pixels over white, scaled
 * down in linear light if too large. With `colour`, each channel is kept too
 * (CO-61).
 */
export function stripPhoto(image: Rgba8, colour = false): StripPhoto {
  const { width, height, data } = image;
  if (Math.max(width, height) > LONGEST_SIDE) return scaledDown(image, colour);
  const y = new Float32Array(width * height);
  const peak = new Uint8Array(width * height);
  const rgb = colour ? new Float32Array(3 * width * height) : undefined;
  const rgb8 = colour ? new Uint8Array(3 * width * height) : undefined;
  for (let p = 0, o = 0; p < y.length; p++, o += 4) {
    const a = data[o + 3] / 255;
    y[p] = a * (0.2126 * DEC8[data[o]] + 0.7152 * DEC8[data[o + 1]] + 0.0722 * DEC8[data[o + 2]]) + (1 - a);
    peak[p] = Math.max(data[o], data[o + 1], data[o + 2]);
    if (rgb && rgb8) {
      for (let c = 0; c < 3; c++) {
        rgb[3 * p + c] = a * DEC8[data[o + c]] + (1 - a);
        rgb8[3 * p + c] = data[o + c];
      }
    }
  }
  return rgb ? { width, height, y, peak, scale: 1, rgb, rgb8 } : { width, height, y, peak, scale: 1 };
}

/** For each output pixel along one side, the source pixels it covers and how much of each. LB-10 scales the kept copy with it too. */
export function coverage(source: number, out: number): { from: number; weights: Float64Array; total: number }[] {
  const step = source / out;
  const list: { from: number; weights: Float64Array; total: number }[] = [];
  for (let i = 0; i < out; i++) {
    const a = i * step;
    const b = Math.min(source, (i + 1) * step);
    const k0 = Math.floor(a);
    const k1 = Math.min(source - 1, Math.ceil(b) - 1);
    const weights = new Float64Array(k1 - k0 + 1);
    let total = 0;
    for (let k = k0; k <= k1; k++) {
      weights[k - k0] = Math.min(b, k + 1) - Math.max(a, k);
      total += weights[k - k0];
    }
    list.push({ from: k0, weights, total });
  }
  return list;
}

/** FC-30: the longer side becomes 4,000 pixels; each new pixel is the area-weighted mean of the old ones, in linear light. */
function scaledDown(image: Rgba8, colour = false): StripPhoto {
  const { width: w, height: h, data } = image;
  const scale = Math.max(w, h) / LONGEST_SIDE;
  const W = Math.max(1, Math.round(w / scale));
  const H = Math.max(1, Math.round(h / scale));
  const cols = coverage(w, W);
  const rows = coverage(h, H);
  const y = new Float32Array(W * H);
  const peak = new Uint8Array(W * H);
  const rgb = colour ? new Float32Array(3 * W * H) : undefined;
  const rgb8 = colour ? new Uint8Array(3 * W * H) : undefined;
  const line = new Float64Array(3 * w); // one source row in linear light, over white
  const sum = new Float64Array(3 * W);
  for (let j = 0; j < H; j++) {
    sum.fill(0);
    const row = rows[j];
    for (let r = 0; r < row.weights.length; r++) {
      const wr = row.weights[r];
      const base = 4 * (row.from + r) * w;
      for (let i = 0; i < w; i++) {
        const o = base + 4 * i;
        const a = data[o + 3] / 255;
        line[3 * i] = a * DEC8[data[o]] + (1 - a);
        line[3 * i + 1] = a * DEC8[data[o + 1]] + (1 - a);
        line[3 * i + 2] = a * DEC8[data[o + 2]] + (1 - a);
      }
      for (let i = 0; i < W; i++) {
        const col = cols[i];
        for (let k = 0; k < col.weights.length; k++) {
          const wk = wr * col.weights[k];
          const s = 3 * (col.from + k);
          sum[3 * i] += wk * line[s];
          sum[3 * i + 1] += wk * line[s + 1];
          sum[3 * i + 2] += wk * line[s + 2];
        }
      }
    }
    for (let i = 0; i < W; i++) {
      const area = row.total * cols[i].total;
      const r = sum[3 * i] / area, g = sum[3 * i + 1] / area, b = sum[3 * i + 2] / area;
      y[j * W + i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      peak[j * W + i] = Math.round(255 * enc(Math.min(1, Math.max(r, g, b))));
      if (rgb && rgb8) {
        const p = j * W + i;
        [r, g, b].forEach((v, c) => {
          rgb[3 * p + c] = v;
          rgb8[3 * p + c] = Math.round(255 * enc(Math.min(1, v)));
        });
      }
    }
  }
  return rgb ? { width: W, height: H, y, peak, scale, rgb, rgb8 } : { width: W, height: H, y, peak, scale };
}

// ---- The perspective map (FC-32), as a 3 × 3 matrix in row order: (u w, v w, w) = M · (x, z, 1).

export type Homography = readonly number[];

export function applyHomography(m: Homography, x: number, z: number): Pt {
  const w = m[6] * x + m[7] * z + m[8];
  return [(m[0] * x + m[1] * z + m[2]) / w, (m[3] * x + m[4] * z + m[5]) / w];
}

function multiply(a: Homography, b: Homography): number[] {
  const c = new Array<number>(9).fill(0);
  for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) for (let s = 0; s < 3; s++) c[3 * r + s] += a[3 * r + k] * b[3 * k + s];
  return c;
}

export function invert(m: Homography): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/** A similarity that moves the points' centre to the origin and their mean distance from it to √2, for a well-conditioned fit. */
function normaliser(points: readonly Pt[]): number[] {
  const cx = points.reduce((s, p) => s + p[0], 0) / points.length;
  const cy = points.reduce((s, p) => s + p[1], 0) / points.length;
  const spread = points.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy), 0) / points.length;
  const k = Math.SQRT2 / spread;
  return [k, 0, -k * cx, 0, k, -k * cy, 0, 0, 1];
}

/** Solves a · h = b by elimination with partial pivoting; null when the system is singular. */
function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, r) => [...row, b[r]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = col + 1; r < n; r++) {
      const f = m[r][col] / m[col][col];
      for (let k = col; k <= n; k++) m[r][k] -= f * m[col][k];
    }
  }
  const h = new Array<number>(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = m[r][n];
    for (let k = r + 1; k < n; k++) s -= m[r][k] * h[k];
    h[r] = s / m[r][r];
  }
  return h;
}

/** FC-32: the homography that takes each of four `from` points to its `to` point. */
export function fitHomography(from: readonly Pt[], to: readonly Pt[]): Homography {
  const nf = normaliser(from);
  const nt = normaliser(to);
  const a: number[][] = [];
  const b: number[] = [];
  for (let k = 0; k < 4; k++) {
    const [x, z] = applyHomography(nf, from[k][0], from[k][1]);
    const [u, v] = applyHomography(nt, to[k][0], to[k][1]);
    a.push([x, z, 1, 0, 0, 0, -u * x, -u * z]);
    b.push(u);
    a.push([0, 0, 0, x, z, 1, -v * x, -v * z]);
    b.push(v);
  }
  const h = solve(a, b);
  if (!h) throw new Refusal('FC-32', 'the corners do not fix a perspective map; click the four outer corners of the strip again');
  return multiply(invert(nt), multiply([...h, 1], nf));
}

// ---- The corners (FC-31) and the boxes (FC-33, FC-34).

/**
 * FC-31: the four clicked corners in order round their centre, the two
 * longer sides first and third (q0–q1 and q2–q3). Refused unless they form
 * a convex four-sided shape.
 */
export function orderCorners(clicks: readonly Pt[]): [Pt, Pt, Pt, Pt] {
  if (clicks.length !== 4) throw new Refusal('FC-31', `the strip has four outer corners; ${clicks.length} were given`);
  const cx = (clicks[0][0] + clicks[1][0] + clicks[2][0] + clicks[3][0]) / 4;
  const cy = (clicks[0][1] + clicks[1][1] + clicks[2][1] + clicks[3][1]) / 4;
  const q = [...clicks]
    .map((p) => [p[0], p[1]] as Pt)
    .sort((p, r) => Math.atan2(p[1] - cy, p[0] - cx) - Math.atan2(r[1] - cy, r[0] - cx));
  const side = (k: number) => Math.hypot(q[(k + 1) % 4][0] - q[k][0], q[(k + 1) % 4][1] - q[k][1]);
  const longest = Math.max(side(0), side(1), side(2), side(3));
  let turn = 0;
  for (let k = 0; k < 4; k++) {
    const a = q[k], b = q[(k + 1) % 4], c = q[(k + 2) % 4];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const s = Math.abs(cross) <= 1e-6 * longest * longest ? 0 : Math.sign(cross);
    if (s === 0 || (turn !== 0 && s !== turn)) {
      throw new Refusal('FC-31', 'the four corners do not form a convex four-sided shape; click the outer corners of the strip again');
    }
    turn = s;
  }
  return side(0) + side(2) >= side(1) + side(3) ? [q[0], q[1], q[2], q[3]] : [q[1], q[2], q[3], q[0]];
}

export type BoxKind = 'measure' | 'A' | 'B';

/** A box in the strip's own x and z, in mm (FC-34). */
export interface BoxSpec {
  step: number;
  kind: BoxKind;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** FC-34: step n's measuring box and its reference boxes A (beyond the free edge) and B (beyond the foot). */
export function stepBoxes(n: number): BoxSpec[] {
  const x0 = STEP_WIDTH * (n - 1) + 2;
  const x1 = STEP_WIDTH * n - 2;
  return [
    { step: n, kind: 'measure', x0, x1, z0: 9, z1: 21 },
    { step: n, kind: 'A', x0, x1, z0: 28, z1: 33 },
    { step: n, kind: 'B', x0, x1, z0: -8, z1: -3 },
  ];
}

/** FC-36: the reference boxes' centres, z = 30.5 for A and z = −5.5 for B, and the measuring line z = 15. */
export const REFERENCE_WEIGHT = (15 - -5.5) / (30.5 - -5.5); // 20.5 / 36

export interface BoxValue {
  /** The box's corners in the photo, in the order (x0, z0), (x1, z0), (x1, z1), (x0, z1). */
  corners: Pt[];
  /** FC-35: the mean Y of the pixels whose centres fall inside the box. */
  mean: number;
  pixels: number;
  /** FC-38 (a): pixels with a channel value of 255, clipped. */
  clipped: number;
  /** FC-38's warning: pixels with a channel value of 250 or more, close to clipping. */
  nearClipped: number;
}

/** FC-35: the mean luminance of the photo pixels whose centres fall inside a box given in strip mm. */
export function boxValue(photo: StripPhoto, map: Homography, back: Homography, x0: number, x1: number, z0: number, z1: number): BoxValue {
  const strip: Pt[] = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  const corners = strip.map(([x, z]) => applyHomography(map, x, z));
  // A box that reaches behind the camera's horizon cannot be in the photo.
  if (strip.some(([x, z]) => map[6] * x + map[7] * z + map[8] <= 0)) return { corners, mean: NaN, pixels: 0, clipped: 0, nearClipped: 0 };
  const us = corners.map((c) => c[0]);
  const vs = corners.map((c) => c[1]);
  const i0 = Math.max(0, Math.floor(Math.min(...us) - 0.5));
  const i1 = Math.min(photo.width - 1, Math.ceil(Math.max(...us) - 0.5));
  const j0 = Math.max(0, Math.floor(Math.min(...vs) - 0.5));
  const j1 = Math.min(photo.height - 1, Math.ceil(Math.max(...vs) - 0.5));
  let sum = 0, pixels = 0, clipped = 0, nearClipped = 0;
  for (let j = j0; j <= j1; j++) {
    const v = j + 0.5;
    for (let i = i0; i <= i1; i++) {
      const u = i + 0.5;
      const w = back[6] * u + back[7] * v + back[8];
      const x = (back[0] * u + back[1] * v + back[2]) / w;
      if (x < x0 || x > x1) continue;
      const z = (back[3] * u + back[4] * v + back[5]) / w;
      if (z < z0 || z > z1) continue;
      const p = j * photo.width + i;
      sum += photo.y[p];
      pixels++;
      if (photo.peak[p] === 255) clipped++;
      if (photo.peak[p] >= 250) nearClipped++;
    }
  }
  return { corners, mean: pixels > 0 ? sum / pixels : NaN, pixels, clipped, nearClipped };
}

// ---- The reading (FC-33 to FC-38) and the measured profile (FC-40).

export interface StripBox extends BoxSpec, BoxValue {}

export interface StepReading {
  step: number;
  /** FC-11: the step's thickness, 0.4 · n mm. */
  t: number;
  /** FC-36: the measuring box's value, the two reference boxes' values, the reference R_n and T_n = Y_M / R_n. */
  yM: number;
  yA: number;
  yB: number;
  reference: number;
  T: number;
  /** FC-38: false for a step left out of a flattened tail. */
  kept: boolean;
}

/** The rule a reading is refused under: FC-35, a case of FC-38, or I-15. */
export type RefusalCase = 'FC-35' | 'a' | 'b' | 'c' | 'd' | 'I-15';

export interface StripReading {
  /** Where the strip's corners (0, 0), (120, 0), (120, 25) and (0, 25) are in the photo, after FC-33. */
  corners: [Pt, Pt, Pt, Pt];
  /** FC-37: all 36 boxes, step by step: measuring box, A, B. */
  boxes: StripBox[];
  steps: StepReading[];
  /** FC-39: the side used alone, because the other is covered; null when both are used. */
  side: 'A' | 'B' | null;
  /** FC-35 and FC-38: every reason the reading is refused. Empty when it is accepted. */
  refusals: string[];
  /** What each refusal is refused under, in the same order (LB-12, LB-41 (e) leave out FC-38 (a)). */
  cases: RefusalCase[];
  /** FC-38 and FC-39: the side used alone, a flattened tail left out, the thickest step under 0.01, the screen close to clipping. */
  warnings: string[];
  /** FC-40: the pairs (0.4 · n, T_n) of the steps kept, T to 6 decimals (FC-43), when the reading is accepted. */
  points: [number, number][] | null;
}

/** FC-39: a side is covered when, for more than half of the steps, its box is under half of the other side's. */
export function coveredSide(steps: readonly Pick<StepReading, 'yA' | 'yB'>[]): 'A' | 'B' | null {
  const under = (side: 'A' | 'B') => steps.filter((s) => (side === 'A' ? s.yA < 0.5 * s.yB : s.yB < 0.5 * s.yA)).length;
  if (under('A') > steps.length / 2) return 'A';
  if (under('B') > steps.length / 2) return 'B';
  return null;
}

/**
 * FC-38 (c): each step must be darker than the one before, except for a
 * flattened tail. If T first fails to fall at step n, no later step falls below
 * T_(n − 1), and at least 6 steps come before n, steps n to 12 are left out:
 * `kept` is n − 1. Otherwise `fails` lists every step not darker than the one
 * before. With T falling throughout, every step is kept.
 */
export function flattenedTail(T: readonly number[]): { kept: number } | { fails: number[] } {
  const rise = T.findIndex((t, k) => k > 0 && !(t < T[k - 1]));
  if (rise < 0) return { kept: T.length };
  if (rise >= 6 && T.slice(rise).every((t) => !(t < T[rise - 1]))) return { kept: rise };
  return { fails: T.flatMap((t, k) => (k > 0 && !(t < T[k - 1]) ? [k + 1] : [])) };
}

/** Where each reference side lies, for the page's messages. */
const SIDE_PLACE = { A: 'beyond the steps\' free edge', B: 'beyond the foot' } as const;

const round6 = (x: number) => Number(x.toFixed(6));
const pct = (x: number) => `${(100 * x).toFixed(1)}%`;

/** FC-31 to FC-38: reads the strip's twelve steps from a photo and four clicked corners in it (photo pixels). */
export function readStrip(photo: StripPhoto, clicks: readonly Pt[]): StripReading {
  const q = orderCorners(clicks);
  const strip: Pt[] = [[0, 0], [STRIP_LENGTH, 0], [STRIP_LENGTH, STRIP_HEIGHT], [0, STRIP_HEIGHT]];
  const refusals: string[] = [];
  const cases: RefusalCase[] = [];
  const refuse = (under: RefusalCase, text: string) => {
    refusals.push(text);
    cases.push(under);
  };
  const tooFew = (what: string, box: BoxValue) => {
    if (box.pixels < MIN_BOX_PIXELS) refuse('FC-35', `FC-35: ${what} holds ${box.pixels} pixels, under ${MIN_BOX_PIXELS}: it falls outside the photo, or the camera was too far away`);
  };
  // FC-32: the strip's corners (0, 0), (120, 0), (120, 25), (0, 25) go to q[order[0..3]].
  let order = [0, 1, 2, 3];
  let map = fitHomography(strip, order.map((k) => q[k]));
  let back = invert(map);
  // FC-33: the foot lies on the long side whose band 1 to 4 mm inside it is darker.
  const nearFirst = boxValue(photo, map, back, 10, 110, 1, 4);
  const nearSecond = boxValue(photo, map, back, 10, 110, STRIP_HEIGHT - 4, STRIP_HEIGHT - 1);
  tooFew('the band along one long side', nearFirst);
  tooFew('the band along the other long side', nearSecond);
  if (nearSecond.mean < nearFirst.mean) {
    order = [2, 3, 0, 1];
    map = fitHomography(strip, order.map((k) => q[k]));
    back = invert(map);
  }
  // FC-33: the thin end is the end whose measuring box is brighter.
  const [first] = stepBoxes(1);
  const [last] = stepBoxes(STRIP_STEPS);
  const atStart = boxValue(photo, map, back, first.x0, first.x1, first.z0, first.z1);
  const atEnd = boxValue(photo, map, back, last.x0, last.x1, last.z0, last.z1);
  if (atEnd.mean > atStart.mean) {
    order = [order[1], order[0], order[3], order[2]];
    map = fitHomography(strip, order.map((k) => q[k]));
    back = invert(map);
  }
  const corners = strip.map(([x, z]) => applyHomography(map, x, z)) as [Pt, Pt, Pt, Pt];

  // FC-34 to FC-36.
  const boxes: StripBox[] = [];
  const steps: StepReading[] = [];
  for (let n = 1; n <= STRIP_STEPS; n++) {
    const [m, a, b] = stepBoxes(n).map((spec) => {
      const value = boxValue(photo, map, back, spec.x0, spec.x1, spec.z0, spec.z1);
      boxes.push({ ...spec, ...value });
      tooFew(spec.kind === 'measure' ? `step ${n}'s measuring box` : `step ${n}'s reference box ${spec.kind}`, value);
      return value;
    });
    const reference = b.mean + (a.mean - b.mean) * REFERENCE_WEIGHT;
    steps.push({ step: n, t: stepThickness(n), yM: m.mean, yA: a.mean, yB: b.mean, reference, T: m.mean / reference, kept: true });
  }
  const warnings: string[] = [];
  // FC-39, FC-36: with one side covered, each step's reference is the other side's box alone.
  const covered = coveredSide(steps);
  const side = covered === 'A' ? 'B' : covered === 'B' ? 'A' : null;
  if (covered && side) {
    for (const s of steps) {
      s.reference = side === 'A' ? s.yA : s.yB;
      s.T = s.yM / s.reference;
    }
    const count = steps.filter((s) => (covered === 'A' ? s.yA < 0.5 * s.yB : s.yB < 0.5 * s.yA)).length;
    warnings.push(
      `FC-39: the clear screen ${SIDE_PLACE[covered]} (side ${covered}) is covered: its boxes are under half as bright as side ${side}'s at ${count} of ${STRIP_STEPS} steps, ` +
        `as when a hand holds the foot or the strip's edge is off the white area. The reading uses side ${side}, ${SIDE_PLACE[side]}, alone.`,
    );
  }
  let nearClipping: string | null = null;
  if (refusals.length === 0) {
    // FC-38 (a): the screen clips in a reference box: more than 1% of its pixels at 255.
    const references = boxes.filter((box) => box.kind !== 'measure');
    const clipping = references.filter((box) => box.clipped > 0.01 * box.pixels);
    if (clipping.length > 0) {
      const worst = clipping.reduce((w, box) => (box.clipped / box.pixels > w.clipped / w.pixels ? box : w));
      refuse(
        'a',
        `FC-38: the screen is clipped in the photo. In ${clipping.length} reference ${clipping.length === 1 ? 'box' : 'boxes'}, more than 1% of the pixels have a channel value of 255 ` +
          `(the most, ${pct(worst.clipped / worst.pixels)}, in box ${worst.kind} of step ${worst.step}). Lower the exposure and take the photo again.`,
      );
    } else {
      // FC-38's warning: no box clips, but in one more than 1% of the pixels are at 250 or more.
      const close = references.filter((box) => box.nearClipped > 0.01 * box.pixels);
      if (close.length > 0) {
        const worst = close.reduce((w, box) => (box.nearClipped / box.pixels > w.nearClipped / w.pixels ? box : w));
        nearClipping =
          `FC-38: the screen is close to clipping in the photo. In ${close.length} reference ${close.length === 1 ? 'box' : 'boxes'}, more than 1% of the pixels have a channel value of 250 or more ` +
          `(the most, ${pct(worst.nearClipped / worst.pixels)}, in box ${worst.kind} of step ${worst.step}), so the values may read slightly high.`;
      }
    }
    // FC-38 (c), with its exception for a flattened tail.
    const tail = flattenedTail(steps.map((s) => s.T));
    if ('fails' in tail) {
      for (const n of tail.fails) {
        const s = steps[n - 1], prev = steps[n - 2];
        refuse('c', `FC-38: step ${s.step} is not darker than step ${prev.step} (T ${s.T.toFixed(4)} against ${prev.T.toFixed(4)}). Check the corners and stray light.`);
      }
    } else if (tail.kept < STRIP_STEPS) {
      for (const s of steps.slice(tail.kept)) s.kept = false;
      warnings.push(
        `FC-38: steps ${tail.kept + 1} to ${STRIP_STEPS} are left out, because none is darker than step ${tail.kept}: glare from the screen flattened the thickest steps. ` +
          `The profile uses steps 1 to ${tail.kept}. A smaller white area or a lower brightness in the White window may keep them next time.`,
      );
    }
    const kept = steps.filter((s) => s.kept);
    for (const s of kept) {
      // FC-38 (b): a step as bright as the clear screen.
      if (s.T >= 1) refuse('b', `FC-38: step ${s.step} is as bright as the clear screen (T ${s.T.toFixed(3)}).`);
    }
    if (!covered) {
      for (const s of kept) {
        // FC-38 (d): with no side covered (FC-39), the two reference boxes disagree.
        const larger = Math.max(s.yA, s.yB);
        if (Math.abs(s.yA - s.yB) > 0.3 * larger) {
          refuse('d', `FC-38: for step ${s.step}, reference boxes A and B differ by ${pct(Math.abs(s.yA - s.yB) / larger)} of the larger (Y ${s.yA.toFixed(4)} and ${s.yB.toFixed(4)}). A reference box may lie off the clear screen.`);
        }
      }
    }
    // I-15: a stored profile's T lies over 0, which FC-40 needs once T is written to 6 decimals.
    for (const s of kept) {
      if (round6(s.T) <= 0) refuse('I-15', `I-15: step ${s.step} lets no light through in the photo (T ${s.T.toExponential(2)}). Raise the exposure and take the photo again.`);
    }
    const thickest = kept[kept.length - 1];
    if (refusals.length === 0 && thickest.T < 0.01) {
      warnings.push(`FC-38: T for step ${thickest.step} is ${thickest.T.toFixed(4)}, under 0.01: the thickest steps let very little light through. The reading is still accepted.`);
    }
  }
  if (nearClipping) warnings.push(refusals.length === 0 ? `${nearClipping} The reading is still accepted.` : nearClipping);
  // FC-40: the steps kept.
  const points = refusals.length === 0 ? steps.filter((s) => s.kept).map((s) => [s.t, round6(s.T)] as [number, number]) : null;
  return { corners, boxes, steps, side, refusals, cases, warnings, points };
}
