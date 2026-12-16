// The preview's graphics memory (GM-01 to GM-03). GT-01 to GT-04 need a
// browser, since counting a drawing context's buffers needs one. What can be
// run in Node runs here: the 3D view itself, on a stand-in canvas and a
// stand-in WebGL 2 context that keeps the buffers alive in it, with a timer the
// test moves on by hand.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { CONTEXT_WAIT_MS, PreviewView, VIEW_STOPPED, type ViewEnvironment } from '../web/preview-gl.js';
import { COARSE_DIVISIONS, previewCylinder, previewFor } from '../src/preview-mesh.js';
import { colourSets, LIGHTING_DEFAULTS, type PreviewData } from '../src/preview-light.js';
import { decodePng, type Rgba8 } from '../src/png.js';

const text = async (path: string) => new TextDecoder().decode(await readFile(path));

/** A stand-in WebGL 2 context: it keeps each buffer and vertex array alive until deleted, and logs what it is asked. */
function standInContext() {
  const live = new Set<{ id: number; kind: string }>();
  const log: string[] = [];
  let next = 0;
  const made = (kind: string) => {
    const o = { id: ++next, kind };
    live.add(o);
    log.push(`create ${kind} ${o.id}`);
    return o;
  };
  const gone = (o: { id: number; kind: string }) => {
    live.delete(o);
    log.push(`delete ${o.kind} ${o.id}`);
  };
  const gl = {
    ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, DYNAMIC_DRAW: 0x88e8, FLOAT: 0x1406, UNSIGNED_BYTE: 0x1401,
    UNSIGNED_INT: 0x1405, TRIANGLES: 4, OUT_OF_MEMORY: 0x0505, COLOR_BUFFER_BIT: 0x4000, DEPTH_BUFFER_BIT: 0x100, DEPTH_TEST: 0x0b71, CULL_FACE: 0x0b44,
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82,
    lost: false,
    isContextLost() {
      return this.lost;
    },
    createBuffer: () => made('buffer'),
    deleteBuffer: gone,
    createVertexArray: () => made('array'),
    deleteVertexArray: gone,
    createProgram: () => {
      log.push('program');
      return {};
    },
    createShader: () => ({}),
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getUniformLocation: (_p: unknown, name: string) => name,
    getError: () => 0,
    drawElements: (_m: number, count: number) => log.push(`draw ${count}`),
    shaderSource() {}, compileShader() {}, attachShader() {}, bindAttribLocation() {}, linkProgram() {}, bindBuffer() {}, bufferData() {}, bufferSubData() {},
    bindVertexArray() {}, enableVertexAttribArray() {}, vertexAttribPointer() {}, viewport() {}, clearColor() {}, clear() {}, enable() {}, disable() {}, useProgram() {},
    uniform1i() {}, uniform1f() {}, uniform2f() {}, uniform4f() {}, uniformMatrix4fv() {},
  };
  /** The buffers alive in the context. */
  const buffers = () => [...live].filter((o) => o.kind === 'buffer').length;
  return { gl, log, live, buffers };
}

type StandInContext = ReturnType<typeof standInContext>;

/** A stand-in canvas: it gives `context`, keeps its listeners so the test can fire them, and records what took its place. */
function standInCanvas(context: StandInContext | null) {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  const attributes = new Map<string, string>();
  const canvas = {
    id: '', className: '', clientWidth: 400, clientHeight: 300, width: 400, height: 300, style: {} as Record<string, string>,
    replacedBy: null as unknown,
    getContext: (kind: string) => (kind === 'webgl2' && context ? context.gl : null),
    addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    replaceWith(other: unknown) {
      this.replacedBy = other;
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }),
    setPointerCapture() {},
    /** Fires the canvas's listeners for `type`; returns whether one asked for the default to be prevented. */
    fire(type: string): boolean {
      let prevented = false;
      for (const fn of listeners.get(type) ?? []) fn({ preventDefault: () => (prevented = true) });
      return prevented;
    },
  };
  return canvas;
}

type StandInCanvas = ReturnType<typeof standInCanvas>;

/** The page round the view: each new canvas gets the next context in `contexts`, and the timer runs when the test says. */
function standInPage(contexts: (StandInContext | null)[]) {
  const timers: { ms: number; fn: () => void; cancelled: boolean }[] = [];
  const canvases: StandInCanvas[] = [];
  const env: ViewEnvironment = {
    newCanvas: () => {
      const c = standInCanvas(contexts.shift() ?? null);
      canvases.push(c);
      return c as unknown as HTMLCanvasElement;
    },
    after: (ms, fn) => {
      const timer = { ms, fn, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    watchSize: () => () => {},
  };
  /** The timers that are still to run. */
  const waiting = () => timers.filter((t) => !t.cancelled);
  return { env, timers, waiting, canvases };
}

(globalThis as { window?: unknown }).window ??= { devicePixelRatio: 1 };

function theView(context: StandInContext, contexts: (StandInContext | null)[] = []) {
  const canvas = standInCanvas(context);
  canvas.id = 'preview';
  canvas.setAttribute('aria-label', '3D preview of the shade with its lamp');
  const page = standInPage(contexts);
  const view = new PreviewView(canvas as unknown as HTMLCanvasElement, page.env);
  const told = { lost: 0, restored: 0, stopped: 0 };
  view.onContextLost = () => told.lost++;
  view.onContextRestored = () => told.restored++;
  view.onStopped = () => told.stopped++;
  return { view, canvas, page, told };
}

const photo = async (): Promise<Rgba8> => decodePng(new Uint8Array(await readFile('inputs/D3/mars.png')), inflateSync);

test('GM-01: each mesh handed to the view, and each mesh cleared, takes every buffer of the one before it out of the context first: the context holds one mesh and the lamp\'s sphere', async () => {
  const image = await photo();
  const light = { ...LIGHTING_DEFAULTS, backlight: false }; // unlit: each colour set its own colours
  // Meshes of each kind: a whole wall (its colours and the smooth face's), a twice-round wall built half (four colour
  // sets, PM-02), a dome and a colour panel; at the coarse grid, as a slider moving would hand them over in turn.
  const meshes: PreviewData[] = [
    previewCylinder(image, { pitch: 1 }, COARSE_DIVISIONS),
    previewCylinder(image, { repeat: 2, pitch: 1 }, COARSE_DIVISIONS),
    previewFor('dome', image, { pitch: 1.5 }, COARSE_DIVISIONS),
    previewFor('colour', image, { pitch: 2 }, COARSE_DIVISIONS),
    previewCylinder(image, { repeat: 2, pitch: 1.5 }, COARSE_DIVISIONS),
  ];
  const context = standInContext();
  const { view } = theView(context);
  const lamp = context.buffers();
  assert.equal(lamp, 2, 'the lamp\'s sphere: its points and its triangles');
  let before: number[] = [];
  for (const [k, d] of meshes.entries()) {
    const sets = colourSets(d, light, null);
    const own = 2 + [sets.main, sets.smooth, sets.turned, sets.turnedSmooth].filter(Boolean).length;
    context.log.length = 0;
    assert.equal(view.setMesh(d, sets), true);
    view.render();
    // The context holds this mesh's buffers and the lamp's, no more.
    assert.equal(context.buffers(), lamp + own, `mesh ${k}`);
    // Every buffer of the mesh before it went, before any of this one's was made.
    const deleted = context.log.filter((l) => l.startsWith('delete buffer')).map((l) => Number(l.split(' ')[2]));
    assert.deepEqual(deleted.sort((a, b) => a - b), before, `mesh ${k}: the mesh before it`);
    const firstMade = context.log.findIndex((l) => l.startsWith('create buffer'));
    const lastDeleted = context.log.map((l) => l.startsWith('delete')).lastIndexOf(true);
    assert.ok(lastDeleted < firstMade, `mesh ${k}: deleted first`);
    before = context.log.filter((l) => l.startsWith('create buffer')).map((l) => Number(l.split(' ')[2])).sort((a, b) => a - b);
    assert.equal(before.length, own);
  }
  // Cleared: only the lamp's sphere stays.
  view.clearMesh();
  assert.equal(context.buffers(), lamp);
  assert.equal([...context.live].filter((o) => o.kind === 'array').length, 1, 'the lamp\'s vertex array');
  // A mesh the context ran out of memory for (PM-04) goes too.
  view.testOutOfMemory = true;
  assert.equal(view.setMesh(meshes[1], colourSets(meshes[1], light, null)), false);
  assert.equal(context.buffers(), lamp);
});

test('GM-02: a lost context not given back within 5 s: a new canvas in its place, with its id and name, and a new context; the preview built again. Given back in time, nothing is replaced', async () => {
  assert.equal(CONTEXT_WAIT_MS, 5000);
  const first = standInContext(), second = standInContext(), third = standInContext();
  const { view, canvas, page, told } = theView(first, [second, third]);
  // Given back within 5 s: the wait is cancelled; the view is set up again and the owner builds the preview (PP-05).
  assert.equal(canvas.fire('webglcontextlost'), true, 'asked back');
  assert.equal(told.lost, 1);
  assert.deepEqual(page.waiting().map((t) => t.ms), [5000]);
  first.log.length = 0;
  canvas.fire('webglcontextrestored');
  assert.deepEqual(page.waiting(), [], 'the wait cancelled');
  assert.ok(first.log.includes('program'), 'the shaders made again');
  assert.equal(told.restored, 1);
  assert.equal(page.canvases.length, 0, 'no new canvas');
  // Not given back: after 5 s a new canvas takes the old one's place, with a new context set up in it.
  canvas.fire('webglcontextlost');
  assert.equal(told.lost, 2);
  const [wait] = page.waiting();
  assert.equal(wait.ms, 5000);
  wait.fn();
  const [made] = page.canvases;
  assert.equal(canvas.replacedBy, made, 'the old canvas replaced');
  assert.equal(made.id, 'preview');
  assert.equal(made.getAttribute('aria-label'), '3D preview of the shade with its lamp');
  assert.ok(second.log.includes('program') && second.buffers() === 2, 'the new context set up, with the lamp\'s sphere');
  assert.equal(told.restored, 2, 'the owner builds the preview again');
  assert.equal(told.stopped, 0);
  // The old canvas's context coming back late changes nothing; the new canvas's own loss is handled as before.
  canvas.fire('webglcontextrestored');
  assert.equal(told.restored, 2);
  const image = await photo();
  const d = previewCylinder(image, { pitch: 2 }, COARSE_DIVISIONS);
  assert.equal(view.setMesh(d, colourSets(d, LIGHTING_DEFAULTS, null)), true);
  second.log.length = 0;
  view.render();
  assert.ok(second.log.some((l) => l.startsWith('draw')), 'the preview draws in the new context');
  assert.equal(made.fire('webglcontextlost'), true);
  assert.equal(told.lost, 3);
  page.waiting()[0].fn();
  assert.equal(page.canvases.length, 2);
  assert.ok(third.log.includes('program'));
  assert.equal(told.restored, 3);
});

test('GM-02, GT-04: with no new context to be had (the browser gives none, or the test hook), the view stops and says so; nothing more is drawn', async () => {
  for (const how of ['the browser gives none', 'the test hook'] as const) {
    const first = standInContext();
    const { view, canvas, page, told } = theView(first, how === 'the browser gives none' ? [null] : [standInContext()]);
    if (how === 'the test hook') view.testNoNewContext = true;
    canvas.fire('webglcontextlost');
    page.waiting()[0].fn();
    assert.equal(told.stopped, 1, how);
    assert.equal(told.restored, 0, how);
    assert.equal(page.canvases.length, 1, `${how}: a new canvas, in which nothing draws`);
    const image = await photo();
    const d = previewCylinder(image, { pitch: 2 }, COARSE_DIVISIONS);
    first.log.length = 0;
    assert.equal(view.setMesh(d, colourSets(d, LIGHTING_DEFAULTS, null)), false, how);
    view.render();
    assert.ok(!first.log.some((l) => l.startsWith('draw') || l.startsWith('create')), `${how}: nothing drawn or made`);
  }
  // The sentence, and the page that says it and goes on without the view.
  assert.equal(VIEW_STOPPED, 'The 3D view stopped because the graphics card ran out of memory. Reload the page to bring it back; save a project first to keep your settings.');
  const main = await text('web/main.ts');
  assert.ok(main.includes('view.onStopped = viewStopped; // GM-02'));
  assert.ok(main.includes("if (testHook === 'no-new-context') view.testNoNewContext = true; // GT-04"));
  assert.ok(main.includes("t === 'no-new-context'"));
  assert.match(main, /function viewStopped\(\): void \{\s*viewStoppedNow = true;\s*view = null;\s*preview = null;\s*previewOf = null;\s*showPitchNote\(null\);\s*\$\('preview-empty'\)\.textContent = VIEW_STOPPED;\s*\$\('preview-empty'\)\.hidden = false;\s*\$\('preview-buttons'\)\.hidden = true;\s*\$\('pv-status'\)\.textContent = '';\s*\}/);
  assert.ok(main.includes("$('preview-empty').textContent = viewStoppedNow ? VIEW_STOPPED : text; // GM-02's sentence stays"));
  // Without the view, a preview that arrives is not shown; the build, the checks and Export do not use the view.
  assert.match(main, /function receivePreview\([^)]*\): void \{\s*if \(!view\) return;/);
  for (const name of ['requestBuild', 'startExport', 'setExportEnabled']) {
    const start = main.indexOf(`function ${name}(`);
    const body = main.slice(start, main.indexOf('\n}\n', start));
    assert.doesNotMatch(body, /\bview\b/, name);
  }
});
