/**
 * "riri v2" lyric style: pure timing / layout / motion logic (drawing lives in ilhamFxRenderer.ts).
 *
 * Measured on the reference clip (1080x1080 @ 30 fps, 43 s, 20 phrases):
 *  - Square frame, deep navy background (near black, #010307) lit by large soft blue light pools
 *    that drift slowly and breathe (frame mean luminance wanders 1..15 / 255).
 *  - Front text: Didone capitals (Playfair Display Bold), white with a soft white glow, wide letter
 *    spacing, centred rows (a phrase wraps into 1-3 balanced rows), cap height ~0.051 H.
 *  - Behind it, the same words HUGE: the front layout scaled ×2.4 about the frame centre (measured:
 *    row tops, baselines and row ends all land on the ×2.4 copy within 2 px), in a lighter Didone,
 *    steel blue (median #42607A, crests up to #6290A0) with Fractal Ridges flowing through the
 *    letters and a soft blue glow; rows run off the frame edges.
 *  - Expand: both layers spread their letters at the same constant rate (front row widths grow
 *    ~0.105 em/s, linear over the phrase; the big copy grows 2.4× as many pixels), no pause.
 *  - Words: a front word fades in from grey to white in ~0.15 s; its big copy fades in over ~0.17 s
 *    with a small brightness overshoot that settles in ~0.3 s.
 *  - Phrase exit: everything fades out over ~0.23 s (smooth), then ~0.3 s of empty frame.
 *
 * Everything is a deterministic function of the media time so preview and export match.
 */

/** Front font size (px) as a share of the frame height at text size 70. */
export const RIRI_V2_FONT_H = 0.072;
/** Big background copy: scale of the front layout about the frame centre. */
export const RIRI_V2_BIG_SCALE = 2.4;
/** Letter spacing (em of the front font): start value and constant growth per second (expand 50). */
export const RIRI_V2_TRACK = { base: 0.005, rate: 0.105, max: 0.6 } as const;
/** Row pitch as a multiple of the front font size (measured 72 px at 73 px). */
export const RIRI_V2_PITCH = 0.99;
/** Widest front row as a share of the frame width before the phrase wraps to another row. */
export const RIRI_V2_MAX_ROW = 0.62;
/** Phrases longer than this many em (tracked) always use at least two rows. */
export const RIRI_V2_TWO_ROW_EM = 6.6;
/** Reference phrase exit (frames 175-182). */
export const RIRI_V2_FADE_OUT_DEFAULT = 0.25;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};
const smoother = (v: number) => {
  const x = clamp01(v);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

/**
 * Letter spacing (em) `age` seconds into a phrase for Text expand 0..100 (50 = the reference rate,
 * 0 = no expansion). Linear like the reference, with a 0.2 s ease-in so the start is smooth.
 */
export function ririV2Tracking(age: number, expand: number): number {
  const k = Math.max(0, Math.min(100, Number.isFinite(expand) ? expand : 50)) / 50;
  const a = Math.max(0, Number.isFinite(age) ? age : 0);
  // ease-in: integral of a smoothstep ramp in velocity over the first 0.2 s
  const r = 0.2;
  const dist = a >= r ? a - r / 2 : (a * a * a) / (r * r) - (a * a * a * a) / (2 * r * r * r);
  return Math.min(RIRI_V2_TRACK.max, RIRI_V2_TRACK.base + RIRI_V2_TRACK.rate * k * dist);
}

export interface RiriV2WordLook {
  /** 0..1 opacity. */
  alpha: number;
  /** 0..1 grey → final colour. */
  color: number;
}

/** Front word: eases in from grey to white over 0.3 s (smootherstep; was 0.15 s, read as a pop). */
export function ririV2FrontLook(age: number): RiriV2WordLook {
  if (!(age > -1e-9)) return { alpha: 0, color: 0 };
  return { alpha: smoother(age / 0.3), color: smooth(age / 0.34) };
}

/** Big copy: eases in over ~0.34 s, overshoots ~12 % and settles with τ ≈ 0.3 s. */
export function ririV2BigLook(age: number): { alpha: number; gain: number } {
  if (!(age > -1e-9)) return { alpha: 0, gain: 1 };
  const alpha = smoother(age / 0.34);
  const gain = 1 + 0.12 * smooth(age / 0.2) * Math.exp(-Math.max(0, age - 0.2) / 0.3);
  return { alpha, gain };
}

/**
 * Rows of word indices for a phrase. `widths` are the tracked word widths, `spaceW` a word gap,
 * `em` the font size and `maxRow` the widest allowed row (px). Row count: enough to fit `maxRow`,
 * and at least two once the phrase is longer than RIRI_V2_TWO_ROW_EM; then the split with the most
 * even rows (a row longer than the next costs a little extra, so they read top-light).
 */
export function ririV2Rows(widths: number[], spaceW: number, em: number, maxRow: number): number[][] {
  const n = widths.length;
  if (!n) return [];
  const rowW = (a: number, b: number) => {
    let w = 0;
    for (let i = a; i < b; i++) w += widths[i];
    return w + spaceW * (b - a - 1);
  };
  const total = rowW(0, n);
  let k = Math.max(1, Math.ceil(total / Math.max(1, maxRow) - 0.02));
  if (n >= 2 && total > RIRI_V2_TWO_ROW_EM * em) k = Math.max(k, 2);
  k = Math.min(n, k);
  if (k === 1) return [widths.map((_, i) => i)];
  if (n > 14) {
    const out: number[][] = [];
    let cur: number[] = [];
    let w = 0;
    const target = total / k;
    widths.forEach((ww, i) => {
      if (cur.length && w + spaceW + ww > target * 1.1) {
        out.push(cur);
        cur = [];
        w = 0;
      }
      w += (cur.length ? spaceW : 0) + ww;
      cur.push(i);
    });
    if (cur.length) out.push(cur);
    return out;
  }
  let best: number[] = [];
  let bestCost = Infinity;
  const cuts: number[] = [];
  const walk = (from: number, left: number) => {
    if (left === 1) {
      const bounds = [0, ...cuts, n];
      const ws = bounds.slice(1).map((b, i) => rowW(bounds[i], b));
      const mean = ws.reduce((a, b) => a + b, 0) / ws.length;
      let cost = 0;
      for (let i = 0; i < ws.length; i++) {
        cost += Math.abs(ws[i] - mean);
        if (i < ws.length - 1) cost += Math.max(0, ws[i] - ws[i + 1]) * 0.35;
        if (ws[i] > maxRow) cost += (ws[i] - maxRow) * 10;
      }
      if (cost < bestCost - 1e-9) {
        bestCost = cost;
        best = [...cuts];
      }
      return;
    }
    for (let c = from + 1; c <= n - left + 1; c++) {
      cuts.push(c);
      walk(c, left - 1);
      cuts.pop();
    }
  };
  walk(0, k);
  const bounds = [0, ...best, n];
  return bounds.slice(1).map((b, i) => Array.from({ length: b - bounds[i] }, (_, j) => bounds[i] + j));
}

export interface RiriV2LightPool {
  /** Centre in frame units (0..1 of width / height). */
  x: number;
  y: number;
  /** Radius as a share of the frame diagonal. */
  r: number;
  /** 0..1 strength. */
  a: number;
  color: [number, number, number];
}

/** How much faster the 2026-12-20 moving gradient runs than the first version (user asked for 5x). */
export const RIRI_V2_GRADIENT_SPEED = 5;

function lattice(i: number, seed: number): number {
  let h = Math.imul((i | 0) ^ 0x27d4eb2d, 0x9e3779b1);
  h = Math.imul(h ^ ((seed | 0) + 0x165667b1), 0x85ebca77);
  h ^= h >>> 15;
  h = Math.imul(h, 0xc2b2ae3d);
  h ^= h >>> 13;
  return ((h >>> 0) / 0xffffffff) * 2 - 1;
}
/** C2-smooth value noise in [-1, 1]. */
function vnoise(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = lattice(i, seed);
  return a + (lattice(i + 1, seed) - a) * u;
}
/** Three octaves at non-harmonic ratios, roughly [-1, 1]. */
function fbm3(x: number, seed: number): number {
  return 0.7 * vnoise(x, seed) + 0.24 * vnoise(x * 2.17 + 31.7, seed + 17) + 0.06 * vnoise(x * 4.61 + 7.3, seed + 41);
}

interface PoolSpec {
  cx: number;
  cy: number;
  ax: number;
  ay: number;
  r: number;
  a: number;
  color: [number, number, number];
  /** Base travel rate (noise units / s) and how much that rate itself wanders. */
  rate: number;
  rateVar: number;
  seed: number;
}

const POOLS: PoolSpec[] = [
  { cx: 0.7, cy: 0.74, ax: 0.5, ay: 0.42, r: 0.58, a: 1, color: [22, 40, 66], rate: 0.27, rateVar: 0.55, seed: 101 },
  { cx: 0.28, cy: 0.68, ax: 0.48, ay: 0.44, r: 0.52, a: 0.9, color: [12, 28, 54], rate: 0.21, rateVar: 0.6, seed: 202 },
  { cx: 0.5, cy: 0.22, ax: 0.55, ay: 0.36, r: 0.5, a: 0.75, color: [18, 32, 58], rate: 0.29, rateVar: 0.5, seed: 303 },
  { cx: 0.82, cy: 0.3, ax: 0.42, ay: 0.46, r: 0.45, a: 0.6, color: [10, 22, 46], rate: 0.25, rateVar: 0.65, seed: 404 },
];

/**
 * The background's light pools at media time `t`: four large soft blue pools that wander and
 * breathe so the navy field keeps shifting like the reference (corners light up to about
 * rgb(25,38,56) and fall back to near-black).
 *
 * 2026-12-20 rework: 5x faster than the first version and noise-driven instead of sines. Each pool
 * follows its own fractal-noise path (non-periodic: it never retraces a loop), travels at its own
 * speed, and that speed itself drifts (a slow noise warps each pool's clock, so it surges and
 * lingers). Radius and brightness breathe on their own noise too. Continuous (C2) in t.
 */
export function ririV2LightPools(t: number): RiriV2LightPool[] {
  const tt = (Number.isFinite(t) ? t : 0) * RIRI_V2_GRADIENT_SPEED;
  return POOLS.map((p) => {
    // a wandering clock: rate × (1 + rateVar·noise) integrated in closed form is not available, so
    // the warp is added as a slowly varying phase (its slope stays well below the base rate)
    const clock = p.rate * tt + 1.6 * p.rateVar * vnoise(tt * 0.035, p.seed + 7);
    const x = p.cx + p.ax * fbm3(clock, p.seed);
    const y = p.cy + p.ay * fbm3(clock * 0.93 + 13.1, p.seed + 1);
    const r = p.r * (1 + 0.16 * fbm3(clock * 0.7 + 5.5, p.seed + 2));
    const a = p.a * (0.2 + 0.8 * smooth(0.55 + 0.75 * fbm3(clock * 0.8 + 2.2, p.seed + 3)));
    return { x, y, r, a, color: p.color };
  });
}
