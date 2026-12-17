// The public site's files (WR-10, WR-71 and
// WR-72): the pages, the modules they reach, the parts kernel's two files, the
// Licenses page with the project's and the kernel's licence texts in it
// (SR-42, WR-78), the About page with its two addresses (WR-73, WR-74), the
// gallery page and the pictures it lists (WR-82, WR-83), the
// presets' pictures (DM-82, DM-89, MP-06), the filament library (LB-31), and
// `_headers`, the headers
// a static host such as Cloudflare Pages sends (SR-29). Whether the pages
// offer color follows the code's one switch (WR-85), and the note on sending
// a profile to the library follows LIBRARY_SERVER (LB-01). No file lies under a
// folder named node_modules, which some hosts' upload tools skip (SR-28). Used
// by the build command (tools/build-site.mjs), the local server
// (tools/serve.mjs) and the tests. Static files only: no server code.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Pages copied from web/ to the site's top level. about.html and licenses.html are made from their templates.
 * 404.html is the page for every address the site lacks (WR-79): a static host such as Cloudflare Pages serves it,
 * with status 404, and so does the local server.
 */
export const PAGES = ['index.html', 'check.html', 'gallery.html', 'about.html', 'licenses.html', '404.html', 'style.css'];

/**
 * WR-72 v1.4: the notices built into the kernel's two files, which the Emscripten compiler made, with parts of its
 * own runtime and of the musl C library in them. Each is stored in web/notices/ word for word, and the Licenses page
 * gives it after the kernel's own licence, by its mark in the page's template.
 */
export const KERNEL_NOTICES = Object.freeze({
  '<!-- EMSCRIPTEN-LICENSE -->': 'web/notices/emscripten-LICENSE.txt',
  '<!-- MUSL-COPYRIGHT -->': 'web/notices/musl-COPYRIGHT.txt',
});

/**
 * WR-73, WR-74: the About page's two addresses, each set here and nowhere
 * else: the source code's repository on GitHub, and the Buy me a coffee page.
 * Until an address is given it is null, and its sentence ends "link coming
 * soon", with no link. An address is a full https:// URL. Both were given on
 * 11 December 2026.
 */
export const ABOUT_ADDRESSES = Object.freeze({
  github: 'https://github.com/faradayberry/lithophun',
  coffee: 'https://ko-fi.com/barryfaraday',
});
/** Modules the pages load; everything they import is followed. The workers are started by URL, so they are listed too. */
export const ENTRY_MODULES = ['build/web/main.js', 'build/web/worker.js', 'build/web/check.js'];
/**
 * SR-25: the scripts a page starts as a worker: the page (main.js) and the
 * device check (check.js) start the same one. A worker's policy is its own
 * script's header, not the page's; the tests check this list against the
 * `new Worker(...)` calls in the site's modules (startedWorkers).
 */
export const WORKER_SCRIPTS = ['build/web/worker.js'];

/** The scripts the site's modules start as workers, by `new Worker(new URL('…', import.meta.url))`, as site paths, sorted. */
export function startedWorkers(root) {
  const found = new Set();
  for (const file of reachableModules(root)) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const m of text.matchAll(/new Worker\(\s*new URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g)) {
      found.add(path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1])));
    }
  }
  return [...found].sort();
}
/**
 * SR-28: the parts kernel (manifold-3d 3.2.1, Apache-2.0): its two files by
 * their path on the site, in kernel/, and where each comes from here. In a
 * browser, build/src/kernel.js loads the kernel from kernel/, and the kernel
 * finds its WebAssembly beside itself; in Node it loads the installed package.
 */
export const KERNEL_FILES = Object.freeze({
  'kernel/manifold.js': 'node_modules/manifold-3d/manifold.js',
  'kernel/manifold.wasm': 'node_modules/manifold-3d/manifold.wasm',
});

/**
 * SR-25, SR-29: the headers every response of the built site carries, besides
 * its content security policy, and leaving out caching.
 */
export const SITE_HEADERS = Object.freeze({
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
});

/** WR-12's policy, as the page's meta tag gives it. */
export function pagePolicy(html) {
  const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1];
  if (!policy) throw new Error('the page has no content security policy');
  return policy;
}

/** SR-25: a worker script's policy: the page's, with 'unsafe-eval' added to script-src and nothing else changed. */
export function workerPolicy(policy) {
  const directives = policy.split(';').map((d) => d.trim()).filter(Boolean);
  const at = directives.findIndex((d) => d.split(/\s+/)[0] === 'script-src');
  if (at < 0) throw new Error('the page\'s policy has no script-src');
  if (!directives[at].split(/\s+/).includes("'unsafe-eval'")) directives[at] += " 'unsafe-eval'";
  return directives.join('; ');
}

/**
 * SR-29: `_headers` in the form Cloudflare Pages reads. The rule for /* gives
 * every response the page's headers: WR-12's policy, the cross-origin
 * policies and nosniff. Each worker script's rule removes that policy, then
 * gives the worker policy (SR-25). No caching header.
 */
export function headersFile(policy) {
  const lines = ['/*', `  Content-Security-Policy: ${policy}`];
  for (const [name, value] of Object.entries(SITE_HEADERS)) lines.push(`  ${name}: ${value}`);
  for (const script of WORKER_SCRIPTS) lines.push('', `/${script}`, '  ! Content-Security-Policy', `  Content-Security-Policy: ${workerPolicy(policy)}`);
  return lines.join('\n') + '\n';
}
/**
 * Files shipped as they are, by their path on the site, beside the pages, and
 * where each comes from here: the presets' pictures, each loaded only when it
 * is first needed. They are the dome's maps, inputs P4 and D1 to D10 (DM-82,
 * DM-89), the Mona Lisa's two, input P5 (MP-06), and the Great Wave, input P6
 * (GW-05). The color panel's ships also while color is held back, so that a
 * site with color on has the same files (WR-85). Auto tone's face finder loads
 * its cascade, input F1, the same way (AT-31).
 */
export const ASSETS = Object.freeze({
  'moon.png': 'inputs/P4/moon.png',
  'mercury.png': 'inputs/D1/mercury.png',
  'earth.png': 'inputs/D2/earth.png',
  'mars.png': 'inputs/D3/mars.png',
  'jupiter.png': 'inputs/D4/jupiter.png',
  'io.png': 'inputs/D5/io.png',
  'europa.png': 'inputs/D6/europa.png',
  'ganymede.png': 'inputs/D7/ganymede.png',
  'callisto.png': 'inputs/D8/callisto.png',
  'enceladus.png': 'inputs/D9/enceladus.png',
  'pluto.png': 'inputs/D10/pluto.png',
  'mona-lisa-nightlight.png': 'inputs/P5/mona-lisa-nightlight.png',
  'mona-lisa-color.png': 'inputs/P5/mona-lisa-color.png',
  'great-wave-cylinder.png': 'inputs/P6/great-wave-cylinder.png',
  'facefinder.bin': 'inputs/F1/facefinder',
});

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * WR-72, SR-42: the Licenses page, with the project's LICENSE file, the
 * kernel's own LICENSE file and the kernel's version filled in; AT-38: and the
 * face finder's license as inputs/F1/LICENSE gives it.
 */
export function licencesHtml(root) {
  const template = fs.readFileSync(path.join(root, 'web/licenses.html'), 'utf8');
  const project = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
  const licence = fs.readFileSync(path.join(root, 'node_modules/manifold-3d/LICENSE'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/manifold-3d/package.json'), 'utf8'));
  const faceFinder = fs.readFileSync(path.join(root, 'inputs/F1/LICENSE'), 'utf8');
  for (const mark of ['<!-- PROJECT-LICENCE -->', '<!-- KERNEL-LICENCE -->', '<!-- FACE-FINDER-LICENCE -->', ...Object.keys(KERNEL_NOTICES)]) {
    if (!template.includes(mark)) throw new Error(`web/licenses.html has no ${mark} mark`);
  }
  let page = template
    .replace('<!-- PROJECT-LICENCE -->', escapeHtml(project))
    .replace('<!-- KERNEL-LICENCE -->', escapeHtml(licence))
    .replaceAll('<!-- KERNEL-VERSION -->', escapeHtml(String(pkg.version)))
    .replace('<!-- FACE-FINDER-LICENCE -->', () => escapeHtml(faceFinder));
  for (const [mark, file] of Object.entries(KERNEL_NOTICES)) page = page.replace(mark, () => escapeHtml(fs.readFileSync(path.join(root, file), 'utf8')));
  return page;
}

/** WR-74: a plain text link to another site, sending no referrer. */
function outsideLink(address, text) {
  if (!/^https:\/\/[^\s"'<>]+$/.test(address)) throw new Error(`the About page's address ${address} is not a full https:// URL`);
  return `<a href="${address.replace(/&/g, '&amp;')}" rel="noreferrer" referrerpolicy="no-referrer">${text}</a>`;
}

/**
 * WR-73, WR-74: the About page, each of its two addresses' sentences ending
 * "link coming soon" until the address is given, and in its link after.
 */
export function aboutHtml(root, addresses = ABOUT_ADDRESSES) {
  const template = fs.readFileSync(path.join(root, 'web/about.html'), 'utf8');
  for (const mark of ['<!-- GITHUB -->', '<!-- COFFEE -->']) {
    if (!template.includes(mark)) throw new Error(`web/about.html has no ${mark} mark`);
  }
  const github = addresses.github === null ? 'is on GitHub: link coming soon.' : `is ${outsideLink(addresses.github, 'on GitHub')}.`;
  const coffee = addresses.coffee === null ? 'Buy me a coffee (link coming soon).' : `${outsideLink(addresses.coffee, 'Buy me a coffee')}.`;
  return template.replace('<!-- GITHUB -->', github).replace('<!-- COFFEE -->', coffee);
}

/**
 * WR-85: whether color is held back: COLOR_HELD_BACK, set in src/held-back.ts and nowhere else. It is read from the
 * built module, which the site ships and its pages' code reads too, so what the pages say follows what they do.
 */
export function colorHeldBack(root) {
  const file = 'build/src/held-back.js';
  const full = path.join(root, file);
  if (!fs.existsSync(full)) throw new Error(`module ${file} is missing; build first`);
  const value = /^export const COLOR_HELD_BACK = (true|false);$/m.exec(fs.readFileSync(full, 'utf8'))?.[1];
  if (!value) throw new Error(`module ${file} does not set COLOR_HELD_BACK to true or false`);
  return value === 'true';
}

/** WR-76: one of the two color choices as web/index.html has it, held back; and WR-86: as every other choice is, PS-04's form and attribute included. */
const heldBackChoice = (name, label) => `<label class="soon"><input type="radio" name="${name}" value="colour" disabled aria-label="${label}, coming soon" form="choices" autocomplete="off"><span>${label}</span><span class="soon-label" aria-hidden="true">Coming soon</span></label>`;
const offeredChoice = (name, label) => `<label><input type="radio" name="${name}" value="colour" form="choices" autocomplete="off"><span>${label}</span></label>`;

/**
 * WR-86: web/ holds the main page and the About page as they read while color is held back (WR-76). With color on,
 * each text on the left here reads as the one on its right, and the rest of both pages stays as it is.
 */
const COLOR_ON = Object.freeze({
  'index.html': [
    ['One photo, single color. Settings', 'One photo. Settings'],
    [`<!-- WR-76: held back for now: it cannot be chosen, and shows "Coming soon" over it. -->\n          ${heldBackChoice('shape', 'Color panel')}`, offeredChoice('shape', 'Color panel')],
    [`<!-- WR-76: held back for now with the color panel: it cannot be chosen, and shows "Coming soon" over it. -->\n              ${heldBackChoice('cal-kind', 'Color strip')}`, offeredChoice('cal-kind', 'Color strip')],
    ['<!-- WR-76: this hint speaks only of the color strip, so it stays hidden while the strip is held back. -->\n            <div id="cal-colour-hint" class="hint" hidden>', '<div id="cal-colour-hint" class="hint">'],
  ],
  'about.html': [
    ['a nightlight shade and a dome light, and saves each', 'a nightlight shade, a dome light and a color panel printed in four filaments, and saves each'],
    ['<p>A color panel, printed in four filaments, is coming soon.</p>\n', ''],
  ],
});

/**
 * LB-01, LB-69: web/index.html holds the note on sending a profile to the library as it reads where the page has no
 * server part to send to, as in the source release. Where it has one, as on both sites, its last paragraph reads as
 * on the right.
 */
const SERVER_ON = Object.freeze({
  'index.html': [
    [
      'Submit to library, on the card of a profile you saved, builds the name from its six parts and puts the photo in the file you send. If the profile',
      'Submit to library, on the card of a profile you saved, builds the name from its six parts and sends the profile with its photo to the library. It asks for no address or name. If the profile',
    ],
  ],
});

/**
 * LB-02, LB-60, LB-69: where the page sends a submission file: LIBRARY_SERVER, set in src/library-server.ts and
 * nowhere else, read from the built module, as the page's code reads it; null where there is no server part.
 */
export function libraryServer(root) {
  const file = 'build/src/library-server.js';
  const full = path.join(root, file);
  if (!fs.existsSync(full)) throw new Error(`module ${file} is missing; build first`);
  const value = /^export const LIBRARY_SERVER = (null|'[^'\\\n]*');$/m.exec(fs.readFileSync(full, 'utf8'))?.[1];
  if (!value) throw new Error(`module ${file} does not set LIBRARY_SERVER to an address or null`);
  return value === 'null' ? null : value.slice(1, -1);
}

/** A page with each text on the left of `texts` read as the one on its right. A page that has lost one of them stops the build, rather than keep it. */
function withTexts(texts, name, page) {
  for (const [before, after] of texts) {
    const parts = page.split(before);
    if (parts.length !== 2) throw new Error(`web/${name} does not hold this exactly once, for the text on its right to take its place: ${before}`);
    page = parts.join(after);
  }
  return page;
}

/**
 * The text of a page as the site serves it. `heldBack` is whether color is held back on it: the code's own switch
 * (WR-85); `server` whether the page has the library's server part to send to: whether LIBRARY_SERVER gives an
 * address (LB-02). Each holds unless a test asks for one reading or the other.
 */
export function pageText(root, name, heldBack = undefined, server = undefined) {
  if (name === 'licenses.html') return licencesHtml(root);
  let page = name === 'about.html' ? aboutHtml(root) : fs.readFileSync(path.join(root, 'web', name), 'utf8');
  if (Object.hasOwn(COLOR_ON, name) && !(heldBack ?? colorHeldBack(root))) page = withTexts(COLOR_ON[name], name, page);
  if (Object.hasOwn(SERVER_ON, name) && (server ?? libraryServer(root) !== null)) page = withTexts(SERVER_ON[name], name, page);
  return page;
}

/**
 * WR-82, WR-83: the gallery's pictures, by their path on the site, in the
 * page's order. The gallery page is the only place they are listed, each with
 * its caption, so the site ships the pictures that page shows. Each comes from
 * the same path under web/.
 */
export function galleryPictures(root) {
  const pictures = [...pageText(root, 'gallery.html').matchAll(/<img\s[^>]*?\bsrc="([^"]*)"/g)].map((m) => m[1]);
  for (const name of pictures) {
    if (!/^gallery\/[\w-]+\.\w+$/.test(name)) throw new Error(`web/gallery.html shows ${name}, which is not a file in gallery/`);
  }
  return pictures;
}

/**
 * LB-31: an entry's id, from its name in the library: in lower case, each run of characters other than a to z and 0
 * to 9 made one hyphen, with no hyphen at either end, as in sunlu-pla-meta-white-bambu-x1c-202-0-4.
 */
export function libraryId(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** LB-31: the library's order, by name, ignoring case first, then as written; each compared by its UTF-16 code units, the same on every computer. */
export function byName(a, b) {
  const [la, lb] = [a.toLowerCase(), b.toLowerCase()];
  return la < lb ? -1 : la > lb ? 1 : a < b ? -1 : a > b ? 1 : 0;
}

/**
 * LB-31: the library on the site, from `folder` (library/ in the repository): library/index.json, which reads
 * `{"lithophunLibrary": 1, "entries": [...]}` with the content of each entry file, `<id>.json`, ordered by name,
 * written as JSON.stringify(value, null, 2) writes it and a line break; and each entry's photo as library/<id>.jpg.
 * Both sites carry the same library (WR-85). A folder that is not there holds no entry. Its README.md stays out of the
 * site. Any other file there that is not an entry or the photo of one, or an entry that does not name its own id and
 * photo, stops the build, rather than ship it.
 */
export function libraryFiles(folder) {
  const files = new Map();
  const names = fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name !== 'README.md').sort() : [];
  const entries = [];
  for (const file of names) {
    const m = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.(json|jpg)$/.exec(file);
    if (!m) throw new Error(`library/${file} is not an entry's file, <id>.json, nor its photo, <id>.jpg`);
    const [, id, kind] = m;
    if (kind === 'jpg') {
      if (!names.includes(`${id}.json`)) throw new Error(`library/${file} is the photo of no entry: there is no library/${id}.json`);
      continue;
    }
    let entry;
    try {
      entry = JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'));
    } catch (error) {
      throw new Error(`library/${file} is not JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    const problem =
      typeof entry !== 'object' || entry === null || Array.isArray(entry) || entry.lithophunProfile !== 1 ? 'is not a profile file'
      : typeof entry.name !== 'string' || libraryId(entry.name) !== id ? `is named ${JSON.stringify(entry.name)}, whose id is not ${id}`
      : entry.photo !== `${id}.jpg` ? `gives the photo ${JSON.stringify(entry.photo)}, not ${id}.jpg`
      : !names.includes(`${id}.jpg`) ? `has no photo: there is no library/${id}.jpg`
      : !Array.isArray(entry.points) || !Array.isArray(entry.corners) ? 'has no points or no corners'
      : entry.library?.license !== 'CC0-1.0' ? 'is not given to the public domain: its "library" has no "license": "CC0-1.0"'
      : !/^\d{4}-\d{2}-\d{2}$/.test(String(entry.library?.added)) ? 'has no date of approval in its "library"\'s "added"'
      : null;
    if (problem) throw new Error(`library/${file} ${problem}`);
    entries.push(entry);
    files.set(`library/${id}.jpg`, fs.readFileSync(path.join(folder, `${id}.jpg`)));
  }
  entries.sort((a, b) => byName(a.name, b.name));
  files.set('library/index.json', Buffer.from(`${JSON.stringify({ lithophunLibrary: 1, entries }, null, 2)}\n`, 'utf8'));
  return files;
}

/** Every module the entry modules reach through static imports and re-exports, as paths relative to root, sorted. */
export function reachableModules(root, entries = ENTRY_MODULES) {
  const seen = new Set();
  const queue = entries.map((e) => path.posix.normalize(e));
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    const full = path.join(root, file);
    if (!fs.existsSync(full)) throw new Error(`module ${file} is missing; build first`);
    seen.add(file);
    const text = fs.readFileSync(full, 'utf8');
    for (const m of text.matchAll(/(?:^|[;\s])(?:import|export)\s*(?:[^'";]*?\sfrom\s*)?['"](\.{1,2}\/[^'"]+)['"]/gm)) {
      queue.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1])));
    }
  }
  return [...seen].sort();
}

export const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/**
 * Writes the site to `out` (emptied first): the pages, the assets and
 * `_headers` at the top, the gallery's pictures in gallery/, the filament
 * library in library/ (LB-31), the reachable
 * modules at their own paths, the kernel in kernel/, and files.sha256 listing
 * every file. Returns the list. Two runs from the same build give the same
 * files (WR-71).
 */
export function assembleSite(root, out) {
  fs.rmSync(out, { recursive: true, force: true });
  const files = new Map();
  for (const name of PAGES) files.set(name, Buffer.from(pageText(root, name), 'utf8'));
  for (const name of galleryPictures(root)) files.set(name, fs.readFileSync(path.join(root, 'web', name)));
  for (const [name, source] of Object.entries(ASSETS)) files.set(name, fs.readFileSync(path.join(root, source)));
  for (const file of reachableModules(root)) files.set(file, fs.readFileSync(path.join(root, file)));
  for (const [name, source] of Object.entries(KERNEL_FILES)) files.set(name, fs.readFileSync(path.join(root, source)));
  for (const [name, bytes] of libraryFiles(path.join(root, 'library'))) files.set(name, bytes); // LB-31
  files.set('_headers', Buffer.from(headersFile(pagePolicy(pageText(root, 'index.html'))), 'utf8'));
  const names = [...files.keys()].sort();
  for (const name of names) {
    const target = path.join(out, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, files.get(name));
  }
  const list = names.map((name) => `${sha256(files.get(name))}  ${name}`).join('\n') + '\n';
  fs.writeFileSync(path.join(out, 'files.sha256'), list);
  return names.map((name) => ({ name, bytes: files.get(name).length, sha256: sha256(files.get(name)) }));
}
