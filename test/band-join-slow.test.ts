// The band join's large jobs, BT-01 and BT-03,
// in a file of their own so they run beside the other test files. Each takes
// tens of seconds: most of it is the validator's M-41 on 7 to 10 million
// triangles.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BAND_JOIN_JOBS, failsRun, jobTimeLimitMs, outcomeLine, randomJob, runJob } from '../src/random-jobs.js';
import { buildCylinder, cylinderPitchUnder, CYLINDER_DEFAULTS } from '../src/cylinder.js';
import { buildNightlight, panelPitchUnder } from '../src/nightlight.js';
import { freshKernel, loadKernel, watchKernelCalls } from '../src/kernel.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import type { Rgba8 } from '../src/png.js';

declare const process: { stdout: { write(text: string): boolean } };

const BUDGET = 10_000_000;
const GB = 2 ** 30;

/** A photo with light and dark everywhere. */
function photo(width: number, height: number): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = Math.round(127.5 + 127.5 * Math.sin(x / 9) * Math.cos(y / 7));
      data.set([v, v, v, 255], 4 * (y * width + x));
    }
  }
  return { width, height, data };
}

for (const fixed of BAND_JOIN_JOBS) {
  test(`BT-01: ${fixed.shape} seed ${fixed.seed} job ${fixed.index}, whose union never returned, ends valid within KC-04's limit`, { timeout: 600000 }, async () => {
    const job = randomJob(fixed.shape, fixed.seed, fixed.index, fixed.minPitch, fixed.generator);
    const outcome = await runJob(job);
    const memory = (await loadKernel()).HEAPU8?.length ?? 0;
    process.stdout.write(`# BT-01: ${outcomeLine(job, outcome)}; the kernel's memory ${(memory / 2 ** 20).toFixed(0)} MB\n`);
    assert.equal(outcome.kind, 'mesh', outcomeLine(job, outcome));
    assert.ok(!failsRun(outcome), outcomeLine(job, outcome));
  });
}

const BT03_JOBS = [
  {
    name: 'the cylinder at its defaults',
    pitch: () => cylinderPitchUnder(CYLINDER_DEFAULTS.diameter, CYLINDER_DEFAULTS.height, 0.05, BUDGET),
    build: (pitch: number) => buildCylinder(photo(160, 120), { pitch }),
    given: Infinity,
  },
  {
    name: 'the nightlight shade at 150 × 150 mm',
    pitch: () => panelPitchUnder(150, 150, 0.05, BUDGET),
    build: (pitch: number) => buildNightlight(photo(160, 160), { width: 150, height: 150, pitch }),
    // NA-14: the outline's own solid below the cut has points along its edges only (NL-35).
    given: 25_000,
  },
];

for (const job of BT03_JOBS) {
  test(`BT-03: ${job.name}, at the pitch closest to 10,000,000 triangles: valid within KC-04's limit, the kernel under 1 GB`, { timeout: 600000 }, async () => {
    const pitch = job.pitch();
    freshKernel();
    let given = 0;
    watchKernelCalls({ start: (n) => (given += n), end: () => {} });
    const t0 = performance.now();
    const m = await job.build(pitch);
    watchKernelCalls(null);
    const validation = validate(m.mesh, { thickness: m.thickness, tMin: m.settings.tMin, selfIntersection: checkSelfIntersection });
    const ms = performance.now() - t0;
    const memory = (await loadKernel()).HEAPU8?.length ?? 0;
    process.stdout.write(`# BT-03: ${job.name}, pitch ${pitch} mm: ${m.triangles.toLocaleString('en-US')} triangles in ${(ms / 1000).toFixed(1)} s, the kernel given ${given.toLocaleString('en-US')} triangles, its memory ${(memory / 2 ** 20).toFixed(0)} MB\n`);
    assert.ok(validation.pass, String(validation.failed));
    assert.ok(given > 0 && given <= job.given, `the kernel was given ${given} triangles`);
    assert.ok(ms <= jobTimeLimitMs(m.triangles), `${(ms / 1000).toFixed(1)} s, over KC-04's ${(jobTimeLimitMs(m.triangles) / 1000).toFixed(0)} s`);
    assert.ok(memory > 0 && memory < GB, `the kernel's memory ${(memory / GB).toFixed(2)} GB`);
  });
}
