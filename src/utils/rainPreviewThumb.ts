/**
 * rain lyrics v1 Style-panel thumbnails: one option drawn by the real renderer on the looped sample
 * lyrics, with the project's own palette, fonts and settings (the watermark and paw left out unless the
 * option is a watermark style). Plans are made once per settings + option.
 */
import type { LyricStyleConfig } from '../types/studio';
import { renderRainLyricsV1Frame } from './rainLyricsV1Renderer';
import { RAIN_LYRICS_V1_SPEC, rainLyricsV1Settings, type RainLyricsV1Settings, type RainPlan } from './rainLyricsV1Style';
import { RAIN_SAMPLE_LOOP_SEC, RAIN_SAMPLE_LYRICS, rainPreviewPlan, rainPreviewSettings, rainSampleTime, type RainPreviewSpec } from './rainPreview';
import { beginTikTokFrame, drawTikTokWatermark } from './tiktokWatermark';

export type RainThumbRender = (ctx: CanvasRenderingContext2D, w: number, h: number, nowMs: number) => void;

/** A thumbnail renderer of `spec` on the style's current settings. */
export function rainThumbRenderer(style: LyricStyleConfig, spec: RainPreviewSpec): RainThumbRender {
  const saved = rainLyricsV1Settings(style);
  const wmThumb = Boolean(spec.patch?.wmShow);
  // the watermark styles' thumbnails draw the handle larger than the project does so it reads at
  // thumbnail size; the other thumbnails leave the watermark out
  const base: RainLyricsV1Settings = wmThumb ? { ...saved, pawShow: false, wmSize: Math.min(RAIN_LYRICS_V1_SPEC.wmSize.max, saved.wmSize * 1.8) } : { ...saved, wmShow: false, pawShow: false };
  const s = rainPreviewSettings(base, spec);
  const v3 = wmThumb && s.wmMode === 'v3';
  const thumbStyle: LyricStyleConfig = {
    ...style,
    rainLyricsV1: s,
    tiktokWm: v3 ? { ...(style.tiktokWm ?? {}), enabled: true, place: 'follow' as const } : { ...(style.tiktokWm ?? {}), enabled: false },
  } as LyricStyleConfig;
  let plan: RainPlan | null = null;
  return (ctx, w, h, nowMs) => {
    if (!plan) plan = rainPreviewPlan(RAIN_SAMPLE_LYRICS, base, spec);
    const t = rainSampleTime(nowMs);
    beginTikTokFrame();
    renderRainLyricsV1Frame({ ctx, width: w, height: h, timeSec: t, lyrics: RAIN_SAMPLE_LYRICS, style: thumbStyle, durationSec: RAIN_SAMPLE_LOOP_SEC, planOverride: plan });
    if (v3) drawTikTokWatermark(ctx, w, h, t, thumbStyle);
    beginTikTokFrame();
  };
}
