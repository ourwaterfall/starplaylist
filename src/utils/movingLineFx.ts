/**
 * ourplaylist v2 "Moving line" (2026-12-28, the user: "add moving lines ... only one line, it moves in
 * different patterns then disappears and moves in different directions each video, with glow, or a
 * forcefield, or a very smooth fluid material, or plain ... comes on the screen then disappears in
 * unique patterns").
 *
 * ONE smooth ribbon is on screen at a time. Each pass it comes on screen (slides in from outside the
 * frame, draws on from a tip, or fades in), travels along a smooth path (sweep, diagonal, S-curve,
 * wave, arc, smoothed zigzag, spiral, loop) and leaves (slides off, fades, dissolves into particles,
 * shrinks to a point, or retracts). Which pattern, which direction, and which entry / exit come from a
 * per-video seed (the song's title + artist, or its first lyric lines) mixed with the style's Shuffle
 * number, so every video differs and the preview draws exactly what the export draws (no frame-to-frame
 * memory: a frame is a pure function of the song time).
 *
 * Motion: the path is a dense polyline resampled at an equal arc-length step, so the head moves at the
 * speed the easing says (no speed jumps on tight bends); the easing is a blend of linear and a sine
 * ease-in-out (Smoothness), which has a continuous velocity.
 *
 * Drawing: movingLineGl.ts renders the ribbon as a triangle strip with the material in a fragment shader
 * on the shared WebGL2 context (op2FxGl.ts); without WebGL2 the Canvas 2D stand-in here draws it.
 */
import { renderMovingLineGl } from './movingLineGl';
import { edgeFxColor, edgeFxIsLight, edgeFxPx, parseColor, rng, type EdgeFxColors, type EdgeFxPlanLike, type EdgeFxScreen, EDGE_FX_COLORS } from './op2EdgeFx';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

// ---- settings ------------------------------------------------------------------------------------

export type MovingLineMaterial = 'plain' | 'glow' | 'forcefield' | 'fluid';
export const ML_MATERIALS: readonly MovingLineMaterial[] = ['plain', 'glow', 'forcefield', 'fluid'];
export const ML_MATERIAL_LABELS: Record<MovingLineMaterial, string> = { plain: 'Plain', glow: 'Glow', forcefield: 'Forcefield', fluid: 'Fluid' };

export type MovingLinePattern = 'sweep' | 'diagonal' | 'scurve' | 'wave' | 'arc' | 'zigzag' | 'spiral' | 'loop';
export const ML_PATTERNS: readonly MovingLinePattern[] = ['sweep', 'diagonal', 'scurve', 'wave', 'arc', 'zigzag', 'spiral', 'loop'];
export const ML_PATTERN_LABELS: Record<MovingLinePattern | 'random', string> = {
  random: 'Random (each pass)',
  sweep: 'Straight sweep',
  diagonal: 'Diagonal',
  scurve: 'S-curve',
  wave: 'Wave',
  arc: 'Arc',
  zigzag: 'Smooth zigzag',
  spiral: 'Spiral',
  loop: 'Loop',
};

export type MovingLineEntry = 'random' | 'slide' | 'draw' | 'fade';
export const ML_ENTRIES: readonly MovingLineEntry[] = ['random', 'slide', 'draw', 'fade'];
export type MovingLineExit = 'random' | 'slide' | 'fade' | 'dissolve' | 'shrink' | 'retract';
export const ML_EXITS: readonly MovingLineExit[] = ['random', 'slide', 'fade', 'dissolve', 'shrink', 'retract'];

export type MovingLineTiming = 'interval' | 'line';
export type MovingLineQuality = 'low' | 'medium' | 'high';

export interface MovingLineSettings {
  on: boolean;
  material: MovingLineMaterial;
  /** Path shape: Random = a new one every pass (each shape once per 8 passes), or always one. */
  pattern: MovingLinePattern | 'random';
  /** How it comes on screen: slide in from outside, draw on from a tip, fade in (Random = per pass). */
  entry: MovingLineEntry;
  /** How it leaves: slide off, fade, dissolve into particles, shrink to a point, retract (Random = per pass). */
  exit: MovingLineExit;
  /** Colour mode, as the edge effects: match the screen's (inverting) text colour, own colour, own colour inverting. */
  colors: EdgeFxColors;
  color: string;
  /** Line thickness, px at 360 px frame width. */
  thickness: number;
  /** Length of the line (its tail), x the frame's short side. */
  length: number;
  /** Travel speed (1 = a pass of about 2.6 s). */
  speed: number;
  /** Glow amount (0 = none). */
  glow: number;
  /** 0 = constant speed and sharper bends, 1 = soft ease in / out and rounder bends. */
  smoothness: number;
  /** Drawn behind the lyrics (default) or over them. */
  layer: 'behind' | 'over';
  /** %. */
  opacity: number;
  /** A new pass every N seconds, or with each new lyric line (when no pass is running). */
  timing: MovingLineTiming;
  every: number;
  /** Shuffle: mixed into the per-video seed (the Shuffle button picks a new one). */
  seed: number;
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
  thickness: 4,
  length: 0.9,
  speed: 1,
  glow: 1,
  smoothness: 0.7,
  layer: 'behind',
  opacity: 90,
  timing: 'interval',
  every: 4,
  seed: 0,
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
  return {
    on: typeof r.on === 'boolean' ? r.on : D.on,
    material: pick(r.material, ML_MATERIALS, D.material),
    pattern: pick(r.pattern, ['random', ...ML_PATTERNS] as const, D.pattern),
    entry: pick(r.entry, ML_ENTRIES, D.entry),
    exit: pick(r.exit, ML_EXITS, D.exit),
    colors: pick(r.colors, EDGE_FX_COLORS, D.colors),
    color: typeof r.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.color) ? r.color.toLowerCase() : D.color,
    thickness: num(r.thickness, R.thickness, D.thickness),
    length: num(r.length, R.length, D.length),
    speed: num(r.speed, R.speed, D.speed),
    glow: num(r.glow, R.glow, D.glow),
    smoothness: num(r.smoothness, R.smoothness, D.smoothness),
    layer: pick(r.layer, ['behind', 'over'] as const, D.layer),
    opacity: num(r.opacity, R.opacity, D.opacity),
    timing: pick(r.timing, ['interval', 'line'] as const, D.timing),
    every: num(r.every, R.every, D.every),
    seed: Math.round(num(r.seed, R.seed, D.seed)),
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
export const ML_PASS_SEC = 2.6;
/** Interval passes start this long after each N-second mark. */
const ML_OFFSET = 0.3;

export interface MlPass {
  k: number;
  start: number;
  dur: number;
}

const passDur = (s: MovingLineSettings) => ML_PASS_SEC / Math.max(0.05, s.speed);

let lineCache: { starts: ReadonlyArray<{ start: number }>; dur: number; kept: MlPass[] } | null = null;

/** The line mode's passes: one per lyric line that starts while no pass is running (never two at once). */
export function mlLinePasses(plan: EdgeFxPlanLike | null, dur: number): MlPass[] {
  if (!plan) return [];
  if (lineCache && lineCache.starts === plan.lines && lineCache.dur === dur) return lineCache.kept;
  const kept: MlPass[] = [];
  let end = -Infinity;
  plan.lines.forEach((l, i) => {
    if (l.start >= end + 0.1) {
      kept.push({ k: i, start: l.start, dur });
      end = l.start + dur;
    }
  });
  lineCache = { starts: plan.lines, dur, kept };
  return kept;
}

/** The pass running at `t` (at most one), or null. */
export function mlPassAt(s: MovingLineSettings, plan: EdgeFxPlanLike | null, t: number): MlPass | null {
  const D = passDur(s);
  if (s.timing === 'line') {
    const list = mlLinePasses(plan, D);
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
  return t - start < dur ? { k, start, dur } : null;
}

// ---- path ----------------------------------------------------------------------------------------

export interface MlShape {
  /** Points at an equal arc-length step `step` (frame px), x,y interleaved. */
  pts: Float32Array;
  n: number;
  step: number;
  /** Path length (frame px). */
  L: number;
  pattern: MovingLinePattern;
  entry: Exclude<MovingLineEntry, 'random'>;
  exit: Exclude<MovingLineExit, 'random'>;
  angle: number;
}

/** Each pattern once per 8 passes (seeded bag), never the same twice in a row across bags. */
export function mlPatternFor(s: MovingLineSettings, seed: number, k: number): MovingLinePattern {
  if (s.pattern !== 'random') return s.pattern;
  const bag = (b: number) => {
    const order = [...ML_PATTERNS];
    const r = rand(seed, b, 11);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  };
  const b = Math.floor(k / 8);
  const o = bag(b);
  if (b > 0 && o[0] === bag(b - 1)[7]) [o[0], o[1]] = [o[1], o[0]];
  return o[k % 8];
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

function chaikin(p: number[], iters: number): number[] {
  let a = p;
  for (let it = 0; it < iters; it++) {
    const n = a.length / 2;
    if (n < 3) break;
    const b: number[] = [a[0], a[1]];
    for (let i = 0; i < n - 1; i++) {
      const x0 = a[i * 2];
      const y0 = a[i * 2 + 1];
      const x1 = a[i * 2 + 2];
      const y1 = a[i * 2 + 3];
      b.push(x0 * 0.75 + x1 * 0.25, y0 * 0.75 + y1 * 0.25, x0 * 0.25 + x1 * 0.75, y0 * 0.25 + y1 * 0.75);
    }
    b.push(a[a.length - 2], a[a.length - 1]);
    a = b;
  }
  return a;
}

/** The pattern in local px: travelling +x through (0, 0), lateral y. `R` = half the frame diagonal, `m` = short side. */
function localPath(pattern: MovingLinePattern, R: number, m: number, r: () => number, smooth: number): number[] {
  const out: number[] = [];
  const X = R * 1.25;
  const N = 240;
  const gauss = (x: number, sg: number) => Math.exp(-((x / sg) ** 2));
  const fn = (f: (x: number) => number) => {
    for (let i = 0; i <= N; i++) {
      const x = -X + (2 * X * i) / N;
      out.push(x, f(x));
    }
  };
  switch (pattern) {
    case 'sweep':
    case 'diagonal': {
      const bow = (0.02 + r() * 0.05) * m;
      fn((x) => bow * gauss(x, R * 0.7));
      break;
    }
    case 'scurve': {
      const a = (0.2 + r() * 0.1) * m;
      const sg = R * (0.32 + r() * 0.1);
      fn((x) => a * 2.3 * (x / sg) * gauss(x, sg));
      break;
    }
    case 'wave': {
      const a = (0.06 + r() * 0.05) * m;
      const wl = (0.45 + r() * 0.25) * m;
      const ph = r() * Math.PI * 2;
      fn((x) => a * Math.sin((x / wl) * Math.PI * 2 + ph) * (0.35 + 0.65 * gauss(x, R * 0.6)));
      break;
    }
    case 'arc': {
      const a = (0.28 + r() * 0.14) * m;
      const sg = R * (0.4 + r() * 0.15);
      fn((x) => a * gauss(x, sg));
      break;
    }
    case 'zigzag': {
      // coarse corners, rounded by Chaikin (more with Smoothness): a smooth zigzag
      const a = (0.1 + r() * 0.06) * m;
      const seg = (0.22 + r() * 0.08) * m;
      const c: number[] = [];
      const n = Math.ceil((2 * X) / seg);
      for (let i = 0; i <= n; i++) {
        const x = -X + i * seg;
        c.push(x, (i % 2 ? a : -a) * (0.25 + 0.75 * gauss(x, R * 0.55)));
      }
      return chaikin(c, 3 + Math.round(smooth * 3));
    }
    case 'spiral': {
      // spirals in (about one and a half turns) and back out the other way: r = rmin + (R0 - rmin)|2f - 1|^1.35
      const turns = 2.6 + r() * 0.6;
      const R0 = R * 1.02;
      const rmin = (0.05 + r() * 0.04) * m;
      const M = 900;
      const ph = -Math.PI / 2;
      for (let i = 0; i <= M; i++) {
        const f = i / M;
        const rr = rmin + (R0 - rmin) * Math.abs(2 * f - 1) ** 1.35;
        const a = ph + f * turns * Math.PI;
        out.push(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      break;
    }
    case 'loop': {
      // a straight run, one full loop, and on: line -> circle (tangent) -> line, rounded by Chaikin
      const rho = (0.12 + r() * 0.06) * m;
      const at = (r() - 0.5) * 0.25 * m;
      const c: number[] = [];
      const step = rho * 0.12;
      for (let x = -X; x < at; x += step) c.push(x, 0);
      const M = Math.ceil((Math.PI * 2 * rho) / step);
      for (let i = 0; i <= M; i++) {
        const a = -Math.PI / 2 + (i / M) * Math.PI * 2;
        // drift forward a little through the loop so the two runs do not sit on top of each other
        c.push(at + Math.cos(a) * rho + (i / M) * rho * 0.5, rho + Math.sin(a) * rho);
      }
      for (let x = at + rho * 0.5 + step; x <= X; x += step) c.push(x, 0);
      return chaikin(c, 2 + Math.round(smooth * 2));
    }
  }
  return out;
}

const shapeCache = new Map<string, MlShape>();

/** Pass `k`'s path for a W x H frame (cached). Starts and ends outside the frame unless its entry / exit happens on screen. */
export function mlShape(s: MovingLineSettings, seed: number, k: number, W: number, H: number): MlShape {
  const key = `${seed}|${k}|${W}x${H}|${s.pattern}|${s.entry}|${s.exit}|${s.smoothness.toFixed(2)}|${s.thickness}|${s.glow}`;
  const hit = shapeCache.get(key);
  if (hit) return hit;
  const r = rand(seed, k, 3);
  const pattern = mlPatternFor(s, seed, k);
  const entry = s.entry !== 'random' ? s.entry : weighted(r(), [['slide', 5], ['draw', 3], ['fade', 2]] as const);
  let exit = s.exit !== 'random' ? s.exit : weighted(r(), [['slide', 3], ['fade', 1.5], ['dissolve', 2], ['shrink', 2], ['retract', 1.5]] as const);
  const m = Math.min(W, H);
  const R = Math.hypot(W, H) / 2;
  // direction: a golden-angle walk from a per-video start, so passes keep changing direction
  const base = rand(seed, 0, 5)() * Math.PI * 2;
  let angle = base + k * 2.399963 + (r() - 0.5) * 0.5;
  if (pattern === 'diagonal') {
    const q = Math.round((angle - Math.PI / 4) / (Math.PI / 2));
    angle = Math.PI / 4 + q * (Math.PI / 2) + (r() - 0.5) * 0.25;
  }
  const flip = r() < 0.5 ? -1 : 1;
  const cx = W / 2 + (r() - 0.5) * 0.3 * m;
  const cy = H / 2 + (r() - 0.5) * 0.3 * m;
  let loc = localPath(pattern, R, m, r, s.smoothness);
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const p: number[] = [];
  for (let i = 0; i < loc.length; i += 2) {
    const x = loc[i];
    const y = loc[i + 1] * flip;
    p.push(cx + x * ca - y * sa, cy + x * sa + y * ca);
  }
  loc = [];
  // make sure both ends are outside the frame (plus the line's own width and glow): extend along the end tangent
  const px = edgeFxPx(W, H);
  const margin = (s.thickness + s.glow * (8 + s.thickness * 2) + 4) * px;
  const outside = (x: number, y: number) => x < -margin || y < -margin || x > W + margin || y > H + margin;
  const extend = (atEnd: boolean) => {
    const n = p.length / 2;
    const i0 = atEnd ? n - 1 : 0;
    const i1 = atEnd ? Math.max(0, n - 4) : Math.min(n - 1, 3);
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
  const step = Math.max(0.75, px * 1.25);
  const res = resample(p, step);
  let { pts } = res;
  let n = res.n;
  // the part on screen (inset), for entries / exits that happen on screen
  const inset = m * 0.06;
  const inside = (i: number) => pts[i * 2] > inset && pts[i * 2] < W - inset && pts[i * 2 + 1] > inset && pts[i * 2 + 1] < H - inset;
  let first = -1;
  let last = -1;
  for (let i = 0; i < n; i++) {
    if (inside(i)) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) {
    first = 0;
    last = n - 1;
  }
  let a = 0;
  let b = n - 1;
  if (entry === 'draw') a = first + Math.round((last - first) * 0.03);
  const insideExit = exit === 'shrink' || exit === 'retract';
  if (insideExit) b = pattern === 'spiral' ? Math.round((first + last) / 2) : last - Math.round((last - first) * 0.1);
  if (b - a < 20) {
    a = 0;
    b = n - 1;
    if (insideExit) exit = 'fade';
  }
  if (a > 0 || b < n - 1) {
    pts = pts.slice(a * 2, (b + 1) * 2);
    n = b - a + 1;
  }
  const shape: MlShape = { pts, n, step, L: (n - 1) * step, pattern, entry, exit, angle };
  shapeCache.set(key, shape);
  if (shapeCache.size > 6) shapeCache.delete(shapeCache.keys().next().value as string);
  return shape;
}

function resample(p: number[], step: number): { pts: Float32Array; n: number } {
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
  return { pts: out, n };
}

/** Point and unit tangent at arc length `s` (clamped). */
export function mlPointAt(sh: MlShape, s: number): { x: number; y: number; tx: number; ty: number } {
  const f = Math.min(sh.n - 1, Math.max(0, s / sh.step));
  const i = Math.min(sh.n - 2, Math.floor(f));
  const u = f - i;
  const P = sh.pts;
  const x = P[i * 2] + (P[i * 2 + 2] - P[i * 2]) * u;
  const y = P[i * 2 + 1] + (P[i * 2 + 3] - P[i * 2 + 1]) * u;
  const j0 = Math.max(0, i - 2);
  const j1 = Math.min(sh.n - 1, i + 3);
  let tx = P[j1 * 2] - P[j0 * 2];
  let ty = P[j1 * 2 + 1] - P[j0 * 2 + 1];
  const d = Math.hypot(tx, ty) || 1;
  tx /= d;
  ty /= d;
  return { x, y, tx, ty };
}

// ---- motion --------------------------------------------------------------------------------------

const easeIO = (u: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, u)));
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export interface MlParticle {
  x: number;
  y: number;
  r: number;
  a: number;
}

export interface MlState {
  pass: MlPass;
  shape: MlShape;
  /** Visible arc range (frame px) and the nominal tail. */
  tail: number;
  head: number;
  tailLen: number;
  /** 0..1 progress through the pass. */
  u: number;
  /** Ribbon alpha (entry / exit fades; Opacity applied by the drawer). */
  alpha: number;
  /** Width scale (shrink). */
  widthK: number;
  particles: MlParticle[];
}

/** Where the head and tail are at `t` (pure: the same at the same time in the preview and the export). */
export function mlState(s: MovingLineSettings, plan: EdgeFxPlanLike | null, t: number, W: number, H: number, seed: number, lowBudget = false): MlState | null {
  if (!s.on || W < 4 || H < 4) return null;
  const pass = mlPassAt(s, plan, t);
  if (!pass) return null;
  const sh = mlShape(s, seed, pass.k, W, H);
  const u = Math.min(1, Math.max(0, (t - pass.start) / pass.dur));
  const m = Math.min(W, H);
  const L = sh.L;
  const tailLen = Math.min(L * 0.85, Math.max(L * 0.04, s.length * m));
  const w = 0.35 + 0.6 * s.smoothness;
  const E = (x: number) => x * (1 - w) + easeIO(x) * w;
  let head: number;
  let tail: number;
  let alpha = 1;
  let widthK = 1;
  const particles: MlParticle[] = [];
  if (sh.exit === 'shrink' || sh.exit === 'retract') {
    const uM = 0.72;
    if (u < uM) {
      head = easeIO(u / uM) * L;
      tail = head - tailLen;
    } else {
      const v = (u - uM) / (1 - uM);
      const e = easeIO(v);
      if (sh.exit === 'shrink') {
        head = L;
        tail = L - tailLen + tailLen * e;
        widthK = 1 - 0.55 * e;
      } else {
        tail = L - tailLen;
        head = L - tailLen * e;
      }
      alpha = 1 - smoothstep(0.82, 1, v);
    }
  } else {
    head = E(u) * (L + tailLen);
    tail = head - tailLen;
    if (sh.exit === 'fade') alpha = 1 - smoothstep(0.7, 1, u);
    if (sh.exit === 'dissolve') {
      const u0 = 0.58;
      alpha = 1 - smoothstep(u0, u0 + 0.2, u);
      if (u > u0) {
        const v = (u - u0) / (1 - u0);
        const h0 = E(u0) * (L + tailLen);
        const s0 = Math.max(0, h0 - tailLen);
        const s1 = Math.min(L, h0);
        const N = lowBudget ? 18 : 36;
        const r = rand(seed, pass.k, 17);
        const px = edgeFxPx(W, H);
        const hw = s.thickness * px * 0.5;
        const ev = 1 - (1 - v) ** 2;
        for (let i = 0; i < N && s1 > s0; i++) {
          const q = s0 + (s1 - s0) * r();
          const pt = mlPointAt(sh, q);
          const side = (r() - 0.5) * 2;
          const along = 0.3 + r();
          const dist = (18 + r() * 30) * px;
          const grow = (q - s0) / Math.max(1, s1 - s0);
          particles.push({
            x: pt.x + (-pt.ty * side * dist + pt.tx * along * dist * 0.8) * ev,
            y: pt.y + (pt.tx * side * dist + pt.ty * along * dist * 0.8) * ev,
            r: Math.max(0.6 * px, hw * (0.7 + r() * 0.9) * (1 - 0.6 * v)),
            a: (1 - v) ** 1.5 * (0.35 + 0.65 * grow) * smoothstep(0, 0.12, v + 0.02),
          });
        }
      }
    }
  }
  if (sh.entry === 'fade') alpha *= smoothstep(0, 0.2, u);
  return { pass, shape: sh, tail, head, tailLen, u, alpha, widthK, particles };
}

// ---- ribbon samples ------------------------------------------------------------------------------

export interface MlRibbon {
  /** Per sample: x, y, nx, ny, half width (frame px), arc s, v (0 tail .. 1 head). */
  x: Float32Array;
  y: Float32Array;
  nx: Float32Array;
  ny: Float32Array;
  hw: Float32Array;
  s: Float32Array;
  v: Float32Array;
  n: number;
}

/** Ribbon width per material (x the line thickness). */
export const ML_BODY: Record<MovingLineMaterial, number> = { plain: 1, glow: 1, forcefield: 2.4, fluid: 2 };

/** Samples of the visible part of the ribbon (tapered comet tail, round head), at most `maxN`. */
export function mlRibbon(st: MlState, s: MovingLineSettings, W: number, H: number, t: number, maxN: number): MlRibbon | null {
  const sh = st.shape;
  const s0 = Math.max(0, st.tail);
  const s1 = Math.min(sh.L, st.head);
  if (s1 - s0 < 0.5) return null;
  const px = edgeFxPx(W, H);
  // the forcefield and fluid ribbons need body to read (rims / shading across them): drawn wider than the line thickness
  const half = Math.max(0.35, s.thickness * px * 0.5) * st.widthK * ML_BODY[s.material];
  const n = Math.max(2, Math.min(maxN, Math.ceil((s1 - s0) / sh.step) + 1));
  const R: MlRibbon = { x: new Float32Array(n), y: new Float32Array(n), nx: new Float32Array(n), ny: new Float32Array(n), hw: new Float32Array(n), s: new Float32Array(n), v: new Float32Array(n), n };
  const fluid = s.material === 'fluid';
  for (let i = 0; i < n; i++) {
    const q = s0 + ((s1 - s0) * i) / (n - 1);
    const p = mlPointAt(sh, q);
    const v = Math.min(1, Math.max(0, (q - st.tail) / Math.max(1e-6, st.tailLen)));
    // comet taper toward the tail, round cap at the head
    let k = Math.pow(smoothstep(0, 0.55, v), 0.75);
    const toHead = st.head - q;
    if (toHead < half) {
      const c = 1 - toHead / half;
      k *= Math.sqrt(Math.max(0, 1 - c * c));
    }
    if (fluid) k *= 1 + 0.14 * Math.sin(q / px / 26 - t * 3.1) + 0.06 * Math.sin(q / px / 9 + t * 5.3);
    R.x[i] = p.x;
    R.y[i] = p.y;
    R.nx[i] = -p.ty;
    R.ny[i] = p.tx;
    R.hw[i] = half * k;
    R.s[i] = q;
    R.v[i] = v;
  }
  return R;
}

/** Glow reach beyond the core, frame px. */
export const mlGlowR = (s: MovingLineSettings, px: number) => (s.material === 'plain' ? 0 : s.glow * (7 + s.thickness * 1.6) * px * (s.material === 'fluid' ? 0.6 : 1));

/** The line colour on this screen, and whether it is light on a dark screen (whiter core, added light). */
export function mlColor(s: MovingLineSettings, scr: EdgeFxScreen): { color: string; rgb: [number, number, number]; lightOnDark: boolean } {
  const color = edgeFxColor(s.colors, s.color, scr);
  const rgb = parseColor(color) ?? [255, 255, 255];
  return { color, rgb, lightOnDark: !edgeFxIsLight(color, scr.bg) };
}

// ---- Canvas 2D stand-in ------------------------------------------------------------------------

const rgba = (c: [number, number, number], a: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
const mix = (a: [number, number, number], b: [number, number, number], f: number): [number, number, number] => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];

/** The ribbon with Canvas 2D strokes (no WebGL2): tapered chunks, layered glow, rims / highlights per material. */
export function drawMovingLine2d(ctx: Ctx, rb: MlRibbon, s: MovingLineSettings, col: ReturnType<typeof mlColor>, alpha: number, t: number, px: number): void {
  const C = col.rgb;
  const white: [number, number, number] = [255, 255, 255];
  const glowR = mlGlowR(s, px);
  const chunks = Math.min(28, Math.max(1, Math.floor(rb.n / 3)));
  const per = (rb.n - 1) / chunks;
  const path = (c: number, off = 0) => {
    const a = Math.floor(c * per);
    const b = Math.min(rb.n - 1, Math.ceil((c + 1) * per));
    ctx.beginPath();
    for (let i = a; i <= b; i++) {
      const o = off * rb.hw[i];
      const x = rb.x[i] + rb.nx[i] * o;
      const y = rb.y[i] + rb.ny[i] * o;
      if (i === a) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    let hw = 0;
    let v = 0;
    for (let i = a; i <= b; i++) {
      hw += rb.hw[i];
      v += rb.v[i];
    }
    const cnt = b - a + 1;
    return { hw: hw / cnt, v: v / cnt };
  };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = 'source-over';
  const fadeTail = (v: number) => smoothstep(0, 0.5, v);
  for (let c = 0; c < chunks; c++) {
    // glow layers
    if (glowR > 0) {
      const layers = s.material === 'glow' ? [1, 0.6, 0.3] : [1, 0.5];
      for (const f of layers) {
        const g = path(c);
        ctx.strokeStyle = rgba(C, alpha * fadeTail(g.v) * (s.material === 'glow' ? 0.13 : 0.1) * Math.min(1.5, s.glow) * (1.4 - f));
        ctx.lineWidth = Math.max(1, (g.hw + glowR * f) * 2);
        ctx.stroke();
      }
    }
    const g = path(c);
    const a = alpha * fadeTail(g.v);
    const w = Math.max(0.6, g.hw * 2);
    if (s.material === 'plain') {
      ctx.strokeStyle = rgba(C, a);
      ctx.lineWidth = w;
      ctx.stroke();
    } else if (s.material === 'glow') {
      ctx.strokeStyle = rgba(C, a);
      ctx.lineWidth = w;
      ctx.stroke();
      if (col.lightOnDark) {
        path(c);
        ctx.strokeStyle = rgba(mix(C, white, 0.7), a * 0.9);
        ctx.lineWidth = Math.max(0.5, w * 0.4);
        ctx.stroke();
      }
    } else if (s.material === 'forcefield') {
      ctx.strokeStyle = rgba(C, a * 0.22);
      ctx.lineWidth = w;
      ctx.stroke();
      ctx.setLineDash([6 * px, 4 * px]);
      ctx.lineDashOffset = -t * 40 * px;
      for (const side of [-0.82, 0.82]) {
        path(c, side);
        ctx.strokeStyle = rgba(col.lightOnDark ? mix(C, white, 0.35) : C, a * 0.95);
        ctx.lineWidth = Math.max(0.6, g.hw * 0.36);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    } else {
      // fluid: a darker body, the colour, and a flowing highlight off-centre
      ctx.strokeStyle = rgba(mix(C, [0, 0, 0], 0.3), a);
      ctx.lineWidth = w;
      ctx.stroke();
      path(c, 0.1);
      ctx.strokeStyle = rgba(C, a);
      ctx.lineWidth = w * 0.7;
      ctx.stroke();
      ctx.setLineDash([22 * px, 30 * px]);
      ctx.lineDashOffset = -t * 70 * px;
      path(c, -0.38);
      ctx.strokeStyle = rgba(white, a * 0.75);
      ctx.lineWidth = Math.max(0.5, w * 0.2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  ctx.restore();
}

/** Dissolve particles (both paths draw them on the 2D frame). */
export function drawMlParticles(ctx: Ctx, ps: MlParticle[], s: MovingLineSettings, col: ReturnType<typeof mlColor>, alpha: number): void {
  if (!ps.length) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  const C = col.rgb;
  const hot = col.lightOnDark && s.material !== 'plain' ? mix(C, [255, 255, 255], 0.5) : C;
  for (const p of ps) {
    const a = p.a * alpha;
    if (a < 0.01) continue;
    if (s.material !== 'plain' && s.glow > 0) {
      ctx.fillStyle = rgba(C, a * 0.18 * Math.min(1.5, s.glow));
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = rgba(hot, a);
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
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
  if (alpha <= 0.002) return;
  const px = edgeFxPx(W, H);
  const col = mlColor(s, o.screen);
  const rb = mlRibbon(st, s, W, H, t, lowBudget ? 260 : o.exporting ? 2400 : 900);
  if (rb) {
    const glowR = mlGlowR(s, px);
    const ok =
      !o.noGl &&
      renderMovingLineGl(o.ctx, { W, H, rb, s, rgb: col.rgb, lightOnDark: col.lightOnDark, alpha, glowR, t, px, seed: o.seed, exporting: Boolean(o.exporting), lowBudget });
    if (!ok) drawMovingLine2d(o.ctx, rb, s, col, alpha, t, px);
  }
  drawMlParticles(o.ctx, st.particles, s, col, s.opacity / 100);
}
