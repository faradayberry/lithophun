// Serves Lithophun's pages on http://127.0.0.1:8080/ (this computer only).
//
// Usage:
//   node tools/serve.mjs [port]                 the working copy, laid out as the site is
//   node tools/serve.mjs [port] site            the built site (tools/build-site.mjs), as plain static files
//   ... --host ADDRESS                          listen on ADDRESS instead (SR-24)
//
// It listens on 127.0.0.1, this computer only, unless --host gives another
// address. The container gives 0.0.0.0, all of its own addresses, so that
// `docker run -p` can reach it.
//
// An address the site lacks gets the site's 404.html with status 404 (WR-79),
// as Cloudflare Pages serves it.
//
// In the working copy the site's pages (web/index.html, style.css, check.html,
// gallery.html, 404.html, and about.html and licenses.html made from their
// templates), the gallery's pictures (from web/gallery/, WR-83), its assets
// the presets' pictures, from inputs/), the filament library (library/index.json
// made from library/, with its photos, LB-31) and the parts kernel (in kernel/,
// from its installed package, SR-28) are served where the public site has
// them, and only build/ is served besides. The main page and the About page offer color or hold it back as the
// built code does (WR-85), so build first. The pages are cross-origin isolated (COOP and COEP),
// which gives them the finest timer resolution the browser offers. Nothing is
// cached.
//
// SR-25: every response of the built site carries a content security policy
// as a header: WR-12's, the page's, for every page and file, and for each
// script a page starts as a worker the same with 'unsafe-eval' added to
// script-src, since a worker's policy is its script's header and the kernel's
// generated bindings build functions from strings; connect-src and every
// other directive still bind the worker. A page's own meta tag applies as
// well, so the Gallery, About and Licenses pages still run no script. The site's `_headers` gives
// a static host the same headers (SR-29); it is never served.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSETS, galleryPictures, KERNEL_FILES, libraryFiles, PAGES, pagePolicy, pageText, SITE_HEADERS, WORKER_SCRIPTS, workerPolicy } from './site-files.mjs';

export { pagePolicy, workerPolicy };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.md': 'text/plain; charset=utf-8',
  '.sha256': 'text/plain; charset=utf-8',
};
/** The server's headers: the site's (SR-25, SR-29), and no caching. */
const BASE_HEADERS = { 'Cache-Control': 'no-store', ...SITE_HEADERS };

/**
 * SR-25, SR-29: the built site's policy for each path: WR-12's, from the
 * page's meta tag, and for each worker script the same with 'unsafe-eval'.
 */
export function sitePolicies(siteDir) {
  const page = pagePolicy(fs.readFileSync(path.join(siteDir, 'index.html'), 'utf8'));
  const worker = workerPolicy(page);
  return (relative) => (WORKER_SCRIPTS.includes(relative) ? worker : page);
}

/**
 * Starts the server: the built site in `siteDir`, or else the working copy in
 * `root`, which also serves the folders `alsoServe` names. Returns the server.
 * `quiet` leaves out the lines it prints once listening.
 */
export function startServer({ root = ROOT, port = 8080, host = '127.0.0.1', siteDir = null, alsoServe = [], quiet = false } = {}) {
  const allowed = ['build/', ...alsoServe];
  siteDir = siteDir ? path.resolve(siteDir) : null;
  const policyFor = siteDir ? sitePolicies(siteDir) : null;
  /** The headers of a response for this path: the built site's carry its policy (SR-25). */
  const headersFor = (relative) => (policyFor ? { ...BASE_HEADERS, 'Content-Security-Policy': policyFor(relative) } : BASE_HEADERS);
  const headers = headersFor('');

  /**
   * WR-79: an address the site lacks gets the site's 404.html, with status 404, as Cloudflare Pages serves it: the
   * built site's own file, or in the working copy the page from web/.
   */
  function notFound(res, req, own = headers) {
    let body;
    try {
      body = siteDir ? fs.readFileSync(path.join(siteDir, '404.html')) : Buffer.from(pageText(root, '404.html'), 'utf8');
    } catch {
      body = Buffer.from('not found', 'utf8');
    }
    res.writeHead(404, { ...own, 'Content-Type': types['.html'], 'Content-Length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  function sendFile(res, req, file, relative = '') {
    const own = headersFor(relative);
    fs.stat(file, (error, stat) => {
      if (error || !stat.isFile()) {
        notFound(res, req, own);
        return;
      }
      res.writeHead(200, { ...own, 'Content-Type': types[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': stat.size });
      if (req.method === 'HEAD') res.end();
      else fs.createReadStream(file).pipe(res);
    });
  }

  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, headers).end();
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
    } catch {
      res.writeHead(400, headers).end();
      return;
    }
    let relative = path.posix.normalize(pathname).replace(/^\/+/, '');
    if (relative.includes('..')) {
      notFound(res, req);
      return;
    }
    if (siteDir) {
      // The built site: every file under it, as any static host would serve it, but `_headers`, a host's own (SR-29).
      if (relative.endsWith('/') || relative === '') relative += 'index.html';
      const file = path.resolve(siteDir, relative);
      if (!file.startsWith(siteDir + path.sep) || relative.toLowerCase() === '_headers') {
        notFound(res, req);
        return;
      }
      sendFile(res, req, file, relative);
      return;
    }
    // The working copy. The page used to live at /web/; it is now at the top.
    if (relative === 'web' || relative.startsWith('web/')) {
      res.writeHead(302, { ...headers, Location: '/' }).end();
      return;
    }
    if (relative === '') relative = 'index.html';
    if (PAGES.includes(relative)) {
      let status = 200, type = types[path.extname(relative)], page;
      try {
        page = pageText(root, relative);
      } catch (error) {
        // Such as a page asked for before the first build: the answer says what is missing, and the server goes on.
        [status, type, page] = [500, types['.md'], `${error instanceof Error ? error.message : String(error)}\n`];
      }
      const body = Buffer.from(page, 'utf8');
      res.writeHead(status, { ...headers, 'Content-Type': type, 'Content-Length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    if (relative.startsWith('gallery/') && galleryPictures(root).includes(relative)) {
      sendFile(res, req, path.join(root, 'web', relative)); // WR-83: the pictures the gallery page shows
      return;
    }
    if (Object.hasOwn(ASSETS, relative)) {
      sendFile(res, req, path.join(root, ASSETS[relative]));
      return;
    }
    if (relative.startsWith('library/')) {
      // LB-31: the library as the site has it, made again at each request from library/.
      let library;
      try {
        library = libraryFiles(path.join(root, 'library'));
      } catch (error) {
        const body = Buffer.from(`${error instanceof Error ? error.message : String(error)}\n`, 'utf8');
        res.writeHead(500, { ...headers, 'Content-Type': types['.md'], 'Content-Length': body.length });
        res.end(req.method === 'HEAD' ? undefined : body);
        return;
      }
      const body = library.get(relative);
      if (!body) {
        notFound(res, req);
        return;
      }
      res.writeHead(200, { ...headers, 'Content-Type': types[path.extname(relative)], 'Content-Length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    if (Object.hasOwn(KERNEL_FILES, relative)) {
      sendFile(res, req, path.join(root, KERNEL_FILES[relative])); // SR-28: kernel/, from the installed package
      return;
    }
    const file = path.resolve(root, relative);
    if (!file.startsWith(root + path.sep) || !allowed.some((prefix) => relative.startsWith(prefix))) {
      notFound(res, req);
      return;
    }
    sendFile(res, req, file);
  });

  server.listen(port, host, () => {
    if (quiet) return;
    const shown = host === '0.0.0.0' || host === '::' ? 'localhost' : host.includes(':') ? `[${host}]` : host;
    console.log(`Serving ${siteDir ?? root} on ${host}, port ${port}`);
    console.log(`Lithophun: http://${shown}:${port}/`);
    console.log('Press Ctrl+C to stop.');
  });
  return server;
}

/**
 * Ctrl+C (SIGINT) and `docker stop` (SIGTERM) close the server and end the
 * process at once, with exit code 0. In the container the server is the first
 * process, for which Node sets no handler of its own, so without these it
 * would ignore both. `proc` is the process, or a stand-in for the tests.
 */
export function stopOnSignals(server, proc = process) {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    proc.on(signal, () => {
      server.close();
      server.closeAllConnections();
      proc.exit(0);
    });
  }
}

/** The command line: [port] [site folder] [--host ADDRESS]. */
export function serverOptions(argv, root = ROOT) {
  const words = [...argv];
  let host = '127.0.0.1';
  const at = words.indexOf('--host');
  if (at >= 0) {
    host = words[at + 1];
    if (!host || host.startsWith('--')) throw new Error('--host needs an address, such as 127.0.0.1 or 0.0.0.0');
    words.splice(at, 2);
  }
  const unknown = words.find((w) => w.startsWith('--'));
  if (unknown) throw new Error(`unknown option ${unknown}; the options are [port] [site folder] [--host ADDRESS]`);
  const port = Number(words[0] ?? 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`the port ${words[0]} is not a port number`);
  return { root, port, host, siteDir: words[1] ? path.resolve(root, words[1]) : null };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let options;
  try {
    options = serverOptions(process.argv.slice(2));
  } catch (error) {
    console.error(String(error instanceof Error ? error.message : error));
    process.exit(2);
  }
  stopOnSignals(startServer(options));
}
