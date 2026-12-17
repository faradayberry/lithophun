// A lighter preview (PM-01 to PM-05): PX-01, PX-02, PX-03, PX-05 and PX-06
// run here; PX-04 needs a browser. The preview's smooth face as `6c5ad6a`
// built it is written out again here, apart from src/preview-mesh.ts, from
// each shape's samples: its points, and its normals from neighbouring points,
// as that build's grids had them. Its counts are that build's, measured with
// photo P1. The view runs against a stand-in for the browser's WebGL 2
// context, which records what it is asked to draw.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { COARSE_DIVISIONS, halvesAgree, PREVIEW_DIVISIONS, previewCylinder, previewFor } from '../src/preview-mesh.js';
import {
  colourSets, halfTurned, LIGHTING_DEFAULTS, previewColours, previewLight, smoothPoint, type Lighting, type PreviewData, type SmoothFace, type V3,
} from '../src/preview-light.js';
import { afterViewOutOfMemory, PRINT_DIVISIONS, PRINT_PITCH_FAILED, previewLine, VIEW_OUT_OF_MEMORY } from '../src/print-pitch.js';
import { buildCylinder, columnCount, cylinderSamples, gridSize, type CylinderSettings } from '../src/cylinder.js';
import { closedTubeTriangleCount } from '../src/closedtube.js';
import { nightlightSamples, type NightlightSettings } from '../src/nightlight.js';

/** ND-01, ND-02: the shade's measurements and the cylinder's height at 6c5ad6a, whose triangles PX-01 holds. */
const BEFORE_ND01: Partial<NightlightSettings> = { openingAngle: 130, clipHeight: 1.5, clipWall: 2, standoff: 22, cornerRadius: 6 };
const BEFORE_ND02: Partial<CylinderSettings> = { height: 100 };
import { direction, domeSamples } from '../src/dome.js';
import { checkColourPanel, COLOUR_PANEL_DEFAULTS } from '../src/colour-panel.js';
import { panelGrid } from '../src/panel.js';
import { decodePng, type Rgba8 } from '../src/png.js';
import { PreviewView } from '../web/preview-gl.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
const photo = async (path = P1): Promise<Rgba8> => decodePng(new Uint8Array(await readFile(path)), inflateSync);
const text = async (path: string) => new TextDecoder().decode(await readFile(path));
const triangles = (d: PreviewData) => d.indices.length / 3;
const light = (over: Partial<Lighting> = {}): Lighting => ({ ...LIGHTING_DEFAULTS, ...over });
const LIGHTINGS: [string, Lighting][] = [['lit by the lamp', light({ lampTemperature: 2700 })], ['the even back-light', light({ lampInPlace: false })], ['unlit', light({ backlight: false })]];

/** Each shape's preview triangles at `6c5ad6a`, at its defaults with photo P1, Print pitch off and on. */
const AT_6C5AD6A: Record<string, { off: number; on: number }> = {
  cylinder: { off: 1_671_716, on: 2_519_576 },
  nightlight: { off: 483_156, on: 483_156 },
  dome: { off: 1_767_472, on: 4_144_346 },
  colour: { off: 252_000, on: 252_000 },
};

/** The smooth face as `6c5ad6a`'s preview built it, point (i, j), from the shape's own samples at the preview's pitch. */
function smoothAt6c5ad6a(shape: string, image: Rgba8, pitch: number): { cols: number; rows: number; wrap: boolean; hole?: boolean; at: (i: number, j: number) => V3 } {
  if (shape === 'cylinder') {
    const c = cylinderSamples(image, { ...BEFORE_ND02, pitch });
    const sin = Float64Array.from({ length: c.nU }, (_, i) => Math.sin(c.angle(i)));
    const cos = Float64Array.from({ length: c.nU }, (_, i) => Math.cos(c.angle(i)));
    return { cols: c.nU, rows: c.nV + 1, wrap: true, at: (i, j) => [c.radius * sin[i], -c.radius * cos[i], c.height - j * c.rowPitch] };
  }
  if (shape === 'nightlight') {
    const n = nightlightSamples(image, { ...BEFORE_ND01, pitch });
    const { nU, nV, depth: D, insets } = n.panel;
    const W = n.settings.width, H = n.settings.height;
    // As 6c5ad6a's, but for the round corners, where each row runs from side to side of the outline (NL-32, NL-36).
    return { cols: nU + 1, rows: nV + 1, wrap: false, at: (i, j) => [insets[j] + (i * (W - 2 * insets[j])) / nU, D, H - (j * H) / nV] };
  }
  if (shape === 'dome') {
    const ds = domeSamples(image, { pitch });
    const g = ds.geometry;
    const thetaS = (j: number) => g.smoothStart + ((g.thetaBot - g.smoothStart) * j) / g.nV;
    return { cols: g.nU, rows: g.nV + 1, wrap: true, hole: g.hole, at: (i, j) => direction(thetaS(j), ds.phis[i]).map((v) => v * g.R) as V3 };
  }
  const s = checkColourPanel({ ...COLOUR_PANEL_DEFAULTS, pitch }, image.width / image.height).settings;
  const { nU, nV } = panelGrid(s.width, s.height, pitch);
  return { cols: nU + 1, rows: nV + 1, wrap: false, at: (i, j) => [s.width - (i * s.width) / nU, 0, s.height - (j * s.height) / nV] };
}

/** Normals from neighbouring points, as `6c5ad6a`'s grids had them, rounded to 32 bits as they were kept. */
function normalsAt6c5ad6a(face: ReturnType<typeof smoothAt6c5ad6a>): Float32Array {
  const { cols, rows, wrap, at } = face;
  const P = (i: number, j: number) => at(wrap ? (i + cols) % cols : Math.min(cols - 1, Math.max(0, i)), Math.min(rows - 1, Math.max(0, j)));
  const out = new Float32Array(3 * cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = P(i + 1, j), b = P(i - 1, j), c = P(i, j + 1), d = P(i, j - 1);
      const u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], v = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(n[0], n[1], n[2]);
      out.set(l > 0 ? [n[0] / l, n[1] / l, n[2] / l] : [0, 0, 1], 3 * (j * cols + i));
    }
  }
  return out;
}

/** The smooth face's built vertices, where the rims join it, for each shape at its defaults (PM-01). */
function edgeCount(shape: string, f: SmoothFace, hole: boolean): number {
  if (shape === 'cylinder') return 2 * f.cols;
  if (shape === 'dome') return hole ? f.cols : 0;
  return 2 * f.cols + 2 * f.rows - 4;
}

test('PX-01: each shape at its defaults, the shade and the cylinder\'s height at 6c5ad6a\'s, Print pitch off and on: the smooth face drawn from the relief points is 6c5ad6a\'s, with its colours; no second grid; 6c5ad6a\'s triangles less that grid\'s', { timeout: 900000 }, async () => {
  const image = await photo();
  for (const shape of ['cylinder', 'nightlight', 'dome', 'colour'] as const) {
    for (const [mode, divisions] of [['off', PREVIEW_DIVISIONS], ['on', PRINT_DIVISIONS]] as const) {
      const d = previewFor(shape, image, shape === 'nightlight' ? BEFORE_ND01 : shape === 'cylinder' ? BEFORE_ND02 : {}, divisions);
      const f = d.smooth!;
      const name = `${shape}, Print pitch ${mode}`;
      const old = smoothAt6c5ad6a(shape, image, d.pitch);
      assert.deepEqual([f.cols, f.rows], [old.cols, old.rows], name);
      assert.equal(d.samples, f.cols * f.rows, `${name}: the grid is the relief face's samples`);
      // The points the drawing works out, within 0.0001 mm of the face 6c5ad6a built.
      let far = 0;
      for (let j = 0; j < f.rows; j++) {
        for (let i = 0; i < f.cols; i++) {
          const p = smoothPoint(f, i, j, d.positions), q = old.at(i, j);
          far = Math.max(far, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
        }
      }
      assert.ok(far <= 1e-4, `${name}: ${far} mm`);
      // Its normals are that face's, so its colours are, lit and unlit.
      assert.deepEqual(f.normals, normalsAt6c5ad6a(old), `${name}: the smooth face's normals`);
      for (const [lit, lighting] of LIGHTINGS) {
        const S = lighting.backlight && lighting.lampInPlace ? previewLight(d, lighting) : null;
        const sets = colourSets(d, lighting, S);
        assert.deepEqual(sets.main, previewColours(d, lighting, S));
        // 6c5ad6a's smooth grid: the relief points' thickness and lit points, with its own normals.
        const before = previewColours({ ...d, normals: f.normals, wall: d.wall.subarray(0, d.samples), thickness: d.thickness.subarray(0, d.samples) }, lighting, S && S.subarray(0, d.samples));
        assert.deepEqual(sets.smooth, before, `${name}, ${lit}: the smooth face's colours`);
      }
      // No second grid: the photo wall's vertices are the grid's and the smooth face's edges, where the rims join it.
      const wall = d.wall.reduce((a, b) => a + b, 0);
      assert.equal(wall - d.samples, edgeCount(shape, f, old.hole === true), `${name}: built points of the smooth face`);
      // 6c5ad6a's triangles less the smooth face's grid.
      assert.equal(f.first, 0);
      assert.equal(f.count / 3, 2 * (old.wrap ? f.cols : f.cols - 1) * (f.rows - 1));
      assert.equal(triangles(d) + f.count / 3, AT_6C5AD6A[shape][mode], name);
    }
  }
});

test('PX-02: a 2:1 photo twice round, 100 mm tall, at 0.1 mm with Print pitch on: n_u even, the halves alike, half the wall built, turned to give the other half; a quarter of 6c5ad6a\'s triangles', { timeout: 900000 }, async () => {
  const image = await photo('inputs/D3/mars.png');
  assert.deepEqual([image.width, image.height], [2048, 1024]);
  const job: Partial<CylinderSettings> = { repeat: 2, height: 100, pitch: 0.1 };
  const c = cylinderSamples(image, job);
  assert.equal(c.nU, 2514, 'n_u even: 2513 at 6c5ad6a');
  assert.ok(halvesAgree(c.thickness, c.nU, c.nV + 1));
  const d = previewCylinder(image, job, PRINT_DIVISIONS);
  const f = d.smooth!;
  const half = c.nU / 2;
  assert.deepEqual([f.cols, f.rows], [half + 1, c.nV + 1], 'columns 0 to n_u / 2');
  // Drawn again turned: the half wall's grid and its two rims, open strips of n_u / 2 quads; the lamp fitter after them, once.
  assert.deepEqual(d.halfTurn, { first: 0, count: f.count + 2 * 6 * (f.cols - 1) });
  assert.ok(c.settings.fitter && d.indices.length > d.halfTurn!.count, 'the fitter, drawn once');
  // The half turned half a turn about the axis gives the other half's points, written out here from the samples.
  const inside = c.settings.reliefSide === 'inside';
  const point = (i: number, j: number, rho: number): V3 => [rho * Math.sin(c.angle(i)), -rho * Math.cos(c.angle(i)), c.height - j * c.rowPitch];
  let far = 0, farSmooth = 0;
  for (let j = 0; j < f.rows; j++) {
    for (let i = 0; i < f.cols; i++) {
      const v = j * f.cols + i, o = (i + half) % c.nU;
      const p = halfTurned([d.positions[3 * v], d.positions[3 * v + 1], d.positions[3 * v + 2]]);
      const q = point(o, j, c.radius + (inside ? -1 : 1) * c.thickness[j * c.nU + o]);
      far = Math.max(far, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
      const s = halfTurned(smoothPoint(f, i, j, d.positions)), r = point(o, j, c.radius);
      farSmooth = Math.max(farSmooth, Math.hypot(s[0] - r[0], s[1] - r[1], s[2] - r[2]));
    }
  }
  assert.ok(far <= 1e-4 && farSmooth <= 1e-4, `${far}, ${farSmooth} mm`);
  // About a quarter of 6c5ad6a's 10,062,600 for the same job.
  assert.equal(triangles(d), 2_519_576);
  assert.ok(Math.abs(triangles(d) / 10_062_600 - 0.25) < 0.01, `${triangles(d) / 10_062_600}`);
  assert.equal(previewLine(d.pitch, triangles(d), 9, { coarse: null, print: true, half: true }), "Preview pitch 0.100 mm (the print's), 2,519,576 triangles (half the wall, drawn twice). Lighting redrawn in 9 ms.");
  // Lit, both halves take the colours worked out once (the lamp on the axis); unlit, the turned half its turned normals.
  const lit = colourSets(d, light(), previewLight(d, light()));
  assert.equal(lit.turned, lit.main);
  assert.equal(lit.turnedSmooth, lit.smooth);
});

test('PX-02 at 0.5 mm: the half wall and its turned copy draw what the whole wall draws: every point, colour and triangle, lit and unlit', { timeout: 600000 }, async () => {
  const image = await photo('inputs/D3/mars.png');
  const job: Partial<CylinderSettings> = { repeat: 2, height: 100, pitch: 0.5 };
  const half = previewCylinder(image, job, PRINT_DIVISIONS);
  const whole = previewCylinder(image, job, PRINT_DIVISIONS, false);
  assert.ok(half.halfTurn && !whole.halfTurn);
  const nU = whole.smooth!.cols, H = nU / 2, f = half.smooth!;
  assert.equal(f.cols, H + 1);
  for (const [lit, lighting] of LIGHTINGS) {
    const S = lighting.backlight && lighting.lampInPlace;
    const a = colourSets(half, lighting, S ? previewLight(half, lighting) : null);
    const b = colourSets(whole, lighting, S ? previewLight(whole, lighting) : null);
    // Every triangle drawn, as its points (to 0.0001 mm) and colours: the whole wall's, against the half's and the turned half's.
    const soup = (d: PreviewData, colours: Uint8Array, from: number, to: number, turn: boolean, onFace: SmoothFace | null, out: string[]) => {
      for (let t = from; t < to; t += 3) {
        const corners = [0, 1, 2].map((q) => {
          const v = d.indices[t + q];
          let p: V3 = onFace ? smoothPoint(onFace, v % onFace.cols, Math.floor(v / onFace.cols), d.positions) : [d.positions[3 * v], d.positions[3 * v + 1], d.positions[3 * v + 2]];
          if (turn) p = halfTurned(p);
          return [...p.map((x) => (Math.round(x * 1e4) / 1e4).toFixed(4)), colours[3 * v], colours[3 * v + 1], colours[3 * v + 2]].join(',');
        });
        out.push(corners.sort().join(';'));
      }
    };
    const drawnWhole: string[] = [], drawnHalf: string[] = [];
    soup(whole, b.main, 0, whole.indices.length, false, null, drawnWhole);
    soup(whole, b.smooth!, 0, whole.smooth!.count, false, whole.smooth!, drawnWhole);
    soup(half, a.main, 0, half.indices.length, false, null, drawnHalf);
    soup(half, a.smooth!, 0, f.count, false, f, drawnHalf);
    soup(half, a.turned!, half.halfTurn!.first, half.halfTurn!.first + half.halfTurn!.count, true, null, drawnHalf);
    soup(half, a.turnedSmooth!, 0, f.count, true, f, drawnHalf);
    // The fitter is drawn once; the whole wall's and the half's are the same triangles.
    drawnWhole.sort();
    drawnHalf.sort();
    assert.equal(drawnHalf.length, drawnWhole.length, lit);
    let differ = 0;
    for (let k = 0; k < drawnWhole.length; k++) if (drawnWhole[k] !== drawnHalf[k]) differ++;
    assert.equal(differ, 0, `${lit}: ${differ} of ${drawnWhole.length} triangles differ`);
  }
  // Repeat 1 builds the whole wall as PM-01 says, and so would halves that do not agree within 0.000001 mm.
  assert.equal(previewCylinder(image, { ...job, repeat: 1 }, PRINT_DIVISIONS).halfTurn, undefined);
  const map = Float64Array.from({ length: 3 * 8 }, (_, k) => 1 + ((k % 8) % 4) * 0.25);
  assert.equal(halvesAgree(map, 8, 3), true);
  map[2 * 8 + 5] += 2e-6;
  assert.equal(halvesAgree(map, 8, 3), false, 'one sample 0.000002 mm off');
  map[2 * 8 + 5] -= 1.5e-6;
  assert.equal(halvesAgree(map, 8, 3), true, 'within 0.000001 mm');
  assert.equal(halvesAgree(new Float64Array(9), 9, 1), false, 'an odd n_u has no halves');
});

test('PX-03: CY-10 with Repeat 2 takes the nearest even n_u, the larger when two are as near; Repeat 1 as before', async () => {
  assert.equal(columnCount(2513, 2), 2514, 'a tie: the larger');
  assert.equal(columnCount(2513.27, 2), 2514);
  assert.equal(columnCount(2512.6, 2), 2512);
  assert.equal(columnCount(2514.99, 2), 2514);
  assert.equal(columnCount(2515, 2), 2516);
  assert.equal(columnCount(3, 2), 8, 'at least 8');
  for (const x of [2513, 2513.27, 2512.6, 2512.5, 2513.5]) assert.equal(columnCount(x, 1), Math.max(8, Math.floor(x + 0.5)), `Repeat 1 at ${x}`);
  // Sizes and pitches that give an odd n_u with Repeat 1.
  for (const [diameter, pitch] of [[80, 0.1], [80, 0.3], [60, 0.25], [123, 0.7]]) {
    const one = gridSize(diameter, 100, pitch, 1), two = gridSize(diameter, 100, pitch, 2);
    const x = (Math.PI * diameter) / pitch;
    assert.equal(one.nU, Math.max(8, Math.floor(x + 0.5)), `${diameter} mm at ${pitch} mm: Repeat 1 as before`);
    assert.equal(two.nU % 2, 0, `${diameter} mm at ${pitch} mm`);
    assert.ok(Math.abs(two.nU - x) <= 1, `${diameter} mm at ${pitch} mm: ${two.nU} for ${x}`);
    assert.equal(two.triangles, closedTubeTriangleCount(two.nU, two.nV));
  }
  // The export of a twice-round cylinder takes the even count: one column more or fewer than before when it was odd.
  const grey: Rgba8 = { width: 200, height: 100, data: new Uint8Array(200 * 100 * 4).fill(128) };
  const settings: Partial<CylinderSettings> = { repeat: 2, fitter: false, diameter: 80, height: 40, pitch: 0.9 };
  const m = await buildCylinder(grey, settings);
  const nU = gridSize(80, 40, 0.9, 2).nU;
  assert.equal(nU % 2, 0);
  assert.equal(gridSize(80, 40, 0.9, 1).nU, nU - 1, 'odd before: one column fewer');
  assert.equal(m.triangles, closedTubeTriangleCount(nU, gridSize(80, 40, 0.9, 2).nV));
  // The pitch the limits offer counts the same columns (WR-31).
  const page = await text('web/main.ts');
  assert.ok(page.includes("cylinderPitchUnder(num('diameter'), num('height'), num('cy-pitch'), limits.warn, choice('repeat') === '2' ? 2 : 1)"));
  assert.ok((await text('web/worker.ts')).includes('cylinderPitchUnder(params.diameter, params.height, params.pitch, level, params.repeat)'));
});

/** A stand-in for the browser's WebGL 2 context: it keeps what it is asked, and reports out of memory when told to. */
function standInContext() {
  const log: string[] = [];
  let next = 0, pending = 0;
  const gl = {
    ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, DYNAMIC_DRAW: 0x88e8, FLOAT: 0x1406, UNSIGNED_BYTE: 0x1401,
    UNSIGNED_INT: 0x1405, TRIANGLES: 4, OUT_OF_MEMORY: 0x0505, COLOR_BUFFER_BIT: 0x4000, DEPTH_BUFFER_BIT: 0x100, DEPTH_TEST: 0x0b71, CULL_FACE: 0x0b44,
    /** The next getError reports out of memory. */
    failNext: () => {
      pending = 0x0505;
    },
    getError: () => {
      const e = pending;
      pending = 0;
      return e;
    },
    createBuffer: () => ({ buffer: ++next }),
    createVertexArray: () => ({ array: ++next }),
    deleteBuffer: () => log.push('delete buffer'),
    deleteVertexArray: () => log.push('delete array'),
    bufferData: (_t: number, data: ArrayBufferView) => log.push(`data ${data.byteLength}`),
    bufferSubData: (_t: number, _o: number, data: ArrayBufferView) => log.push(`colours ${data.byteLength}`),
    getUniformLocation: (_p: unknown, name: string) => name,
    uniform1i: (at: string, v: number) => log.push(`${at} ${v}`),
    uniform1f: (at: string, v: number) => log.push(`${at} ${v}`),
    uniform2f: (at: string, a: number, b: number) => log.push(`${at} ${a} ${b}`),
    uniform4f: (at: string, ...v: number[]) => log.push(`${at} ${v.join(' ')}`),
    matrices: [] as Float32Array[],
    uniformMatrix4fv(at: string, _t: boolean, m: Float32Array) {
      this.matrices.push(m.slice());
      log.push(`${at} ${this.matrices.length - 1}`);
    },
    drawElements: (_m: number, count: number, _t: number, offset: number) => log.push(`draw ${count} from ${offset / 4}`),
    isContextLost: () => false,
    bindBuffer() {}, bindVertexArray() {}, enableVertexAttribArray() {}, vertexAttribPointer() {}, viewport() {}, clearColor() {}, clear() {}, enable() {}, disable() {}, useProgram() {},
  };
  return { gl, log };
}

/** The view on the stand-in, without the browser's canvas: what setMesh and render ask of the context. */
function standInView(gl: unknown): PreviewView {
  (globalThis as { window?: unknown }).window ??= { devicePixelRatio: 1 };
  const view = Object.create(PreviewView.prototype) as PreviewView;
  Object.assign(view, {
    gl, program: {}, mesh: null, onOutOfMemory: null, testOutOfMemory: false, lampMesh: { vao: null, count: 0 }, lamp: null,
    background: [0, 0, 0], target: [0, 0, 0], azimuth: 0, elevation: 0, distance: 300, largest: 100,
    canvas: { clientWidth: 100, clientHeight: 100, width: 100, height: 100 },
  });
  return view;
}

test('PM-01, PM-02, as the view draws them: the relief grid again on the smooth face, and the half wall again turned, each with its own colours', async () => {
  const image = await photo('inputs/D3/mars.png');
  const d = previewCylinder(image, { repeat: 2, height: 100, pitch: 1 }, COARSE_DIVISIONS);
  const f = d.smooth!;
  const { gl, log } = standInContext();
  const view = standInView(gl);
  assert.equal(view.setMesh(d, colourSets(d, light({ backlight: false }), null)), true);
  log.length = 0;
  view.render();
  const count = d.indices.length;
  assert.deepEqual(log.filter((l) => l.startsWith('draw') || l.startsWith('uMvp') || l.startsWith('uFace')), [
    'uFace 0', 'uMvp 0', `draw ${count} from 0`,
    'uFace 1', `draw ${f.count} from ${f.first}`, 'uFace 0',
    'uMvp 1', `draw ${d.halfTurn!.count} from ${d.halfTurn!.first}`,
    'uFace 1', `draw ${f.count} from ${f.first}`, 'uFace 0',
    'uMvp 2',
  ]);
  // The turned draws' matrix is the view's turned half a turn about the axis, (x, y, z) to (−x, −y, z).
  const [asBuilt, turned, again] = gl.matrices;
  for (let k = 0; k < 16; k++) assert.ok(Math.abs(turned[k] - (k < 8 ? -1 : 1) * asBuilt[k]) < 1e-6 && again[k] === asBuilt[k], `matrix entry ${k}`);
  assert.ok(log.includes(`uCols ${f.cols}`) && log.includes(`uGrid ${f.u0} ${f.du} ${f.v0} ${f.dv}`) && log.includes(`uShape ${f.r} ${f.y}`));
  // The other kinds of face: the nightlight shade's and the colour panel's planes (2), the dome's sphere (3).
  for (const [shape, kind] of [['nightlight', 2], ['colour', 2], ['dome', 3]] as const) {
    const other = previewFor(shape, image, { pitch: 2.5 }, COARSE_DIVISIONS);
    const s = standInContext();
    const v = standInView(s.gl);
    v.setMesh(other, colourSets(other, light(), null));
    v.render();
    assert.ok(s.log.includes(`uFace ${kind}`) && !s.log.includes('uMvp 1'), shape);
    // DM-106: a dome without the pointed pole draws no cone: uCone lies past every polar angle.
    if (shape === 'dome') assert.ok(s.log.includes('uCone 10'), shape);
  }
  // With the pointed pole, the smooth face's cone starts at θ_p.
  const pointedDome = previewFor('dome', image, { pitch: 2.5, pointedPole: true, pointAngle: 60 }, COARSE_DIVISIONS);
  const cone = standInContext();
  const coneView = standInView(cone.gl);
  coneView.setMesh(pointedDome, colourSets(pointedDome, light(), null));
  coneView.render();
  assert.equal(pointedDome.smooth!.cone, Math.PI / 2 + Math.PI / 3);
  assert.ok(cone.log.includes(`uCone ${Math.PI / 2 + Math.PI / 3}`), 'the view gives the shader θ_p');
  // The shader works out the point (i, j) as smoothPoint does, for each kind of face.
  const source = await text('web/preview-gl.ts');
  assert.ok(source.includes('float u = uGrid.x + float(gl_VertexID % uCols) * uGrid.y;'));
  assert.ok(source.includes('float v = uGrid.z + float(gl_VertexID / uCols) * uGrid.w;'));
  assert.ok(source.includes('if (uFace == 1) p = vec3(uShape.x * sin(u), -uShape.x * cos(u), v);'));
  assert.ok(source.includes('else if (uFace == 2) p = vec3(aPos.x, uShape.y, aPos.z);'));
  assert.ok(source.includes('else p = (v > uCone ? uShape.x / cos(v - uCone) : uShape.x) * vec3(sin(v) * sin(u), -sin(v) * cos(u), cos(v));'));
  // A lighting change sends each set's colours again; a new mesh frees the old one's buffers.
  log.length = 0;
  view.setColours(colourSets(d, light(), previewLight(d, light())));
  assert.equal(log.filter((l) => l.startsWith('colours')).length, 4);
  log.length = 0;
  view.setMesh(d, colourSets(d, light(), null));
  assert.ok(log.filter((l) => l === 'delete buffer').length === 6 && log.filter((l) => l === 'delete array').length === 4);
});

test('PX-05, PM-04: the drawing context out of memory: with Print pitch on, PP-05 and the preview again at PV-07\'s pitch; off, "The preview ran out of memory."', async () => {
  assert.deepEqual(afterViewOutOfMemory(true), { printPitch: false, note: PRINT_PITCH_FAILED, again: true });
  assert.deepEqual(afterViewOutOfMemory(false), { printPitch: false, note: 'The preview ran out of memory.', again: false });
  assert.equal(VIEW_OUT_OF_MEMORY, 'The preview ran out of memory.');
  const image = await photo('inputs/D3/mars.png');
  const d = previewCylinder(image, { pitch: 1.5 }, COARSE_DIVISIONS);
  const sets = colourSets(d, light(), null);
  for (const how of ['the test hook', 'the context, handed the mesh', 'the context, drawing it'] as const) {
    const { gl, log } = standInContext();
    const view = standInView(gl);
    let told = 0;
    view.onOutOfMemory = () => told++;
    if (how === 'the test hook') view.testOutOfMemory = true;
    if (how === 'the context, handed the mesh') gl.failNext();
    const taken = view.setMesh(d, sets);
    if (how === 'the context, drawing it') {
      assert.equal(taken, true);
      gl.failNext();
      view.render();
    } else {
      assert.equal(taken, false, how);
    }
    assert.equal(told, 0, `${how}: told after the call that found it`);
    await Promise.resolve();
    assert.equal(told, 1, how);
    assert.ok(log.includes('delete buffer'), `${how}: the mesh's buffers freed`);
    log.length = 0;
    view.render();
    assert.ok(!log.some((l) => l.startsWith('draw')), `${how}: nothing drawn`);
    // The hook reports once: the next mesh is taken.
    if (how === 'the test hook') assert.equal(view.setMesh(d, sets), true);
  }
  // The page: the view tells it; with Print pitch on, PP-05; off, PM-04's sentence under the view, the line emptied.
  const main = await text('web/main.ts');
  assert.ok(main.includes('view.onOutOfMemory = viewOutOfMemory; // PM-04'));
  assert.ok(main.includes("if (testHook === 'oom-view') view.testOutOfMemory = true; // PX-05"));
  assert.match(main, /function viewOutOfMemory\(\): void \{\s*const next = afterViewOutOfMemory\(printPitch\);\s*preview = null;\s*previewOf = null;\s*\$\('pv-status'\)\.textContent = '';\s*setPrintPitch\(next\.printPitch\);\s*showPitchNote\(next\.note\);\s*if \(next\.again\) requestPreview\(\);\s*\}/);
  assert.ok(main.includes("t === 'oom-view'"));
});
