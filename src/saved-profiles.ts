// The saved filament profiles, the white ones (FC-41) and the color panel's
// (CO-63), and which of them this page uses. All tabs and windows that have
// the site open in one browser share the two lists (SF-20). Each page has a
// copy of them: it reads the browser's again before it changes anything, and
// then changes only the profile it is about, so that no tab undoes what
// another saved, renamed or deleted. What the page uses follows its profile
// when another tab gives it a new name. A white profile keeps the photo it was
// measured from with it (LB-13), which the job never takes. Kept free of the
// page, as tone-store.ts and colour-store.ts are, so that the tests run what it
// runs.

import type { ColourProfileSpec, SlotSpec } from './colour.js';
import { COLOUR_PROFILES_KEY, colourProfilesFrom, DEFAULT_SLOT_CHOICES, loadSlotChoices, saveSlotChoices, slotSpecOf, type SlotChoice } from './colour-store.js';
import { GENERIC_WHITE, type ProfilePhoto, type ProfileSpec, type StoredProfileSpec } from './profile.js';
import { placeProfiles, type Project } from './project.js';
import { loadTone, PROFILES_KEY, profilesFrom, readValue, saveTone, uniqueName, writeValue, type KeyValueStore, type SavedWhite } from './tone-store.js';

export type SavedProfile = SavedWhite | ColourProfileSpec;
/** The two lists: the white profiles, and the color panel's. */
export type ProfileKind = 'white' | 'colour';

/** A profile's points, as one text: what it is, whatever its name and its date. */
export function pointsOf(p: SavedProfile): string {
  return JSON.stringify(p.kind === 'stored' ? p.points : [p.channels.R, p.channels.G, p.channels.B]);
}

/** PJ-15: the same name and the same points. */
const same = (p: SavedProfile, q: SavedProfile): boolean => p.name === q.name && pointsOf(p) === pointsOf(q);

/** What became of the profiles of a list when the page read it again (SF-20). */
export interface Reading {
  /** The name that a profile the list had goes by now: its own, or the one another tab gave it; null if it was deleted. */
  nameOf(name: string): string | null;
  /** For a profile this page uses: the same, or if it was deleted the name of another saved one with the same points. */
  inPlaceOf(name: string): string | null;
}

/**
 * SF-20: a profile that is no longer in the list was renamed in another tab if
 * its points have come up under a name the list did not have for them;
 * otherwise it was deleted.
 */
function reading<T extends SavedProfile>(before: readonly T[], after: readonly T[]): Reading {
  const names = new Map<string, string | null>();
  const added = after.filter((q) => !before.some((p) => same(p, q)));
  for (const p of before) {
    if (after.some((q) => same(p, q))) names.set(p.name, p.name);
    else {
      const at = added.findIndex((q) => pointsOf(p) === pointsOf(q));
      names.set(p.name, at < 0 ? null : added.splice(at, 1)[0].name);
    }
  }
  return {
    nameOf: (name) => names.get(name) ?? null,
    inPlaceOf(name) {
      const p = before.find((q) => q.name === name);
      return names.get(name) ?? (p && after.find((q) => pointsOf(p) === pointsOf(q))?.name) ?? null;
    },
  };
}

/** A change of this page's that the browser has not taken yet (SF-22). */
interface Untaken<T> {
  /** The profile as the browser holds it; null for one this page added. */
  held: T | null;
  /** The profile as this page has it; null for one it deleted. */
  now: T | null;
}

/** LB-13, LB-14: what a list needs to know of the photos its profiles keep. */
export interface Photos<T> {
  /** The profile's photo, as its address; undefined for none. */
  of(p: T): string | undefined;
  /** The profile without its photo and its corners. */
  without(p: T): T;
}

/** One of the two lists, as this page has it. */
export class SavedList<T extends SavedProfile> {
  private list: readonly T[] = [];
  private untaken: Untaken<T>[] = [];
  /** SF-22: whether the browser holds the list as this page has it. */
  private taken = true;
  /** Whether the browser's storage could be read the last time. */
  private readable = false;

  /** `from` gives the valid profiles in a stored list; `photos`, for a list whose profiles keep photos (LB-13). */
  constructor(
    private readonly store: KeyValueStore | null,
    private readonly key: string,
    private readonly from: (saved: unknown) => T[],
    private readonly photos: Photos<T> | null = null,
  ) {
    this.readAgain();
  }

  /** The profiles, in the order they were saved. */
  get profiles(): readonly T[] {
    return this.list;
  }

  /** SF-22: whether the browser is keeping the list as this page has it. */
  get kept(): boolean {
    return this.taken;
  }

  find(name: string): T | undefined {
    return this.list.find((p) => p.name === name);
  }

  /**
   * SF-20: takes the list as the browser holds it now, and puts into it what
   * the browser has not taken of this page's own changes. SF-21: if the
   * browser holds no list at all, this page's is stored again; if its storage
   * cannot be read, the page keeps the list it has.
   */
  readAgain(): Reading {
    const before = this.list;
    let saved: unknown;
    try {
      saved = readValue(this.store, this.key);
      this.readable = true;
    } catch {
      this.readable = false;
      return reading(before, before);
    }
    if (Array.isArray(saved)) this.putInto(this.from(saved));
    else this.untaken = before.map((now) => ({ held: null, now }));
    this.hand();
    return reading(before, this.list);
  }

  // The changes below are made to a list that has just been read again: SavedFilaments does both.

  /** FC-41: adds a profile at the end, under a name not yet in use; returns the name. */
  add(profile: T): string {
    const now = { ...profile, name: uniqueName(profile.name, this.names()) };
    this.list = [...this.list, now];
    this.untaken.push({ held: null, now });
    this.hand();
    return now.name;
  }

  /** SF-13, PJ-15: adds a profile, unless one with its name and its points is there already. */
  addOnce(profile: T): { name: string; added: boolean } {
    const there = this.list.find((p) => same(p, profile));
    return there ? { name: there.name, added: false } : { name: this.add(profile), added: true };
  }

  /** SF-11: gives a profile another name, with a number added if another profile has it. It keeps its place, its date and its points. */
  rename(name: string, to: string): string {
    const profile = this.find(name)!;
    const now = { ...profile, name: uniqueName(to, this.names().filter((n) => n !== name)) };
    this.replace(profile, now);
    return now.name;
  }

  remove(name: string): void {
    this.replace(this.find(name)!, null);
  }

  /** Changes a profile, keeping its place: SF-20 counts it as a change to that profile only. LB-16: a photo it takes; LB-25: the parts it keeps. */
  update(name: string, change: (p: T) => T): void {
    const profile = this.find(name)!;
    this.replace(profile, change(profile));
  }

  /**
   * LB-29 (f): changes a profile only if the browser takes the list with the change in it, so that otherwise nothing
   * changes. True if it did. The list has just been read again, with this page's untaken changes in it, and the
   * browser then holds them all.
   */
  updateIfTaken(name: string, change: (p: T) => T): boolean {
    const profile = this.find(name);
    if (!profile || !this.readable) return false;
    const now = change(profile);
    const list = this.list.map((p) => (p === profile ? now : p));
    if (!writeValue(this.store, this.key, list)) return false;
    this.list = list;
    this.untaken = [];
    this.taken = true;
    return true;
  }

  private names(): string[] {
    return this.list.map((p) => p.name);
  }

  private replace(profile: T, now: T | null): void {
    this.list = this.list.flatMap((p) => (p !== profile ? [p] : now ? [now] : []));
    const earlier = this.untaken.find((change) => change.now === profile);
    if (!earlier) this.untaken.push({ held: profile, now });
    else if (earlier.held || now) earlier.now = now;
    else this.untaken = this.untaken.filter((change) => change !== earlier); // added and deleted before the browser took it
    this.hand();
  }

  /** The browser's list with this page's untaken changes in it. One whose profile another tab has renamed or deleted since gives way to that. */
  private putInto(saved: T[]): void {
    const list = [...saved];
    this.untaken = this.untaken.filter((change) => {
      const at = list.findIndex((p) => change.held !== null && same(p, change.held));
      if (change.held !== null && at < 0) return false;
      if (change.now === null) {
        list.splice(at, 1);
        return true;
      }
      if (change.held === null && list.some((p) => same(p, change.now!))) return false; // saved in another tab too
      change.now = { ...change.now, name: uniqueName(change.now.name, list.filter((_, k) => k !== at).map((p) => p.name)) };
      if (at < 0) list.push(change.now);
      else list[at] = change.now;
      return true;
    });
    this.list = list;
  }

  /**
   * Hands the browser what it has not taken. SF-22: if it does not take it, or its storage cannot be read, the page
   * goes on with the list it has, and tries again at each reading. LB-14: a list that the browser takes only without
   * the photos that this page's changes bring is kept without them.
   */
  private hand(): void {
    this.taken = this.untaken.length === 0 || (this.readable && (writeValue(this.store, this.key, this.list) || this.withoutNewPhotos()));
    if (this.taken) this.untaken = [];
  }

  /** LB-14: hands the browser the list without the photos that this page's untaken changes bring; true if it takes it, and the profiles then go on without them. */
  private withoutNewPhotos(): boolean {
    const photos = this.photos;
    if (!photos) return false;
    const lighter = new Map<T, T>();
    for (const { held, now } of this.untaken) {
      const photo = now && photos.of(now);
      if (photo !== undefined && photo !== null && (!held || photos.of(held) !== photo)) lighter.set(now!, photos.without(now!));
    }
    if (lighter.size === 0) return false;
    const list = this.list.map((p) => lighter.get(p) ?? p);
    if (!writeValue(this.store, this.key, list)) return false;
    this.list = list;
    return true;
  }
}

/**
 * SF-11, SF-14, SF-15, LB-27: the one saved profile that is being renamed, asks about deleting, shows the form of
 * Submit to library (LB-22), what became of the file it made (LB-26, LB-64), or that it needs its photo first (LB-21).
 */
export interface Editing {
  kind: ProfileKind;
  name: string;
  /** The name it had when the box or the question opened. */
  before: string;
  asks: 'rename' | 'delete' | 'submit' | 'sent' | 'photo';
  /**
   * LB-26, LB-64: the submission file made, the name in the library it carries, and what became of it: made for the
   * visitor to send by email, sent to the library now or before, or saved because the library could not take it.
   */
  sent?: { file: string; name: string; how: 'made' | 'sent' | 'already' | 'saved' };
  /** LB-64: while the form waits for the library's answer, the file it sent. */
  sending?: Sending;
}

/** LB-64: a submission file on its way to the library: its name, the name in the library it carries, and its text. */
export interface Sending {
  file: string;
  name: string;
  text: string;
}

/** C-10: a saved white profile as the job takes it: its name, its points and its date, without its photo (LB-52). */
export function bare(p: StoredProfileSpec): StoredProfileSpec {
  return p.measured === undefined ? { kind: 'stored', name: p.name, points: p.points } : { kind: 'stored', name: p.name, points: p.points, measured: p.measured };
}

/** LB-13: the photos of the white list. */
const WHITE_PHOTOS: Photos<SavedWhite> = {
  of: (p) => p.photo,
  without: ({ photo: _photo, corners: _corners, ...p }) => p,
};

/** CO-06: a filament of the color panel, 0 to 2, with a saved profile; or with the built-in color it started with. */
const slotWith = (name: string | null, k: number): SlotChoice => (name === null ? { ...DEFAULT_SLOT_CHOICES[k] } : { kind: 'saved', name });

/** The saved profiles and what this page does with them. */
export class SavedFilaments {
  readonly whites: SavedList<SavedWhite>;
  readonly colours: SavedList<ColourProfileSpec>;
  private inUse: string | null = null;
  private slotChoices: readonly SlotChoice[];
  /** SF-20: the one being renamed or deleted follows its profile, as the ones in use do. */
  editing: Editing | null = null;

  /** Opens with the profile in use (FC-03) and the color panel's filaments as the browser remembers them, where they are still saved. */
  constructor(private readonly store: KeyValueStore | null) {
    this.whites = new SavedList(store, PROFILES_KEY, profilesFrom, WHITE_PHOTOS);
    this.colours = new SavedList(store, COLOUR_PROFILES_KEY, colourProfilesFrom);
    this.use(loadTone(store).profile);
    this.slotChoices = loadSlotChoices(store).map((c, k) => (c.kind === 'saved' && !this.colours.find(c.name) ? slotWith(null, k) : c));
  }

  /** C-10: the name of the saved white profile in use, or null for the generic white. */
  get used(): string | null {
    return this.inUse;
  }

  /** CO-06: the color panel's three filaments. */
  get slots(): readonly SlotChoice[] {
    return this.slotChoices;
  }

  /** C-10: the white profile in use, for the job: without its photo (LB-52). */
  white(): ProfileSpec {
    const p = this.inUse === null ? undefined : this.whites.find(this.inUse);
    return p ? bare(p) : GENERIC_WHITE;
  }

  /** CO-06: the color panel's three filaments, for the job. */
  slotSpecs(): SlotSpec[] {
    return this.slotChoices.map((c, k) => slotSpecOf(c, this.colours.profiles, k));
  }

  /** The color panel's filaments, 1 to 3, that a saved color profile is chosen for. */
  filamentsWith(name: string): number[] {
    return this.slotChoices.flatMap((c, k) => (c.kind === 'saved' && c.name === name ? [k + 1] : []));
  }

  /** Chooses the white profile: a saved one, or the generic white. */
  use(name: string | null): void {
    this.inUse = name !== null && this.whites.find(name) ? name : null;
  }

  chooseSlot(k: number, choice: SlotChoice): void {
    this.setSlots(this.slotChoices.map((c, j) => (j === k ? choice : c)));
  }

  /**
   * SF-20: reads both lists again. What this page uses follows its profile to
   * a new name; if it was deleted, the generic white or the filament's
   * built-in color takes its place (SF-14).
   */
  readAgain(): Record<ProfileKind, Reading> {
    const now = { white: this.whites.readAgain(), colour: this.colours.readAgain() };
    if (this.inUse !== null) this.inUse = now.white.inPlaceOf(this.inUse);
    this.setSlots(this.slotChoices.map((c, k) => (c.kind === 'saved' ? slotWith(now.colour.inPlaceOf(c.name), k) : c)));
    if (this.editing) {
      const name = now[this.editing.kind].nameOf(this.editing.name);
      this.editing = name === null ? null : { ...this.editing, name };
    }
    return now;
  }

  /** FC-41, CO-63: saves a profile, under a name not yet in use; returns the name. */
  add(profile: SavedProfile): string {
    this.readAgain();
    return profile.kind === 'stored' ? this.whites.add(profile) : this.colours.add(profile);
  }

  /**
   * SF-13: saves a profile from a file, unless it is saved already. LB-16: a white profile saved without a photo
   * takes the file's; `photo` then says whether it kept it (LB-14).
   */
  load(profile: SavedProfile): { name: string; added: boolean; photo?: boolean } {
    this.readAgain();
    if (profile.kind !== 'stored') return this.colours.addOnce(profile);
    const there = this.whites.profiles.find((p) => same(p, profile));
    if (!there || there.photo !== undefined || profile.photo === undefined) return this.whites.addOnce(profile);
    const { photo, corners } = profile as ProfilePhoto;
    this.whites.update(there.name, (p) => ({ ...p, photo, corners }));
    return { name: there.name, added: false, photo: this.whites.find(there.name)?.photo !== undefined };
  }

  /**
   * LB-29 (a): a white profile that a photo is being added to, found as SF-20 finds a profile in use: by its name and
   * its points, or else by its points, since another tab renamed it. Its name now, or null if it is no longer saved.
   */
  named(target: { name: string; points: readonly (readonly [number, number])[] }): string | null {
    this.readAgain();
    const points = JSON.stringify(target.points);
    const p = this.whites.profiles.find((q) => q.name === target.name && pointsOf(q) === points) ?? this.whites.profiles.find((q) => pointsOf(q) === points);
    return p ? p.name : null;
  }

  /**
   * LB-29: the saved white profile, found as `named` finds it, takes the copy of its photo and its corners (LB-13), and
   * keeps its name, date and points. Returns its name, null if it is no longer saved (a), and whether it took the
   * photo: not if the browser does not take the list with the photo in it (f), and nothing changes then.
   */
  addPhoto(target: { name: string; points: readonly (readonly [number, number])[] }, kept: ProfilePhoto): { name: string | null; added: boolean } {
    const name = this.named(target);
    if (name === null) return { name, added: false };
    return { name, added: this.whites.updateIfTaken(name, (p) => ({ ...p, photo: kept.photo, corners: kept.corners.map(([x, y]): [number, number] => [x, y]) })) };
  }

  /** LB-25: the profile keeps the six parts it was last submitted with, for the next time. */
  keepParts(name: string, parts: string[]): void {
    const now = this.readAgain().white.nameOf(name);
    if (now !== null) this.whites.update(now, (p) => ({ ...p, parts: [...parts] }));
  }

  /**
   * LB-33: uses the saved white profile that has a library entry's points; if there is none, it saves a copy of the
   * entry first, with its name, date and points and no photo, under a name not yet in use (FC-41). Returns the name in
   * use, and whether it was saved now.
   */
  useEntry(entry: StoredProfileSpec): { name: string; saved: boolean } {
    this.readAgain();
    const there = this.whites.profiles.find((p) => pointsOf(p) === pointsOf(entry));
    const name = there ? there.name : this.whites.add(bare(entry));
    this.use(name);
    return { name, saved: !there };
  }

  /** SF-11: renames a saved profile. Returns its name before and after, or null if another tab has deleted it. */
  rename(kind: ProfileKind, name: string, to: string): { from: string; to: string } | null {
    const from = this.readAgain()[kind].nameOf(name);
    if (from === null) return null;
    const given = this.listOf(kind).rename(from, to);
    if (given !== from) this.followName(kind, from, given);
    return { from, to: given };
  }

  /**
   * SF-14: deletes a saved profile. Returns its name, and what went back to a
   * built-in profile with it: the white in use, and the color panel's filaments.
   */
  remove(kind: ProfileKind, name: string): { name: string; white: boolean; filaments: number[] } {
    const used = kind === 'white' && this.inUse === name;
    const filaments = kind === 'colour' ? this.filamentsWith(name) : [];
    const now = this.readAgain()[kind].nameOf(name);
    if (now !== null) {
      this.listOf(kind).remove(now);
      this.followName(kind, now, null);
    }
    return { name: now ?? name, white: used && this.inUse === null, filaments: filaments.filter((n) => this.slotChoices[n - 1].kind === 'builtin') };
  }

  /** PJ-11, PJ-15: saves the profiles of a project that is being opened, where they are not saved yet, and uses what it uses. Returns the names of those saved. */
  place(project: Project): string[] {
    this.readAgain();
    const placed = placeProfiles(project, this.whites.profiles, this.colours.profiles, this.slotChoices);
    for (const p of placed.profiles.slice(this.whites.profiles.length)) this.whites.add(p);
    for (const p of placed.colourProfiles.slice(this.colours.profiles.length)) this.colours.add(p);
    this.use(placed.white);
    this.setSlots(placed.slots);
    return placed.added;
  }

  private listOf(kind: ProfileKind): SavedList<StoredProfileSpec> | SavedList<ColourProfileSpec> {
    return kind === 'white' ? this.whites : this.colours;
  }

  private setSlots(slots: readonly SlotChoice[]): void {
    if (JSON.stringify(slots) === JSON.stringify(this.slotChoices)) return;
    this.slotChoices = slots;
    saveSlotChoices(this.store, slots);
  }

  /**
   * SF-11, SF-14: wherever a profile is in use it stays so under its new name,
   * or gives way once it is deleted: on this page, and in what the browser
   * remembers for a page opened later (FC-03, PS-02), which another tab may
   * have chosen.
   */
  private followName(kind: ProfileKind, from: string, to: string | null): void {
    if (kind === 'white') {
      if (this.inUse === from) this.inUse = to;
      const tone = loadTone(this.store);
      if (tone.profile === from) saveTone(this.store, { ...tone, profile: to });
      return;
    }
    const follow = (slots: readonly SlotChoice[]) => slots.map((c, k) => (c.kind === 'saved' && c.name === from ? slotWith(to, k) : c));
    this.slotChoices = follow(this.slotChoices);
    const stored = loadSlotChoices(this.store);
    if (stored.some((c) => c.kind === 'saved' && c.name === from)) saveSlotChoices(this.store, follow(stored));
  }
}
