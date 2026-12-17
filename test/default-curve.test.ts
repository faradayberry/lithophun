// The default curve (default curve addendum v1.0) in Node: DC-01's default for each kind of filament; DC-03 and DC-04
// for every change of filament, with the curve at its default and at each other choice, with and without a preset in
// force (DD-01); DC-06's and DC-07's texts (DD-02); and the page's code. The rules step by step on the page's own
// sequence, with presets, projects and Reset tone, are test/preset-tone.test.ts's DD-01 and TQ-02. DD-03 needs a browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

import { CURVE_NAMES, curveFollows, defaultCurve } from '../src/default-curve.js';
import { GENERIC_WHITE, type StoredProfileSpec } from '../src/profile.js';
import { AUTO_TONE_RUNNING, AutoToneState } from '../src/auto-tone.js';
import type { PresetToneKept } from '../src/preset-tone.js';
import { SavedFilaments } from '../src/saved-profiles.js';
import { SavedSection } from '../src/saved-section.js';
import type { LibraryEntry } from '../src/library.js';
import type { KeyValueStore } from '../src/tone-store.js';
import type { ToneCurve } from '../src/photo.js';

const text = async (path: string) => new TextDecoder().decode(await readFile(path));

test('DC-01: the default curve on the page is Linear with the generic white, and Perceptual with any other filament, however it came; the Node command keeps Linear', () => {
  assert.equal(defaultCurve(GENERIC_WHITE), 'linear');
  // Calibrated, loaded from a file, taken from the library or come with a project: each is a profile of its own.
  const own: StoredProfileSpec = { kind: 'stored', name: 'Filament 2026-12-17', measured: '2026-12-17', points: [[0.4, 0.8], [2.4, 0.4], [4.8, 0.15]] };
  assert.equal(defaultCurve(own), 'perceptual');
  assert.equal(defaultCurve({ kind: 'stored', name: 'Generic white', points: [[0.4, 0.8], [4.8, 0.1]] }), 'perceptual', 'a saved profile, whatever its name');
  const help = spawnSync(process.execPath, ['build/src/cli/lithophun.js', '--help'], { encoding: 'utf8' });
  assert.match(help.stdout + help.stderr, /--curve linear\|transmission\|perceptual +\(default linear\)/);
});

const KEPT = (curve: string): PresetToneKept => ({ preset: 'moon', picture: 'moon', before: { curve, brightness: '0', contrast: '0', gamma: '1' }, set: { curve: 'perceptual', brightness: '0', contrast: '0.1', gamma: '0.35' } });

test('DC-03: at a change of filament, a curve that reads the default for the filament before takes the default for the new one; a curve the user chose stays', () => {
  const curves: ToneCurve[] = ['linear', 'transmission', 'perceptual'];
  const moves = (before: ToneCurve, now: ToneCurve) => curves.map((c) => `${c}→${curveFollows(c, before, now, null).curve}`).join(' ');
  // From the generic white to another filament, and back.
  assert.equal(moves('linear', 'perceptual'), 'linear→perceptual transmission→transmission perceptual→perceptual');
  assert.equal(moves('perceptual', 'linear'), 'linear→linear transmission→transmission perceptual→linear');
  // Between two others, or two generic whites: the default is the same, and nothing moves.
  assert.equal(moves('perceptual', 'perceptual'), 'linear→linear transmission→transmission perceptual→perceptual');
  assert.equal(moves('linear', 'linear'), 'linear→linear transmission→transmission perceptual→perceptual');
  for (const c of curves) assert.equal(curveFollows(c, 'linear', 'perceptual', null).kept, null);
});

test('DC-04: with a preset in force that set the tone, the curve stays on Perceptual while it reads what the preset set, and the curve kept for its end follows in its place; a curve the user changed follows as any other', () => {
  const after = (shown: string, kept: string, before: ToneCurve, now: ToneCurve) => {
    const r = curveFollows(shown, before, now, KEPT(kept));
    return `${r.curve}, kept ${r.kept!.before.curve}`;
  };
  // The shown curve reads what the preset set: it stays; the kept one follows, or stays if the user chose it.
  assert.equal(after('perceptual', 'linear', 'linear', 'perceptual'), 'perceptual, kept perceptual');
  assert.equal(after('perceptual', 'perceptual', 'perceptual', 'linear'), 'perceptual, kept linear');
  assert.equal(after('perceptual', 'transmission', 'linear', 'perceptual'), 'perceptual, kept transmission');
  assert.equal(after('perceptual', 'perceptual', 'linear', 'perceptual'), 'perceptual, kept perceptual');
  // The shown curve no longer reads what the preset set: it follows as any other; so does the kept one.
  assert.equal(after('linear', 'linear', 'linear', 'perceptual'), 'perceptual, kept perceptual');
  assert.equal(after('transmission', 'linear', 'linear', 'perceptual'), 'transmission, kept perceptual');
  // Only the curve of what is kept changes, and only when it moves.
  const r = curveFollows('perceptual', 'linear', 'perceptual', KEPT('linear'));
  assert.deepEqual(r.kept, { ...KEPT('linear'), before: { ...KEPT('linear').before, curve: 'perceptual' } });
  const same = KEPT('transmission');
  assert.equal(curveFollows('perceptual', 'linear', 'perceptual', same).kept, same);
  assert.equal(curveFollows('perceptual', 'perceptual', 'perceptual', same).kept, same);
});

/** A stand-in for the browser's local storage. */
class Storage implements KeyValueStore {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, String(value));
  }
}

const LEAD_NAME = 'Sunlu PLA Meta White Bambu X1C 202 0.4';
const entry = (): LibraryEntry => ({
  profile: { kind: 'stored', name: LEAD_NAME, measured: '2026-12-06', points: [[0.4, 0.510244], [0.8, 0.398289], [4.8, 0.071657]] },
  photo: 'sunlu-pla-meta-white-bambu-x1c-202-0-4.jpg',
  corners: [[1155.73, 357.58], [41.11, 363.9], [42.69, 136.28], [1150.99, 139.2]],
  library: { manufacturer: 'Sunlu', materialType: 'PLA', materialName: 'Meta White', printer: 'Bambu X1C', temperatureC: 202, nozzleMm: 0.4, license: 'CC0-1.0', added: '2026-12-16' },
});

test('DC-06: a message that a profile is now in use ends by saying what DC-03 did to the curve shown; FC-05\'s sentence comes only while the curve is still Linear', () => {
  const filaments = new SavedFilaments(new Storage());
  const section = new SavedSection(filaments, false, null);
  filaments.add({ kind: 'stored', name: 'Mine', points: [[0.4, 0.8], [2.4, 0.4], [4.8, 0.15]] });
  filaments.add({ kind: 'stored', name: 'Other', points: [[0.4, 0.7], [4.8, 0.1]] });
  const said = () => section.said.map((s) => s.text).join(' ');
  /** A Use as the page makes it: the message, then the curve shown before and after the page followed the change. */
  const use = (work: () => void, before: ToneCurve | null, after: ToneCurve | null) => {
    work();
    section.curveFollowed(before, after);
    return said();
  };
  // SF-10: from the generic white, the default Linear becomes Perceptual; back again, Linear.
  assert.equal(use(() => section.use('Mine', true), 'linear', 'perceptual'), '"Mine" is now in use. The tone curve is now Perceptual.');
  assert.equal(use(() => section.use(null, false), 'perceptual', 'linear'), 'Generic white is now in use. The tone curve is now Linear.');
  // The curve did not move: Linear chosen with a profile of one's own keeps FC-05's sentence; another curve has none.
  filaments.use('Mine');
  assert.equal(use(() => section.use('Other', true), 'linear', 'linear'), '"Other" is now in use. The tone curve is Linear, so this changes only the lit preview.');
  assert.equal(use(() => section.use('Mine', false), 'transmission', 'transmission'), '"Mine" is now in use.');
  assert.equal(use(() => section.use(null, false), 'transmission', 'transmission'), 'Generic white is now in use.');
  // LB-33: the library's Use, saving its copy, from the generic white.
  section.loaded([entry()]);
  assert.equal(use(() => section.useEntry(LEAD_NAME, true), 'linear', 'perceptual'), `"${LEAD_NAME}" is now in use, and saved in this browser. The tone curve is now Perceptual.`);
  filaments.use(null);
  assert.equal(use(() => section.useEntry(LEAD_NAME, false), 'perceptual', 'perceptual'), `"${LEAD_NAME}" is now in use.`);
  // On the color panel no curve shows (CO-12), and nothing is said of it.
  filaments.use(null);
  assert.equal(use(() => section.use('Mine', false), null, null), '"Mine" is now in use.');
  // Only the message of a Use ends so: not one said since, and not a Use that changed nothing.
  section.use(null, false);
  section.say('Renamed "A" to "B".');
  section.curveFollowed('perceptual', 'linear');
  assert.equal(said(), 'Renamed "A" to "B".');
  section.use(null, false);
  section.curveFollowed('linear', 'perceptual');
  assert.equal(said(), 'Renamed "A" to "B".', 'the generic white was in use already');
  assert.deepEqual(CURVE_NAMES, { linear: 'Linear', transmission: 'Transmission', perceptual: 'Perceptual' });
});

test('DC-07: while Auto tone runs, for photos and for maps, the line says "Finding the best settings…"', () => {
  assert.equal(AUTO_TONE_RUNNING, 'Finding the best settings…');
  for (const search of ['photos', 'maps'] as const) {
    const state = new AutoToneState();
    state.press('uses', true, search);
    assert.equal(state.line, 'Finding the best settings…', search);
  }
});

test('DC-02 to DC-06: the page\'s code: the default at opening, the curve following every change of filament where the Tone section does, a project\'s own curve, and the Use\'s message once the change is followed', async () => {
  const main = await text('web/main.ts'), saved = await text('web/saved-filaments.ts');
  const body = (name: string) => {
    const start = main.indexOf(`function ${name}(`);
    assert.ok(start >= 0, name);
    return main.slice(start, main.indexOf('\n}\n', start));
  };
  // DC-02.
  assert.ok(main.includes('applyToneFields({ ...TONE_FIELD_DEFAULTS, curve: defaultCurve(filaments.white()), profile: filaments.used });'));
  // DC-03, DC-04: every change of filament reaches toneChanged (changeFilaments, Reset tone), where TP-04 goes first.
  assert.match(body('toneChanged'), /followFilament\(\);\s*followCurve\(\);/);
  assert.match(body('followCurve'), /const before = curveDefaultWas;\s*curveDefaultWas = defaultCurve\(filaments\.white\(\)\);\s*const now = curveFollows\(choice\('tone-curve'\), before, curveDefaultWas, toneKept\);\s*toneKept = now\.kept;\s*if \(now\.curve !== choice\('tone-curve'\)\) setTone\(\{ curve: now\.curve \}\);/);
  assert.ok(main.includes('let curveDefaultWas = defaultCurve(filaments.white());'));
  // DC-05: a project's own curve stands, whatever filament it brings.
  assert.match(body('applyProject'), /applyToneFields\(\{ tMin: String\(t\.tMin\)[^\n]*curve: t\.curve, profile: filaments\.used \}\);\s*curveDefaultWas = defaultCurve\(filaments\.white\(\)\);[^\n]*\n\s*toneChanged\(\);/);
  assert.equal(main.match(/\bcurveDefaultWas = /g)?.length, 3, 'its declaration, followCurve and applyProject');
  // DC-06: both Uses, the saved profile's and the library's, end with what the curve did; the color panel shows none.
  assert.match(saved, /function useProfile\(work: \(\) => void\): void \{\s*const before = host\.curve\(\);\s*host\.change\(work\);\s*section\.curveFollowed\(before, host\.curve\(\)\);\s*draw\(\);/);
  assert.ok(saved.includes("if (does === 'use') useProfile(() => section.use(kind === 'generic' ? null : name, host.linear()));"));
  assert.ok(saved.includes("if (does === 'use') useProfile(() => section.useEntry(name, host.linear()));"));
  assert.ok(!/host\.change\(\(\) => section\.use/.test(saved));
  assert.ok(main.includes("curve: () => (shape() !== 'colour' ? (choice('tone-curve') as ToneCurve) : null), // DC-06"));
});
