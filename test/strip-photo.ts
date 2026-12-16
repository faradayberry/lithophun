// A synthetic photo of the calibration strip on a lit screen, as FA-04 describes it, from a camera model of its own:
// the same model as the calibration's tests, for a photo of any size and at any scale. Used by the filament
// library's tests (LC-02, LC-03).

import type { Pt } from '../src/calibrate.js';
import { enc } from '../src/photo.js';
import type { Rgba8 } from '../src/png.js';
import { genericWhite } from '../src/profile.js';
import { stepThickness } from '../src/strip.js';

const generic = genericWhite();

export interface Camera {
  width: number;
  height: number;
  /** Pixels per mm at the photo's centre. */
  pixelsPerMm: number;
}

/** FA-04's photo: 3,000 × 2,000 pixels, 13 pixels per mm at the centre. */
export const FA04: Camera = { width: 3000, height: 2000, pixelsPerMm: 13 };

export interface View {
  /** The strip's turn on the screen, in degrees. */
  turn: number;
  /** How far the camera is off square, in degrees, about an axis in the screen at `axis` degrees. */
  tilt: number;
  axis: number;
}

/** FA-04's four turns, each 10° off square. */
export const VIEWS: View[] = [0, 90, 180, 270].map((turn) => ({ turn: turn + 4, tilt: 10, axis: 30 }));

const DISTANCE = 400; // mm from the camera to the screen

function trig(view: View) {
  const r = Math.PI / 180;
  return { ct: Math.cos(view.turn * r), st: Math.sin(view.turn * r), ca: Math.cos(view.tilt * r), sa: Math.sin(view.tilt * r), cp: Math.cos(view.axis * r), sp: Math.sin(view.axis * r) };
}

/** Strip (x, z) in mm to photo pixels: turned about the strip's centre, tilted, then seen in perspective. */
export function project(camera: Camera, view: View, x: number, z: number): Pt {
  const { ct, st, ca, sa, cp, sp } = trig(view);
  const xc = x - 60, zc = z - 12.5;
  const X = xc * ct - zc * st, Y = xc * st + zc * ct;
  const X1 = X * cp + Y * sp, Y1 = -X * sp + Y * cp;
  const Yt = Y1 * ca, Zt = Y1 * sa;
  const X2 = X1 * cp - Yt * sp, Y2 = X1 * sp + Yt * cp;
  const s = (camera.pixelsPerMm * DISTANCE) / (DISTANCE + Zt);
  return [camera.width / 2 + s * X2, camera.height / 2 + s * Y2];
}

/** Photo pixels back to strip (x, z), the exact inverse of project(). */
function unproject(camera: Camera, view: View, u: number, v: number): Pt {
  const { ct, st, ca, sa, cp, sp } = trig(view);
  const focal = camera.pixelsPerMm * DISTANCE;
  const p = (u - camera.width / 2) / focal, q = (v - camera.height / 2) / focal;
  const p1 = p * cp + q * sp, q1 = -p * sp + q * cp;
  const Y1 = (q1 * DISTANCE) / (ca - q1 * sa);
  const X1 = p1 * (DISTANCE + Y1 * sa);
  const X = X1 * cp - Y1 * sp, Y = X1 * sp + Y1 * cp;
  return [X * ct + Y * st + 60, -X * st + Y * ct + 12.5];
}

/** FA-04: the clear screen of luminance 0.8 at the centre, falling by 20% to the corners; step n shows the generic profile's T(0.4 · n), the foot T(8 mm). */
export function render(camera: Camera, view: View): Rgba8 {
  const { width: W, height: H } = camera;
  const CU = W / 2, CV = H / 2;
  const data = new Uint8Array(W * H * 4);
  const foot = generic.T(8);
  const steps = Array.from({ length: 13 }, (_, n) => generic.T(stepThickness(Math.max(1, n))));
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const u = i + 0.5, v = j + 0.5;
      const [x, z] = unproject(camera, view, u, v);
      const light = 0.8 * (1 - (0.2 * ((u - CU) ** 2 + (v - CV) ** 2)) / (CU * CU + CV * CV));
      let y = light;
      if (x >= 0 && x <= 120 && z >= 0 && z <= 25) y = light * (z <= 5 ? foot : steps[Math.min(12, Math.max(1, Math.ceil(x / 10)))]);
      const q = Math.round(255 * enc(Math.min(1, Math.max(0, y))));
      const o = 4 * (j * W + i);
      data[o] = data[o + 1] = data[o + 2] = q;
      data[o + 3] = 255;
    }
  }
  return { width: W, height: H, data };
}

/** The strip's four corners in the photo, (0, 0), (120, 0), (120, 25) and (0, 25): where they would be clicked. */
export const cornersOf = (camera: Camera, view: View): Pt[] => [project(camera, view, 0, 0), project(camera, view, 120, 0), project(camera, view, 120, 25), project(camera, view, 0, 25)];
