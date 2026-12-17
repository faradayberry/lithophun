// Nightlight shade acceptance tests: NA-01 to NA-09. NA-10 to NA-23, for its
// round corners, how its picture meets the border and its seam groove, are in
// nightlight-corners.test.ts and the band join's and the printing guide's tests.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { buildNightlight, clipAngles, clipPoint, derive, NIGHTLIGHT_DEFAULTS, type NightlightModel, type NightlightSettings } from '../src/nightlight.js';
import { Refusal } from '../src/cylinder.js';
import { buildPanel, panelCounts, panelMesh } from '../src/panel.js';
import { checkArea, checkDistinctPoints, checkEdgePairing, checkVolume } from '../src/checks.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportMesh } from '../src/export.js';
import { decodePng, type Rgba8 } from '../src/png.js';
import { MemorySink } from '../src/sink.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';

function grey(width = 300, height = 400, v = 128): Rgba8 {
  const data = new Uint8Array(width * height * 4).fill(v);
  for (let o = 3; o < data.length; o += 4) data[o] = 255;
  return { width, height, data };
}

const fullCheck = (m: NightlightModel) => validate(m.mesh, { thickness: m.thickness, tMin: m.settings.tMin, selfIntersection: checkSelfIntersection });

/** Positions before the move to the origin. */
function prePoints(m: NightlightModel): Float64Array {
  const p = m.mesh.positions.slice();
  for (let i = 0; i < p.length; i += 3) {
    p[i] += m.offset[0];
    p[i + 1] += m.offset[1];
    p[i + 2] += m.offset[2];
  }
  return p;
}

function hasVertexNear(p: Float64Array, x: number, y: number, z: number, tol: number): boolean {
  for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i] - x) <= tol && Math.abs(p[i + 1] - y) <= tol && Math.abs(p[i + 2] - z) <= tol) return true;
  return false;
}

/** True when some triangle lying at z ≤ 0.001 covers the point (x, y) in plan. */
function bottomCovers(m: NightlightModel, p: Float64Array, x: number, y: number): boolean {
  const idx = m.mesh.indices;
  for (let t = 0; t < idx.length; t += 3) {
    const a = 3 * idx[t], b = 3 * idx[t + 1], c = 3 * idx[t + 2];
    if (p[a + 2] > 0.001 || p[b + 2] > 0.001 || p[c + 2] > 0.001) continue;
    const d1 = (p[b] - p[a]) * (y - p[a + 1]) - (p[b + 1] - p[a + 1]) * (x - p[a]);
    const d2 = (p[c] - p[b]) * (y - p[b + 1]) - (p[c + 1] - p[b + 1]) * (x - p[b]);
    const d3 = (p[a] - p[c]) * (y - p[c + 1]) - (p[a + 1] - p[c + 1]) * (x - p[c]);
    if ((d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0)) return true;
  }
  return false;
}

/** In the box's plan, to within 0.001 mm (the kernel stores positions as 32-bit floats). */
const inBox = (x: number, y: number, box: { min: number[]; max: number[] }, tol = 0.001) =>
  x >= box.min[0] - tol && x <= box.max[0] + tol && y >= box.min[1] - tol && y <= box.max[1] + tol;

let defaultsModel: NightlightModel | null = null;
async function defaultsJob(): Promise<NightlightModel> {
  defaultsModel ??= await buildNightlight(grey());
  return defaultsModel;
}

test('panel: the open sheet has the counts of M-18 and passes K-01 to K-04', () => {
  const panel = buildPanel(grey(30, 20), {
    width: 30, height: 20, pitch: 0.5, borderWidth: 2, bottomBand: 2, borderValue: 3, wholePictureArea: false,
    tone: { brightness: 0, contrast: 0, gamma: 1, curve: 'linear', polarity: 'positive', tMin: 0.8, tMax: 3 },
  });
  const mesh = panelMesh(panel.nU, panel.nV, 30, 20, panel.depth, panel.thickness);
  const { triangles, points } = panelCounts(panel.nU, panel.nV);
  assert.equal(mesh.indices.length / 3, triangles);
  assert.equal(mesh.positions.length / 3, points);
  for (const r of [checkEdgePairing(mesh), checkDistinctPoints(mesh), checkVolume(mesh), checkArea(mesh)]) assert.ok(r.pass, `${r.id}: ${r.detail}`);
});

test('NA-01: grey photo at all defaults is valid, and its size is that of NL-29', async () => {
  const m = await defaultsJob();
  const validation = fullCheck(m);
  assert.ok(validation.pass, String(validation.failed));
  const { outerRadius: ro } = derive(m.settings);
  const depth = 3.0 + 20 + ro * Math.cos((60 * Math.PI) / 180); // D + s_c + r_o · cos 60°, at ND-01's standoff and opening angle
  const expected = [60, depth, 80];
  for (let a = 0; a < 3; a++) {
    assert.ok(Math.abs(m.size[a] - expected[a]) <= 0.01, `axis ${a}: ${m.size[a]} vs ${expected[a]}`);
    assert.ok(Math.abs(m.expectedSize[a] - expected[a]) < 1e-9);
  }
});

test('NA-02: clip corners at r_i and r_o, end faces at θ_o/2 and 360° − θ_o/2', async () => {
  const m = await defaultsJob();
  const p = prePoints(m);
  const [cx, cy] = m.axis;
  const { innerRadius: ri, outerRadius: ro } = derive(m.settings);
  const covered = (x: number, y: number) => inBox(x, y, m.plate) || (m.web !== null && inBox(x, y, m.web));
  let checked = 0;
  for (const a of clipAngles(m.settings)) {
    for (const r of [ri, ro]) {
      const [x, y] = clipPoint(cx, cy, r, a);
      if (covered(x, y)) continue; // swallowed by the plate, inside the body
      for (const z of [0, m.settings.clipHeight]) {
        assert.ok(hasVertexNear(p, x, y, z, 0.01), `corner at r ${r}, ψ ${a}°, z ${z}`);
        checked++;
      }
    }
  }
  assert.ok(checked >= 4 * 30, `${checked} corners checked`);
  // End faces: the end corners lie at ψ = 60° and 300°, within 0.01°, at ND-01's opening angle of 120°.
  for (const a of [60, 300]) {
    for (const r of [ri, ro]) {
      const [x, y] = clipPoint(cx, cy, r, a);
      let found = false;
      for (let i = 0; i < p.length; i += 3) {
        if (Math.abs(p[i] - x) > 0.01 || Math.abs(p[i + 1] - y) > 0.01) continue;
        const psi = ((Math.atan2(p[i] - cx, p[i + 1] - cy) * 180) / Math.PI + 360) % 360;
        assert.ok(Math.abs(psi - a) <= 0.01, `end face at ${psi}°, expected ${a}°`);
        found = true;
      }
      assert.ok(found, `end corner at ψ ${a}°, r ${r}`);
    }
  }
  // Nothing reaches into the bore.
  for (let i = 0; i < p.length; i += 3) assert.ok(Math.hypot(p[i] - cx, p[i + 1] - cy) >= ri - 0.01, 'a point lies inside the bore');
});

test('NA-03: panel, plate, web and clip each reach z = 0; nothing lies below', async () => {
  const m = await defaultsJob();
  const p = prePoints(m);
  let zMin = Infinity;
  for (let i = 2; i < m.mesh.positions.length; i += 3) zMin = Math.min(zMin, m.mesh.positions[i]);
  assert.ok(zMin >= 0, `lowest point ${zMin}`);
  const [cx, cy] = m.axis;
  const { innerRadius: ri, outerRadius: ro } = derive(m.settings);
  const D = m.depth;
  const web = m.web!;
  const places: [string, number, number][] = [
    ['panel', 30, D / 2],
    ['plate', m.plate.min[0] + 1, m.plate.max[1] - 1],
    ['web', (web.min[0] + web.max[0]) / 2, (D + web.max[1]) / 2],
    ['clip', cx - (ri + ro) / 2, cy],
  ];
  for (const [name, x, y] of places) assert.ok(bottomCovers(m, p, x, y), `${name} does not reach z = 0 at (${x}, ${y})`);
});

test('NA-04: ring clip is valid, with a closed 64-sided bore of corner radius r_i', async () => {
  const m = await buildNightlight(grey(), { clip: 'ring' });
  const validation = fullCheck(m);
  assert.ok(validation.pass, String(validation.failed));
  const p = prePoints(m);
  const [cx, cy] = m.axis;
  const { innerRadius: ri } = derive(m.settings);
  for (let k = 0; k < 64; k++) {
    const [x, y] = clipPoint(cx, cy, ri, (360 * k) / 64);
    for (const z of [0, m.settings.clipHeight]) assert.ok(hasVertexNear(p, x, y, z, 0.01), `bore corner ${k} at z ${z}`);
  }
  for (let i = 0; i < p.length; i += 3) assert.ok(Math.hypot(p[i] - cx, p[i + 1] - cy) >= ri - 0.01, 'a point lies inside the bore');
});

function runCli(args: string[]): { status: number | null; stdout: string } {
  const run = spawnSync('node', ['build/src/cli/lithophun.js', 'nightlight', P1, ...args], { encoding: 'utf8' });
  return { status: run.status, stdout: run.stdout + run.stderr };
}

test('NA-05: NL-28 refusals, flat orientation and a corner radius outside 0 to 12 mm are refused, naming the setting, with no file written', async () => {
  // NL-28, height: 30 mm less a 13 mm border and a 21 mm bottom band leaves no picture.
  const tooShort: Partial<NightlightSettings> = { height: 30, borderWidth: 13, webHeight: 20 };
  await assert.rejects(buildNightlight(grey(), tooShort), Refusal);
  try {
    await buildNightlight(grey(), tooShort);
  } catch (error) {
    assert.match(String((error as Error).message), /^NL-28: height /);
  }
  const out = 'build/test-out/na05';
  await rm(out, { force: true, recursive: true });
  await mkdir(out, { recursive: true });
  // Without the rules' IDs, as the Node command says them (page text v1.0, RC-05).
  const cases: [string[], RegExp][] = [
    [['--standoff', '14'], /Refused\. Standoff 14 mm is under 15\.4 mm/],
    [['--orientation', 'flat'], /Refused\. Print orientation Flat is refused/],
    [['--corner-radius', '-0.1'], /Refused\. Corner radius -0\.1 is outside 0 to 12/],
    [['--corner-radius', '12.1'], /Refused\. Corner radius 12\.1 is outside 0 to 12/],
  ];
  for (const [args, pattern] of cases) {
    const run = runCli([...args, '--out', out]);
    assert.equal(run.status, 1, run.stdout);
    assert.match(run.stdout, pattern);
    assert.match(run.stdout, /No file was written/);
    for (const ext of ['3mf', 'stl']) {
      await assert.rejects(readFile(`${out}/P1-bad-cats-27970984816-cropped-2025-nightlight.${ext}`), Error);
    }
  }
});

test('NA-06: the same job twice gives byte-identical files', async () => {
  for (const format of ['3mf', 'stl'] as const) {
    const runs: Uint8Array[] = [];
    for (let n = 0; n < 2; n++) {
      const m = await buildNightlight(grey(120, 160, 90));
      const sink = new MemorySink();
      await exportMesh(m.mesh, fullCheck(m), format, 'x-nightlight', async () => sink);
      runs.push(sink.bytes());
    }
    assert.ok(runs[0].length > 1000);
    assert.deepEqual(runs[0], runs[1], format);
  }
});

test('NA-07: P1 at the defaults is valid, and no sample below z = b takes the photo', async () => {
  const m = await buildNightlight(decodePng(await readFile(P1), inflateSync));
  const validation = fullCheck(m);
  assert.ok(validation.pass, String(validation.failed));
  const b = m.derived.bottomBand;
  assert.equal(b, 7);
  const H = m.settings.height;
  let photoSamples = 0;
  for (let j = 0; j <= m.nV; j++) {
    const z = H - (j * H) / m.nV;
    for (let i = 0; i <= m.nU; i++) {
      const k = j * (m.nU + 1) + i;
      photoSamples += m.inPhoto[k];
      if (z < b - 1e-9) assert.equal(m.inPhoto[k], 0, `sample (${i}, ${j}) at z ${z} takes the photo`);
    }
  }
  assert.ok(photoSamples > 50_000);
});

test('NA-08: nothing within r_o + c_s of the axis rises above the clip; the web reaches h_r', async () => {
  const m = await defaultsJob();
  const p = prePoints(m);
  const [cx, cy] = m.axis;
  const { outerRadius: ro } = derive(m.settings);
  const reach = ro + m.settings.shoulder;
  let webTop = 0;
  for (let i = 0; i < p.length; i += 3) {
    if (Math.hypot(p[i] - cx, p[i + 1] - cy) < reach) assert.ok(p[i + 2] <= m.settings.clipHeight + 0.001, `point at z ${p[i + 2]} within ${reach} mm of the axis`);
    // The web's box starts 0.4 mm inside the panel; only its part behind the smooth face counts.
    if (m.web && inBox(p[i], p[i + 1], m.web) && p[i + 1] > m.depth + 0.001) webTop = Math.max(webTop, p[i + 2]);
  }
  assert.ok(Math.abs(webTop - m.settings.webHeight) <= 0.001, `web top ${webTop}`);
});

test('NA-09: with h_r = h_c there is no web, and nothing behind the panel rises above the clip', async () => {
  const settings: Partial<NightlightSettings> = { webHeight: NIGHTLIGHT_DEFAULTS.clipHeight };
  const m = await buildNightlight(grey(), settings);
  assert.equal(m.web, null);
  const validation = fullCheck(m);
  assert.ok(validation.pass, String(validation.failed));
  const p = prePoints(m);
  for (let i = 0; i < p.length; i += 3) {
    if (p[i + 1] > m.depth + 0.001) assert.ok(p[i + 2] <= m.settings.clipHeight + 0.001, `point at y ${p[i + 1]}, z ${p[i + 2]}`);
  }
});
