/**
 * "Fire" for ourplaylist v2 (2026-12-27): Wensity UI's SVG Fire rebuilt from its published
 * description and props (its source is a paid Pro file, not public): "the artwork is rasterized, its
 * upward facing edges become fuel, and curl noise carries the heat up while uneven cooling tears it
 * into flames, colored on a blackbody ramp with embers and heat shimmer".
 *
 * The source runs a frame-to-frame GPU simulation; here every frame is a pure function of the song
 * time (preview == export, seek-safe): the heat at a point is the hottest fuel found by looking back
 * down the flow (a curl-noise sway that grows with height), cooled by how far it has risen and by
 * noise that rises with the flames. This file holds the pure parts (colours, fuel grid, flame height,
 * embers) and the Canvas 2D stand-in; fireGl.ts is the WebGL2 shader with the same model.
 */
import type { EdgeShape } from './edgeShape';
import { edgeFxColor, edgeFxIsLight, hash01, parseColor, type EdgeFxScreen, type FireSettings } from './op2EdgeFx';
import { newCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';


// ---- colours -----------------------------------------------------------------------------------------

const mixHex = (a: string, b: string, k: number): string => {
  const x = parseColor(a) ?? [0, 0, 0];
  const y = parseColor(b) ?? [255, 255, 255];
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, '0')).join('');
};

/**
 * The three flame stops on a screen: the own stops (Custom), the own stops inverted on the inverted
 * screens (Custom inverted with screen), or a ramp from the screen's background to its text colour
 * (Match invert colours: light flames on the dark screens, dark ones on the light screens).
 * `light` = the flames are darker than the screen (embers paint over instead of adding light).
 */
export function fireColors(s: Pick<FireSettings, 'colors' | 'tip' | 'body' | 'core'>, scr: EdgeFxScreen): { tip: string; body: string; core: string; light: boolean } {
  let tip: string;
  let body: string;
  let core: string;
  if (s.colors === 'match') {
    tip = mixHex(scr.bg, scr.ink, 0.45);
    body = mixHex(scr.bg, scr.ink, 0.75);
    core = scr.ink.startsWith('#') && scr.ink.length === 7 ? scr.ink.toLowerCase() : mixHex(scr.bg, scr.ink, 1);
  } else {
    tip = edgeFxColor(s.colors, s.tip, scr);
    body = edgeFxColor(s.colors, s.body, scr);
    core = edgeFxColor(s.colors, s.core, scr);
  }
  return { tip, body, core, light: edgeFxIsLight(body, scr.bg) };
}

// ---- geometry ----------------------------------------------------------------------------------------

/**
 * Flame height for a piece (CSS px): the source's `rise` is a fraction of its frame, where the logo
 * fills about half the frame; here it is a fraction of twice the element's height (a long line of
 * text: its glyph height; a symbol: its height, at most 60 % of its size, so a big spiky corner
 * symbol does not throw flames a quarter of the frame high), so rise 0.5 = flames about as tall as
 * the element.
 */
export function fireRiseLen(rise: number, logoHeightCss: number, sizeCss: number): number {
  return Math.max(4, rise * 2 * Math.min(Math.max(logoHeightCss, sizeCss * 0.35), sizeCss * 0.6));
}

/** Tongue width (CSS px): the scale of the noise that tears the heat into flames. */
export const fireTongue = (unit: number) => Math.max(3, unit * 7);

const fuelCache = new WeakMap<EdgeShape, Map<string, Float32Array>>();

/**
 * The fuel grid of a traced piece (field px, same size as its field): a thin band at `level` field px
 * out from the outline, full where the outline faces up and `sides` elsewhere, lightly blurred.
 */
export function fireFuel(shape: EdgeShape, level: number, sides: number, step = 0): Float32Array {
  const key = fireFuelKey(level, sides, step);
  let m = fuelCache.get(shape);
  if (!m) {
    m = new Map();
    fuelCache.set(shape, m);
  }
  const hit = m.get(key);
  if (hit) return hit;
  const { field, width: w, height: h } = shape;
  const band = Math.max(2, shape.size * 0.015);
  const out = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const d = field[i] - level;
      if (d < -band * 2 || d > band * 3) continue;
      const e = Math.exp(-(d * d) / (band * band));
      const gx = field[i + 1] - field[i - 1];
      const gy = field[i + w] - field[i - w];
      const len = Math.hypot(gx, gy) || 1;
      const up = -gy / len; // the outward normal points up (screen y grows down)
      const u = Math.min(1, Math.max(0, (up - 0.1) / 0.7));
      out[i] = e * (sides + (1 - sides) * u * u * (3 - 2 * u));
    }
  }
  // one [1 2 1] pass each way
  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 1; x < w - 1; x++) tmp[y * w + x] = (out[y * w + x - 1] + 2 * out[y * w + x] + out[y * w + x + 1]) / 4;
  for (let y = 1; y < h - 1; y++) for (let x = 0; x < w; x++) out[y * w + x] = (tmp[(y - 1) * w + x] + 2 * tmp[y * w + x] + tmp[(y + 1) * w + x]) / 4;
  // smear it up and down over one look-back step (field px), so the heat's samples, a step apart, never
  // fall between the thin fuel band and draw it as stacked stripes
  const r = Math.min(64, Math.floor(step / 2 + 0.5));
  if (r >= 1) {
    const col = new Float32Array(h);
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) col[y] = out[y * w + x];
      for (let y = 0; y < h; y++) {
        let v = 0;
        for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j++) if (col[j] > v) v = col[j];
        out[y * w + x] = v;
      }
    }
  }
  m.set(key, out);
  if (m.size > 6) m.delete(m.keys().next().value as string);
  return out;
}

/** The cache key of a fuel grid (also keys the ember spawn points). */
export const fireFuelKey = (level: number, sides: number, step: number) => `${Math.round(level * 8)}:${Math.round(sides * 100)}:${Math.round(step * 2)}`;

/** Fuel at a field point (bilinear, 0 off the grid). */
export function fuelAt(fuel: Float32Array, w: number, h: number, fx: number, fy: number): number {
  const x = fx - 0.5;
  const y = fy - 0.5;
  if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return 0;
  const x0 = x | 0;
  const y0 = y | 0;
  const tx = x - x0;
  const ty = y - y0;
  const i = y0 * w + x0;
  const a = fuel[i] + (fuel[i + 1] - fuel[i]) * tx;
  const b = fuel[i + w] + (fuel[i + w + 1] - fuel[i + w]) * tx;
  return a + (b - a) * ty;
}

// ---- noise (the same model as the shader) ------------------------------------------------------------

function hash2(x: number, y: number, seed: number): number {
  let px = (x + seed) * 123.34;
  let py = (y + seed) * 456.21;
  px -= Math.floor(px);
  py -= Math.floor(py);
  const d = px * (px + 45.32) + py * (py + 45.32);
  px += d;
  py += d;
  const v = px * py;
  return v - Math.floor(v);
}

export function vnoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function fbm(x: number, y: number, seed: number): number {
  let s = 0;
  let a = 0.5;
  for (let i = 0; i < 4; i++) {
    s += a * vnoise(x, y, seed);
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 9.2;
    a *= 0.5;
  }
  return s;
}

/** The heat model (CSS px coordinates), shared idea with the shader: returns 0..~1. */
export interface FireModel {
  fuel: Float32Array;
  w: number;
  h: number;
  /** Field px -> CSS px: x * k + ox. */
  ox: number;
  oy: number;
  k: number;
  rise: number;
  tongue: number;
  time: number;
  intensity: number;
  distortion: number;
  seed: number;
  steps: number;
}

export function fireHeat(m: FireModel, px: number, py: number): number {
  const S = m.tongue;
  const v = m.rise * 1.15;
  const qx = px / S;
  const qy = (py + m.time * v) / (S * 1.6);
  const n = fbm(qx + 0.3 * fbm(qx * 0.7, qy * 0.7 + m.time * 0.15, m.seed + 3), qy, m.seed);
  const nf = fbm(qx * 2.7 + 11, qy * 2.7 + 5, m.seed);
  const nn = Math.min(1, Math.max(0, (0.7 * n + 0.3 * nf - 0.5) * 2.6 + 0.5));
  const wob = fbm(qx * 0.5 + 3.7, qy * 0.5 - m.time * 0.4, m.seed + 1) - 0.5;
  let heat = 0;
  const jit = hash2(Math.floor(px * 7.1), Math.floor(py * 7.3), 0.5);
  for (let i = 0; i < m.steps; i++) {
    const a = (i + jit) / m.steps;
    const dy = a * m.rise;
    const sway = wob * 1.6 * a * m.rise * 0.45 * (0.4 + m.distortion);
    const sx = px - sway;
    let f = fuelAt(m.fuel, m.w, m.h, (sx - m.ox) / m.k, (py + dy - m.oy) / m.k);
    if (f <= 0.002) continue;
    f *= 0.4 + 0.75 * vnoise(sx / (S * 1.3), m.time * 0.9 + 4, m.seed + 7);
    heat = Math.max(heat, f - a * (0.55 + 1.7 * nn) - a * a * 0.2);
  }
  return heat * m.intensity * 1.12 * (0.9 + 0.2 * vnoise(m.time * 3.1, px / (S * 3), m.seed + 5));
}

// ---- embers -------------------------------------------------------------------------------------------

export interface Ember {
  x: number;
  y: number;
  r: number;
  /** 0..1 brightness and how far through its life (0 new .. 1 gone). */
  a: number;
  life: number;
}

const spawnCache = new WeakMap<EdgeShape, Map<string, Float32Array>>();

/** Points on the burning (upward) edge to spawn embers from, field px. */
function spawnPoints(shape: EdgeShape, fuel: Float32Array, key: string): Float32Array {
  let m = spawnCache.get(shape);
  if (!m) {
    m = new Map();
    spawnCache.set(shape, m);
  }
  const hit = m.get(key);
  if (hit) return hit;
  const pts: number[] = [];
  const { width: w, height: h } = shape;
  const step = Math.max(1, Math.round(shape.size / 120));
  for (let y = 1; y < h - 1; y += step) for (let x = 1; x < w - 1; x += step) if (fuel[y * w + x] > 0.45) pts.push(x + 0.5, y + 0.5);
  const out = new Float32Array(pts);
  m.set(key, out);
  return out;
}

/**
 * Embers alive at `time` (shader time = song time x speed) for one piece, in CSS px: born on fixed,
 * hashed time slots at a rate that grows with the element's size, from points on the burning edge,
 * rising faster than the flames with a sideways drift, fading over their life.
 */
export function fireEmbers(o: { shape: EdgeShape; fuel: Float32Array; fuelKey: string; ox: number; oy: number; k: number; time: number; rise: number; tongue: number; amount: number; intensity: number; distortion: number; salt: number; max?: number }): Ember[] {
  const { shape, k } = o;
  if (o.amount <= 0 || o.intensity <= 0) return [];
  const pts = spawnPoints(shape, o.fuel, o.fuelKey);
  const n = pts.length / 2;
  if (!n) return [];
  const sizeCss = shape.size * k;
  const rate = o.amount * o.intensity * (1.5 + sizeCss / 45); // per second of shader time
  const w = 1 / rate;
  const maxLife = 1.7;
  const out: Ember[] = [];
  const k0 = Math.floor((o.time - maxLife) / w);
  const k1 = Math.floor(o.time / w);
  const unit = sizeCss / 100;
  for (let s = k0; s <= k1; s++) {
    const born = (s + hash01(s, o.salt, 1)) * w;
    const life = 0.7 + hash01(s, o.salt, 2) * 1.0;
    const age = o.time - born;
    if (age < 0 || age >= life) continue;
    const j = Math.min(n - 1, Math.floor(hash01(s, o.salt, 3) * n));
    const h4 = hash01(s, o.salt, 4);
    const h5 = hash01(s, o.salt, 5);
    const x0 = pts[j * 2] * k + o.ox;
    const y0 = pts[j * 2 + 1] * k + o.oy;
    const v = o.rise * (1.2 + h4 * 0.9);
    const x = x0 + Math.sin(age * (2 + h5 * 2) + h4 * 6.28) * o.tongue * 0.3 * (0.4 + o.distortion) + (h5 - 0.5) * age * o.tongue * 1.2;
    const y = y0 - age * v;
    const f = age / life;
    const a = Math.min(1, age / 0.08) * Math.pow(1 - f, 1.3);
    out.push({ x, y, r: (0.45 + h4 * 0.8) * Math.max(0.6, 0.35 + unit * 0.12), a, life: f });
    if (out.length >= (o.max ?? 48)) break;
  }
  return out;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Draws embers (CSS px space set on ctx): a faint halo and a hot core, core -> tip colour over life. */
export function drawEmbers(ctx: Ctx, embers: readonly Ember[], cols: { tip: string; body: string; core: string; light: boolean }, glow: number): void {
  if (!embers.length) return;
  ctx.save();
  ctx.globalCompositeOperation = cols.light ? 'source-over' : 'lighter';
  for (const e of embers) {
    const c = e.life < 0.5 ? mixHex(cols.core, cols.body, e.life * 2) : mixHex(cols.body, cols.tip, (e.life - 0.5) * 2);
    if (glow > 0) {
      ctx.globalAlpha = Math.min(1, e.a * 0.22 * glow);
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r * 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = Math.min(1, e.a);
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---- Canvas 2D stand-in (no WebGL2) -------------------------------------------------------------------

let scratch: { canvas: ScratchCanvas; ctx: ScratchCtx } | null = null;
function scratchCtx(w: number, h: number): { canvas: ScratchCanvas; ctx: ScratchCtx } | null {
  if (!scratch) {
    const c = newCanvas(w, h);
    if (!c) return null;
    const x = (c as HTMLCanvasElement).getContext('2d') as ScratchCtx | null;
    if (!x) return null;
    scratch = { canvas: c, ctx: x };
  }
  if (scratch.canvas.width < w || scratch.canvas.height < h) {
    scratch.canvas.width = Math.max(scratch.canvas.width, w);
    scratch.canvas.height = Math.max(scratch.canvas.height, h);
  }
  return scratch;
}

/**
 * Fire without WebGL2: the same heat model on a coarse grid over the piece's region (at most `cells`
 * cells), coloured on the ramp and drawn scaled up, smoothed. No heat shimmer.
 */
export function drawFire2d(ctx: Ctx, m: FireModel, region: { x0: number; y0: number; x1: number; y1: number }, cols: { tip: string; body: string; core: string }, glow: number, cells: number): void {
  const rw = region.x1 - region.x0;
  const rh = region.y1 - region.y0;
  if (rw <= 1 || rh <= 1) return;
  const c = Math.max(1, Math.sqrt((rw * rh) / Math.max(400, cells)));
  const gw = Math.max(2, Math.ceil(rw / c));
  const gh = Math.max(2, Math.ceil(rh / c));
  const sc = scratchCtx(gw, gh);
  if (!sc) return;
  const tip = parseColor(cols.tip) ?? [216, 52, 15];
  const body = parseColor(cols.body) ?? [255, 122, 28];
  const core = parseColor(cols.core) ?? [255, 231, 168];
  const img = sc.ctx.createImageData(gw, gh);
  const d = img.data;
  const ss = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const h = Math.min(1, fireHeat(m, region.x0 + (x + 0.5) * c, region.y0 + (y + 0.5) * c));
      const alpha = ss(0.06, 0.36, h);
      const bloom = Math.sqrt(h) * 0.25 * glow * m.intensity;
      const k1 = ss(0.12, 0.45, h);
      const k2 = ss(0.62, 0.95, h);
      const i = (y * gw + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const v = tip[ch] + (body[ch] - tip[ch]) * k1;
        d[i + ch] = Math.round(v + (core[ch] - v) * k2);
      }
      d[i + 3] = Math.round(255 * Math.min(1, alpha + bloom * (1 - alpha) * 0.8));
    }
  }
  // clear round it too: a smoothed draw samples a pixel past the source rect (stale fire from another frame)
  sc.ctx.clearRect(0, 0, Math.min(sc.canvas.width, gw + 2), Math.min(sc.canvas.height, gh + 2));
  sc.ctx.putImageData(img, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.drawImage(sc.canvas as CanvasImageSource, 0, 0, gw, gh, region.x0, region.y0, gw * c, gh * c);
  ctx.restore();
}

// ---- heat shimmer (2D, both paths) -------------------------------------------------------------------

let shimmerScratch: { canvas: ScratchCanvas; ctx: ScratchCtx } | null = null;

/**
 * Heat shimmer over the element (the source's distortion over the artwork): the element's box (frame
 * px) is copied and drawn back in thin horizontal strips, each nudged sideways by rising noise, the
 * nudge growing towards the top where the flames are. Read from the frame itself, so it always
 * shimmers what is drawn now. `amp` and `strip` in frame px.
 */
export function fireShimmer(ctx: Ctx, box: { x0: number; y0: number; x1: number; y1: number }, W: number, H: number, amp: number, strip: number, time: number, tongue: number, seed: number): void {
  const x0 = Math.max(0, Math.floor(box.x0));
  const y0 = Math.max(0, Math.floor(box.y0));
  const x1 = Math.min(W, Math.ceil(box.x1));
  const y1 = Math.min(H, Math.ceil(box.y1));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 2 || h < 2 || amp < 0.15) return;
  const src = (ctx as CanvasRenderingContext2D).canvas as unknown as CanvasImageSource | undefined;
  if (!src) return;
  if (!shimmerScratch) {
    const c = newCanvas(w, h);
    const x = c ? ((c as HTMLCanvasElement).getContext('2d') as ScratchCtx | null) : null;
    if (!c || !x) return;
    shimmerScratch = { canvas: c, ctx: x };
  }
  const sc = shimmerScratch;
  if (sc.canvas.width < w || sc.canvas.height < h) {
    sc.canvas.width = Math.max(sc.canvas.width, w);
    sc.canvas.height = Math.max(sc.canvas.height, h);
  }
  try {
    sc.ctx.clearRect(0, 0, w, h);
    sc.ctx.drawImage(src, x0, y0, w, h, 0, 0, w, h);
  } catch {
    return;
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingEnabled = true;
  const st = Math.max(1, Math.round(strip));
  for (let y = 0; y < h; y += st) {
    const hh = Math.min(st, h - y);
    const up = 1 - y / h; // stronger near the top
    const n = fbm((x0 + w / 2) / (tongue * 4), (y0 + y) / tongue + time * 1.6, seed + 11) - 0.5;
    const dx = n * 2 * amp * (0.35 + 0.65 * up);
    if (Math.abs(dx) < 0.05) continue;
    ctx.drawImage(sc.canvas as CanvasImageSource, 0, y, w, hh, x0 + dx, y0 + y, w, hh);
  }
  ctx.restore();
}
