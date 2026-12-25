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

export interface MotionBlurSettings {
  enabled: boolean;
  /** Shutter, as a fraction of one output frame (0.05 .. 1; 1 = blend the whole gap since the last frame). */
  amount: number;
  /** Quality: sub-frames rendered and blended per output frame (2 .. 16). */
  samples: number;
  weighting: MotionBlurWeighting;
  /** Live preview approximation while playing (blends the last frames). */
  preview: boolean;
}

export const MOTION_BLUR_DEFAULTS: MotionBlurSettings = {
  enabled: false,
  amount: 0.5,
  samples: 8,
  weighting: 'gaussian',
  preview: true,
};

export const MOTION_BLUR_SPEC = {
  amount: { min: 0.05, max: 1, step: 0.05 },
  samples: { min: 2, max: 16, step: 1 },
} as const;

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
  return {
    enabled: r.enabled === true,
    amount: clampNum(r.amount, D.amount, MOTION_BLUR_SPEC.amount.min, MOTION_BLUR_SPEC.amount.max),
    samples: Math.round(clampNum(r.samples, D.samples, MOTION_BLUR_SPEC.samples.min, MOTION_BLUR_SPEC.samples.max)),
    weighting: MOTION_BLUR_WEIGHTINGS.some(([w]) => w === r.weighting) ? (r.weighting as MotionBlurWeighting) : D.weighting,
    preview: r.preview !== false,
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
