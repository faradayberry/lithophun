// The page's filament calibration: the strip's
// export (FC-10, FC-14), the steps for photographing it (FC-20), the photo
// with its four corners and 36 boxes (FC-30 to FC-38), the values, and saving
// the measured profile (FC-40, FC-41). Every number comes from the core
// functions the tests run; this file only shows them and takes the clicks.
// Calibrate a filament opens it in the middle of the page, in place of the
// preview, and Close brings the preview back (UI-11, TB-11).

import { buildStrip, PHOTO_STEPS, STRIP_JOB, STRIP_NOTE } from '../src/strip.js';
import { buildColourStrip, COLOUR_STRIP_JOB, colourStripNote } from '../src/colour-strip.js';
import { hexOf, type ColourProfileSpec } from '../src/colour.js';
import { readColourStrip, type ColourStripReading } from '../src/colour-reading.js';
import type { Rgba8 } from '../src/png.js';
import { readStrip, stripPhoto, type Pt, type StripPhoto, type StripReading } from '../src/calibrate.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { exportFileName, exportMesh, ExportRefused, type ExportFormat } from '../src/export.js';
import { lightRatio, lightRatioText, profileFrom, type StoredProfileSpec } from '../src/profile.js';
import { defaultProfileName, isoDate } from '../src/tone-store.js';
import { Refusal } from '../src/refusal.js';
import { MemorySink } from '../src/sink.js';
import { download, hasSavePicker, MIME, pickFile, saveText } from './save.js';
import { guideFileName, stripGuide } from '../src/print-guide.js';
import { plain } from '../src/page-text.js';
import { COLOR_HELD_BACK } from '../src/held-back.js';

export interface CalibrationHost {
  /** The Tone section's thickness range, for FC-41's light ratio. */
  range(): { tMin: number; tMax: number };
  /** FC-41: saves a measured profile and chooses it; returns the name it was saved under. */
  save(profile: StoredProfileSpec): string;
  /** CO-63: saves a measured colour profile among the colour filaments' profiles; returns its name. */
  saveColour(profile: ColourProfileSpec): string;
  /** CO-09: the colour panel's layer height, for the colour strip (CO-60). */
  layerHeight(): number;
  /** UI-11, TB-11: shows the calibration in the middle of the page instead of the preview, or goes back to the preview. */
  show(open: boolean): void;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let host: CalibrationHost;
/** The decoded photo, kept so it can be read again as the other kind of strip. */
let image: Rgba8 | null = null;
let photo: StripPhoto | null = null;
/** CO-61, CO-62: the colour strip's reading, when a colour strip is read. */
let colourReading: ColourStripReading | null = null;
const colourKind = () => document.querySelector<HTMLInputElement>('input[name="cal-kind"][value="colour"]')!.checked;
let bitmap: ImageBitmap | null = null;
/** The clicked corners, in the read photo's pixels, in the order clicked (FC-31 orders them itself). */
let clicks: Pt[] = [];
let reading: StripReading | null = null;
let readError: string | null = null;
let dragging: number | null = null;
let frame = 0;

export function initCalibration(h: CalibrationHost): void {
  host = h;
  $('strip-note').textContent = STRIP_NOTE;
  const steps = $('photo-steps');
  for (const text of PHOTO_STEPS) {
    const li = document.createElement('li');
    li.textContent = text;
    steps.append(li);
  }
  $('strip-3mf').addEventListener('click', () => void exportStrip('3mf'));
  $('strip-stl').addEventListener('click', () => void exportStrip('stl'));
  $('cstrip-3mf').addEventListener('click', () => void exportStrip('3mf', true));
  $('cstrip-stl').addEventListener('click', () => void exportStrip('stl', true));
  // PG-09: each strip's own printing guide, from the calibration's Export.
  $('strip-guide').addEventListener('click', () => void saveStripGuide(false));
  $('cstrip-guide').addEventListener('click', () => void saveStripGuide(true));
  $('cstrip-note').textContent = colourStripNote(0.08);
  $('cal-photo').addEventListener('change', () => {
    const file = $<HTMLInputElement>('cal-photo').files?.[0];
    if (file) void loadPhoto(file);
  });
  $('cal-restart').addEventListener('click', () => {
    clicks = [];
    update();
  });
  // TB-11: Calibrate a filament opens it in the middle of the page; Close brings the preview back.
  $('cal-open').addEventListener('click', () => {
    host.show(true);
    $('cal-close').focus();
  });
  $('cal-close').addEventListener('click', () => {
    closeCalibration();
    $('cal-open').focus();
  });
  // WR-76: the color strip is held back for now; a choice of it the browser restored goes back to the white strip.
  const colourChoice = document.querySelector<HTMLInputElement>('input[name="cal-kind"][value="colour"]')!;
  if (COLOR_HELD_BACK && colourChoice.checked) document.querySelector<HTMLInputElement>('input[name="cal-kind"][value="white"]')!.checked = true;
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="cal-kind"]')) {
    r.addEventListener('input', () => {
      showStripKind();
      if (!image) return;
      photo = stripPhoto(image, colourKind()); // the same photo, read as the other kind of strip
      update();
    });
  }
  showStripKind();
  $('cal-save').addEventListener('click', saveProfile);
  const canvas = $<HTMLCanvasElement>('cal-canvas');
  canvas.addEventListener('pointerdown', pointerDown);
  canvas.addEventListener('pointermove', pointerMove);
  canvas.addEventListener('pointerup', pointerUp);
  canvas.addEventListener('pointercancel', pointerUp);
  new ResizeObserver(() => draw()).observe($('cal-stage'));
}

/** Back to the preview, dropping the photo and its reading; the same file can be chosen again. */
function closeCalibration(): void {
  host.show(false);
  $('cal-reading').hidden = true;
  $('cal-result').hidden = true;
  $('cal-photo-info').textContent = '';
  $('cal-saved').textContent = '';
  forgetPhoto();
}

/** TB-11: the chosen strip's two exports and print note, white (FC-10) or colour (CO-60). */
function showStripKind(): void {
  $('cal-white-strip').hidden = colourKind();
  $('cal-colour-strip').hidden = !colourKind();
}

function forgetPhoto(): void {
  image = null;
  colourReading = null;
  photo = null;
  bitmap?.close();
  bitmap = null;
  clicks = [];
  reading = null;
  dragging = null;
  $<HTMLInputElement>('cal-photo').value = '';
}

/**
 * FC-10, FC-13: the white strip, or CO-60's colour strip at the colour
 * panel's layer height, is built, checked and written here; it is too small
 * to need the worker.
 */
async function exportStrip(format: ExportFormat, colour = false): Promise<void> {
  const status = $(colour ? 'cstrip-status' : 'strip-status');
  const h = host.layerHeight();
  if (colour && !(h >= 0.04 && h <= 0.4)) {
    status.classList.add('bad');
    status.textContent = plain(`CO-09: the color panel's layer height ${h} is outside 0.04 to 0.4 mm`);
    return;
  }
  if (colour) $('cstrip-note').textContent = colourStripNote(h);
  const job = colour ? COLOUR_STRIP_JOB : STRIP_JOB;
  const name = exportFileName(job, format);
  // WR-20: the save-file picker where the browser has one, else a download of the same bytes.
  let handle: FileSystemFileHandle | null = null;
  if (hasSavePicker()) {
    const types =
      format === '3mf'
        ? [{ description: '3MF', accept: { 'model/3mf': ['.3mf'] } }]
        : [{ description: 'Binary STL', accept: { 'model/stl': ['.stl'] } }];
    handle = await pickFile({ suggestedName: name, types });
    if (!handle) return; // cancelled
  }
  const mesh = colour ? buildColourStrip(h) : buildStrip();
  const validation = validate(mesh, { selfIntersection: checkSelfIntersection }); // M-40 and M-41's first two checks
  const opened: { writable: FileSystemWritableFileStream | null } = { writable: null };
  const memory = handle ? null : new MemorySink();
  try {
    const bytes = await exportMesh(mesh, validation, format, job, async () => {
      if (memory) return memory;
      const writable = await handle!.createWritable();
      opened.writable = writable;
      return { write: (chunk) => writable.write(chunk as Uint8Array<ArrayBuffer>), close: () => writable.close() };
    });
    if (memory) download(name, memory.parts() as Uint8Array<ArrayBuffer>[], MIME[format]);
    stripFormat = format; // the strip's guide names the file last written (PG-09)
    status.classList.remove('bad');
    status.textContent = `${memory ? 'Downloaded' : 'Wrote'} ${handle ? handle.name : name} (${bytes.toLocaleString('en-US')} bytes). It passed all ${validation.checks.length} checks.`;
  } catch (error) {
    await opened.writable?.abort().catch(() => undefined); // EX-02: no partial file remains
    status.classList.add('bad');
    status.textContent = plain(error instanceof ExportRefused ? error.message : `Export failed: ${String(error)}`);
  }
}

/** The format of the strip last exported, which its printing guide names; 3MF until one is. */
let stripFormat: ExportFormat = '3mf';

/** PG-09: the strip's own printing guide, which follows its print note (FC-14, CO-60). */
async function saveStripGuide(colour: boolean): Promise<void> {
  const status = $(colour ? 'cstrip-status' : 'strip-status');
  const h = host.layerHeight();
  if (colour && !(h >= 0.04 && h <= 0.4)) {
    status.classList.add('bad');
    status.textContent = plain(`CO-09: the color panel's layer height ${h} is outside 0.04 to 0.4 mm`);
    return;
  }
  const job = colour ? COLOUR_STRIP_JOB : STRIP_JOB;
  const text = stripGuide(colour ? 'colour' : 'white', colour ? buildColourStrip(h) : buildStrip(), job, stripFormat, colour ? colourStripNote(h) : STRIP_NOTE, h);
  try {
    const said = await saveText(guideFileName(job), text, 'Printing guide');
    if (!said) return;
    status.classList.remove('bad');
    status.textContent = said;
  } catch (error) {
    status.classList.add('bad');
    status.textContent = plain(`The printing guide could not be written: ${String(error)}`);
  }
}

/** FC-30: decoded as I-01 says (camera orientation applied), then turned into luminance by the core. */
async function loadPhoto(file: File): Promise<void> {
  const info = $('cal-photo-info');
  info.classList.remove('bad');
  info.textContent = `Reading ${file.name}…`;
  await new Promise((resolve) => setTimeout(resolve, 0));
  try {
    const image = await createImageBitmap(file, { imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'default' });
    const canvas = new OffscreenCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | null;
    if (!ctx) throw new Error('this browser cannot read the photo');
    ctx.drawImage(image, 0, 0);
    const data = ctx.getImageData(0, 0, image.width, image.height, { colorSpace: 'srgb' }).data;
    const rgba: Rgba8 = { width: image.width, height: image.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
    photo = stripPhoto(rgba, colourKind());
    setImage(rgba);
    bitmap?.close();
    bitmap = image;
    clicks = [];
    info.textContent =
      `${file.name}: ${image.width} × ${image.height} pixels` +
      (photo.scale > 1 ? `, read at ${photo.width} × ${photo.height}, averaged in linear light` : ''); // FC-30
    $('cal-saved').textContent = '';
    $('cal-reading').hidden = false;
    update();
  } catch (error) {
    info.classList.add('bad');
    info.textContent = plain(`The photo could not be read: ${String(error)}`);
  }
}

function setImage(rgba: Rgba8): void {
  image = rgba;
}

/** Reads the strip again from the current corners (FC-31 to FC-38, or CO-61 and CO-62 for a colour strip), then redraws. */
function update(): void {
  reading = null;
  colourReading = null;
  readError = null;
  if (photo && clicks.length === 4) {
    try {
      if (colourKind()) colourReading = readColourStrip(photo, clicks, host.layerHeight());
      else reading = readStrip(photo, clicks);
    } catch (error) {
      readError = error instanceof Refusal ? error.message : String(error);
    }
  }
  draw();
  showResult();
}

function outline(ctx: CanvasRenderingContext2D, points: Pt[], colour: string, width: number): void {
  ctx.beginPath();
  points.forEach(([x, y], k) => (k === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.stroke();
}

/** The canvas as large as the middle of the page allows, keeping the photo's shape. False while it is hidden. */
function fitCanvas(canvas: HTMLCanvasElement, p: StripPhoto): boolean {
  const stage = $('cal-stage');
  const pad = 10; // #cal-stage's padding, on every side
  const w = stage.clientWidth - 2 * pad, h = stage.clientHeight - 2 * pad;
  if (w <= 0 || h <= 0) return false;
  const k = Math.min(w / p.width, h / p.height);
  canvas.style.width = `${Math.max(1, Math.floor(p.width * k))}px`;
  canvas.style.height = `${Math.max(1, Math.floor(p.height * k))}px`;
  return true;
}

/** FC-37: the photo, the strip's outline with its foot side, all 36 boxes and the corner handles. */
function draw(): void {
  const canvas = $<HTMLCanvasElement>('cal-canvas');
  if (!photo || !bitmap || !fitCanvas(canvas, photo)) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(canvas.clientWidth * dpr);
  canvas.height = Math.round(canvas.clientHeight * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const k = canvas.width / photo.width;
  const at = ([u, v]: Pt): Pt => [u * k, v * k];
  if (colourReading) {
    // CO-61: no foot; the outline, the 12 measuring boxes and the reference boxes on both long sides.
    outline(ctx, colourReading.corners.map(at), '#ffd54a', 1.5 * dpr);
    for (const box of colourReading.boxes) outline(ctx, box.corners.map(at), box.kind === 'measure' ? '#5be37a' : '#59b8ff', 1.5 * dpr);
    ctx.font = `600 ${13 * dpr}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const box of colourReading.boxes) {
      if (box.kind !== 'measure') continue;
      const c = box.corners.map(at);
      const x = (c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4, y = (c[0][1] + c[1][1] + c[2][1] + c[3][1]) / 4;
      ctx.lineWidth = 3 * dpr;
      ctx.strokeStyle = '#000';
      ctx.strokeText(String(box.step), x, y);
      ctx.fillStyle = '#fff';
      ctx.fillText(String(box.step), x, y);
    }
  }
  if (reading) {
    outline(ctx, reading.corners.map(at), '#ffd54a', 1.5 * dpr);
    // The foot's outer edge, (0, 0) to (120, 0), drawn thick.
    const [a, b] = [at(reading.corners[0]), at(reading.corners[1])];
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineWidth = 4 * dpr;
    ctx.strokeStyle = '#ffd54a';
    ctx.stroke();
    // Grey: boxes the reading does not use, on a covered side (FC-39) or in a flattened tail (FC-38).
    const covered = reading.side === 'A' ? 'B' : reading.side === 'B' ? 'A' : null;
    const steps = reading.steps;
    const unused = (box: StripReading['boxes'][number]) => box.kind === covered || (box.kind === 'measure' && !steps[box.step - 1].kept);
    for (const box of reading.boxes) outline(ctx, box.corners.map(at), unused(box) ? '#8a8a84' : box.kind === 'measure' ? '#5be37a' : '#59b8ff', 1.5 * dpr);
    ctx.font = `600 ${13 * dpr}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const box of reading.boxes) {
      if (box.kind !== 'measure') continue;
      const c = box.corners.map(at);
      const x = (c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4, y = (c[0][1] + c[1][1] + c[2][1] + c[3][1]) / 4;
      ctx.lineWidth = 3 * dpr;
      ctx.strokeStyle = '#000';
      ctx.strokeText(String(box.step), x, y);
      ctx.fillStyle = '#fff';
      ctx.fillText(String(box.step), x, y);
    }
  }
  for (const p of clicks) {
    const [x, y] = at(p);
    ctx.beginPath();
    ctx.arc(x, y, 7 * dpr, 0, 2 * Math.PI);
    ctx.lineWidth = 2 * dpr;
    ctx.strokeStyle = '#000';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 5 * dpr, 0, 2 * Math.PI);
    ctx.strokeStyle = '#ffd54a';
    ctx.stroke();
  }
}

function cell(row: HTMLTableRowElement, text: string): void {
  const td = document.createElement('td');
  td.textContent = text;
  row.append(td);
}

/** The table's column heads: one T for the white strip, one per channel for the colour strip. */
function setHead(names: string[]): void {
  const row = document.createElement('tr');
  for (const name of names) {
    const th = document.createElement('th');
    th.textContent = name;
    row.append(th);
  }
  $('cal-values').querySelector('thead')!.replaceChildren(row);
}

/** CO-61, CO-62: the colour strip's values per channel, its fits, and saving it as a colour profile (CO-63). */
function showColourResult(r: ColourStripReading): void {
  $('cal-result').hidden = false;
  setHead(['Step', 'Thickness, mm', 'T red', 'T green', 'T blue']);
  const body = $('cal-values-body');
  body.replaceChildren();
  for (const s of r.steps) {
    const row = document.createElement('tr');
    cell(row, String(s.step));
    cell(row, s.t.toFixed(2));
    for (const T of s.T) cell(row, Number.isFinite(T) ? T.toFixed(4) : '—');
    body.append(row);
  }
  const problems = $('cal-problems');
  problems.replaceChildren();
  for (const text of [...r.refusals, ...r.warnings]) {
    const li = document.createElement('li');
    if (r.refusals.includes(text)) li.className = 'bad';
    li.textContent = plain(text);
    problems.append(li);
  }
  const ratio = $('cal-ratio');
  if (r.channels && r.fits) {
    ratio.classList.remove('bad');
    const names = ['red', 'green', 'blue'];
    const hex = hexOf([0, 1, 2].map((c) => Math.exp(-r.fits![c].k * 0.4)));
    ratio.textContent = `Fit, T = A · e^(−k t): ${r.fits.map((f, c) => `${names[c]} A ${f.A.toFixed(3)}, k ${f.k.toFixed(3)} per mm`).join('; ')}. Color through 0.4 mm ${hex}.`;
  } else {
    ratio.classList.add('bad');
    ratio.textContent = 'The reading is refused, so it cannot be saved:';
  }
  $<HTMLButtonElement>('cal-save').disabled = !r.channels;
  const name = $<HTMLInputElement>('cal-name');
  if (!name.value) name.value = defaultProfileName(new Date());
}

function showResult(): void {
  const help = $('cal-help');
  help.classList.toggle('bad', !!readError);
  if (colourReading || (colourKind() && clicks.length === 4 && !readError)) {
    help.textContent = 'Drag any corner to move it; the boxes and values follow. Green: measuring boxes. Blue: the clear screen on each long side.';
    if (colourReading) showColourResult(colourReading);
    return;
  }
  if (!colourKind()) setHead(['Step', 'Thickness, mm', 'Light passed, T']);
  help.textContent =
    clicks.length < 4
      ? `Click the strip's four outer corners on the photo, in any order (${clicks.length} of 4).`
      : readError
        ? plain(`Refused. ${readError}`)
        : 'Drag any corner to move it; the boxes and values follow. Green: measuring boxes. Blue: the clear screen beside each step. Gray: boxes not used (a covered side, or steps left out). The thick yellow line is the foot.';
  $('cal-result').hidden = !reading;
  if (!reading) return;
  const body = $('cal-values-body');
  body.replaceChildren();
  for (const s of reading.steps) {
    const row = document.createElement('tr');
    cell(row, String(s.step));
    cell(row, s.t.toFixed(1));
    // FC-41: the values of the steps kept.
    cell(row, !s.kept ? 'left out' : Number.isFinite(s.T) ? s.T.toFixed(4) : '—');
    body.append(row);
  }
  const problems = $('cal-problems');
  problems.replaceChildren();
  for (const text of reading.refusals) {
    const li = document.createElement('li');
    li.className = 'bad';
    li.textContent = plain(text);
    problems.append(li);
  }
  for (const text of reading.warnings) {
    const li = document.createElement('li');
    li.textContent = plain(text);
    problems.append(li);
  }
  const ratio = $('cal-ratio');
  if (reading.points) {
    const { tMin, tMax } = host.range();
    const measured = profileFrom({ kind: 'stored', name: 'measured', points: reading.points });
    ratio.classList.remove('bad');
    ratio.textContent = `Light ratio ${lightRatioText(lightRatio(measured, tMin, tMax))} over the Tone section's ${tMin} to ${tMax} mm.`; // FC-04
  } else {
    ratio.classList.add('bad');
    ratio.textContent = 'The reading is refused, so it cannot be saved:';
  }
  $<HTMLButtonElement>('cal-save').disabled = !reading.points;
  const name = $<HTMLInputElement>('cal-name');
  if (!name.value) name.value = defaultProfileName(new Date());
}

/** FC-41: saved in local storage, after the generic white in C-10's list; a colour strip's profile among the colour profiles (CO-63). */
function saveProfile(): void {
  if (colourReading?.channels) {
    const now = new Date();
    const name = $<HTMLInputElement>('cal-name').value.trim() || defaultProfileName(now);
    const saved = host.saveColour({ kind: 'colour', name, measured: isoDate(now), channels: colourReading.channels });
    $('cal-saved').textContent = `Saved as the color profile "${saved}". Choose it for a filament under Color filaments.`;
    $<HTMLButtonElement>('cal-save').disabled = true;
    return;
  }
  if (!reading?.points) return;
  const now = new Date();
  const name = $<HTMLInputElement>('cal-name').value.trim() || defaultProfileName(now);
  const saved = host.save({ kind: 'stored', name, measured: isoDate(now), points: reading.points });
  // TB-11: the profile shows in the Filament tab at once; the values stay listed until Close, and saving again needs a new reading.
  $('cal-saved').textContent = `Saved as "${saved}" and chosen as the filament profile, under Filament.`;
  $<HTMLButtonElement>('cal-save').disabled = true;
}

function photoPoint(event: PointerEvent): Pt {
  const rect = (event.currentTarget as HTMLCanvasElement).getBoundingClientRect();
  const u = ((event.clientX - rect.left) / rect.width) * photo!.width;
  const v = ((event.clientY - rect.top) / rect.height) * photo!.height;
  return [Math.min(photo!.width, Math.max(0, u)), Math.min(photo!.height, Math.max(0, v))];
}

function pointerDown(event: PointerEvent): void {
  if (!photo) return;
  const canvas = event.currentTarget as HTMLCanvasElement;
  const p = photoPoint(event);
  // A press within 14 screen pixels of a corner picks it up (FC-37); anywhere else adds a corner until there are four.
  const reach = (14 * photo.width) / canvas.getBoundingClientRect().width;
  let nearest = -1, best = reach;
  clicks.forEach(([u, v], k) => {
    const d = Math.hypot(u - p[0], v - p[1]);
    if (d <= best) {
      best = d;
      nearest = k;
    }
  });
  if (nearest >= 0) {
    dragging = nearest;
    canvas.setPointerCapture(event.pointerId);
  } else if (clicks.length < 4) {
    clicks.push(p);
    update();
  }
}

function pointerMove(event: PointerEvent): void {
  if (dragging === null || !photo) return;
  clicks[dragging] = photoPoint(event);
  if (!frame) {
    frame = requestAnimationFrame(() => {
      frame = 0;
      update();
    });
  }
}

function pointerUp(): void {
  if (dragging === null) return;
  dragging = null;
  update();
}
