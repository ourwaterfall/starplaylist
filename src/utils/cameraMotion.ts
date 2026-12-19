/**
 * Virtual camera for moving backgrounds (photos or an imported video).
 *
 * Pure, deterministic functions of time: slow handheld drift, gentle sway / roll, subtle
 * push-in / pull-out, occasional lateral "parallax" pans and soft beat zoom pulses. Everything is
 * built from smooth value noise (quintic interpolation), so there is no frame-to-frame jitter and
 * the live preview and the export always produce the same camera for the same media time.
 */
import type { LyricLine } from '../types/studio';

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function lattice(i: number, seed: number): number {
  let h = Math.imul((i | 0) ^ 0x27d4eb2d, 0x9e3779b1);
  h = Math.imul(h ^ ((seed | 0) + 0x165667b1), 0x85ebca77);
  h ^= h >>> 15;
  h = Math.imul(h, 0xc2b2ae3d);
  h ^= h >>> 13;
  return ((h >>> 0) / 0xffffffff) * 2 - 1; // [-1, 1]
}

/** Smooth 1-D value noise in [-1, 1]; C2-continuous, so velocity and acceleration never jump. */
export function valueNoise(t: number, seed = 0): number {
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = lattice(i, seed);
  const b = lattice(i + 1, seed);
  return a + (b - a) * u;
}

/** Two-octave fractal noise in roughly [-1, 1]. */
export function fbm(t: number, seed = 0): number {
  return valueNoise(t, seed) * 0.72 + valueNoise(t * 2.13 + 17.31, seed + 101) * 0.28;
}

export const easeInOutSine = (v: number) => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(v));
export const smoothstep = (e0: number, e1: number, v: number) => {
  const x = clamp01((v - e0) / Math.max(1e-6, e1 - e0));
  return x * x * (3 - 2 * x);
};

/**
 * Soft beat pulse: eased attack (no instant jump) and an exponential release. 0..1.
 */
export function softPulse(t: number, t0: number, attackSec = 0.08, decaySec = 0.34): number {
  if (t < t0 - attackSec) return 0;
  if (t < t0) return smoothstep(t0 - attackSec, t0, t);
  return Math.exp(-(t - t0) / decaySec);
}

export interface CameraState {
  /** Horizontal / vertical offset as a fraction of min(frame width, height). */
  dx: number;
  dy: number;
  /** Roll in radians. */
  rot: number;
  /** Scale applied on top of "cover" (>= 1 always keeps the frame covered). */
  zoom: number;
}

export type CameraMove = 'push-in' | 'pull-out' | 'pan-left' | 'pan-right' | 'drift';

const MOVES: CameraMove[] = ['push-in', 'pan-right', 'pull-out', 'pan-left', 'push-in', 'drift'];

export function cameraMoveForSegment(segIndex: number): CameraMove {
  return MOVES[((segIndex % MOVES.length) + MOVES.length) % MOVES.length];
}

export interface CameraParams {
  /** Seed for the handheld noise (per photo segment, or constant for a video). */
  seed: number;
  /** 0..1 soft beat envelope (phrase starts, shouted words). */
  beat?: number;
  /** 0..1 how far through the current shot we are (drives the per-shot move); omit for none. */
  shotProgress?: number;
  /** Per-shot move. Only used with shotProgress. */
  move?: CameraMove;
  /** 0..1 global strength (1 = default look). */
  intensity?: number;
  /** Frame aspect (width / height), used to keep the rotated frame covered. */
  aspect?: number;
  /** 0..1 gentle pull-out (held notes). */
  pullBack?: number;
}

/**
 * Camera at time t. Amplitudes are deliberately small (a few % of the frame, well under a degree
 * of roll) so it reads as a slow handheld / drone shot, not a shake.
 */
export function computeCamera(t: number, p: CameraParams): CameraState {
  const k = p.intensity ?? 1;
  const s = p.seed;
  // Handheld drift: slow, wandering, slightly different rates per axis.
  let dx = fbm(t * 0.34, s + 1) * 0.026 + fbm(t * 1.1, s + 5) * 0.0022;
  let dy = fbm(t * 0.29, s + 2) * 0.018 + fbm(t * 1.25, s + 6) * 0.0018;
  const rot = (fbm(t * 0.23, s + 3) * 0.011 + fbm(t * 0.9, s + 7) * 0.0012) * k;
  // Breathing push / pull.
  let zoom = 1 + 0.03 * (0.5 + 0.5 * fbm(t * 0.085, s + 4));
  // Occasional wide lateral pan for continuous sources (video / single photo).
  if (p.shotProgress === undefined) {
    dx += fbm(t * 0.045, s + 9) * 0.035;
  } else {
    const m = easeInOutSine(p.shotProgress);
    switch (p.move ?? 'drift') {
      case 'push-in':
        zoom += 0.09 * m;
        break;
      case 'pull-out':
        zoom += 0.09 * (1 - m);
        break;
      case 'pan-left':
        dx += 0.045 - 0.09 * m;
        zoom += 0.02;
        break;
      case 'pan-right':
        dx += -0.045 + 0.09 * m;
        zoom += 0.02;
        break;
      default:
        dy += -0.02 + 0.04 * m;
        zoom += 0.015;
    }
  }
  zoom += 0.028 * (p.beat ?? 0);
  zoom -= 0.04 * (p.pullBack ?? 0);
  dx *= k;
  dy *= k;
  zoom = 1 + (zoom - 1) * k;

  // Keep the frame covered: translation and roll both need a little overscan.
  const aspect = p.aspect ?? 16 / 9;
  const longOverShort = Math.max(aspect, 1 / aspect);
  const needForRot = Math.cos(Math.abs(rot)) + Math.sin(Math.abs(rot)) * longOverShort;
  const needForShift = 1 + 2 * Math.max(Math.abs(dx), Math.abs(dy)) * longOverShort;
  const minZoom = needForRot * needForShift;
  return { dx, dy, rot, zoom: Math.max(zoom, minZoom) };
}

export interface PhotoSegment {
  start: number;
  end: number;
  /** Which photo (index into the user's list). */
  photo: number;
  /** Sequential shot number (drives seed and move). */
  shot: number;
}

/** Cross-fade length between two photos. */
export const PHOTO_TRANSITION_SEC = 0.5;
/** A new photo lands this long before the phrase starts, so the cut sits on the vocal. */
const PHOTO_LEAD_SEC = 0.3;

/**
 * Photo timeline: one shot per lyric phrase, cycling through the photos. Phrases closer together
 * than `minHoldSec` stay on the same shot so cuts never flicker on fast lyrics.
 */
export function computePhotoTimeline(
  lines: Pick<LyricLine, 'start'>[],
  photoCount: number,
  durationSec: number,
  minHoldSec = 2.0
): PhotoSegment[] {
  const total = Math.max(1, durationSec);
  const n = Math.max(1, photoCount);
  const cuts: number[] = [];
  let last = 0;
  const starts = lines.map((l) => l.start).filter((s) => Number.isFinite(s)).sort((a, b) => a - b);
  for (const st of starts) {
    const at = Math.max(0, st - PHOTO_LEAD_SEC);
    if (at - last >= minHoldSec && total - at >= Math.min(minHoldSec, 1)) {
      cuts.push(at);
      last = at;
    }
  }
  // Instrumental stretches: keep cutting every ~5 s so a long intro still moves.
  const filled: number[] = [];
  let prev = 0;
  for (const c of [...cuts, total]) {
    let gapStart = prev;
    while (c - gapStart > 7) {
      gapStart += 5;
      if (c - gapStart >= 2) filled.push(gapStart);
    }
    if (c < total) filled.push(c);
    prev = c;
  }
  const segs: PhotoSegment[] = [];
  const bounds = [0, ...filled, total];
  for (let i = 0; i < bounds.length - 1; i++) {
    segs.push({ start: bounds[i], end: bounds[i + 1], shot: i, photo: i % n });
  }
  return segs;
}

export interface PhotoFrameState {
  current: PhotoSegment;
  /** Previous shot while the cross-fade into `current` runs. */
  previous: PhotoSegment | null;
  /** 0 → previous fully visible, 1 → current fully visible (eased). */
  mix: number;
}

export function findPhotoFrame(segs: PhotoSegment[], t: number): PhotoFrameState | null {
  if (segs.length === 0) return null;
  let i = 0;
  while (i < segs.length - 1 && segs[i + 1].start <= t) i++;
  const current = segs[i];
  // A shot change only counts as a cross-fade when the photo itself changes.
  if (i > 0 && segs[i - 1].photo !== current.photo) {
    const age = t - current.start;
    if (age < PHOTO_TRANSITION_SEC) {
      return { current, previous: segs[i - 1], mix: easeInOutSine(age / PHOTO_TRANSITION_SEC) };
    }
  }
  return { current, previous: null, mix: 1 };
}

/** Progress through a shot including the cross-fade tail, for the per-shot camera move. */
export function shotProgress(seg: PhotoSegment, t: number): number {
  const len = Math.max(0.5, seg.end - seg.start + PHOTO_TRANSITION_SEC);
  return clamp01((t - seg.start) / len);
}
