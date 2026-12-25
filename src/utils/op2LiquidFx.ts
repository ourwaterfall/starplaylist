/**
 * ourplaylist v2, v19+ (2026-12-25, the user's asks): lyric effects on top of the style, each off by
 * default (so every existing save looks exactly as before) and drawn by one code path for the live
 * preview and the export (ourplaylist2Renderer.ts -> op2LiquidFxRender.ts). This file is the pure,
 * DOM-free part: settings, timing and shapes, unit-tested in op2LiquidFx.test.ts.
 *
 *  1. Word extend: on a long-held word ("love") copies of its last letter stream in from the right
 *     and settle leftwards into a trail ("loveeeeeeee") at 50 % opacity, like an echo, while the word
 *     itself stays one crisp copy in place; when the word is over the trail slides back left into it
 *     and fades.
 *  2. Word pop: on a big / emphasised word the word springs in and bursts outward: echo copies of it
 *     scale out and fade, small particles fly off its edges.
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
/** How the word-extend copies move: glide in from the right (reference) or appear in place. */
export type Op2ExtendMotion = 'smooth' | 'instant';
export const OP2_EXTEND_MOTIONS: readonly Op2ExtendMotion[] = ['smooth', 'instant'];
/** Which letter repeats: the last vowel ("loveeee", "maaaan", reference video 3) or the last letter ("mannnn"). */
export type Op2ExtendLetter = 'vowel' | 'last';
export const OP2_EXTEND_LETTERS: readonly Op2ExtendLetter[] = ['vowel', 'last'];
export interface Op2LiquidSettings {
  /** 1. Word extend. */
  extendOn: boolean;
  /** A word held at least this long (s, as sung) gets the trail. */
  extendMinSec: number;
  /** Trail length, % (100 = up to 10 letters). */
  extendLength: number;
  /** Trail opacity, % (reference ask: 50). */
  extendOpacity: number;
  /** Speed of the stream, % (100 = the trail is full 80 % into the word). */
  extendSpeed: number;
  /** Smooth: the copies glide in from the right edge like a conveyor and ease to a stop; instant: each copy appears in its place. */
  extendMotion: Op2ExtendMotion;
  /** Which letter stretches (the letters after it ride at the end of the trail). */
  extendLetter: Op2ExtendLetter;
  /** A trail longer than the room on the right: the view follows its head (the row pans left, video 3) instead of cutting the trail short. */
  extendFollow: boolean;
  /** 2. Word pop. */
  popOn: boolean;
  popTarget: Op2PopTarget;
  /** Burst size, %. */
  popSize: number;
  /** Echo copies (0-6). */
  popEchoes: number;
  /** Particles, % (0 = none, 100 = 24). */
  popParticles: number;
  /** Length of the pop, ms. */
  popMs: number;
  /** 3. Liquid text v2: the letters themselves drip (see the header). */
  liq2On: boolean;
  liq2Target: Op2FxTarget;
  /** Seconds between drips (reference 1.02). */
  liq2Every: number;
  /** Drip length, % (100 = reference: 3.95 caps when it lets go). */
  liq2Length: number;
  /** Drip width, % of the reference (the body narrows to 0.66 of the letter's stroke). */
  liq2Width: number;
  /** The letter's counter (D, U, Q, O ...) stretches with the drip into a hollow tube (reference); off: only the letter's bottom stroke runs, the drips are solid. */
  liq2Hollow: boolean;
}

export const OP2_LIQUID_DEFAULTS: Op2LiquidSettings = {
  extendOn: false,
  extendMinSec: 0.45,
  extendLength: 100,
  extendOpacity: 50,
  extendSpeed: 100,
  extendMotion: 'smooth',
  extendLetter: 'vowel',
  extendFollow: true,
  popOn: false,
  popTarget: 'big',
  popSize: 100,
  popEchoes: 3,
  popParticles: 60,
  popMs: 520,
  liq2On: false,
  liq2Target: 'both',
  liq2Every: 1.02,
  liq2Length: 100,
  liq2Width: 100,
  liq2Hollow: true,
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
function hex(v: unknown, d: string): string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : d;
}

/** Ranges of the numeric controls (panel sliders use the same). */
export const OP2_FX_RANGES = {
  extendMinSec: [0.15, 2],
  extendLength: [20, 200],
  extendOpacity: [10, 100],
  extendSpeed: [40, 250],
  popSize: [30, 250],
  popEchoes: [0, 6],
  popParticles: [0, 100],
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
    extendMinSec: n('extendMinSec', D.extendMinSec),
    extendLength: n('extendLength', D.extendLength),
    extendOpacity: n('extendOpacity', D.extendOpacity),
    extendSpeed: n('extendSpeed', D.extendSpeed),
    extendMotion: pick(r.extendMotion, OP2_EXTEND_MOTIONS, D.extendMotion),
    extendLetter: pick(r.extendLetter, OP2_EXTEND_LETTERS, D.extendLetter),
    extendFollow: bool(r.extendFollow, D.extendFollow),
    popOn: bool(r.popOn, D.popOn),
    popTarget: pick(r.popTarget, OP2_POP_TARGETS, D.popTarget),
    popSize: n('popSize', D.popSize),
    popEchoes: n('popEchoes', D.popEchoes, true),
    popParticles: n('popParticles', D.popParticles),
    popMs: n('popMs', D.popMs, true),
    // v21: Liquid drops is gone; a save that had it on gets the letters dripping (Liquid text v2).
    // Liquid text v1 is gone too (its keys are dropped: the line is drawn in the style's normal layout).
    liq2On: bool(r.liq2On, D.liq2On) || r.dropsOn === true,
    liq2Target: pick(r.liq2Target, OP2_FX_TARGETS, D.liq2Target),
    liq2Every: n('liq2Every', D.liq2Every),
    liq2Length: n('liq2Length', D.liq2Length),
    liq2Width: n('liq2Width', D.liq2Width),
    liq2Hollow: bool(r.liq2Hollow, D.liq2Hollow),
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
    // the reference word's size (LIQUID spans 62 % of the frame's width)
    bigSize: 71,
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

export interface Op2TrailCopy {
  /** Left edge of this copy of the last letter, px. */
  x: number;
  /** Opacity 0-1 (already times the trail opacity). */
  alpha: number;
}

/** Seconds the trail takes to slide back into the word once it is over. */
export const OP2_EXTEND_OUT = 0.28;

/**
 * Reference speed profile of the smooth slide (video 3, "MAAAAN"): the row moves left at a constant
 * speed for the first 40 % of the fill, then eases to a stop (C1-continuous: no jump in speed).
 * f(0) = 0, f(1) = 1.
 */
export function op2ExtendGlide(q: number): number {
  const a = 0.4;
  const v = 2 / (1 + a);
  const x = clamp01(q);
  if (x <= a) return v * x;
  const r = x - a;
  return v * a + v * r - (v * r * r) / (2 * (1 - a));
}

/**
 * The trail of a held word at time t. `xEnd`: where the word's last letter ends (the first copy's
 * slot); `adv`: the step between copies; `room`: px available to the right of the word (the trail is
 * capped to it, at least 4 copies). Empty when the word is too short or not on screen.
 *
 * Smooth: the copies ride one row (a conveyor) that slides in from the right edge (`room` px away)
 * and glides left to rest, so every copy moves at the same, continuous speed and none overlaps
 * another or the word; the word itself never moves (one crisp copy). Instant: each copy appears in its
 * slot as the word is held (no movement).
 */
export function op2ExtendTrail(
  s: Pick<Op2LiquidSettings, 'extendMinSec' | 'extendLength' | 'extendOpacity' | 'extendSpeed'> & Partial<Pick<Op2LiquidSettings, 'extendMotion' | 'extendFollow'>>,
  word: { start: number; sungEnd: number },
  t: number,
  xEnd: number,
  adv: number,
  room: number,
  /**
   * Filled with where the row ends (its head, px; the letters after the stretched one ride there) and,
   * with Follow on, how far the whole word + trail is panned left so the head stays in view (`tail`:
   * px of letters after the stretched one, counted in the row's length).
   */
  info?: { head: number; pan?: number; tail?: number }
): Op2TrailCopy[] {
  if (info) {
    info.head = xEnd;
    info.pan = 0;
  }
  const dur = word.sungEnd - word.start;
  if (!(dur >= s.extendMinSec) || adv <= 0 || t < word.start) return [];
  const out = t - word.sungEnd;
  if (out >= OP2_EXTEND_OUT) return [];
  const want = Math.max(1, Math.round(10 * (s.extendLength / 100)));
  const fit = Math.floor(Math.max(0, room) / adv);
  const follow = s.extendFollow === true;
  const n = follow ? want : Math.max(Math.min(want, 4), Math.min(want, fit));
  // with Follow: how far the settled row would run past the room, panned away as the row fills
  const overflow = follow ? Math.max(0, n * adv + (info?.tail ?? 0) - Math.max(0, room)) : 0;
  const q = (t - word.start) / dur;
  const speed = s.extendSpeed / 100;
  // the row is full 80 % into the word at 100 % speed, and never takes longer than 1.6 s (a long hold
  // fills at the reference pace, ~7 letters a second, then stays)
  const fill = Math.min(1, Math.min(0.8, 1.6 / dur) / speed);
  const collapse = out > 0 ? easeInOutCubic(out / OP2_EXTEND_OUT) : 0;
  const base = s.extendOpacity / 100;
  const copies: Op2TrailCopy[] = [];
  if (s.extendMotion === 'instant') {
    for (let k = 0; k < n; k++) {
      const at = 0.04 + (fill - 0.04) * (n > 1 ? k / (n - 1) : 0);
      if (q < at) continue;
      // over: the row retracts left behind the word's end (it is clipped there), like the conveyor
      // running backwards, and fades a little
      const back = collapse * n * adv;
      const x = xEnd + k * adv - back;
      const alpha = base * (1 - 0.5 * collapse);
      if (info) info.head = Math.max(info.head, xEnd + (k + 1) * adv - back);
      if (x + adv <= xEnd + 0.5) continue;
      if (alpha > 0.002) copies.push({ x, alpha });
    }
    if (info) info.head = Math.max(xEnd, info.head);
    // instant: the view jumps with each new copy
    if (info) info.pan = overflow * Math.min(1, (info.head - xEnd) / Math.max(1e-6, n * adv)) * (1 - collapse);
    return copies;
  }
  // the conveyor: offset from rest, from a full row's length + the room (first copy at the edge) to 0
  const travel = Math.max(room, adv * 2) + adv * 0.5;
  const g = op2ExtendGlide((q - 0.02) / Math.max(0.05, fill - 0.02));
  const off = travel * (1 - g);
  const back = collapse * n * adv;
  if (info) {
    info.head = Math.max(xEnd, xEnd + n * adv + off - back);
    // smooth: the view glides with the row (the same easing, so the row and the view stop together)
    info.pan = overflow * g * (1 - collapse);
  }
  for (let k = 0; k < n; k++) {
    const x = xEnd + k * adv + off - back;
    // not yet on screen (the view pans with the row when following)
    if (x - (follow ? overflow * g : 0) > xEnd + room + adv * 0.25) continue;
    // over: the row retracts left behind the word's end (clipped there) and fades a little
    if (x + adv <= xEnd + 0.5) continue;
    const alpha = base * (1 - 0.5 * collapse);
    if (alpha > 0.002) copies.push({ x, alpha });
  }
  return copies;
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
  /** Echo copies, inner to outer. */
  echoes: Array<{ scale: number; alpha: number }>;
  /** 0-1 progress of the burst (particles), or -1 once over. */
  p: number;
}

export function op2PopFrame(s: Pick<Op2LiquidSettings, 'popSize' | 'popEchoes' | 'popMs'>, start: number, t: number): Op2PopFrame | null {
  const d = s.popMs / 1000;
  const p = (t - start) / d;
  if (p < 0 || p >= 1) return null;
  const k = s.popSize / 100;
  // the word springs in: 0.72 -> overshoot ~1.07 -> 1
  const scale = 1 - 0.28 * k * Math.exp(-6 * p) * Math.cos(9.5 * p);
  const echoes: Array<{ scale: number; alpha: number }> = [];
  const e = easeOutCubic(p);
  for (let j = 0; j < s.popEchoes; j++) {
    const delay = j * 0.06;
    const pj = clamp01((p - delay) / (1 - delay));
    if (pj <= 0) continue;
    const ej = easeOutCubic(pj);
    echoes.push({ scale: 1 + (0.16 + 0.2 * j) * k * ej * 1.6, alpha: (0.55 / (1 + 0.45 * j)) * (1 - pj) ** 1.4 });
  }
  return { scale, echoes, p: e };
}

export interface Op2Particle {
  /** Start point on the word box (0-1 of its width / height). */
  u: number;
  v: number;
  /** Direction (radians) and distance travelled (in caps). */
  ang: number;
  dist: number;
  /** Radius (in caps) and opacity. */
  r: number;
  alpha: number;
  /** A short streak instead of a dot. */
  streak: boolean;
}

export function op2PopParticles(seed: number, word: number, count: number, p: number, sizePct: number): Op2Particle[] {
  const out: Op2Particle[] = [];
  if (p < 0 || p >= 1 || count <= 0) return out;
  const k = sizePct / 100;
  for (let i = 0; i < count; i++) {
    const h = (a: number) => fxHash(seed + word * 131, 50 + a, i);
    // a point on the box edge, flying away from the centre
    const side = Math.floor(h(1) * 4);
    const along = h(2);
    const u = side === 0 ? along : side === 1 ? 1 : side === 2 ? along : 0;
    const v = side === 0 ? 0 : side === 1 ? along : side === 2 ? 1 : along;
    const ang = Math.atan2(v - 0.5, (u - 0.5) * 2.4) + (h(3) - 0.5) * 0.7;
    const travel = (0.35 + h(4) * 0.75) * k;
    const delay = h(5) * 0.18;
    const q = clamp01((p - delay) / (1 - delay));
    if (q <= 0) continue;
    out.push({ u, v, ang, dist: travel * easeOutCubic(q), r: (0.018 + h(6) * 0.03) * k * (1 - 0.6 * q), alpha: (1 - q) ** 1.3, streak: h(7) < 0.45 });
  }
  return out;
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
  inked?: ArrayLike<number>
): Op2DripSite[] {
  const n = bottoms.length;
  const near = (i: number, tol: number) => Number.isFinite(bottoms[i]) && bottoms[i] >= baseline - tol;
  const out: Op2DripSite[] = [];
  let i = 0;
  while (i < n) {
    if (!near(i, cap * 0.04)) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < n && near(j + 1, cap * 0.04)) j++;
    const mid = (i + j) / 2;
    let a = i;
    let b = j;
    while (a - 1 >= 0 && near(a - 1, cap * 0.18)) a--;
    while (b + 1 < n && near(b + 1, cap * 0.18)) b++;
    let stroke = (b - a + 1) * colW;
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
    while (fa - 1 >= 0 && near(fa - 1, cap * 0.3)) fa--;
    while (fb + 1 < n && near(fb + 1, cap * 0.3)) fb++;
    const fl = Math.min(mid - fa + 0.5, fb - mid + 0.5) * 2 * colW;
    const funnel = Math.max(stroke, Math.min(fl, cap * 0.95));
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
    out.push({ x: cx, stroke, bottom: bot, counter: all > 0 && cnt / all >= 0.5, funnel, cap, gapL, gapR });
    i = j + 1;
  }
  return out;
}

/**
 * Liquid text v2 drip order (reference "LIQUID": the I, then the D, then the U): the second letter
 * first, then always the letter farthest from the ones that dripped most recently, so consecutive drips
 * are spread over the word (ties go to the right). Repeats once every letter has dripped.
 */
export function op2Liq2Order(xs: readonly number[], ys?: readonly number[]): number[] {
  const n = xs.length;
  const dist = (i: number, j: number) => (ys ? Math.hypot(xs[i] - xs[j], ys[i] - ys[j]) : Math.abs(xs[i] - xs[j]));
  if (n <= 1) return n ? [0] : [];
  const out = [n > 2 ? 1 : 0];
  const used = new Set(out);
  while (out.length < n) {
    let best = -1;
    let bd = -1;
    for (let i = 0; i < n; i++) {
      if (used.has(i)) continue;
      // distance to the nearest letter that dripped
      let d = Infinity;
      for (const j of out) d = Math.min(d, dist(i, j));
      if (d > bd + 1e-6 || (Math.abs(d - bd) <= 1e-6 && xs[i] > xs[best])) {
        bd = d;
        best = i;
      }
    }
    out.push(best);
    used.add(best);
  }
  return out;
}

// ---- 3. Liquid text v2: the reference drip (timing) -----------------------------------------------------

/** Reference frame rate the drip was measured at. */
export const OP2_LIQ2_FPS = 30;
/**
 * The first drip starts 5.5 frames after the word lands (reference: the drops let go at frames 36, 67,
 * 98 - a drip every 30.6 frames, each 30.5 frames after it started; checked side by side at 30 fps).
 */
export const OP2_LIQ2_LEAD = 5.5 / 30;
/** Frames from a drip's start to the moment it lets go (30.5 at 30 fps). */
export const OP2_LIQ2_DETACH = 30.5;
/**
 * Tip depth below the letter's bottom, in caps, frame by frame from the drip's start (reference drip 1,
 * frames 4-34; drips 2-4 follow the same curve within a frame).
 */
export const OP2_LIQ2_GROW: readonly number[] = [
  0, 0.031, 0.05, 0.073, 0.104, 0.139, 0.178, 0.224, 0.278, 0.34, 0.405, 0.479, 0.56, 0.649, 0.745, 0.853, 0.969, 1.093, 1.228,
  1.375, 1.533, 1.703, 1.884, 2.081, 2.293, 2.521, 2.764, 3.027, 3.313, 3.622, 3.95,
];
/** Depth (caps below the letter) where the neck thins to nothing as the drop lets go. */
export const OP2_LIQ2_PINCH = 0.6;
/** The falling drop: top of the drop (caps below the letter) per frame after it lets go. */
export const OP2_LIQ2_FALL_TOP: readonly number[] = [1.008, 1.278, 1.537, 1.799, 2.081, 2.378, 2.699, 3.05, 3.44, 3.873, 4.359, 4.915, 5.544];
/** How much the falling drop stretches per frame (caps). */
export const OP2_LIQ2_DROP_STRETCH = 0.16;
/** Frames the stub left on the letter takes to spring back into the letter. */
export const OP2_LIQ2_STUB_FRAMES = 9;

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

/** Tip depth (caps) after `n` frames (fractional), for 100 % length. */
export function op2Liq2Depth(n: number): number {
  if (n <= 0) return 0;
  return Math.max(0, op2TableSmooth(OP2_LIQ2_GROW, n));
}

/** Top of the falling drop (caps below the letter) `m` frames after it let go (extrapolated past the table). */
export function op2Liq2FallTop(m: number): number {
  const f = OP2_LIQ2_FALL_TOP;
  const last = f.length - 1;
  if (m <= last) return op2TableSmooth(f, Math.max(0, m));
  // keeps accelerating like the last measured frames (x1.12 speed per frame), continuous in m
  let v = f[last] - f[last - 1];
  let y = f[last];
  let k = last;
  while (k + 1 <= m) {
    v *= 1.12;
    y += v;
    k++;
  }
  return y + v * 1.12 * (m - k);
}

/**
 * One drip of the letters at time t: all lengths in caps of the letter it runs from.
 *  - grow: the letter's lower part is pulled down to `depth` (tip), the neck at `neck` closes by
 *    `pinch` (0-1) in the last frames;
 *  - fall: the material under the closed neck (the letter's own bottom, frozen as it was at `depth`
 *    when it let go) has fallen `shift` and stretched by `stretch`; the stub left on the letter springs
 *    back (`m` frames since it let go).
 */
export interface Op2Liq2Drip {
  fall: boolean;
  /** Frames since the drip started (grow) or since it let go (fall). */
  n: number;
  m: number;
  depth: number;
  pinch: number;
  neck: number;
  shift: number;
  stretch: number;
}

/**
 * State of drip number k (0-based, started at t0 + lead + k * every) at time t. Null before it starts
 * and once its drop has fallen past `maxDepth` caps. A pure function of t (preview == export).
 */
export function op2Liq2Drip(t: number, t0: number, k: number, s: Pick<Op2LiquidSettings, 'liq2Every' | 'liq2Length'>, maxDepth: number): Op2Liq2Drip | null {
  const start = t0 + OP2_LIQ2_LEAD + k * s.liq2Every;
  // the reference timing is kept when the drips come faster or slower: the curve is 30.5 frames
  // long at a drip a second, scaled with the interval (never faster than 0.6 of it)
  const pace = Math.max(0.6, s.liq2Every / 1.0167);
  const n = ((t - start) * OP2_LIQ2_FPS) / pace;
  if (!(n >= 0)) return null;
  const L = s.liq2Length / 100;
  const neck = OP2_LIQ2_PINCH * Math.min(1, 0.5 + 0.5 * L);
  if (n < OP2_LIQ2_DETACH) {
    const pinch = smoothstep(OP2_LIQ2_DETACH - 4.5, OP2_LIQ2_DETACH, n);
    return { fall: false, n, m: 0, depth: op2Liq2Depth(n) * L, pinch, neck, shift: 0, stretch: 1 };
  }
  const m = n - OP2_LIQ2_DETACH;
  const depth = op2Liq2Depth(OP2_LIQ2_DETACH) * L;
  const shift = (op2Liq2FallTop(m) - OP2_LIQ2_FALL_TOP[0]) * L;
  if (neck + shift > maxDepth) return null;
  const len0 = Math.max(0.2, depth - neck);
  const stretch = (len0 + OP2_LIQ2_DROP_STRETCH * m * L) / len0;
  return { fall: true, n, m, depth, pinch: 1, neck, shift, stretch };
}
