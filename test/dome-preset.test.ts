// The dome's presets, DM-80 to DM-91, DM-96 and
// DM-97: the table of presets against the specification and the inputs, the
// Moon's DA-17, DA-18 and DA-26, and Reset position. The ten bodies' DA-21
// and DA-22 run in test/dome-presets-1.test.ts to -5.test.ts, with Pluto's
// DA-27. DA-19, DA-23 and DA-29 need a browser and are run by hand; what the
// site's files show of them (the Preset choice, the credits and notes, the
// Licences entries, the one fetch of each map, the Move photo button) is
// checked in test/layout.test.ts and test/release.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { BODY_PRESETS, bodyPreset, DOME_PRESET_DEFAULT, DOME_PRESETS, PRESET_TONE_NOTE, resetPositionName, startPlacement, withPreset } from '../src/dome-preset.js';
import { DEFAULT_PLACEMENT, DOME_DEFAULTS, type DomeSettings } from '../src/dome.js';
import { SHAPE_FIELDS } from '../src/project.js';
import { lonApart, placementOfRow, presetChecks, presetSamples, sampleNear, SPEC_TABLE } from './preset-checks.js';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

test('DM-80, DM-88, DM-91, DM-97: the presets in order, each with its input, file, hash, placement, credit and note as the specification gives them', async () => {
  assert.deepEqual(DOME_PRESETS, ['photo', 'moon', 'mercury', 'earth', 'mars', 'jupiter', 'io', 'europa', 'ganymede', 'callisto', 'enceladus', 'pluto']);
  assert.equal(DOME_PRESET_DEFAULT, 'photo');
  assert.equal(bodyPreset('photo'), undefined);
  assert.equal(BODY_PRESETS.length, SPEC_TABLE.length);
  for (const [k, spec] of SPEC_TABLE.entries()) {
    const preset = BODY_PRESETS[k];
    assert.deepEqual(
      { id: preset.id, name: preset.name, input: preset.input, file: preset.file, sha256: preset.sha256, credit: preset.credit, note: preset.note },
      { id: spec.id, name: spec.name, input: spec.input, file: spec.file, sha256: spec.sha256, credit: spec.credit, note: spec.note },
      spec.name,
    );
    assert.deepEqual({ ...preset.settings }, { photoKind: 'map', ...placementOfRow(spec) }, spec.name);
    // The input on disk is the one the table names, with the size and hash its SOURCE.txt gives.
    const bytes = new Uint8Array(await readFile(`inputs/${spec.input}/${spec.file}`));
    assert.equal(sha256(bytes), spec.sha256, spec.file);
    assert.equal(bytes.length, preset.bytes, spec.file);
    const source = new TextDecoder().decode(await readFile(`inputs/${spec.input}/SOURCE.txt`));
    assert.ok(source.includes(`SHA-256: ${spec.sha256}`), `${spec.input}/SOURCE.txt: the hash`);
    assert.ok(source.includes(`Bytes: ${preset.bytes.toLocaleString('en-US')}`), `${spec.input}/SOURCE.txt: the size`);
  }
  // DM-91: only Jupiter and Pluto have a note.
  assert.deepEqual(BODY_PRESETS.filter((p) => p.note).map((p) => p.id), ['jupiter', 'pluto']);
  assert.equal(PRESET_TONE_NOTE, 'Best with the Perceptual curve and a measured filament profile.');
});

test('DM-81, DM-88, DM-97: a preset sets Map and its three angles, keeps every other setting, and the page sets them through fields a project names', () => {
  // With other settings changed first, the tone settings among them (DM-84).
  const changed = { sphereDiameter: 200, photoKind: 'disc', facingAngle: -35.5, faceTilt: -12, photoTurn: 45, reliefSide: 'inside', curve: 'transmission' } as const satisfies Partial<DomeSettings>;
  for (const preset of BODY_PRESETS) {
    assert.deepEqual(withPreset(preset, changed), { ...changed, ...preset.settings }, preset.name);
    assert.deepEqual(withPreset(preset, {}), { ...preset.settings }, preset.name);
    for (const [key, value] of Object.entries(preset.settings) as [string, string | number][]) {
      const field = SHAPE_FIELDS.dome.find((f) => f.key === key);
      assert.ok(field && (field.kind === 'number' || (field.kind === 'choice' && field.options.includes(value))), `${preset.name}: ${key}`);
      assert.ok(key in DOME_DEFAULTS, key);
    }
  }
});

test('DM-96: Reset position goes back to the preset\'s placement while one is chosen, else to φ_c 0, β 90, γ 0; it reads As seen from Earth for the Moon', () => {
  assert.deepEqual(startPlacement(undefined), { facingAngle: 0, faceTilt: 90, photoTurn: 0 });
  assert.deepEqual({ ...DEFAULT_PLACEMENT }, { facingAngle: DOME_DEFAULTS.facingAngle, faceTilt: DOME_DEFAULTS.faceTilt, photoTurn: DOME_DEFAULTS.photoTurn });
  assert.equal(resetPositionName(undefined), 'Reset position');
  for (const spec of SPEC_TABLE) {
    const preset = bodyPreset(spec.id);
    assert.deepEqual(startPlacement(preset), placementOfRow(spec), spec.name);
    assert.equal(resetPositionName(preset), spec.id === 'moon' ? 'As seen from Earth' : 'Reset position', spec.name);
  }
});

test('DA-26: the Moon at the other defaults, φ_c 0, β 90, γ 0: the bottom takes latitude 0°, longitude 0°; θ 150°, φ 0° (the front) takes 30° N; θ 150°, φ 90° (+X) takes 30° E', { timeout: 600000 }, async () => {
  const s = await presetSamples('moon');
  assert.deepEqual([s.settings.facingAngle, s.settings.faceTilt, s.settings.photoTurn], [0, 90, 0]);
  const cases: [number, number, number | null, number | null][] = [
    [180, 0, 0, 0],
    [150, 0, 30, 0],
    [150, 90, 0, 30],
  ];
  for (const [theta, phi, lat, lon] of cases) {
    const { i, j } = sampleNear(s, theta, phi);
    const point = s.photoPoint(i, j)!;
    if (lat !== null) assert.ok(Math.abs(point.lat! - lat) <= 0.5, `θ ${theta}°, φ ${phi}°: latitude ${point.lat}°, not ${lat}°`);
    if (lon !== null) assert.ok(lonApart(point.lon!, lon) <= 0.5, `θ ${theta}°, φ ${phi}°: longitude ${point.lon}°, not ${lon}°`);
    process.stdout.write(`# DA-26: the sample nearest θ ${theta}°, φ ${phi}° takes latitude ${point.lat!.toFixed(3)}°, longitude ${point.lon!.toFixed(3)}°\n`);
  }
});

declare const process: { stdout: { write(text: string): boolean } };

presetChecks(['moon'], 'moon');
