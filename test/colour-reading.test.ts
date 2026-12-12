// Measuring colour filaments: CT-07 and CT-08,
// with CO-61's thin end and long sides, CO-62's refusal, and FC-38 (a) and
// its warning, per channel.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import { stripPhoto, type Pt } from '../src/calibrate.js';
import { readColourStrip, fitLogLine } from '../src/colour-reading.js';
import { colourProfileFileText, parseColourProfileFile, slotProfile, type ColourProfileSpec, type SlotSpec } from '../src/colour.js';
import { buildColourPanel } from '../src/colour-panel.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportColourPanel } from '../src/export.js';
import { jobName } from '../src/cylinder.js';
import { decodePng, type Rgba8 } from '../src/png.js';
import { MemorySink } from '../src/sink.js';
import { enc } from '../src/photo.js';

// ---- A synthetic photo of the colour strip on a lit screen, from FA-04's camera model.

const W = 3000, H = 2000, CU = W / 2, CV = H / 2;
const DISTANCE = 400;
const FOCAL = 13 * DISTANCE;

interface View {
  turn: number;
  tilt: number;
  axis: number;
}

function trig(view: View) {
  const r = Math.PI / 180;
  return { ct: Math.cos(view.turn * r), st: Math.sin(view.turn * r), ca: Math.cos(view.tilt * r), sa: Math.sin(view.tilt * r), cp: Math.cos(view.axis * r), sp: Math.sin(view.axis * r) };
}

/** Strip (x, y) in mm to photo pixels: turned about the strip's centre (60, 10), tilted, then seen in perspective. */
function project(view: View, x: number, y: number): Pt {
  const { ct, st, ca, sa, cp, sp } = trig(view);
  const xc = x - 60, yc = y - 10;
  const X = xc * ct - yc * st, Y = xc * st + yc * ct;
  const X1 = X * cp + Y * sp, Y1 = -X * sp + Y * cp;
  const Yt = Y1 * ca, Zt = Y1 * sa;
  const X2 = X1 * cp - Yt * sp, Y2 = X1 * sp + Yt * cp;
  const s = FOCAL / (DISTANCE + Zt);
  return [CU + s * X2, CV + s * Y2];
}

function unproject(view: View, u: number, v: number): Pt {
  const { ct, st, ca, sa, cp, sp } = trig(view);
  const p = (u - CU) / FOCAL, q = (v - CV) / FOCAL;
  const p1 = p * cp + q * sp, q1 = -p * sp + q * cp;
  const Y1 = (q1 * DISTANCE) / (ca - q1 * sa);
  const X1 = p1 * (DISTANCE + Y1 * sa);
  const X = X1 * cp - Y1 * sp, Y = X1 * sp + Y1 * cp;
  return [X * ct + Y * st + 60, -X * st + Y * ct + 10];
}

/** The clear white screen: 0.8 at the centre, falling by 20% to the corners, in every channel. */
const screen = (u: number, v: number) => 0.8 * (1 - (0.2 * ((u - CU) ** 2 + (v - CV) ** 2)) / (CU * CU + CV * CV));

/** True A_c and k_c per channel. */
interface Filament {
  A: [number, number, number];
  k: [number, number, number];
}

/** A channel's 8-bit value in place of the drawn one, given the strip position and the channel (0 to 2); undefined keeps it. */
type ChannelValue = (x: number, y: number, c: number) => number | undefined;

function render(view: View, f: Filament, h: number, value8?: ChannelValue): Rgba8 {
  const data = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const u = i + 0.5, v = j + 0.5;
      const [x, y] = unproject(view, u, v);
      const light = screen(u, v);
      const o = 4 * (j * W + i);
      const inside = x >= 0 && x <= 120 && y >= 0 && y <= 20;
      const t = h * Math.min(12, Math.max(1, Math.ceil(x / 10)));
      for (let c = 0; c < 3; c++) {
        const value = inside ? light * f.A[c] * Math.exp(-f.k[c] * t) : light;
        data[o + c] = Math.round(255 * enc(Math.min(1, Math.max(0, value))));
      }
      if (value8) for (let c = 0; c < 3; c++) data[o + c] = value8(x, y, c) ?? data[o + c];
      data[o + 3] = 255;
    }
  }
  return { width: W, height: H, data };
}

const cornersOf = (view: View): Pt[] => [project(view, 0, 0), project(view, 120, 0), project(view, 120, 20), project(view, 0, 20)];
const VIEWS: View[] = [0, 90, 180, 270].map((turn) => ({ turn: turn + 4, tilt: 10, axis: 30 }));
const ORANGE: Filament = { A: [0.93, 0.86, 0.95], k: [0.6, 2.2, 3.6] };

test('CT-07: a synthetic colour strip photo gives each A_c and k_c within 3%, and every profile falls strictly', () => {
  for (const [n, view] of VIEWS.entries()) {
    const photo = stripPhoto(render(view, ORANGE, 0.08), true);
    const c = cornersOf(view);
    // Either long side may be y = 0, and the corners may come in any order (CO-61).
    for (const clicks of n % 2 === 0 ? [c, [c[3], c[2], c[0], c[1]]] : [[c[2], c[3], c[0], c[1]]]) {
      const reading = readColourStrip(photo, clicks, 0.08);
      const what = `turn ${view.turn}°`;
      assert.deepEqual(reading.refusals, [], what);
      assert.equal(reading.boxes.length, 36);
      // The thin end is found: step 1 is the brightest in every channel.
      for (let ch = 0; ch < 3; ch++) assert.ok(reading.steps[0].T[ch] > reading.steps[11].T[ch], `${what}: channel ${ch}`);
      for (let ch = 0; ch < 3; ch++) {
        const fit = reading.fits![ch];
        assert.ok(Math.abs(fit.A / ORANGE.A[ch] - 1) <= 0.03, `${what}: A_${ch} ${fit.A}, true ${ORANGE.A[ch]}`);
        assert.ok(Math.abs(fit.k / ORANGE.k[ch] - 1) <= 0.03, `${what}: k_${ch} ${fit.k}, true ${ORANGE.k[ch]}`);
      }
      // Every profile falls strictly (I-13): the profile is accepted by the colour panel's own check.
      const spec: ColourProfileSpec = { kind: 'colour', name: 'orange', channels: reading.channels! };
      const profile = slotProfile(spec);
      for (const ch of profile.channels) assert.ok(ch.logs[1] < ch.logs[0]);
    }
  }
});

test('CO-62: a channel with fewer than 3 steps between T 0.01 and 1 is refused, naming the channel', () => {
  const view = VIEWS[0];
  const dark: Filament = { A: [0.93, 0.86, 0.95], k: [0.6, 2.2, 40] };
  const reading = readColourStrip(stripPhoto(render(view, dark, 0.08), true), cornersOf(view), 0.08);
  assert.ok(reading.refusals.some((r) => /^CO-62: the B channel has [0-2] steps? with T between 0.01 and 1/.test(r)), reading.refusals.join('\n'));
  assert.equal(reading.channels, null);
});

test('FC-38 (a) and its warning per channel (calibration v1.2): an R channel at 252 in 30% of a reference box warns, naming R; a G channel at 255 in 2% refuses, naming G', () => {
  const view = VIEWS[0];
  const inBoxA5 = (x: number, y: number) => x >= 42 && x <= 48 && y >= 23 && y <= 28; // box A of step 5
  let k = 0;
  const warm = readColourStrip(stripPhoto(render(view, ORANGE, 0.08, (x, y, c) => (c === 0 && inBoxA5(x, y) && k++ % 10 < 3 ? 252 : undefined)), true), cornersOf(view), 0.08);
  assert.deepEqual(warm.refusals, []);
  assert.ok(
    warm.warnings.some((w) => /^FC-38: the screen is close to clipping in the photo's R channel\. In 1 reference box, more than 1% of the pixels have an R value of 250 or more .*The reading is still accepted\.$/.test(w)),
    warm.warnings.join('\n'),
  );
  assert.ok(!warm.warnings.some((w) => /channel\. In .* (a G|a B) value/.test(w)), 'only the R channel is close to clipping');
  for (let ch = 0; ch < 3; ch++) assert.ok(Math.abs(warm.fits![ch].A / ORANGE.A[ch] - 1) <= 0.03 && Math.abs(warm.fits![ch].k / ORANGE.k[ch] - 1) <= 0.03, `channel ${ch}`);
  let m = 0;
  const clipped = readColourStrip(stripPhoto(render(view, ORANGE, 0.08, (x, y, c) => (c === 1 && inBoxA5(x, y) && m++ % 50 === 0 ? 255 : undefined)), true), cornersOf(view), 0.08);
  assert.ok(clipped.refusals.some((r) => /^FC-38: the screen is clipped in the photo's G channel\. In 1 reference box, more than 1% of the pixels have a G value of 255 /.test(r)), clipped.refusals.join('\n'));
  assert.equal(clipped.channels, null);
});

test('CO-62: the fit is a least-squares line in ln T, with its root-mean-square error', () => {
  const line = fitLogLine([[0.1, Math.exp(-0.2)], [0.2, Math.exp(-0.4)], [0.3, Math.exp(-0.6)]]);
  assert.ok(Math.abs(line.k - 2) < 1e-12 && Math.abs(line.logA) < 1e-12 && line.rms < 1e-12);
});

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';

test('CT-08: a colour profile file saved from the page loads with the same channels, and the Node command gives every body the same thickness', async () => {
  // The page's measured profile, as the colour strip reading makes it (rounded as the file writes it).
  const view = VIEWS[0];
  const reading = readColourStrip(stripPhoto(render(view, ORANGE, 0.08), true), cornersOf(view), 0.08);
  const spec: ColourProfileSpec = { kind: 'colour', name: 'Measured orange', channels: reading.channels!, measured: '2026-12-06' };
  const text = colourProfileFileText(spec);
  const loaded = parseColourProfileFile(text);
  assert.deepEqual(loaded, spec, 'the same channels after loading');
  await mkdir('build/test-colour', { recursive: true });
  await writeFile('build/test-colour/measured-orange.json', text);
  // Orange, magenta and cyan surround white well enough for CO-19.
  const slots: SlotSpec[] = [{ kind: 'builtin', colour: 'cyan' }, { kind: 'builtin', colour: 'magenta' }, spec];
  const settings = { width: 60, pitch: 1, slots };
  const image = decodePng(new Uint8Array(await readFile(P1)), inflateSync);
  const fromPage = buildColourPanel(image, settings);
  const fromFile = buildColourPanel(image, { ...settings, slots: [slots[0], slots[1], loaded!] });
  assert.deepEqual(fromFile.layers, fromPage.layers, 'the same thickness for every body at every sample');
  // The Node command, given the file, writes the same 3MF the page writes. WR-77: the color panel is held back, and the
  // test hook builds it; WR-78: the command is "color", and the files' names say "color-panel".
  const run = spawnSync(process.execPath, ['build/src/cli/lithophun.js', 'color', P1, '--slot3', 'build/test-colour/measured-orange.json', '--width', '60', '--pitch', '1', '--format', '3mf', '--out', 'build/test-colour'], { encoding: 'utf8', env: { ...process.env, LITHOPHUN_TEST: 'color' } });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const job = jobName(P1, 'color-panel');
  const validations = fromPage.bodies.map((mesh, b) => validate(mesh, { thickness: fromPage.bodyThickness[b], tMin: fromPage.bodyMinimum[b], selfIntersection: checkSelfIntersection }));
  const sink = new MemorySink();
  await exportColourPanel(fromPage, validations, '3mf', job, async () => sink);
  const written = new Uint8Array(await readFile(`build/test-colour/${job}.3mf`));
  assert.deepEqual(written, sink.bytes(), 'the page and the Node command give the same file');
  assert.match(run.stdout, /3 Measured orange/);
});
