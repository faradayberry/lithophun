// Where the 3D view looks from (VF-01 to VF-05): VA-01 and VA-04, the sizes the
// rules compare, taken from previews of each shape, the view itself on a
// stand-in canvas, and what the page's files show of VA-02, VA-05 and VA-06,
// which need a browser and are run by hand.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { FIELD_OF_VIEW, viewAfter, viewedModel, viewFrom, viewStartsAgain, type ViewCamera, type ViewedModel, type ViewName } from '../src/view-fit.js';
import { COARSE_DIVISIONS, PREVIEW_DIVISIONS, previewColourPanel, previewCylinder, previewDome, previewNightlight } from '../src/preview-mesh.js';
import { colourSets, LIGHTING_DEFAULTS, smoothPoint, type PreviewData, type V3 } from '../src/preview-light.js';
import { PreviewView, type ViewEnvironment } from '../web/preview-gl.js';
import type { Rgba8 } from '../src/png.js';

/** A photo of one gray. */
function photo(width: number, height: number, level = 128): Rgba8 {
  const data = new Uint8Array(width * height * 4);
  for (let k = 0; k < data.length; k += 4) data.set([level, level, level, 255], k);
  return { width, height, data };
}
/** A photo with light and dark all over, so that the relief's outline is uneven. */
function uneven(width: number, height: number): Rgba8 {
  const image = photo(width, height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) image.data.fill(Math.round(127 + 127 * Math.sin(x / 2) * Math.cos(y / 3)), 4 * (y * width + x), 4 * (y * width + x) + 3);
  return image;
}
const near = (actual: number, expected: number, what: string, within = 1e-4) => assert.ok(Math.abs(actual - expected) < within, `${what}: ${actual}, not ${expected}`);
const wide = photo(64, 32), tall = photo(40, 58);

/** Every point the view draws of a preview, three numbers a point: its vertices, the smooth face (PM-01), and a half wall's turned half a turn (PM-02). */
function drawn(d: PreviewData): Float64Array {
  const f = d.smooth!, built = d.positions.length, once = built + 3 * f.rows * f.cols;
  const points = new Float64Array(d.halfTurn ? 2 * once : once);
  points.set(d.positions);
  for (let j = 0; j < f.rows; j++) for (let i = 0; i < f.cols; i++) points.set(smoothPoint(f, i, j, d.positions), built + 3 * (j * f.cols + i));
  for (let k = once; k < points.length; k++) points[k] = k % 3 === 2 ? points[k - once] : -points[k - once];
  return points;
}
/**
 * How far the points reach toward the view's edges, from a camera `distance` mm from `target`, worked out here from the
 * angles: 1 is the edge, to either side and up and down, and no point is behind the camera.
 */
function reaches(points: Float64Array, { target, azimuth, elevation, distance }: ViewCamera, aspect: number): { across: number; up: number } {
  const [ca, sa, ce, se] = [Math.cos(azimuth), Math.sin(azimuth), Math.cos(elevation), Math.sin(elevation)];
  const slope = Math.tan((35 / 2) * (Math.PI / 180));
  let across = 0, up = 0;
  for (let k = 0; k < points.length; k += 3) {
    const x = points[k] - target[0], y = points[k + 1] - target[1], z = points[k + 2] - target[2];
    const away = distance - (ce * ca * x + ce * sa * y + se * z);
    assert.ok(away > 0, 'in front of the camera');
    across = Math.max(across, Math.abs(ca * y - sa * x) / (away * slope * aspect));
    up = Math.max(up, Math.abs(ce * z - se * (ca * x + sa * y)) / (away * slope));
  }
  return { across, up };
}
const middle = (d: PreviewData): V3 => [0, 1, 2].map((k) => (d.boundsMin[k] + d.boundsMax[k]) / 2) as V3;
/** A twentieth of the view free at each edge, of the two halves that reach from its middle; a preview's points are 32-bit floats. */
const FREE = 0.9 + 1e-7;
/**
 * VF-04: every point in view with the edges free, from 2.5 times the model's largest size away wherever that is far
 * enough. Farther only where it has to be: there the model fills the view to its free edges. The dome's sphere is taken
 * as round, and its points are a hair inside it. Returns whether the camera is farther away than 2.5 times.
 */
function keepsVF04(d: PreviewData, points: Float64Array, camera: ViewCamera, aspect: number, where: string): boolean {
  const { across, up } = reaches(points, camera, aspect), start = 2.5 * d.largest;
  assert.ok(across <= FREE && up <= FREE, `${where}: it reaches ${across} and ${up} of the way to the edges`);
  if (camera.distance === start) return false;
  assert.ok(camera.distance > start, `${where}: ${camera.distance} mm, nearer than ${start}`);
  assert.ok(Math.max(across, up) > 0.9 - 2e-4, `${where}: farther away than it needs, ${across} and ${up}`);
  const closer = reaches(points, { ...camera, distance: start }, aspect);
  assert.ok(Math.max(closer.across, closer.up) > 0.9, `${where}: 2.5 times its largest size would do`);
  return true;
}

test('VA-01, VF-01, VF-02: the view starts again at a change of shape, and at another photo that makes the width or the height over 5% larger or smaller, also after an empty view; it stays at another photo within 5%, and at the same photo whatever the size', () => {
  const panel: ViewedModel = { shape: 'colour', photo: 'a', size: [100, 3, 60], aspect: 1.5 };
  const next = (change: Partial<ViewedModel>): ViewedModel => ({ ...panel, ...change });
  // The first preview, and a change of shape, whatever the photo and the size.
  assert.equal(viewStartsAgain(null, panel), true);
  for (const change of [{ shape: 'nightlight' }, { shape: 'nightlight', photo: 'b' }, { shape: 'nightlight', size: [10, 3, 600] as V3 }]) assert.equal(viewStartsAgain(panel, next(change)), true);
  // Another photo: each way, and either size alone. The depth, which the Front view does not show, does not count.
  for (const [size, again] of [
    [[100, 3, 60], false], [[105, 3, 60], false], [[95, 3, 60], false], [[100, 3, 63], false], [[100, 3, 57], false], [[104, 3, 62.9], false], [[100, 20, 60], false],
    [[105.1, 3, 60], true], [[94.9, 3, 60], true], [[100, 3, 63.1], true], [[100, 3, 56.9], true], [[200, 3, 120], true], [[100, 3, 144.3], true],
  ] as [V3, boolean][]) {
    assert.equal(viewStartsAgain(panel, next({ photo: 'b', size })), again, `another photo, ${size}`);
    // After an empty view any photo counts as another one, the same one too.
    for (const name of ['a', 'b']) assert.equal(viewStartsAgain({ ...panel, photo: null }, next({ photo: name, size })), again, `${name} after an empty view, ${size}`);
    // The same photo, whose size a setting changed: the view does not start again, nor in a view of another size.
    for (const aspect of [1.5, 0.4]) assert.equal(viewStartsAgain(panel, next({ size, aspect })), false, `the same photo, ${size}`);
  }
  // Exactly 5% is not more than 5%.
  for (const size of [68, 144.3, 52, 33.3]) {
    for (const share of [0.95, 1.05]) assert.equal(viewStartsAgain({ ...panel, size: [100, 3, size] }, { ...panel, photo: 'b', size: [100, 3, size * share] }), false, `${size} mm times ${share}`);
  }
});

test('VF-01, VF-02: the size compared is the model\'s as its settings give it: with Lock proportions on, a photo of another shape changes the color panel\'s and the nightlight shade\'s by far more than 5%, as it does the cylinder\'s with Fit diameter to photos on, and no photo changes any other', () => {
  const viewed = (d: PreviewData, name: string) => viewedModel(d, name, 1.5);
  const panel = (p: Rgba8, name: string, settings = {}) => viewed(previewColourPanel(p, settings, COARSE_DIVISIONS), name);
  // PA-07: 100 mm wide, and (100 − 4) / aspect + 4 high.
  const first = panel(wide, 'wide');
  assert.equal(first.shape, 'colour');
  near(first.size[0], 100, 'the wide panel\'s width');
  near(first.size[2], 52, 'the wide panel\'s height');
  const second = panel(tall, 'tall');
  near(second.size[0], 100, 'the tall panel\'s width');
  near(second.size[2], (96 * 58) / 40 + 4, 'the tall panel\'s height');
  assert.equal(viewStartsAgain(first, second), true, 'a tall photo after a wide one');
  assert.equal(viewStartsAgain(second, first), true, 'and the other way round');
  assert.equal(viewStartsAgain(second, panel(photo(80, 116, 30), 'the same shape')), false, 'another photo of the same proportions');
  // VA-02 (b): the same photo, and Height set by hand: 60 mm, which makes the panel narrower too.
  const lower = panel(tall, 'tall', { width: (56 * 40) / 58 + 4 });
  near(lower.size[2], 60, 'the lower panel\'s height');
  assert.equal(viewStartsAgain(second, lower), false, 'a setting changes the size, and the view does not start again');
  const unlocked = { lock: false, width: 100, height: 80 };
  assert.deepEqual(panel(wide, 'wide', unlocked).size, panel(tall, 'tall', unlocked).size, 'Lock proportions off: the panel is the same for any photo');

  const shade = (p: Rgba8, name: string, settings = {}) => viewed(previewNightlight(p, settings, COARSE_DIVISIONS), name);
  assert.deepEqual([shade(wide, 'wide').size[0], shade(wide, 'wide').size[2]], [60, 80]);
  assert.deepEqual(shade(wide, 'wide').size, shade(tall, 'tall').size, 'with Lock proportions off, its default, the shade keeps its size');
  assert.equal(viewStartsAgain(shade(wide, 'wide', { lock: true }), shade(tall, 'tall', { lock: true })), true, 'with it on, the shade\'s height follows the photo');

  // The cylinder's diameter follows its photo too, while Fit diameter to photos is on. A tall photo once round makes too
  // thin a cylinder for the lamp fitter, so it is left off.
  const tube = (p: Rgba8, name: string, fitDiameter: boolean) => viewed(previewCylinder(p, { fitDiameter, fitter: false }, COARSE_DIVISIONS), name);
  assert.deepEqual(tube(wide, 'wide', false).size, tube(tall, 'tall', false).size, 'the cylinder at its defaults');
  assert.equal(viewStartsAgain(tube(wide, 'wide', true), tube(tall, 'tall', true)), true, 'the cylinder with its diameter fitted to the photo');
});

test('VF-01, VF-02, VF-05, DM-95: neither the photo\'s relief, nor a coarse or a fine grid, nor moving the dome\'s photo changes the size compared, which is the size of the model with its wall at its thickest', () => {
  // A thin border, and the photo over all it can cover: so the photo alone makes the model's outline.
  const black = photo(48, 48, 0), white = photo(48, 48, 255), thin = { borderStyle: 'thin', fit: 'fill' } as const;
  const shapes: [string, (p: Rgba8, more: object, divisions: number) => PreviewData, object[]][] = [
    ['cylinder', previewCylinder, [{}, { repeat: 2 }, thin, { ...thin, reliefSide: 'inside' }, { borderThickness: 8 }, { facingAngle: 30 }]],
    ['nightlight', previewNightlight, [{}, thin, { clip: 'ring' }, { width: 30, baseDiameter: 40, clip: 'ring', standoff: 60 }, { openingAngle: 60, standoff: 40, lock: true }]],
    ['dome', previewDome, [{}, thin, { ...thin, reliefSide: 'inside' }, { sphereDiameter: 60, holderSize: 45, bulbDiameter: 30, neckSlots: 0 }]],
    ['colour', previewColourPanel, [{}, thin, { borderThickness: 8 }]],
  ];
  for (const [shape, preview, settings] of shapes) {
    for (const more of settings) {
      const what = `${shape} ${JSON.stringify(more)}`;
      const d = preview(black, more, COARSE_DIVISIONS), { size } = d;
      assert.deepEqual(preview(white, more, COARSE_DIVISIONS).size, size, `${what}: a white photo`);
      assert.deepEqual(preview(uneven(48, 48), more, 512).size, size, `${what}: a finer grid`);
      // With a photo of plain black the wall is at its thickest, so what is drawn is as large, but for a round shape's
      // flat sides between its points; the dome's lowest point, which its vent hole cuts off or its cap band thins; and
      // the color panel's layers, which no color has at their thickest all at once.
      const points = drawn(d);
      for (const k of [0, 1, 2]) {
        let lo = Infinity, hi = -Infinity;
        for (let i = k; i < points.length; i += 3) {
          lo = Math.min(lo, points[i]);
          hi = Math.max(hi, points[i]);
        }
        const short = size[k] - (hi - lo);
        assert.ok(short > -1e-4 && short < 0.005 * size[k] + (shape === 'dome' && k === 2 ? 3 : shape === 'colour' && k === 1 ? 3 * 0.8 : 0), `${what}: size ${k} is ${hi - lo}, not ${size[k]}`);
      }
    }
  }
  // The photo of the dome, moved: wherever it lies, the view stays where it is, however little room is left at its edges.
  const dome = (angles: object, divisions = COARSE_DIVISIONS) => previewDome(uneven(64, 32), { photoKind: 'map', ...thin, ...angles }, divisions);
  const before = dome({});
  for (const aspect of [0.3, 1.5]) {
    const now = viewFrom('front', before, aspect);
    const last = viewedModel(before, 'map', aspect);
    for (const angles of [{ facingAngle: 90 }, { faceTilt: 10 }, { photoTurn: 77.7 }, { facingAngle: -120, faceTilt: -45, photoTurn: 30 }]) {
      const moved = dome(angles);
      assert.equal(viewAfter(last, viewedModel(moved, 'map', aspect), moved, now), now, JSON.stringify(angles));
    }
    // And at the finer preview that follows.
    const finer = dome({}, 512);
    assert.equal(viewAfter(last, viewedModel(finer, 'map', aspect), finer, now), now);
  }
});

test('VA-04, VF-04: each shape at its defaults and at the ends of its sizes, the lamp at either end of its range, from the Front, the Side and Below, in views 0.25 to 2.5 times as wide as high: every point in view, a twentieth free at each edge; 2.5 times the largest size away wherever that is far enough', () => {
  const C = COARSE_DIVISIONS, square = uneven(48, 48);
  const jobs: [string, PreviewData][] = [
    ['the cylinder at its defaults', previewCylinder(square, {}, C)],
    ['a cylinder twice round, its wall built half', previewCylinder(uneven(64, 32), { repeat: 2 }, C)],
    ['the smallest cylinder', previewCylinder(square, { diameter: 20, height: 10, fitter: false, borderWidth: 1, fit: 'fill' }, C)],
    ['the largest cylinder', previewCylinder(square, { diameter: 400, height: 400 }, C)],
    ['a tall thin cylinder', previewCylinder(square, { diameter: 20, height: 400, fitter: false, fit: 'fill' }, C)],
    ['a low wide cylinder', previewCylinder(square, { diameter: 400, height: 10, fitter: false, borderWidth: 0, fit: 'fill' }, C)],
    ['a cylinder with its relief inside, facing 30°', previewCylinder(square, { reliefSide: 'inside', facingAngle: 30 }, C)],
    ['the nightlight shade at its defaults', previewNightlight(square, {}, C)],
    ['the smallest nightlight shade', previewNightlight(square, { width: 30, height: 30 }, C)],
    ['the largest nightlight shade', previewNightlight(square, { width: 150, height: 150, standoff: 80, baseDiameter: 40, clipWall: 4, clip: 'ring' }, C)],
    ['a tall narrow nightlight shade', previewNightlight(square, { width: 30, height: 150 }, C)],
    ['a low wide nightlight shade', previewNightlight(square, { width: 150, height: 30 }, C)],
    ['a nightlight shade narrower than its clip', previewNightlight(square, { width: 30, height: 30, baseDiameter: 40, clipWall: 4, clip: 'ring', standoff: 80 }, C)],
    ['the dome at its defaults', previewDome(square, {}, C)],
    ['the dome with its relief inside', previewDome(square, { reliefSide: 'inside' }, C)],
    ['the smallest dome, on its longest neck', previewDome(square, { sphereDiameter: 60, holderSize: 41, neckWall: 1.6, bulbDiameter: 30, screwOffset: 19, holderDepth: 60, globeDrop: 15, neckSlots: 0 }, C)],
    ['the largest dome', previewDome(square, { sphereDiameter: 300, holderSize: 160 }, C)],
    ['the largest dome, inside, on its longest neck', previewDome(square, { sphereDiameter: 300, holderSize: 160, reliefSide: 'inside', screwOffset: 19, holderDepth: 60, globeDrop: 15, neckSlots: 0 }, C)],
    ['the color panel at its defaults', previewColourPanel(wide, {}, C)],
    ['the color panel at its defaults, with a tall photo', previewColourPanel(tall, {}, C)],
    ['the smallest color panel', previewColourPanel(square, { width: 10 }, C)],
    ['the largest color panel', previewColourPanel(square, { width: 1000 }, C)],
    ['a low wide color panel', previewColourPanel(square, { width: 1000, height: 10, lock: false, borderWidth: 1 }, C)],
    ['a tall narrow color panel', previewColourPanel(square, { width: 10, height: 1000, lock: false, borderWidth: 1 }, C)],
    ['the thickest color panel', previewColourPanel(square, { width: 10, tMax: 20 }, C)],
  ];
  assert.ok(jobs.some(([, d]) => d.halfTurn) && jobs.some(([, d]) => d.smooth!.kind === 'sphere' && d.smooth!.r === d.size[0] / 2), 'among them a wall built half, and a dome whose smooth face is the outer one');
  const farther = new Set<string>();
  for (const [what, d] of jobs) {
    const points = drawn(d);
    const aim = d.shape === 'dome' ? [0, 0, 0] : middle(d);
    for (const name of ['front', 'side', ...(d.below ? ['below'] : [])] as ViewName[]) {
      for (const aspect of [0.25, 0.5, 0.75, 1, 1.5, 2.5]) {
        const where = `${what}, from the ${name}, in a view ${aspect} times as wide as high`;
        const camera = viewFrom(name, d, aspect);
        // The lamp, which PV-41 aimed at, has no say.
        for (const lampDefault of d.lampRange) assert.deepEqual(viewFrom(name, { ...d, lampDefault } as PreviewData, aspect), camera, where);
        assert.deepEqual(camera.target, aim, `${where}: aimed at the middle`);
        assert.equal(camera.zoomed, false);
        const beyond = keepsVF04(d, points, camera, aspect, where);
        if (beyond) farther.add(`${name} ${aspect}`);
        if (/defaults/.test(what) && name === 'front' && aspect >= 0.75) assert.equal(beyond, false, where);
      }
    }
  }
  for (const where of ['front 0.25', 'front 0.5', 'front 0.75', 'front 1.5', 'side 0.25', 'below 0.25']) assert.ok(farther.has(where), `farther away somewhere: ${where}`);
  // On the grid of the preview as it stands, too.
  for (const d of [previewNightlight(square, {}, PREVIEW_DIVISIONS), previewCylinder(uneven(64, 32), { repeat: 2 }, PREVIEW_DIVISIONS)]) {
    assert.equal(keepsVF04(d, drawn(d), viewFrom('front', d, 0.4), 0.4, d.shape), true);
  }
});

test('VA-01, VF-04, VF-05: until the user zooms, a model of another size that no longer shows whole is aimed at and shown whole, from the direction the view had; one that still does moves nothing; once the user has zoomed, neither does, until Reset view or a new start', () => {
  const shade = (height: number, more = {}) => previewNightlight(uneven(40, 50), { height, ...more }, COARSE_DIVISIONS);
  const seen = (d: PreviewData, aspect = 1.5, name = 'a') => viewedModel(d, name, aspect);
  const low = shade(80), tallest = shade(150), aBitTaller = shade(84);
  const whole = (d: PreviewData, camera: ViewCamera, aspect = 1.5) => {
    const { across, up } = reaches(drawn(d), camera, aspect);
    return Math.max(across, up) <= FREE;
  };
  const start = viewAfter(null, seen(low), low, { target: [9, 9, 9], azimuth: 1, elevation: 1, distance: 1, zoomed: true });
  assert.deepEqual(start, viewFrom('front', low, 1.5), 'the first preview starts the view');
  assert.deepEqual([start.azimuth, start.elevation, start.zoomed], [-Math.PI / 2, 0, false], 'from the Front');
  const turned: ViewCamera = { ...start, azimuth: start.azimuth + 0.6, elevation: 0.25 };
  // A little taller: the whole model still shows, and the view is left as it is.
  assert.ok(whole(aBitTaller, turned));
  assert.equal(viewAfter(seen(low), seen(aBitTaller), aBitTaller, turned), turned);
  // Much taller: part of it would be out of view, so the view aims at the new model and shows all of it, as it was turned.
  assert.ok(!whole(tallest, turned));
  const fitted = viewAfter(seen(low), seen(tallest), tallest, turned);
  assert.deepEqual([fitted.azimuth, fitted.elevation, fitted.zoomed], [turned.azimuth, turned.elevation, false]);
  assert.deepEqual(fitted.target, middle(tallest));
  assert.ok(whole(tallest, fitted) && fitted.distance >= 2.5 * tallest.largest);
  // Smaller again: it still shows whole, so nothing moves. And from there the larger one shows whole too.
  assert.equal(viewAfter(seen(tallest), seen(low), low, fitted), fitted);
  assert.equal(viewAfter(seen(low), seen(tallest), tallest, fitted), fitted);
  // The same for a change of its width alone, and of its depth alone, which the Side view shows.
  const broad = shade(80, { width: 150 }), deep = shade(80, { standoff: 80 }), fromSide = viewFrom('side', low, 0.6);
  assert.ok(!whole(broad, start, 0.6) && !whole(deep, fromSide, 0.6));
  const wider = viewAfter(seen(low, 0.6), seen(broad, 0.6), broad, start), deeper = viewAfter(seen(low, 0.6), seen(deep, 0.6), deep, fromSide);
  assert.deepEqual([wider, deeper], [viewFrom('front', broad, 0.6), viewFrom('side', deep, 0.6)]);
  assert.ok(whole(broad, wider, 0.6) && whole(deep, deeper, 0.6));
  // Once the user has zoomed, in or out, the view stays where it is, at any size.
  for (const distance of [60, 190, 900]) {
    const zoomed = { ...turned, distance, zoomed: true };
    for (const d of [aBitTaller, tallest]) assert.equal(viewAfter(seen(low), seen(d), d, zoomed), zoomed, `${distance}`);
    // A view button then keeps that distance, and aims at the middle; Reset view takes VF-04's again.
    const side = viewFrom('side', tallest, 1.5, zoomed);
    assert.deepEqual(side, { target: middle(tallest), azimuth: 0, elevation: 0, distance, zoomed: true });
    assert.deepEqual(viewFrom('front', tallest, 1.5), { ...viewFrom('front', tallest, 1.5, turned), zoomed: false });
    // Another photo that starts the view again (VF-01) ends the zoom as well.
    assert.deepEqual(viewAfter(seen(low), seen(tallest, 1.5, 'b'), tallest, zoomed), viewFrom('front', tallest, 1.5));
  }
  // Without a zoom, each view button takes VF-04's distance for its own direction.
  const squat = shade(30, { width: 30, standoff: 80 });
  assert.notEqual(viewFrom('side', squat, 0.5, turned).distance, viewFrom('front', squat, 0.5, turned).distance);
  for (const name of ['front', 'side'] as const) assert.deepEqual(viewFrom(name, squat, 0.5, turned), viewFrom(name, squat, 0.5));

  // The same size: the view stays, also where the user turned it so that a corner comes near the edge.
  const close: ViewCamera = { ...turned, distance: 110 };
  assert.ok(!whole(low, close));
  assert.equal(viewAfter(seen(low), seen(low), low, close), close, 'the same preview again');
  assert.equal(viewAfter(seen(low), seen(low, 1.5, 'b'), low, close), close, 'another photo, the same size');
  assert.equal(viewAfter({ ...seen(low), photo: null }, seen(low), low, close), close, 'after an empty view');
  // Another photo that makes it 4% higher does not start the view again, but the whole model still stays in view.
  const photoB = shade(83.2), fit = viewAfter(seen(low), seen(photoB, 1.5, 'b'), photoB, close);
  assert.ok(whole(photoB, fit) && fit.azimuth === close.azimuth && fit.elevation === close.elevation);

  // From all round, and from above and below, whole and no farther away than that: the cylinder whose wall is built half,
  // and the nightlight shade with its clip on one side only.
  for (const d of [previewCylinder(uneven(64, 32), { repeat: 2 }, COARSE_DIVISIONS), shade(80, { width: 150, standoff: 60 })]) {
    const points = drawn(d);
    for (let azimuth = -3; azimuth < 3.2; azimuth += 0.7) {
      for (const elevation of [-1.2, -0.3, 0.5]) {
        const now: ViewCamera = { target: [0, 0, 0], azimuth, elevation, distance: 1, zoomed: false };
        keepsVF04(d, points, viewAfter({ ...seen(d, 0.4), size: [1, 1, 1] }, seen(d, 0.4), d, now), 0.4, `${d.shape} from ${azimuth}, ${elevation}`);
      }
    }
  }

  // The view itself made narrower, as a window is, by the same rule: the model goes on showing whole, until the user zooms.
  const panel = previewColourPanel(wide, {}, COARSE_DIVISIONS), front = viewFrom('front', panel, 1.5);
  assert.ok(whole(panel, front) && !whole(panel, front, 0.4));
  const narrow = viewAfter(seen(panel), seen(panel, 0.4), panel, front);
  assert.ok(whole(panel, narrow, 0.4) && narrow.distance > front.distance);
  assert.equal(viewAfter(seen(panel, 0.4), seen(panel), panel, narrow), narrow, 'wider again: it still shows whole');
  const zoomedIn = { ...front, zoomed: true };
  assert.equal(viewAfter(seen(panel), seen(panel, 0.4), panel, zoomedIn), zoomedIn);
});

test('VF-04, VF-05: the view draws from where it is told; the wheel zooms it, and a drag does not; what it draws keeps the edges free; and it tells of a change of its own size before it draws', () => {
  (globalThis as { window?: unknown }).window ??= { devicePixelRatio: 1 };
  /** A stand-in for the drawing context: it takes every call, and keeps the matrix the model is drawn with in each frame. */
  const frames: Float32Array[] = [];
  let first = true;
  const own: Record<string, unknown> = {
    isContextLost: () => false,
    getError: () => 0,
    clear: () => (first = true),
    uniformMatrix4fv: (_at: unknown, _transpose: boolean, m: Float32Array) => {
      if (first) frames.push(m.slice());
      first = false;
    },
  };
  const gl = new Proxy(own, { get: (of, name) => of[name as string] ?? (/^[A-Z0-9_]+$/.test(String(name)) ? 1 : () => ({})) });
  const listeners = new Map<string, (event: unknown) => void>();
  const canvas = {
    clientWidth: 900, clientHeight: 600, width: 0, height: 0, style: {}, getContext: () => gl, setPointerCapture() {},
    addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: canvas.clientWidth, height: canvas.clientHeight }),
  };
  let resized = () => {};
  const env: ViewEnvironment = { newCanvas: () => canvas as unknown as HTMLCanvasElement, after: () => () => {}, watchSize: (_canvas, fn) => ((resized = fn), () => {}) };
  const view = new PreviewView(canvas as unknown as HTMLCanvasElement, env);
  const fire = (type: string, event: object) => listeners.get(type)!({ preventDefault() {}, pointerId: 1, button: 0, pointerType: 'mouse', ...event });
  /** The farthest any drawn point comes toward an edge, by the matrix the view gave the context, in the last frame or another. */
  const asDrawn = (d: PreviewData, m = frames.at(-1)!) => {
    const p = drawn(d);
    let most = 0;
    for (let k = 0; k < p.length; k += 3) {
      const at = (r: number) => m[r] * p[k] + m[4 + r] * p[k + 1] + m[8 + r] * p[k + 2] + m[12 + r];
      most = Math.max(most, Math.abs(at(0) / at(3)), Math.abs(at(1) / at(3)));
    }
    return most;
  };
  assert.equal(FIELD_OF_VIEW, 35);
  const d = previewNightlight(uneven(40, 50), { width: 150, height: 60 }, COARSE_DIVISIONS);
  assert.equal(view.setMesh(d, colourSets(d, LIGHTING_DEFAULTS, null)), true);
  // Where it is told, as wide as it is: in a narrow canvas the model fills the width but for its free edges.
  for (const [w, h] of [[900, 600], [240, 600], [600, 1500]]) {
    [canvas.clientWidth, canvas.clientHeight] = [w, h];
    assert.equal(view.aspect, w / h);
    const camera = viewFrom('front', d, view.aspect);
    view.look(camera);
    assert.deepEqual(view.camera, camera);
    const most = asDrawn(d);
    assert.ok(w > h ? most < 0.9 : Math.abs(most - 0.9) < 1e-4, `${w} × ${h}: ${most}`);
  }
  // A drag turns it, and is no zoom; nor is a wheel that does not move it, as a sideways scroll does not.
  const before = view.camera;
  fire('pointerdown', { clientX: 10, clientY: 10 });
  fire('pointermove', { clientX: 50, clientY: 30 });
  fire('pointerup', { clientX: 50, clientY: 30 });
  fire('wheel', { deltaY: 0 });
  assert.deepEqual(view.camera, { ...before, azimuth: before.azimuth - 0.4, elevation: 0.2 });
  fire('wheel', { deltaY: -300 });
  assert.equal(view.camera.zoomed, true);
  near(view.camera.distance, before.distance * Math.exp(-0.3), 'nearer', 1e-9);
  view.look(before);
  assert.equal(view.camera.zoomed, false, 'told where to look, it has its own distance again');
  // Its own size changes: the page is told first, so that what is drawn then is already where it says.
  [canvas.clientWidth, canvas.clientHeight] = [180, 600];
  frames.length = 0;
  let told = 0;
  view.onResized = () => {
    told++;
    view.look(viewFrom('front', d, view.aspect));
  };
  resized();
  assert.equal(told, 1);
  assert.ok(frames.length > 0);
  for (const m of frames) near(asDrawn(d, m), 0.9, 'drawn in the narrower canvas', 1e-4);
  view.onResized = null;
  resized(); // before the page has one, it is only drawn
  assert.equal(told, 1);
});

test('VF-01 to VF-05: the page asks the rules as each preview comes, once the view has its mesh, of the last one it showed, whose size outlives an empty view; also when the view changes size, and at the view buttons and Reset view; and nothing else moves the view', async () => {
  const main = new TextDecoder().decode(await readFile('web/main.ts'));
  const body = (name: string) => {
    const start = main.indexOf(`function ${name}(`);
    assert.ok(start >= 0, name);
    return main.slice(start, main.indexOf('\n}\n', start));
  };
  // The one function that moves the view as a preview comes; the last size is written there alone, so emptying the view,
  // for a refusal, a cleared photo or want of memory, leaves it.
  assert.match(body('moveView'), /if \(!view \|\| !preview\) return;\s*lastViewed = viewedModel\(preview, previewOf\?\.photo \?\? null, view\.aspect\);\s*const now = view\.camera, next = viewAfter\(last, lastViewed, preview, now\);\s*if \(next !== now\) view\.look\(next\);/);
  assert.equal(main.match(/\blastViewed = /g)?.length, 1);
  for (const name of ['emptyView', 'viewOutOfMemory', 'viewStopped']) assert.match(body(name), /previewOf = null;/, name);
  // What was shown last is taken before this preview becomes the one in view; an empty view is of no photo.
  const receive = body('receivePreview');
  assert.match(receive, /const last = lastViewed && \{ \.\.\.lastViewed, photo: previewOf\?\.photo \?\? null \};\s*preview = data;/);
  assert.ok(receive.indexOf('const last = ') < receive.indexOf('previewOf = '), 'before the photo in view changes');
  assert.match(receive, /recolour\(true\);\s*moveView\(last\);/);
  assert.ok(main.includes('view.onResized = () => moveView(lastViewed);'));
  assert.equal(main.match(/moveView\(/g)?.length, 3);
  // The buttons keep the user's zoom, and Reset view, from the Front, does not. The lamp has no part in it (VF-04).
  assert.match(body('setView'), /if \(view && preview\) view\.look\(viewFrom\(name, preview, view\.aspect, reset \? null : view\.camera\)\);/);
  assert.ok(main.includes("for (const name of ['front', 'side', 'below'] as const) $(`pv-${name}`).addEventListener('click', () => setView(name));"));
  assert.ok(main.includes("$('pv-reset').addEventListener('click', () => setView('front', true));"));
  assert.equal(main.match(/view\.look\(/g)?.length, 2);
  // The lamp goes back to its own place only at a change of shape, as before (PV-21).
  assert.match(receive, /const shapeChanged = lastViewed\?\.shape !== data\.shape;/);
  assert.match(receive, /if \(shapeChanged && !keepLamp\) lampZ = null;/);
});
