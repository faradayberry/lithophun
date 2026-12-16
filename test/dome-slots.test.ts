// Dome light v1.12: the slots' ends, Slots from and Slots to (DM-101, DM-102),
// which follow the neck by default, so that the slots take it whole (DM-26);
// the screw band they may now cross, and DM-103's note when they do. DA-32
// runs here on the core and the Node command; the page's own following of the
// neck and its resets need a browser, and what can be read from the page's
// files is checked here too. Version 1.13 names the two resets (DA-33).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import { buildDome, checkDome, DOME_DEFAULTS, SCREW_RIB_NOTE, shortestSlot, slotEnds, slotSpan, slotsCrossScrews, type DomeModel, type DomeSettings } from '../src/dome.js';
import { Refusal } from '../src/refusal.js';
import { settingsFor, numericSetting, rangeOf, resetName } from '../src/ui-settings.js';
import { decodePng } from '../src/png.js';
import { GENERIC_WHITE } from '../src/profile.js';
import { FOLLOWS_THE_LIP, FOLLOWS_THE_NECK, projectBytes, readProject, readStoredZip, SHAPE_FIELDS, type Project } from '../src/project.js';
import { randomJob } from '../src/random-jobs.js';
import type { Rgba8 } from '../src/png.js';

const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';

function grey(width = 64, height = 64): Rgba8 {
  return { width, height, data: new Uint8Array(width * height * 4).fill(128) };
}

/** Where a ring of the mesh lies below the top of the lip, from its first point, in the hanging frame. */
function below(m: DomeModel, start: number): number {
  const z = m.mesh.positions[3 * start + 2];
  const top = m.mesh.positions[3 * m.outerRings[0] + 2];
  return z - top; // the export is turned upside down (DM-60): the lip's top is the lowest z
}

/** The slots' top and bottom rings, as built: o3 and o4 outside, i1 and i2 inside. */
function slotRings(m: DomeModel): { top: number[]; bottom: number[] } {
  return { top: [below(m, m.outerRings[3]), below(m, m.innerRings[1])], bottom: [below(m, m.outerRings[4]), below(m, m.innerRings[2])] };
}

function refusalOf(settings: Partial<DomeSettings>): Refusal | null {
  try {
    checkDome({ ...DOME_DEFAULTS, ...settings });
    return null;
  } catch (error) {
    if (error instanceof Refusal) return error;
    throw error;
  }
}

test('DA-32: slots from and to, both following, following the neck, and a slot too short, refused beside Slots to', () => {
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.01;
  // (a) Slots from 10 mm and Slots to 16 mm: the slots run from 10 to 16 mm, across the screw band, so DM-103's note shows.
  const a = buildDome(grey(), { pitch: 0.8, slotsFrom: 10, slotsTo: 16 });
  const ra = slotRings(a);
  assert.ok(ra.top.every((z) => near(z, 10)) && ra.bottom.every((z) => near(z, 16)), `(a) ${JSON.stringify(ra)}`);
  assert.equal(slotsCrossScrews(a.settings), true);
  // (b) Both reset, following the neck: 6 to 18 mm, the note shows.
  const b = buildDome(grey(), { pitch: 0.8 });
  const rb = slotRings(b);
  assert.ok(rb.top.every((z) => near(z, 6)) && rb.bottom.every((z) => near(z, 18)), `(b) ${JSON.stringify(rb)}`);
  assert.equal(slotsCrossScrews(b.settings), true);
  // (c) Holder depth 25 mm, both following: 6 to 23 mm.
  const c = buildDome(grey(), { pitch: 0.8, holderDepth: 25 });
  const rc = slotRings(c);
  assert.ok(rc.top.every((z) => near(z, 6)) && rc.bottom.every((z) => near(z, 23)), `(c) ${JSON.stringify(rc)}`);
  // (d) Holder depth 20 mm again, and Slots from 14 mm: 14 to 18 mm, below the screw band, so no note.
  const d = buildDome(grey(), { pitch: 0.8, slotsFrom: 14 });
  const rd = slotRings(d);
  assert.ok(rd.top.every((z) => near(z, 14)) && rd.bottom.every((z) => near(z, 18)), `(d) ${JSON.stringify(rd)}`);
  assert.equal(slotsCrossScrews(d.settings), false);
  // (e) Then Slots to 16 mm: refused, naming Slots to; a slot must be at least 3 mm tall.
  const e = refusalOf({ slotsFrom: 14, slotsTo: 16 });
  assert.ok(e && e.rule === 'DM-102', String(e?.message));
  assert.match(e.message, /^DM-102: slots to 16 mm is under 17 mm: a slot must be at least 3 mm tall/);
  assert.deepEqual(settingsFor(e.message, 'dome').map((s) => s.id), ['dm-slots-to']);
});

test('DM-101, DM-102: each end within its range, which follows the neck and the other end; the neck no longer reached is refused, naming the setting', () => {
  // The ends that follow: the lip's bottom, h_l = s_o − 4, and 2 mm above the joint, h_l + h_n − 2 = h_d + g_d − 2.
  assert.deepEqual(slotEnds(DOME_DEFAULTS), { from: 6, to: 18 });
  assert.deepEqual(slotEnds({ screwOffset: 12, holderDepth: 30, globeDrop: 5 }), { from: 8, to: 33 });
  assert.deepEqual(slotSpan({ ...DOME_DEFAULTS, slotsFrom: 9 }), { from: 9, to: 18 });
  // The page's slider ends follow the same values (UI-23).
  const at = (values: Record<string, number>) => (id: string) => values[id];
  const page = { 'dm-screw-offset': 10, 'dm-holder-depth': 20, 'dm-globe-drop': 0, 'dm-slot-width': 3, 'dm-slots-from': 6, 'dm-slots-to': 18 };
  assert.deepEqual(rangeOf(numericSetting('dm-slots-from'), at(page)), { lo: 6, hi: 15 });
  assert.deepEqual(rangeOf(numericSetting('dm-slots-to'), at(page)), { lo: 9, hi: 18 });
  // A slot must be L_s tall, the larger of 3 mm and w_s / 2 + 1 mm (DM-27 v1.14): 3 mm up to 4 mm wide, 4 mm at 6 mm.
  assert.deepEqual([1.5, 3, 4, 5, 6].map(shortestSlot), [3, 3, 3, 3.5, 4]);
  const wide = { ...page, 'dm-slot-width': 6, 'dm-slots-from': 13 };
  assert.deepEqual(rangeOf(numericSetting('dm-slots-from'), at(wide)), { lo: 6, hi: 14 });
  assert.deepEqual(rangeOf(numericSetting('dm-slots-to'), at(wide)), { lo: 17, hi: 18 });
  // Refusals, each beside its own setting.
  const cases: [Partial<DomeSettings>, string, RegExp][] = [
    [{ slotsFrom: 5 }, 'dm-slots-from', /^DM-101: slots from 5 mm is under 6 mm, the lip's bottom/],
    [{ slotsFrom: 16 }, 'dm-slots-from', /^DM-101: slots from 16 mm is over 15 mm: a slot must be at least 3 mm tall/],
    [{ slotsTo: 19 }, 'dm-slots-to', /^DM-102: slots to 19 mm is over 18 mm, 2 mm above where the neck meets the globe/],
    // A shorter neck: Slots to, set for the longer one, is no longer reached (UI-23).
    [{ slotsTo: 23, holderDepth: 20 }, 'dm-slots-to', /^DM-102: slots to 23 mm is over 18 mm/],
  ];
  for (const [settings, id, message] of cases) {
    const r = refusalOf(settings);
    assert.ok(r, JSON.stringify(settings));
    assert.match(r.message, message);
    assert.deepEqual(settingsFor(r.message, 'dome').map((s) => s.id), [id], r.message);
  }
  assert.equal(refusalOf({ slotsTo: 23, holderDepth: 25 }), null);
  // With no slots the ends cut nothing, and are not checked.
  assert.equal(refusalOf({ neckSlots: 0, slotsFrom: 2, slotsTo: 99 }), null);
});

test('DA-33: the resets beside Slots from and Slots to are named for what they follow; dimmed at the defaults; and each makes its setting follow again', async () => {
  const main = new TextDecoder().decode(await readFile('web/main.ts'));
  // Their tooltips and accessible names (DM-101, DM-102 v1.13), in place of PJ-02's pattern; the other resets keep it.
  const never = () => assert.fail('the slots\' resets name no default value');
  assert.equal(resetName(numericSetting('dm-slots-from'), never), "Reset the slots' start to follow the lip's bottom");
  assert.equal(resetName(numericSetting('dm-slots-to'), never), "Reset the slots' end to follow the neck");
  assert.equal(resetName(numericSetting('dm-holder'), () => '85 mm'), 'Reset holder size to 85 mm');
  assert.equal(resetName(numericSetting('dm-border-thickness'), never), 'Reset border thickness to follow maximum thickness');
  assert.equal(resetName(numericSetting('pv-z'), never), "Reset lamp position to the shape's default");
  assert.match(main, /function resetLabel\(s: NumericSetting\): string \{\s*return resetName\(s, \(\) => `\$\{defaultText\(s\)\}\$\{unitText\(s\)\}`\);\s*\}/);
  assert.match(main, /reset\.title = resetLabel\(s\);\s*reset\.setAttribute\('aria-label', resetLabel\(s\)\);/, 'the tooltip and the accessible name');
  assert.match(main, /const label = resetLabel\(s\);\s*if \(button\.title !== label\) \{\s*button\.title = label;\s*button\.setAttribute\('aria-label', label\);/);
  // At the defaults both follow the neck, and a reset at its default is dimmed (PJ-02); the boxes start at the ends
  // the neck gives.
  assert.match(main, /const SLOT_FIELDS = \['dm-slots-from', 'dm-slots-to'\];\s*const slotsFollow = new Set\(SLOT_FIELDS\);/);
  assert.match(main, /if \(SLOT_FIELDS\.includes\(s\.id\)\) return slotsFollow\.has\(s\.id\);/);
  assert.match(main, /button\.classList\.toggle\('at-default', at\);\s*button\.setAttribute\('aria-disabled', String\(at\)\);/);
  const html = new TextDecoder().decode(await readFile('web/index.html'));
  assert.ok(html.includes('<input id="dm-slots-from" type="text" inputmode="decimal" value="6" autocomplete="off">'));
  assert.ok(html.includes('<input id="dm-slots-to" type="text" inputmode="decimal" value="18" autocomplete="off">'));
  assert.deepEqual(slotEnds(DOME_DEFAULTS), { from: 6, to: 18 });
  // After a change, pressing either makes its setting follow again, as in DA-32 (b): the job leaves it out, and the
  // core follows the neck.
  assert.match(main, /\} else if \(SLOT_FIELDS\.includes\(s\.id\)\) \{\s*slotsFollow\.add\(s\.id\);\s*followNeck\(\);/);
  assert.match(main, /\.\.\.\(slotsFollow\.has\('dm-slots-from'\) \? \{\} : \{ slotsFrom: ends\.slotsFrom \}\),\s*\.\.\.\(slotsFollow\.has\('dm-slots-to'\) \? \{\} : \{ slotsTo: ends\.slotsTo \}\),/);
  const reset = buildDome(grey(), { pitch: 0.8 });
  const rings = slotRings(reset);
  assert.ok(rings.top.every((z) => Math.abs(z - 6) <= 0.01) && rings.bottom.every((z) => Math.abs(z - 18) <= 0.01), JSON.stringify(rings));
});

test('DM-24, DM-103: the slots may cross the screw band, and the note shows exactly while they overlap it', async () => {
  assert.equal(SCREW_RIB_NOTE, 'Turn the globe in the holder so that each thumb screw presses on a rib between two slots, not into a slot.');
  // The band runs from s_o − 4 to s_o + 4 below the top of the lip: 6 to 14 mm at the defaults.
  const crosses = (slotsFrom?: number, slotsTo?: number, more: Partial<DomeSettings> = {}) => slotsCrossScrews({ ...DOME_DEFAULTS, ...more, slotsFrom, slotsTo });
  assert.equal(crosses(), true);
  assert.equal(crosses(13.9), true);
  assert.equal(crosses(14), false, 'slots from 14 mm: below the band');
  assert.equal(crosses(6, 18, { neckSlots: 0 }), false, 'no slots');
  assert.equal(crosses(12, 30, { holderDepth: 40, screwOffset: 7 }), false, 'the band runs from 3 to 11 mm');
  // The page shows DM-103's words under the slots, and the Node command says them.
  const text = async (path: string) => new TextDecoder().decode(await readFile(path));
  assert.ok((await text('web/index.html')).includes(`<div id="dm-screw-note" class="note">${SCREW_RIB_NOTE}</div>`));
  assert.match(await text('web/main.ts'), /\$\('dm-screw-note'\)\.hidden = !slotsCrossScrews\(\{/);
});

test('DM-101, DM-102 in project files: a number, or words that say it follows the neck; a file without them follows', async () => {
  const bytes = new Uint8Array(await readFile(P1));
  const image = decodePng(bytes, inflateSync);
  const settings: Record<string, unknown> = {};
  for (const f of SHAPE_FIELDS.dome) settings[f.key] = (DOME_DEFAULTS as unknown as Record<string, unknown>)[f.key];
  const project = (slots: Partial<DomeSettings>): Project => ({
    shape: 'dome',
    settings: { ...settings, ...slots },
    tone: { tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1, curve: 'linear', polarity: 'positive', profile: GENERIC_WHITE },
    lighting: { lampInPlace: true, lampZ: null, socketShade: 30, backlight: true, level: 5, lampTemperature: 2700, filamentColour: '#ffffff' },
    format: '3mf',
    photo: { file: 'P1-bad-cats-27970984816-cropped-2025.png', bytes, width: image.width, height: image.height },
  });
  const jobOf = (file: Uint8Array) => JSON.parse(new TextDecoder().decode(readStoredZip(file)[0].data));
  // Following: written as words, read back as following.
  const following = await projectBytes(project({}));
  assert.equal(jobOf(following).dome.slots_from, FOLLOWS_THE_LIP);
  assert.equal(jobOf(following).dome.slots_to, FOLLOWS_THE_NECK);
  const back = await readProject(following);
  assert.equal(back.settings.slotsFrom, undefined);
  assert.equal(back.settings.slotsTo, undefined);
  // Set: written and read back as numbers.
  const set = await readProject(await projectBytes(project({ slotsFrom: 10, slotsTo: 16 })));
  assert.equal(set.settings.slotsFrom, 10);
  assert.equal(set.settings.slotsTo, 16);
  // A version 3 file written before the settings, without their keys, opens with both following.
  const job = jobOf(following);
  delete job.dome.slots_from;
  delete job.dome.slots_to;
  const entries = readStoredZip(following).map((e) => ({ name: e.name, data: e.data.slice() }));
  entries[0].data = new TextEncoder().encode(JSON.stringify(job, null, 2));
  const { ZipWriter } = await import('../src/zip.js');
  const { MemorySink } = await import('../src/sink.js');
  const sink = new MemorySink();
  const zip = new ZipWriter(sink);
  for (const e of entries) await zip.addBytes(e.name, e.data, 'stored');
  await zip.finish();
  const older = await readProject(sink.bytes());
  assert.equal(older.settings.slotsFrom, undefined);
  assert.equal(older.settings.slotsTo, undefined);
  // A value outside the setting's own range is refused, naming it.
  await assert.rejects(projectBytes(project({ slotsTo: 99 })), (e: unknown) => e instanceof Refusal && /slots to/.test(e.message));
});

test('WR-60: half the random dome jobs draw the slots\' ends within the ranges their own mount gives; the rest let them follow', () => {
  let drawn = 0, followed = 0;
  for (let index = 0; index < 400; index++) {
    const job = randomJob('dome', 20261208, index, 1.0);
    const s = job.settings as Partial<DomeSettings>;
    if (s.slotsFrom === undefined && s.slotsTo === undefined) {
      followed++;
      continue;
    }
    drawn++;
    const ends = slotEnds(s as DomeSettings);
    // Each slot at least L_s tall, for the job's own slot width (DM-27 v1.14).
    const least = shortestSlot(s.slotWidth!);
    if (job.mount !== 'within limits' || ends.to - ends.from < least) continue; // no such value: drawn across the setting's range
    assert.ok(s.slotsFrom! >= ends.from - 1e-9 && s.slotsFrom! <= ends.to - least + 1e-9, `job ${index}: slots from ${s.slotsFrom} in ${ends.from} to ${ends.to - least}`);
    assert.ok(s.slotsTo! >= s.slotsFrom! + least - 1e-9 && s.slotsTo! <= ends.to + 1e-9, `job ${index}: slots to ${s.slotsTo} in ${s.slotsFrom! + least} to ${ends.to}`);
  }
  assert.ok(drawn > 150 && followed > 150, `${drawn} drawn, ${followed} following`);
});

test('DM-101, DM-102 on the Node command: --slots-from and --slots-to, and DM-103\'s note in its report', async () => {
  const out = 'build/test-out/dome-slots';
  await rm(out, { force: true, recursive: true });
  await mkdir(out, { recursive: true });
  const run = spawnSync('node', ['build/src/cli/lithophun.js', 'dome', P1, '--pitch', '1.5', '--slots-from', '10', '--slots-to', '16', '--format', 'stl', '--out', out], { encoding: 'utf8' });
  const text = run.stdout + run.stderr;
  assert.equal(run.status, 0, text);
  assert.match(text, /Neck slots: 12, 3 mm wide, from 10\.00 to 16\.00 mm below the top of the lip/);
  assert.ok(text.includes(`Screws: ${SCREW_RIB_NOTE}`), text);
  const below = spawnSync('node', ['build/src/cli/lithophun.js', 'dome', P1, '--pitch', '1.5', '--slots-from', '14', '--format', 'stl', '--out', out], { encoding: 'utf8' });
  assert.equal(below.status, 0, below.stdout + below.stderr);
  assert.match(below.stdout, /from 14\.00 to 18\.00 mm below the top of the lip/);
  assert.ok(!below.stdout.includes('Screws:'), 'below the screw band: no note');
  const help = spawnSync('node', ['build/src/cli/lithophun.js', '--help'], { encoding: 'utf8' }).stdout;
  // RC-05 (page text v1.0): the help names no rule.
  assert.match(help, /--slots-from MM\s+where the slots begin/);
  assert.match(help, /--slots-to MM\s+where the slots end/);
});
