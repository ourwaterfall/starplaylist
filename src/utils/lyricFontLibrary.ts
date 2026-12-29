/**
 * 2026-12-29 Lyric font library: six display faces the user asked for, selectable in Primo v2 and
 * ourplaylist v2 as the "Normal words font" and / or the "Big words font" (see
 * public/fonts/README-fonts.md for sources and licences).
 *
 *  - Bebas Neue (Dharma Type, SIL OFL 1.1) - the file already bundled for ourplaylist (OPB Bebas Neue).
 *  - Victory Striker Sans Demo (Ahweproject), Might + Breaking (Funtype Co.), Marathon + Biscora
 *    (Almairatype): free for PERSONAL use only (their read-me files sit beside them in public/fonts).
 *
 * All six are single-weight (400) caps-only display faces: they are always drawn at weight 400 (a
 * heavier canvas weight would make the browser fake a bold). Every frame (preview and export) waits for
 * their files through fontsForAnimationStyle (styleFontLoads.ts) -> document.fonts.load.
 */

export interface LyricLibFont {
  /** Stable id (ourplaylist v2 lineFont / bigFont value). */
  id: string;
  /** The name shown in pickers and saved as Primo v2's fontFamily (LyricFontFamily). */
  name: string;
  /** CSS family the @font-face (src/index.css) and the frame harnesses register it under. */
  family: string;
  /** File in public/fonts. */
  file: string;
  foundry: string;
  licence: 'SIL OFL 1.1' | 'Free for personal use';
  /** Cap height per em (OS/2), until the real glyphs are measured. */
  capEm: number;
}

export const LYRIC_LIB_FONTS: readonly LyricLibFont[] = [
  { id: 'bebas-neue', name: 'Bebas Neue', family: 'OPB Bebas Neue', file: 'BebasNeue-Regular.woff2', foundry: 'Dharma Type', licence: 'SIL OFL 1.1', capEm: 0.7 },
  { id: 'victory-striker', name: 'Victory Striker Sans', family: 'Victory Striker Sans', file: 'VictoryStrikerSansDemo.woff2', foundry: 'Ahweproject', licence: 'Free for personal use', capEm: 0.7 },
  { id: 'might', name: 'Might', family: 'Might', file: 'Might-Regular.woff2', foundry: 'Funtype Co.', licence: 'Free for personal use', capEm: 0.68 },
  { id: 'breaking', name: 'Breaking', family: 'Breaking', file: 'Breaking-Regular.woff2', foundry: 'Funtype Co.', licence: 'Free for personal use', capEm: 0.68 },
  { id: 'marathon', name: 'Marathon', family: 'Marathon', file: 'Marathon-Regular.woff2', foundry: 'Almairatype', licence: 'Free for personal use', capEm: 0.68 },
  { id: 'biscora', name: 'Biscora', family: 'Biscora', file: 'Biscora-Regular.woff2', foundry: 'Almairatype', licence: 'Free for personal use', capEm: 0.68 },
];

/** The weight every library face is drawn at (single-weight files). */
export const LYRIC_LIB_WEIGHT = 400;

const FALLBACK = '"OPB Bebas Neue", "League Gothic", Impact, "Arial Narrow", sans-serif';

export const libFontById = (id: unknown): LyricLibFont | null => (typeof id === 'string' ? LYRIC_LIB_FONTS.find((f) => f.id === id) ?? null : null);
export const libFontByName = (name: unknown): LyricLibFont | null => (typeof name === 'string' ? LYRIC_LIB_FONTS.find((f) => f.name === name) ?? null : null);

/** Canvas font-family stack of a library face. */
export function libFontStack(f: LyricLibFont): string {
  return f.family === 'OPB Bebas Neue' ? FALLBACK : `"${f.family}", ${FALLBACK}`;
}

/** The canvas font string document.fonts.load needs for it. */
export function libFontLoad(f: LyricLibFont): string {
  return `${LYRIC_LIB_WEIGHT} 96px "${f.family}"`;
}
