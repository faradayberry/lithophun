// WA-15 (WR-78): a list of British spellings, run over all visible text: the
// site's pages as they are served, the words the page's code and the core can
// show, the Node command's help and output, the read-me, and every file the
// page or the command saves. SA-14 (SR-46): the same list over NOTICE, the
// published SOURCE.txt files and the Licenses page. Left out, as WR-78 says:
// text quoted from others (the licence texts as their packages ship them),
// names (a saved project's or profile file's fields and values, which files
// saved before must still open with), and code, its comments and identifiers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, rm, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { inflateRawSync } from 'node:zlib';
import ts from 'typescript';
import { checkPlan, checkReport, startState } from '../src/device-check.js';
import { deviceLine } from '../src/limits.js';
import { profileFileText } from '../src/profile.js';
import { PRODUCT_HEADER } from '../src/stl.js';

interface SiteFiles {
  PAGES: string[];
  pageText(root: string, name: string, heldBack?: boolean): string;
  galleryPictures(root: string): string[];
}
const site = (await import(new URL('../../tools/site-files.mjs', import.meta.url).href)) as SiteFiles;

/**
 * WA-15's list: British spellings whose American spelling Merriam-Webster
 * gives (WR-78's examples and their families: color, gray, center, meter,
 * license, analyze, normalize, behavior, favorite, fiber, aluminum, canceled,
 * modeling, labeled, catalog, dialog and the like), and a few chiefly British
 * words such as anticlockwise; and disc, whose main spelling Merriam-Webster
 * gives as disk.
 */
const BRITISH = new RegExp('\\b(' + [
  '\\w*colour\\w*', '\\w*behaviour\\w*', '\\w*favour\\w*', '\\w*flavour\\w*', '\\w*honour\\w*', '\\w*humour\\w*', '\\w*labour\\w*', '\\w*neighbour\\w*',
  'rumour\\w*', 'harbour\\w*', 'armour\\w*', 'vapour\\w*', 'odour\\w*', 'vigour\\w*', 'endeavour\\w*', 'parlour\\w*', 'saviour\\w*', 'splendour\\w*', 'tumour\\w*',
  '\\w*centre\\w*', '\\w*centred', '\\w*centring', '\\w*metre\\w*', '\\w*litre\\w*', 'fibre\\w*', 'theatre\\w*', 'calibre\\w*', 'lustre\\w*', 'sabre\\w*', 'sombre', 'spectre\\w*', 'meagre', 'manoeuvr\\w*',
  'licence\\w*', 'defence\\w*', 'offence\\w*', 'pretence\\w*',
  'grey\\w*', 'discs?', 'aluminium', 'programmes?', 'catalogue\\w*', 'dialogue\\w*', 'analogue\\w*',
  'analys(?:e|ed|es|ing)', 'paralys(?:e|ed|es|ing)', 'catalys(?:e|ed|es|ing)',
  '\\w*(?:organ|real|recogn|normal|optim|minim|maxim|initial|serial|summar|visual|custom|priorit|final|standard|emphas|apolog|author|capital|categor|character|general|local|material|memor|mobil|special|stabil|symbol|synchron|util|central|digit|equal|neutral|rational|random|quant|tessell|parameter|vector|polar|sanit|legal|global|harmon|modern|critic|sympath|item|synthes|hypothes|theor|monet|motor|pressur|raster|triangul)is(?:e|ed|es|ing|ation\\w*)',
  'cancell(?:ed|ing)', 'labell(?:ed|ing)', 'modell(?:ed|ing|er)', 'travell(?:ed|ing|er)', 'levell(?:ed|ing)', 'signall(?:ed|ing)', 'totall(?:ed|ing)', 'fuell(?:ed|ing)', 'channell(?:ed|ing)', 'tunnell(?:ed|ing)', 'counsell\\w*', 'marvell\\w*', 'jewellery', 'woollen', 'dialled', 'dialling', 'equalled', 'equalling',
  'anticlockwise', 'maths', 'tyre\\w*', 'kerb\\w*', 'plough\\w*', 'sceptic\\w*', 'mould\\w*', 'smoulder\\w*', 'cheque\\w*', 'ageing', 'judgement\\w*', 'acknowledgement\\w*', 'enrol', 'enrolment\\w*', 'fulfil', 'fulfils', 'fulfilment', 'instalment\\w*', 'skilful\\w*', 'wilful\\w*', 'artefact\\w*', 'aeroplane\\w*', 'whilst', 'learnt', 'spelt', 'storey\\w*', 'draught\\w*', 'pyjama\\w*', 'sulphur\\w*', 'anaesthe\\w*', 'paediatric\\w*', 'encyclopaedi\\w*', 'oesophag\\w*',
].join('|') + ')\\b', 'gi');

/** WA-15: no British spelling in the text. */
function american(text: string, where: string): void {
  const found = [...text.matchAll(BRITISH)].map((m) => m[0]);
  assert.deepEqual(found, [], `${where}: ${found.join(', ')}`);
}

test('WA-15: the list finds what it is for, and passes American spelling', () => {
  for (const word of ['colour', 'Colours', 'colourful', 'greyscale', 'grey', 'centre', 'centred', 'millimetres', 'licence', 'Licences', 'analyse', 'normalise', 'normalisation', 'behaviour', 'favourite', 'fibre', 'aluminium', 'cancelled', 'modelling', 'labelled', 'catalogue', 'dialogue', 'anticlockwise', 'lithophun-colour-strip', 'disc', 'Discs']) {
    assert.ok([...word.matchAll(BRITISH)].length > 0, word);
  }
  for (const text of ['color', 'colors', 'colorful', 'grayscale', 'gray', 'center', 'centered', 'millimeters', 'license', 'Licenses', 'analyze', 'normalize', 'behavior', 'favorite', 'fiber', 'aluminum', 'canceled', 'modeling', 'labeled', 'catalog', 'dialog', 'counterclockwise', 'lithophun-color-strip', 'disk', 'Disks', 'discount', 'discover', 'advise', 'exercise', 'promise', 'otherwise', 'precise', 'noise', 'raise', 'surprise', 'licensed', 'Lithophun is licensed under the Apache License, version 2.0.']) {
    american(text, text);
  }
});

// ---- The site's pages.

/** A page's visible text: its text, the attributes people read, and the names of the files it links to. */
function visibleText(html: string): string {
  const body = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const read = [...body.matchAll(/\s(?:title|aria-label|alt|placeholder)="([^"]*)"/g)].map((m) => m[1]);
  const files = [...body.matchAll(/\s(?:href|src)="([^"]*)"/g)].map((m) => m[1]);
  return [body.replace(/<[^>]+>/g, ' '), ...read, ...files].join('\n');
}

/**
 * The Licenses page as served, without the texts it quotes word for word (WR-78, SA-14): the project's and the
 * kernel's licence texts, as their packages ship them, and the two notices built into the kernel (WR-72 v1.4), musl's
 * among them with its own British spellings, such as "labelled"; and the face finder's license, as input F1 has it
 * (AT-38).
 */
function licensesPageOwnText(): string {
  const html = site.pageText('.', 'licenses.html');
  const quoted = [...html.matchAll(/<pre class="licence">[\s\S]*?<\/pre>/g)];
  assert.equal(quoted.length, 5, 'two licence texts, the two notices built into the kernel, and the face finder\'s license');
  return visibleText(html.replace(/<pre class="licence">[\s\S]*?<\/pre>/g, ' '));
}

test('WA-15: every page of the site, as it is served, and the words in the gallery\'s pictures, in American spelling, but for the texts the Licenses page quotes', async () => {
  const pages = site.PAGES.filter((p) => p.endsWith('.html'));
  assert.deepEqual(pages, ['index.html', 'check.html', 'gallery.html', 'about.html', 'licenses.html', '404.html']);
  for (const name of pages) american(name === 'licenses.html' ? licensesPageOwnText() : visibleText(site.pageText('.', name)), name);
  // WR-86: the two pages that say more with color on, as they read then.
  for (const name of ['index.html', 'about.html']) american(visibleText(site.pageText('.', name, false)), `${name}, with color on`);
  // WR-83: the placeholders are SVG, so their words are text: what they show, and their text alternative.
  for (const name of site.galleryPictures('.')) american(visibleText(new TextDecoder().decode(await readFile(`web/${name}`))), name);
});

// ---- SA-14: NOTICE, the published SOURCE.txt files and the Licenses page.

/** SR-02: the inputs the source release publishes, each SOURCE.txt from its File: line on (SR-03). */
const PUBLISHED_INPUTS = ['P1', 'P4', 'P5', 'P6', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'F1'];

test('SA-14 (SR-41, SR-44 to SR-46): WA-15\'s list over NOTICE, every published SOURCE.txt and the Licenses page as served finds nothing', async () => {
  american(new TextDecoder().decode(await readFile('NOTICE')), 'NOTICE');
  for (const id of PUBLISHED_INPUTS) {
    const source = new TextDecoder().decode(await readFile(`inputs/${id}/SOURCE.txt`));
    const published = source.slice(source.search(/^File:/m));
    american(published, `inputs/${id}/SOURCE.txt`);
    // SR-46: the field that gives the map's terms is "License:".
    assert.match(published, /^License: /m, `inputs/${id}/SOURCE.txt: its License line`);
  }
  american(licensesPageOwnText(), 'licenses.html');
  // Each map's License line, as its SOURCE.txt gives it, is on the Licenses page (SR-44), and the Mona Lisa pictures'
  // (MP-07), the Great Wave picture's (GW-07) and the face finder's (AT-38).
  assert.equal(site.pageText('.', 'licenses.html').split('<p>License: ').length - 1, 13);
});

// ---- What the page's code and the core can show.

/** Every string the sources hold, with each ${…} read as "0", leaving out module names. */
async function literals(file: string): Promise<{ line: number; text: string }[]> {
  const sf = ts.createSourceFile(file, new TextDecoder().decode(await readFile(file)), ts.ScriptTarget.Latest, true);
  const out: { line: number; text: string }[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) return;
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

/**
 * Strings that are names, never shown as words (WR-78): the code's own names, element ids, keys, a saved project's
 * fields and values such as "colour" and "filament_colour", storage keys, and the shapes the code knows; a CSS
 * selector; the preview's shader source.
 */
const NAME = /^[a-z][a-z0-9]*(?:[-_.][a-z0-9]+)*$/;
const SELECTOR = /^[a-z]+\[name="[^"]+"\]\[value="[^"]+"\]$/;
const SHADER = /^#version /;
/**
 * The color profile file's kind, "colour", is one of its fields' values, kept so that files saved before still open
 * (as a project's are, WR-78); the message on a file of another kind quotes it. Neither file is saved or read while
 * the color panel is held back (WR-76).
 */
const PROFILE_KIND = new Set(['  "kind": "colour",', 'the profile file\'s kind 0 is not "colour"']);

test('WA-15: every word the page\'s code and the core can show, in American spelling', async () => {
  let checked = 0;
  // The random jobs' notes are the build's records of runs (RC-04), not text the page or the Node command shows.
  for (const file of [...(await sources('src')), ...(await sources('web'))].filter((f) => !f.endsWith('random-jobs.ts'))) {
    for (const { line, text } of await literals(file)) {
      if (NAME.test(text) || SELECTOR.test(text) || SHADER.test(text) || PROFILE_KIND.has(text)) continue;
      checked++;
      american(text, `${file}:${line}`);
    }
  }
  assert.ok(checked > 1000, `${checked} strings`);
  // The device check's results, with a job of each shape, and the device lines.
  const plan = checkPlan('desktop');
  const state = startState('a browser', 'desktop', new Date('2026-12-11T12:00:00Z'));
  for (const shape of ['cylinder', 'nightlight', 'dome', 'colour'] as const) {
    const job = plan.find((j) => j.shape === shape)!;
    state.done.push({ index: job.index, ok: true, error: null, triangles: job.expected, buildMs: 1, checkMs: 1, export3mfMs: 1, exportStlMs: 1, bytes3mf: 1, bytesStl: 1 });
  }
  american(checkReport(plan, state), 'the device check\'s results');
  american(deviceLine('desktop') + deviceLine('phone or tablet'), 'the device lines');
});

// ---- The read-me.

test('WA-15: the read-me, and the document of the repository\'s own it points to, in American spelling', async () => {
  american(new TextDecoder().decode(await readFile('README.md')), 'README.md');
  // WR-78, read to cover the repository's own documents the read-me links to. The others it links to are LICENSE, a
  // licence text as its package ships it; NOTICE and the maps' SOURCE.txt files, which SA-14 covers; and code.
  american(new TextDecoder().decode(await readFile('vendor/PACKAGES.md')), 'vendor/PACKAGES.md');
});

// ---- The Node command and the files it and the page save.

/** Reads a ZIP archive's entries by its central directory. */
function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let n = 0; n < count; n++) {
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true), extra = view.getUint16(at + 30, true), comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + compressed);
    out.set(name, method === 8 ? inflateRawSync(raw) : raw.slice());
    at += 46 + nameLength + extra + comment;
  }
  return out;
}

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
const OUT = 'out/spelling';

test('WA-15: the Node command\'s help and output, and every file it writes, in American spelling; the page saves the same files', { timeout: 900000 }, async () => {
  await rm(OUT, { force: true, recursive: true });
  await mkdir(OUT, { recursive: true });
  // The color panel and strip as users meet them, held back (WR-77); and, under the test hook, as they will be.
  const run = (env: Record<string, string | undefined>, ...args: string[]) => {
    const r = spawnSync('node', ['build/src/cli/lithophun.js', ...args], { encoding: 'utf8', env });
    return { status: r.status, text: r.stdout + r.stderr };
  };
  const plainEnv = { ...process.env, LITHOPHUN_TEST: '' };
  const colorEnv = { ...process.env, LITHOPHUN_TEST: 'color' };
  const outputs = [
    run(plainEnv, '--help'),
    run(colorEnv, '--help'),
    run(plainEnv, 'color', P1),
    run(plainEnv, 'color-strip'),
    run(plainEnv, 'strip', '--guide', '--out', OUT),
    run(plainEnv, 'cylinder', P1, '--pitch', '1', '--guide', '--out', OUT),
    run(plainEnv, 'nightlight', P1, '--pitch', '1', '--guide', '--out', OUT),
    run(plainEnv, 'dome', P1, '--pitch', '1.5', '--kind', 'disk', '--guide', '--out', OUT),
    run(colorEnv, 'color', P1, '--width', '30', '--pitch', '1', '--guide', '--out', OUT),
    run(colorEnv, 'color-strip', '--guide', '--out', OUT),
  ];
  for (const [k, o] of outputs.entries()) american(o.text, `the command's output ${k}`);
  assert.equal(outputs.filter((o) => o.status === 0).length, 6, 'the six runs that write files');
  // Every file written: its name, and its text. A 3MF's metadata and the names in its model; an STL's header; the
  // color panel's zip, its entries' names and their headers; the printing guides whole.
  const names = await readdir(OUT);
  assert.ok(names.length >= 16, names.join(', '));
  for (const name of names) {
    american(name, `file name ${name}`);
    const bytes = new Uint8Array(await readFile(join(OUT, name)));
    if (name.endsWith('.txt')) american(new TextDecoder().decode(bytes), name);
    else if (name.endsWith('.stl')) american(new TextDecoder().decode(bytes.subarray(0, 80)), `${name}'s header`);
    else if (name.endsWith('.3mf')) {
      for (const [entry, data] of unzip(bytes)) {
        american(entry, `${name}: ${entry}`);
        const xml = new TextDecoder().decode(data);
        for (const m of xml.matchAll(/\sname="([^"]*)"|<metadata name="[^"]*">([^<]*)<\/metadata>/g)) american(m[1] ?? m[2], `${name}: ${entry}`);
      }
    } else if (name.endsWith('.zip')) {
      for (const [entry, data] of unzip(bytes)) {
        american(entry, `${name}: ${entry}`);
        american(new TextDecoder().decode(data.subarray(0, 80)), `${name}: ${entry}'s header`);
      }
    } else assert.fail(`${name}: a file the test does not read`);
  }
  american(PRODUCT_HEADER, 'the STL header');
  // The page saves the same model files and guides, through the same writers, and these besides: a white profile file
  // (a project's text is its fields' names and values, which WR-78 leaves as they are).
  american(profileFileText({ kind: 'stored', name: 'PLA white', points: [[0.4, 0.82], [1.2, 0.55], [2.4, 0.3], [4.8, 0.1]], measured: '2026-12-11' }), 'a white profile file');
  await rm(OUT, { force: true, recursive: true });
});
