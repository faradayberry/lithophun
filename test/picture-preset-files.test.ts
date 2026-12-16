// MA-02: the nightlight shade and the color panel, each with the Mona Lisa
// preset's photo and settings at its other defaults, as 3MF and STL, against
// the Node command given the same picture by hand. Both are built at full size
// and checked in full, twice: here from the site's copy of the picture, as the
// page fetches it, and by the command from the input's own file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';

import { presetPicture } from '../src/picture-presets.js';
import { buildNightlight, NIGHTLIGHT_DEFAULTS } from '../src/nightlight.js';
import { buildColourPanel, COLOUR_PANEL_DEFAULTS } from '../src/colour-panel.js';
import { colourFileName, exportColourPanel, exportFileName, exportMesh } from '../src/export.js';
import { projectJobName } from '../src/project.js';
import { decodePng, type Rgba8 } from '../src/png.js';
import { validate, type Validation } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { MemorySink, type ByteSink } from '../src/sink.js';

interface SiteFiles {
  assembleSite(root: string, out: string): { name: string; bytes: number; sha256: string }[];
}
const site = (await import(new URL('../../tools/site-files.mjs', import.meta.url).href)) as SiteFiles;
const OUT = 'build/test-mona-lisa';

const fingerprint = (bytes: Uint8Array) => ({ bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
async function written(write: (open: () => Promise<ByteSink>) => Promise<number>) {
  const sink = new MemorySink();
  await write(async () => sink);
  return fingerprint(sink.bytes());
}
const passes = (v: Validation, what: string) => assert.ok(v.pass, `${what}: ${v.failed}`);

/** The preset's picture from the site as the build command assembles it, read as the page reads it. */
async function pictureOnSite(file: string): Promise<Rgba8> {
  site.assembleSite('.', `${OUT}/site`);
  return decodePng(new Uint8Array(await readFile(`${OUT}/site/${file}`)), inflateSync);
}

/** The files the Node command writes, by name, from input P5's own file given by hand as mona-lisa.png. */
async function byHand(command: string, file: string, options: string[]): Promise<Record<string, { bytes: number; sha256: string }>> {
  const dir = `${OUT}/${command}`;
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await writeFile(`${dir}/mona-lisa.png`, await readFile(`inputs/P5/${file}`));
  // WR-77: the color panel is held back in the command; its test hook builds it.
  const run = spawnSync(process.execPath, ['build/src/cli/lithophun.js', command, `${dir}/mona-lisa.png`, ...options, '--out', `${dir}/files`], { encoding: 'utf8', env: { ...process.env, LITHOPHUN_TEST: 'color' } });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const files: Record<string, { bytes: number; sha256: string }> = {};
  for (const name of (await readdir(`${dir}/files`)).sort()) files[name] = fingerprint(await readFile(`${dir}/files/${name}`));
  return files;
}

test('MA-02: the nightlight shade with the Mona Lisa preset: the job mona-lisa-nightlight, every setting at its default, valid, and its 3MF and STL byte-identical to the Node command\'s from the same picture given by hand', { timeout: 600000 }, async () => {
  const picture = presetPicture('nightlight', 'mona-lisa')!;
  const model = await buildNightlight(await pictureOnSite(picture.file), { ...picture.settings });
  for (const [key, value] of Object.entries(NIGHTLIGHT_DEFAULTS)) assert.deepEqual((model.settings as unknown as Record<string, unknown>)[key], value, key);
  const job = projectJobName('nightlight', picture.photo);
  assert.equal(job, 'mona-lisa-nightlight');
  const validation = validate(model.mesh, { thickness: model.thickness, tMin: model.settings.tMin, selfIntersection: checkSelfIntersection });
  passes(validation, job);
  const files: Record<string, { bytes: number; sha256: string }> = {};
  for (const format of ['3mf', 'stl'] as const) files[exportFileName(job, format)] = await written((open) => exportMesh(model.mesh, validation, format, job, open));
  assert.deepEqual(Object.keys(files), ['mona-lisa-nightlight.3mf', 'mona-lisa-nightlight.stl']);
  assert.deepEqual(files, await byHand('nightlight', picture.file, []));
});

test('MA-02: the color panel with the Mona Lisa preset: the job mona-lisa-color-panel, Saturation 2 and every other setting at its default, each body valid, and its 3MF and zip of STL files byte-identical to the Node command\'s from the same picture given by hand', { timeout: 600000 }, async () => {
  const picture = presetPicture('colour', 'mona-lisa')!;
  const model = buildColourPanel(await pictureOnSite(picture.file), { ...picture.settings });
  for (const [key, value] of Object.entries(COLOUR_PANEL_DEFAULTS)) {
    if (key === 'height') continue; // lock proportions fits it to the picture (PA-07), as to any photo
    assert.deepEqual((model.settings as unknown as Record<string, unknown>)[key], key === 'saturation' ? 2 : value, key);
  }
  const job = projectJobName('colour', picture.photo);
  assert.equal(job, 'mona-lisa-color-panel');
  const validations = model.bodies.map((mesh, b) => validate(mesh, { thickness: model.bodyThickness[b], tMin: model.bodyMinimum[b], selfIntersection: checkSelfIntersection }));
  assert.equal(validations.length, 4);
  validations.forEach((v, b) => passes(v, `${job}, ${model.names[b]}`));
  const files: Record<string, { bytes: number; sha256: string }> = {};
  for (const format of ['3mf', 'stl-zip'] as const) files[colourFileName(job, format)] = await written((open) => exportColourPanel(model, validations, format, job, open));
  assert.deepEqual(Object.keys(files), ['mona-lisa-color-panel.3mf', 'mona-lisa-color-panel.zip']);
  assert.deepEqual(files, await byHand('color', picture.file, ['--saturation', '2']));
});
