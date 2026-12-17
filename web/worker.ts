// Worker for the page: decodes the photo, builds the chosen shape, runs the
// validator (M-40, M-41) and writes the file. The mesh never leaves the
// worker, so the file written is the exact mesh that was validated (EX-02).
// The page runs two of these: one builds, checks and exports; the other only
// builds previews (PV-07, UI-30), so a long build never holds up the preview.
// The device check page (WR-40) runs a third, for its own jobs, and the page
// starts one for each search of Auto tone, which it ends once the search is
// over or stops (AT-02). Each call
// into the parts kernel is reported to the page, which ends the worker if the
// call runs past BJ-08's time limit.

import { buildCylinder, cylinderPitchUnder, CYLINDER_DEFAULTS, jobName, Refusal, toneOf, type CylinderModel, type PhotoFit } from '../src/cylinder.js';
import { buildNightlight, NIGHTLIGHT_DEFAULTS, panelPitchUnder, type ClipType, type NightlightModel } from '../src/nightlight.js';
import { buildDome, DOME_DEFAULTS, domePitchUnder, type DomeModel } from '../src/dome.js';
import { previewAttempt, previewDivisions, previewPlan, PRINT_DIVISIONS, type PreviewFailure } from '../src/print-pitch.js';
import { offeredPitch } from '../src/page-refusals.js';
import type { PreviewData } from '../src/preview-light.js';
import { validate, type Validation } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import { colourFileName, exportColourPanel, exportMesh, exportMetadata, ExportRefused, stlBytes, type ExportFormat } from '../src/export.js';
import { buildColourPanel, COLOUR_PANEL_DEFAULTS, colourPitchUnder, colourPrintNote, type ColourPanelModel } from '../src/colour-panel.js';
import type { SlotSpec } from '../src/colour.js';
import { estimate3mfBytes } from '../src/threemf.js';
import { failingSink, MemorySink, type ByteSink } from '../src/sink.js';
import type { Mesh } from '../src/mesh.js';
import type { Rgba8 } from '../src/png.js';
import type { ToneCurve } from '../src/photo.js';
import type { ProfileSpec } from '../src/profile.js';
import { kernelTimeLimitMs, outOfMemory, PitchRefusal, type TriangleLimits } from '../src/limits.js';
import { colourFacts, colourPanelSize, cylinderFacts, cylinderSize, domeFacts, domeSize, nightlightFacts, nightlightSize, type GuideFacts } from '../src/print-guide.js';
import { checkPhoto, type CheckShape } from '../src/device-check.js';
import { watchKernelCalls } from '../src/kernel.js';
import { JoinFailed } from '../src/bandjoin.js';
import { autoTone, type AutoToneResult, type ToneSearch } from '../src/auto-tone.js';
import { readCascade, type Cascade } from '../src/face-finder.js';
import { photoTone, type PhotoToneResult } from '../src/photo-tone.js';

interface WorkerScope {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent) => void) | null;
}

/** The Tone section: C-04 to C-10, the same for every shape. */
export interface ToneParams {
  tMin: number;
  tMax: number;
  curve: ToneCurve;
  polarity: 'positive' | 'negative';
  brightness: number;
  contrast: number;
  gamma: number;
  profile: ProfileSpec;
}

/**
 * WA-04: makes a build or an export run out of memory on purpose. BT-04: 'hang-kernel' makes the build's kernel call hang,
 * with a limit of 2 s. PE-06: 'oom-preview' makes each preview at the print's pitch run out of memory. PX-05: 'oom-view' is
 * the page's own, and never reaches a worker: the 3D view reports that it is out of memory for the first mesh handed to it.
 * GT-04: 'no-new-context' is the page's own too: after a loss, the view can have no new drawing context.
 */
export type TestHook = 'oom-build' | 'oom-export' | 'hang-kernel' | 'oom-preview' | 'oom-view' | 'no-new-context';

/** BT-04: the time limit the hang hook sets. */
export const HANG_HOOK_LIMIT_MS = 2000;

/** What every job carries besides its settings. */
export interface JobOptions {
  /** WR-31: the triangle limits for the page's class of device. */
  limits?: TriangleLimits;
  testHook?: TestHook;
}

export interface CylinderParams extends ToneParams, JobOptions {
  shape: 'cylinder';
  diameter: number;
  height: number;
  /** C-07. */
  pitch: number;
  fit: PhotoFit;
  repeat: 1 | 2;
  fitDiameter: boolean;
  borderWidth: number;
  borderStyle: 'thick' | 'thin';
  /** C-13: left out while it follows t_max. */
  borderThickness?: number;
  divider: number;
  fitter: boolean;
  hubHole: number;
  hubWidth: number;
  fitterThickness: number;
  spokeWidth: number;
}

export interface NightlightParams extends ToneParams, JobOptions {
  shape: 'nightlight';
  width: number;
  height: number;
  lock: boolean;
  baseDiameter: number;
  clip: ClipType;
  openingAngle: number;
  clipHeight: number;
  clipWall: number;
  standoff: number;
  webHeight: number;
  shoulder: number;
  cornerRadius: number;
  fit: PhotoFit;
  /** C-07. */
  pitch: number;
}

export interface DomeParams extends ToneParams, JobOptions {
  shape: 'dome';
  holderSize: number;
  sphereDiameter: number;
  photoKind: 'disc' | 'map';
  discLayout: 'wrap' | 'half';
  /** DM-92, DM-06, DM-09: the photo's placement, for both photo kinds. */
  facingAngle: number;
  faceTilt: number;
  back: 'border' | 'repeat';
  discCircle: 'auto' | 'manual';
  circleX: number;
  circleY: number;
  circleRadius: number;
  photoTurn: number;
  reliefSide: 'outside' | 'inside';
  neckWall: number;
  ventHole: number;
  capBand: number;
  pitch: number;
  neckSlots: number;
  slotWidth: number;
  /** DM-70 to DM-75: the mount and the bulb. */
  screwOffset: number;
  screwReach: number;
  holderDepth: number;
  globeDrop: number;
  bulbDiameter: number;
  bulbLength: number;
  borderWidth: number;
  borderStyle: 'thick' | 'thin';
  /** C-13: left out while it follows t_max. */
  borderThickness?: number;
  /** DM-104, DM-105: the pointed pole and its angle. */
  pointedPole: boolean;
  pointAngle: number;
}

/** The colour panel: Tone's curve and polarity do not apply (CO-12). */
export interface ColourParams extends ToneParams, JobOptions {
  shape: 'colour';
  width: number;
  height: number;
  lock: boolean;
  fit: PhotoFit;
  borderWidth: number;
  borderStyle: 'thick' | 'thin';
  /** C-13: left out while it follows t_max. */
  borderThickness?: number;
  pitch: number;
  layerHeight: number;
  tc: number;
  saturation: number;
  slots: SlotSpec[];
}

export type BuildParams = CylinderParams | NightlightParams | DomeParams | ColourParams;

export type ToWorker =
  | { kind: 'photo'; file: File }
  | { kind: 'build'; id: number; params: BuildParams }
  /**
   * PV-07's preview grid, or UI-30's coarse grid while a slider moves; at the job's own pitch while Print pitch is on
   * (PP-02), or at the pitch offered in its place while the job is refused only for its triangle count (RF-02).
   */
  | { kind: 'preview'; id: number; params: BuildParams; coarse: boolean; printPitch: boolean }
  /** With no handle, the file is written to memory and handed back for a download (WR-20). The colour panel's STL is a zip (CO-71). */
  | { kind: 'export'; id: number; format: ExportFormat; handle: FileSystemFileHandle | null; testHook?: TestHook }
  | { kind: 'relay-ack' }
  /** WR-40: one device check job. */
  | { kind: 'check'; id: number; shape: CheckShape; pitch: number }
  /**
   * AT-02: Auto tone's search, of the photo sent before it, with the tone settings in force; with Favor faces on, the
   * face finder's cascade (AT-31), or null if it could not be loaded; and which search, as AP-01 gives it.
   */
  | { kind: 'auto-tone'; id: number; tone: ToneParams; finder: ArrayBuffer | null; search: ToneSearch };

export interface BuildSummary {
  id: number;
  shape: BuildParams['shape'];
  job: string;
  triangles: number;
  /** One line describing the size. */
  size: string;
  /** The nightlight's height after lock proportions, so the page can show it. */
  height: number;
  /** The cylinder's diameter, fitted to the photos when fit diameter is on (CY-41). */
  diameter: number;
  warnings: string[];
  checks: { rule: string; name: string; pass: boolean; detail: string; ms: number }[];
  pass: boolean;
  /** The failed check, as the refusal says it after "Export refused.": "Failed check: M-40: …", or "Failed check on body cyan: M-41: …". */
  failed: string | null;
  /** WR-21: binary STL's exact size, and 3MF's size (exact for a small mesh, else an estimate). For the colour panel, stl is the four STL files' total before the zip compresses them. */
  files: { stl: number; threemf: number; threemfExact: boolean };
  /** CO-73, CO-23: the colour panel's bodies, their triangles, and the match scores. */
  colour?: { names: string[]; colours: string[]; triangles: number[]; matchScore: number; builtinScore: number; note: string };
  /** PG-01: what the printing guide needs, from this build; the page adds the export format. */
  guide: GuideFacts;
}

export interface CheckResult {
  id: number;
  ok: boolean;
  /** Why the job failed. */
  error: string | null;
  triangles: number;
  buildMs: number;
  checkMs: number;
  export3mfMs: number;
  exportStlMs: number;
  bytes3mf: number;
  bytesStl: number;
}

export type FromWorker =
  | { kind: 'photo-ready'; name: string; width: number; height: number }
  | { kind: 'photo-failed'; message: string }
  /** `print`: built at the print's pitch (PP-03). `over`: the print's own pitch, when the offered pitch took its place (RF-02); else null. */
  | { kind: 'preview'; id: number; data: PreviewData; ms: number; coarse: boolean; print: boolean; over: number | null }
  /** The preview could not be built (the build gives the reason); the next preview may start. 'memory': at the print's pitch, for lack of memory (PP-05). */
  | { kind: 'preview-refused'; id: number; failure: PreviewFailure | null }
  | { kind: 'checking'; id: number; job: string; triangles: number; warnings: string[] }
  | ({ kind: 'built' } & BuildSummary)
  /** `pitch`: the pitch the refusal offers (WR-31, WR-32). */
  | { kind: 'refused'; id: number; message: string; pitch: number | null }
  | { kind: 'exported'; id: number; format: ExportFormat | 'zip'; bytes: number; name: string; parts: Uint8Array[] | null }
  | { kind: 'export-failed'; id: number; format: ExportFormat; message: string; pitch: number | null }
  | { kind: 'relay-open' }
  | { kind: 'relay-write'; chunk: Uint8Array }
  | { kind: 'relay-close' }
  | { kind: 'relay-abort' }
  | ({ kind: 'check-result' } & CheckResult)
  /** AT-03: what Auto tone's search found; null if it could not run. */
  | { kind: 'auto-tone-result'; id: number; result: AutoToneResult | PhotoToneResult | null }
  /** BJ-08: a call into the parts kernel starts; the page stops the worker if it has not ended within `limitMs`. */
  | { kind: 'kernel-start'; limitMs: number }
  | { kind: 'kernel-end' };

const scope = self as unknown as WorkerScope;
const post = (message: FromWorker, transfer: Transferable[] = []) => scope.postMessage(message, transfer);

/** BT-04: the next kernel call hangs, as the test hook asks. */
let hangNextKernelCall = false;

// BJ-08, BJ-09: each call into the parts kernel is reported with its time
// limit, so the page can end this worker if the call does not return. The
// message is posted before the call starts, so it reaches the page even
// while the call holds the worker.
watchKernelCalls({
  start(triangles) {
    const hang = hangNextKernelCall;
    hangNextKernelCall = false;
    post({ kind: 'kernel-start', limitMs: hang ? HANG_HOOK_LIMIT_MS : kernelTimeLimitMs(triangles) });
    if (hang) for (;;); // a call that never returns, until the page ends the worker
  },
  end() {
    post({ kind: 'kernel-end' });
  },
});

/** A photo, decoded; its name names the job (EX-11). */
interface Photo {
  name: string;
  image: Rgba8;
}
let current:
  | { id: number; job: string; mesh: Mesh; validation: Validation; params: BuildParams; colour?: undefined }
  | { id: number; job: string; colour: ColourPanelModel; validations: Validation[]; params: BuildParams }
  | null = null;

/** I-01: 8-bit RGBA in sRGB, rows from the top, camera orientation applied. */
async function decodePhoto(file: File): Promise<Rgba8> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'default' });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error('this browser cannot read the photo');
  ctx.drawImage(bitmap, 0, 0);
  const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height, { colorSpace: 'srgb' }).data;
  const image = { width: bitmap.width, height: bitmap.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  bitmap.close();
  return image;
}

/** WR-32: the smallest pitch whose triangle count falls to the warning level (1,000,000 at the defaults). */
function pitchUnderWarning(params: BuildParams): number | null {
  const level = params.limits?.warn ?? 1_000_000;
  try {
    if (params.shape === 'cylinder') return cylinderPitchUnder(params.diameter, params.height, params.pitch, level, params.repeat);
    if (params.shape === 'nightlight') return panelPitchUnder(params.width, params.height, params.pitch, level);
    if (params.shape === 'colour') return colourPitchUnder(params.width, params.height, params.pitch, level);
    return domePitchUnder({ ...DOME_DEFAULTS, ...settingsOf(params) } as never, level);
  } catch {
    return null;
  }
}

function settingsOf(params: BuildParams): Record<string, unknown> {
  const { shape: _shape, testHook: _hook, ...settings } = params;
  return settings;
}

function testOutOfMemory(): never {
  throw new RangeError('Array buffer allocation failed (test hook)'); // WA-04
}

/**
 * PV-07, PV-11, UI-30: the preview alone, at the job's own pitch while Print
 * pitch is on (PP-02), or at the pitch offered in its place while the job is
 * refused only for its triangle count (RF-02). The triangle levels never apply
 * to it (RF-01). The full build that follows (in the other worker) reports any
 * refusal; a preview at the print's pitch that runs out of memory says so, and
 * the page turns Print pitch off (PP-05).
 */
function preview(id: number, photo: Photo | null, params: BuildParams, coarse: boolean, printPitch: boolean): void {
  if (!photo) {
    post({ kind: 'preview-refused', id, failure: null });
    return;
  }
  const t0 = performance.now();
  // RF-02: at the print's pitch, a job over this device's refusal level takes the pitch its refusal offers.
  const atPrint = previewDivisions(coarse, printPitch) === PRINT_DIVISIONS;
  const offered = atPrint ? offeredPitch(params.shape, settingsOf(params), photo.image.width / photo.image.height, params.limits) : null;
  const plan = previewPlan(coarse, printPitch, params.pitch, offered);
  const print = plan.divisions === PRINT_DIVISIONS;
  // PE-06: ?test=oom-preview runs out of memory on each preview at the print's pitch, the offered one included (RF-02).
  const settings = { ...settingsOf(params), pitch: plan.pitch };
  const result = previewAttempt(params.shape, photo.image, settings, plan.divisions, print && params.testHook === 'oom-preview' ? testOutOfMemory : undefined);
  if (!result.data) {
    post({ kind: 'preview-refused', id, failure: result.failure });
    return;
  }
  const data = result.data;
  try {
    const arrays = [data.positions, data.normals, data.indices, data.thickness, data.litPoint, data.litNormal, data.wall, ...(data.transmission ? [data.transmission] : []), ...(data.photoArea ? [data.photoArea] : []), ...(data.smooth ? [data.smooth.normals] : [])];
    const buffers = arrays.map((a) => a.buffer as ArrayBuffer);
    post({ kind: 'preview', id, data, ms: performance.now() - t0, coarse, print, over: plan.over }, buffers);
  } catch (error) {
    post({ kind: 'preview-refused', id, failure: print && outOfMemory(error) ? 'memory' : null });
  }
}

interface Model {
  mesh: Mesh;
  thickness: Float64Array;
  tMin: number;
  triangles: number;
  warnings: string[];
  size: string;
  height: number;
  diameter: number;
  /** PG-01: the printing guide's facts. */
  guide: GuideFacts;
}

/** Builds the export mesh of one shape (no check yet); `job` names it for its printing guide. */
async function buildModel(params: BuildParams, image: Rgba8, job: string): Promise<Model> {
  const settings = settingsOf(params);
  // UI-12: the Model tab's size, written as the printing guide writes it (GA-02).
  if (params.shape === 'cylinder') {
    const model: CylinderModel = await buildCylinder(image, settings as never);
    const size = cylinderSize(model);
    const guide = cylinderFacts(model, job);
    return { mesh: model.mesh, thickness: model.thickness, tMin: model.settings.tMin, triangles: model.triangles, warnings: model.warnings, size, height: model.settings.height, diameter: model.settings.diameter, guide };
  }
  if (params.shape === 'dome') {
    const model: DomeModel = buildDome(image, settings as never);
    const size = domeSize(model);
    const guide = domeFacts(model, job);
    return { mesh: model.mesh, thickness: model.thickness, tMin: model.settings.tMin, triangles: model.triangles, warnings: model.warnings, size, height: model.size[2], diameter: NaN, guide };
  }
  const model: NightlightModel = await buildNightlight(image, settings as never);
  const size = nightlightSize(model);
  const guide = nightlightFacts(model, job);
  return { mesh: model.mesh, thickness: model.thickness, tMin: model.settings.tMin, triangles: model.triangles, warnings: model.warnings, size, height: model.settings.height, diameter: NaN, guide };
}

/** The colour panel: four bodies, each checked on its own (CO-18), with CO-73's counts and CO-23's scores. */
async function buildColour(id: number, params: ColourParams, image: Rgba8, job: string): Promise<void> {
  let model: ColourPanelModel;
  try {
    if (params.testHook === 'oom-build') testOutOfMemory();
    model = buildColourPanel(image, settingsOf(params) as never);
  } catch (error) {
    if (outOfMemory(error)) {
      const pitch = pitchUnderWarning(params);
      post({ kind: 'refused', id, message: memoryMessage('build', params, pitch), pitch });
    } else {
      post({ kind: 'refused', id, message: error instanceof Refusal ? error.message : String(error), pitch: error instanceof PitchRefusal ? error.pitch : null });
    }
    return;
  }
  post({ kind: 'checking', id, job, triangles: model.total, warnings: model.warnings });
  try {
    const validations = model.bodies.map((mesh, b) => validate(mesh, { thickness: model.bodyThickness[b], tMin: model.bodyMinimum[b], selfIntersection: checkSelfIntersection }));
    current = { id, job, colour: model, validations, params };
    let threemf = 0;
    for (const mesh of model.bodies) threemf += (await estimate3mfBytes(mesh, exportMetadata(job))).bytes;
    const failed = validations.findIndex((v) => !v.pass);
    const s = model.settings;
    post({
      kind: 'built',
      id,
      shape: 'colour',
      job,
      triangles: model.total,
      size: colourPanelSize(model),
      height: s.height,
      diameter: NaN,
      warnings: model.warnings,
      checks: validations.flatMap((v, b) => v.checks.map((c) => ({ ...c, name: `${model.names[b]}: ${c.name}` }))),
      pass: failed < 0,
      failed: failed < 0 ? null : `Failed check on body ${model.names[failed]}: ${validations[failed].failed}`,
      files: { stl: model.triangles.reduce((sum, t) => sum + stlBytes(t), 0), threemf, threemfExact: false },
      colour: { names: model.names, colours: model.colours, triangles: model.triangles, matchScore: model.matchScore, builtinScore: model.builtinScore, note: colourPrintNote(s.layerHeight) },
      guide: colourFacts(model, job),
    });
  } catch (error) {
    current = null;
    const memory = outOfMemory(error);
    const pitch = memory ? pitchUnderWarning(params) : null;
    post({ kind: 'refused', id, message: memory ? memoryMessage('check', params, pitch) : `The check failed: ${String(error)}`, pitch });
  }
}

async function build(id: number, photo: Photo | null, params: BuildParams): Promise<void> {
  current = null;
  if (!photo) {
    post({ kind: 'refused', id, message: 'C-02: choose one photo first', pitch: null });
    return;
  }
  if (params.shape === 'colour') return buildColour(id, params, photo.image, jobName(photo.name, 'color-panel')); // EX-11, WR-78
  const job = jobName(photo.name, params.shape); // EX-11, NL-43
  let model: Model;
  try {
    if (params.testHook === 'oom-build') testOutOfMemory();
    hangNextKernelCall = params.testHook === 'hang-kernel';
    model = await buildModel(params, photo.image, job);
  } catch (error) {
    if (outOfMemory(error)) {
      const pitch = pitchUnderWarning(params);
      post({ kind: 'refused', id, message: memoryMessage('build', params, pitch), pitch });
    } else {
      // BJ-05: a failed band join is refused, naming the join; nothing is written.
      const message = error instanceof Refusal || error instanceof JoinFailed ? error.message : String(error);
      post({ kind: 'refused', id, message, pitch: error instanceof PitchRefusal ? error.pitch : null });
    }
    return;
  } finally {
    hangNextKernelCall = false;
  }
  post({ kind: 'checking', id, job, triangles: model.triangles, warnings: model.warnings });
  try {
    const validation = validate(model.mesh, { thickness: model.thickness, tMin: model.tMin, selfIntersection: checkSelfIntersection });
    current = { id, job, mesh: model.mesh, validation, params };
    const threemf = await estimate3mfBytes(model.mesh, exportMetadata(job));
    post({
      kind: 'built',
      id,
      shape: params.shape,
      job,
      triangles: model.triangles,
      size: model.size,
      height: model.height,
      diameter: model.diameter,
      warnings: model.warnings,
      checks: validation.checks,
      pass: validation.pass,
      failed: validation.failed === null ? null : `Failed check: ${validation.failed}`,
      files: { stl: stlBytes(model.triangles), threemf: threemf.bytes, threemfExact: threemf.exact },
      guide: model.guide,
    });
  } catch (error) {
    current = null;
    const memory = outOfMemory(error);
    const pitch = memory ? pitchUnderWarning(params) : null;
    post({ kind: 'refused', id, message: memory ? memoryMessage('check', params, pitch) : `The check failed: ${String(error)}`, pitch });
  }
}

/** WR-32: says what ran out of memory and offers a pitch. */
function memoryMessage(what: 'build' | 'check' | 'export', params: BuildParams, pitch: number | null): string {
  const level = (params.limits?.warn ?? 1_000_000).toLocaleString('en-US');
  const offer = pitch === null ? '' : `; a pitch of ${pitch} mm brings it to ${level} triangles or fewer`;
  return `WR-32: the ${what} ran out of memory on this device${offer}`;
}

let relayWaiting: (() => void) | null = null;
function relay(message: FromWorker, transfer: Transferable[] = []): Promise<void> {
  return new Promise((resolve) => {
    relayWaiting = resolve;
    post(message, transfer);
  });
}

async function openSink(handle: FileSystemFileHandle, opened: { abort: () => Promise<void> }): Promise<ByteSink> {
  try {
    const writable = await handle.createWritable();
    opened.abort = () => writable.abort();
    return { write: (chunk) => writable.write(chunk as Uint8Array<ArrayBuffer>), close: () => writable.close() };
  } catch {
    // This browser does not let a Worker open the file: the page writes each piece.
    await relay({ kind: 'relay-open' });
    opened.abort = () => relay({ kind: 'relay-abort' });
    return {
      async write(chunk) {
        const copy = chunk.slice();
        await relay({ kind: 'relay-write', chunk: copy }, [copy.buffer]);
      },
      close: () => relay({ kind: 'relay-close' }),
    };
  }
}

async function exportFile(id: number, format: ExportFormat, handle: FileSystemFileHandle | null, testHook?: TestHook): Promise<void> {
  if (!current || current.id !== id) {
    post({ kind: 'export-failed', id, format, message: 'The settings changed after the check. Wait for the new check, then export again.', pitch: null });
    return;
  }
  const { job, params } = current;
  const opened = { abort: async () => undefined as void };
  const memory = handle ? null : new MemorySink();
  try {
    const sinkFor = async () => {
      const sink = memory ?? (await openSink(handle!, opened));
      // WA-04: the hook runs out of memory on the first write, whatever the file's size.
      return testHook === 'oom-export' ? failingSink(sink, testOutOfMemory) : sink;
    };
    // CO-70, CO-71: the colour panel's 3MF holds four parts; its STL choice is a zip of four files.
    const colourFormat = format === 'stl' ? 'stl-zip' : '3mf';
    const bytes = current.colour
      ? await exportColourPanel(current.colour, current.validations, colourFormat, job, sinkFor)
      : await exportMesh(current.mesh, current.validation, format, job, sinkFor);
    const kind = current.colour && format === 'stl' ? 'zip' : format;
    const name = current.colour ? colourFileName(job, colourFormat) : `${job}.${format}`;
    if (memory) {
      const parts = memory.parts();
      post({ kind: 'exported', id, format: kind, bytes, name, parts }, parts.map((p) => p.buffer as ArrayBuffer));
    } else {
      post({ kind: 'exported', id, format: kind, bytes, name: handle!.name, parts: null });
    }
  } catch (error) {
    await opened.abort().catch(() => undefined); // EX-02: no partial file remains; a download is never started
    const outOfMem = outOfMemory(error);
    const pitch = outOfMem ? pitchUnderWarning(params) : null;
    const message = outOfMem ? memoryMessage('export', params, pitch) : error instanceof ExportRefused ? error.message : `Export failed: ${String(error)}`;
    post({ kind: 'export-failed', id, format, message, pitch });
  }
}

/**
 * WR-40, WR-41: one device check job: the shape at its defaults with this
 * pitch, built from a generated photo, checked, and written as 3MF and binary
 * STL into memory, never saved. No triangle limit applies: the check is what
 * finds the limits. It records the times and sizes, and no peak memory.
 */
async function checkJob(id: number, shape: CheckShape, pitch: number): Promise<void> {
  const result: CheckResult = { id, ok: false, error: null, triangles: 0, buildMs: 0, checkMs: 0, export3mfMs: 0, exportStlMs: 0, bytes3mf: 0, bytesStl: 0 };
  if (shape === 'colour') {
    // CO-73: the colour panel's four bodies, each checked, then its 3MF and its zip of STL files.
    try {
      let t = performance.now();
      const model = buildColourPanel(checkPhoto(), { ...COLOUR_PANEL_DEFAULTS, pitch, limits: { warn: Infinity, refuse: Infinity } });
      result.triangles = model.total;
      result.buildMs = performance.now() - t;      t = performance.now();
      const validations = model.bodies.map((mesh, b) => validate(mesh, { thickness: model.bodyThickness[b], tMin: model.bodyMinimum[b], selfIntersection: checkSelfIntersection }));
      result.checkMs = performance.now() - t;      for (const format of ['3mf', 'stl-zip'] as const) {
        t = performance.now();
        const bytes = await exportColourPanel(model, validations, format, 'device-check-colour', async () => new MemorySink());        if (format === '3mf') [result.export3mfMs, result.bytes3mf] = [performance.now() - t, bytes];
        else [result.exportStlMs, result.bytesStl] = [performance.now() - t, bytes];
      }
      result.ok = true;
    } catch (error) {
      result.error = outOfMemory(error) ? `ran out of memory (${String(error)})` : String(error instanceof Error ? error.message : error);
    }
    post({ kind: 'check-result', ...result });
    return;
  }
  try {
    const defaults = shape === 'cylinder' ? CYLINDER_DEFAULTS : shape === 'nightlight' ? NIGHTLIGHT_DEFAULTS : DOME_DEFAULTS;
    const params = { ...defaults, shape, pitch, limits: { warn: Infinity, refuse: Infinity } } as unknown as BuildParams;
    let t = performance.now();
    const model = await buildModel(params, checkPhoto(), 'device-check');
    result.triangles = model.triangles;
    result.buildMs = performance.now() - t;    t = performance.now();
    const validation = validate(model.mesh, { thickness: model.thickness, tMin: model.tMin, selfIntersection: checkSelfIntersection });
    result.checkMs = performance.now() - t;    for (const format of ['3mf', 'stl'] as const) {
      t = performance.now();
      const sink = new MemorySink();
      const bytes = await exportMesh(model.mesh, validation, format, `device-check-${shape}`, async () => sink);      if (format === '3mf') {
        result.export3mfMs = performance.now() - t;
        result.bytes3mf = bytes;
      } else {
        result.exportStlMs = performance.now() - t;
        result.bytesStl = bytes;
      }
    }
    result.ok = true;
  } catch (error) {
    result.error = outOfMemory(error) ? `ran out of memory (${String(error)})` : String(error instanceof Error ? error.message : error);
  }
  post({ kind: 'check-result', ...result });
}

/**
 * Auto tone's search of the photo, with the tone settings in force; null if it cannot run. AP-01: for a planet map,
 * version 1.3's (AT-10 to AT-19, AT-36); for photos and art, AP-02 to AP-08's.
 */
function toneSearch(photo: Photo | null, tone: ToneParams, finder: ArrayBuffer | null, search: ToneSearch): AutoToneResult | PhotoToneResult | null {
  if (!photo) return null;
  try {
    const cascade = cascadeOf(finder);
    return search === 'maps' ? autoTone([photo.image], toneOf(tone), cascade) : photoTone([photo.image], toneOf(tone), cascade);
  } catch {
    return null;
  }
}

/** AT-31, AT-32: the cascade sent, or null with none or with bytes that are not one: the search then runs as if Favor faces were off. */
function cascadeOf(bytes: ArrayBuffer | null): Cascade | null {
  if (!bytes) return null;
  try {
    return readCascade(new Uint8Array(bytes));
  } catch {
    return null;
  }
}

/**
 * The photo sent last, once it is read; null with none, or with one that cannot
 * be read. Two can be read at once, and a small one can be ready before a large
 * one sent first. So each job is of the photo that was sent before it, and the
 * page hears only of the newest (MP-05).
 */
let photoRead: Promise<Photo | null> = Promise.resolve(null);
let photoTurn = 0;

scope.onmessage = (event: MessageEvent) => {
  const message = event.data as ToWorker;
  switch (message.kind) {
    case 'relay-ack': {
      const waiting = relayWaiting;
      relayWaiting = null;
      waiting?.();
      return;
    }
    case 'photo': {
      current = null;
      const { name } = message.file;
      const turn = ++photoTurn;
      photoRead = decodePhoto(message.file).then(
        (image) => {
          if (turn === photoTurn) post({ kind: 'photo-ready', name, width: image.width, height: image.height });
          return { name, image };
        },
        (error: unknown) => {
          if (turn === photoTurn) post({ kind: 'photo-failed', message: `The photo could not be read: ${String(error)}` });
          return null;
        },
      );
      return;
    }
    case 'build':
      void photoRead.then((photo) => build(message.id, photo, message.params));
      return;
    case 'preview':
      void photoRead.then((photo) => preview(message.id, photo, message.params, message.coarse, message.printPitch));
      return;
    case 'export':
      void exportFile(message.id, message.format, message.handle, message.testHook);
      return;
    case 'check':
      void checkJob(message.id, message.shape, message.pitch);
      return;
    case 'auto-tone':
      void photoRead.then((photo) => post({ kind: 'auto-tone-result', id: message.id, result: toneSearch(photo, message.tone, message.finder, message.search) }));
  }
};
