// Triangle limits. Slice 1's C-36 warns over 1,000,000 triangles and C-37
// refuses over the triangle budget, which WR-33 makes 20,000,000; the command
// line keeps those. On the page, WR-30 and WR-31 give each class of device its
// own warning and refusal levels. A desktop's refusal level is a fixed
// 20,000,000; the others are those the device check (WR-41) gave on 10 and 11
// December 2026. A refusal offers the smallest pitch whose triangle count
// falls to the level (the offer the page's button applies).

import { Refusal } from './refusal.js';

export interface TriangleLimits {
  /** Warn over this many triangles. */
  warn: number;
  /** Refuse over this many. */
  refuse: number;
  /** The device class the messages name (WR-30); absent for slice 1's limits. */
  device?: string;
}

/** C-36 and C-37: the command line's limits. WR-33: the budget is 20,000,000, so the command builds every job a desktop's page does. */
export const SLICE1_LIMITS: Readonly<TriangleLimits> = Object.freeze({ warn: 1_000_000, refuse: 20_000_000 });

export type DeviceClass = 'desktop' | 'phone or tablet';

/**
 * WR-31: a desktop's refusal level is fixed at 20,000,000, and WR-41 does not change it. The other three are those
 * WR-41 gave from the device checks of 10 and 11 December 2026: a phone or tablet refuses over 7,500,000, and every
 * class warns over 1,000,000.
 */
export const DEVICE_LIMITS: Readonly<Record<DeviceClass, Readonly<TriangleLimits>>> = Object.freeze({
  desktop: Object.freeze({ warn: 1_000_000, refuse: 20_000_000, device: 'desktop' }),
  'phone or tablet': Object.freeze({ warn: 1_000_000, refuse: 7_500_000, device: 'phone or tablet' }),
});

/**
 * No levels at all: neither C-36's and C-37's nor WR-31's apply. The preview
 * takes these (RF-01 of the page refusals addendum): the levels apply to the
 * job and its build, never to the preview.
 */
export const NO_LIMITS: Readonly<TriangleLimits> = Object.freeze({ warn: Number.POSITIVE_INFINITY, refuse: Number.POSITIVE_INFINITY });

/** WR-30: a phone or tablet when the main input is a coarse pointer. */
export function deviceClass(coarsePointer: boolean): DeviceClass {
  return coarsePointer ? 'phone or tablet' : 'desktop';
}

/** WR-31: the Model tab's line naming the device's class and levels, without the rule's ID (RC-02). */
export function deviceLine(device: DeviceClass): string {
  const limits = DEVICE_LIMITS[device];
  return `This device counts as a ${device}: jobs over ${limits.refuse.toLocaleString('en-US')} triangles are refused, and over ${limits.warn.toLocaleString('en-US')} warned of.`;
}

/** A refusal that offers a pitch the page can apply. */
export class PitchRefusal extends Refusal {
  constructor(rule: string, message: string, readonly pitch: number) {
    super(rule, message);
  }
}

const count = (n: number) => n.toLocaleString('en-US');

/**
 * Applies the limits to a job of `triangles` triangles. Throws over the
 * refusal level; returns the warning over the warning level, or null.
 * `pitchFor(level)` gives the smallest pitch, in 0.001 mm steps, whose count
 * is at most `level`.
 */
export function applyLimits(triangles: number, limits: TriangleLimits | undefined, pitchFor: (level: number) => number): string | null {
  if (!limits) {
    if (triangles > SLICE1_LIMITS.refuse) throw new Refusal('C-37', `${count(triangles)} triangles is over the budget of ${count(SLICE1_LIMITS.refuse)}`);
    return triangles > SLICE1_LIMITS.warn ? `C-36: ${count(triangles)} triangles is over 1,000,000; a pitch of ${pitchFor(SLICE1_LIMITS.warn)} mm brings it under` : null;
  }
  if (triangles > limits.refuse) {
    const pitch = pitchFor(limits.refuse);
    const where = limits.device ? `, the limit on a ${limits.device}` : '';
    throw new PitchRefusal('WR-31', `${count(triangles)} triangles is over ${count(limits.refuse)}${where}; a pitch of ${pitch} mm brings it to ${count(limits.refuse)} or fewer`, pitch);
  }
  return triangles > limits.warn ? `WR-31: ${count(triangles)} triangles is over ${count(limits.warn)}; a pitch of ${pitchFor(limits.warn)} mm brings it under` : null;
}

/**
 * WR-32: whether an error is the browser or the kernel running out of
 * memory. Other errors, including other RangeErrors, are reported as they are.
 * A WebAssembly trap counts only as the kernel reports it (KernelOutOfMemory,
 * kernel.ts, from the kernel's memory): the trap's own message says only where
 * the kernel broke.
 */
export function outOfMemory(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return /out of memory|array buffer allocation failed|invalid (typed )?array length|cannot enlarge memory|bad_alloc|Aborted\(OOM\)/i.test(text);
}

/**
 * BJ-08: on the page, a call into the parts kernel that has not returned after
 * 60 s plus 10 s for each million triangles it was given is stopped. WR-42
 * keeps this limit as it is: it is no longer provisional.
 */
export function kernelTimeLimitMs(triangles: number): number {
  return 60_000 + (10_000 * triangles) / 1_000_000;
}

/** BJ-08: what the page says when it stops a kernel call, with WR-32's offer of a pitch. */
export function tooLongMessage(limitMs: number, pitch: number | null, level: number): string {
  const offer = pitch === null ? '' : `; a pitch of ${pitch} mm brings it to ${count(level)} triangles or fewer`;
  return `BJ-08: the build took too long: the parts kernel had not finished after ${+(limitMs / 1000).toFixed(1)} s, so it was stopped${offer}`;
}

/** The smallest pitch from `start`, in 0.001 mm steps up to 2.5 mm, whose count is at most `level`. */
export function smallestPitch(start: number, level: number, countAt: (pitch: number) => number): number {
  let p = Math.ceil(start * 1000 - 1e-9) / 1000;
  while (p < 2.5 && countAt(p) > level) p = Math.round(p * 1000 + 1) / 1000;
  return Math.min(p, 2.5);
}
