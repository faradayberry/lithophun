// The nightlight shade's round corners, how its picture meets the border, and
// the seam groove in its side edges (NL-14, NL-26, NL-31 to NL-39, NL-44, NL-45,
// NL-47): NA-10 to NA-13, NA-15, NA-16, NA-21 and NA-22. NA-14 is in
// band-join.test.ts and band-join-slow.test.ts, NA-17's draws (BT-06) and NA-18
// in band-join.test.ts, and NA-23 in print-guide.test.ts. NA-19 and NA-20 need a
// browser and a slicer. The outline, the window, the soft sides, the slope and
// the groove are worked out again here from their rules, apart from
// src/panel.ts. The figures of "before" were taken from the build at commit
// acf7740, the last with square corners.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { buildNightlight, lowerPanel, nightlightCut, nightlightSamples, NIGHTLIGHT_DEFAULTS, seamGroove, upperPanel, wholePanel, type NightlightModel, type NightlightSettings } from '../src/nightlight.js';
import { cornerInset, panelMesh } from '../src/panel.js';
import { Refusal } from '../src/cylinder.js';

/** ND-01: the shade's measurements before 16 December 2026, at which the numbers below were worked out by hand. */
const BEFORE_ND01: Partial<NightlightSettings> = { openingAngle: 130, clipHeight: 1.5, clipWall: 2, standoff: 22, cornerRadius: 6 };
import { luminance, resample, toneMapper } from '../src/photo.js';
import { GENERIC_WHITE } from '../src/profile.js';
import { PREVIEW_DIVISIONS, previewNightlight, PRINT_DIVISIONS } from '../src/preview-mesh.js';
import { smoothPoint } from '../src/preview-light.js';
import { projectBytes, projectSettings, readProject, readStoredZip, SHAPE_FIELDS, type Project } from '../src/project.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportMesh } from '../src/export.js';
import { MemorySink } from '../src/sink.js';
import { ZipWriter } from '../src/zip.js';
import { decodePng, type Rgba8 } from '../src/png.js';
import type { Mesh } from '../src/mesh.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const bytesOf = (a: Float32Array | Float64Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
const text = async (path: string) => new TextDecoder().decode(await readFile(path));
const photoP1 = async (): Promise<Rgba8> => decodePng(new Uint8Array(await readFile(P1)), inflateSync);

/** A photo of one gray, 255 being white. */
function plain(width: number, height: number, v: number): Rgba8 {
  const data = new Uint8Array(width * height * 4).fill(v);
  for (let o = 3; o < data.length; o += 4) data[o] = 255;
  return { width, height, data };
}

/** A photo with light and dark everywhere, no two columns alike. */
function waves(width: number, height: number): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = Math.round(127.5 + 90 * Math.sin(x / 7 + y / 31) + 37 * Math.cos(y / 5));
      data.set([v, v, v, 255], 4 * (y * width + x));
    }
  }
  return { width, height, data };
}

const fullCheck = (m: NightlightModel) => validate(m.mesh, { thickness: m.thickness, tMin: m.settings.tMin, selfIntersection: checkSelfIntersection });

async function filesOf(m: NightlightModel, job: string): Promise<Record<string, string>> {
  const validation = fullCheck(m);
  const out: Record<string, string> = {};
  for (const format of ['3mf', 'stl'] as const) {
    const sink = new MemorySink();
    await exportMesh(m.mesh, validation, format, job, async () => sink);
    out[`${job}.${format}`] = `${sink.bytes().length} ${sha256(sink.bytes())}`;
  }
  return out;
}

/** NL-31: ℓ(z) for a panel H tall with corners of radius r, as the rule is written. */
function inset(z: number, H: number, r: number): number {
  if (r === 0) return 0;
  if (z > H - r) return r - Math.sqrt(Math.max(0, r ** 2 - (z - H + r) ** 2));
  if (z >= r) return 0;
  const v = r - z;
  return v <= r * Math.sin(Math.PI / 3) ? r - Math.sqrt(Math.max(0, r ** 2 - v ** 2)) : Math.sqrt(3) * v - r;
}

/** Where every sample of the shade lies and how thick it is, worked out again from NL-21, NL-31 to NL-34 and NL-37. `own` is the photo's own thickness. */
function samplesByRule(photo: Rgba8, given: Partial<NightlightSettings>) {
  const s = { ...NIGHTLIGHT_DEFAULTS, ...given };
  const { width: W, height: H, pitch: p, borderWidth: wb, cornerRadius: rk } = s;
  const B = s.borderStyle === 'thick' ? s.borderThickness ?? s.tMax : s.tMin;
  const b = Math.max(wb, s.clipHeight + 1, s.webHeight + 1);
  const nU = Math.round(W / p), nV = Math.round(H / p);
  // PA-12: the photo in the picture area.
  let x0 = wb, x1 = W - wb, z0 = b, z1 = H - wb;
  const a = photo.width / photo.height;
  if (s.fit === 'keep') {
    const w = Math.min(x1 - x0, a * (z1 - z0)), h = Math.min(z1 - z0, (x1 - x0) / a);
    [x0, x1] = [(x0 + x1 - w) / 2, (x0 + x1 + w) / 2];
    [z0, z1] = [(z0 + z1 - h) / 2, (z0 + z1 + h) / 2];
  }
  const rw = Math.min(Math.max(0, rk - wb), (x1 - x0) / 2, (z1 - z0) / 2); // NL-33
  const tone = toneMapper({ brightness: s.brightness, contrast: s.contrast, gamma: s.gamma, curve: s.curve, polarity: s.polarity, tMin: s.tMin, tMax: s.tMax });
  const img = { width: photo.width, height: photo.height, y: luminance(photo) };
  const we = Math.min(1.5, (x1 - x0) / 4); // NL-37
  const out: { x: number; z: number; own: number; t: number; photo: boolean; soft: boolean; sloped: boolean }[] = [];
  for (let j = 0; j <= nV; j++) {
    const z = H - (j * H) / nV, l = inset(z, H, rk);
    const cb = rw - Math.sqrt(Math.max(0, rw ** 2 - Math.max(0, z0 + rw - z) ** 2));
    // NL-37: no border beside the picture where the window's side, with its arcs, is the panel's own side at this height.
    const round = Math.max(z0 + rw - z, z - z1 + rw, 0);
    const beside = x0 + rw - Math.sqrt(Math.max(0, rw ** 2 - round ** 2)) > l + 1e-9;
    for (let i = 0; i <= nU; i++) {
      const x = l + (i * (W - 2 * l)) / nU; // NL-32
      const d = Math.max(x0 + rw - x, x - x1 + rw, 0);
      const c = rw - Math.sqrt(Math.max(0, rw ** 2 - d ** 2));
      const shows = x >= x0 - 1e-9 && x <= x1 + 1e-9 && z >= z0 + c - 1e-9 && z <= z1 - c + 1e-9;
      if (!shows) {
        out.push({ x, z, own: B, t: B, photo: false, soft: false, sloped: false });
        continue;
      }
      // PA-14, with NL-32's x.
      const own = tone(resample(img, (photo.width * (x - x0)) / (x1 - x0), (photo.height * (z1 - z)) / (z1 - z0), (photo.width * (W / nU)) / (x1 - x0), (photo.height * (H / nV)) / (z1 - z0)));
      // NL-34: no border above the window where it reaches the panel's own top edge at this x.
      const e = Math.max(rk - x, x - W + rk, 0);
      const reaches = z1 - c >= H - (rk - Math.sqrt(Math.max(0, rk ** 2 - e ** 2))) - 1e-9;
      const slope = reaches || s.borderStyle === 'thin' ? -Infinity : B - (z1 - c - z);
      const u = beside ? Math.min(1, Math.max(0, Math.min(x - x0 - cb, x1 - cb - x)) / we) : 1;
      const side = B + u ** 2 * (3 - 2 * u) * (own - B);
      out.push({ x, z, own, t: Math.max(side, slope), photo: true, soft: u < 1, sloped: slope > side });
    }
  }
  return { nU, nV, samples: out, rect: { x0, x1, z0, z1 }, rw };
}

test('NL-31 to NL-34, NL-37: every sample of the panel is where the rules put it, and as thick', () => {
  const tall = waves(150, 200), wide = waves(200, 110), narrow = waves(30, 200), narrower = waves(10, 200);
  const jobs: [string, Rgba8, Partial<NightlightSettings>, { slope: boolean; rw: number }][] = [
    ['the defaults', tall, {}, { slope: true, rw: 2 }],
    ['a wide photo, with blank border above and below it', wide, {}, { slope: true, rw: 2 }],
    ['Fill', wide, { fit: 'fill' }, { slope: true, rw: 2 }],
    ['corner radius 12 mm', tall, { cornerRadius: 12 }, { slope: true, rw: 10 }],
    ['a corner radius no larger than the border width', tall, { cornerRadius: 2 }, { slope: true, rw: 0 }],
    ['square corners', tall, { cornerRadius: 0 }, { slope: true, rw: 0 }],
    ['the Thin border style', tall, { borderStyle: 'thin' }, { slope: false, rw: 2 }],
    ['a Thin border, its thickness finer than the 0.001 mm of I-08, under white', plain(150, 200, 255), { borderStyle: 'thin', tMin: 0.8004 }, { slope: false, rw: 2 }],
    ['a thicker border of its own', tall, { borderThickness: 4.5 }, { slope: true, rw: 2 }],
    ['no border width, the window reaching the top edge', tall, { borderWidth: 0, fit: 'fill' }, { slope: false, rw: 4 }],
    // The photo is 9 mm wide there: its window's round corners have border above them, and the rest of its top has none.
    // At the corner radius of 6 mm the window's half width, 5.475 mm, limits r_w.
    ['no border width, a narrow photo', narrow, { borderWidth: 0, cornerRadius: 6 }, { slope: true, rw: 5.475 }],
    // Its sides come out of the border over a quarter of the window's 3.55 mm each.
    ['a photo under 6 mm wide', narrower, {}, { slope: true, rw: 1.775 }],
  ];
  for (const [name, photo, given, expected] of jobs) {
    const job = { pitch: 0.5, ...given };
    const n = nightlightSamples(photo, job);
    const want = samplesByRule(photo, job);
    assert.deepEqual([n.panel.nU, n.panel.nV], [want.nU, want.nV], name);
    assert.ok(Math.abs(want.rw - expected.rw) < 1e-9, `${name}: r_w ${want.rw}`);
    let sloped = 0, shown = 0, soft = 0;
    for (const [k, w] of want.samples.entries()) {
      const t = n.panel.thickness[k];
      assert.equal(n.panel.inPhoto[k], w.photo ? 1 : 0, `${name}: the sample at (${w.x}, ${w.z})`);
      assert.ok(Math.abs(t - w.t) < 1e-9, `${name}: ${t} mm at (${w.x}, ${w.z}), not ${w.t}`);
      if (w.sloped) sloped++;
      if (w.photo) shown++;
      if (w.soft) soft++;
    }
    assert.ok(shown > 500 && sloped > 0 === expected.slope, `${name}: ${sloped} of ${shown} samples in the slope`);
    assert.ok(soft > 20 && soft < shown, `${name}: ${soft} of ${shown} samples in the soft sides`);
    for (let j = 0; j <= want.nV; j++) assert.ok(Math.abs(n.panel.insets[j] - want.samples[j * (want.nU + 1)].x) < 1e-9, `${name}: row ${j}`);
  }
});

/** The mesh's points before the move to the origin. */
function pointsOf(m: NightlightModel): Float64Array {
  const p = m.mesh.positions.slice();
  for (let i = 0; i < p.length; i++) p[i] += m.offset[i % 3];
  return p;
}

/** The steepest lean, in degrees, of the triangles whose points are all at z = r_k or above, and of the others but those on the bed. */
function leans(m: NightlightModel): { above: number; below: number } {
  const p = pointsOf(m), idx = m.mesh.indices, rk = m.settings.cornerRadius;
  let above = -90, below = -90;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [3 * idx[t], 3 * idx[t + 1], 3 * idx[t + 2]];
    const high = Math.max(p[a + 2], p[b + 2], p[c + 2]), low = Math.min(p[a + 2], p[b + 2], p[c + 2]);
    if (high < 1e-4) continue; // on the bed
    const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const lean = (Math.asin(Math.max(-1, Math.min(1, -n[2] / Math.hypot(n[0], n[1], n[2])))) * 180) / Math.PI;
    if (low >= rk - 1e-4) above = Math.max(above, lean);
    else below = Math.max(below, lean);
  }
  return { above, below };
}

const NA10: [string, Partial<NightlightSettings>][] = [
  ['the defaults', {}],
  ['a pitch of 0.1 mm', { pitch: 0.1 }],
  ['a pitch of 0.4 mm', { pitch: 0.4 }],
  ['a maximum thickness of 5 mm', { tMax: 5 }],
  ['photo fit Fill', { fit: 'fill' }],
];
for (const [name, settings] of NA10) {
  test(`NA-10: a white photo, ${name}: valid, and nothing leans more than 46°, or 60.1° in the bottom corners`, { timeout: 600000 }, async () => {
    const m = await buildNightlight(plain(300, 400, 255), settings);
    const validation = fullCheck(m);
    assert.ok(validation.pass, String(validation.failed));
    const { above, below } = leans(m);
    assert.ok(above > 44 && above <= 46, `${above}° at z = r_k and above`);
    assert.ok(below > 59.9 && below <= 60.1, `${below}° in the bottom corners`);
    if (name !== 'the defaults') return;
    // Down the column at x = 30 mm: the border, the slope from 78 to 75.8 mm, then the photo's 0.8 mm to z = b.
    const want = (z: number) => (z >= 78 - 1e-9 ? 3 : z >= 75.8 ? 3 - (78 - z) : z >= 7 - 1e-9 ? 0.8 : 3);
    const p = pointsOf(m);
    const relief = new Map<number, number>();
    for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i] - 30) < 1e-4 && p[i + 1] < m.depth - 0.001) relief.set(Math.round(p[i + 2] * 1000), m.depth - p[i + 1]);
    let inMesh = 0;
    for (let j = 0; j <= 400; j++) {
      const z = 80 - j * 0.2;
      assert.ok(Math.abs(m.thickness[j * 301 + 150] - want(z)) <= 0.001, `${m.thickness[j * 301 + 150]} mm at z = ${z}`);
      const t = relief.get(Math.round(z * 1000));
      if (t === undefined) continue;
      inMesh++;
      assert.ok(Math.abs(t - want(z)) <= 0.001, `the mesh is ${t} mm thick at z = ${z}`);
    }
    assert.equal(inMesh, 368 + 1, 'every row above the cut, and the one on the bed');
    // Along the row at z = 40 mm: NL-37's curve from 3 mm at the window's sides, 3.375 and 56.625 mm, to 0.8 mm from 1.5 mm inside them.
    const across = (x: number) => {
      const u = Math.min(1, Math.min(x - 3.375, 56.625 - x) / 1.5);
      return u < 0 ? 3 : 3 + u * u * (3 - 2 * u) * (0.8 - 3);
    };
    assert.deepEqual([across(3.375), across(4.125), across(4.875), across(30)].map((t) => +t.toFixed(6)), [3, 1.9, 0.8, 0.8]);
    for (let i = 0; i <= 300; i++) assert.ok(Math.abs(m.thickness[200 * 301 + i] - across(i * 0.2)) <= 0.001, `${m.thickness[200 * 301 + i]} mm at x = ${i * 0.2}`);
    let seen = 0;
    for (let i = 0; i < p.length; i += 3) {
      if (Math.abs(p[i + 2] - 40) > 1e-4 || p[i] < 1 || p[i] > 59 || p[i + 1] > m.depth - 0.001) continue;
      assert.ok(Math.abs(m.depth - p[i + 1] - across(p[i])) <= 0.001, `the mesh is ${m.depth - p[i + 1]} mm thick at x = ${p[i]}`);
      seen++;
    }
    assert.equal(seen, 291, 'every column from 1 to 59 mm');
  });
}

test('NA-11: the job of NA-01: the panel\'s side edges follow the outline at every grid row, from 4 to 56 mm at the top and from 2.928 to 57.072 mm on the bed', async () => {
  const m = await buildNightlight(plain(300, 400, 128));
  const p = pointsOf(m);
  const lo = new Float64Array(401).fill(Infinity), hi = new Float64Array(401).fill(-Infinity);
  for (let i = 0; i < p.length; i += 3) {
    if (p[i + 1] > m.depth + 1e-4) continue; // the parts behind the panel
    const j = Math.round((80 - p[i + 2]) / 0.2);
    if (Math.abs(80 - j * 0.2 - p[i + 2]) > 1e-4) continue; // the row at the cut
    lo[j] = Math.min(lo[j], p[i]);
    hi[j] = Math.max(hi[j], p[i]);
  }
  for (let j = 0; j <= 400; j++) {
    const l = inset(80 - j * 0.2, 80, 4);
    assert.ok(Math.abs(lo[j] - l) <= 0.001 && Math.abs(hi[j] - (60 - l)) <= 0.001, `row ${j}: from ${lo[j]} to ${hi[j]} mm, for an inset of ${l}`);
  }
  assert.ok(Math.abs(lo[0] - 4) <= 0.001 && Math.abs(hi[0] - 56) <= 0.001, `the top edge, ${lo[0]} to ${hi[0]}`);
  assert.ok(Math.abs(lo[400] - 2.928) <= 0.001 && Math.abs(hi[400] - 57.072) <= 0.001, `the edge on the bed, ${lo[400]} to ${hi[400]}`);
  // The corners' points round the panel are on NL-31's curve and nowhere else: at 30 mm up the sides are straight.
  assert.ok(Math.abs(lo[250]) <= 1e-4 && Math.abs(hi[250] - 60) <= 1e-4);
});

/** P1 on the shade at commit acf7740, at its defaults: the thickness map, with its Thick border, and the samples that took the photo. */
const BEFORE = {
  thickness: '131142f1e0489f12fe291a2caafda3f69068ae583b477bec505c16f82871c0f6',
  inPhoto: 'e5b7e9edda32072e9bdf320f06106a633bf366739db258cec0566991bbb08a90',
  /** The preview's relief points, Print pitch off and on alike: 0.2 mm is already the preview's pitch. */
  previewPoints: 'a3ee371eb9d9664a27f30303520d785edf883ce3e63dc2618c7a1c1ae5edaa77',
  /** A project of the shade at its defaults, but a pitch of 1 mm and STL, with photo P1. */
  project: '53197c3090f414d9a585b21b8a3775578045a1359a58869b57ebee32b3869498',
};

/** The map of acf7740's shade: each photo sample at the photo's own thickness, and the border at 3 mm. */
function mapBefore(image: Rgba8): Float64Array {
  const { samples } = samplesByRule(image, { cornerRadius: 0 });
  const map = Float64Array.from(samples, (w) => w.own);
  assert.equal(sha256(bytesOf(map)), BEFORE.thickness, "acf7740's own map");
  assert.equal(sha256(Uint8Array.from(samples, (w) => (w.photo ? 1 : 0))), BEFORE.inPhoto, 'and the samples that took the photo');
  return map;
}

test('NA-12: photo P1 with square corners, the Thin border and the Thick one: each photo sample is what the soft sides and then the slope make of its thickness before, and every other sample is as before', { timeout: 600000 }, async () => {
  const image = await photoP1();
  const before = mapBefore(image);
  for (const [style, B] of [['thin', 0.8], ['thick', 3]] as const) {
    const m = await buildNightlight(image, { cornerRadius: 0, borderStyle: style });
    assert.ok(fullCheck(m).pass, style);
    assert.equal(sha256(m.inPhoto), BEFORE.inPhoto, style);
    const { x0, x1, z1 } = m.rect;
    let soft = 0, sloped = 0;
    for (let k = 0; k < before.length; k++) {
      const x = ((k % 301) * 60) / 300, z = 80 - (Math.floor(k / 301) * 80) / 400;
      const u = Math.max(0, Math.min(x - x0, x1 - x)) / 1.5;
      const side = u < 1 ? B + u * u * (3 - 2 * u) * (before[k] - B) : before[k];
      const want = !m.inPhoto[k] ? B : Math.max(side, B - (z1 - z));
      assert.ok(Math.abs(m.thickness[k] - want) < 1e-9, `${style}, sample ${k}: ${m.thickness[k]}, not ${want}`);
      if (m.inPhoto[k] && u < 1) soft++;
      if (want > side) sloped++;
    }
    assert.ok(soft > 4000 && (style === 'thick' ? sloped > 1000 : sloped === 0), `${style}: ${soft} samples in the soft sides, ${sloped} in the slope`);
  }
  // NL-26: with square corners the plate still reaches both sides of a panel narrower than the clip.
  const narrow = nightlightSamples(image, { cornerRadius: 0, width: 30, baseDiameter: 40, standoff: 40 });
  assert.deepEqual([narrow.plate.min[0], narrow.plate.max[0]], [0, 30]);
});

/** The corners of what the mesh's triangles have between y = lo and y = hi: their points there, and where their edges cross either end. */
function* slab(m: NightlightModel, lo: number, hi: number): Generator<[number, number]> {
  const p = pointsOf(m), idx = m.mesh.indices;
  for (let t = 0; t < idx.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = 3 * idx[t + e], b = 3 * idx[t + ((e + 1) % 3)];
      if (p[a + 1] >= lo && p[a + 1] <= hi) yield [p[a], p[a + 2]];
      for (const y of [lo, hi]) {
        const f = (y - p[a + 1]) / (p[b + 1] - p[a + 1]);
        if (f > 0 && f < 1) yield [p[a] + f * (p[b] - p[a]), p[a + 2] + f * (p[b + 2] - p[a + 2])];
      }
    }
  }
}

const NA13: [string, Partial<NightlightSettings>][] = [
  ['12 mm at 30 × 30 mm', { cornerRadius: 12, width: 30, height: 30 }],
  ['12 mm at 150 × 150 mm', { cornerRadius: 12, width: 150, height: 150 }],
  ['12 mm at 30 × 80 mm, with a base diameter and a standoff of 40 mm', { cornerRadius: 12, width: 30, height: 80, baseDiameter: 40, standoff: 40 }],
  ["12 mm with clip and web 0.8 mm high, the corners' curve crossing the cut", { cornerRadius: 12, clipHeight: 0.8, webHeight: 0.8 }],
  ['0.1 mm', { cornerRadius: 0.1 }],
];
for (const [name, settings] of NA13) {
  test(`NA-13: corner radius ${name}: valid at pitch 0.2 and 1.5 mm, with nothing behind the panel showing past its outline`, { timeout: 600000 }, async () => {
    for (const pitch of [0.2, 1.5]) {
      const m = await buildNightlight(waves(120, 160), { ...settings, pitch });
      const validation = fullCheck(m);
      assert.ok(validation.pass, `pitch ${pitch}: ${String(validation.failed)}`);
      const { width: W, height: H, cornerRadius: r } = m.settings;
      let seen = 0;
      // The outline is convex, so what lies between a triangle's corners in the slab lies inside it when they do.
      for (const [x, z] of slab(m, m.depth + 0.001, m.depth + 1)) {
        const l = inset(Math.max(0, z), H, r);
        assert.ok(x >= l - 0.001 && x <= W - l + 0.001 && z >= -1e-4 && z <= H, `pitch ${pitch}: (${x}, ${z}) behind the panel, whose side is at ${l}`);
        seen++;
      }
      assert.ok(seen > 8, `${seen} points behind the panel`);
      // NL-29: the round corners change the size in no way.
      for (let a = 0; a < 3; a++) assert.ok(Math.abs(m.size[a] - m.expectedSize[a]) <= 0.01, `pitch ${pitch}, axis ${a}: ${m.size[a]}, not ${m.expectedSize[a]}`);
      assert.ok(Math.abs(m.expectedSize[2] - H) < 1e-9 && m.expectedSize[0] >= W - 1e-9);
      // NL-26: the plate keeps 0.5 mm inside the corners' ends on the bed.
      const e = (Math.sqrt(3) - 1) * r + 0.5;
      const ro = (m.settings.baseDiameter - 0.2) / 2 + m.settings.clipWall;
      assert.ok(Math.abs(m.plate.min[0] - Math.max(e, W / 2 - ro)) < 1e-9 && Math.abs(m.plate.max[0] - Math.min(W - e, W / 2 + ro)) < 1e-9, `the plate runs from ${m.plate.min[0]} to ${m.plate.max[0]}`);
    }
  });
}

/** A closed mesh's volume. */
function volume(mesh: Mesh): number {
  const p = mesh.positions, idx = mesh.indices;
  let v = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [3 * idx[t], 3 * idx[t + 1], 3 * idx[t + 2]];
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}

test('NL-35: lower part A is the outline\'s own solid below the cut, with points along its edges only; with square corners it is BJ-02\'s', () => {
  const photo = plain(30, 40, 128);
  const jobs: [string, Partial<NightlightSettings>][] = [
    ['the defaults', {}],
    ['the curve across the cut', { cornerRadius: 12, clipHeight: 0.8, webHeight: 0.8 }],
    ['a coarse pitch, no grid row between the cut and the bed', { cornerRadius: 3, clipHeight: 0.8, webHeight: 0.8, pitch: 2.5 }],
    ['a grid row within p/4 below the cut', { webHeight: 5.93 }],
    ['a border of its own thickness', { borderThickness: 1.7 }],
    ['square corners', { cornerRadius: 0 }],
  ];
  for (const [name, settings] of jobs) {
    const n = nightlightSamples(photo, settings);
    const { nU, nV, depth: D } = n.panel;
    const { width: W, height: H, pitch, cornerRadius: r } = n.settings;
    const zs = nightlightCut(n.settings);
    const a = lowerPanel(n, zs);
    const grid = Array.from({ length: nV }, (_, j) => H - (j * H) / nV).filter((z) => z < zs - pitch / 4);
    const rows = r > 0 ? [zs, ...grid, 0] : [zs, 0];
    const cells = rows.length - 1;
    assert.equal(a.indices.length / 3, r > 0 ? 8 * nU + 8 * cells - 4 : 2 * nU + 6 * nU + 4, `${name}: triangles`);
    const validation = validate(a, { selfIntersection: checkSelfIntersection });
    assert.ok(validation.pass, `${name}: ${String(validation.failed)}`);
    // Each point lies on one of its two flat faces, in one of the rows, at a column's x or on a side.
    const columns = new Map(rows.map((z) => [z, 0]));
    for (let k = 0; k < a.positions.length; k += 3) {
      const [x, y, z] = a.positions.subarray(k, k + 3);
      assert.ok(y === D - n.borderValue || y === D, `${name}: y ${y}`);
      assert.ok(columns.has(z), `${name}: no row at z = ${z}`);
      columns.set(z, columns.get(z)! + 1);
      const l = inset(z, H, r), i = ((x - l) * nU) / (W - 2 * l);
      assert.ok(Math.abs(i - Math.round(i)) < 1e-6, `${name}: (${x}, ${z}) is at no column`);
      if (z !== zs && z !== 0) assert.ok(Math.abs(x - l) < 1e-9 || Math.abs(x - (W - l)) < 1e-9, `${name}: (${x}, ${z}) is a point inside a face`);
    }
    for (const [z, count] of columns) assert.equal(count, z === zs || z === 0 ? 2 * (nU + 1) : 4, `${name}: points at z = ${z}`);
    // Its volume is the outline's area between the rows, times the border's thickness.
    let area = 0;
    for (let k = 0; k < cells; k++) area += (rows[k] - rows[k + 1]) * (W - inset(rows[k], H, r) - inset(rows[k + 1], H, r));
    assert.ok(Math.abs(volume(a) / (area * n.borderValue) - 1) < 1e-9, `${name}: ${volume(a)} mm³`);
  }
});

test('NA-15: the preview at the defaults before ND-01, Print pitch off and on: each smooth point opposite its relief point, nothing outside the outline, and no groove; with square corners the points as before, but for the soft sides and the slope', { timeout: 600000 }, async () => {
  const image = await photoP1();
  const before = mapBefore(image);
  for (const [mode, divisions] of [['off', PREVIEW_DIVISIONS], ['on', PRINT_DIVISIONS]] as const) {
    const d = previewNightlight(image, BEFORE_ND01, divisions);
    const f = d.smooth!;
    assert.equal(f.kind, 'plane');
    assert.ok(Math.abs(f.y - 3) < 1e-9);
    const rows = f.rows - 1, cols = f.cols - 1;
    for (let j = 0; j <= rows; j++) {
      const z = 80 - (j * 80) / rows, l = inset(z, 80, 6);
      for (let i = 0; i <= cols; i++) {
        const k = 3 * (j * f.cols + i);
        const [sx, sy, sz] = smoothPoint(f, i, j, d.positions);
        const x = l + (i * (60 - 2 * l)) / cols;
        assert.ok(Math.abs(sx - d.positions[k]) <= 1e-4 && sy === f.y && Math.abs(sz - d.positions[k + 2]) <= 1e-4, `Print pitch ${mode}: the smooth point (${i}, ${j})`);
        assert.ok(Math.abs(sx - x) <= 1e-4 && Math.abs(sz - z) <= 1e-4, `Print pitch ${mode}: (${sx}, ${sz}), not (${x}, ${z})`);
      }
    }
    // Every point of the model: the panel's, its edges' on the smooth face, and the plate's, the web's and the clip's behind it.
    for (let k = 0; k < d.positions.length; k += 3) {
      const l = inset(d.positions[k + 2], 80, 6);
      assert.ok(d.positions[k] >= l - 1e-4 && d.positions[k] <= 60 - l + 1e-4, `Print pitch ${mode}: the point (${d.positions[k]}, ${d.positions[k + 2]}) lies outside the outline`);
    }
    // NL-36: the preview leaves the seam groove out: it has as many points and triangles as before.
    assert.ok(seamGroove(nightlightSamples(image, BEFORE_ND01)));
    assert.deepEqual([d.positions.length / 3, d.indices.length / 3], [122_813, 243_156]);
    // Square corners.
    const square = previewNightlight(image, { ...BEFORE_ND01, cornerRadius: 0 }, divisions);
    const s = square.smooth!;
    const { samples } = samplesByRule(image, { ...BEFORE_ND01, cornerRadius: 0 });
    const points = square.positions.slice(0, 3 * square.samples);
    let changed = 0, far = 0;
    for (let k = 0; k < square.samples; k++) {
      if (samples[k].soft || samples[k].sloped) {
        changed++;
        points[3 * k + 1] = 3 - before[k];
      }
      const i = k % s.cols, j = Math.floor(k / s.cols);
      const p = smoothPoint(s, i, j, square.positions);
      far = Math.max(far, Math.hypot(p[0] - (i * 60) / 300, p[1] - 3, p[2] - (80 - (j * 80) / 400)));
    }
    assert.ok(changed > 5000 && changed < 15_000, `${changed} samples in the soft sides and the slope`);
    assert.equal(sha256(bytesOf(points)), BEFORE.previewPoints, `Print pitch ${mode}: every other relief point is where it was`);
    assert.ok(far <= 1e-4, `Print pitch ${mode}: the smooth points are within ${far} mm of where they were`);
  }
});

test('NA-21: the job of NA-01: the groove in both side edges, 0.6 mm deep and 1 mm wide, from 6.6 to 79 mm up; none with a border under 2 mm thick or wide', { timeout: 600000 }, async () => {
  const m = await buildNightlight(plain(300, 400, 128));
  assert.ok(fullCheck(m).pass);
  const p = pointsOf(m), D = m.depth;
  const at = (x: number, y: number, z: number) => {
    for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i] - x) <= 0.001 && Math.abs(p[i + 1] - y) <= 0.001 && Math.abs(p[i + 2] - z) <= 0.001) return true;
    return false;
  };
  for (const [x, inner] of [[0, 0.6], [60, 59.4]]) {
    assert.ok(at(inner, D - 1.5, 40) && at(x, D - 2, 40) && at(x, D - 1, 40), `the groove at x = ${x}`);
    assert.ok(at(x, D - 3, 40) && at(x, D, 40), `the edge's front and back at x = ${x}`);
    // It closes at 6.6 and 79 mm up, in one point in the middle of the edge, on the outline there.
    for (const z of [6.6, 79]) {
      const l = inset(z, 80, 4);
      assert.ok(at(x === 0 ? l : 60 - l, D - 1.5, z) && !at(x === 0 ? l : 60 - l, D - 2, z), `it closes at z = ${z}`);
    }
  }
  // The points between the front and the back of the side edges are the groove's, and no others.
  let lo = Infinity, hi = -Infinity, deepest = 0, points = 0;
  for (let i = 0; i < p.length; i += 3) {
    const l = inset(Math.max(0, p[i + 2]), 80, 4), side = Math.min(p[i] - l, 60 - l - p[i]);
    if (side > 0.7 || p[i + 1] < D - 2.9 || p[i + 1] > D - 0.1 || p[i + 2] < 0.001) continue;
    lo = Math.min(lo, p[i + 2]);
    hi = Math.max(hi, p[i + 2]);
    deepest = Math.max(deepest, side);
    points++;
  }
  assert.ok(Math.abs(lo - 6.6) <= 0.001 && Math.abs(hi - 79) <= 0.001 && Math.abs(deepest - 0.6) <= 0.001, `from ${lo} to ${hi} mm, ${deepest} mm deep`);
  assert.equal(points, 2 * (3 * 361 + 2), '361 rows on each side, and the two where it closes');
  // Its depth follows NL-38 row by row: 0.2 and 0.4 mm in the first two rows at either end.
  const g = seamGroove(nightlightSamples(plain(30, 40, 128)))!;
  assert.deepEqual([g.first, g.depths.length, g.y], [6, 361, 1.5]);
  for (const [q, depth] of g.depths.entries()) assert.ok(Math.abs(depth - Math.min(0.6, 0.2 * (q + 1), 0.2 * (361 - q))) < 1e-9, `row ${g.first + q}: ${depth} mm`);
  // None where the border is under 2 mm thick or under 2 mm wide; from 2 mm on there is one.
  const none = await buildNightlight(plain(300, 400, 128), { tMax: 1.9 });
  assert.ok(fullCheck(none).pass);
  assert.equal(none.triangles, m.triangles - 2 * (6 * 361 + 4));
  const has = (settings: Partial<NightlightSettings>) => seamGroove(nightlightSamples(plain(30, 40, 128), settings)) !== undefined;
  assert.deepEqual([has({ tMax: 1.9 }), has({ tMax: 2 }), has({ borderStyle: 'thin' }), has({ borderThickness: 1.9 }), has({ borderWidth: 1.9 }), has({ borderWidth: 3 })], [false, true, false, false, false, true]);
});

test('NL-38, NL-39: the groove\'s points come last, the left side\'s from the top row down, then the right side\'s; the panel stays closed, less the groove\'s volume', () => {
  const photo = waves(120, 160);
  const jobs: [string, Partial<NightlightSettings>][] = [
    ['the defaults', {}],
    ['square corners', { cornerRadius: 0 }],
    ['corner radius 12 mm at a pitch of 2.5 mm', { cornerRadius: 12, pitch: 2.5 }],
    ['a thick border of its own', { borderThickness: 4.4, pitch: 0.5 }],
    ['a wide border', { borderWidth: 5, pitch: 0.7 }],
  ];
  for (const [name, settings] of jobs) {
    const n = nightlightSamples(photo, settings);
    const { nU, nV, depth: D, thickness } = n.panel;
    const { width: W, height: H, pitch, borderWidth: wb, cornerRadius: rk } = n.settings;
    const z = (j: number) => H - (j * H) / nV;
    // NL-38, worked out again: the rows, and how deep it is in each.
    const zs = Math.max(n.settings.clipHeight, n.settings.webHeight) + 0.5, b = Math.max(wb, zs + 0.5);
    let lowest = 0;
    while (z(lowest + 1) > zs + pitch / 4) lowest++;
    const depth = (j: number) => (j < 2 || j >= lowest ? 0 : Math.min(0.6, z(j) - b + 0.4, H - wb / 2 - z(j)));
    const rows = Array.from({ length: nV + 1 }, (_, j) => j).filter((j) => depth(j) >= 0.05);
    const ym = D - n.borderValue / 2;
    const expected: number[][] = [];
    for (const right of [false, true]) {
      const x = (j: number, g = 0) => (right ? W - inset(z(j), H, rk) - g : inset(z(j), H, rk) + g);
      expected.push([x(rows[0] - 1), ym, z(rows[0] - 1)]);
      for (const j of rows) for (const [g, y] of [[0, ym - (5 / 6) * depth(j)], [depth(j), ym], [0, ym + (5 / 6) * depth(j)]]) expected.push([x(j, g), y, z(j)]);
      const end = rows[rows.length - 1] + 1;
      expected.push([x(end), ym, z(end)]);
    }
    for (const [part, mesh] of [['upper part B', upperPanel(n, zs)], ['the whole panel', wholePanel(n)]] as const) {
      const last = mesh.positions.subarray(mesh.positions.length - 3 * expected.length);
      for (const [k, want] of expected.entries()) for (let a = 0; a < 3; a++) assert.ok(Math.abs(last[3 * k + a] - want[a]) < 1e-9, `${name}, ${part}: groove point ${k} is at ${last.subarray(3 * k, 3 * k + 3)}, not ${want}`);
    }
    const whole = wholePanel(n);
    const validation = validate(whole, { selfIntersection: checkSelfIntersection });
    assert.ok(validation.pass, `${name}: ${String(validation.failed)}`);
    // Between two rows the groove is a pyramid's frustum: its section at depth g is a triangle of 5/6 · g².
    const dz = H / nV;
    let cut = 0;
    for (let j = rows[0] - 1; j <= rows[rows.length - 1]; j++) {
      const [g, h] = [j, j + 1].map((q) => (rows.includes(q) ? depth(q) : 0));
      cut += 2 * dz * (5 / 18) * (g * g + g * h + h * h);
    }
    const plainPanel = panelMesh(nU, nV, W, H, D, thickness, { inset: (at) => cornerInset(at, H, rk) });
    assert.ok(Math.abs(volume(plainPanel) - volume(whole) - cut) < 1e-6 * cut, `${name}: the groove takes ${volume(plainPanel) - volume(whole)} mm³, not ${cut}`);
    assert.equal(whole.indices.length / 3, plainPanel.indices.length / 3 + 2 * (6 * rows.length + 4));
  }
});

for (const [width, height] of [[60, 80], [150, 150]]) {
  test(`NA-22: the groove with a coarse grid and round corners, ${width} × ${height} mm: valid at pitch 1.5 and 2.5 mm with a corner radius of 0, 6 and 12 mm`, async () => {
    for (const pitch of [1.5, 2.5]) {
      for (const cornerRadius of [0, 6, 12]) {
        const settings = { width, height, pitch, cornerRadius };
        assert.ok(seamGroove(nightlightSamples(waves(120, 160), settings)), JSON.stringify(settings));
        const validation = fullCheck(await buildNightlight(waves(120, 160), settings));
        assert.ok(validation.pass, `${JSON.stringify(settings)}: ${String(validation.failed)}`);
      }
    }
  });
}

async function zipOf(entries: { name: string; data: Uint8Array }[]): Promise<Uint8Array> {
  const sink = new MemorySink();
  const zip = new ZipWriter(sink);
  for (const e of entries) await zip.addBytes(e.name, e.data, 'stored');
  await zip.finish();
  return sink.bytes();
}

test('NA-16: a project saved before the corners were round opens with 6 mm; with 3 it opens with 3, with 13 it is refused; one saved now with 3 mm exports the same bytes as its job', { timeout: 600000 }, async () => {
  const bytes = new Uint8Array(await readFile(P1));
  const image = decodePng(bytes, inflateSync);
  const settings: Record<string, unknown> = {};
  const then = { ...NIGHTLIGHT_DEFAULTS, ...BEFORE_ND01 };
  for (const f of SHAPE_FIELDS.nightlight) settings[f.key] = then[f.key as keyof NightlightSettings];
  const job = (changes: Record<string, unknown>): Project => ({
    shape: 'nightlight',
    settings: { ...settings, pitch: 1, ...changes },
    tone: { tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1, curve: 'linear', polarity: 'positive', profile: GENERIC_WHITE },
    lighting: { lampInPlace: true, lampZ: null, socketShade: 30, backlight: true, level: 5, lampTemperature: 6500, filamentColour: '#ffffff' },
    format: 'stl',
    photo: { file: P1.split('/').pop()!, bytes, width: image.width, height: image.height },
  });
  /** The project with its settings changed, the rest as saved. */
  const edited = async (from: Uint8Array, edit: (shade: Record<string, unknown>) => void): Promise<Uint8Array> => {
    const entries = readStoredZip(from).map((e) => ({ name: e.name, data: e.data }));
    const data = JSON.parse(new TextDecoder().decode(entries[0].data));
    edit(data.nightlight);
    entries[0].data = new TextEncoder().encode(`${JSON.stringify(data, null, 2)}\n`);
    return zipOf(entries);
  };
  const now = await projectBytes(job({}));
  const shade = JSON.parse(new TextDecoder().decode(readStoredZip(now)[0].data));
  assert.equal(shade.lithophun_job, 3, "the file's version stays as it is");
  const keys = Object.keys(shade.nightlight);
  assert.equal(shade.nightlight.corner_radius, 6);
  assert.equal(keys[keys.indexOf('corner_radius') - 1], 'lock', 'corner_radius comes right after lock');
  assert.deepEqual(keys.filter((k) => /slope|soft|groove|seam/.test(k)), [], 'the slope, the soft sides and the groove have no key');
  // The same job as acf7740 saved it: the file without the key, byte for byte.
  const old = await edited(now, (s) => delete s.corner_radius);
  assert.equal(sha256(old), BEFORE.project);
  const opened = await readProject(old);
  assert.deepEqual([opened.settings.cornerRadius, opened.notes], [6, []]);
  assert.deepEqual(opened.settings, (await readProject(now)).settings, 'the rest opens as it was saved');
  assert.equal((await readProject(await edited(old, (s) => (s.corner_radius = 3)))).settings.cornerRadius, 3);
  await assert.rejects(readProject(await edited(old, (s) => (s.corner_radius = 13))), (e: unknown) => e instanceof Refusal && e.rule === 'PJ-16' && /nightlight\.corner_radius \(corner radius\) is 13 mm, outside its range of 0 to 12 mm \(NL-14\)/.test(e.message));
  await assert.rejects(readProject(await edited(old, (s) => (s.corner_radius = null))), (e: unknown) => e instanceof Refusal && /corner_radius \(corner radius\) is null, not a number/.test(e.message));
  // Only this key may be missing.
  await assert.rejects(readProject(await edited(old, (s) => delete s.shoulder)), (e: unknown) => e instanceof Refusal && /is missing the key "shoulder"/.test(e.message));
  // PJ-17: the job with 3 mm, saved and opened, exports what it exported before.
  const three = job({ cornerRadius: 3 });
  const back = await readProject(await projectBytes(three));
  assert.equal(back.settings.cornerRadius, 3);
  const files = async (p: Project) => filesOf(await buildNightlight(image, projectSettings(p) as Partial<NightlightSettings>), 'na16-nightlight');
  const direct = await files(three);
  assert.deepEqual(await files(back), direct);
  assert.notEqual(JSON.stringify(await files(opened)), JSON.stringify(direct), 'and the corner radius counts');
});

test('NL-44: Corner radius is the last setting of the Size tab, under Lock proportions, with no help text; two help texts there are shorter; the Node command takes it', async () => {
  const page = await text('web/index.html');
  const part = (id: string, next: string) => page.slice(page.indexOf(`<div id="${id}">`), page.indexOf(`<div id="${next}">`));
  const size = part('part-nl-size', 'part-nl-clip');
  const order = [...size.matchAll(/<(?:label for="([a-z-]+)-slider">|label class="switch-row"><span>)([^<]+)</g)].map((m) => m[2]);
  assert.deepEqual(order, ['Width', 'Height', 'Lock proportions', 'Corner radius']);
  const hints = (html: string) => [...html.matchAll(/<div class="hint">([^<]*)<\/div>/g)].map((m) => m[1]);
  assert.deepEqual(hints(size), ["Width and height follow the photo's shape."]);
  assert.ok(size.indexOf('class="hint"') < size.indexOf('Corner radius'), 'the hint is Lock proportions\'s');
  assert.equal(hints(part('part-nl-key', 'part-nl-size'))[1], 'The thickness of the clip plate.');
  assert.match(size, /<input id="nl-corner" type="text" inputmode="decimal" value="4" autocomplete="off"><span class="unit">mm<\/span>/);
  assert.match(await text('web/main.ts'), /\n {4}cornerRadius: num\('nl-corner'\),\n/);
  const help = spawnSync('node', ['build/src/cli/lithophun.js', '--help'], { encoding: 'utf8' });
  const lines = (help.stdout + help.stderr).split('\n').map((l) => l.trim());
  const at = lines.findIndex((l) => l.startsWith('--corner-radius MM'));
  assert.ok(at > 0 && lines[at - 1].startsWith('--lock ') && /0 to 12, default 4\)/.test(lines[at]), lines[at]);
});

test('NL-47: the gallery\'s two drawings of the shade show round corners, on the panel and on the picture', async () => {
  for (const name of ['nightlight-off', 'nightlight-on']) {
    const svg = await text(`web/gallery/${name}.svg`);
    const rects = [...svg.matchAll(/<rect [^>]*>/g)].map((m) => m[0]).slice(1); // after the background
    assert.equal(rects.length, name === 'nightlight-on' ? 3 : 2);
    for (const r of rects) assert.match(r, /width="142"/.test(r) ? / rx="14"/ : / rx="6"/, r);
  }
});
