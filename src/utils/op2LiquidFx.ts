/**
 * ourplaylist v2, v19+ (2026-12-25, the user's asks): lyric effects on top of the style, each off by
 * default (so every existing save looks exactly as before) and drawn by one code path for the live
 * preview and the export (ourplaylist2Renderer.ts -> op2LiquidFxRender.ts). This file is the pure,
 * DOM-free part: settings, timing and shapes, unit-tested in op2LiquidFx.test.ts.
 *
 *  1. Word extend (v22 rebuild, the user's clip 1000033660, 1280x720 30 fps, measured frame by frame:
 *     work/op2fx/spec.md): on a genuinely long-held word the word is laid out again as one row with
 *     its vowel repeated ("MAAAAAAAAAN"), all letters at full opacity and tightly spaced, the row's
 *     first letter lands at 69 % of the width (the rest cut off by the right edge), the row scrolls
 *     left at a steady ~5.9 letters a second, then brakes to a stop with its last letter ending at 84 %
 *     of the width. It only triggers on a word held >= 1.2 s AND > 2.5x the song's median word.
 *  2. Word pop: on a big / emphasised word the word springs in and one echo copy of it scales out
 *     and fades (v22: one copy, no particles).
 *  3. Liquid text v2 (v23 rebuild, see section 3 below): the letters stay intact and readable; liquid
 *     in the letter's own colour grows out of the bottom edge of a stroke (a bead, a thinning neck, a
 *     rounded drop that lets go, falls and fades while the stub springs back), the letter sagging only
 *     ~2 % of a cap and recovering. Every drip completes before its text leaves; the first one lands on
 *     a random word / row / letter. Drawn by op2LiquidGl.ts (WebGL2) or, without it, on Canvas 2D from
 *     the same distance field (op2Liq2Cover).
 *
 * Removed in v21 (the user's ask): "Liquid drops" (added drip shapes) and "Liquid text v1" (melt);
 * saves that had Liquid drops on get Liquid text v2, Liquid text v1 is simply off.
 */

// ---- Settings ----------------------------------------------------------------------------------------

export type Op2FxTarget = 'big' | 'normal' | 'both';
export const OP2_FX_TARGETS: readonly Op2FxTarget[] = ['big', 'normal', 'both'];
export type Op2PopTarget = 'big' | 'all' | 'last';
export const OP2_POP_TARGETS: readonly Op2PopTarget[] = ['big', 'all', 'last'];
/** Which letter repeats: the last vowel ("loveeee", "maaaan", reference video 3) or the last letter ("mannnn"). */
export type Op2ExtendLetter = 'vowel' | 'last';
export const OP2_EXTEND_LETTERS: readonly Op2ExtendLetter[] = ['vowel', 'last'];
export interface Op2LiquidSettings {
  /** 1. Word extend. */
  extendOn: boolean;
  /** Only a word held (as sung) at least this long, s, can extend (reference: 1.2). */
  extendMinSec: number;
  /** ... and only when it is held more than this many times the song's median word (reference: 2.5). */
  extendRatio: number;
  /** Opacity of the repeated letters, % (the clip: 100, full). */
  extendAlpha: number;
  /** Scroll speed, % (100 = the clip, ~5.9 letters a second). */
  extendSpeed: number;
  /** Which letter repeats (the letters after it ride at the end of the row). */
  extendLetter: Op2ExtendLetter;
  /** 2. Word pop. */
  popOn: boolean;
  popTarget: Op2PopTarget;
  /** Burst size, %. */
  popSize: number;
  /** Length of the pop, ms. */
  popMs: number;
  /** 3. Liquid text v2: the letters themselves drip (see the header). */
  liq2On: boolean;
  liq2Target: Op2FxTarget;
  /** Pace, s: one drip lives OP2_LIQ2_LIFE_K x this (form, stretch, let go, fall), 1.02 = default (~1.6 s). */
  liq2Every: number;
  /** Drip length, % (100: about 1-1.5 caps when it lets go, longer from wider bottoms). */
  liq2Length: number;
  /** Longest a drip may get when it lets go, caps (v23). */
  liq2MaxLen: number;
  /** Drip width, % of the reference (the body narrows to about the letter's stroke). */
  liq2Width: number;
  /** v21/v22 only (the counter stretched into a hollow tube); v23 never warps the letter, kept so saves round-trip. */
  liq2Hollow: boolean;
  /** Drips at a time: 0 = Auto (by the line's length and energy), 1-4. */
  liq2Count: number;
  /** The next drip starts a little before the one before lets go (overlap) or only after it (sequential). */
  liq2Timing: Op2Liq2Timing;
}

export const OP2_LIQUID_DEFAULTS: Op2LiquidSettings = {
  extendOn: false,
  extendMinSec: 1.2,
  extendRatio: 2.5,
  extendAlpha: 100,
  extendSpeed: 100,
  extendLetter: 'vowel',
  popOn: false,
  popTarget: 'big',
  popSize: 100,
  popMs: 520,
  liq2On: false,
  liq2Target: 'both',
  liq2Every: 1.02,
  liq2Length: 100,
  liq2MaxLen: 2,
  liq2Width: 100,
  liq2Hollow: true,
  liq2Count: 0,
  liq2Timing: 'overlap',
};

function num(v: unknown, lo: number, hi: number, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
}
function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}
function pick<T extends string>(v: unknown, all: readonly T[], d: T): T {
  return typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : d;
}

/** Ranges of the numeric controls (panel sliders use the same). */
export const OP2_FX_RANGES = {
  extendMinSec: [0.5, 4],
  extendRatio: [1, 6],
  extendAlpha: [10, 100],
  extendSpeed: [40, 250],
  popSize: [30, 250],
  popMs: [200, 1500],
  liq2Every: [0.4, 3],
  liq2Length: [30, 200],
  liq2MaxLen: [0.5, 4],
  liq2Width: [40, 200],
} as const;

/** The liquid / word-effect keys of a (migrated) save, clamped; anything missing = off / default. */
export function sanitizeOp2Liquid(r: Record<string, unknown>, D: Op2LiquidSettings = OP2_LIQUID_DEFAULTS): Op2LiquidSettings {
  const R = OP2_FX_RANGES;
  const n = (k: keyof typeof R, d: number, round = false) => {
    const v = num(r[k], R[k][0], R[k][1], d);
    return round ? Math.round(v) : v;
  };
  return {
    extendOn: bool(r.extendOn, D.extendOn),
    // v22: the word extend was rebuilt to the user's clip; the old trail keys (extendLength,
    // extendOpacity 50 %, extendMotion, extendFollow) are dropped, an old "held at least" under the
    // new floor is lifted to it (normal words must never extend)
    extendMinSec: r.extendRatio === undefined ? D.extendMinSec : n('extendMinSec', D.extendMinSec),
    extendRatio: n('extendRatio', D.extendRatio),
    extendAlpha: n('extendAlpha', D.extendAlpha),
    extendSpeed: n('extendSpeed', D.extendSpeed),
    extendLetter: pick(r.extendLetter, OP2_EXTEND_LETTERS, D.extendLetter),
    popOn: bool(r.popOn, D.popOn),
    popTarget: pick(r.popTarget, OP2_POP_TARGETS, D.popTarget),
    popSize: n('popSize', D.popSize),
    popMs: n('popMs', D.popMs, true),
    // v21: Liquid drops is gone; a save that had it on gets the letters dripping (Liquid text v2).
    // Liquid text v1 is gone too (its keys are dropped: the line is drawn in the style's normal layout).
    liq2On: bool(r.liq2On, D.liq2On) || r.dropsOn === true,
    liq2Target: pick(r.liq2Target, OP2_FX_TARGETS, D.liq2Target),
    liq2Every: n('liq2Every', D.liq2Every),
    liq2Length: n('liq2Length', D.liq2Length),
    liq2MaxLen: n('liq2MaxLen', D.liq2MaxLen),
    liq2Width: n('liq2Width', D.liq2Width),
    liq2Hollow: bool(r.liq2Hollow, D.liq2Hollow),
    liq2Count: Math.round(num(r.liq2Count, 0, 4, D.liq2Count)),
    liq2Timing: pick(r.liq2Timing, OP2_LIQ2_TIMINGS, D.liq2Timing),
  };
}

/** Whether any of the effects is on (off: the renderer takes its old path, byte for byte). */
export function op2FxAny(s: Pick<Op2LiquidSettings, 'extendOn' | 'popOn' | 'liq2On'>): boolean {
  return s.extendOn || s.popOn || s.liq2On;
}

export function op2FxTargets(target: Op2FxTarget, big: boolean): boolean {
  return target === 'both' || (target === 'big') === big;
}

/** Quick looks for the panel: the reference look of each liquid effect (colours, faces, layout). */
export const OP2_FX_PRESETS = {
  /** Liquid text v2 reference: near-black heavy sans on light grey, one drip a second. */
  liq2: {
    liq2On: true,
    liq2Target: 'both',
    liq2Every: 1.02,
    liq2Length: 100,
    liq2MaxLen: 2,
    liq2Width: 100,
    liq2Hollow: true,
    liq2Count: 0,
    liq2Timing: 'overlap',
    palette: 'custom',
    bgDark: '#262626',
    bgLight: '#F4F4F4',
    // with no inverts this puts the light colour behind the dark text
    startDark: true,
    invertOff: true,
    bigFont: 'archivo-black',
    bigCaps: true,
    // one heavy word on screen, shown whole (the reference)
    bigRule: 'all',
    reveal: 'word',
    fillOn: false,
    symbol: false,
    decoOn: false,
    stretchOn: false,
  },
} as const;

// ---- easing ------------------------------------------------------------------------------------------

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const easeOutCubic = (x: number) => 1 - (1 - clamp01(x)) ** 3;
export const easeInOutCubic = (x: number) => {
  const p = clamp01(x);
  return p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2;
};
export const smoothstep = (a: number, b: number, x: number) => {
  const p = clamp01((x - a) / (b - a || 1));
  return p * p * (3 - 2 * p);
};

/** Deterministic hash in [0, 1). */
export function fxHash(seed: number, a: number, b = 0): number {
  let h = (seed * 374761393 + a * 668265263 + b * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) % 100000) / 100000;
}

// ---- 1. Word extend ------------------------------------------------------------------------------------
//
// Measured on the user's clip (files/uploads/1000033660-d0e1fde9946a.mp4, 1280x720, 30 fps; the word
// "MAN" from 4.37 s of the earlier copy). Every frame the whole row moved by one rigid shift (column
// profile cross-correlation, work/op2fx/ref/track.py):
//  - frame 0: the row's first letter's ink starts at x = 881 px (68.8 % of the width), the next
//    letter is cut by the right edge; frame 1 is the same frame (a one-frame hold);
//  - frames 1-56: a steady 38 px a frame (0.196 of the repeated A's pitch: ~5.9 letters a second);
//  - frames 56-159: the speed falls as (1 - tau)^0.75 to a stop (measured 28 / 22.5 / 16 / 11.5 / 6
//    px a frame at tau 0.33 / 0.52 / 0.72 / 0.82 / 0.91; fitted within 1 px);
//  - stopped: the last letter (N) ends at x = 1069 px (83.5 %); 21 A's in the row; all letters at
//    full opacity, ink gaps ~1.2 % of the cap height (the A's sit almost touching);
//  - it stays put until the next word cuts in (no exit animation).

export const OP2_EXTEND_REF = {
  fps: 30,
  /** Frames the row holds still when the word lands. */
  hold0: 1,
  /** Frames at the steady speed, then frames braking. */
  cruise: 55,
  brake: 103,
  /** Braking speed curve: v = v0 (1 - tau)^brakePow. */
  brakePow: 0.75,
  /** Steady speed in pitches of the repeated letter per frame (38 / 194 px). */
  pitchPerFrame: 38 / 194,
  /** Where the row's first ink lands, and where its last ink stops, as fractions of the width. */
  startX: 881 / 1280,
  endX: 1069 / 1280,
  /** Ink gap between neighbouring letters, in caps. */
  gapCaps: 0.012,
} as const;

/** Distance (in steady-speed frames) the reference covers: cruise + brake / (1 + brakePow). */
const REF_DIST = OP2_EXTEND_REF.cruise + OP2_EXTEND_REF.brake / (1 + OP2_EXTEND_REF.brakePow);
/** Seconds of the reference motion (hold, cruise, brake). */
export const OP2_EXTEND_REF_SEC = (OP2_EXTEND_REF.hold0 + OP2_EXTEND_REF.cruise + OP2_EXTEND_REF.brake) / OP2_EXTEND_REF.fps;

/**
 * Fraction (0-1) of the row's travel covered `u` (0-1) of the way through its motion (after the
 * one-frame hold): the clip's steady run, then its braking curve. C1, P(0) = 0, P(1) = 1.
 */
export function op2ExtendProgress(u: number): number {
  const { cruise, brake, brakePow } = OP2_EXTEND_REF;
  const f = clamp01(u) * (cruise + brake);
  if (f <= cruise) return f / REF_DIST;
  const tau = (f - cruise) / brake;
  return (cruise + (brake * (1 - (1 - tau) ** (1 + brakePow))) / (1 + brakePow)) / REF_DIST;
}

/** Median of the song's words' sung lengths (s); 0 with no words. */
export function op2SongWordMedian(words: ReadonlyArray<{ start: number; sungEnd: number }>): number {
  const d = words.map((w) => w.sungEnd - w.start).filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (!d.length) return 0;
  const m = d.length >> 1;
  return d.length % 2 ? d[m] : (d[m - 1] + d[m]) / 2;
}

/**
 * Whether a word held `dur` s (as sung) extends: genuinely long only, at least `extendMinSec` AND more
 * than `extendRatio` x the song's median word (`median`, 0 = unknown: the floor alone decides).
 */
export function op2ExtendHeld(s: Pick<Op2LiquidSettings, 'extendMinSec' | 'extendRatio'>, dur: number, median: number): boolean {
  if (!(dur >= s.extendMinSec)) return false;
  return !(median > 0) || dur > s.extendRatio * median;
}

export interface Op2ExtendRow {
  /** Copies of the repeated letter in the row (the clip: 21). */
  count: number;
  /** Seconds after the word lands the row starts moving, and how long it moves. */
  delay: number;
  moveSec: number;
  /** px the row travels left (start -> stop). */
  travel: number;
}

/**
 * How the row of a held word runs. `hold`: s the word is held (sung); `pitch`: px between two copies of
 * the repeated letter; `baseW`: ink width of the word with the letter once; `startInk`: x where the
 * row's first ink lands; `endInk`: x where its last ink stops. A hold shorter than the clip's motion
 * (5.3 s) runs the same curve faster in time but at the same speed, so it simply holds fewer letters.
 */
export function op2ExtendRow(
  s: Pick<Op2LiquidSettings, 'extendSpeed'>,
  hold: number,
  pitch: number,
  baseW: number,
  startInk: number,
  endInk: number
): Op2ExtendRow {
  const R = OP2_EXTEND_REF;
  const k = Math.min(1, Math.max(0.05, hold) / OP2_EXTEND_REF_SEC);
  const delay = (R.hold0 / R.fps) * k;
  const moveSec = ((R.cruise + R.brake) / R.fps) * k;
  // travel at the clip's speed over that time, in px
  const want = R.pitchPerFrame * (s.extendSpeed / 100) * pitch * REF_DIST * k;
  // the row's length decides the travel exactly: start + row - end
  const fixed = startInk + baseW - endInk;
  const minCount = Math.max(2, Math.ceil(1 + (pitch * 0.5 - fixed) / pitch));
  const count = Math.min(80, Math.max(minCount, Math.round(1 + (want - fixed) / pitch)));
  return { count, delay, moveSec, travel: fixed + (count - 1) * pitch };
}

/** px the row has moved left `dt` s after the word landed. */
export function op2ExtendShift(row: Op2ExtendRow, dt: number): number {
  if (!(dt > row.delay)) return 0;
  return row.travel * op2ExtendProgress((dt - row.delay) / Math.max(1e-6, row.moveSec));
}

/** Index of the letter that stretches in `word` (trailing punctuation already trimmed). */
export function op2ExtendIndex(word: string, mode: Op2ExtendLetter): number {
  const cs = Array.from(word);
  if (!cs.length) return -1;
  if (mode === 'vowel') {
    for (let i = cs.length - 1; i >= 0; i--) if (/[aeiouyáéíóúàèìòùäëïöüâêîôûåæøœ]/i.test(cs[i])) return i;
  }
  return cs.length - 1;
}

// ---- 2. Word pop ----------------------------------------------------------------------------------------

export interface Op2PopFrame {
  /** Scale of the word itself (springs in). */
  scale: number;
  /** The one echo copy (v22: exactly one; null once it has faded). */
  echoes: Array<{ scale: number; alpha: number }>;
}

/** Word pop at time t: the word springs in, ONE echo copy of it scales out and fades (no particles). */
export function op2PopFrame(s: Pick<Op2LiquidSettings, 'popSize' | 'popMs'>, start: number, t: number): Op2PopFrame | null {
  const d = s.popMs / 1000;
  const p = (t - start) / d;
  if (p < 0 || p >= 1) return null;
  const k = s.popSize / 100;
  // the word springs in: 0.72 -> overshoot ~1.07 -> 1
  const scale = 1 - 0.28 * k * Math.exp(-6 * p) * Math.cos(9.5 * p);
  const e = easeOutCubic(p);
  const alpha = 0.55 * (1 - p) ** 1.4;
  return { scale, echoes: alpha > 0.002 ? [{ scale: 1 + 0.16 * k * e * 1.6, alpha }] : [] };
}

// ---- shared: where letters can drip -------------------------------------------------------------------

export interface Op2DripSite {
  /** Centre x of the drip, px (frame). */
  x: number;
  /** Width of the letter's bottom the drip pulls from (the stroke), px. */
  stroke: number;
  /** The letter's bottom at this spot, px (frame). */
  bottom: number;
  /** The letter has a counter just above its bottom here (D, U, Q, O ...): a hollow drip. */
  counter: boolean;
  /** Width of the letter's bottom the funnel pulls in (the whole round bottom of a U / O), px. */
  funnel: number;
  /** Cap height of the row the letter is in, px. */
  cap: number;
  /** Free space (no ink in the letter's row) left / right of the funnel, px (Infinity: none found). */
  gapL: number;
  gapR: number;
  /**
   * A foot (the bar of an L / E / Z, the flat bottom of a D's bowl next to its stem): only that bar
   * runs, the stem beside it stays put; `band` is how much of the letter above its bottom flows (px).
   * 0 for a stem or a round bottom (the lower half of the letter flows).
   */
  band: number;
  /** Width of the bottom that touches the baseline (the drip's root), px (v23). */
  contact: number;
  /** Thickness of the bottom stroke at the site (ink straight up from its bottom), px (v23). */
  wall: number;
  /** Word (FxRun.word) the letter belongs to; -1 unknown (v23: the first drip picks a random word). */
  word: number;
}

/**
 * Drip sites from the letters' bottom profile: `bottoms[i]` = the lowest ink row of column i (frame
 * px, NaN where the column is empty), `counters[i]` = that column has a gap above its bottom stroke.
 * A site is a run of columns that reach the baseline (within 4 % of the cap); its stroke is the run
 * widened to the columns within 18 % of the cap of the baseline, capped at 0.42 caps.
 */
export function op2DripSites(
  bottoms: ArrayLike<number>,
  counters: ArrayLike<number>,
  x0: number,
  colW: number,
  baseline: number,
  cap: number,
  /** Columns with any ink in the row (for the free space beside each funnel); optional. */
  inked?: ArrayLike<number>,
  /** Ink thickness of each column up from its bottom, px (tells a foot from a stem); optional. */
  walls?: ArrayLike<number>
): Op2DripSite[] {
  const n = bottoms.length;
  const near = (i: number, tol: number) => Number.isFinite(bottoms[i]) && bottoms[i] >= baseline - tol;
  const thick = (c: number) => (walls ? walls[c] > cap * 0.55 : false);
  const out: Op2DripSite[] = [];
  let i = 0;
  while (i < n) {
    if (!near(i, cap * 0.04)) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < n && near(j + 1, cap * 0.04)) j++;
    const next = j + 1;
    // a run with a stem and a thin bar (L, E, the flat bottom of D): only the bar drips
    let foot = false;
    if (walls) {
      let hasThick = false;
      let bi = -1;
      let bj = -2;
      for (let c = i; c <= j; c++) {
        if (thick(c)) {
          hasThick = true;
          continue;
        }
        let e = c;
        while (e + 1 <= j && !thick(e + 1)) e++;
        if (e - c > bj - bi) {
          bi = c;
          bj = e;
        }
        c = e;
      }
      // thick on both sides of the thin part is a bowl (U, D, O, Q: the whole bottom flows, like the
      // reference); thick on one side only is a bar beside a stem (L, E)
      const thickL = bi > i;
      const thickR = bj < j;
      if (hasThick && !(thickL && thickR) && (bj - bi + 1) * colW >= cap * 0.15) {
        i = bi;
        j = bj;
        foot = true;
      }
    }
    // a long flat bottom (the bar of a z, an E) is a foot too: a drip runs from its middle, the
    // rest of the bar stays (the letter stays readable)
    if (!foot && walls && (j - i + 1) * colW > cap * 0.42) {
      let anyThick = false;
      for (let c = i; c <= j; c++) if (thick(c)) anyThick = true;
      if (!anyThick) foot = true;
    }
    // a foot drips from where it is only the bar (not where a stem or a diagonal joins it)
    let barWall = 0;
    if (foot && walls) {
      let mn = Infinity;
      for (let c = i; c <= j; c++) mn = Math.min(mn, walls[c]);
      const lim = mn * 1.6 + 1;
      let bi = i;
      let bj = i - 1;
      for (let c = i; c <= j; c++) {
        if (walls[c] > lim) continue;
        let e = c;
        while (e + 1 <= j && walls[e + 1] <= lim) e++;
        if (e - c > bj - bi) {
          bi = c;
          bj = e;
        }
        c = e;
      }
      if (bj >= bi) {
        i = bi;
        j = bj;
      }
      barWall = mn;
    }
    const ok = (c: number, tol: number) => near(c, tol) && !(foot && thick(c)) && !(foot && walls && walls[c] > barWall * 1.6 + 1);
    const mid = (i + j) / 2;
    let a = i;
    let b = j;
    while (a - 1 >= 0 && ok(a - 1, cap * 0.18)) a--;
    while (b + 1 < n && ok(b + 1, cap * 0.18)) b++;
    let stroke = (b - a + 1) * colW;
    let maxWall = 0;
    if (foot && walls) for (let c = i; c <= j; c++) maxWall = Math.max(maxWall, walls[c]);
    if (foot) stroke = maxWall;
    const maxStroke = cap * 0.42;
    if (stroke > maxStroke) stroke = maxStroke;
    stroke = Math.max(stroke, cap * 0.12);
    let cnt = 0;
    let all = 0;
    const r = Math.max(1, Math.round(stroke / colW / 3));
    for (let c = Math.max(0, Math.round(mid) - r); c <= Math.min(n - 1, Math.round(mid) + r); c++) {
      all++;
      if (counters[c]) cnt++;
    }
    let bot = -Infinity;
    for (let c = i; c <= j; c++) bot = Math.max(bot, bottoms[c]);
    // the funnel: the columns within 0.3 caps of the baseline (a round bottom pulls in wide)
    let fa = i;
    let fb = j;
    while (fa - 1 >= 0 && ok(fa - 1, cap * 0.3)) fa--;
    while (fb + 1 < n && ok(fb + 1, cap * 0.3)) fb++;
    const fl = Math.min(mid - fa + 0.5, fb - mid + 0.5) * 2 * colW;
    const funnel = foot ? Math.max(cap * 0.15, Math.min((j - i + 1) * colW * 0.55, cap * 0.38)) : Math.max(stroke, Math.min(fl, cap * 0.95));
    const cx = x0 + (mid + 0.5) * colW;
    // free space beside the funnel: the first inked column outside it, each side
    let gapL = Infinity;
    let gapR = Infinity;
    if (inked) {
      const lEdge = cx - funnel / 2;
      const rEdge = cx + funnel / 2;
      for (let c = Math.floor((lEdge - x0) / colW) - 1; c >= 0; c--) {
        if (inked[c]) {
          gapL = Math.max(0, lEdge - (x0 + (c + 1) * colW));
          break;
        }
      }
      for (let c = Math.ceil((rEdge - x0) / colW) + 1; c < n; c++) {
        if (inked[c]) {
          gapR = Math.max(0, x0 + c * colW - rEdge);
          break;
        }
      }
    }
    const band = foot ? Math.min(cap * 0.62, Math.max(cap * 0.2, barWall * 2.2)) : 0;
    const contact = Math.max(colW, (j - i + 1) * colW);
    // the bottom stroke's thickness under the root: the thinnest of the middle columns
    let wall = cap * 0.3;
    if (walls) {
      wall = Infinity;
      const c0 = Math.max(i, Math.round(mid - (j - i) * 0.25));
      const c1 = Math.min(j, Math.round(mid + (j - i) * 0.25));
      for (let c = c0; c <= c1; c++) if (walls[c] > 0) wall = Math.min(wall, walls[c]);
      if (!Number.isFinite(wall)) wall = cap * 0.1;
    }
    out.push({ x: cx, stroke, bottom: bot, counter: all > 0 && cnt / all >= 0.5, funnel, cap, gapL, gapR, band, contact, wall, word: -1 });
    i = Math.max(j + 1, next);
  }
  // two sites whose funnels overlap (the bowl of a Q and its tail) are one letter's bottom: keep the
  // wider one, so a drip never pulls a thin bit beside a bowl and no two warps fight over one place
  return out.filter((a) => !out.some((b) => b !== a && Math.abs(b.x - a.x) < (a.funnel + b.funnel) / 2 && (b.funnel > a.funnel || (b.funnel === a.funnel && b.x < a.x))));
}

// ---- 3. Liquid text v2 (v23 rebuild, the user's photos of v22: "it pulls the word but messes up the
// words too much and ruins it") ----------------------------------------------------------------------
//
// v21/v22 warped the lower half of a letter (its bowl, its counter, a whole stem) down 4-7 caps, so an
// "a" tore into a teardrop, an "h" stem became a column down the frame and a "y" descender a dashed
// bar. v23: the LETTER STAYS AS IT IS. A drip is liquid that grows out of the bottom edge of a stroke:
//  - form: a bead swells at the bottom of the stroke (a smooth metaball join with the letter's edge);
//  - stretch: its weight pulls it down, slowly then faster, a neck thins between the letter and the
//    bead; the letter's bottom sags a little (at most ~2 % of a cap) under the weight;
//  - let go: the neck pinches through, the drop (a rounded teardrop) falls on, accelerating, and fades
//    out; the stub left on the letter springs back up into it and the sag recovers;
//  - clean: the letter is exactly itself again before the drip's life ends.
// The shape is a signed-distance field (a rounded "ground" box along the letter's bottom edge, the
// stub, the thread and the bead, joined by a smooth minimum) in px, so its edges are anti-aliased at
// any size, it is a pure function of (time, seed) - preview == export - and continuous in time (no
// flicker, no steps). Its colour is the letter's own, read just above the root. One lifetime per drip
// is planned so it always finishes before the text leaves (op2Liq2Plan); the first drip of a line
// lands on a random word / row / letter (seeded), not the first word.

/** Life of one drip (form, stretch, let go, fall + fade, stub back in), as a multiple of Drip pace. */
export const OP2_LIQ2_LIFE_K = 1.6;
/** Seconds one drip lives at Drip pace `pace` s (1.02 = the default: ~1.6 s). */
export function op2Liq2Life(pace: number): number {
  return OP2_LIQ2_LIFE_K * Math.max(0.2, pace);
}
/** Phases, as fractions of the life: formed, lets go, stub back in, the drop starts fading. */
export const OP2_LIQ2_PHASE = { form: 0.2, detach: 0.6, retract: 0.84, fade: 0.68 } as const;
/** A drip is started only when at least this share of a full life fits before the text leaves. */
export const OP2_LIQ2_MIN_LIFE = 0.5;
/** Most the letter's bottom sags under a drip, caps (it recovers by the end). */
export const OP2_LIQ2_SAG = 0.022;
/** Drip length when it lets go, caps at 100 % (a narrow stem .. a wide round bottom). */
export const OP2_LIQ2_LEN_MIN = 0.95;
export const OP2_LIQ2_LEN_MAX = 1.55;
/** Seconds between frames the drip must have finished by before its text leaves. */
const END_MARGIN = 1 / 30;

/** Smooth (Catmull-Rom, C1) reading of a frame table at fractional frame x, clamped to its ends. */
export function op2TableSmooth(tab: readonly number[], x: number): number {
  const n = tab.length;
  if (x <= 0) return tab[0];
  if (x >= n - 1) return tab[n - 1];
  const i = Math.floor(x);
  const f = x - i;
  const p0 = tab[Math.max(0, i - 1)];
  const p1 = tab[i];
  const p2 = tab[Math.min(n - 1, i + 1)];
  const p3 = tab[Math.min(n - 1, i + 2)];
  const f2 = f * f;
  const f3 = f2 * f;
  return 0.5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f2 + (-p0 + 3 * p1 - 3 * p2 + p3) * f3);
}

/**
 * Width of a drip's body at 100 % width, caps (the reference, side by side: an I's stem thins to ~0.62
 * of itself, a bowl - D, U, Q - narrows to a tube ~0.42 of its width), never wider than its funnel.
 */
export function op2Liq2BodyCaps(strokeCaps: number, funnelCaps: number): number {
  return Math.min(funnelCaps, Math.max(0.62 * strokeCaps, 0.42 * funnelCaps));
}

/**
 * The slenderest drip the reference shows, as length / body width: the I hangs 4.17 caps from a stem
 * 0.313 caps wide (Archivo Black, body 0.62 of it: 21.5x), with ~7 % slack so every reference letter
 * (I, D, U, Q) keeps its measured length. The 2026-12-26 fix (the user's @sp3d_up export, "one of the
 * biggest lyrics issues"): the length used to be in caps only, so a thin lower-case stem of a small
 * line (Onest / Coolvetica, stroke 0.10-0.17 caps) got the heavy capital's 4.2-6.7 caps too - a
 * hairline 50x longer than wide hanging from the first word towards the bottom of the frame for the
 * whole line. A drip is now never more slender than this, so a thin letter drips a short drop.
 */
export const OP2_LIQ2_MAX_SLENDER = 23;

/**
 * How long a letter's drip hangs before it lets go (caps, at 100 % length): wider letters hold more
 * (reference I 4.17 -> U 6.74), from the funnel's width in caps, and never more than
 * OP2_LIQ2_MAX_SLENDER x its body (`bodyCaps`, op2Liq2BodyCaps; a thin stem drips short); a seeded
 * +-10 % so no two are alike.
 */
export function op2Liq2Length(funnelCaps: number, vary = 0.5, bodyCaps = Infinity): number {
  const k = clamp01((funnelCaps - 0.3) / 0.45);
  const byWidth = OP2_LIQ2_LEN_MIN + (OP2_LIQ2_LEN_MAX - OP2_LIQ2_LEN_MIN) * k;
  const bySlender = bodyCaps > 0 ? OP2_LIQ2_MAX_SLENDER * bodyCaps : byWidth;
  return Math.min(byWidth, bySlender) * (0.9 + 0.2 * clamp01(vary));
}

/** What the drip shape needs of the letter's bottom at the site, px. */
export interface Op2Liq2Site {
  /** Width of the bottom that touches the baseline (where the drip's root sits). */
  contact: number;
  /** The stroke's width there. */
  stroke: number;
  /** How thick the bottom stroke is (ink straight up from the bottom). */
  wall: number;
  cap: number;
}

/**
 * The drip's shape at one moment, px, x from the drip's axis, y down from the letter's bottom (before
 * the sag). Three tapered capsules (centre y and radius at each end) and a ground box, joined by a
 * smooth minimum of radius k: the stub (root -> neck), the thread (neck -> the bead's top), the bead.
 */
export interface Op2Liq2Geom {
  /** Ground box along the letter's bottom edge: half width / half height (its bottom edge is y = 0). */
  gw: number;
  gh: number;
  /** Stub: from the root (inside the letter) down to the neck. */
  a0: number;
  ra0: number;
  a1: number;
  ra1: number;
  /** Thread: neck -> the bead's top. */
  n0: number;
  rn0: number;
  n1: number;
  rn1: number;
  /** Bead: its top -> its centre (a rounded teardrop). */
  b0: number;
  rb0: number;
  b1: number;
  rb1: number;
  /** Smooth-union radius (stub, thread and bead), and of the root's join with the letter's bottom. */
  k: number;
  kr: number;
  /** Opacity of the falling drop (the stub is always solid). */
  alpha: number;
  /** px the letter's bottom sags at the axis, and the half width of the sag. */
  sag: number;
  sagW: number;
  /** Lowest point (px below the bottom) and half width of the whole shape (its region). */
  reach: number;
  halfW: number;
  /** The drop has let go. */
  fallen: boolean;
}

const sstep = (a: number, b: number, x: number) => smoothstep(a, b, x);

/**
 * The drip's shape `u` (0-1) of the way through its life of `life` s, from a site, for a drip that is
 * `lenPx` long when it lets go; `widthK` = Drip width / 100. Null outside its life. Continuous in u
 * (every part moves and grows smoothly; the neck closes to zero before the drop is let go).
 */
export function op2Liq2Geom(u: number, site: Op2Liq2Site, lenPx: number, life: number, widthK = 1): Op2Liq2Geom | null {
  if (!(u > 0 && u < 1)) return null;
  const P = OP2_LIQ2_PHASE;
  const cap = Math.max(4, site.cap);
  const base = Math.max(1, Math.min(site.contact, site.stroke));
  const r0 = Math.min(0.14 * cap, Math.max(0.075 * cap, 0.42 * base)) * Math.max(0.4, widthK);
  // (never a needle: a thin stroke's root is still half the bead; above the bottom it is the letter's ink)
  const rr = Math.max(0.6, 0.65 * r0, Math.min(0.5 * site.contact, 0.45 * site.wall, 1.05 * r0));
  const k = 0.85 * r0;
  const gh = Math.max(0.5, Math.min(0.05 * cap, 0.45 * site.wall));
  const gw = Math.max(0.5 * site.contact, rr);
  const L = Math.max(lenPx, 3 * r0);
  // the root sits inside the letter (tangent to its bottom) and bulges out a little while it runs
  const rootIn = -rr;
  const rootOut = -0.45 * rr;
  const yc0 = 0.55 * r0;
  const ycd = L - 1.05 * r0;
  const tl = 1.3; // the bead's taper, in bead radii above its centre
  const stretchT = (P.detach - P.form) * life;
  // the drop's speed when it lets go (the stretch curve's end slope) and the fall's acceleration
  const vd = ((ycd - yc0) * 2.5) / Math.max(1e-3, stretchT);
  const tauE = (1 - P.detach) * life;
  const G = (2 * (0.35 * vd * tauE)) / Math.max(1e-6, tauE * tauE);
  const g: Op2Liq2Geom = {
    gw, gh, a0: 0, ra0: rr, a1: 0, ra1: 0, n0: 0, rn0: 0, n1: 0, rn1: 0, b0: 0, rb0: 0, b1: 0, rb1: 0,
    k, kr: Math.max(1, 0.4 * rr), alpha: 1, sag: 0, sagW: gw + 0.5 * r0, reach: 0, halfW: 0, fallen: false,
  };
  const neckAt = (a0: number, top: number) => a0 + (top - a0) * 0.42;
  if (u < P.detach) {
    let yc: number;
    let rb: number;
    let a0: number;
    let rm: number;
    if (u < P.form) {
      const f = sstep(0, P.form, u);
      rb = r0 * f;
      yc = 0.55 * rb;
      a0 = rootIn + (rootOut - rootIn) * f;
      rm = Math.min(rr, rb) * 0.8;
    } else {
      const s = (u - P.form) / (P.detach - P.form);
      const gs = (s * s + s * s * s) / 2;
      yc = yc0 + (ycd - yc0) * gs;
      rb = r0 * (1 + 0.06 * s);
      a0 = rootOut;
      // the neck thins as it stretches and pinches through at the moment it lets go
      rm = Math.min(rr, rb) * (0.8 - 0.3 * s) * (1 - sstep(0.55, 1, s));
    }
    const yT = yc - tl * rb;
    const yM = neckAt(a0, yT);
    Object.assign(g, { a0, ra0: rr, a1: yM, ra1: rm, n0: yM, rn0: rm, n1: yT, rn1: 0.5 * rb, b0: yT, rb0: 0.5 * rb, b1: yc, rb1: rb });
  } else {
    // let go: the drop falls on, accelerating, and fades; the stub springs back into the letter
    g.fallen = true;
    const tau = (u - P.detach) * life;
    const fallD = vd * tau + 0.5 * G * tau * tau;
    const rbd = r0 * 1.06;
    const rb = rbd * (1 - 0.18 * sstep(P.detach, 1, u));
    const yc = ycd + fallD;
    const yT = yc - tl * rb;
    const yMd = neckAt(rootOut, ycd - tl * rbd);
    // the thread left on the drop contracts into it, its broken end rounding off
    const easeQ = (x: number) => 1 - (1 - clamp01(x)) ** 2;
    const c = easeQ(tau / Math.max(1e-3, 0.22 * life));
    const top = yMd + fallD + (yT - (yMd + fallD)) * c;
    const e = easeQ((u - P.detach) / (P.retract - P.detach));
    const a0 = rootOut + (rootIn - rootOut) * e;
    const yS = yMd + (a0 - yMd) * e;
    const rs = rr * 0.6 * sstep(0, 0.3, e);
    Object.assign(g, {
      a0, ra0: rr, a1: yS, ra1: rs,
      n0: top, rn0: 0.5 * rb * 0.5 * c, n1: yT, rn1: 0.5 * rb,
      b0: yT, rb0: 0.5 * rb, b1: yc, rb1: rb,
      alpha: 1 - sstep(P.fade, 1, u),
    });
  }
  const sagK = Math.min(1.3, Math.max(0.5, L / (1.3 * cap)));
  g.sag = OP2_LIQ2_SAG * cap * sagK * (sstep(P.form, P.detach, u) - sstep(P.detach, P.retract, u));
  g.reach = Math.max(g.b1 + g.rb1, g.a1 + g.ra1) + g.sag + k + 2;
  g.halfW = Math.max(g.gw, g.ra0, g.rb1, g.sagW) + k + 2;
  return g;
}

/** Distance to a vertical tapered capsule from (0, y0) radius r0 to (0, y1) radius r1 (iq's uneven capsule). */
function sdCap(x: number, y: number, y0: number, r0: number, y1: number, r1: number): number {
  const h = y1 - y0;
  const px = Math.abs(x);
  const py = y - y0;
  if (!(h > Math.abs(r0 - r1) + 1e-4)) return Math.min(Math.hypot(px, py) - r0, Math.hypot(px, y - y1) - r1);
  const b = (r0 - r1) / h;
  const a = Math.sqrt(1 - b * b);
  const kk = -b * px + a * py;
  if (kk < 0) return Math.hypot(px, py) - r0;
  if (kk > a * h) return Math.hypot(px, py - h) - r1;
  return a * px + b * py - r0;
}
function sdRoundBox(x: number, y: number, hw: number, hh: number, r: number): number {
  const qx = Math.abs(x) - hw + r;
  const qy = Math.abs(y) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / Math.max(k, 1e-6);
  return Math.min(a, b) - h * h * k * 0.25;
}

/**
 * Coverage (0-1, anti-aliased over ~1 px) of the drip at (x, y), px from the drip's axis and the
 * letter's bottom (before the sag). The same field as the WebGL shader (op2LiquidGl.ts FS_LIQ) - the
 * Canvas 2D path and the tests draw it with this. Above the (sagged) bottom the drip only shows where
 * the letter itself has ink (`letterA`, its coverage there: the root's join is inside the letter and
 * fills its anti-aliased edge, nothing sticks out beside a round bottom); below it, everywhere.
 */
export function op2Liq2Cover(g: Op2Liq2Geom, x: number, y: number, letterA = 0): number {
  const yy = y - g.sag * (1 - sstep(0.5 * g.sagW, g.sagW, Math.abs(x)));
  const dBox = sdRoundBox(x, yy + g.gh, g.gw, g.gh, Math.min(g.gw, g.gh) * 0.9);
  const dA = sdCap(x, yy, g.a0, g.ra0, g.a1, g.ra1);
  const dN = sdCap(x, yy, g.n0, g.rn0, g.n1, g.rn1);
  const dB = sdCap(x, yy, g.b0, g.rb0, g.b1, g.rb1);
  const stub = smin(dBox, dA, g.kr);
  const all = smin(stub, smin(dN, dB, 0.5 * g.k), g.k);
  const cv = (d: number) => clamp01(0.5 - d);
  const c = Math.max(cv(stub), g.alpha * cv(all));
  return c * Math.max(clamp01(yy + 0.5), clamp01(2 * letterA));
}

/**
 * How far down (px) the letter's own pixels at (x, y) are drawn under drip `g` (x from the axis, y
 * from the letter's bottom, `cap` its cap): the bottom ~0.4 cap sags by up to g.sag in a small window
 * around the drip, nothing above moves. The shader (op2LiquidGl.ts sagAt) does the same.
 */
export function op2Liq2SagAt(g: Op2Liq2Geom, x: number, y: number, cap: number): number {
  if (!(g.sag > 0)) return 0;
  return g.sag * (1 - sstep(0.5 * g.sagW, g.sagW, Math.abs(x))) * sstep(-0.4 * cap, -0.08 * cap, y);
}

/** "Drips at a time": 0 = Auto (by the line's length and energy), else 1-4. */
export const OP2_LIQ2_COUNTS = [0, 1, 2, 3, 4] as const;
export type Op2Liq2Timing = 'overlap' | 'sequential';
export const OP2_LIQ2_TIMINGS: readonly Op2Liq2Timing[] = ['overlap', 'sequential'];
/** One after another: the next drip starts this long (s, at pace 1) after the one before is gone. */
export const OP2_LIQ2_REST = 0.12;

/**
 * Auto "drips at a time": 1 for a word or a short line, more for longer lines, one more for a fast
 * (energetic) line; never more drips than letters that can drip, at most 4.
 */
export function op2Liq2AutoCount(letters: number, wordsPerSec: number): number {
  let n = letters <= 8 ? 1 : letters <= 15 ? 2 : letters <= 24 ? 3 : 4;
  if (wordsPerSec >= 3.2 && letters > 4) n++;
  return Math.max(1, Math.min(4, n, letters));
}

/** Deterministic 32-bit hash of a string (the line's text seeds its drips). */
export function op2TextHash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1000003;
}

export interface Op2Liq2Planned {
  /** Index of the site (letter) that drips. */
  site: number;
  /** Start (s), life (s) and length when it lets go (caps). */
  start: number;
  life: number;
  len: number;
  /** When it lets go, and when it is gone and the letter clean again (s). */
  detach: number;
  end: number;
}

/**
 * The drips of a line (or a big word's screen) from t0 up to t: `count` lanes at once, each drip on a
 * letter picked pseudo-randomly (seeded by the line, so preview == export, any frame on its own), never
 * the letter that dripped just before nor one whose drip is still running.
 *  - The FIRST drip lands on a random word of the line (`words`: their ids and when each is fully on
 *    screen) and a random letter of it - any word, any row - a beat after that word is in.
 *  - Every drip lives its whole life before the text leaves (`end`): with less time left it is shorter
 *    and smaller, with too little (under half a life) none starts.
 *  - Overlap slightly: the next drip in a lane starts as the one before lets go; one after another:
 *    once it is gone (the letter clean) plus a short rest.
 */
export function op2Liq2Plan(
  sites: ReadonlyArray<{ funnelCaps: number; word?: number; /** Body width, caps (op2Liq2BodyCaps); caps the length. */ bodyCaps?: number }>,
  t0: number,
  t: number,
  opts: {
    count: number;
    timing: Op2Liq2Timing;
    pace: number;
    lengthPct: number;
    /** Longest a drip may get when it lets go, caps (default 2). */
    maxLen?: number;
    seed: number;
    /**
     * Sites (in reading order) on screen at a drip's start time (a line that grows word by word): a
     * drip only picks from those, so a letter that came in later never changes an earlier pick.
     * Default: all.
     */
    avail?: (start: number) => number;
    /** When the text leaves the screen, s (default: never). */
    end?: number;
    /** The line's words: site.word ids and when each is fully on screen (s). */
    words?: ReadonlyArray<{ id: number; land: number }>;
  }
): Op2Liq2Planned[] {
  const out: Op2Liq2Planned[] = [];
  const N = sites.length;
  if (!N || !(t >= t0)) return out;
  const P = OP2_LIQ2_PHASE;
  const pace = Math.max(0.2, opts.pace);
  const life0 = op2Liq2Life(pace);
  const tEnd = Number.isFinite(opts.end) ? (opts.end as number) : Infinity;
  const fit = (start: number) => {
    const room = tEnd - END_MARGIN - start;
    return room >= life0 ? life0 : room >= OP2_LIQ2_MIN_LIFE * life0 ? room : 0;
  };
  const L = opts.lengthPct / 100;
  const maxLen = Math.max(0.3, opts.maxLen ?? 2);
  const lenOf = (site: number, g: number, life: number) =>
    Math.min(maxLen, op2Liq2Length(sites[site].funnelCaps, fxHash(opts.seed, 401 + g, site), sites[site].bodyCaps) * L) * (life / life0) ** 1.2;
  const nAt = (start: number) => Math.max(1, Math.min(N, Math.round(opts.avail ? opts.avail(start) : N)));
  // -- the first drip: a random word, a random letter of it
  const delay = (0.05 + 0.2 * fxHash(opts.seed, 31)) * pace;
  let first: { site: number; start: number } | null = null;
  const words = opts.words && opts.words.length ? opts.words : null;
  if (words) {
    const order = words.map((_, i) => i).sort((a, b) => fxHash(opts.seed, 57 + a) - fxHash(opts.seed, 57 + b) || a - b);
    let floor = -Infinity;
    for (const wi of order) {
      const w = words[wi];
      const s = Math.max(t0, w.land + delay, floor);
      // not decided yet: nothing has started (whatever it turns out to be, it starts after t)
      if (s > t) return out;
      if (!fit(s)) continue;
      const cand: number[] = [];
      for (let i = 0; i < N; i++) if (sites[i].word === w.id) cand.push(i);
      if (!cand.length) {
        // a word with nothing to drip from (all descenders): the next pick starts no earlier
        floor = s;
        continue;
      }
      first = { site: cand[Math.floor(fxHash(opts.seed, 73) * cand.length) % cand.length], start: s };
      break;
    }
    if (!first) return out;
  } else {
    const s = t0 + delay;
    if (s > t || !fit(s)) return out;
    const n = nAt(s);
    first = { site: Math.floor(fxHash(opts.seed, 73) * n) % n, start: s };
  }
  // -- the lanes
  const lanes = Math.max(1, Math.min(4, Math.round(opts.count), opts.avail ? 4 : N));
  const next: number[] = [];
  for (let i = 0; i < lanes; i++) next.push(first.start + (life0 * P.detach * i) / lanes);
  let prev = -1;
  for (let g = 0; g < 4000; g++) {
    let li = 0;
    for (let i = 1; i < lanes; i++) if (next[i] < next[li]) li = i;
    const start = next[li];
    if (!(start <= t)) break;
    const life = fit(start);
    if (!life) {
      next[li] = Infinity;
      continue;
    }
    let site: number;
    if (g === 0) site = first.site;
    else {
      // letters whose drip is still running at this moment, and the one just before, are skipped
      const busy = new Set<number>();
      for (let j = out.length - 1; j >= 0 && j >= out.length - 8; j--) if (out[j].end > start) busy.add(out[j].site);
      const n = nAt(start);
      const free: number[] = [];
      for (let q = 0; q < n; q++) if (q !== prev && !busy.has(q)) free.push(q);
      // a one-letter word drips again and again; otherwise, with nothing free, the lane waits until a
      // running drip is gone
      const pool = free.length ? free : n === 1 && !busy.has(0) ? [0] : [];
      if (!pool.length) {
        let soon = Infinity;
        for (const o of out) if (o.end > start) soon = Math.min(soon, o.end);
        next[li] = soon + 1e-6;
        continue;
      }
      site = pool[Math.floor(fxHash(opts.seed, 977 + g, lanes) * pool.length) % pool.length];
    }
    const len = lenOf(site, g, life);
    out.push({ site, start, life, len, detach: start + life * P.detach, end: start + life });
    prev = site;
    next[li] = opts.timing === 'overlap' ? start + life * P.detach : start + life + OP2_LIQ2_REST * pace;
  }
  return out;
}
