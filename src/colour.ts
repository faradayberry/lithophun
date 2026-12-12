// Colour profiles and the checks on three colour filaments: the light
// model (CO-01 to CO-04), built-in
// and picked colours (CO-50 to CO-52), and CO-19 to CO-22.

import { Refusal } from './refusal.js';
import { dec, enc } from './photo.js';
import { storedProfile, type ProfileSpec } from './profile.js';

// ---- OKLab (CO-04).

const M1 = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
const M2 = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];

/** The inverse of a 3 × 3 matrix, or null when its determinant is zero. */
export function inverse3(m: readonly (readonly number[])[]): number[][] | null {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (det === 0 || !Number.isFinite(det)) return null;
  return [
    [A / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [C / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
}

// The inverse transform is the exact inverse of CO-04's matrices, worked out here.
const M1_INV = inverse3(M1)!;
const M2_INV = inverse3(M2)!;

/** CO-04: OKLab of a colour in linear light. */
export function oklab(R: number, G: number, B: number): [number, number, number] {
  const l = Math.cbrt(M1[0][0] * R + M1[0][1] * G + M1[0][2] * B);
  const m = Math.cbrt(M1[1][0] * R + M1[1][1] * G + M1[1][2] * B);
  const s = Math.cbrt(M1[2][0] * R + M1[2][1] * G + M1[2][2] * B);
  return [
    M2[0][0] * l + M2[0][1] * m + M2[0][2] * s,
    M2[1][0] * l + M2[1][1] * m + M2[1][2] * s,
    M2[2][0] * l + M2[2][1] * m + M2[2][2] * s,
  ];
}

/** The linear colour whose OKLab is (L, a, b): CO-04 run backwards. */
export function oklabInverse(L: number, a: number, b: number): [number, number, number] {
  const l = M2_INV[0][0] * L + M2_INV[0][1] * a + M2_INV[0][2] * b;
  const m = M2_INV[1][0] * L + M2_INV[1][1] * a + M2_INV[1][2] * b;
  const s = M2_INV[2][0] * L + M2_INV[2][1] * a + M2_INV[2][2] * b;
  const l3 = l * l * l, m3 = m * m * m, s3 = s * s * s;
  return [
    M1_INV[0][0] * l3 + M1_INV[0][1] * m3 + M1_INV[0][2] * s3,
    M1_INV[1][0] * l3 + M1_INV[1][1] * m3 + M1_INV[1][2] * s3,
    M1_INV[2][0] * l3 + M1_INV[2][1] * m3 + M1_INV[2][2] * s3,
  ];
}

/**
 * The rate of change of OKLab with the natural log of each linear channel,
 * at the colour r: row i holds d(L, a, b)_i / d ln r_c for c = R, G, B.
 */
export function oklabLogJacobian(R: number, G: number, B: number): number[][] {
  const r = [R, G, B];
  const k = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const lms = M1[i][0] * R + M1[i][1] * G + M1[i][2] * B;
    const root = Math.cbrt(lms);
    k[i] = 1 / (3 * root * root);
  }
  const J = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let row = 0; row < 3; row++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let i = 0; i < 3; i++) sum += M2[row][i] * k[i] * M1[i][c];
      J[row][c] = sum * r[c];
    }
  }
  return J;
}

/** CO-04: chroma and hue (degrees, 0 to 360) of an OKLab colour. */
export function oklch(lab: readonly number[]): { L: number; C: number; h: number } {
  const C = Math.hypot(lab[1], lab[2]);
  let h = (Math.atan2(lab[2], lab[1]) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { L: lab[0], C, h };
}

/** CO-04: ΔE_OK, the straight-line distance between two OKLab colours. */
export function deltaE(p: readonly number[], q: readonly number[]): number {
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

// ---- Colour profiles (CO-01, CO-50 to CO-52, CO-63).

/** ln T as a function of t: straight lines between the points and beyond the ends (I-15). */
export interface ChannelCurve {
  /** Thicknesses of the points, rising. */
  readonly ts: readonly number[];
  /** ln T at each point. */
  readonly logs: readonly number[];
}

export function curveLogT(curve: ChannelCurve, t: number): number {
  const { ts, logs } = curve;
  const last = ts.length - 1;
  let k = 0;
  while (k < last - 1 && t > ts[k + 1]) k++;
  return logs[k] + ((logs[k + 1] - logs[k]) / (ts[k + 1] - ts[k])) * (t - ts[k]);
}

export function curveT(curve: ChannelCurve, t: number): number {
  return Math.exp(curveLogT(curve, t));
}

/** The slope of ln T on the segment that holds the open interval just above t. */
export function curveSlopeAbove(curve: ChannelCurve, t: number): number {
  const { ts, logs } = curve;
  const last = ts.length - 1;
  let k = 0;
  while (k < last - 1 && t >= ts[k + 1]) k++;
  return (logs[k + 1] - logs[k]) / (ts[k + 1] - ts[k]);
}

/** The thicknesses strictly between lo and hi where the curve bends. */
export function curveBreaks(curve: ChannelCurve, lo: number, hi: number): number[] {
  return curve.ts.slice(1, -1).filter((t) => t > lo && t < hi);
}

export type Channels = { R: [number, number][]; G: [number, number][]; B: [number, number][] };

/** CO-63: a colour profile as plain data. A measured one carries its date (FC-43). */
export interface ColourProfileSpec {
  kind: 'colour';
  name: string;
  channels: Channels;
  measured?: string;
}

export type BuiltinColour = 'cyan' | 'magenta' | 'yellow';

/** CO-50: the built-in colours through 0.4 mm. */
export const BUILTIN_HEX: Readonly<Record<BuiltinColour, string>> = Object.freeze({ cyan: '#7CDAED', magenta: '#E77CCB', yellow: '#F3ED6D' });

/** CO-06: what a colour slot holds, as plain data (it travels with the job). */
export type SlotSpec = { kind: 'builtin'; colour: BuiltinColour } | { kind: 'picked'; hex: string } | ColourProfileSpec;

/** CO-06: slot 1 cyan, slot 2 magenta, slot 3 yellow. */
export const DEFAULT_SLOTS: readonly SlotSpec[] = Object.freeze([
  { kind: 'builtin', colour: 'cyan' },
  { kind: 'builtin', colour: 'magenta' },
  { kind: 'builtin', colour: 'yellow' },
] as SlotSpec[]);

/** CO-07, CO-63: the white filament: a white profile, or one that carries channels. */
export type WhiteSpec = ProfileSpec | ColourProfileSpec;

export interface ColourProfile {
  /** The filament's name, as body names use it (CO-70). */
  name: string;
  /** R, G and B. */
  channels: readonly [ChannelCurve, ChannelCurve, ChannelCurve];
  /** The same curve for all three channels (CO-01). */
  neutral: boolean;
}

const CHANNEL_NAMES = ['R', 'G', 'B'] as const;

function curveFromPoints(name: string, points: readonly (readonly [number, number])[]): ChannelCurve {
  storedProfile(name, points); // I-13, I-15
  const sorted = points.map(([t, T]) => [t, T] as [number, number]).sort((a, b) => a[0] - b[0]);
  return { ts: sorted.map((p) => p[0]), logs: sorted.map((p) => Math.log(p[1])) };
}

/**
 * CO-52's smallest fall. A channel picked at 255 passes all light, and a
 * profile must pass strictly less through a thicker layer (I-13), so it gets
 * the smallest fall a measured profile may have, k = 0.001 per mm (CO-62).
 */
const PICKED_TOP = Math.exp(-0.001 * 0.4);

/** CO-52: a picked colour's channels, from sRGB values q_c of the colour through 0.4 mm. */
export function pickedChannels(hex: string): Channels {
  const m = /^#?([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(hex.trim());
  if (!m) throw new Refusal('CO-52', `the picked color ${hex} is not of the form #RRGGBB`);
  const pair = (q: string): [number, number][] => [[0, 1], [0.4, Math.min(PICKED_TOP, Math.max(0.02, dec(parseInt(q, 16) / 255)))]];
  return { R: pair(m[1]), G: pair(m[2]), B: pair(m[3]) };
}

export function normalHex(hex: string): string {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) throw new Refusal('CO-52', `the picked color ${hex} is not of the form #RRGGBB`);
  return `#${m[1].toUpperCase()}`;
}

function profileFromChannels(name: string, channels: Channels): ColourProfile {
  if (!channels || typeof channels !== 'object') throw new Refusal('CO-63', `profile ${name} has no channels`);
  const curves = CHANNEL_NAMES.map((c) => {
    if (!Array.isArray(channels[c])) throw new Refusal('CO-63', `profile ${name} has no ${c} channel`);
    return curveFromPoints(`${name} (${c})`, channels[c]);
  }) as [ChannelCurve, ChannelCurve, ChannelCurve];
  const same = (a: ChannelCurve, b: ChannelCurve) => a.ts.length === b.ts.length && a.ts.every((t, k) => t === b.ts[k] && a.logs[k] === b.logs[k]);
  return { name, channels: curves, neutral: same(curves[0], curves[1]) && same(curves[0], curves[2]) };
}

/** CO-06: the colour profile a slot holds. Refuses a malformed one (I-13, I-15, CO-52, CO-63). */
export function slotProfile(spec: SlotSpec): ColourProfile {
  if (spec.kind === 'builtin') {
    if (!(spec.colour in BUILTIN_HEX)) throw new Refusal('CO-50', `unknown built-in color ${String(spec.colour)}`);
    return profileFromChannels(spec.colour, pickedChannels(BUILTIN_HEX[spec.colour]));
  }
  if (spec.kind === 'picked') return profileFromChannels(`picked ${normalHex(spec.hex)}`, pickedChannels(spec.hex));
  if (spec.kind === 'colour') return profileFromChannels(spec.name, spec.channels);
  throw new Refusal('CO-06', `unknown color slot ${String((spec as { kind?: unknown }).kind)}`);
}

/** I-14 as a curve: ln T = ln 0.94 − 0.38 t. */
const GENERIC_WHITE_CURVE: ChannelCurve = Object.freeze({ ts: [0, 1], logs: [Math.log(0.94), Math.log(0.94) - 0.38] });

/** CO-07: the white body's profile. A profile without channels acts on all three alike (CO-01). */
export function whiteProfile(spec: WhiteSpec | undefined): ColourProfile {
  if (!spec || spec.kind === 'generic-white') return { name: 'white', channels: [GENERIC_WHITE_CURVE, GENERIC_WHITE_CURVE, GENERIC_WHITE_CURVE], neutral: true };
  if (spec.kind === 'stored') {
    const curve = curveFromPoints(spec.name, spec.points);
    return { name: spec.name, channels: [curve, curve, curve], neutral: true };
  }
  if (spec.kind === 'colour') return profileFromChannels(spec.name, spec.channels);
  throw new Refusal('C-10', `unknown filament profile ${String((spec as { kind?: unknown }).kind)}`);
}

/** CO-22: the colour a layer of thickness t shows with white light behind it, r_c = T_c(t) / T_c(0), in linear light. */
export function colourThrough(profile: ColourProfile, t = 0.4): [number, number, number] {
  return profile.channels.map((c) => Math.exp(curveLogT(c, t) - curveLogT(c, 0))) as [number, number, number];
}

/** A linear colour as #RRGGBB, each channel capped at 1 and encoded (I-05). */
export function hexOf(rgb: readonly number[]): string {
  return `#${rgb.map((x) => Math.round(255 * enc(Math.min(1, Math.max(0, x)))).toString(16).padStart(2, '0').toUpperCase()).join('')}`;
}

/** CO-63: the colour through 0.4 mm that the page shows for a profile. */
export function displayHex(profile: ColourProfile): string {
  return hexOf(colourThrough(profile, 0.4));
}

// ---- Checks on the three colour filaments (CO-19 to CO-22).

/** The density per mm, a_c = (D_c(0.4) − D_c(0)) / 0.4 with D = −log₁₀ T, for each channel. */
export function densities(profile: ColourProfile): [number, number, number] {
  return profile.channels.map((c) => (curveLogT(c, 0) - curveLogT(c, 0.4)) / (0.4 * Math.LN10)) as [number, number, number];
}

/** The eigenvalues of a symmetric 3 × 3 matrix, by Jacobi rotations. */
function symmetricEigenvalues(a: number[][]): number[] {
  const m = a.map((row) => row.slice());
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = m[0][1] ** 2 + m[0][2] ** 2 + m[1][2] ** 2;
    if (off < 1e-30 * (m[0][0] ** 2 + m[1][1] ** 2 + m[2][2] ** 2 + 1e-300)) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (m[p][q] === 0) continue;
      const theta = (m[q][q] - m[p][p]) / (2 * m[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) {
        const mkp = m[k][p], mkq = m[k][q];
        m[k][p] = c * mkp - s * mkq;
        m[k][q] = s * mkp + c * mkq;
      }
      for (let k = 0; k < 3; k++) {
        const mpk = m[p][k], mqk = m[q][k];
        m[p][k] = c * mpk - s * mqk;
        m[q][k] = s * mpk + c * mqk;
      }
    }
  }
  return [m[0][0], m[1][1], m[2][2]];
}

/** CO-20: the condition number of a 3 × 3 matrix, its largest singular value over its smallest. */
export function conditionNumber(a: readonly (readonly number[])[]): number {
  const ata = [0, 1, 2].map((i) => [0, 1, 2].map((j) => a[0][i] * a[0][j] + a[1][i] * a[1][j] + a[2][i] * a[2][j]));
  const ev = symmetricEigenvalues(ata).map((v) => Math.max(0, v));
  const hi = Math.max(...ev), lo = Math.min(...ev);
  return lo > 0 ? Math.sqrt(hi / lo) : Infinity;
}

export interface TrioCheck {
  /** A: row c, column k holds a_k,c. */
  A: number[][];
  /** CO-19: A⁻¹ · (1, 1, 1), or null when A has no inverse. */
  greyMix: [number, number, number] | null;
  /** CO-19's refusal, or null. */
  refusal: string | null;
  /** CO-20. */
  condition: number;
  /** CO-21: the largest strongest density over the smallest. */
  balance: number;
  /** CO-22: each filament's colour through 0.4 mm as OKLCh, with its hex for the swatch. */
  hues: { L: number; C: number; h: number; hex: string }[];
  /** CO-22: the gaps between the three hues, in degrees, and the largest. */
  gaps: number[];
  largestGap: number;
  /** CO-20 to CO-22's warnings. */
  warnings: string[];
}

export const GREY_REFUSAL =
  'These three filaments cannot mix a neutral gray (CO-19). Choose three whose colors surround white on the hue wheel, such as cyan, magenta and yellow.';

/** CO-19 to CO-22 for three colour filaments. */
export function checkTrio(profiles: readonly ColourProfile[]): TrioCheck {
  if (profiles.length !== 3) throw new Error('a trio needs three filaments');
  const cols = profiles.map(densities);
  const A = [0, 1, 2].map((c) => [0, 1, 2].map((k) => cols[k][c]));
  const scale = Math.max(...A.flat().map(Math.abs));
  const inv = scale > 0 ? inverse3(A.map((row) => row.map((v) => v / scale))) : null;
  let greyMix: [number, number, number] | null = null;
  if (inv) {
    greyMix = inv.map((row) => (row[0] + row[1] + row[2]) / scale) as [number, number, number];
    if (!greyMix.every(Number.isFinite)) greyMix = null;
  }
  const condition = scale > 0 ? conditionNumber(A) : Infinity;
  // A matrix this badly conditioned has no inverse worth the name.
  if (greyMix && !(condition < 1e12)) greyMix = null;
  const refusal = greyMix && greyMix.every((v) => v > 0) ? null : GREY_REFUSAL;

  const strongest = cols.map((col) => Math.max(...col));
  const balance = Math.max(...strongest) / Math.min(...strongest);
  const hues = profiles.map((p) => ({ ...oklch(oklab(...colourThrough(p, 0.4))), hex: displayHex(p) }));
  const sorted = hues.map((h) => h.h).sort((a, b) => a - b);
  const gaps = [sorted[1] - sorted[0], sorted[2] - sorted[1], 360 - sorted[2] + sorted[0]];
  const largestGap = Math.max(...gaps);

  const warnings: string[] = [];
  if (!refusal) {
    if (condition > 10) warnings.push(`Two of the filaments do nearly the same job: the condition number is ${condition.toFixed(1)}, over 10 (CO-20).`);
    if (balance > 3) {
      const k = strongest.indexOf(Math.max(...strongest));
      warnings.push(`Filament ${k + 1} (${profiles[k].name}) will dominate and show steps: its strongest density is ${balance.toFixed(1)} times the weakest filament's, over 3 (CO-21).`);
    }
  }
  if (largestGap > 150) warnings.push(`The three colors leave a gap of ${largestGap.toFixed(0)}° on the hue wheel, over 150°: colors in that gap cannot be mixed (CO-22).`);
  hues.forEach((h, k) => {
    if (h.C < 0.04) warnings.push(`Filament ${k + 1} (${profiles[k].name}) is nearly gray: its chroma through 0.4 mm is ${h.C.toFixed(3)}, under 0.04 (CO-22).`);
  });
  return { A, greyMix, refusal, condition, balance, hues, gaps, largestGap, warnings };
}

// ---- Colour profile files (CO-63, with FC-42 and FC-43's rules).

const round6 = (x: number) => Number(x.toFixed(6));

/** CO-63: the channels with every number rounded as the file writes it, so a profile and its file agree exactly. */
export function roundedChannels(channels: Channels): Channels {
  const r = (pts: [number, number][]) => pts.map(([t, T]) => [round6(t), round6(T)] as [number, number]);
  return { R: r(channels.R), G: r(channels.G), B: r(channels.B) };
}

/** CO-63: a colour profile as UTF-8 JSON text, one point per line, each number with at most 6 decimals. */
export function colourProfileFileText(profile: ColourProfileSpec): string {
  const lines = ['{', '  "lithophunProfile": 1,', '  "kind": "colour",', `  "name": ${JSON.stringify(profile.name)},`];
  if (profile.measured) lines.push(`  "measured": ${JSON.stringify(profile.measured)},`);
  lines.push('  "channels": {');
  CHANNEL_NAMES.forEach((c, n) => {
    lines.push(`    "${c}": [`);
    const pts = profile.channels[c];
    pts.forEach(([t, T], k) => lines.push(`      [${round6(t)}, ${round6(T)}]${k < pts.length - 1 ? ',' : ''}`));
    lines.push(`    ]${n < 2 ? ',' : ''}`);
  });
  lines.push('  }', '}', '');
  return lines.join('\n');
}

/**
 * CO-63: reads a colour profile file. A file with "points" and no channels is
 * a white profile, read by FC-43's rules; the caller passes that to
 * `parseWhite`. Refuses, giving the reason, a file that is not a Lithophun
 * profile, lacks a channel, or breaks I-13 or I-15 in any channel.
 */
export function parseColourProfileFile(text: string): ColourProfileSpec | null {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    throw new Refusal('FC-43', 'the file is not JSON, so it is not a Lithophun profile file');
  }
  const file = data as { lithophunProfile?: unknown; kind?: unknown; name?: unknown; measured?: unknown; channels?: unknown };
  if (typeof data !== 'object' || data === null || Array.isArray(data) || file.lithophunProfile !== 1) {
    throw new Refusal('FC-43', 'the file is not a Lithophun profile file: it has no "lithophunProfile": 1');
  }
  if (file.kind === undefined && file.channels === undefined) return null; // a white profile with points
  if (file.kind !== 'colour') throw new Refusal('CO-63', `the profile file's kind ${JSON.stringify(file.kind)} is not "colour"`);
  if (typeof file.name !== 'string' || file.name.trim() === '') throw new Refusal('FC-43', 'the profile file gives no name');
  const name = file.name.trim();
  let measured: string | undefined;
  if (file.measured !== undefined) {
    if (typeof file.measured !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(file.measured)) {
      throw new Refusal('FC-43', `the measured date of profile ${name} is not in the form YYYY-MM-DD`);
    }
    measured = file.measured;
  }
  const raw = file.channels as Record<string, unknown> | undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Refusal('CO-63', `profile ${name} has no "channels"`);
  const channels = {} as Channels;
  for (const c of CHANNEL_NAMES) {
    const list = raw[c];
    if (!Array.isArray(list)) throw new Refusal('CO-63', `profile ${name} has no list of points for channel ${c}`);
    const points: [number, number][] = list.map((p: unknown, k: number) => {
      if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'number' || typeof p[1] !== 'number') {
        throw new Refusal('FC-43', `point ${k + 1} of channel ${c} of profile ${name} is not a pair of numbers [t, T]`);
      }
      return [p[0], p[1]];
    });
    if (points.length < 2) throw new Refusal('I-15', `channel ${c} of profile ${name} has ${points.length} ${points.length === 1 ? 'point' : 'points'}; a profile needs at least two`);
    for (let k = 1; k < points.length; k++) {
      if (!(points[k][0] > points[k - 1][0])) throw new Refusal('FC-43', `in channel ${c} of profile ${name}, t does not rise from point ${k} to point ${k + 1}`);
    }
    channels[c] = points;
  }
  const spec: ColourProfileSpec = measured === undefined ? { kind: 'colour', name, channels } : { kind: 'colour', name, channels, measured };
  profileFromChannels(name, channels); // I-13, I-15 in every channel
  return spec;
}

/** CO-63: a picked colour (CO-52) as a colour profile that can be saved, its numbers rounded as the file writes them. */
export function pickedProfileSpec(hex: string, name = `picked ${normalHex(hex)}`): ColourProfileSpec {
  return { kind: 'colour', name, channels: roundedChannels(pickedChannels(hex)) };
}
