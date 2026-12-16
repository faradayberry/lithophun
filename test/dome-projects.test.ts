// DA-28 (DM-98): project files saved by an earlier version of the page,
// version 2 of the job file, `lithophun_job` 2: a dome job for each Map
// placement of DA-24 and a Disc job, saved with the earlier placement's code
// (its DM-25's map orientation, a face tilt of 0 to 90° and a photo turn),
// with that code's relief thicknesses of each job's export. Each opens with
// DM-98's three angles and
// its photo, and every other setting as it was; its export's relief
// thicknesses agree with version 1.6's; saved again, it is version 3. PT-06's
// version 4 is in test/projects.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { buildDome } from '../src/dome.js';
import { decodePng } from '../src/png.js';
import { exportMesh } from '../src/export.js';
import { MemorySink } from '../src/sink.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { Refusal } from '../src/refusal.js';
import { ZipWriter } from '../src/zip.js';
import { FOLLOWS_T_MAX, projectBytes, projectSettings, readProject, readStoredZip, SHAPE_FIELDS } from '../src/project.js';

const DIR = 'test/fixtures/dome-v16';
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const files = JSON.parse(text(await readFile(`${DIR}/jobs.json`))) as string[];
const thicknessFile = new Uint8Array(await readFile(`${DIR}/thickness.bin`));

declare const process: { stdout: { write(text: string): boolean } };

/** Version 1.6's relief thicknesses of each job's export, in mm, in jobs.json's order. */
const version16: Float64Array[] = (() => {
  const raw = inflateSync(thicknessFile);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const out: Float64Array[] = [];
  for (let p = 0; p < raw.length; ) {
    const count = view.getUint32(p, true);
    p += 4;
    const t = new Float64Array(count);
    for (let k = 0; k < count; k++, p += 2) t[k] = view.getUint16(p, true) / 10000;
    out.push(t);
  }
  return out;
})();

/** DM-98's table, written out from the specification: φ_c, β and γ for a version 1.6 dome job. */
function table(kind: string, orientation: string, beta1: number, gamma1: number): [number, number, number] {
  if (kind === 'disc') return [0, beta1, gamma1];
  if (orientation === 'north-up') return [-gamma1 + 0, 0, 0];
  if (gamma1 === 0) return [0, 90, 0];
  if (gamma1 > 0 && gamma1 < 180) return [-90, 90 - gamma1, -90];
  if (gamma1 < 0 && gamma1 > -180) return [90, 90 + gamma1, 90];
  return [0, -90, 180];
}

const jobOf = (bytes: Uint8Array) => JSON.parse(text(readStoredZip(bytes)[0].data)) as Record<string, any>;

async function zipOf(entries: { name: string; data: Uint8Array }[]): Promise<Uint8Array> {
  const sink = new MemorySink();
  const zip = new ZipWriter(sink);
  for (const e of entries) await zip.addBytes(e.name, e.data, 'stored');
  await zip.finish();
  return sink.bytes();
}

/** The project file with its job.json changed by `edit`. */
async function edited(bytes: Uint8Array, edit: (job: Record<string, any>) => void): Promise<Uint8Array> {
  const entries = readStoredZip(bytes).map((e) => ({ name: e.name, data: e.data.slice() }));
  const job = JSON.parse(text(entries[0].data));
  edit(job);
  entries[0].data = new TextEncoder().encode(JSON.stringify(job, null, 2));
  return zipOf(entries);
}

const refused = async (bytes: Uint8Array, reason: RegExp) => {
  await assert.rejects(readProject(bytes), (e: unknown) => e instanceof Refusal && e.rule === 'PJ-16' && reason.test(e.message));
};

test('DA-28: version 1.6 project files open with DM-98\'s angles and their photos, export the relief version 1.6 exported within 0.001 mm, and save again as version 3', { timeout: 600000 }, async () => {
  assert.equal(files.length, 13);
  assert.equal(version16.length, files.length);
  let worst = 0;
  for (const [k, file] of files.entries()) {
    const bytes = new Uint8Array(await readFile(`${DIR}/${file}`));
    const old = jobOf(bytes);
    // Saved by the version 1.6 page: version 2, with the map orientation and no facing angle.
    assert.equal(old.lithophun_job, 2, file);
    assert.ok('map_orientation' in old.dome && !('facing_angle' in old.dome), file);
    const want = table(old.dome.photo_kind, old.dome.map_orientation, old.dome.face_tilt, old.dome.photo_turn);
    const project = await readProject(bytes);
    const s = project.settings;
    assert.deepEqual([s.facingAngle, s.faceTilt, s.photoTurn], want, file);
    assert.ok(!('mapOrientation' in s), `${file}: no map orientation`);
    // Every other setting as it was, and the photo.
    for (const f of SHAPE_FIELDS.dome) {
      if (f.key === 'facingAngle' || f.key === 'faceTilt' || f.key === 'photoTurn') continue;
      // DM-111: the pointed pole's two keys, which version 1.6 did not write, open at their defaults.
      const missing = !(f.json in old.dome) && 'missing' in f ? f.missing : undefined;
      assert.deepEqual(s[f.key], missing !== undefined ? missing : f.kind === 'border' && old.dome[f.json] === FOLLOWS_T_MAX ? undefined : old.dome[f.json], `${file}: ${f.json}`);
    }
    assert.equal(project.photo.file, old.photos[0].file);
    assert.equal(sha256(project.photo.bytes), old.photos[0].sha256);
    assert.deepEqual(project.notes, []);

    // The export: valid, and its relief radii, less R, against version 1.6's thicknesses.
    const model = buildDome(decodePng(project.photo.bytes, inflateSync), projectSettings(project) as never);
    const validation = validate(model.mesh, { thickness: model.thickness, tMin: model.settings.tMin, selfIntersection: checkSelfIntersection });
    assert.ok(validation.pass, `${file}: ${String(validation.failed)}`);
    const sink = new MemorySink();
    await exportMesh(model.mesh, validation, '3mf', 'noise-dome', async () => sink);
    assert.ok(sink.bytes().length > 1000);
    const g = model.geometry;
    const then = version16[k];
    assert.equal(then.length, (g.nV + 1) * g.nU, `${file}: the same grid`);
    const relief = model.outerRings.slice(model.outerRings.length - (g.nV + 1)); // outside relief: the outer face's rows
    const p = model.mesh.positions;
    for (let j = 0; j <= g.nV; j++) {
      for (let i = 0; i < g.nU; i++) {
        const point = relief[j] + (j === g.nV && !g.hole ? 0 : i); // the pole is one point
        const r = Math.hypot(p[3 * point] - model.centre[0], p[3 * point + 1] - model.centre[1], p[3 * point + 2] - model.centre[2]);
        worst = Math.max(worst, Math.abs(r - g.R - then[j * g.nU + i]));
      }
    }

    // Saved again: version 3, with the facing angle and no map orientation, and it opens as it was.
    const again = await projectBytes(project);
    const now = jobOf(again);
    assert.equal(now.lithophun_job, 3);
    assert.ok('facing_angle' in now.dome && !('map_orientation' in now.dome), file);
    assert.deepEqual([now.dome.facing_angle, now.dome.face_tilt, now.dome.photo_turn], want);
    assert.deepEqual((await readProject(again)).settings, project.settings);
  }
  assert.ok(worst <= 0.001, `relief thicknesses ${worst} mm apart`);
  process.stdout.write(`# DA-28: ${files.length} version 1.6 project files; relief thicknesses at most ${worst.toExponential(2)} mm from version 1.6's export (stored to 0.0001 mm)\n`);
});

test('DA-28, DM-98: a version 3 file holding map_orientation is refused for an unknown key; a version 2 dome job keeps version 1.6\'s face tilt range', async () => {
  const v2 = new Uint8Array(await readFile(`${DIR}/map-centre-down-45.lthp`));
  const v3 = await projectBytes(await readProject(v2));
  await refused(await edited(v3, (j) => (j.dome.map_orientation = 'north-up')), /"dome" has a key this page does not know: "map_orientation"/);
  await refused(await edited(v2, (j) => (j.dome.facing_angle = 0)), /"dome" has a key this page does not know: "facing_angle"/);
  await refused(await edited(v3, (j) => delete j.dome.facing_angle), /"dome" is missing the key "facing_angle", which it needs/);
  await refused(await edited(v2, (j) => (j.dome.face_tilt = -10)), /dome\.face_tilt \(face tilt\) is -10°, outside the range of 0 to 90° that a version 2 job allows/);
  await refused(await edited(v3, (j) => (j.dome.face_tilt = -90.5)), /dome\.face_tilt \(face tilt\) is -90\.5°, outside its range of -90 to 90° \(DM-06\)/);
  await refused(await edited(v3, (j) => (j.dome.facing_angle = 181)), /dome\.facing_angle \(facing angle\) is 181°, outside its range of -180 to 180° \(DM-92\)/);
  // In version 3 a face tilt below the horizontal is a placement like any other.
  const up = await readProject(await edited(v3, (j) => (j.dome.face_tilt = -35)));
  assert.equal(up.settings.faceTilt, -35);
  // LK-03's lamp colour is version 2's alone.
  await refused(await edited(v3, (j) => {
    delete j.lighting.lamp_temperature;
    j.lighting.lamp_colour = '#ffd9a0';
  }), /"lighting" has a key this page does not know: "lamp_colour"/);
});

test('DA-28, PJ-18: the Node command opens a version 1.6 dome project and exports it', { timeout: 600000 }, async () => {
  const out = 'build/test-out/da28';
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const run = spawnSync('node', ['build/src/cli/lithophun.js', '--project', `${DIR}/map-north-up-120.lthp`, '--out', out], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /facing angle -120°, face tilt 0°, photo turn 0°/);
  const file = new Uint8Array(await readFile(`${out}/noise-map-dome.3mf`));
  assert.ok(file.length > 1000);
});
