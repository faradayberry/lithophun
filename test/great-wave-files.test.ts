// GX-02, NX-02: the cylinder with the Great Wave preset's photo and settings, at its other defaults, as 3MF and STL,
// against the Node command given the same picture by hand, as a file named great-wave.png, with Height 120 mm, Fit
// diameter to photos on and Repeat 2 (ND-03). Built at full size and checked in full, twice: here from the site's copy of the picture, as the page
// fetches it, and by the command from the input's own file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';

import { presetPicture } from '../src/picture-presets.js';
import { buildCylinder, CYLINDER_DEFAULTS, type CylinderSettings } from '../src/cylinder.js';
import { exportFileName, exportMesh } from '../src/export.js';
import { projectJobName } from '../src/project.js';
import { decodePng } from '../src/png.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { MemorySink } from '../src/sink.js';

interface SiteFiles {
  assembleSite(root: string, out: string): { name: string; bytes: number; sha256: string }[];
}
const site = (await import(new URL('../../tools/site-files.mjs', import.meta.url).href)) as SiteFiles;
const OUT = 'build/test-great-wave';

const fingerprint = (bytes: Uint8Array) => ({ bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });

test('GX-02, NX-02: the cylinder with the Great Wave preset: the job great-wave-cylinder, 116.705 mm across, 2,120,858 triangles, valid, and its 3MF and STL byte-identical to the Node command\'s from the same picture given by hand', { timeout: 900000 }, async () => {
  const picture = presetPicture('cylinder', 'great-wave')!;
  // The picture as the page fetches it: the site's copy, beside the page.
  site.assembleSite('.', `${OUT}/site`);
  const image = decodePng(new Uint8Array(await readFile(`${OUT}/site/${picture.file}`)), inflateSync);
  assert.deepEqual([image.width, image.height], [2600, 1606]);
  const model = await buildCylinder(image, { ...picture.settings } as Partial<CylinderSettings>);
  // The preset's three settings; every other at its default, but the diameter, which the photos set (CY-41).
  const settings = model.settings as unknown as Record<string, unknown>;
  assert.deepEqual([settings.height, settings.fitDiameter, settings.repeat], [120, true, 2]);
  for (const [key, value] of Object.entries(CYLINDER_DEFAULTS)) {
    if (key === 'diameter' || key in picture.settings) continue;
    assert.deepEqual(settings[key], value, key);
  }
  assert.equal(+model.settings.diameter.toFixed(3), 116.705);
  assert.equal(model.mesh.indices.length / 3, 2_120_858);
  const job = projectJobName('cylinder', picture.photo);
  assert.equal(job, 'great-wave-cylinder');
  const validation = validate(model.mesh, { thickness: model.thickness, tMin: model.settings.tMin, selfIntersection: checkSelfIntersection });
  assert.ok(validation.pass, `${job}: ${validation.failed}`);
  const files: Record<string, { bytes: number; sha256: string }> = {};
  for (const format of ['3mf', 'stl'] as const) {
    const sink = new MemorySink();
    await exportMesh(model.mesh, validation, format, job, async () => sink);
    files[exportFileName(job, format)] = fingerprint(sink.bytes());
  }
  // The 3MF that the new defaults' addendum gives, made with build 181ace2 and those defaults (ND, "What was found").
  assert.deepEqual(files['great-wave-cylinder.3mf'], { bytes: 22_098_989, sha256: '5fd7b9a595972dbadb10f999641e524037b7bbee65add69366e04cf5e08ba294' });
  assert.equal(files['great-wave-cylinder.stl'].bytes, 84 + 50 * 2_120_858);

  // By hand: input P6's own file as great-wave.png, with Height 120 mm, Fit diameter to photos on and Repeat 2.
  const dir = `${OUT}/command`;
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await writeFile(`${dir}/great-wave.png`, await readFile(`inputs/${picture.input}/${picture.file}`));
  const run = spawnSync(process.execPath, ['build/src/cli/lithophun.js', 'cylinder', `${dir}/great-wave.png`, '--height', '120', '--fit-diameter', '--repeat', '2', '--out', `${dir}/files`], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /^Job great-wave-cylinder: cylinder 116\.705 mm across the smooth face \(fitted to the photos\), 120 mm tall, outer 122\.705 mm; relief outside; repeat 2$/m);
  const byHand: Record<string, { bytes: number; sha256: string }> = {};
  for (const name of (await readdir(`${dir}/files`)).sort()) byHand[name] = fingerprint(await readFile(`${dir}/files/${name}`));
  assert.deepEqual(files, byHand);
});
