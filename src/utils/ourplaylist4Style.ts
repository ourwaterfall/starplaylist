/**
 * "ourplaylist v4" lyric style: pure (DOM-free, unit-tested) settings, timing, watermark and layout
 * logic. Drawing lives in ourplaylist4Renderer.ts. Every setting is nested in `style.ourplaylist4`
 * (one Firestore field).
 *
* Measured frame by frame on the reference clip 1000039940 (1280x720, 30 fps, 21.96 s):
 *  - Text: white Inter Regular squeezed to ~56 % width, cap height 77.5 px at 720p (em 105), one
 *    row centred on the frame (cap box centre y 50.15 %), straight apostrophes, case as written
 *    ("I don't need no fake love"). A wide, soft white glow around the letters (reaches ~45 px
 *    out, ~15 luma at 10 px, ~10 at 15 px, ~5 at 26 px): the Deep glow of the style's effect list.
 *  - Each word fades in linearly from 0 to white over ~0.32 s at its own start time: no move, no
 *    scale, no smear. The "grey" word in the reference is simply mid-fade.
*  - Line change: hard cut — the old line is on screen until the moment the next line's first word
*    starts to fade in. At the end of the clip the last line fades out in ~0.2 s.
 *  - Background: the reference clip is already a dark black & white night video (mean luma ~9,
 *    90th percentile 23) and the style leaves it as it is: grayscale on, no darkening, no contrast,
 *    no blur, no bloom, no vignette (all are settings). Flat near-black without a video.
*  - Handle: "@yourname" small at the bottom centre, same face at its natural (not squeezed) width, with a cursor bar. It loops every
 *    ~15.06 s: the bar grows down from 4 px to full height, drops to its rest height and slides to
 *    the text start, the handle wipes on left to right while the bar rides the front and sits 4 px
 *    higher, the bar steps aside, holds, shrinks down to the baseline, the text stays alone, wipes
 *    away from the left with the bar riding the front, then the bar comes back right of the text,
 *    slides to its rest place and shrinks to nothing. Blank by default; a still (non-animated)
 *    handle is one switch away.
*/
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { SHARED_FONTS } from './fontCatalogue';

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
  // 2026-12-31 the one shared font list (fontCatalogue.ts, Primo v2's 19 faces); the style's own default Inter stays first
  ...SHARED_FONTS.filter((f) => f.id !== 'arial').map((f) => ({ id: f.id, label: f.label, family: f.stack, weight: f.weight, load: f.load })),
];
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
  /** Text size, % of the reference (cap height 77.5 px at 720p). */
  textSize: number;
  /** Letter width: the reference is squeezed to 55 % (Inter is a little wider than the reference face). */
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
  /** Fade-in of each word, s (reference 0.32). */
  fadeSec: number;
  /** Each word fades in at its own start (off: the whole line fades in together). */
  wordByWord: boolean;
  lineChange: Ourplaylist4LineChange;
  /** Fade-out of the old line when Line change is Fade, s. */
  lineFadeSec: number;
  /** Canvas glow around the letters, % (reference 0: the halo of the clip is the Deep glow effect). */
  glow: number;
  /** Glow size, %. */
  glowSize: number;
  /** The last line fades out before the clip ends (reference). */
  endFade: boolean;
  /** That fade, s (reference 0.2). */
  endFadeSec: number;
  /** Black & white video (reference). */
  bgGrey: boolean;
  /** Darken the video, % (reference 0: the clip is already a dark night video). */
  bgDim: number;
  /** Contrast, % (reference 100). */
  bgContrast: number;
  /** Soften the video, px at 720p (reference 0). */
  bgBlur: number;
  /** Bloom on the bright parts (street lamps), % (reference 0). */
  bgBloom: number;
  /** Vignette, % (reference 0). */
  vignette: number;
  /** Flat background when there is no video. */
  bg: string;
  wmText: string;
  wmShow: boolean;
  wmAnim: Ourplaylist4WmAnim;
  wmCursor: boolean;
  wmSize: number;
  wmOpacity: number;
  /** Handle baseline, % of the frame height (reference 95.05). */
  wmY: number;
  /** One loop of the handle animation, s (reference 15.06). */
  wmCycleSec: number;
  /** When the first loop starts, s (reference 0.13). */
  wmStartSec: number;
  /** Typing time of the handle (and the same speed to wipe it away), s (reference 0.66). */
  wmTypeSec: number;
  /** Hold with the cursor on after it settles, s (reference 0: it shrinks away straight away). */
  wmHoldSec: number;
  /** Hold the text alone after the cursor vanishes, s (reference 1.31). */
  wmHoldTextSec: number;
}

export const OURPLAYLIST4_DEFAULTS: Ourplaylist4Settings = {
  v: OURPLAYLIST4_VERSION,
  text: '#FFFFFF',
  font: 'inter',
  textSize: 100,
  letterWidth: 54.9,
  letterSpacing: 0,
  textCase: 'asis',
  textX: 50.2,
  textY: 50.25,
  maxWidth: 92,
  // 2026-12-30 (the user: "the words are still way too long, up to 1-4 words max per line, it
  // doesn't always need to end at 4, it could be any number but below 4"): at most 4 words a line.
  maxWords: 4,
  fadeSec: 0.32,
  wordByWord: true,
  lineChange: 'cut',
  lineFadeSec: 0.18,
  glow: 0,
  glowSize: 100,
  endFade: true,
  endFadeSec: 0.2,
  bgGrey: true,
  bgDim: 0,
  bgContrast: 100,
  bgBlur: 0,
  bgBloom: 0,
  vignette: 0,
  bg: '#0A0A0A',
  wmText: '',
  wmShow: true,
  wmAnim: 'type',
  wmCursor: true,
  wmSize: 100,
  wmOpacity: 100,
  wmY: 95.05,
  wmCycleSec: 15.06,
  wmStartSec: 0.13,
  wmTypeSec: 0.66,
  wmHoldSec: 0,
  wmHoldTextSec: 1.31,
};

/** Slider ranges (the panel and the clamping read the same table). */
export const OURPLAYLIST4_SPEC = {
  textSize: { min: 40, max: 250, step: 1 },
  letterWidth: { min: 40, max: 130, step: 0.1 },
  letterSpacing: { min: -10, max: 30, step: 1 },
  textX: { min: 10, max: 90, step: 0.1 },
  textY: { min: 10, max: 90, step: 0.1 },
  maxWidth: { min: 40, max: 100, step: 1 },
  maxWords: { min: 1, max: 4, step: 1 },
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
  /** Text em (px) at size 100 %: the reference cap height is 77.5 px at 720p (Inter's cap is ~0.735 em). */
  em: 105,
  /** Reference frame width the unit is measured against. */
  refW: 1280,
  /** Handle em (px) at size 100 % (ascender 17 px, x-height 12 px). */
  wmEm: 23.5,
  /** The handle is NOT squeezed like the lyrics: it is drawn at its natural width (reference 137 px wide). */
  wmSx: 1,
  /** Handle cursor bar (em): gap before the text, gap after it, bar width, top above baseline, height. */
  wmGapLeft: 0.6,
  wmGapRight: 0.42,
  wmBarW: 0.11,
  wmBarTop: -0.8,
  wmBarH: 1.12,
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
 * Opacity of a word at t: a linear fade-in over `fadeSec` from its own start (reference 0.32 s),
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
  /** Cursor bar, in em of the handle: x from the text's left edge, top and height measured up from
   *  the text baseline (negative = above the baseline). Null = no bar. */
  cursor: { x: number; top: number; h: number } | null;
}
const smooth = (x: number) => {
  const u = Math.max(0, Math.min(1, x));
  return u * u * (3 - 2 * u);
};
/** How far (em) the bar sits above its rest place while it rides the typing / wiping text. */
const BAR_LIFT = 0.17;
/** The bar's rest place: top wmBarTop, bottom wmBarTop + wmBarH (= 0.32 em above the baseline). */
/**
 * The handle's loop at time t (reference timings, all scaled by wmTypeSec):
 *   grow (1.29x) — the bar grows down from its lifted top (reference rows 662 -> 691)
 *   slide (0.175x) — the bar drops to its rest height and slides to the text start
 *   type (0.985x) — the text wipes on left to right, the bar riding its front and lifting 4 px
 *   settle (0.30x) — the bar steps right to its rest place (text end + gap)
 *   hold        — the bar on at rest (wmHoldSec, 0 in the reference)
 *   shrink (0.94x) — the bar shrinks down to the baseline, the text stays alone
 *   holdText    — the text alone (reference 1.31 s)
 *   delete (1.16x) — the text wipes away from the left (ease in and out), the bar riding its front
 *   backSlide (0.27x) — the bar comes back just right of the text and slides to its rest place
 *   backShrink (1.03x) — the bar shrinks down to nothing
 *   rest        — nothing until the next loop
 * `textWem` is the text width in em (the renderer measures it; default is the reference's
 * "@ourplaylist": 137 px at em 23.5, drawn at its natural width).
 */
export function ourplaylist4WmState(t: number, s: Pick<Ourplaylist4Settings, 'wmAnim' | 'wmCursor' | 'wmCycleSec' | 'wmStartSec' | 'wmTypeSec' | 'wmHoldSec' | 'wmHoldTextSec'>, textWem = 5.85): Ourplaylist4WmState {
  const G = OURPLAYLIST4_GEOM;
  const none: Ourplaylist4WmState = { wipe: null, cursor: null };
  const restTop = G.wmBarTop;
  const liftedTop = G.wmBarTop - BAR_LIFT;
  if (s.wmAnim === 'static') return { wipe: [0, 1], cursor: s.wmCursor ? { x: textWem + G.wmGapRight, top: restTop, h: G.wmBarH } : null };
  const cycle = Math.max(0.5, s.wmCycleSec);
  if (t < s.wmStartSec) return none;
  const tt = (t - s.wmStartSec) % cycle;
  const type = Math.max(0.05, s.wmTypeSec);
  const grow = type * 1.29;
  const slide = type * 0.175;
  const typeOn = type * 0.985;
  const settle = type * 0.3;
  const shrink = type * 0.94;
  const del = type * 1.16;
  const backSlide = type * 0.27;
  const backShrink = type * 1.03;
  const bar = (x: number, top: number, h: number): Ourplaylist4WmState['cursor'] =>
    s.wmCursor ? { x, top, h: Math.max(0, h) } : null;
  const restX = textWem + G.wmGapRight;
  let a = 0;
  // grow: top fixed at the lifted top, bottom falls from the top to the rest bottom (linear)
  if (tt < a + grow) {
    const p = tt / grow;
    return { wipe: null, cursor: bar(-G.wmGapLeft, liftedTop * (1 - p) + restTop * p, BAR_LIFT * (1 - p) + G.wmBarH * p) };
  }
  a += grow;
  if (tt < a + slide) return { wipe: null, cursor: bar(-G.wmGapLeft * (1 - smooth((tt - a) / slide)), restTop, G.wmBarH) };
  a += slide;
  if (tt < a + typeOn) {
    const p = 1 - Math.pow(1 - (tt - a) / typeOn, 1.3);
    return { wipe: [0, p], cursor: bar(p * textWem, restTop + (liftedTop - restTop) * p, G.wmBarH) };
  }
  a += typeOn;
  if (tt < a + settle) return { wipe: [0, 1], cursor: bar(textWem + G.wmGapRight * smooth((tt - a) / settle), liftedTop, G.wmBarH) };
  a += settle;
  if (tt < a + s.wmHoldSec) return { wipe: [0, 1], cursor: bar(restX, liftedTop, G.wmBarH) };
  a += s.wmHoldSec;
  // the bar shrinks down to the baseline (its bottom drifts the last 4 px down); the text stays alone
  if (tt < a + shrink) {
    const p = Math.pow((tt - a) / shrink, 1.1);
    return { wipe: [0, 1], cursor: bar(restX, liftedTop + (G.wmBarH + BAR_LIFT) * p, G.wmBarH * (1 - p)) };
  }
  a += shrink;
  if (tt < a + s.wmHoldTextSec) return { wipe: [0, 1], cursor: null };
  a += s.wmHoldTextSec;
  // the text wipes away from the left, the bar riding its front
  if (tt < a + del) {
    const p = smooth((tt - a) / del);
    return { wipe: [p, 1], cursor: bar(p * textWem, liftedTop, G.wmBarH) };
  }
  a += del;
  // the bar comes back just right of the text, slides to its rest place, then shrinks to nothing
  if (tt < a + backSlide) {
    const u = smooth((tt - a) / backSlide);
    return { wipe: null, cursor: bar(textWem + 0.1 + (G.wmGapRight - 0.1) * u, restTop, G.wmBarH) };
  }
  a += backSlide;
  if (tt < a + backShrink) {
    const p = (tt - a) / backShrink;
    return { wipe: null, cursor: bar(restX, restTop + (G.wmBarH - 0.13) * p, G.wmBarH * (1 - p)) };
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
