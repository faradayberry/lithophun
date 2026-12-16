// WR-70, WR-71: one command builds the public site and runs every test, from
// a fresh clone of the repository.
//
//   node tools/build-site.mjs        (or: npm run site)
//
// 1. Checks the stored packages in vendor/ against the sizes and SHA-256
//    values in vendor/PACKAGES.md (SR-06), then installs them with
//    `npm ci --offline`, which also checks the sha512 values in
//    package-lock.json. Nothing is fetched; every step after this one works
//    with the network off.
// 2. Compiles the TypeScript.
// 3. Runs every test, the short random-settings run (WR-61) included.
// 4. Writes the site to site/: the pages, the gallery's pictures, the presets'
//    pictures, the filament library, the modules the pages load, the parts
//    kernel and `_headers`, and
//    site/files.sha256 listing every file. The published site is this folder
//    and nothing else (WR-71).
//
// `--no-tests` skips step 3, as the container's build does (SR-22); the site
// is the same. `--site-only` skips steps 1 to 3, for reassembling a site from
// a finished build.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleSite, sha256 } from './site-files.mjs';
import { storedPackages } from './packages.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const siteOnly = process.argv.includes('--site-only');
const noTests = process.argv.includes('--no-tests');

function step(title) {
  console.log(`\n== ${title}`);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.status !== 0) {
    console.error(`\nFAILED: ${[command, ...args].join(' ')} (exit ${result.status ?? result.signal})`);
    process.exit(1);
  }
}

if (!siteOnly) {
  step('1. Stored packages (vendor/) and offline install');
  const packages = storedPackages(root);
  const stored = fs.readdirSync(path.join(root, 'vendor')).filter((name) => name.endsWith('.tgz')).sort();
  const listed = packages.map((p) => p.file).sort();
  if (stored.join('\n') !== listed.join('\n')) {
    console.error(`vendor/ holds ${stored.join(', ') || 'no package'}, but vendor/PACKAGES.md lists ${listed.join(', ') || 'none'}`);
    process.exit(1);
  }
  for (const p of packages) {
    const bytes = fs.readFileSync(path.join(root, 'vendor', p.file));
    const actual = sha256(bytes);
    if (bytes.length !== p.bytes || actual !== p.sha256) {
      console.error(`vendor/${p.file}: ${bytes.length} bytes with SHA-256 ${actual}, where vendor/PACKAGES.md gives ${p.bytes} bytes with SHA-256 ${p.sha256}`);
      process.exit(1);
    }
    console.log(`vendor/${p.file}: size and SHA-256 match vendor/PACKAGES.md`);
  }
  // npm is a .cmd script on Windows, so it runs through the shell there.
  run('npm', ['ci', '--offline', '--no-audit', '--no-fund', '--ignore-scripts'], { shell: process.platform === 'win32' });

  step('2. Compile');
  run(process.execPath, [path.join('node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.json']);

  if (noTests) {
    step('3. Every test: skipped (--no-tests)');
  } else {
    step('3. Every test');
    run(process.execPath, ['--test', 'build/test/**/*.test.js']);
  }
}

step('4. The site');
const files = assembleSite(root, path.join(root, 'site'));
const total = files.reduce((s, f) => s + f.bytes, 0);
for (const f of files) console.log(`${f.sha256}  ${String(f.bytes).padStart(9)}  ${f.name}`);
const list = fs.readFileSync(path.join(root, 'site', 'files.sha256'));
console.log(`\n${files.length} files, ${total.toLocaleString('en-US')} bytes, in site/.`);
console.log(`SHA-256 of site/files.sha256: ${sha256(list)} (the same in every run from the same commit, WR-71)`);
