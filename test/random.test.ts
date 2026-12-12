// Random-settings tests, WR-60 and WR-61,
// with KC-04's time limit. The short run
// (50 jobs per shape) runs with the other tests on every change, from a seed
// logged in the test output: set LITHOPHUN_SEED to run one again. The full run of
// WR-60 is tools/random-full.mjs, before each release.
//
// Every job that failed a run is a fixed test (FIXED_JOBS in
// src/random-jobs.ts). The first runs, on 6 December 2026, found false
// crossings reported by M-41's own checker (fixed), the kernel left broken
// after running out of memory (fixed: a WR-32 refusal and a fresh kernel),
// zero-area triangles in the nightlight shade's union (cleaned away by KC-01),
// a 64 s job (inside KC-04's limit), and a kernel out of memory that trapped on
// a table index (now told by the kernel's memory, not the trap's text). The
// fourth found unions that never returned, now put together by the band join
// (BJ-01 to BJ-07), and seeds that gave no new jobs, now hashed (BJ-10). Slow
// fixed tests run only in the full run. The short run also compares each
// job's band join with the earlier whole union (BT-02). Nine dome jobs in ten
// draw the mount and the bulb within what DM-77 and DM-78 accept (DM-79);
// DA-16 is checked by the full run.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { failsRun, FIXED_JOBS, GENERATOR_NAMES, MOUNT_WITHIN_SHARE, outcomeLine, randomJob, runJob } from '../src/random-jobs.js';
import { mountSizes, NECK_LENGTH, SCREW_REACH_NEEDED } from '../src/dome.js';
import { numericSetting } from '../src/ui-settings.js';
import { compareJoin, joinComparisonFails } from './join-compare.js';

declare const process: { env: Record<string, string | undefined>; stdout: { write(text: string): boolean } };

const SHORT_JOBS = 50;
const seed = Number(process.env.LITHOPHUN_SEED ?? Date.now() % 4294967296) >>> 0;
process.stdout.write(`# WR-61 short random-settings run, seed ${seed} (LITHOPHUN_SEED=${seed} runs it again); generator: ${GENERATOR_NAMES.hashed}\n`);

for (const shape of ['cylinder', 'nightlight', 'dome', 'colour'] as const) {
  const drawn = shape === 'dome' ? 'every setting drawn across its full range, the mount and bulb within DM-77 and DM-78 in nine jobs of ten (DM-79)' : 'every setting drawn across its full range';
  test(`WR-61: ${SHORT_JOBS} random ${shape} jobs, ${drawn}, at a pitch of 1.0 mm or coarser`, async () => {
    const failures: string[] = [];
    const kinds: Record<string, number> = {};
    const joins = { compared: 0, otherSolid: 0, largest: 0 };
    for (let index = 0; index < SHORT_JOBS; index++) {
      const job = randomJob(shape, seed, index, 1.0);
      const outcome = await runJob(job);
      kinds[outcome.kind] = (kinds[outcome.kind] ?? 0) + 1;
      if (job.mount) kinds[job.mount] = (kinds[job.mount] ?? 0) + 1;
      if (failsRun(outcome)) failures.push(outcomeLine(job, outcome));
      // BT-02: every job with a kernel union, built by the band join and by the earlier whole union.
      const united = shape === 'nightlight' || (shape === 'cylinder' && job.settings.fitter === true);
      if (united && outcome.kind === 'mesh') {
        const c = await compareJoin(shape, job.photo, job.settings);
        joins.compared++;
        if (c.photoAtCut) {
          joins.otherSolid++;
          joins.largest = Math.max(joins.largest, Math.abs(c.volumeWhole));
        }
        const fault = joinComparisonFails(c);
        if (fault) failures.push(`BT-02: ${outcomeLine(job, outcome)}: ${fault}`);
      }
    }
    process.stdout.write(`# ${shape}: ${JSON.stringify(kinds)}\n`);
    if (joins.compared > 0) {
      process.stdout.write(`# ${shape}: BT-02 compared ${joins.compared} band joins with the whole union; in ${joins.otherSolid}, B's lowest grid row carried the photo, the largest volume change against the whole union ${joins.largest.toExponential(2)}\n`);
    }
    assert.deepEqual(failures, [], `seed ${seed}: each failing job becomes a fixed test`);
    // Every job ends in a valid mesh or a refusal by a stated rule, and some of each happen.
    assert.ok((kinds.mesh ?? 0) > 0 && (kinds.refused ?? 0) > 0, JSON.stringify(kinds));
  });
}

test('DM-79: nine dome jobs in ten draw the mount and bulb within what DM-77 and DM-78 accept; the tenth across the full range', () => {
  const count = 1000;
  const jobs = Array.from({ length: count }, (_, index) => randomJob('dome', seed, index, 1.0));
  const within = jobs.filter((job) => job.mount === 'within limits').length;
  const full = jobs.filter((job) => job.mount === 'full range').length;
  assert.equal(within + full, count);
  assert.equal(MOUNT_WITHIN_SHARE, 0.9);
  assert.ok(within >= 0.85 * count && within <= 0.95 * count, `seed ${seed}: ${within} of ${count} within the limits`);
  const ids = ['dm-screw-reach', 'dm-holder-depth', 'dm-globe-drop', 'dm-bulb-diameter'];
  let fullOutside = 0;
  for (const job of jobs) {
    const s = job.settings as Record<string, number>;
    for (const id of ids) {
      const { key, lo, hi } = numericSetting(id);
      assert.ok(s[key] >= lo && s[key] <= hi, `seed ${seed} job ${job.index}: ${key} ${s[key]} outside its range`);
    }
    // DM-78's screw reach and neck length, and DM-77's bulb in the bore; a bore under 30 mm leaves the bulb's full range.
    const m = mountSizes(s as never);
    const neckOk = m.neckLength >= NECK_LENGTH.lo - 1e-9 && m.neckLength <= NECK_LENGTH.hi + 1e-9;
    const bulbOk = m.bore < numericSetting('dm-bulb-diameter').lo || s.bulbDiameter <= m.bore + 1e-9;
    const inside = s.screwReach >= SCREW_REACH_NEEDED && neckOk && bulbOk;
    if (job.mount === 'within limits') {
      assert.ok(inside, `seed ${seed} job ${job.index}: reach ${s.screwReach}, neck ${m.neckLength}, bulb ${s.bulbDiameter} in a ${m.bore} mm bore`);
    } else if (!inside) {
      fullOutside++;
    }
  }
  // The full-range jobs still reach the refusals (DA-16 counts them in the full run).
  assert.ok(fullOutside >= 0.2 * full, `seed ${seed}: ${fullOutside} of ${full} full-range jobs outside the limits`);
  // Which kind a job is comes from its own draws, so it draws the same each time (BJ-10).
  assert.deepEqual(randomJob('dome', seed, 7, 1.0), jobs[7]);
});

for (const fixed of FIXED_JOBS) {
  const name = `WR-60 fixed test: ${fixed.shape} seed ${fixed.seed} job ${fixed.index} (${fixed.found})`;
  const options = fixed.slow ? { skip: 'slow: the full run (tools/random-full.mjs) repeats it' } : fixed.known ? { todo: `known defect: ${fixed.known}` } : {};
  test(name, options, async () => {
    const job = randomJob(fixed.shape, fixed.seed, fixed.index, fixed.minPitch, fixed.generator);
    const outcome = await runJob(job);
    assert.ok(!failsRun(outcome), outcomeLine(job, outcome));
  });
}
