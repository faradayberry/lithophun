// The section "Saved filament profiles" on the page (SF-01 to SF-16): it opens
// in the middle of the page from its two buttons, shows each profile as a
// card, and hands the clicks and keys to src/saved-section.ts, which holds
// what it shows and says. It writes only what changed, so that the focus and
// a name being typed stay while the rest of the page goes on (SF-16, SF-20).
// A saved white profile's card can show the form of Submit to library, which
// sends the file it makes to the library's server part, where the site has one,
// and then what became of the file (LB-22 to LB-26, LB-64); a profile without its
// photo asks for it first, and Add photo hands it to the calibration (LB-21,
// LB-28), as Load profile file does with a photo chosen with its profile file
// (LB-18). The library's group comes last, from library/index.json (LB-30 to
// LB-35). Every photo is drawn on a canvas from its bytes, never shown by its
// address (LB-17). After the introduction, How it works draws its four charts
// for the Tone tab's values and the profile in use (HW-01 to HW-12).

import type { PhotoTarget } from '../src/add-photo.js';
import { ChartTone, howItWorks } from '../src/how-it-works.js';
import { bytesOfAddress, libraryEntries, namePreview, PART_LABELS, photoAlternative, SENDING, TICK } from '../src/library.js';
import type { ProfileSpec } from '../src/profile.js';
import type { ToneCurve } from '../src/photo.js';
import type { SavedFilaments, Sending } from '../src/saved-profiles.js';
import {
  DELETE_QUESTION,
  PHOTO_FAILED,
  PHOTO_LOADING,
  SavedSection,
  type ButtonView,
  type CardButton,
  type CardView,
  type ChosenFile,
  type GroupView,
  type PhotoState,
} from '../src/saved-section.js';
import type { ToneFields } from '../src/tone-store.js';
import { initHowItWorks, showHowItWorks } from './how-it-works.js';
import { focusFirst } from './middle.js';
import { download, hasSavePicker, MIME, pickFile } from './save.js';

export interface SavedHost {
  /** Runs something that may change the saved profiles or the ones in use; the page follows, and this section with it. */
  change<T>(work: () => T): T;
  /** t_min and t_max as their boxes hold them (SF-04). */
  range(): { tMin: string; tMax: string };
  /** FC-05: whether the job's tone curve is Linear. */
  linear(): boolean;
  /** DC-06: the tone curve shown, or null on the color panel, which has none (CO-12). */
  curve(): ToneCurve | null;
  /** SF-02: puts the section in the middle of the page, or takes it away. */
  show(open: boolean): void;
  /** LB-28: opens the calibration adding the photo to the saved profile; `back` gives the focus back once it closes. */
  addPhoto(target: PhotoTarget, file: File, back: () => void): void;
  /** HW-04 to HW-09: the Tone tab's boxes and choices as they stand, and the white profile in use. */
  tone(): { fields: ToneFields; profile: ProfileSpec };
}

interface Card {
  view: CardView;
  root: HTMLElement;
  /** The name, or the box it is changed in. */
  head: HTMLElement;
  facts: HTMLElement;
  /** LB-22's form, LB-26's text, or a library card's photo (LB-34). */
  panel: HTMLElement;
  question: HTMLElement;
  actions: HTMLElement;
  /** LB-64: the line under the buttons, "Sending…" while the form waits for the library's answer, as a status. */
  status: HTMLElement;
  /** The buttons, in the order of the view's. */
  buttons: HTMLButtonElement[];
  /** What the card was last drawn for: its plain buttons, the box, the question, the form or its file. */
  drawn: CardView['asks'] | undefined;
  /** A library card's photo, as last drawn (LB-34). */
  photo: PhotoState | null;
  /** LB-22: the form's six boxes and its check box, while it shows. */
  boxes: HTMLInputElement[];
  tick: HTMLInputElement | null;
}

interface Group {
  text: HTMLElement;
  list: HTMLElement;
  /** Its cards, in order. */
  cards: Card[];
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let host: SavedHost;
let section: SavedSection;
let isOpen = false;
/** The button it was opened from, which takes the focus back (SF-02). */
let opener: HTMLElement;
const groups = new Map<GroupView['id'], Group>();
const cards = new Map<string, Card>();
/** The message as it was last written. */
let written: SavedSection['said'] = [];
/** LB-31: the library's index while it is fetched. */
let fetching: Promise<void> | null = null;
/** LB-34, LB-35: the library's photos, by their file name, fetched the first time one is shown or saved. */
const libraryPhotos = new Map<string, Promise<Uint8Array>>();
/** The photo each canvas shows, with the strip's corners in its pixels. */
const shownOn = new WeakMap<HTMLCanvasElement, { bitmap: ImageBitmap; corners: readonly (readonly [number, number])[] }>();
/** A canvas is drawn again whenever its width changes, as wide as the card (LB-22, LB-34, LB-36). */
const resized = new ResizeObserver((entries) => {
  for (const entry of entries) paint(entry.target as HTMLCanvasElement);
});
/** Makes the ids of the form's boxes, which their labels name. */
let forms = 0;
/** LB-28: the saved profile whose Add photo opened the file chooser. */
let photoFor: string | null = null;
/** HW-09: the values the charts use, the last that the page accepted; followed also while the section is closed. */
const chartTone = new ChartTone();

export function initSavedFilaments(filaments: SavedFilaments, h: SavedHost): void {
  host = h;
  section = new SavedSection(filaments);
  chartTone.follow(host.tone().fields);
  initHowItWorks();
  for (const id of ['saved-open-top', 'saved-open']) {
    $(id).addEventListener('click', () => {
      opener = $(id);
      isOpen = true;
      host.change(() => section.open());
      host.show(true);
      $('saved-close').focus();
      void loadLibrary();
    });
  }
  $('saved-close').addEventListener('click', () => {
    section.close();
    draw();
    isOpen = false;
    host.show(false);
    focusFirst(opener, $('saved-open-top'));
  });
  $('saved-load').addEventListener('click', () => $('saved-file').click());
  $('saved-file').addEventListener('change', () => void loadFiles());
  // LB-28: once Add photo's photo is chosen, the calibration opens adding it; with none chosen, nothing changes.
  $('saved-photo').addEventListener('change', () => {
    const input = $<HTMLInputElement>('saved-photo');
    const file = input.files?.[0];
    input.value = ''; // the same photo can be chosen again
    const profile = photoFor === null ? undefined : section.filaments.whites.find(photoFor);
    if (!file || !profile) return;
    host.addPhoto({ name: profile.name, points: profile.points }, file, () => {
      const card = [...cards.values()].find((c) => c.drawn === 'photo');
      if (card) focusOn(card, 'add-photo');
      else focusFirst($('saved-close'), $('saved-open-top'));
    });
  });
  // SF-11, SF-14, LB-22, LB-26, LB-64: Esc does what Cancel, Keep and Done do, and shuts nothing else with it (TB-12).
  // While the form waits for the library's answer, it does nothing.
  $('saved-view').addEventListener('keydown', (event) => {
    const card = event.key === 'Escape' && !event.isComposing ? [...cards.values()].find((c) => c.drawn) : undefined;
    if (!card) return;
    event.stopPropagation();
    if (card.view.sending) return;
    press(card, card.drawn === 'delete' ? 'keep' : card.drawn === 'sent' ? 'done' : 'cancel');
  });
}

/** SF-16, HW-09: the section follows what happened elsewhere on the page; the charts' values follow the Tone tab even while it is closed. */
export function updateSavedFilaments(): void {
  if (!host) return; // the page is still starting
  chartTone.follow(host.tone().fields);
  if (isOpen) draw();
}

/**
 * LB-29: the photo was added to the profile, and the calibration has closed. The section is in front, opened as its
 * buttons open it if it was not open under the calibration; the profile's card shows the form of LB-22, with the focus
 * on its first box, and the message says that the photo was added.
 */
export function photoAdded(name: string): void {
  if (!isOpen) {
    opener = $('saved-open-top');
    isOpen = true;
    host.change(() => section.open());
    host.show(true);
    void loadLibrary();
  }
  section.photoAdded(name);
  draw();
  const card = [...cards.values()].find((c) => c.drawn === 'submit');
  focusFirst(...(card?.boxes[0] ? [card.boxes[0]] : []), $('saved-close'));
}

/**
 * LB-30, LB-31: the library, the first time the section opens, asking the server each time whether it has changed.
 * One that could not be loaded is fetched again when the section opens again.
 */
async function loadLibrary(): Promise<void> {
  if (section.library.state === 'loaded' || fetching) return;
  section.loading();
  draw();
  fetching = (async () => {
    try {
      const response = await fetch('library/index.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error(`status ${response.status}`);
      section.loaded(libraryEntries(await response.json()));
    } catch {
      section.failed();
    }
  })();
  await fetching;
  fetching = null;
  if (isOpen) draw();
}

// ---- What it shows.

const setText = (el: Element, text: string): void => {
  if (el.textContent !== text) el.textContent = text;
};

function draw(): void {
  const { tMin, tMax } = host.range();
  const view = section.view(tMin, tMax);
  setText($('saved-intro'), view.introduction);
  // HW-01 to HW-09: How it works, for the values the page accepted and the profile in use.
  const tone = host.tone();
  showHowItWorks(howItWorks({ ...chartTone.follow(tone.fields), curve: tone.fields.curve, polarity: tone.fields.polarity, profile: tone.profile }));
  const shown = new Set(view.groups.flatMap((g) => g.cards.map((c) => c.key)));
  for (const [key, card] of cards) {
    if (shown.has(key)) continue;
    forget(card.panel);
    card.root.remove();
    cards.delete(key);
  }
  for (const g of view.groups) {
    const group = groups.get(g.id) ?? newGroup(g);
    setText(group.text, g.text);
    group.text.hidden = g.text === '';
    group.cards = g.cards.map((c) => cards.get(c.key) ?? newCard(c));
    group.cards.forEach((card, k) => {
      if (group.list.children[k] !== card.root) group.list.insertBefore(card.root, group.list.children[k] ?? null);
      fill(card, g.cards[k]);
    });
  }
  const backups = $('saved-backups');
  setText(backups, view.backups);
  backups.hidden = view.backups === '';
  showSaid();
}

/** SF-08: the message, where a refusal has its color. It is written anew each time, so that a screen reader says a repeated one again. */
function showSaid(): void {
  if (section.said === written) return;
  written = section.said;
  $('saved-status').replaceChildren(
    ...written.flatMap(({ text, bad }, k) => {
      const part = document.createElement('span');
      part.textContent = text;
      if (bad) part.className = 'bad';
      return k === 0 ? [part] : [' ', part];
    }),
  );
}

/** SF-03, LB-30: a group with its title. The hint on backups stands ahead of Built in, and the library comes last. */
function newGroup(g: GroupView): Group {
  const root = document.createElement('section');
  const title = document.createElement('h3');
  const text = document.createElement('p');
  const list = document.createElement('div');
  title.id = `saved-${g.id}`;
  title.textContent = g.title;
  text.className = 'hint';
  root.setAttribute('aria-labelledby', title.id);
  root.append(title, text, list);
  if (g.id === 'library') $('saved-backups').parentElement!.append(root);
  else if (g.id === 'builtin') $('saved-backups').after(root);
  else $('saved-backups').before(root);
  const group = { text, list, cards: [] };
  groups.set(g.id, group);
  return group;
}

/** SF-05, SF-06: a card, with its strip, which never changes; fill() writes the rest. */
function newCard(view: CardView): Card {
  const root = document.createElement('div');
  const head = document.createElement('div');
  const facts = document.createElement('p');
  const strip = document.createElement('div');
  const ends = document.createElement('div');
  const panel = document.createElement('div');
  const question = document.createElement('p');
  const actions = document.createElement('div');
  const status = document.createElement('p');
  root.className = 'card';
  facts.className = 'hint';
  strip.className = 'strip';
  strip.setAttribute('role', 'img');
  strip.setAttribute('aria-label', view.strip.says);
  for (const color of view.strip.cells) {
    const cell = document.createElement('span');
    cell.style.backgroundColor = color;
    strip.append(cell);
  }
  ends.className = 'ends';
  ends.setAttribute('aria-hidden', 'true');
  for (const thickness of view.strip.ends) {
    const end = document.createElement('span');
    end.textContent = thickness;
    ends.append(end);
  }
  panel.className = 'card-more';
  panel.hidden = true;
  question.textContent = DELETE_QUESTION;
  actions.className = 'row small-buttons';
  status.className = 'hint sending';
  status.setAttribute('role', 'status');
  root.append(head, facts, strip, ends, panel, question, actions, status);
  const card: Card = { view, root, head, facts, panel, question, actions, status, buttons: [], drawn: undefined, photo: null, boxes: [], tick: null };
  cards.set(view.key, card);
  return card;
}

/** Brings a card up to date. The box with a name being typed, and the form being filled in, are left alone (SF-20). */
function fill(card: Card, view: CardView): void {
  card.view = view;
  setText(card.facts, view.facts);
  card.facts.hidden = view.facts === '';
  if (card.drawn !== view.asks) {
    card.drawn = view.asks;
    card.head.replaceChildren(view.asks === 'rename' ? nameBox(card) : document.createElement('h4'));
    card.question.hidden = view.asks !== 'delete';
    // A screen reader says the question, or LB-21's first words, as the focus comes to its buttons.
    const asking = view.asks === 'delete' ? DELETE_QUESTION : view.needs?.[0];
    if (asking) {
      card.actions.setAttribute('role', 'group');
      card.actions.setAttribute('aria-label', asking);
    } else {
      card.actions.removeAttribute('role');
      card.actions.removeAttribute('aria-label');
    }
    if (view.kind !== 'library') {
      setPanel(card, view.asks === 'submit' ? submitForm(card, view) : view.sent ? [sentText(view.sent.text)] : view.needs ? needsText(view.needs) : []);
    }
    card.buttons = view.buttons.map(({ does }) => cardButton(() => press(card, does)));
    card.actions.replaceChildren(...(view.sent?.email ? [emailLink(view.sent.email, view.name)] : []), ...card.buttons);
  }
  // LB-64: while the form waits for the library's answer, its boxes, check box and buttons are disabled.
  const waiting = view.sending === true;
  for (const control of [...card.boxes, ...(card.tick ? [card.tick] : []), ...card.buttons]) if (control.disabled !== waiting) control.disabled = waiting;
  setText(card.status, waiting ? SENDING : '');
  if (view.kind === 'library' && card.photo !== (view.photo ?? null)) {
    card.photo = view.photo ?? null;
    setPanel(card, card.photo === null ? [] : libraryPhoto(card));
  }
  const head = card.head.firstElementChild!;
  if (view.asks === 'rename') head.setAttribute('aria-label', `New name for ${view.name}`);
  else setText(head, view.name);
  view.buttons.forEach((b, k) => nameButton(card.buttons[k], b));
}

function nameButton(el: Element, b: ButtonView): void {
  setText(el, b.text);
  if (el.getAttribute('aria-label') !== b.name) el.setAttribute('aria-label', b.name);
  if (b.pressed !== undefined) el.setAttribute('aria-pressed', String(b.pressed));
}

function cardButton(does: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('autocomplete', 'off'); // PS-04
  button.className = 'quiet';
  button.addEventListener('click', does);
  return button;
}

/** A field of the section: the box for a new name, a box of the form, or its check box. */
function field(type: 'text' | 'checkbox'): HTMLInputElement {
  const box = document.createElement('input');
  box.type = type;
  box.setAttribute('autocomplete', 'off'); // PS-04
  return box;
}

/** SF-11: the box in the name's place. Enter does what Save name does. */
function nameBox(card: Card): HTMLInputElement {
  const box = field('text');
  box.value = card.view.name;
  box.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    press(card, 'save-name');
  });
  return box;
}

/** Puts these in a card's panel, which shows only when it holds something. */
function setPanel(card: Card, parts: HTMLElement[]): void {
  forget(card.panel);
  card.panel.replaceChildren(...parts);
  card.panel.hidden = parts.length === 0;
  if (parts.length === 0) {
    card.boxes = [];
    card.tick = null;
  }
}

/** The canvases in a panel that is emptied are no longer drawn. */
function forget(panel: HTMLElement): void {
  for (const canvas of panel.querySelectorAll('canvas')) resized.unobserve(canvas);
}

/**
 * LB-22: the form, in place of the card's buttons: the photo as wide as the card with the strip's outline, the six
 * boxes, each under its label, the hint, the name in the library as it is typed, and the check box. Send to the
 * library, or Make submission file (LB-69), and Cancel are the card's buttons meanwhile; Enter in a box does what the
 * first one does.
 */
function submitForm(card: Card, view: CardView): HTMLElement[] {
  const profile = section.filaments.whites.find(view.name);
  const canvas = photoCanvas(photoAlternative(view.name));
  const bytes = profile?.photo === undefined ? null : bytesOfAddress(profile.photo);
  if (bytes && profile?.corners) void showOn(canvas, bytes, profile.corners);
  else canvas.hidden = true;
  const form = forms++;
  const preview = document.createElement('span');
  const update = () => setText(preview, namePreview(card.boxes.map((b) => b.value)));
  card.boxes = PART_LABELS.map((text, k) => {
    const box = field('text');
    box.id = `library-part-${form}-${k}`;
    box.value = view.parts?.[k] ?? '';
    box.addEventListener('input', update);
    box.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      press(card, card.view.buttons[0].does);
    });
    return box;
  });
  const fields = card.boxes.map((box, k) => {
    const wrap = document.createElement('div');
    const label = document.createElement('label');
    wrap.className = 'field';
    label.htmlFor = box.id;
    label.textContent = PART_LABELS[k];
    wrap.append(label, box);
    return wrap;
  });
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = 'For example: Sunlu, PLA, Meta White, Bambu X1C, 202 and 0.4.';
  const line = document.createElement('p');
  line.append('Name in the library: ', preview);
  update();
  const tick = field('checkbox');
  const agree = document.createElement('label');
  agree.className = 'check';
  agree.append(tick, ' I measured this profile, or may give it away, and I give it and its photo to the public domain (CC0 1.0), so that Lithophun can offer them to everyone.');
  card.tick = tick;
  return [canvas, ...fields, hint, line, agree];
}

/** LB-21: what the card of a profile without its photo says in place of its buttons, the last as a hint. */
function needsText(texts: readonly string[]): HTMLElement[] {
  return texts.map((text, k) => {
    const p = document.createElement('p');
    p.textContent = text;
    if (k === texts.length - 1) p.className = 'hint';
    return p;
  });
}

/** LB-26, LB-64: what the card says once the file is made. */
function sentText(text: string): HTMLElement {
  const p = document.createElement('p');
  p.textContent = text;
  return p;
}

/** LB-26: Write the email, a link that opens the visitor's email program. */
function emailLink(address: string, name: string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.href = address;
  a.textContent = 'Write the email';
  a.setAttribute('aria-label', `Write the email ${name}`);
  return a;
}

/** LB-34: a library card's photo under its strip, or what it says while the photo loads or if it cannot be loaded. */
function libraryPhoto(card: Card): HTMLElement[] {
  if (card.photo !== 'shown') {
    const p = document.createElement('p');
    p.className = card.photo === 'failed' ? 'hint bad' : 'hint';
    p.textContent = card.photo === 'failed' ? PHOTO_FAILED : PHOTO_LOADING;
    return [p];
  }
  const entry = section.entry(card.view.name);
  const canvas = photoCanvas(photoAlternative(card.view.name));
  if (entry) {
    void photoBytes(entry.photo).then(
      (bytes) => showOn(canvas, bytes, entry.corners),
      () => undefined,
    );
  }
  return [canvas];
}

function photoCanvas(alternative: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.className = 'photo';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', alternative);
  return canvas;
}

/** LB-17: decodes a photo from its bytes and draws it on the canvas, as wide as the canvas is. False if it cannot be decoded. */
async function showOn(canvas: HTMLCanvasElement, bytes: Uint8Array, corners: readonly (readonly [number, number])[]): Promise<boolean> {
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }));
    shownOn.set(canvas, { bitmap, corners });
    resized.observe(canvas);
    paint(canvas);
    return true;
  } catch {
    return false;
  }
}

/** LB-22, LB-34: the photo, with the strip's outline through its four corners in yellow, as FC-37 draws it. */
function paint(canvas: HTMLCanvasElement): void {
  const shown = shownOn.get(canvas);
  if (!shown || !canvas.isConnected || canvas.clientWidth === 0) return;
  const { bitmap, corners } = shown;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round((w * bitmap.height) / bitmap.width));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(bitmap, 0, 0, w, h);
  const k = w / bitmap.width;
  // The corners in order round their centre, whatever order a file gives them in.
  const cx = corners.reduce((s, p) => s + p[0], 0) / corners.length, cy = corners.reduce((s, p) => s + p[1], 0) / corners.length;
  const round = [...corners].sort((p, q) => Math.atan2(p[1] - cy, p[0] - cx) - Math.atan2(q[1] - cy, q[0] - cx));
  ctx.beginPath();
  round.forEach(([x, y], n) => (n === 0 ? ctx.moveTo(x * k, y * k) : ctx.lineTo(x * k, y * k)));
  ctx.closePath();
  ctx.strokeStyle = '#ffd54a';
  ctx.lineWidth = 1.5 * dpr;
  ctx.stroke();
}

/** LB-31, LB-34: a library photo's bytes, fetched once; a fetch that failed is tried again next time. */
function photoBytes(file: string): Promise<Uint8Array> {
  let bytes = libraryPhotos.get(file);
  if (!bytes) {
    bytes = (async () => {
      const response = await fetch(`library/${file}`);
      if (!response.ok) throw new Error(`status ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    })();
    bytes.catch(() => libraryPhotos.delete(file));
    libraryPhotos.set(file, bytes);
  }
  return bytes;
}

// ---- What its buttons do.

function press(card: Card, does: CardButton): void {
  const { kind, name } = card.view;
  if (kind === 'library') {
    pressLibrary(card, does);
    return;
  }
  if (does === 'use') useProfile(() => section.use(kind === 'generic' ? null : name, host.linear()));
  if (kind === 'generic') return; // Use is its only button
  switch (does) {
    case 'rename': {
      section.ask(kind, name, 'rename');
      draw();
      const box = card.head.firstElementChild as HTMLInputElement;
      box.focus();
      box.select();
      return;
    }
    case 'save-name': {
      const box = card.head.firstElementChild as HTMLInputElement;
      host.change(() => section.saveName(box.value));
      if (card.drawn === 'rename') box.focus(); // nothing was typed
      else focusOn(card, 'rename');
      return;
    }
    case 'cancel':
    case 'keep':
    case 'done': {
      const was = card.drawn;
      section.cancel();
      draw();
      focusOn(card, was === 'rename' ? 'rename' : was === 'delete' ? 'delete' : 'submit');
      return;
    }
    case 'file':
      void saveFile(card);
      return;
    case 'submit': {
      // LB-21, LB-22: the form, with the focus on its first box; for a profile with no photo, LB-21's text, with the
      // focus on Add photo, or the message that the library has it already.
      const opened = section.submit(name);
      draw();
      if (opened === 'submit') card.boxes[0]?.focus();
      else if (opened === 'photo') focusOn(card, 'add-photo');
      return;
    }
    case 'add-photo':
      photoFor = name; // LB-28: the browser's file chooser, for one photo
      $('saved-photo').click();
      return;
    case 'make': {
      const done = host.change(() => section.make(card.boxes.map((b) => b.value), card.tick?.checked ?? false));
      showSaid();
      if ('at' in done) {
        (done.at === TICK ? card.tick : card.boxes[done.at])?.focus(); // LB-23: the box that failed
        return;
      }
      download(done.file.name, [done.file.text], MIME.json); // LB-25: with the visitor's downloads
      focusFirst(card.actions.querySelector('a') ?? $('saved-close'));
      return;
    }
    case 'send': {
      const started = host.change(() => section.send(card.boxes.map((b) => b.value), card.tick?.checked ?? false));
      showSaid();
      if ('at' in started) {
        (started.at === TICK ? card.tick : card.boxes[started.at])?.focus(); // LB-23: the box that failed
        return;
      }
      draw(); // LB-64: the form, disabled, with its line "Sending…"
      void sendFile(started.sending);
      return;
    }
    case 'delete':
      section.ask(kind, name, 'delete');
      draw();
      focusOn(card, 'keep');
      return;
    case 'delete-it': {
      const place = host.change(() => section.deleteIt());
      // SF-14: the next card of the group takes the focus, or the one before it.
      const left = groups.get(kind)!.cards;
      const next = left[Math.min(place, left.length - 1)];
      if (next) focusOn(next, next.view.buttons[0].does);
      else $('saved-load').focus();
    }
  }
}

/**
 * SF-10, LB-33: Use, on a saved profile's card or a library card. DC-06: once the page has followed the change of
 * filament, the message says what the tone curve shown did.
 */
function useProfile(work: () => void): void {
  const before = host.curve();
  host.change(work);
  section.curveFollowed(before, host.curve());
  draw();
}

/** LB-33 to LB-35: Use, Show photo or Hide photo, and Save file on a library card. */
function pressLibrary(card: Card, does: CardButton): void {
  const { name } = card.view;
  if (does === 'use') useProfile(() => section.useEntry(name, host.linear()));
  else if (does === 'photo') void togglePhoto(name);
  else if (does === 'file') void saveEntry(name);
}

/** LB-34: Show photo, with what the card says while it loads and if it cannot be loaded; Hide photo. */
async function togglePhoto(name: string): Promise<void> {
  if (section.photoOf(name) !== null) {
    section.showPhoto(name, null);
    draw();
    return;
  }
  const entry = section.entry(name);
  if (!entry) return;
  section.showPhoto(name, 'loading');
  draw();
  let state: PhotoState = 'shown';
  try {
    // A photo that cannot be decoded cannot be shown either.
    (await createImageBitmap(new Blob([(await photoBytes(entry.photo)) as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }))).close();
  } catch {
    state = 'failed';
  }
  if (section.photoOf(name) !== 'loading') return; // hidden meanwhile
  section.showPhoto(name, state);
  if (isOpen) draw();
}

/** Gives the focus to a button of a card, or to Close if the card is gone: another tab deleted its profile. */
function focusOn(card: Card, does: CardButton): void {
  const button = card.buttons[card.view.buttons.findIndex((b) => b.does === does)];
  focusFirst(...(button ? [button] : []), $('saved-close'));
}

/** LB-64: how long the page waits for the library's answer. */
const ANSWER_WITHIN_MS = 30_000;

/**
 * LB-61, LB-64: sends a submission file to the library's server part, on the site the page came from, and waits up to
 * 30 seconds for its answer: 'sent', 'already', or null for any other answer, for none in time, or when the site
 * cannot be reached. With null, the browser saves the file, as Make submission file does. The card then shows what
 * became of the file, with the focus on Done, or on Write the email; if its form was canceled meanwhile (LB-27), or
 * the section was closed, only the message changes, and that only while the section is open (SF-08).
 */
async function sendFile(sending: Sending): Promise<void> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ANSWER_WITHIN_MS);
  let result: 'sent' | 'already' | null = null;
  try {
    const request: RequestInit = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: sending.text, cache: 'no-store', signal: stop.signal };
    const response = await fetch(section.server!, request);
    const answer: unknown = await response.json();
    const said = typeof answer === 'object' && answer !== null ? (answer as { result?: unknown }).result : undefined;
    if (response.status === 200 && (said === 'sent' || said === 'already')) result = said;
  } catch {
    result = null;
  } finally {
    clearTimeout(timer);
  }
  if (result === null) download(sending.file, [sending.text], MIME.json); // LB-64 (c): with the visitor's downloads
  if (!isOpen) return;
  const card = [...cards.values()].find((c) => c.view.sending);
  host.change(() => section.answered(sending, result));
  draw();
  if (card?.drawn !== 'sent') return;
  const link = card.actions.querySelector('a'); // LB-64 (c): Write the email, ahead of Done
  focusFirst(...(link ? [link] : []), ...card.buttons, $('saved-close'));
}

/** A message for something that ends later, unless the section has been closed by then (SF-08). */
function report(text: string, bad = false): void {
  if (!isOpen) return;
  section.say(text, bad);
  showSaid();
}

/** SF-12: writes the card's profile to a profile file, with its photo (LB-16), with the save-file picker, or as a download (WR-20). */
async function saveFile(card: Card): Promise<void> {
  const { kind, name } = card.view;
  if (kind === 'generic' || kind === 'library') return;
  await saveJson(section.file(kind, name));
}

/** LB-35: a library entry as a submission file has it, with its photo, under the name SF-12 gives. */
async function saveEntry(name: string): Promise<void> {
  const entry = section.entry(name);
  if (!entry) return;
  let photo: Uint8Array;
  try {
    photo = await photoBytes(entry.photo);
  } catch {
    report(PHOTO_FAILED, true);
    return;
  }
  await saveJson(section.entryFile(name, photo));
}

async function saveJson(file: { name: string; text: string }): Promise<void> {
  if (!hasSavePicker()) {
    download(file.name, [file.text], MIME.json);
    report(`Downloaded ${file.name}.`);
    return;
  }
  const handle = await pickFile({ suggestedName: file.name, types: [{ description: 'Lithophun profile', accept: { 'application/json': ['.json'] } }] });
  if (!handle) return;
  try {
    const writable = await handle.createWritable();
    await writable.write(file.text);
    await writable.close();
    report(`Wrote ${handle.name}.`);
  } catch (error) {
    report(`The profile file could not be written: ${String(error)}`, true);
  }
}

/** SF-13: adds the profiles of the files chosen. LB-18: a photo chosen with its one profile file opens the calibration adding it, if the profile has none. */
async function loadFiles(): Promise<void> {
  const input = $<HTMLInputElement>('saved-file');
  const chosen = [...(input.files ?? [])];
  input.value = ''; // the same files can be chosen again
  if (chosen.length === 0) return;
  const files = await Promise.all(
    chosen.map(async (file): Promise<ChosenFile> => {
      try {
        return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
      } catch (error) {
        return { name: file.name, error };
      }
    }),
  );
  const adding = host.change(() => section.load(files));
  if (!isOpen) {
    section.close(); // SF-08: closed while the files were read
    return;
  }
  const profile = adding && section.filaments.whites.find(adding.name);
  if (adding && profile) host.addPhoto({ name: profile.name, points: profile.points }, chosen[adding.photo], () => focusFirst($('saved-load'), $('saved-close')));
}
