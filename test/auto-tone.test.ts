// Auto tone (Auto tone addendum v1.1) in Node: the search of AT-11 to AT-19 on AT-21's five cases (AT-20), its
// parts one by one, the page's worker running it, and the button's rules of AT-01 to AT-05 with a stand-in for the
// page where one is needed (AT-22); with Favor faces, AT-27's cases and the rules of AT-30 to AT-39. The finder
// itself is test/face-finder.test.ts's. AT-23, AT-24, AT-28 and AT-29 need a browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { decodePng, type Rgba8 } from '../src/png.js';
import { dec, enc, lightness, luminance, toneMapper, type ToneSettings } from '../src/photo.js';
import { genericWhite, GENERIC_WHITE, profileFrom, profileJson, profileOfFile, type FilamentProfile } from '../src/profile.js';
import { SHAPE_NAMES, tabsFor } from '../src/panel-tabs.js';
import {
  AUTO_TONE_HINT, AUTO_TONE_RUNNING, AUTO_TONE_SAME, AutoToneState, autoTone, backText, binContrast, BRIGHTNESS_STEPS, changedText, CONTRAST_BINS,
  CONTRAST_STEPS, contrastBin, detailScorer, FACE_FINDER_FILE, facesText, FAVOR_FACES_HINT, FAVOR_FACES_KEY, GAMMA_STEPS, loadFavorFaces, localContrast,
  saveFavorFaces, searchTone, TONE_BINS, toneBin, toneTable, workingPicture, type AutoToneResult, type ToneSearch, type ToneTexts, type WorkingPicture,
} from '../src/auto-tone.js';
import type { PhotoToneResult } from '../src/photo-tone.js';
import { readCascade } from '../src/face-finder.js';
import type { KeyValueStore } from '../src/tone-store.js';
import type { FromWorker, ToWorker } from '../web/worker.js';

const MONA = 'inputs/P5/mona-lisa-nightlight.png';
const WAVE = 'inputs/P6/great-wave-cylinder.png';
const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
const png = async (path: string): Promise<Rgba8> => decodePng(new Uint8Array(await readFile(path)), inflateSync);
const text = async (path: string) => new TextDecoder().decode(await readFile(path));

/** AT-21: the library's Sunlu profile. */
async function sunlu(): Promise<FilamentProfile> {
  const spec = profileOfFile(profileJson(await text('library/sunlu-pla-meta-white-bambu-x1c-202-0-4.json')));
  assert.equal(spec.name, 'Sunlu PLA Meta White Bambu X1C 202 0.4');
  return profileFrom(spec);
}

/** AT-21 (2) to (4): the generic white, Linear, Positive, t_min 0.8 and t_max 3, in force 0, 0, 1. */
const PLAIN: ToneSettings = { curve: 'linear', polarity: 'positive', tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1 };

const near = (a: number, b: number, what: string, within = 1e-12) => assert.ok(Math.abs(a - b) <= within, `${what}: ${a}, not ${b}`);

/** A photo of opaque grays, its gray at each pixel given. */
function grays(width: number, height: number, gray: (x: number, y: number) => number): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([gray(x, y), gray(x, y), gray(x, y), 255], (y * width + x) * 4);
  return { width, height, data };
}

// ---- AT-20, AT-21: the five worked cases.

test('AT-20, AT-21: the five worked cases: each working picture, the winner, D in force and of the winner to five decimals, and the gain in whole percent', { timeout: 600000 }, async () => {
  const mona = await png(MONA), wave = await png(WAVE), cats = await png(P1);
  const profile = await sunlu();
  const cases: [string, Rgba8, ToneSettings, string, string][] = [
    ['(1)', mona, { ...PLAIN, curve: 'perceptual', profile, brightness: -0.038, contrast: 0.096 }, '373 × 473', '0.08, 0.1, 1.41; D 0.20713, 0.23458; 13%'],
    ['(2)', mona, PLAIN, '373 × 473', '0.08, 0.1, 1.74; D 0.15752, 0.18991; 21%'],
    ['(3)', wave, PLAIN, '433 × 267', '-0.04, 0.05, 0.81; D 0.33596, 0.35072; 4%'],
    ['(4)', cats, PLAIN, '488 × 488', '-0.08, 0, 1.62; D 0.25382, 0.26771; 5%'],
    ['(5)', mona, { ...PLAIN, curve: 'transmission', polarity: 'negative', tMin: 0.6, tMax: 2.4, profile }, '373 × 473', '0.08, 0.1, 1.87; D 0.18038, 0.22511; 25%'],
  ];
  for (const [name, image, tone, picture, want] of cases) {
    const w = workingPicture(image);
    assert.equal(`${w.width} × ${w.height}`, picture, name);
    const r = autoTone([image], tone);
    assert.equal(`${r.brightness}, ${r.contrast}, ${r.gamma}; D ${r.before.toFixed(5)}, ${r.after.toFixed(5)}; ${Math.round(100 * r.gain)}%`, want, name);
    assert.equal(r.tried, 48_749, name);
  }
});

test('AT-16, AT-17 on case (1): in force 9% of the picture is at the thickest wall; the winner keeps both ends of the wall within 2%, so its score is its D', { timeout: 600000 }, async () => {
  const tone: ToneSettings = { ...PLAIN, curve: 'perceptual', profile: await sunlu(), brightness: -0.038, contrast: 0.096 };
  const table = toneTable([workingPicture(await png(MONA))]);
  const detail = detailScorer(table, tone);
  const inForce = detail(tone), plain = detail({ brightness: 0, contrast: 0, gamma: 1 });
  assert.equal(Math.round(100 * inForce.thick), 9);
  // At b = 0, c = 0 and γ = 1 neither end holds any of it, so each limit is 2% (AT-16).
  assert.deepEqual([plain.thick, plain.thin], [0, 0]);
  const r = searchTone(table, tone);
  const won = detail(r);
  assert.ok(won.thick <= 0.02 && won.thin <= 0.02, `${won.thick}, ${won.thin}`);
  assert.equal(r.score, won.d);
  assert.equal(r.after, won.d);
});

// ---- AT-11 to AT-18, part by part.

test('AT-11: the working picture: blocks of n × n pixels, n the smallest whole number with max(W, H) / n ≤ 512, the rows and columns left over dropped; each block enc of its pixels\' mean Y', () => {
  for (const [W, H, n, w, h] of [[512, 300, 1, 512, 300], [513, 10, 2, 256, 5], [300, 1024, 2, 150, 512], [1025, 7, 3, 341, 2], [5, 1537, 4, 1, 384]]) {
    const p = workingPicture(grays(W, H, () => 100));
    assert.deepEqual([p.n, p.width, p.height, p.v.length], [n, w, h, w * h], `${W} × ${H}`);
  }
  // Each block of three by three of a picture 1,030 × 4: the mean of its nine pixels' Y (I-03), encoded (I-05). The
  // pixels of the fourth row and of the last column, left over, count for nothing.
  const image = grays(1030, 4, (x, y) => (x * 37 + y * 101) % 256);
  const y = luminance(image), p = workingPicture(image);
  assert.deepEqual([p.n, p.width, p.height], [3, 343, 1]);
  for (let bx = 0; bx < p.width; bx++) {
    let sum = 0;
    for (let r = 0; r < 3; r++) for (let c = 3 * bx; c < 3 * bx + 3; c++) sum += y[r * 1030 + c];
    near(p.v[bx], enc(sum / 9), `block ${bx}`, 1e-15);
  }
  // A transparent pixel counts as white, as I-03 has it.
  const clear: Rgba8 = { width: 2, height: 1, data: Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 255]) };
  assert.deepEqual([...workingPicture(clear).v], [enc(1), 0]);
});

const picture = (width: number, height: number, v: number[]): WorkingPicture => ({ n: 1, width, height, v: Float64Array.from(v) });
const closeTo = (got: Float64Array, want: number[], what: string) => want.forEach((x, k) => near(got[k], x, `${what} ${k}`, 1e-15));

test('AT-12: each block\'s local contrast: half the difference of its two neighbors, the difference with its one neighbor at an end, 0 one block wide; then √(g_x² + g_y²)', () => {
  closeTo(localContrast(picture(3, 1, [0.1, 0.4, 0.9])), [0.3, 0.4, 0.5], 'a row');
  closeTo(localContrast(picture(1, 3, [0.1, 0.4, 0.9])), [0.3, 0.4, 0.5], 'a column');
  closeTo(localContrast(picture(2, 2, [0, 0.3, 0.4, 0.7])), [0.5, 0.5, 0.5, 0.5], 'two by two: 0.3 across and 0.4 down');
  closeTo(localContrast(picture(4, 1, [0, 0.2, 0.2, 0.2])), [0.2, 0.1, 0, 0], 'the ends and the middle');
  assert.deepEqual([...localContrast(picture(1, 1, [0.5]))], [0]);
});

test('AT-13: 128 tone bins by 21 contrast bins; each cell the share of all the blocks of all the job\'s photos in it', () => {
  assert.deepEqual([TONE_BINS, CONTRAST_BINS], [128, 21]);
  assert.deepEqual([0, 0.5 / 128, 1 / 128, 0.5, 0.999, 1].map(toneBin), [0, 0, 1, 64, 127, 127]);
  assert.deepEqual([0, 0.000999, 0.0011, 0.0015, 0.003, 0.05, 0.7, 1, 50].map(contrastBin), [0, 0, 1, 2, 4, 12, 19, 20, 20]);
  near(binContrast(1), 0.001 * Math.SQRT2 ** 0.5, 'g_1');
  near(binContrast(20), 0.001 * 2 ** 9.75, 'g_20');
  assert.equal(binContrast(0), 0);
  // Two pictures pool their blocks: two flat blocks of 0.2, and two of 0.6 and 0.65, each with contrast 0.05.
  const table = toneTable([picture(2, 1, [0.2, 0.2]), picture(2, 1, [0.6, 0.65])]);
  const cells = [...table.keys()].filter((c) => table[c] > 0).map((c) => [Math.floor(c / 21), c % 21, table[c]]);
  assert.deepEqual(cells, [[25, 0, 0.5], [76, 12, 0.25], [83, 12, 0.25]]);
  assert.ok(toneTable([]).every((s) => s === 0), 'no block, no share');
});

test('AT-14, AT-15: each tone bin\'s slope of glow, at the ends and between, and D: each cell with contrast counts 1 − e^(−s_i · g_j / 3) of its share', () => {
  const map = toneMapper(PLAIN), T = genericWhite().T;
  // AT-14: the page's own tone map at each bin's middle, its glow by I-06 against the thinnest wall's light.
  const glow = (i: number) => 100 * lightness(T(map(dec((i + 0.5) / 128))) / T(0.8));
  const oneCell = (i: number, j: number) => {
    const table = new Float64Array(TONE_BINS * CONTRAST_BINS);
    table[i * CONTRAST_BINS + j] = 1;
    return table;
  };
  for (const [i, slope] of [[0, 128 * Math.abs(glow(1) - glow(0))], [64, 64 * Math.abs(glow(65) - glow(63))], [127, 128 * Math.abs(glow(127) - glow(126))]]) {
    for (const j of [1, 10, 20]) near(detailScorer(oneCell(i, j), PLAIN)(PLAIN).d, 1 - Math.exp(-(slope * binContrast(j)) / 3), `bin ${i}, contrast bin ${j}`);
  }
  // A cell with no contrast shows no detail; it counts only at the wall's ends (AT-16).
  assert.equal(detailScorer(oneCell(64, 0), PLAIN)(PLAIN).d, 0);
  // AT-16: at t_max − 0.0005 mm or more a bin is at the thickest wall, at t_min + 0.0005 mm or less at the thinnest.
  assert.deepEqual(detailScorer(oneCell(10, 0), PLAIN)({ brightness: -1, contrast: 0, gamma: 1 }), { d: 0, thick: 1, thin: 0 });
  assert.deepEqual(detailScorer(oneCell(100, 0), PLAIN)({ brightness: 1, contrast: 0, gamma: 1 }), { d: 0, thick: 0, thin: 1 });
  assert.deepEqual(detailScorer(oneCell(64, 0), PLAIN)(PLAIN), { d: 0, thick: 0, thin: 0 });
});

test('AT-18 v1.3: brightness −0.40 to 0.40 by 0.02, contrast −0.50 to 0.90 by 0.05 and gamma 0.25 · 16^(k / 40), from 0.25 to 4 with 1 among them, each rounded to two decimals: 48,749 settings', () => {
  assert.deepEqual(BRIGHTNESS_STEPS, Array.from({ length: 41 }, (_, k) => (2 * k - 40) / 100));
  assert.deepEqual(CONTRAST_STEPS, Array.from({ length: 29 }, (_, k) => (5 * k - 50) / 100));
  assert.deepEqual(GAMMA_STEPS, [
    0.25, 0.27, 0.29, 0.31, 0.33, 0.35, 0.38, 0.41, 0.44, 0.47, 0.5, 0.54, 0.57, 0.62, 0.66, 0.71, 0.76, 0.81, 0.87, 0.93, 1,
    1.07, 1.15, 1.23, 1.32, 1.41, 1.52, 1.62, 1.74, 1.87, 2, 2.14, 2.3, 2.46, 2.64, 2.83, 3.03, 3.25, 3.48, 3.73, 4,
  ]);
  // The whole of the Gamma setting (C-04), each value its own: no two round alike, and none lies near a half-hundredth,
  // where the rounding could go either way.
  assert.equal(new Set(GAMMA_STEPS).size, 41);
  for (let k = 0; k <= 40; k++) {
    const hundredths = 100 * 0.25 * Math.pow(16, k / 40);
    assert.ok(Math.abs(hundredths - Math.floor(hundredths) - 0.5) > 1e-6, `k ${k}`);
  }
  assert.equal(BRIGHTNESS_STEPS.length * CONTRAST_STEPS.length * GAMMA_STEPS.length, 48_749);
});

test('AT-18, AT-19: with no detail anywhere every setting scores at most 0: the first in the order of b, then c, then γ wins, the gain is no number, and nothing changes', () => {
  const r = autoTone([grays(40, 30, () => 128)], PLAIN);
  assert.deepEqual([r.brightness, r.contrast, r.gamma, r.before, r.after, r.score], [-0.4, -0.5, 0.25, 0, 0, 0]);
  assert.ok(Number.isNaN(r.gain));
  const state = new AutoToneState();
  assert.equal(state.finished(state.press('the gray photo')!, r), null);
  assert.equal(state.line, AUTO_TONE_SAME);
  assert.equal(state.canUndo, false);
});

// ---- The page's worker runs the search (AT-02).

/** The worker's stand-ins for the browser's image reading: each photo it is sent reads as `reads`. */
let reads: Rgba8 = grays(1, 1, () => 0);
const posted: FromWorker[] = [];
const scope = { postMessage: (m: FromWorker) => void posted.push(m), onmessage: null as ((event: { data: ToWorker }) => void) | null };
Object.assign(globalThis, {
  self: scope,
  createImageBitmap: async () => ({ width: reads.width, height: reads.height, close: () => undefined }),
  OffscreenCanvas: class {
    getContext() {
      return { drawImage: () => undefined, getImageData: () => ({ data: new Uint8ClampedArray(reads.data.buffer, reads.data.byteOffset, reads.data.byteLength) }) };
    }
  },
});

test('AT-02, AT-10, AT-31, AP-01 in Node: the page\'s worker searches the photo sent before it, with the tone settings in force, the face finder\'s cascade if one comes with it and the search the page asks for, and says what it found', { timeout: 600000 }, async () => {
  reads = await png(MONA);
  await import('../web/worker.js');
  const send = (message: ToWorker) => scope.onmessage!({ data: message });
  const tone = { tMin: 0.8, tMax: 3, curve: 'linear', polarity: 'positive', brightness: 0, contrast: 0, gamma: 1, profile: GENERIC_WHITE } as const;
  const searched = async (id: number, finder: ArrayBuffer | null, search: ToneSearch = 'maps') => {
    send({ kind: 'auto-tone', id, tone, finder, search });
    const found = () => posted.find((m) => m.kind === 'auto-tone-result' && m.id === id);
    for (let k = 0; k < 6000 && !found(); k++) await new Promise((resolve) => setTimeout(resolve, 5));
    const message = found()!;
    assert.ok(message.kind === 'auto-tone-result' && message.result, String(id));
    const r = message.result;
    if (!('gain' in r)) return `${r.brightness}, ${r.contrast}, ${r.gamma}; score ${r.score.toFixed(5)}; faces ${r.faces}`;
    return `${r.brightness}, ${r.contrast}, ${r.gamma}; D ${r.before.toFixed(5)}, ${r.after.toFixed(5)}; ${Math.round(100 * r.gain)}%; faces ${r.faces}`;
  };
  send({ kind: 'photo', file: new File([], 'mona-lisa-nightlight.png') });
  // Case (2) of AT-21, with no finder; then with input F1, AT-27's; then with bytes that are no cascade, as with none.
  assert.equal(await searched(3, null), '0.08, 0.1, 1.74; D 0.15752, 0.18991; 21%; faces null');
  assert.deepEqual(posted[0], { kind: 'photo-ready', name: 'mona-lisa-nightlight.png', width: 1120, height: 1420 });
  const f1 = await readFile('inputs/F1/facefinder');
  assert.equal(await searched(4, new Uint8Array(f1).buffer), '0.02, 0.05, 1.52; D 0.16959, 0.18748; 11%; faces 1');
  assert.equal(await searched(5, new TextEncoder().encode('<!doctype html>').buffer), '0.08, 0.1, 1.74; D 0.15752, 0.18991; 21%; faces null');
  // AP-01: the search for photos and art, when the page asks for it: AQ-01's case (7).
  assert.equal(await searched(6, new Uint8Array(f1).buffer, 'photos'), '-0.02, 0.15, 1.23; score 0.76658; faces 1');
});

// ---- AT-01 to AT-05: the button, with a stand-in for the page (AT-22).

const found = (gain: number, values = { brightness: 0.08, contrast: 0.1, gamma: 1.41 }): AutoToneResult => ({ ...values, before: 0.2, after: 0.2 * (1 + gain), gain, score: 0, tried: 48_749, faces: null });
const LEADS: ToneTexts = { brightness: '-0.038', contrast: '0.096', gamma: '1' };

/** A stand-in for the page: its three boxes, its tone settings and photo, and what it tells the state. */
class StandIn {
  boxes: ToneTexts = { brightness: '0', contrast: '0', gamma: '1' };
  tMax = '3';
  photo = 'mona-lisa-nightlight.png';
  shape = 'nightlight';
  /** AP-01: version 1.3's search, as for a planet map on the dome, unless set otherwise. */
  search: ToneSearch = 'maps';
  readonly state = new AutoToneState();
  ended = 0;
  tone = () => JSON.stringify([this.boxes, this.tMax]);
  uses = () => JSON.stringify([this.photo, this.shape, this.tone()]);
  /** Any change: what the page's geometryChanged and usePhoto tell it. */
  change(what: () => void): void {
    what();
    if (this.state.changed(this.uses(), this.tone())) this.ended++;
  }
  press = () => this.state.press(this.uses(), false, this.search);
  /** The search is over: its values typed in, each a change like any other, then Undo. */
  over(id: number, result: AutoToneResult | PhotoToneResult | null): void {
    const before = { ...this.boxes };
    const values = this.state.finished(id, result, before);
    if (!values) return;
    this.change(() => (this.boxes = values));
    this.state.set(before, this.tone());
  }
  undo(): void {
    const values = this.state.undo();
    if (!values) return;
    this.change(() => (this.boxes = values));
    this.state.back(values);
  }
}

test('AT-02, AT-03: the search runs with the line saying so; a press meanwhile does nothing; with a gain of 1% or more its values are set, as the line says', () => {
  const page = new StandIn();
  page.boxes = { ...LEADS };
  const id = page.press()!;
  assert.equal(page.state.line, AUTO_TONE_RUNNING);
  assert.equal(page.state.line, 'Finding the best settings…'); // DC-07
  assert.equal(page.press(), null, 'a press while it runs does nothing');
  assert.equal(page.state.running, true);
  page.over(id, found(0.13243));
  assert.deepEqual(page.boxes, { brightness: '0.08', contrast: '0.1', gamma: '1.41' }, 'each as its box shows it');
  assert.equal(page.state.line, 'Brightness 0.08, Contrast 0.1, Gamma 1.41: about 13% more visible detail than before.');
  assert.equal(page.state.canUndo, true, 'Undo stands beside the button');
  assert.equal(page.state.running, false);
  // Negative values and whole ones, as their boxes show them; the share rounds to the nearest whole percent.
  assert.equal(changedText({ brightness: '-0.04', contrast: '0', gamma: '0.81' }, 0.0441), 'Brightness -0.04, Contrast 0, Gamma 0.81: about 4% more visible detail than before.');
  assert.equal(changedText({ brightness: '0.08', contrast: '0.1', gamma: '1.74' }, 0.2057), 'Brightness 0.08, Contrast 0.1, Gamma 1.74: about 21% more visible detail than before.');
});

test('AT-03: under a gain of 1% nothing changes, and the line says so; at exactly 1% the values change', () => {
  const page = new StandIn();
  page.over(page.press()!, found(0.0099));
  assert.deepEqual(page.boxes, { brightness: '0', contrast: '0', gamma: '1' });
  assert.equal(page.state.line, 'No setting the search tried shows more detail, so nothing changed.');
  assert.equal(page.state.canUndo, false);
  page.over(page.press()!, found(0.01));
  assert.deepEqual(page.boxes, { brightness: '0.08', contrast: '0.1', gamma: '1.41' });
  // With no visible detail in force the gain has no size: the values change, and the line says only that there is more.
  page.over(page.press()!, found(Infinity, { brightness: 0.02, contrast: 0, gamma: 1 }));
  assert.equal(page.state.line, 'Brightness 0.02, Contrast 0, Gamma 1: more visible detail than before.');
});

test('AT-02: a change of the photo, the shape or a setting the search uses while it runs stops it: nothing changes, and the line empties', () => {
  const changes: [string, (page: StandIn) => void][] = [
    ['another photo', (p) => (p.photo = 'cat.png')],
    ['another shape', (p) => (p.shape = 'dome')],
    ['maximum thickness', (p) => (p.tMax = '2.4')],
    ['brightness', (p) => (p.boxes = { ...p.boxes, brightness: '0.2' })],
  ];
  for (const [name, change] of changes) {
    const page = new StandIn();
    const id = page.press()!;
    page.change(() => undefined);
    assert.equal(page.state.running, true, `${name}: a change of nothing it uses lets it run`);
    page.change(() => change(page));
    assert.deepEqual([page.state.running, page.state.line, page.ended], [false, '', 1], name);
    const boxes = { ...page.boxes };
    page.over(id, found(0.2));
    assert.deepEqual([page.boxes, page.state.line, page.state.canUndo], [boxes, '', false], `${name}: its result counts for nothing`);
    // The button runs a new search, of what is there now.
    assert.equal(typeof page.press(), 'number', name);
  }
  // A search that could not run changes nothing, and the line empties.
  const page = new StandIn();
  page.over(page.press()!, null);
  assert.deepEqual([page.boxes.brightness, page.state.line, page.state.running], ['0', '', false]);
});

test('AT-04: Undo puts the three values back and says so; it goes once used, or once one of the three or a setting the search uses changes in another way', () => {
  const afterChange = () => {
    const page = new StandIn();
    page.boxes = { ...LEADS };
    page.over(page.press()!, found(0.13243));
    assert.equal(page.state.canUndo, true);
    return page;
  };
  let page = afterChange();
  page.undo();
  assert.deepEqual(page.boxes, LEADS);
  assert.equal(page.state.line, 'Back to Brightness -0.038, Contrast 0.096, Gamma 1.');
  assert.equal(page.state.canUndo, false, 'gone once used');
  assert.equal(backText({ brightness: '0', contrast: '0', gamma: '1' }), 'Back to Brightness 0, Contrast 0, Gamma 1.');
  // Each other way it goes: one of the three typed, Reset tone, or another maximum thickness.
  for (const [name, change] of [
    ['gamma typed', (p: StandIn) => (p.boxes = { ...p.boxes, gamma: '1.5' })],
    ['Reset tone', (p: StandIn) => (p.boxes = { brightness: '0', contrast: '0', gamma: '1' })],
    ['maximum thickness', (p: StandIn) => (p.tMax = '2.6')],
  ] as const) {
    page = afterChange();
    page.change(() => change(page));
    assert.equal(page.state.canUndo, false, name);
  }
  // Another photo or shape is no change of a setting: Undo stays.
  page = afterChange();
  page.change(() => (page.photo = 'cat.png'));
  page.change(() => (page.shape = 'cylinder'));
  assert.equal(page.state.canUndo, true);
  // Auto tone again, while Undo stands: a change replaces what Undo puts back; no change leaves it as it was.
  page = afterChange();
  page.over(page.press()!, found(0.005));
  assert.equal(page.state.canUndo, true);
  page.over(page.press()!, found(0.03, { brightness: 0.1, contrast: 0.1, gamma: 1.41 }));
  page.undo();
  assert.deepEqual(page.boxes, { brightness: '0.08', contrast: '0.1', gamma: '1.41' });
  // Undo while a search runs: the search stops, and the values go back.
  page = afterChange();
  const id = page.press()!;
  page.undo();
  assert.deepEqual([page.boxes, page.state.running, page.ended, page.state.line], [LEADS, false, 1, 'Back to Brightness -0.038, Contrast 0.096, Gamma 1.']);
  page.over(id, found(0.2));
  assert.deepEqual(page.boxes, LEADS);
});

// ---- The page itself.

const html = await text('web/index.html');
const main = await text('web/main.ts');
const worker = await text('web/worker.ts');
function body(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\n}\n', start));
}

test('AT-01: the Adjust tab of every shape starts with Auto tone, its hint under it and a polite line for its messages; the page hides it for the color panel', () => {
  for (const shape of SHAPE_NAMES) {
    const adjust = tabsFor('inputs', shape).find((t) => t.id === 'tone-adjust')!;
    assert.deepEqual(adjust.parts, ['part-tone-auto', 'polarity-field', 'part-tone-adjust'], shape);
  }
  const part = html.slice(html.indexOf('<div id="part-tone-auto">'), html.indexOf('<div id="polarity-field"'));
  assert.ok(html.indexOf('<div id="part-tone-auto">') > html.indexOf('<div id="tone-curve-field"'), 'after the Tone tab\'s parts, before polarity');
  assert.match(part, /^<div id="part-tone-auto">\s*<div class="row"><button id="auto-tone" type="button" autocomplete="off" disabled>Auto tone<\/button><button id="auto-tone-undo" type="button" class="quiet" autocomplete="off" hidden>Undo<\/button><\/div>\s*<div class="hint">([^<]*)<\/div>\s*<div class="field">[^]*?<\/div>\s*<\/div>\s*<div id="auto-tone-status" class="hint" aria-live="polite"><\/div>\s*<\/div>\s*$/);
  assert.equal(part.match(/<div class="hint">([^<]*)<\/div>/)![1], AUTO_TONE_HINT);
  assert.equal(AUTO_TONE_HINT, 'Tries thousands of settings of Brightness, Contrast and Gamma, and keeps the ones that suit this photo best.');
  assert.match(body(main, 'showShape'), /\$\('polarity-field'\)\.hidden = colour;\s*\$\('part-tone-auto'\)\.hidden = colour;/);
  // Off with no photo, or while a setting the search uses is out of its range or refused.
  const show = body(main, 'showAutoTone');
  assert.match(show, /\['t-min', 't-max', \.\.\.TONE_VALUE_IDS\]\.some\(\(id\) => !inItsRange\(id\) \|\| fieldOf\(id\)\.classList\.contains\('bad'\)\)/);
  assert.match(show, /\$<HTMLButtonElement>\('auto-tone'\)\.disabled = !hasPhoto \|\| refused;/);
  assert.match(show, /\$\('auto-tone-undo'\)\.hidden = !autoTone\.canUndo;\s*setText\(\$\('auto-tone-status'\), autoTone\.line\);/);
  assert.match(body(main, 'quickCheck'), /showAutoTone\(\);\s*return \(outcome = 'accepted'\);[^]*showAutoTone\(\);\s*return \(outcome = result\.state\);/);
});

test('AT-02: the search runs in a worker of its own, with the photo and the tone settings in force; any change tells Auto tone first, and a search that stops is ended', () => {
  const press = body(main, 'pressAutoTone');
  assert.match(press, /const favor = \$<HTMLInputElement>\('favor-faces'\)\.checked;\s*const search = whichSearch\(\);\s*const id = autoTone\.press\(searchUses\(\), favor, search\);\s*if \(id === null\) return;/);
  assert.match(press, /const photo = photoFile, tone = readTone\(\);\s*void \(favor \? faceFinderBytes\(\) : Promise\.resolve\(null\)\)\.then\(\(finder\) => \{\s*if \(!autoTone\.runs\(id\)\) return;[^\n]*\n\s*const worker = \(toneWorker = newWorker\(\)\);/);
  assert.match(press, /worker\.postMessage\(\{ kind: 'photo', file: photo \} satisfies ToWorker\);\s*worker\.postMessage\(\{ kind: 'auto-tone', id, tone, finder, search \} satisfies ToWorker\);/);
  assert.match(press, /worker\.onerror = \(\) => toneSearched\(worker, id, null\);/);
  assert.match(main, /const searchUses = \(\) => JSON\.stringify\(\[photoName, shape\(\), toneInForce\(\), whichSearch\(\)\]\);/);
  assert.match(main, /const whichSearch = \(\) => toneSearchFor\(shape\(\), choice\('dm-kind'\)\);/);
  assert.match(main, /const toneInForce = \(\) => JSON\.stringify\(\[readToneFields\(\), filaments\.white\(\)\]\);/);
  assert.match(body(main, 'geometryChanged'), /^function geometryChanged\(how: Change\): void \{\s*autoToneChanged\(\);/);
  assert.match(body(main, 'usePhoto'), /previewWorker\.postMessage\(\{ kind: 'photo', file \} satisfies ToWorker\);\s*autoToneChanged\(\);$/);
  assert.match(body(main, 'autoToneChanged'), /if \(autoTone\.changed\(searchUses\(\), toneInForce\(\)\)\) endToneSearch\(\);/);
  assert.match(body(main, 'endToneSearch'), /toneWorker\?\.terminate\(\);\s*toneWorker = null;/);
  assert.match(body(main, 'toneSearched'), /if \(worker !== toneWorker\) return;\s*endToneSearch\(\);/);
  assert.match(worker, /case 'auto-tone':\s*void photoRead\.then\(\(photo\) => post\(\{ kind: 'auto-tone-result', id: message\.id, result: toneSearch\(photo, message\.tone, message\.finder, message\.search\) \}\)\);/);
  assert.match(main, /\$\('auto-tone'\)\.addEventListener\('click', pressAutoTone\);\s*\$\('auto-tone-undo'\)\.addEventListener\('click', undoAutoTone\);/);
});

test('AT-03 to AT-05: the values are set as typing them would: the box, its slider, then the change as typed, which treats them as FC-03 treats the others and builds again', () => {
  assert.match(body(main, 'typeTone'), /\$<HTMLInputElement>\(id\)\.value = values\[id\];\s*pairs\.get\(id\)!\.fromBox\(\);\s*settingInput\(numericSetting\(id\), 'typed'\);/);
  // The box's own listener for typing does the same.
  assert.match(main, /box\.addEventListener\('input', \(\) => \{\s*pair\.fromBox\(\);\s*settingInput\(s, 'typed'\);/);
  assert.match(body(main, 'toneSearched'), /const before = toneBoxTexts\(\);\s*const values = autoTone\.finished\(id, result, before\);\s*if \(values\) \{\s*typeTone\(values\);\s*autoTone\.set\(before, toneInForce\(\)\);/);
  assert.match(body(main, 'undoAutoTone'), /typeTone\(values\);\s*autoTone\.back\(values\);/);
  // A typed tone setting is treated as any other: Reset tone and a project then treat it as any other. Since TP-01 the
  // browser keeps only the profile in use, so no tone value, Auto tone's included, outlasts the visit.
  assert.match(body(main, 'settingInput'), /if \(s\.group === 'tone'\) toneChanged\(\);/);
  assert.match(body(main, 'toneChanged'), /saveProfileInUse\(store, filaments\.used\);/);
});

// ---- Version 1.1: Favor faces (AT-27, AT-30 to AT-39).

test('AT-27: AT-21\'s cases with Favor faces on, and case (6), the Mona Lisa color picture: the winner, D in force and of the winner, the gain, and the faces found', { timeout: 600000 }, async () => {
  const finder = readCascade(new Uint8Array(await readFile('inputs/F1/facefinder')));
  const mona = await png(MONA), profile = await sunlu();
  const cases: [string, Rgba8, ToneSettings, string][] = [
    ['(1)', mona, { ...PLAIN, curve: 'perceptual', profile, brightness: -0.038, contrast: 0.096 }, '0.02, 0.05, 1.32; D 0.22290, 0.23276; 4%; 1 face'],
    ['(2)', mona, PLAIN, '0.02, 0.05, 1.52; D 0.16959, 0.18748; 11%; 1 face'],
    ['(3)', await png(WAVE), PLAIN, '-0.04, 0.05, 0.81; D 0.33596, 0.35072; 4%; 0 face'],
    ['(4)', await png(P1), PLAIN, '-0.08, 0, 1.62; D 0.25382, 0.26771; 5%; 0 face'],
    ['(5)', mona, { ...PLAIN, curve: 'transmission', polarity: 'negative', tMin: 0.6, tMax: 2.4, profile }, '0.02, 0.05, 1.74; D 0.19406, 0.22396; 15%; 1 face'],
    ['(6)', await png('inputs/P5/mona-lisa-color.png'), PLAIN, '0.24, 0.15, 1.87; D 0.15487, 0.20652; 33%; 1 face'],
  ];
  for (const [name, image, tone, want] of cases) {
    const r = autoTone([image], tone, finder);
    assert.equal(`${r.brightness}, ${r.contrast}, ${r.gamma}; D ${r.before.toFixed(5)}, ${r.after.toFixed(5)}; ${Math.round(100 * r.gain)}%; ${r.faces} face`, want, name);
  }
});

test('AT-36: with weights, each cell holds its share of the weight of all the blocks; with every block weighing 1, the table is as without', () => {
  const p = picture(2, 1, [0.2, 0.6]);
  const cell = (t: Float64Array, v: number) => t[toneBin(v) * CONTRAST_BINS + contrastBin(0.4)];
  assert.deepEqual([cell(toneTable([p]), 0.2), cell(toneTable([p]), 0.6)], [0.5, 0.5]);
  const weighted = toneTable([p], [Float64Array.from([5, 1])]);
  assert.deepEqual([cell(weighted, 0.2), cell(weighted, 0.6)], [5 / 6, 1 / 6]);
  // Two photos: one's blocks weighed, the other's not.
  const two = toneTable([p, picture(1, 1, [0.9])], [Float64Array.from([5, 1]), null]);
  assert.deepEqual([two[toneBin(0.2) * CONTRAST_BINS + contrastBin(0.4)], two[toneBin(0.9) * CONTRAST_BINS]], [5 / 7, 1 / 7]);
  assert.deepEqual(toneTable([p], [Float64Array.from([1, 1])]), toneTable([p]));
});

test('AT-37: with Favor faces on, the line\'s second sentence says what the finder found, after a change and after nothing changed; with it off there is none', () => {
  assert.equal(facesText(1), 'It favored 1 face.');
  assert.equal(facesText(3), 'It favored 3 faces.');
  assert.equal(facesText(0), 'It found no face.');
  assert.equal(facesText(null), 'The face finder could not be loaded.');
  const run = (favor: boolean, gain: number, faces: number | null) => {
    const state = new AutoToneState();
    const id = state.press('uses', favor)!;
    const values = state.finished(id, { ...found(gain, { brightness: 0.02, contrast: 0.05, gamma: 1.32 }), faces });
    if (values) state.set({ brightness: '-0.038', contrast: '0.096', gamma: '1' }, 'tone');
    return state.line;
  };
  assert.equal(run(true, 0.0448, 1), 'Brightness 0.02, Contrast 0.05, Gamma 1.32: about 4% more visible detail than before. It favored 1 face.');
  assert.equal(run(true, 0.005, 0), 'No setting the search tried shows more detail, so nothing changed. It found no face.');
  assert.equal(run(true, 0.1324, null), 'Brightness 0.02, Contrast 0.05, Gamma 1.32: about 13% more visible detail than before. The face finder could not be loaded.');
  assert.equal(run(false, 0.1324, null), 'Brightness 0.02, Contrast 0.05, Gamma 1.32: about 13% more visible detail than before.');
  assert.equal(run(false, 0.005, null), AUTO_TONE_SAME);
});

test('AT-30: Favor faces, on by default, under Auto tone\'s hint and before its line; the browser keeps it, a project does not, and it changes nothing until Auto tone is pressed', async () => {
  const part = html.slice(html.indexOf('<div id="part-tone-auto">'), html.indexOf('<div id="polarity-field"'));
  assert.match(part, /<div class="hint">[^<]*<\/div>\s*<div class="field">\s*<label class="switch-row"><span>Favor faces<\/span><input id="favor-faces" type="checkbox" role="switch" class="switch" checked form="choices" autocomplete="off"><\/label>\s*<div class="hint">([^<]*)<\/div>\s*<\/div>\s*<div id="auto-tone-status" class="hint" aria-live="polite"><\/div>/);
  assert.ok(part.includes(`<div class="hint">${FAVOR_FACES_HINT}</div>`));
  assert.equal(FAVOR_FACES_HINT, 'Looks for faces in the photo, on this device, and puts any it is sure of first.');
  // Kept in the browser, apart from the tone values, so that a project, which saves those, does not save it.
  const kept = new Map<string, string>();
  const store: KeyValueStore = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
  assert.equal(loadFavorFaces(store), true, 'on by default');
  saveFavorFaces(store, false);
  assert.deepEqual([...kept.keys()], [FAVOR_FACES_KEY]);
  assert.equal(loadFavorFaces(store), false);
  assert.equal(loadFavorFaces({ getItem: () => { throw new Error('blocked'); }, setItem: () => undefined }), true);
  // A project saves the tone values, as readToneFields reads them; neither it nor they hold the switch.
  assert.ok(!/favor/i.test(await text('src/project.ts')) && !main.slice(main.indexOf('function readToneFields'), main.indexOf('function applyToneFields')).includes('favor'));
  assert.match(main, /const favorFaces = \$<HTMLInputElement>\('favor-faces'\);\s*favorFaces\.checked = loadFavorFaces\(store\);\s*favorFaces\.addEventListener\('input', \(\) => saveFavorFaces\(store, favorFaces\.checked\)\);/);
  assert.ok(main.includes("if (el.id === 'favor-faces') continue; // AT-30: it changes nothing until Auto tone is pressed"));
  // Turned while a search runs, it does not stop it: it is not among what the search uses.
  assert.ok(!main.slice(main.indexOf('const toneInForce'), main.indexOf('const TONE_VALUE_IDS')).includes('favor'));
});

const site = (await import(new URL('../../tools/site-files.mjs', import.meta.url).href)) as { ASSETS: Record<string, string>; pageText(root: string, name: string): string };

test('AT-31: every build of the site ships input F1 beside the page as facefinder.bin, which the page loads when Auto tone first runs with Favor faces on, and keeps', () => {
  assert.equal(FACE_FINDER_FILE, 'facefinder.bin');
  assert.equal(site.ASSETS[FACE_FINDER_FILE], 'inputs/F1/facefinder');
  const load = body(main, 'faceFinderBytes');
  assert.match(load, /if \(faceFinder\) return faceFinder;\s*try \{\s*const response = await fetch\(FACE_FINDER_FILE\);\s*if \(!response\.ok\) return null;\s*faceFinder = await response\.arrayBuffer\(\);\s*return faceFinder;\s*\} catch \{\s*return null;\s*\}/);
  assert.equal(main.split('faceFinderBytes').length - 1, 2, 'declared, and called only where Auto tone runs with Favor faces on');
  assert.equal(main.split('FACE_FINDER_FILE').length - 1, 2, 'imported, and fetched there alone');
  assert.match(worker, /function cascadeOf\(bytes: ArrayBuffer \| null\): Cascade \| null \{\s*if \(!bytes\) return null;\s*try \{\s*return readCascade\(new Uint8Array\(bytes\)\);\s*\} catch \{\s*return null;\s*\}/);
});

test('AT-38: the Licenses page\'s section "The face finder", after the pictures, with its three paragraphs and the license as inputs/F1/LICENSE has it; NOTICE names the cascade', async () => {
  const page = site.pageText('.', 'licenses.html');
  const at = page.indexOf('<section id="face-finder">');
  assert.ok(at > page.indexOf('<section id="great-wave">') && at > page.indexOf('<section id="mona-lisa">'), 'after the pictures');
  const section = page.slice(at, page.indexOf('</section>', at));
  const licence = (await text('inputs/F1/LICENSE')).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  assert.equal(section, [
    '<section id="face-finder">',
    '<h2>The face finder</h2>',
    '<p>Auto tone finds faces as pico does, the method of N. Markuš, M. Frljak, I. S. Pandžić, J. Ahlberg and R. Forchheimer, "Object Detection with Pixel Intensity Comparisons Organized in Decision Trees" (2013, arXiv:1305.4537). It uses pico\'s trained face cascade, facefinder.bin, from https://github.com/nenadmarkus/pico.</p>',
    '<p>License: MIT. Copyright (c) 2013 Nenad Markus.</p>',
    `<pre class="licence">${licence}</pre>`,
    '<p>The face finder runs only in this browser. The photo never leaves the device.</p>',
    '',
  ].join('\n'));
  assert.ok(licence.startsWith('The MIT License\n\nCopyright (c) 2013 Nenad Markus\n'));
  assert.match(await text('NOTICE'), /^Auto tone's face finder uses pico's trained face cascade, input F1 \(inputs\/F1\/facefinder, shipped as facefinder\.bin\), Copyright \(c\) 2013 Nenad Markus, under the MIT License\. Its text is in inputs\/F1\/LICENSE and on the Licenses page\.$/m);
});

test('AT-39: the finder keeps nothing after a run: the search tells the page only how many faces it found', () => {
  assert.deepEqual(Object.keys(found(0.1)).sort(), ['after', 'before', 'brightness', 'contrast', 'faces', 'gain', 'gamma', 'score', 'tried']);
  for (const name of ['toneSearched', 'pressAutoTone']) assert.ok(!/localStorage|saveProfileInUse|writeValue|projectBytes/.test(body(main, name)), name);
});
