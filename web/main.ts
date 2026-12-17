// The page: one photo, a shape (Cylinder, Nightlight shade or Dome light), its
// settings and the shared Tone section, laid out with Inputs on the left, the preview in the
// middle, Outputs on the right (UI-01 to UI-13). Every numeric setting is a
// slider with a number box (UI-20 to UI-25). While a slider moves, a second
// worker rebuilds the preview from a coarse grid (UI-30, UI-31); when it is let
// go, the fine preview follows and the first worker builds and checks the full
// mesh, which is the only one ever exported (UI-32).

import type { BuildParams, BuildSummary, FromWorker, TestHook, ToneParams, ToWorker } from './worker.js';
import type { ExportFormat } from '../src/export.js';
import { cylinderPitchUnder, type PhotoFit } from '../src/cylinder.js';
import { panelPitchUnder, type ClipType } from '../src/nightlight.js';
import {
  DOME_DEFAULTS, domePitchUnder, mountSizes, moveFrame, photoFrame, placementOf, pointRise, roundedPlacement, slotEnds, slotsCrossScrews, supportsNote,
  turnFrame, type DomeSettings, type PhotoFrame, type Placement,
} from '../src/dome.js';
import { colourLockedWidth, colourPitchUnder, colourPrintNote } from '../src/colour-panel.js';
import { BUILTIN_HEX, checkTrio, normalHex, oklabInverse, pickedProfileSpec, slotProfile, hexOf, type TrioCheck } from '../src/colour.js';
import type { SlotChoice } from '../src/colour-store.js';
import { DEVICE_LIMITS, deviceClass, deviceLine, PitchRefusal, tooLongMessage } from '../src/limits.js';
import { checkLine } from '../src/validate.js';
import { download, hasSavePicker, MIME, pickFile, saveText } from './save.js';
import type { ToneCurve } from '../src/photo.js';
import { lightRatio, lightRatioText, profileFrom, profileLabel } from '../src/profile.js';
import { forgetToneValues, saveProfileInUse, TONE_FIELD_DEFAULTS, type KeyValueStore, type ToneFields } from '../src/tone-store.js';
import { toneBack, toneFilament, toneForFilament, toneOnArrival, type PresetTone, type PresetToneKept } from '../src/preset-tone.js';
import { curveFollows, defaultCurve } from '../src/default-curve.js';
import { AutoToneState, FACE_FINDER_FILE, loadFavorFaces, saveFavorFaces, toneSearchFor, type AutoToneResult, type ToneTexts } from '../src/auto-tone.js';
import type { PhotoToneResult } from '../src/photo-tone.js';
import { SavedFilaments } from '../src/saved-profiles.js';
import { calibrationSaid, saveMeasured } from '../src/saved-section.js';
import { loadFolded, saveFolded, type FoldedPanels } from '../src/layout-store.js';
import { Refusal } from '../src/refusal.js';
import { formatValue, positionOf, SliderPair } from '../src/slider.js';
import { checkValue, numericSetting, NUMERIC_SETTINGS, photoDefault, rangeOf, resetName, settingsFor, type NumericSetting } from '../src/ui-settings.js';
import { AcceptedValues, keepsPreview, NO_PREVIEW, photoKey, shapeOutcome, type CheckOutcome, type PreviewSubject } from '../src/page-refusals.js';
import { LatestOnly } from '../src/latest.js';
import { photoType, PROJECT_EXTENSION, projectBytes, projectJobName, readProject, SHAPE_FIELDS, type Project, type ProjectShape } from '../src/project.js';
import { bodyPreset, resetPositionName, startPlacement } from '../src/dome-preset.js';
import {
  choosePreset, clearsPhoto, keptSettings, loadingText, mapSettingsBack, NO_PRESET, notLoadedText, photoStays, pictureArrived, presetForShape, replacesPicture, saturationBack, settingsBack, settingsOnArrival,
  shownPreset, type MapSettings, type PresetPicture, type PresetState,
} from '../src/picture-presets.js';
import { addPhotoTo, initCalibration } from './calibration.js';
import { initSavedFilaments, photoAdded, updateSavedFilaments } from './saved-filaments.js';
import { showInMiddle } from './middle.js';
import { initWhiteWindow } from './white-window.js';
import { PanelTabs } from './tabs.js';
import { guideFileName, printingGuide, type GuideFacts } from '../src/print-guide.js';
import { plain } from '../src/page-text.js';
import { viewAfter, viewedModel, viewFrom, type ViewedModel, type ViewName } from '../src/view-fit.js';
import { COLOR_HELD_BACK, colorPanelSoon } from '../src/held-back.js';
import { afterPreviewFailure, afterViewOutOfMemory, loadPrintPitch, previewLine, savePrintPitch, type PreviewFailure } from '../src/print-pitch.js';
import { PreviewView, VIEW_STOPPED, type PhotoDrag } from './preview-gl.js';
import {
  HONESTY_NOTE,
  LAMP_BACKGROUND,
  lampDefault,
  lampPosition,
  lampSwatch,
  LIGHTING_DEFAULTS,
  PLAIN_BACKGROUND,
  colourSets,
  previewLight,
  UNLIT_BACKGROUND,
  type Lighting,
  type PreviewData,
} from '../src/preview-light.js';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const newWorker = () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
/** Builds, checks and exports the full mesh. Replaced if it crashes (WR-32). */
let buildWorker = newWorker();
/** Builds only previews, so a long build never holds up the preview. */
let previewWorker = newWorker();

/** WR-30, WR-31: this device's class and its triangle limits. */
const device = deviceClass(typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
const limits = DEVICE_LIMITS[device];
/**
 * WA-04: `?test=oom-build` or `?test=oom-export` makes the worker run out of
 * memory on purpose. BT-04: `?test=hang-kernel` makes the first build's
 * kernel call hang, with a time limit of 2 s; the builds after it run as usual.
 * PE-06: `?test=oom-preview` makes each preview at the print's pitch run out of memory.
 * PX-05: `?test=oom-view` makes the 3D view report that it is out of memory for the first mesh handed to it (PM-04).
 * GT-04: `?test=no-new-context`: after the drawing context is lost, no new one can be had (GM-02).
 */
let testHook: TestHook | undefined = (() => {
  const t = new URLSearchParams(window.location.search).get('test');
  return t === 'oom-build' || t === 'oom-export' || t === 'hang-kernel' || t === 'oom-preview' || t === 'oom-view' || t === 'no-new-context' ? t : undefined;
})();

let hasPhoto = false;
let photoFile: File | null = null;
/** The photo's size in pixels once it is read: a project file records it as the photo's crop (PJ-14). */
let photoSize: { width: number; height: number } | null = null;
let aspect = 1;
let checked: { id: number; job: string } | null = null;
/** WR-21: the sizes of the checked job's files. */
let files: BuildSummary['files'] | null = null;
let exporting = false;
let relayWritable: FileSystemWritableFileStream | null = null;
let relayHandle: FileSystemFileHandle | null = null;
let debounce = 0;
/** WR-32: the build worker crashed; the photo is decoded again, but the same job is not rebuilt on its own. */
let afterCrash = false;
/** BJ-08: the timer on the build worker's call into the parts kernel, while one runs. */
let kernelTimer = 0;
/** RF-01: what the shape's checks said of the settings last: accepted, refused only for the triangle count ('over'), or refused. */
let outcome: CheckOutcome['state'] = 'accepted';
/** RF-03: the photo now chosen, as photoKey names it (the same file, or the same preset's picture); null with none. */
let photoName: string | null = null;
/** RF-04: each setting's last accepted value, for the slider ends that follow it. */
const accepted = new AcceptedValues();
/** AT-01 to AT-04: Auto tone's search, its line and Undo. */
const autoTone = new AutoToneState();
/** AT-02: the worker of the search that runs, its own, so that the page stays usable; ended once the search is over or stops. */
let toneWorker: Worker | null = null;
/** AT-31: the face finder's cascade once loaded, which the page keeps. */
let faceFinder: ArrayBuffer | null = null;

/** UI-31: one build at a time, and only the newest settings count. */
const builds = new LatestOnly<BuildParams>((id, params) => {
  showStatus(params.shape === 'nightlight' ? 'Building and checking… (a few seconds)' : 'Building and checking… (about 10 to 20 s for the default size)');
  showList('checks', []);
  buildWorker.postMessage({ kind: 'build', id, params } satisfies ToWorker);
});
/** UI-30, UI-31: one preview at a time; while a slider moves, each coarse preview is shown as it ends. PP-02: Print pitch goes to the preview alone. */
const previews = new LatestOnly<{ params: BuildParams; coarse: boolean }>((id, job) => {
  previewWorker.postMessage({ kind: 'preview', id, params: job.params, coarse: job.coarse, printPitch } satisfies ToWorker);
});

// ---- Choices (UI-24): a row of buttons is a group of radio inputs; a switch is a checkbox.

const radios = (name: string) => document.querySelectorAll<HTMLInputElement>(`input[type=radio][name="${name}"]`);

function choice(name: string): string {
  for (const r of radios(name)) if (r.checked) return r.value;
  return '';
}

function setChoice(name: string, value: string): void {
  for (const r of radios(name)) r.checked = r.value === value;
}

function disableChoice(name: string, disabled: boolean): void {
  for (const r of radios(name)) r.disabled = disabled;
}

const isOn = (id: string) => $<HTMLInputElement>(id).checked;

const shape = (): BuildParams['shape'] => {
  const v = choice('shape');
  return v === 'nightlight' || v === 'dome' || v === 'colour' ? v : 'cylinder';
};

/** Empty or non-numeric boxes become NaN, which the build refuses with the rule that applies. */
function num(id: string): number {
  const text = $<HTMLInputElement>(id).value.trim();
  return text === '' ? NaN : Number(text);
}

// ---- Sliders (UI-20 to UI-23).

const pairs = new Map<string, SliderPair>();
const fieldOf = (id: string) => $(id).closest<HTMLElement>('.field')!;

/**
 * A setting's value for the ends that follow it; the lamp's range comes from
 * the preview (PV-21). RF-04: while a refusal shows beside the setting, its
 * last accepted value, or its default until it has had one.
 */
function settingValue(id: string): number {
  if (id === 'lamp-lo') return preview ? preview.lampRange[0] : NaN;
  if (id === 'lamp-hi') return preview ? preview.lampRange[1] : NaN;
  return accepted.value(id, num(id), () => defaultValue(id));
}

/** RF-04: a setting's default as a number; for the slots' ends, the ends that follow the neck as it stands (DM-101, DM-102). */
function defaultValue(id: string): number {
  if (id === 'dm-slots-from' || id === 'dm-slots-to') {
    const ends = slotEnds({ screwOffset: num('dm-screw-offset'), holderDepth: num('dm-holder-depth'), globeDrop: num('dm-globe-drop') });
    return id === 'dm-slots-from' ? ends.from : ends.to;
  }
  return Number(defaultText(numericSetting(id)));
}

const unitText = (s: NumericSetting) => (s.unit === '°' ? '°' : s.unit ? ` ${s.unit}` : '');

/** What a screen reader says for the slider: the value and its unit, not the position (UI-25). */
function valueText(s: NumericSetting): void {
  const text = $<HTMLInputElement>(s.id).value.trim();
  $(`${s.id}-slider`).setAttribute('aria-valuetext', text === '' ? 'empty' : `${text}${unitText(s)}`);
}

/** The slider's two ends, written under it, with their words if it has them (LK-01); only what changed is rewritten, since this runs on every move. */
function showEnds(s: NumericSetting, r: { lo: number; hi: number }): void {
  const ends = $(`${s.id}-slider`).nextElementSibling as HTMLElement;
  const lo = `${formatValue(r.lo)}${unitText(s)}`, hi = `${formatValue(r.hi)}${unitText(s)}`;
  const texts = s.endLabels ? [`${s.endLabels[0]} · ${lo}`, `${hi} · ${s.endLabels[1]}`] : [lo, hi];
  texts.forEach((text, k) => {
    const span = ends.children[k] as HTMLElement;
    if (span.textContent !== text) span.textContent = text;
  });
}

function initSliders(): void {
  for (const s of NUMERIC_SETTINGS) {
    const box = $<HTMLInputElement>(s.id);
    const range = $<HTMLInputElement>(`${s.id}-slider`);
    const r = rangeOf(s, settingValue);
    const pair = new SliderPair(range, box, r.lo, r.hi, s.integer, s.step);
    pairs.set(s.id, pair);
    if (s.marks) {
      // LK-01: marks along the slider, which the browser draws at the positions of their values.
      const list = document.createElement('datalist');
      list.id = `${s.id}-marks`;
      for (const mark of s.marks) {
        const option = document.createElement('option');
        option.value = String(positionOf(pair.scale, mark));
        option.label = `${formatValue(mark)}${unitText(s)}`;
        list.append(option);
      }
      fieldOf(s.id).append(list);
      range.setAttribute('list', list.id);
    }
    const label = document.querySelector(`label[for="${s.id}-slider"]`)?.textContent ?? s.name;
    box.setAttribute('aria-label', s.unit ? `${label}, ${s.unit === '°' ? 'degrees' : s.unit}` : label);
    const ends = document.createElement('div');
    ends.className = 'ends';
    ends.setAttribute('aria-hidden', 'true');
    ends.append(document.createElement('span'), document.createElement('span'));
    range.after(ends);
    const msg = document.createElement('div');
    msg.className = 'field-msg';
    msg.id = `${s.id}-msg`;
    msg.setAttribute('aria-live', 'polite');
    fieldOf(s.id).append(msg);
    // PJ-01, PJ-02: the reset, beside the number box; a button, so Tab reaches it and Enter or Space presses it.
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.setAttribute('autocomplete', 'off'); // PS-04
    reset.id = `${s.id}-reset`;
    reset.className = 'reset';
    reset.textContent = '↺';
    reset.title = resetLabel(s);
    reset.setAttribute('aria-label', resetLabel(s));
    reset.addEventListener('click', () => resetSetting(s));
    box.parentElement!.append(reset);
    showEnds(s, r);
    valueText(s);
    range.addEventListener('input', () => {
      pair.fromSlider();
      settingInput(s, 'moving');
    });
    range.addEventListener('change', () => settingInput(s, 'released'));
    box.addEventListener('input', () => {
      pair.fromBox();
      settingInput(s, 'typed');
    });
  }
}

/** Writes a value into a number box from the page itself (a follower, a restored value); its slider follows. */
function setBox(id: string, text: string): void {
  $<HTMLInputElement>(id).value = text;
  pairs.get(id)?.fromBox();
  const s = NUMERIC_SETTINGS.find((x) => x.id === id);
  if (s) valueText(s);
}

/** UI-23: every slider's ends follow the settings they depend on. No value is changed, but the slots' ends that follow the neck. */
function updateEnds(): void {
  followNeck(); // DM-101, DM-102
  showRanges();
  updateResets();
}

/** UI-23: each slider's ends, from the settings they follow as settingValue gives them (RF-04). */
function showRanges(): void {
  for (const s of NUMERIC_SETTINGS) {
    const r = rangeOf(s, settingValue);
    pairs.get(s.id)!.setEnds(r.lo, r.hi);
    showEnds(s, r);
  }
}

// ---- PJ-01 to PJ-03: each slider's reset.

const TONE_BOXES: Record<string, 'tMin' | 'tMax' | 'brightness' | 'contrast' | 'gamma'> = { 't-min': 'tMin', 't-max': 'tMax', brightness: 'brightness', contrast: 'contrast', gamma: 'gamma' };

/**
 * PJ-01: the value the page gives the setting for its shape when nothing has
 * been changed, as its box writes it. For the colour panel's height that is
 * the height lock proportions fits to the photo at the untouched width
 * (photoDefault), as a build writes it into the box: 68 mm for a photo of 3:2.
 */
function defaultText(s: NumericSetting): string {
  const tone = TONE_BOXES[s.id];
  if (tone) return String(TONE_FIELD_DEFAULTS[tone]);
  if (s.id === 'pv-lamp-temp') return String(lampDefaultNow()); // LK-05: for the shape and preset now chosen
  const derived = photoDefault(s.id, hasPhoto ? photoSize : null);
  return derived === null ? $<HTMLInputElement>(s.id).defaultValue : String(+derived.toFixed(2));
}

/** PJ-01: whether the value is at its default. Border thickness follows t_max by default (C-13), the lamp the shape (PV-21). */
function atDefault(s: NumericSetting): boolean {
  if (BORDER_FIELDS.includes(s.id)) return borderFollows.has(s.id);
  if (SLOT_FIELDS.includes(s.id)) return slotsFollow.has(s.id);
  if (s.id === 'pv-z') return lampZ === null;
  if (s.id === 'pv-lamp-temp') return lampFollows; // LK-06
  const text = $<HTMLInputElement>(s.id).value.trim();
  return text !== '' && Number(text) === Number(defaultText(s));
}

/** PJ-02: the button's tooltip and accessible name: the setting and its default, or what it follows (DM-101, DM-102). */
function resetLabel(s: NumericSetting): string {
  return resetName(s, () => `${defaultText(s)}${unitText(s)}`);
}

/**
 * PJ-02: a reset at its default is dimmed and does nothing, though Tab still
 * reaches it; one whose slider is off is off too. Its name follows a default
 * that follows the photo. Run after anything that changes a value or a
 * default, a height the lock fits included.
 */
function updateResets(): void {
  for (const s of NUMERIC_SETTINGS) {
    const button = document.getElementById(`${s.id}-reset`) as HTMLButtonElement | null;
    if (!button) continue;
    const at = atDefault(s);
    button.classList.toggle('at-default', at);
    button.setAttribute('aria-disabled', String(at));
    button.disabled = $<HTMLInputElement>(`${s.id}-slider`).disabled;
    const label = resetLabel(s);
    if (button.title !== label) {
      button.title = label;
      button.setAttribute('aria-label', label);
    }
  }
}

/**
 * PJ-01, PJ-03: sets one value back to its default, as a change like any
 * other: the preview follows it (UI-30), and a value another setting now
 * leaves out of range shows its refusal (UI-23). Border thickness follows
 * t_max again, and the lamp the shape's default.
 */
function resetSetting(s: NumericSetting): void {
  if (atDefault(s) || $<HTMLInputElement>(`${s.id}-slider`).disabled) return;
  if (s.id === 'pv-z') {
    lampZ = null;
    if (preview) setBox('pv-z', formatValue(Number(preview.lampDefault.toFixed(2))));
    setFieldMessages('pv-z', []);
    updateEnds();
    recolour();
    return;
  }
  if (s.id === 'pv-lamp-temp') {
    // LK-06: the default for the shape and preset now chosen, which the lamp follows again (PJ-01).
    lampFollows = true;
    setLampTemp(lampDefaultNow());
    updateResets();
    return;
  }
  if (s.group === 'lighting') {
    setBox(s.id, defaultText(s));
    lightingInput(s);
    return;
  }
  if (BORDER_FIELDS.includes(s.id)) {
    borderFollows.add(s.id);
    followTMax();
  } else if (SLOT_FIELDS.includes(s.id)) {
    slotsFollow.add(s.id);
    followNeck();
  } else {
    setBox(s.id, defaultText(s));
  }
  // With lock on, the width follows the height, from the unrounded default (PJ-01, PA-07), so the width comes back exactly.
  if (s.id === 'nl-height') heightEdited();
  if (s.id === 'cp-height') heightEdited(photoDefault(s.id, hasPhoto ? photoSize : null) ?? undefined);
  if (s.id === 't-max') followTMax();
  if (s.group === 'tone') toneChanged();
  updateEnds();
  showShape();
  geometryChanged('choice');
}

type Change = 'moving' | 'released' | 'typed' | 'choice';

function settingInput(s: NumericSetting, how: 'moving' | 'released' | 'typed'): void {
  valueText(s);
  if (s.group === 'lighting') {
    if (s.id === 'pv-lamp-temp') lampFollows = false; // LK-06: moved or typed, it stays where the user puts it
    if (how !== 'released') lightingInput(s);
    return;
  }
  if (how !== 'released') {
    if (s.id === 'nl-height' || s.id === 'cp-height') heightEdited();
    if (s.id === 't-max') followTMax();
    if (BORDER_FIELDS.includes(s.id)) borderEdited(s.id);
    if (SLOT_FIELDS.includes(s.id)) slotsEdited(s.id);
    if (s.group === 'tone') toneChanged();
    updateEnds();
    showShape();
  }
  geometryChanged(how);
}

/**
 * Any change that alters the mesh. Earlier results are stale (UI-31) and
 * export waits for the new check. While a slider moves, only the coarse
 * preview is rebuilt; letting go, typing or a choice brings the fine preview,
 * and the build once the settings settle. RF-01: a job refused only for its
 * triangle count is previewed as an accepted job is, but not built; its
 * refusal and offer stay, and Export stays off.
 */
function geometryChanged(how: Change): void {
  autoToneChanged();
  checked = null;
  files = null;
  showFileSize();
  builds.invalidate();
  clearTimeout(debounce);
  if (how !== 'moving') previews.invalidate();
  setExportEnabled();
  $('model-size').textContent = '—';
  $('model-triangles').textContent = '—';
  showOffer(null);
  const state = quickCheck();
  if (!hasPhoto || state === 'refused') return;
  if (how === 'moving') {
    if (state === 'accepted') showStatus('Previewing. The model is built and checked when you let go.');
    previews.submit({ params: readParams(), coarse: true }, false);
    return;
  }
  if (state === 'over') {
    if (how === 'typed') debounce = window.setTimeout(requestPreview, 400);
    else requestPreview();
    return;
  }
  showStatus('Waiting to build and check…');
  if (how === 'typed') {
    debounce = window.setTimeout(() => {
      requestPreview();
      requestBuild();
    }, 400);
    return;
  }
  requestPreview();
  debounce = window.setTimeout(requestBuild, 400);
}

// ---- Messages beside the settings (UI-13).

function setFieldMessages(id: string, items: { text: string; bad: boolean }[]): void {
  const msg = $(`${id}-msg`);
  msg.replaceChildren(
    ...items.map(({ text, bad }) => {
      const p = document.createElement('p');
      p.className = bad ? 'bad' : 'warn';
      p.textContent = plain(text); // RC-02: the message without its rule's ID
      return p;
    }),
  );
  fieldOf(id).classList.toggle('bad', items.some((i) => i.bad));
}

/** A refusal or warning shows in the Model section, and also beside the setting that caused it, where there is one. */
function showFieldMessages(refusal: string | null, warnings: string[]): void {
  const byId = new Map<string, { text: string; bad: boolean }[]>();
  const add = (message: string, bad: boolean) => {
    for (const s of settingsFor(message, shape())) {
      const list = byId.get(s.id) ?? [];
      list.push({ text: message, bad });
      byId.set(s.id, list);
    }
  };
  for (const w of warnings) add(w, false);
  if (refusal) add(refusal, true);
  for (const s of NUMERIC_SETTINGS) if (s.group !== 'lighting') setFieldMessages(s.id, byId.get(s.id) ?? []);
  // RF-04: while a refusal shows beside a setting its value counts as refused, and the ends that follow it keep its last accepted value.
  accepted.showRefused(refusal ? settingsFor(refusal, shape()).map((s) => s.id) : []);
  showRanges();
}

function showRefusal(message: string, pitch: number | null = null): void {
  showStatus(`Refused. ${message}`, true);
  showList('warnings', []);
  $('model-size').textContent = '—';
  $('model-triangles').textContent = '—';
  showFieldMessages(message, []);
  showOffer(pitch);
}

// ---- WR-31, WR-32: a refusal that offers a pitch has a button that applies it.

let offered: number | null = null;
const pitchBox = () => (shape() === 'cylinder' ? 'cy-pitch' : shape() === 'nightlight' ? 'nl-pitch' : shape() === 'colour' ? 'cp-pitch' : 'dm-pitch');

function showOffer(pitch: number | null): void {
  offered = pitch;
  $('offer').hidden = pitch === null;
  if (pitch !== null) $('offer-pitch').textContent = `Use a pitch of ${pitch} mm`;
}

function applyOffer(): void {
  if (offered === null) return;
  setBox(pitchBox(), String(offered));
  updateEnds();
  geometryChanged('choice');
}

/** WR-32: the smallest pitch whose triangle count falls to the warning level, worked out here when the worker cannot answer. */
function pitchUnderWarning(): number | null {
  try {
    const { shape: kind, ...s } = readParams();
    if (kind === 'cylinder') return cylinderPitchUnder(num('diameter'), num('height'), num('cy-pitch'), limits.warn, choice('repeat') === '2' ? 2 : 1);
    if (kind === 'nightlight') return panelPitchUnder(num('nl-width'), num('nl-height'), num('nl-pitch'), limits.warn);
    if (kind === 'colour') return colourPitchUnder(num('cp-width'), num('cp-height'), num('cp-pitch'), limits.warn);
    return domePitchUnder({ ...DOME_DEFAULTS, ...s } as DomeSettings, limits.warn);
  } catch {
    return null;
  }
}

/** WR-21: the file's size beside Export, before it is built. Binary STL's is exact; 3MF's is an estimate unless the mesh was small enough to measure. */
function showFileSize(): void {
  const el = $('export-size');
  if (!files) {
    el.textContent = '';
    return;
  }
  const mb = (n: number) => `${(n / 1_000_000).toFixed(n < 10_000_000 ? 2 : 1)} MB`;
  if (choice('format') === 'stl' && shape() === 'colour') el.textContent = `four STL files of ${mb(files.stl)} in all; the zip is smaller`;
  else if (choice('format') === 'stl') el.textContent = `${files.stl.toLocaleString('en-US')} bytes (${mb(files.stl)})`;
  else if (files.threemfExact) el.textContent = `${files.threemf.toLocaleString('en-US')} bytes (${mb(files.threemf)})`;
  else el.textContent = `about ${mb(files.threemf)} (an estimate)`;
}

/**
 * The shape's settings checks (slice 1 and its addenda), run here at once, so
 * a refusal shows beside its setting while the slider moves (UI-13, UI-23).
 * The build runs the same checks again. Returns what they say (RF-01):
 * 'over' is a job refused only for its triangle count, which is previewed but
 * not built. RF-03: while the settings are refused otherwise, the view keeps
 * only a preview of the shape and the photo now chosen. RF-04: the values the
 * checks accepted are kept for the ends that follow them.
 */
function quickCheck(): CheckOutcome['state'] {
  if (!hasPhoto) {
    showFieldMessages(null, []);
    showAutoTone();
    return (outcome = 'accepted'); // fit diameter and lock proportions need the photo's shape
  }
  const { shape: kind, ...settings } = readParams();
  const result = shapeOutcome(kind, settings, aspect, limits);
  if (result.state === 'accepted') {
    showList('warnings', result.warnings);
    showFieldMessages(null, result.warnings);
  } else {
    showRefusal(result.refusal.message, result.refusal instanceof PitchRefusal ? result.refusal.pitch : null);
    if (result.state === 'refused' && !keepsPreview(previewOf, chosenSubject())) emptyView(NO_PREVIEW);
  }
  accepted.checked(NUMERIC_SETTINGS.filter((s) => s.group === kind || s.group === 'tone').map((s) => [s.id, num(s.id)] as const));
  showAutoTone();
  return (outcome = result.state);
}

// ---- Preview (PV-01 to PV-44). Lighting changes only the picture on screen (PV-10).

let view: PreviewView | null = null;
let preview: PreviewData | null = null;
/** VF-01, VF-05: the last preview shown, with its shape and size, and the view's proportions then; unlike previewOf, it outlives an empty view. */
let lastViewed: ViewedModel | null = null;
let previewCoarse = false;
/** PP-03: the preview in view was built at the print's pitch. */
let previewPrint = false;
/** RF-02: the print's own pitch, when the preview in view was built at the pitch a refusal offers in its place; else null. */
let previewOver: number | null = null;
/** RF-03: the shape and the photo the preview in view was built for; null while the view is empty. */
let previewOf: PreviewSubject | null = null;
/** What the empty view says before a photo is chosen: the page's own words, read when it starts. */
let choosePhotoText = '';
/** PP-01, PP-04: Print pitch, read from this device's storage before the first preview. */
let printPitch = false;
let lampZ: number | null = null; // null: the shape's default (PV-21)
let lampShade = 30;
let lampLevel = 5;
/** LK-01: the lamp's colour temperature in kelvin. */
let lampTemp = LIGHTING_DEFAULTS.lampTemperature;
let lightS: { key: string; S: Float32Array } | null = null;

/** LK-01: the swatch beside the lamp colour temperature shows LK-02's colour. */
function showLampSwatch(): void {
  const [r, g, b] = lampSwatch(lampTemp);
  $('pv-lamp-swatch').style.backgroundColor = `rgb(${r}, ${g}, ${b})`;
  $('pv-lamp-swatch').title = `${formatValue(lampTemp)} K`;
}

/** LK-06: the lamp follows its default until the user moves it or types a value; from when the page opens, and after its reset. */
let lampFollows = true;

/** LK-05: the lamp's default for the shape and the dome's preset now chosen. */
function lampDefaultNow(): number {
  return lampDefault(shape(), bodyPreset(presetChoice().value)?.id ?? null);
}

/** The lamp's temperature set by the page itself: its box and slider, its swatch and the lit preview follow. */
function setLampTemp(kelvin: number): void {
  lampTemp = kelvin;
  setBox('pv-lamp-temp', String(kelvin));
  setFieldMessages('pv-lamp-temp', []);
  showLampSwatch();
  recolour();
}

/** LK-06: while the lamp follows its default, it takes the default of the shape and preset now chosen (LK-05). */
function followLamp(): void {
  const kelvin = lampDefaultNow();
  if (lampFollows && kelvin !== lampTemp) setLampTemp(kelvin);
}
/** A project just opened keeps its lamp position through its shape's first preview (PJ-11). */
let keepLamp = false;

function readLighting(): Lighting {
  return {
    backlight: isOn('pv-backlight'),
    level: lampLevel,
    lampTemperature: lampTemp,
    filamentColour: $<HTMLInputElement>('pv-filament-colour').value,
    lampInPlace: isOn('pv-lamp'),
    lampZ,
    socketShade: lampShade,
  };
}

/** Works out every vertex's colour on the CPU and redraws (PV-11: a lighting change within 0.2 s). */
function recolour(newMesh = false): void {
  if (!view || !preview) return;
  const t0 = performance.now();
  const lighting = readLighting();
  const lit = lighting.backlight && lighting.lampInPlace;
  let S: Float32Array | null = null;
  if (lit) {
    // DM-85: the dome's bulb has no position or socket shade to change, so its S lasts as long as its mesh.
    const key = preview.bulb ? 'bulb' : `${lighting.lampZ}|${lighting.socketShade}`;
    if (newMesh || !lightS || lightS.key !== key) lightS = { key, S: previewLight(preview, lighting) };
    S = lightS.S;
  }
  // PM-01, PM-02: the colours of every face the view draws, the smooth face and the turned half among them.
  const colours = colourSets(preview, lighting, S);
  if (newMesh) view.setMesh(preview, colours);
  else view.setColours(colours);
  view.setLamp(lit && !preview.bulb ? lampPosition(preview, lighting.lampZ) : null); // PV-35; none for the dome (DM-85)
  view.setBackground(!lighting.backlight ? UNLIT_BACKGROUND : lighting.lampInPlace ? LAMP_BACKGROUND : PLAIN_BACKGROUND);
  view.render();
  const ms = performance.now() - t0;
  // PP-03: "(the print's)" after the pitch while the preview is at the print's pitch; the coarse grid's words while a slider or the photo moves.
  // RF-02: "(the print's <p> mm is over the limit)" while the pitch a refusal offers took the print's place.
  // PM-03: the triangles the preview builds, and "(half the wall, drawn twice)" for a twice-round wall built half (PM-02).
  // CO-37: while Print pitch is off, the colour panel's colours are shown blended, and the line says so.
  const blended = preview.shape === 'colour' && !previewPrint && !printPitch;
  $('pv-status').textContent = previewLine(preview.pitch, preview.indices.length / 3, ms, { coarse: previewCoarse ? (dragFrame ? 'photo' : 'slider') : null, blended, print: previewPrint, over: previewOver, half: preview.halfTurn !== undefined });
}

/** RF-03: the shape and the photo now chosen; null with no photo. */
function chosenSubject(): PreviewSubject | null {
  return photoName === null ? null : { shape: shape(), photo: photoName };
}

/**
 * The view and its line emptied, the view saying `text`: the page's words
 * before a photo is chosen, or RF-03's while a setting is refused and the
 * preview in view was of another shape or photo.
 */
function emptyView(text: string): void {
  preview = null;
  previewOf = null;
  view?.clearMesh();
  $('preview-empty').textContent = viewStoppedNow ? VIEW_STOPPED : text; // GM-02's sentence stays
  $('preview-empty').hidden = false;
  $('preview-buttons').hidden = true;
  $('pv-status').textContent = '';
}

// ---- PP-01 to PP-05: Print pitch.

/** PP-01, PP-04: turns Print pitch on or off, as the pill shows and this device remembers. */
function setPrintPitch(on: boolean): void {
  printPitch = on;
  savePrintPitch(store, on);
  $('pv-print-pitch').setAttribute('aria-pressed', String(on));
}

/** PP-05's sentence under the preview, or none. */
function showPitchNote(note: string | null): void {
  const el = $('pv-pitch-note');
  el.textContent = note ?? '';
  el.hidden = note === null;
}

/**
 * PM-04: the 3D view reported that it is out of memory, and holds no mesh. With Print pitch on, PP-05: it turns off, with
 * its sentence, and the preview is built again at PV-07's pitch. With it off, PM-04's sentence under the view.
 */
function viewOutOfMemory(): void {
  const next = afterViewOutOfMemory(printPitch);
  preview = null;
  previewOf = null;
  $('pv-status').textContent = '';
  setPrintPitch(next.printPitch);
  showPitchNote(next.note);
  if (next.again) requestPreview();
}

/** GM-02: the 3D view stopped, no new drawing context to be had. */
let viewStoppedNow = false;

/**
 * GM-02: the browser gave the view no new drawing context. The view says so in its place, and the page goes on
 * without it: the settings, the build, the checks and Export work as before.
 */
function viewStopped(): void {
  viewStoppedNow = true;
  view = null;
  preview = null;
  previewOf = null;
  showPitchNote(null);
  $('preview-empty').textContent = VIEW_STOPPED;
  $('preview-empty').hidden = false;
  $('preview-buttons').hidden = true;
  $('pv-status').textContent = '';
}

/** PP-05: a preview at the print's pitch that ran out of memory, or a lost drawing context, turns Print pitch off; the preview is built again at PV-07's pitch. */
function previewFailed(failure: PreviewFailure | null): void {
  const next = afterPreviewFailure(printPitch, failure);
  if (!next.again) return;
  setPrintPitch(next.printPitch);
  showPitchNote(next.note);
  requestPreview();
}

function showLampWhere(): void {
  if (!preview) return;
  $('pv-lamp-where').textContent =
    preview.shape === 'dome' ? '' // DM-85: the dome has no lamp position
    : preview.shape === 'nightlight' ? "Above the bed, on the clip's axis."
    : preview.shape === 'colour' ? "Behind the white side, on the panel's center line, from the panel's back. It shines every way."
    : 'Above the bottom, on the axis.';
}

/**
 * A lighting value typed or slid. The core never sees these, so the page
 * checks them itself: a value outside its range is refused, giving the
 * reason, and the preview keeps the last value it accepted (UA-03).
 */
function lightingInput(s: NumericSetting): void {
  if (s.id === 'pv-z' && !preview) return;
  const v = num(s.id);
  const problem = checkValue(s, v, rangeOf(s, settingValue));
  setFieldMessages(s.id, problem ? [{ text: problem, bad: true }] : []);
  if (!problem) {
    if (s.id === 'pv-z') lampZ = v;
    else if (s.id === 'pv-shade') lampShade = v;
    else if (s.id === 'pv-lamp-temp') {
      lampTemp = v;
      showLampSwatch();
    } else lampLevel = v;
  }
  recolour();
  updateResets();
}

/** VF-04: a view button, which keeps the user's zoom, or Reset view (UI-11), which does not. */
function setView(name: ViewName, reset = false): void {
  if (view && preview) view.look(viewFrom(name, preview, view.aspect, reset ? null : view.camera));
}

/**
 * VF-01, VF-02, VF-05: a preview has come into the view, after `last`, the last one shown, or null before the first. The
 * view starts again, moves back so that the whole model shows, or stays. The same is asked when the view's own size
 * changes; `last` is then the preview in view, as it was shown before.
 */
function moveView(last: ViewedModel | null): void {
  if (!view || !preview) return;
  lastViewed = viewedModel(preview, previewOf?.photo ?? null, view.aspect);
  const now = view.camera, next = viewAfter(last, lastViewed, preview, now);
  if (next !== now) view.look(next);
}

// ---- DM-93 to DM-96: moving the dome's photo round the sphere.

/** DM-93: Move photo starts pressed, and is not a job setting. */
let movePressed = true;
/** DM-94: the photo frame the page holds while the photo is dragged, and the angles read off it; null between drags. */
let dragFrame: PhotoFrame | null = null;
let dragPlacement: Placement | null = null;

/** The three angles in their number boxes. */
function boxPlacement(): Placement {
  return { facingAngle: num('dm-facing'), faceTilt: num('dm-tilt'), photoTurn: num('dm-turn') };
}

/** Writes the three angles in their boxes; their sliders follow. */
function showPlacement(p: Placement): void {
  setBox('dm-facing', formatValue(p.facingAngle));
  setBox('dm-tilt', formatValue(p.faceTilt));
  setBox('dm-turn', formatValue(p.photoTurn));
}

/** DM-93: the Move photo button, and the words under the preview, for the dome only. */
function showMovePhoto(): void {
  const dome = shape() === 'dome';
  const button = $<HTMLButtonElement>('pv-move');
  button.hidden = !dome;
  button.setAttribute('aria-pressed', String(movePressed));
  $('pv-move-hint').hidden = !(dome && movePressed);
  $('pv-drag-hint').hidden = dome && movePressed;
}

/** Whether the angles in the boxes place a photo: each a number within its range (DM-06, DM-09, DM-92). */
function placementValid(p: Placement): boolean {
  const within = (id: string, v: number) => {
    const s = numericSetting(id);
    return Number.isFinite(v) && v >= s.lo && v <= s.hi;
  };
  return within('dm-facing', p.facingAngle) && within('dm-tilt', p.faceTilt) && within('dm-turn', p.photoTurn);
}

/** DM-94, DM-95: each step of a drag shows the angles read off the frame, to 0.1°, and the coarse preview follows (UI-30). */
function photoDragged(): void {
  if (!dragFrame) return;
  dragPlacement = placementOf(dragFrame);
  showPlacement(roundedPlacement(dragPlacement));
  geometryChanged('moving');
}

/** DM-93 (a) and (b), held as DM-94 says; the job takes the rounded angles when the drag ends. */
const photoDrag: PhotoDrag = {
  enabled: () => movePressed && shape() === 'dome' && hasPhoto && preview?.shape === 'dome' && placementValid(boxPlacement()),
  start: () => {
    dragFrame = photoFrame(boxPlacement());
  },
  move: (from, to) => {
    if (!dragFrame) return;
    dragFrame = moveFrame(dragFrame, from, to);
    photoDragged();
  },
  turn: (axis, angle) => {
    if (!dragFrame || angle === 0) return;
    dragFrame = turnFrame(dragFrame, axis, angle);
    photoDragged();
  },
  end: () => {
    if (!dragFrame) return;
    // DM-94: each angle rounded to 0.1°, and the photo placed again from them; the job holds only the three settings.
    const moved = dragPlacement !== null;
    const p = roundedPlacement(placementOf(dragFrame));
    dragFrame = null;
    dragPlacement = null;
    if (!moved) return; // a press and release without a move changes nothing
    showPlacement(p);
    updateResets();
    geometryChanged('released');
  },
};

/** A drag still under way when another photo comes, or none, ends with the photo it moved: that photo's angles are no longer the job's (MP-11). */
function dropDrag(): void {
  dragFrame = null;
  dragPlacement = null;
}

/** DM-96: Reset position puts the photo back where it starts: the preset's placement, or the defaults. */
function resetPosition(): void {
  showPlacement(startPlacement(bodyPreset(presetChoice().value)));
  for (const id of ['dm-facing', 'dm-tilt', 'dm-turn']) setFieldMessages(id, []);
  updateEnds();
  showShape();
  geometryChanged('choice');
}

function receivePreview(data: PreviewData, ms: number, coarse: boolean, print: boolean, over: number | null): void {
  if (!view) return;
  const shapeChanged = lastViewed?.shape !== data.shape;
  // VF-01: an empty view is of no photo, so one that comes after it counts as another.
  const last = lastViewed && { ...lastViewed, photo: previewOf?.photo ?? null };
  preview = data;
  previewCoarse = coarse;
  previewPrint = print;
  previewOver = over;
  // RF-03: a change of photo makes every earlier preview stale (usePhoto), so this one is of the photo now chosen.
  previewOf = photoName === null ? null : { shape: data.shape, photo: photoName };
  view.setSphere(data.sphere ?? null); // DM-93: the dome's sphere, which a drag can move the photo round
  // PV-21: a new shape starts with its own lamp default. Otherwise the lamp stays where it was put (UI-23),
  // as it does where a project just opened put it.
  if (shapeChanged && !keepLamp) lampZ = null;
  keepLamp = false;
  if (lampZ === null) setBox('pv-z', formatValue(Number(data.lampDefault.toFixed(2))));
  updateEnds();
  if (lampZ !== null && !data.bulb) {
    const s = numericSetting('pv-z');
    const problem = checkValue(s, num('pv-z'), rangeOf(s, settingValue));
    setFieldMessages('pv-z', problem ? [{ text: `${problem}. The preview puts the lamp at the nearer end until you move it.`, bad: true }] : []);
  } else {
    setFieldMessages('pv-z', []);
  }
  showLampWhere();
  $('pv-below').hidden = !data.below;
  $('preview-buttons').hidden = false;
  $('preview-empty').hidden = true;
  recolour(true);
  moveView(last); // PV-41, VF-01, VF-05
  $('pv-status').textContent += ` Geometry built in ${ms.toFixed(0)} ms.`;
}

// ---- The Tone section: shared by every shape (FC-02). The browser keeps only which profile is in use (FC-03, TP-01).

/** Local storage, or nothing when the browser blocks it; the page then works without remembering. */
const store: KeyValueStore | null = (() => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
})();
// TP-01: the tone values that an earlier version kept are removed as the page opens, unread; the profile in use stays.
forgetToneValues(store);
/** SF-20: the saved filament profiles, which every open tab of the site shares, and the ones this page uses: the white (C-10) and the color panel's three (CO-06). */
const filaments = new SavedFilaments(store);
/** TB-01 to TB-09: the side panels' tabs, from when the page starts. */
let tabs: PanelTabs | null = null;
/** PG-01: the last passing build's facts for its printing guide. */
let guideFacts: GuideFacts | null = null;

/**
 * PG-01: saves `<job>-printing-guide.txt` for the chosen export format, UTF-8 with line feeds (WR-20). PG-09: its
 * Light line names the lamp colour temperature the preview shows now.
 */
async function saveGuide(): Promise<void> {
  if (!guideFacts) return;
  const text = printingGuide(guideFacts, choice('format') === 'stl' ? 'stl' : '3mf', lampTemp);
  try {
    const said = await saveText(guideFileName(guideFacts.job), text, 'Printing guide');
    if (said) showExportStatus(said);
  } catch (error) {
    showExportStatus(`The printing guide could not be written: ${String(error instanceof Error ? error.message : error)}`, true);
  }
}
const GENERIC_OPTION = 'generic-white';
const savedOption = (name: string) => `saved:${name}`;

/** A drop-down's options, each a value and its text, and the one chosen. The options are written only when they change. */
function fillSelect(id: string, options: [string, string][], chosen: string): void {
  const select = $<HTMLSelectElement>(id);
  if (JSON.stringify([...select.options].map((o) => [o.value, o.textContent])) !== JSON.stringify(options)) {
    select.replaceChildren(
      ...options.map(([value, label]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        return option;
      }),
    );
  }
  select.value = chosen;
}

/** C-10, FC-41: the generic white, then the saved white profiles; the one in use is chosen. */
function fillProfiles(): void {
  const saved = filaments.whites.profiles.map((p): [string, string] => [savedOption(p.name), profileLabel(p)]);
  fillSelect('tone-profile', [[GENERIC_OPTION, 'Generic white (provisional)'], ...saved], filaments.used === null ? GENERIC_OPTION : savedOption(filaments.used));
}

function readToneFields(): ToneFields {
  return {
    tMin: $<HTMLInputElement>('t-min').value,
    tMax: $<HTMLInputElement>('t-max').value,
    brightness: $<HTMLInputElement>('brightness').value,
    contrast: $<HTMLInputElement>('contrast').value,
    gamma: $<HTMLInputElement>('gamma').value,
    polarity: choice('polarity') === 'negative' ? 'negative' : 'positive',
    curve: choice('tone-curve') as ToneCurve,
    profile: filaments.used,
  };
}

function applyToneFields(fields: ToneFields): void {
  setBox('t-min', fields.tMin);
  setBox('t-max', fields.tMax);
  setBox('brightness', fields.brightness);
  setBox('contrast', fields.contrast);
  setBox('gamma', fields.gamma);
  setChoice('polarity', fields.polarity);
  setChoice('tone-curve', fields.curve);
  filaments.use(fields.profile);
  fillProfiles();
  followTMax();
  updateEnds();
}

/** FC-04, FC-05: the light ratio beside the profile, and the note beside a Linear curve with a stored profile. */
function showToneNotes(): void {
  $('light-ratio').textContent = `Light ratio ${lightRatioText(lightRatio(profileFrom(filaments.white()), num('t-min'), num('t-max')))}`;
  $('linear-note').hidden = !(filaments.used !== null && choice('tone-curve') === 'linear');
  updateSavedFilaments(); // SF-16
}

/**
 * Any change in the Tone section: remember the profile in use, and only that (FC-03, TP-01), and update its notes.
 * TP-04: a preset in force follows a change of filament.
 */
function toneChanged(): void {
  saveProfileInUse(store, filaments.used);
  showToneNotes();
  followFilament();
  followCurve(); // DC-03
}

/**
 * Runs something that may change the saved profiles or the ones in use, and
 * lets the rest of the page follow (SF-16, SF-20): its lists, its notes and
 * the saved profiles' section. If the job now uses another profile, or the
 * same one under a new name (SF-11), it is built again.
 */
function changeFilaments<T>(work: () => T): T {
  const inUse = () => [JSON.stringify(filaments.white()), JSON.stringify(filaments.slotSpecs())];
  const [white, slots] = inUse();
  const result = work();
  const [whiteNow, slotsNow] = inUse();
  fillProfiles();
  fillSlots();
  if (whiteNow !== white) toneChanged();
  else updateSavedFilaments();
  if (slotsNow !== slots) {
    showTrio();
    colourStatus('');
  }
  if (whiteNow !== white || (slotsNow !== slots && shape() === 'colour')) geometryChanged('choice');
  return result;
}

/** FC-03: slice 1's defaults and the generic white profile. Saved profiles stay. */
function resetTone(): void {
  applyToneFields({ ...TONE_FIELD_DEFAULTS });
  toneChanged();
  showShape();
  geometryChanged('choice');
}

/** The Tone section, C-04 to C-10, shared by the three shapes. */
function readTone(): ToneParams {
  return {
    tMin: num('t-min'),
    tMax: num('t-max'),
    curve: choice('tone-curve') as ToneCurve,
    polarity: choice('polarity') === 'negative' ? 'negative' : 'positive',
    brightness: num('brightness'),
    contrast: num('contrast'),
    gamma: num('gamma'),
    profile: filaments.white(),
  };
}

// ---- Auto tone (AT-01 to AT-05): a search for the brightness, contrast and gamma that show the most detail.

/** The settings of AT-10 that the search uses, with the three it varies, as one string: Undo stands for them (AT-04). */
const toneInForce = () => JSON.stringify([readToneFields(), filaments.white()]);
/** AP-01: version 1.3's search for a planet map on the dome, the search for photos and art everywhere else. */
const whichSearch = () => toneSearchFor(shape(), choice('dm-kind'));
/** AT-02: everything the search uses: the photo, the shape and the tone settings, and which search runs (AP-01). */
const searchUses = () => JSON.stringify([photoName, shape(), toneInForce(), whichSearch()]);
const TONE_VALUE_IDS = ['brightness', 'contrast', 'gamma'] as const;

function toneBoxTexts(): ToneTexts {
  return { brightness: $<HTMLInputElement>('brightness').value, contrast: $<HTMLInputElement>('contrast').value, gamma: $<HTMLInputElement>('gamma').value };
}

/** AT-03, AT-04: sets the three values as typing them would. */
function typeTone(values: ToneTexts): void {
  for (const id of TONE_VALUE_IDS) {
    $<HTMLInputElement>(id).value = values[id];
    pairs.get(id)!.fromBox();
    settingInput(numericSetting(id), 'typed');
  }
}

/**
 * AT-01: the button is off with no photo, or while a setting the search uses holds a value the page refuses: one
 * outside its range, or one with a refusal beside it. Undo stands beside it after a change (AT-04); the line under it.
 */
function showAutoTone(): void {
  const refused = ['t-min', 't-max', ...TONE_VALUE_IDS].some((id) => !inItsRange(id) || fieldOf(id).classList.contains('bad'));
  $<HTMLButtonElement>('auto-tone').disabled = !hasPhoto || refused;
  $('auto-tone-undo').hidden = !autoTone.canUndo;
  setText($('auto-tone-status'), autoTone.line);
}

/** AT-02, AT-04: after any change, a search whose photo, shape or settings changed stops; Undo goes once a tone setting changes. */
function autoToneChanged(): void {
  if (autoTone.changed(searchUses(), toneInForce())) endToneSearch();
  showAutoTone();
}

function endToneSearch(): void {
  toneWorker?.terminate();
  toneWorker = null;
}

/**
 * AT-02: the search runs in a worker of its own, which reads the photo as the others do. A press while it runs does
 * nothing. AT-31: with Favor faces on, the face finder's cascade goes with it, loaded first if it is not yet. AP-01:
 * the worker runs the search for this shape and photo kind.
 */
function pressAutoTone(): void {
  if (!photoFile || $<HTMLButtonElement>('auto-tone').disabled) return;
  const favor = $<HTMLInputElement>('favor-faces').checked;
  const search = whichSearch();
  const id = autoTone.press(searchUses(), favor, search);
  if (id === null) return;
  showAutoTone();
  const photo = photoFile, tone = readTone();
  void (favor ? faceFinderBytes() : Promise.resolve(null)).then((finder) => {
    if (!autoTone.runs(id)) return; // it stopped while the cascade was loading (AT-02)
    const worker = (toneWorker = newWorker());
    worker.onmessage = (event: MessageEvent) => {
      const message = event.data as FromWorker;
      if (message.kind === 'auto-tone-result') toneSearched(worker, message.id, message.result);
    };
    worker.onerror = () => toneSearched(worker, id, null);
    worker.postMessage({ kind: 'photo', file: photo } satisfies ToWorker);
    worker.postMessage({ kind: 'auto-tone', id, tone, finder, search } satisfies ToWorker);
  });
}

/**
 * AT-31: the face finder's cascade, from beside the page: loaded when Auto tone first runs with Favor faces on, and
 * kept. Null while it cannot be loaded, when the search runs as if Favor faces were off.
 */
async function faceFinderBytes(): Promise<ArrayBuffer | null> {
  if (faceFinder) return faceFinder;
  try {
    const response = await fetch(FACE_FINDER_FILE);
    if (!response.ok) return null;
    faceFinder = await response.arrayBuffer();
    return faceFinder;
  } catch {
    return null;
  }
}

/**
 * AT-03, AP-09: the search is over. Its values are set, and Undo stands beside the button: for a planet map with a
 * gain of 1% or more, for photos and art unless the three boxes already hold them.
 */
function toneSearched(worker: Worker, id: number, result: AutoToneResult | PhotoToneResult | null): void {
  if (worker !== toneWorker) return;
  endToneSearch();
  const before = toneBoxTexts();
  const values = autoTone.finished(id, result, before);
  if (values) {
    typeTone(values);
    autoTone.set(before, toneInForce());
  }
  showAutoTone();
}

/** AT-04: the three values back as they were before Auto tone changed them. */
function undoAutoTone(): void {
  const values = autoTone.undo();
  if (!values) return;
  typeTone(values);
  autoTone.back(values);
  showAutoTone();
}

// ---- The Colour filaments section (CO-06, CO-22, CO-52, CO-63, CO-74).

const BUILTIN_ORDER = ['cyan', 'magenta', 'yellow'] as const;
const slotValue = (c: SlotChoice) => (c.kind === 'builtin' ? `builtin:${c.colour}` : c.kind === 'saved' ? `saved:${c.name}` : 'picked');

/** Each slot's list: the built-ins, the saved colour profiles, and a picked colour. */
function fillSlots(): void {
  const builtin = BUILTIN_ORDER.map((c): [string, string] => [`builtin:${c}`, `${c[0].toUpperCase()}${c.slice(1)} (built-in, provisional)`]);
  const saved = filaments.colours.profiles.map((p): [string, string] => [`saved:${p.name}`, profileLabel(p)]);
  filaments.slots.forEach((c, k) => {
    fillSelect(`cf-slot${k + 1}`, [...builtin, ...saved, ['picked', 'Picked color']], slotValue(c));
    if (c.kind === 'picked') $<HTMLInputElement>(`cf-pick${k + 1}`).value = c.hex.toLowerCase();
  });
}

function slotChanged(k: number): void {
  const value = $<HTMLSelectElement>(`cf-slot${k + 1}`).value;
  const choice: SlotChoice = value.startsWith('builtin:') ? { kind: 'builtin', colour: value.slice(8) as keyof typeof BUILTIN_HEX }
    : value.startsWith('saved:') ? { kind: 'saved', name: value.slice(6) }
    : { kind: 'picked', hex: normalHex($<HTMLInputElement>(`cf-pick${k + 1}`).value) };
  changeFilaments(() => filaments.chooseSlot(k, choice));
}

/** CO-52: a picked colour; the swatch and checks follow at once, the build when the picker is closed. */
function pickChanged(k: number, settled: boolean): void {
  if (filaments.slots[k].kind !== 'picked') return;
  filaments.chooseSlot(k, { kind: 'picked', hex: normalHex($<HTMLInputElement>(`cf-pick${k + 1}`).value) });
  showTrio();
  if (settled) geometryChanged('choice');
}

/** CO-22: the hue wheel, with each filament's colour through 0.4 mm placed at its OKLCh hue, further out for more chroma. */
function drawWheel(trio: TrioCheck | null): void {
  const canvas = $<HTMLCanvasElement>('cf-wheel');
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(160 * dpr);
  canvas.height = Math.round(160 * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  const cx = 80, cy = 80, R = 66;
  for (let d = 0; d < 360; d += 5) {
    const h = ((d + 2.5) * Math.PI) / 180;
    ctx.beginPath();
    ctx.arc(cx, cy, R, (-d * Math.PI) / 180, (-(d + 5.5) * Math.PI) / 180, true); // hue runs anticlockwise
    ctx.lineWidth = 9;
    ctx.strokeStyle = hexOf(oklabInverse(0.75, 0.12 * Math.cos(h), 0.12 * Math.sin(h)));
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, 2 * Math.PI);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.strokeStyle = '#888';
  ctx.lineWidth = 1;
  ctx.stroke();
  trio?.hues.forEach((hue, k) => {
    const a = (hue.h * Math.PI) / 180, r = (R - 12) * Math.min(1, hue.C / 0.2);
    const x = cx + r * Math.cos(a), y = cy - r * Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(x, y);
    ctx.strokeStyle = '#888';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, 2 * Math.PI);
    ctx.fillStyle = hue.hex;
    ctx.fill();
    ctx.strokeStyle = '#222';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#000';
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(k + 1), x, y);
  });
}

/** CO-19 to CO-22 on the chosen filaments, beside them (CO-74), with the swatches and the wheel. */
function showTrio(): void {
  $('cf-picked-note').hidden = !filaments.slots.some((c) => c.kind === 'picked');
  for (let k = 0; k < 3; k++) $(`cf-pick${k + 1}-row`).hidden = filaments.slots[k].kind !== 'picked';
  let trio: TrioCheck | null = null;
  let problem: string | null = null;
  try {
    trio = checkTrio(filaments.slotSpecs().map(slotProfile));
  } catch (error) {
    problem = error instanceof Refusal ? error.message : String(error);
  }
  const list = $('cf-messages');
  list.replaceChildren();
  const item = (text: string, bad: boolean) => {
    const li = document.createElement('li');
    li.textContent = plain(text);
    if (bad) li.className = 'bad';
    list.append(li);
  };
  if (problem) item(problem, true);
  if (trio?.refusal) item(trio.refusal, true);
  for (const w of trio?.warnings ?? []) item(w, false);
  for (let k = 0; k < 3; k++) $(`cf-swatch${k + 1}`).style.backgroundColor = trio ? trio.hues[k].hex : 'transparent';
  drawWheel(trio);
  $('cf-wheel-text').textContent = trio
    ? `Hues ${trio.hues.map((h, k) => `${k + 1}: ${h.h.toFixed(0)}°`).join(', ')}. Gaps ${trio.gaps.map((g) => `${g.toFixed(0)}°`).join(', ')}; ` +
      `the largest is ${trio.largestGap.toFixed(1)}°. Further out is more colorful.`
    : '';
}

/** SF-31: what Save as profile did, under the three filaments, until they change. */
function colourStatus(text: string): void {
  $('cf-status').textContent = text;
}

/** CO-63: a picked colour saved as a colour profile, and chosen for its slot in place of the picked colour. */
function keepPicked(k: number): void {
  const c = filaments.slots[k];
  if (c.kind !== 'picked') return;
  const name = changeFilaments(() => {
    const saved = filaments.add(pickedProfileSpec(c.hex));
    filaments.chooseSlot(k, { kind: 'saved', name: saved });
    return saved;
  });
  colourStatus(`Saved the picked color as "${name}", now filament ${k + 1}.`);
}

// C-13: a border thickness equals t_max and follows it until the user edits
// it. Emptying the box makes it follow t_max again.
const BORDER_FIELDS = ['border-thickness', 'dm-border-thickness', 'cp-border-thickness'];
const borderFollows = new Set(BORDER_FIELDS);

function followTMax(): void {
  const text = $<HTMLInputElement>('t-max').value;
  for (const id of borderFollows) setBox(id, text);
}

function borderEdited(id: string): void {
  if ($<HTMLInputElement>(id).value.trim() === '') borderFollows.add(id);
  else borderFollows.delete(id);
}

/** Left out while the box follows t_max, so the core uses t_max itself. */
function borderThickness(id: string): number | undefined {
  return borderFollows.has(id) ? undefined : num(id);
}

// DM-101, DM-102: the slots' ends follow the neck, from the lip's bottom to 2 mm above the joint, until the user edits
// them. Emptying a box, or its reset, makes it follow again (PJ-01).
const SLOT_FIELDS = ['dm-slots-from', 'dm-slots-to'];
const slotsFollow = new Set(SLOT_FIELDS);

/** Writes the ends the neck gives into the boxes that follow it. */
function followNeck(): void {
  const ends = slotEnds({ screwOffset: num('dm-screw-offset'), holderDepth: num('dm-holder-depth'), globeDrop: num('dm-globe-drop') });
  if (!Number.isFinite(ends.from) || !Number.isFinite(ends.to)) return;
  if (slotsFollow.has('dm-slots-from')) setBox('dm-slots-from', formatValue(Number(ends.from.toFixed(2))));
  if (slotsFollow.has('dm-slots-to')) setBox('dm-slots-to', formatValue(Number(ends.to.toFixed(2))));
}

function slotsEdited(id: string): void {
  if ($<HTMLInputElement>(id).value.trim() === '') slotsFollow.add(id);
  else slotsFollow.delete(id);
}

/** The slots' ends for the job: left out while their boxes follow the neck, so the core follows it too. */
function followedSlots(ends: { slotsFrom: number; slotsTo: number }): Partial<Pick<DomeSettings, 'slotsFrom' | 'slotsTo'>> {
  return {
    ...(slotsFollow.has('dm-slots-from') ? {} : { slotsFrom: ends.slotsFrom }),
    ...(slotsFollow.has('dm-slots-to') ? {} : { slotsTo: ends.slotsTo }),
  };
}

/** The job: the shape's settings and Tone, with this device's triangle limits (WR-31) and any test hook (WA-04). */
function readParams(): BuildParams {
  const params = readShapeParams();
  params.limits = limits;
  if (testHook === 'oom-build' || testHook === 'hang-kernel' || testHook === 'oom-preview') params.testHook = testHook;
  return params;
}

function readShapeParams(): BuildParams {
  if (shape() === 'colour') {
    return {
      shape: 'colour',
      ...readTone(),
      width: num('cp-width'),
      height: num('cp-height'),
      lock: isOn('cp-lock'),
      fit: choice('cp-fit') as PhotoFit,
      borderWidth: num('cp-border-width'),
      borderStyle: choice('cp-border-style') === 'thin' ? 'thin' : 'thick',
      borderThickness: borderThickness('cp-border-thickness'),
      pitch: num('cp-pitch'),
      layerHeight: num('cp-layer-height'),
      tc: num('cf-tc'),
      saturation: num('cf-saturation'),
      slots: filaments.slotSpecs(),
    };
  }
  if (shape() === 'cylinder') {
    return {
      shape: 'cylinder',
      ...readTone(),
      diameter: num('diameter'),
      height: num('height'),
      pitch: num('cy-pitch'),
      fit: choice('fit') as PhotoFit,
      repeat: choice('repeat') === '2' ? 2 : 1,
      fitDiameter: isOn('fit-diameter'),
      borderWidth: num('border-width'),
      borderStyle: choice('border-style') === 'thin' ? 'thin' : 'thick',
      borderThickness: borderThickness('border-thickness'),
      divider: num('divider'),
      fitter: isOn('fitter'),
      hubHole: num('hub-hole'),
      hubWidth: num('hub-width'),
      fitterThickness: num('fitter-thickness'),
      spokeWidth: num('spoke-width'),
    };
  }
  if (shape() === 'dome') {
    const pick = <T extends string>(name: string) => choice(name) as T;
    return {
      shape: 'dome',
      ...readTone(),
      holderSize: num('dm-holder'),
      sphereDiameter: num('dm-sphere'),
      photoKind: pick<'disc' | 'map'>('dm-kind'),
      discLayout: pick<'wrap' | 'half'>('dm-layout'),
      // DM-92, DM-06, DM-09: while the photo is dragged, the angles read off the frame the page holds, unrounded (DM-94).
      ...(dragPlacement ?? boxPlacement()),
      back: pick<'border' | 'repeat'>('dm-back'),
      discCircle: pick<'auto' | 'manual'>('dm-circle'),
      circleX: num('dm-cx'),
      circleY: num('dm-cy'),
      circleRadius: num('dm-cr'),
      reliefSide: pick<'outside' | 'inside'>('dm-relief'),
      neckWall: num('dm-neck-wall'),
      ventHole: num('dm-vent'),
      capBand: num('dm-cap'),
      pitch: num('dm-pitch'),
      neckSlots: num('dm-slots'),
      slotWidth: num('dm-slot-width'),
      ...followedSlots({ slotsFrom: num('dm-slots-from'), slotsTo: num('dm-slots-to') }),
      screwOffset: num('dm-screw-offset'),
      screwReach: num('dm-screw-reach'),
      holderDepth: num('dm-holder-depth'),
      globeDrop: num('dm-globe-drop'),
      bulbDiameter: num('dm-bulb-diameter'),
      bulbLength: num('dm-bulb-length'),
      borderWidth: num('dm-border-width'),
      borderStyle: pick<'thick' | 'thin'>('dm-border-style'),
      borderThickness: borderThickness('dm-border-thickness'),
      // DM-104, DM-105: the switch is off whenever the relief side or the vent hole does not allow it (showShape).
      pointedPole: isOn('dm-pointed'),
      pointAngle: num('dm-point-angle'),
    };
  }
  return {
    shape: 'nightlight',
    ...readTone(),
    width: num('nl-width'),
    height: num('nl-height'),
    lock: isOn('nl-lock'),
    baseDiameter: num('nl-base'),
    clip: choice('nl-clip') as ClipType,
    openingAngle: num('nl-opening'),
    clipHeight: num('nl-clip-height'),
    clipWall: num('nl-wall'),
    standoff: num('nl-standoff'),
    webHeight: num('nl-web'),
    shoulder: num('nl-shoulder'),
    cornerRadius: num('nl-corner'),
    fit: choice('nl-fit') as PhotoFit,
    pitch: num('nl-pitch'),
  };
}

function setExportEnabled(): void {
  const ok = !!checked && builds.isCurrent(checked.id) && builds.idle && !exporting;
  $<HTMLButtonElement>('export').disabled = !ok;
  // PG-01: the printing guide for the job as it stands, once it has passed.
  $<HTMLButtonElement>('guide').disabled = !ok || !guideFacts;
  // PJ-10: a project needs its photo read; it saves whatever the settings are, a refused job too.
  $<HTMLButtonElement>('project-save').disabled = !hasPhoto || !photoSize;
}

/** A number box and its slider, both on or both off. */
function setDisabled(id: string, disabled: boolean): void {
  $<HTMLInputElement>(id).disabled = disabled;
  $<HTMLInputElement>(`${id}-slider`).disabled = disabled;
}

/** DM-50: the Pointed pole switch's hint, and what it says instead while the relief side or the vent hole does not allow it. */
const POINTED_HINT = 'Prints without supports: the bottom of the globe comes to a shallow point. Seen from below, the picture looks as it does on a round globe.';
const POINTED_NEEDS = 'Needs outside relief and no vent hole.';
/**
 * DM-50 v1.16: the point angle and the sphere diameter in use, for the point's rise and the supports note: a value the
 * page refuses leaves them as they were (UA-03).
 */
const pointInUse = { angle: DOME_DEFAULTS.pointAngle, sphere: DOME_DEFAULTS.sphereDiameter };
/** UA-03: whether a setting's value, as it stands, lies within its range. */
function inItsRange(id: string): boolean {
  const s = numericSetting(id);
  return checkValue(s, num(id), rangeOf(s, settingValue)) === null;
}

/** Writes a text only where it changed, so that a screen reader is not told it again. */
function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

function showShape(): void {
  const kind = shape();
  $('cylinder-settings').hidden = kind !== 'cylinder';
  $('nightlight-settings').hidden = kind !== 'nightlight';
  $('dome-settings').hidden = kind !== 'dome';
  // The colour panel (CO-74, CO-75): its own sections; Tone without curve and polarity (CO-12); four-part exports.
  const colour = kind === 'colour';
  $('colour-settings').hidden = !colour;
  $('colour-filaments').hidden = !colour;
  $('tone-colour-note').hidden = !colour;
  $('tone-curve-field').hidden = colour;
  $('polarity-field').hidden = colour;
  $('part-tone-auto').hidden = colour; // AT-01: the color panel's tone works channel by channel
  $('format-3mf-text').textContent = colour ? '3MF, four parts' : '3MF';
  $('format-stl-text').textContent = colour ? 'STL files, zipped' : 'Binary STL';
  $('format-colour-hint').hidden = !colour;
  $('cp-print-note').hidden = !colour;
  $('cp-print-note').textContent = colour ? `Print note: ${colourPrintNote(num('cp-layer-height'))}` : '';
  for (const id of ['model-bodies-label', 'model-bodies', 'model-match-label', 'model-match', 'model-match-hint']) $(id).hidden = !colour;
  setDisabled('pv-shade', colour); // CO-36: the colour panel's lamp shines every way
  // DM-85: the dome is lit by its bulb, so the page shows no lamp position or socket shade for it.
  fieldOf('pv-z').hidden = kind === 'dome';
  fieldOf('pv-shade').hidden = kind === 'dome';
  // Dome: disc settings only for a Disc, Back only for Half, the circle's values only for Manual.
  // The three angles that place the photo show for both photo kinds (DM-50).
  const disc = choice('dm-kind') === 'disc';
  $('dm-layout-field').hidden = !disc;
  $('dm-circle-field').hidden = !disc;
  $('dm-back-field').hidden = !(disc && choice('dm-layout') === 'half');
  $('dm-manual-row').hidden = !disc || choice('dm-circle') !== 'manual';
  showMovePhoto();
  // DM-50, DM-104: the pointed pole needs outside relief and no vent hole; without them its switch turns off and is
  // disabled, and its hint says so. Its angle shows under it while it is on, with how far the point rises (DM-106).
  const pointed = $<HTMLInputElement>('dm-pointed');
  const pointAllowed = choice('dm-relief') === 'outside' && !(num('dm-vent') > 0);
  if (!pointAllowed) pointed.checked = false;
  pointed.disabled = !pointAllowed;
  setText($('dm-pointed-hint'), pointAllowed ? POINTED_HINT : POINTED_NEEDS);
  $('dm-point-field').hidden = !pointed.checked;
  if (inItsRange('dm-point-angle')) pointInUse.angle = num('dm-point-angle');
  if (inItsRange('dm-sphere')) pointInUse.sphere = num('dm-sphere');
  setText($('dm-point-rise'), `At this size the point rises ${pointRise(pointInUse.sphere, pointInUse.angle).toFixed(1)} mm.`);
  // DM-53, DM-61: with no vent hole, the supports note sits beside the export button: supports, or with the pointed pole none.
  $('dm-supports').hidden = kind !== 'dome' || num('dm-vent') > 0;
  setText($('dm-supports'), supportsNote({ pointedPole: pointed.checked, pointAngle: pointInUse.angle }));
  // DM-103: under the slots, while they cross the thumb screws' band.
  $('dm-screw-note').hidden = !slotsCrossScrews({
    screwOffset: num('dm-screw-offset'),
    holderDepth: num('dm-holder-depth'),
    globeDrop: num('dm-globe-drop'),
    neckSlots: num('dm-slots'),
    ...followedSlots({ slotsFrom: num('dm-slots-from'), slotsTo: num('dm-slots-to') }),
  });
  // DM-21: the bore, lip height and neck length that follow from the mount settings (DM-20, DM-76), and the bulb in the bore (DM-77).
  const mount = mountSizes({
    holderSize: num('dm-holder'),
    neckWall: num('dm-neck-wall'),
    screwOffset: num('dm-screw-offset'),
    holderDepth: num('dm-holder-depth'),
    globeDrop: num('dm-globe-drop'),
  });
  const bulb = num('dm-bulb-diameter');
  const mm = (v: number) => `${Number(v.toFixed(2))} mm`;
  const mountText = $('dm-mount');
  const sizes = [mount.bore, mount.lipHeight, mount.neckLength].every(Number.isFinite);
  const stuck = sizes && Number.isFinite(bulb) && mount.bore < bulb;
  const bulbText = !sizes || !Number.isFinite(bulb) ? '' : stuck ? ` The ${mm(bulb)} bulb is wider than the bore and cannot pass through the neck.` : ` The ${mm(bulb)} bulb passes through it with ${mm(mount.bore - bulb)} to spare.`;
  mountText.textContent = sizes ? `Bore ${mm(mount.bore)}, lip height ${mm(mount.lipHeight)}, neck length ${mm(mount.neckLength)}.${bulbText}` : '';
  mountText.classList.toggle('bad', stuck);
  setDisabled('nl-opening', choice('nl-clip') !== 'c');
  // CY-41: with fit diameter on, the diameter shows the fitted value and photo fit is Keep proportions.
  const fitted = isOn('fit-diameter');
  $<HTMLInputElement>('diameter').readOnly = fitted;
  $<HTMLInputElement>('diameter-slider').disabled = fitted;
  disableChoice('fit', fitted);
  // CY-32, CY-62: the fitter's settings and note show only with the fitter on.
  $('fitter-settings').hidden = !isOn('fitter');
  followLamp(); // LK-06: the lamp's default follows the shape (LK-05)
  updateResets(); // PJ-02: a reset is off while its slider is
  tabs?.setShape(kind); // TB-04: the side panels' tabs follow the shape
}

/** The preview of the settings as they stand; none while they are refused for a reason other than the triangle count (RF-01, RF-03). */
function requestPreview(): void {
  if (hasPhoto && outcome !== 'refused') previews.submit({ params: readParams(), coarse: false });
}

function requestBuild(): void {
  if (!hasPhoto) return;
  checked = null;
  builds.submit(readParams());
  setExportEnabled();
}

// RC-01, RC-02: each message shows without its rule's ID, which stays in it as data.

function showStatus(text: string, bad = false): void {
  const el = $('status');
  el.textContent = plain(text);
  el.classList.toggle('bad', bad);
}

function showExportStatus(text: string, bad = false): void {
  const el = $('export-status');
  el.textContent = plain(text);
  el.classList.toggle('bad', bad);
}

function showList(id: string, items: string[], bad: (s: string) => boolean = () => false): void {
  const list = $(id);
  list.replaceChildren();
  for (const item of items) {
    const li = document.createElement('li');
    li.textContent = plain(item);
    if (bad(item)) li.className = 'bad';
    list.append(li);
  }
  if (id === 'checks') showChecksLine(items.length, items.filter(bad).length);
}

/** TB-12: the validator's one-line result in the Model tab; its list opens over the preview. */
function showChecksLine(count: number, failed: number): void {
  $('checks-line').textContent = count === 0 ? '' : failed === 0 ? `The validator passed all ${count} checks.` : `The validator failed ${failed} of ${count} checks.`;
  $('checks-line').classList.toggle('bad', failed > 0);
  $<HTMLButtonElement>('checks-show').disabled = count === 0;
  if (count === 0) showChecksBox(false);
}

function showChecksBox(open: boolean): void {
  const box = $('checks-box');
  if (box.hidden === !open) return;
  box.hidden = !open;
  if (open) $('checks-close').focus();
  else if (box.contains(document.activeElement)) $('checks-show').focus();
}

function onPreviewMessage(event: MessageEvent): void {
  const message = event.data as FromWorker;
  if (message.kind === 'preview') {
    if (previews.finished(message.id)) receivePreview(message.data, message.ms, message.coarse, message.print, message.over);
  } else if (message.kind === 'preview-refused') {
    previews.finished(message.id);
    previewFailed(message.failure); // PP-05
  }
}

/** A worker that stops with an error it did not catch (or that the browser stops) is replaced, and given the photo again. */
function onPreviewCrash(event: Event): void {
  event.preventDefault();
  previewWorker.terminate();
  previewWorker = newWorker();
  previewWorker.onmessage = onPreviewMessage;
  previewWorker.onerror = onPreviewCrash;
  previews.reset();
  if (photoFile) previewWorker.postMessage({ kind: 'photo', file: photoFile } satisfies ToWorker);
}

/**
 * Ends the build worker and starts a fresh one, with a fresh kernel, given
 * the photo again. Nothing is rebuilt on its own: the refusal and its offer
 * stay until the user changes something. An export it was writing is
 * abandoned, and no partial file remains (EX-02).
 */
function replaceBuildWorker(exportStopped: string): void {
  window.clearTimeout(kernelTimer);
  kernelTimer = 0;
  buildWorker.terminate();
  buildWorker = newWorker();
  buildWorker.onmessage = onBuildMessage;
  buildWorker.onerror = onBuildCrash;
  builds.reset();
  checked = null;
  files = null;
  showFileSize();
  if (exporting) {
    exporting = false;
    void relayWritable?.abort().catch(() => undefined); // EX-02: no partial file remains
    relayWritable = null;
    showExportStatus(exportStopped, true);
  }
  if (photoFile) {
    afterCrash = true;
    hasPhoto = false;
    buildWorker.postMessage({ kind: 'photo', file: photoFile } satisfies ToWorker);
  }
}

/**
 * WR-32: the build worker stopped without reporting, most likely for lack of
 * memory. It is replaced and given the photo again; the page says so and
 * offers a pitch, and does not build the same job again on its own.
 */
function onBuildCrash(event: Event): void {
  event.preventDefault();
  replaceBuildWorker('The export stopped: the browser ran out of memory or the worker failed. No file was saved.');
  const pitch = pitchUnderWarning();
  const offer = pitch === null ? '' : `; a pitch of ${pitch} mm brings it to ${limits.warn.toLocaleString('en-US')} triangles or fewer`;
  showRefusal(`WR-32: the build stopped, most likely because the browser ran out of memory${offer}`, pitch);
  setExportEnabled();
}

/**
 * BJ-08: a call into the parts kernel had not returned within its time limit.
 * The page ends the worker it runs in, says the build took too long and
 * offers WR-32's pitch; the next build starts a fresh worker with a fresh
 * kernel.
 */
function onKernelTooLong(limitMs: number): void {
  replaceBuildWorker('The export stopped: the build took too long, and its worker was ended. No file was saved.');
  if (testHook === 'hang-kernel') testHook = undefined; // BT-04: only the first build's kernel call hangs
  const pitch = pitchUnderWarning();
  showRefusal(tooLongMessage(limitMs, pitch, limits.warn), pitch);
  setExportEnabled();
}

async function onBuildMessage(event: MessageEvent): Promise<void> {
  const message = event.data as FromWorker;
  const ack = () => buildWorker.postMessage({ kind: 'relay-ack' } satisfies ToWorker);
  switch (message.kind) {
    case 'photo-ready':
      if (!photoFile) return; // cleared by Your photo while it was being read (DM-81, MP-04)
      hasPhoto = !replacesPicture(presets); // MP-05: not the other shape's picture, while this shape's own is on its way
      photoSize = { width: message.width, height: message.height };
      setExportEnabled();
      aspect = message.width / message.height;
      $('photo-info').textContent = `${message.name}: ${message.width} × ${message.height} pixels`;
      updateResets(); // PJ-01: the colour panel's default height follows the photo
      if (afterCrash) {
        afterCrash = false; // the refusal and its offer stay until the user changes something
        return;
      }
      // RF-01: a job refused only for its triangle count is previewed, but not built.
      if (quickCheck() !== 'refused') requestPreview();
      if (outcome === 'accepted') requestBuild();
      return;
    case 'photo-failed':
      if (!photoFile) return;
      hasPhoto = false;
      showAutoTone(); // AT-01: off with no photo
      showStatus(message.message, true);
      return;
    case 'checking':
      if (!builds.isCurrent(message.id)) return;
      showStatus(`Checking ${message.triangles.toLocaleString('en-US')} triangles… (job ${message.job})`);
      $('model-triangles').textContent = message.triangles.toLocaleString('en-US');
      showList('warnings', message.warnings);
      showFieldMessages(null, message.warnings);
      return;
    case 'kernel-start':
      window.clearTimeout(kernelTimer);
      kernelTimer = window.setTimeout(() => onKernelTooLong(message.limitMs), message.limitMs);
      return;
    case 'kernel-end':
      window.clearTimeout(kernelTimer);
      kernelTimer = 0;
      return;
    case 'refused':
      if (builds.finished(message.id)) showRefusal(message.message, message.pitch);
      setExportEnabled();
      return;
    case 'built':
      if (builds.finished(message.id)) {
        files = message.pass ? message.files : null;
        guideFacts = message.pass ? message.guide : null; // PG-01
        showFileSize();
        showList('warnings', message.warnings);
        showFieldMessages(null, message.warnings);
        showList(
          'checks',
          message.checks.map(checkLine),
          (s) => s.startsWith('FAIL'),
        );
        $('model-size').textContent = message.size;
        $('model-triangles').textContent = message.triangles.toLocaleString('en-US');
        if (message.colour) {
          // CO-73: each body's triangles; CO-23: the match score beside the built-ins'.
          const c = message.colour;
          $('model-bodies').textContent = c.names.map((n, k) => `${n} ${c.triangles[k].toLocaleString('en-US')}`).join(' · ');
          $('model-match').textContent = `${(100 * c.matchScore).toFixed(1)}% (built-in cyan, magenta and yellow: ${(100 * c.builtinScore).toFixed(1)}%)`;
        }
        // Lock proportions: the height follows from the width (PA-07, NL-21).
        if (message.shape === 'nightlight' && isOn('nl-lock')) setBox('nl-height', String(+message.height.toFixed(2)));
        if (message.shape === 'colour' && isOn('cp-lock')) setBox('cp-height', String(+message.height.toFixed(2)));
        // CY-41: the diameter box shows the fitted value.
        if (message.shape === 'cylinder' && isOn('fit-diameter')) setBox('diameter', String(+message.diameter.toFixed(3)));
        updateResets(); // PJ-02: a value the lock or the fit just wrote may now be at its default, or off it

        if (message.pass) {
          checked = { id: message.id, job: message.job };
          showStatus(`Ready to export ${message.job}. The validator passed.`);
        } else {
          showStatus(`Export refused. ${message.failed}`, true);
        }
      }
      setExportEnabled();
      return;
    case 'relay-open':
      relayWritable = await relayHandle!.createWritable();
      ack();
      return;
    case 'relay-write':
      await relayWritable!.write(message.chunk as Uint8Array<ArrayBuffer>);
      ack();
      return;
    case 'relay-close':
      await relayWritable!.close();
      relayWritable = null;
      ack();
      return;
    case 'relay-abort':
      await relayWritable?.abort().catch(() => undefined);
      relayWritable = null;
      ack();
      return;
    case 'exported':
      exporting = false;
      if (message.parts) {
        // WR-20: no save-file picker here, so the finished bytes are saved as a download.
        download(message.name, message.parts as Uint8Array<ArrayBuffer>[], MIME[message.format]);
        showExportStatus(`Downloaded ${message.name} (${message.bytes.toLocaleString('en-US')} bytes).`);
      } else {
        showExportStatus(`Saved ${message.name} (${message.bytes.toLocaleString('en-US')} bytes).`);
      }
      setExportEnabled();
      return;
    case 'export-failed':
      exporting = false;
      showExportStatus(message.message, true);
      if (message.pitch !== null) showOffer(message.pitch);
      setExportEnabled();
  }
}

async function startExport(): Promise<void> {
  if (!checked || !builds.isCurrent(checked.id)) return;
  const id = checked.id;
  const format: ExportFormat = choice('format') === 'stl' ? 'stl' : '3mf';
  const zipped = format === 'stl' && shape() === 'colour'; // CO-71: four STL files in a zip
  const name = zipped ? `${checked.job}.zip` : `${checked.job}.${format}`; // EX-11, NL-43
  const hook = testHook === 'oom-export' ? testHook : undefined;
  let handle: FileSystemFileHandle | null = null;
  if (hasSavePicker()) {
    const types = zipped
      ? [{ description: 'Zip of STL files', accept: { 'application/zip': ['.zip'] } }]
      : format === '3mf'
        ? [{ description: '3MF', accept: { 'model/3mf': ['.3mf'] } }]
        : [{ description: 'Binary STL', accept: { 'model/stl': ['.stl'] } }];
    handle = await pickFile({ suggestedName: name, types });
    if (!handle) return; // cancelled
  }
  exporting = true;
  relayHandle = handle;
  setExportEnabled();
  showExportStatus(`Writing ${handle ? handle.name : name}…`);
  buildWorker.postMessage({ kind: 'export', id, format, handle, testHook: hook } satisfies ToWorker);
}

/**
 * With lock on, editing the height recomputes the width: W = a · (H − w_b − b) + 2 · w_b, with the defaults' w_b = 2.
 * `height`, when given, is the colour panel's height unrounded, as a reset gives it.
 */
function heightEdited(height?: number): void {
  if (shape() === 'colour') {
    // PA-07: W − 2·w_b = a · (H − 2·w_b).
    if (!isOn('cp-lock') || !hasPhoto) return;
    const w = colourLockedWidth({ height: height ?? num('cp-height'), borderWidth: num('cp-border-width') }, aspect);
    if (Number.isFinite(w)) setBox('cp-width', String(+w.toFixed(2)));
    return;
  }
  if (!isOn('nl-lock') || !hasPhoto) return;
  const wb = 2;
  const b = Math.max(wb, num('nl-clip-height') + 1, num('nl-web') + 1);
  const w = aspect * (num('nl-height') - wb - b) + 2 * wb;
  if (Number.isFinite(w)) setBox('nl-width', String(+w.toFixed(2)));
}

/**
 * C-02: a photo chosen, or opened with a project: both workers read it, and
 * the job is built once it is read. `preset` names the preset's picture it is
 * (RF-03: the same picture is the same photo; the Mona Lisa's are two, MP-06).
 */
function usePhoto(file: File, preset: string | null = null): void {
  dropDrag();
  photoFile = file;
  photoName = photoKey(file, preset);
  photoSize = null;
  hasPhoto = false;
  afterCrash = false;
  checked = null;
  files = null;
  showFileSize();
  builds.invalidate();
  previews.invalidate();
  setExportEnabled();
  updateResets(); // PJ-01: no photo read yet, so no default from it
  showStatus(`Reading ${file.name}…`);
  buildWorker.postMessage({ kind: 'photo', file } satisfies ToWorker);
  previewWorker.postMessage({ kind: 'photo', file } satisfies ToWorker);
  autoToneChanged();
}

/** No photo, as when the page opens: what was built goes, nothing more is built, and the preview is empty. */
function clearPhoto(): void {
  dropDrag();
  photoFile = null;
  photoName = null;
  photoSize = null;
  hasPhoto = false;
  afterCrash = false;
  geometryChanged('choice');
  showList('warnings', []);
  showList('checks', []);
  $('photo-info').textContent = '';
  emptyView(choosePhotoText);
  updateResets(); // PJ-01: with no photo, every default is the page's own value
  showStatus('Choose a photo to start.');
}

// ---- DM-80 to DM-84, DM-88 to DM-91, MP-01 to MP-06, MP-10, MP-11, GW-01 to GW-06: the Preset choices of the dome, the nightlight shade, the color panel and the cylinder.

/** DM-82, DM-89, MP-06: each picture's bytes, fetched from beside the page the first time a preset needs it, and kept. */
const presetMaps = new Map<string, Promise<ArrayBuffer>>();
/** MP-04: the one preset in force, on whatever shape, with the photo it loaded and the one on its way. */
let presets: PresetState = NO_PRESET;

/** The shapes with a Preset choice, and how the ids of its parts begin: the dome's is a drop-down, the others' rows of buttons (UI-24). */
const PRESET_IDS = { dome: 'dm-preset', nightlight: 'nl-preset', colour: 'cp-preset', cylinder: 'cy-preset' } as const;
const presetChoice = () => $<HTMLSelectElement>('dm-preset');
/** What the color panel's Saturation reads now, whatever the shape. */
const saturationReads = () => $<HTMLInputElement>('cf-saturation').value;
/** What the settings that a body's preset sets read now, whatever the shape. */
const mapSettingsRead = (): MapSettings => ({
  photoKind: choice('dm-kind'),
  facingAngle: $<HTMLInputElement>('dm-facing').value,
  faceTilt: $<HTMLInputElement>('dm-tilt').value,
  photoTurn: $<HTMLInputElement>('dm-turn').value,
});

/** GW-04: what one of the cylinder's settings reads now, by the core's key, as its field has it: a switch as "true" or "false". */
function cylinderReads(key: string): string {
  const f = SHAPE_FIELDS.cylinder.find((x) => x.key === key)!;
  return f.kind === 'switch' ? String(isOn(f.id)) : f.kind === 'choice' ? choice(f.id) : $<HTMLInputElement>(f.id).value;
}

/** Writes settings, by the core's keys, into their fields on the page; a switch is on for true, as it reads (GW-02, GW-04). */
function setFields(kind: ProjectShape, settings: Readonly<Record<string, string | number | boolean>>): void {
  for (const f of SHAPE_FIELDS[kind]) {
    if (!(f.key in settings)) continue;
    if (f.kind === 'number') setBox(f.id, String(settings[f.key]));
    else if (f.kind === 'choice') setChoice(f.id, String(settings[f.key]));
    else if (f.kind === 'switch') $<HTMLInputElement>(f.id).checked = String(settings[f.key]) === 'true';
  }
}

// ---- TP-01 to TP-08: each preset of a white shape sets the Perceptual curve and its own brightness, contrast and gamma.

/**
 * TP-03, TP-04: what the preset in force set of the tone, and the four as they read before it did; null when none has.
 * It is held apart from `presets`, which forgets a preset as it ends, so that the four can still go back then (TP-07).
 */
let toneKept: PresetToneKept | null = null;
/** TP-04: the filament in use as the presets' values go, the generic white's or the Sunlu profile's, when last looked at. */
let toneFilamentWas = toneFilament(filaments.white());
/** DC-03: the default curve of the filament in use, when last looked at. */
let curveDefaultWas = defaultCurve(filaments.white());

/** TP-02: the four values a preset sets, as their fields read now. */
const toneReads = (): PresetTone => ({
  curve: choice('tone-curve'),
  brightness: $<HTMLInputElement>('brightness').value,
  contrast: $<HTMLInputElement>('contrast').value,
  gamma: $<HTMLInputElement>('gamma').value,
});

/**
 * TP-02, TP-04, TP-07: writes some of the four into their fields, whose sliders follow, as Reset tone and a project
 * write them; the Tone section then follows as after any change in it. The caller sees that the job is built again.
 */
function setTone(values: Partial<PresetTone>): void {
  if (values.curve !== undefined) setChoice('tone-curve', values.curve);
  for (const id of TONE_VALUE_IDS) {
    const value = values[id];
    if (value !== undefined) setBox(id, value);
  }
  toneChanged();
  showShape();
  updateEnds();
}

/**
 * TP-04: the filament in use has changed while a preset that set the tone is in force. If the four still read what it
 * set, they take its values for the new filament; otherwise they stay, and so does what it kept.
 */
function followFilament(): void {
  const before = toneFilamentWas;
  toneFilamentWas = toneFilament(filaments.white());
  const kept = toneForFilament(toneKept, before, toneFilamentWas, toneReads());
  if (kept === null) return;
  toneKept = kept;
  setTone(kept.set);
}

/**
 * DC-03, DC-04: the filament in use has changed. A curve that reads the default for the filament before takes the
 * default for the new one; a curve the user chose stays. While a preset that set the tone is in force and the curve
 * still reads what it set, the curve kept for the preset's end follows instead. TP-04 has had its turn first.
 */
function followCurve(): void {
  const before = curveDefaultWas;
  curveDefaultWas = defaultCurve(filaments.white());
  const now = curveFollows(choice('tone-curve'), before, curveDefaultWas, toneKept);
  toneKept = now.kept;
  if (now.curve !== choice('tone-curve')) setTone({ curve: now.curve });
}

/**
 * TP-07: wherever a preset can end (another preset or Your photo chosen, a photo of the user's own, a project, a
 * picture that could not be loaded): once the preset that set the tone is no longer in force, each of the four that
 * still reads what it set goes back to what was kept. True when one went back, so that the photo, if it stays, is
 * built again.
 */
function presetToneEnded(): boolean {
  const ended = toneBack(toneKept, presets.inForce, toneReads());
  if (ended === null) return false;
  toneKept = null;
  if (Object.keys(ended.back).length === 0) return false;
  setTone(ended.back);
  return true;
}

/**
 * What the page has of presets from now on; every change of it goes through
 * here. GW-04: once the Great Wave has ended, Height, Fit diameter to photos
 * and Repeat each go back to what they read before it set them, if they still
 * read what it set (loadPreset keeps those values); what follows them, as the
 * diameter's box and the photo fit, follows. MP-10: once the Mona Lisa has
 * ended, Saturation goes back to what it read before the preset set it, unless
 * the user has changed it since. MP-11: once a body's map is no longer the
 * photo, the photo kind and the three angles go back to what they read before
 * one was, and what only a Disc shows comes back, or goes, with them.
 */
function setPresets(next: PresetState): void {
  const back = settingsBack(presets, next, cylinderReads);
  if (back !== null) {
    setFields('cylinder', back);
    showShape();
    updateEnds();
  }
  const saturation = saturationBack(presets, next, saturationReads());
  const map = mapSettingsBack(presets, next);
  presets = next;
  if (saturation !== null) setBox('cf-saturation', saturation);
  if (map === null) return;
  setFields('dome', map);
  showShape();
  updateEnds();
}

/**
 * MP-04: every shape's Preset choice reads the preset in force if the shape
 * offers it, and otherwise Your photo. MP-03: the Mona Lisa's credit shows
 * while it is chosen. DM-83, DM-84, DM-90, DM-91: while a body is chosen, its
 * credit, its note if it has one, and the tone note. DM-96: Reset position
 * reads As seen from Earth while Moon is chosen.
 */
function showPreset(): void {
  // GW-03, GW-06: the cylinder's choice, with the Great Wave's two lines while it is chosen.
  const wave = shownPreset(presets, 'cylinder');
  setChoice(PRESET_IDS.cylinder, wave);
  $(`${PRESET_IDS.cylinder}-about`).hidden = wave === 'photo';
  for (const kind of ['nightlight', 'colour'] as const) {
    const shown = shownPreset(presets, kind);
    setChoice(PRESET_IDS[kind], shown);
    $(`${PRESET_IDS[kind]}-about`).hidden = shown === 'photo';
  }
  presetChoice().value = shownPreset(presets, 'dome');
  const preset = bodyPreset(presetChoice().value);
  $('dm-preset-about').hidden = !preset;
  $('dm-preset-credit').textContent = preset?.credit ?? '';
  $('dm-preset-note').textContent = preset?.note ?? '';
  $('dm-preset-note').hidden = !preset?.note;
  const reset = $('dm-reset-position');
  reset.textContent = resetPositionName(preset);
  const p = startPlacement(preset);
  reset.title = `Put the photo back at facing angle ${p.facingAngle}°, face tilt ${p.faceTilt}° and photo turn ${p.photoTurn}°`;
  // LK-05, LK-06: Jupiter and Mars give the lamp a default of their own while they are in force; the lamp follows it
  // unless the user set it, and its reset names it.
  followLamp();
  updateResets();
}

/** What a preset's picture is doing, loading or why it failed, under the Preset choice of its shape; null empties all three. */
function presetStatus(picture: PresetPicture | null, text = '', bad = false): void {
  for (const [kind, id] of Object.entries(PRESET_IDS)) {
    const own = picture?.shape === kind;
    const el = $(`${id}-status`);
    el.textContent = own ? plain(text) : '';
    el.classList.toggle('bad', own && bad);
  }
}

/** A preset's picture, from beside the page on this site (DM-82, DM-89, MP-06). */
async function fetchPresetMap(file: string): Promise<ArrayBuffer> {
  const response = await fetch(file);
  if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
  return response.arrayBuffer();
}

/**
 * DM-81, DM-88, MP-02, MP-04: the user changed a shape's Preset choice. A
 * preset loads its picture as the photo; Your photo ends the preset and clears
 * the photo it loaded.
 */
async function presetChosen(kind: keyof typeof PRESET_IDS = 'dome'): Promise<void> {
  const chosen = kind === 'dome' ? presetChoice().value : choice(PRESET_IDS[kind]);
  const clear = clearsPhoto(presets, kind, chosen);
  setPresets(choosePreset(presets, kind, chosen));
  showPreset();
  // TP-07: the preset before it has ended. A photo that stays, until another comes, is built with the tone put back.
  const toneWent = presetToneEnded();
  if (clear) clearPhoto();
  else if (toneWent) geometryChanged('choice');
  await loadPreset();
}

/**
 * MP-05: the shape changed. With the Mona Lisa in force, a shape with its own
 * picture of it loads that one in place of the other shape's, and the page
 * neither previews nor builds until it arrives. If the shape changes again
 * first, to one that keeps the photo that is there, that photo is used at once.
 */
function shapeChosen(): void {
  const before = presets;
  setPresets(presetForShape(presets, shape()));
  if (presets === before) return;
  holdPhoto();
  void loadPreset();
}

/** MP-05: the photo that is there is not used while the shape's own picture is on its way in its place, and is once that wait is over. */
function holdPhoto(): void {
  hasPhoto = photoSize !== null && !afterCrash && !replacesPicture(presets);
  updateResets(); // PJ-01: the color panel's default height follows the photo
  if (!replacesPicture(presets)) return;
  showList('warnings', []);
  showList('checks', []);
  showStatus(loadingText(presets.loading!));
}

/**
 * Loads the picture the preset in force waits for, if any. Once it has come it
 * is the photo, and the settings the preset gives are set: for a body, Map and
 * the facing angle, face tilt and photo turn its table gives (DM-81, DM-88,
 * DM-97), for as long as its map is the photo (MP-11); for the Mona Lisa on the
 * color panel, Saturation, once while it is in force (MP-02, MP-10). Every other
 * setting keeps its value. If it cannot be loaded, the choice goes back to Your
 * photo, and the photo that was there stays.
 */
async function loadPreset(): Promise<void> {
  const preset = presets.loading;
  presetStatus(preset, preset ? loadingText(preset) : '');
  if (!preset) return;
  let bytes: ArrayBuffer;
  try {
    let map = presetMaps.get(preset.file);
    if (!map) presetMaps.set(preset.file, (map = fetchPresetMap(preset.file)));
    bytes = await map;
  } catch (error) {
    presetMaps.delete(preset.file); // the next choice of it tries again
    if (presets.loading !== preset) return;
    const held = replacesPicture(presets);
    endPreset(photoStays(presets));
    presetStatus(preset, notLoadedText(preset, reason(error)), true);
    if (held) {
      // MP-05: the new shape is previewed and built with the other picture after all. TP-07: the Mona Lisa has ended
      // with it, and the tone it set goes back first.
      presetToneEnded();
      holdPhoto();
      geometryChanged('choice');
    } else if (presetToneEnded()) geometryChanged('choice');
    return;
  }
  // Another preset, Your photo, a photo of the user's own, a project or another shape came first.
  if (presets.loading !== preset) return;
  // GW-04: what the cylinder's settings read just before the preset sets any of them, kept once it has.
  const before = Object.fromEntries(SHAPE_FIELDS.cylinder.map((f) => [f.key, cylinderReads(f.key)]));
  const settings = settingsOnArrival(presets);
  setPresets(pictureArrived(presets, saturationReads(), mapSettingsRead()));
  presetStatus(null);
  setFields(preset.shape, settings);
  setPresets(keptSettings(presets, settings, before));
  // TP-02, TP-03: a white shape's preset sets the Perceptual curve and its own brightness, contrast and gamma for the
  // filament in use, once while it is in force, and keeps the four as they read before.
  const tone = toneOnArrival(toneKept, presets, preset, toneFilament(filaments.white()), toneReads());
  if (tone !== null) {
    toneKept = tone;
    setTone(tone.set);
  }
  $<HTMLInputElement>('photo').value = '';
  const presetPhoto = new File([bytes], preset.photo, { type: 'image/png' });
  usePhoto(presetPhoto, preset.id);
  showShape();
  updateEnds();
}

/**
 * DM-81, MP-04: a photo of the user's own, or a project's, ends the preset,
 * whatever its shape, and takes the place of the photo it loaded. `ended` is
 * the state where that photo stays (MP-02).
 */
function endPreset(ended: PresetState = NO_PRESET): void {
  setPresets(ended);
  showPreset();
  presetStatus(null);
}

// ---- PJ-10 to PJ-19: project files.

function projectStatus(id: 'project-open-status' | 'project-save-status', text: string, bad = false): void {
  const el = $(id);
  el.textContent = plain(text);
  el.classList.toggle('bad', bad);
}

const reason = (error: unknown) => (error instanceof Refusal ? error.message : String(error instanceof Error ? error.message : error));

/** PJ-13: the job as the page holds it now: the shape's settings, Tone, Lighting, the export format and the photo. */
async function currentProject(): Promise<Project> {
  if (!photoFile || !photoSize) throw new Refusal('C-02', 'choose a photo first');
  const { shape: kind, tMin, tMax, curve, polarity, brightness, contrast, gamma, profile, ...settings } = readShapeParams() as unknown as Record<string, unknown>;
  return {
    shape: kind as ProjectShape,
    settings,
    tone: { tMin, tMax, curve, polarity, brightness, contrast, gamma, profile } as Project['tone'],
    lighting: {
      lampInPlace: isOn('pv-lamp'),
      lampZ,
      socketShade: lampShade,
      backlight: isOn('pv-backlight'),
      level: lampLevel,
      lampTemperature: lampTemp,
      filamentColour: $<HTMLInputElement>('pv-filament-colour').value,
    },
    format: choice('format') === 'stl' ? 'stl' : '3mf',
    photo: { file: photoFile.name, bytes: new Uint8Array(await photoFile.arrayBuffer()), width: photoSize.width, height: photoSize.height },
  };
}

/** PJ-10: saves `<job>.lthp` with the save-file picker, or as a download (WR-20). */
async function saveProject(): Promise<void> {
  let bytes: Uint8Array;
  let name: string;
  try {
    const project = await currentProject();
    bytes = await projectBytes(project);
    name = `${projectJobName(project.shape, project.photo.file)}${PROJECT_EXTENSION}`;
  } catch (error) {
    projectStatus('project-save-status', `The project was not saved. ${reason(error)}.`, true);
    return;
  }
  if (!hasSavePicker()) {
    download(name, [bytes as Uint8Array<ArrayBuffer>], MIME.zip);
    projectStatus('project-save-status', `Downloaded ${name}.`);
    return;
  }
  const handle = await pickFile({ suggestedName: name, types: [{ description: 'Lithophun project', accept: { 'application/zip': [PROJECT_EXTENSION] } }] });
  if (!handle) return; // cancelled
  try {
    const writable = await handle.createWritable();
    await writable.write(bytes as Uint8Array<ArrayBuffer>);
    await writable.close();
    projectStatus('project-save-status', `Saved ${handle.name}.`);
  } catch (error) {
    projectStatus('project-save-status', `The project file could not be written: ${reason(error)}`, true);
  }
}

/**
 * PJ-11, PJ-16: reads a project file. One that is refused leaves the current
 * job as it was; otherwise, after asking when a photo is loaded, it replaces it.
 */
async function openProject(file: File): Promise<void> {
  let project: Project;
  try {
    project = await readProject(new Uint8Array(await file.arrayBuffer()));
    // WR-76: a project saved with the color panel does not open while the color panel is held back.
    if (COLOR_HELD_BACK && project.shape === 'colour') throw colorPanelSoon('WR-76');
    // PJ-14: the photo must be the whole photo its crop names, read as the build reads it (I-01).
    const bitmap = await createImageBitmap(new Blob([project.photo.bytes as Uint8Array<ArrayBuffer>], { type: photoType(project.photo.bytes) === 'png' ? 'image/png' : 'image/jpeg' }), { imageOrientation: 'from-image' });
    const [w, h] = [bitmap.width, bitmap.height];
    bitmap.close();
    if (w !== project.photo.width || h !== project.photo.height) {
      throw new Refusal('PJ-16', `photo 1 is ${w} × ${h} pixels, but its crop is the whole of a ${project.photo.width} × ${project.photo.height} photo`);
    }
  } catch (error) {
    projectStatus('project-open-status', `${file.name} was not opened. ${reason(error)}. The current job is as it was.`, true);
    return;
  }
  if (photoFile && !window.confirm(`Replace the current job with the project ${file.name}?`)) return;
  const added = applyProject(project);
  // LK-03: what opening changed, such as a lamp colour from before lamp colour temperatures, is said here.
  const notes = (project.notes ?? []).map((n) => ` ${n}`).join('');
  projectStatus('project-open-status', `Opened ${file.name}.${added.length ? ` Added ${added.map((n) => `"${n}"`).join(', ')} to the saved profiles, and chose ${added.length === 1 ? 'it' : 'them'}.` : ''}${notes}`);
}

/** PJ-11, PJ-15: puts the project's shape, settings, profiles, lighting, format and photo in place of the current job's. */
function applyProject(project: Project): string[] {
  // DM-81, MP-04: its photo is loaded like any other, so it ends the preset. MP-10, MP-11: first, so that what a preset
  // set goes back before the project's own settings come, and a color panel project's Saturation stands, and a dome
  // project's photo kind and angles.
  endPreset();
  presetToneEnded(); // TP-07: and the tone a preset set, before the project's own tone values
  const added = filaments.place(project);
  fillSlots();
  colourStatus('');
  setChoice('shape', project.shape);
  for (const f of SHAPE_FIELDS[project.shape]) {
    const v = project.settings[f.key];
    if (f.kind === 'number') setBox(f.id, String(v));
    else if (f.kind === 'border') {
      if (v === undefined) borderFollows.add(f.id);
      else {
        borderFollows.delete(f.id);
        setBox(f.id, String(v));
      }
    } else if (f.kind === 'follows') {
      // DM-101, DM-102: a slot end the file gives, or one that follows the neck.
      if (v === undefined) slotsFollow.add(f.id);
      else {
        slotsFollow.delete(f.id);
        setBox(f.id, String(v));
      }
    } else if (f.kind === 'choice') setChoice(f.id, String(v));
    else if (f.kind === 'switch') $<HTMLInputElement>(f.id).checked = v === true;
  }
  const t = project.tone;
  applyToneFields({ tMin: String(t.tMin), tMax: String(t.tMax), brightness: String(t.brightness), contrast: String(t.contrast), gamma: String(t.gamma), polarity: t.polarity, curve: t.curve, profile: filaments.used });
  curveDefaultWas = defaultCurve(filaments.white()); // DC-05: the project's own curve stands, whatever filament it brings
  toneChanged();
  const l = project.lighting;
  $<HTMLInputElement>('pv-lamp').checked = l.lampInPlace;
  $<HTMLInputElement>('pv-backlight').checked = l.backlight;
  lampTemp = l.lampTemperature;
  setBox('pv-lamp-temp', String(l.lampTemperature));
  // LK-06: the project's temperature stays as if the user had set it; LK-03's, the default, follows it.
  lampFollows = project.lampFollows === true;
  showLampSwatch();
  $<HTMLInputElement>('pv-filament-colour').value = l.filamentColour;
  lampShade = l.socketShade;
  setBox('pv-shade', String(l.socketShade));
  lampLevel = l.level;
  setBox('pv-level', String(l.level));
  lampZ = l.lampZ;
  if (lampZ !== null) setBox('pv-z', String(lampZ));
  keepLamp = true;
  for (const id of ['pv-shade', 'pv-level', 'pv-z', 'pv-lamp-temp']) setFieldMessages(id, []);
  setChoice('format', project.format);
  $<HTMLInputElement>('photo').value = '';
  usePhoto(new File([project.photo.bytes as Uint8Array<ArrayBuffer>], project.photo.file, { type: photoType(project.photo.bytes) === 'png' ? 'image/png' : 'image/jpeg' }));
  followTMax();
  showShape();
  updateEnds();
  showToneNotes();
  showTrio();
  showFileSize();
  recolour();
  return added;
}

/** UI-05: each side panel folds to a narrow strip and back; the page remembers which are folded. */
function initFolding(): void {
  const folded: FoldedPanels = loadFolded(store);
  const apply = () => {
    for (const side of ['inputs', 'outputs'] as const) {
      const name = side === 'inputs' ? 'Inputs' : 'Outputs';
      const button = $<HTMLButtonElement>(`fold-${side}`);
      $(side).classList.toggle('folded', folded[side]);
      $('layout').classList.toggle(`${side}-folded`, folded[side]);
      button.setAttribute('aria-expanded', String(!folded[side]));
      button.setAttribute('aria-label', folded[side] ? `Unfold ${name}` : `Fold ${name} away`);
      button.title = folded[side] ? `Unfold ${name}` : `Fold ${name} away`;
      button.textContent = (side === 'inputs') === folded[side] ? '›' : '‹';
    }
  };
  for (const side of ['inputs', 'outputs'] as const) {
    $(`fold-${side}`).addEventListener('click', () => {
      folded[side] = !folded[side];
      apply();
      saveFolded(store, folded);
    });
  }
  apply();
}

function main(): void {
  buildWorker.onmessage = onBuildMessage;
  buildWorker.onerror = onBuildCrash;
  previewWorker.onmessage = onPreviewMessage;
  previewWorker.onerror = onPreviewCrash;
  choosePhotoText = $('preview-empty').textContent ?? '';
  initFolding();
  initSliders();
  $('photo').addEventListener('change', () => {
    const file = $<HTMLInputElement>('photo').files?.[0];
    if (!file) return;
    endPreset(); // DM-81
    usePhoto(file);
    presetToneEnded(); // TP-07: before the photo is read and built
  });
  // DM-80, DM-81, MP-01: a Preset choice loads or clears the photo; it changes no setting of its own.
  presetChoice().addEventListener('change', () => void presetChosen());
  for (const kind of ['nightlight', 'colour'] as const) for (const r of radios(PRESET_IDS[kind])) r.addEventListener('change', () => void presetChosen(kind));
  for (const r of radios(PRESET_IDS.cylinder)) r.addEventListener('change', () => void presetChosen('cylinder')); // GW-01
  // PJ-10, PJ-11: Save project under Export, Open project at the top of Inputs.
  $('project-save').addEventListener('click', () => void saveProject());
  $('project-open').addEventListener('click', () => $<HTMLInputElement>('project-file').click());
  $('project-file').addEventListener('change', () => {
    const input = $<HTMLInputElement>('project-file');
    const file = input.files?.[0];
    input.value = ''; // the same file can be chosen again
    if (file) void openProject(file);
  });
  $('offer-pitch').addEventListener('click', applyOffer);
  // TB-12: the checks open over the preview; Close or Esc shuts them.
  $('checks-show').addEventListener('click', () => showChecksBox(true));
  $('checks-close').addEventListener('click', () => showChecksBox(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('checks-box').hidden) showChecksBox(false);
  });
  for (const r of radios('format')) r.addEventListener('input', showFileSize);
  $('device-class').textContent = deviceLine(device);
  // TP-01: the Tone section opens with its defaults, whatever an earlier visit left, and with the profile in use (FC-03);
  // DC-02: the curve's default is the one for that profile. The saved profiles are listed (FC-41).
  applyToneFields({ ...TONE_FIELD_DEFAULTS, curve: defaultCurve(filaments.white()), profile: filaments.used });
  showToneNotes();
  const toneSection = $('tone-settings');
  // Choices and switches that change the mesh.
  for (const el of document.querySelectorAll<HTMLInputElement>('#inputs-body input[type=radio], #inputs-body input[type=checkbox]')) {
    if (el.name === 'cal-kind') continue; // which strip is read changes no model
    if (el.name === PRESET_IDS.nightlight || el.name === PRESET_IDS.colour) continue; // a preset changes the photo, above
    if (el.name === PRESET_IDS.cylinder) continue; // GW-01: so does the cylinder's
    if (el.id === 'favor-faces') continue; // AT-30: it changes nothing until Auto tone is pressed
    el.addEventListener('input', () => {
      if (toneSection.contains(el)) toneChanged();
      if (el.name === 'shape') shapeChosen(); // MP-05
      showShape();
      updateEnds();
      geometryChanged('choice');
    });
  }
  $('tone-profile').addEventListener('input', () => {
    const value = $<HTMLSelectElement>('tone-profile').value;
    changeFilaments(() => filaments.use(value === GENERIC_OPTION ? null : value.slice(savedOption('').length)));
  });
  // A border box left empty shows t_max again once the user leaves it.
  for (const id of BORDER_FIELDS) $(id).addEventListener('change', followTMax);
  $('tone-reset').addEventListener('click', resetTone);
  $('auto-tone').addEventListener('click', pressAutoTone);
  $('auto-tone-undo').addEventListener('click', undoAutoTone);
  // AT-30: Favor faces as it was left in this browser. It changes nothing until Auto tone is pressed.
  const favorFaces = $<HTMLInputElement>('favor-faces');
  favorFaces.checked = loadFavorFaces(store);
  favorFaces.addEventListener('input', () => saveFavorFaces(store, favorFaces.checked));
  // The Colour filaments section (CO-74).
  fillSlots();
  showTrio();
  for (let k = 0; k < 3; k++) {
    $(`cf-slot${k + 1}`).addEventListener('input', () => slotChanged(k));
    $(`cf-pick${k + 1}`).addEventListener('input', () => pickChanged(k, false));
    $(`cf-pick${k + 1}`).addEventListener('change', () => pickChanged(k, true));
    $(`cf-keep${k + 1}`).addEventListener('click', () => keepPicked(k));
  }
  initWhiteWindow(store);
  initCalibration({
    range: () => ({ tMin: num('t-min'), tMax: num('t-max') }),
    save: (profile) => changeFilaments(() => saveMeasured(filaments, profile)), // LB-14, LB-15: with its photo
    saveColour: (profile) =>
      changeFilaments(() => {
        const name = filaments.add(profile);
        return calibrationSaid('colour', name, filaments.colours.kept);
      }),
    layerHeight: () => num('cp-layer-height'),
    show: (open) => showInMiddle('cal-view', open),
    // LB-29: the profile that the photo is added to, found as SF-20 finds it; the photo added; the section's form.
    nameOf: (target) => changeFilaments(() => filaments.named(target)),
    addPhoto: (target, kept) => changeFilaments(() => filaments.addPhoto(target, kept)),
    photoAdded,
  });
  // SF-01 to SF-16: the saved filament profiles, in the middle of the page too.
  initSavedFilaments(filaments, {
    change: changeFilaments,
    range: () => ({ tMin: $<HTMLInputElement>('t-min').value, tMax: $<HTMLInputElement>('t-max').value }),
    linear: () => shape() !== 'colour' && choice('tone-curve') === 'linear', // the color panel has no tone curve (CO-12)
    curve: () => (shape() !== 'colour' ? (choice('tone-curve') as ToneCurve) : null), // DC-06
    show: (open) => {
      if (open) showChecksBox(false); // SF-02
      showInMiddle('saved-view', open);
    },
    addPhoto: addPhotoTo, // LB-28
    tone: () => ({ fields: readToneFields(), profile: filaments.white() }), // HW-04 to HW-09
  });
  // SF-20: the lists are read again when the page comes back into view: from another tab, or from where the browser kept it
  // whole (PS-03). Two windows side by side are both in view all the while, so there the one that gets the focus reads them.
  const readAgain = () => changeFilaments(() => filaments.readAgain());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') readAgain();
  });
  window.addEventListener('focus', readAgain);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) readAgain();
  });
  $('export').addEventListener('click', () => void startExport());
  $('guide').addEventListener('click', () => void saveGuide()); // PG-01
  // WR-76: the page does not open with the color panel, held back for now, should the browser have restored that choice.
  if (COLOR_HELD_BACK && choice('shape') === 'colour') setChoice('shape', 'cylinder');
  // DM-80, MP-01: it opens with Your photo and no photo, whatever the browser restored.
  presetChoice().value = 'photo';
  showPreset();
  showShape();
  // TB-01 to TB-09: each side panel shows its sections as tabs, opening at the ones chosen last time for this shape.
  tabs = new PanelTabs(store, shape());
  tabs.start();
  setExportEnabled();
  // The preview's own controls change only the picture, never the build (PV-10).
  try {
    view = new PreviewView($<HTMLCanvasElement>('preview'));
  } catch (error) {
    $('pv-status').textContent = plain(String(error instanceof Error ? error.message : error));
  }
  $('pv-note').textContent = HONESTY_NOTE;
  for (const id of ['pv-backlight', 'pv-filament-colour', 'pv-lamp']) $(id).addEventListener('input', () => recolour());
  showLampSwatch(); // LK-01
  for (const name of ['front', 'side', 'below'] as const) $(`pv-${name}`).addEventListener('click', () => setView(name));
  $('pv-reset').addEventListener('click', () => setView('front', true));
  // DM-93: Move photo stays pressed until it is pressed again; DM-96: Reset position.
  view?.setPhotoDrag(photoDrag);
  $('pv-move').addEventListener('click', () => {
    movePressed = !movePressed;
    showMovePhoto();
  });
  // PP-01, PP-04: Print pitch as this device left it, off on a first visit; pressing it builds the preview again (PP-02).
  setPrintPitch(loadPrintPitch(store));
  $('pv-print-pitch').addEventListener('click', () => {
    setPrintPitch(!printPitch);
    showPitchNote(null);
    requestPreview();
  });
  // PP-05: a lost drawing context turns Print pitch off; when the browser gives it back, or GM-02 a new canvas, the
  // preview is built again.
  if (view) {
    view.onContextLost = () => previewFailed('context');
    view.onOutOfMemory = viewOutOfMemory; // PM-04
    if (testHook === 'oom-view') view.testOutOfMemory = true; // PX-05
    view.onContextRestored = () => requestPreview();
    view.onStopped = viewStopped; // GM-02
    view.onResized = () => moveView(lastViewed); // VF-05
    if (testHook === 'no-new-context') view.testNoNewContext = true; // GT-04
  }
  $('dm-reset-position').addEventListener('click', resetPosition);
  showStatus('Choose a photo to start.');
}

main();
