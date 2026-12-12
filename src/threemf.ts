// 3MF writer (F-02, F-03). The archive holds three entries in this order:
// [Content_Types].xml, _rels/.rels and 3D/3dmodel.model. Coordinates have at
// most four decimals, no trailing zeros, and zero is written as 0. A file with
// several bodies holds one object per body and one build item per object.

import type { Mesh } from './mesh.js';
import type { ByteSink } from './sink.js';
import { ZipWriter, type ZipEntryInfo } from './zip.js';
import { Deflater } from './deflate.js';

export const CONTENT_TYPES_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
  '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
  '  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>',
  '</Types>',
  '',
].join('\n');

export const RELS_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
  '  <Relationship Id="rel0" Target="/3D/3dmodel.model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>',
  '</Relationships>',
  '',
].join('\n');

const encoder = new TextEncoder();
const ascii = (s: string) => encoder.encode(s);

const MODEL_OPEN = ascii(
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n',
);
const RESOURCES_OPEN = ascii('  <resources>\n');

/** Metadata entries written before the resources, as name and text (EX-04). */
export type Metadata = readonly (readonly [string, string])[];

function xmlEscape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function metadataBytes(metadata: Metadata): Uint8Array {
  return encoder.encode(metadata.map(([name, value]) => `  <metadata name="${xmlEscape(name)}">${xmlEscape(value)}</metadata>\n`).join(''));
}
const OBJECT_OPEN_A = ascii('    <object id="');
const OBJECT_OPEN_B = ascii('" type="model">\n      <mesh>\n        <vertices>\n');
const VERTEX_X = ascii('          <vertex x="');
const VERTEX_Y = ascii('" y="');
const VERTEX_Z = ascii('" z="');
const ELEMENT_END = ascii('"/>\n');
const VERTICES_TO_TRIANGLES = ascii('        </vertices>\n        <triangles>\n');
const TRIANGLE_V1 = ascii('          <triangle v1="');
const TRIANGLE_V2 = ascii('" v2="');
const TRIANGLE_V3 = ascii('" v3="');
const OBJECT_CLOSE = ascii('        </triangles>\n      </mesh>\n    </object>\n');
const RESOURCES_TO_BUILD = ascii('  </resources>\n  <build>\n');
const ITEM_A = ascii('    <item objectid="');
const MODEL_TAIL = ascii('  </build>\n</model>\n');

const CHUNK_BYTES = 4 * 1024 * 1024;
const MARGIN = 256; // more than one element can take

/** Builds the model XML in ASCII chunks of about 4 MiB. */
class ChunkWriter {
  private buf = new Uint8Array(CHUNK_BYTES);
  private pos = 0;
  private readonly ready: Uint8Array[] = [];

  /** Hands over finished chunks. Call after each element. */
  take(): Uint8Array[] {
    if (this.pos < CHUNK_BYTES - MARGIN) return NO_CHUNKS;
    this.ready.push(this.buf.subarray(0, this.pos));
    this.buf = new Uint8Array(CHUNK_BYTES);
    this.pos = 0;
    return this.ready.splice(0);
  }

  rest(): Uint8Array {
    const out = this.buf.subarray(0, this.pos);
    this.buf = new Uint8Array(0);
    this.pos = 0;
    return out;
  }

  bytes(b: Uint8Array): void {
    const buf = this.buf;
    let p = this.pos;
    for (let i = 0; i < b.length; i++) buf[p++] = b[i];
    this.pos = p;
  }

  /** A whole number of up to 15 digits, which may be negative. */
  int(n: number): void {
    const buf = this.buf;
    let p = this.pos;
    if (n < 0) {
      buf[p++] = 0x2d;
      n = -n;
    }
    if (n < 10) {
      buf[p++] = 0x30 + n;
      this.pos = p;
      return;
    }
    let digits = 0;
    for (let m = n; m >= 1; m = Math.floor(m / 10)) digits++;
    let q = p + digits;
    this.pos = q;
    while (q > p) {
      const next = Math.floor(n / 10);
      buf[--q] = 0x30 + (n - next * 10);
      n = next;
    }
  }

  /** F-02: at most four decimals, no trailing zeros, zero as 0. */
  coord(x: number): void {
    const n = roundCoord(x);
    if (n === 0) {
      this.buf[this.pos++] = 0x30;
      return;
    }
    const negative = n < 0;
    const a = negative ? -n : n;
    const whole = Math.floor(a / 10000);
    let frac = a - whole * 10000;
    if (negative) this.buf[this.pos++] = 0x2d;
    this.int(whole);
    if (frac === 0) return;
    const buf = this.buf;
    let p = this.pos;
    buf[p++] = 0x2e;
    let width = 4;
    while (frac % 10 === 0) {
      frac /= 10;
      width--;
    }
    for (let d = width - 1; d >= 0; d--) {
      buf[p + d] = 0x30 + (frac % 10);
      frac = Math.floor(frac / 10);
    }
    this.pos = p + width;
  }
}

const NO_CHUNKS: Uint8Array[] = [];

/** Rounds to four decimals with FP-04's rounding, as a whole number of 0.0001 mm. */
export function roundCoord(x: number): number {
  const n = Math.floor(x * 10000 + 0.5);
  if (!Number.isFinite(n) || Math.abs(n) > 1e15) throw new Error(`coordinate out of range: ${x}`);
  return n === 0 ? 0 : n; // no negative zero
}

/** The text F-02 writes for one coordinate. */
export function formatCoord(x: number): string {
  const w = new ChunkWriter();
  w.coord(x);
  return new TextDecoder().decode(w.rest());
}

/** Yields the 3D/3dmodel.model entry for one or more bodies. */
export function* modelXmlChunks(bodies: readonly Mesh[], metadata: Metadata = []): Generator<Uint8Array> {
  if (bodies.length === 0) throw new Error('a 3MF file needs at least one body');
  const w = new ChunkWriter();
  w.bytes(MODEL_OPEN);
  w.bytes(metadataBytes(metadata));
  w.bytes(RESOURCES_OPEN);
  for (let b = 0; b < bodies.length; b++) {
    const { positions: p, indices: idx } = bodies[b];
    const nPoints = p.length / 3;
    w.bytes(OBJECT_OPEN_A);
    w.int(b + 1);
    w.bytes(OBJECT_OPEN_B);
    for (let i = 0; i < p.length; i += 3) {
      w.bytes(VERTEX_X);
      w.coord(p[i]);
      w.bytes(VERTEX_Y);
      w.coord(p[i + 1]);
      w.bytes(VERTEX_Z);
      w.coord(p[i + 2]);
      w.bytes(ELEMENT_END);
      yield* w.take();
    }
    w.bytes(VERTICES_TO_TRIANGLES);
    for (let t = 0; t < idx.length; t += 3) {
      const v1 = idx[t], v2 = idx[t + 1], v3 = idx[t + 2];
      if (v1 >= nPoints || v2 >= nPoints || v3 >= nPoints) throw new Error(`body ${b + 1}: triangle ${t / 3} names a missing point`);
      w.bytes(TRIANGLE_V1);
      w.int(v1);
      w.bytes(TRIANGLE_V2);
      w.int(v2);
      w.bytes(TRIANGLE_V3);
      w.int(v3);
      w.bytes(ELEMENT_END);
      yield* w.take();
    }
    w.bytes(OBJECT_CLOSE);
  }
  w.bytes(RESOURCES_TO_BUILD);
  for (let b = 0; b < bodies.length; b++) {
    w.bytes(ITEM_A);
    w.int(b + 1);
    w.bytes(ELEMENT_END);
  }
  w.bytes(MODEL_TAIL);
  yield w.rest();
}

/** CO-70: bodies loaded as one object with named, coloured parts. */
export interface Assembly {
  /** The object's name. */
  name: string;
  /** Each body's name and its base material's display colour, #RRGGBB. */
  parts: readonly { name: string; colour: string }[];
}

const ASM_MATERIALS_OPEN = ascii('    <basematerials id="1">\n');
const ASM_BASE_A = ascii('      <base name="');
const ASM_BASE_B = ascii('" displaycolor="');
const ASM_MATERIALS_CLOSE = ascii('    </basematerials>\n');
const ASM_OBJECT_NAME = ascii('" type="model" name="');
const ASM_OBJECT_PID = ascii('" pid="1" pindex="');
const ASM_OBJECT_MESH = ascii('">\n      <mesh>\n        <vertices>\n');
const ASM_COMPONENTS_OPEN = ascii('">\n      <components>\n');
const ASM_COMPONENT_A = ascii('        <component objectid="');
const ASM_COMPONENTS_CLOSE = ascii('      </components>\n    </object>\n');

/**
 * CO-70: the model entry for an assembly. Base materials are resource 1, the
 * bodies are objects 2 onward, each with its name and material, and the last
 * object holds them all as components with no transform, so slicers load one
 * object with its parts in place. The build has one item: that object.
 */
export function* assemblyXmlChunks(bodies: readonly Mesh[], assembly: Assembly, metadata: Metadata = []): Generator<Uint8Array> {
  if (bodies.length === 0 || bodies.length !== assembly.parts.length) throw new Error('an assembly needs one part per body');
  const w = new ChunkWriter();
  w.bytes(MODEL_OPEN);
  w.bytes(metadataBytes(metadata));
  w.bytes(RESOURCES_OPEN);
  w.bytes(ASM_MATERIALS_OPEN);
  for (const part of assembly.parts) {
    if (!/^#[0-9A-Fa-f]{6}$/.test(part.colour)) throw new Error(`display color ${part.colour} is not #RRGGBB`);
    w.bytes(ASM_BASE_A);
    w.bytes(encoder.encode(xmlEscape(part.name)));
    w.bytes(ASM_BASE_B);
    w.bytes(ascii(part.colour.toUpperCase()));
    w.bytes(ELEMENT_END);
  }
  w.bytes(ASM_MATERIALS_CLOSE);
  for (let b = 0; b < bodies.length; b++) {
    const { positions: p, indices: idx } = bodies[b];
    const nPoints = p.length / 3;
    w.bytes(OBJECT_OPEN_A);
    w.int(b + 2);
    w.bytes(ASM_OBJECT_NAME);
    w.bytes(encoder.encode(xmlEscape(assembly.parts[b].name)));
    w.bytes(ASM_OBJECT_PID);
    w.int(b);
    w.bytes(ASM_OBJECT_MESH);
    for (let i = 0; i < p.length; i += 3) {
      w.bytes(VERTEX_X);
      w.coord(p[i]);
      w.bytes(VERTEX_Y);
      w.coord(p[i + 1]);
      w.bytes(VERTEX_Z);
      w.coord(p[i + 2]);
      w.bytes(ELEMENT_END);
      yield* w.take();
    }
    w.bytes(VERTICES_TO_TRIANGLES);
    for (let t = 0; t < idx.length; t += 3) {
      const v1 = idx[t], v2 = idx[t + 1], v3 = idx[t + 2];
      if (v1 >= nPoints || v2 >= nPoints || v3 >= nPoints) throw new Error(`body ${b + 1}: triangle ${t / 3} names a missing point`);
      w.bytes(TRIANGLE_V1);
      w.int(v1);
      w.bytes(TRIANGLE_V2);
      w.int(v2);
      w.bytes(TRIANGLE_V3);
      w.int(v3);
      w.bytes(ELEMENT_END);
      yield* w.take();
    }
    w.bytes(OBJECT_CLOSE);
  }
  const whole = bodies.length + 2;
  w.bytes(OBJECT_OPEN_A);
  w.int(whole);
  w.bytes(ASM_OBJECT_NAME);
  w.bytes(encoder.encode(xmlEscape(assembly.name)));
  w.bytes(ASM_COMPONENTS_OPEN);
  for (let b = 0; b < bodies.length; b++) {
    w.bytes(ASM_COMPONENT_A);
    w.int(b + 2);
    w.bytes(ELEMENT_END);
  }
  w.bytes(ASM_COMPONENTS_CLOSE);
  w.bytes(RESOURCES_TO_BUILD);
  w.bytes(ITEM_A);
  w.int(whole);
  w.bytes(ELEMENT_END);
  w.bytes(MODEL_TAIL);
  yield w.rest();
}

/** CO-70: writes a 3MF archive of an assembly and closes the sink. */
export async function write3mfAssembly(bodies: readonly Mesh[], assembly: Assembly, sink: ByteSink, metadata: Metadata = []): Promise<ThreeMfResult> {
  const zip = new ZipWriter(sink);
  const entries: ZipEntryInfo[] = [];
  entries.push(await zip.addBytes('[Content_Types].xml', ascii(CONTENT_TYPES_XML), 'deflated'));
  entries.push(await zip.addBytes('_rels/.rels', ascii(RELS_XML), 'deflated'));
  entries.push(await zip.addStream('3D/3dmodel.model', assemblyXmlChunks(bodies, assembly, metadata)));
  const bytes = await zip.finish();
  return { bytes, entries };
}

export interface ThreeMfResult {
  bytes: number;
  entries: ZipEntryInfo[];
}

/** A sink that only counts. */
class CountingSink implements ByteSink {
  bytes = 0;
  async write(chunk: Uint8Array): Promise<void> {
    this.bytes += chunk.length;
  }
  async close(): Promise<void> {}
}

const SAMPLE_SLICES = 16;
const SLICE_ITEMS = 2048;

/** The vertex lines of points [from, to), or the triangle lines of triangles [from, to), as the model XML writes them. */
function xmlLines(mesh: Mesh, kind: 'vertices' | 'triangles', from: number, to: number): Uint8Array {
  const w = new ChunkWriter();
  for (let k = from; k < to; k++) {
    if (kind === 'vertices') {
      const p = mesh.positions;
      w.bytes(VERTEX_X);
      w.coord(p[3 * k]);
      w.bytes(VERTEX_Y);
      w.coord(p[3 * k + 1]);
      w.bytes(VERTEX_Z);
      w.coord(p[3 * k + 2]);
    } else {
      const idx = mesh.indices;
      w.bytes(TRIANGLE_V1);
      w.int(idx[3 * k]);
      w.bytes(TRIANGLE_V2);
      w.int(idx[3 * k + 1]);
      w.bytes(TRIANGLE_V3);
      w.int(idx[3 * k + 2]);
    }
    w.bytes(ELEMENT_END);
  }
  return w.rest();
}

/** The compressed size of `count` lines of one kind, from SAMPLE_SLICES evenly spread slices of consecutive lines. */
function sampledSection(mesh: Mesh, kind: 'vertices' | 'triangles', count: number): number {
  const deflater = new Deflater();
  let compressed = 0;
  let sampled = 0;
  for (let s = 0; s < SAMPLE_SLICES; s++) {
    const from = Math.floor((s * (count - SLICE_ITEMS)) / (SAMPLE_SLICES - 1));
    for (const out of deflater.push(xmlLines(mesh, kind, from, from + SLICE_ITEMS))) compressed += out.length;
    sampled += SLICE_ITEMS;
  }
  for (const out of deflater.finish()) compressed += out.length;
  return (compressed * count) / sampled;
}

/**
 * WR-21: the size of the 3MF before it is written. A small mesh is written in
 * full to a sink that only counts, so its size is exact. A larger one is
 * estimated: the file around its lines is written exactly (as a one-triangle
 * model with the same metadata), and its vertex and triangle lines are
 * sampled in 16 slices of 2,048 consecutive lines each, compressed by the
 * same deflate, and scaled to the whole count.
 */
export async function estimate3mfBytes(mesh: Mesh, metadata: Metadata = []): Promise<{ bytes: number; exact: boolean }> {
  const points = mesh.positions.length / 3;
  const triangles = mesh.indices.length / 3;
  if (points < 4 * SAMPLE_SLICES * SLICE_ITEMS || triangles < 4 * SAMPLE_SLICES * SLICE_ITEMS) {
    const sink = new CountingSink();
    await write3mf([mesh], sink, metadata);
    return { bytes: sink.bytes, exact: true };
  }
  const frame = new CountingSink();
  await write3mf([{ positions: mesh.positions.slice(0, 9), indices: Uint32Array.of(0, 1, 2) }], frame, metadata);
  const bytes = frame.bytes + sampledSection(mesh, 'vertices', points) + sampledSection(mesh, 'triangles', triangles);
  return { bytes: Math.round(bytes), exact: false };
}

/** Writes a 3MF archive of the given bodies and closes the sink. */
export async function write3mf(bodies: readonly Mesh[], sink: ByteSink, metadata: Metadata = []): Promise<ThreeMfResult> {
  const zip = new ZipWriter(sink);
  const entries: ZipEntryInfo[] = [];
  entries.push(await zip.addBytes('[Content_Types].xml', ascii(CONTENT_TYPES_XML), 'deflated'));
  entries.push(await zip.addBytes('_rels/.rels', ascii(RELS_XML), 'deflated'));
  entries.push(await zip.addStream('3D/3dmodel.model', modelXmlChunks(bodies, metadata)));
  const bytes = await zip.finish();
  return { bytes, entries };
}
