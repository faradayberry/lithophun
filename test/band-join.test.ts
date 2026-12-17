// The band join addendum: BT-02, BT-05 to
// BT-08. BT-01 and BT-03, the large jobs, are in band-join-slow.test.ts; BT-04
// needs a browser (run by hand); BT-09 is the full run (tools/random-full.mjs).
// BT-06's and BT-07's expected hashes were taken from the build at commit
// a1dd83f, before any band join code, with the photo and settings below
// (LITHOPHUN_PRINT_BJ=1 prints them). NA-14 and NA-17's draws, for the
// nightlight shade's round corners, are here too, with "before" at commit
// acf7740, and EA-08's files, with "before" at commit 9523489.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { buildCylinder } from '../src/cylinder.js';
import { buildNightlight, nightlightSamples, seamGroove } from '../src/nightlight.js';
import { buildDome } from '../src/dome.js';
import { buildColourPanel } from '../src/colour-panel.js';
import { buildStrip, STRIP_JOB } from '../src/strip.js';
import { buildColourStrip, COLOUR_STRIP_JOB } from '../src/colour-strip.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportColourPanel, exportMesh, type ExportFormat } from '../src/export.js';
import { MemorySink } from '../src/sink.js';
import { decodePng } from '../src/png.js';
import { FIXED_JOBS, jobGenerator, JOB_SHAPES, randomJob, type JobGenerator } from '../src/random-jobs.js';
import { bandJoin, JoinFailed } from '../src/bandjoin.js';
import { closedTubeMesh } from '../src/closedtube.js';
import { uniteParts, watchKernelCalls } from '../src/kernel.js';
import { kernelTimeLimitMs, tooLongMessage } from '../src/limits.js';
import { compareJoin, joinComparisonFails } from './join-compare.js';
import type { Mesh } from '../src/mesh.js';
import type { Rgba8 } from '../src/png.js';

const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

/** A colour photo with smooth tones in each channel, for every shape here. */
function photo(width: number, height: number): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = 4 * (y * width + x);
      data[o] = Math.round(127.5 + 127.5 * Math.sin(x / 8));
      data[o + 1] = Math.round(127.5 + 127.5 * Math.cos(y / 6));
      data[o + 2] = Math.round(127.5 + 127.5 * Math.sin((x - y) / 10));
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

async function filesOf(mesh: Mesh, thickness: Float64Array | undefined, tMin: number | undefined, job: string): Promise<Record<string, Uint8Array>> {
  const validation = validate(mesh, { thickness, tMin, selfIntersection: checkSelfIntersection });
  const out: Record<string, Uint8Array> = {};
  for (const format of ['3mf', 'stl'] as ExportFormat[]) {
    const sink = new MemorySink();
    await exportMesh(mesh, validation, format, job, async () => sink);
    out[`${job}.${format}`] = sink.bytes();
  }
  return out;
}

/** BT-07: every shape and strip without a kernel union, at its defaults, as files: name to "length hash". */
async function unitedFreeExports(): Promise<Record<string, string>> {
  const files: Record<string, Uint8Array> = {};
  const image = photo(96, 72);
  // ND-02: at the height of the files before the band join.
  const cylinder = await buildCylinder(image, { height: 100, fitter: false });
  Object.assign(files, await filesOf(cylinder.mesh, cylinder.thickness, cylinder.settings.tMin, 'bt07-cylinder-no-fitter'));
  const dome = buildDome(image);
  Object.assign(files, await filesOf(dome.mesh, dome.thickness, dome.settings.tMin, 'bt07-dome'));
  const panel = buildColourPanel(image);
  const validations = panel.bodies.map((mesh, b) => validate(mesh, { thickness: panel.bodyThickness[b], tMin: panel.bodyMinimum[b], selfIntersection: checkSelfIntersection }));
  for (const format of ['3mf', 'stl-zip'] as const) {
    const sink = new MemorySink();
    await exportColourPanel(panel, validations, format, 'bt07-colour-panel', async () => sink);
    files[`bt07-colour-panel.${format}`] = sink.bytes();
  }
  Object.assign(files, await filesOf(buildStrip(), undefined, undefined, STRIP_JOB));
  Object.assign(files, await filesOf(buildColourStrip(), undefined, undefined, COLOUR_STRIP_JOB));
  const hashes: Record<string, string> = {};
  for (const name of Object.keys(files).sort()) hashes[name] = `${files[name].length} ${sha256(files[name])}`;
  return hashes;
}

/** BT-06: each fixed test's settings and photo, as one hash per job; the corner radius aside, which came later (NL-46). */
function fixedJobDraws(): string[] {
  return FIXED_JOBS.map((fixed) => {
    const job = randomJob(fixed.shape, fixed.seed, fixed.index, fixed.minPitch, fixed.generator);
    const { cornerRadius, ...settings } = job.settings;
    assert.equal(cornerRadius !== undefined, fixed.shape === 'nightlight');
    const drawn = JSON.stringify({ settings, width: job.photo.width, height: job.photo.height, photo: sha256(job.photo.data) });
    return `${fixed.shape} ${fixed.seed}/${fixed.index} ${sha256(drawn)}`;
  });
}

const BT06_EXPECTED: string[] = [
  'cylinder 12345/5 d6abf37cba4513cf611af0cdbfd9fe5f2a40adbc35e5f3c80c2a9377bcb54195',
  'cylinder 777/19 635d18a6c0d58849cdedc36c36fb30bf95f3a29bbc2722a0d37c1cfcb0a19a8c',
  'cylinder 777/173 637b24c206d2a51df7b6d49ee93d63c7bf317928ea0ffb60cb3ce3dd4f121f55',
  'cylinder 777/189 1dd491d57834d6ffd14ac0b5c1eb341d33c67c48cd46533a597b1c3315764927',
  'cylinder 20261206/145 fc02eb069d1c047c9968abd191dd6acf2cd2f58837c41739be3258d429a294dc',
  'cylinder 20261206/168 3fc34226a38361f1879d84cf16d7b28c34812c7b4aab94269c7c5c89774ef049',
  'cylinder 20261206/177 80a19a318eea76bf65470d7fd977af729008c5cc435d756aefcb7235e9c20ab5',
  'cylinder 20261206/220 b0dbe579e45593a8934890f0a5fb0c30a358a23e82187cec58f853cd2eb5f631',
  'cylinder 20261206/359 aaa8e7013df7014dc01f135b398a5e8a2184230e899ca75a921a24f052c24cdf',
  'cylinder 20261206/418 1f9b5c1d88528a53e7bf004a2bbdfad17e7f3957004731f7d74831d38623d7e0',
  'cylinder 20261206/422 84da61f12bdc9d2afbd5203aa6f3594e30f68e228bc19bb06875971c0d71077a',
  'cylinder 20261206/475 3a8b20bf9324398ab2e067e6951425e289df41148855fd8a924d34d599bfde29',
  'cylinder 20261206/584 232f3e572a403fccdddd15bf3a0f8819ad4ab76519ac951f7480892398429c2e',
  'cylinder 20261206/858 0871c857bc0c8c5f143c91e43be5eec02281f8d10e5a697e065bd7063ff120a7',
  'cylinder 20261206/886 f71df46ce4dff9fb1ce2e309c01b54b2bc39d48b500dbbe18d5ae4c2b549a683',
  'cylinder 20261206/936 d3e258906ba49525fca9b0b3a19756f225126562eb92fb83b4a2ae84e119a26b',
  'nightlight 1253813684/44 63b83e015190b5d0b5ba975614ee2a31d075919cb1d3936b4ff6bcdbee864c31',
  'nightlight 777/27 2be3e1e11d073fb6e63fc9fbd5b5c72b5de9a2b7d936d47bcf5f0a34bf48f16f',
  'nightlight 777/69 c6589f0e26a7501dc742cb107ca41576906f86e599bf76956cc04a29c281925d',
  'nightlight 777/70 bdabae159190f5e9f173447481caa41696793c87c2f80fb46eeb74f99669d1d8',
  'nightlight 777/152 e1e433c446bbcb517b3f3b7d8221e527d9c93ef2a769f2437cffaa9dcd0ce21a',
  'nightlight 777/193 e019717dce12bad0260b9178c04e4d34901657bd9ff086a973ef6d636fa4b58d',
  'cylinder 20261206/1006 6777740fe64e4b13013d3f7e85acfc5ef838b86df66bbad82df8a3373c5a490e',
  'cylinder 20261206/1007 caf1c719ba00c62003f3a1c8c1c8ec9c2d142f257b852bd2aa88f583cc44039a',
  'cylinder 20261206/1019 65cfb78130992427b100fd3581442507f20bb8b86c9b68fa43575cb859b78205',
  'cylinder 20261206/1024 ea2a197d127a7ccbbb2794a10d222afe3709c30c2c18c293924bd5af23c20de2',
  'cylinder 20261206/1027 41d8830a84e5ce8223b94d9772e75636ae959448dfdbad482fe9dce8caf8a51c',
  'cylinder 20261206/1039 c9bf2495d686fcd2a18f84516bdffc94800f957dd33886b458afc95947adc412',
  'cylinder 20261206/1041 d7e200f462c5a6c6c273406c790af539883c429e234d36f86497e0eafeeabe10',
  'cylinder 20261206/1047 f017b6f4169ea58bbb86dbea5fd5a98863f9c9a2654ca7383fc364e86eea7ef3',
  'cylinder 20261206/1012 5dd7bd997a0b6cbee03bd7465ae4112905068c7c87bb6f1264d93b6f14f9bff8',
  'cylinder 20261206/1037 88e35af81e4c8e8a17b5518007babf630b6c74fcb83177a70004c3739bfdf9b1',
  'cylinder 1618033/1014 d6e1d95c8e96cd5e3782342ede7b96335c2d34abece1f36fea840929a7d6606b',
];

// Taken again once for the release name alone (SR-33): every file differs from
// a1dd83f's only by the name in its 3MF metadata, its STL header and the
// strips' file names, with the sizes and checksums that follow from them.
// The STLs taken again once more for WR-22 of web release v1.2: each normal
// now comes from its triangle's points as the file holds them. Each STL keeps
// its size, header, count and points; the colour panel's zip, which compresses
// its four STLs, changes size with them. The strips' points are 32-bit floats
// already, so their files do not change.
// The colour panel's two files taken again for its fine lines (CO-34 of colour
// panel v1.1): the same triangles, and only the heights of the points inside
// the photo changed. Every other file is the same.
const BT07_EXPECTED: Record<string, string> = {
  'bt07-colour-panel.3mf': '4938611 20bc57a8ee2aded5750ad548d51eb56efec89d55d2007d67abf1cddae47e15c2',
  'bt07-colour-panel.stl-zip': '4491631 fe96f3939e613ff2eb20c3a8ec72c0a0f3620bf3d8da5887d9d96d4f2c82c999',
  // The cylinder's, taken again once for its picture edges and seam grooves (CE-01 to CE-05), with as many points and
  // triangles as before. test/cylinder-edges.test.ts checks what changed against commit 9523489, which still had a1dd83f's files.
  'bt07-cylinder-no-fitter.3mf': '12934850 9fe43ff494b92886efe61659a82f52b18885b8b6aaecc4bcaa696ea0cf3e05cf',
  'bt07-cylinder-no-fitter.stl': '63227184 101fb72f3888f28ed31065ae5754d0a6af5aada82e8a1079526efd15428b3a54',
  // The dome's defaults of 7 Dec 2026 (DM-70 to DM-75). For the same sizes the builder gives the same bytes as at a7e770e.
  // Taken again once for the slots that run the whole neck (DM-26, DM-101, DM-102, DA-31): version 1.11's file with
  // the sphere and its relief the same, and the slots from the lip's bottom. Taken again once more for the V at each
  // slot's end (DM-38, DA-36 of dome v1.14): version 1.13's triangles, and its points but the 440 the V raises.
  'bt07-dome.3mf': '27088284 9307b9131361f266ae0e34d2e5b03dc477d53c21d3fc4031b9bae369064a39b8',
  'bt07-dome.stl': '121912084 03a5d3131ed4046a29ae97eba896b32d70c5baa0a7358c6189a1be30859f5884',
  'lithophun-calibration-strip.3mf': '2185 55c3ed426c03717dec5d4f9522fd2bc73c47012ac4d8f713285c77869e24ee5f',
  'lithophun-calibration-strip.stl': '7684 bb903268393adda81487c9cf151027827a4c0d50d069249386e347444e0b69d9',
  // The color strip's files named in American spelling (WR-78): its 3MF differs only by the name its model carries,
  // with the checksum that follows; its STL, whose header names no job, is the same.
  'lithophun-color-strip.3mf': '2120 2ff0c93e0382678cffd7aef8eedb7724e677775b2994f276a9fcda7487d2a0c4',
  'lithophun-color-strip.stl': '7284 897400ff105834e707105bf8d4c299fee5007bee3136bf6e323fc62998f444ce',
};

test('BT-06: every fixed test of WR-60 draws the same settings as before the new seeding', () => {
  const got = fixedJobDraws();
  if (process.env.LITHOPHUN_PRINT_BJ) console.log(JSON.stringify(got, null, 2));
  assert.deepEqual(got, BT06_EXPECTED);
});

test('NL-46, NA-17: a nightlight job draws its corner radius last, evenly from 0 to 12 mm, and everything else as before', () => {
  const drawn: string[] = [];
  const tenths = new Array<number>(10).fill(0);
  for (let index = 0; index < 1050; index++) {
    const job = randomJob('nightlight', 1, index, index < 1000 ? 1.0 : null);
    const { cornerRadius, ...settings } = job.settings;
    const radius = cornerRadius as number;
    assert.ok(radius >= 0 && radius <= 12, `job ${index}: ${radius}`);
    tenths[Math.min(9, Math.floor(radius / 1.2))]++;
    drawn.push(JSON.stringify({ settings, width: job.photo.width, height: job.photo.height, photo: sha256(job.photo.data) }));
  }
  assert.equal(sha256(drawn.join('\n')), '7c1e5571f0186a4f36a439dd20f687d615eeff78b7e4a35de2ba275ba5a1008b', "acf7740's own draws of seed 1's jobs");
  assert.ok(Math.min(...tenths) >= 60 && Math.max(...tenths) <= 150, `the radii by tenths of the range: ${tenths.join(', ')}`);
});

test("EA-08: the nightlight shade exports the same bytes as before the cylinder's picture edges; the dome, the color panel and the strips are BT-07's", { timeout: 600000 }, async () => {
  // ND-01: at the shade's measurements of commit 9523489, which made these files.
  const m = await buildNightlight(photo(96, 72), { openingAngle: 130, clipHeight: 1.5, clipWall: 2, standoff: 22, cornerRadius: 6 });
  const files = await filesOf(m.mesh, m.thickness, m.settings.tMin, 'ea08-nightlight');
  assert.deepEqual(Object.fromEntries(Object.entries(files).map(([name, b]) => [name, `${b.length} ${sha256(b)}`])), {
    'ea08-nightlight.3mf': '1671831 c9289bb870a7d5b1df8b0da298d5fff0b4e415ceed5cbee2889963574ab8ebdc',
    'ea08-nightlight.stl': '11536684 3bd75379e1045a9e883dcb0c32b606e2746a58ab9636df498c62ce7d30c509b4',
  });
});

test('BT-07: every shape and strip without a kernel union exports the same bytes as before the band join', { timeout: 600000 }, async () => {
  const got = await unitedFreeExports();
  if (process.env.LITHOPHUN_PRINT_BJ) console.log(JSON.stringify(got, null, 2));
  assert.deepEqual(got, BT07_EXPECTED);
});

// ---- BT-02: the acceptance tests of the shapes the kernel unites, by the band join and by the earlier whole union.

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
const grey = (width: number, height: number): Rgba8 => {
  const data = new Uint8Array(width * height * 4).fill(128);
  for (let o = 3; o < data.length; o += 4) data[o] = 255;
  return { width, height, data };
};

const BT02_JOBS: { name: string; shape: 'cylinder' | 'nightlight'; photo: () => Promise<Rgba8>; settings: Record<string, unknown> }[] = [
  { name: 'CA-05, grey photo, d 80, H 100, fitter at its defaults', shape: 'cylinder', photo: async () => grey(300, 300), settings: { diameter: 80, height: 100 } },
  { name: 'CA-06, CA-05 with inside relief', shape: 'cylinder', photo: async () => grey(300, 300), settings: { diameter: 80, height: 100, reliefSide: 'inside' } },
  { name: 'CA-07, P1 with the fitter at its defaults', shape: 'cylinder', photo: async () => decodePng(await readFile(P1), inflateSync), settings: {} },
  { name: 'NA-01, the shade at its defaults', shape: 'nightlight', photo: async () => grey(300, 400), settings: {} },
  { name: 'NA-04, ring clip', shape: 'nightlight', photo: async () => grey(300, 400), settings: { clip: 'ring' } },
  { name: 'NA-07, P1 at the defaults', shape: 'nightlight', photo: async () => decodePng(await readFile(P1), inflateSync), settings: {} },
  { name: 'NA-12, P1 with square corners', shape: 'nightlight', photo: async () => decodePng(await readFile(P1), inflateSync), settings: { cornerRadius: 0 } },
  { name: 'a corner radius of 5 mm at 30 × 80 mm, the plate as wide as the corners leave it', shape: 'nightlight', photo: async () => grey(300, 400), settings: { cornerRadius: 5, width: 30, baseDiameter: 40, standoff: 40 } },
];

/** NL-35: jobs whose corners' curve crosses the cut; the last by its grid's line only, the curve itself ending below. */
const NA14_JOBS: { name: string; settings: Record<string, unknown> }[] = [
  { name: 'corner radius 12 mm at the other defaults', settings: { cornerRadius: 12 } },
  { name: 'corner radius 12 mm, clip and web 0.8 mm high', settings: { cornerRadius: 12, clipHeight: 0.8, webHeight: 0.8 } },
  { name: 'the same at a pitch of 1.5 mm', settings: { cornerRadius: 12, clipHeight: 0.8, webHeight: 0.8, pitch: 1.5 } },
  { name: 'corner radius 0.996 mm at a pitch of 2.146 mm', settings: { cornerRadius: 0.996, clipHeight: 2.069, webHeight: 1, pitch: 2.146, width: 47.9, height: 78.1 } },
];

for (const job of NA14_JOBS) {
  test(`NA-14, BT-02: the corners' curve across the cut, ${job.name}: the band join against its own wall united in one piece`, { timeout: 600000 }, async () => {
    const c = await compareJoin('nightlight', grey(300, 400), job.settings);
    assert.ok(seamGroove(nightlightSamples(grey(300, 400), job.settings)), 'the seam groove is in both bodies');
    assert.ok(c.curveAtCut, JSON.stringify(c));
    assert.equal(joinComparisonFails(c), null, JSON.stringify(c));
  });
}

for (const job of BT02_JOBS) {
  test(`BT-02: ${job.name}: the band join against the earlier whole union`, { timeout: 600000 }, async () => {
    const image = await job.photo();
    const c = await compareJoin(job.shape, image, job.settings);
    if (job.shape === 'nightlight') assert.ok(seamGroove(nightlightSamples(image, job.settings)), 'NA-14: the seam groove is in both bodies');
    assert.ok(!c.photoAtCut && !c.curveAtCut, "at the default pitch upper part B's lowest grid row is a border row, and the shade's corners end below the cut");
    assert.equal(joinComparisonFails(c), null, JSON.stringify(c));
    assert.ok(Math.abs(c.volumeWhole) <= 1e-5 && c.boxWhole <= 1e-3, JSON.stringify(c));
  });
}

// ---- BJ-04, BJ-05: the join's match, on small tubes (a closed piece stands in for the kernel's result).

const tubeAngle = (nU: number, turn = 0) => (i: number) => (2 * Math.PI * (i + turn)) / nU;
const lowerPiece = (nU: number, zs: number) => closedTubeMesh({ nU, nV: 1, radius: 10, height: zs, rowPitch: zs, thickness: new Float64Array(2 * nU).fill(1), angle: tubeAngle(nU) });
function upperPiece(nU: number, zs: number, turn = 0): Mesh {
  const rowZ = Float64Array.from([20, 15, 10, zs]);
  return closedTubeMesh({ nU, nV: 3, radius: 10, height: 20, rowPitch: 5, thickness: new Float64Array(4 * nU).fill(1.5).fill(1, 3 * nU), angle: tubeAngle(nU, turn), bottomRim: false, rowZ });
}

test('BJ-04: two pieces that meet along the cut join into one closed body, A′ first, then B without its points on the cut', () => {
  const lower = lowerPiece(24, 3.5);
  const upper = upperPiece(24, 3.5);
  const joined = bandJoin(lower, upper, 3.5);
  assert.equal(joined.topFace, 2 * 24);
  assert.equal(joined.shared, 2 * 24);
  assert.equal(joined.mesh.positions.length / 3, lower.positions.length / 3 + upper.positions.length / 3 - 2 * 24);
  assert.deepEqual(joined.mesh.positions.subarray(0, lower.positions.length), lower.positions);
  const validation = validate(joined.mesh, { selfIntersection: checkSelfIntersection });
  assert.ok(validation.pass, String(validation.failed));
});

test('BJ-05: a join whose points do not match is refused, naming the join', () => {
  assert.throws(() => bandJoin(lowerPiece(24, 3.5), upperPiece(25, 3.5), 3.5), (e: unknown) => e instanceof JoinFailed && /^BJ-05: the band join failed/.test(e.message));
  assert.throws(() => bandJoin(lowerPiece(24, 3.5), upperPiece(24, 3.5, 0.5), 3.5), JoinFailed as never);
  assert.throws(() => bandJoin(lowerPiece(24, 3.5), upperPiece(24, 3.5), 3.6), JoinFailed as never);
});

test('BJ-08: each kernel call is reported with the triangles it was given, and when it ends; the limit is 60 s plus 10 s a million', async () => {
  const seen: string[] = [];
  watchKernelCalls({ start: (n) => seen.push(`start ${n}`), end: () => seen.push('end') });
  try {
    await uniteParts([{ kind: 'mesh', mesh: lowerPiece(24, 3.5) }, { kind: 'box', min: [-2, -2, 0], max: [2, 2, 1] }]);
  } finally {
    watchKernelCalls(null);
  }
  assert.deepEqual(seen, [`start ${4 * 24 * 2 + 12}`, 'end']);
  assert.equal(kernelTimeLimitMs(0), 60_000);
  assert.equal(kernelTimeLimitMs(2_500_000), 85_000);
  assert.match(tooLongMessage(85_000, 0.35, 1_000_000), /^BJ-08: the build took too long: the parts kernel had not finished after 85 s, so it was stopped; a pitch of 0\.35 mm brings it to 1,000,000 triangles or fewer$/);
});

// ---- BT-05: hashed seeds.

/** The first three draws of jobs 0 to 999 of a shape under one seed. */
function firstDraws(shape: (typeof JOB_SHAPES)[number], seed: number, generator: JobGenerator): number[][] {
  const draws: number[][] = [[], [], []];
  for (let index = 0; index < 1000; index++) {
    const r = jobGenerator(shape, seed, index, generator);
    for (let d = 0; d < 3; d++) draws[d].push(r.next());
  }
  return draws;
}

function correlation(x: number[], y: number[]): number {
  const n = x.length;
  const mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let k = 0; k < n; k++) {
    sxy += (x[k] - mx) * (y[k] - my);
    sxx += (x[k] - mx) ** 2;
    syy += (y[k] - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}

/** The most of the 1,000 differences, taken modulo 1, that fall in any one tenth of the range. */
function fullestTenth(a: number[], b: number[]): number {
  const bins = new Array<number>(10).fill(0);
  for (let k = 0; k < a.length; k++) bins[Math.min(9, Math.floor((((a[k] - b[k]) % 1) + 1) % 1 * 10))]++;
  return Math.max(...bins);
}

test('BT-05: seeds 1 and 2: neighbouring jobs and the same job under two seeds draw unrelated values', () => {
  const report: string[] = [];
  for (const shape of JOB_SHAPES) {
    const one = firstDraws(shape, 1, 'hashed');
    const two = firstDraws(shape, 2, 'hashed');
    for (let d = 0; d < 3; d++) {
      for (const [seed, draws] of [[1, one], [2, two]] as const) {
        const r = correlation(draws[d].slice(0, -1), draws[d].slice(1));
        assert.ok(r >= -0.15 && r <= 0.15, `${shape}, seed ${seed}, draw ${d + 1}: neighbouring jobs correlate by ${r.toFixed(3)}`);
      }
      const most = fullestTenth(one[d], two[d]);
      assert.ok(most <= 150, `${shape}, draw ${d + 1}: ${most} of the 1,000 differences between the seeds fall in one tenth`);
      report.push(`${shape} ${d + 1}: ${most}`);
    }
  }
  // The earlier seeds moved every job by one constant: all 1,000 differences fall in one tenth.
  assert.equal(fullestTenth(firstDraws('cylinder', 1, 'd05')[0], firstDraws('cylinder', 2, 'd05')[0]), 1000);
});

// ---- BT-08: EX-12 for the joined bodies.

async function exportBoth(mesh: Mesh, thickness: Float64Array, tMin: number, job: string): Promise<Uint8Array[]> {
  const validation = validate(mesh, { thickness, tMin, selfIntersection: checkSelfIntersection });
  assert.ok(validation.pass, String(validation.failed));
  const out: Uint8Array[] = [];
  for (const format of ['3mf', 'stl'] as ExportFormat[]) {
    const sink = new MemorySink();
    await exportMesh(mesh, validation, format, job, async () => sink);
    out.push(sink.bytes());
  }
  return out;
}

test('BT-08: the job of CA-05 and the nightlight shade at its defaults, each built twice, give byte-identical files', { timeout: 600000 }, async () => {
  for (const shape of ['cylinder', 'nightlight'] as const) {
    const runs: Uint8Array[][] = [];
    for (let n = 0; n < 2; n++) {
      const m = shape === 'cylinder' ? await buildCylinder(grey(300, 300), { diameter: 80, height: 100 }) : await buildNightlight(grey(300, 400));
      runs.push(await exportBoth(m.mesh, m.thickness, m.settings.tMin, `bt08-${shape}`));
    }
    for (let f = 0; f < 2; f++) assert.equal(sha256(runs[1][f]), sha256(runs[0][f]), `${shape}, file ${f}`);
  }
});
