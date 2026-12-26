/**
 * rain lyrics v1 previews (2026-12-26): what an effect row's thumbnail and its "Preview" button show.
 *
 * A preview is a spec: force one effect on every line, and / or lay a few settings over the saved ones
 * (a big-word entry, a background swap mode, a watermark style). It is applied to a copy of the
 * settings at render time; the saved settings are never changed by it.
 */
import type { LyricLine } from '../types/studio';
import { planRain, type RainEffect, type RainLyricsV1Settings, type RainPlan, type RainSwapMode, type RainWmMode } from './rainLyricsV1Style';

export type RainEntryOpt = 'pop' | 'stretch' | 'scaleDown';

export interface RainPreviewSpec {
  /** Every line is drawn with this effect. */
  effect?: RainEffect;
  /** Settings laid over the saved ones while previewing. */
  patch?: Partial<RainLyricsV1Settings>;
}

export const RAIN_PREVIEW_SCOPE = 'rain-lyrics-v1';

/** The three big-word entries ("first word of a line") and the setting that switches each on. */
export const RAIN_ENTRY_KEY: Record<RainEntryOpt, 'popOn' | 'stretchOn' | 'scaleDownOn'> = { pop: 'popOn', stretch: 'stretchOn', scaleDown: 'scaleDownOn' };

/** Preview of one effect of the mix. */
export const rainEffectPreview = (e: RainEffect): RainPreviewSpec => ({ effect: e });

/** Preview of one big-word entry: big words, with only that entry switched on. */
export const rainEntryPreview = (en: RainEntryOpt): RainPreviewSpec => ({ effect: 'big', patch: { popOn: en === 'pop', stretchOn: en === 'stretch', scaleDownOn: en === 'scaleDown' } });

/** Preview of a background swap mode (thumbnail: on random words, which swap on every word / line). */
export const rainSwapPreview = (m: RainSwapMode, effect?: RainEffect): RainPreviewSpec => ({ effect, patch: { swapMode: m, flipWords: m === 'word' } });

/** Preview of a watermark style: shown on every line. */
export const rainWmPreview = (m: RainWmMode, effect?: RainEffect): RainPreviewSpec => ({ effect, patch: { wmShow: true, wmMode: m, wmEvery: 1 } });

/** Does a frame draw the running preview? Only the live player's own frames, never an export or a harness plan. */
export const rainPreviewApplies = (o: { livePreview?: boolean; exporting?: boolean; planOverride?: unknown }) => Boolean(o.livePreview && !o.exporting && !o.planOverride);

/** The settings a preview draws with: a new object, the saved one untouched. */
export function rainPreviewSettings(s: RainLyricsV1Settings, spec: RainPreviewSpec | null | undefined): RainLyricsV1Settings {
  if (!spec) return s;
  return { ...s, ...(spec.patch ?? {}), ...(spec.effect ? { only: spec.effect } : {}) };
}

/** The plan a preview draws: every line on the spec's effect (or picked as usual when it names none). */
export function rainPreviewPlan(lines: LyricLine[], s: RainLyricsV1Settings, spec: RainPreviewSpec | null | undefined): RainPlan {
  const ps = rainPreviewSettings(s, spec);
  if (!spec?.effect) return planRain(lines, ps);
  const n = Math.max(1, lines.reduce((a, l) => a + Math.max(1, Array.isArray(l.words) ? l.words.length : 1), 0));
  return planRain(lines, ps, new Array(n).fill(spec.effect));
}

/**
 * The thumbnails' sample: two short sung lines (three words each) and a short gap, looped. Fixed so
 * every thumbnail is a pure function of the clock.
 */
export const RAIN_SAMPLE_LOOP_SEC = 3.8;
const sampleLine = (id: string, words: string[], t0: number, step: number, end: number): LyricLine => ({
  id,
  text: words.join(' '),
  start: t0,
  end,
  words: words.map((text, i) => ({ text, start: t0 + i * step, end: t0 + (i + 1) * step })),
});
export const RAIN_SAMPLE_LYRICS: LyricLine[] = [sampleLine('rain-sample-1', ['you', 'know', 'me'], 0.1, 0.42, 1.7), sampleLine('rain-sample-2', ['hold', 'me', 'close'], 1.75, 0.42, 3.3)];

/** Thumbnail time for a clock reading (ms): loops the sample. */
export const rainSampleTime = (nowMs: number) => (((nowMs / 1000) % RAIN_SAMPLE_LOOP_SEC) + RAIN_SAMPLE_LOOP_SEC) % RAIN_SAMPLE_LOOP_SEC;
