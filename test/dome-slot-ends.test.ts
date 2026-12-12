// Dome light v1.14: each slot's end nearer the globe is a V whose sides rise at
// 45°, so that printed upside down nothing closes over a slot flat (DM-26,
// DM-38); a slot must be at least L_s tall (DM-27, DM-101, DM-102); and DM-61's
// note gives the support angle as each kind of slicer measures it. DA-34,
// DA-35 and DA-37 run here; DA-12's V is checked in test/dome.test.ts, and
// DA-36, against version 1.13's files, was run once with both builds and is
// recorded with its results.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, rm, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { buildDome, checkDome, DOME_DEFAULTS, SUPPORTS_NOTE, type DomeModel, type DomeSettings } from '../src/dome.js';
import { previewDome } from '../src/preview-mesh.js';
import { Refusal } from '../src/refusal.js';
import { settingsFor } from '../src/ui-settings.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import type { Rgba8 } from '../src/png.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';

/** DA-01's photo: uniform grey. */
function grey(): Rgba8 {
  return { width: 200, height: 200, data: new Uint8Array(200 * 200 * 4).fill(128) };
}

type V3 = [number, number, number];
const phiOf = (m: DomeModel, i: number) => -Math.PI + (2 * Math.PI * i) / m.geometry.nU;

/** A point of the exported mesh in the hanging frame of DM-30: centre at the origin, neck up. */
function hanging(m: DomeModel, k: number): V3 {
  const p = m.mesh.positions;
  return [p[3 * k] - m.centre[0], m.centre[1] - p[3 * k + 1], m.centre[2] - p[3 * k + 2]];
}

function refusalOf(settings: Partial<DomeSettings>): Refusal | null {
  try {
    checkDome({ ...DOME_DEFAULTS, ...settings });
    return null;
  } catch (error) {
    if (error instanceof Refusal) return error;
    throw error;
  }
}

test('DA-34: the job of DA-01 as it is printed: nothing round a slot\'s V faces down at more than 45° from upright, and each V is 1.3 to 1.6 mm deep', { timeout: 600000 }, () => {
  const m = buildDome(grey());
  const g = m.geometry;
  const p = m.mesh.positions, idx = m.mesh.indices;
  // The file is the dome as printed, upside down on its lip (DM-60): z is up. The triangles of the slots' V and of the
  // neck's faces round it are those with a point in a ring at z_a, o4 outside or i2 inside.
  const o4 = m.outerRings[4], i2 = m.innerRings[2];
  const atZa = (k: number) => (k >= o4 && k < o4 + g.nU) || (k >= i2 && k < i2 + g.nU);
  let worst = 0, roofs = 0, count = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
    if (!atZa(a) && !atZa(b) && !atZa(c)) continue;
    count++;
    const e1 = [p[3 * b] - p[3 * a], p[3 * b + 1] - p[3 * a + 1], p[3 * b + 2] - p[3 * a + 2]];
    const e2 = [p[3 * c] - p[3 * a], p[3 * c + 1] - p[3 * a + 1], p[3 * c + 2] - p[3 * a + 2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const nz = n[2] / Math.hypot(n[0], n[1], n[2]);
    if (nz >= 0) continue;
    // A face whose outward normal points down leans over the layer below it, asin(−n_z) from upright.
    const down = (Math.asin(-nz) * 180) / Math.PI;
    worst = Math.max(worst, down);
    if (down > 30) roofs++;
  }
  assert.ok(count > 4 * g.nU, `${count} triangles round the rings at z_a`);
  assert.ok(worst <= 45.5, `a face round a slot's V faces down ${worst.toFixed(3)}° from upright`);
  // The V's own strips close over each slot at close to 45°, two triangles a column, none of them flat.
  const columns = g.slots.reduce((sum, { first, last }) => sum + (last - first), 0);
  assert.equal(roofs, 2 * columns, 'every triangle of the V leans over the slot');
  assert.ok(worst > 44, `the V's steepest overhang ${worst.toFixed(3)}°`);
  // Each V's depth, from its point, the lowest point of the slot's column lines at z_a in the hanging frame, to where
  // its straight sides begin, its first and last column lines.
  for (const { first, last } of g.slots) {
    const z = (i: number) => hanging(m, o4 + i)[2];
    let lowest = Infinity;
    for (let i = first; i <= last; i++) lowest = Math.min(lowest, z(i));
    assert.ok(Math.abs(lowest - g.zA) <= 0.01, `the V's point at z_a, not ${lowest - g.zA} mm above it`);
    for (const side of [first, last]) {
      const depth = z(side) - lowest;
      assert.ok(depth >= 1.3 && depth <= 1.6, `slot ${first}-${last}: the V is ${depth.toFixed(3)} mm deep at column ${side}`);
    }
  }
});

test('DA-35: slot width 6 mm with Slots from 14 mm: Slots to 17.5 mm refused, naming it, since a slot 6 mm wide must be at least 4 mm tall; at 18 mm the dome builds and passes M-40 and M-41', { timeout: 600000 }, async () => {
  // Slots from 14 mm, with Slots to following the neck at 18 mm: accepted.
  assert.equal(refusalOf({ slotWidth: 6, slotsFrom: 14 }), null);
  const refused = refusalOf({ slotWidth: 6, slotsFrom: 14, slotsTo: 17.5 });
  assert.ok(refused && refused.rule === 'DM-102', String(refused?.message));
  assert.equal(refused.message, 'DM-102: slots to 17.5 mm is under 18 mm: at 6 mm wide a slot must be at least 4 mm tall, so it ends at least 4 mm below slots from (14 mm)');
  assert.deepEqual(settingsFor(refused.message, 'dome').map((s) => s.id), ['dm-slots-to']);
  // Slots from, set past Slots to's own end, names Slots from in the same words.
  const from = refusalOf({ slotWidth: 6, slotsFrom: 14.5 });
  assert.ok(from && from.rule === 'DM-101', String(from?.message));
  assert.match(from.message, /^DM-101: slots from 14\.5 mm is over 14 mm: at 6 mm wide a slot must be at least 4 mm tall, so it begins at least 4 mm above slots to \(18 mm\)$/);
  // The Node command refuses it too, in the page's words, and writes nothing.
  const out = 'build/test-out/dome-slot-ends';
  await rm(out, { force: true, recursive: true });
  await mkdir(out, { recursive: true });
  const run = spawnSync('node', ['build/src/cli/lithophun.js', 'dome', P1, '--pitch', '1.5', '--slot-width', '6', '--slots-from', '14', '--slots-to', '17.5', '--format', 'stl', '--out', out], { encoding: 'utf8' });
  assert.notEqual(run.status, 0);
  assert.match(run.stdout + run.stderr, /Refused\. Slots to 17\.5 mm is under 18 mm: at 6 mm wide a slot must be at least 4 mm tall/);
  assert.deepEqual(await readdir(out), []);
  // At 18 mm it builds at the other defaults, and passes M-40 and M-41.
  const m = buildDome(grey(), { slotWidth: 6, slotsFrom: 14, slotsTo: 18 });
  const g = m.geometry;
  assert.ok(Math.abs(g.zB - g.zA - 4) < 1e-9, `the slots ${g.zB - g.zA} mm tall`);
  const validation = validate(m.mesh, { thickness: m.thickness, tMin: m.settings.tMin, selfIntersection: checkSelfIntersection });
  assert.ok(validation.pass, JSON.stringify(validation.failed));
  // Each V leaves the slot straight sides between its raised ends and z_b.
  for (const { first, last } of g.slots) {
    for (const side of [first, last]) {
      const z = hanging(m, m.outerRings[4] + side)[2];
      assert.ok(g.zB - z > 0.5, `slot ${first}-${last}: ${(g.zB - z).toFixed(3)} mm of straight side at column ${side}`);
    }
  }
});

/** DM-61 v1.14's note, word for word. */
const DM61 =
  "Turn on supports for overhangs steeper than 70°: a threshold angle of 20° in Bambu Studio, OrcaSlicer and PrusaSlicer, which measure it from flat, or 70° in Cura. The closed bottom of the dome is the top of the print; tree supports on the build plate only grow up through the bore and hold the top cap from inside. The printing guide gives each slicer's settings.";

test('DA-37: the note beside the export button, and the one the Node command prints, are DM-61\'s word for word; with a 30 mm vent hole neither shows', { timeout: 600000 }, async () => {
  assert.equal(SUPPORTS_NOTE, DM61);
  // The page: the note beside the export button, hidden for any shape but the dome and for a dome with a vent hole.
  const html = new TextDecoder().decode(await readFile('web/index.html'));
  assert.ok(html.includes(`<div id="dm-supports" class="note" hidden>${DM61}</div>`));
  const main = new TextDecoder().decode(await readFile('web/main.ts'));
  assert.ok(main.includes("$('dm-supports').hidden = kind !== 'dome' || num('dm-vent') > 0;"));
  // The Node command: the default dome prints it; with a 30 mm vent hole, not.
  const out = 'build/test-out/dome-supports-note';
  await rm(out, { force: true, recursive: true });
  await mkdir(out, { recursive: true });
  const closed = spawnSync('node', ['build/src/cli/lithophun.js', 'dome', P1, '--pitch', '1.5', '--format', 'stl', '--out', out], { encoding: 'utf8' });
  assert.equal(closed.status, 0, closed.stdout + closed.stderr);
  assert.ok(closed.stdout.split('\n').includes(`Supports: ${DM61}`), closed.stdout);
  const vented = spawnSync('node', ['build/src/cli/lithophun.js', 'dome', P1, '--pitch', '1.5', '--vent', '30', '--format', 'stl', '--out', out], { encoding: 'utf8' });
  assert.equal(vented.status, 0, vented.stdout + vented.stderr);
  assert.ok(!vented.stdout.includes('Supports:') && !vented.stdout.includes('threshold angle'), vented.stdout);
  await rm(out, { force: true, recursive: true });
});

test('DM-38 in the preview: the slots end in the same V, the rings at z_a raised on each slot\'s column lines as in the export', () => {
  // At 0.8 mm the preview's pitch is the job's (PV-07), so its columns are the export's.
  const m = buildDome(grey(), { pitch: 0.8 });
  const g = m.geometry;
  const pv = previewDome(grey(), { pitch: 0.8 });
  const near: V3[] = [];
  for (let k = 0; k < pv.positions.length; k += 3) {
    const q: V3 = [pv.positions[k], pv.positions[k + 1], pv.positions[k + 2]];
    const r = Math.hypot(q[0], q[1]);
    if (q[2] > g.zA - 0.1 && q[2] < g.zA + 3 && r > g.bore / 2 - 0.1 && r < g.neck / 2 + 0.1) near.push(q);
  }
  const has = (x: number, y: number, z: number) => near.some((q) => Math.abs(q[0] - x) <= 1e-3 && Math.abs(q[1] - y) <= 1e-3 && Math.abs(q[2] - z) <= 1e-3);
  for (const { first, last, point } of g.slots) {
    for (let i = first; i <= last; i++) {
      const phi = phiOf(m, i);
      const rise = (g.neck / 2) * Math.abs(phi - phiOf(m, point));
      // The export's points of the V, in the hanging frame, are the preview's.
      assert.ok(Math.abs(hanging(m, m.outerRings[4] + i)[2] - (g.zA + rise)) <= 1e-6);
      for (const rho of [g.neck / 2, g.bore / 2]) {
        assert.ok(has(rho * Math.sin(phi), -rho * Math.cos(phi), g.zA + rise), `the preview's V at column ${i}, radius ${rho}`);
        if (rise > 0.01) assert.ok(!has(rho * Math.sin(phi), -rho * Math.cos(phi), g.zA), `no flat end at column ${i}`);
      }
    }
  }
});
