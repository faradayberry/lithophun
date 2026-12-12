// The 3D view (PV-08, PV-40 to PV-43) on the browser's built-in WebGL 2: no
// graphics library. Every vertex arrives with its final sRGB colour, worked
// out by src/preview-light.ts, so the view only places and draws it. For the
// dome, a drag that starts on the sphere can move the photo round it instead
// of turning the view (DM-93): the view finds the
// points of the sphere under the pointer and the angles the pointer turns,
// and the page turns the photo's frame.

import type { ColourSets, SmoothFace } from '../src/preview-light.js';

type V3 = [number, number, number];
type M4 = Float32Array;

/** PV-41: the camera's vertical field of view, in degrees. */
const FIELD_OF_VIEW = 35;

/**
 * DM-93: what a drag on the dome's sphere does to the photo. Directions are
 * from the sphere's centre; a turn is right-handed about `axis`, in radians.
 */
export interface PhotoDrag {
  /** Whether a drag that starts on the sphere moves the photo now: Move photo pressed, with a dome on view. */
  enabled(): boolean;
  start(): void;
  /** (a) The smallest turn that carries the point at `from` to `to`. */
  move(from: V3, to: V3): void;
  /** (b) A turn about the line from the sphere's centre to the camera. */
  turn(axis: V3, angle: number): void;
  end(): void;
}

/** An angle wrapped into −π to π. */
function wrapped(a: number): number {
  let x = a % (2 * Math.PI);
  if (x > Math.PI) x -= 2 * Math.PI;
  if (x <= -Math.PI) x += 2 * Math.PI;
  return x;
}

/**
 * PM-01: with uFace 0 each vertex is drawn where it was built. With uFace 1
 * to 3, the relief grid's point (i, j), vertex j · uCols + i, is drawn at the
 * smooth face's point (i, j): on a cylinder of radius uShape.x at angle u and
 * height v (1), on the plane y = uShape.y at x = u and z = v (2), or on a
 * sphere of radius uShape.x at polar angle v and azimuth u (3), where
 * u = uGrid.x + i · uGrid.y and v = uGrid.z + j · uGrid.w, as smoothPoint in
 * src/preview-light.ts works it out.
 */
const VERTEX = `#version 300 es
in vec3 aPos;
in vec3 aCol;
uniform mat4 uMvp;
uniform int uFace;
uniform int uCols;
uniform vec4 uGrid;
uniform vec2 uShape;
out vec3 vCol;
void main() {
  vec3 p = aPos;
  if (uFace != 0) {
    float u = uGrid.x + float(gl_VertexID % uCols) * uGrid.y;
    float v = uGrid.z + float(gl_VertexID / uCols) * uGrid.w;
    if (uFace == 1) p = vec3(uShape.x * sin(u), -uShape.x * cos(u), v);
    else if (uFace == 2) p = vec3(u, uShape.y, v);
    else p = uShape.x * vec3(sin(v) * sin(u), -sin(v) * cos(u), cos(v));
  }
  vCol = aCol;
  gl_Position = uMvp * vec4(p, 1.0);
}`;

/** PM-01: the shader's number for each kind of smooth face. */
const FACE_KIND = { cylinder: 1, plane: 2, sphere: 3 } as const;

/** PM-02: half a turn about the axis, x = y = 0. */
const HALF_TURN = new Float32Array([-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** What the view draws of a preview, besides its vertices and triangles (PM-01, PM-02). */
export interface MeshShape {
  positions: Float32Array;
  indices: Uint32Array;
  largest: number;
  smooth?: Omit<SmoothFace, 'normals'> & { normals?: Float32Array };
  halfTurn?: { first: number; count: number };
}

const FRAGMENT = `#version 300 es
precision mediump float;
in vec3 vCol;
uniform int uSolid;
uniform vec3 uTint;
out vec4 outColour;
void main() { outColour = vec4(uSolid == 1 ? uTint : vCol, 1.0); }`;

function perspective(fovYDeg: number, aspect: number, near: number, far: number): M4 {
  const f = 1 / Math.tan((fovYDeg * Math.PI) / 360);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

/** The view matrix of a camera at `eye` whose right, up and backward directions are x, y and z. */
function viewMatrix(eye: V3, x: V3, y: V3, z: V3): M4 {
  const m = new Float32Array(16);
  m.set([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
  return m;
}

/** A camera: its position, and its right (x), up (y) and backward (z) directions. */
export interface CameraBasis {
  eye: V3;
  x: V3;
  y: V3;
  z: V3;
}

/**
 * PV-41, DM-100: the camera `distance` from `target`, at `azimuth` round the
 * vertical axis and `elevation` above the horizontal, in radians. Its right
 * is the horizontal direction square to the azimuth, so the picture's top
 * turns smoothly all the way to straight below and straight above: at either
 * pole it neither flips nor spins, its top staying the horizontal direction it
 * had on the way there.
 */
export function cameraBasis(target: V3, distance: number, azimuth: number, elevation: number): CameraBasis {
  const ce = Math.cos(elevation), se = Math.sin(elevation), ca = Math.cos(azimuth), sa = Math.sin(azimuth);
  const z: V3 = [ce * ca, ce * sa, se];
  const eye: V3 = [target[0] + distance * z[0], target[1] + distance * z[1], target[2] + distance * z[2]];
  const x: V3 = [-sa, ca, 0];
  return { eye, x, y: cross(z, x), z };
}

/**
 * PV-41, DM-99: the azimuth and elevation of a view button. Front faces the
 * shape's front, and Side is a quarter turn round from it. Below is 45° under
 * the Front view, except where `straightBelow` (the dome): there it looks
 * straight up the axis from under the lowest point, with the front (−Y) at the
 * top of the picture and +X on the right, the Front view turned straight down.
 */
export function viewAngles(name: ViewName, front: V3, straightBelow = false): { azimuth: number; elevation: number } {
  const az = Math.atan2(front[1], front[0]);
  const below = straightBelow ? -Math.PI / 2 : -Math.PI / 4;
  return { azimuth: name === 'side' ? az + Math.PI / 2 : az, elevation: name === 'below' ? below : 0 };
}

/** DM-100: a mouse turn of `dy` pixels up or down, which reaches straight below and straight above and goes no further. */
export function turnedElevation(elevation: number, dy: number): number {
  return Math.max(-Math.PI / 2, Math.min(Math.PI / 2, elevation + dy * 0.01));
}

function multiply(a: M4, b: M4): M4 {
  const m = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    m[c * 4 + r] = s;
  }
  return m;
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function norm(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** A unit sphere for the lamp (PV-35), scaled to 10 mm across when drawn. */
function sphere(): { positions: Float32Array; indices: Uint32Array } {
  const pos: number[] = [];
  const idx: number[] = [];
  const rings = 12, segs = 24;
  for (let r = 0; r <= rings; r++) {
    const th = (Math.PI * r) / rings;
    for (let s = 0; s <= segs; s++) {
      const ph = (2 * Math.PI * s) / segs;
      pos.push(Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th));
    }
  }
  for (let r = 0; r < rings; r++) for (let s = 0; s < segs; s++) {
    const a = r * (segs + 1) + s, b = a + segs + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

export type ViewName = 'front' | 'side' | 'below';

/** A colour set's name (ColourSets). */
type SetName = 'main' | 'smooth' | 'turned' | 'turnedSmooth';

/** The mesh the view holds: one vertex array for each colour set it draws, sharing the points and the triangles. */
interface DrawnMesh {
  buffers: WebGLBuffer[];
  arrays: WebGLVertexArrayObject[];
  vao: Partial<Record<SetName, WebGLVertexArrayObject>>;
  colour: Partial<Record<SetName, WebGLBuffer>>;
  count: number;
  smooth: MeshShape['smooth'] | null;
  halfTurn: MeshShape['halfTurn'] | null;
  /** PM-04: whether its first drawing has been checked for the context running out of memory. */
  drawn: boolean;
}

/** GM-02: how long the view waits for the browser to give a lost drawing context back, in milliseconds. */
export const CONTEXT_WAIT_MS = 5000;

/** GM-02's sentence, shown in the view when no new drawing context can be had. */
export const VIEW_STOPPED = 'The 3D view stopped because the graphics card ran out of memory. Reload the page to bring it back; save a project first to keep your settings.';

/** What the view needs of the page round it: a new canvas (GM-02), a timer, and word of its canvas's size. The tests give their own. */
export interface ViewEnvironment {
  newCanvas(): HTMLCanvasElement;
  /** Calls `fn` after `ms`; returns what cancels it. */
  after(ms: number, fn: () => void): () => void;
  /** Calls `fn` when the canvas changes size; returns what stops it. */
  watchSize(canvas: HTMLCanvasElement, fn: () => void): () => void;
}

const BROWSER: ViewEnvironment = {
  newCanvas: () => document.createElement('canvas'),
  after: (ms, fn) => {
    const id = window.setTimeout(fn, ms);
    return () => window.clearTimeout(id);
  },
  watchSize: (canvas, fn) => {
    const observer = new ResizeObserver(fn);
    observer.observe(canvas);
    return () => observer.disconnect();
  },
};

/** The canvas's attributes a new canvas takes in its place (GM-02). */
const CANVAS_ATTRIBUTES = ['aria-label', 'role', 'tabindex', 'title'];

export class PreviewView {
  private gl: WebGL2RenderingContext;
  private canvas: HTMLCanvasElement;
  private program!: WebGLProgram;
  private mesh: DrawnMesh | null = null;
  /** GM-02: told when the browser gave no new context either; the view then draws nothing. */
  onStopped: (() => void) | null = null;
  /** GT-04's test hook: after a loss, no new context can be had. */
  testNoNewContext = false;
  /** GM-02: no context could be had; nothing more is drawn. */
  private stopped = false;
  /** GM-02: cancels the wait for a lost context, while one runs. */
  private cancelWait: (() => void) | null = null;
  private stopWatching: (() => void) | null = null;
  /** PP-05: told when the browser takes the drawing context away, and when it gives it back and the view is set up again. */
  onContextLost: (() => void) | null = null;
  onContextRestored: (() => void) | null = null;
  /** PM-04: told, after the call that found it, when the drawing context reports that it is out of memory; the view then holds no mesh. */
  onOutOfMemory: (() => void) | null = null;
  /** PX-05's test hook: the next mesh handed to the view reports that the context is out of memory. */
  testOutOfMemory = false;
  private readonly lampMesh = { vao: null as WebGLVertexArrayObject | null, count: 0 };
  private lamp: V3 | null = null;
  private background: V3 = [32, 32, 32];
  private target: V3 = [0, 0, 0];
  private azimuth = -Math.PI / 2;
  private elevation = 0;
  private distance = 300;
  private largest = 100;
  /** DM-93: the dome's sphere, of radius R about its centre; null for the other shapes. */
  private sphereShape: { centre: V3; radius: number } | null = null;
  private photoDrag: PhotoDrag | null = null;

  constructor(canvas: HTMLCanvasElement, private readonly env: ViewEnvironment = BROWSER) {
    const gl = canvas.getContext('webgl2', { antialias: true });
    if (!gl) throw new Error('This browser has no WebGL 2, so the 3D preview cannot be shown.');
    this.canvas = canvas;
    this.gl = gl;
    this.attach();
  }

  /**
   * Sets the view up in its canvas: the shaders and the lamp, the mouse, the
   * canvas's size, and what follows the loss of its context. PP-05: a lost
   * context is asked back; when it comes back, the shaders and the lamp are
   * made again, and the owner gives the mesh again. GM-02: one not given back
   * within 5 s is replaced, with its canvas.
   */
  private attach(): void {
    const canvas = this.canvas;
    this.setUp();
    this.mouse();
    this.stopWatching?.();
    this.stopWatching = this.env.watchSize(canvas, () => this.render());
    canvas.addEventListener('webglcontextlost', (event) => {
      if (canvas !== this.canvas) return; // a canvas already replaced
      event.preventDefault();
      this.cancelWait?.();
      this.cancelWait = this.env.after(CONTEXT_WAIT_MS, () => this.replaceCanvas());
      this.onContextLost?.();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      if (canvas !== this.canvas) return;
      this.cancelWait?.();
      this.cancelWait = null;
      this.mesh = null; // the context's buffers went with it
      this.setUp();
      this.render();
      this.onContextRestored?.();
    });
  }

  /**
   * GM-02: the browser did not give the context back. A new canvas takes the
   * old one's place, with its id, classes and name, and a new context in it;
   * the owner builds the preview again, as when a context comes back (PP-05).
   * With no new context to be had, the view stops, and the owner is told.
   */
  private replaceCanvas(): void {
    this.cancelWait = null;
    const old = this.canvas;
    const canvas = this.env.newCanvas();
    canvas.id = old.id;
    canvas.className = old.className;
    for (const name of CANVAS_ATTRIBUTES) {
      const value = old.getAttribute(name);
      if (value !== null) canvas.setAttribute(name, value);
    }
    old.replaceWith(canvas);
    this.canvas = canvas;
    this.mesh = null; // its buffers went with the old context
    const gl = this.testNoNewContext ? null : canvas.getContext('webgl2', { antialias: true });
    if (!gl) {
      this.stopped = true;
      this.stopWatching?.();
      this.stopWatching = null;
      this.onStopped?.();
      return;
    }
    this.gl = gl;
    this.attach();
    this.render();
    this.onContextRestored?.();
  }

  /** The shaders and the lamp's sphere, made when the view starts and again when a lost context comes back. */
  private setUp(): void {
    const gl = this.gl;
    const compile = (type: number, source: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, source);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? 'shader error');
      return sh;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.bindAttribLocation(program, 0, 'aPos');
    gl.bindAttribLocation(program, 1, 'aCol');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link error');
    this.program = program;

    const s = sphere();
    this.lampMesh.vao = this.upload(s.positions, null, s.indices).vao;
    this.lampMesh.count = s.indices.length;
  }

  private upload(positions: Float32Array, colours: Uint8Array | null, indices: Uint32Array): { vao: WebGLVertexArrayObject; colour: WebGLBuffer | null } {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const pb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    let cb: WebGLBuffer | null = null;
    if (colours) {
      cb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, cb);
      gl.bufferData(gl.ARRAY_BUFFER, colours, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.UNSIGNED_BYTE, true, 0, 0);
    }
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, colour: cb };
  }

  /**
   * Hands the view a preview's mesh and its colours, in place of the one it
   * held, whose buffers are freed. The points and the triangles are given
   * once; each colour set has its own colours (PM-01, PM-02). PM-04: if the
   * context reports that it is out of memory, the view holds no mesh, and
   * onOutOfMemory is told. Returns whether the mesh was taken.
   */
  setMesh(shape: MeshShape, colours: ColourSets): boolean {
    // GM-01: every buffer and vertex array of the mesh held goes, before the new one is handed over.
    this.dropMesh();
    if (this.stopped) return false; // GM-02
    const gl = this.gl;
    const buffers: WebGLBuffer[] = [];
    const arrays: WebGLVertexArrayObject[] = [];
    const buffer = (target: number, data: ArrayBufferView, usage: number) => {
      const b = gl.createBuffer()!;
      buffers.push(b);
      gl.bindBuffer(target, b);
      gl.bufferData(target, data, usage);
      return b;
    };
    gl.bindVertexArray(null);
    const pb = buffer(gl.ARRAY_BUFFER, shape.positions, gl.STATIC_DRAW);
    const ib = buffer(gl.ELEMENT_ARRAY_BUFFER, shape.indices, gl.STATIC_DRAW);
    const mesh: DrawnMesh = { buffers, arrays, vao: {}, colour: {}, count: shape.indices.length, smooth: shape.smooth ?? null, halfTurn: shape.halfTurn ?? null, drawn: false };
    for (const name of ['main', 'smooth', 'turned', 'turnedSmooth'] as const) {
      const data = colours[name];
      if (!data) continue;
      const cb = buffer(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      const vao = gl.createVertexArray()!;
      arrays.push(vao);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, pb);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, cb);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.bindVertexArray(null);
      mesh.vao[name] = vao;
      mesh.colour[name] = cb;
    }
    this.mesh = mesh;
    this.largest = shape.largest;
    const outOfMemory = gl.getError() === gl.OUT_OF_MEMORY || this.testOutOfMemory;
    this.testOutOfMemory = false; // PX-05: the first mesh only
    if (outOfMemory) this.outOfMemory();
    return !outOfMemory;
  }

  /** PM-04: the context is out of memory: the mesh goes, and the owner is told once this call has returned. */
  private outOfMemory(): void {
    this.dropMesh();
    queueMicrotask(() => this.onOutOfMemory?.());
  }

  /**
   * GM-01: frees every buffer and vertex array of the mesh held, at once:
   * points, triangles and each colour set's (PM-01, PM-02). The context then
   * holds no mesh but the lamp's sphere, and nothing is left to the garbage
   * collector, which cannot see a buffer's size.
   */
  private dropMesh(): void {
    const mesh = this.mesh;
    if (!mesh) return;
    this.mesh = null;
    for (const a of mesh.arrays) this.gl.deleteVertexArray(a);
    for (const b of mesh.buffers) this.gl.deleteBuffer(b);
  }

  /** No mesh, as before the first photo: only the background is drawn. */
  clearMesh(): void {
    this.dropMesh();
    this.render();
  }

  /** New colours for the mesh held, set by set (a lighting change, PV-10). */
  setColours(colours: ColourSets): void {
    const mesh = this.mesh;
    if (!mesh) return;
    const gl = this.gl;
    for (const name of ['main', 'smooth', 'turned', 'turnedSmooth'] as const) {
      const buffer = mesh.colour[name], data = colours[name];
      if (!buffer || !data) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    }
  }

  setLamp(position: V3 | null): void {
    this.lamp = position;
  }

  setBackground(rgb: V3): void {
    this.background = rgb;
  }

  /**
   * PV-41: Front, Side or Below, looking at `target`. The camera starts 2.5
   * times the largest size away; the view buttons keep the zoom, and Reset view
   * (UI-11) goes back to that starting distance. `straightBelow`: the dome's
   * Below view looks straight up (DM-99).
   */
  setView(name: ViewName, target: V3, front: V3, resetDistance = false, straightBelow = false): void {
    this.target = target;
    const angles = viewAngles(name, front, straightBelow);
    this.azimuth = angles.azimuth;
    this.elevation = angles.elevation;
    if (resetDistance) this.distance = 2.5 * this.largest;
    this.render();
  }

  /** DM-93: the dome's sphere, which a drag can move the photo round, or null. */
  setSphere(sphere: { centre: V3; radius: number } | null): void {
    this.sphereShape = sphere;
  }

  setPhotoDrag(drag: PhotoDrag): void {
    this.photoDrag = drag;
  }

  /** The camera: its position and its right, up and backward directions (the view matrix's rows). */
  private camera(): CameraBasis {
    return cameraBasis(this.target, this.distance, this.azimuth, this.elevation);
  }

  /** The line from the camera through the pointer, as drawn: its start and unit direction. */
  private ray(clientX: number, clientY: number): { o: V3; d: V3 } {
    const rect = this.canvas.getBoundingClientRect();
    const nx = (2 * (clientX - rect.left)) / rect.width - 1;
    const ny = 1 - (2 * (clientY - rect.top)) / rect.height;
    const { eye, x, y, z } = this.camera();
    const t = Math.tan((FIELD_OF_VIEW * Math.PI) / 360);
    const a = nx * t * (rect.width / rect.height), b = ny * t;
    return { o: eye, d: norm([x[0] * a + y[0] * b - z[0], x[1] * a + y[1] * b - z[1], x[2] * a + y[2] * b - z[2]]) };
  }

  /**
   * DM-93: the point of the sphere under the pointer, as a direction from its
   * centre: where the line from the camera through the pointer first meets the
   * sphere; off the sphere, the nearest point of its outline as drawn, where a
   * line from the camera grazes it on the pointer's side. Null with no sphere.
   */
  sphereUnder(clientX: number, clientY: number): { dir: V3; on: boolean } | null {
    const sphere = this.sphereShape;
    if (!sphere) return null;
    const { o, d } = this.ray(clientX, clientY);
    const C = sphere.centre, R = sphere.radius;
    const oc: V3 = [o[0] - C[0], o[1] - C[1], o[2] - C[2]];
    const b = dot(d, oc);
    const c = dot(oc, oc) - R * R;
    const disc = b * b - c;
    const at = (t: number): V3 => norm([oc[0] + t * d[0], oc[1] + t * d[1], oc[2] + t * d[2]]);
    if (c <= 0) return { dir: at(-b + Math.sqrt(Math.max(0, disc))), on: true }; // the camera inside the sphere: every line meets it ahead
    if (disc >= 0 && -b - Math.sqrt(disc) > 0) return { dir: at(-b - Math.sqrt(disc)), on: true };
    // The outline: the circle where lines from the camera graze the sphere, at angle asin(R / L) from the line to its centre.
    const L = Math.hypot(oc[0], oc[1], oc[2]);
    const w: V3 = [-oc[0] / L, -oc[1] / L, -oc[2] / L];
    const along = dot(d, w);
    let e: V3 = [d[0] - along * w[0], d[1] - along * w[1], d[2] - along * w[2]];
    if (Math.hypot(e[0], e[1], e[2]) < 1e-12) e = this.camera().x;
    e = norm(e);
    const sin = R / L, cos = Math.sqrt(1 - sin * sin);
    const graze: V3 = [cos * w[0] + sin * e[0], cos * w[1] + sin * e[1], cos * w[2] + sin * e[2]];
    const reach = L * cos;
    return { dir: norm([oc[0] + reach * graze[0], oc[1] + reach * graze[1], oc[2] + reach * graze[2]]), on: false };
  }

  /** DM-93 (b): the line from the sphere's centre to the camera. */
  private sightLine(): V3 {
    const C = this.sphereShape?.centre ?? this.target;
    const { eye } = this.camera();
    return norm([eye[0] - C[0], eye[1] - C[1], eye[2] - C[2]]);
  }

  /** DM-93 (b): the pointer's angle about the sphere's centre as drawn, anticlockwise on the screen, in radians. */
  private angleAboutCentre(clientX: number, clientY: number): number {
    const C = this.sphereShape?.centre ?? this.target;
    const { eye, x, y, z } = this.camera();
    const v: V3 = [C[0] - eye[0], C[1] - eye[1], C[2] - eye[2]];
    const depth = -dot(v, z);
    const t = Math.tan((FIELD_OF_VIEW * Math.PI) / 360);
    const rect = this.canvas.getBoundingClientRect();
    const nx = dot(v, x) / depth / (t * (rect.width / rect.height)), ny = dot(v, y) / depth / t;
    const cx = rect.left + ((nx + 1) / 2) * rect.width, cy = rect.top + ((1 - ny) / 2) * rect.height;
    return Math.atan2(cy - clientY, clientX - cx);
  }

  private mouse(): void {
    type At = { x: number; y: number };
    /** A drag that turns the view (PV-41), or one that moves the dome's photo (DM-93), with its pointers. */
    let gesture:
      | { kind: 'view'; id: number; at: At }
      | { kind: 'photo'; points: Map<number, At>; last: V3; angle: number }
      | null = null;
    /** DM-93 (b): two fingers turn the photo by the turn of the line between them, anticlockwise on the screen. */
    const lineAngle = (points: Map<number, At>) => {
      const [a, b] = [...points.values()];
      return Math.atan2(a.y - b.y, b.x - a.x);
    };
    const end = (e: PointerEvent) => {
      if (!gesture) return;
      if (gesture.kind === 'view') {
        if (e.pointerId === gesture.id) gesture = null;
        return;
      }
      if (!gesture.points.delete(e.pointerId)) return;
      if (gesture.points.size === 0) {
        gesture = null;
        this.photoDrag?.end();
        return;
      }
      // One finger left of two: it carries on moving the photo from where it is.
      const [at] = [...gesture.points.values()];
      gesture.last = this.sphereUnder(at.x, at.y)?.dir ?? gesture.last;
      gesture.angle = this.angleAboutCentre(at.x, at.y);
    };
    this.canvas.addEventListener('pointerdown', (e) => {
      const at = { x: e.clientX, y: e.clientY };
      if (gesture?.kind === 'photo' && gesture.points.size === 1 && e.pointerType === 'touch') {
        gesture.points.set(e.pointerId, at); // a second finger: the two turn the photo (DM-93 b)
        gesture.angle = lineAngle(gesture.points);
        this.canvas.setPointerCapture(e.pointerId);
        return;
      }
      if (gesture) return;
      const hit = e.button === 0 && this.photoDrag?.enabled() ? this.sphereUnder(at.x, at.y) : null;
      if (hit?.on) {
        gesture = { kind: 'photo', points: new Map([[e.pointerId, at]]), last: hit.dir, angle: this.angleAboutCentre(at.x, at.y) };
        this.photoDrag!.start();
      } else {
        gesture = { kind: 'view', id: e.pointerId, at };
      }
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const at = { x: e.clientX, y: e.clientY };
      if (!gesture) {
        // Over the sphere, with Move photo pressed, the pointer shows that a drag moves the photo.
        const over = this.photoDrag?.enabled() && this.sphereUnder(at.x, at.y)?.on;
        this.canvas.style.cursor = over ? 'move' : '';
        return;
      }
      if (gesture.kind === 'view') {
        if (e.pointerId !== gesture.id) return;
        this.azimuth -= (at.x - gesture.at.x) * 0.01;
        this.elevation = turnedElevation(this.elevation, at.y - gesture.at.y);
        gesture.at = at;
        this.render();
        return;
      }
      if (!gesture.points.has(e.pointerId)) return;
      gesture.points.set(e.pointerId, at);
      if (gesture.points.size >= 2) {
        const angle = lineAngle(gesture.points);
        this.photoDrag?.turn(this.sightLine(), wrapped(angle - gesture.angle));
        gesture.angle = angle;
        return;
      }
      const hit = this.sphereUnder(at.x, at.y);
      const angle = this.angleAboutCentre(at.x, at.y);
      if (e.shiftKey) this.photoDrag?.turn(this.sightLine(), wrapped(angle - gesture.angle)); // DM-93 (b)
      else if (hit) this.photoDrag?.move(gesture.last, hit.dir); // DM-93 (a)
      if (hit) gesture.last = hit.dir;
      gesture.angle = angle;
    });
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
    this.canvas.addEventListener('lostpointercapture', end);
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.distance = Math.max(this.largest * 0.3, Math.min(this.largest * 10, this.distance * Math.exp(e.deltaY * 0.001)));
        this.render();
      },
      { passive: false },
    );
  }

  render(): void {
    const gl = this.gl;
    // PP-05: nothing to draw into until the context comes back; GM-02: nor once the view has stopped.
    if (this.stopped || gl.isContextLost()) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    const [r, g, b] = this.background;
    gl.clearColor(r / 255, g / 255, b / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE); // both faces of the wall are drawn (PV-08)
    const mesh = this.mesh;
    if (!mesh) return;
    const { eye, x, y, z } = this.camera();
    const projection = perspective(FIELD_OF_VIEW, w / h, this.distance / 100, this.distance * 10);
    const view = viewMatrix(eye, x, y, z);
    const mvp = multiply(projection, view);
    gl.useProgram(this.program);
    const at = (name: string) => gl.getUniformLocation(this.program, name);
    const uMvp = at('uMvp');
    const uSolid = at('uSolid');
    const uTint = at('uTint');
    const uFace = at('uFace');
    gl.uniform1i(uSolid, 0);
    const draw = (set: SetName, first: number, count: number) => {
      const vao = mesh.vao[set];
      if (!vao) return;
      gl.bindVertexArray(vao);
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 4 * first);
    };
    // PM-01: the relief grid's triangles again, each point moved to the smooth face in the shader.
    const smooth = mesh.smooth;
    const drawSmooth = (set: SetName) => {
      if (!smooth) return;
      gl.uniform1i(uFace, FACE_KIND[smooth.kind]);
      gl.uniform1i(at('uCols'), smooth.cols);
      gl.uniform4f(at('uGrid'), smooth.u0, smooth.du, smooth.v0, smooth.dv);
      gl.uniform2f(at('uShape'), smooth.r, smooth.y);
      draw(set, smooth.first, smooth.count);
      gl.uniform1i(uFace, 0);
    };
    gl.uniform1i(uFace, 0);
    gl.uniformMatrix4fv(uMvp, false, mvp);
    draw('main', 0, mesh.count);
    drawSmooth('smooth');
    if (mesh.halfTurn) {
      // PM-02: the half wall, its rims and its smooth face again, turned half a turn about the axis.
      gl.uniformMatrix4fv(uMvp, false, multiply(mvp, HALF_TURN));
      draw('turned', mesh.halfTurn.first, mesh.halfTurn.count);
      drawSmooth('turnedSmooth');
      gl.uniformMatrix4fv(uMvp, false, mvp);
    }
    if (this.lamp) {
      // PV-35: a white sphere 10 mm across where the lamp can be seen.
      const model = new Float32Array([5, 0, 0, 0, 0, 5, 0, 0, 0, 0, 5, 0, this.lamp[0], this.lamp[1], this.lamp[2], 1]);
      gl.uniformMatrix4fv(uMvp, false, multiply(mvp, model));
      gl.uniform1i(uSolid, 1);
      gl.uniform3f(uTint, 1, 1, 1);
      gl.bindVertexArray(this.lampMesh.vao);
      gl.drawElements(gl.TRIANGLES, this.lampMesh.count, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(null);
    // PM-04: the first drawing of a mesh is checked for the context running out of memory.
    if (!mesh.drawn) {
      mesh.drawn = true;
      if (gl.getError() === gl.OUT_OF_MEMORY) this.outOfMemory();
    }
  }
}
