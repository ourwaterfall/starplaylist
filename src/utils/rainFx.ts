/**
 * rain lyrics v1: the six "rain" lyric animations (pure, DOM-free, unit-tested). Each one is a line
 * effect like random words / big words / circle / bars, picked per line by the planner (or forced with
 * "Effect for every line"), drawn by rainLyricsV1Renderer.ts.
 *
 *  - drop    Raindrops: every word falls in from just above, accelerating like a drop, lands with a tiny
 *            squash and a thin ripple ring under it.
 *  - mist    Mist: every word condenses out of fog (a soft blurred copy that clears as the sharp word
 *            fades in, rising and settling a hair).
 *  - ripple  Ripple: every word settles from 94 % with two thin rings spreading out under it.
 *  - puddle  Puddle: the line stands on a still puddle, its mirror image below rippling slowly.
 *  - rise    Water rise: the whole line waits dimmed, each word fills from the bottom like rising
 *            water (a soft wavy surface) while it is sung.
 *  - glass   Rain on glass: every word comes in bent by a horizontal water wave that settles flat.
 *
 * Every state is a function of time only (preview = export), starts invisible before the word lands
 * and ends exactly at rest: fully opaque, unshifted, unscaled, unbent. No trails, no echo copies.
 */

export type RainFxEffect = 'drop' | 'mist' | 'ripple' | 'puddle' | 'rise' | 'glass';
export const RAIN_FX_EFFECTS: readonly RainFxEffect[] = ['drop', 'mist', 'ripple', 'puddle', 'rise', 'glass'];
export const RAIN_FX_LABELS: Record<RainFxEffect, string> = {
  drop: 'Raindrops',
  mist: 'Mist',
  ripple: 'Ripple',
  puddle: 'Puddle',
  rise: 'Water rise',
  glass: 'Rain on glass',
};
export const RAIN_FX_HINTS: Record<RainFxEffect, string> = {
  drop: 'Each word falls in like a drop, lands with a tiny squash and a thin ripple ring.',
  mist: 'Each word condenses out of fog: a soft blur that clears into the sharp word.',
  ripple: 'Each word settles in with two thin rings spreading out under it.',
  puddle: 'The line stands on a puddle; its mirror image below ripples slowly.',
  rise: 'The line waits dimmed; each word fills up from the bottom like rising water as it is sung.',
  glass: 'Each word comes in bent by a water wave, like rain running down glass, then settles flat.',
};
export const isRainFx = (e: string): e is RainFxEffect => (RAIN_FX_EFFECTS as readonly string[]).includes(e);

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number) => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};
const outPow = (u: number, p: number) => 1 - Math.pow(1 - clamp01(u), p);

/** One word's pose: opacity, offset (fractions of the cap height), scale about its baseline. */
export interface RainFxPose {
  alpha: number;
  dx: number;
  dy: number;
  sx: number;
  sy: number;
}
const REST: RainFxPose = Object.freeze({ alpha: 1, dx: 0, dy: 0, sx: 1, sy: 1 }) as RainFxPose;
const HIDDEN: RainFxPose = Object.freeze({ alpha: 0, dx: 0, dy: 0, sx: 1, sy: 1 }) as RainFxPose;

/** Seconds each animation takes for an entry time `sec` (mist is a little longer, it is a slow clear). */
export function rainFxSec(e: RainFxEffect, sec: number): number {
  const k = e === 'mist' ? 1.3 : e === 'glass' ? 1.15 : 1;
  return Math.max(0.05, sec * k);
}

/** Share of a drop's time spent falling (the rest is the landing squash). */
export const DROP_FALL = 0.55;
/** How far a drop falls from, in cap heights. */
export const DROP_HEIGHT = 0.5;

/** Landing squash envelope: 0 at the impact, peaks at 1, back to 0 at q = 1 (smooth, no bounce). */
export function rainSquashEnv(q: number): number {
  if (q <= 0 || q >= 1) return 0;
  return (Math.sin(Math.PI * q) * (1 - q)) / 0.57923;
}

/**
 * The word's pose at dt seconds after it lands (dt < 0: not yet, invisible). Mist, puddle and water
 * rise also have their own layers (fog, reflection, fill) given by the functions below.
 */
export function rainFxPose(e: RainFxEffect, dt: number, sec: number): RainFxPose {
  if (!(dt >= 0)) return e === 'rise' ? REST : HIDDEN;
  const d = rainFxSec(e, sec);
  const u = dt / d;
  if (u >= 1) return REST;
  switch (e) {
    case 'drop': {
      if (u < DROP_FALL) {
        const p = u / DROP_FALL;
        // gravity: falls from DROP_HEIGHT caps above (half a cap: it never crosses the row above), accelerating (y = h (1 - p^2))
        return { alpha: smooth(p / 0.6), dx: 0, dy: -DROP_HEIGHT * (1 - p * p), sx: 1, sy: 1 };
      }
      const env = rainSquashEnv((u - DROP_FALL) / (1 - DROP_FALL));
      return { alpha: 1, dx: 0, dy: 0, sx: 1 + 0.03 * env, sy: 1 - 0.07 * env };
    }
    case 'mist': {
      const k = 1 + 0.05 * (1 - outPow(u, 3));
      return { alpha: rainMistSharp(u), dx: 0, dy: 0.22 * (1 - outPow(u, 3)), sx: k, sy: k };
    }
    case 'ripple': {
      const k = 0.94 + 0.06 * outPow(u, 3);
      return { alpha: smooth(u / 0.3), dx: 0, dy: 0, sx: k, sy: k };
    }
    case 'puddle':
      return { alpha: smooth(u / 0.6), dx: 0, dy: 0.3 * (1 - outPow(u, 3)), sx: 1, sy: 1 };
    case 'glass':
      return { alpha: smooth(u / 0.35), dx: 0, dy: 0, sx: 1, sy: 1 };
    case 'rise':
    default:
      return REST;
  }
}

/** Mist: opacity of the sharp word at u (0..1 of its time). */
export function rainMistSharp(u: number): number {
  return smooth((u - 0.18) / 0.72);
}
/** Mist: opacity of the fog (the blurred copy) at u: it gathers, then clears as the word sharpens. */
export function rainMistFog(u: number): number {
  if (!(u > 0) || u >= 1) return 0;
  return smooth(u / 0.32) * (1 - smooth((u - 0.3) / 0.65));
}

/** A thin ring under a word (Raindrops / Ripple): radius as a share of the word's half width, opacity, line width share. */
export interface RainRing {
  r: number;
  alpha: number;
  width: number;
}
/**
 * Rings at dt after the word lands. Raindrops: one ring from the landing. Ripple: two, the second
 * 0.16 s later. Empty before and after (the rings finish on their own, nothing is left behind).
 */
export function rainFxRings(e: RainFxEffect, dt: number, sec: number): RainRing[] {
  const out: RainRing[] = [];
  if (!(dt >= 0)) return out;
  const d = rainFxSec(e, sec);
  if (e === 'drop') {
    const q = (dt - DROP_FALL * d) / (d * 1.1);
    if (q > 0 && q < 1) out.push({ r: 0.35 + 0.6 * outPow(q, 2), alpha: 0.42 * (1 - q) * (1 - q) * smooth(q / 0.1), width: 1 - 0.6 * q });
  } else if (e === 'ripple') {
    for (let k = 0; k < 2; k++) {
      const q = (dt - k * 0.16) / (d * 1.5);
      if (q > 0 && q < 1) out.push({ r: 0.35 + 0.6 * outPow(q, 2), alpha: (k ? 0.28 : 0.42) * (1 - q) * (1 - q) * smooth(q / 0.08), width: 1 - 0.6 * q });
    }
  }
  return out;
}

/** Rain on glass: wave amplitude (cap heights) at u, settling to exactly 0. */
export function rainGlassAmp(u: number): number {
  if (!(u >= 0) || u >= 1) return 0;
  return 0.07 * (1 - outPow(u, 3));
}
/** Rain on glass: horizontal shift (cap heights) of the row at yCap (cap heights from the top) at time t. */
export function rainGlassShift(yCap: number, t: number, amp: number, phase: number): number {
  if (amp === 0) return 0;
  return amp * Math.sin(2 * Math.PI * (yCap / 0.9) + t * 7 + phase);
}

/**
 * Water rise: how full word (start, end) is at t (0 = empty, 1 = full). It fills over the word's own
 * length (0.25..1 s, ease-out), so a long sung word fills slowly.
 */
export function rainRiseFill(t: number, start: number, end: number): number {
  if (!(t > start)) return 0;
  const dur = Math.min(1, Math.max(0.25, (end - start) * 0.9));
  return outPow((t - start) / dur, 2);
}
/**
 * Water rise: the water surface (cap heights above the baseline, plus `desc` below it) at x (cap
 * heights from the word's left edge). The wave is 0 when empty and when full, so a full word is
 * exactly the plain word.
 */
export function rainRiseLevel(fill: number, xCap: number, t: number, desc: number): number {
  const f = clamp01(fill);
  const span = 1 + desc + 0.12;
  const amp = 0.07 * Math.sin(Math.PI * f);
  return -desc + f * span + amp * Math.sin(2 * Math.PI * (xCap / 0.6) - t * 6);
}

/** Puddle: horizontal shift (cap heights) of the reflection row d cap heights below the waterline at t. */
export function rainPuddleShift(d: number, t: number): number {
  return 0.035 * (0.25 + 0.75 * Math.min(1, d)) * Math.sin(2 * Math.PI * (d / 0.22) - t * 3.2);
}
/** Puddle: opacity of the reflection row d cap heights below the waterline (fades out by 1.1 caps). */
export function rainPuddleFade(d: number): number {
  const u = clamp01(d / 1.1);
  return Math.pow(1 - u, 1.6);
}

/** Line exit: opacity at t for a line ending at `until` (fades over 0.28 s when a gap follows, else cuts). */
export function rainFxExit(t: number, until: number, joined: boolean): number {
  if (joined) return 1;
  return 1 - smooth((t - (until - 0.28)) / 0.28);
}

// ---- layout ------------------------------------------------------------------------------------------------

export interface RainFxPlaced {
  /** Word centre (advance middle, cap middle), frame px. */
  x: number;
  y: number;
  /** Advance width, px. */
  w: number;
  row: number;
}
export interface RainFxLayout {
  px: number;
  cap: number;
  words: RainFxPlaced[];
  rows: number;
  box: { x0: number; y0: number; x1: number; y1: number };
}

/** Splits widths into `r` contiguous rows minimising the widest (n <= 12: a small exact DP). */
export function rainFxSplit(widths: number[], gap: number, r: number): number[] {
  const n = widths.length;
  const rows = Math.max(1, Math.min(r, n));
  const rowW = (a: number, b: number) => {
    let s = 0;
    for (let i = a; i < b; i++) s += widths[i];
    return s + gap * Math.max(0, b - a - 1);
  };
  // best[k][i] = smallest widest row for the first i words in k rows; cut[k][i] = where row k starts
  const best: number[][] = [];
  const cut: number[][] = [];
  for (let k = 0; k <= rows; k++) {
    best.push(new Array(n + 1).fill(Infinity));
    cut.push(new Array(n + 1).fill(0));
  }
  best[0][0] = 0;
  for (let k = 1; k <= rows; k++)
    for (let i = k; i <= n; i++)
      for (let j = k - 1; j < i; j++) {
        const v = Math.max(best[k - 1][j], rowW(j, i));
        // ties: prefer the earlier (longer last row reads better bottom-heavy) - fewer words on top
        if (v < best[k][i] - 1e-9) {
          best[k][i] = v;
          cut[k][i] = j;
        }
      }
  const starts: number[] = [];
  let i = n;
  for (let k = rows; k >= 1; k--) {
    const j = cut[k][i];
    starts.unshift(j);
    i = j;
  }
  return starts;
}

/**
 * Lays a line out for the rain animations: centred rows (1..3, the fewest that fit 86 % of the frame
 * width at the chosen size; shrunk only when even three rows do not fit), centred on textY.
 * `adv1[i]` is word i's advance at 1 px, `spaceEm` the space between words in em, `capEm` the cap height.
 */
export function rainFxLayout(adv1: number[], spaceEm: number, capEm: number, W: number, H: number, sizePct: number, textY: number, lift = 0): RainFxLayout {
  const n = adv1.length;
  let px = (sizePct / 100) * H;
  const maxW = 0.86 * W;
  const maxRows = Math.min(3, Math.max(1, n));
  let starts: number[] = [0];
  let rows = 1;
  for (rows = 1; rows <= maxRows; rows++) {
    starts = rainFxSplit(adv1.map((a) => a * px), spaceEm * px, rows);
    if (widest(adv1, spaceEm, starts, px) <= maxW) break;
  }
  if (rows > maxRows) {
    rows = maxRows;
    starts = rainFxSplit(adv1, spaceEm, rows);
    px = Math.min(px, maxW / Math.max(1e-6, widest(adv1, spaceEm, starts, 1)));
  }
  rows = starts.length;
  const cap = capEm * px;
  const lineH = cap * 1.55;
  // never taller than 62 % of the frame
  if (rows * lineH > 0.62 * H) {
    const k = (0.62 * H) / (rows * lineH);
    px *= k;
  }
  const capF = capEm * px;
  const lh = capF * 1.55;
  const cy = (textY / 100) * H - lift * capF;
  const words: RainFxPlaced[] = [];
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (let r = 0; r < rows; r++) {
    const a = starts[r];
    const b = r + 1 < rows ? starts[r + 1] : n;
    let rw = 0;
    for (let i = a; i < b; i++) rw += adv1[i] * px;
    rw += spaceEm * px * Math.max(0, b - a - 1);
    let x = W / 2 - rw / 2;
    const y = cy + (r - (rows - 1) / 2) * lh;
    for (let i = a; i < b; i++) {
      const w = adv1[i] * px;
      words.push({ x: x + w / 2, y, w, row: r });
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x + w);
      x += w + spaceEm * px;
    }
    box.y0 = Math.min(box.y0, y - capF / 2);
    box.y1 = Math.max(box.y1, y + capF / 2);
  }
  return { px, cap: capF, words, rows, box };
}

function widest(adv1: number[], spaceEm: number, starts: number[], px: number): number {
  let m = 0;
  for (let r = 0; r < starts.length; r++) {
    const a = starts[r];
    const b = r + 1 < starts.length ? starts[r + 1] : adv1.length;
    let w = 0;
    for (let i = a; i < b; i++) w += adv1[i] * px;
    w += spaceEm * px * Math.max(0, b - a - 1);
    m = Math.max(m, w);
  }
  return m;
}
