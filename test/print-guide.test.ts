// The printing guide (PG-01 to PG-09, v1.4): GA-01 to GA-03 and GA-05 to GA-08. GA-04 needs a browser.
// The guide's fixed sentences are written out again here from PG-03 to PG-09,
// apart from src/print-guide.ts, so that each is checked against the other.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, rm, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import { buildCylinder, jobName } from '../src/cylinder.js';
import { buildNightlight } from '../src/nightlight.js';
import { buildDome, bulbClearance } from '../src/dome.js';
import { buildColourPanel } from '../src/colour-panel.js';
import { decodePng, type Rgba8 } from '../src/png.js';
import { exportFileName, colourFileName } from '../src/export.js';
import { buildStrip, STRIP_JOB, STRIP_NOTE } from '../src/strip.js';
import { buildColourStrip, COLOUR_STRIP_JOB, colourStripNote } from '../src/colour-strip.js';
import { lampDefault } from '../src/preview-light.js';
import {
  colourFacts, colourPanelSize, cylinderFacts, cylinderSize, domeFacts, domeSize, guideFileName, nightlightFacts, nightlightSize, printingGuide, stripGuide,
  type GuideFacts,
} from '../src/print-guide.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
const photo = async (): Promise<Rgba8> => decodePng(new Uint8Array(await readFile(P1)), inflateSync);
const PHOTO_NAME = 'P1-bad-cats-27970984816-cropped-2025.png';

// PG-05 and PG-09, word for word.
const WALLS =
  '- Wall generator: Classic, not Arachne. Arachne changes the width of its lines to fill thin places, and in a lithophane those changes show as streaks when it is lit. In Bambu Studio and OrcaSlicer the choice is Wall generator, under Quality; in PrusaSlicer it is Perimeter generator, under Layers and perimeters.';
/** PG-05 (2) and GA-06, v1.2: the wall order. */
const WALL_ORDER =
  '- Wall order: inner walls first, then the outer wall. The outer wall is then laid against a wall already printed, which holds it where the surface leans out over the layer below. In Bambu Studio the choice is Order of walls, set to inner/outer, and in OrcaSlicer it is Walls printing order, set to Inner/Outer, both under Quality; in PrusaSlicer, leave External perimeters first unticked, under Layers and perimeters; in Cura, set Wall Ordering to Inside To Outside, under Walls.';
/** PG-05 (3) and GA-08, v1.4: Detect thin wall, for the colour panel only. */
const THIN_WALL =
  '- Detect thin wall: on. Fine lines of color, one line wide, blend the colors between whole layers, and the Classic generator leaves most of them out unless this is on. In Bambu Studio and OrcaSlicer it is Detect thin wall, under Strength; in PrusaSlicer, Detect thin walls, under Layers and perimeters; in Cura, Print Thin Walls, under Walls.';
const INFILL = '- Infill: 100%, so that the light passes through solid plastic everywhere.';
/** PG-06 and GA-07, v1.3: the dome's supports with no vent hole, and with a vent hole of 30 mm or more. */
const DOME_SUPPORTS =
  '- Supports: on, for overhangs steeper than 70°, as tree supports standing on the bed only. They grow from the bed up through the bore, hold the top of the print where it closes over, and touch only the inside of the globe. In Bambu Studio and OrcaSlicer, under Support, set Type to tree(auto), Threshold angle to 20° and tick On build plate only; in PrusaSlicer, under Support material, set Style to Organic, Overhang threshold to 20° and tick Support on build plate only. Those three measure the angle from flat, so 20° there is 70° from upright. In Cura, under Support, set Support Structure to Tree, Support Overhang Angle to 70° and Support Placement to Touching Buildplate. If the preview shows supports anywhere else, in Bambu Studio or OrcaSlicer set Type to tree(manual) and paint support enforcers over the top of the dome alone with the Sphere tool, which paints through the wall to the inside.';
const VENTED = '- Supports: none; the vent hole leaves nothing to close over.';
const LAYERS = '- Layer height: 0.12 mm or finer. Finer layers show more of the picture.';
const SPEED = '- Outer wall speed: 50 mm/s or slower, for a smoother face.';
const SEAM = '- Seam position: Back, or Aligned, where it shows least.';
/** CE-08: the cylinder's, when its wall has a groove line. */
const WALL_GROOVES_SEAM = '- Seam position: Aligned. The seams then run down fine grooves in the border, one on each face of the wall, and not across the picture.';
/** NL-48: the nightlight shade's. */
const GROOVE_SEAM = "- Seam position: Aligned, or Back. The seams then run down the panel's side edges, at Aligned in the fine groove there, and not across the picture.";
const NO_SUPPORTS = '- Supports: none.';
/** PG-09 v1.1: the Light line names the lamp colour temperature the preview shows. */
const lightLine = (kelvin: number) => `- Use an LED bulb of ${kelvin} K, the lamp color temperature in the preview. Other bulbs light it as the preview's slider shows.`;
/** LK-05: the lamp's default for every shape with no preset, which the page shows and the Node command uses. */
const LAMP = 6500;
const LIGHT = ['Light', lightLine(LAMP)];
const WHITE = '- Filament: Generic white (provisional). A white PLA shows a lithophane best.';

/** PG-02: the five parts in order, each under its heading line, a blank line between them. */
function expected(f: GuideFacts, shapeName: string, placement: string, slicer: string[], notes: string[]): string {
  return [
    `Lithophun printing guide: ${f.job}`,
    '',
    'The model',
    `- ${shapeName}, ${f.size}, ${f.triangles.toLocaleString('en-US')} triangles.`,
    `- Print ${f.files['3mf']} as it is. It is already placed for printing: ${placement}. Do not rotate or scale it.`,
    '',
    'Slicer settings',
    ...slicer,
    '',
    shapeName,
    ...notes,
    '',
    ...LIGHT,
    '',
  ].join('\n');
}

test('GA-01: the guide for each shape at its defaults, and for the dome with a 30 mm vent hole, has the five parts and PG-03 to PG-09\'s lines, word for word', { timeout: 600000 }, async () => {
  const image = await photo();
  const cylinder = cylinderFacts(await buildCylinder(image, {}), jobName(PHOTO_NAME, 'cylinder'));
  assert.equal(
    printingGuide(cylinder, '3mf', LAMP),
    expected(cylinder, 'Cylinder', 'upright, with its lamp fitter on the bed', [WALLS, WALL_ORDER, INFILL, LAYERS, SPEED, WALL_GROOVES_SEAM, NO_SUPPORTS, '- Brim: about 5 mm, so that the tall shade stays on the bed.', WHITE], [
      '- Use an LED bulb, and keep it away from the wall.',
    ]),
  );
  const shade = nightlightFacts(await buildNightlight(image, {}), jobName(PHOTO_NAME, 'nightlight'));
  assert.equal(
    printingGuide(shade, '3mf', LAMP),
    expected(shade, 'Nightlight shade', "standing on the panel's bottom edge, with the clip beside it", [WALLS, WALL_ORDER, INFILL, LAYERS, SPEED, GROOVE_SEAM, NO_SUPPORTS, WHITE], [
      // NL-42's note, as the page shows it.
      '- Keep at least 5 mm between the bulb and the panel. The shade is meant for night-light bulbs of 4 W or less. If the print softens, print it in PETG or use an LED bulb.',
    ]),
  );
  const domeJob = jobName(PHOTO_NAME, 'dome');
  const dome = domeFacts(buildDome(image, {}), domeJob);
  const supported = DOME_SUPPORTS;
  const domeNotes = [
    "- The bulb's tip is 42.7 mm from the inside of the globe at the bottom.",
    // DM-103: at the defaults the slots cross the screw band.
    '- Turn the globe in the holder so that each thumb screw presses on a rib between two slots, not into a slot.',
  ];
  assert.equal(printingGuide(dome, '3mf', LAMP), expected(dome, 'Dome light', 'upside down, on its lip', [WALLS, WALL_ORDER, INFILL, LAYERS, SPEED, SEAM, supported, WHITE], domeNotes));
  const vented = domeFacts(buildDome(image, { ventHole: 30 }), domeJob);
  assert.equal(
    printingGuide(vented, '3mf', LAMP),
    expected(vented, 'Dome light', 'upside down, on its lip', [WALLS, WALL_ORDER, INFILL, LAYERS, SPEED, SEAM, VENTED, WHITE], domeNotes),
  );
  const panelModel = buildColourPanel(image, {});
  const panel = colourFacts(panelModel, jobName(PHOTO_NAME, 'color-panel'));
  assert.equal(
    printingGuide(panel, '3mf', LAMP),
    expected(panel, 'Color panel', 'flat, with the picture side on the bed', [
      WALLS,
      WALL_ORDER,
      THIN_WALL,
      INFILL,
      '- Layer height: 0.08 mm for every layer, the first included: the color layers are built on it.',
      SPEED,
      SEAM,
      NO_SUPPORTS,
      '- Filaments: give each part the filament its name says: 1 cyan, 2 magenta, 3 yellow and 4 white.',
    ], ['- Light it from the white side.']),
  );
});

test('NA-23, EA-08: the seam line: NL-48\'s for the nightlight shade, CE-08\'s for a cylinder with a groove line, and the line of before for one without, the other shapes and the strips', async () => {
  const image = await photo();
  const guides: [string, string, string][] = [
    ['the nightlight shade', printingGuide(nightlightFacts(await buildNightlight(image, { pitch: 1.5 }), 'n'), '3mf', LAMP), GROOVE_SEAM],
    ['the cylinder', printingGuide(cylinderFacts(await buildCylinder(image, { pitch: 1.5 }), 'c'), '3mf', LAMP), WALL_GROOVES_SEAM],
    ['the cylinder twice round, its fitter off', printingGuide(cylinderFacts(await buildCylinder(image, { pitch: 1.5, repeat: 2, fitDiameter: true, fitter: false }), 'c'), 'stl', LAMP), WALL_GROOVES_SEAM],
    ['the cylinder without a groove line', printingGuide(cylinderFacts(await buildCylinder(image, { pitch: 1.5, tMax: 1.9 }), 'c'), '3mf', LAMP), SEAM],
    ['the dome', printingGuide(domeFacts(buildDome(image, { pitch: 1.5 }), 'd'), '3mf', LAMP), SEAM],
    ['the color panel', printingGuide(colourFacts(buildColourPanel(image, { pitch: 1.5 }), 'p'), '3mf', LAMP), SEAM],
    ['the calibration strip', stripGuide('white', buildStrip(), STRIP_JOB, '3mf', STRIP_NOTE, 0.08), SEAM],
    ['the color strip', stripGuide('colour', buildColourStrip(0.08), COLOUR_STRIP_JOB, 'stl', colourStripNote(0.08), 0.08), SEAM],
  ];
  for (const [name, guide, line] of guides) assert.deepEqual(guide.split('\n').filter((l) => /seam/i.test(l)), [line], name);
});

test('GA-05: the Light line names the job\'s lamp colour temperature: 6500 K at the defaults, 2700 K with Jupiter, 1800 K with Mars, and 4000 K once the lamp is moved there', async () => {
  const image = await photo();
  const dome = domeFacts(buildDome(image, { pitch: 1.5 }), jobName(PHOTO_NAME, 'dome'));
  const lightOf = (guide: string) => guide.slice(guide.indexOf('\n\nLight\n') + 2);
  assert.equal(lightOf(printingGuide(dome, '3mf', lampDefault('dome', null))), `Light\n${lightLine(6500)}\n`);
  assert.equal(lightLine(6500), "- Use an LED bulb of 6500 K, the lamp color temperature in the preview. Other bulbs light it as the preview's slider shows.");
  assert.equal(lightOf(printingGuide(dome, '3mf', lampDefault('dome', 'jupiter'))), `Light\n${lightLine(2700)}\n`);
  assert.equal(lightOf(printingGuide(dome, '3mf', lampDefault('dome', 'mars'))), `Light\n${lightLine(1800)}\n`);
  assert.equal(lightOf(printingGuide(dome, '3mf', 4000)), `Light\n${lightLine(4000)}\n`, 'the lamp moved to 4000 K');
  // At the defaults every shape's lamp is 6500 K (LK-05), as GA-01's guides say.
  for (const shape of ['cylinder', 'nightlight', 'dome', 'colour']) assert.equal(lampDefault(shape, null), LAMP, shape);
  // The page names the lamp the preview shows when the guide is made; the Node command, which has no lamp option and
  // no preset, LK-05's default for the shape.
  const main = new TextDecoder().decode(await readFile('web/main.ts'));
  assert.ok(main.includes("const text = printingGuide(guideFacts, choice('format') === 'stl' ? 'stl' : '3mf', lampTemp);"));
  const cli = new TextDecoder().decode(await readFile('src/cli/lithophun.ts'));
  assert.deepEqual([...cli.matchAll(/printingGuide\((\w+)Facts\(model, job\), [^;]*?, lampDefault\('(\w+)', null\)\)/g)].map((m) => [m[1], m[2]]), [['colour', 'colour'], ['dome', 'dome'], ['cylinder', 'cylinder'], ['nightlight', 'nightlight']]);
  // The strips' guides are as before, with no Light line (FC-14, CO-60).
  assert.ok(!stripGuide('white', buildStrip(), STRIP_JOB, '3mf', STRIP_NOTE, 0.08).includes('\nLight\n'));
});

/** The items under a guide's Slicer settings heading, in order. */
function slicerLines(guide: string): string[] {
  const part = guide.split('\n\n').find((p) => p.startsWith('Slicer settings\n'));
  assert.ok(part !== undefined, 'a Slicer settings part');
  return part.split('\n').slice(1);
}

/** GA-06: the second slicer setting, after the Wall generator line and before Infill, is the wall-order line, and only it. */
function assertWallOrder(guide: string, label: string): void {
  const lines = slicerLines(guide);
  assert.ok(lines[0].startsWith('- Wall generator: Classic, not Arachne.'), label);
  assert.equal(lines[1], WALL_ORDER, label);
  // GA-08: the colour panel alone has Detect thin wall between the two.
  assert.ok(lines[lines[2] === THIN_WALL ? 3 : 2].startsWith('- Infill: 100%'), label);
  assert.equal(lines.filter((line) => line.startsWith('- Wall order:')).length, 1, label);
}

test('GA-06: each shape\'s second slicer setting, after the Wall generator line and before Infill, is PG-05\'s wall-order line, word for word, from the page\'s guide and from the Node command\'s', { timeout: 600000 }, async () => {
  const image = await photo();
  const guides: [string, string][] = [
    ['cylinder', printingGuide(cylinderFacts(await buildCylinder(image, { pitch: 1.5 }), 'c'), '3mf', LAMP)],
    ['cylinder without its lamp fitter', printingGuide(cylinderFacts(await buildCylinder(image, { pitch: 1.5, fitter: false }), 'c'), 'stl', LAMP)],
    ['nightlight shade', printingGuide(nightlightFacts(await buildNightlight(image, { pitch: 1.5 }), 'n'), '3mf', LAMP)],
    ['dome', printingGuide(domeFacts(buildDome(image, { pitch: 1.5 }), 'd'), '3mf', LAMP)],
    ['dome with a 30 mm vent hole', printingGuide(domeFacts(buildDome(image, { pitch: 1.5, ventHole: 30 }), 'd'), '3mf', lampDefault('dome', 'mars'))],
    ['colour panel', printingGuide(colourFacts(buildColourPanel(image, { pitch: 1.5 }), 'p'), 'stl', LAMP)],
    // The strips' guides share a job's slicer settings, the wall order with them (print guide readings 8 and 14).
    ['calibration strip', stripGuide('white', buildStrip(), STRIP_JOB, '3mf', STRIP_NOTE, 0.08)],
    ['colour strip', stripGuide('colour', buildColourStrip(0.08), COLOUR_STRIP_JOB, 'stl', colourStripNote(0.08), 0.08)],
  ];
  for (const [label, guide] of guides) assertWallOrder(guide, label);
  // The Node command's --guide, for each shape and both strips.
  const out = 'build/test-out/print-guide-wall-order';
  // WR-77: the color panel and strip are held back; the test hook builds them, so that their guides keep their tests.
  const env = { ...process.env, LITHOPHUN_TEST: 'color' };
  for (const args of [['cylinder', P1, '--pitch', '1.5'], ['nightlight', P1, '--pitch', '1.5'], ['dome', P1, '--pitch', '1.5'], ['color', P1, '--pitch', '1.5'], ['strip'], ['color-strip']]) {
    await rm(out, { force: true, recursive: true });
    await mkdir(out, { recursive: true });
    const run = spawnSync('node', ['build/src/cli/lithophun.js', ...args, '--format', '3mf', '--guide', '--out', out], { encoding: 'utf8', env });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const names = (await readdir(out)).filter((name) => name.endsWith('-printing-guide.txt'));
    assert.equal(names.length, 1, args[0]);
    assertWallOrder(new TextDecoder().decode(await readFile(`${out}/${names[0]}`)), `the Node command's ${args[0]}`);
  }
  await rm(out, { force: true, recursive: true });
});

test('GA-07: the dome\'s Supports line names each slicer\'s settings with no vent hole, and stays "none" with a vent hole of 30 mm, from the page\'s guide and from the Node command\'s', { timeout: 600000 }, async () => {
  const image = await photo();
  const supportLines = (guide: string) => slicerLines(guide).filter((line) => line.startsWith('- Supports:'));
  // No vent hole: PG-06's line, once, after Seam position and before the filament.
  const closed = slicerLines(printingGuide(domeFacts(buildDome(image, { pitch: 1.5 }), 'd'), '3mf', LAMP));
  assert.deepEqual(closed.filter((line) => line.startsWith('- Supports:')), [DOME_SUPPORTS]);
  const at = closed.indexOf(DOME_SUPPORTS);
  assert.equal(closed[at - 1], SEAM);
  assert.equal(closed[at + 1], WHITE);
  // A vent hole of 30 mm or more leaves nothing to close over; one under 30 mm still closes over (print guide reading 3).
  for (const ventHole of [30, 40, 60]) assert.deepEqual(supportLines(printingGuide(domeFacts(buildDome(image, { pitch: 1.5, ventHole }), 'd'), '3mf', LAMP)), [VENTED], `${ventHole} mm`);
  for (const ventHole of [10, 29.9]) assert.deepEqual(supportLines(printingGuide(domeFacts(buildDome(image, { pitch: 1.5, ventHole }), 'd'), '3mf', LAMP)), [DOME_SUPPORTS], `${ventHole} mm`);
  // The other shapes still need none.
  assert.deepEqual(supportLines(printingGuide(nightlightFacts(await buildNightlight(image, { pitch: 1.5 }), 'n'), '3mf', LAMP)), [NO_SUPPORTS]);
  // The Node command's --guide, with no vent hole and with a 30 mm one.
  const out = 'build/test-out/print-guide-supports';
  for (const [vent, line] of [['0', DOME_SUPPORTS], ['30', VENTED]]) {
    await rm(out, { force: true, recursive: true });
    await mkdir(out, { recursive: true });
    const run = spawnSync('node', ['build/src/cli/lithophun.js', 'dome', P1, '--pitch', '1.5', '--vent', vent, '--format', '3mf', '--guide', '--out', out], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const guide = new TextDecoder().decode(await readFile(`${out}/${guideFileName(jobName(PHOTO_NAME, 'dome'))}`));
    assert.deepEqual(supportLines(guide), [line], `the Node command's dome, vent ${vent} mm`);
  }
  await rm(out, { force: true, recursive: true });
});

test('GA-08: the colour panel\'s third slicer setting, after the Wall order line and before Infill, is PG-05\'s Detect thin wall line, word for word; no other shape\'s guide and neither strip\'s has it, from the page and from the Node command', { timeout: 600000 }, async () => {
  const image = await photo();
  const assertThinWall = (guide: string, label: string) => {
    const lines = slicerLines(guide);
    assert.deepEqual(lines.slice(1, 4), [WALL_ORDER, THIN_WALL, INFILL], label);
    assert.equal(guide.split(THIN_WALL).length, 2, `${label}: the line is there once`);
  };
  const assertNone = (guide: string, label: string) => {
    assert.equal(slicerLines(guide)[2], INFILL, label);
    assert.doesNotMatch(guide, /thin wall/i, label);
  };
  const panel = colourFacts(buildColourPanel(image, { pitch: 1.5 }), 'p');
  for (const format of ['3mf', 'stl'] as const) assertThinWall(printingGuide(panel, format, LAMP), `colour panel, ${format}`);
  assertNone(printingGuide(cylinderFacts(await buildCylinder(image, { pitch: 1.5 }), 'c'), '3mf', LAMP), 'cylinder');
  assertNone(printingGuide(nightlightFacts(await buildNightlight(image, { pitch: 1.5 }), 'n'), '3mf', LAMP), 'nightlight shade');
  for (const ventHole of [0, 30]) assertNone(printingGuide(domeFacts(buildDome(image, { pitch: 1.5, ventHole }), 'd'), '3mf', LAMP), `dome, vent hole ${ventHole} mm`);
  assertNone(stripGuide('white', buildStrip(), STRIP_JOB, '3mf', STRIP_NOTE, 0.08), 'calibration strip');
  assertNone(stripGuide('colour', buildColourStrip(0.08), COLOUR_STRIP_JOB, 'stl', colourStripNote(0.08), 0.08), 'colour strip');
  // The Node command's --guide, for the colour panel and its strip, which its test hook builds (WR-77), and for one other shape.
  const out = 'build/test-out/print-guide-thin-wall';
  const env = { ...process.env, LITHOPHUN_TEST: 'color' };
  for (const [args, check] of [[['color', P1, '--pitch', '1.5'], assertThinWall], [['color-strip'], assertNone], [['nightlight', P1, '--pitch', '1.5'], assertNone]] as const) {
    await rm(out, { force: true, recursive: true });
    await mkdir(out, { recursive: true });
    const run = spawnSync('node', ['build/src/cli/lithophun.js', ...args, '--format', '3mf', '--guide', '--out', out], { encoding: 'utf8', env });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const names = (await readdir(out)).filter((name) => name.endsWith('-printing-guide.txt'));
    assert.equal(names.length, 1, args[0]);
    check(new TextDecoder().decode(await readFile(`${out}/${names[0]}`)), `the Node command's ${args[0]}`);
  }
  await rm(out, { force: true, recursive: true });
});

test('GA-02: the guide\'s numbers are the page\'s: the Model tab\'s size and triangles, the export\'s file name, the layer height, DM-77\'s clearance', async () => {
  const image = await photo();
  // The build worker gives the Model tab its size with these same functions.
  const worker = new TextDecoder().decode(await readFile('web/worker.ts'));
  for (const needle of ['size = cylinderSize(model)', 'size = domeSize(model)', 'size = nightlightSize(model)', 'size: colourPanelSize(model)', 'guide: ']) assert.ok(worker.includes(needle), needle);
  const job = jobName(PHOTO_NAME, 'dome');
  const model = buildDome(image, { pitch: 1.5, bulbLength: 140 });
  const f = domeFacts(model, job);
  assert.equal(f.size, domeSize(model));
  assert.equal(f.triangles, model.triangles);
  assert.deepEqual(f.files, { '3mf': exportFileName(job, '3mf'), stl: exportFileName(job, 'stl') });
  assert.ok(printingGuide(f, 'stl', LAMP).includes(`- Print ${job}.stl as it is.`));
  // DM-77: the tip at z_t − l_u + R_i, here 22.7 mm, under 20 mm warns; above it, none.
  const tip = bulbClearance(model.settings, model.geometry).tip;
  assert.ok(printingGuide(f, '3mf', LAMP).includes(`- The bulb's tip is ${+tip.toFixed(1)} mm from the inside of the globe at the bottom.`));
  const close = domeFacts(buildDome(image, { pitch: 1.5, bulbLength: 160 }), job);
  assert.equal(close.bulbWarnings.length, 1);
  // As the page shows it: without its rule's ID, the first word with a capital (page text v1.0, RC-02, RC-05).
  assert.match(close.bulbWarnings[0], /^DM-77: bulb length 160 mm brings /);
  assert.ok(printingGuide(close, '3mf', LAMP).includes(`- ${close.bulbWarnings[0].replace(/^DM-77: b/, 'B')}`));
  // The colour panel's layer height is its setting; its file names are CO-70's and CO-71's.
  const panel = colourFacts(buildColourPanel(image, { layerHeight: 0.1, pitch: 1.5 }), 'p-colour-panel');
  assert.ok(printingGuide(panel, 'stl', LAMP).includes('- Layer height: 0.1 mm for every layer, the first included'));
  assert.ok(printingGuide(panel, 'stl', LAMP).includes(`- Print ${colourFileName('p-colour-panel', 'stl-zip')} as it is.`));
  // The other sizes, as the Model tab gives them.
  const cylinder = await buildCylinder(image, { pitch: 1.5, fitter: false });
  assert.equal(cylinderFacts(cylinder, 'c').size, cylinderSize(cylinder));
  assert.ok(printingGuide(cylinderFacts(cylinder, 'c'), '3mf', LAMP).includes('It is already placed for printing: upright, on its bottom rim.'));
  const shade = await buildNightlight(image, { pitch: 1.5 });
  assert.equal(nightlightFacts(shade, 'n').size, nightlightSize(shade));
  assert.equal(colourFacts(buildColourPanel(image, { pitch: 1.5 }), 'p').size, colourPanelSize(buildColourPanel(image, { pitch: 1.5 })));
  // The calibration strips' guides follow their print notes (FC-14, CO-60).
  const white = stripGuide('white', buildStrip(), STRIP_JOB, '3mf', STRIP_NOTE, 0.08);
  assert.ok(white.startsWith(`Lithophun printing guide: ${STRIP_JOB}\n\nThe model\n- Calibration strip, `));
  assert.ok(white.includes(`\n\nCalibration strip\n- ${STRIP_NOTE}\n`) && white.endsWith(`- ${STRIP_NOTE}\n`));
  const colour = stripGuide('colour', buildColourStrip(0.08), COLOUR_STRIP_JOB, 'stl', colourStripNote(0.08), 0.08);
  assert.ok(colour.includes(`- Print ${COLOUR_STRIP_JOB}.stl as it is. It is already placed for printing: flat.`));
  assert.ok(colour.includes('- Layer height: 0.08 mm for every layer, the first included'));
  assert.equal(guideFileName(STRIP_JOB), `${STRIP_JOB}-printing-guide.txt`);
});

test('GA-03: the same job\'s guide twice, and from the Node command, byte for byte: UTF-8 with line feeds only', { timeout: 600000 }, async () => {
  const image = await photo();
  const job = jobName(PHOTO_NAME, 'dome');
  const settings = { pitch: 1.5, ventHole: 40 };
  const once = printingGuide(domeFacts(buildDome(image, settings), job), '3mf', LAMP);
  const twice = printingGuide(domeFacts(buildDome(image, settings), job), '3mf', LAMP);
  assert.equal(once, twice);
  assert.ok(!once.includes('\r') && once.endsWith('\n'));
  assert.ok(!/20\d\d-\d\d-\d\d|\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/.test(once), 'no date');
  const out = 'build/test-out/print-guide';
  await rm(out, { force: true, recursive: true });
  await mkdir(out, { recursive: true });
  const run = spawnSync('node', ['build/src/cli/lithophun.js', 'dome', P1, '--pitch', '1.5', '--vent', '40', '--format', '3mf', '--guide', '--out', out], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const written = await readFile(`${out}/${guideFileName(job)}`);
  assert.deepEqual(new Uint8Array(written), new TextEncoder().encode(once));
  // Without --guide, no guide is written.
  await rm(out, { force: true, recursive: true });
  await mkdir(out, { recursive: true });
  const plain = spawnSync('node', ['build/src/cli/lithophun.js', 'dome', P1, '--pitch', '1.5', '--format', '3mf', '--out', out], { encoding: 'utf8' });
  assert.equal(plain.status, 0, plain.stdout + plain.stderr);
  await assert.rejects(readFile(`${out}/${guideFileName(job)}`));
});
