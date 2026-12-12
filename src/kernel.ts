// The parts kernel: manifold-3d 3.2.1 (P09; listed in vendor/PACKAGES.md).
// It is loaded at run time by a path relative to this file: in Node from its
// installed package in node_modules, and in a browser worker from the site's
// kernel/ folder (SR-28), where the kernel finds its WebAssembly beside
// itself. Only the calls used here are declared. The kernel's mesh positions
// are 32-bit floats.

import type { Mesh } from './mesh.js';

type Vec2 = [number, number];
type Vec3 = [number, number, number];

interface KernelMesh {
  numProp: number;
  vertProperties: Float32Array;
  triVerts: Uint32Array;
}

interface KernelSolid {
  getMesh(): KernelMesh;
  status(): string;
  translate(v: Vec3): KernelSolid;
  delete(): void;
}

interface KernelTop {
  Manifold: {
    new (mesh: KernelMesh): KernelSolid;
    cube(size: Vec3, center?: boolean): KernelSolid;
    extrude(polygons: Vec2[][], height: number): KernelSolid;
    union(solids: KernelSolid[]): KernelSolid;
  };
  Mesh: new (options: { numProp: number; vertProperties: Float32Array; triVerts: Uint32Array }) => KernelMesh;
  setup(): void;
  /** The kernel's memory as bytes (the glue's Module.HEAPU8): its length is the memory's size. */
  HEAPU8?: Uint8Array;
}

let loading: Promise<KernelTop> | null = null;

/** Whether this runs in Node, where the kernel is the installed package, rather than in a browser. */
const inNode = (): boolean => typeof (globalThis as { process?: { versions?: { node?: unknown } } }).process?.versions?.node === 'string';

/**
 * SR-28: the kernel's script, relative to this file (build/src/kernel.js):
 * in Node the installed package, as always; in a browser the site's kernel/,
 * since no file of the site lies under a folder named node_modules.
 */
export function kernelUrl(base: string = import.meta.url, node: boolean = inNode()): URL {
  return new URL(node ? '../../node_modules/manifold-3d/manifold.js' : '../../kernel/manifold.js', base);
}

/** Loads and sets up the kernel once. */
export function loadKernel(): Promise<KernelTop> {
  loading ??= (async () => {
    const url = kernelUrl();
    const module = (await import(url.href)) as { default: () => Promise<KernelTop> };
    const top = await module.default();
    top.setup();
    return top;
  })();
  return loading;
}

/**
 * Makes the next union load a fresh kernel. The random-settings jobs start
 * each with one (WR-60): the kernel's memory grows and never shrinks, so a
 * large union can end differently after another in the same kernel.
 */
export function freshKernel(): void {
  loading = null;
}

/** A part handed to the kernel. */
export type Part =
  | { kind: 'mesh'; mesh: Mesh }
  | { kind: 'box'; min: Vec3; max: Vec3 }
  | { kind: 'prism'; polygons: Vec2[][]; height: number };

/** The kernel rejected a part or the union, by its own report; the kernel itself is still sound. */
export class KernelRejected extends Error {}

/** WR-32: the kernel ran out of memory. Its message says so, as `outOfMemory` (limits.ts) looks for. */
export class KernelOutOfMemory extends Error {}

/** The most memory the kernel can have: 4 GB less one 64 KB page, its 32-bit heap's ceiling (the glue's getHeapMax). */
export const KERNEL_MEMORY_MAX = 4_294_901_760;

/**
 * WR-32: whether a failure inside the kernel is the kernel running out of
 * memory. That is a WebAssembly trap with the kernel's memory past half its
 * ceiling. The kernel does not check every allocation it makes: one it cannot
 * make shows only as the trap that follows, a memory access or a table index
 * out of bounds, and nothing outside the kernel sees the allocation fail. The
 * random-settings runs met both traps, each with the memory at 3.4 to 4.0 GB.
 * Past half the ceiling, an array as large as what the kernel holds may not
 * fit. A trap with less memory in use is reported as it is.
 */
export function kernelOutOfMemory(error: unknown, memoryBytes: number): boolean {
  return error instanceof WebAssembly.RuntimeError && memoryBytes > KERNEL_MEMORY_MAX / 2;
}

/** KC-01: points closer together than this, in mm, are one point. */
export const MERGE_DISTANCE = 1e-6;

export interface CleanedResult {
  mesh: Mesh;
  /** Points merged into an earlier one. */
  merged: number;
  /** Triangles dropped for having fewer than three distinct points. */
  dropped: number;
  /** KC-05: caps dropped, each with its neighbour split in two. */
  caps: number;
}

/** KC-05: a cap is a triangle whose area is under 10⁻¹² mm², by the same sum as M-41's area check. */
function isCap(p: Float64Array, idx: Uint32Array, t: number): boolean {
  const a = 3 * idx[3 * t], b = 3 * idx[3 * t + 1], c = 3 * idx[3 * t + 2];
  const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
  const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const limit = 2e-12; // the cross product's length is twice the area
  return nx * nx + ny * ny + nz * nz < limit * limit;
}

/**
 * KC-05: drops each cap, the first in triangle order each round, and splits
 * its neighbour across its longest edge at the cap's third point. Written so
 * that the shared edge runs from a to b, the neighbour (a, b, c) becomes
 * (a, P, c) followed by (P, b, c), in the neighbour's place. A cap with no
 * such neighbour is left for the validator (KC-03).
 */
function splitCaps(p: Float64Array, indices: Uint32Array): { indices: Uint32Array; caps: number } {
  let tri = indices;
  let caps = 0;
  const rounds = tri.length / 3;
  for (let round = 0; round < rounds; round++) {
    const nT = tri.length / 3;
    let cap = -1;
    for (let t = 0; t < nT && cap < 0; t++) if (isCap(p, tri, t)) cap = t;
    if (cap < 0) break;
    const v = [tri[3 * cap], tri[3 * cap + 1], tri[3 * cap + 2]];
    const len2 = (i: number, j: number) => (p[3 * i] - p[3 * j]) ** 2 + (p[3 * i + 1] - p[3 * j + 1]) ** 2 + (p[3 * i + 2] - p[3 * j + 2]) ** 2;
    let k = 0;
    for (let e = 1; e < 3; e++) if (len2(v[e], v[(e + 1) % 3]) > len2(v[k], v[(k + 1) % 3])) k = e;
    const from = v[k], to = v[(k + 1) % 3], point = v[(k + 2) % 3];
    // The neighbour holds the longest edge the other way, from `to` to `from`.
    let nb = -1, rot = 0;
    for (let t = 0; t < nT && nb < 0; t++) {
      if (t === cap) continue;
      for (let r = 0; r < 3; r++) {
        if (tri[3 * t + r] === to && tri[3 * t + ((r + 1) % 3)] === from) {
          nb = t;
          rot = r;
          break;
        }
      }
    }
    if (nb < 0) break;
    const a = tri[3 * nb + rot], b = tri[3 * nb + ((rot + 1) % 3)], c = tri[3 * nb + ((rot + 2) % 3)];
    const out = new Uint32Array(tri.length); // one dropped, one split in two: the count stays the same
    let o = 0;
    for (let t = 0; t < nT; t++) {
      if (t === cap) continue;
      if (t === nb) {
        out.set([a, point, c, point, b, c], o);
        o += 6;
        continue;
      }
      out[o++] = tri[3 * t];
      out[o++] = tri[3 * t + 1];
      out[o++] = tri[3 * t + 2];
    }
    tri = out;
    caps++;
  }
  return { indices: tri, caps };
}

/**
 * KC-01 and KC-05: cleans a result of the kernel before the validator runs.
 * Points closer together than 1e-6 mm are merged into the one that comes
 * first in the kernel's order; triangles left with fewer than three distinct
 * points are then dropped; then caps are dropped and their neighbours split
 * (KC-05). What remains keeps the kernel's order. A result with nothing to
 * clean comes back as the same arrays, so its files do not change (KT-03). A
 * point within reach of two merged groups joins the group whose first point
 * comes first.
 */
export function cleanKernelResult(mesh: Mesh): CleanedResult {
  const merged = mergeClosePoints(mesh);
  const split = splitCaps(merged.mesh.positions, merged.mesh.indices);
  if (split.caps === 0) return { ...merged, caps: 0 };
  return { mesh: { positions: merged.mesh.positions, indices: split.indices }, merged: merged.merged, dropped: merged.dropped, caps: split.caps };
}

/** KC-01: the merge of close points and the drop of collapsed triangles. */
function mergeClosePoints(mesh: Mesh): { mesh: Mesh; merged: number; dropped: number } {
  const p = mesh.positions;
  const n = p.length / 3;
  const d = MERGE_DISTANCE;
  const d2 = d * d;
  // A grid of cells twice the merge distance: a point's neighbours lie in at most two cells along each axis.
  const h = 2 * d;
  let size = 1;
  while (size < 2 * n) size <<= 1;
  const mask = size - 1;
  const keyX = new Int32Array(size), keyY = new Int32Array(size), keyZ = new Int32Array(size);
  const head = new Int32Array(size).fill(-1);
  const next = new Int32Array(n);
  const rep = new Int32Array(n);
  const slotOf = (cx: number, cy: number, cz: number, insert: boolean): number => {
    let slot = (Math.imul(cx, 0x8da6b343) ^ Math.imul(cy, 0xd8163841) ^ Math.imul(cz, 0xcb1ab31f)) & mask;
    for (;;) {
      if (head[slot] < 0) {
        if (!insert) return -1;
        keyX[slot] = cx;
        keyY[slot] = cy;
        keyZ[slot] = cz;
        return slot;
      }
      if (keyX[slot] === cx && keyY[slot] === cy && keyZ[slot] === cz) return slot;
      slot = (slot + 1) & mask;
    }
  };
  let merged = 0;
  for (let i = 0; i < n; i++) {
    const x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
    let best = -1;
    const x1 = Math.floor((x + d) / h), y1 = Math.floor((y + d) / h), z1 = Math.floor((z + d) / h);
    for (let cx = Math.floor((x - d) / h); cx <= x1; cx++) {
      for (let cy = Math.floor((y - d) / h); cy <= y1; cy++) {
        for (let cz = Math.floor((z - d) / h); cz <= z1; cz++) {
          const slot = slotOf(cx, cy, cz, false);
          if (slot < 0) continue;
          for (let j = head[slot]; j >= 0; j = next[j]) {
            const dx = p[3 * j] - x, dy = p[3 * j + 1] - y, dz = p[3 * j + 2] - z;
            if (dx * dx + dy * dy + dz * dz < d2 && (best < 0 || rep[j] < best)) best = rep[j];
          }
        }
      }
    }
    rep[i] = best < 0 ? i : best;
    if (best >= 0) merged++;
    const slot = slotOf(Math.floor(x / h), Math.floor(y / h), Math.floor(z / h), true);
    next[i] = head[slot];
    head[slot] = i;
  }
  const idx = mesh.indices;
  const nT = idx.length / 3;
  const distinct = (a: number, b: number, c: number) => a !== b && b !== c && a !== c;
  if (merged === 0) {
    let degenerate = false;
    for (let t = 0; t < nT && !degenerate; t++) degenerate = !distinct(idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]);
    if (!degenerate) return { mesh, merged: 0, dropped: 0 };
  }
  const newIndex = new Int32Array(n).fill(-1);
  let kept = 0;
  for (let i = 0; i < n; i++) if (rep[i] === i) newIndex[i] = kept++;
  const positions = new Float64Array(3 * kept);
  for (let i = 0; i < n; i++) {
    const k = newIndex[i];
    if (k >= 0) positions.set(p.subarray(3 * i, 3 * i + 3), 3 * k);
  }
  const indices = new Uint32Array(idx.length);
  let used = 0;
  let dropped = 0;
  for (let t = 0; t < nT; t++) {
    const a = newIndex[rep[idx[3 * t]]], b = newIndex[rep[idx[3 * t + 1]]], c = newIndex[rep[idx[3 * t + 2]]];
    if (!distinct(a, b, c)) {
      dropped++;
      continue;
    }
    indices[used++] = a;
    indices[used++] = b;
    indices[used++] = c;
  }
  return { mesh: { positions, indices: indices.slice(0, used) }, merged, dropped };
}

/** BJ-08: told when a call into the parts kernel starts, with the triangles it was given, and when it ends. */
export interface KernelCallWatch {
  start(triangles: number): void;
  end(): void;
}

let watch: KernelCallWatch | null = null;

/**
 * BJ-08, BJ-09: the page's worker reports each call into the kernel, so the
 * page can stop one that has not returned within its time limit. A call that
 * hangs cannot be stopped from inside the worker: the page ends the worker.
 */
export function watchKernelCalls(w: KernelCallWatch | null): void {
  watch = w;
}

/** The triangles a call gives the kernel: each mesh's own, and about four for each corner of a prism's outline (its sides and caps). */
export function partTriangles(parts: readonly Part[]): number {
  let n = 0;
  for (const part of parts) {
    if (part.kind === 'mesh') n += part.mesh.indices.length / 3;
    else if (part.kind === 'box') n += 12;
    else for (const polygon of part.polygons) n += 4 * polygon.length;
  }
  return n;
}

let observer: ((raw: Mesh, cleaned: CleanedResult) => void) | null = null;

/** For the tests (KT-02): sees each union's result before and after KC-01. */
export function observeKernel(fn: ((raw: Mesh, cleaned: CleanedResult) => void) | null): void {
  observer = fn;
}

/**
 * Unites the parts into one body and returns its mesh, cleaned as KC-01 says,
 * in the kernel's point and triangle order (NL-27, CY-50 as KC-01 amends
 * them). With the band join, the body is lower part A with the joined parts,
 * and the result is A′ (BJ-02). Throws if the kernel rejects a part. Any
 * other failure inside the kernel (a WebAssembly trap when it runs out of
 * memory, say) leaves that instance unusable, so the next union loads a fresh
 * one. Running out of memory is thrown as KernelOutOfMemory (WR-32). A watch,
 * if set, is told when the call starts and ends (BJ-08).
 */
export async function uniteParts(parts: Part[]): Promise<Mesh> {
  const k = await loadKernel();
  let raw: Mesh;
  watch?.start(partTriangles(parts));
  try {
    raw = uniteWith(k, parts);
  } catch (error) {
    if (error instanceof KernelRejected) throw error;
    loading = null;
    const memory = k.HEAPU8?.length ?? 0; // read so that it cannot hide the kernel's own error
    if (kernelOutOfMemory(error, memory)) {
      throw new KernelOutOfMemory(`the parts kernel ran out of memory, with ${(memory / 2 ** 30).toFixed(2)} GB of its 4 GB in use (${String(error)})`);
    }
    throw error;
  } finally {
    watch?.end();
  }
  const cleaned = cleanKernelResult(raw);
  observer?.(raw, cleaned);
  return cleaned.mesh;
}

/** Frees a kernel object; on an instance a trap has broken, that may fail too, and the first error is the one to report. */
function free(solid: KernelSolid): void {
  try {
    solid.delete();
  } catch {
    // the instance is being dropped anyway
  }
}

function uniteWith(k: KernelTop, parts: Part[]): Mesh {
  const solids: KernelSolid[] = [];
  try {
    for (const part of parts) {
      let solid: KernelSolid;
      if (part.kind === 'mesh') {
        const mesh = new k.Mesh({ numProp: 3, vertProperties: Float32Array.from(part.mesh.positions), triVerts: Uint32Array.from(part.mesh.indices) });
        solid = new k.Manifold(mesh);
      } else if (part.kind === 'box') {
        const size: Vec3 = [part.max[0] - part.min[0], part.max[1] - part.min[1], part.max[2] - part.min[2]];
        const cube = k.Manifold.cube(size);
        solid = cube.translate(part.min);
        cube.delete();
      } else {
        solid = k.Manifold.extrude(part.polygons, part.height);
      }
      solids.push(solid);
      if (solid.status() !== 'NoError') throw new KernelRejected(`the parts kernel rejected a ${part.kind} part: ${solid.status()}`);
    }
    const united = k.Manifold.union(solids);
    try {
      if (united.status() !== 'NoError') throw new KernelRejected(`the union failed: ${united.status()}`);
      const out = united.getMesh();
      const n = out.vertProperties.length / out.numProp;
      const positions = new Float64Array(3 * n);
      for (let v = 0; v < n; v++) {
        positions[3 * v] = out.vertProperties[v * out.numProp];
        positions[3 * v + 1] = out.vertProperties[v * out.numProp + 1];
        positions[3 * v + 2] = out.vertProperties[v * out.numProp + 2];
      }
      return { positions, indices: Uint32Array.from(out.triVerts) };
    } finally {
      free(united);
    }
  } finally {
    for (const s of solids) free(s);
  }
}
