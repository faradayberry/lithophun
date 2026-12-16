// Photo pipeline, I-01 to I-08 and I-10 to I-16 (slice 1). Crop, rotate and
// flip (I-02) are left at "no change", and flat snapping (I-09) does not
// apply: every shape here prints upright.

import type { Rgba8 } from './png.js';
import { genericWhite, type FilamentProfile } from './profile.js';

/** C-09. */
export type ToneCurve = 'linear' | 'transmission' | 'perceptual';

export interface ToneSettings {
  /** C-04: −1 to 1, default 0. */
  brightness: number;
  /** C-04: −0.95 to 0.95, default 0. */
  contrast: number;
  /** C-04: 0.25 to 4, default 1. */
  gamma: number;
  /** C-09: Linear, Transmission or Perceptual. */
  curve: ToneCurve;
  /** C-08. */
  polarity: 'positive' | 'negative';
  tMin: number;
  tMax: number;
  /** C-10: the filament profile T(t) of I-13. The generic white profile (I-14) when left out. */
  profile?: FilamentProfile;
}

/** sRGB decode (I-03). */
export function dec(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** sRGB encode (I-05). */
export function enc(x: number): number {
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

const DEC8 = (() => {
  const table = new Float64Array(256);
  for (let q = 0; q < 256; q++) table[q] = dec(q / 255);
  return table;
})();

/** I-03: linear luminance of every pixel, transparent pixels blended over white. */
export function luminance(image: Rgba8): Float64Array {
  const { width, height, data } = image;
  const y = new Float64Array(width * height);
  for (let p = 0, o = 0; p < y.length; p++, o += 4) {
    const lum = 0.2126 * DEC8[data[o]] + 0.7152 * DEC8[data[o + 1]] + 0.0722 * DEC8[data[o + 2]];
    const alpha = data[o + 3] / 255;
    y[p] = alpha * lum + (1 - alpha);
  }
  return y;
}

export interface LuminanceImage {
  width: number;
  height: number;
  y: Float64Array;
}

/**
 * I-04: triangle-filtered mean of Y around (c_u, c_v) in source pixels, where
 * pixel k spans k to k + 1, with footprints f_u and f_v. Sums run over the
 * photo's own pixels only.
 */
export function resample(img: LuminanceImage, cu: number, cv: number, fu: number, fv: number): number {
  const ru = Math.max(1, fu);
  const rv = Math.max(1, fv);
  const k0 = Math.max(0, Math.floor(cu - ru - 0.5));
  const k1 = Math.min(img.width - 1, Math.ceil(cu + ru - 0.5));
  const l0 = Math.max(0, Math.floor(cv - rv - 0.5));
  const l1 = Math.min(img.height - 1, Math.ceil(cv + rv - 0.5));
  let sumU = 0;
  let sumV = 0;
  let total = 0;
  for (let l = l0; l <= l1; l++) {
    const wv = 1 - Math.abs(l + 0.5 - cv) / rv;
    if (wv <= 0) continue;
    sumV += wv;
    const rowBase = l * img.width;
    let rowSum = 0;
    for (let k = k0; k <= k1; k++) {
      const wu = 1 - Math.abs(k + 0.5 - cu) / ru;
      if (wu > 0) rowSum += wu * img.y[rowBase + k];
    }
    total += wv * rowSum;
  }
  for (let k = k0; k <= k1; k++) {
    const wu = 1 - Math.abs(k + 0.5 - cu) / ru;
    if (wu > 0) sumU += wu;
  }
  return total / (sumU * sumV);
}

/**
 * I-04 for a map that wraps round at its left and right edges (DM-44): the
 * same triangle filter, with pixel columns taken modulo the photo's width.
 */
export function resampleWrapped(img: LuminanceImage, cu: number, cv: number, fu: number, fv: number): number {
  const ru = Math.max(1, fu);
  const rv = Math.max(1, fv);
  const k0 = Math.floor(cu - ru - 0.5);
  const k1 = Math.ceil(cu + ru - 0.5);
  const l0 = Math.max(0, Math.floor(cv - rv - 0.5));
  const l1 = Math.min(img.height - 1, Math.ceil(cv + rv - 0.5));
  const w = img.width;
  let sumU = 0;
  let sumV = 0;
  let total = 0;
  for (let l = l0; l <= l1; l++) {
    const wv = 1 - Math.abs(l + 0.5 - cv) / rv;
    if (wv <= 0) continue;
    sumV += wv;
    const rowBase = l * w;
    let rowSum = 0;
    for (let k = k0; k <= k1; k++) {
      const wu = 1 - Math.abs(k + 0.5 - cu) / ru;
      if (wu > 0) rowSum += wu * img.y[rowBase + (((k % w) + w) % w)];
    }
    total += wv * rowSum;
  }
  for (let k = k0; k <= k1; k++) {
    const wu = 1 - Math.abs(k + 0.5 - cu) / ru;
    if (wu > 0) sumU += wu;
  }
  return total / (sumU * sumV);
}

const SIX29 = 6 / 29;

/** I-06: CIE lightness of a relative luminance, on a 0 to 1 scale. */
export function lightness(x: number): number {
  const h = x > SIX29 ** 3 ? Math.cbrt(x) : x / (3 * SIX29 * SIX29) + 4 / 29;
  return (116 * h - 16) / 100;
}

/** The inverse of lightness(). */
export function lightnessInverse(l: number): number {
  const h = (100 * l + 16) / 116;
  return h > SIX29 ? h * h * h : 3 * SIX29 * SIX29 * (h - 4 / 29);
}

/**
 * I-05 to I-08: a resampled luminance Y_s to a thickness in mm, rounded to
 * 0.001 mm. The constants that depend only on the settings are worked out
 * once, here, so a shape builds its mapper once and calls it per sample.
 */
export function toneMapper(tone: ToneSettings): (ys: number) => number {
  const k = Math.tan(((tone.contrast + 1) * Math.PI) / 4);
  const profile = tone.profile ?? genericWhite();
  const range = tone.tMax - tone.tMin;
  const tHi = profile.T(tone.tMin); // the brightest the wall can show
  const tLo = profile.T(tone.tMax); // the darkest
  const lambda0 = lightness(tLo / tHi);
  const fromT = (target: number) => (profile.inverse(target) - tone.tMin) / range;
  return (ys) => {
    const v = enc(ys);
    const v1 = Math.min(1, Math.max(0, 0.5 + (v - 0.5) * k + tone.brightness / 2)); // I-05
    const v2 = Math.pow(v1, 1 / tone.gamma);
    let f: number;
    if (tone.curve === 'linear') {
      f = 1 - v2; // I-10
    } else {
      const yPrime = dec(v2);
      if (tone.curve === 'transmission') {
        f = fromT(tLo + (tHi - tLo) * yPrime); // I-11: the light passed rises in a straight line with Y'
      } else {
        const lambda = lambda0 + (1 - lambda0) * lightness(yPrime); // I-12: equal steps of L*
        f = fromT(tHi * lightnessInverse(lambda));
      }
    }
    f = Math.min(1, Math.max(0, f)); // I-16: rounding never takes a thickness out of range
    if (tone.polarity === 'negative') f = 1 - f; // I-07
    const t = tone.tMin + range * f; // I-08
    // I-16 keeps every thickness inside t_min to t_max. When t_min or t_max is
    // not a whole number of micrometres, rounding alone could step outside.
    return Math.min(tone.tMax, Math.max(tone.tMin, Math.floor(1000 * t + 0.5) / 1000));
  };
}

/**
 * NL-37, CE-02: at its left and right edges a picture comes out of its border
 * over 1.5 mm, or over a quarter of its width if that is less.
 */
export function softEdge(width: number): number {
  return Math.min(1.5, width / 4);
}

/** NL-37, CE-02: the photo's thickness t, `inside` mm in from the picture's side, as it comes out of a border B thick in a smooth curve over `over` mm. */
export function softened(t: number, B: number, inside: number, over: number): number {
  const u = Math.max(0, inside) / over;
  return u < 1 ? B + u * u * (3 - 2 * u) * (t - B) : t;
}

/**
 * NL-34, CE-03: the picture's thickness t, `below` mm under a border B thick
 * above it: the larger of t and what the relief has there, coming back from
 * the border at 45°. Under a Thin border this changes nothing, since no photo
 * sample is thinner than that.
 */
export function slopedUp(t: number, B: number, below: number): number {
  return Math.max(t, B - Math.max(0, below));
}

/** I-05 to I-08 for one sample. Shapes use toneMapper() to work the constants out once. */
export function thicknessFromLuminance(ys: number, tone: ToneSettings): number {
  return toneMapper(tone)(ys);
}
