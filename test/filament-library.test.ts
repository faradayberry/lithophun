// The filament library (LB-01 to LB-69): LC-01 to LC-10 and LC-19. LC-11 to LC-18, LC-20 to LC-22 and LC-25 need a
// browser and are run there; LC-08 runs the review tool, and LC-23 and LC-24 the server part and the snapshot, which
// stay out of the source release, with the private tests. The page's own parts run here on the code the page runs:
// src/library.ts for the photo, the name, the files and a submission file's checks;
// src/add-photo.ts for adding a photo to a profile without one; src/saved-profiles.ts and src/saved-section.ts for the
// lists, the cards and their messages; tools/site-files.mjs for the site's library/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';

import {
  addButtonText,
  addedText,
  addingLine,
  COMPARED_HEADS,
  comparedCells,
  differenceText,
  goneText,
  inLibraryText,
  isPhoto,
  NO_JPEG,
  notUsed,
  notUsedHere,
  OWN_PROFILE,
  photoFit,
  STORAGE_FULL,
  unfitText,
  type PhotoFit,
} from '../src/add-photo.js';
import { readStrip, stripPhoto, type Pt } from '../src/calibrate.js';
import { dec, enc } from '../src/photo.js';
import {
  checkParts,
  COPY_POINTS,
  emailAddress,
  entryFileText,
  jpegAddress,
  jpegSegments,
  jpegSize,
  libraryEntries,
  libraryHasSaid,
  libraryHasText,
  libraryId,
  madeSaid,
  namePreview,
  notTakenSaid,
  notTakenText,
  PART_LABELS,
  PART_NAMES,
  photoAlternative,
  photoCopy,
  pngSize,
  readAgain,
  readProfileFile,
  SENDING,
  sentText,
  submissionChecks,
  submissionFileName,
  TICK,
  withoutCameraData,
  type LibraryEntry,
} from '../src/library.js';
import { LIBRARY_SERVER } from '../src/library-server.js';
import { plain, RULE_ID } from '../src/page-text.js';
import { parseProfileFile, profileFileText, type StoredProfileSpec } from '../src/profile.js';
import { Refusal } from '../src/refusal.js';
import { bare, SavedFilaments } from '../src/saved-profiles.js';
import { calibrationSaid, libraryFacts, PHOTO_FAILED, PHOTO_LOADING, SavedSection, saveMeasured, type ChosenFile } from '../src/saved-section.js';
import { PROFILES_KEY, type KeyValueStore, type SavedWhite } from '../src/tone-store.js';
import { cornersOf, FA04, project, render, VIEWS, type Camera } from './strip-photo.js';

interface SiteFiles {
  pageText(root: string, name: string, heldBack?: boolean, server?: boolean): string;
  libraryServer(root: string): string | null;
  pagePolicy(html: string): string;
  libraryFiles(folder: string): Map<string, Uint8Array>;
  libraryId(name: string): string;
  byName(a: string, b: string): number;
}
const site = (await import(new URL('../../tools/site-files.mjs', import.meta.url).href)) as SiteFiles;

/** Local storage, which a test can block, fill up, or limit to values of a set length. */
class Storage implements KeyValueStore {
  readonly items = new Map<string, string>();
  full = false;
  /** The longest value it takes; longer ones throw, as a full storage does. */
  limit = Infinity;
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.full || value.length > this.limit) throw new Error('the quota has been exceeded');
    this.items.set(key, value);
  }
}

/** The section with its lists; `server`: where Send to the library sends, as on both sites, or null, as in the source release (LB-69). */
const opened = (heldBack = false, store: KeyValueStore | null = new Storage(), server: string | null = null) => {
  const filaments = new SavedFilaments(store);
  return { filaments, section: new SavedSection(filaments, heldBack, server) };
};
/** LB-60: the library's server part on both sites. */
const SERVER = '/api/library';
const allCards = (section: SavedSection) => section.view('0.8', '3').groups.flatMap((g) => g.cards);
const cardOf = (section: SavedSection, name: string) => allCards(section).find((c) => c.name === name)!;
const said = (section: SavedSection) => section.said.map((s) => s.text).join(' ');
const isRefusal = (rule: string, reason: RegExp) => (e: unknown) => e instanceof Refusal && e.rule === rule && reason.test(e.message);

// ---- Test files: JPEG and PNG files whose markers can be read, and a profile with its photo.

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
/** Base64, worked out here for the expected texts. */
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
/** A segment: its marker, then its length and its bytes. */
const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
const APP1 = segment(0xe1, [...ascii('Exif'), 0, 0, ...ascii('GPS 51.4778 N 0.0014 W, 2026:12:06 10:22, Phone 15')]);
const COM = segment(0xfe, ascii('sent in by someone@example.com'));

/**
 * A JPEG file: SOI, JFIF's APP0, the segments given, a quantization table, a frame of this size, a Huffman table and a
 * scan whose coded data holds a stuffed 0xFF and a restart marker, then EOI. `pad` adds that many bytes to the scan.
 */
function jpeg(width: number, height: number, extra: number[][] = [], pad = 0): Uint8Array {
  const app0 = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const dqt = segment(0xdb, [0, ...Array.from({ length: 64 }, (_, k) => 1 + (k % 9))]);
  const sof = segment(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0]);
  const dht = segment(0xc4, [0, 1, ...Array(15).fill(0), 0]);
  const sos = segment(0xda, [1, 1, 0, 0, 63, 0]);
  const coded = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, ...Array.from({ length: pad }, (_, k) => k % 200)];
  return Uint8Array.from([0xff, 0xd8, ...app0, ...extra.flat(), ...dqt, ...sof, ...dht, ...sos, ...coded, 0xff, 0xd9]);
}

/** A PNG file's signature and header. */
function png(width: number, height: number): Uint8Array {
  const word = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...word(13), ...ascii('IHDR'), ...word(width), ...word(height), 8, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
}

/** LB-24's example, measured on 2026-12-06: T falls by a factor of 3 from 0.8 to 3 mm, so its light ratio is 3.0. */
const POINTS = [0.4, 1.2, 2.4, 4.8].map((t): [number, number] => [t, Number((0.9 * Math.exp((-Math.log(3) / 2.2) * t)).toFixed(6))]);
const PHOTO_BYTES = jpeg(1200, 470);
const PHOTO = jpegAddress(PHOTO_BYTES);
const CORNERS: [number, number][] = [[80.4, 120.25], [1119.6, 118.5], [1121, 335.75], [79, 337]];
const withPhoto = (name: string): SavedWhite => ({ kind: 'stored', name, measured: '2026-12-06', points: POINTS, photo: PHOTO, corners: CORNERS });
const LEAD = ['Sunlu', 'PLA', 'Meta White', 'Bambu X1C', '202', '0.4'];
const LEAD_NAME = 'Sunlu PLA Meta White Bambu X1C 202 0.4';
const LEAD_FILE = 'Sunlu_PLA_Meta_White_Bambu_X1C_202_0_4-library.json';

test('JPEG files: segments to the end-of-image marker, through stuffed bytes and restart markers; the size; APP1 to APP15 and comments left out, every other byte as it was', () => {
  const plainFile = jpeg(1200, 470);
  const tagged = jpeg(1200, 470, [APP1, COM, segment(0xed, ascii('Photoshop 3.0')), segment(0xe2, ascii('ICC_PROFILE'))]);
  assert.deepEqual(jpegSegments(plainFile)?.map((s) => s.marker.toString(16)), ['d8', 'e0', 'db', 'c0', 'c4', 'da', 'd9']);
  assert.deepEqual(jpegSize(tagged), { width: 1200, height: 470 });
  assert.deepEqual(withoutCameraData(tagged), plainFile, 'APP1, the comment, APP13 and APP2 left out; the rest byte for byte');
  assert.deepEqual(withoutCameraData(plainFile), plainFile);
  // Fill bytes before a marker, and bytes after the end of the image, stay where they are.
  const filled = Uint8Array.from([...plainFile.subarray(0, 2), 0xff, ...plainFile.subarray(2), 0x00, 0x01]);
  assert.deepEqual(withoutCameraData(filled), filled);
  for (const bytes of [new Uint8Array(0), png(10, 10), Uint8Array.from([0xff, 0xd8, 0xff]), plainFile.subarray(0, plainFile.length - 2)]) {
    assert.equal(jpegSize(bytes), null);
    assert.equal(withoutCameraData(bytes), null);
  }
  assert.deepEqual(pngSize(png(640, 480)), { width: 640, height: 480 });
});

// ---- LC-01: LB-23 and LB-24.

const ONLY = 'can hold only letters, digits, spaces, hyphens, plus signs, periods, ampersands, apostrophes, slashes and parentheses.';
const TEMPERATURE = 'Temperature used must be a whole number of °C from 150 to 350, such as 202.';
const NOZZLE = 'Nozzle size must be a number of mm from 0.1 to 2, with at most two decimals, such as 0.4.';
const UNTICKED = 'Tick the box to give the profile and its photo to the public domain. The library can take it only that way.';

test('LC-01: LB-24\'s six parts give its name; every refusal word for word, with the focus on its box; "0,40", ".6" and "1.0" give 0.4, 0.6 and 1', () => {
  assert.deepEqual(PART_NAMES, ['Manufacturer', 'Material type', 'Material name', 'Printer used', 'Temperature used', 'Nozzle size']);
  assert.deepEqual(PART_LABELS, ['Manufacturer', 'Material type', 'Material name', 'Printer used', 'Temperature used, °C', 'Nozzle size, mm']);
  const lead = checkParts(LEAD, true);
  assert.ok(lead.ok);
  assert.equal(lead.name, LEAD_NAME);
  assert.deepEqual(lead.library, { manufacturer: 'Sunlu', materialType: 'PLA', materialName: 'Meta White', printer: 'Bambu X1C', temperatureC: 202, nozzleMm: 0.4, license: 'CC0-1.0' });
  const refused = (parts: string[], ticked = true) => {
    const check = checkParts(parts, ticked);
    return check.ok ? check.name : [check.at, check.message];
  };
  const swap = (k: number, part: string) => LEAD.map((p, j) => (j === k ? part : p));
  // Each part empty in turn, also when it holds only spaces.
  for (let k = 0; k < 6; k++) {
    for (const empty of ['', '   ']) assert.deepEqual(refused(swap(k, empty)), [k, `Fill in every part of the name. ${PART_NAMES[k]} is empty.`]);
  }
  // The first four: a "<", 41 characters, and what they may hold.
  for (let k = 0; k < 4; k++) {
    assert.deepEqual(refused(swap(k, 'PLA<')), [k, `${PART_NAMES[k]} ${ONLY}`]);
    assert.deepEqual(refused(swap(k, 'x'.repeat(41))), [k, `${PART_NAMES[k]} can be at most 40 characters long.`]);
    assert.equal(typeof refused(swap(k, 'x'.repeat(40))), 'string', '40 characters');
    for (const ok of ["PLA+ (matte) & co's/x.y-z", 'Süper Pläst', '日本 フィラメント', 'Ελληνικά', 'हिन्दी']) assert.equal(typeof refused(swap(k, ok)), 'string', ok);
    for (const not of ['a_b', 'a,b', 'a"b', 'a:b', 'a#b', 'a@b', 'a;b', 'a’s', '٣']) assert.deepEqual(refused(swap(k, not)), [k, `${PART_NAMES[k]} ${ONLY}`], not);
  }
  // A part of 40 characters counts each character once, whatever its alphabet.
  assert.equal(typeof refused(swap(2, '日'.repeat(40))), 'string');
  assert.equal(typeof refused(swap(2, '\u{1D4D0}'.repeat(40))), 'string', 'a letter outside the Basic Multilingual Plane is one character');
  assert.deepEqual(refused(swap(2, '\u{1D4D0}'.repeat(41))), [2, 'Material name can be at most 40 characters long.']);
  // Temperatures.
  for (const [t, given] of [['149', null], ['150', '150'], ['350', '350'], ['351', null], ['202.5', null], ['abc', null], ['0202', '202'], ['+202', null]] as const) {
    assert.deepEqual(refused(swap(4, t)), given === null ? [4, TEMPERATURE] : `Sunlu PLA Meta White Bambu X1C ${given} 0.4`, t);
  }
  // Nozzle sizes.
  for (const [n, given] of [['0.05', null], ['0.1', '0.1'], ['2', '2'], ['2.5', null], ['0.125', null], ['0,40', '0.4'], ['.6', '0.6'], ['1.0', '1'], ['0.10', '0.1'], ['1.25', '1.25'], ['2.00', '2'], ['2.01', null], ['.', null], ['1..2', null], ['-0.4', null], ['0.4 mm', null]] as const) {
    assert.deepEqual(refused(swap(5, n)), given === null ? [5, NOZZLE] : `Sunlu PLA Meta White Bambu X1C 202 ${given}`, n);
  }
  // Runs of spaces inside the parts and at their ends.
  assert.equal(refused(['  Sunlu ', 'PLA', ' Meta    White ', 'Bambu  X1C', ' 202 ', ' 0.4 ']), LEAD_NAME);
  // The check box, after every part; the first that fails speaks.
  assert.deepEqual(refused(LEAD, false), [TICK, UNTICKED]);
  assert.equal(TICK, 6);
  assert.deepEqual(refused(['', 'PL<A', '', '', '1', '9'], false), [0, 'Fill in every part of the name. Manufacturer is empty.']);
  assert.deepEqual(refused(['Sunlu', 'PL<A', '', '', '1', '9'], false), [1, `Material type ${ONLY}`]);
  // LB-22: the name as the boxes are filled in.
  assert.equal(namePreview(['', '', '', '', '', '']), '(empty)');
  assert.equal(namePreview(['  ', '', ' ', '', '', '']), '(empty)');
  assert.equal(namePreview([' Sunlu ', '', 'Meta  White', '', '202', '']), 'Sunlu Meta  White 202');
});

test('LC-01, LB-22, LB-23: in the section, each refusal is said with a refusal\'s color, gives the place that takes the focus, and makes no file', () => {
  const { filaments, section } = opened();
  filaments.add(withPhoto('My Sunlu'));
  assert.ok(section.submit('My Sunlu'));
  for (const [parts, ticked, at, message] of [
    [['', 'PLA', 'Meta White', 'Bambu X1C', '202', '0.4'], true, 0, 'Fill in every part of the name. Manufacturer is empty.'],
    [['Sunlu', 'PLA', 'Meta White', 'Bambu<X1C', '202', '0.4'], true, 3, `Printer used ${ONLY}`],
    [['Sunlu', 'PLA', 'Meta White', 'Bambu X1C', '202.5', '0.4'], true, 4, TEMPERATURE],
    [['Sunlu', 'PLA', 'Meta White', 'Bambu X1C', '202', '0.125'], true, 5, NOZZLE],
    [LEAD, false, 6, UNTICKED],
  ] as const) {
    assert.deepEqual(section.make(parts, ticked), { at });
    assert.deepEqual(section.said, [{ text: message, bad: true }]);
    assert.equal(cardOf(section, 'My Sunlu').asks, 'submit', 'the form stays');
  }
  assert.equal(filaments.whites.find('My Sunlu')!.parts, undefined, 'no parts kept until a file is made');
});

// ---- LC-02, LC-03: LB-10 to LB-12.

test('LC-02, LC-03: the copy of FA-04\'s photo, turned four ways, and of a photo with the strip small: the rectangle round the mapped points, cut to the photo, scaled to 1,200 pixels or not at all; the corners moved and scaled; read again, the same steps and each T_n within 0.5%', () => {
  const small: Camera = { width: 1600, height: 1000, pixelsPerMm: 6 };
  // A photo hardly wider than the strip: the copy's margin beyond the ends lies outside it, and the copy is cut there.
  const narrow: Camera = { width: 1560, height: 1000, pixelsPerMm: 12 };
  const cases = [
    ...VIEWS.map((view) => ({ camera: FA04, view, what: `FA-04 turned ${view.turn - 4}°` })),
    { camera: small, view: VIEWS[1], what: 'the strip small' },
    { camera: narrow, view: VIEWS[0], what: 'the margin outside the photo' },
  ];
  for (const { camera, view, what } of cases) {
    const image = render(camera, view);
    const read = stripPhoto(image);
    const clicks = cornersOf(camera, view);
    const reading = readStrip(read, [clicks[2], clicks[0], clicks[3], clicks[1]]);
    assert.deepEqual(reading.refusals, [], what);
    const copy = photoCopy(image, read, reading.corners);
    // The smallest rectangle of whole pixels round the four points that the map takes COPY_POINTS to, cut to the photo.
    const mapped = COPY_POINTS.map(([x, z]) => project(camera, view, x, z));
    const xs = mapped.map((p) => p[0]), ys = mapped.map((p) => p[1]);
    const cut = {
      x0: Math.max(0, Math.floor(Math.min(...xs))),
      y0: Math.max(0, Math.floor(Math.min(...ys))),
      x1: Math.min(camera.width, Math.ceil(Math.max(...xs))),
      y1: Math.min(camera.height, Math.ceil(Math.max(...ys))),
    };
    assert.deepEqual(copy.cut, cut, what);
    if (camera === narrow) assert.ok(Math.min(...xs) < 0 && Math.max(...xs) > camera.width && cut.x0 === 0 && cut.x1 === camera.width, `${what}: ${xs.map(Math.round)}`);
    for (const [u, v] of mapped) {
      const inPhoto = u >= 0 && u <= camera.width && v >= 0 && v <= camera.height;
      if (inPhoto) assert.ok(u >= cut.x0 && u <= cut.x1 && v >= cut.y0 && v <= cut.y1, `${what}: (${u}, ${v}) in the rectangle`);
    }
    const [w, h] = [cut.x1 - cut.x0, cut.y1 - cut.y0];
    if (camera === small) {
      assert.ok(Math.max(w, h) < 1200, `${what}: the rectangle is ${w} × ${h}`);
      assert.deepEqual([copy.image.width, copy.image.height], [w, h], `${what}: never scaled up`);
      // Not scaled, the copy holds the photo's own pixels.
      for (const [i, j] of [[0, 0], [w - 1, h - 1], [w >> 1, h >> 1]]) {
        assert.deepEqual([...copy.image.data.subarray(4 * (j * w + i), 4 * (j * w + i) + 4)], [...image.data.subarray(4 * ((cut.y0 + j) * camera.width + cut.x0 + i), 4 * ((cut.y0 + j) * camera.width + cut.x0 + i) + 4)]);
      }
    } else {
      assert.ok(Math.max(w, h) > 1200, `${what}: the rectangle is ${w} × ${h}`);
      assert.equal(Math.max(copy.image.width, copy.image.height), 1200, what);
      assert.equal(Math.min(copy.image.width, copy.image.height), Math.round(Math.min(w, h) / (Math.max(w, h) / 1200)), what);
    }
    // The corners match the clicked ones, moved and scaled, to 2 decimals; in the reading's order.
    const [kx, ky] = [copy.image.width / w, copy.image.height / h];
    for (let k = 0; k < 4; k++) {
      const [u, v] = clicks[k];
      assert.ok(Math.abs(copy.corners[k][0] - (u - cut.x0) * kx) <= 0.0051 && Math.abs(copy.corners[k][1] - (v - cut.y0) * ky) <= 0.0051, `${what}: corner ${k}`);
      assert.equal(copy.corners[k][0], Number(copy.corners[k][0].toFixed(2)));
    }
    assert.ok(copy.image.data.every((b, k) => k % 4 !== 3 || b === 255), 'every pixel opaque');
    // LC-03, LB-12: read again from the copy and its corners, before the JPEG step.
    const again = readAgain(stripPhoto(copy.image), copy.corners, reading.points!, 0.005);
    assert.ok(again.passes, `${what}: ${JSON.stringify({ sameSteps: again.sameSteps, refusals: again.refusals, worst: again.worst })}`);
    assert.equal(again.steps.length, 12);
  }
});

test('LB-10: a photo that FC-30 scaled down to 4,000 pixels is cut from the photo as decoded, before the scaling; its corners are moved from the pixels the reading used', () => {
  const camera: Camera = { width: 4400, height: 2900, pixelsPerMm: 19 };
  const view = VIEWS[0];
  const image = render(camera, view);
  const read = stripPhoto(image);
  assert.deepEqual([read.width, read.height], [4000, 2636]);
  const clicks = cornersOf(camera, view).map(([u, v]): [number, number] => [(u * read.width) / camera.width, (v * read.height) / camera.height]);
  const reading = readStrip(read, clicks);
  assert.deepEqual(reading.refusals, []);
  const copy = photoCopy(image, read, reading.corners);
  const mapped = COPY_POINTS.map(([x, z]) => project(camera, view, x, z));
  assert.deepEqual(copy.cut.x0, Math.max(0, Math.floor(Math.min(...mapped.map((p) => p[0])))));
  assert.deepEqual(copy.cut.y1, Math.min(camera.height, Math.ceil(Math.max(...mapped.map((p) => p[1])))));
  assert.equal(Math.max(copy.image.width, copy.image.height), 1200);
  const again = readAgain(stripPhoto(copy.image), copy.corners, reading.points!, 0.005);
  assert.ok(again.passes, JSON.stringify({ refusals: again.refusals, worst: again.worst }));
});

test('LB-10: a pixel that is not opaque counts as over white, as FC-30 reads it, in a copy scaled down and in one that is not', () => {
  // A photo of one gray, 100 of 255, with its left half clear and its right half half clear, and a strip in its middle.
  for (const [w, h, what] of [[400, 200, 'not scaled'], [3000, 1500, 'scaled down']] as const) {
    const data = new Uint8Array(4 * w * h);
    for (let p = 0; p < w * h; p++) data.set([100, 100, 100, p % w < w / 2 ? 0 : 128], 4 * p);
    const corners: [number, number][] = [[w / 4, h / 3], [(3 * w) / 4, h / 3], [(3 * w) / 4, (2 * h) / 3], [w / 4, (2 * h) / 3]];
    const copy = photoCopy({ width: w, height: h, data }, { width: w, height: h }, corners);
    const { width: W, height: H, data: out } = copy.image;
    assert.ok((what === 'not scaled') === (W === copy.cut.x1 - copy.cut.x0), what);
    const left = out.subarray(4 * (Math.floor(H / 2) * W + 2), 4 * (Math.floor(H / 2) * W + 2) + 4);
    const right = out.subarray(4 * (Math.floor(H / 2) * W + W - 3), 4 * (Math.floor(H / 2) * W + W - 3) + 4);
    const half = Math.round(255 * enc((128 / 255) * dec(100 / 255) + 1 - 128 / 255));
    assert.deepEqual([...left], [255, 255, 255, 255], `${what}: clear is white`);
    assert.deepEqual([...right], [half, half, half, 255], `${what}: half clear is half over white`);
  }
});

test('LB-12, LB-41 (e): reading again fails when the steps are not the same, when a T differs by more than allowed, or when the corners are elsewhere; FC-38 (a) is left out', () => {
  const view = VIEWS[0];
  const image = render(FA04, view);
  const read = stripPhoto(image);
  const reading = readStrip(read, cornersOf(FA04, view));
  const points = reading.points!;
  assert.ok(readAgain(read, cornersOf(FA04, view), points).passes);
  const higher = points.map(([t, T], k): [number, number] => [t, k === 4 ? T * 1.05 : T]);
  const fifth = readAgain(read, cornersOf(FA04, view), higher);
  assert.ok(!fifth.passes && fifth.sameSteps && Math.abs(fifth.worst - (1 - 1 / 1.05)) < 0.005, String(fifth.worst));
  assert.ok(!readAgain(read, cornersOf(FA04, view), points.slice(0, 9)).passes, 'fewer steps');
  const moved = cornersOf(FA04, view).map(([u, v]): [number, number] => [u + 80, v]);
  assert.ok(!readAgain(read, moved, points).passes, 'the corners moved 80 pixels, 6 mm');
  const nowhere = readAgain(read, [[0, 0], [1, 0], [2, 0], [3, 0]], points);
  assert.ok(!nowhere.passes && nowhere.refusals.length === 1);
  // The screen clipped everywhere beyond the free edge: FC-38 (a) refuses the reading, and reading again leaves it out.
  const clipped = { ...read, peak: Uint8Array.from(read.peak) };
  const [a0, a1] = [project(FA04, view, 0, 27), project(FA04, view, 120, 27)];
  for (let p = 0; p < clipped.peak.length; p++) {
    const [u, v] = [(p % read.width) + 0.5, Math.floor(p / read.width) + 0.5];
    if ((a1[0] - a0[0]) * (v - a0[1]) - (a1[1] - a0[1]) * (u - a0[0]) > 0 === (a1[0] - a0[0]) * (project(FA04, view, 60, 40)[1] - a0[1]) - (a1[1] - a0[1]) * (project(FA04, view, 60, 40)[0] - a0[0]) > 0) clipped.peak[p] = 255;
  }
  const refusedA = readStrip(clipped, cornersOf(FA04, view));
  assert.deepEqual([refusedA.cases, refusedA.points], [['a'], null]);
  assert.ok(readAgain(clipped, cornersOf(FA04, view), points).passes, 'FC-38 (a) is left out');
});

// ---- LC-04: LB-16.

/** FC-43 as the build wrote it before this addendum, for the byte-for-byte comparison. */
function before(profile: StoredProfileSpec): string {
  const round6 = (x: number) => Number(x.toFixed(6));
  const lines = ['{', '  "lithophunProfile": 1,', `  "name": ${JSON.stringify(profile.name)},`];
  if (profile.measured) lines.push(`  "measured": ${JSON.stringify(profile.measured)},`);
  lines.push('  "points": [');
  profile.points.forEach(([t, T], k) => lines.push(`    [${round6(t)}, ${round6(T)}]${k < profile.points.length - 1 ? ',' : ''}`));
  lines.push('  ]', '}', '');
  return lines.join('\n');
}

const OUT = 'build/test-out/library';

test('LC-04: a profile file with its photo and corners, saved and loaded again; faulty files refused with their reasons; earlier files unchanged; the Node command the same with and without the photo', async () => {
  const profile = withPhoto('PLA Meta white');
  const text = profileFileText(profile, { photo: PHOTO, corners: CORNERS });
  assert.equal(
    text,
    `${before(profile).slice(0, -'  ]\n}\n'.length)}  ],\n  "photo": "${PHOTO}",\n  "corners": [[80.4, 120.25], [1119.6, 118.5], [1121, 335.75], [79, 337]]\n}\n`,
    'two keys after "points", each on one line',
  );
  const loaded = readProfileFile(text);
  assert.deepEqual(loaded, profile, 'the same points, photo and corners');
  assert.deepEqual(Uint8Array.from(atob(loaded.photo!.split(',')[1]), (c) => c.charCodeAt(0)), PHOTO_BYTES, 'the same photo bytes');
  // Through the section: Save file writes them, Load profile file keeps them.
  const { filaments, section } = opened();
  filaments.add(profile);
  assert.deepEqual(section.file('white', 'PLA Meta white'), { name: 'PLA_Meta_white.json', text });
  const elsewhere = opened();
  elsewhere.section.load([{ name: 'PLA_Meta_white.json', bytes: new TextEncoder().encode(text) }]);
  assert.equal(said(elsewhere.section), 'Added "PLA Meta white" from PLA_Meta_white.json. It is now in use.');
  assert.deepEqual(elsewhere.filaments.whites.find('PLA Meta white'), profile);
  // Faulty files, each refused with its reason.
  const faulty = (photo: unknown, corners: unknown) => {
    const data = JSON.parse(before(profile)) as Record<string, unknown>;
    if (photo !== undefined) data.photo = photo;
    if (corners !== undefined) data.corners = corners;
    return JSON.stringify(data);
  };
  const exactly = (bytes: number) => {
    const base = jpeg(1200, 470).length;
    const file = jpeg(1200, 470, [], bytes - base);
    assert.equal(file.length, bytes);
    return jpegAddress(file);
  };
  const cases: [string, string, RegExp][] = [
    ['a PNG photo', faulty(`data:image/png;base64,${b64(png(1200, 470))}`, CORNERS), /^LB-16: the photo of profile PLA Meta white is not a JPEG$/],
    ['PNG bytes called a JPEG', faulty(jpegAddress(png(1200, 470)), CORNERS), /^LB-16: the photo of profile PLA Meta white is not a JPEG$/],
    ['a photo of 500,001 bytes', faulty(exactly(500_001), CORNERS), /^LB-16: the photo of profile PLA Meta white is 500,001 bytes, over the 500,000 a profile file can carry$/],
    ['three corners', faulty(PHOTO, CORNERS.slice(0, 3)), /^LB-16: the corners of profile PLA Meta white are not four points inside its photo$/],
    ['a corner outside the photo', faulty(PHOTO, [...CORNERS.slice(0, 3), [1200.01, 300]]), /^LB-16: the corners of profile PLA Meta white are not four points inside its photo$/],
    ['a corner that is no number', faulty(PHOTO, [...CORNERS.slice(0, 3), [1100, '300']]), /^LB-16: the corners of profile PLA Meta white are not four points inside its photo$/],
    ['a photo and no corners', faulty(PHOTO, undefined), /^LB-16: the corners of profile PLA Meta white are not four points inside its photo$/],
    ['corners and no photo', faulty(undefined, CORNERS), /^LB-16: profile PLA Meta white gives the corners of a photo, but no photo$/],
  ];
  for (const [what, file, reason] of cases) {
    assert.throws(() => readProfileFile(file), isRefusal('LB-16', reason), what);
    const page = opened();
    page.section.load([{ name: 'a.json', bytes: new TextEncoder().encode(file) }]);
    assert.equal(page.section.said.length, 1, what);
    assert.equal(page.section.said[0].bad, true, what);
    assert.equal(page.section.said[0].text, `a.json was not added. ${plain(reason.source.slice(1, -1).replace(/\\/g, ''))}.`, what);
    assert.deepEqual(page.filaments.whites.profiles, [], `${what}: nothing added`);
  }
  assert.deepEqual(readProfileFile(faulty(exactly(500_000), [[0, 0], [1200, 0], [1200, 470], [0, 470]])).corners, [[0, 0], [1200, 0], [1200, 470], [0, 470]], '500,000 bytes, and corners on the photo\'s edges');
  // FC-43's files from before: the same, byte for byte, and they load as they did.
  for (const p of [
    { kind: 'stored', name: 'PLA white', points: [[0.4, 0.82], [1.2, 0.55], [2.4, 0.3], [4.8, 0.1]], measured: '2026-12-11' },
    { kind: 'stored', name: 'No date', points: [[0.4, 0.8123456789], [4.8, 0.0000014]] },
    { kind: 'stored', name: 'Filament 2026-12-05', points: POINTS, measured: '2026-12-05' },
  ] as StoredProfileSpec[]) {
    assert.equal(profileFileText(p), before(p), p.name);
    assert.deepEqual(readProfileFile(before(p)), parseProfileFile(before(p)), p.name);
  }
  // The Node command reads a file with a photo as before, leaving out the two keys: the same thickness at every sample.
  await mkdir(OUT, { recursive: true });
  const outputs: Uint8Array[][] = [];
  for (const [which, content] of [['with', text], ['without', before(profile)]]) {
    const file = `${OUT}/${which}-photo.json`;
    await writeFile(file, content);
    const out = `${OUT}/cli-${which}`;
    await rm(out, { force: true, recursive: true });
    const run = spawnSync(process.execPath, ['build/src/cli/lithophun.js', 'cylinder', 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png', '--diameter', '40', '--height', '30', '--no-fitter', '--curve', 'perceptual', '--profile', file, '--out', out], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /, profile PLA Meta white$/m);
    const job = 'P1-bad-cats-27970984816-cropped-2025-cylinder';
    outputs.push([new Uint8Array(await readFile(`${out}/${job}.3mf`)), new Uint8Array(await readFile(`${out}/${job}.stl`))]);
  }
  assert.deepEqual(outputs[0], outputs[1], 'the same 3MF and STL, byte for byte');
});

test('LB-16: a profile saved without its photo takes the photo of a file that has it, with its own message; one that has a photo keeps its own', () => {
  const { filaments, section } = opened();
  const { photo: _photo, corners: _corners, ...without } = withPhoto('A');
  filaments.add(without);
  const text = profileFileText(withPhoto('A'), { photo: PHOTO, corners: CORNERS });
  section.load([{ name: 'a.json', bytes: new TextEncoder().encode(text) }]);
  assert.equal(said(section), '"A" was already saved, and now has its photo. It is now in use.');
  assert.equal(filaments.whites.find('A')!.photo, PHOTO);
  assert.equal(cardOf(section, 'A').facts, 'Measured December 6, 2026. Light ratio 3.0 to 1. Photo kept.');
  const other = jpegAddress(jpeg(1000, 400));
  section.load([{ name: 'b.json', bytes: new TextEncoder().encode(profileFileText(withPhoto('A'), { photo: other, corners: [[10, 10], [990, 10], [990, 390], [10, 390]] })) }]);
  assert.equal(said(section), '"A" was already saved. It is now in use.');
  assert.equal(filaments.whites.find('A')!.photo, PHOTO, 'its own photo stays');
  assert.equal(filaments.whites.profiles.length, 1);
});

// ---- LC-05: LB-25 and LB-26.

const LEAD_TEXT = [
  '{',
  '  "lithophunProfile": 1,',
  '  "name": "Sunlu PLA Meta White Bambu X1C 202 0.4",',
  '  "measured": "2026-12-06",',
  '  "points": [',
  ...POINTS.map(([t, T], k) => `    [${t}, ${T}]${k < POINTS.length - 1 ? ',' : ''}`),
  '  ],',
  `  "photo": "data:image/jpeg;base64,${b64(PHOTO_BYTES)}",`,
  '  "corners": [[80.4, 120.25], [1119.6, 118.5], [1121, 335.75], [79, 337]],',
  '  "library": {"manufacturer": "Sunlu", "materialType": "PLA", "materialName": "Meta White", "printer": "Bambu X1C", "temperatureC": 202, "nozzleMm": 0.4, "license": "CC0-1.0"}',
  '}',
  '',
].join('\n');
const LEAD_EMAIL =
  'mailto:info@lithophun.com?subject=Library%3A%20Sunlu%20PLA%20Meta%20White%20Bambu%20X1C%20202%200.4' +
  '&body=Attached%3A%20Sunlu_PLA_Meta_White_Bambu_X1C_202_0_4-library.json%0D%0A%0D%0AI%20give%20this%20profile%20and%20its%20photo%20to%20the%20public%20domain%20(CC0%201.0).';
const LEAD_SENT =
  'Your browser saved "Sunlu_PLA_Meta_White_Bambu_X1C_202_0_4-library.json" with your downloads. Send it by email to info@lithophun.com, ' +
  'with the subject "Library: Sunlu PLA Meta White Bambu X1C 202 0.4". It is checked by hand before it is added to the library.';

test('LC-05: LB-24\'s example, with a fixed photo and fixed corners: the file\'s name, its text and the email link, character for character', () => {
  assert.equal(submissionFileName(LEAD_NAME), LEAD_FILE);
  assert.equal(emailAddress(LEAD_FILE, LEAD_NAME), LEAD_EMAIL);
  assert.equal(sentText(LEAD_FILE, LEAD_NAME), LEAD_SENT);
  assert.equal(madeSaid(LEAD_FILE), 'Made the file "Sunlu_PLA_Meta_White_Bambu_X1C_202_0_4-library.json". Send it by email to info@lithophun.com.');
  // Through the card: the form, Make submission file, and what the card shows then.
  const store = new Storage();
  const { filaments, section } = opened(false, store);
  filaments.add(withPhoto('My Sunlu'));
  assert.ok(section.submit('My Sunlu'));
  const card = cardOf(section, 'My Sunlu');
  assert.deepEqual([card.asks, card.parts, card.buttons.map((b) => [b.text, b.name])], ['submit', ['', '', '', '', '', ''], [['Make submission file', 'Make submission file My Sunlu'], ['Cancel', 'Cancel My Sunlu']]]);
  const made = section.make(['Sunlu', 'PLA', 'Meta  White', 'Bambu X1C', '202', '0,40'], true);
  assert.deepEqual(made, { file: { name: LEAD_FILE, text: LEAD_TEXT } });
  assert.deepEqual(section.said, [{ text: madeSaid(LEAD_FILE), bad: false }]);
  const sent = cardOf(section, 'My Sunlu');
  assert.deepEqual([sent.asks, sent.sent, sent.buttons.map((b) => [b.text, b.name])], ['sent', { text: LEAD_SENT, email: LEAD_EMAIL }, [['Done', 'Done My Sunlu']]]);
  // The saved profile keeps its own name, and the six parts for the next time.
  const kept = filaments.whites.find('My Sunlu')!;
  assert.deepEqual(kept.parts, LEAD);
  assert.deepEqual(new SavedFilaments(store).whites.find('My Sunlu')!.parts, LEAD, 'also after a reload');
  section.cancel();
  assert.ok(section.submit('My Sunlu'));
  assert.deepEqual(cardOf(section, 'My Sunlu').parts, LEAD, 'the second form starts with the same parts');
  // The file is a profile file with its photo, which the page and the Node command read as such.
  assert.deepEqual(readProfileFile(LEAD_TEXT), { kind: 'stored', name: LEAD_NAME, measured: '2026-12-06', points: POINTS, photo: PHOTO, corners: CORNERS });
});

test('LC-05, LB-25, LB-26, LB-64: Send to the library, on both sites: the same file; while the page waits, the form disabled and its line "Sending…"; each answer\'s texts word for word; a send that fails has LB-26\'s text for it, with the email link; a form canceled meanwhile changes only the message', () => {
  const store = new Storage();
  const { filaments, section } = opened(false, store, SERVER);
  filaments.add(withPhoto('My Sunlu'));
  assert.equal(section.submit('My Sunlu'), 'submit');
  const buttons = () => cardOf(section, 'My Sunlu').buttons.map((b) => [b.text, b.name]);
  assert.deepEqual(buttons(), [['Send to the library', 'Send to the library My Sunlu'], ['Cancel', 'Cancel My Sunlu']]);
  // LB-23: Make submission file's checks, in its order; a refusal says why, with a refusal's color, and sends nothing.
  assert.deepEqual(section.send(LEAD, false), { at: TICK });
  assert.deepEqual(section.said, [{ text: 'Tick the box to give the profile and its photo to the public domain. The library can take it only that way.', bad: true }]);
  assert.deepEqual(section.send(['', ...LEAD.slice(1)], true), { at: 0 });
  // LB-25: the file is Make submission file's, character for character, and the profile keeps the six parts.
  const started = section.send(['Sunlu', 'PLA', 'Meta  White', 'Bambu X1C', '202', '0,40'], true);
  assert.ok('sending' in started);
  assert.deepEqual(started.sending, { file: LEAD_FILE, name: LEAD_NAME, text: LEAD_TEXT });
  assert.deepEqual(filaments.whites.find('My Sunlu')!.parts, LEAD);
  // LB-64: while the page waits, the form stays, disabled, with its line, and the message line is empty.
  let card = cardOf(section, 'My Sunlu');
  assert.deepEqual([card.asks, card.sending, card.parts, section.said], ['submit', true, LEAD, []]);
  assert.equal(SENDING, 'Sending…');
  assert.deepEqual(section.send(LEAD, true), { at: -1 }, 'nothing more is checked or sent meanwhile');
  // (a) "sent": the card's text and Done, and the message.
  section.answered(started.sending, 'sent');
  card = cardOf(section, 'My Sunlu');
  assert.deepEqual([card.asks, card.sending, card.sent, buttons()], [
    'sent',
    undefined,
    { text: 'Sent "Sunlu PLA Meta White Bambu X1C 202 0.4" to the library. It is checked by hand before it is added. Then everyone finds it in the Lithophun library, at the end of this section.' },
    [['Done', 'Done My Sunlu']],
  ]);
  assert.deepEqual(section.said, [{ text: 'Sent "Sunlu PLA Meta White Bambu X1C 202 0.4" to the library.', bad: false }]);
  section.cancel();
  // (b) "already".
  assert.equal(section.submit('My Sunlu'), 'submit');
  assert.deepEqual(cardOf(section, 'My Sunlu').parts, LEAD, 'the second form starts with the same parts');
  const again = section.send(LEAD, true);
  assert.ok('sending' in again);
  section.answered(again.sending, 'already');
  assert.deepEqual(cardOf(section, 'My Sunlu').sent, {
    text: '"Sunlu PLA Meta White Bambu X1C 202 0.4" was sent to the library already. It is checked by hand before it is added. Then everyone finds it in the Lithophun library, at the end of this section.',
  });
  assert.deepEqual(section.said, [{ text: '"Sunlu PLA Meta White Bambu X1C 202 0.4" was sent to the library already.', bad: false }]);
  section.cancel();
  // (c) no answer that takes it: LB-26's text for this case, with Write the email and Done, and the message in a refusal's color.
  section.submit('My Sunlu');
  const third = section.send(LEAD, true);
  assert.ok('sending' in third);
  section.answered(third.sending, null);
  card = cardOf(section, 'My Sunlu');
  const NOT_TAKEN =
    'The library could not take it just now, so your browser saved "Sunlu_PLA_Meta_White_Bambu_X1C_202_0_4-library.json" with your downloads. Send it by email to info@lithophun.com, ' +
    'with the subject "Library: Sunlu PLA Meta White Bambu X1C 202 0.4". It is checked by hand before it is added to the library.';
  assert.deepEqual([card.asks, card.sent, buttons()], ['sent', { text: NOT_TAKEN, email: LEAD_EMAIL }, [['Done', 'Done My Sunlu']]]);
  assert.equal(notTakenText(LEAD_FILE, LEAD_NAME), NOT_TAKEN);
  assert.deepEqual(section.said, [{ text: 'The library could not take "Sunlu PLA Meta White Bambu X1C 202 0.4" just now, so the file was saved. Send it by email to info@lithophun.com.', bad: true }]);
  assert.deepEqual([libraryHasSaid(LEAD_NAME, false), libraryHasSaid(LEAD_NAME, true), notTakenSaid(LEAD_NAME)], [
    'Sent "Sunlu PLA Meta White Bambu X1C 202 0.4" to the library.',
    '"Sunlu PLA Meta White Bambu X1C 202 0.4" was sent to the library already.',
    'The library could not take "Sunlu PLA Meta White Bambu X1C 202 0.4" just now, so the file was saved. Send it by email to info@lithophun.com.',
  ]);
  section.cancel();
  // LB-27: a form canceled while the page waits, by another card, a file loaded or the section closed: only the message changes.
  filaments.add(withPhoto('Other'));
  for (const [cancel, asks] of [
    [() => section.ask('white', 'Other', 'rename'), 'rename'],
    [() => section.load([]), null],
    [() => section.close(), null],
  ] as const) {
    section.submit('My Sunlu');
    const sent = section.send(LEAD, true);
    assert.ok('sending' in sent);
    cancel();
    for (const result of ['sent', null] as const) {
      section.answered(sent.sending, result);
      assert.deepEqual([cardOf(section, 'My Sunlu').asks, cardOf(section, 'Other').asks], [null, asks]);
      assert.equal(section.said[0].text, result === 'sent' ? libraryHasSaid(LEAD_NAME, false) : notTakenSaid(LEAD_NAME));
    }
  }
  // The source release's form makes the file, as in version 1.1, and sends nothing.
  const release = opened(false, new Storage(), null);
  release.filaments.add(withPhoto('My Sunlu'));
  release.section.submit('My Sunlu');
  assert.deepEqual(cardOf(release.section, 'My Sunlu').buttons.map((b) => b.text), ['Make submission file', 'Cancel']);
  assert.deepEqual(release.section.make(LEAD, true), { file: { name: LEAD_FILE, text: LEAD_TEXT } });
  assert.deepEqual(cardOf(release.section, 'My Sunlu').sent, { text: LEAD_SENT, email: LEAD_EMAIL });
});

test('LB-41 (a) to (d), LB-61 (e), LB-31: a submission file\'s checks, which the review tool and the server part run, each failing on its own fault; the entry\'s id as the site\'s build gives it', () => {
  const passed = submissionChecks(LEAD_TEXT);
  assert.deepEqual(passed.checks.map((c) => [c.id, c.passed]), [['a', true], ['b', true], ['c', true], ['d', true]]);
  assert.deepEqual([passed.profile?.name, passed.partsName, passed.photo, passed.corners, passed.license], [LEAD_NAME, LEAD_NAME, PHOTO, CORNERS, 'CC0-1.0']);
  assert.deepEqual(passed.parts, { manufacturer: 'Sunlu', materialType: 'PLA', materialName: 'Meta White', printer: 'Bambu X1C', temperatureC: 202, nozzleMm: 0.4 });
  assert.deepEqual(submissionChecks(`\uFEFF${LEAD_TEXT}`).checks.map((c) => c.passed), [true, true, true, true], 'a byte order mark is left out');
  const failing = (text: string) => submissionChecks(text).checks.filter((c) => !c.passed).map((c) => `${c.id}: ${c.problem}`);
  assert.deepEqual(failing('not JSON'), [
    'a: it is not a profile file: FC-43: the file is not JSON, so it is not a Lithophun profile file',
    'b: it has no six parts to check',
    'c: the license is not given',
    'd: the photo is not a JPEG',
  ]);
  assert.deepEqual(failing(LEAD_TEXT.replace('"name": "Sunlu PLA', '"name": "Sunlu  PLA')), ['b: its name is "Sunlu  PLA Meta White Bambu X1C 202 0.4", where its parts give "Sunlu PLA Meta White Bambu X1C 202 0.4"']);
  assert.deepEqual(failing(LEAD_TEXT.replace('"Meta White"', '"Meta <White>"')).map((f) => f.slice(0, 2)), ['b:']);
  assert.deepEqual(failing(LEAD_TEXT.replace('"CC0-1.0"', '"CC-BY-4.0"')), ['c: the license is "CC-BY-4.0"']);
  assert.deepEqual(failing(LEAD_TEXT.replace(', "license": "CC0-1.0"', '')), ['c: the license is not given']);
  assert.deepEqual(failing(LEAD_TEXT.replace(PHOTO, `data:image/png;base64,${b64(png(1200, 470))}`)), ['d: the photo is not a JPEG']);
  assert.deepEqual(failing(LEAD_TEXT.replace(PHOTO, jpegAddress(jpeg(1600, 400)))), ['d: the photo is 1600 × 400 pixels']);
  assert.deepEqual(failing(LEAD_TEXT.replace('[1121, 335.75]', '[1121, 535.75]')), ['a: its corners are not all inside the photo of 1200 × 470 pixels']);
  // LB-31: the id, the same as the site's build gives it.
  for (const name of [LEAD_NAME, 'ACME A PLA White Bambu X1C 200 0.4', 'Acme-B  PLA (Ü) 200 0.4', '--x--']) assert.equal(libraryId(name), site.libraryId(name), name);
  assert.equal(libraryId(LEAD_NAME), 'sunlu-pla-meta-white-bambu-x1c-202-0-4');
});

test('LB-20, LB-21, LB-22, LB-27: Submit to library on a profile without its photo shows LB-21\'s text with Add photo and Cancel, and the message line stays; the form and the text are one card\'s at a time, and loading a file or closing the section cancels them', () => {
  const { filaments, section } = opened();
  filaments.add(withPhoto('With photo'));
  filaments.add({ kind: 'stored', name: 'No photo', points: POINTS });
  const plainButtons = (name: string) => cardOf(section, name).buttons.map((b) => b.name);
  assert.deepEqual(plainButtons('No photo'), ['Use No photo', 'Rename No photo', 'Save file No photo', 'Submit to library No photo', 'Delete No photo']);
  section.ask('white', 'With photo', 'rename');
  section.say('Renamed "X" to "With photo".');
  assert.equal(section.submit('No photo'), 'photo');
  assert.deepEqual(section.said, [{ text: 'Renamed "X" to "With photo".', bad: false }], 'the message line does not change');
  assert.deepEqual(allCards(section).map((c) => c.asks), [null, 'photo', null], 'LB-27: the rename is cancelled');
  assert.deepEqual(cardOf(section, 'No photo').needs, [
    '"No photo" has no photo yet. The library needs the photo of the calibration strip it was measured from.',
    'Choose that photo with Add photo, then click the strip\'s four corners on it, as you did when you measured it. If the reading matches "No photo", the photo is added, and the form for the library opens.',
    'If you no longer have that photo, calibrate the filament again with a new photo of its strip, and submit the new profile.',
  ]);
  assert.deepEqual(plainButtons('No photo'), ['Add photo No photo', 'Cancel No photo']);
  assert.deepEqual(cardOf(section, 'With photo').needs, undefined);
  section.cancel();
  assert.deepEqual([allCards(section).map((c) => c.asks), plainButtons('No photo')[3]], [[null, null, null], 'Submit to library No photo'], 'Cancel brings back the buttons');
  assert.equal(section.submit('No photo'), 'photo');
  section.load([]);
  assert.deepEqual(allCards(section).map((c) => c.asks), [null, null, null], 'loading a file cancels LB-21\'s text');
  section.submit('No photo');
  section.close();
  assert.deepEqual(allCards(section).map((c) => c.asks), [null, null, null], 'closing the section cancels it');
  assert.equal(section.submit('With photo'), 'submit');
  assert.deepEqual(allCards(section).map((c) => c.asks), ['submit', null, null]);
  section.ask('white', 'No photo', 'delete');
  assert.deepEqual(allCards(section).map((c) => c.asks), [null, 'delete', null], 'another card asking cancels the form');
  assert.ok(section.submit('With photo'));
  section.load([]);
  assert.deepEqual(allCards(section).map((c) => c.asks), [null, null, null], 'loading a file cancels it');
  assert.ok(section.submit('With photo'));
  section.make(LEAD, true);
  assert.equal(cardOf(section, 'With photo').asks, 'sent');
  section.close();
  assert.deepEqual(allCards(section).map((c) => c.asks), [null, null, null], 'closing the section cancels LB-26\'s text too');
  // SF-20: the form follows its profile when another tab renames it, and goes when another tab deletes it.
  const store = new Storage();
  const one = opened(false, store), two = opened(false, store);
  one.filaments.add(withPhoto('Shared'));
  two.filaments.readAgain();
  assert.ok(one.section.submit('Shared'));
  two.filaments.rename('white', 'Shared', 'Renamed');
  one.section.open();
  assert.deepEqual([cardOf(one.section, 'Renamed').asks], ['submit']);
  two.filaments.remove('white', 'Renamed');
  one.section.open();
  assert.deepEqual(allCards(one.section).map((c) => c.asks), [null]);
});

// ---- LC-06: SF-20 with photos, and LB-14.

test('LC-06: one page saves a profile with its photo, the other renames it, then deletes it: the photo follows the rename, and goes with the deletion; a storage too short for the photo keeps the profile without it, as LB-14 says', () => {
  const store = new Storage();
  const one = opened(false, store), two = opened(false, store);
  assert.equal(saveMeasured(one.filaments, withPhoto('Filament 2026-12-06')), 'Saved as "Filament 2026-12-06", with its photo, and now in use. Find it under Saved filament profiles.');
  two.filaments.readAgain();
  assert.equal(two.filaments.whites.find('Filament 2026-12-06')?.photo, PHOTO);
  two.filaments.rename('white', 'Filament 2026-12-06', 'PLA Meta white');
  one.filaments.readAgain();
  assert.deepEqual([one.filaments.used, one.filaments.whites.find('PLA Meta white')?.photo, one.filaments.whites.find('PLA Meta white')?.corners], ['PLA Meta white', PHOTO, CORNERS]);
  assert.ok(store.items.get(PROFILES_KEY)!.includes(PHOTO));
  two.filaments.remove('white', 'PLA Meta white');
  one.filaments.readAgain();
  assert.deepEqual([one.filaments.whites.profiles, one.filaments.used], [[], null]);
  assert.ok(!store.items.get(PROFILES_KEY)!.includes('data:image'), 'the photo went with it');
  // A storage that takes values only up to a set length: the list with the photo is too long, the one without fits.
  const short = new Storage();
  const page = opened(false, short);
  const older: SavedWhite = { kind: 'stored', name: 'Older', points: [[0.4, 0.7], [4.8, 0.1]], photo: jpegAddress(jpeg(1000, 400)), corners: [[10, 10], [990, 10], [990, 390], [10, 390]] };
  page.filaments.add(older);
  short.limit = JSON.stringify([older, bare(withPhoto('Filament 2026-12-06'))]).length + 10;
  const message = saveMeasured(page.filaments, withPhoto('Filament 2026-12-06'));
  assert.equal(message, 'Saved as "Filament 2026-12-06", and now in use, but without its photo, because this browser\'s storage is full. To keep the photo, delete profiles you no longer need, after saving their files, and calibrate again.');
  assert.deepEqual(page.filaments.whites.find('Filament 2026-12-06'), bare(withPhoto('Filament 2026-12-06')), 'kept without its photo');
  assert.equal(page.filaments.used, 'Filament 2026-12-06');
  assert.deepEqual(JSON.parse(short.items.get(PROFILES_KEY)!).map((p: SavedWhite) => [p.name, p.photo]), [['Older', older.photo], ['Filament 2026-12-06', undefined]], 'the photo kept before stays');
  assert.ok(page.filaments.whites.kept);
  assert.equal(cardOf(page.section, 'Filament 2026-12-06').facts, 'Measured December 6, 2026. Light ratio 3.0 to 1.');
  // A storage that takes no list at all: SF-22, and the page keeps the photo while it is open.
  const blocked = new Storage();
  const shut = opened(false, blocked);
  blocked.full = true;
  assert.equal(saveMeasured(shut.filaments, withPhoto('A')), '"A" is now in use, but this browser is not keeping it, because its storage is blocked or full. Save its file under Saved filament profiles before this page closes.');
  assert.equal(shut.filaments.whites.find('A')?.photo, PHOTO);
  // A profile saved without a photo, as from a browser that cannot write a JPEG: SF-32's words.
  assert.equal(saveMeasured(opened().filaments, bare(withPhoto('B'))), 'Saved as "B", and now in use. Find it under Saved filament profiles.');
  assert.equal(calibrationSaid('white', 'C', true), 'Saved as "C", and now in use. Find it under Saved filament profiles.');
});

test('LB-52: the job, and so the exports and the project file, take a saved profile without its photo; lists from before open as they are', () => {
  const { filaments } = opened();
  filaments.use(filaments.add(withPhoto('A')));
  assert.deepEqual(filaments.white(), { kind: 'stored', name: 'A', points: POINTS, measured: '2026-12-06' });
  assert.ok(!JSON.stringify(filaments.white()).includes('photo'));
  const store = new Storage();
  store.items.set(PROFILES_KEY, JSON.stringify([{ kind: 'stored', name: 'Before', points: POINTS }, { name: 'Odd photo', points: POINTS, photo: 'data:image/png;base64,AAAA', corners: CORNERS }]));
  const page = new SavedFilaments(store);
  assert.deepEqual(page.whites.profiles, [{ kind: 'stored', name: 'Before', points: POINTS }, { kind: 'stored', name: 'Odd photo', points: POINTS }]);
});

// ---- LC-07: LB-31.

/**
 * Three entries whose names differ only in the case of their letters and in the characters between them, so that
 * their order by name, ignoring case, is neither their order by id, which the folder lists them in, nor by code unit.
 */
const ENTRY_PARTS = [['Acme-B', 'PLA', 'White', 'Bambu X1C', '200', '0.4'], ['acme Z', 'PLA', 'White', 'Bambu X1C', '200', '0.4'], ['ACME A', 'PLA', 'White', 'Bambu X1C', '200', '0.4']];
const ENTRY_NAMES = ENTRY_PARTS.map((p) => p.join(' '));
function entryFile(name: string): string {
  const id = site.libraryId(name);
  const [manufacturer, materialType, materialName, printer, temperature, nozzle] = ENTRY_PARTS[ENTRY_NAMES.indexOf(name)];
  return profileFileText(
    { kind: 'stored', name, measured: '2026-12-06', points: POINTS },
    { photo: `${id}.jpg`, corners: CORNERS, library: { manufacturer, materialType, materialName, printer, temperatureC: Number(temperature), nozzleMm: Number(nozzle), license: 'CC0-1.0', added: '2026-12-20' } },
  );
}

test('LC-07: library/index.json from three entries, ordered by name ignoring case first, written as JSON.stringify writes it; the same twice; each photo beside it', async () => {
  assert.equal(site.libraryId(LEAD_NAME), 'sunlu-pla-meta-white-bambu-x1c-202-0-4');
  assert.equal(site.libraryId('--Ünï PLA+  (x) 1.75--'), 'n-pla-x-1-75');
  const folder = `${OUT}/folder`;
  await rm(folder, { force: true, recursive: true });
  await mkdir(folder, { recursive: true });
  try {
    const ids = ENTRY_NAMES.map((n) => site.libraryId(n));
    assert.deepEqual(ids, ['acme-b-pla-white-bambu-x1c-200-0-4', 'acme-z-pla-white-bambu-x1c-200-0-4', 'acme-a-pla-white-bambu-x1c-200-0-4']);
    for (const [k, name] of ENTRY_NAMES.entries()) {
      await writeFile(`${folder}/${ids[k]}.json`, entryFile(name));
      await writeFile(`${folder}/${ids[k]}.jpg`, jpeg(1200, 470 + k));
    }
    await writeFile(`${folder}/README.md`, '# library/\n');
    const files = site.libraryFiles(folder);
    assert.deepEqual([...files.keys()].sort(), ['library/index.json', ...ids.map((id) => `library/${id}.jpg`)].sort(), 'the read-me stays out of the site');
    const order = ['ACME A PLA White Bambu X1C 200 0.4', 'acme Z PLA White Bambu X1C 200 0.4', 'Acme-B PLA White Bambu X1C 200 0.4'];
    const expected = { lithophunLibrary: 1, entries: order.map((name) => JSON.parse(entryFile(name))) };
    assert.equal(new TextDecoder().decode(files.get('library/index.json')), `${JSON.stringify(expected, null, 2)}\n`);
    for (const [k, id] of ids.entries()) assert.deepEqual(new Uint8Array(files.get(`library/${id}.jpg`)!), jpeg(1200, 470 + k));
    const again = site.libraryFiles(folder);
    assert.deepEqual([...again].map(([n, b]) => [n, b64(b)]), [...files].map(([n, b]) => [n, b64(b)]), 'the same files twice');
    // The page reads the entries in that order.
    const entries = libraryEntries(JSON.parse(new TextDecoder().decode(files.get('library/index.json'))));
    assert.deepEqual(entries.map((e) => e.profile.name), order);
    assert.deepEqual(entries[0].library, { manufacturer: 'ACME A', materialType: 'PLA', materialName: 'White', printer: 'Bambu X1C', temperatureC: 200, nozzleMm: 0.4, license: 'CC0-1.0', added: '2026-12-20' });
    // What stops the build: a file that is not an entry or its photo, an entry without its photo, or not under its own id.
    for (const [file, content, reason] of [
      ['notes.txt', 'mine', /library\/notes\.txt is not an entry's file/],
      ['acme-q.jpg', 'x', /library\/acme-q\.jpg is the photo of no entry/],
      ['acme-q.json', entryFile(ENTRY_NAMES[0]), /library\/acme-q\.json is named "Acme-B PLA White Bambu X1C 200 0\.4", whose id is not acme-q/],
    ] as const) {
      await writeFile(`${folder}/${file}`, content);
      assert.throws(() => site.libraryFiles(folder), reason);
      await rm(`${folder}/${file}`, { force: true });
    }
    await rm(`${folder}/${ids[1]}.jpg`, { force: true });
    assert.throws(() => site.libraryFiles(folder), /has no photo: there is no library\/acme-z-pla-white-bambu-x1c-200-0-4\.jpg/);
    // A library/ that is not there holds no entry.
    assert.equal(new TextDecoder().decode(site.libraryFiles(`${folder}/none`).get('library/index.json')), '{\n  "lithophunLibrary": 1,\n  "entries": []\n}\n');
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  // By name, ignoring case first, then as written: two names alike but for case keep one order on every computer.
  assert.deepEqual(['b', 'B', 'a', 'A b', 'a b', 'A'].sort(site.byName), ['A', 'a', 'A b', 'a b', 'B', 'b']);
  // The page leaves out an entry it cannot use, and refuses what is not the index.
  const good = JSON.parse(entryFile(ENTRY_NAMES[0]));
  const index = { lithophunLibrary: 1, entries: [good, { ...good, photo: '../elsewhere.jpg' }, { ...good, photo: 'https://example.com/a.jpg' }, { ...good, points: [[0.4, 0.5], [0.8, 0.6]] }, { ...good, corners: CORNERS.slice(1) }, 7] };
  assert.deepEqual(libraryEntries(index).map((e) => e.profile.name), [ENTRY_NAMES[0]]);
  for (const notIndex of [null, [], { entries: [] }, { lithophunLibrary: 2, entries: [] }]) assert.throws(() => libraryEntries(notIndex), isRefusal('LB-31', /not the library's index/));
});

// ---- LB-30 to LB-35 and LC-09: the library's group and cards.

const LIBRARY_TEXT = 'Profiles that people measured and sent in, each checked by hand before it was added. Use one to save a copy in this browser and use it.';

function leadEntry(): LibraryEntry {
  return {
    profile: { kind: 'stored', name: LEAD_NAME, measured: '2026-12-06', points: POINTS },
    photo: 'sunlu-pla-meta-white-bambu-x1c-202-0-4.jpg',
    corners: CORNERS,
    library: { manufacturer: 'Sunlu', materialType: 'PLA', materialName: 'Meta White', printer: 'Bambu X1C', temperatureC: 202, nozzleMm: 0.4, license: 'CC0-1.0', added: '2026-12-20' },
  };
}

test('LC-09: the facts of a library entry measured on 2026-12-06 from LB-24\'s example, and of a saved profile with its photo, word for word', () => {
  assert.equal(libraryFacts(leadEntry(), 0.8, 3), 'Sunlu PLA, Meta White. Printer Bambu X1C, 202 °C, 0.4 mm nozzle. Measured December 6, 2026. Light ratio 3.0 to 1.');
  const { profile: _p, ...rest } = leadEntry();
  assert.equal(libraryFacts({ ...rest, profile: { kind: 'stored', name: 'x', points: POINTS } }, 0.8, 3), 'Sunlu PLA, Meta White. Printer Bambu X1C, 202 °C, 0.4 mm nozzle. Light ratio 3.0 to 1.');
  const { filaments, section } = opened();
  filaments.add(withPhoto('PLA Meta white'));
  assert.equal(cardOf(section, 'PLA Meta white').facts, 'Measured December 6, 2026. Light ratio 3.0 to 1. Photo kept.');
  section.loaded([leadEntry()]);
  assert.equal(section.view('0.8', '3').groups.at(-1)!.cards[0].facts, 'Sunlu PLA, Meta White. Printer Bambu X1C, 202 °C, 0.4 mm nozzle. Measured December 6, 2026. Light ratio 3.0 to 1.');
});

test('LB-30 to LB-35: the library\'s group as it loads, fails, is empty and has entries; its cards\' buttons; Use saves a copy once and reads In use; Show photo and Hide photo; Save file', () => {
  const { filaments, section } = opened();
  const group = () => section.view('0.8', '3').groups.at(-1)!;
  assert.deepEqual([group().id, group().title, group().text], ['library', 'Lithophun library', `${LIBRARY_TEXT} Loading the library…`]);
  section.failed();
  assert.equal(group().text, `${LIBRARY_TEXT} The library could not be loaded. Close this section and open it again to try once more.`);
  section.loaded([]);
  assert.equal(group().text, `${LIBRARY_TEXT} Nothing here yet. Calibrate a filament, then send it with Submit to library.`);
  const other: LibraryEntry = { ...leadEntry(), profile: { kind: 'stored', name: 'Other PLA White Printer 200 0.4', points: [[0.4, 0.7], [4.8, 0.1]] }, photo: 'other-pla-white-printer-200-0-4.jpg' };
  section.loaded([leadEntry(), other]);
  assert.equal(group().text, LIBRARY_TEXT);
  // A saved copy may have an entry's name: the library's own card is the one in its group.
  const libraryCard = (name: string) => group().cards.find((c) => c.name === name)!;
  const buttons = (name: string) => libraryCard(name).buttons.map((b) => [b.text, b.name, ...(b.pressed === undefined ? [] : [b.pressed])]);
  assert.deepEqual(buttons(LEAD_NAME), [['Use', `Use ${LEAD_NAME}`, false], ['Show photo', `Show photo ${LEAD_NAME}`], ['Save file', `Save file ${LEAD_NAME}`]]);
  // LB-33: Use saves a copy, with the entry's name, date and points and no photo, and uses it.
  section.useEntry(LEAD_NAME, false);
  assert.deepEqual(section.said, [{ text: `"${LEAD_NAME}" is now in use, and saved in this browser.`, bad: false }]);
  assert.deepEqual(filaments.whites.profiles, [{ kind: 'stored', name: LEAD_NAME, points: POINTS, measured: '2026-12-06' }]);
  assert.deepEqual([filaments.used, buttons(LEAD_NAME)[0], libraryCard(LEAD_NAME).kind], [LEAD_NAME, ['In use', `In use ${LEAD_NAME}`, true], 'library']);
  section.say('earlier');
  section.useEntry(LEAD_NAME, false);
  assert.deepEqual([section.said, filaments.whites.profiles.length], [[{ text: 'earlier', bad: false }], 1], 'pressed again, nothing changes');
  // The generic white, then Use again: the copy saved before is used, and not saved again; with the Linear curve's note.
  section.use(null, false);
  section.useEntry(LEAD_NAME, true);
  assert.equal(said(section), `"${LEAD_NAME}" is now in use. The tone curve is Linear, so this changes only the lit preview.`);
  assert.equal(filaments.whites.profiles.length, 1);
  // Its points under another name: that profile is used. Another profile with its name: the copy's name is numbered.
  filaments.rename('white', LEAD_NAME, 'My Sunlu');
  filaments.add({ kind: 'stored', name: other.profile.name, points: [[0.4, 0.6], [4.8, 0.2]] });
  section.use(null, false);
  section.useEntry(LEAD_NAME, false);
  assert.equal(said(section), '"My Sunlu" is now in use.');
  section.useEntry(other.profile.name, false);
  assert.equal(said(section), `"${other.profile.name} (2)" is now in use, and saved in this browser.`);
  assert.deepEqual(buttons(LEAD_NAME)[0], ['Use', `Use ${LEAD_NAME}`, false]);
  // LB-34: Show photo, while it loads, once shown or not loaded, and Hide photo.
  assert.equal(libraryCard(LEAD_NAME).photo, undefined);
  section.showPhoto(LEAD_NAME, 'loading');
  assert.deepEqual([libraryCard(LEAD_NAME).photo, buttons(LEAD_NAME)[1]], ['loading', ['Hide photo', `Hide photo ${LEAD_NAME}`]]);
  section.showPhoto(LEAD_NAME, 'failed');
  assert.equal(libraryCard(LEAD_NAME).photo, 'failed');
  section.showPhoto(LEAD_NAME, null);
  assert.deepEqual([libraryCard(LEAD_NAME).photo, buttons(LEAD_NAME)[1]], [undefined, ['Show photo', `Show photo ${LEAD_NAME}`]]);
  assert.deepEqual([PHOTO_LOADING, PHOTO_FAILED], ['Loading the photo…', 'The photo could not be loaded.']);
  assert.equal(photoAlternative(LEAD_NAME), 'Calibration photo of Sunlu PLA Meta White Bambu X1C 202 0.4, with the strip outlined in yellow.');
  // LB-35: Save file writes the entry as a submission file has it, with its photo, under the name SF-12 gives.
  assert.deepEqual(section.entryFile(LEAD_NAME, PHOTO_BYTES), { name: 'Sunlu_PLA_Meta_White_Bambu_X1C_202_0_4.json', text: LEAD_TEXT });
  assert.equal(entryFileText(leadEntry(), PHOTO_BYTES), LEAD_TEXT);
});

// ---- LC-10: the page's markup and scripts, on both sites.

const NOTE = [
  'Sending a profile to the library',
  'The Lithophun library, at the end of this section, offers everyone the profiles that people measured and sent in. Every profile sent in must:',
  'be named [Manufacturer] [Material type] [Material name] [Printer used] [Temperature used, °C] [Nozzle size, mm], for example "Sunlu PLA Meta White Bambu X1C 202 0.4";',
  'include the photo of the calibration strip it was measured from.',
];
/** LB-01: the note's last paragraph on both sites, and in the source release (LB-69). */
const NOTE_END = {
  sites: 'Submit to library, on the card of a profile you saved, builds the name from its six parts and sends the profile with its photo to the library. It asks for no address or name. If the profile has no photo yet, Submit to library first asks for that photo and checks it against the profile. Each profile is checked by hand before it is added.',
  release: 'Submit to library, on the card of a profile you saved, builds the name from its six parts and puts the photo in the file you send. If the profile has no photo yet, Submit to library first asks for that photo and checks it against the profile. Each profile is checked by hand before it is added.',
};

/** Refusals as readStrip gives them, for LB-29 (d)'s texts. */
const FC38C = 'FC-38: step 7 is not darker than step 6 (T 0.1234 against 0.1200). Check the corners and stray light.';
const FC35 = "FC-35: step 1's measuring box holds 40 pixels, under 50: it falls outside the photo, or the camera was too far away";

test('LC-10, LB-01, LB-02, LB-17, LB-69: the note at the top of the section\'s scrolling part, before the introduction, word for word on both sites and in the source release; the content security policy as it was', () => {
  // The page as this build makes it: with the server part where LIBRARY_SERVER gives an address, as on both sites.
  const built = site.pageText('.', 'index.html');
  assert.ok(built.includes(`<p>${LIBRARY_SERVER === null ? NOTE_END.release : NOTE_END.sites}</p>`));
  assert.equal(site.libraryServer('.'), LIBRARY_SERVER);
  for (const [heldBack, server] of [[true, true], [false, true], [true, false]]) {
    const page = site.pageText('.', 'index.html', heldBack, server);
    const body = page.slice(page.indexOf('<div id="saved-body">'), page.indexOf('<!-- TB-12'));
    const note = body.slice(body.indexOf('<section id="library-note"'), body.indexOf('</section>') + '</section>'.length);
    assert.ok(note.length > 0 && body.indexOf('<section id="library-note"') < body.indexOf('<p id="saved-intro">'), 'before the introduction');
    assert.ok(body.indexOf('<section id="library-note"') - body.indexOf('<div class="cards">') < 200, 'at the start of the scrolling part');
    const texts = [...note.matchAll(/<(h3|p|li)[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => m[2]);
    assert.deepEqual(texts, [...NOTE, server ? NOTE_END.sites : NOTE_END.release], `${heldBack ? 'the public site' : 'staging'}${server ? '' : ', the source release'}`);
    assert.equal(
      site.pagePolicy(page),
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'",
    );
  }
  // RC-01, WR-78: no rule ID in the note or in anything the section says or shows of the library.
  for (const text of [...NOTE, NOTE_END.sites, NOTE_END.release]) assert.ok(!RULE_ID.test(text), text);
});

test('LC-10, RC-01: no text of the form, of its messages, of the library or of the calibration\'s new words names a rule; LB-02: the same on both sites, and in the source release but for the form\'s first button and what follows it', () => {
  for (const [heldBack, server] of [[true, SERVER], [false, SERVER], [true, null]] as const) {
    const { filaments, section } = opened(heldBack, new Storage(), server);
    const texts: string[] = [];
    const look = () => {
      for (const g of section.view('0.8', '3').groups) {
        texts.push(g.title, g.text);
        for (const c of g.cards) texts.push(c.facts, ...c.buttons.flatMap((b) => [b.text, b.name]), ...(c.sent ? [c.sent.text] : []), ...(c.needs ?? []), ...(c.sending ? [SENDING] : []));
      }
      texts.push(...section.said.map((s) => s.text));
    };
    filaments.add(withPhoto('With photo'));
    filaments.add({ kind: 'stored', name: 'No photo', points: POINTS });
    look();
    section.submit('No photo');
    look();
    section.submit('With photo');
    look();
    for (const parts of [['', '', '', '', '', ''], ['a<', 'b', 'c', 'd', '200', '0.4'], ['a'.repeat(41), 'b', 'c', 'd', '200', '0.4'], ['a', 'b', 'c', 'd', '1', '0.4'], ['a', 'b', 'c', 'd', '200', '9'], LEAD]) {
      if (server) section.send(parts, false);
      else section.make(parts, false);
      look();
    }
    if (server) {
      // LB-64: each answer in turn: sent, sent already, and not taken.
      for (const result of ['sent', 'already', null] as const) {
        const started = section.send(LEAD, true);
        assert.ok('sending' in started);
        look();
        section.answered(started.sending, result);
        look();
        section.submit('With photo');
      }
    } else {
      section.make(LEAD, true);
      look();
    }
    section.loaded([leadEntry()]);
    section.useEntry(LEAD_NAME, true);
    section.showPhoto(LEAD_NAME, 'loading');
    look();
    section.loading();
    look();
    section.failed();
    look();
    texts.push(PHOTO_LOADING, PHOTO_FAILED, photoAlternative(LEAD_NAME), ...PART_LABELS);
    for (const photo of ['kept', 'dropped', undefined] as const) texts.push(calibrationSaid('white', 'A', true, photo));
    // LB-18, LB-21, LB-28, LB-29: the calibration's words while it adds a photo, and the messages.
    texts.push(
      addingLine('A'), addButtonText('A'), OWN_PROFILE, ...COMPARED_HEADS, goneText('A'), NO_JPEG, STORAGE_FULL, addedText('A'),
      inLibraryText('A', LEAD_NAME), inLibraryText(LEAD_NAME, LEAD_NAME), notUsed('b.jpg'), notUsedHere('b.jpg'),
      ...[{ why: 'steps', has: 12, keeps: 10 }, { why: 'steps', has: 12, keeps: 12 }, { why: 'refused', refusal: FC38C }, { why: 'refused', refusal: FC35 }, { why: 'differs', step: 5, difference: 0.034 }]
        .map((why) => unfitText('A', { fits: false, ...why } as Exclude<PhotoFit, { fits: true }>)),
    );
    for (const text of texts) assert.ok(!RULE_ID.test(text), text);
    assert.ok(texts.includes('Submit to library With photo') && texts.includes('Lithophun library'));
    assert.ok(texts.includes(server ? 'Send to the library With photo' : 'Make submission file With photo'));
    if (server) assert.ok(texts.includes(SENDING) && texts.includes(notTakenSaid(LEAD_NAME)) && texts.includes(libraryHasText(LEAD_NAME, true)));
    else assert.ok(!texts.some((t) => t.startsWith('Send to the library') || t === SENDING), 'the source release sends nothing');
  }
  // Refusals shown on the page lose their rule's ID.
  const page = opened();
  page.section.load([{ name: 'a.json', bytes: new TextEncoder().encode(JSON.stringify({ lithophunProfile: 1, name: 'A', points: POINTS, photo: 'x' })) } as ChosenFile]);
  assert.equal(said(page.section), 'a.json was not added. The photo of profile A is not a JPEG.');
});

// ---- LC-19: a photo for a profile that has none (LB-18, LB-21, LB-28, LB-29).

test('LC-19: LB-29\'s check, before the JPEG step, on FA-04\'s photo and its corners against the profile read from them: it passes as it is and with the corners moved 1 pixel; T_5 made 3% higher fails with (e), naming step 5; the last two points left out and every thickness 0.1 mm larger fail with (c)\'s two texts', () => {
  const view = VIEWS[0];
  const image = render(FA04, view);
  const read = stripPhoto(image);
  const clicks = cornersOf(FA04, view);
  const points = readStrip(read, clicks).points!;
  assert.equal(points.length, 12);
  /** What Add the photo does with the photo and these corners: the copy, made as LB-10 and LB-11 say, read again against these points. */
  const check = (corners: Pt[], against: [number, number][]): PhotoFit => {
    const reading = readStrip(read, corners);
    const copy = photoCopy(image, read, reading.corners);
    return photoFit(stripPhoto(copy.image), copy.corners, against);
  };
  const unfit = (fit: PhotoFit): Exclude<PhotoFit, { fits: true }> => {
    if (fit.fits) assert.fail('the photo fits');
    return fit;
  };
  assert.deepEqual(check(clicks, points), { fits: true });
  for (let k = 0; k < 4; k++) {
    for (const [du, dv] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const moved = clicks.map(([u, v], j): Pt => (j === k ? [u + du, v + dv] : [u, v]));
      assert.deepEqual(check(moved, points), { fits: true }, `corner ${k} moved by (${du}, ${dv})`);
    }
  }
  for (const [du, dv] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
    const moved = clicks.map(([u, v], k): Pt => (k % 2 === 0 ? [u + du, v + dv] : [u - dv, v + du]));
    assert.deepEqual(check(moved, points), { fits: true }, `each corner moved 1 pixel, (${du}, ${dv}) and turned`);
  }
  // (e): the step with the largest difference, and the difference as the table writes it.
  const fifth = unfit(check(clicks, points.map(([t, T], k): [number, number] => [t, k === 4 ? Number((T * 1.03).toFixed(6)) : T])));
  assert.ok(fifth.why === 'differs' && fifth.step === 5, JSON.stringify(fifth));
  const by = differenceText(fifth.why === 'differs' ? fifth.difference : NaN);
  assert.match(by, /^−(2\.[5-9]|3\.[0-3])%$/);
  assert.equal(unfitText('Filament 2026-12-06', fifth), `At step 5, this reading differs from "Filament 2026-12-06" by ${by}, and the library allows 2%. Drag the corners onto the strip's outer corners, or choose the photo that "Filament 2026-12-06" was measured from.`);
  // (c): steps that are not at the thicknesses of the profile's points.
  const fewer = unfit(check(clicks, points.slice(0, 10)));
  assert.deepEqual(fewer, { fits: false, why: 'steps', has: 10, keeps: 12 });
  assert.equal(unfitText('A', fewer), '"A" has 10 steps, and this reading keeps 12. Check the corners, or choose the photo that "A" was measured from.');
  const thicker = unfit(check(clicks, points.map(([t, T]): [number, number] => [Number((t + 0.1).toFixed(6)), T])));
  assert.deepEqual(thicker, { fits: false, why: 'steps', has: 12, keeps: 12 });
  assert.equal(unfitText('A', thicker), '"A" was not measured with this strip, so this photo cannot be added to it.');
  // (d): a refusal under FC-38 (b) to (d), or one that leaves nothing to compare, as the page shows it.
  assert.equal(
    unfitText('A', { fits: false, why: 'refused', refusal: FC38C }),
    'Read again from the copy that the library keeps, the strip is refused: Step 7 is not darker than step 6 (T 0.1234 against 0.1200). Check the corners and stray light. Move a corner slightly, then try again.',
  );
  assert.equal(
    unfitText('A', { fits: false, why: 'refused', refusal: FC35 }),
    "Read again from the copy that the library keeps, the strip is refused: Step 1's measuring box holds 40 pixels, under 50: it falls outside the photo, or the camera was too far away. Move a corner slightly, then try again.",
  );
  // FC-38 (a), the screen clipped, is left out as LB-12 and LB-41 (e) leave it out; FC-35 fails as (d).
  const clipped = { ...read, peak: new Uint8Array(read.peak.length).fill(255) };
  assert.deepEqual(readStrip(clipped, clicks).cases, ['a']);
  assert.deepEqual(photoFit(clipped, clicks, points), { fits: true });
  const nowhere = unfit(photoFit(read, [[0, 0], [1, 0], [1, 1], [0, 1]], points));
  assert.equal(nowhere.why, 'refused');
});

test('LC-19, LB-18: Load profile file with a photo: one white profile file without its photo opens the calibration adding the photo, and is in use; a photo alone, two photos, two profile files, or a refused file: no photo used; a profile that has its photo: the photo not used; each message word for word', () => {
  const file = (name: string, text: string): ChosenFile => ({ name, bytes: new TextEncoder().encode(text) });
  const a = file('a.json', profileFileText({ kind: 'stored', name: 'A', points: POINTS }));
  const d = file('d.json', profileFileText({ kind: 'stored', name: 'D', points: POINTS.map(([t, T]): [number, number] => [t, Number((0.9 * T).toFixed(6))]) }));
  const p = file('p.json', profileFileText(bare(withPhoto('P')), { photo: PHOTO, corners: CORNERS }));
  const pBare = file('p.json', profileFileText(bare(withPhoto('P'))));
  const refused = file('bad.json', JSON.stringify({ lithophunProfile: 1, name: 'Bad', points: [[0.4, 0.5], [0.8, 0.6]] }));
  const b: ChosenFile = { name: 'b.jpg', bytes: PHOTO_BYTES };
  const c: ChosenFile = { name: 'c.png', bytes: png(800, 600) };
  const NOT_USED = 'A photo can be loaded only together with the one profile file it belongs to.';
  const load = (files: ChosenFile[], before: SavedWhite[] = []) => {
    const { filaments, section } = opened();
    for (const profile of before) filaments.add(profile);
    const adding = section.load(files);
    return { adding, said: section.said, used: filaments.used, photo: filaments.whites.find('P')?.photo };
  };
  // Only this choice opens the calibration: one white profile file whose profile then has no photo, with one photo.
  assert.deepEqual(load([a, b]), { adding: { photo: 1, name: 'A' }, said: [{ text: 'Added "A" from a.json. It is now in use.', bad: false }], used: 'A', photo: undefined });
  assert.deepEqual(load([c, a]).adding, { photo: 0, name: 'A' });
  assert.deepEqual(load([pBare, b], [bare(withPhoto('P'))]), { adding: { photo: 1, name: 'P' }, said: [{ text: '"P" was already saved. It is now in use.', bad: false }], used: 'P', photo: undefined });
  // A photo alone, two photos with one profile file, two profile files with one photo.
  assert.deepEqual(load([b]), { adding: null, said: [{ text: `Not used: b.jpg. ${NOT_USED}`, bad: true }], used: null, photo: undefined });
  assert.deepEqual(load([a, b, c]), {
    adding: null,
    said: [{ text: 'Added "A" from a.json. It is now in use.', bad: false }, { text: `Not used: b.jpg and c.png. ${NOT_USED}`, bad: true }],
    used: 'A',
    photo: undefined,
  });
  assert.deepEqual(load([a, d, b]), { adding: null, said: [{ text: 'Added "A" and "D".', bad: false }, { text: `Not used: b.jpg. ${NOT_USED}`, bad: true }], used: null, photo: undefined });
  // With a refused profile file: its reason as a sentence, then the photo's.
  const withRefused = load([refused, b]);
  assert.deepEqual([withRefused.adding, withRefused.said.length, withRefused.said[1]], [null, 2, { text: `Not used: b.jpg. ${NOT_USED}`, bad: true }]);
  assert.ok(withRefused.said[0].bad && /^bad\.json was not added\. .*\.$/.test(withRefused.said[0].text), withRefused.said[0].text);
  // A profile that has its photo: from the file, kept already, or taken from the file (LB-16).
  assert.deepEqual(load([p, b]), { adding: null, said: [{ text: 'Added "P" from p.json. It is now in use. It has its photo already, so b.jpg was not used.', bad: false }], used: 'P', photo: PHOTO });
  assert.deepEqual(load([pBare, b], [withPhoto('P')]).said, [{ text: '"P" was already saved. It is now in use. It has its photo already, so b.jpg was not used.', bad: false }]);
  assert.deepEqual(load([p, b], [bare(withPhoto('P'))]).said, [{ text: '"P" was already saved, and now has its photo. It is now in use. It has its photo already, so b.jpg was not used.', bad: false }]);
  // Without a photo, Load profile file is as before.
  assert.deepEqual(load([a]).said, [{ text: 'Added "A" from a.json. It is now in use.', bad: false }]);
  assert.ok(isPhoto(PHOTO_BYTES) && isPhoto(png(1, 1)) && !isPhoto(new TextEncoder().encode('{"lithophunProfile": 1}')) && !isPhoto(Uint8Array.of(0xff, 0xd8)));
});

test('LB-21, LC-22: Submit to library on the copy that Use on a library card saved says that the library has it, under the entry\'s name, and the card does not change; while the library loads, LB-21\'s text shows', () => {
  const { filaments, section } = opened();
  section.loaded([leadEntry()]);
  section.useEntry(LEAD_NAME, false);
  const white = () => section.view('0.8', '3').groups[0].cards;
  assert.equal(section.submit(LEAD_NAME), 'library');
  assert.deepEqual(section.said, [{ text: '"Sunlu PLA Meta White Bambu X1C 202 0.4" is in the Lithophun library already.', bad: true }]);
  assert.deepEqual(white().map((c) => [c.name, c.asks]), [[LEAD_NAME, null]], 'the card does not change');
  filaments.rename('white', LEAD_NAME, 'My Meta White');
  assert.equal(section.submit('My Meta White'), 'library');
  assert.deepEqual(section.said, [{ text: '"My Meta White" is in the Lithophun library already, as "Sunlu PLA Meta White Bambu X1C 202 0.4".', bad: true }]);
  section.loading();
  assert.equal(section.submit('My Meta White'), 'photo');
  assert.deepEqual(white().map((c) => c.asks), ['photo']);
});

test('LB-28 (2): the table\'s two more columns: the saved T as the T column writes it, the difference in per cent with its sign, a refusal\'s color over 2% either way, and "—" where there is nothing to show; the calibration\'s words while it adds a photo', () => {
  const points: [number, number][] = [[0.4, 0.8], [0.8, 0.5], [1.2, 0.3]];
  assert.deepEqual(comparedCells({ t: 0.4, T: 0.8104, kept: true }, points), { saved: '0.8000', difference: '+1.3%', bad: false });
  assert.deepEqual(comparedCells({ t: 0.8, T: 0.498, kept: true }, points), { saved: '0.5000', difference: '−0.4%', bad: false });
  assert.deepEqual(comparedCells({ t: 1.2, T: 0.3102, kept: true }, points), { saved: '0.3000', difference: '+3.4%', bad: true });
  assert.deepEqual(comparedCells({ t: 1.2, T: 0.2939, kept: true }, points), { saved: '0.3000', difference: '−2.0%', bad: true }, '−2.03%, more than 2%');
  assert.deepEqual(comparedCells({ t: 1.2, T: 0.29411, kept: true }, points), { saved: '0.3000', difference: '−2.0%', bad: false }, '−1.96%');
  assert.deepEqual(comparedCells({ t: 1.6, T: 0.2, kept: true }, points), { saved: '—', difference: '—', bad: false }, 'no point at its thickness');
  assert.deepEqual(comparedCells({ t: 1.2, T: 0.33, kept: false }, points), { saved: '0.3000', difference: '—', bad: false }, 'the step left out');
  assert.deepEqual([differenceText(-0.0004), differenceText(0.0004), differenceText(-0.034)], ['+0.0%', '+0.0%', '−3.4%']);
  assert.deepEqual([...COMPARED_HEADS], ['Saved, T', 'Difference']);
  assert.equal(addingLine('A'), 'Adding the photo to "A". Click the strip\'s four corners, as you did when you measured it. The photo is added if each step\'s T is within 2% of the value saved in "A".');
  assert.equal(addButtonText('A'), 'Add the photo to "A"');
  assert.equal(OWN_PROFILE, 'Or save this reading as a profile of its own:');
});

test('LB-29: the photo goes to the profile found by its name and points, or by its points once another tab renamed it, which keeps its name, date and points; (a) once deleted; (f) with a storage too full for it, and nothing changes; then the form, with its message', () => {
  const store = new Storage();
  const one = opened(false, store), two = opened(false, store);
  one.filaments.add({ kind: 'stored', name: 'Filament 2026-12-06', measured: '2026-12-06', points: POINTS });
  two.filaments.readAgain();
  const target = { name: 'Filament 2026-12-06', points: POINTS };
  const kept = { photo: PHOTO, corners: CORNERS };
  assert.equal(one.filaments.named(target), 'Filament 2026-12-06');
  two.filaments.rename('white', 'Filament 2026-12-06', 'Sunlu Meta White');
  assert.equal(one.filaments.named(target), 'Sunlu Meta White', 'found by its points');
  assert.deepEqual(one.filaments.addPhoto(target, kept), { name: 'Sunlu Meta White', added: true });
  assert.deepEqual(one.filaments.whites.find('Sunlu Meta White'), { kind: 'stored', name: 'Sunlu Meta White', measured: '2026-12-06', points: POINTS, photo: PHOTO, corners: CORNERS });
  two.filaments.readAgain();
  assert.equal(two.filaments.whites.find('Sunlu Meta White')?.photo, PHOTO, 'the list holds it');
  one.section.say('Earlier.');
  one.section.photoAdded('Sunlu Meta White');
  assert.deepEqual([cardOf(one.section, 'Sunlu Meta White').asks, one.section.said], ['submit', [{ text: '"Sunlu Meta White" now has its photo. Its values stay as they were.', bad: false }]]);
  assert.ok(cardOf(one.section, 'Sunlu Meta White').facts.endsWith('Photo kept.'));
  two.filaments.remove('white', 'Sunlu Meta White');
  assert.equal(one.filaments.named(target), null, '(a)');
  assert.deepEqual(one.filaments.addPhoto(target, kept), { name: null, added: false });
  assert.equal(goneText('A'), '"A" is no longer saved in this browser, so the photo was not added.');
  // (f): a storage that takes the list only without the photo, and one that takes nothing: the list stays as it was.
  const short = new Storage();
  const page = opened(false, short);
  page.filaments.add({ kind: 'stored', name: 'A', points: POINTS });
  const before = short.items.get(PROFILES_KEY);
  short.limit = before!.length + 10;
  assert.deepEqual(page.filaments.addPhoto({ name: 'A', points: POINTS }, kept), { name: 'A', added: false });
  assert.deepEqual([short.items.get(PROFILES_KEY), page.filaments.whites.find('A')?.photo, page.filaments.whites.kept], [before, undefined, true], 'nothing changes');
  short.full = true;
  assert.deepEqual(page.filaments.addPhoto({ name: 'A', points: POINTS }, kept), { name: 'A', added: false });
  assert.deepEqual([short.items.get(PROFILES_KEY), page.filaments.whites.find('A')?.photo], [before, undefined]);
  assert.equal(STORAGE_FULL, "The photo was not added, because this browser's storage is full. Delete profiles you no longer need, after saving their files, and try again.");
  assert.equal(NO_JPEG, 'This browser cannot make the copy of the photo that the library needs, so the photo was not added.');
  assert.equal(addedText('A'), '"A" now has its photo. Its values stay as they were.');
});
