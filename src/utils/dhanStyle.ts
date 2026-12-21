/**
 * dhan lyrics v1 — settings and the screen plan (no drawing here; see dhanRenderer.ts).
 *
 * Matched frame by frame to the reference clip (16:9, 30 fps):
 *  - two flat colours (deep red #640000 / near-black #140000); the text is always the other colour and
 *    the background swaps on hard cuts;
 *  - long lines build word by word in a small neutral sans (each new word blurs in over ~3 frames);
 *    a line sung again comes back in CAPS on the other colour ("i'mma fight a man" → "I'MMA FIGHT A MAN");
 *  - short lines go giant, one word per screen, in a heavy condensed flared serif that drops in with a
 *    vertical motion blur ("ALL", "NIGHT", "POLICE", "LIGHTS"); a held giant word plays with its
 *    letters (MAN → A → MA → A → AN) flipping colours each step;
 *  - two-word lines can stack as a pair: the first word outlined on top, the second filled below
 *    ("DISHES / BREAKING"); the next line keeps their ghost behind a band;
 *  - some lines stack top-left in a soft heavy serif, the last word big ("I ain't / gon / STOP"), with a
 *    side panel of the other colour sliding in carrying a turned word ("until");
 *  - short words can scatter one per screen, stepping across the frame ("dishes", "up", "in", "here");
 *  - two-word lines can sit big and bold in the sans ("i see");
 *  - never frozen: a soft tone breathing, a fine moving grain and a slow push keep every frame alive;
 *  - the song ends on a fade to black.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';

export const DHAN_VERSION = 1;

export interface DhanPalette {
  id: string;
  label: string;
  /** The bright colour (background of "on" screens, text on "off" screens). */
  a: string;
  /** The dark colour. */
  b: string;
}

/** 34 colour combos. The first is the reference. */
export const DHAN_PALETTES: DhanPalette[] = [
  { id: 'blood', label: 'Blood (reference)', a: '#640000', b: '#140000' },
  { id: 'crimson', label: 'Crimson', a: '#8E0B12', b: '#1A0204' },
  { id: 'wine', label: 'Wine', a: '#5A0F2C', b: '#14040A' },
  { id: 'rust', label: 'Rust', a: '#7A2A0C', b: '#180803' },
  { id: 'ember', label: 'Ember', a: '#B5370F', b: '#1E0702' },
  { id: 'tangerine', label: 'Tangerine', a: '#E0661B', b: '#2A0E02' },
  { id: 'mustard', label: 'Mustard', a: '#C9971C', b: '#221A04' },
  { id: 'lemon', label: 'Lemon', a: '#E8D84A', b: '#1D1B05' },
  { id: 'olive', label: 'Olive', a: '#5F6420', b: '#121304' },
  { id: 'moss', label: 'Moss', a: '#3D5A1E', b: '#0B1206' },
  { id: 'emerald', label: 'Emerald', a: '#0F6B3E', b: '#03150C' },
  { id: 'mint', label: 'Mint', a: '#8FD9B6', b: '#0E241A' },
  { id: 'teal', label: 'Teal', a: '#0C6466', b: '#021516' },
  { id: 'ice', label: 'Ice', a: '#BFE3F0', b: '#0B1C24' },
  { id: 'cobalt', label: 'Cobalt', a: '#1A3FA6', b: '#050C22' },
  { id: 'navy', label: 'Navy', a: '#1E2A5C', b: '#05081A' },
  { id: 'indigo', label: 'Indigo', a: '#3B1E8C', b: '#0B061F' },
  { id: 'violet', label: 'Violet', a: '#6A2C9E', b: '#140821' },
  { id: 'plum', label: 'Plum', a: '#5B1F4F', b: '#13050F' },
  { id: 'magenta', label: 'Magenta', a: '#B0186E', b: '#1F0414' },
  { id: 'bubblegum', label: 'Bubblegum', a: '#F29AC4', b: '#2B0A1B' },
  { id: 'blush', label: 'Blush', a: '#E9C3BD', b: '#2A1412' },
  { id: 'peach', label: 'Peach', a: '#F2B48C', b: '#2A140A' },
  { id: 'sand', label: 'Sand', a: '#D9C3A0', b: '#211A10' },
  { id: 'cream', label: 'Cream on ink', a: '#EFE6D2', b: '#151311' },
  { id: 'paper', label: 'Paper', a: '#F4F1EA', b: '#1B1B1B' },
  { id: 'mono', label: 'Black & white', a: '#FFFFFF', b: '#000000' },
  { id: 'graphite', label: 'Graphite', a: '#8A8A8A', b: '#141414' },
  { id: 'smoke', label: 'Smoke', a: '#4A4A4F', b: '#0E0E10' },
  { id: 'coffee', label: 'Coffee', a: '#6B4430', b: '#140C08' },
  { id: 'chocolate', label: 'Chocolate', a: '#3E2116', b: '#0D0604' },
  { id: 'acid', label: 'Acid', a: '#B6F23A', b: '#0F1A02' },
  { id: 'cyber', label: 'Cyber', a: '#21E6E0', b: '#031A1A' },
  { id: 'sunset', label: 'Sunset', a: '#F04E37', b: '#2A0A1E' },
];

export interface DhanSettings {
  v: number;
  palette: string;
  /** Custom colours (used when palette is 'custom'). */
  a: string;
  b: string;
  /** First line on the bright colour. */
  startBright: boolean;
  seed: number;
  /** Small line size (%). */
  textSize: number;
  /** Giant word size (%). */
  bigSize: number;
  /** Chance (0-100) a two-word line goes giant one word per screen. */
  giant: number;
  /** Chance (0-100) a two-word line stacks as an outlined / filled pair. */
  pair: number;
  /** Chance (0-100) a 4-6 word line stacks top-left with its last word big. */
  stack: number;
  /** Chance (0-100) a line of short words scatters one word per screen. */
  scatter: number;
  /** A line sung again comes back in CAPS on the other colour. */
  repeatCaps: boolean;
  /** A held giant word plays with its letters. */
  letterPlay: boolean;
  /** Word blur-in time (ms). */
  blurMs: number;
  /** Giant word drop-in motion blur (0-100). */
  motionBlur: number;
  /** Slow push in on every screen (0-100). */
  push: number;
  /** Tone breathing (0-100). */
  breathe: number;
  /** Fine moving grain (0-100). */
  grain: number;
  /** Soft glow around the type (0-100). */
  glow: number;
  /** Fade to black at the end of the song. */
  fadeOut: boolean;
}

export const DHAN_DEFAULTS: DhanSettings = {
  v: DHAN_VERSION,
  palette: 'blood',
  a: '#640000',
  b: '#140000',
  startBright: true,
  seed: 7,
  textSize: 100,
  bigSize: 100,
  giant: 55,
  pair: 30,
  stack: 22,
  scatter: 30,
  repeatCaps: true,
  letterPlay: true,
  blurMs: 110,
  motionBlur: 70,
  push: 45,
  breathe: 45,
  grain: 18,
  glow: 35,
  fadeOut: true,
};

const HEX = /^#[0-9a-fA-F]{6}$/;
function num(v: unknown, lo: number, hi: number, d: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.min(hi, Math.max(lo, n));
}

export function dhanSettings(style: Partial<LyricStyleConfig> | null | undefined): DhanSettings {
  const r = ((style as { dhan?: Partial<DhanSettings> } | null | undefined)?.dhan ?? {}) as Partial<DhanSettings>;
  const D = DHAN_DEFAULTS;
  const palette = typeof r.palette === 'string' && (r.palette === 'custom' || DHAN_PALETTES.some((p) => p.id === r.palette)) ? r.palette : D.palette;
  return {
    v: DHAN_VERSION,
    palette,
    a: typeof r.a === 'string' && HEX.test(r.a) ? r.a : D.a,
    b: typeof r.b === 'string' && HEX.test(r.b) ? r.b : D.b,
    startBright: typeof r.startBright === 'boolean' ? r.startBright : D.startBright,
    seed: Math.round(num(r.seed, 0, 99999, D.seed)),
    textSize: num(r.textSize, 40, 220, D.textSize),
    bigSize: num(r.bigSize, 40, 140, D.bigSize),
    giant: num(r.giant, 0, 100, D.giant),
    pair: num(r.pair, 0, 100, D.pair),
    stack: num(r.stack, 0, 100, D.stack),
    scatter: num(r.scatter, 0, 100, D.scatter),
    repeatCaps: typeof r.repeatCaps === 'boolean' ? r.repeatCaps : D.repeatCaps,
    letterPlay: typeof r.letterPlay === 'boolean' ? r.letterPlay : D.letterPlay,
    blurMs: num(r.blurMs, 0, 400, D.blurMs),
    motionBlur: num(r.motionBlur, 0, 100, D.motionBlur),
    push: num(r.push, 0, 100, D.push),
    breathe: num(r.breathe, 0, 100, D.breathe),
    grain: num(r.grain, 0, 100, D.grain),
    glow: num(r.glow, 0, 100, D.glow),
    fadeOut: typeof r.fadeOut === 'boolean' ? r.fadeOut : D.fadeOut,
  };
}

export function dhanColors(s: DhanSettings): { a: string; b: string } {
  if (s.palette === 'custom') return { a: s.a, b: s.b };
  const p = DHAN_PALETTES.find((x) => x.id === s.palette) ?? DHAN_PALETTES[0];
  return { a: p.a, b: p.b };
}

// ---- plan ---------------------------------------------------------------------------------------------

export type DhanKind = 'small' | 'scatter' | 'giant' | 'pair' | 'stack' | 'bold' | 'blank';

export interface DhanWord {
  text: string;
  start: number;
  end: number;
}

export interface DhanScreen {
  kind: DhanKind;
  start: number;
  end: number;
  /** Index into plan.lines (-1 for blank). */
  line: number;
  words: DhanWord[];
  /** The word this screen adds (index into words). */
  word: number;
  /** On the bright colour (dark type). */
  bright: boolean;
  /** Shown in CAPS (a repeated line). */
  upper: boolean;
  /** Giant drop direction: 1 from above, -1 from below. */
  dir: 1 | -1;
  /** scatter: centre of the word as fractions of the frame. */
  x?: number;
  y?: number;
  /** stack: the word turned in the side panel (index into words), -1 for none. */
  side?: number;
  /** small after a pair: the pair's words drawn as a ghost behind a band. */
  ghost?: DhanWord[];
  ghostBright?: boolean;
}

export interface DhanPlan {
  screens: DhanScreen[];
}

/** Stable 0..1 hash. */
export function dhanHash(seed: number, i: number, salt: number): number {
  let x = (seed * 374761393 + i * 668265263 + salt * 2147483647) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

function wordsOf(l: LyricLine): DhanWord[] {
  const ws = Array.isArray(l.words) && l.words.length ? l.words : null;
  if (ws) {
    return ws
      .map((w) => ({ text: String(w.text ?? '').trim(), start: Number(w.start), end: Number(w.end) }))
      .filter((w) => w.text && Number.isFinite(w.start) && Number.isFinite(w.end));
  }
  const parts = String(l.text ?? '').trim().split(/\s+/).filter(Boolean);
  const s = Number(l.start);
  const e = Math.max(s + 0.1, Number(l.end));
  const step = (e - s) / Math.max(1, parts.length);
  return parts.map((text, i) => ({ text, start: s + i * step, end: s + (i + 1) * step }));
}

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9' ]/g, '').replace(/\s+/g, ' ').trim();
const letters = (t: string) => t.replace(/[^A-Za-z0-9]/g, '');

export function buildDhanPlan(lines: LyricLine[], s: DhanSettings, duration: number): DhanPlan {
  const screens: DhanScreen[] = [];
  const valid = (Array.isArray(lines) ? lines : []).filter((l) => l && Number.isFinite(Number(l.start)));
  let last: boolean | null = null;
  let prevNorm = '';
  let prevUpper = false;
  let lastPair: { words: DhanWord[]; bright: boolean } | null = null;

  valid.forEach((l, i) => {
    const words = wordsOf(l);
    if (!words.length) return;
    const next = valid[i + 1];
    const nextStart = next ? Number(next.start) : duration > 0 ? duration : words[words.length - 1].end + 2;
    const lineEnd = Math.max(words[words.length - 1].end, Number(l.end) || 0);
    const holdTo = Math.max(lineEnd, Math.min(nextStart, lineEnd + 1.6));
    const h = (salt: number) => dhanHash(s.seed, i, salt);
    const n = words.length;
    const lens = words.map((w) => letters(w.text).length);
    const maxLen = Math.max(...lens);

    const key = norm(l.text ?? words.map((w) => w.text).join(' '));
    const repeat = s.repeatCaps && key !== '' && key === prevNorm;
    const upper = repeat ? !prevUpper : false;

    let kind: DhanKind;
    if (n === 1) kind = 'giant';
    else if (n === 2) {
      const r = h(1) * 100;
      if (r < s.giant) kind = 'giant';
      else if (r < s.giant + s.pair && Math.min(...lens) >= 3) kind = 'pair';
      else kind = 'bold';
    } else if (n >= 3 && n <= 4 && maxLen <= 6 && h(2) * 100 < s.scatter) kind = 'scatter';
    else if (n >= 3 && n <= 6 && h(3) * 100 < s.stack) kind = 'stack';
    else kind = 'small';
    if (repeat) kind = 'small';

    // background: flips every line, except a line right after a pair keeps the pair's colour (its ghost)
    const ghost = kind === 'small' && lastPair ? lastPair : null;
    const base = ghost ? ghost.bright : last === null ? s.startBright : !last;

    const push = (sc: Omit<DhanScreen, 'line' | 'words' | 'upper'>) => screens.push({ line: i, words, upper, ...sc });
    const endOf = (k: number) => (k + 1 < n ? words[k + 1].start : holdTo);

    if (kind === 'giant' || kind === 'scatter') {
      let b = base;
      words.forEach((w, k) => {
        if (endOf(k) - w.start < 0.02) return;
        const x = kind === 'scatter' ? 0.28 + (0.46 * k) / Math.max(1, n - 1) + (dhanHash(s.seed, i * 17 + k, 5) - 0.5) * 0.08 : undefined;
        const y = kind === 'scatter' ? (k === 0 ? 0.5 : 0.56 + dhanHash(s.seed, i * 17 + k, 6) * 0.08) : undefined;
        push({ kind, start: w.start, end: endOf(k), word: k, bright: b, dir: dhanHash(s.seed, i * 17 + k, 7) < 0.6 ? 1 : -1, x, y });
        last = b;
        b = !b;
      });
    } else {
      const side = kind === 'stack' && n >= 5 ? n - 1 : -1;
      words.forEach((w, k) => {
        if (endOf(k) - w.start < 0.02) return;
        push({
          kind,
          start: w.start,
          end: endOf(k),
          word: k,
          bright: base,
          dir: 1,
          ...(kind === 'stack' ? { side } : {}),
          ...(ghost ? { ghost: ghost.words, ghostBright: ghost.bright } : {}),
        });
      });
      last = base;
    }
    lastPair = kind === 'pair' ? { words, bright: base } : null;
    prevNorm = key;
    prevUpper = upper;

    // a long gap after the line: hold the colour, no type
    if (nextStart - holdTo > 0.05) screens.push({ kind: 'blank', start: holdTo, end: nextStart, line: -1, words: [], word: 0, bright: screens[screens.length - 1]?.bright ?? base, upper: false, dir: 1 });
  });
  screens.sort((x, y) => x.start - y.start);
  return { screens };
}

/** The screen showing at t (the last one started), or -1. */
export function dhanScreenAt(plan: DhanPlan, t: number): number {
  let lo = 0;
  let hi = plan.screens.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (plan.screens[mid].start <= t) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

/**
 * A held giant word plays with its letters: after `delay` s it cycles every `step` s through the middle
 * letter, the front pair, the middle letter, the back pair... (MAN → A → MA → A → AN). Returns the
 * letters to show (with their index range) and the step number (each step flips the colours).
 */
export function dhanLetterPlay(word: string, age: number, held: number): { from: number; to: number; step: number } {
  const L = word.length;
  const delay = 0.5;
  const step = 0.3;
  if (L < 3 || held < 1.0 || age < delay) return { from: 0, to: L, step: 0 };
  const k = Math.floor((age - delay) / step);
  const mid = Math.floor((L - 1) / 2);
  const pattern = [
    [mid, mid + 1],
    [0, Math.max(2, mid + 1)],
    [mid, mid + 1],
    [Math.min(mid, L - 2), L],
  ];
  const [from, to] = pattern[k % pattern.length];
  return { from, to, step: k + 1 };
}

/** Entry progress 0..1 over `ms`. */
export function dhanEnter(age: number, ms: number): number {
  if (ms <= 0) return 1;
  return Math.max(0, Math.min(1, age / (ms / 1000)));
}

export const easeOutCubic = (x: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);
