// D-05: the 32-bit test generator, and the test thickness built from it.

const TWO_32 = 4294967296;

/**
 * x becomes (1664525 · x + 1013904223) modulo 2^32. The generator is stepped
 * once before each value is taken.
 */
export class Lcg {
  private x: number;

  constructor(seed = 1) {
    this.x = seed >>> 0;
  }

  /** Steps once and returns u = x / 2^32, in [0, 1). */
  next(): number {
    // Math.imul gives the low 32 bits of the product; adding the increment and
    // taking >>> 0 completes the reduction modulo 2^32.
    this.x = (Math.imul(1664525, this.x) + 1013904223) >>> 0;
    return this.x / TWO_32;
  }
}

/** Rounds to 0.001 in FP-06's form: floor(1000 · t + 0.5) / 1000. */
export function round3(t: number): number {
  return Math.floor(1000 * t + 0.5) / 1000;
}

/** D-05: t = 0.8 + 2.2 · u, rounded to 0.001. */
export function testThickness(u: number): number {
  return round3(0.8 + 2.2 * u);
}
