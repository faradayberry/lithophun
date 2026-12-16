// The colour panel's fine lines (colour panel v1.1): CT-13 to CT-16, CO-35's
// coarse grid and offered pitch, and CO-72's print note. CO-34's rule is
// written out again here, apart from src/separation.ts, so that each is
// checked against the other. CT-17 needs a browser and a slicer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { decodePng, type Rgba8 } from '../src/png.js';
import { dec } from '../src/photo.js';
import { deltaE, oklab } from '../src/colour.js';
import { layerLimits, lineRows, logR, separate, targetOf, wholeLayers, type Stack } from '../src/separation.js';
import { buildColourPanel, checkColourPanel, COLOUR_PANEL_DEFAULTS, colourPrintNote, colourSamples, type ColourPanelModel, type ColourPanelSettings } from '../src/colour-panel.js';
import { panelGrid } from '../src/panel.js';
import { COARSE_DIVISIONS, PREVIEW_DIVISIONS, previewFor } from '../src/preview-mesh.js';
import type { PreviewData } from '../src/preview-light.js';
import { previewDivisions, previewLine, previewPlan, PRINT_DIVISIONS } from '../src/print-pitch.js';
import { offeredPitch } from '../src/page-refusals.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
const photo = async (): Promise<Rgba8> => decodePng(new Uint8Array(await readFile(P1)), inflateSync);

/** The two sets of settings CT-13 and CT-15 use. */
const JOBS: [string, Partial<ColourPanelSettings>][] = [['the defaults', {}], ['saturation 2 and t_max 5 mm', { saturation: 2, tMax: 5 }]];

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A photo of one colour. */
function plainPhoto(colour: readonly number[], width: number, height: number): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let p = 0; p < width * height; p++) data.set([colour[0], colour[1], colour[2], 255], 4 * p);
  return { width, height, data };
}

// ---- CO-34, from its text.

/** (e): a number within 10⁻⁹ of a whole number counts as that whole number. */
const near = (x: number) => (Math.abs(x - Math.round(x)) <= 1e-9 ? Math.round(x) : x);

/** (a): the rows of the grid in a line, ⌈ℓ / p⌉ and at least one. */
const rowsOfLine = (s: ColourPanelSettings) => Math.max(1, Math.ceil(near(s.lineWidth / s.pitch)));

/** (b): line c's offset, by c mod 4. */
const OFFSETS = [7 / 8, 3 / 8, 5 / 8, 1 / 8];

/** CO-16: each body's fewest and most whole layers. */
function limitsOf(s: ColourPanelSettings): [number, number][] {
  const colour: [number, number] = [1, Math.floor(near(s.tc / s.layerHeight))];
  return [colour, colour, colour, [Math.ceil(near(s.tMin / s.layerHeight)), Math.floor(near(s.tMax / s.layerHeight))]];
}

/** (c): u_1 to u_4, in layers, of a sample's thicknesses in mm before rounding. */
const layersBefore = (t: ArrayLike<number>, s: ColourPanelSettings) => limitsOf(s).map(([lo, hi], b) => Math.min(hi, Math.max(lo, t[b] / s.layerHeight)));

/** (c): U_1 to U_4, the sums of u. */
const heightsBefore = (t: ArrayLike<number>, s: ColourPanelSettings) => layersBefore(t, s).map((_, b, u) => u.slice(0, b + 1).reduce((sum, v) => sum + v, 0));

/** (c), (d): z_1 to z_4, in whole layers, of a photo sample in row j. */
function interfacesAt(t: ArrayLike<number>, s: ColourPanelSettings, j: number): number[] {
  const U = heightsBefore(t, s);
  const offset = OFFSETS[Math.floor(j / rowsOfLine(s)) % 4];
  const z = [0, 1, 2].map((b) => Math.floor(near(U[b] + offset)));
  const [lo, hi] = limitsOf(s)[3];
  return [...z, Math.min(z[2] + hi, Math.max(z[2] + lo, Math.floor(near(U[3] + 1 / 2))))];
}

/** What separation gives one colour, in mm, before rounding (CO-30 to CO-33). */
function separated(stack: Stack, colour: readonly number[], saturation: number): Float64Array {
  const [R, G, B] = colour.map((v) => dec(v / 255));
  return separate(stack, targetOf(stack, R, G, B, saturation)).t;
}

/** A model's photo samples in row j. */
function photoRow(model: ColourPanelModel, j: number): number[] {
  const cols = model.nU + 1;
  return Array.from({ length: cols }, (_, i) => j * cols + i).filter((k) => model.inPhoto[k] === 1);
}

test('CT-13: photos of 20 random colours: each colour body just under or just over its own thickness, the white body inside its limits, each row alike, and over four neighbouring lines each interface within 1/8 layer', { timeout: 600000 }, () => {
  const random = rng(20261212);
  for (let n = 0; n < 20; n++) {
    const colour = [0, 1, 2].map(() => Math.floor(256 * random()));
    const image = plainPhoto(colour, 40, 5);
    for (const [name, given] of JOBS) {
      const label = `rgb(${colour.join(', ')}) at ${name}`;
      const model = buildColourPanel(image, given);
      const s = model.settings;
      assert.deepEqual([s.width, s.pitch, s.saturation, s.tMax], [100, 0.4, given.saturation ?? 1, given.tMax ?? 3]);
      const t = separated(checkColourPanel({ ...COLOUR_PANEL_DEFAULTS, ...given }, 8).stack, colour, s.saturation);
      const u = layersBefore(t, s), U = heightsBefore(t, s);
      const [lo, hi] = limitsOf(s)[3];
      const lines: number[] = []; // a sample of each photo row: at this pitch a line is one row
      assert.equal(rowsOfLine(s), 1);
      for (let j = 0; j <= model.nV; j++) {
        const row = photoRow(model, j);
        if (row.length === 0) continue;
        lines.push(row[0]);
        for (const k of row) {
          const counts = model.layers.subarray(4 * k, 4 * k + 4);
          for (let b = 0; b < 3; b++) {
            if (counts[b] !== Math.floor(near(u[b])) && counts[b] !== Math.ceil(near(u[b]))) assert.fail(`${label}, row ${j}, body ${b + 1}: ${counts[b]} layers for ${u[b]}`);
            if (counts[b] < 1) assert.fail(`${label}, row ${j}, body ${b + 1}: no layer`);
          }
          if (counts[3] < lo || counts[3] > hi) assert.fail(`${label}, row ${j}: the white body has ${counts[3]} layers, outside ${lo} to ${hi}`);
          for (let b = 0; b < 4; b++) if (counts[b] !== model.layers[4 * row[0] + b]) assert.fail(`${label}, row ${j}: body ${b + 1} changes along the row`);
        }
      }
      assert.ok(lines.length >= 24, `${label}: ${lines.length} lines`);
      for (let first = 0; first + 4 <= lines.length; first++) {
        for (let b = 0; b < 3; b++) {
          const mean = lines.slice(first, first + 4).reduce((sum, k) => sum + model.interfaces[b][k], 0) / 4;
          assert.ok(Math.abs(mean - U[b]) <= 1 / 8 + 1e-9, `${label}, four lines from line ${first}: z_${b + 1} is ${mean} on average for ${U[b]}`);
        }
      }
    }
  }
});

test('CT-14: at pitches of 0.4, 0.25, 0.2 and 0.1 mm a line is 1, 2, 2 and 4 rows, counted from the top row; its rows are alike, and z_1 is one layer higher in the lines whose offset is 7/8 or 5/8', () => {
  const colour = [110, 160, 140];
  const image = plainPhoto(colour, 30, 20);
  for (const [pitch, rows] of [[0.4, 1], [0.25, 2], [0.2, 2], [0.1, 4]]) {
    // This border puts the first photo row inside a line at the three finer pitches, so that lines counted from there would fail.
    const model = buildColourPanel(image, { width: 20, borderWidth: 1.75, pitch });
    const s = model.settings;
    const U1 = heightsBefore(separated(checkColourPanel({ ...COLOUR_PANEL_DEFAULTS, pitch }, 1.5).stack, colour, 1), s)[0];
    assert.ok(U1 % 1 >= 0.45 && U1 % 1 <= 0.55, `U_1 is ${U1}`);
    const label = `pitch ${pitch} mm`;
    assert.equal(lineRows(s.lineWidth, pitch), rows, label);
    const photoRows = Array.from({ length: model.nV + 1 }, (_, j) => j).filter((j) => photoRow(model, j).length > 0);
    if (rows > 1) assert.notEqual(photoRows[0] % rows, 0, `${label}: the first photo row starts a line`);
    const seen = new Map<number, string>(); // each line's four layer counts
    for (const j of photoRows) {
      const line = Math.floor(j / rows);
      const higher = line % 4 === 0 || line % 4 === 2; // offsets 7/8 and 5/8
      for (const k of photoRow(model, j)) {
        assert.equal(model.interfaces[0][k], Math.floor(U1) + (higher ? 1 : 0), `${label}, row ${j}, line ${line}`);
        const counts = model.layers.subarray(4 * k, 4 * k + 4).join(' ');
        assert.equal(counts, seen.get(line) ?? counts, `${label}, row ${j}: line ${line}'s rows differ`);
        seen.set(line, counts);
      }
    }
    assert.ok(seen.size >= 20, `${label}: ${seen.size} lines`);
  }
});

test('CO-34 (e): a number within 10⁻⁹ of a whole number counts as that whole number, in a line\'s rows and in an interface\'s height', () => {
  // 0.54 / 0.09 works out as 6.000000000000001: 6 rows, and not a seventh.
  assert.ok(0.54 / 0.09 > 6);
  assert.equal(lineRows(0.54, 0.09), 6);
  assert.equal(lineRows(0.4, 2.5), 1);
  // U_1 + 7/8 a little short of 2 counts as 2 within 10⁻⁹, and no further.
  const h = 0.08;
  const limits = layerLimits({ h, tc: 0.8, tMin: 0.8, tMax: 3 });
  const layers = new Int32Array(4);
  for (const [short, expected] of [[0, 2], [5e-10, 2], [2e-9, 1]]) {
    wholeLayers([(1.125 - short) * h, h, h, 10 * h], h, limits, 7 / 8, layers);
    assert.equal(layers[0], expected, `short of it by ${short}`);
  }
});

test('CO-16, CO-34 (c): where t_c, t_min and t_max are not whole layers, each body keeps to the whole layers they allow', () => {
  // Black, white and six strong colours, so that separation takes every body to both its limits.
  const colours = [[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 255, 0], [0, 0, 255], [0, 255, 255], [255, 0, 255], [255, 255, 0]];
  const image = plainPhoto([0, 0, 0], 80, 40);
  for (let p = 0; p < 80 * 40; p++) image.data.set(colours[Math.floor((p % 80) / 20) + 4 * Math.floor(p / 80 / 20)], 4 * p);
  const given = { width: 40, pitch: 0.25, layerHeight: 0.1, tc: 0.35, tMin: 0.85, tMax: 4.97, saturation: 2 };
  const checked = checkColourPanel({ ...COLOUR_PANEL_DEFAULTS, ...given }, 2);
  const s = checked.settings;
  assert.deepEqual(limitsOf(s), [[1, 3], [1, 3], [1, 3], [9, 49]]);
  const { nU, nV } = panelGrid(s.width, s.height, s.pitch);
  const before = colourSamples(image, checked, nU, nV, { compare: false, unrounded: true }).thickness!;
  const model = buildColourPanel(image, given);
  const beyond = { colour: 0, whiteLow: 0, whiteHigh: 0 }; // samples separated to between the last whole layer and the limit itself
  for (let k = 0; k < model.inPhoto.length; k++) {
    if (!model.inPhoto[k]) continue;
    const t = before.subarray(4 * k, 4 * k + 4);
    if ([0, 1, 2].some((b) => t[b] / s.layerHeight > 3.4)) beyond.colour++;
    if (t[3] / s.layerHeight < 8.6) beyond.whiteLow++;
    if (t[3] / s.layerHeight > 49.6) beyond.whiteHigh++;
    const z = interfacesAt(t, s, Math.floor(k / (nU + 1)));
    limitsOf(s).forEach(([lo, hi], b) => {
      const count = model.layers[4 * k + b];
      if (count < lo || count > hi) assert.fail(`sample ${k}: body ${b + 1} has ${count} layers, outside ${lo} to ${hi}`);
      if (model.interfaces[b][k] !== z[b]) assert.fail(`sample ${k}: z_${b + 1} is ${model.interfaces[b][k]} layers, not ${z[b]}`);
    });
  }
  for (const [limit, samples] of Object.entries(beyond)) assert.ok(samples > 100, `${limit}: ${samples} samples`);
});

test('CT-15: photo P1 in blocks of four lines by four samples: the lines\' mean colour lies within 0.006 of the colour before them on average, and at the defaults within 0.4 times what rounding each thickness by itself gave', { timeout: 600000 }, async () => {
  const image = await photo();
  for (const [name, given] of JOBS) {
    const checked = checkColourPanel({ ...COLOUR_PANEL_DEFAULTS, ...given }, image.width / image.height);
    const s = checked.settings;
    const h = s.layerHeight;
    const { nU, nV } = panelGrid(s.width, s.height, s.pitch);
    const cols = nU + 1;
    const samples = colourSamples(image, checked, nU, nV, { compare: false, unrounded: true });
    const before = samples.thickness!;
    const model = buildColourPanel(image, given);
    // The export's whole layers are CO-34's, as written out above, at every photo sample.
    for (let k = 0; k < samples.inPhoto.length; k++) {
      assert.equal(model.inPhoto[k], samples.inPhoto[k]);
      if (!samples.inPhoto[k]) continue;
      const z = interfacesAt(before.subarray(4 * k, 4 * k + 4), s, Math.floor(k / cols));
      for (let b = 0; b < 4; b++) if (model.interfaces[b][k] !== z[b]) assert.fail(`${name}, sample ${k}: z_${b + 1} is ${model.interfaces[b][k]} layers, not ${z[b]}`);
    }
    // Each block's colour: the mean of r(t) in linear light over its 16 samples. At this pitch a line is one row.
    const limits = limitsOf(s);
    const t = new Float64Array(4);
    const blockLab = (j0: number, i0: number, thickness: (k: number, b: number) => number): [number, number, number] => {
      const mean = [0, 0, 0];
      for (let j = j0; j < j0 + 4; j++) {
        for (let i = i0; i < i0 + 4; i++) {
          for (let b = 0; b < 4; b++) t[b] = thickness(j * cols + i, b);
          logR(checked.stack, t).forEach((y, c) => (mean[c] += Math.exp(y) / 16));
        }
      }
      return oklab(mean[0], mean[1], mean[2]);
    };
    let blocks = 0, inLines = 0, byItself = 0;
    for (let j0 = 0; j0 + 4 <= nV + 1; j0 += 4) {
      for (let i0 = 0; i0 + 4 <= cols; i0 += 4) {
        if (![0, 1, 2, 3].every((j) => [0, 1, 2, 3].every((i) => samples.inPhoto[(j0 + j) * cols + i0 + i]))) continue;
        const target = blockLab(j0, i0, (k, b) => before[4 * k + b]);
        inLines += deltaE(blockLab(j0, i0, (k, b) => model.layers[4 * k + b] * h), target);
        // Version 1.0's rounding: each thickness to its nearest whole layer inside its limits.
        byItself += deltaE(blockLab(j0, i0, (k, b) => Math.min(limits[b][1], Math.max(limits[b][0], Math.floor(before[4 * k + b] / h + 0.5))) * h), target);
        blocks++;
      }
    }
    assert.ok(blocks > 3000, `${blocks} blocks`);
    const mean = inLines / blocks;
    assert.ok(mean <= 0.006, `${name}: mean ΔE_OK ${mean}`);
    if (name === 'the defaults') assert.ok(mean <= 0.4 * (byItself / blocks), `${name}: ${mean} against ${byItself / blocks} for version 1.0's rounding`);
  }
});

/** CO-35: every sample of the colour panel's preview is drawn with r(t) for the thicknesses t gives, and lies at their sum. */
function assertDrawnWith(d: PreviewData, stack: Stack, t: (k: number, b: number) => number, label: string): void {
  const four = new Float64Array(4);
  for (let k = 0; k < d.samples; k++) {
    for (let b = 0; b < 4; b++) four[b] = t(k, b);
    const y = logR(stack, four);
    for (let c = 0; c < 3; c++) if (Math.abs(d.transmission![3 * k + c] - Math.exp(y[c])) > 1e-6) assert.fail(`${label}, sample ${k}, channel ${c}: ${d.transmission![3 * k + c]}, not ${Math.exp(y[c])}`);
    const depth = four[0] + four[1] + four[2] + four[3];
    if (Math.abs(d.thickness[k] - depth) > 1e-6) assert.fail(`${label}, sample ${k}: ${d.thickness[k]} mm deep, not ${depth}`);
  }
}

const SENTENCE = 'Colors are shown blended; Print pitch shows the printed lines.';

test('CT-16: the preview of P1\'s default panel: with Print pitch off, every photo sample\'s thicknesses before the lines, and CO-37\'s sentence under it; on, the export\'s layers, and no sentence', { timeout: 600000 }, async () => {
  const image = await photo();
  const model = buildColourPanel(image, {});
  const h = model.settings.layerHeight;
  const checked = checkColourPanel({ ...COLOUR_PANEL_DEFAULTS }, image.width / image.height);
  const before = colourSamples(image, checked, model.nU, model.nV, { compare: false, unrounded: true }).thickness!;
  const off = previewFor('colour', image, {}, previewDivisions(false, false));
  const on = previewFor('colour', image, {}, previewDivisions(false, true));
  // CO-37: the pitch is the job's either way, and the preview still changes.
  assert.deepEqual([off.pitch, on.pitch, off.samples, on.samples], [0.4, 0.4, model.inPhoto.length, model.inPhoto.length]);
  // CT-15 checks that these thicknesses are the ones the export's layers come from.
  assertDrawnWith(off, checked.stack, (k, b) => (model.inPhoto[k] ? before[4 * k + b] : model.layers[4 * k + b] * h), 'Print pitch off');
  assertDrawnWith(on, checked.stack, (k, b) => model.layers[4 * k + b] * h, 'Print pitch on');
  assert.ok(off.transmission!.some((v, at) => Math.abs(v - on.transmission![at]) > 0.01), 'the two previews differ');

  // PP-03 with CO-37, as the page writes it.
  const count = (off.indices.length / 3).toLocaleString('en-US');
  const line = (d: PreviewData, printPitch: boolean, coarse: 'slider' | null = null) => {
    const print = previewDivisions(coarse !== null, printPitch) === PRINT_DIVISIONS;
    return previewLine(d.pitch, d.indices.length / 3, 5, { coarse, blended: d.shape === 'colour' && !print && !printPitch, print });
  };
  assert.equal(line(off, false), `Preview pitch 0.400 mm, ${count} triangles. ${SENTENCE} Lighting redrawn in 5 ms.`);
  assert.equal(line(on, true), `Preview pitch 0.400 mm (the print's), ${count} triangles. Lighting redrawn in 5 ms.`);
  // While a slider moves, the sentence follows Print pitch, off or on.
  assert.equal(line(off, false, 'slider'), `Preview pitch 0.400 mm (coarse, while the slider moves), ${count} triangles. ${SENTENCE} Lighting redrawn in 5 ms.`);
  assert.ok(!line(off, true, 'slider').includes(SENTENCE));
  const main = new TextDecoder().decode(await readFile('web/main.ts'));
  assert.ok(main.includes("const blended = preview.shape === 'colour' && !previewPrint && !printPitch;"));
  assert.match(main, /previewLine\(preview\.pitch, preview\.indices\.length \/ 3, ms, \{ coarse: [^}]*, blended, print: previewPrint, /);
});

test('CO-35: UI-30\'s coarse grid shows the colours blended, whether Print pitch is off or on; at the pitch a refusal offers (RF-02), the preview shows the lines of that pitch', { timeout: 600000 }, async () => {
  const image = await photo();
  const aspect = image.width / image.height;
  assert.deepEqual([previewDivisions(true, false), previewDivisions(true, true)], [COARSE_DIVISIONS, COARSE_DIVISIONS]);
  const wide = { width: 300 };
  for (const divisions of [COARSE_DIVISIONS, PREVIEW_DIVISIONS]) {
    const d = previewFor('colour', image, wide, divisions);
    const checked = checkColourPanel({ ...COLOUR_PANEL_DEFAULTS, ...wide, pitch: d.pitch }, aspect);
    const { width: W, height: H, borderWidth } = checked.settings;
    assert.equal(d.pitch, Math.max(0.4, (Math.max(W, H) - 2 * borderWidth) / divisions)); // 1.157 mm on the coarse grid, else the job's
    const { nU, nV } = panelGrid(W, H, d.pitch);
    const samples = colourSamples(image, checked, nU, nV, { compare: false, unrounded: true });
    assertDrawnWith(d, checked.stack, (k, b) => samples.thickness![4 * k + b], `${divisions} divisions`);
  }
  // A job over the refusal level, previewed as the preview worker does it, at a pitch where a line is two rows and not the job's four.
  const limits = { warn: 100_000, refuse: 400_000, device: 'test device' };
  const job = { width: 60, pitch: 0.1, limits };
  const offered = offeredPitch('colour', job, aspect, limits);
  assert.ok(offered !== null && lineRows(0.4, offered) === 2 && lineRows(0.4, job.pitch) === 4, `offered ${offered} mm`);
  const plan = previewPlan(false, true, job.pitch, offered);
  const d = previewFor('colour', image, { ...job, pitch: plan.pitch }, plan.divisions);
  const printed = buildColourPanel(image, { width: 60, pitch: offered });
  assert.equal(d.samples, printed.inPhoto.length);
  assertDrawnWith(d, checkColourPanel({ ...COLOUR_PANEL_DEFAULTS, width: 60, pitch: offered }, aspect).stack, (k, b) => printed.layers[4 * k + b] * printed.settings.layerHeight, 'the offered pitch');
});

test('CO-72: the print note asks for Detect thin wall, after the layer height', () => {
  assert.equal(
    colourPrintNote(0.08),
    'Print flat with the picture side on the bed. Use a layer height of 0.08 mm for every layer, the first included. Turn on Detect thin wall in the slicer, so that the fine color lines print. ' +
      'Use 100% infill. Give each part the filament its name says. Light it from the white side.',
  );
});
