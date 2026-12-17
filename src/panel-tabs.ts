// TB-01 to TB-09: the side panels' tabs. For each panel and shape, which tabs
// there are, in UI-10's and UI-12's order, and which parts of the page each
// shows; and the choices the page makes about them: the tab that stays chosen
// when the shape changes (TB-04), the button a key moves to (TB-07), the mark
// a message puts on a button and its name (TB-05), and what the page remembers
// between visits (TB-06). The parts are the elements of web/index.html with
// these ids: whole sections, or groups of a section's settings.

import type { KeyValueStore } from './tone-store.js';

export type PanelName = 'inputs' | 'outputs';
export type ShapeName = 'cylinder' | 'nightlight' | 'dome' | 'colour';
export const PANELS: readonly PanelName[] = ['inputs', 'outputs'];
export const SHAPE_NAMES: readonly ShapeName[] = ['cylinder', 'nightlight', 'dome', 'colour'];

export interface PanelTab {
  /** Unique in its panel. A tab with the same id for two shapes is the same tab (TB-04). */
  readonly id: string;
  /** One or two words (TB-02). */
  readonly label: string;
  /** The ids of the parts it shows; the page shows them in its own order. */
  readonly parts: readonly string[];
  /** A tab of the shape's own settings (TB-04), rather than one every shape has. */
  readonly own?: true;
}

const tab = (id: string, label: string, parts: readonly string[], extra: { own?: true } = {}): PanelTab =>
  Object.freeze({ id, label, parts: Object.freeze([...parts]), ...extra });
const own = (id: string, label: string, parts: readonly string[]): PanelTab => tab(id, label, parts, { own: true });

// Inputs (UI-10): Project, Shape and Photo; the shape's own settings; Tone, with Reset tone (TB-10); and Filament
// (SF-30): the filament profile in use, and the buttons of the saved profiles' section (SF-01) and of Calibrate a
// filament (TB-11), which open in the middle of the page.
const START = ['project-section', 'shape-section', 'photo-section'];
const TONE = [
  tab('tone', 'Tone', ['part-tone-intro', 'part-tone-thickness', 'tone-curve-field', 'part-tone-reset']),
  // AT-01: Auto tone starts the Adjust tab. The page hides it for the color panel, as it does polarity (CO-12).
  tab('tone-adjust', 'Adjust', ['part-tone-auto', 'polarity-field', 'part-tone-adjust']),
];
const FILAMENT = tab('filament', 'Filament', ['calibration']);
const OWN: Record<ShapeName, readonly PanelTab[]> = {
  cylinder: [
    own('cy-size', 'Size', ['part-cy-size', 'part-cy-photo']),
    own('cy-border', 'Border', ['part-cy-border', 'part-cy-pitch']),
    own('cy-fitter', 'Fitter', ['part-cy-fitter', 'part-cy-hub']),
    own('cy-spokes', 'Spokes', ['part-cy-spokes']),
  ],
  nightlight: [
    own('nl-size', 'Size', ['part-nl-key', 'part-nl-size']),
    own('nl-clip', 'Clip', ['part-nl-clip']),
    own('nl-standoff', 'Standoff', ['part-nl-arm']),
    own('nl-picture', 'Picture', ['part-nl-photo']),
  ],
  dome: [
    own('dm-holder', 'Holder', ['part-dm-holder']),
    own('dm-bulb', 'Bulb', ['part-dm-bulb', 'part-dm-drop']),
    own('dm-globe', 'Globe', ['part-dm-sphere', 'part-dm-kind', 'dm-layout-field', 'dm-back-field']),
    own('dm-circle', 'Circle', ['dm-circle-field', 'dm-manual-row']),
    own('dm-place', 'Place', ['part-dm-place', 'part-dm-relief']),
    own('dm-neck', 'Neck', ['part-dm-neck']),
    own('dm-vent', 'Vent', ['part-dm-vent']),
    own('dm-finish', 'Finish', ['part-dm-finish']),
    // DM-50 v1.16: the border's width, style and thickness, after Finish, so that Finish fits TB-03's sizes with the point angle showing.
    own('dm-border', 'Border', ['part-dm-border']),
  ],
  colour: [
    own('cp-size', 'Size', ['part-cp-intro', 'part-cp-size']),
    own('cp-layers', 'Layers', ['part-cp-border', 'part-cp-layers']),
    own('cf-filaments', 'Filaments', ['part-cf-intro', 'part-cf-slots']),
    own('cf-mix', 'Mix', ['part-cf-mix-wheel', 'part-cf-mix']),
  ],
};
// A Preset choice loads the photo, so it sits with Photo: the dome's (DM-80), the nightlight shade's and the color
// panel's (MP-01), and the cylinder's (GW-01).
const START_PARTS: Record<ShapeName, readonly string[]> = {
  cylinder: [...START, 'cy-preset-field'],
  nightlight: [...START, 'nl-preset-field'],
  dome: [...START, 'dm-preset-field'],
  colour: [...START, 'cp-preset-field'],
};

// Outputs (UI-12): Lighting; Export, with the Model section's status, warnings and refusals beside the Export button
// (TB-09); the model's facts and the validator's one-line result, whose list opens over the preview (TB-12); Save
// project. The calibration strips export from the calibration, in the middle of the page (TB-11).
const OUTPUTS: readonly PanelTab[] = [
  tab('lamp', 'Lamp', ['part-lt-lamp']),
  tab('light', 'Light', ['part-lt-light']),
  tab('export', 'Export', ['part-model-status', 'warnings', 'part-ex-main', 'part-ex-notes']),
  tab('model', 'Model', ['part-model-facts', 'part-model-checks']),
  tab('project', 'Project', ['part-ex-project']),
];

const TABS: Record<PanelName, Record<ShapeName, readonly PanelTab[]>> = {
  inputs: Object.fromEntries(
    SHAPE_NAMES.map((s) => [s, Object.freeze([tab('start', 'Start', START_PARTS[s]), ...OWN[s], ...TONE, FILAMENT])]),
  ) as Record<ShapeName, readonly PanelTab[]>,
  outputs: Object.fromEntries(SHAPE_NAMES.map((s) => [s, OUTPUTS])) as Record<ShapeName, readonly PanelTab[]>,
};

/** TB-01, TB-02: the panel's tabs for the shape, in order. */
export function tabsFor(panel: PanelName, shape: ShapeName): readonly PanelTab[] {
  return TABS[panel][shape];
}

/** Every part any tab of the panel shows, for any shape. */
export function allParts(panel: PanelName): string[] {
  const parts = new Set<string>();
  for (const s of SHAPE_NAMES) for (const t of tabsFor(panel, s)) for (const p of t.parts) parts.add(p);
  return [...parts];
}

/**
 * TB-04: the tab chosen once the shape changes. A tab the new shape also has
 * stays chosen; otherwise the first tab of the new shape's own settings, or,
 * in a panel with none, its first tab.
 */
export function tabAfterShapeChange(panel: PanelName, chosen: string, shape: ShapeName): string {
  const tabs = tabsFor(panel, shape);
  if (tabs.some((t) => t.id === chosen)) return chosen;
  return (tabs.find((t) => t.own) ?? tabs[0]).id;
}

/** TB-06: the tab a panel opens at for the shape: the one remembered, if the shape has it, else the first. */
export function openingTab(panel: PanelName, shape: ShapeName, remembered: string | undefined): string {
  const tabs = tabsFor(panel, shape);
  return tabs.some((t) => t.id === remembered) ? remembered! : tabs[0].id;
}

/**
 * TB-07: the button a key moves to from button `index` of `count`: the arrows
 * to the next or previous, round from the last to the first and back, and Home
 * and End to the first and last. Null for any other key.
 */
export function tabKeyTarget(key: string, index: number, count: number): number | null {
  if (key === 'ArrowRight') return (index + 1) % count;
  if (key === 'ArrowLeft') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

export type TabMark = 'bad' | 'warn' | null;

/** TB-05: a refusal marks the button over a warning. */
export function tabMark(messages: readonly { bad: boolean }[]): TabMark {
  if (messages.some((m) => m.bad)) return 'bad';
  return messages.length > 0 ? 'warn' : null;
}

/** TB-05: the button's accessible name, which says what its content holds. */
export function tabName(label: string, mark: TabMark): string {
  return mark === 'bad' ? `${label}, with a refusal` : mark === 'warn' ? `${label}, with a warning` : label;
}

// TB-06: each panel's chosen tab for each shape, in the browser's local
// storage, as UI-05 keeps the folds. A browser that blocks storage opens each
// panel at its first tab.
export const TABS_KEY = 'lithophun.tabs.v1';
export type ChosenTabs = Record<PanelName, Partial<Record<ShapeName, string>>>;

export function loadTabs(store: KeyValueStore | null): ChosenTabs {
  const chosen: ChosenTabs = { inputs: {}, outputs: {} };
  try {
    const value: unknown = JSON.parse(store?.getItem(TABS_KEY) ?? 'null');
    if (!value || typeof value !== 'object') return chosen;
    for (const panel of PANELS) {
      const kept = (value as Record<string, unknown>)[panel];
      if (!kept || typeof kept !== 'object') continue;
      for (const shape of SHAPE_NAMES) {
        const id = (kept as Record<string, unknown>)[shape];
        if (typeof id === 'string' && tabsFor(panel, shape).some((t) => t.id === id)) chosen[panel][shape] = id;
      }
    }
  } catch {
    // unreadable or blocked: every panel opens at its first tab
  }
  return chosen;
}

export function saveTabs(store: KeyValueStore | null, chosen: ChosenTabs): void {
  try {
    store?.setItem(TABS_KEY, JSON.stringify(chosen));
  } catch {
    // blocked or full: the page works without remembering
  }
}
