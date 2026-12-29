/**
 * ourplaylist v2 Style-panel thumbnails: one effect drawn by the real renderer on the looped sample
 * lyrics (op2Preview.ts), with the project's own palette, fonts and settings plus that effect's preview
 * patch (the watermarks left out). A pure function of the clock.
 */
import type { LyricStyleConfig } from '../types/studio';
import { renderOurplaylist2Frame } from './ourplaylist2Renderer';
import type { Ourplaylist2Settings } from './ourplaylist2Style';
import { OP2_SAMPLE_LYRICS, op2SampleTime, op2ThumbFocus, type Op2EffectId, type Op2PreviewSpec } from './op2Preview';

export type Op2ThumbRender = (ctx: CanvasRenderingContext2D, w: number, h: number, nowMs: number) => void;

export function op2ThumbRenderer(style: LyricStyleConfig, spec: Op2PreviewSpec, id?: Op2EffectId, lineSize = 100): Op2ThumbRender {
  // normal lines drawn larger than in the project so they read at thumbnail size
  const patch: Partial<Ourplaylist2Settings> = { lineSize: Math.min(250, lineSize * 1.7), ...(id ? op2ThumbFocus(id) : {}), ...spec.patch, wmShow: false, endFade: false };
  return (ctx, w, h, nowMs) => {
    renderOurplaylist2Frame({ ctx, width: w, height: h, timeSec: op2SampleTime(nowMs), lyrics: OP2_SAMPLE_LYRICS, style, durationSec: 999, settingsPatch: patch });
  };
}
