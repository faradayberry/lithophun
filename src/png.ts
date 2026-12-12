// PNG decoder for the Node command line: any colour type and bit depth,
// palette and tRNS transparency, interlaced or not. Output is 8-bit RGBA, rows
// top to bottom (I-01). Pixel values are taken as sRGB; gAMA, cHRM, iCCP and
// sRGB chunks are not applied. 16-bit samples become round(v / 257).
// Inflating is passed in, so this file has no platform dependency.

export interface Rgba8 {
  width: number;
  height: number;
  /** width · height · 4 bytes: R, G, B, A. */
  data: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
// Adam7 passes: x start, y start, x step, y step.
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

export function decodePng(file: Uint8Array, inflate: (data: Uint8Array) => Uint8Array): Rgba8 {
  for (let i = 0; i < 8; i++) if (file[i] !== SIGNATURE[i]) throw new Error('not a PNG file');
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let width = 0, height = 0, depth = 0, colour = 0, interlace = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  let off = 8;
  let sawEnd = false;
  while (off + 8 <= file.length) {
    const len = view.getUint32(off);
    const type = String.fromCharCode(file[off + 4], file[off + 5], file[off + 6], file[off + 7]);
    const data = file.subarray(off + 8, off + 8 + len);
    if (data.length !== len) throw new Error(`PNG chunk ${type} is cut short`);
    if (type === 'IHDR') {
      width = view.getUint32(off + 8);
      height = view.getUint32(off + 12);
      depth = data[8];
      colour = data[9];
      if (data[10] !== 0 || data[11] !== 0) throw new Error('unknown PNG compression or filter method');
      interlace = data[12];
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      sawEnd = true;
      break;
    }
    off += 12 + len;
  }
  if (!sawEnd || width === 0 || height === 0) throw new Error('PNG file is incomplete');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colour];
  if (channels === undefined) throw new Error(`unknown PNG color type ${colour}`);
  const okDepth = colour === 0 ? [1, 2, 4, 8, 16] : colour === 3 ? [1, 2, 4, 8] : [8, 16];
  if (!okDepth.includes(depth)) throw new Error(`PNG color type ${colour} cannot have bit depth ${depth}`);
  if (colour === 3 && !palette) throw new Error('PNG palette is missing');

  const joined = new Uint8Array(idat.reduce((s, c) => s + c.length, 0));
  let o = 0;
  for (const c of idat) {
    joined.set(c, o);
    o += c.length;
  }
  const raw = inflate(joined);
  const out = new Uint8Array(width * height * 4);
  const bitsPerPixel = channels * depth;
  const filterStep = Math.max(1, bitsPerPixel >> 3);

  let pos = 0;
  const passes = interlace === 1 ? ADAM7 : [[0, 0, 1, 1]];
  for (const [x0, y0, dx, dy] of passes) {
    const pw = Math.ceil((width - x0) / dx);
    const ph = Math.ceil((height - y0) / dy);
    if (pw <= 0 || ph <= 0) continue;
    const rowBytes = Math.ceil((pw * bitsPerPixel) / 8);
    let prev = new Uint8Array(rowBytes);
    for (let y = 0; y < ph; y++) {
      if (pos + 1 + rowBytes > raw.length) throw new Error('PNG image data is cut short');
      const filter = raw[pos];
      const row = raw.slice(pos + 1, pos + 1 + rowBytes);
      pos += 1 + rowBytes;
      unfilter(filter, row, prev, filterStep);
      for (let x = 0; x < pw; x++) {
        writePixel(out, ((y0 + y * dy) * width + (x0 + x * dx)) * 4, row, x, colour, depth, palette, trns);
      }
      prev = row;
    }
  }
  return { width, height, data: out };
}

function unfilter(filter: number, row: Uint8Array, prev: Uint8Array, step: number): void {
  const n = row.length;
  switch (filter) {
    case 0:
      return;
    case 1: // Sub
      for (let i = step; i < n; i++) row[i] = (row[i] + row[i - step]) & 255;
      return;
    case 2: // Up
      for (let i = 0; i < n; i++) row[i] = (row[i] + prev[i]) & 255;
      return;
    case 3: // Average
      for (let i = 0; i < n; i++) {
        const left = i >= step ? row[i - step] : 0;
        row[i] = (row[i] + ((left + prev[i]) >> 1)) & 255;
      }
      return;
    case 4: // Paeth: the neighbour nearest to left + up − upper-left
      for (let i = 0; i < n; i++) {
        const a = i >= step ? row[i - step] : 0;
        const b = prev[i];
        const c = i >= step ? prev[i - step] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        row[i] = (row[i] + pred) & 255;
      }
      return;
    default:
      throw new Error(`unknown PNG filter type ${filter}`);
  }
}

/** Sample number `index` of a row, at the given bit depth. */
function sample(row: Uint8Array, index: number, depth: number): number {
  if (depth === 8) return row[index];
  if (depth === 16) return (row[2 * index] << 8) | row[2 * index + 1];
  const bit = index * depth;
  const byte = row[bit >> 3];
  const shift = 8 - depth - (bit & 7);
  return (byte >> shift) & ((1 << depth) - 1);
}

function to8(v: number, depth: number): number {
  if (depth === 8) return v;
  if (depth === 16) return Math.floor(v / 257 + 0.5);
  return Math.floor((v * 255) / ((1 << depth) - 1) + 0.5);
}

function writePixel(out: Uint8Array, o: number, row: Uint8Array, x: number, colour: number, depth: number, palette: Uint8Array | null, trns: Uint8Array | null): void {
  switch (colour) {
    case 0: {
      const v = sample(row, x, depth);
      const g = to8(v, depth);
      out[o] = out[o + 1] = out[o + 2] = g;
      out[o + 3] = trns && trns.length >= 2 && ((trns[0] << 8) | trns[1]) === v ? 0 : 255;
      return;
    }
    case 2: {
      const r = sample(row, 3 * x, depth), g = sample(row, 3 * x + 1, depth), b = sample(row, 3 * x + 2, depth);
      out[o] = to8(r, depth);
      out[o + 1] = to8(g, depth);
      out[o + 2] = to8(b, depth);
      const key = trns && trns.length >= 6 && ((trns[0] << 8) | trns[1]) === r && ((trns[2] << 8) | trns[3]) === g && ((trns[4] << 8) | trns[5]) === b;
      out[o + 3] = key ? 0 : 255;
      return;
    }
    case 3: {
      const k = sample(row, x, depth);
      if (3 * k + 2 >= palette!.length) throw new Error('PNG palette index out of range');
      out[o] = palette![3 * k];
      out[o + 1] = palette![3 * k + 1];
      out[o + 2] = palette![3 * k + 2];
      out[o + 3] = trns && k < trns.length ? trns[k] : 255;
      return;
    }
    case 4: {
      const g = to8(sample(row, 2 * x, depth), depth);
      out[o] = out[o + 1] = out[o + 2] = g;
      out[o + 3] = to8(sample(row, 2 * x + 1, depth), depth);
      return;
    }
    default: {
      out[o] = to8(sample(row, 4 * x, depth), depth);
      out[o + 1] = to8(sample(row, 4 * x + 1, depth), depth);
      out[o + 2] = to8(sample(row, 4 * x + 2, depth), depth);
      out[o + 3] = to8(sample(row, 4 * x + 3, depth), depth);
    }
  }
}
