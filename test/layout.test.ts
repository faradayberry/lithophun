// Page layout and sliders. UA-03, UA-04 and
// UA-06 run here. UA-01, UA-02, UA-05, UA-07 and UA-08 need a browser and are
// run by hand; the parts of them that can be read from the page's files (its
// columns, its controls, the coarse grid, the folded panels' storage) are
// checked here too.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { formatValue, isLogarithmic, niceDown, parseBox, positionOf, SliderPair, sliderScale, SLIDER_STEPS, valueAt, type RangeLike, type BoxLike } from '../src/slider.js';
import { checkValue, numericSetting, NUMERIC_SETTINGS, photoDefault, PHOTO_DEFAULTS, rangeOf, settingsFor, splitRule, type NumericSetting } from '../src/ui-settings.js';
import { LatestOnly } from '../src/latest.js';
import { loadFolded, saveFolded, LAYOUT_KEY } from '../src/layout-store.js';
import { TONE_FIELD_DEFAULTS, type KeyValueStore } from '../src/tone-store.js';
import { checkSettings, CYLINDER_DEFAULTS } from '../src/cylinder.js';
import { checkNightlight, derive, NIGHTLIGHT_DEFAULTS } from '../src/nightlight.js';
import { checkDome, DOME_DEFAULTS, slotEnds, type DomeSettings } from '../src/dome.js';
import { BODY_PRESETS, DOME_PRESET_DEFAULT, DOME_PRESETS, PRESET_TONE_NOTE } from '../src/dome-preset.js';
import { checkColourPanel, colourLockedWidth, COLOUR_PANEL_DEFAULTS } from '../src/colour-panel.js';
import { COARSE_DIVISIONS, PREVIEW_DIVISIONS, previewCylinder, previewDome, previewNightlight, previewPitch } from '../src/preview-mesh.js';
import { LIGHTING_DEFAULTS } from '../src/preview-light.js';
import { Refusal } from '../src/refusal.js';
import { SHAPE_FIELDS } from '../src/project.js';
import type { Rgba8 } from '../src/png.js';

const text = async (path: string) => new TextDecoder().decode(await readFile(path));
const html = await text('web/index.html');
const css = await text('web/style.css');
const mainSource = await text('web/main.ts');

/** The core's defaults, by the key the page gives each setting. */
const CORE_DEFAULTS: Record<string, Record<string, unknown>> = {
  cylinder: { ...CYLINDER_DEFAULTS },
  nightlight: { ...NIGHTLIGHT_DEFAULTS },
  dome: { ...DOME_DEFAULTS },
  colour: { ...COLOUR_PANEL_DEFAULTS },
  tone: { ...CYLINDER_DEFAULTS },
  lighting: { ...LIGHTING_DEFAULTS },
};

/** A setting's value at the page's defaults, for the ends that follow it. */
function defaultValue(id: string): number {
  if (id === 'lamp-lo') return 0;
  if (id === 'lamp-hi') return 100;
  const s = numericSetting(id);
  const v = CORE_DEFAULTS[s.group][s.key];
  // DM-101, DM-102: the slots' ends follow the neck by default, as border thickness follows t_max.
  if (s.key === 'slotsFrom' || s.key === 'slotsTo') return slotEnds(DOME_DEFAULTS)[s.key === 'slotsFrom' ? 'from' : 'to'];
  return typeof v === 'number' ? v : s.key === 'borderThickness' ? CYLINDER_DEFAULTS.tMax : NaN;
}

/** The value attribute of the page's number box with this id. */
function boxDefault(id: string): string | null {
  const m = new RegExp(`<input id="${id}" type="text" inputmode="(?:decimal|numeric)" value="([^"]*)" autocomplete="off">`).exec(html);
  return m ? m[1] : null;
}

// ---- UI-21, UI-22: the scales.

test('UI-21: a linear step is a five-hundredth of the range, rounded down to 1, 2 or 5 times a power of ten', () => {
  assert.equal(niceDown(0.76), 0.5);
  assert.equal(niceDown(0.1), 0.1);
  assert.equal(niceDown(0.004), 0.002);
  assert.equal(niceDown(0.0038), 0.002);
  assert.equal(niceDown(0.12), 0.1);
  assert.equal(niceDown(0.72), 0.5);
  assert.equal(niceDown(0.038), 0.02);
  assert.equal(niceDown(5), 5);
  const s = sliderScale(0, 50); // border width
  assert.equal(s.log, false);
  assert.equal(s.step, 0.1);
  assert.equal(s.n, 500);
  assert.equal(valueAt(s, 0), 0);
  assert.equal(valueAt(s, 1), 0.1);
  assert.equal(valueAt(s, 250), 25);
  assert.equal(valueAt(s, 500), 50);
  // Every linear slider has between 500 and 1,250 steps, so "about 500".
  for (const [lo, hi] of [[0, 50], [-1, 1], [-0.95, 0.95], [-180, 180], [60, 160], [1.2, 4], [1.0, 20], [0.2, 2.8], [14.9, 80]]) {
    const sc = sliderScale(lo, hi);
    assert.ok(sc.n >= SLIDER_STEPS && sc.n <= 2.5 * SLIDER_STEPS + 1, `${lo}..${hi}: ${sc.n} steps`);
    assert.equal(valueAt(sc, 0), lo);
    assert.equal(valueAt(sc, sc.n), hi);
  }
});

test('UI-21: counts move in whole steps', () => {
  const slots = sliderScale(0, 24, true);
  assert.equal(slots.step, 1);
  assert.equal(slots.n, 24);
  for (let k = 0; k <= slots.n; k++) assert.equal(valueAt(slots, k), k);
  const level = sliderScale(1, 9, true);
  assert.equal(level.n, 8);
  assert.deepEqual(Array.from({ length: 9 }, (_, k) => valueAt(level, k)), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('UI-22: a range above zero that ends at 10 or more times its start is logarithmic, with even steps on that scale', () => {
  assert.ok(isLogarithmic(0.05, 2.5)); // pitch
  assert.ok(isLogarithmic(0.2, 5)); // t_min
  assert.ok(isLogarithmic(1, 20)); // t_max at the defaults
  assert.ok(isLogarithmic(0.25, 4)); // gamma
  assert.ok(isLogarithmic(2, 20)); // hub width: exactly 10 times
  assert.ok(!isLogarithmic(0, 50)); // starts at zero
  assert.ok(!isLogarithmic(3, 20)); // under 10 times
  assert.ok(!isLogarithmic(-1, 1));
  const s = sliderScale(0.05, 2.5);
  assert.equal(s.log, true);
  assert.equal(s.n, SLIDER_STEPS);
  // Even on the logarithmic scale: each value is within a quarter of a step of its exact place, so neighbours keep the ratio to within half a step.
  const ratio = (2.5 / 0.05) ** (1 / SLIDER_STEPS);
  for (let k = 1; k < SLIDER_STEPS; k++) {
    const exact = 0.05 * ratio ** k;
    assert.ok(Math.abs(valueAt(s, k) - exact) <= 0.25 * exact * (ratio - 1) + 1e-12, `step ${k}: ${valueAt(s, k)} against ${exact}`);
    const r = valueAt(s, k + 1) / valueAt(s, k);
    assert.ok(Math.abs(r - ratio) <= 0.51 * (ratio - 1), `step ${k}: ratio ${r}`);
  }
  // Values rise strictly along every logarithmic slider of the page.
  for (const st of NUMERIC_SETTINGS) {
    const { lo, hi } = rangeOf(st, defaultValue);
    const sc = sliderScale(lo, hi, st.integer);
    let last = -Infinity;
    for (let k = 0; k <= sc.n; k++) {
      const v = valueAt(sc, k);
      assert.ok(v > last, `${st.id} step ${k}: ${v} after ${last}`);
      last = v;
    }
  }
});

test('UA-04: the pitch slider at its middle position is the geometric mean of its ends within one step, about 0.35 mm', () => {
  for (const id of ['dm-pitch', 'cy-pitch', 'nl-pitch']) {
    const s = numericSetting(id);
    const sc = sliderScale(s.lo, s.hi);
    const middle = valueAt(sc, sc.n / 2);
    const mean = Math.sqrt(s.lo * s.hi);
    const oneStep = mean * ((s.hi / s.lo) ** (1 / sc.n) - 1);
    assert.ok(Math.abs(middle - mean) <= oneStep, `${id}: ${middle} against ${mean}`);
    assert.equal(formatValue(middle), '0.354');
  }
});

// ---- UA-03: every numeric setting has a slider and a number box that follow each other.

test('UA-03: every numeric setting of every shape, of Tone and of Lighting has a labelled slider and a number box with its unit', () => {
  const groups = new Set(NUMERIC_SETTINGS.map((s) => s.group));
  assert.deepEqual([...groups].sort(), ['colour', 'cylinder', 'dome', 'lighting', 'nightlight', 'tone']);
  for (const s of NUMERIC_SETTINGS) {
    const box = new RegExp(`<input id="${s.id}" type="text" inputmode="(?:decimal|numeric)" value="[^"]*" autocomplete="off"><span class="unit">([^<]*)</span>`).exec(html);
    assert.ok(box, `${s.id}: number box`);
    assert.equal(box[1], s.unit, `${s.id}: unit`);
    assert.equal((html.match(new RegExp(`id="${s.id}-slider" type="range"`, 'g')) ?? []).length, 1, `${s.id}: one slider`);
    // UI-25: a visible label, tied to the slider.
    assert.match(html, new RegExp(`<label for="${s.id}-slider">[^<]+</label>`), `${s.id}: label`);
  }
  // No slider without a setting behind it.
  for (const m of html.matchAll(/<input id="([^"]+)-slider" type="range" autocomplete="off">/g)) assert.ok(NUMERIC_SETTINGS.some((s) => s.id === m[1]), `stray slider ${m[1]}`);
});

test('UA-03: no numeric setting the page reads lacks a slider, and each goes to the key the table gives', () => {
  const read = [...mainSource.matchAll(/(\w+): num\('([^']+)'\)/g)].map((m) => ({ key: m[1], id: m[2] }));
  assert.ok(read.length >= 40, `${read.length} settings read`);
  for (const { key, id } of read) assert.equal(numericSetting(id).key, key, id);
  for (const m of mainSource.matchAll(/borderThickness: borderThickness\('([^']+)'\)/g)) assert.equal(numericSetting(m[1]).key, 'borderThickness');
  // Every geometry setting in the table is read by readParams.
  for (const s of NUMERIC_SETTINGS) {
    if (s.group === 'lighting') continue;
    const readThere = read.some((r) => r.id === s.id) || mainSource.includes(`borderThickness('${s.id}')`);
    assert.ok(readThere, `${s.id} is never read`);
  }
});

function stand(): { range: RangeLike; box: BoxLike } {
  return { range: { min: '', max: '', step: '', value: '' }, box: { value: '' } };
}

test('UA-03: each slider and its number box follow each other', () => {
  for (const s of NUMERIC_SETTINGS) {
    const { lo, hi } = rangeOf(s, defaultValue);
    const { range, box } = stand();
    box.value = formatValue(lo);
    const pair = new SliderPair(range, box, lo, hi, s.integer, s.step);
    assert.equal(range.min, '0');
    assert.equal(range.step, '1'); // the arrow keys move one step (UI-25)
    const n = pair.scale.n;
    assert.equal(range.max, String(n));
    for (const k of new Set([0, 1, 2, Math.floor(n / 4), Math.floor(n / 2), Math.floor((3 * n) / 4), n - 1, n])) {
      // Moving the slider changes the box …
      range.value = String(k);
      const v = pair.fromSlider();
      assert.equal(box.value, formatValue(v), `${s.id} at ${k}`);
      assert.ok(v >= lo && v <= hi, `${s.id} at ${k}: ${v}`);
      // … and typing that value in the box puts the slider back there.
      range.value = '0';
      pair.fromBox();
      assert.equal(range.value, String(k), `${s.id}: ${box.value} goes back to step ${k}`);
    }
    // A typed value between steps takes the nearest step; one outside the range takes the nearer end and stays in the box.
    box.value = formatValue((lo + hi) / 2);
    pair.fromBox();
    assert.ok(Math.abs(valueAt(pair.scale, Number(range.value)) - (lo + hi) / 2) <= (pair.scale.log ? hi : pair.scale.step), s.id);
    box.value = formatValue(hi + 1);
    pair.fromBox();
    assert.equal(range.value, String(n));
    assert.equal(box.value, formatValue(hi + 1));
    // Text that is not a number leaves the slider where it was.
    box.value = 'abc';
    pair.fromBox();
    assert.equal(range.value, String(n));
    assert.ok(Number.isNaN(parseBox(box.value)));
  }
});

type Shape = 'cylinder' | 'nightlight' | 'dome' | 'colour';

/** The shape's checks, as the build runs them, with one setting changed. */
function refusalFor(s: NumericSetting, value: number, shape: Shape): Refusal | null {
  const settings: Record<string, unknown> = { ...CORE_DEFAULTS[shape], [s.key]: value };
  if (s.id.startsWith('dm-c') && s.id !== 'dm-cap') settings.discCircle = 'manual';
  if (s.id === 'cp-height') settings.lock = false; // with lock on the height follows the width (PA-07)
  try {
    if (shape === 'cylinder') checkSettings(settings as never, 1.5);
    else if (shape === 'nightlight') checkNightlight(settings as never, 1.5);
    else if (shape === 'colour') checkColourPanel(settings as never, 1.5);
    else checkDome(settings as never);
    return null;
  } catch (error) {
    if (error instanceof Refusal) return error;
    throw error;
  }
}

test('UA-03: a typed value outside the range is refused, giving the reason, and the reason shows beside the setting (UI-13)', () => {
  for (const s of NUMERIC_SETTINGS) {
    if (s.group === 'lighting') continue;
    const { lo, hi } = rangeOf(s, defaultValue);
    const d = s.integer ? 1 : 0.001;
    for (const shape of s.group === 'tone' ? (['cylinder', 'nightlight', 'dome', 'colour'] as const) : [s.group as Shape]) {
      for (const v of [lo - d, hi + d]) {
        const refusal = refusalFor(s, v, shape);
        assert.ok(refusal, `${s.id} = ${v} on the ${shape} is not refused`);
        assert.ok(s.rules.includes(refusal.rule), `${s.id} = ${v}: refused by ${refusal.message}`);
        assert.ok(settingsFor(refusal.message, shape).includes(s), `${s.id} = ${v}: "${refusal.message}" is not shown beside it`);
      }
      // The ends themselves are inside the range.
      for (const v of [lo, hi]) {
        const refusal = refusalFor(s, v, shape);
        assert.ok(!refusal || refusal.rule !== s.rules[0] || !refusal.message.includes(s.name), `${s.id} = ${v}: ${refusal?.message}`);
      }
    }
    if (s.integer) {
      const refusal = refusalFor(s, lo + 0.5, s.group as 'dome');
      assert.ok(refusal && s.rules.includes(refusal.rule), `${s.id}: half a step is not refused`);
    }
  }
});

test('UA-03: Lighting values outside their range are refused by the page, giving the reason', () => {
  const z = numericSetting('pv-z');
  const lamp = rangeOf(z, defaultValue);
  assert.deepEqual(lamp, { lo: 0, hi: 100 });
  assert.equal(checkValue(z, 50, lamp), null);
  assert.equal(checkValue(z, 120, lamp), 'PV-21: lamp position 120 is outside 0 to 100');
  assert.equal(checkValue(z, NaN, lamp), 'PV-21: lamp position is not a number');
  const shade = numericSetting('pv-shade');
  assert.equal(checkValue(shade, 30), null);
  assert.equal(checkValue(shade, 60.5), 'PV-22: socket shade 60.5 is outside 0 to 60');
  const level = numericSetting('pv-level');
  assert.equal(checkValue(level, 5), null);
  assert.equal(checkValue(level, 4.5), 'PV-02: lamp level 4.5 is not a whole number');
  assert.equal(checkValue(level, 0), 'PV-02: lamp level 0 is outside 1 to 9');
  const kelvin = numericSetting('pv-lamp-temp');
  assert.equal(checkValue(kelvin, 2700), null);
  assert.equal(checkValue(kelvin, 2750), null); // typed between the slider's steps, it is kept (UI-20)
  assert.equal(checkValue(kelvin, 7000), 'LK-01: lamp color temperature 7000 is outside 1800 to 6500');
  assert.equal(checkValue(kelvin, 1700), 'LK-01: lamp color temperature 1700 is outside 1800 to 6500');
});

test('LK-01, and LT-02 as the page\'s files show it: one lamp colour temperature slider, 1800 to 6500 K in 100 K steps, default 6500 K, Warm and Cool at its ends, marks, a swatch; no lamp colour picker', () => {
  const s = numericSetting('pv-lamp-temp');
  assert.deepEqual([s.group, s.key, s.unit, s.lo, s.hi, s.step, s.integer], ['lighting', 'lampTemperature', 'K', 1800, 6500, 100, undefined]);
  assert.deepEqual(s.marks, [2700, 3000, 4000, 5000, 6500]);
  assert.deepEqual(s.endLabels, ['Warm', 'Cool']);
  // LK-01 v1.1: the default is 6500 K, the slider's cool end (LK-05 gives the other defaults; see LT-05).
  assert.equal(boxDefault('pv-lamp-temp'), '6500');
  assert.equal(LIGHTING_DEFAULTS.lampTemperature, 6500);
  // The slider moves in 100 K steps through its 48 values, starts at 6500 K, its last, and each mark is one of its positions.
  const { range, box } = stand();
  box.value = '6500';
  const pair = new SliderPair(range, box, s.lo, s.hi, s.integer, s.step);
  assert.equal(pair.scale.n, 47);
  for (let k = 0; k <= 47; k++) assert.equal(valueAt(pair.scale, k), 1800 + 100 * k);
  assert.equal(range.value, '47');
  for (const mark of s.marks!) assert.equal(valueAt(pair.scale, positionOf(pair.scale, mark)), mark);
  // The page: its label, the swatch beside the number box, and no colour picker for the lamp; the filament keeps its own.
  assert.match(html, /<label for="pv-lamp-temp-slider">Lamp color temperature<\/label><span class="box"><span id="pv-lamp-swatch" class="swatch" aria-hidden="true"><\/span><input id="pv-lamp-temp"/);
  assert.deepEqual([...html.matchAll(/<input id="(pv-[^"]+)" type="color"/g)].map((m) => m[1]), ['pv-filament-colour']);
  assert.ok(!html.includes('pv-lamp-colour') && !mainSource.includes('pv-lamp-colour'), 'the lamp colour picker is gone');
  // main.ts gives the slider its step, its marks and its ends' words, and the swatch follows the value.
  assert.ok(mainSource.includes('new SliderPair(range, box, r.lo, r.hi, s.integer, s.step)'));
  assert.ok(mainSource.includes("range.setAttribute('list', list.id)"));
  assert.ok(mainSource.includes('s.endLabels ? [`${s.endLabels[0]} · ${lo}`, `${hi} · ${s.endLabels[1]}`]'));
  assert.ok(mainSource.includes('const [r, g, b] = lampSwatch(lampTemp);'));
});

test('UI-13: warnings show beside the setting that caused them', () => {
  const shapeOf = (id: string) => numericSetting(id);
  assert.deepEqual(settingsFor('C-31: the thinnest wall is under two lines', 'cylinder'), [shapeOf('t-min')]);
  assert.deepEqual(settingsFor('C-32: little light will pass', 'dome'), [shapeOf('t-max')]);
  assert.deepEqual(settingsFor('C-33: the picture will look coarse', 'dome'), [shapeOf('dm-pitch')]);
  assert.deepEqual(settingsFor('C-36: 2,000,000 triangles is over 1,000,000; a pitch of 0.3 mm brings it under', 'nightlight'), [shapeOf('nl-pitch')]);
  // DM-77: each bulb warning shows beside the setting it starts with.
  const bulbWarnings = (over: Partial<DomeSettings>) =>
    checkDome({ ...DOME_DEFAULTS, ...over }).warnings.filter((w) => w.startsWith('DM-77')).map((w) => settingsFor(w, 'dome').map((s) => s.id));
  assert.deepEqual(bulbWarnings({}), []);
  assert.deepEqual(bulbWarnings({ bulbDiameter: 72 }), [['dm-bulb-diameter']]);
  assert.deepEqual(bulbWarnings({ bulbLength: 160 }), [['dm-bulb-length']]);
  assert.deepEqual(bulbWarnings({ sphereDiameter: 100 }), [['dm-bulb-length'], ['dm-sphere']]);
  // DM-77, DM-78, DM-27: the mount's refusals show beside the settings that set them.
  const refusedBeside = (over: Partial<DomeSettings>) => {
    try {
      checkDome({ ...DOME_DEFAULTS, ...over });
      return null;
    } catch (error) {
      if (error instanceof Refusal) return settingsFor(error.message, 'dome').map((s) => s.id);
      throw error;
    }
  };
  assert.deepEqual(refusedBeside({ bulbDiameter: 74 }), ['dm-bulb-diameter']);
  assert.deepEqual(refusedBeside({ screwReach: 4.5 }), ['dm-screw-reach']);
  assert.deepEqual(refusedBeside({ holderDepth: 60, globeDrop: 50 }), ['dm-screw-offset', 'dm-holder-depth', 'dm-globe-drop']);
  // DM-101, DM-102 (dome v1.12): the slots' ends, each beside its own setting; a short slot beside Slots to (DA-32).
  assert.deepEqual(refusedBeside({ slotsFrom: 14, slotsTo: 16 }), ['dm-slots-to']);
  assert.deepEqual(refusedBeside({ slotsTo: 30 }), ['dm-slots-to']);
  assert.deepEqual(refusedBeside({ slotsFrom: 4 }), ['dm-slots-from']);
  assert.deepEqual(settingsFor('C-30: maximum thickness must be at least 3.1 mm', 'cylinder').map((s) => s.id).sort(), ['t-max', 't-min']);
  assert.deepEqual(settingsFor('CY-49: spoke width 19 mm puts the spoke\'s outer corners at 41.000 mm, not inside the wall\'s outer face at 43.000 mm', 'cylinder'), [shapeOf('spoke-width')]);
  assert.deepEqual(settingsFor('DM-39: relief side Inside leaves 70.00 mm from the axis to the thickest wall, under the bore radius plus 2 mm (72.00 mm)', 'dome'), []);
  assert.deepEqual(settingsFor('DM-47: the map is not twice as wide as tall; it is stretched to fit', 'dome'), []);
  assert.deepEqual(splitRule('NL-28: standoff 10 mm is under 14.9 mm'), { rule: 'NL-28', text: 'standoff 10 mm is under 14.9 mm' });
  assert.deepEqual(splitRule('no rule here'), { rule: '', text: 'no rule here' });
});

// ---- UI-23: ends that follow other settings.

test('UI-23: t_max starts at t_min + 0.2, t_min ends at t_max − 0.2, border thickness starts at t_min, the standoff at the clip', () => {
  const at = (values: Record<string, number>) => (id: string) => values[id] ?? defaultValue(id);
  assert.deepEqual(rangeOf(numericSetting('t-max'), at({ 't-min': 0.8 })), { lo: 1, hi: 20 });
  assert.deepEqual(rangeOf(numericSetting('t-max'), at({ 't-min': 0.7 })), { lo: 0.9, hi: 20 });
  assert.deepEqual(rangeOf(numericSetting('t-min'), at({ 't-max': 3 })), { lo: 0.2, hi: 2.8 });
  assert.deepEqual(rangeOf(numericSetting('t-min'), at({ 't-max': 12 })), { lo: 0.2, hi: 5 });
  assert.deepEqual(rangeOf(numericSetting('border-thickness'), at({ 't-min': 1.5 })), { lo: 1.5, hi: 20 });
  assert.deepEqual(rangeOf(numericSetting('dm-border-thickness'), at({ 't-min': 0.8 })), { lo: 0.8, hi: 20 });
  const start = derive(NIGHTLIGHT_DEFAULTS).outerRadius + Math.max(2, NIGHTLIGHT_DEFAULTS.shoulder);
  assert.deepEqual(rangeOf(numericSetting('nl-standoff'), defaultValue), { lo: Number(start.toFixed(9)), hi: 80 });
  assert.equal(rangeOf(numericSetting('nl-standoff'), defaultValue).lo, 15.4); // with ND-01's clip wall of 2.5 mm
  assert.deepEqual(rangeOf(numericSetting('nl-standoff'), at({ 'nl-shoulder': 1 })), { lo: 13.4, hi: 80 });
  // A setting that is not a number, or ends that leave no range, give way to the setting's own range.
  assert.deepEqual(rangeOf(numericSetting('t-max'), at({ 't-min': NaN })), { lo: 0.4, hi: 20 });
  assert.deepEqual(rangeOf(numericSetting('t-min'), at({ 't-max': 0.3 })), { lo: 0.2, hi: 5 });
});

test('UI-23: no value is changed when the ends move; a value left outside stays, and the build refuses it', () => {
  const { range, box } = stand();
  box.value = '1'; // border thickness, edited by the user
  const pair = new SliderPair(range, box, 0.8, 20);
  const before = range.value;
  pair.setEnds(1.5, 20); // t_min raised to 1.5
  assert.equal(box.value, '1');
  assert.equal(range.value, '0');
  assert.notEqual(before, range.value);
  const refusal = refusalFor(numericSetting('border-thickness'), 1, 'cylinder');
  assert.equal(refusal, null); // at t_min 0.8 it is fine …
  const raised = (() => {
    try {
      checkSettings({ ...CYLINDER_DEFAULTS, tMin: 1.5, borderThickness: 1 }, 1.5);
      return null;
    } catch (error) {
      return error as Refusal;
    }
  })();
  assert.ok(raised instanceof Refusal && raised.rule === 'C-13'); // … and refused, giving the reason, once t_min passes it
  assert.ok(settingsFor(raised.message, 'cylinder').some((s) => s.id === 'border-thickness'));
});

// ---- UI-24, UI-25: the controls.

test('UI-24: up to four options are a row of buttons, a longer or open list a drop-down, on-or-off a switch', () => {
  const groups = new Map<string, number>();
  for (const m of html.matchAll(/<input type="radio" name="([^"]+)"/g)) groups.set(m[1], (groups.get(m[1]) ?? 0) + 1);
  assert.ok(groups.size >= 15, `${groups.size} rows of buttons`);
  for (const [name, count] of groups) {
    assert.ok(count >= 2 && count <= 4, `${name}: ${count} options`);
    assert.match(html, new RegExp(`<div class="seg" role="radiogroup" aria-labelledby="[^"]+">\\s*<label><input type="radio" name="${name}"`), `${name}: a labelled row`);
  }
  for (const name of ['shape', 'fit', 'repeat', 'border-style', 'nl-clip', 'nl-fit', 'dm-kind', 'dm-layout', 'dm-back', 'dm-circle', 'dm-relief', 'dm-border-style', 'cp-fit', 'cp-border-style', 'tone-curve', 'polarity', 'format']) {
    assert.ok(groups.has(name), `${name} is not a row of buttons`);
  }
  // The drop-downs: the dome's twelve presets (DM-80), and the profile lists, which grow with every saved profile: the
  // colour slots (CO-74), and the white profile's (SF-30).
  assert.deepEqual([...html.matchAll(/<select id="([^"]+)"/g)].map((m) => m[1]), ['dm-preset', 'cf-slot1', 'cf-slot2', 'cf-slot3', 'tone-profile']);
  const checkboxes = [...html.matchAll(/<input id="([^"]+)" type="checkbox"([^>]*)>/g)];
  // AT-30: Favor faces, under Auto tone.
  assert.deepEqual(checkboxes.map((m) => m[1]).sort(), ['cp-lock', 'dm-pointed', 'favor-faces', 'fit-diameter', 'fitter', 'nl-lock', 'pv-backlight', 'pv-lamp']);
  for (const m of checkboxes) assert.match(m[2], /role="switch" class="switch"/, m[1]);
});

test('UI-25: sliders are the browser\'s own range controls, each with a visible label', () => {
  const ranges = [...html.matchAll(/<input id="([^"]+)" type="range"/g)].map((m) => m[1]);
  // The settings' sliders, each labelled; and the White window's own three (FC-21), each inside its label.
  const settings = ranges.filter((id) => !id.startsWith('ww-'));
  assert.equal(settings.length, NUMERIC_SETTINGS.length);
  for (const id of settings) assert.match(html, new RegExp(`<label for="${id}">`), id);
  assert.deepEqual(ranges.filter((id) => id.startsWith('ww-')), ['ww-width', 'ww-height', 'ww-brightness']);
  for (const id of ['ww-width', 'ww-height', 'ww-brightness']) assert.match(html, new RegExp(`<label>[A-Z][a-z]+ <input id="${id}" type="range"[^>]*></label>`), id);
  // The page tells screen readers the value, not the position.
  assert.match(mainSource, /setAttribute\('aria-valuetext'/);
});

// ---- UI-01 to UI-12: the layout.

test('UI-01 to UI-04: the whole window, three columns from 1,200 pixels, two from 800, one below', () => {
  assert.ok(!/max-width:\s*760px/.test(css), 'no 760 px band');
  assert.match(html, /<link rel="stylesheet" href="style\.css">/);
  assert.match(css, /@media \(min-width: 1200px\) \{[^@]*grid-template-columns: var\(--left\) minmax\(0, 1fr\) var\(--right\);[^@]*grid-template-areas: "inputs centre outputs";/);
  assert.match(css, /--left: 340px; --right: 320px;/);
  assert.match(css, /@media \(min-width: 800px\) and \(max-width: 1199\.98px\) \{[^@]*grid-template-areas: "inputs centre" "inputs outputs";/);
  assert.match(css, /@media \(max-width: 799\.98px\) \{[^@]*grid-template-areas: "centre" "inputs" "outputs";[^@]*#centre \{ height: 62vh; \}/);
  // On a desktop the page does not scroll; each side panel does.
  assert.match(css, /@media \(min-width: 1200px\) \{\s*html, body \{ height: 100%; overflow: hidden; \}/);
  assert.match(css, /\.panel-body \{[^}]*overflow-y: auto;/);
});

test('UI-05: each side panel folds, and the page remembers which', () => {
  for (const side of ['inputs', 'outputs']) assert.match(html, new RegExp(`<button id="fold-${side}" class="fold" type="button" aria-controls="${side}-body" aria-expanded="true" autocomplete="off">`));
  assert.match(css, /\.layout\.inputs-folded \{ --left: 44px; \}/);
  assert.match(css, /\.layout\.outputs-folded \{ --right: 44px; \}/);
  const kept = new Map<string, string>();
  const store: KeyValueStore = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
  assert.deepEqual(loadFolded(store), { inputs: false, outputs: false });
  saveFolded(store, { inputs: true, outputs: false });
  assert.deepEqual(loadFolded(store), { inputs: true, outputs: false }); // after a reload
  kept.set(LAYOUT_KEY, '{not json');
  assert.deepEqual(loadFolded(store), { inputs: false, outputs: false });
  const blocked: KeyValueStore = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.deepEqual(loadFolded(blocked), { inputs: false, outputs: false });
  saveFolded(blocked, { inputs: true, outputs: true });
  assert.deepEqual(loadFolded(null), { inputs: false, outputs: false });
});

test('UI-10 to UI-12: what goes where, in order', () => {
  const at = (needle: string) => {
    const i = html.indexOf(needle);
    assert.ok(i >= 0, needle);
    return i;
  };
  const inputs = at('<aside id="inputs"'), centre = at('<main id="centre"'), outputs = at('<aside id="outputs"');
  assert.ok(inputs < centre && centre < outputs);
  // Inputs: Shape, Photo, the shape's own settings, Tone, Filament.
  const left = ['name="shape"', 'id="photo"', 'id="cylinder-settings"', 'id="nightlight-settings"', 'id="dome-settings"', 'id="tone-settings"', 'id="calibration"'].map(at);
  for (let k = 1; k < left.length; k++) assert.ok(left[k - 1] < left[k]);
  assert.ok(left[0] > inputs && left[left.length - 1] < centre);
  // Under Filament the profile in use is chosen, and the saved profiles and calibrating open (SF-30).
  for (const id of ['tone-profile', 'saved-open', 'cal-open']) assert.ok(at(`id="${id}"`) > left[6] && at(`id="${id}"`) < centre, id);
  // The middle: the preview with its view buttons and Reset view over its top edge; and, in its place while open, the
  // calibration, with the strips' exports, the strip photo, its reading and Save (TB-11), or the saved profiles (SF-01).
  for (const id of ['preview', 'pv-front', 'pv-side', 'pv-below', 'pv-reset', 'cal-view', 'cal-canvas', 'cal-close', 'cal-photo', 'cal-save', 'strip-3mf', 'strip-stl', 'strip-note', 'saved-view', 'saved-close', 'saved-load']) {
    assert.ok(at(`id="${id}"`) > centre && at(`id="${id}"`) < outputs, id);
  }
  // Outputs: Lighting, Model, Export. The calibration strips export from the calibration (TB-11).
  const right = ['id="lighting"', 'id="model"', 'id="export-section"'].map(at);
  for (let k = 1; k < right.length; k++) assert.ok(right[k - 1] < right[k]);
  assert.ok(right[0] > outputs);
  // Lighting, in UI-12's order.
  const lighting = ['pv-lamp', 'pv-z', 'pv-shade', 'pv-backlight', 'pv-level', 'pv-lamp-temp', 'pv-filament-colour'].map((id) => at(`id="${id}"`));
  for (let k = 1; k < lighting.length; k++) assert.ok(lighting[k - 1] < lighting[k]);
  assert.ok(lighting[0] > right[0] && lighting[6] < right[1]);
  // Model: size, triangles, warnings; Export: format, the button, the print note.
  for (const id of ['status', 'model-size', 'model-triangles', 'warnings']) assert.ok(at(`id="${id}"`) > right[1] && at(`id="${id}"`) < right[2], id);
  for (const id of ['export', 'dm-supports']) assert.ok(at(`id="${id}"`) > right[2], id);
  assert.ok(at('name="format"') > right[2]);
});

test('DM-85, DA-20: the page shows no lamp position or socket shade for the dome, and draws no lamp sphere for it', () => {
  // Both settings sit in Lighting, each in its own field, which the page hides while the shape is the dome.
  for (const id of ['pv-z', 'pv-shade']) assert.match(html, new RegExp(`<div class="field">\\s*<div class="field-head"><label for="${id}-slider">`), id);
  assert.match(mainSource, /fieldOf\('pv-z'\)\.hidden = kind === 'dome';\s*fieldOf\('pv-shade'\)\.hidden = kind === 'dome';/);
  // PV-35's white sphere is drawn only for a lamp of PV-21, never for the dome's bulb; the bulb lights the dome.
  assert.match(mainSource, /view\.setLamp\(lit && !preview\.bulb \? lampPosition\(preview, lighting\.lampZ\) : null\)/);
  assert.match(mainSource, /S: previewLight\(preview, lighting\)/);
  assert.ok(!/\blampLight\(/.test(mainSource), 'the page lights every shape through previewLight');
});

test('DM-80, DM-83, DM-84, DM-90, DM-91: the dome\'s settings start with Preset, Your photo and the eleven bodies; a body\'s credit, note and the tone note show only while it is chosen', () => {
  const start = html.indexOf('<section id="dome-settings"');
  const section = html.slice(start, html.indexOf('</section>', start));
  // UI-24: twelve choices are a drop-down, and it is the first setting.
  const first = section.search(/<(input|select)\b/);
  assert.equal(first, section.indexOf('<select id="dm-preset" form="choices" autocomplete="off">'), 'the first setting is the preset');
  assert.match(section, /<label for="dm-preset">Preset<\/label>/);
  const list = section.slice(first, section.indexOf('</select>', first));
  const options = [...list.matchAll(/<option value="([^"]+)"( selected)?>([^<]+)<\/option>/g)];
  assert.deepEqual(options.map((m) => m[1]), [...DOME_PRESETS]);
  assert.deepEqual(options.map((m) => m[3]), ['Your photo', ...BODY_PRESETS.map((p) => p.name)]);
  assert.deepEqual(options.filter((m) => m[2]).map((m) => m[1]), [DOME_PRESET_DEFAULT]);
  // Beside the preset, hidden until a body is chosen: its credit and note, filled in from the table, and the tone note.
  assert.match(section, /<div id="dm-preset-about" hidden>\s*<div id="dm-preset-credit" class="hint"><\/div>\s*<div id="dm-preset-note" class="hint" hidden><\/div>\s*<div id="dm-preset-tone" class="hint">([^<]+)<\/div>/);
  assert.ok(section.includes(`<div id="dm-preset-tone" class="hint">${PRESET_TONE_NOTE}</div>`), 'the tone note');
  assert.ok(mainSource.includes("$('dm-preset-about').hidden = !preset;"));
  assert.ok(mainSource.includes("$('dm-preset-credit').textContent = preset?.credit ?? '';"));
  assert.ok(mainSource.includes("$('dm-preset-note').textContent = preset?.note ?? '';"));
  assert.ok(mainSource.includes("$('dm-preset-note').hidden = !preset?.note;"));
  // The page opens at Your photo; the preset has its own handler, and is not one of the choices that rebuild the job.
  assert.match(mainSource, /presetChoice\(\)\.value = 'photo';\s*showPreset\(\);/);
  assert.ok(mainSource.includes("presetChoice().addEventListener('change', () => void presetChosen());"));
});

test('DM-50, DM-94, DM-96: the three angles that place the photo, for both photo kinds, in 0.1° steps, with Reset position under them', () => {
  const start = html.indexOf('<section id="dome-settings"');
  const section = html.slice(start, html.indexOf('</section>', start));
  const at = (needle: string) => {
    const i = section.indexOf(needle);
    assert.ok(i >= 0, needle);
    return i;
  };
  // After the disc's own settings, the facing angle, the face tilt and the photo turn, then the button.
  const order = ['id="dm-manual-row"', 'id="dm-facing-field"', 'id="dm-tilt-field"', 'id="dm-turn-field"', 'id="dm-reset-position"', 'name="dm-relief"'].map(at);
  for (let k = 1; k < order.length; k++) assert.ok(order[k - 1] < order[k], `${k}`);
  assert.match(section, /<label for="dm-facing-slider">Facing angle<\/label>/);
  assert.match(section, /<button id="dm-reset-position" type="button" class="quiet" autocomplete="off">Reset position<\/button>/);
  // None of the three is hidden for either photo kind (DM-50); the map orientation is gone (DM-25).
  for (const id of ['dm-facing-field', 'dm-tilt-field', 'dm-turn-field']) assert.ok(!mainSource.includes(`$('${id}').hidden`), id);
  assert.ok(!mainSource.includes('dm-map-orientation'));
  // DM-92, DM-06, DM-09: their ranges, and DM-94's 0.1° step, which their sliders move in.
  const ranges = ['dm-facing', 'dm-tilt', 'dm-turn'].map((id) => numericSetting(id)).map((s) => [s.key, s.lo, s.hi, s.step]);
  assert.deepEqual(ranges, [['facingAngle', -180, 180, 0.1], ['faceTilt', -90, 90, 0.1], ['photoTurn', -180, 180, 0.1]]);
  const scale = sliderScale(-180, 180, false, 0.1);
  assert.equal(scale.n, 3600);
  assert.equal(valueAt(scale, 1), -179.9);
  // DM-96: the button puts the photo back where it starts, and reads As seen from Earth for the Moon.
  assert.ok(mainSource.includes("reset.textContent = resetPositionName(preset);"));
  assert.match(mainSource, /function resetPosition\(\): void \{\s*showPlacement\(startPlacement\(bodyPreset\(presetChoice\(\)\.value\)\)\);/);
  assert.ok(mainSource.includes("$('dm-reset-position').addEventListener('click', resetPosition);"));
});

test('DM-93 to DM-95: Move photo over the preview, pressed at the start; the words under the preview; a drag follows the coarse preview and ends in rounded angles', () => {
  // Over the preview's top edge, beside the view buttons and Reset view, for the dome only.
  const buttons = html.slice(html.indexOf('<div id="preview-buttons"'), html.indexOf('</div>', html.indexOf('<div id="preview-buttons"')));
  assert.ok(buttons.indexOf('id="pv-reset"') < buttons.indexOf('id="pv-move"'));
  assert.match(buttons, /<button id="pv-move" type="button" aria-pressed="true" hidden autocomplete="off">Move photo<\/button>/);
  assert.match(mainSource, /let movePressed = true;/);
  assert.match(mainSource, /button\.hidden = !dome;\s*button\.setAttribute\('aria-pressed', String\(movePressed\)\);/);
  assert.match(mainSource, /\$\('pv-move'\)\.addEventListener\('click', \(\) => \{\s*movePressed = !movePressed;/);
  assert.ok(html.includes('<p id="pv-move-hint" hidden>Drag the dome to move the photo round it, or Shift-drag to turn it. Drag outside the dome to turn the view.</p>'));
  // Not a job setting: neither the job's keys nor the build's settings hold it.
  assert.ok(!SHAPE_FIELDS.dome.some((f) => /move/i.test(f.key)));
  // DM-94, DM-95: each step shows the angles read off the frame and builds the coarse preview; the end rounds them and rebuilds.
  assert.match(mainSource, /dragPlacement = placementOf\(dragFrame\);\s*showPlacement\(roundedPlacement\(dragPlacement\)\);\s*geometryChanged\('moving'\);/);
  assert.match(mainSource, /const p = roundedPlacement\(placementOf\(dragFrame\)\);[^]*?showPlacement\(p\);\s*updateResets\(\);\s*geometryChanged\('released'\);/);
  assert.ok(mainSource.includes('...(dragPlacement ?? boxPlacement()),'));
  assert.ok(mainSource.includes('view?.setPhotoDrag(photoDrag);'));
  // DM-95: the dome's Front view faces φ = 0, whatever φ_c is.
  const dome = previewDome(grey(64, 32), { photoKind: 'map', facingAngle: 120, faceTilt: 10, photoTurn: 33 }, COARSE_DIVISIONS);
  assert.deepEqual(dome.front, [0, -1, 0]);
  assert.deepEqual(dome.sphere, { centre: [0, 0, 0], radius: 75 });
});

// ---- UI-30, UI-31: the preview follows a moving slider.

function grey(width: number, height: number): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let k = 0; k < data.length; k += 4) data.set([128, 128, 128, 255], k);
  return { width, height, data };
}

test('UI-30: while a slider moves the preview is built at max(p, longest picture side / 256), and at PV-07\'s / 1024 when it is let go', () => {
  assert.equal(PREVIEW_DIVISIONS, 1024);
  assert.equal(COARSE_DIVISIONS, 256);
  const photo = grey(96, 64);
  const cyl = previewCylinder(photo, {}, COARSE_DIVISIONS);
  assert.ok(Math.abs(cyl.pitch - Math.max(0.2, (Math.PI * 80) / 256)) < 1e-12);
  // The largest shapes stay within C-07's 2.5 mm, as every job does: π · 400 / 256 would be 4.9 mm.
  const wide = previewCylinder(photo, { diameter: 400 }, COARSE_DIVISIONS);
  assert.equal(wide.pitch, 2.5);
  assert.equal(previewDome(grey(64, 64), { sphereDiameter: 300, pitch: 1 }, COARSE_DIVISIONS).pitch, 2.5); // π · 300 / 256 would be 3.7 mm
  assert.equal(previewPitch(0.2, 1000, 256), 2.5);
  assert.equal(previewPitch(0.2, 1000, 1024), 1000 / 1024);
  const nl = previewNightlight(photo, {}, COARSE_DIVISIONS);
  const b = derive(NIGHTLIGHT_DEFAULTS).bottomBand;
  const side = Math.max(60 - 2 * 2, 80 - 2 - b);
  assert.ok(Math.abs(nl.pitch - Math.max(0.2, side / 256)) < 1e-12);
  const dome = previewDome(grey(64, 64), {}, COARSE_DIVISIONS);
  assert.ok(Math.abs(dome.pitch - Math.max(0.3, (Math.PI * 150) / 256)) < 1e-12);
  // The coarse grid has far fewer triangles than the preview grid.
  const fine = previewNightlight(photo, {});
  assert.equal(fine.pitch, 0.2);
  assert.ok(nl.indices.length * 1.5 < fine.indices.length);
});

test('UI-31: only the newest value counts; a stale result is dropped, not shown', () => {
  const started: number[] = [];
  const q = new LatestOnly<string>((id) => started.push(id));
  const a = q.submit('a');
  assert.deepEqual(started, [a]); // starts at once
  q.submit('b');
  const c = q.submit('c'); // replaces b, which never starts
  assert.equal(q.finished(a), false); // a is stale: c came after it
  assert.deepEqual(started, [a, c]);
  assert.equal(q.finished(c), true);
  assert.ok(q.idle);
  // A change while a job runs makes it stale, and drops a job not yet started.
  const d = q.submit('d');
  q.submit('e');
  q.invalidate();
  assert.equal(q.finished(d), false);
  assert.deepEqual(started, [a, c, d]);
  assert.ok(q.idle);
  // While a slider moves, coarse previews do not supersede each other: each one that ends is shown …
  const m1 = q.submit('move 1', false);
  q.submit('move 2', false);
  const m3 = q.submit('move 3', false);
  assert.equal(q.finished(m1), true);
  assert.deepEqual(started.slice(-2), [m1, m3]);
  // … until the slider is let go: then the running coarse preview is stale, and the fine one counts.
  q.invalidate();
  const fine = q.submit('fine');
  assert.equal(q.finished(m3), false);
  assert.equal(started[started.length - 1], fine);
  assert.equal(q.finished(fine), true);
  // A job whose worker was replaced is forgotten.
  const lost = q.submit('lost');
  q.reset();
  assert.equal(q.isCurrent(lost), false);
  assert.ok(q.idle);
});

// ---- UA-06: no export changes.

test('UA-06: the page\'s defaults are the core\'s, so each shape at its defaults exports as before', () => {
  for (const s of NUMERIC_SETTINGS) {
    if (s.id === 'pv-z') continue; // the shape's own default, filled in from the preview (PV-21)
    const value = boxDefault(s.id);
    assert.ok(value !== null, s.id);
    const core = s.key === 'borderThickness' ? CYLINDER_DEFAULTS.tMax : s.key === 'slotsFrom' || s.key === 'slotsTo' ? defaultValue(s.id) : CORE_DEFAULTS[s.group][s.key];
    assert.equal(Number(value), core, `${s.id}: page ${value}, core ${String(core)}`);
  }
  assert.equal(boxDefault('pv-z'), '');
  // The Tone section's defaults are also Reset tone's (FC-03).
  assert.equal(boxDefault('t-min'), TONE_FIELD_DEFAULTS.tMin);
  assert.equal(boxDefault('t-max'), TONE_FIELD_DEFAULTS.tMax);
  // Each row of buttons starts at the core's default.
  const checkedValue = (name: string) => new RegExp(`<input type="radio" name="${name}" value="([^"]+)" checked form="choices" autocomplete="off">`).exec(html)?.[1];
  assert.equal(checkedValue('shape'), 'cylinder');
  assert.equal(checkedValue('fit'), CYLINDER_DEFAULTS.fit);
  assert.equal(checkedValue('repeat'), String(CYLINDER_DEFAULTS.repeat));
  assert.equal(checkedValue('border-style'), CYLINDER_DEFAULTS.borderStyle);
  assert.equal(checkedValue('nl-clip'), NIGHTLIGHT_DEFAULTS.clip);
  assert.equal(checkedValue('nl-fit'), NIGHTLIGHT_DEFAULTS.fit);
  assert.equal(/<select id="dm-preset" form="choices" autocomplete="off">[^]*?<option value="([^"]+)" selected>/.exec(html)?.[1], DOME_PRESET_DEFAULT);
  assert.equal(checkedValue('dm-kind'), DOME_DEFAULTS.photoKind);
  assert.ok(!html.includes('dm-map-orientation'), 'DM-25: no map orientation since dome v1.7');
  assert.equal(checkedValue('dm-layout'), DOME_DEFAULTS.discLayout);
  assert.equal(checkedValue('dm-back'), DOME_DEFAULTS.back);
  assert.equal(checkedValue('dm-circle'), DOME_DEFAULTS.discCircle);
  assert.equal(checkedValue('dm-relief'), DOME_DEFAULTS.reliefSide);
  assert.equal(checkedValue('dm-border-style'), DOME_DEFAULTS.borderStyle);
  assert.equal(checkedValue('tone-curve'), TONE_FIELD_DEFAULTS.curve);
  assert.equal(checkedValue('polarity'), TONE_FIELD_DEFAULTS.polarity);
  assert.equal(checkedValue('format'), '3mf');
  // Switches: fit diameter and lock off, the fitter on.
  assert.match(html, /<input id="fit-diameter" type="checkbox" role="switch" class="switch" form="choices" autocomplete="off">/);
  assert.equal(CYLINDER_DEFAULTS.fitDiameter, false);
  assert.match(html, /<input id="fitter" type="checkbox" role="switch" class="switch" checked form="choices" autocomplete="off">/);
  assert.equal(CYLINDER_DEFAULTS.fitter, true);
  assert.match(html, /<input id="nl-lock" type="checkbox" role="switch" class="switch" form="choices" autocomplete="off">/);
  assert.equal(NIGHTLIGHT_DEFAULTS.lock, false);
  // The colour panel: lock on, Keep proportions, Thick border (PA-03, C-14, C-11).
  assert.match(html, /<input id="cp-lock" type="checkbox" role="switch" class="switch" checked form="choices" autocomplete="off">/);
  assert.equal(COLOUR_PANEL_DEFAULTS.lock, true);
  assert.equal(checkedValue('cp-fit'), COLOUR_PANEL_DEFAULTS.fit);
  assert.equal(checkedValue('cp-border-style'), COLOUR_PANEL_DEFAULTS.borderStyle);
});

// ---- PJ-01, PJ-02 (PT-01): a default the page derives from the photo.

test('PJ-01, PJ-02, PT-01: the colour panel\'s height defaults to the height the lock fits to the photo at the untouched width, and its reset restores it', () => {
  // A 600 × 400 photo: the untouched panel is 100 × 68 mm, so the height's reset reads 68 mm and is dimmed there.
  const photo = { width: 600, height: 400 };
  assert.equal(photoDefault('cp-height', photo), 68);
  assert.equal(boxDefault('cp-height'), '100', 'the markup\'s value, the default while there is no photo');
  assert.equal(photoDefault('cp-height', null), null);
  // Only this value is derived from the photo: the nightlight shade's lock and the cylinder's fit diameter are off
  // by default, and the dome's manual circle starts at its own values, whatever the photo.
  assert.deepEqual(PHOTO_DEFAULTS, ['cp-height']);
  for (const s of NUMERIC_SETTINGS) if (s.id !== 'cp-height') assert.equal(photoDefault(s.id, photo), null, s.id);
  assert.match(html, /<input id="cp-lock" type="checkbox" role="switch" class="switch" checked form="choices" autocomplete="off">/);
  assert.match(html, /<input id="nl-lock" type="checkbox" role="switch" class="switch" form="choices" autocomplete="off">/);
  assert.match(html, /<input id="fit-diameter" type="checkbox" role="switch" class="switch" form="choices" autocomplete="off">/);
  assert.match(html, /<input type="radio" name="dm-circle" value="auto" checked form="choices" autocomplete="off">/);
  // PT-01's steps: the height moved to 52.4 mm, so the lock moves the width to 76.6 mm; the reset brings back 100 × 68.
  assert.equal(+colourLockedWidth({ height: 52.4, borderWidth: COLOUR_PANEL_DEFAULTS.borderWidth }, 1.5).toFixed(2), 76.6);
  // For photos of many shapes: the untouched height, as a build writes it into the box, is the default's text, so
  // the reset is dimmed there; and the reset's width, from the unrounded default, is the untouched width exactly,
  // whose built height is the default again, so both resets stay dimmed.
  const sizes: [number, number][] = [[600, 400], [400, 600], [2931, 2933], [4032, 3024], [1920, 1080], [1000, 1000], [3000, 1000], [777, 1234], [1234, 777], [101, 357]];
  for (let k = 0; k < 200; k++) sizes.push([100 + ((k * 7919) % 3900), 100 + ((k * 104729) % 3900)]);
  for (const [width, height] of sizes) {
    const aspect = width / height;
    const exact = photoDefault('cp-height', { width, height })!;
    if (!(exact >= 10 && exact <= 1000)) continue; // PA-02 refuses the untouched panel of so long a photo
    const text = String(+exact.toFixed(2));
    const built = checkColourPanel({ ...COLOUR_PANEL_DEFAULTS }, aspect).settings.height;
    assert.equal(String(+built.toFixed(2)), text, `${width} × ${height}: the untouched build writes the default`);
    const resetWidth = String(+colourLockedWidth({ height: exact, borderWidth: COLOUR_PANEL_DEFAULTS.borderWidth }, aspect).toFixed(2));
    assert.equal(resetWidth, String(COLOUR_PANEL_DEFAULTS.width), `${width} × ${height}: the reset gives the untouched width`);
    const again = checkColourPanel({ ...COLOUR_PANEL_DEFAULTS, width: Number(resetWidth) }, aspect).settings.height;
    assert.equal(String(+again.toFixed(2)), text, `${width} × ${height}: and the height built from it is the default`);
  }
  // The page reads its defaults from this function, refreshes the resets when the photo or a fitted height changes,
  // and resets the height from the unrounded default.
  assert.ok(mainSource.includes('const derived = photoDefault(s.id, hasPhoto ? photoSize : null);'));
  assert.ok(mainSource.includes("if (s.id === 'cp-height') heightEdited(photoDefault(s.id, hasPhoto ? photoSize : null) ?? undefined);"));
  assert.match(mainSource, /setBox\('cp-height', String\(\+message\.height\.toFixed\(2\)\)\);[^]*?updateResets\(\);/);
  assert.match(mainSource, /aspect = message\.width \/ message\.height;[^]*?updateResets\(\);/);
  assert.match(mainSource, /button\.setAttribute\('aria-label', label\);/, 'the reset\'s name follows its default');
});
