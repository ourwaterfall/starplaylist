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

/**
 * Smooth playhead for the live preview. `audio.currentTime` advances in coarse, irregular steps on
 * many phones (Android Chrome: ~20-60 ms normally, 100-250 ms in battery saver / over Bluetooth) and
 * can jitter by tens of ms, so motion that reads it directly stutters.
 *
 * The shown playhead is a rate-limited follower of the audio: every frame it moves by the wall-clock
 * time that passed (x playbackRate) plus a small correction towards the audio. The correction is
 * bounded, so the shown time never plays faster than 1.12x or slower than 0.5x of the audio's own
 * speed: a disagreement is folded in over a few hundred ms instead of as a burst. Only a real
 * discontinuity (a seek, coming back to a hidden tab, a long stall) re-anchors at once, which reads
 * as a cut, not as fast-forward. It never steps backwards while playing (except a seek back), and it
 * holds while the audio itself is stalled (buffering, seeking) instead of running ahead.
 *
 * The old version capped the prediction at 90 ms past the last audio sample: with 100-250 ms audio
 * steps it froze for up to 160 ms, then jumped the whole way in one frame (measured up to 6.6x
 * speed bursts), which was the "lyrics speed up then go back to normal" the user saw.
 *
 * Pure: the caller keeps the returned clock.
 */
export interface SmoothClock {
  /** shown playhead at `nowMs` */
  out: number;
  nowMs: number;
  /** last audio sample and the wall time it was seen */
  sampleT: number;
  sampleMs: number;
  /** running estimate of how often the audio clock steps (s) */
  interval: number;
  lastRate: number;
}

export interface SmoothAudioOpts {
  /** the audio is buffering / seeking: hold at its time instead of predicting past it */
  stalled?: boolean;
  /** shown time to continue from when there is no clock yet (e.g. coming back from the wall clock) */
  seedT?: number;
}

/** A forward disagreement larger than this is a discontinuity (cut); smaller ones are slewed. */
export const SMOOTH_SNAP_AHEAD_SEC = 0.35;
/** The shown time may lag the audio by this much before it cuts back (a seek backwards). */
export const SMOOTH_SNAP_BEHIND_SEC = 0.75;
/** Bounds of the correction, as a fraction of the playback rate: speed stays within [0.5x, 1.12x]. */
export const SMOOTH_MAX_SPEEDUP = 0.12;
export const SMOOTH_MAX_SLOWDOWN = 0.5;
const SMOOTH_TAU_SEC = 0.35;

export function smoothAudioTime(
  clock: SmoothClock | null,
  sampleT: number,
  sampleChanged: boolean,
  nowMs: number,
  rate = 1,
  opts: SmoothAudioOpts = {}
): { clock: SmoothClock; t: number } {
  const r = Number.isFinite(rate) && rate > 0 ? rate : 1;
  const sT0 = Number.isFinite(sampleT) ? sampleT : 0;
  if (!clock || !Number.isFinite(clock.out) || !Number.isFinite(clock.nowMs)) {
    const seed = opts.seedT;
    const out = typeof seed === 'number' && Number.isFinite(seed) && Math.abs(seed - sT0) <= SMOOTH_SNAP_AHEAD_SEC ? seed : sT0;
    return { clock: { out, nowMs, sampleT: sT0, sampleMs: nowMs, interval: 0.1, lastRate: r }, t: out };
  }
  let { sampleT: sT, sampleMs, interval } = clock;
  if (sampleChanged) {
    const gap = (nowMs - sampleMs) / 1000;
    if (gap > 0.004 && gap < 0.6) interval = interval * 0.85 + gap * 0.15;
    sT = sT0;
    sampleMs = nowMs;
  }
  const dtWall = Math.max(0, (nowMs - clock.nowMs) / 1000);
  // how far past the last sample the audio may be predicted before we call it stalled
  const maxLead = opts.stalled ? 0.03 : clamp(interval * 2 + 0.04, 0.1, 0.5);
  const est = sT + Math.min(Math.max(0, (nowMs - sampleMs) / 1000) * r, maxLead);
  const pred = clock.out + dtWall * r;
  const err = est - pred;

  if (sampleChanged && (err > SMOOTH_SNAP_AHEAD_SEC || err < -SMOOTH_SNAP_BEHIND_SEC)) {
    // seek / back from a hidden tab / long stall: a clean cut to the audio
    return { clock: { out: sT, nowMs, sampleT: sT, sampleMs, interval, lastRate: r }, t: sT };
  }
  const k = Math.min(1, dtWall / SMOOTH_TAU_SEC);
  const corr = clamp(err * k, -SMOOTH_MAX_SLOWDOWN * r * dtWall, SMOOTH_MAX_SPEEDUP * r * dtWall);
  let t = pred + corr;
  // never run past an audio clock that stopped advancing (buffering)
  t = Math.min(t, sT + maxLead);
  // never step backwards while playing (that reads as a twitch)
  t = Math.max(clock.out, t);
  return { clock: { out: t, nowMs, sampleT: sT, sampleMs, interval, lastRate: r }, t };
}

/**
 * The hidden backdrop <video> (styles that draw the clip) follows the audio. It used to be re-seeked
 * every frame it was more than 0.3 s off: on a budget phone a seek takes longer than that, so the
 * video kept seeking, froze, jumped and seeked again (the backdrop stutter). Now: leave small drift
 * alone, never seek while a seek is still running, and at most once per 1.5 s unless it is far off.
 */
export function backdropResyncAction(videoT: number, audioT: number, videoSeeking: boolean, msSinceLastSeek: number): 'none' | 'seek' {
  if (!Number.isFinite(videoT) || !Number.isFinite(audioT)) return 'none';
  const drift = Math.abs(videoT - audioT);
  if (drift <= 0.3) return 'none';
  if (videoSeeking) return 'none';
  if (drift > 2) return msSinceLastSeek > 400 ? 'seek' : 'none';
  return msSinceLastSeek > 1500 ? 'seek' : 'none';
}
