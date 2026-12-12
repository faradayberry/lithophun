// The dome's presets: DA-17 and DA-18 for the Moon,
// DA-21 and DA-22 for the ten bodies of DM-88. Each preset's dome, and the
// same job made by hand, is built at full size and checked in full, about
// 30 s a preset, so the presets are spread over several test files that run
// side by side: test/dome-preset.test.ts and test/dome-presets-1.test.ts to
// -5.test.ts. DA-26 and DA-27 read the map points of the Moon's and Pluto's
// relief samples through presetSamples. This module is not a test file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { buildDome, DOME_DEFAULTS, domeSamples, type DomeModel, type DomeSamples, type Placement } from '../src/dome.js';
import { bodyPreset, withPreset, type BodyId } from '../src/dome-preset.js';
import { jobName } from '../src/cylinder.js';
import { decodePng } from '../src/png.js';
import { validate, type Validation } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportMesh } from '../src/export.js';
import { MemorySink } from '../src/sink.js';

/** One row of the specification's table: DM-81 to DM-83 and DM-96 for the Moon, DM-88, DM-91 and DM-97 for the rest. */
export interface SpecRow {
  id: BodyId;
  name: string;
  input: string;
  file: string;
  sha256: string;
  /** DM-96, DM-97: φ_c, β and γ. */
  placement: readonly [number, number, number];
  credit: string;
  note?: string;
}

/** Written out from the specification, apart from src/dome-preset.ts, so each is checked against the other. */
export const SPEC_TABLE: readonly SpecRow[] = [
  { id: 'moon', name: 'Moon', input: 'P4', file: 'moon.png', sha256: 'd30d856cb635d4eef487847b85ad2210a7bd77e5e1aedc71ec5b8f53ee681393', placement: [0, 90, 0], credit: "Moon map: NASA's Scientific Visualization Studio, CGI Moon Kit" },
  { id: 'mercury', name: 'Mercury', input: 'D1', file: 'mercury.png', sha256: 'b8e52ee51b0fe99178b2394d9956144773256008af8ba98964aa85ef4d9a3f98', placement: [0, 90, 0], credit: 'Mercury map: USGS Astrogeology Science Center, from MESSENGER data (NASA/JHUAPL/Carnegie Institution of Washington)' },
  { id: 'earth', name: 'Earth', input: 'D2', file: 'earth.png', sha256: '6747a59cb0377d565c1bfe579a4c5a92918b9b390049457e5ee8df5567b9f5f4', placement: [0, 90, 0], credit: 'Earth map: NASA Earth Observatory, Blue Marble: Next Generation (July 2004)' },
  { id: 'mars', name: 'Mars', input: 'D3', file: 'mars.png', sha256: '96eed4926fb897f6c06a416d4bcf30cc76a64fc9033a1f2322befad7889eb1bf', placement: [90, 20, 90], credit: 'Mars map: USGS Astrogeology Science Center, from Viking Orbiter data (NASA/JPL)' },
  { id: 'jupiter', name: 'Jupiter', input: 'D4', file: 'jupiter.png', sha256: '11ab90359b076bc15c94d7575577df59d33762a58e7d2dc5f8cd2fbcdce73b36', placement: [0, 90, 0], credit: 'Jupiter map: NASA/JPL/Space Science Institute (Cassini, December 2000)', note: "Jupiter's clouds as Cassini saw them in December 2000. They have changed since." },
  { id: 'io', name: 'Io', input: 'D5', file: 'io.png', sha256: '44d1c75934628560aa51b5bdca6b94620e38bf496d4e3e7f16f5f9ed69511747', placement: [0, 90, 0], credit: 'Io map: USGS Astrogeology Science Center, from Galileo and Voyager data (NASA/JPL)' },
  { id: 'europa', name: 'Europa', input: 'D6', file: 'europa.png', sha256: '60d0ab7f514d3991c091dd426d99ba37adaf08874a8721b457b3a8ad5d9d95de', placement: [0, 90, 0], credit: 'Europa map: USGS Astrogeology Science Center, from Voyager and Galileo data (NASA/JPL)' },
  { id: 'ganymede', name: 'Ganymede', input: 'D7', file: 'ganymede.png', sha256: 'c948e1b062b809ce2cb13b65d486d51ee5c74cec0003c17229a0be4a4c9e47e9', placement: [0, 90, 0], credit: 'Ganymede map: USGS Astrogeology Science Center, from Voyager and Galileo data (NASA/JPL)' },
  { id: 'callisto', name: 'Callisto', input: 'D8', file: 'callisto.png', sha256: '11735534e48dd1b5e388f952eccc3bb4cd74161a0243a6075ef9372bde29e04d', placement: [0, 90, 0], credit: 'Callisto map: USGS Astrogeology Science Center, from Galileo and Voyager data (NASA/JPL)' },
  { id: 'enceladus', name: 'Enceladus', input: 'D9', file: 'enceladus.png', sha256: 'a7e8a09bf3cfb7fafd62f36771aaa7eb0079d276d7344eac75acfe36468964d0', placement: [0, 0, 0], credit: 'Enceladus map: P. Schenk and W. McKinnon, from Cassini data (NASA/JPL/Space Science Institute), via the USGS Astrogeology Science Center' },
  { id: 'pluto', name: 'Pluto', input: 'D10', file: 'pluto.png', sha256: 'ec3024d04d66e41eb444f9cdf597962dafc30bb1efc44149fbf1633332707e86', placement: [175, 0, 180], credit: 'Pluto map: NASA/JHUAPL/SwRI/Lunar and Planetary Institute, via the USGS Astrogeology Science Center', note: "Pluto's south was in darkness when New Horizons flew past, so that part of the map is plain gray." /* DM-91's words, in American spelling (WR-78) */ },
];

/** A row's placement as the dome's three settings. */
export function placementOfRow(spec: SpecRow): Placement {
  const [facingAngle, faceTilt, photoTurn] = spec.placement;
  return { facingAngle, faceTilt, photoTurn };
}

const placementText = (spec: SpecRow) => `φ_c ${spec.placement[0]}, β ${spec.placement[1]}, γ ${spec.placement[2]}`;

/**
 * DA-26, DA-27: the preset chosen at the dome's other defaults, as far as the
 * relief samples: its input read as the page reads the site's copy, and each
 * sample's map point (DM-44, DM-47), without building the mesh.
 */
export async function presetSamples(id: BodyId): Promise<DomeSamples> {
  const preset = bodyPreset(id)!;
  const image = decodePng(new Uint8Array(await readFile(`inputs/${preset.input}/${preset.file}`)), inflateSync);
  return domeSamples(image, withPreset(preset, {}));
}

/** The relief sample nearest θ and φ, in degrees: its row and column (DM-34). */
export function sampleNear(s: DomeSamples, thetaDegrees: number, phiDegrees: number): { i: number; j: number } {
  const theta = (thetaDegrees * Math.PI) / 180, phi = (phiDegrees * Math.PI) / 180;
  let j = 0, i = 0;
  for (let k = 1; k < s.thetas.length; k++) if (Math.abs(s.thetas[k] - theta) < Math.abs(s.thetas[j] - theta)) j = k;
  const around = (a: number) => Math.abs(((((a - phi) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
  for (let k = 1; k < s.phis.length; k++) if (around(s.phis[k]) < around(s.phis[i])) i = k;
  return { i, j };
}

/** Two longitudes in degrees, a whole turn apart or not: how far apart they are. */
export const lonApart = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

interface SiteFiles {
  assembleSite(root: string, out: string): { name: string; bytes: number; sha256: string }[];
}
const site = (await import(new URL('../../tools/site-files.mjs', import.meta.url).href)) as SiteFiles;

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const fullCheck = (m: DomeModel) => validate(m.mesh, { thickness: m.thickness, tMin: m.settings.tMin, selfIntersection: checkSelfIntersection });

/** A file's size and SHA-256, so that two large exports are compared without holding both. */
async function exported(m: DomeModel, v: Validation, format: '3mf' | 'stl', job: string): Promise<{ bytes: number; sha256: string }> {
  const sink = new MemorySink();
  await exportMesh(m.mesh, v, format, job, async () => sink);
  const bytes = sink.bytes();
  return { bytes: bytes.length, sha256: sha256(bytes) };
}

/**
 * Registers, for each preset named, DA-21 and DA-22 (DA-17 and DA-18 for the
 * Moon). The preset's photo is read from the site as the build command
 * assembles it, as the page fetches it; the job by hand reads the input
 * itself, with the settings the specification gives.
 */
export function presetChecks(ids: BodyId[], label: string): void {
  const out = `build/test-site-presets-${label}`;
  let assembled = false;
  const jobs = new Map<BodyId, Promise<{ bytes: Uint8Array; size: [number, number]; model: DomeModel; validation: Validation; job: string }>>();
  const presetJob = (id: BodyId) => {
    let job = jobs.get(id);
    if (!job) {
      job = (async () => {
        if (!assembled) {
          site.assembleSite('.', out);
          assembled = true;
        }
        const preset = bodyPreset(id)!;
        const bytes = new Uint8Array(await readFile(`${out}/${preset.file}`));
        const image = decodePng(bytes, inflateSync);
        const model = buildDome(image, withPreset(preset, {}));
        // The page names the job from the photo's file name and the shape (EX-11, DM-53), as its worker does.
        return { bytes, size: [image.width, image.height] as [number, number], model, validation: fullCheck(model), job: jobName(preset.file, 'dome') };
      })();
      jobs.set(id, job);
    }
    return job;
  };

  for (const id of ids) {
    const spec = SPEC_TABLE.find((r) => r.id === id)!;
    const moon = id === 'moon';
    const stem = spec.file.replace(/\.png$/, '');
    const [first, second] = moon ? ['DA-17', 'DA-18'] : ['DA-21', 'DA-22'];

    test(`${first}: ${spec.name} at the dome's other defaults: the photo is ${spec.input} by its SHA-256, named ${spec.file}; Map at ${placementText(spec)}; the job ${stem}-dome; valid`, { timeout: 600000 }, async () => {
      const { bytes, size, model, validation, job } = await presetJob(id);
      assert.equal(sha256(bytes), spec.sha256);
      assert.equal(sha256(new Uint8Array(await readFile(`inputs/${spec.input}/${spec.file}`))), spec.sha256);
      assert.deepEqual(size, [2048, 1024]);
      // Map, at the table's placement, and every other setting at the dome's default, the tone settings
      // among them (DM-81, DM-84, DM-88, DM-97).
      const set: Record<string, unknown> = { photoKind: 'map', ...placementOfRow(spec) };
      const built = model.settings as unknown as Record<string, unknown>;
      for (const [key, value] of Object.entries(DOME_DEFAULTS)) assert.deepEqual(built[key], key in set ? set[key] : value, key);
      assert.equal(job, `${stem}-dome`);
      // Every map is twice as wide as tall, so DM-47 has no stretch to warn of.
      assert.deepEqual(model.warnings.filter((w) => w.startsWith('DM-47')), []);
      assert.ok(validation.pass, String(validation.failed));
    });

    test(`${second}: ${spec.name}'s export against ${spec.input} loaded by hand as a Map photo at ${placementText(spec)}: byte-identical files`, { timeout: 600000 }, async () => {
      const preset = await presetJob(id);
      // By hand: the input's own file, under its own name, with the photo kind and the three angles set one by one.
      const byHand = buildDome(decodePng(new Uint8Array(await readFile(`inputs/${spec.input}/${spec.file}`)), inflateSync), {
        photoKind: 'map',
        facingAngle: spec.placement[0],
        faceTilt: spec.placement[1],
        photoTurn: spec.placement[2],
      });
      const validation = fullCheck(byHand);
      assert.ok(validation.pass, String(validation.failed));
      const job = jobName(`inputs/${spec.input}/${spec.file}`, 'dome');
      assert.equal(job, preset.job);
      for (const format of ['3mf', 'stl'] as const) {
        const a = await exported(preset.model, preset.validation, format, preset.job);
        const b = await exported(byHand, validation, format, job);
        assert.ok(a.bytes > 1000, format);
        assert.deepEqual(a, b, format);
      }
    });
  }
}
