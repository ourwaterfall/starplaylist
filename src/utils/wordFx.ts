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

export const WORD_FX_VERSION = 2;

export type ExplodeFreq = 'every' | 'other' | 'everyN';
export type ExplodeWords = 'one' | 'all';
export type ExplodePattern = 'letters' | 'ring';
export type WordFxColors = 'match' | 'custom';
export type BarsDir = 'horizontal' | 'vertical';

export interface WordExplodeSettings {
  on: boolean;
  freq: ExplodeFreq;
  /** 'everyN': one line of every N normal lines explodes (1-6). */
  everyN: number;
  /** One random normal word of the line, or all of its normal words. */
  words: ExplodeWords;
  /** Letters fly to random spots, or the word bursts out on a ring (the reference). */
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
  pattern: 'letters',
  distance: 100,
  spin: 100,
  duration: 0.9,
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

/** `v1` = the save is from settings v1 (shards): its strength becomes the distance, its shard duration is dropped. */
export function sanitizeWordExplode(raw: unknown, v1 = false): WordExplodeSettings {
  const r = obj(raw);
  const D = WORD_EXPLODE_DEFAULTS;
  const R = WORD_EXPLODE_RANGES;
  return {
    on: typeof r.on === 'boolean' ? r.on : D.on,
    freq: pick(r.freq, ['every', 'other', 'everyN'] as const, D.freq),
    everyN: Math.round(num(r.everyN, R.everyN, D.everyN)),
    words: pick(r.words, ['one', 'all'] as const, D.words),
    pattern: v1 ? D.pattern : pick(r.pattern, ['letters', 'ring'] as const, D.pattern),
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
    explode: sanitizeWordExplode(r.explode, v1),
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

/** A normal line as the explode sees it: when it leaves the screen and its words. */
export interface ExplodeLine {
  /** When the line leaves the screen (its words explode from here), s. */
  end: number;
  words: string[];
}

export interface ExplodeHit {
  /** Index into the lines passed in. */
  line: number;
  /** Order among the normal lines (k). */
  k: number;
  word: number;
  /** Seconds since the line left. */
  age: number;
  /** Per-word seed (spots, turns). */
  seed: number;
}

/** Longest the letters live after their line leaves, s. */
export const explodeSpan = (ex: Pick<WordExplodeSettings, 'duration'>) => ex.duration + EXPLODE_STAGGER + 0.05;

/** Letters leave up to this much apart (a little organic stagger), s. */
export const EXPLODE_STAGGER = 0.05;

/** The words exploding at `t` (lines sorted by time). */
export function explodeHitsAt(lines: readonly ExplodeLine[], t: number, ex: WordExplodeSettings): ExplodeHit[] {
  if (!ex.on) return [];
  const span = explodeSpan(ex);
  const out: ExplodeHit[] = [];
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    if (!(L.end <= t) || t - L.end > span) continue;
    for (const w of explodeWordsFor(L.words, i, ex)) out.push({ line: i, k: i, word: w, age: t - L.end, seed: Math.floor(hash3(ex.seed, 7003 + i, w) * 1e9) });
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
  const delay = hash3(seed, 40 + i, 1) * EXPLODE_STAGGER;
  const life = Math.max(0.1, ex.duration);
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
  const life = Math.max(0.1, ex.duration * 0.6);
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
