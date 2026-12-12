// The dome's Preset choice (DM-80 to DM-84, DM-88 to
// DM-91, DM-96, DM-97). Your photo, the default, leaves the photo to the user.
// Each body loads a greyscale map made for its preset, with its
// lightness stretched for a white lithophane (DM-82, DM-89), as the photo of
// its file name, sets the photo kind to Map and places it at the three angles
// its table gives (DM-81, DM-88, DM-97): the Moon as seen from Earth (DM-96).
// Nothing else changes: not the other dome settings, and not the tone
// settings, which every shape shares (DM-84). The page applies it
// (web/main.ts); the site ships each map beside the page (tools/site-files.mjs).

import { DEFAULT_PLACEMENT, type DomeSettings, type Placement } from './dome.js';

export type DomePreset = 'photo' | 'moon' | 'mercury' | 'earth' | 'mars' | 'jupiter' | 'io' | 'europa' | 'ganymede' | 'callisto' | 'enceladus' | 'pluto';
export type BodyId = Exclude<DomePreset, 'photo'>;

/** What a body's preset sets: Map, placed by its facing angle φ_c, face tilt β and photo turn γ (DM-97). Every other setting keeps its value. */
export type PresetSettings = Readonly<Pick<DomeSettings, 'photoKind' | 'facingAngle' | 'faceTilt' | 'photoTurn'>>;

export interface BodyPreset {
  id: BodyId;
  /** Its name in the Preset choice. */
  name: string;
  /** The input it loads: P4 or D1 to D10, kept in inputs/<input>/<file>. */
  input: string;
  /** The photo's file name, and the map's name on the site, beside the page. */
  file: string;
  bytes: number;
  sha256: string;
  settings: PresetSettings;
  /** DM-83, DM-90: shown beside the preset while it is chosen. */
  credit: string;
  /** DM-91: a note shown with the credit, for two of the bodies. */
  note?: string;
  /** DM-96: the Reset position button's words while the preset is chosen; Reset position when absent. */
  resetName?: string;
}

/** DM-97: Map, at φ_c, β and γ. */
const map = (facingAngle: number, faceTilt: number, photoTurn: number): PresetSettings => Object.freeze({ photoKind: 'map', facingAngle, faceTilt, photoTurn });

/** DM-81 to DM-83 and DM-96 for the Moon, and DM-97's table for the ten that follow it, in the Preset choice's order (DM-80). */
export const BODY_PRESETS: readonly BodyPreset[] = Object.freeze(([
  {
    // DM-96: as seen from Earth, the near side's centre facing straight down, north toward the front (-Y) and
    // east, Mare Crisium, toward +X: from the front looking up, and in the Below view, the full Moon as from
    // Earth's northern hemisphere.
    id: 'moon', name: 'Moon', input: 'P4', file: 'moon.png', bytes: 1_579_991,
    sha256: 'd30d856cb635d4eef487847b85ad2210a7bd77e5e1aedc71ec5b8f53ee681393',
    settings: map(0, 90, 0),
    credit: "Moon map: NASA's Scientific Visualization Studio, CGI Moon Kit",
    resetName: 'As seen from Earth',
  },
  {
    // The map's centre faces down, with north toward the front, as for every body that faces down (DM-97).
    id: 'mercury', name: 'Mercury', input: 'D1', file: 'mercury.png', bytes: 1_635_140,
    sha256: 'b8e52ee51b0fe99178b2394d9956144773256008af8ba98964aa85ef4d9a3f98',
    settings: map(0, 90, 0),
    credit: 'Mercury map: USGS Astrogeology Science Center, from MESSENGER data (NASA/JHUAPL/Carnegie Institution of Washington)',
  },
  {
    id: 'earth', name: 'Earth', input: 'D2', file: 'earth.png', bytes: 817_030,
    sha256: '6747a59cb0377d565c1bfe579a4c5a92918b9b390049457e5ee8df5567b9f5f4',
    settings: map(0, 90, 0),
    credit: 'Earth map: NASA Earth Observatory, Blue Marble: Next Generation (July 2004)',
  },
  {
    // The point at 0° and 70° W, by Valles Marineris, faces down, with north toward the front.
    id: 'mars', name: 'Mars', input: 'D3', file: 'mars.png', bytes: 1_031_344,
    sha256: '96eed4926fb897f6c06a416d4bcf30cc76a64fc9033a1f2322befad7889eb1bf',
    settings: map(90, 20, 90),
    credit: 'Mars map: USGS Astrogeology Science Center, from Viking Orbiter data (NASA/JPL)',
  },
  {
    // The Great Red Spot's longitude, after DM-89's turn, faces down, with north toward the front.
    id: 'jupiter', name: 'Jupiter', input: 'D4', file: 'jupiter.png', bytes: 918_007,
    sha256: '11ab90359b076bc15c94d7575577df59d33762a58e7d2dc5f8cd2fbcdce73b36',
    settings: map(0, 90, 0),
    credit: 'Jupiter map: NASA/JPL/Space Science Institute (Cassini, December 2000)',
    note: "Jupiter's clouds as Cassini saw them in December 2000. They have changed since.",
  },
  {
    id: 'io', name: 'Io', input: 'D5', file: 'io.png', bytes: 1_085_521,
    sha256: '44d1c75934628560aa51b5bdca6b94620e38bf496d4e3e7f16f5f9ed69511747',
    settings: map(0, 90, 0),
    credit: 'Io map: USGS Astrogeology Science Center, from Galileo and Voyager data (NASA/JPL)',
  },
  {
    id: 'europa', name: 'Europa', input: 'D6', file: 'europa.png', bytes: 1_461_931,
    sha256: '60d0ab7f514d3991c091dd426d99ba37adaf08874a8721b457b3a8ad5d9d95de',
    settings: map(0, 90, 0),
    credit: 'Europa map: USGS Astrogeology Science Center, from Voyager and Galileo data (NASA/JPL)',
  },
  {
    id: 'ganymede', name: 'Ganymede', input: 'D7', file: 'ganymede.png', bytes: 1_345_922,
    sha256: 'c948e1b062b809ce2cb13b65d486d51ee5c74cec0003c17229a0be4a4c9e47e9',
    settings: map(0, 90, 0),
    credit: 'Ganymede map: USGS Astrogeology Science Center, from Voyager and Galileo data (NASA/JPL)',
  },
  {
    id: 'callisto', name: 'Callisto', input: 'D8', file: 'callisto.png', bytes: 1_381_818,
    sha256: '11735534e48dd1b5e388f952eccc3bb4cd74161a0243a6075ef9372bde29e04d',
    settings: map(0, 90, 0),
    credit: 'Callisto map: USGS Astrogeology Science Center, from Galileo and Voyager data (NASA/JPL)',
  },
  {
    // North at the neck, so the south polar "tiger stripes" face down.
    id: 'enceladus', name: 'Enceladus', input: 'D9', file: 'enceladus.png', bytes: 1_657_187,
    sha256: 'a7e8a09bf3cfb7fafd62f36771aaa7eb0079d276d7344eac75acfe36468964d0',
    settings: map(0, 0, 0),
    credit: 'Enceladus map: P. Schenk and W. McKinnon, from Cassini data (NASA/JPL/Space Science Institute), via the USGS Astrogeology Science Center',
  },
  {
    // The unseen south under the neck, and the point at 0° and 175° E, below Sputnik Planitia, the heart,
    // facing the front, with north straight down.
    id: 'pluto', name: 'Pluto', input: 'D10', file: 'pluto.png', bytes: 817_707,
    sha256: 'ec3024d04d66e41eb444f9cdf597962dafc30bb1efc44149fbf1633332707e86',
    settings: map(175, 0, 180),
    credit: 'Pluto map: NASA/JHUAPL/SwRI/Lunar and Planetary Institute, via the USGS Astrogeology Science Center',
    note: "Pluto's south was in darkness when New Horizons flew past, so that part of the map is plain gray.",
  },
] satisfies BodyPreset[]).map((p) => Object.freeze(p)));

/** DM-80: the choices in the page's order. Your photo is the default. */
export const DOME_PRESETS: readonly DomePreset[] = Object.freeze(['photo', ...BODY_PRESETS.map((p) => p.id)]);
export const DOME_PRESET_DEFAULT: DomePreset = 'photo';
/** Every map is 2048 × 1024 (DM-82, DM-89). */
export const PRESET_MAP_SIZE = Object.freeze({ width: 2048, height: 1024 });

/** A body's preset by its id; undefined for Your photo or anything else. */
export function bodyPreset(id: string): BodyPreset | undefined {
  return BODY_PRESETS.find((p) => p.id === id);
}

/** DM-84: shown with every body's credit. A preset leaves the tone settings alone. */
export const PRESET_TONE_NOTE = 'Best with the Perceptual curve and a measured filament profile.';

/** DM-81, DM-88: the dome's settings once the preset is chosen. */
export function withPreset<T extends Partial<DomeSettings>>(preset: BodyPreset, settings: T): T & PresetSettings {
  return { ...settings, ...preset.settings };
}

/** DM-96: the placement Reset position goes back to: the preset's while one is chosen, otherwise the defaults. */
export function startPlacement(preset: BodyPreset | undefined): Placement {
  const p = preset?.settings ?? DEFAULT_PLACEMENT;
  return { facingAngle: p.facingAngle, faceTilt: p.faceTilt, photoTurn: p.photoTurn };
}

/** DM-96: the button's words: As seen from Earth while Moon is chosen, otherwise Reset position. */
export function resetPositionName(preset: BodyPreset | undefined): string {
  return preset?.resetName ?? 'Reset position';
}
