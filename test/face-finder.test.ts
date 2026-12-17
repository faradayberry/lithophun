// Auto tone's face finder (Auto tone addendum v1.1, AT-31 to AT-36) in Node: input F1's cascade, a window's score,
// the scan of window sizes and centers, the clusters, the faces' weights, and AT-26 on the addendum's pictures.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { decodePng } from '../src/png.js';
import { workingPicture, type WorkingPicture } from '../src/auto-tone.js';
import {
  clusters, detections, FACE_AREA, FACE_SCORE, FACE_WEIGHT, faceWeights, findFaces, grayOf, overlap, readCascade, windowScore, windowSizes, type Detection,
  type GrayPicture,
} from '../src/face-finder.js';

const F1 = 'inputs/F1/facefinder';

test('AT-31, AT-32: input F1 is the cascade the addendum names: 239,632 bytes, 468 trees of depth 6, and its bytes are exactly these', async () => {
  const bytes = new Uint8Array(await readFile(F1));
  assert.equal(bytes.length, 239_632);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'd8014993e7298c7b1865d1f8b855d6dbf4ec5c808bf879e2091ab6837abf90cd');
  const c = readCascade(bytes);
  assert.deepEqual([c.depth, c.trees, c.codes.length, c.leaves.length, c.thresholds.length], [6, 468, 468 * 252, 468 * 64, 468]);
  // Read again by hand: 8 bytes skipped, d and m, then tree 0's first four test codes, its first leaf and its
  // threshold, and the last tree's threshold, the file's last four bytes.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.deepEqual([view.getInt32(8, true), view.getInt32(12, true)], [6, 468]);
  assert.deepEqual([...c.codes.slice(0, 4)], [16, 17, 18, 19].map((k) => view.getInt8(k)));
  assert.equal(c.leaves[0], view.getFloat32(16 + 252, true));
  assert.equal(c.thresholds[0], view.getFloat32(16 + 252 + 256, true));
  assert.equal(c.thresholds[467], view.getFloat32(239_628, true));
  // A byte fewer or more is no cascade of this kind, nor is anything else.
  assert.throws(() => readCascade(bytes.subarray(0, bytes.length - 1)));
  assert.throws(() => readCascade(Uint8Array.from([...bytes, 0])));
  assert.throws(() => readCascade(new TextEncoder().encode('<!doctype html><title>Not found</title>')));
});

/** AT-32's bytes for a cascade of the trees given. */
function cascadeBytes(depth: number, trees: { codes: number[]; leaves: number[]; threshold: number }[]): Uint8Array {
  const nCodes = 4 * 2 ** depth - 4, nLeaves = 2 ** depth;
  const bytes = new Uint8Array(16 + trees.length * (nCodes + 4 * nLeaves + 4));
  const view = new DataView(bytes.buffer);
  view.setInt32(8, depth, true);
  view.setInt32(12, trees.length, true);
  let at = 16;
  for (const t of trees) {
    t.codes.forEach((a, k) => view.setInt8(at + k, a));
    at += nCodes;
    t.leaves.forEach((v, l) => view.setFloat32(at + 4 * l, v, true));
    at += 4 * nLeaves;
    view.setFloat32(at, t.threshold, true);
    at += 4;
  }
  return bytes;
}

/** A gray picture, its value at each block given. */
function gray(width: number, height: number, at: (x: number, y: number) => number): GrayPicture {
  const g = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) g[y * width + x] = at(x, y);
  return { width, height, gray: g };
}

test('AT-33: a window\'s score: each tree steps from node 1 by its comparisons, adds its leaf, and the window scores −1 as soon as the sum is not over a tree\'s threshold', () => {
  // One tree of depth 1: node 1 compares the value 5 columns left of the center with the one 5 columns right, at
  // size 20 (codes −64 and 64: −64 · 20 / 256 = −5). Not greater goes to node 3, leaf 1; greater to node 2, leaf 0.
  const tree = { codes: [0, -64, 0, 64], leaves: [-1, 2], threshold: 0.5 };
  const one = readCascade(cascadeBytes(1, [tree]));
  const rising = gray(21, 21, (x) => 10 * x), falling = gray(21, 21, (x) => 200 - 9 * x);
  assert.equal(windowScore(one, rising, 10, 10, 20), 2 - 0.5);
  assert.equal(windowScore(one, falling, 10, 10, 20), -1);
  // Equal values are not greater: node 3.
  assert.equal(windowScore(one, gray(21, 21, () => 7), 10, 10, 20), 1.5);
  // A second tree: the sum 2 + 0.25 is not over 3, so the window scores −1; over 1, it scores the sum less 1.
  assert.equal(windowScore(readCascade(cascadeBytes(1, [tree, { codes: [0, 0, 0, 0], leaves: [0.25, 0.25], threshold: 3 }])), rising, 10, 10, 20), -1);
  assert.equal(windowScore(readCascade(cascadeBytes(1, [tree, { codes: [0, 0, 0, 0], leaves: [0.25, 0.25], threshold: 1 }])), rising, 10, 10, 20), 2.25 - 1);
  // Depth 2: node 1 sends to node 2 or 3, and each of those to its own leaves, k − 4. Node 2's codes are bytes 4 to 7,
  // node 3's 8 to 11: here node 3 compares the rows ⌊10 − 1.016⌋ = 8 and ⌊10 + 1.016⌋ = 11 (codes ±13 at size 20).
  const deep = readCascade(cascadeBytes(2, [{ codes: [0, -64, 0, 64, 0, 0, 0, 0, -13, 0, 13, 0], leaves: [1, 2, 3, 4], threshold: 0 }]));
  assert.equal(windowScore(deep, gray(21, 21, (x, y) => x + 10 * y), 10, 10, 20), 4, 'node 3, then not greater: node 7, leaf 3');
  assert.equal(windowScore(deep, gray(21, 21, (x, y) => x + 100 - 10 * y), 10, 10, 20), 3, 'node 3, then greater: node 6, leaf 2');
});

test('AT-34: window sizes from 20, each 1.1 times the one before while 1000 or less; for each, centers from the margin by the step, rows then columns', () => {
  const sizes = windowSizes();
  assert.equal(sizes.length, 42);
  assert.equal(sizes[0], 20);
  for (let k = 1; k < sizes.length; k++) assert.equal(sizes[k], sizes[k - 1] * 1.1);
  assert.ok(sizes[41] <= 1000 && sizes[41] * 1.1 > 1000);
  // A cascade that passes every window: on a picture 40 wide and 30 tall, sizes 20 to 29.282 fit, with steps of 2
  // and margins of 11 to 15: 50, 36, 24, 14 and 6 windows.
  const pass = readCascade(cascadeBytes(1, [{ codes: [0, 0, 0, 0], leaves: [1, 1], threshold: 0 }]));
  const found = detections(pass, gray(40, 30, () => 100));
  assert.equal(found.length, 50 + 36 + 24 + 14 + 6);
  assert.deepEqual(found.slice(0, 3).map((d) => [d.row, d.col, d.size, d.score]), [[11, 11, 20, 1], [11, 13, 20, 1], [11, 15, 20, 1]]);
  assert.deepEqual(found.slice(10, 11).map((d) => [d.row, d.col]), [[13, 11]], 'the next row');
  assert.deepEqual([found[50].row, found[50].col, found[50].size], [12, 12, 20 * 1.1]);
  assert.deepEqual([found.at(-1)!.row, found.at(-1)!.col], [15, 25]);
  // A gray value is round(255 · v).
  assert.deepEqual([...grayOf({ n: 1, width: 4, height: 1, v: Float64Array.from([0, 0.5, 0.501, 1]) }).gray], [0, 128, 128, 255]);
});

test('AT-35: the detections by score, ties in the scan\'s order; each not yet in a cluster starts one, which every later one overlapping its first by over 0.2 joins', () => {
  const d = (row: number, col: number, score: number, size = 20): Detection => ({ row, col, size, score });
  assert.equal(overlap(d(50, 50, 1), d(50, 50, 1)), 1);
  assert.equal(overlap(d(50, 50, 1), d(80, 50, 1)), 0);
  assert.equal(overlap(d(50, 50, 1, 2), d(51, 50, 1, 2)), 1 / 3);
  const a = d(50, 50, 5), b = d(52, 50, 7), c = d(90, 90, 7), joins = d(50, 62, 1), apart = d(50, 66, 3);
  // b overlaps a by 360 / 440, \`joins\` by 144 / 656, just over 0.2, and \`apart\` by 72 / 728; b and c tie, b first.
  assert.ok(overlap(b, joins) > 0.2 && overlap(b, apart) < 0.2);
  const found = clusters([a, b, c, joins, apart]);
  assert.deepEqual(found, [
    { row: (52 + 50 + 50) / 3, col: (50 + 50 + 62) / 3, size: 20, score: 13 },
    { row: 90, col: 90, size: 20, score: 7 },
    { row: 50, col: 66, size: 20, score: 3 },
  ]);
  // c first in the scan: it starts the first cluster of the tie.
  assert.deepEqual(clusters([c, b]).map((x) => x.row), [90, 52]);
  // A later detection joins by its overlap with the cluster's first, not with the others in it.
  assert.deepEqual(clusters([d(50, 50, 3), d(50, 63, 2), d(50, 76, 1)]).map((x) => x.score), [5, 1]);
});

test('AT-36: a face is a cluster scoring 20 or more; a block whose center lies in the square 1.5 times its size around it, edges included, weighs 5, and every other 1', () => {
  assert.deepEqual([FACE_SCORE, FACE_AREA, FACE_WEIGHT], [20, 1.5, 5]);
  const picture: WorkingPicture = { n: 1, width: 20, height: 16, v: new Float64Array(320) };
  // Size 4 at row 9.5, column 10: the square runs from 6.5 to 12.5 down and 7 to 13 across, edges included: rows 6
  // to 12 and columns 7 to 12 (centers 7.5 to 12.5; 6.5 and 13.5 are out across).
  const w = faceWeights(picture, [{ row: 9.5, col: 10, size: 4, score: 30 }]);
  const heavy = [...w.keys()].filter((k) => w[k] === 5).map((k) => [Math.floor(k / 20), k % 20]);
  assert.deepEqual(heavy, [6, 7, 8, 9, 10, 11, 12].flatMap((y) => [7, 8, 9, 10, 11, 12].map((x) => [y, x])));
  assert.equal(w.filter((x) => x === 1).length, 320 - 42);
  // Two faces' areas that meet: their blocks weigh 5, not more.
  assert.equal(Math.max(...faceWeights(picture, [{ row: 8, col: 8, size: 4, score: 25 }, { row: 9, col: 9, size: 4, score: 25 }])), 5);
});

// ---- AT-26: the finder on the addendum's pictures.

const PICTURES: [string, string][] = [
  ['the Mona Lisa nightlight picture', 'inputs/P5/mona-lisa-nightlight.png'],
  ['the Mona Lisa color picture', 'inputs/P5/mona-lisa-color.png'],
  ['the Great Wave', 'inputs/P6/great-wave-cylinder.png'],
  ['input P1', 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png'],
  ['input P2', 'inputs/P2/moon_mosaic_print.png'],
  ['input P3', 'inputs/P3/lroc_color_2k.png'],
  // The dome's preset maps: the Moon's, input P4, and D1 to D10.
  ...['P4/moon', 'D1/mercury', 'D2/earth', 'D3/mars', 'D4/jupiter', 'D5/io', 'D6/europa', 'D7/ganymede', 'D8/callisto', 'D9/enceladus', 'D10/pluto'].map(
    (f): [string, string] => [`the dome's map ${f.split('/')[1]}`, `inputs/${f}.png`],
  ),
];

test('AT-26: the Mona Lisa nightlight picture and the color picture each have one face, where and as strong as the addendum gives it; every other picture none, and no cluster scoring 2', { timeout: 600000 }, async () => {
  const cascade = readCascade(new Uint8Array(await readFile(F1)));
  const said = (f: Detection) => `row ${f.row.toFixed(2)}, column ${f.col.toFixed(2)}, size ${f.size.toFixed(2)}, score ${f.score.toFixed(2)}`;
  for (const [name, file] of PICTURES) {
    const { clusters: all, faces } = findFaces(cascade, workingPicture(decodePng(new Uint8Array(await readFile(file)), inflateSync)));
    if (name === 'the Mona Lisa nightlight picture') assert.deepEqual(faces.map(said), ['row 168.30, column 176.80, size 157.45, score 151.60'], name);
    else if (name === 'the Mona Lisa color picture') assert.deepEqual(faces.map(said), ['row 110.00, column 143.40, size 88.31, score 168.61'], name);
    else assert.ok(all.every((c) => c.score < 2), `${name}: ${all.map(said).join('; ')}`);
  }
});
