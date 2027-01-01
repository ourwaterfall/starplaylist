/**
 * "ilham v5" lyric style: pure (DOM-free, unit-tested) settings, timing and layout logic. Drawing
 * lives in ilhamV5Renderer.ts. Every setting is nested in `style.ilhamV5` (one Firestore field).
 *
 * Measured frame by frame on the reference clip 1000033619 (960x720, 30 fps, 17 s). Sizes below are
 * at 720p in the reference's 4:3 frame; `ilhamV5Unit` scales them to any frame (16:9, 9:16, 1:1).
 *  - Text: lower-case Arial Narrow (regular), white, centred on the frame (block centre 0.50 W,
 *    0.50 H). Measured em ~69 px (ascender of "h" 50 px) with the letters ~0.90x as wide as Arial
 *    Narrow at that height ("i hate to" 181 px). Rows 81 px apart (1.17 em). A soft white glow.
 *  - The line builds word by word (and syllable by syllable: "dying in–" -> "dying inside", an en
 *    dash after a part-sung word), wrapping to balanced rows ("i hate to / see you cry", "but i'm /
 *    running to you"); the rows shown are centred on what is shown so far.
 *  - Every new word / syllable "types in": for ~1 frame the new part is smeared hard sideways and
 *    the words already there smear a little, then everything is sharp.
 *  - Small then big: the whole block alternates between a small size and a 1.19x bigger size on every
 *    step ("i hate" small, "i hate to" big, "+ see" small, "+ you" big ...), switching on the frame
 *    after the smear.
 *  - First word stretch: each line's first word lands stretched ~3.4x tall (narrow, with vertical
 *    streaks) for ~2 frames, then collapses to its size over ~3 frames ("i", "but", "you", "my").
 *  - Line change: the old line smears out sideways for ~1 frame, then the next line's first word
 *    stretches in. After the last line the text fades.
 *  - Background: the user's video, dark and mostly grey (or flat black: the Black & White combo).
 *  - A small grey handle at the bottom centre ("@ilhmzhm" in the reference).
 *
 * Everything is a function of the lyric clock, so the preview and the export draw the same frame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { SHARED_FONTS } from './fontCatalogue';
import { wordChunks } from './wordChunks';
import { syllableSteps } from './syllableTiming';
import { lineEndWordText, typingSchedule } from './wordFinisher';
import { alternateScaleAt, alternateStepScale } from './sizeAlternator';
import { gapSymbolEmUnit, type GapSymbolPlace } from './beatInvert';

/**
 * v3 (2026-12-26): auto invert (the colours swap on every word, every syllable step and every
 * word-finisher step) and the shared word finisher (typing / line-end).
 * v2 (2026-12-24): lyric reveal mode, and the first-word stretch is Intensity X / Y + Smoothness.
 */
export const ILHAM_V5_VERSION = 3;

// ---- colour combos --------------------------------------------------------------------------------

export interface IlhamV5Combo {
  id: string;
  label: string;
  /** Background (flat when there is no video; the tint of the video when there is one). */
  bg: string;
  /** Lyrics (and the glow). */
  text: string;
}

export const ILHAM_V5_COMBOS: IlhamV5Combo[] = [
  { id: 'black-white', label: 'Black & White (reference)', bg: '#000000', text: '#FFFFFF' },
  { id: 'white-black', label: 'White & Black', bg: '#F4F4F2', text: '#0A0A0A' },
  { id: 'charcoal-bone', label: 'Charcoal & Bone', bg: '#141414', text: '#EDE6D8' },
  { id: 'ink-cream', label: 'Ink & Cream', bg: '#0B0D14', text: '#F5EBD3' },
  { id: 'midnight-ice', label: 'Midnight & Ice', bg: '#050B1A', text: '#D6ECFF' },
  { id: 'navy-sky', label: 'Navy & Sky', bg: '#08122B', text: '#9FD3FF' },
  { id: 'black-silver', label: 'Black & Silver', bg: '#000000', text: '#C9CDD2' },
  { id: 'black-red', label: 'Black & Red', bg: '#000000', text: '#FF3B30' },
  { id: 'black-gold', label: 'Black & Gold', bg: '#050403', text: '#E8C36A' },
  { id: 'black-pink', label: 'Black & Pink', bg: '#000000', text: '#FF8FC8' },
  { id: 'black-lilac', label: 'Black & Lilac', bg: '#05030A', text: '#CDB8FF' },
  { id: 'black-mint', label: 'Black & Mint', bg: '#000000', text: '#A8F5D2' },
  { id: 'black-lime', label: 'Black & Lime', bg: '#000000', text: '#D4FF3F' },
  { id: 'black-orange', label: 'Black & Orange', bg: '#000000', text: '#FF9A3C' },
  { id: 'black-cyan', label: 'Black & Cyan', bg: '#000000', text: '#5CE1FF' },
  { id: 'espresso-sand', label: 'Espresso & Sand', bg: '#140D08', text: '#E3CFAF' },
  { id: 'oxblood-blush', label: 'Oxblood & Blush', bg: '#2A0508', text: '#F5C9C4' },
  { id: 'wine-rose', label: 'Wine & Rose', bg: '#3A0A1C', text: '#FFB3C8' },
  { id: 'plum-peach', label: 'Plum & Peach', bg: '#1C0A24', text: '#FFC9A3' },
  { id: 'violet-white', label: 'Violet & White', bg: '#1A0B3B', text: '#FFFFFF' },
  { id: 'forest-sage', label: 'Forest & Sage', bg: '#06150E', text: '#BFD8C0' },
  { id: 'teal-ice', label: 'Deep teal & Ice', bg: '#021619', text: '#C4EEF0' },
  { id: 'olive-butter', label: 'Olive & Butter', bg: '#14160A', text: '#F6E9A6' },
  { id: 'cobalt-butter', label: 'Cobalt & Butter', bg: '#06135A', text: '#F3E7A8' },
  { id: 'rust-cream', label: 'Rust & Cream', bg: '#3B1406', text: '#FBE7CF' },
  { id: 'slate-white', label: 'Slate & White', bg: '#1E2329', text: '#FFFFFF' },
  { id: 'grey-black', label: 'Fog & Black', bg: '#BDBDBD', text: '#050505' },
  { id: 'cream-ink', label: 'Cream & Ink', bg: '#F3EAD7', text: '#151821' },
  { id: 'blush-wine', label: 'Blush & Wine', bg: '#F6D4D2', text: '#4A0D1F' },
  { id: 'sky-navy', label: 'Sky & Navy', bg: '#CFE6FA', text: '#0A1B3F' },
  { id: 'red-white', label: 'Red & White', bg: '#B3100E', text: '#FFFFFF' },
  { id: 'hotpink-white', label: 'Hot pink & White', bg: '#E0337A', text: '#FFFFFF' },
  { id: 'sunset', label: 'Night & Sunset', bg: '#0D0614', text: '#FFB46B' },
  { id: 'neon-blue', label: 'Night & Neon blue', bg: '#02030C', text: '#7DA2FF' },
];

// ---- fonts --------------------------------------------------------------------------------------------

/** Faces the lyrics can use (Arial Narrow first: the bundled Liberation Sans Narrow where it is missing). */
export const ILHAM_V5_FONTS = [
  { id: 'narrow', label: 'Arial Narrow (reference)', family: '"Arial Narrow", "ArialNarrow", "Liberation Sans Narrow", "Helvetica Neue Condensed", "Nimbus Sans Narrow", sans-serif', weight: 400, load: '400 64px "Liberation Sans Narrow"' },
  { id: 'narrowBold', label: 'Arial Narrow Bold', family: '"Arial Narrow", "ArialNarrow", "Liberation Sans Narrow", "Helvetica Neue Condensed", "Nimbus Sans Narrow", sans-serif', weight: 700, load: '700 64px "Liberation Sans Narrow"' },
  { id: 'arial', label: 'Arial / Liberation Sans', family: '"Cadence Arial", Arial, sans-serif', weight: 400, load: '400 64px "Cadence Arial"' },
  { id: 'onest', label: 'Onest', family: '"Onest", "Cadence Arial", sans-serif', weight: 500, load: '500 64px "Onest"' },
  // 2026-12-31 the one shared font list (fontCatalogue.ts, Primo v2's 19 faces): every style offers it
  ...SHARED_FONTS.filter((f) => !['narrow', 'narrowBold', 'arial', 'onest'].includes(f.id)).map((f) => ({ id: f.id, label: f.label, family: f.stack, weight: f.weight, load: f.load })),
];
const FONT_IDS = ILHAM_V5_FONTS.map((f) => f.id) as readonly string[];

export interface IlhamV5Face {
  family: string;
  weight: number;
}
export function ilhamV5Face(id: string): IlhamV5Face {
  if (id.startsWith('custom:')) return { family: `"${id.slice(7).replace(/"/g, '')}", "Liberation Sans Narrow", sans-serif`, weight: 400 };
  const f = ILHAM_V5_FONTS.find((x) => x.id === id) ?? ILHAM_V5_FONTS[0];
  return { family: f.family, weight: f.weight };
}

// ---- settings ------------------------------------------------------------------------------------------

/** Where the handle sits: bottom centre (reference) or the TikTok stamp beside the line. */
export type IlhamV5WmPos = 'bottom' | 'lyrics';
export type IlhamV5Case = 'lower' | 'asis' | 'upper';
export type IlhamV5PopMode = 'alternate' | 'pop' | 'off';
export type IlhamV5SmearDir = 'horizontal' | 'vertical' | 'mixed';
export type IlhamV5Mark = 'dash' | 'hyphen' | 'tilde' | 'none';
export type IlhamV5WarpTarget = 'text' | 'video';
/** How a line's lyrics appear: word by word (and syllable by syllable), the whole line at once, or chosen per line. */
export type IlhamV5Reveal = 'auto' | 'word' | 'line';
/** Auto invert: the colours swap on every word (with its syllables and word-finisher steps), or on every line. */
export type IlhamV5InvertBy = 'word' | 'line';

export interface IlhamV5Settings {
  v: number;
  /** Colour combo id, or 'custom' (then bg / text are read). */
  combo: string;
  bg: string;
  text: string;

  /** Lyric face: 'narrow' | 'narrowBold' | 'arial' | 'onest' | 'custom:<family>'. */
  font: string;
  /** Text size, % (100 = the reference: em 69 px at 720p). */
  textSize: number;
  /** Letter width, % of the face's own width (reference 90: a touch narrower than Arial Narrow). */
  letterWidth: number;
  /** Extra letter spacing, % of the em (0 = none). */
  letterSpacing: number;
  /** Row spacing, % of the em (reference 117). */
  lineGap: number;
  textCase: IlhamV5Case;
  /** Centre of the text block, % of the frame. */
  textX: number;
  textY: number;
  /** A row wraps when it is wider than this, % of the reference width (960 px at 720p; the width in 9:16). */
  rowWidth: number;
  /**
   * Most rows a line may take (1-5) before its rows widen and then it gets smaller. A maximum only:
   * each line takes the fewest rows its length needs (a short line stays on one row).
   */
  maxRows: number;
  /** Lines with more words are cut into balanced parts, one after the other. */
  maxWords: number;

  /**
   * Lyric reveal: 'word' = every word (and syllable) types in; 'line' = the whole line appears at
   * once with the same smear / pop; 'auto' = word by word when the line has its own word timings
   * and its words are sung at least ILHAM_V5_AUTO_MIN_GAP apart (median), else by line.
   */
  reveal: IlhamV5Reveal;
  /** Type each word syllable by syllable ("in–" -> "inside"). */
  syllables: boolean;
  /** Only words of at least this many letters split into syllables (reference 6: "inside", "hiding"). */
  syllableMinLetters: number;
  /** ... and only when the word is sung at least this long, s. */
  syllableMinSec: number;
  /** Mark after a part-sung word. */
  syllableMark: IlhamV5Mark;
  /** Typewriter apostrophes and quotes shown curly (i’m, won’t), like the reference. */
  curlyQuotes: boolean;

  /**
   * Auto invert (default on): on every word the colours swap — background and video take the text
   * colour, the text, glow, shadow, watermark and TikTok stamp take the background colour — and
   * swap back on the next word. Each syllable as it types in and each word-finisher step swaps too.
   * The first word is normal.
   */
  autoInvert: boolean;
  /** Auto invert swaps on every word (with its syllables / word-finisher steps) or on every line. */
  invertBy: IlhamV5InvertBy;

  /** Small then big on every step (reference), each step pops and settles, or no size change. */
  popMode: IlhamV5PopMode;
  /** The big size, % of the small one (reference 119). */
  popScale: number;
  /** Time to reach the new size after a step, s (reference ~0.03: the frame after the smear). */
  popSec: number;
  /** Alternate: the first word of a line is big (reference). */
  startBig: boolean;

  /** Smooth type-in: the new word / syllable smears in. */
  typeOn: boolean;
  /** How long the smear lasts, s (reference ~0.034: one frame at 30 fps). */
  typeSec: number;
  /** The words already shown start smearing this long before the next word lands, s (reference ~0.025). */
  typePre: number;
  /** Smear length of the new part, % (100 = 58 px at 720p). */
  typeSmear: number;
  /** Smear of the words already shown, % (100 = 17 px at 720p). */
  lineSmear: number;
  /** The new part also fades in during the smear, %. */
  typeFade: number;
  smearDir: IlhamV5SmearDir;

  /** First word of every line lands stretched tall. */
  stretchOn: boolean;
  /** Intensity X: width at the peak, x normal (1 = no change; reference 1). */
  stretchX: number;
  /** Intensity Y: height at the peak, x normal (reference ~3.4). */
  stretchY: number;
  /**
   * Smoothness 0..100: how long and how softly it eases back (see ilhamV5StretchTiming). 25 = the
   * reference (held ~0.05 s, back to normal by ~0.13 s); 0 = a snap; 100 = a slow, soft ease (~0.6 s).
   */
  stretchSmooth: number;

  /** Old line smears out before the next one. */
  exitOn: boolean;
  /** Exit smear time, s. */
  exitSec: number;
  /** Exit smear length, % (100 = 58 px at 720p). */
  exitSmear: number;
  /** A line with nothing right after it stays this long after its last word, s ... */
  holdSec: number;
  /** ... then fades out over this, s. */
  fadeOutSec: number;

  /** Soft glow around the letters, %. */
  glow: number;
  /** Glow size, %. */
  glowSize: number;
  /** Dark shadow under the letters (helps over bright video), %. */
  shadow: number;

  /** Background video / photo: darken, %. */
  bgDim: number;
  /** ... grey it, %. */
  bgDesat: number;
  /** ... tint it with the combo's background colour, %. */
  bgTint: number;
  /** ... soften it, px at 720p. */
  bgBlur: number;
  /** Darker corners, %. */
  vignette: number;
  /** Export: the last 0.6 s fades to black (reference). */
  clipFade: boolean;

  /** The app's Fractal warp (Effects) bends the lyrics only, or the whole video. */
  warpTarget: IlhamV5WarpTarget;

  wmText: string;
  wmShow: boolean;
  /**
   * Where the handle sits: 'bottom' = small at the bottom centre (reference); 'lyrics' = the app's
   * TikTok glass stamp (Watermark v3, `style.tiktokWm`) right beside the line on screen, following it,
   * shown Always or on every Nth line (its own Shows setting).
   */
  wmPos: IlhamV5WmPos;
  /** Watermark size, %. */
  wmSize: number;
  /** Watermark opacity, %. */
  wmOpacity: number;
  /** Watermark height, % of the frame (reference 95.8). */
  wmY: number;
  seed: number;
}

export const ILHAM_V5_DEFAULTS: IlhamV5Settings = {
  v: ILHAM_V5_VERSION,
  combo: 'black-white',
  bg: '#000000',
  text: '#FFFFFF',
  font: 'narrow',
  textSize: 100,
  letterWidth: 90,
  letterSpacing: 0,
  lineGap: 117,
  textCase: 'lower',
  textX: 50,
  textY: 50,
  rowWidth: 44,
  maxRows: 2,
  maxWords: 8,
  reveal: 'auto',
  syllables: true,
  syllableMinLetters: 6,
  syllableMinSec: 0.3,
  syllableMark: 'dash',
  curlyQuotes: true,
  autoInvert: true,
  invertBy: 'word',
  popMode: 'alternate',
  popScale: 119,
  popSec: 0.03,
  startBig: true,
  typeOn: true,
  typeSec: 0.034,
  typePre: 0.025,
  typeSmear: 100,
  lineSmear: 100,
  typeFade: 20,
  smearDir: 'horizontal',
  stretchOn: true,
  stretchX: 1,
  stretchY: 3.4,
  stretchSmooth: 25,
  exitOn: true,
  exitSec: 0.04,
  exitSmear: 100,
  holdSec: 1.5,
  fadeOutSec: 0.35,
  glow: 30,
  glowSize: 100,
  shadow: 25,
  bgDim: 30,
  bgDesat: 75,
  bgTint: 0,
  bgBlur: 0,
  vignette: 35,
  clipFade: true,
  warpTarget: 'text',
  wmText: '',
  wmShow: true,
  wmPos: 'bottom',
  wmSize: 100,
  wmOpacity: 60,
  wmY: 95.8,
  seed: 1,
};

/** Slider ranges (the panel and the clamping read the same table). */
export const ILHAM_V5_SPEC = {
  textSize: { min: 40, max: 250, step: 1 },
  letterWidth: { min: 60, max: 140, step: 1 },
  letterSpacing: { min: -10, max: 30, step: 1 },
  lineGap: { min: 80, max: 200, step: 1 },
  textX: { min: 10, max: 90, step: 1 },
  textY: { min: 15, max: 85, step: 1 },
  rowWidth: { min: 20, max: 95, step: 1 },
  maxRows: { min: 1, max: 5, step: 1 },
  maxWords: { min: 2, max: 14, step: 1 },
  popScale: { min: 100, max: 160, step: 1 },
  popSec: { min: 0, max: 0.5, step: 0.01 },
  typeSec: { min: 0.01, max: 0.4, step: 0.005 },
  typePre: { min: 0, max: 0.3, step: 0.005 },
  syllableMinLetters: { min: 2, max: 12, step: 1 },
  syllableMinSec: { min: 0, max: 2, step: 0.05 },
  typeSmear: { min: 0, max: 300, step: 1 },
  lineSmear: { min: 0, max: 300, step: 1 },
  typeFade: { min: 0, max: 100, step: 1 },
  stretchX: { min: 0.3, max: 4, step: 0.05 },
  stretchY: { min: 0.3, max: 6, step: 0.05 },
  stretchSmooth: { min: 0, max: 100, step: 1 },
  exitSec: { min: 0.01, max: 0.4, step: 0.005 },
  exitSmear: { min: 0, max: 300, step: 1 },
  holdSec: { min: 0.2, max: 6, step: 0.1 },
  fadeOutSec: { min: 0, max: 2, step: 0.05 },
  glow: { min: 0, max: 100, step: 1 },
  glowSize: { min: 20, max: 300, step: 1 },
  shadow: { min: 0, max: 100, step: 1 },
  bgDim: { min: 0, max: 100, step: 1 },
  bgDesat: { min: 0, max: 100, step: 1 },
  bgTint: { min: 0, max: 100, step: 1 },
  bgBlur: { min: 0, max: 30, step: 0.5 },
  vignette: { min: 0, max: 100, step: 1 },
  wmSize: { min: 40, max: 300, step: 1 },
  wmOpacity: { min: 5, max: 100, step: 1 },
  wmY: { min: 3, max: 98, step: 0.5 },
} as const;
export type IlhamV5NumKey = keyof typeof ILHAM_V5_SPEC;

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, k: IlhamV5NumKey, d: number) => {
  const sp = ILHAM_V5_SPEC[k];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(sp.max, Math.max(sp.min, v)) : d;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);

/** The style's settings with every missing / broken field filled from the defaults (and clamped). */
export function ilhamV5Settings(style: Pick<LyricStyleConfig, 'ilhamV5'> | null | undefined): IlhamV5Settings {
  const r = (style?.ilhamV5 && typeof style.ilhamV5 === 'object' ? style.ilhamV5 : {}) as Record<string, unknown>;
  const D = ILHAM_V5_DEFAULTS;
  const combo = typeof r.combo === 'string' && (r.combo === 'custom' || ILHAM_V5_COMBOS.some((c) => c.id === r.combo)) ? r.combo : D.combo;
  const n = (k: IlhamV5NumKey) => num(r[k], k, D[k] as number);
  return {
    v: ILHAM_V5_VERSION,
    combo,
    bg: hex(r.bg, D.bg),
    text: hex(r.text, D.text),
    font: typeof r.font === 'string' && (FONT_IDS.includes(r.font) || /^custom:.{1,80}$/.test(r.font)) ? r.font : D.font,
    textSize: n('textSize'),
    letterWidth: n('letterWidth'),
    letterSpacing: n('letterSpacing'),
    lineGap: n('lineGap'),
    textCase: oneOf(r.textCase, ['lower', 'asis', 'upper'] as const, D.textCase),
    textX: n('textX'),
    textY: n('textY'),
    rowWidth: n('rowWidth'),
    maxRows: Math.round(n('maxRows')),
    maxWords: Math.round(n('maxWords')),
    reveal: oneOf(r.reveal, ['auto', 'word', 'line'] as const, D.reveal),
    syllables: bool(r.syllables, D.syllables),
    syllableMinLetters: Math.round(n('syllableMinLetters')),
    syllableMinSec: n('syllableMinSec'),
    curlyQuotes: bool(r.curlyQuotes, D.curlyQuotes),
    syllableMark: oneOf(r.syllableMark, ['dash', 'hyphen', 'tilde', 'none'] as const, D.syllableMark),
    autoInvert: bool(r.autoInvert, D.autoInvert),
    invertBy: oneOf(r.invertBy, ['word', 'line'] as const, D.invertBy),
    popMode: oneOf(r.popMode, ['alternate', 'pop', 'off'] as const, D.popMode),
    popScale: n('popScale'),
    popSec: n('popSec'),
    startBig: bool(r.startBig, D.startBig),
    typeOn: bool(r.typeOn, D.typeOn),
    typeSec: n('typeSec'),
    typePre: n('typePre'),
    typeSmear: n('typeSmear'),
    lineSmear: n('lineSmear'),
    typeFade: n('typeFade'),
    smearDir: oneOf(r.smearDir, ['horizontal', 'vertical', 'mixed'] as const, D.smearDir),
    stretchOn: bool(r.stretchOn, D.stretchOn),
    ...ilhamV5StretchFromSaved(r),
    exitOn: bool(r.exitOn, D.exitOn),
    exitSec: n('exitSec'),
    exitSmear: n('exitSmear'),
    holdSec: n('holdSec'),
    fadeOutSec: n('fadeOutSec'),
    glow: n('glow'),
    glowSize: n('glowSize'),
    shadow: n('shadow'),
    bgDim: n('bgDim'),
    bgDesat: n('bgDesat'),
    bgTint: n('bgTint'),
    bgBlur: n('bgBlur'),
    vignette: n('vignette'),
    clipFade: bool(r.clipFade, D.clipFade),
    warpTarget: oneOf(r.warpTarget, ['text', 'video'] as const, D.warpTarget),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmShow: bool(r.wmShow, D.wmShow),
    wmPos: oneOf(r.wmPos, ['bottom', 'lyrics'] as const, D.wmPos),
    wmSize: n('wmSize'),
    wmOpacity: n('wmOpacity'),
    wmY: n('wmY'),
    seed: typeof r.seed === 'number' && Number.isFinite(r.seed) ? Math.round(Math.min(99999, Math.max(0, r.seed))) : D.seed,
  };
}

/** Smoothness for an old saved "back to normal by" time (inverse of ilhamV5StretchTiming's sec). */
export function ilhamV5SmoothFromSec(sec: number): number {
  const x = Math.max(0, (sec - STRETCH_MIN_SEC) / STRETCH_SPAN_SEC);
  return Math.round(Math.min(100, Math.max(0, 100 * Math.pow(x, 2 / 3))));
}

/**
 * The stretch settings from a saved map. Saved before v2 (stretchAmount %, stretchWidth %,
 * stretchHold / stretchSec s, stretchBlur %): height % -> Intensity Y (x), width % -> Intensity X (x),
 * the "back to normal by" time -> Smoothness. New keys win over old ones.
 */
export function ilhamV5StretchFromSaved(r: Record<string, unknown>): Pick<IlhamV5Settings, 'stretchX' | 'stretchY' | 'stretchSmooth'> {
  const D = ILHAM_V5_DEFAULTS;
  const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const y = fin(r.stretchY) ? r.stretchY : fin(r.stretchAmount) ? r.stretchAmount / 100 : D.stretchY;
  const x = fin(r.stretchX) ? r.stretchX : fin(r.stretchWidth) ? r.stretchWidth / 100 : D.stretchX;
  const sm = fin(r.stretchSmooth) ? r.stretchSmooth : fin(r.stretchSec) ? ilhamV5SmoothFromSec(r.stretchSec) : D.stretchSmooth;
  return { stretchX: num(x, 'stretchX', D.stretchX), stretchY: num(y, 'stretchY', D.stretchY), stretchSmooth: Math.round(num(sm, 'stretchSmooth', D.stretchSmooth)) };
}

/** The two colours in use (the combo's, or the custom pair). */
export function ilhamV5Colors(s: Pick<IlhamV5Settings, 'combo' | 'bg' | 'text'>): { bg: string; text: string } {
  const c = ILHAM_V5_COMBOS.find((x) => x.id === s.combo);
  return c ? { bg: c.bg, text: c.text } : { bg: s.bg, text: s.text };
}

/** Every look knob back to the reference (keeps the typed watermark, an uploaded face and the seed). */
export function ilhamV5ResetToReference(s: IlhamV5Settings): IlhamV5Settings {
  return { ...ILHAM_V5_DEFAULTS, wmText: s.wmText, seed: s.seed, font: s.font.startsWith('custom:') ? s.font : ILHAM_V5_DEFAULTS.font };
}

// ---- deterministic noise -------------------------------------------------------------------------------

export function ilhamV5Hash(seed: number, a: number, b = 0): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(a | 0, 0x85ebca6b) ^ Math.imul(b | 0, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// ---- plan ----------------------------------------------------------------------------------------------

/** One reveal step: from `t` the first `chars` characters of word `word` are shown (word -1 = the whole line at once). */
export interface IlhamV5Step {
  t: number;
  word: number;
  chars: number;
  /**
   * The word as shown at this step when a word finisher is typing ("per-", "perfect-",
   * "perfection", or "perfection-" with Keep mark): `chars` is then the length of its syllables
   * without the mark. Absent: the word is drawn from `chars` and the syllable mark as usual.
   */
  text?: string;
}
/** `word` of a step that shows the whole line at once (by-line reveal). */
export const ILHAM_V5_WHOLE_LINE = -1;
export interface IlhamV5Seg {
  index: number;
  words: Array<{ text: string; start: number; end: number }>;
  steps: IlhamV5Step[];
  start: number;
  /** When it leaves the screen. */
  until: number;
  /** The next line starts right at `until` (smear out), else the line fades out. */
  backToBack: boolean;
  /** Revealed word by word (false: the whole line at once). */
  byWord: boolean;
}

/** Shortest time between two reveal steps (one frame at 30 fps). */
export const ILHAM_V5_MIN_GAP = 1 / 30;
/** Auto reveal: a line types word by word when its words are sung at least this far apart (median), s. */
export const ILHAM_V5_AUTO_MIN_GAP = 0.12;

/**
 * Auto reveal rule for one line (or part of a line): word by word when the lyric has its own word
 * timings (not spread evenly by the app because only the line was timed) and the median gap between
 * word starts is at least ILHAM_V5_AUTO_MIN_GAP (about 4 frames at 30 fps: slower than that each
 * step would barely show); otherwise the whole line appears at once. A one-word line is word by word.
 */
export function ilhamV5AutoByWord(starts: number[], hasWordTimes: boolean): boolean {
  if (!hasWordTimes) return false;
  if (starts.length <= 1) return true;
  const gaps: number[] = [];
  for (let i = 1; i < starts.length; i++) gaps.push(Math.max(0, starts[i] - starts[i - 1]));
  gaps.sort((a, b) => a - b);
  const m = gaps.length >> 1;
  const median = gaps.length % 2 ? gaps[m] : (gaps[m - 1] + gaps[m]) / 2;
  return median >= ILHAM_V5_AUTO_MIN_GAP - 1e-9;
}

/** Does this line / part reveal word by word under reveal mode `mode`? */
export function ilhamV5RevealsByWord(mode: IlhamV5Reveal, starts: number[], hasWordTimes: boolean): boolean {
  if (mode === 'word') return true;
  if (mode === 'line') return false;
  return ilhamV5AutoByWord(starts, hasWordTimes);
}

export type IlhamV5StepFn = (parts: string[], start: number, end: number) => number[];

/** The word finisher (wordFinisher.ts) as the plan applies it. */
export interface IlhamV5FinisherPlan {
  mode: 'none' | 'typing' | 'line-end';
  /** The symbol ('-', '~', ...); '' when off. */
  sym: string;
  keepMark?: boolean;
}

const defaultStepFn: IlhamV5StepFn = (parts, start, end) => {
  const st = syllableSteps(parts, start, end, { minGap: ILHAM_V5_MIN_GAP * 2 });
  return parts.map((_, i) => {
    let j = 0;
    while (j < st.idx.length - 1 && st.idx[j] < i) j++;
    return st.times[j] ?? start;
  });
};

/** Syllable parts of a word (cumulative prefixes, the last is the whole word): "in", "inside". */
export function ilhamV5Chunks(text: string): string[] {
  const cs = wordChunks(text);
  return cs.length ? cs.map((c) => c.text) : [text];
}

/** Does a word type in syllable by syllable (long enough in letters and in sung time)? */
export function ilhamV5SplitsWord(s: Pick<IlhamV5Settings, 'syllables'> & Partial<Pick<IlhamV5Settings, 'syllableMinLetters' | 'syllableMinSec'>>, text: string, sungSec: number): boolean {
  if (!s.syllables) return false;
  const letters = text.replace(/[^\p{L}\p{N}]/gu, '').length;
  return letters >= (s.syllableMinLetters ?? ILHAM_V5_DEFAULTS.syllableMinLetters) && sungSec >= (s.syllableMinSec ?? ILHAM_V5_DEFAULTS.syllableMinSec);
}

/** Splits long lines into balanced parts of at most `maxWords` words. */
export function ilhamV5ChunkWords<T>(words: T[], maxWords: number): T[][] {
  const m = Math.max(1, Math.floor(maxWords));
  if (words.length <= m) return [words];
  const n = Math.ceil(words.length / m);
  const size = Math.ceil(words.length / n);
  const out: T[][] = [];
  for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size));
  return out;
}

/**
 * Builds the segments: each lyric line (cut to maxWords) is one segment; every word (and, with
 * syllables on, every syllable) is a step. A segment stays until the next one starts, or `holdSec`
 * after its last word (then it fades).
 */
export function planIlhamV5(lines: LyricLine[], s: Pick<IlhamV5Settings, 'maxWords' | 'syllables' | 'holdSec'> & Partial<Pick<IlhamV5Settings, 'syllableMinLetters' | 'syllableMinSec' | 'reveal'>>, durationSec = 0, stepFn: IlhamV5StepFn = defaultStepFn, fin?: IlhamV5FinisherPlan): IlhamV5Seg[] {
  type Raw = { text: string; start: number; end: number; holdEnd?: number };
  const parts: Array<{ ws: Raw[]; timed: boolean }> = [];
  const mode: IlhamV5Reveal = s.reveal ?? 'word';
  // the shared word finisher: "typing" replaces the syllable steps with the finisher's own steps
  // ("per-" -> "perfect-" -> "perfection"), "line-end" puts the mark on each line's last word
  const typing = fin && fin.mode === 'typing' && fin.sym ? { sym: fin.sym, keep: fin.keepMark === true } : null;
  const lineEnd = fin && fin.mode === 'line-end' && fin.sym ? fin.sym : '';
  const sorted = (Array.isArray(lines) ? lines : []).filter((l) => l && typeof l.start === 'number' && Number.isFinite(l.start)).slice().sort((a, b) => a.start - b.start);
  for (const line of sorted) {
    let words: Raw[] = (Array.isArray(line.words) ? line.words : [])
      .filter((w) => w && typeof w.text === 'string' && w.text.trim() && Number.isFinite(w.start))
      .map((w) => ({
        text: w.text.trim(),
        start: w.start,
        end: Number.isFinite(w.sungEnd ?? w.end) ? ((w.sungEnd ?? w.end) as number) : w.start + 0.3,
        holdEnd: Number.isFinite(w.end) ? w.end : undefined,
      }));
    const timed = words.length > 0;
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
    if (lineEnd && words.length) {
      const lastW = words[words.length - 1];
      lastW.text = lineEndWordText(lastW.text, lineEnd);
    }
    for (const c of ilhamV5ChunkWords(words, s.maxWords)) if (c.length) parts.push({ ws: c, timed });
  }

  const segs: IlhamV5Seg[] = [];
  let lastReveal = Number.NEGATIVE_INFINITY;
  parts.forEach(({ ws, timed }, i) => {
    const steps: IlhamV5Step[] = [];
    // a typing word finisher types each word in by syllables, so the line always reveals word by word
    const byWord = typing ? true : ilhamV5RevealsByWord(mode, ws.map((w) => w.start), timed);
    if (!byWord) {
      // the whole line at once, at its first word
      const start = Math.max(ws[0].start, lastReveal + ILHAM_V5_MIN_GAP);
      steps.push({ t: start, word: ILHAM_V5_WHOLE_LINE, chars: 0 });
      lastReveal = start;
      const words = ws.map((w) => ({ text: w.text, start: Math.max(w.start, start), end: Math.max(Math.max(w.start, start) + 0.05, w.end) }));
      const last = ws[ws.length - 1];
      const lastEnd = Math.max(words[words.length - 1].end, start);
      segs.push({ index: i, words, steps, start, until: Math.max(lastEnd + s.holdSec, Math.min(last.holdEnd ?? Number.NEGATIVE_INFINITY, lastEnd + 6)), backToBack: false, byWord: false });
      return;
    }
    const words = ws.map((w, wi) => {
      const start = Math.max(w.start, lastReveal + ILHAM_V5_MIN_GAP);
      const end = Math.max(start + 0.05, w.end);
      if (typing) {
        // the shared finisher's steps: every step but the last carries the mark, the last is the
        // finished word (with the mark too when Keep mark is on); a one-syllable word lands whole
        const sched = typingSchedule(w.text, start, end, typing.sym, typing.keep);
        if (sched) {
          let t0 = start;
          sched.texts.forEach((txt, j) => {
            const t = Math.max(sched.times[j] ?? start, lastReveal + ILHAM_V5_MIN_GAP);
            if (j === 0) t0 = t;
            const core = typing.sym && txt.endsWith(typing.sym) ? txt.slice(0, txt.length - typing.sym.length) : txt;
            steps.push({ t, word: wi, chars: Array.from(core).length, text: txt });
            lastReveal = t;
          });
          return { text: sched.texts[sched.texts.length - 1], start: t0, end };
        }
        const prev = steps[steps.length - 1];
        const t = prev && start <= prev.t + 1e-9 ? prev.t + ILHAM_V5_MIN_GAP : start;
        steps.push({ t, word: wi, chars: Array.from(w.text).length });
        lastReveal = t;
        return { text: w.text, start: t, end };
      }
      const chunks = ilhamV5SplitsWord(s, w.text, end - start) ? ilhamV5Chunks(w.text) : [w.text];
      const times = chunks.length > 1 ? stepFn(chunks, start, end) : [start];
      chunks.forEach((c, j) => {
        let t = j === 0 ? start : Math.max(times[j] ?? start, lastReveal + ILHAM_V5_MIN_GAP);
        const prev = steps[steps.length - 1];
        if (j > 0 && prev && t <= prev.t + 1e-9) t = prev.t + ILHAM_V5_MIN_GAP;
        const chars = Array.from(c).length;
        steps.push({ t, word: wi, chars });
        lastReveal = t;
      });
      return { text: w.text, start, end };
    });
    const last = ws[ws.length - 1];
    const lastEnd = Math.max(words[words.length - 1].end, steps[steps.length - 1].t);
    segs.push({
      index: i,
      words,
      steps,
      start: steps[0].t,
      until: Math.max(lastEnd + s.holdSec, Math.min(last.holdEnd ?? Number.NEGATIVE_INFINITY, lastEnd + 6)),
      backToBack: false,
      byWord: true,
    });
  });
  for (let i = 0; i < segs.length; i++) {
    const next = segs[i + 1];
    if (next && segs[i].until >= next.start - 1e-6) {
      segs[i].until = Math.max(segs[i].start + ILHAM_V5_MIN_GAP, next.start);
      segs[i].backToBack = true;
    } else if (!next && durationSec > 0) {
      segs[i].until = Math.min(segs[i].until, durationSec + 1);
    }
  }
  return segs;
}

// ---- auto invert ----------------------------------------------------------------------------------------

/**
 * The times the colours swap (auto invert): with Invert by = word every reveal step is one swap —
 * each word, each syllable as it types in and each word-finisher step; with Invert by = line every
 * line (each part of a long line) swaps at its start. Sorted song-wide; swaps closer than
 * ILHAM_V5_MIN_GAP are dropped (two swaps in one frame would cancel and flicker). The first swap
 * is the first word: it stays normal, the next word is inverted, and so on.
 */
export function ilhamV5InvertBeats(segs: readonly IlhamV5Seg[], invertBy: IlhamV5InvertBy): number[] {
  const all: number[] = [];
  for (const seg of segs) {
    if (invertBy === 'line') all.push(seg.start);
    else for (const st of seg.steps) all.push(st.t);
  }
  all.sort((a, b) => a - b);
  const out: number[] = [];
  for (const t of all) {
    if (!Number.isFinite(t)) continue;
    if (!out.length || t - out[out.length - 1] >= ILHAM_V5_MIN_GAP - 1e-9) out.push(t);
  }
  return out;
}

/** Swaps so far at t (0 before the first beat). */
export function ilhamV5InvertCount(beats: readonly number[], t: number): number {
  let lo = 0;
  let hi = beats.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (beats[m] <= t + 1e-9) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/** Inverted at t? The first word is normal, the next inverted, and so on (carries across lines). */
export function ilhamV5InvertedAt(beats: readonly number[], t: number): boolean {
  const n = ilhamV5InvertCount(beats, t);
  return n > 0 && n % 2 === 0;
}

/** The segment on screen at t (-1 = none). */
export function ilhamV5SegAt(segs: readonly IlhamV5Seg[], t: number): number {
  let lo = 0;
  let hi = segs.length - 1;
  let found = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (segs[m].start <= t + 1e-9) {
      found = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  if (found < 0) return -1;
  return t < segs[found].until ? found : -1;
}

/** Index of the last step landed at t (-1 before the first). */
export function ilhamV5StepAt(seg: IlhamV5Seg, t: number): number {
  let k = -1;
  for (let i = 0; i < seg.steps.length; i++) {
    if (seg.steps[i].t <= t + 1e-9) k = i;
    else break;
  }
  return k;
}

/** Characters shown of each word after step k (0 = not yet). */
export function ilhamV5CharsAt(seg: IlhamV5Seg, k: number): number[] {
  const chars = seg.words.map(() => 0);
  for (let i = 0; i <= k && i < seg.steps.length; i++) {
    const st = seg.steps[i];
    if (st.word === ILHAM_V5_WHOLE_LINE) seg.words.forEach((w, j) => (chars[j] = Array.from(w.text).length));
    else chars[st.word] = st.chars;
  }
  return chars;
}

const MARKS: Record<IlhamV5Mark, string> = { dash: '\u2013', hyphen: '-', tilde: '~', none: '' };

/** The text shown for a word: its first `chars` characters, the mark after a part-sung word. */
export function ilhamV5PartText(text: string, chars: number, mark: IlhamV5Mark): string {
  const a = Array.from(text);
  if (chars >= a.length) return text;
  if (chars <= 0) return '';
  const part = a.slice(0, chars).join('').replace(/[\s\-\u2013\u2014]+$/, '');
  return part + MARKS[mark];
}

/** Straight apostrophes / quotes to curly ones (i'm -> i’m, "hey" -> “hey”). */
export function ilhamV5Curly(text: string): string {
  return text
    .replace(/(^|[\s(\[{])"/g, '$1\u201C')
    .replace(/"/g, '\u201D')
    .replace(/(^|[\s(\[{])'/g, '$1\u2018')
    .replace(/'/g, '\u2019');
}

export function ilhamV5Case(text: string, c: IlhamV5Case): string {
  return c === 'lower' ? text.toLowerCase() : c === 'upper' ? text.toUpperCase() : text;
}

// ---- motion ------------------------------------------------------------------------------------------

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);

/** Resting size of the block after step k (1 = small). */
export function ilhamV5StepScale(s: Pick<IlhamV5Settings, 'popMode' | 'popScale' | 'startBig'>, k: number): number {
  if (s.popMode !== 'alternate' || k < 0) return 1;
  // shared with the Text size alternator effect (sizeAlternator.ts)
  return alternateStepScale({ small: 1, big: s.popScale / 100, startBig: s.startBig }, k);
}

/** Size of the block at `dt` s after step k landed. */
export function ilhamV5ScaleAt(s: Pick<IlhamV5Settings, 'popMode' | 'popScale' | 'popSec' | 'startBig'>, k: number, dt: number): number {
  const big = s.popScale / 100;
  if (s.popMode === 'off') return 1;
  if (s.popMode === 'pop') {
    // every step lands big and settles back to the small size
    if (s.popSec <= 0) return 1;
    return big + (1 - big) * easeOutCubic(dt / Math.max(0.01, s.popSec * 4));
  }
  return alternateScaleAt({ small: 1, big, startBig: s.startBig, sec: s.popSec }, k, dt);
}

const STRETCH_MIN_SEC = 0.06;
const STRETCH_SPAN_SEC = 0.56;

/**
 * Smoothness -> stretch timing: back to normal by `sec` = 0.06 + 0.56 (s/100)^1.5 s (25 -> 0.13 s, the
 * reference; 100 -> 0.62 s), held at the peak for `hold` = sec x 0.5 x (1 - s/100) (25 -> ~0.05 s),
 * and eased back with a curve that goes from the reference's fast quadratic snap (up to 25) to a
 * soft ease-in-out (100).
 */
export function ilhamV5StretchTiming(smooth: number): { hold: number; sec: number; soft: number } {
  const k = clamp01(smooth / 100);
  const sec = STRETCH_MIN_SEC + STRETCH_SPAN_SEC * Math.pow(k, 1.5);
  return { sec, hold: sec * 0.5 * (1 - k), soft: clamp01((smooth - 25) / 75) };
}

/** Stretch envelope 0..1 at `dt` s after the line's first word landed (1 = at the peak, 0 = normal). */
export function ilhamV5StretchEnvelope(s: Pick<IlhamV5Settings, 'stretchOn' | 'stretchSmooth'>, dt: number): number {
  if (!s.stretchOn || dt < 0) return 0;
  const tm = ilhamV5StretchTiming(s.stretchSmooth);
  if (dt >= tm.sec) return 0;
  if (dt < tm.hold) return 1;
  const u = clamp01((dt - tm.hold) / Math.max(0.005, tm.sec - tm.hold));
  return (1 - tm.soft) * Math.pow(1 - u, 2) + tm.soft * (0.5 + 0.5 * Math.cos(Math.PI * u));
}

/** First-word stretch: width / height multipliers at `dt` s after the line's first word landed (1 = normal). */
export function ilhamV5StretchAt(s: Pick<IlhamV5Settings, 'stretchOn' | 'stretchX' | 'stretchY' | 'stretchSmooth'>, dt: number): { x: number; y: number } {
  const e = ilhamV5StretchEnvelope(s, dt);
  if (e <= 0) return { x: 1, y: 1 };
  return { x: 1 + (s.stretchX - 1) * e, y: 1 + (s.stretchY - 1) * e };
}

/** Smear strength 0..1 of a step at `dt` s after it landed (1 = full, at the step). */
export function ilhamV5SmearAt(s: Pick<IlhamV5Settings, 'typeOn' | 'typeSec'>, dt: number): number {
  if (!s.typeOn || dt < 0 || dt >= s.typeSec) return 0;
  return 1 - dt / s.typeSec;
}

/** Pre-smear 0..1 of the words already shown, `before` s ahead of the next step (0 = none). */
export function ilhamV5PreSmearAt(s: Pick<IlhamV5Settings, 'typeOn' | 'typePre'>, before: number): number {
  if (!s.typeOn || s.typePre <= 0 || before <= 0 || before > s.typePre) return 0;
  return 1 - before / s.typePre;
}

/** Exit: 0 (none) .. 1 (gone) and how much of it is smear (back to back) or fade. */
export function ilhamV5ExitAt(s: Pick<IlhamV5Settings, 'exitOn' | 'exitSec' | 'fadeOutSec'>, seg: Pick<IlhamV5Seg, 'until' | 'backToBack'>, t: number): { smear: number; alpha: number } {
  const left = seg.until - t;
  if (seg.backToBack) {
    if (!s.exitOn || left >= s.exitSec) return { smear: 0, alpha: 1 };
    const k = clamp01(1 - left / s.exitSec);
    return { smear: 0.5 + 0.5 * k, alpha: 1 - 0.25 * k };
  }
  if (s.fadeOutSec <= 0 || left >= s.fadeOutSec) return { smear: 0, alpha: 1 };
  const k = clamp01(1 - left / s.fadeOutSec);
  return { smear: s.exitOn ? 0.35 * k : 0, alpha: 1 - k };
}

/** Smear direction of step k of segment `seg` ('mixed': about one in six steps goes vertical). */
export function ilhamV5SmearVertical(s: Pick<IlhamV5Settings, 'smearDir' | 'seed'>, seg: number, k: number): boolean {
  if (s.smearDir === 'vertical') return true;
  if (s.smearDir === 'horizontal') return false;
  return ilhamV5Hash(s.seed, seg * 131 + k, 7) < 1 / 6;
}

// ---- layout ----------------------------------------------------------------------------------------------

/** Reference geometry at unit 1 (720 px tall 4:3 frame). */
export const ILHAM_V5_GEOM = {
  /** Text em (px) at size 100 %. */
  em: 69,
  /** Reference frame width the row width % is of. */
  refW: 960,
  /** New-part smear length at 100 % (px). */
  typeSmear: 58,
  /** Old text smear at 100 % (px). */
  lineSmear: 17,
  /** Watermark em (px). */
  wmEm: 17,
};

/** Size unit: 1 at 960x720; the height in landscape, the width in portrait. */
export function ilhamV5Unit(W: number, H: number): number {
  return Math.max(0.05, Math.min(H / 720, W / 960));
}

/**
 * Where ilham v5's instrumental gap symbol sits (frame px): the centre of the text block the style
 * draws its lyrics around, (textX % of the width, textY % of the height), at the style's own lyric
 * size (textSize % of the 69 px reference em, scaled by ilhamV5Unit): the default 130 % is 1.3x the
 * lyric letters, so the symbol is never huge next to this style's small text.
 */
export function ilhamV5GapSymbolPlace(s: Pick<IlhamV5Settings, 'textX' | 'textY' | 'textSize'>, W: number, H: number): GapSymbolPlace {
  const em = ILHAM_V5_GEOM.em * ilhamV5Unit(W, H) * (s.textSize / 100);
  return { cx: (s.textX / 100) * W, cy: (s.textY / 100) * H, unit: gapSymbolEmUnit(em) };
}

/**
 * Balanced rows: the fewest rows (no more than needed) with every row within `maxW`, and among
 * those, the split whose widest row is narrowest, where a row holding more words than the row
 * under it costs 9 % of maxW per extra word (the reference puts the shorter half on top: "i can fix
 * / all those lies", "but i'm / smiling for you", but "my love is / dying inside"). Ties: the later
 * rows longer. A word wider than maxW gets a row of its own. Returns word index rows.
 */
export function ilhamV5Rows(widths: number[], space: number, maxW: number): number[][] {
  const n = widths.length;
  if (n === 0) return [];
  const rowW = (a: number, b: number) => {
    let w = 0;
    for (let i = a; i < b; i++) w += widths[i] + (i > a ? space : 0);
    return w;
  };
  if (rowW(0, n) <= maxW) return [Array.from({ length: n }, (_, i) => i)];
  for (let rows = 2; rows <= n; rows++) {
    let best: number[] | null = null;
    let bestMax = Infinity;
    let bestTail = -Infinity;
    const cuts: number[] = [];
    const rec = (from: number, left: number) => {
      if (left === 1) {
        const all = [0, ...cuts, n];
        let mx = 0;
        let ok = true;
        for (let r = 0; r < all.length - 1; r++) {
          const w = rowW(all[r], all[r + 1]);
          if (w > maxW && all[r + 1] - all[r] > 1) ok = false;
          mx = Math.max(mx, w);
        }
        if (!ok) return;
        for (let r = 0; r < all.length - 2; r++) {
          const extra = all[r + 1] - all[r] - (all[r + 2] - all[r + 1]);
          if (extra > 0) mx += extra * 0.09 * maxW;
        }
        const tail = rowW(all[all.length - 2], n);
        if (mx < bestMax - 1e-6 || (Math.abs(mx - bestMax) <= 1e-6 && tail > bestTail)) {
          bestMax = mx;
          bestTail = tail;
          best = cuts.slice();
        }
        return;
      }
      for (let c = from + 1; c <= n - left + 1; c++) {
        cuts.push(c);
        rec(c, left - 1);
        cuts.pop();
      }
    };
    rec(0, rows);
    if (best) {
      const all = [0, ...(best as number[]), n];
      const out: number[][] = [];
      for (let r = 0; r < all.length - 1; r++) out.push(Array.from({ length: all[r + 1] - all[r] }, (_, i) => all[r] + i));
      return out;
    }
  }
  return widths.map((_, i) => [i]);
}

/** Measured widths of a line's words (and a space) at text size `em`. */
export type IlhamV5Fit = (em: number) => { widths: number[]; space: number };

/**
 * Fits a line into rows (pure; the renderer passes its canvas measuring): the fewest balanced rows
 * within the row width (never more than the line needs, so a short line is one row); more than
 * maxRows -> the rows widen up to the frame's usable width; still too many, too wide or too tall
 * (rows x row pitch x the big size over 85 % of the frame height) -> the text gets smaller.
 */
export function ilhamV5FitRows(
  fit: IlhamV5Fit,
  o: { em: number; rowMax: number; maxRows: number; maxBlockW: number; frameH: number; lineGap: number; popMax: number }
): { rows: number[][]; em: number; rowMax: number; widths: number[]; space: number } {
  let em = o.em;
  let m = fit(em);
  let rowMax = Math.min(o.maxBlockW, o.rowMax);
  let rows = ilhamV5Rows(m.widths, m.space, rowMax);
  while (rows.length > o.maxRows && rowMax < o.maxBlockW - 1) {
    rowMax = Math.min(o.maxBlockW, rowMax * 1.15);
    rows = ilhamV5Rows(m.widths, m.space, rowMax);
  }
  for (let guard = 0; guard < 24; guard++) {
    const widest = Math.max(0, ...rows.map((r) => r.reduce((a, i, j) => a + m.widths[i] + (j ? m.space : 0), 0)));
    const tooWide = widest * o.popMax > o.maxBlockW;
    const tooTall = rows.length > o.maxRows || em * (o.lineGap / 100) * rows.length * o.popMax > o.frameH * 0.85;
    if (!tooWide && !tooTall) break;
    em *= 0.88;
    m = fit(em);
    rows = ilhamV5Rows(m.widths, m.space, rowMax);
  }
  return { rows, em, rowMax, widths: m.widths, space: m.space };
}

// ---- fonts ---------------------------------------------------------------------------------------------

/** Every face ilham v5 draws with by default (the library and the preview wait for these). */
export const ILHAM_V5_FONT_LOADS: readonly string[] = ['400 64px "Liberation Sans Narrow"', '400 32px "Cadence Arial"'];

/** Font loads for a style's chosen face (an uploaded one included). */
export function ilhamV5FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'ilhamV5'> | null | undefined): string[] {
  if (style?.animationStyle !== 'ilham-v5') return [];
  const s = ilhamV5Settings(style);
  const out = new Set<string>(ILHAM_V5_FONT_LOADS);
  const f = ILHAM_V5_FONTS.find((x) => x.id === s.font);
  if (f) out.add(f.load);
  else if (s.font.startsWith('custom:')) out.add(`400 64px "${s.font.slice(7).replace(/"/g, '')}"`);
  return [...out];
}
