// The public site's files (WR-10, WR-71 and
// WR-72): the pages, the modules they reach, the parts kernel's two files, the
// Licenses page with the project's and the kernel's licence texts in it
// (SR-42, WR-78), the About page with its two addresses (WR-73, WR-74), the
// gallery page and the pictures it lists (WR-82, WR-83), the
// dome's preset maps (DM-82, DM-89), and `_headers`, the headers
// a static host such as Cloudflare Pages sends (SR-29). No file lies under a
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
 * where each comes from here: the dome's preset maps, inputs P4 and D1 to D10,
 * each loaded only when its preset is first chosen (DM-82, DM-89).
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
});

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * WR-72, SR-42: the Licenses page, with the project's LICENSE file, the
 * kernel's own LICENSE file and the kernel's version filled in.
 */
export function licencesHtml(root) {
  const template = fs.readFileSync(path.join(root, 'web/licenses.html'), 'utf8');
  const project = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
  const licence = fs.readFileSync(path.join(root, 'node_modules/manifold-3d/LICENSE'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/manifold-3d/package.json'), 'utf8'));
  for (const mark of ['<!-- PROJECT-LICENCE -->', '<!-- KERNEL-LICENCE -->', ...Object.keys(KERNEL_NOTICES)]) {
    if (!template.includes(mark)) throw new Error(`web/licenses.html has no ${mark} mark`);
  }
  let page = template
    .replace('<!-- PROJECT-LICENCE -->', escapeHtml(project))
    .replace('<!-- KERNEL-LICENCE -->', escapeHtml(licence))
    .replaceAll('<!-- KERNEL-VERSION -->', escapeHtml(String(pkg.version)));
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

/** The text of a page as the site serves it. */
export function pageText(root, name) {
  if (name === 'licenses.html') return licencesHtml(root);
  if (name === 'about.html') return aboutHtml(root);
  return fs.readFileSync(path.join(root, 'web', name), 'utf8');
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
 * `_headers` at the top, the gallery's pictures in gallery/, the reachable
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
