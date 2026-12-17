// The default tone curve on the page (default curve addendum v1.0, DC-01 to DC-05): Linear with the generic white,
// Perceptual with any other filament, however it came. When the filament in use changes, a curve that reads the
// default for the filament before takes the default for the new one; a curve the user chose stays (DC-03). While a
// preset that set the tone is in force and the curve still reads what it set, the curve the page kept for the preset's
// end follows in its place (DC-04). The Node command keeps Linear. These are plain functions of what the page has;
// web/main.ts reads and writes the fields.

import type { ToneCurve } from './photo.js';
import type { ProfileSpec } from './profile.js';
import type { PresetToneKept } from './preset-tone.js';

/** DC-01: the default of the tone curve for the filament in use: Linear with the generic white, Perceptual with any other. */
export const defaultCurve = (profile: ProfileSpec): ToneCurve => (profile.kind === 'generic-white' ? 'linear' : 'perceptual');

/** The curve as its choice names it, for DC-06's sentence. */
export const CURVE_NAMES: Readonly<Record<ToneCurve, string>> = Object.freeze({ linear: 'Linear', transmission: 'Transmission', perceptual: 'Perceptual' });

/**
 * DC-03, DC-04: the filament in use has changed, from one whose default curve is `before` to one whose default is
 * `now`. A curve that reads `before` takes `now`; any other curve, which the user chose, stays. With a preset in force
 * that set the tone (`kept`), the curve the page kept for its end follows the same way, and the curve shown follows
 * only if it no longer reads what the preset set: so the preset stays on Perceptual, and what comes back at its end is
 * right for the filament then in use. The curve shown and what is kept, as they are then.
 */
export function curveFollows(curve: string, before: ToneCurve, now: ToneCurve, kept: PresetToneKept | null): { curve: string; kept: PresetToneKept | null } {
  if (before === now) return { curve, kept };
  const follow = (c: string) => (c === before ? now : c);
  if (kept === null) return { curve: follow(curve), kept };
  const keptCurve = follow(kept.before.curve);
  return {
    curve: curve === kept.set.curve ? curve : follow(curve),
    kept: keptCurve === kept.before.curve ? kept : { ...kept, before: { ...kept.before, curve: keptCurve } },
  };
}
