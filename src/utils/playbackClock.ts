import { clamp } from './lyrics';

export interface ClockAdvanceResult {
  nextTimeSec: number;
  ended: boolean;
}

/**
 * Advances a wall-clock preview playhead deterministically when audio is absent
 * or blocked, clamping cleanly at track duration and signaling track completion.
 */
export function advanceClockTime(
  currentTimeSec: number,
  deltaSec: number,
  durationSec: number,
  playbackRate = 1
): ClockAdvanceResult {
  const safeDuration = Math.max(0.5, Number.isFinite(durationSec) ? durationSec : 42);
  const safeCurrent = clamp(Number.isFinite(currentTimeSec) ? currentTimeSec : 0, 0, safeDuration);
  const safeDelta = clamp(Number.isFinite(deltaSec) ? deltaSec : 0, 0, 0.25);
  const safeRate = clamp(Number.isFinite(playbackRate) ? playbackRate : 1, 0.25, 4);

  const candidate = safeCurrent + safeDelta * safeRate;
  if (candidate >= safeDuration) {
    return { nextTimeSec: safeDuration, ended: true };
  }
  return { nextTimeSec: candidate, ended: false };
}

export interface AdaptivePreviewBudget {
  scale: number;
  minFrameIntervalMs: number;
  fastSample: boolean;
}

/**
 * Keeps live preview interactive (zero main-thread freezes) even on software WebGL
 * or low-power devices when heavy effects like 4-octave Fractal Warp are active.
 */
export function computeAdaptivePreviewBudget(
  lastRenderMs: number,
  prevScale: number,
  warpActive: boolean
): AdaptivePreviewBudget {
  if (!warpActive) {
    return { scale: 1, minFrameIntervalMs: 0, fastSample: false };
  }

  const minPreviewScale = 0.82;
  const clampedPrev = clamp(Number.isFinite(prevScale) ? prevScale : 1, minPreviewScale, 1);
  let nextScale = clampedPrev;

  if (lastRenderMs > 34) {
    nextScale = Math.max(minPreviewScale, Number((clampedPrev - 0.12).toFixed(2)));
  } else if (lastRenderMs > 18) {
    nextScale = Math.max(minPreviewScale, Number((clampedPrev - 0.08).toFixed(2)));
  } else if (lastRenderMs > 0 && lastRenderMs < 9 && clampedPrev < 1) {
    nextScale = Math.min(1, Number((clampedPrev + 0.08).toFixed(2)));
  }

  const minFrameIntervalMs =
    lastRenderMs > 40 ? 40 : lastRenderMs > 24 ? 28 : 0;

  return {
    scale: nextScale,
    minFrameIntervalMs,
    fastSample: nextScale <= minPreviewScale || lastRenderMs > 50,
  };
}

/**
 * Samples interpolated RMS peak energy [0..1] at the current playhead from precomputed
 * waveform peaks so bottom symbol beat bounce stays synced without AudioContext hijacking.
 */
export function sampleWaveformEnergy(
  peaks: number[] | undefined,
  currentTimeSec: number,
  durationSec: number
): number {
  if (!peaks || peaks.length === 0 || durationSec <= 0) return 0;
  const norm = clamp(currentTimeSec / durationSec, 0, 1);
  const pos = norm * (peaks.length - 1);
  const i0 = Math.floor(pos);
  const i1 = Math.min(peaks.length - 1, i0 + 1);
  const frac = pos - i0;
  const v0 = clamp(Number(peaks[i0]) || 0, 0, 1);
  const v1 = clamp(Number(peaks[i1]) || 0, 0, 1);
  return v0 + (v1 - v0) * frac;
}
