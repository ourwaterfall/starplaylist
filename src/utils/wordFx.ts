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
  /** v3: Random variation (the shared rhythm and depths; v4: both bars always mirrored), 0-999. */
  seed: number;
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
};
export const VBARS_DEFAULTS = BARS_DEFAULTS;

export const WORD_FX_DEFAULTS: WordFxSettings = { v: WORD_FX_VERSION, explode: { ...WORD_EXPLODE_DEFAULTS }, bars: { ...BARS_DEFAULTS }, hideSymbols: true };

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

/**
 * The two bars' inner edges along their axis, px: bar one covers [0, a], bar two [b, axis length].
 * `alpha` (v4): how visible the bars are now (they fade in as they arrive and out as they leave); 1 when missing.
 */
export interface BarsGap {
  a: number;
  b: number;
  alpha?: number;
}

/**
 * v3 motion (2026-12-29, the user: "fix the invert bars, it's fully unsmooth, choppy, and stops moving
 * then moves instantly rather than smooth, and should be every other line or every number of lines,
 * and it should be closing then opening then closing then open ... random and perfect and better
 * movement"): ONE continuous track over the whole video, a pure function of the song time (preview =
 * a 30 or 60 fps export), monotone cubic Hermite between keyframes (position AND speed continuous, no
 * overshoot), never a hold longer than BARS_MAX_HOLD on an active line.
 *
 * v4 (2026-12-29, the user: "the invert is wrong like the top is faster than bottom they should be both
 * matching and also never should touch the [text] and the invert bars should dissapear also after it's
 * done it a line"):
 *  - MIRRORED: both bars share ONE openness o (no bar leads, no tilt) and sit the SAME distance from the
 *    text: top = c - half, bottom = c + half about the text's own vertical centre c, half = the text's
 *    half height + the gap + o x the travel. Same speed, same easing, same timing, every frame. (v3 gave
 *    each bar its own openness and measured it from each frame edge, so with the text off-centre one bar
 *    travelled further - faster - than the other.) Random variation only changes the shared rhythm/depth.
 *  - NEVER ON THE TEXT: the gap is Space round the text + at least 10 % of the text's ink height, never
 *    clamped back towards the middle (v3 clamped to the frame middle, which could put a bar on the
 *    letters); when the text changes, the reference box first grows to cover both screens' text, then
 *    shrinks onto the new one, so it never cuts into either.
 *  - GONE AFTER THE LINE: an active run (one lyric line in every N; its screens back to back) ends with
 *    the bars sliding out AND fading to nothing by the time the next screen starts; on the lines in
 *    between nothing is drawn (null). They slide / fade in again on the next active line.
 */

/** Shortest / longest move between two keyframes at Closing speed 100, s. */
export const BARS_MOVE_MIN = 0.3;
export const BARS_MOVE_MAX = 0.75;
/** On an active line the bars never hold still longer than this (a new move starts), s at speed 100. */
export const BARS_MAX_HOLD = 0.9;
/** The bars slide in from the edges / back out over this long, s at speed 100. */
export const BARS_ENTER = 0.45;
export const BARS_EXIT = 0.55;
/** The reference text box grows to / shrinks from both screens' text over this long round a screen change, s. */
export const BARS_BOX_GLIDE = 0.3;
/** The smallest gap between a bar and the text's ink, share of the text's ink height. */
export const BARS_MIN_GAP = 0.1;

/** v2 name kept for imports: the old ease-out power (unused since v3). */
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

/** A keyframe of the bars' track: the time and the openness (0 closed onto the text, 1 out past the edge); a === b always (mirrored). */
export interface BarsKey {
  t: number;
  a: number;
  b: number;
}

/** When the bars are on screen: from t0 (sliding / fading in) to t1 (gone), fading over fin / fout. */
export interface BarsWindow {
  t0: number;
  t1: number;
  fin: number;
  fout: number;
}

/** The whole video's track: keyframes + their Hermite slopes (ma === mb), which screens are active, and the visible windows. */
export interface BarsTrack {
  keys: BarsKey[];
  ma: number[];
  mb: number[];
  active: boolean[];
  windows: BarsWindow[];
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
  const windows: BarsWindow[] = [];
  const push = (t: number, o: number) => {
    const last = keys[keys.length - 1];
    if (last && t < last.t + 0.08) {
      // too close to the one before: the later one wins (keeps the times increasing)
      if (t <= last.t) return;
      keys[keys.length - 1] = { t: Math.max(last.t + 0.08, t), a: o, b: o };
      return;
    }
    keys.push({ t, a: o, b: o });
  };
  let runStart = -Infinity;
  let carryT = -Infinity;
  for (let i = 0; i < lines.length; i++) {
    if (!active[i]) continue;
    const L = lines[i];
    const prevOn = i > 0 && active[i - 1];
    const nextOn = i + 1 < lines.length && active[i + 1];
    const next = lines[i + 1];
    // this screen's share of the run: up to the next screen; the run's last screen ends by the next
    // screen's start at the latest (the bars are gone before a non-active line shows)
    const ownEnd = Math.max(L.end, L.start + 0.3);
    const winEnd = next ? (nextOn ? next.start : Math.max(L.start + 0.12, Math.min(next.start, ownEnd))) : ownEnd;
    const words = barsWordTimes(L);
    const r = (k: number, salt: number) => barsHash(bs.seed, i * 97 + k, salt);
    /** Move k's openness: closed onto the text (a hair of variation so it breathes) or open part-way at a varied depth. Shared by both bars. */
    const pose = (closing: boolean, k: number) => (closing ? 0.05 * r(k, 2) : 0.28 + 0.42 * r(k, 4));
    let t = prevOn ? Math.max(L.start, carryT) : L.start;
    if (!prevOn) {
      runStart = t;
      push(t, 1);
    }
    // the exit (the run's last screen): slide out over its last stretch, finishing at winEnd
    const span = winEnd - (prevOn ? t : L.start);
    const exitDur = nextOn ? 0 : Math.max(0.12, Math.min(BARS_EXIT * sp, span * 0.42));
    const stopAt = nextOn ? winEnd - 0.3 * sp : winEnd - exitDur - 0.08 * sp;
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
      if (tn > stopAt) break;
      push(tn, pose(closing, k));
      t = tn;
      closing = !closing;
      k++;
      if (k > 400) break;
    }
    // never a hold longer than BARS_MAX_HOLD before the line's last move: one more close / open between
    const lastTarget = nextOn && next ? Math.max(next.start, t + BARS_MOVE_MIN * sp) : winEnd - exitDur;
    if (lastTarget - t > BARS_MAX_HOLD * sp) {
      t = t + (lastTarget - t) / 2;
      push(t, pose(closing, k));
      k++;
    }
    if (keys.length === keysBefore) {
      // a very short line: still one smooth close before it goes
      const s0 = prevOn ? t : L.start;
      t = s0 + Math.max(0.08, (winEnd - exitDur - s0) * 0.7);
      push(t, 0.04);
    }
    if (nextOn && next) {
      // the next screen of the run: half-open as the text changes (the reference box grows / shrinks meanwhile)
      const tk = Math.max(next.start, t + BARS_MOVE_MIN * sp);
      push(tk, 0.35 + 0.2 * r(999, 7));
      carryT = tk;
    } else {
      // slide out (and fade) by the end of the run: nothing left on the next, non-active line
      const out = Math.max(winEnd, t + 0.1);
      push(out, 1);
      const len = out - runStart;
      windows.push({ t0: runStart, t1: out, fin: Math.min(BARS_ENTER * sp * 0.6, len * 0.3), fout: Math.min(Math.max(0.1, exitDur), len * 0.3) });
    }
  }
  const ts = keys.map((x) => x.t);
  const m = monotoneSlopes(ts, keys.map((x) => x.a));
  const track: BarsTrack = { keys, ma: m, mb: m, active, windows };
  TRACK_CACHE.set(lines, { key: ck, track });
  return track;
}

/** The openness at `t` on the track, the same for both bars (1 = out past the edge before the first / after the last keyframe). */
export function barsOpenAt(track: BarsTrack, t: number): { a: number; b: number } {
  const K = track.keys;
  if (!K.length || t <= K[0].t) return { a: K.length ? K[0].a : 1, b: K.length ? K[0].a : 1 };
  if (t >= K[K.length - 1].t) return { a: K[K.length - 1].a, b: K[K.length - 1].a };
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
  const o = Math.min(1, Math.max(0, h00 * K[lo].a + h10 * h * track.ma[lo] + h01 * K[hi].a + h11 * h * track.ma[hi]));
  return { a: o, b: o };
}

/** How visible the bars are at `t` (0 outside every active run's window; fades in / out at its ends). */
export function barsAlphaAt(track: BarsTrack, t: number): number {
  const W = track.windows;
  let lo = 0;
  let hi = W.length - 1;
  let at = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (W[m].t0 <= t) {
      at = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  if (at < 0) return 0;
  const w = W[at];
  if (t >= w.t1) return 0;
  const fin = w.fin > 1e-6 ? smoother((t - w.t0) / w.fin) : 1;
  const fout = w.fout > 1e-6 ? smoother((w.t1 - t) / w.fout) : 1;
  return Math.min(fin, fout);
}

/** The word times on a screen (the screen start when it has none). */
function barsWordTimes(L: BarsLine): number[] {
  const ws = L.wordStarts.filter((x) => Number.isFinite(x)).map((x) => Math.max(L.start, x));
  if (!ws.length || ws[0] > L.start + 1e-6) ws.unshift(L.start);
  return ws;
}

/** A screen's text extent along the bars' axis: round ALL of its words' boxes (null when it has none). */
function barsExtent(boxes: readonly BarsBox[], dir: BarsDir): { lo: number; hi: number } | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const bx of boxes) {
    lo = Math.min(lo, dir === 'vertical' ? bx.x0 : bx.y0);
    hi = Math.max(hi, dir === 'vertical' ? bx.x1 : bx.y1);
  }
  return Number.isFinite(lo) && Number.isFinite(hi) && hi >= lo ? { lo, hi } : null;
}

const smoother = (x: number) => {
  const q = clamp01(x);
  return q * q * q * (q * (q * 6 - 15) + 10);
};

/** The gap left between a bar and text of extent `ext`, px: Space round the text + at least BARS_MIN_GAP of its ink height. */
export function barsTextGap(ext: { lo: number; hi: number }, space: number, W: number, H: number): number {
  const u = Math.min(W, H);
  return (space / 100) * u + Math.max(BARS_MIN_GAP * (ext.hi - ext.lo), 0.008 * u);
}

/**
 * The text extent the bars close onto at `t`: screen si's text, grown to cover the next screen's text
 * over the BARS_BOX_GLIDE before it and shrinking from covering the previous screen's over the glide
 * after it, so it always covers whatever text is on screen (never a jump, never into the letters).
 */
function barsRefExtent(lines: readonly BarsLine[], boxesOf: (i: number) => readonly BarsBox[], si: number, t: number, dir: BarsDir, axis: number): { lo: number; hi: number } {
  const ext = (i: number) => barsExtent(boxesOf(i), dir);
  const cur = ext(si) ?? { lo: axis / 2, hi: axis / 2 };
  const L = lines[si];
  const next = lines[si + 1];
  const dur = Math.max(0.02, (next ? next.start : Math.max(L.end, L.start + 0.3)) - L.start);
  const glide = Math.min(BARS_BOX_GLIDE, dur * 0.5);
  let lo = cur.lo;
  let hi = cur.hi;
  if (si > 0 && t - L.start < glide) {
    const p = ext(si - 1);
    if (p) {
      const q = smoother((t - L.start) / glide);
      lo = Math.min(cur.lo, p.lo) + (cur.lo - Math.min(cur.lo, p.lo)) * q;
      hi = Math.max(cur.hi, p.hi) + (cur.hi - Math.max(cur.hi, p.hi)) * q;
    }
  }
  if (next && next.start - t < glide) {
    const n = ext(si + 1);
    if (n) {
      const q = smoother(1 - (next.start - t) / glide);
      lo = Math.min(lo, cur.lo + (Math.min(cur.lo, n.lo) - cur.lo) * q);
      hi = Math.max(hi, cur.hi + (Math.max(cur.hi, n.hi) - cur.hi) * q);
    }
  }
  return { lo, hi };
}

/**
 * Where the bars are at `t`: `lines` = every screen of the video in order, `boxesOf(i)` = screen i's
 * text ink boxes (one per typed word; frame px). Null when nothing is drawn (before the first screen,
 * between active runs, fully faded / out). Both bars mirrored about the text's centre (v4 notes above).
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
  const alpha = barsAlphaAt(track, t);
  if (alpha <= 0.002) return null;
  const o = barsOpenAt(track, t).a;
  if (o >= 0.9995) return null;
  const axis = bs.dir === 'vertical' ? W : H;
  const ext = barsRefExtent(lines, boxesOf, si, t, bs.dir, axis);
  const c = (ext.lo + ext.hi) / 2;
  // closed: the text's half extent + the gap; open: + the travel that takes both bars past the edges
  const inner = (ext.hi - ext.lo) / 2 + barsTextGap(ext, bs.space, W, H);
  const travel = Math.max(2, Math.max(c - inner, axis - c - inner) + 2);
  const half = inner + o * travel;
  return { a: c - half, b: c + half, alpha: Math.min(1, alpha) };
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
  { group: 'bars', field: 'seed', label: 'Bars random variation', t: 'slider', ...rng(BR.seed), adv: true },
  // 2026-12-29: the bar colour shows with 'Invert colours' on too (the bars are solid in it, the text
  // inside them takes the screen's background colour)
  { group: 'bars', field: 'colors', label: 'Bar colour', t: 'seg', options: COLOUR_OPTS },
  { group: 'bars', field: 'color', label: 'Custom colour', t: 'color', when: (fx) => fx.bars.colors !== 'match' },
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
