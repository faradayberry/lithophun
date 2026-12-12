// The validator of M-40 and M-41, run on the exact mesh before any byte is
// written (EX-02).

import type { Mesh } from './mesh.js';
import { checkArea, checkDistinctPoints, checkEdgePairing, checkVolume, type CheckResult } from './checks.js';

export interface ValidatorCheck {
  rule: 'M-40' | 'M-41';
  name: string;
  pass: boolean;
  detail: string;
  ms: number;
}

export interface Validation {
  pass: boolean;
  checks: ValidatorCheck[];
  /** The first failed check, named as the refusal names it. */
  failed: string | null;
}

export interface ValidateOptions {
  /** The thickness map and t_min, for M-41's minimum-thickness check. */
  thickness?: Float64Array;
  tMin?: number;
  /** M-41's crossing test. Passed in so the slower check can be added on its own. */
  selfIntersection?: (mesh: Mesh) => { pass: boolean; detail: string };
}

/** RC-03: a line of the page's validator list: the check's result, then its name in words and its detail, without its rule's ID. */
export function checkLine(c: Pick<ValidatorCheck, 'pass' | 'name' | 'detail'>): string {
  return `${c.pass ? 'pass' : 'FAIL'} · ${c.name}: ${c.detail}`;
}

const now = () => performance.now();

function timed(rule: 'M-40' | 'M-41', name: string, run: () => { pass: boolean; detail: string }): ValidatorCheck {
  const t0 = now();
  const { pass, detail } = run();
  return { rule, name, pass, detail, ms: now() - t0 };
}

const fromCheck = (r: CheckResult) => ({ pass: r.pass, detail: r.detail });

export function validate(mesh: Mesh, options: ValidateOptions = {}): Validation {
  const checks: ValidatorCheck[] = [
    timed('M-40', 'every edge used by exactly two triangles in opposite directions', () => fromCheck(checkEdgePairing(mesh))),
    timed('M-40', 'every triangle has three distinct points', () => fromCheck(checkDistinctPoints(mesh))),
    timed('M-40', 'triangles face outward: the volume is positive', () => fromCheck(checkVolume(mesh))),
    timed('M-41', 'no triangle has an area under 10⁻¹² mm²', () => fromCheck(checkArea(mesh))),
  ];
  if (options.selfIntersection) {
    const test = options.selfIntersection;
    checks.push(timed('M-41', 'no two triangles cross or overlap', () => test(mesh)));
  } else {
    checks.push({ rule: 'M-41', name: 'no two triangles cross or overlap', pass: false, detail: 'not run', ms: 0 });
  }
  if (options.thickness && options.tMin !== undefined) {
    const map = options.thickness;
    const limit = options.tMin - 0.01;
    checks.push(
      timed('M-41', 'no thickness in the map is under t_min − 0.01 mm', () => {
        let low = 0;
        let smallest = Infinity;
        for (let k = 0; k < map.length; k++) {
          if (map[k] < smallest) smallest = map[k];
          if (map[k] < limit) low++;
        }
        return { pass: low === 0, detail: low === 0 ? `thinnest ${smallest.toFixed(3)} mm` : `${low} samples under ${limit.toFixed(3)} mm` };
      }),
    );
  }
  const failedCheck = checks.find((c) => !c.pass);
  return { pass: !failedCheck, checks, failed: failedCheck ? `${failedCheck.rule}: ${failedCheck.name} (${failedCheck.detail})` : null };
}
