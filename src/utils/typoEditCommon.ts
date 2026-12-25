/**
 * Shared pieces of the five "typography edit" styles (v1-v5): word timing, easing, a tiny 3D camera
 * (planes projected onto the canvas with strip-sliced affine copies, extrusion by stacked layers),
 * a deterministic bokeh / particle field, outline shapes and cached backgrounds.
 *
 * Everything here is canvas 2D (no WebGL): a plane in 3D is drawn as 1-12 affine strips of a cached
 * sprite, which matches true perspective within a pixel at lyric sizes and stays cheap on Android.
 * The pure helpers (timing, easing, projection maths, settings normalising) are unit tested in each
 * style's test file; the drawing helpers only copy cached sprites (no per-frame text layout, no
 * per-frame shadow blur).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { newCanvas, scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import type { TextSprite } from './textSpriteCache';

export { hash3, clamp01, strHash } from './textSpriteCache';

// ---- easing ----------------------------------------------------------------------------------------

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const c01 = (u: number) => (u < 0 ? 0 : u > 1 ? 1 : u);
export const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
export const smooth = (u: number) => {
  const x = c01(u);
  return x * x * (3 - 2 * x);
};
export const easeOutCubic = (u: number) => 1 - Math.pow(1 - c01(u), 3);
export const easeOutQuint = (u: number) => 1 - Math.pow(1 - c01(u), 5);
export const easeInCubic = (u: number) => Math.pow(c01(u), 3);
export const easeInOutCubic = (u: number) => {
  const x = c01(u);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
/** Overshoots by `k` (1.7 = classic back ease) and settles at 1. */
export const easeOutBack = (u: number, k = 1.70158) => {
  const x = c01(u);
  return 1 + (k + 1) * Math.pow(x - 1, 3) + k * Math.pow(x - 1, 2);
};
/** Exponential ease-out that reaches 1 (rate ~6 at the start). */
export const easeOutExpo = (u: number) => {
  const x = c01(u);
  return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
};

/** Smooth 1D value noise in [-1, 1] (deterministic for seed). */
export function noise1(seed: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const a = hashS(seed, i) * 2 - 1;
  const b = hashS(seed, i + 1) * 2 - 1;
  const u = f * f * (3 - 2 * f);
  return a + (b - a) * u;
}
function hashS(seed: number, a: number): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(a | 0, 0x85ebca6b)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// ---- words -----------------------------------------------------------------------------------------

export interface TypoWord {
  text: string;
  start: number;
  end: number;
  /** Line index in the lyric list and word index inside the line. */
  line: number;
  wi: number;
  /** Words in the line. */
  nw: number;
  lineStart: number;
  lineEnd: number;
  /** Global word index. */
  gi: number;
}

/** Every lyric word in order with its timing (a line without word timings is spread evenly). */
export function typoWords(lines: readonly LyricLine[]): TypoWord[] {
  const out: TypoWord[] = [];
  lines.forEach((l, li) => {
    const raw = Array.isArray(l.words) && l.words.length ? l.words.map((w) => ({ text: String(w.text ?? '').trim(), start: w.start, end: w.end })) : [];
    let ws = raw.filter((w) => w.text);
    if (!ws.length) {
      const parts = String(l.text ?? '').split(/\s+/).filter(Boolean);
      const span = Math.max(0.01, l.end - l.start);
      ws = parts.map((p, i) => ({ text: p, start: l.start + (span * i) / parts.length, end: l.start + (span * (i + 1)) / parts.length }));
    }
    ws.forEach((w, wi) => {
      const st = Number.isFinite(w.start) ? w.start : l.start;
      const en = Number.isFinite(w.end) && w.end > st ? w.end : st + 0.3;
      out.push({ text: w.text, start: st, end: en, line: li, wi, nw: ws.length, lineStart: l.start, lineEnd: Math.max(l.end, en), gi: out.length });
    });
  });
  return out;
}

/** Index of the last word that has started at t (-1 before the first). Binary search. */
export function wordIndexAt(words: readonly TypoWord[], t: number): number {
  let lo = 0;
  let hi = words.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (words[m].start <= t) {
      ans = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  return ans;
}

export type TypoCase = 'upper' | 'asis' | 'lower';
export function typoCase(text: string, c: TypoCase): string {
  return c === 'upper' ? text.toUpperCase() : c === 'lower' ? text.toLowerCase() : text;
}

/** The text drawn for a word: censored when the style blurs curse words, then cased. */
export function typoDisplay(text: string, style: Pick<LyricStyleConfig, 'blurProfanity'>, c: TypoCase): string {
  const t = shouldBlurLyricWord(text, style.blurProfanity !== false) ? maskCurseWord(text) : text;
  return typoCase(t, c);
}

/** Words grouped into "cards" of 1-`max` short words (two short words share a card: "KISS ME"). */
export function typoChunks(words: readonly TypoWord[], max: number, shortLetters: number): TypoWord[][] {
  const out: TypoWord[][] = [];
  let cur: TypoWord[] = [];
  for (const w of words) {
    const short = w.text.replace(/[^\p{L}\p{N}]/gu, '').length <= shortLetters;
    const prev = cur[cur.length - 1];
    const sameLine = prev && prev.line === w.line;
    const quick = prev && w.start - prev.start < 0.45;
    if (cur.length && cur.length < max && sameLine && quick && short && prev.text.replace(/[^\p{L}\p{N}]/gu, '').length <= shortLetters + 1) cur.push(w);
    else {
      if (cur.length) out.push(cur);
      cur = [w];
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Rows of a line: greedy, at most `maxChars` letters a row (a word longer than that gets its own). */
export function typoRows(texts: readonly string[], maxChars: number): number[][] {
  const rows: number[][] = [];
  let cur: number[] = [];
  let len = 0;
  texts.forEach((t, i) => {
    const n = t.length;
    if (cur.length && len + 1 + n > maxChars) {
      rows.push(cur);
      cur = [];
      len = 0;
    }
    cur.push(i);
    len += (cur.length > 1 ? 1 : 0) + n;
  });
  if (cur.length) rows.push(cur);
  return rows;
}

// ---- summed eased glides ---------------------------------------------------------------------------

/**
 * A value that glides from key to key: value(t) = k0 + sum of (k_i - k_{i-1}) * ease((t - t_i) / dur).
 * Continuous and smooth even when a glide starts before the last one finished (no snapping).
 */
export function glide(keys: readonly { t: number; v: number; d?: number }[], t: number, dur: number, ease: (u: number) => number = easeInOutCubic): number {
  if (!keys.length) return 0;
  let v = keys[0].v;
  for (let i = 1; i < keys.length; i++) {
    const k = keys[i];
    if (t <= k.t) break;
    v += (k.v - keys[i - 1].v) * ease((t - k.t) / Math.max(1e-3, dur * (k.d ?? 1)));
  }
  return v;
}

/** Shortest signed angle from a to b (radians). */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// ---- 3D -------------------------------------------------------------------------------------------

export interface Pose {
  /** Centre of the plane, px from the frame centre (x right, y down); z = distance from the camera. */
  x: number;
  y: number;
  z: number;
  /** Rotations, radians (applied X, then Y, then Z). */
  rx: number;
  ry: number;
  rz: number;
  /** Uniform scale. */
  s: number;
}

export interface Cam {
  /** Screen centre px. */
  cx: number;
  cy: number;
  /** Focal length px: a plane at z = f is drawn at scale 1. */
  f: number;
}

export type V3 = [number, number, number];

/** Rotates a local point (X then Y then Z), scales and moves it to the pose. */
export function poseApply(p: Pose, lx: number, ly: number, lz = 0): V3 {
  let x = lx * p.s;
  let y = ly * p.s;
  let z = lz * p.s;
  // X
  let c = Math.cos(p.rx);
  let s = Math.sin(p.rx);
  let y2 = y * c - z * s;
  let z2 = y * s + z * c;
  y = y2;
  z = z2;
  // Y
  c = Math.cos(p.ry);
  s = Math.sin(p.ry);
  let x2 = x * c + z * s;
  z2 = -x * s + z * c;
  x = x2;
  z = z2;
  // Z
  c = Math.cos(p.rz);
  s = Math.sin(p.rz);
  x2 = x * c - y * s;
  y2 = x * s + y * c;
  return [x2 + p.x, y2 + p.y, z + p.z];
}

/** Screen position of a camera-space point (null behind the near plane). */
export function projectPt(cam: Cam, v: V3, near = 8): [number, number] | null {
  if (v[2] < near) return null;
  const k = cam.f / v[2];
  return [cam.cx + v[0] * k, cam.cy + v[1] * k];
}

/** Composes a child pose (local to `parent`) into camera space. */
export function poseCompose(parent: Pose, child: Pose): Pose {
  const o = poseApply(parent, child.x, child.y, child.z - 0);
  return { x: o[0], y: o[1], z: o[2], rx: parent.rx + child.rx, ry: parent.ry + child.ry, rz: parent.rz + child.rz, s: parent.s * child.s };
}

/** Unit normal of the pose's plane (towards the camera when unrotated: -z). */
export function poseNormal(p: Pose): V3 {
  const a = poseApply({ ...p, x: 0, y: 0, z: 0, s: 1 }, 0, 0, -1);
  return a;
}

type DrawCtx = CanvasRenderingContext2D | ScratchCtx;
type Img = CanvasImageSource;

/**
 * Draws a w x h image region (sx, sy, sw, sh) centred on the pose's plane, in perspective. Small
 * tilts take one affine copy; strong ones are cut into strips across the direction that foreshortens
 * most (each strip its own affine), so the image keeps straight edges and true perspective.
 * Returns false when the plane is behind the camera (nothing drawn).
 */
export function drawPlane(ctx: DrawCtx, img: Img, sx: number, sy: number, sw: number, sh: number, w: number, h: number, pose: Pose, cam: Cam, opts: { alpha?: number; maxStrips?: number; ax?: number; ay?: number } = {}): boolean {
  const a = opts.alpha ?? 1;
  if (a <= 0.003 || sw <= 0 || sh <= 0) return false;
  // anchor in the image: 0.5 = centre
  const ax = opts.ax ?? 0.5;
  const ay = opts.ay ?? 0.5;
  const x0 = -w * ax;
  const y0 = -h * ay;
  const P = (u: number, v: number) => projectPt(cam, poseApply(pose, x0 + u * w, y0 + v * h));
  const tl = P(0, 0);
  const tr = P(1, 0);
  const bl = P(0, 1);
  const br = P(1, 1);
  if (!tl || !tr || !bl || !br) return false;
  // how much the far / near edges differ: decides the strip count
  const wTop = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]);
  const wBot = Math.hypot(br[0] - bl[0], br[1] - bl[1]);
  const hL = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]);
  const hR = Math.hypot(br[0] - tr[0], br[1] - tr[1]);
  const kx = Math.abs(hL - hR) / Math.max(1, Math.max(hL, hR)); // left / right differ: columns
  const ky = Math.abs(wTop - wBot) / Math.max(1, Math.max(wTop, wBot)); // top / bottom differ: rows
  const maxS = opts.maxStrips ?? 12;
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * a;
  const vert = kx >= ky;
  const k = vert ? kx : ky;
  const n = k < 0.025 ? 1 : Math.min(maxS, Math.max(2, Math.ceil(k * 40)));
  for (let i = 0; i < n; i++) {
    const u0 = i / n;
    const u1 = (i + 1) / n;
    let p0: [number, number] | null;
    let p1: [number, number] | null;
    let p3: [number, number] | null;
    let ssx: number;
    let ssy: number;
    let ssw: number;
    let ssh: number;
    // a hair of overlap hides the seams between strips
    const ov = n > 1 ? 1.5 : 0;
    if (vert) {
      p0 = P(u0, 0);
      p1 = P(u1, 0);
      p3 = P(u0, 1);
      ssx = sx + sw * u0;
      ssy = sy;
      ssw = sw / n + (i < n - 1 ? ov : 0);
      ssh = sh;
    } else {
      p0 = P(0, u0);
      p1 = P(1, u0);
      p3 = P(0, u1);
      ssx = sx;
      ssy = sy + sh * u0;
      ssw = sw;
      ssh = sh / n + (i < n - 1 ? ov : 0);
    }
    if (!p0 || !p1 || !p3) continue;
    const bw = vert ? sw / n : sw;
    const bh = vert ? sh : sh / n;
    const a1 = (p1[0] - p0[0]) / bw;
    const b1 = (p1[1] - p0[1]) / bw;
    const c1 = (p3[0] - p0[0]) / bh;
    const d1 = (p3[1] - p0[1]) / bh;
    ctx.save();
    ctx.transform(a1, b1, c1, d1, p0[0], p0[1]);
    ctx.drawImage(img, ssx, ssy, ssw, ssh, 0, 0, ssw, ssh);
    ctx.restore();
  }
  ctx.globalAlpha = prev;
  return true;
}

/** A text sprite drawn on a 3D plane: its ink centred on the pose (font px = `px`). */
export function drawSpritePlane(ctx: DrawCtx, sp: TextSprite, px: number, pose: Pose, cam: Cam, alpha = 1, maxStrips = 12): boolean {
  const k = px / sp.px;
  // centre the advance box horizontally and the cap height vertically on the anchor
  const w = sp.w * k;
  const h = sp.h * k;
  const ax = (sp.ox + sp.adv / 2) / sp.w;
  const ay = (sp.oy - sp.cap / 2) / sp.h;
  return drawPlane(ctx, sp.canvas, 0, 0, sp.w, sp.h, w, h, pose, cam, { alpha, maxStrips, ax, ay });
}

/**
 * Sprite font px for a wanted on-screen px: rounded UP to coarse 1.35x steps, so a word that zooms
 * reuses a few sprites (drawn downscaled, always sharp) instead of making a new one every frame.
 */
export function coarsePx(px: number): number {
  const p = Math.max(6, Math.min(1400, px));
  const k = Math.ceil(Math.log(p / 6) / Math.log(1.35) - 1e-9);
  return Math.min(1400, 6 * Math.pow(1.35, k));
}

/** Screen size (px) a 1 px object has at the pose's depth. */
export function depthScale(cam: Cam, z: number): number {
  return cam.f / Math.max(8, z);
}

// ---- tinted copies (extrusion sides, colour flashes) --------------------------------------------------

const tintCache = new Map<string, ScratchCanvas>();
/** The sprite recoloured flat to `color` (cached per sprite + colour). */
export function tintedSprite(sp: TextSprite, color: string, key: string): ScratchCanvas | null {
  const k = key + '\u0001' + color + '\u0001' + sp.w + 'x' + sp.h;
  let cv = tintCache.get(k);
  if (cv) return cv;
  cv = newCanvas(sp.w, sp.h) ?? undefined;
  if (!cv) return null;
  const c = cv.getContext('2d') as ScratchCtx | null;
  if (!c) return null;
  c.drawImage(sp.canvas, 0, 0);
  c.globalCompositeOperation = 'source-in';
  c.fillStyle = color;
  c.fillRect(0, 0, sp.w, sp.h);
  if (tintCache.size > 120) tintCache.delete(tintCache.keys().next().value as string);
  tintCache.set(k, cv);
  return cv;
}

/**
 * Extruded text: `layers` copies of the side colour stepped back along the plane's normal (depth in
 * px of the font size), then the face on top. Back to front so the face covers the sides.
 */
export function drawExtruded(ctx: DrawCtx, sp: TextSprite, side: Img | null, px: number, pose: Pose, cam: Cam, depthPx: number, layers: number, alpha = 1): void {
  if (side && depthPx > 0.5 && layers > 0) {
    const n = poseNormal(pose);
    const k = px / sp.px;
    const w = sp.w * k;
    const h = sp.h * k;
    const ax = (sp.ox + sp.adv / 2) / sp.w;
    const ay = (sp.oy - sp.cap / 2) / sp.h;
    for (let i = layers; i >= 1; i--) {
      const d = (depthPx * i) / layers;
      // the normal points to the camera: the sides sit behind (along -n)
      const p2 = { ...pose, x: pose.x - n[0] * d, y: pose.y - n[1] * d, z: pose.z - n[2] * d };
      drawPlane(ctx, side, 0, 0, sp.w, sp.h, w, h, p2, cam, { alpha, maxStrips: 6, ax, ay });
    }
  }
  drawSpritePlane(ctx, sp, px, pose, cam, alpha);
}

// ---- particles -------------------------------------------------------------------------------------

export interface Particle {
  x: number;
  y: number;
  z: number;
  r: number;
  b: number;
  spin: number;
}

const fieldCache = new Map<string, Particle[]>();
/** n particles in a unit box (x, y in [-1, 1], z in [0, 1)), sizes skewed small. Deterministic. */
export function particleField(seed: number, n: number): Particle[] {
  const k = seed + ':' + n;
  let f = fieldCache.get(k);
  if (f) return f;
  f = [];
  for (let i = 0; i < n; i++) {
    const r0 = hashS(seed * 7 + 1, i * 5 + 3);
    f.push({
      x: hashS(seed, i * 5) * 2 - 1,
      y: hashS(seed, i * 5 + 1) * 2 - 1,
      z: hashS(seed, i * 5 + 2),
      r: 0.25 + 0.75 * r0 * r0,
      b: 0.45 + 0.55 * hashS(seed, i * 5 + 4),
      spin: hashS(seed + 3, i) * 2 - 1,
    });
  }
  if (fieldCache.size > 24) fieldCache.clear();
  fieldCache.set(k, f);
  return f;
}

export type ParticleShape = 'dot' | 'heart' | 'snow' | 'star' | 'triangle';

const dotCache = new Map<string, ScratchCanvas>();
/** A soft dot / shape sprite (64 px) with `blur` 0..3 (0 = crisp, 3 = very out of focus). */
export function particleSprite(shape: ParticleShape, color: string, blur: number): ScratchCanvas | null {
  const b = Math.max(0, Math.min(3, Math.round(blur)));
  const k = shape + '|' + color + '|' + b;
  let cv = dotCache.get(k);
  if (cv) return cv;
  const S = 64;
  cv = newCanvas(S, S) ?? undefined;
  if (!cv) return null;
  const c = cv.getContext('2d') as ScratchCtx | null;
  if (!c) return null;
  const r = S * (0.2 - b * 0.02);
  const soft = [0.12, 0.35, 0.6, 0.85][b];
  if (shape === 'dot') {
    const g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, r * (1 + soft * 1.4));
    g.addColorStop(0, color);
    g.addColorStop(Math.max(0.05, 1 - soft) * 0.72, color);
    g.addColorStop(1, rgba(color, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, S, S);
  } else {
    c.save();
    c.translate(S / 2, S / 2);
    c.shadowColor = color;
    c.shadowBlur = 2 + b * 5;
    c.fillStyle = color;
    c.strokeStyle = color;
    c.lineWidth = 2.2;
    c.globalAlpha = b >= 2 ? 0.75 : 1;
    if (shape === 'heart') heartPath(c, r * 1.1), c.fill();
    else if (shape === 'star') starPath(c, r * 1.2, r * 0.5), c.stroke();
    else if (shape === 'triangle') polyPath(c, 3, r * 1.2), c.stroke();
    else {
      for (let i = 0; i < 3; i++) {
        c.rotate(Math.PI / 3);
        c.beginPath();
        c.moveTo(-r * 1.1, 0);
        c.lineTo(r * 1.1, 0);
        c.stroke();
      }
    }
    c.restore();
  }
  dotCache.set(k, cv);
  return cv;
}

export function heartPath(c: DrawCtx, r: number): void {
  c.beginPath();
  c.moveTo(0, r * 0.9);
  c.bezierCurveTo(-r * 1.4, -r * 0.1, -r * 0.7, -r * 1.2, 0, -r * 0.45);
  c.bezierCurveTo(r * 0.7, -r * 1.2, r * 1.4, -r * 0.1, 0, r * 0.9);
  c.closePath();
}
export function starPath(c: DrawCtx, ro: number, ri: number): void {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? ri : ro;
    if (i) c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else c.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  c.closePath();
}
export function polyPath(c: DrawCtx, n: number, r: number): void {
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / n;
    if (i) c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else c.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  c.closePath();
}

export interface FieldOpts {
  count: number;
  /** Depth travelled per second (fraction of the box): particles drift towards the camera. */
  speed: number;
  /** Size, % (100 = reference). */
  size: number;
  /** Depth of field: 0 = everything sharp, 1 = strong blur away from the focus depth. */
  dof: number;
  color: string;
  shape: ParticleShape;
  alpha: number;
  seed: number;
  /** Sideways drift px/s at 720p (camera pan). */
  driftX?: number;
  driftY?: number;
  /** Twinkle amount 0..1. */
  twinkle?: number;
}

/** Draws a deterministic 3D particle field drifting towards the camera (a pure function of t). */
export function drawField(ctx: DrawCtx, W: number, H: number, t: number, o: FieldOpts): void {
  if (o.count <= 0 || o.alpha <= 0) return;
  const parts = particleField(o.seed, Math.min(400, Math.round(o.count)));
  const u = Math.min(W, H) / 720;
  const prev = ctx.globalAlpha;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    // depth wraps: 1 = far, 0 = at the camera
    let z = (p.z - t * o.speed) % 1;
    if (z < 0) z += 1;
    const depth = 0.12 + z * 1.6;
    const k = 1 / depth;
    const sx = W / 2 + ((p.x * W * 0.62 + (o.driftX ?? 0) * u * t * (0.4 + p.r)) * k) % (W * 1.3);
    const sy = H / 2 + ((p.y * H * 0.62 + (o.driftY ?? 0) * u * t * (0.4 + p.r)) * k) % (H * 1.3);
    const size = p.r * 26 * u * k * (o.size / 100);
    if (size < 0.6) continue;
    const xx = wrapCoord(sx, W, size);
    const yy = wrapCoord(sy, H, size);
    if (xx < -size * 2 || yy < -size * 2 || xx > W + size * 2 || yy > H + size * 2) continue;
    // fade in from far, out when too close
    const fade = smooth((1 - z) * 6) * smooth(z * 8);
    const focus = Math.abs(depth - 0.7);
    const blur = o.dof * Math.min(3, focus * 3.2 + (size > 40 * u ? 1 : 0));
    const sp = particleSprite(o.shape, o.color, blur);
    if (!sp) continue;
    const tw = o.twinkle ? 1 - o.twinkle * 0.5 * (1 + Math.sin(t * (2 + p.spin * 3) + i)) * 0.5 : 1;
    ctx.globalAlpha = prev * o.alpha * p.b * fade * tw * (blur > 2 ? 0.7 : 1);
    const d = size * 3.2;
    if (o.shape === 'dot') ctx.drawImage(sp, xx - d / 2, yy - d / 2, d, d);
    else {
      ctx.save();
      ctx.translate(xx, yy);
      ctx.rotate(p.spin * t * 0.8 + i);
      ctx.drawImage(sp, -d / 2, -d / 2, d, d);
      ctx.restore();
    }
  }
  ctx.globalAlpha = prev;
}
function wrapCoord(v: number, span: number, pad: number): number {
  const lo = -pad * 2;
  const range = span + pad * 4;
  let x = (v - lo) % range;
  if (x < 0) x += range;
  return x + lo;
}

// ---- outline shapes (stars, triangles) ----------------------------------------------------------------

const shapeCache = new Map<string, ScratchCanvas>();
/** A big outline shape sprite (star / triangle) with a baked glow, 256 px. */
export function outlineShape(kind: 'star' | 'triangle', color: string, glow: number, line = 0.045): ScratchCanvas | null {
  const k = kind + '|' + color + '|' + Math.round(glow * 10) + '|' + line;
  let cv = shapeCache.get(k);
  if (cv) return cv;
  const S = 256;
  cv = newCanvas(S, S) ?? undefined;
  if (!cv) return null;
  const c = cv.getContext('2d') as ScratchCtx | null;
  if (!c) return null;
  c.translate(S / 2, S / 2);
  c.lineJoin = 'miter';
  c.lineWidth = S * line;
  c.strokeStyle = color;
  const path = () => (kind === 'star' ? starPath(c, S * 0.4, S * 0.17) : (polyPath(c, 3, S * 0.4), undefined));
  if (glow > 0) {
    c.shadowColor = color;
    c.shadowBlur = S * 0.05 * glow;
    path();
    c.stroke();
    path();
    c.stroke();
  }
  c.shadowBlur = 0;
  path();
  c.stroke();
  shapeCache.set(k, cv);
  return cv;
}

// ---- backgrounds --------------------------------------------------------------------------------------

const bgCache = new Map<string, ScratchCanvas>();
/**
 * A radial glow background (inner colour at the centre, outer at the corners), drawn once into a
 * small canvas and stretched (a smooth gradient survives upscaling without banding at 1/4 size).
 */
export function radialBackground(ctx: DrawCtx, W: number, H: number, inner: string, outer: string, cx = 0.5, cy = 0.5, radius = 0.75, key = ''): void {
  const w = Math.max(32, Math.round(W / 4));
  const h = Math.max(18, Math.round(H / 4));
  const k = [key, inner, outer, cx, cy, radius, w, h].join('|');
  let cv = bgCache.get(k);
  if (!cv) {
    cv = newCanvas(w, h) ?? undefined;
    if (!cv) {
      ctx.fillStyle = outer;
      ctx.fillRect(0, 0, W, H);
      return;
    }
    const c = cv.getContext('2d') as ScratchCtx;
    const g = c.createRadialGradient(w * cx, h * cy, 0, w * cx, h * cy, Math.hypot(w, h) * 0.5 * radius);
    g.addColorStop(0, inner);
    g.addColorStop(0.45, mix(inner, outer, 0.45));
    g.addColorStop(1, outer);
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    if (bgCache.size > 40) bgCache.delete(bgCache.keys().next().value as string);
    bgCache.set(k, cv);
  }
  const prevS = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(cv, 0, 0, W, H);
  ctx.imageSmoothingEnabled = prevS;
}

/** Dark corners: a cached radial alpha mask. */
export function vignette(ctx: DrawCtx, W: number, H: number, amount: number, color = '#000000'): void {
  if (amount <= 0) return;
  const w = Math.max(32, Math.round(W / 4));
  const h = Math.max(18, Math.round(H / 4));
  const k = ['vig', color, w, h].join('|');
  let cv = bgCache.get(k);
  if (!cv) {
    cv = newCanvas(w, h) ?? undefined;
    if (!cv) return;
    const c = cv.getContext('2d') as ScratchCtx;
    const g = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.hypot(w, h) * 0.55);
    g.addColorStop(0, rgba(color, 0));
    g.addColorStop(1, rgba(color, 1));
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    bgCache.set(k, cv);
  }
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * Math.min(1, amount);
  ctx.drawImage(cv, 0, 0, W, H);
  ctx.globalAlpha = prev;
}

/** A pooled full-frame layer for one style (cleared). */
export function layer(key: string, W: number, H: number): { canvas: ScratchCanvas; ctx: ScratchCtx } | null {
  const l = scratchCanvas(key, W, H);
  if (!l) return null;
  l.ctx.setTransform(1, 0, 0, 1, 0, 0);
  l.ctx.globalAlpha = 1;
  l.ctx.globalCompositeOperation = 'source-over';
  l.ctx.clearRect(0, 0, W, H);
  return l;
}

// ---- colour --------------------------------------------------------------------------------------------

const HEX = /^#[0-9a-fA-F]{6}$/;
export const isHex = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);
function rgb(hex: string): [number, number, number] {
  const h = HEX.test(hex) ? hex : '#000000';
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}
export function rgba(hex: string, a: number): string {
  const [r, g, b] = rgb(hex);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}
export function mix(a: string, b: string, u: number): string {
  const A = rgb(a);
  const B = rgb(b);
  const k = Math.max(0, Math.min(1, u));
  const h = (i: number) => Math.round(A[i] + (B[i] - A[i]) * k).toString(16).padStart(2, '0');
  return `#${h(0)}${h(1)}${h(2)}`.toUpperCase();
}
/** Relative luminance 0..1. */
export function luma(hex: string): number {
  const [r, g, b] = rgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

// ---- settings helpers ------------------------------------------------------------------------------------

export interface NumSpec {
  min: number;
  max: number;
  step: number;
}

/** Normalises a saved settings map against defaults + slider ranges (unknown / broken values -> default). */
export function normaliseSettings<T extends object>(raw: unknown, defaults: T, spec: Record<string, NumSpec>, enums: Record<string, readonly string[]>, extra?: (r: Record<string, unknown>, out: Record<string, unknown>) => void): T {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, d] of Object.entries(defaults)) {
    const v = r[k];
    if (k in spec) {
      const sp = spec[k];
      out[k] = typeof v === 'number' && Number.isFinite(v) ? Math.min(sp.max, Math.max(sp.min, v)) : d;
    } else if (k in enums) {
      out[k] = typeof v === 'string' && enums[k].includes(v) ? v : d;
    } else if (typeof d === 'boolean') out[k] = typeof v === 'boolean' ? v : d;
    else if (typeof d === 'number') out[k] = typeof v === 'number' && Number.isFinite(v) ? v : d;
    else if (typeof d === 'string') {
      if (isHex(d)) out[k] = isHex(v) ? v.toUpperCase() : d;
      else out[k] = typeof v === 'string' ? v.slice(0, 80) : d;
    } else out[k] = d;
  }
  extra?.(r, out);
  return out as T;
}

export interface TypoPalette {
  id: string;
  label: string;
  bg: string;
  /** Second background colour (glow centre / gradient), text, accent. */
  bg2: string;
  text: string;
  accent: string;
  accent2: string;
}

/** A face option of a typography edit style. */
export interface TypoFace {
  id: string;
  label: string;
  family: string;
  weight: number;
  load: string;
}

/** The family / weight for a face id ('custom:<family>' = an uploaded font). */
export function typoFace(faces: readonly TypoFace[], id: string, fallback: string): { family: string; weight: number } {
  if (id.startsWith('custom:')) return { family: `"${id.slice(7).replace(/"/g, '')}", ${fallback}`, weight: 400 };
  const f = faces.find((x) => x.id === id) ?? faces[0];
  return { family: f.family, weight: f.weight };
}

/** Font loads for a face id (an uploaded face included). */
export function typoFaceLoads(faces: readonly TypoFace[], id: string): string[] {
  const f = faces.find((x) => x.id === id);
  if (f) return [f.load];
  if (id.startsWith('custom:')) return [`400 64px "${id.slice(7).replace(/"/g, '')}"`];
  return [faces[0].load];
}

/** Black fade in at the clip start and out at its end (alpha of black over the frame). */
export function clipFadeAlpha(t: number, duration: number, inSec: number, outSec: number): number {
  let a = 0;
  if (inSec > 0) a = Math.max(a, 1 - smooth(t / inSec));
  if (outSec > 0 && duration > 0) a = Math.max(a, smooth((t - (duration - outSec)) / outSec));
  return a;
}

/** A small handle at a corner / bottom centre. */
export function drawHandle(ctx: DrawCtx, W: number, H: number, text: string, o: { pos: 'bottom' | 'bottomLeft' | 'bottomRight'; size: number; opacity: number; color: string; family: string; weight?: number; tracking?: number }): void {
  if (!text || o.opacity <= 0) return;
  const u = Math.min(W, H) / 720;
  const px = 15 * u * (o.size / 100);
  ctx.save();
  ctx.globalAlpha *= o.opacity / 100;
  ctx.fillStyle = o.color;
  ctx.font = `${o.weight ?? 400} ${px.toFixed(1)}px ${o.family}`;
  const c = ctx as DrawCtx & { letterSpacing?: string };
  if (o.tracking && typeof c.letterSpacing === 'string') c.letterSpacing = `${(o.tracking * px).toFixed(1)}px`;
  ctx.textBaseline = 'alphabetic';
  const m = 16 * u;
  if (o.pos === 'bottom') {
    ctx.textAlign = 'center';
    ctx.fillText(text, W / 2, H - m);
  } else if (o.pos === 'bottomLeft') {
    ctx.textAlign = 'left';
    ctx.fillText(text, m, H - m);
  } else {
    ctx.textAlign = 'right';
    ctx.fillText(text, W - m, H - m);
  }
  if (typeof c.letterSpacing === 'string') c.letterSpacing = '0px';
  ctx.restore();
}

// ---- letters -----------------------------------------------------------------------------------------

export interface Glyph {
  ch: string;
  /** Centre of the letter, em units from the left end of the text. */
  cx: number;
  /** Advance, em. */
  adv: number;
  /** Index among the letters (spaces skipped). */
  li: number;
}

const glyphCache = new Map<string, { glyphs: Glyph[]; adv: number }>();
/**
 * Letter positions of a text (em units, kerning of each prefix kept), measured once with `measure`
 * (advance of a string at em 1). Spaces take room but get no glyph.
 */
export function glyphLayout(text: string, key: string, measure: (s: string) => number, tracking = 0, cache = true): { glyphs: Glyph[]; adv: number } {
  const k = key + '\u0001' + tracking + '\u0001' + text;
  const hit = glyphCache.get(k);
  if (hit) return hit;
  const chars = Array.from(text);
  const glyphs: Glyph[] = [];
  let prefix = '';
  let li = 0;
  for (let i = 0; i < chars.length; i++) {
    const x0 = measure(prefix) + tracking * i;
    prefix += chars[i];
    const a = measure(chars[i]);
    if (chars[i].trim()) glyphs.push({ ch: chars[i], cx: x0 + a / 2, adv: a, li: li++ });
  }
  const adv = measure(text) + tracking * Math.max(0, chars.length - 1);
  const out = { glyphs, adv };
  if (!cache) return out;
  if (glyphCache.size > 3000) glyphCache.clear();
  glyphCache.set(k, out);
  return out;
}
