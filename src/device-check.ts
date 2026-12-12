// The device check, WR-40 and WR-41: which
// jobs it runs, what it records, how it resumes after the browser kills and
// reloads the tab, and the text to copy into a record of the results.
// Kept free of the page so the tests can run it.

import { CYLINDER_DEFAULTS, gridSize } from './cylinder.js';
import { NIGHTLIGHT_DEFAULTS } from './nightlight.js';
import { panelCounts, panelGrid } from './panel.js';
import { DOME_DEFAULTS, domeCounts, domeGeometry } from './dome.js';
import { COLOUR_PANEL_DEFAULTS, colourPanelTriangles } from './colour-panel.js';
import type { Rgba8 } from './png.js';
import type { KeyValueStore } from './tone-store.js';
import { plain } from './page-text.js';
import type { DeviceClass } from './limits.js';

export type CheckShape = 'cylinder' | 'nightlight' | 'dome' | 'colour';

/** WR-40: the cylinder with its lamp fitter, the nightlight shade and the dome; and the colour panel (CO-73). */
export const CHECK_SHAPES: readonly CheckShape[] = ['cylinder', 'nightlight', 'dome', 'colour'];

/** WR-78: each shape as the check's page and results name it, in American spelling. */
export function checkShapeName(shape: CheckShape): string {
  return shape === 'colour' ? 'color' : shape;
}
/** WR-40: about 0.5, 1, 2, 4 and 8 million triangles, after the defaults; on a desktop also about 16 and 20 million. */
const TARGETS: readonly number[] = Object.freeze([500_000, 1_000_000, 2_000_000, 4_000_000, 8_000_000]);
const DESKTOP_TARGETS: readonly number[] = Object.freeze([...TARGETS, 16_000_000, 20_000_000]);

/** WR-40: the sizes the check builds after a shape's defaults, on this class of device. */
export function checkTargets(device: DeviceClass): readonly number[] {
  return device === 'desktop' ? DESKTOP_TARGETS : TARGETS;
}

export interface CheckJob {
  index: number;
  shape: CheckShape;
  /** "defaults", or the target such as "about 2 million". */
  label: string;
  pitch: number;
  /** The triangle count the shape's own rules give at this pitch, before any union. */
  expected: number;
}

const DEFAULT_PITCH: Record<CheckShape, number> = { cylinder: CYLINDER_DEFAULTS.pitch, nightlight: NIGHTLIGHT_DEFAULTS.pitch, dome: DOME_DEFAULTS.pitch, colour: COLOUR_PANEL_DEFAULTS.pitch };

/** The triangle count of the shape at its defaults with this pitch, from its own counting rules (0 if the shape refuses the pitch). */
export function trianglesAt(shape: CheckShape, pitch: number): number {
  if (shape === 'cylinder') return gridSize(CYLINDER_DEFAULTS.diameter, CYLINDER_DEFAULTS.height, pitch).triangles;
  // The check's photo is square, so with lock on the colour panel is as tall as it is wide (PA-07).
  if (shape === 'colour') return colourPanelTriangles(COLOUR_PANEL_DEFAULTS.width, COLOUR_PANEL_DEFAULTS.width, pitch);
  if (shape === 'nightlight') {
    const { nU, nV } = panelGrid(NIGHTLIGHT_DEFAULTS.width, NIGHTLIGHT_DEFAULTS.height, pitch);
    return panelCounts(nU, nV).triangles;
  }
  try {
    return domeCounts(domeGeometry({ ...DOME_DEFAULTS, pitch })).triangles;
  } catch {
    return 0;
  }
}

/** The pitch, to 0.001 mm and within C-07's 0.05 to 2.5 mm, whose count is nearest the target. */
export function pitchFor(shape: CheckShape, target: number): number {
  let lo = 0.05, hi = 2.5;
  if (trianglesAt(shape, lo) <= target) return lo;
  if (trianglesAt(shape, hi) >= target) return hi;
  for (let k = 0; k < 50; k++) {
    const mid = (lo + hi) / 2;
    if (trianglesAt(shape, mid) > target) lo = mid;
    else hi = mid;
  }
  const candidates = [Math.floor(lo * 1000) / 1000, Math.ceil(lo * 1000) / 1000, Math.ceil(hi * 1000) / 1000].filter((p) => p >= 0.05 && p <= 2.5);
  return candidates.reduce((best, p) => (Math.abs(trianglesAt(shape, p) - target) < Math.abs(trianglesAt(shape, best) - target) ? p : best));
}

const millions = (n: number) => `about ${n / 1_000_000} million`;

/**
 * WR-40: every job, shape by shape: the defaults, then the sizes this class of
 * device tries (checkTargets). A size the shape cannot reach within C-07's
 * finest pitch (0.05 mm) runs at that pitch, says so, and any larger size is
 * left out, since it would repeat it.
 */
export function checkPlan(device: DeviceClass): CheckJob[] {
  const jobs: CheckJob[] = [];
  for (const shape of CHECK_SHAPES) {
    const add = (label: string, pitch: number) => jobs.push({ index: jobs.length, shape, label, pitch, expected: trianglesAt(shape, pitch) });
    add('defaults', DEFAULT_PITCH[shape]);
    let last = -1;
    for (const target of checkTargets(device)) {
      const pitch = pitchFor(shape, target);
      if (pitch === last) break;
      last = pitch;
      const expected = trianglesAt(shape, pitch);
      add(expected < 0.9 * target ? `${millions(target)}: the finest pitch gives ${(expected / 1_000_000).toFixed(1)} million` : millions(target), pitch);
    }
  }
  return jobs;
}

export interface CheckOutcome {
  ok: boolean;
  error: string | null;
  triangles: number;
  buildMs: number;
  checkMs: number;
  export3mfMs: number;
  exportStlMs: number;
  bytes3mf: number;
  bytesStl: number;
}

export interface CheckState {
  /** 2 since WR-40 v1.1 added a desktop's two largest sizes, which numbered the jobs anew. */
  version: 2;
  started: string;
  browser: string;
  device: string;
  done: ({ index: number } & CheckOutcome)[];
  /** The job that was running when the state was last saved; set before a job starts, cleared when it ends. */
  running: number | null;
}

/**
 * Where the check keeps its progress. A check saved by an earlier page, under
 * the earlier key, is not resumed: its jobs were numbered by the earlier plan.
 */
export const CHECK_KEY = 'lithophun.devicecheck.v2';

export function startState(browser: string, device: string, now: Date): CheckState {
  return { version: 2, started: now.toISOString(), browser, device, done: [], running: null };
}

/** The next job to run, or null when the check is over. A shape stops at its first failure. */
export function nextJob(plan: readonly CheckJob[], state: CheckState): CheckJob | null {
  const failed = new Set(state.done.filter((d) => !d.ok).map((d) => plan[d.index]?.shape));
  const done = new Set(state.done.map((d) => d.index));
  return plan.find((job) => !done.has(job.index) && !failed.has(job.shape)) ?? null;
}

const nothing: Omit<CheckOutcome, 'ok' | 'error'> = { triangles: 0, buildMs: 0, checkMs: 0, export3mfMs: 0, exportStlMs: 0, bytes3mf: 0, bytesStl: 0 };

/** The tab was killed and reloaded during a job: that job is recorded as failed, so its shape stops and the check goes on with the next. */
export function resumeAfterReload(state: CheckState): boolean {
  if (state.running === null) return false;
  state.done.push({ index: state.running, ok: false, error: 'the tab was reloaded or closed during this job', ...nothing });
  state.running = null;
  return true;
}

export function loadCheck(store: KeyValueStore | null): CheckState | null {
  try {
    const v = JSON.parse(store?.getItem(CHECK_KEY) ?? 'null') as CheckState | null;
    return v && v.version === 2 && Array.isArray(v.done) ? v : null;
  } catch {
    return null;
  }
}

export function saveCheck(store: KeyValueStore | null, state: CheckState | null): void {
  try {
    store?.setItem(CHECK_KEY, state ? JSON.stringify(state) : 'null');
  } catch {
    // blocked or full: the check still runs, but cannot resume after a reload
  }
}

const seconds = (ms: number) => (ms / 1000).toFixed(1);

/** WR-41: the results as text to copy, without rule IDs (RC-01, RC-02). It records no peak memory. */
export function checkReport(plan: readonly CheckJob[], state: CheckState): string {
  const lines = [
    'Lithophun device check', // WR-40, WR-41
    `Browser: ${state.browser}`,
    `Device class: ${state.device}`, // WR-30
    `Started: ${state.started}`,
    'Times in seconds.',
    '',
    ['shape', 'job', 'pitch mm', 'triangles', 'result', 'build', 'check', '3MF', 'STL', '3MF bytes', 'STL bytes'].join('\t'),
  ];
  for (const d of [...state.done].sort((a, b) => a.index - b.index)) {
    const job = plan[d.index];
    if (!job) continue;
    lines.push(
      [
        checkShapeName(job.shape),
        job.label,
        job.pitch.toFixed(3),
        (d.triangles || job.expected).toLocaleString('en-US') + (d.triangles ? '' : ' (planned)'),
        d.ok ? 'ok' : plain(`FAILED: ${d.error ?? 'unknown'}`),
        seconds(d.buildMs),
        seconds(d.checkMs),
        seconds(d.export3mfMs),
        seconds(d.exportStlMs),
        d.bytes3mf.toLocaleString('en-US'),
        d.bytesStl.toLocaleString('en-US'),
      ].join('\t'),
    );
  }
  lines.push('');
  for (const shape of CHECK_SHAPES) {
    const ok = state.done.filter((d) => d.ok && plan[d.index]?.shape === shape);
    const largest = ok.reduce((m, d) => Math.max(m, d.triangles), 0);
    lines.push(`Largest that succeeded, ${checkShapeName(shape)}: ${largest > 0 ? `${largest.toLocaleString('en-US')} triangles` : 'none'}`);
  }
  const next = nextJob(plan, state);
  lines.push(next ? `Not finished: next is ${checkShapeName(next.shape)}, ${next.label}.` : 'Finished.');
  return lines.join('\n');
}

let photoCache: Rgba8 | null = null;

/**
 * The photo every device check job is built from, made here so the check
 * needs no file: 1,024 pixels square, a bright textured disc on black, so the
 * dome's Disc kind finds its circle.
 */
export function checkPhoto(): Rgba8 {
  if (photoCache) return photoCache;
  const n = 1024;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = x - n / 2 + 0.5, dy = y - n / 2 + 0.5;
      const r = Math.hypot(dx, dy) / (0.47 * n);
      const v = r > 1 ? 0 : Math.round(255 * Math.min(1, Math.max(0.08, 0.55 + 0.3 * Math.sin(x / 37) * Math.cos(y / 53) - 0.25 * r * r)));
      data.set([v, v, v, 255], 4 * (y * n + x));
    }
  }
  photoCache = { width: n, height: n, data };
  return photoCache;
}
