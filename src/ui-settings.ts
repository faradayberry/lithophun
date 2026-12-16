// The page's numeric settings, UI-20 to UI-23
// and UI-13. Each has the range its own specification gives (the same range
// the core checks), the ends that follow other settings, and the rules whose
// refusals and warnings concern it, so a refusal or warning can be shown
// beside the setting that caused it.

import { derive, NIGHTLIGHT_DEFAULTS } from './nightlight.js';
import { LAMP_TEMPERATURE } from './preview-light.js';
import { formatValue } from './slider.js';
import { colourLockedHeight, COLOUR_PANEL_DEFAULTS } from './colour-panel.js';
import { POINT_ANGLE, shortestSlot } from './dome.js';

export type SettingGroup = 'cylinder' | 'nightlight' | 'dome' | 'colour' | 'tone' | 'lighting';

export interface NumericSetting {
  /** The number box's element id; its slider is `${id}-slider`. */
  id: string;
  group: SettingGroup;
  /** The key the page gives it in the job's settings (or in the preview's Lighting). */
  key: string;
  unit: string;
  /** The range its specification gives. `follow` narrows it (UI-23). */
  lo: number;
  hi: number;
  /** A count: whole numbers only. */
  integer?: boolean;
  /** Rules whose refusals and warnings concern this setting. The first refuses a value outside the range. */
  rules: string[];
  /** Rules that concern this setting whatever their message names (C-30 concerns both ends of the range). */
  always?: string[];
  /** The setting's name as the core's messages write it. */
  name: string;
  /** UI-23: ends that follow other settings. `value(id)` reads another setting. */
  follow?: (value: (id: string) => number) => { lo?: number; hi?: number };
  /** A slider step its specification fixes (LK-01's 100 K); otherwise UI-21's. */
  step?: number;
  /** Values marked along the slider (LK-01). */
  marks?: readonly number[];
  /** Words for the slider's two ends, written with their values (LK-01's Warm and Cool). */
  endLabels?: readonly [string, string];
}

type Entry = Omit<NumericSetting, 'group'>;

const mm = (id: string, key: string, lo: number, hi: number, rules: string[], name: string, more: Partial<Entry> = {}): Entry => ({ id, key, unit: 'mm', lo, hi, rules, name, ...more });
const deg = (id: string, key: string, lo: number, hi: number, rules: string[], name: string, more: Partial<Entry> = {}): Entry => ({ id, key, unit: '°', lo, hi, rules, name, ...more });
/** DM-94: the three angles that place the dome's photo step by 0.1°. */
const PLACEMENT_STEP = 0.1;
const plain = (id: string, key: string, lo: number, hi: number, rules: string[], name: string, more: Partial<Entry> = {}): Entry => ({ id, key, unit: '', lo, hi, rules, name, ...more });

/** C-07 (DM-17 for the dome): 0.05 to 2.5 mm. The triangle limits (C-36, C-37, WR-31, WR-32) offer a pitch. */
const pitch = (id: string, rule: string, more: string[] = []): Entry => mm(id, 'pitch', 0.05, 2.5, [rule, 'C-33', 'C-36', 'C-37', 'WR-31', 'WR-32', ...more], 'pitch');

/** C-13: border thickness from t_min to 20 mm; its slider starts at t_min (UI-23). */
const borderThickness = (id: string): Entry => mm(id, 'borderThickness', 0.2, 20, ['C-13'], 'border thickness', { follow: (v) => ({ lo: v('t-min') }) });

/** NL-11: the standoff starts at the clip's outer radius plus max(2, shoulder clearance). */
function standoffStart(v: (id: string) => number): number {
  const shoulder = v('nl-shoulder');
  const d = derive({ ...NIGHTLIGHT_DEFAULTS, baseDiameter: v('nl-base'), clipWall: v('nl-wall'), shoulder });
  return d.outerRadius + Math.max(2, shoulder);
}

const group = (g: SettingGroup, entries: Entry[]): NumericSetting[] => entries.map((e) => ({ ...e, group: g }));

export const NUMERIC_SETTINGS: readonly NumericSetting[] = [
  // Cylinder.
  ...group('cylinder', [
    mm('diameter', 'diameter', 20, 400, ['CY-01', 'CY-42', 'CY-19'], 'diameter'),
    mm('height', 'height', 10, 400, ['CY-02', 'CY-49', 'C-34'], 'height'),
    mm('border-width', 'borderWidth', 0, 50, ['C-12', 'C-34'], 'border width'),
    borderThickness('border-thickness'),
    mm('divider', 'divider', 0, 50, ['CY-05', 'CY-19'], 'divider width'),
    pitch('cy-pitch', 'C-07'),
    mm('hub-hole', 'hubHole', 5, 150, ['CY-33', 'CY-49'], 'hub hole diameter'),
    mm('hub-width', 'hubWidth', 2, 20, ['CY-34', 'CY-49'], 'hub width'),
    mm('fitter-thickness', 'fitterThickness', 1, 10, ['CY-35', 'CY-49'], 'fitter thickness'),
    mm('spoke-width', 'spokeWidth', 3, 20, ['CY-36', 'CY-49'], 'spoke width'),
  ]),
  // Nightlight shade.
  ...group('nightlight', [
    mm('nl-base', 'baseDiameter', 8, 40, ['NL-06'], 'base diameter'),
    mm('nl-clip-height', 'clipHeight', 0.8, 20, ['NL-09'], 'clip height'),
    mm('nl-width', 'width', 30, 150, ['NL-03'], 'width'),
    mm('nl-height', 'height', 30, 150, ['NL-04', 'NL-28'], 'height'),
    mm('nl-corner', 'cornerRadius', 0, 12, ['NL-14'], 'corner radius'),
    deg('nl-opening', 'openingAngle', 60, 160, ['NL-08'], 'opening angle'),
    mm('nl-wall', 'clipWall', 1.2, 4, ['NL-10'], 'clip wall'),
    // The smallest start any base diameter and clip wall give: (8 − 0.2) / 2 + 1.2 + 2.
    mm('nl-standoff', 'standoff', 7.1, 80, ['NL-11', 'NL-28'], 'standoff', { follow: (v) => ({ lo: standoffStart(v) }) }),
    mm('nl-web', 'webHeight', 0.8, 20, ['NL-12'], 'web height'),
    mm('nl-shoulder', 'shoulder', 0, 20, ['NL-13'], 'shoulder clearance'),
    pitch('nl-pitch', 'C-07'),
  ]),
  // Dome light: after the Preset choice (DM-80), the mount and bulb first (DM-11, DM-70 to DM-75);
  // then the photo's three angles, for both photo kinds, after the disc's own settings (DM-50).
  ...group('dome', [
    mm('dm-holder', 'holderSize', 40, 160, ['DM-11', 'DM-39'], 'holder size'),
    mm('dm-screw-offset', 'screwOffset', 7, 19, ['DM-70', 'DM-78', 'DM-27'], 'screw offset'),
    mm('dm-screw-reach', 'screwReach', 1, 20, ['DM-71', 'DM-78'], 'screw reach'),
    mm('dm-holder-depth', 'holderDepth', 5, 60, ['DM-72', 'DM-78', 'DM-27'], 'holder depth'),
    mm('dm-bulb-diameter', 'bulbDiameter', 30, 150, ['DM-74', 'DM-77'], 'bulb diameter'),
    mm('dm-bulb-length', 'bulbLength', 30, 250, ['DM-75', 'DM-77'], 'bulb length'),
    mm('dm-globe-drop', 'globeDrop', 0, 50, ['DM-73', 'DM-78', 'DM-27'], 'globe drop'),
    mm('dm-sphere', 'sphereDiameter', 60, 300, ['DM-03', 'DM-77'], 'sphere diameter'),
    plain('dm-cx', 'circleX', -1, 2, ['DM-08'], 'circle center x'),
    plain('dm-cy', 'circleY', -1, 2, ['DM-08'], 'circle center y'),
    plain('dm-cr', 'circleRadius', 0.001, 2, ['DM-08'], 'circle radius'),
    deg('dm-facing', 'facingAngle', -180, 180, ['DM-92'], 'facing angle', { step: PLACEMENT_STEP }),
    deg('dm-tilt', 'faceTilt', -90, 90, ['DM-06'], 'face tilt', { step: PLACEMENT_STEP }),
    deg('dm-turn', 'photoTurn', -180, 180, ['DM-09'], 'photo turn', { step: PLACEMENT_STEP }),
    mm('dm-neck-wall', 'neckWall', 1.6, 5, ['DM-14', 'DM-39'], 'neck wall'),
    plain('dm-slots', 'neckSlots', 0, 24, ['DM-18', 'DM-27'], 'neck slots', { integer: true }),
    mm('dm-slot-width', 'slotWidth', 1.5, 6, ['DM-19', 'DM-27'], 'slot width'),
    // DM-101, DM-102: the slots' ends, down from the top of the lip: from the lip's bottom, h_l = s_o − 4, to 2 mm above
    // the joint, h_l + h_n − 2 = h_d + g_d − 2, each slot at least L_s tall, 3 mm or w_s / 2 + 1 mm if more (DM-27
    // v1.14). Their own ranges are the widest any mount gives (DM-70, DM-78): h_l from 3 to 15 mm and h_n up to 60 mm,
    // with the narrowest slot's L_s of 3 mm.
    mm('dm-slots-from', 'slotsFrom', 3, 70, ['DM-101', 'DM-27'], 'slots from', { follow: (v) => ({ lo: v('dm-screw-offset') - 4, hi: v('dm-slots-to') - shortestSlot(v('dm-slot-width')) }) }),
    mm('dm-slots-to', 'slotsTo', 6, 73, ['DM-102', 'DM-27'], 'slots to', { follow: (v) => ({ lo: v('dm-slots-from') + shortestSlot(v('dm-slot-width')), hi: v('dm-holder-depth') + v('dm-globe-drop') - 2 }) }),
    mm('dm-vent', 'ventHole', 0, 60, ['DM-15', 'DM-39'], 'vent hole diameter'),
    mm('dm-cap', 'capBand', 0, 30, ['DM-16', 'DM-39'], 'cap band'),
    pitch('dm-pitch', 'DM-17', ['DM-39', 'DM-27']),
    mm('dm-border-width', 'borderWidth', 0, 50, ['C-12', 'DM-39'], 'border width'),
    borderThickness('dm-border-thickness'),
    // DM-105: the point angle, under the Pointed pole switch while it is on (DM-50).
    deg('dm-point-angle', 'pointAngle', POINT_ANGLE.lo, POINT_ANGLE.hi, ['DM-105', 'DM-39'], 'point angle'),
  ]),
  // Colour panel, with its Colour filaments section (CO-74).
  ...group('colour', [
    mm('cp-width', 'width', 10, 1000, ['PA-01', 'C-34'], 'width'),
    mm('cp-height', 'height', 10, 1000, ['PA-02', 'C-34'], 'height'),
    mm('cp-border-width', 'borderWidth', 0, 50, ['C-12', 'C-34'], 'border width'),
    borderThickness('cp-border-thickness'),
    pitch('cp-pitch', 'C-07'),
    mm('cp-layer-height', 'layerHeight', 0.04, 0.4, ['CO-09', 'CO-16', 'C-35'], 'layer height'),
    plain('cf-saturation', 'saturation', 0, 2, ['CO-11'], 'saturation'),
    mm('cf-tc', 'tc', 0.16, 2, ['CO-08', 'CO-13'], 'color layer maximum'),
  ]),
  // Tone, shared by every shape (FC-01; slice 1 C-04 to C-06).
  ...group('tone', [
    mm('t-min', 'tMin', 0.2, 5, ['C-05', 'C-30', 'C-31'], 'minimum thickness', { always: ['C-30'], follow: (v) => ({ hi: v('t-max') - 0.2 }) }),
    mm('t-max', 'tMax', 0.4, 20, ['C-06', 'C-30', 'C-32'], 'maximum thickness', { always: ['C-30'], follow: (v) => ({ lo: v('t-min') + 0.2 }) }),
    plain('brightness', 'brightness', -1, 1, ['C-04'], 'brightness'),
    plain('contrast', 'contrast', -0.95, 0.95, ['C-04'], 'contrast'),
    plain('gamma', 'gamma', 0.25, 4, ['C-04'], 'gamma'),
  ]),
  // Lighting: only the preview (PV-10). The lamp's range comes from the shape (PV-21), read as 'lamp-lo' and 'lamp-hi';
  // its own range is the widest any shape gives: the dome's −R/2 at the largest sphere to the cylinder's tallest H.
  ...group('lighting', [
    mm('pv-z', 'lampZ', -75, 400, ['PV-21'], 'lamp position', { follow: (v) => ({ lo: v('lamp-lo'), hi: v('lamp-hi') }) }),
    deg('pv-shade', 'socketShade', 0, 60, ['PV-22'], 'socket shade'),
    plain('pv-level', 'level', 1, 9, ['PV-02'], 'lamp level', { integer: true }),
    // LK-01: in place of PV-03's colour picker.
    plain('pv-lamp-temp', 'lampTemperature', LAMP_TEMPERATURE.lo, LAMP_TEMPERATURE.hi, ['LK-01'], 'lamp color temperature', {
      unit: 'K',
      step: LAMP_TEMPERATURE.step,
      marks: LAMP_TEMPERATURE.marks,
      endLabels: ['Warm', 'Cool'],
    }),
  ]),
];

export function numericSetting(id: string): NumericSetting {
  const s = NUMERIC_SETTINGS.find((x) => x.id === id);
  if (!s) throw new Error(`no numeric setting ${id}`);
  return s;
}

/** UI-23: the slider's ends now. Ends that follow a setting that is not a number, or that would leave no range, give way to the setting's own range. */
export function rangeOf(s: NumericSetting, value: (id: string) => number): { lo: number; hi: number } {
  if (!s.follow) return { lo: s.lo, hi: s.hi };
  const f = s.follow(value);
  const clean = (x: number) => Number(x.toFixed(9));
  const lo = f.lo !== undefined && Number.isFinite(f.lo) ? Math.max(s.lo, clean(f.lo)) : s.lo;
  const hi = f.hi !== undefined && Number.isFinite(f.hi) ? Math.min(s.hi, clean(f.hi)) : s.hi;
  return hi > lo ? { lo, hi } : { lo: s.lo, hi: s.hi };
}

/**
 * The page's own check for a lighting value, which the core never sees, in
 * the same words as the core's range refusals. Null when the value is accepted.
 */
export function checkValue(s: NumericSetting, v: number, range = { lo: s.lo, hi: s.hi }): string | null {
  const rule = s.rules[0];
  if (!Number.isFinite(v)) return `${rule}: ${s.name} is not a number`;
  if (v < range.lo || v > range.hi) return `${rule}: ${s.name} ${formatValue(v)} is outside ${formatValue(range.lo)} to ${formatValue(range.hi)}`;
  if (s.integer && !Number.isInteger(v)) return `${rule}: ${s.name} ${formatValue(v)} is not a whole number`;
  return null;
}

/**
 * PJ-02: a reset's tooltip and accessible name: "Reset", the setting's name
 * and its default, as `byDefault` writes it with its unit. A value that follows
 * another says what it follows: border thickness follows maximum thickness
 * (C-13), and the lamp the shape's default (PV-21). The slots' ends have the
 * names DM-101 and DM-102 give in place of the pattern.
 */
export function resetName(s: NumericSetting, byDefault: () => string): string {
  if (s.key === 'borderThickness') return `Reset ${s.name} to follow maximum thickness`;
  if (s.id === 'dm-slots-from') return "Reset the slots' start to follow the lip's bottom";
  if (s.id === 'dm-slots-to') return "Reset the slots' end to follow the neck";
  if (s.id === 'pv-z') return `Reset ${s.name} to the shape's default`;
  return `Reset ${s.name} to ${byDefault()}`;
}

/** The photo's size in pixels, as the page reads it. */
export interface PhotoSize {
  width: number;
  height: number;
}

/**
 * PJ-01: a slider's default where the page derives it from the photos rather
 * than from its own markup: the value the page gives the setting when nothing
 * has been changed. The colour panel's height is the one such value: lock
 * proportions is on by default (PA-03), so the height is fitted to the photo
 * at the untouched width and border width (PA-02, PA-07), 68 mm for a photo
 * of 3:2. Every other slider starts at its markup's value whatever the photo:
 * the nightlight shade's lock (NL-05) and the cylinder's fit diameter (CY-31)
 * are off by default, and the dome's manual circle starts at its own values.
 * Null where the markup's value is the default: another setting, or no photo.
 */
export function photoDefault(id: string, photo: PhotoSize | null): number | null {
  if (id !== 'cp-height' || !photo || !(photo.width > 0 && photo.height > 0)) return null;
  return colourLockedHeight({ width: COLOUR_PANEL_DEFAULTS.width, borderWidth: COLOUR_PANEL_DEFAULTS.borderWidth }, photo.width / photo.height);
}

/** The settings whose default `photoDefault` can give, for the page to refresh their resets when the photo changes. */
export const PHOTO_DEFAULTS: readonly string[] = ['cp-height'];

/** "C-31: the thinnest wall …" gives its rule and the rest; a message without a rule gives an empty rule. */
export function splitRule(message: string): { rule: string; text: string } {
  const m = /^([A-Z]{1,3}-\d+):\s*(.*)$/s.exec(message);
  return m ? { rule: m[1], text: m[2] } : { rule: '', text: message };
}

/**
 * UI-13: the settings a refusal or warning concerns, among the shape's own
 * settings and Tone. A rule that concerns one setting points to it. A rule
 * that several share points to the setting the message starts with, else to
 * those it names, else to none; it then shows only in the Model section.
 */
export function settingsFor(message: string, shape: SettingGroup): NumericSetting[] {
  const { rule, text } = splitRule(message);
  if (!rule) return [];
  const pool = NUMERIC_SETTINGS.filter((s) => (s.group === shape || s.group === 'tone') && s.rules.includes(rule));
  if (pool.length <= 1) return pool;
  const always = pool.filter((s) => s.always?.includes(rule));
  const rest = pool.filter((s) => !s.always?.includes(rule));
  let named = rest.filter((s) => text.startsWith(s.name));
  if (named.length === 0) named = rest.filter((s) => text.includes(s.name));
  return [...always, ...named];
}
