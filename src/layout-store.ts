// UI-05: the page remembers which side panels are folded, in the browser's
// local storage. A browser that blocks storage gets both panels unfolded.

import type { KeyValueStore } from './tone-store.js';

export const LAYOUT_KEY = 'lithophun.layout.v1';

export interface FoldedPanels {
  inputs: boolean;
  outputs: boolean;
}

export function loadFolded(store: KeyValueStore | null): FoldedPanels {
  try {
    const value: unknown = JSON.parse(store?.getItem(LAYOUT_KEY) ?? 'null');
    if (value && typeof value === 'object') {
      const v = value as Record<string, unknown>;
      return { inputs: v.inputs === true, outputs: v.outputs === true };
    }
  } catch {
    // unreadable or blocked: fall through to the defaults
  }
  return { inputs: false, outputs: false };
}

export function saveFolded(store: KeyValueStore | null, folded: FoldedPanels): void {
  try {
    store?.setItem(LAYOUT_KEY, JSON.stringify({ inputs: folded.inputs, outputs: folded.outputs }));
  } catch {
    // blocked or full: the page works without remembering
  }
}
