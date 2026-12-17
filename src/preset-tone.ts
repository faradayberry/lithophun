// Each preset's own tone (preset tone addendum v1.0, TP-02 to TP-07, with AP-10's values for the Mona Lisa and the
// Great Wave from Auto tone for photos and art v1.0). A preset of a white shape, the Mona Lisa on the
// nightlight shade, the Great Wave on the cylinder or one of the dome's eleven maps, sets the Perceptual curve and its
// own brightness, contrast and gamma (TP-05) when its picture becomes the photo, for the filament in use: the generic
// white's values, or the Sunlu library entry's for any profile with that entry's points (TP-02). It keeps the four
// values that were there and sets its own only once while it is in force (TP-03). It moves to the other filament's
// values when the filament in use changes and the four still read what it set (TP-04). As it ends, each of the four
// that still reads what it set goes back to what it kept (TP-07): MP-10's rule for Saturation and GW-04's for the
// cylinder's settings, applied to these four.
//
// What a preset kept of the tone is held apart from the presets' state of src/picture-presets.ts, which forgets the
// preset the moment it ends: so the page can still put the four back once it has ended, before anything else is set
// (TP-07: a project's own settings come after). These are plain functions of what the page has; web/main.ts reads and
// writes the fields.

import type { ProfileSpec } from './profile.js';
import type { PresetId, PresetPicture, PresetState } from './picture-presets.js';
import { formatValue } from './slider.js';

/** TP-02: the four values a preset sets, as their fields read: the tone curve's choice, and brightness, contrast and gamma as their boxes show them. */
export interface PresetTone {
  readonly curve: string;
  readonly brightness: string;
  readonly contrast: string;
  readonly gamma: string;
}

/** The four, in the order the page shows them. */
export const PRESET_TONE_KEYS: readonly (keyof PresetTone)[] = Object.freeze(['curve', 'brightness', 'contrast', 'gamma']);

/**
 * TP-03, TP-04: what a preset in force set of the tone: the preset, the picture whose values it set (the Mona Lisa's
 * on the nightlight shade, whatever the shape now), the four as they read just before it set them, kept, and the four
 * it set last.
 */
export interface PresetToneKept {
  readonly preset: PresetId;
  readonly picture: string;
  readonly before: PresetTone;
  readonly set: PresetTone;
}

/** TP-02: the filaments a preset has values for. Any other filament takes the generic white's. */
export type ToneFilament = 'generic' | 'sunlu';

/** TP-02: the library entry whose values the second column of TP-05 gives (library/sunlu-pla-meta-white-bambu-x1c-202-0-4.json). */
export const SUNLU_NAME = 'Sunlu PLA Meta White Bambu X1C 202 0.4';
/** TP-02: that entry's (t, T) pairs, t rising. */
export const SUNLU_POINTS: readonly (readonly [number, number])[] = Object.freeze([
  [0.4, 0.510244], [0.8, 0.398289], [1.2, 0.310318], [1.6, 0.244281], [2, 0.198695], [2.4, 0.172979],
  [2.8, 0.144812], [3.2, 0.128075], [3.6, 0.114217], [4, 0.101249], [4.4, 0.088875], [4.8, 0.071657],
].map((p) => Object.freeze(p) as readonly [number, number]));

/**
 * TP-02: which filament's values the profile in use takes: the Sunlu profile's for any profile, saved or from the
 * library and whatever its name, whose (t, T) pairs are that entry's; the generic white's for every other.
 */
export function toneFilament(profile: ProfileSpec): ToneFilament {
  if (profile.kind !== 'stored') return 'generic';
  const points = [...profile.points].sort((a, b) => a[0] - b[0]);
  const same = points.length === SUNLU_POINTS.length && points.every(([t, T], k) => t === SUNLU_POINTS[k][0] && T === SUNLU_POINTS[k][1]);
  return same ? 'sunlu' : 'generic';
}

/** Brightness, contrast and gamma. */
type Values = readonly [brightness: number, contrast: number, gamma: number];
const both = (values: Values): Readonly<Record<ToneFilament, Values>> => Object.freeze({ generic: values, sunlu: values });

/**
 * TP-05: each preset's brightness, contrast and gamma for the generic white, then for the Sunlu profile, by its
 * picture (src/picture-presets.ts). Each is Auto tone's winner for that picture and filament under TP-06's settings
 * (TQ-01): for the Mona Lisa and the Great Wave, the search for photos and art (AP-10, AQ-01); for the dome's maps,
 * version 1.3's. The Mona Lisa on the color panel has none: that shape's tone works channel by channel (CO-12).
 */
export const PRESET_TONES: Readonly<Record<string, Readonly<Record<ToneFilament, Values>>>> = Object.freeze({
  'mona-lisa-nightlight': both([-0.02, 0.15, 1.07]),
  'great-wave': both([-0.2, 0.1, 0.62]),
  moon: Object.freeze({ generic: [0, 0.1, 0.35], sunlu: [0, 0.1, 0.38] }),
  earth: both([-0.18, 0.1, 2.46]),
  mars: Object.freeze({ generic: [-0.18, 0.1, 0.76], sunlu: [-0.18, 0.1, 0.81] }),
  jupiter: both([-0.14, 0.15, 1.32]),
  mercury: Object.freeze({ generic: [0.04, 0.3, 0.71], sunlu: [0.04, 0.3, 0.66] }),
  io: both([-0.1, 0.2, 0.71]),
  europa: Object.freeze({ generic: [-0.14, 0.25, 0.57], sunlu: [-0.14, 0.25, 0.62] }),
  ganymede: both([-0.04, 0.2, 0.81]),
  callisto: both([-0.06, 0.25, 1.41]),
  enceladus: both([-0.32, 0.45, 0.66]),
  pluto: Object.freeze({ generic: [0.12, 0.2, 0.31], sunlu: [0.12, 0.2, 0.33] }),
} satisfies Record<string, Readonly<Record<ToneFilament, Values>>>);

/** TP-02: every preset sets the Perceptual curve. */
export const PRESET_CURVE = 'perceptual';

/**
 * TP-02, TP-05: the four values a preset's picture sets for a filament, each number as its box shows it (as Auto tone
 * writes its values, AT-03); null for a picture that sets none.
 */
export function presetTone(picture: string, filament: ToneFilament): PresetTone | null {
  if (!Object.hasOwn(PRESET_TONES, picture)) return null;
  const [brightness, contrast, gamma] = PRESET_TONES[picture][filament];
  return { curve: PRESET_CURVE, brightness: formatValue(brightness), contrast: formatValue(contrast), gamma: formatValue(gamma) };
}

/** TP-04, TP-07: whether one of the four reads what the preset set: the curve by its choice, a number by its value (0.020 reads 0.02). */
function readsAsSet(key: keyof PresetTone, reads: string, set: string): boolean {
  return key === 'curve' ? reads === set : reads.trim() !== '' && Number(reads) === Number(set);
}

/**
 * TP-02, TP-03: once a preset's picture has arrived and is the photo, what the page keeps of the tone: if the preset in
 * force has values of its own for that picture and has not yet set any while in force, the four as they read now are
 * kept, and its values for the filament in use are set (`set`, the values the page writes). Null where nothing is set:
 * for the Mona Lisa's color picture, and while the preset stays in force after it has set its values once, so that a
 * value the user chooses meanwhile lasts, also after a change of shape and back.
 */
export function toneOnArrival(kept: PresetToneKept | null, state: PresetState, picture: PresetPicture, filament: ToneFilament, reads: PresetTone): PresetToneKept | null {
  if (state.inForce !== picture.preset || kept?.preset === picture.preset) return null;
  const set = presetTone(picture.id, filament);
  return set === null ? null : { preset: picture.preset, picture: picture.id, before: { ...reads }, set };
}

/**
 * TP-04: the filament in use has changed from `before` to `now`, as the presets' values go, while a preset that set
 * the tone is in force. If the four still read what it set for the filament before, they take its values for the new
 * filament: what is kept then, with those as `set`. Otherwise they stay as they are, and so does what is kept, the
 * values from before the preset among it: null. Where the preset never set the values for the filament before, because
 * the user had changed one of the four when that filament came, they stay too, also if they read its values for
 * another filament. Null as well where the new filament's values are the old ones.
 */
export function toneForFilament(kept: PresetToneKept | null, before: ToneFilament, now: ToneFilament, reads: PresetTone): PresetToneKept | null {
  if (kept === null || before === now) return null;
  const was = presetTone(kept.picture, before)!;
  if (!PRESET_TONE_KEYS.every((key) => readsAsSet(key, kept.set[key], was[key]) && readsAsSet(key, reads[key], kept.set[key]))) return null;
  const set = presetTone(kept.picture, now)!;
  return PRESET_TONE_KEYS.every((key) => readsAsSet(key, set[key], kept.set[key])) ? null : { ...kept, set };
}

/**
 * TP-07: once the preset that set the tone is no longer in force, in any way that MP-04 gives and whatever the shape,
 * each of the four that still reads what it set goes back to what was kept; one the user has changed stays as they
 * left it. `back` holds the ones that go back, and is empty when none does. Null while that preset is in force, or
 * when none set the tone.
 */
export function toneBack(kept: PresetToneKept | null, inForce: PresetId | null, reads: PresetTone): { back: Partial<PresetTone> } | null {
  if (kept === null || kept.preset === inForce) return null;
  const back: Partial<Record<keyof PresetTone, string>> = {};
  for (const key of PRESET_TONE_KEYS) if (readsAsSet(key, reads[key], kept.set[key])) back[key] = kept.before[key];
  return { back };
}
