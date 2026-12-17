// What the section "Saved filament profiles" shows and says (SF-03 to SF-16):
// its introduction, its groups of cards, each card's facts, strip and
// buttons, and the message of what was done; a saved white profile's form for
// Submit to library, with what became of the file it made (LB-20 to LB-27,
// LB-64), and the library's group (LB-30 to LB-35).
// With it, the calibration's message after Save profile (SF-32, LB-14, LB-15).
// web/saved-filaments.ts puts this on the page and hands it the clicks; the
// lists themselves are saved-profiles.ts, the library's rules library.ts.

import { addedText, inLibraryText, isPhoto, needsPhotoText, notUsed, notUsedHere } from './add-photo.js';
import { colourProfileFileText, curveT, hexOf, parseColourProfileFile, slotProfile, type ColourProfileSpec } from './colour.js';
import { COLOR_HELD_BACK, colorPanelSoon } from './held-back.js';
import { LIBRARY_SERVER } from './library-server.js';
import { plain } from './page-text.js';
import { list } from './print-guide.js';
import {
  checkParts,
  emailAddress,
  entryFileText,
  libraryHasSaid,
  libraryHasText,
  madeSaid,
  notTakenSaid,
  notTakenText,
  profileFileName,
  readProfileFile,
  sentText,
  submissionFileName,
  type LibraryEntry,
} from './library.js';
import { GENERIC_WHITE, lightRatio, lightRatioText, profileFileText, profileFrom, type ProfileSpec, type StoredProfileSpec } from './profile.js';
import { Refusal } from './refusal.js';
import { pointsOf, type Editing, type ProfileKind, type SavedFilaments, type SavedProfile, type Sending } from './saved-profiles.js';
import type { SavedWhite } from './tone-store.js';
import type { ToneCurve } from './photo.js';
import { CURVE_NAMES } from './default-curve.js';

// ---- SF-06: the strip.

export interface Strip {
  /** The colors of its 12 cells, from the left. */
  cells: string[];
  /** The thicknesses under its two ends. */
  ends: readonly [string, string];
  /** Its text alternative. */
  says: string;
}

const CELLS = Array.from({ length: 12 }, (_, k) => k + 1);

/** A white profile's strip: cell n is the gray of the light through 0.4 · n mm. */
export function whiteStrip(spec: ProfileSpec): Strip {
  const profile = profileFrom(spec);
  const light = (n: number) => Math.min(1, profile.T(0.4 * n));
  const share = (n: number) => {
    const percent = Math.round(100 * light(n));
    return percent === 0 ? 'under 1%' : `${percent}%`;
  };
  return {
    cells: CELLS.map((n) => hexOf([light(n), light(n), light(n)])),
    ends: ['0.4 mm', '4.8 mm'],
    says: `Light through 0.4 mm ${share(1)}, 2.4 mm ${share(6)}, 4.8 mm ${share(12)}`,
  };
}

/** A color profile's strip: cell n is the color of the light through 0.08 · n mm, so the fifth is the one through 0.4 mm. */
export function colourStrip(spec: ColourProfileSpec): Strip {
  const { channels } = slotProfile(spec);
  const cells = CELLS.map((n) => hexOf(channels.map((curve) => curveT(curve, 0.08 * n))));
  return { cells, ends: ['0.08 mm', '0.96 mm'], says: `Color through 0.4 mm ${cells[4]}` };
}

// ---- SF-05: the facts.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Measured December 6, 2026." for a profile's date. It is a day, not a moment, so no time zone moves it. Empty for none, or one that is no date. */
export function measured(date: string | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '');
  if (!m || !MONTHS[Number(m[2]) - 1] || Number(m[3]) < 1 || Number(m[3]) > 31) return '';
  return `Measured ${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}.`;
}

const sentences = (...all: string[]): string => all.filter(Boolean).join(' ');

/** Which of the color panel's filaments, 1 to 3, use a color profile. */
const inUseAs = (filaments: readonly number[]): string =>
  filaments.length === 0 ? '' : `In use as filament${filaments.length === 1 ? '' : 's'} ${list(filaments.map(String))}.`;

/** LB-15: the end of the facts of a saved white profile that keeps its photo. */
const PHOTO_KEPT = 'Photo kept.';

/** LB-32: a library entry's facts: its parts, its date and its light ratio over t_min to t_max. */
export function libraryFacts(entry: LibraryEntry, tMin: number, tMax: number): string {
  const l = entry.library;
  return sentences(
    `${l.manufacturer} ${l.materialType}, ${l.materialName}. Printer ${l.printer}, ${l.temperatureC} °C, ${l.nozzleMm} mm nozzle.`,
    measured(entry.profile.measured),
    `Light ratio ${lightRatioText(lightRatio(profileFrom(entry.profile), tMin, tMax))}.`,
  );
}

// ---- SF-03, SF-04, SF-07: the section as it stands.

export type CardButton = 'use' | 'rename' | 'file' | 'submit' | 'delete' | 'save-name' | 'cancel' | 'delete-it' | 'keep' | 'make' | 'send' | 'done' | 'photo' | 'add-photo';

export interface ButtonView {
  does: CardButton;
  text: string;
  /** Its accessible name, which ends in the profile's name. */
  name: string;
  /** SF-10: whether it looks pressed; left out for a button that is never pressed. */
  pressed?: boolean;
}

export interface CardView {
  /** Stays as it is when the profile is renamed. */
  key: string;
  kind: ProfileKind | 'generic' | 'library';
  name: string;
  facts: string;
  strip: Strip;
  asks: Editing['asks'] | null;
  buttons: ButtonView[];
  /** LB-22: while the form shows, the parts its boxes start with. */
  parts?: string[];
  /** LB-26, LB-64: once the file is made, what the card says, and the address of Write the email where the visitor sends it. */
  sent?: { text: string; email?: string };
  /** LB-64: while the form waits for the library's answer, with its boxes, check box and buttons disabled. */
  sending?: boolean;
  /** LB-21: for a profile without its photo, what the card says in place of its buttons, the last as a hint. */
  needs?: [string, string, string];
  /** LB-34: a library card's photo, while it is shown: loading, shown, or not loaded. */
  photo?: PhotoState;
}

/** LB-34: a library card's photo, from Show photo until Hide photo. */
export type PhotoState = 'loading' | 'shown' | 'failed';

/** LB-30: the library, from the first time the section opens. */
export type LibraryState = { state: 'loading' } | { state: 'failed' } | { state: 'loaded'; entries: LibraryEntry[] };

export interface GroupView {
  id: 'white' | 'colour' | 'builtin' | 'library';
  title: string;
  /** What it says ahead of its cards, if anything. */
  text: string;
  cards: CardView[];
}

export interface SectionView {
  introduction: string;
  /** In their order; the hint on backups stands before the last, Built in. */
  groups: GroupView[];
  /** The hint on backups; empty while nothing is saved. */
  backups: string;
}

const GENERIC_NAME = 'Generic white';
/** FC-05, SF-10: after a Use, while the curve is still Linear (DC-06). */
const LINEAR_NOTE = ' The tone curve is Linear, so this changes only the lit preview.';
const NO_WHITE = 'Nothing saved yet. Calibrate a filament to measure your own, or load a profile file.';
const COLOR_GROUP = 'For the color panel. Choose them on its Filaments tab.';
const NO_COLOR = 'Nothing saved yet. Calibrate a filament with the color strip, save a picked color on the Filaments tab, or load a profile file.';
const BACKUPS =
  "These profiles are kept in this browser, on this device only. Clearing the browser's data deletes them, and Safari can delete them after a week without a visit, so save each one to a file as a backup.";
/** SF-22. */
const NOT_KEPT = 'This browser is not keeping these profiles, because its storage is blocked or full. They are gone once this page closes, so save each one to a file now.';
/** SF-14: the question on a card that asks about deleting. */
export const DELETE_QUESTION = 'Delete this profile? Unless you saved its file, it cannot be brought back.';

/** LB-30: the library group's own words, and what follows them while it loads, if it cannot be loaded, and with no entry. */
const LIBRARY = 'Profiles that people measured and sent in, each checked by hand before it was added. Use one to save a copy in this browser and use it.';
const LIBRARY_LOADING = 'Loading the library…';
const LIBRARY_FAILED = 'The library could not be loaded. Close this section and open it again to try once more.';
const LIBRARY_EMPTY = 'Nothing here yet. Calibrate a filament, then send it with Submit to library.';
/** LB-34: what a library card says while its photo loads, and if it cannot be loaded. */
export const PHOTO_LOADING = 'Loading the photo…';
export const PHOTO_FAILED = 'The photo could not be loaded.';

const BUTTON_TEXT: Record<CardButton, string> = {
  use: 'Use', rename: 'Rename', file: 'Save file', submit: 'Submit to library', delete: 'Delete', 'save-name': 'Save name', cancel: 'Cancel',
  'delete-it': 'Delete', keep: 'Keep', make: 'Make submission file', send: 'Send to the library', done: 'Done', photo: 'Show photo', 'add-photo': 'Add photo',
};

/** `send`: LB-22, LB-69: whether the form's first button is Send to the library, or Make submission file. */
function buttonsOf(kind: CardView['kind'], name: string, asks: CardView['asks'], inUse: boolean, photo: PhotoState | null = null, send = false): ButtonView[] {
  const does: CardButton[] =
    asks === 'rename' ? ['save-name', 'cancel']
    : asks === 'delete' ? ['delete-it', 'keep']
    : asks === 'submit' ? [send ? 'send' : 'make', 'cancel']
    : asks === 'sent' ? ['done']
    : asks === 'photo' ? ['add-photo', 'cancel']
    : kind === 'generic' ? ['use']
    : kind === 'white' ? ['use', 'rename', 'file', 'submit', 'delete']
    : kind === 'library' ? ['use', 'photo', 'file']
    : ['rename', 'file', 'delete'];
  return does.map((d) => {
    const text = d === 'use' && inUse ? 'In use' : d === 'photo' && photo !== null ? 'Hide photo' : BUTTON_TEXT[d];
    return { does: d, text, name: `${text} ${name}`, ...(d === 'use' ? { pressed: inUse } : {}) };
  });
}

// ---- SF-08: the messages.

/** A part of the message under the title. A refusal has a refusal's color. */
export interface Said {
  text: string;
  bad: boolean;
}

/** A file the user chose: its name, and its bytes or why the browser could not read them. */
export type ChosenFile = { name: string; bytes: Uint8Array } | { name: string; error: unknown };

/** FC-42, CO-63: the profile in a profile file, white or color, with its photo (LB-16). Refuses, giving the reason, what FC-43, LB-16 or CO-63 refuses. */
function profileIn(file: ChosenFile): SavedProfile {
  if ('error' in file) throw file.error;
  const text = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes);
  return parseColourProfileFile(text) ?? readProfileFile(text);
}

/** Why a file's profile was not added. RC-02, RC-05: the reason without its rule's ID, the file's name as it is. */
const notAdded = (file: string, error: unknown): string =>
  error instanceof Refusal ? `${file} was not added. ${plain(error.message)}.` : `${file} could not be read: ${String(error)}`;

/** SF-14: the color panel's filaments, 1 to 3, whose profile was deleted. */
const backToBuiltIn = (filaments: readonly number[]): string =>
  filaments.length === 0 ? ''
  : filaments.length === 1 ? `Filament ${filaments[0]} is back to its built-in color.`
  : `Filaments ${list(filaments.map(String))} are back to their built-in colors.`;

const CHOOSE_COLOR = "Choose it on the color panel's Filaments tab.";
const NOT_KEEPING =
  'but this browser is not keeping it, because its storage is blocked or full. Save its file under Saved filament profiles before this page closes.';

/**
 * SF-32: what the calibration says after Save profile. `kept`: whether the browser keeps the list it was saved in
 * (SF-22). `photo`, for a white profile saved with its photo: whether the list kept the photo (LB-15), or the browser
 * took the list only without it (LB-14).
 */
export function calibrationSaid(kind: ProfileKind, name: string, kept: boolean, photo?: 'kept' | 'dropped'): string {
  if (kind === 'white' && !kept) return `"${name}" is now in use, ${NOT_KEEPING}`;
  if (kind === 'white' && photo === 'kept') return `Saved as "${name}", with its photo, and now in use. Find it under Saved filament profiles.`;
  if (kind === 'white' && photo === 'dropped') {
    return `Saved as "${name}", and now in use, but without its photo, because this browser's storage is full. To keep the photo, delete profiles you no longer need, after saving their files, and calibrate again.`;
  }
  if (kind === 'white') return `Saved as "${name}", and now in use. Find it under Saved filament profiles.`;
  return kept
    ? `Saved as the color profile "${name}". ${CHOOSE_COLOR} Find it under Saved filament profiles.`
    : `The color profile "${name}" can be chosen on the color panel's Filaments tab, ${NOT_KEEPING}`;
}

// ---- The section.

/**
 * FC-41, SF-32, LB-14, LB-15: the calibration's Save profile: the measured white profile is saved, with its photo
 * where it has one, and is then the one in use. Returns what the calibration says: whether the browser keeps the list,
 * and whether it kept the photo or took the list only without it.
 */
export function saveMeasured(filaments: SavedFilaments, profile: SavedWhite): string {
  const name = filaments.add(profile);
  filaments.use(name);
  const photo = profile.photo === undefined ? undefined : filaments.whites.find(name)?.photo === undefined ? 'dropped' : 'kept';
  return calibrationSaid('white', name, filaments.whites.kept, photo);
}

/** LB-26, LB-64: what the card says once the file is made, and Write the email's address where the visitor sends the file. */
function sentView({ file, name, how }: NonNullable<Editing['sent']>): NonNullable<CardView['sent']> {
  if (how === 'sent' || how === 'already') return { text: libraryHasText(name, how === 'already') };
  return { text: how === 'made' ? sentText(file, name) : notTakenText(file, name), email: emailAddress(file, name) };
}

export class SavedSection {
  /** SF-08: the line under the title, in its parts. Every message is a new list, so that a repeated one is heard again. */
  said: readonly Said[] = [];
  /** LB-30: the library, once the section has opened. */
  library: LibraryState = { state: 'loading' };
  /** LB-34: the library cards whose photo is shown, by their name. */
  private readonly photos = new Map<string, PhotoState>();
  /** DC-06: the message that the last Use gave, without a sentence on the tone curve, until the page says what the curve did. */
  private used: string | null = null;

  /**
   * `heldBack`: whether color is held back (WR-85); `server`: where Send to the library sends a submission file, or
   * null where the form has Make submission file instead (LB-64, LB-69); each unless a test asks for another.
   */
  constructor(
    readonly filaments: SavedFilaments,
    private readonly heldBack: boolean = COLOR_HELD_BACK,
    readonly server: string | null = LIBRARY_SERVER,
  ) {}

  /** SF-03 to SF-07: everything the section shows, with t_min and t_max as their boxes hold them. */
  view(tMin: string, tMax: string): SectionView {
    const { whites, colours, used, editing } = this.filaments;
    const number = (text: string) => (text.trim() === '' ? NaN : Number(text));
    const ratio = (p: ProfileSpec) => `Light ratio ${lightRatioText(lightRatio(profileFrom(p), number(tMin), number(tMax)))}.`;
    const seen = new Map<string, number>();
    const card = (kind: ProfileKind, p: SavedProfile, facts: string, strip: Strip): CardView => {
      // Two profiles may have the same points: the second one's key says so.
      const key = `${kind} ${pointsOf(p)}`, count = (seen.get(key) ?? 0) + 1;
      seen.set(key, count);
      const asks = editing?.kind === kind && editing.name === p.name ? editing.asks : null;
      return { key: `${key} ${count}`, kind, name: p.name, facts, strip, asks, buttons: buttonsOf(kind, p.name, asks, kind === 'white' && used === p.name, null, this.server !== null) };
    };
    const white = whites.profiles.map((p) => {
      const view = card('white', p, sentences(measured(p.measured), ratio(p), p.photo === undefined ? '' : PHOTO_KEPT), whiteStrip(p));
      if (view.asks === 'submit') view.parts = p.parts ? [...p.parts] : ['', '', '', '', '', ''];
      if (view.asks === 'submit' && editing?.sending) view.sending = true;
      if (view.asks === 'sent' && editing?.sent) view.sent = sentView(editing.sent);
      if (view.asks === 'photo') view.needs = needsPhotoText(p.name);
      return view;
    });
    const colour = this.heldBack ? [] : colours.profiles.map((p) => card('colour', p, sentences(measured(p.measured), inUseAs(this.filaments.filamentsWith(p.name))), colourStrip(p)));
    const generic: CardView = {
      key: 'generic', kind: 'generic', name: GENERIC_NAME, facts: `A typical white PLA, not measured. ${ratio(GENERIC_WHITE)}`, strip: whiteStrip(GENERIC_WHITE),
      asks: null, buttons: buttonsOf('generic', GENERIC_NAME, null, used === null),
    };
    // LB-30 to LB-33: the library's cards; Use reads In use while the profile in use has an entry's points.
    const inUse = this.filaments.white();
    const entries = this.library.state === 'loaded' ? this.library.entries : [];
    const library = entries.map((e): CardView => {
      const photo = this.photos.get(e.profile.name) ?? null;
      const used = inUse.kind === 'stored' && pointsOf(inUse) === pointsOf(e.profile);
      const view: CardView = {
        key: `library ${e.profile.name}`, kind: 'library', name: e.profile.name, facts: libraryFacts(e, number(tMin), number(tMax)), strip: whiteStrip(e.profile),
        asks: null, buttons: buttonsOf('library', e.profile.name, null, used, photo),
      };
      if (photo !== null) view.photo = photo;
      return view;
    });
    const libraryText =
      this.library.state === 'loading' ? LIBRARY_LOADING : this.library.state === 'failed' ? LIBRARY_FAILED : library.length === 0 ? LIBRARY_EMPTY : '';
    const kept = whites.kept && (this.heldBack || colours.kept);
    return {
      introduction:
        'Each strip shows how much light a filament lets through, from a thin wall to a thick one. The one in use shapes the Perceptual and Transmission tone curves and the lit preview. ' +
        `The light ratio is how much more light the thinnest wall passes than the thickest, now ${tMin.trim() || '—'} and ${tMax.trim() || '—'} mm. A higher ratio gives a picture with more contrast.`,
      groups: [
        { id: 'white', title: 'Saved in this browser', text: white.length > 0 ? '' : NO_WHITE, cards: white },
        ...(this.heldBack ? [] : [{ id: 'colour', title: 'Color filaments', text: sentences(COLOR_GROUP, colour.length > 0 ? '' : NO_COLOR), cards: colour } as const]),
        { id: 'builtin', title: 'Built in', text: '', cards: [generic] },
        { id: 'library', title: 'Lithophun library', text: sentences(LIBRARY, libraryText), cards: library },
      ],
      backups: white.length + colour.length === 0 ? '' : kept ? BACKUPS : NOT_KEPT,
    };
  }

  /** A new message, which takes the place of the last one. */
  say(text: string, bad = false): void {
    this.said = [{ text, bad }];
    this.used = null;
  }

  /**
   * DC-06: once the page has followed a Use (SF-10, LB-33), the tone curve shown before it and after, or null where
   * none shows, as on the color panel (CO-12). If DC-03 changed the curve, the Use's message ends by saying so, in
   * place of FC-05's sentence, which stays only while the curve is still Linear.
   */
  curveFollowed(before: ToneCurve | null, after: ToneCurve | null): void {
    const used = this.used;
    this.used = null;
    if (used === null || before === null || after === null || before === after) return;
    this.say(`${used} The tone curve is now ${CURVE_NAMES[after]}.`);
  }

  /** SF-20: the section opens, or comes to the front again. */
  open(): void {
    this.filaments.readAgain();
  }

  /** SF-08, SF-15, LB-27: the section closes. */
  close(): void {
    this.filaments.editing = null;
    this.said = [];
  }

  /** LB-30: the library, as it loads, once it has, or once it has failed to. */
  loading(): void {
    this.library = { state: 'loading' };
  }

  loaded(entries: LibraryEntry[]): void {
    this.library = { state: 'loaded', entries };
  }

  failed(): void {
    this.library = { state: 'failed' };
  }

  /** LB-34: Show photo and Hide photo, and the photo once it has loaded or failed to. */
  showPhoto(name: string, state: PhotoState | null): void {
    if (state === null) this.photos.delete(name);
    else this.photos.set(name, state);
  }

  photoOf(name: string): PhotoState | null {
    return this.photos.get(name) ?? null;
  }

  /** LB-31: a library entry, by its name. */
  entry(name: string): LibraryEntry | undefined {
    return this.library.state === 'loaded' ? this.library.entries.find((e) => e.profile.name === name) : undefined;
  }

  /**
   * LB-33: Use on a library card: the saved profile with the entry's points is used, saved first if there is none.
   * Pressing it while the profile in use has those points changes nothing. `linear`: FC-05, whether the job's tone
   * curve is Linear.
   */
  useEntry(name: string, linear: boolean): void {
    const entry = this.entry(name);
    const inUse = this.filaments.white();
    if (!entry || (inUse.kind === 'stored' && pointsOf(inUse) === pointsOf(entry.profile))) return;
    const done = this.filaments.useEntry(entry.profile);
    const used = `"${done.name}" is now in use${done.saved ? ', and saved in this browser' : ''}.`;
    this.say(`${used}${linear ? LINEAR_NOTE : ''}`);
    this.used = used;
  }

  /** LB-35: a library entry as a submission file has it, with its photo in it, under the name SF-12 gives. */
  entryFile(name: string, photo: Uint8Array): { name: string; text: string } {
    const entry = this.entry(name)!;
    return { name: profileFileName(entry.profile.name), text: entryFileText(entry, photo) };
  }

  /**
   * LB-21, LB-22, LB-27: Submit to library. A profile with its photo shows the form of LB-22 ('submit'). One without
   * it shows LB-21's text, with Add photo ('photo'), unless the library is loaded and has its points: then it says so,
   * and the card does not change ('library'). Nothing else is renamed, asked about or shows a form or a text then.
   */
  submit(name: string): 'submit' | 'photo' | 'library' | null {
    const profile = this.filaments.whites.find(name);
    if (!profile) return null;
    if (profile.photo === undefined) {
      const entry = this.library.state === 'loaded' ? this.library.entries.find((e) => pointsOf(e.profile) === pointsOf(profile)) : undefined;
      if (entry) {
        this.say(inLibraryText(name, entry.profile.name), true);
        return 'library';
      }
      this.filaments.editing = { kind: 'white', name, before: name, asks: 'photo' };
      return 'photo';
    }
    this.filaments.editing = { kind: 'white', name, before: name, asks: 'submit' };
    return 'submit';
  }

  /** LB-29: the photo is added to the profile: its card shows the form of LB-22, and the message says so. */
  photoAdded(name: string): void {
    if (!this.filaments.whites.find(name)) return;
    this.filaments.editing = { kind: 'white', name, before: name, asks: 'submit' };
    this.say(addedText(name));
  }

  /**
   * LB-23 to LB-25: the checks of Make submission file and Send to the library, with the six parts as typed and the
   * check box. The first check that fails says why, and gives the place, 0 to 5 a box or 6 the check box, that takes
   * the focus. When all pass, the profile keeps the parts for the next time, and the submission file is returned, with
   * the name in the library it carries. Nothing is checked while the form waits for the library's answer.
   */
  private submission(typed: readonly string[], ticked: boolean): { at: number } | { file: { name: string; text: string }; name: string } {
    const { editing } = this.filaments;
    const profile = editing?.asks === 'submit' && !editing.sending ? this.filaments.whites.find(editing.name) : undefined;
    if (!editing || !profile?.photo || !profile.corners) return { at: -1 };
    const check = checkParts(typed, ticked);
    if (!check.ok) {
      this.say(check.message, true);
      return { at: check.at };
    }
    const file = submissionFileName(check.name);
    const own: StoredProfileSpec = { kind: 'stored', name: check.name, points: profile.points, ...(profile.measured ? { measured: profile.measured } : {}) };
    const text = profileFileText(own, { photo: profile.photo, corners: profile.corners, library: check.library });
    this.filaments.keepParts(editing.name, check.parts);
    return { file: { name: file, text }, name: check.name };
  }

  /**
   * LB-25, LB-26: Make submission file. When the checks pass, the card shows what to do with the file, and the file is
   * returned for the browser to save.
   */
  make(typed: readonly string[], ticked: boolean): { at: number } | { file: { name: string; text: string } } {
    const made = this.submission(typed, ticked);
    if ('at' in made) return made;
    const name = this.filaments.editing?.name;
    this.filaments.editing = name === undefined ? null : { kind: 'white', name, before: name, asks: 'sent', sent: { file: made.file.name, name: made.name, how: 'made' } };
    this.say(madeSaid(made.file.name));
    return { file: made.file };
  }

  /**
   * LB-64: Send to the library. When the checks pass, the file is returned for the page to send, and the form waits for
   * the answer, disabled, with its line "Sending…". The message line is emptied until the answer comes.
   */
  send(typed: readonly string[], ticked: boolean): { at: number } | { sending: Sending } {
    const made = this.submission(typed, ticked);
    if ('at' in made) return made;
    const sending: Sending = { file: made.file.name, name: made.name, text: made.file.text };
    const { editing } = this.filaments;
    if (editing) this.filaments.editing = { ...editing, sending };
    this.said = [];
    return { sending };
  }

  /**
   * LB-64: the library's answer to a file sent: 'sent', 'already', or null for any other answer, for none within 30
   * seconds, or when the site could not be reached. The card shows what became of the file, unless its form was
   * canceled while the page waited (LB-27): then only the message changes. With null, the page saves the file.
   */
  answered(sending: Sending, result: 'sent' | 'already' | null): void {
    const { editing } = this.filaments;
    if (editing?.sending === sending) {
      this.filaments.editing = { kind: 'white', name: editing.name, before: editing.name, asks: 'sent', sent: { file: sending.file, name: sending.name, how: result ?? 'saved' } };
    }
    if (result === null) this.say(notTakenSaid(sending.name), true);
    else this.say(libraryHasSaid(sending.name, result === 'already'));
  }

  /** SF-10: chooses a saved white profile, or the generic white. `linear`: FC-05, whether the job's tone curve is Linear. */
  use(name: string | null, linear: boolean): void {
    if (name === this.filaments.used) return;
    this.filaments.use(name);
    const used = name === null ? `${GENERIC_NAME} is now in use.` : `"${name}" is now in use.`;
    this.say(name === null ? used : `${used}${linear ? LINEAR_NOTE : ''}`);
    this.used = used;
  }

  /** SF-11, SF-14, SF-15: starts renaming a saved profile, or asks about deleting it; nothing else is being renamed or asked about then. */
  ask(kind: ProfileKind, name: string, asks: Editing['asks']): void {
    this.filaments.editing = { kind, name, before: name, asks };
  }

  /** SF-11, SF-14, LB-22, LB-26: Cancel, Keep and Done. */
  cancel(): void {
    this.filaments.editing = null;
  }

  /** SF-11: Save name. With nothing typed, the box stays. A name as it was when the box opened was not changed, whatever another tab has called the profile since. */
  saveName(typed: string): void {
    const { editing } = this.filaments, name = typed.trim();
    if (!editing) return;
    if (name === '') {
      this.say('Type a name first.', true);
      return;
    }
    this.filaments.editing = null;
    if (name === editing.before) return;
    const done = this.filaments.rename(editing.kind, editing.name, name);
    if (done && done.to !== done.from) this.say(`Renamed "${done.from}" to "${done.to}".`);
  }

  /** SF-14: Delete, once asked. Returns the place in its group that the card had. */
  deleteIt(): number {
    const { editing, whites, colours } = this.filaments;
    if (!editing) return 0;
    const place = (editing.kind === 'white' ? whites : colours).profiles.findIndex((p) => p.name === editing.name);
    this.filaments.editing = null;
    const { name, white, filaments } = this.filaments.remove(editing.kind, editing.name);
    this.say(sentences(`Deleted "${name}".`, white ? `${GENERIC_NAME} is now in use.` : '', backToBuiltIn(filaments)));
    return place;
  }

  /**
   * SF-13: adds the profiles of the files chosen. The one in a single file, if it is white, is then in use. LB-18: a
   * photo chosen with them is no file for SF-13. Chosen with one white profile file, it is that profile's: if the
   * profile then has no photo, the result gives the photo's place among the files and the profile's name, and the page
   * opens the calibration adding the photo to it (LB-28). A photo chosen in any other way is not used.
   */
  load(files: readonly ChosenFile[]): { photo: number; name: string } | null {
    this.filaments.editing = null; // SF-15
    const photos = files.flatMap((file, k) => ('bytes' in file && isPhoto(file.bytes) ? [k] : []));
    const profiles = files.filter((_, k) => !photos.includes(k));
    const added: string[] = [], there: string[] = [], refused: string[] = [];
    let one = '';
    /** LB-18: the white profile of the one profile file, as it is saved now. */
    let white: string | null = null;
    for (const file of profiles) {
      try {
        const profile = profileIn(file);
        // WR-76: a color profile serves only the color panel, which is held back: it is not added.
        if (this.heldBack && profile.kind === 'colour') throw colorPanelSoon('WR-76');
        const saved = this.filaments.load(profile);
        (saved.added ? added : there).push(`"${saved.name}"`);
        if (profiles.length > 1) continue;
        if (profile.kind === 'stored') {
          white = saved.name;
          this.filaments.use(saved.name);
          // LB-16: a profile saved without its photo takes the file's.
          const was = saved.photo ? `"${saved.name}" was already saved, and now has its photo.` : `"${saved.name}" was already saved.`;
          one = `${saved.added ? `Added "${saved.name}" from ${file.name}.` : was} It is now in use.`;
        } else one = `${saved.added ? `Added the color profile "${saved.name}" from ${file.name}.` : `The color profile "${saved.name}" was already saved.`} ${CHOOSE_COLOR}`;
      } catch (error) {
        refused.push(notAdded(file.name, error));
      }
    }
    let done = one || sentences(added.length > 0 ? `Added ${list(added)}.` : '', there.length > 0 ? `Already saved: ${list(there)}.` : '');
    let adding: { photo: number; name: string } | null = null;
    const unused: Said[] = [];
    if (photos.length === 1 && white !== null) {
      if (this.filaments.whites.find(white)?.photo === undefined) adding = { photo: photos[0], name: white };
      else done = sentences(done, notUsedHere(files[photos[0]].name));
    } else if (photos.length > 0) unused.push({ text: notUsed(list(photos.map((k) => files[k].name))), bad: true });
    this.said = [
      ...(done ? [{ text: done, bad: false }] : []),
      // Among several files, or with a photo's message after it, each reason ends as a sentence.
      ...refused.map((text) => ({ text: files.length > 1 && !/[.!?]$/.test(text) ? `${text}.` : text, bad: true })),
      ...unused,
    ];
    return adding;
  }

  /** SF-12: a saved profile's file (FC-43, CO-63), with its photo (LB-16): the name suggested for it, and its text. */
  file(kind: ProfileKind, name: string): { name: string; text: string } {
    const white: SavedWhite | undefined = kind === 'white' ? this.filaments.whites.find(name) : undefined;
    const text = white
      ? profileFileText(white, white.photo !== undefined && white.corners ? { photo: white.photo, corners: white.corners } : undefined)
      : colourProfileFileText(this.filaments.colours.find(name)!);
    return { name: profileFileName(name), text };
  }
}
