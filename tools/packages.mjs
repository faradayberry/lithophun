// SR-06: the stored packages, as vendor/PACKAGES.md lists them, read from its
// table of stored packages. The build command (tools/build-site.mjs) checks
// vendor/ against them before it installs anything.

import fs from 'node:fs';
import path from 'node:path';

/**
 * The rows of vendor/PACKAGES.md's table of stored packages: each file's name,
 * package, version, licence, source address, size in bytes, SHA-256 and
 * whether it ships.
 */
export function storedPackages(root) {
  const lines = fs.readFileSync(path.join(root, 'vendor', 'PACKAGES.md'), 'utf8').split('\n');
  const head = lines.findIndex((line) => line.startsWith('| File |'));
  if (head < 0) throw new Error('vendor/PACKAGES.md has no table of stored packages');
  const split = (line) => line.split('|').slice(1, -1).map((cell) => cell.trim());
  const columns = split(lines[head]);
  const rows = [];
  for (let i = head + 2; i < lines.length && lines[i].startsWith('|'); i++) {
    const cells = split(lines[i]);
    const cell = (name) => {
      const k = columns.indexOf(name);
      if (k < 0 || cells[k] === undefined) throw new Error(`vendor/PACKAGES.md: its table has no column "${name}"`);
      return cells[k];
    };
    rows.push({
      file: cell('File').replace(/`/g, ''),
      name: cell('Package'),
      version: cell('Version'),
      licence: cell('License'), // WR-78: the column's heading in American spelling
      source: cell('Source'),
      bytes: Number(cell('Size, bytes').replace(/,/g, '')),
      sha256: cell('SHA-256').replace(/`/g, ''),
      ships: cell('Ships?'),
    });
  }
  return rows;
}
