// Nightlight shade: a flat panel (S1) with a
// clip on its back that slides into the gap round a plug-in night light's
// bulb base. The panel has round corners; its picture comes out of the border in
// a smooth curve at its sides and at 45° under the border above it, and a fine
// groove in its side edges takes the slicers' seams (NL-31 to NL-39, in
// src/panel.ts). Panel, plate, web and clip are united by the parts kernel into
// one body that prints upright with no supports. Rules NL-01 to NL-39, with the
// band join (BJ-01 to BJ-07): the kernel is given only a short piece of the
// panel's bottom band.

import type { Mesh } from './mesh.js';
import type { Rgba8 } from './png.js';
import type { ToneCurve, ToneSettings } from './photo.js';
import type { JoinMethod, PhotoFit } from './cylinder.js';
import { checkTone, Refusal, toneOf } from './cylinder.js';
import { GENERIC_WHITE, type ProfileSpec } from './profile.js';
import { buildPanel, cornerInset, flatPanelMesh, panelCounts, panelGrid, panelMesh, type Panel, type PhotoRect, type SeamGroove } from './panel.js';
import { uniteParts, type Part } from './kernel.js';
import { bandJoin, cutHeight } from './bandjoin.js';
import { moveToOrigin } from './closedtube.js';
import { applyLimits, smallestPitch, type TriangleLimits } from './limits.js';

export type ClipType = 'c' | 'ring';

export interface NightlightSettings {
  /** NL-03: 30 to 150 mm. */
  width: number;
  /** NL-04: 30 to 150 mm. With lock on it follows from the width (PA-07, NL-21). */
  height: number;
  /** NL-05. */
  lock: boolean;
  /** NL-06: 8 to 40 mm, the diameter of the part the clip goes round, measured in the gap. */
  baseDiameter: number;
  /** NL-07. */
  clip: ClipType;
  /** NL-08: 60 to 160 degrees, C only. */
  openingAngle: number;
  /** NL-09: 0.8 to 20 mm, the thickness of the clip and its plate. */
  clipHeight: number;
  /** NL-10: 1.2 to 4.0 mm. */
  clipWall: number;
  /** NL-11: r_o + max(2, c_s) to 80 mm, smooth face to the clip's axis. */
  standoff: number;
  /** NL-12: 0.8 to 20 mm. */
  webHeight: number;
  /** NL-13: 0 to 20 mm. */
  shoulder: number;
  /** NL-14: 0 to 12 mm, the radius of the panel's four corners; 0 leaves them square. */
  cornerRadius: number;
  /** C-14. */
  fit: PhotoFit;
  /** C-17: only upright is allowed for this shape (NL-20). */
  orientation: 'upright' | 'flat';
  // Common settings at their slice 1 defaults.
  tMin: number;
  tMax: number;
  pitch: number;
  brightness: number;
  contrast: number;
  gamma: number;
  polarity: 'positive' | 'negative';
  curve: ToneCurve;
  /** C-10. */
  profile: ProfileSpec;
  borderStyle: 'thick' | 'thin';
  borderWidth: number;
  borderThickness?: number;
  lineWidth: number;
  /** WR-31: the page's triangle limits for its class of device; absent, C-36 and C-37 apply. */
  limits?: TriangleLimits;
}

export const NIGHTLIGHT_DEFAULTS: Readonly<NightlightSettings> = Object.freeze({
  width: 60,
  height: 80,
  lock: false,
  baseDiameter: 18,
  clip: 'c',
  // ND-01: the measurements of a shade saved as a project from the site.
  openingAngle: 120,
  clipHeight: 2,
  clipWall: 2.5,
  standoff: 20,
  webHeight: 6,
  shoulder: 4,
  cornerRadius: 4,
  fit: 'keep',
  orientation: 'upright',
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
  lineWidth: 0.4,
});

/** NL-42: shown with the shade. */
export const NIGHTLIGHT_NOTE =
  'Keep at least 5 mm between the bulb and the panel. The shade is meant for night-light bulbs of 4 W or less. ' +
  'If the print softens, print it in PETG or use an LED bulb.';

/** NL-41: shown beside the base diameter and the clip height. */
export const MEASURE_NOTE =
  'Measure the diameter of the part the clip goes round, and the height of the gap it sits in, with calipers. ' +
  'Set the clip height about 0.2 mm under the gap.';

export interface Derived {
  /** NL-21: bottom band b = max(w_b, h_c + 1, h_r + 1). */
  bottomBand: number;
  /** NL-22. */
  innerRadius: number;
  outerRadius: number;
  /** NL-24: segments of each arc (C), or 64 (ring). */
  segments: number;
  /** NL-26: whether the web is built. */
  web: boolean;
}

export function derive(s: NightlightSettings): Derived {
  const innerRadius = (s.baseDiameter - 0.2) / 2;
  return {
    bottomBand: Math.max(s.borderWidth, s.clipHeight + 1, s.webHeight + 1),
    innerRadius,
    outerRadius: innerRadius + s.clipWall,
    segments: s.clip === 'c' ? Math.max(8, Math.ceil((360 - s.openingAngle) / 5.625)) : 64,
    web: s.webHeight > s.clipHeight && s.standoff - (innerRadius + s.clipWall) - s.shoulder >= 2,
  };
}

function inRange(rule: string, name: string, value: number, lo: number, hi: number): void {
  if (!Number.isFinite(value)) throw new Refusal(rule, `${name} is not a number`);
  if (value < lo || value > hi) throw new Refusal(rule, `${name} ${value} is outside ${lo} to ${hi}`);
}

/** PA-07 as NL-21 changes it: W − 2·w_b = a · (H − w_b − b), solved for H. */
export function lockedHeight(s: NightlightSettings, aspect: number): number {
  const { bottomBand } = derive(s);
  return (s.width - 2 * s.borderWidth) / aspect + s.borderWidth + bottomBand;
}

/** The same rule solved for W, for a page where the height was edited. */
export function lockedWidth(s: NightlightSettings, aspect: number): number {
  const { bottomBand } = derive(s);
  return aspect * (s.height - s.borderWidth - bottomBand) + 2 * s.borderWidth;
}

/** C-36: the smallest pitch, in 0.001 mm steps, at which the panel has at most 1,000,000 triangles. */
export function panelPitchUnderMillion(width: number, height: number, pitch: number): number {
  return panelPitchUnder(width, height, pitch, 1_000_000);
}

/** WR-31, WR-32: the smallest pitch from `pitch`, in 0.001 mm steps, at which the panel has at most `level` triangles. */
export function panelPitchUnder(width: number, height: number, pitch: number, level: number): number {
  return smallestPitch(pitch, level, (p) => {
    const { nU, nV } = panelGrid(width, height, p);
    return panelCounts(nU, nV).triangles;
  });
}

/**
 * Checks every setting before any work is done; returns the final settings
 * (with the height that lock on gives) and the warnings. Throws a Refusal
 * that names the setting.
 */
export function checkNightlight(input: NightlightSettings, aspect: number): { settings: NightlightSettings; warnings: string[] } {
  const s = { ...input };
  if (s.orientation !== 'upright') throw new Refusal('NL-20', 'print orientation Flat is refused for the nightlight shade; it prints upright');
  inRange('NL-03', 'width', s.width, 30, 150);
  if (typeof s.lock !== 'boolean') throw new Refusal('NL-05', 'lock proportions must be on or off');
  inRange('NL-06', 'base diameter', s.baseDiameter, 8, 40);
  if (s.clip !== 'c' && s.clip !== 'ring') throw new Refusal('NL-07', `clip type ${String(s.clip)} is not C or Ring`);
  if (s.clip === 'c') inRange('NL-08', 'opening angle', s.openingAngle, 60, 160);
  inRange('NL-09', 'clip height', s.clipHeight, 0.8, 20);
  inRange('NL-10', 'clip wall', s.clipWall, 1.2, 4.0);
  inRange('NL-12', 'web height', s.webHeight, 0.8, 20);
  inRange('NL-13', 'shoulder clearance', s.shoulder, 0, 20);
  inRange('NL-14', 'corner radius', s.cornerRadius, 0, 12);
  if (s.fit !== 'keep' && s.fit !== 'fill') throw new Refusal('C-14', `photo fit ${String(s.fit)} is not Keep proportions or Fill`);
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
  inRange('C-18', 'line width', s.lineWidth, 0.2, 1.2);

  if (s.lock) {
    const h = lockedHeight(s, aspect);
    if (!(h >= 30 && h <= 150)) throw new Refusal('NL-04', `with lock on, the height follows from the width and the photo: ${h.toFixed(1)} mm is outside 30 to 150`);
    s.height = h;
  }
  inRange('NL-04', 'height', s.height, 30, 150);

  const d = derive(s);
  const minStandoff = d.outerRadius + Math.max(2, s.shoulder);
  if (!Number.isFinite(s.standoff)) throw new Refusal('NL-11', 'standoff is not a number');
  if (s.standoff < minStandoff - 1e-9) throw new Refusal('NL-28', `standoff ${s.standoff} mm is under ${+minStandoff.toFixed(3)} mm, the clip's outer radius plus max(2, shoulder clearance)`);
  if (s.standoff > 80) throw new Refusal('NL-11', `standoff ${s.standoff} is outside ${+minStandoff.toFixed(3)} to 80`);
  const picture = s.height - s.borderWidth - d.bottomBand;
  if (picture < 8 * s.pitch - 1e-9) {
    throw new Refusal('NL-28', `height ${+s.height.toFixed(3)} mm leaves ${+picture.toFixed(3)} mm of picture above the ${d.bottomBand} mm bottom band; at least ${8 * s.pitch} mm is needed`);
  }
  if (2 * s.borderWidth > s.height - 2 * s.pitch || 2 * s.borderWidth > s.width - 2 * s.pitch) throw new Refusal('C-34', 'the border leaves no picture');

  const { nU, nV } = panelGrid(s.width, s.height, s.pitch);
  const triangles = panelCounts(nU, nV).triangles;
  // C-36 and C-37, or WR-31's levels for the page's class of device.
  const overWarning = applyLimits(triangles, s.limits, (level) => panelPitchUnder(s.width, s.height, s.pitch, level));
  const warnings: string[] = [];
  if (s.tMin < 2 * s.lineWidth) warnings.push('C-31: the thinnest wall is under two lines');
  if (s.tMax > 5.0) warnings.push('C-32: little light will pass');
  if (s.pitch > 0.5) warnings.push('C-33: the picture will look coarse');
  if (overWarning) warnings.push(overWarning);
  return { settings: s, warnings };
}

type Vec2 = [number, number];
type Vec3 = [number, number, number];

/** NL-23: the point at radius r and angle ψ (degrees) round the clip's axis. */
export function clipPoint(cx: number, cy: number, r: number, psiDeg: number): Vec2 {
  const psi = (psiDeg * Math.PI) / 180;
  return [cx + r * Math.sin(psi), cy + r * Math.cos(psi)];
}

/** The clip's corner angles in degrees: the polyline corners of NL-24, or the 64-gon of NL-25. */
export function clipAngles(s: NightlightSettings): number[] {
  const { segments } = derive(s);
  if (s.clip === 'ring') return Array.from({ length: 64 }, (_, m) => (360 * m) / 64);
  const start = s.openingAngle / 2;
  const sweep = 360 - s.openingAngle;
  return Array.from({ length: segments + 1 }, (_, m) => start + (sweep * m) / segments);
}

function signedArea(poly: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

/** The clip's cross-section: one polygon (C) or an outer polygon with a hole (ring), counter-clockwise outside. */
export function clipPolygons(s: NightlightSettings, cx: number, cy: number): Vec2[][] {
  const { innerRadius: ri, outerRadius: ro } = derive(s);
  const angles = clipAngles(s);
  if (s.clip === 'ring') {
    let outer = angles.map((a) => clipPoint(cx, cy, ro, a));
    let inner = angles.map((a) => clipPoint(cx, cy, ri, a));
    if (signedArea(outer) < 0) outer = outer.reverse();
    if (signedArea(inner) > 0) inner = inner.reverse();
    return [outer, inner];
  }
  // Outer arc one way, inner arc back: the two flat ends join them along ψ = θ_o/2 and 360° − θ_o/2.
  let poly = [...angles.map((a) => clipPoint(cx, cy, ro, a)), ...angles.slice().reverse().map((a) => clipPoint(cx, cy, ri, a))];
  if (signedArea(poly) < 0) poly = poly.reverse();
  return [poly];
}

export interface Box3 {
  min: Vec3;
  max: Vec3;
}

export interface NightlightModel {
  settings: NightlightSettings;
  derived: Derived;
  nU: number;
  nV: number;
  /** D (PA-09). */
  depth: number;
  rect: PhotoRect;
  thickness: Float64Array;
  inPhoto: Uint8Array;
  /** The clip's axis, before the move to the origin. */
  axis: Vec2;
  plate: Box3;
  web: Box3 | null;
  /** The united body, moved to the origin (G-02). */
  mesh: Mesh;
  /** What the move subtracted, so positions before the move are mesh + offset. */
  offset: Vec3;
  /** The body's bounding box size, and the size NL-29 gives. */
  size: Vec3;
  expectedSize: Vec3;
  triangles: number;
  points: number;
  warnings: string[];
}

/** The checked settings, the panel with its thickness map, and the parts behind it: everything before the union. */
export interface NightlightSamples {
  settings: NightlightSettings;
  warnings: string[];
  derived: Derived;
  /** The panel's grid and its thickness map. */
  panel: Panel;
  /** G-10: T_b for Thick, t_min for Thin. */
  borderValue: number;
  axis: Vec2;
  plate: Box3;
  web: Box3 | null;
  clip: Vec2[][];
}

/** NL-20 to NL-26: the panel's samples and the parts to unite with it. */
export function nightlightSamples(photo: Rgba8, settings: Partial<NightlightSettings> = {}): NightlightSamples {
  if (photo.width < 1 || photo.height < 1) throw new Refusal('NL-02', 'the photo has no pixels');
  const { settings: s, warnings } = checkNightlight({ ...NIGHTLIGHT_DEFAULTS, ...settings }, photo.width / photo.height);
  const d = derive(s);
  const tone: ToneSettings = toneOf(s);
  const borderValue = s.borderStyle === 'thick' ? (s.borderThickness ?? s.tMax) : s.tMin;

  // NL-20, NL-21: the panel, with the bottom band; NL-31 to NL-34 and NL-37: its round corners, its window, and how the
  // picture meets the border.
  const panel = buildPanel(photo, {
    width: s.width,
    height: s.height,
    pitch: s.pitch,
    borderWidth: s.borderWidth,
    bottomBand: d.bottomBand,
    borderValue,
    cornerRadius: s.cornerRadius,
    wholePictureArea: s.fit === 'fill' || s.lock,
    tone,
  });
  const D = panel.depth;
  const W = s.width;
  const cx = W / 2; // NL-22
  const cy = D + s.standoff;
  const ri = d.innerRadius, ro = d.outerRadius;

  // NL-26: the plate joins the smooth face to the clip's wall at ψ = 180°, and stays e inside the panel's sides, so that it
  // never shows past a round corner and no edge of it lies on one's; the web stiffens it outside the gap.
  const e = s.cornerRadius > 0 ? cornerInset(0, s.height, s.cornerRadius) + 0.5 : 0;
  const plate: Box3 = { min: [Math.max(e, cx - ro), D - 0.4, 0], max: [Math.min(W - e, cx + ro), D + s.standoff - ri - s.clipWall / 2, s.clipHeight] };
  const web: Box3 | null = d.web ? { min: [cx - 1.5, D - 0.4, 0], max: [cx + 1.5, D + s.standoff - ro - s.shoulder, s.webHeight] } : null;
  return { settings: s, warnings, derived: d, panel, borderValue, axis: [cx, cy], plate, web, clip: clipPolygons(s, cx, cy) };
}

/** BJ-01: the cut z_s = h_j + 0.5 mm, with h_j = max(h_c, h_r), the height of the tallest part joined to the panel. */
export function nightlightCut(s: NightlightSettings): number {
  return cutHeight(Math.max(s.clipHeight, s.webHeight));
}

/** NL-31: how far the panel's outline lies in from each side at height z. */
const outline = (s: NightlightSettings) => (z: number) => cornerInset(z, s.height, s.cornerRadius);

/**
 * NL-35: the heights of the side edges' points below the cut, from the top
 * down: every grid row but the lowest that lies more than p/4 below z_s, then
 * z = 0. The grid's lowest row is z = 0 itself.
 */
export function rowsBelowCut(n: NightlightSamples, zs: number): number[] {
  const { nV } = n.panel;
  const H = n.settings.height;
  const rows: number[] = [];
  for (let j = 0; j < nV; j++) {
    const z = H - (j * H) / nV;
    if (z < zs - n.settings.pitch / 4) rows.push(z);
  }
  return [...rows, 0];
}

/**
 * BJ-02: lower part A, the panel z_s tall, with the full grid's columns and
 * every sample at the border value. With square corners it is one cell down,
 * with rows at z = z_s and z = 0. NL-35: with round ones it is the outline's
 * own solid, its side edges with the rows of rowsBelowCut, and points along
 * its edges only.
 */
export function lowerPanel(n: NightlightSamples, zs: number): Mesh {
  const { nU, depth: D } = n.panel;
  const { width: W, cornerRadius } = n.settings;
  if (!(cornerRadius > 0)) return panelMesh(nU, 1, W, zs, D, new Float64Array(2 * (nU + 1)).fill(n.borderValue));
  return flatPanelMesh(nU, W, D - n.borderValue, D, Float64Array.from([zs, ...rowsBelowCut(n, zs)]), outline(n.settings));
}

/** BJ-03: the panel grid's last row more than p/4 above z_s: upper part B keeps rows 0 to this one. */
export function lastPanelRow(n: NightlightSamples, zs: number): number {
  const { nV } = n.panel;
  const H = n.settings.height;
  let last = 0;
  while (H - ((last + 1) * H) / nV > zs + n.settings.pitch / 4) last++;
  return last;
}

/**
 * NL-38: the seam groove in the panel's two side edges, where slicers start
 * and end their outer walls instead of on the picture. It is in the grid's
 * rows where it is at least 0.05 mm deep, but not in the top two, nor in upper
 * part B's lowest grid row or any below that. So the top edge, the join along
 * the cut and lower part A are as they are without it. There is none where the
 * border is under 2 mm thick or under 2 mm wide.
 */
export function seamGroove(n: NightlightSamples): SeamGroove | undefined {
  const { height: H, borderWidth } = n.settings;
  if (n.borderValue < 2 || borderWidth < 2) return undefined;
  const { nV, depth: D } = n.panel;
  const lowest = lastPanelRow(n, nightlightCut(n.settings));
  let first = 0;
  const depths: number[] = [];
  for (let j = 2; j < lowest; j++) {
    const z = H - (j * H) / nV;
    const g = Math.min(0.6, z - n.derived.bottomBand + 0.4, H - borderWidth / 2 - z);
    if (g < 0.05) continue;
    if (depths.length === 0) first = j;
    depths.push(g);
  }
  return depths.length > 0 ? { y: D - n.borderValue / 2, first, depths } : undefined;
}

/**
 * BJ-03: upper part B: the grid's rows more than p/4 above z_s with their
 * samples, then one row at z = z_s at the border value, without the bottom
 * edge wall (M-15), so it is open along the cut. Each row runs from side to
 * side of the outline at its own height (NL-35). The seam groove is in this
 * part alone (NL-38).
 */
export function upperPanel(n: NightlightSamples, zs: number): Mesh {
  const { nU, nV, depth: D } = n.panel;
  const H = n.settings.height;
  const z = (j: number) => H - (j * H) / nV; // the panel's own rows (M-31)
  const last = lastPanelRow(n, zs);
  const rows = last + 2;
  const rowZ = new Float64Array(rows);
  for (let j = 0; j <= last; j++) rowZ[j] = z(j);
  rowZ[rows - 1] = zs;
  const cols = nU + 1;
  const thickness = new Float64Array(rows * cols);
  thickness.set(n.panel.thickness.subarray(0, (last + 1) * cols));
  thickness.fill(n.borderValue, (last + 1) * cols);
  return panelMesh(nU, rows - 1, n.settings.width, H, D, thickness, { rowZ, bottomWall: false, inset: outline(n.settings), groove: seamGroove(n) });
}

/** The whole panel in one piece, which the tests unite with the parts behind it to check the band join against (BT-02). */
export function wholePanel(n: NightlightSamples): Mesh {
  const { nU, nV, depth, thickness } = n.panel;
  return panelMesh(nU, nV, n.settings.width, n.settings.height, depth, thickness, { inset: outline(n.settings), groove: seamGroove(n) });
}

/** NL-26: the plate, the clip and the web, as parts for the kernel. */
export function nightlightKernelParts(n: NightlightSamples): Part[] {
  const parts: Part[] = [
    { kind: 'box', min: n.plate.min, max: n.plate.max },
    { kind: 'prism', polygons: n.clip, height: n.settings.clipHeight },
  ];
  if (n.web) parts.push({ kind: 'box', min: n.web.min, max: n.web.max });
  return parts;
}

/**
 * NL-27 as the band join amends it (BJ-01 to BJ-07): the kernel unites the
 * plate, the web and the clip with a short piece of the bottom band, and the
 * rest of the panel is joined to it along the cut. `join` 'whole' unites the
 * whole panel instead, as before the band join; the tests keep it (BT-02).
 */
export async function buildNightlight(photo: Rgba8, settings: Partial<NightlightSettings> = {}, join: JoinMethod = 'band'): Promise<NightlightModel> {
  const samples = nightlightSamples(photo, settings);
  const { settings: s, warnings, derived: d, panel, axis, plate, web } = samples;
  const D = panel.depth;
  const W = s.width;
  const [cx, cy] = axis;
  const ri = d.innerRadius, ro = d.outerRadius;
  let mesh: Mesh;
  if (join === 'whole') {
    mesh = await uniteParts([{ kind: 'mesh', mesh: wholePanel(samples) }, ...nightlightKernelParts(samples)]); // NL-27
  } else {
    const zs = nightlightCut(s);
    const lower = await uniteParts([{ kind: 'mesh', mesh: lowerPanel(samples, zs) }, ...nightlightKernelParts(samples)]);
    mesh = bandJoin(lower, upperPanel(samples, zs), zs).mesh;
  }
  const moved = moveToOrigin(mesh); // G-02

  // NL-29: the panel's box together with the clip's corner points.
  let x0 = 0, x1 = W, y1 = D;
  for (const a of clipAngles(s)) {
    for (const r of [ri, ro]) {
      const [x, y] = clipPoint(cx, cy, r, a);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  return {
    settings: s,
    derived: d,
    nU: panel.nU,
    nV: panel.nV,
    depth: D,
    rect: panel.rect,
    thickness: panel.thickness,
    inPhoto: panel.inPhoto,
    axis: [cx, cy],
    plate,
    web,
    mesh,
    offset: moved.min,
    size: moved.size,
    expectedSize: [x1 - x0, y1, s.height],
    triangles: mesh.indices.length / 3,
    points: mesh.positions.length / 3,
    warnings,
  };
}
