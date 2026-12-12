// DA-21 and DA-22 for two of the dome's presets; see
// test/preset-checks.ts. With them, DA-27: Pluto's unseen south under the neck.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { bodyPreset } from '../src/dome-preset.js';
import { lonApart, presetChecks, presetSamples, sampleNear } from './preset-checks.js';

presetChecks(['enceladus', 'pluto'], '5');

test('DA-27: Pluto at the other defaults: placed at φ_c 175, β 0, γ 180; every sample with θ under 50° south of 40° S; the front at the equator latitude 0°, longitude 175° E; θ 115° at 25° N', { timeout: 600000 }, async () => {
  const s = await presetSamples('pluto');
  const p = bodyPreset('pluto')!.settings;
  assert.deepEqual([s.settings.facingAngle, s.settings.faceTilt, s.settings.photoTurn], [175, 0, 180]);
  assert.deepEqual([p.facingAngle, p.faceTilt, p.photoTurn], [175, 0, 180]);
  const { nU } = s.geometry;
  let checked = 0, northmost = -90;
  for (let j = 0; j < s.thetas.length && s.thetas[j] < (50 * Math.PI) / 180; j++) {
    for (let i = 0; i < nU; i++) {
      const point = s.photoPoint(i, j);
      if (!point) continue; // the top band, between the neck and the photo area, takes the border value (DM-33)
      checked++;
      northmost = Math.max(northmost, point.lat!);
    }
  }
  assert.ok(checked > 10 * nU, `${checked} samples above θ 50°`);
  assert.ok(northmost < -40, `a sample above θ 50° takes latitude ${northmost.toFixed(3)}°`);
  process.stdout.write(`# DA-27: ${checked.toLocaleString('en-US')} photo-area samples above θ 50°, the northmost at latitude ${northmost.toFixed(3)}°\n`);
  const cases: [number, number, number, number][] = [
    [90, 0, 0, 175],
    [115, 0, 25, 175],
  ];
  for (const [theta, phi, lat, lon] of cases) {
    const { i, j } = sampleNear(s, theta, phi);
    const point = s.photoPoint(i, j)!;
    assert.ok(Math.abs(point.lat! - lat) <= 0.5, `θ ${theta}°, φ ${phi}°: latitude ${point.lat}°, not ${lat}°`);
    assert.ok(lonApart(point.lon!, lon) <= 0.5, `θ ${theta}°, φ ${phi}°: longitude ${point.lon}°, not ${lon}°`);
    process.stdout.write(`# DA-27: the sample nearest θ ${theta}°, φ ${phi}° takes latitude ${point.lat!.toFixed(3)}°, longitude ${point.lon!.toFixed(3)}°\n`);
  }
});

declare const process: { stdout: { write(text: string): boolean } };
