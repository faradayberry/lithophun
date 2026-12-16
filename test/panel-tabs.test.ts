// Tabbed side panels (TB-01 to TB-09). TA-01 to TA-06 need a browser and are
// run there; what can be read from the page's files is checked here: which
// tabs each panel has for each shape and what they hold, that every setting
// and control is on a tab, and the rules for choosing among them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { allParts, loadTabs, openingTab, PANELS, saveTabs, SHAPE_NAMES, tabAfterShapeChange, tabKeyTarget, tabMark, tabName, tabsFor, TABS_KEY, type PanelName, type ShapeName } from '../src/panel-tabs.js';
import { LAYOUT_KEY } from '../src/layout-store.js';
import type { KeyValueStore } from '../src/tone-store.js';

const text = async (path: string) => new TextDecoder().decode(await readFile(path));
const html = await text('web/index.html');
const css = await text('web/style.css');
const mainSource = await text('web/main.ts');
const tabsSource = await text('web/tabs.ts');
const calibrationSource = await text('web/calibration.ts');

// ---- The page as a tree: enough of an HTML parser for this page.

interface Node {
  tag: string;
  attrs: Record<string, string>;
  children: Node[];
  parent: Node | null;
  at: number;
}
const VOID = new Set(['input', 'br', 'meta', 'link', 'img', 'hr', 'source', 'col', 'wbr']);
function parse(source: string): Node {
  const root: Node = { tag: '#root', attrs: {}, children: [], parent: null, at: 0 };
  let current = root;
  const re = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z0-9]+)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*\/?>/g;
  for (const m of source.matchAll(re)) {
    if (m[0].startsWith('<!--')) continue;
    if (m[1]) {
      let n: Node | null = current;
      while (n && n.tag !== m[1].toLowerCase()) n = n.parent;
      if (n?.parent) current = n.parent;
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of m[3].matchAll(/([^\s=]+)(?:="([^"]*)")?/g)) attrs[a[1]] = a[2] ?? '';
    const node: Node = { tag: m[2].toLowerCase(), attrs, children: [], parent: current, at: m.index! };
    current.children.push(node);
    if (!VOID.has(node.tag)) current = node;
  }
  return root;
}
const page = parse(html);
const byId = new Map<string, Node>();
const ids: string[] = [];
(function index(n: Node) {
  if (n.attrs.id !== undefined) {
    ids.push(n.attrs.id);
    byId.set(n.attrs.id, n);
  }
  n.children.forEach(index);
})(page);
const within = (n: Node, ancestor: Node) => {
  for (let p: Node | null = n; p; p = p.parent) if (p === ancestor) return true;
  return false;
};
const descendants = (n: Node): Node[] => n.children.flatMap((c) => [c, ...descendants(c)]);

/** The sections a shape shows in a panel: the ones every shape has, and its own. */
const SHAPE_SECTIONS: Record<ShapeName, string[]> = {
  cylinder: ['cylinder-settings'],
  nightlight: ['nightlight-settings'],
  dome: ['dome-settings'],
  colour: ['colour-settings', 'colour-filaments'],
};
const OWN_SECTIONS = Object.values(SHAPE_SECTIONS).flat();
function sectionsFor(panel: PanelName, shape: ShapeName): Node[] {
  const body = byId.get(`${panel}-body`)!;
  return body.children.filter((s) => s.tag === 'section' && (!OWN_SECTIONS.includes(s.attrs.id) || SHAPE_SECTIONS[shape].includes(s.attrs.id)));
}

// ---- TB-01, TB-02: what each panel's tabs hold.

test('TB-01, TB-02: every tab part is on the page once, in its own panel, and no two elements share an id', () => {
  assert.equal(new Set(ids).size, ids.length, `repeated ids: ${ids.filter((id, k) => ids.indexOf(id) !== k)}`);
  for (const panel of PANELS) {
    const body = byId.get(`${panel}-body`)!;
    for (const id of allParts(panel)) {
      const n = byId.get(id);
      assert.ok(n, `${panel}: no element ${id}`);
      assert.ok(within(n, body), `${panel}: ${id} is not in the panel`);
    }
  }
});

test('TB-01, TB-02: each shape\'s tabs, labelled in one or two words, in the order of UI-10 and UI-12', () => {
  for (const panel of PANELS) {
    for (const shape of SHAPE_NAMES) {
      const tabs = tabsFor(panel, shape);
      assert.ok(tabs.length >= 2, `${panel}, ${shape}`);
      assert.equal(new Set(tabs.map((t) => t.id)).size, tabs.length, `${panel}, ${shape}: repeated tab ids`);
      for (const t of tabs) {
        assert.match(t.label, /^[A-Z][a-z]+(?: [a-z]+)?$/, `${t.id}: "${t.label}" is not one or two words`);
        assert.ok(t.parts.length > 0, t.id);
        // A tab shows only what its shape shows.
        const sections = sectionsFor(panel, shape);
        for (const id of t.parts) assert.ok(sections.some((s) => within(byId.get(id)!, s)), `${panel}, ${shape}: ${t.id} shows ${id}, which is not this shape's`);
      }
      // In the page's order: each tab's first part comes after the one before's.
      const firsts = tabs.map((t) => Math.min(...t.parts.map((id) => byId.get(id)!.at)));
      for (let k = 1; k < firsts.length; k++) assert.ok(firsts[k - 1] < firsts[k], `${panel}, ${shape}: ${tabs[k].label} before ${tabs[k - 1].label}`);
    }
  }
  // Inputs open with Project, Shape and Photo together; the shape's own settings follow; then Tone, and Filament.
  for (const shape of SHAPE_NAMES) {
    const tabs = tabsFor('inputs', shape);
    assert.deepEqual(tabs[0].parts.slice(0, 3), ['project-section', 'shape-section', 'photo-section']);
    const own = tabs.map((t) => !!t.own);
    assert.deepEqual(own, tabs.map((_, k) => k >= 1 && k <= own.lastIndexOf(true)), `${shape}: its own tabs come together, after Start`);
    assert.deepEqual(tabs.slice(-3).map((t) => t.id), ['tone', 'tone-adjust', 'filament'], `${shape}: Tone, Adjust, Filament`);
  }
  // Outputs: Lighting's two tabs, Export, Model and Project; no strip tab (TB-11).
  for (const shape of SHAPE_NAMES) assert.deepEqual(tabsFor('outputs', shape).map((t) => t.label), ['Lamp', 'Light', 'Export', 'Model', 'Project']);
});

test('TB-02: every setting, button and message area of every shape is on one of its tabs', () => {
  const CONTROLS = new Set(['input', 'select', 'button', 'canvas', 'table', 'ol', 'ul', 'details', 'textarea']);
  for (const panel of PANELS) {
    for (const shape of SHAPE_NAMES) {
      const parts = new Set(tabsFor(panel, shape).flatMap((t) => [...t.parts]));
      for (const section of sectionsFor(panel, shape)) {
        for (const n of descendants(section)) {
          if (!CONTROLS.has(n.tag) && !(n.attrs.class ?? '').split(' ').includes('hint') && !(n.attrs.class ?? '').split(' ').includes('note')) continue;
          let on = false;
          for (let p: Node | null = n; p && p !== section.parent; p = p.parent) if (p.attrs.id && parts.has(p.attrs.id)) on = true;
          // A section's own words, ahead of its parts, show on each of its tabs.
          const chrome = !CONTROLS.has(n.tag) && n.parent && !descendants(n.parent).some((d) => d.attrs.id && parts.has(d.attrs.id) && d.at < n.at);
          assert.ok(on || chrome, `${panel}, ${shape}: ${n.tag}${n.attrs.id ? `#${n.attrs.id}` : ''} at ${n.at} is on no tab`);
        }
      }
    }
  }
});

test('TB-09, TB-12: the Model section\'s status, warnings and refusals share the Export tab; its facts and the validator\'s one-line result have the Model tab', () => {
  for (const shape of SHAPE_NAMES) {
    const tabs = tabsFor('outputs', shape);
    const on = (id: string) => tabs.find((t) => t.parts.some((p) => within(byId.get(id)!, byId.get(p)!)));
    const exporting = on('export')!;
    assert.ok(exporting, shape);
    for (const id of ['status', 'warnings', 'export', 'dm-supports', 'cp-print-note', 'export-status']) assert.equal(on(id), exporting, `${shape}: ${id}`);
    assert.equal(exporting.label, 'Export');
    for (const id of ['model-size', 'model-triangles', 'checks-line', 'checks-show', 'device-class']) assert.equal(on(id)?.id, 'model', `${shape}: ${id}`);
    // TB-12: the list itself is on no tab: it opens over the preview.
    assert.equal(on('checks'), undefined);
  }
});

test('TB-10, SF-30, SF-31: one Filament tab holds the profile in use and the buttons of the saved profiles and of Calibrate a filament; Reset tone is on Tone; no tab holds saved profiles', () => {
  for (const shape of SHAPE_NAMES) {
    const tabs = tabsFor('inputs', shape);
    const on = (id: string) => tabs.find((t) => t.parts.some((p) => within(byId.get(id)!, byId.get(p)!)))?.id;
    for (const id of ['tone-profile', 'light-ratio', 'saved-open', 'cal-open']) assert.equal(on(id), 'filament', `${shape}: ${id}`);
    assert.equal(on('tone-reset'), 'tone', `${shape}: Reset tone`);
    assert.equal(tabs.filter((t) => t.label === 'Filament').length, 1);
  }
  assert.match(html, /<button id="cal-open" type="button" autocomplete="off">Calibrate a filament<\/button>/);
  // The colour panel's tabs end as every shape's do. A choice of the tab it had for saved colour profiles is dropped.
  assert.deepEqual(tabsFor('inputs', 'colour').map((t) => t.label), ['Start', 'Size', 'Layers', 'Filaments', 'Mix', 'Tone', 'Adjust', 'Filament']);
  const store: KeyValueStore = { getItem: () => JSON.stringify({ inputs: { colour: 'cf-saved' }, outputs: {} }), setItem: () => undefined };
  assert.equal(openingTab('inputs', 'colour', loadTabs(store).inputs.colour), 'start');
});

test('TB-11: calibrating opens in the middle of the page, in place of the preview: the strip and its exports, the White window and steps, the photo, its reading and Save', () => {
  const centre = byId.get('centre')!, view = byId.get('cal-view')!;
  assert.ok(within(view, centre));
  for (const panel of PANELS) assert.ok(!within(view, byId.get(panel)!));
  // In order: the strip, white or colour, with its exports and print note; the White window and the steps; the loader, the reading, Save.
  const order = ['cal-kind-label', 'strip-3mf', 'strip-stl', 'strip-note', 'cstrip-3mf', 'cstrip-stl', 'cstrip-note', 'white-window-open', 'photo-steps', 'cal-photo', 'cal-canvas', 'cal-values', 'cal-name', 'cal-save', 'cal-saved'];
  for (const id of order) assert.ok(within(byId.get(id)!, view), `${id} is in the calibration`);
  for (let k = 1; k < order.length; k++) assert.ok(byId.get(order[k - 1])!.at < byId.get(order[k])!.at, `${order[k - 1]} before ${order[k]}`);
  assert.match(html, /<button id="cal-close" type="button" class="quiet" autocomplete="off">Close<\/button>/);
  // Outputs keeps no strip: its tabs and sections hold none of the strips' exports.
  for (const id of ['strip-3mf', 'cstrip-3mf', 'strip-section']) assert.ok(!byId.get(id) || !within(byId.get(id)!, byId.get('outputs')!), id);
  // The page opens it from Filament and closes it with Close; a saved profile shows in Filament at once (FC-41).
  for (const needle of ["$('cal-open').addEventListener('click'", 'host.show(true);', "$('cal-close').addEventListener('click'", 'closeCalibration();', 'host.show(false);', "$('cal-white-strip').hidden = colourKind();"]) {
    assert.ok(calibrationSource.includes(needle), needle);
  }
});

test('TB-12: Show the checks opens the validator\'s list over the preview, in a box of its own that scrolls, shut by Close or Esc', () => {
  const box = byId.get('checks-box')!;
  assert.ok(within(box, byId.get('centre')!));
  assert.equal(box.attrs.role, 'dialog');
  assert.ok(within(byId.get('checks')!, box) && within(byId.get('checks-close')!, box));
  assert.match(css, /#checks-box #checks \{[^}]*overflow-y: auto;/);
  assert.match(html, /<button id="checks-show" type="button" class="quiet" disabled autocomplete="off">Show the checks<\/button>/);
  for (const needle of ["$('checks-show').addEventListener('click', () => showChecksBox(true));", "$('checks-close').addEventListener('click', () => showChecksBox(false));", "event.key === 'Escape' && !$('checks-box').hidden", 'The validator passed all ${count} checks.']) {
    assert.ok(mainSource.includes(needle), needle);
  }
});

test('TB-13: the page\'s title bar and its browser tab say Lithophun; the other pages keep their own titles', async () => {
  assert.match(html, /<title>Lithophun<\/title>/);
  assert.match(html, /<h1>Lithophun<\/h1>/);
  assert.ok(!/lithophane<\/title>|· Lithophane/.test(html));
  assert.match(await text('web/licenses.html'), /<title>Lithophun licenses<\/title>/);
  assert.match(await text('web/check.html'), /<title>Lithophun device check<\/title>/);
});

test('TB-03: every slider is 16 pixels tall, whatever height the browser would give it, so that a tab is as tall in each', () => {
  // The one rule for all of them says so, and the only other rule for a slider, the White window's, leaves it alone.
  const height = (rule: string) => /(?:^|[\s;])(?:(?:min|max)-)?(?:height|block-size):\s*([^;]+);/.exec(rule)?.[1] ?? null;
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]*range[^{}]*)\{([^{}]*)\}/g)];
  assert.deepEqual(rules.map(([, selector, rule]) => [selector.trim(), height(rule)]), [['input[type=range]', '16px'], ['#ww-controls input[type=range]', null]]);
});

// ---- TB-04, TB-06, TB-07, TB-05: choosing among the tabs.

test('TB-04: a tab the new shape also has stays chosen; otherwise the first of its own settings', () => {
  for (const from of SHAPE_NAMES) {
    for (const to of SHAPE_NAMES) {
      for (const t of tabsFor('inputs', from)) {
        const next = tabAfterShapeChange('inputs', t.id, to);
        const shared = tabsFor('inputs', to).some((u) => u.id === t.id);
        assert.equal(next, shared ? t.id : tabsFor('inputs', to).find((u) => u.own)!.id, `${from} ${t.id} → ${to}`);
      }
      for (const t of tabsFor('outputs', from)) assert.equal(tabAfterShapeChange('outputs', t.id, to), t.id, `Outputs keep ${t.id}`);
    }
  }
  assert.equal(tabAfterShapeChange('inputs', 'tone', 'dome'), 'tone');
  assert.equal(tabAfterShapeChange('inputs', 'cy-border', 'dome'), 'dm-holder');
  assert.equal(tabAfterShapeChange('inputs', 'dm-place', 'colour'), 'cp-size');
  assert.equal(tabAfterShapeChange('outputs', 'nothing', 'cylinder'), 'lamp');
});

test('TB-06: each panel\'s tab for each shape is remembered between visits, apart from the folds', () => {
  const kept = new Map<string, string>();
  const store: KeyValueStore = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
  assert.deepEqual(loadTabs(store), { inputs: {}, outputs: {} });
  assert.equal(openingTab('inputs', 'dome', loadTabs(store).inputs.dome), 'start');
  saveTabs(store, { inputs: { dome: 'dm-place', cylinder: 'tone' }, outputs: { dome: 'model' } });
  const back = loadTabs(store); // after a reload
  assert.deepEqual(back, { inputs: { dome: 'dm-place', cylinder: 'tone' }, outputs: { dome: 'model' } });
  assert.equal(openingTab('inputs', 'dome', back.inputs.dome), 'dm-place');
  assert.equal(openingTab('outputs', 'cylinder', loadTabs(store).outputs.cylinder), 'lamp');
  assert.notEqual(TABS_KEY, LAYOUT_KEY, 'the folds keep their own key');
  // A tab the shape does not have, or a stored value that is not a tab, is dropped.
  kept.set(TABS_KEY, JSON.stringify({ inputs: { cylinder: 'dm-place', dome: 7 }, outputs: 'x' }));
  assert.deepEqual(loadTabs(store), { inputs: {}, outputs: {} });
  kept.set(TABS_KEY, '{not json');
  assert.deepEqual(loadTabs(store), { inputs: {}, outputs: {} });
  const blocked: KeyValueStore = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.deepEqual(loadTabs(blocked), { inputs: {}, outputs: {} });
  saveTabs(blocked, { inputs: { dome: 'tone' }, outputs: {} });
  assert.deepEqual(loadTabs(null), { inputs: {}, outputs: {} });
});

test('TB-07: the arrows move along the row, round from end to end, and Home and End go to the first and last', () => {
  assert.equal(tabKeyTarget('ArrowRight', 0, 5), 1);
  assert.equal(tabKeyTarget('ArrowRight', 4, 5), 0);
  assert.equal(tabKeyTarget('ArrowLeft', 0, 5), 4);
  assert.equal(tabKeyTarget('ArrowLeft', 3, 5), 2);
  assert.equal(tabKeyTarget('Home', 3, 5), 0);
  assert.equal(tabKeyTarget('End', 1, 5), 4);
  for (const key of ['ArrowUp', 'ArrowDown', 'Enter', ' ', 'Tab', 'a']) assert.equal(tabKeyTarget(key, 2, 5), null, key);
  // The page's row: the tab pattern's roles and states, one tab stop at the chosen tab, its content labelled by it.
  for (const needle of ["setAttribute('role', 'tablist')", "setAttribute('role', 'tab')", "setAttribute('role', 'tabpanel')", "setAttribute('aria-selected'", "setAttribute('aria-controls'", "setAttribute('aria-labelledby'", 'button.tabIndex = selected ? 0 : -1;', "addEventListener('keydown'"]) {
    assert.ok(tabsSource.includes(needle), needle);
  }
});

test('TB-05: a warning or refusal marks its tab, coloured as the message, and the button\'s name says so', () => {
  assert.equal(tabMark([]), null);
  assert.equal(tabMark([{ bad: false }]), 'warn');
  assert.equal(tabMark([{ bad: false }, { bad: true }]), 'bad');
  assert.equal(tabName('Holder', null), 'Holder');
  assert.equal(tabName('Holder', 'warn'), 'Holder, with a warning');
  assert.equal(tabName('Export', 'bad'), 'Export, with a refusal');
  assert.match(css, /\.tabs \.mark\.warn \{ background: var\(--warn\); \}/);
  assert.match(css, /\.tabs \.mark\.bad \{ background: var\(--bad\); \}/);
  // The messages read: beside a setting (UI-13), the colour filaments', and the Model section's.
  assert.ok(tabsSource.includes("'.field-msg p, .messages li, #warnings li, #checks li.bad, #status.bad, #export-status.bad'"));
});

test('TB-08: a fold folds the tabs too; only a change of shape, a click or a key changes a tab', () => {
  assert.match(css, /\.panel\.folded \.tabs \{ display: none; \}/);
  assert.match(css, /\.tab-off \{ display: none !important; \}/);
  // main.ts starts the tabs once, after the shape is shown, and tells them of the shape; nothing else.
  assert.deepEqual([...mainSource.matchAll(/\btabs\??\.(\w+)\(/g)].map((m) => m[1]).sort(), ['setShape', 'start']);
  assert.match(mainSource, /showShape\(\);\s*\/\/ TB-01 to TB-09[^\n]*\n\s*tabs = new PanelTabs\(store, shape\(\)\);\s*tabs\.start\(\);/);
  // The page chooses a tab itself only when a choice has emptied the chosen one.
  assert.ok(!/chooseOnShow/.test(tabsSource));
});
