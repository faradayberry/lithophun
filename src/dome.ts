// Dome light: a hollow sphere with a neck and lip
// that fit a ceiling-fan light kit's shade holder, ventilation slots in the
// neck, one photo mapped over the sphere as relief, closed at the bottom by
// default, printed upside down on its lip. Rules DM-01 to DM-78. The lip
// height, screw band and neck length follow from the measured mount (DM-76),
// and the bulb's own size is checked against the bore and the sphere (DM-77).
// The whole body is rings of the same column count and the slots follow
// column lines (DM-36 to DM-38), so no kernel union is needed. One frame of
// three angles, the facing angle, the face tilt and the photo turn, places
// both photo kinds (DM-40, DM-44, DM-92); dragging the photo in the preview
// turns that frame (DM-93, DM-94). The Preset choice (DM-80 to DM-84, DM-88
// to DM-91, DM-96, DM-97) only picks the photo, its kind and its placement; it
// is in dome-preset.ts. The lit preview's bulb (DM-85 to DM-87) is in
// preview-mesh.ts and preview-light.ts. The pointed pole (DM-104 to DM-112)
// bends the globe's bottom into a shallow cone, so that it prints without
// supports; its samples take the picture and the light of the round globe
// straight above them, the light worked out with the same bulb.

import type { Mesh } from './mesh.js';
import type { Rgba8 } from './png.js';
import { luminance, resample, resampleWrapped, toneMapper, type LuminanceImage, type ToneCurve } from './photo.js';
import { moveToOrigin } from './closedtube.js';
import { checkTone, Refusal, toneOf } from './cylinder.js';
import { GENERIC_WHITE, type ProfileSpec } from './profile.js';
import { applyLimits, smallestPitch, type TriangleLimits } from './limits.js';
import { bulbLamps } from './preview-light.js';

export type PhotoKind = 'disc' | 'map';
export type DiscLayout = 'wrap' | 'half';

export interface DomeSettings {
  /** DM-03: 60 to 300 mm, the smooth face's diameter. */
  sphereDiameter: number;
  /** DM-04. */
  photoKind: PhotoKind;
  /** DM-05. */
  discLayout: DiscLayout;
  /** DM-06: −90 to 90 degrees below the horizontal, for both photo kinds; 90 faces straight down, 0 toward the facing angle, −90 straight up. */
  faceTilt: number;
  /** DM-07, Half layout only. */
  back: 'border' | 'repeat';
  /** DM-08; the manual values are fractions of the photo's width. */
  discCircle: 'auto' | 'manual';
  circleX: number;
  circleY: number;
  circleRadius: number;
  /** DM-09: −180 to 180 degrees about the direction the photo's centre faces, anticlockwise as seen from outside; both photo kinds. */
  photoTurn: number;
  /** DM-10. */
  reliefSide: 'outside' | 'inside';
  /** DM-11: 40 to 160 mm, the inside diameter of the shade holder. */
  holderSize: number;
  /** DM-14: 1.6 to 5.0 mm. */
  neckWall: number;
  /** DM-15: 0 (no hole) to 60 mm. */
  ventHole: number;
  /** DM-16: 0 to 30 mm along the surface. */
  capBand: number;
  /** DM-17: as C-07, 0.3 mm by default for this shape. */
  pitch: number;
  /** DM-18: 0 (none) to 24 slots in the neck. */
  neckSlots: number;
  /** DM-19: 1.5 to 6.0 mm. */
  slotWidth: number;
  /** DM-101: s_t, where the slots begin, down from the top of the lip: h_l to s_b − L_s (DM-27). Absent, it follows the lip's bottom, h_l. */
  slotsFrom?: number;
  /** DM-102: s_b, where the slots end, down from the top of the lip: s_t + L_s (DM-27) to h_l + h_n − 2 mm. Absent, it follows 2 mm above the joint. */
  slotsTo?: number;
  /** DM-70: 7 to 19 mm, from the holder's top inside down to the thumb screws' centre line. */
  screwOffset: number;
  /** DM-71: 1 to 20 mm, how far a thumb screw reaches in from the holder's inner wall, turned fully in. */
  screwReach: number;
  /** DM-72: 5 to 60 mm, from the holder's top inside down to its bottom rim. */
  holderDepth: number;
  /** DM-73: 0 to 50 mm, how far below the holder's rim the globe meets the neck. */
  globeDrop: number;
  /** DM-74: 30 to 150 mm, the bulb's widest diameter. */
  bulbDiameter: number;
  /** DM-75: 30 to 250 mm, the bulb's length, taken as hanging from the holder's top inside. */
  bulbLength: number;
  // Common settings at their slice 1 defaults.
  tMin: number;
  tMax: number;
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
  /** DM-92: φ_c, −180 to 180 degrees round the axis that the photo's centre faces, for both photo kinds; 0 is the front. The grid and the slots do not turn with it (DM-26, DM-34). */
  facingAngle: number;
  /** DM-104: the globe's bottom, the top of the print, comes to a shallow point, so it prints without supports. Only with outside relief and no vent hole (DM-39). */
  pointedPole: boolean;
  /** DM-105: κ, 45 to 60 degrees, how far the point's sides lean from upright; used only with the pointed pole. */
  pointAngle: number;
  /** WR-31: the page's triangle limits for its class of device; absent, C-36 and C-37 apply. */
  limits?: TriangleLimits;
}

export const DOME_DEFAULTS: Readonly<DomeSettings> = Object.freeze({
  sphereDiameter: 150,
  photoKind: 'disc',
  discLayout: 'half',
  faceTilt: 90,
  back: 'repeat',
  discCircle: 'auto',
  circleX: 0.5,
  circleY: 0.5,
  circleRadius: 0.5,
  photoTurn: 0,
  reliefSide: 'outside',
  holderSize: 85,
  neckWall: 2.0,
  ventHole: 0,
  capBand: 8,
  pitch: 0.3,
  neckSlots: 12,
  slotWidth: 3.0,
  // DM-70 to DM-75: a measured light kit and bulb, and the globe drop.
  screwOffset: 10,
  screwReach: 8,
  holderDepth: 20,
  // DM-73: the globe meets the neck at the holder's rim, so the neck is the holder's depth less the lip (DM-76).
  globeDrop: 0,
  bulbDiameter: 70,
  bulbLength: 120,
  tMin: 0.8,
  tMax: 3.0,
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
  facingAngle: 0,
  // DM-104, DM-105: off, so every earlier job and export stays as it was.
  pointedPole: false,
  pointAngle: 60,
});

/**
 * DM-105 v1.16: the point angle's range. Up to 60°, the point's walls rest on the layer below with layers of 0.1 mm;
 * steeper, a ring of the wall hangs over the air where the cone starts.
 */
export const POINT_ANGLE = Object.freeze({ lo: 45, hi: 60 });

/** DM-61, DM-112 v1.16: over this point angle, in degrees, the point needs layers of 0.1 mm or finer; at it or under, 0.12 mm will do. */
export const FINE_LAYERS_OVER = 55;

/** DM-61, DM-112 v1.16: whether the point angle needs layers of 0.1 mm or finer, rather than the printing guide's 0.12 mm. */
export const needsFineLayers = (pointAngle: number): boolean => pointAngle > FINE_LAYERS_OVER;

/** DM-51: shown beside the mount and bulb settings. */
export const MOUNT_NOTE =
  "Measure with calipers: the holder's inside diameter; from the holder's top inside down to the middle of the thumb screws; how far a screw reaches in from the inner wall when turned fully in; the holder's depth, from its top inside to its bottom rim; and the bulb's widest diameter and its length. Usual holder sizes are 2¼, 3¼, 4 and 6 in.";
/** DM-52. */
export const DOME_NOTE = 'Use an LED bulb of 15 W or less; an incandescent or halogen bulb will soften the print. The neck slots let warm air out.';
/** DM-61 v1.14, DM-53: shown with no vent hole, beside the export button and in the export note. */
export const SUPPORTS_NOTE =
  'Turn on supports for overhangs steeper than 70°: a threshold angle of 20° in Bambu Studio, OrcaSlicer and PrusaSlicer, which measure it from flat, or 70° in Cura. ' +
  'The closed bottom of the dome is the top of the print; tree supports on the build plate only grow up through the bore and hold the top cap from inside. ' +
  "The printing guide gives each slicer's settings.";

/** An angle in a note or a hint, as set: in degrees, with at most two decimals. */
export const angleText = (degrees: number): string => `${String(Number(degrees.toFixed(2)))}°`;

/** DM-61 v1.16, DM-53: the note with the pointed pole on, in place of SUPPORTS_NOTE, with the angle as set and the layers it needs. */
export const pointedNote = (pointAngle: number): string =>
  `No supports: the pointed pole closes the top of the print at ${angleText(pointAngle)} from upright, so nothing needs holding up. Turn supports off in the slicer. The printing guide says the same.` +
  (needsFineLayers(pointAngle) ? " Print it with layers of 0.1 mm or finer, so that the point's walls rest on the layer below." : ' Layers of 0.12 mm or finer will do.');

/** DM-61: the note for a dome with no vent hole, beside the export button and in the export note: supports, or with the pointed pole, none. */
export function supportsNote(s: Pick<DomeSettings, 'pointedPole' | 'pointAngle'>): string {
  return s.pointedPole ? pointedNote(s.pointAngle) : SUPPORTS_NOTE;
}

/** DM-50, DM-106: how far the pointed pole's tip lies below the round globe's lowest point, R / sin κ − R, in mm. */
export function pointRise(sphereDiameter: number, pointAngle: number): number {
  const R = sphereDiameter / 2;
  return R / Math.sin((pointAngle * Math.PI) / 180) - R;
}

export interface DomeGeometry {
  R: number;
  /** Border value t_e (G-10) and the faces' radii in the border bands (DM-31). */
  te: number;
  rhoO: number;
  rhoI: number;
  outside: boolean;
  /** DM-20: lip, neck and bore diameters. */
  lip: number;
  neck: number;
  bore: number;
  /** DM-76: lip height h_l, screw band b_s and neck length h_n. */
  lipHeight: number;
  screwBand: number;
  neckLength: number;
  /** DM-32, DM-33 (radians). */
  thetaN: number;
  thetaB: number;
  thetaTop: number;
  thetaEnd: number;
  thetaBot: number;
  hole: boolean;
  /** DM-34, DM-35. */
  reliefStart: number;
  smoothStart: number;
  nU: number;
  nV: number;
  kS: number;
  /** DM-36: z_j, z_t, and the bore's joint with the inner face. */
  zJoint: number;
  zTop: number;
  zBore: number;
  /** DM-26: the slots run from z_a = z_t − s_b up to z_b = z_t − s_t. */
  zA: number;
  zB: number;
  /** DM-101: the slots begin at the lip's bottom, so their top is the lip's ring there. */
  slotsAtLip: boolean;
  /**
   * DM-106: θ_p = 90° + κ, in radians, where the pointed pole's cone touches the sphere; null without the pointed pole.
   * DM-110: the smooth face's k_s rows then run from its start to θ_p, the last at θ_p, and its pole is the tip.
   */
  thetaP: number | null;
  /**
   * DM-26: each slot's first and last column; empty with no slots. DM-38: `point` is φ_v's column, where the V at
   * z_a has its point: the column line nearest the middle of the slot's, the one with the smaller angle when two are.
   */
  slots: { first: number; last: number; point: number }[];
  /** Relief rows inside the photo area. */
  photoRows: number;
}

function inRange(rule: string, name: string, value: number, lo: number, hi: number): void {
  if (!Number.isFinite(value)) throw new Refusal(rule, `${name} is not a number`);
  if (value < lo || value > hi) throw new Refusal(rule, `${name} ${value} is outside ${lo} to ${hi}`);
}

const borderValueOf = (s: DomeSettings) => (s.borderStyle === 'thick' ? (s.borderThickness ?? s.tMax) : s.tMin);

/** A length for a message: at most two decimals, with no trailing zeros. */
const mmText = (v: number) => String(Number(v.toFixed(2)));

/** DM-76: the solid band under the lip where the thumb screws press, 4 mm each side of their centre line. */
export const SCREW_BAND = 8;
/** DM-78: the neck lies 3.75 mm in from the holder's inner wall (DM-20), and the screws need 1 mm more to grip it. */
export const SCREW_REACH_NEEDED = 4.75;
/** DM-78: the neck length h_n must lie from 5 to 60 mm. */
export const NECK_LENGTH = Object.freeze({ lo: 5, hi: 60 });

export interface MountSizes {
  /** DM-20: lip, neck and bore diameters. */
  lip: number;
  neck: number;
  bore: number;
  /** DM-76. */
  lipHeight: number;
  screwBand: number;
  neckLength: number;
}

/**
 * DM-20 and DM-76: the sizes that follow from the mount settings, with the
 * top of the lip against the holder's top inside. The page shows the bore,
 * the lip height and the neck length (DM-21).
 */
export function mountSizes(s: Pick<DomeSettings, 'holderSize' | 'neckWall' | 'screwOffset' | 'holderDepth' | 'globeDrop'>): MountSizes {
  const lip = s.holderSize - 1.5;
  const neck = lip - 6;
  const bore = neck - 2 * s.neckWall;
  const lipHeight = s.screwOffset - 4;
  return { lip, neck, bore, lipHeight, screwBand: SCREW_BAND, neckLength: s.holderDepth + s.globeDrop - lipHeight };
}

/** DM-101, DM-102: the slots' ends that follow the neck: from the lip's bottom, h_l, down to 2 mm above the joint, h_l + h_n − 2. */
export function slotEnds(s: Pick<DomeSettings, 'screwOffset' | 'holderDepth' | 'globeDrop'>): { from: number; to: number } {
  const lipHeight = s.screwOffset - 4;
  const neckLength = s.holderDepth + s.globeDrop - lipHeight;
  return { from: lipHeight, to: lipHeight + neckLength - 2 };
}

/** DM-27: L_s, the shortest a slot may be, the larger of 3 mm and w_s / 2 + 1 mm, so that its V leaves it straight sides (DM-38). */
export function shortestSlot(slotWidth: number): number {
  return Math.max(3, slotWidth / 2 + 1);
}

/** DM-27, DM-101, DM-102: why a slot must be L_s tall, as a refusal says it; at 4 mm wide or less, L_s is 3 mm. */
function slotTallText(slotWidth: number): string {
  const least = shortestSlot(slotWidth);
  return least > 3 ? `at ${mmText(slotWidth)} mm wide a slot must be at least ${mmText(least)} mm tall` : 'a slot must be at least 3 mm tall';
}

/**
 * DM-38: how far each point of the rings at z_a is raised, by column: (d_n / 2) · Δ on a slot's column lines, its
 * first and last included, where Δ is the line's angle from φ_v; 0 elsewhere. The slot's end at z_a is then a V
 * whose sides rise at 45° along the neck's outer face.
 */
export function slotRise(g: Pick<DomeGeometry, 'nU' | 'neck' | 'slots'>): Float64Array {
  const rise = new Float64Array(g.nU);
  const step = (2 * Math.PI) / g.nU;
  for (const { first, last, point } of g.slots) for (let i = first; i <= last; i++) rise[i] = (g.neck / 2) * Math.abs(i - point) * step;
  return rise;
}

/** DM-101, DM-102: where the slots begin and end, down from the top of the lip: the settings, or the ends that follow the neck. */
export function slotSpan(s: Pick<DomeSettings, 'screwOffset' | 'holderDepth' | 'globeDrop' | 'slotsFrom' | 'slotsTo'>): { from: number; to: number } {
  const ends = slotEnds(s);
  return { from: s.slotsFrom ?? ends.from, to: s.slotsTo ?? ends.to };
}

/** DM-103's note, shown under the slots and in the printing guide when the slots overlap the screw band. */
export const SCREW_RIB_NOTE = 'Turn the globe in the holder so that each thumb screw presses on a rib between two slots, not into a slot.';

/**
 * DM-103: whether the slots overlap the screw band, which runs from 4 mm
 * above the screws' centre line, s_o − 4, to 4 mm below it, s_o + 4: when
 * s_t is under s_o + 4 and s_b is over s_o − 4. With no slots, never.
 */
export function slotsCrossScrews(s: Pick<DomeSettings, 'screwOffset' | 'holderDepth' | 'globeDrop' | 'slotsFrom' | 'slotsTo' | 'neckSlots'>): boolean {
  if (!(s.neckSlots > 0)) return false;
  const { from, to } = slotSpan(s);
  return from < s.screwOffset + SCREW_BAND / 2 && to > s.screwOffset - SCREW_BAND / 2;
}

/**
 * DM-39, DM-104: the pointed pole needs outside relief and no vent hole. The refusal, naming the setting, when it is on
 * without them; null otherwise. Opening a project refuses the same (DA-42).
 */
export function pointedPoleRefused(s: Pick<DomeSettings, 'pointedPole' | 'reliefSide' | 'ventHole'>): Refusal | null {
  if (!s.pointedPole) return null;
  if (s.reliefSide !== 'outside') return new Refusal('DM-39', 'pointed pole needs outside relief: with inside relief, the relief would cross itself near the point');
  if (s.ventHole > 0) return new Refusal('DM-39', `pointed pole needs no vent hole, and vent hole diameter is ${s.ventHole} mm: a vent hole of 30 mm or more already prints without supports`);
  return null;
}

/** DM-20, DM-26, DM-31 to DM-35, DM-76, with the refusals of DM-27 and DM-39. */
export function domeGeometry(s: DomeSettings): DomeGeometry {
  const R = s.sphereDiameter / 2;
  const te = borderValueOf(s);
  const outside = s.reliefSide === 'outside';
  const rhoO = outside ? R + te : R;
  const rhoI = outside ? R : R - te;
  const { lip, neck, bore, lipHeight, screwBand, neckLength } = mountSizes(s);

  if (neck / 2 > 0.8 * rhoO) throw new Refusal('DM-39', `holder size ${s.holderSize} mm gives a ${neck.toFixed(1)} mm neck, over 0.8 of the sphere's outer radius; use a larger sphere or a smaller holder`);
  if (s.ventHole / 2 > 0.5 * R) throw new Refusal('DM-39', `vent hole diameter ${s.ventHole} mm is over half the sphere's radius (${R} mm)`);
  if (!outside && R - s.tMax < bore / 2 + 2) throw new Refusal('DM-39', `relief side Inside leaves ${(R - s.tMax).toFixed(2)} mm from the axis to the thickest wall, under the bore radius plus 2 mm (${(bore / 2 + 2).toFixed(2)} mm)`);
  if (bore / 2 >= rhoI - 1e-9) throw new Refusal('DM-39', `holder size ${s.holderSize} mm and neck wall ${s.neckWall} mm give a ${bore.toFixed(1)} mm bore that does not meet the inner face`);
  const pole = pointedPoleRefused(s);
  if (pole) throw pole;

  const thetaN = Math.asin(neck / 2 / rhoO); // DM-32
  const thetaB = Math.asin(bore / 2 / rhoI);
  const thetaTop = Math.max(thetaN, thetaB) + s.borderWidth / R; // DM-33
  const hole = s.ventHole > 0;
  const thetaBot = hole ? Math.PI - Math.asin(s.ventHole / 2 / R) : Math.PI;
  const thetaEnd = hole ? thetaBot - s.capBand / R : Math.PI;
  const reliefStart = outside ? thetaN : thetaB; // DM-34
  const smoothStart = outside ? thetaB : thetaN; // DM-35
  const nU = Math.max(8, Math.floor((2 * Math.PI * R) / s.pitch + 0.5));
  const nV = Math.max(1, Math.floor((R * (thetaBot - reliefStart)) / s.pitch + 0.5));
  const dThetaS = 2 * Math.acos(1 - 0.005 / R); // R · (1 − cos(Δθ_s / 2)) = 0.005 mm
  // DM-106, DM-110: with the pointed pole, the sphere's smooth face ends at θ_p = 90° + κ, where the cone touches it.
  const thetaP = s.pointedPole ? Math.PI / 2 + (s.pointAngle * Math.PI) / 180 : null;
  const kS = Math.max(1, Math.ceil(((thetaP ?? thetaBot) - smoothStart) / dThetaS - 1e-12));
  let photoRows = 0;
  for (let j = 0; j <= nV; j++) {
    const theta = reliefStart + ((thetaBot - reliefStart) * j) / nV;
    if (theta >= thetaTop - 1e-9 && theta <= thetaEnd + 1e-9) photoRows++;
  }
  if (photoRows < 8) {
    throw new Refusal('DM-39', `the photo area is ${photoRows} relief rows tall, under 8; the holder size, border width, vent hole diameter, cap band and pitch set it`);
  }
  const zJoint = Math.sqrt(rhoO * rhoO - (neck / 2) ** 2); // DM-36
  const zTop = zJoint + neckLength + lipHeight;
  const zBore = Math.sqrt(rhoI * rhoI - (bore / 2) ** 2);

  // DM-26, DM-27: slots through the neck wall, from z_a = z_t − s_b up to z_b = z_t − s_t (DM-101, DM-102), on whole
  // columns. By default the whole neck, from the lip down to 2 mm above the joint; the screw band no longer keeps them
  // out (DM-24). Slots that begin at the lip's bottom share its ring there (DM-36).
  const span = slotSpan(s);
  const zA = zTop - span.to;
  const zB = zTop - span.from;
  const slotsAtLip = Math.abs(span.from - lipHeight) < 1e-6;
  const slots: { first: number; last: number; point: number }[] = [];
  if (s.neckSlots > 0) {
    const least = shortestSlot(s.slotWidth);
    if (zB - zA < least - 1e-9) {
      const why = least > 3 ? `, the shortest a slot ${mmText(s.slotWidth)} mm wide may be` : '';
      throw new Refusal('DM-27', `slots to ${mmText(span.to)} mm leaves the slots ${mmText(zB - zA)} mm tall below slots from ${mmText(span.from)} mm, under ${mmText(least)} mm${why}; or set neck slots to 0`);
    }
    if (zA <= zBore + 1e-9) {
      throw new Refusal('DM-27', `neck slots: the slots would start at ${zA.toFixed(2)} mm, below where the bore meets the sphere (${zBore.toFixed(2)} mm); lengthen the neck with the holder depth or globe drop, or use no slots`);
    }
    const rib = (Math.PI * neck) / s.neckSlots - s.slotWidth;
    if (rib < 3 - 1e-9) {
      throw new Refusal('DM-27', `neck slots ${s.neckSlots} of width ${s.slotWidth} mm leave ${rib.toFixed(2)} mm of solid neck between slots; at least 3 mm is needed`);
    }
    // The slots do not turn with φ_c (DM-26), and nor does the grid (DM-34).
    const half = s.slotWidth / neck; // half the slot width over the neck's outer radius, in radians
    for (let k = 0; k < s.neckSlots; k++) {
      const centre = -Math.PI + ((k + 0.5) * 2 * Math.PI) / s.neckSlots;
      const taken: number[] = [];
      for (let i = 0; i < nU; i++) {
        const phi = -Math.PI + (2 * Math.PI * i) / nU;
        let delta = (phi - centre) % (2 * Math.PI);
        if (delta > Math.PI) delta -= 2 * Math.PI;
        if (delta < -Math.PI) delta += 2 * Math.PI;
        if (Math.abs(delta) <= half + 1e-12) taken.push(i);
      }
      if (taken.length < 2) {
        throw new Refusal('DM-27', `slot width ${s.slotWidth} mm takes ${taken.length} column${taken.length === 1 ? '' : 's'} of the neck at this pitch; a slot needs at least 2`);
      }
      // DM-38: φ_v, the column line nearest the middle of the slot's; of two equally near, the one with the smaller
      // angle. No slot reaches the seam (DM-26), so a larger column is a larger angle.
      const first = taken[0], last = taken[taken.length - 1];
      slots.push({ first, last, point: Math.floor((first + last) / 2) });
    }
  }
  return {
    R, te, rhoO, rhoI, outside, lip, neck, bore, lipHeight, screwBand, neckLength, thetaN, thetaB, thetaTop, thetaEnd, thetaBot, hole,
    reliefStart, smoothStart, nU, nV, kS, zJoint, zTop, zBore, zA, zB, slotsAtLip, thetaP, slots,
    photoRows,
  };
}

/**
 * Triangle and point counts of the ring mesh (DM-37, DM-38). Without slots
 * the neck takes 8 · n_u triangles. With slots it has four more rings, and
 * 16 · n_u + 4 · n_s triangles: what the slots take from the two slotted
 * bands, their top and bottom strips give back, and each slot adds two sides.
 * Slots that begin at the lip's bottom take its ring as their top, so the
 * neck has one ring and 2 · n_u triangles fewer. With the pointed pole the
 * smooth face has k_s + 1 rings, the last at θ_p, before its pole (DM-110).
 */
export function domeCounts(g: Pick<DomeGeometry, 'outside' | 'nU' | 'nV' | 'kS' | 'hole' | 'slots' | 'slotsAtLip'> & { thetaP?: number | null }): { triangles: number; points: number } {
  const smoothRows = g.kS + 1 + (typeof g.thetaP === 'number' ? 1 : 0);
  const outerRows = g.outside ? g.nV + 1 : smoothRows;
  const innerRows = g.outside ? smoothRows : g.nV + 1;
  const n = g.nU;
  const slotted = g.slots.length > 0;
  const atLip = slotted && g.slotsAtLip;
  const facePairs = (rows: number) => (g.hole ? 2 * n * (rows - 1) : 2 * n * (rows - 2) + n);
  const neck = slotted ? 16 * n + 4 * g.slots.length - (atLip ? 2 * n : 0) : 8 * n;
  const triangles = neck + facePairs(outerRows) + facePairs(innerRows) + 2 * n + (g.hole ? 2 * n : 0);
  const points = n * ((slotted ? (atLip ? 4 : 5) : 3) + outerRows + (slotted ? 3 : 1) + innerRows) - (g.hole ? 0 : 2 * (n - 1));
  return { triangles, points };
}

/** DM-41 Auto: the smallest box of pixels with luminance at least 0.05; centre and half its longer side. */
export function autoCircle(photo: Rgba8): { cx: number; cy: number; r: number } {
  const y = luminance(photo);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let row = 0; row < photo.height; row++) {
    for (let col = 0; col < photo.width; col++) {
      if (y[row * photo.width + col] >= 0.05) {
        if (col < x0) x0 = col;
        if (col > x1) x1 = col;
        if (row < y0) y0 = row;
        if (row > y1) y1 = row;
      }
    }
  }
  if (x0 === Infinity) {
    x0 = 0;
    y0 = 0;
    x1 = photo.width - 1;
    y1 = photo.height - 1;
  }
  // Pixel k spans k to k + 1, so the box runs from x0 to x1 + 1.
  return { cx: (x0 + x1 + 1) / 2, cy: (y0 + y1 + 1) / 2, r: Math.max(x1 + 1 - x0, y1 + 1 - y0) / 2 };
}

export type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const DEG = 180 / Math.PI;

/** DM-30: the direction at polar angle θ from +Z and angle φ round the axis. */
export function direction(theta: number, phi: number): V3 {
  return [Math.sin(theta) * Math.sin(phi), -Math.sin(theta) * Math.cos(phi), Math.cos(theta)];
}

/** DM-40: the sine and cosine of an angle in degrees; those of whole multiples of 90° are exactly 0, 1 or −1. */
export function sinCosDegrees(degrees: number): [number, number] {
  const quarters = degrees / 90;
  if (Number.isInteger(quarters)) {
    const k = ((quarters % 4) + 4) % 4;
    return [[0, 1, 0, -1][k], [1, 0, -1, 0][k]];
  }
  const a = degrees / DEG;
  return [Math.sin(a), Math.cos(a)];
}

/** DM-40: the photo's face, up and right directions. */
export interface PhotoFrame {
  f: V3;
  u: V3;
  r: V3;
}

/** DM-92, DM-06, DM-09: the three angles that place the photo, in degrees. */
export type Placement = Pick<DomeSettings, 'facingAngle' | 'faceTilt' | 'photoTurn'>;

/** DM-96: where a photo starts with no preset, the defaults: φ_c 0, β 90 and γ 0, the photo's centre facing straight down with its top toward the front. */
export const DEFAULT_PLACEMENT: Readonly<Placement> = Object.freeze({ facingAngle: 0, faceTilt: 90, photoTurn: 0 });

/**
 * DM-40: the photo frame of the three angles, for both photo kinds. The face
 * direction f; the up direction u, turned by γ about f, anticlockwise as seen
 * from outside (right-handed about f); and the right direction r = u × f.
 */
export function photoFrame(p: Placement): PhotoFrame {
  const [sp, cp] = sinCosDegrees(p.facingAngle);
  const [sb, cb] = sinCosDegrees(p.faceTilt);
  const [sg, cg] = sinCosDegrees(p.photoTurn);
  const f: V3 = [cb * sp, -cb * cp, -sb];
  const u0: V3 = [sb * sp, -sb * cp, cb];
  const fu = cross(f, u0);
  const u: V3 = [u0[0] * cg + fu[0] * sg, u0[1] * cg + fu[1] * sg, u0[2] * cg + fu[2] * sg];
  return { f, u, r: cross(u, f) };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * DM-94: the three angles read off a frame: β = asin(−f_z); φ_c = atan2(f_x, −f_y),
 * or 0 when f points straight up or down (f_x² + f_y² under 10⁻¹⁸); and
 * γ = atan2((f × u₀) · u, u₀ · u), with u₀ DM-40's up direction before the turn
 * at those φ_c and β. Not rounded; each stays within its range.
 */
export function placementOf(frame: PhotoFrame): Placement {
  const { f, u } = frame;
  const faceTilt = clamp(Math.asin(clamp(-f[2], -1, 1)) * DEG, -90, 90);
  const facingAngle = f[0] * f[0] + f[1] * f[1] < 1e-18 ? 0 : clamp(Math.atan2(f[0], -f[1]) * DEG, -180, 180);
  const u0 = photoFrame({ facingAngle, faceTilt, photoTurn: 0 }).u;
  const photoTurn = clamp(Math.atan2(dot(cross(f, u0), u), dot(u0, u)) * DEG, -180, 180);
  // Adding 0 turns a negative zero into 0, so that the boxes never show −0.
  return { facingAngle: facingAngle + 0, faceTilt: faceTilt + 0, photoTurn: photoTurn + 0 };
}

/** Version 1.6's map orientation (its DM-25), which only a version 2 project file or an older test still names. */
export type Version16MapOrientation = 'centre-down' | 'north-up';

/**
 * DM-98: the three angles that place a version 1.6 dome job's photo where
 * version 1.6 put it, from its photo kind, map orientation, face tilt β₁ and
 * photo turn γ₁. A Disc keeps β₁ and γ₁ at φ_c 0. A North up map turns its
 * longitude γ₁ to the front. A Centre down map with 0 < |γ₁| < 180 tips its
 * centre from straight down by |γ₁| toward the side, and at γ₁ ±180 faces up.
 */
export function placementFromVersion16(kind: PhotoKind, orientation: Version16MapOrientation, faceTilt: number, photoTurn: number): Placement {
  const g = photoTurn;
  if (kind === 'disc') return { facingAngle: 0, faceTilt, photoTurn: g };
  if (orientation === 'north-up') return { facingAngle: -g || 0, faceTilt: 0, photoTurn: 0 };
  if (g === 0) return { facingAngle: 0, faceTilt: 90, photoTurn: 0 };
  if (g > 0 && g < 180) return { facingAngle: -90, faceTilt: 90 - g, photoTurn: -90 };
  if (g < 0 && g > -180) return { facingAngle: 90, faceTilt: 90 + g, photoTurn: 90 };
  return { facingAngle: 0, faceTilt: -90, photoTurn: 180 }; // γ₁ = −180 or 180
}

/** DM-94: each angle rounded to 0.1°, as the job holds it when a drag ends. */
export function roundedPlacement(p: Placement): Placement {
  const tenth = (v: number) => Number((Math.round(v * 10) / 10).toFixed(1)) || 0;
  return { facingAngle: tenth(p.facingAngle), faceTilt: tenth(p.faceTilt), photoTurn: tenth(p.photoTurn) };
}

const unit = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** v turned by the angle whose cosine and sine are c and s about the unit axis k, right-handed (Rodrigues). */
function turnedAbout(v: V3, k: V3, c: number, s: number): V3 {
  const kv = cross(k, v);
  const d = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * d, v[1] * c + kv[1] * s + k[1] * d, v[2] * c + kv[2] * s + k[2] * d];
}

/** The frame turned as a whole, then made orthonormal again so that many small turns do not drift. */
function turnedFrame(frame: PhotoFrame, k: V3, c: number, s: number): PhotoFrame {
  const f = unit(turnedAbout(frame.f, k, c, s));
  const u1 = turnedAbout(frame.u, k, c, s);
  const along = dot(u1, f);
  const u = unit([u1[0] - along * f[0], u1[1] - along * f[1], u1[2] - along * f[2]]);
  return { f, u, r: cross(u, f) };
}

/**
 * DM-93 (a): the photo turned about the sphere's centre by the smallest turn
 * that carries the direction `from` to the direction `to`, so the photo point
 * that was at `from` is now at `to`. Directions need not be unit length.
 */
export function moveFrame(frame: PhotoFrame, from: V3, to: V3): PhotoFrame {
  const a = unit(from), b = unit(to);
  const k = cross(a, b);
  const s = Math.hypot(k[0], k[1], k[2]);
  if (!(s > 1e-15)) return frame; // no move, or none that is smallest
  return turnedFrame(frame, [k[0] / s, k[1] / s, k[2] / s], dot(a, b), s);
}

/** DM-93 (b): the photo turned by `angle` radians about the line through the sphere's centre along `axis`, right-handed. */
export function turnFrame(frame: PhotoFrame, axis: V3, angle: number): PhotoFrame {
  return turnedFrame(frame, unit(axis), Math.cos(angle), Math.sin(angle));
}

export interface DomeModel {
  settings: DomeSettings;
  geometry: DomeGeometry;
  /** Relief samples t(i, j) at j · n_u + i, rows from the relief face's start. */
  thickness: Float64Array;
  inPhoto: Uint8Array;
  /** The disc circle used, in pixels (Disc only). */
  circle: { cx: number; cy: number; r: number } | null;
  /** DM-43's ψ_max (Wrap only). */
  psiMax: number;
  /** As exported: turned upside down (DM-60) and moved to the origin (G-02). */
  mesh: Mesh;
  /** The sphere's centre in the exported mesh's coordinates; the axis is the vertical line through it. */
  centre: V3;
  /** First point of each ring, outer side top down then inner side top down; a pole ring holds one point. */
  outerRings: number[];
  innerRings: number[];
  poles: { outer: number; inner: number } | null;
  size: V3;
  triangles: number;
  points: number;
  warnings: string[];
}

/**
 * C-36, WR-31, WR-32: the smallest pitch, in 0.001 mm steps, at which the dome
 * has at most `level` triangles. A coarser pitch that the geometry refuses
 * before the count falls to the level is the answer.
 */
export function domePitchUnder(s: DomeSettings, level: number): number {
  return smallestPitch(s.pitch, level, (p) => {
    try {
      return domeCounts(domeGeometry({ ...s, pitch: p })).triangles;
    } catch {
      return 0;
    }
  });
}

/**
 * DM-77: the inner face's smallest radius R_i (R with outside relief, R − t_max
 * with inside relief), and how much room the bulb has: in the bore, below its
 * tip (l_u below the top of the lip) to the inner face at the bottom, and all
 * round its widest part.
 */
export function bulbClearance(s: Pick<DomeSettings, 'bulbDiameter' | 'bulbLength' | 'tMax'>, g: Pick<DomeGeometry, 'R' | 'outside' | 'zTop' | 'bore'>): { innerRadius: number; bore: number; tip: number; side: number } {
  const innerRadius = g.outside ? g.R : g.R - s.tMax;
  return {
    innerRadius,
    bore: g.bore - s.bulbDiameter,
    tip: g.zTop - s.bulbLength + innerRadius,
    side: innerRadius - s.bulbDiameter / 2,
  };
}

/** DM-77's warnings, each naming the bulb. */
function bulbWarnings(s: DomeSettings, g: DomeGeometry): string[] {
  const c = bulbClearance(s, g);
  const warnings: string[] = [];
  if (g.bore < s.bulbDiameter + 2 - 1e-9) {
    warnings.push(`DM-77: bulb diameter ${s.bulbDiameter} mm leaves ${mmText(c.bore)} mm to spare in the bore, ${mmText(g.bore)} mm across, under 2 mm: the bulb is a tight fit through the neck`);
  }
  if (c.tip < 20 - 1e-9) {
    const where = c.tip >= 0 ? `within ${mmText(c.tip)} mm of` : `${mmText(-c.tip)} mm past`;
    warnings.push(`DM-77: bulb length ${s.bulbLength} mm brings the bulb's tip ${where} the inner face at the bottom, under 20 mm from it`);
  }
  if (2 * c.innerRadius < s.bulbDiameter + 40 - 1e-9) {
    warnings.push(
      `DM-77: sphere diameter ${s.sphereDiameter} mm gives an inner face ${mmText(2 * c.innerRadius)} mm across, under the bulb diameter plus 40 mm (${mmText(s.bulbDiameter + 40)} mm): the bulb has ${mmText(c.side)} mm all round, under 20 mm`,
    );
  }
  return warnings;
}

/** Checks every setting before any work is done. Throws a Refusal that names the setting. */
export function checkDome(input: DomeSettings): { settings: DomeSettings; geometry: DomeGeometry; warnings: string[] } {
  const s = { ...input };
  inRange('DM-03', 'sphere diameter', s.sphereDiameter, 60, 300);
  if (s.photoKind !== 'disc' && s.photoKind !== 'map') throw new Refusal('DM-04', `photo kind ${String(s.photoKind)} is not Disk or Map`);
  if (s.discLayout !== 'wrap' && s.discLayout !== 'half') throw new Refusal('DM-05', `disk layout ${String(s.discLayout)} is not Wrap or Half`);
  inRange('DM-92', 'facing angle', s.facingAngle, -180, 180);
  inRange('DM-06', 'face tilt', s.faceTilt, -90, 90);
  if (s.back !== 'border' && s.back !== 'repeat') throw new Refusal('DM-07', `back ${String(s.back)} is not Border or Repeat`);
  if (s.discCircle !== 'auto' && s.discCircle !== 'manual') throw new Refusal('DM-08', `disk circle ${String(s.discCircle)} is not Auto or Manual`);
  if (s.discCircle === 'manual') {
    inRange('DM-08', 'circle center x', s.circleX, -1, 2);
    inRange('DM-08', 'circle center y', s.circleY, -1, 2);
    inRange('DM-08', 'circle radius', s.circleRadius, 0.001, 2);
  }
  inRange('DM-09', 'photo turn', s.photoTurn, -180, 180);
  if (s.reliefSide !== 'outside' && s.reliefSide !== 'inside') throw new Refusal('DM-10', 'relief side must be outside or inside');
  // DM-104, DM-105: the point angle is used only with the pointed pole, but like every setting it must lie in its range (UA-03).
  if (typeof s.pointedPole !== 'boolean') throw new Refusal('DM-104', `pointed pole ${String(s.pointedPole)} is not on or off`);
  inRange('DM-105', 'point angle', s.pointAngle, POINT_ANGLE.lo, POINT_ANGLE.hi);
  inRange('DM-11', 'holder size', s.holderSize, 40, 160);
  inRange('DM-14', 'neck wall', s.neckWall, 1.6, 5.0);
  inRange('DM-15', 'vent hole diameter', s.ventHole, 0, 60);
  inRange('DM-16', 'cap band', s.capBand, 0, 30);
  inRange('DM-17', 'pitch', s.pitch, 0.05, 2.5);
  inRange('DM-18', 'neck slots', s.neckSlots, 0, 24);
  if (!Number.isInteger(s.neckSlots)) throw new Refusal('DM-18', `neck slots ${s.neckSlots} is not a whole number`);
  if (s.neckSlots > 0) inRange('DM-19', 'slot width', s.slotWidth, 1.5, 6.0);
  inRange('DM-70', 'screw offset', s.screwOffset, 7, 19);
  inRange('DM-71', 'screw reach', s.screwReach, 1, 20);
  inRange('DM-72', 'holder depth', s.holderDepth, 5, 60);
  inRange('DM-73', 'globe drop', s.globeDrop, 0, 50);
  inRange('DM-74', 'bulb diameter', s.bulbDiameter, 30, 150);
  inRange('DM-75', 'bulb length', s.bulbLength, 30, 250);
  inRange('C-05', 'minimum thickness', s.tMin, 0.2, 5.0);
  inRange('C-06', 'maximum thickness', s.tMax, 0, 20.0);
  if (s.tMax - s.tMin < 0.2 - 1e-9) throw new Refusal('C-30', `maximum thickness must be at least ${+(s.tMin + 0.2).toFixed(3)} mm`);
  inRange('C-04', 'brightness', s.brightness, -1, 1);
  inRange('C-04', 'contrast', s.contrast, -0.95, 0.95);
  inRange('C-04', 'gamma', s.gamma, 0.25, 4);
  checkTone(s);
  if (s.polarity !== 'positive' && s.polarity !== 'negative') throw new Refusal('C-08', 'polarity must be positive or negative');
  if (s.borderStyle !== 'thick' && s.borderStyle !== 'thin') throw new Refusal('C-11', 'border style must be Thick or Thin');
  inRange('C-12', 'border width', s.borderWidth, 0, 50);
  inRange('C-13', 'border thickness', s.borderThickness ?? s.tMax, s.tMin, 20.0);
  inRange('C-18', 'line width', s.lineWidth, 0.2, 1.2);

  // DM-78: the thumb screws must reach the neck, and the neck must be 5 to 60 mm long.
  const mount = mountSizes(s);
  if (s.screwReach < SCREW_REACH_NEEDED) {
    throw new Refusal('DM-78', `screw reach ${s.screwReach} mm is under ${SCREW_REACH_NEEDED} mm: the neck lies 3.75 mm in from the holder's inner wall, and the thumb screws need 1 mm more to grip it`);
  }
  if (mount.neckLength < NECK_LENGTH.lo - 1e-9 || mount.neckLength > NECK_LENGTH.hi + 1e-9) {
    throw new Refusal(
      'DM-78',
      `the neck would be ${mmText(mount.neckLength)} mm long, ${mount.neckLength < NECK_LENGTH.lo ? `under ${NECK_LENGTH.lo}` : `over ${NECK_LENGTH.hi}`} mm: holder depth ${s.holderDepth} mm plus globe drop ${s.globeDrop} mm, less the ${mmText(mount.lipHeight)} mm lip that screw offset ${s.screwOffset} mm gives`,
    );
  }
  // DM-101, DM-102: the slots' ends, down from the top of the lip, from the lip's bottom to 2 mm above the joint, each
  // slot at least L_s tall (DM-27 v1.14): 3 mm, or w_s / 2 + 1 mm for a slot over 4 mm wide. Slots to is checked
  // first, so that a slot too short names it (DA-32, DA-35). With no slots they cut nothing, and are not checked.
  if (s.neckSlots > 0) {
    const ends = slotEnds(s);
    const { from, to } = slotSpan(s);
    const least = shortestSlot(s.slotWidth);
    if (s.slotsTo !== undefined) {
      if (!Number.isFinite(s.slotsTo)) throw new Refusal('DM-102', 'slots to is not a number');
      if (s.slotsTo < from + least - 1e-9) {
        throw new Refusal('DM-102', `slots to ${mmText(s.slotsTo)} mm is under ${mmText(from + least)} mm: ${slotTallText(s.slotWidth)}, so it ends at least ${mmText(least)} mm below slots from (${mmText(from)} mm)`);
      }
      if (s.slotsTo > ends.to + 1e-9) {
        throw new Refusal('DM-102', `slots to ${mmText(s.slotsTo)} mm is over ${mmText(ends.to)} mm, 2 mm above where the neck meets the globe: the neck runs ${mmText(mount.neckLength)} mm below the ${mmText(mount.lipHeight)} mm lip`);
      }
    }
    if (s.slotsFrom !== undefined) {
      if (!Number.isFinite(s.slotsFrom)) throw new Refusal('DM-101', 'slots from is not a number');
      if (s.slotsFrom < ends.from - 1e-9) {
        throw new Refusal('DM-101', `slots from ${mmText(s.slotsFrom)} mm is under ${mmText(ends.from)} mm, the lip's bottom: the slots cannot begin in the lip`);
      }
      if (s.slotsFrom > to - least + 1e-9) {
        throw new Refusal('DM-101', `slots from ${mmText(s.slotsFrom)} mm is over ${mmText(to - least)} mm: ${slotTallText(s.slotWidth)}, so it begins at least ${mmText(least)} mm above slots to (${mmText(to)} mm)`);
      }
    }
  }
  // DM-77: the bulb must pass through the neck.
  if (mount.bore < s.bulbDiameter - 1e-9) {
    throw new Refusal('DM-77', `bulb diameter ${s.bulbDiameter} mm is wider than the bore, ${mmText(mount.bore)} mm across, so the bulb cannot pass through the neck; a larger holder size or a thinner neck wall widens the bore`);
  }

  const geometry = domeGeometry(s);
  const { triangles } = domeCounts(geometry);
  // C-36 and C-37, or WR-31's levels for the page's class of device.
  const overWarning = applyLimits(triangles, s.limits, (level) => domePitchUnder(s, level));
  const warnings = bulbWarnings(s, geometry);
  if (s.tMin < 2 * s.lineWidth) warnings.push('C-31: the thinnest wall is under two lines');
  if (s.tMax > 5.0) warnings.push('C-32: little light will pass');
  if (s.pitch > 0.5) warnings.push('C-33: the picture will look coarse');
  if (overWarning) warnings.push(overWarning);
  return { settings: s, geometry, warnings };
}

/** The checked settings, the geometry and the relief thickness map: everything before the mesh. */
export interface DomeSamples {
  settings: DomeSettings;
  geometry: DomeGeometry;
  warnings: string[];
  thickness: Float64Array;
  inPhoto: Uint8Array;
  circle: DomeModel['circle'];
  psiMax: number;
  /** Angle φ of each column (DM-34). */
  phis: Float64Array;
  /** Angle θ of each relief row (DM-34). */
  thetas: Float64Array;
  /** DM-42 to DM-47: the photo point of relief sample (i, j), or null where it takes the border value; on the pointed pole's cone, DM-108's. */
  photoPoint: (i: number, j: number) => PhotoPoint | null;
  /** DM-40 to DM-47: the photo point, footprint included, that the round sphere's point in the direction n takes. */
  pointOf: (n: V3) => PhotoPoint | null;
  /** I-04 to I-08: the thickness that photo point gives through the tone mapping, before DM-109 makes up the light. */
  thicknessOf: (p: PhotoPoint) => number;
  /**
   * DM-108, DM-109: with the pointed pole, for each relief row at θ_j ≥ θ_p, θ_s of the round sphere's point straight
   * above its smooth point, and Σ_s and Σ_p, the bulb's light there and at the cone's smooth point (DM-86); NaN for the
   * rows above θ_p. Null without the pointed pole.
   */
  cone: PointedRows | null;
}

/** DM-108, DM-109: the pointed pole's rows, each with θ_s, the two sums of DM-86, and how far its light is made up. */
export interface PointedRows {
  thetaS: Float64Array;
  sumS: Float64Array;
  sumP: Float64Array;
  /** DM-109: D = ln(Σ_s / Σ_p), the light the row lacks, in optical density. */
  lack: Float64Array;
  /** DM-109: the row's room, the 5th percentile of OD(t_s) − OD(t_min) over its samples in the photo; NaN with none. */
  room: Float64Array;
  /** DM-109: the least room among the rows whose θ lies within 1 mm / R of the row's own. */
  nearRoom: Float64Array;
  /** DM-109: D′ = min(D, max(0, nearRoom)), how far the row is made up. */
  made: Float64Array;
}

/**
 * DM-86: the sum, over the bulb's lamps, of max(0, cos α) / d², at a point at distance ρ from the axis and height z,
 * whose lit face's normal has the parts n_ρ, out from the axis, and n_z. The lamps lie on the axis (DM-85), so the sum
 * is the same all round it.
 */
export function lampSum(lamps: readonly V3[], rho: number, z: number, nRho: number, nZ: number): number {
  let sum = 0;
  for (const lamp of lamps) {
    const dRho = -rho, dZ = lamp[2] - z; // from the point to the lamp
    const d2 = dRho * dRho + dZ * dZ;
    if (d2 === 0) continue;
    const c = (nRho * dRho + nZ * dZ) / Math.sqrt(d2);
    if (c > 0) sum += c / d2;
  }
  return sum;
}

/**
 * DM-106: the point of the pointed pole's cone, its smooth face, along n(θ, φ) for θ from θ_p to π, as its distance
 * from the axis and its height: R / cos(θ − θ_p) from the centre. Its outward normal is m(φ) = n(θ_p, φ).
 */
export function conePoint(R: number, thetaP: number, theta: number): { rho: number; z: number } {
  const c = Math.cos(theta - thetaP);
  return { rho: (R * Math.sin(theta)) / c, z: (R * Math.cos(theta)) / c };
}

/** DM-108: θ_s, the polar angle of the round sphere's point straight above a smooth point ρ from the axis, on its lower half. */
export const roundAbove = (R: number, rho: number): number => Math.PI - Math.asin(Math.min(1, rho / R));

/**
 * DM-108, DM-109: θ_s, the two sums and the light lacking, D, for the relief rows at θ ≥ θ_p, with the bulb of DM-85.
 * The room and D′ follow from the photo, in makeUpLight.
 */
function pointedRows(g: DomeGeometry, s: DomeSettings, thetas: Float64Array): PointedRows {
  const thetaP = g.thetaP!;
  const lamps = bulbLamps(g.zTop, s.bulbLength);
  const rows = thetas.length;
  const nan = () => new Float64Array(rows).fill(NaN);
  const [thetaS, sumS, sumP, lack, room, nearRoom, made] = [nan(), nan(), nan(), nan(), nan(), nan(), nan()];
  for (let j = 0; j < rows; j++) {
    if (thetas[j] < thetaP) continue;
    const p = conePoint(g.R, thetaP, thetas[j]);
    const ts = roundAbove(g.R, p.rho);
    thetaS[j] = ts;
    // Σ_s at R · n(θ_s, φ) with the normal −n(θ_s, φ); Σ_p at the cone's smooth point with the normal −m(φ).
    sumS[j] = lampSum(lamps, g.R * Math.sin(ts), g.R * Math.cos(ts), -Math.sin(ts), -Math.cos(ts));
    sumP[j] = lampSum(lamps, p.rho, p.z, -Math.sin(thetaP), -Math.cos(thetaP));
    lack[j] = Math.log(sumS[j] / sumP[j]);
  }
  return { thetaS, sumS, sumP, lack, room, nearRoom, made };
}

/**
 * DM-109 v1.17: the light made up on the pointed pole's rows, in place in `thickness`, which holds each sample's t_s.
 * It works in optical density, OD(t) = −ln T(t), with the job's filament profile. A row lacks D = ln(Σ_s / Σ_p). Its
 * room is the 5th percentile of OD(t_s) − OD(t_min) over its samples in the photo: sorted, the value at index
 * ⌊0.05 · (n − 1)⌋. Each row then takes the least room among the rows whose θ lies within 1 mm / R of its own, and is
 * made up by D′ = min(D, max(0, room)). Each sample's d = OD(t_s) − D′, kept within OD(t_min) to OD(t_max), gives
 * t = T⁻¹(e^(−d)), rounded to 0.001 mm as I-08 rounds. Where Σ_p is 0, t = t_min. A sample that takes the border
 * value has no t_s, and keeps that value.
 */
function makeUpLight(cone: PointedRows, thickness: Float64Array, inPhoto: Uint8Array, thetas: Float64Array, nU: number, R: number, s: DomeSettings): void {
  const profile = toneOf(s).profile!;
  const od = (t: number) => -Math.log(profile.T(t));
  const odMin = od(s.tMin), odMax = od(s.tMax);
  const rows: number[] = [];
  for (let j = 0; j < thetas.length; j++) if (!Number.isNaN(cone.thetaS[j])) rows.push(j);
  for (const j of rows) {
    const values: number[] = [];
    for (let i = 0; i < nU; i++) if (inPhoto[j * nU + i]) values.push(od(thickness[j * nU + i]) - odMin);
    if (values.length === 0) continue;
    values.sort((a, b) => a - b);
    cone.room[j] = values[Math.floor(0.05 * (values.length - 1))];
  }
  // The least room within 1 mm / R in θ, so that neighbouring rows differ little.
  const reach = 1 / R + 1e-12;
  for (const j of rows) {
    let least = Infinity;
    for (const q of rows) if (Math.abs(thetas[q] - thetas[j]) <= reach && cone.room[q] < least) least = cone.room[q];
    if (least === Infinity) continue;
    cone.nearRoom[j] = least;
    cone.made[j] = Math.min(cone.lack[j], Math.max(0, least));
  }
  for (const j of rows) {
    for (let i = 0; i < nU; i++) {
      const k = j * nU + i;
      if (!inPhoto[k]) continue;
      if (!(cone.sumP[j] > 0)) {
        thickness[k] = s.tMin;
        continue;
      }
      const d = Math.min(odMax, Math.max(odMin, od(thickness[k]) - cone.made[j]));
      const t = profile.inverse(Math.exp(-d));
      thickness[k] = Math.min(s.tMax, Math.max(s.tMin, Math.floor(1000 * t + 0.5) / 1000));
    }
  }
}

/**
 * DM-42 to DM-47: where on the photo a relief sample takes its value, in
 * pixels, and the footprint that I-04 averages over. A map's point also has
 * its latitude and longitude (DM-44), in degrees.
 */
export interface PhotoPoint {
  cu: number;
  cv: number;
  fu: number;
  fv: number;
  lat?: number;
  lon?: number;
}

export function buildDome(photo: Rgba8, settings: Partial<DomeSettings> = {}): DomeModel {
  const { settings: s, geometry: g, warnings, thickness, inPhoto, circle, psiMax, phis } = domeSamples(photo, settings);
  const built = domeMesh(s, g, thickness, phis);
  // DM-60: a half turn about X, (x, y, z) → (x, −y, −z), then the move to the origin (G-02).
  const p = built.mesh.positions;
  for (let k = 0; k < p.length; k += 3) {
    p[k + 1] = -p[k + 1];
    p[k + 2] = -p[k + 2];
  }
  const moved = moveToOrigin(built.mesh);
  return {
    settings: s,
    geometry: g,
    thickness,
    inPhoto,
    circle,
    psiMax,
    mesh: built.mesh,
    centre: [-moved.min[0], -moved.min[1], -moved.min[2]],
    outerRings: built.outerRings,
    innerRings: built.innerRings,
    poles: built.poles,
    size: moved.size,
    triangles: built.mesh.indices.length / 3,
    points: p.length / 3,
    warnings,
  };
}

/** DM-31 to DM-35 and DM-40 to DM-45: the dome's geometry and relief thickness map, before any mesh. */
export function domeSamples(photo: Rgba8, settings: Partial<DomeSettings> = {}): DomeSamples {
  if (photo.width < 1 || photo.height < 1) throw new Refusal('DM-02', 'the photo has no pixels');
  const { settings: s, geometry: g, warnings } = checkDome({ ...DOME_DEFAULTS, ...settings });
  const { nU, nV, R, te } = g;
  const mapTone = toneMapper(toneOf(s));
  const img: LuminanceImage = { width: photo.width, height: photo.height, y: luminance(photo) };
  const phis = new Float64Array(nU);
  for (let i = 0; i < nU; i++) phis[i] = -Math.PI + (2 * Math.PI * i) / nU; // DM-34: the seam at the back, whatever φ_c is
  const thetas = new Float64Array(nV + 1);
  for (let j = 0; j <= nV; j++) thetas[j] = g.reliefStart + ((g.thetaBot - g.reliefStart) * j) / nV;
  const thetaOf = (j: number) => thetas[j];
  const dTheta = (g.thetaBot - g.reliefStart) / nV;
  const inArea = (theta: number) => theta >= g.thetaTop - 1e-9 && theta <= g.thetaEnd + 1e-9;

  // DM-40 to DM-47: the photo point and footprint of each relief sample in the photo area.
  const { f, u, r } = photoFrame(s);
  const clampU = (c: number) => Math.min(photo.width, Math.max(0, c));
  const clampV = (c: number) => Math.min(photo.height, Math.max(0, c));
  let circle: DomeModel['circle'] = null;
  let psiMax = 0;
  let pointAt: (n: V3) => PhotoPoint | null;
  const isMap = s.photoKind === 'map';
  if (isMap) {
    if (photo.width !== 2 * photo.height) warnings.push('DM-47: the map is not twice as wide as tall; it is stretched to fit');
    const fv = (photo.height * dTheta) / Math.PI;
    pointAt = (n) => {
      // DM-44: the map's north along u, its east along r, and latitude 0°, longitude 0° facing f.
      const lat = Math.asin(clamp(dot(n, u), -1, 1)) * DEG;
      const lon = Math.atan2(dot(n, r), dot(n, f)) * DEG; // −180° to 180°; the map wraps round (DM-47)
      const cu = (photo.width * (lon + 180)) / 360; // DM-47
      const cv = clampV((photo.height * (90 - lat)) / 180);
      // DM-45: the footprint across widens with latitude, capped at a quarter of the map's width.
      const cosLat = Math.cos(lat / DEG);
      const fu = cosLat > 0 ? Math.min(photo.width / 4, Math.max(1, (photo.width * dTheta) / (2 * Math.PI * cosLat))) : photo.width / 4;
      return { cu, cv, fu, fv, lat, lon };
    };
  } else {
    circle = s.discCircle === 'auto' ? autoCircle(photo) : { cx: s.circleX * photo.width, cy: s.circleY * photo.width, r: s.circleRadius * photo.width };
    const { cx, cy, r: rd } = circle;
    if (s.discLayout === 'wrap') {
      for (let j = 0; j <= nV; j++) {
        const theta = thetaOf(j);
        if (!inArea(theta)) continue;
        for (let i = 0; i < nU; i++) psiMax = Math.max(psiMax, Math.acos(Math.max(-1, Math.min(1, dot(direction(theta, phis[i]), f)))));
      }
      psiMax = Math.max(psiMax, 1e-9);
    }
    const scale = s.discLayout === 'wrap' ? Math.PI / 2 / psiMax : 1;
    const foot = Math.max(1, rd * dTheta * scale); // DM-45
    const point = (m: V3, right: V3): PhotoPoint => ({ cu: clampU(cx + rd * dot(m, right)), cv: clampV(cy - rd * dot(m, u)), fu: foot, fv: foot });
    const back: V3 = [-r[0], -r[1], -r[2]];
    pointAt = (n) => {
      if (s.discLayout === 'half') {
        if (dot(n, f) >= 0) return point(n, r); // DM-42
        return s.back === 'repeat' ? point(n, back) : null;
      }
      // DM-43: turn n toward f until its angle from f is ψ · 90° / ψ_max.
      const c = Math.max(-1, Math.min(1, dot(n, f)));
      const psi = Math.acos(c);
      let e: V3 = [n[0] - c * f[0], n[1] - c * f[1], n[2] - c * f[2]];
      const len = Math.hypot(e[0], e[1], e[2]);
      e = len > 1e-12 ? [e[0] / len, e[1] / len, e[2] / len] : u;
      const psi2 = (psi * Math.PI) / 2 / psiMax;
      const m: V3 = [Math.cos(psi2) * f[0] + Math.sin(psi2) * e[0], Math.cos(psi2) * f[1] + Math.sin(psi2) * e[1], Math.cos(psi2) * f[2] + Math.sin(psi2) * e[2]];
      return point(m, r);
    };
  }

  // DM-108: on the pointed pole's cone, a sample takes the photo point of the round sphere's point straight above its
  // smooth point, from the direction n(θ_s, φ_i); everywhere else, its own direction's.
  const cone = g.thetaP === null ? null : pointedRows(g, s, thetas);
  const photoPoint = (i: number, j: number): PhotoPoint | null => {
    if (!inArea(thetas[j])) return null;
    const above = cone === null ? NaN : cone.thetaS[j];
    return pointAt(direction(Number.isNaN(above) ? thetas[j] : above, phis[i]));
  };
  // I-04 to I-08: the footprint's average, through the tone curve (DM-45).
  const thicknessOf = (p: PhotoPoint) => mapTone(isMap ? resampleWrapped(img, p.cu, p.cv, p.fu, p.fv) : resample(img, p.cu, p.cv, p.fu, p.fv));
  const thickness = new Float64Array((nV + 1) * nU);
  const inPhoto = new Uint8Array((nV + 1) * nU);
  for (let j = 0; j <= nV; j++) {
    for (let i = 0; i < nU; i++) {
      const k = j * nU + i;
      const p = photoPoint(i, j);
      if (p === null) thickness[k] = te;
      else {
        thickness[k] = thicknessOf(p);
        inPhoto[k] = 1;
      }
    }
  }
  if (!g.hole) {
    // The pole is one point (DM-37): every column there takes column 0's value.
    for (let i = 1; i < nU; i++) {
      thickness[nV * nU + i] = thickness[nV * nU];
      inPhoto[nV * nU + i] = inPhoto[nV * nU];
    }
  }
  // DM-109: on the pointed pole's cone, the light made up row by row.
  if (cone !== null) makeUpLight(cone, thickness, inPhoto, thetas, nU, g.R, s);
  return { settings: s, geometry: g, warnings, thickness, inPhoto, circle, psiMax, phis, thetas, photoPoint, pointOf: pointAt, thicknessOf, cone };
}

/**
 * DM-36, DM-37: the rings and their triangles, built hanging (Z up, centre at
 * the origin). Points: outer side top down, then inner side top down (DM-53).
 */
function domeMesh(s: DomeSettings, g: DomeGeometry, thickness: Float64Array, phis: Float64Array): { mesh: Mesh; outerRings: number[]; innerRings: number[]; poles: DomeModel['poles'] } {
  const { nU, nV, kS, R } = g;
  const { triangles, points } = domeCounts(g);
  const positions = new Float64Array(3 * points);
  const sinP = phis.map(Math.sin);
  const cosP = phis.map(Math.cos);
  let w = 0;
  const ring = (rho: (i: number) => number, z: (i: number) => number): number => {
    const start = w / 3;
    for (let i = 0; i < nU; i++) {
      const rr = rho(i);
      positions[w++] = rr * sinP[i];
      positions[w++] = -rr * cosP[i];
      positions[w++] = z(i);
    }
    return start;
  };
  const pole = (z: number): number => {
    const start = w / 3;
    positions[w++] = 0;
    positions[w++] = 0;
    positions[w++] = z;
    return start;
  };
  const sign = g.outside ? 1 : -1;
  /** A face's rings: rows at θ from `start` to θ_bot, radius from `radius(i, j)`; with no hole the last is a pole. */
  const face = (rows: number, start: number, radius: (i: number, j: number) => number): number[] => {
    const starts: number[] = [];
    for (let j = 0; j <= rows; j++) {
      const theta = start + ((g.thetaBot - start) * j) / rows;
      if (j === rows && !g.hole) starts.push(pole(radius(0, j) * Math.cos(Math.PI)));
      else starts.push(ring((i) => radius(i, j) * Math.sin(theta), (i) => radius(i, j) * Math.cos(theta)));
    }
    return starts;
  };
  const relief = (i: number, j: number) => R + sign * thickness[j * nU + i];
  const smooth = () => R;
  /**
   * DM-107, DM-110: the pointed pole's faces; with it the relief is outside (DM-39). The relief face keeps its rows:
   * above θ_p where the round dome has them, below it t along m(φ) from the cone's smooth point, and its pole on the axis
   * (R + t_pole) / sin κ below the centre. The smooth face's rows run from its start to θ_p, the last at θ_p, and its pole
   * is the tip, R / sin κ below the centre.
   */
  const thetaP = g.thetaP;
  const sinK = thetaP === null ? 1 : -Math.cos(thetaP); // sin κ, κ = θ_p − 90°
  const pointedRelief = (): number[] => {
    const starts: number[] = [];
    const mRho = Math.sin(thetaP!), mZ = Math.cos(thetaP!); // m(φ), out from the axis and up
    for (let j = 0; j <= nV; j++) {
      const theta = g.reliefStart + ((g.thetaBot - g.reliefStart) * j) / nV;
      if (j === nV) starts.push(pole(-(R + thickness[nV * nU]) / sinK));
      else if (theta < thetaP!) starts.push(ring((i) => relief(i, j) * Math.sin(theta), (i) => relief(i, j) * Math.cos(theta)));
      else {
        const c = conePoint(R, thetaP!, theta);
        starts.push(ring((i) => c.rho + thickness[j * nU + i] * mRho, (i) => c.z + thickness[j * nU + i] * mZ));
      }
    }
    return starts;
  };
  const pointedSmooth = (): number[] => {
    const starts: number[] = [];
    for (let j = 0; j <= kS; j++) {
      const theta = g.smoothStart + ((thetaP! - g.smoothStart) * j) / kS;
      starts.push(ring(() => R * Math.sin(theta), () => R * Math.cos(theta)));
    }
    starts.push(pole(-R / sinK));
    return starts;
  };

  const slotted = g.slots.length > 0;
  // DM-38 v1.14: in both rings at z_a, the points on a slot's column lines are raised into a V; the triangles stay.
  const rise = slotRise(g);
  // Outer side, top down (DM-36); the rings at z_b and z_a only with slots.
  const o0 = ring(() => g.lip / 2, () => g.zTop);
  const o1 = ring(() => g.lip / 2, () => g.zTop - g.lipHeight);
  const o2 = ring(() => g.neck / 2, () => g.zTop - g.lipHeight);
  // The slots' top ring, at z_b; slots that begin at the lip's bottom take o2 as their top (DM-101).
  const o3 = slotted ? (g.slotsAtLip ? o2 : ring(() => g.neck / 2, () => g.zB)) : -1;
  const o4 = slotted ? ring(() => g.neck / 2, (i) => g.zA + rise[i]) : -1;
  const outerFace = thetaP !== null ? pointedRelief() : g.outside ? face(nV, g.reliefStart, relief) : face(kS, g.smoothStart, smooth);
  // Inner side, top down.
  const i0 = ring(() => g.bore / 2, () => g.zTop);
  const i1 = slotted ? ring(() => g.bore / 2, () => g.zB) : -1;
  const i2 = slotted ? ring(() => g.bore / 2, (i) => g.zA + rise[i]) : -1;
  const innerFace = thetaP !== null ? pointedSmooth() : g.outside ? face(kS, g.smoothStart, smooth) : face(nV, g.reliefStart, relief);
  if (w !== positions.length) throw new Error('dome point count mismatch');
  // DM-38: the column intervals (i, i + 1) inside a slot get no wall between z_a and z_b.
  const inSlot = new Uint8Array(nU);
  for (const { first, last } of g.slots) for (let i = first; i < last; i++) inSlot[i] = 1;

  const indices = new Uint32Array(3 * triangles);
  let k = 0;
  const tri = (a: number, b: number, c: number) => {
    indices[k++] = a;
    indices[k++] = b;
    indices[k++] = c;
  };
  const next = (i: number) => (i + 1 === nU ? 0 : i + 1);
  const lastOuter = outerFace[outerFace.length - 1];
  const lastInner = innerFace[innerFace.length - 1];
  const isPole = (start: number) => !g.hole && (start === lastOuter || start === lastInner);
  /**
   * Joins ring A to the ring B after it. `forward` faces the way the outer side
   * faces; otherwise every triangle is reversed. `reliefRow` gives M-03's
   * parity; other pairs split along the diagonal A_i to B_(i+1).
   */
  const join = (a: number, b: number, forward: boolean, reliefRow: number | null, skip: Uint8Array | null = null) => {
    for (let i = 0; i < nU; i++) {
      if (skip && skip[i]) continue;
      const ai = a + i, an = a + next(i);
      if (isPole(b)) {
        if (forward) tri(ai, b, an);
        else tri(ai, an, b);
        continue;
      }
      const bi = b + i, bn = b + next(i);
      let t1: [number, number, number], t2: [number, number, number];
      if (reliefRow !== null && (i + reliefRow) % 2 === 1) {
        t1 = [ai, bi, an]; // M-03, odd: (a, d, b) and (b, d, c)
        t2 = [an, bi, bn];
      } else {
        t1 = [ai, bi, bn]; // M-03 even, and the diagonal split: (a, d, c) and (a, c, b)
        t2 = [ai, bn, an];
      }
      if (forward) {
        tri(t1[0], t1[1], t1[2]);
        tri(t2[0], t2[1], t2[2]);
      } else {
        tri(t1[0], t1[2], t1[1]);
        tri(t2[0], t2[2], t2[1]);
      }
    }
  };
  // Outer side top down.
  join(o0, o1, true, null);
  join(o1, o2, true, null);
  if (slotted) {
    if (o3 !== o2) join(o2, o3, true, null);
    join(o3, o4, true, null, inSlot); // DM-38: the slotted band
    join(o4, outerFace[0], true, null);
  } else {
    join(o2, outerFace[0], true, null);
  }
  for (let j = 0; j + 1 < outerFace.length; j++) join(outerFace[j], outerFace[j + 1], true, g.outside ? j : null);
  // Inner side top down: its triangles face the axis.
  if (slotted) {
    join(i0, i1, false, null);
    join(i1, i2, false, null, inSlot);
    join(i2, innerFace[0], false, null);
  } else {
    join(i0, innerFace[0], false, null);
  }
  for (let j = 0; j + 1 < innerFace.length; j++) join(innerFace[j], innerFace[j + 1], false, g.outside ? null : j);
  // DM-38: each slot's top (at z_b, facing down into it), bottom (the V at z_a, facing up) and two sides from the V's
  // raised ends to z_b, ordered so every edge pairs with its neighbour's in the opposite direction.
  for (const { first: f, last: l } of g.slots) {
    for (let i = f; i < l; i++) {
      const n1 = next(i);
      tri(o3 + n1, o3 + i, i1 + i);
      tri(o3 + n1, i1 + i, i1 + n1);
      tri(o4 + i, o4 + n1, i2 + n1);
      tri(o4 + i, i2 + n1, i2 + i);
    }
    tri(o3 + f, o4 + f, i2 + f);
    tri(o3 + f, i2 + f, i1 + f);
    tri(o4 + l, o3 + l, i1 + l);
    tri(o4 + l, i1 + l, i2 + l);
  }
  // The flat top of the lip, facing up, and the vent band, facing into the hole.
  join(o0, i0, false, null);
  if (g.hole) join(lastOuter, lastInner, true, null);
  if (k !== indices.length) throw new Error('dome triangle count mismatch');

  return {
    mesh: { positions, indices },
    outerRings: slotted ? [o0, o1, o2, o3, o4, ...outerFace] : [o0, o1, o2, ...outerFace],
    innerRings: slotted ? [i0, i1, i2, ...innerFace] : [i0, ...innerFace],
    poles: g.hole ? null : { outer: lastOuter, inner: lastInner },
  };
}
