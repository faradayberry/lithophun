// A worker thread for tools/random-full.mjs: runs one random-settings job at a
// time, so the run can stop a job that runs past any time limit (KC-04) and
// carry on with a fresh worker.

import { parentPort } from 'node:worker_threads';
import { randomJob, runJob } from '../build/src/random-jobs.js';

parentPort.on('message', async ({ shape, seed, index, minPitch, generator }) => {
  const outcome = await runJob(randomJob(shape, seed, index, minPitch, generator));
  parentPort.postMessage(outcome);
});
