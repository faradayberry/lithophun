// Preview with the lamp in place: LA-01 to LA-07.
// The page draws exactly the colours these functions return. The dome is lit
// by its bulb (DM-85 to DM-87, DA-20 here); LA-03 and LA-04 still check PV-31's point lamp on the dome's lit face.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { previewCylinder, previewDome, previewNightlight } from '../src/preview-mesh.js';
import { bulbLight, colourSets, lampColourAt, lampLight, LIGHTING_DEFAULTS, previewColours, previewLight, smoothPoint, type Lighting, type PreviewData } from '../src/preview-light.js';
import { buildCylinder } from '../src/cylinder.js';
import { buildNightlight } from '../src/nightlight.js';
import { buildDome, checkDome, DOME_DEFAULTS, type DomeSettings } from '../src/dome.js';
import { exportMesh } from '../src/export.js';
import { validate } from '../src/validate.js';
import { dec, enc } from '../src/photo.js';
import { decodePng, type Rgba8 } from '../src/png.js';
import { MemorySink } from '../src/sink.js';
import type { Mesh } from '../src/mesh.js';
import { cameraBasis, turnedElevation, viewAngles } from '../web/preview-gl.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';

function grey(width = 300, height = 300): Rgba8 {
  const data = new Uint8Array(width * height * 4).fill(128);
  for (let o = 3; o < data.length; o += 4) data[o] = 255;
  return { width, height, data };
}

const light = (over: Partial<Lighting> = {}): Lighting => ({ ...LIGHTING_DEFAULTS, ...over });
const at = (d: PreviewData, v: number) => [d.positions[3 * v], d.positions[3 * v + 1], d.positions[3 * v + 2]];
/** PM-01: where the drawing puts the relief grid's vertex v on the smooth face. */
const onSmooth = (d: PreviewData, v: number) => smoothPoint(d.smooth!, v % d.smooth!.cols, Math.floor(v / d.smooth!.cols), d.positions);

/**
 * The relief grid's photo-wall vertex nearest the point: on the relief face as built, or on the smooth face, which
 * the drawing works out from the grid's points (PM-01) and draws with their colours.
 */
function nearestWall(d: PreviewData, x: number, y: number, z: number, smooth: boolean): number {
  let best = -1, bestD = Infinity;
  for (let v = 0; v < d.samples; v++) {
    const [px, py, pz] = smooth ? onSmooth(d, v) : at(d, v);
    const dd = Math.hypot(px - x, py - y, pz - z);
    if (dd < bestD) {
      bestD = dd;
      best = v;
    }
  }
  return best;
}

test('LA-01: nightlight shade: S is 1 nearest the lamp and (d_min / d)² · cos α at the picture corners; both faces match', () => {
  const d = previewNightlight(grey());
  const { S, dMin, lamp } = lampLight(d, light());
  assert.deepEqual(lamp, [30, 23, 25]); // the clip's axis (W/2, D + s_c), 25 mm up, with ND-01's standoff of 20 mm
  assert.equal(dMin, 20);
  const D = d.smooth!.y; // the smooth face's y, which the drawing works out (PM-01)
  const nearest = nearestWall(d, 30, D, 25, true);
  assert.ok(Math.abs(S[nearest] - 1) < 1e-6, `S nearest the lamp ${S[nearest]}`);
  let sMax = 0;
  for (let v = 0; v < S.length; v++) if (d.wall[v]) sMax = Math.max(sMax, S[v]);
  assert.ok(sMax <= 1 + 1e-6);
  const wb = 2, b = 7, W = 60, H = 80;
  for (const [x, z] of [[wb, b], [W - wb, b], [wb, H - wb], [W - wb, H - wb]]) {
    const v = nearestWall(d, x, D, z, true);
    const [px, py, pz] = onSmooth(d, v);
    // Each row runs from side to side of the panel's round corners (NL-32), so its samples lie up to half a cell off.
    assert.ok(Math.hypot(px - x, pz - z) <= d.pitch / 2, 'the corner is nearly a sample');
    const dist = Math.hypot(lamp[0] - px, lamp[1] - py, lamp[2] - pz);
    const expected = (dMin / dist) ** 2 * ((lamp[1] - py) / dist);
    assert.ok(Math.abs(S[v] - expected) <= 0.01 * expected, `corner (${x}, ${z}): S ${S[v]} vs ${expected}`);
  }
  // Both faces of a sample get its colour (PV-32): the smooth face takes its relief point's (PM-01).
  const sets = colourSets(d, light(), S);
  assert.deepEqual(sets.main, previewColours(d, light(), S));
  assert.equal(sets.smooth!.length, 3 * d.samples);
  for (let k = 0; k < 3 * d.samples; k++) assert.equal(sets.smooth![k], sets.main[k], `sample ${Math.floor(k / 3)}: relief and smooth faces differ`);
});

test('LA-02: cylinder: one S per height, highest at H/2, falling toward both rims', () => {
  const d = previewCylinder(grey(), { diameter: 80, height: 100, fitter: false });
  const { S } = lampLight(d, light({ socketShade: 0 }));
  const rows = new Map<number, number[]>();
  for (let v = 0; v < d.samples; v++) {
    const z = Math.round(d.positions[3 * v + 2] * 1e6) / 1e6;
    rows.set(z, [...(rows.get(z) ?? []), S[v]]);
  }
  const means: [number, number][] = [];
  for (const [z, list] of rows) {
    const lo = Math.min(...list), hi = Math.max(...list);
    assert.ok(hi - lo <= 0.01 * hi, `height ${z}: S from ${lo} to ${hi}`);
    means.push([z, list.reduce((a, b) => a + b, 0) / list.length]);
  }
  means.sort((a, b) => a[0] - b[0]);
  const peak = means.reduce((a, b) => (b[1] > a[1] ? b : a));
  assert.ok(Math.abs(peak[0] - 50) <= d.pitch, `brightest at z ${peak[0]}`);
  for (let k = 1; k < means.length; k++) {
    if (means[k][0] <= peak[0]) assert.ok(means[k][1] >= means[k - 1][1] - 1e-9, 'S must rise toward H/2');
    else assert.ok(means[k][1] <= means[k - 1][1] + 1e-9, 'S must fall toward the top rim');
  }
});

let dome: PreviewData | null = null;
const domeGrey = () => (dome ??= previewDome(grey()));

// LA-03 and LA-04 put PV-31's point lamp at the dome's centre (lampLight). The page lights the dome by its bulb
// since v1.5 (previewLight, DA-20), but the point lamp still checks the lit face: every lit point R from the centre,
// its normal toward it.
test('LA-03: dome with the lamp at its centre: S = 1 over the photo area', () => {
  const d = domeGrey();
  const { S } = lampLight(d, light({ socketShade: 0 }));
  let checked = 0;
  for (let v = 0; v < S.length; v++) {
    if (!d.wall[v]) continue;
    assert.ok(Math.abs(S[v] - 1) <= 0.01, `S ${S[v]}`);
    checked++;
  }
  assert.ok(checked > 400_000);
});

test('LA-04: dome with a 45° socket shade: no light within 45° of +Z, full light elsewhere', () => {
  const d = domeGrey();
  const { S } = lampLight(d, light({ socketShade: 45 }));
  let dark = 0, lit = 0;
  for (let v = 0; v < S.length; v++) {
    if (!d.wall[v]) continue;
    const [x, y, z] = [d.litPoint[3 * v], d.litPoint[3 * v + 1], d.litPoint[3 * v + 2]];
    const angle = (Math.acos(z / Math.hypot(x, y, z)) * 180) / Math.PI;
    if (angle < 45 - 1e-6) {
      assert.equal(S[v], 0, `S ${S[v]} at ${angle}° from +Z`);
      dark++;
    } else if (angle > 45 + 1e-6) {
      assert.ok(Math.abs(S[v] - 1) <= 0.01, `S ${S[v]} at ${angle}°`);
      lit++;
    }
  }
  assert.ok(dark > 1000 && lit > 100_000, `${dark} dark, ${lit} lit`);
});

/**
 * DA-20's checks of the lit dome `d`, made with `settings`: the lamps, the photo area's brightest point, the neck
 * and the lip all lit; then S at the pole and the equator as drawn, each within 0.01 of the value DM-86 gives on
 * the inner sphere, worked out here again.
 */
function da20(d: PreviewData, settings: Partial<DomeSettings>): { pole: number; equator: number } {
  const g = checkDome({ ...DOME_DEFAULTS, ...settings }).geometry;
  // DM-85: 16 lamps on the axis, at the middles of 16 equal pieces of the glass, the lower three quarters of the
  // 120 mm bulb that hangs from the top of the lip.
  const length = DOME_DEFAULTS.bulbLength;
  assert.equal(length, 120);
  assert.equal(d.bulb?.length, 16);
  d.bulb!.forEach(([x, y, z], k) => {
    assert.deepEqual([x, y], [0, 0]);
    assert.ok(Math.abs(z - (g.zTop - length / 4 - ((k + 0.5) * 0.75 * length) / 16)) < 1e-9, `lamp ${k} at ${z}`);
  });
  // What the page draws: the bulb, whatever the lamp position and the socket shade say (DM-85).
  const S = previewLight(d, light());
  assert.deepEqual(S, bulbLight(d));
  assert.deepEqual(previewLight(d, light({ lampZ: 20, socketShade: 60 })), S);
  // DM-86: the photo area's brightest point has S = 1.
  let top = 0;
  for (let v = 0; v < S.length; v++) if (d.photoArea![v]) top = Math.max(top, S[v]);
  assert.ok(Math.abs(top - 1) < 1e-6, `the photo area's brightest point ${top}`);
  // DM-87: the neck, the lip and the slots' faces, every vertex after the grid that is not photo wall (PM-01: the
  // smooth face's built edges are), take the light of the bore beside them, whose normal points to the axis. None is
  // drawn black.
  const colours = previewColours(d, light(), S);
  let parts = 0, lowest = Infinity;
  for (let v = d.samples; v < S.length; v++) {
    if (d.wall[v]) continue;
    const [x, y, z] = [d.litPoint[3 * v], d.litPoint[3 * v + 1], d.litPoint[3 * v + 2]];
    const r = Math.hypot(x, y);
    assert.ok(Math.abs(r - g.bore / 2) < 1e-3 && z >= g.zBore - 1e-3 && z <= g.zTop + 1e-3, `vertex ${v} lit at r ${r}, z ${z}`);
    assert.ok(Math.abs(d.litNormal[3 * v] * x + d.litNormal[3 * v + 1] * y + r) < 1e-3, `vertex ${v}: the bore's normal`);
    assert.ok(S[v] > 0 && colours[3 * v] > 0, `vertex ${v}: S ${S[v]}`);
    lowest = Math.min(lowest, S[v]);
    parts++;
  }
  assert.ok(parts > 10_000, `${parts} vertices of the neck and the lip`);
  assert.ok(lowest > 0.3, `the neck's dimmest S ${lowest}`);
  // The pole and the equator of the lit face, the inner face at R with outside relief: the grid's lit points, which
  // both faces share (PV-32, PM-01).
  let pole = -1, nearest = Infinity;
  for (let v = 0; v < d.samples; v++) {
    if (!d.photoArea![v]) continue;
    const z = d.litPoint[3 * v + 2];
    if (pole < 0 || z < d.litPoint[3 * pole + 2]) pole = v;
    nearest = Math.min(nearest, Math.abs(z));
  }
  assert.ok(Math.abs(d.litPoint[3 * pole + 2] + g.R) < 1e-3, 'the pole');
  const ring: number[] = [];
  for (let v = 0; v < d.samples; v++) if (d.photoArea![v] && Math.abs(Math.abs(d.litPoint[3 * v + 2]) - nearest) < 1e-4) ring.push(S[v]);
  assert.ok(nearest < 0.3 && ring.length >= d.smooth!.cols, `the equator: a whole row, ${ring.length} points ${nearest} mm from it`);
  const equator = ring.reduce((a, b) => a + b, 0) / ring.length;
  // The same two values from DM-86 alone, worked out here on the inner sphere: the sum at a polar angle θ, scaled by
  // its largest over the photo area, θ_top to the pole.
  const lamps = d.bulb!.map((p) => p[2]);
  const sumAt = (theta: number) => {
    const px = g.R * Math.sin(theta), pz = g.R * Math.cos(theta);
    let sum = 0;
    for (const lz of lamps) {
      const dist = Math.hypot(px, lz - pz);
      const c = (Math.sin(theta) * px - Math.cos(theta) * (lz - pz)) / dist;
      if (c > 0) sum += c / (dist * dist);
    }
    return sum;
  };
  let best = 0;
  for (let k = 0; k <= 20_000; k++) best = Math.max(best, sumAt(g.thetaTop + ((Math.PI - g.thetaTop) * k) / 20_000));
  const poleS = sumAt(Math.PI) / best, equatorS = sumAt(Math.PI / 2) / best;
  assert.ok(Math.abs(S[pole] - poleS) <= 0.01 && Math.abs(equator - equatorS) <= 0.01, `drawn ${S[pole]}, ${equator}; worked out ${poleS}, ${equatorS}`);
  return { pole: S[pole], equator };
}

test('DA-20: the dome at its defaults, lit by its bulb: no neck or lip point at S = 0; S 0.67 at the pole and 0.57 at the equator; and version 1.10\'s 0.46 and 0.49 with a 10 mm globe drop', () => {
  // DA-20's 0.67 and 0.57 (dome v1.13) are for the defaults since version 1.11, whose globe drop of 0 (DM-73) puts
  // the bulb, which hangs from the top of the lip, 10 mm nearer the pole than version 1.10's 10 mm drop did. The
  // same rules (DM-85, DM-86) still give version 1.10's 0.46 and 0.49 with that drop.
  const now = da20(domeGrey(), {});
  assert.ok(Math.abs(now.pole - 0.67) <= 0.02, `S at the pole ${now.pole}`);
  assert.ok(Math.abs(now.equator - 0.57) <= 0.02, `S at the equator ${now.equator}`);
  const before = da20(previewDome(grey(), { globeDrop: 10 }), { globeDrop: 10 });
  assert.ok(Math.abs(before.pole - 0.46) <= 0.02, `S at the pole with a 10 mm globe drop ${before.pole}`);
  assert.ok(Math.abs(before.equator - 0.49) <= 0.02, `S at the equator with a 10 mm globe drop ${before.equator}`);
});

/**
 * PV-05 written out again, independently: per channel g · L · F^t · T(t) / T(t_min), encoded. L is the lamp's colour
 * at its temperature (LK-02), which LT-01 checks on its own (test/lamp-temperature.test.ts).
 */
function pv05(t: number, tMin: number, level: number, kelvin: number, filHex: string): number[] {
  const lin = (hex: string) => [1, 3, 5].map((o) => dec(parseInt(hex.slice(o, o + 2), 16) / 255));
  const norm = (c: number[]) => {
    const m = Math.max(...c);
    return m > 0 ? c.map((x) => x / m) : c;
  };
  const L = lampColourAt(kelvin), F = norm(lin(filHex));
  const g = 2 ** ((level - 5) / 2);
  const T = (x: number) => 0.94 * Math.exp(-0.38 * x);
  return [0, 1, 2].map((c) => Math.round(255 * enc(Math.min(1, g * L[c] * F[c] ** t * (T(t) / T(tMin))))));
}

test('LA-05: with the lamp in place off, every shape shows PV-05\'s colours within one 8-bit step', () => {
  const shapes: [string, PreviewData][] = [
    ['cylinder', previewCylinder(grey(), { diameter: 40, height: 30, fitter: false })],
    ['nightlight', previewNightlight(grey())],
    ['dome', domeGrey()],
  ];
  // A household 2700 K lamp with a white filament, and the cool end with a tinted one.
  for (const [kelvin, filHex, level] of [[2700, '#ffffff', 5], [6500, '#e8f0ff', 7]] as const) {
    for (const [name, d] of shapes) {
      const colours = previewColours(d, light({ lampInPlace: false, lampTemperature: kelvin, filamentColour: filHex, level }), null);
      for (let v = 0; v < d.wall.length; v += 7) {
        const expected = pv05(d.thickness[v], d.tMin, level, kelvin, filHex);
        for (let c = 0; c < 3; c++) assert.ok(Math.abs(colours[3 * v + c] - expected[c]) <= 1, `${name} vertex ${v}: ${colours[3 * v + c]} vs ${expected[c]}`);
      }
    }
  }
});

async function exportBoth(mesh: Mesh, thickness: Float64Array, tMin: number): Promise<Uint8Array[]> {
  const validation = validate(mesh, { thickness, tMin });
  const ok = { ...validation, pass: true, failed: null }; // the crossing check is covered elsewhere; here only bytes matter
  const out: Uint8Array[] = [];
  for (const format of ['3mf', 'stl'] as const) {
    const sink = new MemorySink();
    await exportMesh(mesh, ok, format, 'job', async () => sink);
    out.push(sink.bytes());
  }
  return out;
}

test('LA-06: changing the lamp position, the socket shade and Lamp in place leaves every exported byte as it was', async () => {
  const photo = grey(200, 150);
  const snapshot = photo.data.slice();
  const lightings = [light({ lampZ: 5 }), light({ socketShade: 60 }), light({ lampInPlace: false }), light({ backlight: false, level: 9 })];
  const jobs: [string, () => Promise<{ mesh: Mesh; thickness: Float64Array; tMin: number }>, () => PreviewData][] = [
    ['cylinder', async () => { const m = await buildCylinder(photo, { diameter: 80, height: 40 }); return { mesh: m.mesh, thickness: m.thickness, tMin: m.settings.tMin }; }, () => previewCylinder(photo, { diameter: 80, height: 40 })],
    ['nightlight', async () => { const m = await buildNightlight(photo); return { mesh: m.mesh, thickness: m.thickness, tMin: m.settings.tMin }; }, () => previewNightlight(photo)],
    ['dome', async () => { const m = buildDome(photo, { sphereDiameter: 60, holderSize: 45, bulbDiameter: 30 }); return { mesh: m.mesh, thickness: m.thickness, tMin: m.settings.tMin }; }, () => previewDome(photo, { sphereDiameter: 60, holderSize: 45, bulbDiameter: 30 })],
  ];
  for (const [name, build, preview] of jobs) {
    const before = await exportBoth(...Object.values(await build()) as [Mesh, Float64Array, number]);
    const d = preview();
    for (const l of lightings) previewColours(d, l, l.lampInPlace && l.backlight ? previewLight(d, l) : null);
    const after = await exportBoth(...Object.values(await build()) as [Mesh, Float64Array, number]);
    assert.deepEqual(after, before, `${name}: exported bytes changed`);
  }
  assert.deepEqual(photo.data, snapshot, 'the photo was changed');
});

test('LA-07 (the checks a test can make): a thicker wall is never brighter; moving the lamp moves the bright area', async () => {
  const p1 = decodePng(await readFile(P1), inflateSync);
  const d = previewCylinder(p1);
  for (const filHex of ['#ffffff', '#ffe9c8']) {
    let previous = [256, 256, 256];
    for (let t = d.tMin; t <= 3.0 + 1e-9; t += 0.05) {
      const one: PreviewData = { ...d, thickness: new Float32Array([t]), wall: new Uint8Array([1]), normals: new Float32Array(3) };
      const c = previewColours(one, light({ lampInPlace: false, filamentColour: filHex }), null);
      for (let k = 0; k < 3; k++) assert.ok(c[k] <= previous[k], `t ${t.toFixed(2)}: channel ${k} brighter than at a thinner wall`);
      previous = [c[0], c[1], c[2]];
    }
  }
  const centre = (z: number) => {
    const { S } = lampLight(d, light({ lampZ: z }));
    let sum = 0, weight = 0;
    for (let v = 0; v < d.samples; v++) {
      sum += S[v] * d.positions[3 * v + 2];
      weight += S[v];
    }
    return sum / weight;
  };
  const low = centre(25), high = centre(75);
  assert.ok(high > low + 10, `bright area at ${low.toFixed(1)} mm with the lamp at 25, ${high.toFixed(1)} mm with it at 75`);
});

// ---- DM-99, DM-100: the dome's Below view, and turning to the poles.

type Vec = [number, number, number];
const close = (a: readonly number[], b: readonly number[], eps = 1e-9) => a.every((v, k) => Math.abs(v - b[k]) <= eps);
const crossOf = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: Vec): Vec => {
  const n = Math.hypot(...v);
  return [v[0] / n, v[1] / n, v[2] / n];
};

test('DM-99: the dome\'s Below view looks straight up from under the lowest point, the front (−Y) at the top and +X on the right; the cylinder\'s stays 45° under', () => {
  const dome = domeGrey();
  assert.equal(dome.straightBelow, true);
  assert.equal(dome.below, true);
  const target: Vec = [0, 0, 0];
  const angles = viewAngles('below', dome.front, true);
  const c = cameraBasis(target, 400, angles.azimuth, angles.elevation);
  assert.ok(close(c.eye, [0, 0, -400], 1e-9), `straight under the centre, at the view's distance: ${c.eye}`);
  assert.ok(close([-c.z[0], -c.z[1], -c.z[2]], [0, 0, 1]), 'looking straight up');
  assert.ok(close(c.y, [0, -1, 0]), `the front at the top of the picture: ${c.y}`);
  assert.ok(close(c.x, [1, 0, 0]), `+X on the right: ${c.x}`);
  // The cylinder keeps PV-41's 45°, and neither the nightlight shade nor the colour panel has a Below view.
  const cylinder = previewCylinder(grey(), { diameter: 40, height: 30, fitter: false });
  const straight = cylinder.straightBelow === true;
  assert.equal(straight, false);
  const oblique = viewAngles('below', cylinder.front, straight);
  assert.equal(oblique.elevation, -Math.PI / 4);
  assert.equal(oblique.azimuth, Math.atan2(cylinder.front[1], cylinder.front[0]));
});

test('DM-100: the mouse turns the view to straight below and straight above and no further; at a pole the picture neither flips nor spins', () => {
  assert.equal(turnedElevation(1.5, 100), Math.PI / 2);
  assert.equal(turnedElevation(-1.5, -100), -Math.PI / 2);
  assert.equal(turnedElevation(-Math.PI / 2, -1), -Math.PI / 2, 'no further than straight below');
  assert.equal(turnedElevation(0, 30), 0.3);
  const target: Vec = [10, -20, 30];
  // Away from the poles the camera is as before, the earlier look-at with +Z up: right = unit(+Z × backward), up = backward × right.
  for (const azimuth of [-Math.PI / 2, 0, 1, 2.5]) {
    for (const elevation of [-1.5, -0.7, 0, 0.4, 1.5]) {
      const c = cameraBasis(target, 300, azimuth, elevation);
      const backward = unit([c.eye[0] - target[0], c.eye[1] - target[1], c.eye[2] - target[2]]);
      const right = unit(crossOf([0, 0, 1], backward));
      assert.ok(close(c.z, backward, 1e-12) && close(c.x, right, 1e-12), `right at ${azimuth}, ${elevation}`);
      assert.ok(close(c.y, crossOf(backward, right), 1e-12), `up at ${azimuth}, ${elevation}`);
    }
  }
  // Toward either pole the picture's top tends smoothly to its value there: no flip and no spin.
  for (const azimuth of [-Math.PI / 2, 0.3, Math.PI / 2]) {
    for (const pole of [-Math.PI / 2, Math.PI / 2]) {
      const at = cameraBasis(target, 300, azimuth, pole);
      const near = cameraBasis(target, 300, azimuth, pole - Math.sign(pole) * 1e-6);
      assert.ok(close(at.y, near.y, 1e-5) && close(at.x, near.x, 1e-12), `azimuth ${azimuth}, elevation ${pole}`);
      assert.ok(Math.abs(at.y[2]) < 1e-12, 'the top is horizontal at a pole');
    }
  }
  // Turning down by mouse from the Front view reaches DM-99's Below view, the same way up: the top is the
  // horizontal direction it had on the way there, the front (−Y). Reached from the back, it is turned half round.
  const front: Vec = [0, -1, 0];
  const start = viewAngles('front', front, true);
  let elevation = start.elevation;
  for (let k = 0; k < 400; k++) elevation = turnedElevation(elevation, -1);
  assert.equal(elevation, -Math.PI / 2, 'the mouse stops at straight below');
  const fromFront = cameraBasis(target, 300, start.azimuth, elevation);
  const below = viewAngles('below', front, true);
  const button = cameraBasis(target, 300, below.azimuth, below.elevation);
  assert.ok(close(fromFront.y, button.y) && close(fromFront.x, button.x), `from the Front view: top ${fromFront.y}, right ${fromFront.x}`);
  assert.ok(close(fromFront.y, [0, -1, 0]) && close(fromFront.x, [1, 0, 0]));
  const fromBack = cameraBasis(target, 300, start.azimuth + Math.PI, -Math.PI / 2);
  assert.ok(close(fromBack.y, [0, 1, 0]) && close(fromBack.x, [-1, 0, 0]), `from the back: top ${fromBack.y}, right ${fromBack.x}`);
});
