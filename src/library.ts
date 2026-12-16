// The Lithophun library (LB-01 to LB-36): a saved white profile keeps a copy of
// the photo it was measured from, with the strip's corners in it (LB-10 to
// LB-13); a profile file can carry both (LB-16); Submit to library turns a
// saved profile into a submission file, named from six parts (LB-20 to LB-26),
// which the page sends to the library or the visitor sends by email (LB-64);
// a submission file's checks (LB-41 (a) to (d)); and the library's entries
// come to the page in library/index.json (LB-30 to LB-35). The page shows and
// saves what this works out; the tests run it too.

import { applyHomography, coverage, fitHomography, readStrip, type Pt, type StripPhoto } from './calibrate.js';
import { dec, enc } from './photo.js';
import type { Rgba8 } from './png.js';
import { parseProfileFile, profileFileText, profileJson, profileOfFile, type LibraryParts, type ProfilePhoto, type StoredProfileSpec } from './profile.js';
import { Refusal } from './refusal.js';
import { STRIP_HEIGHT, STRIP_LENGTH } from './strip.js';

// ---- JPEG files: their segments, their size, and leaving out what holds camera data (LB-10, LB-16, LB-42).

/** One marker of a JPEG file and what follows it: bytes [start, end), fill bytes before the marker included. */
export interface JpegSegment {
  /** The marker's second byte: 0xD8 for the start of the image, 0xE1 for APP1, 0xDA for a scan, and so on. */
  marker: number;
  start: number;
  /** Where the marker's own 0xFF stands, after any fill bytes. */
  at: number;
  end: number;
}

/**
 * The segments of a JPEG file, from its start-of-image marker to its end-of-image marker, a scan with the data that
 * follows it; null for bytes that are not a JPEG file. Bytes after the end-of-image marker belong to no segment.
 */
export function jpegSegments(bytes: Uint8Array): JpegSegment[] | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const segments: JpegSegment[] = [{ marker: 0xd8, start: 0, at: 0, end: 2 }];
  let start = 2;
  while (start < bytes.length) {
    if (bytes[start] !== 0xff) return null;
    let at = start;
    while (at + 1 < bytes.length && bytes[at + 1] === 0xff) at++; // fill bytes
    if (at + 1 >= bytes.length) return null;
    const marker = bytes[at + 1];
    if (marker === 0xd9) {
      segments.push({ marker, start, at, end: at + 2 });
      return segments;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      segments.push({ marker, start, at, end: at + 2 }); // markers that stand alone
      start = at + 2;
      continue;
    }
    if (marker === 0x00 || at + 3 >= bytes.length) return null;
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    let end = at + 2 + length;
    if (length < 2 || end > bytes.length) return null;
    if (marker === 0xda) {
      // The scan's coded data runs on to the next marker that is neither a stuffed zero nor a restart marker. Only a
      // 0xFF can start one, so the search goes from one 0xFF to the next.
      for (let from = end; ; ) {
        const ff = bytes.indexOf(0xff, from);
        if (ff < 0) {
          end = bytes.length;
          break;
        }
        const next = bytes[ff + 1];
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
          from = ff + 2;
          continue;
        }
        end = ff;
        break;
      }
    }
    segments.push({ marker, start, at, end });
    start = end;
  }
  return null; // no end-of-image marker
}

/** The start-of-frame markers, whose segment gives the image's size: C0 to CF but for C4, C8 and CC. */
const isFrame = (marker: number) => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/** A JPEG file's size in pixels, from its first start-of-frame segment; null for bytes that are not a JPEG file. */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  const frame = jpegSegments(bytes)?.find((s) => isFrame(s.marker));
  if (!frame || frame.end - frame.at < 9) return null;
  const height = (bytes[frame.at + 5] << 8) | bytes[frame.at + 6];
  const width = (bytes[frame.at + 7] << 8) | bytes[frame.at + 8];
  return width > 0 && height > 0 ? { width, height } : null;
}

/** A PNG file's size in pixels, from its header; null for bytes that are not a PNG file. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((b, k) => bytes[k] !== b) || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null;
  const word = (k: number) => ((bytes[k] << 24) | (bytes[k + 1] << 16) | (bytes[k + 2] << 8) | bytes[k + 3]) >>> 0;
  return { width: word(16), height: word(20) };
}

/**
 * LB-42: the JPEG file with every APP1 to APP15 segment and every comment segment left out, since those hold camera
 * data and comments. Every other byte stays as it is, JFIF's APP0 and the image data among them. Null for bytes that
 * are not a JPEG file.
 */
export function withoutCameraData(bytes: Uint8Array): Uint8Array | null {
  const segments = jpegSegments(bytes);
  if (!segments) return null;
  const kept = segments.filter((s) => !((s.marker >= 0xe1 && s.marker <= 0xef) || s.marker === 0xfe));
  const after = bytes.subarray(segments[segments.length - 1].end);
  const out = new Uint8Array(kept.reduce((n, s) => n + s.end - s.start, 0) + after.length);
  let k = 0;
  for (const s of kept) {
    out.set(bytes.subarray(s.start, s.end), k);
    k += s.end - s.start;
  }
  out.set(after, k);
  return out;
}

// ---- The photo as a data: address (LB-13).

export const JPEG_ADDRESS = 'data:image/jpeg;base64,';

export function base64Of(bytes: Uint8Array): string {
  let binary = '';
  for (let k = 0; k < bytes.length; k += 0x8000) binary += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
  return btoa(binary);
}

/** The bytes a base64 text holds; null when it is not base64. */
export function bytesOfBase64(text: string): Uint8Array | null {
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let k = 0; k < binary.length; k++) bytes[k] = binary.charCodeAt(k);
    return bytes;
  } catch {
    return null;
  }
}

/** LB-13: a JPEG file as the address the saved list and the profile file keep it by. */
export const jpegAddress = (bytes: Uint8Array): string => JPEG_ADDRESS + base64Of(bytes);

/** The bytes of a JPEG kept as an address (LB-13); null when the address is not a JPEG's. */
export function bytesOfAddress(address: string): Uint8Array | null {
  return address.startsWith(JPEG_ADDRESS) ? bytesOfBase64(address.slice(JPEG_ADDRESS.length)) : null;
}

// ---- The kept copy (LB-10, LB-11) and reading it again (LB-12).

/** LB-10: the points, in the strip's (x, z) in mm, round which the copy is cut: the strip, all 36 boxes and a margin of clear screen. */
export const COPY_POINTS: readonly Pt[] = [[-10, -15], [130, -15], [130, 40], [-10, 40]];
/** LB-10: a copy longer than this on either side is scaled down to it. */
export const COPY_LONGEST = 1200;
/** LB-10: the quality the browser's canvas writes the copy's JPEG at. */
export const COPY_QUALITY = 0.9;
/** The strip's own corners, (0, 0), (120, 0), (120, 25) and (0, 25), in the order a reading gives them (FC-32, FC-33). */
const STRIP_CORNERS: readonly Pt[] = [[0, 0], [STRIP_LENGTH, 0], [STRIP_LENGTH, STRIP_HEIGHT], [0, STRIP_HEIGHT]];

export interface PhotoCopy {
  /** The copy, every pixel opaque, in 8-bit sRGB; the page has the browser write it as a JPEG. */
  image: Rgba8;
  /** LB-11: the strip's four corners in the copy's pixels, x to the right and y down, each to 2 decimals. */
  corners: [number, number][];
  /** Where it was cut from, in the decoded photo's pixels: x from x0 up to x1, y from y0 up to y1. */
  cut: { x0: number; y0: number; x1: number; y1: number };
}

const round2 = (x: number) => Number(x.toFixed(2));
const DEC8 = Float64Array.from({ length: 256 }, (_, q) => dec(q / 255));

/**
 * LB-10, LB-11: the copy that a saved white profile keeps of its photo. `image` is the photo as decoded (I-01, the
 * camera's orientation applied), `read` the photo the reading measured, which FC-30 may have scaled down, and
 * `corners` the strip's corners there, as the reading found them. The copy is the smallest rectangle of whole pixels
 * round the points that the reading's perspective map takes COPY_POINTS to, cut off at the photo's edges, scaled down
 * to COPY_LONGEST on its longer side, averaging in linear light as FC-30 does, if it is longer. A pixel that is not
 * opaque counts as over white, as FC-30 reads it.
 */
export function photoCopy(image: Rgba8, read: { width: number; height: number }, corners: readonly Pt[]): PhotoCopy {
  const sx = image.width / read.width, sy = image.height / read.height;
  const map = fitHomography(STRIP_CORNERS, corners);
  // A point the map takes beyond the camera's horizon has no place in the photo: the copy is then the whole photo.
  const behind = COPY_POINTS.some(([x, z]) => map[6] * x + map[7] * z + map[8] <= 0);
  const points = COPY_POINTS.map(([x, z]) => applyHomography(map, x, z)).map(([u, v]): Pt => [u * sx, v * sy]);
  const x0 = behind ? 0 : Math.max(0, Math.floor(Math.min(...points.map((p) => p[0]))));
  const x1 = behind ? image.width : Math.min(image.width, Math.ceil(Math.max(...points.map((p) => p[0]))));
  const y0 = behind ? 0 : Math.max(0, Math.floor(Math.min(...points.map((p) => p[1]))));
  const y1 = behind ? image.height : Math.min(image.height, Math.ceil(Math.max(...points.map((p) => p[1]))));
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
  const longer = Math.max(w, h);
  const scale = longer > COPY_LONGEST ? longer / COPY_LONGEST : 1;
  const W = scale > 1 ? Math.max(1, Math.round(w / scale)) : w;
  const H = scale > 1 ? Math.max(1, Math.round(h / scale)) : h;
  const data = new Uint8Array(4 * W * H);
  const src = image.data;
  if (scale === 1) {
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const o = 4 * ((y0 + j) * image.width + x0 + i), p = 4 * (j * W + i);
        const a = src[o + 3];
        for (let c = 0; c < 3; c++) data[p + c] = a === 255 ? src[o + c] : Math.round(255 * enc((a / 255) * DEC8[src[o + c]] + 1 - a / 255));
        data[p + 3] = 255;
      }
    }
  } else {
    const cols = coverage(w, W), rows = coverage(h, H);
    const line = new Float64Array(3 * w);
    const sum = new Float64Array(3 * W);
    for (let j = 0; j < H; j++) {
      sum.fill(0);
      const row = rows[j];
      for (let r = 0; r < row.weights.length; r++) {
        const wr = row.weights[r];
        const base = 4 * ((y0 + row.from + r) * image.width + x0);
        for (let i = 0; i < w; i++) {
          const o = base + 4 * i, a = src[o + 3] / 255;
          for (let c = 0; c < 3; c++) line[3 * i + c] = a * DEC8[src[o + c]] + (1 - a);
        }
        for (let i = 0; i < W; i++) {
          const col = cols[i];
          for (let k = 0; k < col.weights.length; k++) {
            const wk = wr * col.weights[k], s = 3 * (col.from + k);
            sum[3 * i] += wk * line[s];
            sum[3 * i + 1] += wk * line[s + 1];
            sum[3 * i + 2] += wk * line[s + 2];
          }
        }
      }
      for (let i = 0; i < W; i++) {
        const area = row.total * cols[i].total, p = 4 * (j * W + i);
        for (let c = 0; c < 3; c++) data[p + c] = Math.round(255 * enc(Math.min(1, sum[3 * i + c] / area)));
        data[p + 3] = 255;
      }
    }
  }
  const kx = W / w, ky = H / h;
  return {
    image: { width: W, height: H, data },
    corners: corners.map(([u, v]) => [round2((u * sx - x0) * kx), round2((v * sy - y0) * ky)]),
    cut: { x0, y0, x1: x0 + w, y1: y0 + h },
  };
}

export interface ReadAgain {
  /** Whether the reading kept the same steps as the profile's points. */
  sameSteps: boolean;
  /** Why the reading is refused, but for FC-38 (a), which LB-12 leaves out. */
  refusals: string[];
  /** Each step the profile has: its T, its T read again, and their difference as a fraction of its T. */
  steps: { step: number; t: number; T: number; again: number; difference: number }[];
  /** The largest difference. */
  worst: number;
  passes: boolean;
}

/**
 * LB-12, LB-41 (e): reads the strip again from a photo and its corners (FC-30 to FC-40). It passes when the reading
 * keeps the same steps as the profile's points, is not refused under FC-38 (b) to (d) (nor under FC-35, which leaves
 * nothing to compare), and gives each T_n within `within` of the profile's, as a fraction of it.
 */
export function readAgain(photo: StripPhoto, corners: readonly Pt[], points: readonly (readonly [number, number])[], within = 0.02): ReadAgain {
  let reading;
  try {
    reading = readStrip(photo, corners);
  } catch (error) {
    return { sameSteps: false, refusals: [error instanceof Error ? error.message : String(error)], steps: [], worst: Infinity, passes: false };
  }
  const refusals = reading.refusals.filter((_, k) => reading.cases[k] !== 'a');
  const kept = reading.steps.filter((s) => s.kept);
  const sameSteps = kept.length === points.length && kept.every((s, k) => Math.abs(s.t - points[k][0]) < 1e-9);
  const steps = points.map(([t, T], k) => {
    const again = reading.steps[k]?.T ?? NaN;
    return { step: k + 1, t, T, again, difference: Math.abs(again / T - 1) };
  });
  const worst = steps.reduce((m, s) => (Number.isNaN(s.difference) ? Infinity : Math.max(m, s.difference)), 0);
  return { sameSteps, refusals, steps, worst, passes: sameSteps && refusals.length === 0 && worst <= within };
}

// ---- A profile file with its photo (LB-16).

/** LB-16: a profile file may carry a photo of at most this many bytes. */
export const PHOTO_BYTES = 500_000;

/** Whether a value is four points [x, y] of finite numbers. */
export function fourPoints(value: unknown): value is [number, number][] {
  return Array.isArray(value) && value.length === 4 && value.every((p) => Array.isArray(p) && p.length === 2 && p.every((c) => typeof c === 'number' && Number.isFinite(c)));
}

/** Whether every point lies inside a photo of this size: x from 0 to its width, y from 0 to its height. */
export const inside = (corners: readonly (readonly [number, number])[], size: { width: number; height: number }): boolean =>
  corners.every(([x, y]) => x >= 0 && x <= size.width && y >= 0 && y <= size.height);

/** A white profile, with its photo and corners if it has them (LB-13). */
export type WithPhoto = StoredProfileSpec & Partial<ProfilePhoto>;

/**
 * FC-43, LB-16: reads a white profile file, keeping its photo and its corners. Refuses, giving the reason, what FC-43
 * refuses, and a file whose photo is not a JPEG, is over 500,000 bytes, or whose corners are not four points inside it.
 */
export function readProfileFile(text: string): WithPhoto {
  const profile = parseProfileFile(text);
  const file = JSON.parse(text.replace(/^﻿/, '')) as { photo?: unknown; corners?: unknown };
  if (file.photo === undefined && file.corners === undefined) return profile;
  const name = profile.name;
  if (file.photo === undefined) throw new Refusal('LB-16', `profile ${name} gives the corners of a photo, but no photo`);
  const bytes = typeof file.photo === 'string' ? bytesOfAddress(file.photo) : null;
  const size = bytes && jpegSize(bytes);
  if (!bytes || !size) throw new Refusal('LB-16', `the photo of profile ${name} is not a JPEG`);
  if (bytes.length > PHOTO_BYTES) throw new Refusal('LB-16', `the photo of profile ${name} is ${bytes.length.toLocaleString('en-US')} bytes, over the 500,000 a profile file can carry`);
  if (!fourPoints(file.corners) || !inside(file.corners, size)) throw new Refusal('LB-16', `the corners of profile ${name} are not four points inside its photo`);
  return { ...profile, photo: file.photo as string, corners: file.corners.map(([x, y]) => [x, y]) };
}

// ---- The name in the library (LB-22 to LB-24).

/** LB-22: the six boxes' labels, in order. */
export const PART_LABELS = ['Manufacturer', 'Material type', 'Material name', 'Printer used', 'Temperature used, °C', 'Nozzle size, mm'] as const;
/** LB-23: the parts' names in the messages. */
export const PART_NAMES = ['Manufacturer', 'Material type', 'Material name', 'Printer used', 'Temperature used', 'Nozzle size'] as const;
/** LB-23: the check box's place, after the six boxes. */
export const TICK = 6;

/** LB-23 (b): letters of any alphabet, with the marks that go with them, the digits 0 to 9, spaces and - + . & ' / ( ). */
const ALLOWED = /^[\p{L}\p{M}0-9 \-+.&'/()]*$/u;
/** LB-23 (c). */
const LONGEST_PART = 40;

/** LB-23: spaces at both ends go, and each run of spaces becomes one. */
export const normalPart = (typed: string): string => typed.replace(/\s+/g, ' ').trim();

/** LB-22: the line "Name in the library: …" while the boxes are being filled in. */
export function namePreview(typed: readonly string[]): string {
  return typed.map((p) => p.trim()).filter((p) => p !== '').join(' ') || '(empty)';
}

/** LB-23 (e): the nozzle size in hundredths of a mm; null unless it is a number with at most two decimals. */
function hundredths(text: string): number | null {
  const m = /^([0-9]*)(?:[.,]([0-9]{0,2}))?$/.exec(text);
  if (!m || (m[1] === '' && (m[2] ?? '') === '')) return null;
  return Number(m[1] || '0') * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

export type PartsCheck =
  | { ok: true; parts: string[]; name: string; library: LibraryParts }
  | { ok: false; at: number; message: string };

/**
 * LB-23, LB-24: Make submission file's checks, the parts in the boxes' order and then the check box. The first that
 * fails gives its message and the place, 0 to 5 a box and TICK the check box, that takes the focus. When all pass, the
 * parts as the name gives them, the name in the library, and the library's key of the submission file.
 */
export function checkParts(typed: readonly string[], ticked: boolean): PartsCheck {
  const parts = PART_NAMES.map((_, k) => normalPart(typed[k] ?? ''));
  for (let k = 0; k < parts.length; k++) {
    const part = parts[k], name = PART_NAMES[k];
    if (part === '') return { ok: false, at: k, message: `Fill in every part of the name. ${name} is empty.` };
    if (k < 4) {
      if (!ALLOWED.test(part)) {
        return { ok: false, at: k, message: `${name} can hold only letters, digits, spaces, hyphens, plus signs, periods, ampersands, apostrophes, slashes and parentheses.` };
      }
      if ([...part].length > LONGEST_PART) return { ok: false, at: k, message: `${name} can be at most 40 characters long.` };
    } else if (k === 4) {
      if (!/^[0-9]+$/.test(part) || Number(part) < 150 || Number(part) > 350) {
        return { ok: false, at: k, message: 'Temperature used must be a whole number of °C from 150 to 350, such as 202.' };
      }
      parts[k] = String(Number(part));
    } else {
      const h = hundredths(part);
      if (h === null || h < 10 || h > 200) {
        return { ok: false, at: k, message: 'Nozzle size must be a number of mm from 0.1 to 2, with at most two decimals, such as 0.4.' };
      }
      // A 0 before the point, and no zeros after the last decimal that is not one.
      parts[k] = `${Math.floor(h / 100)}${h % 100 === 0 ? '' : `.${String(h % 100).padStart(2, '0').replace(/0$/, '')}`}`;
    }
  }
  if (!ticked) return { ok: false, at: TICK, message: 'Tick the box to give the profile and its photo to the public domain. The library can take it only that way.' };
  const [manufacturer, materialType, materialName, printer, temperature, nozzle] = parts;
  return {
    ok: true,
    parts,
    name: parts.join(' '),
    library: { manufacturer, materialType, materialName, printer, temperatureC: Number(temperature), nozzleMm: Number(nozzle), license: 'CC0-1.0' },
  };
}

// ---- A submission file's checks (LB-41 (a) to (d)): the review tool runs them, and so does the library's server part
// before it keeps a file (LB-61 (e)).

/** LB-41 (d): a photo in the library is at most this many pixels on its longer side. */
export const LIBRARY_LONGEST = 1200;

/** One of LB-41's checks (a) to (d): its letter, what it checks, and why it failed, if it did. */
export interface SubmissionCheck {
  id: 'a' | 'b' | 'c' | 'd';
  says: string;
  passed: boolean;
  problem?: string;
}

/** A submission file's six parts (LB-25), as the file gives them. */
export type SubmittedParts = Pick<LibraryParts, 'manufacturer' | 'materialType' | 'materialName' | 'printer' | 'temperatureC' | 'nozzleMm'>;

/** What the checks found in a submission file, with the checks themselves. */
export interface Submission {
  /** Its profile, if it is a profile file (FC-43). */
  profile: StoredProfileSpec | null;
  /** Its photo's address and its corners, as the file gives them. */
  photo: string | null;
  corners: [number, number][] | null;
  /** Its six parts, if it has them, and its license as it gives it. */
  parts: SubmittedParts | null;
  license: unknown;
  /** The name its parts give, if they pass LB-23. */
  partsName: string | null;
  checks: SubmissionCheck[];
}

/** The bytes and type of a data: address in base64; null for anything else. */
function dataBytes(address: unknown): { type: string; bytes: Uint8Array } | null {
  const m = typeof address === 'string' ? /^data:([^;,]+);base64,(.*)$/s.exec(address) : null;
  const bytes = m ? bytesOfBase64(m[2]) : null;
  return m && bytes ? { type: m[1], bytes } : null;
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * LB-41 (a) to (d), LB-61 (e): a submission file's checks, from its text, which is parsed once. (a) It is a profile
 * file with a photo and corners (LB-16), and it has the library's parts; (b) its name is the six parts joined (LB-24),
 * and every part passes LB-23; (c) its license is CC0-1.0; (d) its photo is a JPEG of at most 1,200 pixels on its
 * longer side. The photo's size is read from its markers: no photo is decoded.
 */
export function submissionChecks(text: string): Submission {
  const checks: SubmissionCheck[] = [];
  const check = (id: SubmissionCheck['id'], says: string, problem: string | null) =>
    checks.push({ id, says, passed: problem === null, ...(problem === null ? {} : { problem }) });
  // (a) A profile file with a photo and corners (LB-16), with the library's parts.
  let data: unknown = null, profile: StoredProfileSpec | null = null, problem: string | null = null;
  try {
    data = profileJson(text);
    profile = profileOfFile(data);
  } catch (error) {
    problem = `it is not a profile file: ${reasonOf(error)}`;
  }
  const file = (typeof data === 'object' && data !== null ? data : {}) as { photo?: unknown; corners?: unknown; library?: unknown };
  const library = (typeof file.library === 'object' && file.library !== null ? file.library : null) as Record<string, unknown> | null;
  const hasParts =
    library !== null &&
    (['manufacturer', 'materialType', 'materialName', 'printer'] as const).every((k) => typeof library[k] === 'string') &&
    (['temperatureC', 'nozzleMm'] as const).every((k) => typeof library[k] === 'number' && Number.isFinite(library[k]));
  const photo = problem === null ? dataBytes(file.photo) : null;
  const jpeg = photo ? jpegSize(photo.bytes) : null;
  if (problem === null) {
    const size = photo && (jpeg ?? pngSize(photo.bytes));
    problem =
      !photo ? 'it has no photo as a data: address in base64'
      : !fourPoints(file.corners) ? 'its corners are not four points'
      : photo.bytes.length > PHOTO_BYTES ? `its photo is ${photo.bytes.length.toLocaleString('en-US')} bytes, over 500,000`
      : !size ? 'its photo cannot be read, so its corners cannot be placed in it'
      : !inside(file.corners, size) ? `its corners are not all inside the photo of ${size.width} × ${size.height} pixels`
      : !hasParts ? 'it has no "library" with the six parts: manufacturer, materialType, materialName and printer as text, temperatureC and nozzleMm as numbers'
      : null;
  }
  check('a', "The file is a profile file with a photo and corners, and it has the library's parts.", problem);
  // (b) The name is the six parts joined (LB-24), and every part passes LB-23.
  const parts: SubmittedParts | null = hasParts
    ? {
        manufacturer: library.manufacturer as string,
        materialType: library.materialType as string,
        materialName: library.materialName as string,
        printer: library.printer as string,
        temperatureC: library.temperatureC as number,
        nozzleMm: library.nozzleMm as number,
      }
    : null;
  let partsName: string | null = null;
  if (!parts || !profile) problem = 'it has no six parts to check';
  else {
    const given = [parts.manufacturer, parts.materialType, parts.materialName, parts.printer, String(parts.temperatureC), String(parts.nozzleMm)];
    const result = checkParts(given, true);
    partsName = result.ok ? result.name : null;
    problem =
      !result.ok ? result.message
      : given.some((p, k) => p !== result.parts[k]) ? `its parts are not as the page gives them: ${JSON.stringify(given)}, where the page gives ${JSON.stringify(result.parts)}`
      : profile.name !== result.name ? `its name is "${profile.name}", where its parts give "${result.name}"`
      : null;
  }
  check('b', "The name is the six parts joined, and every part passes the page's checks.", problem);
  // (c) The license.
  const license = library?.license;
  check('c', 'The license is CC0-1.0.', license === 'CC0-1.0' ? null : `the license is ${license === undefined ? 'not given' : JSON.stringify(license)}`);
  // (d) A JPEG of at most 1,200 pixels on its longer side.
  const shown = photo?.type === 'image/jpeg' ? jpeg : null;
  check(
    'd',
    'The photo is a JPEG of at most 1,200 pixels on its longer side.',
    !shown ? 'the photo is not a JPEG' : Math.max(shown.width, shown.height) > LIBRARY_LONGEST ? `the photo is ${shown.width} × ${shown.height} pixels` : null,
  );
  return {
    profile,
    photo: typeof file.photo === 'string' ? file.photo : null,
    corners: fourPoints(file.corners) ? file.corners.map(([x, y]): [number, number] => [x, y]) : null,
    parts,
    license,
    partsName,
    checks,
  };
}

/**
 * LB-31: an entry's id, from its name in the library: in lower case, each run of characters other than a to z and 0
 * to 9 made one hyphen, with no hyphen at either end, as in sunlu-pla-meta-white-bambu-x1c-202-0-4.
 */
export const libraryId = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// ---- The submission file and the email (LB-25, LB-26), and sending it to the library (LB-64).

/** Where submissions go by email. */
export const LIBRARY_ADDRESS = 'info@lithophun.com';

/** SF-12: a profile file's name, from the profile's: each character other than A to Z, a to z, 0 to 9, _ and - becomes _. */
export const profileFileName = (name: string): string => `${name.replace(/[^A-Za-z0-9_-]/g, '_')}.json`;

/** LB-25: the submission file's name, as SF-12 names a profile file, with "-library" before ".json". */
export const submissionFileName = (name: string): string => profileFileName(name).replace(/\.json$/, '-library.json');

/** LB-25: what Make submission file says, once the browser has the file. */
export const madeSaid = (file: string): string => `Made the file "${file}". Send it by email to ${LIBRARY_ADDRESS}.`;

/** LB-26: what the card says, after its first sentence, of the email to send. */
const sendIt = (name: string): string =>
  `Send it by email to ${LIBRARY_ADDRESS}, with the subject "Library: ${name}". It is checked by hand before it is added to the library.`;

/** LB-26: what the card says in place of the form, after Make submission file. */
export const sentText = (file: string, name: string): string => `Your browser saved "${file}" with your downloads. ${sendIt(name)}`;

/** LB-26, LB-64 (c): what the card says in place of the form when the library could not take the file, which the browser saved instead. */
export const notTakenText = (file: string, name: string): string =>
  `The library could not take it just now, so your browser saved "${file}" with your downloads. ${sendIt(name)}`;

/** LB-64 (c): the message then, with a refusal's color. */
export const notTakenSaid = (name: string): string =>
  `The library could not take "${name}" just now, so the file was saved. Send it by email to ${LIBRARY_ADDRESS}.`;

/** LB-64: the line under the form's buttons, as a status, while the page waits for the library's answer. */
export const SENDING = 'Sending…';

/** LB-64 (a), (b): the message once the library has the file: sent now, or sent already. */
export const libraryHasSaid = (name: string, already: boolean): string =>
  already ? `"${name}" was sent to the library already.` : `Sent "${name}" to the library.`;

/** LB-64 (a), (b): what the card says in place of the form then. */
export const libraryHasText = (name: string, already: boolean): string =>
  `${libraryHasSaid(name, already)} It is checked by hand before it is added. Then everyone finds it in the Lithophun library, at the end of this section.`;

/** LB-26: the address of Write the email. */
export const emailAddress = (file: string, name: string): string =>
  `mailto:${LIBRARY_ADDRESS}?subject=${encodeURIComponent(`Library: ${name}`)}` +
  `&body=${encodeURIComponent(`Attached: ${file}\r\n\r\nI give this profile and its photo to the public domain (CC0 1.0).`)}`;

// ---- The library on the site (LB-30 to LB-35).

/** LB-31: one entry of the library, as library/index.json gives it. */
export interface LibraryEntry {
  /** Its name in the library, its date and its points. */
  profile: StoredProfileSpec;
  /** The photo's file name in library/. */
  photo: string;
  corners: [number, number][];
  library: LibraryParts;
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** LB-31: one entry of index.json; null for one that is not an entry. */
export function libraryEntry(value: unknown): LibraryEntry | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const entry = value as { photo?: unknown; corners?: unknown; library?: Record<string, unknown> };
  let profile: StoredProfileSpec;
  try {
    profile = parseProfileFile(JSON.stringify(value));
  } catch {
    return null;
  }
  const l = entry.library;
  if (typeof entry.photo !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*\.jpg$/.test(entry.photo) || !fourPoints(entry.corners)) return null;
  if (typeof l !== 'object' || l === null || ![l.manufacturer, l.materialType, l.materialName, l.printer, l.license].every(isText)) return null;
  if (!isNumber(l.temperatureC) || !isNumber(l.nozzleMm)) return null;
  const library: LibraryParts = {
    manufacturer: l.manufacturer as string,
    materialType: l.materialType as string,
    materialName: l.materialName as string,
    printer: l.printer as string,
    temperatureC: l.temperatureC,
    nozzleMm: l.nozzleMm,
    license: l.license as string,
  };
  if (typeof l.added === 'string') library.added = l.added;
  return { profile, photo: entry.photo, corners: entry.corners.map(([x, y]) => [x, y]), library };
}

/** LB-31: the entries of library/index.json, in its order; one that is not an entry is left out. Refuses what is not the library's index. */
export function libraryEntries(value: unknown): LibraryEntry[] {
  const index = value as { lithophunLibrary?: unknown; entries?: unknown } | null;
  if (typeof index !== 'object' || index === null || index.lithophunLibrary !== 1 || !Array.isArray(index.entries)) {
    throw new Refusal('LB-31', 'the file is not the library\'s index: it has no "lithophunLibrary": 1 with a list of entries');
  }
  return index.entries.flatMap((e) => libraryEntry(e) ?? []);
}

/** LB-35: an entry as a submission file has it (LB-25), its photo in it, without the date it was added. */
export function entryFileText(entry: LibraryEntry, photo: Uint8Array): string {
  const { added: _added, ...library } = entry.library;
  return profileFileText(entry.profile, { photo: jpegAddress(photo), corners: entry.corners, library });
}

/** LB-34: the text alternative of an entry's photo. */
export const photoAlternative = (name: string): string => `Calibration photo of ${name}, with the strip outlined in yellow.`;

