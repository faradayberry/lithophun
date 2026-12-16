// Preview at the print's pitch (PP-01 to PP-05): PE-01 to PE-04 and PE-06.
// PE-05 needs a browser; what can be read from the page's files is checked here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { decodePng, type Rgba8 } from '../src/png.js';
import { buildCylinder, CYLINDER_DEFAULTS, type CylinderSettings } from '../src/cylinder.js';
import { buildNightlight, NIGHTLIGHT_DEFAULTS, type NightlightSettings } from '../src/nightlight.js';
import { buildDome, DOME_DEFAULTS, type DomeSettings } from '../src/dome.js';
import { buildColourPanel, COLOUR_PANEL_DEFAULTS, type ColourPanelSettings } from '../src/colour-panel.js';
import { COARSE_DIVISIONS, PREVIEW_DIVISIONS, previewFor } from '../src/preview-mesh.js';
import type { PreviewData } from '../src/preview-light.js';
import {
  afterPreviewFailure, loadPrintPitch, previewAttempt, previewDivisions, previewLine, PRINT_DIVISIONS, PRINT_PITCH_FAILED, PRINT_PITCH_KEY, savePrintPitch,
} from '../src/print-pitch.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportColourPanel, exportMesh } from '../src/export.js';
import { MemorySink } from '../src/sink.js';
import { projectBytes, SHAPE_FIELDS, type Project, type ProjectShape } from '../src/project.js';
import { GENERIC_WHITE } from '../src/profile.js';
import type { KeyValueStore } from '../src/tone-store.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
const photo = async (): Promise<Rgba8> => decodePng(new Uint8Array(await readFile(P1)), inflateSync);
const text = async (path: string) => new TextDecoder().decode(await readFile(path));
const triangles = (d: PreviewData) => d.indices.length / 3;

test('PE-01: the dome at its defaults: off, the preview at π · 150 / 1024 mm, shown as 0.460 mm; on, at the job\'s 0.3 mm, and the line says "(the print\'s)"', { timeout: 600000 }, async () => {
  const image = await photo();
  const off = previewFor('dome', image, {}, previewDivisions(false, false));
  assert.ok(Math.abs(off.pitch - (Math.PI * 150) / 1024) < 1e-12, String(off.pitch));
  assert.match(previewLine(off.pitch, triangles(off), 40, { coarse: null, print: false }), /^Preview pitch 0\.460 mm, [\d,]+ triangles\. Lighting redrawn in 40 ms\.$/);
  const on = previewFor('dome', image, {}, previewDivisions(false, true));
  assert.equal(DOME_DEFAULTS.pitch, 0.3);
  assert.equal(on.pitch, 0.3);
  assert.ok(triangles(on) > 2 * triangles(off), `${triangles(on)} against ${triangles(off)}`);
  assert.equal(
    previewLine(on.pitch, triangles(on), 40, { coarse: null, print: true }),
    `Preview pitch 0.300 mm (the print's), ${triangles(on).toLocaleString('en-US')} triangles. Lighting redrawn in 40 ms.`,
  );
  // PP-02: while a slider or a drag moves, the coarse grid of UI-30, with its own words; at the end, the print's pitch.
  assert.equal(previewDivisions(true, true), COARSE_DIVISIONS);
  assert.equal(previewDivisions(true, false), COARSE_DIVISIONS);
  assert.equal(previewDivisions(false, false), PREVIEW_DIVISIONS);
  assert.equal(previewDivisions(false, true), PRINT_DIVISIONS);
  assert.equal(previewLine(1.84, 1000, 5, { coarse: 'photo', print: false }), 'Preview pitch 1.840 mm (coarse, while the photo moves), 1,000 triangles. Lighting redrawn in 5 ms.');
  // Where PV-07's pitch is already p, Print pitch changes nothing: a 2.5 mm pitch is over π · 150 / 1024.
  const coarseJob = { pitch: 2.5 };
  assert.equal(previewFor('dome', image, coarseJob, PREVIEW_DIVISIONS).pitch, 2.5);
  assert.equal(previewFor('dome', image, coarseJob, PRINT_DIVISIONS).pitch, 2.5);
});

test('PE-02: with Print pitch on, each shape\'s preview at its defaults is built on the samples its export prints, sample for sample', { timeout: 900000 }, async () => {
  const image = await photo();
  const on = previewDivisions(false, true);
  const same = (name: string, preview: PreviewData, pitch: number, map: ArrayLike<number>) => {
    assert.equal(preview.pitch, pitch, `${name}: the job's pitch`);
    assert.ok(map.length > 10000, `${name}: ${map.length} samples`);
    // The preview's first grid is its relief face (the colour panel's front), vertex k on sample k; its thickness is kept as float32.
    for (let k = 0; k < map.length; k++) {
      if (preview.thickness[k] !== Math.fround(map[k])) assert.fail(`${name}, sample ${k}: ${preview.thickness[k]} in the preview, ${map[k]} in the export`);
    }
  };
  const cylinder = await buildCylinder(image, {});
  same('cylinder', previewFor('cylinder', image, {}, on), cylinder.settings.pitch, cylinder.thickness);
  const nightlight = await buildNightlight(image, {});
  same('nightlight shade', previewFor('nightlight', image, {}, on), nightlight.settings.pitch, nightlight.thickness);
  const dome = buildDome(image, {});
  same('dome', previewFor('dome', image, {}, on), dome.settings.pitch, dome.thickness);
  // The colour panel's map is its depth: the whole layers of its four bodies at each sample (CO-15), times the layer height.
  const panel = buildColourPanel(image, {});
  const h = panel.settings.layerHeight;
  const depth = Float64Array.from({ length: panel.layers.length / 4 }, (_, k) => (panel.layers[4 * k] + panel.layers[4 * k + 1] + panel.layers[4 * k + 2] + panel.layers[4 * k + 3]) * h);
  same('colour panel', previewFor('colour', image, {}, on), panel.settings.pitch, depth);
});

/** A job as the page holds it, every setting of the shape at its default, then `changes`. */
function project(shape: ProjectShape, bytes: Uint8Array, image: Rgba8, changes: Record<string, unknown>): Project {
  const defaults: Record<ProjectShape, Record<string, unknown>> = {
    cylinder: CYLINDER_DEFAULTS as unknown as Record<string, unknown>,
    nightlight: NIGHTLIGHT_DEFAULTS as unknown as Record<string, unknown>,
    dome: DOME_DEFAULTS as unknown as Record<string, unknown>,
    colour: COLOUR_PANEL_DEFAULTS as unknown as Record<string, unknown>,
  };
  const settings: Record<string, unknown> = {};
  for (const f of SHAPE_FIELDS[shape]) settings[f.key] = defaults[shape][f.key];
  return {
    shape,
    settings: { ...settings, ...changes },
    tone: { tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1, curve: 'linear', polarity: 'positive', profile: GENERIC_WHITE },
    lighting: { lampInPlace: true, lampZ: null, socketShade: 30, backlight: true, level: 5, lampTemperature: 2700, filamentColour: '#ffffff' },
    format: '3mf',
    photo: { file: 'P1-bad-cats-27970984816-cropped-2025.png', bytes, width: image.width, height: image.height },
  };
}

const joined = (sink: MemorySink) => sink.bytes();

test('PE-03: Print pitch is no job setting: each shape\'s export and project file are byte-identical with it off and on', { timeout: 600000 }, async () => {
  const bytes = new Uint8Array(await readFile(P1));
  const image = decodePng(bytes, inflateSync);
  const full = { selfIntersection: checkSelfIntersection };
  const jobs: { shape: ProjectShape; changes: Record<string, unknown>; files: () => Promise<Uint8Array[]> }[] = [
    { shape: 'cylinder', changes: { pitch: 1 }, files: async () => {
      const m = await buildCylinder(image, { pitch: 1 } as Partial<CylinderSettings>);
      const sink = new MemorySink();
      await exportMesh(m.mesh, validate(m.mesh, { ...full, thickness: m.thickness, tMin: m.settings.tMin }), '3mf', 'pe03', async () => sink);
      return [joined(sink)];
    } },
    { shape: 'nightlight', changes: { pitch: 1 }, files: async () => {
      const m = await buildNightlight(image, { pitch: 1 } as Partial<NightlightSettings>);
      const sink = new MemorySink();
      await exportMesh(m.mesh, validate(m.mesh, { ...full, thickness: m.thickness, tMin: m.settings.tMin }), 'stl', 'pe03', async () => sink);
      return [joined(sink)];
    } },
    { shape: 'dome', changes: { pitch: 1.5 }, files: async () => {
      const m = buildDome(image, { pitch: 1.5 } as Partial<DomeSettings>);
      const sink = new MemorySink();
      await exportMesh(m.mesh, validate(m.mesh, { ...full, thickness: m.thickness, tMin: m.settings.tMin }), '3mf', 'pe03', async () => sink);
      return [joined(sink)];
    } },
    { shape: 'colour', changes: { width: 30, pitch: 1 }, files: async () => {
      const m = buildColourPanel(image, { width: 30, pitch: 1 } as Partial<ColourPanelSettings>);
      const sink = new MemorySink();
      const validations = m.bodies.map((mesh, b) => validate(mesh, { ...full, thickness: m.bodyThickness[b], tMin: m.bodyMinimum[b] }));
      await exportColourPanel(m, validations, '3mf', 'pe03', async () => sink);
      return [joined(sink)];
    } },
  ];
  for (const job of jobs) {
    const saved = async () => [...(await job.files()), await projectBytes(project(job.shape, bytes, image, job.changes))];
    const off = await saved();
    // Print pitch on: the page builds the preview at the job's pitch, and nothing else.
    const preview = previewFor(job.shape, image, job.changes, previewDivisions(false, true));
    assert.equal(preview.pitch, job.changes.pitch);
    const on = await saved();
    assert.equal(on.length, off.length);
    for (let f = 0; f < off.length; f++) assert.ok(on[f].length === off[f].length && on[f].every((b, k) => b === off[f][k]), `${job.shape}: file ${f} differs`);
  }
  // No project field is Print pitch (PP-04).
  for (const shape of ['cylinder', 'nightlight', 'dome', 'colour'] as const) {
    for (const f of SHAPE_FIELDS[shape]) assert.doesNotMatch(f.key, /print|preview/i, `${shape}: ${f.key}`);
  }
  // The page's job and project never read it: it goes to the preview worker alone.
  const main = await text('web/main.ts');
  const body = (name: string) => {
    const start = main.indexOf(`function ${name}(`);
    assert.ok(start >= 0, name);
    return main.slice(start, main.indexOf('\n}\n', start));
  };
  for (const name of ['readParams', 'readShapeParams', 'currentProject', 'requestBuild']) assert.doesNotMatch(body(name), /printPitch|print-pitch/, name);
  assert.match(main, /previewWorker\.postMessage\(\{ kind: 'preview', id, params: job\.params, coarse: job\.coarse, printPitch \}/);
  assert.match(main, /buildWorker\.postMessage\(\{ kind: 'build', id, params \}/);
  const worker = await text('web/worker.ts');
  assert.match(worker, /\| \{ kind: 'build'; id: number; params: BuildParams \}/);
  assert.match(worker, /\| \{ kind: 'preview'; id: number; params: BuildParams; coarse: boolean; printPitch: boolean \}/);
});

/** A store as the browser's local storage is, or one the browser blocks. */
function memoryStore(): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

test('PE-04: Print pitch turned on stays on after a reload; a first visit, or blocked storage, starts with it off', () => {
  const store = memoryStore();
  assert.equal(loadPrintPitch(store), false, 'a first visit');
  savePrintPitch(store, true);
  assert.equal(store.map.get(PRINT_PITCH_KEY), 'on');
  assert.equal(loadPrintPitch(store), true, 'after the reload');
  savePrintPitch(store, false);
  assert.equal(loadPrintPitch(store), false);
  assert.equal(loadPrintPitch(null), false);
  const blocked: KeyValueStore = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  };
  savePrintPitch(blocked, true); // does not throw
  assert.equal(loadPrintPitch(blocked), false);
  // PP-01: the pill starts off on the page, and is set from the store before the first preview.
  return text('web/index.html').then((html) => {
    assert.ok(html.includes('<button id="pv-print-pitch" type="button" class="pill" aria-pressed="false" autocomplete="off">Print pitch</button>'));
  });
});

test('PE-06: a preview at the print\'s pitch made to run out of memory turns Print pitch off, says PP-05\'s sentence, builds the preview at PV-07\'s pitch, and leaves the job as it was', { timeout: 600000 }, async () => {
  const image = await photo();
  const settings: Partial<DomeSettings> = { pitch: 0.3, sphereDiameter: 150 };
  const before = JSON.stringify(settings);
  // The worker's own path, with the test hook that runs out of memory as the browser does (?test=oom-preview).
  const outOfArrays = () => {
    throw new RangeError('Array buffer allocation failed (test hook)');
  };
  const failed = previewAttempt('dome', image, settings, previewDivisions(false, true), outOfArrays);
  assert.equal(failed.data, null);
  assert.equal(failed.failure, 'memory');
  const next = afterPreviewFailure(true, failed.failure);
  assert.deepEqual(next, { printPitch: false, note: PRINT_PITCH_FAILED, again: true });
  assert.equal(PRINT_PITCH_FAILED, "The preview ran out of memory at the print's pitch, so it is back at its own pitch.");
  const again = previewAttempt('dome', image, settings, previewDivisions(false, next.printPitch));
  assert.ok(again.data, 'built again');
  assert.ok(Math.abs(again.data.pitch - (Math.PI * 150) / 1024) < 1e-12, 'at PV-07\'s pitch');
  assert.equal(JSON.stringify(settings), before, 'the job is unchanged');
  // A lost drawing context does the same. Print pitch off, or a failure not for lack of memory, changes nothing.
  assert.deepEqual(afterPreviewFailure(true, 'context'), { printPitch: false, note: PRINT_PITCH_FAILED, again: true });
  assert.deepEqual(afterPreviewFailure(false, 'memory'), { printPitch: false, note: null, again: false });
  assert.deepEqual(afterPreviewFailure(true, null), { printPitch: true, note: null, again: false });
  const other = previewAttempt('dome', image, settings, previewDivisions(false, true), () => {
    throw new Error('something else');
  });
  assert.equal(other.failure, null);
  const atOwnPitch = previewAttempt('dome', image, settings, previewDivisions(false, false), outOfArrays);
  assert.equal(atOwnPitch.failure, null, 'only a preview at the print\'s pitch turns it off');
  // The page and its worker are wired to it.
  const worker = await text('web/worker.ts');
  assert.match(worker, /params\.testHook === 'oom-preview'/);
  const main = await text('web/main.ts');
  assert.match(main, /afterPreviewFailure\(printPitch, /);
  assert.match(main, /t === 'oom-preview'/);
});
