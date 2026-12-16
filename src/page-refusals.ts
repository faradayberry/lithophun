// The page while something is refused (RF-01 to RF-05 of the page refusals
// addendum). A job refused only for its triangle count is still previewed
// (RF-01, RF-02). While the settings are refused for any other reason, the
// view keeps only a preview of the shape and the photo now chosen (RF-03). A
// slider's ends follow the other setting's last accepted value, not a refused
// one (RF-04).

import { NO_LIMITS, PitchRefusal, type TriangleLimits } from './limits.js';
import { Refusal } from './refusal.js';
import { checkSettings, CYLINDER_DEFAULTS, type CylinderSettings } from './cylinder.js';
import { checkNightlight, NIGHTLIGHT_DEFAULTS, type NightlightSettings } from './nightlight.js';
import { checkDome, DOME_DEFAULTS, type DomeSettings } from './dome.js';
import { checkColourPanel, COLOUR_PANEL_DEFAULTS, type ColourPanelSettings } from './colour-panel.js';

/** What the shape's checks say of the settings as they stand (UI-13, RF-01). */
export type CheckOutcome =
  | { state: 'accepted'; warnings: string[] }
  /** RF-01: refused only because the triangle count is over this device's refusal level; the refusal's pitch is its offer. */
  | { state: 'over'; refusal: PitchRefusal }
  | { state: 'refused'; refusal: Refusal };

/**
 * RF-01: runs the shape's checks with this device's levels and, when they
 * refuse for WR-31, again with none. A WR-31 refusal that the second run does
 * not follow with another is a refusal for the triangle count only. The
 * refusal the page shows is always the first run's, as before (RF-05). An
 * error that is no refusal is thrown.
 */
export function checkOutcome(check: (limits: TriangleLimits) => { warnings: string[] }, limits: TriangleLimits): CheckOutcome {
  try {
    return { state: 'accepted', warnings: check(limits).warnings };
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    if (!(error instanceof PitchRefusal) || error.rule !== 'WR-31') return { state: 'refused', refusal: error };
    try {
      check(NO_LIMITS);
    } catch (other) {
      if (!(other instanceof Refusal)) throw other;
      return { state: 'refused', refusal: error };
    }
    return { state: 'over', refusal: error };
  }
}

export type ShapeName = 'cylinder' | 'nightlight' | 'dome' | 'colour';

/** The shape's settings checks, at the given triangle levels; `aspect` is the photo's width over its height. */
export function checkShape(shape: ShapeName, settings: object, aspect: number, levels: TriangleLimits): { warnings: string[] } {
  const s = { ...settings, limits: levels };
  return shape === 'cylinder' ? checkSettings({ ...CYLINDER_DEFAULTS, ...s } as CylinderSettings, aspect)
    : shape === 'nightlight' ? checkNightlight({ ...NIGHTLIGHT_DEFAULTS, ...s } as NightlightSettings, aspect)
    : shape === 'colour' ? checkColourPanel({ ...COLOUR_PANEL_DEFAULTS, ...s } as ColourPanelSettings, aspect)
    : checkDome({ ...DOME_DEFAULTS, ...s } as DomeSettings);
}

/** RF-01: what the shape's checks say of the job's settings at this device's levels. */
export function shapeOutcome(shape: ShapeName, settings: object, aspect: number, limits: TriangleLimits): CheckOutcome {
  return checkOutcome((levels) => checkShape(shape, settings, aspect, levels), limits);
}

/**
 * RF-02: the pitch whose preview stands in for the print's while the job is
 * refused only for its triangle count: the pitch its refusal offers, the
 * smallest at which the job falls to the level. Null for any other job, and
 * where no levels are given.
 */
export function offeredPitch(shape: ShapeName, settings: object, aspect: number, limits: TriangleLimits | undefined): number | null {
  if (!limits) return null;
  const outcome = shapeOutcome(shape, settings, aspect, limits);
  return outcome.state === 'over' ? outcome.refusal.pitch : null;
}

/** RF-03: what the empty view says while a setting is refused. */
export const NO_PREVIEW = 'No preview while a setting is refused.';

/** What a preview is of: the shape, and the photo, as `photoKey` names it. */
export interface PreviewSubject {
  shape: string;
  photo: string;
}

/**
 * RF-03: the photo's name for this rule: the same preset, or the same file,
 * by its name, size and time. A preset's picture is a file made anew each time
 * it is loaded, so it is known by its own name; the Mona Lisa's two pictures
 * are two photos (MP-06).
 */
export function photoKey(file: { name: string; size: number; lastModified: number }, preset: string | null = null): string {
  return preset !== null ? `preset:${preset}` : `file:${file.name}|${file.size}|${file.lastModified}`;
}

/**
 * RF-03: while the settings are refused for a reason other than the triangle
 * count, the view keeps its preview, with its line, only if it was built for
 * the shape and the photo now chosen. Otherwise the view and its line are
 * emptied, and the view says NO_PREVIEW.
 */
export function keepsPreview(inView: PreviewSubject | null, chosen: PreviewSubject | null): boolean {
  return inView !== null && chosen !== null && inView.shape === chosen.shape && inView.photo === chosen.photo;
}

/**
 * RF-04: each setting's last accepted value, for the slider ends that follow
 * it (UI-23). While a refusal shows beside a setting (UI-13), its value counts
 * as refused, and the ends that follow it stay where its last accepted value
 * put them; until it has had one, they follow its default. A value is accepted
 * when the shape's checks have run on it and no refusal shows beside it. With
 * no check run, as with no photo, no refusal shows, and the ends follow the
 * values as they stand.
 */
export class AcceptedValues {
  private readonly last = new Map<string, number>();
  private refused = new Set<string>();

  /** The settings a refusal now shows beside; none when no refusal shows. */
  showRefused(ids: Iterable<string>): void {
    this.refused = new Set(ids);
  }

  /** The shape's checks ran on these values: each that no refusal shows beside, and that is a number, is accepted. */
  checked(values: Iterable<readonly [string, number]>): void {
    for (const [id, v] of values) if (!this.refused.has(id) && Number.isFinite(v)) this.last.set(id, v);
  }

  /** Whether a refusal now shows beside the setting. */
  isRefused(id: string): boolean {
    return this.refused.has(id);
  }

  /** The value an end that follows `id` reads: its own, or while it is refused, its last accepted value or else its default. */
  value(id: string, current: number, byDefault: () => number): number {
    if (!this.refused.has(id)) return current;
    return this.last.get(id) ?? byDefault();
  }
}
