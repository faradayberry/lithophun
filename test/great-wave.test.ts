// The Great Wave, a preset of the cylinder (GW-01 to GW-10): its picture, input P6, shipped beside the page; the
// choice on the cylinder's Start tab and what it says; GX-03, the rules of GW-02, GW-04 and GW-06 after every order of
// changes, as MA-03 does for the other presets; and GX-07, the Licenses page, the gallery and the read-me. GX-02 is
// test/great-wave-files.test.ts. src/picture-presets.ts is the code the page runs for the rules.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

import {
  choosePreset, clearsPhoto, GREAT_WAVE, keptSettings, loadingText, NO_PRESET, notLoadedText, photoStays, pictureArrived, presetForShape, presetPicture,
  PRESET_PICTURES, replacesPicture, settingsBack, settingsOnArrival, shownPreset, type MapSettings, type PresetChoice, type PresetState,
} from '../src/picture-presets.js';
import { CYLINDER_DEFAULTS, fittedDiameter, jobName } from '../src/cylinder.js';
import { SHAPE_NAMES, tabsFor } from '../src/panel-tabs.js';
import { projectJobName, SHAPE_FIELDS, type ProjectShape } from '../src/project.js';
import { numericSetting } from '../src/ui-settings.js';

interface SiteFiles {
  ASSETS: Record<string, string>;
  licencesHtml(root: string): string;
  pageText(root: string, name: string, heldBack?: boolean): string;
  assembleSite(root: string, out: string): { name: string; bytes: number; sha256: string }[];
}
const site = (await import(new URL('../../tools/site-files.mjs', import.meta.url).href)) as SiteFiles;
const text = async (path: string) => new TextDecoder().decode(await readFile(path));
const html = await text('web/index.html');
const main = await text('web/main.ts');

/** GW-05, written out from the specification, apart from src/picture-presets.ts. */
const FILE = 'great-wave-cylinder.png';
const BYTES = 2_839_892;
const SHA256 = '6bb6851b2ed731370c528e41ad248567ab16d400c9d30be8e020217395590705';
/** GW-02, ND-03: what the preset sets: Height 120 mm, Fit diameter to photos on and Repeat 2, as their fields read them. */
const SETS = { height: '120', fitDiameter: 'true', repeat: '2' } as const;

test('GW-05, GX-01: the picture is input P6, an 8-bit grayscale PNG of 2600 × 1606 with no metadata, by its size and SHA-256, shipped beside the page as it is', async () => {
  const png = await readFile(`inputs/P6/${FILE}`);
  assert.equal(png.length, BYTES);
  assert.equal(createHash('sha256').update(png).digest('hex'), SHA256);
  // Its header, its data and its end are all it holds: 2600 × 1606, 8 bits, grayscale (color type 0).
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const kinds: string[] = [];
  for (let at = 8; at < png.length; at += 12 + view.getUint32(at)) kinds.push(new TextDecoder('latin1').decode(png.subarray(at + 4, at + 8)));
  assert.deepEqual([...new Set(kinds)], ['IHDR', 'IDAT', 'IEND']);
  assert.deepEqual([view.getUint32(16), view.getUint32(20), png[24], png[25]], [2600, 1606, 8, 0]);
  const source = await text('inputs/P6/SOURCE.txt');
  assert.ok(source.includes(`File: ${FILE}\n  Bytes: 2,839,892\n  SHA-256: ${SHA256}\n`), 'SOURCE.txt names the file, its bytes and its SHA-256');
  assert.match(source, /^License: public domain\./m);
  // The preset's picture, and the site's copy of it: the same bytes beside the page, under the same name.
  assert.deepEqual({ ...GREAT_WAVE, settings: { ...GREAT_WAVE.settings } }, {
    id: 'great-wave', preset: 'great-wave', shape: 'cylinder', name: 'The Great Wave', what: 'Great Wave picture', input: 'P6',
    file: FILE, bytes: BYTES, sha256: SHA256, photo: 'great-wave.png', settings: { height: 120, fitDiameter: true, repeat: 2 },
  });
  assert.equal(presetPicture('cylinder', 'great-wave'), GREAT_WAVE);
  assert.equal(site.ASSETS[FILE], `inputs/P6/${FILE}`);
  const shipped = site.assembleSite('.', 'build/test-site-great-wave');
  assert.deepEqual(shipped.filter((f) => f.name === FILE).map(({ bytes, sha256 }) => ({ bytes, sha256 })), [{ bytes: BYTES, sha256: SHA256 }]);
  // RF-03: one photo, with a name of its own.
  assert.equal(PRESET_PICTURES.filter((p) => p.id === 'great-wave').length, 1);
});

test('GW-02, ND-03: the photo great-wave.png names the job great-wave-cylinder; the three settings it sets are the cylinder\'s own fields, and with them the picture goes twice round 116.705 mm across', () => {
  assert.equal(jobName(GREAT_WAVE.photo), 'great-wave-cylinder');
  assert.equal(projectJobName('cylinder', GREAT_WAVE.photo), 'great-wave-cylinder');
  const field = (key: string) => {
    const f = SHAPE_FIELDS.cylinder.find((x) => x.key === key)!;
    return [f.kind, f.id];
  };
  assert.deepEqual(['height', 'fitDiameter', 'repeat'].map(field), [['number', 'height'], ['switch', 'fit-diameter'], ['choice', 'repeat']]);
  const { lo, hi } = numericSetting('height');
  assert.ok(lo <= 120 && 120 <= hi);
  // CY-41: with the 2 mm top border, the 6 mm band of the fitter (ND-02's 5 mm thickness and 1 mm) and two 2 mm
  // dividers, twice round: (2 · a · (H − 8) + 4) / π.
  const aspect = 2600 / 1606;
  const d = fittedDiameter({ ...CYLINDER_DEFAULTS, ...GREAT_WAVE.settings } as typeof CYLINDER_DEFAULTS, aspect);
  assert.equal(+d.toFixed(3), 116.705);
  assert.equal(+d.toFixed(9), +((2 * aspect * (120 - 8) + 4) / Math.PI).toFixed(9));
  assert.equal(loadingText(GREAT_WAVE), 'Loading the Great Wave picture…');
  assert.equal(notLoadedText(GREAT_WAVE, 'Failed to fetch'), 'The Great Wave picture could not be loaded: Failed to fetch. Choose The Great Wave to try again.');
});

const CREDIT = 'The Great Wave off Kanagawa, after Katsushika Hokusai: a woodblock recut of about 1930. Public domain, via Wikimedia Commons.';
const ROUND = 'It goes twice round a cylinder 117 mm across and 120 mm tall. With Fit diameter to photos on, it still goes twice round at any other height.';

test('GW-01, GW-03: the cylinder\'s settings start with Preset, Your photo and The Great Wave, in the Start tab under Photo; its two lines are hidden until it is chosen; the Node command has none', () => {
  const at = html.indexOf('<section id="cylinder-settings"');
  const part = html.slice(at, html.indexOf('</section>', at));
  // UI-24: two options are a row of buttons, labeled Preset, and the section's first setting; Your photo is chosen as the page opens.
  assert.equal(part.search(/<(?:input|select)\b/), part.indexOf('<input type="radio" name="cy-preset"'));
  assert.match(part, /<h3>Cylinder<\/h3>\n(?: *<!--[^\n]*-->\n)? *<div class="field" id="cy-preset-field">/);
  assert.match(part, /<span class="label" id="cy-preset-label">Preset<\/span><\/div>\s*<div class="seg" role="radiogroup" aria-labelledby="cy-preset-label">/);
  const options = [...part.matchAll(/<label><input type="radio" name="cy-preset" value="([^"]+)"( checked)? form="choices" autocomplete="off"><span>([^<]+)<\/span><\/label>/g)];
  assert.deepEqual(options.map((m) => [m[1], m[2] !== undefined, m[3]]), [['photo', true, 'Your photo'], ['great-wave', false, 'The Great Wave']]);
  const about = /<div id="cy-preset-about" hidden>\n([\s\S]*?)\n {10}<\/div>\n {10}<div id="cy-preset-status" class="hint" aria-live="polite"><\/div>/.exec(part);
  assert.ok(about, 'what shows under the choice');
  assert.deepEqual(about[1].split('\n').map((line) => line.trim()), [CREDIT, ROUND].map((line) => `<div class="hint">${line}</div>`));
  // TB-02: in the Start tab, after Photo, and on no other.
  const tabs = tabsFor('inputs', 'cylinder');
  assert.deepEqual(tabs.filter((t) => t.parts.includes('cy-preset-field')).map((t) => t.id), ['start']);
  assert.deepEqual(tabs[0].parts, ['project-section', 'shape-section', 'photo-section', 'cy-preset-field']);
  // On both sites alike: the cylinder is offered while color is held back.
  for (const heldBack of [true, false]) assert.ok(site.pageText('.', 'index.html', heldBack).includes('<input type="radio" name="cy-preset" value="great-wave" form="choices" autocomplete="off">'));
  const help = spawnSync(process.execPath, ['build/src/cli/lithophun.js', '--help'], { encoding: 'utf8' });
  assert.match(help.stdout + help.stderr, /^Usage: node build\/src\/cli\/lithophun\.js <dome\|nightlight\|cylinder>/m);
  assert.ok(!/preset|wave/i.test(help.stdout + help.stderr), 'the Node command has no preset');
});

// ---- GX-03: the rules of GW-02, GW-04 and GW-06 after every order of changes, with the other presets among them.

/** GW-04: the three settings the preset sets, and the diameter, which goes with Fit diameter to photos (v1.1). */
type Key = keyof typeof SETS | 'diameter';
type Cylinder = Readonly<Record<Key, string>>;
type Change =
  | { kind: 'shape'; to: ProjectShape }
  | { kind: 'choose'; choice: PresetChoice }
  | { kind: 'own' }
  /** A project: of the cylinder, with its own settings, or of another shape, which leaves them. */
  | { kind: 'project'; shape: ProjectShape; cylinder?: Cylinder }
  /** The user sets one of the four, on the cylinder: the diameter only while Fit diameter to photos is off, as its box is read-only then. */
  | { kind: 'set'; key: Key; to: string }
  /** The picture on its way arrives, or cannot be loaded. */
  | { kind: 'arrives' }
  | { kind: 'fails' };

/** What the four read as the page opens: the cylinder's defaults. */
const AS_IT_OPENS: Cylinder = { diameter: '80', height: '120', fitDiameter: 'false', repeat: '1' };
const MAP: MapSettings = { photoKind: 'disc', facingAngle: '0', faceTilt: '90', photoTurn: '0' };
/** CY-41: what the diameter's box reads once a cylinder is built from a photo while Fit diameter to photos is on. */
const FITTED = 'fitted';
/** The page writes the fitted diameter into the box as each build of the cylinder from a photo comes back, while the switch is on. */
function built<T extends { shape: ProjectShape; photo: string | null; cylinder: Cylinder }>(p: T): T {
  return p.shape === 'cylinder' && p.photo !== null && p.cylinder.fitDiameter === 'true' && p.cylinder.diameter !== FITTED ? { ...p, cylinder: { ...p.cylinder, diameter: FITTED } } : p;
}
/** One form for the four and for what is kept, whatever the order of their keys. */
const canon = (x: Readonly<Record<string, string>> | null) => x && JSON.stringify(Object.fromEntries(Object.entries(x).sort()));

/** The page as far as these go, doing with the rules' answers what web/main.ts does: setPresets, loadPreset and setFields. */
interface Page {
  shape: ProjectShape;
  presets: PresetState;
  photo: string | null;
  cylinder: Cylinder;
}
/** setPresets: what the Great Wave's settings read before it set them goes back as it ends. */
function withPresets(p: Page, next: PresetState): Page {
  const back = settingsBack(p.presets, next, (key) => p.cylinder[key as Key]);
  return { ...p, presets: next, cylinder: { ...p.cylinder, ...(back ?? {}) } };
}
function pageAct(p: Page, c: Change): Page {
  switch (c.kind) {
    case 'shape': return withPresets({ ...p, shape: c.to }, presetForShape(p.presets, c.to));
    case 'choose': return { ...withPresets(p, choosePreset(p.presets, p.shape, c.choice)), photo: clearsPhoto(p.presets, p.shape, c.choice) ? null : p.photo };
    case 'own': return { ...withPresets(p, NO_PRESET), photo: 'cat.png' };
    case 'project': {
      const ended = withPresets(p, NO_PRESET);
      return { ...ended, shape: c.shape, photo: 'saved.png', cylinder: c.cylinder ?? ended.cylinder };
    }
    case 'set': return { ...p, cylinder: { ...p.cylinder, [c.key]: c.to } };
    case 'arrives': {
      // loadPreset: what the cylinder's settings read is taken and the settings worked out first; the state changes, the
      // fields of the preset's shape are set, and then what they read before is kept (GW-04).
      const before = p.cylinder;
      const settings = settingsOnArrival(p.presets);
      const picture = p.presets.loading!;
      const there = withPresets(p, pictureArrived(p.presets, '1', MAP));
      const set = picture.shape === 'cylinder' ? Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, String(value)])) : {};
      const page = { ...there, photo: picture.file, cylinder: { ...there.cylinder, ...set } };
      return withPresets(page, keptSettings(page.presets, settings, before));
    }
    case 'fails': return withPresets(p, photoStays(p.presets));
  }
}
const act = (p: Page, c: Change): Page => built(pageAct(p, c));

/** What GW-02, GW-04 and GW-06 say of the page, in the rules' own terms, with MP-04 and MP-05 for the other presets. */
interface Expected {
  shape: ProjectShape;
  inForce: Exclude<PresetChoice, 'photo'> | null;
  photo: string | null;
  /** A preset loaded that photo, so Your photo clears it. */
  presets: boolean;
  wait: string | null;
  cylinder: Cylinder;
  /** GW-04: the values that were there when the preset set the three, the diameter's with them. */
  kept: Cylinder | null;
}
const NIGHTLIGHT = 'mona-lisa-nightlight.png', COLOR = 'mona-lisa-color.png';
function pictureOf(preset: string | null, shape: ProjectShape): string | undefined {
  if (preset === 'great-wave') return shape === 'cylinder' ? FILE : undefined;
  if (preset === 'mona-lisa') return shape === 'nightlight' ? NIGHTLIGHT : shape === 'colour' ? COLOR : undefined;
  if (preset === 'moon') return shape === 'dome' ? 'moon.png' : undefined;
  return undefined;
}
const isOfPreset = (e: Expected) => e.inForce !== null && e.presets && SHAPE_NAMES.some((shape) => pictureOf(e.inForce, shape) === e.photo);
const otherPicture = (e: Expected) => e.inForce === 'mona-lisa' && isOfPreset(e) && ((e.shape === 'nightlight' && e.photo === COLOR) || (e.shape === 'colour' && e.photo === NIGHTLIGHT));
/** GW-04: whether a setting still reads what the preset set: 120 mm, on, 2. */
const stillSet = (key: keyof typeof SETS, reads: string) => (key === 'height' ? reads.trim() !== '' && Number(reads) === Number(SETS.height) : reads === SETS[key]);
/**
 * GW-04, MP-04: the preset ends. Each of the three goes back to the value kept if it still reads what the preset set,
 * and the diameter goes back when Fit diameter to photos goes back off; if the switch stays on, or the user turned it
 * off meanwhile, the diameter stays as it reads.
 */
function ended(e: Expected): Expected {
  const kept = e.kept;
  if (kept === null) return { ...e, inForce: null, wait: null };
  const cylinder: Record<Key, string> = { ...e.cylinder };
  for (const key of Object.keys(SETS) as (keyof typeof SETS)[]) if (stillSet(key, e.cylinder[key])) cylinder[key] = kept[key];
  if (stillSet('fitDiameter', e.cylinder.fitDiameter) && kept.fitDiameter === 'false') cylinder.diameter = kept.diameter;
  return { ...e, inForce: null, wait: null, cylinder, kept: null };
}
function rulesFollow(e: Expected, c: Change): Expected {
  switch (c.kind) {
    case 'shape': {
      // GW-06: a change of shape does not end a preset; the photo stays. MP-05 for the Mona Lisa's two pictures.
      const now = { ...e, shape: c.to };
      if (otherPicture(now)) return { ...now, wait: pictureOf('mona-lisa', c.to)! };
      if (isOfPreset(e)) return { ...now, wait: null };
      return { ...now, wait: pictureOf(e.inForce, c.to) ?? e.wait };
    }
    case 'choose':
      // GW-06: Your photo ends the preset, and clears a photo that a preset loaded; a preset ends the one before it.
      if (c.choice === 'photo') return { ...ended(e), photo: e.presets ? null : e.photo, presets: false };
      return { ...ended(e), inForce: c.choice, wait: pictureOf(c.choice, e.shape)! };
    case 'own': return { ...ended(e), photo: 'cat.png', presets: false };
    // GW-04: a project ends the preset before its own settings are set, so a cylinder project's settings stand.
    case 'project': {
      const before = ended(e);
      return { ...before, shape: c.shape, photo: 'saved.png', presets: false, cylinder: c.cylinder ?? before.cylinder };
    }
    case 'set': return { ...e, cylinder: { ...e.cylinder, [c.key]: c.to } };
    case 'arrives': {
      // GW-02, GW-04: the Great Wave's picture sets the three, once while it is in force, and keeps what was there, the diameter with them.
      const sets = e.wait === FILE && e.kept === null;
      return { ...e, photo: e.wait, presets: true, wait: null, cylinder: sets ? { ...e.cylinder, ...SETS } : e.cylinder, kept: sets ? e.cylinder : e.kept };
    }
    // GW-02: it cannot be loaded: the choice goes back to Your photo, the photo that was there stays, no setting changes.
    case 'fails': return { ...ended(e), presets: false };
  }
}
const follow = (e: Expected, c: Change): Expected => built(rulesFollow(e, c));
const reads = (e: Expected, shape: ProjectShape): PresetChoice => (pictureOf(e.inForce, shape) ? e.inForce! : 'photo');
function possible(e: Expected, c: Change): boolean {
  if (c.kind === 'shape') return c.to !== e.shape;
  if (c.kind === 'arrives' || c.kind === 'fails') return e.wait !== null;
  if (c.kind === 'set') return e.shape === 'cylinder' && e.cylinder[c.key] !== c.to && (c.key !== 'diameter' || e.cylinder.fitDiameter === 'false');
  if (c.kind !== 'choose') return true;
  // Every shape has a Preset choice now (GW-01).
  return (c.choice === 'photo' || pictureOf(c.choice, e.shape) !== undefined) && reads(e, e.shape) !== c.choice;
}
/** GX-03's pass: what every Preset choice shows, which photo is loaded, what the four read and what is kept, and what the page waits for. */
function agrees(page: Page, e: Expected, where: () => string): void {
  const is = {
    shape: page.shape, photo: page.photo, reads: SHAPE_NAMES.map((shape) => shownPreset(page.presets, shape)).join(), cylinder: canon(page.cylinder),
    kept: canon(page.presets.settingsBefore), wait: page.presets.loading?.file ?? null, held: replacesPicture(page.presets),
  };
  const held = otherPicture(e);
  const said: typeof is = {
    shape: e.shape, photo: e.photo, reads: SHAPE_NAMES.map((shape) => reads(e, shape)).join(), cylinder: canon(e.cylinder),
    kept: canon(e.kept), wait: held ? pictureOf('mona-lisa', e.shape)! : e.wait, held,
  };
  if ((Object.keys(is) as (keyof typeof is)[]).some((key) => is[key] !== said[key])) assert.deepEqual(is, said, where());
}
const named = (c: Change): string => Object.values(c).map((v) => (typeof v === 'object' ? Object.values(v).join('/') : v)).join(' ');

const CHANGES: readonly Change[] = [
  ...SHAPE_NAMES.map((shape): Change => ({ kind: 'shape', to: shape })),
  ...(['photo', 'great-wave', 'mona-lisa', 'moon'] as const).map((choice): Change => ({ kind: 'choose', choice })),
  { kind: 'own' },
  { kind: 'project', shape: 'cylinder', cylinder: { diameter: '90', height: '120', fitDiameter: 'false', repeat: '2' } },
  { kind: 'project', shape: 'cylinder', cylinder: { diameter: '75', ...SETS } },
  { kind: 'project', shape: 'nightlight' },
  // The user's own values: another, or what the preset sets, also written another way (120.0 reads 120); a diameter
  // that is not the default, and the default.
  ...([['height', '100'], ['height', '120.0'], ['fitDiameter', 'false'], ['fitDiameter', 'true'], ['repeat', '2'], ['repeat', '1'], ['diameter', '120'], ['diameter', '80']] as const).map(([key, to]): Change => ({ kind: 'set', key, to })),
];
const PAGE: Page = { shape: 'cylinder', presets: NO_PRESET, photo: null, cylinder: AS_IT_OPENS };
const RULES: Expected = { shape: 'cylinder', inForce: null, photo: null, presets: false, wait: null, cylinder: AS_IT_OPENS, kept: null };

test('GX-03: every order of three changes, from each shape, each picture coming, failing or still on its way: what every Preset choice shows, the photo, and what Height, Fit diameter to photos, Repeat and the diameter read', () => {
  const kinds = new Set<string>();
  let orders = 0;
  const every = (page: Page, e: Expected, path: string[], left: number): void => {
    if (left === 0) {
      orders++;
      return;
    }
    for (const c of CHANGES) {
      if (!possible(e, c)) continue;
      kinds.add(c.kind === 'set' ? c.key : c.kind);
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
  for (const shape of SHAPE_NAMES) {
    every({ ...PAGE, shape }, { ...RULES, shape }, [`the ${shape}`], 3);
    every({ ...PAGE, shape, photo: 'cat.png' }, { ...RULES, shape, photo: 'cat.png' }, [`the ${shape} with a photo of the user's own`], 3);
  }
  assert.ok(orders > 10000, `${orders} orders`);
  assert.deepEqual([...kinds].sort(), ['arrives', 'choose', 'diameter', 'fails', 'fitDiameter', 'height', 'own', 'project', 'repeat', 'shape']);
});

test('GX-03: the same after every order of changes, whatever its length: every state the changes reach, and every change from each', () => {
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
      const page = act(state.page, c), e = follow(state.e, c);
      const { there, loading, inForce, settingsBefore } = page.presets;
      const key = JSON.stringify([there?.id, loading?.id, inForce, canon(settingsBefore), page.shape, page.photo, canon(page.cylinder), e.presets, e.wait, canon(e.kept)]);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ page, e, from: state, by: named(c) });
    }
  }
  assert.ok(seen.size > 2000 && made > 20000, `${seen.size} states, ${made} changes`);
});

type Step = Change | 'loads';
const pageAfter = (...steps: readonly Step[]): Page => steps.reduce<Page>((p, s) => act(p, s === 'loads' ? { kind: 'arrives' } : s), PAGE);
const to = (shape: ProjectShape): Change => ({ kind: 'shape', to: shape });
const choose = (choice: PresetChoice): Change => ({ kind: 'choose', choice });
const set = (key: Key, value: string): Change => ({ kind: 'set', key, to: value });

test('GW-02, GW-04, GW-06: the steps the rules give, one by one, and GX-04\'s order', () => {
  // The four as the cylinder's settings show them: the diameter, Height, Fit diameter to photos and Repeat.
  const walk = (...steps: readonly Step[]) => {
    const p = pageAfter(...steps);
    const c = p.cylinder;
    return { photo: p.photo, cylinder: [c.diameter, c.height, c.fitDiameter, c.repeat].join(' '), reads: SHAPE_NAMES.map((shape) => shownPreset(p.presets, shape)).join(), waits: p.presets.loading?.file ?? null };
  };
  const wave = 'great-wave,photo,photo,photo', none = 'photo,photo,photo,photo';
  // GX-04: the cylinder, then The Great Wave: the picture twice round, 120 mm tall, the fitted diameter in its box; the
  // nightlight shade keeps the photo, and its choice reads Your photo; back on the cylinder, Your photo clears it, and
  // the three are as before, and so is the diameter, also when it was not the default.
  const wavy = [choose('great-wave'), 'loads'] as const;
  assert.deepEqual(walk(choose('great-wave')), { photo: null, cylinder: '80 120 false 1', reads: wave, waits: FILE });
  assert.deepEqual(walk(...wavy), { photo: FILE, cylinder: 'fitted 120 true 2', reads: wave, waits: null });
  assert.deepEqual(walk(...wavy, to('nightlight')), { photo: FILE, cylinder: 'fitted 120 true 2', reads: wave, waits: null });
  assert.deepEqual(walk(...wavy, to('nightlight'), to('cylinder')), { photo: FILE, cylinder: 'fitted 120 true 2', reads: wave, waits: null });
  assert.deepEqual(walk(...wavy, to('nightlight'), to('cylinder'), choose('photo')), { photo: null, cylinder: '80 120 false 1', reads: none, waits: null });
  assert.deepEqual(walk(set('diameter', '120'), ...wavy, to('nightlight'), to('cylinder'), choose('photo')), { photo: null, cylinder: '120 120 false 1', reads: none, waits: null });
  // It cannot be loaded: Your photo again, the photo that was there stays, and nothing changes.
  assert.deepEqual(walk({ kind: 'own' }, set('repeat', '2'), set('diameter', '120'), choose('great-wave'), { kind: 'fails' }), { photo: 'cat.png', cylinder: '120 120 false 2', reads: none, waits: null });
  // A value the user chooses while it is in force lasts, also after a change of shape and back, and after it ends.
  assert.deepEqual(walk(...wavy, set('height', '100'), to('dome'), to('cylinder')), { photo: FILE, cylinder: 'fitted 100 true 2', reads: wave, waits: null });
  assert.deepEqual(walk(set('diameter', '120'), ...wavy, set('height', '100'), choose('photo')), { photo: null, cylinder: '120 100 false 1', reads: none, waits: null });
  // The user turned Fit diameter off meanwhile: it stays off, and the diameter stays as it reads, the fitted one; a
  // Repeat the user chose meanwhile stays too, though it was 2 before the preset.
  assert.deepEqual(walk(set('diameter', '120'), set('repeat', '2'), ...wavy, set('fitDiameter', 'false'), set('repeat', '1'), { kind: 'own' }), { photo: 'cat.png', cylinder: 'fitted 120 false 1', reads: none, waits: null });
  assert.deepEqual(walk(set('diameter', '120'), ...wavy, set('fitDiameter', 'false'), set('diameter', '95'), choose('photo')), { photo: null, cylinder: '95 120 false 1', reads: none, waits: null });
  // What was there before it goes back, whatever it was, once each still reads what the preset set: also 120.0. With
  // the switch on before, it stays on, and so does the fitted diameter.
  const mine = [set('height', '90'), set('fitDiameter', 'true'), set('repeat', '2')] as const;
  assert.deepEqual(walk(...mine, ...wavy), { photo: FILE, cylinder: 'fitted 120 true 2', reads: wave, waits: null });
  assert.deepEqual(walk(...mine, ...wavy, set('height', '120.0'), choose('photo')), { photo: null, cylinder: 'fitted 90 true 2', reads: none, waits: null });
  // Whatever the shape it ends on: another preset, a photo of the user's own, or a project, which ends it first.
  const yours = [set('diameter', '120'), set('height', '90'), set('repeat', '2')] as const;
  assert.deepEqual(walk(...yours, ...wavy, to('dome'), choose('moon')), { photo: FILE, cylinder: '120 90 false 2', reads: 'photo,photo,moon,photo', waits: 'moon.png' });
  assert.deepEqual(walk(...yours, ...wavy, to('nightlight'), choose('mona-lisa'), 'loads'), { photo: NIGHTLIGHT, cylinder: '120 90 false 2', reads: 'photo,mona-lisa,photo,mona-lisa', waits: null });
  assert.deepEqual(walk(...yours, ...wavy, { kind: 'own' }), { photo: 'cat.png', cylinder: '120 90 false 2', reads: none, waits: null });
  assert.deepEqual(walk(...yours, ...wavy, { kind: 'project', shape: 'cylinder', cylinder: { diameter: '90', height: '120', fitDiameter: 'false', repeat: '2' } }), { photo: 'saved.png', cylinder: '90 120 false 2', reads: none, waits: null });
  assert.deepEqual(walk(...yours, ...wavy, { kind: 'project', shape: 'cylinder', cylinder: { diameter: '75', ...SETS } }), { photo: 'saved.png', cylinder: 'fitted 120 true 2', reads: none, waits: null });
  // Chosen again after it has ended, it starts afresh: what is there then is what goes back.
  assert.deepEqual(walk(...wavy, set('height', '100'), choose('photo'), set('diameter', '110'), ...wavy, choose('photo')), { photo: null, cylinder: '110 100 false 1', reads: none, waits: null });
  // A preset on another shape, chosen first, ends with it; the Great Wave's picture takes the place of its photo once it comes.
  assert.deepEqual(walk(to('dome'), choose('moon'), 'loads', to('cylinder'), choose('great-wave')), { photo: 'moon.png', cylinder: '80 120 false 1', reads: wave, waits: FILE });
  assert.deepEqual(walk(to('dome'), choose('moon'), 'loads', to('cylinder'), ...wavy), { photo: FILE, cylinder: 'fitted 120 true 2', reads: wave, waits: null });
});

// ---- The page's code, as the rules have it.

test('GW-01 to GW-06: the page\'s code: the cylinder\'s choice is written from the one state, its picture loads as the others\' do, and the three settings are kept and put back where Saturation is', () => {
  const body = (name: string) => {
    const start = main.indexOf(`function ${name}(`);
    assert.ok(start >= 0, name);
    return main.slice(start, main.indexOf('\n}\n', start));
  };
  assert.ok(main.includes("const PRESET_IDS = { dome: 'dm-preset', nightlight: 'nl-preset', colour: 'cp-preset', cylinder: 'cy-preset' } as const;"));
  // GW-04: put back as the preset ends, where the state changes, as MP-10's Saturation is; what follows the three, as the
  // diameter's box and the photo fit, follows. What they read is kept where the preset sets them, and only there.
  assert.match(body('setPresets'), /^function setPresets\(next: PresetState\): void \{\s*const back = settingsBack\(presets, next, cylinderReads\);\s*if \(back !== null\) \{\s*setFields\('cylinder', back\);\s*showShape\(\);\s*updateEnds\(\);\s*\}\s*const saturation = saturationBack/);
  assert.match(body('loadPreset'), /const before = Object\.fromEntries\(SHAPE_FIELDS\.cylinder\.map\(\(f\) => \[f\.key, cylinderReads\(f\.key\)\]\)\);\s*const settings = settingsOnArrival\(presets\);[^]*setFields\(preset\.shape, settings\);\s*setPresets\(keptSettings\(presets, settings, before\)\);/);
  assert.equal(main.match(/keptSettings\(/g)?.length, 1);
  assert.match(body('cylinderReads'), /return f\.kind === 'switch' \? String\(isOn\(f\.id\)\) : f\.kind === 'choice' \? choice\(f\.id\) : \$<HTMLInputElement>\(f\.id\)\.value;/);
  assert.match(body('setFields'), /else if \(f\.kind === 'switch'\) \$<HTMLInputElement>\(f\.id\)\.checked = String\(settings\[f\.key\]\) === 'true';/);
  // GW-03, GW-06: the choice and its lines follow the one state.
  assert.match(body('showPreset'), /const wave = shownPreset\(presets, 'cylinder'\);\s*setChoice\(PRESET_IDS\.cylinder, wave\);\s*\$\(`\$\{PRESET_IDS\.cylinder\}-about`\)\.hidden = wave === 'photo';/);
  // GW-01: its row has its handler, and is not among the choices that rebuild the job; its status line is presetStatus's.
  assert.ok(main.includes("for (const r of radios(PRESET_IDS.cylinder)) r.addEventListener('change', () => void presetChosen('cylinder')); // GW-01"));
  assert.ok(main.includes('if (el.name === PRESET_IDS.cylinder) continue; // GW-01: so does the cylinder\'s'));
  assert.match(body('presetStatus'), /for \(const \[kind, id\] of Object\.entries\(PRESET_IDS\)\)/);
  assert.ok(html.includes('<div id="cy-preset-status" class="hint" aria-live="polite"></div>'));
});

// ---- GX-07: the Licenses page, the gallery and the read-me.

test('GX-07, GW-07: after the Mona Lisa pictures, the Licenses page has "The Great Wave picture" and its three paragraphs, word for word, as input P6\'s SOURCE.txt has them, the last of the pictures', async () => {
  const page = site.licencesHtml('.');
  const at = page.indexOf('<section id="great-wave">');
  assert.ok(at > page.indexOf('<section id="mona-lisa">') && page.indexOf('<section id="mona-lisa">') > 0, 'after the Mona Lisa pictures');
  // AT-38 (Auto tone v1.1): the face finder's section follows the pictures.
  assert.equal(page.slice(at, page.indexOf('<section id="face-finder">')), [
    '<section id="great-wave">',
    '<h2>The Great Wave picture</h2>',
    '<p>The Great Wave off Kanagawa (Kanagawa oki nami ura), from Thirty-six Views of Mount Fuji, after Katsushika Hokusai (1760–1849): a woodblock recut of about 1930 by unknown copyists. Scan via Wikimedia Commons.</p>',
    '<p>License: public domain (Public Domain Mark 1.0). The print was published before 1931, and the scan is a faithful reproduction of a two-dimensional work in the public domain. Source page: https://commons.wikimedia.org/wiki/File:The_Great_Wave_off_Kanagawa.jpg.</p>',
    '<p>The Great Wave preset loads great-wave-cylinder.png as the photo great-wave.png. It was made from that scan as an 8-bit grayscale PNG, 2600 × 1606. The sky above the wave and the water below the boats were trimmed to make it 1.62 to 1. It was turned to black and white with its warm tones darkened, so that the sky, the clouds and the boats stand apart from the white foam, and its tones were stretched to use the whole range.</p>',
    '</section>',
    '',
    '<!-- AT-38: Auto tone\'s face finder, and its cascade, input F1, with its license as inputs/F1/LICENSE gives it. -->',
    '',
  ].join('\n'));
  const source = await text('inputs/P6/SOURCE.txt');
  assert.equal(/^Source page: (.+)$/m.exec(source)![1], 'https://commons.wikimedia.org/wiki/File:The_Great_Wave_off_Kanagawa.jpg');
  assert.match(source, /^Made from: The_Great_Wave_off_Kanagawa\.jpg$/m);
});

test('GX-07, GW-09: the gallery features the Great Wave: its first two captions, and the line after the one on placeholders', () => {
  const gallery = site.pageText('.', 'gallery.html');
  assert.deepEqual([...gallery.matchAll(/<figcaption>([^<]+)<\/figcaption>/g)].map((m) => m[1]), [
    'The Great Wave cylinder, light off', 'The Great Wave cylinder, light on', 'Nightlight shade, light off', 'Nightlight shade, light on', 'Dome light, light off', 'Dome light, light on',
  ]);
  const placeholders = '<p>The pictures here are placeholders: photos of real prints are coming soon.</p>';
  const after = gallery.slice(gallery.indexOf(placeholders) + placeholders.length).replace(/^\s*<!--[\s\S]*?-->/, '').trimStart();
  assert.ok(after.startsWith("<p>The featured print is the cylinder's preset The Great Wave, 117 mm across and 120 mm tall. To print the same, choose Cylinder, then The Great Wave under Preset, on the Start tab.</p>"));
  // The cylinder's two placeholders stay as their pictures.
  assert.ok(gallery.includes('<img src="gallery/cylinder-off.svg" width="400" height="300" alt="Photo coming soon">'));
});

test('GX-07, GW-08: the read-me\'s line on the cylinder and its Licenses section; the source release publishes input P6', async () => {
  const readme = await text('README.md');
  assert.ok(readme.includes('\n- a cylinder lamp shade, with a fitter for a lamp socket and with a Great Wave preset;\n'));
  const licenses = readme.slice(readme.indexOf('\n## Licenses\n'));
  assert.ok(licenses.includes(' The Great Wave picture in `inputs/P6/` is in the public domain, as its `SOURCE.txt` says. '));
  // NOTICE stays as it is: it does not name the picture.
  assert.ok(!/wave|hokusai|P6/i.test(await text('NOTICE')));
  // SR-02, SR-03: P6's SOURCE.txt as published starts at its File: line.
  const source = await text('inputs/P6/SOURCE.txt');
  const published = source.slice(source.search(/^File:/m));
  assert.ok(published.startsWith(`File: ${FILE}\n`) && source.length > published.length);
});
