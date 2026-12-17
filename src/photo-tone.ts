// Auto tone for photos and art (Auto tone for photos and art addendum v1.0, AP-02 to AP-08): the search that the
// cylinder, the nightlight shade and the dome with any photo kind but Map use (AP-01). A planet map on the dome keeps
// version 1.3's search of src/auto-tone.ts. This one aims the lit picture where tunings made by eye put it: the
// middle of the background low in the lit range, the faces spread wide, the brightest parts short of the thinnest
// wall, and no more of the picture at either wall than the photo itself puts there. Each photo's working picture
// (AT-11) makes three tables of its tones in 256 bins: all its blocks, those of its faces, and the rest (AP-02, AP-03),
// so the search of 39,729 settings (AP-08) never goes back to the photos.

import type { Rgba8 } from './png.js';
import { dec, lightness, toneMapper, type ToneSettings } from './photo.js';
import { genericWhite } from './profile.js';
import { GAMMA_STEPS, workingPicture, type ToneValues, type WorkingPicture } from './auto-tone.js';
import { findFaces, type Cascade, type Detection } from './face-finder.js';

/** AP-03: the tone bins. */
export const PHOTO_TONE_BINS = 256;

/** AP-03: a block's tone bin. */
export const photoToneBin = (v: number): number => Math.min(PHOTO_TONE_BINS - 1, Math.floor(PHOTO_TONE_BINS * v));

/**
 * AP-02: the face blocks of a working picture, 1 for each block whose center, at column x + 0.5 and row y + 0.5, lies
 * in the square of side equal to a face's size, centered on its row and column, edges included; 0 for the others.
 */
export function faceBlocks(picture: WorkingPicture, faces: readonly Detection[]): Uint8Array {
  const inFace = new Uint8Array(picture.width * picture.height);
  for (const f of faces) {
    const half = f.size / 2;
    for (let y = 0; y < picture.height; y++) {
      if (!(y + 0.5 >= f.row - half && y + 0.5 <= f.row + half)) continue;
      for (let x = 0; x < picture.width; x++) if (x + 0.5 >= f.col - half && x + 0.5 <= f.col + half) inFace[y * picture.width + x] = 1;
    }
  }
  return inFace;
}

/** AP-03: the shares by bin of all the blocks, of the face blocks and of the others, over all the job's photos together. */
export interface PhotoTables {
  all: Float64Array;
  face: Float64Array;
  rest: Float64Array;
  /** How many blocks there are, and how many of them are face blocks. */
  blocks: number;
  faceBlocks: number;
}

/**
 * AP-03: the three tables, each photo's face blocks given by `faces` (none where it gives none). With no face block,
 * face and rest are all; with every block a face block, rest is all. With no block at all, every share is 0.
 */
export function photoTables(pictures: readonly WorkingPicture[], faces: readonly (Uint8Array | null)[] = []): PhotoTables {
  const all = new Float64Array(PHOTO_TONE_BINS), face = new Float64Array(PHOTO_TONE_BINS), rest = new Float64Array(PHOTO_TONE_BINS);
  let blocks = 0, inFaces = 0;
  pictures.forEach((p, k) => {
    const inFace = faces[k];
    for (let b = 0; b < p.v.length; b++) {
      const i = photoToneBin(p.v[b]);
      all[i]++;
      blocks++;
      if (inFace?.[b]) {
        face[i]++;
        inFaces++;
      } else rest[i]++;
    }
  });
  const shares = (counts: Float64Array, total: number) => (total > 0 ? counts.map((n) => n / total) : counts);
  const allShares = shares(all, blocks);
  return {
    all: allShares,
    face: inFaces === 0 ? allShares.slice() : shares(face, inFaces),
    rest: inFaces === 0 || inFaces === blocks ? allShares.slice() : shares(rest, blocks - inFaces),
    blocks,
    faceBlocks: inFaces,
  };
}

/** AP-05: the first bin where a table's running sum reaches p, that is, is at least p − 10⁻¹²; the last bin if none does. */
export function reaches(table: Float64Array, p: number): number {
  let sum = 0;
  for (let i = 0; i < table.length; i++) {
    sum += table[i];
    if (sum >= p - 1e-12) return i;
  }
  return table.length - 1;
}

/** AP-05: the measures of the lit picture for one setting. */
export interface PhotoMeasures {
  contrast: number;
  middle: number;
  top: number;
  span: number;
  black: number;
  white: number;
  faceblack: number;
}

/**
 * AP-04, AP-05: works out, for any brightness, contrast and gamma with the other tone settings of `tone`, each bin's
 * thickness and lit lightness, Positive whatever the polarity, and from them the measures. Only bins that hold blocks
 * are worked out: the others count for nothing, and every bin where a running sum first reaches its mark holds some.
 */
export function photoMeasurer(tables: PhotoTables, tone: ToneSettings): (values: ToneValues) => PhotoMeasures {
  const profile = tone.profile ?? genericWhite();
  const brightest = profile.T(tone.tMin);
  const darkest = lightness(profile.T(tone.tMax) / brightest);
  const { all, face } = tables;
  const used = [...all.keys()].filter((i) => all[i] > 0);
  const ys = Float64Array.from({ length: PHOTO_TONE_BINS }, (_, i) => dec((i + 0.5) / PHOTO_TONE_BINS));
  const middleAt = reaches(tables.rest, 0.5), topAt = reaches(all, 0.98), lowAt = reaches(face, 0.1), highAt = reaches(face, 0.9);
  const t = new Float64Array(PHOTO_TONE_BINS), lit = new Float64Array(PHOTO_TONE_BINS);
  return ({ brightness, contrast, gamma }) => {
    const map = toneMapper({ ...tone, polarity: 'positive', brightness, contrast, gamma });
    let mean = 0;
    for (const i of used) {
      t[i] = map(ys[i]);
      lit[i] = (lightness(profile.T(t[i]) / brightest) - darkest) / (1 - darkest);
      mean += all[i] * lit[i];
    }
    let variance = 0, black = 0, white = 0, faceblack = 0;
    for (const i of used) {
      variance += all[i] * (lit[i] - mean) * (lit[i] - mean);
      if (t[i] >= tone.tMax - 0.0005) {
        black += all[i];
        faceblack += face[i];
      }
      if (t[i] <= tone.tMin + 0.0005) white += all[i];
    }
    return { contrast: Math.sqrt(variance), middle: lit[middleAt], top: lit[topAt], span: lit[highAt] - lit[lowAt], black, white, faceblack };
  };
}

/** AP-06: the goal for the middle and the limits at the walls, from the measures at b = 0, c = 0 and γ = 1. */
export interface PhotoGoal {
  goal: number;
  black: number;
  white: number;
  faceblack: number;
}

export function photoGoal(plain: PhotoMeasures): PhotoGoal {
  return { goal: Math.max(0.24, plain.middle - 0.2), black: Math.max(0.17, plain.black), white: Math.max(0.02, plain.white), faceblack: Math.max(0.1, plain.faceblack) };
}

/** AP-07: the score. */
export function photoScore(m: PhotoMeasures, g: PhotoGoal): number {
  return (
    m.contrast + 0.5 * m.span - 2 * Math.abs(m.middle - g.goal) - 2 * Math.max(0, m.top - 0.95) - 4 * Math.max(0, m.black - g.black) -
    4 * Math.max(0, m.white - g.white) - 4 * Math.max(0, m.faceblack - g.faceblack)
  );
}

const round2 = (x: number): number => Math.round(x * 100) / 100 + 0; // + 0: never −0

/** AP-08: the candidates, each rounded to two decimals; the gammas are version 1.3's. */
export const PHOTO_BRIGHTNESS_STEPS: readonly number[] = Object.freeze(Array.from({ length: 51 }, (_, k) => round2(-0.6 + 0.02 * k)));
export const PHOTO_CONTRAST_STEPS: readonly number[] = Object.freeze(Array.from({ length: 19 }, (_, k) => round2(-0.3 + 0.05 * k)));
export const PHOTO_GAMMA_STEPS: readonly number[] = GAMMA_STEPS;

/** What the search found: the winner, its score and how many settings were scored. */
export interface PhotoSearchResult extends ToneValues {
  score: number;
  tried: number;
}

/** What Auto tone for photos found: the search's result, and the faces the finder found in all the photos; null with no finder. */
export interface PhotoToneResult extends PhotoSearchResult {
  faces: number | null;
}

/** AP-06 to AP-08: the highest score wins; among equal scores, the first in the order of b, then c, then γ, each rising. */
export function searchPhotoTone(tables: PhotoTables, tone: ToneSettings): PhotoSearchResult {
  const measure = photoMeasurer(tables, tone);
  const goal = photoGoal(measure({ brightness: 0, contrast: 0, gamma: 1 }));
  let best: PhotoSearchResult | null = null;
  let tried = 0;
  for (const brightness of PHOTO_BRIGHTNESS_STEPS) {
    for (const contrast of PHOTO_CONTRAST_STEPS) {
      for (const gamma of PHOTO_GAMMA_STEPS) {
        const score = photoScore(measure({ brightness, contrast, gamma }), goal);
        tried++;
        if (best === null || score > best.score) best = { brightness, contrast, gamma, score, tried: 0 };
      }
    }
  }
  return { ...best!, tried };
}

/**
 * AP-02 to AP-08: the search for the job's photos as the shape takes them, with the tone settings in force. With a
 * face finder, Favor faces is on: each photo's faces with a score of 20 or more make its face blocks. Null for photos
 * with no block at all, where there is nothing to measure.
 */
export function photoTone(photos: readonly Rgba8[], tone: ToneSettings, finder: Cascade | null = null): PhotoToneResult | null {
  const pictures = photos.map(workingPicture);
  const faces = finder ? pictures.map((p) => findFaces(finder, p).faces) : null;
  const tables = photoTables(pictures, faces ? pictures.map((p, k) => faceBlocks(p, faces[k])) : []);
  if (tables.blocks === 0) return null;
  return { ...searchPhotoTone(tables, tone), faces: faces ? faces.reduce((n, f) => n + f.length, 0) : null };
}
