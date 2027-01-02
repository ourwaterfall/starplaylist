/**
 * ourplaylist v2 Style-panel previews (2026-12-26): what an effect row's thumbnail and its "Preview in
 * the player" button show. A preview is a patch of settings laid over the saved ones (the effect on,
 * on every line / word) at render time; the saved settings are never changed by it, and the export
 * never reads it (op2PreviewApplies).
 */
import type { LyricLine } from '../types/studio';
import type { Ourplaylist2Settings } from './ourplaylist2Style';
import { op2TextFxPreviewPatch } from './op2TextFx';
import { applyTextShadowPreset } from './textShadow';
import { wordFxPreview } from './wordFx';

export const OP2_PREVIEW_SCOPE = 'ourplaylist-v2';

export interface Op2PreviewSpec {
  patch: Partial<Ourplaylist2Settings>;
}

/** The effect rows of the Style panel (also the preview keys). */
export type Op2EffectId =
  | 'sweep'
  | 'spacing'
  | 'font'
  | 'fade'
  | 'ghost'
  | 'iris'
  | 'zoom'
  | 'band'
  | 'big'
  | 'script'
  | 'extend'
  | 'pop'
  | 'sizeAlt'
  | 'liq2'
  | 'stretch'
  | 'fill'
  | 'strobe'
  | 'shadow'
  | 'starBorder'
  | 'electric'
  | 'fire'
  | 'electricBorder'
  | 'fluidGlass'
  | 'lightning'
  | 'metallic'
  | 'movingLine'
  | 'explode'
  | 'vbars'
  | 'deco'
  | 'symbol';

/** The patch that shows one effect (on, and on every line / word where it has an "every N"). */
export function op2EffectPreview(id: Op2EffectId, s: Ourplaylist2Settings): Op2PreviewSpec {
  switch (id) {
    case 'sweep':
    case 'spacing':
    case 'fade':
    case 'ghost':
    case 'iris':
    case 'zoom':
    case 'band':
      return { patch: op2TextFxPreviewPatch(id) };
    case 'font': {
      // the Font changer preview shows the selected faces in turn, or the two alternating faces when
      // 'Alternate two faces' is picked (so the preview matches what the export will draw)
      const patch = op2TextFxPreviewPatch('font');
      return { patch: s.fontRandPick === 'alternate' ? { ...patch, fontRandPick: 'alternate' } : patch };
    }
    case 'big':
      return { patch: { bigRule: s.bigRule === 'none' ? 'alternate' : s.bigRule } };
    case 'script':
      return { patch: { scriptOn: true, scriptLines: 'all', scriptWords: 'all', bigRule: s.bigRule === 'none' ? 'alternate' : s.bigRule } };
    case 'extend':
      return { patch: { extendOn: true, extendMinSec: 0.6, extendRatio: 1 } };
    case 'pop':
      return { patch: { popOn: true, popTarget: 'all' } };
    case 'liq2':
      return { patch: { liq2On: true, liq2Target: 'both' } };
    case 'stretch':
      return { patch: { stretchOn: true, stretchBig: true, stretchIntensity: Math.max(60, s.stretchIntensity), stretchFrames: Math.max(3, s.stretchFrames) } };
    case 'fill':
      return { patch: { fillOn: true, reveal: 'syllable' } };
    case 'strobe':
      return { patch: { blackOn: true, blackWhere: 'both' } };
    case 'shadow':
      return { patch: s.textShadow.preset === 'none' ? { textShadow: applyTextShadowPreset({ ...s.textShadow, lyrics: true }, 'soft') } : {} };
    case 'starBorder':
      return { patch: { starBorder: { ...s.starBorder, on: true, targets: s.starBorder.targets.length ? s.starBorder.targets : ['text'] } } };
    case 'electric':
      return { patch: { electric: { ...s.electric, on: true, targets: s.electric.targets.length ? s.electric.targets : ['text'] } } };
    case 'fire':
      return { patch: { fire: { ...s.fire, on: true, targets: s.fire.targets.length ? s.fire.targets : ['text'] } } };
    case 'electricBorder':
      return { patch: { electricBorder: { ...s.electricBorder, on: true, targets: s.electricBorder.targets.length ? s.electricBorder.targets : ['text'] } } };
    case 'fluidGlass':
      return { patch: { fluidGlass: { ...s.fluidGlass, on: true, targets: s.fluidGlass.targets.length ? s.fluidGlass.targets : ['text'] } } };
    case 'lightning':
      return { patch: { lightning: { ...s.lightning, on: true, targets: s.lightning.targets.length ? s.lightning.targets : ['text'] } } };
    case 'metallic':
      return { patch: { metallic: { ...s.metallic, on: true, targets: s.metallic.targets.length ? s.metallic.targets : ['text'] } } };
    case 'movingLine':
      // a pass every 2 s so the few preview seconds always show one
      return { patch: { movingLine: { ...s.movingLine, on: true, timing: 'interval', every: Math.min(s.movingLine.every, 2.6), speed: Math.max(s.movingLine.speed, 1.1) } } };
    case 'sizeAlt':
      return { patch: { sizeAlt: { ...s.sizeAlt, on: true } } };
    case 'explode':
      return { patch: { wordFx: wordFxPreview(s.wordFx, 'explode') } };
    case 'vbars':
      return { patch: { wordFx: wordFxPreview(s.wordFx, 'bars') } };
    // 2026-12-30: a symbol preview always shows the symbols - with 'Hide symbols while these effects
    // are on' the row's own thumbnail and "Preview in the player" drew nothing (the user: "the side
    // corner and bottoms symbols don't work at all")
    case 'deco':
      return { patch: { decoOn: true, wordFx: { ...s.wordFx, hideSymbols: false } } };
    case 'symbol':
      return { patch: { symbol: true, wordFx: { ...s.wordFx, hideSymbols: false } } };
  }
}

/**
 * What a row's thumbnail shows of the sample: big-word effects only big words, normal-line effects
 * only normal lines (bigger than in the project, so they read at thumbnail size), the rest both.
 */
export function op2ThumbFocus(id: Op2EffectId): Partial<Ourplaylist2Settings> {
  switch (id) {
    // v21: the Line sweep thumbnail shows the inside glow on big words (it reads at thumbnail size)
    case 'sweep':
    case 'spacing':
    case 'font':
    case 'script':
    case 'fill':
    case 'extend':
      return { bigRule: 'all' };
    case 'fade':
    case 'ghost':
    case 'band':
    case 'stretch':
    case 'explode':
      return { bigRule: 'none' };
    // v23: the zoom burst is a big-word effect
    case 'zoom':
      return { bigRule: 'all' };
    default:
      return {};
  }
}

/** Does a frame draw the running preview? Only the live player's own frames, never an export. */
export const op2PreviewApplies = (o: { livePreview?: boolean; exporting?: boolean }) => Boolean(o.livePreview && !o.exporting);

export function op2PreviewSettings(s: Ourplaylist2Settings, spec: Op2PreviewSpec | null | undefined): Ourplaylist2Settings {
  if (!spec) return s;
  return { ...s, ...spec.patch };
}

/**
 * The thumbnails' sample: a normal line, then a big screen with a short and a held word, looped.
 * Fixed, so every thumbnail is a pure function of the clock.
 */
export const OP2_SAMPLE_LOOP_SEC = 4.2;
const sampleLine = (id: string, words: Array<[string, number, number]>, end: number): LyricLine => ({
  id,
  text: words.map((w) => w[0]).join(' '),
  start: words[0][1],
  end,
  words: words.map(([text, start, e]) => ({ text, start, end: e })),
});
export const OP2_SAMPLE_LYRICS: LyricLine[] = [
  sampleLine('op2-sample-1', [['you', 0.1, 0.42], ['know', 0.42, 0.74], ['me', 0.74, 1.1]], 1.95),
  sampleLine('op2-sample-2', [['so', 2.0, 2.45], ['good', 2.45, 4.0]], 4.05),
];
export const op2SampleTime = (nowMs: number) => (((nowMs / 1000) % OP2_SAMPLE_LOOP_SEC) + OP2_SAMPLE_LOOP_SEC) % OP2_SAMPLE_LOOP_SEC;
