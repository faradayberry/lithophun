// The page while something is refused (RF-01 to RF-05 of the page refusals
// addendum, v1.1, with a desktop's refusal level of 20,000,000 from web release
// v1.1). RA-06 and RA-07 run here. RA-01 to RA-05 need a browser; what of them
// runs on the core, the preview worker's own steps and the page's model of its
// values, and what can be read from the page's files, is checked here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import {
  AcceptedValues, checkOutcome, keepsPreview, NO_PREVIEW, offeredPitch, photoKey, shapeOutcome, type CheckOutcome,
} from '../src/page-refusals.js';
import { DEVICE_LIMITS, NO_LIMITS, PitchRefusal, type TriangleLimits } from '../src/limits.js';
import { afterPreviewFailure, previewAttempt, previewDivisions, previewLine, previewPlan, PRINT_DIVISIONS } from '../src/print-pitch.js';
import { COARSE_DIVISIONS, PREVIEW_DIVISIONS, previewFor } from '../src/preview-mesh.js';
import { buildDome, checkDome, DOME_DEFAULTS, slotEnds, type DomeSettings } from '../src/dome.js';
import { bodyPreset } from '../src/dome-preset.js';
import { numericSetting, NUMERIC_SETTINGS, rangeOf, settingsFor } from '../src/ui-settings.js';
import { TONE_FIELD_DEFAULTS } from '../src/tone-store.js';
import { plain } from '../src/page-text.js';
import { Refusal } from '../src/refusal.js';
import { decodePng, type Rgba8 } from '../src/png.js';
import type { PreviewData } from '../src/preview-light.js';

const text = async (path: string) => new TextDecoder().decode(await readFile(path));
const main = await text('web/main.ts');
const worker = await text('web/worker.ts');
const desktop = DEVICE_LIMITS.desktop;
const triangles = (d: PreviewData) => d.indices.length / 3;

/** A preset's map, as the page loads it (DM-82), with its settings. */
async function preset(id: string): Promise<{ image: Rgba8; aspect: number; settings: Partial<DomeSettings> }> {
  const p = bodyPreset(id)!;
  const image = decodePng(new Uint8Array(await readFile(`inputs/${p.input}/${p.file}`)), inflateSync);
  return { image, aspect: image.width / image.height, settings: { ...p.settings } };
}

/**
 * The preview worker's own steps (web/worker.ts): the offered pitch at the
 * print's pitch (RF-02), the plan, and the preview, with the job's levels in
 * its settings as the page sends them.
 */
function workerPreview(shape: 'dome' | 'cylinder', image: Rgba8, settings: object, coarse: boolean, printPitch: boolean, limits: TriangleLimits) {
  const job = { ...settings, limits };
  const atPrint = previewDivisions(coarse, printPitch) === PRINT_DIVISIONS;
  const offered = atPrint ? offeredPitch(shape, job, image.width / image.height, limits) : null;
  const pitch = (job as { pitch?: number }).pitch ?? (shape === 'dome' ? DOME_DEFAULTS.pitch : 0.3);
  const plan = previewPlan(coarse, printPitch, pitch, offered);
  const data = previewFor(shape, image, { ...job, pitch: plan.pitch }, plan.divisions);
  return { plan, data, print: plan.divisions === PRINT_DIVISIONS, line: previewLine(data.pitch, triangles(data), 5, { coarse: coarse ? 'slider' : null, print: plan.divisions === PRINT_DIVISIONS, over: plan.over }) };
}

/** The body of a function of the page's script. */
function body(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\n}\n', start));
}

// RA-01 of v1.1: a desktop refuses over 20,000,000 (web release v1.1, WR-31).
const RA01_REFUSAL = '21,734,768 triangles is over 20,000,000, the limit on a desktop; a pitch of 0.1 mm brings it to 20,000,000 or fewer';

test('RF-01, RA-01 in Node: the Moon dome at 0.095 mm on a desktop is refused for its triangle count only, with RA-01\'s words and offer; its preview is built at PV-07\'s 0.460 mm, 892,976 triangles', { timeout: 600000 }, async () => {
  const moon = await preset('moon');
  const settings = { ...moon.settings, pitch: 0.095 };
  const outcome = shapeOutcome('dome', settings, moon.aspect, desktop);
  assert.equal(outcome.state, 'over');
  const refusal = (outcome as Extract<CheckOutcome, { state: 'over' }>).refusal;
  assert.ok(refusal instanceof PitchRefusal && refusal.rule === 'WR-31');
  assert.equal(refusal.message, `WR-31: ${RA01_REFUSAL}`);
  assert.equal(plain(refusal.message), RA01_REFUSAL, 'as the page shows it (RC-02)');
  assert.equal(refusal.pitch, 0.1, 'the offer');
  assert.deepEqual(settingsFor(refusal.message, 'dome').map((s) => s.id), ['dm-pitch'], 'beside the pitch, as before');
  // Why the preview went away: the page asked for no preview of a refused job, and the preview's builder ran the
  // job's checks with the job's levels, so it refused too. The levels now apply to the job and its build alone.
  assert.throws(() => checkDome({ ...DOME_DEFAULTS, ...settings, limits: desktop }), (e: unknown) => e instanceof PitchRefusal && e.message === `WR-31: ${RA01_REFUSAL}`);
  const off = workerPreview('dome', moon.image, settings, false, false, desktop);
  assert.deepEqual(off.plan, { divisions: PREVIEW_DIVISIONS, pitch: 0.095, over: null }, 'Print pitch off: PV-07\'s grid, and no offer');
  assert.equal(off.data.shape, 'dome');
  // PX-06: RA-01's 1,767,472 at 6c5ad6a; the preview no longer builds the smooth face as a second grid (PM-01).
  assert.equal(triangles(off.data), 892_976);
  assert.match(off.line, /^Preview pitch 0\.460 mm, 892,976 triangles\. Lighting redrawn in 5 ms\.$/);
  // Just under the level, at the offered 0.1 mm, the job is accepted, and its preview is the same grid.
  const under = { ...moon.settings, pitch: 0.1 };
  assert.equal(shapeOutcome('dome', under, moon.aspect, desktop).state, 'accepted');
  const same = workerPreview('dome', moon.image, under, false, false, desktop);
  assert.equal(same.data.pitch, off.data.pitch);
  assert.equal(triangles(same.data), triangles(off.data));
});

test('RF-02, RA-02 in Node: with Print pitch on, a job over the level is previewed at the pitch its refusal offers, "(the print\'s <p> mm is over the limit)"; with the offer applied, the same grid and "(the print\'s)"', { timeout: 600000 }, async () => {
  const moon = await preset('moon');
  const settings = { ...moon.settings, pitch: 0.095 };
  // RA-02's own figures. The preview there has 18,612,448 triangles (37,140,032 at 6c5ad6a, before PM-01), too many
  // to build beside the other tests; the questions files record it built once. Here: its plan, and the same steps built at a smaller level below.
  assert.equal(offeredPitch('dome', { ...settings, limits: desktop }, moon.aspect, desktop), 0.1);
  assert.deepEqual(previewPlan(false, true, 0.095, 0.1), { divisions: PRINT_DIVISIONS, pitch: 0.1, over: 0.095 });
  assert.deepEqual(previewPlan(true, true, 0.095, 0.1), { divisions: COARSE_DIVISIONS, pitch: 0.095, over: null }, 'UI-30\'s coarse grid while a slider moves (PP-02)');
  assert.deepEqual(previewPlan(false, false, 0.095, 0.1), { divisions: PREVIEW_DIVISIONS, pitch: 0.095, over: null });
  assert.equal(previewLine(0.1, 18_612_448, 7, { coarse: null, print: true, over: 0.095 }), "Preview pitch 0.100 mm (the print's 0.095 mm is over the limit), 18,612,448 triangles. Lighting redrawn in 7 ms.");
  // The offer applied: accepted, at 19,667,936 triangles, so no offer, and the preview at the job's own 0.1 mm: the
  // same pitch and grid.
  const applied = shapeOutcome('dome', { ...moon.settings, pitch: 0.1 }, moon.aspect, desktop);
  assert.equal(applied.state, 'accepted');
  assert.ok((applied as Extract<CheckOutcome, { state: 'accepted' }>).warnings.includes('WR-31: 19,667,936 triangles is over 1,000,000; a pitch of 0.492 mm brings it under'));
  assert.equal(offeredPitch('dome', { ...moon.settings, pitch: 0.1 }, moon.aspect, desktop), null);
  assert.deepEqual(previewPlan(false, true, 0.1, null), { divisions: PRINT_DIVISIONS, pitch: 0.1, over: null });
  assert.equal(previewLine(0.1, 18_612_448, 7, { coarse: null, print: true, over: null }), "Preview pitch 0.100 mm (the print's), 18,612,448 triangles. Lighting redrawn in 7 ms.");
  // The same steps built, with levels of 100,000 and 400,000 triangles in place of a desktop's.
  const small: TriangleLimits = { warn: 100_000, refuse: 400_000, device: 'test device' };
  const job = { ...moon.settings, pitch: 0.5 };
  const over = shapeOutcome('dome', job, moon.aspect, small);
  assert.equal(over.state, 'over');
  const q = (over as Extract<CheckOutcome, { state: 'over' }>).refusal.pitch;
  assert.ok(q > 0.5 && q < 2.5, `offered ${q}`);
  const before = workerPreview('dome', moon.image, job, false, true, small);
  assert.deepEqual(before.plan, { divisions: PRINT_DIVISIONS, pitch: q, over: 0.5 });
  assert.equal(before.data.pitch, q);
  const n = triangles(before.data);
  assert.equal(before.line, `Preview pitch ${q.toFixed(3)} mm (the print's 0.500 mm is over the limit), ${n.toLocaleString('en-US')} triangles. Lighting redrawn in 5 ms.`);
  assert.equal(shapeOutcome('dome', { ...job, pitch: q }, moon.aspect, small).state, 'accepted', 'the offered pitch builds');
  const after = workerPreview('dome', moon.image, { ...job, pitch: q }, false, true, small);
  assert.deepEqual(after.plan, { divisions: PRINT_DIVISIONS, pitch: q, over: null });
  assert.equal(triangles(after.data), n, 'the same n');
  assert.equal(after.line, `Preview pitch ${q.toFixed(3)} mm (the print's), ${n.toLocaleString('en-US')} triangles. Lighting redrawn in 5 ms.`);
  // PP-05 holds at the offered pitch: run out of memory there, and Print pitch turns off.
  const outOfArrays = () => {
    throw new RangeError('Array buffer allocation failed (test hook)');
  };
  const failed = previewAttempt('dome', moon.image, { ...job, pitch: q, limits: small }, PRINT_DIVISIONS, outOfArrays);
  assert.equal(failed.failure, 'memory');
  assert.equal(afterPreviewFailure(true, failed.failure).printPitch, false);
  // The worker works out the offer itself, at the print's pitch only, and says which pitch it stood in for.
  assert.match(worker, /const atPrint = previewDivisions\(coarse, printPitch\) === PRINT_DIVISIONS;/);
  assert.match(worker, /const offered = atPrint \? offeredPitch\(params\.shape, settingsOf\(params\), photo\.image\.width \/ photo\.image\.height, params\.limits\) : null;/);
  assert.match(worker, /const print = plan\.divisions === PRINT_DIVISIONS;[^]*?print && params\.testHook === 'oom-preview'/);
  assert.match(worker, /post\(\{ kind: 'preview', id, data, ms: performance\.now\(\) - t0, coarse, print, over: plan\.over \}, buffers\);/);
  assert.match(main, /print: previewPrint, over: previewOver, half: preview\.halfTurn !== undefined \}\);/);
});

test('RA-03 in Node: the coarse preview follows the pitch slider down past the level and back, with Print pitch off and on', { timeout: 600000 }, async () => {
  const moon = await preset('moon');
  const pitches = [0.3, 0.25, 0.2, 0.15, 0.12, 0.105, 0.101, 0.1, 0.099, 0.095, 0.09, 0.08];
  for (const printPitch of [false, true]) {
    for (const p of [...pitches, ...[...pitches].reverse()]) {
      const state = shapeOutcome('dome', { ...moon.settings, pitch: p }, moon.aspect, desktop).state;
      assert.equal(state, p >= 0.1 ? 'accepted' : 'over', `${p} mm`);
      const coarse = workerPreview('dome', moon.image, { ...moon.settings, pitch: p }, true, printPitch, desktop);
      assert.equal(coarse.plan.divisions, COARSE_DIVISIONS);
      assert.ok(Math.abs(coarse.data.pitch - (Math.PI * 150) / 256) < 1e-12, `${p} mm: ${coarse.data.pitch}`);
      assert.match(coarse.line, /^Preview pitch 1\.841 mm \(coarse, while the slider moves\), [\d,]+ triangles\./);
    }
  }
  // On the page, a slider that moves asks for the coarse preview whether the job is accepted or over the level;
  // when it is let go below the level, the preview is RA-01's or RA-02's (the tests above), and no build starts.
  const changed = body(main, 'geometryChanged');
  assert.match(changed, /const state = quickCheck\(\);\s*if \(!hasPhoto \|\| state === 'refused'\) return;\s*if \(how === 'moving'\) \{\s*if \(state === 'accepted'\) showStatus\('Previewing\. The model is built and checked when you let go\.'\);\s*previews\.submit\(\{ params: readParams\(\), coarse: true \}, false\);\s*return;\s*\}/);
  assert.match(changed, /if \(state === 'over'\) \{\s*if \(how === 'typed'\) debounce = window\.setTimeout\(requestPreview, 400\);\s*else requestPreview\(\);\s*return;\s*\}\s*showStatus\('Waiting to build and check…'\);/);
  assert.match(main, /if \(quickCheck\(\) !== 'refused'\) requestPreview\(\);\s*if \(outcome === 'accepted'\) requestBuild\(\);/);
});

test('RA-04 in Node: the dome refused at 0.095 mm, then Mars, the cylinder and the dome again: each is previewed, as the one chosen', { timeout: 600000 }, async () => {
  const mars = await preset('mars');
  const dome = { ...mars.settings, pitch: 0.095 };
  assert.equal(shapeOutcome('dome', dome, mars.aspect, desktop).state, 'over');
  const marsDome = workerPreview('dome', mars.image, dome, false, false, desktop);
  assert.equal(marsDome.data.shape, 'dome');
  assert.equal(triangles(marsDome.data), 892_976);
  // The cylinder keeps the Mars map as its photo, at the cylinder's own settings.
  assert.equal(shapeOutcome('cylinder', {}, mars.aspect, desktop).state, 'accepted');
  assert.equal(workerPreview('cylinder', mars.image, {}, false, false, desktop).data.shape, 'cylinder');
  // Back to the dome: the same job, refused only for its triangle count again, so previewed again.
  assert.equal(shapeOutcome('dome', dome, mars.aspect, desktop).state, 'over');
  // Each change of shape or photo makes every earlier preview stale, so none of another shape or photo is shown
  // (UI-31); and a refusal for the triangle count never empties the view (RF-03 is for other refusals).
  assert.match(body(main, 'geometryChanged'), /if \(how !== 'moving'\) previews\.invalidate\(\);/);
  assert.match(body(main, 'usePhoto'), /previews\.invalidate\(\);/);
  assert.match(body(main, 'quickCheck'), /if \(result\.state === 'refused' && !keepsPreview\(previewOf, chosenSubject\(\)\)\) emptyView\(NO_PREVIEW\);/);
});

test('RF-03, RA-05 in Node: while a setting is refused, the view keeps only a preview of the shape and the photo now chosen; otherwise it is emptied and says so', { timeout: 600000 }, async () => {
  const moon = await preset('moon');
  const mars = await preset('mars');
  const slots = { slotsFrom: 14, slotsTo: 16 };
  const refused = shapeOutcome('dome', { ...moon.settings, ...slots }, moon.aspect, desktop);
  assert.equal(refused.state, 'refused');
  assert.equal((refused as Extract<CheckOutcome, { state: 'refused' }>).refusal.rule, 'DM-102');
  // At first the view keeps the last Moon dome preview; after the preset changes to Mars it is emptied.
  const moonDome = { shape: 'dome', photo: photoKey({ name: 'moon.png', size: 1, lastModified: 1 }, 'moon') };
  assert.equal(keepsPreview(moonDome, { shape: 'dome', photo: photoKey({ name: 'moon.png', size: 1, lastModified: 2 }, 'moon') }), true, 'the same preset');
  assert.equal(keepsPreview(moonDome, { shape: 'dome', photo: photoKey({ name: 'mars.png', size: 1, lastModified: 2 }, 'mars') }), false, 'another preset');
  assert.equal(keepsPreview(moonDome, { shape: 'cylinder', photo: moonDome.photo }), false, 'another shape');
  assert.equal(keepsPreview(null, moonDome), false, 'an empty view');
  const file = { name: 'cat.png', size: 1234, lastModified: 99 };
  assert.equal(keepsPreview({ shape: 'dome', photo: photoKey(file) }, { shape: 'dome', photo: photoKey({ ...file }) }), true, 'the same file');
  assert.equal(keepsPreview({ shape: 'dome', photo: photoKey(file) }, { shape: 'dome', photo: photoKey({ ...file, size: 1235 }) }), false, 'another file');
  assert.equal(NO_PREVIEW, 'No preview while a setting is refused.');
  // Then Slots to 18 mm: accepted, and the Mars dome is previewed.
  assert.equal(shapeOutcome('dome', { ...mars.settings, slotsFrom: 14, slotsTo: 18 }, mars.aspect, desktop).state, 'accepted');
  assert.equal(workerPreview('dome', mars.image, { ...mars.settings, slotsFrom: 14, slotsTo: 18 }, false, false, desktop).data.shape, 'dome');
  // The page: the view emptied with its line, saying NO_PREVIEW; the preview's subject kept as it arrives; the photo
  // named as it is chosen, a preset by its name; and no preview asked for while the settings are refused.
  const empty = body(main, 'emptyView');
  // The words are RF-03's, unless the 3D view has stopped (GM-02 of the preview GPU addendum), whose sentence stays.
  for (const step of ['preview = null;', 'previewOf = null;', 'view?.clearMesh();', "$('preview-empty').textContent = viewStoppedNow ? VIEW_STOPPED : text;", "$('preview-empty').hidden = false;", "$('preview-buttons').hidden = true;", "$('pv-status').textContent = '';"]) {
    assert.ok(empty.includes(step), step);
  }
  assert.match(body(main, 'receivePreview'), /previewOf = photoName === null \? null : \{ shape: data\.shape, photo: photoName \};/);
  assert.match(body(main, 'usePhoto'), /photoName = photoKey\(file, preset\);/);
  assert.match(main, /usePhoto\(presetPhoto, preset\.id\);/);
  assert.match(body(main, 'clearPhoto'), /photoName = null;[^]*emptyView\(choosePhotoText\);/);
  assert.match(body(main, 'requestPreview'), /if \(hasPhoto && outcome !== 'refused'\) previews\.submit/);
  // Before a photo is chosen the view says the page's own words, as before.
  assert.match(await text('web/index.html'), /<div id="preview-empty">Choose a photo under Inputs; the preview appears here\.<\/div>/);
  assert.match(main, /choosePhotoText = \$\('preview-empty'\)\.textContent \?\? '';/);
});

/**
 * The page's dome and Tone values as its boxes hold them, checked on each
 * change as the page checks them (UI-13), with the refusals shown beside the
 * settings and the slider ends that follow (UI-23, RF-04). The slots' ends and
 * the border thickness follow until a value is given.
 */
class PageValues {
  readonly boxes = new Map<string, number>();
  readonly following = new Set(['dm-slots-from', 'dm-slots-to', 'dm-border-thickness']);
  readonly accepted = new AcceptedValues();
  refusal: string | null = null;

  constructor() {
    for (const s of NUMERIC_SETTINGS) if (s.group === 'dome' || s.group === 'tone') this.boxes.set(s.id, PageValues.byDefault(s.id));
  }

  static byDefault(id: string): number {
    const s = numericSetting(id);
    if (s.group === 'tone') return Number(TONE_FIELD_DEFAULTS[s.key as keyof typeof TONE_FIELD_DEFAULTS]);
    if (s.key === 'slotsFrom' || s.key === 'slotsTo') return slotEnds(DOME_DEFAULTS)[s.key === 'slotsFrom' ? 'from' : 'to'];
    if (s.key === 'borderThickness') return DOME_DEFAULTS.tMax;
    return (DOME_DEFAULTS as unknown as Record<string, number>)[s.key];
  }

  /** A value typed or slid: it no longer follows, and the page checks the settings again. */
  set(id: string, v: number): void {
    this.boxes.set(id, v);
    this.following.delete(id);
    this.check();
  }

  private check(): void {
    const settings: Record<string, unknown> = { ...DOME_DEFAULTS };
    for (const s of NUMERIC_SETTINGS) if ((s.group === 'dome' || s.group === 'tone') && !this.following.has(s.id)) settings[s.key] = this.boxes.get(s.id);
    const outcome = shapeOutcome('dome', settings, 1, desktop);
    this.refusal = outcome.state === 'accepted' ? null : outcome.refusal.message;
    this.accepted.showRefused(this.refusal ? settingsFor(this.refusal, 'dome').map((s) => s.id) : []);
    this.accepted.checked([...this.boxes]);
  }

  /** The slider's ends, as the page now shows them. */
  ends(id: string): { lo: number; hi: number } {
    return rangeOf(numericSetting(id), (other) => this.accepted.value(other, this.boxes.get(other) ?? NaN, () => PageValues.byDefault(other)));
  }

  /** The ends as worked out from the boxes as they stand, refused or not, as the page did before RF-04 (dome reading 24). */
  rawEnds(id: string): { lo: number; hi: number } {
    return rangeOf(numericSetting(id), (other) => this.boxes.get(other) ?? NaN);
  }
}

test('RF-04, RA-06: a slider\'s ends follow the other setting\'s last accepted value: Slots from while Slots to is refused, and t_min while t_max is', () => {
  const page = new PageValues();
  page.set('dm-slots-from', 14);
  assert.equal(page.refusal, null);
  assert.deepEqual(page.ends('dm-slots-from'), { lo: 6, hi: 15 });
  // Slots to 16 mm is refused beside Slots to (DA-32 (e)): Slots from's ends stay where the last accepted 18 mm put them.
  page.set('dm-slots-to', 16);
  assert.match(page.refusal ?? '', /^DM-102: slots to 16 mm is under 17 mm/);
  assert.equal(page.accepted.isRefused('dm-slots-to'), true);
  assert.equal(page.accepted.isRefused('dm-slots-from'), false);
  assert.deepEqual(page.ends('dm-slots-from'), { lo: 6, hi: 15 });
  assert.deepEqual(page.rawEnds('dm-slots-from'), { lo: 6, hi: 13 }, 'before RF-04, 13 mm: Slots from\'s own 14 mm past its end');
  assert.equal(page.boxes.get('dm-slots-from'), 14, 'no value is changed (UI-23)');
  // Slots to 17 mm: accepted, so Slots from now ends at 14 mm, its own value, and no refusal shows.
  page.set('dm-slots-to', 17);
  assert.equal(page.refusal, null);
  assert.deepEqual(page.ends('dm-slots-from'), { lo: 6, hi: 14 });
  assert.equal(page.accepted.isRefused('dm-slots-to'), false);
  // t_min 1.0 mm, then t_max typed as 1.1 mm, through 1 and 1. as the box takes the keys: each refused (C-30), beside
  // both, so each's ends follow the other's last accepted value: t_min's end stays 0.2 mm under t_max's 3 mm.
  page.set('t-min', 1);
  assert.equal(page.refusal, null);
  for (const typed of [1, 1, 1.1]) {
    page.set('t-max', typed);
    assert.match(page.refusal ?? '', /^C-30: maximum thickness must be at least 1\.2 mm/);
    assert.deepEqual(settingsFor(page.refusal!, 'dome').map((s) => s.id), ['t-min', 't-max']);
    assert.deepEqual(page.ends('t-min'), { lo: 0.2, hi: 2.8 });
    assert.deepEqual(page.ends('t-max'), { lo: 1.2, hi: 20 });
    assert.equal(page.ends('dm-border-thickness').lo, 1, 'border thickness starts at the last accepted t_min');
  }
  assert.deepEqual(page.rawEnds('t-min'), { lo: 0.2, hi: 0.9 }, 'before RF-04: t_min\'s 1 mm past its end');
  // Until a setting has had an accepted value, the ends follow its default.
  const fresh = new AcceptedValues();
  fresh.showRefused(['t-max']);
  assert.equal(fresh.value('t-max', 1.1, () => 3), 3);
  assert.equal(fresh.value('t-min', 1, () => 0.8), 1, 'a value no refusal shows beside is its own');
  fresh.checked([['t-max', 1.1], ['t-min', 1]]);
  assert.equal(fresh.value('t-max', 1.1, () => 3), 3, 'a refused value is never accepted');
  // The page: every end reads settingValue, which keeps the last accepted value of a refused setting; the refusals
  // beside the settings set which are refused, and the ends are shown again; each check keeps the values it accepted.
  assert.match(body(main, 'settingValue'), /return accepted\.value\(id, num\(id\), \(\) => defaultValue\(id\)\);/);
  assert.match(body(main, 'showFieldMessages'), /accepted\.showRefused\(refusal \? settingsFor\(refusal, shape\(\)\)\.map\(\(s\) => s\.id\) : \[\]\);\s*showRanges\(\);/);
  assert.match(body(main, 'quickCheck'), /accepted\.checked\(NUMERIC_SETTINGS\.filter\(\(s\) => s\.group === kind \|\| s\.group === 'tone'\)\.map\(\(s\) => \[s\.id, num\(s\.id\)\] as const\)\);/);
  assert.match(body(main, 'showRanges'), /const r = rangeOf\(s, settingValue\);\s*pairs\.get\(s\.id\)!\.setEnds\(r\.lo, r\.hi\);/);
});

test('RF-05, RA-07 in Node: every refusal is made as before, by the job and its build; only the preview drops the triangle levels', () => {
  const grey: Rgba8 = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).fill(128) };
  // The build refuses the job over the level with the same words; so does the command line, over its budget (C-37,
  // 20,000,000 with WR-33, as a desktop's level).
  assert.throws(() => buildDome(grey, { pitch: 0.095, limits: desktop }), (e: unknown) => e instanceof PitchRefusal && e.rule === 'WR-31' && e.message === `WR-31: ${RA01_REFUSAL}`);
  assert.throws(() => checkDome({ ...DOME_DEFAULTS, pitch: 0.095 }), (e: unknown) => e instanceof Refusal && e.message === 'C-37: 21,734,768 triangles is over the budget of 20,000,000');
  // The preview, with the levels or without, at PV-07's grid.
  for (const limits of [desktop, undefined]) assert.equal(previewFor('dome', grey, { pitch: 0.095, limits }, PREVIEW_DIVISIONS).shape, 'dome');
  assert.deepEqual(NO_LIMITS, { warn: Infinity, refuse: Infinity });
  assert.ok(Object.isFrozen(NO_LIMITS));
  // A job over the level that another check refuses too is refused as before, with the same refusal shown first,
  // and gets no preview: a cylinder, with no fitter, whose two dividers are not shorter than the wrap length (CY-19).
  const both = { diameter: 20, height: 400, pitch: 0.05, repeat: 2, divider: 50, fitter: false };
  const outcome = shapeOutcome('cylinder', both, 1, desktop);
  assert.equal(outcome.state, 'refused');
  assert.equal((outcome as Extract<CheckOutcome, { state: 'refused' }>).refusal.rule, 'WR-31');
  assert.equal(offeredPitch('cylinder', both, 1, desktop), null);
  // Any other refusal is the check's own; an error that is no refusal is thrown.
  const other = new Refusal('DM-03', 'sphere diameter 10 mm is outside 60 to 300 mm');
  assert.deepEqual(checkOutcome(() => {
    throw other;
  }, desktop), { state: 'refused', refusal: other });
  assert.throws(() => checkOutcome(() => {
    throw new TypeError('a bug');
  }, desktop), (e: unknown) => e instanceof TypeError);
  assert.deepEqual(checkOutcome(() => ({ warnings: ['C-33: the picture will look coarse'] }), desktop), { state: 'accepted', warnings: ['C-33: the picture will look coarse'] });
  assert.equal(offeredPitch('dome', { pitch: 0.095 }, 1, undefined), null, 'no levels, no offer');
  // The page's messages to the build worker are as before, and the build is asked for only for an accepted job.
  assert.match(main, /buildWorker\.postMessage\(\{ kind: 'build', id, params \} satisfies ToWorker\);/);
  assert.match(main, /previewWorker\.postMessage\(\{ kind: 'preview', id, params: job\.params, coarse: job\.coarse, printPitch \} satisfies ToWorker\);/);
});
