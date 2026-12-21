/**
 * "natlusmd v1 (draft)": pure (DOM-free, unit-tested) logic.
 *
 * Measured on the four reference clips (1000032782..85; review15/natlusmd, scripts in that folder):
 *  - Two colours per video, a dark and a light one. Every on-screen item (a lyric line, or "..." in
 *    a gap) sits on ONE of them with its text in the OTHER, and the background flips with a hard cut
 *    on every new item (3 of 4 clips open dark). The intro shows "..." with the background flipping
 *    every 2 beats (clip 4: ~1.3 s at 95 BPM). Clips 2 and 4 keep a line up through 2-4 s gaps
 *    until the next line (no "..."); clip 3 flips every ~0.53 s in its gaps -> "..." only in gaps
 *    of 6 s or more by default (slider).
 *  - Words of a line build a compact word cloud, centred on the frame (final bbox centre
 *    0.50/0.50 +- 0.02), upright, Arial Narrow (Liberation Sans Narrow fits within 3-5 % width),
 *    sizes from a vertical em of ~0.10 to ~0.27 of the frame height (median ~0.155; short function
 *    words small, held words big), packed edge to edge with small gaps.
 *  - Each word appears when sung: a linear 0->1 fade over ~0.25 s, while it SLIDES into its final
 *    place along one axis (70 % horizontal) from 0.05-0.11 x height away. Slide = power ease-out
 *    p = 1.6 (14 tracked words, rms 0.2-0.3 px): x(u) = 1 - (1-u)^1.6 over 1.6-2.7 s, cut short so it
 *    ends by the line's end. Nothing else moves (no zoom, no rotation).
 *  - End of an item: the whole thing fades out linearly over 0.2 s, ending 2 frames (~67 ms) before
 *    the next item, which then cuts in on the flipped background.
 *  - Echo: two copies of the whole text layer, Gaussian-blurred (sigma ~9 px at 720 p), one down-right
 *    at about (+0.24 W, +0.53 H) at full strength, one up-left at about (-0.34 W, -0.50 H) at ~75 %.
 *    The offsets are fixed per video (they differ a little between videos), so they come from the seed.
 *  - "...": three square dots (9.5 px at 720 p, 32 px apart) centred at (0.5 W, 0.493 H).
 *  - Watermark: the handle is one more (small, em 0.055 x height) word of the cloud on some lines
 *    (every ~3rd), fading/sliding in with one of the line's words.
 *  - Frame flicker: global brightness steps of +-6 % (std ~3.3 %), a new value every 2 frames.
 *  - One line in ~20 is set in italic (clip 4).
 *  - Clip 1 is the "clean" variant: no echo, words flicker in (half-clipped frame, gap, full, half,
 *    full) instead of fading -> entry 'flicker'.
 *
 * Every random choice comes from `seed`, so the preview and the export draw identical frames.
 */
import type { LyricLine } from '../types/studio';

// ---- Settings ----------------------------------------------------------------------------------

export type NatPaletteId = 'navy' | 'plum' | 'indigo' | 'aubergine' | 'custom';
export type NatEntry = 'slide' | 'fade' | 'flicker';

export interface NatlusmdSettings {
  v: number;
  /** Layout seed: word sizes, places, slide directions, echo offsets. Re-roll = new seed. */
  seed: number;
  palette: NatPaletteId;
  /** Custom palette colours (palette = 'custom'). */
  darkColor: string;
  lightColor: string;
  /** First item on the dark colour (reference). */
  startDark: boolean;
  /** Text size, 100 = the reference (median vertical em 15.5 % of the frame height at 16:9). */
  textSize: number;
  /** 0-100: how different the word sizes are (100 = the reference spread). */
  sizeVariety: number;
  /** Longest on-screen cluster in words (longer lyric lines are cut). */
  maxWords: number;
  /** Space between words, 100 = the reference. */
  spacing: number;
  /** Word entry: fade + slide (reference clips 2-4), fade only, or flicker (clip 1). */
  entry: NatEntry;
  /** Fade-in length in ms (reference 250). */
  fadeInMs: number;
  /** Slide distance, 100 = the reference (0.05-0.11 x height). */
  slideDist: number;
  /** Slide length, 100 = the reference (1.6-2.7 s). */
  slideTime: number;
  /** Fade-out of the whole item before the next one, ms (reference 200; 0 = hard cut). */
  fadeOutMs: number;
  /** Blurred echo copies of the text. */
  echoOn: boolean;
  /** Echo blur, px at 720 p (reference 9). */
  echoBlur: number;
  /** 0-100 echo strength (100 = reference: down-right 100 %, up-left 75 %). */
  echoOpacity: number;
  /** "..." in the intro and in gaps of at least `dotsGapSec` seconds (clips 2 and 4 keep the line through 2-4 s gaps). */
  dotsOn: boolean;
  dotsGapSec: number;
  /** Background flips every N beats while "..." is up (0 = never). Reference 2. */
  gapFlipBeats: number;
  /** BPM for the gap flips (0 = the project's BPM, else 110). */
  gapFlipBpm: number;
  /** 0-100 frame brightness flicker (100 = the reference +-6 %). */
  flicker: number;
  /** 0-50 % of lines set in italic (reference ~1 in 20). */
  italicChance: number;
  /** Watermark on every Nth line (1-6); it is a small word of the cloud. */
  wmEvery: number;
  /** Watermark size, 100 = the reference (em 5.5 % of the frame height). */
  wmSize: number;
}

export const NATLUSMD_VERSION = 1;

export const NAT_PALETTES: Record<Exclude<NatPaletteId, 'custom'>, { label: string; dark: string; light: string }> = {
  navy: { label: 'Navy & cream', dark: '#1B1669', light: '#ECEADF' },
  plum: { label: 'Plum & lilac', dark: '#1E1331', light: '#9D93A7' },
  indigo: { label: 'Indigo & periwinkle', dark: '#110B31', light: '#9A93BE' },
  aubergine: { label: 'Aubergine & sand', dark: '#300730', light: '#D4B682' },
};

export const NATLUSMD_DEFAULTS: NatlusmdSettings = {
  v: NATLUSMD_VERSION,
  seed: 1,
  palette: 'indigo',
  darkColor: '#110B31',
  lightColor: '#9A93BE',
  startDark: true,
  textSize: 100,
  sizeVariety: 100,
  maxWords: 8,
  spacing: 100,
  entry: 'slide',
  fadeInMs: 250,
  slideDist: 100,
  slideTime: 100,
  fadeOutMs: 200,
  echoOn: true,
  echoBlur: 9,
  echoOpacity: 100,
  dotsOn: true,
  dotsGapSec: 6,
  gapFlipBeats: 2,
  gapFlipBpm: 0,
  flicker: 100,
  italicChance: 5,
  wmEvery: 3,
  wmSize: 100,
};

const HEX = /^#[0-9a-fA-F]{6}$/;
function num(v: unknown, lo: number, hi: number, d: number): number {
  const n = typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
}
function pick<T extends string>(v: unknown, allowed: readonly T[], d: T): T {
  return allowed.includes(v as T) ? (v as T) : d;
}
function hex(v: unknown, d: string): string {
  return typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d;
}

/** The style's settings with every field validated; missing fields use the defaults. */
export function natlusmdSettings(style: { natlusmd?: Partial<NatlusmdSettings> } | null | undefined): NatlusmdSettings {
  const r = (style?.natlusmd ?? {}) as Record<string, unknown>;
  const D = NATLUSMD_DEFAULTS;
  return {
    v: NATLUSMD_VERSION,
    seed: Math.round(num(r.seed, 0, 999999, D.seed)),
    palette: pick(r.palette, ['navy', 'plum', 'indigo', 'aubergine', 'custom'] as const, D.palette),
    darkColor: hex(r.darkColor, D.darkColor),
    lightColor: hex(r.lightColor, D.lightColor),
    startDark: r.startDark !== false,
    textSize: num(r.textSize, 40, 220, D.textSize),
    sizeVariety: num(r.sizeVariety, 0, 200, D.sizeVariety),
    maxWords: Math.round(num(r.maxWords, 2, 14, D.maxWords)),
    spacing: num(r.spacing, 0, 300, D.spacing),
    entry: pick(r.entry, ['slide', 'fade', 'flicker'] as const, D.entry),
    fadeInMs: num(r.fadeInMs, 0, 1500, D.fadeInMs),
    slideDist: num(r.slideDist, 0, 300, D.slideDist),
    slideTime: num(r.slideTime, 25, 300, D.slideTime),
    fadeOutMs: num(r.fadeOutMs, 0, 1500, D.fadeOutMs),
    echoOn: r.echoOn !== false,
    echoBlur: num(r.echoBlur, 0, 40, D.echoBlur),
    echoOpacity: num(r.echoOpacity, 0, 100, D.echoOpacity),
    dotsOn: r.dotsOn !== false,
    dotsGapSec: num(r.dotsGapSec, 0.5, 10, D.dotsGapSec),
    gapFlipBeats: Math.round(num(r.gapFlipBeats, 0, 16, D.gapFlipBeats)),
    gapFlipBpm: num(r.gapFlipBpm, 0, 240, D.gapFlipBpm),
    flicker: num(r.flicker, 0, 300, D.flicker),
    italicChance: num(r.italicChance, 0, 50, D.italicChance),
    wmEvery: Math.round(num(r.wmEvery, 1, 6, D.wmEvery)),
    wmSize: num(r.wmSize, 40, 300, D.wmSize),
  };
}

/** The two colours in use. */
export function natColors(s: Pick<NatlusmdSettings, 'palette' | 'darkColor' | 'lightColor'>): { dark: string; light: string } {
  if (s.palette === 'custom') return { dark: s.darkColor, light: s.lightColor };
  const p = NAT_PALETTES[s.palette] ?? NAT_PALETTES.indigo;
  return { dark: p.dark, light: p.light };
}

// ---- Measured constants (fractions of the layout unit = frame height at 16:9) -------------------

/** Median vertical em of a word. */
export const NAT_BASE_EM = 0.155;
/** Watermark em. */
export const NAT_WM_EM = 0.055;
/** Word fade-in / slide: power ease-out exponent (fitted 1.49-1.63 on 14 words). */
export const NAT_SLIDE_POW = 1.6;
/** Slide distance range (unit fractions) and duration range (s). */
export const NAT_SLIDE_MIN = 0.05;
export const NAT_SLIDE_MAX = 0.108;
export const NAT_SLIDE_T_MIN = 1.6;
export const NAT_SLIDE_T_MAX = 2.7;
/** Fade-out ends this long before the next item (2 frames at 30 fps). */
export const NAT_OUT_LEAD = 0.067;
/** Intro "..." when the first line starts at least this late. */
export const NAT_INTRO_DOTS_SEC = 1;
/** A line stays this long after its last word when a "..." gap follows. */
export const NAT_HOLD_SEC = 0.6;
/** "..." geometry: dot side, pitch, centre y (fractions of the unit / height). */
export const NAT_DOT_SIZE = 9.5 / 720;
export const NAT_DOT_PITCH = 32 / 720;
export const NAT_DOT_Y = 0.493;
/** Echo offsets (fractions of W, H): ranges over the three echo clips; the seed picks one. */
export const NAT_ECHO_A = { x: [0.22, 0.262], y: [0.49, 0.58] } as const;
export const NAT_ECHO_B = { x: [-0.357, -0.326], y: [-0.59, -0.44] } as const;
export const NAT_ECHO_B_ALPHA = 0.75;
/** Frame flicker amplitude at 100 (uniform +-6 % -> std 3.5 %), new value every 2 frames at 30 fps. */
export const NAT_FLICKER_AMP = 0.06;
export const NAT_FLICKER_HZ = 15;

/** Layout unit: the frame height at 16:9 and wider, the width for tall frames. */
export function natUnit(width: number, height: number): number {
  return Math.min(height, width);
}

// ---- Seeded randomness -------------------------------------------------------------------------

/** 32-bit integer hash of any number of integers -> [0, 1). */
export function hash01(...xs: number[]): number {
  let h = 0x811c9dc5;
  for (const x of xs) {
    let k = Math.imul((x | 0) ^ 0x9e3779b9, 0x85ebca6b);
    k ^= k >>> 13;
    h = Math.imul(h ^ k, 0x01000193);
    h ^= h >>> 15;
  }
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Small deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = (seed | 0) ^ 0x2545f491;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Echo offsets for this seed (fractions of W and H). */
export function natEchoOffsets(seed: number): { a: { x: number; y: number }; b: { x: number; y: number } } {
  const lerp = (r: readonly [number, number], k: number) => r[0] + (r[1] - r[0]) * k;
  return {
    a: { x: lerp(NAT_ECHO_A.x, hash01(seed, 901)), y: lerp(NAT_ECHO_A.y, hash01(seed, 902)) },
    b: { x: lerp(NAT_ECHO_B.x, hash01(seed, 903)), y: lerp(NAT_ECHO_B.y, hash01(seed, 904)) },
  };
}

/** Frame brightness factor (1 = none). */
export function natFlicker(t: number, seed: number, amount: number): number {
  if (amount <= 0) return 1;
  const step = Math.floor(Math.max(0, t) * NAT_FLICKER_HZ + 1e-6);
  return 1 + NAT_FLICKER_AMP * (amount / 100) * (2 * hash01(seed, 77, step) - 1);
}

// ---- Timeline ----------------------------------------------------------------------------------

export interface NatWord {
  text: string;
  start: number;
  end: number;
  /** The watermark handle drawn as a small word of the cloud. */
  wm?: boolean;
}

export interface NatItem {
  kind: 'line' | 'dots';
  /** Index of the lyric line (lines) / of the item (dots); feeds the seed. */
  key: number;
  start: number;
  /** When the next item cuts in (Infinity for the last). */
  end: number;
  words: NatWord[];
  italic: boolean;
}

export interface NatBgSeg {
  start: number;
  end: number;
  dark: boolean;
}

export interface NatTimeline {
  items: NatItem[];
  bg: NatBgSeg[];
}

function validLine(l: LyricLine | null | undefined): l is LyricLine {
  return Boolean(l && Number.isFinite(l.start) && Number.isFinite(l.end) && typeof l.text === 'string' && l.text.trim());
}

/** Words of a line with usable times (a line without word timing is spread evenly). */
export function natLineWords(line: LyricLine): NatWord[] {
  const ws = Array.isArray(line.words) ? line.words.filter((w) => w && typeof w.text === 'string' && w.text.trim()) : [];
  if (ws.length && ws.every((w) => Number.isFinite(w.start))) {
    return ws.map((w, i) => {
      const start = Math.max(line.start, w.start);
      const nextStart = ws[i + 1]?.start;
      const end = Number.isFinite(w.end) && w.end > start ? w.end : Number.isFinite(nextStart) ? Math.max(start + 0.05, nextStart as number) : Math.max(start + 0.2, line.end);
      return { text: w.text.trim(), start, end };
    });
  }
  const parts = line.text.split(/\s+/).filter(Boolean);
  const span = Math.max(0.05, line.end - line.start);
  return parts.map((text, i) => ({
    text,
    start: line.start + (span * i) / Math.max(1, parts.length),
    end: line.start + (span * (i + 1)) / Math.max(1, parts.length),
  }));
}

/** Which word of a line carries the watermark (never the first when there are others). */
export function wmAnchor(nWords: number, seed: number, key: number): number {
  if (nWords <= 1) return 0;
  return 1 + Math.floor(hash01(seed, key, 31) * (nWords - 1));
}

export function natTimeline(
  lines: LyricLine[],
  s: Pick<NatlusmdSettings, 'dotsOn' | 'dotsGapSec' | 'gapFlipBeats' | 'gapFlipBpm' | 'startDark' | 'seed' | 'italicChance' | 'wmEvery'>,
  opts: { bpm?: number; wmText?: string } = {}
): NatTimeline {
  const ls = (Array.isArray(lines) ? lines : []).filter(validLine).slice().sort((a, b) => a.start - b.start);
  const items: NatItem[] = [];
  const dots = (start: number, end: number) => {
    if (end - start < 0.2) return;
    items.push({ kind: 'dots', key: 10000 + items.length, start, end, words: [{ text: '...', start, end }], italic: false });
  };
  const wm = (opts.wmText ?? '').trim();
  // intro: "..." until the first line whenever it starts after ~1 s (all reference clips with an intro)
  if (s.dotsOn && ls.length && ls[0].start >= NAT_INTRO_DOTS_SEC) dots(0, ls[0].start);
  if (s.dotsOn && !ls.length) dots(0, Number.POSITIVE_INFINITY);
  ls.forEach((l, i) => {
    const next = ls[i + 1];
    let end = next ? next.start : Number.POSITIVE_INFINITY;
    const lastWordEnd = Math.max(l.end, ...natLineWords(l).map((w) => w.end));
    const withDots = Boolean(next && s.dotsOn && next.start - lastWordEnd >= s.dotsGapSec);
    if (withDots) end = Math.min(next!.start, lastWordEnd + NAT_HOLD_SEC);
    const words = natLineWords(l);
    if (wm && words.length && i % s.wmEvery === 0) {
      const a = wmAnchor(words.length, s.seed, i);
      words.splice(a + 1, 0, { text: wm, start: words[a].start, end: words[a].end, wm: true });
    }
    items.push({ kind: 'line', key: i, start: l.start, end, words, italic: hash01(s.seed, i, 47) * 100 < s.italicChance });
    if (withDots) dots(end, next!.start);
  });
  // background: flips on every item, and every N beats inside a "..." gap
  const bg: NatBgSeg[] = [];
  let dark = s.startDark;
  const bpm = s.gapFlipBpm > 0 ? s.gapFlipBpm : opts.bpm && opts.bpm > 30 ? opts.bpm : 110;
  const flipSec = s.gapFlipBeats > 0 ? (s.gapFlipBeats * 60) / bpm : 0;
  items.forEach((it, k) => {
    const segStart = k === 0 ? Math.min(0, it.start) : it.start;
    if (it.kind === 'dots' && flipSec > 0 && Number.isFinite(it.end)) {
      let t0 = segStart;
      // a flip only when at least ~60 % of an interval is left, so no 1-frame slivers
      while (it.end - t0 > flipSec * 1.6) {
        bg.push({ start: t0, end: t0 + flipSec, dark });
        dark = !dark;
        t0 += flipSec;
      }
      bg.push({ start: t0, end: it.end, dark });
    } else {
      bg.push({ start: segStart, end: it.end, dark });
    }
    dark = !dark;
  });
  if (!bg.length) bg.push({ start: Number.NEGATIVE_INFINITY, end: Number.POSITIVE_INFINITY, dark: s.startDark });
  else bg[0].start = Number.NEGATIVE_INFINITY;
  return { items, bg };
}

export function natItemAt(tl: NatTimeline, t: number): number {
  let lo = 0;
  let hi = tl.items.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (tl.items[m].start <= t) {
      ans = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  if (ans < 0) return -1;
  return t < tl.items[ans].end ? ans : -1;
}

export function natBgDarkAt(tl: NatTimeline, t: number): boolean {
  for (const b of tl.bg) if (t >= b.start && t < b.end) return b.dark;
  return tl.bg.length ? tl.bg[tl.bg.length - 1].dark : true;
}

/** Whole-item opacity: linear fade-out ending NAT_OUT_LEAD before the next item. */
export function natItemAlpha(it: NatItem, t: number, fadeOutMs: number): number {
  if (!Number.isFinite(it.end)) return 1;
  const outEnd = it.end - NAT_OUT_LEAD;
  const f = fadeOutMs / 1000;
  if (f <= 0) return t < it.end ? 1 : 0;
  return Math.min(1, Math.max(0, (outEnd - t) / f));
}

/** Word entry opacity (fade or flicker) and, for flicker, the visible fraction from the right. */
export function natWordEntry(entry: NatEntry, age: number, fadeInMs: number, seed: number, wordKey: number): { alpha: number; clipFrom: number } {
  if (age < 0) return { alpha: 0, clipFrom: 0 };
  if (entry === 'flicker') {
    // clip 1 (30 fps): half-clipped at half strength, gone, full, half, full (two variants)
    const k = Math.floor(age * 30 + 1e-6);
    const v = hash01(seed, wordKey, 5) < 0.5;
    const pat = v ? [0.5, 0, 1, 0.5, 1] : [0, 0.5, 1, 0, 1];
    if (k >= pat.length) return { alpha: 1, clipFrom: 0 };
    const first = v ? k === 0 : k === 1;
    return { alpha: pat[k], clipFrom: first ? 0.3 + 0.3 * hash01(seed, wordKey, 6) : 0 };
  }
  const f = fadeInMs / 1000;
  return { alpha: f <= 0 ? 1 : Math.min(1, age / f), clipFrom: 0 };
}

/** Slide progress offset: 1 at the start -> 0 when settled (power ease-out). */
export function natSlideLeft(age: number, dur: number): number {
  if (age <= 0) return 1;
  if (dur <= 0 || age >= dur) return 0;
  return (1 - age / dur) ** NAT_SLIDE_POW;
}

// ---- Layout ------------------------------------------------------------------------------------

/** Ink metrics of a word at a given em (px): advance width and ink above / below the baseline. */
export interface NatMeasure {
  width: number;
  ascent: number;
  descent: number;
}
export type NatMeasureFn = (text: string, emPx: number, italic: boolean) => NatMeasure;

export interface NatPlaced {
  text: string;
  wm: boolean;
  emPx: number;
  /** Baseline-left of the word in its final place, frame px. */
  x: number;
  y: number;
  width: number;
  ascent: number;
  descent: number;
  start: number;
  /** Slide: unit direction it comes FROM and the distance (px), and its duration. */
  dx: number;
  dy: number;
  dist: number;
  slideSec: number;
  key: number;
}

const SMALL_WORDS = new Set(
  'a an the i i\'m im me my mine you your yours we us our it its it\'s is are am was were be been to of in on at by for from and or but so if no not do don\'t just oh ooh yeah la na up out with as that this'.split(' ')
);

export function isSmallWord(t: string): boolean {
  return SMALL_WORDS.has(t.toLowerCase().replace(/[^a-z']/g, ''));
}

/** Gaussian-ish variate in about [-1.7, 1.7] from three uniforms. */
function zOf(r: () => number): number {
  return (r() + r() + r() - 1.5) * 1.15;
}

/**
 * Final word-cloud layout of one item. Greedy packing: each word takes the candidate slot (beside /
 * above / below an already placed word, aligned top / centre / bottom or left / centre / right)
 * that keeps the cluster most compact near the target aspect, never overlapping another word. Then
 * the cluster is scaled to fit and centred on the frame.
 */
export function natLayout(
  item: NatItem,
  W: number,
  H: number,
  s: Pick<NatlusmdSettings, 'seed' | 'textSize' | 'sizeVariety' | 'spacing' | 'slideDist' | 'slideTime' | 'wmSize' | 'entry'>,
  measure: NatMeasureFn
): NatPlaced[] {
  const u = natUnit(W, H);
  if (item.kind === 'dots' || !item.words.length) return [];
  const r = rng(Math.floor(hash01(s.seed, item.key, 1) * 2 ** 31));
  const base = u * NAT_BASE_EM * (s.textSize / 100);
  const variety = s.sizeVariety / 100;
  type Box = { x0: number; y0: number; x1: number; y1: number };
  const placed: NatPlaced[] = [];
  const boxes: Box[] = [];
  const aspectTarget = Math.min(2.1, Math.max(0.9, (W / H) * 1.15));
  const overlaps = (b: Box, gx: number, gy: number) =>
    boxes.some((o) => b.x0 < o.x1 + gx && b.x1 > o.x0 - gx && b.y0 < o.y1 + gy && b.y1 > o.y0 - gy);
  // word size multipliers first, so a line of only small / short words ("la la la") still gets a
  // big word like the reference: the biggest word of a line is at least 1.15 x the base em
  const mults = item.words.map((w) => {
    if (w.wm) return (NAT_WM_EM / NAT_BASE_EM) * (s.wmSize / 100);
    let m = Math.exp(0.3 * variety * zOf(r));
    if (isSmallWord(w.text)) m *= 1 - 0.22 * Math.min(1, variety);
    const held = Math.min(1.5, Math.max(0, w.end - w.start));
    m *= 1 + 0.25 * Math.min(1, variety) * Math.min(1, Math.max(-0.4, (held - 0.35) / 0.8));
    // the line's last (sung-out) word lands biggest in the reference ("mind" 183 px at 720 p in clip 4)
    const lastReal = item.words.map((x) => !x.wm).lastIndexOf(true);
    if (item.words.indexOf(w) === lastReal && !isSmallWord(w.text)) m *= 1 + 0.4 * Math.min(1, variety);
    return Math.min(1.85, Math.max(0.55, m));
  });
  const maxM = Math.max(0, ...mults.filter((_, i) => !item.words[i].wm));
  const lift = maxM > 0 && maxM < 1.15 ? 1.15 / maxM : 1;
  item.words.forEach((w, i) => {
    const m = w.wm ? mults[i] : Math.min(1.85, mults[i] * lift);
    const em = base * m;
    const ms = measure(w.text, em, item.italic);
    const wv = Math.max(1, ms.width);
    const asc = Math.max(1, ms.ascent);
    const des = Math.max(0, ms.descent);
    let x = 0;
    let y = 0;
    if (i > 0) {
      const gapK = s.spacing / 100;
      type Cand = { x: number; y: number; cost: number };
      let best: Cand | null = null;
      const cur = boxes.reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }));
      const cx = (cur.x0 + cur.x1) / 2;
      const cy = (cur.y0 + cur.y1) / 2;
      boxes.forEach((o, j) => {
        const small = Math.min(em, placed[j].emPx);
        const gx = 0.3 * small * gapK;
        const gy = 0.22 * small * gapK;
        for (let sd = 0; sd < 4; sd++) {
          for (let al = 0; al < 3; al++) {
            let bx: number;
            let by: number; // baseline
            if (sd === 0 || sd === 1) {
              bx = sd === 0 ? o.x1 + gx : o.x0 - gx - wv;
              by = al === 0 ? o.y0 + asc : al === 1 ? (o.y0 + o.y1) / 2 + (asc - des) / 2 : o.y1 - des;
            } else {
              by = sd === 2 ? o.y0 - gy - des : o.y1 + gy + asc;
              const span = o.x1 - o.x0;
              bx = al === 0 ? o.x0 : al === 1 ? o.x0 + (span - wv) / 2 : o.x1 - wv;
              bx += (r() - 0.5) * 0.3 * Math.min(span, wv);
            }
            const b = { x0: bx, y0: by - asc, x1: bx + wv, y1: by + des };
            if (overlaps(b, gx * 0.9, gy * 0.9)) continue;
            const u0 = { x0: Math.min(cur.x0, b.x0), y0: Math.min(cur.y0, b.y0), x1: Math.max(cur.x1, b.x1), y1: Math.max(cur.y1, b.y1) };
            const uw = u0.x1 - u0.x0;
            const uh = u0.y1 - u0.y0;
            const asp = uw / Math.max(1, uh);
            const aspPen = Math.max(asp / aspectTarget, aspectTarget / asp) - 1;
            const dc = Math.hypot((b.x0 + b.x1) / 2 - cx, ((b.y0 + b.y1) / 2 - cy) * 1.3) / Math.max(1, em);
            // reading order: a later word goes right of / below the earlier ones far more often (reference)
            const back = sd === 1 ? 1.6 : sd === 2 ? 1.35 : 1;
            const cost = uw * uh * (1 + 0.8 * aspPen) * (1 + 0.05 * dc) * back * (0.8 + 0.4 * r());
            if (!best || cost < best.cost) best = { x: bx, y: by, cost };
          }
        }
      });
      if (best) {
        const bb = best as Cand;
        x = bb.x;
        y = bb.y;
      } else {
        // nowhere free next to a word (should not happen): stack under the cluster
        x = cur.x0;
        y = cur.y1 + 0.1 * em + asc;
      }
    }
    boxes.push({ x0: x, y0: y - asc, x1: x + wv, y1: y + des });
    // slide: 70 % horizontal, random side; distance and time from the measured ranges
    const horiz = r() < 0.7;
    const sign = r() < 0.5 ? -1 : 1; // replaced below by the side of the final cluster it sits on
    const dist = u * (NAT_SLIDE_MIN + (NAT_SLIDE_MAX - NAT_SLIDE_MIN) * r()) * (s.slideDist / 100);
    const tMax = NAT_SLIDE_T_MIN + (NAT_SLIDE_T_MAX - NAT_SLIDE_T_MIN) * r();
    const until = Number.isFinite(item.end) ? item.end - w.start - 0.05 : tMax;
    const slideSec = Math.max(0.4, Math.min(tMax * (s.slideTime / 100), until));
    placed.push({
      text: w.text,
      wm: Boolean(w.wm),
      emPx: em,
      x,
      y,
      width: wv,
      ascent: asc,
      descent: des,
      start: w.start,
      dx: horiz ? sign : 0,
      dy: horiz ? 0 : sign,
      dist: s.entry === 'slide' ? dist : 0,
      slideSec,
      key: item.key * 64 + i,
    });
  });
  // fit inside the frame and centre the final cluster
  const x0 = Math.min(...boxes.map((b) => b.x0));
  const x1 = Math.max(...boxes.map((b) => b.x1));
  const y0 = Math.min(...boxes.map((b) => b.y0));
  const y1 = Math.max(...boxes.map((b) => b.y1));
  // each word comes in from the OUTSIDE of the final cluster (the side it sits on), so it never
  // slides across another word, even one that is sung later
  placed.forEach((p, i) => {
    const b = boxes[i];
    const d = p.dx !== 0 ? (b.x0 + b.x1) / 2 - (x0 + x1) / 2 : (b.y0 + b.y1) / 2 - (y0 + y1) / 2;
    const sg = Math.abs(d) > 1 ? Math.sign(d) : p.dx !== 0 ? p.dx : p.dy;
    if (p.dx !== 0) p.dx = sg;
    else p.dy = sg;
  });
  const k = Math.min(1, (0.88 * W) / Math.max(1, x1 - x0), (0.8 * H) / Math.max(1, y1 - y0));
  const ccx = (x0 + x1) / 2;
  const ccy = (y0 + y1) / 2;
  const jx = (hash01(s.seed, item.key, 3) - 0.5) * 0.02 * W;
  const jy = (hash01(s.seed, item.key, 4) - 0.5) * 0.02 * H;
  for (const p of placed) {
    p.x = W / 2 + jx + (p.x - ccx) * k;
    p.y = H / 2 + jy + (p.y - ccy) * k;
    p.emPx *= k;
    p.width *= k;
    p.ascent *= k;
    p.descent *= k;
  }
  return placed;
}

/** Where a placed word is drawn at time t (baseline-left), and its entry. */
export function natWordAt(p: NatPlaced, t: number, s: Pick<NatlusmdSettings, 'entry' | 'fadeInMs' | 'seed'>): { x: number; y: number; alpha: number; clipFrom: number } {
  const age = t - p.start;
  const e = natWordEntry(s.entry, age, s.fadeInMs, s.seed, p.key);
  const off = p.dist * natSlideLeft(age, p.slideSec);
  return { x: p.x + p.dx * off, y: p.y + p.dy * off, alpha: e.alpha, clipFrom: e.clipFrom };
}

/** On-screen lines: lyric lines longer than `maxWords` are cut into balanced chunks. */
export { splitDisplayLyrics as natSplitLines } from './displayLines';

/** Scale a #RRGGBB colour's brightness (flicker), clamped. */
export function scaleHex(hexColor: string, k: number): string {
  const n = parseInt(hexColor.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  const r = c((n >> 16) & 255);
  const g = c((n >> 8) & 255);
  const b = c(n & 255);
  return `rgb(${r},${g},${b})`;
}
