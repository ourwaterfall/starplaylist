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
 *  3. Liquid text v2 (v21 rebuild): the reference clip liquid-text-v2-ref.mp4 (2160x3840, 30 fps),
 *     measured frame by frame (work/liquid/spec.md). The LETTERS THEMSELVES flow: one drip at a time,
 *     a new one every 30.5 frames (1.02 s), each from the bottom of a different letter. The lower part
 *     of the letter (its bottom stroke and, on D / U / Q / O, its counter) is pulled down and narrowed
 *     towards the drip's axis, stretching ever faster (tip depth table below, 3.95 caps after 30.5
 *     frames); in the last 4 frames a neck thins to nothing 0.6 caps under the letter and the lower part
 *     - the same letter material, a stretched counter showing as a hollow - falls away as a spindle,
 *     accelerating and stretching, while the stub left on the letter springs back into the letter's
 *     own shape. Drawn by op2LiquidGl.ts as a displacement (inverse warp) of the text's own pixels.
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
  /** Pace: seconds one drip takes from start to letting go, for a mid-width letter (1.02 = the reference). */
  liq2Every: number;
  /** Drip length, % (100 = reference: 4.2 caps from a narrow stem up to 6.7 from a wide round letter when it lets go). */
  liq2Length: number;
  /** Drip width, % of the reference (the body narrows to about the letter's stroke). */
  liq2Width: number;
  /** The letter's counter (D, U, Q, O ...) stretches with the drip into a hollow tube (reference); off: only the letter's bottom stroke runs, the drips are solid. */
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
  /** Thickness of the letter's bottom stroke at the site, px (0 = unknown). */
  wall: number;
  /** Height of the enclosed counter above that stroke, px (0 = no counter: solid drip). */
  counterH: number;
  /** Half-width of that counter at its widest near the site, px (0 = no counter). */
  counterW: number;
  /**
   * Free space from the axis to the nearest ink of a DIFFERENT letter (left / right), px
   * (Infinity: none): the drip's meniscus never reaches past it.
   */
  nearL: number;
  nearR: number;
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
  walls?: ArrayLike<number>,
  /** Height of the enclosed counter above each column's bottom stroke, px (0 = none); optional. */
  gaps?: ArrayLike<number>,
  /** Half-width of that counter at its widest, px (0 = none); optional. */
  cHalf?: ArrayLike<number>,
  /** Ink component (letter) id of each column's lowest ink pixel (tells a neighbour from the letter); optional. */
  comp?: ArrayLike<number>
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
    let nearL = Infinity;
    let nearR = Infinity;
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
      if (comp) {
        const id = comp[Math.min(n - 1, Math.max(0, Math.round(mid)))];
        if (id >= 0) {
          for (let c = Math.floor((lEdge - x0) / colW); c >= 0; c--) {
            if (inked[c] && comp[c] !== id) {
              nearL = Math.max(0, cx - (x0 + (c + 1) * colW));
              break;
            }
          }
          for (let c = Math.ceil((rEdge - x0) / colW); c < n; c++) {
            if (inked[c] && comp[c] !== id) {
              nearR = Math.max(0, x0 + c * colW - cx);
              break;
            }
          }
        }
      }
    }
    const band = foot ? Math.min(cap * 0.62, Math.max(cap * 0.2, barWall * 2.2)) : 0;
    // the bottom stroke's own thickness and the enclosed counter's size over the site's core columns
    const med = (src: ArrayLike<number> | undefined, only: (c: number) => boolean) => {
      if (!src) return 0;
      const vs: number[] = [];
      for (let c = Math.max(0, Math.round(mid) - r); c <= Math.min(n - 1, Math.round(mid) + r); c++) {
        if (only(c) && src[c] > 0) vs.push(src[c]);
      }
      if (!vs.length) return 0;
      vs.sort((p, q) => p - q);
      return vs[vs.length >> 1];
    };
    const wall = med(walls, () => true);
    const hasCounter = all > 0 && cnt / all >= 0.5 && !foot;
    const counterH = hasCounter ? med(gaps, (c) => counters[c] > 0) : 0;
    const counterW = hasCounter ? med(cHalf, (c) => counters[c] > 0) : 0;
    out.push({
      x: cx,
      stroke,
      bottom: bot,
      counter: hasCounter,
      funnel,
      cap,
      gapL,
      gapR,
      band,
      wall,
      counterH,
      counterW,
      nearL,
      nearR,
    });
    i = Math.max(j + 1, next);
  }
  // two sites whose funnels overlap (the bowl of a Q and its tail) are one letter's bottom: keep the
  // wider one, so a drip never pulls a thin bit beside a bowl and no two warps fight over one place
  return out.filter((a) => !out.some((b) => b !== a && Math.abs(b.x - a.x) < (a.funnel + b.funnel) / 2 && (b.funnel > a.funnel || (b.funnel === a.funnel && b.x < a.x))));
}

// ---- 3. Liquid text v2: the reference drip (timing) -----------------------------------------------------
//
// Measured on liquid-text-v2-ref.mp4 at 2160x3840, 30 fps (work/liquid2/spec.md), cap = 248 px:
//  - drips start at frames 2 (I), 32 (D), 61 (U), 96 (Q) and let go at 34, 67, 100, 128: each next
//    drip starts 83-94 % of the way through the one before ("overlap slightly");
//  - every drip grows along one curve (tip depth vs frames, below) but hangs longer from a wider
//    letter: it lets go at 4.17 caps (I), 5.35 (D), 6.74 (U), ~6.6 (Q);
//  - at that moment the neck has thinned away between 0.1 and 0.26 of that length: the stub left on
//    the letter is 0.1 of it long and shrinks back over ~15 frames, the drop's top is at 0.26 of it and
//    falls on one curve scaled by the drip's length (bigger drips fall faster).

/** Reference frame rate the drip was measured at. */
export const OP2_LIQ2_FPS = 30;
/**
 * When the first drip starts relative to the text landing, s at pace 1. The reference starts 2 frames
 * after; v22 (the user: "when a line comes in it takes forever before dripping") starts it 4 frames
 * BEFORE, so the drip is already bulging on the frame the text lands (its first frames barely move:
 * 0.08 caps at landing, 0.15 caps 0.1 s later) and the rest of its timing is the reference's.
 */
export const OP2_LIQ2_LEAD = -4 / 30;
/**
 * Tip depth below the letter's bottom, caps, frame by frame from the drip's start (the I, frames
 * 2-33; continued past 4.2 caps with the D's and U's measured steps).
 */
export const OP2_LIQ2_GROW: readonly number[] = [
  0, 0.02, 0.037, 0.057, 0.081, 0.113, 0.15, 0.194, 0.242, 0.295, 0.359, 0.428, 0.504, 0.589, 0.682, 0.783, 0.895, 1.016, 1.145, 1.287,
  1.44, 1.605, 1.783, 1.972, 2.178, 2.4, 2.637, 2.891, 3.17, 3.464, 3.787, 4.133, 4.503, 4.903, 5.343, 5.813, 6.323, 6.873, 7.473,
  8.123, 8.823,
];
/** Falling drop: how far its top has fallen, as a fraction of the drip's length, per frame after it let go (I and D, averaged). */
export const OP2_LIQ2_FALL: readonly number[] = [0, 0.0683, 0.1334, 0.2002, 0.2718, 0.3484, 0.4324, 0.525, 0.6277, 0.744, 0.875];
/** Where the neck thins away, as a fraction of the drip's length (the stub ends at 0.1, the drop starts at 0.26). */
export const OP2_LIQ2_NECK = 0.18;
/** The drop stretches by this fraction of the drip's length per frame as it falls. */
export const OP2_LIQ2_DROP_STRETCH = 0.038;
/** Frames the stub left on the letter takes to settle back into the letter. */
export const OP2_LIQ2_STUB_FRAMES = 16;
/** Drip length range (caps at 100 %): a narrow stem (I) to a wide round letter (U, Q). */
export const OP2_LIQ2_LEN_MIN = 4.17;
export const OP2_LIQ2_LEN_MAX = 6.74;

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

/** The growth table continued smoothly (each step 0.05 caps longer than the one before) for long drips. */
const GROW_EXT: readonly number[] = (() => {
  const g = [...OP2_LIQ2_GROW];
  let v = g[g.length - 1] - g[g.length - 2];
  while (g.length < 90) {
    v += 0.05;
    g.push(g[g.length - 1] + v);
  }
  return g;
})();

/** Tip depth (caps) after `n` frames (fractional) of growth. */
export function op2Liq2Depth(n: number): number {
  if (n <= 0) return 0;
  const g = GROW_EXT;
  const last = g.length - 3;
  if (n <= last) return Math.max(0, op2TableSmooth(g, n));
  const v = g[last] - g[last - 1];
  return g[last] + v * (n - last);
}

/** Frames of growth until the tip reaches `depth` caps (the inverse of op2Liq2Depth). */
export function op2Liq2GrowFrames(depth: number): number {
  if (depth <= 0) return 0;
  let lo = 0;
  let hi = 200;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (op2Liq2Depth(m) < depth) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/**
 * How far the drop's top has fallen (fraction of the drip's length) `m` frames after it let go: a cubic
 * fitted to the measured table (residual < 0.002), smooth, accelerating ever faster (gravity + the
 * drop thinning as it stretches).
 */
export function op2Liq2Fall(m: number): number {
  const x = Math.max(0, m);
  return 0.06771 * x - 0.00118 * x * x + 0.000316 * x * x * x;
}

/**
 * How long a letter's drip hangs before it lets go (caps, at 100 % length): wider letters hold more
 * (reference I 4.17 -> U 6.74), from the funnel's width in caps; a seeded +-6 % so no two are alike.
 */
export function op2Liq2Length(funnelCaps: number, vary = 0.5): number {
  const k = clamp01((funnelCaps - 0.3) / 0.45);
  return (OP2_LIQ2_LEN_MIN + (OP2_LIQ2_LEN_MAX - OP2_LIQ2_LEN_MIN) * k) * (0.94 + 0.12 * clamp01(vary));
}

/**
 * One drip of the letters at time t, lengths in caps of the letter it runs from:
 *  - grow: the letter's lower part is pulled down to `depth` (tip); the neck at `neck` closes by
 *    `pinch` (0-1) in the last frames;
 *  - fall: the material under the closed neck (the letter's own bottom, frozen as it was at `depth`
 *    when it let go) has fallen `shift` and stretched by `stretch`; the stub left on the letter springs
 *    back (`m` frames since it let go).
 */
export interface Op2Liq2Drip {
  fall: boolean;
  /** Frames since the drip started (grow) or since it let go (fall), at the reference pace. */
  n: number;
  m: number;
  depth: number;
  pinch: number;
  neck: number;
  shift: number;
  stretch: number;
  /** Fall: how far the stub left on the letter still hangs below it (caps); 0 once it has healed. */
  stub: number;
}

/**
 * State at time t of a drip that started at `start` (s) and lets go at `len` caps. `pace` = seconds of
 * one reference drip (1 = the reference). Null before it starts and once its drop has fallen past
 * `maxDepth` caps below the letter. A pure function of t (preview == export).
 */
export function op2Liq2State(t: number, start: number, len: number, pace: number, maxDepth: number): Op2Liq2Drip | null {
  const n = ((t - start) * OP2_LIQ2_FPS) / Math.max(0.2, pace);
  if (!(n >= 0) || !(len > 0)) return null;
  const nd = op2Liq2GrowFrames(len);
  const neck = OP2_LIQ2_NECK * len;
  if (n < nd) {
    const pinch = smoothstep(nd - 4.5, nd, n);
    return { fall: false, n, m: 0, depth: Math.min(len, op2Liq2Depth(n)), pinch, neck, shift: 0, stretch: 1, stub: 0 };
  }
  const m = n - nd;
  const shift = op2Liq2Fall(m) * len;
  if (0.26 * len + shift > maxDepth && m > OP2_LIQ2_STUB_FRAMES) return null;
  const stretch = 1 + (OP2_LIQ2_DROP_STRETCH * m) / (1 - OP2_LIQ2_NECK);
  // the stub left on the letter springs back into the letter's own shape (reference: 0.1 of the drip's
  // length right after, 0.03 ten frames later, settled by ~16)
  const lam = Math.pow(m + 1, -0.6) * (1 - smoothstep(OP2_LIQ2_STUB_FRAMES - 6, OP2_LIQ2_STUB_FRAMES, m));
  return { fall: true, n, m, depth: len, pinch: 1, neck, shift, stretch, stub: neck * lam };
}

/** Seconds from a drip's start until it lets go (at `pace`). */
export function op2Liq2Duration(len: number, pace: number): number {
  return (op2Liq2GrowFrames(len) / OP2_LIQ2_FPS) * pace;
}

/** "Drips at a time": 0 = Auto (by the line's length and energy), else 1-4. */
export const OP2_LIQ2_COUNTS = [0, 1, 2, 3, 4] as const;
export type Op2Liq2Timing = 'overlap' | 'sequential';
export const OP2_LIQ2_TIMINGS: readonly Op2Liq2Timing[] = ['overlap', 'sequential'];
/** Overlap slightly: the next drip starts this far through the one before (reference 0.83-0.94). */
export const OP2_LIQ2_OVERLAP = 0.8;
/** One after another: the next drip starts this long (s, at pace 1) after the one before let go. */
export const OP2_LIQ2_REST = 0.12;

/**
 * Auto "drips at a time": 1 for a word or a short line (the reference), more for longer lines, one more
 * for a fast (energetic) line; never more drips than letters that can drip, at most 4.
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
  /** Start (s) and length at 100 % (caps). */
  start: number;
  len: number;
  /** When it lets go (s). */
  detach: number;
}

/**
 * The drips of a line from t0 up to t: `count` lanes running at once, each drip on a letter picked
 * pseudo-randomly (seeded by the line, so preview == export) over the whole line, never the letter that
 * dripped just before nor one still hanging. Overlap: the next drip in a lane starts 80 % through the
 * one before; sequential: once it has let go (plus a short rest). The lanes start staggered.
 */
export function op2Liq2Plan(
  sites: ReadonlyArray<{ funnelCaps: number }>,
  t0: number,
  t: number,
  opts: {
    count: number;
    timing: Op2Liq2Timing;
    pace: number;
    lengthPct: number;
    seed: number;
    /**
     * Sites (from the left) that were on screen at a drip's start time (a line that grows word by
     * word): a drip only picks from those, so a letter that came in later never changes an earlier
     * pick (preview == export at any frame). Default: all.
     */
    avail?: (start: number) => number;
  }
): Op2Liq2Planned[] {
  const out: Op2Liq2Planned[] = [];
  const N = sites.length;
  if (!N || !(t >= t0)) return out;
  // (with `avail` the count is the caller's, fixed for the whole line, so a growing line never re-plans)
  const lanes = Math.max(1, Math.min(4, Math.round(opts.count), opts.avail ? 4 : N));
  const L = opts.lengthPct / 100;
  const pace = Math.max(0.2, opts.pace);
  const lenOf = (site: number, g: number) => op2Liq2Length(sites[site].funnelCaps, fxHash(opts.seed, 401 + g, site)) * L;
  const refDur = op2Liq2Duration(op2Liq2Length(0.6) * L, pace);
  const step = opts.timing === 'overlap' ? OP2_LIQ2_OVERLAP : 1;
  const next: number[] = [];
  for (let i = 0; i < lanes; i++) next.push(t0 + OP2_LIQ2_LEAD * pace + (refDur * step * i) / lanes);
  let prev = -1;
  for (let g = 0; g < 4000; g++) {
    // the lane whose next drip starts first
    let li = 0;
    for (let i = 1; i < lanes; i++) if (next[i] < next[li]) li = i;
    const start = next[li];
    if (start > t) break;
    // letters still hanging at this moment, and the one just before, are skipped
    const busy = new Set<number>();
    for (let j = out.length - 1; j >= 0 && j >= out.length - 8; j--) if (out[j].detach > start) busy.add(out[j].site);
    const n = Math.max(1, Math.min(N, Math.round(opts.avail ? opts.avail(start) : N)));
    const free: number[] = [];
    for (let k = 0; k < n; k++) if (k !== prev && !busy.has(k)) free.push(k);
    const pool = free.length ? free : Array.from({ length: n }, (_, k) => k).filter((k) => k !== prev || n === 1);
    const site = pool[Math.floor(fxHash(opts.seed, 977 + g, lanes) * pool.length) % pool.length];
    const len = lenOf(site, g);
    const dur = op2Liq2Duration(len, pace);
    out.push({ site, start, len, detach: start + dur });
    prev = site;
    next[li] = opts.timing === 'overlap' ? start + dur * step : start + dur + OP2_LIQ2_REST * pace;
  }
  return out;
}
