// What the page keeps in the browser's local storage: the chosen profile
// (FC-03) and the saved profiles (FC-41), whose list every open page shares
// (src/saved-profiles.ts). Kept free of the page so the tests can run it
// against a stand-in for local storage. TP-01 (preset tone addendum v1.0): the
// Tone section's values are no longer kept between visits; those that an
// earlier version kept are removed when the page opens, unread.

import { fourPoints, JPEG_ADDRESS } from './library.js';
import type { ToneCurve } from './photo.js';
import { storedProfile, type ProfilePhoto, type StoredProfileSpec } from './profile.js';

/** The part of local storage this uses. Reads and writes may throw (private windows, blocked storage); both are guarded. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The Tone section as the page shows it: the fields' text, the two choices and the chosen profile. */
export interface ToneFields {
  tMin: string;
  tMax: string;
  brightness: string;
  contrast: string;
  gamma: string;
  polarity: 'positive' | 'negative';
  curve: ToneCurve;
  /** The chosen saved profile's name, or null for the generic white profile. */
  profile: string | null;
}

/** FC-03's Reset tone: slice 1's defaults (C-04 to C-09) and the generic white profile (C-10). TP-01: every visit opens with them, but for the profile in use. */
export const TONE_FIELD_DEFAULTS: Readonly<ToneFields> = Object.freeze({
  tMin: '0.8',
  tMax: '3',
  brightness: '0',
  contrast: '0',
  gamma: '1',
  polarity: 'positive',
  curve: 'linear',
  profile: null,
});

/** FC-03, TP-01: the key under which the browser keeps the profile in use, as `{"profile": name}`; an earlier version kept the Tone section's values there too. */
export const TONE_KEY = 'lithophun.tone.v1';
export const PROFILES_KEY = 'lithophun.profiles.v1';

/**
 * The value the browser holds under a key, from its JSON; undefined when it
 * holds none, or one that is not JSON. Throws when its storage is missing or
 * cannot be read.
 */
export function readValue(store: KeyValueStore | null, key: string): unknown {
  if (!store) throw new Error('this browser gives the page no storage');
  const text = store.getItem(key);
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Hands the browser a value to hold under a key, as JSON. False when it does
 * not take it, because its storage is missing, blocked or full: the page
 * still works, it just does not remember.
 */
export function writeValue(store: KeyValueStore | null, key: string, value: unknown): boolean {
  if (!store) return false;
  try {
    store.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** The value under a key, or undefined when there is none or the storage cannot be read. */
export function valueOrNone(store: KeyValueStore | null, key: string): unknown {
  try {
    return readValue(store, key);
  } catch {
    return undefined;
  }
}

/**
 * FC-03, SF-20: the profile in use as the browser keeps it: a saved profile's name, or null for the generic white,
 * also when nothing is kept or the storage cannot be read. TP-01: nothing else under the key is read.
 */
export function loadProfileInUse(store: KeyValueStore | null): string | null {
  const saved = valueOrNone(store, TONE_KEY) as { profile?: unknown } | null | undefined;
  return saved && typeof saved === 'object' && typeof saved.profile === 'string' ? saved.profile : null;
}

/** FC-03, TP-01: keeps the profile in use, and nothing else, under its key. */
export function saveProfileInUse(store: KeyValueStore | null, profile: string | null): void {
  writeValue(store, TONE_KEY, { profile });
}

/**
 * TP-01, as the page opens: whatever else an earlier version kept under the key, the Tone section's values among it,
 * is removed unread, and only the profile in use stays. True when something was removed; false when the key held only
 * that, held nothing, or the storage cannot be read or written.
 */
export function forgetToneValues(store: KeyValueStore | null): boolean {
  let text: string | null;
  try {
    text = store === null ? null : store.getItem(TONE_KEY);
  } catch {
    return false;
  }
  if (text === null) return false;
  const kept = { profile: loadProfileInUse(store) };
  return text !== JSON.stringify(kept) && writeValue(store, TONE_KEY, kept);
}

/** FC-41: the saved profiles, in the order saved. */
export function loadProfiles(store: KeyValueStore | null): StoredProfileSpec[] {
  return profilesFrom(valueOrNone(store, PROFILES_KEY));
}

/**
 * A saved white profile (FC-41), with the photo it was measured from and that photo's corners (LB-13), and the six
 * parts last used to submit it to the library (LB-25), where it has them. Only the list keeps these: the job, the
 * exports and the project file take the profile without them.
 */
export interface SavedWhite extends StoredProfileSpec, Partial<ProfilePhoto> {
  parts?: string[];
}

/** The profiles in a stored list. An entry that is not a valid profile (I-13, I-15) is left out. */
export function profilesFrom(saved: unknown): SavedWhite[] {
  if (!Array.isArray(saved)) return [];
  const list: SavedWhite[] = [];
  for (const entry of saved as Partial<SavedWhite>[]) {
    try {
      if (typeof entry?.name !== 'string' || !Array.isArray(entry.points)) continue;
      storedProfile(entry.name, entry.points);
      if (list.some((p) => p.name === entry.name)) continue;
      const profile: SavedWhite = { kind: 'stored', name: entry.name, points: entry.points.map(([t, T]) => [t, T]) };
      if (typeof entry.measured === 'string') profile.measured = entry.measured;
      if (typeof entry.photo === 'string' && entry.photo.startsWith(JPEG_ADDRESS) && fourPoints(entry.corners)) {
        profile.photo = entry.photo;
        profile.corners = entry.corners.map(([x, y]) => [x, y]);
      }
      if (Array.isArray(entry.parts) && entry.parts.length === 6 && entry.parts.every((p) => typeof p === 'string')) profile.parts = [...entry.parts];
      list.push(profile);
    } catch {
      // Not a valid profile: skipped.
    }
  }
  return list;
}

export function saveProfiles(store: KeyValueStore | null, profiles: readonly StoredProfileSpec[]): void {
  writeValue(store, PROFILES_KEY, profiles);
}

/** FC-41: a name already in use gets a number added: "Filament", "Filament (2)", "Filament (3)". */
export function uniqueName(name: string, taken: readonly string[]): string {
  const base = name.trim() || 'Filament';
  if (!taken.includes(base)) return base;
  for (let k = 2; ; k++) {
    const candidate = `${base} (${k})`;
    if (!taken.includes(candidate)) return candidate;
  }
}

/** The local date as YYYY-MM-DD. */
export function isoDate(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** FC-41: the default name of a measured profile, "Filament" and the date. */
export function defaultProfileName(date: Date): string {
  return `Filament ${isoDate(date)}`;
}

/** FC-41: adds a profile to the saved list under a name not yet in use; returns the new list and the name given. */
export function addProfile(list: readonly StoredProfileSpec[], profile: StoredProfileSpec): { list: StoredProfileSpec[]; name: string } {
  const name = uniqueName(profile.name, list.map((p) => p.name));
  return { list: [...list, { ...profile, name }], name };
}
