// CT-12: every other shape, exported before
// and after the colour panel was added, gives byte-identical files. The
// expected hashes were taken from the build at commit 34991ae, before any
// colour panel code, with the photos and settings below. The band join
// (BJ-06) changes the files of the cylinder with
// its fitter and of the nightlight shade by design, so those two are built
// here by the earlier whole union, which the tests keep (BT-02); BT-07 and
// BT-08 check the band join's own files.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildCylinder } from '../src/cylinder.js';
import { buildNightlight } from '../src/nightlight.js';
import { buildDome } from '../src/dome.js';
import { buildStrip, STRIP_JOB } from '../src/strip.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportMesh, type ExportFormat } from '../src/export.js';
import { MemorySink } from '../src/sink.js';
import type { Mesh } from '../src/mesh.js';
import type { Rgba8 } from '../src/png.js';
import type { StoredProfileSpec } from '../src/profile.js';

/** A colourful photo with a little transparency, so every channel and the alpha blend count. */
function colourPhoto(width: number, height: number): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = 4 * (y * width + x);
      data[o] = Math.round(127.5 + 127.5 * Math.sin(x / 9));
      data[o + 1] = Math.round(127.5 + 127.5 * Math.cos(y / 7));
      data[o + 2] = Math.round(127.5 + 127.5 * Math.sin((x + y) / 11));
      data[o + 3] = x < 6 && y < 6 ? 128 : 255;
    }
  }
  return { width, height, data };
}

const MEASURED: StoredProfileSpec = {
  kind: 'stored',
  name: 'CT-12 measured',
  points: [[0.4, 0.8], [1.2, 0.55], [2.4, 0.33], [4.8, 0.12]],
  measured: '2026-12-06',
};

async function bytesOf(mesh: Mesh, thickness: Float64Array | undefined, tMin: number | undefined, job: string): Promise<Record<string, Uint8Array>> {
  const validation = validate(mesh, { thickness, tMin, selfIntersection: checkSelfIntersection });
  const out: Record<string, Uint8Array> = {};
  for (const format of ['3mf', 'stl'] as ExportFormat[]) {
    const sink = new MemorySink();
    await exportMesh(mesh, validation, format, job, async () => sink);
    out[`${job}.${format}`] = sink.bytes();
  }
  return out;
}

export async function otherShapeExports(): Promise<Record<string, string>> {
  const files: Record<string, Uint8Array> = {};
  const add = (more: Record<string, Uint8Array>) => Object.assign(files, more);
  // ND-01, ND-02: at the measurements of the commit that made these files.
  const cyl = await buildCylinder(colourPhoto(96, 64), { pitch: 0.5, height: 100, hubHole: 30, fitterThickness: 3 }, 'whole');
  add(await bytesOf(cyl.mesh, cyl.thickness, cyl.settings.tMin, 'ct12-cylinder'));
  const cylPerceptual = await buildCylinder(colourPhoto(80, 60), { pitch: 0.6, height: 100, fitter: false, curve: 'perceptual', profile: MEASURED });
  add(await bytesOf(cylPerceptual.mesh, cylPerceptual.thickness, cylPerceptual.settings.tMin, 'ct12-cylinder-perceptual'));
  const night = await buildNightlight(colourPhoto(64, 96), { curve: 'transmission', openingAngle: 130, clipHeight: 1.5, clipWall: 2, standoff: 22, cornerRadius: 6 }, 'whole');
  add(await bytesOf(night.mesh, night.thickness, night.settings.tMin, 'ct12-nightlight'));
  const dome = buildDome(colourPhoto(80, 80), { pitch: 0.8 });
  add(await bytesOf(dome.mesh, dome.thickness, dome.settings.tMin, 'ct12-dome'));
  add(await bytesOf(buildStrip(), undefined, undefined, STRIP_JOB));
  const hashes: Record<string, string> = {};
  for (const name of Object.keys(files).sort()) {
    hashes[name] = `${files[name].length} ${createHash('sha256').update(files[name]).digest('hex')}`;
  }
  return hashes;
}

// Taken again once for the release name alone (SR-33): every file differs from
// 34991ae's only by the name in its 3MF metadata, its STL header and the
// strip's file name, with the sizes and checksums that follow from them.
// The STLs taken again once more for WR-22 of web release v1.2: each normal
// now comes from its triangle's points as the file holds them, and nothing
// else in the file changes. The nightlight shade's points, from the parts
// kernel, and the strip's are 32-bit floats already, so their files do not change.
const EXPECTED: Record<string, string> = {
  // The cylinder's four, taken again once for its picture edges and seam grooves (CE-01 to CE-05), with as many points
  // and triangles as before. test/cylinder-edges.test.ts checks what changed against commit 9523489, which still had
  // 34991ae's files.
  'ct12-cylinder-perceptual.3mf': '1284409 ba7cfdceb47e4dc4140bb8d691fc357dd6a143769072bc9925ad314796a84b96',
  'ct12-cylinder-perceptual.stl': '7123084 eca4332c139936f9b92584ded629547cffc28a9a62d57c623644235e1a78023e',
  'ct12-cylinder.3mf': '1902782 ab9d22c596fae56422e5e2002a22a59104047055a1464768f8e33614fe960538',
  'ct12-cylinder.stl': '10243284 ebe5c2d436e32b274d5646cb4d6fab8a2c513a2ab7d5848026f0818f2447839c',
  // The dome's defaults of 7 Dec 2026 (DM-70 to DM-75). For the same sizes the builder gives the same bytes as at a7e770e.
  // Taken again once for the slots that run the whole neck (DM-26, DM-101, DM-102, DA-31): version 1.11's file with
  // the sphere and its relief the same, and the slots from the lip's bottom. Taken again once more for the V at each
  // slot's end (DM-38, DA-36 of dome v1.14): version 1.13's triangles, and its points but the 152 the V raises.
  'ct12-dome.3mf': '4728108 e01ffb0d68b7772b731e2e446d9aa0beb8ff7ef1a19b1b23e6aefd94c0f45b9c',
  'ct12-dome.stl': '21618784 9b2a91da3f24400987b92000f395f8a566c3f113be3d9a12f9a4152c3f9fe373',
  // The nightlight shade's, taken again once for its round corners, its soft sides, the slope and the seam groove, which
  // change every shade's file (NL-31 to NL-39). test/nightlight-corners.test.ts checks them against the last build
  // without them, which still had 34991ae's files.
  'ct12-nightlight.3mf': '2122974 46eb5c349351e89aea9da32dbc97dcd815047f8fdcabfd9fbd7dcacfadcd414e',
  'ct12-nightlight.stl': '12433284 5952e431e7a590d89abc9125d4daa1020448a0c4efb3b318a3ba0d142ef66fda',
  'lithophun-calibration-strip.3mf': '2185 55c3ed426c03717dec5d4f9522fd2bc73c47012ac4d8f713285c77869e24ee5f',
  'lithophun-calibration-strip.stl': '7684 bb903268393adda81487c9cf151027827a4c0d50d069249386e347444e0b69d9',
};

test('CT-12: every other shape exports the same bytes as before the colour panel', { timeout: 600000 }, async () => {
  const got = await otherShapeExports();
  if (process.env.LITHOPHUN_PRINT_CT12) console.log(JSON.stringify(got, null, 2));
  assert.deepEqual(got, EXPECTED);
});
