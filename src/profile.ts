// Filament profiles, I-13 to I-15 (slice 1): T(t), the fraction of light a
// wall of thickness t passes, and its inverse. The Transmission and
// Perceptual curves (I-06) and the lit preview (PV-05, PV-09) use them.

import { Refusal } from './refusal.js';

/** A stored profile as plain data (I-15): its name, its (t, T) pairs and, if measured (FC-40), the date. */
export interface StoredProfileSpec {
  kind: 'stored';
  name: string;
  points: [number, number][];
  /** FC-43: YYYY-MM-DD. */
  measured?: string;
}

/** C-10: which profile a job uses, as plain data (it travels with the job and to the preview). */
export type ProfileSpec = { kind: 'generic-white' } | StoredProfileSpec;

export const GENERIC_WHITE: ProfileSpec = Object.freeze({ kind: 'generic-white' }) as ProfileSpec;

export interface FilamentProfile {
  name: string;
  /** I-13: falls strictly as t rises. */
  T(t: number): number;
  /** The thickness that passes the fraction T. */
  inverse(T: number): number;
}

/** I-14: T(t) = 0.94 · exp(−0.38 · t), with t in mm. Provisional until a calibration replaces it. */
export function genericWhite(): FilamentProfile {
  return {
    name: 'Generic white',
    T: (t) => 0.94 * Math.exp(-0.38 * t),
    inverse: (T) => -Math.log(T / 0.94) / 0.38,
  };
}

/**
 * I-15: a stored profile, a list of at least two (t, T) pairs. Between pairs,
 * and beyond the ends, log T is a straight line in t. I-13 requires T to fall
 * strictly as t rises, so the pairs must have distinct thicknesses and
 * strictly falling T.
 */
export function storedProfile(name: string, points: readonly (readonly [number, number])[]): FilamentProfile {
  if (points.length < 2) throw new Refusal('I-15', `profile ${name} needs at least two (t, T) pairs`);
  const sorted = points.map(([t, T]) => [t, T] as [number, number]).sort((a, b) => a[0] - b[0]);
  for (const [t, T] of sorted) {
    if (!Number.isFinite(t) || !Number.isFinite(T) || t < 0 || t > 20 || T <= 0 || T > 1) {
      throw new Refusal('I-15', `profile ${name} has a pair (${t}, ${T}) outside t 0 to 20 mm and T over 0 to 1`);
    }
  }
  for (let k = 1; k < sorted.length; k++) {
    if (!(sorted[k][0] > sorted[k - 1][0]) || !(sorted[k][1] < sorted[k - 1][1])) {
      throw new Refusal('I-13', `profile ${name} must pass strictly less light through a thicker wall: (${sorted[k - 1].join(', ')}) then (${sorted[k].join(', ')})`);
    }
  }
  const ts = sorted.map((p) => p[0]);
  const logs = sorted.map((p) => Math.log(p[1]));
  const last = ts.length - 1;
  // Segment k runs from pair k to pair k + 1; the end segments carry on beyond the ends.
  const segmentOf = (t: number) => {
    let k = 0;
    while (k < last - 1 && t > ts[k + 1]) k++;
    return k;
  };
  return {
    name,
    T(t) {
      const k = segmentOf(t);
      const slope = (logs[k + 1] - logs[k]) / (ts[k + 1] - ts[k]);
      return Math.exp(logs[k] + slope * (t - ts[k]));
    },
    inverse(T) {
      const y = Math.log(T);
      let k = 0; // log T falls along the pairs
      while (k < last - 1 && y < logs[k + 1]) k++;
      const slope = (logs[k + 1] - logs[k]) / (ts[k + 1] - ts[k]);
      return ts[k] + (y - logs[k]) / slope;
    },
  };
}

export function profileFrom(spec: ProfileSpec | undefined): FilamentProfile {
  if (!spec || spec.kind === 'generic-white') return genericWhite();
  if (spec.kind === 'stored') return storedProfile(spec.name, spec.points);
  throw new Refusal('C-10', `unknown filament profile ${String((spec as { kind?: unknown }).kind)}`);
}

/** C-10: checks a job's profile and returns it ready to use; refuses one that breaks I-13 or I-15. */
export function checkProfile(spec: ProfileSpec | undefined): FilamentProfile {
  return profileFrom(spec);
}

/** FC-04: the light ratio T(t_min) / T(t_max) of a profile over a thickness range. */
export function lightRatio(profile: FilamentProfile, tMin: number, tMax: number): number {
  return profile.T(tMin) / profile.T(tMax);
}

/** A saved profile as the Filament tab's drop-down names it: its name, and its date if it was measured. */
export const profileLabel = (p: { name: string; measured?: string }): string => (p.measured ? `${p.name} (measured ${p.measured})` : p.name);

/** FC-04: the ratio as the page shows it, to one decimal place: "2.3 to 1". */
export function lightRatioText(ratio: number): string {
  return Number.isFinite(ratio) && ratio > 0 ? `${ratio.toFixed(1)} to 1` : '—';
}

// ---- Profile files (FC-42, FC-43).

const round6 = (x: number) => Number(x.toFixed(6));
const round2 = (x: number) => Number(x.toFixed(2));

/** LB-13, LB-16: the photo a white profile was measured from, and the strip's four corners in its pixels. */
export interface ProfilePhoto {
  /** A data:image/jpeg;base64, address; in a library entry (LB-31), the photo's file name. */
  photo: string;
  corners: [number, number][];
}

/** LB-25, LB-31: the library's key of a submission file or of a library entry. */
export interface LibraryParts {
  manufacturer: string;
  materialType: string;
  materialName: string;
  printer: string;
  temperatureC: number;
  nozzleMm: number;
  license: string;
  /** LB-31: the date an entry was added to the library, YYYY-MM-DD. */
  added?: string;
}

/**
 * FC-43: the profile as UTF-8 JSON text, one point per line, each number with at most 6 decimals. LB-16: with a
 * photo, "photo" and "corners" follow the points, each on one line; LB-25, LB-31: then "library", on one line.
 */
export function profileFileText(profile: StoredProfileSpec, photo?: ProfilePhoto & { library?: LibraryParts }): string {
  const lines = ['{', '  "lithophunProfile": 1,', `  "name": ${JSON.stringify(profile.name)},`];
  if (profile.measured) lines.push(`  "measured": ${JSON.stringify(profile.measured)},`);
  lines.push('  "points": [');
  profile.points.forEach(([t, T], k) => lines.push(`    [${round6(t)}, ${round6(T)}]${k < profile.points.length - 1 ? ',' : ''}`));
  if (!photo) {
    lines.push('  ]', '}', '');
    return lines.join('\n');
  }
  lines.push('  ],', `  "photo": ${JSON.stringify(photo.photo)},`);
  const corners = `  "corners": [${photo.corners.map(([x, y]) => `[${round2(x)}, ${round2(y)}]`).join(', ')}]`;
  if (!photo.library) {
    lines.push(corners, '}', '');
    return lines.join('\n');
  }
  const l = photo.library;
  const library: [string, string | number][] = [
    ['manufacturer', l.manufacturer],
    ['materialType', l.materialType],
    ['materialName', l.materialName],
    ['printer', l.printer],
    ['temperatureC', l.temperatureC],
    ['nozzleMm', l.nozzleMm],
    ['license', l.license],
    ...(l.added === undefined ? [] : [['added', l.added] as [string, string]]),
  ];
  lines.push(`${corners},`, `  "library": {${library.map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')}}`, '}', '');
  return lines.join('\n');
}

/**
 * FC-43: reads a profile file. Refuses, giving the reason, a file that is not
 * a Lithophun profile, has fewer than two points, or breaks I-13 or I-15.
 */
export function parseProfileFile(text: string): StoredProfileSpec {
  return profileOfFile(profileJson(text));
}

/** FC-43: a profile file's text as JSON, a byte order mark at its start left out; refuses text that is not JSON. */
export function profileJson(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    throw new Refusal('FC-43', 'the file is not JSON, so it is not a Lithophun profile file');
  }
}

/** FC-43: the profile in a profile file's JSON, once parsed; refuses as parseProfileFile does. */
export function profileOfFile(data: unknown): StoredProfileSpec {
  const file = data as { lithophunProfile?: unknown; name?: unknown; measured?: unknown; points?: unknown };
  if (typeof data !== 'object' || data === null || Array.isArray(data) || file.lithophunProfile !== 1) {
    throw new Refusal('FC-43', 'the file is not a Lithophun profile file: it has no "lithophunProfile": 1');
  }
  if (typeof file.name !== 'string' || file.name.trim() === '') throw new Refusal('FC-43', 'the profile file gives no name');
  const name = file.name.trim();
  let measured: string | undefined;
  if (file.measured !== undefined) {
    if (typeof file.measured !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(file.measured)) {
      throw new Refusal('FC-43', `the measured date of profile ${name} is not in the form YYYY-MM-DD`);
    }
    measured = file.measured;
  }
  if (!Array.isArray(file.points)) throw new Refusal('FC-43', `profile ${name} has no list of points`);
  const points: [number, number][] = file.points.map((p: unknown, k: number) => {
    if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'number' || typeof p[1] !== 'number') {
      throw new Refusal('FC-43', `point ${k + 1} of profile ${name} is not a pair of numbers [t, T]`);
    }
    return [p[0], p[1]];
  });
  if (points.length < 2) {
    throw new Refusal('I-15', `profile ${name} has ${points.length} ${points.length === 1 ? 'point' : 'points'}; a profile needs at least two`);
  }
  for (let k = 1; k < points.length; k++) {
    if (!(points[k][0] > points[k - 1][0])) {
      throw new Refusal('FC-43', `in profile ${name}, t does not rise from point ${k} (${points[k - 1][0]} mm) to point ${k + 1} (${points[k][0]} mm)`);
    }
  }
  storedProfile(name, points); // I-13, I-15
  return measured === undefined ? { kind: 'stored', name, points } : { kind: 'stored', name, points, measured };
}
