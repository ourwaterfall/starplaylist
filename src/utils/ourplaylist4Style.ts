/**
 * "ourplaylist v4" lyric style: pure (DOM-free, unit-tested) settings, timing, watermark and layout
 * logic. Drawing lives in ourplaylist4Renderer.ts. Every setting is nested in `style.ourplaylist4`
 * (one Firestore field).
 *
 * Measured frame by frame on the reference clip 1000039940 (1280x720, 30 fps, 21.96 s):
 *  - Text: white Inter Regular squeezed to ~57 % width, cap height 74 px at 720p (em ~101.7), one
 *    row centred on the frame (cap box centre y 49.9 %), straight apostrophes, case as written
 *    ("I don't need no fake love"). Tight subtle white glow on the letters.
 *  - Each word fades in linearly from 0 to white over ~0.28 s at its own start time: no move, no
 *    scale, no smear. The "grey" word in the reference is simply mid-fade.
 *  - Line change: hard cut — the old line is on screen until the moment the next line's first word
 *    starts to fade in. At the end of the clip the last line fades out in ~0.2 s.
 *  - Background: the user's video graded to a very dark black & white night look (grayscale, dimmed,
 *    slight contrast, soft, bloom on the lights, vignette); flat near-black without a video.
 *  - Handle: "@yourname" small at the bottom centre, same face at its natural (not squeezed) width, with a cursor bar. It loops every
 *    ~15.1 s: the bar grows from the top, slides to the text start, the handle wipes on left to
 *    right while the bar rides the front, the bar steps aside, holds, vanishes, then the text wipes
 *    away from the left. Blank by default; a still (non-animated) handle is one switch away.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';

/** v1: first release (2026-12-29). */
export const OURPLAYLIST4_VERSION = 1;

// ---- fonts --------------------------------------------------------------------------------------------

/**
 * Faces the lyrics and the handle can use. Inter is the reference face, bundled (SIL OFL, see
 * public/fonts/README-fonts.md); the others are the app's already bundled faces.
 */
export const OURPLAYLIST4_FONTS = [
  { id: 'inter', label: 'Inter (reference)', family: '"Inter", "Helvetica Neue", Helvetica, Arial, sans-serif', weight: 400, load: '400 64px "Inter"' },
  { id: 'arial', label: 'Arial / Liberation Sans', family: '"Cadence Arial", Arial, sans-serif', weight: 400, load: '400 64px "Cadence Arial"' },
  { id: 'narrow', label: 'Arial Narrow', family: '"Arial Narrow", "ArialNarrow", "Liberation Sans Narrow", "Helvetica Neue Condensed", sans-serif', weight: 400, load: '400 64px "Liberation Sans Narrow"' },
] as const;
const FONT_IDS = OURPLAYLIST4_FONTS.map((f) => f.id) as readonly string[];

export interface Ourplaylist4Face {
  family: string;
  weight: number;
}
export function ourplaylist4Face(id: string): Ourplaylist4Face {
  if (id.startsWith('custom:')) return { family: `"${id.slice(7).replace(/"/g, '')}", "Inter", sans-serif`, weight: 400 };
  const f = OURPLAYLIST4_FONTS.find((x) => x.id === id) ?? OURPLAYLIST4_FONTS[0];
  return { family: f.family, weight: f.weight };
}

// ---- settings ------------------------------------------------------------------------------------------

export type Ourplaylist4Case = 'asis' | 'lower' | 'upper';
/** How the old line leaves when the next one starts: hard cut (reference) or a quick fade. */
export type Ourplaylist4LineChange = 'cut' | 'fade';
/** The handle: the reference typing loop, or a still handle. */
export type Ourplaylist4WmAnim = 'type' | 'static';

export interface Ourplaylist4Settings {
  v: number;
  /** Text colour. */
  text: string;
  /** Lyric face: 'inter' (reference) | 'arial' | 'narrow' | 'custom:<family>'. */
  font: string;
  /** Text size, % of the reference (cap height 74 px at 720p). */
  textSize: number;
  /** Letter width: the reference is squeezed to 57 % (Inter is a little wider than the reference face). */
  letterWidth: number;
  /** Letter spacing, % of the em. */
  letterSpacing: number;
  textCase: Ourplaylist4Case;
  /** Line centre across the frame, %. */
  textX: number;
  /** Line centre down the frame, % (the cap box is centred). */
  textY: number;
  /** Longest row, % of the frame width: longer lines shrink to fit (one row, like the reference). */
  maxWidth: number;
  /** Most words on one screen line: a longer lyric line is cut into short balanced chunks (reference ~6). */
  maxWords: number;
  /** Fade-in of each word, s (reference 0.28). */
  fadeSec: number;
  /** Each word fades in at its own start (off: the whole line fades in together). */
  wordByWord: boolean;
  lineChange: Ourplaylist4LineChange;
  /** Fade-out of the old line when Line change is Fade, s. */
  lineFadeSec: number;
  /** Glow around the letters, % (reference 35). */
  glow: number;
  /** Glow size, %. */
  glowSize: number;
  /** The last line fades out before the clip ends (reference). */
  endFade: boolean;
  /** That fade, s (reference 0.2). */
  endFadeSec: number;
  /** Black & white video (reference). */
  bgGrey: boolean;
  /** Darken the video, % (reference 70). */
  bgDim: number;
  /** Contrast, % (reference 115). */
  bgContrast: number;
  /** Soften the video, px at 720p (reference 2.5). */
  bgBlur: number;
  /** Bloom on the bright parts (street lamps), % (reference 45). */
  bgBloom: number;
  /** Vignette, % (reference 45). */
  vignette: number;
  /** Flat background when there is no video. */
  bg: string;
  wmText: string;
  wmShow: boolean;
  wmAnim: Ourplaylist4WmAnim;
  wmCursor: boolean;
  wmSize: number;
  wmOpacity: number;
  /** Handle baseline, % of the frame height (reference 94.9). */
  wmY: number;
  /** One loop of the handle animation, s (reference 15.08). */
  wmCycleSec: number;
  /** When the first loop starts, s (reference 0.13). */
  wmStartSec: number;
  /** Typing time of the handle (and the same speed to wipe it away), s (reference 0.66). */
  wmTypeSec: number;
  /** Hold with the cursor on, s (reference 0.72). */
  wmHoldSec: number;
  /** Hold the text alone after the cursor vanishes, s (reference 1.28). */
  wmHoldTextSec: number;
}

export const OURPLAYLIST4_DEFAULTS: Ourplaylist4Settings = {
  v: OURPLAYLIST4_VERSION,
  text: '#FFFFFF',
  font: 'inter',
  textSize: 100,
  letterWidth: 57,
  letterSpacing: 0,
  textCase: 'asis',
  textX: 50,
  textY: 50,
  maxWidth: 92,
  maxWords: 6,
  fadeSec: 0.28,
  wordByWord: true,
  lineChange: 'cut',
  lineFadeSec: 0.18,
  glow: 35,
  glowSize: 100,
  endFade: true,
  endFadeSec: 0.2,
  bgGrey: true,
  bgDim: 70,
  bgContrast: 115,
  bgBlur: 2.5,
  bgBloom: 45,
  vignette: 45,
  bg: '#0A0A0A',
  wmText: '',
  wmShow: true,
  wmAnim: 'type',
  wmCursor: true,
  wmSize: 100,
  wmOpacity: 100,
  wmY: 94.9,
  wmCycleSec: 15.08,
  wmStartSec: 0.13,
  wmTypeSec: 0.66,
  wmHoldSec: 0.72,
  wmHoldTextSec: 1.28,
};

/** Slider ranges (the panel and the clamping read the same table). */
export const OURPLAYLIST4_SPEC = {
  textSize: { min: 40, max: 250, step: 1 },
  letterWidth: { min: 40, max: 130, step: 1 },
  letterSpacing: { min: -10, max: 30, step: 1 },
  textX: { min: 10, max: 90, step: 1 },
  textY: { min: 10, max: 90, step: 1 },
  maxWidth: { min: 40, max: 100, step: 1 },
  maxWords: { min: 2, max: 12, step: 1 },
  fadeSec: { min: 0, max: 1.5, step: 0.01 },
  lineFadeSec: { min: 0.02, max: 1, step: 0.01 },
  glow: { min: 0, max: 100, step: 1 },
  glowSize: { min: 20, max: 300, step: 1 },
  endFadeSec: { min: 0.02, max: 2, step: 0.01 },
  bgDim: { min: 0, max: 100, step: 1 },
  bgContrast: { min: 50, max: 200, step: 1 },
  bgBlur: { min: 0, max: 30, step: 0.5 },
  bgBloom: { min: 0, max: 100, step: 1 },
  vignette: { min: 0, max: 100, step: 1 },
  wmSize: { min: 40, max: 300, step: 1 },
  wmOpacity: { min: 5, max: 100, step: 1 },
  wmY: { min: 3, max: 98, step: 0.5 },
  wmCycleSec: { min: 2, max: 60, step: 0.1 },
  wmStartSec: { min: 0, max: 30, step: 0.05 },
  wmTypeSec: { min: 0.1, max: 4, step: 0.02 },
  wmHoldSec: { min: 0, max: 10, step: 0.05 },
  wmHoldTextSec: { min: 0, max: 10, step: 0.05 },
} as const;
export type Ourplaylist4NumKey = keyof typeof OURPLAYLIST4_SPEC;

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, k: Ourplaylist4NumKey, d: number) => {
  const sp = OURPLAYLIST4_SPEC[k];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(sp.max, Math.max(sp.min, v)) : d;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);

/** The style's settings with every missing / broken field filled from the defaults (and clamped). */
export function ourplaylist4Settings(style: Pick<LyricStyleConfig, 'ourplaylist4'> | null | undefined): Ourplaylist4Settings {
  const r = (style?.ourplaylist4 && typeof style.ourplaylist4 === 'object' ? style.ourplaylist4 : {}) as Record<string, unknown>;
  const D = OURPLAYLIST4_DEFAULTS;
  const n = (k: Ourplaylist4NumKey) => num(r[k], k, D[k] as number);
  return {
    v: OURPLAYLIST4_VERSION,
    text: hex(r.text, D.text),
    font: typeof r.font === 'string' && (FONT_IDS.includes(r.font) || /^custom:.{1,80}$/.test(r.font)) ? r.font : D.font,
    textSize: n('textSize'),
    letterWidth: n('letterWidth'),
    letterSpacing: n('letterSpacing'),
    textCase: oneOf(r.textCase, ['asis', 'lower', 'upper'] as const, D.textCase),
    textX: n('textX'),
    textY: n('textY'),
    maxWidth: n('maxWidth'),
    maxWords: Math.round(n('maxWords')),
    fadeSec: n('fadeSec'),
    wordByWord: bool(r.wordByWord, D.wordByWord),
    lineChange: oneOf(r.lineChange, ['cut', 'fade'] as const, D.lineChange),
    lineFadeSec: n('lineFadeSec'),
    glow: n('glow'),
    glowSize: n('glowSize'),
    endFade: bool(r.endFade, D.endFade),
    endFadeSec: n('endFadeSec'),
    bgGrey: bool(r.bgGrey, D.bgGrey),
    bgDim: n('bgDim'),
    bgContrast: n('bgContrast'),
    bgBlur: n('bgBlur'),
    bgBloom: n('bgBloom'),
    vignette: n('vignette'),
    bg: hex(r.bg, D.bg),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmShow: bool(r.wmShow, D.wmShow),
    wmAnim: oneOf(r.wmAnim, ['type', 'static'] as const, D.wmAnim),
    wmCursor: bool(r.wmCursor, D.wmCursor),
    wmSize: n('wmSize'),
    wmOpacity: n('wmOpacity'),
    wmY: n('wmY'),
    wmCycleSec: n('wmCycleSec'),
    wmStartSec: n('wmStartSec'),
    wmTypeSec: n('wmTypeSec'),
    wmHoldSec: n('wmHoldSec'),
    wmHoldTextSec: n('wmHoldTextSec'),
  };
}

/** Every look setting back to the reference; the user's own handle text is kept. */
export function ourplaylist4ResetToReference(s: Ourplaylist4Settings): Ourplaylist4Settings {
  return { ...OURPLAYLIST4_DEFAULTS, wmText: s.wmText };
}

/** Letter case of a word (as written = the reference). */
export function ourplaylist4Case(text: string, mode: Ourplaylist4Case): string {
  if (mode === 'lower') return text.toLowerCase();
  if (mode === 'upper') return text.toUpperCase();
  return text;
}

// ---- geometry ------------------------------------------------------------------------------------------

/** Reference geometry at unit 1 (1280x720 frame). */
export const OURPLAYLIST4_GEOM = {
  /** Text em (px) at size 100 %: Inter's cap height is 0.7275 em, the reference cap is 74 px. */
  em: 101.7,
  /** Reference frame width the unit is measured against. */
  refW: 1280,
  /** Handle em (px) at size 100 % (ascender 17 px, x-height 12 px). */
  wmEm: 23.5,
  /** The handle is NOT squeezed like the lyrics: it is drawn at its natural width (reference 137 px wide). */
  wmSx: 1,
  /** Handle cursor bar (em): gap before the text, gap after it, bar width, top above baseline, height. */
  wmGapLeft: 0.52,
  wmGapRight: 0.38,
  wmBarW: 0.11,
  wmBarTop: -0.83,
  wmBarH: 1.18,
};

/** Size unit: 1 at 1280x720; the height in landscape, the width in portrait. */
export function ourplaylist4Unit(W: number, H: number): number {
  return Math.max(0.05, Math.min(H / 720, W / OURPLAYLIST4_GEOM.refW));
}

// ---- plan ----------------------------------------------------------------------------------------------

export interface Ourplaylist4Word {
  text: string;
  start: number;
  end: number;
}

export interface Ourplaylist4Seg {
  index: number;
  words: Ourplaylist4Word[];
  /** The line's first word (it appears on screen from here). */
  start: number;
  /** When it leaves: the next line's start (hard cut), or the clip's end for the last line. */
  until: number;
}

/** Shortest time a line is shown (one frame at 30 fps). */
export const OURPLAYLIST4_MIN_SHOW = 1 / 30;

/**
 * Builds one segment per lyric line. Words keep their own start times (when the lyric has none they
 * are spread evenly over the line). A line stays on screen until the next line's first word starts
 * (the reference's hard cut, no blank gap); the last line stays until the clip ends.
 */
export function planOurplaylist4(lines: LyricLine[], durationSec = 0): Ourplaylist4Seg[] {
  const sorted = (Array.isArray(lines) ? lines : [])
    .filter((l) => l && typeof l.start === 'number' && Number.isFinite(l.start))
    .slice()
    .sort((a, b) => a.start - b.start);
  const segs: Ourplaylist4Seg[] = [];
  for (const line of sorted) {
    let words: Ourplaylist4Word[] = (Array.isArray(line.words) ? line.words : [])
      .filter((w) => w && typeof w.text === 'string' && w.text.trim() && Number.isFinite(w.start))
      .map((w) => ({
        text: w.text.trim(),
        start: w.start,
        end: Number.isFinite(w.end) ? w.end : w.start + 0.3,
      }));
    if (!words.length) {
      const toks = String(line.text || '').split(/\s+/).filter(Boolean);
      if (!toks.length) continue;
      const end = Number.isFinite(line.end) ? Math.max(line.end, line.start + 0.1) : line.start + 2;
      const span = end - line.start;
      words = toks.map((t, i) => ({ text: t, start: line.start + (span * i) / toks.length, end: line.start + (span * (i + 1)) / toks.length }));
    }
    words.sort((a, b) => a.start - b.start);
    const start = words[0].start;
    if (segs.length && start < segs[segs.length - 1].start) continue; // out-of-order line
    segs.push({ index: segs.length, words, start, until: Infinity });
  }
  for (let i = 0; i < segs.length; i++) {
    const next = segs[i + 1];
    if (next) segs[i].until = Math.max(segs[i].start + OURPLAYLIST4_MIN_SHOW, next.start);
    else {
      const last = segs[i].words[segs[i].words.length - 1];
      segs[i].until = durationSec > 0 ? Math.max(durationSec, last.end, segs[i].start + OURPLAYLIST4_MIN_SHOW) : Math.max(last.end + 1.5, segs[i].start + 1);
    }
  }
  return segs;
}

/** The line on screen at t (the last one that has started), or -1 before the first. */
export function ourplaylist4SegAt(segs: readonly Ourplaylist4Seg[], t: number): number {
  let lo = 0;
  let hi = segs.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (segs[m].start <= t + 1e-9) lo = m + 1;
    else hi = m;
  }
  return lo - 1;
}

/**
 * Opacity of a word at t: a linear fade-in over `fadeSec` from its own start (reference ~0.28 s),
 * or from the line's start when Word by word is off.
 */
export function ourplaylist4WordAlpha(t: number, wordStart: number, segStart: number, s: Pick<Ourplaylist4Settings, 'fadeSec' | 'wordByWord'>): number {
  const from = s.wordByWord ? wordStart : segStart;
  const f = Math.max(0, s.fadeSec);
  if (t <= from) return t === from && f === 0 ? 1 : 0;
  if (f <= 1e-6) return 1;
  return Math.max(0, Math.min(1, (t - from) / f));
}

/**
 * Opacity of the lyrics at the very end of the clip: the last line fades out over `endFadeSec`
 * finishing 0.3 s before the clip's end (reference: fades 21.47 -> 21.66 in a 21.96 s clip).
 */
export function ourplaylist4EndFade(t: number, durationSec: number, s: Pick<Ourplaylist4Settings, 'endFade' | 'endFadeSec'>): number {
  if (!s.endFade || !(durationSec > 0)) return 1;
  const end = durationSec - 0.3;
  const f = Math.max(0.02, s.endFadeSec);
  if (t <= end - f) return 1;
  if (t >= end) return 0;
  return Math.max(0, Math.min(1, (end - t) / f));
}

// ---- handle (watermark) animation ------------------------------------------------------------------------

export interface Ourplaylist4WmState {
  /** Text visible part as fractions of its width [from, to]; null = text hidden. */
  wipe: [number, number] | null;
  /** Cursor bar: x in em from the text's left edge, height as a fraction (0..1) of the full bar.
   *  `anchor: 'bottom'` keeps the bar's bottom edge in place while it shrinks (the rest-phase shrink). */
  cursor: { x: number; h: number; anchor?: 'bottom' } | null;
}

const smooth = (x: number) => {
  const u = Math.max(0, Math.min(1, x));
  return u * u * (3 - 2 * u);
};

/**
 * The handle's loop at time t (reference timings, all scaled by wmTypeSec):
 *   grow (1.32x) — cursor grows from the top, left of the text
 *   slide (0.15x) — cursor slides to the text start
 *   type (0.94x) — the text wipes on left to right, cursor on the front
 *   settle (0.2x) — cursor steps right to its rest place (text end + gap)
 *   hold        — cursor on
 *   holdText    — cursor gone, text alone
 *   delete (1.14x) — text wipes away from the left
 *   shrink (1.36x) — the bar returns at its rest place and shrinks to nothing
 *   rest        — nothing until the next loop
 * `textWem` is the text width in em (the renderer measures it; default is the reference's
 * "@ourplaylist": 137 px at em 23.5, drawn at its natural width).
 */
export function ourplaylist4WmState(t: number, s: Pick<Ourplaylist4Settings, 'wmAnim' | 'wmCursor' | 'wmCycleSec' | 'wmStartSec' | 'wmTypeSec' | 'wmHoldSec' | 'wmHoldTextSec'>, textWem = 5.85): Ourplaylist4WmState {
  const none: Ourplaylist4WmState = { wipe: null, cursor: null };
  if (s.wmAnim === 'static') return { wipe: [0, 1], cursor: s.wmCursor ? { x: textWem + OURPLAYLIST4_GEOM.wmGapRight, h: 1 } : null };
  const cycle = Math.max(0.5, s.wmCycleSec);
  if (t < s.wmStartSec) return none;
  const tt = (t - s.wmStartSec) % cycle;
  const type = Math.max(0.05, s.wmTypeSec);
  const grow = type * 1.32;
  const slide = type * 0.15;
  const settle = type * 0.2;
  const del = type * 1.14;
  const typeOn = type * 0.94;
  const bar = (x: number, h: number) => (s.wmCursor ? { x, h: Math.max(0, Math.min(1, h)) } : null);
  let a = 0;
  if (tt < a + grow) return { wipe: null, cursor: bar(-OURPLAYLIST4_GEOM.wmGapLeft, 1 - Math.pow(1 - tt / grow, 1.6)) };
  a += grow;
  if (tt < a + slide) return { wipe: null, cursor: bar(-OURPLAYLIST4_GEOM.wmGapLeft * (1 - smooth((tt - a) / slide)), 1) };
  a += slide;
  if (tt < a + typeOn) {
    const p = (tt - a) / typeOn;
    return { wipe: [0, p], cursor: bar(p * textWem, 1) };
  }
  a += typeOn;
  if (tt < a + settle) return { wipe: [0, 1], cursor: bar(textWem + OURPLAYLIST4_GEOM.wmGapRight * smooth((tt - a) / settle), 1) };
  a += settle;
  if (tt < a + s.wmHoldSec) return { wipe: [0, 1], cursor: bar(textWem + OURPLAYLIST4_GEOM.wmGapRight, 1) };
  a += s.wmHoldSec;
  if (tt < a + s.wmHoldTextSec) return { wipe: [0, 1], cursor: null };
  a += s.wmHoldTextSec;
  if (tt < a + del) return { wipe: [(tt - a) / del, 1], cursor: null };
  a += del;
  // the bar comes back at its rest place and shrinks down to nothing (reference: 4.61 -> 5.5 s)
  const shrink = type * 1.36;
  if (tt < a + shrink) {
    const c = bar(textWem + OURPLAYLIST4_GEOM.wmGapRight, 1 - Math.pow((tt - a) / shrink, 1.5));
    return { wipe: null, cursor: c ? { ...c, anchor: 'bottom' } : null };
  }
  return none;
}

// ---- fonts ---------------------------------------------------------------------------------------------

/** Every face the style draws with by default (the library and the preview wait for these). */
export const OURPLAYLIST4_FONT_LOADS: readonly string[] = ['400 64px "Inter"'];

/** Font loads for a style's chosen face (an uploaded one included). */
export function ourplaylist4FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'ourplaylist4'> | null | undefined): string[] {
  if (style?.animationStyle !== 'ourplaylist-v4') return [];
  const s = ourplaylist4Settings(style);
  const out = new Set<string>(OURPLAYLIST4_FONT_LOADS);
  const f = OURPLAYLIST4_FONTS.find((x) => x.id === s.font);
  if (f) out.add(f.load);
  else if (s.font.startsWith('custom:')) out.add(`400 64px "${s.font.slice(7).replace(/"/g, '')}"`);
  return [...out];
}
