// Preview lighting: O7 (PV-01 to PV-12), with the lamp in place (PV-20 to
// PV-35). The dome is lit by its
// bulb instead, a line of lamps along its glass with no socket shade
// (DM-85 to DM-87). The lamp's colour is a black
// body's at its colour temperature (LK-01, LK-02), for every shape. Every colour the page shows comes
// from these functions, computed per vertex on the CPU, so the tests check
// exactly what is drawn. Lighting never touches a mesh (PV-10).

import { dec, enc } from './photo.js';
import { genericWhite, profileFrom, type FilamentProfile, type ProfileSpec } from './profile.js';

export type V3 = [number, number, number];

export interface Lighting {
  /** PV-01. Off gives PV-06's unlit view. */
  backlight: boolean;
  /** PV-02: whole numbers 1 to 9. */
  level: number;
  /** LK-01: the lamp's colour temperature in kelvin, 1800 to 6500, in place of PV-03's colour. */
  lampTemperature: number;
  /** PV-04: an sRGB colour as #rrggbb. */
  filamentColour: string;
  /** PV-20. Off gives PV-05's even back-light. */
  lampInPlace: boolean;
  /** PV-21, in mm; null means the shape's default. */
  lampZ: number | null;
  /** PV-22: 0 to 60 degrees, the half-angle of the cone round the lamp's base direction. */
  socketShade: number;
}

/**
 * LK-01: the lamp's colour temperature,
 * in kelvin: its range, the slider's step, the default (LK-05: the cool end,
 * for every shape) and the marks on the slider.
 */
export const LAMP_TEMPERATURE = Object.freeze({ lo: 1800, hi: 6500, step: 100, default: 6500, marks: Object.freeze([2700, 3000, 4000, 5000, 6500]) });

/** LK-05: the dome's presets that give the lamp a default of their own: Jupiter the usual household 2700 K, Mars the warm end. */
export const PRESET_LAMP_DEFAULTS: ReadonlyMap<string, number> = new Map([
  ['jupiter', 2700],
  ['mars', LAMP_TEMPERATURE.lo],
]);

/**
 * LK-05: the lamp's default for the shape now chosen and the dome's preset in
 * force (DM-81), by its id, or null for none or Your photo. 6500 K for every
 * shape, the dome included, but while the dome's Jupiter or Mars preset is in
 * force.
 */
export function lampDefault(shape: string, preset: string | null): number {
  return (shape === 'dome' && preset !== null ? PRESET_LAMP_DEFAULTS.get(preset) : undefined) ?? LAMP_TEMPERATURE.default;
}

export const LIGHTING_DEFAULTS: Readonly<Lighting> = Object.freeze({
  backlight: true,
  level: 5,
  lampTemperature: LAMP_TEMPERATURE.default,
  filamentColour: '#ffffff',
  lampInPlace: true,
  lampZ: null,
  socketShade: 30,
});

/** PV-35: the dark room behind a shade with its lamp in place. */
export const LAMP_BACKGROUND: V3 = [32, 32, 32];
/** Behind the even back-light and the unlit view (own choice; the spec sets only PV-35's). */
export const PLAIN_BACKGROUND: V3 = [70, 70, 70];
export const UNLIT_BACKGROUND: V3 = [225, 225, 222];

/** PV-12 with PV-34's two additions. */
export const HONESTY_NOTE =
  'The preview is an estimate. Filament, lamp and print settings change the real result. ' +
  'No part casts a shadow on another, and light reflected inside the shade is left out.';

/** A shape's preview mesh, as it is used (PV-40), with what the lighting needs per vertex. */
export interface PreviewData {
  shape: 'cylinder' | 'nightlight' | 'dome' | 'colour';
  positions: Float32Array;
  /** Surface normals, for the unlit view (PV-06). */
  normals: Float32Array;
  indices: Uint32Array;
  /** Wall thickness per vertex: its sample's t on the photo wall, T_b elsewhere (PV-33). */
  thickness: Float32Array;
  /** Where S is taken (PV-30, PV-32): the lit-face point of the vertex's sample, or the vertex itself. */
  litPoint: Float32Array;
  /** The lit face's normal there, pointing toward the lamp's side. */
  litNormal: Float32Array;
  /** 1 for photo-wall samples (their lit points set d_min); 0 for other parts, lit at their own position. */
  wall: Uint8Array;
  tMin: number;
  /** PV-09: the job's filament profile, the same one its tone curve uses. */
  profile: ProfileSpec;
  /** PV-21: the lamp is at lampOrigin + (0, 0, z), z within lampRange. */
  lampOrigin: V3;
  lampRange: [number, number];
  lampDefault: number;
  /** PV-23: the lamp's base direction. */
  lampBase: V3;
  /** Unit vector from the shape toward the Front viewer (PV-41). */
  front: V3;
  /** Whether the Below view applies (PV-41). */
  below: boolean;
  /** DM-99: whether the Below view looks straight up from under the lowest point (the dome), not 45° under the Front view. */
  straightBelow?: boolean;
  boundsMin: V3;
  boundsMax: V3;
  /** The shape's largest size, for the camera distance (PV-41, VF-04). */
  largest: number;
  /**
   * VF-01, VF-05: the model's width, depth and height in mm, as the Front view has them and as its settings give them,
   * the wall at its thickest all over. So neither the photo's relief nor the grid changes them.
   */
  size: V3;
  /** PV-07's preview pitch. */
  pitch: number;
  /** Photo-wall samples on each face. */
  samples: number;
  /** CO-35: the colour panel's r_c(t) per vertex, three per vertex; it takes the place of thickness, profile and filament colour. */
  transmission?: Float32Array;
  /** CO-36: the line the lamp moves along from lampOrigin; +Z when left out. */
  lampAxis?: V3;
  /** CO-36: a lamp that shines every way, so the socket shade does not apply. */
  shinesEveryWay?: boolean;
  /**
   * DM-85: the dome's bulb, as the point lamps along its glass. When it is
   * given, these light the preview in place of the lamp of PV-21 to PV-23.
   */
  bulb?: V3[];
  /** DM-86: 1 for vertices whose sample lies in the photo area (DM-33); S is scaled by the brightest of these. */
  photoArea?: Uint8Array;
  /** DM-93, the dome only: the sphere of radius R about its centre, which a drag can move the photo round; the view looks at its centre (VF-04). */
  sphere?: { centre: V3; radius: number };
  /** PM-01: the smooth face, which the drawing works out from the relief grid's points; the preview builds no grid for it. */
  smooth?: SmoothFace;
  /**
   * PM-02: a twice-round cylinder built half: the triangles indices[first] to
   * indices[first + count − 1], the half wall with its rims, are drawn again
   * turned half a turn about the axis, as is the smooth face.
   */
  halfTurn?: { first: number; count: number };
}

/**
 * PM-01: the smooth face opposite a relief grid. The grid's points are
 * vertices 0 to cols · rows − 1, point (i, j) at j · cols + i; the drawing
 * moves each to the smooth face's point (i, j): on a cylinder of radius r at
 * angle u and height v, on the plane y straight opposite, at the relief
 * point's own x and z (NL-36), or on a sphere of radius r at polar angle v and
 * azimuth u (the dome's direction, DM-34). Column i's u is u0 + i · du, row
 * j's v is v0 + j · dv; a plane has neither.
 */
export interface SmoothFace {
  kind: 'cylinder' | 'plane' | 'sphere';
  cols: number;
  rows: number;
  /** The relief grid's triangles, indices[first] to indices[first + count − 1], which the drawing draws again on this face. */
  first: number;
  count: number;
  r: number;
  y: number;
  u0: number;
  du: number;
  v0: number;
  dv: number;
  /** The face's normals, three a point, as its own grid had them: the unlit view shades it by them (PV-06). */
  normals: Float32Array;
  /**
   * DM-106, the sphere only: θ_p, where the pointed pole's cone touches the sphere. From there to the pole the face is
   * the cone, its point at polar angle v lying r / cos(v − θ_p) from the centre. Left out without the pointed pole.
   */
  cone?: number;
}

/**
 * PM-01: the smooth face's point (i, j), as the drawing works it out from the
 * preview's points (the view's shader does the same in 32-bit floats).
 */
export function smoothPoint(f: SmoothFace, i: number, j: number, positions: Float32Array): V3 {
  if (f.kind === 'plane') {
    const k = 3 * (j * f.cols + i);
    return [positions[k], f.y, positions[k + 2]];
  }
  const u = f.u0 + i * f.du, v = f.v0 + j * f.dv;
  if (f.kind === 'cylinder') return [f.r * Math.sin(u), -f.r * Math.cos(u), v];
  const r = f.cone !== undefined && v > f.cone ? f.r / Math.cos(v - f.cone) : f.r; // DM-106: the pointed pole's cone
  return [r * Math.sin(v) * Math.sin(u), -r * Math.sin(v) * Math.cos(u), r * Math.cos(v)];
}

/** PM-02: a point turned half a turn about the axis, x = y = 0. */
export function halfTurned(p: V3): V3 {
  return [-p[0], -p[1], p[2]];
}

export function lampPosition(data: PreviewData, z: number | null): V3 {
  const [lo, hi] = data.lampRange;
  const zz = Math.min(hi, Math.max(lo, z ?? data.lampDefault));
  const [ax, ay, az] = data.lampAxis ?? [0, 0, 1];
  return [data.lampOrigin[0] + zz * ax, data.lampOrigin[1] + zz * ay, data.lampOrigin[2] + zz * az];
}

/**
 * PV-31: S = (d_min / d)² · max(0, cos α) outside the socket shade cone, 0
 * inside it. d_min is the smallest d over the photo wall's lit face. Parts
 * that are not the photo wall are lit at their own position (PV-33), facing
 * the lamp whichever way their surface points, and S is capped at 1.
 */
export function lampLight(data: PreviewData, lighting: Lighting): { S: Float32Array; dMin: number; lamp: V3 } {
  const lamp = lampPosition(data, lighting.lampZ);
  const [lx, ly, lz] = lamp;
  const p = data.litPoint;
  const n = data.litNormal;
  const count = data.wall.length;
  let dMin = Infinity;
  for (let v = 0; v < count; v++) {
    if (!data.wall[v]) continue;
    const d = Math.hypot(lx - p[3 * v], ly - p[3 * v + 1], lz - p[3 * v + 2]);
    if (d < dMin) dMin = d;
  }
  if (!Number.isFinite(dMin)) dMin = 1;
  const shade = data.shinesEveryWay ? 0 : Math.max(0, Math.min(60, lighting.socketShade));
  const cosShade = Math.cos((shade * Math.PI) / 180);
  const [bx, by, bz] = data.lampBase;
  const S = new Float32Array(count);
  for (let v = 0; v < count; v++) {
    const dx = lx - p[3 * v], dy = ly - p[3 * v + 1], dz = lz - p[3 * v + 2];
    const d = Math.hypot(dx, dy, dz);
    if (d === 0) {
      S[v] = 1;
      continue;
    }
    // The direction from the lamp to P is −(dx, dy, dz) / d.
    if (shade > 0 && -(dx * bx + dy * by + dz * bz) / d > cosShade) {
      S[v] = 0;
      continue;
    }
    let c = (n[3 * v] * dx + n[3 * v + 1] * dy + n[3 * v + 2] * dz) / d;
    if (!data.wall[v]) c = Math.abs(c);
    const s = (dMin / d) ** 2 * Math.max(0, c);
    S[v] = data.wall[v] ? s : Math.min(1, s);
  }
  return { S, dMin, lamp };
}

/** DM-85: the bulb's glass is split into this many equal pieces, with a lamp at the middle of each. */
export const BULB_LAMPS = 16;

/**
 * DM-85: the bulb hangs on the axis from the top of the lip, at z_top. Its
 * glass is the lower three quarters of its length; each of its 16 equal
 * pieces has a lamp shining every way at its middle.
 */
export function bulbLamps(zTop: number, length: number): V3[] {
  const glassTop = zTop - length / 4;
  const piece = (0.75 * length) / BULB_LAMPS;
  return Array.from({ length: BULB_LAMPS }, (_, k): V3 => [0, 0, glassTop - (k + 0.5) * piece]);
}

/**
 * DM-86: the light at each vertex from the bulb's lamps, the sum over them of
 * max(0, cos α_k) / d_k², taken at its lit point with its lit face's normal
 * (PV-30; DM-87 for the parts outside the photo area). The sums are divided
 * by the largest over the photo area, so its brightest point has S = 1, and a
 * point outside it whose sum is larger takes S = 1.
 */
export function bulbLight(data: PreviewData): Float32Array {
  const lamps = data.bulb ?? [];
  const p = data.litPoint;
  const n = data.litNormal;
  const count = data.wall.length;
  const sums = new Float64Array(count);
  for (let v = 0; v < count; v++) {
    const px = p[3 * v], py = p[3 * v + 1], pz = p[3 * v + 2];
    const nx = n[3 * v], ny = n[3 * v + 1], nz = n[3 * v + 2];
    let sum = 0;
    for (const [lx, ly, lz] of lamps) {
      const dx = lx - px, dy = ly - py, dz = lz - pz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 === 0) continue;
      const c = (nx * dx + ny * dy + nz * dz) / Math.sqrt(d2);
      if (c > 0) sum += c / d2;
    }
    sums[v] = sum;
  }
  let top = 0;
  for (let v = 0; v < count; v++) if (data.photoArea?.[v] && sums[v] > top) top = sums[v];
  const S = new Float32Array(count);
  if (top > 0) for (let v = 0; v < count; v++) S[v] = Math.min(1, sums[v] / top);
  return S;
}

/** The S the page draws with the lamp in place: the dome's bulb (DM-86), or PV-31's lamp for the other shapes. */
export function previewLight(data: PreviewData, lighting: Lighting): Float32Array {
  return data.bulb ? bulbLight(data) : lampLight(data, lighting).S;
}

export function hexToRgb(hex: string): V3 {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return [255, 255, 255];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

/**
 * LK-02, its first two steps: a black body's chromaticity at T kelvin, by
 * Krystek's (u, v) in CIE 1960 UCS, turned into CIE 1931 (x, y).
 */
export function blackBodyXy(T: number): [number, number] {
  const u = (0.860117757 + 1.54118254e-4 * T + 1.28641212e-7 * T * T) / (1 + 8.42420235e-4 * T + 7.08145163e-7 * T * T);
  const v = (0.317398726 + 4.22806245e-5 * T + 4.20481691e-8 * T * T) / (1 - 2.89741816e-5 * T + 1.61456053e-7 * T * T);
  const d = 2 * u - 8 * v + 4;
  return [(3 * u) / d, (2 * v) / d];
}

/**
 * LK-02: the lamp's colour L at T kelvin, as linear sRGB with its largest
 * channel 1: XYZ with Y = 1 from (x, y), N01's matrix, negative channels set
 * to 0, then divided by the largest. The brightness stays with the lamp level
 * (PV-02); the temperature changes only the colour.
 */
export function lampColourAt(T: number): V3 {
  const [x, y] = blackBodyXy(T);
  const X = x / y, Y = 1, Z = (1 - x - y) / y;
  const r = Math.max(0, 3.2406 * X - 1.5372 * Y - 0.4986 * Z);
  const g = Math.max(0, -0.9689 * X + 1.8758 * Y + 0.0415 * Z);
  const b = Math.max(0, 0.0557 * X - 0.204 * Y + 1.057 * Z);
  const top = Math.max(r, g, b);
  return top > 0 ? [r / top, g / top, b / top] : [1, 1, 1];
}

/**
 * Where each 8-bit sRGB level begins in linear light: the least x, to the
 * last bit, for which round(255 · enc(x)) reaches it. Found once by halving,
 * so that encode8 gives exactly the formula's levels.
 */
const LEVEL_START = (() => {
  const start = new Float64Array(257);
  start[0] = -Infinity;
  start[256] = Infinity;
  const level = (x: number) => Math.round(255 * enc(x));
  for (let k = 1; k < 256; k++) {
    let lo = 0, hi = 1; // level(lo) < k <= level(hi)
    for (;;) {
      const mid = (lo + hi) / 2;
      if (mid === lo || mid === hi) break;
      if (level(mid) >= k) hi = mid;
      else lo = mid;
    }
    start[k] = hi;
  }
  return start;
})();
const GUESSES = 4096;
/** The level at each of 4096 even steps of linear light; the level of any x is this or a step above. */
const LEVEL_GUESS = (() => {
  const guess = new Uint8Array(GUESSES + 1);
  for (let i = 0, k = 0; i <= GUESSES; i++) {
    while (k < 255 && i / GUESSES >= LEVEL_START[k + 1]) k++;
    guess[i] = k;
  }
  return guess;
})();

/**
 * A linear value as 8-bit sRGB, clamped to 0 … 1: exactly round(255 · enc(x)),
 * by table rather than a power for each channel, so that a lighting change
 * redraws within PV-11's 0.2 s now that the lamp is never white (LK-02).
 */
export function encode8(x: number): number {
  const c = x > 0 ? (x < 1 ? x : 1) : 0;
  let k = LEVEL_GUESS[Math.floor(c * GUESSES)];
  while (k < 255 && c >= LEVEL_START[k + 1]) k++;
  return k;
}

/** LK-01's swatch: LK-02's colour encoded as 8-bit sRGB (LT-01). */
export function lampSwatch(T: number): V3 {
  const [r, g, b] = lampColourAt(T);
  return [encode8(r), encode8(g), encode8(b)];
}

/** PV-05: decoded to linear light by I-03 and divided by its largest component; pure black stays as it is. */
export function normalisedLinear(rgb: V3): V3 {
  const lin: V3 = [dec(rgb[0] / 255), dec(rgb[1] / 255), dec(rgb[2] / 255)];
  const top = Math.max(lin[0], lin[1], lin[2]);
  return top > 0 ? [lin[0] / top, lin[1] / top, lin[2] / top] : lin;
}

/** PV-02: gain g = 2^((level − 5) / 2). */
export function lampGain(level: number): number {
  return 2 ** ((Math.round(Math.min(9, Math.max(1, level))) - 5) / 2);
}

/** PV-05, PV-09: T(t) / T(t_min) for the job's profile; the generic white profile (I-14) when none is given. */
export function relativeTransmission(t: number, tMin: number, profile: FilamentProfile = genericWhite()): number {
  return profile.T(t) / profile.T(tMin);
}

const UNLIT_LIGHT: V3 = (() => {
  const v: V3 = [-1, -1, 1]; // upper front left, the front viewer standing at −Y
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
})();

/**
 * PV-06's matte relief in the filament colour, by the given normals, three a
 * point. `turned`: the normals turned half a turn about the axis, (−x, −y, z),
 * for the half of a twice-round wall drawn turned (PM-02).
 */
function unlitColours(nn: Float32Array, lighting: Lighting, turned: boolean): Uint8Array {
  const count = nn.length / 3;
  const out = new Uint8Array(3 * count);
  const f = hexToRgb(lighting.filamentColour);
  const lin: V3 = [dec(f[0] / 255), dec(f[1] / 255), dec(f[2] / 255)];
  const sx = turned ? -1 : 1;
  for (let v = 0; v < count; v++) {
    const k = 0.25 + 0.75 * Math.abs(sx * nn[3 * v] * UNLIT_LIGHT[0] + sx * nn[3 * v + 1] * UNLIT_LIGHT[1] + nn[3 * v + 2] * UNLIT_LIGHT[2]);
    for (let c = 0; c < 3; c++) out[3 * v + c] = encode8(lin[c] * k);
  }
  return out;
}

/** The colours the view draws with: every built vertex's, and those of what PM-01 and PM-02 draw again. */
export interface ColourSets {
  /** Every vertex the preview builds (PV-05, PV-06, PV-32). */
  main: Uint8Array;
  /** PM-01: the smooth face, one colour for each of the relief grid's points; null without one. */
  smooth: Uint8Array | null;
  /** PM-02: every vertex again, and the smooth face again, as drawn turned half a turn; null unless built half. */
  turned: Uint8Array | null;
  turnedSmooth: Uint8Array | null;
}

/**
 * The colours of every face the view draws. Lit, a sample's colour is the
 * same on both faces (PV-32), and both halves of a twice-round wall are lit
 * alike, the lamp being on the axis (PM-02), so the sets share the colours
 * worked out once. Unlit (PV-06), each is shaded by its own normals: the
 * smooth face by its grid's, and the turned half by the normals turned.
 */
export function colourSets(data: PreviewData, lighting: Lighting, S: Float32Array | null): ColourSets {
  const main = previewColours(data, lighting, S);
  const face = data.smooth;
  const lit = lighting.backlight;
  const smooth = !face ? null : lit ? main.subarray(0, 3 * face.cols * face.rows) : unlitColours(face.normals, lighting, false);
  if (!data.halfTurn) return { main, smooth, turned: null, turnedSmooth: null };
  const turned = lit ? main : unlitColours(data.normals, lighting, true);
  const turnedSmooth = !face ? null : lit ? smooth : unlitColours(face.normals, lighting, true);
  return { main, smooth, turned, turnedSmooth };
}

/**
 * The 8-bit sRGB colour of every vertex. Back-light on: PV-05, times S when
 * the lamp is in place (PV-32), so both faces of a sample get its colour.
 * Back-light off: PV-06's matte relief in the filament colour.
 */
export function previewColours(data: PreviewData, lighting: Lighting, S: Float32Array | null): Uint8Array {
  const count = data.wall.length;
  if (!lighting.backlight) return unlitColours(data.normals, lighting, false);
  const out = new Uint8Array(3 * count);
  const to8 = encode8;
  const g = lampGain(lighting.level);
  const L = lampColourAt(lighting.lampTemperature); // LK-02
  const F = normalisedLinear(hexToRgb(lighting.filamentColour));
  const useS = lighting.lampInPlace && S !== null;
  const r = data.transmission;
  if (r) {
    // CO-35: C_c = g · L_c · r_c(t) · S; the profiles carry the colours, so PV-05's F does not apply.
    for (let v = 0; v < count; v++) {
      const base = g * (useS ? S![v] : 1);
      for (let c = 0; c < 3; c++) out[3 * v + c] = to8(base * L[c] * r[3 * v + c]);
    }
    return out;
  }
  const profile = profileFrom(data.profile); // PV-09
  const atThinnest = profile.T(data.tMin);
  const passed = (t: number) => profile.T(t) / atThinnest;
  // A lamp's colour (LK-02) is never grey, so each channel is worked out on its own.
  for (let v = 0; v < count; v++) {
    const t = data.thickness[v];
    const base = g * passed(t) * (useS ? S![v] : 1);
    for (let c = 0; c < 3; c++) {
      const tint = F[c] === 1 ? 1 : F[c] ** t; // F^(t / t_0), t_0 = 1 mm
      out[3 * v + c] = to8(base * L[c] * tint);
    }
  }
  return out;
}
