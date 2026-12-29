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
 *
 * v4 timing (2026-12-28 22:05, "the settings don't work, it only happens once in the whole video"): on
 * real songs lines are sung back to back (last word -> next screen is ~0.12-0.37 s), and v3 skipped any
 * line with less than ~0.42 s there, so nearly every line was skipped whatever the frequency. Now a picked
 * line always explodes: the last word is seen >= 0.15 s, the burst lasts >= 0.35 s, and when that does not
 * fit, the next screen waits up to 'Make room for explosion' (room, default 0.3 s, exploding lines only;
 * the words after it catch up over ~1.2 s, none skipped: explodeRoomFreezes / lyricsThroughFreezes, applied
 * to the display lyrics by each renderer). Still no room: the 0.35 s burst runs into the next screen's first
 * moments, its letters already far out. 'Once every N' is now exactly every N-th line. The video's last
 * line explodes before the clip ends. New field `room` has a default, so the settings version stays 3.
 */
export const WORD_FX_VERSION = 3;

export type ExplodeFreq = 'every' | 'other' | 'everyN';
export type ExplodeWords = 'one' | 'all';
export type ExplodePattern = 'burst' | 'letters' | 'ring';
/**
 * Effect colour mode, the same three as the other effects (op2EdgeFx EdgeFxColors, 2026-12-29):
 * 'match' = the screen's text colour now (flips with the screen), 'custom' = the own colour as it is,
 * 'customInvert' = the own colour, swapped to its RGB inverse on the inverted screens.
 */
export type WordFxColors = 'match' | 'custom' | 'customInvert';
export const WORD_FX_COLOR_MODES: readonly WordFxColors[] = ['match', 'custom', 'customInvert'];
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
  /**
   * 'Make room for explosion', s (0-0.6): when the next screen comes too soon after the last word for
   * an explosion to play (most lines of a real song are sung back to back), the next screen waits up
   * to this long - only after exploding lines. 0 = never wait (the explosion then runs into the next
   * screen's first moments instead).
   */
  room: number;
  colors: WordFxColors;
  color: string;
  /** Which lines / words / spots (0-99999; Shuffle). */
  seed: number;
}

export interface BarsSettings {
  on: boolean;
  /** 'horizontal': one bar at the top + one at the bottom; 'vertical': one at the left + one at the right. */
  dir: BarsDir;
  /**
   * Invert inside the bars (the refs): the bars are solid in the bar colour (Match = the text colour) and
   * everything inside them is drawn again in the screen's background colour, so with Match the two
   * colours swap exactly. Off = solid bars at the set opacity, covering what is under them.
   */
  invert: boolean;
  /** Space left between the bars and the text, % of the frame's short side. */
  space: number;
  /** How fast the bars move (%; 100 = a close or an open takes ~0.3-0.75 s). */
  speed: number;
  /**
   * Snap on each word (%): how strongly each close / open lands on a typed word (0 = a free rhythm of its
   * own, 100 = moves pulled onto words up to ~0.18 s away). v3 (2026-12-29); was the ease-out power.
   */
  kick: number;
  /** v3: the bars run on one line in every N (1 = every line, 2 = every other line ... 6). */
  every: number;
  /** v3: Random variation (which rhythm, depths and which bar leads), 0-999. */
  seed: number;
  colors: WordFxColors;
  color: string;
  /** Solid bars only. */
  opacity: number;
  /**
   * Bar edges (2026-12-29, ref 1000033565): 'wavy' = each bar's inner edge slightly tilted and gently
   * waving, drifting smoothly all the time (never towards the text: the closed edge stays where it was);
   * 'straight' = ruler-straight edges (v3).
   */
  edge: BarsEdge;
  /** Wavy edges: how far the edges tilt, % (100 = up to ~1.2 degrees, as in the reference). */
  tilt: number;
  /** Wavy edges: how much the edges wave, % (100 = ~0.5 % of the frame's short side). */
  wave: number;
}

export type BarsEdge = 'straight' | 'wavy';

/**
 * Split big word (2026-12-29, ref 1000039822): on a normal line that comes straight after a big word,
 * that big word stays up HUGE behind it (filling the frame) with a horizontal cut through its middle,
 * and the normal line types into the cut.
 */
export interface SplitSettings {
  on: boolean;
  /** On every N-th big word -> normal line change (1 = every one). */
  every: number;
  /** Height of the cut, % of the frame height (at least the line's own height + room). */
  gap: number;
  /** Room left and right of the line inside the cut, % of the frame width. */
  margin: number;
  /** How much of the frame width the big word fills, %. */
  size: number;
  /** How far the big word may stretch up to fill the height, % (100 = never stretched). */
  stretch: number;
  /** The big word's colour (Match = the screen's text colour). */
  colors: WordFxColors;
  color: string;
}

/** v1 name kept for imports. */
export type VBarsSettings = BarsSettings;

export interface WordFxSettings {
  v: number;
  explode: WordExplodeSettings;
  bars: BarsSettings;
  split: SplitSettings;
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
  room: 0.3,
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
  every: 2,
  seed: 7,
  edge: 'wavy',
  tilt: 100,
  wave: 100,
};
export const VBARS_DEFAULTS = BARS_DEFAULTS;

export const SPLIT_DEFAULTS: SplitSettings = {
  on: false,
  every: 1,
  gap: 13,
  margin: 6,
  size: 96,
  stretch: 230,
  colors: 'match',
  color: '#ffffff',
};

export const WORD_FX_DEFAULTS: WordFxSettings = { v: WORD_FX_VERSION, explode: { ...WORD_EXPLODE_DEFAULTS }, bars: { ...BARS_DEFAULTS }, split: { ...SPLIT_DEFAULTS }, hideSymbols: true };

/** [min, max, step] of every number setting (the controls and the sanitiser read these). */
export const WORD_EXPLODE_RANGES = {
  everyN: [1, 6, 1],
  distance: [10, 200, 5],
  spin: [0, 250, 5],
  duration: [0.3, 2.5, 0.05],
  room: [0, 0.6, 0.05],
  seed: [0, 99999, 1],
} as const;

export const BARS_RANGES = {
  space: [0, 45, 1],
  speed: [20, 300, 5],
  kick: [0, 250, 5],
  opacity: [10, 100, 1],
  every: [1, 6, 1],
  seed: [0, 999, 1],
  tilt: [0, 300, 5],
  wave: [0, 300, 5],
} as const;
export const VBARS_RANGES = BARS_RANGES;

export const SPLIT_RANGES = {
  every: [1, 4, 1],
  gap: [6, 30, 0.5],
  margin: [0, 20, 0.5],
  size: [60, 100, 1],
  stretch: [100, 300, 5],
} as const;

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
    room: num(r.room, R.room, D.room),
    colors: pick(r.colors, WORD_FX_COLOR_MODES, D.colors),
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
    colors: pick(r.colors, WORD_FX_COLOR_MODES, D.colors),
    color: hex(r.color, D.color),
    opacity: v1 ? D.opacity : num(r.opacity, R.opacity, D.opacity),
    every: Math.round(num(r.every, R.every, D.every)),
    seed: Math.round(num(r.seed, R.seed, D.seed)),
    edge: pick(r.edge, ['straight', 'wavy'] as const, D.edge),
    tilt: num(r.tilt, R.tilt, D.tilt),
    wave: num(r.wave, R.wave, D.wave),
  };
}

export function sanitizeSplit(raw: unknown): SplitSettings {
  const r = obj(raw);
  const D = SPLIT_DEFAULTS;
  const R = SPLIT_RANGES;
  return {
    on: typeof r.on === 'boolean' ? r.on : D.on,
    every: Math.round(num(r.every, R.every, D.every)),
    gap: num(r.gap, R.gap, D.gap),
    margin: num(r.margin, R.margin, D.margin),
    size: num(r.size, R.size, D.size),
    stretch: num(r.stretch, R.stretch, D.stretch),
    colors: pick(r.colors, WORD_FX_COLOR_MODES, D.colors),
    color: hex(r.color, D.color),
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
    split: sanitizeSplit(r.split),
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
  // v4 (2026-12-28): a steady beat - exactly every N-th line (which one of the first N by Random
  // variation). v3 picked a random line inside each block of N, so two lines in a row could explode and
  // then none for up to 2N-2 lines, which read as the setting not working.
  return k % n === Math.floor(hash3(ex.seed, 7001, 0) * n) % n;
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

/** The last word is seen this long (or 45 % of the time left) before a compressed explosion when there is room, s. */
export const EXPLODE_HOLD = 0.3;
/** Shortest the last word is seen before its explosion when the next screen is close, s (2026-12-28 v4). */
export const EXPLODE_SEEN = 0.15;
/**
 * Shortest explosion that still reads as one, s. When even this does not fit before the next screen
 * (after 'Make room for explosion'), the explosion still plays (v4: the chosen frequency is always
 * kept), lasting this long and running over the next screen's first moments, when its letters are
 * already far from the text.
 */
export const EXPLODE_MIN = 0.35;
/** v3 name kept for imports: the old shortest hold. */
export const EXPLODE_HOLD_MIN = EXPLODE_SEEN;
/** The letters are gone this long before the next screen appears (ref: 2 frames at 30 fps), s; less when the window is short. */
export const EXPLODE_END_PAD = 2 / 30;

/** When a line's explosion plays: [start, end) s. */
export interface ExplodeWindow {
  start: number;
  /** <= the next screen's start (EXPLODE_END_PAD before it when there is room), except an overrun (see EXPLODE_MIN). */
  end: number;
}

const finiteOr = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** A line's times as the explode reads them: start, end, last word (inside the line) and next screen. */
function lineTimes(L: ExplodeLine) {
  const end = L.end;
  const next = finiteOr(L.nextStart, Infinity);
  const start = Number.isFinite(finiteOr(L.start, NaN)) ? Math.min(L.start as number, end) : -Infinity;
  const lw0 = finiteOr(L.lastWordStart, Number.isFinite(start) ? start : end);
  const lw = Math.max(start, Math.min(lw0, end, next));
  return { start, end, next, lw };
}

/**
 * When the line's words explode (the reference: the word holds, explodes for 1.4 s, and the next text
 * comes 2 frames after the letters are gone). Long gap before the next screen (>= Duration): from the
 * line's end, full Duration. Short gap - the usual case, since every style holds a line on screen until
 * the next one starts (displayHold.ts): it starts earlier, at `next - pad - Duration`, but not before
 * the last word has been on screen for EXPLODE_HOLD s (or 45 % of the time to the next screen), and is
 * compressed to end as the next screen comes. Too tight for that: the last word is seen only
 * EXPLODE_SEEN s and the explosion lasts at least EXPLODE_MIN s. Still too tight (the renderers first
 * delay the next screen by up to 'Make room for explosion', explodeRoomFreezes): it plays anyway for
 * EXPLODE_MIN s and runs into the next screen. Never null for a finite line (v4, 2026-12-28: v3 skipped
 * every line with less than ~0.42 s after its last word, which on real songs was nearly all of them).
 */
export function explodeWindow(L: ExplodeLine, ex: Pick<WordExplodeSettings, 'duration'>): ExplodeWindow | null {
  const D = Math.max(0.05, ex.duration);
  if (!Number.isFinite(L.end)) return null;
  const { start: lineStart, end: lineEnd, next: next0, lw } = lineTimes(L);
  if (next0 - lineEnd >= D + EXPLODE_END_PAD) return { start: lineEnd, end: lineEnd + D };
  // gone a moment before the next screen (the ref's 2 frames; at most 10 % of a short window)
  const next = next0 - Math.min(EXPLODE_END_PAD, 0.1 * Math.max(0, next0 - lw));
  const avail = next - lw;
  const minD = Math.min(EXPLODE_MIN, D);
  const clampLine = (v: number) => Math.max(lineStart, Math.min(lineEnd, v));
  let start = clampLine(Math.max(next - D, lw + Math.min(EXPLODE_HOLD, 0.45 * Math.max(0, avail))));
  if (next - start >= minD - 1e-9) return { start, end: next };
  start = clampLine(Math.max(lw + EXPLODE_SEEN, next - minD));
  if (next - start >= minD - 1e-9) return { start, end: next };
  // no room even so: explode anyway (the frequency the user picked is kept), into the next screen
  start = clampLine(lw + EXPLODE_SEEN);
  return { start, end: start + minD };
}

/**
 * How long the next screen should wait for this line's explosion to fit (last word seen EXPLODE_SEEN s,
 * EXPLODE_MIN s of explosion, the end pad), capped by 'Make room for explosion'; 0 when it fits.
 */
export function explodeRoomNeeded(L: ExplodeLine, ex: Pick<WordExplodeSettings, 'duration' | 'room'>): number {
  const cap = Number.isFinite(ex.room) ? Math.max(0, ex.room) : 0;
  if (!(cap > 0) || !Number.isFinite(L.end)) return 0;
  const D = Math.max(0.05, ex.duration);
  const { end, next, lw } = lineTimes(L);
  if (!Number.isFinite(next) || next - end >= D + EXPLODE_END_PAD) return 0;
  const need = lw + EXPLODE_SEEN + Math.min(EXPLODE_MIN, D) + EXPLODE_END_PAD - next;
  return need > 1e-3 ? Math.min(cap, need) : 0;
}

/**
 * A display-time wait: the next screen at `at` comes `d` s later, and the lyric times after it catch up
 * over the next `span` s (times in [at, at + span) are squeezed into [at + d, at + span)), so no word is
 * skipped - each one in the catch-up shows a little shorter (x (span - d) / span; 3/4 by default).
 */
export interface ExplodeFreeze {
  at: number;
  d: number;
  span: number;
}

/** How long the words after a wait take to catch up, s: 4 x the wait, at least 0.8 s. */
export const ROOM_CATCH_UP = (d: number) => Math.max(0.8, 4 * d);

/** A time through the waits (applied in order). */
export function freezeTime(x: number, fr: readonly ExplodeFreeze[]): number {
  if (!Number.isFinite(x)) return x;
  for (const f of fr) if (x >= f.at - 1e-9 && x < f.at + f.span) x = f.at + f.d + Math.max(0, x - f.at) * ((f.span - f.d) / f.span);
  return x;
}

/**
 * 'Make room for explosion': for each exploding line (in the order the renderers count them, the same
 * frequency pick) whose next screen comes too soon, a wait that holds the line and delays the next
 * screen by explodeRoomNeeded; the words after it catch up within ROOM_CATCH_UP (no word skipped), so
 * the lyrics are back in sync about a second later. Lines that need no room add nothing.
 */
export function explodeRoomFreezes(lines: readonly ExplodeLine[], ex: Pick<WordExplodeSettings, 'on' | 'freq' | 'everyN' | 'seed' | 'words' | 'duration' | 'room'>): ExplodeFreeze[] {
  if (!ex.on || !(ex.room > 0)) return [];
  const order = lines.map((_, i) => i).filter((i) => Number.isFinite(finiteOr(lines[i].nextStart, NaN)));
  order.sort((a, b) => (lines[a].nextStart as number) - (lines[b].nextStart as number));
  const fr: ExplodeFreeze[] = [];
  for (const i of order) {
    const L = lines[i];
    if (!explodeWordsFor(L.words, i, ex).length) continue;
    const m = (v: number | undefined) => (typeof v === 'number' ? freezeTime(v, fr) : v);
    const Lm: ExplodeLine = { ...L, start: m(L.start), end: freezeTime(L.end, fr), lastWordStart: m(L.lastWordStart), nextStart: m(L.nextStart) };
    const d = explodeRoomNeeded(Lm, ex);
    if (d > 0) fr.push({ at: Lm.nextStart as number, d, span: ROOM_CATCH_UP(d) });
  }
  return fr;
}

/** Lyric lines with every time passed through the freezes (new line / word objects; `onLine` copies any per-line side data). */
export function lyricsThroughFreezes<T extends { start: number; end: number; words?: Array<{ start: number; end: number; sungEnd?: number }> }>(lines: readonly T[], fr: readonly ExplodeFreeze[], onLine?: (from: T, to: T) => void): T[] {
  if (!fr.length) return lines as T[];
  return lines.map((l) => {
    const words = Array.isArray(l.words)
      ? l.words.map((w) => {
          const start = freezeTime(w.start, fr);
          const end = Math.max(start, freezeTime(w.end, fr));
          return { ...w, start, end, ...(typeof w.sungEnd === 'number' ? { sungEnd: Math.max(start, Math.min(end, freezeTime(w.sungEnd, fr))) } : {}) };
        })
      : l.words;
    const start = freezeTime(l.start, fr);
    const out = { ...l, start, end: Math.max(start, freezeTime(l.end, fr)), ...(words ? { words } : {}) } as T;
    onLine?.(l, out);
    return out;
  });
}

/** Settings that change which lines explode / when (cache keys). */
export const explodeTimingKey = (ex: WordExplodeSettings) => [ex.on ? 1 : 0, ex.freq, ex.everyN, ex.words, ex.seed, ex.duration, ex.room].join('|');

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
export function explodeHitsAt(lines: readonly ExplodeLine[], t: number, ex: WordExplodeSettings, clipEnd?: number): ExplodeHit[] {
  if (!ex.on) return [];
  const out = explodeHitsRaw(lines, t, ex, clipEnd);
  if (explodeProbe) explodeProbe(out, lines, t);
  return out;
}

/** Dev / test hook: sees every frame's explosion hits as the renderers ask for them (counting harness). */
let explodeProbe: ((hits: ExplodeHit[], lines: readonly ExplodeLine[], t: number) => void) | null = null;
export function setExplodeProbe(fn: typeof explodeProbe): void {
  explodeProbe = fn;
}

/**
 * The video's last line is held to the end of the clip (displayHold.ts): with nothing after it, it would
 * explode only once the video is over, so the clip's end counts as its next screen (v4).
 */
function withClipEnd(L: ExplodeLine, clipEnd: number | undefined): ExplodeLine {
  if (typeof clipEnd !== 'number' || !Number.isFinite(clipEnd) || Number.isFinite(finiteOr(L.nextStart, NaN))) return L;
  return L.end >= clipEnd - 0.05 ? { ...L, nextStart: Math.max(clipEnd, finiteOr(L.lastWordStart, L.end)) } : L;
}

function explodeHitsRaw(lines: readonly ExplodeLine[], t: number, ex: WordExplodeSettings, clipEnd?: number): ExplodeHit[] {
  const out: ExplodeHit[] = [];
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    // windows sit between a line's last word and the next screen: skip quickly what cannot hold t
    if (L.end < t - ex.duration - 1e-9) continue;
    if (typeof L.start === 'number' && L.start > t) continue;
    const win = explodeWindow(withClipEnd(L, clipEnd), ex);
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
  /** The lyric line it belongs to (Every N lines counts these; missing = each screen its own line). */
  group?: number;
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
 * v3 motion (2026-12-29, the user: "fix the invert bars, it's fully unsmooth, choppy, and stops moving
 * then moves instantly rather than smooth, and should be every other line or every number of lines,
 * and it should be closing then opening then closing then open ... random and perfect and better
 * movement").
 *
 * What was wrong (v2): every word restarted an ease-out from zero, so the bars jumped to full speed on
 * each word, crept to a stop before the next one (stall), and every new screen snapped them back to the
 * edges in one frame (the instant jump).
 *
 * v3: the bars follow ONE continuous track over the whole video (a pure function of the song time, so
 * the preview and a 30 or 60 fps export draw the same frames):
 *  - Each bar has an "openness" o (0 = closed onto the text, leaving Space round it; 1 = at the frame
 *    edge, off screen). Keyframes of o come from the screens: on the active lines (one in every N, by
 *    lyric line) the bars slide in from the edges, then close, open, close, open in a seeded-random
 *    rhythm (each move 0.3-0.75 s at Closing speed 100, depths and which bar leads varying), pulled onto
 *    typed words by Snap on each word; after the line they slide back out over the next one.
 *  - Between keyframes o is a monotone cubic Hermite curve (Fritsch-Carlson): position AND speed are
 *    continuous (no jumps, no stepping), it never overshoots a keyframe (never through the text), it
 *    only slows to zero where it turns round (closed -> opening), and keyframes are never more than
 *    BARS_MAX_HOLD apart on an active line, so it never stalls.
 *  - The closed position comes from the screen's text box (all of its words, so a bar never covers a
 *    word that is about to appear) and glides from one screen's box to the next with a smootherstep
 *    (zero speed at both ends) instead of jumping.
 */

/** Shortest / longest move between two keyframes at Closing speed 100, s. */
export const BARS_MOVE_MIN = 0.3;
export const BARS_MOVE_MAX = 0.75;
/** On an active line the bars never hold still longer than this (a new move starts), s at speed 100. */
export const BARS_MAX_HOLD = 0.9;
/** The bars slide in from the edges / back out over this long, s at speed 100. */
export const BARS_ENTER = 0.45;
export const BARS_EXIT = 0.55;
/** The closed position glides from one screen's text box to the next over this long, s. */
export const BARS_BOX_GLIDE = 0.3;

/** v2 name kept for imports: the old ease-out power (unused by the v3 motion). */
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

/** A keyframe of the bars' track: the time and each bar's openness (0 closed onto the text, 1 at the edge). */
export interface BarsKey {
  t: number;
  a: number;
  b: number;
}

/** The whole video's track: keyframes + the Hermite slopes of each bar, and which screens are active. */
export interface BarsTrack {
  keys: BarsKey[];
  ma: number[];
  mb: number[];
  active: boolean[];
}

const barsHash = (seed: number, i: number, salt: number) => {
  let h = (Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(i + 11, 0x85ebca6b) ^ Math.imul(salt + 3, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39) >>> 0;
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
};

/** Which screens the bars run on: one lyric line in every N (by `group`, else by screen), the first one on. */
export function barsActiveScreens(lines: readonly BarsLine[], every: number): boolean[] {
  const n = Math.max(1, Math.round(every));
  const rank = new Map<number, number>();
  return lines.map((L, i) => {
    const g = typeof L.group === 'number' ? L.group : i;
    if (!rank.has(g)) rank.set(g, rank.size);
    return (rank.get(g) as number) % n === 0;
  });
}

/** Fritsch-Carlson slopes: a C1 curve through the keyframes that never overshoots them. */
function monotoneSlopes(ts: readonly number[], vs: readonly number[]): number[] {
  const n = ts.length;
  const m = new Array<number>(n).fill(0);
  if (n < 2) return m;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((vs[i + 1] - vs[i]) / Math.max(1e-6, ts[i + 1] - ts[i]));
  m[0] = 0;
  m[n - 1] = 0;
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else {
      // weighted harmonic mean (Fritsch-Butland): monotone and smooth for uneven spacing
      const h0 = ts[i] - ts[i - 1];
      const h1 = ts[i + 1] - ts[i];
      const w1 = 2 * h1 + h0;
      const w2 = h1 + 2 * h0;
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return m;
}

const TRACK_CACHE = new WeakMap<readonly BarsLine[], { key: string; track: BarsTrack }>();

/**
 * The bars' keyframes over the whole video (cached per screens array + the settings that change it).
 * Pure: depends only on the screens' times, Every N lines, Closing speed, Snap and Random variation.
 */
export function barsTrack(lines: readonly BarsLine[], bs: Pick<BarsSettings, 'speed' | 'kick' | 'every' | 'seed'>): BarsTrack {
  const ck = [bs.speed, bs.kick, bs.every, bs.seed].join('|');
  const hit = TRACK_CACHE.get(lines);
  if (hit && hit.key === ck) return hit.track;
  const sp = 100 / Math.max(1, bs.speed);
  const snapWin = 0.18 * Math.min(1, bs.kick / 100);
  const active = barsActiveScreens(lines, bs.every);
  const keys: BarsKey[] = [];
  const push = (t: number, a: number, b: number) => {
    const last = keys[keys.length - 1];
    if (last && t < last.t + 0.08) {
      // too close to the one before: the later one wins (keeps the times increasing)
      if (t <= last.t) return;
      keys[keys.length - 1] = { t: Math.max(last.t + 0.08, t), a, b };
      return;
    }
    keys.push({ t, a, b });
  };
  // where the previous active line's last keyframe left off (an active line straight after carries on from there)
  let carryT = -Infinity;
  for (let i = 0; i < lines.length; i++) {
    if (!active[i]) continue;
    const L = lines[i];
    const prevOn = i > 0 && active[i - 1];
    const nextOn = i + 1 < lines.length && active[i + 1];
    const next = lines[i + 1];
    // the active window: this screen, up to the next screen (an active one continues straight on)
    const winEnd = next ? (nextOn ? next.start : Math.max(L.start + 0.3, Math.min(next.start, Math.max(L.end, L.start + 0.3)))) : Math.max(L.end, L.start + 0.3);
    const words = barsWordTimes(L);
    const r = (k: number, salt: number) => barsHash(bs.seed, i * 97 + k, salt);
    /** Move k's pose: closed onto the text (a hair of variation so it breathes), or open part-way at a varied depth with one bar often leading. */
    // v4 (2026-12-29, the user: "the top is faster than bottom, they should be both matching"): both bars
    // share ONE openness at every keyframe (no leading bar, no tilt), and barsGapAt moves them the same
    // distance, so they always travel at the same speed and meet the text together
    const pose = (closing: boolean, k: number): { a: number; b: number } => {
      if (closing) {
        const c = 0.06 * r(k, 2);
        return { a: c, b: c };
      }
      const depth = Math.min(0.85, Math.max(0.1, 0.28 + 0.42 * r(k, 4)));
      return { a: depth, b: depth };
    };
    // slide in from the edges (unless the line before was active: then carry straight on)
    let t = prevOn ? Math.max(L.start, carryT) : L.start;
    if (!prevOn) push(t, 1, 1);
    const keysBefore = keys.length;
    let closing = true;
    let k = 0;
    // a close / open every 0.3-0.75 s, seeded, pulled onto the nearest typed word within the snap window
    for (;;) {
      const first = k === 0 && !prevOn;
      const base = first ? BARS_ENTER * sp * (0.85 + 0.3 * r(k, 1)) : (BARS_MOVE_MIN + (BARS_MOVE_MAX - BARS_MOVE_MIN) * r(k, 1)) * sp;
      let tn = t + Math.min(BARS_MAX_HOLD * sp, base);
      if (snapWin > 0) {
        let best = Infinity;
        for (const w of words) if (Math.abs(w - tn) < Math.abs(best - tn)) best = w;
        if (Math.abs(best - tn) <= snapWin && best > t + 0.6 * BARS_MOVE_MIN * sp) tn = best;
      }
      // leave room for the last move before the line ends (no two keyframes squeezed together)
      if (tn > winEnd - (nextOn ? 0.3 : 0.15) * sp) break;
      const v = pose(closing, k);
      push(tn, v.a, v.b);
      t = tn;
      closing = !closing;
      k++;
      if (k > 400) break;
    }
    // never a hold longer than BARS_MAX_HOLD before the line's last move: one more close / open between
    const lastTarget = nextOn && next ? Math.max(next.start, t + BARS_MOVE_MIN * sp) : -Infinity;
    if (lastTarget - t > BARS_MAX_HOLD * sp) {
      const v = pose(closing, k);
      t = t + (lastTarget - t) / 2;
      push(t, v.a, v.b);
      k++;
    }
    if (keys.length === keysBefore) {
      // a very short line: still one smooth close before it goes
      t = L.start + Math.max(0.2, (winEnd - L.start) * 0.6);
      push(t, 0.04, 0.04);
    }
    if (nextOn && next) {
      // the next line is active too: half-open as the text changes (the closed position glides meanwhile),
      // never sooner than a short move after the last keyframe
      const tk = Math.max(next.start, t + BARS_MOVE_MIN * sp);
      const half = 0.35 + 0.2 * r(999, 7);
      push(tk, half, half);
      carryT = tk;
    } else {
      // slide back out to the edges as the line ends, gone by the time it is done (v4: they used to keep
      // sliding over the next screen, a thin line left at the edges)
      const out = Math.max(t + BARS_EXIT * sp, winEnd);
      push(out, 1, 1);
    }
  }
  const ts = keys.map((x) => x.t);
  const track: BarsTrack = { keys, ma: monotoneSlopes(ts, keys.map((x) => x.a)), mb: monotoneSlopes(ts, keys.map((x) => x.b)), active };
  TRACK_CACHE.set(lines, { key: ck, track });
  return track;
}

/** Each bar's openness at `t` on the track (1 = at the edge before the first / after the last keyframe). */
export function barsOpenAt(track: BarsTrack, t: number): { a: number; b: number } {
  const K = track.keys;
  if (!K.length || t <= K[0].t) return { a: K.length ? K[0].a : 1, b: K.length ? K[0].b : 1 };
  if (t >= K[K.length - 1].t) return { a: K[K.length - 1].a, b: K[K.length - 1].b };
  let lo = 0;
  let hi = K.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (K[m].t <= t) lo = m;
    else hi = m;
  }
  const h = K[hi].t - K[lo].t;
  const x = (t - K[lo].t) / h;
  const x2 = x * x;
  const x3 = x2 * x;
  const h00 = 2 * x3 - 3 * x2 + 1;
  const h10 = x3 - 2 * x2 + x;
  const h01 = -2 * x3 + 3 * x2;
  const h11 = x3 - x2;
  const f = (v0: number, v1: number, m0: number, m1: number) => Math.min(1, Math.max(0, h00 * v0 + h10 * h * m0 + h01 * v1 + h11 * h * m1));
  return { a: f(K[lo].a, K[hi].a, track.ma[lo], track.ma[hi]), b: f(K[lo].b, K[hi].b, track.mb[lo], track.mb[hi]) };
}

/** The word times on a screen (the screen start when it has none). */
function barsWordTimes(L: BarsLine): number[] {
  const ws = L.wordStarts.filter((x) => Number.isFinite(x)).map((x) => Math.max(L.start, x));
  if (!ws.length || ws[0] > L.start + 1e-6) ws.unshift(L.start);
  return ws;
}

/** The bars' closed edges on one screen: round ALL of its words' boxes, with Space round the text. */
function barsClosedEdges(boxes: readonly BarsBox[], bs: Pick<BarsSettings, 'dir' | 'space'>, W: number, H: number): BarsGap {
  const axis = bs.dir === 'vertical' ? W : H;
  const u = Math.min(W, H);
  let lo = Infinity;
  let hi = -Infinity;
  for (const bx of boxes) {
    lo = Math.min(lo, bs.dir === 'vertical' ? bx.x0 : bx.y0);
    hi = Math.max(hi, bs.dir === 'vertical' ? bx.x1 : bx.y1);
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = axis / 2;
    hi = axis / 2;
  }
  const pad = (bs.space / 100) * u + 0.08 * (hi - lo);
  return { a: Math.max(0, Math.min(axis / 2 - 1, lo - pad)), b: Math.min(axis, Math.max(axis / 2 + 1, hi + pad)) };
}

const smoother = (x: number) => {
  const q = clamp01(x);
  return q * q * q * (q * (q * 6 - 15) + 10);
};

/**
 * Where the bars are at `t`: `lines` = every screen of the video in order, `boxesOf(i)` = screen i's
 * text boxes (one per typed word; frame px). Null when both bars are fully out at the edges (or before
 * the first screen). See the v3 notes above.
 */
export function barsGapAt(
  lines: readonly BarsLine[],
  boxesOf: (i: number) => readonly BarsBox[],
  t: number,
  bs: Pick<BarsSettings, 'dir' | 'space' | 'speed' | 'kick' | 'every' | 'seed'>,
  W: number,
  H: number
): BarsGap | null {
  const si = barsLineAt(lines, t);
  if (si < 0) return null;
  const track = barsTrack(lines, bs);
  const o = barsOpenAt(track, t);
  if (o.a >= 0.9995 && o.b >= 0.9995) return null;
  const axis = bs.dir === 'vertical' ? W : H;
  const cur = barsClosedEdges(boxesOf(si), bs, W, H);
  const union = (x: BarsGap, y: BarsGap): BarsGap => ({ a: Math.min(x.a, y.a), b: Math.max(x.b, y.b) });
  const lerp = (x: BarsGap, y: BarsGap, q: number): BarsGap => ({ a: x.a + (y.a - x.a) * q, b: x.b + (y.b - x.b) * q });
  let closed = cur;
  // v4: the closed position never cuts into any text on screen. Round a change of screen it is the
  // UNION of the two screens' boxes (it opens out to the bigger box BEFORE the new text appears, and
  // closes in on the new box after the old one has gone), gliding with a smootherstep, so it never jumps
  // and a bar never touches a word.
  const L = lines[si];
  const glideOf = (s: BarsLine) => Math.min(BARS_BOX_GLIDE, Math.max(0.05, (s.end - s.start) * 0.5));
  if (si > 0) {
    const since = t - L.start;
    const g = glideOf(L);
    if (since < g) closed = lerp(union(barsClosedEdges(boxesOf(si - 1), bs, W, H), cur), cur, smoother(since / g));
  }
  const next = lines[si + 1];
  if (next) {
    const g = glideOf(L);
    const until = next.start - t;
    if (until < g) closed = union(closed, lerp(cur, union(cur, barsClosedEdges(boxesOf(si + 1), bs, W, H)), smoother(1 - until / g)));
  }
  // both bars travel the SAME distance for the same openness (the longer of the two runs from the
  // edges), so they move at exactly the same speed; the one nearer its edge just starts off screen
  const run = Math.max(closed.a, axis - closed.b);
  const a = Math.max(0, Math.min(closed.a, closed.a - run * o.a));
  const b = Math.min(axis, Math.max(closed.b, closed.b + run * o.b));
  return { a, b };
}

// ---- controls (one list for both styles: Primo v2's effect picker and ourplaylist v2's panel) -----

export interface WordFxCtl {
  /** Which part of the settings it writes ('root' = WordFxSettings itself). */
  group: 'explode' | 'bars' | 'split' | 'root';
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
  ['match', 'Match invert colours'],
  ['custom', 'Custom colours'],
  ['customInvert', 'Custom, inverted with screen'],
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
  { group: 'explode', field: 'room', label: 'Make room for explosion', t: 'slider', ...rng(ER.room), unit: ' s', digits: 2, adv: true },
  { group: 'explode', field: 'colors', label: 'Letter colour', t: 'seg', options: COLOUR_OPTS },
  { group: 'explode', field: 'color', label: 'Custom colour', t: 'color', when: (fx) => fx.explode.colors !== 'match' },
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
  { group: 'bars', field: 'every', label: 'Bars every N lines', t: 'slider', ...rng(BR.every) },
  { group: 'bars', field: 'speed', label: 'Closing speed', t: 'slider', ...rng(BR.speed), unit: '%' },
  { group: 'bars', field: 'kick', label: 'Snap on each word', t: 'slider', ...rng(BR.kick), unit: '%' },
  {
    group: 'bars',
    field: 'edge',
    label: 'Bar edges',
    t: 'seg',
    options: [
      ['wavy', 'Wavy & tilted'],
      ['straight', 'Straight'],
    ],
  },
  { group: 'bars', field: 'tilt', label: 'Edge tilt', t: 'slider', ...rng(BR.tilt), unit: '%', when: (fx) => fx.bars.edge === 'wavy' },
  { group: 'bars', field: 'wave', label: 'Edge wave', t: 'slider', ...rng(BR.wave), unit: '%', when: (fx) => fx.bars.edge === 'wavy' },
  { group: 'bars', field: 'seed', label: 'Bars random variation', t: 'slider', ...rng(BR.seed), adv: true },
  // 2026-12-29: the bar colour shows with 'Invert colours' on too (the bars are solid in it, the text
  // inside them takes the screen's background colour)
  { group: 'bars', field: 'colors', label: 'Bar colour', t: 'seg', options: COLOUR_OPTS },
  { group: 'bars', field: 'color', label: 'Custom colour', t: 'color', when: (fx) => fx.bars.colors !== 'match' },
  HIDE_SYMBOLS_CTL_BARS,
  { group: 'bars', field: 'opacity', label: 'Opacity', t: 'slider', ...rng(BR.opacity), unit: '%', adv: true, when: (fx) => !fx.bars.invert },
];
export const BARS_CTLS = VBARS_CTLS;

const SR = SPLIT_RANGES;
export const SPLIT_CTLS: WordFxCtl[] = [
  { group: 'split', field: 'every', label: 'Split every N big words', t: 'slider', ...rng(SR.every) },
  { group: 'split', field: 'gap', label: 'Cut height', t: 'slider', ...rng(SR.gap), unit: '%', digits: 1 },
  { group: 'split', field: 'margin', label: 'Room beside the line', t: 'slider', ...rng(SR.margin), unit: '%', digits: 1 },
  { group: 'split', field: 'size', label: 'Big word width', t: 'slider', ...rng(SR.size), unit: '%' },
  { group: 'split', field: 'stretch', label: 'Stretch to fill the height', t: 'slider', ...rng(SR.stretch), unit: '%', adv: true },
  { group: 'split', field: 'colors', label: 'Big word colour', t: 'seg', options: COLOUR_OPTS, adv: true },
  { group: 'split', field: 'color', label: 'Custom colour', t: 'color', adv: true, when: (fx) => fx.split.colors !== 'match' },
];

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
export function wordFxToggle(fx: WordFxSettings, part: 'explode' | 'bars' | 'split', on: boolean): WordFxSettings {
  return wordFxSettings({ ...fx, [part]: { ...fx[part], on } });
}

/** What an effect row's preview shows: that effect on (the explode on every line, all words). */
export function wordFxPreview(fx: WordFxSettings, part: 'explode' | 'bars' | 'split'): WordFxSettings {
  if (part === 'split') return wordFxSettings({ ...fx, split: { ...fx.split, on: true, every: 1 } });
  if (part === 'explode') return wordFxSettings({ ...fx, explode: { ...fx.explode, on: true, freq: 'every', words: 'all' }, bars: { ...fx.bars, on: false } });
  return wordFxSettings({ ...fx, bars: { ...fx.bars, on: true }, explode: { ...fx.explode, on: false } });
}

// ---- 2026-12-29 wavy bar edges + Split big word (pure) ----------------------------------------------------

const hash1 = (n: number, seed: number) => {
  const x = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
};
/** Smooth value noise in [-1, 1] (smootherstep between seeded lattice values): C2-smooth in x. */
export function smoothNoise(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const q = f * f * f * (f * (f * 6 - 15) + 10);
  return hash1(i, seed) * (1 - q) + hash1(i + 1, seed) * q;
}

/**
 * One wavy bar edge at time `t` across a span `len` px long (the frame width for top / bottom bars):
 * its offset at each of `n + 1` evenly spaced points (px, + = down / right), a slight tilt that drifts
 * smoothly plus a gentle travelling wave. `which` = 0 for the first bar (top / left), 1 for the second.
 * Pure in time and seeded, so the preview and the export match.
 */
export function barsEdgeOffsets(bs: Pick<BarsSettings, 'tilt' | 'wave' | 'seed'>, t: number, which: 0 | 1, len: number, short: number, n = 48): number[] {
  const seed = bs.seed * 7.31 + which * 19.7;
  const maxSlope = Math.tan(((1.2 * bs.tilt) / 100) * (Math.PI / 180));
  // tilt: drifts to a new angle about every 1.6 s, smoothly (both bars tilt on their own)
  const slope = maxSlope * smoothNoise(t * 0.62 + which * 3.1, seed);
  const amp = short * 0.005 * (bs.wave / 100);
  const TAU = Math.PI * 2;
  const p1 = t * 0.45 + seed;
  const p2 = -t * 0.31 + seed * 0.5;
  const out: number[] = [];
  for (let k = 0; k <= n; k++) {
    const u = k / n;
    const x = u * len;
    const w = amp * (0.62 * Math.sin(TAU * 1.15 * u + p1) + 0.38 * Math.sin(TAU * 2.6 * u + p2));
    out.push(slope * (x - len / 2) + w);
  }
  return out;
}

/** A screen for Split big word: big screens show one huge word, normal screens a line of words. */
export interface SplitSeg {
  big: boolean;
  start: number;
  end: number;
}

/**
 * The split screen at `t`: the index of the normal screen on now when it comes straight after a big
 * screen and is one of every `every` such changes (counted from the start), with the big screen it
 * splits. null otherwise.
 */
export function splitScreenAt(segs: readonly SplitSeg[], t: number, ss: Pick<SplitSettings, 'on' | 'every'>): { i: number; from: number } | null {
  if (!ss.on || !segs.length) return null;
  let i = -1;
  for (let k = 0; k < segs.length; k++) {
    if (segs[k].start <= t + 1e-9) i = k;
    else break;
  }
  if (i <= 0) return null;
  const cur = segs[i];
  const next = segs[i + 1];
  if (cur.big || !segs[i - 1].big) return null;
  if (t > Math.max(cur.end, cur.start) && (!next || t >= next.start)) return null;
  // which big -> normal change this is (0-based)
  let n = 0;
  for (let k = 1; k < i; k++) if (!segs[k].big && segs[k - 1].big) n++;
  return n % Math.max(1, ss.every) === 0 ? { i, from: i - 1 } : null;
}
