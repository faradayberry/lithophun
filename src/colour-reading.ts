// Reading a photo of the colour strip (CO-61,
// CO-62): FC-30 to FC-38 with CO-61's changes, and FC-38 (a) and its warning
// close to clipping per channel. There is
// no foot; the strip spans y from 0 to 20 and its boxes are symmetric, so
// either long side may be y = 0. Each of R, G and B in linear light is
// measured on its own, and a straight line in ln T against thickness gives
// each channel's profile.

import { applyHomography, fitHomography, invert, MIN_BOX_PIXELS, orderCorners, type Homography, type Pt, type StripPhoto } from './calibrate.js';
import { Refusal } from './refusal.js';
import { roundedChannels, type Channels } from './colour.js';
import { COLOUR_STEP_WIDTH, COLOUR_STRIP_DEPTH, COLOUR_STRIP_STEPS } from './colour-strip.js';

export type ColourBoxKind = 'measure' | 'A' | 'B';

/** A box in the strip's own x and y, in mm. */
export interface ColourBoxSpec {
  step: number;
  kind: ColourBoxKind;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** CO-61, with FC-34's widths: step n's measuring box (y 4 to 16) and its reference boxes A (y 23 to 28) and B (y −8 to −3). */
export function colourStepBoxes(n: number): ColourBoxSpec[] {
  const x0 = COLOUR_STEP_WIDTH * (n - 1) + 2;
  const x1 = COLOUR_STEP_WIDTH * n - 2;
  return [
    { step: n, kind: 'measure', x0, x1, y0: 4, y1: 16 },
    { step: n, kind: 'A', x0, x1, y0: 23, y1: 28 },
    { step: n, kind: 'B', x0, x1, y0: -8, y1: -3 },
  ];
}

export interface ColourBoxValue {
  /** The box's corners in the photo, in the order (x0, y0), (x1, y0), (x1, y1), (x0, y1). */
  corners: Pt[];
  /** FC-35: the mean of each channel, and of Y, over the pixels whose centres fall inside the box. */
  mean: [number, number, number];
  meanY: number;
  pixels: number;
  /** FC-38 (a) per channel: pixels whose channel value is 255, clipped. */
  clipped: [number, number, number];
  /** FC-38's warning per channel: pixels whose channel value is 250 or more, close to clipping. */
  nearClipped: [number, number, number];
}

/** FC-35 per channel: the photo pixels whose centres fall inside a box given in strip mm. */
export function colourBoxValue(photo: StripPhoto, map: Homography, back: Homography, x0: number, x1: number, y0: number, y1: number): ColourBoxValue {
  const strip: Pt[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const corners = strip.map(([x, y]) => applyHomography(map, x, y));
  const empty: ColourBoxValue = { corners, mean: [NaN, NaN, NaN], meanY: NaN, pixels: 0, clipped: [0, 0, 0], nearClipped: [0, 0, 0] };
  if (!photo.rgb || !photo.rgb8) throw new Error('a color strip photo keeps its three channels');
  if (strip.some(([x, y]) => map[6] * x + map[7] * y + map[8] <= 0)) return empty;
  const us = corners.map((c) => c[0]);
  const vs = corners.map((c) => c[1]);
  const i0 = Math.max(0, Math.floor(Math.min(...us) - 0.5));
  const i1 = Math.min(photo.width - 1, Math.ceil(Math.max(...us) - 0.5));
  const j0 = Math.max(0, Math.floor(Math.min(...vs) - 0.5));
  const j1 = Math.min(photo.height - 1, Math.ceil(Math.max(...vs) - 0.5));
  const sum = [0, 0, 0];
  const clipped: [number, number, number] = [0, 0, 0];
  const nearClipped: [number, number, number] = [0, 0, 0];
  let sumY = 0, pixels = 0;
  for (let j = j0; j <= j1; j++) {
    const v = j + 0.5;
    for (let i = i0; i <= i1; i++) {
      const u = i + 0.5;
      const w = back[6] * u + back[7] * v + back[8];
      const x = (back[0] * u + back[1] * v + back[2]) / w;
      if (x < x0 || x > x1) continue;
      const y = (back[3] * u + back[4] * v + back[5]) / w;
      if (y < y0 || y > y1) continue;
      const p = j * photo.width + i;
      for (let c = 0; c < 3; c++) {
        sum[c] += photo.rgb[3 * p + c];
        const value = photo.rgb8[3 * p + c];
        if (value === 255) clipped[c]++;
        if (value >= 250) nearClipped[c]++;
      }
      sumY += photo.y[p];
      pixels++;
    }
  }
  if (pixels === 0) return empty;
  return { corners, mean: [sum[0] / pixels, sum[1] / pixels, sum[2] / pixels], meanY: sumY / pixels, pixels, clipped, nearClipped };
}

export interface ColourStripBox extends ColourBoxSpec, ColourBoxValue {}

export interface ColourStepReading {
  step: number;
  /** CO-60: n layers of h. */
  t: number;
  /** CO-61: T_n,c = Y_M,c / R_n,c for R, G and B, with R_n,c the mean of the two reference boxes. */
  T: [number, number, number];
}

/** CO-62: one channel's fit. */
export interface ChannelFit {
  /** A_c, capped at 1, and k_c, at least 0.001 per mm. */
  A: number;
  k: number;
  /** The steps the fit used, and its root-mean-square error in ln T. */
  steps: number[];
  rms: number;
}

export interface ColourStripReading {
  /** Where the strip's corners (0, 0), (120, 0), (120, 20) and (0, 20) are in the photo. */
  corners: [Pt, Pt, Pt, Pt];
  /** All 36 boxes, step by step: measuring box, A, B. */
  boxes: ColourStripBox[];
  steps: ColourStepReading[];
  /** CO-62's fits, R, G and B, when every channel has enough steps. */
  fits: [ChannelFit, ChannelFit, ChannelFit] | null;
  refusals: string[];
  warnings: string[];
  /** CO-62, CO-63: the channels, each the two points (0, A_c) and (1, A_c · e^(−k_c)), when the reading is accepted. */
  channels: Channels | null;
}

const CHANNELS = ['R', 'G', 'B'] as const;
/** "an R value", "a G value", "a B value". */
const VALUE = ['an R value', 'a G value', 'a B value'] as const;
const pct = (x: number) => `${(100 * x).toFixed(1)}%`;

/**
 * CO-62: a straight line fitted to ln T against thickness by least squares,
 * over the points given. Returns ln A and k with ln T = ln A − k · t, and the
 * root-mean-square error in ln T.
 */
export function fitLogLine(points: readonly (readonly [number, number])[]): { logA: number; k: number; rms: number } {
  const n = points.length;
  let st = 0, sy = 0;
  for (const [t, T] of points) {
    st += t;
    sy += Math.log(T);
  }
  const mt = st / n, my = sy / n;
  let stt = 0, sty = 0;
  for (const [t, T] of points) {
    stt += (t - mt) * (t - mt);
    sty += (t - mt) * (Math.log(T) - my);
  }
  const slope = stt > 0 ? sty / stt : 0;
  const logA = my - slope * mt;
  let sse = 0;
  for (const [t, T] of points) sse += (Math.log(T) - (logA + slope * t)) ** 2;
  return { logA, k: -slope, rms: Math.sqrt(sse / n) };
}

/** CO-61, CO-62: reads the colour strip's twelve steps from a photo (kept with its channels) and four clicked corners. */
export function readColourStrip(photo: StripPhoto, clicks: readonly Pt[], h: number): ColourStripReading {
  if (!(h >= 0.04 && h <= 0.4)) throw new Refusal('CO-09', `layer height ${h} is outside 0.04 to 0.4`);
  const q = orderCorners(clicks); // FC-31
  const L = COLOUR_STEP_WIDTH * COLOUR_STRIP_STEPS, D = COLOUR_STRIP_DEPTH;
  const strip: Pt[] = [[0, 0], [L, 0], [L, D], [0, D]];
  const refusals: string[] = [];
  const tooFew = (what: string, box: ColourBoxValue) => {
    if (box.pixels < MIN_BOX_PIXELS) refusals.push(`FC-35: ${what} holds ${box.pixels} pixels, under ${MIN_BOX_PIXELS}: it falls outside the photo, or the camera was too far away`);
  };
  // FC-32 with CO-61: either long side may be y = 0; the thin end is the end whose end measuring box is brighter in Y.
  let order = [0, 1, 2, 3];
  let map = fitHomography(strip, order.map((k) => q[k]));
  let back = invert(map);
  const [first] = colourStepBoxes(1);
  const [last] = colourStepBoxes(COLOUR_STRIP_STEPS);
  const atStart = colourBoxValue(photo, map, back, first.x0, first.x1, first.y0, first.y1);
  const atEnd = colourBoxValue(photo, map, back, last.x0, last.x1, last.y0, last.y1);
  if (atEnd.meanY > atStart.meanY) {
    order = [order[1], order[0], order[3], order[2]];
    map = fitHomography(strip, order.map((k) => q[k]));
    back = invert(map);
  }
  const corners = strip.map(([x, y]) => applyHomography(map, x, y)) as [Pt, Pt, Pt, Pt];

  const boxes: ColourStripBox[] = [];
  const steps: ColourStepReading[] = [];
  const refs: { a: [number, number, number]; b: [number, number, number] }[] = [];
  for (let n = 1; n <= COLOUR_STRIP_STEPS; n++) {
    const [m, a, b] = colourStepBoxes(n).map((spec) => {
      const value = colourBoxValue(photo, map, back, spec.x0, spec.x1, spec.y0, spec.y1);
      boxes.push({ ...spec, ...value });
      tooFew(spec.kind === 'measure' ? `step ${n}'s measuring box` : `step ${n}'s reference box ${spec.kind}`, value);
      return value;
    });
    // CO-61: the reference at the box's centre line, y = 10, is the mean of the two reference boxes.
    const T = [0, 1, 2].map((c) => m.mean[c] / ((a.mean[c] + b.mean[c]) / 2)) as [number, number, number];
    steps.push({ step: n, t: n * h, T });
    refs.push({ a: a.mean, b: b.mean });
  }
  const warnings: string[] = [];
  const nearClipping: string[] = [];
  let fits: ColourStripReading['fits'] = null;
  if (refusals.length === 0) {
    // FC-38 (a) and its warning, per channel (CO-61; calibration v1.2): more than 1% of a
    // reference box's pixels at 255 refuses; with none, more than 1% at 250 or more warns.
    const references = boxes.filter((box) => box.kind !== 'measure');
    for (let c = 0; c < 3; c++) {
      const clipping = references.filter((box) => box.clipped[c] > 0.01 * box.pixels);
      if (clipping.length > 0) {
        const worst = clipping.reduce((w, box) => (box.clipped[c] / box.pixels > w.clipped[c] / w.pixels ? box : w));
        refusals.push(
          `FC-38: the screen is clipped in the photo's ${CHANNELS[c]} channel. In ${clipping.length} reference ${clipping.length === 1 ? 'box' : 'boxes'}, more than 1% of the pixels have ${VALUE[c]} of 255 ` +
            `(the most, ${pct(worst.clipped[c] / worst.pixels)}, in box ${worst.kind} of step ${worst.step}). Lower the exposure and take the photo again.`,
        );
        continue;
      }
      const close = references.filter((box) => box.nearClipped[c] > 0.01 * box.pixels);
      if (close.length === 0) continue;
      const worst = close.reduce((w, box) => (box.nearClipped[c] / box.pixels > w.nearClipped[c] / w.pixels ? box : w));
      nearClipping.push(
        `FC-38: the screen is close to clipping in the photo's ${CHANNELS[c]} channel. In ${close.length} reference ${close.length === 1 ? 'box' : 'boxes'}, more than 1% of the pixels have ${VALUE[c]} of 250 or more ` +
          `(the most, ${pct(worst.nearClipped[c] / worst.pixels)}, in box ${worst.kind} of step ${worst.step}), so the values may read slightly high.`,
      );
    }
    // FC-38 (d), per channel: the two reference boxes disagree.
    refs.forEach((r, k) => {
      for (let c = 0; c < 3; c++) {
        const larger = Math.max(r.a[c], r.b[c]);
        if (Math.abs(r.a[c] - r.b[c]) > 0.3 * larger) {
          refusals.push(`FC-38: for step ${k + 1}, reference boxes A and B differ by ${pct(Math.abs(r.a[c] - r.b[c]) / larger)} of the larger in the ${CHANNELS[c]} channel. A reference box may lie off the clear screen.`);
        }
      }
    });
    // CO-62: each channel's fit over the steps whose T lies between 0.01 and 1.
    const found: ChannelFit[] = [];
    for (let c = 0; c < 3; c++) {
      const used = steps.filter((s) => s.T[c] >= 0.01 && s.T[c] <= 1);
      if (used.length < 3) {
        refusals.push(`CO-62: the ${CHANNELS[c]} channel has ${used.length} ${used.length === 1 ? 'step' : 'steps'} with T between 0.01 and 1; at least 3 are needed. Check the corners, the exposure and stray light.`);
        continue;
      }
      const line = fitLogLine(used.map((s) => [s.t, s.T[c]] as [number, number]));
      found.push({ A: Math.min(1, Math.exp(line.logA)), k: Math.max(0.001, line.k), steps: used.map((s) => s.step), rms: line.rms });
      if (line.rms > 0.1) warnings.push(`CO-62: the ${CHANNELS[c]} channel's steps lie off a straight line in log T (root-mean-square error ${line.rms.toFixed(3)}, over 0.1). The profile is less certain.`);
    }
    if (found.length === 3) fits = found as [ChannelFit, ChannelFit, ChannelFit];
  }
  let channels: Channels | null = null;
  if (refusals.length === 0 && fits) {
    const pair = (f: ChannelFit): [number, number][] => [[0, f.A], [1, f.A * Math.exp(-f.k)]];
    channels = roundedChannels({ R: pair(fits[0]), G: pair(fits[1]), B: pair(fits[2]) });
    // I-15: T over 0, which the profile needs once T is written to 6 decimals (CO-63, FC-43).
    CHANNELS.forEach((c) => {
      if (channels && !(channels[c][1][1] > 0)) {
        refusals.push(`I-15: the ${c} channel passes almost no light through 1 mm (T ${(channels[c][0][1] * Math.exp(-fits![CHANNELS.indexOf(c)].k)).toExponential(1)}), under what a profile file can hold to 6 decimals.`);
      }
    });
    if (refusals.length > 0) channels = null;
  }
  for (const text of nearClipping) warnings.push(refusals.length === 0 ? `${text} The reading is still accepted.` : text);
  return { corners, boxes, steps, fits, refusals, warnings, channels };
}
