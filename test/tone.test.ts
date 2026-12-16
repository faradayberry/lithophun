// Tone settings for every shape (slice 1, C-04 to C-10 and I-05 to I-16):
// AC-01, the rules of the three curves and of the profiles, C-04's
// adjustments worked by hand, the checks C-30 to C-32, C-13's border that
// follows t_max, the preview's profile (PV-09) and the command's options.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';

import { dec, enc, lightness, lightnessInverse, luminance, resample, toneMapper, type ToneCurve, type ToneSettings } from '../src/photo.js';
import { checkProfile, genericWhite, GENERIC_WHITE, profileFrom, storedProfile, type FilamentProfile, type ProfileSpec } from '../src/profile.js';
import { Refusal } from '../src/refusal.js';
import { checkSettings, CYLINDER_DEFAULTS, cylinderSamples, type CylinderSettings } from '../src/cylinder.js';
import { checkNightlight, NIGHTLIGHT_DEFAULTS, nightlightSamples, type NightlightSettings } from '../src/nightlight.js';
import { checkDome, DOME_DEFAULTS, domeSamples, type DomeSettings } from '../src/dome.js';
import { previewCylinder, previewDome, previewNightlight } from '../src/preview-mesh.js';
import { LIGHTING_DEFAULTS, previewColours, type PreviewData } from '../src/preview-light.js';
import type { Rgba8 } from '../src/png.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
const CURVES: ToneCurve[] = ['linear', 'transmission', 'perceptual'];
const POLARITIES = ['positive', 'negative'] as const;
/** A stored profile with uneven steps, steeper in some segments than others. */
const STORED_POINTS: [number, number][] = [[0, 0.95], [1, 0.7], [2.5, 0.35], [6, 0.08], [20, 0.0005]];

/** A seeded xorshift generator, so every run tests the same numbers. */
function random(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

const tone = (over: Partial<ToneSettings> = {}): ToneSettings => ({
  brightness: 0, contrast: 0, gamma: 1, curve: 'linear', polarity: 'positive', tMin: 0.8, tMax: 3.0, ...over,
});

function noise(width: number, height: number, seed: number): Rgba8 {
  const next = random(seed);
  const data = new Uint8Array(width * height * 4);
  for (let o = 0; o < data.length; o++) data[o] = Math.floor(256 * next());
  return { width, height, data };
}

function grey(width: number, height: number, q: number): Rgba8 {
  const data = new Uint8Array(width * height * 4).fill(q);
  for (let o = 3; o < data.length; o += 4) data[o] = 255;
  return { width, height, data };
}

/** A photo that runs from black at the left to white at the right. */
function ramp(width: number, height: number): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const o = 4 * (j * width + i);
      data[o] = data[o + 1] = data[o + 2] = Math.round((255 * i) / (width - 1));
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

const isRefusal = (rule: string) => (error: unknown) => error instanceof Refusal && error.rule === rule;

/** The largest change in f(t) per mm over t_min to t_max: bounds what rounding t to 0.001 mm does to f. */
function steepest(f: (t: number) => number, tMin: number, tMax: number): number {
  let s = 0;
  for (let t = tMin; t < tMax; t += 0.0005) s = Math.max(s, Math.abs(f(Math.min(tMax, t + 0.0005)) - f(t)) / 0.0005);
  return 1.01 * s;
}

test('AC-01: every curve, both polarities, grey ramps and random images: every thickness lies in t_min to t_max and I-16 holds', () => {
  const next = random(20261205);
  // Grey ramps: the 256 sRGB greys and a fine ramp of luminance.
  const greys: number[] = [];
  for (let q = 0; q < 256; q++) greys.push(dec(q / 255));
  for (let k = 0; k <= 4000; k++) greys.push(k / 4000);
  greys.sort((a, b) => a - b);
  // Random images, through I-03 and I-04 at random places and footprints.
  const photoYs: number[] = [];
  for (let n = 0; n < 4; n++) {
    const img = noise(40 + 13 * n, 30 + 7 * n, 1000 + n);
    const lum = { width: img.width, height: img.height, y: luminance(img) };
    for (let k = 0; k < 2000; k++) photoYs.push(resample(lum, next() * img.width, next() * img.height, 0.2 + 3 * next(), 0.2 + 3 * next()));
  }
  photoYs.sort((a, b) => a - b);
  // The defaults, the ends of each range, thicknesses that are not whole micrometres, and random settings.
  const settings: Partial<ToneSettings>[] = [
    {},
    { tMin: 0.2, tMax: 0.4 }, { tMin: 5, tMax: 20 }, { tMin: 0.2, tMax: 20 },
    { brightness: -1 }, { brightness: 1 }, { contrast: -0.95 }, { contrast: 0.95 }, { gamma: 0.25 }, { gamma: 4 },
    { tMin: 0.8374, tMax: 2.9996 }, { tMin: 1.23456, tMax: 1.43457 },
  ];
  for (let k = 0; k < 40; k++) {
    const tMin = 0.2 + 4.8 * next();
    settings.push({ tMin, tMax: Math.min(20, tMin + 0.2 + 15 * next()), brightness: 2 * next() - 1, contrast: 1.9 * next() - 0.95, gamma: 0.25 * 16 ** next() });
  }
  const profiles: FilamentProfile[] = [genericWhite(), storedProfile('uneven', STORED_POINTS)];
  let samples = 0;
  for (const profile of profiles) {
    for (const over of settings) {
      for (const curve of CURVES) {
        for (const polarity of POLARITIES) {
          const s = tone({ ...over, curve, polarity, profile });
          const map = toneMapper(s);
          for (const ys of [greys, photoYs]) {
            let previous = polarity === 'positive' ? Infinity : -Infinity;
            for (const y of ys) {
              const t = map(y);
              const where = () => `${profile.name}, ${curve}, ${polarity}, ${JSON.stringify(over)}: Y ${y} gave ${t}`;
              if (!(t >= s.tMin && t <= s.tMax)) assert.fail(`outside t_min to t_max: ${where()}`);
              // I-16: with positive polarity a brighter sample never gets a thicker wall; negative is its mirror.
              if (polarity === 'positive' ? t > previous : t < previous) assert.fail(`I-16 broken after ${previous}: ${where()}`);
              previous = t;
              samples++;
            }
          }
        }
      }
    }
  }
  assert.ok(samples > 7_000_000, `${samples} samples`);
});

test('AC-01 through each shape: a random photo gives every photo sample a thickness in t_min to t_max, for every curve and polarity', () => {
  const photo = noise(160, 80, 7);
  const tMin = 1.1, tMax = 2.7;
  for (const curve of CURVES) {
    for (const polarity of POLARITIES) {
      const common = { tMin, tMax, curve, polarity, brightness: 0.1, contrast: 0.2, gamma: 1.3 };
      const cyl = cylinderSamples(photo, { ...common, diameter: 40, height: 30, pitch: 0.5, fitter: false });
      const nl = nightlightSamples(photo, { ...common, pitch: 0.5 });
      const dm = domeSamples(photo, { ...common, sphereDiameter: 60, holderSize: 45, bulbDiameter: 30, pitch: 0.5, photoKind: 'map' });
      const shapes: [string, Float64Array, Uint8Array][] = [
        ['cylinder', cyl.thickness, cyl.inPhoto],
        ['nightlight', nl.panel.thickness, nl.panel.inPhoto],
        ['dome', dm.thickness, dm.inPhoto],
      ];
      for (const [name, thickness, inPhoto] of shapes) {
        let photoSamples = 0;
        for (let k = 0; k < thickness.length; k++) {
          if (!inPhoto[k]) continue;
          photoSamples++;
          if (!(thickness[k] >= tMin && thickness[k] <= tMax)) assert.fail(`${name}, ${curve}, ${polarity}: sample ${k} is ${thickness[k]}`);
        }
        assert.ok(photoSamples > 1000, `${name}: ${photoSamples} photo samples`);
      }
    }
  }
});

test('C-04 to C-10 reach every shape: a uniform grey photo gives each photo sample the curve\'s thickness', () => {
  const photo = grey(160, 80, 100);
  const ys = dec(100 / 255);
  const stored: ProfileSpec = { kind: 'stored', name: 'uneven', points: STORED_POINTS };
  for (const curve of CURVES) {
    for (const polarity of POLARITIES) {
      for (const profile of [GENERIC_WHITE, stored]) {
        const common = { tMin: 0.9, tMax: 3.4, curve, polarity, brightness: -0.15, contrast: 0.3, gamma: 0.8, profile };
        const expected = toneMapper({ ...common, profile: profileFrom(profile) })(ys);
        // Under a Thin border, which has no slope (CE-03, NL-34), and from 1.5 mm inside the picture's left and right edges,
        // where it has come out of the border (CE-02, NL-37), each sample is the curve's alone; on the shade, with square corners.
        const cyl = cylinderSamples(photo, { ...common, borderStyle: 'thin', diameter: 40, height: 30, pitch: 0.5, fitter: false });
        const { s0, s1 } = cyl.layouts[0];
        const inner = cyl.inPhoto.map((v, k) => {
          const s = ((k % cyl.nU) * cyl.wrap) / cyl.nU;
          return v && Math.min(s - s0, s1 - s) >= 1.5 ? 1 : 0;
        });
        const nl = nightlightSamples(photo, { ...common, cornerRadius: 0, borderStyle: 'thin', pitch: 0.5 });
        const { nU, inPhoto: nlPhoto, rect } = nl.panel;
        const inside = nlPhoto.map((v, k) => {
          const x = ((k % (nU + 1)) * nl.settings.width) / nU;
          return v && x - rect.x0 >= 1.5 && rect.x1 - x >= 1.5 ? 1 : 0;
        });
        const dm = domeSamples(photo, { ...common, sphereDiameter: 60, holderSize: 45, bulbDiameter: 30, pitch: 0.5, photoKind: 'map' });
        const shapes: [string, Float64Array, Uint8Array][] = [
          ['cylinder', cyl.thickness, inner],
          ['nightlight', nl.panel.thickness, inside],
          ['dome', dm.thickness, dm.inPhoto],
        ];
        for (const [name, thickness, inPhoto] of shapes) {
          let photoSamples = 0;
          for (let k = 0; k < thickness.length; k++) {
            if (!inPhoto[k]) continue;
            photoSamples++;
            // The filter's mean of a constant can differ from it in the last bits, so allow one rounding step.
            if (Math.abs(thickness[k] - expected) > 0.001 + 1e-9) assert.fail(`${name}, ${curve}, ${polarity}, ${profile.kind}: sample ${k} is ${thickness[k]}, not ${expected}`);
          }
          assert.ok(photoSamples > 1000, `${name}: ${photoSamples} photo samples`);
        }
      }
    }
  }
});

test('I-10: Linear spends the range in proportion to the sRGB-encoded grey value, and needs no profile', () => {
  const steep = storedProfile('steep', [[0, 0.9], [10, 0.009]]);
  for (const polarity of POLARITIES) {
    const plain = toneMapper(tone({ polarity }));
    const withProfile = toneMapper(tone({ polarity, profile: steep }));
    for (let q = 0; q <= 255; q++) {
      const v = q / 255;
      const f = polarity === 'positive' ? 1 - v : v;
      const t = plain(dec(v));
      assert.ok(Math.abs(t - (0.8 + 2.2 * f)) <= 0.0005 + 1e-9, `${polarity}, grey ${q}: ${t}`);
      assert.equal(withProfile(dec(v)), t, `grey ${q}: the profile changed Linear`);
    }
  }
});

test('I-11: Transmission makes the light passed rise in a straight line with luminance, from T(t_max) to T(t_min)', () => {
  for (const profile of [genericWhite(), storedProfile('uneven', STORED_POINTS)]) {
    for (const [tMin, tMax] of [[0.8, 3.0], [0.4, 6.0], [1.2, 1.6]]) {
      const map = toneMapper(tone({ curve: 'transmission', tMin, tMax, profile }));
      const hi = profile.T(tMin), lo = profile.T(tMax);
      const tolerance = steepest((t) => profile.T(t), tMin, tMax) * 0.0005 + 1e-12;
      for (let k = 0; k <= 400; k++) {
        const y = k / 400;
        const t = map(y);
        const line = lo + (hi - lo) * y;
        assert.ok(Math.abs(profile.T(t) - line) <= tolerance, `${profile.name} ${tMin}-${tMax}, Y ${y}: T(${t}) = ${profile.T(t)}, line ${line}`);
      }
      assert.equal(map(0), tMax, 'black gives the darkest wall');
      assert.equal(map(1), tMin, 'white gives the brightest wall');
    }
  }
});

test('I-12: Perceptual gives equal steps of lightness in the light passed for equal steps of lightness in the photo', () => {
  for (const profile of [genericWhite(), storedProfile('uneven', STORED_POINTS)]) {
    for (const [tMin, tMax] of [[0.8, 3.0], [0.4, 6.0]]) {
      const map = toneMapper(tone({ curve: 'perceptual', tMin, tMax, profile }));
      const hi = profile.T(tMin);
      const passed = (t: number) => lightness(profile.T(t) / hi); // L* of the light passed, against the brightest the wall shows
      const tolerance = steepest(passed, tMin, tMax) * 0.0005 + 1e-12;
      const steps = 20;
      const values: number[] = [];
      for (let k = 0; k <= steps; k++) values.push(passed(map(lightnessInverse(k / steps))));
      const darkest = lightness(profile.T(tMax) / hi);
      const step = (1 - darkest) / steps;
      for (let k = 1; k <= steps; k++) {
        const d = values[k] - values[k - 1];
        assert.ok(Math.abs(d - step) <= 2 * tolerance, `${profile.name} ${tMin}-${tMax}, step ${k}: ${d}, not ${step}`);
      }
      assert.equal(map(0), tMax, 'black gives the darkest wall');
      assert.equal(map(1), tMin, 'white gives the brightest wall');
    }
  }
});

test('I-13, I-14: the generic white profile gives 0.69 at 0.8 mm and 0.38 at 2.4 mm, falls strictly and inverts', () => {
  const p = genericWhite();
  assert.equal(p.T(0.8).toFixed(2), '0.69');
  assert.equal(p.T(2.4).toFixed(2), '0.38');
  assert.ok(Math.abs(p.T(0) - 0.94) < 1e-15);
  for (let t = 0; t < 20; t += 0.01) {
    assert.ok(p.T(t + 0.01) < p.T(t), `falls strictly at ${t}`);
    assert.ok(Math.abs(p.inverse(p.T(t)) - t) < 1e-9, `inverse at ${t}`);
  }
  assert.equal(profileFrom(GENERIC_WHITE).name, 'Generic white');
  assert.equal(profileFrom(undefined).T(1.5), p.T(1.5), 'no profile given means generic white (C-10)');
});

test('I-15: a stored profile has log T straight between pairs and beyond the ends, and its inverse', () => {
  const p = storedProfile('three', [[1.5, 0.5], [0.5, 0.8], [3, 0.2]]); // pairs in any order
  const close = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b)), `${what}: ${a}, not ${b}`);
  close(p.T(0.5), 0.8, 'first pair');
  close(p.T(1.5), 0.5, 'second pair');
  close(p.T(3), 0.2, 'third pair');
  close(p.T(1), Math.sqrt(0.8 * 0.5), 'midway between the first two pairs: their geometric mean');
  close(p.T(2.25), Math.sqrt(0.5 * 0.2), 'midway between the last two');
  close(p.T(0), 0.8 * Math.pow(0.8 / 0.5, 0.5), 'before the first pair, the first segment carries on');
  close(p.T(5), 0.2 * Math.pow(0.2 / 0.5, 2 / 1.5), 'after the last pair, the last segment carries on');
  for (const profile of [p, storedProfile('uneven', STORED_POINTS)]) {
    for (let t = 0; t <= 20; t += 0.05) {
      assert.ok(profile.T(t + 0.05) < profile.T(t), `${profile.name} falls strictly at ${t} (I-13)`);
      assert.ok(Math.abs(profile.inverse(profile.T(t)) - t) < 1e-9, `${profile.name} inverse at ${t}`);
    }
  }
  // Two pairs on the generic white curve give that curve, so every curve maps the same.
  const g = genericWhite();
  const two = storedProfile('generic as pairs', [[0, g.T(0)], [20, g.T(20)]]);
  for (let t = 0; t <= 20; t += 0.1) close(two.T(t), g.T(t), `two pairs at ${t}`);
  for (const curve of CURVES) {
    const a = toneMapper(tone({ curve, profile: g })), b = toneMapper(tone({ curve, profile: two }));
    for (let k = 0; k <= 100; k++) assert.ok(Math.abs(a(k / 100) - b(k / 100)) <= 0.001, `${curve} at ${k / 100}`);
  }
});

test('I-13, I-15, C-10: a profile that does not fall strictly, has under two pairs or leaves the ranges is refused, by every shape', () => {
  const cases: [[number, number][], string][] = [
    [[], 'I-15'],
    [[[1, 0.5]], 'I-15'],
    [[[1, 0.5], [2, 0.6]], 'I-13'], // rises
    [[[1, 0.5], [2, 0.5]], 'I-13'], // level
    [[[1, 0.5], [1, 0.4]], 'I-13'], // one thickness twice
    [[[1, 0.5], [2, 0]], 'I-15'],
    [[[1, 1.2], [2, 0.5]], 'I-15'],
    [[[1, 0.5], [25, 0.1]], 'I-15'],
    [[[-1, 0.9], [2, 0.5]], 'I-15'],
    [[[1, NaN], [2, 0.5]], 'I-15'],
  ];
  for (const [points, rule] of cases) assert.throws(() => storedProfile('bad', points), isRefusal(rule), `${JSON.stringify(points)} should be refused under ${rule}`);
  const bad: ProfileSpec = { kind: 'stored', name: 'bad', points: [[1, 0.5], [2, 0.6]] };
  assert.throws(() => checkSettings({ ...CYLINDER_DEFAULTS, profile: bad }), isRefusal('I-13'), 'cylinder');
  assert.throws(() => checkNightlight({ ...NIGHTLIGHT_DEFAULTS, profile: bad }, 4 / 3), isRefusal('I-13'), 'nightlight');
  assert.throws(() => checkDome({ ...DOME_DEFAULTS, profile: bad }), isRefusal('I-13'), 'dome');
  assert.throws(() => checkProfile({ kind: 'mystery' } as unknown as ProfileSpec), isRefusal('C-10'));
  const good: ProfileSpec = { kind: 'stored', name: 'uneven', points: STORED_POINTS };
  checkSettings({ ...CYLINDER_DEFAULTS, profile: good });
  checkNightlight({ ...NIGHTLIGHT_DEFAULTS, profile: good }, 4 / 3);
  checkDome({ ...DOME_DEFAULTS, profile: good });
});

test('C-04, I-05 to I-08: brightness, contrast, gamma, the curves and polarity, worked by hand', () => {
  const at = (v: number, over: Partial<ToneSettings>) => toneMapper(tone(over))(dec(v));
  // Linear, t_min 0.8, t_max 3.0: t = 0.8 + 2.2 · (1 − V2).
  assert.equal(at(0.25, { brightness: 0.5 }), 1.9); // V1 = 0.5 + (0.25 − 0.5) + 0.25 = 0.5
  assert.equal(at(0.6, { contrast: 0.5 }), 1.369); // k = tan(67.5°) = 2.41421, V1 = 0.74142, t = 1.36887
  assert.equal(at(0.25, { gamma: 2 }), 1.9); // V2 = 0.25^(1/2) = 0.5
  assert.equal(at(0.7, { brightness: 1 }), 0.8); // V1 = 1.2, clamped to 1
  assert.equal(at(0.3, { brightness: -1 }), 3.0); // V1 = −0.2, clamped to 0
  for (const contrast of [-0.95, -0.5, 0.5, 0.95]) assert.equal(at(0.5, { contrast }), 1.9, `contrast ${contrast} turns about mid-grey`);
  assert.equal(at(0.25, { polarity: 'negative' }), 1.35); // I-07: f = 1 − 0.75 = 0.25
  // Transmission, generic white, Y_s = 0.25: T* = 0.94 · (e^−1.14 + 0.25 · (e^−0.304 − e^−1.14)) = 0.94 · 0.424329,
  // t = −ln(0.424329) / 0.38 = 2.25591.
  assert.equal(toneMapper(tone({ curve: 'transmission' }))(0.25), 2.256);
  // Perceptual, generic white, Y_s = 0.5: λ0 = ℓ(e^−0.836) = 0.717879, ℓ(0.5) = 0.760693,
  // λ = 0.932486, ℓ⁻¹(λ) = 0.835361, t = 0.8 − ln(0.835361) / 0.38 = 1.27340.
  assert.equal(toneMapper(tone({ curve: 'perceptual' }))(0.5), 1.273);
  // The same two with negative polarity: f becomes 1 − f.
  assert.ok(Math.abs(toneMapper(tone({ curve: 'transmission', polarity: 'negative' }))(0.25) - (0.8 + 3.0 - 2.25591)) <= 0.0006);
  assert.ok(Math.abs(toneMapper(tone({ curve: 'perceptual', polarity: 'negative' }))(0.5) - (0.8 + 3.0 - 1.2734)) <= 0.0006);
  // AC-03 at the defaults, the same through the mapper.
  assert.deepEqual([0, 255, 128].map((q) => at(q / 255, {})), [3.0, 0.8, 1.896]);
});

type Over = Partial<CylinderSettings & NightlightSettings & DomeSettings>;
const SHAPE_CHECKS: [string, (over: Over) => string[]][] = [
  ['cylinder', (over) => checkSettings({ ...CYLINDER_DEFAULTS, ...over } as CylinderSettings).warnings],
  ['nightlight', (over) => checkNightlight({ ...NIGHTLIGHT_DEFAULTS, ...over } as NightlightSettings, 4 / 3).warnings],
  ['dome', (over) => checkDome({ ...DOME_DEFAULTS, ...over } as DomeSettings).warnings],
];

test('C-30: each shape refuses a thickness range under 0.2 mm, less 10⁻⁹', () => {
  for (const [name, check] of SHAPE_CHECKS) {
    assert.throws(() => check({ tMin: 0.8, tMax: 0.99 }), (e: unknown) => isRefusal('C-30')(e) && /at least 1 mm/.test((e as Error).message), name);
    assert.throws(() => check({ tMin: 1.1, tMax: 1.2999 }), isRefusal('C-30'), name);
    // Exactly 0.2 apart, whichever way the subtraction rounds.
    for (const [tMin, tMax] of [[0.8, 1.0], [1.1, 1.3], [2, 2.2], [4.8, 5.0]]) check({ tMin, tMax });
  }
});

test('C-31, C-32: each shape warns when t_min is under two lines and when t_max is over 5.0 mm', () => {
  const has = (warnings: string[], rule: string) => warnings.some((w) => w.startsWith(`${rule}:`));
  for (const [name, check] of SHAPE_CHECKS) {
    const defaults = check({});
    assert.ok(!has(defaults, 'C-31') && !has(defaults, 'C-32'), `${name} at the defaults`);
    assert.ok(has(check({ tMin: 0.6 }), 'C-31'), `${name}: 0.6 mm is under two 0.4 mm lines`);
    assert.ok(!has(check({ tMin: 0.8 }), 'C-31'), `${name}: 0.8 mm is two lines`);
    assert.ok(has(check({ tMin: 1.0, lineWidth: 0.6 }), 'C-31'), `${name}: 1.0 mm is under two 0.6 mm lines`);
    assert.ok(has(check({ tMax: 5.5 }), 'C-32'), `${name}: 5.5 mm`);
    assert.ok(!has(check({ tMax: 5.0 }), 'C-32'), `${name}: 5.0 mm is not over 5.0`);
  }
});

test('C-13: the border thickness equals t_max and follows it until it is set', () => {
  const photo = grey(160, 80, 128);
  for (const tMax of [3.0, 4.2]) {
    const cyl = cylinderSamples(photo, { tMax, diameter: 40, height: 30, pitch: 0.5, fitter: false });
    const nl = nightlightSamples(photo, { tMax, pitch: 0.5 });
    const dm = domeSamples(photo, { tMax, sphereDiameter: 60, holderSize: 45, bulbDiameter: 30, pitch: 0.5, photoKind: 'map' });
    assert.equal(cyl.borderValue, tMax);
    assert.equal(nl.panel.thickness[0], tMax, 'nightlight: the corner sample is in the border');
    for (const [name, thickness, inPhoto] of [['cylinder', cyl.thickness, cyl.inPhoto], ['dome', dm.thickness, dm.inPhoto]] as const) {
      let border = 0;
      for (let k = 0; k < thickness.length; k++) {
        if (inPhoto[k] || (name === 'cylinder' && k % cyl.nU === 0)) continue; // at the back, the groove for the seams (CE-04)
        border++;
        if (thickness[k] !== tMax) assert.fail(`${name}: border sample ${k} is ${thickness[k]}, not ${tMax}`);
      }
      assert.ok(border > 100, `${name}: ${border} border samples`);
    }
  }
  // Once set, it no longer follows.
  const set = cylinderSamples(photo, { tMax: 4.2, borderThickness: 2.5, diameter: 40, height: 30, pitch: 0.5, fitter: false });
  assert.equal(set.borderValue, 2.5);
  assert.equal(nightlightSamples(photo, { tMax: 4.2, borderThickness: 2.5, pitch: 0.5 }).panel.thickness[0], 2.5);
  // Thin style uses t_min whatever the border thickness (C-11).
  assert.equal(cylinderSamples(photo, { tMax: 4.2, borderStyle: 'thin', diameter: 40, height: 30, pitch: 0.5, fitter: false }).borderValue, 0.8);
});

test('PV-09: the lit preview uses the job\'s profile, the one the curves use', () => {
  const photo = ramp(160, 80);
  const steep: ProfileSpec = { kind: 'stored', name: 'steep', points: [[0, 0.9], [10, 0.009]] };
  const profile = storedProfile(steep.name, steep.points);
  const builds: [string, (p: ProfileSpec) => PreviewData][] = [
    ['cylinder', (p) => previewCylinder(photo, { diameter: 40, height: 30, fitter: false, profile: p })],
    ['nightlight', (p) => previewNightlight(photo, { profile: p })],
    ['dome', (p) => previewDome(photo, { sphereDiameter: 60, holderSize: 45, bulbDiameter: 30, photoKind: 'map', profile: p })],
  ];
  // Lamp in place off, white lamp and filament, level 5: C = T(t) / T(t_min) (PV-05).
  const lighting = { ...LIGHTING_DEFAULTS, lampInPlace: false };
  for (const [name, build] of builds) {
    const plain = build(GENERIC_WHITE);
    const stored = build(steep);
    assert.deepEqual(stored.profile, steep, name);
    assert.deepEqual(plain.profile, GENERIC_WHITE, name);
    // Linear needs no profile (I-10), so the walls are the same and only the light differs.
    assert.deepEqual(stored.thickness, plain.thickness, `${name}: Linear walls`);
    const colours = previewColours(stored, lighting, null);
    const generic = previewColours(plain, lighting, null);
    let differ = 0;
    for (let v = 0; v < stored.thickness.length; v++) {
      const expected = Math.round(255 * enc(Math.min(1, profile.T(stored.thickness[v]) / profile.T(stored.tMin))));
      if (colours[3 * v] !== expected) assert.fail(`${name}: vertex ${v} is ${colours[3 * v]}, not ${expected}`);
      if (colours[3 * v] !== generic[3 * v]) differ++;
    }
    assert.ok(differ > stored.thickness.length / 4, `${name}: only ${differ} vertices changed with the profile`);
  }
});

function runCli(args: string[]): { status: number | null; text: string } {
  const run = spawnSync('node', ['build/src/cli/lithophun.js', ...args], { encoding: 'utf8' });
  return { status: run.status, text: run.stdout + run.stderr };
}

test('The command takes the tone settings for every shape and refuses bad ones before writing', async () => {
  const out = 'build/test-out/tone-cli';
  await rm(out, { force: true, recursive: true });
  await mkdir(out, { recursive: true });
  // Without the rules' IDs, as the Node command says them (page text v1.0, RC-05).
  const cases: [string, string[], RegExp][] = [
    ['cylinder', ['--curve', 'wiggly'], /Refused\. Tone curve wiggly/],
    ['nightlight', ['--polarity', 'sideways'], /Refused\. Polarity/],
    ['dome', ['--t-min', '0.8', '--t-max', '0.9'], /Refused\. Maximum thickness must be at least 1 mm/],
    ['cylinder', ['--gamma', '5'], /Refused\. Gamma/],
    ['nightlight', ['--profile', 'red-pla'], /Refused\. The profile file red-pla could not be read/], // not generic-white, so a file (FC-42)
    ['dome', ['--brightness', '1.5'], /Refused\. Brightness/],
  ];
  for (const [shape, args, pattern] of cases) {
    const run = runCli([shape, P1, ...args, '--out', out]);
    assert.equal(run.status, 1, run.text);
    assert.match(run.text, pattern);
    assert.match(run.text, /No file was written/);
  }
  const run = runCli([
    'cylinder', P1, '--no-fitter', '--diameter', '40', '--height', '30', '--curve', 'perceptual', '--polarity', 'negative',
    '--t-min', '0.6', '--t-max', '5.5', '--brightness', '0.1', '--contrast', '-0.2', '--gamma', '1.5', '--profile', 'generic-white',
    '--format', 'stl', '--out', out,
  ]);
  assert.equal(run.status, 0, run.text);
  assert.match(run.text, /^Tone: Perceptual, negative, 0\.6 to 5\.5 mm, brightness 0\.1, contrast -0\.2, gamma 1\.5, profile Generic white$/m);
  // RC-05 (page text v1.0): the warnings without their rules' IDs.
  assert.match(run.text, /Warning: the thinnest wall is under two lines/);
  assert.match(run.text, /Warning: little light will pass/);
  // Negative polarity: the photo's darkest part is the thinnest wall, which need not reach t_min.
  const thinnest = /pass {2}no thickness in the map is under t_min − 0\.01 mm: thinnest ([\d.]+) mm/.exec(run.text); // RC-03: by its name
  assert.ok(thinnest && +thinnest[1] >= 0.6 && +thinnest[1] <= 5.5, run.text);
  const stl = await readFile(`${out}/P1-bad-cats-27970984816-cropped-2025-cylinder.stl`);
  assert.ok(stl.length > 84, 'the STL was written');
});
