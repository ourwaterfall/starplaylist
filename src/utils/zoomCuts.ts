/**
 * "Zoom-bounce" edit used by the ilham v1 reference videos, measured frame by frame with optical
 * flow (LK features + RANSAC similarity per frame pair) on the three reference clips
 * (see the round-3 PR description for the numbers):
 *
 *  - The picture is cut into SEGMENTS that start on sung words. In the main reference (the
 *    "you're my flash" clip) they start on each phrase, each new lyric row and the end of a held
 *    note (median 1.08 s); the two faster clips cut on almost every word (median 0.45 s, IQR
 *    0.33–0.67 s). 120 segments measured. This follows the main reference.
 *  - Every segment is ONE keyframed zoom about the frame centre: a zoom-in from 1.0x to ~2.3x
 *    (61 % of segments) or a zoom-out from ~2.3x back to 1.0x (39 %): the same flow estimator gives
 *    x2.5 (median) per segment on the reference and x2.4 on this curve.
 *  - The zoom speed is fast–slow–fast: ~2.6x faster at the segment ends than in the middle
 *    (median 2.4 vs 0.9 log-zoom units/s), so every segment boundary is a speed spike.
 *  - Those boundary spikes carry a radial zoom blur (sharpness drops 3–10x for ~3–5 frames).
 *    Photo/scene changes are hard cuts hidden inside that blur (scene changes every ~1.7 s).
 *  - A slight keyframed roll per segment (median |1.6|°/s, up to ±3° on a segment), constant rate.
 *  - Handheld residual translation ~0.1–0.2 % of the frame per frame.
 *  - On a long held note ("OOOHHHH") the reference shrinks the picture below cover; we do NOT
 *    copy that (the picture's edges must never show). A held note is one long, slow, gentle
 *    push-in instead (1.0x → ~1.12x, easing out), so the note still "rests" but stays full-frame.
 *  - Clips open from black (~0.3 s) and close with a fade to black (~0.45 s); the picture keeps
 *    covering the frame throughout (no shrink-to-a-box).
 *
 * The renderer applies the exact cover constraint (coverFit.ts) after all of these motion terms,
 * so whatever the roll, wander, zoom, photo shape or frame aspect, the frame stays inside the
 * picture: zoom-outs bottom out at the cover scale and the wander is clamped to the picture.
 *
 * Everything is a pure function of the media time, so preview and export are frame-identical.
 */
import type { LyricLine } from '../types/studio';
import { fbm } from './cameraMotion';
import { shuffledIndex } from './shuffleOrder';

export type ZoomKind = 'in' | 'out' | 'hold';

export interface ZoomSegment {
  start: number;
  end: number;
  kind: ZoomKind;
  /** Photo index (into the user's list) shown in this segment. */
  photo: number;
  /** Sequential segment number. */
  shot: number;
  /** Roll at the end of the segment, radians (starts at 0 on each cut). */
  roll: number;
  /** True when the photo changes at the start of this segment. */
  cut: boolean;
  /**
   * Log-zoom at the start and end of the segment (randomised per segment, continuous with the
   * segment before it). Missing on segments built by older code: zoomRange() falls back to the
   * fixed 1.0x ↔ ZOOM_HIGH range.
   */
  z0?: number;
  z1?: number;
}

export interface ZoomCam {
  /** Scale relative to axis-aligned "cover" (always ≥ 1; the renderer raises it further for roll). */
  zoom: number;
  /** Offset as a fraction of min(frame width, height). */
  dx: number;
  dy: number;
  rot: number;
  /** Zoom speed in log-zoom per second (signed). */
  speed: number;
  /** 0..1 strength of the radial zoom blur for this frame. */
  blur: number;
  /** 0..1 picture opacity (fade from / to black at the clip ends). */
  fade: number;
}

/** Measured zoom range of a segment. */
export const ZOOM_HIGH = 2.3;
export const ZOOM_LOW = 1.0;
/** Held-note slow push-in target (stays above cover: the picture never shrinks). */
export const ZOOM_HOLD = 1.12;
/** Floor of every zoom: a hair above cover so the handheld wander has room to move. */
export const ZOOM_FLOOR = 1.02;
/** Fast–slow–fast shape: speed at the ends / speed in the middle = (1+a)/(1-a) ≈ 5.7. */
export const ZOOM_EASE_A = 0.7;
/** Segment length limits (s). */
export const SEG_MIN_SEC = 0.42;
export const SEG_MAX_SEC = 1.5;
/** A new photo only after at least this long on the current one. */
export const PHOTO_MIN_HOLD_SEC = 1.5;
/** Radial blur window around each boundary (s, each side). */
export const BOUNDARY_BLUR_SEC = 0.075;
export const FADE_IN_SEC = 0.3;
export const OUTRO_SEC = 0.45;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function hash01(a: number, b: number): number {
  let h = Math.imul((a | 0) ^ 0x2545f491, 0x9e3779b1);
  h = Math.imul(h ^ ((b | 0) + 0x7f4a7c15), 0x85ebca77);
  h ^= h >>> 15;
  h = Math.imul(h, 0xc2b2ae3d);
  h ^= h >>> 13;
  return (h >>> 0) / 0xffffffff;
}

/** Fast–slow–fast progress: g(0)=0, g(1)=1, g'(u) = 1 + a·cos(2πu). */
export function bounceEase(u: number, a = ZOOM_EASE_A): number {
  const x = clamp01(u);
  return x + (a * Math.sin(2 * Math.PI * x)) / (2 * Math.PI);
}
/** Derivative of bounceEase. */
export function bounceEaseSpeed(u: number, a = ZOOM_EASE_A): number {
  return 1 + a * Math.cos(2 * Math.PI * clamp01(u));
}

interface TimelineWord {
  start: number;
  end: number;
  text: string;
}

function wordsOf(lines: Pick<LyricLine, 'start' | 'end' | 'text' | 'words'>[]): TimelineWord[] {
  const out: TimelineWord[] = [];
  for (const l of lines) {
    if (l.words && l.words.length) {
      for (const w of l.words) if (String(w.text || '').trim()) out.push({ start: w.start, end: w.end, text: String(w.text) });
    } else if (Number.isFinite(l.start)) {
      out.push({ start: l.start, end: l.end, text: l.text });
    }
  }
  return out.filter((w) => Number.isFinite(w.start)).sort((a, b) => a.start - b.start);
}

const isHeld = (w: TimelineWord) => /([A-Za-z])\1{2,}/.test(w.text) || (w.end - w.start >= 1.1 && /[A-Z]{2,}/.test(w.text));

/**
 * Segment timeline for the whole clip: boundaries on sung words (≥ SEG_MIN_SEC apart), long
 * gaps split evenly (≤ SEG_MAX_SEC), direction alternating like the reference (in after out,
 * then out 60 % / in 40 %), a slow push-in on held notes, photo changes at most every PHOTO_MIN_HOLD_SEC.
 */
export function computeZoomTimeline(
  lines: Pick<LyricLine, 'start' | 'end' | 'text' | 'words'>[],
  photoCount: number,
  durationSec: number,
  /** Start times of every lyric row after the first of its phrase (from the text layout). */
  rowStarts: number[] = []
): ZoomSegment[] {
  const total = Math.max(1, durationSec);
  const words = wordsOf(lines);
  const candidates = [
    ...lines.map((l) => (l.words && l.words.length ? Math.min(...l.words.map((w) => w.start)) : l.start)),
    ...rowStarts,
    ...words.filter(isHeld).map((w) => w.end),
  ]
    .filter((x) => Number.isFinite(x))
    .sort((a, b) => a - b);
  const bounds: number[] = [0];
  for (const at of candidates) {
    if (at <= 0 || at >= total - 0.2) continue;
    if (at - bounds[bounds.length - 1] >= SEG_MIN_SEC) bounds.push(at);
  }
  bounds.push(total);
  // Split long stretches (intros, instrumentals) into even ~1.2 s segments.
  const held = words.filter(isHeld);
  const all: number[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const a = bounds[i];
    const b = bounds[i + 1];
    all.push(a);
    // A held note keeps one long slow push-in shot for its whole length (reference "OOOHHHH").
    if (held.some((h) => Math.abs(h.start - a) < 0.06 && h.end >= b - 0.06)) continue;
    const n = Math.ceil((b - a) / SEG_MAX_SEC);
    if (b - a > SEG_MAX_SEC) for (let k = 1; k < n; k++) all.push(a + ((b - a) * k) / n);
  }
  all.push(total);

  const n = Math.max(1, photoCount);
  const segs: ZoomSegment[] = [];
  // photos in a shuffled order: every photo once per round, a fresh order each round, never the
  // same photo twice in a row (2026-12-20 request; was a fixed 1, 2, 3, ... cycle)
  let photoStep = 0;
  let photo = shuffledIndex(0, n, 11);
  let photoSince = 0;
  let prevKind: ZoomKind = 'in';
  let prevEnd = 0;
  for (let i = 0; i < all.length - 1; i++) {
    const start = all[i];
    const end = all[i + 1];
    const r = hash01(i, 17);
    let kind: ZoomKind;
    if (i === 0) kind = 'out';
    else if (prevKind !== 'in') kind = 'in';
    else kind = r < 0.6 ? 'out' : 'in';
    // A held note that starts within this segment's first third (or rings across it) holds it.
    if (held.some((h) => h.start >= start - 0.05 && h.start < start + (end - start) * 0.34 && h.end - start > 0.6)) kind = 'hold';
    let cut = false;
    if (i > 0 && n > 1 && start - photoSince >= PHOTO_MIN_HOLD_SEC) {
      photoStep += 1;
      photo = shuffledIndex(photoStep, n, 11);
      photoSince = start;
      cut = true;
    }
    const rr = hash01(i, 29);
    const rollDeg = rr < 0.5 ? (rr - 0.25) * 4 * 2.6 : (hash01(i, 31) - 0.5) * 0.8;
    // each push / pull reaches its own depth (ZOOM_HIGH^0.8 … ZOOM_HIGH), so no two moves look alike;
    // a move starts where the one before it ended unless the cut itself is a jump
    const high = Math.log(ZOOM_HIGH) * (0.8 + 0.2 * hash01(i, 37));
    let z0: number;
    let z1: number;
    if (kind === 'in') {
      z0 = prevKind === 'out' || prevKind === 'hold' ? Math.min(prevEnd, Math.log(ZOOM_HOLD)) : 0;
      z1 = high;
    } else if (kind === 'out') {
      z0 = prevKind === 'in' && i > 0 ? prevEnd : high;
      z1 = 0;
    } else {
      z0 = 0;
      z1 = Math.log(ZOOM_HOLD);
    }
    segs.push({ start, end, kind, photo, shot: i, roll: (rollDeg * Math.PI) / 180, cut, z0, z1 });
    prevKind = kind;
    prevEnd = z1;
  }
  return segs;
}

export function findZoomSegment(segs: ZoomSegment[], t: number): number {
  if (!segs.length) return -1;
  let lo = 0;
  let hi = segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segs[mid].start <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function zoomRange(seg: Pick<ZoomSegment, 'kind' | 'z0' | 'z1'>): [number, number] {
  if (Number.isFinite(seg.z0) && Number.isFinite(seg.z1)) return [seg.z0 as number, seg.z1 as number];
  const kind = seg.kind;
  if (kind === 'in') return [Math.log(ZOOM_LOW), Math.log(ZOOM_HIGH)];
  if (kind === 'out') return [Math.log(ZOOM_HIGH), Math.log(ZOOM_LOW)];
  return [Math.log(ZOOM_LOW), Math.log(ZOOM_HOLD)];
}

/**
 * Camera for segment `seg` at time t. `durationSec` drives the fade-in / outro.
 * Held-note segments push in slowly and ease out (no end spike), always full-frame.
 */
export function computeZoomCam(seg: ZoomSegment, t: number, durationSec: number, aspect = 4 / 3, clipFades = true, motion = 1): ZoomCam {
  const len = Math.max(0.05, seg.end - seg.start);
  const u = clamp01((t - seg.start) / len);
  // Background motion intensity: 0 = still, 1 = the default look, 2 = double
  const m = Math.max(0, Math.min(2, Number.isFinite(motion) ? motion : 1));
  const [r0, r1] = zoomRange(seg);
  const l0 = r0 * m;
  const l1 = r1 * m;
  let g: number;
  let gs: number;
  if (seg.kind === 'hold') {
    // Gentle push-in that settles (the held note rests, the picture keeps filling the frame).
    g = 1 - Math.pow(1 - u, 2.2);
    gs = 2.2 * Math.pow(1 - u, 1.2);
  } else {
    g = bounceEase(u);
    gs = bounceEaseSpeed(u);
  }
  let lz = l0 + (l1 - l0) * g;
  let speed = ((l1 - l0) * gs) / len;
  // Organic camera (2026-12-20 request: "more random, not repetitive"): on top of the per-segment
  // move, a continuous drift built from several noise octaves at unrelated rates (pan, tilt, roll
  // and a breathing zoom), so the camera never retraces a path; plus the handheld residual.
  const o = organicDrift(t);
  const rot = (seg.roll * u + o.rot) * m;
  const s = seg.shot * 13 + 7;
  const dx = (fbm(t * 1.1, s) * 0.012 + fbm(t * 6.5, s + 3) * 0.0035 + o.dx) * m;
  const dy = (fbm(t * 0.95, s + 1) * 0.01 + fbm(t * 7.3, s + 4) * 0.0035 + o.dy) * m;
  lz += o.lz * m;
  // Radial blur: speed spikes + an explicit bump right around the boundary.
  const toStart = t - seg.start;
  const toEnd = seg.end - t;
  const near = Math.min(toStart, toEnd);
  const bump = seg.shot > 0 || toEnd < toStart ? clamp01(1 - near / BOUNDARY_BLUR_SEC) : 0;
  let blur = Math.max(clamp01((Math.abs(speed) - 1.2) / 3.2), bump * bump * 0.9 * Math.min(1, m));
  if (seg.kind === 'hold' && toEnd >= toStart) blur = Math.max(blur * 0.6, 0);
  let fade = 1;
  if (clipFades && t < FADE_IN_SEC) fade = clamp01(t / FADE_IN_SEC);
  if (clipFades && durationSec > 2 && t > durationSec - OUTRO_SEC) {
    const k = clamp01((t - (durationSec - OUTRO_SEC)) / OUTRO_SEC);
    // Close with a fade to black while the picture keeps covering (a slight push-in, never a shrink).
    lz += Math.log(1 + 0.06 * k * k);
    speed = 0;
    fade = Math.min(fade, 1 - k * k);
    blur = 0;
  }
  // Never below cover. The exact rotated-frame cover + wander clamp is applied by the renderer
  // (coverFit.constrainCover), which knows the picture's shape; `aspect` is kept for API stability.
  void aspect;
  const zoom = Math.max(ZOOM_FLOOR, Math.exp(lz));
  return { zoom, dx, dy, rot, speed, blur: clamp01(blur), fade };
}

/**
 * Slow organic camera drift at media time t: pan / tilt (fractions of the frame's short side),
 * roll (radians) and log-zoom, each the sum of three noise octaves at unrelated, non-harmonic rates
 * (periods from ~0.6 s to ~11 s), so the motion wanders and never loops.
 */
export function organicDrift(t: number): { dx: number; dy: number; rot: number; lz: number } {
  const T = Number.isFinite(t) ? t : 0;
  return {
    dx: fbm(T * 0.13, 901) * 0.03 + fbm(T * 0.41, 902) * 0.011 + fbm(T * 1.63, 903) * 0.0025,
    dy: fbm(T * 0.11, 911) * 0.024 + fbm(T * 0.47, 912) * 0.009 + fbm(T * 1.79, 913) * 0.002,
    rot: fbm(T * 0.09, 921) * 0.006 + fbm(T * 0.33, 922) * 0.0025,
    lz: fbm(T * 0.083, 931) * 0.045 + fbm(T * 0.29, 932) * 0.015,
  };
}
