// The Mona Lisa as a preset of the nightlight shade and the color panel, and
// what the presets of every shape set and put back (MP-01 to MP-11). MA-03 runs
// here, with MA-01 and MA-07 as far as the site's files and the read-me show
// them, and what the page's files show of MA-04, MA-06, MA-09 and MA-10, which
// need a browser, as MA-05 does, and are run by hand. MA-02 is in
// test/picture-preset-files.test.ts, and the order in which the page's worker
// reads its photos in test/worker-photos.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

import {
  choosePreset, clearsPhoto, loadingText, mapSettingsBack, MONA_LISA, NO_PRESET, notLoadedText, photoStays, pictureArrived, presetForShape, PRESET_PICTURES, presetPicture,
  replacesPicture, saturationBack, settingsOnArrival, shownPreset, type MapSettings, type PresetChoice, type PresetState,
} from '../src/picture-presets.js';
import { BODY_PRESETS } from '../src/dome-preset.js';
import { DOME_DEFAULTS } from '../src/dome.js';
import { jobName } from '../src/cylinder.js';
import { keepsPreview, photoKey } from '../src/page-refusals.js';
import { SHAPE_NAMES, tabsFor } from '../src/panel-tabs.js';
import { projectJobName, SHAPE_FIELDS, type ProjectShape } from '../src/project.js';
import { numericSetting } from '../src/ui-settings.js';

interface SiteFiles {
  ASSETS: Record<string, string>;
  licencesHtml(root: string): string;
  assembleSite(root: string, out: string): { name: string; bytes: number; sha256: string }[];
}
const site = (await import(new URL('../../tools/site-files.mjs', import.meta.url).href)) as SiteFiles;
const text = async (path: string) => new TextDecoder().decode(await readFile(path));
const html = await text('web/index.html');
const main = await text('web/main.ts');

/** MP-02, MP-06, written out from the specification, apart from src/picture-presets.ts. */
const NIGHTLIGHT = 'mona-lisa-nightlight.png', COLOR = 'mona-lisa-color.png';
const SPEC = [
  { shape: 'nightlight', file: NIGHTLIGHT, bytes: 1024192, sha256: 'd819252337b5cd13f48e0ee27698f1a23031daad47e359d8e7dabcf3911b91cc', size: [1120, 1420], settings: {}, job: 'mona-lisa-nightlight' },
  { shape: 'colour', file: COLOR, bytes: 4549729, sha256: '31c89d5c244da2e9723f87d64eba62ff487f0ea6b6e6f2b8ca62099ea6e90515', size: [1600, 2338], settings: { saturation: 2 }, job: 'mona-lisa-color-panel' },
] as const;

test('MP-02, MP-06, MA-01: each shape\'s picture is its own file of input P5, by its size and SHA-256, shipped beside the page as it is, and loaded as mona-lisa.png, which names the job', async () => {
  const shipped = site.assembleSite('.', 'build/test-site-mona-lisa');
  const source = await text('inputs/P5/SOURCE.txt');
  assert.deepEqual(MONA_LISA.map((p) => p.shape), SPEC.map((s) => s.shape));
  for (const spec of SPEC) {
    const picture = presetPicture(spec.shape, 'mona-lisa')!;
    assert.deepEqual(
      { file: picture.file, bytes: picture.bytes, sha256: picture.sha256, input: picture.input, photo: picture.photo, settings: { ...picture.settings } },
      { file: spec.file, bytes: spec.bytes, sha256: spec.sha256, input: 'P5', photo: 'mona-lisa.png', settings: spec.settings },
    );
    const png = await readFile(`inputs/P5/${spec.file}`);
    assert.equal(png.length, spec.bytes, spec.file);
    assert.equal(createHash('sha256').update(png).digest('hex'), spec.sha256, spec.file);
    assert.ok(source.includes(`File: ${spec.file}\n  Bytes: ${spec.bytes.toLocaleString('en-US')}\n  SHA-256: ${spec.sha256}\n`), `SOURCE.txt: ${spec.file}`);
    // An 8-bit RGB PNG of its size, with no metadata: its header, its data and its end are all it holds.
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    const kinds = new Set<string>();
    for (let at = 8; at < png.length; at += 12 + view.getUint32(at)) kinds.add(new TextDecoder('latin1').decode(png.subarray(at + 4, at + 8)));
    assert.deepEqual([...kinds], ['IHDR', 'IDAT', 'IEND'], spec.file);
    assert.deepEqual([view.getUint32(16), view.getUint32(20), png[24], png[25]], [...spec.size, 8, 2], spec.file);
    // The site: the same bytes beside the page, under the same name, which is relative to the page and on this site.
    assert.equal(site.ASSETS[spec.file], `inputs/P5/${spec.file}`);
    assert.deepEqual(shipped.filter((f) => f.name === spec.file).map(({ bytes, sha256 }) => ({ bytes, sha256 })), [{ bytes: spec.bytes, sha256: spec.sha256 }], spec.file);
    // EX-11: the job is named from the photo's file name, by the build and by a project (PJ-10).
    assert.equal(jobName(picture.photo, spec.shape === 'colour' ? 'color-panel' : spec.shape), spec.job);
    assert.equal(projectJobName(spec.shape, picture.photo), spec.job);
  }
  // What each setting it changes is on the page: Saturation's own box, at a value its range takes (CO-11).
  const field = SHAPE_FIELDS.colour.find((f) => f.key === 'saturation')!;
  assert.deepEqual([field.kind, field.id], ['number', 'cf-saturation']);
  const { lo, hi } = numericSetting(field.id);
  assert.ok(lo <= 2 && 2 <= hi);
});

test('MP-01, MP-09, GW-01: the presets each shape offers: the dome its bodies as before, the nightlight shade and the color panel the Mona Lisa, the cylinder the Great Wave', () => {
  const offered = Object.fromEntries(SHAPE_NAMES.map((shape) => [shape, PRESET_PICTURES.filter((p) => p.shape === shape).map((p) => p.preset)]));
  assert.deepEqual(offered, { cylinder: ['great-wave'], nightlight: ['mona-lisa'], dome: BODY_PRESETS.map((p) => p.id), colour: ['mona-lisa'] });
  for (const body of BODY_PRESETS) {
    const { id, name, what, input, file, photo, bytes, sha256, settings } = presetPicture('dome', body.id)!;
    assert.deepEqual({ id, name, what, input, file, photo, bytes, sha256, settings }, { id: body.id, name: body.name, what: `${body.name} map`, input: body.input, file: body.file, photo: body.file, bytes: body.bytes, sha256: body.sha256, settings: body.settings });
  }
  for (const shape of SHAPE_NAMES) assert.equal(presetPicture(shape, 'photo'), undefined, `${shape}: Your photo loads nothing`);
  // What the page says of them while they load and when they do not (MP-02), and of the dome's maps as before.
  for (const shape of ['nightlight', 'colour'] as const) {
    const picture = presetPicture(shape, 'mona-lisa')!;
    assert.equal(loadingText(picture), 'Loading the Mona Lisa picture…');
    assert.equal(notLoadedText(picture, 'Failed to fetch'), 'The Mona Lisa picture could not be loaded: Failed to fetch. Choose Mona Lisa to try again.');
  }
  assert.equal(loadingText(presetPicture('dome', 'moon')!), 'Loading the Moon map…');
  assert.equal(notLoadedText(presetPicture('dome', 'moon')!, 'Failed to fetch'), 'The Moon map could not be loaded: Failed to fetch. Choose Moon to try again.');
});

// ---- The page: where the choice is and what it says.

const CREDIT = 'Mona Lisa by Leonardo da Vinci. Photo: Wilfredo Rodríguez (Wilfredor), CC0, via Wikimedia Commons.';
const THICKNESS = 'Best with a maximum thickness of 5 mm, set under Tone.';

test('MP-01, MP-03: the settings of both shapes start with Preset, Your photo and Mona Lisa, in the Start tab under Photo; its credit, and the color panel\'s second line, are hidden until it is chosen; the cylinder offers the Great Wave alone (GW-01), and the Node command none', () => {
  const sectionOf = (id: string) => {
    const at = html.indexOf(`<section id="${id}"`);
    assert.ok(at >= 0, id);
    return html.slice(at, html.indexOf('</section>', at));
  };
  for (const [shape, section, prefix, lines] of [['nightlight', 'nightlight-settings', 'nl', [CREDIT]], ['colour', 'colour-settings', 'cp', [CREDIT, THICKNESS]]] as const) {
    const part = sectionOf(section);
    // UI-24: two options are a row of buttons, labeled Preset, and the section's first setting; Your photo is chosen as the page opens.
    assert.equal(part.search(/<(?:input|select)\b/), part.indexOf(`<input type="radio" name="${prefix}-preset"`), `${shape}: the first setting`);
    assert.match(part, new RegExp(`<span class="label" id="${prefix}-preset-label">Preset</span></div>\\s*<div class="seg" role="radiogroup" aria-labelledby="${prefix}-preset-label">`));
    const options = [...part.matchAll(new RegExp(`<label><input type="radio" name="${prefix}-preset" value="([^"]+)"( checked)? form="choices" autocomplete="off"><span>([^<]+)</span></label>`, 'g'))];
    assert.deepEqual(options.map((m) => [m[1], m[2] !== undefined, m[3]]), [['photo', true, 'Your photo'], ['mona-lisa', false, 'Mona Lisa']], shape);
    const about = new RegExp(`<div id="${prefix}-preset-about" hidden>\\n([\\s\\S]*?)\\n {10}</div>\\n {10}<div id="${prefix}-preset-status" class="hint" aria-live="polite"></div>`).exec(part);
    assert.ok(about, `${shape}: what shows under the choice`);
    assert.deepEqual(about[1].split('\n').map((line) => line.trim()), lines.map((line) => `<div class="hint">${line}</div>`), shape);
    // TB-02: in the Start tab, after Photo, and on no other.
    const tabs = tabsFor('inputs', shape);
    assert.deepEqual(tabs.filter((t) => t.parts.includes(`${prefix}-preset-field`)).map((t) => t.id), ['start']);
    assert.deepEqual(tabs[0].parts, ['project-section', 'shape-section', 'photo-section', `${prefix}-preset-field`], shape);
  }
  // WR-76: while color is held back, the color panel's is in a section that starts hidden, of a shape that cannot be chosen.
  assert.match(html, /<section id="colour-settings" class="block shape" hidden>/);
  assert.deepEqual([...sectionOf('cylinder-settings').matchAll(/name="(\w+-preset)" value="([^"]+)"/g)].map((m) => [m[1], m[2]]), [['cy-preset', 'photo'], ['cy-preset', 'great-wave']]);
  assert.deepEqual(tabsFor('inputs', 'cylinder')[0].parts, ['project-section', 'shape-section', 'photo-section', 'cy-preset-field']);
  const help = spawnSync(process.execPath, ['build/src/cli/lithophun.js', '--help'], { encoding: 'utf8', env: { ...process.env, LITHOPHUN_TEST: 'color' } });
  assert.match(help.stdout + help.stderr, /--saturation N/, 'the help with color on');
  assert.ok(!/preset|mona/i.test(help.stdout + help.stderr), 'the Node command has no preset');
});

// ---- MA-03: one preset in force, whatever the shape, each shape's own picture of it, and what the presets set and put back.

type Change =
  | { kind: 'shape'; to: ProjectShape }
  | { kind: 'choose'; choice: PresetChoice }
  | { kind: 'own' }
  | { kind: 'project'; shape: ProjectShape; saturation?: string; map?: MapSettings }
  /** The user sets Saturation, on the color panel. */
  | { kind: 'saturation'; to: string }
  /** The user sets the photo kind, or an angle, on the dome: by its button, its slider or box, or a drag of the photo. */
  | { kind: 'map'; key: keyof MapSettings; to: string }
  /** The picture on its way arrives, or cannot be loaded. */
  | { kind: 'arrives' }
  | { kind: 'fails' };

const map = (photoKind: string, facingAngle: string, faceTilt: string, photoTurn: string): MapSettings => ({ photoKind, facingAngle, faceTilt, photoTurn });
/** What the dome's photo kind and angles read as the page opens, and in two dome projects. */
const AS_IT_OPENS = map('disc', '0', '90', '0');
const SAVED_MAP = map('map', '33', '-5', '120'), SAVED_DISC = map('disc', '-45', '12.5', '7');
/** DM-96, DM-97: what three of the bodies set, written out from the specification. */
const BODY_MAPS: Readonly<Record<string, MapSettings>> = { moon: map('map', '0', '90', '0'), mars: map('map', '90', '20', '90'), pluto: map('map', '175', '0', '180') };

/** The page as far as presets go, doing with the rules' answers what web/main.ts does with them. Saturation, the photo kind and the angles are what their boxes and buttons read. */
interface Page {
  shape: ProjectShape;
  presets: PresetState;
  photo: string | null;
  saturation: string;
  map: MapSettings;
}
/** The page's one way to change its presets (setPresets): what MP-10 and MP-11 put back goes back as it does. */
const withPresets = (p: Page, presets: PresetState): Page => ({
  ...p,
  presets,
  saturation: saturationBack(p.presets, presets, p.saturation) ?? p.saturation,
  map: mapSettingsBack(p.presets, presets) ?? p.map,
});
function act(p: Page, c: Change): Page {
  switch (c.kind) {
    case 'shape': return withPresets({ ...p, shape: c.to }, presetForShape(p.presets, c.to));
    case 'choose': return { ...withPresets(p, choosePreset(p.presets, p.shape, c.choice)), photo: clearsPhoto(p.presets, p.shape, c.choice) ? null : p.photo };
    case 'own': return { ...withPresets(p, NO_PRESET), photo: 'cat.png' };
    // MP-10, MP-11: the preset ends first, then the project's shape and settings come.
    case 'project': {
      const ended = withPresets(p, NO_PRESET);
      return { ...ended, shape: c.shape, photo: 'saved.png', saturation: c.saturation ?? ended.saturation, map: c.map ?? ended.map };
    }
    case 'saturation': return { ...p, saturation: c.to };
    case 'map': return { ...p, map: { ...p.map, [c.key]: c.to } };
    case 'arrives': {
      const { saturation, ...dome } = settingsOnArrival(p.presets);
      const there = withPresets(p, pictureArrived(p.presets, p.saturation, p.map));
      const set = Object.fromEntries(Object.entries(dome).map(([key, value]) => [key, String(value)]));
      return { ...there, photo: p.presets.loading!.file, saturation: saturation === undefined ? there.saturation : String(saturation), map: { ...there.map, ...set } };
    }
    case 'fails': return withPresets(p, photoStays(p.presets));
  }
}

/** What MP-02, MP-04, MP-05, MP-10 and MP-11 say of the page, in the rules' own terms. */
interface Expected {
  shape: ProjectShape;
  /** MP-04: the one preset in force. */
  inForce: Exclude<PresetChoice, 'photo'> | null;
  photo: string | null;
  /** A preset loaded that photo, so Your photo clears it. Once a picture could not be loaded, the photo that stayed is the user's. */
  presets: boolean;
  /** The picture on its way. */
  wait: string | null;
  /** What Saturation reads, and, once the Mona Lisa has set it to 2, the value it keeps (MP-10). */
  saturation: string;
  kept: string | null;
  /** What the photo kind and the angles read, and, while a body's map is the photo, what they read before one was (MP-11). */
  map: MapSettings;
  before: MapSettings | null;
}
/** The picture a shape has of a preset, if it offers it (MP-01, MP-02, DM-81, DM-88). */
function pictureOf(preset: string | null, shape: ProjectShape): string | undefined {
  if (preset === null) return undefined;
  if (preset === 'mona-lisa') return shape === 'nightlight' ? NIGHTLIGHT : shape === 'colour' ? COLOR : undefined;
  return shape === 'dome' ? `${preset}.png` : undefined;
}
/** The photo there is a picture of the preset in force, which loaded it. */
const isOfPreset = (e: Expected) => e.inForce !== null && e.presets && SHAPE_NAMES.some((shape) => pictureOf(e.inForce, shape) === e.photo);
/** MP-05: the Mona Lisa is in force, and the photo there is the other shape's picture of it. */
const otherPicture = (e: Expected) => e.inForce === 'mona-lisa' && isOfPreset(e) && ((e.shape === 'nightlight' && e.photo === COLOR) || (e.shape === 'colour' && e.photo === NIGHTLIGHT));

/** MP-10: the Mona Lisa ends: Saturation goes back to the value kept if it still reads 2, and otherwise stays. */
const ended = (e: Expected): Expected => ({ ...e, inForce: null, wait: null, saturation: e.kept !== null && e.saturation === '2' ? e.kept : e.saturation, kept: null });
/**
 * MP-11: another photo takes the place of the one that is there, or none does. A body's map comes with its own photo
 * kind and angles, and what they read is kept, unless the photo was a body's map already: then what was kept for that
 * one stays kept. Anything else in a map's place puts back what was kept, whatever they read by then.
 */
function photoBecomes(e: Expected, photo: string | null): Expected {
  const body = Object.keys(BODY_MAPS).find((id) => `${id}.png` === photo);
  if (body !== undefined) return { ...e, photo, map: BODY_MAPS[body], before: e.before ?? e.map };
  return { ...e, photo, map: e.before ?? e.map, before: null };
}

function follow(e: Expected, c: Change): Expected {
  switch (c.kind) {
    case 'shape': {
      const now = { ...e, shape: c.to };
      // The photo is the other shape's picture: this shape's own is loaded, as if Mona Lisa had just been chosen here.
      if (otherPicture(now)) return { ...now, wait: pictureOf('mona-lisa', c.to)! };
      // A picture of the preset is there, and it is not the other shape's: the photo stays, and nothing is waited for.
      if (isOfPreset(e)) return { ...now, wait: null };
      // The preset chosen has no picture there yet: the one on its way becomes the new shape's, if it has its own.
      return { ...now, wait: pictureOf(e.inForce, c.to) ?? e.wait };
    }
    case 'choose':
      if (c.choice === 'photo') return { ...(e.presets ? photoBecomes(ended(e), null) : ended(e)), presets: false };
      return { ...ended(e), inForce: c.choice, wait: pictureOf(c.choice, e.shape)! };
    case 'own': return { ...photoBecomes(ended(e), 'cat.png'), presets: false };
    case 'project': {
      // MP-10, MP-11: ended before the project's own settings, so a color panel project's Saturation stands, as do a dome project's photo kind and angles.
      const before = photoBecomes(ended(e), 'saved.png');
      return { ...before, shape: c.shape, presets: false, saturation: c.saturation ?? before.saturation, map: c.map ?? before.map };
    }
    case 'saturation': return { ...e, saturation: c.to };
    case 'map': return { ...e, map: { ...e.map, [c.key]: c.to } };
    case 'arrives': {
      // MP-02, MP-10: the color panel's picture sets Saturation to 2 once while the preset is in force, and keeps the value there.
      const sets = e.wait === COLOR && e.kept === null;
      return { ...photoBecomes(e, e.wait), presets: true, wait: null, saturation: sets ? '2' : e.saturation, kept: sets ? e.saturation : e.kept };
    }
    // MP-02, MP-11: the photo that was there stays, the user's from then on; a body's map keeps its photo kind and angles.
    case 'fails': return { ...ended(e), presets: false };
  }
}

/** What a shape's Preset choice reads (MP-04). */
const reads = (e: Expected, shape: ProjectShape): PresetChoice => (pictureOf(e.inForce, shape) ? e.inForce! : 'photo');
/** Whether a user can make the change now: a choice that is there and reads something else, or a picture that is on its way. */
function possible(e: Expected, c: Change): boolean {
  if (c.kind === 'shape') return c.to !== e.shape;
  if (c.kind === 'arrives' || c.kind === 'fails') return e.wait !== null;
  if (c.kind === 'saturation') return e.shape === 'colour' && e.saturation !== c.to;
  if (c.kind === 'map') return e.shape === 'dome' && e.map[c.key] !== c.to;
  if (c.kind !== 'choose') return true;
  return (c.choice === 'photo' ? e.shape !== 'cylinder' : pictureOf(c.choice, e.shape) !== undefined) && reads(e, e.shape) !== c.choice;
}

/** The page as it opens, and what the rules say of it then. */
const PAGE: Page = { shape: 'cylinder', presets: NO_PRESET, photo: null, saturation: '1', map: AS_IT_OPENS };
const RULES: Expected = { shape: 'cylinder', inForce: null, photo: null, presets: false, wait: null, saturation: '1', kept: null, map: AS_IT_OPENS, before: null };

/** MA-03's pass: what every Preset choice reads, the photo, Saturation, the photo kind and the angles, and what the page waits for. */
function agrees(page: Page, e: Expected, where: () => string): void {
  const is = {
    shape: page.shape, photo: page.photo, reads: SHAPE_NAMES.map((shape) => shownPreset(page.presets, shape)).join(), saturation: page.saturation, map: Object.values(page.map).join(),
    // What is kept is kept for as long as the Mona Lisa is in force (MP-10), or a body's map the photo (MP-11), and no longer.
    kept: page.presets.saturationBefore, before: page.presets.mapBefore && Object.values(page.presets.mapBefore).join(),
    wait: page.presets.loading?.file ?? null,
    // MP-05: the page neither previews nor builds with the other shape's picture while the Mona Lisa is in force, and
    // then this shape's own is on its way; in every other state the photo that is there is used.
    held: replacesPicture(page.presets),
  };
  const held = otherPicture(e);
  const said: typeof is = {
    shape: e.shape, photo: e.photo, reads: SHAPE_NAMES.map((shape) => reads(e, shape)).join(), saturation: e.saturation, map: Object.values(e.map).join(),
    kept: e.kept, before: e.before && Object.values(e.before).join(), wait: held ? pictureOf('mona-lisa', e.shape)! : e.wait, held,
  };
  if ((Object.keys(is) as (keyof typeof is)[]).some((key) => is[key] !== said[key])) assert.deepEqual(is, said, where());
}
const named = (c: Change): string => Object.values(c).map((v) => (typeof v === 'object' ? Object.values(v).join('/') : v)).join(' ');

/** Changes of every kind but the user's own to what a preset sets. */
const COMMON: readonly Change[] = [
  ...SHAPE_NAMES.map((shape): Change => ({ kind: 'shape', to: shape })),
  ...(['photo', 'moon', 'mars', 'mona-lisa'] as const).map((choice): Change => ({ kind: 'choose', choice })),
  { kind: 'own' },
  { kind: 'project', shape: 'nightlight' },
];
const COLOR_PROJECTS = ['2', '0.8'].map((saturation): Change => ({ kind: 'project', shape: 'colour', saturation }));
const DOME_PROJECTS = [SAVED_MAP, SAVED_DISC].map((saved): Change => ({ kind: 'project', shape: 'dome', map: saved }));
const BY_SATURATION = ['1', '1.5', '2'].map((value): Change => ({ kind: 'saturation', to: value }));
const BY_KIND = ['disc', 'map'].map((value): Change => ({ kind: 'map', key: 'photoKind', to: value }));
const BY_ANGLE = ([['facingAngle', '20'], ['faceTilt', '70'], ['photoTurn', '10']] as const).map(([key, value]): Change => ({ kind: 'map', key, to: value }));

test('MA-03: every order of three changes, from each shape, each picture coming, failing or still on its way: what every Preset choice reads, the photo, Saturation, the photo kind and the three angles', () => {
  const changes = [...COMMON, ...COLOR_PROJECTS, ...DOME_PROJECTS, ...BY_SATURATION, ...BY_KIND, ...BY_ANGLE];
  const kinds = new Set<string>();
  let orders = 0;
  const every = (page: Page, e: Expected, path: string[], left: number): void => {
    if (left === 0) {
      orders++;
      return;
    }
    for (const c of changes) {
      if (!possible(e, c)) continue;
      kinds.add(c.kind === 'map' ? c.key : c.kind);
      const next = act(page, c), said = follow(e, c), then = [...path, named(c)];
      agrees(next, said, () => then.join(' → '));
      every(next, said, then, left - 1);
      // A change that calls for a picture: it also comes, or cannot be loaded, before the next change.
      if (said.wait === null || (c.kind !== 'choose' && said.wait === e.wait)) continue;
      for (const kind of ['arrives', 'fails'] as const) {
        kinds.add(kind);
        const come = act(next, { kind }), so = follow(said, { kind }), all = [...then, kind];
        agrees(come, so, () => all.join(' → '));
        every(come, so, all, left - 1);
      }
    }
  };
  // From each shape, with no photo, and with one of the user's own that the dome shows as a Disc at 20°, 70° and 10°.
  for (const shape of SHAPE_NAMES) {
    every({ ...PAGE, shape }, { ...RULES, shape }, [`the ${shape}`], 3);
    const own = { shape, photo: 'cat.png', map: map('disc', '20', '70', '10') };
    every({ ...PAGE, ...own }, { ...RULES, ...own }, [`the ${shape} with a photo of the user's own`], 3);
  }
  assert.ok(orders > 20000, `${orders} orders`);
  assert.deepEqual([...kinds].sort(), ['arrives', 'choose', 'faceTilt', 'facingAngle', 'fails', 'own', 'photoKind', 'photoTurn', 'project', 'saturation', 'shape']);
});

test('MA-03: the same after every order of changes, whatever its length, where the user also changes Saturation, or the photo kind and one angle', () => {
  // Every state that any order of changes reaches is visited, and every change is made from each. What the user sets
  // themself is taken a few settings at a time, which keeps the states few enough to visit them all.
  const swapped = new Set<string>();
  for (const own of [[...COLOR_PROJECTS, ...BY_SATURATION], ...BY_ANGLE.map((angle) => [DOME_PROJECTS[0], ...BY_KIND, angle])]) {
    const changes: readonly Change[] = [...COMMON, ...own, { kind: 'arrives' }, { kind: 'fails' }];
    interface State {
      page: Page;
      e: Expected;
      from: State | null;
      by: string;
    }
    const pathTo = (state: State): string => (state.from === null ? state.by : `${pathTo(state.from)} → ${state.by}`);
    const queue: State[] = [{ page: PAGE, e: RULES, from: null, by: 'as the page opens' }];
    const seen = new Set<string>();
    let made = 0;
    for (const state of queue) {
      agrees(state.page, state.e, () => pathTo(state));
      if (otherPicture(state.e)) swapped.add(state.e.wait!);
      for (const c of changes) {
        if (!possible(state.e, c)) continue;
        made++;
        const page = act(state.page, c), e = follow(state.e, c);
        const { there, loading, mapBefore, inForce, saturationBefore } = page.presets;
        const key = JSON.stringify([there?.id, loading?.id, inForce, mapBefore, saturationBefore, page.map, page.photo, page.saturation, e]);
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push({ page, e, from: state, by: named(c) });
      }
    }
    assert.ok(seen.size > 800 && made > 8000, `${seen.size} states, ${made} changes`);
  }
  assert.deepEqual([...swapped].sort(), [COLOR, NIGHTLIGHT], 'both pictures take the other\'s place');
});

type Step = Change | 'loads';
/** The page after the steps, from as it opens. 'loads': the picture on its way comes. */
const pageAfter = (...steps: readonly Step[]): Page => steps.reduce<Page>((p, s) => act(p, s === 'loads' ? { kind: 'arrives' } : s), PAGE);
const to = (shape: ProjectShape): Change => ({ kind: 'shape', to: shape });
const choose = (choice: PresetChoice): Change => ({ kind: 'choose', choice });

test('MP-02, MP-04, MP-05, MP-10: the steps the rules give, one by one, and MA-09\'s three orders', () => {
  const walk = (...steps: readonly Step[]) => {
    const p = pageAfter(...steps);
    return { photo: p.photo, saturation: p.saturation, reads: SHAPE_NAMES.map((shape) => shownPreset(p.presets, shape)), waits: p.presets.loading?.file ?? null, used: !replacesPicture(p.presets) };
  };
  const none = ['photo', 'photo', 'photo', 'photo'], monaLisa = ['photo', 'mona-lisa', 'photo', 'mona-lisa'], moon = ['photo', 'photo', 'moon', 'photo'];
  // The nightlight shade's picture, then the color panel's in its place, with Saturation; the dome keeps that photo, and
  // Moon there ends the Mona Lisa everywhere, so Saturation is 1 again (MA-04).
  const onNightlight = [to('nightlight'), choose('mona-lisa'), 'loads'] as const;
  assert.deepEqual(walk(...onNightlight), { photo: NIGHTLIGHT, saturation: '1', reads: monaLisa, waits: null, used: true });
  assert.deepEqual(walk(...onNightlight, to('colour')), { photo: NIGHTLIGHT, saturation: '1', reads: monaLisa, waits: COLOR, used: false });
  assert.deepEqual(walk(...onNightlight, to('colour'), 'loads'), { photo: COLOR, saturation: '2', reads: monaLisa, waits: null, used: true });
  assert.deepEqual(walk(...onNightlight, to('colour'), 'loads', to('dome')), { photo: COLOR, saturation: '2', reads: monaLisa, waits: null, used: true });
  assert.deepEqual(walk(...onNightlight, to('colour'), 'loads', to('dome'), choose('moon'), 'loads', to('nightlight')), { photo: 'moon.png', saturation: '1', reads: moon, waits: null, used: true });
  // By way of the cylinder, which keeps the photo, the other picture still comes.
  assert.deepEqual(walk(...onNightlight, to('cylinder'), to('colour')), { photo: NIGHTLIGHT, saturation: '1', reads: monaLisa, waits: COLOR, used: false });
  // The color panel's could not be loaded: Your photo everywhere, and the photo that was there stays, and is used.
  assert.deepEqual(walk(...onNightlight, to('colour'), { kind: 'fails' }), { photo: NIGHTLIGHT, saturation: '1', reads: none, waits: null, used: true });
  assert.deepEqual(walk(...onNightlight, to('colour'), { kind: 'fails' }, choose('mona-lisa')), { photo: NIGHTLIGHT, saturation: '1', reads: monaLisa, waits: COLOR, used: true });
  // Another shape before it has come: back to the nightlight shade, or on to the cylinder, the photo that is there is used.
  for (const shape of ['nightlight', 'cylinder', 'dome'] as const) assert.deepEqual(walk(...onNightlight, to('colour'), to(shape)), { photo: NIGHTLIGHT, saturation: '1', reads: monaLisa, waits: null, used: true }, shape);
  // A photo of the user's own, a project, or Your photo, which clears the preset's photo and no other.
  assert.deepEqual(walk(...onNightlight, { kind: 'own' }), { photo: 'cat.png', saturation: '1', reads: none, waits: null, used: true });
  assert.deepEqual(walk(...onNightlight, { kind: 'project', shape: 'nightlight' }), { photo: 'saved.png', saturation: '1', reads: none, waits: null, used: true });
  assert.deepEqual(walk(...onNightlight, choose('photo')), { photo: null, saturation: '1', reads: none, waits: null, used: true });
  assert.deepEqual(walk(to('nightlight'), { kind: 'own' }, choose('mona-lisa'), choose('photo')), { photo: 'cat.png', saturation: '1', reads: none, waits: null, used: true });

  // MA-09 (a): from 1.2, Saturation reads 2 from Mona Lisa on, also back from the nightlight shade, and 1.2 at the end.
  const set = (value: string): Change => ({ kind: 'saturation', to: value });
  const away = [to('nightlight'), 'loads'] as const, back = [to('colour'), 'loads'] as const;
  const a = [to('colour'), set('1.2'), choose('mona-lisa'), 'loads'] as const;
  for (const steps of [a, [...a, ...away], [...a, ...away, ...back]]) assert.equal(walk(...steps).saturation, '2');
  const endA = [...a, ...away, ...back, choose('photo')] as const;
  assert.deepEqual(walk(...endA), { photo: null, saturation: '1.2', reads: none, waits: null, used: true });
  // (b) Then 1.5 chosen while it is in force: 1.5 on coming back, and at the end.
  const b = [...endA, choose('mona-lisa'), 'loads', set('1.5')] as const;
  assert.equal(walk(...b, ...away, ...back).saturation, '1.5');
  const endB = [...b, ...away, ...back, { kind: 'own' }] as const;
  assert.deepEqual(walk(...endB), { photo: 'cat.png', saturation: '1.5', reads: none, waits: null, used: true });
  // (c) Then a color panel project saved with Saturation 2: its own 2 stands, though 1.5 was kept.
  assert.equal(walk(...endB, choose('mona-lisa'), 'loads').saturation, '2');
  assert.deepEqual(walk(...endB, choose('mona-lisa'), 'loads', { kind: 'project', shape: 'colour', saturation: '2' }), { photo: 'saved.png', saturation: '2', reads: none, waits: null, used: true });
  // A nightlight shade's project sets no Saturation, so the value kept goes back.
  assert.equal(walk(...endB, choose('mona-lisa'), 'loads', { kind: 'project', shape: 'nightlight' }).saturation, '1.5');

  // The value kept is the one there when the preset sets it, which is when the color panel's picture comes; it is put
  // back as its box had it, whatever that was; and 2 is 2 however it is written, or whoever wrote it.
  assert.equal(walk(to('colour'), choose('mona-lisa'), set('0.5'), 'loads', { kind: 'own' }).saturation, '0.5');
  assert.equal(walk(to('colour'), set('1.50'), choose('mona-lisa'), 'loads', { kind: 'own' }).saturation, '1.50');
  assert.equal(walk(to('colour'), set(''), choose('mona-lisa'), 'loads', { kind: 'own' }).saturation, '');
  for (const two of ['2', '2.0', ' 2 ']) assert.equal(walk(to('colour'), choose('mona-lisa'), 'loads', set('1.7'), set(two), { kind: 'own' }).saturation, '1', two);
  for (const changed of ['', '0', '1.99', '20', 'x']) assert.equal(walk(to('colour'), choose('mona-lisa'), 'loads', set(changed), { kind: 'own' }).saturation, changed, `"${changed}" stays`);
  // A body on the dome leaves Saturation alone, as DM-81 has it: what the Moon finds, it leaves.
  assert.equal(walk(to('colour'), set('2'), to('dome'), choose('moon'), 'loads', { kind: 'own' }).saturation, '2');
});

test('MP-11: what a body\'s preset sets lasts for as long as its map is the photo, step by step, and MA-10\'s four orders', () => {
  const set = (settings: Partial<MapSettings>): Change[] => Object.entries(settings).map(([key, value]) => ({ kind: 'map', key: key as keyof MapSettings, to: value }));
  const dome = (...steps: readonly Step[]) => {
    const p = pageAfter(to('dome'), ...steps);
    return { photo: p.photo, map: Object.values(p.map).join(' '), reads: shownPreset(p.presets, 'dome') };
  };
  // What the bodies set, and what the dome's settings read as the page opens, are the rules' and the dome's own.
  for (const [id, settings] of Object.entries(BODY_MAPS)) {
    const { photoKind, facingAngle, faceTilt, photoTurn } = BODY_PRESETS.find((b) => b.id === id)!.settings;
    assert.deepEqual(settings, map(photoKind, String(facingAngle), String(faceTilt), String(photoTurn)), id);
  }
  assert.deepEqual(AS_IT_OPENS, map(DOME_DEFAULTS.photoKind, String(DOME_DEFAULTS.facingAngle), String(DOME_DEFAULTS.faceTilt), String(DOME_DEFAULTS.photoTurn)));

  // MA-10: a photo of the user's own as a Disc at facing angle 20°, face tilt 70° and photo turn 10°.
  const DISC = 'disc 20 70 10';
  const mine: Step[] = [{ kind: 'own' }, ...set({ facingAngle: '20', faceTilt: '70', photoTurn: '10' })];
  assert.deepEqual(dome(...mine), { photo: 'cat.png', map: DISC, reads: 'photo' });
  // (a) Moon, then another photo of the user's own. Nothing is set before the map is there.
  assert.deepEqual(dome(...mine, choose('moon')), { photo: 'cat.png', map: DISC, reads: 'moon' });
  assert.deepEqual(dome(...mine, choose('moon'), 'loads'), { photo: 'moon.png', map: 'map 0 90 0', reads: 'moon' });
  const endA: Step[] = [...mine, choose('moon'), 'loads', { kind: 'own' }];
  assert.deepEqual(dome(...endA), { photo: 'cat.png', map: DISC, reads: 'photo' });
  // (b) Then Moon; the Moon moved by a drag; Mars, whose map takes the Moon's place, so what was kept for the Moon stays
  // kept; Your photo; a photo of the user's own.
  const moved: Step[] = [...endA, choose('moon'), 'loads', ...set({ facingAngle: '33.3', faceTilt: '51.2', photoTurn: '-8.4' })];
  assert.deepEqual(dome(...moved), { photo: 'moon.png', map: 'map 33.3 51.2 -8.4', reads: 'moon' });
  assert.deepEqual(dome(...moved, choose('mars')), { photo: 'moon.png', map: 'map 33.3 51.2 -8.4', reads: 'mars' });
  assert.deepEqual(dome(...moved, choose('mars'), 'loads'), { photo: 'mars.png', map: 'map 90 20 90', reads: 'mars' });
  assert.deepEqual(dome(...moved, choose('mars'), 'loads', choose('photo')), { photo: null, map: DISC, reads: 'photo' });
  const endB: Step[] = [...moved, choose('mars'), 'loads', choose('photo'), { kind: 'own' }];
  assert.deepEqual(dome(...endB), { photo: 'cat.png', map: DISC, reads: 'photo' });
  // (c) Then Pluto; the nightlight shade, which keeps the map; Mona Lisa there, whose picture takes its place; the dome.
  const pluto: Step[] = [...endB, choose('pluto'), 'loads', to('nightlight')];
  assert.deepEqual(dome(...pluto), { photo: 'pluto.png', map: 'map 175 0 180', reads: 'pluto' });
  assert.deepEqual(dome(...pluto, choose('mona-lisa')), { photo: 'pluto.png', map: 'map 175 0 180', reads: 'photo' }, 'the map is the photo until her picture comes');
  const endC: Step[] = [...pluto, choose('mona-lisa'), 'loads', to('dome')];
  assert.deepEqual(dome(...endC), { photo: NIGHTLIGHT, map: DISC, reads: 'photo' });
  // (d) Then Moon; a dome project saved as a Map at other angles, which stand, also for the photo that follows.
  const opened: Step[] = [...endC, choose('moon'), 'loads', { kind: 'project', shape: 'dome', map: SAVED_MAP }];
  assert.deepEqual(dome(...opened), { photo: 'saved.png', map: 'map 33 -5 120', reads: 'photo' });
  assert.deepEqual(dome(...opened, { kind: 'own' }), { photo: 'cat.png', map: 'map 33 -5 120', reads: 'photo' });

  // A picture that cannot be loaded: the map that was there stays, with its photo kind and angles, though its preset has
  // ended. They go back once that map goes, to a photo of the user's own, a project or the Mona Lisa; after another
  // body's map, what was kept for the first is what goes back.
  const stays: Step[] = [...mine, choose('moon'), 'loads', ...set({ photoTurn: '45' }), choose('mars'), { kind: 'fails' }];
  assert.deepEqual(dome(...stays), { photo: 'moon.png', map: 'map 0 90 45', reads: 'photo' });
  assert.deepEqual(dome(...stays, { kind: 'own' }), { photo: 'cat.png', map: DISC, reads: 'photo' });
  assert.deepEqual(dome(...stays, { kind: 'project', shape: 'nightlight' }), { photo: 'saved.png', map: DISC, reads: 'photo' });
  assert.deepEqual(dome(...stays, to('nightlight'), choose('mona-lisa'), 'loads'), { photo: NIGHTLIGHT, map: DISC, reads: 'photo' });
  assert.deepEqual(dome(...stays, to('nightlight'), choose('mona-lisa'), { kind: 'fails' }), { photo: 'moon.png', map: 'map 0 90 45', reads: 'photo' });
  assert.deepEqual(dome(...stays, choose('mars'), 'loads', { kind: 'own' }), { photo: 'cat.png', map: DISC, reads: 'photo' });
  // Your photo clears only a photo that a preset loaded, and that map is the user's by now (MP-02): it stays as it lies.
  assert.deepEqual(dome(...stays, choose('mars'), choose('photo')), { photo: 'moon.png', map: 'map 0 90 45', reads: 'photo' });
  assert.deepEqual(dome(...stays, choose('mars'), choose('photo'), { kind: 'own' }), { photo: 'cat.png', map: DISC, reads: 'photo' });

  // What is kept is what they read as the map comes, as their boxes have it, also a value the page refuses.
  assert.equal(dome(choose('moon'), ...set({ photoKind: 'map', faceTilt: '12.50' }), 'loads', { kind: 'own' }).map, 'map 0 12.50 0');
  assert.equal(dome(...set({ facingAngle: '500', photoTurn: '' }), choose('moon'), 'loads', choose('photo')).map, 'disc 500 90 ');
  // Another photo kind that the user chose for the map goes with it.
  assert.equal(dome(...set({ photoKind: 'map' }), choose('moon'), 'loads', ...set({ photoKind: 'disc' }), { kind: 'own' }).map, 'map 0 90 0');
  // Without a body's map the photo kind and the angles are the user's: the Mona Lisa, coming and going, leaves them.
  assert.equal(dome(...mine, to('nightlight'), choose('mona-lisa'), 'loads', to('dome'), ...set({ photoKind: 'map' }), to('nightlight'), choose('photo')).map, 'map 20 70 10');
  // A map stays the photo, with its settings, on every other shape.
  for (const shape of ['cylinder', 'nightlight', 'colour'] as const) assert.deepEqual(dome(...mine, choose('moon'), 'loads', to(shape)), { photo: 'moon.png', map: 'map 0 90 0', reads: 'moon' }, shape);
});

test('MP-02, MP-05, MP-06, MP-10, MP-11: the page\'s code does as the rules say: one state for every choice, each picture fetched once and kept, no preview or build with the other shape\'s picture, and two photos for the view', () => {
  const body = (name: string) => {
    const start = main.indexOf(`function ${name}(`);
    assert.ok(start >= 0, name);
    return main.slice(start, main.indexOf('\n}\n', start));
  };
  // Every choice is written from the one state, in one place. The state changes in one place too, where what MP-10 and
  // MP-11 kept goes back: into the fields, whose sliders follow, and then what only a Disc shows, the ends and the resets.
  assert.equal(main.match(/\blet presets: PresetState = NO_PRESET;/g)?.length, 1);
  assert.equal(main.match(/[^.\w]presets = /g)?.length, 1);
  assert.match(body('setPresets'), /const saturation = saturationBack\(presets, next, saturationReads\(\)\);\s*const map = mapSettingsBack\(presets, next\);\s*presets = next;\s*if \(saturation !== null\) setBox\('cf-saturation', saturation\);\s*if \(map === null\) return;\s*setFields\('dome', map\);\s*showShape\(\);\s*updateEnds\(\);/);
  assert.match(body('setFields'), /for \(const f of SHAPE_FIELDS\[kind\]\) \{\s*if \(!\(f\.key in settings\)\) continue;\s*if \(f\.kind === 'number'\) setBox\(f\.id, String\(settings\[f\.key\]\)\);\s*else if \(f\.kind === 'choice'\) setChoice\(f\.id, String\(settings\[f\.key\]\)\);/);
  const fieldOf = (key: string) => {
    const { kind, id } = SHAPE_FIELDS.dome.find((f) => f.key === key)!;
    return [kind, id];
  };
  assert.deepEqual(['photoKind', 'facingAngle', 'faceTilt', 'photoTurn'].map(fieldOf), [['choice', 'dm-kind'], ['number', 'dm-facing'], ['number', 'dm-tilt'], ['number', 'dm-turn']]);
  assert.match(main, /const mapSettingsRead = \(\): MapSettings => \(\{\s*photoKind: choice\('dm-kind'\),\s*facingAngle: \$<HTMLInputElement>\('dm-facing'\)\.value,\s*faceTilt: \$<HTMLInputElement>\('dm-tilt'\)\.value,\s*photoTurn: \$<HTMLInputElement>\('dm-turn'\)\.value,\s*\}\);/);
  // What only a Disc shows follows the photo kind as it reads then.
  assert.match(body('showShape'), /const disc = choice\('dm-kind'\) === 'disc';\s*\$\('dm-layout-field'\)\.hidden = !disc;\s*\$\('dm-circle-field'\)\.hidden = !disc;/);
  // A drag of the photo still under way ends with it, so that it writes none of its angles over those put back.
  assert.match(body('dropDrag'), /dragFrame = null;\s*dragPlacement = null;/);
  for (const name of ['usePhoto', 'clearPhoto']) assert.match(body(name), /\{\s*dropDrag\(\);\s*photoFile = /, name);
  assert.ok(main.includes("const saturationReads = () => $<HTMLInputElement>('cf-saturation').value;"));
  assert.match(body('showPreset'), /for \(const kind of \['nightlight', 'colour'\] as const\) \{\s*const shown = shownPreset\(presets, kind\);\s*setChoice\(PRESET_IDS\[kind\], shown\);\s*\$\(`\$\{PRESET_IDS\[kind\]\}-about`\)\.hidden = shown === 'photo';\s*\}\s*presetChoice\(\)\.value = shownPreset\(presets, 'dome'\);/);
  assert.match(main, /function endPreset\(ended: PresetState = NO_PRESET\): void \{\s*setPresets\(ended\);\s*showPreset\(\);\s*presetStatus\(null\);\s*\}/);
  // A photo of the user's own takes the place of the one a preset loaded.
  assert.match(main, /\$\('photo'\)\.addEventListener\('change', \(\) => \{[^}]*if \(!file\) return;\s*endPreset\(\);[^\n]*\n\s*usePhoto\(file\);/);
  // MP-10, MP-11: a project ends the preset before anything of its own is set, and once only.
  assert.match(body('applyProject'), /^function applyProject\(project: Project\): string\[\] \{(?:\s*\/\/[^\n]*)*\s*endPreset\(\);/);
  assert.equal(body('applyProject').match(/endPreset\(\)/g)?.length, 1);
  assert.match(body('presetChosen'), /setPresets\(choosePreset\(presets, kind, chosen\)\);\s*showPreset\(\);/);
  // The two rows have their own handler, and are not among the choices that rebuild the job; a change of shape asks the
  // rules first, then shows the shape and starts its build, which waits if the photo does.
  assert.ok(main.includes("for (const kind of ['nightlight', 'colour'] as const) for (const r of radios(PRESET_IDS[kind])) r.addEventListener('change', () => void presetChosen(kind));"));
  assert.ok(main.includes('if (el.name === PRESET_IDS.nightlight || el.name === PRESET_IDS.colour) continue;'));
  assert.match(main, /if \(el\.name === 'shape'\) shapeChosen\(\);[^\n]*\n\s*showShape\(\);\s*updateEnds\(\);\s*geometryChanged\('choice'\);/);
  assert.match(body('shapeChosen'), /setPresets\(presetForShape\(presets, shape\(\)\)\);\s*if \(presets === before\) return;\s*holdPhoto\(\);\s*void loadPreset\(\);/);
  // While it waits the page has no photo to preview or build with, also if the workers read the other one only now. One
  // that Your photo cleared while they read it stays cleared.
  assert.match(body('holdPhoto'), /hasPhoto = photoSize !== null && !afterCrash && !replacesPicture\(presets\);/);
  assert.match(main, /case 'photo-ready':\s*if \(!photoFile\) return;[^\n]*\n\s*hasPhoto = !replacesPicture\(presets\);/);
  assert.match(main, /case 'photo-failed':\s*if \(!photoFile\) return;\s*hasPhoto = false;/);
  for (const name of ['requestPreview', 'requestBuild']) assert.match(body(name), /if \(!?hasPhoto\b/, name);
  // One that cannot be loaded ends the preset and says so, and the photo that is there stays, with what a body's map set
  // (MP-11); what waited for it is then built with that photo.
  assert.match(body('loadPreset'), /endPreset\(photoStays\(presets\)\);\s*presetStatus\(preset, notLoadedText\(preset, reason\(error\)\), true\);\s*if \(held\) \{[^}]*holdPhoto\(\);\s*geometryChanged\('choice'\);\s*\}/);
  // Fetched when first needed, and kept; one that fails is asked for again at the next choice.
  assert.match(body('loadPreset'), /let map = presetMaps\.get\(preset\.file\);\s*if \(!map\) presetMaps\.set\(preset\.file, \(map = fetchPresetMap\(preset\.file\)\)\);/);
  assert.match(body('loadPreset'), /presetMaps\.delete\(preset\.file\);/);
  // What the preset gives is worked out before its picture counts as there. The photo takes the name the preset gives it,
  // and its settings go into the fields of the shape it was chosen on.
  assert.match(body('loadPreset'), /const settings = settingsOnArrival\(presets\);\s*setPresets\(pictureArrived\(presets, saturationReads\(\), mapSettingsRead\(\)\)\);\s*presetStatus\(null\);\s*setFields\(preset\.shape, settings\);/);
  assert.match(body('loadPreset'), /setFields\(preset\.shape, settings\);[^]*new File\(\[bytes\], preset\.photo, \{ type: 'image\/png' \}\);\s*usePhoto\(presetPhoto, preset\.id\);/);
  // RF-03, MP-06: the two pictures have one file name, and are two photos: a preview of one is not kept for the other.
  const [a, b] = MONA_LISA.map((p) => photoKey({ name: p.photo, size: p.bytes, lastModified: 1 }, p.id));
  assert.notEqual(a, b);
  assert.equal(keepsPreview({ shape: 'colour', photo: a }, { shape: 'colour', photo: b }), false);
  assert.equal(keepsPreview({ shape: 'colour', photo: b }, { shape: 'colour', photo: b }), true);
  assert.equal(new Set(PRESET_PICTURES.map((p) => p.id)).size, PRESET_PICTURES.length, 'each picture has a name of its own');
});

// ---- MA-07: the Licenses page and the read-me.

test('MA-07, MP-07: after the dome\'s maps, the Licenses page has "The Mona Lisa pictures" and its three paragraphs, word for word, as input P5\'s SOURCE.txt has them', async () => {
  const page = site.licencesHtml('.');
  const at = page.indexOf('<section id="mona-lisa">');
  assert.ok(at > page.indexOf('<section id="map-pluto">') && at > page.indexOf('<section id="planet-maps">'), 'after the maps');
  assert.equal(page.slice(at, page.indexOf('\n</section>\n', at) + '\n</section>\n'.length), [
    '<section id="mona-lisa">',
    '<h2>The Mona Lisa pictures</h2>',
    '<p>Mona Lisa by Leonardo da Vinci. Photo: Wilfredo Rodríguez (Wilfredor), via Wikimedia Commons.</p>',
    '<p>License: CC0 1.0 (public-domain dedication; no attribution required). The painting is in the public domain. Source page: https://commons.wikimedia.org/wiki/File:Mona_Lisa_in_the_Louvre.jpg.</p>',
    "<p>The Mona Lisa preset loads mona-lisa-nightlight.png for the nightlight shade and mona-lisa-color.png for the color panel, each as the photo mona-lisa.png. Both were made from that photo, as 8-bit RGB PNGs. It was converted to sRGB, the frame and its shadow were trimmed off, and blue reflections in the protective glass were taken out of the dark hair and dress. The nightlight's picture is 1120 × 1420: the head and shoulders in black and white, with the contrast raised, and partly evened out for a lamp low behind the shade. The color panel's is 1600 × 2338: the whole painting, with stronger contrast and color, its blues drawn toward cyan, and the color noise of its darkest parts calmed.</p>",
    '</section>',
    '',
  ].join('\n'));
  const source = await text('inputs/P5/SOURCE.txt');
  assert.equal(/^License: (.+)$/m.exec(source)![1], 'CC0 1.0 (public-domain dedication; no attribution required)');
  assert.equal(/^Source page: (.+)$/m.exec(source)![1], 'https://commons.wikimedia.org/wiki/File:Mona_Lisa_in_the_Louvre.jpg');
});

test('MA-07, MP-08: the read-me\'s line on the nightlight shade, and the end of its Licenses section', async () => {
  const readme = await text('README.md');
  assert.ok(readme.includes('\n- a nightlight shade that clips onto a plug-in night light, with a Mona Lisa preset;\n'));
  const licenses = readme.slice(readme.indexOf('\n## Licenses\n'));
  assert.ok(licenses.endsWith(" The Mona Lisa pictures in `inputs/P5/` and the test photo in `inputs/P1/` are under CC0 1.0, as each one's `SOURCE.txt` says.\n"));
});
