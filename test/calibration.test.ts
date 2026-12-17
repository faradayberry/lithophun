// Tone settings and filament calibration:
// FA-01 to FA-11, with the page's browser-only parts (its fields, local
// storage and file pickers) run through the same core functions it calls.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { buildStrip, PHOTO_STEPS, STRIP_JOB, STRIP_NOTE, stepThickness } from '../src/strip.js';
import { coveredSide, flattenedTail, orderCorners, readStrip, stripPhoto, type Pt, type StripReading } from '../src/calibrate.js';
import { arrowKey, clampWhiteWindow, loadWhiteWindow, saveWhiteWindow } from '../src/white-window.js';
import {
  genericWhite,
  GENERIC_WHITE,
  lightRatio,
  lightRatioText,
  parseProfileFile,
  profileFileText,
  profileFrom,
  type ProfileSpec,
  type StoredProfileSpec,
} from '../src/profile.js';
import { addProfile, defaultProfileName, forgetToneValues, loadProfileInUse, loadProfiles, saveProfileInUse, saveProfiles, TONE_FIELD_DEFAULTS, uniqueName, type KeyValueStore } from '../src/tone-store.js';
import { dec, enc, toneMapper } from '../src/photo.js';
import { Refusal } from '../src/refusal.js';
import { buildCylinder, cylinderSamples, jobName } from '../src/cylinder.js';
import { buildNightlight } from '../src/nightlight.js';
import { buildDome } from '../src/dome.js';
import { validate, type Validation } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportMesh, type ExportFormat } from '../src/export.js';
import { MemorySink } from '../src/sink.js';
import { decodePng, type Rgba8 } from '../src/png.js';
import { PYTHON, SKIP_WITHOUT_PYTHON } from './python.js';
import type { Mesh } from '../src/mesh.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
const OUT = 'build/test-out/calibration';
const generic = genericWhite();
const isRefusal = (rule: string) => (error: unknown) => error instanceof Refusal && error.rule === rule;

// ---- A synthetic photo of the strip on a lit screen (FA-04), from a camera model of its own.

const W = 3000, H = 2000, CU = W / 2, CV = H / 2;
const DISTANCE = 400; // mm from the camera to the screen
const FOCAL = 13 * DISTANCE; // 13 pixels per mm at the centre

interface View {
  /** The strip's turn on the screen, in degrees. */
  turn: number;
  /** How far the camera is off square, in degrees, about an axis in the screen at `axis` degrees. */
  tilt: number;
  axis: number;
}

function trig(view: View) {
  const r = Math.PI / 180;
  return { ct: Math.cos(view.turn * r), st: Math.sin(view.turn * r), ca: Math.cos(view.tilt * r), sa: Math.sin(view.tilt * r), cp: Math.cos(view.axis * r), sp: Math.sin(view.axis * r) };
}

/** Strip (x, z) in mm to photo pixels: turned about the strip's centre, tilted, then seen in perspective. */
function project(view: View, x: number, z: number): Pt {
  const { ct, st, ca, sa, cp, sp } = trig(view);
  const xc = x - 60, zc = z - 12.5;
  const X = xc * ct - zc * st, Y = xc * st + zc * ct;
  const X1 = X * cp + Y * sp, Y1 = -X * sp + Y * cp;
  const Yt = Y1 * ca, Zt = Y1 * sa;
  const X2 = X1 * cp - Yt * sp, Y2 = X1 * sp + Yt * cp;
  const s = FOCAL / (DISTANCE + Zt);
  return [CU + s * X2, CV + s * Y2];
}

/** Photo pixels back to strip (x, z), the exact inverse of project(). */
function unproject(view: View, u: number, v: number): Pt {
  const { ct, st, ca, sa, cp, sp } = trig(view);
  const p = (u - CU) / FOCAL, q = (v - CV) / FOCAL;
  const p1 = p * cp + q * sp, q1 = -p * sp + q * cp;
  const Y1 = (q1 * DISTANCE) / (ca - q1 * sa);
  const X1 = p1 * (DISTANCE + Y1 * sa);
  const X = X1 * cp - Y1 * sp, Y = X1 * sp + Y1 * cp;
  return [X * ct + Y * st + 60, -X * st + Y * ct + 12.5];
}

/** The clear screen: luminance 0.8 at the centre, falling by 20% to the corners. */
const screen = (u: number, v: number) => 0.8 * (1 - (0.2 * ((u - CU) ** 2 + (v - CV) ** 2)) / (CU * CU + CV * CV));

interface Draw {
  /** Step n's transmittance; the generic profile's T(0.4 · n) by default. */
  stepT?: (n: number) => number;
  /** A last change to a pixel's luminance, given its strip position. */
  alter?: (x: number, z: number, y: number, light: number) => number;
  /** FA-15: the pixel's red value, 0 to 255, in place of the grey's; undefined keeps the grey. */
  red?: (x: number, z: number) => number | undefined;
}

function render(view: View, draw: Draw = {}): Rgba8 {
  const data = new Uint8Array(W * H * 4);
  const stepT = draw.stepT ?? ((n: number) => generic.T(stepThickness(n)));
  const foot = generic.T(8);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const u = i + 0.5, v = j + 0.5;
      const [x, z] = unproject(view, u, v);
      const light = screen(u, v);
      let y = light;
      if (x >= 0 && x <= 120 && z >= 0 && z <= 25) y = light * (z <= 5 ? foot : stepT(Math.min(12, Math.max(1, Math.ceil(x / 10)))));
      if (draw.alter) y = draw.alter(x, z, y, light);
      const q = Math.round(255 * enc(Math.min(1, Math.max(0, y))));
      const o = 4 * (j * W + i);
      data[o] = data[o + 1] = data[o + 2] = q;
      if (draw.red) data[o] = draw.red(x, z) ?? q;
      data[o + 3] = 255;
    }
  }
  return { width: W, height: H, data };
}

const cornersOf = (view: View): Pt[] => [project(view, 0, 0), project(view, 120, 0), project(view, 120, 25), project(view, 0, 25)];
const near = (a: Pt, b: Pt, d: number) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= d;

function assertFound(reading: StripReading, view: View, what: string): void {
  const truth = cornersOf(view);
  for (let k = 0; k < 4; k++) assert.ok(near(reading.corners[k], truth[k], 1e-6), `${what}: strip corner ${k} at ${reading.corners[k]}, not ${truth[k]}`);
}

const VIEWS: View[] = [0, 90, 180, 270].map((turn) => ({ turn: turn + 4, tilt: 10, axis: 30 }));

test('FA-04: the foot side and the thin end are found and every T_n is within 2% of the generic profile, turned four ways, corners in two orders', () => {
  for (const view of VIEWS) {
    const photo = stripPhoto(render(view));
    const c = cornersOf(view);
    for (const clicks of [c, [c[3], c[2], c[0], c[1]]]) {
      const reading = readStrip(photo, clicks);
      const what = `turn ${view.turn}°, clicks ${clicks.map((p) => p.map(Math.round).join(',')).join(' ')}`;
      assert.deepEqual(reading.refusals, [], what);
      assertFound(reading, view, what);
      for (const s of reading.steps) {
        const expected = generic.T(stepThickness(s.step));
        assert.ok(Math.abs(s.T / expected - 1) <= 0.02, `${what}: step ${s.step} T ${s.T.toFixed(5)}, generic ${expected.toFixed(5)}`);
      }
      assert.equal(reading.points?.length, 12);
      assert.equal(reading.boxes.length, 36, 'FC-37: all 36 boxes');
    }
  }
});

test('FA-05: 2% of one reference box at 255 is refused for clipping', () => {
  const view = VIEWS[0];
  let k = 0;
  const image = render(view, {
    alter: (x, z, y) => (x >= 42 && x <= 48 && z >= 28 && z <= 33 && k++ % 50 === 0 ? 1 : y), // box A of step 5
  });
  const reading = readStrip(stripPhoto(image), cornersOf(view));
  assert.ok(reading.refusals.some((r) => /^FC-38: the screen is clipped in the photo\..*a channel value of 255/.test(r)), reading.refusals.join('\n'));
  assert.equal(reading.points, null);
});

test('FA-15: the red channel of 30% of one reference box\'s pixels at 252 is accepted, warning that the screen is close to clipping; every T_n within 3%', () => {
  const view = VIEWS[0];
  let k = 0;
  const red = (x: number, z: number) => (x >= 42 && x <= 48 && z >= 28 && z <= 33 && k++ % 10 < 3 ? 252 : undefined); // box A of step 5
  const reading = readStrip(stripPhoto(render(view, { red })), cornersOf(view));
  assert.deepEqual(reading.refusals, []);
  const box = reading.boxes.find((b) => b.step === 5 && b.kind === 'A')!;
  assert.ok(Math.abs(box.nearClipped / box.pixels - 0.3) < 0.01 && box.clipped === 0, `${box.nearClipped} of ${box.pixels} pixels at 250 or more, ${box.clipped} at 255`);
  assert.ok(
    reading.warnings.some((w) => /^FC-38: the screen is close to clipping in the photo\. In 1 reference box, .*box A of step 5\), so the values may read slightly high\. The reading is still accepted\.$/.test(w)),
    reading.warnings.join('\n'),
  );
  for (const s of reading.steps) {
    const expected = generic.T(stepThickness(s.step));
    assert.ok(Math.abs(s.T / expected - 1) <= 0.03, `step ${s.step} T ${s.T.toFixed(5)}, generic ${expected.toFixed(5)}`);
  }
  assert.equal(reading.points?.length, 12);
});

test('FC-38 (a) as v1.2 has it: 2% of a reference box at 254 is no longer refused, only warned of; FA-04\'s own photo has no warning', () => {
  const view = VIEWS[0];
  let k = 0;
  const red = (x: number, z: number) => (x >= 42 && x <= 48 && z >= -8 && z <= -3 && k++ % 50 === 0 ? 254 : undefined); // box B of step 5
  const reading = readStrip(stripPhoto(render(view, { red })), cornersOf(view));
  assert.deepEqual(reading.refusals, []);
  assert.ok(reading.warnings.some((w) => /^FC-38: the screen is close to clipping in the photo\./.test(w)), reading.warnings.join('\n'));
  assert.deepEqual(readStrip(stripPhoto(render(view)), cornersOf(view)).warnings, []);
});

test('FA-06: step 7 drawn 5% brighter than step 6 is refused, naming step 7', () => {
  const view = VIEWS[1];
  const stepT = (n: number) => (n === 7 ? 1.05 * generic.T(stepThickness(6)) : generic.T(stepThickness(n)));
  const reading = readStrip(stripPhoto(render(view, { stepT })), cornersOf(view));
  assert.deepEqual(reading.refusals.length > 0, true);
  assert.ok(reading.refusals.every((r) => /step 7\b/.test(r)), reading.refusals.join('\n'));
  assert.ok(reading.refusals.some((r) => /^FC-38: step 7 is not darker than step 6/.test(r)), reading.refusals.join('\n'));
});

test('FA-07: step 4\'s reference box B at half the screen\'s luminance is refused, naming step 4', () => {
  const view = VIEWS[2];
  const alter = (x: number, z: number, y: number, light: number) => (x >= 32 && x <= 38 && z >= -8 && z <= -3 ? 0.5 * light : y);
  const reading = readStrip(stripPhoto(render(view, { alter })), cornersOf(view));
  assert.ok(reading.refusals.length > 0);
  assert.ok(reading.refusals.every((r) => /step 4\b/.test(r)), reading.refusals.join('\n'));
  assert.ok(reading.refusals.some((r) => /^FC-38: for step 4, reference boxes A and B differ/.test(r)), reading.refusals.join('\n'));
});

test('FA-12: with every reference box B at 5% of the screen\'s luminance, as a hand on the foot makes it, the reading is accepted on side A and says so', () => {
  const view = VIEWS[3];
  const alter = (x: number, z: number, y: number, light: number) => (z < 0 ? 0.05 * light : y); // the clear screen beyond the foot
  const reading = readStrip(stripPhoto(render(view, { alter })), cornersOf(view));
  assert.deepEqual(reading.refusals, []);
  assert.equal(reading.side, 'A');
  assert.ok(reading.warnings.some((w) => /^FC-39: the clear screen beyond the foot \(side B\) is covered/.test(w) && /uses side A/.test(w)), reading.warnings.join('\n'));
  for (const s of reading.steps) {
    const expected = generic.T(stepThickness(s.step));
    assert.equal(s.reference, s.yA, `step ${s.step}: R_n is side A's box alone (FC-36)`);
    assert.ok(Math.abs(s.T / expected - 1) <= 0.05, `step ${s.step} T ${s.T.toFixed(5)}, generic ${expected.toFixed(5)}`);
  }
  assert.equal(reading.points?.length, 12);
});

test('FA-13: steps 10 to 12 at step 9\'s value are left out, keeping steps 1 to 9; steps 5 to 12 at step 4\'s value are refused, naming step 5', () => {
  const T = (n: number) => generic.T(stepThickness(n));
  const steps = (from: number) => Array.from({ length: 12 }, (_, k) => (k + 1 >= from ? T(from - 1) : T(k + 1)));
  assert.deepEqual(flattenedTail(steps(10)), { kept: 9 });
  assert.deepEqual(flattenedTail(steps(5)), { fails: [5, 6, 7, 8, 9, 10, 11, 12] });
  // A tail that rises (glare) is left out too, but not one with a later step below the last kept step.
  assert.deepEqual(flattenedTail([...steps(13).slice(0, 10), T(10) * 1.1, T(10) * 1.2]), { kept: 10 });
  assert.deepEqual(flattenedTail([...steps(13).slice(0, 10), T(10) * 1.1, T(10) * 0.9]), { fails: [11] });
  // At least 6 steps must come before the tail: a rise at step 7 may start one, a rise at step 6 may not.
  assert.deepEqual(flattenedTail(steps(7)), { kept: 6 });
  assert.equal('fails' in flattenedTail(steps(6)), true);
  assert.deepEqual(flattenedTail(steps(13)), { kept: 12 });
});

test('FA-13 through a photo: a flattened tail drawn at step 9\'s value is accepted with a warning about glare, keeping at least steps 1 to 9; an early rise is refused', () => {
  // The 8-bit photo moves measured values by about 1%, so a step drawn equal to step 9 can come out just darker and be kept,
  // and an early tail drawn equal can start at step 7 instead of step 5. The exact values are FA-13's test above; through
  // the photo, the early tail is drawn 3% brighter than step 4, well clear of that noise.
  const view = VIEWS[0];
  const t9 = generic.T(stepThickness(9));
  const tail = readStrip(stripPhoto(render(view, { stepT: (n) => (n >= 10 ? t9 : generic.T(stepThickness(n))) })), cornersOf(view));
  assert.deepEqual(tail.refusals, []);
  const keptSteps = tail.steps.filter((s) => s.kept).length;
  assert.ok(keptSteps >= 9 && keptSteps < 12, `${keptSteps} steps kept`);
  assert.deepEqual(tail.steps.map((s) => s.kept), tail.steps.map((s) => s.step <= keptSteps));
  assert.equal(tail.points?.length, keptSteps);
  assert.ok(tail.warnings.some((w) => /^FC-38: steps 1[01] to 12 are left out/.test(w) && /glare/.test(w)), tail.warnings.join('\n'));
  const t4 = generic.T(stepThickness(4));
  const early = readStrip(stripPhoto(render(view, { stepT: (n) => (n >= 5 ? 1.03 * t4 : generic.T(stepThickness(n))) })), cornersOf(view));
  assert.equal(early.points, null);
  assert.match(early.refusals[0], /^FC-38: step 5 is not darker than step 4/);
});

test('FA-14, FC-21: the White window starts at 60% by 30% at 100%, follows the arrow keys within its limits, and reopens at the last values', () => {
  const kept = new Map<string, string>();
  const store: KeyValueStore = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
  assert.deepEqual(loadWhiteWindow(store), { width: 60, height: 30, brightness: 100 });
  let w = loadWhiteWindow(store);
  w = arrowKey(w, 'ArrowRight', false)!;
  w = arrowKey(w, 'ArrowUp', true)!;
  assert.deepEqual(w, { width: 61, height: 40, brightness: 100 });
  assert.equal(arrowKey(w, 'Enter', false), null);
  assert.deepEqual(clampWhiteWindow({ width: 300, height: 1, brightness: 20 }), { width: 100, height: 5, brightness: 50 });
  saveWhiteWindow(store, { ...w, brightness: 70 });
  assert.deepEqual(loadWhiteWindow(store), { width: 61, height: 40, brightness: 70 }); // reopened at the last values
  const blocked: KeyValueStore = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.deepEqual(loadWhiteWindow(blocked), { width: 60, height: 30, brightness: 100 });
  saveWhiteWindow(blocked, w);
});

test('FC-39: a side is covered only when its box is under half of the other side\'s at more than half of the steps', () => {
  const steps = (dark: number, side: 'A' | 'B') => Array.from({ length: 12 }, (_, k) => (k < dark ? (side === 'A' ? { yA: 0.3, yB: 0.8 } : { yA: 0.8, yB: 0.3 }) : { yA: 0.8, yB: 0.8 }));
  assert.equal(coveredSide(steps(7, 'B')), 'B');
  assert.equal(coveredSide(steps(6, 'B')), null); // half the steps is not more than half
  assert.equal(coveredSide(steps(12, 'A')), 'A');
  assert.equal(coveredSide([{ yA: 0.8, yB: 0.41 }, ...steps(11, 'B').slice(1)]), 'B');
  assert.equal(coveredSide(steps(0, 'A')), null);
});

test('FC-31, FC-35, FC-38: corners that are not a convex four-sided shape, boxes off the photo, and a dark thickest step', () => {
  assert.throws(() => orderCorners([[0, 0], [100, 0], [100, 30]]), isRefusal('FC-31'));
  const inside: Pt[] = [[0, 0], [100, 0], [50, 10], [0, 30]]; // (50, 10) lies inside the other three
  assert.throws(() => orderCorners(inside), isRefusal('FC-31'));
  assert.throws(() => orderCorners([[0, 0], [100, 0], [100, 0], [0, 30]]), isRefusal('FC-31'));
  // Corners clicked so near the photo's edge that the reference boxes on one side fall outside it.
  const view: View = { turn: 0, tilt: 0, axis: 0 };
  const photo = stripPhoto(render(view));
  const shifted = cornersOf(view).map(([u, v]) => [u, v + 800] as Pt);
  const off = readStrip(photo, shifted);
  assert.ok(off.refusals.some((r) => /^FC-35: step \d+'s reference box [AB] holds \d+ pixels, under 50/.test(r)), off.refusals.join('\n'));
  // T_12 under 0.01: a warning, and the reading is accepted.
  const dark = (n: number) => 0.9 * Math.exp(-(Math.log(0.9 / 0.008) / 4.8) * stepThickness(n));
  const reading = readStrip(stripPhoto(render(view, { stepT: dark })), cornersOf(view));
  assert.deepEqual(reading.refusals, []);
  assert.equal(reading.warnings.length, 1);
  assert.match(reading.warnings[0], /^FC-38: T for step 12 is 0\.00\d+, under 0\.01/);
  assert.equal(reading.points?.length, 12);
});

test('FC-30: a photo over 4,000 pixels is scaled down to 4,000, averaging in linear light', () => {
  const w = 8000, h = 6;
  const data = new Uint8Array(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    data.fill(p % 2 ? 255 : 0, 4 * p, 4 * p + 3); // black and white columns (w is even)
    data[4 * p + 3] = 255;
  }
  const photo = stripPhoto({ width: w, height: h, data });
  assert.equal(photo.width, 4000);
  assert.equal(photo.height, 3);
  assert.equal(photo.scale, 2);
  for (let p = 0; p < photo.y.length; p++) {
    assert.ok(Math.abs(photo.y[p] - 0.5) < 1e-6, `pixel ${p}: ${photo.y[p]}`); // black and white average to 0.5 in linear light, not to sRGB 128
    assert.equal(photo.peak[p], Math.round(255 * enc(0.5)));
  }
  const small = stripPhoto({ width: 2, height: 1, data: new Uint8Array([128, 128, 128, 255, 10, 250, 20, 255]) });
  assert.equal(small.scale, 1);
  assert.ok(Math.abs(small.y[0] - dec(128 / 255)) < 1e-6);
  assert.equal(small.peak[1], 250);
});

// ---- The strip (FA-03).

/** Where the line through (x, ·, z) parallel to y meets the mesh. */
function crossingsAlongY(mesh: Mesh, x: number, z: number): number[] {
  const p = mesh.positions, idx = mesh.indices;
  const ys: number[] = [];
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
    const ax = p[3 * a], az = p[3 * a + 2], bx = p[3 * b], bz = p[3 * b + 2], cx = p[3 * c], cz = p[3 * c + 2];
    const det = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(det) < 1e-12) continue; // the face lies along y
    const l1 = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / det;
    const l2 = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / det;
    if (l1 < 0 || l2 < 0 || l1 + l2 > 1) continue;
    ys.push(p[3 * a + 1] + l1 * (p[3 * b + 1] - p[3 * a + 1]) + l2 * (p[3 * c + 1] - p[3 * a + 1]));
  }
  // A line through an edge shared by two triangles of one face meets both: count it once.
  return ys.sort((m, n) => m - n).filter((y, k, all) => k === 0 || y - all[k - 1] > 1e-9);
}

function readback(file: string, ...args: string[]): Record<string, unknown> {
  const run = spawnSync(PYTHON ?? 'python', ['-I', 'tools/readback.py', file, ...args], { encoding: 'utf8' });
  assert.equal(run.error, undefined, `python did not start: ${run.error?.message}`);
  const lines = run.stdout.trim().split('\n');
  const result = JSON.parse(lines[lines.length - 1]) as Record<string, unknown>;
  assert.deepEqual(result.problems, [], `read-back problems: ${run.stdout}${run.stderr}`);
  return result;
}

test('FA-03: the strip is one closed solid that passes FC-13\'s checks, 120 × 8 × 25 mm, each step 0.4 · n mm thick', async () => {
  const mesh = buildStrip();
  const validation = validate(mesh, { selfIntersection: checkSelfIntersection });
  assert.ok(validation.pass, String(validation.failed));
  assert.equal(validation.checks.length, 5, 'M-40 and the first two checks of M-41; no thickness map');
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], mesh.positions[i + a]);
      hi[a] = Math.max(hi[a], mesh.positions[i + a]);
    }
  }
  assert.deepEqual(lo, [0, 0, 0]);
  assert.deepEqual(hi, [120, 8, 25]);
  for (let n = 1; n <= 12; n++) {
    const ys = crossingsAlongY(mesh, 10 * n - 5, 15);
    assert.equal(ys.length, 2, `step ${n}: ${ys}`);
    assert.ok(Math.abs(ys[0]) <= 1e-9 && Math.abs(ys[1] - ys[0] - 0.4 * n) <= 0.001, `step ${n}: from ${ys[0]} to ${ys[1]}`);
  }
  const foot = crossingsAlongY(mesh, 60, 2.5);
  assert.deepEqual(foot, [0, 8], 'the foot is 8 mm deep');
  assert.equal(STRIP_NOTE, 'Print it standing on its foot, at 100% infill, with the filament, layer height and line width used for lithophanes, and print one strip per filament.');
  assert.equal(PHOTO_STEPS.length, 5);
});

test('FA-03: one body in each of the strip\'s files, read back by the independent reader', { skip: SKIP_WITHOUT_PYTHON }, async () => {
  const mesh = buildStrip();
  const validation = validate(mesh, { selfIntersection: checkSelfIntersection });
  await mkdir(OUT, { recursive: true });
  for (const format of ['3mf', 'stl'] as ExportFormat[]) {
    const sink = new MemorySink();
    await exportMesh(mesh, validation, format, STRIP_JOB, async () => sink);
    const file = `${OUT}/strip.${format}`;
    await writeFile(file, sink.bytes());
    const result = readback(file, '--triangles', '152', '--volume', ...(format === '3mf' ? ['--bodies', '1'] : []));
    assert.ok(Math.abs(Number(result.volume) - 11040) < 0.01, `volume ${String(result.volume)}`);
  }
});

// ---- Profiles (FA-08 to FA-11) and the stored tone (FA-02).

/** The generic profile's values at the 12 step thicknesses, as a measured profile would hold them. */
const genericAtSteps = (digits?: number): StoredProfileSpec => ({
  kind: 'stored',
  name: 'Generic at the steps',
  points: Array.from({ length: 12 }, (_, k) => {
    const t = stepThickness(k + 1);
    const T = generic.T(t);
    return [t, digits === undefined ? T : Number(T.toFixed(digits))] as [number, number];
  }),
});

test('FA-08: the generic profile stored at the 12 step thicknesses gives the built-in profile\'s thickness within 0.001 mm', async () => {
  const p1 = decodePng(new Uint8Array(await readFile(P1)), inflateSync);
  for (const curve of ['transmission', 'perceptual'] as const) {
    for (const stored of [genericAtSteps(), genericAtSteps(6)]) {
      const base = { tMin: 0.8, tMax: 3.0, brightness: 0, contrast: 0, gamma: 1, polarity: 'positive' as const, curve };
      const a = toneMapper({ ...base, profile: generic });
      const b = toneMapper({ ...base, profile: profileFrom(stored) });
      for (let k = 0; k <= 10_000; k++) {
        const y = k / 10_000;
        if (Math.abs(a(y) - b(y)) > 0.001 + 1e-9) assert.fail(`${curve}, grey ramp at ${y}: ${a(y)} against ${b(y)}`);
      }
      const plain = cylinderSamples(p1, { ...base, profile: GENERIC_WHITE, fitter: false });
      const measured = cylinderSamples(p1, { ...base, profile: stored, fitter: false });
      let worst = 0;
      for (let k = 0; k < plain.thickness.length; k++) worst = Math.max(worst, Math.abs(plain.thickness[k] - measured.thickness[k]));
      assert.ok(worst <= 0.001 + 1e-9, `${curve} on P1: largest difference ${worst} mm`);
    }
  }
});

async function memoryExport(mesh: Mesh, job: string): Promise<Uint8Array[]> {
  const ok: Validation = { pass: true, checks: [], failed: null }; // the crossing check is covered elsewhere; here only the bytes matter
  const files: Uint8Array[] = [];
  for (const format of ['3mf', 'stl'] as ExportFormat[]) {
    const sink = new MemorySink();
    await exportMesh(mesh, ok, format, job, async () => sink);
    files.push(sink.bytes());
  }
  return files;
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, k) => v === b[k]);

test('FA-09: with the Linear curve, a stored profile leaves every exported byte as the generic profile does', async () => {
  const p1 = decodePng(new Uint8Array(await readFile(P1)), inflateSync);
  const stored = { ...genericAtSteps(6), name: 'Steep', points: [[0.4, 0.9], [4.8, 0.02]] as [number, number][] };
  const shapes: [string, (profile: ProfileSpec) => Promise<Mesh>][] = [
    ['cylinder', async (profile) => (await buildCylinder(p1, { diameter: 40, height: 30, fitter: false, profile })).mesh],
    ['nightlight', async (profile) => (await buildNightlight(p1, { profile })).mesh],
    ['dome', async (profile) => buildDome(p1, { sphereDiameter: 60, holderSize: 45, bulbDiameter: 30, pitch: 0.6, profile }).mesh],
  ];
  for (const [name, build] of shapes) {
    const a = await memoryExport(await build(GENERIC_WHITE), 'job');
    const b = await memoryExport(await build(stored), 'job');
    assert.ok(sameBytes(a[0], b[0]), `${name}: 3MF`);
    assert.ok(sameBytes(a[1], b[1]), `${name}: STL`);
  }
});

function runCli(args: string[]): { status: number | null; text: string } {
  const run = spawnSync('node', ['build/src/cli/lithophun.js', ...args], { encoding: 'utf8' });
  return { status: run.status, text: run.stdout + run.stderr };
}

test('FA-10: a profile file from a reading loads with the same points, in a fresh store and in the Node command', async () => {
  const view = VIEWS[3];
  const reading = readStrip(stripPhoto(render(view)), cornersOf(view));
  assert.ok(reading.points, reading.refusals.join('\n'));
  const today = new Date(2026, 11, 5);
  const profile: StoredProfileSpec = { kind: 'stored', name: defaultProfileName(today), measured: '2026-12-05', points: reading.points };
  assert.equal(profile.name, 'Filament 2026-12-05');
  const text = profileFileText(profile);
  assert.ok(text.startsWith('{\n  "lithophunProfile": 1,\n  "name": "Filament 2026-12-05",\n  "measured": "2026-12-05",\n  "points": [\n    [0.4, 0.'), text);
  for (const [t, T] of JSON.parse(text).points as [number, number][]) {
    assert.ok((String(t).split('.')[1]?.length ?? 0) <= 6, `t ${t} has more than 6 decimals`);
    assert.ok((String(T).split('.')[1]?.length ?? 0) <= 6, `T ${T} has more than 6 decimals`);
  }
  const loaded = parseProfileFile(text);
  assert.deepEqual(loaded, profile, 'the same points after loading');
  // A fresh browser profile: an empty store, the file loaded into it, then the page opened again.
  const store = new MemoryStore();
  saveProfiles(store, addProfile(loadProfiles(store), loaded).list);
  assert.deepEqual(loadProfiles(store), [profile]);
  // The Node command with the file gives the same thickness at every sample as the page: the same mesh, byte for byte.
  await mkdir(OUT, { recursive: true });
  const file = `${OUT}/fa10-profile.json`;
  await writeFile(file, text);
  const out = `${OUT}/fa10`;
  await rm(out, { force: true, recursive: true });
  const run = runCli(['cylinder', P1, '--no-fitter', '--diameter', '40', '--height', '30', '--curve', 'transmission', '--profile', file, '--out', out]);
  assert.equal(run.status, 0, run.text);
  assert.match(run.text, /^Tone: Transmission, positive, 0\.8 to 3 mm, brightness 0, contrast 0, gamma 1, profile Filament 2026-12-05$/m);
  const p1 = decodePng(new Uint8Array(await readFile(P1)), inflateSync);
  const page = await buildCylinder(p1, { diameter: 40, height: 30, fitter: false, curve: 'transmission', profile: loadProfiles(store)[0] });
  const [three, stl] = await memoryExport(page.mesh, jobName(P1, 'cylinder'));
  assert.ok(sameBytes(new Uint8Array(await readFile(`${out}/${jobName(P1, 'cylinder')}.3mf`)), three), '3MF');
  assert.ok(sameBytes(new Uint8Array(await readFile(`${out}/${jobName(P1, 'cylinder')}.stl`)), stl), 'STL');
});

test('FA-11: profile files with a rising T, with one point and with a negative t are each refused, giving the reason', async () => {
  const file = (points: unknown) => JSON.stringify({ lithophunProfile: 1, name: 'Bad', points });
  const cases: [string, string, RegExp][] = [
    [file([[0.4, 0.5], [0.8, 0.6]]), 'I-13', /must pass strictly less light through a thicker wall/],
    [file([[0.4, 0.5]]), 'I-15', /has 1 point; a profile needs at least two/],
    [file([[-0.4, 0.9], [0.4, 0.8]]), 'I-15', /outside t 0 to 20 mm/],
    ['{"name": "No marker", "points": [[0.4, 0.8], [0.8, 0.7]]}', 'FC-43', /not a Lithophun profile file/],
    [file([[0.8, 0.7], [0.4, 0.8]]), 'FC-43', /t does not rise/],
    ['not json', 'FC-43', /not JSON/],
  ];
  for (const [text, rule, reason] of cases) {
    assert.throws(() => parseProfileFile(text), (e: unknown) => isRefusal(rule)(e) && reason.test((e as Error).message), `${text} → ${rule}`);
  }
  // The Node command refuses the file before any work, and writes nothing.
  await mkdir(OUT, { recursive: true });
  const bad = `${OUT}/fa11-rising.json`;
  await writeFile(bad, cases[0][0]);
  const run = runCli(['nightlight', P1, '--profile', bad, '--out', `${OUT}/fa11`]);
  assert.equal(run.status, 1, run.text);
  // RC-05 (page text v1.0): the refusals without their rules' IDs.
  assert.match(run.text, /Refused\. Profile Bad must pass strictly less light/);
  assert.match(run.text, /No file was written/);
  const missing = runCli(['nightlight', P1, '--profile', `${OUT}/no-such-profile.json`, '--out', `${OUT}/fa11`]);
  assert.equal(missing.status, 1, missing.text);
  assert.match(missing.text, /Refused\. The profile file .*no-such-profile\.json could not be read/);
});

class MemoryStore implements KeyValueStore {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
}

test('FA-02, as TP-01 leaves it: after a reload the chosen profile comes back and the tone values are the defaults, and Reset tone gives the defaults and generic white', () => {
  const store = new MemoryStore();
  assert.equal(loadProfileInUse(store), null, 'a first visit uses the generic white');
  const mine: StoredProfileSpec = { kind: 'stored', name: 'Mine', measured: '2026-12-05', points: [[0.4, 0.8], [2.4, 0.4], [4.8, 0.15]] };
  saveProfiles(store, addProfile([], mine).list);
  // The tone values changed and Mine chosen: the page keeps the profile, and only that (TP-01).
  saveProfileInUse(store, 'Mine');
  assert.equal(store.getItem('lithophun.tone.v1'), '{"profile":"Mine"}');
  // The reload: the profile and the saved profiles are there; the tone values are the defaults.
  assert.equal(forgetToneValues(store), false, 'nothing to remove');
  assert.equal(loadProfileInUse(store), 'Mine');
  assert.deepEqual(loadProfiles(store), [mine]);
  // Reset tone.
  assert.deepEqual(TONE_FIELD_DEFAULTS, { tMin: '0.8', tMax: '3', brightness: '0', contrast: '0', gamma: '1', polarity: 'positive', curve: 'linear', profile: null });
  saveProfileInUse(store, TONE_FIELD_DEFAULTS.profile);
  assert.equal(loadProfileInUse(store), null);
  assert.deepEqual(loadProfiles(store), [mine], 'Reset tone keeps the saved profiles');
  // Storage that fails or holds nonsense still gives a working page.
  const broken: KeyValueStore = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.equal(loadProfileInUse(broken), null);
  saveProfileInUse(broken, 'Mine');
  const junk = new MemoryStore();
  junk.setItem('lithophun.tone.v1', '{"curve": "wavy", "tMin": 7, "polarity": "negative"}');
  junk.setItem('lithophun.profiles.v1', '[{"name": "Rising", "points": [[0.4, 0.5], [0.8, 0.6]]}, 3, null]');
  assert.equal(loadProfileInUse(junk), null);
  assert.deepEqual(loadProfiles(junk), []);
  // FC-41: a name already in use gets a number added.
  assert.equal(uniqueName('Mine', ['Mine']), 'Mine (2)');
  assert.equal(uniqueName('Mine', ['Mine', 'Mine (2)']), 'Mine (3)');
  assert.deepEqual(addProfile([mine], mine).name, 'Mine (2)');
});

test('FC-04: the light ratio reads 2.3 to 1 with the generic profile and the default range', () => {
  assert.equal(lightRatioText(lightRatio(generic, 0.8, 3.0)), '2.3 to 1');
  assert.equal(lightRatioText(lightRatio(profileFrom({ kind: 'stored', name: 's', points: [[0.4, 0.9], [4.8, 0.02]] }), 0.8, 3.0)), `${(0.9 * Math.exp(-(Math.log(0.9 / 0.02) / 4.4) * 0.4) / (0.9 * Math.exp(-(Math.log(0.9 / 0.02) / 4.4) * 2.6))).toFixed(1)} to 1`);
  assert.equal(lightRatioText(NaN), '—');
});

test('FA-01: each shape with every tone setting off its default gives the same thickness through the page\'s path and the Node command', async () => {
  const p1 = decodePng(new Uint8Array(await readFile(P1)), inflateSync);
  const profile: StoredProfileSpec = {
    kind: 'stored',
    name: 'FA-01 filament',
    measured: '2026-12-05',
    points: Array.from({ length: 12 }, (_, k) => [stepThickness(k + 1), Number((0.9 * Math.exp(-0.45 * stepThickness(k + 1))).toFixed(6))] as [number, number]),
  };
  await mkdir(OUT, { recursive: true });
  const file = `${OUT}/fa01-profile.json`;
  await writeFile(file, profileFileText(profile));
  // Every tone setting off its default, as the page's Tone section would send them (FC-01).
  const tone = { tMin: 1.0, tMax: 2.6, brightness: 0.1, contrast: -0.2, gamma: 1.4, polarity: 'negative' as const, curve: 'perceptual' as const, profile: parseProfileFile(profileFileText(profile)) };
  const cliTone = ['--t-min', '1', '--t-max', '2.6', '--brightness', '0.1', '--contrast', '-0.2', '--gamma', '1.4', '--polarity', 'negative', '--curve', 'perceptual', '--profile', file];
  const shapes: [string, string[], () => Promise<{ mesh: Mesh; thickness: Float64Array }>][] = [
    ['cylinder', ['--diameter', '40', '--height', '30', '--no-fitter'], () => buildCylinder(p1, { ...tone, diameter: 40, height: 30, fitter: false })],
    ['nightlight', [], () => buildNightlight(p1, { ...tone })],
    ['dome', ['--sphere', '60', '--holder', '45', '--bulb-diameter', '30', '--pitch', '0.6'], async () => buildDome(p1, { ...tone, sphereDiameter: 60, holderSize: 45, bulbDiameter: 30, pitch: 0.6 })],
  ];
  for (const [shape, args, build] of shapes) {
    const model = await build();
    for (let k = 0; k < model.thickness.length; k++) {
      if (!(model.thickness[k] >= tone.tMin && model.thickness[k] <= tone.tMax)) assert.fail(`${shape}: sample ${k} is ${model.thickness[k]} mm`);
    }
    const out = `${OUT}/fa01-${shape}`;
    await rm(out, { force: true, recursive: true });
    const run = runCli([shape, P1, ...args, ...cliTone, '--out', out]);
    assert.equal(run.status, 0, run.text);
    assert.match(run.text, /^Tone: Perceptual, negative, 1 to 2\.6 mm, brightness 0\.1, contrast -0\.2, gamma 1\.4, profile FA-01 filament$/m);
    const job = jobName(P1, shape);
    const [three, stl] = await memoryExport(model.mesh, job);
    assert.ok(sameBytes(new Uint8Array(await readFile(`${out}/${job}.3mf`)), three), `${shape}: the 3MF holds the same mesh`);
    assert.ok(sameBytes(new Uint8Array(await readFile(`${out}/${job}.stl`)), stl), `${shape}: the STL holds the same mesh`);
  }
});

test('FC-10: the Node command writes the strip, with its print note and photo steps', async () => {
  const out = `${OUT}/strip-cli`;
  await rm(out, { force: true, recursive: true });
  const run = runCli(['strip', '--out', out]);
  assert.equal(run.status, 0, run.text);
  assert.match(run.text, /Print note: Print it standing on its foot, at 100% infill/);
  assert.match(run.text, /5\. Take the photo and load it\./);
  assert.match(run.text, /pass {2}no two triangles cross or overlap/); // RC-03: the check by its name, without its rule
  const mesh = buildStrip();
  const [three, stl] = await memoryExport(mesh, STRIP_JOB);
  assert.ok(sameBytes(new Uint8Array(await readFile(`${out}/${STRIP_JOB}.3mf`)), three));
  assert.ok(sameBytes(new Uint8Array(await readFile(`${out}/${STRIP_JOB}.stl`)), stl));
});
