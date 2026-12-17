// Cylinder lamp addendum acceptance tests: CA-01 to CA-09.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { buildCylinder, CYLINDER_DEFAULTS, type CylinderModel, type CylinderSettings } from '../src/cylinder.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportMesh } from '../src/export.js';
import { decodePng, type Rgba8 } from '../src/png.js';
import { MemorySink } from '../src/sink.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';

function image(width: number, height: number, value: (x: number, y: number) => number): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = 4 * (y * width + x);
      data[o] = data[o + 1] = data[o + 2] = value(x, y);
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

const grey = (width = 300, height = 300) => image(width, height, () => 128);
const fullCheck = (m: CylinderModel) => validate(m.mesh, { thickness: m.thickness, tMin: m.settings.tMin, selfIntersection: checkSelfIntersection });

/** Positions before the move to the origin: the cylinder's axis is then x = y = 0. */
function prePoints(m: CylinderModel): Float64Array {
  const p = m.mesh.positions.slice();
  for (let i = 0; i < p.length; i += 3) {
    p[i] += m.offset[0];
    p[i + 1] += m.offset[1];
    p[i + 2] += m.offset[2];
  }
  return p;
}

const polar = (rho: number, phi: number): [number, number] => [rho * Math.sin(phi), -rho * Math.cos(phi)];

function hasVertexNear(p: Float64Array, x: number, y: number, z: number, tol: number): boolean {
  for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i] - x) <= tol && Math.abs(p[i + 1] - y) <= tol && Math.abs(p[i + 2] - z) <= tol) return true;
  return false;
}

/** True when some triangle lying at z ≤ 0.001 covers the point (x, y) in plan. */
function bottomCovers(m: CylinderModel, p: Float64Array, x: number, y: number): boolean {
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

/** Columns of a picture row taken by placed photo k (1-based), as a count. */
function columnsOf(m: CylinderModel, k: number): number {
  const row = Math.floor(m.nV / 2);
  let n = 0;
  for (let i = 0; i < m.nU; i++) if (m.inPhoto[row * m.nU + i] === k) n++;
  return n;
}

const off = { fitter: false } as const;

test('CA-01: repeat 2, 4:3 photo, d 100, H 80: two copies, one divider between, centred on the front', async () => {
  // A left-to-right ramp, so neighbouring samples bracket every value.
  const m = await buildCylinder(image(400, 300, (x) => Math.floor((x * 255) / 399)), { ...off, repeat: 2, diameter: 100, height: 80, borderWidth: 2, divider: 2, fit: 'keep' });
  const [a, b] = m.layouts;
  assert.equal(m.layouts.length, 2);
  const w = (4 / 3) * 76;
  assert.ok(Math.abs(a.s1 - a.s0 - w) < 1e-9 && Math.abs(b.s1 - b.s0 - w) < 1e-9, 'each copy 101.333 mm wide');
  assert.ok(Math.abs(b.s0 - a.s1 - 2) < 1e-9, 'one divider between the copies');
  assert.ok(Math.abs((a.s0 + b.s1) / 2 - m.wrap / 2) < 1e-9, 'the pair is centred on s = C / 2');
  const step = m.wrap / m.nU;
  for (const k of [1, 2]) assert.ok(Math.abs(columnsOf(m, k) * step - w) <= step + 1e-9, `copy ${k} spans ${columnsOf(m, k) * step} mm`);

  // The second copy's columns equal the first's, shifted by the photo width plus the divider, to within one sample.
  const shift = (w + 2) / step;
  const row = Math.floor(m.nV / 2) * m.nU;
  let compared = 0;
  for (let i = 0; i < m.nU; i++) {
    if (m.inPhoto[row + i] !== 2) continue;
    const lo = i - Math.ceil(shift), hi = i - Math.floor(shift);
    if (m.inPhoto[row + lo] !== 1 || m.inPhoto[row + hi] !== 1) continue; // the first copy's edge column
    const t = m.thickness[row + i];
    const t1 = m.thickness[row + lo], t2 = m.thickness[row + hi];
    assert.ok(t >= Math.min(t1, t2) - 0.001 && t <= Math.max(t1, t2) + 0.001, `column ${i}: ${t} not between ${t1} and ${t2}`);
    compared++;
  }
  assert.ok(compared > 400, `${compared} columns compared`);
});

test('CA-02: fit diameter on, repeat 2, 4:3 photo, H 100: d = 82.761 mm, each copy 128 mm', async () => {
  const m = await buildCylinder(grey(400, 300), { ...off, fitDiameter: true, repeat: 2, height: 100, borderWidth: 2, divider: 2 });
  assert.ok(Math.abs(m.settings.diameter - 82.761) <= 0.001, `d = ${m.settings.diameter}`);
  assert.ok(Math.abs(m.settings.diameter - 260 / Math.PI) < 1e-9);
  const step = m.wrap / m.nU;
  for (const [k, l] of m.layouts.entries()) {
    assert.ok(Math.abs(l.s1 - l.s0 - 128) < 1e-9, `copy ${k + 1} layout`);
    assert.ok(Math.abs(columnsOf(m, k + 1) * step - 128) <= step + 1e-9, `copy ${k + 1} spans ${columnsOf(m, k + 1) * step} mm`);
  }
});

test('CA-03: fit diameter on, repeat 1, 3:1 photo, H 80, divider 0: d = 72.575 mm, the photo covers the wrap', async () => {
  const m = await buildCylinder(grey(600, 200), { ...off, fitDiameter: true, repeat: 1, height: 80, borderWidth: 2, divider: 0 });
  assert.ok(Math.abs(m.settings.diameter - 72.575) <= 0.001, `d = ${m.settings.diameter}`);
  assert.equal(columnsOf(m, 1), m.nU, 'every column of a picture row takes the photo');
});

function runCli(args: string[], out: string): string {
  const run = spawnSync('node', ['build/src/cli/lithophun.js', 'cylinder', P1, ...args, '--out', out], { encoding: 'utf8' });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  return run.stdout + run.stderr;
}

async function assertNoFiles(out: string): Promise<void> {
  for (const ext of ['3mf', 'stl']) await assert.rejects(readFile(`${out}/P1-bad-cats-27970984816-cropped-2025-cylinder.${ext}`), Error);
}

test('CA-04 and CA-08: CY-42 and CY-49 refusals name the setting and write no file', async () => {
  // CY-42 in the core, both ways out of range.
  await assert.rejects(buildCylinder(grey(), { ...off, fitDiameter: true, height: 10 }), /CY-42: the fitted diameter 2\.546 mm is outside 20 to 400; the height, the repeat or the photo changes it/);
  await assert.rejects(buildCylinder(grey(600, 200), { ...off, fitDiameter: true, repeat: 2, height: 400 }), /CY-42: the fitted diameter 757\.\d{3} mm/);

  const out = 'build/test-out/ca08';
  await rm(out, { force: true, recursive: true });
  await mkdir(out, { recursive: true });
  // The Node command says each refusal without its rule's ID (page text v1.0, RC-05).
  const cases: [string[], RegExp][] = [
    [['--fit-diameter', '--height', '10'], /Refused\. The fitted diameter 1\.\d{3} mm is outside 20 to 400/],
    [['--border-style', 'thin', '--spoke-width', '20'], /Refused\. Spoke width 20 mm puts the spoke's outer corners at 41\.619 mm, not inside the wall's outer face at 40\.800 mm/],
    [['--hub-hole', '70'], /Refused\. Hub hole diameter 70 mm and hub width 5 mm leave 1\.500 mm of spoke/],
    [['--height', '10', '--fitter-thickness', '10'], /Refused\. Height 10 mm leaves under 1\.6 mm of picture above the 11 mm bottom band/],
  ];
  for (const [args, pattern] of cases) {
    const text = runCli(args, out);
    assert.match(text, pattern);
    assert.match(text, /No file was written/);
    await assertNoFiles(out);
  }
});

let ca05: CylinderModel | null = null;
const ca05Job = async () => (ca05 ??= await buildCylinder(grey(), { diameter: 80, height: 100 }));

test('CA-05: grey photo, d 80, H 100, fitter at its defaults', async () => {
  const m = await ca05Job();
  assert.ok(m.settings.fitter);
  const validation = fullCheck(m);
  assert.ok(validation.pass, String(validation.failed));
  const f = m.fitterGeometry!;
  const { hubHole, hubWidth, fitterThickness: tf, spokeWidth: ws } = CYLINDER_DEFAULTS;
  assert.equal(f.hubInner, hubHole / 2);
  assert.equal(f.hubOuter, hubHole / 2 + hubWidth);
  const p = prePoints(m);
  const seam = -Math.PI;

  // Hub corners at r_h and r_H, within 0.01 mm; outer corners inside a spoke are part of the spoke.
  const inSpoke = (x: number, y: number) =>
    f.spokeAngles.some((phi) => {
      const rho = x * Math.sin(phi) - y * Math.cos(phi);
      const tau = x * Math.cos(phi) + y * Math.sin(phi);
      return rho >= f.hubInner + hubWidth / 2 - 0.01 && rho <= f.spokeEnd + 0.01 && Math.abs(tau) <= ws / 2 + 0.01;
    });
  let outerChecked = 0;
  for (let j = 0; j < 64; j++) {
    const phi = seam + (2 * Math.PI * j) / 64;
    for (const z of [0, tf]) {
      const [xi, yi] = polar(f.hubInner, phi);
      assert.ok(hasVertexNear(p, xi, yi, z, 0.01), `hub inner corner ${j} at z ${z}`);
      const [xo, yo] = polar(f.hubOuter, phi);
      if (inSpoke(xo, yo)) continue;
      assert.ok(hasVertexNear(p, xo, yo, z, 0.01), `hub outer corner ${j} at z ${z}`);
      outerChecked++;
    }
  }
  assert.ok(outerChecked >= 2 * 50, `${outerChecked} outer corners checked`);

  // Three spokes, 120° apart, the first under the seam (pointing to +Y, the back): material along each, none between.
  assert.deepEqual(f.spokeAngles.map((a) => +(((a - seam) * 180) / Math.PI).toFixed(9)), [0, 120, 240]);
  const mid = (f.hubOuter + m.radius) / 2;
  for (const phi of f.spokeAngles) {
    assert.ok(bottomCovers(m, p, ...polar(mid, phi)), `no spoke at ${(phi * 180) / Math.PI}°`);
    assert.ok(!bottomCovers(m, p, ...polar(mid, phi + Math.PI / 3)), `material between spokes at ${(phi * 180) / Math.PI + 60}°`);
  }
  const [x0, y0] = polar(mid, f.spokeAngles[0]);
  assert.ok(Math.abs(x0) < 1e-9 && y0 > 0, 'the first spoke points to the seam at the back (+Y)');

  // Every part reaches z = 0, and nothing lies below it.
  let zMin = Infinity;
  for (let i = 2; i < m.mesh.positions.length; i += 3) zMin = Math.min(zMin, m.mesh.positions[i]);
  assert.ok(zMin >= 0, `lowest point ${zMin}`);
  const between = seam + Math.PI / 3;
  assert.ok(bottomCovers(m, p, ...polar(m.radius + m.borderValue / 2, between)), 'the tube reaches z = 0');
  assert.ok(bottomCovers(m, p, ...polar((f.hubInner + f.hubOuter) / 2, between)), 'the hub reaches z = 0');

  // No point of the fitter lies outside the wall's outer face.
  for (let i = 0; i < p.length; i += 3) {
    if (p[i + 2] <= tf + 0.001) assert.ok(Math.hypot(p[i], p[i + 1]) <= f.outerFace + 0.001, `point at radius ${Math.hypot(p[i], p[i + 1])}`);
  }
});

test('CA-06: CA-05 with inside relief is valid', async () => {
  const m = await buildCylinder(grey(), { diameter: 80, height: 100, reliefSide: 'inside' });
  const validation = fullCheck(m);
  assert.ok(validation.pass, String(validation.failed));
  assert.equal(m.outerDiameter, 80);
  const p = prePoints(m);
  for (let i = 0; i < p.length; i += 3) assert.ok(Math.hypot(p[i], p[i + 1]) <= 40 + 0.001, 'nothing outside the smooth outer face');
});

test('CA-07: P1 with the fitter at its defaults is valid; no sample below z = b takes the photo', async () => {
  const m = await buildCylinder(decodePng(await readFile(P1), inflateSync));
  const validation = fullCheck(m);
  assert.ok(validation.pass, String(validation.failed));
  assert.equal(m.bottomBand, 6); // ND-02's fitter thickness of 5 mm, and 1 mm
  const H = m.settings.height;
  for (let j = 0; j <= m.nV; j++) {
    const z = H - (j * H) / m.nV;
    if (z >= m.bottomBand - 1e-9) continue;
    for (let i = 0; i < m.nU; i++) assert.equal(m.inPhoto[j * m.nU + i], 0, `sample (${i}, ${j}) at z ${z}`);
  }
});

test('CA-09: the job of CA-05 twice gives byte-identical files', async () => {
  const first = await ca05Job();
  const second = await buildCylinder(grey(), { diameter: 80, height: 100 } satisfies Partial<CylinderSettings>);
  const v1 = fullCheck(first);
  const v2 = fullCheck(second);
  for (const format of ['3mf', 'stl'] as const) {
    const runs: Uint8Array[] = [];
    for (const [m, v] of [[first, v1], [second, v2]] as const) {
      const sink = new MemorySink();
      await exportMesh(m.mesh, v, format, 'grey-cylinder', async () => sink);
      runs.push(sink.bytes());
    }
    assert.ok(runs[0].length > 1000);
    assert.deepEqual(runs[0], runs[1], format);
  }
});
