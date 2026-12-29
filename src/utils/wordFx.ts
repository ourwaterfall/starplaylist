/**
 * Word explode + Vertical bars (2026-12-28), shared by Primo v2 (kinetic-flip) and ourplaylist v2.
 *
 * The user: "add word explode effect, a high quality on normal words every other line or once every
 * 1-6 lines, only normal words, and also vertical bars: it grows, starts at the top and bottom and
 * continuously gets smaller, like rain lyrics v1, speeding up when a word is typed, but better in
 * vertical bars and smoother; and remove symbols temporarily".
 *
 *  - WORD EXPLODE: when a picked lyric line leaves the screen, its normal words (or one of them)
 *    shatter into Voronoi shards cut from the real letters; the shards fly out from an impact point
 *    with drag, gravity, spin and a tumble, trail a short motion blur, throw a few sparks, glow and
 *    fade. Only normal words: big-word screens, symbols and finisher marks never explode.
 *    Frequency: every line, every other line, or once every N (1-6) lines (a random one of each block
 *    of N, seeded per video).
 *  - VERTICAL BARS: bars hang from the top edge and rise from the bottom edge; on every line they grow
 *    in, then keep shrinking back to the edges, faster for a moment each time a word is typed (a smooth
 *    rise-and-decay speed boost, never a jump), each bar easing to a new length on every word (the
 *    rain lyrics v1 invert bars, as bars). They retract in a long gap.
 *  - HIDE SYMBOLS while either effect is on (on by default; the symbol settings are kept, only hidden).
 *
 * Everything is a pure function of the video time, the lyrics and the settings (preview = export).
 * Settings: Primo v2 keeps them in `style.wordFx`, ourplaylist v2 in `style.ourplaylist2.wordFx`
 * (each style its own, saved per style); `v` is the settings version (wordFxSettings migrates).
 * Drawing: wordFxRender.ts.
 */
import { hash3 } from './textSpriteCache';

export const WORD_FX_VERSION = 1;

export type ExplodeFreq = 'every' | 'other' | 'everyN';
export type ExplodeWords = 'one' | 'all';
export type WordFxColors = 'match' | 'custom';
export type BarsFrom = 'both' | 'top' | 'bottom';

export interface WordExplodeSettings {
  on: boolean;
  freq: ExplodeFreq;
  /** 'everyN': one line of every N normal lines explodes (1-6). */
  everyN: number;
  /** One random normal word of the line, or all of its normal words. */
  words: ExplodeWords;
  /** How hard the shards fly out (%). */
  strength: number;
  /** Shards per word. */
  shards: number;
  /** How wide the shards scatter (%). */
  spread: number;
  /** Spin and tumble (%). */
  spin: number;
  /** Fall (%). */
  gravity: number;
  /** How long the shards live, s. */
  duration: number;
  /** Soft glow round the shards (%). */
  glow: number;
  /** Motion blur trail (%). */
  blur: number;
  /** Sparks thrown from the cracks (%). */
  sparks: number;
  colors: WordFxColors;
  color: string;
  /** Which lines / words / directions (0-99999; Shuffle). */
  seed: number;
}

export interface VBarsSettings {
  on: boolean;
  /** Bars across the frame. */
  count: number;
  /** Bar width, % of its slot. */
  width: number;
  /** Longest reach of a bar from its edge at the start of a line, % of the frame height. */
  length: number;
  /** Shortest a bar gets while a line holds, % of the frame height. */
  minLength: number;
  from: BarsFrom;
  colors: WordFxColors;
  color: string;
  opacity: number;
  /** How fast the bars keep getting smaller (%). */
  shrink: number;
  /** Speed-up on every typed word (%). */
  kick: number;
  /** How much each bar's length changes on every word (%). */
  vary: number;
  glow: number;
  /** Grow-in time at the start of a line, s. */
  growSec: number;
  seed: number;
}

export interface WordFxSettings {
  v: number;
  explode: WordExplodeSettings;
  bars: VBarsSettings;
  /** Hide the bottom / corner symbols while Word explode or Vertical bars is on. */
  hideSymbols: boolean;
}

export const WORD_EXPLODE_DEFAULTS: WordExplodeSettings = {
  on: false,
  freq: 'other',
  everyN: 3,
  words: 'all',
  strength: 100,
  shards: 34,
  spread: 100,
  spin: 100,
  gravity: 100,
  duration: 1.15,
  glow: 45,
  blur: 60,
  sparks: 35,
  colors: 'match',
  color: '#ffffff',
  seed: 7,
};

export const VBARS_DEFAULTS: VBarsSettings = {
  on: false,
  count: 11,
  width: 46,
  length: 40,
  minLength: 4,
  from: 'both',
  colors: 'match',
  color: '#ffffff',
  opacity: 80,
  shrink: 100,
  kick: 100,
  vary: 60,
  glow: 35,
  growSec: 0.32,
  seed: 3,
};

export const WORD_FX_DEFAULTS: WordFxSettings = { v: WORD_FX_VERSION, explode: { ...WORD_EXPLODE_DEFAULTS }, bars: { ...VBARS_DEFAULTS }, hideSymbols: true };

/** [min, max, step] of every number setting (the controls and the sanitiser read these). */
export const WORD_EXPLODE_RANGES = {
  everyN: [1, 6, 1],
  strength: [10, 250, 5],
  shards: [12, 140, 1],
  spread: [0, 250, 5],
  spin: [0, 250, 5],
  gravity: [0, 250, 5],
  duration: [0.4, 2.6, 0.05],
  glow: [0, 100, 1],
  blur: [0, 100, 1],
  sparks: [0, 100, 1],
  seed: [0, 99999, 1],
} as const;

export const VBARS_RANGES = {
  count: [3, 28, 1],
  width: [10, 95, 1],
  length: [10, 50, 1],
  minLength: [0, 25, 1],
  opacity: [10, 100, 1],
  shrink: [20, 300, 5],
  kick: [0, 250, 5],
  vary: [0, 100, 1],
  glow: [0, 100, 1],
  growSec: [0.08, 1.2, 0.02],
  seed: [0, 99999, 1],
} as const;

const num = (v: unknown, r: readonly [number, number, number], d: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(r[1], Math.max(r[0], n)) : d;
};
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : d);
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

export function sanitizeWordExplode(raw: unknown): WordExplodeSettings {
  const r = obj(raw);
  const D = WORD_EXPLODE_DEFAULTS;
  const R = WORD_EXPLODE_RANGES;
  return {
    on: typeof r.on === 'boolean' ? r.on : D.on,
    freq: pick(r.freq, ['every', 'other', 'everyN'] as const, D.freq),
    everyN: Math.round(num(r.everyN, R.everyN, D.everyN)),
    words: pick(r.words, ['one', 'all'] as const, D.words),
    strength: num(r.strength, R.strength, D.strength),
    shards: Math.round(num(r.shards, R.shards, D.shards)),
    spread: num(r.spread, R.spread, D.spread),
    spin: num(r.spin, R.spin, D.spin),
    gravity: num(r.gravity, R.gravity, D.gravity),
    duration: num(r.duration, R.duration, D.duration),
    glow: num(r.glow, R.glow, D.glow),
    blur: num(r.blur, R.blur, D.blur),
    sparks: num(r.sparks, R.sparks, D.sparks),
    colors: pick(r.colors, ['match', 'custom'] as const, D.colors),
    color: hex(r.color, D.color),
    seed: Math.round(num(r.seed, R.seed, D.seed)),
  };
}

export function sanitizeVBars(raw: unknown): VBarsSettings {
  const r = obj(raw);
  const D = VBARS_DEFAULTS;
  const R = VBARS_RANGES;
  return {
    on: typeof r.on === 'boolean' ? r.on : D.on,
    count: Math.round(num(r.count, R.count, D.count)),
    width: num(r.width, R.width, D.width),
    length: num(r.length, R.length, D.length),
    minLength: num(r.minLength, R.minLength, D.minLength),
    from: pick(r.from, ['both', 'top', 'bottom'] as const, D.from),
    colors: pick(r.colors, ['match', 'custom'] as const, D.colors),
    color: hex(r.color, D.color),
    opacity: num(r.opacity, R.opacity, D.opacity),
    shrink: num(r.shrink, R.shrink, D.shrink),
    kick: num(r.kick, R.kick, D.kick),
    vary: num(r.vary, R.vary, D.vary),
    glow: num(r.glow, R.glow, D.glow),
    growSec: num(r.growSec, R.growSec, D.growSec),
    seed: Math.round(num(r.seed, R.seed, D.seed)),
  };
}

/**
 * The settings, normalised (defaults filled in, values clamped). Version migration: a save with no
 * `v` or an older `v` keeps what it can read (every key is optional) and is stamped with the current
 * version; a save from a NEWER version than this build is read the same way (unknown keys dropped).
 */
export function wordFxSettings(raw: unknown): WordFxSettings {
  const r = obj(raw);
  return {
    v: WORD_FX_VERSION,
    explode: sanitizeWordExplode(r.explode),
    bars: sanitizeVBars(r.bars),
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
  /** Per-word seed (shards, impact, directions). */
  seed: number;
}

/** Longest a shard can live after its line leaves (delay + lifetime), s. */
export const explodeSpan = (ex: Pick<WordExplodeSettings, 'duration'>) => EXPLODE_CRACK + ex.duration * 1.1 + 0.12;

/** The crack: the intact word swells and flashes for this long before the shards fly, s. */
export const EXPLODE_CRACK = 0.045;

/** The words exploding at `t` (lines sorted by time; `normalK[i]` = order of line i among normal lines). */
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

// ---- shards (Voronoi cells of the word box) -------------------------------------------------------

export type Pt = [number, number];

export interface Shard {
  /** Polygon, box coordinates (0..w, 0..h). */
  poly: Pt[];
  /** Centroid, box coordinates. */
  cx: number;
  cy: number;
  /** Bounding box of the polygon. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  area: number;
}

/** Clips a convex polygon to the half-plane (p - m) . n <= 0. */
function clipHalf(poly: Pt[], mx: number, my: number, nx: number, ny: number): Pt[] {
  const out: Pt[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const da = (a[0] - mx) * nx + (a[1] - my) * ny;
    const db = (b[0] - mx) * nx + (b[1] - my) * ny;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const u = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
    }
  }
  return out;
}

function polyStats(poly: Pt[]) {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    const c = x0 * y1 - x1 * y0;
    a += c;
    cx += (x0 + x1) * c;
    cy += (y0 + y1) * c;
  }
  a /= 2;
  if (Math.abs(a) < 1e-9) {
    const mx = poly.reduce((s, p) => s + p[0], 0) / Math.max(1, poly.length);
    const my = poly.reduce((s, p) => s + p[1], 0) / Math.max(1, poly.length);
    return { area: 0, cx: mx, cy: my };
  }
  return { area: Math.abs(a), cx: cx / (6 * a), cy: cy / (6 * a) };
}

/**
 * The word box (w x h) cut into about `n` Voronoi shards: a jittered grid plus a cluster of small
 * pieces round the impact point (glass breaks finest where it is hit). Deterministic by `seed`.
 */
export function voronoiShards(w: number, h: number, n: number, seed: number, impact: Pt): Shard[] {
  const W = Math.max(1, w);
  const H = Math.max(1, h);
  const total = Math.max(4, Math.round(n));
  const nGrid = Math.max(3, Math.round(total * 0.68));
  const cols = Math.max(1, Math.round(Math.sqrt((nGrid * W) / H)));
  const rows = Math.max(1, Math.ceil(nGrid / cols));
  const sites: Pt[] = [];
  let q = 0;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const jx = hash3(seed, 11 + q, 1) - 0.5;
      const jy = hash3(seed, 11 + q, 2) - 0.5;
      sites.push([((c + 0.5 + jx * 0.85) / cols) * W, ((r + 0.5 + jy * 0.85) / rows) * H]);
      q++;
    }
  const diag = Math.hypot(W, H);
  for (let i = sites.length; i < total; i++) {
    const a = hash3(seed, 5000 + i, 3) * Math.PI * 2;
    const rr = Math.pow(hash3(seed, 5000 + i, 4), 1.6) * diag * 0.22;
    sites.push([Math.min(W - 0.5, Math.max(0.5, impact[0] + Math.cos(a) * rr * (W / diag) * 2.2)), Math.min(H - 0.5, Math.max(0.5, impact[1] + Math.sin(a) * rr * 0.9))]);
  }
  const box: Pt[] = [
    [0, 0],
    [W, 0],
    [W, H],
    [0, H],
  ];
  const out: Shard[] = [];
  for (let i = 0; i < sites.length; i++) {
    const [sx, sy] = sites[i];
    let poly = box;
    for (let j = 0; j < sites.length && poly.length >= 3; j++) {
      if (j === i) continue;
      const [tx, ty] = sites[j];
      const nx = tx - sx;
      const ny = ty - sy;
      if (nx === 0 && ny === 0) continue;
      poly = clipHalf(poly, (sx + tx) / 2, (sy + ty) / 2, nx, ny);
    }
    if (poly.length < 3) continue;
    const st = polyStats(poly);
    if (st.area < 0.5) continue;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [x, y] of poly) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    out.push({ poly, cx: st.cx, cy: st.cy, x0, y0, x1, y1, area: st.area });
  }
  return out;
}

/** The impact point of a word (box coordinates): near the middle, a little random. */
export function explodeImpact(w: number, h: number, seed: number): Pt {
  return [w * (0.5 + (hash3(seed, 31, 1) - 0.5) * 0.5), h * (0.5 + (hash3(seed, 31, 2) - 0.5) * 0.35)];
}

export interface ShardPose {
  /** Offset of the centroid from where it started, px. */
  dx: number;
  dy: number;
  rot: number;
  /** Tumble: horizontal scale (cos of the flip angle, never quite 0). */
  flip: number;
  scale: number;
  alpha: number;
  /** Speed now, px/s (motion blur). */
  speed: number;
}

/**
 * Where a shard is `age` seconds after its line left. Closed form (deterministic, any frame rate):
 * velocity away from the impact (faster near it, small shards faster), exponential drag, gravity,
 * spin and tumble; each shard leaves a little later the further it is from the impact, and fades /
 * shrinks at the end of its own lifetime. `u` = the frame's short side, `size` = the word's cap px.
 */
export function shardPose(sh: Pick<Shard, 'cx' | 'cy' | 'area'>, i: number, age: number, impact: Pt, box: { w: number; h: number }, ex: WordExplodeSettings, seed: number, u: number, size: number): ShardPose {
  const diag = Math.max(1, Math.hypot(box.w, box.h));
  let vx = sh.cx - impact[0];
  let vy = sh.cy - impact[1];
  const d = Math.hypot(vx, vy);
  const dist = d / diag;
  const ang0 = d > 1e-6 ? Math.atan2(vy, vx) : hash3(seed, i, 9) * Math.PI * 2;
  const spread = ex.spread / 100;
  const ang = ang0 + (hash3(seed, i, 1) - 0.5) * (0.5 + 0.9 * spread);
  const small = 1 - Math.min(1, Math.sqrt(sh.area) / Math.max(4, size * 0.9));
  const sp = (ex.strength / 100) * (0.42 * u + 1.25 * size) * (0.55 + 0.9 * hash3(seed, i, 2)) * (1.2 - 0.55 * dist) * (0.75 + 0.5 * small);
  vx = Math.cos(ang) * sp * (0.6 + 0.8 * spread);
  vy = Math.sin(ang) * sp * (0.45 + 0.55 * spread) - sp * 0.28 * hash3(seed, i, 3);
  const delay = EXPLODE_CRACK + dist * 0.07 + hash3(seed, i, 4) * 0.025;
  const tau = Math.max(0, age - delay);
  const k = 2.6;
  const e = 1 - Math.exp(-k * tau);
  const g = (ex.gravity / 100) * 1.35 * u;
  const dx = (vx * e) / k;
  const dy = (vy * e) / k + 0.5 * g * tau * tau;
  const svx = vx * Math.exp(-k * tau);
  const svy = vy * Math.exp(-k * tau) + g * tau;
  const spin = ex.spin / 100;
  const w0 = (hash3(seed, i, 5) < 0.5 ? -1 : 1) * (2 + 7 * hash3(seed, i, 6)) * (0.5 + 0.9 * small) * spin;
  const rot = (w0 * e) / k + w0 * 0.25 * tau;
  const fl = (3 + 8 * hash3(seed, i, 7)) * spin;
  const flipA = fl * tau + hash3(seed, i, 8) * 0.4;
  const flip = Math.sign(Math.cos(flipA) || 1) * Math.max(0.38, Math.abs(Math.cos(flipA)));
  const life = ex.duration * (0.62 + 0.38 * hash3(seed, i, 10));
  const x = Math.min(1, tau / Math.max(0.05, life));
  const sm = (a: number, b: number, v: number) => {
    const q = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return q * q * (3 - 2 * q);
  };
  const alpha = tau >= life ? 0 : 1 - sm(0.45, 1, x);
  const scale = 1 - 0.4 * sm(0.25, 1, x);
  return { dx, dy, rot, flip: tau > 0 ? flip : 1, scale, alpha, speed: Math.hypot(svx, svy) };
}

// ---- vertical bars --------------------------------------------------------------------------------

/** A lyric line as the bars see it: on screen from start, typed words at wordStarts. */
export interface BarsLine {
  start: number;
  end: number;
  wordStarts: number[];
}

export interface BarState {
  /** Reach from the top / bottom edge, share of the frame height (0 = none). */
  top: number;
  bottom: number;
  /** Width pulse (1 = the set width). */
  widen: number;
}

const sstep = (a: number, b: number, v: number) => {
  const q = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return q * q * (3 - 2 * q);
};
const smoother = (v: number) => {
  const q = Math.min(1, Math.max(0, v));
  return q * q * q * (q * (q * 6 - 15) + 10);
};

/** Word speed-up: a smooth rise and decay of the shrink speed (x e^(1-x)), integrated. */
const KICK_TAU = 0.12;
const kickInt = (x: number) => (x <= 0 ? 0 : Math.E * (1 - (1 + x) * Math.exp(-x)));
const kickShape = (x: number) => (x <= 0 ? 0 : x * Math.exp(1 - x));

/** How far the bars have shrunk on a line at `t` (0 at its start, grows ever faster with each word). */
export function barsProgress(L: BarsLine, t: number, bs: Pick<VBarsSettings, 'shrink' | 'kick'>): number {
  const dt = Math.max(0, t - L.start);
  const rate = (bs.shrink / 100) * 0.35;
  let p = rate * dt;
  // each word adds ~0.25 to the progress at 100 % (a visible speed-up, the line keeps shrinking to its end)
  const K = (bs.kick / 100) * 2.2;
  for (const ws of L.wordStarts) {
    if (!(ws <= t) || ws < L.start - 1e-6) continue;
    p += rate * K * KICK_TAU * kickInt((t - ws) / KICK_TAU);
  }
  return p;
}

/** Each bar's length factor on word j of a line (0.?..1, the rain bars' new height per word). */
function barVary(seed: number, line: number, j: number, b: number, side: number, vary: number): number {
  return 1 - vary * 0.62 * hash3(seed, line * 977 + j * 31 + side, b);
}

/** The line on screen for the bars at `t` (the last one started), or -1. */
function barsLineAt(lines: readonly BarsLine[], t: number): number {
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

function rawBars(lines: readonly BarsLine[], i: number, t: number, bs: VBarsSettings, n: number): BarState[] {
  const L = lines[i];
  const maxL = bs.length / 100;
  const minL = Math.min(maxL, bs.minLength / 100);
  const p = barsProgress(L, t, bs);
  const f = minL + (maxL - minL) * Math.exp(-p);
  // the word on screen and how far its new lengths have eased in (0.26 s, smootherstep)
  let j = -1;
  for (let q = 0; q < L.wordStarts.length; q++) if (L.wordStarts[q] <= t) j = q;
  const kick = j >= 0 ? kickShape((t - L.wordStarts[j]) / 0.12) : 0;
  // a long gap after the line: the bars retract into the edges
  const next = lines[i + 1];
  const holdTo = next ? Math.min(next.start, L.end + 0.7) : L.end + 0.7;
  const retract = t > holdTo ? 1 - sstep(holdTo, holdTo + 0.8, t) : 1;
  const vary = bs.vary / 100;
  const out: BarState[] = [];
  for (let b = 0; b < n; b++) {
    // each word eases the bar from wherever it is to that word's new length (chained, so a word typed
    // before the last ease finished never makes it jump)
    const side = (sd: number) => {
      let cur = barVary(bs.seed, i, -1, b, sd, vary);
      for (let q = 0; q <= j; q++) {
        const until = q < j ? L.wordStarts[q + 1] : t;
        cur += (barVary(bs.seed, i, q, b, sd, vary) - cur) * smoother((until - L.wordStarts[q]) / 0.26);
      }
      return cur;
    };
    out.push({ top: f * side(0) * retract, bottom: f * side(1) * retract, widen: 1 + 0.22 * kick * (bs.kick / 100) });
  }
  return out;
}

/**
 * The bars at `t`: on each line they grow in from the edges (easing from wherever the last line left
 * them), then keep shrinking, faster for a moment on every typed word, each bar easing to a new length
 * on every word. `n` bars; nothing before the first line.
 */
export function vbarsAt(lines: readonly BarsLine[], t: number, bs: VBarsSettings): BarState[] {
  const n = Math.max(1, Math.round(bs.count));
  const i = barsLineAt(lines, t);
  if (!bs.on || i < 0) return Array.from({ length: n }, () => ({ top: 0, bottom: 0, widen: 1 }));
  const L = lines[i];
  const now = rawBars(lines, i, t, bs, n);
  const g = 1 - Math.pow(1 - Math.min(1, Math.max(0, (t - L.start) / Math.max(0.02, bs.growSec))), 3);
  // grow-in: from the previous line's bars at this line's start (0 for the first line)
  const prev = i > 0 ? rawBars(lines, i - 1, L.start, bs, n) : null;
  // each bar grows to a little over its length, then settles (no hard stop)
  const over = 1 + 0.08 * Math.sin(Math.min(1, (t - L.start) / Math.max(0.02, bs.growSec * 1.8)) * Math.PI) * (1 - g * 0.3);
  return now.map((s, b) => {
    const p0 = prev ? prev[b] : { top: 0, bottom: 0 };
    const stag = Math.min(1, Math.max(0, g * 1.15 - 0.15 * hash3(bs.seed, 91, b)));
    const gg = stag;
    return {
      top: bs.from === 'bottom' ? 0 : Math.max(0, p0.top + (s.top * over - p0.top) * gg),
      bottom: bs.from === 'top' ? 0 : Math.max(0, p0.bottom + (s.bottom * over - p0.bottom) * gg),
      widen: s.widen,
    };
  });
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
const BR = VBARS_RANGES;
const COLOUR_OPTS: Array<[string, string]> = [
  ['match', 'Text colour'],
  ['custom', 'Custom'],
];
export const HIDE_SYMBOLS_CTL: WordFxCtl = { group: 'root', field: 'hideSymbols', label: 'Hide symbols while these effects are on', t: 'toggle' };
/** The same switch in the Vertical bars settings (one setting for both effects; its own label so the settings search lists both). */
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
  { group: 'explode', field: 'strength', label: 'Strength', t: 'slider', ...rng(ER.strength), unit: '%' },
  { group: 'explode', field: 'shards', label: 'Shards per word', t: 'slider', ...rng(ER.shards) },
  { group: 'explode', field: 'duration', label: 'Duration', t: 'slider', ...rng(ER.duration), unit: ' s', digits: 2 },
  { group: 'explode', field: 'colors', label: 'Shard colour', t: 'seg', options: COLOUR_OPTS },
  { group: 'explode', field: 'color', label: 'Custom colour', t: 'color', when: (fx) => fx.explode.colors === 'custom' },
  HIDE_SYMBOLS_CTL,
  { group: 'explode', field: 'spread', label: 'Spread', t: 'slider', ...rng(ER.spread), unit: '%', adv: true },
  { group: 'explode', field: 'spin', label: 'Spin & tumble', t: 'slider', ...rng(ER.spin), unit: '%', adv: true },
  { group: 'explode', field: 'gravity', label: 'Gravity', t: 'slider', ...rng(ER.gravity), unit: '%', adv: true },
  { group: 'explode', field: 'glow', label: 'Glow', t: 'slider', ...rng(ER.glow), unit: '%', adv: true },
  { group: 'explode', field: 'blur', label: 'Motion blur', t: 'slider', ...rng(ER.blur), unit: '%', adv: true },
  { group: 'explode', field: 'sparks', label: 'Sparks', t: 'slider', ...rng(ER.sparks), unit: '%', adv: true },
  { group: 'explode', field: 'seed', label: 'Random variation', t: 'slider', min: 0, max: 999, step: 1, adv: true },
];

export const VBARS_CTLS: WordFxCtl[] = [
  { group: 'bars', field: 'count', label: 'Bars', t: 'slider', ...rng(BR.count) },
  { group: 'bars', field: 'width', label: 'Bar width', t: 'slider', ...rng(BR.width), unit: '%' },
  { group: 'bars', field: 'length', label: 'Longest reach', t: 'slider', ...rng(BR.length), unit: '%' },
  { group: 'bars', field: 'shrink', label: 'Shrink speed', t: 'slider', ...rng(BR.shrink), unit: '%' },
  { group: 'bars', field: 'kick', label: 'Speed-up on each word', t: 'slider', ...rng(BR.kick), unit: '%' },
  {
    group: 'bars',
    field: 'from',
    label: 'From',
    t: 'seg',
    options: [
      ['both', 'Top & bottom'],
      ['top', 'Top'],
      ['bottom', 'Bottom'],
    ],
  },
  { group: 'bars', field: 'colors', label: 'Bar colour', t: 'seg', options: COLOUR_OPTS },
  { group: 'bars', field: 'color', label: 'Custom colour', t: 'color', when: (fx) => fx.bars.colors === 'custom' },
  HIDE_SYMBOLS_CTL_BARS,
  { group: 'bars', field: 'opacity', label: 'Opacity', t: 'slider', ...rng(BR.opacity), unit: '%', adv: true },
  { group: 'bars', field: 'glow', label: 'Glow', t: 'slider', ...rng(BR.glow), unit: '%', adv: true },
  { group: 'bars', field: 'minLength', label: 'Shortest', t: 'slider', ...rng(BR.minLength), unit: '%', adv: true },
  { group: 'bars', field: 'vary', label: 'New lengths on each word', t: 'slider', ...rng(BR.vary), unit: '%', adv: true },
  { group: 'bars', field: 'growSec', label: 'Grow-in time', t: 'slider', ...rng(BR.growSec), unit: ' s', digits: 2, adv: true },
  { group: 'bars', field: 'seed', label: 'Random variation', t: 'slider', min: 0, max: 999, step: 1, adv: true },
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
export function wordFxToggle(fx: WordFxSettings, part: 'explode' | 'bars', on: boolean): WordFxSettings {
  return wordFxSettings({ ...fx, [part]: { ...fx[part], on } });
}

/** What an effect row's preview shows: that effect on (the explode on every line, all words). */
export function wordFxPreview(fx: WordFxSettings, part: 'explode' | 'bars'): WordFxSettings {
  if (part === 'explode') return wordFxSettings({ ...fx, explode: { ...fx.explode, on: true, freq: 'every', words: 'all' }, bars: { ...fx.bars, on: false } });
  return wordFxSettings({ ...fx, bars: { ...fx.bars, on: true }, explode: { ...fx.explode, on: false } });
}
