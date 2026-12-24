/**
 * "Raindrops v1" (shown as "Raindrops on glass" before versions existed): a post effect laid over
 * the finished frame of EVERY video style. This file also holds the settings of every version
 * (v1 / v2 / v3, one nested `style.raindrops` key); v2 and v3 live in ./rain/.
 *
 * Credit: the look and the techniques (grid-placed drops with a stick-then-slide sawtooth, two drop
 * layers with the second at 1.85x scale, static condensation drops, refraction from finite-difference
 * normals, blur that is sharp through the drops and stronger on the fogged glass, clearer trails,
 * a lightning flash) follow BigWings' "Heartfelt" Shadertoy (https://www.shadertoy.com/view/ltffzl,
 * CC BY-NC-SA 3.0) and jeantimex/raindrop (https://github.com/jeantimex/raindrop, a WebGPU port).
 * This is an independent implementation written for Cadence (canvas / WebGL2, y-down, seeded and
 * deterministic in time, drop size / stick / trail clarity / condensation / fog / auto-wipe
 * settings); no code is copied from either. The hashes are "hash without sine" by Dave Hoskins
 * (MIT).
 *
 * The frame is a pure function of time: every drop, flash and wipe is computed from the time and
 * the seed, never from Math.random, so the preview and the export match frame for frame.
 *
 * Two renderers share the same maths (`raindropField`, `lightningFlash`, `wipeFactor`):
 *  - WebGL2 (raindropsGl.ts): field pass at full or half resolution, then a full-resolution
 *    composite that samples a mip-mapped copy of the frame (sharp through drops, blurred elsewhere).
 *  - Canvas 2D / CPU (below): the same field at a lower resolution, two blur levels made by
 *    down / up scaling, composited per pixel. Used when WebGL2 is unavailable (and in node harnesses).
 */
import type { LyricStyleConfig, RaindropSettings, RaindropQuality, RaindropVersion, RaindropLyricsSharp, RaindropGlass } from '../types/studio';
import { scratchCanvas } from './scratchCanvas';
import { renderRaindropsGl } from './raindropsGl';

export type { RaindropSettings, RaindropQuality, RaindropVersion, RaindropLyricsSharp, RaindropGlass };

/** Off by default, so no style's reference look changes. */
export const RAINDROP_DEFAULTS: RaindropSettings = {
  enabled: false,
  amount: 70,
  speed: 100,
  stick: 60,
  size: 100,
  refraction: 100,
  rim: 40,
  specular: 50,
  blurMin: 0,
  blurMax: 25,
  trailClarity: 100,
  condensation: 60,
  lightning: 0,
  lightningRate: 40,
  fog: 12,
  tint: '#C9D6E3',
  quality: 'half',
  seed: 1,
  autoWipe: false,
  wipeEvery: 8,
  wipeFade: 4,
  // v1 stays the default version, so every video saved before v2 / v3 existed looks the same
  version: 'v1',
  lyricsSharp: 'auto',
  // water drops on clear glass (Dec 2026): each drop is a little lens over the finished frame
  // (lyrics, watermark and video included); over a flat colour there is nothing to bend, so a
  // drop all but disappears there, and it shows wherever it sits over text or detail
  glass: 'clear',
  magnify: 100,
  rimDark: 45,
  highlight: 60,
  dropShadow: 35,
  flatVisible: 10,
  v2Amount: 55,
  v2Size: 100,
  v2Speed: 100,
  v2Blur: 45,
  v2Refraction: 100,
  v2Drizzle: 50,
  v2Mood: 35,
  v3Amount: 50,
  v3Size: 100,
  v3Speed: 100,
  v3Blur: 60,
  v3Refraction: 100,
  v3Mist: 100,
  v3Droplets: 50,
};

/** Every version, in the order the picker shows them. */
export const RAINDROP_VERSIONS: Array<[RaindropVersion, string]> = [
  ['v1', 'Raindrops v1'],
  ['v2', 'Raindrops v2'],
  ['v3', 'Raindrops v3'],
];

export const RAINDROP_VERSION_HINTS: Record<RaindropVersion, string> = {
  v1: 'Shader rain on a misted window: drops slide and stick, condensation, lightning, wiper.',
  v2: 'Big round drops that act like little lenses, run down with trails, over a fine drizzle.',
  v3: 'raindrop-fx: small drops that merge and run, misted glass the drops wipe clean.',
};

export interface RaindropSlider {
  key: keyof RaindropSettings;
  label: string;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  digits?: number;
  hint?: string;
}

/** Every slider (ranges shared by the Style-tab section and the effects registry). */
export const RAINDROP_SLIDERS: RaindropSlider[] = [
  { key: 'amount', label: 'Rain amount', min: 0, max: 100, unit: '%' },
  { key: 'speed', label: 'Drop speed', min: 0, max: 300, unit: '%', step: 5 },
  { key: 'stick', label: 'Stop / stick chance', min: 0, max: 100, unit: '%', hint: 'How many drops stick, then slide.' },
  { key: 'size', label: 'Drop size', min: 40, max: 250, unit: '%', step: 5 },
  { key: 'refraction', label: 'Refraction', min: 0, max: 300, unit: '%', step: 5 },
  { key: 'rim', label: 'Rim light', min: 0, max: 100, unit: '%' },
  { key: 'specular', label: 'Specular', min: 0, max: 100, unit: '%' },
  { key: 'blurMin', label: 'Blur through drops', min: 0, max: 100 },
  { key: 'blurMax', label: 'Blur on the glass', min: 0, max: 100 },
  { key: 'trailClarity', label: 'Trail clarity', min: 0, max: 100, unit: '%', hint: 'How clear the streaks behind the drops are.' },
  { key: 'condensation', label: 'Condensation', min: 0, max: 100, unit: '%', hint: 'Small still drops on the glass.' },
  { key: 'lightning', label: 'Lightning', min: 0, max: 100, unit: '%' },
  { key: 'lightningRate', label: 'Lightning frequency', min: 0, max: 100, unit: '%' },
  { key: 'fog', label: 'Fog', min: 0, max: 100, unit: '%' },
  { key: 'seed', label: 'Seed', min: 0, max: 999 },
  { key: 'wipeEvery', label: 'Wipe every', min: 2, max: 30, unit: ' s', step: 0.5, digits: 1 },
  { key: 'wipeFade', label: 'Drops come back in', min: 0.5, max: 20, unit: ' s', step: 0.5, digits: 1 },
];

/** Water look sliders (every version). */
export const RAINDROP_WATER_SLIDERS: RaindropSlider[] = [
  { key: 'magnify', label: 'Lens (magnify / flip)', min: 0, max: 300, unit: '%', step: 5, hint: 'How strongly a drop magnifies and flips what is behind it.' },
  { key: 'rimDark', label: 'Dark rim', min: 0, max: 100, unit: '%' },
  { key: 'highlight', label: 'Highlight', min: 0, max: 100, unit: '%' },
  { key: 'dropShadow', label: 'Drop shadow', min: 0, max: 100, unit: '%' },
  { key: 'flatVisible', label: 'Visible on flat colour', min: 0, max: 100, unit: '%', hint: 'Over a plain colour a real drop has nothing to bend: 0 = invisible there, 100 = always fully shaded.' },
];

/** Raindrops v2 sliders. */
export const RAINDROP_V2_SLIDERS: RaindropSlider[] = [
  { key: 'v2Amount', label: 'Rain amount', min: 0, max: 100, unit: '%' },
  { key: 'v2Size', label: 'Drop size', min: 40, max: 250, unit: '%', step: 5 },
  { key: 'v2Speed', label: 'Speed', min: 10, max: 300, unit: '%', step: 5 },
  { key: 'v2Blur', label: 'Background blur', min: 0, max: 100 },
  { key: 'v2Refraction', label: 'Refraction', min: 0, max: 300, unit: '%', step: 5 },
  { key: 'v2Drizzle', label: 'Drizzle', min: 0, max: 100, unit: '%', hint: 'Fine still droplets the drops wipe away.' },
  { key: 'v2Mood', label: 'Rainy colour', min: 0, max: 100, unit: '%', hint: 'Cool, slightly grey grade of the background.' },
];

/** Raindrops v3 sliders. */
export const RAINDROP_V3_SLIDERS: RaindropSlider[] = [
  { key: 'v3Amount', label: 'Rain amount', min: 0, max: 100, unit: '%' },
  { key: 'v3Size', label: 'Drop size', min: 40, max: 250, unit: '%', step: 5 },
  { key: 'v3Speed', label: 'Speed', min: 10, max: 300, unit: '%', step: 5 },
  { key: 'v3Blur', label: 'Background blur', min: 0, max: 100 },
  { key: 'v3Refraction', label: 'Refraction', min: 0, max: 300, unit: '%', step: 5 },
  { key: 'v3Mist', label: 'Mist', min: 0, max: 100, unit: '%', hint: 'The glass mists up again behind the drops.' },
  { key: 'v3Droplets', label: 'Droplets', min: 0, max: 100, unit: '%', hint: 'Tiny droplets the drops wipe away.' },
];

const num = (v: unknown, d: number, lo: number, hi: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.max(lo, Math.min(hi, n));
};

/** The full (filled-in, clamped) settings from `style.raindrops`. */
export function raindropSettings(style: Pick<LyricStyleConfig, 'raindrops'> | undefined | null): RaindropSettings {
  const r = (style?.raindrops ?? {}) as Partial<RaindropSettings>;
  const D = RAINDROP_DEFAULTS;
  const out: RaindropSettings = { ...D };
  out.enabled = r.enabled === true;
  for (const s of [...RAINDROP_SLIDERS, ...RAINDROP_WATER_SLIDERS, ...RAINDROP_V2_SLIDERS, ...RAINDROP_V3_SLIDERS]) {
    (out as unknown as Record<string, number>)[s.key] = num(r[s.key], D[s.key] as number, s.min, s.max);
  }
  // saves from before versions existed have no `version`: they are v1 (the look they were made with)
  out.version = r.version === 'v2' || r.version === 'v3' ? r.version : 'v1';
  out.lyricsSharp = r.lyricsSharp === 'on' || r.lyricsSharp === 'off' ? r.lyricsSharp : 'auto';
  out.glass = r.glass === 'misted' ? 'misted' : 'clear';
  out.tint = typeof r.tint === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.tint) ? r.tint : D.tint;
  out.quality = r.quality === 'full' ? 'full' : 'half';
  out.autoWipe = r.autoWipe === true;
  out.seed = Math.round(out.seed);
  return out;
}

export function isRaindropsActive(s: RaindropSettings): boolean {
  return s.enabled;
}

/** Whether the lyrics are kept out of the rain entirely (only 'on': by default the drops bend them). */
export function keepsLyricsSharp(s: Pick<RaindropSettings, 'version' | 'lyricsSharp'>): boolean {
  return s.lyricsSharp === 'on';
}

/**
 * How the lyrics meet the rain: 'full' = kept out of it, 'outside' = sharp on the misted glass but
 * bent inside the drops (misted glass with 'auto'), 'none' = part of the picture like everything else.
 */
export function lyricProtection(s: Pick<RaindropSettings, 'lyricsSharp' | 'glass'>): 'full' | 'outside' | 'none' {
  if (s.lyricsSharp === 'on') return 'full';
  if (s.lyricsSharp === 'auto' && s.glass === 'misted') return 'outside';
  return 'none';
}

/** Water look uniforms shared by every version (0..1 / 0..3). */
export function waterLook(s: RaindropSettings) {
  return {
    clear: s.glass !== 'misted',
    magnify: s.magnify / 100,
    rimDark: s.rimDark / 100,
    highlight: s.highlight / 100,
    shadow: s.dropShadow / 100,
    flat: s.flatVisible / 100,
  };
}

/** Display name of the active version ("Raindrops v1"). */
export function raindropVersionLabel(v: RaindropVersion): string {
  return (RAINDROP_VERSIONS.find((x) => x[0] === v) ?? RAINDROP_VERSIONS[0])[1];
}

// ---- shared maths (mirrored line for line in raindropsGl.ts) ------------------------------------

const fract = (x: number) => x - Math.floor(x);
/** Smoothstep that also works with edge0 > edge1 (GLSL's is undefined there). */
export function sstep(a: number, b: number, x: number): number {
  let t = (x - a) / (b - a);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}
/** Rises 0 -> 1 over [0, b], falls back to 0 over [b, 1]. */
const saw = (b: number, t: number) => sstep(0, b, t) * sstep(1, b, t);

function h1(p: number): number {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}
const H3 = [0, 0, 0];
function h3(p: number): number[] {
  let x = fract(p * 0.1031);
  let y = fract(p * 0.103);
  let z = fract(p * 0.0973);
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  x += d;
  y += d;
  z += d;
  H3[0] = fract((x + y) * z);
  H3[1] = fract((x + z) * y);
  H3[2] = fract((y + z) * x);
  return H3;
}

const LAYER = [0, 0];
/** One layer of sliding drops with their trails at uv (y down). [drop mask, trail mask]. */
function dropLayer(ux: number, uy: number, t: number, stickP: number, seed: number): number[] {
  const x = ux;
  let y = uy - t * 0.75;
  const col = Math.floor(x * 12);
  y += h1(col * 3.17 + seed * 1.31 + 7);
  const row = Math.floor(y * 2);
  const rowM = row - 97 * Math.floor(row / 97);
  const n = h3(col * 3.71 + rowM * 17.3 + seed * 0.37 + 11);
  const nx = n[0];
  const ny = n[1];
  const nz = n[2];
  const stx = x * 12 - col - 0.5;
  const sty = y * 2 - row;
  const x0 = nx - 0.5;
  const wy = uy * 20;
  const wig = Math.sin(wy + Math.sin(wy));
  const dx = (x0 + wig * (0.5 - Math.abs(x0)) * (nz - 0.5)) * 0.7;
  let dy: number;
  if (ny < stickP) {
    const b = 0.6 + 0.25 * fract(nz * 7.3);
    dy = 0.5 - (saw(b, fract(t + nz)) - 0.5) * 0.9;
  } else dy = 0.5 + (nz - 0.5) * 0.3;
  const ex = stx - dx;
  const ey = (sty - dy) * 6;
  const drop = sstep(0.4, 0, Math.sqrt(ex * ex + ey * ey));
  const r = Math.sqrt(sstep(0, dy, sty));
  const front = sstep(0.02, -0.02, sty - dy);
  const cd = Math.abs(ex);
  const trail = sstep(0.23 * r + 1e-4, 0.15 * r * r, cd) * front * r * r;
  const ry = uy * 10;
  const rowD = Math.floor(ry);
  const present = h1(rowD * 1.71 + col * 3.13 + seed * 0.53 + 3) > 0.35 ? 1 : 0;
  const fy = (ry - rowD - 0.5) * 1.2;
  const droplet = sstep(0.3, 0, Math.sqrt(ex * ex + fy * fy)) * present * r * front;
  LAYER[0] = drop + droplet;
  LAYER[1] = trail;
  return LAYER;
}

/** Still condensation drops that slowly appear and fade. */
function staticDrops(ux: number, uy: number, t: number, seed: number): number {
  const sx = ux * 40;
  const sy = uy * 40;
  const ix = Math.floor(sx);
  const iy = Math.floor(sy);
  const n = h3(ix * 7.37 + iy * 41.13 + seed * 0.29 + 101);
  const px = sx - ix - 0.5 - (n[0] - 0.5) * 0.7;
  const py = sy - iy - 0.5 - (n[1] - 0.5) * 0.7;
  const fade = saw(0.025, fract(t + n[2]));
  return sstep(0.3, 0, Math.sqrt(px * px + py * py)) * fract(n[2] * 10) * fade;
}

export interface FieldParams {
  /** Animation time: seconds * 0.2 * speed. */
  t: number;
  stickP: number;
  seed: number;
  l0: number;
  l1: number;
  l2: number;
}

export function fieldParams(s: RaindropSettings, timeSec: number): FieldParams {
  const a = s.amount / 100;
  return {
    t: timeSec * 0.2 * (s.speed / 100),
    stickP: s.stick / 100,
    seed: s.seed,
    l0: sstep(-0.5, 1, a) * 2 * (s.condensation / 100),
    l1: sstep(0.25, 0.75, a),
    l2: sstep(0, 0.5, a),
  };
}

const FIELD = [0, 0];
/** Drops (0..1, lens height) and trail (0..1) at uv. */
export function raindropField(ux: number, uy: number, p: FieldParams): number[] {
  const s = p.l0 > 0 ? staticDrops(ux, uy, p.t, p.seed) * p.l0 : 0;
  let m1 = 0;
  let t1 = 0;
  if (p.l1 > 0) {
    const a = dropLayer(ux, uy, p.t, p.stickP, p.seed);
    m1 = a[0] * p.l1;
    t1 = a[1] * p.l1;
  }
  let m2 = 0;
  let t2 = 0;
  if (p.l2 > 0) {
    const b = dropLayer(ux * 1.85, uy * 1.85, p.t, p.stickP, p.seed + 5);
    m2 = b[0] * p.l2;
    t2 = b[1] * p.l2;
  }
  FIELD[0] = sstep(0.3, 1, s + m1 + m2);
  FIELD[1] = Math.max(t1, t2);
  return FIELD;
}

/** uv units per output pixel: uv = (px - centre) * uvPerPx. Height-independent (geometric mean). */
export function uvPerPx(width: number, height: number, size: number): number {
  return (0.75 * 100) / Math.max(1, size) / Math.sqrt(Math.max(1, width * height));
}

/** Lightning brightness (0 .. ~1.4) at a time: seeded strikes, `rate` 0..1 sets how often. */
export function lightningFlash(timeSec: number, rate: number, seed: number): number {
  const P = 24 - 20 * rate;
  const k = Math.floor(timeSec / P);
  let f = 0;
  for (let j = k - 1; j <= k; j++) {
    const n = h3(fract(j * 0.0137) * 977 + seed * 0.71 + 5);
    if (n[0] > 0.25 + 0.7 * rate) continue;
    const s0 = j * P + n[1] * Math.max(0.5, P - 1.5);
    const l = timeSec - s0;
    if (l < 0 || l > 1.5) continue;
    let v = Math.exp(-l * 7);
    if (n[2] > 0.4 && l > 0.22) v += 0.75 * Math.exp(-(l - 0.22) * 9);
    f = Math.max(f, v * (0.78 + 0.22 * Math.sin(l * 90)));
  }
  return f;
}

/**
 * Auto-wipe: an arc wiper pivoting under the bottom centre sweeps left to right every `every`
 * seconds (first sweep at t = every). 0 = just wiped (clear glass), 1 = drops fully back.
 */
export function wipeFactor(px: number, py: number, width: number, height: number, timeSec: number, every: number, fade: number): number {
  const sweep = Math.min(1.2, every * 0.5);
  const ang = Math.atan2(px - width * 0.5, height * 1.05 - py); // 0 = straight up, + = right
  const a = ang / 1.4; // -1 .. 1 across the arc (about +-80 degrees)
  if (a < -1 || a > 1) return 1;
  const k = Math.floor((timeSec - sweep * (a + 1) * 0.5) / every);
  if (k < 1) return 1;
  const pass = k * every + sweep * (a + 1) * 0.5;
  return sstep(0, fade, timeSec - pass);
}

const hexRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/** Blur settings (0..100) as mip levels at this frame size (100 = 7 levels at 1080p). */
export function blurLods(s: RaindropSettings, width: number, height: number): [number, number] {
  const res = Math.log2(Math.max(64, Math.min(width, height)) / 1080);
  const lo = s.blurMin > 0 ? Math.max(0, (s.blurMin / 100) * 7 + res) : 0;
  const hi = s.blurMax > 0 ? Math.max(0, (s.blurMax / 100) * 7 + res) : 0;
  return [lo, Math.max(lo, hi)];
}

/** Everything both renderers need for one frame. */
export interface RainFrame {
  width: number;
  height: number;
  timeSec: number;
  s: RaindropSettings;
  fp: FieldParams;
  uvPerPx: number;
  pxPerUv: number;
  lodLo: number;
  lodHi: number;
  flash: number;
  tint: [number, number, number];
}

export function rainFrame(s: RaindropSettings, width: number, height: number, timeSec: number): RainFrame {
  const u = uvPerPx(width, height, s.size);
  // clear glass: the picture stays sharp; only the drops bend it
  const [lo, hi] = s.glass === 'misted' ? blurLods(s, width, height) : [0, 0];
  return {
    width,
    height,
    timeSec,
    s,
    fp: fieldParams(s, timeSec),
    uvPerPx: u,
    pxPerUv: 1 / u,
    lodLo: lo,
    lodHi: hi,
    flash: s.lightning > 0 ? lightningFlash(timeSec, s.lightningRate / 100, s.seed) * (s.lightning / 100) : 0,
    tint: hexRgb(s.tint),
  };
}

// ---- entry point ---------------------------------------------------------------------------------

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

let forceCpu = false;
/** Tests / harnesses: skip WebGL2. */
export function setRaindropsCpuOnly(v: boolean): void {
  forceCpu = v;
}

/**
 * Lays raindrops-on-glass over the frame already drawn in ctx (0,0,width,height). Deterministic in
 * timeSec. Returns which renderer ran.
 */
export function applyRaindrops(ctx: Ctx2D, width: number, height: number, timeSec: number, s: RaindropSettings, cpuOnly = false): 'gpu' | 'cpu' | 'none' {
  if (!s.enabled || width < 8 || height < 8) return 'none';
  const W = Math.round(width);
  const H = Math.round(height);
  const f = rainFrame(s, W, H, Math.max(0, timeSec));
  const src = (ctx as { canvas?: unknown }).canvas as HTMLCanvasElement | OffscreenCanvas | undefined;
  if (!forceCpu && !cpuOnly && src && src.width === W && src.height === H) {
    const out = renderRaindropsGl(src, f);
    if (out) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'copy';
      ctx.filter = 'none';
      ctx.drawImage(out as CanvasImageSource, 0, 0, W, H);
      ctx.restore();
      return 'gpu';
    }
  }
  return renderRaindropsCpu(ctx, f) ? 'cpu' : 'none';
}

// ---- CPU renderer --------------------------------------------------------------------------------

/** A blurred copy of `img` at a mip level (downscale by 2^lod with smoothing, then back up). */
function blurredCopy(img: ImageData, W: number, H: number, lod: number, key: string): Uint8ClampedArray | null {
  if (lod <= 0.05) return img.data;
  const src = scratchCanvas('rd-src', W, H);
  if (!src) return null;
  src.ctx.putImageData(img, 0, 0);
  // two halving steps per level keep it soft (one big jump looks blocky)
  let cur: { canvas: CanvasImageSource; w: number; h: number } = { canvas: src.canvas as CanvasImageSource, w: W, h: H };
  const target = Math.pow(2, lod);
  let scale = 1;
  let i = 0;
  while (scale < target) {
    scale = Math.min(target, scale * 2);
    const w = Math.max(2, Math.round(W / scale));
    const h = Math.max(2, Math.round(H / scale));
    const d = scratchCanvas(`${key}-d${i++}`, w, h);
    if (!d) return null;
    d.ctx.imageSmoothingEnabled = true;
    (d.ctx as CanvasRenderingContext2D).imageSmoothingQuality = 'high';
    d.ctx.clearRect(0, 0, w, h);
    d.ctx.drawImage(cur.canvas, 0, 0, cur.w, cur.h, 0, 0, w, h);
    cur = { canvas: d.canvas as CanvasImageSource, w, h };
  }
  // back up in steps too (bilinear upsampling in one jump shows the low-res grid)
  while (cur.w * 2 < W) {
    const w = cur.w * 2;
    const h = cur.h * 2;
    const u = scratchCanvas(`${key}-u${i++}`, w, h);
    if (!u) return null;
    u.ctx.imageSmoothingEnabled = true;
    (u.ctx as CanvasRenderingContext2D).imageSmoothingQuality = 'high';
    u.ctx.drawImage(cur.canvas, 0, 0, cur.w, cur.h, 0, 0, w, h);
    cur = { canvas: u.canvas as CanvasImageSource, w, h };
  }
  const up = scratchCanvas(`${key}-up`, W, H);
  if (!up) return null;
  up.ctx.imageSmoothingEnabled = true;
  (up.ctx as CanvasRenderingContext2D).imageSmoothingQuality = 'high';
  up.ctx.drawImage(cur.canvas, 0, 0, cur.w, cur.h, 0, 0, W, H);
  return up.ctx.getImageData(0, 0, W, H).data;
}

function renderRaindropsCpu(ctx: Ctx2D, f: RainFrame): boolean {
  const { width: W, height: H, s } = f;
  let img: ImageData;
  try {
    img = ctx.getImageData(0, 0, W, H);
  } catch {
    return false;
  }
  const base = img.data;
  const lo = blurredCopy(img, W, H, f.lodLo, 'rd-lo');
  const hi = f.lodHi - f.lodLo > 0.05 ? blurredCopy(img, W, H, f.lodHi, 'rd-hi') : lo;
  if (!lo || !hi) return false;
  const loData = lo === base ? new Uint8ClampedArray(base) : lo;
  const hiData = hi === base ? loData : hi;

  // field (lens height + trail) at a lower resolution
  const fs = fieldScale(s.quality, W, H, false);
  const fw = Math.max(8, Math.round(W * fs));
  const fh = Math.max(8, Math.round(H * fs));
  const sx = W / fw;
  const sy = H / fh;
  const C = new Float32Array(fw * fh);
  const T = new Float32Array(fw * fh);
  const u = f.uvPerPx;
  for (let j = 0; j < fh; j++) {
    const uy = ((j + 0.5) * sy - H * 0.5) * u;
    for (let i = 0; i < fw; i++) {
      const r = raindropField(((i + 0.5) * sx - W * 0.5) * u, uy, f.fp);
      C[j * fw + i] = r[0];
      T[j * fw + i] = r[1];
    }
  }

  const GX = new Float32Array(fw * fh);
  const GY = new Float32Array(fw * fh);
  for (let j = 0; j < fh; j++) {
    const jm = j > 0 ? j - 1 : j;
    const jp = j < fh - 1 ? j + 1 : j;
    for (let i = 0; i < fw; i++) {
      const im = i > 0 ? i - 1 : i;
      const ip = i < fw - 1 ? i + 1 : i;
      GX[j * fw + i] = (C[j * fw + ip] - C[j * fw + im]) / ((ip - im) * sx);
      GY[j * fw + i] = (C[jp * fw + i] - C[jm * fw + i]) / ((jp - jm) * sy);
    }
  }

  const cu = compositeUniforms(f);
  const refr = cu.refr * cu.magnify;
  const lensMax = cu.lensMax;
  const rim = cu.rim;
  const spec = cu.spec;
  const clarity = cu.clarity;
  const fog = cu.fog;
  const rimD = cu.rimDark;
  const hiK = cu.highlight;
  const shadowK = cu.shadow;
  const flatK = cu.flat;
  // how much a drop shows: flatK over a flat colour, 1 where it bends detail (mirrors lensVis in the shader)
  const visOf = (dr: number, dg: number, db: number) => flatK + (1 - flatK) * sstep(0.025, 0.16, Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)));
  const shOff = Math.max(sx, sy) * 2.5;
  const [tr, tg, tb] = f.tint;
  const lodLo = f.lodLo;
  const lodHi = f.lodHi;
  const span = lodHi - lodLo;
  const flash = f.flash;
  const wipe = s.autoWipe;
  // light from the upper left, in front of the glass
  const L = [-0.42, -0.52, 1];
  const lLen = Math.hypot(L[0], L[1], L[2]);
  const Hx = L[0] / lLen;
  const Hy = L[1] / lLen;
  const Hz = L[2] / lLen + 1;
  const hLen = Math.hypot(Hx, Hy, Hz);
  const hx = Hx / hLen;
  const hy = Hy / hLen;
  const hz = Hz / hLen;
  const out = img.data;
  const W1 = W - 1;
  const H1 = H - 1;
  for (let y = 0; y < H; y++) {
    const fy = (y + 0.5) / sy - 0.5;
    const j0 = Math.max(0, Math.min(fh - 1, Math.floor(fy)));
    const j1 = Math.min(fh - 1, j0 + 1);
    const wy = Math.max(0, Math.min(1, fy - j0));
    for (let x = 0; x < W; x++) {
      const fx = (x + 0.5) / sx - 0.5;
      const i0 = Math.max(0, Math.min(fw - 1, Math.floor(fx)));
      const i1 = Math.min(fw - 1, i0 + 1);
      const wx = Math.max(0, Math.min(1, fx - i0));
      const a00 = j0 * fw + i0;
      const a10 = j0 * fw + i1;
      const a01 = j1 * fw + i0;
      const a11 = j1 * fw + i1;
      let c = (C[a00] * (1 - wx) + C[a10] * wx) * (1 - wy) + (C[a01] * (1 - wx) + C[a11] * wx) * wy;
      let tr0 = (T[a00] * (1 - wx) + T[a10] * wx) * (1 - wy) + (T[a01] * (1 - wx) + T[a11] * wx) * wy;
      const o = (y * W + x) * 4;
      // the drop above-left of this pixel (its soft shadow lands here)
      let above = 0;
      if (shadowK > 0 && c < 0.25) {
        const qx = (x + 0.5 - shOff * 0.35) / sx - 0.5;
        const qy = (y + 0.5 - shOff) / sy - 0.5;
        const qi = Math.max(0, Math.min(fw - 1, Math.round(qx)));
        const qj = Math.max(0, Math.min(fh - 1, Math.round(qy)));
        above = sstep(0.12, 0.6, C[qj * fw + qi]);
      }
      if (c < 0.002 && tr0 < 0.002 && above <= 0 && !wipe && span <= 0.05 && fog <= 0 && flash <= 0) {
        // nothing on the glass here: the (lightly blurred) frame as it is
        out[o] = loData[o];
        out[o + 1] = loData[o + 1];
        out[o + 2] = loData[o + 2];
        out[o + 3] = 255;
        continue;
      }
      // gradient (per output pixel), central differences of the field, interpolated
      let gx = (GX[a00] * (1 - wx) + GX[a10] * wx) * (1 - wy) + (GX[a01] * (1 - wx) + GX[a11] * wx) * wy;
      let gy = (GY[a00] * (1 - wx) + GY[a10] * wx) * (1 - wy) + (GY[a01] * (1 - wx) + GY[a11] * wx) * wy;
      let w = 1;
      if (wipe) {
        w = wipeFactor(x + 0.5, y + 0.5, W, H, f.timeSec, s.wipeEvery, s.wipeFade);
        c *= w;
        tr0 *= w;
        gx *= w;
        gy *= w;
      }
      // blur: sharp through drops, stronger on the fogged glass, clearer along trails
      let focus = lodHi * (1 - tr0 * clarity);
      focus = focus + (lodLo - focus) * sstep(0.1, 0.2, c);
      focus = lodLo + (focus - lodLo) * w;
      const k = span > 0.05 ? Math.max(0, Math.min(1, (focus - lodLo) / span)) : 0;
      // refraction
      let ox = gx * refr;
      let oy = gy * refr;
      // a drop bends by its own size: the offset never reaches past about one drop radius (less for
      // the faint / small drops), so no drop shows text from far across the frame
      {
        const ml = lensMax * (0.25 + 0.75 * c);
        const ol = Math.hypot(ox, oy);
        if (ol > ml) {
          ox *= ml / ol;
          oy *= ml / ol;
        }
      }
      let r: number;
      let g: number;
      let b: number;
      if (c > 0.002) {
        // through a drop: bilinear (the refracted picture is magnified)
        let fxp = x + ox;
        let fyp = y + oy;
        fxp = fxp < 0 ? 0 : fxp > W1 - 0.001 ? W1 - 0.001 : fxp;
        fyp = fyp < 0 ? 0 : fyp > H1 - 0.001 ? H1 - 0.001 : fyp;
        const x0 = fxp | 0;
        const y0 = fyp | 0;
        const ax = fxp - x0;
        const ay = fyp - y0;
        const q00 = (y0 * W + x0) * 4;
        const q10 = q00 + 4;
        const q01 = q00 + W * 4;
        const q11 = q01 + 4;
        const w00 = (1 - ax) * (1 - ay);
        const w10 = ax * (1 - ay);
        const w01 = (1 - ax) * ay;
        const w11 = ax * ay;
        const k1 = 1 - k;
        r = ((loData[q00] * k1 + hiData[q00] * k) * w00 + (loData[q10] * k1 + hiData[q10] * k) * w10 + (loData[q01] * k1 + hiData[q01] * k) * w01 + (loData[q11] * k1 + hiData[q11] * k) * w11) / 255;
        g = ((loData[q00 + 1] * k1 + hiData[q00 + 1] * k) * w00 + (loData[q10 + 1] * k1 + hiData[q10 + 1] * k) * w10 + (loData[q01 + 1] * k1 + hiData[q01 + 1] * k) * w01 + (loData[q11 + 1] * k1 + hiData[q11 + 1] * k) * w11) / 255;
        b = ((loData[q00 + 2] * k1 + hiData[q00 + 2] * k) * w00 + (loData[q10 + 2] * k1 + hiData[q10 + 2] * k) * w10 + (loData[q01 + 2] * k1 + hiData[q01 + 2] * k) * w01 + (loData[q11 + 2] * k1 + hiData[q11 + 2] * k) * w11) / 255;
      } else {
        let sxp = Math.round(x + ox);
        let syp = Math.round(y + oy);
        sxp = sxp < 0 ? 0 : sxp > W1 ? W1 : sxp;
        syp = syp < 0 ? 0 : syp > H1 ? H1 : syp;
        const q = (syp * W + sxp) * 4;
        r = (loData[q] * (1 - k) + hiData[q] * k) / 255;
        g = (loData[q + 1] * (1 - k) + hiData[q + 1] * k) / 255;
        b = (loData[q + 2] * (1 - k) + hiData[q + 2] * k) / 255;
      }
      // the picture straight behind this pixel (no refraction): a drop over a flat colour bends
      // nothing, so it barely shows there
      const d0 = (y * W + x) * 4;
      const br = (loData[d0] * (1 - k) + hiData[d0] * k) / 255;
      const bg = (loData[d0 + 1] * (1 - k) + hiData[d0 + 1] * k) / 255;
      const bb = (loData[d0 + 2] * (1 - k) + hiData[d0 + 2] * k) / 255;
      const vis = visOf(r - br, g - bg, b - bb);
      if (above > 0) {
        const n0 = (Math.min(H1, y + 6) * W + x) * 4;
        const sv = visOf(loData[n0] / 255 - br, loData[n0 + 1] / 255 - bg, loData[n0 + 2] / 255 - bb);
        const m = 1 - shadowK * 0.32 * above * (1 - sstep(0.05, 0.25, c)) * sv * w;
        r *= m;
        g *= m;
        b *= m;
      }
      // fog / tint on the misted glass
      if (fog > 0) {
        const m = fog * k * 0.42;
        r += (tr - r) * m;
        g += (tg - g) * m;
        b += (tb - b) * m;
      }
      // rim light and specular on the drops
      const gux = gx * f.pxPerUv;
      const guy = gy * f.pxPerUv;
      const gl = Math.hypot(gux, guy);
      if (gl > 1e-4 && (rim > 0 || spec > 0 || rimD > 0)) {
        const edge = Math.min(1, gl * 0.02);
        const dxn = -gux / gl;
        const dyn = -guy / gl;
        const lit = dxn * -0.7071 + dyn * -0.7071;
        if (rim > 0) {
          const add = rim * edge * Math.max(0, lit) * 0.35 * vis;
          const shade = 1 - rim * edge * Math.max(0, -lit) * 0.25 * vis;
          r = (r + add) * shade;
          g = (g + add) * shade;
          b = (b + add) * shade;
        }
        if (rimD > 0) {
          const m = 1 - rimD * 0.6 * edge * edge * vis;
          r *= m;
          g *= m;
          b *= m;
        }
        if (spec > 0) {
          const nx = -gux * 0.03;
          const ny = -guy * 0.03;
          const nl = Math.hypot(nx, ny, 1);
          const d = Math.max(0, (nx * hx + ny * hy + hz) / nl);
          const sp = spec * hiK * Math.pow(d, 80) * sstep(0.05, 0.35, c) * 1.6 * (vis + (1 - vis) * 0.25 * flatK);
          r += sp;
          g += sp;
          b += sp;
        }
      }
      if (flash > 0) {
        const m = 1 + flash * 1.6;
        r = r * m * (1 - flash * 0.08);
        g = g * m * (1 - flash * 0.03);
        b = b * m * (1 + flash * 0.12);
      }
      out[o] = r * 255;
      out[o + 1] = g * 255;
      out[o + 2] = b * 255;
      out[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return true;
}

/**
 * Drop-field resolution (fraction of the frame). GPU: full or half. CPU: half or a third. Small
 * frames (editor preview, thumbnails) never go below ~480 px on the short side, so the small
 * condensation drops stay smooth there.
 */
export function fieldScale(q: RaindropQuality, width: number, height: number, gpu: boolean): number {
  const base = gpu ? (q === 'full' ? 1 : 0.5) : q === 'full' ? 0.5 : 0.34;
  return Math.max(base, Math.min(1, 480 / Math.max(1, Math.min(width, height))));
}

/** The constants the GPU composite needs (so both renderers read the same numbers). */
export function compositeUniforms(f: RainFrame) {
  const w = waterLook(f.s);
  return {
    refr: (f.s.refraction / 100) * 0.001 * f.pxPerUv * f.pxPerUv * (w.clear ? V1_LENS : 1),
    // longest refraction offset (px): about a big drop's radius (0.4 / 12 uv) at the Lens setting;
    // misted glass keeps the original unclamped look
    lensMax: w.clear ? V1_DROP_R * f.pxPerUv * Math.max(0.05, w.magnify) * Math.max(0.25, f.s.refraction / 100) : 1e6,
    rim: f.s.rim / 100,
    spec: f.s.specular / 100,
    clarity: f.s.trailClarity / 100,
    // clear glass: no fog on the glass (only the drops change the picture)
    fog: w.clear ? 0 : f.s.fog / 100,
    ...w,
  };
}

/** v1's lens: a drop bends what is behind it this much more than the original misted-glass look. */
export const V1_LENS = 1.6;
/** v1's big sliding drop radius in uv (dropLayer: 0.4 of a 1/12 cell). */
export const V1_DROP_R = 0.4 / 12;

/** Exposed for the WebGL module. */
export const _hashForTests = { h1, h3 };
