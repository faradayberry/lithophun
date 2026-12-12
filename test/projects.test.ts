// Project files: PT-04 to PT-07, with job.json
// in version 3 and PT-06 trying version 4 (DM-98).
// PT-01 to PT-03 need the page in a browser, so they are run by hand. The
// version 2 dome jobs of DA-28 are in test/dome-projects.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { decodePng } from '../src/png.js';
import { Refusal } from '../src/refusal.js';
import { CYLINDER_DEFAULTS } from '../src/cylinder.js';
import { NIGHTLIGHT_DEFAULTS } from '../src/nightlight.js';
import { DOME_DEFAULTS } from '../src/dome.js';
import { COLOUR_PANEL_DEFAULTS } from '../src/colour-panel.js';
import { GENERIC_WHITE, type StoredProfileSpec } from '../src/profile.js';
import { pickedProfileSpec, type ColourProfileSpec } from '../src/colour.js';
import { ZipWriter } from '../src/zip.js';
import { MemorySink } from '../src/sink.js';
import { placeProfiles, projectBytes, projectJobName, readProject, readStoredZip, SHAPE_FIELDS, type Project, type ProjectShape, type ZipEntry } from '../src/project.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const DEFAULTS: Record<ProjectShape, Record<string, unknown>> = {
  cylinder: CYLINDER_DEFAULTS as unknown as Record<string, unknown>,
  nightlight: NIGHTLIGHT_DEFAULTS as unknown as Record<string, unknown>,
  dome: DOME_DEFAULTS as unknown as Record<string, unknown>,
  colour: COLOUR_PANEL_DEFAULTS as unknown as Record<string, unknown>,
};

const MEASURED: StoredProfileSpec = { kind: 'stored', name: 'PLA white', points: [[0.4, 0.82], [1.2, 0.55], [2.4, 0.3], [4.8, 0.1]], measured: '2026-12-06' };

/** A job as the page would hold it: every setting of the shape at its default, then `changes`. */
async function job(shape: ProjectShape, changes: Record<string, unknown> = {}, tone: Partial<Project['tone']> = {}): Promise<Project> {
  const bytes = new Uint8Array(await readFile(P1));
  const image = decodePng(bytes, inflateSync);
  const settings: Record<string, unknown> = {};
  for (const f of SHAPE_FIELDS[shape]) settings[f.key] = DEFAULTS[shape][f.key];
  Object.assign(settings, changes);
  return {
    shape,
    settings,
    tone: { tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1, curve: 'linear', polarity: 'positive', profile: GENERIC_WHITE, ...tone },
    lighting: { lampInPlace: true, lampZ: null, socketShade: 30, backlight: true, level: 5, lampTemperature: 2700, filamentColour: '#ffffff' },
    format: '3mf',
    photo: { file: 'P1-bad-cats-27970984816-cropped-2025.png', bytes, width: image.width, height: image.height },
  };
}

async function zipOf(entries: ZipEntry[]): Promise<Uint8Array> {
  const sink = new MemorySink();
  const zip = new ZipWriter(sink);
  for (const e of entries) await zip.addBytes(e.name, e.data, 'stored');
  await zip.finish();
  return sink.bytes();
}

/** The project with its job.json changed by `edit`, the archive otherwise as saved. */
async function edited(bytes: Uint8Array, edit: (job: Record<string, any>) => void): Promise<Uint8Array> {
  const entries = readStoredZip(bytes).map((e) => ({ name: e.name, data: e.data.slice() }));
  const job = JSON.parse(new TextDecoder().decode(entries[0].data));
  edit(job);
  entries[0].data = new TextEncoder().encode(JSON.stringify(job, null, 2));
  return zipOf(entries);
}

test('PT-04: the same job saved twice gives byte-identical project files, holding only the entries of PJ-12', async () => {
  const p = await job('colour', { slots: [{ kind: 'builtin', colour: 'cyan' }, { kind: 'picked', hex: '#E77CCB' }, { kind: 'colour', name: 'Orange PLA', channels: { R: [[0, 0.93], [1, 0.51]], G: [[0, 0.86], [1, 0.095]], B: [[0, 0.95], [1, 0.026]] }, measured: '2026-12-06' }] }, { profile: MEASURED });
  const first = await projectBytes(p);
  const second = await projectBytes(await job('colour', p.settings, p.tone));
  assert.equal(sha256(second), sha256(first));
  // Stored entries in PJ-12's order, with no others: the white profile first, then the slots' in order.
  const entries = readStoredZip(first);
  assert.deepEqual(entries.map((e) => e.name), ['job.json', 'photos/1.png', 'profiles/1.json', 'profiles/2.json', 'profiles/3.json']);
  assert.equal(sha256(entries[1].data), sha256(p.photo.bytes), 'the photo\'s original bytes');
  // EX-05: every entry dated 1 January 1980, 00:00, in its local and central headers.
  const view = new DataView(first.buffer, first.byteOffset, first.byteLength);
  let headers = 0;
  for (let k = 0; k + 4 <= first.length; k++) {
    const sig = view.getUint32(k, true);
    if (sig === 0x04034b50) assert.deepEqual([view.getUint16(k + 8, true), view.getUint16(k + 10, true), view.getUint16(k + 12, true)], [0, 0, 0x21], 'stored, 00:00, 1980-01-01');
    if (sig === 0x02014b50) assert.deepEqual([view.getUint16(k + 10, true), view.getUint16(k + 12, true), view.getUint16(k + 14, true)], [0, 0, 0x21]);
    if (sig === 0x04034b50 || sig === 0x02014b50) headers++;
  }
  assert.ok(headers >= 10);
  const text = new TextDecoder().decode(entries[0].data);
  const data = JSON.parse(text);
  assert.equal(data.lithophun_job, 3); // DM-98
  assert.equal(data.name, 'P1-bad-cats-27970984816-cropped-2025-color-panel');
  assert.deepEqual(data.colour.slots, [{ builtin: 'cyan' }, { picked: '#E77CCB', profile: 'profiles/2.json' }, { profile: 'profiles/3.json' }]);
  assert.deepEqual(data.tone.profile, { profile: 'profiles/1.json' });
  assert.deepEqual(data.photos[0].crop, [0, 0, p.photo.width, p.photo.height]);
  // Every setting is written, even at its default (PJ-13), and the job reads back as it was.
  for (const f of SHAPE_FIELDS.colour) assert.ok(f.json in data.colour, f.json);
  // Opening it changes nothing, so it has no note to give (LK-03).
  const { notes, ...back } = await readProject(first);
  assert.deepEqual(notes, []);
  assert.deepEqual({ ...back, photo: { ...back.photo, bytes: null } }, { ...p, photo: { ...p.photo, bytes: null } });
});

test('PT-05: a project profile with a saved profile\'s name but other points is added with a number after its name, and chosen; the saved one is unchanged', async () => {
  const saved: StoredProfileSpec = { ...MEASURED, points: [[0.4, 0.8], [2.4, 0.33]] };
  const orange: ColourProfileSpec = { kind: 'colour', name: 'Orange PLA', channels: { R: [[0, 0.93], [1, 0.51]], G: [[0, 0.86], [1, 0.095]], B: [[0, 0.95], [1, 0.026]] } };
  const savedOrange: ColourProfileSpec = { ...orange, channels: { ...orange.channels, R: [[0, 0.9], [1, 0.5]] } };
  const p = await readProject(await projectBytes(await job('colour', { slots: [{ kind: 'builtin', colour: 'cyan' }, orange, orange] }, { profile: MEASURED })));
  const placed = placeProfiles(p, [saved], [savedOrange], []);
  assert.equal(placed.white, 'PLA white (2)');
  assert.deepEqual(placed.profiles.map((x) => x.name), ['PLA white', 'PLA white (2)']);
  assert.deepEqual(placed.profiles[0], saved, 'the saved profile is unchanged');
  assert.deepEqual(placed.profiles[1].points, MEASURED.points);
  assert.deepEqual(placed.colourProfiles.map((x) => x.name), ['Orange PLA', 'Orange PLA (2)']);
  assert.deepEqual(placed.colourProfiles[0], savedOrange);
  // Both slots that use the profile take the one added once.
  assert.deepEqual(placed.slots, [{ kind: 'builtin', colour: 'cyan' }, { kind: 'saved', name: 'Orange PLA (2)' }, { kind: 'saved', name: 'Orange PLA (2)' }]);
  assert.deepEqual(placed.added, ['PLA white (2)', 'Orange PLA (2)']);
  // A profile whose name and points match a saved one uses it, and adds nothing.
  const again = placeProfiles(p, [MEASURED], [orange], []);
  assert.equal(again.white, 'PLA white');
  assert.deepEqual(again.added, []);
  assert.deepEqual(again.slots[1], { kind: 'saved', name: 'Orange PLA' });
  // A picked colour stays a picked colour; another shape leaves the colour slots as they were.
  const picked = await readProject(await projectBytes(await job('colour', { slots: [{ kind: 'picked', hex: '#123456' }, { kind: 'builtin', colour: 'magenta' }, { kind: 'builtin', colour: 'yellow' }] })));
  assert.deepEqual(placeProfiles(picked, [], [], []).slots[0], { kind: 'picked', hex: '#123456' });
  assert.equal(placeProfiles(picked, [], [], []).white, null);
  const other = await readProject(await projectBytes(await job('cylinder')));
  assert.deepEqual(placeProfiles(other, [], [], [{ kind: 'saved', name: 'x' }]).slots, [{ kind: 'saved', name: 'x' }]);
});

test('PT-06: lithophun_job 4, a photo byte changed, an unknown key, a needed key missing and a value out of range are each refused, naming the reason', async () => {
  const good = await projectBytes(await job('cylinder', {}, { profile: MEASURED }));
  const opened = await readProject(good); // the file itself opens
  const refused = async (bytes: Uint8Array, reason: RegExp) => {
    await assert.rejects(readProject(bytes), (e: unknown) => e instanceof Refusal && e.rule === 'PJ-16' && reason.test(e.message));
  };
  // DM-98: version 4 in place of version 3, which this page now writes; version 2 of another shape opens as before.
  await refused(await edited(good, (j) => (j.lithophun_job = 4)), /"lithophun_job" is 4; this page opens versions 2 and 3/);
  await refused(await edited(good, (j) => (j.lithophun_job = '3')), /"lithophun_job" is "3"; this page opens versions 2 and 3/);
  assert.deepEqual(await readProject(await edited(good, (j) => (j.lithophun_job = 2))), opened);
  const entries = readStoredZip(good).map((e) => ({ name: e.name, data: e.data.slice() }));
  entries[1].data[entries[1].data.length - 20] ^= 0x01; // one byte of the photo, the archive still sound
  await refused(await zipOf(entries), /photo 1 \(P1-bad-cats-27970984816-cropped-2025\.png\): its bytes do not match its hash/);
  await refused(await edited(good, (j) => (j.tone.sharpness = 1)), /"tone" has a key this page does not know: "sharpness"/);
  await refused(await edited(good, (j) => delete j.lighting.lamp_level), /"lighting" is missing the key "lamp_level", which it needs/);
  await refused(await edited(good, (j) => (j.cylinder.diameter = 500)), /cylinder\.diameter \(diameter\) is 500 mm, outside its range of 20 to 400 mm \(CY-01\)/);
  // And a file that is not a project at all.
  await refused(new TextEncoder().encode('{"lithophun_job": 1}'), /^PJ-16: the file is not a project file: it is not a ZIP archive$/);
  // Nothing is clamped: a value just past its end is refused too.
  await refused(await edited(good, (j) => (j.tone.gamma = 4.0001)), /tone\.gamma \(gamma\) is 4\.0001, outside its range of 0\.25 to 4 \(C-04\)/);
});

/** PT-07: each shape's job, with some settings off their defaults, and the same as the Node command's options. */
const PT07: { shape: ProjectShape; changes: Record<string, unknown>; tone: Partial<Project['tone']>; format: '3mf' | 'stl'; args: string[]; file: (job: string) => string }[] = [
  { shape: 'cylinder', changes: { pitch: 0.8, diameter: 60, height: 50 }, tone: { tMax: 2.6, curve: 'perceptual' }, format: '3mf', args: ['--pitch', '0.8', '--diameter', '60', '--height', '50', '--t-max', '2.6', '--curve', 'perceptual', '--format', '3mf'], file: (j) => `${j}.3mf` },
  { shape: 'nightlight', changes: { pitch: 0.6, width: 50, clip: 'ring', webHeight: 5 }, tone: { polarity: 'negative', gamma: 1.4 }, format: 'stl', args: ['--pitch', '0.6', '--width', '50', '--clip', 'ring', '--web-height', '5', '--polarity', 'negative', '--gamma', '1.4', '--format', 'stl'], file: (j) => `${j}.stl` },
  { shape: 'dome', changes: { pitch: 1.2, sphereDiameter: 120 }, tone: { brightness: 0.2 }, format: '3mf', args: ['--pitch', '1.2', '--sphere', '120', '--brightness', '0.2', '--format', '3mf'], file: (j) => `${j}.3mf` },
  { shape: 'colour', changes: { pitch: 1, layerHeight: 0.1, saturation: 1.2, slots: [{ kind: 'builtin', colour: 'cyan' }, { kind: 'picked', hex: '#E77CCB' }, { kind: 'builtin', colour: 'yellow' }] }, tone: { contrast: 0.3 }, format: 'stl', args: ['--pitch', '1', '--layer-height', '0.1', '--saturation', '1.2', '--slot2', '#E77CCB', '--contrast', '0.3', '--format', 'stl'], file: (j) => `${j}.zip` },
];

for (const c of PT07) {
  test(`PT-07: a ${c.shape} job run with --project gives the same bytes as the same job run directly`, { timeout: 600000 }, async () => {
    const dir = `out/pt07/${c.shape}`;
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    const p = { ...(await job(c.shape, c.changes, c.tone)), format: c.format };
    await writeFile(`${dir}/job.lthp`, await projectBytes(p));
    // WR-77: the color panel is held back; the test hook builds it, so that its code keeps its tests. WR-78: its
    // command is "color".
    const env = c.shape === 'colour' ? { ...process.env, LITHOPHUN_TEST: 'color' } : process.env;
    const viaProject = spawnSync('node', ['build/src/cli/lithophun.js', '--project', `${dir}/job.lthp`, '--out', `${dir}/project`], { encoding: 'utf8', env });
    assert.equal(viaProject.status, 0, viaProject.stdout + viaProject.stderr);
    const shapeArg = c.shape === 'colour' ? 'color' : c.shape;
    const direct = spawnSync('node', ['build/src/cli/lithophun.js', shapeArg, P1, ...c.args, '--out', `${dir}/direct`], { encoding: 'utf8', env });
    assert.equal(direct.status, 0, direct.stdout + direct.stderr);
    const name = c.file(projectJobName(c.shape, p.photo.file));
    const a = new Uint8Array(await readFile(`${dir}/project/${name}`));
    const b = new Uint8Array(await readFile(`${dir}/direct/${name}`));
    assert.ok(a.length > 1000, `${name}: ${a.length} bytes`);
    assert.equal(sha256(a), sha256(b), name);
  });
}
