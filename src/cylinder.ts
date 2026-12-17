// Cylinder (S3) with one photo, and the lamp fitter.
// Rules: C-02, C-05 to C-13, C-30 to C-37 where they apply; CY-01 to CY-23
// (CY-13 replaced by CY-44); repeat and fitted diameter CY-30, CY-31, CY-40
// to CY-42; border controls CY-43; the lamp fitter CY-32 to CY-36 and CY-45
// to CY-51; PF-01 to PF-05; M-20 to M-24, M-30, M-31; G-02. How the picture
// meets the border, and the fine grooves in the border that take the slicers'
// seams: CE-01 to CE-05. With the fitter on, the body is put together by the
// band join (BJ-01 to BJ-07).

import type { Mesh } from './mesh.js';
import type { Rgba8 } from './png.js';
import { luminance, resample, slopedUp, softEdge, softened, toneMapper, type LuminanceImage, type ToneCurve, type ToneSettings } from './photo.js';
import { checkProfile, GENERIC_WHITE, type ProfileSpec } from './profile.js';
import { closedTubeMesh, closedTubePointCount, closedTubeTriangleCount, moveToOrigin } from './closedtube.js';
import { uniteParts, type Part } from './kernel.js';
import { bandJoin, cutHeight } from './bandjoin.js';

export type PhotoFit = 'keep' | 'fill';

export interface CylinderSettings {
  /** CY-01: 20 to 400 mm, the smooth face's diameter. With fit diameter on, it is computed (CY-41). */
  diameter: number;
  /** CY-02: 10 to 400 mm. */
  height: number;
  /** C-14, CY-04. Treated as Keep proportions when fit diameter is on. */
  fit: PhotoFit;
  /** C-05 to C-07. */
  tMin: number;
  tMax: number;
  pitch: number;
  /** C-04, C-08, C-09. */
  brightness: number;
  contrast: number;
  gamma: number;
  polarity: 'positive' | 'negative';
  curve: ToneCurve;
  /** C-10: the filament profile. */
  profile: ProfileSpec;
  /** C-11 to C-13 (CY-43). T_b follows t_max when left undefined. */
  borderStyle: 'thick' | 'thin';
  borderWidth: number;
  borderThickness?: number;
  /** CY-05, CY-09 (degrees). */
  divider: number;
  facingAngle: number;
  /** C-18 line width, used for warning C-31. */
  lineWidth: number;
  /** CY-07. */
  reliefSide: 'outside' | 'inside';
  /** CY-30: how many times the photos go round the wrap. */
  repeat: 1 | 2;
  /** CY-31. */
  fitDiameter: boolean;
  /** CY-32. */
  fitter: boolean;
  /** CY-33: 5 to 150 mm. Provisional default. */
  hubHole: number;
  /** CY-34: 2 to 20 mm. */
  hubWidth: number;
  /** CY-35: 1.0 to 10 mm, the height of the hub and the spokes. */
  fitterThickness: number;
  /** CY-36: 3 to 20 mm. */
  spokeWidth: number;
  /** WR-31: the page's triangle limits for its class of device; absent, C-36 and C-37 apply. */
  limits?: TriangleLimits;
}

export const CYLINDER_DEFAULTS: Readonly<CylinderSettings> = Object.freeze({
  diameter: 80,
  height: 120, // ND-02 v1.1
  fit: 'keep',
  tMin: 0.8,
  tMax: 3.0,
  pitch: 0.2,
  brightness: 0,
  contrast: 0,
  gamma: 1,
  polarity: 'positive',
  curve: 'linear',
  profile: GENERIC_WHITE,
  borderStyle: 'thick',
  borderWidth: 2.0,
  borderThickness: undefined,
  divider: 2.0,
  facingAngle: 0,
  lineWidth: 0.4,
  reliefSide: 'outside',
  repeat: 1,
  fitDiameter: false,
  fitter: true,
  // ND-02.
  hubHole: 42,
  hubWidth: 5,
  fitterThickness: 5,
  spokeWidth: 6,
});

/** CY-61: shown beside the hub hole diameter. */
export const HUB_NOTE = "Measure the lamp's socket or fitting with calipers, and set the hole a little larger.";
/** CY-62: shown with the fitter on. */
export const FITTER_NOTE = 'Use an LED bulb, and keep it at least 10 mm from the wall.';

import { Refusal } from './refusal.js';
import { applyLimits, smallestPitch, type TriangleLimits } from './limits.js';
export { Refusal };

export interface PhotoLayout {
  /** Wrap coordinate range and height range of one placed photo on the smooth face. */
  s0: number;
  s1: number;
  z0: number;
  z1: number;
}

export interface FitterGeometry {
  /** CY-46: r_h and r_H. */
  hubInner: number;
  hubOuter: number;
  /** CY-47: spoke angles in radians; the first lies under the seam. */
  spokeAngles: number[];
  /** CY-48: where each spoke ends, in the middle of the wall. */
  spokeEnd: number;
  spokeWidth: number;
  thickness: number;
  /** The wall's outer face in the bottom band (CY-49). */
  outerFace: number;
}

export interface CylinderModel {
  settings: CylinderSettings;
  nU: number;
  nV: number;
  radius: number;
  wrap: number;
  /** CY-44: the bottom band b. */
  bottomBand: number;
  borderValue: number;
  /** One layout per placed photo (m′ of them); `layout` is the first. */
  layouts: PhotoLayout[];
  layout: PhotoLayout;
  /** CE-04: the groove lines' wrap coordinates; none when the wall has no groove. */
  grooves: number[];
  /** t(i, j) at j · n_u + i, rows from the top. */
  thickness: Float64Array;
  /** Which placed photo each sample took (1 + its index), or 0 for the border value. */
  inPhoto: Uint8Array;
  mesh: Mesh;
  /** What the move to the origin subtracted: positions before the move are mesh + offset. */
  offset: [number, number, number];
  fitterGeometry: FitterGeometry | null;
  triangles: number;
  points: number;
  /** CY-23: outer diameter, d + 2 · largest thickness outside, or d inside. */
  outerDiameter: number;
  warnings: string[];
}

function inRange(rule: string, name: string, value: number, lo: number, hi: number): void {
  if (!Number.isFinite(value)) throw new Refusal(rule, `${name} is not a number`);
  if (value < lo || value > hi) throw new Refusal(rule, `${name} ${value} is outside ${lo} to ${hi}`);
}

/** C-09 and C-10, shared by every shape: the tone curve is one of three, and the profile obeys I-13 and I-15. */
export function checkTone(s: { curve: ToneCurve; profile?: ProfileSpec }): void {
  if (s.curve !== 'linear' && s.curve !== 'transmission' && s.curve !== 'perceptual') {
    throw new Refusal('C-09', `tone curve ${String(s.curve)} is not Linear, Transmission or Perceptual`);
  }
  checkProfile(s.profile);
}

/** The tone settings of I-05 to I-08 for a job's settings. */
export function toneOf(s: { brightness: number; contrast: number; gamma: number; curve: ToneCurve; polarity: 'positive' | 'negative'; tMin: number; tMax: number; profile?: ProfileSpec }): ToneSettings {
  return { brightness: s.brightness, contrast: s.contrast, gamma: s.gamma, curve: s.curve, polarity: s.polarity, tMin: s.tMin, tMax: s.tMax, profile: checkProfile(s.profile) };
}

/**
 * CY-10: n_u = round(x), x the wrap over the pitch, at least 8. PM-02: with
 * the photo repeated twice (CY-40), the even number nearest to x, the larger
 * if two are as near, so the two copies are sampled alike.
 */
export function columnCount(x: number, repeat: 1 | 2): number {
  return Math.max(8, repeat === 2 ? 2 * Math.floor(x / 2 + 0.5) : Math.floor(x + 0.5)); // round(x) = floor(x + 0.5)
}

export function gridSize(diameter: number, height: number, pitch: number, repeat: 1 | 2 = 1): { nU: number; nV: number; triangles: number } {
  const wrap = Math.PI * diameter;
  const nU = columnCount(wrap / pitch, repeat); // CY-10, PM-02
  const nV = Math.max(1, Math.floor(height / pitch + 0.5));
  return { nU, nV, triangles: closedTubeTriangleCount(nU, nV) };
}

/** C-36: the smallest pitch, in 0.001 mm steps, whose triangle count is at most 1,000,000. */
export function pitchUnderMillion(diameter: number, height: number, pitch: number): number {
  return cylinderPitchUnder(diameter, height, pitch, 1_000_000);
}

/** WR-31, WR-32: the smallest pitch from `pitch`, in 0.001 mm steps, whose triangle count is at most `level`; `repeat` as CY-40 (PM-02). */
export function cylinderPitchUnder(diameter: number, height: number, pitch: number, level: number, repeat: 1 | 2 = 1): number {
  return smallestPitch(pitch, level, (p) => gridSize(diameter, height, p, repeat).triangles);
}

/** CY-44: b = max(w_b, t_f + 1) with the fitter on, w_b with it off. */
export function bottomBand(s: CylinderSettings): number {
  return s.fitter ? Math.max(s.borderWidth, s.fitterThickness + 1) : s.borderWidth;
}

/** G-10: the border value, T_b for Thick and t_min for Thin. */
export function borderValueOf(s: CylinderSettings): number {
  return s.borderStyle === 'thick' ? (s.borderThickness ?? s.tMax) : s.tMin;
}

/** CY-41: C = S + m′ · w_d with S the natural widths a · h_p of the m′ placed photos, and d = C / π. */
export function fittedDiameter(s: CylinderSettings, aspect: number): number {
  const hp = s.height - s.borderWidth - bottomBand(s);
  const m = s.repeat;
  return (m * aspect * hp + m * s.divider) / Math.PI;
}

/**
 * Checks every setting before any work is done. Returns the settings with the
 * fitted diameter in place (CY-41) and the warnings; throws a Refusal that
 * names the setting.
 */
export function checkSettings(input: CylinderSettings, aspect = 1): { settings: CylinderSettings; warnings: string[] } {
  const s = { ...input };
  inRange('CY-02', 'height', s.height, 10, 400);
  if (s.fit !== 'keep' && s.fit !== 'fill') throw new Refusal('CY-04', `photo fit ${String(s.fit)} is not Keep proportions or Fill`);
  inRange('C-05', 'minimum thickness', s.tMin, 0.2, 5.0);
  inRange('C-06', 'maximum thickness', s.tMax, 0, 20.0);
  if (s.tMax - s.tMin < 0.2 - 1e-9) throw new Refusal('C-30', `maximum thickness must be at least ${+(s.tMin + 0.2).toFixed(3)} mm`);
  inRange('C-07', 'pitch', s.pitch, 0.05, 2.5);
  inRange('C-04', 'brightness', s.brightness, -1, 1);
  inRange('C-04', 'contrast', s.contrast, -0.95, 0.95);
  inRange('C-04', 'gamma', s.gamma, 0.25, 4);
  checkTone(s);
  if (s.polarity !== 'positive' && s.polarity !== 'negative') throw new Refusal('C-08', 'polarity must be positive or negative');
  if (s.borderStyle !== 'thick' && s.borderStyle !== 'thin') throw new Refusal('C-11', 'border style must be Thick or Thin');
  inRange('C-12', 'border width', s.borderWidth, 0, 50);
  inRange('C-13', 'border thickness', s.borderThickness ?? s.tMax, s.tMin, 20.0);
  inRange('CY-05', 'divider width', s.divider, 0, 50);
  inRange('CY-09', 'facing angle', s.facingAngle, -180, 180);
  inRange('C-18', 'line width', s.lineWidth, 0.2, 1.2);
  if (s.reliefSide !== 'outside' && s.reliefSide !== 'inside') throw new Refusal('CY-07', 'relief side must be outside or inside');
  if (s.repeat !== 1 && s.repeat !== 2) throw new Refusal('CY-30', `repeat ${String(s.repeat)} is not 1 or 2`);
  if (typeof s.fitDiameter !== 'boolean') throw new Refusal('CY-31', 'fit diameter to photos must be on or off');
  if (typeof s.fitter !== 'boolean') throw new Refusal('CY-32', 'lamp fitter must be on or off');
  if (s.fitter) {
    inRange('CY-33', 'hub hole diameter', s.hubHole, 5, 150);
    inRange('CY-34', 'hub width', s.hubWidth, 2, 20);
    inRange('CY-35', 'fitter thickness', s.fitterThickness, 1.0, 10);
    inRange('CY-36', 'spoke width', s.spokeWidth, 3, 20);
  }
  if (2 * s.borderWidth > s.height - 2 * s.pitch) throw new Refusal('C-34', 'the rim bands leave no picture height');

  const b = bottomBand(s);
  if (s.fitter && b + 8 * s.pitch > s.height - s.borderWidth + 1e-9) {
    throw new Refusal('CY-49', `height ${s.height} mm leaves under ${8 * s.pitch} mm of picture above the ${b} mm bottom band (fitter thickness ${s.fitterThickness} mm + 1)`);
  }
  if (s.fitDiameter) {
    const d = fittedDiameter(s, aspect);
    if (!(d >= 20 && d <= 400)) {
      throw new Refusal('CY-42', `the fitted diameter ${Number.isFinite(d) ? d.toFixed(3) : String(d)} mm is outside 20 to 400; the height, the repeat or the photo changes it`);
    }
    s.diameter = d;
  } else {
    inRange('CY-01', 'diameter', s.diameter, 20, 400);
  }

  if (s.fitter) {
    // CY-48, CY-49: each spoke ends in the middle of the bottom band's wall, inside its outer face.
    const R = s.diameter / 2;
    const te = borderValueOf(s);
    const spokeEnd = s.reliefSide === 'outside' ? R + te / 2 : R - te / 2;
    const outerFace = s.reliefSide === 'outside' ? R + te : R;
    const corner = Math.hypot(spokeEnd, s.spokeWidth / 2);
    if (corner >= outerFace - 1e-9) {
      throw new Refusal('CY-49', `spoke width ${s.spokeWidth} mm puts the spoke's outer corners at ${corner.toFixed(3)} mm, not inside the wall's outer face at ${outerFace.toFixed(3)} mm`);
    }
    const hubOuter = s.hubHole / 2 + s.hubWidth;
    if (spokeEnd - hubOuter < 3 - 1e-9) {
      throw new Refusal('CY-49', `hub hole diameter ${s.hubHole} mm and hub width ${s.hubWidth} mm leave ${(spokeEnd - hubOuter).toFixed(3)} mm of spoke between the hub and the wall; at least 3 mm is needed`);
    }
  }

  const { triangles } = gridSize(s.diameter, s.height, s.pitch, s.repeat);
  // C-36 and C-37, or WR-31's levels for the page's class of device.
  const overWarning = applyLimits(triangles, s.limits, (level) => cylinderPitchUnder(s.diameter, s.height, s.pitch, level, s.repeat));
  if (s.repeat * s.divider >= Math.PI * s.diameter) throw new Refusal('CY-19', 'the dividers are not shorter than the wrap length');

  const warnings: string[] = [];
  if (s.tMin < 2 * s.lineWidth) warnings.push('C-31: the thinnest wall is under two lines');
  if (s.tMax > 5.0) warnings.push('C-32: little light will pass');
  if (s.pitch > 0.5) warnings.push('C-33: the picture will look coarse');
  if (overWarning) warnings.push(overWarning);
  return { settings: s, warnings };
}

/**
 * CY-15: whether the photos go round the wall at their natural size, centred
 * on the front, with the rest of the wrap border. Otherwise a divider
 * straddles the seam (CY-16, CY-17, CY-41).
 */
function atNaturalSize(s: CylinderSettings, aspect: number): boolean {
  if (s.fitDiameter || s.fit === 'fill') return false;
  const group = s.repeat * (aspect * (s.height - s.borderWidth - bottomBand(s))) + (s.repeat - 1) * s.divider;
  return group <= Math.PI * s.diameter;
}

/**
 * CY-14 to CY-17 and CY-41, with the picture area of CY-44 and m′ copies of
 * one photo of aspect a (CY-40).
 */
export function photoLayouts(s: CylinderSettings, aspect: number): PhotoLayout[] {
  const C = Math.PI * s.diameter;
  const H = s.height;
  const wb = s.borderWidth;
  const b = bottomBand(s);
  const wd = s.divider;
  const m = s.repeat;
  const hp = H - wb - b;
  const wk = aspect * hp; // CY-14: natural width
  const S = m * wk;
  const layouts: PhotoLayout[] = [];
  if (s.fitDiameter || s.fit === 'fill') {
    // CY-41 (every photo its natural width) or CY-17 (stretched to the wrap less m′ dividers);
    // both start at s = w_d / 2 with a divider after every photo, the last one straddling the seam.
    const width = s.fitDiameter ? wk : ((C - m * wd) * wk) / S;
    for (let k = 0; k < m; k++) {
      const s0 = wd / 2 + k * (width + wd);
      layouts.push({ s0, s1: s0 + width, z0: b, z1: H - wb });
    }
    return layouts;
  }
  const G = S + (m - 1) * wd;
  if (atNaturalSize(s, aspect)) {
    // CY-15: natural size at full picture height, the group centred on s = C / 2.
    const start = C / 2 - G / 2;
    for (let k = 0; k < m; k++) {
      const s0 = start + k * (wk + wd);
      layouts.push({ s0, s1: s0 + wk, z0: b, z1: H - wb });
    }
    return layouts;
  }
  // CY-16: scaled by q in both directions, centred in the picture height, starting at s = w_d / 2.
  const q = (C - m * wd) / S;
  const z0 = b + (hp - q * hp) / 2;
  for (let k = 0; k < m; k++) {
    const s0 = wd / 2 + k * (q * wk + wd);
    layouts.push({ s0, s1: s0 + q * wk, z0, z1: z0 + q * hp });
  }
  return layouts;
}

/** CE-04, CE-05: how deep the seam grooves are on their line, in mm, and how much less deep for each mm to either side of it: they are 1 mm wide. */
const GROOVE_DEPTH = 0.6;
const GROOVE_SLOPE = 1.2;

/**
 * CE-04: the groove lines, up the wall in the middle of a border at least 1 mm
 * wide to both sides: at s = 0, the back, and with the photo twice round and a
 * divider straddling the seam also in the other divider, at s = C / 2, so that
 * the wall's two halves stay alike (PM-02). None where the border is under
 * 2 mm thick, or where a groove in each face would leave it under t_min.
 */
function grooveLines(s: CylinderSettings, layouts: readonly PhotoLayout[], aspect: number): number[] {
  const B = borderValueOf(s);
  if (B < 2 || B < s.tMin + 2 * GROOVE_DEPTH - 1e-9) return [];
  const C = Math.PI * s.diameter;
  const enough = (left: number, right: number) => left >= 1 - 1e-9 && right >= 1 - 1e-9;
  const lines: number[] = [];
  if (enough(C - layouts[layouts.length - 1].s1, layouts[0].s0)) lines.push(0);
  if (s.repeat === 2 && !atNaturalSize(s, aspect) && enough(C / 2 - layouts[0].s1, layouts[1].s0 - C / 2)) lines.push(C / 2);
  return lines;
}

type Vec2 = [number, number];

/** The point at angle φ (radians) and radius ρ, as Coordinates and terms writes it. */
function polar(rho: number, phi: number): Vec2 {
  return [rho * Math.sin(phi), -rho * Math.cos(phi)];
}

function counterClockwise(poly: Vec2[], wanted: boolean): Vec2[] {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    area += x0 * y1 - x1 * y0;
  }
  return area > 0 === wanted ? poly : poly.slice().reverse();
}

/** CY-45 to CY-48: the hub's outline and hole, and the three spokes, before the move to the origin. */
export function fitterParts(s: CylinderSettings): { geometry: FitterGeometry; hub: Vec2[][]; spokes: Vec2[][] } {
  const R = s.diameter / 2;
  const te = borderValueOf(s);
  const seam = (s.facingAngle * Math.PI) / 180 - Math.PI;
  const rh = s.hubHole / 2;
  const rH = rh + s.hubWidth;
  const spokeEnd = s.reliefSide === 'outside' ? R + te / 2 : R - te / 2;
  const outer: Vec2[] = [];
  const inner: Vec2[] = [];
  for (let j = 0; j < 64; j++) {
    const phi = seam + (2 * Math.PI * j) / 64; // CY-46: one corner at the seam
    outer.push(polar(rH, phi));
    inner.push(polar(rh, phi));
  }
  const spokeAngles = [0, 1, 2].map((k) => seam + (k * 2 * Math.PI) / 3); // CY-47
  const half = s.spokeWidth / 2;
  const spokes = spokeAngles.map((phi) => {
    const [ux, uy] = [Math.sin(phi), -Math.cos(phi)];
    const [vx, vy] = [Math.cos(phi), Math.sin(phi)];
    const at = (rho: number, tau: number): Vec2 => [rho * ux + tau * vx, rho * uy + tau * vy];
    const rho0 = rh + s.hubWidth / 2;
    return counterClockwise([at(rho0, -half), at(spokeEnd, -half), at(spokeEnd, half), at(rho0, half)], true);
  });
  return {
    geometry: {
      hubInner: rh,
      hubOuter: rH,
      spokeAngles,
      spokeEnd,
      spokeWidth: s.spokeWidth,
      thickness: s.fitterThickness,
      outerFace: s.reliefSide === 'outside' ? R + te : R,
    },
    hub: [counterClockwise(outer, true), counterClockwise(inner, false)],
    spokes,
  };
}

/** The checked settings, the grid and the thickness map: everything before the mesh. */
export interface CylinderSamples {
  settings: CylinderSettings;
  warnings: string[];
  nU: number;
  nV: number;
  radius: number;
  wrap: number;
  height: number;
  rowPitch: number;
  bottomBand: number;
  borderValue: number;
  layouts: PhotoLayout[];
  /** CE-04: the groove lines' wrap coordinates. */
  grooves: number[];
  /** CE-05: how deep the groove is in the smooth face at each column; undefined when the wall has none. */
  smoothCut: Float64Array | undefined;
  /** t(i, j) at j · n_u + i, rows from the top. */
  thickness: Float64Array;
  inPhoto: Uint8Array;
  tLargest: number;
  /** Angle φ of column i (CY-11), in radians. */
  angle: (i: number) => number;
}

/** CY-10 to CY-21, CY-44 and CE-02 to CE-05: the grid and thickness map of a cylinder, before any mesh. */
export function cylinderSamples(photo: Rgba8, settings: Partial<CylinderSettings> = {}): CylinderSamples {
  if (photo.width < 1 || photo.height < 1) throw new Refusal('C-02', 'the photo has no pixels');
  const aspect = photo.width / photo.height;
  const { settings: s, warnings } = checkSettings({ ...CYLINDER_DEFAULTS, ...settings }, aspect);

  const R = s.diameter / 2; // CY-10
  const C = 2 * Math.PI * R;
  const H = s.height;
  const { nU, nV } = gridSize(s.diameter, H, s.pitch, s.repeat); // PM-02: even with the photo twice round
  const rowPitch = H / nV;
  const colPitch = C / nU;
  const b = bottomBand(s);
  const layouts = photoLayouts(s, aspect);
  for (const l of layouts) if ((l.s1 - l.s0) / colPitch < 8) throw new Refusal('CY-19', 'a photo would be under 8 samples wide');

  const borderValue = borderValueOf(s); // G-10, C-13; I-17: not curved
  const mapTone = toneMapper(toneOf(s));
  const img: LuminanceImage = { width: photo.width, height: photo.height, y: luminance(photo) };
  const { z0, z1 } = layouts[0]; // every placed photo has the same height range
  const fu = (photo.width * colPitch) / (layouts[0].s1 - layouts[0].s0); // CY-18
  const fv = (photo.height * rowPitch) / (z1 - z0);
  const eps = 1e-9;

  // Which placed photo each column belongs to (CY-18), and where in it.
  const colPhoto = new Int16Array(nU).fill(-1);
  const colCu = new Float64Array(nU);
  for (let i = 0; i < nU; i++) {
    const sCoord = (i * C) / nU; // CY-11; viewed from outside, CY-12 does not apply
    for (let k = 0; k < layouts.length; k++) {
      const l = layouts[k];
      if (sCoord >= l.s0 - eps && sCoord < l.s1 - eps) {
        colPhoto[i] = k;
        colCu[i] = (photo.width * (sCoord - l.s0)) / (l.s1 - l.s0);
        break;
      }
    }
  }

  // CE-02: how far each photo column lies in from the photo's nearer side that has border beside it, its neighbours counted
  // round the seam; Infinity where neither side has.
  const inward = new Float64Array(nU).fill(Infinity);
  for (const [k, l] of layouts.entries()) {
    const first = colPhoto.indexOf(k), last = colPhoto.lastIndexOf(k);
    const left = colPhoto[(first + nU - 1) % nU] < 0, right = colPhoto[(last + 1) % nU] < 0;
    for (let i = first; i <= last; i++) {
      const sCoord = (i * C) / nU;
      inward[i] = Math.min(left ? sCoord - l.s0 : Infinity, right ? l.s1 - sCoord : Infinity);
    }
  }
  const over = softEdge(layouts[0].s1 - layouts[0].s0);
  // CE-04: how far each column lies from the nearest groove line.
  const grooves = grooveLines(s, layouts, aspect);
  const aside = new Float64Array(nU).fill(Infinity);
  for (const line of grooves) {
    for (let i = 0; i < nU; i++) {
      const q = Math.abs((i * C) / nU - line);
      aside[i] = Math.min(aside[i], q, C - q);
    }
  }
  const smoothCut = grooves.length > 0 ? aside.map((q) => Math.max(0, GROOVE_DEPTH - GROOVE_SLOPE * q)) : undefined; // CE-05

  const rows = nV + 1;
  const thickness = new Float64Array(rows * nU);
  const inPhoto = new Uint8Array(rows * nU);
  let tLargest = 0;
  for (let j = 0; j < rows; j++) {
    const z = H - j * rowPitch;
    const rim = H - z < s.borderWidth - eps || z < b - eps; // CY-44
    const rowInPhoto = !rim && z >= z0 - eps && z <= z1 + eps;
    const cv = (photo.height * (z1 - z)) / (z1 - z0);
    // CE-04: the groove's depth at this height, on the line itself.
    const g = Math.max(0, Math.min(GROOVE_DEPTH, z - b + 0.4, H - s.borderWidth / 2 - z));
    for (let i = 0; i < nU; i++) {
      const k = j * nU + i;
      if (rowInPhoto && colPhoto[i] >= 0) {
        const t = softened(mapTone(resample(img, colCu[i], cv, fu, fv)), borderValue, inward[i], over); // CE-02
        thickness[k] = z1 < H - eps ? slopedUp(t, borderValue, z1 - z) : t; // CE-03
        inPhoto[k] = 1 + colPhoto[i];
      } else {
        thickness[k] = borderValue - Math.max(0, g - GROOVE_SLOPE * aside[i]);
      }
      if (thickness[k] > tLargest) tLargest = thickness[k];
    }
  }
  const inside = s.reliefSide === 'inside';
  if (inside && R - tLargest < 2 - 1e-9) throw new Refusal('CY-21', `inside relief needs at least 2 mm between the axis and the wall: the radius ${R} mm less the largest thickness ${tLargest} mm is under 2 mm`);

  // CY-11: φ = φ_c − π + 2π · s / C.
  const phiC = (s.facingAngle * Math.PI) / 180;
  const angle = (i: number) => phiC - Math.PI + (2 * Math.PI * ((i * C) / nU)) / C;
  return { settings: s, warnings, nU, nV, radius: R, wrap: C, height: H, rowPitch, bottomBand: b, borderValue, layouts, grooves, smoothCut, thickness, inPhoto, tLargest, angle };
}

/**
 * How the parts kernel joins the fitter to the tube: by the band join
 * (BJ-01 to BJ-07), or by the earlier union of the whole tube (CY-50), which
 * the tests keep to compare against (BT-02).
 */
export type JoinMethod = 'band' | 'whole';

/** BJ-01: the cut z_s = h_j + 0.5 mm, with h_j = t_f, the height of the hub and the spokes. */
export function cylinderCut(s: CylinderSettings): number {
  return cutHeight(s.fitterThickness);
}

/**
 * BJ-02: lower part A, the tube z_s tall: one cell down, rows at z = z_s and
 * z = 0, every sample at the border value. The relief face's groove starts
 * above the cut, and the smooth face's goes through it (CE-04, CE-05).
 */
export function lowerTube(c: CylinderSamples, zs: number): Mesh {
  const thickness = new Float64Array(2 * c.nU).fill(c.borderValue);
  return closedTubeMesh({ nU: c.nU, nV: 1, radius: c.radius, height: zs, rowPitch: zs, thickness, angle: c.angle, inside: c.settings.reliefSide === 'inside', smoothCut: c.smoothCut });
}

/** BJ-03: the grid's last row more than p/4 above z_s: upper part B keeps rows 0 to this one. */
export function lastUpperRow(height: number, rowPitch: number, pitch: number, zs: number): number {
  let last = 0;
  while (height - (last + 1) * rowPitch > zs + pitch / 4) last++;
  return last;
}

/**
 * BJ-03: upper part B: the grid's rows more than p/4 above z_s with their
 * samples, then one row at z = z_s at the border value, without the bottom
 * rim (M-23), so it is open along the cut.
 */
export function upperTube(c: CylinderSamples, zs: number): Mesh {
  const { nU, height: H, rowPitch } = c;
  const last = lastUpperRow(H, rowPitch, c.settings.pitch, zs);
  const rows = last + 2;
  const rowZ = new Float64Array(rows);
  for (let j = 0; j <= last; j++) rowZ[j] = H - j * rowPitch;
  rowZ[rows - 1] = zs;
  const thickness = new Float64Array(rows * nU);
  thickness.set(c.thickness.subarray(0, (last + 1) * nU));
  thickness.fill(c.borderValue, (last + 1) * nU);
  return closedTubeMesh({ nU, nV: rows - 1, radius: c.radius, height: H, rowPitch, thickness, angle: c.angle, bottomRim: false, inside: c.settings.reliefSide === 'inside', rowZ, smoothCut: c.smoothCut });
}

/** CY-45 to CY-48: the hub and the three spokes, as parts for the kernel. */
export function fitterKernelParts(s: CylinderSettings, parts: ReturnType<typeof fitterParts>): Part[] {
  const list: Part[] = [{ kind: 'prism', polygons: parts.hub, height: s.fitterThickness }];
  for (const spoke of parts.spokes) list.push({ kind: 'prism', polygons: [spoke], height: s.fitterThickness });
  return list;
}

export async function buildCylinder(photo: Rgba8, settings: Partial<CylinderSettings> = {}, join: JoinMethod = 'band'): Promise<CylinderModel> {
  const samples = cylinderSamples(photo, settings);
  const { settings: s, warnings, nU, nV, radius: R, wrap: C, height: H, rowPitch, bottomBand: b, borderValue, layouts, grooves, smoothCut, thickness, inPhoto, tLargest, angle } = samples;
  const inside = s.reliefSide === 'inside';
  // CY-20: smooth radius R, but in CE-05's groove; relief radius R ± t.
  const wholeTube = () => closedTubeMesh({ nU, nV, radius: R, height: H, rowPitch, thickness, angle, inside, smoothCut });

  let mesh: Mesh;
  let fitterGeometry: FitterGeometry | null = null;
  if (!s.fitter) {
    mesh = wholeTube();
  } else {
    const parts = fitterParts(s);
    fitterGeometry = parts.geometry;
    const fitter = fitterKernelParts(s, parts);
    if (join === 'whole') {
      // CY-50 before the band join: the kernel unites the whole tube, the hub and the three spokes.
      mesh = await uniteParts([{ kind: 'mesh', mesh: wholeTube() }, ...fitter]);
    } else {
      // BJ-01 to BJ-07: the kernel unites the hub and the spokes with a short piece of the bottom band only.
      const zs = cylinderCut(s);
      const lower = await uniteParts([{ kind: 'mesh', mesh: lowerTube(samples, zs) }, ...fitter]);
      mesh = bandJoin(lower, upperTube(samples, zs), zs).mesh;
    }
  }
  const moved = moveToOrigin(mesh); // G-02

  return {
    settings: s,
    nU,
    nV,
    radius: R,
    wrap: C,
    bottomBand: b,
    borderValue,
    layouts,
    layout: layouts[0],
    grooves,
    thickness,
    inPhoto,
    mesh,
    offset: moved.min,
    fitterGeometry,
    triangles: mesh.indices.length / 3,
    points: mesh.positions.length / 3,
    outerDiameter: inside ? s.diameter : s.diameter + 2 * tLargest,
    warnings,
  };
}

/** EX-11: the photo's file name without its extension, a hyphen and the shape name. */
export function jobName(photoFileName: string, shape = 'cylinder'): string {
  const base = photoFileName.replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '');
  return `${base}-${shape}`.replace(/[^A-Za-z0-9_-]/g, '_');
}

/** The triangle and point counts M-24 gives for the tube alone (fitter off). */
export function tubeCounts(nU: number, nV: number): { triangles: number; points: number } {
  return { triangles: closedTubeTriangleCount(nU, nV), points: closedTubePointCount(nU, nV) };
}
