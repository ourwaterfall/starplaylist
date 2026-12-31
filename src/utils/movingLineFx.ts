/**
 * ourplaylist v2 "Moving line" (2026-12-28, the user: "add moving lines ... only one line, it moves in
 * different patterns then disappears and moves in different directions each video, with glow, or a
 * very smooth material, or plain ... comes on the screen then disappears in unique patterns"). v2
 * (same day: "make it a bit higher quality and curving more and more smooth and amazing quality
 * patterns"). 2026-12-31: the Forcefield and Fluid materials were removed and "Star line" added: the
 * line drawn with the Star border's own star / comet light (sparkle head with a cross of light, a
 * glowing trail fading behind it, radial bloom, drifting sparkle dust), via starBorderFx.ts.
 *
 * ONE ribbon is on screen at a time. Each pass it comes on screen (slides in from outside the frame,
 * draws on from its tip, unspools from a point, or fades in), travels along a long flowing path that
 * uses most of the frame (S-sweep, ribbon loop, unwinding spiral, figure-8, swoop, double wave, orbit
 * around the lyrics, comet arc) and leaves (slides off, fades along its length from the tail, dissolves
 * into fine particles drifting along the path, shrinks into a glowing point, or retracts). Which
 * pattern, which mirror / direction, and which entry / exit come from a per-video seed (the song's
 * title + artist, or its first lyric lines) mixed with the style's Shuffle number, so every video
 * differs and the preview draws exactly what the export draws (no frame-to-frame memory: a frame is a
 * pure function of the song time).
 *
 * Paths: each pattern is a control polygon in frame-relative coordinates (seeded jitter, mirrored /
 * reversed per pass), turned into a clamped uniform cubic B-spline (C2: the curvature changes smoothly,
 * no kinks), given a gentle low-frequency sideways drift (so each pass feels hand-drawn), extended
 * along its end tangents until both ends are outside the frame, and resampled at an equal arc-length
 * step. Motion: the head follows a trapezoid speed profile with smoothstep ramps (ease in, constant
 * cruising speed, ease out; velocity and acceleration continuous).
 *
 * Drawing: movingLineGl.ts renders the ribbon as a triangle strip plus a round head cap with the
 * material in a fragment shader (analytic distance-field edges, fwidth anti-aliasing) on the shared
 * WebGL2 context (op2FxGl.ts); without WebGL2 the Canvas 2D stand-in here draws it (tapered filled
 * outline, round head, layered glow).
 */
import { renderMovingLineGl } from './movingLineGl';
import { drawStarBorder, drawStarMotes, starColors, type StarMote, type StarState } from './starBorderFx';
import type { Outline } from './edgeShape';
import { edgeFxColor, edgeFxIsLight, edgeFxPx, hash01, parseColor, rng, STAR_BORDER_DEFAULTS, type EdgeFxColors, type EdgeFxPlanLike, type EdgeFxScreen, type StarBorderSettings, EDGE_FX_COLORS } from './op2EdgeFx';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

// ---- settings ------------------------------------------------------------------------------------

export type MovingLineMaterial = 'plain' | 'glow' | 'star';
export const ML_MATERIALS: readonly MovingLineMaterial[] = ['plain', 'glow', 'star'];
export const ML_MATERIAL_LABELS: Record<MovingLineMaterial, string> = { plain: 'Plain', glow: 'Glow', star: 'Star line' };
/** Saved projects may still hold a removed material: Forcefield and Fluid load as Glow (the closest look left). */
const ML_LEGACY_MATERIAL: Record<string, MovingLineMaterial> = { forcefield: 'glow', fluid: 'glow' };

export type MovingLinePattern =
  | 'sweep'
  | 'ribbon'
  | 'spiral'
  | 'figure8'
  | 'swoop'
  | 'doublewave'
  | 'orbit'
  | 'comet'
  | 'heart'
  | 'infinity'
  | 'rose'
  | 'swirl'
  | 'cardioid'
  | 'helix'
  | 'twist'
  | 'crash'
  | 'pendulum'
  | 'boomerang'
  | 'corkscrew'
  | 'petal'
  | 'ellipse'
  | 'tornado'
  | 'swell'
  | 'swan'
  | 'bounce'
  | 'scribble'
  | 'swoosh'
  | 'leaf'
  | 'butterfly'
  | 'trefoil';
export const ML_PATTERNS: readonly MovingLinePattern[] = [
  'sweep',
  'ribbon',
  'spiral',
  'figure8',
  'swoop',
  'doublewave',
  'orbit',
  'comet',
  'heart',
  'infinity',
  'rose',
  'swirl',
  'cardioid',
  'helix',
  'twist',
  'crash',
  'pendulum',
  'boomerang',
  'corkscrew',
  'petal',
  'ellipse',
  'tornado',
  'swell',
  'swan',
  'bounce',
  'scribble',
  'swoosh',
  'leaf',
  'butterfly',
  'trefoil',
];
export const ML_PATTERN_LABELS: Record<MovingLinePattern | 'random', string> = {
  random: 'Random (each pass)',
  sweep: 'S-sweep',
  ribbon: 'Ribbon loop',
  spiral: 'Unwinding spiral',
  figure8: 'Figure-8',
  swoop: 'Swoop',
  doublewave: 'Double wave',
  orbit: 'Orbit',
  comet: 'Comet arc',
  heart: 'Heart',
  infinity: 'Infinity',
  rose: 'Rose',
  swirl: 'Spirograph swirl',
  cardioid: 'Cardioid loop',
  helix: 'Double helix',
  twist: 'Ribbon twist',
  crash: 'Wave crash',
  pendulum: 'Pendulum swing',
  boomerang: 'Boomerang',
  corkscrew: 'Corkscrew',
  petal: 'Petal ring',
  ellipse: 'Orbit ellipse',
  tornado: 'Tornado',
  swell: 'Ocean swell',
  swan: 'Swan neck',
  bounce: 'Bounce arcs',
  scribble: 'Scribble flourish',
  swoosh: 'Signature swoosh',
  leaf: 'Falling leaf',
  butterfly: 'Butterfly',
  trefoil: 'Trefoil knot',
};
/** v1 pattern ids (saved styles) -> the v2 pattern closest to them. */
const LEGACY_PATTERN: Record<string, MovingLinePattern> = { diagonal: 'comet', scurve: 'sweep', wave: 'doublewave', arc: 'swoop', zigzag: 'doublewave', loop: 'ribbon' };

export type MovingLineEntry = 'random' | 'slide' | 'draw' | 'unspool' | 'fade';
export const ML_ENTRIES: readonly MovingLineEntry[] = ['random', 'slide', 'draw', 'unspool', 'fade'];
export const ML_ENTRY_LABELS: Record<MovingLineEntry, string> = { random: 'Random', slide: 'Slide in', draw: 'Draw on', unspool: 'Unspool', fade: 'Fade in' };
export type MovingLineExit = 'random' | 'slide' | 'fade' | 'dissolve' | 'shrink' | 'retract';
export const ML_EXITS: readonly MovingLineExit[] = ['random', 'slide', 'fade', 'dissolve', 'shrink', 'retract'];
export const ML_EXIT_LABELS: Record<MovingLineExit, string> = { random: 'Random', slide: 'Slide off', fade: 'Fade along', dissolve: 'Dissolve', shrink: 'Shrink to a point', retract: 'Retract' };

export type MovingLineTiming = 'interval' | 'line';
/**
 * Which screens a pass may start on (2026-12-29, Primo v2: "add the moving lines to primo v2 ... either
 * for normal words, big words or both"): a pass only starts while a normal-words screen (a lyric line /
 * verse row) or a big-word screen is on, or on any screen ('both', the default and the old behaviour).
 * A pass that has started always finishes (never cut off when the screen changes).
 */
export type MovingLineApply = 'normal' | 'big' | 'both';
export const ML_APPLY_LABELS: Record<MovingLineApply, string> = { normal: 'Normal words', big: 'Big words', both: 'Both' };
export type MovingLineQuality = 'low' | 'medium' | 'high';

export interface MovingLineSettings {
  on: boolean;
  material: MovingLineMaterial;
  /** Path shape: Random = a new one every pass (each shape once before any repeats), or always one. */
  pattern: MovingLinePattern | 'random';
  /** How it comes on screen (Random = per pass). */
  entry: MovingLineEntry;
  /** How it leaves (Random = per pass). */
  exit: MovingLineExit;
  /** Colour mode, as the edge effects: match the screen's (inverting) text colour, own colour, own colour inverting. */
  colors: EdgeFxColors;
  color: string;
  /** Line thickness, px at 360 px frame width. */
  thickness: number;
  /** Length of the line (its tail), x the frame's short side. */
  length: number;
  /** Travel speed (1 = a pass of about 3.2 s). */
  speed: number;
  /** Glow amount (0 = none). */
  glow: number;
  /** 0 = brisk ease in / out and a crisper drift, 1 = long soft ease in / out. */
  smoothness: number;
  /** Drawn over everything (default: after the lyrics, watermarks and every symbol) or behind the lyrics. */
  layer: 'behind' | 'over';
  /** Settings version (2: layer defaults to Over; older saves migrate to Over). */
  v: number;
  /** %. */
  opacity: number;
  /** A new pass every N seconds, or with each new lyric line (when no pass is running). */
  timing: MovingLineTiming;
  every: number;
  /** Shuffle: mixed into the per-video seed (the Shuffle button picks a new one). */
  seed: number;
  /** Which screens it runs on: normal words, big words, or both (default). */
  apply: MovingLineApply;
  /** Editor preview resolution (the export always renders sharp). */
  quality: MovingLineQuality;
}

export const MOVING_LINE_DEFAULTS: MovingLineSettings = {
  on: false,
  material: 'glow',
  pattern: 'random',
  entry: 'random',
  exit: 'random',
  colors: 'match',
  color: '#ffffff',
  thickness: 6,
  length: 1.3,
  speed: 1,
  glow: 1,
  smoothness: 0.7,
  layer: 'over',
  v: 2,
  opacity: 90,
  timing: 'interval',
  every: 4,
  seed: 0,
  apply: 'both',
  quality: 'medium',
};

export const MOVING_LINE_RANGES = {
  thickness: [0.5, 16],
  length: [0.1, 3],
  speed: [0.25, 3],
  glow: [0, 2],
  smoothness: [0, 1],
  opacity: [0, 100],
  every: [1, 30],
  seed: [0, 99999],
} as const;

const num = (v: unknown, r: readonly [number, number], d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(r[1], Math.max(r[0], v)) : d);
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);

export function sanitizeMovingLine(raw: unknown): MovingLineSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const D = MOVING_LINE_DEFAULTS;
  const R = MOVING_LINE_RANGES;
  const pat = typeof r.pattern === 'string' && LEGACY_PATTERN[r.pattern] ? LEGACY_PATTERN[r.pattern] : r.pattern;
  const mat = typeof r.material === 'string' && ML_LEGACY_MATERIAL[r.material] ? ML_LEGACY_MATERIAL[r.material] : r.material;
  return {
    on: typeof r.on === 'boolean' ? r.on : D.on,
    material: pick(mat, ML_MATERIALS, D.material),
    pattern: pick(pat, ['random', ...ML_PATTERNS] as const, D.pattern),
    entry: pick(r.entry, ML_ENTRIES, D.entry),
    exit: pick(r.exit, ML_EXITS, D.exit),
    colors: pick(r.colors, EDGE_FX_COLORS, D.colors),
    color: typeof r.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.color) ? r.color.toLowerCase() : D.color,
    thickness: num(r.thickness, R.thickness, D.thickness),
    length: num(r.length, R.length, D.length),
    speed: num(r.speed, R.speed, D.speed),
    glow: num(r.glow, R.glow, D.glow),
    smoothness: num(r.smoothness, R.smoothness, D.smoothness),
    // v1 saves (no v) drew behind the lyrics by default: they move to Over everything (2026-12-28)
    layer: r.v === 2 ? pick(r.layer, ['behind', 'over'] as const, D.layer) : 'over',
    v: 2,
    opacity: num(r.opacity, R.opacity, D.opacity),
    timing: pick(r.timing, ['interval', 'line'] as const, D.timing),
    every: num(r.every, R.every, D.every),
    seed: Math.round(num(r.seed, R.seed, D.seed)),
    apply: pick(r.apply, ['normal', 'big', 'both'] as const, D.apply),
    quality: pick(r.quality, ['low', 'medium', 'high'] as const, D.quality),
  };
}

// ---- seed ----------------------------------------------------------------------------------------

/** The per-video seed (uint32): FNV-1a of the video's key (title | artist, or its first lyric lines) mixed with Shuffle. */
export function mlVideoSeed(key: string, shuffle: number): number {
  let h = 2166136261 >>> 0;
  const s = `${key}#${Math.round(shuffle)}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  return h >>> 0;
}

/** The video key the renderer uses: title | artist, or (no title) the first lyric lines. */
export function mlVideoKey(title: string | undefined, artist: string | undefined, lines: ReadonlyArray<{ text?: string }>): string {
  const ta = `${(title ?? '').trim()}|${(artist ?? '').trim()}`;
  if (ta !== '|') return ta;
  return lines
    .slice(0, 3)
    .map((l) => (l?.text ?? '').trim())
    .join('/');
}

const rand = (seed: number, k: number, salt: number) => rng(((seed ^ Math.imul(k + 1, 0x9e3779b1) ^ Math.imul(salt + 7, 0x85ebca6b)) >>> 0) / 4294967296);

// ---- passes --------------------------------------------------------------------------------------

/** Seconds a pass takes at speed 1. */
export const ML_PASS_SEC = 3.2;
/** Interval passes start this long after each N-second mark. */
const ML_OFFSET = 0.3;

export interface MlPass {
  k: number;
  start: number;
  dur: number;
}

const passDur = (s: MovingLineSettings) => ML_PASS_SEC / Math.max(0.05, s.speed);

let lineCache: { starts: ReadonlyArray<{ start: number }>; dur: number; apply: MovingLineApply; kept: MlPass[] } | null = null;

/** True when a screen of this kind (`big` = a big-word screen) takes passes under Apply to. */
const mlApplies = (apply: MovingLineApply, big: boolean | undefined) => apply === 'both' || (apply === 'big') === Boolean(big);

/** The screen on at `t` in plan.lines (sorted by start), or -1. */
function mlScreenAt(plan: EdgeFxPlanLike, t: number): number {
  let a = 0;
  let b = plan.lines.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (plan.lines[m].start <= t) a = m + 1;
    else b = m;
  }
  return a - 1;
}

/**
 * The line mode's passes: one per lyric line (of the kind Apply to picks) that starts while no pass is
 * running (never two at once).
 */
export function mlLinePasses(plan: EdgeFxPlanLike | null, dur: number, apply: MovingLineApply = 'both'): MlPass[] {
  if (!plan) return [];
  if (lineCache && lineCache.starts === plan.lines && lineCache.dur === dur && lineCache.apply === apply) return lineCache.kept;
  const kept: MlPass[] = [];
  let end = -Infinity;
  plan.lines.forEach((l, i) => {
    if (!mlApplies(apply, l.big)) return;
    if (l.start >= end + 0.1) {
      kept.push({ k: i, start: l.start, dur });
      end = l.start + dur;
    }
  });
  lineCache = { starts: plan.lines, dur, apply, kept };
  return kept;
}

/** The pass running at `t` (at most one), or null. */
export function mlPassAt(s: MovingLineSettings, plan: EdgeFxPlanLike | null, t: number): MlPass | null {
  const D = passDur(s);
  if (s.timing === 'line') {
    const list = mlLinePasses(plan, D, s.apply);
    let a = 0;
    let b = list.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (list[m].start <= t) a = m + 1;
      else b = m;
    }
    const p = a > 0 ? list[a - 1] : null;
    return p && t - p.start < p.dur ? p : null;
  }
  const every = Math.max(1, s.every);
  const dur = Math.min(D, every - 0.15);
  const k = Math.floor((t - ML_OFFSET) / every);
  if (k < 0) return null;
  const start = ML_OFFSET + k * every;
  if (t - start >= dur) return null;
  // Apply to: the pass only runs when it starts on a screen of the chosen kind (it then finishes)
  if (s.apply !== 'both') {
    if (!plan || !plan.lines.length) return null;
    const i = mlScreenAt(plan, start);
    if (i < 0 || !mlApplies(s.apply, plan.lines[i].big)) return null;
  }
  return { k, start, dur };
}

// ---- path ----------------------------------------------------------------------------------------

export interface MlShape {
  /** Points at an equal arc-length step `step` (frame px), x,y interleaved. */
  pts: Float32Array;
  n: number;
  step: number;
  /** Path length (frame px). */
  L: number;
  /** Arc range of the part well inside the frame (on-screen entries / exits happen in it). */
  on0: number;
  on1: number;
  pattern: MovingLinePattern;
  entry: Exclude<MovingLineEntry, 'random'>;
  exit: Exclude<MovingLineExit, 'random'>;
  /** Mirror / direction variant (bit 0 mirror x, bit 1 mirror y, bit 2 reversed). */
  variant: number;
  /** Direction of travel where the line comes on screen (radians), for tests / variety checks. */
  angle: number;
}

/** Random: every pattern once per ML_PATTERNS.length passes (a seeded shuffle bag), never the same twice in a row across bags. */
export function mlPatternFor(s: MovingLineSettings, seed: number, k: number): MovingLinePattern {
  if (s.pattern !== 'random') return s.pattern;
  const N = ML_PATTERNS.length;
  const bag = (b: number) => {
    const order = [...ML_PATTERNS];
    const r = rand(seed, b, 11);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  };
  const b = Math.floor(k / N);
  const o = bag(b);
  if (b > 0 && o[0] === bag(b - 1)[N - 1]) [o[0], o[1]] = [o[1], o[0]];
  return o[k % N];
}

/** The mirror / direction variant of pass k: a seeded walk through the 8 variants, never the same twice in a row. */
export function mlVariantFor(seed: number, k: number): number {
  const v = (j: number) => (Math.floor(rand(seed, 0, 5)() * 8) + j * 3 + Math.floor(rand(seed, j, 23)() * 2) * 2) & 7;
  const a = v(k);
  return k > 0 && a === v(k - 1) ? (a + 5) & 7 : a;
}

function weighted<T>(r: number, items: ReadonlyArray<[T, number]>): T {
  let sum = 0;
  for (const [, w] of items) sum += w;
  let x = r * sum;
  for (const [v, w] of items) {
    if ((x -= w) <= 0) return v;
  }
  return items[items.length - 1][0];
}

/**
 * The pattern's control polygon, frame-relative (x, y in 0..1 cover the frame; the ends sit outside
 * it). Every pattern sweeps through most of the frame. `j(a)` = seeded jitter in -a..a.
 */
function controlPolygon(pattern: MovingLinePattern, j: (a: number) => number, aspect: number): number[] {
  const P: number[] = [];
  const add = (x: number, y: number) => P.push(x, y);
  /** A control point `dist` (x frame width) along the curve's tangent at parameter a: dir -1 before the start, 1 after the end. */
  const lead = (f: (a: number) => [number, number], a: number, dir: number, dist: number) => {
    const p0 = f(a);
    const p1 = f(a + dir * 1e-3);
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const d = Math.hypot(dx, dy * aspect) || 1;
    add(p0[0] + (dx / d) * dist, p0[1] + (dy / d) * dist);
  };
  /** Frame point of a shape in a unit box (u, v in -1..1, v down): sx / sy = half its size x the frame. */
  const at = (u: number, v: number, sx = 0.42, sy = 0.36, cx = 0.5, cy = 0.5): [number, number] => [cx + u * sx, cy + v * sy];
  /**
   * A parametric curve f over t0..t1 (N samples), led in from outside the frame and out again: the
   * lead points sit beyond each end along a mix of its tangent and the outward direction from the
   * frame's centre, so the line swings in and out on a curve rather than a straight run.
   */
  const curve = (f: (t: number) => [number, number], t0: number, t1: number, N: number, k = 0.75) => {
    const unit = (dx: number, dy: number): [number, number] => {
      const d = Math.hypot(dx, dy * aspect) || 1;
      return [dx / d, dy / d];
    };
    const p0 = f(t0);
    const p1 = f(t1);
    const e = (t1 - t0) * 1e-3;
    const a0 = f(t0 + e);
    const a1 = f(t1 - e);
    const T0 = unit(a0[0] - p0[0], a0[1] - p0[1]);
    const T1 = unit(p1[0] - a1[0], p1[1] - a1[1]);
    const R0 = unit(p0[0] - 0.5, p0[1] - 0.5);
    const R1 = unit(p1[0] - 0.5, p1[1] - 0.5);
    // the lead direction: along the tangent, bent outward, never doubling back on the curve
    const dot = (a: [number, number], b: [number, number]) => a[0] * b[0] + a[1] * b[1] * aspect * aspect;
    const dir = (T: [number, number], R: [number, number]): [number, number] => {
      const d = unit(T[0] + R[0] * 1.3, T[1] + R[1] * 1.3);
      // the lead must head out of the frame (a curve leaving inward turns outward through a soft hairpin)
      return dot(d, R) < 0.25 ? unit(R[0] + T[0] * 0.3, R[1] + T[1] * 0.3) : d;
    };
    // the lead point: k along that direction, and on until it is well outside the frame
    const leadPt = (p: [number, number], d: [number, number]): [number, number] => {
      let x = p[0] + d[0] * k;
      let y = p[1] + d[1] * k;
      for (let g = 0; g < 60 && x > -0.15 && x < 1.15 && y > -0.12 && y < 1.12; g++) {
        x += d[0] * 0.05;
        y += d[1] * 0.05;
      }
      return [x, y];
    };
    add(...leadPt(p0, dir([-T0[0], -T0[1]], R0)));
    for (let i = 0; i <= N; i++) add(...f(t0 + ((t1 - t0) * i) / N));
    add(...leadPt(p1, dir(T1, R1)));
  };
  const pts = (list: number[]) => {
    for (let i = 0; i < list.length; i += 2) add(list[i], list[i + 1]);
  };
  switch (pattern) {
    case 'sweep': {
      // a long graceful S: across the top, sweeping back through the middle, out across the bottom
      const t = 0.12 + j(0.04);
      const b = 0.88 + j(0.04);
      add(-0.45, t - 0.02);
      add(0.25, t - 0.04);
      add(0.95 + j(0.04), t + 0.06);
      add(0.92, 0.36 + j(0.04));
      add(0.5 + j(0.06), 0.5 + j(0.03));
      add(0.08, 0.64 + j(0.04));
      add(0.05 + j(0.04), b - 0.06);
      add(0.75, b + 0.04);
      add(1.45, b + 0.02);
      break;
    }
    case 'ribbon': {
      // rises across the frame, makes one round loop, and leaves the other way
      const cx = 0.56 + j(0.06);
      const cy = 0.34 + j(0.05);
      const rx = 0.24 + j(0.03);
      const ry = rx / aspect;
      add(-0.45, 0.86 + j(0.04));
      add(0.0, 0.8);
      add(cx - rx * 0.6, cy + ry * 2.3);
      // the loop: an ellipse, counter-clockwise on screen, entered from below-left
      for (let i = 0; i <= 8; i++) {
        const a = Math.PI * 0.6 - (i / 8) * Math.PI * 2.05;
        add(cx + Math.cos(a) * rx * 1.25, cy + Math.sin(a) * ry * 1.25);
      }
      add(cx + rx * 1.1, cy + ry * 2.4);
      add(1.0, 0.82 + j(0.04));
      add(1.45, 0.86);
      break;
    }
    case 'spiral': {
      // comes in on a wide arm, curls round the middle and unwinds back out on the other arm (px-round)
      const cx = 0.5 + j(0.05);
      const cy = 0.48 + j(0.03);
      const turns = 2.7 + j(0.2);
      const a0 = Math.PI * (0.85 + j(0.15));
      const R0 = (Math.hypot(1, aspect) / 2) * 1.08;
      const rmin = 0.09;
      const kx = 2.3;
      const N = 56;
      for (let i = 0; i <= N; i++) {
        const f = i / N;
        // logarithmic-style arms: r grows exponentially away from the middle (soft |x| so the turn is smooth)
        const x = Math.sqrt((2 * f - 1) ** 2 + 0.004) - Math.sqrt(0.004);
        const r = rmin + (R0 - rmin) * ((Math.exp(kx * x) - 1) / (Math.exp(kx * (1 - Math.sqrt(0.004))) - 1));
        const a = a0 + f * turns * Math.PI * 2;
        add(cx + Math.cos(a) * r, cy + (Math.sin(a) * r * 1.3) / aspect);
      }
      break;
    }
    case 'figure8': {
      // a tall figure-8 through the frame: in across the top, round both lobes, out across the top
      const cx = 0.5 + j(0.04);
      const ax = 0.4 + j(0.03);
      const ay = 0.36 + j(0.03);
      const N = 16;
      const pt = (a: number): [number, number] => [cx + Math.sin(2 * a) * ax * 1.15, 0.5 + Math.sin(a) * ay * 1.12];
      add(1.45, -0.2 + j(0.05));
      for (let i = 0; i <= N; i++) add(...pt(-Math.PI / 2 + (i / N) * Math.PI * 2));
      add(-0.45, -0.2 + j(0.05));
      break;
    }
    case 'swoop': {
      // dives from high on one side down past the lyrics and swoops back up and out the other
      const d = 0.9 + j(0.05);
      const sx = j(0.06);
      add(-0.45, 0.02);
      add(-0.05, 0.14);
      add(0.12 + sx, d - 0.1);
      add(0.5 + sx, d + 0.12);
      add(0.88 + sx, d - 0.1);
      add(1.05, 0.14);
      add(1.45, 0.02);
      break;
    }
    case 'doublewave': {
      // two long waves down the frame (one wavelength = 0.75 of the height), the swing widest in the middle
      const ph = j(Math.PI);
      const amp = 0.45 + j(0.03);
      const N = 26;
      add(0.5 + Math.sin(-0.3 * Math.PI * (8 / 3) + ph) * amp * 0.55, -0.45);
      for (let i = 0; i <= N; i++) {
        const y = -0.25 + (1.5 * i) / N;
        const env = 0.75 + 0.25 * Math.sin(Math.PI * Math.min(1, Math.max(0, y)));
        add(0.5 + Math.sin(y * Math.PI * (8 / 3) + ph) * amp * env, y);
      }
      add(0.5 + Math.sin(1.3 * Math.PI * (8 / 3) + ph) * amp * 0.55, 1.45);
      break;
    }
    case 'orbit': {
      // swings in along the top and orbits once around the lyric block before flying off
      const cx = 0.5 + j(0.03);
      const cy = 0.5 + j(0.04);
      const rx = 0.46 + j(0.03);
      const ry = 0.3 + j(0.03);
      const span = Math.PI * (2.4 + j(0.08));
      const pt = (a: number): [number, number] => {
        const g = 1 + 0.16 * ((a + Math.PI / 2) / span);
        return [cx + Math.cos(a) * rx * g, cy + Math.sin(a) * ry * g];
      };
      const N = 14;
      add(-0.45, -0.25 + j(0.05));
      for (let i = 0; i <= N; i++) add(...pt(-Math.PI / 2 + (i / N) * span));
      add(1.45, 0.95 + j(0.05));
      break;
    }
    case 'comet': {
      // one long high arc, like a comet, from low on one side over the top and down out the other
      const top = 0.08 + j(0.05);
      add(-0.45, 1.05 + j(0.05));
      add(-0.05, 0.75);
      add(0.22, top);
      add(0.72 + j(0.06), top - 0.06);
      add(1.0, 0.42 + j(0.08));
      add(1.45, 0.7 + j(0.08));
      break;
    }
    case 'heart': {
      // a heart drawn in one stroke from its point: two round lobes and a soft notch
      const w = 0.4 + j(0.03);
      pts([0.28, 1.25, 0.5, 0.74, 0.5 - w, 0.5, 0.5 - w * 1.05, 0.26, 0.5 - w * 0.45, 0.14, 0.5, 0.34, 0.5 + w * 0.45, 0.14, 0.5 + w * 1.05, 0.26, 0.5 + w, 0.5, 0.5, 0.74, 0.72, 1.25]);
      break;
    }
    case 'infinity': {
      // a lying-down figure-8 (lemniscate of Bernoulli): in from below through the crossing, round both lobes, out the top
      const cy = 0.5 + j(0.05);
      const f = (t: number) => at((1.05 * Math.cos(t)) / (1 + Math.sin(t) ** 2), (1.2 * Math.sin(t) * Math.cos(t)) / (1 + Math.sin(t) ** 2), 0.46, 0.4, 0.5, cy);
      add(1.4, 0.95);
      for (let i = 0; i <= 32; i++) add(...f(Math.PI / 2 + (i / 32) * Math.PI * 2));
      add(-0.4, 0.05);
      break;
    }
    case 'rose': {
      // a rose curve (r = cos 3/2 theta): six overlapping petals
      const a0 = j(0.3);
      curve((t) => {
        const r = Math.cos(1.5 * t);
        return at(r * Math.cos(t + a0), r * Math.sin(t + a0), 0.46, 0.4);
      }, 0, Math.PI * 4, 72);
      break;
    }
    case 'swirl': {
      // a spirograph (hypotrochoid) swirl: a rounded triangle with a loop at each corner
      const d = 2.3 + j(0.15);
      curve((t) => at((2 * Math.cos(t) + d * Math.cos(2 * t)) / (2 + d), (2 * Math.sin(t) - d * Math.sin(2 * t)) / (2 + d), 0.46, 0.4), 0, Math.PI * 2, 36);
      break;
    }
    case 'cardioid': {
      // a cardioid-like limacon: one big round loop with a small loop inside it
      const b = 0.3 + j(0.05);
      curve((t) => {
        const r = b + Math.cos(t);
        return at((r * Math.cos(t)) / (1 + b) - 0.3, (r * Math.sin(t)) / (1 + b), 0.8, 0.8);
      }, 0, Math.PI * 2, 32);
      break;
    }
    case 'helix': {
      // down the frame on one strand of a double helix, round the bottom, and back up on the other
      const amp = 0.42 + j(0.03);
      const ph = j(0.5);
      const N = 14;
      for (let i = 0; i <= N; i++) {
        const y = -0.35 + (1.5 * i) / N;
        add(0.5 + amp * Math.sin(y * Math.PI * 2.4 + ph), y);
      }
      add(0.5, 1.4);
      for (let i = N; i >= 0; i--) {
        const y = -0.35 + (1.5 * i) / N;
        add(0.5 - amp * Math.sin(y * Math.PI * 2.4 + ph) + 0.04, y);
      }
      break;
    }
    case 'twist': {
      // across the frame in three big looping twists (a prolate trochoid)
      const cy = 0.45 + j(0.06);
      const T = Math.PI * 6;
      curve((t) => at(-1.25 + (2.5 * t) / T - 0.34 * Math.sin(t), -0.5 * Math.cos(t), 0.5, 0.6, 0.5, cy), Math.PI, T + Math.PI, 60, 0.5);
      break;
    }
    case 'crash': {
      // a wave building up, curling over at the top and crashing down the other side
      pts([-0.45, 0.9, 0.05, 0.84, 0.42, 0.66, 0.68, 0.36, 0.74, 0.14, 0.56, 0.06, 0.4, 0.16, 0.44, 0.32, 0.6, 0.34, 0.7 + j(0.04), 0.46, 0.86, 0.74, 1.0, 0.95, 1.2, 1.3]);
      break;
    }
    case 'pendulum': {
      // swings back and forth on wider and wider arcs below a pivot above the frame, turning round softly
      const sw = 2.5 + j(0.2);
      const amp = 0.52 + j(0.04);
      curve((t) => {
        const th = amp * Math.sin(t);
        const rho = 0.85 + (1.5 * t) / (Math.PI * sw);
        return [0.5 + rho * Math.sin(th) * 0.62, -0.22 + (rho * Math.cos(th)) / aspect];
      }, 0, Math.PI * sw, 40);
      break;
    }
    case 'boomerang': {
      // flies out in a wide curve, turns, and comes back across its own path
      pts([-0.45, 1.05, 0.1, 0.78, 0.6, 0.42, 0.88, 0.16, 0.72, 0.04, 0.42, 0.1, 0.24, 0.34, 0.3, 0.62, 0.58, 0.86, 0.9 + j(0.04), 1.0, 1.45, 1.1]);
      break;
    }
    case 'corkscrew': {
      // down the frame through four round loops, drifting across as it goes
      const T = Math.PI * 8;
      curve((t) => at(0.36 * Math.cos(t) + 0.5 * (t / T - 0.5), -1.25 + (2.5 * t) / T - 0.3 * Math.sin(t), 0.66, 0.5), 0, T + Math.PI, 76, 0.5);
      break;
    }
    case 'petal': {
      // a ring with five soft petals round the lyrics, a little more than once round
      const a0 = j(Math.PI);
      curve((t) => {
        const r = 1 + 0.16 * Math.sin(5 * t + a0);
        return at(r * Math.cos(t) * 0.95, r * Math.sin(t), 0.42, 0.32);
      }, -Math.PI / 2, Math.PI * 1.75, 48);
      break;
    }
    case 'ellipse': {
      // a tilted orbit that precesses as it goes round about one and a third times
      const tilt = 0.6 + j(0.1);
      curve((t) => {
        const a = tilt + 0.35 * (t / (Math.PI * 2.7));
        const x = Math.cos(t) * 1.05;
        const y = Math.sin(t) * 0.45;
        return at(x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), 0.44, 0.42);
      }, 0, Math.PI * 2.7, 40);
      break;
    }
    case 'tornado': {
      // a funnel: wide loops at the top narrowing as it twists down the frame
      const T = Math.PI * 8;
      curve((t) => {
        const f = t / T;
        const r = 0.95 - 0.42 * f;
        return at(r * Math.sin(t), -1.15 + 2.2 * f + 0.45 * r * Math.cos(t), 0.44, 0.46);
      }, 0, T, 64, 0.5);
      break;
    }
    case 'swell': {
      // long rolling ocean swells, rising across the frame
      const ph = j(Math.PI);
      const N = 24;
      for (let i = 0; i <= N; i++) {
        const x = -0.45 + (1.9 * i) / N;
        add(x, 0.82 - 0.45 * x + 0.12 * Math.sin(x * Math.PI * 2.6 + ph) + 0.035 * Math.sin(x * Math.PI * 6.1 + ph * 2));
      }
      break;
    }
    case 'swan': {
      // a swan's neck: a tall S rising from below, the head curling over at the top
      pts([-0.45, 1.05, 0.15, 0.96, 0.5, 0.82, 0.64, 0.6, 0.46, 0.42, 0.3, 0.26, 0.38, 0.1, 0.6, 0.06, 0.74, 0.17, 0.66 + j(0.03), 0.3, 0.86, 0.26, 1.45, 0.12]);
      break;
    }
    case 'bounce': {
      // bounces across the frame on smaller and smaller arcs, each touch-down a small soft loop
      const fl = 0.9 + j(0.03);
      const T = Math.PI * 8;
      curve((t) => {
        const dec = 0.45 + 0.55 * Math.exp((-0.4 * t) / (Math.PI * 2));
        return [-0.15 + (1.3 * t) / T - 0.32 * dec * Math.sin(t), fl - 0.7 * dec * (0.5 - 0.5 * Math.cos(t))];
      }, Math.PI, T + Math.PI, 80, 0.5);
      break;
    }
    case 'scribble': {
      // a calligraphic flourish: three loops of different sizes strung across the frame
      const d = j(0.04);
      pts([-0.45, 0.4, 0.1, 0.24, 0.42, 0.5 + d, 0.2, 0.78, -0.04, 0.56, 0.24, 0.38, 0.62, 0.48, 0.86, 0.74 - d, 0.6, 0.94, 0.38, 0.74, 0.62, 0.52, 0.94, 0.3, 0.88, 0.06, 0.6, 0.1, 0.7, 0.32, 1.45, 0.26]);
      break;
    }
    case 'swoosh': {
      // a signature: a big loop to start, then one long underline swoosh rising off the frame
      pts([-0.45, 0.58, 0.1, 0.46, 0.32, 0.24, 0.22, 0.1, 0.06, 0.2, 0.12, 0.46, 0.3, 0.76, 0.62, 0.86, 0.92 + j(0.03), 0.7, 1.45, 0.42]);
      break;
    }
    case 'leaf': {
      // a falling leaf: sways side to side down the frame with a little upward curl at each end of a sway
      const T = Math.PI * 4.5;
      curve((t) => [0.5 + 0.42 * Math.sin(t), -0.18 + (1.3 * t) / T - 0.085 * Math.cos(2 * t)], 0, T, 54, 0.5);
      break;
    }
    case 'butterfly': {
      // four wings round the middle (a quadrifolium), the upper pair larger
      curve((t) => {
        const r = Math.cos(2 * t);
        const v = r * Math.sin(t);
        return at(r * Math.cos(t), v * (1.05 - 0.3 * Math.tanh(4 * v)), 0.46, 0.46);
      }, 0, Math.PI * 2, 48);
      break;
    }
    case 'trefoil': {
      // the trefoil knot's three interlaced lobes
      const a0 = j(0.4);
      curve((t) => at((Math.sin(t + a0) + 2 * Math.sin(2 * t + a0)) / 3, (Math.cos(t + a0) - 2 * Math.cos(2 * t + a0)) / 3, 0.46, 0.4), 0, Math.PI * 2, 40);
      break;
    }
  }
  return P;
}

/** Clamped uniform cubic B-spline through a control polygon (C2), `per` samples per span. */
export function bspline(c: number[], per: number): number[] {
  const n0 = c.length / 2;
  if (n0 < 2) return c.slice();
  // triple the end points so the curve starts and ends on them
  const P: number[] = [c[0], c[1], c[0], c[1], ...c, c[c.length - 2], c[c.length - 1], c[c.length - 2], c[c.length - 1]];
  const n = P.length / 2;
  const out: number[] = [];
  for (let i = 0; i < n - 3; i++) {
    for (let k = 0; k < per || (i === n - 4 && k === per); k++) {
      const u = k / per;
      const u2 = u * u;
      const u3 = u2 * u;
      const b0 = (1 - u) ** 3 / 6;
      const b1 = (3 * u3 - 6 * u2 + 4) / 6;
      const b2 = (-3 * u3 + 3 * u2 + 3 * u + 1) / 6;
      const b3 = u3 / 6;
      out.push(
        b0 * P[i * 2] + b1 * P[i * 2 + 2] + b2 * P[i * 2 + 4] + b3 * P[i * 2 + 6],
        b0 * P[i * 2 + 1] + b1 * P[i * 2 + 3] + b2 * P[i * 2 + 5] + b3 * P[i * 2 + 7],
      );
    }
  }
  return out;
}

const shapeCache = new Map<string, MlShape>();

/** Pass `k`'s path for a W x H frame (cached). Starts and ends outside the frame. */
export function mlShape(s: MovingLineSettings, seed: number, k: number, W: number, H: number): MlShape {
  const key = `${seed}|${k}|${W}x${H}|${s.pattern}|${s.entry}|${s.exit}|${s.smoothness.toFixed(2)}|${s.thickness}|${s.glow}|${s.material}`;
  const hit = shapeCache.get(key);
  if (hit) return hit;
  const r = rand(seed, k, 3);
  const pattern = mlPatternFor(s, seed, k);
  const entry = s.entry !== 'random' ? s.entry : weighted(r(), [['slide', 4], ['draw', 2.5], ['unspool', 2], ['fade', 1.5]] as const);
  const exit = s.exit !== 'random' ? s.exit : weighted(r(), [['slide', 2.5], ['fade', 2], ['dissolve', 2.5], ['shrink', 2], ['retract', 1]] as const);
  const variant = mlVariantFor(seed, k);
  const m = Math.min(W, H);
  const px = edgeFxPx(W, H);
  const j = (a: number) => (r() - 0.5) * 2 * a;
  let c = controlPolygon(pattern, j, H / W);
  if (variant & 4) {
    const rev: number[] = [];
    for (let i = c.length - 2; i >= 0; i -= 2) rev.push(c[i], c[i + 1]);
    c = rev;
  }
  for (let i = 0; i < c.length; i += 2) {
    const x = variant & 1 ? 1 - c[i] : c[i];
    const y = variant & 2 ? 1 - c[i + 1] : c[i + 1];
    c[i] = x * W;
    c[i + 1] = y * H;
  }
  let p = bspline(c, 24);
  // a gentle low-frequency sideways drift (hand-drawn feel): two slow sines along the arc length
  {
    const pre = resample(p, Math.max(1, px));
    const amp = m * (0.005 + 0.006 * (1 - s.smoothness));
    const l1 = m * (1.4 + r() * 0.6);
    const l2 = m * (0.7 + r() * 0.25);
    const f1 = r() * Math.PI * 2;
    const f2 = r() * Math.PI * 2;
    const q: number[] = [];
    const P = pre.pts;
    for (let i = 0; i < pre.n; i++) {
      const i0 = Math.max(0, i - 2);
      const i1 = Math.min(pre.n - 1, i + 2);
      let tx = P[i1 * 2] - P[i0 * 2];
      let ty = P[i1 * 2 + 1] - P[i0 * 2 + 1];
      const d = Math.hypot(tx, ty) || 1;
      tx /= d;
      ty /= d;
      const sArc = i * pre.step;
      const off = amp * (0.65 * Math.sin((sArc / l1) * Math.PI * 2 + f1) + 0.35 * Math.sin((sArc / l2) * Math.PI * 2 + f2));
      q.push(P[i * 2] - ty * off, P[i * 2 + 1] + tx * off);
    }
    // smooth the drifted path a touch (keeps the curvature continuous at the sample scale)
    p = smoothPath(q, Math.max(2, Math.round(3 / Math.max(0.5, px))));
    // never tighter than a minimum bend radius: round off any bend sharper than it (a safety net
    // under every pattern; a few local passes, the rest of the path untouched)
    p = relaxBends(p, 26 * px);
  }
  // make sure both ends are outside the frame (plus the line's own width and glow): extend along the end tangent
  const margin = (s.thickness * ML_BODY[s.material] + s.glow * (10 + s.thickness * 2.4) + 6) * px;
  const outside = (x: number, y: number) => x < -margin || y < -margin || x > W + margin || y > H + margin;
  const extend = (atEnd: boolean) => {
    const n = p.length / 2;
    const i0 = atEnd ? n - 1 : 0;
    const i1 = atEnd ? Math.max(0, n - 6) : Math.min(n - 1, 5);
    let x = p[i0 * 2];
    let y = p[i0 * 2 + 1];
    let dx = x - p[i1 * 2];
    let dy = y - p[i1 * 2 + 1];
    const d = Math.hypot(dx, dy) || 1;
    dx /= d;
    dy /= d;
    const add: number[] = [];
    const st = Math.max(2, m * 0.01);
    for (let g = 0; g < 4000 && !outside(x, y); g++) {
      x += dx * st;
      y += dy * st;
      add.push(x, y);
    }
    if (!add.length) return;
    if (atEnd) p.push(...add);
    else {
      const pre: number[] = [];
      for (let i = add.length - 2; i >= 0; i -= 2) pre.push(add[i], add[i + 1]);
      p.unshift(...pre);
    }
  };
  extend(false);
  extend(true);
  // resample at an equal arc-length step
  const step = Math.max(0.75, px);
  const { pts, n } = resample(p, step);
  // the part well inside the frame
  const inset = m * 0.07;
  let first = -1;
  let last = -1;
  for (let i = 0; i < n; i++) {
    const x = pts[i * 2];
    const y = pts[i * 2 + 1];
    if (x > inset && x < W - inset && y > inset && y < H - inset) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) {
    first = 0;
    last = n - 1;
  }
  const fi = Math.min(n - 2, first + 2);
  const angle = Math.atan2(pts[fi * 2 + 3] - pts[fi * 2 + 1], pts[fi * 2 + 2] - pts[fi * 2]);
  const shape: MlShape = { pts, n, step, L: (n - 1) * step, on0: first * step, on1: last * step, pattern, entry, exit, variant, angle };
  shapeCache.set(key, shape);
  if (shapeCache.size > 6) shapeCache.delete(shapeCache.keys().next().value as string);
  return shape;
}

/** Rounds every bend tighter than radius `rMin` (local Laplacian passes where the turn per step is too sharp). */
function relaxBends(p0: number[], rMin: number): number[] {
  const step = Math.max(1, rMin / 8);
  let p = Array.from(resample(p0, step).pts);
  const maxTurn = step / rMin;
  for (let it = 0; it < 320; it++) {
    const n = p.length / 2;
    let worst = 0;
    const flag = new Uint8Array(n);
    for (let i = 2; i < n - 2; i++) {
      const ax = p[i * 2] - p[i * 2 - 2];
      const ay = p[i * 2 + 1] - p[i * 2 - 1];
      const bx = p[i * 2 + 2] - p[i * 2];
      const by = p[i * 2 + 3] - p[i * 2 + 1];
      const turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
      if (turn > maxTurn) {
        for (let k = -3; k <= 3; k++) if (i + k > 0 && i + k < n - 1) flag[i + k] = 1;
        worst = Math.max(worst, turn);
      }
    }
    if (!worst) break;
    const q = p.slice();
    for (let i = 1; i < n - 1; i++) {
      if (!flag[i]) continue;
      q[i * 2] = (p[i * 2 - 2] + 2 * p[i * 2] + p[i * 2 + 2]) / 4;
      q[i * 2 + 1] = (p[i * 2 - 1] + 2 * p[i * 2 + 1] + p[i * 2 + 3]) / 4;
    }
    p = q;
    if (it % 10 === 9) p = Array.from(resample(p, step).pts);
  }
  // ease the curvature in and out of the rounded bends (no sudden change of bend)
  return smoothPath(p, 5);
}

/** Moving-average smoothing of a polyline (end points kept), `rad` samples each side, 2 passes. */
function smoothPath(p: number[], rad: number): number[] {
  let a = p;
  const n = p.length / 2;
  if (n < rad * 2 + 3) return p;
  for (let pass = 0; pass < 2; pass++) {
    const b = a.slice();
    for (let i = 1; i < n - 1; i++) {
      const r = Math.min(rad, i, n - 1 - i);
      let sx = 0;
      let sy = 0;
      for (let k = -r; k <= r; k++) {
        sx += a[(i + k) * 2];
        sy += a[(i + k) * 2 + 1];
      }
      b[i * 2] = sx / (2 * r + 1);
      b[i * 2 + 1] = sy / (2 * r + 1);
    }
    a = b;
  }
  return a;
}

function resample(p: number[], step: number): { pts: Float32Array; n: number; step: number } {
  const n0 = p.length / 2;
  let total = 0;
  for (let i = 1; i < n0; i++) total += Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]);
  const n = Math.max(2, Math.floor(total / step) + 1);
  const out = new Float32Array(n * 2);
  let seg = 1;
  let segStart = 0;
  let segLen = n0 > 1 ? Math.hypot(p[2] - p[0], p[3] - p[1]) : 0;
  for (let i = 0; i < n; i++) {
    const d = i * step;
    while (seg < n0 - 1 && d > segStart + segLen) {
      segStart += segLen;
      seg++;
      segLen = Math.hypot(p[seg * 2] - p[seg * 2 - 2], p[seg * 2 + 1] - p[seg * 2 - 1]);
    }
    const f = segLen > 0 ? Math.min(1, Math.max(0, (d - segStart) / segLen)) : 0;
    out[i * 2] = p[seg * 2 - 2] + (p[seg * 2] - p[seg * 2 - 2]) * f;
    out[i * 2 + 1] = p[seg * 2 - 1] + (p[seg * 2 + 1] - p[seg * 2 - 1]) * f;
  }
  return { pts: out, n, step };
}

/** Point and unit tangent at arc length `s` (clamped; beyond the ends it continues straight). */
export function mlPointAt(sh: MlShape, s: number): { x: number; y: number; tx: number; ty: number } {
  const f = Math.min(sh.n - 1, Math.max(0, s / sh.step));
  const i = Math.min(sh.n - 2, Math.floor(f));
  const u = f - i;
  const P = sh.pts;
  let x = P[i * 2] + (P[i * 2 + 2] - P[i * 2]) * u;
  let y = P[i * 2 + 1] + (P[i * 2 + 3] - P[i * 2 + 1]) * u;
  const j0 = Math.max(0, i - 2);
  const j1 = Math.min(sh.n - 1, i + 3);
  let tx = P[j1 * 2] - P[j0 * 2];
  let ty = P[j1 * 2 + 1] - P[j0 * 2 + 1];
  const d = Math.hypot(tx, ty) || 1;
  tx /= d;
  ty /= d;
  if (s < 0) {
    x += tx * s;
    y += ty * s;
  } else if (s > sh.L) {
    x += tx * (s - sh.L);
    y += ty * (s - sh.L);
  }
  return { x, y, tx, ty };
}

// ---- motion --------------------------------------------------------------------------------------

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeIO = (u: number) => {
  const t = clamp01(u);
  return t * t * t * (t * (t * 6 - 15) + 10);
};

/**
 * Travel 0..1 over time 0..1 with a trapezoid speed profile: speed ramps up (smoothstep) over the
 * first `a`, cruises, and ramps down over the last `b`. Speed and acceleration are continuous.
 */
export function mlTravel(x: number, a: number, b: number): number {
  const u = clamp01(x);
  const A = 1 - a / 2 - b / 2;
  let p: number;
  if (a > 0 && u < a) {
    const t = u / a;
    p = a * (t * t * t - (t * t * t * t) / 2);
  } else if (b > 0 && u > 1 - b) {
    const w = (1 - u) / b;
    p = A - b * (w * w * w - (w * w * w * w) / 2);
  } else p = a / 2 + (u - a);
  return p / A;
}

export interface MlParticle {
  x: number;
  y: number;
  r: number;
  a: number;
  /** A glowing point (the end of Shrink): drawn bigger and softer. */
  hot?: boolean;
}

export interface MlState {
  pass: MlPass;
  shape: MlShape;
  /** Visible arc range (frame px) and the full tail length. */
  tail: number;
  head: number;
  tailLen: number;
  /** 0..1 progress through the pass. */
  u: number;
  /** Ribbon alpha (fade in; Opacity applied by the drawer). */
  alpha: number;
  /** Width scale (shrink). */
  widthK: number;
  /** Fade-along-the-length front (0..1.4, tail first), or -1 when not fading along. */
  front: number;
  particles: MlParticle[];
}

interface MlHeadInfo {
  u: number;
  head: number;
  tail: number;
  len: number;
  alpha: number;
  widthK: number;
  /** Shrink's glowing end point, if it is on screen. */
  shrink: MlParticle | null;
}

/** Where the head and tail are at `t` for one pass and shape (pure; shared by mlState and the Star line's dust). */
function mlHeadInfo(s: MovingLineSettings, pass: MlPass, sh: MlShape, t: number, W: number, H: number): MlHeadInfo {
  const u = clamp01((t - pass.start) / pass.dur);
  const m = Math.min(W, H);
  const px = edgeFxPx(W, H);
  const L = sh.L;
  const onLen = Math.max(1, sh.on1 - sh.on0);
  const tailLen = Math.min(L * 0.7, Math.max(m * 0.05, s.length * m));
  const soft = 0.6 + 0.8 * s.smoothness;
  // where the head starts and stops
  const onScreenStart = sh.entry === 'draw' || sh.entry === 'unspool';
  const h0 = onScreenStart ? sh.on0 + onLen * (sh.entry === 'unspool' ? 0.1 : 0.02) : 0;
  const stopsOnScreen = sh.exit === 'shrink' || sh.exit === 'retract';
  const fadesOnScreen = sh.exit === 'fade' || sh.exit === 'dissolve';
  const h1 = stopsOnScreen ? Math.max(h0 + onLen * 0.4, sh.on1 - onLen * 0.06) : fadesOnScreen ? Math.min(L + tailLen, sh.on1 + tailLen * 0.4) : L + tailLen;
  const rampIn = (onScreenStart ? 0.22 : 0.1) * soft;
  const travelEnd = stopsOnScreen ? 0.72 : 1;
  const rampOut = (stopsOnScreen ? 0.32 : fadesOnScreen ? 0.06 : 0.1) * soft;
  const head0 = h0 + (h1 - h0) * mlTravel(u / travelEnd, rampIn, rampOut);
  let head = head0;
  let len = tailLen;
  if (sh.entry === 'draw') len = Math.min(tailLen, head - h0);
  else if (sh.entry === 'unspool') len = tailLen * easeIO(u / 0.3);
  let tail = head - len;
  let alpha = 1;
  let widthK = 1;
  let shrink: MlParticle | null = null;
  if (stopsOnScreen && u > travelEnd) {
    const v = (u - travelEnd) / (1 - travelEnd);
    const e = easeIO(v / 0.8);
    if (sh.exit === 'shrink') {
      // the tail catches up with the head, the line thins, and it ends as a glowing point that fades
      tail = head - len * (1 - e);
      widthK = 1 - 0.5 * e;
      const pt = mlPointAt(sh, head);
      const hw = s.thickness * px * 0.5 * ML_BODY[s.material];
      const flare = Math.sin(Math.PI * clamp01((v - 0.45) / 0.55));
      const glowA = smoothstep(0.35, 0.7, v) * (1 - smoothstep(0.75, 1, v));
      shrink = { x: pt.x, y: pt.y, r: Math.max(px, hw * (0.9 + 1.6 * flare)), a: glowA, hot: true };
      alpha = 1 - smoothstep(0.7, 0.86, v);
    } else {
      // retract: the head pulls back along the path into the tail
      head = head0 - len * e;
      alpha = 1 - smoothstep(0.75, 1, v);
    }
  }
  return { u, head, tail, len, alpha, widthK, shrink };
}

/** The head's arc position along a pass's shape at `t` (the Star line's dust uses it for past positions). */
export function mlHeadArc(s: MovingLineSettings, pass: MlPass, sh: MlShape, t: number, W: number, H: number): number {
  return mlHeadInfo(s, pass, sh, t, W, H).head;
}

/** Where the head and tail are at `t` (pure: the same at the same time in the preview and the export). */
export function mlState(s: MovingLineSettings, plan: EdgeFxPlanLike | null, t: number, W: number, H: number, seed: number, lowBudget = false): MlState | null {
  if (!s.on || W < 4 || H < 4) return null;
  const pass = mlPassAt(s, plan, t);
  if (!pass) return null;
  const sh = mlShape(s, seed, pass.k, W, H);
  const info = mlHeadInfo(s, pass, sh, t, W, H);
  const { u, head, tail, len, alpha, widthK } = info;
  const px = edgeFxPx(W, H);
  let front = -1;
  const particles: MlParticle[] = [];
  if (info.shrink) particles.push(info.shrink);
  if (sh.exit === 'fade' || sh.exit === 'dissolve') {
    const u0 = sh.exit === 'fade' ? 0.6 : 0.52;
    if (u > u0) front = 1.4 * easeIO((u - u0) / (1 - u0 - 0.03));
  }
  if (sh.exit === 'dissolve' && front > 0) {
    // fine particles shed where the fade front passes, drifting on along the path
    const N = lowBudget ? 26 : 64;
    const r = rand(seed, pass.k, 17);
    const hw = s.thickness * px * 0.5 * ML_BODY[s.material];
    for (let i = 0; i < N; i++) {
      const vp = r() * 0.98 + 0.02;
      const side = (r() - 0.5) * 2;
      const drift = (24 + r() * 60) * px;
      const wob = r() * Math.PI * 2;
      const rr = 0.25 + r() * 0.55;
      const life = 0.5 + r() * 0.5;
      const born = vp + 0.02;
      const age = (front - born) / 0.9 / life;
      if (age <= 0 || age >= 1) continue;
      const q0 = tail + len * vp;
      const ea = 1 - (1 - age) ** 2;
      const pt = mlPointAt(sh, q0 + drift * ea);
      const lat = side * (5 + 10 * ea) * px + Math.sin(wob + age * 5) * 2.5 * px * ea;
      particles.push({
        x: pt.x - pt.ty * lat,
        y: pt.y + pt.tx * lat,
        r: Math.max(0.45 * px, hw * rr * (1 - 0.5 * age)),
        a: (1 - age) ** 1.4 * smoothstep(0, 0.1, age) * (0.4 + 0.6 * vp),
      });
    }
  }
  const alphaOut = sh.entry === 'fade' ? alpha * smoothstep(0, 0.22, u) : alpha;
  return { pass, shape: sh, tail, head, tailLen: Math.max(1e-3, len), u, alpha: alphaOut, widthK, front, particles };
}

// ---- ribbon samples ------------------------------------------------------------------------------

export interface MlRibbon {
  /** Per sample: x, y, nx, ny, half width (frame px), arc s, v (0 tail .. 1 head), alpha. */
  x: Float32Array;
  y: Float32Array;
  nx: Float32Array;
  ny: Float32Array;
  hw: Float32Array;
  s: Float32Array;
  v: Float32Array;
  a: Float32Array;
  n: number;
  /** The head (round cap): its tangent. */
  tx: number;
  ty: number;
}

/** Ribbon width per material (x the line thickness). */
export const ML_BODY: Record<MovingLineMaterial, number> = { plain: 1, glow: 1, star: 1 };

/** Samples of the visible part of the ribbon (tail tapering to nothing, full width to the round head), at most `maxN`. */
export function mlRibbon(st: MlState, s: MovingLineSettings, W: number, H: number, t: number, maxN: number): MlRibbon | null {
  const sh = st.shape;
  const s0 = st.tail;
  const s1 = st.head;
  if (s1 - s0 < 0.5) return null;
  const px = edgeFxPx(W, H);
  const half = Math.max(0.35, s.thickness * px * 0.5) * st.widthK * ML_BODY[s.material];
  const n = Math.max(2, Math.min(maxN, Math.ceil((s1 - s0) / sh.step) + 1));
  const R: MlRibbon = {
    x: new Float32Array(n),
    y: new Float32Array(n),
    nx: new Float32Array(n),
    ny: new Float32Array(n),
    hw: new Float32Array(n),
    s: new Float32Array(n),
    v: new Float32Array(n),
    a: new Float32Array(n),
    n,
    tx: 1,
    ty: 0,
  };
  for (let i = 0; i < n; i++) {
    const q = s0 + ((s1 - s0) * i) / (n - 1);
    const p = mlPointAt(sh, q);
    const v = clamp01((q - st.tail) / st.tailLen);
    // tail tapers to zero thickness, full width toward the head (the shader rounds the head)
    let k = Math.pow(smoothstep(0, 0.72, v), 0.85);
    // subtle width breathing along the line
    k *= 1 + 0.07 * Math.sin(q / px / 47 - t * 2.3);
    let a = smoothstep(0, 0.6, v);
    if (st.front >= 0) a *= smoothstep(st.front - 0.4, st.front, v);
    R.x[i] = p.x;
    R.y[i] = p.y;
    R.nx[i] = -p.ty;
    R.ny[i] = p.tx;
    R.hw[i] = half * k;
    R.s[i] = q;
    R.v[i] = v;
    R.a[i] = a;
    if (i === n - 1) {
      R.tx = p.tx;
      R.ty = p.ty;
    }
  }
  return R;
}

/** Glow reach beyond the core, frame px. */
export const mlGlowR = (s: MovingLineSettings, px: number) => (s.material === 'plain' ? 0 : s.glow * (10 + s.thickness * 2.4) * px);

/** The line colour on this screen, and whether it is light on a dark screen (whiter core, added light). */
export function mlColor(s: MovingLineSettings, scr: EdgeFxScreen): { color: string; rgb: [number, number, number]; lightOnDark: boolean } {
  const color = edgeFxColor(s.colors, s.color, scr);
  const rgb = parseColor(color) ?? [255, 255, 255];
  return { color, rgb, lightOnDark: !edgeFxIsLight(color, scr.bg) };
}

// ---- Canvas 2D stand-in ------------------------------------------------------------------------

const rgba = (c: [number, number, number], a: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
const mix = (a: [number, number, number], b: [number, number, number], f: number): [number, number, number] => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];

/**
 * The ribbon with Canvas 2D (no WebGL2): the tapered outline filled in chunks (each chunk its own
 * alpha, so the tail still fades), a round head cap, layered glow outlines, and for Glow a hot core.
 */
export function drawMovingLine2d(ctx: Ctx, rb: MlRibbon, s: MovingLineSettings, col: ReturnType<typeof mlColor>, alpha: number, px: number): void {
  const C = col.rgb;
  const white: [number, number, number] = [255, 255, 255];
  const glowR = mlGlowR(s, px);
  const chunks = Math.min(36, Math.max(1, Math.floor(rb.n / 4)));
  const per = (rb.n - 1) / chunks;
  /** Filled outline of samples a..b at half width hw*k + extra, offset across by off (x hw). */
  const band = (a: number, b: number, k: number, extra: number, off = 0, cap = false) => {
    ctx.beginPath();
    for (let i = a; i <= b; i++) {
      const w = rb.hw[i] * k + extra;
      const o = off * rb.hw[i];
      const x = rb.x[i] + rb.nx[i] * (o + w);
      const y = rb.y[i] + rb.ny[i] * (o + w);
      if (i === a) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    if (cap && b === rb.n - 1) {
      const w = rb.hw[b] * k + extra;
      const ang = Math.atan2(rb.ny[b], rb.nx[b]);
      ctx.arc(rb.x[b] + rb.nx[b] * off * rb.hw[b], rb.y[b] + rb.ny[b] * off * rb.hw[b], Math.max(0.01, w), ang, ang + Math.PI, rb.nx[b] * rb.ty - rb.ny[b] * rb.tx > 0);
    }
    for (let i = b; i >= a; i--) {
      const w = rb.hw[i] * k + extra;
      const o = off * rb.hw[i];
      ctx.lineTo(rb.x[i] + rb.nx[i] * (o - w), rb.y[i] + rb.ny[i] * (o - w));
    }
    ctx.closePath();
  };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  for (let c = 0; c < chunks; c++) {
    const a0 = Math.floor(c * per);
    const b0 = Math.min(rb.n - 1, Math.ceil((c + 1) * per));
    // the solid body overlaps the next chunk by a sample so no hairline seam shows between them
    const b1 = Math.min(rb.n - 1, b0 + 1);
    let av = 0;
    let hwm = 0;
    for (let i = a0; i <= b0; i++) {
      av += rb.a[i];
      hwm += rb.hw[i];
    }
    av /= b0 - a0 + 1;
    hwm /= b0 - a0 + 1;
    const A = alpha * av;
    if (A < 0.004) continue;
    const cap = b0 === rb.n - 1;
    if (glowR > 0) {
      // many faint layers (a soft falloff without visible rings)
      const layers = s.material === 'glow' ? [1, 0.8, 0.6, 0.42, 0.26, 0.12] : [0.9, 0.65, 0.4, 0.18];
      for (const f of layers) {
        band(a0, b0, 1, glowR * f, 0, cap);
        ctx.fillStyle = rgba(C, A * (s.material === 'glow' ? 0.06 : 0.05) * Math.min(1.5, s.glow) * (1.25 - f) * Math.min(1, hwm / px));
        ctx.fill();
      }
    }
    band(a0, b1, 1, 0, 0, cap);
    ctx.fillStyle = rgba(C, A);
    ctx.fill();
    if (s.material === 'glow' && col.lightOnDark) {
      band(a0, b1, 0.42, 0, 0, cap);
      ctx.fillStyle = rgba(mix(C, white, 0.75), A * 0.9);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Dissolve particles and Shrink's glowing point (both paths draw them on the 2D frame). */
export function drawMlParticles(ctx: Ctx, ps: MlParticle[], s: MovingLineSettings, col: ReturnType<typeof mlColor>, alpha: number): void {
  if (!ps.length) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  const C = col.rgb;
  const hot = col.lightOnDark && s.material !== 'plain' ? mix(C, [255, 255, 255], 0.55) : C;
  for (const p of ps) {
    const a = p.a * alpha;
    if (a < 0.01) continue;
    const glowK = p.hot ? 5 : s.material !== 'plain' && s.glow > 0 ? 3.2 : 0;
    if (glowK > 0) {
      const R = p.r * glowK;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, R);
      const ga = a * (p.hot ? 0.55 : 0.22) * Math.min(1.5, Math.max(0.4, s.glow));
      g.addColorStop(0, rgba(C, ga));
      g.addColorStop(0.35, rgba(C, ga * 0.45));
      g.addColorStop(1, rgba(C, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, R, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = rgba(p.hot ? mix(C, [255, 255, 255], col.lightOnDark ? 0.8 : 0.3) : hot, a);
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r * (p.hot ? 0.75 : 1), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---- Star line ----------------------------------------------------------------------------------

const TAU = Math.PI * 2;

/**
 * An open polyline outline (arc length clamped at both ends) in CSS px: the Star border's drawing
 * helpers walk an Outline by arc length, and the moving line's visible ribbon is its open path.
 */
function mlOpenOutline(rb: MlRibbon, from: number, px: number): Outline | null {
  const n = rb.n - from;
  if (n < 2) return null;
  const xs = new Float32Array(n);
  const ys = new Float32Array(n);
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    xs[i] = rb.x[from + i] / px;
    ys[i] = rb.y[from + i] / px;
    if (i > 0) cum[i + 1] = cum[i] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
  }
  const total = cum[n];
  if (!(total > 1e-3)) return null;
  return {
    total,
    pointAt(distance, out) {
      const s = Math.min(total, Math.max(0, distance));
      let a = 0;
      let b = n;
      while (a < b) {
        const m = (a + b) >> 1;
        if (cum[m + 1] < s) a = m + 1;
        else b = m;
      }
      const i = Math.min(a, n - 2);
      const seg = cum[i + 1] - cum[i] || 1;
      const k = Math.min(1, Math.max(0, (s - cum[i]) / seg));
      const dx = xs[i + 1] - xs[i];
      const dy = ys[i + 1] - ys[i];
      out.x = xs[i] + dx * k;
      out.y = ys[i] + dy * k;
      const len = Math.hypot(dx, dy) || 1;
      out.nx = dy / len;
      out.ny = -dx / len;
      return out;
    },
    trace(ctx) {
      ctx.moveTo(xs[0], ys[0]);
      for (let i = 1; i < n; i++) ctx.lineTo(xs[i], ys[i]);
    },
  };
}

/**
 * "Star line" (2026-12-31, the user: "use the same line from star border as a new moving line mode"):
 * the moving line drawn with the Star border's own star / comet light (starBorderFx.ts): a glowing
 * trail fading toward the tail (white-hot near the head), a radial bloom and a white-hot sparkle head
 * with a cross of light at the line's head, and sparkle dust drifting off the path behind it (emitted
 * at the head's past positions, so it stays in the frame like the Star border's dust). Everything is
 * a pure function of the song time (preview == export) and drawn on the frame's 2D context, so it
 * works with and without WebGL2 and for every pattern and entry / exit.
 */
function drawStarLine(o: MovingLineInput, st: MlState, rb: MlRibbon, alpha: number, t: number, px: number): void {
  const s = o.s;
  // the visible part (Dissolve's fade front cuts the tail away)
  let from = 0;
  while (from < rb.n - 2 && rb.a[from] < 0.02) from++;
  const shape = mlOpenOutline(rb, from, px);
  if (!shape) return;
  const total = shape.total;
  const sb: StarBorderSettings = {
    ...STAR_BORDER_DEFAULTS,
    on: true,
    bursts: false,
    outline: 'shape',
    colors: s.colors,
    color: s.color,
    trailOwn: false,
    duration: 1,
    // the moving line's thickness / glow sliders, mapped to the Star border's own line weight and bloom
    thickness: Math.max(1, Math.min(4, 1 + s.thickness * 0.18)),
    trailLength: 1,
    stars: 1,
    glow: Math.max(0, Math.min(1.5, s.glow * 0.85)),
    sparkle: true,
    pulse: false,
    track: false,
    still: false,
  };
  const colors = starColors(sb, o.screen);
  // one star at the end of the open path (the line's head), the whole visible line as its trail
  const state: StarState = { frac: 1, motion: 1, lap: 0, lapMotion: 0, reveal: alpha, boost: 0, flash: 0, pulses: [] };
  const ctx = o.ctx;
  ctx.save();
  ctx.setTransform(px, 0, 0, px, 0, 0);
  drawStarBorder({ ctx, outlines: [shape], s: sb, state, colors, t, triggers: [], salt: 0, pace: { v: total, t0: t - 1 }, open: true, dust: false });
  // drifting sparkle dust, emitted on the Star border's fixed time slots at the head's position then
  const w = 1 / 14;
  const k0 = Math.floor((t - 0.85) / w);
  const k1 = Math.floor(t / w);
  const motes: StarMote[] = [];
  for (let k = k0; k <= k1; k++) {
    const h = (n: number) => hash01(k, n, o.seed % 997, 0);
    const tb = (k + h(1)) * w;
    if (tb > t || tb < st.pass.start) continue;
    if (h(2) >= 8 / 14) continue;
    const life = 0.35 + h(3) * 0.5;
    const age = t - tb;
    if (age >= life) continue;
    const q = mlHeadArc(s, st.pass, st.shape, tb, o.W, o.H);
    const pt = mlPointAt(st.shape, q);
    const nx = -pt.ty;
    const ny = pt.tx;
    const x0 = pt.x / px + nx * (h(7) * 3 - 1);
    const y0 = pt.y / px + ny * (h(7) * 3 - 1);
    const speed = age > 0.02 ? (st.head - q) / px / age : 0;
    const push = 3 + h(5) * 10;
    const drift = (h(6) - 0.5) * 8;
    const vx = nx * push - ny * drift - speed * -ny * 0.04;
    const vy = ny * push + nx * drift - speed * nx * 0.04;
    const travel = (1 - Math.exp(-2.2 * age)) / 2.2;
    motes.push({ x: x0 + vx * travel, y: y0 + vy * travel, left: 1 - age / life, size: 0.45 + h(8) * 0.7, seed: h(9) * TAU });
  }
  if (motes.length > 48) motes.splice(0, motes.length - 48);
  ctx.globalCompositeOperation = colors.light ? 'source-over' : 'lighter';
  drawStarMotes(ctx, motes, colors, colors.light, alpha, t);
  ctx.restore();
}

// ---- entry point ---------------------------------------------------------------------------------

export interface MovingLineInput {
  ctx: Ctx;
  W: number;
  H: number;
  t: number;
  plan: EdgeFxPlanLike | null;
  s: MovingLineSettings;
  /** The per-video seed (mlVideoSeed). */
  seed: number;
  screen: EdgeFxScreen;
  exporting?: boolean;
  /** The live player is falling behind: lower GPU budget, fewer samples / particles. */
  lowBudget?: boolean;
  /** Force the Canvas 2D stand-in (tests, harness comparisons). */
  noGl?: boolean;
}

/** Draws the moving line for this frame (nothing when it is off or between passes). */
export function drawMovingLine(o: MovingLineInput): void {
  const { s, W, H, t } = o;
  if (!s.on || s.opacity <= 0) return;
  const lowBudget = Boolean(o.lowBudget) && !o.exporting;
  const st = mlState(s, o.plan, t, W, H, o.seed, lowBudget);
  if (!st) return;
  const alpha = st.alpha * (s.opacity / 100);
  const px = edgeFxPx(W, H);
  const col = mlColor(s, o.screen);
  if (alpha > 0.002) {
    const rb = mlRibbon(st, s, W, H, t, lowBudget ? 320 : o.exporting ? 3000 : 1200);
    if (rb) {
      if (s.material === 'star') drawStarLine(o, st, rb, alpha, t, px);
      else {
        const glowR = mlGlowR(s, px);
        const ok =
          !o.noGl &&
          renderMovingLineGl(o.ctx, { W, H, rb, s, rgb: col.rgb, lightOnDark: col.lightOnDark, alpha, glowR, t, px, seed: o.seed, exporting: Boolean(o.exporting), lowBudget });
        if (!ok) drawMovingLine2d(o.ctx, rb, s, col, alpha, px);
      }
    }
  }
  drawMlParticles(o.ctx, st.particles, s, col, s.opacity / 100);
}
