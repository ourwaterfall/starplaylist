/**
 * Primo v2 (kinetic-flip) "Big word font" (2026-12-29: "add these fonts for the big words on ... primo
 * v2"). The huge uppercase punch words draw in the style's own font ('line', the default: Coolvetica,
 * exactly as before) or in one of the bundled big-word faces (OP_BIG_FONTS, which includes the display
 * faces the user asked for) or an uploaded font ("user:<family>"). Saved as style.bigWordFont.
 *
 * A chosen face is drawn with the same CAP HEIGHT as the style font at the same Big words size, so a
 * condensed face's words come out narrower (they fit long words without shrinking); a word that would
 * still be wider than 92 % of the frame is shrunk to fit (the style font keeps its own uniform size,
 * unchanged). Pure apart from canvas measuring; the renderer and the Closing bars boxes share it.
 */
import type { LyricStyleConfig } from '../types/studio';
import { OP_BIG_FONT_USER, opBigFontById, opBigFontLoads, sanitizeBigFont } from './ourplaylistShared';

export const PRIMO_BIG_FONT_LINE = 'line';
/** Cap height per em the style font's big words are sized for (Coolvetica / its Onest fallback). */
export const PRIMO_LINE_CAP_EM = 0.72;
/** A chosen face's big word is kept within this share of the frame width. */
export const PRIMO_BIG_FIT_W = 0.92;

const FALLBACK = '"OPB Bebas Neue", "League Gothic", Impact, "Arial Narrow", sans-serif';

/** The saved choice, validated ('line' when unset or unknown). */
export function primoV2BigFontId(style: Pick<LyricStyleConfig, 'bigWordFont'> | null | undefined): string {
  return sanitizeBigFont(style?.bigWordFont, PRIMO_BIG_FONT_LINE, [PRIMO_BIG_FONT_LINE]);
}

export interface PrimoBigFace {
  /** True when the style font is used (the pre-2026-12-29 look, byte-identical). */
  line: boolean;
  weight: number;
  stack: string;
  /** Multiplier on the uniform big-word px so the capitals are as tall as the style font's. */
  pxMul: number;
}

/** The big-word face for this style; `verse` is the style font the renderer already resolved. */
export function primoV2BigFace(style: Pick<LyricStyleConfig, 'bigWordFont'>, verse: { fontWeight: number; fontStack: string }): PrimoBigFace {
  const id = primoV2BigFontId(style);
  if (id === PRIMO_BIG_FONT_LINE) return { line: true, weight: verse.fontWeight, stack: verse.fontStack, pxMul: 1 };
  if (id.startsWith(OP_BIG_FONT_USER)) {
    const fam = id.slice(OP_BIG_FONT_USER.length).replace(/"/g, '');
    return { line: false, weight: 400, stack: `"${fam}", ${FALLBACK}`, pxMul: 1 };
  }
  const f = opBigFontById(id)!;
  return { line: false, weight: f.weight, stack: `"${f.family}", ${FALLBACK}`, pxMul: PRIMO_LINE_CAP_EM / f.capEm };
}

/**
 * The px a big word draws at: the uniform px (x the face's cap match), shrunk when the word's ink at
 * that px (`inkWAt(px)`) is wider than 92 % of the frame. The style font is never refitted.
 */
export function primoV2BigWordPx(face: PrimoBigFace, uniformPx: number, width: number, inkWAt: (px: number) => number): number {
  if (face.line) return uniformPx;
  let px = Math.max(12, Math.round(uniformPx * face.pxMul));
  const w = inkWAt(px);
  const maxW = width * PRIMO_BIG_FIT_W;
  if (w > maxW) px = Math.max(12, Math.floor(px * (maxW / w)));
  return px;
}

/** Canvas font loads Primo v2 needs for its big-word face (empty for the style font). */
export function primoV2BigFontLoads(style: Partial<LyricStyleConfig> | null | undefined): string[] {
  if ((style?.animationStyle || 'kinetic-flip') !== 'kinetic-flip') return [];
  const id = primoV2BigFontId(style as LyricStyleConfig);
  return id === PRIMO_BIG_FONT_LINE ? [] : opBigFontLoads(id);
}
