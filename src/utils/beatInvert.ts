/**
 * Instrumental beat invert (2026-12-30, the user: "for the smart beat invert ... when on instrumental
 * part it has the music symbol or the three dots ... symbol and add 12+ best symbols ... for all styles
 * that has invert ... mark down all the beats for when instrumental part it inverts on beat and matches
 * the videos beat ... make sure I can change the size and add different instrumental auto invert
 * different animation like fade in or word type etc").
 *
 * One shared nested setting on every style that inverts: `style.beatInvert` (one Firestore key).
 * While lyrics are being sung the style inverts the way it always has; in every instrumental gap
 * (before the first line, between sung lines, after the last line) the colours flip on the beat of the
 * song and a centred symbol (music notes, three dots, ... 18 vector glyphs) enters with a picked
 * animation. Pure timeline helpers + canvas painters; no React, no DOM.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { SMART_BEAT_OFFSET_MS, SMART_SUNG_TAIL, fallbackBeatGrid, smartBeatFlips, sungWindows } from './smartInvert';

export type InstrAnim = 'fade' | 'type' | 'pop' | 'zoom' | 'slide' | 'flip' | 'bounce' | 'blink' | 'none';
export const INSTR_ANIMS: ReadonlyArray<readonly [InstrAnim, string]> = [
  ['fade', 'Fade in'],
  ['type', 'Word type'],
  ['pop', 'Pop'],
  ['zoom', 'Zoom in'],
  ['slide', 'Slide up'],
  ['flip', 'Flip in'],
  ['bounce', 'Bounce'],
  ['blink', 'Blink'],
  ['none', 'Instant'],
];
export const INSTR_BEATS_EVERY: readonly number[] = [1, 2, 4];
export const BEAT_INVERT_MIN_GAP = 0.3;
export const BEAT_INVERT_MAX_GAP = 5;
/**
 * Size 100 = the symbol's box is 26 % of the unit tall (its ink is ~0.71 of that, so ~187 px on a 720p
 * frame when the unit is the frame). Styles with their own text pass `gapSymbolEmUnit(em)` as the unit,
 * so size 100 % is exactly one lyric em tall and the default 130 % is 1.3x the style's own lyric text.
 */
export const INSTR_SYMBOL_SIZE_BASE = 0.26;
export const INSTR_SYMBOL_SIZE_MIN = 20;
export const INSTR_SYMBOL_SIZE_MAX = 400;

/** Flip colours with the lyrics: never, on every line, or on every word. */
export type LyricMode = 'off' | 'line' | 'word';

export interface BeatInvertSettings {
  /** Legacy v1 flag (true when either the symbol or the beat invert is on). */
  enabled: boolean;
  /** Auto beat invert: flip the colours on the song's beats in the instrumental gaps. */
  beatOn: boolean;
  /** Instrumental symbol: show the centred symbol in the gaps (separate from the beat invert). */
  symOn: boolean;
  /** Flip colours on the lyrics too: every line or every word. */
  lyricMode: LyricMode;
  /** Symbol id (INSTR_SYMBOLS). */
  symbol: string;
  /** Symbol size, % (20..400). */
  size: number;
  /** Entrance animation. */
  anim: InstrAnim;
  /** Entrance animation time, s. */
  animSec: number;
  /** Beat pulse: how much the symbol bumps on every beat, % (0..100). */
  pulse: number;
  /** Flip on every Nth beat (1, 2, 4). */
  every: number;
  /** Shift every beat, ms (-100..100). */
  offsetMs: number;
  /** Shortest pause between sung stretches that counts as an instrumental gap, s. */
  minGap: number;
  v: number;
}
export const BEAT_INVERT_VERSION = 2;
export const BEAT_INVERT_DEFAULTS: BeatInvertSettings = {
  enabled: true,
  beatOn: true,
  symOn: true,
  lyricMode: 'off',
  symbol: 'notes',
  size: 130,
  anim: 'pop',
  animSec: 0.35,
  pulse: 45,
  every: 1,
  offsetMs: 0,
  minGap: 0.45,
  v: BEAT_INVERT_VERSION,
};

/** The 18 selectable symbols (drawn as vector paths by drawInstrSymbol; `glyphs` = pieces a Word type reveals one by one). */
export const INSTR_SYMBOLS: ReadonlyArray<{ id: string; label: string; glyphs: number }> = [
  { id: 'notes', label: 'Music notes ♪♪♪', glyphs: 3 },
  { id: 'note', label: 'Single note ♪', glyphs: 1 },
  { id: 'beamed', label: 'Beamed notes ♫', glyphs: 1 },
  { id: 'dots', label: 'Three dots ...', glyphs: 3 },
  { id: 'wave', label: 'Waveform', glyphs: 7 },
  { id: 'sparkle', label: 'Sparkles ✦', glyphs: 2 },
  { id: 'star', label: 'Star ★', glyphs: 1 },
  { id: 'heart', label: 'Heart ♥', glyphs: 1 },
  { id: 'infinity', label: 'Infinity ∞', glyphs: 1 },
  { id: 'play', label: 'Play ▸', glyphs: 1 },
  { id: 'disc', label: 'Vinyl disc', glyphs: 1 },
  { id: 'ring', label: 'Rings ◎', glyphs: 1 },
  { id: 'moon', label: 'Moon ☾', glyphs: 1 },
  { id: 'bolt', label: 'Lightning ⚡', glyphs: 1 },
  { id: 'asterisk', label: 'Asterisk ✳', glyphs: 1 },
  { id: 'diamond', label: 'Diamond ◆', glyphs: 1 },
  { id: 'plus', label: 'Plus ✚', glyphs: 1 },
  { id: 'arrow', label: 'Arrow ➤', glyphs: 1 },
];
const SYMBOL_IDS = new Set(INSTR_SYMBOLS.map((x) => x.id));
const ANIM_IDS = new Set(INSTR_ANIMS.map((x) => x[0]));

function num(v: unknown, min: number, max: number, d: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return d;
  return Math.min(max, Math.max(min, n));
}
function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}

/** The style's resolved instrumental beat-invert settings (missing keys = BEAT_INVERT_DEFAULTS). */
export function beatInvertSettings(style: Pick<LyricStyleConfig, 'beatInvert'> | null | undefined): BeatInvertSettings {
  const r = (style && typeof style.beatInvert === 'object' && style.beatInvert ? style.beatInvert : {}) as Record<string, unknown>;
  const D = BEAT_INVERT_DEFAULTS;
  const ev = Math.round(Number(r.every));
  const vRaw = Number(r.v);
  const legacy = !(vRaw >= 2);
  // v1 had one switch (`enabled`) that flipped on the beat AND showed the symbol; v2 splits them.
  const beatOn = legacy ? bool(r.enabled, D.beatOn) : bool(r.beatOn, bool(r.enabled, D.beatOn));
  const symOn = legacy ? (beatOn ? bool(r.symOn, D.symOn) : false) : bool(r.symOn, D.symOn);
  const lm = r.lyricMode;
  return {
    enabled: beatOn || symOn,
    beatOn,
    symOn,
    lyricMode: lm === 'line' || lm === 'word' ? lm : 'off',
    symbol: typeof r.symbol === 'string' && SYMBOL_IDS.has(r.symbol) ? r.symbol : D.symbol,
    size: Math.round(num(r.size, INSTR_SYMBOL_SIZE_MIN, INSTR_SYMBOL_SIZE_MAX, D.size)),
    anim: typeof r.anim === 'string' && ANIM_IDS.has(r.anim as InstrAnim) ? (r.anim as InstrAnim) : D.anim,
    animSec: Math.round(num(r.animSec, 0.05, 2, D.animSec) * 100) / 100,
    pulse: Math.round(num(r.pulse, 0, 100, D.pulse)),
    every: INSTR_BEATS_EVERY.includes(ev) ? ev : D.every,
    offsetMs: Math.round(num(r.offsetMs, -SMART_BEAT_OFFSET_MS, SMART_BEAT_OFFSET_MS, D.offsetMs)),
    minGap: Math.round(num(r.minGap, BEAT_INVERT_MIN_GAP, BEAT_INVERT_MAX_GAP, D.minGap) * 100) / 100,
    v: BEAT_INVERT_VERSION,
  };
}

// ---- lyric flips (every line / every word) --------------------------------------------------------------

const lyricCache: Array<{ key: string; times: number[] }> = [];
const LYRIC_CACHE_MAX = 8;

/**
 * The times the colours flip when following the lyrics: the start of every line (`line`) or the start
 * of every word (`word`), sorted and deduplicated (flips closer than 1/30 s count as one).
 */
export function lyricFlipTimes(lines: LyricLine[], mode: LyricMode): number[] {
  if (mode === 'off') return [];
  const arr = (Array.isArray(lines) ? lines : []).filter((l) => l && Number.isFinite(l.start));
  const key = `${mode}/${arr.length}/${arr.length ? arr[0].start : 0}/${arr.length ? arr[arr.length - 1].start : 0}/${arr.reduce((n, l) => n + 1 + (Array.isArray(l.words) ? l.words.length : 0), 0)}`;
  const hit = lyricCache.find((c) => c.key === key);
  if (hit) return hit.times;
  const raw: number[] = [];
  for (const l of arr) {
    if (mode === 'line') {
      raw.push(l.start);
    } else {
      const ws = Array.isArray(l.words) ? l.words.filter((w) => w && Number.isFinite(w.start)) : [];
      if (!ws.length) raw.push(l.start);
      for (const w of ws) raw.push(w.start);
    }
  }
  raw.sort((a, b) => a - b);
  const times: number[] = [];
  for (const t of raw) {
    if (!Number.isFinite(t)) continue;
    if (!times.length || t - times[times.length - 1] > 1 / 30) times.push(t);
  }
  lyricCache.unshift({ key, times });
  if (lyricCache.length > LYRIC_CACHE_MAX) lyricCache.pop();
  return times;
}

export interface LyricFlipState {
  /** Colour inverted at t (odd number of lyric flips at or before t). */
  parity: boolean;
  /** Number of flips at or before t. */
  count: number;
  /** Last flip at or before t (0 before the first one). */
  last: number;
  times: number[];
}

/** The lyric flip state at time t (parity = odd number of flips at or before t). */
export function lyricFlipAt(times: readonly number[], t: number): LyricFlipState {
  const arr = times as number[];
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= t + 1e-9) lo = mid + 1;
    else hi = mid;
  }
  return { parity: lo % 2 === 1, count: lo, last: lo > 0 ? arr[lo - 1] : 0, times: arr };
}

/** Convenience: lyric flip state at t for a style's `lyricMode` (null when the mode is 'off'). */
export function styleLyricFlipAt(
  style: Pick<LyricStyleConfig, 'beatInvert'> | null | undefined,
  lines: LyricLine[],
  t: number
): LyricFlipState | null {
  const s = beatInvertSettings(style);
  if (s.lyricMode === 'off') return null;
  return lyricFlipAt(lyricFlipTimes(lines, s.lyricMode), t);
}

/** Styles that have an auto invert (their gaps flip on the beat with the symbol). */
export const BEAT_INVERT_STYLES: readonly string[] = ['kinetic-flip', 'editorial', 'riri-v4', 'boxed-narrow', 'natlusmd-v1', 'evxlyrics-v1', 'evxlyrics-v2', 'ilham-v5', 'sir-erok-v2', 'ezret-v1', 'ourplaylist-v2'];
export function styleHasBeatInvert(style: Pick<LyricStyleConfig, 'animationStyle'> | null | undefined): boolean {
  return Boolean(style && BEAT_INVERT_STYLES.includes(String(style.animationStyle || 'kinetic-flip')));
}

// ---- gaps + beat flips ----------------------------------------------------------------------------------

/** The sung end of a line: its last word's sung end (or the line's own end). */
export function lineSungEnd(l: LyricLine): number {
  const end = Number.isFinite(l?.end) ? l.end : l?.start ?? 0;
  let e = end;
  const ws = Array.isArray(l?.words) ? l.words : [];
  for (const w of ws) {
    const se = Number.isFinite((w as { sungEnd?: number }).sungEnd) ? ((w as { sungEnd?: number }).sungEnd as number) : w?.end;
    if (Number.isFinite(se)) e = Math.max(e, se as number);
  }
  return e;
}

export interface InstrGap {
  /** Gap start, s (inclusive). */
  start: number;
  /** Gap end, s (exclusive). */
  end: number;
  /** 0 = intro, then each gap in order. */
  index: number;
  /** Beat flip times inside the gap (sorted). */
  flips: number[];
}

export interface InstrGapState {
  gap: InstrGap;
  /** Colour inverted at t (odd number of flips so far). */
  parity: boolean;
  /** Last beat flip at or before t (gap.start before the first beat). */
  lastFlip: number;
  /** Beat index inside the gap (-1 before the first beat). */
  beatIndex: number;
  /** The flips used for parity (gap-local, or the style's whole flip list when given). */
  flips: number[];
}

export interface InstrGapOpts {
  every?: number;
  offsetMs?: number;
  minGap?: number;
  /** Compute the beat flips (default: the style's `beatOn`). */
  beatOn?: boolean;
  /** The style's own word-step flips (a beat next to one is dropped), like smartBeatFlips. */
  stepFlips?: number[];
  /** The style's whole flip list: parity and lastFlip are then read from it (ourplaylist v2). */
  allFlips?: number[];
}

function linesKey(lines: LyricLine[]): string {
  let s = `${lines.length}`;
  for (const l of lines) s += `|${l?.start}:${Math.round(lineSungEnd(l) * 1000)}`;
  return s;
}
function beatsKey(b: readonly number[] | null | undefined): string {
  if (!b || !b.length) return 'grid';
  return `${b.length}:${b[0]}:${b[b.length >> 1]}:${b[b.length - 1]}`;
}

const gapCache: Array<{ key: string; plan: InstrGap[] }> = [];
const GAP_CACHE_MAX = 8;

/**
 * The instrumental gaps of a song (before the first line, between sung stretches at least `minGap`
 * apart, after the last line) with the beats inside each gap (every Nth beat, shifted by offsetMs).
 * A beat exactly on the gap's first frame is skipped so a gap starts on the style's normal colour.
 */
export function instrGapPlan(
  lines: LyricLine[],
  durationSec: number,
  s: BeatInvertSettings,
  beats: readonly number[] | null | undefined,
  opts: InstrGapOpts = {}
): InstrGap[] {
  const arr = Array.isArray(lines) ? lines : [];
  const every = opts.every ?? s.every;
  const offsetMs = opts.offsetMs ?? s.offsetMs;
  const minGap = opts.minGap ?? s.minGap;
  const beatOn = opts.beatOn ?? s.beatOn;
  const key = [linesKey(arr), Math.round((Number.isFinite(durationSec) ? durationSec : 0) * 10), every, offsetMs, minGap, beatOn ? 1 : 0, beatsKey(beats), (opts.stepFlips ?? []).length, opts.allFlips ? opts.allFlips.length : -1].join('/');
  const hit = gapCache.find((c) => c.key === key);
  if (hit) return hit.plan;
  const windows = sungWindows(
    arr.filter((l) => l && Number.isFinite(l.start)).map((l) => ({ start: l.start, sungEnd: lineSungEnd(l) })),
    SMART_SUNG_TAIL,
    minGap
  );
  const lastEnd = windows.length ? windows[windows.length - 1][1] : 0;
  const dur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : lastEnd + 10;
  const gaps: InstrGap[] = [];
  let prev = 0;
  for (const [a, b] of windows) {
    if (a - prev >= minGap) gaps.push({ start: prev, end: a, index: gaps.length, flips: [] });
    prev = Math.max(prev, b);
  }
  if (dur - prev >= minGap) gaps.push({ start: prev, end: dur, index: gaps.length, flips: [] });
  if (!gaps.length) {
    pushGap(key, gaps);
    return gaps;
  }
  if (!beatOn) {
    // Auto beat invert is off: the gaps keep the style's own colour, only the symbol is shown.
    pushGap(key, gaps);
    return gaps;
  }
  const all = smartBeatFlips(windows, {
    beats: beats ? [...beats] : null,
    durationSec: dur,
    offsetMs,
    every,
    stepFlips: opts.stepFlips ?? [],
    minGap: 0.09,
  });
  for (const f of all) {
    for (const g of gaps) {
      if (f > g.start + 0.03 && f < g.end - 1e-6) {
        g.flips.push(f);
        break;
      }
    }
  }
  pushGap(key, gaps);
  return gaps;
}
function pushGap(key: string, plan: InstrGap[]): void {
  gapCache.unshift({ key, plan });
  if (gapCache.length > GAP_CACHE_MAX) gapCache.pop();
}

/** The gap state at lyric time t (null when a lyric is playing or outside every gap). */
export function instrGapAt(plan: InstrGap[], t: number, allFlips?: readonly number[]): InstrGapState | null {
  for (const g of plan) {
    if (t >= g.start && t < g.end) {
      return allFlips ? gapStateFromFlips(g, allFlips, t) : gapStateFromFlips(g, g.flips, t);
    }
  }
  return null;
}

/**
 * The gap state read from a style's own (sorted) flip list: parity = odd number of flips at or
 * before t, lastFlip/beatIndex = the last flip inside the gap (the gap's start before the first one).
 */
export function gapStateFromFlips(gap: InstrGap, flipsSorted: readonly number[], t: number): InstrGapState {
  const flips = flipsSorted as number[];
  let lo = 0;
  let hi = flips.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (flips[mid] <= t + 1e-9) lo = mid + 1;
    else hi = mid;
  }
  const last = lo - 1;
  // a flip before the gap (the last lyric step) is not a beat of this gap: the entrance clock
  // starts at the gap's first frame instead
  const inGap = last >= 0 && flips[last] >= gap.start - 1e-9;
  return {
    gap,
    parity: lo % 2 === 1,
    lastFlip: inGap ? flips[last] : gap.start,
    beatIndex: inGap ? last : -1,
    flips,
  };
}

/** Beat flips inside [from, to) for a style that keeps its own flip list (natlus / evx / ilham v5 gaps). */
export function gapBeatFlipsIn(from: number, to: number, beats: readonly number[] | null | undefined, every: number, offsetMs: number): number[] {
  const off = Math.max(-SMART_BEAT_OFFSET_MS, Math.min(SMART_BEAT_OFFSET_MS, offsetMs || 0)) / 1000;
  const grid = beats && beats.length ? beats : fallbackBeatGrid(to + 1);
  const n = INSTR_BEATS_EVERY.includes(Math.round(every)) ? Math.round(every) : 1;
  const out: number[] = [];
  for (let i = 0; i < grid.length; i++) {
    if (i % n !== 0) continue;
    const t = grid[i] + off;
    if (t > from + 0.03 && t < to - 1e-6) out.push(t);
  }
  return out;
}

/** Convenience: the gap state at t for a style (cached gap plan, settings read from the style). */
export function styleGapStateAt(
  style: LyricStyleConfig | null | undefined,
  lines: LyricLine[],
  durationSec: number,
  t: number,
  beats: readonly number[] | null | undefined,
  opts: InstrGapOpts = {}
): InstrGapState | null {
  const s = beatInvertSettings(style);
  if (!s.beatOn && !s.symOn) return null;
  const plan = instrGapPlan(lines, durationSec, s, beats, opts);
  return instrGapAt(plan, t, opts.allFlips);
}

// ---- entrance animation ---------------------------------------------------------------------------------

export interface InstrPose {
  alpha: number;
  scale: number;
  /** Horizontal shift, fraction of the symbol's px size. */
  dx: number;
  /** Vertical shift, fraction of the symbol's px size (positive = down). */
  dy: number;
  /** Rotation, rad. */
  rot: number;
  /** Horizontal scale multiplier (flip in). */
  flipX: number;
  /** 0..1 glyph reveal (Word type). */
  reveal: number;
}
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const easeOut = (x: number) => 1 - (1 - clamp01(x)) ** 3;

/** Entrance pose of a symbol that has been on screen `dt` seconds (animation time `dur`). */
export function instrEntrance(anim: InstrAnim, dt: number, dur: number): InstrPose {
  const d = Math.max(0.02, dur);
  const x = clamp01(dt / d);
  const e = easeOut(x);
  const base: InstrPose = { alpha: 1, scale: 1, dx: 0, dy: 0, rot: 0, flipX: 1, reveal: 1 };
  switch (anim) {
    case 'fade':
      return { ...base, alpha: e };
    case 'type':
      return { ...base, alpha: dt <= 0 ? 0 : 1, reveal: x, scale: 0.92 + 0.08 * e };
    case 'pop': {
      const c1 = 1.4;
      const c3 = c1 + 1;
      const back = 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
      return { ...base, alpha: clamp01(x * 4), scale: 0.45 + 0.55 * back };
    }
    case 'zoom':
      return { ...base, alpha: e, scale: 0.15 + 0.85 * e };
    case 'slide':
      return { ...base, alpha: e, dy: (1 - e) * 0.75, dx: 0, scale: 0.96 + 0.04 * e };
    case 'flip':
      return { ...base, alpha: clamp01(x * 5), flipX: Math.max(0.02, Math.cos((1 - e) * Math.PI * 0.5)) };
    case 'bounce': {
      const s = x >= 1 ? 1 : 1 - (1 - x) * Math.abs(Math.cos(x * Math.PI * 2.5)) * 0.6;
      return { ...base, alpha: clamp01(x * 5), scale: Math.max(0.05, s), dy: x >= 1 ? 0 : -Math.abs(Math.sin(x * Math.PI * 2.5)) * (1 - x) * 0.25 };
    }
    case 'blink': {
      const step = d / 5;
      return { ...base, alpha: x >= 1 ? 1 : Math.floor(dt / step) % 2 === 0 ? 1 : 0.12 };
    }
    default:
      return base;
  }
}
/** Animations that replay on every beat (their clock is the time since the last flip). */
export const INSTR_BEAT_ANIMS: readonly InstrAnim[] = ['pop', 'bounce', 'flip', 'zoom', 'blink'];

// ---- symbol painters ------------------------------------------------------------------------------------
type C = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function rrect(c: C, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + rr, y);
  c.lineTo(x + w - rr, y);
  c.quadraticCurveTo(x + w, y, x + w, y + rr);
  c.lineTo(x + w, y + h - rr);
  c.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  c.lineTo(x + rr, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - rr);
  c.lineTo(x, y + rr);
  c.quadraticCurveTo(x, y, x + rr, y);
  c.closePath();
}

function paintNote(c: C, x: number, k: number): void {
  c.save();
  c.translate(x, 0);
  c.scale(k, k);
  c.beginPath();
  c.ellipse(-0.06, 0.31, 0.15, 0.11, -0.35, 0, Math.PI * 2);
  c.fill();
  c.beginPath();
  c.moveTo(0.06, 0.29);
  c.lineTo(0.06, -0.46);
  c.lineTo(0.115, -0.46);
  c.lineTo(0.115, 0.29);
  c.closePath();
  c.fill();
  // flag
  c.beginPath();
  c.moveTo(0.1, -0.46);
  c.bezierCurveTo(0.27, -0.38, 0.36, -0.2, 0.31, 0.04);
  c.bezierCurveTo(0.3, -0.15, 0.24, -0.27, 0.1, -0.32);
  c.closePath();
  c.fill();
  c.restore();
}

function fourPoint(c: C, cx: number, cy: number, r: number, inner = 0.26): void {
  c.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * inner;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    if (i === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  }
  c.closePath();
  c.fill();
}

/** Draws one symbol centred on (0, 0) in a unit box (height ≈ 1) with the current fillStyle / strokeStyle. */
function paintSymbol(c: C, id: string, reveal: number): void {
  c.fillStyle = c.fillStyle;
  c.lineJoin = 'round';
  c.lineCap = 'round';
  const glyph = (n: number) => Math.max(1, Math.ceil(clamp01(reveal) * n - 1e-9));
  switch (id) {
    case 'notes': {
      const n = glyph(3);
      for (let i = 0; i < n; i++) paintNote(c, -0.47 + i * 0.4, 0.8);
      return;
    }
    case 'note':
      paintNote(c, 0.04, 0.98);
      return;
    case 'beamed': {
      c.beginPath();
      c.ellipse(-0.26, 0.3, 0.14, 0.105, -0.35, 0, Math.PI * 2);
      c.fill();
      c.beginPath();
      c.ellipse(0.16, 0.24, 0.14, 0.105, -0.35, 0, Math.PI * 2);
      c.fill();
      c.beginPath();
      c.moveTo(-0.17, 0.28);
      c.lineTo(-0.17, -0.4);
      c.lineTo(-0.11, -0.4);
      c.lineTo(-0.11, 0.28);
      c.closePath();
      c.fill();
      c.beginPath();
      c.moveTo(0.25, 0.22);
      c.lineTo(0.25, -0.46);
      c.lineTo(0.31, -0.46);
      c.lineTo(0.31, 0.22);
      c.closePath();
      c.fill();
      c.beginPath();
      c.moveTo(-0.17, -0.4);
      c.lineTo(0.31, -0.46);
      c.lineTo(0.31, -0.3);
      c.lineTo(-0.17, -0.24);
      c.closePath();
      c.fill();
      return;
    }
    case 'dots': {
      const n = glyph(3);
      for (let i = 0; i < n; i++) {
        c.beginPath();
        c.arc(-0.3 + i * 0.3, 0.12, 0.105, 0, Math.PI * 2);
        c.fill();
      }
      return;
    }
    case 'wave': {
      const hs = [0.36, 0.72, 0.48, 1, 0.62, 0.84, 0.32];
      const n = glyph(7);
      for (let i = 0; i < n; i++) {
        const h = hs[i] * 0.92;
        rrect(c, (i - 3) * 0.15 - 0.045, -h / 2, 0.09, h, 0.045);
        c.fill();
      }
      return;
    }
    case 'sparkle': {
      fourPoint(c, -0.08, 0.08, 0.46);
      if (glyph(2) > 1) fourPoint(c, 0.3, -0.3, 0.2);
      return;
    }
    case 'star': {
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        const rr = i % 2 === 0 ? 0.47 : 0.19;
        const x = Math.cos(a) * rr;
        const y = Math.sin(a) * rr;
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.closePath();
      c.fill();
      return;
    }
    case 'heart': {
      c.beginPath();
      c.moveTo(0, 0.42);
      c.bezierCurveTo(-0.62, 0.04, -0.42, -0.46, 0, -0.18);
      c.bezierCurveTo(0.42, -0.46, 0.62, 0.04, 0, 0.42);
      c.closePath();
      c.fill();
      return;
    }
    case 'infinity': {
      c.lineWidth = 0.1;
      c.beginPath();
      for (let i = 0; i <= 64; i++) {
        const t = (i / 64) * Math.PI * 2;
        const d = 1 + Math.sin(t) * Math.sin(t);
        const x = (0.56 * Math.cos(t)) / d;
        const y = (0.86 * Math.sin(t) * Math.cos(t)) / d;
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.closePath();
      c.stroke();
      return;
    }
    case 'play': {
      c.lineWidth = 0.1;
      c.beginPath();
      c.moveTo(-0.24, -0.34);
      c.lineTo(0.36, 0);
      c.lineTo(-0.24, 0.34);
      c.closePath();
      c.fill();
      c.stroke();
      return;
    }
    case 'disc': {
      c.beginPath();
      c.arc(0, 0, 0.46, 0, Math.PI * 2);
      c.arc(0, 0, 0.31, 0, Math.PI * 2, true);
      c.fill('evenodd');
      c.beginPath();
      c.arc(0, 0, 0.13, 0, Math.PI * 2);
      c.fill();
      return;
    }
    case 'ring': {
      c.lineWidth = 0.09;
      c.beginPath();
      c.arc(0, 0, 0.4, 0, Math.PI * 2);
      c.stroke();
      c.lineWidth = 0.08;
      c.beginPath();
      c.arc(0, 0, 0.17, 0, Math.PI * 2);
      c.stroke();
      return;
    }
    case 'moon': {
      c.beginPath();
      c.arc(0, 0, 0.45, 0, Math.PI * 2);
      c.arc(0.2, -0.06, 0.37, 0, Math.PI * 2, true);
      c.fill('evenodd');
      return;
    }
    case 'bolt': {
      c.beginPath();
      const pts: Array<[number, number]> = [
        [0.14, -0.48],
        [-0.3, 0.07],
        [-0.04, 0.07],
        [-0.14, 0.48],
        [0.3, -0.08],
        [0.04, -0.08],
        [0.18, -0.48],
      ];
      pts.forEach(([x, y], i) => (i === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
      c.closePath();
      c.fill();
      return;
    }
    case 'asterisk': {
      c.lineWidth = 0.11;
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI) / 3 + Math.PI / 2;
        c.beginPath();
        c.moveTo(-Math.cos(a) * 0.42, -Math.sin(a) * 0.42);
        c.lineTo(Math.cos(a) * 0.42, Math.sin(a) * 0.42);
        c.stroke();
      }
      return;
    }
    case 'diamond': {
      c.beginPath();
      c.moveTo(0, -0.46);
      c.lineTo(0.36, 0);
      c.lineTo(0, 0.46);
      c.lineTo(-0.36, 0);
      c.closePath();
      c.fill();
      return;
    }
    case 'plus': {
      rrect(c, -0.09, -0.42, 0.18, 0.84, 0.06);
      c.fill();
      rrect(c, -0.42, -0.09, 0.84, 0.18, 0.06);
      c.fill();
      return;
    }
    case 'arrow': {
      c.beginPath();
      const pts: Array<[number, number]> = [
        [-0.42, -0.1],
        [0.05, -0.1],
        [0.05, -0.32],
        [0.44, 0],
        [0.05, 0.32],
        [0.05, 0.1],
        [-0.42, 0.1],
      ];
      pts.forEach(([x, y], i) => (i === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
      c.closePath();
      c.fill();
      return;
    }
    default: {
      // fallback: music notes
      for (let i = 0; i < glyph(3); i++) paintNote(c, -0.47 + i * 0.4, 0.8);
    }
  }
}

/** Draws a symbol centred on (cx, cy) at `px` height with an entrance pose. */
export function drawInstrSymbol(ctx: C, symbol: string, cx: number, cy: number, px: number, color: string, pose: InstrPose): void {
  if (px < 1 || pose.alpha <= 0.003) return;
  const sx = Math.max(0.001, px * pose.scale * pose.flipX);
  const sy = Math.max(0.001, px * pose.scale);
  ctx.save();
  ctx.globalAlpha *= Math.max(0, Math.min(1, pose.alpha));
  ctx.translate(cx + pose.dx * px, cy + pose.dy * px);
  if (pose.rot) ctx.rotate(pose.rot);
  ctx.scale(sx, sy);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  paintSymbol(ctx, symbol, pose.reveal);
  ctx.restore();
}

/**
 * Draws the gap symbol for a gap state at time t (the entrance runs from the gap start, or from the
 * last beat for beat-driven animations; the beat pulse bumps it on every flip). Nothing when the
 * symbol is switched off.
 */
export function drawGapSymbol(ctx: C, cx: number, cy: number, unit: number, gs: InstrGapState, t: number, s: BeatInvertSettings, color: string): void {
  if (!s.symOn) return;
  const px = unit * INSTR_SYMBOL_SIZE_BASE * (s.size / 100);
  const age = Math.max(0, t - gs.gap.start);
  const beatAge = Math.max(0, t - gs.lastFlip);
  const entAge = INSTR_BEAT_ANIMS.includes(s.anim) && gs.beatIndex >= 0 ? beatAge : age;
  const e = instrEntrance(s.anim, entAge, s.animSec);
  const bump = 1 + (s.pulse / 100) * 0.22 * Math.exp(-beatAge * 7);
  drawInstrSymbol(ctx, s.symbol, cx, cy, px, color, { ...e, scale: e.scale * bump });
}

// ---- where each style puts its gap symbol (pure: style settings + frame size -> frame px) -------------

/** A gap symbol's centre (frame px) and size unit (the `unit` drawGapSymbol scales by). */
export interface GapSymbolPlace {
  cx: number;
  cy: number;
  unit: number;
}

/**
 * Size unit for a style whose lyric text is `emPx` px tall: at size 100 % the symbol's box is one
 * lyric em, so the size slider reads in lyric-letter heights (default 130 % = 1.3x the style's text).
 */
export function gapSymbolEmUnit(emPx: number): number {
  return Math.max(1, emPx) / INSTR_SYMBOL_SIZE_BASE;
}

/**
 * Classic canvas styles (Primo v2 kinetic-flip, editorial, riri v4, Narrow Box): every one centres its
 * text block on the frame's middle line at `verticalPosition` (22..78 % of the height), so the gap
 * symbol sits on that same line instead of the frame's centre when the text has been moved.
 * - editorial / riri v4: sized against the line font the engine uses (editorialFx / riri v4 rows).
 * - Narrow Box: the words fill a square box centred on (width / 2, verticalPosition) from the box's
 *   left edge; the style's own "..." indicator began on that edge on the middle line, so the symbol
 *   does too (its ink starts at the box's left edge), sized against the box's Narrow face (the
 *   0.22 x box "..." size it had).
 * - kinetic-flip (Primo v2): its screens are the giant punch words, so the symbol keeps the frame unit.
 */
export function classicGapSymbolPlace(
  animStyle: string,
  style: Pick<LyricStyleConfig, 'verticalPosition' | 'normalTextSize' | 'fontSize'>,
  width: number,
  height: number,
  sizePct = 130
): GapSymbolPlace {
  const vert = Number.isFinite(style.verticalPosition) ? (style.verticalPosition as number) : 50;
  const cy = height * (Math.max(22, Math.min(78, vert)) / 100);
  const normalSize = style.normalTextSize ?? style.fontSize ?? 110;
  const cx = width / 2;
  if (animStyle === 'boxed-narrow') {
    const boxFactor = 0.34 + Math.max(0, Math.min(1, (normalSize - 24) / 86)) * 0.22;
    const boxSize = Math.round(Math.min(width, height) * boxFactor);
    // the dot size the style's own "..." indicator used (0.22 of the box, at least 26 px)
    const em = Math.max(26, Math.round(boxSize * 0.22));
    // the "..." was fillText('...', width / 2 - boxSize / 2, verticalPosition) on a middle baseline: its
    // ink began at the box's left edge. Start the symbol's ink (the widest glyph is ~1.22 x its box) there.
    const px = em * (Math.max(INSTR_SYMBOL_SIZE_MIN, Math.min(INSTR_SYMBOL_SIZE_MAX, sizePct)) / 100);
    const boxLeft = Math.round(width / 2 - boxSize / 2);
    return { cx: boxLeft + 0.61 * px, cy, unit: gapSymbolEmUnit(em) };
  }
  if (animStyle === 'kinetic-flip') return { cx, cy, unit: Math.min(width, height) };
  const baseScaleRef = height > width ? width * 1.48 : Math.min(width * 0.85, height * 1.32);
  const em =
    animStyle === 'editorial' || animStyle === 'riri-v4'
      ? Math.max(22, Math.round((normalSize / 66) * Math.min(height * 0.152, width * 0.114)))
      : Math.max(22, Math.round((normalSize / 1080) * baseScaleRef));
  return { cx, cy, unit: gapSymbolEmUnit(em) };
}
