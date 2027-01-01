/**
 * "riri v3": pure (DOM-free, unit-tested) logic. Separate from riri v1 (CD player) and riri v2
 * (navy serif + ridges).
 *
 * Measured frame by frame on the reference clips 1000032851 / 1000032852 (1280x720, 30 fps);
 * analysis in work/review16/riri3/:
 *  - Background: flat colours that swap on EVERY new word (hard cut, no fade): navy #00032A and a
 *    mint that flickers between #C9E3DF and #D6EFEC every 2 frames (15 Hz). Before the first lyric
 *    the colours swap on their own about every 0.65 s (31, 22, 18, 20, 18, 21, 19 frames).
 *    The text is always the other colour: #00062A on mint, #DAF0EE on navy.
 *  - At a section change (clip 1 after 2 lines, clip 2 after 4 lines) the background becomes the
 *    user's background video (a dark night drive) and stays; text is the light mint-white there.
 *  - Lyrics: Arial Narrow look (x-height / cap 0.77), regular, centred, cap height 57.5 px at 720p
 *    (font ~0.116 x the short side), 95 % of Liberation Sans Narrow width, rows centred at x 50.6 %, baseline pitch 1.065 em,
 *    rows wrap at ~7.2 em ("Levanta las manos / para que te vean"). Words pop in one at a time (no
 *    fade, no bounce); each row stays centred on the words already shown, the block stays centred on
 *    the frame (cap-middle). About one word per line is italic ("que", "girls", "(asi)").
 *  - Stretch glitch (only at section starts: the first lyric and the first line on the video):
 *    the old line blows up from its centre for 4 frames before the new line
 *      exit  scaleX 1.34, 1.61, 1.88, 2.15   scaleY ~3.7, 7, 10, 13   (frame 1 also keeps the normal copy)
 *    and the new line's first word lands stretched and settles in 4 frames
 *      entry scaleX 2.4, 2.02, 1.87, 1.82    scaleY ~13, 6.8, 3.2, 1.97 -> 1
 *    centred ~2 % of the height below the text; on entry frame 0 the background is still the old one.
 *  - Symbol: an outlined ringed planet with a moon (ring 0.107 x short side wide, planet r 0.0354),
 *    centre x 50 %, y 92 %, spinning flat (no 3D: its aspect stays 0.63-0.68) counter-clockwise at a
 *    steady 86 deg/s (4.2 s a turn); it rises in from below at the start (0.3 s). Lines #CDD3F4,
 *    ~1.4 px at 720p, with the same navy outline as the type (so they read as double dark lines on mint).
 *  - The type has a ~3 px navy outline too: invisible on navy, it makes the mint frames' type heavier.
 *  - Watermark "@handle": small (~0.036 x short side), same font and colour, centred ~0.6 em under
 *    the lyric baseline, shown for ~0.6 s about 0.5 s into some lines. Blank by default here.
 *
 * Everything is a pure function of the lyrics + time, so the preview and the export match.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { sharedFont } from './fontCatalogue';

export const RIRI3_VERSION = 1;
/** Reference frame rate: the glitch frames are stepped at this rate. */
export const RIRI3_FPS = 30;

export type Riri3VideoMode = 'after' | 'alternate' | 'always' | 'never';
export type Riri3GlitchMode = 'sections' | 'lines' | 'off';
export type Riri3Font = 'narrow' | 'arial' | string; // 'custom:<family>' for an uploaded font

export interface Riri3Palette {
  id: string;
  label: string;
  dark: string;
  light: string;
  /** The light colour's flicker shade (every other 2 frames). */
  light2: string;
  textOnDark: string;
  textOnLight: string;
}

export const RIRI3_PALETTES: Riri3Palette[] = [
  { id: 'navy-mint', label: 'Navy / Mint', dark: '#00032A', light: '#C9E3DF', light2: '#D6EFEC', textOnDark: '#DAF0EE', textOnLight: '#00062A' },
  { id: 'ink-lilac', label: 'Ink / Lilac', dark: '#0D0628', light: '#D6CCEB', light2: '#E2DAF3', textOnDark: '#E6DFF4', textOnLight: '#0D0628' },
  { id: 'black-white', label: 'Black / White', dark: '#050505', light: '#E4E4E4', light2: '#F0F0F0', textOnDark: '#F0F0F0', textOnLight: '#060606' },
  { id: 'wine-blush', label: 'Wine / Blush', dark: '#2A0612', light: '#EBCFD4', light2: '#F4DDE1', textOnDark: '#F5E0E4', textOnLight: '#2A0612' },
  { id: 'forest-sage', label: 'Forest / Sage', dark: '#06180F', light: '#CCDCCB', light2: '#D9E7D8', textOnDark: '#DDEADC', textOnLight: '#06180F' },
  { id: 'cocoa-peach', label: 'Cocoa / Peach', dark: '#1E0E06', light: '#EFD0BC', light2: '#F6DDCC', textOnDark: '#F7E0D2', textOnLight: '#1E0E06' },
  { id: 'midnight-sky', label: 'Midnight / Sky', dark: '#020A1F', light: '#C7DAEE', light2: '#D5E5F5', textOnDark: '#DCE9F6', textOnLight: '#020A1F' },
  { id: 'plum-butter', label: 'Plum / Butter', dark: '#1D0722', light: '#EDE3BC', light2: '#F5EDCD', textOnDark: '#F5EED3', textOnLight: '#1D0722' },
];

export interface Riri3Settings {
  v: number;
  palette: string;
  dark: string;
  light: string;
  light2: string;
  textOnDark: string;
  textOnLight: string;
  /** Mint flicker between the two light shades every 2 frames (reference: on). */
  flicker: boolean;
  /** The first lyric word lands on the light colour (reference: yes). */
  startLight: boolean;
  /** Swap the colours on every new word (reference: yes). */
  flipOnWords: boolean;
  /** With no lyric on screen, the colours swap every this many seconds (0 = never). Reference 0.65. */
  idleFlipSec: number;

  /** When the background video takes over. */
  videoMode: Riri3VideoMode;
  /** Lines on flat colours before the video (and section length for 'alternate'). Reference 2-4. */
  colourLines: number;
  /** 'alternate' only: lines on the video before the colours come back. */
  videoLines: number;
  /** The background video / GIF the user picked (stored on the device, assetStore). */
  bgMediaId: string;
  bgMediaKind: '' | 'video' | 'gif';
  bgMediaName: string;
  /** Darken the video, 0-80 %. Reference 0 (the user's own video). */
  videoDim: number;

  font: Riri3Font;
  /** Lyric size, 100 = reference (cap height 8 % of the short side). */
  textSize: number;
  /** Letter width, % of the font's own width. Reference 95 (of Liberation Sans Narrow / Arial Narrow). */
  textWidth: number;
  /** Row width before wrapping, in em. Reference 7.2. */
  rowEm: number;
  /** Row spacing, % of the font size. Reference 106.5. */
  lineGap: number;
  /** Height of the lyric block centre, % of the frame. Reference 50. */
  textY: number;
  /** Across: the rows' centre, % of the width. Reference 50.6 (its text sits ~8 px right of centre at 1280). */
  textX: number;
  /** Italic words, % of each line's words (rounded; never the first word). Reference ~15 (one in a 7-word line). */
  italicChance: number;
  /**
   * Dark outline around the letters and the symbol, % of the reference (a ~3 px navy stroke at 720p).
   * It only shows on the light colour (navy on navy is invisible), where it makes the type look heavier.
   */
  outline: number;
  /** Most words per lyric screen before a line is split. */
  maxWords: number;
  /** One frame where the previous word layout shows under the new one (reference has it; off = steady). */
  ghostFrame: boolean;

  glitch: Riri3GlitchMode;
  /** Glitch strength, 100 = reference. */
  glitchAmount: number;
  /** Frames (at 30 fps) for the blow-up out and for the settle in. Reference 4. */
  glitchFrames: number;
  /** A line after this many silent seconds also lands with the glitch (0 = off). */
  glitchAfterGapSec: number;

  symbol: boolean;
  /** Line colour of the symbol (reference: a lavender white #CDD3F4). */
  symbolColor: string;
  symbolSize: number;
  /** Symbol centre height, % of the frame. Reference 92. */
  symbolY: number;
  /** Spin speed in degrees per second (reference 86). */
  symbolSpeed: number;
  /** Spin direction (reference counter-clockwise). */
  symbolClockwise: boolean;
  /** Rise in from below at the start (reference: yes). */
  symbolRise: boolean;
  /** The planet mirrors (flips left-right) on every word and word-finisher step (default on). */
  mirrorOnSteps: boolean;

  /** Watermark handle, blank by default (the user types theirs). */
  wmText: string;
  /** Draw the watermark at all (blank text draws the creator handle; switch this off to hide it). */
  wmShow: boolean;
  /** Show it on every Nth line (0 = never). */
  wmEvery: number;
  /** Seconds it stays. Reference ~0.6. */
  wmSec: number;
  wmSize: number;
  seed: number;
}

export const RIRI3_DEFAULTS: Riri3Settings = {
  v: RIRI3_VERSION,
  palette: 'navy-mint',
  dark: '#00032A',
  light: '#C9E3DF',
  light2: '#D6EFEC',
  textOnDark: '#DAF0EE',
  textOnLight: '#00062A',
  flicker: true,
  startLight: true,
  flipOnWords: true,
  idleFlipSec: 0.65,
  videoMode: 'after',
  colourLines: 4,
  videoLines: 8,
  bgMediaId: '',
  bgMediaKind: '',
  bgMediaName: '',
  videoDim: 0,
  font: 'narrow',
  textSize: 100,
  textWidth: 95,
  rowEm: 7.2,
  lineGap: 106.5,
  textY: 50,
  textX: 50.6,
  italicChance: 15,
  outline: 100,
  maxWords: 8,
  ghostFrame: false,
  glitch: 'sections',
  glitchAmount: 100,
  glitchFrames: 4,
  glitchAfterGapSec: 2.5,
  symbol: true,
  symbolColor: '#CDD3F4',
  symbolSize: 100,
  symbolY: 92,
  symbolSpeed: 86,
  symbolClockwise: false,
  symbolRise: true,
  mirrorOnSteps: true,
  wmText: '',
  wmShow: true,
  wmEvery: 3,
  wmSec: 0.6,
  wmSize: 100,
  seed: 7,
};

/** Slider ranges (the panel and the clamping read the same table). */
export const RIRI3_SPEC = {
  idleFlipSec: { min: 0, max: 3, step: 0.05 },
  colourLines: { min: 0, max: 40, step: 1 },
  videoLines: { min: 1, max: 40, step: 1 },
  videoDim: { min: 0, max: 80, step: 1 },
  textSize: { min: 40, max: 200, step: 1 },
  textWidth: { min: 60, max: 130, step: 1 },
  rowEm: { min: 3, max: 14, step: 0.1 },
  lineGap: { min: 80, max: 160, step: 0.5 },
  textY: { min: 20, max: 80, step: 1 },
  textX: { min: 20, max: 80, step: 0.1 },
  italicChance: { min: 0, max: 100, step: 1 },
  outline: { min: 0, max: 300, step: 1 },
  maxWords: { min: 2, max: 16, step: 1 },
  glitchAmount: { min: 0, max: 200, step: 1 },
  glitchFrames: { min: 2, max: 8, step: 1 },
  glitchAfterGapSec: { min: 0, max: 10, step: 0.1 },
  symbolSize: { min: 30, max: 250, step: 1 },
  symbolY: { min: 55, max: 98, step: 0.5 },
  symbolSpeed: { min: 0, max: 360, step: 1 },
  wmEvery: { min: 0, max: 12, step: 1 },
  wmSec: { min: 0.2, max: 4, step: 0.1 },
  wmSize: { min: 40, max: 250, step: 1 },
} as const;
export type Riri3NumKey = keyof typeof RIRI3_SPEC;

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, k: Riri3NumKey, d: number) => {
  const sp = RIRI3_SPEC[k];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(sp.max, Math.max(sp.min, v)) : d;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);

/** The style's settings with every missing / broken field filled from the defaults. */
export function riri3Settings(style: Pick<LyricStyleConfig, 'riri3'> | null | undefined): Riri3Settings {
  const r = (style?.riri3 && typeof style.riri3 === 'object' ? style.riri3 : {}) as Record<string, unknown>;
  const D = RIRI3_DEFAULTS;
  const out: Riri3Settings = {
    v: RIRI3_VERSION,
    palette: typeof r.palette === 'string' && (r.palette === 'custom' || RIRI3_PALETTES.some((p) => p.id === r.palette)) ? r.palette : D.palette,
    dark: hex(r.dark, D.dark),
    light: hex(r.light, D.light),
    light2: hex(r.light2, D.light2),
    textOnDark: hex(r.textOnDark, D.textOnDark),
    textOnLight: hex(r.textOnLight, D.textOnLight),
    flicker: bool(r.flicker, D.flicker),
    startLight: bool(r.startLight, D.startLight),
    flipOnWords: bool(r.flipOnWords, D.flipOnWords),
    idleFlipSec: num(r.idleFlipSec, 'idleFlipSec', D.idleFlipSec),
    videoMode: oneOf(r.videoMode, ['after', 'alternate', 'always', 'never'] as const, D.videoMode),
    colourLines: Math.round(num(r.colourLines, 'colourLines', D.colourLines)),
    videoLines: Math.round(num(r.videoLines, 'videoLines', D.videoLines)),
    bgMediaId: typeof r.bgMediaId === 'string' ? r.bgMediaId.slice(0, 80) : '',
    bgMediaKind: r.bgMediaKind === 'video' || r.bgMediaKind === 'gif' ? r.bgMediaKind : '',
    bgMediaName: typeof r.bgMediaName === 'string' ? r.bgMediaName.slice(0, 120) : '',
    videoDim: num(r.videoDim, 'videoDim', D.videoDim),
    // 2026-12-31 any face of the one shared list (fontCatalogue.ts) too; 'narrow' / 'arial' stay the style's own ids
    font: typeof r.font === 'string' && (r.font === 'narrow' || r.font === 'arial' || sharedFont(r.font) !== null || /^custom:.{1,80}$/.test(r.font)) ? (r.font === 'narrow' || r.font === 'arial' ? r.font : (sharedFont(r.font)?.id ?? r.font)) : D.font,
    textSize: num(r.textSize, 'textSize', D.textSize),
    textWidth: num(r.textWidth, 'textWidth', D.textWidth),
    rowEm: num(r.rowEm, 'rowEm', D.rowEm),
    lineGap: num(r.lineGap, 'lineGap', D.lineGap),
    textY: num(r.textY, 'textY', D.textY),
    textX: num(r.textX, 'textX', D.textX),
    italicChance: num(r.italicChance, 'italicChance', D.italicChance),
    outline: num(r.outline, 'outline', D.outline),
    maxWords: Math.round(num(r.maxWords, 'maxWords', D.maxWords)),
    ghostFrame: bool(r.ghostFrame, D.ghostFrame),
    glitch: oneOf(r.glitch, ['sections', 'lines', 'off'] as const, D.glitch),
    glitchAmount: num(r.glitchAmount, 'glitchAmount', D.glitchAmount),
    glitchFrames: Math.round(num(r.glitchFrames, 'glitchFrames', D.glitchFrames)),
    glitchAfterGapSec: num(r.glitchAfterGapSec, 'glitchAfterGapSec', D.glitchAfterGapSec),
    symbol: bool(r.symbol, D.symbol),
    symbolColor: hex(r.symbolColor, D.symbolColor),
    symbolSize: num(r.symbolSize, 'symbolSize', D.symbolSize),
    symbolY: num(r.symbolY, 'symbolY', D.symbolY),
    symbolSpeed: num(r.symbolSpeed, 'symbolSpeed', D.symbolSpeed),
    symbolClockwise: bool(r.symbolClockwise, D.symbolClockwise),
    symbolRise: bool(r.symbolRise, D.symbolRise),
    mirrorOnSteps: bool(r.mirrorOnSteps, D.mirrorOnSteps),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmShow: bool(r.wmShow, D.wmShow),
    wmEvery: Math.round(num(r.wmEvery, 'wmEvery', D.wmEvery)),
    wmSec: num(r.wmSec, 'wmSec', D.wmSec),
    wmSize: num(r.wmSize, 'wmSize', D.wmSize),
    seed: typeof r.seed === 'number' && Number.isFinite(r.seed) ? Math.round(Math.min(99999, Math.max(0, r.seed))) : D.seed,
  };
  return out;
}

/** The colours in use: the chosen combo, or the custom colours. */
export function riri3Colors(s: Riri3Settings): Omit<Riri3Palette, 'id' | 'label'> {
  const p = RIRI3_PALETTES.find((x) => x.id === s.palette);
  if (p) return { dark: p.dark, light: p.light, light2: p.light2, textOnDark: p.textOnDark, textOnLight: p.textOnLight };
  return { dark: s.dark, light: s.light, light2: s.light2, textOnDark: s.textOnDark, textOnLight: s.textOnLight };
}

// ---- deterministic hash ------------------------------------------------------------------------

export function riri3Hash(seed: number, a: number, b = 0): number {
  let h = Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((a | 0) + 0x632be5ab, 0xc2b2ae35) ^ Math.imul((b | 0) + 0x27d4eb2f, 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

// ---- Plan ---------------------------------------------------------------------------------------

export interface Riri3Word {
  text: string;
  start: number;
  /** Sung end (word finisher timing). */
  end?: number;
  /**
   * Word finisher ("typing", per-word swaps on): when each of its steps shows ("per-", "perfect-",
   * "perfection"), spaced like the colour swaps. Absent: the finisher's own schedule.
   */
  steps?: number[];
  italic: boolean;
}

export interface Riri3Phrase {
  index: number;
  words: Riri3Word[];
  /** First word start. */
  start: number;
  /** When it leaves the screen (next phrase's start, or its end + hold). */
  until: number;
  /** Background of this phrase: the user's video or the flat colours. */
  video: boolean;
  /** Lands with the stretch glitch. */
  glitchIn: boolean;
  /** Blows up before the next phrase (the next lands with the glitch while this one is still up). */
  glitchOut: boolean;
  /** Shows the watermark under it. */
  watermark: boolean;
}

export interface Riri3Plan {
  phrases: Riri3Phrase[];
  /** Times the flat colours swap (sorted). */
  flips: number[];
  /**
   * Swaps up to and including the first lyric word's swap: the colours are counted from there, so
   * the first word always lands on the chosen colour whatever the intro did (both references land
   * their first word on mint).
   */
  anchor: number;
  /**
   * When the planet symbol mirrors ('Mirror symbols on each step'): every reveal event - each word
   * and each word-finisher step ("per-" -> "perfect~" -> "perfection") - at the time the renderer
   * shows it (sorted, one per instant).
   */
  mirrors: number[];
}

/** How long a line stays after its last word when the next is not right behind it. */
export const RIRI3_HOLD_SEC = 1.2;

/** Is the n-th lyric screen (0-based) on the video? */
export function riri3PhraseOnVideo(n: number, s: Pick<Riri3Settings, 'videoMode' | 'colourLines' | 'videoLines'>): boolean {
  switch (s.videoMode) {
    case 'never':
      return false;
    case 'always':
      return true;
    case 'alternate': {
      const c = Math.max(0, s.colourLines);
      const v = Math.max(1, s.videoLines);
      if (c === 0) return true;
      return n % (c + v) >= c;
    }
    default:
      return n >= Math.max(0, s.colourLines);
  }
}

/**
 * Which words of a line are italic: round(words x chance) of them, picked by the seed, never the
 * first word (the reference slants one word now and then: "que", "girls", "(asi)").
 */
export function riri3ItalicPick(count: number, chance: number, seed: number, line: number): number[] {
  if (count <= 0 || chance <= 0) return [];
  const pool = count > 1 ? Array.from({ length: count - 1 }, (_, i) => i + 1) : [0];
  const n = Math.min(pool.length, Math.round((count * chance) / 100));
  const ranked = pool.map((i) => ({ i, r: riri3Hash(seed, line, i) })).sort((a, b) => a.r - b.r);
  return ranked.slice(0, n).map((x) => x.i).sort((a, b) => a - b);
}

/** Splits long lines into screens of at most `maxWords` words (balanced halves). */
function chunkWords<T>(words: T[], maxWords: number): T[][] {
  if (words.length <= maxWords) return [words];
  const n = Math.ceil(words.length / maxWords);
  const size = Math.ceil(words.length / n);
  const out: T[][] = [];
  for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size));
  return out;
}

/**
 * `syllableSteps` (optional): the start times of a word's later syllable steps when the style's
 * "typing" word finisher brings it in by syllables. Each step swaps the colours too, like a word
 * (syllables count as beats).
 */
export function buildRiri3Plan(lines: LyricLine[], s: Riri3Settings, durationSec = 0, syllableSteps?: (text: string, start: number, end: number) => number[]): Riri3Plan {
  type Raw = { text: string; start: number; end: number };
  const screens: Raw[][] = [];
  const sorted = (Array.isArray(lines) ? lines : []).filter((l) => l && typeof l.start === 'number').slice().sort((a, b) => a.start - b.start);
  for (const line of sorted) {
    let words: Raw[] = (Array.isArray(line.words) ? line.words : [])
      .filter((w) => w && typeof w.text === 'string' && w.text.trim() && Number.isFinite(w.start))
      .map((w) => ({ text: w.text.trim(), start: w.start, end: Number.isFinite(w.sungEnd ?? w.end) ? (w.sungEnd ?? w.end) : w.start + 0.3, holdEnd: Number.isFinite(w.end) ? w.end : undefined }));
    if (!words.length) {
      // no word timings: spread the line's words over the line
      const toks = String(line.text || '').split(/\s+/).filter(Boolean);
      const span = Math.max(0.2, (line.end || line.start + 2) - line.start);
      words = toks.map((t, i) => ({ text: t, start: line.start + (span * i) / Math.max(1, toks.length), end: line.start + (span * (i + 1)) / Math.max(1, toks.length) }));
    }
    words.sort((a, b) => a.start - b.start);
    for (const chunk of chunkWords(words, Math.max(2, s.maxWords))) if (chunk.length) screens.push(chunk);
  }
  const phrases: Riri3Phrase[] = screens.map((ws, i) => ({
    index: i,
    words: ws.map((w, j) => ({ text: w.text, start: w.start, end: w.end, italic: riri3ItalicPick(ws.length, s.italicChance, s.seed, i).includes(j) })),
    start: ws[0].start,
    // display hold: the screen stays until the next one (clamped below), never shorter than before
    until: Math.max(ws[ws.length - 1].end + RIRI3_HOLD_SEC, (ws[ws.length - 1] as { holdEnd?: number }).holdEnd ?? Number.NEGATIVE_INFINITY),
    video: riri3PhraseOnVideo(i, s),
    glitchIn: false,
    glitchOut: false,
    watermark: s.wmEvery > 0 && i % s.wmEvery === s.wmEvery - 1,
  }));
  const fr = Math.max(2, s.glitchFrames) / RIRI3_FPS;
  for (let i = 0; i < phrases.length; i++) {
    const p = phrases[i];
    const next = phrases[i + 1];
    if (next) p.until = Math.min(Math.max(p.until, p.start + 0.1), next.start);
    else if (durationSec > 0) p.until = Math.max(p.until, durationSec + 1);
    if (s.glitch === 'off') continue;
    const prev = phrases[i - 1];
    const afterGap = !prev || (s.glitchAfterGapSec > 0 && p.start - prev.until >= s.glitchAfterGapSec - 1e-6);
    const sectionStart = !prev || prev.video !== p.video;
    p.glitchIn = s.glitch === 'lines' || sectionStart || afterGap;
  }
  for (let i = 0; i + 1 < phrases.length; i++) {
    const p = phrases[i];
    const next = phrases[i + 1];
    // blows up only when it is still on screen right before the next one lands
    p.glitchOut = next.glitchIn && p.until >= next.start - 1e-6 && next.start - fr > p.start;
  }

  // Colour swaps: every new word on the flat colours, and on their own while nothing is sung.
  const flips: number[] = [];
  const delay = 1 / RIRI3_FPS;
  if (s.flipOnWords) {
    for (const p of phrases) {
      if (p.video) continue;
      // every reveal event (each word, each word finisher syllable step "per-" -> "perfect-" ->
      // "perfection") is spaced to RIRI3_MIN_REVEAL_GAP so it lands on its own frame and takes its
      // own swap; the plan keeps the spaced times (word.start, word.steps) and the renderer draws
      // the text from them, so the text and the colours change on the same frame
      let prev = Number.NEGATIVE_INFINITY;
      p.words.forEach((w, j) => {
        const lead = j === 0 && p.glitchIn ? delay : 0;
        const startEv = Math.max(w.start + lead, prev + RIRI3_MIN_REVEAL_GAP);
        if (j > 0) w.start = startEv - lead;
        prev = j === 0 ? w.start + lead : startEv;
        // syllable steps from the shared timing on the word's (spaced) start and sung end, so the
        // renderer (which reads the same start) draws the same steps and none leaks past the word
        const raw = syllableSteps ? syllableSteps(w.text, w.start, w.end ?? Number.NaN).filter((st) => st > w.start + 1e-3) : [];
        const wEnd = Number.isFinite(w.end) ? (w.end as number) : Number.POSITIVE_INFINITY;
        const ev: number[] = [prev];
        const steps = [w.start];
        for (const st of raw) {
          const at = Math.min(Math.max(st, prev + RIRI3_MIN_REVEAL_GAP), Math.max(prev, wEnd));
          steps.push(at);
          ev.push(at);
          prev = at;
        }
        if (raw.length) w.steps = steps;
        // a step after the screen has gone is never seen: it takes no swap (it used to cancel the
        // next screen's swap)
        for (const e of ev) if (e < p.until - 1e-6 || j === 0) flips.push(e);
      });
    }
  }
  // the planet mirrors on every reveal event, on the time the text shows it: with per-word swaps the
  // spaced events above (the renderer draws the steps from w.start / w.steps), else each word's start
  // (+ the glitch-in frame) and its finisher's own steps
  const mirrorsRaw: number[] = [];
  for (const p of phrases) {
    p.words.forEach((w, j) => {
      const lead = j === 0 && p.glitchIn ? delay : 0;
      const ev = w.steps ? [w.steps[0] + lead, ...w.steps.slice(1)] : [w.start + lead, ...(syllableSteps ? syllableSteps(w.text, w.start, w.end ?? Number.NaN).filter((st) => st > w.start + 1e-3) : [])];
      for (const e of ev) if (Number.isFinite(e) && (e < p.until - 1e-6 || j === 0)) mirrorsRaw.push(e);
    });
  }
  mirrorsRaw.sort((a, b) => a - b);
  const mirrors: number[] = [];
  for (const x of mirrorsRaw) if (!mirrors.length || x - mirrors[mirrors.length - 1] > 1e-6) mirrors.push(x);
  if (s.idleFlipSec > 0) {
    const step = s.idleFlipSec;
    const gaps: Array<[number, number, boolean]> = [];
    const songEnd = Math.max(durationSec, phrases.length ? phrases[phrases.length - 1].until : 0);
    let cursor = 0;
    let videoBefore = s.videoMode === 'always';
    for (const p of phrases) {
      if (p.start > cursor) gaps.push([cursor, p.start, videoBefore]);
      cursor = Math.max(cursor, p.until);
      videoBefore = p.video;
    }
    if (songEnd > cursor) gaps.push([cursor, songEnd, videoBefore]);
    for (const [a, b, onVideo] of gaps) {
      if (onVideo) continue;
      // cap the count so a broken duration can never build a huge list
      for (let k = 1; k < 4000; k++) {
        const t = a + step * k;
        if (t >= b - 0.05) break;
        flips.push(t);
      }
    }
  }
  flips.sort((a, b) => a - b);
  // anchor: the first word's own swap (or 0 with no flat-colour words)
  let anchor = 0;
  const first = phrases.find((p) => !p.video);
  if (first && s.flipOnWords) {
    const ft = first.glitchIn ? first.start + delay : first.start;
    anchor = riri3FlipCount(flips, ft + 1e-9);
  }
  return { phrases, flips, anchor, mirrors };
}

/**
 * Shortest time between two reveal events when every one swaps the colours (s): one frame at 24 fps,
 * so at 24 fps and up two events never fall on the same frame (where their two swaps cancelled out:
 * before 2026-12-23 a word finisher's last syllable step, stretched to at least 0.07 s a step, often
 * landed on the next word's frame and the new text showed with no inversion).
 */
export const RIRI3_MIN_REVEAL_GAP = 1 / 24;

/** Number of colour swaps at or before t (binary search). */
export function riri3FlipCount(flips: number[], t: number): number {
  let lo = 0;
  let hi = flips.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (flips[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Light background at t (flat-colour sections). */
export function riri3BgLight(plan: Riri3Plan, s: Pick<Riri3Settings, 'startLight'>, t: number): boolean {
  const n = riri3FlipCount(plan.flips, t) - (plan.anchor ?? 0);
  return Math.abs(n) % 2 === 0 ? s.startLight : !s.startLight;
}

/** Index of the phrase on screen (or blowing up / landing) at t, or -1. */
export function riri3PhraseAt(plan: Riri3Plan, t: number): number {
  const ps = plan.phrases;
  let lo = 0;
  let hi = ps.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ps[mid].start <= t) {
      idx = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (idx < 0) return -1;
  return t < ps[idx].until ? idx : -1;
}

/** Is the background the video at t? (The switch lands one frame after a glitch entry, as measured.) */
export function riri3VideoAt(plan: Riri3Plan, s: Pick<Riri3Settings, 'videoMode'>, t: number): boolean {
  const ps = plan.phrases;
  let idx = -1;
  for (let lo = 0, hi = ps.length - 1; lo <= hi; ) {
    const mid = (lo + hi) >> 1;
    if (ps[mid].start <= t) {
      idx = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (idx < 0) return s.videoMode === 'always';
  const p = ps[idx];
  if (p.glitchIn && t < p.start + 1 / RIRI3_FPS) return idx > 0 ? ps[idx - 1].video : s.videoMode === 'always';
  return p.video;
}

// ---- Stretch glitch -----------------------------------------------------------------------------

/** Measured scales (30 fps frames). EXIT[k] is frame k+1 of the blow-up, ENTRY[k] frame k of the settle. */
export const RIRI3_EXIT = { sx: [1.34, 1.61, 1.88, 2.15], sy: [3.7, 7.0, 10.0, 13.0] };
export const RIRI3_ENTRY = { sx: [2.4, 2.02, 1.87, 1.82], sy: [13.0, 6.8, 3.2, 1.97] };
/** Glitch frames sit ~2 % of the height below the text centre. */
export const RIRI3_GLITCH_DROP = 0.02;

export interface Riri3Glitch {
  sx: number;
  sy: number;
  /** Draw the normal copy too (first blow-up frame). */
  ghost: boolean;
  /** 0..1 how far into the effect (for the vertical drop). */
  active: boolean;
}

function sampleTable(tab: number[], k: number, n: number): number {
  // n frames mapped onto the 4 measured ones
  if (n === tab.length) return tab[Math.min(tab.length - 1, Math.max(0, k))];
  const x = (k / Math.max(1, n - 1)) * (tab.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  const a = tab[Math.min(tab.length - 1, i)];
  const b = tab[Math.min(tab.length - 1, i + 1)];
  return a + (b - a) * f;
}

const NONE: Riri3Glitch = { sx: 1, sy: 1, ghost: false, active: false };

/**
 * Glitch state of phrase p at t: blow-up in the frames before the next phrase lands, settle in the
 * frames after it lands. Stepped per 30 fps frame (the reference is a frame-by-frame effect).
 */
export function riri3GlitchAt(plan: Riri3Plan, s: Pick<Riri3Settings, 'glitchAmount' | 'glitchFrames'>, idx: number, t: number): Riri3Glitch {
  const p = plan.phrases[idx];
  if (!p || s.glitchAmount <= 0) return NONE;
  const n = Math.max(2, s.glitchFrames);
  const amt = s.glitchAmount / 100;
  const mix = (v: number) => 1 + (v - 1) * amt;
  if (p.glitchIn) {
    const k = Math.floor((t - p.start) * RIRI3_FPS + 1e-6);
    if (k >= 0 && k < n) return { sx: mix(sampleTable(RIRI3_ENTRY.sx, k, n)), sy: mix(sampleTable(RIRI3_ENTRY.sy, k, n)), ghost: false, active: true };
  }
  const next = plan.phrases[idx + 1];
  if (p.glitchOut && next) {
    const k = Math.floor((t - (next.start - n / RIRI3_FPS)) * RIRI3_FPS + 1e-6);
    if (k >= 0 && k < n) return { sx: mix(sampleTable(RIRI3_EXIT.sx, k, n)), sy: mix(sampleTable(RIRI3_EXIT.sy, k, n)), ghost: k === 0, active: true };
  }
  return NONE;
}

/** Words of phrase p shown at t (an exiting phrase shows all of them). */
export function riri3VisibleCount(p: Riri3Phrase, t: number): number {
  let n = 0;
  for (const w of p.words) if (w.start <= t + 1e-6) n++;
  return Math.max(1, n);
}

// ---- Layout -------------------------------------------------------------------------------------

export interface Riri3Placed {
  /** Word index in the phrase. */
  i: number;
  row: number;
  /** Left edge in px relative to the row's left. */
  x: number;
  w: number;
}

/** Greedy wrap of ALL the phrase's words (so rows never reflow as words arrive). */
export function riri3Rows(widths: number[], space: number, maxRow: number): number[] {
  const rows: number[] = [];
  let row = 0;
  let cur = 0;
  widths.forEach((w, i) => {
    if (i > 0 && cur > 0 && cur + space + w > maxRow) {
      row++;
      cur = 0;
    }
    cur = cur > 0 ? cur + space + w : w;
    rows.push(row);
  });
  return rows;
}

/**
 * Positions of the first `count` words: each row centred on the words shown so far, the block of
 * rows shown centred on (cx, cy) (cy = middle of the cap height of the block).
 * Returns x of each word's left edge and its baseline y.
 */
export function riri3Place(
  widths: number[],
  rows: number[],
  count: number,
  space: number,
  pitch: number,
  capH: number,
  cx: number,
  cy: number
): Array<{ x: number; y: number }> {
  const n = Math.min(count, widths.length);
  const lastRow = n > 0 ? rows[n - 1] : 0;
  const rowW: number[] = new Array(lastRow + 1).fill(0);
  for (let i = 0; i < n; i++) rowW[rows[i]] += (rowW[rows[i]] > 0 ? space : 0) + widths[i];
  // block: first row cap-top to last row baseline
  const blockH = capH + lastRow * pitch;
  const firstBaseline = cy - blockH / 2 + capH;
  const out: Array<{ x: number; y: number }> = [];
  const cursor: number[] = rowW.map((w) => cx - w / 2);
  for (let i = 0; i < n; i++) {
    const r = rows[i];
    out.push({ x: cursor[r], y: firstBaseline + r * pitch });
    cursor[r] += widths[i] + space;
  }
  return out;
}

// ---- Symbol -------------------------------------------------------------------------------------

/** Symbol rotation (radians, canvas convention) at t. Measured: ring level at t ~ 0.85 s, 86 deg/s CCW (phase fitted over the whole clip). */
export function riri3SymbolAngle(s: Pick<Riri3Settings, 'symbolSpeed' | 'symbolClockwise'>, t: number): number {
  // the drawn symbol has its moon on the right: that pose is the measured 180 deg
  const deg = -12.7 + s.symbolSpeed * (t - 0.7) - 180;
  // measured angles grow counter-clockwise on screen; canvas angles grow clockwise
  return ((s.symbolClockwise ? deg : -deg) * Math.PI) / 180;
}

/** Rise-in offset (fraction of the frame height, 0 = in place): 0.2 s below, then 0.33 s ease-out. */
export function riri3SymbolRise(s: Pick<Riri3Settings, 'symbolRise'>, t: number): number {
  if (!s.symbolRise || t >= 0.53) return 0;
  if (t <= 0.2) return 0.12;
  const k = (t - 0.2) / 0.33;
  return 0.12 * Math.pow(1 - k, 3);
}

/** Font size in px for a frame (reference: 83.6 px at 720 px short side). */
export function riri3FontPx(s: Pick<Riri3Settings, 'textSize'>, W: number, H: number): number {
  return Math.max(6, 0.1161 * Math.min(W, H) * (s.textSize / 100));
}

/** Watermark visible for phrase p at t (~0.5 s into the line, for wmSec). */
export function riri3WatermarkOn(p: Riri3Phrase, s: Pick<Riri3Settings, 'wmText' | 'wmSec'>, t: number): boolean {
  if (!p.watermark || !s.wmText.trim()) return false;
  const a = p.start + 0.5;
  return t >= a && t < Math.min(a + s.wmSec, p.until);
}

/** The mint flicker: the second light shade on every other 2 frames (15 Hz). */
export function riri3FlickerShade(t: number): boolean {
  return Math.floor(t * 15 + 1e-6) % 2 === 1;
}
