/**
 * typography v1-v5: one entry point for the canvas renderer (preview, export, library previews,
 * frame harnesses). Resolves the style's module, its normalised settings and palette, prepares the
 * display lyrics (profanity masked, words flattened) and calls the module's draw function.
 * Builders never need to touch this file.
 */
import type { LyricLine, LyricStyleConfig } from '../../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from '../profanity';
import { comboColors, flattenWords, resetTextCache, type TypoWord, type TypographyFrame } from './shared';
import { typographyModule } from './typographyStyle';

export interface TypographyRenderInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Lyric clock (timing offset applied). */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
  backdropVideo?: HTMLVideoElement | null;
  backdropImage?: HTMLImageElement | HTMLCanvasElement | null;
}

// Text is rasterised into an atlas once per (font, text): when a web font finishes loading after a
// fallback raster was made, drop the cache so the real face is used.
let fontHook = false;
function hookFonts() {
  if (fontHook) return;
  fontHook = true;
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
  fonts?.addEventListener?.('loadingdone', () => resetTextCache());
}

let lyricCache: { src: LyricLine[]; censor: boolean; lines: LyricLine[]; words: TypoWord[] } | null = null;
function displayLyrics(src: LyricLine[], censor: boolean): { lines: LyricLine[]; words: TypoWord[] } {
  if (lyricCache && lyricCache.src === src && lyricCache.censor === censor) return lyricCache;
  const lines = censor
    ? src.map((l) => {
        const words = l.words.map((w) => (shouldBlurLyricWord(w.text, true) ? { ...w, text: maskCurseWord(w.text) } : w));
        return { ...l, words, text: words.map((w) => w.text).join(' ') };
      })
    : src;
  lyricCache = { src, censor, lines, words: flattenWords(lines) };
  return lyricCache;
}

/** Draw one typography frame. Returns false when the style is not a typography style. */
export function renderTypographyFrame(o: TypographyRenderInput): boolean {
  const mod = typographyModule(o.style.animationStyle);
  if (!mod) return false;
  hookFonts();
  const style = o.style;
  const settings = mod.settings(style);
  const { lines, words } = displayLyrics(Array.isArray(o.lyrics) ? o.lyrics : [], style.blurProfanity !== false);
  const frame: TypographyFrame<typeof settings> = {
    ctx: o.ctx,
    width: o.width,
    height: o.height,
    timeSec: Math.max(0, o.timeSec),
    durationSec: o.durationSec,
    lyrics: lines,
    words,
    settings,
    seed: settings.seed,
    colors: comboColors(mod.combos, settings.combo),
    style,
    exporting: Boolean(o.exporting),
    backdrop: (o.backdropVideo ?? o.backdropImage ?? null) as CanvasImageSource | null,
  };
  o.ctx.save();
  try {
    mod.draw(frame);
  } finally {
    o.ctx.restore();
  }
  return true;
}
