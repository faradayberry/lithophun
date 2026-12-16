// Adding the photo to a saved white profile that has none (LB-21, LB-28, LB-29),
// and a photo chosen with a profile file (LB-18). The calibration reads the
// photo as it always does; while it adds the photo to a profile "A", its table
// sets each step's T beside the one saved in "A", and its button Add the photo
// makes the copy that the library keeps (LB-10, LB-11) and reads it again, as
// the review page does for LB-41 (e). The page shows what this works out; the
// tests run it too.

import { readStrip, type Pt, type StepReading, type StripPhoto, type StripReading } from './calibrate.js';
import { plain } from './page-text.js';

/** A white profile that a photo is being added to: its name when that began, and its points (FC-40). */
export interface PhotoTarget {
  name: string;
  points: readonly (readonly [number, number])[];
}

/** LB-28, LB-29: a T may differ from the saved one by this much, as a fraction of it, as LB-41 (e) counts it. */
export const WITHIN = 0.02;

/** LB-28 (1): the line that starts step 3 while the calibration adds the photo to "A". */
export const addingLine = (name: string): string =>
  `Adding the photo to "${name}". Click the strip's four corners, as you did when you measured it. The photo is added if each step's T is within 2% of the value saved in "${name}".`;

/** LB-28 (3): the button, and the line between it and the field Profile name. */
export const addButtonText = (name: string): string => `Add the photo to "${name}"`;
export const OWN_PROFILE = 'Or save this reading as a profile of its own:';

/** LB-28 (2): the two more columns' heads. */
export const COMPARED_HEADS = ['Saved, T', 'Difference'] as const;

/** LB-28 (2): a difference in per cent, with one decimal and its sign, a plus sign or a minus sign (U+2212), as in "+1.3%" and "−0.4%". */
export function differenceText(difference: number): string {
  const tenths = Number((100 * difference).toFixed(1));
  return `${tenths < 0 ? '−' : '+'}${Math.abs(tenths).toFixed(1)}%`;
}

/** The T of a profile's point at a thickness; undefined where it has none. */
const savedAt = (points: PhotoTarget['points'], t: number): number | undefined => points.find(([u]) => Math.abs(u - t) < 1e-9)?.[1];

/**
 * LB-28 (2): a step's two more cells: "Saved, T", the T of "A"'s point at the step's thickness, written as the T column
 * writes T; and "Difference", (T − saved T) / saved T. Each holds "—" where it has nothing to show: "Saved, T" where
 * "A" has no point at the step's thickness, "Difference" also where the step is left out. `bad`: the difference is
 * more than 2% either way.
 */
export function comparedCells(step: Pick<StepReading, 't' | 'T' | 'kept'>, points: PhotoTarget['points']): { saved: string; difference: string; bad: boolean } {
  const saved = savedAt(points, step.t);
  if (saved === undefined) return { saved: '—', difference: '—', bad: false };
  const savedText = saved.toFixed(4);
  if (!step.kept || !Number.isFinite(step.T)) return { saved: savedText, difference: '—', bad: false };
  const difference = step.T / saved - 1;
  return { saved: savedText, difference: differenceText(difference), bad: !(Math.abs(difference) <= WITHIN) };
}

/** LB-29 (c) to (e): why the copy, read again, does not fit "A"; or that it does. */
export type PhotoFit =
  | { fits: true }
  /** (c): the steps kept are not at the thicknesses of "A"'s points: as many as "A" has, or not. */
  | { fits: false; why: 'steps'; has: number; keeps: number }
  /** (d): the copy is refused, under FC-38 (b) to (d), with that refusal's text. */
  | { fits: false; why: 'refused'; refusal: string }
  /** (e): the step with the largest difference, and that difference. */
  | { fits: false; why: 'differs'; step: number; difference: number };

/**
 * LB-29: reads the copy again by FC-30 to FC-40, from its corners, as the review page does for LB-41 (e). It fits "A"
 * when the strip keeps steps at the thicknesses of "A"'s points and no others, is not refused under FC-38 (b) to (d),
 * and gives each T_n within 2% of "A"'s. FC-38 (a) is left out, as LB-12 and LB-41 (e) leave it out; a refusal under
 * FC-35 or I-15 leaves nothing to compare, and fails as (d) does.
 */
export function photoFit(copy: StripPhoto, corners: readonly Pt[], points: PhotoTarget['points']): PhotoFit {
  let reading: StripReading;
  try {
    reading = readStrip(copy, corners);
  } catch (error) {
    return { fits: false, why: 'refused', refusal: error instanceof Error ? error.message : String(error) };
  }
  const kept = reading.steps.filter((s) => s.kept);
  if (kept.length !== points.length || kept.some((s, k) => Math.abs(s.t - points[k][0]) >= 1e-9)) {
    return { fits: false, why: 'steps', has: points.length, keeps: kept.length };
  }
  const refusal = reading.refusals.find((_, k) => reading.cases[k] !== 'a');
  if (refusal !== undefined) return { fits: false, why: 'refused', refusal };
  let worst = -1, largest = -1;
  kept.forEach((s, k) => {
    const size = Math.abs(s.T / points[k][1] - 1);
    if (!(size <= largest)) [worst, largest] = [k, Number.isNaN(size) ? Infinity : size];
  });
  if (largest > WITHIN) return { fits: false, why: 'differs', step: kept[worst].step, difference: kept[worst].T / points[worst][1] - 1 };
  return { fits: true };
}

/** A text as a sentence: with its end mark. */
const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);

/** LB-29 (a), (b) and (f). */
export const goneText = (name: string): string => `"${name}" is no longer saved in this browser, so the photo was not added.`;
export const NO_JPEG = 'This browser cannot make the copy of the photo that the library needs, so the photo was not added.';
export const STORAGE_FULL = "The photo was not added, because this browser's storage is full. Delete profiles you no longer need, after saving their files, and try again.";

/** LB-29 (c) to (e): why the photo was not added to "A", named as it is when the button is pressed. */
export function unfitText(name: string, fit: Exclude<PhotoFit, { fits: true }>): string {
  switch (fit.why) {
    case 'steps':
      return fit.has === fit.keeps
        ? `"${name}" was not measured with this strip, so this photo cannot be added to it.`
        : `"${name}" has ${fit.has} steps, and this reading keeps ${fit.keeps}. Check the corners, or choose the photo that "${name}" was measured from.`;
    case 'refused':
      return `Read again from the copy that the library keeps, the strip is refused: ${sentence(plain(fit.refusal))} Move a corner slightly, then try again.`;
    case 'differs':
      return (
        `At step ${fit.step}, this reading differs from "${name}" by ${differenceText(fit.difference)}, and the library allows 2%. ` +
        `Drag the corners onto the strip's outer corners, or choose the photo that "${name}" was measured from.`
      );
  }
}

/** LB-29: what the section says once the photo is added. */
export const addedText = (name: string): string => `"${name}" now has its photo. Its values stay as they were.`;

// ---- LB-21: Submit to library on a profile that has no photo.

/** LB-21: the message when the library has the profile's points already: under the entry's name, and the profile's if it differs. */
export const inLibraryText = (name: string, entry: string): string =>
  name === entry ? `"${entry}" is in the Lithophun library already.` : `"${name}" is in the Lithophun library already, as "${entry}".`;

/** LB-21: what the card says in place of its buttons, the last as a hint. */
export const needsPhotoText = (name: string): [string, string, string] => [
  `"${name}" has no photo yet. The library needs the photo of the calibration strip it was measured from.`,
  `Choose that photo with Add photo, then click the strip's four corners on it, as you did when you measured it. If the reading matches "${name}", the photo is added, and the form for the library opens.`,
  'If you no longer have that photo, calibrate the filament again with a new photo of its strip, and submit the new profile.',
];

// ---- LB-18: a photo chosen with the profile files.

/** LB-18: whether a file's bytes are a PNG or a JPEG photo, by their signature. */
export function isPhoto(bytes: Uint8Array): boolean {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) || (bytes.length >= 8 && png.every((b, k) => bytes[k] === b));
}

/** LB-18: the message's end when the profile has its photo already. */
export const notUsedHere = (photo: string): string => `It has its photo already, so ${photo} was not used.`;

/** LB-18: the message's end when a photo is chosen in any other way; `photos` listed as SF-13 lists names. */
export const notUsed = (photos: string): string => `Not used: ${photos}. A photo can be loaded only together with the one profile file it belongs to.`;
