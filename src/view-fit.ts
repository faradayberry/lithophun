// Where the 3D view looks from (VF-01 to VF-05, with PV-41 and DM-99). It
// starts from the Front, aimed at the middle of the model, far enough away to
// show all of it (VF-04). It starts again so at a change of shape (PV-41), and
// when another photo comes and the model's width or height is over 5% larger or
// smaller (VF-01), as a photo of other proportions makes it while Lock
// proportions is on. At every other change the view stays as the user left it
// (VF-02), unless they have not zoomed and the model has another size that no
// longer shows whole: then it is aimed at the new model, as far away as shows
// all of it, from the same direction (VF-05). These are plain functions of the
// previews and of the camera: the page asks them (web/main.ts), and the view
// draws from where they say (web/preview-gl.ts).

import type { PreviewData, V3 } from './preview-light.js';

/** PV-41: the camera's vertical field of view, in degrees. */
export const FIELD_OF_VIEW = 35;

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** A camera: its position, and its right (x), up (y) and backward (z) directions. */
export interface CameraBasis {
  eye: V3;
  x: V3;
  y: V3;
  z: V3;
}

/**
 * PV-41, DM-100: the camera `distance` from `target`, at `azimuth` round the
 * vertical axis and `elevation` above the horizontal, in radians. Its right
 * is the horizontal direction square to the azimuth, so the picture's top
 * turns smoothly all the way to straight below and straight above: at either
 * pole it neither flips nor spins, its top staying the horizontal direction it
 * had on the way there.
 */
export function cameraBasis(target: V3, distance: number, azimuth: number, elevation: number): CameraBasis {
  const ce = Math.cos(elevation), se = Math.sin(elevation), ca = Math.cos(azimuth), sa = Math.sin(azimuth);
  const z: V3 = [ce * ca, ce * sa, se];
  const eye: V3 = [target[0] + distance * z[0], target[1] + distance * z[1], target[2] + distance * z[2]];
  const x: V3 = [-sa, ca, 0];
  return { eye, x, y: cross(z, x), z };
}

export type ViewName = 'front' | 'side' | 'below';

/** The direction the view looks from: `azimuth` round the vertical axis and `elevation` above the horizontal, in radians. */
export interface ViewDirection {
  azimuth: number;
  elevation: number;
}

/**
 * PV-41, DM-99: the direction of a view button. Front faces the shape's front,
 * and Side is a quarter turn round from it. Below is 45° under the Front view,
 * except where `straightBelow` (the dome): there it looks straight up the axis
 * from under the lowest point, with the front (−Y) at the top of the picture
 * and +X on the right, the Front view turned straight down.
 */
export function viewAngles(name: ViewName, front: V3, straightBelow = false): ViewDirection {
  const az = Math.atan2(front[1], front[0]);
  const below = straightBelow ? -Math.PI / 2 : -Math.PI / 4;
  return { azimuth: name === 'side' ? az + Math.PI / 2 : az, elevation: name === 'below' ? below : 0 };
}

/** Where the view looks from: `distance` mm from `target`, in its direction. */
export interface ViewCamera extends ViewDirection {
  target: V3;
  distance: number;
  /** Whether the user has zoomed since the view last took a distance of its own (VF-04, VF-05). */
  zoomed: boolean;
}

/** What VF-04 needs of a preview: every point the view draws of it, its sizes, and which way it faces. */
export type ViewedMesh = Pick<PreviewData, 'positions' | 'smooth' | 'halfTurn' | 'boundsMin' | 'boundsMax' | 'largest' | 'front' | 'straightBelow' | 'sphere'>;

/** VF-04: the view looks at the middle of the model, halfway along each of its three sizes; at the dome's sphere's centre. */
function middleOf(model: ViewedMesh): V3 {
  const { boundsMin: lo, boundsMax: hi } = model;
  return model.sphere?.centre ?? [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
}

/**
 * How far the model reaches along `n`: the largest p · n over every point p the
 * view draws. PM-02: a wall built half is drawn again, turned half a turn about
 * the axis. PM-01: of the smooth face, only the edges where a rim joins it are
 * among the mesh's points. A tube's and a flat face's points all lie between
 * those edges, but the dome's sphere, which is its outer face while the relief
 * is inside, reaches past its one edge, so it is taken ring by ring.
 */
function reach(model: ViewedMesh, n: V3): number {
  const p = model.positions, turned = model.halfTurn !== undefined;
  const [nx, ny, nz] = n;
  let most = -Infinity;
  for (let k = 0; k < p.length; k += 3) {
    const across = p[k] * nx + p[k + 1] * ny;
    const along = (turned ? Math.abs(across) : across) + p[k + 2] * nz;
    if (along > most) most = along;
  }
  const face = model.smooth;
  if (face?.kind === 'sphere') {
    for (let j = 0; j < face.rows; j++) {
      const v = face.v0 + j * face.dv;
      most = Math.max(most, face.r * (Math.sin(v) * Math.hypot(nx, ny) + Math.cos(v) * nz));
    }
  }
  return most;
}

/** VF-04: the part of the view's height left free above and below the model, and of its width on either side. */
const FREE_EDGE = 1 / 20;
/** VF-04, as PV-41 had it: the view starts this many times the model's largest size away, where that shows all of it. */
const START = 2.5;

/**
 * VF-04: the least distance from `target`, in this direction, that shows every
 * point of the model with the edges free, in a view `aspect` times as wide as
 * it is high. A point q from the target lies (distance − q · z) in front of the
 * camera. There the view reaches `up` times as far up and down, and `aspect`
 * times that to either side, so it shows q where
 * distance >= q · z + |q · y| / up and distance >= q · z + |q · x| / across.
 */
function leastDistance(model: ViewedMesh, target: V3, { azimuth, elevation }: ViewDirection, aspect: number): number {
  const { x, y, z } = cameraBasis(target, 0, azimuth, elevation);
  const up = (1 - 2 * FREE_EDGE) * Math.tan((FIELD_OF_VIEW * Math.PI) / 360), across = up * aspect;
  let least = 0;
  for (const [axis, slope] of [[x, across], [y, up]] as const) {
    for (const side of [1, -1]) {
      const n: V3 = [z[0] + (side * axis[0]) / slope, z[1] + (side * axis[1]) / slope, z[2] + (side * axis[2]) / slope];
      least = Math.max(least, reach(model, n) - dot(target, n));
    }
  }
  return least;
}

/** VF-04: the view of the whole model from this direction: its aim, and its distance. */
function wholeFrom(model: ViewedMesh, { azimuth, elevation }: ViewDirection, aspect: number): ViewCamera {
  const target = middleOf(model);
  const distance = Math.max(START * model.largest, leastDistance(model, target, { azimuth, elevation }, aspect));
  return { target, azimuth, elevation, distance, zoomed: false };
}

/**
 * VF-04: where the view looks from as it starts, at Reset view (both from the
 * Front) and at a view button, in a view `aspect` times as wide as it is high.
 * A button gives `now`, where the view looks from: if the user has zoomed, it
 * keeps that distance.
 */
export function viewFrom(name: ViewName, model: ViewedMesh, aspect: number, now: ViewCamera | null = null): ViewCamera {
  const direction = viewAngles(name, model.front, model.straightBelow);
  return now?.zoomed ? { ...now, ...direction, target: middleOf(model) } : wholeFrom(model, direction, aspect);
}

/** A preview as the view has it: what it is of, the model's size, and the view's own proportions. */
export interface ViewedModel {
  shape: string;
  /** RF-03: the photo's name; null once the view has been emptied, so that any photo that comes is another one. */
  photo: string | null;
  /** The model's width, depth and height in mm, as the Front view has them. */
  size: V3;
  /** How many times as wide as high the view is. */
  aspect: number;
}

export function viewedModel(data: Pick<PreviewData, 'shape' | 'size'>, photo: string | null, aspect: number): ViewedModel {
  return { shape: data.shape, photo, size: data.size, aspect };
}

/** VF-01: the view starts again where a size changes by more than this share of what it was. */
const SIZE_CHANGE = 0.05;
/** A size is a sum of floating-point numbers, so a change of exactly 5% can come out a hair over. Within this share, it is not more. */
const ROUNDING = 1e-6;
const differs = (was: number, is: number): boolean => Math.abs(is - was) > (SIZE_CHANGE + ROUNDING) * was;

/** VF-01: whether the view starts again as the preview `next` comes, where `last` is the last one shown, or null before the first. */
export function viewStartsAgain(last: ViewedModel | null, next: ViewedModel): boolean {
  if (last === null || last.shape !== next.shape) return true; // PV-41
  const [width, , height] = last.size;
  return last.photo !== next.photo && (differs(width, next.size[0]) || differs(height, next.size[2]));
}

/** VF-05: whether the model has another size than the last one shown, or the view itself has other proportions. */
const resized = (last: ViewedModel, next: ViewedModel): boolean => next.aspect !== last.aspect || next.size.some((mm, k) => mm !== last.size[k]);

/**
 * VF-01, VF-02, VF-05: where the view looks from once the preview `next` has
 * come, `model` being its mesh, `last` the last one shown, or null before the
 * first, and `now` where the view looks from; `now` itself where it stays. The
 * page asks the same of the preview in view when the view's own size changes.
 */
export function viewAfter(last: ViewedModel | null, next: ViewedModel, model: ViewedMesh, now: ViewCamera): ViewCamera {
  if (last === null || viewStartsAgain(last, next)) return viewFrom('front', model, next.aspect);
  if (now.zoomed || !resized(last, next)) return now;
  return now.distance >= leastDistance(model, now.target, now, next.aspect) ? now : wholeFrom(model, now, next.aspect);
}
