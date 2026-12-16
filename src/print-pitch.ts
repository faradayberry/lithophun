// PP-01 to PP-05: Print pitch, a toggle over the preview that builds the
// preview at the job's own pitch p, in place of PV-07's max(p, longest
// picture side / 1024), so that it shows the samples the export prints. For
// the colour panel it also shows the fine lines that print, in place of the
// colours they blend (CO-35, CO-37). It changes only the preview: it is no job
// setting, and no file holds it (PP-04).

import { COARSE_DIVISIONS, PREVIEW_DIVISIONS, PRINT_DIVISIONS, previewFor } from './preview-mesh.js';
import { outOfMemory } from './limits.js';
import type { PreviewData } from './preview-light.js';
import type { Rgba8 } from './png.js';
import type { KeyValueStore } from './tone-store.js';

export { PRINT_DIVISIONS };

/**
 * PP-02, UI-30, DM-95: the preview grid's divisions. While a slider or a drag
 * moves, the coarse grid, as before; when it stops, the print's pitch while
 * Print pitch is on, else PV-07's.
 */
export function previewDivisions(coarse: boolean, printPitch: boolean): number {
  return coarse ? COARSE_DIVISIONS : printPitch ? PRINT_DIVISIONS : PREVIEW_DIVISIONS;
}

/**
 * RF-02: the preview at the print's pitch of a job over this device's refusal
 * level (WR-31) is built at the pitch its refusal offers, the smallest at
 * which the job falls to the level, so it is never finer than that of a job
 * this device may build. `offered` is that pitch while the job is so refused,
 * else null. Returns the grid's divisions, the pitch to build at, and the
 * print's own pitch when the offer took its place.
 */
export function previewPlan(coarse: boolean, printPitch: boolean, pitch: number, offered: number | null): { divisions: number; pitch: number; over: number | null } {
  const divisions = previewDivisions(coarse, printPitch);
  return divisions === PRINT_DIVISIONS && offered !== null ? { divisions, pitch: offered, over: pitch } : { divisions, pitch, over: null };
}

/** CO-37: what the line says after the colour panel's triangle count while Print pitch is off. */
export const COLORS_BLENDED = 'Colors are shown blended; Print pitch shows the printed lines.';

/**
 * PP-03: the line under the preview: the pitch in use, with "(the print's)"
 * after it while the preview is at the print's pitch, or the coarse grid's
 * note while a slider or the photo moves. RF-02: while the offered pitch took
 * the print's place (`over`, the print's own pitch), "(the print's <p> mm is
 * over the limit)". CO-37: `blended`, the colour panel with Print pitch off,
 * says that its colours are shown blended.
 */
export function previewLine(pitch: number, triangles: number, ms: number, at: { coarse: 'slider' | 'photo' | null; blended?: boolean; print: boolean; over?: number | null; half?: boolean }): string {
  const print = at.over != null ? ` (the print's ${at.over.toFixed(3)} mm is over the limit)` : " (the print's)";
  const note = at.coarse ? ` (coarse, while the ${at.coarse} moves)` : at.print ? print : '';
  // PM-03: the count is of the triangles the preview builds; a twice-round wall built half says so.
  const half = at.half ? ' (half the wall, drawn twice)' : '';
  const blended = at.blended ? ` ${COLORS_BLENDED}` : '';
  return `Preview pitch ${pitch.toFixed(3)} mm${note}, ${triangles.toLocaleString('en-US')} triangles${half}.${blended} Lighting redrawn in ${ms.toFixed(0)} ms.`;
}

/** PP-04: kept on this device, as UI-05 keeps the folds. */
export const PRINT_PITCH_KEY = 'lithophun.printpitch.v1';

/** PP-01, PP-04: on after a visit that left it on; off on a first visit, or where the browser keeps nothing. */
export function loadPrintPitch(store: KeyValueStore | null): boolean {
  try {
    return store?.getItem(PRINT_PITCH_KEY) === 'on';
  } catch {
    return false;
  }
}

export function savePrintPitch(store: KeyValueStore | null, on: boolean): void {
  try {
    store?.setItem(PRINT_PITCH_KEY, on ? 'on' : 'off');
  } catch {
    // blocked or full: Print pitch still works until the page is closed
  }
}

/** PP-05's sentence. */
export const PRINT_PITCH_FAILED = "The preview ran out of memory at the print's pitch, so it is back at its own pitch.";

/** Why a preview at the print's pitch could not be shown. */
export type PreviewFailure = 'memory' | 'context';

/** PM-04's sentence, when the view runs out of memory with Print pitch off. */
export const VIEW_OUT_OF_MEMORY = 'The preview ran out of memory.';

/**
 * PM-04: the 3D view's drawing context reported that it is out of memory,
 * when the mesh was handed to it or drawn. With Print pitch on, as PP-05
 * says: it turns off, with PP-05's sentence, and the preview is built again
 * at PV-07's pitch. With it off, PM-04's sentence, and nothing is built again.
 */
export function afterViewOutOfMemory(printPitch: boolean): { printPitch: boolean; note: string; again: boolean } {
  return printPitch ? { printPitch: false, note: PRINT_PITCH_FAILED, again: true } : { printPitch: false, note: VIEW_OUT_OF_MEMORY, again: false };
}

/**
 * PP-05: a preview built at the print's pitch that ran out of memory, or the
 * 3D view's lost drawing context while Print pitch is on, turns Print pitch
 * off; the page says PP-05's sentence and builds the preview again at PV-07's
 * pitch. Anything else leaves Print pitch as it is. The job is not changed.
 */
export function afterPreviewFailure(printPitch: boolean, failure: PreviewFailure | null): { printPitch: boolean; note: string | null; again: boolean } {
  return printPitch && failure ? { printPitch: false, note: PRINT_PITCH_FAILED, again: true } : { printPitch, note: null, again: false };
}

/**
 * The preview worker's preview: its data, or why it failed. A preview at the
 * print's pitch that ran out of memory fails for 'memory' (PP-05); any other
 * failure gives no reason, and the build that follows reports it. `fail` is
 * the test hook's way to run out of memory on purpose (PE-06).
 */
export function previewAttempt(
  shape: PreviewData['shape'],
  photo: Rgba8,
  settings: object,
  divisions: number,
  fail?: () => void,
): { data: PreviewData; failure: null } | { data: null; failure: PreviewFailure | null } {
  try {
    fail?.();
    return { data: previewFor(shape, photo, settings, divisions), failure: null };
  } catch (error) {
    return { data: null, failure: divisions === PRINT_DIVISIONS && outOfMemory(error) ? 'memory' : null };
  }
}
