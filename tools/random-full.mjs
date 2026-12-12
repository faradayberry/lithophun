// WR-60: the full random-settings run, before each release. It repeats every fixed test, then, for each shape, runs 1,000
// jobs with every setting drawn at random across its full range, at a pitch of
// 1.0 mm or coarser, then 50 at the shape's default pitch. A crash, an invalid
// mesh or a job over its time limit (KC-04: 60 s plus 10 s for each million
// triangles, on the job's own time) fails the run; its seed and job number
// become a fixed test.
//
//   node tools/random-full.mjs [seed] [jobs per shape] [default-pitch jobs per shape] [workers] [shapes]
//
// [shapes], a comma-separated list such as "dome", runs only those shapes'
// jobs and fixed tests; the log's name then ends with them. With the dome's
// coarse jobs in the run, the end of the log gives DA-16's two shares: the
// dome jobs that end in a mesh, and the jobs whose mount and bulb were drawn across their full range (DM-79) that DM-77
// or DM-78 refuses.
//
// Four worker threads (tools/random-worker.mjs) run jobs at once, each taking
// the next job from one queue: the fixed tests first, then each shape's jobs in
// turn. Every job has its own seed, so the order jobs run in does not change
// what they are; log lines come in the order jobs end. A job still running
// after 270 s, past any limit KC-04 gives a job inside the triangle budget, is
// stopped and recorded as failed, and only its worker is replaced. Each job
// starts with a fresh kernel (runJob), so it does in a run what it does alone,
// whichever jobs its worker ran before. The memory watchdog stops the run if
// the whole process passes 12 GB for each worker; the log gives the peak.
// New jobs draw from BJ-10's hashed seeds; each fixed test keeps the seeds of
// the run that found it. A failed band join (BJ-05) fails the run, as an
// invalid mesh does. Build first (npm run build). The log goes to tmp/, or to
// experiment 2's log folder in a repository that keeps one (SR-04).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { failsRun, FIXED_JOBS, GENERATOR_NAMES, jobTimeLimitMs, JOB_SHAPES, outcomeLine, randomJob } from '../build/src/random-jobs.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const seed = Number(process.argv[2] ?? Date.now() % 4294967296) >>> 0;
const coarseJobs = Number(process.argv[3] ?? 1000);
const defaultJobs = Number(process.argv[4] ?? 50);
const workers = Math.max(1, Math.floor(Number(process.argv[5] ?? 4)));
const only = process.argv[6] ? process.argv[6].split(',') : null;
const runShapes = only ? JOB_SHAPES.filter((shape) => only.includes(shape)) : JOB_SHAPES;
if (only && runShapes.length !== only.length) {
  console.error(`Unknown shape in "${process.argv[6]}"; the shapes are ${JOB_SHAPES.join(', ')}.`);
  process.exit(2);
}
const fixedJobs = FIXED_JOBS.filter((fixed) => runShapes.includes(fixed.shape));
/** Past KC-04's limit for the largest result C-37 allows (WR-33's 20 million triangles: 260 s), with room for a fitter's few more. */
const HARD_STOP_MS = jobTimeLimitMs(21_000_000);
const GB = 2 ** 30;
/** The memory watchdog: the run stops if the whole process (every worker and its kernel) passes this. */
const MEMORY_LIMIT = 12 * GB * workers;
const experiments = path.join(root, 'experiments');
const dir = fs.existsSync(experiments) ? path.join(experiments, '2', 'logs') : path.join(root, 'tmp');
fs.mkdirSync(dir, { recursive: true });
const logPath = path.join(dir, `random-full-seed-${seed}${only ? `-${runShapes.join('-')}` : ''}.log`);
// Each line is appended as it comes, so the log shows how far the run has got.
fs.writeFileSync(logPath, '');
const log = (text) => fs.appendFileSync(logPath, text + '\n');
const say = (line) => {
  log(line);
  console.log(line);
};
const minutes = (ms) => `${(ms / 60000).toFixed(1)} min`;

/** The workers running now, for the watchdog. */
const live = new Set();

/** A worker thread that runs one job at a time. */
function startWorker() {
  const thread = new Worker(new URL('./random-worker.mjs', import.meta.url));
  let settle = null; // ends the job the worker is running
  const handle = {
    dead: false,
    /** Runs one job: its outcome, or a crash if the worker fails or is stopped after HARD_STOP_MS. */
    run(job) {
      const t0 = performance.now();
      return new Promise((resolve) => {
        const timer = setTimeout(() => handle.halt(`stopped after ${HARD_STOP_MS / 1000} s, past any time limit KC-04 allows within the triangle budget`, { ms: HARD_STOP_MS }), HARD_STOP_MS);
        settle = (outcome) => {
          settle = null;
          clearTimeout(timer);
          resolve({ ms: performance.now() - t0, ...outcome }); // the worker's outcome carries the job's own time
        };
        thread.postMessage({ shape: job.shape, seed: job.seed, index: job.index, minPitch: job.minPitch, generator: job.generator });
      });
    },
    /** Stops the worker; the job it is running, if any, ends as a crash with this message. */
    halt(message, more = {}) {
      handle.dead = true;
      live.delete(handle);
      void thread.terminate();
      settle?.({ kind: 'crash', message, ...more });
    },
  };
  thread.on('message', (outcome) => settle?.(outcome));
  thread.on('error', (error) => handle.halt(`the worker failed: ${String(error)}`));
  thread.on('exit', (code) => handle.halt(`the worker stopped (exit code ${code})`));
  live.add(handle);
  return handle;
}

// One queue: every fixed test, the slow ones included, then each shape's jobs.
const queue = [
  ...fixedJobs.map((fixed) => ({ shape: fixed.shape, seed: fixed.seed, index: fixed.index, minPitch: fixed.minPitch, generator: fixed.generator, fixed })),
  ...runShapes.flatMap((shape) => Array.from({ length: coarseJobs + defaultJobs }, (_, index) => ({ shape, seed, index, minPitch: index < coarseJobs ? 1.0 : null, generator: 'hashed' }))),
];
const total = queue.length;
let finished = 0;
const failures = [];
const unfinished = [];
const shapes = new Map(runShapes.map((shape) => [shape, { kinds: { mesh: 0, refused: 0, invalid: 0, crash: 0 }, memory: 0, worst: 0, first: Infinity, last: 0, done: 0 }]));
/** DA-16: the dome's coarse jobs, those that end in a mesh, and those drawn across the full range (DM-79) with how many DM-77 or DM-78 refuses. */
const da16 = { coarse: 0, mesh: 0, full: 0, fullRefused: 0 };
/** Why the watchdog stopped the run, once it has. */
let stopped = null;

function summaryLine(shape) {
  const s = shapes.get(shape);
  const all = coarseJobs + defaultJobs;
  const span = s.done > 0 ? minutes(s.last - s.first) : '0.0 min';
  return `${shape}: ${s.kinds.mesh} valid meshes, ${s.kinds.refused} refusals (${s.memory} of them out of memory, WR-32), ${s.kinds.invalid} invalid meshes, ${s.kinds.crash} crashes or stops; slowest job ${(s.worst / 1000).toFixed(1)} s; ${span} from its first job's start to its last job's end${s.done < all ? ` (only ${s.done} of ${all} jobs run)` : ''}`;
}

function record(job, outcome, started) {
  finished++;
  const drawn = randomJob(job.shape, job.seed, job.index, job.minPitch, job.generator);
  const line = outcomeLine(drawn, outcome);
  if (outcome.watchdog) {
    unfinished.push(line);
    say(`not finished${job.fixed ? ', fixed' : ''}: ${line}`);
    return;
  }
  if (job.fixed) {
    if (failsRun(outcome)) {
      failures.push({ shape: job.shape, seed: job.seed, index: job.index, line, known: job.fixed.known });
      say(`FAIL fixed${job.fixed.known ? ` (known defect: ${job.fixed.known})` : ''}: ${line}`);
    } else {
      say(`pass fixed: ${line}`);
    }
    return;
  }
  const s = shapes.get(job.shape);
  s.kinds[outcome.kind]++;
  if (outcome.kind === 'refused' && outcome.rule === 'WR-32') s.memory++;
  if (job.shape === 'dome' && job.minPitch !== null) {
    da16.coarse++;
    if (outcome.kind === 'mesh') da16.mesh++;
    if (drawn.mount === 'full range') {
      da16.full++;
      if (outcome.kind === 'refused' && (outcome.rule === 'DM-77' || outcome.rule === 'DM-78')) da16.fullRefused++;
    }
  }
  s.worst = Math.max(s.worst, outcome.ms);
  s.first = Math.min(s.first, started);
  s.last = Math.max(s.last, performance.now());
  s.done++;
  if (failsRun(outcome)) {
    failures.push({ shape: job.shape, seed: job.seed, index: job.index, line });
    say(`FAIL ${line}`);
  } else {
    log(line);
  }
  if (s.done === coarseJobs + defaultJobs) say(summaryLine(job.shape));
}

/** One worker's share: the next job from the queue until it is empty, a fresh worker after one is stopped or fails. */
async function lane() {
  let worker = null;
  while (queue.length > 0 && !stopped) {
    const job = queue.shift();
    if (!worker || worker.dead) worker = startWorker();
    const started = performance.now();
    record(job, await worker.run(job), started);
  }
  worker?.halt('the run is over');
}

const runStart = performance.now();
let peak = 0;
const watchdog = setInterval(() => {
  const rss = process.memoryUsage.rss();
  peak = Math.max(peak, rss);
  if (rss > MEMORY_LIMIT && !stopped) {
    stopped = `the process's memory reached ${(rss / GB).toFixed(1)} GB, over the watchdog's ${MEMORY_LIMIT / GB} GB`;
    say(`STOPPED by the memory watchdog: ${stopped}`);
    for (const worker of [...live]) worker.halt('stopped by the memory watchdog', { watchdog: true });
  }
}, 1000);

say(`WR-60 full random-settings run, seed ${seed}: ${coarseJobs} jobs per shape at a pitch of 1.0 mm or coarser, then ${defaultJobs} at the default pitch.${only ? ` Only these shapes, with their fixed tests: ${runShapes.join(', ')}.` : ''}`);
say(`Started ${new Date().toISOString()} on Node ${process.version}, ${workers} worker threads taking jobs from one queue. Time limit: 60 s plus 10 s for each million triangles, on the job's own time (KC-04); a job is stopped after ${HARD_STOP_MS / 1000} s. Memory watchdog: ${MEMORY_LIMIT / GB} GB.`);
say(`Generator: ${GENERATOR_NAMES.hashed}. Fixed tests marked "earlier seeds" keep ${GENERATOR_NAMES.d05}.`);
if (runShapes.includes('dome')) say('Dome jobs (DM-79): nine in ten draw the mount and the bulb within what DM-77 and DM-78 accept; the lines of the others say so.');
say(`Fixed tests (${fixedJobs.length}) first, then each shape's jobs: ${total} jobs. Lines come in the order jobs end.`);
await Promise.all(Array.from({ length: workers }, lane));
clearInterval(watchdog);

say('');
for (const shape of runShapes) say(summaryLine(shape));
let da16Fails = false;
if (da16.coarse > 0) {
  const pct = (part, whole) => `${whole > 0 ? ((100 * part) / whole).toFixed(1) : '0.0'}%`;
  da16Fails = da16.mesh < 0.4 * da16.coarse || da16.fullRefused < 0.2 * da16.full || da16.full === 0;
  say(
    `DA-16: ${da16.mesh} of ${da16.coarse} coarse dome jobs ended in a mesh (${pct(da16.mesh, da16.coarse)}; at least 40% needed). ` +
      `Of the ${da16.full} drawn with the mount and bulb across their full range, DM-77 or DM-78 refused ${da16.fullRefused} (${pct(da16.fullRefused, da16.full)}; at least one in five needed). ${da16Fails ? 'FAIL' : 'Pass'}.`,
  );
}
const open = failures.filter((f) => f.known);
const failed = `${failures.length} job(s)${open.length ? `, ${open.length} of them a known defect still open` : ''}. Each becomes a fixed test: ${failures.map((f) => `${f.shape} ${f.seed}/${f.index}`).join(', ')}`;
if (stopped) {
  say(`STOPPED by the memory watchdog after ${finished - unfinished.length} of ${total} jobs, so not a pass (${stopped}).${failures.length ? ` Failed so far: ${failed}` : ''}`);
} else {
  say(failures.length === 0 ? 'PASS: no crash, no job over its time limit, no invalid mesh, no failed join.' : `FAIL: ${failed}`);
}
say(`Total time ${minutes(performance.now() - runStart)} in ${workers} worker threads; the process's peak memory ${(peak / GB).toFixed(1)} GB.`);
say(`Finished ${new Date().toISOString()}. Log: ${path.relative(root, logPath)}`);
process.exitCode = failures.length === 0 && !stopped && !da16Fails ? 0 : 1;
