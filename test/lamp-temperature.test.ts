// The lamp's colour temperature: LT-01,
// LT-03, LT-04 and LT-05 (v1.1). LT-02 and LT-06 need a browser and are run by
// hand; what the page's files show of LT-02 (the slider, its step, ends, marks
// and swatch, and no lamp colour picker) is checked in test/layout.test.ts, and
// what they show of LT-06 (the lamp following its default) here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { blackBodyXy, encode8, LAMP_TEMPERATURE, lampColourAt, lampDefault, lampSwatch, LIGHTING_DEFAULTS, previewColours, previewLight, type Lighting, type PreviewData } from '../src/preview-light.js';
import { BODY_PRESETS } from '../src/dome-preset.js';
import { numericSetting, resetName } from '../src/ui-settings.js';
import { dec, enc } from '../src/photo.js';
import { previewColourPanel, previewCylinder, previewDome, previewNightlight } from '../src/preview-mesh.js';
import { buildCylinder, CYLINDER_DEFAULTS } from '../src/cylinder.js';
import { buildNightlight, NIGHTLIGHT_DEFAULTS } from '../src/nightlight.js';
import { buildDome, DOME_DEFAULTS } from '../src/dome.js';
import { buildColourPanel, COLOUR_PANEL_DEFAULTS } from '../src/colour-panel.js';
import { exportColourPanel, exportMesh } from '../src/export.js';
import { validate, type Validation } from '../src/validate.js';
import { MemorySink } from '../src/sink.js';
import { GENERIC_WHITE } from '../src/profile.js';
import { ZipWriter } from '../src/zip.js';
import { projectBytes, projectJobName, projectSettings, readProject, readStoredZip, SHAPE_FIELDS, type Project, type ProjectShape } from '../src/project.js';
import type { Mesh } from '../src/mesh.js';
import type { Rgba8 } from '../src/png.js';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const light = (over: Partial<Lighting> = {}): Lighting => ({ ...LIGHTING_DEFAULTS, ...over });

test('LT-01: LK-02\'s colour at 1800, 2700, 4000 and 6500 K is #FF7E00, #FFAD58, #FFD3A5 and #FFF8FE within one level; illuminant A at 2856 K', () => {
  const expected: [number, string][] = [[1800, '#FF7E00'], [2700, '#FFAD58'], [4000, '#FFD3A5'], [6500, '#FFF8FE']];
  for (const [kelvin, hex] of expected) {
    const want = [1, 3, 5].map((o) => parseInt(hex.slice(o, o + 2), 16));
    const got = lampSwatch(kelvin);
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(got[c] - want[c]) <= 1, `${kelvin} K, channel ${c}: ${got[c]} against ${want[c]}`);
  }
  const [x, y] = blackBodyXy(2856);
  assert.ok(Math.abs(x - 0.4476) <= 0.001 && Math.abs(y - 0.4074) <= 0.001, `2856 K at (${x}, ${y})`);
  // At every temperature the slider gives, the largest channel is 1 and none is negative, so the brightness stays
  // with the lamp level; warmer is redder, cooler bluer.
  let blue = -1;
  for (let kelvin = 1800; kelvin <= 6500; kelvin += 100) {
    const L = lampColourAt(kelvin);
    assert.ok(Math.abs(Math.max(...L) - 1) < 1e-12 && Math.min(...L) >= 0, `${kelvin} K: ${L}`);
    assert.ok(L[2] > blue, `${kelvin} K: blue ${L[2]} not above ${blue}`);
    blue = L[2];
  }
  assert.equal(LIGHTING_DEFAULTS.lampTemperature, 6500, 'LK-01 v1.1: the cool end');
  // The preview draws with it (PV-05): the thinnest wall in a white filament, at level 5 with the even back-light,
  // shows the lamp's own colour, which is the swatch's.
  const d = previewNightlight(grey(30, 40));
  const one: PreviewData = { ...d, thickness: new Float32Array([d.tMin]), wall: new Uint8Array([1]), normals: new Float32Array(3) };
  for (const [kelvin] of expected) {
    assert.deepEqual([...previewColours(one, light({ lampInPlace: false, lampTemperature: kelvin }), null)], lampSwatch(kelvin), `${kelvin} K`);
  }
});

test('PV-11 with LK-02: the preview\'s 8-bit levels come from a table, and are exactly round(255 · enc(x))', () => {
  const direct = (x: number) => Math.round(255 * enc(Math.min(1, Math.max(0, x))));
  const f64 = new Float64Array(1), bits = new BigInt64Array(f64.buffer);
  /** The double n steps from x, for x > 0. */
  const nudge = (x: number, n: number) => {
    f64[0] = x;
    bits[0] += BigInt(n);
    return f64[0];
  };
  const wrong: number[] = [];
  const check = (x: number) => {
    if (encode8(x) !== direct(x) && wrong.length < 5) wrong.push(x);
  };
  for (let i = 0; i <= 1_000_000; i++) check(i / 1_000_000);
  // Right at each level's boundary, to the last bit on either side.
  for (let k = 1; k < 256; k++) for (let n = -6; n <= 6; n++) check(nudge(dec((k - 0.5) / 255), n));
  for (const x of [-1, -1e-300, 0, 1, 1 + 1e-12, 5, Infinity, -Infinity]) check(x);
  assert.deepEqual(wrong, []);
  assert.equal(encode8(NaN), 0);
});

function grey(width: number, height: number): Rgba8 {
  const data = new Uint8Array(width * height * 4).fill(128);
  for (let o = 3; o < data.length; o += 4) data[o] = 255;
  return { width, height, data };
}

// ---- LT-03: a project saved before this change.

/**
 * Saved by the build at commit 8954bd8, before the lamp had a colour
 * temperature: the cylinder at its defaults, a 24 × 16 photo, lamp level 6,
 * the lamp's colour #ffd9a0 and the filament's #f4f0e8. Its job's version
 * key is the release name's, as it would be had it been saved with that name;
 * nothing else of the file is changed.
 */
const OLD_PROJECT = 'test/fixtures/lamp-colour-8954bd8.lthp';

async function zipOf(entries: { name: string; data: Uint8Array }[]): Promise<Uint8Array> {
  const sink = new MemorySink();
  const zip = new ZipWriter(sink);
  for (const e of entries) await zip.addBytes(e.name, e.data, 'stored');
  await zip.finish();
  return sink.bytes();
}

/** The project with its job.json changed by `edit`, the archive otherwise as it was. */
async function edited(bytes: Uint8Array, edit: (job: Record<string, any>) => void): Promise<Uint8Array> {
  const entries = readStoredZip(bytes).map((e) => ({ name: e.name, data: e.data.slice() }));
  const job = JSON.parse(new TextDecoder().decode(entries[0].data));
  edit(job);
  entries[0].data = new TextEncoder().encode(JSON.stringify(job, null, 2));
  return zipOf(entries);
}

const jobJson = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(readStoredZip(bytes)[0].data));

test('LT-03: a project saved before this change, whose job holds a lamp colour, opens with the lamp at its default, 6500 K, following it, and a note saying so', async () => {
  const bytes = new Uint8Array(await readFile(OLD_PROJECT));
  assert.equal(sha256(bytes), '410357c7680d7f7a84f06a3b7a55f86f94920e285db3c85ccbc5661a01bd2803');
  const raw = jobJson(bytes);
  assert.equal(raw.lighting.lamp_colour, '#ffd9a0');
  assert.ok(!('lamp_temperature' in raw.lighting));
  const project = await readProject(bytes);
  // LK-03 v1.1: the default for the shape and preset the page then shows. Opening a project ends any preset (DM-81),
  // so it is the shape's own: 6500 K for every shape (LK-05). The lamp follows it (LK-06).
  assert.equal(project.lighting.lampTemperature, 6500);
  assert.equal(project.lampFollows, true);
  assert.deepEqual(project.notes, ['LK-03: the project gave the lamp the color #ffd9a0, from before lamps had a color temperature, so the lamp is at its default, 6500 K.']);
  // The rest of the job is as it was saved.
  assert.deepEqual(project.lighting, { lampInPlace: true, lampZ: null, socketShade: 30, backlight: true, level: 6, lampTemperature: 6500, filamentColour: '#f4f0e8' });
  assert.equal(project.shape, 'cylinder');
  const savedThen: Record<string, unknown> = { ...CYLINDER_DEFAULTS, height: 100, hubHole: 30, fitterThickness: 3 }; // the defaults before ND-02
  for (const f of SHAPE_FIELDS.cylinder) assert.deepEqual(project.settings[f.key], savedThen[f.key], f.key);
  assert.deepEqual([project.photo.file, project.photo.width, project.photo.height], ['lamp-colour.png', 24, 16]);
  // Saved again, it holds the temperature in kelvin and no colour, and opens with no note, the lamp then staying as set.
  const again = await projectBytes(project);
  const rawAgain = jobJson(again);
  assert.equal(rawAgain.lighting.lamp_temperature, 6500);
  assert.ok(!('lamp_colour' in rawAgain.lighting));
  assert.deepEqual(Object.keys(rawAgain.lighting), ['lamp_in_place', 'lamp_position', 'socket_shade', 'backlight', 'lamp_level', 'lamp_temperature', 'filament_colour']);
  const reopened = await readProject(again);
  assert.deepEqual(reopened.notes, []);
  assert.equal(reopened.lampFollows, undefined);
  // The exception is for the old lamp colour alone (LK-03): PJ-16 still refuses any other unknown key, a colour beside
  // a temperature, and a temperature outside its range.
  const refused = async (file: Uint8Array, pattern: RegExp) => {
    await assert.rejects(readProject(file), (e: unknown) => e instanceof Error && pattern.test(e.message), String(pattern));
  };
  await refused(await edited(bytes, (j) => (j.lighting.lamp_hue = 30)), /"lighting" has a key this page does not know: "lamp_hue"/);
  await refused(await edited(again, (j) => (j.lighting.lamp_colour = '#ffffff')), /"lighting" has a key this page does not know: "lamp_colour"/);
  await refused(await edited(again, (j) => (j.lighting.lamp_temperature = 7000)), /lighting\.lamp_temperature \(lamp color temperature\) is 7000 K, outside its range of 1800 to 6500 K \(LK-01\)/);
  await refused(await edited(again, (j) => delete j.lighting.lamp_temperature), /"lighting" is missing the key "lamp_temperature"/);
});

test('LT-05: the lamp\'s default is 6500 K for every shape, and for the dome with the user\'s own photo and every preset but Jupiter, 2700 K, and Mars, 1800 K', () => {
  for (const shape of ['cylinder', 'nightlight', 'dome', 'colour']) assert.equal(lampDefault(shape, null), 6500, shape);
  assert.equal(lampDefault('dome', 'photo'), 6500, 'Your photo');
  assert.equal(BODY_PRESETS.length, 11);
  for (const preset of BODY_PRESETS) {
    assert.equal(lampDefault('dome', preset.id), preset.id === 'jupiter' ? 2700 : preset.id === 'mars' ? 1800 : 6500, preset.name);
    // A preset is the dome's: with another shape chosen, that shape's default.
    for (const shape of ['cylinder', 'nightlight', 'colour']) assert.equal(lampDefault(shape, preset.id), 6500, `${shape}, ${preset.name}`);
  }
  // The cool end, and Mars the warm end; no other name gives a default of its own.
  assert.equal(LAMP_TEMPERATURE.default, LAMP_TEMPERATURE.hi);
  assert.equal(lampDefault('dome', 'mars'), LAMP_TEMPERATURE.lo);
  assert.equal(lampDefault('dome', 'constructor'), 6500);
});

test('LK-06, and LT-06 as the page\'s files show it: the lamp follows its default until the user sets it; its reset names the default and makes it follow again; an opened project\'s temperature stays as set', async () => {
  const main = new TextDecoder().decode(await readFile('web/main.ts'));
  const body = (name: string) => {
    const start = main.indexOf(`function ${name}(`);
    assert.ok(start >= 0, name);
    return main.slice(start, main.indexOf('\n}\n', start));
  };
  // It follows from when the page opens, at the default of the shape and the dome's preset now chosen (LK-05).
  assert.ok(main.includes('let lampFollows = true;'));
  assert.match(body('lampDefaultNow'), /return lampDefault\(shape\(\), bodyPreset\(presetChoice\(\)\.value\)\?\.id \?\? null\);/);
  // While it follows, a shape or a preset with another default sets it: its box and slider, its swatch and the lit preview.
  assert.match(body('followLamp'), /if \(lampFollows && kelvin !== lampTemp\) setLampTemp\(kelvin\);/);
  assert.match(body('setLampTemp'), /lampTemp = kelvin;\s*setBox\('pv-lamp-temp', String\(kelvin\)\);\s*setFieldMessages\('pv-lamp-temp', \[\]\);\s*showLampSwatch\(\);\s*recolour\(\);/);
  assert.match(body('showShape'), /followLamp\(\);[^\n]*\n\s*updateResets\(\);/);
  assert.match(body('showPreset'), /followLamp\(\);\s*updateResets\(\);/);
  // Moved or typed, it stays: the user set it.
  assert.match(body('settingInput'), /if \(s\.id === 'pv-lamp-temp'\) lampFollows = false;/);
  // Its reset: dimmed while it follows; named for the default now (PJ-02), such as "Reset lamp colour temperature to
  // 1800 K" with Mars; pressed, it sets that default and follows again.
  assert.match(body('atDefault'), /if \(s\.id === 'pv-lamp-temp'\) return lampFollows;/);
  assert.match(body('defaultText'), /if \(s\.id === 'pv-lamp-temp'\) return String\(lampDefaultNow\(\)\);/);
  assert.equal(resetName(numericSetting('pv-lamp-temp'), () => `${lampDefault('dome', 'mars')} K`), 'Reset lamp color temperature to 1800 K');
  assert.match(body('resetSetting'), /if \(s\.id === 'pv-lamp-temp'\) \{[^}]*lampFollows = true;\s*setLampTemp\(lampDefaultNow\(\)\);\s*updateResets\(\);\s*return;/);
  // An opened project's temperature stays as if the user had set it; LK-03's case follows its default.
  assert.match(body('applyProject'), /lampTemp = l\.lampTemperature;\s*setBox\('pv-lamp-temp', String\(l\.lampTemperature\)\);[^]*?lampFollows = project\.lampFollows === true;/);
});

// ---- LT-04: the lamp's temperature never reaches the mesh (LK-04, PV-10).

/** A colourful photo, so every channel counts. */
function colourPhoto(width: number, height: number): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = 4 * (y * width + x);
      data.set([Math.round(127.5 + 127.5 * Math.sin(x / 9)), Math.round(127.5 + 127.5 * Math.cos(y / 7)), Math.round(127.5 + 127.5 * Math.sin((x + y) / 11)), 255], o);
    }
  }
  return { width, height, data };
}

const DEFAULTS: Record<ProjectShape, Record<string, unknown>> = {
  cylinder: CYLINDER_DEFAULTS as unknown as Record<string, unknown>,
  nightlight: NIGHTLIGHT_DEFAULTS as unknown as Record<string, unknown>,
  dome: DOME_DEFAULTS as unknown as Record<string, unknown>,
  colour: COLOUR_PANEL_DEFAULTS as unknown as Record<string, unknown>,
};

/** The job as the page holds it: the shape at its defaults, with the lamp at `kelvin`. */
function jobAt(shape: ProjectShape, kelvin: number, photo: Rgba8): Project {
  const settings: Record<string, unknown> = {};
  for (const f of SHAPE_FIELDS[shape]) settings[f.key] = DEFAULTS[shape][f.key];
  return {
    shape,
    settings,
    tone: { tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1, curve: 'linear', polarity: 'positive', profile: GENERIC_WHITE },
    lighting: { lampInPlace: true, lampZ: null, socketShade: 30, backlight: true, level: 5, lampTemperature: kelvin, filamentColour: '#ffffff' },
    format: '3mf',
    photo: { file: 'lt04.png', bytes: new Uint8Array(0), width: photo.width, height: photo.height },
  };
}

/** Here only the bytes matter; the validator's crossing check is covered elsewhere. */
const passed = (mesh: Mesh, thickness?: Float64Array, tMin?: number): Validation => ({ ...validate(mesh, { thickness, tMin }), pass: true, failed: null });

/** Each export of the job, as its size and SHA-256, in 3MF and in STL (a zip of four for the colour panel). */
async function exportsOf(project: Project, photo: Rgba8): Promise<string[]> {
  const settings = projectSettings(project);
  const job = projectJobName(project.shape, project.photo.file);
  const out: string[] = [];
  const keep = (sink: MemorySink) => {
    const b = sink.bytes();
    out.push(`${b.length} ${sha256(b)}`);
  };
  if (project.shape === 'colour') {
    const model = buildColourPanel(photo, settings);
    const validations = model.bodies.map((mesh, b) => passed(mesh, model.bodyThickness[b], model.bodyMinimum[b]));
    for (const format of ['3mf', 'stl-zip'] as const) {
      const sink = new MemorySink();
      await exportColourPanel(model, validations, format, job, async () => sink);
      keep(sink);
    }
    return out;
  }
  const model =
    project.shape === 'cylinder' ? await buildCylinder(photo, settings)
    : project.shape === 'nightlight' ? await buildNightlight(photo, settings)
    : buildDome(photo, settings);
  const validation = passed(model.mesh, model.thickness, model.settings.tMin);
  for (const format of ['3mf', 'stl'] as const) {
    const sink = new MemorySink();
    await exportMesh(model.mesh, validation, format, job, async () => sink);
    keep(sink);
  }
  return out;
}

test('LT-04: each shape at its defaults, exported with the lamp at 1800 K and at 6500 K, gives byte-identical files', { timeout: 600000 }, async () => {
  const photo = colourPhoto(96, 64);
  const snapshot = photo.data.slice();
  const previews: Record<ProjectShape, () => PreviewData> = {
    cylinder: () => previewCylinder(photo),
    nightlight: () => previewNightlight(photo),
    dome: () => previewDome(photo),
    colour: () => previewColourPanel(photo),
  };
  for (const shape of ['cylinder', 'nightlight', 'dome', 'colour'] as const) {
    const preview = previews[shape]();
    const files: string[][] = [];
    const settings: Record<string, unknown>[] = [];
    for (const kelvin of [1800, 6500]) {
      // The page draws the lit preview at this temperature, then the job is exported.
      const lighting = light({ lampTemperature: kelvin });
      previewColours(preview, lighting, previewLight(preview, lighting));
      const project = jobAt(shape, kelvin, photo);
      settings.push(projectSettings(project));
      files.push(await exportsOf(project, photo));
    }
    // The build is given the same settings at both temperatures, and writes the same bytes.
    assert.deepEqual(settings[0], settings[1], `${shape}: the build's settings`);
    assert.ok(!('lampTemperature' in settings[0]), `${shape}: the lamp reaches the build`);
    assert.equal(files[0].length, 2);
    assert.deepEqual(files[0], files[1], `${shape}: exported bytes`);
  }
  assert.deepEqual(photo.data, snapshot, 'the photo was changed');
});
