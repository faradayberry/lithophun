// Command line: one photo to a lithophane, as 3MF and binary STL, or the
// calibration strip.
//
//   node build/src/cli/lithophun.js dome|nightlight|cylinder <photo.png> [options]
//   node build/src/cli/lithophun.js color <photo.png> [options]
//   node build/src/cli/lithophun.js strip [--format ...] [--out DIR]
//   node build/src/cli/lithophun.js color-strip [--layer-height MM] [--out DIR]
//   node build/src/cli/lithophun.js --project <job.lthp> [--out DIR]
//
// Settings not given take their defaults. The validator (M-40, M-41) runs
// before anything is written; a refusal writes no file. WR-77: the color panel
// and the color strip are held back, and refused, unless the test hook
// LITHOPHUN_TEST=color asks for them; WR-78: the command's names are in
// American spelling, while the code's own names stay as they are.

import { mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import { colourFacts, cylinderFacts, domeFacts, guideFileName, nightlightFacts, printingGuide, stripGuide } from '../print-guide.js';
import { inflateSync } from 'node:zlib';
import { decodePng } from '../png.js';
import { buildCylinder, CYLINDER_DEFAULTS, FITTER_NOTE, HUB_NOTE, jobName, Refusal, type CylinderSettings } from '../cylinder.js';
import { buildNightlight, MEASURE_NOTE, NIGHTLIGHT_DEFAULTS, NIGHTLIGHT_NOTE, type NightlightSettings } from '../nightlight.js';
import { bulbClearance, buildDome, DOME_DEFAULTS, DOME_NOTE, MOUNT_NOTE, pointRise, SCREW_RIB_NOTE, slotsCrossScrews, supportsNote, type DomeSettings } from '../dome.js';
import { GENERIC_WHITE, parseProfileFile, profileFrom, type ProfileSpec } from '../profile.js';
import type { ToneCurve } from '../photo.js';
import { buildStrip, PHOTO_STEPS, STRIP_JOB, STRIP_NOTE } from '../strip.js';
import { buildColourPanel, colourPrintNote, COLOUR_PANEL_DEFAULTS, type ColourPanelSettings } from '../colour-panel.js';
import { buildColourStrip, COLOUR_STRIP_JOB, colourStripNote } from '../colour-strip.js';
import { BUILTIN_HEX, parseColourProfileFile, type SlotSpec, type WhiteSpec } from '../colour.js';
import { colourFileName, exportColourPanel, type ColourExportFormat } from '../export.js';
import { validate } from '../validate.js';
import { checkSelfIntersection } from '../selfintersect.js';
import { exportFileName, exportMesh, type ExportFormat } from '../export.js';
import type { Mesh } from '../mesh.js';
import type { ByteSink } from '../sink.js';
import { photoType, projectJobName, projectSettings, readProject } from '../project.js';
import { lampDefault } from '../preview-light.js';
import { plain } from '../page-text.js';
import { COLOR_HELD_BACK, colorPanelSoon, colorStripSoon } from '../held-back.js';

/**
 * RC-01, RC-02: every line the command writes, without rule IDs. A core
 * message keeps its rule's ID at its start as data (RC-04); it goes here.
 */
const say = (line: string): void => console.log(plain(line));

/** WR-77: the color panel and the color strip, held back unless the tests ask for them with the hook LITHOPHUN_TEST=color. */
const COLOR_ON = !COLOR_HELD_BACK || process.env.LITHOPHUN_TEST === 'color';

const USAGE = `Usage: node build/src/cli/lithophun.js <dome|nightlight|cylinder${COLOR_ON ? '|color' : ''}> <photo.png> [options]
       node build/src/cli/lithophun.js strip [--format both|3mf|stl] [--out DIR]${COLOR_ON ? `
       node build/src/cli/lithophun.js color-strip [--layer-height MM] [--format both|3mf|stl] [--out DIR]` : ''}
       node build/src/cli/lithophun.js --project <job.lthp> [--out DIR]
${COLOR_ON ? '' : `
Coming soon: the color panel (color), printed flat in four filaments, and the color strip
(color-strip), which measures a color filament for it.
`}
Project file: a job saved from the page with Save project, run with every
setting, photo and profile it holds, writing the export format it names, as the page does. Its photo must be a PNG.

Calibration strip: twelve steps, 0.4 to 4.8 mm thick, on a foot.${COLOR_ON ? `
Color strip: twelve steps, 1 to 12 layers thick, 120 x 20 mm, for one color filament.

Color panel, printed flat in four filaments:
  --slot1 SPEC --slot2 SPEC --slot3 SPEC   cyan, magenta, yellow, a picked color #RRGGBB,
                                           or a color profile file saved from the page; default cyan, magenta, yellow
  --profile generic-white|FILE  the white filament: a white profile file, or one with channels
  --tc MM              color layer maximum (0.16 to 2.0, default ${COLOUR_PANEL_DEFAULTS.tc})
  --layer-height MM    every layer, the first included (0.04 to 0.4, default ${COLOUR_PANEL_DEFAULTS.layerHeight})
  --saturation N       (0 to 2, default ${COLOUR_PANEL_DEFAULTS.saturation})
  --width MM  --height MM      (10 to 1000; default width ${COLOUR_PANEL_DEFAULTS.width}); the height follows the photo unless --no-lock
  --no-lock            lock proportions off
  --pitch MM           (default ${COLOUR_PANEL_DEFAULTS.pitch})
  --fit keep|fill  --border-width MM  --border-style thick|thin  --border-thickness MM
  --format both|3mf|stl  3MF with four parts, or a zip of four STL files
  Tone: --t-min, --t-max (the white body), --brightness, --contrast, --gamma on each channel` : ''}

Dome light:
  The mount and the bulb, measured with calipers:
  --holder MM          the shade holder's inside diameter; usual sizes are 2 1/4, 3 1/4, 4 and 6 in (40 to 160, default ${DOME_DEFAULTS.holderSize})
  --screw-offset MM    from the holder's top inside down to the middle of the thumb screws (7 to 19, default ${DOME_DEFAULTS.screwOffset})
  --screw-reach MM     how far a thumb screw reaches in from the holder's inner wall, turned fully in (1 to 20, default ${DOME_DEFAULTS.screwReach})
  --holder-depth MM    from the holder's top inside down to its bottom rim (5 to 60, default ${DOME_DEFAULTS.holderDepth})
  --bulb-diameter MM   the bulb's widest diameter (30 to 150, default ${DOME_DEFAULTS.bulbDiameter})
  --bulb-length MM     the bulb's length, taken as hanging from the holder's top inside (30 to 250, default ${DOME_DEFAULTS.bulbLength})
  --globe-drop MM      how far below the holder's rim the globe meets the neck (0 to 50, default ${DOME_DEFAULTS.globeDrop})
                       The lip height, screw band and neck length follow from these.
  --sphere MM          sphere diameter (60 to 300, default ${DOME_DEFAULTS.sphereDiameter})
  --kind disk|map      (default disk)
  --layout half|wrap   (default half)
  --back repeat|border Half layout only (default repeat)
  --circle auto|manual with --circle-x, --circle-y, --circle-radius as fractions of the photo's width
  The photo's placement, for both photo kinds:
  --facing DEG         facing angle: the direction round the axis the photo's center faces; 0 the front, 90 the front viewer's right (-180 to 180, default ${DOME_DEFAULTS.facingAngle})
  --tilt DEG           face tilt: 90 straight down, 0 sideways toward the facing angle, -90 straight up (default ${DOME_DEFAULTS.faceTilt})
  --turn DEG           photo turn about the direction its center faces, counterclockwise as seen from outside (-180 to 180, default ${DOME_DEFAULTS.photoTurn})
  --relief outside|inside (default outside)
  --neck-wall MM       (1.6 to 5, default ${DOME_DEFAULTS.neckWall})
  --slots N            neck slots, 0 for none (default ${DOME_DEFAULTS.neckSlots})
  --slot-width MM      (1.5 to 6, default ${DOME_DEFAULTS.slotWidth})
  --slots-from MM      where the slots begin, down from the top of the lip: from the lip's bottom to the shortest
                       slot above slots to (default: follows the lip's bottom)
  --slots-to MM        where the slots end, down from the top of the lip: from the shortest slot below slots from
                       to 2 mm above the joint (default: follows the neck, 2 mm above the joint)
                       The shortest slot is 3 mm, or half the slot width plus 1 mm if that is more, so that the V
                       at each slot's end nearer the globe leaves it straight sides.
  --vent MM            vent hole diameter, 0 for none (default ${DOME_DEFAULTS.ventHole})
  --pointed-pole       the globe's bottom, the top of the print, comes to a shallow point, so it prints without
                       supports; with outside relief and no vent hole only (default off)
  --point-angle DEG    how far the point's sides lean from upright: 60 prints without supports with layers of 0.1 mm
                       or finer, and 55 with layers of 0.12 mm; a smaller angle makes the point taller (45 to 60,
                       default ${DOME_DEFAULTS.pointAngle})
  --cap-band MM        with a vent hole (default ${DOME_DEFAULTS.capBand})
  --pitch MM           (default ${DOME_DEFAULTS.pitch})
  --border-width MM  --border-style thick|thin  --border-thickness MM (default: follows --t-max)

Nightlight shade:
  --base-diameter MM   diameter of the part the clip goes round, measured in the gap   (8 to 40, default ${NIGHTLIGHT_DEFAULTS.baseDiameter})
  --clip-height MM     thickness of the clip plate, about 0.2 mm under the gap          (0.8 to 20, default ${NIGHTLIGHT_DEFAULTS.clipHeight})
  --width MM           (30 to 150, default ${NIGHTLIGHT_DEFAULTS.width})
  --height MM          (30 to 150, default ${NIGHTLIGHT_DEFAULTS.height}; follows from the width with --lock)
  --lock               lock proportions (default off)
  --corner-radius MM   radius of the panel's four corners; 0 leaves them square (0 to 12, default ${NIGHTLIGHT_DEFAULTS.cornerRadius})
  --clip c|ring        (default c)
  --opening DEG        C only (60 to 160, default ${NIGHTLIGHT_DEFAULTS.openingAngle})
  --clip-wall MM       (1.2 to 4, default ${NIGHTLIGHT_DEFAULTS.clipWall})
  --standoff MM        smooth face to the clip's axis (default ${NIGHTLIGHT_DEFAULTS.standoff})
  --web-height MM      (0.8 to 20, default ${NIGHTLIGHT_DEFAULTS.webHeight})
  --shoulder MM        shoulder clearance (0 to 20, default ${NIGHTLIGHT_DEFAULTS.shoulder})
  --fit keep|fill      photo fit (default keep)
  --pitch MM           (0.05 to 2.5, default ${NIGHTLIGHT_DEFAULTS.pitch})

Cylinder:
  --hub-hole MM        hole in the lamp fitter's hub: measure the lamp's socket or fitting
                       and set it a little larger (5 to 150, default ${CYLINDER_DEFAULTS.hubHole}, provisional)
  --no-fitter          leave out the lamp fitter (it is on by default)
  --hub-width MM       (2 to 20, default ${CYLINDER_DEFAULTS.hubWidth})
  --fitter-thickness MM height of the hub and spokes (1 to 10, default ${CYLINDER_DEFAULTS.fitterThickness})
  --spoke-width MM     (3 to 20, default ${CYLINDER_DEFAULTS.spokeWidth})
  --diameter MM        (20 to 400, default ${CYLINDER_DEFAULTS.diameter})
  --fit-diameter       let the photos set the diameter: d = C / π
  --height MM          (10 to 400, default ${CYLINDER_DEFAULTS.height})
  --repeat 1|2         (default 1)
  --fit keep|fill      photo fit (default keep)
  --border-width MM    (0 to 50, default 2)    --border-style thick|thin   (default thick)
  --border-thickness MM (default: follows --t-max)  --divider MM           (0 to 50, default 2)
  --relief outside|inside  (default outside)
  --pitch MM           (0.05 to 2.5, default ${CYLINDER_DEFAULTS.pitch})

Tone, for every shape:
  --t-min MM           thinnest wall (0.2 to 5, default 0.8)
  --t-max MM           thickest wall (t-min + 0.2 to 20, default 3.0); the border follows it unless set
  --curve linear|transmission|perceptual   (default linear)
  --polarity positive|negative             (default positive: dark is thick)
  --brightness N  --contrast N  --gamma N  (-1 to 1; -0.95 to 0.95; 0.25 to 4; defaults 0, 0, 1)
  --profile generic-white|FILE             filament profile: generic white (default) or a profile file
                                           saved from the page's calibration

All shapes:
  --format both|3mf|stl (default both)  --out DIR (default out)
  --guide              also write <job>-printing-guide.txt, the printing guide, naming the first format written;
                       for a calibration strip, the strip's own guide`;
// RC-01, RC-02: the help names no rule; the rules each option follows are in the
// settings table (src/ui-settings.ts) and the shapes' checks.

interface Args {
  shape: 'nightlight' | 'cylinder' | 'dome' | 'strip' | 'colour' | 'colour-strip';
  photo: string;
  options: Record<string, string>;
  flags: Set<string>;
}

/** WR-78: each command's name, in American spelling, and the shape the code knows it by. */
const COMMANDS: Readonly<Record<string, Args['shape']>> = { nightlight: 'nightlight', cylinder: 'cylinder', dome: 'dome', strip: 'strip', color: 'colour', 'color-strip': 'colour-strip' };

function parseArgs(argv: string[]): Args {
  const [command, ...rest] = argv;
  const shape = command !== undefined && Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
  if (!shape) throw new Error(USAGE);
  // WR-77: refused before anything else is read.
  if (!COLOR_ON && shape === 'colour') throw colorPanelSoon('WR-77');
  if (!COLOR_ON && shape === 'colour-strip') throw colorStripSoon();
  const options: Record<string, string> = {};
  const flags = new Set<string>();
  let photo = '';
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--lock' || arg === '--no-lock' || arg === '--help' || arg === '--no-fitter' || arg === '--fit-diameter' || arg === '--guide' || arg === '--pointed-pole') flags.add(arg.slice(2));
    else if (arg.startsWith('--')) {
      if (i + 1 >= rest.length) throw new Error(`${arg} needs a value\n\n${USAGE}`);
      options[arg.slice(2)] = rest[++i];
    } else photo = arg;
  }
  if (flags.has('help') || (!photo && shape !== 'strip' && shape !== 'colour-strip')) throw new Error(USAGE);
  return { shape, photo, options, flags };
}

function numberOption(options: Record<string, string>, name: string): number | undefined {
  return name in options ? Number(options[name]) : undefined;
}

interface ToneOptions {
  tMin?: number;
  tMax?: number;
  curve?: ToneCurve;
  polarity?: 'positive' | 'negative';
  brightness?: number;
  contrast?: number;
  gamma?: number;
  profile?: ProfileSpec;
}

/** C-04 to C-10: the tone settings every shape takes. `--profile` is generic-white or a profile file (FC-42, FC-43). */
async function toneOptions(options: Record<string, string>): Promise<ToneOptions> {
  const tone: ToneOptions = {};
  for (const [key, name] of [['tMin', 't-min'], ['tMax', 't-max'], ['brightness', 'brightness'], ['contrast', 'contrast'], ['gamma', 'gamma']] as const) {
    const v = numberOption(options, name);
    if (v !== undefined) tone[key] = v;
  }
  if (options.curve) tone.curve = options.curve as ToneCurve;
  if (options.polarity) tone.polarity = options.polarity as ToneOptions['polarity'];
  if (options.profile) {
    if (options.profile === 'generic-white') {
      tone.profile = GENERIC_WHITE;
    } else {
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(options.profile));
      } catch {
        throw new Refusal('FC-42', `the profile file ${options.profile} could not be read as UTF-8 text`);
      }
      tone.profile = parseProfileFile(text);
    }
  }
  return tone;
}

function toneLine(s: { curve: ToneCurve; polarity: string; tMin: number; tMax: number; brightness: number; contrast: number; gamma: number; profile: ProfileSpec }): string {
  const curve = { linear: 'Linear', transmission: 'Transmission', perceptual: 'Perceptual' }[s.curve];
  return `Tone: ${curve}, ${s.polarity}, ${s.tMin} to ${s.tMax} mm, brightness ${s.brightness}, contrast ${s.contrast}, gamma ${s.gamma}, profile ${profileFrom(s.profile).name}`;
}

function fileSink(path: string): () => Promise<ByteSink> {
  return async () => {
    const handle = await open(path, 'w');
    return { write: async (chunk) => void (await handle.write(chunk)), close: () => handle.close() };
  };
}

async function writeAll(mesh: Mesh, validation: ReturnType<typeof validate>, job: string, formats: ExportFormat[], out: string): Promise<void> {
  for (const c of validation.checks) say(`  ${c.pass ? 'pass' : 'FAIL'}  ${c.name}: ${c.detail} (${(c.ms / 1000).toFixed(2)} s)`); // RC-03
  if (!validation.pass) {
    say(`Export refused. Failed check: ${validation.failed}. No file was written.`);
    process.exitCode = 1;
    return;
  }
  await mkdir(out, { recursive: true });
  for (const format of formats) {
    const path = `${out}/${exportFileName(job, format)}`;
    try {
      const bytes = await exportMesh(mesh, validation, format, job, fileSink(path));
      say(`Wrote ${path} (${bytes.toLocaleString('en-US')} bytes)`);
    } catch (error) {
      await rm(path, { force: true }); // EX-02: no partial file remains
      throw error;
    }
  }
}

async function readText(path: string, rule: string): Promise<string> {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path));
  } catch {
    throw new Refusal(rule, `the profile file ${path} could not be read as UTF-8 text`);
  }
}

/** CO-06: cyan, magenta, yellow, a picked #RRGGBB, or a colour profile file (CO-63). */
async function slotOption(value: string, slot: number): Promise<SlotSpec> {
  const v = value.trim();
  if (v in BUILTIN_HEX) return { kind: 'builtin', colour: v as keyof typeof BUILTIN_HEX };
  if (/^#[0-9a-fA-F]{6}$/.test(v)) return { kind: 'picked', hex: v };
  const spec = parseColourProfileFile(await readText(v, 'CO-63'));
  if (!spec) throw new Refusal('CO-06', `slot ${slot} takes a color profile; ${v} is a white profile`);
  return spec;
}

/** CO-07: the white filament: generic white, a white profile file, or one with channels. */
async function whiteOption(value: string): Promise<WhiteSpec> {
  if (value === 'generic-white') return GENERIC_WHITE;
  const text = await readText(value, 'FC-42');
  return parseColourProfileFile(text) ?? parseProfileFile(text);
}

async function colourPanel(image: ReturnType<typeof decodePng>, photo: string, options: Record<string, string>, flags: Set<string>, format: string, out: string): Promise<void> {
  const settings: Partial<ColourPanelSettings> = {};
  const map: [keyof ColourPanelSettings, string][] = [
    ['width', 'width'], ['height', 'height'], ['pitch', 'pitch'], ['tc', 'tc'], ['layerHeight', 'layer-height'],
    ['saturation', 'saturation'], ['tMin', 't-min'], ['tMax', 't-max'], ['brightness', 'brightness'], ['contrast', 'contrast'],
    ['gamma', 'gamma'], ['borderWidth', 'border-width'], ['borderThickness', 'border-thickness'],
  ];
  for (const [key, name] of map) {
    const v = numberOption(options, name);
    if (v !== undefined) (settings as Record<string, number>)[key] = v;
  }
  for (const name of ['curve', 'polarity']) {
    if (options[name]) say(`Note: --${name} does not apply to the color panel; separation takes its place.`); // CO-12
  }
  if (flags.has('no-lock')) settings.lock = false;
  if (flags.has('lock')) settings.lock = true;
  if (options.fit) settings.fit = options.fit as ColourPanelSettings['fit'];
  if (options['border-style']) settings.borderStyle = options['border-style'] as ColourPanelSettings['borderStyle'];
  if (options.profile) settings.profile = await whiteOption(options.profile);
  const slots = [...COLOUR_PANEL_DEFAULTS.slots];
  for (let k = 1; k <= 3; k++) if (options[`slot${k}`]) slots[k - 1] = await slotOption(options[`slot${k}`], k);
  settings.slots = slots;
  const formats: ColourExportFormat[] = format === 'both' ? ['3mf', 'stl-zip'] : format === '3mf' ? ['3mf'] : format === 'stl' ? ['stl-zip'] : [];
  if (formats.length === 0) throw new Error(`unknown format ${format}`);

  const model = buildColourPanel(image, settings);
  const s = model.settings;
  const job = jobName(photo, 'color-panel'); // EX-11, WR-78
  say(`Job ${job}: color panel ${s.width} x ${+s.height.toFixed(3)} mm, ${+model.depth.toFixed(3)} mm deep, printed flat; pitch ${s.pitch} mm, layer height ${s.layerHeight} mm`);
  say(`Color layers up to ${s.tc} mm; white body ${s.tMin} to ${s.tMax} mm; saturation ${s.saturation}; brightness ${s.brightness}, contrast ${s.contrast}, gamma ${s.gamma}`);
  const trio = model.trio;
  say(`Filaments: ${model.names.map((n, k) => `${n} (${model.colours[k]})`).join(', ')}`);
  say(`  gray mix A^-1·1 = (${trio.greyMix!.map((v) => v.toFixed(3)).join(', ')}); condition number ${trio.condition.toFixed(2)}; balance ${trio.balance.toFixed(2)}`);
  say(`  hues ${trio.hues.map((h) => `${h.h.toFixed(1)}°`).join(', ')}; largest gap ${trio.largestGap.toFixed(1)}°`);
  say(`Match score: ${(100 * model.matchScore).toFixed(1)}%, built-in cyan, magenta and yellow ${(100 * model.builtinScore).toFixed(1)}%`);
  say(`Triangles: ${model.names.map((n, k) => `${n} ${model.triangles[k].toLocaleString('en-US')}`).join(', ')}; total ${model.total.toLocaleString('en-US')}`);
  for (const w of model.warnings) say(`Warning: ${w}`);
  say(`Print note: ${colourPrintNote(s.layerHeight)}`);
  const validations = model.bodies.map((mesh, b) => validate(mesh, { thickness: model.bodyThickness[b], tMin: model.bodyMinimum[b], selfIntersection: checkSelfIntersection }));
  validations.forEach((v, b) => {
    say(`Body ${model.names[b]}:`);
    for (const c of v.checks) say(`  ${c.pass ? 'pass' : 'FAIL'}  ${c.name}: ${c.detail} (${(c.ms / 1000).toFixed(2)} s)`);
  });
  const failed = validations.findIndex((v) => !v.pass);
  if (failed >= 0) {
    say(`Export refused. Failed check on body ${model.names[failed]}: ${validations[failed].failed}. No file was written.`);
    process.exitCode = 1;
    return;
  }
  await mkdir(out, { recursive: true });
  for (const f of formats) {
    const path = `${out}/${colourFileName(job, f)}`;
    try {
      const bytes = await exportColourPanel(model, validations, f, job, fileSink(path));
      say(`Wrote ${path} (${bytes.toLocaleString('en-US')} bytes)`);
    } catch (error) {
      await rm(path, { force: true }); // EX-02: no partial file remains
      throw error;
    }
  }
  await writeGuide(flags, true, () => printingGuide(colourFacts(model, job), formats[0] === '3mf' ? '3mf' : 'stl', lampDefault('colour', null)), job, out);
}

/**
 * PG-01: with --guide, the printing guide beside the model's files, naming the first format written. PG-09: its Light
 * line names LK-05's default lamp for the shape, since the command has no lamp option and no preset.
 */
async function writeGuide(flags: Set<string>, passed: boolean, text: () => string, job: string, out: string): Promise<void> {
  if (!flags.has('guide') || !passed) return;
  await mkdir(out, { recursive: true });
  const path = `${out}/${guideFileName(job)}`;
  await writeFile(path, new TextEncoder().encode(text()));
  say(`Wrote ${path} (the printing guide)`);
}

/**
 * PJ-18: runs a project file saved from the page, writing the export format it
 * names, with the same files the page writes. Only --out may be given beside
 * it: the project holds every setting.
 */
async function runProject(args: string[]): Promise<void> {
  const [path, ...rest] = args;
  if (!path) throw new Error(USAGE);
  let out = 'out';
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--out' && i + 1 < rest.length) out = rest[++i];
    else throw new Error(`--project takes only --out DIR beside it, since the project holds every setting: ${rest[i]}\n\n${USAGE}`);
  }
  const t0 = performance.now();
  const project = await readProject(new Uint8Array(await readFile(path)));
  // WR-77: a project saved with the color panel is refused while the color panel is held back.
  if (!COLOR_ON && project.shape === 'colour') throw colorPanelSoon('WR-77');
  const { photo } = project;
  if (photoType(photo.bytes) !== 'png') throw new Refusal('C-02', `the Node command reads PNG photos, and this project's photo ${photo.file} is a JPEG`);
  const image = decodePng(photo.bytes, inflateSync);
  if (image.width !== photo.width || image.height !== photo.height) {
    throw new Refusal('PJ-16', `photo 1 is ${image.width} × ${image.height} pixels, but its crop is the whole of a ${photo.width} × ${photo.height} photo`);
  }
  const job = projectJobName(project.shape, photo.file);
  const settings = projectSettings(project);
  say(`Project ${path}: ${project.shape === 'colour' ? 'color panel' : project.shape}, photo ${photo.file} (${image.width} x ${image.height}), job ${job}, format ${project.format}`);
  for (const note of project.notes ?? []) say(`Note: ${note}`); // LK-03; the lighting changes no file (LK-04)
  if (project.shape === 'dome') {
    // DM-98: a version 2 dome job opens with the three angles that place its photo as version 1.6 did.
    const s = project.settings as Partial<DomeSettings>;
    say(`Photo placed at facing angle ${s.facingAngle}°, face tilt ${s.faceTilt}°, photo turn ${s.photoTurn}°`);
  }
  if (project.shape === 'colour') {
    const model = buildColourPanel(image, settings as Partial<ColourPanelSettings>);
    for (const w of model.warnings) say(`Warning: ${w}`);
    const validations = model.bodies.map((mesh, b) => validate(mesh, { thickness: model.bodyThickness[b], tMin: model.bodyMinimum[b], selfIntersection: checkSelfIntersection }));
    const failed = validations.findIndex((v) => !v.pass);
    if (failed >= 0) {
      say(`Export refused. Failed check on body ${model.names[failed]}: ${validations[failed].failed}. No file was written.`);
      process.exitCode = 1;
      return;
    }
    // CO-70, CO-71: as the page writes it, the 3MF with four parts, or the STL files in a zip.
    const format: ColourExportFormat = project.format === 'stl' ? 'stl-zip' : '3mf';
    await mkdir(out, { recursive: true });
    const file = `${out}/${colourFileName(job, format)}`;
    try {
      const bytes = await exportColourPanel(model, validations, format, job, fileSink(file));
      say(`Wrote ${file} (${bytes.toLocaleString('en-US')} bytes)`);
    } catch (error) {
      await rm(file, { force: true }); // EX-02: no partial file remains
      throw error;
    }
  } else {
    const model =
      project.shape === 'cylinder' ? await buildCylinder(image, settings as Partial<CylinderSettings>)
      : project.shape === 'nightlight' ? await buildNightlight(image, settings as Partial<NightlightSettings>)
      : buildDome(image, settings as Partial<DomeSettings>);
    say(toneLine(model.settings));
    say(`${model.triangles.toLocaleString('en-US')} triangles`);
    for (const w of model.warnings) say(`Warning: ${w}`);
    const validation = validate(model.mesh, { thickness: model.thickness, tMin: model.settings.tMin, selfIntersection: checkSelfIntersection });
    await writeAll(model.mesh, validation, job, [project.format], out);
  }
  say(`Done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

async function main(): Promise<void> {
  if (process.argv[2] === '--project') return runProject(process.argv.slice(3));
  const { shape, photo, options, flags } = parseArgs(process.argv.slice(2));
  const format = options.format ?? 'both';
  const formats: ExportFormat[] = format === 'both' ? ['3mf', 'stl'] : [format as ExportFormat];
  if (shape !== 'colour') for (const f of formats) if (f !== '3mf' && f !== 'stl') throw new Error(`unknown format ${f}`);
  const out = options.out ?? 'out';
  const t0 = performance.now();
  if (shape === 'strip') {
    // FC-10 to FC-14: the calibration strip needs no photo and takes no settings.
    const mesh = buildStrip();
    say(`Calibration strip: 12 steps from 0.4 to 4.8 mm thick, 120 x 8 x 25 mm; ${(mesh.indices.length / 3).toLocaleString('en-US')} triangles`);
    say(`Print note: ${STRIP_NOTE}`);
    say('Photographing the strip:');
    PHOTO_STEPS.forEach((step, k) => say(`  ${k + 1}. ${step}`));
    // FC-13: M-40 and the first two checks of M-41; the strip has no thickness map.
    const validation = validate(mesh, { selfIntersection: checkSelfIntersection });
    await writeAll(mesh, validation, STRIP_JOB, formats, out);
    await writeGuide(flags, validation.pass, () => stripGuide('white', mesh, STRIP_JOB, formats[0], STRIP_NOTE, 0), STRIP_JOB, out); // PG-09
    say(`Done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    return;
  }
  if (shape === 'colour-strip') {
    // CO-60: the colour strip needs no photo; its steps are whole layers of h.
    const h = numberOption(options, 'layer-height') ?? COLOUR_PANEL_DEFAULTS.layerHeight;
    if (!(h >= 0.04 && h <= 0.4)) throw new Refusal('CO-09', `layer height ${h} is outside 0.04 to 0.4`);
    const mesh = buildColourStrip(h);
    say(`Color strip: 12 steps from ${+h.toFixed(3)} to ${+(12 * h).toFixed(3)} mm thick, 120 x 20 mm; ${(mesh.indices.length / 3).toLocaleString('en-US')} triangles`);
    say(`Print note: ${colourStripNote(h)}`);
    const validation = validate(mesh, { selfIntersection: checkSelfIntersection });
    await writeAll(mesh, validation, COLOUR_STRIP_JOB, formats, out);
    await writeGuide(flags, validation.pass, () => stripGuide('colour', mesh, COLOUR_STRIP_JOB, formats[0], colourStripNote(h), h), COLOUR_STRIP_JOB, out); // PG-09
    say(`Done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    return;
  }
  const image = decodePng(await readFile(photo), inflateSync);

  if (shape === 'colour') {
    await colourPanel(image, photo, options, flags, format, out);
    say(`Done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    return;
  }
  if (shape === 'dome') {
    const settings: Partial<DomeSettings> = await toneOptions(options);
    const map: [keyof DomeSettings, string][] = [
      ['holderSize', 'holder'], ['screwOffset', 'screw-offset'], ['screwReach', 'screw-reach'], ['holderDepth', 'holder-depth'],
      ['bulbDiameter', 'bulb-diameter'], ['bulbLength', 'bulb-length'], ['globeDrop', 'globe-drop'],
      ['sphereDiameter', 'sphere'], ['facingAngle', 'facing'], ['faceTilt', 'tilt'], ['photoTurn', 'turn'],
      ['circleX', 'circle-x'], ['circleY', 'circle-y'], ['circleRadius', 'circle-radius'],
      ['neckWall', 'neck-wall'], ['ventHole', 'vent'], ['capBand', 'cap-band'], ['pitch', 'pitch'],
      ['borderWidth', 'border-width'], ['borderThickness', 'border-thickness'], ['neckSlots', 'slots'],
      ['slotWidth', 'slot-width'], ['slotsFrom', 'slots-from'], ['slotsTo', 'slots-to'], ['pointAngle', 'point-angle'],
    ];
    for (const [key, name] of map) {
      const v = numberOption(options, name);
      if (v !== undefined) (settings as Record<string, number>)[key] = v;
    }
    // WR-78: the photo kind is "disk" on the command line, as on the page; the core's value, and a project's, stays
    // "disc", which the command still takes as the release before showed it.
    if (options.kind) settings.photoKind = (options.kind === 'disk' ? 'disc' : options.kind) as DomeSettings['photoKind'];
    if (options.layout) settings.discLayout = options.layout as DomeSettings['discLayout'];
    if (options.back) settings.back = options.back as DomeSettings['back'];
    if (options.circle) settings.discCircle = options.circle as DomeSettings['discCircle'];
    if (options.relief) settings.reliefSide = options.relief as DomeSettings['reliefSide'];
    if (options['border-style']) settings.borderStyle = options['border-style'] as DomeSettings['borderStyle'];
    if (flags.has('pointed-pole')) settings.pointedPole = true; // DM-104
    const model = buildDome(image, settings);
    say(toneLine(model.settings));
    const s = model.settings;
    const g = model.geometry;
    const job = jobName(photo, 'dome'); // DM-53
    const kind = s.photoKind === 'map' ? 'Map' : `Disk, ${s.discLayout === 'wrap' ? 'Wrap' : `Half, back ${s.back === 'repeat' ? 'Repeat' : 'Border'}`}`;
    const placed = `facing angle ${s.facingAngle}°, face tilt ${s.faceTilt}°, photo turn ${s.photoTurn}°`;
    say(`Job ${job}: dome light, sphere ${s.sphereDiameter} mm, ${kind}, ${placed}, relief ${s.reliefSide}`);
    // DM-20, DM-76, DM-77: the mount's sizes and the bulb's room.
    say(`Holder ${s.holderSize} mm: lip ${g.lip.toFixed(1)} mm, neck ${g.neck.toFixed(1)} mm, bore ${g.bore.toFixed(1)} mm`);
    say(`Screw offset ${s.screwOffset} mm, screw reach ${s.screwReach} mm, holder depth ${s.holderDepth} mm, globe drop ${s.globeDrop} mm: lip height ${+g.lipHeight.toFixed(2)} mm, screw band ${g.screwBand} mm, neck length ${+g.neckLength.toFixed(2)} mm`);
    const room = bulbClearance(s, g);
    say(`Bulb ${s.bulbDiameter} x ${s.bulbLength} mm: ${room.bore.toFixed(1)} mm to spare in the bore, the tip ${room.tip.toFixed(1)} mm above the inner face at the bottom, ${room.side.toFixed(1)} mm all round`);
    say(`Photo area ${((g.thetaTop * 180) / Math.PI).toFixed(1)}° to ${((g.thetaEnd * 180) / Math.PI).toFixed(1)}°; vent ${s.ventHole ? `${s.ventHole} mm with an ${s.capBand} mm cap band` : 'none'}`);
    if (model.circle) {
      const c = model.circle;
      say(`Disk circle (${s.discCircle}): center ${c.cx.toFixed(1)}, ${c.cy.toFixed(1)} px, radius ${c.r.toFixed(1)} px, in a ${image.width} x ${image.height} photo`);
    }
    say(`As printed, upside down on its lip: ${model.size.map((v) => v.toFixed(1)).join(' x ')} mm; ${model.triangles.toLocaleString('en-US')} triangles`);
    say(
      s.neckSlots > 0
        ? `Neck slots: ${s.neckSlots}, ${s.slotWidth} mm wide, from ${(g.zTop - g.zB).toFixed(2)} to ${(g.zTop - g.zA).toFixed(2)} mm below the top of the lip` // DM-26, DM-101, DM-102
        : 'Neck slots: none',
    );
    if (slotsCrossScrews(s)) say(`Screws: ${SCREW_RIB_NOTE}`); // DM-103
    // DM-104 to DM-106: the point, and how far its tip lies below the round globe's lowest point.
    if (s.pointedPole) say(`Pointed pole: its sides lean ${s.pointAngle}° from upright, and its tip lies ${pointRise(s.sphereDiameter, s.pointAngle).toFixed(1)} mm below the round globe's bottom`);
    for (const w of model.warnings) say(`Warning: ${w}`);
    say(`Mount: ${MOUNT_NOTE}`);
    say(`Note: ${DOME_NOTE}`);
    if (!g.hole) say(`Supports: ${supportsNote(s)}`); // DM-61: supports, or with the pointed pole none
    const validation = validate(model.mesh, { thickness: model.thickness, tMin: s.tMin, selfIntersection: checkSelfIntersection });
    await writeAll(model.mesh, validation, job, formats, out);
    await writeGuide(flags, validation.pass, () => printingGuide(domeFacts(model, job), formats[0], lampDefault('dome', null)), job, out);
  } else if (shape === 'cylinder') {
    const settings: Partial<CylinderSettings> = await toneOptions(options);
    const map: [keyof CylinderSettings, string][] = [
      ['diameter', 'diameter'], ['height', 'height'], ['hubHole', 'hub-hole'], ['hubWidth', 'hub-width'],
      ['fitterThickness', 'fitter-thickness'], ['spokeWidth', 'spoke-width'], ['borderWidth', 'border-width'],
      ['borderThickness', 'border-thickness'], ['divider', 'divider'], ['pitch', 'pitch'],
    ];
    for (const [key, name] of map) {
      const v = numberOption(options, name);
      if (v !== undefined) (settings as Record<string, number>)[key] = v;
    }
    if ('repeat' in options) settings.repeat = Number(options.repeat) as CylinderSettings['repeat'];
    if (options.fit) settings.fit = options.fit as CylinderSettings['fit'];
    if (options['border-style']) settings.borderStyle = options['border-style'] as CylinderSettings['borderStyle'];
    if (options.relief) settings.reliefSide = options.relief as CylinderSettings['reliefSide'];
    if (flags.has('no-fitter')) settings.fitter = false;
    if (flags.has('fit-diameter')) settings.fitDiameter = true;
    const model = await buildCylinder(image, settings);
    say(toneLine(model.settings));
    const s = model.settings;
    const job = jobName(photo, 'cylinder');
    say(
      `Job ${job}: cylinder ${+s.diameter.toFixed(3)} mm across the smooth face${s.fitDiameter ? ' (fitted to the photos)' : ''}, ` +
        `${s.height} mm tall, outer ${model.outerDiameter.toFixed(3)} mm; relief ${s.reliefSide}; repeat ${s.repeat}`,
    );
    if (model.fitterGeometry) {
      const f = model.fitterGeometry;
      say(`Lamp fitter: hub hole ${s.hubHole} mm, hub ${f.hubInner * 2}–${f.hubOuter * 2} mm across, ${s.fitterThickness} mm thick, three ${s.spokeWidth} mm spokes; bottom band ${model.bottomBand} mm`);
      say(`Measure: ${HUB_NOTE}`);
      say(`Note: ${FITTER_NOTE}`);
    } else {
      say('Lamp fitter: off');
    }
    say(`${model.triangles.toLocaleString('en-US')} triangles, ${model.points.toLocaleString('en-US')} points`);
    for (const w of model.warnings) say(`Warning: ${w}`);
    const validation = validate(model.mesh, { thickness: model.thickness, tMin: model.settings.tMin, selfIntersection: checkSelfIntersection });
    await writeAll(model.mesh, validation, job, formats, out);
    await writeGuide(flags, validation.pass, () => printingGuide(cylinderFacts(model, job), formats[0], lampDefault('cylinder', null)), job, out);
  } else {
    const map: [keyof NightlightSettings, string][] = [
      ['width', 'width'], ['height', 'height'], ['baseDiameter', 'base-diameter'], ['openingAngle', 'opening'],
      ['clipHeight', 'clip-height'], ['clipWall', 'clip-wall'], ['standoff', 'standoff'], ['webHeight', 'web-height'], ['shoulder', 'shoulder'],
      ['cornerRadius', 'corner-radius'], ['pitch', 'pitch'],
    ];
    const settings: Partial<NightlightSettings> = await toneOptions(options);
    for (const [key, name] of map) {
      const v = numberOption(options, name);
      if (v !== undefined) (settings as Record<string, number>)[key] = v;
    }
    if (flags.has('lock')) {
      settings.lock = true;
      if ('height' in options) say('Note: with --lock the height follows from the width and the photo; --height is not used.');
    }
    if (options.clip) settings.clip = options.clip.toLowerCase() as NightlightSettings['clip'];
    if (options.fit) settings.fit = options.fit as NightlightSettings['fit'];
    if (options.orientation) settings.orientation = options.orientation as NightlightSettings['orientation'];
    const model = await buildNightlight(image, settings);
    say(toneLine(model.settings));
    const s = model.settings;
    const job = jobName(photo, 'nightlight'); // NL-43
    say(`Job ${job}: nightlight shade ${s.width} x ${+s.height.toFixed(3)} mm, ${s.clip === 'c' ? `C clip, ${s.openingAngle}° opening` : 'ring clip'}`);
    say(`Base diameter ${s.baseDiameter} mm (clip bore ${2 * model.derived.innerRadius} mm), clip height ${s.clipHeight} mm, standoff ${s.standoff} mm, web ${model.web ? `${s.webHeight} mm` : 'left out'}`);
    // NL-29's expected size, in brackets.
    say(`Size ${model.size.map((v) => v.toFixed(3)).join(' x ')} mm (${model.expectedSize.map((v) => v.toFixed(3)).join(' x ')}); ${model.triangles.toLocaleString('en-US')} triangles`);
    for (const w of model.warnings) say(`Warning: ${w}`);
    say(`Measure: ${MEASURE_NOTE}`);
    say(`Note: ${NIGHTLIGHT_NOTE}`);
    const validation = validate(model.mesh, { thickness: model.thickness, tMin: s.tMin, selfIntersection: checkSelfIntersection });
    await writeAll(model.mesh, validation, job, formats, out);
    await writeGuide(flags, validation.pass, () => printingGuide(nightlightFacts(model, job), formats[0], lampDefault('nightlight', null)), job, out);
  }
  say(`Done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((error: unknown) => {
  if (error instanceof Refusal) say(`Refused. ${error.message}. No file was written.`);
  else say(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
