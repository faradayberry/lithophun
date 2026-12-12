// The page's colour profiles and slot choices in local storage
// (CO-63 with FC-40 to FC-43): saved, loaded and
// deleted like the white profiles, under keys of their own.

import { BUILTIN_HEX, DEFAULT_SLOTS, normalHex, slotProfile, type BuiltinColour, type ColourProfileSpec, type SlotSpec } from './colour.js';
import { uniqueName, type KeyValueStore } from './tone-store.js';

export const COLOUR_PROFILES_KEY = 'lithophun.colourprofiles.v1';
export const COLOUR_SLOTS_KEY = 'lithophun.colourslots.v1';

function read(store: KeyValueStore | null, key: string): unknown {
  try {
    const text = store?.getItem(key);
    return text ? (JSON.parse(text) as unknown) : null;
  } catch {
    return null;
  }
}

function write(store: KeyValueStore | null, key: string, value: unknown): void {
  try {
    store?.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the page still works, it just does not remember.
  }
}

/** The saved colour profiles, in the order saved. An entry that is not a valid colour profile (I-13, I-15, CO-63) is left out. */
export function loadColourProfiles(store: KeyValueStore | null): ColourProfileSpec[] {
  const saved = read(store, COLOUR_PROFILES_KEY);
  if (!Array.isArray(saved)) return [];
  const list: ColourProfileSpec[] = [];
  for (const entry of saved as Partial<ColourProfileSpec>[]) {
    try {
      if (typeof entry?.name !== 'string' || typeof entry.channels !== 'object' || entry.channels === null) continue;
      const spec: ColourProfileSpec = { kind: 'colour', name: entry.name, channels: entry.channels };
      if (typeof entry.measured === 'string') spec.measured = entry.measured;
      slotProfile(spec);
      if (!list.some((p) => p.name === spec.name)) list.push(spec);
    } catch {
      // Not a valid profile: skipped.
    }
  }
  return list;
}

export function saveColourProfiles(store: KeyValueStore | null, profiles: readonly ColourProfileSpec[]): void {
  write(store, COLOUR_PROFILES_KEY, profiles);
}

/** Adds a colour profile under a name not yet in use; returns the new list and the name given (FC-41). */
export function addColourProfile(list: readonly ColourProfileSpec[], profile: ColourProfileSpec): { list: ColourProfileSpec[]; name: string } {
  const name = uniqueName(profile.name, list.map((p) => p.name));
  return { list: [...list, { ...profile, name }], name };
}

/** A slot as the page remembers it: a built-in, a picked colour, or a saved profile by name. */
export type SlotChoice = { kind: 'builtin'; colour: BuiltinColour } | { kind: 'picked'; hex: string } | { kind: 'saved'; name: string };

export const DEFAULT_SLOT_CHOICES: readonly SlotChoice[] = Object.freeze(DEFAULT_SLOTS.map((s) => ({ ...(s as { kind: 'builtin'; colour: BuiltinColour }) })));

export function loadSlotChoices(store: KeyValueStore | null): SlotChoice[] {
  const saved = read(store, COLOUR_SLOTS_KEY);
  const out = DEFAULT_SLOT_CHOICES.map((c) => ({ ...c })) as SlotChoice[];
  if (!Array.isArray(saved)) return out;
  saved.slice(0, 3).forEach((entry: Partial<{ kind: string; colour: string; hex: string; name: string }>, k: number) => {
    if (entry?.kind === 'builtin' && typeof entry.colour === 'string' && entry.colour in BUILTIN_HEX) out[k] = { kind: 'builtin', colour: entry.colour as BuiltinColour };
    else if (entry?.kind === 'picked' && typeof entry.hex === 'string') {
      try {
        out[k] = { kind: 'picked', hex: normalHex(entry.hex) };
      } catch {
        // Not a colour: the default stays.
      }
    } else if (entry?.kind === 'saved' && typeof entry.name === 'string') out[k] = { kind: 'saved', name: entry.name };
  });
  return out;
}

export function saveSlotChoices(store: KeyValueStore | null, choices: readonly SlotChoice[]): void {
  write(store, COLOUR_SLOTS_KEY, choices);
}

/** CO-06: a remembered choice as the job's slot; a saved profile that is gone gives the slot's default. */
export function slotSpecOf(choice: SlotChoice, saved: readonly ColourProfileSpec[], slot: number): SlotSpec {
  if (choice.kind === 'saved') return saved.find((p) => p.name === choice.name) ?? DEFAULT_SLOTS[slot];
  return choice;
}
