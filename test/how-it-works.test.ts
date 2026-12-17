// How it works (HW-01 to HW-13): the four charts in the section Saved filament profiles. The worked values and texts of
// HW-03 to HW-06 and HW-11 come from the Mona Lisa's nightlight picture and from the first library entry, read from their
// files. src/how-it-works.ts is what the charts show and say; web/how-it-works.ts draws it, here on a stand-in for the
// few parts of a page that it uses.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import {
  ChartTone,
  chartNumbers,
  CURVE_NAMES,
  howItWorks,
  MONA_LISA_TONES,
  roundTicks,
  shareText,
  toneColumns,
  type ChartNumbers,
  type ChartView,
  type HowItWorksInput,
  type HowItWorksView,
} from '../src/how-it-works.js';
import { RULE_ID } from '../src/page-text.js';
import { dec, enc, luminance, toneMapper } from '../src/photo.js';
import { decodePng } from '../src/png.js';
import { GENERIC_WHITE, profileFrom, type StoredProfileSpec } from '../src/profile.js';
import { TONE_FIELD_DEFAULTS, type ToneFields } from '../src/tone-store.js';

interface SiteFiles {
  pageText(root: string, name: string, heldBack?: boolean): string;
  reachableModules(root: string): string[];
}
const site = (await import(new URL('../../tools/site-files.mjs', import.meta.url).href)) as SiteFiles;
const text = async (path: string) => new TextDecoder().decode(await readFile(path));

/** The first library entry, "Sunlu PLA Meta White Bambu X1C 202 0.4", as the page uses it once it is saved. */
const library = JSON.parse(await text('library/sunlu-pla-meta-white-bambu-x1c-202-0-4.json')) as StoredProfileSpec;
const SUNLU: StoredProfileSpec = { kind: 'stored', name: library.name, points: library.points, measured: library.measured };
const SUNLU_NAME = 'Sunlu PLA Meta White Bambu X1C 202 0.4 (measured 2026-12-06)';
/** The nightlight shade's defaults (t_min 0.8 mm, t_max 3 mm, Linear, Positive, no tone adjustment), with the generic white. */
const DEFAULTS: HowItWorksInput = { tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1, curve: 'linear', polarity: 'positive', profile: GENERIC_WHITE };
const chart = (view: HowItWorksView, id: ChartView['id']) => view.charts.find((c) => c.id === id)!;
/** A line's value at x, which it passes through. */
const at = (c: ChartView, mark: 'use' | 'other' | 'compare', x: number, nth = 0) => {
  const line = c.lines.filter((l) => l.mark === mark)[nth];
  const point = line.points.find((p) => Math.abs(p[0] - x) < 1e-9);
  assert.ok(point, `${c.id} passes ${x}`);
  return point[1];
};
const one = (x: number) => Number(x.toFixed(1));
const three = (x: number) => Number(x.toFixed(3));

test('HW-03: the tones of mona-lisa-nightlight.png, worked out from the file, are the 32 columns the page holds, and 66% are darker than mid-gray', async () => {
  const file = await readFile('inputs/P5/mona-lisa-nightlight.png');
  assert.equal(createHash('sha256').update(file).digest('hex'), 'd819252337b5cd13f48e0ee27698f1a23031daad47e359d8e7dabcf3911b91cc');
  const y = luminance(decodePng(new Uint8Array(file), (d) => new Uint8Array(inflateSync(d))));
  // Column k holds k/32 ≤ v < (k + 1)/32, with v = enc(Y), and the last also v = 1.
  const counts = new Array<number>(32).fill(0);
  for (const Y of y) {
    const v = enc(Y);
    assert.ok(v >= 0 && v <= 1);
    counts[v === 1 ? 31 : Math.floor(32 * v)]++;
  }
  assert.deepEqual(counts, [...MONA_LISA_TONES]);
  assert.deepEqual(toneColumns(y), [...MONA_LISA_TONES]);
  const shares = counts.map((n) => one((100 * n) / y.length));
  assert.deepEqual(shares, [1.6, 3.1, 6.6, 8.2, 7.6, 6.4, 5.6, 5.1, 4.8, 4.3, 3.5, 2.7, 2.1, 1.7, 1.5, 1.5, 1.5, 1.7, 2.2, 2.6, 2.7, 3.2, 4.3, 4.9, 4.1, 2.6, 1.5, 0.9, 0.6, 0.4, 0.3, 0.4]);
  const tones = chart(howItWorks(DEFAULTS), 'tones');
  assert.deepEqual(tones.columns.map(one), shares);
  assert.deepEqual([tones.y.lo, tones.y.hi, tones.y.title, tones.x.tone, tones.lines.length, tones.dots.length], [0, 10, '%', true, 0, 0]);
  assert.equal(tones.says, "The photo's tones: 66% of the Mona Lisa picture is darker than mid-gray.");
  // The same whatever the Tone tab and the profile in use.
  assert.deepEqual(chart(howItWorks({ ...DEFAULTS, gamma: 3, polarity: 'negative', profile: SUNLU }), 'tones'), tones);
});

test('HW-04: the tone map: 101 tones on each line, the curve in use drawn last; mid-gray at the defaults, with gamma 2 and with Negative', () => {
  const thickness = (input: HowItWorksInput, mark: 'use' | 'other' = 'use', nth = 0) => (v: number) => at(chart(howItWorks(input), 'map'), mark, v, nth);
  const values = (profile: HowItWorksInput['profile']) =>
    (['linear', 'perceptual', 'transmission'] as const).map((curve) => three(thickness({ ...DEFAULTS, curve, profile })(0.5)));
  assert.deepEqual(values(GENERIC_WHITE), [1.9, 1.75, 2.351]);
  assert.deepEqual(values(SUNLU), [1.9, 1.54, 2.095]);
  assert.equal(three(thickness({ ...DEFAULTS, gamma: 2 })(0.5)), 1.444);
  const negative = thickness({ ...DEFAULTS, polarity: 'negative' });
  assert.deepEqual([negative(0), negative(1)], [0.8, 3]);
  for (const curve of ['linear', 'perceptual', 'transmission'] as const) {
    const input = { ...DEFAULTS, curve, profile: SUNLU, brightness: 0.2, contrast: -0.3, gamma: 1.7 };
    const map = chart(howItWorks(input), 'map');
    assert.deepEqual(map.lines.map((l) => l.mark), ['other', 'other', 'use']);
    assert.deepEqual([map.y.lo, map.y.hi, map.y.title, map.x.tone], [0.8, 3, 'mm', true]);
    // Each line joins v = 0, 0.01, … 1, at the thickness toneMapper() gives for Y = dec(v), as the page gives a photo sample.
    const others = (['linear', 'perceptual', 'transmission'] as const).filter((c) => c !== curve);
    [...others, curve].forEach((c, k) => {
      const mapper = toneMapper({ ...input, curve: c, profile: profileFrom(SUNLU) });
      assert.deepEqual(map.lines[k].points, Array.from({ length: 101 }, (_, n) => [n / 100, mapper(dec(n / 100))]));
    });
  }
});

test('HW-05: the filament: its light from t_min to t_max, the generic white dashed beside another, and the dots of its own pairs', () => {
  const generic = chart(howItWorks(DEFAULTS), 'filament');
  assert.deepEqual([0.8, 1.9, 3].map((t) => one(at(generic, 'use', t))), [69.4, 45.7, 30.1]);
  assert.deepEqual(generic.lines.map((l) => l.mark), ['use']);
  assert.deepEqual([generic.dots, generic.x.lo, generic.x.hi, generic.x.title, generic.y.lo, generic.y.hi, generic.y.title], [[], 0.8, 3, 'mm', 0, 70, '%']);
  const sunlu = chart(howItWorks({ ...DEFAULTS, profile: SUNLU }), 'filament');
  const T = profileFrom(SUNLU).T;
  assert.deepEqual([0.8, 1.9, 3].map((t) => one(100 * T(t))), [39.8, 20.9, 13.6]);
  assert.deepEqual(sunlu.lines.map((l) => l.mark), ['compare', 'use']);
  // The dots are its pairs from 0.8 to 2.8 mm, and its line passes through each; the generic white sets the top at 70%.
  assert.deepEqual(sunlu.dots, SUNLU.points.slice(1, 7).map(([t, light]) => [t, 100 * light]));
  for (const [t, light] of sunlu.dots) assert.ok(Math.abs(at(sunlu, 'use', t) - light) < 1e-9);
  assert.equal(at(sunlu, 'compare', 0.8), 100 * 0.94 * Math.exp(-0.38 * 0.8));
  assert.deepEqual([sunlu.y.lo, sunlu.y.hi], [0, 70]);
  // Pairs at t_min and t_max count; none inside, none drawn.
  assert.deepEqual(chart(howItWorks({ ...DEFAULTS, tMin: 1.2, tMax: 2.4, profile: SUNLU }), 'filament').dots.map((d) => d[0]), [1.2, 1.6, 2, 2.4]);
  assert.deepEqual(chart(howItWorks({ ...DEFAULTS, tMin: 4.05, tMax: 4.3, profile: SUNLU }), 'filament').dots, []);
  // The top is the multiple of 10% at or just above the largest light drawn.
  const clear = (T: number): StoredProfileSpec => ({ kind: 'stored', name: 'Clear', points: [[0.8, T], [4.8, 0.5]] });
  assert.deepEqual([0.95, 0.9, 0.8962].map((T) => chart(howItWorks({ ...DEFAULTS, profile: clear(T) }), 'filament').y.hi), [100, 90, 90]);
  assert.equal(chart(howItWorks({ ...DEFAULTS, tMin: 4, tMax: 4.2 }), 'filament').y.hi, 30);
});

test('HW-06: the light of each tone as a share of the thinnest wall\'s, with each curve; the axis from the multiple of 10% below the lowest', () => {
  const glows = (input: HowItWorksInput) => {
    const lit = chart(howItWorks(input), 'lit');
    return { lit, black: one(at(lit, 'use', 0)), mid: one(at(lit, 'use', 0.5)), white: one(at(lit, 'use', 1)) };
  };
  const generic = (['linear', 'perceptual', 'transmission'] as const).map((curve) => glows({ ...DEFAULTS, curve }));
  assert.deepEqual(generic.map((g) => [g.black, g.mid, g.white]), [[43.3, 65.8, 100], [43.3, 69.7, 100], [43.3, 55.5, 100]]);
  const sunlu = (['linear', 'perceptual', 'transmission'] as const).map((curve) => glows({ ...DEFAULTS, curve, profile: SUNLU }));
  assert.deepEqual(sunlu.map((g) => [g.black, g.mid]), [[34.2, 52.5], [34.2, 63.6], [34.2, 48.3]]);
  assert.equal(glows({ ...DEFAULTS, polarity: 'negative' }).black, 100);
  assert.deepEqual([generic[0].lit.y.lo, generic[0].lit.y.hi, generic[0].lit.y.title, sunlu[0].lit.y.lo], [40, 100, '%', 30]);
  assert.deepEqual(generic[1].lit.lines.map((l) => l.mark), ['other', 'other', 'use']);
  // A glow far under 1%: the axis starts at 0.
  assert.equal(chart(howItWorks({ ...DEFAULTS, tMin: 0.2, tMax: 20 }), 'lit').y.lo, 0);
});

test('HW-07: every axis but the tone axis has at most five labels, at round values, and its title', () => {
  for (const [lo, hi, labels] of [[0, 10, [0, 5, 10]], [0.8, 3, [1, 1.5, 2, 2.5, 3]], [0, 70, [0, 20, 40, 60]], [40, 100, [40, 60, 80, 100]], [0, 100, [0, 50, 100]], [0.2, 0.4, [0.2, 0.25, 0.3, 0.35, 0.4]], [0.2, 20, [5, 10, 15, 20]]] as const) {
    assert.deepEqual(roundTicks(lo, hi), labels, `${lo} to ${hi}`);
  }
  // Round values: the multiples of one step, 1, 2 or 5 times a power of ten, between the ends, and no smaller step gives five or fewer.
  const steps = [-3, -2, -1, 0, 1, 2].flatMap((p) => [1, 2, 5].map((m) => m * 10 ** p));
  const multiples = (lo: number, hi: number, s: number) => Math.floor(hi / s + 1e-9) - Math.ceil(lo / s - 1e-9) + 1;
  const isRound = (a: { lo: number; hi: number; ticks: number[] }) => {
    const step = a.ticks.length > 1 ? a.ticks[1] - a.ticks[0] : steps.find((s) => multiples(a.lo, a.hi, s) <= 5)!;
    const s = steps.find((x) => Math.abs(x - step) < 1e-9 * x);
    return (
      s !== undefined &&
      a.ticks.every((t, k) => Math.abs(t - a.ticks[0] - k * s) < 1e-9 && Math.abs(t / s - Math.round(t / s)) < 1e-9) &&
      a.ticks.length === multiples(a.lo, a.hi, s) &&
      steps.filter((x) => x < s - 1e-12).every((x) => multiples(a.lo, a.hi, x) > 5)
    );
  };
  for (let k = 0; k < 300; k++) {
    const tMin = 0.2 + (k % 25) * 0.19;
    const input: HowItWorksInput = { ...DEFAULTS, tMin, tMax: Math.min(20, tMin + 0.2 + (k * 0.37) % 15), brightness: ((k % 7) - 3) / 3, gamma: 0.25 + (k % 9) * 0.4, profile: k % 2 ? SUNLU : GENERIC_WHITE };
    for (const c of howItWorks(input).charts) {
      for (const a of c.x.tone ? [c.y] : [c.x, c.y]) {
        assert.ok(a.ticks.length >= 1 && a.ticks.length <= 5, `${c.id} ${a.ticks}`);
        assert.ok(a.ticks.every((t) => t >= a.lo - 1e-9 && t <= a.hi + 1e-9) && isRound(a), `${c.id} ${a.lo} to ${a.hi}: ${a.ticks}`);
        assert.deepEqual(a.labels, a.ticks.map((t) => String(t)));
      }
      assert.deepEqual([c.x.ticks, c.x.title], c.x.tone ? [[], ''] : [c.x.ticks, 'mm']);
      assert.equal(c.y.title, c.id === 'map' ? 'mm' : '%');
      // Everything drawn is inside the axes.
      for (const [x, y] of [...c.lines.flatMap((l) => l.points), ...c.dots]) assert.ok(x >= c.x.lo - 1e-9 && x <= c.x.hi + 1e-9 && y >= c.y.lo - 1e-9 && y <= c.y.hi + 1e-9, `${c.id} ${x} ${y}`);
    }
  }
});

test('HW-08: the key, one item for each kind of mark drawn, with the curve and the profile in use as the Tone and Filament tabs name them', () => {
  assert.deepEqual(howItWorks(DEFAULTS).key, [{ mark: 'use', text: 'In use: Linear and Generic white' }, { mark: 'other', text: 'The other tone curves' }]);
  assert.deepEqual(howItWorks({ ...DEFAULTS, curve: 'transmission', profile: SUNLU }).key, [
    { mark: 'use', text: `In use: Transmission and ${SUNLU_NAME}` },
    { mark: 'other', text: 'The other tone curves' },
    { mark: 'compare', text: 'Generic white, for comparison' },
    { mark: 'dot', text: 'Measured' },
  ]);
  const unmeasured: StoredProfileSpec = { kind: 'stored', name: 'PLA Meta white', points: [[4.4, 0.2], [4.8, 0.1]] };
  assert.deepEqual(howItWorks({ ...DEFAULTS, curve: 'perceptual', profile: unmeasured }).key.map((k) => k.text), ['In use: Perceptual and PLA Meta white', 'The other tone curves', 'Generic white, for comparison']);
  assert.deepEqual(Object.values(CURVE_NAMES), ['Linear', 'Perceptual', 'Transmission']);
});

test('HW-09: a box that holds a value the page refuses keeps the last one it accepted, also while the section is closed', () => {
  const fields = (o: Partial<ToneFields>): ToneFields => ({ ...TONE_FIELD_DEFAULTS, ...o });
  const last: ChartNumbers = { tMin: 1, tMax: 4, brightness: 0.1, contrast: 0.2, gamma: 2 };
  assert.deepEqual(chartNumbers(fields({}), last), { tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1 });
  for (const [o, want] of [
    [{ gamma: 'abc' }, { gamma: 2 }],
    [{ gamma: '' }, { gamma: 2 }],
    [{ gamma: '4.01' }, { gamma: 2 }],
    [{ gamma: ' 0.25 ' }, { gamma: 0.25 }],
    [{ brightness: '-1.5', contrast: '0.95' }, { brightness: 0.1, contrast: 0.95 }],
    [{ contrast: '0,5' }, { contrast: 0.2 }],
    [{ tMin: '0.1' }, { tMin: 1 }],
    [{ tMax: '21' }, { tMax: 4 }],
    // C-30: under 0.2 mm apart, both keep their last values; 0.2 mm apart is accepted.
    [{ tMin: '2.9' }, { tMin: 1, tMax: 4 }],
    [{ tMin: '2.8' }, { tMin: 2.8 }],
    [{ tMin: 'x', tMax: '1.1' }, { tMin: 1, tMax: 4 }],
  ] as [Partial<ToneFields>, Partial<ChartNumbers>][]) {
    assert.deepEqual(chartNumbers(fields(o), last), { ...chartNumbers(fields({}), last), ...want }, JSON.stringify(o));
  }
  const tone = new ChartTone();
  assert.deepEqual(tone.numbers, { tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1 });
  tone.follow(fields({ gamma: '2' }));
  tone.follow(fields({ gamma: 'abc' }));
  assert.equal(tone.follow(fields({ gamma: '9' })).gamma, 2);
  assert.equal(tone.follow(fields({ gamma: '3' })).gamma, 3);
});

test('HW-09: the page follows the Tone tab even while the section is closed, and draws the group when it opens and as the values change', async () => {
  const [saved, main] = await Promise.all(['web/saved-filaments.ts', 'web/main.ts'].map(text));
  const update = /export function updateSavedFilaments\(\): void \{([\s\S]*?)\n\}/.exec(saved)![1];
  assert.match(update, /chartTone\.follow\(host\.tone\(\)\.fields\);\s*if \(isOpen\) draw\(\);/);
  assert.match(saved, /function draw\(\): void \{[\s\S]*?showHowItWorks\(howItWorks\(\{ \.\.\.chartTone\.follow\(tone\.fields\), curve: tone\.fields\.curve, polarity: tone\.fields\.polarity, profile: tone\.profile \}\)\);/);
  assert.ok(main.includes('tone: () => ({ fields: readToneFields(), profile: filaments.white() }), // HW-04 to HW-09'));
  // Every change to the Tone tab or the profile in use reaches updateSavedFilaments: toneChanged() and changeFilaments() call it.
  assert.match(main, /function showToneNotes\(\): void \{[\s\S]*?updateSavedFilaments\(\); \/\/ SF-16\n\}/);
  assert.match(main, /if \(whiteNow !== white\) toneChanged\(\);\n\s*else updateSavedFilaments\(\);/);
});

test('HW-11: each drawing\'s text alternative, word for word; thicknesses with at most two decimals, shares in whole percent or "under 1%"', () => {
  assert.deepEqual(howItWorks(DEFAULTS).charts.map((c) => c.says), [
    "The photo's tones: 66% of the Mona Lisa picture is darker than mid-gray.",
    'Tone map, Linear: black 3.00 mm, mid-gray 1.90 mm, white 0.80 mm.',
    'Filament, Generic white: light through 0.8 mm 69%, 1.9 mm 46%, 3 mm 30%.',
    "Lit, Linear: black glows at 43%, mid-gray at 66%, white at 100% of the thinnest wall's light.",
  ]);
  assert.deepEqual(howItWorks({ ...DEFAULTS, curve: 'perceptual', tMin: 1, tMax: 3.5, profile: SUNLU }).charts.slice(1).map((c) => c.says), [
    'Tone map, Perceptual: black 3.50 mm, mid-gray 1.79 mm, white 1.00 mm.',
    `Filament, ${SUNLU_NAME}: light through 1 mm 35%, 2.25 mm 18%, 3.5 mm 12%.`,
    "Lit, Perceptual: black glows at 33%, mid-gray at 63%, white at 100% of the thinnest wall's light.",
  ]);
  assert.deepEqual(howItWorks({ ...DEFAULTS, tMin: 0.2, tMax: 20, polarity: 'negative' }).charts.slice(2).map((c) => c.says), [
    'Filament, Generic white: light through 0.2 mm 87%, 10.1 mm 2%, 20 mm under 1%.',
    "Lit, Linear: black glows at 100%, mid-gray at 2%, white at under 1% of the thinnest wall's light.",
  ]);
  assert.deepEqual([0.4, 0.5, 0.6, 99.5, 100].map(shareText), ['under 1%', '1%', '1%', '100%', '100%']);
});

test('HW-01, HW-02, HW-11, RC-01: the group after the introduction and before the two buttons, its texts word for word, on both sites; nothing in it takes the focus', () => {
  for (const heldBack of [true, false]) {
    const page = site.pageText('.', 'index.html', heldBack).replace(/<!--[\s\S]*?-->/g, '');
    const group = /<section id="how-it-works" aria-labelledby="hw-title">([\s\S]*?)<\/section>/.exec(page)![1];
    assert.ok(page.indexOf('<p id="saved-intro"></p>') < page.indexOf('<section id="how-it-works"'));
    assert.ok(page.indexOf('</section>', page.indexOf('<section id="how-it-works"')) < page.indexOf('<button id="saved-calibrate"'));
    assert.ok(page.indexOf('<section id="library-note"') < page.indexOf('<p id="saved-intro"></p>'));
    const read = group.split(/<[^>]+>/).map((s) => s.trim()).filter(Boolean);
    assert.deepEqual(read, [
      'How it works',
      "How the Mona Lisa picture, the nightlight shade's preset, becomes walls and light, with the Tone tab's settings and the filament profile in use.",
      "1. The photo's tones",
      'How much of the picture is at each tone, from black to white.',
      '2. Tone map',
      'The wall thickness the tone curve gives each tone.',
      '3. Filament',
      'The share of light a wall of each thickness lets through.',
      '4. Lit',
      "How bright each tone glows, as a share of the thinnest wall's light.",
    ]);
    assert.equal(group.match(/<h3 id="hw-title">How it works<\/h3>\s*<p id="hw-text" class="hint">/g)?.length, 1);
    assert.deepEqual([...group.matchAll(/<canvas id="(hw-[a-z]+)" class="hw-drawing" role="img"><\/canvas>/g)].map((m) => m[1]), ['hw-tones', 'hw-map', 'hw-filament', 'hw-lit']);
    assert.match(group, /<ul id="hw-key" class="hw-key"><\/ul>\s*$/);
    assert.doesNotMatch(group, /<(?:button|a|input|select|textarea)\b|tabindex/);
  }
  for (const input of [DEFAULTS, { ...DEFAULTS, profile: SUNLU, curve: 'transmission' as const, polarity: 'negative' as const }]) {
    const view = howItWorks(input);
    for (const t of [...view.charts.flatMap((c) => [c.says, c.x.title, c.y.title, ...c.x.labels, ...c.y.labels]), ...view.key.map((k) => k.text)]) assert.doesNotMatch(t, RULE_ID, t);
  }
});

test('HW-07, HW-10, HW-12: the grid and the drawings\' shape in the style sheet; colors read from it; the page\'s own code, reachable from the page, with no outside library', async () => {
  const [css, web, src] = await Promise.all(['web/style.css', 'web/how-it-works.ts', 'src/how-it-works.ts'].map(text));
  for (const rule of [
    '.hw-grid { display: grid; gap: 14px 12px; margin-top: 8px; }',
    '.hw-grid.hw-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }',
    // HW-10: each chart a column with its drawing at its foot, 3 by 2, at least 4 pixels under the hint.
    '.hw-chart { min-width: 0; display: flex; flex-direction: column; }',
    '.hw-chart p.hint { margin: 2px 0 4px; }',
    '.hw-drawing { display: block; flex: none; width: 100%; height: auto; aspect-ratio: 3 / 2; margin-top: auto; }',
    '.hw-sample { flex: none; width: 22px; height: 12px; }',
  ]) assert.ok(css.split('\n').includes(rule), rule);
  // HW-10: never four in a row; and the grid's rows stretch both charts of a row to the taller's height, as a grid does
  // unless told otherwise, so that their drawings, as tall as each other, have their tops level.
  assert.doesNotMatch(css, /hw-4|repeat\(4/);
  const rules = css.split('\n').filter((l) => /^\.hw-(?:grid|chart|drawing)\b/.test(l));
  assert.equal(rules.length, 5);
  assert.doesNotMatch(rules.join('\n'), /align-|justify-|place-|grid-auto-rows|grid-template-rows|max-height|height: \d/);
  // The hint's own color and size, and the section's background, which the dots' rings take (--panel).
  assert.match(css, /^\.hint \{ color: var\(--muted\); font-size: 12px;/m);
  assert.match(css, /^#cal-view, #saved-view \{[^}]*background: var\(--panel\);/m);
  // Every color is the style sheet's, read as the page shows it: but black and white at the strip's ends.
  assert.deepEqual([...web.matchAll(/#[0-9a-f]{3,6}\b/gi)].map((m) => m[0]), ['#000', '#fff']);
  assert.ok(web.includes("return { hint: hint.color, font: `${hint.fontSize} ${hint.fontFamily}`, size: parseFloat(hint.fontSize) || 12, line: token('--line'), accent: token('--accent'), background: token('--panel') };"));
  assert.deepEqual([...web.matchAll(/^import .*$/gm)].map((m) => m[0]), ["import type { ChartView, HowItWorksView, KeyItem, Mark } from '../src/how-it-works.js';"]);
  assert.deepEqual([...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]), ['./photo.js', './profile.js', './slider.js', './tone-store.js', './ui-settings.js']);
  assert.doesNotMatch(web, /\.style\b|setAttribute\('style'|innerHTML|tabindex|tabIndex|focus\(/);
  for (const module of ['build/web/how-it-works.js', 'build/src/how-it-works.js']) assert.ok(site.reachableModules('.').includes(module), module);
});

// ---- The drawings, on a stand-in for the parts of a page that web/how-it-works.ts uses: its elements, a canvas's 2D
// context that keeps what is drawn on it, the style sheet's colors in a light and a dark theme, and screen pixels at 2.

type Op =
  | { op: 'stroke'; path: number[][][]; style: unknown; width: number; dash: number[]; cap: string; alpha: number }
  | { op: 'fill'; path: number[][][]; style: unknown; alpha: number }
  | { op: 'fillRect'; rect: number[]; style: unknown; width: number }
  | { op: 'strokeRect'; rect: number[]; style: unknown; width: number }
  | { op: 'text'; text: string; x: number; y: number; align: string; style: unknown; font: string };

class Context {
  readonly ops: Op[] = [];
  strokeStyle: unknown = '#000';
  fillStyle: unknown = '#000';
  lineWidth = 1;
  lineCap = 'butt';
  lineJoin = 'miter';
  globalAlpha = 1;
  textAlign = 'start';
  font = '10px sans-serif';
  transform: number[] = [1, 0, 0, 1, 0, 0];
  private dash: number[] = [];
  private path: number[][][] = [];
  setTransform(...m: number[]): void {
    this.transform = m;
  }
  setLineDash(dash: number[]): void {
    this.dash = [...dash];
  }
  measureText(text: string): { width: number } {
    return { width: 7 * text.length };
  }
  beginPath(): void {
    this.path = [];
  }
  moveTo(x: number, y: number): void {
    this.path.push([[x, y]]);
  }
  lineTo(x: number, y: number): void {
    this.path.at(-1)!.push([x, y]);
  }
  closePath(): void {}
  arc(x: number, y: number, r: number): void {
    this.path.push([[x, y, r]]);
  }
  stroke(): void {
    this.ops.push({ op: 'stroke', path: this.path, style: this.strokeStyle, width: this.lineWidth, dash: this.dash, cap: this.lineCap, alpha: this.globalAlpha });
  }
  fill(): void {
    this.ops.push({ op: 'fill', path: this.path, style: this.fillStyle, alpha: this.globalAlpha });
  }
  fillRect(...rect: number[]): void {
    this.ops.push({ op: 'fillRect', rect, style: this.fillStyle, width: this.lineWidth });
  }
  strokeRect(...rect: number[]): void {
    this.ops.push({ op: 'strokeRect', rect, style: this.strokeStyle, width: this.lineWidth });
  }
  fillText(text: string, x: number, y: number): void {
    this.ops.push({ op: 'text', text, x, y, align: this.textAlign, style: this.fillStyle, font: this.font });
  }
  createLinearGradient(...at: number[]) {
    const stops: [number, string][] = [];
    return { at, stops, addColorStop: (offset: number, color: string) => void stops.push([offset, color]) };
  }
}

class Part {
  readonly attributes = new Map<string, string>();
  children: Part[] = [];
  parentElement: Part | null = null;
  className = '';
  clientWidth = 0;
  textContent = '';
  /** A canvas's: setting its size clears what is drawn on it, as a browser's does. */
  context: Context | null = null;
  private size = [300, 150];
  constructor(readonly localName: string) {}
  get width(): number {
    return this.size[0];
  }
  set width(w: number) {
    this.size[0] = w;
    this.context = null;
  }
  get height(): number {
    return this.size[1];
  }
  set height(h: number) {
    this.size[1] = h;
    this.context = null;
  }
  getContext(kind: string): Context | null {
    if (this.localName !== 'canvas' || kind !== '2d') return null;
    return (this.context ??= new Context());
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  append(...parts: Part[]): void {
    for (const p of parts) {
      p.parentElement = this;
      this.children.push(p);
    }
  }
  replaceChildren(...parts: Part[]): void {
    this.children = [];
    this.append(...parts);
  }
}

const parts = new Map<string, Part>();
const named = (id: string, name = 'div') => {
  const p = new Part(name);
  p.setAttribute('id', id);
  parts.set(id, p);
  return p;
};
const group = named('how-it-works', 'section');
const title = named('hw-title', 'h3');
const hint = named('hw-text', 'p');
const grid = named('hw-charts');
const IDS = ['hw-tones', 'hw-map', 'hw-filament', 'hw-lit'];
const cells = IDS.map((id) => {
  const cell = new Part('div');
  cell.append(named(id, 'canvas'));
  return cell;
});
grid.append(...cells);
named('hw-key', 'ul');
/** The style sheet's tokens and the hint's color in each theme, as a browser gives them. */
const THEMES = {
  light: { hint: 'rgb(102, 102, 95)', '--line': '#d9d9d2', '--accent': '#1f5fbf', '--panel': '#ffffff' },
  dark: { hint: 'rgb(163, 163, 154)', '--line': '#3a3a35', '--accent': '#7aa7f0', '--panel': '#1d1d1a' },
};
let theme: keyof typeof THEMES = 'light';
const themeChanged: (() => void)[] = [];
const observed: { observe: Part[]; report: () => void } = { observe: [], report: () => undefined };
Object.assign(globalThis, {
  document: {
    getElementById: (id: string) => parts.get(id) ?? null,
    createElement: (name: string) => new Part(name),
  },
  window: {
    devicePixelRatio: 2,
    getComputedStyle: (p: Part) => ({
      color: p === hint ? THEMES[theme].hint : 'rgb(0, 0, 0)',
      fontSize: p === hint ? '12px' : '14px',
      fontFamily: 'system-ui, sans-serif',
      getPropertyValue: (name: string) => ` ${(THEMES[theme] as Record<string, string>)[name] ?? ''}`,
    }),
    matchMedia: (query: string) => ({
      addEventListener: (type: string, fn: () => void) => {
        assert.deepEqual([query, type], ['(prefers-color-scheme: dark)', 'change']);
        themeChanged.push(fn);
      },
    }),
  },
  ResizeObserver: class {
    constructor(report: () => void) {
      observed.report = report;
    }
    observe(p: Part) {
      observed.observe.push(p);
    }
  },
});
const drawing = await import(new URL('../web/how-it-works.js', import.meta.url).href);
drawing.initHowItWorks();

/** The group takes this width: its cells take theirs, as the grid would make them, and the observer reports. */
function widen(w: number): void {
  group.clientWidth = w;
  title.clientWidth = w;
  const columns = w >= 400 ? 2 : 1;
  for (const cell of cells) cell.clientWidth = Math.floor((w - 12 * (columns - 1)) / columns);
  observed.report();
}
const canvas = (id: string) => parts.get(id)!;
const ops = (id: string) => canvas(id).context?.ops ?? [];

test('HW-10: two by two from 400 pixels, else one under another, never four in a row; each drawing as wide as its cell and two thirds as tall', () => {
  assert.deepEqual(observed.observe, [title], 'the title, as wide as the group, keeps its height whatever the charts do');
  group.clientWidth = 0;
  drawing.showHowItWorks(howItWorks(DEFAULTS));
  assert.equal(canvas('hw-map').context, null, 'not drawn while the section is closed');
  // 760 pixels is the most the section's content takes (SF-03), as at 1600 × 900; at 1280 × 760 the group is about 572.
  for (const [w, layout, cell] of [[760, 'hw-grid hw-2', 374], [720, 'hw-grid hw-2', 354], [572, 'hw-grid hw-2', 280], [400, 'hw-grid hw-2', 194], [399, 'hw-grid hw-1', 399]] as const) {
    widen(w);
    assert.equal(grid.className, layout, `${w}`);
    for (const id of IDS) {
      // At the screen's own pixels, 2 to a CSS pixel here, and drawn in CSS pixels.
      assert.deepEqual([canvas(id).width, canvas(id).height, canvas(id).context?.transform], [2 * cell, Math.round((4 * cell) / 3), [2, 0, 0, 2, 0, 0]], `${w} ${id}`);
    }
  }
  for (let w = 1; w <= 2000; w += 7) {
    widen(w);
    assert.equal(grid.className, w >= 400 ? 'hw-grid hw-2' : 'hw-grid hw-1', `${w}`);
  }
});

test('HW-03 to HW-08, HW-11: what each drawing holds, in the theme\'s colors and inside its bounds: gridlines, labels, the strip, columns, lines and dots, and the key', () => {
  for (const w of [760, 588, 399]) {
    widen(w);
    for (const input of [DEFAULTS, { ...DEFAULTS, curve: 'perceptual' as const, profile: SUNLU }]) {
      const view = howItWorks(input);
      drawing.showHowItWorks(view);
      const look = THEMES[theme];
      for (const c of view.charts) {
        const id = `hw-${c.id}`;
        assert.equal(canvas(id).getAttribute('aria-label'), c.says);
        const width = canvas(id).width / 2, height = canvas(id).height / 2;
        const all = ops(id);
        const of = <K extends Op['op']>(op: K) => all.filter((o): o is Extract<Op, { op: K }> => o.op === op);
        // HW-07: faint gridlines in the border's color at the labels, 1 pixel wide, first.
        const [grid1, ...strokes] = of('stroke');
        assert.deepEqual([grid1.style, grid1.width, grid1.path.length], [look['--line'], 1, c.y.ticks.length + c.x.ticks.length]);
        // The labels, then the titles, in the hint's color and size.
        const texts = of('text');
        assert.deepEqual(texts.map((t) => t.text), [...c.y.labels, c.y.title, ...c.x.labels, ...(c.x.tone ? ['black', 'white'] : [c.x.title])]);
        assert.ok(texts.every((t) => t.style === look.hint && t.font === '12px system-ui, sans-serif'));
        // HW-03: the columns, gray at half strength, as one shape of 32.
        const fills = of('fill');
        const columns = fills.filter((f) => f.alpha === 0.5);
        assert.deepEqual(columns.map((f) => [f.style, f.path[0].length]), c.columns.length ? [[look.hint, 2 + 2 * 32]] : []);
        // HW-04 to HW-06: the lines in order, the one in use last; 2 pixels in the accent color, else 1.5 in gray, dashed for the generic white; round ends.
        const want = c.lines.map((l) => [l.mark === 'use' ? look['--accent'] : look.hint, l.mark === 'use' ? 2 : 1.5, l.mark === 'compare' ? [3, 4] : [], 'round', l.points.length]);
        assert.deepEqual(strokes.map((s) => [s.style, s.width, s.dash, s.cap, s.path[0].length]), want);
        // HW-05, HW-07: each dot 8 pixels across in the accent color, over a ring 2 pixels wide in the background color.
        const dots = fills.filter((f) => f.alpha === 1).map((f) => [f.style, f.path[0][0][2]]);
        assert.deepEqual(dots, c.dots.flatMap(() => [[look['--panel'], 6], [look['--accent'], 4]]));
        // HW-07: under the tone axis, a strip 6 pixels tall from black to white, in a frame of 1 pixel in the hint color.
        const strip = of('fillRect');
        const frame = of('strokeRect');
        if (c.x.tone) {
          assert.deepEqual([strip.length, strip[0].rect[3], (strip[0].style as { stops: unknown }).stops], [1, 6, [[0, '#000'], [1, '#fff']]]);
          assert.deepEqual([frame.length, frame[0].style, frame[0].width, frame[0].rect[3], frame[0].rect[2] - strip[0].rect[2]], [1, look.hint, 1, 7, 1]);
          assert.deepEqual([strip[0].rect[0], strip[0].rect[0] + strip[0].rect[2]], [Math.min(...texts.filter((t) => t.text === 'black').map((t) => t.x)), texts.find((t) => t.text === 'white')!.x]);
        } else assert.deepEqual([strip.length, frame.length], [0, 0]);
        // Everything inside the drawing: every point drawn, every dot with its ring, every label by its width.
        const inside = (x: number, y: number, what: string) => assert.ok(x >= -0.01 && x <= width + 0.01 && y >= -0.01 && y <= height + 0.01, `${w} ${c.id} ${what} ${x} ${y}`);
        for (const o of all) {
          if (o.op === 'stroke' || o.op === 'fill') for (const p of o.path.flat()) for (const [dx, dy] of p.length === 3 ? [[-p[2], 0], [p[2], 0], [0, -p[2]], [0, p[2]]] : [[0, 0]]) inside(p[0] + dx, p[1] + dy, o.op);
          if (o.op === 'fillRect' || o.op === 'strokeRect') for (const [x, y] of [[o.rect[0], o.rect[1]], [o.rect[0] + o.rect[2], o.rect[1] + o.rect[3]]]) inside(x, y, o.op);
          if (o.op === 'text') {
            const wide = 7 * o.text.length;
            const from = o.align === 'right' ? o.x - wide : o.align === 'center' ? o.x - wide / 2 : o.x;
            inside(from, o.y - 9, `text ${o.text}`);
            inside(from + wide, o.y, `text ${o.text}`);
          }
        }
        // The y axis's labels clear the plot by 8 pixels, more than a dot's reach.
        const plotLeft = grid1.path[0][0][0];
        for (const t of texts.slice(0, c.y.labels.length)) assert.equal(t.x, plotLeft - 8);
      }
      // HW-08: each item of the key, its sample hidden from screen readers before its text, drawn as the mark it stands for.
      const key = canvas('hw-key');
      assert.deepEqual(key.children.map((li) => [li.localName, li.children[0].localName, li.children[0].className, li.children[0].getAttribute('aria-hidden'), li.children[1].textContent]), view.key.map((k) => ['li', 'canvas', 'hw-sample', 'true', k.text]));
      view.key.forEach((k, n) => {
        const [first] = key.children[n].children[0].context!.ops;
        if (k.mark === 'dot') assert.deepEqual([first.op, first.op === 'fill' && first.style], ['fill', look['--panel']]);
        else assert.deepEqual(first.op === 'stroke' && [first.style, first.width, first.dash], [k.mark === 'use' ? look['--accent'] : look.hint, k.mark === 'use' ? 2 : 1.5, k.mark === 'compare' ? [3, 4] : []]);
      });
    }
  }
});

test('HW-07: when the theme changes while the section is open, the charts and the key are drawn again in its colors', () => {
  widen(588);
  drawing.showHowItWorks(howItWorks({ ...DEFAULTS, profile: SUNLU }));
  const colors = () => [...IDS.flatMap((id) => ops(id)), ...canvas('hw-key').children.flatMap((li) => li.children[0].context!.ops)].map((o) => (o.op === 'stroke' || o.op === 'strokeRect' ? o.style : o.style)).filter((s) => typeof s === 'string');
  const before = new Set(colors());
  assert.deepEqual([...before].sort(), [THEMES.light.hint, ...['--line', '--accent', '--panel'].map((t) => (THEMES.light as Record<string, string>)[t])].sort());
  theme = 'dark';
  assert.equal(themeChanged.length, 1);
  themeChanged[0]();
  assert.deepEqual([...new Set(colors())].sort(), [THEMES.dark.hint, ...['--line', '--accent', '--panel'].map((t) => (THEMES.dark as Record<string, string>)[t])].sort());
  theme = 'light';
  themeChanged[0]();
  assert.deepEqual(new Set(colors()), before);
});
