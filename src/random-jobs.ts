// Random-settings jobs, WR-60 and WR-61
// (in place of experiment 2). Every setting, the tone settings included, is
// drawn at random across its full range; the job must end in a mesh that
// passes the validator (M-40, M-41) or in a refusal by a stated rule. Nine
// dome jobs in ten then draw the mount and the bulb again, within what
// DM-77's refusal and DM-78 accept (DM-79); a dome
// job's photo is placed by its three angles, each drawn across its range,
// with no map orientation since version 1.7 (DM-92, DM-06, DM-09). Half
// the dome jobs within those limits then draw the pointed pole on, with
// outside relief and no vent hole, and the rest of the dome jobs draw it
// across its full range (DM-79 v1.15), last of all. Each
// job has its own generator, seeded from the run's seed, the shape and the
// job's number (BJ-10), so any one job can be
// run again alone. The fixed tests found before BJ-10 keep the earlier seeds.

import { Lcg } from './rng.js';
import { NUMERIC_SETTINGS, numericSetting } from './ui-settings.js';
import { buildCylinder, CYLINDER_DEFAULTS } from './cylinder.js';
import { buildNightlight, NIGHTLIGHT_DEFAULTS } from './nightlight.js';
import { buildDome, DOME_DEFAULTS, mountSizes, NECK_LENGTH, SCREW_REACH_NEEDED, shortestSlot, slotEnds } from './dome.js';
import { buildColourPanel, COLOUR_PANEL_DEFAULTS } from './colour-panel.js';
import type { SlotSpec } from './colour.js';
import { validate } from './validate.js';
import { checkSelfIntersection } from './selfintersect.js';
import { Refusal } from './refusal.js';
import { outOfMemory } from './limits.js';
import { freshKernel, KernelOutOfMemory } from './kernel.js';
import { JoinFailed } from './bandjoin.js';
import type { Rgba8 } from './png.js';
import type { StoredProfileSpec } from './profile.js';

export type JobShape = 'cylinder' | 'nightlight' | 'dome' | 'colour';
/** CO-73: the colour panel joins the random-settings tests. */
export const JOB_SHAPES: readonly JobShape[] = ['cylinder', 'nightlight', 'dome', 'colour'];

/** WR-60 as KC-04 amends it: a job fails the run over 60 s plus 10 s for each million triangles in its result. */
export function jobTimeLimitMs(triangles: number): number {
  return 60_000 + (10_000 * triangles) / 1_000_000;
}

/**
 * BJ-10: where a job's draws start. 'hashed': from a hash of the run seed, the
 * shape and the job's index, for every new run. 'd05': the earlier seed, from
 * the run seed and the job's number alone, kept by the fixed tests found with it.
 */
export type JobGenerator = 'hashed' | 'd05';

/** BJ-10: the log names the generator. */
export const GENERATOR_NAMES: Readonly<Record<JobGenerator, string>> = {
  hashed: "hashed seeds (BJ-10): MurmurHash3's 32-bit finaliser over the run seed, the shape and the job's index, then D-05's generator",
  d05: "the earlier seeds: the run seed and the job's number, then D-05's generator (before BJ-10)",
};

/** DM-79: how a dome job drew its screw reach, holder depth, globe drop and bulb diameter. */
export type MountDraw = 'within limits' | 'full range';

export interface RandomJob {
  shape: JobShape;
  seed: number;
  index: number;
  generator: JobGenerator;
  settings: Record<string, unknown>;
  photo: Rgba8;
  /** DM-79, dome jobs only. */
  mount?: MountDraw;
}

export type JobOutcome =
  | { kind: 'mesh'; triangles: number; ms: number }
  | { kind: 'refused'; rule: string; message: string; ms: number }
  | { kind: 'invalid'; failed: string; triangles: number; ms: number }
  | { kind: 'crash'; message: string; ms: number };

/** The earlier job seed, from the run's seed and the job's number: a new run seed moved every job's draws by one constant. */
export function jobSeed(seed: number, index: number): number {
  return (Math.imul(seed >>> 0, 1_000_003) + Math.imul(index + 1, 2_654_435_761)) >>> 0;
}

/** The 32-bit finaliser of MurmurHash3 (public domain), the mixer BJ-10 names. */
function mix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** BJ-10: the job's seed, the finaliser applied to the run seed, then to the shape's number, then to the job's index, each mixed into the last. */
export function hashedJobSeed(seed: number, shape: JobShape, index: number): number {
  let h = mix32(seed >>> 0);
  h = mix32(h ^ (JOB_SHAPES.indexOf(shape) + 1));
  return mix32(h ^ (index >>> 0));
}

/** The generator a job's draws come from (BT-05 reads its first draws). */
export function jobGenerator(shape: JobShape, seed: number, index: number, generator: JobGenerator = 'hashed'): Lcg {
  return new Lcg(generator === 'd05' ? jobSeed(seed, index) : hashedJobSeed(seed, shape, index));
}

const DEFAULT_PITCH: Record<JobShape, number> = { cylinder: CYLINDER_DEFAULTS.pitch, nightlight: NIGHTLIGHT_DEFAULTS.pitch, dome: DOME_DEFAULTS.pitch, colour: COLOUR_PANEL_DEFAULTS.pitch };

/** CO-73: a photo in colour, each channel with smooth tones of its own and noise, for the colour panel's jobs. */
function randomColourPhoto(r: Lcg): Rgba8 {
  const width = 16 + Math.floor(r.next() * 145);
  const height = 16 + Math.floor(r.next() * 145);
  const waves = [0, 1, 2].map(() => [r.next() * 0.4, r.next() * 0.4, r.next() * 6]);
  const noise = r.next() * 80;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = 4 * (y * width + x);
      for (let c = 0; c < 3; c++) {
        const [a, b, phase] = waves[c];
        data[o + c] = Math.max(0, Math.min(255, Math.round(128 + 110 * Math.sin(a * x + b * y + phase) + noise * (r.next() - 0.5))));
      }
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

/** CO-73: a random trio: each slot a built-in or a random picked colour (CO-52). CO-19 refuses many; a refusal passes. */
function randomTrio(r: Lcg): SlotSpec[] {
  const builtins: SlotSpec[] = [{ kind: 'builtin', colour: 'cyan' }, { kind: 'builtin', colour: 'magenta' }, { kind: 'builtin', colour: 'yellow' }];
  return [0, 1, 2].map((k) => {
    if (r.next() < 0.3) return builtins[k];
    const hex = `#${[0, 1, 2].map(() => Math.floor(r.next() * 256).toString(16).padStart(2, '0')).join('')}`;
    return { kind: 'picked', hex };
  });
}

/** A small photo of random size and shape, with smooth tones and noise, so every job has light and dark. */
function randomPhoto(r: Lcg): Rgba8 {
  const width = 16 + Math.floor(r.next() * 145);
  const height = 16 + Math.floor(r.next() * 145);
  const a = r.next() * 0.4, b = r.next() * 0.4, noise = r.next() * 80;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = Math.max(0, Math.min(255, Math.round(128 + 110 * Math.sin(a * x + b * y) + noise * (r.next() - 0.5))));
      data.set([v, v, v, 255], 4 * (y * width + x));
    }
  }
  return { width, height, data };
}

/** A stored profile that obeys I-13 and I-15: t rising from about 0.4 mm, T falling from at most 1. */
function randomProfile(r: Lcg): StoredProfileSpec {
  const n = 2 + Math.floor(r.next() * 11);
  const points: [number, number][] = [];
  let t = 0.2 + r.next() * 0.4;
  let T = 0.5 + r.next() * 0.5;
  for (let k = 0; k < n; k++) {
    points.push([Number(t.toFixed(3)), Number(T.toFixed(6))]);
    t += 0.2 + r.next() * 1.5;
    T *= 0.3 + r.next() * 0.65;
  }
  return { kind: 'stored', name: 'random', points };
}

const pick = <T>(r: Lcg, options: readonly T[]): T => options[Math.floor(r.next() * options.length)];

/** DM-79: the share of dome jobs that draw the mount and the bulb within the limits. */
export const MOUNT_WITHIN_SHARE = 0.9;

/**
 * DM-79: the screw reach, then the holder depth and the globe drop, then the
 * bulb diameter, each drawn again within what DM-78 and DM-77's refusal accept,
 * given the job's other settings: the reach from 4.75 mm, the neck h_n =
 * h_d + g_d − h_l from 5 to 60 mm, and the bulb up to the bore. The holder depth
 * is drawn where some globe drop can still give such a neck, and the globe drop
 * then where it does. A setting with no such value is drawn across its range.
 */
function drawMountWithinLimits(r: Lcg, settings: Record<string, unknown>): void {
  const draw = (id: string, lo: number, hi: number): number => {
    const { lo: low, hi: high } = numericSetting(id);
    const from = Math.max(low, lo), to = Math.min(high, hi);
    return from <= to ? from + r.next() * (to - from) : low + r.next() * (high - low);
  };
  settings.screwReach = draw('dm-screw-reach', SCREW_REACH_NEEDED, Infinity);
  const lipHeight = mountSizes(settings as never).lipHeight; // DM-76: s_o − 4
  const drop = numericSetting('dm-globe-drop');
  const depth = draw('dm-holder-depth', NECK_LENGTH.lo + lipHeight - drop.hi, NECK_LENGTH.hi + lipHeight - drop.lo);
  settings.holderDepth = depth;
  settings.globeDrop = draw('dm-globe-drop', NECK_LENGTH.lo + lipHeight - depth, NECK_LENGTH.hi + lipHeight - depth);
  settings.bulbDiameter = draw('dm-bulb-diameter', -Infinity, mountSizes(settings as never).bore);
}

/**
 * DM-101, DM-102: the slots' ends, drawn within the ranges the job's own mount
 * gives them, as the page's sliders do (UI-23): slots from, from the lip's
 * bottom to L_s above the deepest end; then slots to, from L_s below slots
 * from to 2 mm above the joint. L_s is the shortest slot of the job's drawn
 * width (DM-27 v1.14). A setting with no such value is drawn across its own
 * range.
 */
function drawSlotEnds(r: Lcg, settings: Record<string, unknown>): void {
  const draw = (id: string, lo: number, hi: number): number => {
    const { lo: low, hi: high } = numericSetting(id);
    const from = Math.max(low, lo), to = Math.min(high, hi);
    return from <= to ? from + r.next() * (to - from) : low + r.next() * (high - low);
  };
  const ends = slotEnds(settings as never);
  const least = shortestSlot(settings.slotWidth as number);
  const from = draw('dm-slots-from', ends.from, ends.to - least);
  settings.slotsFrom = from;
  settings.slotsTo = draw('dm-slots-to', from + least, ends.to);
}

/**
 * DM-79 v1.15: the pointed pole. Half the jobs that draw the mount within the limits turn it on, with outside relief and
 * no vent hole, which it needs (DM-39), and κ drawn across its range; the other half leave it off. A job drawn across
 * the full range draws it on or off, and κ across its range, whatever its relief and vent hole, so that DM-39's refusal
 * of it is tested.
 */
function drawPointedPole(r: Lcg, settings: Record<string, unknown>, mount: MountDraw): void {
  const { lo, hi } = numericSetting('dm-point-angle');
  const on = r.next() < 0.5;
  if (mount === 'within limits' && !on) return;
  settings.pointedPole = on;
  settings.pointAngle = lo + r.next() * (hi - lo);
  if (mount === 'within limits') {
    settings.reliefSide = 'outside';
    settings.ventHole = 0;
  }
}

/**
 * WR-60: one job with every setting drawn at random across its full range.
 * With `minPitch`, the pitch is drawn from minPitch to 2.5 mm; without it,
 * the shape's default pitch is used. New runs use the hashed seeds of BJ-10.
 */
export function randomJob(shape: JobShape, seed: number, index: number, minPitch: number | null, generator: JobGenerator = 'hashed'): RandomJob {
  const r = jobGenerator(shape, seed, index, generator);
  const settings: Record<string, unknown> = {};
  for (const s of NUMERIC_SETTINGS) {
    if (s.group !== shape && s.group !== 'tone') continue;
    if (s.key === 'pitch') continue;
    if (s.key === 'slotsFrom' || s.key === 'slotsTo') continue; // drawn after the mount, within its ranges (DM-101, DM-102)
    if (s.key === 'cornerRadius') continue; // drawn last of all (NL-46)
    if (s.key === 'pointAngle') continue; // drawn last of all, with the pointed pole (DM-79 v1.15)
    if (s.key === 'borderThickness' && r.next() < 0.5) continue; // half the jobs let it follow t_max (C-13)
    settings[s.key] = s.integer ? s.lo + Math.floor(r.next() * (s.hi - s.lo + 1)) : s.lo + r.next() * (s.hi - s.lo);
  }
  settings.pitch = minPitch === null ? DEFAULT_PITCH[shape] : minPitch + r.next() * (2.5 - minPitch);
  settings.curve = pick(r, ['linear', 'perceptual', 'transmission'] as const);
  settings.polarity = pick(r, ['positive', 'negative'] as const);
  settings.profile = r.next() < 0.5 ? { kind: 'generic-white' } : randomProfile(r);
  if (shape === 'cylinder') {
    settings.fit = pick(r, ['keep', 'fill'] as const);
    settings.repeat = pick(r, [1, 2] as const);
    settings.fitDiameter = r.next() < 0.3;
    settings.borderStyle = pick(r, ['thick', 'thin'] as const);
    settings.fitter = r.next() < 0.7;
  } else if (shape === 'nightlight') {
    settings.lock = r.next() < 0.3;
    settings.clip = pick(r, ['c', 'ring'] as const);
    settings.fit = pick(r, ['keep', 'fill'] as const);
    // NL-46: after everything else the job draws, its photo included, so that all of that is drawn as before.
    const photo = randomPhoto(r);
    const { lo, hi } = numericSetting('nl-corner');
    settings.cornerRadius = lo + r.next() * (hi - lo);
    return { shape, seed, index, generator, settings, photo };
  } else if (shape === 'colour') {
    settings.lock = r.next() < 0.7;
    settings.fit = pick(r, ['keep', 'fill'] as const);
    settings.borderStyle = pick(r, ['thick', 'thin'] as const);
    settings.slots = randomTrio(r);
    return { shape, seed, index, generator, settings, photo: randomColourPhoto(r) };
  } else {
    settings.photoKind = pick(r, ['disc', 'map'] as const);
    settings.discLayout = pick(r, ['wrap', 'half'] as const);
    settings.back = pick(r, ['border', 'repeat'] as const);
    settings.discCircle = pick(r, ['auto', 'manual'] as const);
    settings.reliefSide = pick(r, ['outside', 'inside'] as const);
    settings.borderStyle = pick(r, ['thick', 'thin'] as const);
    // DM-79: which kind of job this is comes from its own draws; nine in ten draw the mount and bulb again, within the limits.
    const mount: MountDraw = r.next() < MOUNT_WITHIN_SHARE ? 'within limits' : 'full range';
    if (mount === 'within limits') drawMountWithinLimits(r, settings);
    // DM-101, DM-102: half the jobs let the slots' ends follow the neck; the rest draw them within the mount's ranges.
    if (r.next() < 0.5) drawSlotEnds(r, settings);
    const photo = randomPhoto(r);
    // DM-79 v1.15: after everything else the job draws, its photo included, so that all of that is drawn as before.
    drawPointedPole(r, settings, mount);
    return { shape, seed, index, generator, settings, photo, mount };
  }
  return { shape, seed, index, generator, settings, photo: randomPhoto(r) };
}

/**
 * Builds and checks one job; a refusal by a stated rule passes, as a mesh that
 * passes the validator does. Each job starts with a fresh kernel, so its
 * outcome is its own: the same alone as in a run, whichever jobs ran before it.
 */
export async function runJob(job: RandomJob): Promise<JobOutcome> {
  freshKernel();
  const t0 = performance.now();
  const ms = () => performance.now() - t0;
  try {
    if (job.shape === 'colour') {
      // CO-18, CO-73: each of the four bodies passes the validator on its own.
      const panel = buildColourPanel(job.photo, job.settings as never);
      for (let b = 0; b < 4; b++) {
        const v = validate(panel.bodies[b], { thickness: panel.bodyThickness[b], tMin: panel.bodyMinimum[b], selfIntersection: checkSelfIntersection });
        if (!v.pass) return { kind: 'invalid', failed: `body ${panel.names[b]}: ${String(v.failed)}`, triangles: panel.total, ms: ms() };
      }
      return { kind: 'mesh', triangles: panel.total, ms: ms() };
    }
    const model =
      job.shape === 'cylinder' ? await buildCylinder(job.photo, job.settings as never)
      : job.shape === 'nightlight' ? await buildNightlight(job.photo, job.settings as never)
      : buildDome(job.photo, job.settings as never);
    const validation = validate(model.mesh, { thickness: model.thickness, tMin: model.settings.tMin, selfIntersection: checkSelfIntersection });
    if (!validation.pass) return { kind: 'invalid', failed: String(validation.failed), triangles: model.triangles, ms: ms() };
    return { kind: 'mesh', triangles: model.triangles, ms: ms() };
  } catch (error) {
    if (error instanceof Refusal && /^[A-Z]{1,3}-\d+$/.test(error.rule)) return { kind: 'refused', rule: error.rule, message: error.message, ms: ms() };
    // BJ-05: a failed band join is a defect, not a limit: it fails the run, as an invalid mesh does.
    if (error instanceof JoinFailed) return { kind: 'invalid', failed: error.message, triangles: 0, ms: ms() };
    // WR-32: a build that runs out of memory is reported, with a pitch offered; that is its stated outcome on the page.
    if (error instanceof KernelOutOfMemory) return { kind: 'refused', rule: 'WR-32', message: `WR-32: ${error.message}`, ms: ms() };
    if (outOfMemory(error)) return { kind: 'refused', rule: 'WR-32', message: `WR-32: the build ran out of memory (${error instanceof Error ? error.message : String(error)})`, ms: ms() };
    return { kind: 'crash', message: error instanceof Error ? `${error.name}: ${error.message}` : String(error), ms: ms() };
  }
}

export interface FixedJob {
  shape: JobShape;
  seed: number;
  index: number;
  /** The pitch range the job was drawn with: 1.0 mm or coarser, or null for the default pitch. */
  minPitch: number | null;
  /** BJ-10: the generator of the run that found it; the fixed tests found before BJ-10 keep the earlier seeds. */
  generator: JobGenerator;
  /** What the run that found it saw. */
  found: string;
  /** A defect not yet fixed: the test is marked to do. */
  known?: string;
  /** Too slow for the tests that run on every change: only the full run repeats it. */
  slow?: boolean;
}

const checkerFix = 'M-41 reported a crossing that was not there (the checker, on nearly coplanar triangles); fixed 6 Dec 2026';
const zeroArea = 'M-41: zero-area triangles where two of the union\'s points coincided; KC-01 now cleans them away';
/** Jobs 1012, 1039 and 1047 of seed 20261206, and 1014 of seed 1618033 (BT-01). */
const bandJoinFix = 'the band join (BJ-01 to BJ-07) now gives the kernel only a short piece of the bottom band';

/** WR-60: every job that failed a run, kept as a fixed test (test/random.test.ts and tools/random-full.mjs). */
export const FIXED_JOBS: readonly FixedJob[] = [
  ...[5].map((index) => ({ shape: 'cylinder' as const, seed: 12345, index, minPitch: 1.0, generator: 'd05' as const, found: checkerFix })),
  ...[19, 173, 189].map((index) => ({ shape: 'cylinder' as const, seed: 777, index, minPitch: 1.0, generator: 'd05' as const, found: checkerFix })),
  ...[145, 168, 177, 220, 359, 418, 422, 475, 584, 858, 886, 936].map((index) => ({ shape: 'cylinder' as const, seed: 20261206, index, minPitch: 1.0, generator: 'd05' as const, found: checkerFix })),
  { shape: 'nightlight', seed: 1253813684, index: 44, minPitch: 1.0, generator: 'd05', found: checkerFix },
  ...[27, 69, 70, 152].map((index) => ({ shape: 'nightlight' as const, seed: 777, index, minPitch: 1.0, generator: 'd05' as const, found: zeroArea })),
  { shape: 'nightlight', seed: 777, index: 193, minPitch: 1.0, generator: 'd05', found: 'M-41: zero-area triangles; after KC-01 one was left whose three points are distinct and in a line, which KC-05 now splits away' },
  {
    shape: 'cylinder',
    seed: 20261206,
    index: 1006,
    minPitch: null,
    generator: 'd05',
    found: 'the kernel ran out of WebAssembly memory uniting 8.5 million triangles with the fitter, and every later union failed; then a WR-32 refusal, and the next union loads a fresh kernel; with the band join the kernel is given only the band',
    slow: true,
  },
  ...[1007, 1019].map((index) => ({ shape: 'cylinder' as const, seed: 20261206, index, minPitch: null, generator: 'd05' as const, found: 'failed only because job 1006 had broken the kernel', slow: true })),
  {
    shape: 'cylinder',
    seed: 20261206,
    index: 1024,
    minPitch: null,
    generator: 'd05',
    found: 'first failed only because job 1006 had broken the kernel; then the kernel ran out of memory and trapped on a table index, which was not taken as running out of memory; then any trap with the kernel\'s memory past half its 4 GB was a WR-32 refusal',
    slow: true,
  },
  { shape: 'cylinder', seed: 20261206, index: 1027, minPitch: null, generator: 'd05', found: 'failed only because job 1006 had broken the kernel', slow: true },
  {
    shape: 'cylinder',
    seed: 20261206,
    index: 1039,
    minPitch: null,
    generator: 'd05',
    found: `first failed only because job 1006 had broken the kernel; alone, the kernel's memory reached 3.9 GB within 13 s and the union never returned; ${bandJoinFix}`,
    slow: true,
  },
  { shape: 'cylinder', seed: 20261206, index: 1041, minPitch: null, generator: 'd05', found: 'failed only because job 1006 had broken the kernel', slow: true },
  {
    shape: 'cylinder',
    seed: 20261206,
    index: 1047,
    minPitch: null,
    generator: 'd05',
    found: `first failed only because job 1006 had broken the kernel; alone, the kernel's memory reached 3.8 GB within 13 s and the union never returned; ${bandJoinFix}`,
    slow: true,
  },
  {
    shape: 'cylinder',
    seed: 20261206,
    index: 1012,
    minPitch: null,
    generator: 'd05',
    found: `first failed only because job 1006 had broken the kernel; alone, the kernel's union of its 7-million-triangle tube with the fitter reached 4.0 GB within 16 s and never returned; ${bandJoinFix}`,
    slow: true,
  },
  { shape: 'cylinder', seed: 20261206, index: 1037, minPitch: null, generator: 'd05', found: '64.2 s for 7.1 million triangles, over the flat 60 s limit; KC-04 allows 131 s for it', slow: true },
  {
    shape: 'cylinder',
    seed: 1618033,
    index: 1014,
    minPitch: null,
    generator: 'd05',
    found: `stopped after 170 s in the full run of seed 1618033; alone, the kernel's union of its 6.6-million-triangle tube with the fitter reached 3.7 GB within 12 s and never returned; ${bandJoinFix}`,
    slow: true,
  },
];

/** BT-01: the four fixed tests whose union never returned before the band join. */
export const BAND_JOIN_JOBS: readonly FixedJob[] = FIXED_JOBS.filter((f) => f.found.includes(bandJoinFix));

/** Whether an outcome fails the run (WR-60, with KC-04's time limit). */
export function failsRun(outcome: JobOutcome): boolean {
  const triangles = outcome.kind === 'mesh' || outcome.kind === 'invalid' ? outcome.triangles : 0;
  return outcome.kind === 'invalid' || outcome.kind === 'crash' || outcome.ms > jobTimeLimitMs(triangles);
}

/** One line for the run's log. */
export function outcomeLine(job: RandomJob, outcome: JobOutcome): string {
  const earlier = job.generator === 'd05' ? ' (earlier seeds)' : '';
  const full = job.mount === 'full range' ? ', mount and bulb across their full range (DM-79)' : '';
  const head = `${job.shape} seed ${job.seed} job ${job.index}${earlier} pitch ${Number(job.settings.pitch).toFixed(3)}${full}: ${(outcome.ms / 1000).toFixed(2)} s, `;
  if (outcome.kind === 'mesh') return `${head}mesh of ${outcome.triangles.toLocaleString('en-US')} triangles, valid`;
  if (outcome.kind === 'refused') return `${head}refused, ${outcome.message}`;
  if (outcome.kind === 'invalid') return `${head}INVALID MESH, failed ${outcome.failed}`;
  return `${head}CRASH, ${outcome.message}`;
}
