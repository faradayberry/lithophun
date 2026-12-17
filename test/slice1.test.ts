// Slice 1 acceptance tests for the cylinder with one photo, 3MF and STL:
// AC-03, AC-10, AC-13 (one photo), AC-15, AC-18; plus EX-02 and the PNG decoder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, open, readFile } from 'node:fs/promises';
import { deflateSync, inflateSync } from 'node:zlib';

import { buildCylinder, jobName, type CylinderModel, type CylinderSettings } from '../src/cylinder.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { signedVolume } from '../src/checks.js';
import { exportMesh, ExportRefused, type ExportFormat } from '../src/export.js';
import { decodePng, type Rgba8 } from '../src/png.js';
import { crc32 } from '../src/crc32.js';
import { MemorySink, type ByteSink } from '../src/sink.js';
import { PYTHON, SKIP_WITHOUT_PYTHON } from './python.js';

const OUT = 'build/test-out';
const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';

function solid(width: number, height: number, r: number, g = r, b = r, a = 255): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let o = 0; o < data.length; o += 4) {
    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
    data[o + 3] = a;
  }
  return { width, height, data };
}

function fileSink(path: string): () => Promise<ByteSink> {
  return async () => {
    const handle = await open(path, 'w');
    return { write: async (c) => void (await handle.write(c)), close: () => handle.close() };
  };
}

function readback(file: string, ...args: string[]): Record<string, unknown> {
  const run = spawnSync(PYTHON ?? 'python', ['-I', 'tools/readback.py', file, ...args], { encoding: 'utf8' });
  assert.equal(run.error, undefined, `python did not start: ${run.error?.message}`);
  const lines = run.stdout.trim().split('\n');
  const result = JSON.parse(lines[lines.length - 1]) as Record<string, unknown>;
  assert.deepEqual(result.problems, [], `read-back problems: ${run.stdout}${run.stderr}`);
  return result;
}

const fullCheck = (model: CylinderModel) =>
  validate(model.mesh, { thickness: model.thickness, tMin: model.settings.tMin, selfIntersection: checkSelfIntersection });

/** Slice 1's cylinder: the lamp fitter, on by default since the cylinder lamp addendum, is turned off. */
const slice1 = (photo: Rgba8, settings: Partial<CylinderSettings> = {}) => buildCylinder(photo, { fitter: false, ...settings });

test('AC-03: Linear curve at defaults gives 3.000, 0.800 and 1.896 mm', async () => {
  for (const [grey, expected] of [[0, 3.0], [255, 0.8], [128, 1.896]] as const) {
    const model = await slice1(solid(64, 64, grey));
    const { s0, s1, z1 } = model.layout;
    let photoSamples = 0;
    for (let k = 0; k < model.thickness.length; k++) {
      // Where the photo has come out of its border at its sides and under its top, and beside the groove at the back (CE-02
      // to CE-04), the curve alone gives the thickness, and the border is as thick as its setting.
      const H = model.settings.height, s = ((k % model.nU) * model.wrap) / model.nU, z = H - (Math.floor(k / model.nU) * H) / model.nV;
      if (model.inPhoto[k]) {
        if (Math.min(s - s0, s1 - s) < 1.5 || z1 - z < 3 - expected) continue;
        photoSamples++;
        assert.equal(model.thickness[k], expected, `grey ${grey}, sample ${k}`);
      } else if (Math.min(s, model.wrap - s) >= 0.5) {
        assert.equal(model.thickness[k], 3.0, 'border takes T_b = t_max');
      }
    }
    assert.ok(photoSamples > 200_000, `${photoSamples} photo samples`);
  }
});

test('AC-10: uniform photo, d 100, H 80, no border or divider, Fill', async () => {
  const settings: Partial<CylinderSettings> = { diameter: 100, height: 80, pitch: 0.2, borderWidth: 0, divider: 0, fit: 'fill' };
  const model = await slice1(solid(300, 200, 128), settings);
  assert.equal(model.triangles, 1_266_226);
  assert.equal(model.points, 633_113);
  assert.equal(model.mesh.indices.length / 3, 1_266_226);
  assert.equal(model.mesh.positions.length / 3, 633_113);
  assert.ok(model.inPhoto.every((v) => v === 1), 'every sample takes the photo');

  // No point doubled at the seam, nor anywhere else.
  const p = model.mesh.positions;
  const seen = new Set<string>();
  for (let i = 0; i < p.length; i += 3) seen.add(`${p[i].toFixed(6)},${p[i + 1].toFixed(6)},${p[i + 2].toFixed(6)}`);
  assert.equal(seen.size, 633_113);

  // Volume within 0.1% of M-42.
  const t = 1.896, nU = model.nU, R = 50, H = 80;
  const expected = 0.5 * nU * Math.sin((2 * Math.PI) / nU) * ((R + t) ** 2 - R ** 2) * H;
  const volume = signedVolume(model.mesh);
  assert.ok(Math.abs(volume - expected) / expected < 0.001, `volume ${volume}, M-42 ${expected}`);

  const validation = fullCheck(model);
  assert.ok(validation.pass, String(validation.failed));
});

test('AC-13: a 2:1 photo on the cylinder of AC-11, Keep proportions and Fill', async () => {
  const base: Partial<CylinderSettings> = { diameter: 100, height: 80, borderWidth: 2, divider: 2 };
  const photo = solid(2000, 1000, 100);

  const keep = await slice1(photo, { ...base, fit: 'keep' });
  const colPitch = keep.wrap / keep.nU;
  const rowPitch = 80 / keep.nV;
  assert.ok(Math.abs(keep.layout.s1 - keep.layout.s0 - 152) < 1e-9);
  assert.ok(Math.abs(keep.layout.z1 - keep.layout.z0 - 76) < 1e-9);
  assert.ok(Math.abs((keep.layout.s0 + keep.layout.s1) / 2 - keep.wrap / 2) < 1e-9, 'centred on s = C / 2, the front');
  const midRow = Math.floor(keep.nV / 2);
  const midCol = Math.floor(keep.nU / 2);
  let cols = 0, rows = 0;
  for (let i = 0; i < keep.nU; i++) cols += keep.inPhoto[midRow * keep.nU + i];
  for (let j = 0; j <= keep.nV; j++) rows += keep.inPhoto[j * keep.nU + midCol];
  // Within one grid step on each axis. Columns are half-open (CY-18: s0 ≤ s < s1), so each
  // stands for one step of wrap; rows include both ends, so the height is their span.
  const width = cols * colPitch;
  const height = (rows - 1) * rowPitch;
  assert.ok(Math.abs(width - 152) <= colPitch + 1e-9, `photo spans ${width} mm of wrap`);
  assert.ok(Math.abs(height - 76) <= rowPitch + 1e-9, `photo spans ${height} mm in height`);
  // PF-01: aspect on the smooth face equals the photo's, to within one grid step.
  assert.ok(Math.abs(width / height - 2) <= (colPitch + 2 * rowPitch) / 76 + 1e-9, `aspect ${width / height}`);

  const fill = await slice1(photo, { ...base, fit: 'fill' });
  const C = fill.wrap;
  assert.ok(Math.abs(fill.layout.s1 - fill.layout.s0 - (C - 2)) < 1e-9, 'spans the wrap less one divider');
  // No column of the photo lost: every source column gets weight from some sample (I-04, PF-05).
  const covered = new Uint8Array(photo.width);
  const fu = (photo.width * (C / fill.nU)) / (fill.layout.s1 - fill.layout.s0);
  const ru = Math.max(1, fu);
  let photoCols = 0;
  for (let i = 0; i < fill.nU; i++) {
    if (!fill.inPhoto[midRow * fill.nU + i]) continue;
    photoCols++;
    const s = (i * C) / fill.nU;
    const cu = (photo.width * (s - fill.layout.s0)) / (fill.layout.s1 - fill.layout.s0);
    for (let k = Math.max(0, Math.floor(cu - ru)); k <= Math.min(photo.width - 1, Math.ceil(cu + ru)); k++) {
      if (1 - Math.abs(k + 0.5 - cu) / ru > 0) covered[k] = 1;
    }
  }
  assert.ok(covered.every((v) => v === 1), 'every photo column is sampled');
  assert.ok(Math.abs(photoCols * (C / fill.nU) - (C - 2)) <= C / fill.nU);
});

async function exportJob(format: ExportFormat, path: string, settings: Partial<CylinderSettings>): Promise<{ triangles: number }> {
  const image = decodePng(await readFile(P1), inflateSync);
  const model = await slice1(image, settings);
  const validation = fullCheck(model);
  assert.ok(validation.pass, String(validation.failed));
  await exportMesh(model.mesh, validation, format, jobName(P1), fileSink(path));
  return { triangles: model.triangles };
}

test('AC-15: 3MF and STL of one job read back with the same count and volume', { skip: SKIP_WITHOUT_PYTHON }, async () => {
  await mkdir(OUT, { recursive: true });
  const settings: Partial<CylinderSettings> = { diameter: 30, height: 20 };
  const job = jobName(P1);
  const three = `${OUT}/${job}.3mf`;
  const stl = `${OUT}/${job}.stl`;
  const { triangles } = await exportJob('3mf', three, settings);
  await exportJob('stl', stl, settings);
  const a = readback(three, '--volume', '--triangles', String(triangles), '--bodies', '1');
  const b = readback(stl, '--volume', '--triangles', String(triangles));
  assert.equal(a.triangles, b.triangles);
  const va = a.volume as number, vb = b.volume as number;
  assert.ok(Math.abs(va - vb) / vb < 1e-6, `3MF volume ${va}, STL volume ${vb}`);
  assert.equal(b.bytes, 84 + 50 * triangles);
  assert.equal(b.header, 'Lithophun binary STL, mm'); // EX-07
  assert.deepEqual(a.metadata, { Title: job, Application: 'Lithophun' }); // EX-04
});

test('AC-18: the same job twice gives byte-identical files', async () => {
  const image = decodePng(await readFile(P1), inflateSync);
  for (const format of ['3mf', 'stl'] as const) {
    const runs: Uint8Array[] = [];
    for (let n = 0; n < 2; n++) {
      const model = await slice1(image, { diameter: 40, height: 30 });
      const validation = fullCheck(model);
      const sink = new MemorySink();
      await exportMesh(model.mesh, validation, format, jobName(P1), async () => sink);
      runs.push(sink.bytes());
    }
    assert.ok(runs[0].length > 1000);
    assert.deepEqual(runs[0], runs[1], format);
  }
});

test('EX-02: a mesh that fails the validator is refused before any file is opened', async () => {
  const model = await slice1(solid(64, 64, 128), { diameter: 30, height: 20 });
  model.mesh.indices.set([model.mesh.indices[1], model.mesh.indices[0]], 0); // flip one triangle
  const validation = fullCheck(model);
  assert.equal(validation.pass, false);
  assert.match(String(validation.failed), /^M-40: every edge/);
  let opened = false;
  await assert.rejects(
    exportMesh(model.mesh, validation, '3mf', 'x', async () => {
      opened = true;
      return new MemorySink();
    }),
    ExportRefused,
  );
  assert.equal(opened, false);
});

test('M-41: a relief point pushed through the smooth face is refused as a crossing', async () => {
  const model = await slice1(solid(64, 64, 128), { diameter: 30, height: 20 });
  const p = model.mesh.positions;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]);
    y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]);
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const k = 3 * (50 * model.nU + Math.floor(model.nU / 2)); // relief point of row 50, front column
  p[k] = cx + 0.8 * (p[k] - cx); // radius about 0.8 · 16.9 mm, inside the 15 mm smooth face
  p[k + 1] = cy + 0.8 * (p[k + 1] - cy);
  const validation = fullCheck(model);
  assert.equal(validation.pass, false);
  assert.match(String(validation.failed), /^M-41: no two triangles cross or overlap/);
  assert.ok(validation.checks.slice(0, 4).every((c) => c.pass), 'M-40 and the area check still pass');
});

test('EX-11: job and file names', () => {
  assert.equal(jobName('photos\\Garden photo (2).JPG'), 'Garden_photo__2_-cylinder');
  assert.equal(jobName(P1), 'P1-bad-cats-27970984816-cropped-2025-cylinder');
});

test('Refusals name their rule', async () => {
  const photo = solid(64, 64, 128);
  await assert.rejects(slice1(photo, { diameter: 19 }), /CY-01/);
  await assert.rejects(slice1(photo, { height: 401 }), /CY-02/);
  await assert.rejects(slice1(photo, { diameter: NaN }), /CY-01: diameter is not a number/);
  await assert.rejects(slice1(photo, { fit: 'stretch' as never }), /CY-04/);
});

// A minimal PNG writer for decoder tests: filter 0, not interlaced.
function png(width: number, height: number, colour: number, depth: number, rows: Uint8Array[], extra: [string, Uint8Array][] = []): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const v = new DataView(out.buffer);
    v.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  ihdr.set([depth, colour, 0, 0, 0], 8);
  const raw = new Uint8Array(rows.reduce((s, r) => s + 1 + r.length, 0));
  let o = 0;
  for (const r of rows) {
    raw[o++] = 0;
    raw.set(r, o);
    o += r.length;
  }
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), ...extra.map(([t, d]) => chunk(t, d)), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))];
  const file = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  o = 0;
  for (const p of parts) {
    file.set(p, o);
    o += p.length;
  }
  return file;
}

test('PNG decoder: RGB 8-bit, palette 4-bit with transparency, grey 16-bit, and P1', async () => {
  const rgb = decodePng(png(2, 1, 2, 8, [new Uint8Array([10, 20, 30, 200, 100, 0])]), inflateSync);
  assert.deepEqual(Array.from(rgb.data), [10, 20, 30, 255, 200, 100, 0, 255]);

  const palette = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255]);
  const pal = decodePng(png(3, 1, 3, 4, [new Uint8Array([0x01, 0x20])], [['PLTE', palette], ['tRNS', new Uint8Array([255, 128])]]), inflateSync);
  assert.deepEqual(Array.from(pal.data), [255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255]);

  const grey = decodePng(png(2, 1, 0, 16, [new Uint8Array([0xff, 0xff, 0x80, 0x00])]), inflateSync);
  assert.deepEqual(Array.from(grey.data), [255, 255, 255, 255, 128, 128, 128, 255]);

  const p1 = decodePng(await readFile(P1), inflateSync);
  assert.equal(p1.width, 2931);
  assert.equal(p1.height, 2933);
  for (let o = 3; o < p1.data.length; o += 4) if (p1.data[o] !== 255) assert.fail('P1 has no alpha channel');
});
