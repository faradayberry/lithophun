// The dome's placement, DM-40, DM-44, DM-92 to DM-94
// and DM-98: DA-24 and DA-25. DA-24 writes version 1.6's rules (its DM-40,
// DM-44, DM-46 and DM-47, and the Half and Wrap layouts) out again here, from
// that version's text, and checks every relief sample of each converted job
// against them. DA-25 checks the turns a drag makes and the angles read back.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DOME_DEFAULTS, domeSamples, moveFrame, photoFrame, placementFromVersion16, placementOf, roundedPlacement, sinCosDegrees, turnFrame,
  type DomeSamples, type DomeSettings, type PhotoFrame, type Placement, type V3, type Version16MapOrientation,
} from '../src/dome.js';
import { Lcg } from '../src/rng.js';
import type { Rgba8 } from '../src/png.js';

declare const process: { stdout: { write(text: string): boolean } };

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const RAD = Math.PI / 180;

/** A photo of random grey noise, seeded. */
function noise(width: number, height: number, seed: number): Rgba8 {
  const r = new Lcg(seed);
  const data = new Uint8Array(width * height * 4);
  for (let k = 0; k < data.length; k += 4) {
    const v = Math.floor(r.next() * 256);
    data.set([v, v, v, 255], k);
  }
  return { width, height, data };
}

// ---- Version 1.6's rules, as its text gives them.

/** Version 1.6's DM-40: f, u turned by γ about f (right-handed), and r = u × f, with φ_c 0 for the dome. */
function frame16(faceTilt: number, photoTurn: number): PhotoFrame {
  const b = faceTilt * RAD, phiC = 0, g = photoTurn * RAD;
  const f: V3 = [Math.cos(b) * Math.sin(phiC), -Math.cos(b) * Math.cos(phiC), -Math.sin(b)];
  const u0: V3 = [Math.sin(b) * Math.sin(phiC), -Math.sin(b) * Math.cos(phiC), Math.cos(b)];
  const fu = cross(f, u0);
  const u: V3 = [u0[0] * Math.cos(g) + fu[0] * Math.sin(g), u0[1] * Math.cos(g) + fu[1] * Math.sin(g), u0[2] * Math.cos(g) + fu[2] * Math.sin(g)];
  return { f, u, r: cross(u, f) };
}

interface Job16 {
  kind: 'disc' | 'map';
  orientation: Version16MapOrientation;
  layout: 'half' | 'wrap';
  faceTilt: number;
  photoTurn: number;
}

/** Version 1.6's photo point of the sample at θ, φ: DM-42 and DM-43 for a disc, DM-44 or DM-46 and DM-47 for a map. */
function point16(job: Job16, s: DomeSamples, theta: number, phi: number, w: number, h: number): { cu: number; cv: number } {
  const n: V3 = [Math.sin(theta) * Math.sin(phi), -Math.sin(theta) * Math.cos(phi), Math.cos(theta)];
  const clampU = (c: number) => Math.min(w, Math.max(0, c));
  const clampV = (c: number) => Math.min(h, Math.max(0, c));
  if (job.kind === 'map') {
    let lat: number, lon: number;
    if (job.orientation === 'north-up') {
      lat = 90 - theta / RAD; // its DM-44, with φ_c 0
      lon = job.photoTurn + phi / RAD;
    } else {
      const N: V3 = [0, -1, 0], A: V3 = [0, 0, -1]; // its DM-46: N the front, A straight down, E = N × A
      const E = cross(N, A);
      lat = Math.asin(Math.max(-1, Math.min(1, dot(n, N)))) / RAD;
      lon = job.photoTurn + Math.atan2(dot(n, E), dot(n, A)) / RAD;
    }
    lon = ((((lon + 180) % 360) + 360) % 360) - 180;
    return { cu: (w * (lon + 180)) / 360, cv: clampV((h * (90 - lat)) / 180) };
  }
  const { f, u, r } = frame16(job.faceTilt, job.photoTurn);
  const { cx, cy, r: rd } = s.circle!; // DM-41's circle is not part of the placement
  const at = (m: V3, right: V3) => ({ cu: clampU(cx + rd * dot(m, right)), cv: clampV(cy - rd * dot(m, u)) });
  if (job.layout === 'half') return dot(n, f) >= 0 ? at(n, r) : at(n, [-r[0], -r[1], -r[2]]); // Back = Repeat
  const c = Math.max(-1, Math.min(1, dot(n, f)));
  const psi = Math.acos(c);
  let e: V3 = [n[0] - c * f[0], n[1] - c * f[1], n[2] - c * f[2]];
  const len = Math.hypot(e[0], e[1], e[2]);
  e = len > 1e-12 ? [e[0] / len, e[1] / len, e[2] / len] : u;
  const psi2 = (psi * Math.PI) / 2 / s.psiMax;
  return at([Math.cos(psi2) * f[0] + Math.sin(psi2) * e[0], Math.cos(psi2) * f[1] + Math.sin(psi2) * e[1], Math.cos(psi2) * f[2] + Math.sin(psi2) * e[2]], r);
}

test('DA-24: version 1.6 dome jobs, converted by DM-98: every relief sample takes the photo point version 1.6 gave it, within 1e-6 pixels', () => {
  const jobs: Job16[] = [];
  for (const layout of ['half', 'wrap'] as const) {
    for (const faceTilt of [0, 45, 90]) for (const photoTurn of [-120, 0, 75]) jobs.push({ kind: 'disc', orientation: 'centre-down', layout, faceTilt, photoTurn });
  }
  for (const photoTurn of [-180, -70, 0, 120, 180]) jobs.push({ kind: 'map', orientation: 'north-up', layout: 'half', faceTilt: 90, photoTurn });
  for (const photoTurn of [-180, -135, -70, 0, 45, 175, 180]) jobs.push({ kind: 'map', orientation: 'centre-down', layout: 'half', faceTilt: 90, photoTurn });
  const discPhoto = noise(90, 90, 2401);
  const mapPhoto = noise(128, 64, 2402);
  let samples = 0;
  let overall = 0;
  for (const job of jobs) {
    const photo = job.kind === 'map' ? mapPhoto : discPhoto;
    const placement = placementFromVersion16(job.kind, job.orientation, job.faceTilt, job.photoTurn);
    const settings: Partial<DomeSettings> = { photoKind: job.kind, discLayout: job.layout, pitch: 0.5, ...placement };
    const s = domeSamples(photo, settings);
    const name = `${job.kind}${job.kind === 'map' ? `, ${job.orientation}` : `, ${job.layout}, β₁ ${job.faceTilt}`}, γ₁ ${job.photoTurn} → ${JSON.stringify(placement)}`;
    let worst = 0;
    for (let j = 0; j < s.thetas.length; j++) {
      for (let i = 0; i < s.phis.length; i++) {
        const now = s.photoPoint(i, j);
        if (!now) continue; // outside the photo area: the border value, in both versions
        const then = point16(job, s, s.thetas[j], s.phis[i], photo.width, photo.height);
        const du = Math.abs(now.cu - then.cu) % photo.width;
        worst = Math.max(worst, Math.min(du, photo.width - du), Math.abs(now.cv - then.cv));
        samples++;
      }
    }
    assert.ok(worst <= 1e-6, `${name}: ${worst} pixels apart`);
    overall = Math.max(overall, worst);
  }
  assert.ok(samples > 30 * 200_000, `${samples} samples`);
  process.stdout.write(`# DA-24: ${jobs.length} jobs, ${samples.toLocaleString('en-US')} relief samples; the farthest apart ${overall.toExponential(2)} pixels\n`);
});

test('DM-98: the conversion table, row by row', () => {
  assert.deepEqual(placementFromVersion16('disc', 'centre-down', 37, -12), { facingAngle: 0, faceTilt: 37, photoTurn: -12 });
  assert.deepEqual(placementFromVersion16('map', 'north-up', 45, 120), { facingAngle: -120, faceTilt: 0, photoTurn: 0 });
  assert.deepEqual(placementFromVersion16('map', 'north-up', 45, 0), { facingAngle: 0, faceTilt: 0, photoTurn: 0 });
  assert.ok(Object.is(placementFromVersion16('map', 'north-up', 45, 0).facingAngle, 0), 'no negative zero');
  assert.deepEqual(placementFromVersion16('map', 'centre-down', 45, 0), { facingAngle: 0, faceTilt: 90, photoTurn: 0 });
  assert.deepEqual(placementFromVersion16('map', 'centre-down', 45, 70), { facingAngle: -90, faceTilt: 20, photoTurn: -90 });
  assert.deepEqual(placementFromVersion16('map', 'centre-down', 45, -70), { facingAngle: 90, faceTilt: 20, photoTurn: 90 });
  for (const g of [-180, 180]) assert.deepEqual(placementFromVersion16('map', 'centre-down', 45, g), { facingAngle: 0, faceTilt: -90, photoTurn: 180 });
});

// ---- DA-25: the placement's arithmetic.

/** A random unit direction, even over the sphere. */
function randomDirection(r: Lcg): V3 {
  const z = 2 * r.next() - 1, a = 2 * Math.PI * r.next(), s = Math.sqrt(1 - z * z);
  return [s * Math.cos(a), s * Math.sin(a), z];
}

/** The frame coordinates of a direction, which fix its photo point for both photo kinds (DM-42 to DM-44). */
const coordinates = (fr: PhotoFrame, n: V3): V3 => [dot(n, fr.f), dot(n, fr.u), dot(n, fr.r)];
const apart = (a: V3, b: V3) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
const frameApart = (a: PhotoFrame, b: PhotoFrame) => Math.max(apart(a.f, b.f), apart(a.u, b.u), apart(a.r, b.r));

/** Frames at random across the three ranges, and the four with f straight up or down at γ 0 and 180. */
function frames(): { placement: Placement; frame: PhotoFrame }[] {
  const r = new Lcg(2025);
  const placements: Placement[] = [
    { facingAngle: 0, faceTilt: 90, photoTurn: 0 },
    { facingAngle: 0, faceTilt: 90, photoTurn: 180 },
    { facingAngle: 0, faceTilt: -90, photoTurn: 0 },
    { facingAngle: 0, faceTilt: -90, photoTurn: 180 },
  ];
  for (let k = 0; k < 200; k++) placements.push({ facingAngle: -180 + 360 * r.next(), faceTilt: -90 + 180 * r.next(), photoTurn: -180 + 360 * r.next() });
  return placements.map((placement) => ({ placement, frame: photoFrame(placement) }));
}

test('DM-40: sines and cosines of whole multiples of 90° are exactly 0, 1 or −1, and each frame is a right-handed orthonormal one', () => {
  for (const [deg, s, c] of [[0, 0, 1], [90, 1, 0], [180, 0, -1], [-90, -1, 0], [-180, 0, -1], [270, -1, 0], [360, 0, 1]]) {
    assert.deepEqual(sinCosDegrees(deg).map((v) => v + 0), [s, c], `${deg}°`);
  }
  assert.deepEqual(photoFrame({ facingAngle: 0, faceTilt: 90, photoTurn: 0 }).f.map((v) => v + 0), [0, 0, -1]);
  for (const { placement, frame: fr } of frames()) {
    const { f, u, r } = fr;
    for (const [a, b, want] of [[f, f, 1], [u, u, 1], [r, r, 1], [f, u, 0], [f, r, 0], [u, r, 0]] as const) assert.ok(Math.abs(dot(a, b) - want) < 1e-12, JSON.stringify(placement));
    assert.ok(apart(cross(u, f), r) < 1e-12);
    // The face points where DM-40 says: below the horizontal by β, round the axis at φ_c.
    assert.ok(Math.abs(Math.asin(-f[2]) / RAD - placement.faceTilt) < 1e-6 || Math.abs(Math.abs(placement.faceTilt) - 90) < 1e-3);
  }
});

test('DA-25 (a): a move from g₀ to g₁ carries the photo point at g₀ to g₁, by the smallest turn; a drag in steps keeps the grabbed point under the pointer', () => {
  const r = new Lcg(77);
  let worst = 0;
  for (const { frame: fr } of frames()) {
    const g0 = randomDirection(r), g1 = randomDirection(r);
    const moved = moveFrame(fr, g0, g1);
    worst = Math.max(worst, apart(coordinates(moved, g1), coordinates(fr, g0)));
    // The smallest turn leaves the line through g₀ × g₁ where it was.
    const k = cross(g0, g1);
    const l = Math.hypot(...k);
    const axis: V3 = [k[0] / l, k[1] / l, k[2] / l];
    worst = Math.max(worst, apart(coordinates(moved, axis), coordinates(fr, axis)));
    // Twenty small steps of a drag, from g₀ along a path to g₁: the point first grabbed ends under g₁.
    let stepped = fr, last = g0;
    for (let s = 1; s <= 20; s++) {
      const t = s / 20;
      const wobble = Math.sin(Math.PI * t) * 0.3;
      const p: V3 = [g0[0] * (1 - t) + g1[0] * t + wobble * axis[0], g0[1] * (1 - t) + g1[1] * t + wobble * axis[1], g0[2] * (1 - t) + g1[2] * t + wobble * axis[2]];
      const pl = Math.hypot(...p);
      const now: V3 = s === 20 ? g1 : [p[0] / pl, p[1] / pl, p[2] / pl];
      stepped = moveFrame(stepped, last, now);
      last = now;
    }
    worst = Math.max(worst, apart(coordinates(stepped, g1), coordinates(fr, g0)));
  }
  assert.ok(worst <= 1e-9, `${worst} apart`);
  process.stdout.write(`# DA-25 (a): ${frames().length} frames, one move and one drag of 20 steps each; at most ${worst.toExponential(2)} apart\n`);
});

test('DA-25 (b): a turn by a random angle about a random line through the centre carries each photo point with it', () => {
  const r = new Lcg(88);
  let worst = 0;
  for (const { frame: fr } of frames()) {
    const axis = randomDirection(r);
    const angle = (2 * r.next() - 1) * Math.PI;
    const turned = turnFrame(fr, axis, angle);
    for (let k = 0; k < 5; k++) {
      const n = randomDirection(r);
      // n turned right-handed about the axis by the angle (Rodrigues).
      const kn = cross(axis, n), d = dot(axis, n) * (1 - Math.cos(angle));
      const m: V3 = [0, 1, 2].map((c) => n[c] * Math.cos(angle) + kn[c] * Math.sin(angle) + axis[c] * d) as V3;
      worst = Math.max(worst, apart(coordinates(turned, m), coordinates(fr, n)));
    }
  }
  assert.ok(worst <= 1e-9, `${worst} apart`);
  process.stdout.write(`# DA-25 (b): ${frames().length} frames, each turned about a random line, five directions each; at most ${worst.toExponential(2)} apart\n`);
});

test('DA-25 (c), DM-94: the three angles read off a frame place it again by DM-40 as it was, unrounded; rounded, each is a tenth of a degree within its range', () => {
  const r = new Lcg(99);
  let worst = 0;
  const all = frames().map((x) => x.frame);
  // Frames a drag leaves too, which no angles made.
  for (let k = 0; k < 100; k++) all.push(turnFrame(moveFrame(all[k], randomDirection(r), randomDirection(r)), randomDirection(r), r.next() * 6));
  for (const fr of all) {
    const p = placementOf(fr);
    assert.ok(p.facingAngle >= -180 && p.facingAngle <= 180 && p.faceTilt >= -90 && p.faceTilt <= 90 && p.photoTurn >= -180 && p.photoTurn <= 180, JSON.stringify(p));
    worst = Math.max(worst, frameApart(photoFrame(p), fr));
    const q = roundedPlacement(p);
    for (const v of [q.facingAngle, q.faceTilt, q.photoTurn]) assert.ok(Math.abs(v * 10 - Math.round(v * 10)) < 1e-9 && !Object.is(v, -0), String(v));
    assert.ok(q.facingAngle >= -180 && q.facingAngle <= 180 && q.faceTilt >= -90 && q.faceTilt <= 90 && q.photoTurn >= -180 && q.photoTurn <= 180);
  }
  assert.ok(worst <= 1e-9, `${worst} apart`);
  process.stdout.write(`# DA-25 (c): ${all.length} frames, ${all.length - frames().length} of them left by drags; placed again at most ${worst.toExponential(2)} apart\n`);
  // Straight up or down, φ_c reads 0 and γ carries the turn; a half turn may read as 180 or −180, the same frame.
  const reads = (p: Placement): [number, number, number] => {
    const q = placementOf(photoFrame(p));
    return [q.facingAngle, q.faceTilt, Math.abs(q.photoTurn) === 180 ? 180 : q.photoTurn];
  };
  assert.deepEqual(reads({ facingAngle: 0, faceTilt: 90, photoTurn: 180 }), [0, 90, 180]);
  assert.deepEqual(reads({ facingAngle: 0, faceTilt: -90, photoTurn: 0 }), [0, -90, 0]);
  assert.deepEqual(reads({ facingAngle: 0, faceTilt: -90, photoTurn: 180 }), [0, -90, 180]);
  // Facing straight down with its up toward +X: at φ_c 0 that is the up direction turned a quarter turn clockwise as seen from below.
  assert.deepEqual(reads({ facingAngle: 90, faceTilt: 90, photoTurn: 0 }), [0, 90, -90]);
  // The defaults read back as themselves: φ_c 0, β 90, γ 0 (DM-09, DM-96).
  assert.deepEqual(reads(DOME_DEFAULTS), [0, 90, 0]);
  assert.deepEqual(reads(DOME_DEFAULTS), [DOME_DEFAULTS.facingAngle, DOME_DEFAULTS.faceTilt, DOME_DEFAULTS.photoTurn]);
});
