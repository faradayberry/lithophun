// Preview meshes: each shape as it is used
// (PV-40), sampled by the full photo pipeline at PV-07's preview pitch, with
// the longest picture side of PV-42. Both faces of the wall use the same
// samples, so each sample's colour shows on both (PV-32). No kernel union and
// no export orientation: the preview is for looking at, not for printing.

import { checkSettings, CYLINDER_DEFAULTS, cylinderSamples, fitterParts, type CylinderSettings } from './cylinder.js';
import { checkNightlight, clipAngles, clipPoint, derive, NIGHTLIGHT_DEFAULTS, nightlightSamples, type NightlightSettings } from './nightlight.js';
import { checkDome, conePoint, direction, DOME_DEFAULTS, domeSamples, slotRise, type DomeSettings } from './dome.js';
import type { Rgba8 } from './png.js';
import { bulbLamps, type PreviewData, type SmoothFace, type V3 } from './preview-light.js';
import { checkColourPanel, colourSamples, COLOUR_PANEL_DEFAULTS, type ColourPanelSettings } from './colour-panel.js';
import { columnX, panelGrid } from './panel.js';
import { NO_LIMITS, type TriangleLimits } from './limits.js';
import { logR } from './separation.js';

type Ctor<T> = { new (n: number): T };
class Grow<T extends Float32Array | Uint32Array | Uint8Array> {
  data: T;
  length = 0;
  constructor(private readonly make: Ctor<T>) {
    this.data = new make(1 << 16);
  }
  push(...values: number[]): void {
    if (this.length + values.length > this.data.length) {
      const next = new this.make(Math.max(this.data.length * 2, this.length + values.length));
      next.set(this.data);
      this.data = next;
    }
    for (const v of values) this.data[this.length++] = v;
  }
  trimmed(): T {
    return this.data.slice(0, this.length) as T;
  }
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function unit(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 1];
}

interface GridPoint {
  p: V3;
  t: number;
  litP: V3;
  litN: V3;
}

/** A grid point's normal before its neighbours give it one. */
const NO_NORMAL: V3 = [0, 0, 0];

/**
 * Normals from neighbouring points, as the preview's grids have them:
 * across the columns and down the rows, for the first `built` columns, three
 * a point. `point` clamps or wraps a neighbour beyond the grid's edge.
 */
function neighbourNormals(built: number, rows: number, point: (i: number, j: number) => V3): Float32Array {
  const out = new Float32Array(3 * built * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < built; i++) out.set(unit(cross(sub(point(i + 1, j), point(i - 1, j)), sub(point(i, j + 1), point(i, j - 1)))), 3 * (j * built + i));
  }
  return out;
}

/**
 * PM-01: the smooth face's normals, as its own grid of cols × rows had them
 * (PV-06's unlit view shades it by them), for its first `built` columns, from
 * its points (i, j) as the preview built them before.
 */
function faceNormals(cols: number, rows: number, wrap: boolean, built: number, at: (i: number, j: number) => V3): Float32Array {
  return neighbourNormals(built, rows, (i, j) => at(wrap ? (i + cols) % cols : Math.min(cols - 1, Math.max(0, i)), Math.min(rows - 1, Math.max(0, j))));
}

/** Where a part outside the photo wall takes its light: a point and the normal there, toward the lamp's side. */
type LitAt = (p: V3, n: V3) => { p: V3; n: V3 };

class Mesher {
  /** Without `litAt`, the parts that are not the photo wall are lit at their own position (PV-33). */
  constructor(private readonly litAt: LitAt | null = null) {}

  private readonly pos = new Grow(Float32Array);
  private readonly nrm = new Grow(Float32Array);
  private readonly th = new Grow(Float32Array);
  private readonly lp = new Grow(Float32Array);
  private readonly ln = new Grow(Float32Array);
  private readonly wall = new Grow(Uint8Array);
  private readonly idx = new Grow(Uint32Array);
  samples = 0;

  vertex(p: V3, n: V3, t: number, litP: V3, litN: V3, wall: boolean): number {
    const v = this.wall.length;
    this.pos.push(p[0], p[1], p[2]);
    this.nrm.push(n[0], n[1], n[2]);
    this.th.push(t);
    this.lp.push(litP[0], litP[1], litP[2]);
    this.ln.push(litN[0], litN[1], litN[2]);
    this.wall.push(wall ? 1 : 0);
    return v;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /**
   * A grid of photo-wall samples: cols × rows vertices, normals from
   * neighbouring points. Returns the first index. PM-02: only the first
   * `built` columns are built, an open strip of them, but their normals are
   * the whole grid's, a neighbour beyond them being worked out again. The
   * points are kept as numbers while the normals are found, not as an object
   * each (PM-01: what the preview keeps in memory).
   */
  grid(cols: number, rows: number, wrap: boolean, at: (i: number, j: number) => GridPoint, built = cols): number {
    const base = this.wall.length;
    const P = new Float64Array(3 * built * rows);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < built; i++) {
        const g = at(i, j);
        P.set(g.p, 3 * (j * built + i));
        this.vertex(g.p, NO_NORMAL, g.t, g.litP, g.litN, true);
      }
    }
    const point = (i: number, j: number): V3 => {
      const jj = Math.min(rows - 1, Math.max(0, j));
      const ii = wrap ? (i + cols) % cols : Math.min(cols - 1, Math.max(0, i));
      if (ii >= built) return at(ii, jj).p;
      const k = 3 * (jj * built + ii);
      return [P[k], P[k + 1], P[k + 2]];
    };
    this.nrm.data.set(neighbourNormals(built, rows, point), 3 * base);
    const whole = wrap && built === cols;
    for (let j = 0; j + 1 < rows; j++) {
      for (let i = 0; i < (whole ? cols : built - 1); i++) {
        const i1 = (i + 1) % built;
        const a = base + j * built + i, b = base + j * built + i1, c = base + (j + 1) * built + i1, d = base + (j + 1) * built + i;
        this.tri(a, d, c);
        this.tri(a, c, b);
      }
    }
    this.samples += built * rows;
    return base;
  }

  /** The number of indices so far: three a triangle. */
  indexCount(): number {
    return this.idx.length;
  }

  /**
   * PM-01: vertices of the smooth face opposite the relief grid at `base`,
   * only where a rim joins it, each as that face's own grid had it: its point
   * and normal there, and its relief point's thickness and lit point. Each is
   * made once, so a corner is shared by its row and its column.
   */
  smoothEdges(base: number, cols: number, point: (i: number, j: number) => V3, normals: Float32Array) {
    const made = new Map<number, number>();
    const at = (i: number, j: number): number => {
      const k = j * cols + i;
      const known = made.get(k);
      if (known !== undefined) return known;
      const r = base + k;
      const v = this.vertex(
        point(i, j),
        [normals[3 * k], normals[3 * k + 1], normals[3 * k + 2]],
        this.th.data[r],
        [this.lp.data[3 * r], this.lp.data[3 * r + 1], this.lp.data[3 * r + 2]],
        [this.ln.data[3 * r], this.ln.data[3 * r + 1], this.ln.data[3 * r + 2]],
        true,
      );
      made.set(k, v);
      return v;
    };
    return {
      row: (j: number) => Array.from({ length: cols }, (_, i) => at(i, j)),
      column: (i: number, rows: number) => Array.from({ length: rows }, (_, j) => at(i, j)),
      /** Each vertex made, with its grid point. */
      made: () => [...made].map(([k, v]) => ({ v, i: k % cols, j: Math.floor(k / cols) })),
    };
  }

  /** Joins two existing rows of vertices (rims and edges of the photo wall). */
  strip(a: number[], b: number[], wrap: boolean): void {
    const n = a.length;
    for (let i = 0; i < (wrap ? n : n - 1); i++) {
      const i1 = (i + 1) % n;
      this.tri(a[i], b[i], b[i1]);
      this.tri(a[i], b[i1], a[i1]);
    }
  }

  /** A flat-shaded quad of another part (PV-33): wall of thickness t, lit at its own position or where `litAt` says. */
  quad(p: [V3, V3, V3, V3], t: number): void {
    const n = unit(cross(sub(p[1], p[0]), sub(p[3], p[0])));
    const v = p.map((q) => {
      const lit = this.litAt ? this.litAt(q, n) : { p: q, n };
      return this.vertex(q, n, t, lit.p, lit.n, false);
    });
    this.tri(v[0], v[1], v[2]);
    this.tri(v[0], v[2], v[3]);
  }

  /** A band between two outlines of corresponding points, from z0 to z1: top, bottom, both walls, and the ends if open. */
  band(outer: [number, number][], inner: [number, number][], closed: boolean, z0: number, z1: number, t: number): void {
    const n = outer.length;
    const at = (q: [number, number], z: number): V3 => [q[0], q[1], z];
    for (let k = 0; k < (closed ? n : n - 1); k++) {
      const k1 = (k + 1) % n;
      this.quad([at(outer[k], z1), at(outer[k1], z1), at(inner[k1], z1), at(inner[k], z1)], t);
      this.quad([at(outer[k], z0), at(inner[k], z0), at(inner[k1], z0), at(outer[k1], z0)], t);
      this.quad([at(outer[k], z0), at(outer[k1], z0), at(outer[k1], z1), at(outer[k], z1)], t);
      this.quad([at(inner[k], z0), at(inner[k], z1), at(inner[k1], z1), at(inner[k1], z0)], t);
    }
    if (!closed) {
      this.quad([at(outer[0], z0), at(outer[0], z1), at(inner[0], z1), at(inner[0], z0)], t);
      this.quad([at(outer[n - 1], z0), at(inner[n - 1], z0), at(inner[n - 1], z1), at(outer[n - 1], z1)], t);
    }
  }

  /** A box-like prism over a quadrilateral outline. */
  prism(corners: [number, number][], z0: number, z1: number, t: number): void {
    const at = (q: [number, number], z: number): V3 => [q[0], q[1], z];
    const [a, b, c, d] = corners;
    this.quad([at(a, z1), at(b, z1), at(c, z1), at(d, z1)], t);
    this.quad([at(a, z0), at(d, z0), at(c, z0), at(b, z0)], t);
    for (let k = 0; k < 4; k++) {
      const p = corners[k], q = corners[(k + 1) % 4];
      this.quad([at(p, z0), at(q, z0), at(q, z1), at(p, z1)], t);
    }
  }

  /** A ring strip of a surface of revolution (the dome's neck and lip), lit at its own position; `skip` leaves slots open. */
  revolve(phis: Float64Array, a: RingAt, b: RingAt, t: number, skip: Uint8Array | null = null): void {
    const n = phis.length;
    for (let i = 0; i < n; i++) {
      if (skip && skip[i]) continue;
      const i1 = (i + 1) % n;
      this.quad([ringPoint(phis, a, i), ringPoint(phis, b, i), ringPoint(phis, b, i1), ringPoint(phis, a, i1)], t);
    }
  }

  finish(): Pick<PreviewData, 'positions' | 'normals' | 'indices' | 'thickness' | 'litPoint' | 'litNormal' | 'wall' | 'boundsMin' | 'boundsMax' | 'largest' | 'samples'> {
    const positions = this.pos.trimmed();
    const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < positions.length; k += 3) {
      for (let a = 0; a < 3; a++) {
        lo[a] = Math.min(lo[a], positions[k + a]);
        hi[a] = Math.max(hi[a], positions[k + a]);
      }
    }
    return {
      positions,
      normals: this.nrm.trimmed(),
      indices: this.idx.trimmed(),
      thickness: this.th.trimmed(),
      litPoint: this.lp.trimmed(),
      litNormal: this.ln.trimmed(),
      wall: this.wall.trimmed(),
      boundsMin: lo,
      boundsMax: hi,
      largest: Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]),
      samples: this.samples, // PM-01: one grid, the relief face's
    };
  }
}

/**
 * PM-02: the bounds of a wall built half and drawn again turned half a turn
 * about the axis: the half's and the turned half's together.
 */
function boundsWithTurn(lo: V3, hi: V3): { boundsMin: V3; boundsMax: V3; largest: number } {
  const boundsMin: V3 = [Math.min(lo[0], -hi[0]), Math.min(lo[1], -hi[1]), lo[2]];
  const boundsMax: V3 = [Math.max(hi[0], -lo[0]), Math.max(hi[1], -lo[1]), hi[2]];
  return { boundsMin, boundsMax, largest: Math.max(boundsMax[0] - boundsMin[0], boundsMax[1] - boundsMin[1], boundsMax[2] - boundsMin[2]) };
}

/** PM-02: whether the two halves of a twice-round wall's thickness map agree within 0.000001 mm, column i against i + n_u / 2 in every row. */
export function halvesAgree(thickness: Float64Array, nU: number, rows: number): boolean {
  if (nU % 2 !== 0) return false;
  const half = nU / 2;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < half; i++) if (Math.abs(thickness[j * nU + i] - thickness[j * nU + i + half]) > 1e-6) return false;
  }
  return true;
}

/** A ring of the dome's mount: its radius and height, and for the rings at z_a each column's rise into the slots' V (DM-38). */
interface RingAt {
  rho: number;
  z: number;
  rise?: Float64Array;
}

function ringPoint(phis: Float64Array, r: RingAt, i: number): V3 {
  return [r.rho * Math.sin(phis[i]), -r.rho * Math.cos(phis[i]), r.z + (r.rise ? r.rise[i] : 0)];
}

/** PV-07: the preview grid's pitch is max(p, longest picture side / 1024). */
export const PREVIEW_DIVISIONS = 1024;
/** UI-30: while a slider moves, the coarse grid's pitch is max(p, longest picture side / 256). */
export const COARSE_DIVISIONS = 256;
/** PP-02: the preview grid at the print's pitch. PV-07's max(p, side / divisions) with no end to the divisions is p. */
export const PRINT_DIVISIONS = Number.POSITIVE_INFINITY;

/**
 * The preview grid's pitch. The preview runs the same checks as a job, so it
 * stays within C-07's 2.5 mm: on the largest shapes the coarse grid's
 * side / 256 would pass it (a 400 mm cylinder's wrap gives 4.9 mm).
 */
export function previewPitch(p: number, side: number, divisions: number): number {
  return Math.min(2.5, Math.max(p, side / divisions));
}

/** A flat smooth face takes its points' x and z from the relief's (SmoothFace), so it has no radius and no spacing. */
const NO_GRID = { r: 0, u0: 0, du: 0, v0: 0, dv: 0 } as const;

const rowOf = (base: number, cols: number, j: number) => Array.from({ length: cols }, (_, i) => base + j * cols + i);
const columnOf = (base: number, cols: number, rows: number, i: number) => Array.from({ length: rows }, (_, j) => base + j * cols + i);

/** The wall at its thickest, as its settings have it: the maximum thickness, or a thick border's (C-13) if that is more. */
const thickest = (s: { tMax: number; borderStyle: 'thick' | 'thin'; borderThickness?: number }): number =>
  Math.max(s.tMax, s.borderStyle === 'thick' ? s.borderThickness ?? 0 : 0);

/**
 * RF-01: the triangle levels (C-36, C-37, WR-31) apply to the job and its
 * build, never to the preview, so each preview takes its settings without them.
 */
const unlimited = <T extends object>(settings: T): T & { limits: TriangleLimits } => ({ ...settings, limits: NO_LIMITS });

/** The cylinder standing, its axis at x = y = 0, z from 0 to H; the lamp on the axis (PV-21). */
export function previewCylinder(photo: Rgba8, given: Partial<CylinderSettings> = {}, divisions = PREVIEW_DIVISIONS, halfWall = true): PreviewData {
  const settings = unlimited(given);
  const first = checkSettings({ ...CYLINDER_DEFAULTS, ...settings }, photo.width / photo.height).settings;
  const pitch = previewPitch(first.pitch, Math.PI * first.diameter, divisions); // PV-07, PV-42: the wrap length
  const c = cylinderSamples(photo, { ...settings, pitch });
  const s = c.settings;
  const { nU, nV, radius: R, height: H, rowPitch } = c;
  const inside = s.reliefSide === 'inside';
  const tB = s.borderThickness ?? s.tMax;
  const rows = nV + 1;
  const sin = Float64Array.from({ length: nU }, (_, i) => Math.sin(c.angle(i)));
  const cos = Float64Array.from({ length: nU }, (_, i) => Math.cos(c.angle(i)));
  const m = new Mesher();
  const point = (i: number, j: number, rho: number): V3 => [rho * sin[i], -rho * cos[i], H - j * rowPitch];
  // PV-30: the lit face is the inner face, its normal pointing to the axis.
  const sample = (i: number, j: number, rho: number): GridPoint => {
    const t = c.thickness[j * nU + i];
    return { p: point(i, j, rho), t, litP: point(i, j, inside ? R - t : R), litN: [-sin[i], cos[i], 0] };
  };
  // PM-02: a photo twice round on an even n_u gives two halves alike, turned half a turn: columns 0 to n_u / 2 are built.
  // `halfWall` false builds the whole wall as PM-01 says, as when the halves do not agree.
  const half = halfWall && s.repeat === 2 && halvesAgree(c.thickness, nU, rows);
  const built = half ? nU / 2 + 1 : nU;
  const relief = m.grid(nU, rows, true, (i, j) => sample(i, j, R + (inside ? -1 : 1) * c.thickness[j * nU + i]), built);
  // PM-01: the smooth face at R, drawn from the relief grid's points; only its edges, where the rims join it, are built.
  const smoothAt = (i: number, j: number) => point(i, j, R);
  const face: SmoothFace = {
    kind: 'cylinder', cols: built, rows, first: 0, count: m.indexCount(), r: R, y: 0,
    u0: c.angle(0), du: (2 * Math.PI) / nU, v0: H, dv: -rowPitch,
    normals: faceNormals(nU, rows, true, built, smoothAt),
  };
  const smooth = m.smoothEdges(relief, built, smoothAt, face.normals);
  m.strip(rowOf(relief, built, 0), smooth.row(0), !half);
  m.strip(smooth.row(rows - 1), rowOf(relief, built, rows - 1), !half);
  const wall = m.indexCount();
  if (s.fitter) {
    const f = fitterParts(s).geometry;
    const seam = (s.facingAngle * Math.PI) / 180 - Math.PI;
    const ring = (rho: number) => Array.from({ length: 64 }, (_, j): [number, number] => {
      const phi = seam + (2 * Math.PI * j) / 64;
      return [rho * Math.sin(phi), -rho * Math.cos(phi)];
    });
    m.band(ring(f.hubOuter), ring(f.hubInner), true, 0, f.thickness, tB);
    for (const spoke of fitterParts(s).spokes) m.prism(spoke, 0, f.thickness, tB);
  }
  const phiC = (s.facingAngle * Math.PI) / 180;
  const across = 2 * (inside ? R : R + thickest(s));
  const parts = m.finish();
  return {
    shape: 'cylinder',
    ...parts,
    size: [across, across, H],
    // PM-02: the half wall, rims and all, is drawn again turned half a turn about the axis; the fitter is drawn once.
    ...(half ? { ...boundsWithTurn(parts.boundsMin, parts.boundsMax), halfTurn: { first: 0, count: wall } } : {}),
    smooth: face,
    tMin: s.tMin,
    profile: s.profile,
    lampOrigin: [0, 0, 0],
    lampRange: [0, H],
    lampDefault: H / 2,
    lampBase: [0, 0, -1],
    front: [Math.sin(phiC), -Math.cos(phiC), 0],
    below: true,
    pitch,
  };
}

/** The nightlight shade upright with its clip behind; the lamp on the clip's axis (PV-21). */
export function previewNightlight(photo: Rgba8, given: Partial<NightlightSettings> = {}, divisions = PREVIEW_DIVISIONS): PreviewData {
  const settings = unlimited(given);
  const first = checkNightlight({ ...NIGHTLIGHT_DEFAULTS, ...settings }, photo.width / photo.height).settings;
  const d0 = derive(first);
  const side = Math.max(first.width - 2 * first.borderWidth, first.height - first.borderWidth - d0.bottomBand);
  const pitch = previewPitch(first.pitch, side, divisions); // PV-07: the picture area's longer side
  const n = nightlightSamples(photo, { ...settings, pitch });
  const s = n.settings;
  const d = n.derived;
  const { nU, nV, depth: D, insets } = n.panel;
  const W = s.width, H = s.height;
  const tB = s.borderThickness ?? s.tMax;
  const cols = nU + 1, rows = nV + 1;
  const m = new Mesher();
  // NL-32, NL-36: each row runs from side to side of the panel's outline at its height.
  const point = (i: number, j: number, y: number): V3 => [columnX(i, nU, W, insets[j]), y, H - (j * H) / nV];
  // PV-30: the lit face is the smooth face at y = D, facing the lamp behind it (+Y).
  const sample = (i: number, j: number): GridPoint => {
    const t = n.panel.thickness[j * cols + i];
    return { p: point(i, j, D - t), t, litP: point(i, j, D), litN: [0, 1, 0] };
  };
  const relief = m.grid(cols, rows, false, sample);
  // PM-01: the smooth face on the plane y = D, each point opposite its relief point (NL-36); only its edges, where the rims
  // join it, are built.
  const smoothAt = (i: number, j: number): V3 => point(i, j, D);
  const face: SmoothFace = {
    kind: 'plane', cols, rows, first: 0, count: m.indexCount(), y: D, ...NO_GRID,
    normals: faceNormals(cols, rows, false, cols, smoothAt),
  };
  const smooth = m.smoothEdges(relief, cols, smoothAt, face.normals);
  m.strip(rowOf(relief, cols, 0), smooth.row(0), false);
  m.strip(smooth.row(rows - 1), rowOf(relief, cols, rows - 1), false);
  m.strip(smooth.column(0, rows), columnOf(relief, cols, rows, 0), false);
  m.strip(columnOf(relief, cols, rows, nU), smooth.column(nU, rows), false);
  // PV-33: plate, web and clip, as wall of thickness T_b.
  const box = (b: { min: V3; max: V3 }) => m.prism([[b.min[0], b.min[1]], [b.max[0], b.min[1]], [b.max[0], b.max[1]], [b.min[0], b.max[1]]], b.min[2], b.max[2], tB);
  box(n.plate);
  if (n.web) box(n.web);
  const [cx, cy] = n.axis;
  const angles = clipAngles(s);
  const arc = (r: number) => angles.map((a) => clipPoint(cx, cy, r, a));
  m.band(arc(d.outerRadius), arc(d.innerRadius), s.clip === 'ring', 0, s.clipHeight, tB);
  // The clip reaches its outer radius behind its axis, or, a C, as far as its two ends (NL-23, NL-24).
  const behind = d.outerRadius * (s.clip === 'ring' ? 1 : Math.cos((s.openingAngle * Math.PI) / 360));
  return {
    shape: 'nightlight',
    ...m.finish(),
    size: [Math.max(W, 2 * d.outerRadius), thickest(s) + s.standoff + behind, H],
    smooth: face,
    tMin: s.tMin,
    profile: s.profile,
    lampOrigin: [cx, cy, 0],
    lampRange: [0, H],
    lampDefault: Math.min(25, H),
    lampBase: [0, 0, -1],
    front: [0, -1, 0],
    below: false,
    pitch,
  };
}

/**
 * The dome hanging, its centre at the origin and the neck at the top, lit by
 * its bulb on the axis (DM-85 to DM-87). The neck,
 * the lip and the slots' faces take the light of the nearest point of the
 * neck's inner face, the bore; the bands round the photo area take that of
 * the sphere's inner face behind them, as the photo wall does.
 */
export function previewDome(photo: Rgba8, given: Partial<DomeSettings> = {}, divisions = PREVIEW_DIVISIONS): PreviewData {
  const settings = unlimited(given);
  const first = checkDome({ ...DOME_DEFAULTS, ...settings }).settings;
  const pitch = previewPitch(first.pitch, Math.PI * first.sphereDiameter, divisions); // PV-07, PV-42: the equator
  const ds = domeSamples(photo, { ...settings, pitch });
  const s = ds.settings;
  const g = ds.geometry;
  const { nU, nV, R } = g;
  const sign = g.outside ? 1 : -1;
  const tB = s.borderThickness ?? s.tMax;
  const rows = nV + 1;
  // DM-87: the bore at the same angle and height, held to the bore's length, with its normal toward the axis.
  const boreLit: LitAt = (q) => {
    const r = Math.hypot(q[0], q[1]);
    const ux = q[0] / r, uy = q[1] / r;
    const z = Math.min(g.zTop, Math.max(g.zBore, q[2]));
    return { p: [(g.bore / 2) * ux, (g.bore / 2) * uy, z], n: [-ux, -uy, 0] };
  };
  const m = new Mesher(boreLit);
  const thetaR = (j: number) => g.reliefStart + ((g.thetaBot - g.reliefStart) * j) / nV;
  const thetaS = (j: number) => g.smoothStart + ((g.thetaBot - g.smoothStart) * j) / nV;
  const scale = (v: V3, r: number): V3 => [v[0] * r, v[1] * r, v[2] * r];
  // DM-106, DM-107: with the pointed pole, the rows at θ ≥ θ_p lie on the cone, the relief t along m(φ) from its smooth
  // point, and the relief's pole on the axis (R + t) / sin κ below the centre. DM-86: such a sample is lit at its
  // smooth point on the cone, with the normal −m(φ).
  const thetaP = g.thetaP;
  const onCone = (theta: number) => thetaP !== null && theta >= thetaP;
  const coneAt = (i: number, j: number): { smooth: V3; m: V3 } => {
    const c = conePoint(R, thetaP!, thetaR(j));
    const phi = ds.phis[i];
    return { smooth: [c.rho * Math.sin(phi), -c.rho * Math.cos(phi), c.z], m: direction(thetaP!, phi) };
  };
  // PV-30: the lit face is the inner face, its normal pointing to the centre.
  const sample = (i: number, j: number, p: V3): GridPoint => {
    const t = ds.thickness[j * nU + i];
    if (onCone(thetaR(j))) {
      const { smooth, m: mm } = coneAt(i, j);
      return { p, t, litP: smooth, litN: [-mm[0], -mm[1], -mm[2]] };
    }
    const n = direction(thetaR(j), ds.phis[i]);
    return { p, t, litP: scale(n, g.outside ? R : R - t), litN: [-n[0], -n[1], -n[2]] };
  };
  const reliefAt = (i: number, j: number): V3 => {
    const t = ds.thickness[j * nU + i];
    if (!onCone(thetaR(j))) return scale(direction(thetaR(j), ds.phis[i]), R + sign * t);
    if (j === nV) return [0, 0, (R + t) / Math.cos(thetaP!)]; // the pole, cos θ_p = −sin κ
    const { smooth, m: mm } = coneAt(i, j);
    return [smooth[0] + t * mm[0], smooth[1] + t * mm[1], smooth[2] + t * mm[2]];
  };
  const reliefFace = m.grid(nU, rows, true, (i, j) => sample(i, j, reliefAt(i, j)));
  // PM-01: the smooth face on the sphere of radius R, at its own row angles, drawn from the relief grid's points; only
  // the row the vent's band joins is built. Its points are scale(direction(θ_s, φ), R), from each row's and column's sines;
  // with the pointed pole, past θ_p, R / cos(θ_s − θ_p) from the centre, on the cone.
  const radiusS = (j: number) => (onCone(thetaS(j)) ? R / Math.cos(thetaS(j) - thetaP!) : R);
  const sinS = Float64Array.from({ length: rows }, (_, j) => Math.sin(thetaS(j)) * (radiusS(j) / R));
  const cosS = Float64Array.from({ length: rows }, (_, j) => Math.cos(thetaS(j)) * (radiusS(j) / R));
  const sinP = ds.phis.map(Math.sin);
  const cosP = ds.phis.map(Math.cos);
  const smoothAt = (i: number, j: number): V3 => [sinS[j] * sinP[i] * R, -sinS[j] * cosP[i] * R, cosS[j] * R];
  const face: SmoothFace = {
    kind: 'sphere', cols: nU, rows, first: 0, count: m.indexCount(), r: R, y: 0,
    u0: ds.phis[0], du: (2 * Math.PI) / nU, v0: g.smoothStart, dv: (g.thetaBot - g.smoothStart) / nV,
    normals: faceNormals(nU, rows, true, nU, smoothAt),
    ...(thetaP === null ? {} : { cone: thetaP }),
  };
  const smoothFace = m.smoothEdges(reliefFace, nU, smoothAt, face.normals);
  // PV-33: neck, lip and the band round the vent, as wall of thickness T_b.
  const firstOuter = { rho: g.neck / 2, z: g.zJoint };
  const firstInner = { rho: g.bore / 2, z: g.zBore };
  const o0 = { rho: g.lip / 2, z: g.zTop }, o1 = { rho: g.lip / 2, z: g.zTop - g.lipHeight }, o2 = { rho: g.neck / 2, z: g.zTop - g.lipHeight };
  const i0 = { rho: g.bore / 2, z: g.zTop };
  m.revolve(ds.phis, o0, o1, tB);
  m.revolve(ds.phis, o1, o2, tB);
  if (g.slots.length > 0) {
    // The neck slots (DM-26, DM-38): open between z_a and z_b, with their tops, bottoms and sides; each ends at z_a in a
    // V, the rings there raised on the slot's column lines as the export's are (v1.14).
    const skip = new Uint8Array(nU);
    for (const { first, last } of g.slots) for (let i = first; i < last; i++) skip[i] = 1;
    const rise = slotRise(g);
    const o3: RingAt = { rho: g.neck / 2, z: g.zB }, o4: RingAt = { rho: g.neck / 2, z: g.zA, rise };
    const i1: RingAt = { rho: g.bore / 2, z: g.zB }, i2: RingAt = { rho: g.bore / 2, z: g.zA, rise };
    m.revolve(ds.phis, o2, o3, tB);
    m.revolve(ds.phis, o3, o4, tB, skip);
    m.revolve(ds.phis, o4, firstOuter, tB);
    m.revolve(ds.phis, firstInner, i2, tB);
    m.revolve(ds.phis, i2, i1, tB, skip);
    m.revolve(ds.phis, i1, i0, tB);
    const at = (r: RingAt, i: number) => ringPoint(ds.phis, r, i);
    for (const { first, last } of g.slots) {
      for (let i = first; i < last; i++) {
        m.quad([at(o3, i + 1), at(o3, i), at(i1, i), at(i1, i + 1)], tB);
        m.quad([at(o4, i), at(o4, i + 1), at(i2, i + 1), at(i2, i)], tB);
      }
      m.quad([at(o3, first), at(o4, first), at(i2, first), at(i1, first)], tB);
      m.quad([at(o4, last), at(o3, last), at(i1, last), at(i2, last)], tB);
    }
  } else {
    m.revolve(ds.phis, o2, firstOuter, tB);
    m.revolve(ds.phis, firstInner, i0, tB);
  }
  m.revolve(ds.phis, i0, o0, tB);
  if (g.hole) {
    // The band round the vent, from the outer face's last row to the inner face's.
    const relief = rowOf(reliefFace, nU, rows - 1), smooth = smoothFace.row(rows - 1);
    if (g.outside) m.strip(relief, smooth, true);
    else m.strip(smooth, relief, true);
  }
  // DM-106: with the pointed pole the bottom is the cone's point, 1 / sin κ times as far below the centre.
  const below = thetaP === null ? 1 : -1 / Math.cos(thetaP);
  const height = g.zTop + g.rhoO * below;
  const outer = g.outside ? R + thickest(s) : R;
  const parts = m.finish();
  // DM-86: the photo area of DM-33, row by row; both faces of a sample share its row, the smooth face's built points too.
  const photoArea = new Uint8Array(parts.wall.length);
  const inArea = (j: number) => {
    const theta = thetaR(j);
    return theta >= g.thetaTop - 1e-9 && theta <= g.thetaEnd + 1e-9;
  };
  for (let j = 0; j < rows; j++) if (inArea(j)) photoArea.fill(1, reliefFace + j * nU, reliefFace + (j + 1) * nU);
  for (const { v, j } of smoothFace.made()) if (inArea(j)) photoArea[v] = 1;
  return {
    shape: 'dome',
    ...parts,
    smooth: face,
    tMin: s.tMin,
    profile: s.profile,
    // The bulb lights the dome, in place of PV-21's lamp (DM-85).
    lampOrigin: [0, 0, 0],
    lampRange: [-R / 2, R / 2],
    lampDefault: 0,
    lampBase: [0, 0, 1],
    bulb: bulbLamps(g.zTop, s.bulbLength),
    photoArea,
    sphere: { centre: [0, 0, 0], radius: R },
    // DM-95: the Front view faces φ = 0, the −Y side, whatever φ_c is, so moving the photo never moves the views.
    front: [0, -1, 0],
    below: true,
    // DM-99: the dome's Below view looks straight up from under the sphere's lowest point.
    straightBelow: true,
    pitch,
    largest: Math.max(2 * g.rhoO, height),
    size: [2 * outer, 2 * outer, g.zTop + outer * below],
  };
}

/**
 * The colour panel as it is used (PV-40): standing upright, the picture side
 * (the bed side, z = 0 in the file) facing the Front viewer at −Y and the
 * white side facing the lamp behind it. A file point (x, y, z) stands at
 * (W − x, z, y), so the picture reads correctly from the front, as it does
 * from below the bed (CO-14). Each sample's r_c(t), and its depth, come from
 * CO-35's thicknesses: CO-34's whole layers while Print pitch is on, so that
 * the lines that print show, and else those before CO-34, the colours as the
 * lines blend them. Both faces use it. The lamp is on the panel's centre line
 * behind the white side, z_L from the panel's back (CO-36).
 */
export function previewColourPanel(photo: Rgba8, settings: Partial<ColourPanelSettings> = {}, divisions = PREVIEW_DIVISIONS): PreviewData {
  const aspect = photo.width / photo.height;
  const merged: ColourPanelSettings = unlimited({ ...COLOUR_PANEL_DEFAULTS, ...settings });
  const first = checkColourPanel(merged, aspect);
  const s0 = first.settings;
  const side = Math.max(s0.width - 2 * s0.borderWidth, s0.height - 2 * s0.borderWidth);
  const pitch = previewPitch(s0.pitch, side, divisions); // PV-07: the picture area's longer side
  const checked = pitch === s0.pitch ? first : checkColourPanel({ ...merged, pitch }, aspect);
  const s = checked.settings;
  const W = s.width, H = s.height, h = s.layerHeight;
  const { nU, nV } = panelGrid(W, H, pitch);
  const { layers, thickness } = colourSamples(photo, checked, nU, nV, { compare: false, unrounded: divisions !== PRINT_DIVISIONS });
  const cols = nU + 1, rows = nV + 1;
  const count = cols * rows;
  const r = new Float32Array(3 * count);
  const depth = new Float64Array(count);
  const t = new Float64Array(4);
  let D = 0;
  for (let k = 0; k < count; k++) {
    for (let b = 0; b < 4; b++) t[b] = thickness ? thickness[4 * k + b] : layers[4 * k + b] * h;
    // Whole layers are added up first, so that the depth is the export's z_4 to the last bit.
    depth[k] = thickness ? t[0] + t[1] + t[2] + t[3] : (layers[4 * k] + layers[4 * k + 1] + layers[4 * k + 2] + layers[4 * k + 3]) * h;
    D = Math.max(D, depth[k]);
    const y = logR(checked.stack, t);
    for (let c = 0; c < 3; c++) r[3 * k + c] = Math.exp(y[c]);
  }
  const m = new Mesher();
  const sample = (i: number, j: number, front: boolean): GridPoint => {
    const k = j * cols + i;
    const X = W - (i * W) / nU, Z = H - (j * H) / nV;
    return { p: [X, front ? 0 : depth[k], Z], t: depth[k], litP: [X, depth[k], Z], litN: [0, 1, 0] };
  };
  // PM-01: the white side, whose depth is the relief, is the grid; the picture side, flat at y = 0, is drawn from its
  // points. Only the picture side's edges, where the rims join it, are built.
  const back = m.grid(cols, rows, false, (i, j) => sample(i, j, false));
  const frontAt = (i: number, j: number): V3 => sample(i, j, true).p;
  const face: SmoothFace = {
    kind: 'plane', cols, rows, first: 0, count: m.indexCount(), y: 0, ...NO_GRID,
    normals: faceNormals(cols, rows, false, cols, frontAt),
  };
  const front = m.smoothEdges(back, cols, frontAt, face.normals);
  m.strip(front.row(0), rowOf(back, cols, 0), false);
  m.strip(rowOf(back, cols, rows - 1), front.row(rows - 1), false);
  m.strip(columnOf(back, cols, rows, 0), front.column(0, rows), false);
  m.strip(front.column(nU, rows), columnOf(back, cols, rows, nU), false);
  const mesh = m.finish();
  const transmission = new Float32Array(mesh.wall.length * 3);
  transmission.set(r, 3 * back);
  for (const { v, i, j } of front.made()) transmission.set(r.subarray(3 * (j * cols + i), 3 * (j * cols + i) + 3), 3 * v);
  return {
    shape: 'colour',
    ...mesh,
    size: [W, 3 * s.tc + thickest(s), H], // CO-13: three color bodies, and the white one behind them
    smooth: face,
    tMin: s.tMin,
    profile: { kind: 'generic-white' },
    transmission,
    lampOrigin: [W / 2, D, H / 2],
    lampAxis: [0, 1, 0],
    lampRange: [5, 200],
    lampDefault: 50,
    shinesEveryWay: true,
    lampBase: [0, 0, -1],
    front: [0, -1, 0],
    below: false,
    pitch,
  };
}

/** PV-40: the job's shape as the preview shows it, on the grid the divisions give (PV-07, UI-30, PP-02). */
export function previewFor(shape: PreviewData['shape'], photo: Rgba8, settings: object, divisions: number): PreviewData {
  return shape === 'cylinder' ? previewCylinder(photo, settings as Partial<CylinderSettings>, divisions)
    : shape === 'nightlight' ? previewNightlight(photo, settings as Partial<NightlightSettings>, divisions)
    : shape === 'colour' ? previewColourPanel(photo, settings as Partial<ColourPanelSettings>, divisions)
    : previewDome(photo, settings as Partial<DomeSettings>, divisions);
}
