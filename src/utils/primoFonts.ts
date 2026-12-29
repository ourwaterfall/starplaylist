/**
 * 2026-12-29 Primo v2 Normal words font + Big words font (the user: "add two separate font pickers:
 * Normal words font and Big words font; big words font defaults to the same as normal").
 *
 *  - Normal words font = the style's existing single font setting (fontFamily, or an uploaded font in
 *    customFontFamily), so every saved project keeps its look with no migration step.
 *  - Big words font = style.bigWordFont: missing / 'same' (the default, and what every old save reads
 *    as) = the Normal words font exactly as before; a LyricFontFamily name (the bundled list incl. the
 *    lyric font library); or 'custom:<uploaded family>'.
 * The verse rows draw in the normal face, the big-word screens (and the size alternator's big-word
 * layer, the Closing bars' boxes round them) in the big face.
 */
import type { LyricStyleConfig } from '../types/studio';
import { classicFontWeight, formatCanvasFontStack } from './fonts';
import { libFontByName, libFontLoad } from './lyricFontLibrary';

export interface PrimoFace {
  /** Family key (cache keys). */
  fontFamily: string;
  fontWeight: number;
  fontStack: string;
}

export const PRIMO_BIG_FONT_SAME = 'same';
export const PRIMO_BIG_FONT_CUSTOM = 'custom:';

/** The Normal words face (verse rows), as Primo v2 always drew it. */
export function primoNormalFace(style: Pick<LyricStyleConfig, 'fontFamily' | 'fontWeight' | 'customFontFamily'>): PrimoFace {
  const fontFamily = style.fontFamily || 'Coolvetica';
  return { fontFamily, fontWeight: classicFontWeight(fontFamily, style.fontWeight), fontStack: formatCanvasFontStack(fontFamily, style.customFontFamily) };
}

/** A saved Big words font choice, normalised ('same' when missing / unknown). */
export function primoBigFontChoice(v: unknown): string {
  if (typeof v !== 'string' || !v || v === PRIMO_BIG_FONT_SAME) return PRIMO_BIG_FONT_SAME;
  if (v.startsWith(PRIMO_BIG_FONT_CUSTOM)) {
    const fam = v.slice(PRIMO_BIG_FONT_CUSTOM.length).replace(/"/g, '').trim().slice(0, 80);
    return fam ? PRIMO_BIG_FONT_CUSTOM + fam : PRIMO_BIG_FONT_SAME;
  }
  return v.length <= 80 ? v : PRIMO_BIG_FONT_SAME;
}

/** The Big words face (big-word screens). */
export function primoBigFace(style: Pick<LyricStyleConfig, 'fontFamily' | 'fontWeight' | 'customFontFamily' | 'bigWordFont'>): PrimoFace {
  const c = primoBigFontChoice(style.bigWordFont);
  if (c === PRIMO_BIG_FONT_SAME) return primoNormalFace(style);
  if (c.startsWith(PRIMO_BIG_FONT_CUSTOM)) {
    const fam = c.slice(PRIMO_BIG_FONT_CUSTOM.length);
    return { fontFamily: c, fontWeight: 400, fontStack: formatCanvasFontStack('Coolvetica', fam) };
  }
  return { fontFamily: c, fontWeight: classicFontWeight(c, style.fontWeight), fontStack: formatCanvasFontStack(c) };
}

/** Font loads Primo v1 / v2 / Narrow Box need for their chosen library faces (preview and export). */
export function primoFontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'fontFamily' | 'bigWordFont'>): string[] {
  const out: string[] = [];
  const n = libFontByName(style.fontFamily);
  if (n) out.push(libFontLoad(n));
  if (style.animationStyle === 'kinetic-flip') {
    const c = primoBigFontChoice(style.bigWordFont);
    const b = libFontByName(c);
    if (b) out.push(libFontLoad(b));
    else if (c.startsWith(PRIMO_BIG_FONT_CUSTOM)) out.push(`400 96px "${c.slice(PRIMO_BIG_FONT_CUSTOM.length)}"`);
  }
  return out;
}

/**
 * 2026-12-29 Verse-row tracking (the user: the new fonts' letters spread out, "S   A   Y"): the lyric
 * library faces set at their own spacing (advances + kerning, tracking 0); the classic faces keep the
 * slight -0.02 em they always had.
 */
export function primoVerseTracking(fontFamily: string | undefined): string {
  return libFontByName(fontFamily || 'Coolvetica') ? '0px' : '-0.02em';
}
