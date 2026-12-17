// Each preset's own tone, and no tone kept between visits (preset tone addendum v1.0): TQ-01, Auto tone's search on
// each preset's picture with each filament, which gives TP-05's table, with AP-10's values for the Mona Lisa and the
// Great Wave from the search for photos and art (Auto tone for photos and art v1.0); TQ-02, the rules of TP-02 to TP-04 and TP-07
// after every order of changes, with the page's code (src/preset-tone.ts, as web/main.ts runs it) against the rules in
// their own terms, and step by step; TQ-03, the browser's storage before and after the page opens. TQ-04 to TQ-06 need
// a browser. Auto tone's own tests are test/auto-tone.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { decodePng } from '../src/png.js';
import { GENERIC_WHITE, profileFrom, profileJson, profileOfFile, type ProfileSpec, type StoredProfileSpec } from '../src/profile.js';
import { AUTO_TONE_SAME, AutoToneState, autoTone, PHOTO_TONE_SAME } from '../src/auto-tone.js';
import { photoTone } from '../src/photo-tone.js';
import { readCascade } from '../src/face-finder.js';
import {
  choosePreset, clearsPhoto, NO_PRESET, photoStays, pictureArrived, presetForShape, PRESET_PICTURES, replacesPicture, shownPreset,
  type MapSettings, type PresetChoice, type PresetState,
} from '../src/picture-presets.js';
import {
  PRESET_CURVE, PRESET_TONE_KEYS, PRESET_TONES, presetTone, SUNLU_NAME, SUNLU_POINTS, toneBack, toneFilament, toneForFilament, toneOnArrival,
  type PresetTone, type PresetToneKept, type ToneFilament,
} from '../src/preset-tone.js';
import { forgetToneValues, loadProfileInUse, loadProfiles, saveProfileInUse, saveProfiles, TONE_FIELD_DEFAULTS, TONE_KEY, type KeyValueStore } from '../src/tone-store.js';
import { SavedFilaments } from '../src/saved-profiles.js';
import { curveFollows, defaultCurve } from '../src/default-curve.js';
import { SHAPE_NAMES } from '../src/panel-tabs.js';
import type { ProjectShape } from '../src/project.js';

const text = async (path: string) => new TextDecoder().decode(await readFile(path));
const main = await text('web/main.ts');
/** The library's Sunlu entry, as the page reads a profile file. */
const LIBRARY_SUNLU = profileOfFile(profileJson(await text('library/sunlu-pla-meta-white-bambu-x1c-202-0-4.json'))) as StoredProfileSpec;

// ---- TP-05, TP-02: the values, and which filament's a profile takes.

/** TP-05 in its own words: each preset, its values for the generic white, then for the Sunlu profile or "the same". */
const TP05 = [
  // AP-10: the Mona Lisa's and the Great Wave's, each for both filaments.
  'Mona Lisa (nightlight shade): −0.02, 0.15, 1.07; the same.',
  'The Great Wave: −0.20, 0.10, 0.62; the same.',
  'Moon: 0.00, 0.10, 0.35; 0.00, 0.10, 0.38.',
  'Earth: −0.18, 0.10, 2.46; the same.',
  'Mars: −0.18, 0.10, 0.76; −0.18, 0.10, 0.81.',
  'Jupiter: −0.14, 0.15, 1.32; the same.',
  'Mercury: 0.04, 0.30, 0.71; 0.04, 0.30, 0.66.',
  'Io: −0.10, 0.20, 0.71; the same.',
  'Europa: −0.14, 0.25, 0.57; −0.14, 0.25, 0.62.',
  'Ganymede: −0.04, 0.20, 0.81; the same.',
  'Callisto: −0.06, 0.25, 1.41; the same.',
  'Enceladus: −0.32, 0.45, 0.66; the same.',
  'Pluto: 0.12, 0.20, 0.31; 0.12, 0.20, 0.33.',
];
const PICTURE_NAMES: Record<string, string> = { 'mona-lisa-nightlight': 'Mona Lisa (nightlight shade)', 'great-wave': 'The Great Wave' };

test('TP-05: the table, as brightness, contrast and gamma for the generic white, then for the Sunlu profile, for each of the thirteen presets of a white shape', () => {
  const two = (x: number) => x.toFixed(2).replace('-', '−');
  const said = Object.entries(PRESET_TONES).map(([id, v]) => {
    const name = PICTURE_NAMES[id] ?? PRESET_PICTURES.find((p) => p.id === id)!.name;
    const [g, s] = [v.generic.map(two).join(', '), v.sunlu.map(two).join(', ')];
    return `${name}: ${g}; ${g === s ? 'the same' : s}.`;
  });
  assert.deepEqual(said, TP05);
  // TP-02: the Mona Lisa on the nightlight shade, the Great Wave on the cylinder and the dome's eleven maps: every
  // preset's picture but the Mona Lisa's on the color panel, whose tone works channel by channel (CO-12).
  assert.deepEqual(Object.keys(PRESET_TONES).sort(), PRESET_PICTURES.filter((p) => p.id !== 'mona-lisa-color').map((p) => p.id).sort());
  for (const p of PRESET_PICTURES) assert.equal(p.shape !== 'colour', presetTone(p.id, 'generic') !== null, p.id);
  // Each sets Perceptual, and each number as its box shows it, as Auto tone writes its values (AT-03).
  assert.equal(PRESET_CURVE, 'perceptual');
  assert.deepEqual(presetTone('moon', 'sunlu'), { curve: 'perceptual', brightness: '0', contrast: '0.1', gamma: '0.38' });
  assert.deepEqual(presetTone('great-wave', 'generic'), { curve: 'perceptual', brightness: '-0.2', contrast: '0.1', gamma: '0.62' });
  assert.deepEqual(presetTone('enceladus', 'generic'), { curve: 'perceptual', brightness: '-0.32', contrast: '0.45', gamma: '0.66' });
  assert.equal(presetTone('mona-lisa-color', 'sunlu'), null);
  assert.equal(presetTone('constructor', 'generic'), null);
  assert.deepEqual(PRESET_TONE_KEYS, ['curve', 'brightness', 'contrast', 'gamma']);
});

test('TP-02: the Sunlu profile is any profile, saved or from the library and whatever its name, whose (t, T) pairs are those of the library entry; every other filament takes the generic white\'s values', () => {
  assert.equal(LIBRARY_SUNLU.name, SUNLU_NAME);
  assert.equal(SUNLU_NAME, 'Sunlu PLA Meta White Bambu X1C 202 0.4');
  assert.deepEqual(SUNLU_POINTS, LIBRARY_SUNLU.points);
  const saved = (name: string, points: [number, number][]): ProfileSpec => ({ kind: 'stored', name, points });
  assert.equal(toneFilament(LIBRARY_SUNLU), 'sunlu');
  assert.equal(toneFilament(saved('My white', LIBRARY_SUNLU.points.map(([t, T]) => [t, T]))), 'sunlu', 'saved under another name');
  assert.equal(toneFilament(saved('Upside down', [...LIBRARY_SUNLU.points].reverse())), 'sunlu', 'its pairs in another order');
  assert.equal(toneFilament(GENERIC_WHITE), 'generic');
  assert.equal(toneFilament(saved('Close', LIBRARY_SUNLU.points.map(([t, T], k) => [t, k === 5 ? T + 1e-6 : T]))), 'generic', 'one T a millionth off');
  assert.equal(toneFilament(saved('Fewer', LIBRARY_SUNLU.points.slice(1))), 'generic', 'a pair fewer');
  assert.equal(toneFilament(saved(SUNLU_NAME, [[0.4, 0.8], [2.4, 0.4], [4.8, 0.15]])), 'generic', 'its name with other pairs');
});

// ---- TQ-01: each value is Auto tone's winner for its preset's picture and filament, at TP-06's settings.

test('TQ-01, TP-06, AP-10: Auto tone\'s search on each preset\'s picture, with each filament, Favor faces on, Perceptual, Positive, t_min 0.8 mm, t_max 3 mm and 0, 0, 1 in force: every winner is TP-05\'s value, so pressed straight after the preset it changes nothing', { timeout: 900000 }, async () => {
  const finder = readCascade(new Uint8Array(await readFile('inputs/F1/facefinder')));
  const filaments: Record<ToneFilament, ReturnType<typeof profileFrom> | undefined> = { generic: undefined, sunlu: profileFrom(LIBRARY_SUNLU) };
  const settings = { curve: 'perceptual', polarity: 'positive', tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1 } as const;
  for (const id of Object.keys(PRESET_TONES)) {
    const p = PRESET_PICTURES.find((x) => x.id === id)!;
    const image = decodePng(new Uint8Array(await readFile(`inputs/${p.input}/${p.file}`)), inflateSync);
    for (const filament of ['generic', 'sunlu'] as const) {
      // AP-01: the dome's maps with version 1.3's search, the Mona Lisa and the Great Wave with the search for photos.
      const map = p.shape === 'dome';
      const tone = { ...settings, profile: filaments[filament] };
      const r = map ? autoTone([image], tone, finder) : photoTone([image], tone, finder)!;
      assert.deepEqual([r.brightness, r.contrast, r.gamma], PRESET_TONES[id][filament], `${id}, ${filament}`);
      // The values the preset writes are the winner's, read back from their boxes exactly: for a map, in force the
      // search's D is the winner's own, so its gain is 0 (AT-19); for photos, the boxes hold the winner (AP-09).
      const set = presetTone(id, filament)!;
      assert.deepEqual([Number(set.brightness), Number(set.contrast), Number(set.gamma)], [r.brightness, r.contrast, r.gamma], `${id}, ${filament}`);
      assert.equal(r.faces, id === 'mona-lisa-nightlight' ? 1 : 0, `${id}, ${filament}`);
      if (map) continue;
      const state = new AutoToneState();
      const boxes = { brightness: set.brightness, contrast: set.contrast, gamma: set.gamma };
      assert.equal(state.finished(state.press(id, true, 'photos')!, r, boxes), null, `${id}, ${filament}`);
      assert.equal(state.line, `${PHOTO_TONE_SAME} ${id === 'mona-lisa-nightlight' ? 'It favored 1 face.' : 'It found no face.'}`);
    }
  }
  // TQ-05's Moon with the Sunlu profile in Node: the preset's values in force, Auto tone pressed, and nothing changes.
  const moon = PRESET_PICTURES.find((x) => x.id === 'moon')!;
  const image = decodePng(new Uint8Array(await readFile(`inputs/${moon.input}/${moon.file}`)), inflateSync);
  const r = autoTone([image], { ...settings, profile: filaments.sunlu, brightness: 0, contrast: 0.1, gamma: 0.38 }, finder);
  assert.deepEqual([r.brightness, r.contrast, r.gamma, r.gain], [0, 0.1, 0.38, 0]);
  const state = new AutoToneState();
  assert.equal(state.finished(state.press('the Moon', true)!, r), null);
  assert.equal(state.line, `${AUTO_TONE_SAME} It found no face.`);
});

// ---- TQ-02: the rules of TP-02 to TP-04 and TP-07 after every order of changes.

/** The filaments the changes choose: the generic white, the library's Sunlu entry, a saved copy of it, and a third one. */
type Filament = 'generic' | 'sunlu' | 'copy' | 'other';
const SPECS: Record<Filament, ProfileSpec> = {
  generic: GENERIC_WHITE,
  sunlu: LIBRARY_SUNLU,
  copy: { kind: 'stored', name: 'My Sunlu', points: [...LIBRARY_SUNLU.points].reverse() },
  other: { kind: 'stored', name: 'Other white', points: [[0.4, 0.8], [2.4, 0.4], [4.8, 0.15]] },
};
type Change =
  | { kind: 'shape'; to: ProjectShape }
  | { kind: 'choose'; choice: PresetChoice }
  | { kind: 'own' }
  /** A project, with its own shape, tone and profile. */
  | { kind: 'project'; shape: ProjectShape; tone: PresetTone; filament: Filament }
  /** Another filament chosen, by any of the page's ways (C-10, SF-16, LB-30). */
  | { kind: 'filament'; to: Filament }
  /** The user sets one of the four. */
  | { kind: 'set'; key: keyof PresetTone; to: string }
  /** Reset tone (FC-03): slice 1's defaults and the generic white. */
  | { kind: 'reset' }
  | { kind: 'arrives' }
  | { kind: 'fails' };

const DEFAULTS: PresetTone = { curve: 'linear', brightness: '0', contrast: '0', gamma: '1' };
const MAP: MapSettings = { photoKind: 'disc', facingAngle: '0', faceTilt: '90', photoTurn: '0' };

/** The page as far as these go, doing with the rules' answers what web/main.ts does. */
interface Page {
  shape: ProjectShape;
  presets: PresetState;
  kept: PresetToneKept | null;
  /** toneFilamentWas. */
  was: ToneFilament;
  /** curveDefaultWas. */
  curveWas: string;
  photo: string | null;
  filament: Filament;
  tone: PresetTone;
}
/** toneChanged: followFilament for TP-04, then followCurve for DC-03 and DC-04. */
function followed(p: Page): Page {
  const now = toneFilament(SPECS[p.filament]);
  const kept = toneForFilament(p.kept, p.was, now, p.tone);
  const q = kept === null ? { ...p, was: now } : { ...p, was: now, kept, tone: { ...kept.set } };
  const curveNow = defaultCurve(SPECS[q.filament]);
  const f = curveFollows(q.tone.curve, q.curveWas as ReturnType<typeof defaultCurve>, curveNow, q.kept);
  return { ...q, curveWas: curveNow, kept: f.kept, tone: { ...q.tone, curve: f.curve } };
}
/** presetToneEnded: TP-07, wherever a preset can end. */
function toneEnded(p: Page): Page {
  const ended = toneBack(p.kept, p.presets.inForce, p.tone);
  return ended === null ? p : { ...p, kept: null, tone: { ...p.tone, ...ended.back } };
}
function pageAct(p: Page, c: Change): Page {
  switch (c.kind) {
    case 'shape': return { ...p, shape: c.to, presets: presetForShape(p.presets, c.to) };
    // presetChosen: the state changes, then the tone of the preset that ended goes back.
    case 'choose': return toneEnded({ ...p, presets: choosePreset(p.presets, p.shape, c.choice), photo: clearsPhoto(p.presets, p.shape, c.choice) ? null : p.photo });
    case 'own': return toneEnded({ ...p, presets: NO_PRESET, photo: 'cat.png' });
    // applyProject: the preset ends, its tone goes back, and then the project's own values come.
    case 'project': return followed({ ...toneEnded({ ...p, presets: NO_PRESET }), shape: c.shape, photo: 'saved.png', tone: { ...c.tone }, filament: c.filament, curveWas: defaultCurve(SPECS[c.filament]) });
    case 'filament': return followed({ ...p, filament: c.to });
    case 'set': return followed({ ...p, tone: { ...p.tone, [c.key]: c.to } });
    case 'reset': return followed({ ...p, tone: { ...DEFAULTS }, filament: 'generic' });
    case 'arrives': {
      // loadPreset: the picture is there, and then the tone is set, if it is to be.
      const picture = p.presets.loading!;
      const page = { ...p, presets: pictureArrived(p.presets, '1', MAP), photo: picture.file };
      const kept = toneOnArrival(p.kept, page.presets, picture, toneFilament(SPECS[p.filament]), p.tone);
      return kept === null ? page : followed({ ...page, kept, tone: { ...kept.set } });
    }
    case 'fails': return toneEnded({ ...p, presets: photoStays(p.presets) });
  }
}

/** What the rules say of the page, in their own terms: MP-04, MP-05 and GW-06 for the photo, TP-02 to TP-07 for the tone. */
interface Expected {
  shape: ProjectShape;
  inForce: Exclude<PresetChoice, 'photo'> | null;
  photo: string | null;
  /** A preset loaded that photo, so Your photo clears it. */
  presets: boolean;
  wait: string | null;
  filament: Filament;
  tone: PresetTone;
  /** TP-03: the four as they read when the preset set them, what it set last (TP-04), and whose values. */
  kept: { before: PresetTone; set: PresetTone; picture: string } | null;
}
const NIGHTLIGHT = 'mona-lisa-nightlight.png', COLOR = 'mona-lisa-color.png';
const FILES: Readonly<Record<string, Partial<Record<ProjectShape, string>>>> = {
  'great-wave': { cylinder: 'great-wave-cylinder.png' },
  'mona-lisa': { nightlight: NIGHTLIGHT, colour: COLOR },
  moon: { dome: 'moon.png' },
  earth: { dome: 'earth.png' },
};
const pictureOf = (preset: string | null, shape: ProjectShape): string | undefined => (preset === null ? undefined : FILES[preset]?.[shape]);
/** TP-02, TP-05: the pictures that carry a tone, by file, with the values from TP-05's own words. */
const TONED: Readonly<Record<string, string>> = { [NIGHTLIGHT]: 'Mona Lisa (nightlight shade)', 'great-wave-cylinder.png': 'The Great Wave', 'moon.png': 'Moon', 'earth.png': 'Earth' };
function tp05(name: string, filament: Filament): PresetTone {
  const row = TP05.find((r) => r.startsWith(`${name}: `))!;
  const [generic, sunlu] = row.slice(name.length + 2, -1).split('; ');
  const values = (filament === 'sunlu' || filament === 'copy') && sunlu !== 'the same' ? sunlu : generic;
  const [brightness, contrast, gamma] = values.split(', ').map((v) => v.replace('−', '-'));
  return { curve: 'perceptual', brightness, contrast, gamma };
}
const isOfPreset = (e: Expected) => e.inForce !== null && e.presets && SHAPE_NAMES.some((shape) => pictureOf(e.inForce, shape) === e.photo);
const otherPicture = (e: Expected) => e.inForce === 'mona-lisa' && isOfPreset(e) && ((e.shape === 'nightlight' && e.photo === COLOR) || (e.shape === 'colour' && e.photo === NIGHTLIGHT));
/** TP-04, TP-07: whether one of the four reads what the preset set: the curve by its choice, a number by its value. */
const readsAsSet = (key: keyof PresetTone, reads: string, set: string) => (key === 'curve' ? reads === set : Number(reads) === Number(set));
const KEYS = ['curve', 'brightness', 'contrast', 'gamma'] as const;
/** TP-07: the preset ends; each of the four that still reads what it set goes back to what was kept. */
function ended(e: Expected): Expected {
  const kept = e.kept;
  const tone = { ...e.tone };
  if (kept) for (const key of KEYS) if (readsAsSet(key, e.tone[key], kept.set[key])) tone[key] = kept.before[key];
  return { ...e, inForce: null, wait: null, tone, kept: null };
}
function rulesFollow(e: Expected, c: Change): Expected {
  switch (c.kind) {
    case 'shape': {
      // A change of shape does not end a preset (MP-04); the photo stays, but for the Mona Lisa's two pictures (MP-05).
      const now = { ...e, shape: c.to };
      if (otherPicture(now)) return { ...now, wait: pictureOf('mona-lisa', c.to)! };
      if (isOfPreset(e)) return { ...now, wait: null };
      return { ...now, wait: pictureOf(e.inForce, c.to) ?? e.wait };
    }
    case 'choose':
      if (c.choice === 'photo') return { ...ended(e), photo: e.presets ? null : e.photo, presets: false };
      return { ...ended(e), inForce: c.choice, wait: pictureOf(c.choice, e.shape)! };
    case 'own': return { ...ended(e), photo: 'cat.png', presets: false };
    // TP-07: opening a project ends the preset before the project's own settings are set.
    case 'project': return { ...ended(e), shape: c.shape, photo: 'saved.png', presets: false, tone: { ...c.tone }, filament: c.filament };
    case 'filament': return curveRules(filamentRules(e, c.to), e.filament);
    case 'set': return { ...e, tone: { ...e.tone, [c.key]: c.to } };
    // Reset tone does what it does now (TP-01, DC-05): the four then read the defaults, so the filament it changes moves
    // none of them; what is kept for a preset's end follows it as any change of filament (DC-04).
    case 'reset': return curveRules({ ...e, tone: { ...DEFAULTS }, filament: 'generic' }, e.filament);
    case 'arrives': {
      // TP-02, TP-03: the preset's picture becomes the photo; a white shape's preset sets the four for the filament in
      // use, once while it is in force, and keeps what was there.
      const picture = e.wait!;
      const sets = picture in TONED && e.kept === null;
      const set = sets ? tp05(TONED[picture], e.filament) : null;
      return { ...e, photo: picture, presets: true, wait: null, tone: set ?? e.tone, kept: set ? { before: e.tone, set, picture: TONED[picture] } : e.kept };
    }
    // MP-02: it cannot be loaded: the preset ends, and the photo that was there stays.
    case 'fails': return { ...ended(e), presets: false };
  }
}
/**
 * TP-04: while the preset is in force, if the four still read what it set for the filament before, they take its values
 * for the new filament. Where it never set the values for the filament before, because the user had changed one when
 * that filament came, they stay (reading 2 of preset tone v1.0).
 */
function filamentRules(e: Expected, to: Filament): Expected {
  const now = { ...e, filament: to };
  const kept = e.kept;
  if (kept === null || !KEYS.every((key) => readsAsSet(key, e.tone[key], kept.set[key]))) return now;
  if (!KEYS.every((key) => readsAsSet(key, kept.set[key], tp05(kept.picture, e.filament)[key]))) return now;
  const set = tp05(kept.picture, to);
  return { ...now, tone: set, kept: { ...kept, set } };
}
/** DC-01: Linear with the generic white, Perceptual with any other filament. */
const defaultOf = (f: Filament) => (f === 'generic' ? 'linear' : 'perceptual');
/**
 * DC-03, DC-04: after the filament has changed from `from`, a curve that reads its default takes the new one's; one the
 * user chose stays. With a preset in force that set the tone, the curve kept for its end follows so, and the curve shown
 * only if it no longer reads what the preset set (reading 1 of default curve v1.0).
 */
function curveRules(e: Expected, from: Filament): Expected {
  const follow = (curve: string) => (curve === defaultOf(from) ? defaultOf(e.filament) : curve);
  if (e.kept === null) return { ...e, tone: { ...e.tone, curve: follow(e.tone.curve) } };
  const shown = e.tone.curve === e.kept.set.curve ? e.tone.curve : follow(e.tone.curve);
  return { ...e, tone: { ...e.tone, curve: shown }, kept: { ...e.kept, before: { ...e.kept.before, curve: follow(e.kept.before.curve) } } };
}
const reads = (e: Expected, shape: ProjectShape): PresetChoice => (pictureOf(e.inForce, shape) ? e.inForce! : 'photo');
function possible(e: Expected, c: Change): boolean {
  switch (c.kind) {
    case 'shape': return c.to !== e.shape;
    case 'arrives':
    case 'fails': return e.wait !== null;
    case 'filament': return c.to !== e.filament;
    case 'set': return e.tone[c.key] !== c.to;
    case 'choose': return (c.choice === 'photo' || pictureOf(c.choice, e.shape) !== undefined) && reads(e, e.shape) !== c.choice;
    default: return true;
  }
}
/** The four by value, as the rules compare them. */
const canon = (t: PresetTone | undefined | null) => t && [t.curve, Number(t.brightness), Number(t.contrast), Number(t.gamma)].join(' ');
/** TQ-02's pass: what every Preset choice shows, the photo, the filament, what the four read, and what is kept. */
function agrees(page: Page, e: Expected, where: () => string): void {
  const is = {
    shape: page.shape, photo: page.photo, reads: SHAPE_NAMES.map((shape) => shownPreset(page.presets, shape)).join(), wait: page.presets.loading?.file ?? null,
    held: replacesPicture(page.presets), filament: page.filament, tone: canon(page.tone), before: canon(page.kept?.before), set: canon(page.kept?.set),
  };
  const held = otherPicture(e);
  const said: typeof is = {
    shape: e.shape, photo: e.photo, reads: SHAPE_NAMES.map((shape) => reads(e, shape)).join(), wait: held ? pictureOf('mona-lisa', e.shape)! : e.wait,
    held, filament: e.filament, tone: canon(e.tone), before: canon(e.kept?.before), set: canon(e.kept?.set),
  };
  if ((Object.keys(is) as (keyof typeof is)[]).some((key) => is[key] !== said[key])) assert.deepEqual(is, said, where());
}
const named = (c: Change): string => Object.values(c).map((v) => (typeof v === 'object' ? Object.values(v).join('/') : v)).join(' ');

const MOON_GENERIC: PresetTone = { curve: 'perceptual', brightness: '0', contrast: '0.1', gamma: '0.35' };
const CHANGES: readonly Change[] = [
  ...SHAPE_NAMES.map((shape): Change => ({ kind: 'shape', to: shape })),
  ...(['photo', 'great-wave', 'mona-lisa', 'moon', 'earth'] as const).map((choice): Change => ({ kind: 'choose', choice })),
  { kind: 'own' },
  // A project with tone values of its own, and one that holds what the Moon sets: either way its own stand.
  { kind: 'project', shape: 'dome', tone: { curve: 'linear', brightness: '0.2', contrast: '0.1', gamma: '1.5' }, filament: 'generic' },
  { kind: 'project', shape: 'nightlight', tone: MOON_GENERIC, filament: 'sunlu' },
  ...(['generic', 'sunlu', 'copy', 'other'] as const).map((to): Change => ({ kind: 'filament', to })),
  // The user's own values: another, and what a preset sets written another way.
  ...([['curve', 'linear'], ['curve', 'perceptual'], ['brightness', '0.3'], ['gamma', '0.350'], ['gamma', '1.070']] as const).map(([key, to]): Change => ({ kind: 'set', key, to })),
  { kind: 'reset' },
];
const PAGE: Page = { shape: 'dome', presets: NO_PRESET, kept: null, was: 'generic', curveWas: 'linear', photo: null, filament: 'generic', tone: DEFAULTS };
const RULES: Expected = { shape: 'dome', inForce: null, photo: null, presets: false, wait: null, filament: 'generic', tone: DEFAULTS, kept: null };

test('TQ-02: every order of three changes, from each shape and with each filament, each picture coming, failing or still on its way: what the four read and what is kept, with what every Preset choice shows and the photo', () => {
  const kinds = new Set<string>();
  let orders = 0;
  const every = (page: Page, e: Expected, path: string[], left: number): void => {
    if (left === 0) {
      orders++;
      return;
    }
    for (const c of CHANGES) {
      if (!possible(e, c)) continue;
      kinds.add(c.kind);
      const next = pageAct(page, c), said = rulesFollow(e, c), then = [...path, named(c)];
      agrees(next, said, () => then.join(' → '));
      every(next, said, then, left - 1);
      // A change that calls for a picture: it also comes, or cannot be loaded, before the next change.
      if (said.wait === null || (c.kind !== 'choose' && said.wait === e.wait)) continue;
      for (const kind of ['arrives', 'fails'] as const) {
        kinds.add(kind);
        const come = pageAct(next, { kind }), so = rulesFollow(said, { kind }), all = [...then, kind];
        agrees(come, so, () => all.join(' → '));
        every(come, so, all, left - 1);
      }
    }
  };
  for (const shape of SHAPE_NAMES) {
    for (const filament of ['generic', 'sunlu'] as const) {
      const was = toneFilament(SPECS[filament]);
      // DC-02: the page opens with the default curve for the filament in use.
      const curve = defaultCurve(SPECS[filament]), tone = { ...DEFAULTS, curve };
      every({ ...PAGE, shape, filament, was, curveWas: curve, tone }, { ...RULES, shape, filament, tone }, [`the ${shape} with ${filament}`], 3);
    }
  }
  assert.ok(orders > 40000, `${orders} orders`);
  assert.deepEqual([...kinds].sort(), ['arrives', 'choose', 'fails', 'filament', 'own', 'project', 'reset', 'set', 'shape']);
});

test('TQ-02: the same after every order of changes, whatever its length: every state the changes reach, and every change from each', () => {
  interface State {
    page: Page;
    e: Expected;
    from: State | null;
    by: string;
  }
  const pathTo = (state: State): string => (state.from === null ? state.by : `${pathTo(state.from)} → ${state.by}`);
  const changes: readonly Change[] = [...CHANGES, { kind: 'arrives' }, { kind: 'fails' }];
  const queue: State[] = [{ page: PAGE, e: RULES, from: null, by: 'as the page opens' }];
  const seen = new Set<string>();
  let made = 0;
  for (const state of queue) {
    agrees(state.page, state.e, () => pathTo(state));
    for (const c of changes) {
      if (!possible(state.e, c)) continue;
      made++;
      const page = pageAct(state.page, c), e = rulesFollow(state.e, c);
      const { there, loading, inForce } = page.presets;
      const key = JSON.stringify([there?.id, loading?.id, inForce, page.kept, page.was, page.shape, page.photo, page.filament, page.tone, e.presets, e.wait, e.kept]);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ page, e, from: state, by: named(c) });
    }
  }
  assert.ok(seen.size > 5000 && made > 50000, `${seen.size} states, ${made} changes`);
});

type Step = Change | 'loads';
const pageAfter = (...steps: readonly Step[]): Page => steps.reduce<Page>((p, s) => pageAct(p, s === 'loads' ? { kind: 'arrives' } : s), PAGE);
const to = (shape: ProjectShape): Change => ({ kind: 'shape', to: shape });
const choose = (choice: PresetChoice): Change => ({ kind: 'choose', choice });
const filament = (f: Filament): Change => ({ kind: 'filament', to: f });
const set = (key: keyof PresetTone, value: string): Change => ({ kind: 'set', key, to: value });
/** The four as the Tone tab shows them. */
const four = (...steps: readonly Step[]): string => {
  const t = pageAfter(...steps).tone;
  return [t.curve, t.brightness, t.contrast, t.gamma].join(' ');
};

test('TP-02 to TP-04, TP-07: the steps the rules give, one by one, and TQ-05\'s order', () => {
  // TP-02: each preset of a white shape, chosen with each filament, and with a third one, which takes the generic white's.
  const shapes: Record<string, [ProjectShape, PresetChoice]> = {
    'mona-lisa-nightlight': ['nightlight', 'mona-lisa'], 'great-wave': ['cylinder', 'great-wave'],
    ...Object.fromEntries(PRESET_PICTURES.filter((p) => p.shape === 'dome').map((p) => [p.id, ['dome', p.preset] as [ProjectShape, PresetChoice]])),
  };
  for (const [id, [shape, preset]] of Object.entries(shapes)) {
    for (const f of ['generic', 'sunlu', 'copy', 'other'] as const) {
      const t = pageAfter(filament(f), to(shape), choose(preset), 'loads').tone;
      const values = PRESET_TONES[id][f === 'copy' || f === 'sunlu' ? 'sunlu' : 'generic'];
      assert.deepEqual([t.curve, Number(t.brightness), Number(t.contrast), Number(t.gamma)], ['perceptual', ...values], `${id} with ${f}`);
    }
  }
  // The Mona Lisa on the color panel sets none; on the nightlight shade, its picture there sets them once it comes.
  assert.equal(four(to('colour'), choose('mona-lisa'), 'loads'), 'linear 0 0 1');
  assert.equal(four(to('colour'), choose('mona-lisa'), 'loads', to('nightlight'), 'loads'), 'perceptual -0.02 0.15 1.07');
  // TQ-05: with the Sunlu profile in use, the Great Wave: Perceptual and its values; the generic white chosen, then the
  // Sunlu profile again; Your photo: the values from before the preset. DC-03: the Sunlu profile coming moves the
  // default curve, Linear, to its own, Perceptual, which is what comes back at the end while it is in use (DC-04).
  const wave = [filament('sunlu'), to('cylinder'), choose('great-wave'), 'loads'] as const;
  assert.equal(four(...wave), 'perceptual -0.2 0.1 0.62');
  const moon = [filament('sunlu'), choose('moon'), 'loads'] as const;
  assert.equal(four(...moon), 'perceptual 0 0.1 0.38');
  assert.equal(four(...moon, filament('generic')), 'perceptual 0 0.1 0.35');
  assert.equal(four(...moon, filament('generic'), filament('copy')), 'perceptual 0 0.1 0.38');
  assert.equal(four(...moon, filament('generic'), filament('sunlu'), choose('photo')), 'perceptual 0 0 1');
  assert.equal(four(set('brightness', '0.3'), set('gamma', '1.320'), ...moon, filament('other'), choose('photo')), 'perceptual 0.3 0 1.320');
  // TP-04: a value the user changed meanwhile holds all four where they are; what was kept does not change.
  assert.equal(four(...moon, set('gamma', '0.5'), filament('generic')), 'perceptual 0 0.1 0.5');
  assert.equal(four(...moon, set('gamma', '0.5'), filament('generic'), choose('photo')), 'linear 0 0 0.5');
  // Written another way, a value still reads what the preset set.
  assert.equal(four(...moon, set('gamma', '0.380'), filament('generic')), 'perceptual 0 0.1 0.35');
  // TP-03: set once while in force; a value chosen meanwhile lasts, also after a change of shape and back.
  assert.equal(four(to('nightlight'), choose('mona-lisa'), 'loads', set('gamma', '1.5'), to('colour'), 'loads', to('nightlight'), 'loads'), 'perceptual -0.02 0.15 1.5');
  assert.equal(four(...wave, set('curve', 'linear'), to('dome'), to('cylinder')), 'linear -0.2 0.1 0.62');
  // TP-07: each way of MP-04 ends it. Another preset: the Moon's go back, and Earth's come, keeping what was there before the Moon.
  assert.equal(four(set('brightness', '0.3'), ...moon, choose('earth')), 'perceptual 0.3 0 1');
  assert.equal(four(set('brightness', '0.3'), ...moon, choose('earth'), 'loads'), 'perceptual -0.18 0.1 2.46');
  assert.equal(four(set('brightness', '0.3'), ...moon, choose('earth'), 'loads', choose('photo')), 'perceptual 0.3 0 1');
  // A photo of the user's own; a picture that could not be loaded, whose preset never set any.
  assert.equal(four(set('contrast', '0.2'), ...moon, { kind: 'own' }), 'perceptual 0 0.2 1');
  assert.equal(four(...moon, choose('earth'), { kind: 'fails' }), 'perceptual 0 0 1');
  assert.equal(pageAfter(...moon, choose('earth'), { kind: 'fails' }).photo, 'moon.png');
  // A project ends it first, so the project's own values stand, also when they read what the preset set.
  const project: Change = { kind: 'project', shape: 'dome', tone: MOON_GENERIC, filament: 'generic' };
  assert.equal(four(filament('other'), choose('moon'), 'loads', project), 'perceptual 0 0.1 0.35');
  assert.equal(four(filament('other'), choose('moon'), 'loads', project, choose('moon'), 'loads', choose('photo')), 'perceptual 0 0.1 0.35');
  // The Mona Lisa ends with its picture for the other shape, when that cannot be loaded (MP-05).
  assert.equal(four(to('nightlight'), choose('mona-lisa'), 'loads', to('colour'), { kind: 'fails' }), 'linear 0 0 1');
  // Reset tone while it is in force: the defaults and the generic white, which moves none of the four; at the end, a
  // value that still reads what the preset set goes back, and the rest stay.
  assert.equal(four(...moon, { kind: 'reset' }), 'linear 0 0 1');
  assert.equal(four(set('brightness', '0.3'), ...moon, { kind: 'reset' }, choose('photo')), 'linear 0.3 0 1');
  // Chosen again after it has ended, it starts afresh: what is there then is what goes back.
  assert.equal(four(...moon, choose('photo'), set('gamma', '2'), choose('moon'), 'loads', choose('photo')), 'perceptual 0 0 2');
});

test('DD-01: the default curve, DC-01 to DC-05, step by step: every way of a change of filament, with the curve at its default and at each other choice; a preset in force and its end; a project; Reset tone', () => {
  // DC-03: from the generic white to another filament and back, at the default; between two others.
  assert.equal(four(filament('sunlu')), 'perceptual 0 0 1');
  assert.equal(four(filament('sunlu'), filament('generic')), 'linear 0 0 1');
  assert.equal(four(filament('other'), filament('copy'), filament('sunlu')), 'perceptual 0 0 1');
  // A curve the user chose stays: Transmission each way, Linear with another filament, Perceptual with the generic white.
  assert.equal(four(set('curve', 'transmission'), filament('sunlu'), filament('generic')), 'transmission 0 0 1');
  assert.equal(four(filament('sunlu'), set('curve', 'linear'), filament('generic'), filament('other')), 'perceptual 0 0 1');
  assert.equal(four(filament('sunlu'), set('curve', 'linear'), filament('generic')), 'linear 0 0 1');
  assert.equal(four(filament('sunlu'), set('curve', 'linear'), filament('copy')), 'linear 0 0 1');
  assert.equal(four(set('curve', 'perceptual'), filament('sunlu')), 'perceptual 0 0 1');
  // Perceptual chosen with the generic white is then the new filament's default, which goes with it as it goes.
  assert.equal(four(set('curve', 'perceptual'), filament('sunlu'), filament('generic')), 'linear 0 0 1');
  // DC-04: a preset in force stays on Perceptual whatever the filament; the curve kept for its end follows, so what
  // comes back is the default for the filament then in use, or the curve the user chose before the preset.
  const wave = [to('cylinder'), choose('great-wave'), 'loads'] as const;
  assert.equal(four(...wave, filament('sunlu')), 'perceptual -0.2 0.1 0.62');
  assert.equal(four(...wave, filament('sunlu'), choose('photo')), 'perceptual 0 0 1');
  assert.equal(four(...wave, filament('sunlu'), filament('generic'), choose('photo')), 'linear 0 0 1');
  assert.equal(four(filament('sunlu'), ...wave, filament('generic'), choose('photo')), 'linear 0 0 1');
  assert.equal(four(set('curve', 'transmission'), ...wave, filament('sunlu'), choose('photo')), 'transmission 0 0 1');
  // A curve the user changed while the preset is in force follows as any other, and stays at the end.
  assert.equal(four(...wave, set('curve', 'linear'), filament('sunlu')), 'perceptual -0.2 0.1 0.62');
  assert.equal(four(...wave, set('curve', 'transmission'), filament('sunlu'), choose('photo')), 'transmission 0 0 1');
  // DC-05: a project's own curve stands, whatever filament it brings; a change of filament after it follows as before.
  const linear: Change = { kind: 'project', shape: 'dome', tone: DEFAULTS, filament: 'sunlu' };
  assert.equal(four(linear), 'linear 0 0 1');
  assert.equal(four(linear, filament('generic')), 'linear 0 0 1');
  assert.equal(four(linear, filament('generic'), filament('sunlu')), 'perceptual 0 0 1');
  assert.equal(four(filament('sunlu'), { kind: 'project', shape: 'dome', tone: MOON_GENERIC, filament: 'generic' }), 'perceptual 0 0.1 0.35');
  // Reset tone: the generic white, and with it Linear.
  assert.equal(four(filament('sunlu'), { kind: 'reset' }), 'linear 0 0 1');
  assert.equal(four(filament('sunlu'), set('curve', 'transmission'), { kind: 'reset' }), 'linear 0 0 1');
});

// ---- TQ-03: the browser's storage before and after the page opens.

/** A stand-in for the browser's local storage. */
class Storage implements KeyValueStore {
  readonly items = new Map<string, string>();
  writes = 0;
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.writes++;
    this.items.set(key, String(value));
  }
}

test('TQ-03, TP-01: tone values an earlier version kept are gone once the page opens, which opens with the defaults; the saved profiles and the profile in use are still there', () => {
  const store = new Storage();
  const profile: StoredProfileSpec = { kind: 'stored', name: 'PLA white', measured: '2026-12-05', points: [[0.4, 0.81], [0.8, 0.66], [1.6, 0.43]] };
  saveProfiles(store, [profile]);
  const earlier = { tMin: '1.2', tMax: '4.5', brightness: '0.2', contrast: '-0.3', gamma: '1.6', polarity: 'negative', curve: 'perceptual', profile: 'PLA white' };
  store.items.set(TONE_KEY, JSON.stringify(earlier));
  const profiles = store.items.get('lithophun.profiles.v1');
  // The page opens: what web/main.ts does first, then its saved profiles.
  assert.equal(forgetToneValues(store), true);
  assert.equal(store.items.get(TONE_KEY), '{"profile":"PLA white"}');
  assert.equal(store.items.get('lithophun.profiles.v1'), profiles);
  const filaments = new SavedFilaments(store);
  assert.equal(filaments.used, 'PLA white');
  assert.deepEqual(loadProfiles(store), [profile]);
  // DC-02: with a profile of one's own in use, the curve's default is Perceptual.
  assert.deepEqual({ ...TONE_FIELD_DEFAULTS, curve: defaultCurve(filaments.white()), profile: filaments.used }, { tMin: '0.8', tMax: '3', brightness: '0', contrast: '0', gamma: '1', polarity: 'positive', curve: 'perceptual', profile: 'PLA white' });
  // Opened again: there is nothing more to remove, and nothing is written.
  const writes = store.writes;
  assert.equal(forgetToneValues(store), false);
  assert.equal(store.writes, writes);
  // A change in the Tone tab keeps the profile in use, and only that.
  saveProfileInUse(store, null);
  assert.equal(store.items.get(TONE_KEY), '{"profile":null}');
  assert.equal(loadProfileInUse(store), null);
  // With the generic white, nothing kept, junk, or storage that fails, the page still opens.
  const fresh = new Storage();
  assert.equal(forgetToneValues(fresh), false);
  assert.equal(fresh.items.size, 0);
  const junk = new Storage();
  junk.items.set(TONE_KEY, '{"curve": "wavy"');
  assert.equal(forgetToneValues(junk), true);
  assert.equal(junk.items.get(TONE_KEY), '{"profile":null}');
  const gone = new Storage();
  gone.items.set(TONE_KEY, JSON.stringify({ ...earlier, profile: 'Deleted since' }));
  assert.equal(forgetToneValues(gone), true);
  assert.equal(new SavedFilaments(gone).used, null, 'a profile no longer saved gives way to the generic white');
  const broken: KeyValueStore = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.equal(forgetToneValues(broken), false);
  assert.equal(loadProfileInUse(broken), null);
  assert.equal(forgetToneValues(null), false);
});

test('TP-01: the page\'s code: the tone values are removed before anything is read, never read, and the Tone section opens with its defaults and the profile in use', async () => {
  const at = (needle: string) => {
    const k = main.indexOf(needle);
    assert.ok(k >= 0, needle);
    return k;
  };
  assert.ok(at('forgetToneValues(store);') < at('const filaments = new SavedFilaments(store);'));
  assert.ok(main.includes('applyToneFields({ ...TONE_FIELD_DEFAULTS, curve: defaultCurve(filaments.white()), profile: filaments.used });'));
  assert.equal(main.match(/saveProfileInUse\(/g)?.length, 1, 'only toneChanged writes it');
  // No code but the store's own reads or writes the key, and the old way of keeping the values is gone.
  for (const file of ['web/main.ts', 'web/saved-filaments.ts', 'web/calibration.ts', 'src/saved-profiles.ts', 'src/saved-section.ts', 'src/how-it-works.ts']) {
    assert.doesNotMatch(await text(file), /TONE_KEY|lithophun\.tone|loadTone|saveTone/, file);
  }
});

// ---- The page's code, as the rules have it.

test('TP-02 to TP-07: the page\'s code: the tone is set where a preset\'s picture arrives, follows the filament in every change of the Tone section, and goes back wherever a preset can end', () => {
  const body = (name: string) => {
    const start = main.indexOf(`function ${name}(`);
    assert.ok(start >= 0, name);
    return main.slice(start, main.indexOf('\n}\n', start));
  };
  // TP-02, TP-03: after the picture is there and the cylinder's settings are kept, before the photo is used.
  assert.match(body('loadPreset'), /setPresets\(keptSettings\(presets, settings, before\)\);(?:\s*\/\/[^\n]*)*\s*const tone = toneOnArrival\(toneKept, presets, preset, toneFilament\(filaments\.white\(\)\), toneReads\(\)\);\s*if \(tone !== null\) \{\s*toneKept = tone;\s*setTone\(tone\.set\);\s*\}[^]*usePhoto\(presetPhoto, preset\.id\);/);
  // Only the four: the curve and the three boxes, with their sliders; polarity, t_min and t_max stay (TP-02).
  assert.match(body('setTone'), /if \(values\.curve !== undefined\) setChoice\('tone-curve', values\.curve\);\s*for \(const id of TONE_VALUE_IDS\) \{\s*const value = values\[id\];\s*if \(value !== undefined\) setBox\(id, value\);\s*\}\s*toneChanged\(\);/);
  assert.match(main, /const toneReads = \(\): PresetTone => \(\{\s*curve: choice\('tone-curve'\),\s*brightness: \$<HTMLInputElement>\('brightness'\)\.value,\s*contrast: \$<HTMLInputElement>\('contrast'\)\.value,\s*gamma: \$<HTMLInputElement>\('gamma'\)\.value,\s*\}\);/);
  // TP-04: every change of the Tone section, the profile in use among them (changeFilaments, Reset tone), comes here.
  assert.match(body('toneChanged'), /saveProfileInUse\(store, filaments\.used\);\s*showToneNotes\(\);\s*followFilament\(\);/);
  assert.match(main, /function changeFilaments<T>\(work: \(\) => T\): T \{[^]*?if \(whiteNow !== white\) toneChanged\(\);/);
  assert.match(body('resetTone'), /applyToneFields\(\{ \.\.\.TONE_FIELD_DEFAULTS \}\);\s*toneChanged\(\);/);
  assert.match(body('followFilament'), /const before = toneFilamentWas;\s*toneFilamentWas = toneFilament\(filaments\.white\(\)\);\s*const kept = toneForFilament\(toneKept, before, toneFilamentWas, toneReads\(\)\);/);
  // TP-07: right after each change of the presets' state that can end one, before anything else is set.
  assert.match(body('presetChosen'), /setPresets\(choosePreset\(presets, kind, chosen\)\);\s*showPreset\(\);(?:\s*\/\/[^\n]*)*\s*const toneWent = presetToneEnded\(\);\s*if \(clear\) clearPhoto\(\);\s*else if \(toneWent\) geometryChanged\('choice'\);/);
  assert.match(body('applyProject'), /endPreset\(\);\s*presetToneEnded\(\);[^\n]*\n\s*const added = filaments\.place\(project\);/);
  assert.match(main, /endPreset\(\); \/\/ DM-81\s*usePhoto\(file\);\s*presetToneEnded\(\);/);
  assert.match(body('loadPreset'), /if \(held\) \{[^}]*presetToneEnded\(\);\s*holdPhoto\(\);\s*geometryChanged\('choice'\);\s*\} else if \(presetToneEnded\(\)\) geometryChanged\('choice'\);/);
  // Every change of the presets' state that can end one: choosePreset in presetChosen, and endPreset in its three places.
  assert.equal(main.match(/setPresets\(choosePreset\(/g)?.length, 1);
  assert.equal(main.match(/\bendPreset\(/g)?.length, 4, 'the function and its three calls');
  assert.equal(main.match(/presetToneEnded\(\)/g)?.length, 6, 'the function and its five calls');
  // What is kept is set in these places only.
  // DC-04: and where the curve kept for the preset's end follows a change of filament.
  assert.equal(main.match(/\btoneKept = /g)?.length, 4);
});
