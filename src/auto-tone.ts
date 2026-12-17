// Auto tone (Auto tone addendum v1.0). AT-10 to AT-19: a search over brightness, contrast and gamma for the
// settings that show the most detail in the lit picture. Each photo becomes a working picture of at most 512
// blocks a side (AT-11), each block with its tone and its local contrast (AT-12). A table of the blocks' shares by
// tone and contrast (AT-13) then scores any setting from the tone map of 128 tones alone (AT-14 to AT-17), so the
// search of 48,749 settings (AT-18, version 1.3) never goes back to the photos. AT-01 to AT-04: the button's rules on the page,
// as a state the page and the tests share. Version 1.1 (AT-30 to AT-37): with Favor faces on, the blocks of any face
// the finder of src/face-finder.ts is sure of weigh five times the rest. Auto tone for photos and art (AP-01): this
// search now serves planet maps on the dome only; every other photo gets the search of src/photo-tone.ts, whose
// messages (AP-09) the same state gives.

import type { Rgba8 } from './png.js';
import { dec, enc, lightness, luminance, toneMapper, type ToneSettings } from './photo.js';
import { genericWhite } from './profile.js';
import { formatValue } from './slider.js';
import { faceWeights, findFaces, type Cascade } from './face-finder.js';
import { valueOrNone, writeValue, type KeyValueStore } from './tone-store.js';
import type { PhotoToneResult } from './photo-tone.js';

/** AT-13: the table's tone bins and contrast bins. */
export const TONE_BINS = 128;
export const CONTRAST_BINS = 21;

/** AT-11: a photo's working picture. */
export interface WorkingPicture {
  /** The side of a block, in pixels. */
  n: number;
  /** In blocks. */
  width: number;
  height: number;
  /** Each block's tone v = enc(Y), row by row from the top. */
  v: Float64Array;
}

/**
 * AT-11: the relative luminance Y of I-03, averaged over blocks of n × n pixels, n the smallest whole number with
 * max(W, H) / n ≤ 512; the rows and columns left over at the right and the bottom are dropped. Y is worked out a row
 * of blocks at a time, so a large photo needs no second copy of itself.
 */
export function workingPicture(image: Rgba8): WorkingPicture {
  const W = image.width;
  const n = Math.max(1, Math.ceil(Math.max(W, image.height) / 512));
  const width = Math.floor(W / n), height = Math.floor(image.height / n);
  const v = new Float64Array(width * height);
  for (let by = 0; by < height; by++) {
    const rows = luminance({ width: W, height: n, data: image.data.subarray(by * n * W * 4, (by + 1) * n * W * 4) });
    for (let bx = 0; bx < width; bx++) {
      let sum = 0;
      for (let r = 0; r < n; r++) for (let c = bx * n; c < bx * n + n; c++) sum += rows[r * W + c];
      v[by * width + bx] = enc(sum / (n * n));
    }
  }
  return { n, width, height, v };
}

/**
 * AT-12: each block's local contrast, g = √(g_x² + g_y²). g_x is half the difference of its right and left
 * neighbors' tones, the difference with its one neighbor at the left and right ends, or 0 in a picture one block
 * wide; g_y the same down the columns.
 */
export function localContrast(p: WorkingPicture): Float64Array {
  const { width: w, height: h, v } = p;
  const g = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      const gx = w === 1 ? 0 : x === 0 ? v[k + 1] - v[k] : x === w - 1 ? v[k] - v[k - 1] : (v[k + 1] - v[k - 1]) / 2;
      const gy = h === 1 ? 0 : y === 0 ? v[k + w] - v[k] : y === h - 1 ? v[k] - v[k - w] : (v[k + w] - v[k - w]) / 2;
      g[k] = Math.sqrt(gx * gx + gy * gy);
    }
  }
  return g;
}

/** AT-13: a block's tone bin. */
export const toneBin = (v: number): number => Math.min(TONE_BINS - 1, Math.floor(TONE_BINS * v));

/** AT-13: a block's contrast bin: 0 under 0.001, then two to each doubling, up to 20. */
export const contrastBin = (g: number): number => (g < 0.001 ? 0 : Math.min(CONTRAST_BINS - 1, 1 + Math.floor(2 * Math.log2(g / 0.001))));

/** AT-13: the contrast that bin j stands for; bin 0 stands for none. */
export const binContrast = (j: number): number => (j === 0 ? 0 : 0.001 * Math.pow(2, (j - 0.5) / 2));

/**
 * AT-13: the share of all the blocks of all the pictures in each cell, tone bin i and contrast bin j at
 * i · CONTRAST_BINS + j. AT-36: with weights, a picture's blocks each weigh what its weights give, and each cell
 * holds its share of the weight of all the blocks; with none, every block weighs 1. With no block at all, every
 * share is 0.
 */
export function toneTable(pictures: readonly WorkingPicture[], weights: readonly (Float64Array | null)[] = []): Float64Array {
  const shares = new Float64Array(TONE_BINS * CONTRAST_BINS);
  let total = 0;
  pictures.forEach((p, n) => {
    const g = localContrast(p), w = weights[n];
    for (let k = 0; k < p.v.length; k++) {
      const weight = w ? w[k] : 1;
      shares[toneBin(p.v[k]) * CONTRAST_BINS + contrastBin(g[k])] += weight;
      total += weight;
    }
  });
  if (total > 0) for (let c = 0; c < shares.length; c++) shares[c] /= total;
  return shares;
}

/** AT-14 to AT-16 for one setting: the visible detail D and the shares at the thickest and the thinnest wall. */
export interface Detail {
  d: number;
  thick: number;
  thin: number;
}

/** Brightness, contrast and gamma. */
export interface ToneValues {
  brightness: number;
  contrast: number;
  gamma: number;
}

/**
 * AT-14 to AT-16 for a table: works out, for any brightness, contrast and gamma with the other tone settings of
 * `tone` (AT-10), each tone bin's thickness, glow and slope, and from them D, A_thick and A_thin.
 */
export function detailScorer(table: Float64Array, tone: ToneSettings): (values: ToneValues) => Detail {
  const profile = tone.profile ?? genericWhite();
  const brightest = profile.T(tone.tMin);
  // A sample of the tone at each bin's middle (AT-14).
  const ys = Float64Array.from({ length: TONE_BINS }, (_, i) => dec((i + 0.5) / TONE_BINS));
  // Each bin's share over every contrast (AT-16), and its cells with some contrast, as share and g_j (AT-15).
  const binShare = new Float64Array(TONE_BINS);
  const cellShare: number[][] = [], cellContrast: number[][] = [];
  for (let i = 0; i < TONE_BINS; i++) {
    cellShare.push([]);
    cellContrast.push([]);
    for (let j = 0; j < CONTRAST_BINS; j++) {
      const share = table[i * CONTRAST_BINS + j];
      binShare[i] += share;
      if (j >= 1 && share > 0) {
        cellShare[i].push(share);
        cellContrast[i].push(binContrast(j));
      }
    }
  }
  const t = new Float64Array(TONE_BINS), glow = new Float64Array(TONE_BINS);
  return ({ brightness, contrast, gamma }) => {
    const map = toneMapper({ ...tone, brightness, contrast, gamma });
    for (let i = 0; i < TONE_BINS; i++) {
      t[i] = map(ys[i]);
      glow[i] = 100 * lightness(profile.T(t[i]) / brightest);
    }
    let d = 0, thick = 0, thin = 0;
    for (let i = 0; i < TONE_BINS; i++) {
      const slope = i === 0 ? 128 * Math.abs(glow[1] - glow[0]) : i === TONE_BINS - 1 ? 128 * Math.abs(glow[i] - glow[i - 1]) : 64 * Math.abs(glow[i + 1] - glow[i - 1]);
      const shares = cellShare[i], contrasts = cellContrast[i];
      for (let c = 0; c < shares.length; c++) d += shares[c] * (1 - Math.exp(-(slope * contrasts[c]) / 3));
      if (t[i] >= tone.tMax - 0.0005) thick += binShare[i];
      if (t[i] <= tone.tMin + 0.0005) thin += binShare[i];
    }
    return { d, thick, thin };
  };
}

const round2 = (x: number): number => Math.round(x * 100) / 100 + 0; // + 0: never −0

/** AT-18: the candidates, each rounded to two decimals. Version 1.3: the gammas span the whole Gamma setting, 0.25 to 4 (C-04). */
export const BRIGHTNESS_STEPS: readonly number[] = Object.freeze(Array.from({ length: 41 }, (_, k) => round2(-0.4 + 0.02 * k)));
export const CONTRAST_STEPS: readonly number[] = Object.freeze(Array.from({ length: 29 }, (_, k) => round2(-0.5 + 0.05 * k)));
export const GAMMA_STEPS: readonly number[] = Object.freeze(Array.from({ length: 41 }, (_, k) => round2(0.25 * Math.pow(16, k / 40))));

/** What the search found. */
export interface SearchResult extends ToneValues {
  /** D of the values in force, and of the winner (AT-19). */
  before: number;
  after: number;
  /** AT-19: after / before − 1. */
  gain: number;
  /** AT-17: the winner's score. */
  score: number;
  /** How many settings were scored. */
  tried: number;
}

/** What Auto tone found: the search's result, and the faces the finder found in all the photos; null with no finder. */
export interface AutoToneResult extends SearchResult {
  faces: number | null;
}

/**
 * AT-16 to AT-19: the search, given the table of the job's photos and the tone settings in force. The limits of
 * AT-16 come from b = 0, c = 0 and γ = 1; the highest score wins, the first of equal scores in the order of b, then
 * c, then γ, each rising.
 */
export function searchTone(table: Float64Array, tone: ToneSettings): SearchResult {
  const detail = detailScorer(table, tone);
  const plain = detail({ brightness: 0, contrast: 0, gamma: 1 });
  const thickLimit = Math.max(0.02, plain.thick), thinLimit = Math.max(0.02, plain.thin);
  let best: (ToneValues & { score: number; d: number }) | null = null;
  let tried = 0;
  for (const brightness of BRIGHTNESS_STEPS) {
    for (const contrast of CONTRAST_STEPS) {
      for (const gamma of GAMMA_STEPS) {
        const s = detail({ brightness, contrast, gamma });
        const score = s.d - 4 * Math.max(0, s.thick - thickLimit) - 4 * Math.max(0, s.thin - thinLimit);
        tried++;
        if (best === null || score > best.score) best = { brightness, contrast, gamma, score, d: s.d };
      }
    }
  }
  const before = detail(tone).d;
  return { brightness: best!.brightness, contrast: best!.contrast, gamma: best!.gamma, before, after: best!.d, gain: best!.d / before - 1, score: best!.score, tried };
}

/**
 * AT-10 to AT-19: the search for the job's photos as the shape takes them, with the tone settings in force. AT-36:
 * with a face finder, Favor faces is on: each photo's faces weigh five times the rest of it.
 */
export function autoTone(photos: readonly Rgba8[], tone: ToneSettings, finder: Cascade | null = null): AutoToneResult {
  const pictures = photos.map(workingPicture);
  if (!finder) return { ...searchTone(toneTable(pictures), tone), faces: null };
  const faces = pictures.map((p) => findFaces(finder, p).faces);
  const weights = pictures.map((p, k) => (faces[k].length > 0 ? faceWeights(p, faces[k]) : null));
  return { ...searchTone(toneTable(pictures, weights), tone), faces: faces.reduce((n, f) => n + f.length, 0) };
}

// ---- AT-01 to AT-04: the button on the page.

/** AT-03: the gain the values change at. */
export const LEAST_GAIN = 0.01;

/** The three values as their boxes show them. */
export interface ToneTexts {
  brightness: string;
  contrast: string;
  gamma: string;
}

/** AT-01 as AP-09 has it, for both searches. */
export const AUTO_TONE_HINT = 'Tries thousands of settings of Brightness, Contrast and Gamma, and keeps the ones that suit this photo best.';
/** AT-02, as DC-07 has it, for photos and for maps. */
export const AUTO_TONE_RUNNING = 'Finding the best settings…';
/** AT-03 v1.2: under a gain of 1%, for a planet map. */
export const AUTO_TONE_SAME = 'No setting the search tried shows more detail, so nothing changed.';
/** AP-09: the search for photos and art finds what the three boxes already hold. */
export const PHOTO_TONE_SAME = 'Auto tone already picks these settings, so nothing changed.';

/** AP-01: which search Auto tone runs: version 1.3's for a planet map, AP-02 to AP-08's for photos and art. */
export type ToneSearch = 'maps' | 'photos';

/** AP-01: version 1.3's search on the dome with the photo kind Map; everywhere else the search for photos and art. */
export const toneSearchFor = (shape: string, photoKind: string): ToneSearch => (shape === 'dome' && photoKind === 'map' ? 'maps' : 'photos');

const valuesText = (v: ToneTexts) => `Brightness ${v.brightness.trim()}, Contrast ${v.contrast.trim()}, Gamma ${v.gamma.trim()}`;

/** AP-09: the line after the search for photos changed the values, with no share of detail: "Brightness -0.16, Contrast 0.05, Gamma 0.76." */
export const photosText = (values: ToneTexts): string => `${valuesText(values)}.`;

/** AP-09: whether the three boxes already hold the winner, each by its value. */
export function holdsValues(boxes: ToneTexts, values: ToneValues): boolean {
  const holds = (text: string, value: number) => text.trim() !== '' && Number(text) === value;
  return holds(boxes.brightness, values.brightness) && holds(boxes.contrast, values.contrast) && holds(boxes.gamma, values.gamma);
}

/**
 * AT-03: the line after a change, with the gain in whole percent. With no visible detail at all in force the gain
 * has no size, and the line says only that there is more.
 */
export function changedText(values: ToneTexts, gain: number): string {
  return Number.isFinite(gain) ? `${valuesText(values)}: about ${Math.round(100 * gain)}% more visible detail than before.` : `${valuesText(values)}: more visible detail than before.`;
}

/** AT-04: the line after Undo. */
export const backText = (values: ToneTexts): string => `Back to ${valuesText(values)}.`;

/**
 * AT-37 v1.2: with Favor faces on, the second sentence: what the finder found, or, with `faces` null, that it could not
 * be loaded (AT-31).
 */
export function facesText(faces: number | null): string {
  if (faces === null) return 'The face finder could not be loaded.';
  if (faces === 0) return 'It found no face.';
  return faces === 1 ? 'It favored 1 face.' : `It favored ${faces} faces.`;
}

/** AT-31: the face finder's cascade, input F1, as every build of the site ships it beside the page. */
export const FACE_FINDER_FILE = 'facefinder.bin';

/** AT-30 as AP-09 has it. */
export const FAVOR_FACES_HINT = 'Looks for faces in the photo, on this device, and puts any it is sure of first.';
/** AT-30: the browser keeps the switch as FC-03 keeps the tone values; a project does not save it. */
export const FAVOR_FACES_KEY = 'lithophun.favor-faces.v1';

/** AT-30: on by default, and as it was left. */
export function loadFavorFaces(store: KeyValueStore | null): boolean {
  return valueOrNone(store, FAVOR_FACES_KEY) !== false;
}

export function saveFavorFaces(store: KeyValueStore | null, on: boolean): void {
  writeValue(store, FAVOR_FACES_KEY, on);
}

/** AT-03: each value as its box shows it once set. */
export const toneTexts = (v: ToneValues): ToneTexts => ({ brightness: formatValue(v.brightness), contrast: formatValue(v.contrast), gamma: formatValue(v.gamma) });

/**
 * AT-02 to AT-04: one search at a time, which stops when what it uses changes; the values it finds, and Undo. `uses`
 * names everything the search uses (the photos, the shape and the tone settings) and `tone` the tone settings alone,
 * each as one string; the page makes them, and tells the state of every change.
 */
export class AutoToneState {
  private search: { id: number; uses: string; favor: boolean; kind: ToneSearch } | null = null;
  /** AT-37: the second sentence of the line, with Favor faces on. */
  private said = '';
  /** AT-03, AP-09: the line once the values found are set. */
  private toSay = '';
  private undoTo: { values: ToneTexts; tone: string } | null = null;
  private searches = 0;
  /** The line under the button. */
  line = '';

  get running(): boolean {
    return this.search !== null;
  }

  /** AT-04: Undo stands beside the button. */
  get canUndo(): boolean {
    return this.undoTo !== null;
  }

  /**
   * AT-02: the button pressed, with Favor faces on or off (AT-30), for the search AP-01 gives: the number of the search
   * to run, or null while one runs, when the press does nothing.
   */
  press(uses: string, favor = false, kind: ToneSearch = 'maps'): number | null {
    if (this.search) return null;
    this.search = { id: ++this.searches, uses, favor, kind };
    this.line = AUTO_TONE_RUNNING;
    return this.search.id;
  }

  /** Whether search `id` still runs: it has not ended or stopped. */
  runs(id: number): boolean {
    return this.search?.id === id;
  }

  /**
   * AT-02, AT-04: what the page shows may have changed. A search whose photos, shape or settings changed stops, and
   * the line empties; the page then ends it. Undo goes once a tone setting changes. True when the search stopped.
   */
  changed(uses: string, tone: string): boolean {
    if (this.undoTo && this.undoTo.tone !== tone) this.undoTo = null;
    if (!this.search || this.search.uses === uses) return false;
    this.search = null;
    this.line = '';
    return true;
  }

  /**
   * AT-03, AP-09: search `id` ended with `result`, or null if it could not run. The values to set, as their boxes will
   * show them: for a planet map when its gain is 1% or more, and for photos and art unless the three boxes, `boxes`,
   * already hold the winner. Else null, and the line says why. A search that stopped meanwhile counts for nothing.
   */
  finished(id: number, result: AutoToneResult | PhotoToneResult | null, boxes: ToneTexts | null = null): ToneTexts | null {
    if (!this.search || this.search.id !== id) return null;
    const { favor, kind } = this.search;
    this.search = null;
    if (!result) {
      this.line = '';
      return null;
    }
    this.said = favor ? ` ${facesText(result.faces)}` : '';
    const values = toneTexts(result);
    if (kind === 'photos' || !('gain' in result)) {
      if (boxes !== null && holdsValues(boxes, result)) {
        this.line = `${PHOTO_TONE_SAME}${this.said}`;
        return null;
      }
      this.toSay = photosText(values);
      return values;
    }
    if (!(result.gain >= LEAST_GAIN)) {
      this.line = `${AUTO_TONE_SAME}${this.said}`;
      return null;
    }
    this.toSay = changedText(values, result.gain);
    return values;
  }

  /** AT-03, AT-04: the page set the values found in place of `before`; `tone` names the tone settings now, which Undo stands for. */
  set(before: ToneTexts, tone: string): void {
    this.undoTo = { values: before, tone };
    this.line = `${this.toSay}${this.said}`;
  }

  /** AT-04: Undo pressed: the values to put back, which the page sets and then tells `back`. */
  undo(): ToneTexts | null {
    const to = this.undoTo;
    this.undoTo = null;
    return to?.values ?? null;
  }

  /** AT-04: the values are back. */
  back(values: ToneTexts): void {
    this.line = backText(values);
  }
}
