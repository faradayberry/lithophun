// The Mona Lisa preset of the nightlight shade and the color panel, and the
// rules that presets of every shape share (MP-01 to MP-06, MP-10, MP-11;
// DM-80, DM-81 and DM-88 for the dome's). Each of the two shapes has its own
// picture of the Mona Lisa, loaded as the photo mona-lisa.png; on the color
// panel it also sets Saturation to 2, which its picture was made for (MP-02),
// until the preset ends (MP-10). A body's preset on the dome sets the photo
// kind and the three angles that place the photo, for as long as its map is
// the photo (MP-11).
//
// The page has one photo, so at most one preset is in force, a body on the
// dome or the Mona Lisa, and every shape's Preset choice follows it (MP-04).
// When the shape changes to one that has a picture of its own of the preset in
// force, that picture takes the place of the other shape's (MP-05).
//
// These are plain functions of what the page has of presets. The page does the
// loading and shows the result (web/main.ts), and the site ships each picture
// beside the page (tools/site-files.mjs).

import { BODY_PRESETS, type BodyId, type PresetSettings } from './dome-preset.js';
import type { ProjectShape } from './project.js';

/** A preset of any shape: a body on the dome (DM-80, DM-88), or the Mona Lisa (MP-01). */
export type PresetId = BodyId | 'mona-lisa';
/** What a shape's Preset choice reads: one of its presets, or Your photo, the default. */
export type PresetChoice = 'photo' | PresetId;

/** What choosing a preset on a shape loads as the photo, and sets. */
export interface PresetPicture {
  /** RF-03: the photo's own name for the view: a body's, and one for each of the Mona Lisa's two pictures, which are two photos (MP-06). */
  readonly id: string;
  readonly preset: PresetId;
  /** The shape it is chosen on, whose settings it sets. */
  readonly shape: ProjectShape;
  /** The preset's name in the choice. */
  readonly name: string;
  /** What the page calls the picture while it loads. */
  readonly what: string;
  /** Its input, and its file there, in inputs/<input>/, and on the site, beside the page. */
  readonly input: string;
  readonly file: string;
  readonly bytes: number;
  readonly sha256: string;
  /** The photo's file name, which names the job (EX-11). */
  readonly photo: string;
  /** The shape's settings it changes, by the core's keys. Every other setting keeps its value. */
  readonly settings: Readonly<Record<string, string | number>>;
}

/** MP-02: what the Mona Lisa sets the color panel's Saturation to. */
const SATURATION = 2;

/** MP-02, MP-06: one of the Mona Lisa's pictures, input P5, each loaded as the photo mona-lisa.png. */
const monaLisa = (own: Pick<PresetPicture, 'id' | 'shape' | 'file' | 'bytes' | 'sha256' | 'settings'>): PresetPicture =>
  Object.freeze({ preset: 'mona-lisa', name: 'Mona Lisa', what: 'Mona Lisa picture', input: 'P5', photo: 'mona-lisa.png', ...own });

/** MP-02, MP-06: the Mona Lisa's picture for each shape that offers it. */
export const MONA_LISA: readonly PresetPicture[] = Object.freeze([
  // 1120 × 1420: the head and shoulders in black and white, in the proportions of the shade's picture at its defaults.
  monaLisa({
    id: 'mona-lisa-nightlight', shape: 'nightlight', file: 'mona-lisa-nightlight.png', bytes: 1_024_192,
    sha256: 'd819252337b5cd13f48e0ee27698f1a23031daad47e359d8e7dabcf3911b91cc',
    settings: Object.freeze({}),
  }),
  // 1600 × 2338: the whole painting in color, made for that Saturation.
  monaLisa({
    id: 'mona-lisa-color', shape: 'colour', file: 'mona-lisa-color.png', bytes: 4_549_729,
    sha256: '31c89d5c244da2e9723f87d64eba62ff487f0ea6b6e6f2b8ca62099ea6e90515',
    settings: Object.freeze({ saturation: SATURATION }),
  }),
]);

/** Every preset's picture: the dome's maps, each the photo of its own file name (DM-81, DM-88), and the Mona Lisa's two. */
export const PRESET_PICTURES: readonly PresetPicture[] = Object.freeze([
  ...BODY_PRESETS.map((p): PresetPicture => Object.freeze({
    id: p.id, preset: p.id, shape: 'dome', name: p.name, what: `${p.name} map`, input: p.input, file: p.file, bytes: p.bytes, sha256: p.sha256,
    photo: p.file, settings: p.settings,
  })),
  ...MONA_LISA,
]);

/** The picture a shape's Preset choice loads; undefined for Your photo, and for a preset the shape does not offer. */
export function presetPicture(shape: ProjectShape, choice: string): PresetPicture | undefined {
  return PRESET_PICTURES.find((p) => p.shape === shape && p.preset === choice);
}

/** MP-11: what the settings that a body's preset sets read, as their buttons and boxes have them: the photo kind and the three angles. */
export type MapSettings = Readonly<Record<keyof PresetSettings, string>>;

/** What the page has of presets (MP-04). It has one photo, so this is one for all shapes. */
export interface PresetState {
  /** The preset in force, from the moment it is chosen; null for none. */
  readonly inForce: PresetId | null;
  /** The page's photo, if a preset loaded it; null for a photo of the user's own, a project's, or none. */
  readonly there: PresetPicture | null;
  /** The picture on its way for the preset in force; null when none is. */
  readonly loading: PresetPicture | null;
  /** MP-10: what Saturation read before the Mona Lisa set it, as its box had it; null until it has, and with any other preset or none. */
  readonly saturationBefore: string | null;
  /**
   * MP-11: what the photo kind and the three angles read before a body's map became the photo; null unless a body's map
   * is the photo. It goes with the photo, not with the preset: a map stays the photo after its preset has ended, if the
   * picture that was to take its place could not be loaded.
   */
  readonly mapBefore: MapSettings | null;
}

/**
 * No preset, and no photo that one loaded: as the page opens, and once Your
 * photo has cleared a preset's photo, a photo of the user's own is loaded or a
 * project is opened (DM-81, MP-04).
 */
export const NO_PRESET: PresetState = Object.freeze({ inForce: null, there: null, loading: null, saturationBefore: null, mapBefore: null });

/**
 * MP-02: the state once a preset has ended and the photo that is there stays,
 * as it does when a picture cannot be loaded: it is the user's from then on. If
 * it is a body's map, its photo kind and angles stay with it (MP-11).
 */
export function photoStays(state: PresetState): PresetState {
  return { ...NO_PRESET, mapBefore: state.mapBefore };
}

/** MP-04: what a shape's Preset choice reads: the preset in force if the shape offers it, and otherwise Your photo. */
export function shownPreset(state: PresetState, shape: ProjectShape): PresetChoice {
  return state.inForce !== null && presetPicture(shape, state.inForce) ? state.inForce : 'photo';
}

/**
 * DM-81, MP-02, MP-04: the state once the user changes a shape's Preset
 * choice. A preset ends the one before it, whatever its shape, and its picture
 * starts to load; the photo that is there stays until it arrives. Your photo
 * ends the preset, and clears the photo if a preset loaded it. Each starts
 * afresh (MP-10).
 */
export function choosePreset(state: PresetState, shape: ProjectShape, choice: string): PresetState {
  const picture = presetPicture(shape, choice);
  if (!picture) return clearsPhoto(state, shape, choice) ? NO_PRESET : photoStays(state);
  return { inForce: picture.preset, there: state.there, loading: picture, saturationBefore: null, mapBefore: state.mapBefore };
}

/** DM-81, MP-04: whether that choice clears the photo: Your photo does, if a preset loaded the photo that is there. */
export function clearsPhoto(state: PresetState, shape: ProjectShape, choice: string): boolean {
  return state.there !== null && presetPicture(shape, choice) === undefined;
}

/**
 * MP-05: the state once the shape has changed. A shape with a picture of its
 * own of the preset in force takes that one, and loads it unless it is already
 * there. For any other shape the photo stays: the preset's that is there, or
 * else the one on its way. The same state comes back if nothing changes.
 */
export function presetForShape(state: PresetState, shape: ProjectShape): PresetState {
  if (state.inForce === null) return state;
  const there = state.there?.preset === state.inForce ? state.there : null;
  const needed = presetPicture(shape, state.inForce) ?? there ?? state.loading;
  const loading = needed === there ? null : needed;
  return loading === state.loading ? state : { ...state, loading };
}

/**
 * MP-05: whether the photo that is there is the other shape's picture, whose
 * place the one on its way takes. The page then neither previews nor builds.
 */
export function replacesPicture(state: PresetState): boolean {
  return state.loading !== null && state.there !== null && state.there !== state.loading && state.there.preset === state.inForce;
}

/**
 * DM-81, MP-02: the settings to change once the picture on its way has arrived.
 * MP-10: the Mona Lisa sets Saturation once while it is in force, so a value
 * the user has chosen since is still there after a change of shape and back.
 */
export function settingsOnArrival(state: PresetState): PresetPicture['settings'] {
  return state.loading !== null && state.saturationBefore === null ? state.loading.settings : {};
}

/**
 * The state once the picture on its way has arrived, and is the photo.
 * `saturation` (MP-10) and `map` (MP-11) are what Saturation, and the photo
 * kind and the three angles, read then, before any of those settings changes.
 * One body's map after another keeps what was kept for the first.
 */
export function pictureArrived(state: PresetState, saturation: string, map: MapSettings): PresetState {
  const sets = 'saturation' in settingsOnArrival(state);
  const body = state.loading?.shape === 'dome';
  return {
    ...state,
    there: state.loading,
    loading: null,
    saturationBefore: sets ? saturation : state.saturationBefore,
    mapBefore: body ? state.mapBefore ?? map : null,
  };
}

/**
 * MP-10: what Saturation goes back to as the page's presets go from `was` to
 * `is`: once the Mona Lisa has ended, what it read before, if it still reads
 * what the preset set. Null where it stays as it is: while the preset is in
 * force, and where the user has changed it since.
 */
export function saturationBack(was: PresetState, is: PresetState, reads: string): string | null {
  return was.saturationBefore !== null && is.saturationBefore === null && Number(reads) === SATURATION ? was.saturationBefore : null;
}

/**
 * MP-11: what the photo kind and the three angles go back to as the page's
 * presets go from `was` to `is`: once a body's map is no longer the photo,
 * what they read before one was, also if the user has changed them since. Null
 * where they stay as they are.
 */
export function mapSettingsBack(was: PresetState, is: PresetState): MapSettings | null {
  return is.mapBefore === null ? was.mapBefore : null;
}

/** MP-02: what the page says under the choice while a preset's picture loads. */
export function loadingText(picture: PresetPicture): string {
  return `Loading the ${picture.what}…`;
}

/** MP-02: what it says there when the picture cannot be loaded. */
export function notLoadedText(picture: PresetPicture, reason: string): string {
  return `The ${picture.what} could not be loaded: ${reason}. Choose ${picture.name} to try again.`;
}
