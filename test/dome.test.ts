// Dome light acceptance tests: DA-01 to DA-15. DA-16 counts
// the dome's jobs of a full random-settings run (tools/random-full.mjs), and
// test/random.test.ts checks DM-79's draws. The presets' DA-17, DA-18, DA-21,
// DA-22, DA-26 and DA-27 are in test/dome-preset.test.ts and
// test/dome-presets-1.test.ts to -5.test.ts, the bulb-lit preview's DA-20 in
// test/preview.test.ts, the placement's DA-24 and DA-25 in
// test/dome-placement.test.ts, the older project files' DA-28 in
// test/dome-projects.test.ts, and version 1.14's slot ends and supports note,
// DA-34, DA-35 and DA-37, in test/dome-slot-ends.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';

import { autoCircle, buildDome, SCREW_BAND, slotsCrossScrews, type DomeModel, type DomeSettings } from '../src/dome.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportMesh } from '../src/export.js';
import type { Rgba8 } from '../src/png.js';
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

type V3 = [number, number, number];
const grey = () => image(200, 200, () => 128);
const fullCheck = (m: DomeModel) => validate(m.mesh, { thickness: m.thickness, tMin: m.settings.tMin, selfIntersection: checkSelfIntersection });

/** A point of the exported mesh in the hanging frame of DM-30: centre at the origin, neck up. */
function hanging(m: DomeModel, k: number): V3 {
  const p = m.mesh.positions;
  return [p[3 * k] - m.centre[0], m.centre[1] - p[3 * k + 1], m.centre[2] - p[3 * k + 2]];
}
const axisRadius = (m: DomeModel, k: number) => Math.hypot(...hanging(m, k).slice(0, 2) as [number, number]);
const centreDistance = (m: DomeModel, k: number) => Math.hypot(...hanging(m, k));

/** The relief row whose angle is closest to θ (radians). */
function rowNear(m: DomeModel, theta: number): number {
  const g = m.geometry;
  return Math.round(((theta - g.reliefStart) * g.nV) / (g.thetaBot - g.reliefStart));
}
const thetaOfRow = (m: DomeModel, j: number) => m.geometry.reliefStart + ((m.geometry.thetaBot - m.geometry.reliefStart) * j) / m.geometry.nV;
const phiOfColumn = (m: DomeModel, i: number) => -Math.PI + (2 * Math.PI * i) / m.geometry.nU;

let da01: DomeModel | null = null;
const da01Job = () => (da01 ??= buildDome(grey()));

test('DA-01: grey photo at all defaults: valid; lip, neck, bore; smooth face on the sphere; one point at each pole', () => {
  const m = da01Job();
  assert.equal(m.settings.ventHole, 0);
  assert.equal(m.settings.neckSlots, 12);
  const validation = fullCheck(m);
  assert.ok(validation.pass, String(validation.failed));
  const n = m.geometry.nU;
  for (const [start, diameter] of [[m.outerRings[0], 83.5], [m.outerRings[2], 77.5], [m.innerRings[0], 73.5]] as const) {
    for (let i = 0; i < n; i++) assert.ok(Math.abs(2 * axisRadius(m, start + i) - diameter) <= 0.01, `ring ${start}: ${2 * axisRadius(m, start + i)} vs ${diameter}`);
  }
  // The smooth face (inner, with outside relief), after the neck's three inner rings and before the pole.
  const R = m.geometry.R;
  const smooth = m.innerRings.slice(3, -1);
  const p = m.mesh.positions;
  for (let r = 0; r < smooth.length; r++) {
    for (let i = 0; i < n; i++) {
      assert.ok(Math.abs(centreDistance(m, smooth[r] + i) - R) <= 0.005, 'smooth point off the sphere');
      if (r + 1 < smooth.length) {
        const a = 3 * (smooth[r] + i), b = 3 * (smooth[r + 1] + i);
        const mid = Math.hypot((p[a] + p[b]) / 2 - m.centre[0], (p[a + 1] + p[b + 1]) / 2 - m.centre[1], (p[a + 2] + p[b + 2]) / 2 - m.centre[2]);
        assert.ok(R - mid <= 0.005, `smooth face sags ${R - mid} mm between rows ${r} and ${r + 1}`);
      }
    }
  }
  assert.ok(m.poles);
  for (const k of [m.poles!.outer, m.poles!.inner]) assert.ok(axisRadius(m, k) < 1e-9, 'pole off the axis');
  const seen = new Set<string>();
  for (let k = 0; k < p.length; k += 3) seen.add(`${p[k].toFixed(6)},${p[k + 1].toFixed(6)},${p[k + 2].toFixed(6)}`);
  assert.equal(seen.size, p.length / 3, 'a point appears twice');
});

test('DA-02: printed upside down: the top of the lip at z = 0, nothing below, the pole the highest point', () => {
  const m = da01Job();
  const p = m.mesh.positions;
  const n = m.geometry.nU;
  let zMin = Infinity, zMax = -Infinity;
  for (let k = 2; k < p.length; k += 3) {
    zMin = Math.min(zMin, p[k]);
    zMax = Math.max(zMax, p[k]);
  }
  assert.ok(zMin >= 0);
  for (const start of [m.outerRings[0], m.innerRings[0]]) for (let i = 0; i < n; i++) assert.ok(Math.abs(p[3 * (start + i) + 2]) < 1e-9, 'lip top not on the bed');
  assert.equal(p[3 * m.poles!.outer + 2], zMax, 'the pole is not the highest point');
  // The print is z_t + R + t at the pole tall: 164.6 mm with this grey photo. DM-60 (dome v1.13): about 166 mm with
  // the pole at full thickness, z_t + ρ_o = 87.69 + 78 = 165.69 mm, since the globe drop of 0 mm (DM-73) gives a
  // 14 mm neck.
  const g = m.geometry;
  const tPole = m.thickness[g.nV * n];
  assert.ok(Math.abs(zMax - (g.zTop + g.R + tPole)) < 1e-6, `printed height ${zMax}`);
  assert.equal(Math.round(g.zTop + g.rhoO), 166);
});

/** DA-03, DA-04: φ_c 0, β 0 and γ 0, which was version 1.6's North up. */
const NORTH_UP: Partial<DomeSettings> = { photoKind: 'map', facingAngle: 0, faceTilt: 0, photoTurn: 0 };

test('DA-03: Map at φ_c 0, β 0 and γ 0, eight stripes: the thickness changes every 45° of longitude; east to the right', () => {
  const map = image(800, 400, (x) => (Math.floor(x / 100) % 2 === 0 ? 0 : 255));
  const m = buildDome(map, NORTH_UP);
  const n = m.geometry.nU;
  const row = rowNear(m, Math.PI / 2) * n;
  const t = (i: number) => m.thickness[row + (((i % n) + n) % n)];
  const mid = (0.8 + 3.0) / 2;
  const crossings: number[] = [];
  for (let i = 0; i < n; i++) if ((t(i) - mid) * (t(i + 1) - mid) <= 0 && t(i) !== t(i + 1)) crossings.push(i + 0.5);
  assert.equal(crossings.length, 8, `crossings at ${crossings}`);
  for (let k = 0; k < 8; k++) {
    const expected = (k * n) / 8;
    assert.ok(crossings.some((c) => Math.min(Math.abs(c - expected), n - Math.abs(c - expected)) <= 1.5), `no change within one column of longitude ${-180 + 45 * k}°`);
  }
  const front = Math.floor(n / 2);
  assert.equal(t(front + 10), 3.0, 'stripe 4 (0° to 45°, black) lies to the viewer\'s right');
  assert.equal(t(front - 10), 0.8);
});

test('DA-04: Map at φ_c 0, β 0 and γ 0, white above the middle row and black below: the change is at θ = 90°', () => {
  const map = image(800, 400, (_x, y) => (y < 200 ? 255 : 0));
  const m = buildDome(map, NORTH_UP);
  const n = m.geometry.nU;
  const mid = (0.8 + 3.0) / 2;
  const dTheta = (m.geometry.thetaBot - m.geometry.reliefStart) / m.geometry.nV;
  for (const col of [0, 400, 1000]) {
    let found = -1;
    for (let j = 0; j < m.geometry.nV; j++) {
      const a = m.thickness[j * n + col], b = m.thickness[(j + 1) * n + col];
      if (m.inPhoto[j * n + col] && m.inPhoto[(j + 1) * n + col] && (a - mid) * (b - mid) <= 0 && a !== b) found = j;
    }
    assert.ok(found >= 0, `no change in column ${col}`);
    const theta = (thetaOfRow(m, found) + thetaOfRow(m, found + 1)) / 2;
    assert.ok(Math.abs(theta - Math.PI / 2) <= dTheta, `change at ${(theta * 180) / Math.PI}° in column ${col}`);
  }
});

test('DA-05: Disc, Half, face tilt 0, photo turn 0: the white half is on the viewer\'s right; Repeat fills the back', () => {
  const disc = image(200, 200, (x) => (x < 100 ? 0 : 255));
  const manual: Partial<DomeSettings> = { discLayout: 'half', faceTilt: 0, photoTurn: 0, discCircle: 'manual', circleX: 0.5, circleY: 0.5, circleRadius: 0.5 };
  const border = buildDome(disc, { ...manual, back: 'border' });
  const n = border.geometry.nU;
  const row = rowNear(border, Math.PI / 2) * n;
  const front = Math.floor(n / 2);
  const step = Math.round(n / 12); // 30°
  assert.equal(border.thickness[row + front + step], 0.8, 'front right (+X) should be white, thin');
  assert.equal(border.thickness[row + front - step], 3.0, 'front left should be black, thick');
  assert.equal(border.inPhoto[row + 0], 0, 'with Back = Border the back takes the border value');
  const repeat = buildDome(disc, manual); // Back = Repeat, the v1.1 default
  assert.equal(repeat.settings.back, 'repeat');
  assert.equal(repeat.inPhoto[row + 0], 1, 'with Back = Repeat the back carries the disc');
});

test('DA-06: Disc, Wrap, face tilt 90, black centre to white edge: rows agree; thickest at the pole, thinnest at θ_top', () => {
  const r = 200;
  const disc = image(401, 401, (x, y) => {
    const d = Math.hypot(x + 0.5 - 200.5, y + 0.5 - 200.5);
    return d <= r ? Math.round((255 * d) / r) : 255;
  });
  const m = buildDome(disc, { discLayout: 'wrap' });
  const n = m.geometry.nU;
  const rows: { j: number; mean: number }[] = [];
  for (let j = 0; j <= m.geometry.nV; j++) {
    if (!m.inPhoto[j * n]) continue;
    let lo = Infinity, hi = -Infinity, sum = 0;
    for (let i = 0; i < n; i++) {
      const t = m.thickness[j * n + i];
      lo = Math.min(lo, t);
      hi = Math.max(hi, t);
      sum += t;
    }
    assert.ok(hi - lo <= 0.02, `row ${j}: thicknesses spread ${hi - lo} mm`);
    rows.push({ j, mean: sum / n });
  }
  const thickest = rows.reduce((a, b) => (b.mean > a.mean ? b : a));
  const thinnest = rows.reduce((a, b) => (b.mean < a.mean ? b : a));
  assert.equal(thickest.j, m.geometry.nV, 'the thickest row is at the pole');
  assert.equal(thinnest.j, rows[0].j, 'the thinnest photo row is at θ_top');
});

test('DA-07: Auto circle finds a grey disc on black within one pixel', () => {
  const [cx, cy, r] = [170.25, 90.75, 55];
  const img = image(300, 200, (x, y) => (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r ? 128 : 0));
  const found = autoCircle(img);
  assert.ok(Math.abs(found.cx - cx) <= 1 && Math.abs(found.cy - cy) <= 1 && Math.abs(found.r - r) <= 1, JSON.stringify(found));
});

test('DA-08: inside relief, and a 30 mm vent hole: valid; with the hole the cap band is full thickness', () => {
  const inside = buildDome(grey(), { reliefSide: 'inside' });
  const v1 = fullCheck(inside);
  assert.ok(v1.pass, String(v1.failed));
  const vented = buildDome(grey(), { ventHole: 30 });
  const v2 = fullCheck(vented);
  assert.ok(v2.pass, String(v2.failed));
  const g = vented.geometry;
  const n = g.nU;
  let capRows = 0;
  for (let j = 0; j <= g.nV; j++) {
    if (thetaOfRow(vented, j) <= g.thetaEnd + 1e-9) continue;
    capRows++;
    for (let i = 0; i < n; i++) assert.equal(vented.thickness[j * n + i], g.te, `cap band row ${j} is not full thickness`);
  }
  assert.ok(capRows > 10, `${capRows} cap band rows`);
});

test('DA-09: each refusal of DM-27 and DM-39 names the setting, and no file is written', async () => {
  // A small holder needs a small bulb: a 45 mm holder has a 33.5 mm bore (DM-77).
  const small = { sphereDiameter: 60, holderSize: 45, bulbDiameter: 30 };
  await assert.rejects(Promise.resolve().then(() => buildDome(grey(), { ...small, reliefSide: 'inside', tMax: 20 })), /DM-39: relief side Inside leaves 10\.00 mm/);
  // The Node command says each refusal without its rule's ID (page text v1.0, RC-05); the core's messages keep it.
  await refusedByCli('da09', [
    // Since dome v1.12 the slots may take the whole neck (DM-24, DM-26), so a short neck no longer refuses them; a slot
    // under 3 mm tall is refused, naming slots to (DM-102, DM-27; DA-32).
    [['--slots-from', '14', '--slots-to', '16'], /Refused\. Slots to 16 mm is under 17 mm: a slot must be at least 3 mm tall/],
    [['--slot-width', '1.5', '--pitch', '2.5'], /Refused\. Slot width 1\.5 mm takes 1 column of the neck at this pitch/],
    [['--holder', '45', '--bulb-diameter', '30', '--slots', '24', '--slot-width', '6'], /Refused\. Neck slots 24 of width 6 mm leave -1\.09 mm of solid neck/],
    [['--sphere', '60'], /Refused\. Holder size 85 mm gives a 77\.5 mm neck/],
    [['--sphere', '100', '--vent', '60'], /Refused\. Vent hole diameter 60 mm is over half the sphere's radius/],
    [['--sphere', '60', '--holder', '45', '--bulb-diameter', '30', '--border-width', '30', '--vent', '30', '--cap-band', '30', '--pitch', '1'], /Refused\. The photo area is \d relief rows tall, under 8/],
  ]);
});

/** Each job, run by the Node command, is refused with its message, and no file is written. */
async function refusedByCli(name: string, cases: [string[], RegExp][]): Promise<void> {
  const out = `build/test-out/${name}`;
  await rm(out, { force: true, recursive: true });
  await mkdir(out, { recursive: true });
  for (const [args, pattern] of cases) {
    const run = spawnSync('node', ['build/src/cli/lithophun.js', 'dome', P1, ...args, '--out', out], { encoding: 'utf8' });
    const text = run.stdout + run.stderr;
    assert.equal(run.status, 1, text);
    assert.match(text, pattern);
    assert.match(text, /No file was written/);
    for (const ext of ['3mf', 'stl']) await assert.rejects(readFile(`${out}/P1-bad-cats-27970984816-cropped-2025-dome.${ext}`), Error);
  }
}

test('DA-10: the job of DA-01 twice gives byte-identical files', async () => {
  const first = da01Job();
  const second = buildDome(grey());
  const v1 = fullCheck(first);
  const v2 = fullCheck(second);
  for (const format of ['3mf', 'stl'] as const) {
    const runs: Uint8Array[] = [];
    for (const [m, v] of [[first, v1], [second, v2]] as const) {
      const sink = new MemorySink();
      await exportMesh(m.mesh, v, format, 'grey-dome', async () => sink);
      runs.push(sink.bytes());
    }
    assert.ok(runs[0].length > 1000);
    assert.deepEqual(runs[0], runs[1], format);
  }
});

test('DA-11: Map at the defaults, φ_c 0, β 90 and γ 0: a spot at latitude 0°, longitude 0° on the pole; one at latitude 30° toward the front', () => {
  const unit = (lat: number, lon: number): V3 => {
    const a = (lat * Math.PI) / 180, b = (lon * Math.PI) / 180;
    return [Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a)];
  };
  const spots = [unit(0, 0), unit(30, 0)];
  const cos5 = Math.cos((5 * Math.PI) / 180);
  const map = image(720, 360, (x, y) => {
    const p = unit(90 - (y + 0.5) / 2, -180 + (x + 0.5) / 2);
    return spots.some((s) => p[0] * s[0] + p[1] * s[1] + p[2] * s[2] >= cos5) ? 0 : 255;
  });
  const m = buildDome(map, { photoKind: 'map' });
  assert.deepEqual([m.settings.facingAngle, m.settings.faceTilt, m.settings.photoTurn], [0, 90, 0], 'the default placement');
  const g = m.geometry;
  const n = g.nU;
  const dTheta = (g.thetaBot - g.reliefStart) / g.nV;
  // The thickness-weighted centre of each spot, with area weights sin θ.
  const centre = (inside: (theta: number, phi: number) => boolean) => {
    const sum: V3 = [0, 0, 0];
    for (let j = 0; j <= g.nV; j++) {
      const theta = thetaOfRow(m, j);
      for (let i = 0; i < n; i++) {
        const phi = phiOfColumn(m, i);
        if (!inside(theta, phi)) continue;
        const w = Math.max(0, m.thickness[j * n + i] - 0.8) * Math.max(Math.sin(theta), 1e-6);
        sum[0] += w * Math.sin(theta) * Math.sin(phi);
        sum[1] += w * -Math.sin(theta) * Math.cos(phi);
        sum[2] += w * Math.cos(theta);
      }
    }
    const l = Math.hypot(...sum);
    const d: V3 = [sum[0] / l, sum[1] / l, sum[2] / l];
    return { theta: Math.acos(d[2]), phi: Math.atan2(d[0], -d[1]) };
  };
  const first = centre((theta) => theta > (165 * Math.PI) / 180);
  assert.ok(Math.PI - first.theta <= dTheta, `the first spot is ${(((Math.PI - first.theta) * 180) / Math.PI).toFixed(3)}° from the pole`);
  // Toward the front, φ = 0: the photo's top, latitude 30° north, points there at γ 0 (DM-09).
  const second = centre((theta, phi) => Math.abs(theta - (150 * Math.PI) / 180) < (12 * Math.PI) / 180 && Math.abs(phi) < (20 * Math.PI) / 180);
  assert.ok(Math.abs(Math.PI - second.theta - Math.PI / 6) <= dTheta, `the second spot is ${(((Math.PI - second.theta) * 180) / Math.PI).toFixed(3)}° from the pole`);
  assert.ok(Math.abs(second.phi) <= (2 * Math.PI) / n, `the second spot is at φ = ${((second.phi * 180) / Math.PI).toFixed(3)}°, not toward the front`);
});

/**
 * DM-38 v1.14, worked out here: φ_v, each slot's column line nearest the middle of its first and last, the smaller
 * angle of two equally near; and each column's rise in the rings at z_a, (d_n / 2) · Δ on a slot's column lines.
 */
function veeOf(m: DomeModel): { points: number[]; rise: Float64Array } {
  const g = m.geometry;
  const rise = new Float64Array(g.nU);
  const points = g.slots.map(({ first, last }) => {
    const middle = (phiOfColumn(m, first) + phiOfColumn(m, last)) / 2;
    let point = first;
    for (let i = first; i <= last; i++) if (Math.abs(phiOfColumn(m, i) - middle) < Math.abs(phiOfColumn(m, point) - middle) - 1e-12) point = i;
    for (let i = first; i <= last; i++) rise[i] = (g.neck / 2) * Math.abs(phiOfColumn(m, i) - phiOfColumn(m, point));
    return point;
  });
  return { points, rise };
}

/** Each slot's width at the neck's outer face: between its first and last column lines, on ring o3. */
function slotWidths(m: DomeModel): { first: number; last: number; width: number }[] {
  const o3 = m.outerRings[3];
  return m.geometry.slots.map(({ first, last }) => {
    const a = hanging(m, o3 + first), b = hanging(m, o3 + last);
    return { first, last, width: Math.hypot(a[0] - b[0], a[1] - b[1]) };
  });
}

test('DA-12: the slots: 12 holes through the neck from z_a to z_b, as wide as their whole columns, each ending at z_a in a V (v1.14); since dome v1.12 the whole neck, across the screw band', () => {
  const m = da01Job();
  const g = m.geometry;
  const s = m.settings;
  assert.equal(g.slots.length, 12);
  // DM-26 since v1.12: from the lip's bottom down to 2 mm above the joint. DA-12's "no slot reaches the screw band"
  // no longer holds at the defaults: DM-24 lets the slots cross it, and DM-103's note then shows.
  assert.ok(Math.abs(g.zA - (g.zJoint + 2)) < 1e-9 && Math.abs(g.zB - (g.zTop - g.lipHeight)) < 1e-9);
  assert.ok(g.slotsAtLip && g.zB > g.zTop - g.lipHeight - SCREW_BAND && slotsCrossScrews(s), 'the slots cross the screw band');
  const [o3, o4] = [m.outerRings[3], m.outerRings[4]];
  const [i1, i2] = [m.innerRings[1], m.innerRings[2]];
  // DM-26, worked out here: slot k takes the whole columns within w_s / d_n radians of its centre.
  for (let k = 0; k < 12; k++) {
    const centre = -Math.PI + ((k + 0.5) * 2 * Math.PI) / 12;
    const taken: number[] = [];
    for (let i = 0; i < g.nU; i++) {
      const d = Math.abs(phiOfColumn(m, i) - centre);
      if (Math.min(d, 2 * Math.PI - d) <= s.slotWidth / g.neck + 1e-12) taken.push(i);
    }
    assert.deepEqual({ first: g.slots[k].first, last: g.slots[k].last }, { first: taken[0], last: taken[taken.length - 1] }, `slot ${k}`);
  }
  for (const { first, last } of g.slots) {
    for (const col of [first, last]) {
      for (const [ring, z] of [[o3, g.zB], [i1, g.zB]] as const) assert.ok(Math.abs(hanging(m, ring + col)[2] - z) <= 0.01, 'slot top at the wrong height');
    }
  }
  // DM-38 v1.14: the hole ends at z_a in a V, at z_a + (d_n / 2) · Δ on each of the slot's column lines and at z_a on
  // φ_v, outside and in; the rings at z_a are where they were everywhere else.
  const vee = veeOf(m);
  g.slots.forEach(({ first, last }, k) => {
    assert.ok(first < vee.points[k] && vee.points[k] < last, `slot ${k}: φ_v inside the slot`);
    for (let col = first; col <= last; col++) {
      for (const ring of [o4, i2]) {
        const z = hanging(m, ring + col)[2];
        assert.ok(Math.abs(z - (g.zA + vee.rise[col])) <= 0.01, `slot ${k}, column ${col}: the V at ${z - g.zA} mm above z_a, not ${vee.rise[col]}`);
      }
    }
    assert.ok(Math.abs(hanging(m, o4 + vee.points[k])[2] - g.zA) <= 0.01 && Math.abs(hanging(m, i2 + vee.points[k])[2] - g.zA) <= 0.01, `slot ${k}: the V's point at z_a`);
  });
  for (let col = 0; col < g.nU; col++) {
    if (vee.rise[col] > 0) continue;
    for (const ring of [o4, i2]) assert.ok(Math.abs(hanging(m, ring + col)[2] - g.zA) <= 0.01, `column ${col} off the slots: at z_a`);
  }
  // As wide as its whole columns: the hole runs from its first column line to its last, at the radius of the neck.
  // So it is at most w_s, and narrower by less than two column spacings at the neck's outer face, 2 · π · d_n / n_u in all.
  const step = (2 * Math.PI) / g.nU;
  const twoSpacings = (2 * Math.PI * g.neck) / g.nU;
  assert.ok(Math.abs(twoSpacings - 0.31) < 0.005, `two column spacings ${twoSpacings} mm`);
  for (const { first, last, width } of slotWidths(m)) {
    const columns = 2 * (g.neck / 2) * Math.sin(((last - first) * step) / 2);
    assert.ok(Math.abs(width - columns) <= 0.01, `slot ${first}-${last} is ${width.toFixed(3)} mm wide, its columns ${columns.toFixed(3)} mm`);
    assert.ok(width <= s.slotWidth + 1e-9, `slot ${first}-${last} is ${width.toFixed(3)} mm wide, over w_s`);
    assert.ok(s.slotWidth - width < twoSpacings, `slot ${first}-${last} is ${width.toFixed(3)} mm wide, ${(s.slotWidth - width).toFixed(3)} mm under w_s`);
  }
  // No point of the neck inside a slot: between its column lines, above its V and below z_b.
  const inside = (phi: number, z: number) =>
    g.slots.some(({ first, last }, k) => {
      if (!(phi > phiOfColumn(m, first) + 1e-6 && phi < phiOfColumn(m, last) - 1e-6)) return false;
      const veeAt = g.zA + (g.neck / 2) * Math.abs(phi - phiOfColumn(m, vee.points[k]));
      return z > veeAt + 0.01 && z < g.zB - 0.01;
    });
  const near: number[] = [];
  for (let k = 0; k < m.points; k++) {
    const [x, y, z] = hanging(m, k);
    const r = Math.hypot(x, y);
    if (z < g.zA - 1 || z > g.zB + 1 || r < g.bore / 2 - 1 || r > g.neck / 2 + 1) continue;
    near.push(k);
    assert.ok(!inside(Math.atan2(x, -y), z), `point ${k} lies inside a slot`);
  }
  assert.ok(near.length > 0);
  // Each slot is a hole: a ray out from the axis through its middle meets no triangle of the wall.
  const idx = m.mesh.indices;
  const tris: number[] = [];
  const nearSet = new Set(near);
  for (let t = 0; t < idx.length; t += 3) if (nearSet.has(idx[t]) || nearSet.has(idx[t + 1]) || nearSet.has(idx[t + 2])) tris.push(t);
  const hits = (origin: V3, dir: V3) => {
    for (const t of tris) {
      const A = hanging(m, idx[t]), B = hanging(m, idx[t + 1]), C = hanging(m, idx[t + 2]);
      const e1: V3 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
      const e2: V3 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      const p: V3 = [dir[1] * e2[2] - dir[2] * e2[1], dir[2] * e2[0] - dir[0] * e2[2], dir[0] * e2[1] - dir[1] * e2[0]];
      const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
      if (Math.abs(det) < 1e-12) continue;
      const s0: V3 = [origin[0] - A[0], origin[1] - A[1], origin[2] - A[2]];
      const u = (s0[0] * p[0] + s0[1] * p[1] + s0[2] * p[2]) / det;
      if (u < 0 || u > 1) continue;
      const q: V3 = [s0[1] * e1[2] - s0[2] * e1[1], s0[2] * e1[0] - s0[0] * e1[2], s0[0] * e1[1] - s0[1] * e1[0]];
      const v = (dir[0] * q[0] + dir[1] * q[1] + dir[2] * q[2]) / det;
      if (v < 0 || u + v > 1) continue;
      const dist = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
      if (dist > 0) return true;
    }
    return false;
  };
  const zMid = (g.zA + g.zB) / 2;
  for (const { first, last } of g.slots) {
    const phi = (phiOfColumn(m, first) + phiOfColumn(m, last)) / 2;
    const dir: V3 = [Math.sin(phi), -Math.cos(phi), 0];
    const start: V3 = [dir[0] * (g.bore / 2 - 2), dir[1] * (g.bore / 2 - 2), zMid];
    assert.ok(!hits(start, dir), `slot at ${((phi * 180) / Math.PI).toFixed(1)}° is not open through the wall`);
  }
  // And a ray through a rib between slots does meet the wall.
  const rib = (phiOfColumn(m, g.slots[0].last) + phiOfColumn(m, g.slots[1].first)) / 2;
  const ribDir: V3 = [Math.sin(rib), -Math.cos(rib), 0];
  assert.ok(hits([ribDir[0] * (g.bore / 2 - 2), ribDir[1] * (g.bore / 2 - 2), zMid], ribDir), 'a rib should be solid');
});

test('DA-13: the mount: lip 83.5, neck 77.5 and bore 73.5 mm across; a 6 mm lip, a 14 mm neck, slots 6 to 18 mm below the top of the lip', () => {
  const m = da01Job();
  const n = m.geometry.nU;
  // Rings with slots: outer o0 to o4 then the outer face, whose first row is where the neck meets the sphere; inner i0 to i2.
  const [o0, o1, o2, o3, o4, joint] = m.outerRings;
  const [i0, i1, i2] = m.innerRings;
  for (const [start, diameter] of [[o0, 83.5], [o1, 83.5], [o2, 77.5], [o3, 77.5], [o4, 77.5], [joint, 77.5], [i0, 73.5], [i1, 73.5], [i2, 73.5]] as const) {
    for (let i = 0; i < n; i++) assert.ok(Math.abs(2 * axisRadius(m, start + i) - diameter) <= 0.01, `ring ${start}: ${2 * axisRadius(m, start + i)} mm across, not ${diameter}`);
  }
  const top = hanging(m, o0)[2];
  /** Every point of the ring lies this far below the top of the lip, within 0.01 mm. */
  const below = (start: number, depth: number, what: string) => {
    for (let i = 0; i < n; i++) assert.ok(Math.abs(top - hanging(m, start + i)[2] - depth) <= 0.01, `${what}: ${top - hanging(m, start + i)[2]} mm below the top, not ${depth}`);
  };
  below(i0, 0, 'the top of the bore');
  below(o1, 6, 'the lip');
  below(o2, 6, 'the lip');
  below(joint, 6 + 14, 'the neck');
  // The slots begin at the lip's bottom (DM-101), where the lip's own ring is their top.
  assert.equal(o3, o2);
  for (const ring of [o3, i1]) below(ring, 6, 'the slots\' top');
  // The slots' bottom at 18 mm, less the V's rise on the slots' column lines (DM-38 v1.14).
  const { rise } = veeOf(m);
  for (const ring of [o4, i2]) {
    for (let i = 0; i < n; i++) assert.ok(Math.abs(top - hanging(m, ring + i)[2] - (18 - rise[i])) <= 0.01, `the slots' bottom, column ${i}: ${top - hanging(m, ring + i)[2]} mm below the top, not ${18 - rise[i]}`);
  }
});

test('DA-14: screw reach 4.5 mm; bulb diameter 74 mm; holder depth 60 mm with globe drop 50 mm: each refused, naming its setting, no file written', async () => {
  // Without the rules' IDs, as the Node command says them (page text v1.0, RC-05).
  await refusedByCli('da14', [
    [['--screw-reach', '4.5'], /Refused\. Screw reach 4\.5 mm is under 4\.75 mm/],
    [['--bulb-diameter', '74'], /Refused\. Bulb diameter 74 mm is wider than the bore, 73\.5 mm across, so the bulb cannot pass through the neck/],
    [['--holder-depth', '60', '--globe-drop', '50'], /Refused\. The neck would be 104 mm long, over 60 mm: holder depth 60 mm plus globe drop 50 mm/],
  ]);
});

test('DA-15: bulb diameter 72 mm; bulb length 160 mm; sphere diameter 100 mm: each warned, naming the bulb, and the dome still exports', async () => {
  const cases: [Partial<DomeSettings>, RegExp][] = [
    [{ bulbDiameter: 72 }, /^DM-77: bulb diameter 72 mm leaves 1\.5 mm to spare in the bore, 73\.5 mm across, under 2 mm/],
    [{ bulbLength: 160 }, /^DM-77: bulb length 160 mm brings the bulb's tip within 2\.69 mm of the inner face at the bottom/],
    [{ sphereDiameter: 100 }, /^DM-77: sphere diameter 100 mm gives an inner face 100 mm across, under the bulb diameter plus 40 mm \(110 mm\): the bulb has 15 mm all round/],
  ];
  for (const [changes, pattern] of cases) {
    const m = buildDome(grey(), changes);
    const bulb = m.warnings.filter((w) => w.startsWith('DM-77'));
    assert.ok(bulb.some((w) => pattern.test(w)), `${JSON.stringify(changes)}: ${JSON.stringify(m.warnings)}`);
    for (const w of bulb) assert.match(w, /bulb/);
    const v = fullCheck(m);
    assert.ok(v.pass, String(v.failed));
    const sink = new MemorySink();
    await exportMesh(m.mesh, v, '3mf', 'grey-dome', async () => sink);
    assert.ok(sink.bytes().length > 1000, `${JSON.stringify(changes)}: no file`);
  }
  // At the defaults there is no bulb warning: 3.5 mm to spare in the bore, the tip 42.7 mm clear, 40 mm all round.
  assert.deepEqual(da01Job().warnings.filter((w) => w.startsWith('DM-77')), []);
});

test('WR-78: the Node command\'s photo kind is disk, as on the page; disc, as the release before showed it, is still taken and builds the same dome', async () => {
  const out = 'build/test-out/dome-disk';
  await rm(out, { force: true, recursive: true });
  const runs = [];
  for (const [k, kind] of ['disk', 'disc'].entries()) {
    const dir = `${out}/run-${k}`;
    await mkdir(dir, { recursive: true });
    const run = spawnSync('node', ['build/src/cli/lithophun.js', 'dome', P1, '--pitch', '2.5', '--kind', kind, '--format', 'stl', '--out', dir], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /, Disk, Half, back Repeat, /);
    assert.match(run.stdout, /^Disk circle \(auto\): center /m);
    assert.ok(!/\bdisc\b/i.test(run.stdout), run.stdout);
    // The report, without the file it wrote and the times taken, which vary from run to run.
    const report = run.stdout.split('\n').filter((l) => !/^(Wrote|Done in) /.test(l)).map((l) => l.replace(/ \(\d+\.\d+ s\)$/, ''));
    runs.push({ text: report.join('\n'), sha256: createHash('sha256').update(await readFile(`${dir}/P1-bad-cats-27970984816-cropped-2025-dome.stl`)).digest('hex') });
  }
  assert.equal(runs[1].text, runs[0].text);
  assert.equal(runs[1].sha256, runs[0].sha256, 'the same model');
  const help = spawnSync('node', ['build/src/cli/lithophun.js', '--help'], { encoding: 'utf8' }).stdout;
  assert.ok(help.includes('  --kind disk|map      (default disk)'), help);
  assert.ok(!/\bdisc\b/i.test(help), 'the help names disk alone');
  await rm(out, { force: true, recursive: true });
  // Any other kind is refused, naming the two.
  await refusedByCli('dome-kind-refused', [[['--kind', 'round'], /Refused\. Photo kind round is not Disk or Map\./]]);
});
