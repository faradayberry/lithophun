// Public web release. WA-06, WA-07, WA-09, WA-10 and WA-12
// run with the build's tests (WA-06 and WA-07 by their own commands,
// tools/random-full.mjs and tools/build-site.mjs); WA-01 to WA-05, WA-08,
// WA-11, WA-13, WA-14, WA-18 and WA-20 need a browser and are run by hand. What those rest on that can be read from the
// site's files and the core is checked here: the site's files, its content
// security policy, the size shown beside Export, the STL's normals, the device
// limits, the device check's plan, resume and report, the About, Gallery and 404 pages,
// and the Licences page. The presets' pictures, the dome's maps
// (DM-82, DM-83, DM-89, DM-90) and the Mona Lisa's two (MP-06), are among the
// site's files, the only files the page fetches, and on the Licences page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve as resolvePath } from 'node:path';
import { createHash } from 'node:crypto';
import { inflateRawSync, inflateSync } from 'node:zlib';

import { buildCylinder, checkSettings, CYLINDER_DEFAULTS, gridSize } from '../src/cylinder.js';
import { buildNightlight } from '../src/nightlight.js';
import { buildDome, checkDome, DOME_DEFAULTS } from '../src/dome.js';
import { buildStrip, STRIP_JOB } from '../src/strip.js';
import { buildColourStrip, COLOUR_STRIP_JOB } from '../src/colour-strip.js';
import { buildColourPanel, COLOUR_PANEL_DEFAULTS } from '../src/colour-panel.js';
import { COLOR_HELD_BACK, colorPanelSoon, colorStripSoon } from '../src/held-back.js';
import { LIBRARY_SERVER } from '../src/library-server.js';
import { plain } from '../src/page-text.js';
import { GENERIC_WHITE } from '../src/profile.js';
import { projectBytes, SHAPE_FIELDS, type Project } from '../src/project.js';
import { decodePng } from '../src/png.js';
import { validate, type Validation } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportColourPanel, exportMesh, exportMetadata, stlBytes } from '../src/export.js';
import { estimate3mfBytes } from '../src/threemf.js';
import { failingSink, MemorySink, type ByteSink } from '../src/sink.js';
import { DEVICE_LIMITS, deviceClass, outOfMemory, PitchRefusal, SLICE1_LIMITS } from '../src/limits.js';
import { KERNEL_MEMORY_MAX, KernelOutOfMemory, kernelOutOfMemory, kernelUrl } from '../src/kernel.js';
import { Refusal } from '../src/refusal.js';
import { CHECK_KEY, checkPlan, checkReport, checkTargets, loadCheck, nextJob, resumeAfterReload, saveCheck, startState, trianglesAt } from '../src/device-check.js';
import { BODY_PRESETS, bodyPreset } from '../src/dome-preset.js';
import { PRESET_PICTURES } from '../src/picture-presets.js';
import type { Mesh } from '../src/mesh.js';
import type { Rgba8 } from '../src/png.js';

interface AboutAddresses {
  github: string | null;
  coffee: string | null;
}
interface SiteFiles {
  PAGES: string[];
  KERNEL_FILES: Record<string, string>;
  ASSETS: Record<string, string>;
  ABOUT_ADDRESSES: AboutAddresses;
  aboutHtml(root: string, addresses?: AboutAddresses): string;
  licencesHtml(root: string): string;
  colorHeldBack(root: string): boolean;
  libraryServer(root: string): string | null;
  pageText(root: string, name: string, heldBack?: boolean, server?: boolean): string;
  galleryPictures(root: string): string[];
  reachableModules(root: string): string[];
  assembleSite(root: string, out: string): { name: string; bytes: number; sha256: string }[];
}
const site = (await import(new URL('../../tools/site-files.mjs', import.meta.url).href)) as SiteFiles;
const root = '.';
const text = async (path: string) => new TextDecoder().decode(await readFile(path));
const P1_PHOTO = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';

// ---- WR-10 to WR-13: a static site that sends nothing anywhere, but a filament profile sent to the library (LB-65).

test('WR-10, WR-71: the site is static files only, and two runs give identical files', async () => {
  const a = site.assembleSite(root, 'build/test-site-a');
  const b = site.assembleSite(root, 'build/test-site-b');
  assert.deepEqual(a, b);
  assert.equal(await text('build/test-site-a/files.sha256'), await text('build/test-site-b/files.sha256'));
  const names = a.map((f) => f.name);
  const pictures = site.galleryPictures(root);
  for (const name of ['index.html', 'check.html', 'gallery.html', 'about.html', 'licenses.html', '404.html', 'style.css', 'moon.png', '_headers', 'build/web/main.js', 'build/web/worker.js', 'build/web/check.js', 'build/web/calibration.js', 'build/web/save.js', 'build/src/kernel.js', 'build/src/deflate.js', 'library/index.json', ...pictures, ...Object.keys(site.KERNEL_FILES)]) {
    assert.ok(names.includes(name), `${name} is missing`);
  }
  for (const name of names) {
    // LB-31: the library's index and its entries' photos are static files too.
    // AT-31: Auto tone's face finder's cascade, an asset.
    assert.ok(name === '_headers' || /\.(html|css|js|wasm|png|svg)$/.test(name) || /^library\/(index\.json|[a-z0-9]+(-[a-z0-9]+)*\.jpg)$/.test(name) || name === 'facefinder.bin', `${name}: only static files, and the host's _headers`);
    if (name.endsWith('.bin')) assert.equal(site.ASSETS[name], 'inputs/F1/facefinder', name);
    // The only images: the presets' pictures, which are assets, and the pictures the gallery page shows (WR-82).
    if (name.endsWith('.png')) assert.ok(Object.hasOwn(site.ASSETS, name), `${name}: every PNG is an asset`);
    if (name.endsWith('.svg') || name.startsWith('gallery/')) assert.ok(pictures.includes(name), `${name}: every SVG is a picture of the gallery's, and gallery/ holds nothing else`);
    assert.ok(!name.startsWith('build/test/') && !name.startsWith('build/src/cli/') && !name.startsWith('tools/') && !name.startsWith('inputs/'), `${name} does not belong on the site`);
    assert.ok(!name.includes('/') || /^(build\/(src|web)|kernel|gallery|library)\//.test(name), `${name}: only the page's modules, the kernel, the gallery's pictures and the library sit below the top`);
  }
  // SR-28: the kernel's two files in kernel/, byte for byte the installed package's.
  assert.deepEqual(site.KERNEL_FILES, { 'kernel/manifold.js': 'node_modules/manifold-3d/manifold.js', 'kernel/manifold.wasm': 'node_modules/manifold-3d/manifold.wasm' });
  for (const [name, source] of Object.entries(site.KERNEL_FILES)) {
    assert.deepEqual(await readFile(`build/test-site-a/${name}`), await readFile(source), name);
  }
  // DM-82, DM-89, MP-06, GW-05: each preset's picture is a file of its own beside the page: its input, byte for byte.
  // They are the dome's eleven maps, the Mona Lisa's two and the Great Wave. AT-31: so is Auto tone's face finder's
  // cascade, input F1, as facefinder.bin.
  assert.deepEqual(site.ASSETS, { ...Object.fromEntries(PRESET_PICTURES.map((p) => [p.file, `inputs/${p.input}/${p.file}`])), 'facefinder.bin': 'inputs/F1/facefinder' });
  assert.equal(Object.keys(site.ASSETS).length, 15);
  assert.deepEqual(await readFile('build/test-site-a/facefinder.bin'), await readFile('inputs/F1/facefinder'));
  for (const p of PRESET_PICTURES) {
    const shipped = a.find((f) => f.name === p.file);
    assert.ok(shipped, `${p.file} is missing`);
    assert.deepEqual({ bytes: shipped.bytes, sha256: shipped.sha256 }, { bytes: p.bytes, sha256: p.sha256 }, p.file);
  }
});

test('WR-11, WR-12: every page carries the content security policy and loads nothing from elsewhere', () => {
  const scripted = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";
  const plain = "default-src 'self'; script-src 'none'; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";
  for (const name of site.PAGES.filter((p) => p.endsWith('.html'))) {
    const page = site.pageText(root, name);
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(page)?.[1];
    assert.equal(csp, ['gallery.html', 'about.html', 'licenses.html', '404.html'].includes(name) ? plain : scripted, name);
    assert.ok(!/<style/i.test(page), `${name}: no inline style sheet`);
    assert.ok(!/\sstyle="/i.test(page), `${name}: no inline style`);
    for (const m of page.matchAll(/<script([^>]*)>/g)) assert.match(m[1], /\ssrc="[^"]+"/, `${name}: no inline script`);
    // WR-79: 404.html names its files from the site's root, so that it shows rightly at any address; every other page
    // relative to itself. Either way, on this site; but for the About page's two plain links to other sites (WR-74),
    // which load nothing.
    const aboutLinks = name === 'about.html' ? [site.ABOUT_ADDRESSES.github, site.ABOUT_ADDRESSES.coffee] : [];
    for (const m of page.matchAll(/\s(?:src|href)="([^"]+)"/g)) {
      if (aboutLinks.includes(m[1])) assert.ok(page.includes(`<a href="${m[1]}" rel="noreferrer" referrerpolicy="no-referrer">`), `${name}: ${m[1]} is a plain link that sends no referrer`);
      else if (name === '404.html') assert.match(m[1], /^\/(?!\/)/, `${name}: ${m[1]} is on this site, from its root`);
      else assert.ok(!/^([a-z]+:|\/\/|\/)/i.test(m[1]), `${name}: ${m[1]} is not on this site, relative to the page`);
    }
  }
});

test('WR-11, LB-65: the code the site ships sends nothing anywhere, but a submission file to the library\'s server part, on its own site', async () => {
  // The 3MF writer names its XML namespaces by URI; those are names, never loaded.
  const namespaces = /^https?:\/\/schemas\.(openxmlformats\.org|microsoft\.com)\//;
  for (const file of site.reachableModules(root)) {
    const code = await text(file);
    // DM-82, DM-89, MP-06: the requests the page makes of its own: a preset's picture, from beside the page, when it is
    // first needed: fetchPresetMap(file), called only with a preset's file; and LB-31, LB-34: the library's index and an
    // entry's photo, from library/ on the same site, which carry nothing of the visitor's. LB-64: Send to the library,
    // the one request that carries something of the visitor's, a submission file they chose to send, to the address
    // that LIBRARY_SERVER gives, on the site the page came from; with none, as in the source release, it is never made.
    // AT-31: Auto tone's face finder's cascade, from beside the page, when Auto tone first runs with Favor faces on.
    const fetches = [...code.matchAll(/\bfetch\s*\(([^)]*)\)/g)].map((m) => m[1].trim());
    const own: Record<string, string[]> = {
      'build/web/main.js': ['FACE_FINDER_FILE', 'file'],
      'build/web/saved-filaments.js': ["'library/index.json', { cache: 'no-cache' }", '`library/${file}`', 'section.server, request'],
    };
    assert.deepEqual(fetches, own[file] ?? [], `${file}: its fetch calls`);
    if (file === 'build/web/saved-filaments.js') {
      assert.match(code, /const request = \{ method: 'POST', headers: \{ 'Content-Type': 'application\/json' \}, body: sending\.text, cache: 'no-store', signal: stop\.signal \};/);
      assert.deepEqual([...code.matchAll(/\bsendFile\(([^)]*)\)/g)].map((m) => m[1]), ['started.sending', 'sending'], 'sendFile: its one caller, Send to the library, and itself');
    }
    // LB-69: the address is set in one module, and named in no other script.
    if (file !== 'build/src/library-server.js') assert.ok(!code.includes('/api/'), `${file} names the library's server part`);
    if (file === 'build/web/main.js') {
      assert.deepEqual([...code.matchAll(/\bfetchPresetMap\(([^)]*)\)/g)].map((m) => m[1]), ['file', 'preset.file'], 'fetchPresetMap: its one caller');
    }
    assert.ok(!/XMLHttpRequest|sendBeacon|WebSocket|EventSource|importScripts/.test(code), `${file} uses a network call`);
    for (const m of code.matchAll(/https?:\/\/[^\s'"`)]+/g)) assert.match(m[0], namespaces, `${file} names ${m[0]}`);
  }
  // Each picture's name is a path relative to the page, on this site, and a file the site ships.
  for (const p of PRESET_PICTURES) {
    assert.ok(!/^([a-z]+:|\/\/|\/)/i.test(p.file), `${p.file} is not relative to the page`);
    assert.ok(Object.hasOwn(site.ASSETS, p.file), p.file);
  }
  // The kernel loads its WebAssembly from its own folder on this site, and names no other site.
  const kernel = await text('node_modules/manifold-3d/manifold.js');
  assert.ok(!/https?:\/\//.test(kernel), 'manifold.js names another site');
  for (const m of kernel.matchAll(/fetch\(([^)]*)\)/g)) assert.match(m[1], /credentials:"same-origin"/, m[0]);
});

test('WR-13: one line by the photo loader says that photos stay on the device', () => {
  const page = site.pageText(root, 'index.html');
  const at = (s: string) => page.indexOf(s);
  assert.ok(at('id="photo"') > 0 && at('id="privacy"') > at('id="photo"') && at('id="privacy"') < at('id="cylinder-settings"'));
  // LB-65: the same on both sites and in the source release.
  for (const server of [true, false]) {
    assert.match(site.pageText(root, 'index.html', undefined, server), /<p id="privacy" class="hint">Your photos stay on this device\. The page sends nothing anywhere, unless you send a filament profile to the library\.<\/p>/);
  }
});

test('LB-01, LB-02, LB-69: one switch decides whether the page sends a profile to the library\'s server part: the main page\'s note follows the built module that its code reads', async () => {
  // Set in one line of the source, and read from the module the site ships.
  assert.equal((await text('src/library-server.ts')).match(/LIBRARY_SERVER: string \| null =/g)?.length, 1);
  assert.equal(site.libraryServer(root), LIBRARY_SERVER);
  assert.ok(site.reachableModules(root).includes('build/src/library-server.js'));
  for (const name of site.PAGES) assert.equal(site.pageText(root, name), site.pageText(root, name, undefined, LIBRARY_SERVER !== null), name);
  // Only the main page's note changes, in its last paragraph.
  const lines = (server: boolean) => site.pageText(root, 'index.html', true, server).split('\n');
  const [off, on] = [lines(false), lines(true)];
  assert.deepEqual(on.filter((line, k) => line !== off[k]).map((line) => line.trim()), [
    '<p>Submit to library, on the card of a profile you saved, builds the name from its six parts and sends the profile with its photo to the library. It asks for no address or name. If the profile has no photo yet, Submit to library first asks for that photo and checks it against the profile. Each profile is checked by hand before it is added.</p>',
  ]);
  assert.equal(on.length, off.length);
  for (const name of site.PAGES) if (name !== 'index.html') assert.equal(site.pageText(root, name, true, true), site.pageText(root, name, true, false), name);
  // A page that has lost the text stops the build.
  const dir = 'build/test-server-on-lost';
  await mkdir(`${dir}/web`, { recursive: true });
  await writeFile(`${dir}/web/index.html`, (await text('web/index.html')).replace('puts the photo in the file you send', 'puts the photo in the file'));
  assert.throws(() => site.pageText(dir, 'index.html', true, true), /web\/index\.html does not hold this exactly once/);
  await rm(dir, { recursive: true, force: true });
});

// ---- WR-20, WR-21: saving, and the size beside Export.

test('WR-20: a download carries the same bytes as the file the command line writes', async () => {
  const mesh = buildStrip();
  const validation = validate(mesh, { selfIntersection: checkSelfIntersection });
  for (const format of ['3mf', 'stl'] as const) {
    const sink = new MemorySink();
    await exportMesh(mesh, validation, format, STRIP_JOB, async () => sink);
    // The page joins the parts the worker hands back into one download.
    const joined = new Uint8Array(sink.parts().reduce((s, p) => s + p.length, 0));
    let o = 0;
    for (const p of sink.parts()) {
      joined.set(p, o);
      o += p.length;
    }
    assert.deepEqual(joined, sink.bytes());
    const run = spawnSync(process.execPath, ['build/src/cli/lithophun.js', 'strip', '--format', format, '--out', 'build/test-strip'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const written = new Uint8Array(await readFile(`build/test-strip/${STRIP_JOB}.${format}`));
    assert.deepEqual(written, sink.bytes(), `${format}: the download and the command line's file differ`);
  }
});

// ---- WR-22, WA-12: each STL normal from its points as the file holds them.

/**
 * WA-12: each triangle's normal, worked out again from the file's own points as WR-22 says: the points as 32-bit
 * floats, read exactly; the normal (b − a) × (c − a) divided by its length, with addition, subtraction,
 * multiplication, division and square root only; then compared with the file's, bit for bit. Returns the count.
 */
function normalsAsWr22(stl: Uint8Array, name: string): number {
  const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
  const count = view.getUint32(80, true);
  assert.equal(stl.length, 84 + 50 * count, `${name}: its size`);
  const want = new DataView(new ArrayBuffer(12));
  for (let t = 0, o = 84; t < count; t++, o += 50) {
    const f = (k: number) => view.getFloat32(o + 12 + 4 * k, true);
    const ax = f(0), ay = f(1), az = f(2), bx = f(3), by = f(4), bz = f(5), cx = f(6), cy = f(7), cz = f(8);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len > 0) {
      nx /= len;
      ny /= len;
      nz /= len;
    }
    want.setFloat32(0, nx, true);
    want.setFloat32(4, ny, true);
    want.setFloat32(8, nz, true);
    for (let k = 0; k < 12; k += 4) {
      if (view.getUint32(o + k, true) !== want.getUint32(k, true)) assert.fail(`${name}: triangle ${t}'s normal is not the one WR-22 gives from its points`);
    }
  }
  return count;
}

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

/** Here only the STL's bytes matter: the validator is covered elsewhere, and its pass is what lets the writer run. */
const passed = { pass: true, checks: [], failed: null } satisfies Validation;

test('WA-12, WR-22: in an STL of each shape and strip, each triangle\'s normal is the one WR-22 gives from its points as the file holds them, bit for bit', { timeout: 600000 }, async () => {
  const pic = photo(96, 64);
  const stlOf = async (mesh: Mesh, job: string) => {
    const sink = new MemorySink();
    await exportMesh(mesh, passed, 'stl', job, async () => sink);
    return sink.bytes();
  };
  const counts: Record<string, number> = {};
  const cylinder = await buildCylinder(pic, { pitch: 0.5 });
  counts.cylinder = normalsAsWr22(await stlOf(cylinder.mesh, 'wa12-cylinder'), 'the cylinder with its fitter');
  const bare = await buildCylinder(pic, { pitch: 0.6, fitter: false });
  counts['cylinder without fitter'] = normalsAsWr22(await stlOf(bare.mesh, 'wa12-cylinder-bare'), 'the cylinder without its fitter');
  const shade = await buildNightlight(pic, { pitch: 0.5 });
  counts.nightlight = normalsAsWr22(await stlOf(shade.mesh, 'wa12-nightlight'), 'the nightlight shade');
  const dome = buildDome(photo(80, 80), { pitch: 0.8 });
  counts.dome = normalsAsWr22(await stlOf(dome.mesh, 'wa12-dome'), 'the dome');
  counts.strip = normalsAsWr22(await stlOf(buildStrip(), STRIP_JOB), 'the calibration strip');
  counts['colour strip'] = normalsAsWr22(await stlOf(buildColourStrip(), COLOUR_STRIP_JOB), 'the colour strip');
  // The colour panel's STL is a zip of four bodies (CO-70), each an STL of its own.
  const panel = buildColourPanel(colourPhoto(120, 80), { width: 60, pitch: 1 });
  const zipped = new MemorySink();
  await exportColourPanel(panel, panel.bodies.map(() => passed), 'stl-zip', 'wa12-colour', async () => zipped);
  const bodies = unzip(zipped.bytes());
  assert.equal(bodies.size, 4);
  for (const [name, body] of bodies) counts[`colour panel ${name}`] = normalsAsWr22(body, `the colour panel's ${name}`);
  for (const [name, count] of Object.entries(counts)) assert.ok(count > 0, `${name}: some triangles`);
});

test('WR-22: two meshes whose points round to the same 32-bit floats give byte-identical STLs', async () => {
  const dome = buildDome(photo(80, 80), { pitch: 0.8 });
  // Each coordinate moved halfway to its 32-bit float: a different 64-bit value, as another browser's arithmetic might
  // give, that rounds to the same point in the file.
  const moved = Float64Array.from(dome.mesh.positions, (x) => (x + Math.fround(x)) / 2);
  let changed = 0;
  moved.forEach((x, k) => {
    assert.equal(Math.fround(x), Math.fround(dome.mesh.positions[k]));
    if (x !== dome.mesh.positions[k]) changed++;
  });
  assert.ok(changed > dome.mesh.positions.length / 2, `${changed} of ${dome.mesh.positions.length} coordinates moved`);
  const write = async (mesh: Mesh) => {
    const sink = new MemorySink();
    await exportMesh(mesh, passed, 'stl', 'wr22', async () => sink);
    return sink.bytes();
  };
  assert.deepEqual(await write({ positions: moved, indices: dome.mesh.indices }), await write(dome.mesh));
});

/** A colourful photo, so that each of the colour panel's bodies carries some of it. */
function colourPhoto(width: number, height: number): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data.set([Math.round(127.5 + 127.5 * Math.sin(x / 9)), Math.round(127.5 + 127.5 * Math.cos(y / 7)), Math.round(127.5 + 127.5 * Math.sin((x + y) / 11)), 255], 4 * (y * width + x));
    }
  }
  return { width, height, data };
}

function photo(width: number, height: number): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const r = Math.hypot(x - width / 2, y - height / 2) / (0.48 * Math.min(width, height));
      const v = r > 1 ? 0 : Math.round(128 + 90 * Math.sin(x / 5) * Math.cos(y / 7));
      data.set([v, v, v, 255], 4 * (y * width + x));
    }
  }
  return { width, height, data };
}

test('WA-09, WR-21: the size shown beside Export is exact for STL, and within 25% of the written 3MF', async () => {
  const shapes: [string, () => Promise<{ mesh: Mesh; triangles: number }>][] = [
    ['cylinder', () => buildCylinder(photo(160, 120), {})],
    ['nightlight', () => buildNightlight(photo(120, 160), {})],
    ['dome', async () => buildDome(photo(128, 128), {})],
  ];
  for (const [shape, build] of shapes) {
    const model = await build();
    const job = `test-${shape}`;
    const estimate = await estimate3mfBytes(model.mesh, exportMetadata(job));
    // This test is about sizes; the slow self-intersection check is the other tests' business.
    const validation: Validation = { pass: true, checks: [], failed: null };
    const threemf = new MemorySink();
    const written3mf = await exportMesh(model.mesh, validation, '3mf', job, async () => threemf);
    const stl = new MemorySink();
    const writtenStl = await exportMesh(model.mesh, validation, 'stl', job, async () => stl);
    assert.equal(stlBytes(model.triangles), writtenStl, `${shape}: STL`);
    const error = Math.abs(estimate.bytes - written3mf) / written3mf;
    assert.ok(error <= 0.25, `${shape}: estimate ${estimate.bytes}, written ${written3mf}`);
    // A sampled estimate in practice lands within a few per cent.
    assert.ok(estimate.exact ? estimate.bytes === written3mf : error < 0.05, `${shape}: ${(100 * error).toFixed(2)}% off`);
  }
  // A small mesh is measured, not estimated.
  const strip = buildStrip();
  const small = await estimate3mfBytes(strip, exportMetadata(STRIP_JOB));
  const sink = new MemorySink();
  assert.equal(small.exact, true);
  assert.equal(small.bytes, await exportMesh(strip, validate(strip, { selfIntersection: checkSelfIntersection }), '3mf', STRIP_JOB, async () => sink));
});

// ---- WR-30 to WR-32: size limits.

/** The largest pitch, in 0.001 mm steps, at which the default cylinder has more than `level` triangles. */
function pitchJustOver(level: number): number {
  let p = 0.05;
  while (gridSize(CYLINDER_DEFAULTS.diameter, CYLINDER_DEFAULTS.height, Math.round(p * 1000 + 1) / 1000).triangles > level) p = Math.round(p * 1000 + 1) / 1000;
  return p;
}

test('WR-30, WR-31, WA-03: each class refuses over its level, offers the smallest pitch under it, and the offered pitch builds', () => {
  assert.equal(deviceClass(true), 'phone or tablet');
  assert.equal(deviceClass(false), 'desktop');
  // WR-31 v1.2: a phone or tablet refuses over 7,500,000, as WR-41's checks of 10 and 11 December 2026 gave; every
  // class warns over 1,000,000. WR-31 v1.1: a desktop refuses over 20,000,000.
  assert.deepEqual({ ...DEVICE_LIMITS['phone or tablet'] }, { warn: 1_000_000, refuse: 7_500_000, device: 'phone or tablet' });
  assert.deepEqual({ ...DEVICE_LIMITS.desktop }, { warn: 1_000_000, refuse: 20_000_000, device: 'desktop' });
  for (const device of ['phone or tablet', 'desktop'] as const) {
    const limits = DEVICE_LIMITS[device];
    const pitch = pitchJustOver(limits.refuse);
    const over = gridSize(CYLINDER_DEFAULTS.diameter, CYLINDER_DEFAULTS.height, pitch).triangles;
    // One 0.001 mm step moves the count by up to 2.5% at these pitches.
    assert.ok(over > limits.refuse && over < limits.refuse * 1.05, `${device}: ${over} triangles`);
    let refusal: unknown;
    try {
      checkSettings({ ...CYLINDER_DEFAULTS, pitch, limits }, 1);
    } catch (error) {
      refusal = error;
    }
    assert.ok(refusal instanceof PitchRefusal, `${device}: not refused with an offer`);
    assert.equal(refusal.rule, 'WR-31');
    assert.match(refusal.message, new RegExp(`over ${limits.refuse.toLocaleString('en-US')}, the limit on a ${device}; a pitch of ${refusal.pitch} mm brings it to`));
    // The offered pitch builds: under the level, and the smallest such pitch in 0.001 mm steps.
    const offered = checkSettings({ ...CYLINDER_DEFAULTS, pitch: refusal.pitch, limits }, 1);
    assert.ok(offered.warnings.every((w) => !w.startsWith('WR-31: ') || w.includes(' is over 1,000,000; ')), `${device}: only the warning level's warning`);
    assert.ok(gridSize(CYLINDER_DEFAULTS.diameter, CYLINDER_DEFAULTS.height, refusal.pitch).triangles <= limits.refuse);
    assert.ok(gridSize(CYLINDER_DEFAULTS.diameter, CYLINDER_DEFAULTS.height, Math.round(refusal.pitch * 1000 - 1) / 1000).triangles > limits.refuse);
  }
  // The command line keeps slice 1's C-36 and C-37, word for word, with WR-33's budget of 20,000,000.
  assert.deepEqual({ ...SLICE1_LIMITS }, { warn: 1_000_000, refuse: 20_000_000 });
  assert.throws(() => checkSettings({ ...CYLINDER_DEFAULTS, pitch: pitchJustOver(20_000_000) }, 1), (e: unknown) => e instanceof Refusal && !(e instanceof PitchRefusal) && /^C-37: [\d,]+ triangles is over the budget of 20,000,000$/.test(e.message));
  assert.ok(checkSettings({ ...CYLINDER_DEFAULTS, pitch: pitchJustOver(10_000_000) }, 1).warnings.some((w) => w.startsWith('C-36: ')), 'just over the earlier 10,000,000: built, with C-36\'s warning');
  assert.deepEqual(checkSettings({ ...CYLINDER_DEFAULTS }, 1).warnings.filter((w) => w.startsWith('C-36')), ['C-36: 1,515,942 triangles is over 1,000,000; a pitch of 0.247 mm brings it under']);
});

test('WA-10, WR-31, WR-33: the Moon dome at 0.095 mm is refused on a desktop and by the Node command, each naming 20,000,000; at 0.1 mm neither refuses; a phone or tablet refuses both', () => {
  const moon = { ...DOME_DEFAULTS, ...bodyPreset('moon')!.settings };
  const refusalAt = (pitch: number, limits?: typeof DEVICE_LIMITS.desktop): Refusal | null => {
    try {
      checkDome({ ...moon, pitch, ...(limits ? { limits } : {}) });
      return null;
    } catch (error) {
      if (error instanceof Refusal) return error;
      throw error;
    }
  };
  const page = refusalAt(0.095, DEVICE_LIMITS.desktop);
  assert.ok(page instanceof PitchRefusal);
  assert.equal(page.message, 'WR-31: 21,734,768 triangles is over 20,000,000, the limit on a desktop; a pitch of 0.1 mm brings it to 20,000,000 or fewer');
  assert.equal(page.pitch, 0.1);
  const command = refusalAt(0.095);
  assert.ok(command && !(command instanceof PitchRefusal));
  assert.equal(command.message, 'C-37: 21,734,768 triangles is over the budget of 20,000,000');
  // At 0.1 mm, 19,667,936 triangles: neither refuses; each warns at its warning level, 1,000,000 as before.
  assert.equal(refusalAt(0.1, DEVICE_LIMITS.desktop), null);
  assert.equal(refusalAt(0.1), null);
  assert.deepEqual(checkDome({ ...moon, pitch: 0.1, limits: DEVICE_LIMITS.desktop }).warnings.filter((w) => w.startsWith('WR-31: ')), ['WR-31: 19,667,936 triangles is over 1,000,000; a pitch of 0.492 mm brings it under']);
  assert.deepEqual(checkDome({ ...moon, pitch: 0.1 }).warnings.filter((w) => w.startsWith('C-36: ')), ['C-36: 19,667,936 triangles is over 1,000,000; a pitch of 0.492 mm brings it under']);
  // WA-11's figure: the binary STL of that job, 50 bytes a triangle after an 84-byte header.
  assert.equal(stlBytes(19_667_936), 983_396_884);
  // WA-10 v1.2: a phone or tablet's levels refuse both, over 7,500,000, each offering a coarser pitch.
  for (const [pitch, count] of [[0.095, '21,734,768'], [0.1, '19,667,936']] as const) {
    const phone = refusalAt(pitch, DEVICE_LIMITS['phone or tablet']);
    assert.ok(phone instanceof PitchRefusal, `${pitch} mm`);
    assert.equal(phone.message, `WR-31: ${count} triangles is over 7,500,000, the limit on a phone or tablet; a pitch of ${phone.pitch} mm brings it to 7,500,000 or fewer`);
    assert.ok(phone.pitch > 0.1, `${pitch} mm: the offer is coarser`);
    assert.equal(refusalAt(phone.pitch, DEVICE_LIMITS['phone or tablet']), null, `${pitch} mm: the offered pitch is not refused`);
  }
  // The Node command itself says the refusal, without the rule's ID (RC-02), and writes nothing.
  const p = bodyPreset('moon')!;
  const run = spawnSync(process.execPath, ['build/src/cli/lithophun.js', 'dome', `inputs/${p.input}/${p.file}`, '--kind', 'map', '--facing', String(p.settings.facingAngle), '--tilt', String(p.settings.faceTilt), '--turn', String(p.settings.photoTurn), '--pitch', '0.095', '--out', 'build/test-wa10'], { encoding: 'utf8' });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.ok(run.stdout.includes('Refused. 21,734,768 triangles is over the budget of 20,000,000. No file was written.'), run.stdout);
});

test('WR-32: running out of memory is told apart from other failures', () => {
  for (const message of ['RangeError: Array buffer allocation failed', 'RangeError: Invalid typed array length: 4294967296', 'Aborted(OOM)', 'std::bad_alloc', 'Cannot enlarge memory arrays']) {
    assert.ok(outOfMemory(new Error(message)), message);
  }
  assert.ok(outOfMemory(new RangeError('Array buffer allocation failed (test hook, WA-04)')));
  for (const message of ['RangeError: Maximum call stack size exceeded', 'C-37: too many triangles', 'TypeError: x is undefined']) assert.ok(!outOfMemory(new Error(message)), message);
  // A trap inside the kernel counts by the kernel's memory, not by its message (fixed job 1024 trapped on a table index).
  for (const message of ['memory access out of bounds', 'table index is out of bounds']) {
    const trap = new WebAssembly.RuntimeError(message);
    assert.ok(!outOfMemory(trap), message);
    assert.ok(kernelOutOfMemory(trap, 3.9 * 2 ** 30), `${message}, 3.9 GB in use`);
    assert.ok(kernelOutOfMemory(trap, KERNEL_MEMORY_MAX / 2 + 65536), `${message}, just past half the ceiling`);
    assert.ok(!kernelOutOfMemory(trap, KERNEL_MEMORY_MAX / 2), `${message}, half the ceiling`);
    assert.ok(!kernelOutOfMemory(trap, 900 * 2 ** 20), `${message}, 900 MB in use`);
  }
  assert.ok(!kernelOutOfMemory(new Error('table index is out of bounds'), 3.9 * 2 ** 30), 'only a WebAssembly trap');
  assert.ok(outOfMemory(new KernelOutOfMemory('the parts kernel ran out of memory, with 3.90 GB of its 4 GB in use (RuntimeError: table index is out of bounds)')));
});

test('WA-04: the export hook runs out of memory on the first write, even for a file written in one piece, after passing that piece on', async () => {
  const fail = (): never => {
    throw new RangeError('Array buffer allocation failed (test hook, WA-04)');
  };
  const mesh = buildStrip();
  const validation = validate(mesh, { selfIntersection: checkSelfIntersection });
  for (const format of ['3mf', 'stl'] as const) {
    // The strip's files are a few kilobytes: one piece each.
    const whole = new MemorySink();
    await exportMesh(mesh, validation, format, STRIP_JOB, async () => whole);
    assert.equal(whole.parts().length, 1, `${format}: written in one piece`);
    const inner = new MemorySink();
    let writes = 0;
    const counted: ByteSink = { write: async (c) => { writes++; await inner.write(c); }, close: () => inner.close() };
    await assert.rejects(exportMesh(mesh, validation, format, STRIP_JOB, async () => failingSink(counted, fail)), (e: unknown) => outOfMemory(e), `${format}: the export fails, as out of memory`);
    assert.equal(writes, 1, `${format}: on its first write`);
    assert.deepEqual(inner.bytes(), whole.bytes(), `${format}: that piece was passed on, so the file it opened is partly written`);
    assert.ok(!inner.closed, `${format}: and never closed`);
  }
  // The page's worker uses it for ?test=oom-export.
  const worker = await text('web/worker.ts');
  assert.ok(worker.includes("return testHook === 'oom-export' ? failingSink(sink, testOutOfMemory) : sink;"));
});

// ---- WR-40, WR-41: the device check.

test('WR-40: the device check builds each shape at its defaults, then at about 0.5, 1, 2, 4 and 8 million triangles, and on a desktop also about 16 and 20 million', () => {
  assert.deepEqual(checkTargets('phone or tablet'), [500_000, 1_000_000, 2_000_000, 4_000_000, 8_000_000]);
  assert.deepEqual(checkTargets('desktop'), [500_000, 1_000_000, 2_000_000, 4_000_000, 8_000_000, 16_000_000, 20_000_000]);
  for (const device of ['phone or tablet', 'desktop'] as const) {
    const plan = checkPlan(device);
    assert.deepEqual([...new Set(plan.map((j) => j.shape))], ['cylinder', 'nightlight', 'dome', 'colour']);
    for (const shape of ['cylinder', 'nightlight', 'dome', 'colour'] as const) {
      const jobs = plan.filter((j) => j.shape === shape);
      assert.equal(jobs[0].label, 'defaults');
      for (const [k, job] of jobs.slice(1).entries()) {
        const target = checkTargets(device)[k];
        assert.ok(job.pitch >= 0.05 && job.pitch <= 2.5);
        assert.equal(job.expected, trianglesAt(shape, job.pitch));
        // Within 10% of the target, unless C-07's finest pitch cannot reach it.
        assert.ok(Math.abs(job.expected - target) <= 0.1 * target || job.pitch === 0.05, `${device}, ${shape} ${job.label}: ${job.expected}`);
      }
    }
    // The nightlight shade reaches only about 3.9 million at 0.05 mm, so its larger jobs are left out.
    assert.equal(plan.filter((j) => j.shape === 'nightlight').length, 5);
    // CO-73: the colour panel, its defaults (883,998 triangles with the check's square photo) and every size.
    assert.equal(plan.find((j) => j.shape === 'colour')?.expected, 883_998);
    plan.forEach((job, k) => assert.equal(job.index, k));
  }
  // A phone or tablet: as before, 23 jobs. A desktop: the cylinder, the dome and the colour panel each add their
  // about 16 and 20 million jobs, 29 in all. Each 20 million job is at the pitch nearest it; the dome's comes out a
  // little over 20,000,000. The check itself has no limit.
  assert.equal(checkPlan('phone or tablet').length, 23);
  const desktop = checkPlan('desktop');
  assert.equal(desktop.length, 29);
  assert.deepEqual(desktop.filter((j) => j.label === 'about 20 million').map((j) => [j.shape, j.pitch, j.expected]), [['cylinder', 0.055, 19_970_900], ['dome', 0.099, 20_058_688], ['colour', 0.084, 19_868_238]]);
  assert.deepEqual(desktop.filter((j) => j.label === 'about 16 million').map((j) => j.shape), ['cylinder', 'dome', 'colour']);
  // The page plans for its own class of device and gives that class's levels, which WR-31 v1.2 settles for every class:
  // no class waits for this check any more.
  return text('web/check.ts').then((page) => {
    assert.ok(page.includes('const plan = checkPlan(device);'));
    assert.ok(page.includes('Its levels on the main page: warn over ${levels.warn.toLocaleString'), 'the levels, in the same words for each class');
    assert.ok(!page.includes('until this check sets them'), 'no class waits for this check');
  });
});

test('WR-40, WA-05: a shape stops at its first failure, and a reload records the interrupted job as failed and goes on', () => {
  const plan = checkPlan('desktop');
  const state = startState('a browser', 'desktop', new Date('2026-12-06T12:00:00Z'));
  const ok = { ok: true, error: null, triangles: 1000, buildMs: 1, checkMs: 1, export3mfMs: 1, exportStlMs: 1, bytes3mf: 10, bytesStl: 20 };
  assert.equal(nextJob(plan, state)?.index, 0);
  state.done.push({ index: 0, ...ok }, { index: 1, ...ok });
  assert.equal(nextJob(plan, state)?.index, 2);
  // The tab is killed during job 2 and reloaded.
  state.running = 2;
  assert.equal(resumeAfterReload(state), true);
  assert.equal(state.running, null);
  assert.deepEqual(state.done[2].ok, false);
  assert.match(String(state.done[2].error), /reloaded/);
  // The cylinder stopped at its failure; the check goes on with the nightlight shade.
  const next = nextJob(plan, state);
  assert.equal(next?.shape, 'nightlight');
  assert.equal(next?.label, 'defaults');
  assert.equal(resumeAfterReload(state), false);
  const report = checkReport(plan, state);
  assert.match(report, /Browser: a browser/);
  assert.match(report, /Device class: desktop/);
  assert.match(report, /cylinder\tabout 1 million\t0\.246\t/);
  assert.match(report, /FAILED: the tab was reloaded or closed during this job/);
  assert.match(report, /Not finished: next is nightlight, defaults\./);
  // Finished once every shape has run or stopped.
  for (const job of plan) if (!state.done.some((d) => d.index === job.index) && job.shape !== 'cylinder') state.done.push({ index: job.index, ...ok });
  assert.equal(nextJob(plan, state), null);
  assert.match(checkReport(plan, state), /Finished\./);
});

test('WR-41 v1.2: the device check records no peak memory: no heap column, no sentence on it, and the worker reads none', async () => {
  const plan = checkPlan('phone or tablet');
  const state = startState('a browser', 'phone or tablet', new Date('2026-12-11T12:00:00Z'));
  state.done.push({ index: 0, ok: true, error: null, triangles: 1_227_590, buildMs: 500, checkMs: 8_700, export3mfMs: 7_500, exportStlMs: 100, bytes3mf: 12_628_905, bytesStl: 61_379_584 });
  const lines = checkReport(plan, state).split('\n');
  assert.deepEqual(lines.slice(0, 8), [
    'Lithophun device check',
    'Browser: a browser',
    'Device class: phone or tablet',
    'Started: 2026-12-11T12:00:00.000Z',
    'Times in seconds.',
    '',
    'shape\tjob\tpitch mm\ttriangles\tresult\tbuild\tcheck\t3MF\tSTL\t3MF bytes\tSTL bytes',
    'cylinder\tdefaults\t0.200\t1,227,590\tok\t0.5\t8.7\t7.5\t0.1\t12,628,905\t61,379,584',
  ]);
  assert.ok(!/heap/i.test(lines.join('\n')), 'the report names no heap');
  const worker = await text('web/worker.ts');
  assert.ok(!/performance\.memory|usedJSHeapSize|heapBytes/.test(worker), 'the worker reads no heap size');
});

test('WR-40: a check saved by the page before v1.1, whose jobs the earlier plan numbered, is not resumed', () => {
  const map = new Map<string, string>();
  const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
  const earlier = { version: 1, started: '2026-12-06T12:00:00.000Z', browser: 'a browser', device: 'desktop', done: [{ index: 6 }], running: 7 };
  map.set('lithophun.devicecheck.v1', JSON.stringify(earlier));
  assert.equal(CHECK_KEY, 'lithophun.devicecheck.v2');
  assert.equal(loadCheck(store), null, 'the earlier key is not read');
  map.set(CHECK_KEY, JSON.stringify(earlier));
  assert.equal(loadCheck(store), null, 'nor a state of the earlier version under the new key');
  const state = startState('a browser', 'desktop', new Date('2026-12-08T12:00:00Z'));
  saveCheck(store, state);
  assert.deepEqual(loadCheck(store), state);
  assert.equal(state.version, 2);
});

// ---- WR-72: the licences.

test('WR-72, WA-08, DM-83, DM-90: the Licences page shows the project\'s licence, the kernel\'s Apache-2.0 licence and notices, and each preset map\'s credit, source page, licence and processing', async () => {
  const page = site.licencesHtml(root);
  const licence = await text('node_modules/manifold-3d/LICENSE');
  const escaped = licence.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  assert.ok(page.includes(escaped), 'the kernel\'s LICENSE file, whole');
  assert.match(licence, /Apache License\s+Version 2\.0, January 2004/);
  assert.match(page, /manifold-3d version 3\.2\.1/);
  assert.match(page, /The package has no NOTICE file\./);
  assert.match(page, /Clipper2 library, which is licensed under the Boost Software License, Version 1\.0/);
  // SR-40 to SR-42: the project's own licence first, its LICENSE a copy of the kernel's, with SR-41's NOTICE.
  const projectLicence = await text('LICENSE');
  assert.equal(projectLicence, licence, 'LICENSE is the stored manifold-3d package\'s LICENSE file, byte for byte');
  assert.equal(createHash('sha256').update(await readFile('LICENSE')).digest('hex'), 'c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4');
  assert.equal((await readFile('LICENSE')).length, 11357);
  const own = page.slice(page.indexOf('<section id="project-licence">'), page.indexOf('<section id="kernel-licence">'));
  assert.ok(page.indexOf('<section id="project-licence">') < page.indexOf('<section id="kernel-licence">'), 'the project\'s licence comes first');
  assert.ok(own.includes(`<p>Lithophun is licensed under the Apache License, version 2.0.</p>\n<p>Copyright 2026 The Lithophun Authors</p>\n<pre class="licence">${escaped}</pre>`), 'SR-42\'s line, SR-41\'s copyright line, then SR-40\'s text');
  assert.ok(!/not been chosen/.test(page), 'no note that the licence is not chosen');
  assert.equal(await text('NOTICE'), [
    'Lithophun',
    'Copyright 2026 The Lithophun Authors',
    '',
    'This product includes manifold-3d 3.2.1 (Apache License 2.0), with Clipper2 (Boost Software License 1.0) inside its WebAssembly.',
    // SR-41 v1.3: in American spelling (SR-46).
    'The preset maps under inputs/ are not covered by this project\'s license. Each map\'s credit and terms are in its SOURCE.txt and on the Licenses page.',
    // AT-38 (Auto tone v1.1): the face finder's cascade, with its copyright line and license.
    'Auto tone\'s face finder uses pico\'s trained face cascade, input F1 (inputs/F1/facefinder, shipped as facefinder.bin), Copyright (c) 2013 Nenad Markus, under the MIT License. Its text is in inputs/F1/LICENSE and on the Licenses page.',
    // LB-51: the library's line, at the end.
    'The filament profiles and photos under library/ were given to the public domain (CC0 1.0) by those who sent them in.',
    '',
  ].join('\n'));
  assert.ok(!page.includes('<!-- KERNEL-') && !page.includes('<!-- PROJECT-'), 'every mark filled in');
  // SR-42: above the maps, that they are not covered by the project's licence and each carries its own terms.
  const terms = page.indexOf('<section id="map-terms">');
  assert.ok(terms >= 0 && terms < page.indexOf('<section id="moon-map">'), 'the maps\' note comes before the maps');
  assert.match(page.slice(terms, page.indexOf('</section>', terms)), /are not covered by Lithophun's license\. Each carries its own terms, given with it\./);
  // SR-43: no logo on any page, and no preset called official. The only images on any page are the gallery's pictures
  // (WR-82), each a placeholder drawn for the site (WR-83, below).
  for (const name of ['index.html', 'check.html', 'gallery.html', 'about.html', 'licenses.html', '404.html']) {
    const html = site.pageText(root, name);
    assert.equal([...html.matchAll(/<(?:img|svg)\b/gi)].length, name === 'gallery.html' ? site.galleryPictures(root).length : 0, `${name}: no image but the gallery's, so no logo`);
    assert.ok(!/official/i.test(html), `${name}: nothing called official`);
  }
  // DM-83: the Moon preset's map, public domain, with its credit, its source page and DM-82's processing.
  const section = (id: string) => {
    const at = page.indexOf(`<section id="${id}">`);
    assert.ok(at >= 0, `the section ${id}`);
    return page.slice(at, page.indexOf('</section>', at));
  };
  const moon = section('moon-map');
  assert.ok(moon.includes(`${bodyPreset('moon')!.credit}.`), 'the credit');
  assert.match(moon, /The map is in the public domain\./);
  assert.match(moon, /Its source page is https:\/\/svs\.gsfc\.nasa\.gov\/4720\./);
  assert.match(moon, /Each pixel's CIE L\*, from its luminance, was mapped along a straight line that takes L\* 50 to 15 and L\* 91 to 97, the map's 1st and 99th percentiles weighted by area, and clamped to 0 to 100\./);
  assert.match(moon, /The result is a 2048 × 1024, 8-bit grayscale PNG\./);
  // DM-90: the ten maps of DM-88, after DM-89's seven steps. Each has its credit line, and the source page and licence
  // its SOURCE.txt gives, with its own turn, its gaps filled, if any, and its stretch.
  const planets = page.slice(page.indexOf('<section id="planet-maps">'));
  for (const step of [
    /8-bit maps were decoded as sRGB, and the Enceladus map's floating-point values were taken as they are, divided by their 99\.5th percentile/,
    /leaving out the source's pixels with no data\. A cell less than half covered by data counts as having no data\./,
    /Maps centered on 180° were turned half round\. Jupiter's map, whose longitudes its source does not give, was turned so that the Great Red Spot lies at the center column\./,
    /blended over the gap's edge by a Gaussian blur of σ 8 pixels, on the gap's side only/,
    /from the map's own 1st and 99th percentiles, weighted by area, to 15 and 97/,
    /sRGB encoding, rounded to 8 bits/,
  ]) assert.match(planets, step);
  for (const p of BODY_PRESETS.filter((b) => b.id !== 'moon')) {
    const entry = section(`map-${p.id}`);
    const source = await text(`inputs/${p.input}/SOURCE.txt`);
    const sourcePage = /Source page: (\S+)/.exec(source)![1];
    const licenceLine = /^License: (.+)$/m.exec(source)![1].trim().replace(/\.$/, '');
    const percentiles = /percentiles\s+\(([\d.]+) and ([\d.]+)\)/.exec(source)!;
    assert.ok(entry.includes(`<h3>${p.name}: ${p.file}</h3>`), `${p.name}: its heading`);
    assert.ok(entry.includes(`<p>${p.credit}.</p>`), `${p.name}: its credit`);
    assert.ok(entry.includes(`License: ${licenceLine}.`), `${p.name}: its license, ${licenceLine}`);
    assert.ok(entry.includes(`Source page: ${sourcePage}.`), `${p.name}: its source page, ${sourcePage}`);
    assert.ok(entry.includes(`lightness stretched from L* ${percentiles[1]} and ${percentiles[2]}.`), `${p.name}: its stretch`);
    const turned = /turned\s+(none|half round|\d+ columns)/.exec(source)![1];
    assert.ok(entry.includes(turned === 'none' ? 'not turned, being centered on 0° already' : `turned ${turned}`), `${p.name}: its turn`);
    const gap = /([\d.]+)% of the globe had no data and was filled with the mean L\* ([\d.]+)/.exec(source);
    if (gap) assert.ok(entry.includes(`${gap[1]}% of the globe had no data`) && entry.includes(`took the mean L* ${gap[2]}`), `${p.name}: its gaps`);
    else assert.ok(/no no-data cells/.test(source) && entry.includes('no cells without data'), `${p.name}: no gaps`);
  }
  const index = site.pageText(root, 'index.html');
  assert.match(index, /<a href="licenses\.html">Licenses<\/a>/);
  assert.match(index, /<a href="check\.html">Device check<\/a>/);
});

test('SR-44: the Earth and Jupiter maps\' License lines, in their SOURCE.txt and on the Licenses page', async () => {
  // SR-44 v1.3: "License:", and "license", in American spelling (SR-46).
  const lines = {
    D2: "License: NASA's Images and Media Usage Guidelines (https://www.nasa.gov/nasa-brand-center/images-and-media/, revised 27 October 2026). NASA content is generally not subject to copyright in the United States. It may be used without permission in a factual way that does not imply NASA's endorsement, with NASA acknowledged as the source and without NASA's logos. Not covered by this project's license.",
    D4: "License: NASA's Images and Media Usage Guidelines, as for the Earth map, and the JPL Image Use Policy (https://www.jpl.nasa.gov/jpl-image-use-policy): usable for any purpose without prior permission, with the credit line, without implied endorsement and without logos. Not covered by this project's license.",
  };
  const page = site.licencesHtml(root);
  for (const [input, line] of Object.entries(lines)) {
    const source = await text(`inputs/${input}/SOURCE.txt`);
    assert.equal(/^License: .+$/m.exec(source)![0], line, `${input}'s SOURCE.txt`);
    assert.ok(page.includes(`<p>${line} Source page:`), `${input} on the Licenses page`);
  }
});

// ---- WR-73 to WR-75: the About page and the site's address.

test('WA-13, WR-73, WR-74: the foot reads Gallery, About, Device check, Licenses; the About page has WR-73\'s text, with its two given addresses as plain links that send no referrer, and loads nothing from another site', () => {
  const index = site.pageText(root, 'index.html');
  const foot = index.slice(index.indexOf('<footer class="foot">'), index.indexOf('</footer>'));
  assert.deepEqual([...foot.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]), [['gallery.html', 'Gallery'], ['about.html', 'About'], ['check.html', 'Device check'], ['licenses.html', 'Licenses']]);
  const about = site.pageText(root, 'about.html');
  // Styled like the Licenses page: its style sheet and body, a heading, and a link back to the main page.
  assert.match(about, /<link rel="stylesheet" href="style\.css">/);
  assert.match(about, /<body class="page">\n<h1>About Lithophun<\/h1>\n<p><a href="\.\/">Back to Lithophun<\/a><\/p>/);
  assert.match(about, /<title>About Lithophun<\/title>/);
  // Under the heading, WR-73's five paragraphs in order, then its last line, whose last two words link to the Licenses page.
  const section = about.slice(about.indexOf('<section id="about">'), about.indexOf('</section>'));
  assert.deepEqual([...section.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => m[1]), [
    'Lithophun turns a photo into a lithophane you can 3D print: a picture in the plastic that shows when light shines through it. It makes a cylinder lamp, a nightlight shade and a dome light, and saves each as a 3MF or STL file for your slicer, with a printing guide.',
    'It is free and runs entirely in your browser. Your photos never leave your device, unless you send a filament profile and the photo of its calibration strip to the Lithophun library.',
    'A color panel, printed in four filaments, is coming soon.',
    // WR-74: both addresses given on 11 December 2026, each ending its sentence in its link.
    'Lithophun is open source, under the Apache License 2.0. Its source code, with a Docker setup for running the site and its command-line tool on your own computer, is <a href="https://github.com/faradayberry/lithophun" rel="noreferrer" referrerpolicy="no-referrer">on GitHub</a>.',
    'If Lithophun is useful to you, you can support it: <a href="https://ko-fi.com/barryfaraday" rel="noreferrer" referrerpolicy="no-referrer">Buy me a coffee</a>.',
    'Licenses for the software and maps it includes are on the <a href="licenses.html">Licenses page</a>.',
  ]);
  assert.ok(!about.includes('link coming soon'));
  // WR-12: nothing loaded from another site, and no script. The only links to another site are WR-74's two, plain
  // links that send no referrer; every other src and href is this site's.
  const outside = [...about.matchAll(/<a href="(https:[^"]+)" rel="noreferrer" referrerpolicy="no-referrer">/g)].map((m) => m[1]);
  assert.deepEqual(outside, [site.ABOUT_ADDRESSES.github, site.ABOUT_ADDRESSES.coffee]);
  for (const m of about.matchAll(/\s(?:src|href)="([^"]+)"/g)) {
    if (!outside.includes(m[1])) assert.ok(!/^([a-z]+:|\/\/|\/)/i.test(m[1]), `${m[1]} is this site's`);
  }
  assert.ok(!/\ssrc=|<script|<img|<iframe|<object|<embed/i.test(about), 'no script and nothing embedded');
  assert.match(about, /<meta name="referrer" content="no-referrer">/);
  // WR-74: each address is set in one place: the public source repository's web address, and the support page.
  assert.deepEqual({ ...site.ABOUT_ADDRESSES }, { github: 'https://github.com/faradayberry/lithophun', coffee: 'https://ko-fi.com/barryfaraday' });
  assert.equal(about, site.aboutHtml(root, site.ABOUT_ADDRESSES));
  assert.ok(site.PAGES.includes('about.html'));
  // Until given, each sentence said "link coming soon", with no link.
  const unset = site.aboutHtml(root, { github: null, coffee: null });
  assert.equal(unset.split('link coming soon').length - 1, 2);
  assert.ok(unset.includes('is on GitHub: link coming soon.</p>') && unset.includes('Buy me a coffee (link coming soon).</p>'));
});

test('WR-74: once given, each address ends its sentence in a plain link that sends no referrer, and only a full https address is taken', () => {
  const both = site.aboutHtml(root, { github: 'https://github.com/example/lithophun', coffee: 'https://www.buymeacoffee.com/example' });
  assert.ok(both.includes('on your own computer, is <a href="https://github.com/example/lithophun" rel="noreferrer" referrerpolicy="no-referrer">on GitHub</a>.</p>'));
  assert.ok(both.includes('you can support it: <a href="https://www.buymeacoffee.com/example" rel="noreferrer" referrerpolicy="no-referrer">Buy me a coffee</a>.</p>'));
  assert.ok(!both.includes('link coming soon'));
  assert.match(both, /<meta name="referrer" content="no-referrer">/);
  const one = site.aboutHtml(root, { github: null, coffee: 'https://www.buymeacoffee.com/example' });
  assert.ok(one.includes('is on GitHub: link coming soon.</p>'), 'the other keeps its "link coming soon"');
  for (const bad of ['http://github.com/example', 'github.com/example', 'https://example.com/a"b', 'https://example.com/<x>']) {
    assert.throws(() => site.aboutHtml(root, { github: bad, coffee: null }), /not a full https:\/\/ URL/, bad);
  }
});

test('WR-75: the read-me gives https://lithophun.com near its top, as the place to use Lithophun with nothing to install', async () => {
  const readme = await text('README.md');
  const at = readme.indexOf('https://lithophun.com');
  assert.ok(at > 0 && at < readme.indexOf('\n## '), 'before the read-me\'s first section');
  assert.match(readme, /^Use it at https:\/\/lithophun\.com, with nothing to install\.$/m);
});

// ---- WR-76, WR-77: the color panel and the color strip held back.

test('WA-14, WR-76: on the page the color panel and the color strip stay in their lists, grayed out under "Coming soon", and cannot be chosen', async () => {
  assert.equal(COLOR_HELD_BACK, true);
  const index = site.pageText(root, 'index.html');
  for (const [name, label] of [['shape', 'Color panel'], ['cal-kind', 'Color strip']] as const) {
    const item = `<label class="soon"><input type="radio" name="${name}" value="colour" disabled aria-label="${label}, coming soon" form="choices" autocomplete="off"><span>${label}</span><span class="soon-label" aria-hidden="true">Coming soon</span></label>`;
    assert.ok(index.includes(item), `${label}: disabled, so that no pointer, touch or key chooses it; named "${label}, coming soon"; "Coming soon" over it`);
  }
  // Grayed out, as a disabled choice is, with the label laid over its lower edge.
  const css = await text('web/style.css');
  assert.match(css, /^\.seg input:disabled \+ span \{ opacity: 0\.45;/m);
  assert.match(css, /^\.seg \.soon-label \{ position: absolute;/m);
  // Nothing that only they show: their sections and notes start hidden, the color strip's hint among them.
  for (const id of ['colour-settings', 'colour-filaments', 'tone-colour-note', 'cal-colour-strip', 'cal-colour-hint', 'format-colour-hint', 'model-match-hint']) {
    assert.match(index, new RegExp(`id="${id}"[^>]*\\shidden[\\s>]`), `${id} starts hidden`);
  }
  // The page's code: a project saved with the color panel opens nothing and says so, a color profile file is not
  // added, and a choice of either that the browser restored goes back to the cylinder or the white strip.
  const main = await text('web/main.ts');
  assert.ok(main.includes("if (COLOR_HELD_BACK && project.shape === 'colour') throw colorPanelSoon('WR-76');"));
  assert.ok((await text('src/saved-section.ts')).includes("if (this.heldBack && profile.kind === 'colour') throw colorPanelSoon('WR-76');"));
  assert.ok(main.includes("if (COLOR_HELD_BACK && choice('shape') === 'colour') setChoice('shape', 'cylinder');"));
  assert.ok((await text('web/calibration.ts')).includes('if (COLOR_HELD_BACK && colourChoice.checked)'));
  // As the page's project line says it: WR-76's sentence, and nothing changed.
  assert.equal(plain(`cats.lthp was not opened. ${colorPanelSoon('WR-76').message}. The current job is as it was.`), 'cats.lthp was not opened. The color panel is coming soon. The current job is as it was.');
  // WR-77: the device check still builds the color panel, naming it "color" (WR-78).
  assert.ok(!(await text('web/worker.ts')).includes('COLOR_HELD_BACK'));
  const plan = checkPlan('desktop');
  const state = startState('a browser', 'desktop', new Date('2026-12-11T12:00:00Z'));
  const colour = plan.find((j) => j.shape === 'colour')!;
  state.done.push({ index: colour.index, ok: true, error: null, triangles: colour.expected, buildMs: 1, checkMs: 1, export3mfMs: 1, exportStlMs: 1, bytes3mf: 1, bytesStl: 1 });
  const report = checkReport(plan, state);
  assert.match(report, /^color\tdefaults\t0\.400\t883,998\tok\t/m);
  assert.match(report, /^Largest that succeeded, color: 883,998 triangles$/m);
});

test('WA-14, WR-77: the Node command refuses the color panel, a project saved with it and the color strip, writing nothing; its help lists both as coming soon', { timeout: 600000 }, async () => {
  const out = 'build/test-wa14';
  await rm(out, { recursive: true, force: true });
  await rm('build/test-wa14-colour.lthp', { force: true });
  const cli = (...args: string[]) => {
    const run = spawnSync(process.execPath, ['build/src/cli/lithophun.js', ...args], { encoding: 'utf8' });
    return { status: run.status, text: run.stdout + run.stderr };
  };
  for (const [args, sentence] of [[['color', P1_PHOTO, '--out', out], 'The color panel is coming soon.'], [['color-strip', '--out', out], 'The color strip is coming soon.']] as const) {
    const run = cli(...args);
    assert.equal(run.status, 1, args[0]);
    assert.equal(run.text.trim(), `Refused. ${sentence} No file was written.`);
  }
  // A project saved with the color panel.
  const bytes = new Uint8Array(await readFile(P1_PHOTO));
  const image = decodePng(bytes, inflateSync);
  const settings: Record<string, unknown> = {};
  for (const f of SHAPE_FIELDS.colour) settings[f.key] = (COLOUR_PANEL_DEFAULTS as unknown as Record<string, unknown>)[f.key];
  const project: Project = {
    shape: 'colour',
    settings,
    tone: { tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1, curve: 'linear', polarity: 'positive', profile: GENERIC_WHITE },
    lighting: { lampInPlace: true, lampZ: null, socketShade: 30, backlight: true, level: 5, lampTemperature: 2700, filamentColour: '#ffffff' },
    format: '3mf',
    photo: { file: 'P1-bad-cats-27970984816-cropped-2025.png', bytes, width: image.width, height: image.height },
  };
  await mkdir('build', { recursive: true });
  await writeFile('build/test-wa14-colour.lthp', await projectBytes(project));
  const viaProject = cli('--project', 'build/test-wa14-colour.lthp', '--out', out);
  assert.equal(viaProject.status, 1);
  assert.equal(viaProject.text.trim(), 'Refused. The color panel is coming soon. No file was written.');
  assert.ok(!existsSync(out), 'no file was written');
  // The help lists both as coming soon, and neither among the commands it shows.
  const help = cli('--help').text;
  assert.match(help, /^Usage: node build\/src\/cli\/lithophun\.js <dome\|nightlight\|cylinder> <photo\.png> \[options\]$/m);
  assert.match(help, /^Coming soon: the color panel \(color\), printed flat in four filaments, and the color strip\n\(color-strip\), which measures a color filament for it\.$/m);
  assert.ok(!/lithophun\.js color|^Color panel,|--slot1/m.test(help), 'no color command or option is shown');
  // The British names are no commands at all (WR-78).
  for (const name of ['colour', 'colour-strip']) assert.match(cli(name, P1_PHOTO).text, /^Usage: /, name);
  // Each refusal is WR-77's, its ID data that the command takes out (RC-04).
  assert.equal(colorPanelSoon('WR-77').message, 'WR-77: the color panel is coming soon');
  assert.equal(colorStripSoon().message, 'WR-77: the color strip is coming soon');
  await rm('build/test-wa14-colour.lthp', { force: true });
});

// ---- WR-85, WR-86, WA-19: the one switch for color, and what the two pages say and offer with color on.

/** What a reader sees or hears of a page: its text, and the names and descriptions of its controls and pictures. */
function readerText(html: string): string {
  const body = html.replace(/<!--[\s\S]*?-->/g, ' ');
  return [body.replace(/<[^>]+>/g, ' '), ...[...body.matchAll(/\s(?:title|aria-label|alt|placeholder)="([^"]*)"/g)].map((m) => m[1])].join('\n');
}

test('WA-19, WR-85: one switch decides color: the main page and the About page follow the built module that their code reads, from the local server too, which says so when it has not been built', async () => {
  // Set in one line of the source, and read from the module the site ships.
  assert.equal((await text('src/held-back.ts')).match(/COLOR_HELD_BACK =/g)?.length, 1);
  assert.equal(site.colorHeldBack(root), COLOR_HELD_BACK);
  assert.ok(site.reachableModules(root).includes('build/src/held-back.js'));
  for (const name of site.PAGES) assert.equal(site.pageText(root, name), site.pageText(root, name, COLOR_HELD_BACK), name);
  // Held back, and with no server part to send a profile to (LB-69), the main page is web/index.html as it is, and the
  // About page web/about.html with its two addresses.
  assert.equal(site.pageText(root, 'index.html', true, false), await text('web/index.html'));
  assert.equal(site.pageText(root, 'about.html', true), site.aboutHtml(root));
  // Every other page is the same either way.
  for (const name of site.PAGES) if (!['index.html', 'about.html'].includes(name)) assert.equal(site.pageText(root, name, false), site.pageText(root, name, true), name);

  const serve = (await import(new URL('../../tools/serve.mjs', import.meta.url).href)) as {
    startServer(options: { root: string; port: number; host: string; quiet: boolean }): Served;
  };
  const dir = 'build/test-color-switch';
  await rm(dir, { recursive: true, force: true });
  await mkdir(`${dir}/web`, { recursive: true });
  await mkdir(`${dir}/build/src`, { recursive: true });
  for (const name of ['index.html', 'about.html']) await writeFile(`${dir}/web/${name}`, await text(`web/${name}`));
  const server = serve.startServer({ root: resolvePath(dir), port: 0, host: '127.0.0.1', quiet: true });
  await new Promise<void>((resolve) => (server.listening ? resolve() : server.once('listening', resolve)));
  const get = async (path: string) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
    return { status: response.status, type: response.headers.get('content-type'), body: await response.text() };
  };
  try {
    // Before a build there is no switch to read: neither page guesses, and the server goes on.
    assert.throws(() => site.pageText(dir, 'index.html'), /module build\/src\/held-back\.js is missing; build first/);
    for (const path of ['/', '/about.html']) assert.deepEqual(await get(path), { status: 500, type: 'text/plain; charset=utf-8', body: 'module build/src/held-back.js is missing; build first\n' }, path);
    const built = await text('build/src/held-back.js');
    // LB-01: the main page's note follows the other switch, the library's server part, as built.
    await writeFile(`${dir}/build/src/library-server.js`, await text('build/src/library-server.js'));
    for (const heldBack of [false, true]) {
      await writeFile(`${dir}/build/src/held-back.js`, built.replace(/^export const COLOR_HELD_BACK = .*$/m, `export const COLOR_HELD_BACK = ${heldBack};`));
      assert.equal(site.colorHeldBack(dir), heldBack);
      for (const [path, name] of [['/', 'index.html'], ['/index.html', 'index.html'], ['/about.html', 'about.html']]) {
        assert.deepEqual(await get(path), { status: 200, type: 'text/html; charset=utf-8', body: site.pageText(root, name, heldBack) }, `${path}, held back: ${heldBack}`);
      }
    }
    // Anything but a plain true or false is refused, rather than taken for either.
    await writeFile(`${dir}/build/src/held-back.js`, built.replace(/^export const COLOR_HELD_BACK = .*$/m, 'export const COLOR_HELD_BACK = maybe;'));
    assert.throws(() => site.colorHeldBack(dir), /does not set COLOR_HELD_BACK to true or false/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('WA-19, WR-86: with color on, the main page offers the color panel and the color strip as every other choice, with the strip\'s hint under it, and the About page names the color panel; "coming soon" is nowhere in either, and the rest of both stays as it was', async () => {
  /** The lines of a page that are only there with color held back, and only with color on. */
  const lines = (name: string) => {
    const [off, on] = [true, false].map((heldBack) => site.pageText(root, name, heldBack).split('\n').map((line) => line.trim()));
    return { off: off.filter((line) => !on.includes(line)), on: on.filter((line) => !off.includes(line)), length: on.length - off.length };
  };
  const hint = 'A color strip, for one of the color panel\'s filaments, is read channel by channel and saved among the color filaments\' profiles. Its steps are layers of the color panel\'s layer height.</div>';
  const soon = (name: string, label: string) => `<label class="soon"><input type="radio" name="${name}" value="colour" disabled aria-label="${label}, coming soon" form="choices" autocomplete="off"><span>${label}</span><span class="soon-label" aria-hidden="true">Coming soon</span></label>`;
  assert.deepEqual(lines('index.html'), {
    off: [
      '<span class="muted">One photo, single color. Settings not shown keep their defaults.</span>',
      '<!-- WR-76: held back for now: it cannot be chosen, and shows "Coming soon" over it. -->',
      soon('shape', 'Color panel'),
      '<!-- WR-76: held back for now with the color panel: it cannot be chosen, and shows "Coming soon" over it. -->',
      soon('cal-kind', 'Color strip'),
      '<!-- WR-76: this hint speaks only of the color strip, so it stays hidden while the strip is held back. -->',
      `<div id="cal-colour-hint" class="hint" hidden>${hint}`,
    ],
    on: [
      '<span class="muted">One photo. Settings not shown keep their defaults.</span>',
      '<label><input type="radio" name="shape" value="colour" form="choices" autocomplete="off"><span>Color panel</span></label>',
      '<label><input type="radio" name="cal-kind" value="colour" form="choices" autocomplete="off"><span>Color strip</span></label>',
      `<div id="cal-colour-hint" class="hint">${hint}`,
    ],
    length: -3, // the three comments
  });
  const makes = (what: string) => `<p>Lithophun turns a photo into a lithophane you can 3D print: a picture in the plastic that shows when light shines through it. It makes ${what}, and saves each as a 3MF or STL file for your slicer, with a printing guide.</p>`;
  assert.deepEqual(lines('about.html'), {
    off: [makes('a cylinder lamp, a nightlight shade and a dome light'), '<p>A color panel, printed in four filaments, is coming soon.</p>'],
    on: [makes('a cylinder lamp, a nightlight shade, a dome light and a color panel printed in four filaments')],
    length: -1,
  });
  // Each choice is written as the others in its row are, so that a pointer, a touch or the keyboard reaches it alike.
  const main = site.pageText(root, 'index.html', false);
  for (const [name, choices] of [['shape', ['Cylinder', 'Nightlight shade', 'Dome light', 'Color panel']], ['cal-kind', ['White strip', 'Color strip']]] as const) {
    const row = [...main.matchAll(new RegExp(`^ *(<label.*<input type="radio" name="${name}".*)$`, 'gm'))].map((m) => m[1]);
    assert.deepEqual(row.map((label) => /^<label><input type="radio" name="[\w-]+" value="\w+"(?: checked)? form="choices" autocomplete="off"><span>([^<]+)<\/span><\/label>$/.exec(label)?.[1]), [...choices], name);
  }
  assert.match(main, /<span>Color strip<\/span><\/label>\n *<\/div>\n *<div id="cal-colour-hint" class="hint">/, 'the hint is under the choice');
  for (const name of ['index.html', 'about.html']) {
    assert.ok(/coming soon/i.test(readerText(site.pageText(root, name, true))), `${name}: held back, it says so`);
    assert.ok(!/coming soon/i.test(readerText(site.pageText(root, name, false))), `${name}: with color on, it does not`);
  }
  // A page that has lost one of the texts stops the build, rather than say one thing here and another there.
  const dir = 'build/test-color-on-lost';
  await mkdir(`${dir}/web`, { recursive: true });
  for (const [name, from, to] of [['index.html', 'One photo, single color.', 'One photo in one color.'], ['about.html', ' is coming soon.', ' comes soon.']] as const) {
    await writeFile(`${dir}/web/${name}`, (await text(`web/${name}`)).replace(from, to));
    assert.throws(() => site.pageText(dir, name, false), new RegExp(`web/${name.replace('.', '\\.')} does not hold this exactly once`), name);
  }
});

test('SR-03: each published SOURCE.txt starts at its File: line, and P1 has one with its bytes, hash, source page, author, licence and making', async () => {
  for (const input of ['P1', 'P4', 'P5', 'P6', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10']) {
    const source = await text(`inputs/${input}/SOURCE.txt`);
    assert.match(source, /^File: /m, `${input}: a File: line`);
  }
  const p1 = await text('inputs/P1/SOURCE.txt');
  assert.ok(p1.startsWith('File: P1-bad-cats-27970984816-cropped-2025.png\n'), 'P1 starts with its File: line');
  assert.match(p1, /Bytes: 10,092,219/);
  assert.match(p1, /SHA-256: 27ebe491937f930275eebeb347b04c76094304b41f2bdb17a08b6c592a43e22d/);
  assert.equal(createHash('sha256').update(await readFile(P1_PHOTO)).digest('hex'), '27ebe491937f930275eebeb347b04c76094304b41f2bdb17a08b6c592a43e22d');
  assert.match(p1, /Source page: https:\/\/commons\.wikimedia\.org\//);
  assert.match(p1, /Author \/ credit: Andy Miccone/);
  assert.match(p1, /License: CC0 1\.0/);
  assert.match(p1, /How: /);
});

test('SR-45: the Moon map\'s published SOURCE.txt names no input that is not published', async () => {
  const p4 = await text('inputs/P4/SOURCE.txt');
  const published = p4.slice(p4.search(/^File:/m));
  assert.ok(!/\bP[23]\b/.test(published), 'no P2 or P3 from its File: line on');
  for (const now of [
    'Made from: lroc_color_2k.jpg',
    'matched this hash',
    'How: That file was decoded',
    '(its 1st and 99th percentiles',
    'scientist Noah Petro).',
    'License: public domain.', // SR-45 v1.3
  ]) assert.ok(published.includes(now), now);
  assert.match(published, /SHA-256: d30d856cb635d4eef487847b85ad2210a7bd77e5e1aedc71ec5b8f53ee681393/, 'the map itself is unchanged');
});

// ---- SA-11: the built site's server and its policies (SR-25).

interface Served {
  address(): { port: number };
  listening: boolean;
  once(event: 'listening' | 'close', listener: () => void): void;
  closeAllConnections(): void;
  close(callback?: () => void): void;
}
interface ServeModule {
  startServer(options: { port: number; host: string; siteDir: string; quiet: boolean }): Served;
  pagePolicy(html: string): string;
  workerPolicy(policy: string): string;
  stopOnSignals(server: Served, proc: { on(signal: string, handler: () => void): void; exit(code: number): void }): void;
}

test('SA-11: the built site\'s server gives each page WR-12\'s policy, each worker script the same with \'unsafe-eval\', and no other response \'unsafe-eval\'', async () => {
  const serve = (await import(new URL('../../tools/serve.mjs', import.meta.url).href)) as ServeModule;
  const files = site as SiteFiles & { WORKER_SCRIPTS: string[]; startedWorkers(root: string): string[] };
  // The worker scripts are the ones the site's own modules start: the page and the device check start the same one.
  assert.deepEqual(files.WORKER_SCRIPTS, ['build/web/worker.js']);
  assert.deepEqual(files.startedWorkers(root), files.WORKER_SCRIPTS);
  const dir = 'build/test-site-sa11';
  const listed = site.assembleSite(root, dir);
  const server = serve.startServer({ port: 0, host: '127.0.0.1', siteDir: dir, quiet: true });
  await new Promise<void>((resolve) => (server.listening ? resolve() : server.once('listening', resolve)));
  const policyOf = async (path: string) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
    await response.arrayBuffer();
    return response.headers.get('content-security-policy');
  };
  try {
    const page = serve.pagePolicy(await text(`${dir}/index.html`));
    // Each page: WR-12's policy, as the page's and the device check's meta tags give it. The Gallery, About and Licenses
    // pages' own meta tags, which run no script at all, apply besides (SR-29's /* rule gives every response this one).
    assert.equal(serve.pagePolicy(await text(`${dir}/check.html`)), page);
    for (const name of ['gallery.html', 'about.html', 'licenses.html']) assert.match(serve.pagePolicy(await text(`${dir}/${name}`)), /script-src 'none'/, name);
    for (const path of ['/', '/index.html', '/check.html', '/gallery.html', '/about.html', '/licenses.html']) {
      const policy = await policyOf(path);
      assert.equal(policy, page, `${path}: WR-12's policy`);
      assert.ok(!policy!.includes("'unsafe-eval'"), path);
    }
    // Each worker script: the page's policy with 'unsafe-eval' added to script-src, every other directive as it was.
    const worker = serve.workerPolicy(page);
    assert.equal(worker, page.replace("script-src 'self' 'wasm-unsafe-eval';", "script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval';"));
    assert.match(worker, /connect-src 'self'/);
    for (const script of files.WORKER_SCRIPTS) assert.equal(await policyOf(`/${script}`), worker, script);
    // Every other file of the site, its other scripts and the kernel included, and a missing one: the page's policy.
    for (const f of listed) {
      if (files.WORKER_SCRIPTS.includes(f.name) || f.name.endsWith('.html') || f.name === '_headers') continue;
      assert.equal(await policyOf(`/${f.name}`), page, f.name);
    }
    assert.equal(await policyOf('/files.sha256'), page);
    assert.equal(await policyOf('/no-such-script.js'), page);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('SA-04, SR-20: Ctrl+C (SIGINT) or a stop (SIGTERM) closes the server and ends the process at once, with exit code 0', async () => {
  const serve = (await import(new URL('../../tools/serve.mjs', import.meta.url).href)) as ServeModule;
  const dir = 'build/test-site-signals';
  site.assembleSite(root, dir);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const server = serve.startServer({ port: 0, host: '127.0.0.1', siteDir: dir, quiet: true });
    await new Promise<void>((resolve) => (server.listening ? resolve() : server.once('listening', resolve)));
    // A stand-in for the process: in the container the server is its first process, where Node has no handler of its own.
    const handlers = new Map<string, () => void>();
    const exits: number[] = [];
    serve.stopOnSignals(server, { on: (s, h) => void handlers.set(s, h), exit: (code) => void exits.push(code) });
    assert.deepEqual([...handlers.keys()].sort(), ['SIGINT', 'SIGTERM']);
    const closed = new Promise<void>((resolve) => server.once('close', resolve));
    handlers.get(signal)!();
    assert.deepEqual(exits, [0], `${signal}: exit code 0, at once`);
    assert.equal(server.listening, false, `${signal}: the server no longer listens`);
    await closed;
  }
  // The command line sets them for the server it starts, and the image runs that command (CMD in the Dockerfile).
  assert.ok((await text('tools/serve.mjs')).includes('stopOnSignals(startServer(options));'));
  assert.match(await text('Dockerfile'), /^CMD \["node", "tools\/serve\.mjs", "8080", "site", "--host", "0\.0\.0\.0"\]$/m);
});

// ---- SA-12: a static host (SR-28, SR-29).

/**
 * `_headers` as Cloudflare Pages reads it: each rule is a path pattern on a
 * line of its own (`*` matches anything, `:name` one segment), then indented
 * `Name: value` lines; `! Name` removes a header an earlier matching rule set.
 * Every matching rule applies, in order; a header set twice is joined with a
 * comma. Lines starting with `#` are comments. Names are case-insensitive.
 */
function hostHeaders(file: string, path: string): Map<string, string> {
  const rules: { pattern: RegExp; detach: string[]; set: [string, string][] }[] = [];
  for (const raw of file.split('\n')) {
    if (raw.trim() === '' || raw.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      const escaped = raw.trim().split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]\w*/g, '[^/]+'));
      rules.push({ pattern: new RegExp(`^${escaped.join('.*')}$`), detach: [], set: [] });
      continue;
    }
    const rule = rules[rules.length - 1];
    assert.ok(rule, `a header before any path: ${raw}`);
    const line = raw.trim();
    if (line.startsWith('!')) rule.detach.push(line.slice(1).trim().toLowerCase());
    else rule.set.push([line.slice(0, line.indexOf(':')).trim().toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]);
  }
  const out = new Map<string, string>();
  for (const rule of rules) {
    if (!rule.pattern.test(path)) continue;
    for (const name of rule.detach) out.delete(name);
    for (const [name, value] of rule.set) out.set(name, out.has(name) ? `${out.get(name)}, ${value}` : value);
  }
  return out;
}

/** Headers about the response's content or its connection, which a host sets for itself; and caching, which SR-29 leaves out. */
const NOT_THE_SITES = new Set(['cache-control', 'content-type', 'content-length', 'date', 'connection', 'keep-alive', 'transfer-encoding']);

test('SA-12: no path of the site under node_modules; _headers gives every file the server\'s headers but caching; the local server never serves _headers and serves the kernel from kernel/', async () => {
  const serve = (await import(new URL('../../tools/serve.mjs', import.meta.url).href)) as ServeModule & {
    startServer(options: { port: number; host: string; siteDir?: string | null; quiet: boolean }): Served;
  };
  const dir = 'build/test-site-sa12';
  const listed = site.assembleSite(root, dir);
  // SR-28: no folder named node_modules in any path of the site.
  for (const f of listed) assert.ok(!f.name.split('/').includes('node_modules'), f.name);
  // SR-29: _headers at the top, listed in files.sha256, with no caching header.
  const headers = await text(`${dir}/_headers`);
  assert.ok(listed.some((f) => f.name === '_headers'));
  assert.match(await text(`${dir}/files.sha256`), /^[0-9a-f]{64} {2}_headers$/m);
  assert.ok(!/cache-control/i.test(headers), 'no caching header');
  const page = serve.pagePolicy(await text(`${dir}/index.html`));
  assert.equal(headers, [
    '/*',
    `  Content-Security-Policy: ${page}`,
    '  Cross-Origin-Opener-Policy: same-origin',
    '  Cross-Origin-Embedder-Policy: require-corp',
    '  Cross-Origin-Resource-Policy: same-origin',
    '  X-Content-Type-Options: nosniff',
    '',
    '/build/web/worker.js',
    '  ! Content-Security-Policy',
    `  Content-Security-Policy: ${serve.workerPolicy(page)}`,
    '',
  ].join('\n'));
  // Each file of the site, and the top: _headers gives exactly the headers the server sends for it, but caching.
  const server = serve.startServer({ port: 0, host: '127.0.0.1', siteDir: dir, quiet: true });
  await new Promise<void>((resolve) => (server.listening ? resolve() : server.once('listening', resolve)));
  const url = (path: string) => `http://127.0.0.1:${server.address().port}${path}`;
  try {
    for (const path of ['/', ...listed.filter((f) => f.name !== '_headers').map((f) => `/${f.name}`), '/files.sha256']) {
      const response = await fetch(url(path));
      await response.arrayBuffer();
      assert.equal(response.status, 200, path);
      const sent = new Map<string, string>();
      response.headers.forEach((value, name) => {
        if (!NOT_THE_SITES.has(name)) sent.set(name, value);
      });
      assert.deepEqual(Object.fromEntries([...hostHeaders(headers, path)].sort()), Object.fromEntries([...sent].sort()), path);
    }
    // The local server never serves _headers, in any spelling, and serves the kernel from kernel/.
    for (const path of ['/_headers', '/_Headers', '/./_headers']) {
      const response = await fetch(url(path));
      await response.arrayBuffer();
      assert.equal(response.status, 404, path);
    }
    for (const [name, source] of Object.entries(site.KERNEL_FILES)) {
      const response = await fetch(url(`/${name}`));
      assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array(await readFile(source)), name);
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  // The working copy alike: the kernel from kernel/, nothing from node_modules, and no _headers.
  const working = serve.startServer({ port: 0, host: '127.0.0.1', siteDir: null, quiet: true });
  await new Promise<void>((resolve) => (working.listening ? resolve() : working.once('listening', resolve)));
  const at = (path: string) => `http://127.0.0.1:${working.address().port}${path}`;
  try {
    for (const [name, source] of Object.entries(site.KERNEL_FILES)) {
      const response = await fetch(at(`/${name}`));
      assert.equal(response.status, 200, name);
      assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array(await readFile(source)), name);
    }
    for (const path of ['/node_modules/manifold-3d/manifold.js', '/_headers']) {
      const response = await fetch(at(path));
      await response.arrayBuffer();
      assert.equal(response.status, 404, path);
    }
  } finally {
    working.closeAllConnections();
    await new Promise<void>((resolve) => working.close(() => resolve()));
  }
});

// ---- WR-79, WA-16: the page for a missing address. WR-72 v1.4, WA-17: the notices built into the kernel.

test('WA-16, WR-79: 404.html has its title, heading, line and link, from the site\'s root; a missing address gets it with status 404, from the built site\'s server and the working copy\'s', async () => {
  const notFound = site.pageText(root, '404.html');
  assert.ok(site.PAGES.includes('404.html'));
  // Styled like the About page: the same style sheet and body; WR-79's words.
  assert.match(notFound, /<title>Lithophun: page not found<\/title>/);
  assert.match(notFound, /<body class="page">\n<h1>Page not found<\/h1>\n<p>There is no page at this address\.<\/p>\n<p><a href="\/">Back to Lithophun<\/a><\/p>\n<\/body>/);
  // Its style sheet and its link from the site's root, so that it shows rightly at any address; nothing else loaded,
  // nothing from another site, and no script.
  assert.deepEqual([...notFound.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((m) => m[1]), ['/style.css', '/']);
  assert.match(notFound, /<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'none';/);
  assert.ok(!/<script|<img|<iframe|<object|<embed/i.test(notFound));
  const serve = (await import(new URL('../../tools/serve.mjs', import.meta.url).href)) as ServeModule & {
    startServer(options: { port: number; host: string; siteDir?: string | null; quiet: boolean }): Served;
  };
  const dir = 'build/test-site-wa16';
  site.assembleSite(root, dir);
  assert.equal(await text(`${dir}/404.html`), notFound, 'the built site\'s 404.html');
  for (const siteDir of [dir, null]) {
    const server = serve.startServer({ port: 0, host: '127.0.0.1', siteDir, quiet: true });
    await new Promise<void>((resolve) => (server.listening ? resolve() : server.once('listening', resolve)));
    const url = (path: string) => `http://127.0.0.1:${server.address().port}${path}`;
    try {
      for (const path of ['/licences.html', '/no/such/page', '/build/web/no-such-module.js', '/_headers']) {
        const response = await fetch(url(path));
        assert.equal(response.status, 404, `${siteDir ?? 'working copy'}: ${path}`);
        assert.match(String(response.headers.get('content-type')), /^text\/html/, path);
        assert.equal(await response.text(), notFound, `${siteDir ?? 'working copy'}: ${path} gets WR-79's page`);
      }
      const head = await fetch(url('/no/such/page'), { method: 'HEAD' });
      await head.arrayBuffer();
      assert.equal(head.status, 404, 'HEAD');
      // The page itself, asked for by its name, is a page like any other.
      assert.equal((await fetch(url('/404.html'))).status, 200);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
});

test('WA-17, WR-72 v1.4: after the kernel\'s licence the Licenses page has "Built into the kernel", its sentence, then Emscripten\'s license and musl\'s copyright notice, each word for word', async () => {
  const page = site.licencesHtml(root);
  const kernelEnd = page.indexOf('</section>', page.indexOf('<section id="kernel-licence">'));
  const at = page.indexOf('<section id="kernel-built-in">');
  assert.ok(kernelEnd > 0 && at > kernelEnd && at < page.indexOf('<section id="map-terms">'), 'after the kernel\'s licence, before the maps');
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const notices: [string, number, string][] = [
    ['web/notices/emscripten-LICENSE.txt', 5093, '620a78084fc7ca97c0b5dea9abf891f3ffcadfdbf305276f099c9c4e12fc1d86'],
    ['web/notices/musl-COPYRIGHT.txt', 6196, 'b870108ec5e7790e9f9919064f1b9421d62d5f9b0e6c230c6adf7ea2da62e97b'],
  ];
  const texts: string[] = [];
  for (const [file, bytes, sha256] of notices) {
    const data = await readFile(file);
    assert.equal(data.length, bytes, `${file}: its bytes, as WR-72 gives them`);
    assert.equal(createHash('sha256').update(data).digest('hex'), sha256, `${file}: its SHA-256, as WR-72 gives it`);
    texts.push(new TextDecoder().decode(data));
  }
  assert.equal(page.slice(at, page.indexOf('</section>', at)), [
    '<section id="kernel-built-in">',
    '<h2>Built into the kernel</h2>',
    "<p>The kernel's two files were made with the Emscripten compiler, which puts parts of its own runtime and of the musl C library into them. Their licenses follow.</p>",
    `<pre class="licence">${escape(texts[0])}</pre>`,
    `<pre class="licence">${escape(texts[1])}</pre>`,
    '',
  ].join('\n'));
  // Word for word as stored: the Emscripten file's trailing space on its line 60, and musl's UTF-8 names.
  assert.ok(texts[0].split('\n')[59].endsWith(' '), 'line 60 keeps its trailing space');
  assert.ok(texts[1].includes('©'), 'musl\'s notice in UTF-8');
  assert.deepEqual(Object.values((site as SiteFiles & { KERNEL_NOTICES: Record<string, string> }).KERNEL_NOTICES), notices.map((n) => n[0]));
});

// ---- WR-81 to WR-83, WA-18: the gallery.

/** WR-82, WR-83: the gallery's six pictures and their captions, in order; GW-09: the cylinder's are the Great Wave's. */
const GALLERY: [string, string][] = [
  ['gallery/cylinder-off.svg', 'The Great Wave cylinder, light off'],
  ['gallery/cylinder-on.svg', 'The Great Wave cylinder, light on'],
  ['gallery/nightlight-off.svg', 'Nightlight shade, light off'],
  ['gallery/nightlight-on.svg', 'Nightlight shade, light on'],
  ['gallery/dome-off.svg', 'Dome light, light off'],
  ['gallery/dome-on.svg', 'Dome light, light on'],
];

test('WA-18, WR-81, SF-01: the top bar ends in a plain text link, Gallery, at its right end, in the bar\'s text size and the link color, and just before it the button of the saved profiles, which looks like it', async () => {
  // After the title and the line of text beside it: the button, then a link with no class, picture or script of its own.
  const index = site.pageText(root, 'index.html').replace(/^ *<!--.*-->\n/gm, '');
  assert.equal(index.slice(index.indexOf('<header class="topbar">'), index.indexOf('</header>')), [
    '<header class="topbar">',
    '  <h1>Lithophun</h1>',
    '  <span class="muted">One photo, single color. Settings not shown keep their defaults.</span>',
    '  <div class="links"><button id="saved-open-top" type="button" class="link" autocomplete="off">Saved filament profiles</button><a href="gallery.html">Gallery</a></div>',
    '',
  ].join('\n'));
  // The bar is a row that wraps. The two take all the space left before them, so that they end whichever line they are
  // on, together. Nothing else is said of the link: its size is the bar's text's, and its color every link's. The button
  // has the same, and the line under it (SF-01).
  const css = await text('web/style.css');
  assert.match(css, /^\.topbar \{ display: flex; align-items: baseline; gap: 6px 16px; flex-wrap: wrap;/m);
  assert.deepEqual([...css.matchAll(/^([^{}/]*\.topbar[^{}]*)\{([^}]*)\}/gm)].map((m) => m[1].trim()), ['.topbar', '.topbar h1', '.topbar .links']);
  assert.match(css, /^\.topbar \.links \{ display: flex; align-items: baseline; gap: 16px; margin-left: auto; white-space: nowrap; \}$/m);
  assert.match(css, /^button\.link \{ padding: 0; border: 0; border-radius: 0; background: none; color: var\(--accent\); text-decoration: underline; \}$/m);
  assert.match(css, /^button \{ font: inherit;/m);
  assert.match(css, /^a \{ color: var\(--accent\); \}$/m);
  assert.ok(!/font-size/.test(/^\.topbar \{([^}]*)\}/m.exec(css)![1]), 'the bar\'s text is the page\'s');
});

test('WA-18, WR-82, GW-09: the gallery page has its title, heading, three paragraphs and six captioned pictures in order; it lists them alone, runs no script and loads nothing from another site', async () => {
  const gallery = site.pageText(root, 'gallery.html');
  assert.ok(site.PAGES.includes('gallery.html'));
  // Styled like the About page: its style sheet and body, a heading, and a link back to the main page.
  assert.match(gallery, /<title>Lithophun gallery<\/title>/);
  assert.match(gallery, /<link rel="stylesheet" href="style\.css">/);
  assert.match(gallery, /<body class="page">\n<h1>Gallery<\/h1>\n<p><a href="\.\/">Back to Lithophun<\/a><\/p>/);
  const section = gallery.slice(gallery.indexOf('<section id="gallery">'), gallery.indexOf('</section>'));
  assert.deepEqual([...section.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => m[1]), [
    'Lithophanes printed from files made with Lithophun, each shown with its light off and on.',
    'The pictures here are placeholders: photos of real prints are coming soon.',
    'The featured print is the cylinder\'s preset The Great Wave, 117 mm across and 120 mm tall. To print the same, choose Cylinder, then The Great Wave under Preset, on the Start tab.',
  ]);
  // Then the grid: each picture and its caption under it are one entry, which states the picture's size, 4:3, and its
  // text alternative (WR-83).
  const grid = section.indexOf('<div class="gallery">');
  assert.ok(grid > section.lastIndexOf('</p>'), 'the pictures follow the text');
  assert.equal(section.slice(grid), [
    '<div class="gallery">',
    ...GALLERY.map(([src, caption]) => `<figure><img src="${src}" width="400" height="300" alt="Photo coming soon"><figcaption>${caption}</figcaption></figure>`),
    '</div>',
    '',
  ].join('\n'));
  // WR-12: it loads its style sheet and its pictures, all this site's, and no script.
  assert.deepEqual([...gallery.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((m) => m[1]), ['style.css', './', ...GALLERY.map(([src]) => src)]);
  assert.ok(!/<script|<iframe|<object|<embed|<video|<style|\ssrcset=|\sstyle=/i.test(gallery), 'no script, and nothing else embedded');
  // The page is the only place the pictures are listed: the site ships those it shows, from web/gallery/, which holds
  // no other, and neither the build nor the server names one.
  assert.deepEqual(site.galleryPictures(root), GALLERY.map(([src]) => src));
  assert.deepEqual((await readdir('web/gallery')).sort(), GALLERY.map(([src]) => src.slice('gallery/'.length)).sort());
  for (const file of ['tools/site-files.mjs', 'tools/serve.mjs', 'tools/build-site.mjs']) assert.ok(!/(?:cylinder|nightlight|dome)-(?:off|on)/.test(await text(file)), `${file} lists no picture`);
  // The grid's columns, from its own rule: as many as fit, one on a phone held upright (375 pixels, and up to 480), two
  // on an upright tablet, four in a 1,280 pixel window. Each picture fills its column at 4:3.
  const css = await text('web/style.css');
  const rule = /^\.gallery \{ display: grid; grid-template-columns: repeat\(auto-fill, minmax\(min\(100%, (\d+)px\), 1fr\)\); gap: \d+px (\d+)px; \}$/m.exec(css)!;
  assert.ok(rule, 'the grid\'s rule');
  const margin = 2 * Number(/^\.page \{ max-width: none; padding: (\d+)px; \}$/m.exec(css)![1]);
  const columns = (width: number) => Math.max(1, Math.floor((width - margin + Number(rule[2])) / (Number(rule[1]) + Number(rule[2]))));
  assert.deepEqual([320, 375, 480, 768, 1280, 1920].map(columns), [1, 1, 1, 2, 4, 6]);
  assert.match(css, /^\.gallery img \{ display: block; width: 100%; height: auto; aspect-ratio: 4 \/ 3; \}$/m);
});

test('WA-18, WR-83: each placeholder is a 4:3 SVG on its own light gray, its shape in outline above "Photo coming soon", the "on" ones with a warm glow inside, drawn with attributes only', async () => {
  const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  const outlines = new Map<string, string>();
  for (const [name] of GALLERY) {
    const file = await text(`web/${name}`);
    // 4:3, with its text alternative.
    assert.ok(file.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300" role="img">\n  <title>Photo coming soon</title>\n'), `${name}: its size and its text alternative`);
    const svg = file.replace(/<!--[\s\S]*?-->/g, '');
    // Shapes, a gradient and words, each by attributes: no style element or attribute, script, link, font file or
    // picture. Its one address is SVG's own name, which is never loaded.
    const elements = new Set([...svg.matchAll(/<([A-Za-z][\w:.-]*)/g)].map((m) => m[1]));
    for (const e of elements) assert.ok(['svg', 'title', 'radialGradient', 'stop', 'rect', 'path', 'ellipse', 'g', 'text'].includes(e), `${name}: <${e}>`);
    const attributes = new Set([...svg.matchAll(/\s([A-Za-z][\w:.-]*)="/g)].map((m) => m[1]));
    for (const a of attributes) assert.ok(!/^(style|class|href|xlink:|src|on)/.test(a), `${name}: ${a}`);
    assert.deepEqual([...svg.matchAll(/[a-z]+:\/\/[^"\s]+/gi)].map((m) => m[0]), ['http://www.w3.org/2000/svg'], name);
    assert.ok(!/@|data:|<\?|<!/.test(svg), `${name}: nothing imported`);
    // Every color is fixed, so that it looks the same in both themes: none, the glow, or a color by its number.
    for (const m of svg.matchAll(/\s(?:fill|stroke|stop-color)="([^"]*)"/g)) assert.match(m[1], /^(?:none|url\(#glow\)|#[0-9a-f]{6})$/, `${name}: ${m[1]}`);
    // Its own background: the first thing drawn, over the whole picture, a light gray.
    const drawn = svg.slice(svg.search(/<(?:rect|path|ellipse|g|text)\b/));
    const gray = /^<rect width="400" height="300" fill="(#[0-9a-f]{6})"\/>/.exec(drawn)?.[1];
    assert.ok(gray, `${name}: its background`);
    assert.ok(Math.min(...channels(gray)) >= 0xd0 && Math.max(...channels(gray)) - Math.min(...channels(gray)) <= 4, `${name}: ${gray} is a light gray`);
    // The shape in outline, unfilled, then the words under it.
    const outline = /<g fill="none" stroke="#[0-9a-f]{6}" [^>]*>\n([\s\S]*?)\n {2}<\/g>\n {2}<text x="200" y="262" [^>]*text-anchor="middle">Photo coming soon<\/text>\n<\/svg>\n$/.exec(svg)?.[1];
    assert.ok(outline && !outline.includes('fill='), `${name}: its outline, with nothing filled, then its words`);
    // Nothing of it reaches down to the words, whose letters stand about 14 tall on their line at 262: the foot of each
    // rectangle and ellipse, the end of each piece of a path, and for an arc its ellipse's height below that at most.
    const feet = [...outline.matchAll(/<rect [^>]*\sy="([\d.]+)"[^>]*\sheight="([\d.]+)"|<ellipse [^>]*\scy="([\d.]+)"[^>]*\sry="([\d.]+)"/g)].map((m) => Number(m[1] ?? m[3]) + Number(m[2] ?? m[4]));
    for (const d of outline.matchAll(/\sd="([^"]+)"/g)) {
      for (const m of d[1].matchAll(/([MLVA])([^A-Z]*)/g)) {
        const n = m[2].trim().split(/\s+/).map(Number);
        feet.push(n[n.length - 1] + (m[1] === 'A' ? 2 * n[1] : 0));
      }
    }
    assert.ok(feet.length >= 2 && Math.max(...feet) < 246, `${name}: its outline ends above the words, at ${Math.max(...feet)} at most`);
    // The "on" ones: a warm glow, brightest in the middle, drawn inside the outline before it. The "off" ones: none.
    const lit = name.endsWith('-on.svg');
    const stops = [...svg.matchAll(/<stop offset="([\d.]+)" stop-color="(#[0-9a-f]{6})"\/>/g)].map((m) => channels(m[2]));
    assert.equal(stops.length, lit ? 3 : 0, `${name}: its glow`);
    assert.equal([...svg.matchAll(/fill="url\(#glow\)"/g)].length, lit ? 1 : 0, `${name}: the glow is drawn ${lit ? 'once' : 'nowhere'}`);
    for (const [r, g, b] of stops) assert.ok(r > g && g > b, `${name}: ${[r, g, b].join(', ')} is warm`);
    for (let k = 1; k < stops.length; k++) assert.ok(stops[k].reduce((s, c) => s + c) < stops[k - 1].reduce((s, c) => s + c), `${name}: brightest in the middle`);
    // Both pictures of a shape show the same outline.
    const shape = name.replace(/-(?:off|on)\.svg$/, '');
    assert.equal(outline, outlines.get(shape) ?? outline, `${shape}: one outline, light off and on`);
    outlines.set(shape, outline);
  }
  assert.equal(new Set(outlines.values()).size, 3, 'three shapes');
});

test('WA-18, WR-83: the built site\'s server and the working copy\'s serve the gallery page, and its pictures as image/svg+xml, with the site\'s headers', async () => {
  const serve = (await import(new URL('../../tools/serve.mjs', import.meta.url).href)) as ServeModule & {
    startServer(options: { port: number; host: string; siteDir?: string | null; quiet: boolean }): Served;
  };
  const dir = 'build/test-site-wa18';
  site.assembleSite(root, dir);
  const policy = serve.pagePolicy(site.pageText(root, 'index.html'));
  for (const siteDir of [dir, null]) {
    const where = siteDir ? 'the built site' : 'the working copy';
    const server = serve.startServer({ port: 0, host: '127.0.0.1', siteDir, quiet: true });
    await new Promise<void>((resolve) => (server.listening ? resolve() : server.once('listening', resolve)));
    const url = (path: string) => `http://127.0.0.1:${server.address().port}${path}`;
    try {
      const expected: [string, string, Uint8Array][] = [['gallery.html', 'text/html; charset=utf-8', new TextEncoder().encode(site.pageText(root, 'gallery.html'))]];
      for (const name of site.galleryPictures(root)) expected.push([name, 'image/svg+xml', new Uint8Array(await readFile(`web/${name}`))]);
      for (const [name, type, bytes] of expected) {
        const response = await fetch(url(`/${name}`));
        assert.equal(response.status, 200, `${where}: ${name}`);
        assert.equal(response.headers.get('content-type'), type, `${where}: ${name}`);
        assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes, `${where}: ${name}, byte for byte`);
        assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin', `${where}: ${name}`);
        assert.equal(response.headers.get('cross-origin-embedder-policy'), 'require-corp', `${where}: ${name}`);
        assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin', `${where}: ${name}`);
        assert.equal(response.headers.get('x-content-type-options'), 'nosniff', `${where}: ${name}`);
        // SR-25: the built site's server sends WR-12's policy too, as the host does; the working copy's has no policy header.
        assert.equal(response.headers.get('content-security-policy'), siteDir ? policy : null, `${where}: ${name}`);
      }
      // A picture the page does not show, and the folder itself, are addresses the site lacks (WR-79).
      for (const path of ['/gallery/none.svg', '/gallery/', '/gallery']) {
        const response = await fetch(url(path));
        await response.arrayBuffer();
        assert.equal(response.status, 404, `${where}: ${path}`);
      }
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
});

test('SR-28: in a browser the kernel loads from the site\'s kernel/; in Node from its installed package, as before', () => {
  assert.equal(kernelUrl('https://example.org/build/src/kernel.js', false).href, 'https://example.org/kernel/manifold.js');
  assert.equal(kernelUrl('https://example.org/build/src/kernel.js', true).href, 'https://example.org/node_modules/manifold-3d/manifold.js');
  assert.match(kernelUrl().href, /\/node_modules\/manifold-3d\/manifold\.js$/, 'here, in Node');
});

test('SR-07 v1.5: the package is lithophun 1.2.0, Apache-2.0, private, with a one-line description; its lock\'s root says the same, so that an offline install still matches', async () => {
  const pkg = JSON.parse(new TextDecoder().decode(await readFile('package.json')));
  assert.deepEqual([pkg.name, pkg.version, pkg.license, pkg.private], ['lithophun', '1.2.0', 'Apache-2.0', true]);
  assert.ok(typeof pkg.description === 'string' && pkg.description.length > 20 && !pkg.description.includes('\n'), pkg.description);
  const lock = JSON.parse(new TextDecoder().decode(await readFile('package-lock.json')));
  const root = lock.packages[''];
  assert.deepEqual([lock.name, lock.version, root.name, root.version, root.license], [pkg.name, pkg.version, pkg.name, pkg.version, pkg.license]);
  assert.deepEqual([root.dependencies, root.devDependencies], [pkg.dependencies, pkg.devDependencies]);
});
