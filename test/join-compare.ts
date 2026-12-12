// BT-02: a body put together by the band join,
// against the earlier union of the whole wall. Shared by test/band-join.test.ts
// and the short run in test/random.test.ts.
//
// The joined body is the earlier solid wherever upper part B's lowest grid
// row is a border row (G-10), as at the default pitch. At a coarse pitch that
// row can carry the photo; then BJ-03's row at the cut ends the slope from it
// at z_s instead of at the grid's next row, and the solid differs a little, as
// BJ-07 accepts. Those jobs are compared with
// the band join's own wall united in one piece: B's rows, the row at the cut
// and a row at z = 0, with the joined parts.

import { closedTubeMesh, moveToOrigin } from '../src/closedtube.js';
import { buildCylinder, cylinderCut, cylinderSamples, fitterKernelParts, fitterParts, lastUpperRow, type CylinderSettings } from '../src/cylinder.js';
import { buildNightlight, lastPanelRow, nightlightCut, nightlightKernelParts, nightlightSamples, type NightlightSettings } from '../src/nightlight.js';
import { panelMesh } from '../src/panel.js';
import { freshKernel, uniteParts } from '../src/kernel.js';
import { validate } from '../src/validate.js';
import { checkSelfIntersection } from '../src/selfintersect.js';
import type { Mesh } from '../src/mesh.js';
import type { Rgba8 } from '../src/png.js';

export interface JoinComparison {
  /** M-40 and M-41 on the joined body. */
  valid: boolean;
  failed: string | null;
  /** Whether B's lowest grid row carries the photo; if not, it is a border row and the two solids are the same. */
  photoAtCut: boolean;
  /** (joined − earlier whole union) / earlier, by volume. */
  volumeWhole: number;
  /** The same against BT-02's reference: the earlier whole union when B's lowest grid row is a border row, else the band join's wall united in one piece. */
  volumeReference: number;
  /** The largest difference between the bounding boxes' corners, in mm: against the earlier whole union, and against the reference. */
  boxWhole: number;
  boxReference: number;
}

export function volumeOf(mesh: Mesh): number {
  const p = mesh.positions, idx = mesh.indices;
  let v = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = 3 * idx[t], b = 3 * idx[t + 1], c = 3 * idx[t + 2];
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}

/** The bounding box before the move to the origin: what the move subtracted, and that plus the size. */
function boxOf(mesh: Mesh, offset: readonly number[]): number[] {
  const p = mesh.positions;
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let a = 0; a < 3; a++) hi[a] = Math.max(hi[a], p[i + a]);
  return [offset[0], offset[1], offset[2], offset[0] + hi[0], offset[1] + hi[1], offset[2] + hi[2]];
}

const boxDiff = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));

/** Whether any sample of the row takes the photo; a row with none is a border row (G-10). */
function rowCarriesPhoto(inPhoto: Uint8Array, rowLength: number, row: number): boolean {
  for (let k = row * rowLength; k < (row + 1) * rowLength; k++) if (inPhoto[k] !== 0) return true;
  return false;
}

/** The band join's wall in one piece, united with the cylinder's fitter, as the earlier union did it. */
async function cylinderReference(photo: Rgba8, settings: Partial<CylinderSettings>): Promise<{ mesh: Mesh; offset: number[] }> {
  const c = cylinderSamples(photo, settings);
  const zs = cylinderCut(c.settings);
  const last = lastUpperRow(c.height, c.rowPitch, c.settings.pitch, zs);
  const rows = last + 3;
  const rowZ = new Float64Array(rows);
  for (let j = 0; j <= last; j++) rowZ[j] = c.height - j * c.rowPitch;
  rowZ[last + 1] = zs;
  rowZ[last + 2] = 0;
  const thickness = new Float64Array(rows * c.nU).fill(c.borderValue);
  thickness.set(c.thickness.subarray(0, (last + 1) * c.nU));
  const wall = closedTubeMesh({ nU: c.nU, nV: rows - 1, radius: c.radius, height: c.height, rowPitch: c.rowPitch, thickness, angle: c.angle, inside: c.settings.reliefSide === 'inside', rowZ });
  freshKernel();
  const mesh = await uniteParts([{ kind: 'mesh', mesh: wall }, ...fitterKernelParts(c.settings, fitterParts(c.settings))]);
  return { mesh, offset: moveToOrigin(mesh).min };
}

/** The same for the nightlight shade's panel, plate, clip and web. */
async function nightlightReference(photo: Rgba8, settings: Partial<NightlightSettings>): Promise<{ mesh: Mesh; offset: number[] }> {
  const n = nightlightSamples(photo, settings, false);
  const zs = nightlightCut(n.settings);
  const last = lastPanelRow(n, zs);
  const { nU, nV, depth } = n.panel;
  const H = n.settings.height;
  const rows = last + 3;
  const rowZ = new Float64Array(rows);
  for (let j = 0; j <= last; j++) rowZ[j] = H - (j * H) / nV;
  rowZ[last + 1] = zs;
  rowZ[last + 2] = 0;
  const thickness = new Float64Array(rows * (nU + 1)).fill(n.borderValue);
  thickness.set(n.panel.thickness.subarray(0, (last + 1) * (nU + 1)));
  const wall = panelMesh(nU, rows - 1, n.settings.width, H, depth, thickness, { rowZ });
  freshKernel();
  const mesh = await uniteParts([{ kind: 'mesh', mesh: wall }, ...nightlightKernelParts(n)]);
  return { mesh, offset: moveToOrigin(mesh).min };
}

/** BT-02 for one job of a shape the parts kernel unites: the cylinder with its fitter, or the nightlight shade. */
export async function compareJoin(shape: 'cylinder' | 'nightlight', photo: Rgba8, settings: Record<string, unknown>): Promise<JoinComparison> {
  freshKernel();
  const joined = shape === 'cylinder' ? await buildCylinder(photo, settings, 'band') : await buildNightlight(photo, settings, 'band');
  const validation = validate(joined.mesh, { thickness: joined.thickness, tMin: joined.settings.tMin, selfIntersection: checkSelfIntersection });
  freshKernel();
  const whole = shape === 'cylinder' ? await buildCylinder(photo, settings, 'whole') : await buildNightlight(photo, settings, 'whole');

  let photoAtCut: boolean;
  if (shape === 'cylinder') {
    const c = cylinderSamples(photo, settings);
    photoAtCut = rowCarriesPhoto(c.inPhoto, c.nU, lastUpperRow(c.height, c.rowPitch, c.settings.pitch, cylinderCut(c.settings)));
  } else {
    const n = nightlightSamples(photo, settings, false);
    photoAtCut = rowCarriesPhoto(n.panel.inPhoto, n.panel.nU + 1, lastPanelRow(n, nightlightCut(n.settings)));
  }
  const vJoined = volumeOf(joined.mesh);
  const vWhole = volumeOf(whole.mesh);
  const bJoined = boxOf(joined.mesh, joined.offset);
  const bWhole = boxOf(whole.mesh, whole.offset);
  let volumeReference = (vJoined - vWhole) / vWhole;
  let boxReference = boxDiff(bJoined, bWhole);
  if (photoAtCut) {
    const ref = shape === 'cylinder' ? await cylinderReference(photo, settings) : await nightlightReference(photo, settings);
    const vRef = volumeOf(ref.mesh);
    volumeReference = (vJoined - vRef) / vRef;
    boxReference = boxDiff(bJoined, boxOf(ref.mesh, ref.offset));
  }
  return {
    valid: validation.pass,
    failed: validation.failed,
    photoAtCut,
    volumeWhole: (vJoined - vWhole) / vWhole,
    volumeReference,
    boxWhole: boxDiff(bJoined, bWhole),
    boxReference,
  };
}

/** BT-02's pass: valid; volume within one part in 10⁵ of the reference; bounding box within 10⁻³ mm of it and of the earlier whole union. */
export function joinComparisonFails(c: JoinComparison): string | null {
  if (!c.valid) return `the joined body fails ${String(c.failed)}`;
  if (Math.abs(c.volumeReference) > 1e-5) return `its volume differs from the ${c.photoAtCut ? "band join's wall united in one piece" : 'earlier whole union'} by ${c.volumeReference.toExponential(2)}`;
  if (c.boxReference > 1e-3 || c.boxWhole > 1e-3) return `its bounding box differs by ${Math.max(c.boxReference, c.boxWhole).toExponential(2)} mm`;
  return null;
}
