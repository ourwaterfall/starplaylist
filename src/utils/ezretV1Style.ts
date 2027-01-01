/**
 * ezret v1: the look of the "@erzel.lyrics" edit clips.
 *
 *  - a thin italic serif line (Instrument Serif Italic, the reference face) typing in word by word
 *    and syllable by syllable ("Baby, there's no o" -> "... other"), each piece landing with a short
 *    horizontal smear; a small "@handle" watermark under a finished line that holds;
 *  - one giant, ultra-condensed, horizontally squeezed word at a time (Oswald Bold, the reference
 *    face) filling the frame: slammed whole with a smear, built up part by part ("PA" -> "PAPA"),
 *    or a long word outlined with the syllable being sung filled in solid ("SUPERSTAR",
 *    "PAPARAZZI");
 *  - every piece (syllable, word, slam) cuts the background between the light and the dark colour
 *    of a two-colour pair; the cut is a 2-frame cross-dissolve;
 *  - the flat background flickers a few percent frame to frame (a soft value noise), the text
 *    weaves a few pixels, the light background has a faint white glow around the big black letters,
 *    and the last word fades out to black.
 *
 * Measurements come from the reference clip (1280x720, 30 fps): the serif em is 0.0917 H on the
 * baseline at 0.5222 H, the giant cap height 0.675 H squeezed to 0.59 of its natural width centred
 * at 0.511 H (a word whose squeezed width would pass 0.905 W is fitted to 0.905 W at cap 0.51 H
 * centred at 0.495 H), the outline 0.007 H, the watermark 0.0236 H with 0.15 em tracking dropped
 * 0.039 H under the line.
 *
 * Everything in this file is pure (no DOM, no canvas): settings, colour pairs, fonts, the syllable
 * chunker, the plan (states, cuts, timings) and the small motion curves. ezretV1Renderer.ts draws it.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { SHARED_FONTS } from './fontCatalogue';
import { estimateSyllables } from './syncCore';
import { syllableSteps, syllableTimingKey } from './syllableTiming';
import type { GapSymbolPlace } from './beatInvert';

export const EZRET_V1_VERSION = 1;

// ---- colours -------------------------------------------------------------------------------------------

export interface EzretCombo {
  id: string;
  label: string;
  /** Background on the light screen / the dark screen. */
  light: string;
  dark: string;
  /** Ink (text) on the light screen / on the dark screen. */
  inkLight: string;
  inkDark: string;
}

/**
 * Two-colour pairs: the light screen (a soft paper tone with deep ink) and the dark screen (the ink
 * tone as the background with the paper tone as the ink). All are low-chroma, smooth, tonal pairs so
 * the flip never strobes; the first is the reference clip's neutral grey / black.
 */
export const EZRET_COMBOS: EzretCombo[] = [
  { id: 'reference', label: 'Reference grey', light: '#F3F3F3', dark: '#000000', inkLight: '#050505', inkDark: '#F4F4F4' },
  { id: 'cream-ink', label: 'Cream & ink', light: '#F2EADF', dark: '#1B1611', inkLight: '#1B1611', inkDark: '#F2EADF' },
  { id: 'navy-mist', label: 'Navy & mist', light: '#E4EDF8', dark: '#0B1B2E', inkLight: '#0B1B2E', inkDark: '#E4EDF8' },
  { id: 'espresso-sand', label: 'Espresso & sand', light: '#EEE2D1', dark: '#261811', inkLight: '#261811', inkDark: '#EEE2D1' },
  { id: 'oxblood-blush', label: 'Oxblood & blush', light: '#F4E3DF', dark: '#3B0E15', inkLight: '#3B0E15', inkDark: '#F4E3DF' },
  { id: 'forest-sage', label: 'Forest & sage', light: '#E3EADD', dark: '#122415', inkLight: '#122415', inkDark: '#E3EADD' },
  { id: 'plum-lilac', label: 'Plum & lilac', light: '#ECE2F1', dark: '#26132E', inkLight: '#26132E', inkDark: '#ECE2F1' },
  { id: 'teal-ice', label: 'Teal & ice', light: '#DCEDED', dark: '#08282B', inkLight: '#08282B', inkDark: '#DCEDED' },
  { id: 'cobalt-frost', label: 'Cobalt & frost', light: '#E1E8F6', dark: '#0F2257', inkLight: '#0F2257', inkDark: '#E1E8F6' },
  { id: 'charcoal-bone', label: 'Charcoal & bone', light: '#E6E2DE', dark: '#1A1A1C', inkLight: '#1A1A1C', inkDark: '#E6E2DE' },
  { id: 'rose-ink', label: 'Dusty rose & ink', light: '#F1DDDB', dark: '#2F1D25', inkLight: '#2F1D25', inkDark: '#F1DDDB' },
  { id: 'gold-espresso', label: 'Gold & espresso', light: '#F3E9D4', dark: '#1B1509', inkLight: '#1B1509', inkDark: '#F3E9D4' },
  { id: 'sky-deep', label: 'Sky & deep blue', light: '#DBE9F2', dark: '#0C202E', inkLight: '#0C202E', inkDark: '#DBE9F2' },
  { id: 'mocha-latte', label: 'Mocha & latte', light: '#E7DBD0', dark: '#231711', inkLight: '#231711', inkDark: '#E7DBD0' },
  { id: 'olive-linen', label: 'Olive & linen', light: '#E8E7D4', dark: '#1D1F10', inkLight: '#1D1F10', inkDark: '#E8E7D4' },
  { id: 'crimson-ivory', label: 'Crimson & ivory', light: '#F3E1DA', dark: '#4A0D13', inkLight: '#5A1116', inkDark: '#F6E7E1' },
  { id: 'sand-ink', label: 'Sand & ink', light: '#E9DCC7', dark: '#171310', inkLight: '#171310', inkDark: '#E9DCC7' },
  { id: 'lavender-slate', label: 'Lavender & slate', light: '#E6E2F2', dark: '#1E1B33', inkLight: '#1E1B33', inkDark: '#E6E2F2' },
  { id: 'emerald-cream', label: 'Emerald & cream', light: '#E2EFE4', dark: '#0A2B1B', inkLight: '#0A2B1B', inkDark: '#E2EFE4' },
  { id: 'midnight-butter', label: 'Midnight & butter', light: '#F4EBC9', dark: '#101B33', inkLight: '#101B33', inkDark: '#F4EBC9' },
];

// ---- fonts ---------------------------------------------------------------------------------------------

export interface EzretLineFont {
  id: string;
  label: string;
  family: string;
  weight: number;
  load: string;
}

export interface EzretBigFont {
  id: string;
  label: string;
  family: string;
  weight: number;
  /** Horizontal squeeze that gives the reference letter width (1 = natural width). */
  squeeze: number;
  load: string;
}

/** Serif italic faces for the typed line. All bundled (SIL OFL); the italic files are their own family. */
export const EZRET_LINE_FONTS: readonly EzretLineFont[] = [
  { id: 'instrument', label: 'Instrument Serif Italic (reference)', family: '"Ezret Serif", "Instrument Serif", Georgia, serif', weight: 400, load: '400 96px "Ezret Serif"' },
  { id: 'playfair', label: 'Playfair Display Italic', family: '"Op2 Playfair Italic", "Ezret Serif", Georgia, serif', weight: 500, load: '500 96px "Op2 Playfair Italic"' },
  { id: 'cormorant', label: 'Cormorant Garamond Italic', family: '"Op2 Cormorant Italic", "Ezret Serif", Georgia, serif', weight: 500, load: '500 96px "Op2 Cormorant Italic"' },
  { id: 'bodoni', label: 'Bodoni Moda Italic', family: '"Ezret Bodoni", "Ezret Serif", Georgia, serif', weight: 500, load: '500 96px "Ezret Bodoni"' },
  { id: 'dmserif', label: 'DM Serif Display Italic', family: '"Ezret DM Serif", "Ezret Serif", Georgia, serif', weight: 400, load: '400 96px "Ezret DM Serif"' },
  { id: 'crimson', label: 'Crimson Pro Italic', family: '"Ezret Crimson", "Ezret Serif", Georgia, serif', weight: 500, load: '500 96px "Ezret Crimson"' },
  { id: 'garamond', label: 'EB Garamond Italic', family: '"Ezret Garamond", "Ezret Serif", Georgia, serif', weight: 500, load: '500 96px "Ezret Garamond"' },
  { id: 'fraunces', label: 'Fraunces Italic', family: '"Ezret Fraunces", "Ezret Serif", Georgia, serif', weight: 600, load: '600 96px "Ezret Fraunces"' },
  { id: 'cardo', label: 'Cardo Italic', family: '"Ezret Cardo", "Ezret Serif", Georgia, serif', weight: 400, load: '400 96px "Ezret Cardo"' },
  // 2026-12-31 the one shared font list (fontCatalogue.ts, Primo v2's 19 faces): every style offers it
  ...SHARED_FONTS.filter((f) => !['playfair', 'fraunces'].includes(f.id)).map((f) => ({ id: f.id, label: f.label, family: f.stack, weight: f.weight, load: f.load })),
];

/** Giant condensed capital faces. All bundled (SIL OFL); squeeze tuned so each reads like the reference. */
export const EZRET_BIG_FONTS: readonly EzretBigFont[] = [
  { id: 'oswald', label: 'Oswald Bold (reference)', family: '"OPB Oswald", "Arial Narrow", Impact, sans-serif', weight: 700, squeeze: 0.59, load: '700 96px "OPB Oswald"' },
  { id: 'anton', label: 'Anton', family: '"Op2 Big", "Arial Narrow", Impact, sans-serif', weight: 400, squeeze: 0.64, load: '400 96px "Op2 Big"' },
  { id: 'bebas', label: 'Bebas Neue', family: '"OPB Bebas Neue", "Arial Narrow", Impact, sans-serif', weight: 400, squeeze: 0.6, load: '400 96px "OPB Bebas Neue"' },
  { id: 'bigshoulders', label: 'Big Shoulders', family: '"OPB Big Shoulders", "Arial Narrow", Impact, sans-serif', weight: 900, squeeze: 0.72, load: '900 96px "OPB Big Shoulders"' },
  { id: 'league', label: 'League Gothic', family: '"League Gothic", "Arial Narrow", Impact, sans-serif', weight: 400, squeeze: 0.5, load: '400 96px "League Gothic"' },
  { id: 'teko', label: 'Teko', family: '"OPB Teko", "Arial Narrow", Impact, sans-serif', weight: 700, squeeze: 0.58, load: '700 96px "OPB Teko"' },
  { id: 'archivo', label: 'Archivo Black', family: '"OPB Archivo Black", "Arial Narrow", Impact, sans-serif', weight: 400, squeeze: 0.62, load: '400 96px "OPB Archivo Black"' },
  { id: 'sixcaps', label: 'Six Caps', family: '"OPB Six Caps", "Arial Narrow", Impact, sans-serif', weight: 400, squeeze: 0.9, load: '400 96px "OPB Six Caps"' },
  // 2026-12-31 the one shared font list (fontCatalogue.ts): the style's own Oswald Bold stays the reference / default
  ...SHARED_FONTS.filter((f) => f.id !== 'oswald').map((f) => ({ id: f.id, label: f.label, family: f.stack, weight: f.weight, squeeze: f.squeeze, load: f.load })),
];

const LINE_FONT_IDS = EZRET_LINE_FONTS.map((f) => f.id) as readonly string[];
const BIG_FONT_IDS = EZRET_BIG_FONTS.map((f) => f.id) as readonly string[];
/** Squeeze of an uploaded giant-word face (100 % letter width = this). */
export const EZRET_CUSTOM_BIG_SQUEEZE = 0.6;
/** Watermark face: a small neutral grotesk (Onest, already bundled). */
export const EZRET_WM_FAMILY = '"Onest", "Cadence Arial", Arial, sans-serif';
export const EZRET_WM_LOAD = '500 48px "Onest"';

export interface EzretFace {
  family: string;
  weight: number;
  squeeze: number;
  /** Cap height / em (the measured value replaces this once the face is drawn). */
  cap: number;
}

const customFamily = (id: string, fallback: string) => `"${id.slice(7).replace(/"/g, '')}", ${fallback}`;

export function ezretLineFace(id: string): EzretFace {
  if (id.startsWith('custom:')) return { family: customFamily(id, '"Ezret Serif", Georgia, serif'), weight: 400, squeeze: 1, cap: 0.7 };
  const f = EZRET_LINE_FONTS.find((x) => x.id === id) ?? EZRET_LINE_FONTS[0];
  return { family: f.family, weight: f.weight, squeeze: 1, cap: 0.72 };
}

export function ezretBigFace(id: string): EzretFace {
  if (id.startsWith('custom:')) return { family: customFamily(id, '"OPB Oswald", Impact, sans-serif'), weight: 400, squeeze: EZRET_CUSTOM_BIG_SQUEEZE, cap: 0.72 };
  const f = EZRET_BIG_FONTS.find((x) => x.id === id) ?? EZRET_BIG_FONTS[0];
  return { family: f.family, weight: f.weight, squeeze: f.squeeze, cap: 0.72 };
}

// ---- settings ------------------------------------------------------------------------------------------

export type EzretLineCase = 'asis' | 'lower';
export type EzretWmSide = 'left' | 'right' | 'auto';
/** How the colour flips (the light / dark swap): a short cross-dissolve, or a hard cut. */
export type EzretCutMode = 'smooth' | 'instant';
export type EzretNumKey = keyof typeof EZRET_V1_SPEC;

export interface EzretV1Settings {
  v: number;
  /** Colour pair id ('custom' = the four colours below). */
  combo: string;
  light: string;
  inkLight: string;
  dark: string;
  inkDark: string;
  /** Swap the pair on every piece (syllable / word / slam). */
  flip: boolean;
  /** First piece on the light screen. */
  startLight: boolean;
  /** How often each kind of piece is used (0 = off): typed serif line, outlined fill-in, giant slam. */
  wType: number;
  wFill: number;
  wSlam: number;
  /** A single word in pieces builds up cumulatively ("PA" -> "PAPA"). */
  grow: boolean;
  lineFont: string;
  bigFont: string;
  lineCase: EzretLineCase;
  /** Serif line size, % of the reference (100 = em 0.0917 H). */
  smallSize: number;
  /** Giant word height, % of the reference (100 = cap 0.675 H). */
  bigSize: number;
  /** Giant letter width, % of the face's reference squeeze. */
  bigWidth: number;
  /** Outline thickness, % of the reference (100 = 0.007 H). */
  outlineWidth: number;
  /** Height of the text on screen, % (100 = reference). */
  textY: number;
  /** Extra space between serif words, in % of an em. */
  wordSpacing: number;
  /** Landing vertical stretch of a filled syllable, % (100 = 1.9x at the first frame). */
  stretch: number;
  /** Landing smear / blur amount, %. */
  blur: number;
  /** How the colour flips: 'smooth' = short cross-dissolve, 'instant' = hard cut. */
  cutMode: EzretCutMode;
  /** Cross-dissolve time of a colour cut (s). */
  transDur: number;
  /** White halo around the ink on the light screen, %. */
  halo: number;
  /** Background brightness flicker, % (9 = the reference's 9 % frame to frame). */
  flicker: number;
  /** Camera weave amount, %. */
  weave: number;
  /** Fade of the last word to black (s; 0 = hold). */
  endFade: number;
  wmShow: boolean;
  wmText: string;
  wmSide: EzretWmSide;
  wmSize: number;
  /** A line holds at least this long after its last piece to get the watermark (s). */
  wmHold: number;
  /** Most words of one typed line. */
  maxWords: number;
  seed: number;
}

export const EZRET_V1_DEFAULTS: EzretV1Settings = {
  v: EZRET_V1_VERSION,
  combo: 'reference',
  light: '#F3F3F3',
  inkLight: '#050505',
  dark: '#000000',
  inkDark: '#F4F4F4',
  flip: true,
  startLight: true,
  wType: 100,
  wFill: 100,
  wSlam: 100,
  grow: true,
  lineFont: 'instrument',
  bigFont: 'oswald',
  lineCase: 'asis',
  smallSize: 100,
  bigSize: 100,
  bigWidth: 100,
  outlineWidth: 100,
  textY: 100,
  wordSpacing: 14,
  stretch: 100,
  blur: 100,
  cutMode: 'smooth',
  transDur: 0.07,
  halo: 100,
  flicker: 9,
  weave: 100,
  endFade: 0.35,
  wmShow: true,
  wmText: '',
  wmSide: 'left',
  wmSize: 100,
  wmHold: 0.415,
  maxWords: 5,
  seed: 1,
};

export const EZRET_V1_SPEC = {
  wType: { min: 0, max: 100, step: 1 },
  wFill: { min: 0, max: 100, step: 1 },
  wSlam: { min: 0, max: 100, step: 1 },
  smallSize: { min: 60, max: 160, step: 1 },
  bigSize: { min: 60, max: 110, step: 1 },
  bigWidth: { min: 70, max: 140, step: 1 },
  outlineWidth: { min: 30, max: 300, step: 5 },
  textY: { min: 30, max: 170, step: 1 },
  wordSpacing: { min: 0, max: 40, step: 1 },
  stretch: { min: 0, max: 200, step: 5 },
  blur: { min: 0, max: 200, step: 5 },
  transDur: { min: 0.02, max: 0.2, step: 0.01 },
  halo: { min: 0, max: 200, step: 5 },
  flicker: { min: 0, max: 25, step: 0.5 },
  weave: { min: 0, max: 300, step: 5 },
  endFade: { min: 0, max: 1.5, step: 0.05 },
  wmSize: { min: 50, max: 200, step: 5 },
  wmHold: { min: 0, max: 1, step: 0.01 },
  maxWords: { min: 2, max: 8, step: 1 },
} as const;

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, k: EzretNumKey, d: number) => {
  const sp = EZRET_V1_SPEC[k];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(sp.max, Math.max(sp.min, v)) : d;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);
const face = (v: unknown, ids: readonly string[], d: string) => (typeof v === 'string' && (ids.includes(v) || /^custom:.{1,80}$/.test(v)) ? v : d);

/** The style's settings with every missing / broken field filled from the defaults. */
export function ezretV1Settings(style: Pick<LyricStyleConfig, 'ezretV1'> | null | undefined): EzretV1Settings {
  const r = (style?.ezretV1 && typeof style.ezretV1 === 'object' ? style.ezretV1 : {}) as Record<string, unknown>;
  const D = EZRET_V1_DEFAULTS;
  const combo = typeof r.combo === 'string' && (r.combo === 'custom' || EZRET_COMBOS.some((c) => c.id === r.combo)) ? r.combo : D.combo;
  return {
    v: EZRET_V1_VERSION,
    combo,
    light: hex(r.light, D.light),
    inkLight: hex(r.inkLight, D.inkLight),
    dark: hex(r.dark, D.dark),
    inkDark: hex(r.inkDark, D.inkDark),
    flip: bool(r.flip, D.flip),
    startLight: bool(r.startLight, D.startLight),
    wType: num(r.wType, 'wType', D.wType),
    wFill: num(r.wFill, 'wFill', D.wFill),
    wSlam: num(r.wSlam, 'wSlam', D.wSlam),
    grow: bool(r.grow, D.grow),
    lineFont: face(r.lineFont, LINE_FONT_IDS, D.lineFont),
    bigFont: face(r.bigFont, BIG_FONT_IDS, D.bigFont),
    lineCase: oneOf(r.lineCase, ['asis', 'lower'] as const, D.lineCase),
    smallSize: num(r.smallSize, 'smallSize', D.smallSize),
    bigSize: num(r.bigSize, 'bigSize', D.bigSize),
    bigWidth: num(r.bigWidth, 'bigWidth', D.bigWidth),
    outlineWidth: num(r.outlineWidth, 'outlineWidth', D.outlineWidth),
    textY: num(r.textY, 'textY', D.textY),
    wordSpacing: num(r.wordSpacing, 'wordSpacing', D.wordSpacing),
    stretch: num(r.stretch, 'stretch', D.stretch),
    blur: num(r.blur, 'blur', D.blur),
    cutMode: oneOf(r.cutMode, ['smooth', 'instant'] as const, D.cutMode),
    transDur: num(r.transDur, 'transDur', D.transDur),
    halo: num(r.halo, 'halo', D.halo),
    flicker: num(r.flicker, 'flicker', D.flicker),
    weave: num(r.weave, 'weave', D.weave),
    endFade: num(r.endFade, 'endFade', D.endFade),
    wmShow: bool(r.wmShow, D.wmShow),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmSide: oneOf(r.wmSide, ['left', 'right', 'auto'] as const, D.wmSide),
    wmSize: num(r.wmSize, 'wmSize', D.wmSize),
    wmHold: num(r.wmHold, 'wmHold', D.wmHold),
    maxWords: Math.round(num(r.maxWords, 'maxWords', D.maxWords)),
    seed: typeof r.seed === 'number' && Number.isFinite(r.seed) ? Math.round(Math.min(99999, Math.max(0, r.seed))) : D.seed,
  };
}

/** The four colours in use (the pair's, or the custom set). */
export function ezretColors(s: Pick<EzretV1Settings, 'combo' | 'light' | 'inkLight' | 'dark' | 'inkDark'>): { light: string; inkLight: string; dark: string; inkDark: string } {
  const c = EZRET_COMBOS.find((x) => x.id === s.combo);
  return c ? { light: c.light, inkLight: c.inkLight, dark: c.dark, inkDark: c.inkDark } : { light: s.light, inkLight: s.inkLight, dark: s.dark, inkDark: s.inkDark };
}

/** Every look knob back to the reference (keeps the typed watermark, the fonts picked and the seed). */
export function ezretResetToReference(s: EzretV1Settings): EzretV1Settings {
  return {
    ...EZRET_V1_DEFAULTS,
    wmText: s.wmText,
    lineFont: s.lineFont.startsWith('custom:') ? s.lineFont : EZRET_V1_DEFAULTS.lineFont,
    bigFont: s.bigFont.startsWith('custom:') ? s.bigFont : EZRET_V1_DEFAULTS.bigFont,
    seed: s.seed,
  };
}

// ---- deterministic noise ------------------------------------------------------------------------------

/** 0..1, deterministic for (seed, a, b). */
export function ezretHash(seed: number, a: number, b = 0): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(a | 0, 0x85ebca6b) ^ Math.imul(b | 0, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// ---- geometry (fractions of the frame height / width, measured on the reference clip) -------------------

export const EZRET_GEOM = {
  /** Serif line: em / frame height, baseline y / frame height, extra space between words (em). */
  lineEm: 0.0917,
  lineBase: 0.5222,
  wordSpace: 0.14,
  /** Watermark: em / frame height, drop under the line baseline / frame height, tracking (em). */
  wmEm: 0.0236,
  wmDrop: 0.039,
  wmTrack: 0.15,
  /** Giant word: cap / frame height, centre y, squeeze, widest allowed ink (W), long-word cap and centre. */
  bigCap: 0.66,
  bigCy: 0.511,
  bigSqueeze: 0.59,
  bigMaxW: 0.916,
  bigCapLong: 0.497,
  bigCyLong: 0.495,
  /** Outline thickness / frame height. */
  outline: 0.0085,
  /** Halo blur sigma / frame height (the white glow around the big black letters). */
  halo: 0.022,
  /** Background flicker noise frequency (Hz) and the scale that makes `flicker` = 1 % one % of std. */
  flickerHz: 18,
  /** Landing stretch of a filled syllable at 100 % (extra scaleY on top of 1) and its timing (s). */
  stretch: 0.9,
  fillHold: 0.01,
  fillDecay: 0.055,
  /** Landing smear of a typed piece / a slam word (s). */
  popSec: 0.03,
  slamSec: 0.03,
  /** Vertical stretch of a landing slam word at 100 % (extra scaleY on top of 1). */
  slamStretch: 0.2,
  /** Copies stacked down the height of a landing word / syllable to make its vertical streak. */
  streakRows: 24,
  /** Cross-dissolve: the cut starts this far before the state's time and takes transDur (s). */
  transLead: 0.055,
  /** First lyric fade-in from black (s). */
  introFade: 0.07,
  /** Last word: fade starts this long after it lands (when the duration is unknown) ... */
  endHold: 0.37,
  /** ... or this long before the end of the song. */
  endLead: 0.1,
  /** Shortest time between two pieces (s): closer syllables stay in one piece. */
  minStep: 0.2,
} as const;

/**
 * Where ezret v1's instrumental gap symbol sits (frame px): the giant word's centre (bigCy % of the
 * height, moved by textY % like every screen of the style) at the frame's horizontal centre. Sized
 * against the short side (720 on a 720p landscape / 4:3 frame, where the giant word's cap is 0.66 H and
 * its long-word fit 0.5 H; in portrait the giant word is fitted to the width, 0.916 W): the default
 * 130 % symbol's ink is ~0.24 of the short side, about a third of a giant word's cap.
 */
export function ezretV1GapSymbolPlace(s: Pick<EzretV1Settings, 'textY'>, W: number, H: number): GapSymbolPlace {
  return { cx: W / 2, cy: EZRET_GEOM.bigCy * H * (s.textY / 100), unit: Math.min(W, H) };
}

/**
 * Background flicker: a smooth value noise, one new random value every 1/flickerHz s, eased in and
 * out. The reference light screen (243 at its brightest) averages ~221, swings ~13 either way and
 * never dips below ~187: a one-sided dip, mean 9 %, std 6 %, worst 22 %. `amt` is the mean dip in %
 * (9 -> mean dip 0.096, std 0.065, worst 0.216).
 */
export function ezretFlicker(t: number, seed: number, amt: number): number {
  if (!(amt > 0)) return 1;
  const x = t * EZRET_GEOM.flickerHz;
  const i = Math.floor(x);
  let f = x - i;
  f = f * f * (3 - 2 * f);
  const a = ezretHash(seed, i + 7919);
  const b = ezretHash(seed, i + 7920);
  const n = a + (b - a) * f;
  const u = Math.pow(n, 1.5);
  return Math.max(0.4, 1 - (amt / 100) * 2.4 * u);
}

/** Slow camera weave: a few pixels of drift and a fraction of a percent of scale breathing. */
export function ezretWeave(t: number, seed: number, amt: number): { dx: number; dy: number; k: number } {
  const a = amt / 100;
  if (a === 0) return { dx: 0, dy: 0, k: 1 };
  const T = Math.PI * 2;
  const p = (n: number) => ezretHash(seed, 9100 + n) * T;
  const dx = a * 0.004 * (0.62 * Math.sin(T * 0.61 * t + p(1)) + 0.38 * Math.sin(T * 1.27 * t + p(2)));
  const dy = a * 0.002 * (0.62 * Math.sin(T * 0.53 * t + p(3)) + 0.38 * Math.sin(T * 1.11 * t + p(4)));
  const k = 1 + a * 0.004 * Math.sin(T * 0.43 * t + p(5));
  return { dx, dy, k };
}

// ---- syllable pieces ----------------------------------------------------------------------------------

const LETTER = /\p{L}/u;
const ONSETS = new Set([
  'bl', 'br', 'ch', 'cl', 'cr', 'dr', 'fl', 'fr', 'gh', 'gl', 'gn', 'gr', 'kn', 'ph', 'pl', 'pr', 'qu', 'sc', 'sh', 'sk', 'sl', 'sm', 'sn', 'sp', 'st', 'sw', 'th', 'tr', 'tw', 'wh', 'wr', 'ps', 'pn', 'rh',
  'sch', 'scr', 'shr', 'spl', 'spr', 'str', 'thr', 'squ', 'chr', 'phr',
]);
function vowelAt(w: string, i: number): boolean {
  const ch = w[i];
  if (ch === 'y') {
    const next = w[i + 1] ?? '';
    return i > 0 && !'aeiou'.includes(next);
  }
  return ch === 'a' || ch === 'e' || ch === 'i' || ch === 'o' || ch === 'u';
}

/**
 * The pieces a word is revealed in (syllables, keeping the original case and punctuation; the last
 * piece is the whole word). "other" -> o | ther, "famous" -> fa | mous, "until" -> un | til,
 * "paparazzi" -> pa | pa | ra | zzi, "superstar" -> su | per | star, "baby" -> ba | by, "love" ->
 * love (one syllable words stay whole). Never more than 4 pieces.
 */
export function ezretChunks(text: string): string[] {
  const chars = Array.from(text);
  const pos: number[] = [];
  chars.forEach((c, i) => {
    if (LETTER.test(c)) pos.push(i);
  });
  const n = pos.length;
  if (n < 4) return [text];
  const w = pos.map((i) => chars[i].toLowerCase()).join('');
  const syl = estimateSyllables(text);
  if (syl <= 1) return [text];
  // vowel groups
  const groups: Array<[number, number]> = [];
  for (let i = 0; i < n; ) {
    if (vowelAt(w, i)) {
      let j = i + 1;
      while (j < n && vowelAt(w, j)) j++;
      groups.push([i, j]);
      i = j;
    } else i++;
  }
  if (groups.length < 2) return [text];
  const cuts: number[] = [];
  for (let g = 0; g < groups.length - 1; g++) {
    const e = groups[g][1];
    const s = groups[g + 1][0];
    const cluster = w.slice(e, s);
    let cut: number;
    if (cluster.length <= 1) cut = e;
    else if (ONSETS.has(cluster) || /^(.)\1+$/.test(cluster)) cut = e;
    else cut = e + 1;
    if (cut > 0 && cut < n && (!cuts.length || cut > cuts[cuts.length - 1])) cuts.push(cut);
  }
  // pieces as [from, to) letter ranges; merge the shortest neighbours while there are more pieces
  // than syllables (e.g. "promise": pro | mi | se -> pro | mise)
  let ranges: Array<[number, number]> = [];
  let from = 0;
  for (const c of [...cuts, n]) {
    ranges.push([from, c]);
    from = c;
  }
  while (ranges.length > Math.min(4, Math.max(1, syl))) {
    let best = 0;
    let bestLen = Infinity;
    for (let k = 0; k < ranges.length - 1; k++) {
      const len = ranges[k + 1][1] - ranges[k][0];
      if (len < bestLen) {
        bestLen = len;
        best = k;
      }
    }
    ranges = [...ranges.slice(0, best), [ranges[best][0], ranges[best + 1][1]], ...ranges.slice(best + 2)];
  }
  if (ranges.length <= 1) return [text];
  return ranges.map(([a, b]) => {
    const startChar = pos[a];
    const endChar = b < n ? pos[b] : chars.length;
    return chars.slice(startChar, endChar).join('').trim();
  });
}

/** Cumulative prefixes of a word's pieces ("paparazzi" -> PA, PAPA, PAPARA, PAPARAZZI). */
export function ezretPrefixes(text: string): string[] {
  const pieces = ezretChunks(text);
  const out: string[] = [];
  let acc = '';
  for (const p of pieces) {
    acc += p;
    out.push(acc);
  }
  return out;
}

/** The big-word form of a lyric word: capitals, no punctuation except apostrophes. */
export function ezretBigText(text: string): string {
  return text.replace(/[^\p{L}\p{N}'’]/gu, '').toUpperCase();
}

// ---- plan ---------------------------------------------------------------------------------------------

export type EzretKind = 'line' | 'fill' | 'slam';

/** One screen: what is on it from `t` to `until`, on which background colour. */
export interface EzretState {
  index: number;
  kind: EzretKind;
  /** When it lands (the cut). */
  t: number;
  /** When the next state lands (Infinity for the last). */
  until: number;
  bg: 'light' | 'dark';
  /** Source lyric line. */
  line: number;
  /** line: the text visible now (all pieces so far). fill: the syllable that lands now. slam: the text drawn big (caps; grow: the prefix so far). */
  text: string;
  /** line: the text before this piece landed ('' for the first piece). fill / slam: the whole big word. */
  prevText: string;
  /** fill: character offset of the landing syllable inside the big word (prevText). */
  at: number;
  /** line: shows the @handle under the line. */
  wm: boolean;
  wmSide: 'left' | 'right';
  /** First piece of its line / word. */
  first: boolean;
  /** Last piece of its line / word. */
  last: boolean;
}

export interface EzretPlan {
  states: EzretState[];
  /** Cut times (state times after the first) - for reference / tests. */
  flips: number[];
  /** The first lyric fades in from black at `first`. */
  first: number;
  /** Fade of the last word to black (Infinity = none). */
  fadeOutFrom: number;
  fadeOutTo: number;
}

/** Syllable step times for a word's pieces (shared syllable timing), one time per piece. */
export type EzretStepFn = (parts: string[], start: number, end: number) => number[];

const defaultStepFn: EzretStepFn = (parts, start, end) => {
  const st = syllableSteps(parts, start, end, { minGap: EZRET_GEOM.minStep });
  return parts.map((_, i) => {
    let j = 0;
    while (j < st.idx.length - 1 && st.idx[j] < i) j++;
    return st.times[j] ?? start;
  });
};

interface RawWord {
  text: string;
  start: number;
  end: number;
  holdEnd?: number;
}
const letters = (w: string) => w.replace(/[^\p{L}\p{N}]/gu, '');

/** Splits long lines into balanced parts of at most `maxWords` words. */
function chunkWords<T>(words: T[], maxWords: number): T[][] {
  if (words.length <= maxWords) return [words];
  const n = Math.ceil(words.length / maxWords);
  const size = Math.ceil(words.length / n);
  const out: T[][] = [];
  for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size));
  return out;
}

interface RawState {
  kind: EzretKind;
  t: number;
  line: number;
  text: string;
  prevText: string;
  at?: number;
  first: boolean;
  last: boolean;
}

/**
 * Builds the plan: every lyric line is cut to `maxWords` words; a multi-word line is a typed serif
 * line (or, with typed lines off, a slam per word), a single word is a long outlined fill-in
 * (7+ letters in 2+ pieces), a giant slam (cumulative when it has 2+ pieces and `grow` is on) or a
 * typed line. Every piece is a state; the background flips on every state (when `flip` is on) or
 * once per line. The watermark goes on a finished line that holds `wmHold` s or longer.
 */
export function planEzret(lines: LyricLine[], s: EzretV1Settings, durationSec = 0, stepFn: EzretStepFn = defaultStepFn): EzretPlan {
  const sorted = (Array.isArray(lines) ? lines : [])
    .filter((l) => l && typeof l.start === 'number' && Number.isFinite(l.start))
    .slice()
    .sort((a, b) => a.start - b.start);
  const parts: RawWord[][] = [];
  for (const line of sorted) {
    let words: RawWord[] = (Array.isArray(line.words) ? line.words : [])
      .filter((w) => w && typeof w.text === 'string' && w.text.trim() && Number.isFinite(w.start))
      .map((w) => ({
        text: w.text.trim(),
        start: w.start,
        end: Number.isFinite(w.sungEnd ?? w.end) ? ((w.sungEnd ?? w.end) as number) : w.start + 0.3,
        holdEnd: Number.isFinite(w.end) ? w.end : undefined,
      }));
    if (!words.length) {
      const toks = String(line.text || '').split(/\s+/).filter(Boolean);
      const span = Math.max(0.2, (Number.isFinite(line.end) ? line.end : line.start + 2) - line.start);
      words = toks.map((t, i) => ({ text: t, start: line.start + (span * i) / Math.max(1, toks.length), end: line.start + (span * (i + 1)) / Math.max(1, toks.length) }));
    }
    words.sort((a, b) => a.start - b.start);
    if (Number.isFinite(line.end) && words.length) {
      const last = words[words.length - 1];
      last.holdEnd = Math.max(last.holdEnd ?? Number.NEGATIVE_INFINITY, line.end);
    }
    for (const c of chunkWords(words, Math.max(2, s.maxWords))) if (c.length) parts.push(c);
  }

  const raw: RawState[] = [];
  let lastT = Number.NEGATIVE_INFINITY;
  const lineText = (t: string) => (s.lineCase === 'lower' ? t.toLowerCase() : t);
  const minGap = EZRET_GEOM.minStep * 0.5;
  const times = (pieces: string[], start: number, end: number): number[] => {
    if (pieces.length <= 1) return [start];
    return stepFn(pieces, start, end);
  };
  const push = (st: RawState) => {
    if (raw.length) {
      const t = Math.max(st.t, lastT + minGap);
      st.t = t;
    }
    lastT = st.t;
    raw.push(st);
  };

  parts.forEach((ws, li) => {
    const single = ws.length === 1;
    const word = ws[0];
    const big = ezretBigText(word.text);
    const pieces = ezretChunks(big);
    const bigLetters = letters(word.text).length;
    // a long single word in pieces -> outlined fill-in
    const fill = single && s.wFill > 0 && bigLetters >= 7 && pieces.length >= 2;
    const slam = !fill && s.wSlam > 0 && (single || s.wType <= 0);
    if (fill) {
      const start = Math.max(word.start, lastT + minGap);
      const end = Math.max(start + 0.05, word.end);
      const ts = times(pieces, start, end);
      let acc = '';
      pieces.forEach((p, j) => {
        push({ kind: 'fill', t: j === 0 ? start : ts[j], line: li, text: p, prevText: big, at: acc.length, first: j === 0, last: j === pieces.length - 1 });
        acc += p;
      });
    } else if (slam) {
      // every word of the part is its own slam (one word normally; a whole line when typed lines are off)
      for (const w of ws) {
        const bw = ezretBigText(w.text);
        const ps = ezretChunks(bw);
        const grow = s.grow && ps.length >= 2;
        const shown = grow ? ps : [bw];
        const start = Math.max(w.start, lastT + minGap);
        const end = Math.max(start + 0.05, w.end);
        const ts = grow ? times(shown, start, end) : [start];
        let acc = '';
        shown.forEach((p, j) => {
          acc += p;
          push({ kind: 'slam', t: j === 0 ? start : ts[j], line: li, text: acc, prevText: bw, first: j === 0, last: j === shown.length - 1 });
        });
      }
    } else if (single) {
      // one word, typed (or static when typed lines are off)
      const start = Math.max(word.start, lastT + minGap);
      const end = Math.max(start + 0.05, word.end);
      const ps = s.wType > 0 ? ezretChunks(word.text) : [word.text];
      const ts = times(ps, start, end);
      let acc = '';
      ps.forEach((p, j) => {
        acc += p;
        push({ kind: 'line', t: j === 0 ? start : ts[j], line: li, text: lineText(acc), prevText: j === 0 ? '' : lineText(acc.slice(0, acc.length - p.length)), first: j === 0, last: j === ps.length - 1 });
      });
    } else {
      // multi-word line: typed word by word, syllable by syllable
      const done: string[] = [];
      ws.forEach((w, wi) => {
        const start = Math.max(w.start, lastT + minGap);
        const end = Math.max(start + 0.05, w.end);
        const ps = s.wType > 0 ? ezretChunks(w.text) : [w.text];
        const ts = times(ps, start, end);
        let acc = '';
        ps.forEach((p, j) => {
          const prev = [...done, acc].join(' ').trimEnd();
          acc += p;
          const now = [...done, acc].join(' ');
          push({ kind: 'line', t: j === 0 ? start : ts[j], line: li, text: lineText(now), prevText: j === 0 && wi === 0 ? '' : lineText(prev), first: wi === 0 && j === 0, last: wi === ws.length - 1 && j === ps.length - 1 });
        });
        done.push(acc);
      });
    }
  });

  // backgrounds, holds, watermark, end fade
  const states: EzretState[] = raw.map((r, i) => ({
    ...r,
    at: r.at ?? 0,
    index: i,
    until: i + 1 < raw.length ? raw[i + 1].t : Number.POSITIVE_INFINITY,
    bg: 'light',
    wm: false,
    wmSide: 'left',
  }));
  let cur = s.startLight;
  let prevLine = -1;
  let wmCount = 0;
  for (let i = 0; i < states.length; i++) {
    const st = states[i];
    if (i === 0) cur = s.startLight;
    else if (s.flip || st.line !== prevLine) cur = !cur;
    st.bg = cur ? 'light' : 'dark';
    prevLine = st.line;
  }
  for (let i = 0; i < states.length; i++) {
    const st = states[i];
    if (st.kind !== 'line' || !st.last) continue;
    const hold = st.until - st.t;
    if (!(hold >= s.wmHold)) continue;
    st.wm = true;
    if (s.wmSide === 'auto') {
      st.wmSide = wmCount % 2 === 0 ? 'left' : 'right';
    } else st.wmSide = s.wmSide;
    wmCount++;
  }
  const flips = states.slice(1).map((x) => x.t);
  let fadeOutFrom = Number.POSITIVE_INFINITY;
  let fadeOutTo = Number.POSITIVE_INFINITY;
  if (states.length && s.endFade > 0) {
    const last = states[states.length - 1];
    const lw = parts[last.line]?.[parts[last.line].length - 1];
    const endT = lw ? Math.max(lw.end, lw.holdEnd ?? Number.NEGATIVE_INFINITY) : last.t;
    fadeOutFrom = Number.isFinite(durationSec) && durationSec > 0 ? Math.max(last.t + 0.2, Math.min(endT, durationSec - EZRET_GEOM.endLead - s.endFade)) : last.t + EZRET_GEOM.endHold;
    fadeOutTo = fadeOutFrom + s.endFade;
  }
  return { states, flips, first: states.length ? states[0].t : Number.POSITIVE_INFINITY, fadeOutFrom, fadeOutTo };
}

/** Index of the state on screen at t (-1 before the first). */
export function ezretStateAt(plan: Pick<EzretPlan, 'states'>, t: number): number {
  const states = plan.states;
  let lo = 0;
  let hi = states.length - 1;
  let found = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (states[m].t <= t + 1e-9) {
      found = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  return found;
}

/** Cross-dissolve progress of a cut at time `t` for a state landing at `te` (0 = old screen, 1 = new). */
export function ezretCutProgress(t: number, te: number, transDur: number): number {
  const d = Math.max(0.01, transDur);
  return Math.min(1, Math.max(0, (t - te + EZRET_GEOM.transLead) / d));
}
/** How far before a state's time its colour cut starts: the dissolve lead, or none for an instant cut. */
export function ezretCutLead(s: Pick<EzretV1Settings, 'cutMode'>): number {
  return s.cutMode === 'instant' ? 0 : EZRET_GEOM.transLead;
}
/** Colour cut progress 0..1 at `t` for a state landing at `te`: the smooth dissolve, or a hard 0 / 1 switch at `te`. */
export function ezretCutAt(t: number, te: number, s: Pick<EzretV1Settings, 'cutMode' | 'transDur'>): number {
  return s.cutMode === 'instant' ? (t >= te - 1e-9 ? 1 : 0) : ezretCutProgress(t, te, s.transDur);
}

/** First-lyric fade-in progress from black (0..1). */
export function ezretIntroProgress(t: number, first: number): number {
  return Math.min(1, Math.max(0, (t - first + 0.01) / EZRET_GEOM.introFade));
}

/** End fade (0..1; 1 = black). */
export function ezretEndFadeAt(plan: Pick<EzretPlan, 'fadeOutFrom' | 'fadeOutTo'>, t: number): number {
  if (!Number.isFinite(plan.fadeOutFrom) || !(plan.fadeOutTo > plan.fadeOutFrom)) return 0;
  return Math.min(1, Math.max(0, (t - plan.fadeOutFrom) / (plan.fadeOutTo - plan.fadeOutFrom)));
}

/** Vertical landing stretch of a filled syllable (scaleY): 1 + stretch at the cut, easing back to 1. */
export function ezretFillStretch(dt: number, stretchAmt: number): number {
  const amt = (stretchAmt / 100) * EZRET_GEOM.stretch;
  if (amt <= 0) return 1;
  const k = ezretLandingK(dt, 'fill');
  return 1 + amt * (1 - k);
}

/** Landing progress of a typed piece / slam word (0 at the cut, 1 once settled). */
export function ezretLandingK(dt: number, kind: EzretKind): number {
  // before the state's own time the incoming screen is drawn already settled (it only fades in)
  if (dt < 0) return 1;
  const d = kind === 'fill' ? EZRET_GEOM.fillHold + EZRET_GEOM.fillDecay : kind === 'slam' ? EZRET_GEOM.slamSec : EZRET_GEOM.popSec;
  return Math.min(1, Math.max(0, dt / d));
}

/**
 * Fit of a giant word: the squeezed ink width must stay inside `bigMaxW` of the frame. Returns the
 * horizontal squeeze to use and whether the word is a "long" one (fitted to the box, smaller cap).
 */
export function ezretBigFit(natW: number, W: number, s: Pick<EzretV1Settings, 'bigWidth'>, squeeze: number): { sx: number; long: boolean } {
  const sx0 = squeeze * (s.bigWidth / 100);
  const maxW = EZRET_GEOM.bigMaxW * W;
  if (natW * sx0 > maxW) return { sx: maxW / Math.max(1, natW), long: true };
  return { sx: sx0, long: false };
}

// ---- font loads ---------------------------------------------------------------------------------------

export const EZRET_V1_FONT_LOADS: readonly string[] = ['400 96px "Ezret Serif"', EZRET_WM_LOAD];

/** Every CSS font descriptor this style draws with. */
export function ezretV1FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'ezretV1'> | null | undefined): string[] {
  if (!style || style.animationStyle !== 'ezret-v1') return [];
  const s = ezretV1Settings(style);
  const out = new Set<string>(EZRET_V1_FONT_LOADS);
  const lf = EZRET_LINE_FONTS.find((f) => f.id === s.lineFont);
  if (lf) out.add(lf.load);
  else if (s.lineFont.startsWith('custom:')) out.add(`400 96px "${s.lineFont.slice(7).replace(/"/g, '')}"`);
  const bf = EZRET_BIG_FONTS.find((f) => f.id === s.bigFont);
  if (bf) out.add(bf.load);
  else if (s.bigFont.startsWith('custom:')) out.add(`400 96px "${s.bigFont.slice(7).replace(/"/g, '')}"`);
  return [...out];
}

/** Key of the things the plan depends on (for the renderer's plan cache). */
export function ezretPlanKey(s: EzretV1Settings, durationSec: number): string {
  return [s.wType, s.wFill, s.wSlam, s.grow, s.flip, s.startLight, s.lineCase, s.wmHold, s.wmSide, s.endFade, s.maxWords, Math.round(durationSec * 10), syllableTimingKey()].join('|');
}
