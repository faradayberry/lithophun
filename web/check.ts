// The device check page, WR-40 and WR-41. The
// jobs run one at a time in a worker. The state is saved before each job
// starts and after it ends, so a tab the browser kills and reloads records
// the job it was on as failed and goes on with the next shape. A call into
// the parts kernel runs under the page's time limit (BJ-08, BJ-09): one the
// limit stops fails its job.

import { checkPlan, checkReport, checkShapeName, loadCheck, nextJob, resumeAfterReload, saveCheck, startState, type CheckState } from '../src/device-check.js';
import { DEVICE_LIMITS, deviceClass } from '../src/limits.js';
import { plain } from '../src/page-text.js';
import type { KeyValueStore } from '../src/tone-store.js';
import type { FromWorker, ToWorker } from './worker.js';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const store: KeyValueStore | null = (() => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
})();
const device = deviceClass(typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
/** WR-40: on a desktop the plan also tries about 16 and 20 million triangles. */
const plan = checkPlan(device);
let state: CheckState | null = loadCheck(store);
let worker: Worker | null = null;
let running = false;

function status(text: string): void {
  $('check-status').textContent = plain(text); // RC-02
}

function show(): void {
  $<HTMLTextAreaElement>('check-report').value = state ? checkReport(plan, state) : '';
  $<HTMLButtonElement>('check-start').disabled = running;
  $<HTMLButtonElement>('check-copy').disabled = !state;
}

function newWorker(): Worker {
  const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  w.onmessage = onResult;
  w.onerror = onCrash;
  return w;
}

/** Saves the job as running before it starts, then hands it to the worker. */
function runNext(): void {
  if (!state) return;
  const job = nextJob(plan, state);
  if (!job) {
    running = false;
    status('The check is finished. Copy the results into the results record.'); // WR-41
    show();
    return;
  }
  running = true;
  state.running = job.index;
  saveCheck(store, state);
  show();
  status(`Job ${job.index + 1} of ${plan.length}: ${checkShapeName(job.shape)}, ${job.label}, pitch ${job.pitch} mm, about ${job.expected.toLocaleString('en-US')} triangles…`);
  worker ??= newWorker();
  worker.postMessage({ kind: 'check', id: job.index, shape: job.shape, pitch: job.pitch } satisfies ToWorker);
}

/** BJ-09: the timer on the worker's call into the parts kernel, while one runs. */
let kernelTimer = 0;

function onResult(event: MessageEvent): void {
  const message = event.data as FromWorker;
  if (message.kind === 'kernel-start') {
    window.clearTimeout(kernelTimer);
    // BJ-09: the job is stopped; the message keeps BJ-08's ID as data, and the report and status show it without (RC-02).
    kernelTimer = window.setTimeout(() => failRunning(`BJ-08: the parts kernel had not finished after ${+(message.limitMs / 1000).toFixed(1)} s, so the job was stopped`), message.limitMs);
    return;
  }
  if (message.kind === 'kernel-end') {
    window.clearTimeout(kernelTimer);
    kernelTimer = 0;
    return;
  }
  if (message.kind !== 'check-result' || !state || state.running !== message.id) return;
  const { kind: _kind, id, ...outcome } = message;
  state.done.push({ index: id, ...outcome });
  state.running = null;
  saveCheck(store, state);
  show();
  runNext();
}

/** Ends the worker; the job it was on fails with this reason, and the next job goes on in a new worker with a fresh kernel. */
function failRunning(error: string): void {
  window.clearTimeout(kernelTimer);
  kernelTimer = 0;
  worker?.terminate();
  worker = null;
  if (!state || state.running === null) return;
  const index = state.running;
  state.done.push({ index, ok: false, error, triangles: 0, buildMs: 0, checkMs: 0, export3mfMs: 0, exportStlMs: 0, bytes3mf: 0, bytesStl: 0 });
  state.running = null;
  saveCheck(store, state);
  show();
  runNext();
}

/** The worker stopped without reporting (most likely out of memory): the job fails, and the next shape goes on in a new worker. */
function onCrash(event: Event): void {
  event.preventDefault();
  failRunning('the worker stopped during this job');
}

async function copy(): Promise<void> {
  const area = $<HTMLTextAreaElement>('check-report');
  try {
    await navigator.clipboard.writeText(area.value);
    status('Copied.');
  } catch {
    area.select();
    status('Select-all is done: copy with the keyboard.');
  }
}

function main(): void {
  const levels = DEVICE_LIMITS[device];
  // WR-31, WR-41: every class's levels are settled, a phone's or tablet's by the checks of 10 and 11 December 2026.
  $('check-device').textContent = `This device counts as a ${device}. Its levels on the main page: warn over ${levels.warn.toLocaleString('en-US')} triangles, refuse over ${levels.refuse.toLocaleString('en-US')}. The check itself has no limit. Browser: ${navigator.userAgent}`;
  $('check-start').addEventListener('click', () => {
    if (running) return;
    state = startState(navigator.userAgent, device, new Date());
    saveCheck(store, state);
    runNext();
  });
  $('check-clear').addEventListener('click', () => {
    if (running && !window.confirm('A check is running. Clear its results and stop it?')) return;
    window.clearTimeout(kernelTimer);
    kernelTimer = 0;
    worker?.terminate();
    worker = null;
    running = false;
    state = null;
    saveCheck(store, null);
    status('');
    show();
  });
  $('check-copy').addEventListener('click', () => void copy());
  if (state && resumeAfterReload(state)) {
    // WA-05: reloaded during a job; that job is recorded as failed, and the check goes on.
    saveCheck(store, state);
    status('The tab was reloaded during a job, which is recorded as failed. The check goes on.');
    show();
    runNext();
  } else if (state && nextJob(plan, state)) {
    status('A check was left unfinished. It goes on.');
    show();
    runNext();
  } else {
    if (state) status('The last check is finished. Its results are below.');
    show();
  }
}

main();
