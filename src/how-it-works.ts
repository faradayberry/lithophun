// How it works (HW-01 to HW-13): the four charts in the section Saved filament profiles, which show how the Mona Lisa
// picture, the nightlight shade's preset, becomes walls and light with the Tone tab's settings and the filament profile
// in use, and the key under them. This is what they show and say, as numbers and texts; web/how-it-works.ts draws it.

import { dec, enc, toneMapper, type ToneCurve } from './photo.js';
import { genericWhite, profileFrom, profileLabel, type ProfileSpec } from './profile.js';
import { formatValue, parseBox } from './slider.js';
import { TONE_FIELD_DEFAULTS, type ToneFields } from './tone-store.js';
import { checkValue, numericSetting } from './ui-settings.js';

// ---- HW-03: the photo's tones.

/**
 * HW-03: the pixels of `mona-lisa-nightlight.png` in each of the 32 columns of tone, from black to white. The page holds
 * these rather than load the picture; the tests work them out from the file.
 */
export const MONA_LISA_TONES: readonly number[] = Object.freeze([
  25829, 49997, 104311, 129870, 120452, 101182, 89518, 81197, 75686, 69132, 55424, 43021, 32796, 26252, 24272, 23493,
  23535, 27363, 34840, 41873, 42585, 51540, 67614, 77574, 65034, 40641, 23388, 14507, 9669, 6594, 5166, 6045,
]);

/** HW-03: the column of a tone v: column k holds k/32 ≤ v < (k + 1)/32, and the last one white too. */
export const toneColumn = (v: number): number => Math.min(31, Math.max(0, Math.floor(32 * v)));

/** HW-03: how many pixels of these relative luminances (I-03) are in each column, at the tone v = enc(Y), with no tone adjustment. */
export function toneColumns(y: Float64Array): number[] {
  const counts = new Array<number>(32).fill(0);
  for (const Y of y) counts[toneColumn(enc(Y))]++;
  return counts;
}

// ---- HW-09: the values the charts use.

/** The Tone tab's numbers that the charts use. */
export interface ChartNumbers {
  tMin: number;
  tMax: number;
  brightness: number;
  contrast: number;
  gamma: number;
}

const BOXES = { tMin: 't-min', tMax: 't-max', brightness: 'brightness', contrast: 'contrast', gamma: 'gamma' } as const;

/**
 * HW-09: each box's value where the page accepts it, else the last one it accepted. The page refuses a box that holds no
 * number or one outside its range (C-04 to C-06), and t_min and t_max together while they are under 0.2 mm apart (C-30).
 */
export function chartNumbers(fields: ToneFields, last: ChartNumbers): ChartNumbers {
  const own = (key: keyof ChartNumbers): number => {
    const v = parseBox(fields[key]);
    return checkValue(numericSetting(BOXES[key]), v) === null ? v : last[key];
  };
  const next = { tMin: own('tMin'), tMax: own('tMax'), brightness: own('brightness'), contrast: own('contrast'), gamma: own('gamma') };
  if (next.tMax - next.tMin < 0.2 - 1e-9) {
    next.tMin = last.tMin;
    next.tMax = last.tMax;
  }
  return next;
}

/** HW-09: follows the Tone tab's boxes as they change, from their defaults on (FC-03), and keeps what the charts use. */
export class ChartTone {
  private last: ChartNumbers = {
    tMin: parseBox(TONE_FIELD_DEFAULTS.tMin),
    tMax: parseBox(TONE_FIELD_DEFAULTS.tMax),
    brightness: parseBox(TONE_FIELD_DEFAULTS.brightness),
    contrast: parseBox(TONE_FIELD_DEFAULTS.contrast),
    gamma: parseBox(TONE_FIELD_DEFAULTS.gamma),
  };

  /** Takes the boxes as they stand now; returns what the charts use. */
  follow(fields: ToneFields): ChartNumbers {
    this.last = chartNumbers(fields, this.last);
    return this.last;
  }

  get numbers(): ChartNumbers {
    return this.last;
  }
}

// ---- HW-02 to HW-08: the charts and their key.

/** How a line is drawn: in the accent color, in gray, or dashed gray (HW-04 to HW-06). */
export type Mark = 'use' | 'other' | 'compare';

export interface Line {
  mark: Mark;
  /** Its points, in the chart's own units: tone, mm or percent. */
  points: [number, number][];
}

export interface Axis {
  lo: number;
  hi: number;
  /** HW-07: where its labels stand, at round values; none on the tone axis, which has its strip from black to white. */
  ticks: number[];
  labels: string[];
  /** HW-07: "mm" or "%"; empty for the tone axis. */
  title: string;
  /** HW-07: the tone axis, shared by charts 1, 2 and 4. */
  tone: boolean;
}

export interface ChartView {
  id: 'tones' | 'map' | 'filament' | 'lit';
  x: Axis;
  y: Axis;
  /** HW-03: chart 1's 32 columns, each its share of the picture in percent. */
  columns: number[];
  /** Drawn in this order, so that the one in use is on top. */
  lines: Line[];
  /** HW-05: the profile's own (t, T) pairs from t_min to t_max, T in percent. */
  dots: [number, number][];
  /** HW-11: its text alternative. */
  says: string;
}

export interface KeyItem {
  mark: Mark | 'dot';
  text: string;
}

export interface HowItWorksView {
  charts: ChartView[];
  key: KeyItem[];
}

export interface HowItWorksInput extends ChartNumbers {
  curve: ToneCurve;
  polarity: 'positive' | 'negative';
  /** C-10: the white profile in use. */
  profile: ProfileSpec;
}

/** The tone curves as the Tone tab names them, in its order. */
export const CURVE_NAMES: Readonly<Record<ToneCurve, string>> = Object.freeze({ linear: 'Linear', perceptual: 'Perceptual', transmission: 'Transmission' });
const CURVES = Object.keys(CURVE_NAMES) as ToneCurve[];

/** HW-04: the tones each line joins, v = 0, 0.01, … 1. */
const TONES = Array.from({ length: 101 }, (_, k) => k / 100);

/** HW-08: the profile in use as the Filament tab names it, without "(provisional)". */
export const profileInUseName = (spec: ProfileSpec): string => (spec.kind === 'stored' ? profileLabel(spec) : genericWhite().name);

/** HW-07: the labels of an axis: the multiples, between its ends, of the smallest step of 1, 2 or 5 times a power of ten that gives at most five. */
export function roundTicks(lo: number, hi: number): number[] {
  for (let power = Math.floor(Math.log10(hi - lo)) - 1; ; power++) {
    for (const m of [1, 2, 5]) {
      const step = m * 10 ** power;
      const first = Math.ceil(lo / step - 1e-9);
      const last = Math.floor(hi / step + 1e-9);
      if (last - first < 5) return Array.from({ length: last - first + 1 }, (_, k) => Number(((first + k) * step).toFixed(9)));
    }
  }
}

const toneAxis = (): Axis => ({ lo: 0, hi: 1, ticks: [], labels: [], title: '', tone: true });

function axis(lo: number, hi: number, title: string): Axis {
  const ticks = roundTicks(lo, hi);
  return { lo, hi, ticks, labels: ticks.map(formatValue), title, tone: false };
}

/** HW-11, SF-06: a share in whole percent, where one that rounds to 0 reads "under 1%". */
export function shareText(percent: number): string {
  const whole = Math.round(percent);
  return whole === 0 ? 'under 1%' : `${whole}%`;
}

/** HW-11: a thickness with at most two decimals and no trailing zeros. */
const mmText = (t: number): string => String(Number(t.toFixed(2)));

/** HW-05, HW-06: the multiple of 10% at or just above, or at or just below, a share in percent. */
const tenAbove = (percent: number): number => Math.max(10, 10 * Math.ceil(percent / 10 - 1e-9));
const tenBelow = (percent: number): number => Math.min(90, 10 * Math.floor(percent / 10 + 1e-9));

/** HW-01 to HW-11: the four charts and their key, for the Tone tab's values and the profile in use. */
export function howItWorks(input: HowItWorksInput): HowItWorksView {
  const { tMin, tMax, curve, polarity } = input;
  const profile = profileFrom(input.profile);
  const generic = input.profile.kind !== 'stored';
  const curveName = CURVE_NAMES[curve];
  // HW-04: the thickness the page gives a photo sample of tone v, for each curve, with the profile in use.
  const thickness = new Map(
    CURVES.map((c) => {
      const map = toneMapper({ tMin, tMax, brightness: input.brightness, contrast: input.contrast, gamma: input.gamma, curve: c, polarity, profile });
      return [c, (v: number) => map(dec(v))] as const;
    }),
  );
  const t = thickness.get(curve)!;
  // The gray ones first, so that the one in use is drawn over them.
  const drawn = [...CURVES.filter((c) => c !== curve), curve];
  const markOf = (c: ToneCurve): Mark => (c === curve ? 'use' : 'other');
  const light = (p: { T(t: number): number }, x: number) => 100 * p.T(x);
  // HW-06: the glow of a wall, with the thinnest one's light as 100%.
  const glow = (x: number) => (100 * profile.T(x)) / profile.T(tMin);

  // Chart 1, HW-03.
  const pixels = MONA_LISA_TONES.reduce((a, b) => a + b, 0);
  const columns = MONA_LISA_TONES.map((n) => (100 * n) / pixels);
  const darker = columns.slice(0, 16).reduce((a, b) => a + b, 0);
  const tones: ChartView = {
    id: 'tones',
    x: toneAxis(),
    y: axis(0, 10, '%'),
    columns,
    lines: [],
    dots: [],
    says: `The photo's tones: ${Math.round(darker)}% of the Mona Lisa picture is darker than mid-gray.`,
  };

  // Chart 2, HW-04.
  const map: ChartView = {
    id: 'map',
    x: toneAxis(),
    y: axis(tMin, tMax, 'mm'),
    columns: [],
    lines: drawn.map((c) => ({ mark: markOf(c), points: TONES.map((v): [number, number] => [v, thickness.get(c)!(v)]) })),
    dots: [],
    says: `Tone map, ${curveName}: black ${t(0).toFixed(2)} mm, mid-gray ${t(0.5).toFixed(2)} mm, white ${t(1).toFixed(2)} mm.`,
  };

  // Chart 3, HW-05: the light through each thickness, through the profile's own pairs too, so that the line meets its dots.
  const pairs = input.profile.kind === 'stored' ? input.profile.points.filter(([x]) => x >= tMin && x <= tMax) : [];
  const ts = [...new Set([...Array.from({ length: 101 }, (_, k) => (k === 100 ? tMax : tMin + ((tMax - tMin) * k) / 100)), ...pairs.map(([x]) => x)])].sort((a, b) => a - b);
  const white = genericWhite();
  const lines: Line[] = [
    ...(generic ? [] : [{ mark: 'compare' as const, points: ts.map((x): [number, number] => [x, light(white, x)]) }]),
    { mark: 'use', points: ts.map((x): [number, number] => [x, light(profile, x)]) },
  ];
  const dots = pairs.map(([x, T]): [number, number] => [x, 100 * T]).sort((a, b) => a[0] - b[0]);
  const most = Math.max(...lines.flatMap((l) => l.points.map((p) => p[1])), ...dots.map((d) => d[1]));
  const half = (tMin + tMax) / 2;
  const name = profileInUseName(input.profile);
  const filament: ChartView = {
    id: 'filament',
    x: axis(tMin, tMax, 'mm'),
    y: axis(0, tenAbove(most), '%'),
    columns: [],
    lines,
    dots,
    says: `Filament, ${name}: light through ${[tMin, half, tMax].map((x) => `${mmText(x)} mm ${shareText(light(profile, x))}`).join(', ')}.`,
  };

  // Chart 4, HW-06.
  const glows = drawn.map((c) => ({ mark: markOf(c), points: TONES.map((v): [number, number] => [v, glow(thickness.get(c)!(v))]) }));
  const least = Math.min(...glows.flatMap((l) => l.points.map((p) => p[1])));
  const lit: ChartView = {
    id: 'lit',
    x: toneAxis(),
    y: axis(tenBelow(least), 100, '%'),
    columns: [],
    lines: glows,
    dots: [],
    says: `Lit, ${curveName}: black glows at ${shareText(glow(t(0)))}, mid-gray at ${shareText(glow(t(0.5)))}, white at ${shareText(glow(t(1)))} of the thinnest wall's light.`,
  };

  // HW-08: one item for each kind of mark drawn.
  const key: KeyItem[] = [
    { mark: 'use', text: `In use: ${curveName} and ${name}` },
    { mark: 'other', text: 'The other tone curves' },
    ...(generic ? [] : [{ mark: 'compare' as const, text: 'Generic white, for comparison' }]),
    ...(dots.length > 0 ? [{ mark: 'dot' as const, text: 'Measured' }] : []),
  ];
  return { charts: [tones, map, filament, lit], key };
}
