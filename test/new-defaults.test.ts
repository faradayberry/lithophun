// New defaults (ND-01 to ND-04): the nightlight shade's measurements from a project saved from the site, and the cylinder's
// hub hole and fitter thickness. NX-01: the defaults in Node and on the page, whose reset buttons write each box's own
// value; the ranges as they were; the Node command's help; and projects opening as they were saved. NX-02 is the
// Mona Lisa nightlight's MA-02 (test/picture-preset-files.test.ts) and the Great Wave's GX-02
// (test/great-wave-files.test.ts), both at these defaults. Where an earlier test's numbers were worked out at the
// old measurements, that test names them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';

import { crc32 } from '../src/crc32.js';
import { bottomBand, CYLINDER_DEFAULTS, type CylinderSettings } from '../src/cylinder.js';
import { derive, NIGHTLIGHT_DEFAULTS } from '../src/nightlight.js';
import { GENERIC_WHITE } from '../src/profile.js';
import { projectBytes, readProject, SHAPE_FIELDS, type Project, type ProjectShape } from '../src/project.js';
import { numericSetting } from '../src/ui-settings.js';

const text = async (path: string) => new TextDecoder().decode(await readFile(path));

/** The two shapes' defaults before 16 December 2026, written out as they were. */
const SHADE_BEFORE = {
  width: 60, height: 80, lock: false, baseDiameter: 18, clip: 'c', openingAngle: 130, clipHeight: 1.5, clipWall: 2.0, standoff: 22, webHeight: 6,
  shoulder: 4, cornerRadius: 6, fit: 'keep', orientation: 'upright', tMin: 0.8, tMax: 3.0, pitch: 0.2, brightness: 0, contrast: 0, gamma: 1,
  polarity: 'positive', curve: 'linear', profile: GENERIC_WHITE, borderStyle: 'thick', borderWidth: 2.0, borderThickness: undefined, lineWidth: 0.4,
};
const CYLINDER_BEFORE = {
  diameter: 80, height: 100, fit: 'keep', tMin: 0.8, tMax: 3.0, pitch: 0.2, brightness: 0, contrast: 0, gamma: 1, polarity: 'positive', curve: 'linear',
  profile: GENERIC_WHITE, borderStyle: 'thick', borderWidth: 2.0, borderThickness: undefined, divider: 2.0, facingAngle: 0, lineWidth: 0.4,
  reliefSide: 'outside', repeat: 1, fitDiameter: false, fitter: true, hubHole: 30, hubWidth: 5, fitterThickness: 3, spokeWidth: 6,
};
/** ND-01, ND-02: what changes. */
const SHADE_NEW = { openingAngle: 120, clipHeight: 2, clipWall: 2.5, standoff: 20, cornerRadius: 4 };
const CYLINDER_NEW = { height: 120, hubHole: 42, fitterThickness: 5 };

test('ND-01, ND-02, NX-01: the shade\'s and the cylinder\'s new defaults, every other default as it was, and their ranges as they were', () => {
  assert.deepEqual({ ...NIGHTLIGHT_DEFAULTS }, { ...SHADE_BEFORE, ...SHADE_NEW });
  assert.equal(NIGHTLIGHT_DEFAULTS.pitch, 0.2, 'the pitch stays 0.2 mm');
  assert.deepEqual({ ...CYLINDER_DEFAULTS }, { ...CYLINDER_BEFORE, ...CYLINDER_NEW });
  for (const [id, lo, hi] of [['height', 10, 400], ['nl-opening', 60, 160], ['nl-clip-height', 0.8, 20], ['nl-wall', 1.2, 4], ['nl-standoff', 7.1, 80], ['nl-corner', 0, 12], ['hub-hole', 5, 150], ['fitter-thickness', 1, 10]] as const) {
    const s = numericSetting(id);
    assert.deepEqual([s.lo, s.hi], [lo, hi], id);
  }
  // Each is inside its range at the others' defaults: the standoff from r_o + max(2, c_s), 8.9 + 2.5 + 4 = 15.4 mm.
  const { innerRadius, outerRadius, web } = derive(NIGHTLIGHT_DEFAULTS);
  assert.deepEqual([innerRadius, outerRadius], [8.9, 11.4]);
  assert.ok(NIGHTLIGHT_DEFAULTS.standoff >= outerRadius + Math.max(2, NIGHTLIGHT_DEFAULTS.shoulder));
  assert.equal(web, true, 'the web still joins the plate to the panel');
  // ND, "What was found": the cylinder's bottom band is 6 mm, the larger of the 2 mm border and the fitter thickness and 1 mm.
  assert.equal(bottomBand(CYLINDER_DEFAULTS as CylinderSettings), 6);
});

test('NX-01: on the page, each setting of both shapes starts at its default, so that each reset button, which writes the box\'s own value, sets the new one', async () => {
  const html = await text('web/index.html');
  const core: Partial<Record<ProjectShape, Record<string, unknown>>> = { cylinder: { ...CYLINDER_DEFAULTS }, nightlight: { ...NIGHTLIGHT_DEFAULTS } };
  let checked = 0;
  for (const shape of ['cylinder', 'nightlight'] as const) {
    for (const f of SHAPE_FIELDS[shape]) {
      const want = core[shape]![f.key];
      if (f.kind === 'number') {
        const box = new RegExp(`<input id="${f.id}" type="text" inputmode="decimal" value="([^"]*)" autocomplete="off">`).exec(html);
        assert.ok(box, f.id);
        assert.equal(Number(box[1]), want, `${shape}: ${f.id}`);
      } else if (f.kind === 'choice') {
        const on = [...html.matchAll(new RegExp(`<input type="radio" name="${f.id}" value="([^"]+)"( checked)?`, 'g'))].filter((m) => m[2]).map((m) => m[1]);
        assert.deepEqual(on, [String(want)], `${shape}: ${f.id}`);
      } else if (f.kind === 'switch') {
        const box = new RegExp(`<input id="${f.id}" type="checkbox"[^>]*>`).exec(html);
        assert.ok(box, f.id);
        assert.equal(/\schecked\b/.test(box[0]), want, `${shape}: ${f.id}`);
      } else continue; // border thickness follows t_max (C-13)
      checked++;
    }
  }
  assert.ok(checked >= 25, `${checked} settings`);
  // The page's own default for a box is its value as the page holds it, which is what a reset writes back (PJ-01).
  const main = await text('web/main.ts');
  assert.match(main, /return derived === null \? \$<HTMLInputElement>\(s\.id\)\.defaultValue : String\(\+derived\.toFixed\(2\)\);/);
});

test('NX-01, ND-04: the Node command shares the new defaults and says so in its help; nothing else in it changes', () => {
  const help = spawnSync(process.execPath, ['build/src/cli/lithophun.js', '--help'], { encoding: 'utf8' });
  const out = help.stdout + help.stderr;
  for (const [option, range] of [['--opening DEG', '(60 to 160, default 120)'], ['--clip-height MM', '(0.8 to 20, default 2)'], ['--clip-wall MM', '(1.2 to 4, default 2.5)'], ['--standoff MM', '(default 20)'], ['--corner-radius MM', '(0 to 12, default 4)'], ['--fitter-thickness MM', '(1 to 10, default 5)']] as const) {
    const line = out.split('\n').find((l) => l.trim().startsWith(option));
    assert.ok(line?.trimEnd().endsWith(range), `${option}: ${line}`);
  }
  assert.match(out, /\(5 to 150, default 42, provisional\)/);
  assert.match(out, /^ {2}--height MM {10}\(10 to 400, default 120\)$/m, 'the cylinder\'s height (ND-02 v1.1)');
});

/** A small 8-bit grey PNG, for a project's photo. */
function greyPng(width: number, height: number): Uint8Array {
  const chunk = (name: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(name), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const head = new Uint8Array(13);
  new DataView(head.buffer).setUint32(0, width);
  new DataView(head.buffer).setUint32(4, height);
  head[8] = 8; // 8 bits, grey (color type 0)
  const raw = new Uint8Array((1 + width) * height).fill(128);
  for (let y = 0; y < height; y++) raw[y * (1 + width)] = 0;
  const parts = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', new Uint8Array(deflateSync(raw))), chunk('IEND', new Uint8Array())];
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    png.set(p, at);
    at += p.length;
  }
  return png;
}

test('ND-04: a project keeps its own settings: one saved with the old measurements opens with them, and one saved now with the new ones', async () => {
  const photo = { file: 'grey.png', bytes: greyPng(30, 40), width: 30, height: 40 };
  const tone = { tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1, curve: 'linear', polarity: 'positive', profile: GENERIC_WHITE };
  const lighting = { lampInPlace: true, lampZ: null, socketShade: 30, backlight: true, level: 5, lampTemperature: 6500, filamentColour: '#ffffff' };
  for (const [shape, before, now] of [['nightlight', SHADE_BEFORE, NIGHTLIGHT_DEFAULTS], ['cylinder', CYLINDER_BEFORE, CYLINDER_DEFAULTS]] as const) {
    for (const values of [before, now] as Record<string, unknown>[]) {
      const settings = Object.fromEntries(SHAPE_FIELDS[shape].map((f) => [f.key, values[f.key]]));
      const project = { shape, settings, tone, lighting, format: '3mf', photo } as unknown as Project;
      const opened = await readProject(await projectBytes(project));
      assert.deepEqual(opened.settings, settings, `${shape}: as saved`);
    }
  }
});
