// The colour panel: CT-01 to CT-06, CT-09 to
// CT-11 and CO-33's accuracy. CT-12 is in colour-ct12.test.ts, and CT-13 to
// CT-16, the fine lines, are in colour-lines.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import {
  checkTrio, DEFAULT_SLOTS, deltaE, oklab, oklabInverse, slotProfile, whiteProfile,
  colourProfileFileText, parseColourProfileFile, pickedProfileSpec, type SlotSpec,
} from '../src/colour.js';
import { makeStack, objective, separate, stackLab, targetOf, layerLimits, wholeLayers } from '../src/separation.js';
import { buildColourPanel, COLOUR_PANEL_DEFAULTS, bodyTriangles } from '../src/colour-panel.js';
import { buildColourStrip } from '../src/colour-strip.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { signedVolume, checkEdgePairing } from '../src/checks.js';
import { exportColourPanel, bodyFileName } from '../src/export.js';
import { MemorySink } from '../src/sink.js';
import { Refusal } from '../src/refusal.js';
import type { Rgba8 } from '../src/png.js';
import { PREVIEW_DIVISIONS, previewColourPanel, PRINT_DIVISIONS } from '../src/preview-mesh.js';
import { colourSets, lampColourAt, lampGain, lampLight, lampPosition, LIGHTING_DEFAULTS, previewColours, smoothPoint } from '../src/preview-light.js';
import { curveT } from '../src/colour.js';
import { dec, enc } from '../src/photo.js';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function colourPhoto(width: number, height: number): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = 4 * (y * width + x);
      data[o] = Math.round(127.5 + 127.5 * Math.sin(x / 9));
      data[o + 1] = Math.round(127.5 + 127.5 * Math.cos(y / 7));
      data[o + 2] = Math.round(127.5 + 127.5 * Math.sin((x + y) / 11));
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

const builtins = () => DEFAULT_SLOTS.map((s) => slotProfile(s));
const defaultStack = () => makeStack({ h: 0.08, tc: 0.8, tMin: 0.8, tMax: 3.0 }, [...builtins(), whiteProfile(undefined)]);

test('CT-02: the built-in cyan, magenta and yellow give CO-51\'s values with no refusal or warning', () => {
  const c = checkTrio(DEFAULT_SLOTS.map(slotProfile));
  assert.equal(c.refusal, null);
  assert.deepEqual(c.warnings, []);
  const expected = [0.492, 0.432, 0.328];
  c.greyMix!.forEach((v, k) => assert.ok(Math.abs(v - expected[k]) <= 0.005, `A⁻¹·1 component ${k + 1}: ${v}`));
  assert.ok(Math.abs(c.condition - 1.77) <= 0.005, `condition number ${c.condition}`);
  assert.ok(Math.abs(c.balance - 1.17) <= 0.005, `balance ${c.balance}`);
  assert.ok(Math.abs(c.largestGap - 128.6) <= 0.1, `largest hue gap ${c.largestGap}`);
  assert.deepEqual(c.hues.map((h) => h.hex), ['#7CDAED', '#E77CCB', '#F3ED6D']);
});

test('CT-03: yellow, orange and red, and cyan, cyan and magenta, are refused by CO-19', () => {
  const picked = (hex: string): SlotSpec => ({ kind: 'picked', hex });
  const warm = checkTrio([picked('#F3ED6D'), picked('#F5B06A'), picked('#E06060')].map(slotProfile));
  assert.ok(warm.refusal, 'yellow, orange and red should be refused');
  const cyan: SlotSpec = { kind: 'builtin', colour: 'cyan' };
  const magenta: SlotSpec = { kind: 'builtin', colour: 'magenta' };
  const twins = checkTrio([cyan, cyan, magenta].map(slotProfile));
  assert.ok(twins.refusal, 'cyan, cyan and magenta should be refused');
  assert.equal(twins.greyMix, null);
  // The page refuses them before any work is done.
  assert.throws(() => buildColourPanel(colourPhoto(40, 30), { slots: [picked('#F3ED6D'), picked('#F5B06A'), picked('#E06060')] }), (e: unknown) => e instanceof Refusal && e.rule === 'CO-19');
});

test('CO-04: OKLab of white is (1, 0, 0) to within 1e-7, and the inverse returns the colour', () => {
  const w = oklab(1, 1, 1);
  assert.ok(Math.abs(w[0] - 1) < 1e-7 && Math.abs(w[1]) < 1e-7 && Math.abs(w[2]) < 1e-7, `${w}`);
  const back = oklabInverse(...oklab(0.2, 0.5, 0.8));
  [0.2, 0.5, 0.8].forEach((v, k) => assert.ok(Math.abs(back[k] - v) < 1e-12));
});

test('CO-52: a picked colour shows its own colour through 0.4 mm; a channel at 255 still falls (I-13)', () => {
  const p = slotProfile({ kind: 'picked', hex: '#F5B06A' });
  const c = checkTrio([p, slotProfile(DEFAULT_SLOTS[0]), slotProfile(DEFAULT_SLOTS[1])]);
  assert.equal(c.hues[0].hex, '#F5B06A');
  const top = slotProfile({ kind: 'picked', hex: '#FFFF00' }); // I-13 would refuse a channel that does not fall
  assert.ok(top.channels[0].logs[1] < top.channels[0].logs[0]);
  assert.throws(() => slotProfile({ kind: 'picked', hex: 'orange' }), (e: unknown) => e instanceof Refusal && e.rule === 'CO-52');
});

/** CT-04's targets: random thicknesses within the limits, kept when some photo colour maps to them at saturation 1. */
function ct04Targets(count: number, seed: number) {
  const stack = defaultStack();
  const random = rng(seed);
  const out: { t: number[]; target: [number, number, number]; rgb: [number, number, number] }[] = [];
  const { h, tc, tMin, tMax } = stack.settings;
  let tries = 0;
  while (out.length < count) {
    if (++tries > 2_000_000) throw new Error('too few targets kept');
    // Thin colour layers are most often reachable from a photo; any distribution within the limits is allowed.
    const scale = random();
    const t = [0, 1, 2].map(() => h + (tc - h) * scale * random() ** 2);
    t.push(tMin + (tMax - tMin) * random());
    const target = stackLab(stack, t);
    const Ld = stack.Ld;
    const rgb = oklabInverse((target[0] - Ld) / (1 - Ld), target[1] / (1 - Ld), target[2] / (1 - Ld));
    if (!rgb.every((v) => v >= 0 && v <= 1)) continue;
    out.push({ t, target, rgb });
  }
  return { stack, targets: out, tries };
}

test('CT-04: 1,000 reachable targets, each run from its photo colour, separate within ΔE_OK 0.01 before rounding', () => {
  const { stack, targets } = ct04Targets(1000, 2026);
  let worst = 0;
  for (const { target, rgb } of targets) {
    const sep = separate(stack, targetOf(stack, rgb[0], rgb[1], rgb[2], 1));
    const d = deltaE(sep.lab, target);
    worst = Math.max(worst, d);
    for (let k = 0; k < 3; k++) assert.ok(sep.t[k] >= stack.minimum[k] - 1e-12 && sep.t[k] <= stack.maximum[k] + 1e-12);
    assert.ok(sep.t[3] >= stack.minimum[3] - 1e-12 && sep.t[3] <= stack.maximum[3] + 1e-12);
  }
  assert.ok(worst <= 0.01, `worst ΔE_OK ${worst}`);
});

/** A pattern search on E from a start, for an independent estimate of the minimum. */
function patternSearch(stack: ReturnType<typeof defaultStack>, start: ArrayLike<number>, target: readonly number[]): number {
  const lo = Array.from(stack.minimum), hi = Array.from(stack.maximum);
  let t = Array.from(start);
  let E = objective(stack, t, target);
  for (let step = 0.05; step > 1e-7; ) {
    let improved = false;
    for (let i = 0; i < 4; i++) {
      for (let j = i; j < 4; j++) {
        for (const a of [1, -1]) {
          for (const b of j === i ? [0] : [1, -1]) {
            const u = t.slice();
            u[i] = Math.min(hi[i], Math.max(lo[i], u[i] + a * step));
            if (j !== i) u[j] = Math.min(hi[j], Math.max(lo[j], u[j] + b * step));
            const e = objective(stack, u, target);
            if (e < E - 1e-15) [E, t, improved] = [e, u, true];
          }
        }
      }
    }
    if (!improved) step /= 2;
  }
  return E;
}

test('CO-33: on CT-04\'s targets the result\'s E lies within 0.003 of the minimum', () => {
  const { stack, targets } = ct04Targets(150, 77);
  let worst = -Infinity;
  for (const { t, target, rgb } of targets) {
    const sep = separate(stack, targetOf(stack, rgb[0], rgb[1], rgb[2], 1));
    const best = Math.min(patternSearch(stack, sep.t, target), patternSearch(stack, t, target), objective(stack, t, target));
    worst = Math.max(worst, sep.E - best);
  }
  assert.ok(worst <= 0.003, `E over the best found by ${worst}`);
});

test('CO-33: unreachable targets (saturation up to 2) come within 0.003 of the best E a search finds', () => {
  const stack = defaultStack();
  const random = rng(5);
  let worst = -Infinity;
  for (let n = 0; n < 60; n++) {
    const target = targetOf(stack, random(), random(), random(), 2 * random());
    const sep = separate(stack, target);
    let best = patternSearch(stack, sep.t, target);
    for (const start of [[0.08, 0.08, 0.08, 0.8], [0.44, 0.44, 0.44, 1.9], [0.8, 0.8, 0.8, 3.0]]) best = Math.min(best, patternSearch(stack, start, target));
    worst = Math.max(worst, sep.E - best);
  }
  assert.ok(worst <= 0.003, `E over the best found by ${worst}`);
});

test('CT-05: a neutral grey ramp keeps every colour body at h, and the white body thins as the grey brightens', () => {
  const stack = defaultStack();
  const limits = layerLimits(stack.settings);
  const layers = new Int32Array(4);
  let last = Infinity;
  for (let g = 0; g <= 100; g++) {
    const v = g / 100;
    const sep = separate(stack, targetOf(stack, v, v, v, 1));
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(sep.t[k] - 0.08) < 1e-6, `grey ${v}: body ${k + 1} is ${sep.t[k]} mm`);
    assert.ok(sep.t[3] <= last + 1e-12, `grey ${v}: the white body thickens`);
    last = sep.t[3];
    // CO-34: on every line of the print.
    for (const offset of [7 / 8, 3 / 8, 5 / 8, 1 / 8]) {
      wholeLayers(sep.t, 0.08, limits, offset, layers);
      assert.deepEqual([layers[0], layers[1], layers[2]], [1, 1, 1], `grey ${v}, offset ${offset}`);
    }
  }
  // OKLab gives a neutral grey b ≈ 3·10⁻⁸ rather than 0 (CO-04's rounded constants), so the ends are met to 10⁻⁵ mm.
  assert.ok(Math.abs(separate(stack, targetOf(stack, 0, 0, 0, 1)).t[3] - 3.0) < 1e-5, 'black takes the white body to t_max');
  assert.ok(Math.abs(separate(stack, targetOf(stack, 1, 1, 1, 1)).t[3] - 0.8) < 1e-5, 'white takes it to t_min');

  // Through a photo: a grey ramp across, so every colour body stays at one layer everywhere.
  const w = 64, hgt = 24;
  const data = new Uint8Array(w * hgt * 4);
  for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) data.set([4 * x, 4 * x, 4 * x, 255], 4 * (y * w + x));
  const model = buildColourPanel({ width: w, height: hgt, data }, { pitch: 1 });
  for (let k = 0; k < model.inPhoto.length; k++) for (let b = 0; b < 3; b++) assert.equal(model.layers[4 * k + b], 1);
  // Seen from the bed side the ramp brightens to the viewer's right, which is toward smaller x: the white body thins as x falls.
  const cols = model.nU + 1, j = Math.floor(model.nV / 2);
  for (let i = 1; i <= model.nU; i++) {
    const k = j * cols + i;
    if (model.inPhoto[k] && model.inPhoto[k - 1]) assert.ok(model.layers[4 * (k - 1) + 3] <= model.layers[4 * k + 3], `white body thickens toward smaller x at i = ${i}`);
  }
});

test('CT-01: the default colour panel has four closed bodies that share interfaces exactly and fill the volume under z_4', () => {
  const model = buildColourPanel(colourPhoto(300, 200));
  const s = model.settings;
  assert.equal(s.width, COLOUR_PANEL_DEFAULTS.width);
  assert.equal(s.pitch, 0.4);
  assert.equal(s.layerHeight, 0.08);
  assert.equal(model.bodies.length, 4);
  assert.deepEqual(model.triangles, bodyTriangles(model.nU, model.nV));
  for (let b = 0; b < 4; b++) {
    const v = validate(model.bodies[b], { thickness: model.bodyThickness[b], tMin: model.bodyMinimum[b], selfIntersection: checkSelfIntersection });
    assert.ok(v.pass, `body ${b + 1}: ${v.failed}`);
  }
  // Interfaces: body k's top points are body k + 1's bottom points, bit for bit.
  const grid = (model.nU + 1) * (model.nV + 1);
  for (let b = 0; b < 3; b++) {
    const upper = model.bodies[b].positions, lower = model.bodies[b + 1].positions;
    for (let k = 0; k < 3 * grid; k++) assert.equal(lower[3 * grid + k], upper[k], `interface ${b + 1}, coordinate ${k}`);
  }
  // Volumes: the four bodies add up to the volume under z_4, within one part in a million.
  const top = model.bodies[3].positions;
  let under = 0;
  const cols = model.nU + 1;
  const z = (i: number, j: number) => top[3 * (j * cols + i) + 2];
  const cell = (s.width / model.nU) * (s.height / model.nV);
  for (let j = 0; j < model.nV; j++) {
    for (let i = 0; i < model.nU; i++) {
      const [a, b, c, d] = [z(i, j), z(i + 1, j), z(i + 1, j + 1), z(i, j + 1)];
      under += (i + j) % 2 === 0 ? (cell / 2) * ((a + d + c) / 3 + (a + c + b) / 3) : (cell / 2) * ((a + d + b) / 3 + (b + d + c) / 3);
    }
  }
  const sum = model.bodies.reduce((acc, m) => acc + signedVolume(m), 0);
  assert.ok(Math.abs(sum - under) <= 1e-6 * under, `bodies ${sum} mm³, under z_4 ${under} mm³`);
  // Limits and whole layers.
  const h = s.layerHeight;
  const limits = layerLimits({ h, tc: s.tc, tMin: s.tMin, tMax: s.tMax });
  for (let k = 0; k < grid; k++) {
    for (let b = 0; b < 3; b++) {
      const t = model.layers[4 * k + b] * h;
      assert.ok(t >= h - 1e-12 && t <= s.tc + 1e-12, `colour body ${b + 1} is ${t} mm`);
    }
    assert.ok(model.layers[4 * k + 3] >= limits.lo[3] && model.layers[4 * k + 3] <= limits.hi[3]);
    for (let b = 0; b < 4; b++) {
      const zk = model.bodies[b].positions[3 * k + 2];
      assert.ok(Math.abs(zk / h - Math.round(zk / h)) < 1e-9, `interface ${b + 1} at ${zk} mm is not on a whole layer`);
    }
  }
});

test('CT-06: the colour strip has 12 steps, step n exactly n·h thick, 120 × 20 mm, one closed solid', () => {
  for (const h of [0.08, 0.1]) {
    const strip = buildColourStrip(h);
    assert.ok(checkEdgePairing(strip).pass);
    assert.ok(signedVolume(strip) > 0);
    const p = strip.positions;
    let maxX = 0, maxY = 0, maxZ = 0;
    for (let k = 0; k < p.length; k += 3) [maxX, maxY, maxZ] = [Math.max(maxX, p[k]), Math.max(maxY, p[k + 1]), Math.max(maxZ, p[k + 2])];
    assert.deepEqual([maxX, maxY], [120, 20]);
    assert.equal(maxZ, 12 * h);
    for (let n = 1; n <= 12; n++) {
      // Every point strictly inside step n along X is on the bed or on its top, n · h.
      const zs = new Set<number>();
      for (let k = 0; k < p.length; k += 3) if (p[k] > 10 * (n - 1) && p[k] < 10 * n) zs.add(p[k + 2]);
      const tops = [...zs].filter((zz) => zz > 0);
      for (const zz of tops) assert.equal(zz, n * h, `step ${n}`);
    }
    assert.ok(validate(strip, { selfIntersection: checkSelfIntersection }).pass);
    assert.ok(Math.abs(signedVolume(strip) - 10 * 20 * h * 78) < 1e-9);
  }
});

/** Reads a ZIP archive's entries by its central directory. */
function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let n = 0; n < count; n++) {
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true), extra = view.getUint16(at + 30, true), comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + compressed);
    out.set(name, method === 8 ? inflateRawSync(raw) : raw.slice());
    assert.equal(out.get(name)!.length, size);
    at += 46 + nameLength + extra + comment;
  }
  return out;
}

test('CT-09: the 3MF holds one build item: one object of four named, coloured components; the STL zip holds four bodies', async () => {
  const model = buildColourPanel(colourPhoto(120, 80), { width: 60, pitch: 1 });
  const validations = model.bodies.map((mesh, b) => validate(mesh, { thickness: model.bodyThickness[b], tMin: model.bodyMinimum[b], selfIntersection: checkSelfIntersection }));
  const sink = new MemorySink();
  await exportColourPanel(model, validations, '3mf', 'ct09', async () => sink);
  const files = unzip(sink.bytes());
  assert.deepEqual([...files.keys()], ['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model']);
  const xml = new TextDecoder().decode(files.get('3D/3dmodel.model'));
  const items = [...xml.matchAll(/<item objectid="(\d+)"\/>/g)];
  assert.equal(items.length, 1);
  const bases = [...xml.matchAll(/<base name="([^"]+)" displaycolor="(#[0-9A-F]{6})"\/>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(bases, [['1 cyan', '#7CDAED'], ['2 magenta', '#E77CCB'], ['3 yellow', '#F3ED6D'], ['4 white', '#FFFFFF']]);
  const objects = [...xml.matchAll(/<object id="(\d+)" type="model" name="([^"]+)"(?: pid="1" pindex="(\d)")?>/g)].map((m) => [m[1], m[2], m[3]]);
  assert.deepEqual(objects, [['2', '1 cyan', '0'], ['3', '2 magenta', '1'], ['4', '3 yellow', '2'], ['5', '4 white', '3'], ['6', 'ct09', undefined]]);
  assert.equal(items[0][1], '6');
  const components = [...xml.matchAll(/<component objectid="(\d+)"\/>/g)].map((m) => m[1]);
  assert.deepEqual(components, ['2', '3', '4', '5']);
  assert.ok(!/transform=/.test(xml), 'no transforms: the parts are already in place');
  // The STL zip: four binary STL files named as in CO-70.
  const zipSink = new MemorySink();
  await exportColourPanel(model, validations, 'stl-zip', 'ct09', async () => zipSink);
  const stls = unzip(zipSink.bytes());
  assert.deepEqual([...stls.keys()], model.names.map(bodyFileName));
  [...stls.values()].forEach((b, k) => assert.equal(b.length, 84 + 50 * model.triangles[k]));
  // A failed body refuses the export before any byte is written.
  const bad = validations.map((v, k) => (k === 2 ? { ...v, pass: false, failed: 'M-40: test' } : v));
  let opened = false;
  await assert.rejects(exportColourPanel(model, bad, '3mf', 'ct09', async () => ((opened = true), new MemorySink())));
  assert.equal(opened, false);
});

test('CT-11: seen from below Z = 0, looking up at the bed side, the photo reads correctly, its top-left corner at the top left', () => {
  // A grey photo with a red top-left quarter.
  const w = 40, h = 30;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(x < w / 2 && y < h / 2 ? [220, 40, 40, 255] : [128, 128, 128, 255], 4 * (y * w + x));
  const model = buildColourPanel({ width: w, height: h, data }, { width: 60, pitch: 1, borderWidth: 0 });
  const { nU, nV } = model;
  const cols = nU + 1;
  const W = model.settings.width, H = model.settings.height;
  // Looking up with +Y at the top of the view, the viewer's right is −X. Screen point (u, v) from the top left
  // is at x = W − u, y = H − v. Red needs magenta and yellow above one layer; grey needs none.
  const isRed = (k: number) => model.layers[4 * k + 1] > 1 && model.layers[4 * k + 2] > 1;
  let checked = 0;
  for (let j = 0; j <= nV; j++) {
    for (let i = 0; i <= nU; i++) {
      const x = (i * W) / nU, y = H - (j * H) / nV;
      const u = W - x, v = H - y;
      if (Math.abs(u - W / 2) < 2 || Math.abs(v - H / 2) < 2) continue; // away from the quarter's edges
      assert.equal(isRed(j * cols + i), u < W / 2 && v < H / 2, `screen (${u.toFixed(1)}, ${v.toFixed(1)})`);
      checked++;
    }
  }
  assert.ok(checked > 1000);
});

test('CT-10: the lit preview of a photo of one colour, with Print pitch off and on, draws every sample with g · L · r(t) · S within one 8-bit step', () => {
  const w = 30, hgt = 20;
  const data = new Uint8Array(w * hgt * 4);
  for (let p = 0; p < w * hgt; p++) data.set([192, 128, 64, 255], 4 * p);
  const photo: Rgba8 = { width: w, height: hgt, data };
  const settings = { width: 40, pitch: 0.8 };
  const model = buildColourPanel(photo, settings); // both previews' grid too: max(p, side / 1024) is p here
  const { nU, nV } = model;
  const cols = nU + 1, count = cols * (nV + 1);
  const h = 0.08, minimum = [h, h, h, model.settings.tMin];
  // CO-35's t. With Print pitch off, a photo sample's is what separation gives the photo's one colour; with it on, the
  // whole layers that print there. A border sample's is CO-17's whole layers either way.
  const stack = defaultStack();
  const separated = separate(stack, targetOf(stack, dec(192 / 255), dec(128 / 255), dec(64 / 255), 1)).t;
  const printed = (k: number, b: number) => model.layers[4 * k + b] * h;
  const modes: [string, number, (k: number, b: number) => number][] = [
    ['Print pitch off', PREVIEW_DIVISIONS, (k, b) => (model.inPhoto[k] ? separated[b] : printed(k, b))],
    ['Print pitch on', PRINT_DIVISIONS, printed],
  ];
  const profiles = [...builtins(), whiteProfile(undefined)];
  const drawn: Uint8Array[] = [];
  for (const [mode, divisions, t] of modes) {
    const pv = previewColourPanel(photo, settings, divisions);
    assert.equal(pv.pitch, 0.8, mode);
    // PM-01: one grid of the samples, the white side's; the picture side is drawn from its points, with their colours.
    assert.equal(pv.samples, count);
    assert.equal(pv.smooth!.cols * pv.smooth!.rows, count);
    // r(t) worked out here from the profiles themselves (CO-03), and each sample's depth, the sum of its four t.
    const rOf = (k: number) => [0, 1, 2].map((c) => profiles.reduce((acc, p, b) => acc * (curveT(p.channels[c], t(k, b)) / curveT(p.channels[c], minimum[b])), 1));
    const depth = Float64Array.from({ length: count }, (_, k) => t(k, 0) + t(k, 1) + t(k, 2) + t(k, 3));
    for (const level of [5, 7]) {
      const lighting = { ...LIGHTING_DEFAULTS, level, lampTemperature: 4000, socketShade: 60 };
      const S = lampLight(pv, lighting).S;
      const sets = colourSets(pv, lighting, S);
      assert.deepEqual(sets.main, previewColours(pv, lighting, S));
      const g = lampGain(level);
      const L = lampColourAt(lighting.lampTemperature); // LK-02, which the colour panel uses too (LT-01 checks it)
      // S worked out here (PV-31, CO-36): the lamp on the centre line, 50 mm behind the panel's back, shining every way.
      const W = model.settings.width, H = model.settings.height, D = depth.reduce((a, b) => Math.max(a, b));
      const lamp = [W / 2, D + 50, H / 2];
      const litPoint = (k: number) => [W - ((k % cols) * W) / nU, depth[k], H - (Math.floor(k / cols) * H) / nV];
      let dMin = Infinity;
      for (let k = 0; k < count; k++) dMin = Math.min(dMin, Math.hypot(...litPoint(k).map((v, a) => lamp[a] - v)));
      // Each sample on both faces: the grid's vertex k, and the picture side's point k drawn from it.
      for (const [face, colours] of [['white side', sets.main], ['picture side', sets.smooth!]] as const) {
        for (let k = 0; k < count; k++) {
          const p = litPoint(k);
          const d = Math.hypot(...p.map((x, a) => lamp[a] - x));
          const s = (dMin / d) ** 2 * Math.max(0, (lamp[1] - p[1]) / d);
          const r = rOf(k);
          for (let c = 0; c < 3; c++) {
            const expected = 255 * enc(Math.min(1, g * L[c] * r[c] * s));
            assert.ok(Math.abs(colours[3 * k + c] - expected) <= 1, `${mode}, ${face}, sample ${k}, channel ${c}: drawn ${colours[3 * k + c]}, expected ${expected.toFixed(2)}`);
          }
        }
      }
      drawn.push(sets.smooth!);
    }
  }
  // The two modes are told apart: some photo sample's colour differs between them by more than the step allowed above.
  for (const level of [0, 1]) assert.ok(drawn[level].some((v, at) => model.inPhoto[Math.floor(at / 3)] === 1 && Math.abs(v - drawn[2 + level][at]) > 2), 'blended and printed colours differ');
});

test('CO-35, PV-40: the preview stands the panel up with the picture toward the Front viewer, reading correctly', () => {
  const w = 40, hgt = 30;
  const data = new Uint8Array(w * hgt * 4);
  for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) data.set(x < w / 2 && y < hgt / 2 ? [220, 40, 40, 255] : [128, 128, 128, 255], 4 * (y * w + x));
  const pv = previewColourPanel({ width: w, height: hgt, data }, { width: 60, pitch: 1, borderWidth: 0 });
  // The coolest lamp, 6500 K, the default since LK-01 v1.1, is nearly white (LK-02), so the photo's own colours show; a 2700 K lamp tints all orange.
  const lighting = { ...LIGHTING_DEFAULTS, lampInPlace: false, lampTemperature: 6500 };
  // PM-01: the picture face is drawn from the grid's points, each at the face's point (i, j) with its colour.
  const colours = colourSets(pv, lighting, null).smooth!;
  const face = pv.smooth!;
  const W = 60, H = pv.boundsMax[2];
  let checked = 0;
  for (let v = 0; v < pv.samples; v++) {
    const [X, Y, Z] = smoothPoint(face, v % face.cols, Math.floor(v / face.cols), pv.positions);
    if (Y !== 0 || Math.abs(X - W / 2) < 2 || Math.abs(Z - H / 2) < 2) continue; // the picture face, away from the quarter's edges
    // Seen from the front (looking along +Y, +X to the right), the photo's top-left quarter is at small X and large Z.
    // CO-31 scales the photo's chroma by 1 − L_d (about 0.24 here), so the red is pale: (248, 218, 206) against grey (223, 223, 223).
    const red = colours[3 * v] > colours[3 * v + 1] + 15;
    assert.equal(red, X < W / 2 && Z > H / 2, `front point (${X}, ${Z})`);
    checked++;
  }
  assert.ok(checked > 1000);
  assert.deepEqual(lampPosition(pv, null), [W / 2, pv.lampOrigin[1] + 50, H / 2]);
});

test('CO-63: a picked colour saved as a colour profile file loads back with the same channels', () => {
  const spec = pickedProfileSpec('#F5B06A');
  const text = colourProfileFileText(spec);
  const back = parseColourProfileFile(text);
  assert.deepEqual(back, spec);
  assert.equal(parseColourProfileFile('{"lithophunProfile": 1, "name": "w", "points": [[0.4, 0.8], [1, 0.6]]}'), null, 'a white profile file is left to FC-43');
  assert.throws(() => parseColourProfileFile('{"lithophunProfile": 1, "kind": "colour", "name": "x", "channels": {"R": [[0, 1], [1, 0.5]], "G": [[0, 1], [1, 0.5]]}}'), /channel B/);
  assert.throws(() => parseColourProfileFile('{"lithophunProfile": 1, "kind": "colour", "name": "x", "channels": {"R": [[0, 0.5], [1, 0.6]], "G": [[0, 1], [1, 0.5]], "B": [[0, 1], [1, 0.5]]}}'), (e: unknown) => e instanceof Refusal && e.rule === 'I-13');
});
