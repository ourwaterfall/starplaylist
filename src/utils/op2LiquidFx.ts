/**
 * ourplaylist v2, v19 (2026-12-25, the user's asks): five lyric effects on top of the style, each off
 * by default (so every existing save looks exactly as before) and drawn by one code path for the live
 * preview and the export (ourplaylist2Renderer.ts -> op2LiquidFxRender.ts). This file is the pure,
 * DOM-free part: settings, timing and shapes, unit-tested in op2LiquidFx.test.ts.
 *
 *  1. Word extend: on a long-held word ("love") copies of its last letter stream in from the right
 *     and settle leftwards into a trail ("loveeeeeeee") at 50 % opacity, like an echo, while the word
 *     itself stays one crisp copy in place; when the word is over the trail slides back left into it
 *     and fades.
 *  2. Word pop: on a big / emphasised word the word springs in and bursts outward: echo copies of it
 *     scale out and fade, small particles fly off its edges.
 *  3. Liquid drops: gooey drips hang from the bottoms of the letters, swell, pinch off as round drops
 *     and fall, then the next one forms (several per word, each on its own beat).
 *  4. Liquid text v1: the reference clip liquid-text-v1-ref.mp4 (1080x1080, 30 fps), measured frame by
 *     frame: a high-contrast Didone (Bodoni) in capitals with wide tracking; each word comes in dim and
 *     brightens in ~0.2 s (on the accent lines it flashes white and settles to the accent green
 *     #2FD24A); a soft glow pools under the text; a huge ghost copy of the line (~2.7x, ~30 % opacity,
 *     soft) sits behind it and slowly grows; the accent lines MELT at their end (~0.7 s): every thin
 *     column of the letters stretches down by its own amount into vertical liquid streaks, smearing
 *     and fading; the plain lines leave with a short sideways smear.
 *  5. Liquid text v2: the reference clip liquid-text-v2-ref.mp4 (2160x3840, 30 fps), measured frame by
 *     frame (word cap 259 px): one drip at a time, a new one every 30.5 frames (1.02 s), each from
 *     the bottom of a different letter (seeded order). A drip sags, then stretches down ever faster
 *     (tip depth table below, 3.95 caps after 30.5 frames) as a funnel from the letter (full stroke
 *     width) into a body 0.66 of the stroke with a parabolic tip; in its last 4 frames it pinches
 *     0.6 caps below the letter and lets go: a long spindle drop (pointed top, round bottom, 3.3 caps)
 *     falls away accelerating while the stub left on the letter springs back up. On letters with a
 *     counter (D, U, Q, O ...) the stretched counter shows as a thin hollow inside the drip.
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
export type Op2Liq1Melt = 'accent' | 'all' | 'off';
export const OP2_LIQ1_MELTS: readonly Op2Liq1Melt[] = ['accent', 'all', 'off'];
/** When a line melts: once its last word is sung (reference) or as it leaves the screen. */
export type Op2Liq1MeltWhen = 'sung' | 'leave';
export const OP2_LIQ1_MELT_WHENS: readonly Op2Liq1MeltWhen[] = ['sung', 'leave'];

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
  /** 3. Liquid drops. */
  dropsOn: boolean;
  dropsTarget: Op2FxTarget;
  /** Drips per word (1-8). */
  dropsAmount: number;
  /** How far a drip hangs before it lets go, %. */
  dropsLength: number;
  /** Drip speed, %. */
  dropsSpeed: number;
  /** Drop size, %. */
  dropsSize: number;
  /** 4. Liquid text v1. */
  liq1On: boolean;
  /** The reference typeface (Bodoni, capitals, wide tracking); off keeps this style's own faces. */
  liq1Serif: boolean;
  /** Accent colour (reference green). */
  liq1Accent: string;
  /** Every Nth line is an accent line (2 = every other line, the reference; 0 = none). */
  liq1AccentEvery: number;
  /** Ghost copy behind the line, % (100 = reference). */
  liq1Ghost: number;
  /** Glow under the text, % (100 = reference). */
  liq1Glow: number;
  /** New words flash bright (white) before settling. */
  liq1Shine: boolean;
  /** Which lines melt at their end. */
  liq1Melt: Op2Liq1Melt;
  /** Melt length, ms (reference ~800). */
  liq1MeltMs: number;
  /** The melt starts when the last word's voice ends (reference) or so that it ends as the line leaves. */
  liq1MeltWhen: Op2Liq1MeltWhen;
  /** Lines that do not melt leave with a short sideways smear (reference). */
  liq1Smear: boolean;
  /** 5. Liquid text v2. */
  liq2On: boolean;
  liq2Target: Op2FxTarget;
  /** Seconds between drips (reference 1.02). */
  liq2Every: number;
  /** Drip length, % (100 = reference: 3.95 caps when it lets go). */
  liq2Length: number;
  /** Drip width, % of the reference (0.66 of the letter's stroke). */
  liq2Width: number;
  /** Hollow (stretched counter) inside drips from D, U, Q, O ... */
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
  dropsOn: false,
  dropsTarget: 'both',
  dropsAmount: 3,
  dropsLength: 100,
  dropsSpeed: 100,
  dropsSize: 100,
  liq1On: false,
  // v20: the style's own fonts and no glow on the lyrics (the user's rule): both stay off
  liq1Serif: false,
  liq1Accent: '#2FD24A',
  liq1AccentEvery: 2,
  liq1Ghost: 100,
  liq1Glow: 0,
  liq1Shine: true,
  liq1Melt: 'accent',
  liq1MeltMs: 800,
  liq1MeltWhen: 'sung',
  liq1Smear: true,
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
  dropsAmount: [1, 8],
  dropsLength: [30, 250],
  dropsSpeed: [30, 250],
  dropsSize: [40, 200],
  liq1AccentEvery: [0, 4],
  liq1Ghost: [0, 200],
  liq1Glow: [0, 200],
  liq1MeltMs: [250, 1500],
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
    dropsOn: bool(r.dropsOn, D.dropsOn),
    dropsTarget: pick(r.dropsTarget, OP2_FX_TARGETS, D.dropsTarget),
    dropsAmount: n('dropsAmount', D.dropsAmount, true),
    dropsLength: n('dropsLength', D.dropsLength),
    dropsSpeed: n('dropsSpeed', D.dropsSpeed),
    dropsSize: n('dropsSize', D.dropsSize),
    liq1On: bool(r.liq1On, D.liq1On),
    // never another typeface (v20): older saves with the Bodoni switch on keep the style's fonts
    liq1Serif: false,
    liq1Accent: hex(r.liq1Accent, D.liq1Accent),
    liq1AccentEvery: n('liq1AccentEvery', D.liq1AccentEvery, true),
    liq1Ghost: n('liq1Ghost', D.liq1Ghost),
    // no glow on the lyrics (v20): older saves' glow is dropped
    liq1Glow: 0,
    liq1Shine: bool(r.liq1Shine, D.liq1Shine),
    liq1Melt: pick(r.liq1Melt, OP2_LIQ1_MELTS, D.liq1Melt),
    liq1MeltMs: n('liq1MeltMs', D.liq1MeltMs, true),
    liq1MeltWhen: pick(r.liq1MeltWhen, OP2_LIQ1_MELT_WHENS, D.liq1MeltWhen),
    liq1Smear: bool(r.liq1Smear, D.liq1Smear),
    liq2On: bool(r.liq2On, D.liq2On),
    liq2Target: pick(r.liq2Target, OP2_FX_TARGETS, D.liq2Target),
    liq2Every: n('liq2Every', D.liq2Every),
    liq2Length: n('liq2Length', D.liq2Length),
    liq2Width: n('liq2Width', D.liq2Width),
    liq2Hollow: bool(r.liq2Hollow, D.liq2Hollow),
  };
}

/** Whether any of the five effects is on (off: the renderer takes its old path, byte for byte). */
export function op2FxAny(s: Pick<Op2LiquidSettings, 'extendOn' | 'popOn' | 'dropsOn' | 'liq1On' | 'liq2On'>): boolean {
  return s.extendOn || s.popOn || s.dropsOn || s.liq1On || s.liq2On;
}

export function op2FxTargets(target: Op2FxTarget, big: boolean): boolean {
  return target === 'both' || (target === 'big') === big;
}

/** Quick looks for the panel: the reference look of each liquid effect (colours, faces, layout). */
export const OP2_FX_PRESETS = {
  /** Liquid text v1 reference: white / green on black, no auto invert, no big screens, Bodoni. */
  liq1: {
    liq1On: true,
    liq1Serif: false,
    liq1Accent: '#2FD24A',
    liq1AccentEvery: 2,
    liq1Ghost: 100,
    liq1Glow: 0,
    liq1Shine: true,
    liq1Melt: 'accent',
    liq1MeltMs: 800,
    liq1MeltWhen: 'sung',
    liq1Smear: true,
    palette: 'custom',
    bgDark: '#050505',
    bgLight: '#F2F2F2',
    // with no inverts the background is the dark colour when this is off (op2IsLight)
    startDark: false,
    invertOff: true,
    bigRule: 'none',
    normalMaxWords: 6,
    reveal: 'word',
    lineCase: 'upper',
    lineSize: 66,
    symbol: false,
    decoOn: false,
    stretchOn: false,
  },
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
}

/**
 * Drip sites from the letters' bottom profile: `bottoms[i]` = the lowest ink row of column i (frame
 * px, NaN where the column is empty), `counters[i]` = that column has a gap above its bottom stroke.
 * A site is a run of columns that reach the baseline (within 4 % of the cap); its stroke is the run
 * widened to the columns within 18 % of the cap of the baseline, capped at 0.42 caps.
 */
export function op2DripSites(bottoms: ArrayLike<number>, counters: ArrayLike<number>, x0: number, colW: number, baseline: number, cap: number): Op2DripSite[] {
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
    const funnel = Math.max(stroke, Math.min(fl, cap * 0.75));
    out.push({ x: x0 + (mid + 0.5) * colW, stroke, bottom: bot, counter: all > 0 && cnt / all >= 0.5, funnel });
    i = j + 1;
  }
  return out;
}

/** A seeded order of the sites (each visited once before any repeats). */
export function op2SiteOrder(n: number, seed: number): number[] {
  const idx = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(fxHash(seed, 91, i) * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx;
}

/**
 * Liquid text v2 drip order (reference "LIQUID": the I, then the D, then the U): the second letter
 * first, then always the letter farthest from the ones that dripped most recently, so consecutive drips
 * are spread over the word (ties go to the right). Repeats once every letter has dripped.
 */
export function op2Liq2Order(xs: readonly number[]): number[] {
  const n = xs.length;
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
      for (const j of out) d = Math.min(d, Math.abs(xs[i] - xs[j]));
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

// ---- 5. Liquid text v2: the reference drip ------------------------------------------------------------

/** Reference frame rate the drip was measured at. */
export const OP2_LIQ2_FPS = 30;
/** The first drip starts 2 frames after the word lands (reference, checked side by side at 30 fps). */
export const OP2_LIQ2_LEAD = 2 / 30;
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
/** Depth (caps) where the neck pinches off, and the length of the stub left behind. */
export const OP2_LIQ2_PINCH = 0.6;
export const OP2_LIQ2_STUB = 0.36;
/** The falling drop: top of the drop (caps below the letter) per frame after it lets go. */
export const OP2_LIQ2_FALL_TOP: readonly number[] = [1.008, 1.278, 1.537, 1.799, 2.081, 2.378, 2.699, 3.05, 3.44, 3.873, 4.359, 4.915, 5.544];
/** Drop length at the moment it lets go (caps) and how much it stretches per frame as it falls. */
export const OP2_LIQ2_DROP_LEN = 3.3;
export const OP2_LIQ2_DROP_STRETCH = 0.16;

/** Tip depth (caps) after `n` frames (fractional), for 100 % length. */
export function op2Liq2Depth(n: number): number {
  const g = OP2_LIQ2_GROW;
  if (n <= 0) return 0;
  if (n >= g.length - 1) return g[g.length - 1];
  const i = Math.floor(n);
  return g[i] + (g[i + 1] - g[i]) * (n - i);
}

/** Top of the falling drop (caps below the letter) `m` frames after it let go (extrapolated past the table). */
export function op2Liq2FallTop(m: number): number {
  const f = OP2_LIQ2_FALL_TOP;
  if (m <= 0) return f[0];
  const last = f.length - 1;
  if (m <= last) {
    const i = Math.floor(m);
    return i >= last ? f[last] : f[i] + (f[i + 1] - f[i]) * (m - i);
  }
  // keeps accelerating like the last measured frames (x1.12 speed per frame)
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

export type Op2Liq2Phase =
  | { kind: 'grow'; n: number; depth: number; pinch: number }
  | { kind: 'fall'; m: number; top: number; len: number; stub: number };

/**
 * State of drip number k (0-based, started at t0 + k * every) at time t, lengths in caps (x the
 * Length setting). Null before it starts and once its drop has fallen `maxDepth` caps.
 */
export function op2Liq2Phase(t: number, t0: number, k: number, s: Pick<Op2LiquidSettings, 'liq2Every' | 'liq2Length'>, maxDepth: number): Op2Liq2Phase | null {
  const start = t0 + OP2_LIQ2_LEAD + k * s.liq2Every;
  // the reference timing is kept when the drips come faster or slower: the curve is 30.5 frames
  // long at a drip a second, scaled with the interval (never faster than 0.6 of it)
  const pace = Math.max(0.6, s.liq2Every / 1.0167);
  const n = ((t - start) * OP2_LIQ2_FPS) / pace;
  if (n < 0) return null;
  const L = s.liq2Length / 100;
  if (n < OP2_LIQ2_DETACH) {
    const pinch = smoothstep(OP2_LIQ2_DETACH - 4.5, OP2_LIQ2_DETACH, n);
    return { kind: 'grow', n, depth: op2Liq2Depth(n) * L, pinch };
  }
  const m = n - OP2_LIQ2_DETACH;
  const top = op2Liq2FallTop(m) * L;
  if (top > maxDepth) return null;
  const len = (OP2_LIQ2_DROP_LEN + OP2_LIQ2_DROP_STRETCH * m) * L;
  // the stub left on the letter springs back up (gone after ~8 frames)
  const stub = OP2_LIQ2_STUB * L * Math.exp(-m / 2.6) * (m < 9 ? 1 : 0);
  return { kind: 'fall', m, top, len, stub };
}

/**
 * Width of an attached drip at depth d below the letter (all in caps), as a fraction of the stroke:
 * a funnel from the full stroke into the body (1.0 of the stroke while it sags, 0.66 once long), a
 * parabolic tip, and the pinch closing at OP2_LIQ2_PINCH in the last frames.
 */
export function op2Liq2Width(d: number, depth: number, pinch: number, widthPct = 100, funnel = 1): number {
  if (d < 0 || d > depth) return 0;
  const wk = widthPct / 100;
  const body = (1 - 0.34 * smoothstep(0.8, 2.2, depth)) * wk;
  // a wide (round) bottom pulls in over a longer funnel
  const top = Math.max(body, funnel);
  const shoulder = 1 - smoothstep(0, 0.45 + 0.3 * Math.min(1, Math.max(0, funnel - 1)), d);
  let w = body + (top - body) * shoulder;
  const tip = 0.4 + 0.2 * depth;
  const fromTip = depth - d;
  if (fromTip < tip) w *= Math.sqrt(Math.max(0, fromTip / tip));
  if (pinch > 0) {
    // the neck closes around the pinch depth; the drop below it fattens a little (a spindle forming)
    const p = OP2_LIQ2_PINCH;
    const dist = Math.abs(d - p);
    const neck = 1 - pinch * Math.exp(-((dist / (0.28 + 0.25 * (d > p ? 1 : 0))) ** 2));
    w *= Math.max(0, neck);
    if (d > p) w *= 1 - 0.18 * pinch * Math.exp(-(((d - p) / 0.5) ** 2));
  }
  return Math.max(0, w);
}

/** Width of the falling (spindle) drop at u = 0 (top) .. 1 (bottom) of its length, fraction of the stroke. */
export function op2Liq2DropWidth(u: number, widthPct = 100): number {
  if (u <= 0 || u >= 1) return 0;
  const max = 0.58 * (widthPct / 100);
  if (u < 0.45) return max * (u / 0.45) ** 0.62;
  if (u > 0.82) return max * Math.sqrt((1 - u) / 0.18);
  return max;
}

/** The stub left on the letter: a short pointed cone. */
export function op2Liq2StubWidth(d: number, stub: number): number {
  if (d < 0 || d > stub || stub <= 0) return 0;
  return (1 - smoothstep(0, 0.45, d)) * 0.34 + 0.66 * (1 - d / stub) ** 1.3;
}

/** The hollow (stretched counter) inside a drip: span along the drip (0-1 of its length) and its width fraction. */
export function op2Liq2Hollow(u: number, depth: number): number {
  if (depth < 1.2) return 0;
  const grow = smoothstep(1.2, 2.4, depth);
  const a = 0.36;
  const b = 0.93;
  if (u <= a || u >= b) return 0;
  const v = (u - a) / (b - a);
  // pointed at the top, rounder at the bottom
  return grow * 0.34 * Math.sin(Math.PI * v ** 0.8) ** 0.9;
}

// ---- 3. Liquid drops --------------------------------------------------------------------------------------

export interface Op2DropState {
  /** How far the hanging drip reaches below the letter (caps). */
  hang: number;
  /** Radius of the bulb at its end (caps). */
  bulb: number;
  /** Neck width as a fraction of the bulb (1 = no neck; 0 = pinched off). */
  neck: number;
  /** Falling drops (caps below the letter, radius in caps, vertical stretch). */
  drops: Array<{ y: number; r: number; stretch: number }>;
}

/** Period of one drip cycle (s) for site i. */
export function op2DropPeriod(seed: number, i: number, speedPct: number): number {
  return (1.7 + fxHash(seed, 71, i) * 1.1) / (speedPct / 100);
}

/**
 * One drip site of the Liquid drops effect at time t (word on screen since t0): it swells for 70 % of
 * its cycle, pinches for 8 %, lets the bulb go as a drop (falls with gravity) and springs back.
 */
export function op2DropState(t: number, t0: number, i: number, s: Pick<Op2LiquidSettings, 'dropsLength' | 'dropsSpeed' | 'dropsSize'>, seed: number): Op2DropState {
  const P = op2DropPeriod(seed, i, s.dropsSpeed);
  const delay = fxHash(seed, 72, i) * 0.7 * P;
  const L = 0.8 * (s.dropsLength / 100);
  const R = 0.12 * (s.dropsSize / 100);
  const local = t - t0 - delay;
  const out: Op2DropState = { hang: 0, bulb: 0, neck: 1, drops: [] };
  if (local < 0) return out;
  const k = Math.floor(local / P);
  const u = local / P - k;
  const g = 7.5 * (s.dropsSpeed / 100) ** 2; // caps / s^2
  const v0 = 0.35 * (s.dropsSpeed / 100);
  // drops let go by this cycle and the two before it, still falling
  for (let j = 0; j <= 2; j++) {
    const kk = k - j;
    if (kk < 0) break;
    const since = local - kk * P - 0.78 * P;
    if (since <= 0) continue;
    const y = L + R + v0 * since + 0.5 * g * since * since;
    if (y > 30) continue;
    out.drops.push({ y, r: R * 0.92, stretch: 1 + Math.min(0.6, (v0 + g * since) * 0.08) });
  }
  if (u < 0.7) {
    const p = easeInOutCubic(u / 0.7);
    out.hang = L * (0.12 + 0.88 * p);
    out.bulb = R * (0.35 + 0.65 * p);
    out.neck = 1 - 0.25 * p;
  } else if (u < 0.78) {
    const p = (u - 0.7) / 0.08;
    out.hang = L * (1 + 0.15 * p);
    out.bulb = R;
    out.neck = 0.75 * (1 - p);
  } else {
    // springs back up with a small wobble, then regrows next cycle
    const p = (u - 0.78) / 0.22;
    out.hang = L * (0.12 + 0.45 * Math.exp(-5 * p) * Math.cos(7 * p) ** 2);
    out.bulb = R * 0.3;
    out.neck = 0.9;
  }
  return out;
}

// ---- 4. Liquid text v1 --------------------------------------------------------------------------------

/** Per-word fade-in (s), the white flash on accent lines (s), the sideways exit smear (s). */
export const OP2_LIQ1_REVEAL = 0.22;
export const OP2_LIQ1_FLASH = 0.5;
export const OP2_LIQ1_SMEAR = 0.24;
/** Ghost copy: scale, opacity at 100 %. */
export const OP2_LIQ1_GHOST_SCALE = 2.7;
export const OP2_LIQ1_GHOST_ALPHA = 0.24;

export function op2Liq1IsAccent(s: Pick<Op2LiquidSettings, 'liq1AccentEvery'>, lineIndex: number): boolean {
  const n = s.liq1AccentEvery;
  return n > 0 && lineIndex % n === n - 1;
}

export function op2Liq1Melts(s: Pick<Op2LiquidSettings, 'liq1Melt' | 'liq1AccentEvery'>, lineIndex: number): boolean {
  return s.liq1Melt === 'all' || (s.liq1Melt === 'accent' && op2Liq1IsAccent(s, lineIndex));
}

/** A word's look at time t (it came in at `at`): opacity, and how white it still is (0-1). */
export function op2Liq1Word(t: number, at: number, accent: boolean, shine: boolean): { alpha: number; white: number } {
  const r = clamp01((t - at) / OP2_LIQ1_REVEAL);
  const alpha = 0.35 + 0.65 * easeOutCubic(r);
  if (!accent || !shine) return { alpha, white: 0 };
  return { alpha, white: 1 - smoothstep(0.08, OP2_LIQ1_FLASH, t - at) };
}

/**
 * The melt of a line: 0 until it starts, then 0 -> 1 over `ms`. 'sung': it starts when the last word's
 * voice ends (reference: ~0.25 s after the last word lands, the screen then stays dark until the next
 * line), never so late that it would not finish before the line leaves; 'leave': it ends as the line
 * leaves. Past 1 the line is gone.
 */
export function op2Liq1MeltP(t: number, lineEnd: number, ms: number, when: Op2Liq1MeltWhen = 'leave', sungEnd = lineEnd): number {
  const d = ms / 1000;
  const latest = lineEnd - d;
  const start = when === 'sung' ? Math.min(Math.max(sungEnd, lineEnd - 30), latest) : latest;
  return clamp01((t - start) / d);
}

/** Stretch of melt column i (seeded), at melt progress p: how many caps its bottom runs down (the glyphs above stretch with it). */
export function op2Liq1MeltLen(p: number, i: number, seed: number): number {
  if (p <= 0) return 0;
  // streaky but smooth across a letter (reference: long soft streaks, not noise): two slow waves and
  // a gentle per-column jitter
  const a = fxHash(seed, 81) * 6.28;
  const b = fxHash(seed, 82) * 6.28;
  const slow = 0.5 + 0.5 * Math.sin(i * 0.31 + a) * Math.sin(i * 0.097 + b);
  const fast = fxHash(seed, 83, i);
  const n = 0.35 + 0.55 * slow + 0.1 * fast;
  return p ** 1.2 * (0.6 + 4.5 * n);
}
