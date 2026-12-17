// Auto tone for photos and art (Auto tone for photos and art addendum v1.0) in Node: AQ-01's twelve cases; the search's
// parts one by one (AP-02 to AP-08); and AQ-02: which search runs for each shape and photo kind (AP-01), and AP-09's
// messages. AP-10's presets, with Auto tone straight after them, are test/preset-tone.test.ts's TQ-01, and version
// 1.3's search itself test/auto-tone.test.ts's AT-21 and AT-27. AQ-03 and AQ-04 need a browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { decodePng, type Rgba8 } from '../src/png.js';
import { dec, lightness, toneMapper, type ToneSettings } from '../src/photo.js';
import { genericWhite, profileFrom, profileJson, profileOfFile, type FilamentProfile } from '../src/profile.js';
import {
  AUTO_TONE_RUNNING, AUTO_TONE_SAME, AutoToneState, GAMMA_STEPS, holdsValues, PHOTO_TONE_SAME, photosText, toneSearchFor, workingPicture, type AutoToneResult,
  type ToneSearch, type ToneTexts, type WorkingPicture,
} from '../src/auto-tone.js';
import { faceWeights, readCascade, type Detection } from '../src/face-finder.js';
import {
  faceBlocks, PHOTO_BRIGHTNESS_STEPS, PHOTO_CONTRAST_STEPS, PHOTO_GAMMA_STEPS, PHOTO_TONE_BINS, photoGoal, photoMeasurer, photoScore, photoTables, photoTone,
  photoToneBin, reaches, searchPhotoTone, type PhotoMeasures, type PhotoTables, type PhotoToneResult,
} from '../src/photo-tone.js';
import { SHAPE_NAMES } from '../src/panel-tabs.js';

const text = async (path: string) => new TextDecoder().decode(await readFile(path));
const png = async (path: string): Promise<Rgba8> => decodePng(new Uint8Array(await readFile(path)), inflateSync);
const MONA = 'inputs/P5/mona-lisa-nightlight.png';
const WAVE = 'inputs/P6/great-wave-cylinder.png';
const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';

/** AQ-01: "Sunlu" is the library entry of AT-21. */
async function sunlu(): Promise<FilamentProfile> {
  const spec = profileOfFile(profileJson(await text('library/sunlu-pla-meta-white-bambu-x1c-202-0-4.json')));
  assert.equal(spec.name, 'Sunlu PLA Meta White Bambu X1C 202 0.4');
  return profileFrom(spec);
}

const near = (a: number, b: number, what: string, within = 1e-12) => assert.ok(Math.abs(a - b) <= within, `${what}: ${a}, not ${b}`);

// ---- AQ-01: the twelve worked cases.

test('AQ-01: the search in Node on its twelve cases: each winner and its score to five decimals, 39,729 settings, and with Negative each winner the same', { timeout: 900000 }, async () => {
  const mona = await png(MONA), wave = await png(WAVE), cats = await png(P1);
  const profile = await sunlu();
  const finder = readCascade(new Uint8Array(await readFile('inputs/F1/facefinder')));
  const base: ToneSettings = { curve: 'perceptual', polarity: 'positive', tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1 };
  const thin = { tMin: 0.6, tMax: 2.4 };
  // Each case: its photo, its settings, Favor faces on or off, the winner and score it gives, and the faces found.
  const cases: [string, Rgba8, ToneSettings, boolean, string, number | null][] = [
    ['(1)', mona, { ...base, profile }, true, '-0.02, 0.15, 1.07; 0.78306', 1],
    ['(2)', mona, base, true, '-0.02, 0.15, 1.07; 0.78265', 1],
    ['(3)', mona, { ...base, profile }, false, '0.04, 0.1, 0.87; 0.71180', null],
    ['(4)', wave, { ...base, profile }, true, '-0.2, 0.1, 0.62; 0.74800', 0],
    ['(5)', wave, base, true, '-0.2, 0.1, 0.62; 0.74787', 0],
    ['(6)', cats, base, true, '-0.12, 0.05, 0.93; 0.69637', 0],
    ['(7)', mona, { ...base, curve: 'linear' }, true, '-0.02, 0.15, 1.23; 0.76658', 1],
    ['(8)', wave, { ...base, curve: 'linear', profile }, true, '-0.06, 0.05, 0.57; 0.71781', 0],
    ['(9)', cats, { ...base, curve: 'linear', ...thin, profile }, true, '-0.12, 0.05, 1.32; 0.67946', 0],
    ['(10)', mona, { ...base, curve: 'transmission' }, true, '-0.02, 0.15, 2.14; 0.77191', 1],
    ['(11)', wave, { ...base, curve: 'transmission', profile }, true, '-0.14, 0.1, 0.66; 0.72981', 0],
    ['(12)', cats, { ...base, curve: 'transmission', ...thin, profile }, true, '-0.12, 0.05, 1.87; 0.69483', 0],
  ];
  for (const [name, image, tone, favor, want, faces] of cases) {
    const r = photoTone([image], tone, favor ? finder : null)!;
    assert.equal(`${r.brightness}, ${r.contrast}, ${r.gamma}; ${r.score.toFixed(5)}`, want, name);
    assert.equal(r.tried, 39_729, name);
    assert.equal(r.faces, faces, name);
    // AP-04: the polarity is taken as Positive, so Negative gets the same winner.
    const n = photoTone([image], { ...tone, polarity: 'negative' }, favor ? finder : null)!;
    assert.deepEqual([n.brightness, n.contrast, n.gamma, n.score], [r.brightness, r.contrast, r.gamma, r.score], `${name}, Negative`);
  }
});

// ---- AP-02 to AP-08, part by part.

const picture = (width: number, height: number, v: number[]): WorkingPicture => ({ n: 1, width, height, v: Float64Array.from(v) });
const face = (row: number, col: number, size: number): Detection => ({ row, col, size, score: 30 });

test('AP-02: a block is a face block if its center lies in the square of side equal to a face\'s size, centered on it, edges included; AT-36\'s area is half as wide again', () => {
  const p = picture(10, 10, Array(100).fill(0.5));
  const blocks = (faces: Detection[]) => {
    const inFace = faceBlocks(p, faces);
    return [...inFace.keys()].filter((k) => inFace[k] === 1).map((k) => `${k % 10},${Math.floor(k / 10)}`);
  };
  // Side 3 about (5, 5): centers from 3.5 to 6.5, both edges included, so the blocks 3 to 6 each way.
  assert.deepEqual(blocks([face(5, 5, 3)]), ['3,3', '4,3', '5,3', '6,3', '3,4', '4,4', '5,4', '6,4', '3,5', '4,5', '5,5', '6,5', '3,6', '4,6', '5,6', '6,6']);
  assert.deepEqual(blocks([face(5, 5, 2.99)]), ['4,4', '5,4', '4,5', '5,5']);
  // Two faces make one set of blocks; one off the edge keeps the blocks it covers.
  assert.equal(blocks([face(5, 5, 2.99), face(0, 0, 2)]).length, 5);
  // AT-36's area, 1.5 times the size, is wider: for a face of size 4, its 6 × 6 blocks against AP-02's 4 × 4.
  assert.equal(blocks([face(5, 5, 4)]).length, 16);
  assert.equal([...faceWeights(p, [face(5, 5, 4)])].filter((w) => w === 5).length, 36);
});

test('AP-03: 256 tone bins; the shares of all the blocks, of the face blocks and of the rest, over all the photos together; with no face block, face and rest are all; with every block one, rest is all', () => {
  assert.equal(PHOTO_TONE_BINS, 256);
  assert.deepEqual([0, 0.5 / 256, 1 / 256, 0.5, 0.999, 1].map(photoToneBin), [0, 0, 1, 128, 255, 255]);
  // Two photos: four blocks of 0.1, 0.2, 0.6 and 0.9, and two of 0.1; the face blocks are the first photo's 0.6 and 0.9.
  const one = picture(2, 2, [0.1, 0.2, 0.6, 0.9]), two = picture(2, 1, [0.1, 0.1]);
  const cells = (t: Float64Array) => Object.fromEntries([...t.keys()].filter((i) => t[i] > 0).map((i) => [i, t[i]]));
  const t = photoTables([one, two], [Uint8Array.from([0, 0, 1, 1]), null]);
  assert.deepEqual(cells(t.all), { 25: 3 / 6, 51: 1 / 6, 153: 1 / 6, 230: 1 / 6 });
  assert.deepEqual(cells(t.face), { 153: 0.5, 230: 0.5 });
  assert.deepEqual(cells(t.rest), { 25: 0.75, 51: 0.25 });
  assert.deepEqual([t.blocks, t.faceBlocks], [6, 2]);
  // No face block: face and rest are all. Every block a face block: rest is all.
  const none = photoTables([one, two]);
  assert.deepEqual([cells(none.face), cells(none.rest)], [cells(none.all), cells(none.all)]);
  assert.deepEqual(cells(photoTables([one, two], [Uint8Array.from([0, 0, 0, 0]), Uint8Array.from([0, 0])]).face), cells(none.all));
  const every = photoTables([two], [Uint8Array.from([1, 1])]);
  assert.deepEqual([cells(every.face), cells(every.rest)], [cells(every.all), cells(every.all)]);
  // No block at all: every share is 0.
  assert.ok(photoTables([]).all.every((s) => s === 0));
});

test('AP-05: a running sum reaches p when it is at least p − 10⁻¹², at the first bin where it does', () => {
  const table = (...shares: number[]) => Float64Array.from([...shares, ...Array(256 - shares.length).fill(0)]);
  assert.equal(reaches(table(0.25, 0.25 - 1e-13, 0.5 + 1e-13), 0.5), 1);
  assert.equal(reaches(table(0.25, 0.25 - 1e-11, 0.5 + 1e-11), 0.5), 2);
  assert.equal(reaches(table(0, 0, 0.1, 0.9), 0.1), 2);
  assert.equal(reaches(table(0, 0, 0.1, 0.9), 0.98), 3);
  // 0.1 + 0.2 + 0.7 adds up a little short of 1 in doubles, and still reaches 0.98 and 1 at the last of them.
  assert.equal(reaches(table(0.1, 0.2, 0.7), 1), 2);
});

/** A table with its blocks at a few bins: the same shares for all, face and rest unless given. */
function tables(all: Record<number, number>, face: Record<number, number> = all, rest: Record<number, number> = all): PhotoTables {
  const of = (cells: Record<number, number>) => {
    const t = new Float64Array(256);
    for (const [i, s] of Object.entries(cells)) t[Number(i)] = s;
    return t;
  };
  return { all: of(all), face: of(face), rest: of(rest), blocks: 1, faceBlocks: 0 };
}

test('AP-04, AP-05: each bin\'s thickness by the page\'s tone map, Positive whatever the polarity, its lit lightness from 0 at the thickest wall to 1 at the thinnest, and the measures', () => {
  const tone: ToneSettings = { curve: 'linear', polarity: 'negative', tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1 };
  // Blocks at five bins; the faces at two of them, the rest at the other three.
  const all = { 0: 0.1, 40: 0.2, 128: 0.4, 200: 0.2, 255: 0.1 }, faces = { 128: 0.5, 200: 0.5 };
  const t = tables(all, faces, { 0: 0.25, 40: 0.5, 255: 0.25 });
  const T = genericWhite().T;
  const lam = lightness(T(3) / T(0.8));
  const ends = { black: 0, white: 0 };
  // A darker setting, a lighter one, and one between.
  for (const values of [{ brightness: -0.4, contrast: 0, gamma: 1 }, { brightness: 0.4, contrast: 0, gamma: 1 }, { brightness: 0.1, contrast: 0.2, gamma: 0.8 }]) {
    const m = photoMeasurer(t, tone)(values);
    // By hand: the page's own tone map, Positive, at each bin's middle; the lightness of I-06 against the thinnest wall.
    const map = toneMapper({ ...tone, ...values, polarity: 'positive' });
    const thick = (i: number) => map(dec((i + 0.5) / 256));
    const lit = (i: number) => (lightness(T(thick(i)) / T(0.8)) - lam) / (1 - lam);
    const sum = (cells: Record<number, number>, which: (i: number) => boolean) => Object.entries(cells).reduce((s, [i, w]) => s + (which(Number(i)) ? w : 0), 0);
    const mean = sum(Object.fromEntries(Object.entries(all).map(([i, w]) => [i, w * lit(Number(i))])), () => true);
    const sd = Math.sqrt(Object.entries(all).reduce((s, [i, w]) => s + w * (lit(Number(i)) - mean) ** 2, 0));
    const what = JSON.stringify(values);
    near(m.contrast, sd, `contrast, ${what}`);
    near(m.middle, lit(40), `middle, where the rest first reaches 0.5, ${what}`);
    near(m.top, lit(255), `top, where all first reaches 0.98, ${what}`);
    near(m.span, lit(200) - lit(128), `span, the faces from 0.1 to 0.9, ${what}`);
    const atThickest = (i: number) => thick(i) >= 3 - 0.0005, atThinnest = (i: number) => thick(i) <= 0.8 + 0.0005;
    near(m.black, sum(all, atThickest), `black, ${what}`);
    near(m.white, sum(all, atThinnest), `white, ${what}`);
    near(m.faceblack, sum(faces, atThickest), `faceblack, ${what}`);
    for (const i of Object.keys(all).map(Number)) {
      assert.ok(lit(i) >= -1e-15 && lit(i) <= 1 + 1e-15, `bin ${i}, ${what}`);
      if (thick(i) === 3) assert.equal(lit(i), 0, 'at the thickest wall');
      if (thick(i) === 0.8) assert.equal(lit(i), 1, 'at the thinnest');
    }
    ends.black += m.black;
    ends.white += m.white;
    // Positive or Negative, the same measures.
    assert.deepEqual(photoMeasurer(t, { ...tone, polarity: 'positive' })(values), m);
  }
  assert.ok(ends.black > 0 && ends.white > 0, 'both walls are reached by some setting');
});

test('AP-06, AP-07: the goal and the limits from the measures at 0, 0, 1, and the score', () => {
  const plain: PhotoMeasures = { contrast: 0.2, middle: 0.5, top: 0.9, span: 0.3, black: 0.05, white: 0.01, faceblack: 0.02 };
  assert.deepEqual(photoGoal(plain), { goal: 0.3, black: 0.17, white: 0.02, faceblack: 0.1 });
  // A dark picture aims at 0.24; a picture's own blacks, whites and dark faces set the limits where they are more.
  near(photoGoal({ ...plain, middle: 0.3 }).goal, 0.24, 'goal');
  assert.deepEqual(photoGoal({ ...plain, black: 0.3, white: 0.05, faceblack: 0.2 }), { goal: 0.3, black: 0.3, white: 0.05, faceblack: 0.2 });
  const g = photoGoal(plain);
  const m: PhotoMeasures = { contrast: 0.25, middle: 0.35, top: 0.97, span: 0.4, black: 0.2, white: 0.03, faceblack: 0.15 };
  near(photoScore(m, g), 0.25 + 0.5 * 0.4 - 2 * 0.05 - 2 * 0.02 - 4 * 0.03 - 4 * 0.01 - 4 * 0.05, 'score');
  // Within every limit, nothing is taken off but the distance from the goal.
  near(photoScore({ ...m, top: 0.95, black: 0.17, white: 0.02, faceblack: 0.1 }, g), 0.25 + 0.2 - 2 * 0.05, 'score within the limits');
});

test('AP-08: brightness −0.60 to 0.40 by 0.02, contrast −0.30 to 0.60 by 0.05, version 1.3\'s gammas, each rounded to two decimals: 39,729 settings; the highest score wins, the first of equal ones', () => {
  assert.deepEqual(PHOTO_BRIGHTNESS_STEPS, Array.from({ length: 51 }, (_, k) => (2 * k - 60) / 100));
  assert.deepEqual(PHOTO_CONTRAST_STEPS, Array.from({ length: 19 }, (_, k) => (5 * k - 30) / 100));
  assert.equal(PHOTO_GAMMA_STEPS, GAMMA_STEPS);
  assert.equal(PHOTO_BRIGHTNESS_STEPS.length * PHOTO_CONTRAST_STEPS.length * PHOTO_GAMMA_STEPS.length, 39_729);
  assert.ok(PHOTO_BRIGHTNESS_STEPS.includes(0) && !Object.is(PHOTO_BRIGHTNESS_STEPS[30], -0));
  // A picture of one flat gray: no contrast and no span, so the score is the distance from the goal alone, and many
  // settings give the same; the search keeps the first in the order of b, then c, then γ.
  const tone: ToneSettings = { curve: 'linear', polarity: 'positive', tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1 };
  const t = tables({ 128: 1 });
  const r = searchPhotoTone(t, tone);
  const measure = photoMeasurer(t, tone), goal = photoGoal(measure({ brightness: 0, contrast: 0, gamma: 1 }));
  let first: [number, number, number, number] | null = null;
  for (const b of PHOTO_BRIGHTNESS_STEPS) for (const c of PHOTO_CONTRAST_STEPS) for (const g of PHOTO_GAMMA_STEPS) {
    const s = photoScore(measure({ brightness: b, contrast: c, gamma: g }), goal);
    if (first === null || s > first[3]) first = [b, c, g, s];
  }
  assert.deepEqual([r.brightness, r.contrast, r.gamma, r.score], first);
  let ties = 0;
  for (const b of PHOTO_BRIGHTNESS_STEPS) for (const c of PHOTO_CONTRAST_STEPS) for (const g of PHOTO_GAMMA_STEPS) if (photoScore(measure({ brightness: b, contrast: c, gamma: g }), goal) === r.score) ties++;
  assert.ok(ties > 1, `${ties} settings share the best score`);
});

test('AP-02 to AP-08: a photo too thin to make one block has nothing to measure, and the search gives no result', () => {
  const data = new Uint8Array(2000 * 3 * 4).fill(200);
  const tone: ToneSettings = { curve: 'linear', polarity: 'positive', tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1 };
  assert.equal(workingPicture({ width: 2000, height: 3, data }).v.length, 0);
  assert.equal(photoTone([{ width: 2000, height: 3, data }], tone), null);
});

// ---- AQ-02: which search runs, and AP-09's messages.

test('AP-01: version 1.3\'s search on the dome with the photo kind Map; the search for photos and art on every other shape, and on the dome with any other photo kind', () => {
  const which = Object.fromEntries(SHAPE_NAMES.flatMap((shape) => ['disc', 'map'].map((kind) => [`${shape} ${kind}`, toneSearchFor(shape, kind)])));
  assert.deepEqual(which, {
    'cylinder disc': 'photos', 'cylinder map': 'photos', 'nightlight disc': 'photos', 'nightlight map': 'photos',
    'dome disc': 'photos', 'dome map': 'maps', 'colour disc': 'photos', 'colour map': 'photos',
  });
});

/** A result of the search for photos, as the worker sends it. */
const photosFound = (values: { brightness: number; contrast: number; gamma: number }, faces: number | null = null): PhotoToneResult => ({ ...values, score: 0.7, tried: 39_729, faces });
const BEFORE: ToneTexts = { brightness: '0', contrast: '0', gamma: '1' };

test('AP-09: the line gives the three values the search for photos set, with no share of detail, and AT-37\'s sentence with Favor faces on; nothing changes when the boxes already hold them', () => {
  const run = (favor: boolean, result: PhotoToneResult | null, boxes: ToneTexts = BEFORE) => {
    const state = new AutoToneState();
    const id = state.press('uses', favor, 'photos')!;
    assert.equal(state.line, AUTO_TONE_RUNNING, 'AT-02 holds');
    const values = state.finished(id, result, boxes);
    if (values) state.set(boxes, 'tone');
    return { values, line: state.line, undo: state.canUndo, state };
  };
  const winner = { brightness: -0.16, contrast: 0.05, gamma: 0.76 };
  const changed = run(false, photosFound(winner));
  assert.deepEqual([changed.values, changed.line, changed.undo], [{ brightness: '-0.16', contrast: '0.05', gamma: '0.76' }, 'Brightness -0.16, Contrast 0.05, Gamma 0.76.', true]);
  assert.equal(run(true, photosFound(winner, 2)).line, 'Brightness -0.16, Contrast 0.05, Gamma 0.76. It favored 2 faces.');
  assert.equal(run(true, photosFound(winner, 1)).line, 'Brightness -0.16, Contrast 0.05, Gamma 0.76. It favored 1 face.');
  assert.equal(run(true, photosFound(winner, null)).line, 'Brightness -0.16, Contrast 0.05, Gamma 0.76. The face finder could not be loaded.');
  assert.equal(photosText({ brightness: '0.2', contrast: '0', gamma: '1.07' }), 'Brightness 0.2, Contrast 0, Gamma 1.07.');
  // The boxes hold the winner, also written another way: nothing changes, and there is no Undo.
  const held: ToneTexts = { brightness: '-0.160', contrast: '0.05', gamma: '0.76' };
  for (const [favor, faces, said] of [[false, null, ''], [true, 0, ' It found no face.'], [true, 1, ' It favored 1 face.'], [true, null, ' The face finder could not be loaded.']] as const) {
    const r = run(favor, photosFound(winner, faces), held);
    assert.deepEqual([r.values, r.line, r.undo], [null, `${PHOTO_TONE_SAME}${said}`, false]);
  }
  assert.equal(PHOTO_TONE_SAME, 'Auto tone already picks these settings, so nothing changed.');
  assert.equal(holdsValues(held, winner), true);
  assert.equal(holdsValues({ ...held, gamma: '' }, { ...winner, gamma: 0 }), false, 'an empty box holds nothing');
  // AT-04 holds: Undo puts the values back, and says so.
  const { state } = run(false, photosFound(winner));
  assert.deepEqual(state.undo(), BEFORE);
  state.back(BEFORE);
  assert.equal(state.line, 'Back to Brightness 0, Contrast 0, Gamma 1.');
  // A search that could not run says nothing and changes nothing.
  assert.deepEqual([run(true, null).values, run(true, null).line], [null, '']);
});

test('AP-01, AP-09: a planet map keeps version 1.3\'s messages: the share of detail, and its own line when nothing changes', () => {
  const run = (search: ToneSearch, result: AutoToneResult) => {
    const state = new AutoToneState();
    const values = state.finished(state.press('uses', true, search)!, result, BEFORE);
    if (values) state.set(BEFORE, 'tone');
    return state.line;
  };
  const found = (gain: number): AutoToneResult => ({ brightness: 0.08, contrast: 0.1, gamma: 1.41, before: 0.2, after: 0.2 * (1 + gain), gain, score: 0, tried: 48_749, faces: 0 });
  assert.equal(run('maps', found(0.13243)), 'Brightness 0.08, Contrast 0.1, Gamma 1.41: about 13% more visible detail than before. It found no face.');
  assert.equal(run('maps', found(0.005)), `${AUTO_TONE_SAME} It found no face.`);
});

test('AP-09, AT-01, AT-30: the two hints on the page, and the page\'s code: the search the shape and photo kind call for goes to the worker, which runs it', async () => {
  const html = await text('web/index.html'), main = await text('web/main.ts'), worker = await text('web/worker.ts');
  assert.ok(html.includes('<div class="hint">Tries thousands of settings of Brightness, Contrast and Gamma, and keeps the ones that suit this photo best.</div>'));
  assert.ok(html.includes('<div class="hint">Looks for faces in the photo, on this device, and puts any it is sure of first.</div>'));
  assert.ok(!/showing the most detail|five times the weight/.test(html));
  assert.match(main, /const whichSearch = \(\) => toneSearchFor\(shape\(\), choice\('dm-kind'\)\);/);
  assert.match(worker, /return search === 'maps' \? autoTone\(\[photo\.image\], toneOf\(tone\), cascade\) : photoTone\(\[photo\.image\], toneOf\(tone\), cascade\);/);
  // The dome's photo kinds are Disk and Map.
  assert.deepEqual([...html.matchAll(/name="dm-kind" value="([a-z]+)"/g)].map((m) => m[1]), ['disc', 'map']);
});
