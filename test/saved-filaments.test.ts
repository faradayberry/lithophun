// Saved filament profiles (SF-01 to SF-34): SG-01 to SG-07. SG-08 to SG-14 need a browser and are run there. The lists
// (src/saved-profiles.ts) and the section's cards and messages (src/saved-section.ts) are the code that the page runs.
// Each open page is a SavedFilaments of its own, and they share one stand-in for the browser's local storage.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import { BUILTIN_HEX, colourProfileFileText, pickedProfileSpec, type ColourProfileSpec } from '../src/colour.js';
import { COLOUR_PROFILES_KEY, COLOUR_SLOTS_KEY } from '../src/colour-store.js';
import { buildColourPanel } from '../src/colour-panel.js';
import { COLOR_HELD_BACK } from '../src/held-back.js';
import { buildNightlight } from '../src/nightlight.js';
import { plain, RULE_ID } from '../src/page-text.js';
import { tabsFor, SHAPE_NAMES } from '../src/panel-tabs.js';
import { decodePng } from '../src/png.js';
import { colourFacts, nightlightFacts, printingGuide } from '../src/print-guide.js';
import { GENERIC_WHITE, profileFileText, type ProfileSpec, type StoredProfileSpec } from '../src/profile.js';
import { projectBytes, readProject, type Project } from '../src/project.js';
import { SavedFilaments, type ProfileKind, type SavedProfile } from '../src/saved-profiles.js';
import { calibrationSaid, colourStrip, DELETE_QUESTION, SavedSection, whiteStrip, type ChosenFile } from '../src/saved-section.js';
import { loadTone, PROFILES_KEY, saveTone, TONE_FIELD_DEFAULTS, TONE_KEY, type KeyValueStore } from '../src/tone-store.js';

const text = async (path: string) => new TextDecoder().decode(await readFile(path));

/** Local storage, which a test can clear, block for reading or fill up. */
class Storage implements KeyValueStore {
  readonly items = new Map<string, string>();
  readable = true;
  full = false;
  getItem(key: string): string | null {
    if (!this.readable) throw new Error('blocked');
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.full) throw new Error('the quota has been exceeded');
    this.items.set(key, value);
  }
  /** The profiles the browser holds in a list. */
  list(kind: ProfileKind): SavedProfile[] {
    return JSON.parse(this.items.get(kind === 'white' ? PROFILES_KEY : COLOUR_PROFILES_KEY) ?? '[]');
  }
}

/** A profile of either kind whose points tell it from the others. */
const some = {
  white: (name: string, n: number): StoredProfileSpec => ({ kind: 'stored', name, points: [[0.4, 0.9 - n / 1000], [4.8, 0.1]], measured: '2026-12-06' }),
  colour: (name: string, n: number): ColourProfileSpec => ({ kind: 'colour', name, channels: { R: [[0, 1], [1, 0.9 - n / 1000]], G: [[0, 1], [1, 0.4]], B: [[0, 1], [1, 0.6]] } }),
};
const KINDS: ProfileKind[] = ['white', 'colour'];
const lists = (page: SavedFilaments, kind: ProfileKind): readonly SavedProfile[] => (kind === 'white' ? page.whites : page.colours).profiles;
const names = (list: readonly SavedProfile[]) => list.map((p) => p.name);
/** Uses a saved profile: the white one, or a color one for the color panel's filament 2. */
const use = (page: SavedFilaments, kind: ProfileKind, name: string) => (kind === 'white' ? page.use(name) : page.chooseSlot(1, { kind: 'saved', name }));
/** What the page uses there now: a saved profile's name, or null for the built-in one. */
const inUse = (page: SavedFilaments, kind: ProfileKind): string | null => {
  if (kind === 'white') return page.used;
  const slot = page.slots[1];
  return slot.kind === 'saved' ? slot.name : null;
};

// ---- SG-01: two pages, one list.

test('SG-01: two pages on one storage: every profile added stays, under names that differ, and every rename and deletion holds in both', () => {
  for (const kind of KINDS) {
    /** Two pages, opened with these profiles saved, the second using A; and the check once both have read again. */
    const opened = (...saved: string[]) => {
      const store = new Storage();
      const first = new SavedFilaments(store);
      saved.forEach((name, n) => first.add(some[kind](name, n)));
      const one = new SavedFilaments(store), two = new SavedFilaments(store);
      if (saved.includes('A')) use(two, kind, 'A');
      const both = (want: string[], what: string) => {
        one.readAgain();
        two.readAgain();
        for (const list of [store.list(kind), lists(one, kind), lists(two, kind)]) assert.deepEqual(names(list), want, `${kind}, ${what}`);
      };
      return { store, one, two, both };
    };
    // (a), (b): each adds one, without having looked at the other's; then one of the same name with other points.
    const a = opened();
    a.one.add(some[kind]('A', 1));
    a.two.add(some[kind]('B', 2));
    a.both(['A', 'B'], '(a)');
    const b = opened('A');
    assert.equal(b.one.add(some[kind]('X', 1)), 'X');
    assert.equal(b.two.add(some[kind]('X', 2)), 'X (2)');
    assert.equal(b.one.add(some[kind]('X', 3)), 'X (3)');
    b.both(['A', 'X', 'X (2)', 'X (3)'], '(b)');
    assert.deepEqual(b.store.list(kind).slice(1), [some[kind]('X', 1), some[kind]('X (2)', 2), some[kind]('X (3)', 3)], 'each with its own points and date');
    // (c), (d): a rename while the other adds one; a deletion while the other renames another.
    const c = opened('A', 'B');
    assert.deepEqual(c.one.rename(kind, 'B', 'New'), { from: 'B', to: 'New' });
    c.two.add(some[kind]('C', 7));
    c.both(['A', 'New', 'C'], '(c)');
    const d = opened('A', 'B', 'C');
    d.one.remove(kind, 'B');
    d.two.rename(kind, 'C', 'New');
    d.both(['A', 'New'], '(d)');
    assert.equal(inUse(d.two, kind), 'A');
    // (e): the profile that the other uses.
    const e = opened('A', 'B');
    e.one.rename(kind, 'A', 'New');
    e.both(['New', 'B'], '(e), renamed');
    assert.equal(inUse(e.two, kind), 'New', 'the other page uses it under its new name');
    assert.deepEqual(e.one.remove(kind, 'New'), { name: 'New', white: false, filaments: [] }, 'this page did not use it');
    e.both(['B'], '(e), deleted');
    assert.equal(inUse(e.two, kind), null);
    if (kind === 'white') assert.deepEqual(e.two.white(), GENERIC_WHITE);
    else assert.deepEqual(e.two.slotSpecs(), [{ kind: 'builtin', colour: 'cyan' }, { kind: 'builtin', colour: 'magenta' }, { kind: 'builtin', colour: 'yellow' }]);
    // The same file loaded in both: the second page finds it saved, though it has not looked since it opened.
    const g = opened();
    assert.deepEqual(g.one.load(some[kind]('A', 1)), { name: 'A', added: true });
    assert.deepEqual(g.two.load(some[kind]('A', 1)), { name: 'A', added: false });
    g.both(['A'], 'loaded in both');
    // The same, where the other page changes the profile before it has read again.
    const f = opened('A', 'B');
    f.one.rename(kind, 'A', 'New');
    assert.deepEqual(f.two.rename(kind, 'A', 'Newer'), { from: 'New', to: 'Newer' });
    f.both(['Newer', 'B'], 'renamed twice');
    f.one.rename(kind, 'Newer', 'A');
    f.two.remove(kind, 'Newer');
    f.both(['B'], 'renamed and deleted');
    assert.equal(f.two.rename(kind, 'Newer', 'Z'), null, 'there is nothing left to rename');
    f.both(['B'], 'nothing left to rename');
  }
});

test('SG-01: three pages at random, 400 times: the storage holds what one careful list would, and each page uses what it used', () => {
  let seed = 20261214;
  const random = (n: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >>> 8) % n;
  };
  for (let run = 0; run < 400; run++) {
    const kind = KINDS[run % 2];
    const store = new Storage();
    const pages = [new SavedFilaments(store), new SavedFilaments(store), new SavedFilaments(store)];
    /** The careful list: each profile by its number, which its points carry; and what each page knew of it and uses when it last looked. */
    let held: { n: number; name: string }[] = [];
    const known: { n: number; name: string }[][] = pages.map(() => []);
    const uses: (number | null)[] = pages.map(() => null);
    const free = (name: string, taken: string[]) => {
      let got = name;
      for (let k = 2; taken.includes(got); k++) got = `${name} (${k})`;
      return got;
    };
    const looked = (p: number) => {
      known[p] = held.map((x) => ({ ...x }));
      if (uses[p] !== null && !held.some((x) => x.n === uses[p])) uses[p] = null;
    };
    for (let step = 0, n = 1; step < 25; step++) {
      const p = random(3), page = pages[p], old = known[p][random(Math.max(1, known[p].length))];
      const what = random(6);
      if (what === 0) {
        page.readAgain();
        looked(p);
      } else if (what <= 2) {
        const name = ['P', 'Q', 'R'][random(3)], given = free(name, held.map((x) => x.name));
        assert.equal(page.add(some[kind](name, n)), given);
        held.push({ n: n++, name: given });
        looked(p);
      } else if (!old) continue;
      else if (what === 3) {
        const now = held.find((x) => x.n === old.n), name = ['P', 'Q', 'S'][random(3)];
        const done = page.rename(kind, old.name, name);
        if (now) {
          const given = free(name, held.filter((x) => x !== now).map((x) => x.name));
          assert.deepEqual(done, { from: now.name, to: given });
          now.name = given;
        } else assert.equal(done, null);
        looked(p);
      } else if (what === 4) {
        page.remove(kind, old.name);
        held = held.filter((x) => x.n !== old.n);
        looked(p);
      } else {
        use(page, kind, old.name);
        uses[p] = old.n;
      }
      assert.deepEqual(store.list(kind), held.map((x) => some[kind](x.name, x.n)), `run ${run}, step ${step}`);
    }
    pages.forEach((page, p) => {
      page.readAgain();
      looked(p);
      assert.deepEqual(names(lists(page, kind)), held.map((x) => x.name));
      assert.equal(inUse(page, kind), held.find((x) => x.n === uses[p])?.name ?? null, `run ${run}, page ${p}`);
    });
  }
});

test('SF-20: a profile that was deleted gives way to another with the same points for what the page uses, but not for a name being typed or a deletion', () => {
  for (const kind of KINDS) {
    const store = new Storage();
    const one = new SavedFilaments(store), two = new SavedFilaments(store);
    one.add(some[kind]('A', 1));
    one.add(some[kind]('Twin', 1));
    two.readAgain();
    use(two, kind, 'A');
    two.editing = { kind, name: 'A', before: 'A', asks: 'delete' };
    one.remove(kind, 'A');
    const section = new SavedSection(two, false);
    section.deleteIt();
    assert.deepEqual(names(store.list(kind)), ['Twin'], 'the twin was never asked about');
    assert.equal(inUse(two, kind), 'Twin');
    assert.equal(two.editing, null);
    // Renamed, the one with the new name is the profile, not its twin.
    one.add(some[kind]('B', 2));
    one.add(some[kind]('Twin B', 2));
    two.readAgain();
    use(two, kind, 'Twin B');
    one.rename(kind, 'Twin B', 'C');
    two.readAgain();
    assert.equal(inUse(two, kind), 'C');
    // Both renamed: each is followed to its own new name.
    one.rename(kind, 'B', 'B1');
    one.rename(kind, 'C', 'C1');
    two.readAgain();
    assert.equal(inUse(two, kind), 'C1');
  }
});

test('SF-11, SF-14: what the browser remembers as chosen goes by the new name too, or gives way, when another tab chose it: a page opened later uses the renamed profile', () => {
  const store = new Storage();
  const one = new SavedFilaments(store);
  one.add(some.white('A', 1));
  one.add(some.colour('C', 1));
  one.chooseSlot(2, { kind: 'saved', name: 'C' });
  saveTone(store, { ...TONE_FIELD_DEFAULTS, tMax: '4', profile: 'A' }); // the page has chosen A
  const two = new SavedFilaments(store);
  two.use(null);
  two.chooseSlot(0, { kind: 'picked', hex: '#123456' });
  two.rename('white', 'A', 'B');
  two.rename('colour', 'C', 'D');
  const later = new SavedFilaments(store);
  assert.equal(later.used, 'B');
  assert.deepEqual(loadTone(store), { ...TONE_FIELD_DEFAULTS, tMax: '4', profile: 'B' }, 'the other tone values stay');
  assert.deepEqual(later.slots, [{ kind: 'picked', hex: '#123456' }, { kind: 'builtin', colour: 'magenta' }, { kind: 'saved', name: 'D' }]);
  two.remove('white', 'B');
  two.remove('colour', 'D');
  assert.equal(new SavedFilaments(store).used, null);
  assert.equal(loadTone(store).profile, null);
  assert.deepEqual(new SavedFilaments(store).slots[2], { kind: 'builtin', colour: 'yellow' });
});

// ---- SG-02: storage that is cleared, blocked, full or missing.

test('SG-02: no profile that the page has is lost when the storage is cleared, cannot be read, takes nothing or is missing; the page knows when its list is not kept, and when it is again', () => {
  for (const kind of KINDS) {
    const list = (page: SavedFilaments) => (kind === 'white' ? page.whites : page.colours);
    /** A page with two profiles, saved where they can be; then the trouble; then it reads again, adds one and reads again. */
    const through = (store: Storage | null, trouble: (s: Storage) => void, what: string) => {
      const page = new SavedFilaments(store);
      for (const [n, name] of ['A', 'B'].entries()) page.add(some[kind](name, n));
      if (store) trouble(store);
      const seen: boolean[] = [];
      page.readAgain();
      assert.deepEqual(names(lists(page, kind)), ['A', 'B'], what);
      seen.push(list(page).kept);
      page.add(some[kind]('C', 3));
      seen.push(list(page).kept);
      page.readAgain();
      assert.deepEqual(names(lists(page, kind)), ['A', 'B', 'C'], what);
      seen.push(list(page).kept);
      return { page, seen };
    };
    // (a) Cleared: the page stores its own list again.
    const a = new Storage();
    assert.deepEqual(through(a, (s) => s.items.clear(), '(a)').seen, [true, true, true]);
    assert.deepEqual(names(a.list(kind)), ['A', 'B', 'C']);
    // An empty list is a list: the last profile deleted in another tab does not come back.
    const last = new Storage(), here = new SavedFilaments(last), there = new SavedFilaments(last);
    here.add(some[kind]('A', 1));
    there.readAgain();
    there.remove(kind, 'A');
    here.readAgain();
    assert.deepEqual(names(lists(here, kind)), []);
    assert.deepEqual(last.list(kind), []);
    // An entry that is no list is as good as none.
    last.items.set(kind === 'white' ? PROFILES_KEY : COLOUR_PROFILES_KEY, '{not json');
    here.add(some[kind]('A', 1));
    assert.deepEqual(names(last.list(kind)), ['A']);

    // (b) Not readable: the page goes on with what it has, and writes over nothing it cannot see. Once it can be read,
    // what another tab did in the meantime is there too.
    const b = new Storage();
    const blocked = through(b, (s) => (s.readable = false), '(b)');
    assert.deepEqual(blocked.seen, [true, false, false]);
    b.readable = true;
    const other = new SavedFilaments(b);
    other.rename(kind, 'A', 'A2');
    other.add(some[kind]('C', 4));
    blocked.page.readAgain();
    assert.deepEqual(names(b.list(kind)), ['A2', 'B', 'C', 'C (2)']);
    assert.ok(list(blocked.page).kept);

    // (c) Full: not kept, until the browser takes the list again.
    const c = new Storage();
    const full = through(c, (s) => (s.full = true), '(c)');
    assert.deepEqual(full.seen, [true, false, false]);
    assert.deepEqual(names(c.list(kind)), ['A', 'B']);
    full.page.rename(kind, 'C', 'D');
    full.page.remove(kind, 'A');
    full.page.rename(kind, 'B', 'B2');
    full.page.add(some[kind]('E', 5));
    full.page.remove(kind, 'E');
    full.page.readAgain();
    assert.deepEqual(names(lists(full.page, kind)), ['B2', 'D']);
    assert.ok(!list(full.page).kept);
    c.full = false;
    full.page.readAgain();
    assert.ok(list(full.page).kept);
    assert.deepEqual(c.list(kind), [some[kind]('B2', 1), some[kind]('D', 3)]);
    // A rename that was not taken does not bring back what another tab has deleted in the meantime.
    const late = new SavedFilaments(c);
    c.full = true;
    late.rename(kind, 'D', 'D2');
    c.full = false;
    full.page.remove(kind, 'D');
    late.readAgain();
    assert.deepEqual([names(lists(late, kind)), names(c.list(kind)), list(late).kept], [['B2'], ['B2'], true]);

    // (d) Missing.
    assert.deepEqual(through(null, () => undefined, '(d)').seen, [false, false, false]);
    assert.ok(list(new SavedFilaments(null)).kept, 'with nothing saved there is nothing to keep');
  }
});

// ---- The section: its words and cards.

const opened = (heldBack = false, store: KeyValueStore | null = new Storage()) => {
  const filaments = new SavedFilaments(store);
  return { filaments, section: new SavedSection(filaments, heldBack) };
};
const said = (section: SavedSection) => section.said.map((s) => s.text).join(' ');
const allCards = (section: SavedSection) => section.view('0.8', '3').groups.flatMap((g) => g.cards);
const cardOf = (section: SavedSection, name: string) => allCards(section).find((c) => c.name === name)!;

const INTRODUCTION =
  'Each strip shows how much light a filament lets through, from a thin wall to a thick one. The one in use shapes the Perceptual and Transmission tone curves and the lit preview. The light ratio is how much more light the thinnest wall passes than the thickest, now 0.8 and 3 mm. A higher ratio gives a picture with more contrast.';
const KEPT = "These profiles are kept in this browser, on this device only. Clearing the browser's data deletes them, and Safari can delete them after a week without a visit, so save each one to a file as a backup.";
const NOT_KEPT = 'This browser is not keeping these profiles, because its storage is blocked or full. They are gone once this page closes, so save each one to a file now.';

test('SF-03, SF-04, SF-22, SG-07: the introduction, the groups in order with their words, and the hint on backups; the color group with color on only', () => {
  const { filaments, section } = opened();
  const at = (tMin = '0.8', tMax = '3') => section.view(tMin, tMax);
  assert.equal(at().introduction, INTRODUCTION);
  assert.ok(at(' 1.2 ', '4.50').introduction.includes('now 1.2 and 4.50 mm.'), 'as the boxes hold them');
  assert.deepEqual(at().groups.map((g) => [g.title, g.text, names(g.cards as never)]), [
    ['Saved in this browser', 'Nothing saved yet. Calibrate a filament to measure your own, or load a profile file.', []],
    ['Color filaments', 'For the color panel. Choose them on its Filaments tab. Nothing saved yet. Calibrate a filament with the color strip, save a picked color on the Filaments tab, or load a profile file.', []],
    ['Built in', '', ['Generic white']],
    // LB-30: the library comes last, and says that it is loading until the page has it.
    ['Lithophun library', 'Profiles that people measured and sent in, each checked by hand before it was added. Use one to save a copy in this browser and use it. Loading the library…', []],
  ]);
  assert.equal(at().backups, '', 'nothing is saved');
  filaments.add(some.colour('C', 1));
  assert.equal(at().backups, KEPT);
  filaments.add(some.white('B', 1));
  filaments.add(some.white('A', 2));
  assert.deepEqual(at().groups.slice(0, 3).map((g) => [g.text, names(g.cards as never)]), [['', ['B', 'A']], ['For the color panel. Choose them on its Filaments tab.', ['C']], ['', ['Generic white']]], 'in the order they were saved');
  // Held back: nothing of it, though the browser holds a color profile; and that one alone gives no hint.
  const store = new Storage();
  new SavedFilaments(store).add(some.colour('C', 1));
  const held = opened(true, store);
  assert.deepEqual(held.section.view('0.8', '3').groups.map((g) => g.title), ['Saved in this browser', 'Built in', 'Lithophun library']);
  assert.equal(held.section.view('0.8', '3').backups, '');
  assert.equal(new SavedSection(filaments).view('0.8', '3').groups.length, COLOR_HELD_BACK ? 3 : 4, 'the page goes by the one switch for color');
  // SF-22: not kept, and kept again.
  const full = new Storage(), page = opened(true, full);
  full.full = true;
  page.filaments.add(some.white('A', 1));
  assert.equal(page.section.view('0.8', '3').backups, NOT_KEPT);
  full.full = false;
  page.section.open();
  assert.equal(page.section.view('0.8', '3').backups, KEPT);
  assert.equal(opened().section.view('', '3').groups.find((g) => g.id === 'builtin')!.cards[0].facts, 'A typical white PLA, not measured. Light ratio —.');
});

test('SF-07, SF-10, SF-14: each card\'s buttons, whose names end in the profile\'s; In use is pressed', () => {
  const { filaments, section } = opened();
  filaments.add(some.white('PLA Meta white', 1));
  filaments.add(some.colour('Orange', 1));
  const buttons = (name: string) => cardOf(section, name).buttons.map((b) => [b.text, b.name, ...(b.pressed === undefined ? [] : [b.pressed])]);
  const plain = (name: string, ...also: string[]) => also.map((b) => [b, `${b} ${name}`]);
  // LB-20: Submit to library, between Save file and Delete.
  assert.deepEqual(buttons('PLA Meta white'), [['Use', 'Use PLA Meta white', false], ...plain('PLA Meta white', 'Rename', 'Save file', 'Submit to library', 'Delete')]);
  assert.deepEqual(buttons('Orange'), plain('Orange', 'Rename', 'Save file', 'Delete'));
  assert.deepEqual(buttons('Generic white'), [['In use', 'In use Generic white', true]]);
  section.use('PLA Meta white', false);
  assert.deepEqual([buttons('PLA Meta white')[0], buttons('Generic white')], [['In use', 'In use PLA Meta white', true], [['Use', 'Use Generic white', false]]]);
  section.ask('white', 'PLA Meta white', 'rename');
  assert.deepEqual(buttons('PLA Meta white'), plain('PLA Meta white', 'Save name', 'Cancel'));
  // SF-15: one card at a time; another asked about leaves the first as it was.
  section.ask('colour', 'Orange', 'delete');
  assert.deepEqual(allCards(section).map((c) => c.asks), [null, 'delete', null]);
  assert.deepEqual(buttons('Orange'), plain('Orange', 'Delete', 'Keep'));
  assert.equal(DELETE_QUESTION, 'Delete this profile? Unless you saved its file, it cannot be brought back.');
  // Two of one name, one white and one for the color panel, are two profiles.
  filaments.add(some.colour('PLA Meta white', 2));
  section.ask('colour', 'PLA Meta white', 'rename');
  assert.deepEqual(allCards(section).map((c) => c.asks), [null, null, 'rename', null]);
  // A card keeps its key when its profile is renamed, and twins have keys of their own.
  filaments.add(some.white('Twin', 1));
  const keys = allCards(section).map((c) => c.key);
  assert.equal(new Set(keys).size, keys.length);
  filaments.rename('white', 'PLA Meta white', 'Z');
  assert.deepEqual(allCards(section).map((c) => c.key), keys);
});

// ---- SG-03: renaming.

test('SG-03: a name with spaces at both ends, none, spaces only, its own and another\'s; the renamed profile keeps its place, its date and its points, and stays in use, also after a reload', () => {
  const store = new Storage();
  const { filaments, section } = opened(false, store);
  const tone = () => saveTone(store, { ...TONE_FIELD_DEFAULTS, profile: filaments.used }); // as the page does when its profile changes
  for (const [n, name] of ['Filament 2026-12-06', 'B', 'C'].entries()) filaments.add(some.white(name, n));
  filaments.use('Filament 2026-12-06');
  tone();
  const rename = (kind: ProfileKind, name: string, typed: string) => {
    section.ask(kind, name, 'rename');
    section.saveName(typed);
    return [said(section), names(lists(filaments, kind)), filaments.editing?.name ?? null];
  };
  assert.deepEqual(rename('white', 'Filament 2026-12-06', '  PLA Meta white '), ['Renamed "Filament 2026-12-06" to "PLA Meta white".', ['PLA Meta white', 'B', 'C'], null]);
  tone();
  assert.deepEqual(store.list('white')[0], some.white('PLA Meta white', 0), 'the same date and points');
  assert.equal(filaments.used, 'PLA Meta white');
  assert.equal(new SavedFilaments(store).used, 'PLA Meta white', 'after a reload');
  // Nothing typed: the box stays, and says so in a refusal's color. Esc or Cancel then leaves everything as it was.
  for (const nothing of ['', '   ']) {
    assert.deepEqual(rename('white', 'B', nothing), ['Type a name first.', ['PLA Meta white', 'B', 'C'], 'B']);
    assert.deepEqual(section.said, [{ text: 'Type a name first.', bad: true }]);
  }
  section.cancel();
  assert.equal(filaments.editing, null);
  // Its own name: the box closes, and nothing is said of it.
  section.say('The message before.');
  assert.deepEqual(rename('white', 'B', ' B '), ['The message before.', ['PLA Meta white', 'B', 'C'], null]);
  // Another's: a number is added. One that would come out as the profile's own name is no change.
  assert.deepEqual(rename('white', 'C', 'B'), ['Renamed "C" to "B (2)".', ['PLA Meta white', 'B', 'B (2)'], null]);
  section.say('The message before.');
  assert.deepEqual(rename('white', 'B (2)', 'B'), ['The message before.', ['PLA Meta white', 'B', 'B (2)'], null]);
  // The color profiles have names of their own.
  filaments.add(some.colour('Orange', 1));
  assert.deepEqual(rename('colour', 'Orange', 'B'), ['Renamed "Orange" to "B".', ['B'], null]);

  // A name being typed stays while its profile is saved, whatever another tab does with the others or calls this one;
  // one left as it was when the box opened does not undo the other tab's.
  const other = new SavedFilaments(store);
  const asked = () => filaments.editing;
  section.ask('white', 'B', 'rename');
  other.remove('white', 'B (2)');
  other.rename('white', 'B', 'From the other tab');
  section.open();
  assert.deepEqual([asked()?.asks, asked()?.name], ['rename', 'From the other tab']);
  section.saveName('B');
  assert.deepEqual(names(store.list('white')), ['PLA Meta white', 'From the other tab']);
  section.ask('white', 'From the other tab', 'rename');
  section.saveName('Typed');
  assert.equal(said(section), 'Renamed "From the other tab" to "Typed".');
  // Deleted in the other tab, where its card still has the name before: the profile is gone, and the box with it.
  section.ask('white', 'Typed', 'rename');
  other.remove('white', 'From the other tab');
  section.open();
  assert.equal(asked(), null);
  assert.deepEqual(names(store.list('white')), ['PLA Meta white']);
});

test('SG-03: the printing guide, the project file and the color panel\'s part names give the new names; two filaments that use the renamed profile go on using it', async () => {
  const P1 = 'inputs/P1/P1-bad-cats-27970984816-cropped-2025.png';
  const bytes = new Uint8Array(await readFile(P1));
  const image = decodePng(bytes, inflateSync);
  const store = new Storage();
  const { filaments, section } = opened(false, store);
  filaments.use(filaments.add(some.white('Old white', 1)));
  const picked = filaments.add(pickedProfileSpec('#E77CCB'));
  for (const k of [0, 1]) filaments.chooseSlot(k, { kind: 'saved', name: picked });
  const rename = (kind: ProfileKind, name: string, typed: string) => {
    section.ask(kind, name, 'rename');
    section.saveName(typed);
  };
  rename('white', 'Old white', 'New white');
  rename('colour', picked, 'New magenta');
  assert.deepEqual(filaments.filamentsWith('New magenta'), [1, 2]);
  assert.deepEqual(new SavedFilaments(store).slots, [{ kind: 'saved', name: 'New magenta' }, { kind: 'saved', name: 'New magenta' }, { kind: 'builtin', colour: 'yellow' }], 'after a reload');
  const shade = nightlightFacts(await buildNightlight(image, { pitch: 1.5, profile: filaments.white() }), 'shade');
  assert.match(printingGuide(shade, '3mf', 6500), /^- Filament: New white\. /m);
  // The color panel, with a third filament that can mix a gray with them, so that the job is accepted.
  filaments.chooseSlot(0, { kind: 'builtin', colour: 'cyan' });
  const panel = buildColourPanel(image, { pitch: 2, profile: filaments.white(), slots: filaments.slotSpecs() });
  assert.deepEqual(panel.names, ['1 cyan', '2 New magenta', '3 yellow', '4 New white']);
  assert.match(printingGuide(colourFacts(panel, 'panel'), '3mf', 6500), /: 1 cyan, 2 New magenta, 3 yellow and 4 New white\.$/m);
  const tone = { tMin: 0.8, tMax: 3, brightness: 0, contrast: 0, gamma: 1, curve: 'linear' as const, polarity: 'positive' as const, profile: filaments.white() };
  const lighting = { lampInPlace: true, lampZ: null, socketShade: 30, backlight: true, level: 5, lampTemperature: 6500, filamentColour: '#ffffff' };
  const { limits, profile, tMin, tMax, brightness, contrast, gamma, ...settings } = panel.settings;
  const project: Project = { shape: 'colour', settings: { ...settings, borderThickness: undefined }, tone, lighting, format: '3mf', photo: { file: 'P1.png', bytes, width: image.width, height: image.height } };
  const back = await readProject(await projectBytes(project));
  assert.equal((back.tone.profile as StoredProfileSpec).name, 'New white');
  assert.equal((back.settings.slots as ColourProfileSpec[])[1].name, 'New magenta');
  // PJ-15: opened where they are saved, it adds nothing; in another browser, both, once each, and uses them.
  assert.deepEqual(filaments.place(back), []);
  const elsewhere = new SavedFilaments(new Storage());
  elsewhere.add(some.white('New white', 9));
  assert.deepEqual(elsewhere.place(back), ['New white (2)', 'New magenta']);
  assert.deepEqual([elsewhere.used, elsewhere.slots[1]], ['New white (2)', { kind: 'saved', name: 'New magenta' }]);
});

// ---- SG-04: loading.

const file = (name: string, content: string | Uint8Array): ChosenFile => ({ name, bytes: typeof content === 'string' ? new TextEncoder().encode(content) : content });
const A = profileFileText(some.white('A', 1)), B = profileFileText(some.white('B', 2)), C = profileFileText(some.white('C', 3)), D = profileFileText(some.white('D', 4));
const RISING = JSON.stringify({ lithophunProfile: 1, name: 'Rising', points: [[0.4, 0.5], [0.8, 0.6]] });
const RISING_REASON = 'Profile Rising must pass strictly less light through a thicker wall: (0.4, 0.5) then (0.8, 0.6).';

test('SG-04: one file, the same file again, several with one saved and one refused, and a color file with color on and held back: each message word for word, and nothing refused is added', () => {
  const { filaments, section } = opened();
  const load = (...files: ChosenFile[]) => {
    section.load(files);
    return said(section);
  };
  assert.equal(load(file('a.json', A)), 'Added "A" from a.json. It is now in use.');
  assert.equal(filaments.used, 'A');
  filaments.use(null);
  assert.equal(load(file('a.json', A)), '"A" was already saved. It is now in use.');
  assert.equal(filaments.used, 'A');
  assert.deepEqual(names(filaments.whites.profiles), ['A']);
  // The same name with other points is another profile.
  assert.equal(load(file('a.json', profileFileText(some.white('A', 5)))), 'Added "A (2)" from a.json. It is now in use.');
  // Three files: the one in use stays.
  assert.equal(load(file('b.json', B), file('a.json', A), file('rising.json', RISING)), `Added "B". Already saved: "A". rising.json was not added. ${RISING_REASON}`);
  assert.deepEqual(section.said.map((s) => s.bad), [false, true], 'the refused one alone in a refusal\'s color');
  assert.equal(filaments.used, 'A (2)');
  assert.equal(load(file('a.json', A), file('c.json', C), file('d.json', D), file('c again.json', C)), 'Added "C" and "D". Already saved: "A" and "C".');
  const { section: fresh } = opened();
  fresh.load([file('a.json', A), file('b.json', B), file('c.json', C)]);
  assert.equal(said(fresh), 'Added "A", "B" and "C".');
  // Refused, alone: the reason, as before. What is not text, or cannot be read, says so.
  assert.equal(load(file('rising.json', RISING)), `rising.json was not added. ${RISING_REASON}`);
  assert.deepEqual(section.said.map((s) => s.bad), [true]);
  assert.equal(load(file('x.json', 'not json')), 'x.json was not added. The file is not JSON, so it is not a Lithophun profile file.');
  assert.match(load(file('x.json', new Uint8Array([0xff, 0xfe, 0x00]))), /^x\.json could not be read: TypeError/);
  assert.equal(load({ name: 'gone.json', error: new Error('it is gone') }), 'gone.json could not be read: Error: it is gone');
  assert.equal(load({ name: 'gone.json', error: new Error('it is gone') }, file('rising.json', RISING)), `gone.json could not be read: Error: it is gone. rising.json was not added. ${RISING_REASON}`);
  // RC-05: a file's name is shown as it is, even where it looks like a rule's.
  assert.equal(load(file('SF-13.json', 'not json')), 'SF-13.json was not added. The file is not JSON, so it is not a Lithophun profile file.');
  assert.deepEqual(names(filaments.whites.profiles), ['A', 'A (2)', 'B', 'C', 'D'], 'nothing refused was added');

  // A color file.
  const color = file('c.json', colourProfileFileText(some.colour('C', 1)));
  assert.equal(load(color), 'Added the color profile "C" from c.json. Choose it on the color panel\'s Filaments tab.');
  assert.equal(load(color), 'The color profile "C" was already saved. Choose it on the color panel\'s Filaments tab.');
  assert.deepEqual([names(filaments.colours.profiles), filaments.used], [['C'], 'A (2)']);
  const held = opened(true);
  held.section.load([color]);
  assert.equal(said(held.section), 'c.json was not added. The color panel is coming soon.');
  held.section.load([color, file('a.json', A)]);
  assert.equal(said(held.section), 'Added "A". c.json was not added. The color panel is coming soon.');
  assert.deepEqual(held.filaments.colours.profiles, []);
  // SF-15: loading cancels a rename.
  section.ask('white', 'A', 'rename');
  section.load([file('a.json', A)]);
  assert.equal(filaments.editing, null);
});

test('SF-10, SF-12, SF-14, SF-32: the messages of Use and Delete, the place the focus goes by, the saved file, and the calibration\'s words', () => {
  const { filaments, section } = opened();
  for (const [n, name] of ['A', 'B', 'C'].entries()) filaments.add(some.white(name, n));
  for (const [n, name] of ['X', 'Y'].entries()) filaments.add(some.colour(name, n));
  const act = (what: () => void) => {
    what();
    return said(section);
  };
  assert.equal(act(() => section.use('A', false)), '"A" is now in use.');
  assert.equal(act(() => section.use('B', true)), '"B" is now in use. The tone curve is Linear, so this changes only the lit preview.');
  const message = section.said;
  section.use('B', false);
  assert.equal(section.said, message, 'pressing In use again changes nothing');
  assert.equal(act(() => section.use(null, true)), 'Generic white is now in use.');
  const remove = (kind: ProfileKind, name: string) => {
    section.ask(kind, name, 'delete');
    const place = section.deleteIt();
    return [said(section), place, names(lists(filaments, kind)), filaments.editing];
  };
  section.use('B', false);
  assert.deepEqual(remove('white', 'A'), ['Deleted "A".', 0, ['B', 'C'], null]);
  assert.deepEqual(remove('white', 'C'), ['Deleted "C".', 1, ['B'], null]);
  assert.deepEqual(remove('white', 'B'), ['Deleted "B". Generic white is now in use.', 0, [], null]);
  filaments.chooseSlot(1, { kind: 'saved', name: 'X' });
  for (const k of [0, 2]) filaments.chooseSlot(k, { kind: 'saved', name: 'Y' });
  assert.deepEqual(remove('colour', 'X'), ['Deleted "X". Filament 2 is back to its built-in color.', 0, ['Y'], null]);
  assert.deepEqual(remove('colour', 'Y'), ['Deleted "Y". Filaments 1 and 3 are back to their built-in colors.', 0, [], null]);
  assert.deepEqual(filaments.slotSpecs().map((s) => (s.kind === 'builtin' ? s.colour : s)), ['cyan', 'magenta', 'yellow']);
  // SF-12: the file is the one Save profile file wrote: FC-43's text, or CO-63's, under the profile's name.
  filaments.add(some.white('PLA+ white/2', 1));
  filaments.add(some.colour('Orange', 1));
  assert.deepEqual(section.file('white', 'PLA+ white/2'), { name: 'PLA__white_2.json', text: profileFileText(some.white('PLA+ white/2', 1)) });
  assert.deepEqual(section.file('colour', 'Orange'), { name: 'Orange.json', text: colourProfileFileText(some.colour('Orange', 1)) });
  // SF-08, SF-15: closing empties the line and cancels what was asked.
  section.ask('white', 'PLA+ white/2', 'delete');
  section.close();
  assert.deepEqual([section.said, filaments.editing, names(filaments.whites.profiles)], [[], null, ['PLA+ white/2']]);
  // SF-32.
  assert.equal(calibrationSaid('white', 'A', true), 'Saved as "A", and now in use. Find it under Saved filament profiles.');
  assert.equal(calibrationSaid('colour', 'C', true), 'Saved as the color profile "C". Choose it on the color panel\'s Filaments tab. Find it under Saved filament profiles.');
  assert.equal(calibrationSaid('white', 'A', false), '"A" is now in use, but this browser is not keeping it, because its storage is blocked or full. Save its file under Saved filament profiles before this page closes.');
  assert.equal(calibrationSaid('colour', 'C', false), 'The color profile "C" can be chosen on the color panel\'s Filaments tab, but this browser is not keeping it, because its storage is blocked or full. Save its file under Saved filament profiles before this page closes.');
});

// ---- SG-05: the strip.

test('SG-05: the strip\'s 12 cells and its text alternative, for the generic white, a profile of two points and a picked color', () => {
  const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const grays = (cells: string[]) => cells.map((hex) => {
    const [r, g, b] = channels(hex);
    assert.ok(r === g && g === b, hex);
    return r;
  });
  const near = (got: number[], want: number[], what: string) => {
    assert.equal(got.length, want.length, what);
    got.forEach((v, k) => assert.ok(Math.abs(v - want[k]) <= 1, `${what}: cell ${k + 1} is ${v}, not ${want[k]}`));
  };
  const generic = whiteStrip(GENERIC_WHITE);
  near(grays(generic.cells), [232, 217, 203, 189, 177, 165, 154, 144, 134, 125, 117, 109], 'the generic white');
  assert.deepEqual([generic.ends, generic.says], [['0.4 mm', '4.8 mm'], 'Light through 0.4 mm 81%, 2.4 mm 38%, 4.8 mm 15%']);
  const two: ProfileSpec = { kind: 'stored', name: 'Two', points: [[0.4, 0.5], [4.8, 0.05]] };
  near(grays(whiteStrip(two).cells), [188, 171, 155, 141, 128, 116, 105, 95, 86, 78, 70, 63], 'two points');
  assert.equal(whiteStrip(two).says, 'Light through 0.4 mm 50%, 2.4 mm 18%, 4.8 mm 5%');
  const picked = colourStrip(pickedProfileSpec('#E77CCB'));
  near(channels(picked.cells[4]), channels('#E77CCB'), 'the fifth cell of the picked color');
  near(channels(picked.cells[9]), channels('#D139A1'), 'its tenth');
  assert.deepEqual([picked.cells.length, picked.ends, picked.says], [12, ['0.08 mm', '0.96 mm'], 'Color through 0.4 mm #E77CCB']);
  // Every cell of every channel, worked out here: T of the two points, then sRGB (I-03 turned round).
  const encoded = (T: number) => Math.round(255 * (T <= 0.0031308 ? 12.92 * T : 1.055 * T ** (1 / 2.4) - 0.055));
  const linear = (q: number) => (q / 255 <= 0.04045 ? q / 255 / 12.92 : ((q / 255 + 0.055) / 1.055) ** 2.4);
  picked.cells.forEach((hex, k) => near(channels(hex), channels('#E77CCB').map((q) => encoded(linear(q) ** ((0.08 * (k + 1)) / 0.4))), `the picked color, cell ${k + 1}`));
  // A light over 1 counts as 1, and a share that rounds to 0 is under 1%.
  const steep: ProfileSpec = { kind: 'stored', name: 'Steep', points: [[1, 1], [2, 0.01]] };
  assert.deepEqual([whiteStrip(steep).cells.slice(0, 2), whiteStrip(steep).says], [['#FFFFFF', '#FFFFFF'], 'Light through 0.4 mm 100%, 2.4 mm under 1%, 4.8 mm under 1%']);
  // A measured color profile, whose light at 0 mm is under 1: the words give the strip's own fifth cell.
  const measured: ColourProfileSpec = { kind: 'colour', name: 'M', channels: { R: [[0, 0.9], [1, 0.6]], G: [[0, 0.8], [1, 0.1]], B: [[0, 0.95], [1, 0.3]] } };
  const fifth = [[0.9, 0.6], [0.8, 0.1], [0.95, 0.3]].map(([at0, at1]) => encoded(at0 * (at1 / at0) ** 0.4));
  near(channels(colourStrip(measured).cells[4]), fifth, 'a measured color');
  assert.equal(colourStrip(measured).says, `Color through 0.4 mm ${colourStrip(measured).cells[4]}`);
});

// ---- SG-06: the facts.

test('SG-06: the facts of a profile measured on 2026-12-06, the same in Los Angeles, UTC and Auckland; of one with no date; and of a color profile that filaments 1 and 2 use', () => {
  const before = process.env.TZ;
  try {
    for (const [zone, offset] of [['America/Los_Angeles', 480], ['UTC', 0], ['Pacific/Auckland', -780]] as const) {
      process.env.TZ = zone;
      assert.equal(new Date(2026, 11, 6).getTimezoneOffset(), offset, `the time zone is ${zone}`);
      const { filaments, section } = opened();
      // Its light ratio over 0.8 to 3 mm: 0.9 to 0.1 over 4 mm is a fall of ln 9 / 4 for each mm.
      filaments.add({ kind: 'stored', name: 'Dated', points: [[0.5, 0.9], [4.5, 0.1]], measured: '2026-12-06' });
      filaments.add({ kind: 'stored', name: 'Undated', points: [[0.5, 0.9], [4.5, 0.1]] });
      const ratio = `${Math.exp((Math.log(9) / 4) * 2.2).toFixed(1)} to 1`;
      assert.equal(ratio, '3.3 to 1');
      assert.equal(cardOf(section, 'Dated').facts, `Measured December 6, 2026. Light ratio ${ratio}.`, zone);
      assert.equal(cardOf(section, 'Undated').facts, `Light ratio ${ratio}.`);
      assert.equal(cardOf(section, 'Generic white').facts, 'A typical white PLA, not measured. Light ratio 2.3 to 1.');
      filaments.add({ ...some.colour('Color', 1), measured: '2026-12-06' });
      filaments.add(some.colour('Plain', 2));
      const facts = (name: string) => cardOf(section, name).facts;
      assert.deepEqual([facts('Color'), facts('Plain')], ['Measured December 6, 2026.', '']);
      filaments.chooseSlot(1, { kind: 'saved', name: 'Color' });
      filaments.chooseSlot(2, { kind: 'saved', name: 'Plain' });
      assert.deepEqual([facts('Color'), facts('Plain')], ['Measured December 6, 2026. In use as filament 2.', 'In use as filament 3.']);
      filaments.chooseSlot(0, { kind: 'saved', name: 'Color' });
      assert.equal(facts('Color'), 'Measured December 6, 2026. In use as filaments 1 and 2.');
      filaments.chooseSlot(2, { kind: 'saved', name: 'Color' });
      assert.equal(facts('Color'), 'Measured December 6, 2026. In use as filaments 1, 2 and 3.');
    }
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
  // Every month by its name; a date that is none, which only a file made by hand can hold, is left out.
  const { filaments, section } = opened();
  const shown = (date: string) => {
    const name = filaments.add({ ...some.colour('D', 1), measured: date });
    return cardOf(section, name).facts;
  };
  assert.deepEqual(['2025-01-31', '2026-02-01', '2026-03-09', '2026-04-30', '2026-05-05', '2026-06-21', '2026-07-04', '2026-08-15', '2026-09-30', '2026-10-31', '2026-11-11', '2026-12-25'].map(shown), [
    'January 31, 2025', 'February 1, 2026', 'March 9, 2026', 'April 30, 2026', 'May 5, 2026', 'June 21, 2026', 'July 4, 2026', 'August 15, 2026', 'September 30, 2026', 'October 31, 2026', 'November 11, 2026', 'December 25, 2026',
  ].map((day) => `Measured ${day}.`));
  assert.deepEqual(['2026-13-01', '2026-00-10', '2026-01-00', '2026-01-32', 'yesterday'].map(shown), ['', '', '', '', '']);
});

// ---- SG-07: the page's markup and scripts, with color held back and with color on.

interface SiteFiles {
  pageText(root: string, name: string, heldBack?: boolean): string;
  reachableModules(root: string): string[];
}
const site = (await import(new URL('../../tools/site-files.mjs', import.meta.url).href)) as SiteFiles;

test('SG-07: both opening buttons read alike, on both sites; the section is in the middle, closed at the start, with its title, Close and message ahead of what scrolls', () => {
  for (const heldBack of [true, false]) {
    const page = site.pageText('.', 'index.html', heldBack).replace(/<!--[\s\S]*?-->/g, '');
    assert.deepEqual([...page.matchAll(/<button id="(saved-open[\w-]*)"[^>]*>([^<]*)<\/button>/g)].map((m) => [m[1], m[2]]), [['saved-open-top', 'Saved filament profiles'], ['saved-open', 'Saved filament profiles']]);
    const at = (needle: string) => {
      assert.equal(page.split(needle).length, 2, needle);
      return page.indexOf(needle);
    };
    const order = ['<header class="topbar">', 'id="saved-open-top"', '>Gallery</a></div>\n</header>', 'id="inputs"', 'id="saved-open"', '<main id="centre"', '<div id="saved-view" role="region" aria-labelledby="saved-title" hidden>',
      '<h2 id="saved-title">Saved filament profiles</h2>', '<button id="saved-close" type="button" class="quiet" autocomplete="off">Close</button>', '<p id="saved-status" role="status"></p>', '<div id="saved-body">',
      '<p id="saved-intro"></p>', '>Calibrate a filament</button><button id="saved-load" type="button" class="quiet" autocomplete="off">Load profile file</button>',
      // LB-18: Load profile file takes photos too.
      '<input id="saved-file" type="file" accept=".json,application/json,image/png,image/jpeg" multiple hidden autocomplete="off">', '<p id="saved-backups" class="hint" hidden></p>', '</main>'].map(at);
    for (let k = 1; k < order.length; k++) assert.ok(order[k - 1] < order[k], `${k}`);
    // SF-31: no Saved colors tab, and none of what it held; the message of Save as profile is under the three filaments.
    assert.doesNotMatch(page, /cf-saved|cf-delete|cf-load-file|cf-save-file|profile-delete|profile-save-file|profile-load-file/);
    const slots = page.slice(page.indexOf('<div id="part-cf-slots">'), page.indexOf('<div id="part-cf-mix-wheel">'));
    assert.ok(slots.indexOf('id="cf-slot3"') > 0 && slots.indexOf('<div id="cf-status" class="hint"></div>') > slots.indexOf('id="cf-slot3"'));
    assert.ok(page.includes('Measure your own with the color strip, under Calibrate a filament on the Filament tab, or pick the color'));
  }
  for (const shape of SHAPE_NAMES) assert.ok(tabsFor('inputs', shape).every((t) => !/saved/i.test(t.label) && !/saved/.test(t.id)), shape);
});

test('SG-07, SF-30: the Filament tab has one heading, the drop-down with its light ratio and hint, and the two buttons with their hints', () => {
  const page = site.pageText('.', 'index.html').replace(/<!--[\s\S]*?-->/g, '');
  for (const shape of SHAPE_NAMES) assert.deepEqual(tabsFor('inputs', shape).find((t) => t.id === 'filament')?.parts, ['calibration']);
  const section = /<section id="calibration" class="block">([\s\S]*?)<\/section>/.exec(page)![1];
  const read = section.replace(/<option[\s\S]*?<\/option>/g, '').split(/<[^>]+>/).map((s) => s.trim()).filter(Boolean);
  assert.deepEqual(read, [
    'Filament',
    'Filament profile',
    'How much light a wall of each thickness lets through. Perceptual and Transmission use it, and so does the lit preview. The light ratio is how much more light the thinnest wall passes than the thickest. Measure your own filament with Calibrate a filament, below.',
    'Saved filament profiles',
    'See the ones you saved, rename them, back them up to a file or delete them, or load one from a file.',
    'Calibrate a filament',
    'Print a strip, photograph it against a white screen, and save the light it lets through as a filament profile.',
    'Both open in the middle of the page.',
  ]);
  assert.equal(section.match(/<h\d/g)?.length, 1);
  assert.match(section, /<span id="light-ratio" class="hint"><\/span>/);
  assert.match(section, /<select id="tone-profile" form="choices" autocomplete="off">/);
});

test('SG-07, SF-33: the page\'s script goes by the switch for color and reads the lists again when SF-20 says; the scroll bars follow the theme; the cards are at most 760 pixels wide', async () => {
  const [saved, main, css] = await Promise.all(['web/saved-filaments.ts', 'web/main.ts', 'web/style.css'].map(text));
  assert.ok(site.reachableModules('.').includes('build/web/saved-filaments.js'));
  assert.ok(saved.includes('section = new SavedSection(filaments);'), 'color is held back or on as the one switch says');
  assert.ok(!/confirm\(/.test(saved) && (main.match(/window\.confirm\(/g) ?? []).length === 1, 'the browser\'s own box asks only about replacing the job');
  // Nothing but the shared lists' own code reads or writes them.
  for (const file of site.reachableModules('.').map((f) => f.replace(/^build\//, '').replace(/\.js$/, '.ts'))) {
    if (/^src\/(?:tone-store|colour-store|saved-profiles)\.ts$/.test(file)) continue;
    assert.doesNotMatch(await text(file), /\b(?:load|save)(?:Colour)?Profiles\b|PROFILES_KEY|lithophun\.(?:colour)?profiles/, file);
  }
  // SF-20: at the opening, when the page comes back into view, and, in SavedFilaments, before each change.
  assert.ok(saved.includes('host.change(() => section.open());'));
  for (const needle of ["document.addEventListener('visibilitychange'", "if (document.visibilityState === 'visible') readAgain();", "window.addEventListener('focus', readAgain);", "window.addEventListener('pageshow'", 'const readAgain = () => changeFilaments(() => filaments.readAgain());']) assert.ok(main.includes(needle), needle);
  assert.match(css, /^#cal-body, #saved-body \{ color-scheme: light dark; \}$/m);
  assert.match(css, /^#cal-view, #saved-view \{ position: absolute; inset: 0;/m);
  assert.match(css, /^#centre\.covered > \.overlay \{ visibility: hidden; \}$/m);
  assert.match(css, /^\.cards \{ width: min\(100%, 760px\);/m);
  assert.match(css, /^\.strip \{ display: flex;[^}]*border: 3px solid #fff; \}$/m);
  assert.match(css, /^button\.link \{ padding: 0; border: 0;[^}]*color: var\(--accent\); text-decoration: underline; \}$/m);
});

test('SG-07, RC-01, SF-08: no text of the section, of its messages or of the calibration\'s names a rule, and the names a user gives are shown as they are', () => {
  const { filaments, section } = opened();
  const seen: string[] = [];
  const look = () => {
    const view = section.view('0.8', '3');
    seen.push(view.introduction, view.backups, ...view.groups.flatMap((g) => [g.title, g.text, ...g.cards.flatMap((c) => [c.facts, c.strip.says, ...c.strip.ends, ...c.buttons.flatMap((b) => [b.text, b.name])])]), ...section.said.map((s) => s.text));
  };
  look();
  for (const files of [[file('a.json', A)], [file('a.json', A), file('b.json', B), file('rising.json', RISING), file('x.json', '{}')], [file('c.json', colourProfileFileText(some.colour('C', 1)))]]) {
    section.load(files);
    look();
  }
  for (const asks of ['rename', 'delete'] as const) {
    section.ask('white', 'A', asks);
    look();
  }
  section.deleteIt();
  look();
  for (const t of [...seen, DELETE_QUESTION, calibrationSaid('white', 'A', true), calibrationSaid('colour', 'C', false)]) assert.doesNotMatch(t, RULE_ID, t);
  // RC-05.
  filaments.add(some.white('WR-31: white. C-05: thin', 7));
  section.use('WR-31: white. C-05: thin', false);
  assert.equal(said(section), '"WR-31: white. C-05: thin" is now in use.');
  assert.notEqual(plain(said(section)), said(section), 'a text that plain() would change');
});

// ---- SF-02: the middle of the page.

test('SF-02: the preview, the calibration and the section take turns: the one opened last is in front, and closing it brings back what was under it, scrolled as it was', async () => {
  const { showInMiddle, focusFirst } = (await import('../web/middle.js')) as typeof import('../web/middle.js');
  const elements = new Map<string, { hidden: boolean; scrollTop: number; covered: boolean; classList: { toggle(name: string, on: boolean): void } }>();
  const element = (id: string) => {
    if (!elements.has(id)) {
      const el = { hidden: id !== 'centre', scrollTop: 0, covered: false, classList: { toggle: (_: string, on: boolean) => void (el.covered = on) } };
      elements.set(id, el);
    }
    return elements.get(id)!;
  };
  const before = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const stand = { getElementById: element, activeElement: null as unknown };
  Object.defineProperty(globalThis, 'document', { value: stand, configurable: true });
  try {
    const front = () => {
      const views = (['cal-view', 'saved-view'] as const).filter((id) => !element(id).hidden);
      // While one is in front, the preview's buttons under it take no focus (its style goes by the class).
      assert.equal(element('centre').covered, views.length > 0);
      return views.join(' and ') || 'preview';
    };
    showInMiddle('cal-view', true);
    assert.equal(front(), 'cal-view');
    element('cal-body').scrollTop = 120;
    showInMiddle('saved-view', true);
    assert.equal(front(), 'saved-view');
    element('cal-body').scrollTop = 0; // as a browser may leave what it does not show
    element('saved-body').scrollTop = 50;
    showInMiddle('saved-view', false);
    assert.deepEqual([front(), element('cal-body').scrollTop], ['cal-view', 120]);
    showInMiddle('saved-view', true);
    assert.equal(element('saved-body').scrollTop, 0, 'opened again, it starts at its top');
    element('saved-body').scrollTop = 70;
    showInMiddle('cal-view', true); // it is open underneath: it comes to the front, and the section waits under it
    assert.deepEqual([front(), element('cal-body').scrollTop], ['cal-view', 120]);
    showInMiddle('cal-view', false);
    assert.deepEqual([front(), element('saved-body').scrollTop], ['saved-view', 70]);
    showInMiddle('saved-view', true);
    assert.deepEqual([front(), element('saved-body').scrollTop], ['saved-view', 70], 'its button again: it stays as it is');
    showInMiddle('saved-view', false);
    assert.equal(front(), 'preview');
    // The focus goes to the first button that can take it.
    const button = (shown: boolean) => ({ focus() { if (shown) stand.activeElement = this; } }) as unknown as HTMLElement;
    const [hidden, shown, also] = [button(false), button(true), button(true)];
    focusFirst(hidden, shown, also);
    assert.equal(stand.activeElement, shown);
  } finally {
    if (before) Object.defineProperty(globalThis, 'document', before);
    else delete (globalThis as { document?: unknown }).document;
  }
});

test('SF-34: lists saved before open as they are, and what the page remembers keeps its keys', () => {
  const store = new Storage();
  store.items.set('lithophun.profiles.v1', JSON.stringify([some.white('A', 1), { name: 'From before', points: [[0.4, 0.8], [0.8, 0.6]] }, { name: 'Rising', points: [[0.4, 0.5], [0.8, 0.6]] }, 3]));
  store.items.set('lithophun.colourprofiles.v1', JSON.stringify([some.colour('C', 1)]));
  store.items.set('lithophun.colourslots.v1', JSON.stringify([{ kind: 'saved', name: 'C' }, { kind: 'saved', name: 'gone' }, { kind: 'picked', hex: '#f3ed6d' }]));
  store.items.set('lithophun.tone.v1', JSON.stringify({ ...TONE_FIELD_DEFAULTS, profile: 'From before' }));
  const was = [...store.items];
  const page = new SavedFilaments(store);
  assert.deepEqual([names(page.whites.profiles), names(page.colours.profiles), page.used], [['A', 'From before'], ['C'], 'From before']);
  assert.deepEqual(page.slots, [{ kind: 'saved', name: 'C' }, { kind: 'builtin', colour: 'magenta' }, { kind: 'picked', hex: BUILTIN_HEX.yellow }]);
  assert.deepEqual([...store.items], was, 'opening writes nothing');
  assert.deepEqual([PROFILES_KEY, COLOUR_PROFILES_KEY, COLOUR_SLOTS_KEY, TONE_KEY], ['lithophun.profiles.v1', 'lithophun.colourprofiles.v1', 'lithophun.colourslots.v1', 'lithophun.tone.v1']);
});
