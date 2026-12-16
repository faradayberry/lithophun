// Project files, PJ-12 to PJ-18: one file,
// `<job>.lthp`, that holds a whole job. It is a ZIP archive whose entries are
// stored, not deflated, in a fixed order: job.json, the photo with its
// original bytes, and one profile file for each profile the job uses that is
// not built in. Entry times are 1 January 1980 (EX-05), so saving the same
// job twice gives the same bytes. job.json is the job file (JB-02), now in
// version 3 (DM-98): version 2 (PJ-13) with the dome's facing angle in place
// of its map orientation. Its keys are SHAPE_FIELDS and the other lists
// below. Opening takes versions 2 and 3; a version 2 dome job opens with its
// photo where that version put it (DM-98). Opening refuses a file, giving the
// reason, before anything of the current job changes (PJ-16). It makes three
// exceptions, for files from before a setting: a lamp colour from before the
// lamp had a colour temperature (LK-03), a dome without its slots' ends
// (DM-101, DM-102), and a nightlight shade without its corner radius (NL-45).
// The page, the Node command (`--project`, PJ-18) and the tests share this
// module.

import { ZipWriter } from './zip.js';
import { MemorySink } from './sink.js';
import { crc32 } from './crc32.js';
import { numericSetting } from './ui-settings.js';
import { formatValue } from './slider.js';
import { jobName } from './cylinder.js';
import { Refusal } from './refusal.js';
import { GENERIC_WHITE, parseProfileFile, profileFileText, type ProfileSpec, type StoredProfileSpec } from './profile.js';
import { addProfile } from './tone-store.js';
import { addColourProfile, type SlotChoice } from './colour-store.js';
import { BUILTIN_HEX, colourProfileFileText, normalHex, parseColourProfileFile, pickedProfileSpec, type BuiltinColour, type ColourProfileSpec, type SlotSpec } from './colour.js';
import type { ToneCurve } from './photo.js';
import { lampDefault } from './preview-light.js';
import { DOME_DEFAULTS, placementFromVersion16, pointedPoleRefused, type DomeSettings, type PhotoKind, type Version16MapOrientation } from './dome.js';
import { NIGHTLIGHT_DEFAULTS } from './nightlight.js';

/** DM-98: the job file's version inside a project file, as saving writes it. */
export const PROJECT_VERSION = 3;
/** DM-98: the versions opening takes. */
export const OPENED_VERSIONS: readonly number[] = [2, 3];
/** PJ-10: the project file's extension (PJ-20). */
export const PROJECT_EXTENSION = '.lthp';

export type ProjectShape = 'cylinder' | 'nightlight' | 'dome' | 'colour';
export const PROJECT_SHAPES: readonly ProjectShape[] = ['cylinder', 'nightlight', 'dome', 'colour'];

/** The Tone section (C-04 to C-10). The profile is the generic white or a stored white profile. */
export interface ProjectTone {
  tMin: number;
  tMax: number;
  brightness: number;
  contrast: number;
  gamma: number;
  curve: ToneCurve;
  polarity: 'positive' | 'negative';
  profile: ProfileSpec;
}

/** Lighting (UI-12, PV-10), as the page holds it. `lampZ` null follows the shape's default (PV-21). */
export interface ProjectLighting {
  lampInPlace: boolean;
  lampZ: number | null;
  socketShade: number;
  backlight: boolean;
  level: number;
  /** LK-03: the lamp's colour temperature in kelvin (LK-01), in place of PV-03's colour. */
  lampTemperature: number;
  filamentColour: string;
}

/** PJ-14: the photo, its original file name and bytes, and its size in pixels (the whole photo is its crop). */
export interface ProjectPhoto {
  file: string;
  bytes: Uint8Array;
  width: number;
  height: number;
}

/** A whole job, as a project file holds it. */
export interface Project {
  shape: ProjectShape;
  /** The shape's own settings under the core's keys, as the page builds them; border thickness undefined follows t_max (C-13). */
  settings: Record<string, unknown>;
  tone: ProjectTone;
  lighting: ProjectLighting;
  /** C-20: the export format (the colour panel's STL is a zip of four files, CO-71). */
  format: '3mf' | 'stl';
  photo: ProjectPhoto;
  /** LK-03: what opening the file changed, for the page to say; only an opened project has them. */
  notes?: string[];
  /** LK-03, LK-06: the lamp follows its default, since the file held the earlier lamp colour; only an opened project has it. */
  lampFollows?: boolean;
}

// ---- The keys of job.json (PJ-13). Each field names its key in the file, its key in the build's settings, and the page's control.

type Field =
  /**
   * A numeric setting: its range and whether it is whole come from the page's setting of this id (UI-20). A file may
   * leave out one that has `missing`, as files written before the setting did, and it then opens with that value.
   */
  | { json: string; key: string; kind: 'number'; id: string; missing?: number }
  /** C-13: a number in the border thickness's range, or "follows t_max". */
  | { json: string; key: string; kind: 'border'; id: string }
  /**
   * DM-101, DM-102: a number in the setting's range, or `words`: it follows the neck. A file may leave it out, as
   * files written before the setting did, and it then follows.
   */
  | { json: string; key: string; kind: 'follows'; id: string; words: string }
  /** A row of buttons (UI-24): `id` is the radio group's name. */
  | { json: string; key: string; kind: 'choice'; id: string; options: readonly (string | number)[] }
  /** A switch: `id` is the checkbox. A file may leave out one that has `missing`, and it then opens with that value. */
  | { json: string; key: string; kind: 'switch'; id: string; missing?: boolean }
  /** CO-06: the colour panel's three filaments. */
  | { json: string; key: string; kind: 'slots'; id: string };

const num = (json: string, key: string, id: string, missing?: number): Field => ({ json, key, kind: 'number', id, ...(missing === undefined ? {} : { missing }) });
const choice = (json: string, key: string, id: string, options: readonly (string | number)[]): Field => ({ json, key, kind: 'choice', id, options });
const flag = (json: string, key: string, id: string, missing?: boolean): Field => ({ json, key, kind: 'switch', id, ...(missing === undefined ? {} : { missing }) });
const border = (json: string, id: string): Field => ({ json, key: 'borderThickness', kind: 'border', id });
const follows = (json: string, key: string, id: string, words: string): Field => ({ json, key, kind: 'follows', id, words });
/** DM-101: Slots from follows the lip's bottom. */
export const FOLLOWS_THE_LIP = 'follows the lip';
/** DM-102: Slots to follows the neck, 2 mm above the joint. */
export const FOLLOWS_THE_NECK = 'follows the neck';

const FIT = ['keep', 'fill'] as const;
const STYLE = ['thick', 'thin'] as const;
/** C-13: border thickness follows t_max. */
export const FOLLOWS_T_MAX = 'follows t_max';
/** PV-21: the lamp at the shape's own default position. */
export const SHAPE_DEFAULT = 'shape default';

/** PJ-13: each shape's own settings (UI-10), in the order the page shows them. */
export const SHAPE_FIELDS: Readonly<Record<ProjectShape, readonly Field[]>> = {
  cylinder: [
    num('diameter', 'diameter', 'diameter'),
    num('height', 'height', 'height'),
    choice('fit', 'fit', 'fit', FIT),
    choice('repeat', 'repeat', 'repeat', [1, 2]),
    flag('fit_diameter', 'fitDiameter', 'fit-diameter'),
    num('border_width', 'borderWidth', 'border-width'),
    choice('border_style', 'borderStyle', 'border-style', STYLE),
    border('border_thickness', 'border-thickness'),
    num('divider', 'divider', 'divider'),
    num('pitch', 'pitch', 'cy-pitch'),
    flag('fitter', 'fitter', 'fitter'),
    num('hub_hole', 'hubHole', 'hub-hole'),
    num('hub_width', 'hubWidth', 'hub-width'),
    num('fitter_thickness', 'fitterThickness', 'fitter-thickness'),
    num('spoke_width', 'spokeWidth', 'spoke-width'),
  ],
  nightlight: [
    num('base_diameter', 'baseDiameter', 'nl-base'),
    num('clip_height', 'clipHeight', 'nl-clip-height'),
    num('width', 'width', 'nl-width'),
    num('height', 'height', 'nl-height'),
    flag('lock', 'lock', 'nl-lock'),
    // NL-45: a file written before the corners were round opens with the default.
    num('corner_radius', 'cornerRadius', 'nl-corner', NIGHTLIGHT_DEFAULTS.cornerRadius),
    choice('clip', 'clip', 'nl-clip', ['c', 'ring']),
    num('opening_angle', 'openingAngle', 'nl-opening'),
    num('clip_wall', 'clipWall', 'nl-wall'),
    num('standoff', 'standoff', 'nl-standoff'),
    num('web_height', 'webHeight', 'nl-web'),
    num('shoulder', 'shoulder', 'nl-shoulder'),
    choice('fit', 'fit', 'nl-fit', FIT),
    num('pitch', 'pitch', 'nl-pitch'),
  ],
  dome: [
    num('holder_size', 'holderSize', 'dm-holder'),
    num('screw_offset', 'screwOffset', 'dm-screw-offset'),
    num('screw_reach', 'screwReach', 'dm-screw-reach'),
    num('holder_depth', 'holderDepth', 'dm-holder-depth'),
    num('bulb_diameter', 'bulbDiameter', 'dm-bulb-diameter'),
    num('bulb_length', 'bulbLength', 'dm-bulb-length'),
    num('globe_drop', 'globeDrop', 'dm-globe-drop'),
    num('sphere_diameter', 'sphereDiameter', 'dm-sphere'),
    choice('photo_kind', 'photoKind', 'dm-kind', ['disc', 'map']),
    choice('disc_layout', 'discLayout', 'dm-layout', ['wrap', 'half']),
    choice('back', 'back', 'dm-back', ['border', 'repeat']),
    choice('disc_circle', 'discCircle', 'dm-circle', ['auto', 'manual']),
    num('circle_x', 'circleX', 'dm-cx'),
    num('circle_y', 'circleY', 'dm-cy'),
    num('circle_radius', 'circleRadius', 'dm-cr'),
    // DM-98: the three angles that place the photo, for both photo kinds (DM-50).
    num('facing_angle', 'facingAngle', 'dm-facing'),
    num('face_tilt', 'faceTilt', 'dm-tilt'),
    num('photo_turn', 'photoTurn', 'dm-turn'),
    choice('relief_side', 'reliefSide', 'dm-relief', ['outside', 'inside']),
    num('neck_wall', 'neckWall', 'dm-neck-wall'),
    num('neck_slots', 'neckSlots', 'dm-slots'),
    num('slot_width', 'slotWidth', 'dm-slot-width'),
    // DM-101, DM-102: the slots' ends, or that they follow the neck; a file written before them follows.
    follows('slots_from', 'slotsFrom', 'dm-slots-from', FOLLOWS_THE_LIP),
    follows('slots_to', 'slotsTo', 'dm-slots-to', FOLLOWS_THE_NECK),
    num('vent_hole', 'ventHole', 'dm-vent'),
    num('cap_band', 'capBand', 'dm-cap'),
    num('pitch', 'pitch', 'dm-pitch'),
    num('border_width', 'borderWidth', 'dm-border-width'),
    choice('border_style', 'borderStyle', 'dm-border-style', STYLE),
    border('border_thickness', 'dm-border-thickness'),
    // DM-104, DM-105, DM-111: the pointed pole and its angle; a dome job saved without them opens with the pole off at 60°.
    flag('pointed_pole', 'pointedPole', 'dm-pointed', DOME_DEFAULTS.pointedPole),
    num('point_angle', 'pointAngle', 'dm-point-angle', DOME_DEFAULTS.pointAngle),
  ],
  colour: [
    num('width', 'width', 'cp-width'),
    num('height', 'height', 'cp-height'),
    flag('lock', 'lock', 'cp-lock'),
    choice('fit', 'fit', 'cp-fit', FIT),
    num('border_width', 'borderWidth', 'cp-border-width'),
    choice('border_style', 'borderStyle', 'cp-border-style', STYLE),
    border('border_thickness', 'cp-border-thickness'),
    num('pitch', 'pitch', 'cp-pitch'),
    num('layer_height', 'layerHeight', 'cp-layer-height'),
    { json: 'slots', key: 'slots', kind: 'slots', id: 'cf-slot' },
    num('colour_layer_maximum', 'tc', 'cf-tc'),
    num('saturation', 'saturation', 'cf-saturation'),
  ],
};

/** Tone (FC-01, C-04 to C-10); its profile is written separately. */
const TONE_FIELDS: readonly Field[] = [
  num('t_min', 'tMin', 't-min'),
  num('t_max', 'tMax', 't-max'),
  choice('curve', 'curve', 'tone-curve', ['linear', 'transmission', 'perceptual']),
  choice('polarity', 'polarity', 'polarity', ['positive', 'negative']),
  num('brightness', 'brightness', 'brightness'),
  num('contrast', 'contrast', 'contrast'),
  num('gamma', 'gamma', 'gamma'),
];

const TOP_KEYS = ['lithophun_job', 'name', 'display_unit', 'shape', 'photos'] as const;
const PHOTO_KEYS = ['file', 'sha256', 'crop', 'rotate', 'flip_h', 'flip_v'] as const;
const LIGHTING_KEYS = ['lamp_in_place', 'lamp_position', 'socket_shade', 'backlight', 'lamp_level', 'lamp_temperature', 'filament_colour'] as const;
/** LK-03: the key a job held before the lamp had a colour temperature; opening puts the default temperature in its place. */
const OLD_LAMP_COLOUR = 'lamp_colour';

/** DM-98: a version 2 dome job's keys: the map orientation of version 1.6 (its DM-25) in place of the facing angle. */
const VERSION2_DOME_FIELDS: readonly Field[] = [
  // Version 1.6 had no slots' ends (DM-101, DM-102): they follow the neck.
  ...SHAPE_FIELDS.dome.filter((f) => f.json !== 'facing_angle' && f.kind !== 'follows'),
  choice('map_orientation', 'mapOrientation', 'dm-map-orientation', ['centre-down', 'north-up']),
];

/** EX-11: the job name, from the photo's file name and the shape. */
export function projectJobName(shape: ProjectShape, photoFile: string): string {
  return jobName(photoFile, shape === 'colour' ? 'color-panel' : shape); // WR-78: the file's name, in American spelling
}

/** C-02: a PNG or a JPEG, by its first bytes; null for anything else. */
export function photoType(bytes: Uint8Array): 'png' | 'jpg' | null {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((b, k) => bytes[k] === b)) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  return null;
}

/** JB-04: the SHA-256 hash of the photo's bytes, in lowercase hex. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The settings the build takes for the project: the shape's own and Tone's, as the page's worker passes them (PJ-18). */
export function projectSettings(project: Project): Record<string, unknown> {
  const t = project.tone;
  return { ...project.settings, tMin: t.tMin, tMax: t.tMax, curve: t.curve, polarity: t.polarity, brightness: t.brightness, contrast: t.contrast, gamma: t.gamma, profile: t.profile };
}

// ---- Checks shared by saving and opening, so that a file this page saves always opens.

const refuse = (text: string) => new Refusal('PJ-16', text);

function checkNumber(where: string, id: string, value: unknown): number {
  const s = numericSetting(id);
  const unit = s.unit === '°' ? '°' : s.unit ? ` ${s.unit}` : '';
  if (typeof value !== 'number' || !Number.isFinite(value)) throw refuse(`${where} (${s.name}) is ${JSON.stringify(value) ?? 'missing'}, not a number`);
  if (value < s.lo || value > s.hi) throw refuse(`${where} (${s.name}) is ${formatValue(value)}${unit}, outside its range of ${formatValue(s.lo)} to ${formatValue(s.hi)}${unit} (${s.rules[0]})`);
  if (s.integer && !Number.isInteger(value)) throw refuse(`${where} (${s.name}) is ${formatValue(value)}, not a whole number (${s.rules[0]})`);
  return value;
}

function checkChoice(where: string, value: unknown, options: readonly (string | number)[]): string | number {
  if ((typeof value !== 'string' && typeof value !== 'number') || !options.includes(value)) {
    throw refuse(`${where} is ${JSON.stringify(value)}, not one of ${options.map((o) => JSON.stringify(o)).join(', ')}`);
  }
  return value;
}

function checkSwitch(where: string, value: unknown): boolean {
  if (typeof value !== 'boolean') throw refuse(`${where} is ${JSON.stringify(value)}, not true or false`);
  return value;
}

function checkHex(where: string, value: unknown): string {
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) throw refuse(`${where} is ${JSON.stringify(value)}, not a color of the form #rrggbb`);
  return value;
}

/** PJ-16: every key the object needs, and no other; `optional` keys may be there or not. */
function checkKeys(where: string, value: unknown, keys: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw refuse(`${where} is not an object of named values`);
  const obj = value as Record<string, unknown>;
  for (const k of Object.keys(obj)) if (!keys.includes(k) && !optional.includes(k)) throw refuse(`${where} has a key this page does not know: "${k}"`);
  for (const k of keys) if (!(k in obj)) throw refuse(`${where} is missing the key "${k}", which it needs`);
  return obj;
}

// ---- Writing (PJ-12, PJ-13).

const utf8 = (text: string) => new TextEncoder().encode(text);

/**
 * PJ-12: the project file's bytes. Refuses, giving the reason, a job it could
 * not open again: a value that is not a number or lies outside its range, or
 * a photo that is not a PNG or a JPEG.
 */
export async function projectBytes(project: Project): Promise<Uint8Array> {
  const { shape, photo } = project;
  const type = photoType(photo.bytes);
  if (!type) throw new Refusal('C-02', `${photo.file} is not a PNG or a JPEG photo`);
  const profiles: string[] = [];
  const fileOf = (text: string) => {
    let k = profiles.indexOf(text);
    if (k < 0) k = profiles.push(text) - 1;
    return `profiles/${k + 1}.json`;
  };

  const tone: Record<string, unknown> = {};
  for (const f of TONE_FIELDS) tone[f.json] = fieldJson(`tone.${f.json}`, f, (project.tone as unknown as Record<string, unknown>)[f.key], fileOf);
  tone.profile = project.tone.profile.kind === 'generic-white' ? { builtin: 'generic-white' } : { profile: fileOf(profileFileText(project.tone.profile)) };
  const settings: Record<string, unknown> = {};
  for (const f of SHAPE_FIELDS[shape]) settings[f.json] = fieldJson(`${shape}.${f.json}`, f, project.settings[f.key], fileOf);
  const l = project.lighting;
  const lighting = {
    lamp_in_place: checkSwitch('lighting.lamp_in_place', l.lampInPlace),
    lamp_position: l.lampZ === null ? SHAPE_DEFAULT : checkNumber('lighting.lamp_position', 'pv-z', l.lampZ),
    socket_shade: checkNumber('lighting.socket_shade', 'pv-shade', l.socketShade),
    backlight: checkSwitch('lighting.backlight', l.backlight),
    lamp_level: checkNumber('lighting.lamp_level', 'pv-level', l.level),
    lamp_temperature: checkNumber('lighting.lamp_temperature', 'pv-lamp-temp', l.lampTemperature),
    filament_colour: checkHex('lighting.filament_colour', l.filamentColour),
  };
  checkPhotoSize(photo.width, photo.height);
  const job = {
    lithophun_job: PROJECT_VERSION,
    name: projectJobName(shape, photo.file),
    display_unit: 'mm',
    shape,
    photos: [{ file: photo.file, sha256: await sha256Hex(photo.bytes), crop: [0, 0, photo.width, photo.height], rotate: 0, flip_h: false, flip_v: false }],
    [shape]: settings,
    tone,
    lighting,
    export: { format: checkChoice('export.format', project.format, ['3mf', 'stl']) },
  };
  const sink = new MemorySink();
  const zip = new ZipWriter(sink);
  await zip.addBytes('job.json', utf8(`${JSON.stringify(job, null, 2)}\n`), 'stored');
  await zip.addBytes(`photos/1.${type}`, photo.bytes, 'stored');
  for (let k = 0; k < profiles.length; k++) await zip.addBytes(`profiles/${k + 1}.json`, utf8(profiles[k]), 'stored');
  await zip.finish();
  return sink.bytes();
}

function fieldJson(where: string, f: Field, value: unknown, fileOf: (text: string) => string): unknown {
  switch (f.kind) {
    case 'number':
      return checkNumber(where, f.id, value);
    case 'border':
      return value === undefined ? FOLLOWS_T_MAX : checkNumber(where, f.id, value);
    case 'follows':
      return value === undefined ? f.words : checkNumber(where, f.id, value);
    case 'choice':
      return checkChoice(where, value, f.options);
    case 'switch':
      return checkSwitch(where, value);
    case 'slots': {
      const slots = value as SlotSpec[];
      if (!Array.isArray(slots) || slots.length !== 3) throw refuse(`${where} does not hold three filaments`);
      return slots.map((s) => {
        if (s.kind === 'builtin') return { builtin: s.colour };
        if (s.kind === 'picked') return { picked: normalHex(s.hex), profile: fileOf(colourProfileFileText(pickedProfileSpec(s.hex))) };
        return { profile: fileOf(colourProfileFileText(s)) };
      });
    }
  }
}

function checkPhotoSize(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw refuse(`the photo's size ${width} × ${height} is not a size in pixels`);
}

// ---- Reading the archive: stored entries only (PJ-12).

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const notProject = (why: string) => refuse(`the file is not a project file: ${why}`);

/** Reads a ZIP archive whose entries are all stored, checking each entry's CRC. Entries come in the central directory's order. */
export function readStoredZip(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let p = bytes.length - 22; p >= Math.max(0, bytes.length - 22 - 0xffff); p--) {
    if (view.getUint32(p, true) === 0x06054b50) {
      end = p;
      break;
    }
  }
  if (end < 0) throw notProject('it is not a ZIP archive');
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const entries: ZipEntry[] = [];
  for (let k = 0; k < count; k++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== 0x02014b50) throw notProject('its directory of entries is damaged');
    const method = view.getUint16(p + 10, true);
    const crc = view.getUint32(p + 16, true);
    const size = view.getUint32(p + 24, true);
    const nameLength = view.getUint16(p + 28, true);
    const skip = view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    let name: string;
    try {
      name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLength));
    } catch {
      throw notProject('an entry\'s name is not UTF-8 text');
    }
    if (method !== 0) throw notProject(`its entry ${name} is compressed, where a project file's entries are stored (PJ-12)`);
    if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) throw notProject(`its entry ${name} is damaged`);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (start + size > bytes.length) throw notProject(`its entry ${name} is cut short`);
    const data = bytes.subarray(start, start + size);
    if (crc32(data) !== crc) throw notProject(`its entry ${name} is damaged (its CRC does not match)`);
    entries.push({ name, data });
    p += 46 + nameLength + skip;
  }
  return entries;
}

// ---- Opening (PJ-13 to PJ-16).

/**
 * PJ-16: reads a project file, or refuses it, giving the reason: not a project
 * file; `lithophun_job` not 2 or 3 (DM-98); a photo whose bytes do not match its
 * hash; an unknown key or a needed key missing; or a value outside its
 * setting's range. Nothing is clamped or guessed, and nothing of the current
 * job is touched. A version 2 dome job opens with DM-98's three angles.
 */
export async function readProject(bytes: Uint8Array): Promise<Project> {
  const entries = readStoredZip(bytes);
  if (entries.length === 0 || entries[0].name !== 'job.json') throw notProject('its first entry is not job.json');
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(entries[0].data));
  } catch {
    throw notProject('its job.json is not JSON text');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw notProject('its job.json is not an object');
  const raw = data as Record<string, unknown>;
  // The version first: a later version may have other keys.
  if (!('lithophun_job' in raw)) throw refuse('the job is missing the key "lithophun_job", which it needs');
  if (typeof raw.lithophun_job !== 'number' || !OPENED_VERSIONS.includes(raw.lithophun_job)) {
    throw refuse(`"lithophun_job" is ${JSON.stringify(raw.lithophun_job)}; this page opens versions ${OPENED_VERSIONS.join(' and ')}`);
  }
  const version = raw.lithophun_job;
  const shape = checkChoice('the job\'s "shape"', raw.shape, PROJECT_SHAPES) as ProjectShape;
  const job = checkKeys('the job', raw, [...TOP_KEYS, shape, 'tone', 'lighting', 'export']);
  if (job.display_unit !== 'mm') throw refuse(`"display_unit" is ${JSON.stringify(job.display_unit)}; this page shows lengths in mm only (C-01)`);

  // PJ-14: one photo, with its name, hash and whole-photo crop.
  if (!Array.isArray(job.photos) || job.photos.length !== 1) throw refuse(`"photos" must list one photo, which is what this page takes`);
  const ph = checkKeys('photo 1', job.photos[0], PHOTO_KEYS);
  if (typeof ph.file !== 'string' || ph.file.trim() === '') throw refuse('photo 1 has no file name');
  if (typeof ph.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(ph.sha256)) throw refuse('photo 1\'s "sha256" is not 64 lowercase hex digits');
  const crop = ph.crop;
  if (!Array.isArray(crop) || crop.length !== 4 || !crop.every((v) => Number.isInteger(v))) throw refuse('photo 1\'s "crop" is not four whole numbers');
  if (crop[0] !== 0 || crop[1] !== 0 || crop[2] < 1 || crop[3] < 1) throw refuse(`photo 1's crop ${JSON.stringify(crop)} is not the whole photo, and this page uses each photo whole (C-03)`);
  if (ph.rotate !== 0) throw refuse(`photo 1's rotation is ${JSON.stringify(ph.rotate)}, and this page uses each photo as it is (C-03)`);
  if (ph.flip_h !== false || ph.flip_v !== false) throw refuse('photo 1 is flipped, and this page uses each photo as it is (C-03)');
  if (entries.length < 2 || !/^photos\/1\.(png|jpg)$/.test(entries[1].name)) throw notProject('its second entry is not photos/1.png or photos/1.jpg');
  const photoBytes = entries[1].data;
  if (photoType(photoBytes) !== entries[1].name.slice(-3)) throw notProject(`${entries[1].name} does not hold a photo of its type`);
  if ((await sha256Hex(photoBytes)) !== ph.sha256) throw refuse(`photo 1 (${ph.file}): its bytes do not match its hash`);
  if (job.name !== projectJobName(shape, ph.file)) throw refuse(`the job name ${JSON.stringify(job.name)} is not the one this photo and shape give, ${JSON.stringify(projectJobName(shape, ph.file))} (EX-11)`);

  // PJ-15: the stored profiles, each used at least once.
  const files = new Map<string, Uint8Array>();
  for (const [k, e] of entries.slice(2).entries()) {
    if (e.name !== `profiles/${k + 1}.json`) throw notProject(`its entry ${e.name} is not one a project file holds, in its place`);
    files.set(e.name, e.data);
  }
  const used = new Set<string>();
  const profileText = (where: string, path: unknown): string => {
    if (typeof path !== 'string' || !files.has(path)) throw refuse(`${where} names ${JSON.stringify(path)}, which is not a profile in the file`);
    used.add(path);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(files.get(path));
    } catch {
      throw refuse(`${path} is not UTF-8 text`);
    }
  };

  const toneRaw = checkKeys('"tone"', job.tone, [...TONE_FIELDS.map((f) => f.json), 'profile']);
  const tone: Record<string, unknown> = {};
  for (const f of TONE_FIELDS) tone[f.key] = fieldValue(`tone.${f.json}`, f, toneRaw[f.json], profileText);
  const pr = toneRaw.profile as Record<string, unknown>;
  if (typeof pr === 'object' && pr !== null && !Array.isArray(pr) && 'builtin' in pr) {
    checkKeys('tone.profile', pr, ['builtin']);
    if (pr.builtin !== 'generic-white') throw refuse(`tone.profile is the built-in ${JSON.stringify(pr.builtin)}, and the only built-in white is "generic-white" (I-14)`);
    tone.profile = GENERIC_WHITE;
  } else {
    const p = checkKeys('tone.profile', pr, ['profile']);
    const text = profileText('tone.profile', p.profile);
    if (parseColourProfileFile(text)) throw refuse(`tone.profile names ${String(p.profile)}, a color profile; Tone takes a white profile`);
    tone.profile = parseProfileFile(text);
  }

  const version2Dome = version === 2 && shape === 'dome';
  const fields = version2Dome ? VERSION2_DOME_FIELDS : SHAPE_FIELDS[shape];
  const mayBeMissing = (f: Field) => f.kind === 'follows' || ((f.kind === 'number' || f.kind === 'switch') && f.missing !== undefined);
  const settingsRaw = checkKeys(
    `"${shape}"`,
    job[shape],
    fields.filter((f) => !mayBeMissing(f)).map((f) => f.json),
    fields.filter(mayBeMissing).map((f) => f.json),
  );
  let settings: Record<string, unknown> = {};
  for (const f of fields) settings[f.key] = fieldValue(`${shape}.${f.json}`, f, settingsRaw[f.json], profileText);
  if (version2Dome) {
    // DM-98: the photo placed where version 1.6 placed it, from its face tilt (0 to 90° then, DM-06), photo turn and map orientation.
    const { mapOrientation, ...rest } = settings;
    const faceTilt = rest.faceTilt as number;
    if (faceTilt < 0) throw refuse(`dome.face_tilt (face tilt) is ${formatValue(faceTilt)}°, outside the range of 0 to 90° that a version 2 job allows (DM-06, DM-98)`);
    settings = { ...rest, ...placementFromVersion16(rest.photoKind as PhotoKind, mapOrientation as Version16MapOrientation, faceTilt, rest.photoTurn as number) };
    // DM-101, DM-102: version 1.6 had no slots' ends; they follow the neck, as in a version 3 file without them.
    for (const f of SHAPE_FIELDS.dome) if (f.kind === 'follows') settings[f.key] = undefined;
  }
  if (shape === 'dome') {
    // DM-39, DM-104, DA-42: the pointed pole with inside relief or a vent hole is refused, naming the setting.
    const pole = pointedPoleRefused(settings as Pick<DomeSettings, 'pointedPole' | 'reliefSide' | 'ventHole'>);
    if (pole) throw pole;
  }

  // LK-03, the one exception to PJ-16's unknown key: a job saved before the lamp had a colour temperature, which is a
  // version 2 job, holds its colour instead. It opens with the lamp at its default (LK-05), following it (LK-06), and
  // says so. Opening a project ends any preset (DM-81), so the default is the shape's own.
  const notes: string[] = [];
  let lampFollows = false;
  let lightingRaw = job.lighting;
  if (version === 2 && typeof lightingRaw === 'object' && lightingRaw !== null && !Array.isArray(lightingRaw) && OLD_LAMP_COLOUR in lightingRaw && !('lamp_temperature' in lightingRaw)) {
    const { [OLD_LAMP_COLOUR]: old, ...rest } = lightingRaw as Record<string, unknown>;
    const kelvin = lampDefault(shape, null);
    lightingRaw = { ...rest, lamp_temperature: kelvin };
    lampFollows = true;
    notes.push(`LK-03: the project gave the lamp the color ${typeof old === 'string' ? old : JSON.stringify(old)}, from before lamps had a color temperature, so the lamp is at its default, ${kelvin} K.`);
  }
  const li = checkKeys('"lighting"', lightingRaw, LIGHTING_KEYS);
  const lighting: ProjectLighting = {
    lampInPlace: checkSwitch('lighting.lamp_in_place', li.lamp_in_place),
    lampZ: li.lamp_position === SHAPE_DEFAULT ? null : checkNumber('lighting.lamp_position', 'pv-z', li.lamp_position),
    socketShade: checkNumber('lighting.socket_shade', 'pv-shade', li.socket_shade),
    backlight: checkSwitch('lighting.backlight', li.backlight),
    level: checkNumber('lighting.lamp_level', 'pv-level', li.lamp_level),
    lampTemperature: checkNumber('lighting.lamp_temperature', 'pv-lamp-temp', li.lamp_temperature),
    filamentColour: checkHex('lighting.filament_colour', li.filament_colour),
  };
  const ex = checkKeys('"export"', job.export, ['format']);
  const format = checkChoice('export.format', ex.format, ['3mf', 'stl']) as '3mf' | 'stl';

  for (const path of files.keys()) if (!used.has(path)) throw notProject(`it holds ${path}, which the job does not use`);
  return {
    shape,
    settings,
    tone: tone as unknown as ProjectTone,
    lighting,
    format,
    photo: { file: ph.file, bytes: photoBytes, width: crop[2], height: crop[3] },
    notes,
    ...(lampFollows ? { lampFollows } : {}),
  };
}

function fieldValue(where: string, f: Field, value: unknown, profileText: (where: string, path: unknown) => string): unknown {
  switch (f.kind) {
    case 'number':
      return value === undefined && f.missing !== undefined ? f.missing : checkNumber(where, f.id, value);
    case 'border':
      return value === FOLLOWS_T_MAX ? undefined : checkNumber(where, f.id, value);
    case 'follows':
      return value === undefined || value === f.words ? undefined : checkNumber(where, f.id, value);
    case 'choice':
      return checkChoice(where, value, f.options);
    case 'switch':
      return value === undefined && f.missing !== undefined ? f.missing : checkSwitch(where, value);
    case 'slots': {
      if (!Array.isArray(value) || value.length !== 3) throw refuse(`${where} does not list three filaments (CO-06)`);
      return value.map((v: unknown, k: number): SlotSpec => {
        const at = `${where}[${k + 1}]`;
        if (typeof v === 'object' && v !== null && !Array.isArray(v) && 'builtin' in v) {
          const b = checkKeys(at, v, ['builtin']);
          return { kind: 'builtin', colour: checkChoice(at, b.builtin, Object.keys(BUILTIN_HEX)) as BuiltinColour };
        }
        if (typeof v === 'object' && v !== null && !Array.isArray(v) && 'picked' in v) {
          const p = checkKeys(at, v, ['picked', 'profile']);
          const hex = normalHex(checkHex(at, p.picked));
          // The picked colour's own profile (CO-52, CO-63), stored in full; the slot keeps the picked colour.
          if (profileText(at, p.profile) !== colourProfileFileText(pickedProfileSpec(hex))) throw refuse(`${at}: ${String(p.profile)} is not the profile of the picked color ${hex}`);
          return { kind: 'picked', hex };
        }
        const s = checkKeys(at, v, ['profile']);
        const spec = parseColourProfileFile(profileText(at, s.profile));
        if (!spec) throw refuse(`${at} names ${String(s.profile)}, a white profile; a filament takes a color profile (CO-06)`);
        return spec;
      });
    }
  }
}

// ---- PJ-15: the project's profiles among the saved ones.

export interface PlacedProfiles {
  /** The saved white and colour profiles, with any the project added. */
  profiles: StoredProfileSpec[];
  colourProfiles: ColourProfileSpec[];
  /** The white profile to choose: null for the generic white, or a saved profile's name. */
  white: string | null;
  /** The colour panel's three filaments as the page keeps them; the slots given, unchanged, for another shape. */
  slots: SlotChoice[];
  /** The names under which profiles were added. */
  added: string[];
}

const samePairs = (a: readonly (readonly number[])[], b: readonly (readonly number[])[]) => a.length === b.length && a.every((p, k) => p.length === b[k].length && p.every((x, j) => x === b[k][j]));

/**
 * PJ-15: a stored profile whose name and points match a saved one uses the
 * saved one; any other is added as Load profile file adds one, under a name
 * not yet in use (FC-41), and chosen. A picked colour stays a picked colour.
 */
export function placeProfiles(project: Project, profiles: readonly StoredProfileSpec[], colourProfiles: readonly ColourProfileSpec[], slots: readonly SlotChoice[]): PlacedProfiles {
  let whiteList = [...profiles];
  let colourList = [...colourProfiles];
  const added: string[] = [];
  let white: string | null = null;
  const t = project.tone.profile;
  if (t.kind === 'stored') {
    const same = whiteList.find((p) => p.name === t.name && samePairs(p.points, t.points));
    if (same) white = same.name;
    else {
      const r = addProfile(whiteList, t);
      whiteList = r.list;
      white = r.name;
      added.push(r.name);
    }
  }
  let chosen: SlotChoice[] = slots.map((c) => ({ ...c }));
  if (project.shape === 'colour') {
    // A profile two slots use is added once: the second takes the name the first was given.
    const addedAs = new Map<string, string>();
    chosen = (project.settings.slots as SlotSpec[]).map((s): SlotChoice => {
      if (s.kind === 'builtin') return { kind: 'builtin', colour: s.colour };
      if (s.kind === 'picked') return { kind: 'picked', hex: s.hex };
      const key = JSON.stringify([s.name, s.channels]);
      const earlier = addedAs.get(key);
      if (earlier) return { kind: 'saved', name: earlier };
      const same = colourList.find((p) => p.name === s.name && (['R', 'G', 'B'] as const).every((c) => samePairs(p.channels[c], s.channels[c])));
      if (same) return { kind: 'saved', name: same.name };
      const r = addColourProfile(colourList, s);
      colourList = r.list;
      added.push(r.name);
      addedAs.set(key, r.name);
      return { kind: 'saved', name: r.name };
    });
  }
  return { profiles: whiteList, colourProfiles: colourList, white, slots: chosen, added };
}
