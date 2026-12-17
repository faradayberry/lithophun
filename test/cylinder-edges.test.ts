// How the cylinder's picture meets its border, and the seam grooves in the
// border: CE-01 to CE-08. EA-01 to EA-06; EA-07's band join and lamp tests are
// where they were, and its random run is tools/random-full.mjs; EA-08 is in
// band-join.test.ts (the other shapes' files) and print-guide.test.ts. EA-09
// and EA-10 need a slicer and a browser. The layouts, the soft sides, the slope
// and the grooves are worked out again here from their rules, apart from
// src/cylinder.ts. The figures of "before" were taken from the build at commit
// 9523489, whose cylinder is acf7740's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { buildCylinder, cylinderSamples, CYLINDER_DEFAULTS, type CylinderModel, type CylinderSettings } from '../src/cylinder.js';
import { luminance, resample, toneMapper } from '../src/photo.js';
import { PREVIEW_DIVISIONS, previewCylinder, PRINT_DIVISIONS } from '../src/preview-mesh.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportMesh } from '../src/export.js';
import { MemorySink } from '../src/sink.js';
import { decodePng, type Rgba8 } from '../src/png.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const bytesOf = (a: Float64Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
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

const fullCheck = (m: CylinderModel) => validate(m.mesh, { thickness: m.thickness, tMin: m.settings.tMin, selfIntersection: checkSelfIntersection });

async function filesOf(m: CylinderModel, job: string): Promise<Record<string, string>> {
  const validation = fullCheck(m);
  const out: Record<string, string> = {};
  for (const format of ['3mf', 'stl'] as const) {
    const sink = new MemorySink();
    await exportMesh(m.mesh, validation, format, job, async () => sink);
    out[`${job}.${format}`] = `${sink.bytes().length} ${sha256(sink.bytes())}`;
  }
  return out;
}

/** Every sample of the wall, worked out again from CY-10 to CY-18, CY-40, CY-41, CY-44 and CE-02 to CE-04. `own` is the photo's own thickness. */
function samplesByRule(photo: Rgba8, given: Partial<CylinderSettings>) {
  const s = { ...CYLINDER_DEFAULTS, ...given };
  const { height: H, pitch: p, borderWidth: wb, divider: wd, repeat: m } = s;
  const b = s.fitter ? Math.max(wb, s.fitterThickness + 1) : wb;
  const hp = H - wb - b, w = (photo.width / photo.height) * hp;
  const C = s.fitDiameter ? m * (w + wd) : Math.PI * s.diameter;
  const B = s.borderStyle === 'thick' ? s.borderThickness ?? s.tMax : s.tMin;
  const nU = m === 2 ? 2 * Math.round(C / p / 2) : Math.round(C / p), nV = Math.round(H / p);
  // Where each photo is placed: from s_0, so wide, from z_0 to z_1.
  let width = w, start = (C - m * w - (m - 1) * wd) / 2, straddles = false;
  let z0 = b, z1 = H - wb;
  if (s.fitDiameter || s.fit === 'fill' || start < 0) {
    straddles = true; // CY-16, CY-17, CY-41: a divider across the seam
    width = (C - m * wd) / m;
    start = wd / 2;
    if (!s.fitDiameter && s.fit === 'keep') [z0, z1] = [(b + H - wb - (hp * width) / w) / 2, (b + H - wb + (hp * width) / w) / 2];
  }
  const places = Array.from({ length: m }, (_, k) => [start + k * (width + wd), start + k * (width + wd) + width]);
  const at = (i: number) => (i * C) / nU;
  const owner = Array.from({ length: nU }, (_, i) => places.findIndex(([s0, s1]) => at(i) >= s0 - 1e-9 && at(i) < s1 - 1e-9)); // CY-18
  // CE-04: the groove lines, where the border reaches 1 mm to both sides of one.
  const reach = (line: number) => Math.min(...places.flatMap((place) => place.map((x) => Math.min(Math.abs(x - line), C - Math.abs(x - line))))) >= 1 - 1e-9;
  const deep = B >= 2 && B >= s.tMin + 1.2 - 1e-9;
  const lines = [...(deep && reach(0) ? [0] : []), ...(deep && m === 2 && straddles && reach(C / 2) ? [C / 2] : [])];
  const beside = (i: number) => Math.min(Infinity, ...lines.map((line) => Math.min(Math.abs(at(i) - line), C - Math.abs(at(i) - line))));
  const tone = toneMapper({ brightness: s.brightness, contrast: s.contrast, gamma: s.gamma, curve: s.curve, polarity: s.polarity, tMin: s.tMin, tMax: s.tMax });
  const img = { width: photo.width, height: photo.height, y: luminance(photo) };
  const fu = (photo.width * (C / nU)) / width, fv = (photo.height * (H / nV)) / (z1 - z0);
  const we = Math.min(1.5, width / 4); // CE-02
  const out: { s: number; z: number; own: number; t: number; photo: number; soft: boolean; sloped: boolean; groove: boolean }[] = [];
  for (let j = 0; j <= nV; j++) {
    const z = H - (j * H) / nV;
    const high = z >= z0 - 1e-9 && z <= z1 + 1e-9;
    const g = Math.max(0, Math.min(0.6, z - b + 0.4, H - wb / 2 - z));
    for (let i = 0; i < nU; i++) {
      const k = owner[i];
      if (k < 0 || !high) {
        const t = B - Math.max(0, g - 1.2 * beside(i));
        out.push({ s: at(i), z, own: B, t, photo: 0, soft: false, sloped: false, groove: t < B });
        continue;
      }
      const [s0, s1] = places[k];
      const own = tone(resample(img, (photo.width * (at(i) - s0)) / width, (photo.height * (z1 - z)) / (z1 - z0), fu, fv));
      // CE-02: a side is soft where the next column beyond the photo's own is border.
      const first = owner.indexOf(k), last = owner.lastIndexOf(k);
      const e = Math.min(owner[(first - 1 + nU) % nU] < 0 ? at(i) - s0 : Infinity, owner[(last + 1) % nU] < 0 ? s1 - at(i) : Infinity);
      const u = Math.min(1, Math.max(0, e) / we);
      const side = B + u ** 2 * (3 - 2 * u) * (own - B);
      const slope = z1 >= H - 1e-9 || B <= s.tMin ? -Infinity : B - (z1 - z); // CE-03
      out.push({ s: at(i), z, own, t: Math.max(side, slope), photo: 1 + k, soft: u < 1, sloped: slope > side, groove: false });
    }
  }
  return { nU, nV, C, b, B, z1, places, lines, samples: out };
}

/** ND-02: the cylinder's fitter before 16 December 2026, at which the numbers below were worked out by hand. */
const BEFORE_ND02: Partial<CylinderSettings> = { height: 100, hubHole: 30, fitterThickness: 3 };

test('CE-02 to CE-04: every sample of the wall is as thick as the rules make it, in every layout', () => {
  const wide = waves(200, 150), tall = waves(90, 200), panorama = waves(400, 60), strip = waves(12, 240);
  const all = { soft: true, slope: true };
  const jobs: [string, Rgba8, Partial<CylinderSettings>, { soft: boolean; slope: boolean; lines: number[] }][] = [
    ['the defaults, one photo at its natural size', wide, {}, { ...all, lines: [0] }],
    ['one so wide that it is scaled', panorama, {}, { ...all, lines: [0] }],
    ['Fill', wide, { fit: 'fill' }, { ...all, lines: [0] }],
    ['twice round, the diameter fitted', wide, { repeat: 2, fitDiameter: true }, { ...all, lines: [0, 0.5] }],
    ['twice round, scaled', wide, { repeat: 2 }, { ...all, lines: [0, 0.5] }],
    ['twice round, Fill', tall, { repeat: 2, fit: 'fill' }, { ...all, lines: [0, 0.5] }],
    ['twice round at its natural size, blank wall at the back', tall, { repeat: 2 }, { ...all, lines: [0] }],
    ['no divider, Fill: the photo meets its own other side', wide, { divider: 0, fit: 'fill' }, { soft: false, slope: true, lines: [] }],
    ['no divider, twice round: each photo meets the other', wide, { divider: 0, repeat: 2, fit: 'fill' }, { soft: false, slope: true, lines: [] }],
    ['no divider, twice round at their natural size: they meet each other, and the border', tall, { divider: 0, repeat: 2 }, { ...all, lines: [0] }],
    ['no border width', wide, { borderWidth: 0, fitter: false }, { soft: true, slope: false, lines: [0] }],
    ['the Thin border style', wide, { borderStyle: 'thin' }, { soft: true, slope: false, lines: [] }],
    ['inside relief', wide, { reliefSide: 'inside' }, { ...all, lines: [0] }],
    ['a thicker border of its own', wide, { borderThickness: 4.4 }, { ...all, lines: [0] }],
    ['a wide border', wide, { borderWidth: 9, facingAngle: 40 }, { ...all, lines: [0] }],
    ['a photo under 6 mm wide', strip, {}, { ...all, lines: [0] }],
    ['a divider of 1.9 mm, Fill', wide, { divider: 1.9, fit: 'fill' }, { ...all, lines: [] }],
    ['a border 1.9 mm thick', wide, { tMax: 1.9 }, { ...all, lines: [] }],
    ['a border 1.9 mm thick, and well over t_min', wide, { tMin: 0.5, tMax: 1.9 }, { ...all, lines: [] }],
    ['a border under 1.2 mm thicker than t_min', wide, { tMin: 1.9 }, { ...all, lines: [] }],
    ['a border just 1.2 mm thicker than t_min', wide, { tMin: 1.1, tMax: 2.3 }, { ...all, lines: [0] }],
  ];
  for (const [name, photo, given, expected] of jobs) {
    const job = { pitch: 0.5, ...BEFORE_ND02, ...given };
    const c = cylinderSamples(photo, job);
    const want = samplesByRule(photo, job);
    assert.deepEqual([c.nU, c.nV], [want.nU, want.nV], name);
    assert.deepEqual(c.grooves.map((x) => +(x / want.C).toFixed(9)), expected.lines, `${name}: the groove lines`);
    assert.deepEqual(want.lines.map((x) => +(x / want.C).toFixed(9)), expected.lines, `${name}: the groove lines, by the rule`);
    let soft = 0, sloped = 0, groove = 0;
    for (const [k, v] of want.samples.entries()) {
      assert.equal(c.inPhoto[k], v.photo, `${name}: the sample at s ${v.s}, z ${v.z}`);
      assert.ok(Math.abs(c.thickness[k] - v.t) < 1e-9, `${name}: ${c.thickness[k]} mm at s ${v.s}, z ${v.z}, not ${v.t}`);
      if (v.soft) soft++;
      if (v.sloped) sloped++;
      if (v.groove) groove++;
    }
    assert.deepEqual([soft > 0, sloped > 0, groove > 0], [expected.soft, expected.slope, expected.lines.length > 0], `${name}: ${soft} samples in the soft sides, ${sloped} in the slope, ${groove} in a groove`);
    // CE-05: the smooth face's groove, whose depth does not change with the height.
    for (let i = 0; i < c.nU; i++) {
      const x = (i * want.C) / want.nU;
      const q = Math.min(Infinity, ...want.lines.map((line) => Math.min(Math.abs(x - line), want.C - Math.abs(x - line))));
      assert.ok(Math.abs((c.smoothCut?.[i] ?? 0) - Math.max(0, 0.6 - 1.2 * q)) < 1e-9, `${name}: the smooth face at column ${i}`);
    }
  }
});

const white = plain(400, 300, 255);

const EA01: [string, Partial<CylinderSettings>][] = [
  ['the defaults', {}],
  ['a pitch of 0.4 mm', { pitch: 0.4 }],
  ['inside relief', { reliefSide: 'inside' }],
  ['the fitter off', { fitter: false }],
  ['photo fit Fill', { fit: 'fill' }],
  ['a maximum thickness of 5 mm', { tMax: 5 }],
];
for (const [name, settings] of EA01) {
  test(`EA-01: a white photo, ${name}: valid, and nothing above the bed leans more than 45.1°`, { timeout: 600000 }, async () => {
    const m = await buildCylinder(white, settings);
    const validation = fullCheck(m);
    assert.ok(validation.pass, String(validation.failed));
    const p = m.mesh.positions, idx = m.mesh.indices;
    let steepest = -90;
    for (let t = 0; t < idx.length; t += 3) {
      const [a, b, c] = [3 * idx[t], 3 * idx[t + 1], 3 * idx[t + 2]];
      if (Math.max(p[a + 2], p[b + 2], p[c + 2]) < 1e-4) continue; // on the bed, where the wall and the fitter stand
      const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      steepest = Math.max(steepest, (Math.asin(Math.max(-1, Math.min(1, -n[2] / Math.hypot(n[0], n[1], n[2])))) * 180) / Math.PI);
    }
    assert.ok(steepest > 44.9 && steepest <= 45.1, `${steepest}°`);
  });
}

test('EA-02: the map of the white photo at the defaults, with the fitter before ND-02: the slope down its middle, the soft sides along z = 50 mm, and the groove at s = 0', () => {
  const c = cylinderSamples(white, BEFORE_ND02);
  const { s0, s1 } = c.layouts[0];
  assert.deepEqual([c.nU, c.nV, c.grooves.length], [1257, 500, 1]);
  const at = (i: number, z: number) => c.thickness[Math.round((100 - z) / 0.2) * c.nU + i];
  const near = (t: number, want: number, where: string) => assert.ok(Math.abs(t - want) <= 0.001, `${where}: ${t} mm, not ${want}`);
  const middle = Math.round(((s0 + s1) / 2 / c.wrap) * c.nU);
  for (let j = 0; j <= 500; j++) {
    const z = 100 - j * 0.2;
    near(at(middle, z), z >= 98 - 1e-9 ? 3 : z >= 95.8 ? 3 - (98 - z) : z >= 4 - 1e-9 ? 0.8 : 3, `the photo's middle at z = ${z}`);
    near(at(0, z), 3 - Math.max(0, Math.min(0.6, z - 3.6, 99 - z)), `s = 0 at z = ${z}`);
  }
  for (const [z, t] of [[3.6, 3], [4.2, 2.4], [50, 2.4], [98.4, 2.4], [99, 3]]) near(at(0, z), t, `s = 0 at z = ${z}`);
  let soft = 0;
  for (let i = 5; i < c.nU - 5; i++) {
    const s = (i * c.wrap) / c.nU, u = Math.min(1, Math.min(s - s0, s1 - s) / 1.5);
    near(at(i, 50), u < 0 ? 3 : 3 + u * u * (3 - 2 * u) * (0.8 - 3), `z = 50 mm at s = ${s}`);
    if (u >= 0 && u < 1) soft++;
  }
  assert.equal(soft, 14, 'seven columns at each side');
});

/** The smooth face's radius at height z, column by column from the seam on: the mesh's points there nearest the radius R. */
function ring(m: CylinderModel, z: number): { s: number; radius: number }[] {
  const p = m.mesh.positions, R = m.radius;
  const phiC = (m.settings.facingAngle * Math.PI) / 180;
  const out: { s: number; radius: number }[] = [];
  for (let i = 0; i < p.length; i += 3) {
    if (Math.abs(p[i + 2] + m.offset[2] - z) > 1e-4) continue;
    const x = p[i] + m.offset[0], y = p[i + 1] + m.offset[1], radius = Math.hypot(x, y);
    if (Math.abs(radius - R) > 0.7) continue;
    const turn = (((Math.atan2(x, -y) - phiC + Math.PI) / (2 * Math.PI)) % 1 + 1) % 1;
    out.push({ s: turn * m.wrap, radius });
  }
  return out.sort((a, b) => a.s - b.s);
}

test('EA-03: in the exported mesh the smooth face keeps its radius but at the groove, 0.6 mm deep on its line; as many points and triangles as before', { timeout: 600000 }, async () => {
  /** From the build at 9523489, at the height of then, 100 mm (ND-02), whose top is z = 100: triangles and points. */
  const before = { on: [1_227_590, 613_789], off: [1_264_542, 632_271] };
  const radii = (m: CylinderModel, z: number, inward: 1 | -1) => {
    const points = ring(m, z);
    assert.equal(points.length, m.nU, `z = ${z}: ${points.length} points`);
    for (const { s, radius } of points) {
      const q = Math.min(...m.grooves.map((line) => Math.min(Math.abs(s - line), m.wrap - Math.abs(s - line))));
      const want = m.radius + inward * Math.max(0, 0.6 - 1.2 * q);
      assert.ok(Math.abs(radius - want) <= 0.005, `z = ${z}, s = ${s}: ${radius} mm, not ${want}`);
    }
    return points.map((v) => inward * (v.radius - m.radius));
  };
  const on = await buildCylinder(white, BEFORE_ND02);
  const top = radii(on, 100, 1);
  // At s = 0, and one column, 0.2 mm, to either side. The first point may come out a hair before the seam.
  const deepest = [...top].sort((a, b) => b - a).slice(0, 6).map((v) => +v.toFixed(2));
  assert.deepEqual(deepest, [0.6, 0.36, 0.36, 0.12, 0.12, 0]);
  assert.deepEqual([on.triangles, on.points], before.on);
  const off = await buildCylinder(white, { height: 100, fitter: false });
  radii(off, 100, 1);
  radii(off, 0, 1);
  assert.deepEqual([off.triangles, off.points], before.off);
  // Inside relief: the smooth face is the outer one, and the groove goes inward. Twice round: two grooves.
  radii(await buildCylinder(white, { height: 100, reliefSide: 'inside', fitter: false, pitch: 0.4 }), 100, -1);
  const twice = await buildCylinder(white, { ...BEFORE_ND02, repeat: 2, fitDiameter: true, pitch: 0.4, facingAngle: 25 });
  assert.equal(radii(twice, 100, 1).filter((v) => v > 0.59).length, 2);
  // CY-23: the wall's outer size stays.
  for (const m of [on, off]) assert.equal(m.outerDiameter, 86);
});

test('EA-04: with no border anywhere the files are as before, byte for byte; with a Thin border only the photo\'s sides change, and the smooth face is as before', { timeout: 600000 }, async () => {
  const image = await photoP1();
  const bare = await buildCylinder(image, { height: 100, borderWidth: 0, divider: 0, fit: 'fill', fitter: false });
  assert.deepEqual(await filesOf(bare, 'ea04-cylinder'), {
    'ea04-cylinder.3mf': '13055687 b6f00be54436f1714bcb4485dcd78a6723b7836c52ab102ddb0ab4471f5397c9',
    'ea04-cylinder.stl': '63227184 435eec31b22ffe4204b7765b7220c8fe31cece8e958da89e12e9704c1eaf0f0b',
  });
  const thin = await buildCylinder(image, { ...BEFORE_ND02, borderStyle: 'thin' });
  assert.ok(fullCheck(thin).pass);
  const { s0, s1 } = thin.layout;
  const { samples } = samplesByRule(image, { ...BEFORE_ND02, borderStyle: 'thin' });
  // The map of before: this one, with the photo's own thickness within 1.5 mm of its sides.
  let changed = 0;
  const map = thin.thickness.map((t, k) => {
    const s = ((k % thin.nU) * thin.wrap) / thin.nU;
    if (!thin.inPhoto[k] || Math.min(s - s0, s1 - s) >= 1.5) return t;
    if (t !== samples[k].own) changed++;
    return samples[k].own;
  });
  assert.equal(sha256(bytesOf(map)), '680d18c3cbc4b8d5c4555fd22d378b9056aee5579e5b6685c30f78e18ef15195');
  assert.ok(changed > 5000, `${changed} samples at the photo's sides`);
  assert.deepEqual(thin.grooves, []);
  for (const { s, radius } of ring(thin, 100)) assert.ok(Math.abs(radius - 40) < 1e-6, `the smooth face at s = ${s}: ${radius} mm`);
});

test('EA-05: which jobs have which groove lines; each is valid', { timeout: 600000 }, async () => {
  const jobs: [string, Rgba8, Partial<CylinderSettings>, number[]][] = [
    ['one photo at its natural size', plain(300, 300, 128), {}, [0]],
    ['one so wide that CY-16 scales it', plain(900, 200, 128), {}, [0]],
    ['Fill', white, { fit: 'fill' }, [0]],
    ['twice round with Fit diameter on', white, { repeat: 2, fitDiameter: true }, [0, 0.5]],
    ['twice round at its natural size with blank wall at the back', plain(200, 300, 128), { repeat: 2 }, [0]],
    ['divider 1.9 mm with Fill', white, { divider: 1.9, fit: 'fill' }, []],
    ['maximum thickness 1.9 mm', white, { tMax: 1.9 }, []],
  ];
  for (const [name, photo, settings, lines] of jobs) {
    const m = await buildCylinder(photo, { pitch: 0.5, ...settings });
    const validation = fullCheck(m);
    assert.ok(validation.pass, `${name}: ${String(validation.failed)}`);
    assert.deepEqual(m.grooves.map((x) => +(x / m.wrap).toFixed(9)), lines, name);
    // Both grooves are in the wall itself, half-way up: 0.6 mm deep in each face on the line, and nowhere else. The
    // smooth face has points at its top and bottom only.
    const deep = ring(m, m.settings.height).filter((v) => v.radius - m.radius > 0.3).map((v) => Math.round((v.s / m.wrap) * m.nU) % m.nU);
    assert.deepEqual(deep.sort((a, b) => a - b), lines.map((x) => x * m.nU), name);
    const row = Math.round(m.nV / 2) * m.nU;
    const cut = Array.from({ length: m.nU }, (_, i) => i).filter((i) => m.inPhoto[row + i] === 0 && m.thickness[row + i] < m.borderValue - 0.3);
    assert.deepEqual(cut, lines.map((x) => x * m.nU), name);
  }
});

test('EA-06: twice round with the diameter fitted: the two halves of the map agree, and the preview builds one and draws it twice, with Print pitch on and off', { timeout: 600000 }, async () => {
  const image = await photoP1();
  const job: Partial<CylinderSettings> = { ...BEFORE_ND02, repeat: 2, fitDiameter: true };
  const c = cylinderSamples(image, job);
  const half = c.nU / 2;
  let far = 0;
  for (let k = 0; k < c.thickness.length; k++) if (k % c.nU < half) far = Math.max(far, Math.abs(c.thickness[k] - c.thickness[k + half]));
  assert.ok(far <= 1e-6, `the halves differ by ${far} mm`);
  assert.equal(c.grooves.length, 2);
  for (const [mode, divisions] of [['on', PRINT_DIVISIONS], ['off', PREVIEW_DIVISIONS]] as const) {
    const d = previewCylinder(image, job, divisions);
    assert.ok(d.halfTurn, `Print pitch ${mode}`);
    assert.equal(d.smooth!.cols, half + 1, `Print pitch ${mode}: one half`);
    // CE-07: the relief face's groove shows, and the smooth face stays round.
    const row = Math.round((d.smooth!.rows - 1) / 2) * d.smooth!.cols;
    assert.ok(Math.abs(d.thickness[row] - 2.4) < 1e-6 && Math.abs(d.thickness[row + half] - 2.4) < 1e-6, `Print pitch ${mode}: the grooves at the half's two ends`);
    assert.equal(d.smooth!.r, c.radius);
  }
  // As many points and triangles as 9523489's preview of the same job.
  const on = previewCylinder(image, job, PRINT_DIVISIONS);
  assert.deepEqual([on.positions.length / 3, on.indices.length / 3, on.halfTurn!.count], [243_039, 482_468, 1_445_760]);
});
