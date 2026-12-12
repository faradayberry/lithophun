// Command line: one PNG photo to a cylinder lithophane, as 3MF and binary STL.
//
// Usage:
//   node build/src/cli/cylinder.js <photo.png> [--diameter 80] [--height 100]
//        [--fit keep|fill] [--format both|3mf|stl] [--out out]
//
// Settings not given take the spec's defaults. The validator (M-40, M-41) runs
// before anything is written; a refusal writes no file.

import { mkdir, open, readFile, rm } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { decodePng } from '../png.js';
import { buildCylinder, jobName, Refusal, type CylinderSettings } from '../cylinder.js';
import { validate } from '../validate.js';
import { checkSelfIntersection } from '../selfintersect.js';
import { exportFileName, exportMesh, type ExportFormat } from '../export.js';
import type { ByteSink } from '../sink.js';
import { plain } from '../page-text.js';

/** RC-01, RC-02: every line the command writes, without rule IDs. */
const say = (line: string): void => console.log(plain(line));

function parseArgs(argv: string[]): { photo: string; settings: Partial<CylinderSettings>; formats: ExportFormat[]; out: string } {
  let photo = '';
  const settings: Partial<CylinderSettings> = {};
  let formats: ExportFormat[] = ['3mf', 'stl'];
  let out = 'out';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = argv[i + 1];
    if (arg === '--diameter') settings.diameter = Number(value), i++;
    else if (arg === '--height') settings.height = Number(value), i++;
    else if (arg === '--fit') settings.fit = value as CylinderSettings['fit'], i++;
    else if (arg === '--format') formats = value === 'both' ? ['3mf', 'stl'] : [value as ExportFormat], i++;
    else if (arg === '--out') out = value, i++;
    else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`);
    else photo = arg;
  }
  if (!photo) throw new Error('usage: cylinder.js <photo.png> [--diameter 80] [--height 100] [--fit keep|fill] [--format both|3mf|stl] [--out out]');
  for (const f of formats) if (f !== '3mf' && f !== 'stl') throw new Error(`unknown format ${String(f)}`);
  return { photo, settings, formats, out };
}

function fileSink(path: string): () => Promise<ByteSink> {
  return async () => {
    const handle = await open(path, 'w');
    return {
      async write(chunk) {
        await handle.write(chunk);
      },
      close: () => handle.close(),
    };
  };
}

async function main(): Promise<void> {
  const { photo, settings, formats, out } = parseArgs(process.argv.slice(2));
  const t0 = performance.now();
  const image = decodePng(await readFile(photo), inflateSync);
  const job = jobName(photo);
  const model = await buildCylinder(image, settings);
  const built = performance.now();
  const s = model.settings;
  say(`Job ${job}: cylinder, diameter ${s.diameter} mm, height ${s.height} mm, photo fit ${s.fit === 'keep' ? 'Keep proportions' : 'Fill'}`);
  say(`Photo ${image.width} x ${image.height} px; grid ${model.nU} x ${model.nV}; ${model.triangles.toLocaleString('en-US')} triangles, ${model.points.toLocaleString('en-US')} points`);
  say(`Outer size: ${model.outerDiameter.toFixed(3)} mm across, ${s.height} mm tall`); // CY-23
  for (const w of model.warnings) say(`Warning: ${w}`);

  const validation = validate(model.mesh, { thickness: model.thickness, tMin: s.tMin, selfIntersection: checkSelfIntersection });
  for (const c of validation.checks) say(`  ${c.pass ? 'pass' : 'FAIL'}  ${c.name}: ${c.detail} (${(c.ms / 1000).toFixed(2)} s)`); // RC-03
  if (!validation.pass) {
    say(`Export refused. Failed check: ${validation.failed}. No file was written.`);
    process.exitCode = 1;
    return;
  }
  await mkdir(out, { recursive: true });
  for (const format of formats) {
    const path = `${out}/${exportFileName(job, format)}`;
    try {
      const bytes = await exportMesh(model.mesh, validation, format, job, fileSink(path));
      say(`Wrote ${path} (${bytes.toLocaleString('en-US')} bytes)`);
    } catch (error) {
      await rm(path, { force: true }); // EX-02: no partial file remains
      throw error;
    }
  }
  say(`Done in ${((performance.now() - t0) / 1000).toFixed(1)} s (build ${((built - t0) / 1000).toFixed(1)} s)`);
}

main().catch((error: unknown) => {
  if (error instanceof Refusal) say(`Refused. ${error.message}. No file was written.`);
  else say(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
