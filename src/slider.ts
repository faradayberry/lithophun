// Sliders, UI-20 to UI-23: what value each
// position of a slider stands for, and which position a typed value takes.
// The page's range controls work in positions 0 … n with a step of 1, so the
// keyboard's arrow keys move one step (UI-25); this file holds the maths, and
// SliderPair keeps a slider and its number box following each other.

/** UI-21: about 500 steps across a range. */
export const SLIDER_STEPS = 500;

export interface SliderScale {
  lo: number;
  hi: number;
  /** UI-22: steps even on the logarithmic scale. */
  log: boolean;
  /** Positions run from 0 to n. */
  n: number;
  /** A linear slider's step (UI-21); 0 on a logarithmic slider. */
  step: number;
  /** The first position after 0 on a linear slider is m0 · step, the first multiple of the step above lo. */
  m0: number;
}

/** x rounded down to 1, 2 or 5 times a power of ten (UI-21). */
export function niceDown(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) return 0;
  const p = 10 ** Math.floor(Math.log10(x) + 1e-12);
  const m = x / p;
  return (m >= 5 - 1e-9 ? 5 : m >= 2 - 1e-9 ? 2 : 1) * p;
}

/** The fewest decimals that write x exactly, up to 12. */
export function decimalsOf(x: number): number {
  for (let d = 0; d < 12; d++) {
    const scaled = x * 10 ** d;
    if (Math.abs(scaled - Math.round(scaled)) < 1e-7 * Math.max(1, Math.abs(scaled))) return d;
  }
  return 12;
}

/** v rounded to a multiple of step, written without floating-point noise. */
export function roundTo(v: number, step: number): number {
  return Number((Math.round(v / step) * step).toFixed(decimalsOf(step)));
}

/** UI-22: a range that starts above zero and ends at 10 or more times its start. */
export function isLogarithmic(lo: number, hi: number): boolean {
  return lo > 0 && hi >= 10 * lo;
}

/**
 * The scale of a slider over lo … hi. A count (whole numbers only) always
 * moves in whole steps. A step its specification fixes (`fixed`, such as
 * LK-01's 100 K) gives a linear slider in that step.
 */
export function sliderScale(lo: number, hi: number, integer = false, fixed?: number): SliderScale {
  if (!(hi > lo)) return { lo, hi: lo, log: false, n: 0, step: 0, m0: 0 };
  if (!fixed && !integer && isLogarithmic(lo, hi)) return { lo, hi, log: true, n: SLIDER_STEPS, step: 0, m0: 0 };
  let step = fixed ?? niceDown((hi - lo) / SLIDER_STEPS);
  if (integer) step = Math.max(1, Math.round(step));
  // Positions: lo, then every multiple of the step strictly between lo and hi, then hi.
  const m0 = Math.floor(lo / step + 1e-7) + 1;
  const mLast = Math.ceil(hi / step - 1e-7) - 1;
  const inner = Math.max(0, mLast - m0 + 1);
  return { lo, hi, log: false, n: inner + 1, step, m0 };
}

/** The value at position k (rounded to a whole position and kept inside 0 … n). */
export function valueAt(s: SliderScale, k: number): number {
  const i = Math.min(s.n, Math.max(0, Math.round(k)));
  if (i === 0) return s.lo;
  if (i === s.n) return s.hi;
  if (s.log) {
    const ratio = s.hi / s.lo;
    const v = s.lo * ratio ** (i / s.n);
    // Rounded to 1, 2 or 5 times a power of ten no larger than half the step here, so the steps stay even
    // on the logarithmic scale to within half a step, and neighbouring positions never share a value.
    return roundTo(v, niceDown((v * (ratio ** (1 / s.n) - 1)) / 2));
  }
  return roundTo((s.m0 + i - 1) * s.step, s.step);
}

/** The position whose value is nearest to v; values outside the range take the nearer end. */
export function positionOf(s: SliderScale, v: number): number {
  if (s.n === 0 || !(v > s.lo)) return 0;
  if (v >= s.hi) return s.n;
  let k: number;
  if (s.log) k = Math.round((s.n * Math.log(v / s.lo)) / Math.log(s.hi / s.lo));
  else k = Math.round(v / s.step) - s.m0 + 1;
  k = Math.min(s.n, Math.max(0, k));
  let best = k;
  for (const j of [k - 1, k + 1]) {
    if (j >= 0 && j <= s.n && Math.abs(valueAt(s, j) - v) < Math.abs(valueAt(s, best) - v)) best = j;
  }
  return best;
}

/** A value as the number box shows it: no floating-point noise, no trailing zeros. */
export function formatValue(v: number): string {
  return String(Number(v.toFixed(10)));
}

/** The number in a number box, or NaN when it holds anything else (the build then refuses it, as before). */
export function parseBox(text: string): number {
  const t = text.trim();
  return t === '' ? NaN : Number(t);
}

/** The parts of a range control and a number box that SliderPair uses: real elements, or stand-ins in the tests. */
export interface RangeLike {
  min: string;
  max: string;
  step: string;
  value: string;
}
export interface BoxLike {
  value: string;
}

/**
 * UI-20: a slider and its number box. Moving the slider writes its value in
 * the box; typing a number in the box moves the slider. The box's text is the
 * setting's value: the slider only shows it, so a value outside the slider's
 * range is kept, and the build refuses it with its reason (UI-23).
 */
export class SliderPair {
  scale: SliderScale;

  constructor(
    readonly range: RangeLike,
    readonly box: BoxLike,
    lo: number,
    hi: number,
    readonly integer = false,
    /** A step the setting's specification fixes; otherwise UI-21's. */
    readonly step?: number,
  ) {
    this.scale = sliderScale(lo, hi, integer, step);
    this.range.min = '0';
    this.range.step = '1';
    this.setEnds(lo, hi);
  }

  /** UI-23: new ends for the slider. The value in the box is never changed; the slider moves to show it. */
  setEnds(lo: number, hi: number): void {
    if (this.scale.lo !== lo || this.scale.hi !== hi || this.range.max !== String(this.scale.n)) {
      this.scale = sliderScale(lo, hi, this.integer, this.step);
      this.range.max = String(this.scale.n);
    }
    this.fromBox();
  }

  /** The slider moved: its value goes into the box. Returns the value. */
  fromSlider(): number {
    const v = valueAt(this.scale, Number(this.range.value));
    this.box.value = formatValue(v);
    return v;
  }

  /** The box changed: a number moves the slider to the nearest position; anything else leaves it where it is. */
  fromBox(): void {
    const v = parseBox(this.box.value);
    if (Number.isFinite(v)) this.range.value = String(positionOf(this.scale, v));
  }
}
