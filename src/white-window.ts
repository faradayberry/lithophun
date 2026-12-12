// FC-21: the White window's settings: the white rectangle's width and height,
// as percentages of the screen, and its brightness, from 50% to 100% white.
// Kept free of the page so the tests can run it.

import type { KeyValueStore } from './tone-store.js';

export interface WhiteWindow {
  width: number;
  height: number;
  brightness: number;
}

/** FC-21: the first time, 60% of the screen's width and 30% of its height, at 100%. */
export const WHITE_WINDOW_DEFAULTS: Readonly<WhiteWindow> = Object.freeze({ width: 60, height: 30, brightness: 100 });
export const WHITE_WINDOW_KEY = 'lithophun.whitewindow.v1';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));

/** Whole percentages: width and height from 5 to 100, brightness from 50 to 100. */
export function clampWhiteWindow(w: WhiteWindow): WhiteWindow {
  const ok = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  return {
    width: clamp(ok(w.width, WHITE_WINDOW_DEFAULTS.width), 5, 100),
    height: clamp(ok(w.height, WHITE_WINDOW_DEFAULTS.height), 5, 100),
    brightness: clamp(ok(w.brightness, WHITE_WINDOW_DEFAULTS.brightness), 50, 100),
  };
}

/** FC-21: the last values, or the first time's. */
export function loadWhiteWindow(store: KeyValueStore | null): WhiteWindow {
  try {
    const v: unknown = JSON.parse(store?.getItem(WHITE_WINDOW_KEY) ?? 'null');
    if (v && typeof v === 'object') return clampWhiteWindow(v as WhiteWindow);
  } catch {
    // unreadable or blocked: the first time's values
  }
  return { ...WHITE_WINDOW_DEFAULTS };
}

export function saveWhiteWindow(store: KeyValueStore | null, w: WhiteWindow): void {
  try {
    store?.setItem(WHITE_WINDOW_KEY, JSON.stringify(clampWhiteWindow(w)));
  } catch {
    // blocked or full: the window still works, without remembering
  }
}

/** FC-21: the arrow keys. Left and right narrow and widen the rectangle, down and up shorten and heighten it, by 1% (10% with Shift). */
export function arrowKey(w: WhiteWindow, key: string, shift: boolean): WhiteWindow | null {
  const step = shift ? 10 : 1;
  if (key === 'ArrowLeft') return clampWhiteWindow({ ...w, width: w.width - step });
  if (key === 'ArrowRight') return clampWhiteWindow({ ...w, width: w.width + step });
  if (key === 'ArrowDown') return clampWhiteWindow({ ...w, height: w.height - step });
  if (key === 'ArrowUp') return clampWhiteWindow({ ...w, height: w.height + step });
  return null;
}
