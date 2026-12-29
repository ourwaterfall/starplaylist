/**
 * Effect picker thumbnails for every style: one effect drawn by the style's REAL renderer
 * (renderLyricFrame) on a short looped sample, with the project's own palette, fonts and settings and
 * that effect forced (the row's preview patch, laid over a copy). Each frame is a pure function of the
 * clock, drawn by EffectPicker's shared loop (only visible thumbnails, ~15 fps, a per-tick budget).
 *
 * Kept light for a budget phone: the shared post effects that cost the most and do not belong to the
 * effect (motion blur, Deep glow, Fractal warp, Raindrops, Galaxy particles, the TikTok stamp) are left out of a
 * thumbnail, and no media (photos / video) is decoded for it.
 */
import type { LyricLine, LyricStyleConfig } from '../../types/studio';
import { renderLyricFrame } from '../canvasRenderer';
import { mergeStylePatch } from './preview';

export type FxThumbRender = (ctx: CanvasRenderingContext2D, w: number, h: number, nowMs: number) => void;

/** The sample: three short sung lines (one CAPITAL word, which some styles make giant), looped. */
export const FX_SAMPLE_LOOP_SEC = 5.4;
const line = (id: string, words: string[], t0: number, step: number, end: number): LyricLine => ({
  id,
  text: words.join(' '),
  start: t0,
  end,
  words: words.map((text, i) => ({ text, start: t0 + i * step, end: t0 + (i + 1) * step })),
});
export const FX_SAMPLE_LYRICS: LyricLine[] = [
  line('fx-sample-1', ['you', 'know', 'me'], 0.1, 0.4, 1.6),
  line('fx-sample-2', ['hold', 'me', 'CLOSE'], 1.7, 0.42, 3.4),
  line('fx-sample-3', ['never', 'let', 'go'], 3.5, 0.4, 5.1),
];

/** Thumbnail time for a clock reading (ms): loops the sample. */
export const fxSampleTime = (nowMs: number) => (((nowMs / 1000) % FX_SAMPLE_LOOP_SEC) + FX_SAMPLE_LOOP_SEC) % FX_SAMPLE_LOOP_SEC;

/** The style a thumbnail draws: the project's style with `patch`, minus the heavy shared post effects. */
export function fxThumbStyle(style: LyricStyleConfig, patch: Partial<LyricStyleConfig>): LyricStyleConfig {
  const s = mergeStylePatch(style, patch) as LyricStyleConfig & Record<string, unknown>;
  const off = (k: string) => {
    const v = s[k];
    if (v && typeof v === 'object') s[k] = { ...(v as object), enabled: false };
  };
  off('motionBlur');
  off('deepGlow');
  off('raindrops');
  // Galaxy particles: only in its own row's thumbnail (the patch switches it on)
  if (!('galaxy' in patch)) off('galaxy');
  // the TikTok stamp is on by default for some styles even with no saved object
  s.tiktokWm = { ...((s.tiktokWm as object | undefined) ?? {}), enabled: false };
  s.fractalWarpEnabled = false;
  return s;
}

/** A thumbnail renderer of the style with `patch` laid over it. */
export function fxThumbRenderer(style: LyricStyleConfig, patch: Partial<LyricStyleConfig>): FxThumbRender {
  let st: LyricStyleConfig | null = null;
  return (ctx, w, h, nowMs) => {
    if (!st) st = fxThumbStyle(style, patch);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    renderLyricFrame({
      ctx,
      width: w,
      height: h,
      currentTimeSec: fxSampleTime(nowMs),
      durationSec: FX_SAMPLE_LOOP_SEC,
      title: '',
      artist: '',
      bpm: 0,
      lyrics: FX_SAMPLE_LYRICS,
      style: st,
      timingOffsetMs: 0,
      backdropImage: null,
      backdropPhotos: null,
      backdropVideo: null,
      beats: null,
      isPlaying: false,
      renderQuality: 'preview',
      fastSample: true,
    });
  };
}
