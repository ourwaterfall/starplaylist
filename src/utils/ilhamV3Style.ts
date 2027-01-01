/**
 * "ilham v3" lyric style: pure (DOM-free, unit-tested) settings, timing and layout logic. Drawing
 * lives in ilhamV3Renderer.ts. Every setting is nested in `style.ilhamV3` (one Firestore field).
 *
 * Measured frame by frame on the reference clip 1000039941 (1280x720, 30 fps, 24.8 s). Sizes are at
 * 720p and `ilhamV3Unit` scales them to any frame (16:9, 9:16, 1:1).
 *  - Text: one line at a time, Arial Narrow (regular) white, centred on the frame. Measured em 71.8 px
 *    ("ah mes copines" ink width 403 px, ascender of "h" 50 px). A wide, soft white glow around
 *    the letters (reaches ~45 px out, ~24 luma at 10 px, ~17 at 15 px, ~8 at 26 px): the Deep
 *    glow of the style's effect list.
 *  - Word by word: each word appears whole, in its final place in the centred line, as a dim light
 *    cyan that brightens to white within ~0.15 s (4-5 frames at 30 fps) whatever its sung length,
 *    the white mixed in over the last 85 % of it. Words already sung stay white; words not yet
 *    sung are not shown.
 *  - Per-line float: the line starts a little right and low of centre, swings right and down to a
 *    peak 0.5 s in (14 px across, 16 px down), then swings back left and up and around on a
 *    2.05 s period, settling back to centre with an exponential decay (3 s). The float restarts on
 *    every line.
 *  - Line change: a hard cut to the next line (no fade, no hold after the line's last word).
 *  - Background: the reference clip is already a dark, colourful night video (mean RGB (14.5,
 *    12.9, 14.4) at 3.3 s, luma 50th percentile 10, 90th 30) and the style leaves it as it is:
 *    no darkening, no greyscale, no tint, no contrast, no blur, no vignette (all are settings; the
 *    tint colour is a neutral dark blue-grey when switched on). Without a video: flat very dark
 *    blue-black.
 *  - A small grey handle at the bottom centre (blank = the family handle @ilham, as in the clip).
 *
 * Everything is a function of the lyric clock, so the preview and the export draw the same frame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { SHARED_FONTS } from './fontCatalogue';

/** v1 (2026-12-29): first release. */
export const ILHAM_V3_VERSION = 1;

// ---- fonts --------------------------------------------------------------------------------------------

/** Faces the lyrics can use (Arial Narrow first: the bundled Liberation Sans Narrow where it is missing). */
export const ILHAM_V3_FONTS = [
  { id: 'narrow', label: 'Arial Narrow (reference)', family: '"Arial Narrow", "ArialNarrow", "Liberation Sans Narrow", "Helvetica Neue Condensed", "Nimbus Sans Narrow", sans-serif', weight: 400, load: '400 64px "Liberation Sans Narrow"' },
  { id: 'narrowBold', label: 'Arial Narrow Bold', family: '"Arial Narrow", "ArialNarrow", "Liberation Sans Narrow", "Helvetica Neue Condensed", "Nimbus Sans Narrow", sans-serif', weight: 700, load: '700 64px "Liberation Sans Narrow"' },
  { id: 'arial', label: 'Arial / Liberation Sans', family: '"Cadence Arial", Arial, sans-serif', weight: 400, load: '400 64px "Cadence Arial"' },
  { id: 'onest', label: 'Onest', family: '"Onest", "Cadence Arial", sans-serif', weight: 500, load: '500 64px "Onest"' },
  // 2026-12-31 the one shared font list (fontCatalogue.ts, Primo v2's 19 faces): every style offers it
  ...SHARED_FONTS.filter((f) => !['narrow', 'narrowBold', 'arial', 'onest'].includes(f.id)).map((f) => ({ id: f.id, label: f.label, family: f.stack, weight: f.weight, load: f.load })),
];
const FONT_IDS = ILHAM_V3_FONTS.map((f) => f.id) as readonly string[];

export interface IlhamV3Face {
  family: string;
  weight: number;
}
export function ilhamV3Face(id: string): IlhamV3Face {
  if (id.startsWith('custom:')) return { family: `"${id.slice(7).replace(/"/g, '')}", "Liberation Sans Narrow", sans-serif`, weight: 400 };
  const f = ILHAM_V3_FONTS.find((x) => x.id === id) ?? ILHAM_V3_FONTS[0];
  return { family: f.family, weight: f.weight };
}

// ---- settings ------------------------------------------------------------------------------------------

export type IlhamV3Case = 'asis' | 'lower' | 'upper';

export interface IlhamV3Settings {
  v: number;

  /** Lyric face: 'narrow' | 'narrowBold' | 'arial' | 'onest' | 'custom:<family>'. */
  font: string;
  /** Text size, % (100 = the reference: em 71.8 px at 720p). */
  textSize: number;
  /** Extra letter spacing, % of the em (0 = none). */
  letterSpacing: number;
  textCase: IlhamV3Case;
  /** Centre of the text block, % of the frame. */
  textX: number;
  textY: number;
  /** Most words on one screen line: a longer lyric line is cut into short balanced chunks (reference ~6). */
  maxWords: number;

  /** Words appear one by one (reference) or the whole line at once. */
  typeOn: boolean;
  /** Fade-in time of a new word, s (reference ~0.04: about 1 frame at 30 fps). */
  wordFade: number;
  /** Colour of the word being sung (light cyan). */
  activeColor: string;
  /** How long a word stays the active colour before it turns white, s (reference 0.15: 4-5 frames). */
  settleSec: number;
  /** The active colour lasts as long as the word is sung (its own start → sung end); off (reference) = always settleSec. */
  activeByWord: boolean;
  /** Crossfade from the active colour to white after the hold, s (0 = white as soon as the hold ends, like the reference). */
  settleFade: number;
  /** The active word starts this much dimmer and brightens to full while it is held, % (reference 65). */
  activeDim: number;
  /** White mixed into the active colour by the end of the hold, % (reference 56: the word is white when the hold ends). */
  activeWhite: number;
  /** Extra glow on the active word, % (100 = twice the other words' glow). */
  activeGlow: number;

  /** Per-line float (sway): the line drifts and settles back to centre on every line. */
  floatOn: boolean;
  /** Float size, % (100 = 14 px across, 16 px up / down at 720p). */
  floatAmount: number;
  /** Float period, s (reference 2.05). */
  floatPeriod: number;
  /** How fast the float settles to centre, s (reference 3; 0 = never settles). */
  floatDecay: number;

  /** Canvas glow around the letters, % (reference 0: the halo of the clip is the Deep glow effect). */
  glow: number;
  /** Glow size, %. */
  glowSize: number;
  /** Dark shadow under the letters (helps over bright video), %. */
  shadow: number;

  /** Background video / photo: darken, % (reference 0: the clip is already dark). */
  bgDim: number;
  /** ... grey it, % (reference 0: the clip keeps its colour). */
  bgDesat: number;
  /** ... tint it with the tint colour, % (reference 0). */
  bgTint: number;
  /** The tint colour (dark blue-grey). */
  bgTintColor: string;
  /** ... contrast, % (reference 100). */
  bgContrast: number;
  /** ... soften it, px at 720p. */
  bgBlur: number;
  /** Darker corners, %. */
  vignette: number;
  /** Export: fade in from black at the start and to black at the end (the reference clip does). */
  clipFade: boolean;
  /** Export: fade in from black at the start and out to black at the end, s (reference 0.4 in). */
  clipFadeIn: number;
  clipFadeOut: number;

  /** A line with nothing right after it stays this long after its end, s ... */
  holdSec: number;
  /** ... then fades out over this, s. */
  fadeOutSec: number;

  wmText: string;
  wmShow: boolean;
  /** Watermark size, % (100 = 32 px em at 720p). */
  wmSize: number;
  /** Watermark opacity, %. */
  wmOpacity: number;
  /** Watermark baseline height, % of the frame (reference 96.8). */
  wmY: number;
}

export const ILHAM_V3_DEFAULTS: IlhamV3Settings = {
  v: ILHAM_V3_VERSION,
  font: 'narrow',
  textSize: 100,
  letterSpacing: 0,
  textCase: 'asis',
  textX: 50,
  textY: 49.7,
  // 2026-12-30 (the user: "the words are still way too long, up to 1-4 words max per line, it
  // doesn't always need to end at 4, it could be any number but below 4"): at most 4 words a line.
  maxWords: 4,
  typeOn: true,
  wordFade: 0.04,
  activeColor: '#8FD8EE',
  settleSec: 0.15,
  activeByWord: false,
  settleFade: 0,
  activeDim: 65,
  activeWhite: 56,
  activeGlow: 60,
  floatOn: true,
  floatAmount: 100,
  floatPeriod: 2.05,
  floatDecay: 3,
  glow: 0,
  glowSize: 100,
  shadow: 0,
  bgDim: 0,
  bgDesat: 0,
  bgTint: 0,
  bgTintColor: '#30303A',
  bgContrast: 100,
  bgBlur: 0,
  vignette: 0,
  clipFade: true,
  clipFadeIn: 0.4,
  clipFadeOut: 0.6,
  holdSec: 0,
  fadeOutSec: 0,
  wmText: '',
  wmShow: true,
  wmSize: 100,
  wmOpacity: 55,
  wmY: 96.8,
};

/** Slider ranges (the panel and the clamping read the same table). */
export const ILHAM_V3_SPEC = {
  textSize: { min: 40, max: 250, step: 1 },
  letterSpacing: { min: -10, max: 30, step: 1 },
  textX: { min: 10, max: 90, step: 1 },
  textY: { min: 15, max: 85, step: 1 },
  maxWords: { min: 1, max: 4, step: 1 },
  wordFade: { min: 0, max: 0.3, step: 0.01 },
  settleSec: { min: 0, max: 2, step: 0.01 },
  settleFade: { min: 0, max: 0.5, step: 0.01 },
  activeDim: { min: 0, max: 100, step: 1 },
  activeWhite: { min: 0, max: 100, step: 1 },
  activeGlow: { min: 0, max: 300, step: 1 },
  floatAmount: { min: 0, max: 400, step: 1 },
  floatPeriod: { min: 0.4, max: 8, step: 0.05 },
  floatDecay: { min: 0, max: 8, step: 0.1 },
  glow: { min: 0, max: 100, step: 1 },
  glowSize: { min: 20, max: 300, step: 1 },
  shadow: { min: 0, max: 100, step: 1 },
  bgDim: { min: 0, max: 100, step: 1 },
  bgDesat: { min: 0, max: 100, step: 1 },
  bgTint: { min: 0, max: 100, step: 1 },
  bgContrast: { min: 50, max: 250, step: 1 },
  bgBlur: { min: 0, max: 30, step: 0.5 },
  vignette: { min: 0, max: 100, step: 1 },
  clipFadeIn: { min: 0, max: 2, step: 0.01 },
  clipFadeOut: { min: 0, max: 3, step: 0.01 },
  holdSec: { min: 0, max: 4, step: 0.05 },
  fadeOutSec: { min: 0, max: 2, step: 0.01 },
  wmSize: { min: 40, max: 300, step: 1 },
  wmOpacity: { min: 5, max: 100, step: 1 },
  wmY: { min: 3, max: 99, step: 0.1 },
} as const;
export type IlhamV3NumKey = keyof typeof ILHAM_V3_SPEC;

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, k: IlhamV3NumKey, d: number) => {
  const sp = ILHAM_V3_SPEC[k];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(sp.max, Math.max(sp.min, v)) : d;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);

/** The style's settings with every missing / broken field filled from the defaults (and clamped). */
export function ilhamV3Settings(style: Pick<LyricStyleConfig, 'ilhamV3'> | null | undefined): IlhamV3Settings {
  const r = (style?.ilhamV3 && typeof style.ilhamV3 === 'object' ? style.ilhamV3 : {}) as Record<string, unknown>;
  const D = ILHAM_V3_DEFAULTS;
  const n = (k: IlhamV3NumKey) => num(r[k], k, D[k] as number);
  return {
    v: ILHAM_V3_VERSION,
    font: typeof r.font === 'string' && (FONT_IDS.includes(r.font) || /^custom:.{1,80}$/.test(r.font)) ? r.font : D.font,
    textSize: n('textSize'),
    letterSpacing: n('letterSpacing'),
    textCase: oneOf(r.textCase, ['asis', 'lower', 'upper'] as const, D.textCase),
    textX: n('textX'),
    textY: n('textY'),
    maxWords: Math.round(n('maxWords')),
    typeOn: bool(r.typeOn, D.typeOn),
    wordFade: n('wordFade'),
    activeColor: hex(r.activeColor, D.activeColor),
    settleSec: n('settleSec'),
    activeByWord: bool(r.activeByWord, D.activeByWord),
    settleFade: n('settleFade'),
    activeDim: n('activeDim'),
    activeWhite: n('activeWhite'),
    activeGlow: n('activeGlow'),
    floatOn: bool(r.floatOn, D.floatOn),
    floatAmount: n('floatAmount'),
    floatPeriod: n('floatPeriod'),
    floatDecay: n('floatDecay'),
    glow: n('glow'),
    glowSize: n('glowSize'),
    shadow: n('shadow'),
    bgDim: n('bgDim'),
    bgDesat: n('bgDesat'),
    bgTint: n('bgTint'),
    bgTintColor: hex(r.bgTintColor, D.bgTintColor),
    bgContrast: n('bgContrast'),
    bgBlur: n('bgBlur'),
    vignette: n('vignette'),
    clipFade: bool(r.clipFade, D.clipFade),
    clipFadeIn: n('clipFadeIn'),
    clipFadeOut: n('clipFadeOut'),
    holdSec: n('holdSec'),
    fadeOutSec: n('fadeOutSec'),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmShow: bool(r.wmShow, D.wmShow),
    wmSize: n('wmSize'),
    wmOpacity: n('wmOpacity'),
    wmY: n('wmY'),
  };
}

/** Every look knob back to the reference (keeps the typed watermark and an uploaded face). */
export function ilhamV3ResetToReference(s: IlhamV3Settings): IlhamV3Settings {
  return { ...ILHAM_V3_DEFAULTS, wmText: s.wmText, font: s.font.startsWith('custom:') ? s.font : ILHAM_V3_DEFAULTS.font };
}

export function ilhamV3Case(text: string, c: IlhamV3Case): string {
  return c === 'lower' ? text.toLowerCase() : c === 'upper' ? text.toUpperCase() : text;
}

// ---- geometry ------------------------------------------------------------------------------------------

/** Reference geometry at unit 1 (1280x720 frame). */
export const ILHAM_V3_GEOM = {
  /** Text em (px) at size 100 %. */
  em: 71.8,
  /** Watermark em (px) at size 100 % (measured: "@ilhmzhm" 120 px wide, ascender 24 px). */
  wmEm: 32,
  /** Float amplitude across (px) at 100 %. */
  floatX: 14,
  /** Float amplitude up / down (px) at 100 %. */
  floatY: 16.3,
  /** Float phase (s after the line starts) of the across and up / down swings (measured: in step). */
  floatPhaseX: 0.5,
  floatPhaseY: 0.5,
  /** The widest a line may be, % of the frame width (longer lines shrink to fit). */
  maxLineW: 0.96,
};

/** Size unit: 1 at 1280x720; the height in landscape, the width in portrait. */
export function ilhamV3Unit(W: number, H: number): number {
  return Math.max(0.05, Math.min(H / 720, W / 1280));
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/**
 * Per-line float offset (px at unit 1) at `tau` s after the line's first word: a damped swing
 * across (14 px) and up / down (16 px), in step, peaking 0.5 s after the line starts, with the
 * period and decay from the settings (measured on the reference: period 2.05 s, decay 3 s).
 * 0, 0 when the float is off.
 */
export function ilhamV3Float(s: Pick<IlhamV3Settings, 'floatOn' | 'floatAmount' | 'floatPeriod' | 'floatDecay'>, tau: number): { x: number; y: number } {
  if (!s.floatOn || s.floatAmount <= 0 || !Number.isFinite(tau)) return { x: 0, y: 0 };
  const a = s.floatAmount / 100;
  const w = (2 * Math.PI) / Math.max(0.2, s.floatPeriod);
  const d = s.floatDecay > 0 ? Math.exp(-Math.max(0, tau) / s.floatDecay) : 1;
  return {
    x: ILHAM_V3_GEOM.floatX * a * d * Math.cos(w * (tau - ILHAM_V3_GEOM.floatPhaseX)),
    y: ILHAM_V3_GEOM.floatY * a * d * Math.cos(w * (tau - ILHAM_V3_GEOM.floatPhaseY)),
  };
}

/**
 * How long the active colour holds on a word: the word's own sung length (start → end, like the
 * reference) or settleSec when the hold is fixed; 0 when settleSec is 0 (no active colour at all).
 */
export function ilhamV3WordDur(s: Pick<IlhamV3Settings, 'settleSec' | 'activeByWord'>, word: { start: number; end: number; sungEnd?: number }): number {
  if (!(s.settleSec > 0)) return 0;
  if (s.activeByWord) {
    // the real sung length: a held line stretches `end` to the line's end, `sungEnd` keeps the word's own end
    const d = (word.sungEnd ?? word.end) - word.start;
    if (Number.isFinite(d) && d > 0) return Math.min(4, Math.max(0.05, d));
  }
  return s.settleSec;
}

/**
 * A word at `dt` s after it starts: how visible it is (`alpha`), how much of it is the active colour
 * (`cyan`) and how much is white (`white`). Before it starts: all 0. After the hold + settleFade:
 * alpha 1, white 1.
 */
export interface IlhamV3WordState {
  alpha: number;
  cyan: number;
  white: number;
}
export function ilhamV3WordAt(s: Pick<IlhamV3Settings, 'wordFade' | 'settleSec' | 'settleFade'>, dt: number, dur = s.settleSec): IlhamV3WordState {
  if (!(dt >= 0)) return { alpha: 0, cyan: 0, white: 0 };
  const appear = s.wordFade > 0 ? clamp01(dt / s.wordFade) : 1;
  const k = dur <= 0 ? 1 : s.settleFade > 0 ? clamp01((dt - dur) / s.settleFade) : dt >= dur ? 1 : 0;
  return { alpha: appear, cyan: appear * (1 - k), white: appear * k };
}

/**
 * The active word's colour at `dt` s into a hold of `dur` s: `b` scales the active colour (starts at
 * activeDim / 100 and brightens linearly to 1) and `w` is the amount of white added on top (0 at
 * the start, activeWhite / 100 by the end). Reference: the word starts as a dim cyan (~RGB 72,120,135
 * for #8FD8EE) and is white by the time the hold ends, passing through a bright light cyan.
 */
export function ilhamV3ActiveMix(s: Pick<IlhamV3Settings, 'activeDim' | 'activeWhite'>, dt: number, dur: number): { b: number; w: number } {
  const dim = clamp01(s.activeDim / 100);
  const u = dur > 0 ? clamp01(dt / dur) : 1;
  const b = dim + (1 - dim) * u;
  const w = clamp01(s.activeWhite / 100) * clamp01((u - 0.15) / 0.85);
  return { b, w };
}

/** Brightness (0..1) of the active word at `dt` s after it starts. */
export function ilhamV3ActiveBright(s: Pick<IlhamV3Settings, 'activeDim' | 'activeWhite'>, dt: number, dur = 0.15): number {
  return ilhamV3ActiveMix(s, dt, dur).b;
}

// ---- plan ----------------------------------------------------------------------------------------------

export interface IlhamV3Word {
  text: string;
  start: number;
  end: number;
  /** The sung end before a held line stretches `end` to the line's end (undefined = the same as `end`). */
  sungEnd?: number;
}
export interface IlhamV3Line {
  /** Index of the lyric line this screen line comes from. */
  index: number;
  words: IlhamV3Word[];
  /** First word's start (the line appears then). */
  start: number;
  /** Last word's end (or the lyric line's end). */
  end: number;
  /** When it leaves the screen. */
  until: number;
  /** The next line starts right at `until` (hard cut), else it fades out. */
  backToBack: boolean;
}

/** Shortest time between two word starts (so two words never land on the same frame), s. */
export const ILHAM_V3_MIN_GAP = 0.04;

/** Splits a line's text into evenly timed words over [start, end] (when the lyric has no word timings). */
export function ilhamV3EvenWords(text: string, start: number, end: number): IlhamV3Word[] {
  const toks = String(text || '').split(/\s+/).filter(Boolean);
  const span = Math.max(0.2, (Number.isFinite(end) ? end : start + 1.5) - start);
  const step = span / Math.max(1, toks.length);
  return toks.map((t, i) => ({ text: t, start: start + step * i, end: start + step * (i + 1) }));
}

/** Are these word starts spread out enough to type word by word (not all the same moment)? */
function spread(starts: number[]): boolean {
  for (let i = 1; i < starts.length; i++) if (starts[i] - starts[i - 1] < 0.02) return false;
  return true;
}

/**
 * Builds the screen lines: one per lyric line. Words keep their own timings (spread evenly over the
 * line when the lyric has none); a line stays until the next one starts, or `holdSec` after its end
 * and then fades out over `fadeOutSec`.
 */
export function planIlhamV3(lines: LyricLine[], s: Pick<IlhamV3Settings, 'holdSec' | 'fadeOutSec'>, durationSec = 0): IlhamV3Line[] {
  const sorted = (Array.isArray(lines) ? lines : [])
    .filter((l) => l && typeof l.start === 'number' && Number.isFinite(l.start))
    .slice()
    .sort((a, b) => a.start - b.start);
  const out: IlhamV3Line[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const line = sorted[i];
    const lineEnd = Number.isFinite(line.end) && (line.end as number) > line.start ? (line.end as number) : line.start + 1.5;
    let words: IlhamV3Word[] = (Array.isArray(line.words) ? line.words : [])
      .filter((w) => w && typeof w.text === 'string' && w.text.trim() && Number.isFinite(w.start))
      .map((w) => ({
        text: w.text.trim(),
        start: w.start as number,
        end: Number.isFinite(w.end) ? (w.end as number) : (w.start as number) + 0.3,
        sungEnd: Number.isFinite(w.sungEnd) ? (w.sungEnd as number) : Number.isFinite(w.end) ? (w.end as number) : (w.start as number) + 0.3,
      }));
    words.sort((a, b) => a.start - b.start);
    if (!words.length || (words.length > 1 && !spread(words.map((w) => w.start)))) words = ilhamV3EvenWords(line.text, line.start, lineEnd);
    if (!words.length) continue;
    // keep the starts in order and at least ILHAM_V3_MIN_GAP apart
    for (let k = 0; k < words.length; k++) {
      if (k > 0) words[k].start = Math.max(words[k].start, words[k - 1].start + ILHAM_V3_MIN_GAP);
      words[k].end = Math.max(words[k].start + 0.05, words[k].end, words[k].start + 0.05);
    }
    const start = words[0].start;
    const lastStart = words[words.length - 1].start;
    const end = Math.max(lineEnd, lastStart + 0.2, words[words.length - 1].end);
    out.push({ index: i, words, start, end, until: end + s.holdSec, backToBack: false });
  }
  for (let i = 0; i < out.length; i++) {
    const next = out[i + 1];
    if (next && next.start <= out[i].end + s.holdSec + 1e-6) {
      out[i].until = Math.max(out[i].start + ILHAM_V3_MIN_GAP, next.start);
      out[i].backToBack = true;
    } else if (!next && durationSec > 0) {
      out[i].until = Math.min(out[i].until, durationSec + 1);
    }
  }
  return out;
}

/** The line on screen at t (-1 = none). */
export function ilhamV3LineAt(plan: readonly IlhamV3Line[], t: number): number {
  let lo = 0;
  let hi = plan.length - 1;
  let found = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (plan[m].start <= t + 1e-9) {
      found = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  if (found < 0) return -1;
  return t < plan[found].until ? found : -1;
}

/** Opacity of a line at t: 1 until `until`, then the fade-out (a hard cut when the next line is back to back). */
export function ilhamV3LineAlpha(s: Pick<IlhamV3Settings, 'fadeOutSec'>, line: Pick<IlhamV3Line, 'until' | 'backToBack'>, t: number): number {
  const left = line.until - t;
  if (line.backToBack || s.fadeOutSec <= 0) return left > 0 ? 1 : 0;
  if (left >= s.fadeOutSec) return 1;
  return clamp01(left / s.fadeOutSec);
}

/** Export: the frame darkens from / to black at the very start and end of the clip (the reference does). */
export function ilhamV3ClipFade(s: Pick<IlhamV3Settings, 'clipFade' | 'clipFadeIn' | 'clipFadeOut'>, t: number, durationSec: number): number {
  if (!s.clipFade || !(durationSec > 0)) return 1;
  const a = s.clipFadeIn > 0 ? clamp01(t / s.clipFadeIn) : 1;
  const b = s.clipFadeOut > 0 ? clamp01((durationSec - t) / s.clipFadeOut) : 1;
  const e = Math.min(a, b);
  return e * e * (3 - 2 * e);
}

// ---- fonts ---------------------------------------------------------------------------------------------

/** Every face ilham v3 draws with by default (the library and the preview wait for these). */
export const ILHAM_V3_FONT_LOADS: readonly string[] = ['400 64px "Liberation Sans Narrow"', '400 32px "Cadence Arial"'];

/** Font loads for a style's chosen face (an uploaded one included). */
export function ilhamV3FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'ilhamV3'> | null | undefined): string[] {
  if (style?.animationStyle !== 'ilham-v3') return [];
  const s = ilhamV3Settings(style);
  const out = new Set<string>(ILHAM_V3_FONT_LOADS);
  const f = ILHAM_V3_FONTS.find((x) => x.id === s.font);
  if (f) out.add(f.load);
  else if (s.font.startsWith('custom:')) out.add(`400 64px "${s.font.slice(7).replace(/"/g, '')}"`);
  return [...out];
}
