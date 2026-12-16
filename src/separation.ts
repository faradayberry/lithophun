// Separation (CO-30 to CO-34): each sample's
// photo colour becomes four thicknesses, three colour bodies and the white
// body, that minimise E = ΔE_OK(OKLab(r(t)), target) + λ · Σ (t_k − h).
//
// Every profile is ln T as straight lines in t (I-15), so inside a cell where
// no profile bends, ln r is a straight-line function of the thicknesses:
// ln r = y0 − M · (x − lo). A white body without channels darkens all three
// channels alike, so it is solved in w = ln T(m_4) − ln T(t_4), which is
// straight everywhere. Each cell is solved in two ways:
//  - exactly: when the target's own linear colour can be made, M · (x − lo)
//    = y0 − ln r* has a line of solutions, one for each white amount; the
//    point on it inside the limits with the least colour is the minimum of E;
//  - otherwise, by a bounded Levenberg–Marquardt search for the nearest
//    colour that can be made, then moving along the line that keeps r fixed
//    to the least colour.

import { Refusal } from './refusal.js';
import { curveBreaks, curveLogT, curveSlopeAbove, oklab, oklabInverse, oklabLogJacobian, type ChannelCurve, type ColourProfile } from './colour.js';

/** CO-32: λ, per mm. */
export const LAMBDA = 0.002;

export interface StackSettings {
  /** CO-09: layer height h. */
  h: number;
  /** CO-08: colour layer maximum t_c. */
  tc: number;
  /** C-05, C-06: the white body's range. */
  tMin: number;
  tMax: number;
}

interface Cell {
  /** Lower and upper limits of the four variables: thicknesses, or w for a white body without channels. */
  lo: Float64Array;
  hi: Float64Array;
  /** ln r with every variable at lo. */
  y0: Float64Array;
  /** −d ln r_c / d x_j, row by row (3 × 4). */
  M: Float64Array;
  /** The colour columns' inverse (3 × 3), β = Mc⁻¹ · white column, and the line that keeps r fixed. */
  mcInv: Float64Array | null;
  beta: Float64Array | null;
  nullVec: Float64Array | null;
}

export interface Stack {
  settings: StackSettings;
  /** Bodies 1 to 4: three colour slots and the white. */
  profiles: readonly [ColourProfile, ColourProfile, ColourProfile, ColourProfile];
  /** CO-13: m_k and the upper limits, before rounding. */
  minimum: Float64Array;
  maximum: Float64Array;
  /** CO-31: L_d. */
  Ld: number;
  /** The white body is solved in w. */
  whiteInW: boolean;
  cells: Cell[];
}

export interface Separation {
  /** Thicknesses before rounding, bodies 1 to 4. */
  t: Float64Array;
  /** OKLab of r(t). */
  lab: [number, number, number];
  dE: number;
  E: number;
}

const contribution = (curve: ChannelCurve, t: number, m: number) => curveLogT(curve, t) - curveLogT(curve, m);

/** CO-03: ln r_c for thicknesses t. */
export function logR(stack: Stack, t: ArrayLike<number>): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    let sum = 0;
    for (let j = 0; j < 4; j++) sum += contribution(stack.profiles[j].channels[c], t[j], stack.minimum[j]);
    out[c] = sum;
  }
  return out;
}

/** CO-03, CO-04: OKLab of the stack's colour relative to its white. */
export function stackLab(stack: Stack, t: ArrayLike<number>): [number, number, number] {
  const y = logR(stack, t);
  return oklab(Math.exp(y[0]), Math.exp(y[1]), Math.exp(y[2]));
}

/** CO-32: E for thicknesses t and a target. */
export function objective(stack: Stack, t: ArrayLike<number>, target: readonly number[]): number {
  const lab = stackLab(stack, t);
  const h = stack.settings.h;
  return Math.hypot(lab[0] - target[0], lab[1] - target[1], lab[2] - target[2]) + LAMBDA * (t[0] - h + (t[1] - h) + (t[2] - h));
}

/** Solves a k × k system in place by elimination with partial pivoting; returns false if it is singular. */
function solveSmall(a: Float64Array, b: Float64Array, k: number): boolean {
  for (let col = 0; col < k; col++) {
    let piv = col;
    for (let r = col + 1; r < k; r++) if (Math.abs(a[r * k + col]) > Math.abs(a[piv * k + col])) piv = r;
    const p = a[piv * k + col];
    if (p === 0 || !Number.isFinite(p)) return false;
    if (piv !== col) {
      for (let c = 0; c < k; c++) {
        const tmp = a[col * k + c];
        a[col * k + c] = a[piv * k + c];
        a[piv * k + c] = tmp;
      }
      const tb = b[col];
      b[col] = b[piv];
      b[piv] = tb;
    }
    for (let r = col + 1; r < k; r++) {
      const f = a[r * k + col] / p;
      if (f === 0) continue;
      for (let c = col; c < k; c++) a[r * k + c] -= f * a[col * k + c];
      b[r] -= f * b[col];
    }
  }
  for (let r = k - 1; r >= 0; r--) {
    let s = b[r];
    for (let c = r + 1; c < k; c++) s -= a[r * k + c] * b[c];
    b[r] = s / a[r * k + r];
  }
  return true;
}

const QP_A = new Float64Array(16);
const QP_B = new Float64Array(4);

/**
 * Minimises ½ dᵀ H d + gᵀ d over lo ≤ d ≤ hi (4 variables, lo ≤ 0 ≤ hi) by a
 * primal active-set method. H is symmetric positive definite, row by row.
 */
export function boxQP(H: Float64Array, g: Float64Array, lo: Float64Array, hi: Float64Array, d: Float64Array): void {
  const state = [0, 0, 0, 0]; // 0 free, −1 at lo, +1 at hi
  for (let i = 0; i < 4; i++) {
    d[i] = 0;
    if (!(hi[i] - lo[i] > 0)) state[i] = -1;
  }
  const free = [0, 0, 0, 0];
  const next = [0, 0, 0, 0];
  for (let iter = 0; iter < 40; iter++) {
    let k = 0;
    for (let i = 0; i < 4; i++) if (state[i] === 0) free[k++] = i;
    for (let i = 0; i < 4; i++) next[i] = d[i];
    if (k > 0) {
      for (let a = 0; a < k; a++) {
        const i = free[a];
        let rhs = -g[i];
        for (let j = 0; j < 4; j++) if (state[j] !== 0) rhs -= H[i * 4 + j] * d[j];
        QP_B[a] = rhs;
        for (let b = 0; b < k; b++) QP_A[a * k + b] = H[i * 4 + free[b]];
      }
      if (!solveSmall(QP_A, QP_B, k)) return;
      for (let a = 0; a < k; a++) next[free[a]] = QP_B[a];
    }
    let alpha = 1, block = -1, side = 0;
    for (let a = 0; a < k; a++) {
      const i = free[a];
      const step = next[i] - d[i];
      if (next[i] < lo[i] && step < 0) {
        const s = (lo[i] - d[i]) / step;
        if (s < alpha) [alpha, block, side] = [s, i, -1];
      } else if (next[i] > hi[i] && step > 0) {
        const s = (hi[i] - d[i]) / step;
        if (s < alpha) [alpha, block, side] = [s, i, 1];
      }
    }
    if (block >= 0) {
      for (let a = 0; a < k; a++) {
        const i = free[a];
        d[i] += alpha * (next[i] - d[i]);
      }
      d[block] = side < 0 ? lo[block] : hi[block];
      state[block] = side;
      continue;
    }
    for (let a = 0; a < k; a++) d[free[a]] = next[free[a]];
    // KKT: a variable held at a bound must not want to move inside.
    let release = -1, worst = 0;
    for (let i = 0; i < 4; i++) {
      if (state[i] === 0 || !(hi[i] - lo[i] > 0)) continue;
      let grad = g[i];
      for (let j = 0; j < 4; j++) grad += H[i * 4 + j] * d[j];
      const want = state[i] < 0 ? -grad : grad; // > 0: it would rather move inside
      if (want > worst + 1e-15 * (Math.abs(g[i]) + 1)) [worst, release] = [want, i];
    }
    if (release < 0) return;
    state[release] = 0;
  }
}

/** The inverse of a curve's ln T: the thickness where ln T equals y (I-15, straight lines beyond the ends). */
function curveInverse(curve: ChannelCurve, y: number): number {
  const { ts, logs } = curve;
  const last = ts.length - 1;
  let k = 0;
  while (k < last - 1 && y < logs[k + 1]) k++;
  return ts[k] + ((y - logs[k]) * (ts[k + 1] - ts[k])) / (logs[k + 1] - logs[k]);
}

/** Checks the stack's settings: CO-08, CO-09 (C-18), C-05, C-06, C-30, and that t_c holds at least one layer. */
export function checkStackSettings(s: StackSettings): void {
  const inRange = (rule: string, name: string, v: number, lo: number, hi: number) => {
    if (!Number.isFinite(v)) throw new Refusal(rule, `${name} is not a number`);
    if (v < lo || v > hi) throw new Refusal(rule, `${name} ${v} is outside ${lo} to ${hi}`);
  };
  inRange('CO-09', 'layer height', s.h, 0.04, 0.4);
  inRange('CO-08', 'color layer maximum', s.tc, 0.16, 2.0);
  inRange('C-05', 'minimum thickness', s.tMin, 0.2, 5.0);
  inRange('C-06', 'maximum thickness', s.tMax, 0, 20.0);
  if (s.tMax - s.tMin < 0.2 - 1e-9) throw new Refusal('C-30', `maximum thickness must be at least ${+(s.tMin + 0.2).toFixed(3)} mm`);
  if (s.tc < s.h - 1e-9) throw new Refusal('CO-13', `the color layer maximum ${s.tc} mm is under one layer of ${s.h} mm, so no color body can be at least h and at most t_c thick`);
}

/** Builds the stack: limits (CO-13), L_d (CO-31), and the cells where every profile is straight. */
export function makeStack(settings: StackSettings, profiles: readonly ColourProfile[]): Stack {
  checkStackSettings(settings);
  if (profiles.length !== 4) throw new Error('a stack has four bodies');
  const { h, tc, tMin, tMax } = settings;
  const minimum = Float64Array.of(h, h, h, tMin);
  const maximum = Float64Array.of(tc, tc, tc, tMax);
  const white = profiles[3];
  const whiteInW = white.neutral;
  const rWhite = white.channels.map((c) => Math.exp(contribution(c, tMax, tMin)));
  const Ld = oklab(rWhite[0], rWhite[1], rWhite[2])[0];

  // Each variable's range, split where a channel bends.
  const ranges: [number, number][][] = [];
  for (let j = 0; j < 4; j++) {
    if (j === 3 && whiteInW) {
      ranges.push([[0, -contribution(white.channels[0], tMax, tMin)]]);
      continue;
    }
    const breaks = new Set<number>();
    for (const curve of profiles[j].channels) for (const b of curveBreaks(curve, minimum[j], maximum[j])) breaks.add(b);
    const cuts = [minimum[j], ...[...breaks].sort((a, b) => a - b), maximum[j]];
    ranges.push(cuts.slice(0, -1).map((a, k) => [a, cuts[k + 1]] as [number, number]));
  }
  const count = ranges.reduce((n, r) => n * r.length, 1);
  if (count > 4096) throw new Refusal('CO-63', `the profiles bend at too many thicknesses (${count} pieces); use profiles with fewer points`);

  const cells: Cell[] = [];
  const pick = [0, 0, 0, 0];
  for (let n = 0; n < count; n++) {
    let rest = n;
    for (let j = 0; j < 4; j++) {
      pick[j] = rest % ranges[j].length;
      rest = Math.floor(rest / ranges[j].length);
    }
    const lo = new Float64Array(4), hi = new Float64Array(4);
    for (let j = 0; j < 4; j++) [lo[j], hi[j]] = ranges[j][pick[j]];
    const y0 = new Float64Array(3), M = new Float64Array(12);
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let j = 0; j < 4; j++) {
        if (j === 3 && whiteInW) {
          sum -= lo[3];
          M[c * 4 + 3] = 1;
        } else {
          const curve = profiles[j].channels[c];
          sum += contribution(curve, lo[j], minimum[j]);
          M[c * 4 + j] = -curveSlopeAbove(curve, lo[j]);
        }
      }
      y0[c] = sum;
    }
    const mc = new Float64Array(9);
    for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) mc[c * 3 + k] = M[c * 4 + k];
    const scale = Math.max(...mc.map(Math.abs));
    let mcInv: Float64Array | null = null, beta: Float64Array | null = null, nullVec: Float64Array | null = null;
    const inv = scale > 0 ? invert3(mc, scale) : null;
    if (inv) {
      mcInv = inv;
      beta = new Float64Array(3);
      for (let k = 0; k < 3; k++) beta[k] = inv[k * 3] * M[3] + inv[k * 3 + 1] * M[7] + inv[k * 3 + 2] * M[11];
      nullVec = Float64Array.of(-beta[0], -beta[1], -beta[2], 1);
    }
    cells.push({ lo, hi, y0, M, mcInv, beta, nullVec });
  }
  return { settings, profiles: profiles as Stack['profiles'], minimum, maximum, Ld, whiteInW, cells };
}

function invert3(m: Float64Array, scale: number): Float64Array | null {
  const a = m[0] / scale, b = m[1] / scale, c = m[2] / scale;
  const d = m[3] / scale, e = m[4] / scale, f = m[5] / scale;
  const g = m[6] / scale, h = m[7] / scale, i = m[8] / scale;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-12)) return null;
  const k = 1 / (det * scale);
  return Float64Array.of(A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k);
}

/** CO-31: the target for a photo colour in linear light (after CO-12's adjustments) and a saturation. */
export function targetOf(stack: Stack, R: number, G: number, B: number, saturation: number): [number, number, number] {
  const [Lp, ap, bp] = oklab(R, G, B);
  const Ld = stack.Ld;
  return [Ld + (1 - Ld) * Lp, saturation * (1 - Ld) * ap, saturation * (1 - Ld) * bp];
}

const TOL = 1e-9;

/** Variables to thicknesses. */
function toThickness(stack: Stack, x: ArrayLike<number>, t: Float64Array): void {
  t[0] = x[0];
  t[1] = x[1];
  t[2] = x[2];
  if (stack.whiteInW) {
    const curve = stack.profiles[3].channels[0];
    const tw = curveInverse(curve, curveLogT(curve, stack.minimum[3]) - x[3]);
    t[3] = Math.min(stack.maximum[3], Math.max(stack.minimum[3], tw));
  } else {
    t[3] = x[3];
  }
}

/** The exact match in one cell with the least colour, or null when the target cannot be made there. */
function exactInCell(cell: Cell, ystar: readonly number[], x: Float64Array): boolean {
  const { mcInv, beta, lo, hi, y0 } = cell;
  if (!mcInv || !beta) return false;
  const d0 = y0[0] - ystar[0], d1 = y0[1] - ystar[1], d2 = y0[2] - ystar[2];
  const alpha0 = mcInv[0] * d0 + mcInv[1] * d1 + mcInv[2] * d2;
  const alpha1 = mcInv[3] * d0 + mcInv[4] * d1 + mcInv[5] * d2;
  const alpha2 = mcInv[6] * d0 + mcInv[7] * d1 + mcInv[8] * d2;
  const alpha = [alpha0, alpha1, alpha2];
  // Colour k above its lower limit is alpha_k − beta_k · s, where s is the white variable above its own.
  let sLo = -TOL, sHi = hi[3] - lo[3] + TOL;
  for (let k = 0; k < 3; k++) {
    const U = hi[k] - lo[k];
    const a = alpha[k], b = beta[k];
    if (b === 0) {
      if (a < -TOL || a > U + TOL) return false;
      continue;
    }
    const s1 = (a + TOL) / b, s2 = (a - U - TOL) / b; // a − b·s = −TOL and = U + TOL
    if (b > 0) {
      sHi = Math.min(sHi, s1);
      sLo = Math.max(sLo, s2);
    } else {
      sLo = Math.max(sLo, s1);
      sHi = Math.min(sHi, s2);
    }
  }
  if (sLo > sHi) return false;
  // The colour total falls as s rises when beta sums above 0 (CO-19 makes it so for a white without channels).
  const s = beta[0] + beta[1] + beta[2] >= 0 ? sHi : sLo;
  x[3] = Math.min(hi[3], Math.max(lo[3], lo[3] + s));
  const sc = x[3] - lo[3];
  for (let k = 0; k < 3; k++) x[k] = Math.min(hi[k], Math.max(lo[k], lo[k] + alpha[k] - beta[k] * sc));
  return true;
}

const LM_H = new Float64Array(16);
const LM_G = new Float64Array(4);
const LM_LO = new Float64Array(4);
const LM_HI = new Float64Array(4);
const LM_D = new Float64Array(4);

/** Residual OKLab(r(x)) − target in one cell, written to f; returns r. */
function residual(cell: Cell, x: ArrayLike<number>, target: readonly number[], f: Float64Array): [number, number, number] {
  const { y0, M, lo } = cell;
  const r: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    let y = y0[c];
    for (let j = 0; j < 4; j++) y -= M[c * 4 + j] * (x[j] - lo[j]);
    r[c] = Math.exp(y);
  }
  const lab = oklab(r[0], r[1], r[2]);
  f[0] = lab[0] - target[0];
  f[1] = lab[1] - target[1];
  f[2] = lab[2] - target[2];
  return r;
}

/** The nearest colour that can be made in one cell, by bounded Levenberg–Marquardt from x; x is updated. */
function nearestInCell(cell: Cell, target: readonly number[], ystar: readonly number[], x: Float64Array): number {
  const { lo, hi, M } = cell;
  // Start: the nearest point in ln r, a convex problem.
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let s = 0;
      for (let c = 0; c < 3; c++) s += M[c * 4 + i] * M[c * 4 + j];
      LM_H[i * 4 + j] = s + (i === j ? 1e-9 : 0);
    }
    let g = 0;
    for (let c = 0; c < 3; c++) g -= M[c * 4 + i] * (cell.y0[c] - ystar[c]);
    LM_G[i] = g;
    LM_LO[i] = 0;
    LM_HI[i] = hi[i] - lo[i];
  }
  boxQP(LM_H, LM_G, LM_LO, LM_HI, LM_D);
  for (let i = 0; i < 4; i++) x[i] = lo[i] + LM_D[i];

  const f = new Float64Array(3), fNew = new Float64Array(3), xNew = new Float64Array(4);
  let r = residual(cell, x, target, f);
  let cost = f[0] * f[0] + f[1] * f[1] + f[2] * f[2];
  let mu = 1e-3;
  const J = new Float64Array(12);
  for (let it = 0; it < 80; it++) {
    const D = oklabLogJacobian(r[0], r[1], r[2]); // d lab / d ln r
    for (let row = 0; row < 3; row++) {
      for (let j = 0; j < 4; j++) J[row * 4 + j] = -(D[row][0] * M[j] + D[row][1] * M[4 + j] + D[row][2] * M[8 + j]);
    }
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) LM_H[i * 4 + j] = J[i] * J[j] + J[4 + i] * J[4 + j] + J[8 + i] * J[8 + j];
      LM_G[i] = J[i] * f[0] + J[4 + i] * f[1] + J[8 + i] * f[2];
      LM_LO[i] = lo[i] - x[i];
      LM_HI[i] = hi[i] - x[i];
    }
    for (let i = 0; i < 4; i++) LM_H[i * 5] += mu * (LM_H[i * 5] + 1e-9);
    boxQP(LM_H, LM_G, LM_LO, LM_HI, LM_D);
    let step = 0;
    for (let i = 0; i < 4; i++) {
      xNew[i] = Math.min(hi[i], Math.max(lo[i], x[i] + LM_D[i]));
      step = Math.max(step, Math.abs(LM_D[i]));
    }
    const rNew = residual(cell, xNew, target, fNew);
    const costNew = fNew[0] * fNew[0] + fNew[1] * fNew[1] + fNew[2] * fNew[2];
    if (costNew < cost) {
      const gain = cost - costNew;
      x.set(xNew);
      f.set(fNew);
      r = rNew;
      cost = costNew;
      mu = Math.max(mu / 3, 1e-12);
      if (gain <= 1e-14 * (cost + 1e-12) || step < 1e-12) break;
    } else {
      mu *= 4;
      if (mu > 1e12 || step < 1e-13) break;
    }
  }
  // Along the line that keeps r fixed, move to the least colour (CO-32's second term).
  const n = cell.nullVec;
  if (n) {
    const slope = -(n[0] + n[1] + n[2]); // change in colour total per unit s is n_0 + n_1 + n_2
    let sLo = -Infinity, sHi = Infinity;
    for (let j = 0; j < 4; j++) {
      if (n[j] === 0) continue;
      const a = (lo[j] - x[j]) / n[j], b = (hi[j] - x[j]) / n[j];
      sLo = Math.max(sLo, Math.min(a, b));
      sHi = Math.min(sHi, Math.max(a, b));
    }
    if (sLo <= sHi && Number.isFinite(sLo) && Number.isFinite(sHi)) {
      const s = slope > 0 ? sHi : slope < 0 ? sLo : 0;
      for (let j = 0; j < 4; j++) x[j] = Math.min(hi[j], Math.max(lo[j], x[j] + s * n[j]));
    }
  }
  return Math.sqrt(cost);
}

/** CO-32, CO-33: the thicknesses that minimise E for one target, before rounding. */
export function separate(stack: Stack, target: readonly number[]): Separation {
  const rstar = oklabInverse(target[0], target[1], target[2]);
  const reachable = rstar[0] > 0 && rstar[1] > 0 && rstar[2] > 0;
  const ystar = reachable ? rstar.map(Math.log) : rstar.map((v) => Math.log(Math.max(v, 1e-6)));
  const h = stack.settings.h;
  const x = new Float64Array(4);
  const result = (): Separation => {
    const t = new Float64Array(4);
    toThickness(stack, x, t);
    const lab = stackLab(stack, t);
    const dE = Math.hypot(lab[0] - target[0], lab[1] - target[1], lab[2] - target[2]);
    return { t, lab, dE, E: dE + LAMBDA * (t[0] - h + (t[1] - h) + (t[2] - h)) };
  };
  let best: Separation | null = null;
  if (reachable) {
    for (const cell of stack.cells) {
      if (!exactInCell(cell, ystar, x)) continue;
      const s = result();
      if (best === null || s.E < best.E) best = s;
    }
  }
  if (best === null) {
    for (const cell of stack.cells) {
      nearestInCell(cell, target, ystar, x);
      const s = result();
      if (best === null || s.E < best.E) best = s;
    }
  }
  if (best === null) throw new Error('a stack has at least one cell');
  return best;
}

/** CO-34 (e): a number within 10⁻⁹ of a whole number counts as that whole number, in CO-34's rounding and in CO-16's limits. */
const NEAR_WHOLE = 1e-9;
const wholeDown = (x: number) => Math.floor(x + NEAR_WHOLE);
const wholeUp = (x: number) => Math.ceil(x - NEAR_WHOLE);

/** CO-16: the fewest and the most whole layers of bodies 1 to 4. */
export interface LayerLimits {
  lo: Int32Array;
  hi: Int32Array;
}

/** CO-16: whole layers allowed for each body. Refuses when the white body has none. */
export function layerLimits(s: StackSettings): LayerLimits {
  const colourHi = wholeDown(s.tc / s.h);
  const whiteLo = wholeUp(s.tMin / s.h);
  const whiteHi = wholeDown(s.tMax / s.h);
  if (whiteHi < whiteLo) {
    throw new Refusal('CO-16', `no whole layer of ${s.h} mm lies between t_min ${s.tMin} mm and t_max ${s.tMax} mm, so the white body cannot be printed`);
  }
  return { lo: Int32Array.of(1, 1, 1, whiteLo), hi: Int32Array.of(colourHi, colourHi, colourHi, whiteHi) };
}

/** CO-34 (a): how many rows of the grid make one line of the print, so that a line is never narrower than the nozzle's. */
export function lineRows(lineWidth: number, pitch: number): number {
  return Math.max(1, wholeUp(lineWidth / pitch));
}

/** CO-34 (b): the offsets of four neighbouring lines, in layers. */
const LINE_OFFSETS = [7 / 8, 3 / 8, 5 / 8, 1 / 8];

/** CO-34 (a), (b): the offset of grid row j, counted from the top row as 0, with `rows` rows to a line. */
export function rowOffset(j: number, rows: number): number {
  return LINE_OFFSETS[Math.floor(j / rows) % 4];
}

/**
 * CO-34 (c), (d): the whole layers of bodies 1 to 4 at one photo sample, from
 * its thicknesses before rounding and its row's offset. The interfaces are
 * rounded, not the thicknesses, so each colour body has the whole number of
 * layers just under or just over its own thickness, and over four neighbouring
 * lines each interface lies, on average, within an eighth of a layer of where
 * separation put it. The white body's top takes no offset, so the lamp's side
 * stays smooth, except where that would take the white body outside its limits
 * above z_3.
 */
export function wholeLayers(t: ArrayLike<number>, h: number, limits: LayerLimits, offset: number, out: Int32Array): void {
  let height = 0; // U_k, in layers
  let below = 0; // z_(k−1)
  for (let k = 0; k < 4; k++) {
    height += Math.min(limits.hi[k], Math.max(limits.lo[k], t[k] / h)); // u_k
    let z = wholeDown(height + (k < 3 ? offset : 1 / 2));
    if (k === 3) z = Math.min(below + limits.hi[3], Math.max(below + limits.lo[3], z));
    out[k] = z - below;
    below = z;
  }
}
