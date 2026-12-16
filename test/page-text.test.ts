// Page text without rule codes (RC-01 to RC-05): RT-01 to RT-03. RT-04 needs a
// browser. A message keeps its rule's ID at its start as data (RC-04); plain()
// takes it out wherever the text is shown, and the text the page and the
// Node command write themselves names no rule.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, rm, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import ts from 'typescript';
import { plain, RULE_ID } from '../src/page-text.js';
import { buildCylinder, checkSettings, CYLINDER_DEFAULTS, FITTER_NOTE, HUB_NOTE, type CylinderSettings } from '../src/cylinder.js';
import { buildNightlight, checkNightlight, MEASURE_NOTE, NIGHTLIGHT_DEFAULTS, NIGHTLIGHT_NOTE, type NightlightSettings } from '../src/nightlight.js';
import { buildDome, checkDome, DOME_DEFAULTS, DOME_NOTE, MOUNT_NOTE, SCREW_RIB_NOTE, SUPPORTS_NOTE, type DomeSettings } from '../src/dome.js';
import { buildColourPanel, checkColourPanel, COLOUR_PANEL_DEFAULTS, colourPrintNote, type ColourPanelSettings } from '../src/colour-panel.js';
import { buildStrip, PHOTO_STEPS, STRIP_NOTE } from '../src/strip.js';
import { colourStripNote } from '../src/colour-strip.js';
import { checkLine, validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportMesh, exportMetadata } from '../src/export.js';
import { PRODUCT_HEADER } from '../src/stl.js';
import { MemorySink } from '../src/sink.js';
import { DEVICE_LIMITS, deviceLine } from '../src/limits.js';
import { checkPlan, checkReport, startState } from '../src/device-check.js';
import { BODY_PRESETS, bodyPreset, PRESET_TONE_NOTE, resetPositionName, withPreset } from '../src/dome-preset.js';
import { checkValue, NUMERIC_SETTINGS, type SettingGroup } from '../src/ui-settings.js';
import { tabsFor } from '../src/panel-tabs.js';
import { HONESTY_NOTE } from '../src/preview-light.js';
import { checkTrio, colourProfileFileText, GREY_REFUSAL, parseColourProfileFile, pickedProfileSpec, slotProfile } from '../src/colour.js';
import { GENERIC_WHITE, parseProfileFile, profileFileText } from '../src/profile.js';
import { projectBytes, readProject, readStoredZip, SHAPE_FIELDS, type Project } from '../src/project.js';
import { decodePng, type Rgba8 } from '../src/png.js';
import { Refusal } from '../src/refusal.js';

interface SiteFiles {
  pageText(root: string, name: string, heldBack?: boolean): string;
  galleryPictures(root: string): string[];
}
const site = (await import(new URL('../../tools/site-files.mjs', import.meta.url).href)) as SiteFiles;

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
const OUT = 'out/page-text';
const photo = async (): Promise<Rgba8> => decodePng(new Uint8Array(await readFile(P1)), inflateSync);

/** RT-01's own pattern. */
const RT01 = /\b[A-Z]{2}-[0-9]{2}\b/;

/** RC-01: no ID, by RT-01's pattern and by the wider one of every ID (C-05, DM-102). */
function noId(text: string, where: string): void {
  assert.doesNotMatch(text, RT01, `${where}: ${text}`);
  assert.doesNotMatch(text, RULE_ID, `${where}: ${text}`);
}

/** A message as the page and the Node command show it. */
const shown = (message: string): string => plain(message);

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// ---- RC-02: the text round an ID closes up.

test('RC-02: the four texts it quotes, and the other places an ID goes from', () => {
  assert.equal(plain('WR-31: 2,438,240 triangles is over 1,000,000; a pitch of 0.492 mm brings it under'), '2,438,240 triangles is over 1,000,000; a pitch of 0.492 mm brings it under');
  assert.equal(
    plain('Refused. DM-102: slots to 16 mm is under 17 mm: a slot must be at least 3 mm tall, so it ends at least 3 mm below slots from (14 mm)'),
    'Refused. Slots to 16 mm is under 17 mm: a slot must be at least 3 mm tall, so it ends at least 3 mm below slots from (14 mm)',
  );
  assert.equal(
    plain('This device counts as a desktop: jobs over 10,000,000 triangles are refused, and over 1,000,000 warned of (WR-31).'),
    'This device counts as a desktop: jobs over 10,000,000 triangles are refused, and over 1,000,000 warned of.',
  );
  assert.equal(plain('Lithophun device check (WR-40, WR-41)'), 'Lithophun device check');
  // A message after another's colon: no capital. Brackets with only IDs go; IDs that start or end the words in brackets go from them.
  assert.equal(plain('Warning: C-31: the thinnest wall is under two lines'), 'Warning: the thinnest wall is under two lines');
  assert.equal(plain('Export refused. Failed check on body cyan: M-41: no two triangles cross or overlap (2 pairs)'), 'Export refused. Failed check on body cyan: no two triangles cross or overlap (2 pairs)');
  assert.equal(plain('Tone, for every shape (C-04 to C-10):'), 'Tone, for every shape:');
  assert.equal(plain('slots 6 to 18 mm below the top of the lip (DM-26, DM-101, DM-102)'), 'slots 6 to 18 mm below the top of the lip');
  assert.equal(plain('a version 2 job allows (DM-06 and DM-98)'), 'a version 2 job allows');
  assert.equal(plain('Wrote a.txt (the printing guide, PG-01)'), 'Wrote a.txt (the printing guide)');
  assert.equal(plain('Size 60 mm (NL-29: 60 mm)'), 'Size 60 mm (60 mm)');
  assert.equal(plain('The band join failed: BJ-08: the build took too long'), 'The band join failed: the build took too long');
  assert.equal(plain('x.lthp was not opened. PJ-16: photo 1 is 10 × 10 pixels. The current job is as it was.'), 'x.lthp was not opened. Photo 1 is 10 × 10 pixels. The current job is as it was.');
  // A hash's name is not an ID; text without IDs is unchanged.
  assert.equal(plain('SHA-256 of the file'), 'SHA-256 of the file');
  assert.equal(plain('Ready to export cats-dome. The validator passed.'), 'Ready to export cats-dome. The validator passed.');
});

test('RC-05: text the user typed or chose is shown as it is, even where it looks like an ID', () => {
  // A file name keeps its case after the rule's ID goes; a symbol keeps its own.
  assert.equal(plain('C-02: photo.png is not a PNG or a JPEG photo'), 'photo.png is not a PNG or a JPEG photo');
  assert.equal(plain('C-30: t_max 1 mm is under t_min + 0.2 mm'), 't_max 1 mm is under t_min + 0.2 mm');
  // Names in the places the page and the Node command put them.
  for (const text of [
    'Tone: Perceptual, negative, 1 to 2.6 mm, brightness 0.1, contrast -0.2, gamma 1.4, profile FA-01 filament',
    'Job DA-32: cylinder, diameter 80 mm',
    'Ready to export DA-32-dome. The validator passed.',
    'Wrote out/DA-32-dome.3mf (1,234 bytes)',
    'Saved as "WR-31 white", and now in use. Find it under Saved filament profiles.',
    'Checking 2,438,240 triangles… (job DA-32-dome)',
  ]) assert.equal(plain(text), text);
});

// ---- RT-02: the four texts, each from its own job.

test('RT-02: the four texts RC-02 quotes, each made by its own job, word for word', () => {
  // The dome at its defaults with the Moon preset, on a desktop: over 1,000,000 triangles.
  const moon = withPreset(bodyPreset('moon')!, { ...DOME_DEFAULTS, limits: DEVICE_LIMITS.desktop });
  const warnings = checkDome(moon).warnings.map(shown);
  assert.ok(warnings.includes('2,438,240 triangles is over 1,000,000; a pitch of 0.492 mm brings it under'), warnings.join('\n'));
  // DA-32 (e)'s refusal, as the page's status says it.
  let refusal = '';
  try {
    checkDome({ ...DOME_DEFAULTS, slotsFrom: 14, slotsTo: 16 });
  } catch (error) {
    refusal = shown(`Refused. ${messageOf(error)}`);
  }
  assert.equal(refusal, 'Refused. Slots to 16 mm is under 17 mm: a slot must be at least 3 mm tall, so it ends at least 3 mm below slots from (14 mm)');
  // The device line on a desktop, whose refusal level is 20,000,000 (WR-31 v1.1).
  assert.equal(deviceLine('desktop'), 'This device counts as a desktop: jobs over 20,000,000 triangles are refused, and over 1,000,000 warned of.');
  // The device check's results.
  const report = checkReport(checkPlan('desktop'), startState('a browser', 'desktop', new Date(Date.UTC(2026, 11, 8))));
  assert.equal(report.split('\n')[0], 'Lithophun device check');
  assert.match(report, /^Device class: desktop$/m);
});

// ---- RT-03: the validator's list.

test('RT-03: the validator\'s list for each shape at its defaults names each check in words, with no ID; a failed check reads "<name> (<detail>)"', { timeout: 900000 }, async () => {
  const image = await photo();
  const lists: [string, string[]][] = [];
  const full = { selfIntersection: checkSelfIntersection };
  const cylinder = await buildCylinder(image, {});
  lists.push(['cylinder', validate(cylinder.mesh, { ...full, thickness: cylinder.thickness, tMin: cylinder.settings.tMin }).checks.map(checkLine)]);
  const nightlight = await buildNightlight(image, {});
  lists.push(['nightlight shade', validate(nightlight.mesh, { ...full, thickness: nightlight.thickness, tMin: nightlight.settings.tMin }).checks.map(checkLine)]);
  const dome = buildDome(image, {});
  lists.push(['dome', validate(dome.mesh, { ...full, thickness: dome.thickness, tMin: dome.settings.tMin }).checks.map(checkLine)]);
  const panel = buildColourPanel(image, {});
  // The page names each of the colour panel's checks after its body, as the worker does.
  lists.push(['colour panel', panel.bodies.flatMap((mesh, b) => validate(mesh, { ...full, thickness: panel.bodyThickness[b], tMin: panel.bodyMinimum[b] }).checks.map((c) => checkLine({ ...c, name: `${panel.names[b]}: ${c.name}` })))]);
  for (const [shape, lines] of lists) {
    assert.ok(lines.length >= 6, `${shape}: ${lines.length} checks`);
    for (const line of lines) {
      noId(shown(line), shape);
      assert.match(line, /^pass · (?:\d )?[a-z]+[ :]/, `${shape}: ${line}`); // the colour panel's bodies are "1 cyan" to "4 white"
    }
  }
  assert.deepEqual(lists[0][1].map((l) => l.replace(/: [^:]*$/, '')), [
    'pass · every edge used by exactly two triangles in opposite directions',
    'pass · every triangle has three distinct points',
    'pass · triangles face outward: the volume is positive',
    'pass · no triangle has an area under 10⁻¹² mm²',
    'pass · no two triangles cross or overlap',
    'pass · no thickness in the map is under t_min − 0.01 mm',
  ]);

  // A job one of whose checks fails: the strip with one triangle taken out leaves its edges unpaired.
  const strip = buildStrip();
  const broken = { ...strip, indices: strip.indices.slice(3) };
  const validation = validate(broken, full);
  assert.equal(validation.pass, false);
  const failed = validation.checks.find((c) => !c.pass)!;
  assert.equal(failed.name, 'every edge used by exactly two triangles in opposite directions');
  assert.equal(shown(validation.failed!), `Every edge used by exactly two triangles in opposite directions (${failed.detail})`);
  assert.match(shown(checkLine(failed)), /^FAIL · every edge used by exactly two triangles in opposite directions: /);
  // The refusal the page and the Node command show.
  await assert.rejects(exportMesh(broken, validation, 'stl', 'broken', async () => new MemorySink()), (error: unknown) => {
    assert.equal(shown(messageOf(error)), `Export refused. Failed check: every edge used by exactly two triangles in opposite directions (${failed.detail})`);
    return true;
  });
});

// ---- RT-01: messages, the Node command, the pages, the read-me, the device check, the guides and the files.

/** The core's check for each shape, as the page calls it before a build. */
const CHECKS: Record<'cylinder' | 'nightlight' | 'dome' | 'colour', (changes: Record<string, number>) => string[]> = {
  cylinder: (c) => checkSettings({ ...CYLINDER_DEFAULTS, ...c } as CylinderSettings, 1.5).warnings,
  nightlight: (c) => checkNightlight({ ...NIGHTLIGHT_DEFAULTS, ...c } as NightlightSettings, 1.5).warnings,
  dome: (c) => checkDome({ ...DOME_DEFAULTS, ...c } as DomeSettings).warnings,
  colour: (c) => checkColourPanel({ ...COLOUR_PANEL_DEFAULTS, ...c } as ColourPanelSettings, 1.5).warnings,
};

test('RT-01: every setting of every shape out of range at either end, and the page\'s own checks: each refusal and warning shows without an ID', () => {
  let refusals = 0;
  for (const shape of ['cylinder', 'nightlight', 'dome', 'colour'] as const) {
    for (const s of NUMERIC_SETTINGS.filter((x) => x.group === shape || x.group === 'tone')) {
      const span = Math.max(1, s.hi - s.lo);
      for (const value of [s.lo - span, s.hi + span, s.integer ? s.lo + 0.5 : s.lo]) {
        try {
          for (const w of CHECKS[shape]({ [s.key]: value })) noId(shown(w), `${shape} ${s.key} ${value}`);
        } catch (error) {
          refusals++;
          noId(shown(`Refused. ${messageOf(error)}`), `${shape} ${s.key} ${value}`);
        }
      }
    }
  }
  assert.ok(refusals > 100, `${refusals} refusals`);
  // The page's own checks of the lighting, which the core never sees.
  for (const s of NUMERIC_SETTINGS.filter((x) => x.group === ('lighting' as SettingGroup))) {
    for (const value of [s.lo - 1000, s.hi + 1000]) {
      const problem = checkValue(s, value);
      assert.ok(problem, `${s.id} ${value}`);
      noId(shown(problem), s.id);
    }
  }
  // Warnings and refusals over the triangle levels, on each class of device and on the Node command.
  let levels = 0;
  for (const limits of [DEVICE_LIMITS.desktop, DEVICE_LIMITS['phone or tablet'], undefined]) {
    for (const pitch of [0.25, 0.06]) {
      try {
        for (const w of checkDome({ ...DOME_DEFAULTS, limits, pitch }).warnings) noId(shown(w), 'triangle levels');
      } catch (error) {
        levels++;
        noId(shown(`Refused. ${messageOf(error)}`), 'triangle levels');
      }
    }
  }
  assert.ok(levels >= 3, 'each class refuses the finest pitch');
});

test('RT-01: the colour trio\'s messages, a bad profile file and a bad project file show without an ID', async () => {
  const near = checkTrio(['#ff0000', '#ff2000', '#ff4000'].map((hex) => slotProfile(pickedProfileSpec(hex))));
  const texts = [...(near.refusal ? [near.refusal] : []), ...near.warnings, GREY_REFUSAL];
  assert.ok(texts.length >= 2);
  for (const text of texts) noId(shown(text), 'trio');
  for (const bad of ['{}', '{"format":"a filament profile"}', 'not json']) {
    for (const parse of [parseProfileFile, parseColourProfileFile]) {
      try {
        parse(bad);
      } catch (error) {
        noId(shown(messageOf(error)), `profile file ${bad}`);
      }
    }
  }
  await assert.rejects(readProject(new Uint8Array([1, 2, 3, 4])), (error: unknown) => {
    noId(shown(`x.lthp was not opened. ${messageOf(error)}. The current job is as it was.`), 'project file');
    return true;
  });
});

test('RT-01: the device check\'s results, with jobs that failed on a rule, hold no ID', () => {
  const plan = checkPlan('desktop');
  const state = startState('a browser', 'desktop', new Date(Date.UTC(2026, 11, 8)));
  const failed = { ok: false, triangles: 0, buildMs: 0, checkMs: 0, export3mfMs: 0, exportStlMs: 0, bytes3mf: 0, bytesStl: 0 };
  state.done.push(
    { index: 0, ...failed, error: 'WR-32: the build stopped, most likely because the browser ran out of memory' },
    { index: plan.findIndex((j) => j.shape === 'nightlight'), ...failed, error: 'BJ-08: the parts kernel had not finished after 5 s, so the job was stopped' },
  );
  const report = checkReport(plan, state);
  noId(report, 'device check');
  assert.match(report, /FAILED: the build stopped, most likely because the browser ran out of memory/);
  assert.match(report, /FAILED: the parts kernel had not finished after 5 s, so the job was stopped/);
});

test('RT-01: the pages, their labels, names and tooltips, the Licences page and the read-me hold no ID', async () => {
  for (const name of ['index.html', 'check.html', 'gallery.html', 'about.html', 'licenses.html', '404.html']) {
    // Each page as it reads with color held back, and with color on (WR-86).
    for (const heldBack of [true, false]) {
      const page = site.pageText('.', name, heldBack).replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
      noId(page, name);
    }
  }
  // WR-83: the words in the gallery's pictures, which are SVG.
  for (const name of site.galleryPictures('.')) noId(new TextDecoder().decode(await readFile(`web/${name}`)).replace(/<!--[\s\S]*?-->/g, ''), name);
  noId(new TextDecoder().decode(await readFile('README.md')), 'README.md');
  // The words the page's code writes into it: notes, steps, names, tab labels and the presets'.
  const fixed = [
    ...PHOTO_STEPS, STRIP_NOTE, colourStripNote(0.08), colourPrintNote(0.08), NIGHTLIGHT_NOTE, MEASURE_NOTE, DOME_NOTE, MOUNT_NOTE, SUPPORTS_NOTE,
    SCREW_RIB_NOTE, FITTER_NOTE, HUB_NOTE, HONESTY_NOTE, PRESET_TONE_NOTE, deviceLine('desktop'), deviceLine('phone or tablet'),
    ...NUMERIC_SETTINGS.map((s) => s.name),
    ...BODY_PRESETS.flatMap((p) => [p.name, p.credit, p.note ?? '', resetPositionName(p)]),
  ];
  for (const panel of ['inputs', 'outputs'] as const) {
    for (const shape of ['cylinder', 'nightlight', 'dome', 'colour'] as const) fixed.push(...tabsFor(panel, shape).map((t) => t.label));
  }
  for (const text of fixed) noId(text, 'the page\'s words');
});

test('RT-01: the Node command\'s help and output, its printing guides for each shape and strip, and the files it writes hold no ID', { timeout: 600000 }, async () => {
  await rm(OUT, { force: true, recursive: true });
  await mkdir(OUT, { recursive: true });
  // WR-77: the color panel and strip are held back; the test hook builds them, so that their output keeps its tests.
  const env = { ...process.env, LITHOPHUN_TEST: 'color' };
  const cli = (...args: string[]) => {
    const run = spawnSync('node', ['build/src/cli/lithophun.js', ...args], { encoding: 'utf8', env });
    return { status: run.status, text: run.stdout + run.stderr };
  };
  const help = cli('--help').text;
  noId(help, 'help');
  assert.match(help, /--slots-from MM {6}where the slots begin, down from the top of the lip/);
  assert.match(help, /^Tone, for every shape:$/m);
  const runs = [
    cli('strip', '--guide', '--format', '3mf', '--out', OUT),
    cli('color-strip', '--guide', '--format', '3mf', '--out', OUT),
    cli('cylinder', P1, '--no-fitter', '--diameter', '40', '--height', '30', '--t-min', '0.2', '--t-max', '6', '--pitch', '0.6', '--guide', '--format', 'stl', '--out', OUT),
    cli('nightlight', P1, '--pitch', '1', '--guide', '--format', 'stl', '--out', OUT),
    cli('dome', P1, '--pitch', '1.5', '--bulb-length', '160', '--guide', '--format', 'stl', '--out', OUT),
    cli('color', P1, '--width', '30', '--pitch', '1', '--guide', '--format', '3mf', '--out', OUT),
  ];
  for (const run of runs) {
    assert.equal(run.status, 0, run.text);
    noId(run.text, 'output');
  }
  // The warnings say "Warning:" where their rule's ID was; the validator's lines name their checks.
  assert.match(runs[2].text, /^Warning: the thinnest wall is under two lines$/m);
  assert.match(runs[2].text, /^Warning: little light will pass$/m);
  assert.match(runs[2].text, /^ {2}pass {2}every edge used by exactly two triangles in opposite directions: /m);
  assert.match(runs[4].text, /^Warning: bulb length 160 mm brings the bulb's tip within [\d.]+ mm of the inner face at the bottom, under 20 mm from it$/m);
  // Refusals.
  const refused = cli('dome', P1, '--pitch', '1.5', '--slots-from', '14', '--slots-to', '16', '--format', 'stl', '--out', OUT);
  assert.equal(refused.status, 1);
  assert.equal(refused.text.trim().split('\n').pop(), 'Refused. Slots to 16 mm is under 17 mm: a slot must be at least 3 mm tall, so it ends at least 3 mm below slots from (14 mm). No file was written.');
  const unread = cli('cylinder', P1, '--profile', 'no-such-profile.json', '--out', OUT);
  assert.equal(unread.status, 1);
  noId(unread.text, 'refusal');
  assert.match(unread.text, /^Refused\. The profile file no-such-profile\.json could not be read as UTF-8 text\. No file was written\.$/m);
  // The printing guides: one for each shape and each calibration strip.
  const guides = (await readdir(OUT)).filter((f) => f.endsWith('-printing-guide.txt'));
  assert.equal(guides.length, 6, guides.join(', '));
  for (const g of guides) noId(new TextDecoder().decode(await readFile(join(OUT, g))), g);
  // The bulb warning in the dome's guide, as the page shows it.
  const domeGuide = new TextDecoder().decode(await readFile(join(OUT, guides.find((g) => g.includes('dome'))!)));
  assert.match(domeGuide, /^- Bulb length 160 mm brings the bulb's tip within [\d.]+ mm of the inner face at the bottom, under 20 mm from it$/m);
  // The files' own text: the STL header and the 3MF's metadata.
  noId(PRODUCT_HEADER, 'STL header');
  for (const [name, value] of exportMetadata('cats-dome')) noId(`${name} ${value}`, '3MF metadata');
  await rm(OUT, { force: true, recursive: true });
});

test('RT-01: the project file and the profile files the page saves hold no ID', async () => {
  const bytes = new Uint8Array(await readFile(P1));
  const image = decodePng(bytes, inflateSync);
  const settings: Record<string, unknown> = {};
  for (const f of SHAPE_FIELDS.dome) settings[f.key] = (DOME_DEFAULTS as unknown as Record<string, unknown>)[f.key];
  const profile = { kind: 'stored' as const, name: 'PLA white', points: [[0.4, 0.82], [1.2, 0.55], [2.4, 0.3], [4.8, 0.1]] as [number, number][], measured: '2026-12-08' };
  const project: Project = {
    shape: 'dome',
    settings,
    tone: { tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1, curve: 'linear', polarity: 'positive', profile },
    lighting: { lampInPlace: true, lampZ: null, socketShade: 30, backlight: true, level: 5, lampTemperature: 2700, filamentColour: '#ffffff' },
    format: '3mf',
    photo: { file: 'P1-bad-cats-27970984816-cropped-2025.png', bytes, width: image.width, height: image.height },
  };
  for (const entry of readStoredZip(await projectBytes(project))) {
    if (entry.name.endsWith('.json')) noId(new TextDecoder().decode(entry.data), entry.name);
  }
  noId(profileFileText(profile), 'profile file');
  noId(colourProfileFileText(pickedProfileSpec('#7cdaed')), 'colour profile file');
  noId(profileFileText({ ...profile, name: 'x' }) + JSON.stringify(GENERIC_WHITE), 'profile file');
});

// ---- RC-04: the code keeps its IDs only where they are data.

/** Every string the sources hold, with each ${…} read as "0". */
async function literals(file: string): Promise<{ line: number; text: string }[]> {
  const sf = ts.createSourceFile(file, new TextDecoder().decode(await readFile(file)), ts.ScriptTarget.Latest, true);
  const out: { line: number; text: string }[] = [];
  const visit = (node: ts.Node): void => {
    let text: string | null = null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) text = node.text;
    else if (ts.isTemplateExpression(node)) text = node.head.text + node.templateSpans.map((s) => `0${s.literal.text}`).join('');
    if (text !== null) out.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text });
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

async function sources(dir: string): Promise<string[]> {
  const files: string[] = [];
  for (const name of await readdir(dir)) {
    const p = join(dir, name);
    if ((await stat(p)).isDirectory()) files.push(...(await sources(p)));
    else if (p.endsWith('.ts')) files.push(p);
  }
  return files;
}

test('RC-04, RT-01: every message the page\'s code and the core can write shows without an ID; the page\'s own words hold none', async () => {
  const ID_ONLY = /^[A-Z]{1,3}-\d{2,3}$/; // a rule's ID as a key, the data a Refusal carries
  const DATA = /^[A-Z]{1,3}-\d{2,3}(?:, [A-Z]{1,3}-\d{2,3})*: /; // a message that starts with its rule, shown through plain()
  let checked = 0;
  // The random jobs' notes are the build's records of runs (RC-04), not text the page or the Node command shows.
  for (const file of [...(await sources('src')), ...(await sources('web'))].filter((f) => !f.endsWith('random-jobs.ts'))) {
    for (const { line, text } of await literals(file)) {
      if (ID_ONLY.test(text) || !RULE_ID.test(text)) continue;
      checked++;
      noId(plain(text), `${file}:${line}`);
      // The page's code holds IDs only at a message's start, as data that its display takes out.
      if (file.startsWith('web')) assert.match(text, DATA, `${file}:${line}`);
    }
  }
  assert.ok(checked > 50, `${checked} strings with an ID`);
});
