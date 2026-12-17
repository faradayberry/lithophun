// Dome light v1.15: the pointed pole (DM-104 to DM-112), DA-38 to DA-43. The
// globe's bottom, the top of the print, comes to a shallow cone, which prints
// without supports; its samples take the picture and the light of the round
// globe straight above them. DA-44 needs a browser and DA-45 a slicer, so
// they are run apart from these tests.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import {
  buildDome,
  conePoint,
  direction,
  DOME_DEFAULTS,
  domeSamples,
  pointedNote,
  pointRise,
  POINT_ANGLE,
  roundAbove,
  SUPPORTS_NOTE,
  supportsNote,
  type DomeModel,
  type DomeSettings,
} from '../src/dome.js';
import { buildCylinder } from '../src/cylinder.js';
import { buildNightlight } from '../src/nightlight.js';
import { buildStrip } from '../src/strip.js';
import { validate, type Validation } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportMesh } from '../src/export.js';
import { MemorySink } from '../src/sink.js';
import { decodePng, type Rgba8 } from '../src/png.js';
import { bulbLamps, smoothPoint, type V3 } from '../src/preview-light.js';
import { previewDome } from '../src/preview-mesh.js';
import { GENERIC_WHITE, profileFrom } from '../src/profile.js';
import { Refusal } from '../src/refusal.js';
import { domeFacts, printingGuide } from '../src/print-guide.js';
import { projectBytes, projectSettings, readProject, readStoredZip, SHAPE_FIELDS, type Project } from '../src/project.js';
import { randomJob } from '../src/random-jobs.js';
import { numericSetting } from '../src/ui-settings.js';
import { bodyPreset, withPreset } from '../src/dome-preset.js';
import { tabsFor } from '../src/panel-tabs.js';
import type { Mesh } from '../src/mesh.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
const DEG = Math.PI / 180;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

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
/** DA-38: a uniform sRGB 128 grey photo. */
const grey = () => image(200, 200, () => 128);
const moon = async () => decodePng(new Uint8Array(await readFile('inputs/P4/moon.png')), inflateSync);
const jupiter = async () => decodePng(new Uint8Array(await readFile('inputs/D4/jupiter.png')), inflateSync);
const pointed = (k: number): Partial<DomeSettings> => ({ pointedPole: true, pointAngle: k });
const fullCheck = (m: DomeModel) => validate(m.mesh, { thickness: m.thickness, tMin: m.settings.tMin, selfIntersection: checkSelfIntersection });

/** A point of the exported mesh in the hanging frame of DM-30: centre at the origin, neck up. */
function hanging(m: DomeModel, k: number): V3 {
  const p = m.mesh.positions;
  return [p[3 * k] - m.centre[0], m.centre[1] - p[3 * k + 1], m.centre[2] - p[3 * k + 2]];
}
const near = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const thetaOf = (m: DomeModel, j: number) => m.geometry.reliefStart + ((m.geometry.thetaBot - m.geometry.reliefStart) * j) / m.geometry.nV;
const phiOf = (m: DomeModel, i: number) => -Math.PI + (2 * Math.PI * i) / m.geometry.nU;
/** The smooth face's rings with outside relief: the inner face's, after the bore's rings; its last entry is the pole. */
const smoothRings = (m: DomeModel) => m.innerRings.slice(m.innerRings.length - (m.geometry.kS + 1 + (m.geometry.thetaP === null ? 0 : 1)));
const reliefRings = (m: DomeModel) => m.outerRings.slice(m.outerRings.length - (m.geometry.nV + 1));

const models = new Map<string, DomeModel>();
/** One model per job, built once for the tests that share it. */
function model(key: string, make: () => DomeModel): DomeModel {
  let m = models.get(key);
  if (!m) models.set(key, (m = make()));
  return m;
}
const roundGrey = () => model('round', () => buildDome(grey()));
const pointedGrey = (k: number) => model(`grey ${k}`, () => buildDome(grey(), pointed(k)));

test('DA-38: a grey photo at the defaults with the pointed pole at 45°, 55° and 60°: valid; the smooth face on the cone from θ_p to the tip, R / sin κ below the centre; each relief point t along m(φ) from its smooth point; both faces meet DM-31\'s at θ_p; above it every point as on the round dome', () => {
  const round = roundGrey();
  for (const k of [45, 55, 60]) {
    const m = pointedGrey(k);
    const g = m.geometry, R = g.R, n = g.nU;
    const thetaP = Math.PI / 2 + k * DEG;
    assert.equal(g.thetaP, thetaP);
    const v = fullCheck(m);
    assert.ok(v.pass, `κ ${k}: ${String(v.failed)}`);
    // The smooth face: rings on the sphere, evenly spaced from its start to θ_p, the last at θ_p, then the tip.
    const smooth = smoothRings(m);
    assert.equal(smooth.length, g.kS + 2);
    for (let j = 0; j <= g.kS; j++) {
      const theta = g.smoothStart + ((thetaP - g.smoothStart) * j) / g.kS;
      for (let i = 0; i < n; i += 97) assert.ok(near(hanging(m, smooth[j] + i), [R * Math.sin(theta) * Math.sin(phiOf(m, i)), -R * Math.sin(theta) * Math.cos(phiOf(m, i)), R * Math.cos(theta)]) < 1e-9, `κ ${k}: smooth ring ${j}`);
    }
    assert.ok(g.smoothStart + (thetaP - g.smoothStart) / g.kS <= g.smoothStart + 2 * Math.acos(1 - 0.005 / R) + 1e-12, 'DM-35: the spacing within 0.005 mm of the sphere');
    const tip = hanging(m, smooth[g.kS + 1]);
    assert.ok(near(tip, [0, 0, -R / Math.sin(k * DEG)]) <= 0.001, `κ ${k}: the tip at ${tip}`);
    // From θ_p to the tip: the fan's edges lie on DM-106's cone, every point of them within 0.005 mm.
    const onCone = (p: V3) => {
      // The cone touches the sphere along θ_p; a point's distance from it, along m(φ), is its height above the tangent plane there.
      const phi = Math.atan2(p[0], -p[1]);
      const mm = direction(thetaP, phi);
      return Math.abs(p[0] * mm[0] + p[1] * mm[1] + p[2] * mm[2] - R);
    };
    let worst = 0;
    for (let i = 0; i < n; i++) {
      const a = hanging(m, smooth[g.kS] + i), b = hanging(m, smooth[g.kS] + ((i + 1) % n));
      for (const s of [0, 0.5, 1]) {
        for (const t of [0.25, 0.5, 0.75]) {
          const ring: V3 = [a[0] + s * (b[0] - a[0]), a[1] + s * (b[1] - a[1]), a[2] + s * (b[2] - a[2])];
          worst = Math.max(worst, onCone([ring[0] + t * (tip[0] - ring[0]), ring[1] + t * (tip[1] - ring[1]), ring[2] + t * (tip[2] - ring[2])]));
        }
      }
    }
    assert.ok(worst <= 0.005, `κ ${k}: the smooth face ${worst} mm off the cone`);
    // The relief: t along m(φ) from the cone's smooth point at θ ≥ θ_p; the pole on the axis (R + t_pole) / sin κ below.
    const relief = reliefRings(m);
    let offset = 0, rows = 0;
    for (let j = 0; j < g.nV; j++) {
      const theta = thetaOf(m, j);
      if (theta < thetaP) continue;
      rows++;
      const c = conePoint(R, thetaP, theta);
      for (let i = 0; i < n; i++) {
        const phi = phiOf(m, i), t = m.thickness[j * n + i], mm = direction(thetaP, phi);
        const want: V3 = [c.rho * Math.sin(phi) + t * mm[0], -c.rho * Math.cos(phi) + t * mm[1], c.z + t * mm[2]];
        offset = Math.max(offset, near(hanging(m, relief[j] + i), want));
      }
    }
    assert.ok(rows > 10 && offset <= 0.001, `κ ${k}: ${rows} rows on the cone, each relief point within ${offset} mm`);
    const tPole = m.thickness[g.nV * n];
    assert.ok(near(hanging(m, relief[g.nV]), [0, 0, -(R + tPole) / Math.sin(k * DEG)]) <= 0.001, `κ ${k}: the relief's pole`);
    // At θ_p both faces meet DM-31's radii: the cone touches the sphere there, so its point is the sphere's, R from the
    // centre, and the relief rule's point is (R + t) · n(θ_p). The smooth face's ring at θ_p is on the sphere.
    const at = conePoint(R, thetaP, thetaP);
    assert.ok(Math.abs(at.rho - R * Math.sin(thetaP)) < 1e-9 && Math.abs(at.z - R * Math.cos(thetaP)) < 1e-9);
    for (let i = 0; i < n; i += 97) assert.ok(Math.abs(Math.hypot(...hanging(m, smooth[g.kS] + i)) - R) <= 0.001);
    // Above θ_p every point is where the round dome has it: the neck, the lip and the relief rows. The smooth face's
    // rows above θ_p are spaced to end at θ_p (DM-110), so they are not the round dome's rows, but lie on its sphere.
    let moved = 0;
    for (let ring = 0; ring < m.outerRings.length - (g.nV + 1); ring++) {
      for (let i = 0; i < n; i++) moved = Math.max(moved, near(hanging(m, m.outerRings[ring] + i), hanging(round, round.outerRings[ring] + i)));
    }
    for (let j = 0; j <= g.nV && thetaOf(m, j) < thetaP; j++) {
      for (let i = 0; i < n; i++) moved = Math.max(moved, near(hanging(m, relief[j] + i), hanging(round, reliefRings(round)[j] + i)));
    }
    for (let ring = 0; ring < m.innerRings.length - smooth.length; ring++) {
      for (let i = 0; i < n; i++) moved = Math.max(moved, near(hanging(m, m.innerRings[ring] + i), hanging(round, round.innerRings[ring] + i)));
    }
    assert.ok(moved < 1e-9, `κ ${k}: a point above θ_p moved ${moved} mm`);
  }
});

/** A mesh's triangles whose three points all lie from `first` to `last`, each with its unit normal (M-02: facing out of the solid). */
function normalsBetween(mesh: Mesh, first: number, last: number): V3[] {
  const p = mesh.positions, ix = mesh.indices;
  const out: V3[] = [];
  for (let k = 0; k < ix.length; k += 3) {
    const [a, b, c] = [ix[k], ix[k + 1], ix[k + 2]];
    if (a < first || a > last || b < first || b > last || c < first || c > last) continue;
    const u: V3 = [p[3 * b] - p[3 * a], p[3 * b + 1] - p[3 * a + 1], p[3 * b + 2] - p[3 * a + 2]];
    const w: V3 = [p[3 * c] - p[3 * a], p[3 * c + 1] - p[3 * a + 1], p[3 * c + 2] - p[3 * a + 2]];
    const nn: V3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(...nn);
    out.push([nn[0] / l, nn[1] / l, nn[2] / l]);
  }
  return out;
}

const height = (m: DomeModel) => m.size[2];

test('DA-39: the same jobs turned as printed: no triangle of the smooth face faces down at more than κ from upright, within 0.5°; the tip is the top of the print; the print is taller by DM-60\'s figures, with the grey photo and with a white one', () => {
  const round = roundGrey();
  const white = () => image(200, 200, () => 255);
  const roundWhite = model('round white', () => buildDome(white()));
  for (const k of [45, 55, 60]) {
    const m = pointedGrey(k);
    const g = m.geometry, n = g.nU;
    // The smooth face, as printed: the dome turned upside down (DM-60), its triangles facing out of the solid.
    const smooth = smoothRings(m);
    const normals = normalsBetween(m.mesh, smooth[0], smooth[smooth.length - 1]);
    assert.ok(normals.length >= 2 * n * g.kS, `κ ${k}: ${normals.length} triangles`);
    let steepest = 0;
    for (const nn of normals) if (nn[2] < 0) steepest = Math.max(steepest, Math.asin(Math.min(1, -nn[2])) / DEG);
    assert.ok(steepest <= k + 0.5, `κ ${k}: a triangle of the smooth face faces down ${steepest.toFixed(2)}° from upright`);
    // The round dome's smooth face closes over at the pole, flat: the check finds that.
    const roundNormals = normalsBetween(round.mesh, smoothRings(round)[0], smoothRings(round)[smoothRings(round).length - 1]);
    assert.ok(roundNormals.some((nn) => Math.asin(Math.min(1, -nn[2])) / DEG > 85));
    // The tip is the top of the print, on the axis.
    let top = -Infinity, at = -1;
    for (let p = 0; p < m.mesh.positions.length / 3; p++) if (m.mesh.positions[3 * p + 2] > top) [top, at] = [m.mesh.positions[3 * p + 2], p];
    assert.equal(at, reliefRings(m)[g.nV], `κ ${k}: the relief's pole is the highest point`);
    assert.ok(Math.hypot(...hanging(m, at).slice(0, 2) as [number, number]) < 1e-9);
    // DM-60 v1.16: taller by (R + t_tip) / sin κ − (R + t_pole), t_tip the point's pole thickness after the light is
    // made up (DM-109) and t_pole the round dome's. A white photo's pole stays at t_min on both domes, so there the
    // figure is (R + t_min) · (1 / sin κ − 1).
    const R = g.R, sinK = Math.sin(k * DEG);
    const [tPointed, tRound] = [m.thickness[g.nV * n], round.thickness[round.geometry.nV * n]];
    assert.ok(Math.abs(height(m) - height(round) - ((R + tPointed) / sinK - (R + tRound))) <= 0.01, `κ ${k}: grey`);
    const pointedWhite = buildDome(white(), pointed(k));
    const tWhite = pointedWhite.thickness[g.nV * n];
    assert.equal(tWhite, roundWhite.thickness[roundWhite.geometry.nV * n]);
    assert.ok(Math.abs(height(pointedWhite) - height(roundWhite) - (R + tWhite) * (1 / sinK - 1)) <= 0.01, `κ ${k}: white, DM-60's figure`);
  }
  // DM-60's figure at the default 150 mm sphere: about 10.6 mm at 60° with the grey photo. DM-106's and DM-50's point:
  // 11.6 mm below the round globe at 60°.
  assert.equal((height(pointedGrey(60)) - height(round)).toFixed(1), '10.6');
  assert.equal(pointRise(150, 60).toFixed(1), '11.6');
  assert.equal(pointRise(150, 55).toFixed(1), '16.6');
  assert.equal(pointRise(150, 45).toFixed(1), '31.1');
});

/** DM-86: the sum over the bulb's lamps of max(0, cos α) / d², at a point with its lit face's normal, in three dimensions. */
function bulbSum(lamps: V3[], p: V3, nn: V3): number {
  let sum = 0;
  for (const l of lamps) {
    const d: V3 = [l[0] - p[0], l[1] - p[1], l[2] - p[2]];
    const d2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    const c = (nn[0] * d[0] + nn[1] * d[1] + nn[2] * d[2]) / Math.sqrt(d2);
    if (c > 0) sum += c / d2;
  }
  return sum;
}

test('DA-40: DM-108 and DM-109 at κ = 60°, with the grey photo and the Moon and Jupiter presets: each cone sample takes the photo point of n(θ_s, φ_i); each row\'s room, D and D′ are as DM-109 works them out, and each thickness follows from them within the 0.001 mm rounding; on no row does the make-up cut more than 5% of the samples to t_min; the grey wall grows thinner toward the tip', { timeout: 600000 }, async () => {
  const jobs = [
    ['grey', grey(), {}],
    ['Moon', await moon(), withPreset(bodyPreset('moon')!, {})],
    ['Jupiter', await jupiter(), withPreset(bodyPreset('jupiter')!, {})],
  ] as const;
  for (const [name, photo, more] of jobs) {
    const roundS = domeSamples(photo, { ...more });
    const s = domeSamples(photo, { ...more, ...pointed(60) });
    const g = s.geometry, n = g.nU, R = g.R, thetaP = g.thetaP!;
    const lamps = bulbLamps(g.zTop, s.settings.bulbLength);
    const T = profileFrom(s.settings.profile);
    const { tMin, tMax } = s.settings;
    // DM-109: optical density, OD(t) = −ln T(t).
    const od = (t: number) => -Math.log(T.T(t));
    const rows: { j: number; theta: number; lack: number; sumP: number; ts: number[]; room: number }[] = [];
    let pointWorst = 0, lightWorst = 0;
    for (let j = 0; j <= g.nV; j++) {
      const theta = s.thetas[j];
      if (theta < thetaP) {
        assert.ok(Number.isNaN(s.cone!.thetaS[j]) && Number.isNaN(s.cone!.made[j]));
        continue;
      }
      // θ_s, from ρ = R · sin θ_j / cos(θ_j − θ_p), worked out here again.
      const rho = (R * Math.sin(theta)) / Math.cos(theta - thetaP);
      const thetaS = Math.PI - Math.asin(Math.min(1, rho / R));
      assert.ok(Math.abs(s.cone!.thetaS[j] - thetaS) < 1e-12, `row ${j}`);
      const ts: number[] = [];
      let lack = NaN, sumP0 = NaN;
      for (let i = 0; i < n; i++) {
        // The pole is one point (DM-37): every column there takes column 0's photo point and thickness.
        const phi = s.phis[j === g.nV ? 0 : i];
        const above = direction(thetaS, phi);
        const want = roundS.pointOf(above)!;
        const got = s.photoPoint(j === g.nV ? 0 : i, j)!;
        pointWorst = Math.max(pointWorst, Math.abs(got.cu - want.cu), Math.abs(got.cv - want.cv), Math.abs(got.fu - want.fu), Math.abs(got.fv - want.fv));
        // Σ_s at R · n(θ_s, φ_i) with the normal −n(θ_s, φ_i); Σ_p at the cone's smooth point with −m(φ_i).
        const sumS = bulbSum(lamps, [R * above[0], R * above[1], R * above[2]], [-above[0], -above[1], -above[2]]);
        const mm = direction(thetaP, phi);
        const c = conePoint(R, thetaP, theta);
        const sumP = bulbSum(lamps, [c.rho * Math.sin(phi), -c.rho * Math.cos(phi), c.z], [-mm[0], -mm[1], -mm[2]]);
        lightWorst = Math.max(lightWorst, Math.abs(s.cone!.sumS[j] / sumS - 1), Math.abs(s.cone!.sumP[j] / sumP - 1));
        if (i === 0) [lack, sumP0] = [Math.log(sumS / sumP), sumP];
        assert.equal(s.inPhoto[j * n + i], 1, `${name}: sample ${i}, ${j} in the photo`);
        ts.push(roundS.thicknessOf(want));
      }
      // The row's room: the 5th percentile of OD(t_s) − OD(t_min), the sorted value at index ⌊0.05 · (n − 1)⌋.
      const sorted = ts.map((t) => od(t) - od(tMin)).sort((a, b) => a - b);
      rows.push({ j, theta, lack, sumP: sumP0, ts, room: sorted[Math.floor(0.05 * (sorted.length - 1))] });
    }
    assert.ok(pointWorst <= 1e-9, `${name}: photo points ${pointWorst} pixels apart`);
    assert.ok(lightWorst <= 1e-12, `${name}: the sums ${lightWorst} apart`);
    // About ±3 rows at the defaults fall within 1 mm / R in θ.
    const spacing = rows[1].theta - rows[0].theta;
    assert.equal(Math.floor(1 / R / spacing), 3, `${name}: ${1 / R / spacing} rows to 1 mm / R`);
    let cutWorst = 0, made = 0, short = 0;
    for (const row of rows) {
      // The least room within 1 mm / R in θ, and D′ = min(D, max(0, room)).
      const near = Math.min(...rows.filter((q) => Math.abs(q.theta - row.theta) <= 1 / R + 1e-12).map((q) => q.room));
      const dPrime = Math.min(row.lack, Math.max(0, near));
      const { j } = row;
      assert.ok(Math.abs(s.cone!.lack[j] - row.lack) <= 1e-9, `${name}: row ${j}: D ${s.cone!.lack[j]} for ${row.lack}`);
      assert.ok(Math.abs(s.cone!.room[j] - row.room) <= 1e-12, `${name}: row ${j}: room ${s.cone!.room[j]} for ${row.room}`);
      assert.ok(Math.abs(s.cone!.nearRoom[j] - near) <= 1e-12, `${name}: row ${j}: the least room near ${s.cone!.nearRoom[j]} for ${near}`);
      assert.ok(Math.abs(s.cone!.made[j] - dPrime) <= 1e-9, `${name}: row ${j}: D′ ${s.cone!.made[j]} for ${dPrime}`);
      if (dPrime > 0) made++;
      if (dPrime < row.lack - 1e-12) short++;
      let cut = 0;
      for (let i = 0; i < n; i++) {
        // d = OD(t_s) − D′, kept within OD(t_min) to OD(t_max); t = T⁻¹(e^(−d)), rounded to 0.001 mm.
        const d = od(row.ts[i]) - dPrime;
        if (d < od(tMin) && row.ts[i] > tMin) cut++;
        const exact = row.sumP > 0 ? T.inverse(Math.exp(-Math.min(od(tMax), Math.max(od(tMin), d)))) : tMin;
        const t = s.thickness[j * n + i];
        assert.ok(Math.abs(t - exact) <= 0.0005 + 1e-9, `${name}: sample ${i}, ${j}: ${t} for ${exact}`);
        assert.ok(t >= tMin && t <= tMax);
      }
      // DA-40: the make-up cuts to t_min at most the row's lightest 5%, those under its room.
      assert.ok(cut <= 0.05 * n, `${name}: row ${j}: ${cut} of ${n} samples cut to t_min`);
      cutWorst = Math.max(cutWorst, cut / n);
    }
    assert.ok(made > 50, `${name}: ${made} rows made up`);
    if (name === 'Jupiter') assert.ok(short > 20 && cutWorst > 0.04, `Jupiter: ${short} rows made up short of D, the most cut ${cutWorst}`);
    if (name === 'grey') {
      // The grey wall grows thinner toward the tip. Just past θ_p the cone, leaning toward the bulb, passes a little more
      // light than the round globe above it (Σ_s / Σ_p down to 0.9996), so the wall first thickens by one step of
      // 0.001 mm; from where Σ_s / Σ_p passes 1 on, it never thickens, and the tip is the thinnest.
      const first = s.thetas.findIndex((theta) => theta >= thetaP);
      const past = s.thetas.findIndex((_, j) => j >= first && s.cone!.sumS[j] >= s.cone!.sumP[j] && j > first + 1);
      for (let j = first + 1; j <= g.nV; j++) {
        assert.ok(s.thickness[j * n] <= s.thickness[(j - 1) * n] + (j <= past ? 0.001 + 1e-9 : 0), `grey: row ${j} thicker than the row above`);
        assert.ok(s.thickness[j * n] <= s.thickness[first * n] + 0.001 + 1e-9);
      }
      assert.ok(past - first > 5 && g.nV - past > 50, `grey: Σ_s / Σ_p passes 1 at row ${past}, ${past - first} rows into the cone`);
      assert.ok(s.thickness[g.nV * n] < s.thickness[first * n] - 0.5, 'grey: the tip much thinner than at θ_p');
    }
  }
});

// ---- DA-41: exports with the pointed pole off as commit a631521 made them.

/** Each export's size and SHA-256 as commit a631521, before dome v1.15, wrote it: the photo 200 × 200 of sRGB 128 grey, or input P4. */
const A631521: Record<string, Record<'3mf' | 'stl', { bytes: number; sha256: string }>> = {
  cylinder: { '3mf': { bytes: 12539166, sha256: '632bca5487b784d2a4db013838572e33544bf80432b4736fd6b0896090658011' }, stl: { bytes: 61379584, sha256: '8fd2982ca21d1147fd15883fe821388e7425b8d690e4fbbdc56926a458f63ef0' } },
  nightlight: { '3mf': { bytes: 1573978, sha256: 'fa96ff2b3a65a76fa0da190807aee0481bad030d7787dc15fff14ddbf09f2af7' }, stl: { bytes: 11536684, sha256: 'b5876c239d76cbed7b2daf2bec542f88a846e8f3e066e3f566fa19db2031f959' } },
  strip: { '3mf': { bytes: 2185, sha256: '55c3ed426c03717dec5d4f9522fd2bc73c47012ac4d8f713285c77869e24ee5f' }, stl: { bytes: 7684, sha256: 'bb903268393adda81487c9cf151027827a4c0d50d069249386e347444e0b69d9' } },
  dome: { '3mf': { bytes: 24513814, sha256: '78dd7089aecc3bf239d1b2b98eff340b3a381a0b0d0138b3fa41987e03408a53' }, stl: { bytes: 121912084, sha256: 'a6f362151072fbbc4a5a50009c4aa8315c1615cebec3a5944bcf9a18f91f86db' } },
  'dome-moon': { '3mf': { bytes: 27251011, sha256: 'eee35779407db4131612c51760abe1cab4604a4072e270d66bad20c9717c2bcb' }, stl: { bytes: 121912084, sha256: '2a5d0b9b363c5aeceac0f3a559b4c32b6d2eb766a684b830b1ec5a198d62bb24' } },
};

/** ND-01, ND-02: the cylinder's and the shade's defaults at a631521, which made the files above. */
const A631521_DEFAULTS = { cylinder: { height: 100, hubHole: 30, fitterThickness: 3 }, nightlight: { openingAngle: 130, clipHeight: 1.5, clipWall: 2, standoff: 22, cornerRadius: 6 } };

/** ND-01, ND-02: the same two at their defaults since 16 December 2026, as this build made them. */
const NEW_DEFAULTS: Record<string, Record<'3mf' | 'stl', { bytes: number; sha256: string }>> = {
  cylinder: { '3mf': { bytes: 14860979, sha256: 'd08a6a15c2ba3f7270895e290ba4e297a2aa38b88bdea7a28b622a59228649cc' }, stl: { bytes: 72692584, sha256: '8885729adfce88430a4df290a55ca7454b751aa7232ca6c300e82294b770e667' } },
  nightlight: { '3mf': { bytes: 1566872, sha256: 'b974b5f9811d27894c3cec0f97129fdc5858777774c914350ecad24b930e17aa' }, stl: { bytes: 11537484, sha256: '9d809812da0b3bd34c3a724d45cceb5c470647388c1773d933097c2a5723e039' } },
};

async function exportsOf(mesh: Mesh, job: string): Promise<Record<'3mf' | 'stl', { bytes: number; sha256: string }>> {
  const out = {} as Record<'3mf' | 'stl', { bytes: number; sha256: string }>;
  // The export needs only that the mesh passed; these meshes pass their own shapes' tests.
  const passed = { pass: true, failed: null } as unknown as Validation;
  for (const format of ['3mf', 'stl'] as const) {
    const sink = new MemorySink();
    await exportMesh(mesh, passed, format, job, async () => sink);
    const bytes = sink.bytes();
    out[format] = { bytes: bytes.length, sha256: sha256(bytes) };
  }
  return out;
}

test('DA-41: every shape at its defaults, and the dome with the pointed pole off, export byte for byte as commit a631521 did, the cylinder and the shade at the defaults it had; and at their new defaults as this build does', { timeout: 900000 }, async () => {
  const photo = grey();
  assert.deepEqual(await exportsOf((await buildCylinder(photo, A631521_DEFAULTS.cylinder)).mesh, 'grey-cylinder'), A631521.cylinder, 'cylinder');
  assert.deepEqual(await exportsOf((await buildNightlight(photo, A631521_DEFAULTS.nightlight)).mesh, 'grey-nightlight'), A631521.nightlight, 'nightlight');
  assert.deepEqual(await exportsOf((await buildCylinder(photo, {})).mesh, 'grey-cylinder'), NEW_DEFAULTS.cylinder, 'the cylinder at its new defaults');
  assert.deepEqual(await exportsOf((await buildNightlight(photo, {})).mesh, 'grey-nightlight'), NEW_DEFAULTS.nightlight, 'the shade at its new defaults');
  assert.deepEqual(await exportsOf(buildStrip(), 'lithophun-calibration-strip'), A631521.strip, 'strip');
  assert.equal(DOME_DEFAULTS.pointedPole, false);
  assert.deepEqual(await exportsOf(roundGrey().mesh, 'grey-dome'), A631521.dome, 'dome');
  assert.deepEqual(await exportsOf(buildDome(await moon(), { photoKind: 'map' }).mesh, 'moon-dome'), A631521['dome-moon'], 'the Moon dome');
});

const jobOf = (file: Uint8Array) => JSON.parse(new TextDecoder().decode(readStoredZip(file)[0].data));

/** A dome project at the defaults with the P1 photo; `settings` changes some. */
async function domeProject(settings: Partial<DomeSettings> = {}): Promise<Project> {
  const bytes = new Uint8Array(await readFile(P1));
  const photo = decodePng(bytes, inflateSync);
  const all: Record<string, unknown> = {};
  for (const f of SHAPE_FIELDS.dome) all[f.key] = (DOME_DEFAULTS as unknown as Record<string, unknown>)[f.key];
  return {
    shape: 'dome',
    settings: { ...all, ...settings },
    tone: { tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1, curve: 'linear', polarity: 'positive', profile: GENERIC_WHITE },
    lighting: { lampInPlace: true, lampZ: null, socketShade: 30, backlight: true, level: 5, lampTemperature: 2700, filamentColour: '#ffffff' },
    format: '3mf',
    photo: { file: 'P1-bad-cats-27970984816-cropped-2025.png', bytes, width: photo.width, height: photo.height },
  } as Project;
}

/** A project file with its job.json changed. */
async function edited(file: Uint8Array, change: (job: Record<string, Record<string, unknown>>) => void): Promise<Uint8Array> {
  const job = jobOf(file);
  change(job);
  const entries = readStoredZip(file).map((e) => ({ name: e.name, data: e.data.slice() }));
  entries[0].data = new TextEncoder().encode(JSON.stringify(job, null, 2));
  const { ZipWriter } = await import('../src/zip.js');
  const sink = new MemorySink();
  const zip = new ZipWriter(sink);
  for (const e of entries) await zip.addBytes(e.name, e.data, 'stored');
  await zip.finish();
  return sink.bytes();
}

test('DA-41, DM-111: a dome project saved before version 1.15 opens with the pointed pole off and κ at 60°, and saves with both keys; one with them keeps them', async () => {
  // Version 2, from version 1.6's page.
  const v2 = await readProject(new Uint8Array(await readFile('test/fixtures/dome-v16/map-north-up-120.lthp')));
  assert.deepEqual([v2.settings.pointedPole, v2.settings.pointAngle], [false, 60]);
  // Version 3 without the two keys, as the page wrote it before version 1.15.
  const saved = await projectBytes(await domeProject());
  const before = await edited(saved, (j) => {
    delete j.dome.pointed_pole;
    delete j.dome.point_angle;
  });
  const opened = await readProject(before);
  assert.deepEqual([opened.settings.pointedPole, opened.settings.pointAngle, opened.notes], [false, 60, []]);
  const again = jobOf(await projectBytes(opened));
  assert.equal(again.lithophun_job, 3);
  assert.deepEqual([again.dome.pointed_pole, again.dome.point_angle], [false, 60]);
  // Saved with the pole on: both keys kept, the Node command's settings with them (DM-111).
  const on = await projectBytes(await domeProject(pointed(52.5)));
  assert.deepEqual([jobOf(on).dome.pointed_pole, jobOf(on).dome.point_angle], [true, 52.5]);
  const back = await readProject(on);
  assert.deepEqual([back.settings.pointedPole, back.settings.pointAngle], [true, 52.5]);
  assert.deepEqual([projectSettings(back).pointedPole, projectSettings(back).pointAngle], [true, 52.5]);
  // Each key's value is checked: a switch, and an angle within 45 to 60° (DM-105 v1.16).
  await assert.rejects(readProject(await edited(on, (j) => (j.dome.pointed_pole = 'yes'))), Refusal);
  await assert.rejects(readProject(await edited(on, (j) => (j.dome.point_angle = 61))), (e: unknown) => e instanceof Refusal && /point angle/.test(e.message));
});

test('DA-42: the pointed pole with inside relief, or with a 30 mm vent hole, is refused from a project file and from the Node command, naming the setting; on the page the switch turns off and is disabled, with DM-50\'s hint', { timeout: 600000 }, async () => {
  const named = (e: unknown) => e instanceof Refusal && e.rule === 'DM-39' && /^DM-39: pointed pole needs/.test(e.message);
  const out = 'build/test-out/dome-pointed-refused';
  await rm(out, { force: true, recursive: true });
  await mkdir(out, { recursive: true });
  const { writeFile } = await import('node:fs/promises');
  for (const [k, bad] of [{ reliefSide: 'inside' as const }, { ventHole: 30 }].entries()) {
    assert.throws(() => buildDome(grey(), { ...pointed(60), ...bad }), named);
    // A project file: the page saves whatever the settings are (PJ-10), and opening the file refuses it.
    const file = await projectBytes(await domeProject({ ...pointed(60), ...bad }));
    assert.equal(jobOf(file).dome.pointed_pole, true);
    await assert.rejects(readProject(file), named);
    // The Node command, with the project file, and with its own options.
    await writeFile(`${out}/refused-${k}.lthp`, file);
    const run = spawnSync('node', ['build/src/cli/lithophun.js', '--project', `${out}/refused-${k}.lthp`, '--out', out], { encoding: 'utf8' });
    assert.notEqual(run.status, 0, run.stdout);
    assert.match(run.stdout + run.stderr, /Refused\. Pointed pole needs/);
  }
  // The point angle outside its range is refused, naming it (DM-105), whether the pole is on or off (UA-03).
  for (const pointedPole of [true, false]) {
    assert.throws(() => buildDome(grey(), { pointedPole, pointAngle: 44, pitch: 1.5 }), (e: unknown) => e instanceof Refusal && e.rule === 'DM-105' && /point angle 44/.test(e.message));
    assert.throws(() => buildDome(grey(), { pointedPole, pointAngle: 60.01, pitch: 1.5 }), (e: unknown) => e instanceof Refusal && e.rule === 'DM-105');
  }
  assert.deepEqual([POINT_ANGLE.lo, POINT_ANGLE.hi, numericSetting('dm-point-angle').lo, numericSetting('dm-point-angle').hi], [45, 60, 45, 60]);
  // The Node command's own options: refused, naming the setting, and no file written.
  for (const more of [['--relief', 'inside'], ['--vent', '30']]) {
    const run = spawnSync('node', ['build/src/cli/lithophun.js', 'dome', P1, '--pitch', '1.5', '--pointed-pole', ...more, '--format', 'stl', '--out', out], { encoding: 'utf8' });
    assert.notEqual(run.status, 0, run.stdout);
    assert.match(run.stdout + run.stderr, /Refused\. Pointed pole needs/);
  }
  const { readdir } = await import('node:fs/promises');
  assert.deepEqual((await readdir(out)).filter((f) => !f.endsWith('.lthp')), [], 'no file written');
  await rm(out, { force: true, recursive: true });
  // The page: the switch, its hint, and the rule that turns it off and disables it with inside relief or a vent hole.
  const html = new TextDecoder().decode(await readFile('web/index.html'));
  assert.ok(html.includes('<label class="switch-row"><span>Pointed pole</span><input id="dm-pointed" type="checkbox" role="switch" class="switch" form="choices" autocomplete="off"></label>'));
  assert.ok(html.includes('<div id="dm-pointed-hint" class="hint">Prints without supports: the bottom of the globe comes to a shallow point. Seen from below, the picture looks as it does on a round globe.</div>'));
  const main = new TextDecoder().decode(await readFile('web/main.ts'));
  assert.ok(main.includes("const pointAllowed = choice('dm-relief') === 'outside' && !(num('dm-vent') > 0);"));
  assert.ok(main.includes('if (!pointAllowed) pointed.checked = false;') && main.includes('pointed.disabled = !pointAllowed;'));
  assert.ok(main.includes("const POINTED_NEEDS = 'Needs outside relief and no vent hole.';"));
});

test('DA-43, DM-50, DM-61, DM-112: the note beside the export button, the Node command\'s note, and the printing guide\'s Supports and Layer height lines, for the pointed pole at 55° and at 60°, word for word, with the layers each needs; the slider\'s hint and the point\'s height, on the angle in use', { timeout: 600000 }, async () => {
  // DM-61 v1.16: over 55°, layers of 0.1 mm or finer; at 55° or less, the printing guide's 0.12 mm.
  const FINE = " Print it with layers of 0.1 mm or finer, so that the point's walls rest on the layer below.";
  const COARSE = ' Layers of 0.12 mm or finer will do.';
  const note = (k: number) =>
    `No supports: the pointed pole closes the top of the print at ${k}° from upright, so nothing needs holding up. Turn supports off in the slicer. The printing guide says the same.${k > 55 ? FINE : COARSE}`;
  const line = (k: number) => `- Supports: none. The bottom of the globe, the top of the print, comes to a point whose sides lean ${k}° from upright, so nothing closes over flat. Turn supports off in the slicer.`;
  // DM-112 v1.16: over 55°, the Layer height line says why; at 55° or less, it is PG-05's.
  const layers = (k: number) =>
    k > 55 ? `- Layer height: 0.1 mm or finer, so that the point's walls, leaning ${k}° from upright, rest on the layer below.` : '- Layer height: 0.12 mm or finer. Finer layers show more of the picture.';
  assert.ok(note(60).endsWith(FINE) && note(55).endsWith(COARSE) && layers(55) !== layers(60));
  for (const k of [55, 60]) {
    assert.equal(pointedNote(k), note(k));
    assert.equal(supportsNote({ pointedPole: true, pointAngle: k }), note(k));
    const m = buildDome(grey(), { ...pointed(k), pitch: 1.5 });
    const guide = printingGuide(domeFacts(m, 'grey-dome'), '3mf', 2700).split('\n');
    assert.ok(guide.includes(line(k)), guide.join('\n'));
    assert.ok(guide.includes(layers(k)), guide.join('\n'));
    assert.equal(guide.filter((l) => l.startsWith('- Layer height:')).length, 1);
    assert.ok(!guide.join('\n').includes('tree(auto)'), 'none of the round dome\'s supports');
  }
  // The round dome's guide keeps PG-05's line.
  assert.ok(printingGuide(domeFacts(buildDome(grey(), { pitch: 1.5 }), 'grey-dome'), '3mf', 2700).split('\n').includes(layers(55)));
  assert.equal(supportsNote({ pointedPole: false, pointAngle: 60 }), SUPPORTS_NOTE);
  for (const k of [45, 52.5, 55.01, 57.5]) assert.equal(pointedNote(k), note(k), `κ ${k}`);
  // The Node command prints the note, and its guide the line, with the angle as set.
  const out = 'build/test-out/dome-pointed-note';
  await rm(out, { force: true, recursive: true });
  await mkdir(out, { recursive: true });
  for (const k of [55, 60]) {
    const run = spawnSync('node', ['build/src/cli/lithophun.js', 'dome', P1, '--pitch', '1.5', '--pointed-pole', '--point-angle', String(k), '--format', 'stl', '--guide', '--out', out], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.ok(run.stdout.split('\n').includes(`Supports: ${note(k)}`), run.stdout);
    assert.ok(!run.stdout.includes('threshold angle'), run.stdout);
    const guide = new TextDecoder().decode(await readFile(`${out}/P1-bad-cats-27970984816-cropped-2025-dome-printing-guide.txt`));
    assert.ok(guide.split('\n').includes(line(k)), guide);
    assert.ok(guide.split('\n').includes(layers(k)), guide);
  }
  const help = spawnSync('node', ['build/src/cli/lithophun.js', '--help'], { encoding: 'utf8' }).stdout;
  assert.match(help, /--pointed-pole\s+the globe's bottom/);
  assert.match(help, /--point-angle DEG\s+how far the point's sides lean from upright/);
  assert.match(help, /\(45 to 60,\s+default 60\)/);
  await rm(out, { force: true, recursive: true });
  // DM-50: the page's note beside the export button follows supportsNote, and the slider's hint ends with the point's
  // height at this size, to 0.1 mm, for the angle in use: a refused angle, or sphere diameter, leaves both as they were.
  const html = new TextDecoder().decode(await readFile('web/index.html'));
  assert.ok(html.includes("<div class=\"hint\">How far the point's sides lean from upright. 60° prints without supports with layers of 0.1 mm or finer, and 55° with layers of 0.12 mm; a smaller angle makes the point taller. <span id=\"dm-point-rise\">At this size the point rises 11.6 mm.</span></div>"));
  const main = new TextDecoder().decode(await readFile('web/main.ts'));
  assert.ok(main.includes("setText($('dm-supports'), supportsNote({ pointedPole: pointed.checked, pointAngle: pointInUse.angle }));"));
  assert.ok(main.includes("if (inItsRange('dm-point-angle')) pointInUse.angle = num('dm-point-angle');"));
  assert.ok(main.includes("if (inItsRange('dm-sphere')) pointInUse.sphere = num('dm-sphere');"));
  assert.ok(main.includes('return checkValue(s, num(id), rangeOf(s, settingValue)) === null;'));
  assert.ok(main.includes("setText($('dm-point-rise'), `At this size the point rises ${pointRise(pointInUse.sphere, pointInUse.angle).toFixed(1)} mm.`);"));
  assert.equal(main.split("num('dm-point-angle')").length - 1, 2, 'read only for the angle in use, and for the build');
});

/** The HTML inside `<div id="…">`, up to its own closing tag. */
function divInner(html: string, id: string): string {
  const open = `<div id="${id}">`;
  const start = html.indexOf(open);
  assert.ok(start >= 0 && html.indexOf(open, start + 1) < 0, id);
  const re = /<div\b|<\/div>/g;
  re.lastIndex = start + open.length;
  let depth = 1;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[0] === '</div>' ? -1 : 1;
    if (depth === 0) return html.slice(start + open.length, m.index);
  }
  throw new Error(`${id} is not closed`);
}

test('DM-50 v1.16, TB-02: the border\'s width, style and thickness on a tab of their own, Border, after Finish, which keeps the pitch, the switch and the point angle; the tab buttons narrow enough for two rows (TB-03)', async () => {
  const tabs = tabsFor('inputs', 'dome');
  assert.deepEqual(tabs.map((t) => t.label), ['Start', 'Holder', 'Bulb', 'Globe', 'Circle', 'Place', 'Neck', 'Vent', 'Finish', 'Border', 'Tone', 'Adjust', 'Filament']);
  const finishTab = tabs.findIndex((t) => t.id === 'dm-finish');
  assert.deepEqual([tabs[finishTab].parts, tabs[finishTab + 1].id, tabs[finishTab + 1].parts], [['part-dm-finish'], 'dm-border', ['part-dm-border']]);
  const html = new TextDecoder().decode(await readFile('web/index.html'));
  const finish = divInner(html, 'part-dm-finish'), border = divInner(html, 'part-dm-border');
  for (const id of ['dm-pitch', 'dm-pointed', 'dm-point-field', 'dm-point-angle', 'dm-point-rise']) assert.ok(finish.includes(`id="${id}"`) && !border.includes(`id="${id}"`), id);
  for (const at of ['id="dm-border-width"', 'id="dm-border-width-slider"', 'name="dm-border-style"', 'id="dm-border-thickness"', 'id="dm-border-thickness-slider"']) {
    assert.ok(border.includes(at) && !finish.includes(at), at);
  }
  assert.equal((border.match(/class="field"/g) ?? []).length, 3, 'the border\'s three settings and nothing else');
  assert.ok(html.indexOf('<div id="part-dm-border">') > html.indexOf('<div id="part-dm-finish">'));
  // TB-03: with 5 px each side, the dome's thirteen tab buttons keep to two rows at 1,280 × 760, as estimated.
  const css = new TextDecoder().decode(await readFile('web/style.css'));
  assert.ok(css.includes('.tabs button { font-size: 12px; padding: 4px 5px;'));
});

test('DM-79 v1.15: half the dome jobs within the limits draw the pointed pole on, with outside relief and no vent hole; the tenth job draws it across its full range', () => {
  let on = 0, within = 0, full = 0, fullOn = 0, refusable = 0;
  for (let index = 0; index < 1000; index++) {
    const job = randomJob('dome', 20261215, index, 1.0);
    const s = job.settings as Partial<DomeSettings>;
    if (job.mount === 'within limits') {
      within++;
      if (s.pointedPole === undefined) continue;
      on++;
      assert.equal(s.pointedPole, true);
      assert.deepEqual([s.reliefSide, s.ventHole], ['outside', 0], `job ${index}`);
    } else {
      full++;
      assert.equal(typeof s.pointedPole, 'boolean');
      if (s.pointedPole) {
        fullOn++;
        if (s.reliefSide === 'inside' || (s.ventHole ?? 0) > 0) refusable++;
      }
    }
    if (s.pointedPole !== undefined) assert.ok(s.pointAngle! >= 45 && s.pointAngle! <= 60, `job ${index}: κ ${s.pointAngle}`);
  }
  assert.ok(on > 0.4 * within && on < 0.6 * within, `${on} of ${within} within the limits pointed`);
  assert.ok(fullOn > 0.3 * full && fullOn < 0.7 * full && refusable > 0, `${fullOn} of ${full} full-range jobs pointed, ${refusable} of them refusable`);
  // Which way a job draws comes from its own draws (BJ-10).
  assert.deepEqual(randomJob('dome', 20261215, 7, 1.0), randomJob('dome', 20261215, 7, 1.0));
});

test('DM-86, DM-106: the preview of the pointed dome: its relief on the cone, each cone sample lit at its smooth point with the normal −m(φ), and the smooth face drawn on the cone past θ_p; the round dome\'s as before', () => {
  const k = 60, thetaP = Math.PI / 2 + k * DEG;
  const pv = previewDome(grey(), { ...pointed(k), pitch: 1.0 });
  const face = pv.smooth!;
  assert.equal(face.cone, thetaP);
  const R = face.r;
  // The smooth face's points: on the sphere before θ_p, on the cone after it, and the tip at the pole.
  for (let j = 0; j < face.rows; j++) {
    const v = face.v0 + j * face.dv;
    const p = smoothPoint(face, 0, j, pv.positions);
    const want = v > thetaP ? R / Math.cos(v - thetaP) : R;
    assert.ok(Math.abs(Math.hypot(...p) - want) < 1e-9, `row ${j}`);
  }
  assert.ok(near(smoothPoint(face, 0, face.rows - 1, pv.positions), [0, 0, -R / Math.sin(k * DEG)]) < 1e-9);
  // The relief grid's vertices: rows on the cone lie t along m(φ) from their smooth point, and are lit there.
  const s = domeSamples(grey(), { ...pointed(k), pitch: pv.pitch });
  const g = s.geometry, n = g.nU;
  let cone = 0;
  for (let j = 0; j < g.nV; j++) {
    if (s.thetas[j] < thetaP) continue;
    cone++;
    for (let i = 0; i < n; i += 13) {
      const v = j * n + i, phi = s.phis[i], t = s.thickness[v], mm = direction(thetaP, phi);
      const c = conePoint(R, thetaP, s.thetas[j]);
      const smooth: V3 = [c.rho * Math.sin(phi), -c.rho * Math.cos(phi), c.z];
      const at = (a: Float32Array): V3 => [a[3 * v], a[3 * v + 1], a[3 * v + 2]];
      assert.ok(near(at(pv.positions), [smooth[0] + t * mm[0], smooth[1] + t * mm[1], smooth[2] + t * mm[2]]) < 1e-4);
      assert.ok(near(at(pv.litPoint), smooth) < 1e-4);
      assert.ok(near(at(pv.litNormal), [-mm[0], -mm[1], -mm[2]]) < 1e-6);
    }
  }
  assert.ok(cone > 5);
  assert.ok(near([pv.positions[3 * g.nV * n], pv.positions[3 * g.nV * n + 1], pv.positions[3 * g.nV * n + 2]], [0, 0, -(R + s.thickness[g.nV * n]) / Math.sin(k * DEG)]) < 1e-4);
  // DM-106: the preview's size reaches the point.
  assert.ok(Math.abs(pv.size[2] - (g.zTop + (R + 3) / Math.sin(k * DEG))) < 1e-9);
  // Without the pointed pole the smooth face has no cone, and roundAbove is the identity on the sphere's own points.
  assert.equal(previewDome(grey(), { pitch: 1.0 }).smooth!.cone, undefined);
  for (const theta of [100, 150, 179.5]) assert.ok(Math.abs(roundAbove(75, 75 * Math.sin(theta * DEG)) - theta * DEG) < 1e-12);
});
