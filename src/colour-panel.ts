// The colour panel: a flat panel printed lying
// down in four filaments. Three colour bodies on the bed side mix the photo's
// colour; the white body on the lamp side carries the brightness relief.
// Rules CO-05 to CO-18, CO-23, CO-30 to CO-34 and CO-72.

import type { Mesh } from './mesh.js';
import type { Rgba8 } from './png.js';
import type { PhotoFit } from './cylinder.js';
import { Refusal } from './refusal.js';
import { dec, enc, resample, type LuminanceImage } from './photo.js';
import { GENERIC_WHITE } from './profile.js';
import { panelCounts, panelGrid, photoRect } from './panel.js';
import { applyLimits, smallestPitch, type TriangleLimits } from './limits.js';
import {
  checkTrio, DEFAULT_SLOTS, displayHex, slotProfile, whiteProfile,
  type ColourProfile, type SlotSpec, type TrioCheck, type WhiteSpec,
} from './colour.js';
import { checkStackSettings, layerLimits, lineRows, makeStack, rowOffset, separate, targetOf, wholeLayers, type LayerLimits, type Stack } from './separation.js';

export interface ColourPanelSettings {
  /** PA-01: 10 to 1000 mm; 100 mm for this shape (CO-05). */
  width: number;
  /** PA-02: 10 to 1000 mm; follows from the width and the photo with lock on (PA-07). */
  height: number;
  /** PA-03. */
  lock: boolean;
  /** C-14. */
  fit: PhotoFit;
  /** C-11 to C-13. */
  borderStyle: 'thick' | 'thin';
  borderWidth: number;
  borderThickness?: number;
  /** C-05, C-06: the white body's range (CO-07). */
  tMin: number;
  tMax: number;
  /** CO-10: 0.4 mm for this shape. */
  pitch: number;
  /** CO-09: C-18's layer height, 0.08 mm for this shape; the first layer is also h. */
  layerHeight: number;
  /** C-18, for C-31 and for CO-34's lines. */
  lineWidth: number;
  /** CO-08: 0.16 to 2.0 mm. */
  tc: number;
  /** CO-11: 0 to 2. */
  saturation: number;
  /** CO-12: C-04 on each channel. */
  brightness: number;
  contrast: number;
  gamma: number;
  /** CO-07: the white filament, as chosen under Tone (C-10). */
  profile: WhiteSpec;
  /** CO-06: slots 1 to 3. */
  slots: readonly SlotSpec[];
  /** WR-31: the page's triangle limits; absent, C-36 and C-37 apply. */
  limits?: TriangleLimits;
}

export const COLOUR_PANEL_DEFAULTS: Readonly<ColourPanelSettings> = Object.freeze({
  width: 100,
  height: 100,
  lock: true,
  fit: 'keep',
  borderStyle: 'thick',
  borderWidth: 2,
  borderThickness: undefined,
  tMin: 0.8,
  tMax: 3.0,
  pitch: 0.4,
  layerHeight: 0.08,
  lineWidth: 0.4,
  tc: 0.8,
  saturation: 1,
  brightness: 0,
  contrast: 0,
  gamma: 1,
  profile: GENERIC_WHITE,
  slots: DEFAULT_SLOTS,
});

/** CO-72: the print note. */
export function colourPrintNote(h: number): string {
  return (
    `Print flat with the picture side on the bed. Use a layer height of ${+h.toFixed(3)} mm for every layer, the first included. ` +
    'Turn on Detect thin wall in the slicer, so that the fine color lines print. ' +
    'Use 100% infill. Give each part the filament its name says. Light it from the white side.'
  );
}

/** CO-52: shown beside a picked colour. */
export const PICKED_NOTE = 'A measured color profile is more accurate than a picked color.';

/** CO-18: triangles of body 1 (dense top, coarse bed face) and of each other body (two dense faces). */
export function bodyTriangles(nU: number, nV: number): [number, number, number, number] {
  const dense = 4 * nU * nV + 4 * nU + 4 * nV;
  return [panelCounts(nU, nV).triangles, dense, dense, dense];
}

export function colourPanelTriangles(width: number, height: number, pitch: number): number {
  const { nU, nV } = panelGrid(width, height, pitch);
  return bodyTriangles(nU, nV).reduce((a, b) => a + b, 0);
}

/** WR-31, WR-32: the smallest pitch from `pitch`, in 0.001 mm steps, at which the panel has at most `level` triangles. */
export function colourPitchUnder(width: number, height: number, pitch: number, level: number): number {
  return smallestPitch(pitch, level, (p) => colourPanelTriangles(width, height, p));
}

function inRange(rule: string, name: string, value: number, lo: number, hi: number): void {
  if (!Number.isFinite(value)) throw new Refusal(rule, `${name} is not a number`);
  if (value < lo || value > hi) throw new Refusal(rule, `${name} ${value} is outside ${lo} to ${hi}`);
}

/** PA-07: W − 2·w_b = a · (H − 2·w_b), solved for H. */
export function colourLockedHeight(s: { width: number; borderWidth: number }, aspect: number): number {
  return (s.width - 2 * s.borderWidth) / aspect + 2 * s.borderWidth;
}

/** The same rule solved for W, for a page where the height was edited. */
export function colourLockedWidth(s: { height: number; borderWidth: number }, aspect: number): number {
  return aspect * (s.height - 2 * s.borderWidth) + 2 * s.borderWidth;
}

export interface CheckedColourPanel {
  settings: ColourPanelSettings;
  warnings: string[];
  /** Bodies 1 to 4. */
  profiles: [ColourProfile, ColourProfile, ColourProfile, ColourProfile];
  trio: TrioCheck;
  stack: Stack;
  limits: LayerLimits;
}

/** The panel's settings checks, CO-19 to CO-22 on the three filaments, and the stack. Throws a Refusal that names the rule. */
export function checkColourPanel(input: ColourPanelSettings, aspect: number): CheckedColourPanel {
  const s: ColourPanelSettings = { ...input, slots: [...(input.slots ?? DEFAULT_SLOTS)] };
  inRange('PA-01', 'width', s.width, 10, 1000);
  if (typeof s.lock !== 'boolean') throw new Refusal('PA-03', 'lock proportions must be on or off');
  if (s.fit !== 'keep' && s.fit !== 'fill') throw new Refusal('C-14', `photo fit ${String(s.fit)} is not Keep proportions or Fill`);
  inRange('C-07', 'pitch', s.pitch, 0.05, 2.5);
  inRange('C-04', 'brightness', s.brightness, -1, 1);
  inRange('C-04', 'contrast', s.contrast, -0.95, 0.95);
  inRange('C-04', 'gamma', s.gamma, 0.25, 4);
  inRange('CO-11', 'saturation', s.saturation, 0, 2);
  const stackSettings = { h: s.layerHeight, tc: s.tc, tMin: s.tMin, tMax: s.tMax };
  checkStackSettings(stackSettings); // CO-08, CO-09, C-05, C-06, C-30, before the border's own range (C-13)
  if (s.borderStyle !== 'thick' && s.borderStyle !== 'thin') throw new Refusal('C-11', 'border style must be Thick or Thin');
  inRange('C-12', 'border width', s.borderWidth, 0, 50);
  inRange('C-13', 'border thickness', s.borderThickness ?? s.tMax, s.tMin, 20.0);
  inRange('C-18', 'line width', s.lineWidth, 0.2, 1.2);
  if (s.slots.length !== 3) throw new Refusal('CO-06', `the color panel takes three color filaments, not ${s.slots.length}`);

  if (s.lock) {
    const h = colourLockedHeight(s, aspect);
    if (!(h >= 10 && h <= 1000)) throw new Refusal('PA-02', `with lock on, the height follows from the width and the photo: ${h.toFixed(1)} mm is outside 10 to 1000`);
    s.height = h;
  }
  inRange('PA-02', 'height', s.height, 10, 1000);
  if (2 * s.borderWidth > s.height - 2 * s.pitch || 2 * s.borderWidth > s.width - 2 * s.pitch) throw new Refusal('C-34', 'the border leaves no picture');

  const slots = s.slots.map(slotProfile);
  const white = whiteProfile(s.profile);
  const profiles = [slots[0], slots[1], slots[2], white] as CheckedColourPanel['profiles'];
  const stack = makeStack(stackSettings, profiles); // CO-08, CO-09, C-05, C-06, C-30
  const limits = layerLimits(stackSettings); // CO-16
  const trio = checkTrio(slots);
  if (trio.refusal) throw new Refusal('CO-19', trio.refusal);

  const triangles = colourPanelTriangles(s.width, s.height, s.pitch);
  const overWarning = applyLimits(triangles, s.limits, (level) => colourPitchUnder(s.width, s.height, s.pitch, level));
  const warnings: string[] = [...trio.warnings];
  const levels = limits.hi[3] - limits.lo[3] + 1;
  if (levels < 16) warnings.push(`C-35: the white body has ${levels} thickness ${levels === 1 ? 'level' : 'levels'}, under 16`);
  if (s.tMin < 2 * s.lineWidth) warnings.push('C-31: the thinnest wall is under two lines');
  if (s.tMax > 5.0) warnings.push('C-32: little light will pass');
  if (s.pitch > 0.5) warnings.push('C-33: the picture will look coarse');
  if (overWarning) warnings.push(overWarning);
  return { settings: s, warnings, profiles, trio, stack, limits };
}

/** The built-in cyan, magenta and yellow over the same white, for CO-23's comparison. */
export function builtinStack(checked: CheckedColourPanel): Stack {
  const builtins = DEFAULT_SLOTS.map(slotProfile);
  return makeStack(checked.stack.settings, [builtins[0], builtins[1], builtins[2], checked.profiles[3]]);
}

function sameAsBuiltins(slots: readonly SlotSpec[]): boolean {
  return slots.every((slot, k) => slot.kind === 'builtin' && slot.colour === (DEFAULT_SLOTS[k] as { colour: string }).colour);
}

export interface ColourRect {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface ColourSamples {
  nU: number;
  nV: number;
  rect: ColourRect;
  /** Whole layers of bodies 1 to 4 (CO-34; CO-17 at the border), four per sample; samples row by row from the top (j = 0), i rising. */
  layers: Int32Array;
  /**
   * CO-35: the thicknesses in mm before CO-34, laid out as `layers`: CO-33's at a photo sample, and at a border sample
   * CO-17's, whose layers are whole already. Null unless asked for.
   */
  thickness: Float64Array | null;
  inPhoto: Uint8Array;
  /** CO-23: photo samples, and how many lie within ΔE_OK 0.05 of their target with these filaments and with the built-ins. */
  photoSamples: number;
  matched: number;
  builtinMatched: number;
}

/** CO-30: R, G and B in linear light, each blended over white, as three images I-04 can resample. */
export function linearChannels(photo: Rgba8): [LuminanceImage, LuminanceImage, LuminanceImage] {
  const { width, height, data } = photo;
  const table = new Float64Array(256);
  for (let q = 0; q < 256; q++) table[q] = dec(q / 255);
  const planes = [0, 1, 2].map(() => new Float64Array(width * height));
  for (let p = 0, o = 0; p < width * height; p++, o += 4) {
    const alpha = data[o + 3] / 255;
    for (let c = 0; c < 3; c++) planes[c][p] = alpha * table[data[o + c]] + (1 - alpha);
  }
  return planes.map((y) => ({ width, height, y })) as [LuminanceImage, LuminanceImage, LuminanceImage];
}

/** CO-12: brightness, contrast and gamma on one channel's sRGB-encoded value, as I-05 acts on V; back in linear light. */
export function channelAdjuster(s: { brightness: number; contrast: number; gamma: number }): (c: number) => number {
  const k = Math.tan(((s.contrast + 1) * Math.PI) / 4);
  return (c) => {
    const v1 = Math.min(1, Math.max(0, 0.5 + (enc(c) - 0.5) * k + s.brightness / 2));
    return dec(Math.pow(v1, 1 / s.gamma));
  };
}

/** CO-14: the photo rectangle (PA-12) in the XY plane. */
export function colourRect(s: ColourPanelSettings, aspect: number): ColourRect {
  const r = photoRect(
    { width: s.width, height: s.height, pitch: s.pitch, borderWidth: s.borderWidth, bottomBand: s.borderWidth, borderValue: 0, wholePictureArea: s.lock || s.fit === 'fill', tone: undefined as never },
    aspect,
  );
  return { x0: r.x0, x1: r.x1, y0: r.z0, y1: r.z1 };
}

/**
 * CO-14, CO-17, CO-30 to CO-34 on the n_u × n_v grid of the settings' pitch:
 * each photo sample is separated, then takes the whole layers of its line of
 * the print; a border sample (PA-11), or one outside the photo rectangle
 * (PA-13), has each colour body at h and the white body at the border's
 * thickness, rounded down to a whole layer but not below the white body's
 * lower limit. `compare` scores the built-in filaments too (CO-23), and
 * `unrounded` keeps the thicknesses before CO-34 (CO-35).
 */
export function colourSamples(photo: Rgba8, checked: CheckedColourPanel, nU: number, nV: number, { compare = true, unrounded = false } = {}): ColourSamples {
  const s = checked.settings;
  const { width: W, height: H, borderWidth: wb } = s;
  const h = s.layerHeight;
  const rect = colourRect(s, photo.width / photo.height);
  const { x0, x1, y0, y1 } = rect;
  const channels = linearChannels(photo);
  const adjust = channelAdjuster(s);
  const fu = (photo.width * (W / nU)) / (x1 - x0); // PA-14
  const fv = (photo.height * (H / nV)) / (y1 - y0);
  const eps = 1e-9;
  const builtins = compare && !sameAsBuiltins(s.slots) ? builtinStack(checked) : null;

  const cols = nU + 1;
  const layers = new Int32Array(4 * cols * (nV + 1));
  const thickness = unrounded ? new Float64Array(layers.length) : null;
  const inPhoto = new Uint8Array(cols * (nV + 1));
  const borderValue = s.borderStyle === 'thick' ? (s.borderThickness ?? s.tMax) : s.tMin;
  // CO-17: a border sample's four bodies, in whole layers and in mm.
  const borderLayers = Int32Array.of(1, 1, 1, Math.max(checked.limits.lo[3], Math.floor(borderValue / h + 1e-9)));
  const borderMm = Float64Array.from(borderLayers, (count) => count * h);
  const n = new Int32Array(4);
  const rows = lineRows(s.lineWidth, s.pitch); // CO-34 (a)
  let photoSamples = 0, matched = 0, builtinMatched = 0;
  for (let j = 0; j <= nV; j++) {
    const offset = rowOffset(j, rows); // CO-34 (b)
    const y = H - (j * H) / nV;
    const rowBorder = H - y < wb - eps || y < wb - eps; // PA-11
    const rowInRect = y >= y0 - eps && y <= y1 + eps; // PA-13, edges included
    const cv = (photo.height * (y1 - y)) / (y1 - y0);
    for (let i = 0; i <= nU; i++) {
      const x = (i * W) / nU;
      const k = j * cols + i;
      const border = rowBorder || x < wb - eps || W - x < wb - eps;
      if (!border && rowInRect && x >= x0 - eps && x <= x1 + eps) {
        // Seen from the bed side the picture reads correctly, so c_u runs from the right (CO-14, PA-15).
        const cu = photo.width - (photo.width * (x - x0)) / (x1 - x0);
        const R = adjust(resample(channels[0], cu, cv, fu, fv));
        const G = adjust(resample(channels[1], cu, cv, fu, fv));
        const B = adjust(resample(channels[2], cu, cv, fu, fv));
        const target = targetOf(checked.stack, R, G, B, s.saturation);
        const sep = separate(checked.stack, target);
        wholeLayers(sep.t, h, checked.limits, offset, n); // CO-34 (c), (d)
        layers.set(n, 4 * k);
        thickness?.set(sep.t, 4 * k);
        inPhoto[k] = 1;
        photoSamples++;
        if (sep.dE <= 0.05) matched++;
        if (builtins) {
          if (separate(builtins, target).dE <= 0.05) builtinMatched++;
        } else if (sep.dE <= 0.05) builtinMatched++;
      } else {
        layers.set(borderLayers, 4 * k);
        thickness?.set(borderMm, 4 * k);
      }
    }
  }
  return { nU, nV, rect, layers, thickness, inPhoto, photoSamples, matched, builtinMatched };
}

/**
 * CO-18: body k's mesh. `lower` and `upper` give each sample's interface in
 * whole layers (row by row from the top); a null lower is the bed, z = 0,
 * drawn as slice 1's coarse smooth face (M-11 to M-13). Points: the upper
 * surface row by row, then the lower surface: row by row when dense, or the
 * bed's top row, bottom row, and left and right columns without their end
 * points (M-31). Triangles: upper face (M-10, M-03), lower face (M-03
 * reversed, or M-11 to M-13), then the walls (M-14 to M-17).
 */
export function bodyMesh(nU: number, nV: number, W: number, H: number, h: number, lower: Int32Array | null, upper: Int32Array): Mesh {
  const cols = nU + 1;
  const grid = cols * (nV + 1);
  const coarse = lower === null;
  const points = grid + (coarse ? 2 * nU + 2 * nV : grid);
  const positions = new Float64Array(3 * points);
  const xs = (i: number) => (i * W) / nU;
  const ys = (j: number) => H - (j * H) / nV;
  let w = 0;
  const put = (x: number, y: number, z: number) => {
    positions[w++] = x;
    positions[w++] = y;
    positions[w++] = z;
  };
  for (let j = 0; j <= nV; j++) for (let i = 0; i <= nU; i++) put(xs(i), ys(j), upper[j * cols + i] * h);
  const base = grid;
  let s: (i: number, j: number) => number;
  if (coarse) {
    const topBase = base, bottomBase = topBase + cols, leftBase = bottomBase + cols, rightBase = leftBase + (nV - 1);
    for (let i = 0; i <= nU; i++) put(xs(i), ys(0), 0);
    for (let i = 0; i <= nU; i++) put(xs(i), ys(nV), 0);
    for (let j = 1; j < nV; j++) put(xs(0), ys(j), 0);
    for (let j = 1; j < nV; j++) put(xs(nU), ys(j), 0);
    s = (i, j) => {
      if (j === 0) return topBase + i;
      if (j === nV) return bottomBase + i;
      if (i === 0) return leftBase + j - 1;
      if (i === nU) return rightBase + j - 1;
      throw new Error(`bed point (${i}, ${j}) is not kept`);
    };
  } else {
    for (let j = 0; j <= nV; j++) for (let i = 0; i <= nU; i++) put(xs(i), ys(j), lower[j * cols + i] * h);
    s = (i, j) => base + j * cols + i;
  }
  if (w !== positions.length) throw new Error('color body point count mismatch');

  const r = (i: number, j: number) => j * cols + i;
  const dense = 4 * nU * nV + 4 * nU + 4 * nV;
  const triangles = coarse ? panelCounts(nU, nV).triangles : dense;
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
  if (coarse) {
    for (let i = 1; i <= nU - 2; i++) {
      tri(s(i, 0), s(i + 1, 0), s(i + 1, nV));
      tri(s(i, 0), s(i + 1, nV), s(i, nV));
    }
    for (let j = 0; j < nV; j++) tri(s(0, j), s(1, 0), s(0, j + 1));
    tri(s(0, nV), s(1, 0), s(1, nV));
    for (let j = 0; j < nV; j++) tri(s(nU - 1, 0), s(nU, j), s(nU, j + 1));
    tri(s(nU - 1, 0), s(nU, nV), s(nU - 1, nV));
  } else {
    for (let j = 0; j < nV; j++) {
      for (let i = 0; i < nU; i++) {
        const a = s(i, j), b = s(i + 1, j), c = s(i + 1, j + 1), d = s(i, j + 1);
        if ((i + j) % 2 === 0) {
          tri(a, c, d);
          tri(a, b, c);
        } else {
          tri(a, b, d);
          tri(b, c, d);
        }
      }
    }
  }
  for (let i = 0; i < nU; i++) {
    tri(r(i, 0), r(i + 1, 0), s(i + 1, 0));
    tri(r(i, 0), s(i + 1, 0), s(i, 0));
  }
  for (let i = 0; i < nU; i++) {
    tri(r(i, nV), s(i + 1, nV), r(i + 1, nV));
    tri(r(i, nV), s(i, nV), s(i + 1, nV));
  }
  for (let j = 0; j < nV; j++) {
    tri(r(0, j), s(0, j), s(0, j + 1));
    tri(r(0, j), s(0, j + 1), r(0, j + 1));
  }
  for (let j = 0; j < nV; j++) {
    tri(r(nU, j), r(nU, j + 1), s(nU, j + 1));
    tri(r(nU, j), s(nU, j + 1), s(nU, j));
  }
  if (k !== indices.length) throw new Error('color body triangle count mismatch');
  return { positions, indices };
}

export interface ColourPanelModel {
  settings: ColourPanelSettings;
  warnings: string[];
  trio: TrioCheck;
  nU: number;
  nV: number;
  rect: ColourRect;
  /** Whole layers of bodies 1 to 4 (CO-34), four per sample. */
  layers: Int32Array;
  inPhoto: Uint8Array;
  /** CO-15: the interfaces z_1 to z_4 at each sample, in whole layers. */
  interfaces: Int32Array[];
  /** Bodies 1 to 4 (CO-18), already in place, the bed at z = 0 and the panel's corner at the origin (G-02). */
  bodies: Mesh[];
  /** Each body's thickness map in mm, for M-41, and its own minimum. */
  bodyThickness: Float64Array[];
  bodyMinimum: number[];
  /** CO-70: "1 cyan" … "4 white", and each body's display colour. */
  names: string[];
  colours: string[];
  /** CO-73. */
  triangles: number[];
  total: number;
  /** The panel's depth, the largest z_4. */
  depth: number;
  /** CO-23, as fractions. */
  matchScore: number;
  builtinScore: number;
  /** CO-31. */
  Ld: number;
}

/** CO-15: interfaces from layers. */
export function interfacesOf(layers: Int32Array, samples: number): Int32Array[] {
  const z = [0, 1, 2, 3].map(() => new Int32Array(samples));
  for (let k = 0; k < samples; k++) {
    let sum = 0;
    for (let b = 0; b < 4; b++) {
      sum += layers[4 * k + b];
      z[b][k] = sum;
    }
  }
  return z;
}

/** Builds the colour panel: checks, separation, whole layers and the four bodies. */
export function buildColourPanel(photo: Rgba8, input: Partial<ColourPanelSettings> = {}): ColourPanelModel {
  const merged: ColourPanelSettings = { ...COLOUR_PANEL_DEFAULTS, ...input };
  const checked = checkColourPanel(merged, photo.width / photo.height);
  const s = checked.settings;
  const h = s.layerHeight;
  const { nU, nV } = panelGrid(s.width, s.height, s.pitch);
  const samples = colourSamples(photo, checked, nU, nV);
  const count = (nU + 1) * (nV + 1);
  const interfaces = interfacesOf(samples.layers, count);
  const bodies = [0, 1, 2, 3].map((b) => bodyMesh(nU, nV, s.width, s.height, h, b === 0 ? null : interfaces[b - 1], interfaces[b]));
  const bodyThickness = [0, 1, 2, 3].map((b) => {
    const t = new Float64Array(count);
    for (let k = 0; k < count; k++) t[k] = samples.layers[4 * k + b] * h;
    return t;
  });
  let depth = 0;
  for (let k = 0; k < count; k++) depth = Math.max(depth, interfaces[3][k] * h);
  const triangles = bodies.map((m) => m.indices.length / 3);
  const names = checked.profiles.map((p, k) => `${k + 1} ${p.name.slice(0, 80)}`);
  const colours = checked.profiles.map((p, k) => (k === 3 ? '#FFFFFF' : displayHex(p)));
  const share = (n: number) => (samples.photoSamples ? n / samples.photoSamples : 1);
  return {
    settings: s,
    warnings: checked.warnings,
    trio: checked.trio,
    nU,
    nV,
    rect: samples.rect,
    layers: samples.layers,
    inPhoto: samples.inPhoto,
    interfaces,
    bodies,
    bodyThickness,
    bodyMinimum: [h, h, h, s.tMin],
    names,
    colours,
    triangles,
    total: triangles.reduce((a, b) => a + b, 0),
    depth,
    matchScore: share(samples.matched),
    builtinScore: share(samples.builtinMatched),
    Ld: checked.stack.Ld,
  };
}
