// The page's own worker (web/worker.ts) and the photos it is sent, in Node, with
// stand-ins for the browser's image reading that the test ends in any order it
// likes. MP-05: choosing a shape can send a photo right after another, so one
// still being read when a newer one comes must not take its place, whichever is
// read first, and each job is of the photo that was sent before it.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { FromWorker, ToWorker } from '../web/worker.js';
import { NIGHTLIGHT_DEFAULTS } from '../src/nightlight.js';

const posted: FromWorker[] = [];
/** The photos being read, each until the test ends its reading. */
const reading = new Map<string, { done(width: number, height: number): void; fail(): void }>();

const scope = { postMessage: (m: FromWorker) => void posted.push(m), onmessage: null as ((event: { data: ToWorker }) => void) | null };
Object.assign(globalThis, {
  self: scope,
  createImageBitmap: (file: File) => new Promise((resolve, reject) => {
    reading.set(file.name, {
      done: (width, height) => resolve({ width, height, close: () => undefined }),
      fail: () => reject(new Error('unreadable')),
    });
  }),
  OffscreenCanvas: class {
    constructor(private readonly width: number, private readonly height: number) {}
    getContext() {
      return { drawImage: () => undefined, getImageData: () => ({ data: new Uint8ClampedArray(4 * this.width * this.height).fill(200) }) };
    }
  },
});
await import('../web/worker.js');

const send = (message: ToWorker) => scope.onmessage!({ data: message });
const photo = (name: string) => send({ kind: 'photo', file: new File([], name) });
/** Lets the worker go on until it has nothing left to do but wait. */
const settle = async (until: () => boolean = () => true) => {
  for (let k = 0; k < 3 || !until(); k++) await new Promise<void>((resolve) => setTimeout(resolve, 1));
};
const take = () => posted.splice(0);
const readyFor = (name: string, width: number, height: number) => ({ kind: 'photo-ready', name, width, height });

test('MP-05: of two photos being read at once the page hears only of the newer, whichever is read first or cannot be, and each job is of the photo sent before it', async () => {
  // The large one was sent first, and is read last.
  photo('large.png');
  photo('small.png');
  reading.get('small.png')!.done(40, 50);
  await settle();
  assert.deepEqual(take(), [readyFor('small.png', 40, 50)]);
  reading.get('large.png')!.done(400, 500);
  await settle();
  assert.deepEqual(take(), [], 'the page hears no more of the first');
  // A build asked for now is of the newer one: its job has that photo's name (EX-11).
  const built = () => posted.find((m) => m.kind === 'built' || m.kind === 'refused');
  send({ kind: 'build', id: 1, params: { ...NIGHTLIGHT_DEFAULTS, shape: 'nightlight', width: 30, height: 40, pitch: 2.5 } });
  await settle(() => built() !== undefined);
  const first = built()!;
  assert.ok(first.kind === 'built' && first.pass, JSON.stringify(first));
  assert.equal(first.job, 'small-nightlight');
  take();

  // A job asked for between two photos is of the first, even when the second is read before it; the next is of the second.
  photo('large.png');
  send({ kind: 'build', id: 3, params: { ...NIGHTLIGHT_DEFAULTS, shape: 'nightlight', width: 30, height: 40, pitch: 2.5 } });
  photo('small.png');
  send({ kind: 'build', id: 4, params: { ...NIGHTLIGHT_DEFAULTS, shape: 'nightlight', width: 30, height: 40, pitch: 2.5 } });
  const jobs = () => new Map(posted.filter((m) => m.kind === 'built').map((m) => [m.id, m.job]));
  reading.get('small.png')!.done(40, 50);
  await settle(() => jobs().has(4));
  assert.deepEqual([...jobs()], [[4, 'small-nightlight']]);
  reading.get('large.png')!.done(400, 500);
  await settle(() => jobs().has(3));
  assert.equal(jobs().get(3), 'large-nightlight');
  assert.deepEqual(take().filter((m) => m.kind === 'photo-ready'), [readyFor('small.png', 40, 50)]);

  // The one sent first is read first, after the newer one came.
  photo('first.png');
  photo('second.png');
  reading.get('first.png')!.done(60, 60);
  await settle();
  assert.deepEqual(take(), []);
  reading.get('second.png')!.done(70, 70);
  await settle();
  assert.deepEqual(take(), [readyFor('second.png', 70, 70)]);

  // The one sent first cannot be read: the newer one is still the photo.
  photo('broken.png');
  photo('good.png');
  reading.get('good.png')!.done(80, 80);
  reading.get('broken.png')!.fail();
  await settle();
  assert.deepEqual(take(), [readyFor('good.png', 80, 80)]);
  send({ kind: 'build', id: 2, params: { ...NIGHTLIGHT_DEFAULTS, shape: 'nightlight', width: 30, height: 40, pitch: 2.5 } });
  await settle(() => built() !== undefined);
  const second = built()!;
  assert.equal(second.kind === 'built' && second.job, 'good-nightlight');
  take();

  // One photo alone, read or not, is as before.
  photo('alone.png');
  reading.get('alone.png')!.done(90, 90);
  await settle();
  assert.deepEqual(take(), [readyFor('alone.png', 90, 90)]);
  photo('unreadable.png');
  reading.get('unreadable.png')!.fail();
  await settle();
  assert.deepEqual(take(), [{ kind: 'photo-failed', message: 'The photo could not be read: Error: unreadable' }]);
});
