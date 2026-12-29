/**
 * Word explode + Closing bars (2026-12-28, v2), shared by Primo v2 (kinetic-flip) and ourplaylist v2.
 *
 * v2, after the user's correction (20:46): "the individual words exploding into random positions or
 * spots smoothly - the words explode, not shatter - by each letter; and the bars: horizontal, not
 * multiple, just 1 bar on top and 1 at the bottom, closing the gap to be at the word, vertical or
 * horizontal invert, and speeding up the movement when a word is typed". Measured from the user's
 * three reference clips (files/uploads/1000032815/16/17):
 *
 *  - WORD EXPLODE: when a picked lyric line leaves the screen, each LETTER of its normal words (whole,
 *    intact glyphs) flies smoothly from its place to a random spot on the screen (ease-out, a little
 *    turn and growth), then fades. Option 'Word ring' = the reference's burst: copies of the word on
 *    a ring that expands from 0.18 to ~0.85 of the short side in about half a second (velocity
 *    decaying ~4.5 % a frame), turning slightly, fading from a third of the way. Only normal words.
 *    Frequency: every line, every other line, or once every N (1-6) lines (seeded per video).
 *  - CLOSING BARS: ONE bar at the top and ONE at the bottom (or left + right) that close
 *    in from the edges on every line until they hug the text. Each typed word gives the bars a new
 *    target (top/bottom: a share of the way to the text, k/N; left/right: that word's edges) and the
 *    bars ease out onto it (cubic) over the time until the next word: every word kicks them, quick
 *    words move them quickly (refs: a 0.17 s word moves them in ~0.15 s, a held word settles over
 *    ~1.3 s at 0.94 of the gap a frame), and the colours flip with each word. Closed form (no stepping): exactly the same at any frame rate, preview = export. 'Invert colours'
 *    (on by default, like the refs) swaps the screen's two colours inside the bars; off = solid bars.
 *  - HIDE SYMBOLS while either effect is on (on by default; the symbol settings are kept).
 *
 * Settings: Primo v2 keeps them in `style.wordFx`, ourplaylist v2 in `style.ourplaylist2.wordFx`;
 * `v` is the settings version. v1 (shards + many vertical bars) saves keep on / frequency / words /
 * colours / seed / speed-up; the shard and multi-bar settings are dropped. Drawing: wordFxRender.ts.
 */
import { hash3 } from './textSpriteCache';

/**
 * v3 (2026-12-28 21:33, the user's reference 1000039781 "text explosion"; measurements in
 * work/explode-bars/refs3/MEASUREMENTS.md): new default 'Explode into' = 'burst' - each letter of the word
 * bursts out in a random direction (straight line, 2.8-4.8 em), spinning a little over one turn and
 * shrinking to ~0.3-0.45, all on ONE log ease-out (p = ln(1 + 19.1 u) / ln(20.1): a third of the way after
 * 3 frames of 42, still drifting at the end), fading over the last 24 %; 1.4 s by default. And the timing:
 * the explosion plays at the END of the line and is gone exactly when the next lyric screen appears
 * (explodeWindow): a long gap = it starts as the line ends; a short gap = it starts earlier (once the last
 * word has been seen briefly) and is compressed, never overlapping the next line. v2 saves on the old
 * defaults (letters, 0.9 s) move to the new ones; a chosen 'ring' is kept.
 */
export const WORD_FX_VERSION = 3;

export type ExplodeFreq = 'every' | 'other' | 'everyN';
export type ExplodeWords = 'one' | 'all';
export type ExplodePattern = 'burst' | 'letters' | 'ring';
export type WordFxColors = 'match' | 'custom';
export type BarsDir = 'horizontal' | 'vertical';

export interface WordExplodeSettings {
  on: boolean;
  freq: ExplodeFreq;
  /** 'everyN': one line of every N normal lines explodes (1-6). */
  everyN: number;
  /** One random normal word of the line, or all of its normal words. */
  words: ExplodeWords;
  /** Letters burst out spinning + shrinking (v3 default, ref 1000039781), fly to random spots, or a word ring. */
  pattern: ExplodePattern;
  /** How far the letters fly (%; 100 = anywhere on the screen). */
  distance: number;
  /** Turn while flying (%). */
  spin: number;
  /** How long the letters live, s. */
  duration: number;
  colors: WordFxColors;
  color: string;
  /** Which lines / words / spots (0-99999; Shuffle). */
  seed: number;
}

export interface BarsSettings {
  on: boolean;
  /** 'horizontal': one bar at the top + one at the bottom; 'vertical': one at the left + one at the right. */
  dir: BarsDir;
  /** Swap the screen's two colours inside the bars (the refs); off = solid bars in the bar colour. */
  invert: boolean;
  /** Space left between the bars and the text, % of the frame's short side. */
  space: number;
  /** How fast the bars move (%; 100 = each word's move lasts until the next word). */
  speed: number;
  /** How hard each typed word kicks them: the ease-out power (0 = even speed, 100 = cubic, the refs). */
  kick: number;
  colors: WordFxColors;
  color: string;
  /** Solid bars only. */
  opacity: number;
}

/** v1 name kept for imports. */
export type VBarsSettings = BarsSettings;

export interface WordFxSettings {
  v: number;
  explode: WordExplodeSettings;
  bars: BarsSettings;
  /** Hide the bottom / corner symbols while Word explode or Closing bars is on. */
  hideSymbols: boolean;
}

export const WORD_EXPLODE_DEFAULTS: WordExplodeSettings = {
  on: false,
  freq: 'other',
  everyN: 3,
  words: 'all',
  pattern: 'burst',
  distance: 100,
  spin: 100,
  duration: 1.4,
  colors: 'match',
  color: '#ffffff',
  seed: 7,
};

export const BARS_DEFAULTS: BarsSettings = {
  on: false,
  dir: 'horizontal',
  invert: true,
  space: 14,
  speed: 100,
  kick: 100,
  colors: 'match',
  color: '#ffffff',
  opacity: 100,
};
export const VBARS_DEFAULTS = BARS_DEFAULTS;

export const WORD_FX_DEFAULTS: WordFxSettings = { v: WORD_FX_VERSION, explode: { ...WORD_EXPLODE_DEFAULTS }, bars: { ...BARS_DEFAULTS }, hideSymbols: true };

/** [min, max, step] of every number setting (the controls and the sanitiser read these). */
export const WORD_EXPLODE_RANGES = {
  everyN: [1, 6, 1],
  distance: [10, 200, 5],
  spin: [0, 250, 5],
  duration: [0.3, 2.5, 0.05],
  seed: [0, 99999, 1],
} as const;

export const BARS_RANGES = {
  space: [0, 45, 1],
  speed: [20, 300, 5],
  kick: [0, 250, 5],
  opacity: [10, 100, 1],
} as const;
export const VBARS_RANGES = BARS_RANGES;

const num = (v: unknown, r: readonly [number, number, number], d: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(r[1], Math.max(r[0], n)) : d;
};
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : d);
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/** v2's defaults: a v2 save still on them moves to v3's (burst, 1.4 s). */
const V2_DEFAULT_PATTERN = 'letters';
const V2_DEFAULT_DURATION = 0.9;

/**
 * `v1` = the save is from settings v1 (shards): its strength becomes the distance, its shard duration is
 * dropped. `v2` = a v2 save: the old default pattern ('letters') and duration (0.9 s) become v3's.
 */
export function sanitizeWordExplode(raw: unknown, v1 = false, v2 = false): WordExplodeSettings {
  const r = obj(raw);
  const D = WORD_EXPLODE_DEFAULTS;
  const R = WORD_EXPLODE_RANGES;
  if (v2) {
    const q = { ...r };
    if (q.pattern === undefined || q.pattern === V2_DEFAULT_PATTERN) q.pattern = D.pattern;
    if (q.duration === undefined || Number(q.duration) === V2_DEFAULT_DURATION) q.duration = D.duration;
    return sanitizeWordExplode(q);
  }
  return {
    on: typeof r.on === 'boolean' ? r.on : D.on,
    freq: pick(r.freq, ['every', 'other', 'everyN'] as const, D.freq),
    everyN: Math.round(num(r.everyN, R.everyN, D.everyN)),
    words: pick(r.words, ['one', 'all'] as const, D.words),
    pattern: v1 ? D.pattern : pick(r.pattern, ['burst', 'letters', 'ring'] as const, D.pattern),
    distance: num(v1 ? r.strength : r.distance, R.distance, D.distance),
    spin: num(r.spin, R.spin, D.spin),
    duration: v1 ? D.duration : num(r.duration, R.duration, D.duration),
    colors: pick(r.colors, ['match', 'custom'] as const, D.colors),
    color: hex(r.color, D.color),
    seed: Math.round(num(r.seed, R.seed, D.seed)),
  };
}

export function sanitizeBars(raw: unknown, v1 = false): BarsSettings {
  const r = obj(raw);
  const D = BARS_DEFAULTS;
  const R = BARS_RANGES;
  return {
    on: typeof r.on === 'boolean' ? r.on : D.on,
    // v1 had many vertical bars from the top / bottom: they become the one top + one bottom bar
    dir: v1 ? 'horizontal' : pick(r.dir, ['horizontal', 'vertical'] as const, D.dir),
    invert: !v1 && typeof r.invert === 'boolean' ? r.invert : D.invert,
    space: num(r.space, R.space, D.space),
    speed: v1 ? num(r.shrink, R.speed, D.speed) : num(r.speed, R.speed, D.speed),
    kick: num(r.kick, R.kick, D.kick),
    colors: pick(r.colors, ['match', 'custom'] as const, D.colors),
    color: hex(r.color, D.color),
    opacity: v1 ? D.opacity : num(r.opacity, R.opacity, D.opacity),
  };
}
export const sanitizeVBars = (raw: unknown) => sanitizeBars(raw);

/**
 * The settings, normalised (defaults filled in, values clamped). A save with no `v` or v1 (the shard /
 * multi-bar version) is migrated; a save from a NEWER version is read as this one (unknown keys dropped).
 */
export function wordFxSettings(raw: unknown): WordFxSettings {
  const r = obj(raw);
  const v = typeof r.v === 'number' ? r.v : 1;
  const v1 = v < 2;
  return {
    v: WORD_FX_VERSION,
    explode: sanitizeWordExplode(r.explode, v1, v === 2),
    bars: sanitizeBars(r.bars, v1),
    hideSymbols: typeof r.hideSymbols === 'boolean' ? r.hideSymbols : WORD_FX_DEFAULTS.hideSymbols,
  };
}

export const wordFxAny = (fx: WordFxSettings) => fx.explode.on || fx.bars.on;

/** True when the symbols are hidden now: 'Hide symbols while these effects are on' and one of them on. */
export function wordFxHidesSymbols(fx: WordFxSettings | null | undefined): boolean {
  return Boolean(fx && fx.hideSymbols && wordFxAny(fx));
}

// ---- which lines / words explode ------------------------------------------------------------------

/**
 * A "normal word": has a letter or a digit (not a symbol, a mark, a dash or a finisher sign). Big words
 * are left out by the callers (only normal lines are passed in).
 */
export function isNormalWord(text: string): boolean {
  const t = String(text ?? '').trim();
  if (!t) return false;
  return /[\p{L}\p{N}]/u.test(t);
}

/** Does the k-th normal line (0-based, in order) explode? */
export function explodeLinePicked(k: number, ex: Pick<WordExplodeSettings, 'freq' | 'everyN' | 'seed'>): boolean {
  if (k < 0) return false;
  if (ex.freq === 'every') return true;
  if (ex.freq === 'other') return k % 2 === 0;
  const n = Math.max(1, Math.min(6, Math.round(ex.everyN)));
  if (n === 1) return true;
  const block = Math.floor(k / n);
  const at = Math.floor(hash3(ex.seed, 7001, block) * n) % n;
  return k % n === at;
}

/** The word indices that explode on the k-th normal line (normal words only; none when not picked). */
export function explodeWordsFor(words: readonly string[], k: number, ex: Pick<WordExplodeSettings, 'freq' | 'everyN' | 'seed' | 'words'>): number[] {
  if (!explodeLinePicked(k, ex)) return [];
  const normal: number[] = [];
  words.forEach((w, i) => isNormalWord(w) && normal.push(i));
  if (!normal.length) return [];
  if (ex.words === 'all') return normal;
  return [normal[Math.floor(hash3(ex.seed, 7002, k) * normal.length) % normal.length]];
}

/** A normal line as the explode sees it: when it is on screen, its words and when the next screen comes. */
export interface ExplodeLine {
  /** When the line leaves the screen, s. */
  end: number;
  words: string[];
  /** When the line comes on screen, s (optional: the explosion never starts before it). */
  start?: number;
  /** When its last word appears, s (optional: the line's start). */
  lastWordStart?: number;
  /** When the NEXT lyric screen appears, s (none / Infinity = nothing after it): the explosion is gone by then. */
  nextStart?: number;
}

/** The last word is seen at least this long (or 45 % of the time left) before a compressed explosion, s. */
export const EXPLODE_HOLD = 0.3;
/**
 * Shortest explosion, s: a window that cannot fit this (the next screen comes right after the last word)
 * gets no explosion - a 3-frame burst reads as a glitch, not an explosion. The last word may then shrink
 * its hold to EXPLODE_HOLD_MIN to make room.
 */
export const EXPLODE_MIN = 0.3;
export const EXPLODE_HOLD_MIN = 0.12;
/** The letters are gone this long before the next screen appears (ref: 2 frames at 30 fps), s; less when the window is short. */
export const EXPLODE_END_PAD = 2 / 30;

/** When a line's explosion plays: [start, end) s; `end` never after the next screen's start. */
export interface ExplodeWindow {
  start: number;
  /** Always <= the next screen's start (EXPLODE_END_PAD before it when there is room). */
  end: number;
}

/**
 * When the line's words explode (the reference: the word holds, explodes for 1.4 s, and the next text
 * comes 2 frames after the letters are gone). Long gap before the next screen (>= Duration): from the
 * line's end, full Duration. Short gap - the usual case, since every style holds a line on screen until
 * the next one starts (displayHold.ts): it must be gone when the next screen appears, so it starts
 * earlier, at `next - pad - Duration`, but not before the last word has been on screen for EXPLODE_HOLD s (or 45 % of the
 * time from it to the next screen), never after the line's end: the explosion is compressed to fit. Less
 * than EXPLODE_MIN (0.3 s) left even with a 0.12 s hold on the last word: that line does not explode.
 */
export function explodeWindow(L: ExplodeLine, ex: Pick<WordExplodeSettings, 'duration'>): ExplodeWindow | null {
  const D = Math.max(0.05, ex.duration);
  const lineEnd = L.end;
  if (!Number.isFinite(lineEnd)) return null;
  const next0 = typeof L.nextStart === 'number' && Number.isFinite(L.nextStart) ? L.nextStart : Infinity;
  if (next0 - lineEnd >= D + EXPLODE_END_PAD) return { start: lineEnd, end: lineEnd + D };
  const lineStart = typeof L.start === 'number' && Number.isFinite(L.start) ? Math.min(L.start, lineEnd) : -Infinity;
  const lw0 = typeof L.lastWordStart === 'number' && Number.isFinite(L.lastWordStart) ? L.lastWordStart : Number.isFinite(lineStart) ? lineStart : lineEnd;
  const lw = Math.max(lineStart, Math.min(lw0, lineEnd, next0));
  // gone a moment before the next screen (the ref's 2 frames; at most 10 % of a short window)
  const next = next0 - Math.min(EXPLODE_END_PAD, 0.1 * Math.max(0, next0 - lw));
  const avail = next - lw;
  const fit = (hold: number) => Math.max(lineStart, Math.min(lineEnd, Math.max(next - D, lw + hold)));
  let start = fit(Math.min(EXPLODE_HOLD, 0.45 * Math.max(0, avail)));
  // too short to read as an explosion: shorten the last word's hold, and failing that, none
  if (next - start < Math.min(EXPLODE_MIN, D)) start = Math.max(lineStart, Math.min(lineEnd, Math.max(lw + EXPLODE_HOLD_MIN, next - Math.min(EXPLODE_MIN, D))));
  if (!(next - start >= Math.min(EXPLODE_MIN, D) - 1e-9)) return null;
  return { start, end: next };
}

export interface ExplodeHit {
  /** Index into the lines passed in. */
  line: number;
  /** Order among the normal lines (k). */
  k: number;
  word: number;
  /** Seconds since the explosion started. */
  age: number;
  /** How long this explosion lasts, s (Duration, or less when compressed to finish before the next line). */
  dur: number;
  /** True while the line itself is still on screen (its exploding words must not be drawn). */
  lineOn: boolean;
  /** Per-word seed (spots, turns). */
  seed: number;
}

/** Longest an explosion lasts, s. */
export const explodeSpan = (ex: Pick<WordExplodeSettings, 'duration'>) => ex.duration;

/** 'Letters to random spots': letters leave up to this much apart (a little organic stagger), s. */
export const EXPLODE_STAGGER = 0.05;

/**
 * The words exploding at `t` (lines sorted by time): start <= t < end of their line's window, and also
 * afterwards while the line is still on screen (age >= dur: nothing to draw, the words stay hidden).
 */
export function explodeHitsAt(lines: readonly ExplodeLine[], t: number, ex: WordExplodeSettings): ExplodeHit[] {
  if (!ex.on) return [];
  const out: ExplodeHit[] = [];
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    // windows sit between a line's last word and the next screen: skip quickly what cannot hold t
    if (L.end < t - ex.duration - 1e-9) continue;
    if (typeof L.start === 'number' && L.start > t) continue;
    const win = explodeWindow(L, ex);
    // after the letters are gone (the short pad before the next screen) the words stay hidden while
    // their line is still held on screen: a hit with age >= dur draws nothing but keeps them hidden
    if (!win || t < win.start || t >= Math.max(win.end, L.end)) continue;
    for (const w of explodeWordsFor(L.words, i, ex))
      out.push({ line: i, k: i, word: w, age: t - win.start, dur: win.end - win.start, lineOn: t < L.end, seed: Math.floor(hash3(ex.seed, 7003 + i, w) * 1e9) });
  }
  return out;
}

// ---- letter scatter / word ring (pure motion) ------------------------------------------------------

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const sstep = (a: number, b: number, v: number) => {
  const q = clamp01((v - a) / (b - a));
  return q * q * (3 - 2 * q);
};

export interface LetterPose {
  /** Centre of the letter now, px. */
  x: number;
  y: number;
  rot: number;
  scale: number;
  alpha: number;
}

/**
 * Letter `i` of a word, `age` s after its line left: from its place (ox, oy) to a random spot on the
 * W x H screen (8 % margin; `distance` 100 = the whole spot, less = part of the way), easing out
 * (1 - (1 - x)^3 over its whole life), turning up to ~35 deg either way and growing 12 %, fading over
 * the last 45 % of its life. Deterministic by `seed`.
 */
export function letterPose(i: number, ox: number, oy: number, age: number, W: number, H: number, ex: Pick<WordExplodeSettings, 'distance' | 'spin' | 'duration'>, seed: number): LetterPose {
  // v3: `ex.duration` is the explosion's own (maybe compressed) length; the stagger fits inside it
  const stag = Math.min(EXPLODE_STAGGER, ex.duration * 0.1);
  const delay = hash3(seed, 40 + i, 1) * stag;
  const life = Math.max(0.02, ex.duration - stag);
  const tau = Math.max(0, age - delay);
  // still drifting while it fades (like the reference's ring), never a hard stop
  const x = clamp01(tau / life);
  const e = 1 - Math.pow(1 - x, 3);
  // the spot: anywhere on the screen, pushed away from the letter's own side so they really spread
  let sx = W * (0.08 + 0.84 * hash3(seed, 40 + i, 2));
  let sy = H * (0.1 + 0.8 * hash3(seed, 40 + i, 3));
  const dx0 = sx - ox;
  const dy0 = sy - oy;
  const d0 = Math.hypot(dx0, dy0);
  const minD = Math.min(W, H) * 0.22;
  if (d0 < minD) {
    const a = d0 > 1e-6 ? Math.atan2(dy0, dx0) : hash3(seed, 40 + i, 4) * Math.PI * 2;
    sx = Math.min(W * 0.95, Math.max(W * 0.05, ox + Math.cos(a) * minD));
    sy = Math.min(H * 0.95, Math.max(H * 0.05, oy + Math.sin(a) * minD));
  }
  const k = ex.distance / 100;
  const tx = ox + (sx - ox) * k;
  const ty = oy + (sy - oy) * k;
  const rot = (hash3(seed, 40 + i, 5) - 0.5) * 2 * 0.6 * (ex.spin / 100) * e;
  const alpha = tau / life >= 1 ? 0 : 1 - sstep(0.55, 1, tau / life);
  return { x: ox + (tx - ox) * e, y: oy + (ty - oy) * e, rot, scale: 1 + 0.12 * e, alpha };
}

/** Burst ease constant: T / tau of the reference's log curve (1.40 s / 0.073 s). */
export const BURST_K = 19.1;
/** Burst: full opacity until this share of the explosion, then the fade (ref: f63 of f31-f73). */
export const BURST_FADE_FROM = 0.76;
/**
 * Burst letter flight in CAP HEIGHTS (font independent): BURST_DIST_MIN to BURST_DIST_MIN + BURST_DIST_RANGE
 * at Distance 100 % (ref: 100-165 px at a 24 px cap = 4.2-6.9 caps).
 */
export const BURST_DIST_MIN = 4.2;
export const BURST_DIST_RANGE = 2.7;

/** The reference's one curve for move, spin and shrink: p = ln(1 + K u) / ln(1 + K), u = 0..1. */
export function burstEase(u: number): number {
  const q = clamp01(u);
  return Math.log1p(BURST_K * q) / Math.log1p(BURST_K);
}

/** Burst opacity at u: 1 until BURST_FADE_FROM, then 1 - x^1.4 (ref 0.96, 0.93, 0.85, 0.73, ... 0). */
export function burstAlpha(u: number): number {
  if (u >= 1) return 0;
  if (u <= BURST_FADE_FROM) return 1;
  return 1 - Math.pow((u - BURST_FADE_FROM) / (1 - BURST_FADE_FROM), 1.4);
}

/** Letter i's slot among n directions (a seeded shuffle, so neighbours do not fly the same way). */
function burstSlot(i: number, n: number, seed: number, salt = 91): number {
  const h = hash3(seed, salt, i);
  let rank = 0;
  for (let j = 0; j < n; j++) {
    const hj = hash3(seed, salt, j);
    if (hj < h || (hj === h && j < i)) rank++;
  }
  return rank;
}

/**
 * 'Letters burst & spin' (v3 default), measured from the reference 1000039781: letter i of n (centre ox, oy,
 * cap height `cap` px), `age` s into an explosion `dur` s long. Each letter flies in a straight line in its
 * own random direction (n directions spread round the circle, shuffled, +-30 % of a slot), 4.2-6.9 caps at
 * Distance 100 %, spinning 1.03-1.12 turns either way (Turn 100 %) and shrinking to 0.30-0.44, all on
 * burstEase; full opacity to 76 % then fading out. Deterministic by `seed`; any frame rate.
 */
export function burstPose(i: number, n: number, ox: number, oy: number, age: number, dur: number, cap: number, ex: Pick<WordExplodeSettings, 'distance' | 'spin'>, seed: number): LetterPose {
  const u = dur > 0 ? Math.max(0, age) / dur : 1;
  const p = burstEase(u);
  const nn = Math.max(1, n);
  const a = hash3(seed, 90, 1) * Math.PI * 2 + ((burstSlot(i, nn, seed) + 0.5 + (hash3(seed, 92, i) - 0.5) * 0.6) / nn) * Math.PI * 2;
  // distances spread too (each word gets near and far letters, like the ref's 4.2 / 4.5 / 6.2 / 6.9 caps)
  const dq = nn > 1 ? (burstSlot(i, nn, seed, 97) + 0.15 + 0.7 * hash3(seed, 93, i)) / nn : hash3(seed, 93, i);
  const dist = cap * (BURST_DIST_MIN + BURST_DIST_RANGE * dq) * (ex.distance / 100);
  const turns = (1.03 + 0.09 * hash3(seed, 94, i)) * (hash3(seed, 95, i) < 0.5 ? -1 : 1);
  const sEnd = 0.3 + 0.14 * hash3(seed, 96, i);
  return {
    x: ox + Math.cos(a) * dist * p,
    y: oy + Math.sin(a) * dist * p,
    rot: turns * Math.PI * 2 * (ex.spin / 100) * p,
    scale: 1 - (1 - sEnd) * p,
    alpha: burstAlpha(u),
  };
}

/** Copies of the word on the ring (the reference shows 8). */
export const RING_COPIES = 8;

export interface RingPose {
  /** Ring radius now, px. */
  r: number;
  /** Ring turn, rad. */
  rot: number;
  alpha: number;
}

/**
 * The word ring `age` s after its line left, measured from the reference (640 x 360, short side u):
 * radius 0.18 u at the burst, 0.23 u one frame later, 0.54 u at 0.27 s (velocity decaying ~4.5 % a
 * frame), copies turning a little, fading from ~30 % to ~90 % of the burst (0.5 s at Duration 0.85 s).
 */
export function ringPose(age: number, u: number, ex: Pick<WordExplodeSettings, 'distance' | 'spin' | 'duration'>): RingPose {
  const life = Math.max(0.02, ex.duration * 0.6);
  const a = Math.max(0, age) * (0.5 / life);
  const r = u * (0.18 + 1.6 * ((1 - Math.exp(-1.4 * a)) / 1.4) * (ex.distance / 100));
  const x = age / life;
  return { r, rot: 0.22 * (ex.spin / 100) * Math.min(1, x), alpha: x >= 1 ? 0 : 1 - sstep(0.3, 0.9, x) };
}

// ---- closing bars -----------------------------------------------------------------------------------

/** A lyric screen as the bars see it: on screen from start, a typed word at each word start. */
export interface BarsLine {
  start: number;
  end: number;
  wordStarts: number[];
}

/** A text box, frame px. */
export interface BarsBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The two bars' inner edges along their axis, px: bar one covers [0, a], bar two [b, axis length]. */
export interface BarsGap {
  a: number;
  b: number;
}

/**
 * Each word's move lasts until the next word (the last one: until the screen ends), within these
 * bounds, s - measured from the refs: a word 0.17 s long moves the bars in ~0.15 s, a held last word
 * settles over ~1.3 s, so faster words = faster bars.
 */
export const BARS_MOVE_MIN = 0.12;
export const BARS_MOVE_MAX = 1.4;

/** Ease-out power at Snap 100 % (cubic: the refs' 27 % / 59 % / 83 % of the way after 1/12, 1/4, 1/2). */
export const barsEasePower = (kick: number) => 1 + 2 * (kick / 100);

/** The screen on at `t` for the bars (the last one started), or -1. */
export function barsLineAt(lines: readonly BarsLine[], t: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let at = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (lines[m].start <= t) {
      at = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  return at;
}

/** The word times the bars react to (the screen start when it has none). */
function barsWordTimes(L: BarsLine): number[] {
  const ws = L.wordStarts.filter((x) => Number.isFinite(x)).map((x) => Math.max(L.start, x));
  if (!ws.length || ws[0] > L.start + 1e-6) ws.unshift(L.start);
  return ws;
}

/**
 * Where the bars are at `t` on screen L (its words' boxes `boxes[k]` = the text once word k is typed;
 * a missing box = the last one). The axis is H for top / bottom bars, W for left / right; `u` = the
 * frame's short side. Each typed word sets a target (top / bottom: k/N of the way from the edges to
 * the text; left / right: the word's own edges) and the bars ease out onto it (1 - (1 - x)^p) over
 * the time until the next word, so every word kicks them and quicker words move them quicker.
 * After the screen's end the bars slide back out (a long gap); the next screen starts at the edges.
 */
export function barsGapAt(L: BarsLine, next: BarsLine | undefined, boxes: readonly BarsBox[], t: number, bs: Pick<BarsSettings, 'dir' | 'space' | 'speed' | 'kick'>, W: number, H: number): BarsGap | null {
  if (t < L.start) return null;
  const axis = bs.dir === 'vertical' ? W : H;
  const u = Math.min(W, H);
  const ws = barsWordTimes(L);
  const n = ws.length;
  const pw = barsEasePower(bs.kick);
  const target = (k: number): BarsGap => {
    const bx = boxes.length ? boxes[Math.min(k, boxes.length - 1)] : { x0: W / 2, x1: W / 2, y0: H / 2, y1: H / 2 };
    const lo = bs.dir === 'vertical' ? bx.x0 : bx.y0;
    const hi = bs.dir === 'vertical' ? bx.x1 : bx.y1;
    const pad = (bs.space / 100) * u + 0.08 * (hi - lo);
    const ha = Math.max(0, Math.min(axis / 2 - 1, lo - pad));
    const hb = Math.min(axis, Math.max(axis / 2 + 1, hi + pad));
    if (bs.dir === 'vertical') return { a: ha, b: hb };
    const f = Math.min(1, (k + 1) / n);
    return { a: ha * f, b: axis - (axis - hb) * f };
  };
  const tt = next ? Math.min(t, next.start) : t;
  let cur: BarsGap = { a: 0, b: axis };
  for (let k = 0; k < n; k++) {
    const from = ws[k];
    if (from > tt) break;
    const stop = k + 1 < n ? ws[k + 1] : Math.max(L.end, from);
    const dur = Math.min(BARS_MOVE_MAX, Math.max(BARS_MOVE_MIN, stop - from)) * (100 / Math.max(1, bs.speed));
    const until = k + 1 < n && ws[k + 1] <= tt ? ws[k + 1] : tt;
    const x = clamp01((until - from) / dur);
    const e = 1 - Math.pow(1 - x, pw);
    const g = target(k);
    cur = { a: cur.a + (g.a - cur.a) * e, b: cur.b + (g.b - cur.b) * e };
  }
  // a long gap after the screen: the bars slide back out to the edges
  const holdTo = Math.max(L.end + 0.7, ws[n - 1] + 0.7);
  if (t > holdTo && (!next || next.start > holdTo)) {
    const q = sstep(holdTo, holdTo + 0.5, t);
    cur = { a: cur.a * (1 - q), b: cur.b + (axis - cur.b) * q };
  }
  return cur;
}

// ---- controls (one list for both styles: Primo v2's effect picker and ourplaylist v2's panel) -----

export interface WordFxCtl {
  /** Which part of the settings it writes ('root' = WordFxSettings itself). */
  group: 'explode' | 'bars' | 'root';
  field: string;
  label: string;
  t: 'slider' | 'seg' | 'toggle' | 'color';
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  digits?: number;
  options?: Array<[string, string]>;
  /** In the closed Advanced group. */
  adv?: boolean;
  when?: (fx: WordFxSettings) => boolean;
}

const rng = (r: readonly [number, number, number]) => ({ min: r[0], max: r[1], step: r[2] });
const ER = WORD_EXPLODE_RANGES;
const BR = BARS_RANGES;
const COLOUR_OPTS: Array<[string, string]> = [
  ['match', 'Text colour'],
  ['custom', 'Custom'],
];
export const HIDE_SYMBOLS_CTL: WordFxCtl = { group: 'root', field: 'hideSymbols', label: 'Hide symbols while these effects are on', t: 'toggle' };
/** The same switch in the bars settings (one setting for both effects; its own label so the settings search lists both). */
const HIDE_SYMBOLS_CTL_BARS: WordFxCtl = { ...HIDE_SYMBOLS_CTL, label: 'Hide symbols while bars / explode are on' };

export const WORD_EXPLODE_CTLS: WordFxCtl[] = [
  {
    group: 'explode',
    field: 'freq',
    label: 'Explode',
    t: 'seg',
    options: [
      ['every', 'Every line'],
      ['other', 'Every other line'],
      ['everyN', 'Once every N lines'],
    ],
  },
  { group: 'explode', field: 'everyN', label: 'N (lines)', t: 'slider', ...rng(ER.everyN), when: (fx) => fx.explode.freq === 'everyN' },
  {
    group: 'explode',
    field: 'words',
    label: 'Words',
    t: 'seg',
    options: [
      ['all', 'All normal words'],
      ['one', 'One normal word'],
    ],
  },
  {
    group: 'explode',
    field: 'pattern',
    label: 'Explode into',
    t: 'seg',
    options: [
      ['burst', 'Letters burst & spin'],
      ['letters', 'Letters to random spots'],
      ['ring', 'Word ring'],
    ],
  },
  { group: 'explode', field: 'distance', label: 'Distance', t: 'slider', ...rng(ER.distance), unit: '%' },
  { group: 'explode', field: 'duration', label: 'Duration', t: 'slider', ...rng(ER.duration), unit: ' s', digits: 2 },
  { group: 'explode', field: 'colors', label: 'Letter colour', t: 'seg', options: COLOUR_OPTS },
  { group: 'explode', field: 'color', label: 'Custom colour', t: 'color', when: (fx) => fx.explode.colors === 'custom' },
  HIDE_SYMBOLS_CTL,
  { group: 'explode', field: 'spin', label: 'Turn', t: 'slider', ...rng(ER.spin), unit: '%', adv: true },
  { group: 'explode', field: 'seed', label: 'Random variation', t: 'slider', min: 0, max: 999, step: 1, adv: true },
];

export const VBARS_CTLS: WordFxCtl[] = [
  {
    group: 'bars',
    field: 'dir',
    label: 'Bars',
    t: 'seg',
    options: [
      ['horizontal', 'Top & bottom'],
      ['vertical', 'Left & right'],
    ],
  },
  { group: 'bars', field: 'invert', label: 'Invert colours inside the bars', t: 'toggle' },
  { group: 'bars', field: 'space', label: 'Space round the text', t: 'slider', ...rng(BR.space), unit: '%' },
  { group: 'bars', field: 'speed', label: 'Closing speed', t: 'slider', ...rng(BR.speed), unit: '%' },
  { group: 'bars', field: 'kick', label: 'Snap on each word', t: 'slider', ...rng(BR.kick), unit: '%' },
  { group: 'bars', field: 'colors', label: 'Bar colour', t: 'seg', options: COLOUR_OPTS, when: (fx) => !fx.bars.invert },
  { group: 'bars', field: 'color', label: 'Custom colour', t: 'color', when: (fx) => !fx.bars.invert && fx.bars.colors === 'custom' },
  HIDE_SYMBOLS_CTL_BARS,
  { group: 'bars', field: 'opacity', label: 'Opacity', t: 'slider', ...rng(BR.opacity), unit: '%', adv: true, when: (fx) => !fx.bars.invert },
];
export const BARS_CTLS = VBARS_CTLS;

/** A control's current value. */
export function wordFxCtlValue(fx: WordFxSettings, c: WordFxCtl): unknown {
  return c.group === 'root' ? (fx as unknown as Record<string, unknown>)[c.field] : (fx[c.group] as unknown as Record<string, unknown>)[c.field];
}

/** The whole settings with one control changed (normalised). */
export function wordFxWith(fx: WordFxSettings, c: WordFxCtl, v: unknown): WordFxSettings {
  if (c.group === 'root') return wordFxSettings({ ...fx, [c.field]: v });
  return wordFxSettings({ ...fx, [c.group]: { ...fx[c.group], [c.field]: v } });
}

/** Switches one effect on / off (the other part and the hide-symbols choice kept). */
export function wordFxToggle(fx: WordFxSettings, part: 'explode' | 'bars', on: boolean): WordFxSettings {
  return wordFxSettings({ ...fx, [part]: { ...fx[part], on } });
}

/** What an effect row's preview shows: that effect on (the explode on every line, all words). */
export function wordFxPreview(fx: WordFxSettings, part: 'explode' | 'bars'): WordFxSettings {
  if (part === 'explode') return wordFxSettings({ ...fx, explode: { ...fx.explode, on: true, freq: 'every', words: 'all' }, bars: { ...fx.bars, on: false } });
  return wordFxSettings({ ...fx, bars: { ...fx.bars, on: true }, explode: { ...fx.explode, on: false } });
}
