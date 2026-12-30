/**
 * Motion blur for every style. Settings live in ONE nested field, `style.motionBlur` (Firestore
 * 80-key cap), shared by every style. Off by default; when off nothing here runs (renderLyricFrame
 * checks `enabled` first). Two versions:
 *
 * ── v1 Frame blend (after f0e/blur, https://github.com/f0e/blur): true frame blending ──────────────
 * Export: each output frame is the weighted average of `samples` sub-frames rendered at times spread
 * over the shutter, which ends at the frame's own time t and opens `amount` of a frame earlier
 * (amount 1 = a 360 deg shutter: the whole gap since the previous frame, blur's "blur amount" 1).
 * The renderers are drawn at each sub-frame time and summed exactly in floating point, so moving
 * text / camera / particles smear along their real path. Sub-frames run oldest -> newest and the last
 * one is t itself, so renderers that keep state between frames always move forward in time.
 * Live preview: an approximation while playing, blending the new frame over the previous ones
 * (a short exponential trail; reset on a seek or pause). Paused frames stay sharp.
 *
 * ── v2 Optical flow: optical-flow frame blending / multi-frame ghosting (CapCut-style) ────────────
 * Like CapCut's Motion Blur, not a directional blur filter:
 *  - real sub-frames: the scene is rendered at times along the motion path (Direction: Backward =
 *    past times, Forward = upcoming times, Both = around t), `v2Times` extra sub-frames, each
 *    `v2Intensity / 30` s after the previous one (Intensity 1 = one 30 fps frame per step), so the
 *    shutter covers `v2Times * v2Intensity / 30` s;
 *  - optical flow: between every two consecutive real sub-frames the GPU estimates a per-pixel motion
 *    vector field (coarse-to-fine block matching + Lucas-Kanade refinement + forward-backward
 *    consistency, motionBlurGl.ts);
 *  - multi-frame ghosting: between every two real sub-frames the GPU synthesises ghost sub-frames
 *    along the optical-flow motion path and stacks them with the real ones, weighted like a real
 *    shutter (trapezoid weights over the shutter window), so moving edges get a smooth continuous
 *    trail;
 *  - subject segmentation: a pixel is blurred only where motion was measured there (flow magnitude
 *    gate with smooth thresholds, from the current frame and every sub-frame, so the trail behind a
 *    moving subject is included but static background is never smeared) — stationary areas stay
 *    exactly the sharp frame;
 *  - Blend mixes the sharp frame back (0 = all blur, 100 = sharp).
 * Everything is a pure function of t (same frame in preview and export). When WebGL2 float render
 * targets are unavailable the caller falls back to averaging the same real sub-frames on the CPU.
 */
import type { LyricStyleConfig } from '../types/studio';

export type MotionBlurWeighting = 'equal' | 'gaussian' | 'gaussian_sym' | 'pyramid' | 'ascending' | 'descending';
/** v1 frame blending, v2 optical-flow frame blending / multi-frame ghosting (motionBlurGl.ts). */
export type MotionBlurVersion = 'v1' | 'v2';
/** Where the shutter samples the motion path: past frames, upcoming frames, or both sides of t. */
export type MotionBlurV2Direction = 'backward' | 'forward' | 'both';
/** Flow detail + ghost sub-frames between the real sub-frames. */
export type MotionBlurV2Quality = 'fast' | 'balanced' | 'high';

export interface MotionBlurSettings {
  enabled: boolean;
  /** Which motion blur runs when enabled. Old saves have none: v1, exactly as before. */
  version: MotionBlurVersion;
  // ---- v1 frame blending
  /** Shutter, as a fraction of one output frame (0.05 .. 1; 1 = blend the whole gap since the last frame). */
  amount: number;
  /** Quality: sub-frames rendered and blended per output frame (2 .. 16). */
  samples: number;
  weighting: MotionBlurWeighting;
  /** Live preview: v1 = approximation while playing; v2 = show the real blur in the live preview. */
  preview: boolean;
  // ---- v2 optical flow
  /** Shutter length per sub-frame step, in 1/30 s units (0 .. 2; 1 = one 30 fps frame per step). */
  v2Intensity: number;
  /** Blend 0..100: how much of the sharp frame mixes back over the blurred one (100 = sharp). */
  v2Blend: number;
  /** Times / Speed: extra real sub-frames along the motion path (1, 2, 4 or 6). */
  v2Times: number;
  /** Direction: backward = past frames (trail behind the motion), forward = upcoming frames, both = centred. */
  v2Direction: MotionBlurV2Direction;
  /** Quality: flow detail and ghost sub-frames per gap. */
  v2Quality: MotionBlurV2Quality;
}

export const MOTION_BLUR_DEFAULTS: MotionBlurSettings = {
  enabled: false,
  version: 'v1',
  amount: 0.5,
  samples: 8,
  weighting: 'gaussian',
  preview: true,
  v2Intensity: 1,
  v2Blend: 0,
  v2Times: 1,
  v2Direction: 'backward',
  v2Quality: 'balanced',
};

export const MOTION_BLUR_SPEC = {
  amount: { min: 0.05, max: 1, step: 0.05 },
  samples: { min: 2, max: 16, step: 1 },
  v2Intensity: { min: 0, max: 2, step: 0.05 },
  v2Blend: { min: 0, max: 100, step: 1 },
} as const;

export const MOTION_BLUR_VERSIONS: Array<[MotionBlurVersion, string]> = [
  ['v1', 'v1 Frame blend'],
  ['v2', 'v2 Optical flow'],
];

/** Times / Speed choices: extra real sub-frames along the motion path. */
export const MOTION_BLUR_V2_TIMES: Array<[number, string]> = [
  [1, '1x'],
  [2, '2x'],
  [4, '4x'],
  [6, '6x'],
];

export const MOTION_BLUR_V2_DIRECTIONS: Array<[MotionBlurV2Direction, string]> = [
  ['forward', 'Forward'],
  ['backward', 'Backward'],
  ['both', 'Both'],
];

export const MOTION_BLUR_V2_QUALITIES: Array<[MotionBlurV2Quality, string]> = [
  ['fast', 'Fast'],
  ['balanced', 'Balanced'],
  ['high', 'High'],
];

export const MOTION_BLUR_WEIGHTINGS: Array<[MotionBlurWeighting, string]> = [
  ['equal', 'Equal'],
  ['gaussian', 'Gaussian'],
  ['gaussian_sym', 'Gaussian (centred)'],
  ['pyramid', 'Pyramid'],
  ['ascending', 'Ascending'],
  ['descending', 'Descending'],
];

/** Quality presets for the v1 picker (sub-frames per output frame). */
export const MOTION_BLUR_QUALITY: Array<[number, string]> = [
  [4, 'Fast (4)'],
  [8, 'Good (8)'],
  [12, 'High (12)'],
  [16, 'Best (16)'],
];

/** v2 shutter reference: Intensity 1 = 1/30 s per sub-frame step (one 30 fps frame), whatever the output fps. */
export const MOTION_BLUR_V2_FPS = 30;
/** v2 subject-segmentation gate (px of a 1080 px frame): below lower = sharp, above upper = full blur. */
export const MOTION_BLUR_V2_GATE_LOWER = 1;
export const MOTION_BLUR_V2_GATE_UPPER = 5;

const clampNum = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const isDir = (v: unknown): v is MotionBlurV2Direction => MOTION_BLUR_V2_DIRECTIONS.some(([d]) => d === v);
const isQuality = (v: unknown): v is MotionBlurV2Quality => MOTION_BLUR_V2_QUALITIES.some(([q]) => q === v);
const isTime = (v: unknown): v is number => MOTION_BLUR_V2_TIMES.some(([n]) => n === v);

/**
 * The style's motion blur settings, filled in and clamped.
 * Old saves migrate cleanly:
 *  - v1 saves (no version, or 'v1'): v1, unchanged;
 *  - old v2 saves (Jump Flood per-pixel blur, removed): the new v2 optical flow, keeping Intensity;
 *  - old v3 saves (CapCut-style directional streak, removed): the new v2 optical flow, with their
 *    Direction / Blend / Times kept and Blur 50 -> Intensity 1, 100 -> 2;
 *  - anything else: v1. Removed keys are ignored, never crash.
 */
export function motionBlurSettings(style: Pick<LyricStyleConfig, 'motionBlur'> | null | undefined): MotionBlurSettings {
  const r = (style?.motionBlur && typeof style.motionBlur === 'object' ? style.motionBlur : {}) as Record<string, unknown>;
  const D = MOTION_BLUR_DEFAULTS;
  const SP = MOTION_BLUR_SPEC;
  const legacyV3 = r.version === 'v3';
  const version: MotionBlurVersion = r.version === 'v2' || legacyV3 ? 'v2' : 'v1';
  const v2Times = isTime(r.v2Times) ? (r.v2Times as number) : legacyV3 && isTime(r.v3Times) ? (r.v3Times as number) : D.v2Times;
  const v2Direction = isDir(r.v2Direction) ? (r.v2Direction as MotionBlurV2Direction) : legacyV3 && isDir(r.v3Direction) ? (r.v3Direction as MotionBlurV2Direction) : D.v2Direction;
  const v2Quality = isQuality(r.v2Quality) ? (r.v2Quality as MotionBlurV2Quality) : D.v2Quality;
  const v2Intensity =
    legacyV3 && typeof r.v2Intensity !== 'number'
      ? clampNum(typeof r.v3Blur === 'number' ? (r.v3Blur as number) / 50 : undefined, D.v2Intensity, SP.v2Intensity.min, SP.v2Intensity.max)
      : clampNum(r.v2Intensity, D.v2Intensity, SP.v2Intensity.min, SP.v2Intensity.max);
  const v2Blend =
    legacyV3 && typeof r.v2Blend !== 'number'
      ? clampNum(r.v3Blend, D.v2Blend, SP.v2Blend.min, SP.v2Blend.max)
      : clampNum(r.v2Blend, D.v2Blend, SP.v2Blend.min, SP.v2Blend.max);
  return {
    enabled: r.enabled === true,
    version,
    amount: clampNum(r.amount, D.amount, SP.amount.min, SP.amount.max),
    samples: Math.round(clampNum(r.samples, D.samples, SP.samples.min, SP.samples.max)),
    weighting: MOTION_BLUR_WEIGHTINGS.some(([w]) => w === r.weighting) ? (r.weighting as MotionBlurWeighting) : D.weighting,
    preview: r.preview !== false,
    v2Intensity,
    v2Blend,
    v2Times,
    v2Direction,
    v2Quality,
  };
}

/** Does the v1 export blend sub-frames for this style (fast check: false costs nothing more)? */
export function motionBlurActive(s: MotionBlurSettings, fps: number | undefined): boolean {
  return s.enabled && s.version === 'v1' && s.amount > 0 && s.samples > 1 && typeof fps === 'number' && fps > 0;
}

/** Is the v2 optical-flow engine the active motion blur, and is there anything to blur (Blend 100 = sharp)? */
export function motionBlurGpuWanted(s: MotionBlurSettings): boolean {
  return s.enabled && s.version === 'v2' && s.v2Intensity > 0 && s.v2Blend < 100 && s.v2Times >= 1;
}

/** Sub-frame times for the v1 frame at t, oldest -> newest; the last is t. Never before 0. */
export function motionBlurTimes(t: number, fps: number, s: Pick<MotionBlurSettings, 'amount' | 'samples'>): number[] {
  const n = Math.max(1, Math.round(s.samples));
  if (n === 1 || !(fps > 0)) return [t];
  const shutter = Math.max(0, Math.min(1, s.amount)) / fps;
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.max(0, t - shutter * (1 - i / (n - 1))));
  return out;
}

/** Blend weights for n sub-frames (oldest -> newest), summing to 1 (blur's weighting functions). */
export function motionBlurWeights(n: number, w: MotionBlurWeighting): number[] {
  const k = Math.max(1, Math.round(n));
  if (k === 1) return [1];
  const x = (i: number) => i / (k - 1); // 0 .. 1 across the shutter
  const raw = Array.from({ length: k }, (_, i) => {
    switch (w) {
      case 'equal':
        return 1;
      case 'gaussian': {
        // blur: gaussian(mean 2, sd 1) over the bound [0, 2]
        const u = x(i) * 2;
        return Math.exp(-((u - 2) ** 2) / 2);
      }
      case 'gaussian_sym': {
        const u = x(i) * 2;
        return Math.exp(-((u - 1) ** 2) / 2);
      }
      case 'pyramid':
        return 1 - Math.abs(x(i) * 2 - 1) + 1 / k;
      case 'ascending':
        return i + 1;
      case 'descending':
        return k - i;
    }
    return 1;
  });
  const sum = raw.reduce((a, b) => a + b, 0);
  return raw.map((v) => v / sum);
}

/**
 * Adds `w` x the RGBA bytes of one sub-frame into the float accumulator (exported for tests).
 */
export function accumulateFrame(acc: Float32Array, data: Uint8ClampedArray | Uint8Array, w: number): void {
  const n = Math.min(acc.length, data.length);
  for (let i = 0; i < n; i++) acc[i] += data[i] * w;
}

/** The accumulator back to bytes (rounded, clamped). */
export function resolveFrame(acc: Float32Array, out: Uint8ClampedArray): void {
  const n = Math.min(acc.length, out.length);
  for (let i = 0; i < n; i++) out[i] = acc[i] + 0.5;
}

/**
 * Live preview trail (v1): how much of the previous preview frame stays when the next is drawn `dt` s
 * later (0 = none). An exponential trail whose length is about the export shutter (amount / 30 s),
 * so it reads like the export at any preview frame rate.
 */
export function motionBlurTrailKeep(s: Pick<MotionBlurSettings, 'amount'>, dt: number): number {
  if (!(dt > 0) || dt > 0.25) return 0;
  const tau = Math.max(0.004, (s.amount / 30) * 0.6);
  return Math.min(0.85, Math.exp(-dt / tau));
}

// ---------------------------------------------------------------------------------------------
// Motion blur v2 (optical flow): the pure maths the GPU passes in motionBlurGl.ts use.
// ---------------------------------------------------------------------------------------------

export interface MotionBlurV2QualitySpec {
  /** Flow pyramid base level: 2 = 1/4 resolution (fast), 1 = 1/2, 0 = full resolution (high). */
  level: number;
  /**
   * Most ghost sub-frames synthesised inside one gap between two real sub-frames. The ghost samples
   * are dense along the motion path (v2GhostCount), so a long shutter (Times 4x / 6x) reads as one
   * continuous streak instead of a few stacked copies.
   */
  kMax: number;
  /** Target distance (px, for a 360 px tall frame) between two ghost samples along the motion path. */
  spacing: number;
}

export function v2QualitySpec(q: MotionBlurV2Quality): MotionBlurV2QualitySpec {
  if (q === 'fast') return { level: 2, kMax: 10, spacing: 5 };
  if (q === 'high') return { level: 0, kMax: 48, spacing: 2 };
  return { level: 1, kMax: 30, spacing: 2.5 };
}

/**
 * Distance in pixels between two ghost samples along the motion path for a frame whose smaller side
 * is `minDim` (the quality spec is given for a 360 px frame, the same scale as v2GateThresholds).
 */
export function v2GhostSpacing(spec: Pick<MotionBlurV2QualitySpec, 'spacing'>, minDim: number): number {
  return Math.max(0.5, spec.spacing * Math.max(1, minDim) / 360);
}

/**
 * Ghost sub-frames synthesised inside one gap between two real sub-frames when the optical flow
 * moves content by `dispPx` px across the gap: enough samples that two of them are at most `spacing`
 * px apart (k + 1 intervals), capped at `kMax`. 0 = the two real sub-frames alone (no motion, or no
 * usable flow at that pixel). The GPU shader uses the same formula per pixel.
 */
export function v2GhostCount(dispPx: number, spacing: number, kMax: number): number {
  const cap = Math.max(0, Math.round(kMax));
  if (!(dispPx > 0) || !(spacing > 0)) return 0;
  return Math.min(cap, Math.max(0, Math.ceil(dispPx / spacing) - 1));
}

/**
 * Weight of one gap between two real sub-frames in the shutter average: the shutter window is the
 * union of the R - 1 gaps, each gap's trapezoid average (its two real sub-frames and the ghost
 * sub-frames between them) weighs 1 / (R - 1); the gaps sum to 1.
 */
export function v2GapWeight(realCount: number): number {
  return 1 / Math.max(1, Math.round(realCount) - 1);
}

/** Seconds between consecutive real sub-frames: Intensity 1 = 1/30 s (one 30 fps frame). */
export function v2StepSec(s: Pick<MotionBlurSettings, 'v2Intensity'>): number {
  return Math.max(0, s.v2Intensity) / MOTION_BLUR_V2_FPS;
}

/**
 * Real sub-frame times (song seconds) along the motion path, oldest -> newest, always including the
 * sharp frame at t. `v2Times` extra sub-frames, `v2StepSec` apart; the shutter spans
 * `v2Times * step` seconds: Backward = past times (t - step .. t), Forward = upcoming (t .. t + step),
 * Both = centred around t (Times 1 -> half a step each side).
 */
export function v2SubFrameTimes(t: number, s: Pick<MotionBlurSettings, 'v2Intensity' | 'v2Times' | 'v2Direction'>): number[] {
  const n = Math.max(1, Math.round(s.v2Times));
  const step = v2StepSec(s);
  const raw: number[] = [];
  if (s.v2Direction === 'forward') {
    raw.push(t);
    for (let k = 1; k <= n; k++) raw.push(t + k * step);
  } else if (s.v2Direction === 'both') {
    if (n % 2 === 1) {
      const half = Math.ceil(n / 2);
      for (let k = half; k >= 1; k--) raw.push(Math.max(0, t - (k - 0.5) * step));
      raw.push(t);
      for (let k = 1; k <= half; k++) raw.push(t + (k - 0.5) * step);
    } else {
      const half = n / 2;
      for (let k = half; k >= 1; k--) raw.push(Math.max(0, t - k * step));
      raw.push(t);
      for (let k = 1; k <= half; k++) raw.push(t + k * step);
    }
  } else {
    for (let k = n; k >= 1; k--) raw.push(Math.max(0, t - k * step));
    raw.push(t);
  }
  // clamped at 0: drop duplicates, keep the order and the sharp time t
  const out: number[] = [];
  for (const x of raw) if (!out.some((y) => Math.abs(y - x) < 1e-6)) out.push(x);
  return out;
}

/** Fractions (0..1, inside the gap) of the ghost sub-frames synthesised between two real sub-frames. */
export function v2GhostFractions(ghosts: number): number[] {
  const g = Math.max(0, Math.round(ghosts));
  return Array.from({ length: g }, (_, j) => (j + 1) / (g + 1));
}

/**
 * Shutter weights for the stacked sub-frames (trapezoid rule over the shutter window), in time order:
 * real 0, ghosts of gap 0, real 1, ghosts of gap 1, ... real R-1. Window endpoints weigh half, every
 * interior sample (real or ghost) full; sums to 1. Length: R + (R - 1) * ghosts.
 */
export function v2StackWeights(realCount: number, ghostsPerGap: number): number[] {
  const R = Math.max(2, Math.round(realCount));
  const G = Math.max(0, Math.round(ghostsPerGap));
  const unit = 1 / ((R - 1) * (G + 1));
  const out: number[] = [];
  for (let i = 0; i < R; i++) {
    out.push((i === 0 || i === R - 1 ? 0.5 : 1) * unit);
    if (i < R - 1) for (let j = 0; j < G; j++) out.push(unit);
  }
  return out;
}

/**
 * Subject segmentation gate: smooth threshold on the measured motion at a pixel (px of a 1080 px
 * frame per sub-frame step). 0 = below `lower` (stays exactly the sharp frame), 1 = at or above
 * `upper`, smoothstep in between.
 */
export function v2Gate(motionPx: number, lower: number = MOTION_BLUR_V2_GATE_LOWER, upper: number = MOTION_BLUR_V2_GATE_UPPER): number {
  if (!(upper > lower)) return motionPx >= lower ? 1 : 0;
  const u = Math.min(1, Math.max(0, (motionPx - lower) / (upper - lower)));
  return u * u * (3 - 2 * u);
}

/** Gate thresholds in px of a frame whose smaller side is `minDim` (the constants are for 1080). */
export function v2GateThresholds(minDim: number): { lower: number; upper: number } {
  const sc = Math.max(0, minDim) / 1080;
  return { lower: MOTION_BLUR_V2_GATE_LOWER * sc, upper: MOTION_BLUR_V2_GATE_UPPER * sc };
}

/** Blend: out = blurred x (1 - blend) + sharp x blend (blend 0..100). */
export function v2BlendMix(blurred: number, sharp: number, blend: number): number {
  const b = Math.min(100, Math.max(0, blend)) / 100;
  return blurred + (sharp - blurred) * b;
}

/**
 * Global difference (mean |d| over RGB, 0..1) between two consecutive sub-frames above which the
 * gap counts as a cut (a flash, a fade to black, a jump to a new scene). A real shutter never spans
 * a cut: the dark flash frame of a transition must not be blended into the words that follow it.
 */
export const MOTION_BLUR_V2_CUT_DIFF = 0.2;

/**
 * Scene-cut guard: `diffs[i]` is the global difference between sub-frame i and i + 1. Returns the
 * inclusive range [lo, hi] of sub-frames on the same side of every cut as `sharpIndex` — the run of
 * the shutter that contains the sharp frame (a cut before it drops the older frames, a cut after it
 * drops the newer ones).
 */
export function v2CutRange(diffs: number[], sharpIndex: number, threshold: number = MOTION_BLUR_V2_CUT_DIFF): [number, number] {
  const R = diffs.length + 1;
  const s = Math.min(R - 1, Math.max(0, Math.round(sharpIndex)));
  let lo = 0;
  let hi = R - 1;
  for (let i = 0; i < diffs.length; i++) {
    if (!(diffs[i] > threshold)) continue;
    if (i < s) lo = i + 1;
    else {
      hi = i;
      break;
    }
  }
  return [lo, hi];
}

/** Scene-cut thumbnails: a 16x9 RGB average of a sub-frame (0..1). Small enough to compare every
 *  pair of sub-frames on both the GPU path (from a canvas) and the CPU path (from pixels). */
export const MOTION_BLUR_V2_THUMB_W = 16;
export const MOTION_BLUR_V2_THUMB_H = 9;

/** 16x9 thumbnail of RGBA pixels (area average, 0..1). */
export function v2ThumbFromPixels(data: ArrayLike<number>, w: number, h: number): Float32Array {
  const tw = MOTION_BLUR_V2_THUMB_W;
  const th = MOTION_BLUR_V2_THUMB_H;
  const out = new Float32Array(tw * th * 3);
  const sw = Math.max(1, Math.round(w));
  const sh = Math.max(1, Math.round(h));
  for (let ty = 0; ty < th; ty++) {
    const y0 = Math.min(sh - 1, Math.floor((ty * sh) / th));
    const y1 = Math.max(y0 + 1, Math.min(sh, Math.floor(((ty + 1) * sh) / th)));
    for (let tx = 0; tx < tw; tx++) {
      const x0 = Math.min(sw - 1, Math.floor((tx * sw) / tw));
      const x1 = Math.max(x0 + 1, Math.min(sw, Math.floor(((tx + 1) * sw) / tw)));
      let r = 0;
      let g = 0;
      let b = 0;
      let c = 0;
      for (let y = y0; y < y1; y++) {
        let p = (y * sw + x0) * 4;
        for (let x = x0; x < x1; x++, p += 4) {
          r += data[p];
          g += data[p + 1];
          b += data[p + 2];
          c++;
        }
      }
      const o = (ty * tw + tx) * 3;
      const k = c ? 255 * c : 1;
      out[o] = r / k;
      out[o + 1] = g / k;
      out[o + 2] = b / k;
    }
  }
  return out;
}

/** Mean |d| between two thumbnails (0..1). */
export function v2ThumbDiff(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < n; i++) s += Math.abs(a[i] - b[i]);
  return n > 0 ? s / n : 0;
}

/** Pearson correlation of two thumbnails: 1 = the same picture (just moved or recoloured), 0 = unrelated. */
export function v2ThumbCorr(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 1;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma;
    const db = b[i] - mb;
    sab += da * db;
    saa += da * da;
    sbb += db * db;
  }
  const d = Math.sqrt(saa * sbb);
  return d > 1e-6 ? sab / d : 1;
}

/** Share of thumbnail cells whose colour changed noticeably (0..1). */
export function v2ThumbChangedShare(a: Float32Array, b: Float32Array, tol = 0.2): number {
  const cells = Math.floor(Math.min(a.length, b.length) / 3);
  if (!cells) return 0;
  let c = 0;
  for (let i = 0; i < cells * 3; i += 3) {
    const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    if (d > tol) c++;
  }
  return c / cells;
}

/** Share of the picture that must change at once for two sub-frames to be a cut. */
export const MOTION_BLUR_V2_CUT_SHARE = 0.6;

/**
 * Cut score between two consecutive sub-frames: 0 when they still show the same picture, and the
 * share of the picture that changed (0.6 .. 1) when a cut happened. A cut is a change of most of the
 * frame at once — a flash, a fade to black, a palette flip, a jump to another scene. Words moving,
 * a camera pan / zoom, particles: only a small part of the frame changes, so the shutter blurs them.
 */
export function v2CutScore(a: Float32Array, b: Float32Array): number {
  const share = v2ThumbChangedShare(a, b);
  return share >= MOTION_BLUR_V2_CUT_SHARE ? Math.max(share, v2ThumbDiff(a, b)) : 0;
}
