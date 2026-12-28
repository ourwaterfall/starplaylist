/**
 * "Galaxy particles" (every style, off by default): a layered starfield galaxy laid into the frame of
 * every video style, ported from the React Bits "Galaxy" WebGL2 background (the user's pasted
 * Galaxy.jsx, 2026-12-27; React Bits by David Haz, https://reactbits.dev, MIT + Commons Clause). The
 * shader itself is unchanged (src/vendor/reactbits-galaxy/shader.ts); this file holds:
 *
 *  - the settings (one nested `style.galaxy` key, saved per style) with the source's defaults;
 *  - `galaxyFrame`: the source's animation state (time, gloss, depth, rotation angle, intro reveal,
 *    warp boost, mouse) made a pure function of the VIDEO time, so the preview and the export show
 *    the same stars at the same time, at any frame rate and in any frame order. The source integrates
 *    them per animation frame from the wall clock; here the same equations are solved in closed form
 *    (and the intro on a fixed 1/120 s grid). A video has no mouse, so the mouse interaction becomes
 *    time based: auto-centre repulsion, a repel point that orbits the focal point, a slow "sway"
 *    (the mouse-follow parallax), and warp bursts on every lyric line or every N seconds (the click);
 *  - a CPU twin of the fragment shader (no WebGL2, node harnesses), drawn at a small pixel budget;
 *  - `applyGalaxy`: composites the stars into the 2D frame, behind the lyrics (the frame drawn again
 *    without text, stars laid over it, the lyrics put back exactly as drawn: the same text isolation
 *    as "keep lyrics sharp" for the raindrops) or over everything, with a blend mode.
 */
import type {
  GalaxyBackdrop,
  GalaxyBlend,
  GalaxyColorMode,
  GalaxyDirection,
  GalaxyLayer,
  GalaxyQuality,
  GalaxyRepel,
  GalaxySettings,
  GalaxyWarp,
  LyricLine,
  LyricStyleConfig,
} from '../types/studio';
import { GALAXY_INTRO_SECONDS, GALAXY_MAX_COLORS, GALAXY_MAX_LAYERS } from '../vendor/reactbits-galaxy/shader';
import { scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { frameHasText, withoutText } from './rain/textIsolation';
import { renderGalaxyGl, isGalaxyGlAvailable } from './galaxyGl';
import { protectMixGl } from './rain/rainGl';
import { protectMixCpu } from './rain/applyRain';

export type { GalaxySettings, GalaxyBackdrop, GalaxyBlend, GalaxyColorMode, GalaxyDirection, GalaxyLayer, GalaxyQuality, GalaxyRepel, GalaxyWarp };

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

/**
 * The source's prop defaults (focal [0.5, 0.5], rotation [1, 0], starSpeed 0.5, density 1, hueShift
 * 140, speed 1, glowIntensity 0.3, saturation 0, repulsionStrength 2, twinkleIntensity 0.3,
 * rotationSpeed 0.1, autoCenterRepulsion 0, transparent, starSize 1, flareIntensity 1, layers 4,
 * forward, intro, opacity 1). Off by default, so no style's reference look changes.
 */
export const GALAXY_DEFAULTS: GalaxySettings = {
  enabled: false,
  density: 1,
  speed: 1,
  starSpeed: 0.5,
  direction: 'forward',
  animate: true,
  hueShift: 140,
  saturation: 0,
  glow: 0.3,
  starSize: 1,
  flare: 1,
  twinkle: 0.3,
  rotationSpeed: 0.1,
  tilt: 0,
  focalX: 50,
  focalY: 50,
  layers: 4,
  colorMode: 'natural',
  colorCount: 3,
  color1: '#FFFFFF',
  color2: '#8AB4FF',
  color3: '#FF9AD5',
  color4: '#FFD27A',
  // a video has no mouse: the source's mouse repulsion / parallax start off, like an untouched page
  repel: 'off',
  repelStrength: 2,
  orbitSpeed: 0.1,
  orbitSize: 25,
  sway: 0,
  warp: 'off',
  warpEvery: 6,
  warpStrength: 1,
  intro: true,
  introSec: GALAXY_INTRO_SECONDS,
  opacity: 100,
  backdrop: 'transparent',
  light: false,
  background: '#000000',
  layer: 'behind',
  // 'screen': on a dark frame exactly the source's see-through look; on a light frame the faint glow
  // haze no longer greys the picture (the source composites 'normal', made for dark pages)
  blend: 'screen',
  quality: 'medium',
};

export interface GalaxySlider {
  key: keyof GalaxySettings;
  label: string;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  digits?: number;
}

/** Every number setting with its range (shared by the Style-tab section and the effects registry). */
export const GALAXY_SLIDERS: GalaxySlider[] = [
  { key: 'density', label: 'Density', min: 0.1, max: 3, step: 0.05, digits: 2 },
  { key: 'glow', label: 'Glow', min: 0, max: 2, step: 0.01, digits: 2 },
  { key: 'starSize', label: 'Star size', min: 0, max: 3, step: 0.05, digits: 2 },
  { key: 'twinkle', label: 'Twinkle', min: 0, max: 1, step: 0.01, digits: 2 },
  { key: 'speed', label: 'Speed', min: 0, max: 3, step: 0.05, digits: 2 },
  { key: 'starSpeed', label: 'Flight speed', min: 0, max: 3, step: 0.05, digits: 2 },
  { key: 'hueShift', label: 'Hue shift', min: 0, max: 360, step: 1, unit: '°' },
  { key: 'saturation', label: 'Saturation', min: 0, max: 3, step: 0.05, digits: 2 },
  { key: 'opacity', label: 'Opacity', min: 0, max: 100, unit: '%' },
  { key: 'flare', label: 'Flare', min: 0, max: 3, step: 0.05, digits: 2 },
  { key: 'layers', label: 'Layers', min: 2, max: GALAXY_MAX_LAYERS, step: 1 },
  { key: 'rotationSpeed', label: 'Rotation speed', min: -2, max: 2, step: 0.01, digits: 2 },
  { key: 'tilt', label: 'Rotation', min: -180, max: 180, unit: '°' },
  { key: 'focalX', label: 'Focal point X', min: 0, max: 100, unit: '%' },
  { key: 'focalY', label: 'Focal point Y', min: 0, max: 100, unit: '%' },
  { key: 'colorCount', label: 'Colours used', min: 1, max: GALAXY_MAX_COLORS, step: 1 },
  { key: 'repelStrength', label: 'Repulsion strength', min: 0, max: 10, step: 0.1, digits: 1 },
  { key: 'orbitSpeed', label: 'Orbit speed', min: 0, max: 1, step: 0.01, unit: ' turns/s', digits: 2 },
  { key: 'orbitSize', label: 'Orbit size', min: 0, max: 50, unit: '%' },
  { key: 'sway', label: 'Sway', min: 0, max: 100, unit: '%' },
  { key: 'warpEvery', label: 'Warp every', min: 1, max: 30, step: 0.5, unit: ' s', digits: 1 },
  { key: 'warpStrength', label: 'Warp strength', min: 0.2, max: 1.6, step: 0.05, digits: 2 },
  { key: 'introSec', label: 'Intro length', min: 0.3, max: 8, step: 0.1, unit: ' s', digits: 1 },
];

export const galaxySlider = (k: keyof GalaxySettings): GalaxySlider => GALAXY_SLIDERS.find((s) => s.key === k) as GalaxySlider;

export const GALAXY_COLOR_KEYS = ['color1', 'color2', 'color3', 'color4'] as const;

const HEX = /^#[0-9a-fA-F]{6}$/;
function num(v: unknown, d: number, min: number, max: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return d;
  return Math.min(max, Math.max(min, n));
}
function pick<T extends string>(v: unknown, options: readonly T[], d: T): T {
  return options.includes(v as T) ? (v as T) : d;
}

/** The full settings (defaults filled in, numbers clamped to their ranges). */
export function galaxySettings(style: Pick<LyricStyleConfig, 'galaxy'> | undefined | null): GalaxySettings {
  const g = (style?.galaxy ?? {}) as Partial<GalaxySettings>;
  const D = GALAXY_DEFAULTS;
  const out: GalaxySettings = { ...D };
  out.enabled = g.enabled === true;
  for (const s of GALAXY_SLIDERS) (out as unknown as Record<string, number>)[s.key] = num(g[s.key], D[s.key] as number, s.min, s.max);
  out.layers = Math.round(out.layers);
  out.colorCount = Math.round(out.colorCount);
  out.direction = pick(g.direction, ['forward', 'backward'] as const, D.direction);
  out.animate = g.animate !== false;
  out.colorMode = pick(g.colorMode, ['natural', 'palette'] as const, D.colorMode);
  for (const k of GALAXY_COLOR_KEYS) out[k] = typeof g[k] === 'string' && HEX.test(g[k] as string) ? (g[k] as string) : D[k];
  out.repel = pick(g.repel, ['off', 'centre', 'orbit'] as const, D.repel);
  out.warp = pick(g.warp, ['off', 'lines', 'interval'] as const, D.warp);
  out.intro = g.intro !== false;
  out.backdrop = pick(g.backdrop, ['transparent', 'solid'] as const, D.backdrop);
  out.light = g.light === true;
  out.background = typeof g.background === 'string' && HEX.test(g.background) ? g.background : D.background;
  out.layer = pick(g.layer, ['behind', 'over'] as const, D.layer);
  out.blend = pick(g.blend, ['screen', 'normal', 'add', 'lighten'] as const, D.blend);
  out.quality = pick(g.quality, ['low', 'medium', 'high', 'full'] as const, D.quality);
  return out;
}

// ---- the source's animation state as a function of the video time ---------------------------------------

/** Everything one frame of the shader needs (uniform values + which program variant). */
export interface GalaxyFrame {
  time: number;
  focal: [number, number];
  rotation: [number, number];
  gloss: number;
  depth: number;
  density: number;
  hueShift: number;
  speed: number;
  mouse: [number, number];
  starGlow: number;
  flareGain: number;
  squash: number;
  saturation: number;
  mouseRepulsion: number;
  twinkle: number;
  angle: number;
  repulsionStrength: number;
  mouseActive: number;
  autoCenterRepulsion: number;
  layers: number;
  colors: Float32Array;
  colorCount: number;
  warp: number;
  reveal: number;
  mode: number;
  background: [number, number, number];
  opacity: number;
  /** Program variant (#defines). */
  palette: boolean;
  repel: boolean;
  warped: boolean;
}

const BOOST_DECAY = 1.3;
const INTRO_STEP = 1 / 120;

/** Warp bursts (the source's click) at or before `t`, in media seconds. */
export function warpBurstTimes(s: GalaxySettings, t: number, lineStarts: readonly number[] | null | undefined): number[] {
  if (s.warp === 'interval') {
    const out: number[] = [];
    for (let k = 1; k * s.warpEvery <= t; k++) out.push(k * s.warpEvery);
    return out;
  }
  if (s.warp === 'lines' && lineStarts) return lineStarts.filter((x) => Number.isFinite(x) && x >= 0 && x <= t);
  return [];
}

/**
 * The source's boost (warp) and depth integrals at video time t: per frame it does
 *   intro:  reveal += dt / INTRO; boost = max(boost, (1 - reveal)^2 * 1.4)
 *   depth  += dt * flight * speed * motion * (1 + 14 boost)
 *   boost  *= exp(-1.3 dt)
 *   click:  boost = min(1.6, boost + 1)
 * Here: the intro on a fixed 1/120 s grid, then exact exponential segments between bursts. Returns
 * the boost and the integral of (1 + 14 boost) dt.
 */
export function galaxyBoost(s: GalaxySettings, t: number, bursts: readonly number[]): { boost: number; flight: number } {
  const T = Math.max(0, t);
  let B = 0;
  let D = 0;
  let at = 0;
  let bi = 0;
  const sorted = bursts.length > 1 ? [...bursts].sort((a, b) => a - b) : bursts;
  const introEnd = s.intro ? Math.min(T, s.introSec) : 0;
  if (introEnd > 0) {
    const steps = Math.floor(introEnd / INTRO_STEP);
    const decay = Math.exp(-BOOST_DECAY * INTRO_STEP);
    for (let k = 0; k < steps; k++) {
      const t1 = (k + 1) * INTRO_STEP;
      while (bi < sorted.length && sorted[bi] <= t1) {
        B = Math.min(1.6, B + s.warpStrength);
        bi++;
      }
      const reveal = Math.min(1, t1 / s.introSec);
      B = Math.max(B, Math.pow(1 - reveal, 2) * 1.4);
      D += INTRO_STEP * (1 + B * 14);
      B *= decay;
    }
    at = steps * INTRO_STEP;
  }
  const seg = (to: number) => {
    const L = to - at;
    if (L <= 0) return;
    D += L + (14 * B * (1 - Math.exp(-BOOST_DECAY * L))) / BOOST_DECAY;
    B *= Math.exp(-BOOST_DECAY * L);
    at = to;
  };
  for (; bi < sorted.length; bi++) {
    const tb = sorted[bi];
    if (tb > T) break;
    seg(tb);
    B = Math.min(1.6, B + s.warpStrength);
  }
  seg(T);
  if (B < 0.001) B = 0;
  return { boost: B, flight: D };
}

function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * One frame of the galaxy at media time `t` (seconds), `w` x `h` the render size (for the round
 * orbit). A pure function of its inputs.
 */
export function galaxyFrame(s: GalaxySettings, t: number, w: number, h: number, lineStarts?: readonly number[] | null): GalaxyFrame {
  const T = Math.max(0, t);
  const motion = s.animate ? 1 : 0;
  const tm = T * motion;
  const flight = (s.starSpeed / 10) * (s.direction === 'backward' ? -1 : 1);
  const bursts = warpBurstTimes(s, T, lineStarts);
  const { boost, flight: depthInt } = galaxyBoost(s, T, bursts);
  const reveal = s.intro ? Math.min(1, T / s.introSec) : 1;
  const fade = Math.min(1, reveal / 0.35);
  const stretch = 1 + boost * 5;
  const focal: [number, number] = [s.focalX / 100, 1 - s.focalY / 100];
  const tilt = (s.tilt * Math.PI) / 180;
  // the source's mouse, on a timer: an orbiting repel point, or the slow parallax sway
  let mouse: [number, number] = [0.5, 0.5];
  let active = 0;
  let mouseRepulsion = 0;
  let autoCenter = 0;
  if (s.repel === 'centre') autoCenter = s.repelStrength;
  else if (s.repel === 'orbit') {
    mouseRepulsion = 1;
    active = 1;
    const a = 2 * Math.PI * s.orbitSpeed * tm;
    const r = s.orbitSize / 100;
    mouse = [focal[0] + (r * Math.cos(a) * h) / Math.max(1, w), focal[1] + r * Math.sin(a)];
  }
  if (autoCenter <= 0 && mouseRepulsion < 0.5 && s.sway > 0) {
    active = s.sway / 100;
    mouse = [0.5 + 0.5 * Math.sin(2 * Math.PI * 0.05 * tm), 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.037 * tm + 1.3)];
  }
  const palette = s.colorMode === 'palette';
  const colors = new Float32Array(GALAXY_MAX_COLORS * 3);
  const count = palette ? Math.max(1, Math.min(GALAXY_MAX_COLORS, s.colorCount)) : 0;
  for (let i = 0; i < count; i++) colors.set(hexRgb(s[GALAXY_COLOR_KEYS[i]]), i * 3);
  const transparent = s.backdrop === 'transparent';
  return {
    time: tm,
    focal,
    rotation: [Math.cos(tilt), Math.sin(tilt)],
    gloss: tm * flight,
    depth: flight * s.speed * motion * depthInt,
    density: Math.max(0.01, s.density),
    hueShift: s.hueShift,
    speed: s.speed,
    mouse,
    starGlow: (0.05 * s.glow * s.starSize) / Math.pow(stretch, 0.6),
    flareGain: s.glow * s.flare,
    squash: 1 - 1 / (stretch * stretch),
    saturation: s.saturation,
    mouseRepulsion,
    twinkle: Math.min(1, Math.max(0, s.twinkle)),
    angle: tm * s.rotationSpeed,
    repulsionStrength: s.repelStrength,
    mouseActive: active,
    autoCenterRepulsion: autoCenter,
    layers: Math.min(GALAXY_MAX_LAYERS, Math.max(2, Math.round(s.layers))),
    colors,
    colorCount: count,
    warp: boost,
    reveal: fade * fade * (3 - 2 * fade),
    mode: s.light ? (transparent ? 3 : 2) : transparent ? 1 : 0,
    background: hexRgb(s.background),
    opacity: Math.min(1, Math.max(0, s.opacity / 100)),
    palette,
    repel: autoCenter > 0 || (mouseRepulsion > 0.5 && s.repelStrength > 0 && active > 0),
    warped: boost > 0,
  };
}

// ---- render size ---------------------------------------------------------------------------------------

/** Pixel budget per quality (budget Android: 'medium' keeps the shader under ~0.35 MP). */
export const GALAXY_PIXEL_BUDGET: Record<GalaxyQuality, number> = { low: 150_000, medium: 350_000, high: 800_000, full: Number.POSITIVE_INFINITY };
/** The CPU fallback is far slower: always a small render, scaled up. */
export const GALAXY_CPU_BUDGET = 16_000;

/** The size the shader runs at for a W x H frame (never above the frame). */
export function galaxyRenderSize(W: number, H: number, budget: number): [number, number] {
  const k = Math.min(1, Math.sqrt(budget / Math.max(1, W * H)));
  return k >= 1 ? [Math.max(1, Math.round(W)), Math.max(1, Math.round(H))] : [Math.max(1, Math.floor(W * k)), Math.max(1, Math.floor(H * k))];
}

// ---- CPU twin of the fragment shader --------------------------------------------------------------------

const fract = (x: number) => x - Math.floor(x);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}
export function hash21(x: number, y: number): number {
  let px = fract(x * 123.34);
  let py = fract(y * 456.21);
  const d = px * (px + 45.32) + py * (py + 45.32);
  px += d;
  py += d;
  return fract(px * py);
}
const tri = (x: number) => Math.abs(fract(x) * 2 - 1);
const tris = (x: number) => 1 - smoothstep(0, 1, Math.abs(2 * fract(x) - 1));
const trisn = (x: number) => 2 * tris(x) - 1;
const PERIOD = 3.0;
const CUTOFF = 0.2;
const M45 = 0.7071;

function hsv2rgb(h: number, s: number, v: number, out: number[]): void {
  for (let i = 0; i < 3; i++) {
    const k = i === 0 ? 1 : i === 1 ? 2 / 3 : 1 / 3;
    const p = Math.abs(fract(h + k) * 6 - 3);
    out[i] = v * (1 + (clamp01(p - 1) - 1) * s);
  }
}

function star(ux: number, uy: number, flare: number, rx: number, ry: number, invReach: number, f: GalaxyFrame): number {
  let d: number;
  if (f.warped) {
    const along = ux * rx + uy * ry;
    d = Math.sqrt(Math.max(ux * ux + uy * uy - f.squash * along * along, 0));
  } else d = Math.sqrt(ux * ux + uy * uy);
  let m = f.starGlow / d;
  let rays = smoothstep(0, 1, 1 - Math.abs(ux * uy * 1000));
  m += rays * flare * f.flareGain;
  const vx = M45 * ux - M45 * uy;
  const vy = M45 * ux + M45 * uy;
  rays = smoothstep(0, 1, 1 - Math.abs(vx * vy * 1000));
  m += rays * 0.3 * flare * f.flareGain;
  m *= smoothstep(1.0, 0.2, d * invReach);
  if (f.warped) m *= 1 + (smoothstep(1.0, 0.55, Math.sqrt(vx * vx + vy * vy) * invReach) - 1) * Math.min(f.warp * 4, 1);
  return m;
}

const rgbTmp = [0, 0, 0];
function starLayer(ux: number, uy: number, rx: number, ry: number, ax: number, ay: number, pushCells: number, spread: number, f: GalaxyFrame, col: number[], fade: number): void {
  const gx = fract(ux) - 0.5;
  const gy = fract(uy) - 0.5;
  const idx = Math.floor(ux);
  const idy = Math.floor(uy);
  for (let y = -1; y <= 1; y++) {
    for (let x = -1; x <= 1; x++) {
      const sx = idx + x;
      const sy = idy + y;
      const seed = hash21(sx, sy);
      const size = fract(seed * 345.32);
      const glossLocal = tri(f.gloss / (PERIOD * seed + 1.0));
      const flareSize = smoothstep(0.9, 1.0, size) * glossLocal;
      let br: number;
      let bg: number;
      let bb: number;
      if (f.palette) {
        const pickc = hash21(sx + 7.0, sy + 7.0) * f.colorCount;
        const ci = Math.min(Math.floor(pickc), f.colorCount - 1) * 3;
        br = f.colors[ci];
        bg = f.colors[ci + 1];
        bb = f.colors[ci + 2];
      } else {
        const red = smoothstep(CUTOFF, 1.0, hash21(sx + 1.0, sy + 1.0)) + CUTOFF;
        const blu = smoothstep(CUTOFF, 1.0, hash21(sx + 3.0, sy + 3.0)) + CUTOFF;
        const grn = Math.min(red, blu) * seed;
        let hue = Math.atan2(grn - red, blu - red) / (2.0 * 3.14159) + 0.5;
        hue = fract(hue + f.hueShift / 360.0);
        const lum = red * 0.299 + grn * 0.587 + blu * 0.114;
        const sat = Math.sqrt((red - lum) ** 2 + (grn - lum) ** 2 + (blu - lum) ** 2) * f.saturation;
        const val = Math.max(red, grn, blu);
        hsv2rgb(hue, sat, val, rgbTmp);
        br = rgbTmp[0];
        bg = rgbTmp[1];
        bb = rgbTmp[2];
      }
      const padx = tris(seed * 34.0 + (f.time * f.speed) / 10.0) - 0.5;
      const pady = tris(seed * 38.0 + (f.time * f.speed) / 30.0) - 0.5;
      let shx = 0;
      let shy = 0;
      let invReach = 1.0;
      if (f.repel) {
        const awx = sx + 0.5 + padx - ax;
        const awy = sy + 0.5 + pady - ay;
        const dist = Math.sqrt(awx * awx + awy * awy);
        const q = dist * spread;
        const cells = pushCells * Math.exp(-q * q);
        const moved = cells / Math.sqrt(1.0 + cells * cells * 2.78);
        const k = moved / Math.max(dist, 0.0001);
        shx = awx * k;
        shy = awy * k;
        invReach = 1.0 / (1.0 - moved);
      }
      const st = star(gx - x - padx - shx, gy - y - pady - shy, flareSize, rx, ry, invReach, f);
      let tw = trisn(f.time * f.speed + seed * 6.2831) * 0.5 + 1.0;
      tw = 1 + (tw - 1) * f.twinkle;
      const v = st * tw * size * fade;
      col[0] += v * br;
      col[1] += v * bg;
      col[2] += v * bb;
    }
  }
}

/** The shader's main() for one fragment (GL coordinates: y up, pixel centres at +0.5). Writes premultiplied RGBA 0..1. */
export function galaxyFragmentCpu(fx: number, fy: number, w: number, h: number, f: GalaxyFrame, out: number[]): void {
  const fpx = f.focal[0] * w;
  const fpy = f.focal[1] * h;
  let ux = (fx - fpx) / h;
  let uy = (fy - fpy) / h;
  const mnx = f.mouse[0] - 0.5;
  const mny = f.mouse[1] - 0.5;
  let ax = 0;
  let ay = 0;
  let strength = 0;
  let push = 0;
  if (f.autoCenterRepulsion > 0) {
    strength = f.autoCenterRepulsion;
    push = strength * 0.05;
  } else if (f.mouseRepulsion > 0.5) {
    ax = (f.mouse[0] * w - fpx) / h;
    ay = (f.mouse[1] * h - fpy) / h;
    strength = Math.max(f.repulsionStrength, 0);
    push = strength * 0.05 * f.mouseActive;
  } else {
    ux += mnx * 0.1 * f.mouseActive;
    uy += mny * 0.1 * f.mouseActive;
  }
  const radius = 0.16 + 0.04 * strength;
  const len = Math.sqrt(ux * ux + uy * uy);
  let rx = len > 0.0001 ? ux / len : 1;
  let ry = len > 0.0001 ? uy / len : 0;
  const c = Math.cos(f.angle);
  const s = Math.sin(f.angle);
  const [qx, qy] = f.rotation;
  // mat2(c, -s, s, c) * v = (c vx + s vy, -s vx + c vy); then mat2(rx, -ry, ry, rx) * v
  const rot = (vx: number, vy: number): [number, number] => {
    const a = c * vx + s * vy;
    const b = -s * vx + c * vy;
    return [qx * a + qy * b, -qy * a + qx * b];
  };
  [ux, uy] = rot(ux, uy);
  [rx, ry] = rot(rx, ry);
  [ax, ay] = rot(ax, ay);
  const col = [0, 0, 0];
  const layers = f.layers;
  for (let k = 0; k < GALAXY_MAX_LAYERS; k++) {
    if (k >= layers) break;
    const i = k / layers;
    const depth = fract(i + f.depth);
    const scale = 20.0 * f.density + (0.5 * f.density - 20.0 * f.density) * depth;
    const fade = depth * smoothstep(1.0, 0.9, depth);
    const off = i * 453.32;
    starLayer(ux * scale + off, uy * scale + off, rx, ry, ax * scale + off, ay * scale + off, push * scale, 1.0 / (scale * radius), f, col, fade);
  }
  col[0] *= f.reveal;
  col[1] *= f.reveal;
  col[2] *= f.reveal;
  const length = Math.sqrt(col[0] * col[0] + col[1] * col[1] + col[2] * col[2]);
  const bgc = f.background;
  if (f.mode > 1.5) {
    const lit = smoothstep(0, 0.3, length);
    const lr = col[0] * lit;
    const lg = col[1] * lit;
    const lb = col[2] * lit;
    const energy = Math.max(lr, lg, lb);
    const e = Math.max(energy, 0.0001);
    const tr = lr / e;
    const tg = lg / e;
    const tb = lb / e;
    const ink = 0.16 / Math.max(tr * 0.2126 + tg * 0.7152 + tb * 0.0722, 0.16);
    const coverage = Math.pow(Math.min(energy * 1.3, 1), 1.3) * 0.92 * f.opacity;
    if (f.mode > 2.5) {
      out[0] = tr * ink * coverage;
      out[1] = tg * ink * coverage;
      out[2] = tb * ink * coverage;
      out[3] = coverage;
    } else {
      out[0] = bgc[0] + (tr * ink - bgc[0]) * coverage;
      out[1] = bgc[1] + (tg * ink - bgc[1]) * coverage;
      out[2] = bgc[2] + (tb * ink - bgc[2]) * coverage;
      out[3] = 1;
    }
  } else if (f.mode > 0.5) {
    const alpha = Math.min(smoothstep(0, 0.3, length), 1) * f.opacity;
    out[0] = col[0] * alpha;
    out[1] = col[1] * alpha;
    out[2] = col[2] * alpha;
    out[3] = alpha;
  } else {
    out[0] = bgc[0] + (col[0] - bgc[0]) * f.opacity;
    out[1] = bgc[1] + (col[1] - bgc[1]) * f.opacity;
    out[2] = bgc[2] + (col[2] - bgc[2]) * f.opacity;
    out[3] = 1;
  }
}

/** The whole frame on the CPU into RGBA (straight alpha, rows top-down, as ImageData wants). */
export function renderGalaxyCpu(f: GalaxyFrame, w: number, h: number, data: Uint8ClampedArray): void {
  const px = [0, 0, 0, 0];
  for (let row = 0; row < h; row++) {
    const fy = h - row - 0.5;
    for (let x = 0; x < w; x++) {
      galaxyFragmentCpu(x + 0.5, fy, w, h, f, px);
      const p = (row * w + x) * 4;
      const a = Math.min(1, Math.max(0, px[3]));
      const inv = a > 0 ? 1 / a : 0;
      data[p] = Math.min(255, Math.max(0, px[0] * inv * 255));
      data[p + 1] = Math.min(255, Math.max(0, px[1] * inv * 255));
      data[p + 2] = Math.min(255, Math.max(0, px[2] * inv * 255));
      data[p + 3] = a * 255;
    }
  }
}

// ---- compositing into the frame --------------------------------------------------------------------------

export type GalaxyResult = 'none' | 'gpu' | 'cpu';
/** What the last frame did (perf checks / tests). */
export const galaxyStats = { result: 'none' as GalaxyResult, layer: 'over' as GalaxyLayer, w: 0, h: 0, ms: 0 };

let forceCpu = false;
/** Tests / harnesses: behave as if WebGL2 were missing (the CPU twin draws the stars). */
export function setGalaxyCpuOnly(v: boolean): void {
  forceCpu = v;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const BLEND: Record<GalaxyBlend, GlobalCompositeOperation> = { normal: 'source-over', screen: 'screen', add: 'lighter', lighten: 'lighten' };

/**
 * The blend actually used: a solid background must cover the frame, and light mode's dark ink must
 * darken it, so both draw 'normal'; the blend choice is for the see-through (dark mode) stars.
 */
export function galaxyBlend(s: Pick<GalaxySettings, 'blend' | 'backdrop' | 'light'>): GalaxyBlend {
  return s.backdrop === 'solid' || s.light ? 'normal' : s.blend;
}

/** The stars for this frame as a canvas (GPU, else the CPU twin), and the size they were drawn at. */
function galaxyLayer(s: GalaxySettings, W: number, H: number, t: number, lineStarts: readonly number[] | null | undefined, light = false): { canvas: CanvasImageSource; w: number; h: number; result: GalaxyResult } | null {
  if (!forceCpu && isGalaxyGlAvailable()) {
    const [w, h] = galaxyRenderSize(W, H, light ? Math.min(GALAXY_PIXEL_BUDGET.low, GALAXY_PIXEL_BUDGET[s.quality]) : GALAXY_PIXEL_BUDGET[s.quality]);
    const f = galaxyFrame(s, t, w, h, lineStarts);
    const c = renderGalaxyGl(f, w, h);
    if (c) return { canvas: c as CanvasImageSource, w, h, result: 'gpu' };
  }
  const [w, h] = galaxyRenderSize(W, H, Math.min(GALAXY_CPU_BUDGET, GALAXY_PIXEL_BUDGET[s.quality]));
  const sc = scratchCanvas('galaxy-cpu', w, h);
  if (!sc) return null;
  const f = galaxyFrame(s, t, w, h, lineStarts);
  const ctx = sc.ctx as CanvasRenderingContext2D;
  const img = ctx.createImageData(w, h);
  renderGalaxyCpu(f, w, h, img.data);
  ctx.putImageData(img, 0, 0);
  return { canvas: sc.canvas as CanvasImageSource, w, h, result: 'cpu' };
}

function drawLayer(ctx: Ctx2D, layer: { canvas: CanvasImageSource; w: number; h: number }, W: number, H: number, blend: GalaxyBlend): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'rgba(0,0,0,0)';
  ctx.globalCompositeOperation = BLEND[blend];
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(layer.canvas, 0, 0, layer.w, layer.h, 0, 0, W, H);
  ctx.restore();
}

function resetCtx(c: ScratchCtx): void {
  const r = c as unknown as { reset?: () => void };
  if (typeof r.reset === 'function') r.reset();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.filter = 'none';
  c.shadowBlur = 0;
  c.shadowColor = 'rgba(0,0,0,0)';
}

/**
 * Lays the stars over a frame drawn WITHOUT its lyrics (used by the raindrops' own lyric-free pass,
 * so the rain sees the galaxy that sits behind the lyrics).
 */
export function drawGalaxyBehind(ctx: Ctx2D, width: number, height: number, t: number, s: GalaxySettings, lineStarts?: readonly number[] | null, light = false): void {
  if (!s.enabled || width < 2 || height < 2) return;
  const W = Math.round(width);
  const H = Math.round(height);
  const layer = galaxyLayer(s, W, H, t, lineStarts, light);
  if (layer) drawLayer(ctx, layer, W, H, galaxyBlend(s));
}

/**
 * Galaxy particles over the frame already drawn in ctx. 'over': the stars over everything. 'behind':
 * when the frame has text, `drawStyle` draws it again without text, the stars go over that, and every
 * pixel where the lyrics (and watermark) were is put back from the original frame. `light`: the live
 * player is falling behind (never an export): the stars render at the 'low' pixel budget meanwhile.
 */
export function applyGalaxy(ctx: Ctx2D, width: number, height: number, t: number, s: GalaxySettings, drawStyle: (ctx: Ctx2D) => void, lineStarts?: readonly number[] | null, light = false): GalaxyResult {
  galaxyStats.result = 'none';
  if (!s.enabled || width < 2 || height < 2) return 'none';
  const t0 = now();
  const W = Math.round(width);
  const H = Math.round(height);
  const layer = galaxyLayer(s, W, H, t, lineStarts, light);
  if (!layer) return 'none';
  galaxyStats.w = layer.w;
  galaxyStats.h = layer.h;
  const full = (ctx as { canvas?: unknown }).canvas as AnyCanvas | undefined;
  const sameSize = Boolean(full && full.width === W && full.height === H);
  const behind = s.layer === 'behind' && sameSize && frameHasText();
  galaxyStats.layer = behind ? 'behind' : 'over';
  if (!behind || !behindPass(ctx, full as AnyCanvas, layer, W, H, s, drawStyle)) drawLayer(ctx, layer, W, H, galaxyBlend(s));
  galaxyStats.result = layer.result;
  galaxyStats.ms = now() - t0;
  return layer.result;
}

/** Stars behind the lyrics: false when a scratch canvas is missing (the caller draws them over). */
function behindPass(ctx: Ctx2D, full: AnyCanvas, layer: { canvas: CanvasImageSource; w: number; h: number }, W: number, H: number, s: GalaxySettings, drawStyle: (ctx: Ctx2D) => void): boolean {
  const bg = scratchCanvas('galaxy-nolyrics', W, H);
  const mix = scratchCanvas('galaxy-mix', W, H);
  if (!bg || !mix) return false;
  resetCtx(bg.ctx);
  bg.ctx.fillStyle = '#000';
  bg.ctx.fillRect(0, 0, W, H);
  withoutText(() => drawStyle(bg.ctx as Ctx2D));
  resetCtx(mix.ctx);
  mix.ctx.globalCompositeOperation = 'copy';
  mix.ctx.drawImage(bg.canvas as CanvasImageSource, 0, 0);
  mix.ctx.globalCompositeOperation = 'source-over';
  drawLayer(mix.ctx as Ctx2D, layer, W, H, galaxyBlend(s));
  const mixed = !forceCpu ? protectMixGl(full, bg.canvas as AnyCanvas, mix.canvas as AnyCanvas, W, H) : null;
  if (mixed) {
    blit(ctx, mixed as CanvasImageSource, W, H);
    return true;
  }
  try {
    const f = ctx.getImageData(0, 0, W, H);
    const b = (bg.ctx as CanvasRenderingContext2D).getImageData(0, 0, W, H);
    const m = (mix.ctx as CanvasRenderingContext2D).getImageData(0, 0, W, H);
    protectMixCpu(f.data, b.data, m.data, W, H);
    ctx.putImageData(m, 0, 0);
    return true;
  } catch {
    return false;
  }
}

function blit(ctx: Ctx2D, src: CanvasImageSource, W: number, H: number): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'copy';
  ctx.filter = 'none';
  ctx.drawImage(src, 0, 0, W, H);
  ctx.restore();
}

// ---- lyric line starts (warp on every line) -------------------------------------------------------------

const lineCache = new WeakMap<object, { off: number; starts: number[] }>();
/** Media times (s) the lyric lines start at, for the 'lines' warp. Cached per lyrics array. */
export function galaxyLineStarts(lyrics: readonly LyricLine[] | null | undefined, timingOffsetMs = 0): number[] {
  if (!Array.isArray(lyrics) || lyrics.length === 0) return [];
  const off = (timingOffsetMs || 0) / 1000;
  const hit = lineCache.get(lyrics);
  if (hit && hit.off === off) return hit.starts;
  const starts = lyrics
    .map((l) => (l && Number.isFinite(l.start) ? l.start + off : NaN))
    .filter((x) => Number.isFinite(x))
    .sort((a, b) => a - b);
  lineCache.set(lyrics, { off, starts });
  return starts;
}

export type { ScratchCanvas };
