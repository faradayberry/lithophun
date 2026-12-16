// The printing guide (PG-01 to PG-09): plain text for the job as it stands,
// the same from the page and from the Node command, and with no date in it,
// so the same job gives the same bytes. Each shape's own lines repeat what its
// addendum says: CY-51, NL-30, NL-42, DM-60, DM-61, DM-77, DM-103, CO-13, CO-70
// and CO-72. A calibration strip's guide follows FC-14's or CO-60's print note.
//
// The Model tab's outer size of each shape is written here too, so that the
// guide's size is the Model tab's (GA-02): the build worker uses these.

import type { CylinderModel } from './cylinder.js';
import { NIGHTLIGHT_NOTE, type NightlightModel } from './nightlight.js';
import { angleText, bulbClearance, needsFineLayers, SCREW_RIB_NOTE, slotsCrossScrews, type DomeModel } from './dome.js';
import type { ColourPanelModel } from './colour-panel.js';
import { colourFileName, exportFileName } from './export.js';
import type { ProfileSpec } from './profile.js';
import type { Mesh } from './mesh.js';
import { plain } from './page-text.js';
import { formatValue } from './slider.js';

/** The Model tab's lengths: to a tenth of a millimetre, with no trailing zero. */
const mm = (v: number) => `${+v.toFixed(1)}`;

/** UI-12: the cylinder's outer size, as the Model tab gives it. */
export function cylinderSize(model: CylinderModel): string {
  const s = model.settings;
  return `${mm(model.outerDiameter)} mm across, ${mm(s.height)} mm tall` + (s.fitDiameter ? `, diameter fitted to ${+s.diameter.toFixed(3)} mm` : '') + (model.fitterGeometry ? ', with the lamp fitter' : '');
}

/** UI-12: the dome's outer size, as the Model tab gives it. */
export function domeSize(model: DomeModel): string {
  return `${mm(model.size[0])} mm across, ${mm(model.size[2])} mm tall as printed (upside down on its lip); bore ${mm(model.geometry.bore)} mm`;
}

/** UI-12: the nightlight shade's outer size, as the Model tab gives it. */
export function nightlightSize(model: NightlightModel): string {
  return `${mm(model.size[0])} mm wide, ${mm(model.size[1])} mm deep, ${mm(model.size[2])} mm tall` + (model.web ? '' : ', no web');
}

/** UI-12: the colour panel's outer size, as the Model tab gives it. */
export function colourPanelSize(model: ColourPanelModel): string {
  const s = model.settings;
  return `${mm(s.width)} × ${mm(s.height)} mm, ${+model.depth.toFixed(2)} mm thick, printed flat`;
}

export type GuideShape = 'cylinder' | 'nightlight' | 'dome' | 'colour';

/** The shapes' names, as the page's Shape choice gives them. */
export const SHAPE_NAMES: Record<GuideShape, string> = { cylinder: 'Cylinder', nightlight: 'Nightlight shade', dome: 'Dome light', colour: 'Color panel' };

/** PG-01: the guide's file name. */
export function guideFileName(job: string): string {
  return `${job}-printing-guide.txt`;
}

/** C-10: the filament profile in use, as the page's list names it. */
export function profileName(profile: ProfileSpec): string {
  return profile.kind === 'generic-white' ? 'Generic white (provisional)' : profile.name;
}

/** What a job's guide needs, gathered from the built model; the export format is chosen apart. */
export interface GuideFacts {
  shape: GuideShape;
  job: string;
  /** The Model tab's size and triangle count (GA-02). */
  size: string;
  triangles: number;
  /** EX-11, CO-70, CO-71: each export's file name. */
  files: { '3mf': string; stl: string };
  /** PG-04: the cylinder has its lamp fitter. */
  fitter: boolean;
  /** CE-08: the cylinder's wall has grooves for the seams. */
  grooves: boolean;
  /** PG-05: the colour panel's layer height. */
  layerHeight: number | null;
  /** PG-06: the dome's vent hole diameter. */
  ventHole: number | null;
  /** PG-06, DM-112: the dome's point angle κ, with the pointed pole on; null without it. */
  pointAngle?: number | null;
  /** PG-07: the filament profile in use; the colour panel's four parts, as CO-70 names them. */
  profile: string;
  parts: readonly string[];
  /** PG-08: the dome's bulb clearance (DM-77), its bulb warnings, and whether DM-103's note shows. */
  tipClearance: number | null;
  bulbWarnings: readonly string[];
  screwNote: boolean;
}

const single = (job: string) => ({ '3mf': exportFileName(job, '3mf'), stl: exportFileName(job, 'stl') });
const none = { fitter: false, grooves: false, layerHeight: null, ventHole: null, parts: [], tipClearance: null, bulbWarnings: [], screwNote: false };

export function cylinderFacts(model: CylinderModel, job: string): GuideFacts {
  return { ...none, shape: 'cylinder', job, size: cylinderSize(model), triangles: model.triangles, files: single(job), fitter: model.fitterGeometry !== null && model.fitterGeometry !== undefined, grooves: model.grooves.length > 0, profile: profileName(model.settings.profile) };
}

export function nightlightFacts(model: NightlightModel, job: string): GuideFacts {
  return { ...none, shape: 'nightlight', job, size: nightlightSize(model), triangles: model.triangles, files: single(job), profile: profileName(model.settings.profile) };
}

export function domeFacts(model: DomeModel, job: string): GuideFacts {
  const s = model.settings;
  return {
    ...none,
    shape: 'dome',
    job,
    size: domeSize(model),
    triangles: model.triangles,
    files: single(job),
    ventHole: s.ventHole,
    pointAngle: s.pointedPole ? s.pointAngle : null,
    profile: profileName(s.profile),
    tipClearance: bulbClearance(s, model.geometry).tip,
    bulbWarnings: model.warnings.filter((w) => w.startsWith('DM-77')),
    screwNote: slotsCrossScrews(s),
  };
}

export function colourFacts(model: ColourPanelModel, job: string): GuideFacts {
  return {
    ...none,
    shape: 'colour',
    job,
    size: colourPanelSize(model),
    triangles: model.total,
    files: { '3mf': colourFileName(job, '3mf'), stl: colourFileName(job, 'stl-zip') },
    layerHeight: model.settings.layerHeight,
    // PG-07: the colour panel's guide names its four parts' filaments, not the white profile.
    profile: '',
    parts: model.names,
  };
}

/** "a, b, c and d". */
export const list = (items: readonly string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

// PG-05: the slicer settings every guide shares.
const WALLS =
  'Wall generator: Classic, not Arachne. Arachne changes the width of its lines to fill thin places, and in a lithophane those changes show as streaks when it is lit. ' +
  'In Bambu Studio and OrcaSlicer the choice is Wall generator, under Quality; in PrusaSlicer it is Perimeter generator, under Layers and perimeters.';
/** PG-05 (2), v1.2: the wall order, second, after the wall generator, for every shape. */
const WALL_ORDER =
  'Wall order: inner walls first, then the outer wall. The outer wall is then laid against a wall already printed, which holds it where the surface leans out over the layer below. ' +
  'In Bambu Studio the choice is Order of walls, set to inner/outer, and in OrcaSlicer it is Walls printing order, set to Inner/Outer, both under Quality; ' +
  'in PrusaSlicer, leave External perimeters first unticked, under Layers and perimeters; in Cura, set Wall Ordering to Inside To Outside, under Walls.';
/** PG-05 (3), v1.4: third, for the colour panel only, so that CO-34's lines print. */
const THIN_WALL =
  'Detect thin wall: on. Fine lines of color, one line wide, blend the colors between whole layers, and the Classic generator leaves most of them out unless this is on. ' +
  'In Bambu Studio and OrcaSlicer it is Detect thin wall, under Strength; in PrusaSlicer, Detect thin walls, under Layers and perimeters; in Cura, Print Thin Walls, under Walls.';
const INFILL = 'Infill: 100%, so that the light passes through solid plastic everywhere.';
/** PG-06 v1.3: the dome's supports with no vent hole, with each slicer's settings and the painted fallback. */
const DOME_SUPPORTS =
  'Supports: on, for overhangs steeper than 70°, as tree supports standing on the bed only. ' +
  'They grow from the bed up through the bore, hold the top of the print where it closes over, and touch only the inside of the globe. ' +
  'In Bambu Studio and OrcaSlicer, under Support, set Type to tree(auto), Threshold angle to 20° and tick On build plate only; ' +
  'in PrusaSlicer, under Support material, set Style to Organic, Overhang threshold to 20° and tick Support on build plate only. ' +
  'Those three measure the angle from flat, so 20° there is 70° from upright. ' +
  'In Cura, under Support, set Support Structure to Tree, Support Overhang Angle to 70° and Support Placement to Touching Buildplate. ' +
  'If the preview shows supports anywhere else, in Bambu Studio or OrcaSlicer set Type to tree(manual) and paint support enforcers over the top of the dome alone with the Sphere tool, ' +
  'which paints through the wall to the inside.';
/** DM-112: the dome's supports with the pointed pole, with its angle as set. */
const pointedSupports = (pointAngle: number) =>
  `Supports: none. The bottom of the globe, the top of the print, comes to a point whose sides lean ${angleText(pointAngle)} from upright, so nothing closes over flat. Turn supports off in the slicer.`;
/** PG-05: the layer height for every shape but the colour panel. */
const LAYERS = 'Layer height: 0.12 mm or finer. Finer layers show more of the picture.';
/** DM-112 v1.16: the dome's layer height with the pointed pole over 55°, with its angle as set. */
const pointedLayers = (pointAngle: number) =>
  `Layer height: 0.1 mm or finer, so that the point's walls, leaning ${angleText(pointAngle)} from upright, rest on the layer below.`;
const SPEED = 'Outer wall speed: 50 mm/s or slower, for a smoother face.';
const SEAM = 'Seam position: Back, or Aligned, where it shows least.';
/** NL-48: the nightlight shade's, whose side edges have a groove for the seams (NL-38). */
const GROOVE_SEAM = "Seam position: Aligned, or Back. The seams then run down the panel's side edges, at Aligned in the fine groove there, and not across the picture.";
/** CE-08: the cylinder's, when its wall has a groove for them in each face (CE-04, CE-05). */
const WALL_GROOVES_SEAM = 'Seam position: Aligned. The seams then run down fine grooves in the border, one on each face of the wall, and not across the picture.';
const colourLayers = (h: number) => `Layer height: ${+h.toFixed(3)} mm for every layer, the first included: the color layers are built on it.`;

/** PG-02: parts in order, each under its heading line; each item a line that starts with "- "; a blank line between parts. */
function guideText(title: string, parts: [string, string[]][]): string {
  const lines = [title];
  for (const [heading, items] of parts) lines.push('', heading, ...items.map((item) => `- ${item}`));
  return `${lines.join('\n')}\n`;
}

/**
 * PG-01 to PG-09: the guide for the job, with the chosen export format's file
 * named. `lamp` is the job's lamp colour temperature in kelvin when the guide
 * is made (PG-09 v1.1; LK-01, LK-05, LK-06): the page's value, or for the Node
 * command LK-05's default. UTF-8 text with line feeds.
 */
export function printingGuide(f: GuideFacts, format: '3mf' | 'stl', lamp: number): string {
  // PG-04: where the model already lies.
  const placement = {
    cylinder: f.fitter ? 'upright, with its lamp fitter on the bed' : 'upright, on its bottom rim',
    nightlight: "standing on the panel's bottom edge, with the clip beside it",
    dome: 'upside down, on its lip',
    colour: 'flat, with the picture side on the bed',
  }[f.shape];
  // PG-06: supports. The dome needs them unless a vent hole of 30 mm or more leaves nothing to close over (DM-61), or
  // its pointed pole closes the top of the print at κ from upright (DM-112).
  const supports =
    f.shape !== 'dome' ? ['Supports: none.']
    : (f.ventHole ?? 0) >= 30 ? ['Supports: none; the vent hole leaves nothing to close over.']
    : typeof f.pointAngle === 'number' ? [pointedSupports(f.pointAngle)]
    : [DOME_SUPPORTS];
  if (f.shape === 'cylinder') supports.push('Brim: about 5 mm, so that the tall shade stays on the bed.');
  const slicer = [
    WALLS,
    WALL_ORDER,
    ...(f.shape === 'colour' ? [THIN_WALL] : []),
    INFILL,
    // PG-05; DM-112: with the pointed pole over 55°, its walls need layers of 0.1 mm or finer.
    f.shape === 'colour' ? colourLayers(f.layerHeight!)
    : typeof f.pointAngle === 'number' && needsFineLayers(f.pointAngle) ? pointedLayers(f.pointAngle)
    : LAYERS,
    SPEED,
    f.shape === 'nightlight' ? GROOVE_SEAM : f.grooves ? WALL_GROOVES_SEAM : SEAM,
    ...supports,
    // PG-07: the filament.
    f.shape === 'colour' ? `Filaments: give each part the filament its name says: ${list(f.parts)}.` : `Filament: ${f.profile}. A white PLA shows a lithophane best.`,
  ];
  // PG-08: the shape's own notes.
  const notes =
    f.shape === 'cylinder' ? ['Use an LED bulb, and keep it away from the wall.']
    : f.shape === 'nightlight' ? [NIGHTLIGHT_NOTE]
    : f.shape === 'colour' ? ['Light it from the white side.']
    : [`The bulb's tip is ${mm(f.tipClearance!)} mm from the inside of the globe at the bottom.`, ...f.bulbWarnings.map(plain), ...(f.screwNote ? [SCREW_RIB_NOTE] : [])];
  return guideText(`Lithophun printing guide: ${f.job}`, [
    ['The model', [`${SHAPE_NAMES[f.shape]}, ${f.size}, ${f.triangles.toLocaleString('en-US')} triangles.`, `Print ${f.files[format]} as it is. It is already placed for printing: ${placement}. Do not rotate or scale it.`]],
    ['Slicer settings', slicer],
    [SHAPE_NAMES[f.shape], notes],
    // PG-09: light, at the lamp colour temperature the preview shows.
    ['Light', [`Use an LED bulb of ${formatValue(lamp)} K, the lamp color temperature in the preview. Other bulbs light it as the preview's slider shows.`]],
  ]);
}

/** The strip's size: its box, along X, Y and Z, in millimetres. */
function boxSize(mesh: Mesh): string {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < mesh.positions.length; k += 3) {
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], mesh.positions[k + a]);
      hi[a] = Math.max(hi[a], mesh.positions[k + a]);
    }
  }
  return `${mm(hi[0] - lo[0])} × ${mm(hi[1] - lo[1])} × ${mm(hi[2] - lo[2])} mm`;
}

/**
 * PG-09: a calibration strip's own guide, from the calibration's Export
 * (TB-11): the model and the slicer settings as for a job, then the strip's
 * print note (FC-14 for the white strip, CO-60's for the colour strip) in
 * place of a shape's notes and Light. Its walls go in the same order as a
 * job's (PG-05 v1.2), so that the strip measures the filament as the
 * lithophanes print it.
 */
export function stripGuide(kind: 'white' | 'colour', mesh: Mesh, job: string, format: '3mf' | 'stl', note: string, layerHeight: number): string {
  const name = kind === 'white' ? 'Calibration strip' : 'Color strip';
  const triangles = mesh.indices.length / 3;
  return guideText(`Lithophun printing guide: ${job}`, [
    [
      'The model',
      [
        `${name}, ${boxSize(mesh)}, ${triangles.toLocaleString('en-US')} triangles.`,
        `Print ${exportFileName(job, format)} as it is. It is already placed for printing: ${kind === 'white' ? 'standing on its foot' : 'flat'}. Do not rotate or scale it.`,
      ],
    ],
    [
      'Slicer settings',
      [
        WALLS,
        WALL_ORDER,
        INFILL,
        kind === 'white' ? 'Layer height: the one you print lithophanes with, so that the strip measures the filament as they will print it.' : colourLayers(layerHeight),
        SPEED,
        SEAM,
        'Supports: none.',
        'Filament: the one to be measured. Print one strip for each filament.',
      ],
    ],
    [name, [note]],
  ]);
}
