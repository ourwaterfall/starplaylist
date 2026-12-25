/**
 * Motion blur for every style, after f0e/blur (https://github.com/f0e/blur): true frame blending.
 *
 * Export: each output frame is the weighted average of `samples` sub-frames rendered at times spread
 * over the shutter, which ends at the frame's own time t and opens `amount` of a frame earlier
 * (amount 1 = a 360 deg shutter: the whole gap since the previous frame, blur's "blur amount" 1).
 * The renderers are drawn at each sub-frame time and summed exactly in floating point, so moving
 * text / camera / particles smear along their real path. Sub-frames run oldest -> newest and the last
 * one is t itself, so renderers that keep state between frames always move forward in time.
 *
 * Live preview: an approximation while playing, blending the new frame over the previous ones
 * (a short exponential trail; reset on a seek or pause). Paused frames stay sharp.
 *
 * Weighting (blur's weighting functions, normalised to sum to 1; samples are ordered oldest -> newest):
 *  - equal:        every sub-frame the same
 *  - gaussian:     blur's default "gaussian" (mean 2, sd 1 on [0, 2]): the newest sub-frame strongest, a fading trail
 *  - gaussian_sym: a bell centred on the shutter
 *  - pyramid:      a triangle centred on the shutter
 *  - ascending / descending: linear ramps
 *
 * Settings live in ONE nested field, `style.motionBlur` (Firestore 80-key cap), shared by every
 * style. Off by default; when off nothing here runs (renderLyricFrame checks `enabled` first).
 */
import type { LyricStyleConfig } from '../types/studio';

export type MotionBlurWeighting = 'equal' | 'gaussian' | 'gaussian_sym' | 'pyramid' | 'ascending' | 'descending';
/** v1 frame blending (this file), v2 JFA per-pixel blur, v3 CapCut-style directional blur (motionBlurGl.ts). */
export type MotionBlurVersion = 'v1' | 'v2' | 'v3';
export type MotionBlurV3Direction = 'backward' | 'forward' | 'both';

export interface MotionBlurSettings {
  enabled: boolean;
  /** Which motion blur runs when enabled. Old saves have none: v1, exactly as before. */
  version: MotionBlurVersion;
  /** Shutter, as a fraction of one output frame (0.05 .. 1; 1 = blend the whole gap since the last frame). */
  amount: number;
  /** Quality: sub-frames rendered and blended per output frame (2 .. 16). */
  samples: number;
  weighting: MotionBlurWeighting;
  /** Live preview approximation while playing (blends the last frames). v2 / v3: show the real blur in the preview. */
  preview: boolean;

  // ---- shared by v2 and v3: per-pixel velocity (optical flow between the frame and the one 1 / shutterFps s earlier)
  /** The demo's target_constant_framerate: velocity is measured over 1 / shutterFps s (frame-rate independent). */
  shutterFps: number;
  /** Velocity map resolution: 1 / velDetail of the frame (2 = fine, 4 = balanced, 8 = fast). */
  velDetail: number;
  /** The demo's object-velocity multiplier. */
  velScale: number;
  /** The demo's lower / upper velocity thresholds (sharp_step), in px of a 1080 px frame per shutter. upper <= lower = a hard cut at lower. */
  velLower: number;
  velUpper: number;

  // ---- v2: JFA driven motion blur (sphynx-owner/JFA_driven_motion_blur_demo, SphynxSimpleJumpFloodMotionBlur)
  /** samples (demo default 16). */
  v2Samples: number;
  /** intensity (demo default 1). */
  v2Intensity: number;
  /** perpen_error_threshold (demo default 0.5). */
  v2Perpen: number;
  /** sample_step_multiplier: JFA tile size in px (demo default 16). */
  v2TileSize: number;
  /** step_exponent_modifier (demo default 1). */
  v2StepExp: number;
  /** JFA_pass_count (demo default 3). */
  v2Passes: number;
  /** Interleaved gradient noise + tile jitter (always on in the demo). */
  v2Jitter: boolean;

  // ---- v3: CapCut-style directional blur
  /** Blur 0..100: streak length (50 = the motion over one shutter interval, 100 = twice that). */
  v3Blur: number;
  /** Blend 0..100: how much of the sharp frame mixes back over the blurred one (100 = sharp). */
  v3Blend: number;
  /** Direction: backward = trail behind the motion, forward = ahead of it, both = centred. */
  v3Direction: MotionBlurV3Direction;
  /** Times: stacked blur passes (1, 2, 4, 6). */
  v3Times: number;
  /** Apply only between v3Start and v3End (song seconds), like CapCut's clip on the timeline. */
  v3Range: boolean;
  v3Start: number;
  v3End: number;
}

export const MOTION_BLUR_DEFAULTS: MotionBlurSettings = {
  enabled: false,
  amount: 0.5,
  samples: 8,
  weighting: 'gaussian',
  preview: true,
  version: 'v1',
  shutterFps: 30,
  velDetail: 4,
  velScale: 1,
  velLower: 0,
  velUpper: 0,
  v2Samples: 16,
  v2Intensity: 1,
  v2Perpen: 0.5,
  v2TileSize: 16,
  v2StepExp: 1,
  v2Passes: 3,
  v2Jitter: true,
  v3Blur: 50,
  v3Blend: 0,
  v3Direction: 'both',
  v3Times: 1,
  v3Range: false,
  v3Start: 0,
  v3End: 10,
};

export const MOTION_BLUR_SPEC = {
  amount: { min: 0.05, max: 1, step: 0.05 },
  samples: { min: 2, max: 16, step: 1 },
  shutterFps: { min: 12, max: 120, step: 1 },
  velScale: { min: 0, max: 3, step: 0.05 },
  velLower: { min: 0, max: 50, step: 0.5 },
  velUpper: { min: 0, max: 200, step: 1 },
  v2Samples: { min: 4, max: 64, step: 1 },
  v2Intensity: { min: 0, max: 2, step: 0.05 },
  v2Perpen: { min: 0, max: 2, step: 0.05 },
  v2StepExp: { min: 0, max: 2, step: 0.1 },
  v2Passes: { min: 1, max: 6, step: 1 },
  v3Blur: { min: 0, max: 100, step: 1 },
  v3Blend: { min: 0, max: 100, step: 1 },
  v3Time: { min: 0, max: 3600, step: 0.1 },
} as const;

export const MOTION_BLUR_VERSIONS: Array<[MotionBlurVersion, string]> = [
  ['v1', 'v1 Frame blend'],
  ['v2', 'v2 JFA'],
  ['v3', 'v3 CapCut'],
];
export const MOTION_BLUR_VEL_DETAIL: Array<[number, string]> = [
  [2, 'Fine (1/2)'],
  [4, 'Balanced (1/4)'],
  [8, 'Fast (1/8)'],
];
export const MOTION_BLUR_V2_TILES = [4, 8, 16, 32] as const;
export const MOTION_BLUR_V3_TIMES: Array<[number, string]> = [
  [1, 'Once'],
  [2, 'Twice'],
  [4, '4 times'],
  [6, '6 times'],
];
export const MOTION_BLUR_V3_DIRECTIONS: Array<[MotionBlurV3Direction, string]> = [
  ['forward', 'Forward'],
  ['backward', 'Backward'],
  ['both', 'Both'],
];

export const MOTION_BLUR_WEIGHTINGS: Array<[MotionBlurWeighting, string]> = [
  ['equal', 'Equal'],
  ['gaussian', 'Gaussian'],
  ['gaussian_sym', 'Gaussian (centred)'],
  ['pyramid', 'Pyramid'],
  ['ascending', 'Ascending'],
  ['descending', 'Descending'],
];

/** Quality presets for the picker (sub-frames per output frame). */
export const MOTION_BLUR_QUALITY: Array<[number, string]> = [
  [4, 'Fast (4)'],
  [8, 'Good (8)'],
  [12, 'High (12)'],
  [16, 'Best (16)'],
];

const clampNum = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** The style's motion blur settings, filled in and clamped. */
export function motionBlurSettings(style: Pick<LyricStyleConfig, 'motionBlur'> | null | undefined): MotionBlurSettings {
  const r = (style?.motionBlur && typeof style.motionBlur === 'object' ? style.motionBlur : {}) as Record<string, unknown>;
  const D = MOTION_BLUR_DEFAULTS;
  const SP = MOTION_BLUR_SPEC;
  const v3Start = clampNum(r.v3Start, D.v3Start, SP.v3Time.min, SP.v3Time.max);
  return {
    enabled: r.enabled === true,
    amount: clampNum(r.amount, D.amount, MOTION_BLUR_SPEC.amount.min, MOTION_BLUR_SPEC.amount.max),
    samples: Math.round(clampNum(r.samples, D.samples, MOTION_BLUR_SPEC.samples.min, MOTION_BLUR_SPEC.samples.max)),
    weighting: MOTION_BLUR_WEIGHTINGS.some(([w]) => w === r.weighting) ? (r.weighting as MotionBlurWeighting) : D.weighting,
    preview: r.preview !== false,
    version: MOTION_BLUR_VERSIONS.some(([v]) => v === r.version) ? (r.version as MotionBlurVersion) : D.version,
    shutterFps: Math.round(clampNum(r.shutterFps, D.shutterFps, SP.shutterFps.min, SP.shutterFps.max)),
    velDetail: MOTION_BLUR_VEL_DETAIL.some(([v]) => v === r.velDetail) ? (r.velDetail as number) : D.velDetail,
    velScale: clampNum(r.velScale, D.velScale, SP.velScale.min, SP.velScale.max),
    velLower: clampNum(r.velLower, D.velLower, SP.velLower.min, SP.velLower.max),
    velUpper: clampNum(r.velUpper, D.velUpper, SP.velUpper.min, SP.velUpper.max),
    v2Samples: Math.round(clampNum(r.v2Samples, D.v2Samples, SP.v2Samples.min, SP.v2Samples.max)),
    v2Intensity: clampNum(r.v2Intensity, D.v2Intensity, SP.v2Intensity.min, SP.v2Intensity.max),
    v2Perpen: clampNum(r.v2Perpen, D.v2Perpen, SP.v2Perpen.min, SP.v2Perpen.max),
    v2TileSize: (MOTION_BLUR_V2_TILES as readonly number[]).includes(r.v2TileSize as number) ? (r.v2TileSize as number) : D.v2TileSize,
    v2StepExp: clampNum(r.v2StepExp, D.v2StepExp, SP.v2StepExp.min, SP.v2StepExp.max),
    v2Passes: Math.round(clampNum(r.v2Passes, D.v2Passes, SP.v2Passes.min, SP.v2Passes.max)),
    v2Jitter: r.v2Jitter !== false,
    v3Blur: clampNum(r.v3Blur, D.v3Blur, SP.v3Blur.min, SP.v3Blur.max),
    v3Blend: clampNum(r.v3Blend, D.v3Blend, SP.v3Blend.min, SP.v3Blend.max),
    v3Direction: MOTION_BLUR_V3_DIRECTIONS.some(([v]) => v === r.v3Direction) ? (r.v3Direction as MotionBlurV3Direction) : D.v3Direction,
    v3Times: MOTION_BLUR_V3_TIMES.some(([v]) => v === r.v3Times) ? (r.v3Times as number) : D.v3Times,
    v3Range: r.v3Range === true,
    v3Start,
    v3End: Math.max(v3Start, clampNum(r.v3End, D.v3End, SP.v3Time.min, SP.v3Time.max)),
  };
}

/** Does the export blend sub-frames for this style (fast check: false costs nothing more)? */
export function motionBlurActive(s: MotionBlurSettings, fps: number | undefined): boolean {
  return s.enabled && s.amount > 0 && s.samples > 1 && typeof fps === 'number' && fps > 0;
}

/** Sub-frame times for the frame at t, oldest -> newest; the last is t. Never before 0. */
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
 * Live preview trail: how much of the previous preview frame stays when the next is drawn `dt` s
 * later (0 = none). An exponential trail whose length is about the export shutter (amount / 30 s),
 * so it reads like the export at any preview frame rate.
 */
export function motionBlurTrailKeep(s: Pick<MotionBlurSettings, 'amount'>, dt: number): number {
  if (!(dt > 0) || dt > 0.25) return 0;
  const tau = Math.max(0.004, (s.amount / 30) * 0.6);
  return Math.min(0.85, Math.exp(-dt / tau));
}

// ---------------------------------------------------------------------------------------------
// Motion blur v2 (JFA) and v3 (CapCut-style): the pure maths the GPU passes in motionBlurGl.ts use.
// ---------------------------------------------------------------------------------------------

/**
 * v2 JFA step sizes, pass by pass, in tiles: round((2 + step_exponent_modifier)^(last - i)), largest first
 * (jfp_simple.glsl: step_size = round(pow(2 + step_exponent_modifier, last_iteration_index - iteration_index))).
 */
export function jfaStepSizes(passes: number, stepExp: number): number[] {
  const n = Math.max(1, Math.round(passes));
  return Array.from({ length: n }, (_, i) => Math.round(Math.pow(2 + stepExp, n - 1 - i)));
}

/** v2 max_dilation_radius in px: pow(2 + step_exponent_modifier, last_iteration_index) * sample_step_multiplier. */
export function jfaMaxDilationRadius(passes: number, stepExp: number, tileSize: number): number {
  return Math.pow(2 + stepExp, Math.max(1, Math.round(passes)) - 1) * tileSize;
}

/** Is v2 / v3 the active motion blur, and does it apply at this song time (v3's optional range)? */
export function motionBlurGpuWanted(s: MotionBlurSettings, timeSec: number): boolean {
  if (!s.enabled) return false;
  if (s.version === 'v2') return s.v2Intensity > 0 && s.velScale > 0;
  if (s.version === 'v3') {
    if (s.v3Blur <= 0 || s.v3Blend >= 100 || s.velScale <= 0) return false;
    if (s.v3Range && (timeSec < s.v3Start || timeSec > s.v3End)) return false;
    return true;
  }
  return false;
}

/**
 * The reference ("neighbouring") frame for the velocity map: the frame 1 / shutterFps s before t. A
 * recently drawn frame is reused when it is between 0.5x and 1.5x that interval back (the one closest
 * to it); its velocity is then scaled by interval / dt, so preview and export agree at any frame rate.
 * -1 = none fits: draw the reference at t - interval. Times are song seconds.
 */
export function pickReference(cachedTimes: ReadonlyArray<number>, t: number, interval: number): number {
  let best = -1;
  let bestErr = Infinity;
  for (let i = 0; i < cachedTimes.length; i++) {
    const dt = t - cachedTimes[i];
    if (!(dt >= interval * 0.5 - 1e-9 && dt <= interval * 1.5 + 1e-9)) continue;
    const err = Math.abs(dt - interval);
    if (err < bestErr - 1e-12) {
      bestErr = err;
      best = i;
    }
  }
  return best;
}

/**
 * The demo's pre_blur_processor weighting of a velocity component: multiplier x sharp_step(lower,
 * upper, |v| x multiplier). `speedPx` in px of a 1080 px frame. upper <= lower: a hard step at lower.
 */
export function velocityGate(speedPx: number, s: Pick<MotionBlurSettings, 'velScale' | 'velLower' | 'velUpper'>): number {
  const x = speedPx * s.velScale;
  if (s.velUpper <= s.velLower) return x > s.velLower ? s.velScale : 0;
  return s.velScale * Math.min(1, Math.max(0, (x - s.velLower) / (s.velUpper - s.velLower)));
}

/**
 * v3 sample positions along the motion M (M = where content moved to, current - previous, scaled by
 * the streak length), for one pass. Backward = the trail lies behind the moving content, so a pixel
 * gathers from AHEAD of it (+M); forward = the streak runs ahead (gather from behind, -M); both = centred.
 * `phase` (0..1) shifts the samples for stacked passes so Times adds new positions, not repeats.
 */
export function v3SampleOffsets(direction: MotionBlurV3Direction, samples: number, phase = 0.5): number[] {
  const n = Math.max(1, Math.round(samples));
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const u = (i + phase) / n; // 0..1
    out.push(direction === 'backward' ? u : direction === 'forward' ? -u : u - 0.5);
  }
  return out;
}

/** v3 sample phase of pass k of `times` stacked passes. */
export function v3PassPhase(k: number, times: number): number {
  const n = Math.max(1, Math.round(times));
  return (k + 0.5) / n;
}

/** v3 streak length as a multiple of the motion over one shutter interval (Blur 50 = 1, 100 = 2). */
export function v3StreakScale(blur: number): number {
  return Math.max(0, Math.min(100, blur)) / 50;
}

/** v3 Blend: out = blurred x (1 - blend) + sharp x blend (blend 0..100). */
export function v3Mix(blurred: number, sharp: number, blend: number): number {
  const b = Math.max(0, Math.min(100, blend)) / 100;
  return blurred + (sharp - blurred) * b;
}

/** v2 noise frame index (the demo's Engine.get_frames_drawn() % 8), from song time so preview = export. */
export function frameNoiseIndex(t: number, shutterFps: number): number {
  return ((Math.round(t * shutterFps) % 8) + 8) % 8;
}
