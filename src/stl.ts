// Binary STL (F-01): an 80-byte header that does not start with "solid", a
// 32-bit little-endian triangle count, then 50 bytes per triangle: a unit
// normal and three points as 32-bit little-endian floats, and two zero bytes.
// WR-22: each normal comes from the three points as the file holds them, each
// coordinate rounded to a 32-bit float first, and is worked out from those
// with addition, subtraction, multiplication, division and square root only.
// Every engine rounds those the same way, so the same points give the same
// normals in every browser.

import { triangleCount, type Mesh } from './mesh.js';
import { MAX_PIECE_BYTES, type ByteSink } from './sink.js';

const TEST_HEADER = 'Lithophun test mesh';
/** EX-07: the product's header text. */
export const PRODUCT_HEADER = 'Lithophun binary STL, mm';
const RECORD = 50;

export function stlSize(triangles: number): number {
  return 84 + RECORD * triangles;
}

/**
 * Yields the file in pieces of at most `maxBytes`. The first piece holds the
 * header and as many whole triangles as fit after it.
 */
export function* stlPieces(mesh: Mesh, maxBytes = MAX_PIECE_BYTES, header = TEST_HEADER): Generator<Uint8Array> {
  const total = triangleCount(mesh);
  if (total > 0xffffffff) throw new Error('too many triangles for binary STL');
  if (maxBytes < 84 + RECORD) throw new Error('piece size too small');
  if (header.length > 80 || /^solid/i.test(header) || /[^\x20-\x7e]/.test(header)) throw new Error('STL header must be printable ASCII, at most 80 characters, not starting with "solid"');
  const p = mesh.positions;
  const idx = mesh.indices;

  let t = 0;
  let first = true;
  while (first || t < total) {
    const room = first ? maxBytes - 84 : maxBytes;
    const count = Math.min(total - t, Math.floor(room / RECORD));
    const head = first ? 84 : 0;
    const piece = new Uint8Array(head + count * RECORD);
    const view = new DataView(piece.buffer);
    if (first) {
      for (let i = 0; i < 80; i++) piece[i] = i < header.length ? header.charCodeAt(i) : 0x20;
      view.setUint32(80, total, true);
    }
    let o = head;
    const end = t + count;
    for (; t < end; t++) {
      const a = 3 * idx[3 * t];
      const b = 3 * idx[3 * t + 1];
      const c = 3 * idx[3 * t + 2];
      // WR-22: the points as the file holds them.
      const ax = Math.fround(p[a]), ay = Math.fround(p[a + 1]), az = Math.fround(p[a + 2]);
      const bx = Math.fround(p[b]), by = Math.fround(p[b + 1]), bz = Math.fround(p[b + 2]);
      const cx = Math.fround(p[c]), cy = Math.fround(p[c + 1]), cz = Math.fround(p[c + 2]);
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (len > 0) {
        nx /= len;
        ny /= len;
        nz /= len;
      }
      view.setFloat32(o, nx, true);
      view.setFloat32(o + 4, ny, true);
      view.setFloat32(o + 8, nz, true);
      view.setFloat32(o + 12, ax, true);
      view.setFloat32(o + 16, ay, true);
      view.setFloat32(o + 20, az, true);
      view.setFloat32(o + 24, bx, true);
      view.setFloat32(o + 28, by, true);
      view.setFloat32(o + 32, bz, true);
      view.setFloat32(o + 36, cx, true);
      view.setFloat32(o + 40, cy, true);
      view.setFloat32(o + 44, cz, true);
      // bytes 48 and 49 stay zero
      o += RECORD;
    }
    first = false;
    yield piece;
  }
}

/** Writes the whole mesh as binary STL and closes the sink. Returns the byte count. */
export async function writeStl(mesh: Mesh, sink: ByteSink, maxBytes = MAX_PIECE_BYTES, header = TEST_HEADER): Promise<number> {
  let bytes = 0;
  for (const piece of stlPieces(mesh, maxBytes, header)) {
    bytes += piece.length;
    await sink.write(piece);
  }
  await sink.close();
  return bytes;
}
