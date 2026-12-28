/**
 * ourplaylist v2 "Metallic paint" and "Fluid glass" effects: settings, defaults, sanitizers and the pure
 * (deterministic) motion helpers (2026-12-27).
 *
 * Metallic paint is a port of the MetallicPaint React component (WebGL2 liquid-metal shading of an
 * image: a Poisson "relax" depth field of the shape feeds a striped chrome shader). Here the image is
 * each picked element's own shape (the lyric text, the watermark, the bottom symbol, the corner
 * symbols), traced from the style's drawing, and the metal replaces the element's ink.
 *
 * Fluid glass is a port of the FluidGlass React component (a ray-marched refractive glass body - lens,
 * blob, cube, pill, torus, prism or diamond - floating over the content with a shadow and caustics).
 * Here the content is the video frame itself, and a glass body floats over each picked element; the
 * extra shape "Element shape" turns the element itself into glass (its traced outline extruded).
 *
 * The sources react to the mouse (tilt / follow / click-to-morph) and run on their own clock; here
 * every motion is a pure function of the song time (closed-form springs, triggers from the lyric plan),
 * so the preview and the export draw the same frames. Settings live in `style.ourplaylist2.metal` /
 * `style.ourplaylist2.glass` (saved per style), off by default.
 */
import { EDGE_FX_COLORS, EDGE_FX_TARGETS, type EdgeFxColors, type EdgeFxPlanLike, type EdgeFxTarget, type EdgeFxTrigger } from './op2EdgeFx';

export type MetalGlassQuality = 'low' | 'medium' | 'high';
/** When the source's intro (pour-in / grow-in) plays: each new line (every element), or once at the start of the video. */
export type MgIntroOn = 'line' | 'start';

// ---- Metallic paint --------------------------------------------------------------------------------

/** Source `mouseTilt` replacement: no tilt, a slow time-based sway, or a springy tilt kick on each trigger. */
export type MetalTilt = 'off' | 'sway' | 'trigger';
/** Source `lightMode`: off (source default), on, or follow the screen (on for the light screens). */
export type MetalLight = 'off' | 'on' | 'screen';

export interface MetalSettings {
  on: boolean;
  targets: EdgeFxTarget[];
  /** Tint colour mode (the source's `color`): own colour (default, source '#ffffff'), own inverted with the screen, or the screen's text colour. */
  colors: EdgeFxColors;
  color: string;
  /** The tint colour's alpha in the source (`color` alpha, 1): 100 % = full tint. */
  tintAmount: number;
  /** Source `backgroundColor` (transparent): a fill behind each element's box; opacity 0 = none. */
  backColor: string;
  backOpacity: number;
  /** Source props and defaults. */
  density: number;
  softness: number;
  dispersion: number;
  distortion: number;
  edgeBend: number;
  angle: number;
  speed: number;
  /** Source `scale` (0.6): how big the image sits in the source's canvas; here it sets the canvas size the shader thinks it draws on (smaller = crisper bands on small elements). */
  scale: number;
  /** Source `rotation`: turns the painted element about its centre, degrees. */
  rotation: number;
  /** Source `mouseTilt` amount (0.5), used by the time-based tilt. */
  mouseTilt: number;
  tilt: MetalTilt;
  /** Sway: seconds per loop. */
  swaySec: number;
  /** Tilt kick trigger (tilt = 'trigger'). */
  tiltOn: EdgeFxTrigger;
  every: number;
  lightMode: MetalLight;
  /** Source `intro`: the metal pours in (1.6 s) with a short speed-up of the bands. */
  intro: boolean;
  introOn: MgIntroOn;
  introSec: number;
  /** The intro's speed-up of the bands (the source's 2.4x boost while it pours). Default off here. */
  introBoost: boolean;
  paused: boolean;
  quality: MetalGlassQuality;
}

export const METAL_DEFAULTS: MetalSettings = {
  on: false,
  targets: ['text'],
  colors: 'custom',
  color: '#ffffff',
  tintAmount: 100,
  backColor: '#000000',
  backOpacity: 0,
  density: 2,
  softness: 0.1,
  dispersion: 0.3,
  distortion: 0.07,
  edgeBend: 0.6,
  angle: 70,
  speed: 1,
  scale: 0.6,
  rotation: 0,
  mouseTilt: 0.5,
  tilt: 'sway',
  swaySec: 7,
  tiltOn: 'line',
  every: 4,
  lightMode: 'off',
  intro: true,
  introOn: 'line',
  introSec: 1.6,
  introBoost: false,
  paused: false,
  quality: 'medium',
};

export const METAL_RANGES = {
  tintAmount: [0, 100],
  backOpacity: [0, 100],
  density: [0.5, 12],
  softness: [0, 1],
  dispersion: [-1, 1],
  distortion: [0, 1],
  edgeBend: [0, 1],
  angle: [-180, 360],
  speed: [0, 5],
  scale: [0.05, 2],
  rotation: [-180, 180],
  mouseTilt: [0, 1.5],
  swaySec: [1, 30],
  every: [0.5, 20],
  introSec: [0.2, 5],
} as const;

// ---- Fluid glass -----------------------------------------------------------------------------------

export const GLASS_SHAPES = ['lens', 'blob', 'cube', 'pill', 'torus', 'prism', 'diamond'] as const;
export type GlassSourceShape = (typeof GLASS_SHAPES)[number];
/** The source's seven shapes, plus the element itself as glass. */
export type GlassShape = GlassSourceShape | 'element';
export const GLASS_SHAPE_LABELS: Record<GlassShape, string> = {
  element: 'Element shape',
  lens: 'Lens',
  blob: 'Blob',
  cube: 'Cube',
  pill: 'Pill',
  torus: 'Torus',
  prism: 'Prism',
  diamond: 'Diamond',
};
/** Source `interaction` ('follow' the pointer / 'drag'): here glide along the element, idle drift only, or hold still. */
export type GlassMotion = 'glide' | 'idle' | 'still';

export interface GlassSettings {
  on: boolean;
  targets: EdgeFxTarget[];
  /** Source `shape` ('torus'), or the element's own shape as glass. */
  shape: GlassShape;
  /** Source `shapes`: the morph cycle (all seven). */
  cycle: GlassSourceShape[];
  /** Source `size` (260 px): here the glass's width as % of the element's longer side. */
  size: number;
  refraction: number;
  dispersion: number;
  reflection: number;
  frost: number;
  /** Source `color` / `tint`: tint colour mode, colour and strength (0 = clear glass). */
  colors: EdgeFxColors;
  color: string;
  tint: number;
  shadow: number;
  elevation: number;
  motion: GlassMotion;
  /** Glide: seconds for one sweep there and back. */
  glideSec: number;
  smoothness: number;
  wobble: number;
  spin: number;
  /** Source `idle`: the slow idle drift. */
  idle: boolean;
  /** Source `morphOnClick`: the next shape of the cycle on each trigger (off by default: a burst). */
  morph: boolean;
  morphOn: EdgeFxTrigger;
  every: number;
  /** The source's squash on a click, on each trigger (off by default). */
  squash: boolean;
  /** Source `position` [0.5, 0.5], relative to the element's box. */
  posX: number;
  posY: number;
  /** Source `intro`: the glass grows in (0.5 s fade + scale spring). */
  intro: boolean;
  introOn: MgIntroOn;
  /** Element shape: how thick the glass letters are (share of the stroke). */
  depth: number;
  /** Element shape: hide the element's own ink under its glass (the glass replaces it). */
  hideElement: boolean;
  /** Source supersampling on low pixel ratios: auto (source rule) or off (faster). */
  smoothEdges: boolean;
  quality: MetalGlassQuality;
}

export const GLASS_DEFAULTS: GlassSettings = {
  on: false,
  targets: ['text'],
  shape: 'torus',
  cycle: [...GLASS_SHAPES],
  size: 50,
  refraction: 1,
  dispersion: 0.35,
  reflection: 1,
  frost: 0,
  colors: 'custom',
  color: '#ffffff',
  tint: 0,
  shadow: 0.5,
  elevation: 0.4,
  motion: 'glide',
  glideSec: 8,
  smoothness: 0.5,
  wobble: 0.5,
  spin: 0.3,
  idle: true,
  morph: false,
  morphOn: 'line',
  every: 4,
  squash: false,
  posX: 0.5,
  posY: 0.5,
  intro: true,
  introOn: 'line',
  depth: 0.6,
  hideElement: true,
  smoothEdges: true,
  quality: 'medium',
};

export const GLASS_RANGES = {
  size: [10, 200],
  refraction: [0, 2],
  dispersion: [0, 1],
  reflection: [0, 2],
  frost: [0, 1],
  tint: [0, 1],
  shadow: [0, 1],
  elevation: [0, 3],
  glideSec: [1, 30],
  smoothness: [0, 1],
  wobble: [0, 1],
  spin: [-3, 3],
  every: [0.5, 20],
  posX: [0, 1],
  posY: [0, 1],
  depth: [0.1, 2],
} as const;

// ---- sanitizers --------------------------------------------------------------------------------------

const num = (v: unknown, r: readonly [number, number], d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(r[1], Math.max(r[0], v)) : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : d);
const targets = (v: unknown, d: EdgeFxTarget[]): EdgeFxTarget[] => (Array.isArray(v) ? EDGE_FX_TARGETS.filter((t) => v.includes(t)) : [...d]);
const TRIGGERS: readonly EdgeFxTrigger[] = ['line', 'step', 'interval'];
const QUALITIES: readonly MetalGlassQuality[] = ['low', 'medium', 'high'];
const INTRO_ON: readonly MgIntroOn[] = ['line', 'start'];

export function sanitizeMetal(raw: unknown): MetalSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const D = METAL_DEFAULTS;
  const R = METAL_RANGES;
  return {
    on: bool(r.on, D.on),
    targets: targets(r.targets, D.targets),
    colors: pick(r.colors, EDGE_FX_COLORS, D.colors),
    color: hex(r.color, D.color),
    tintAmount: num(r.tintAmount, R.tintAmount, D.tintAmount),
    backColor: hex(r.backColor, D.backColor),
    backOpacity: num(r.backOpacity, R.backOpacity, D.backOpacity),
    density: num(r.density, R.density, D.density),
    softness: num(r.softness, R.softness, D.softness),
    dispersion: num(r.dispersion, R.dispersion, D.dispersion),
    distortion: num(r.distortion, R.distortion, D.distortion),
    edgeBend: num(r.edgeBend, R.edgeBend, D.edgeBend),
    angle: num(r.angle, R.angle, D.angle),
    speed: num(r.speed, R.speed, D.speed),
    scale: num(r.scale, R.scale, D.scale),
    rotation: num(r.rotation, R.rotation, D.rotation),
    mouseTilt: num(r.mouseTilt, R.mouseTilt, D.mouseTilt),
    tilt: pick(r.tilt, ['off', 'sway', 'trigger'] as const, D.tilt),
    swaySec: num(r.swaySec, R.swaySec, D.swaySec),
    tiltOn: pick(r.tiltOn, TRIGGERS, D.tiltOn),
    every: num(r.every, R.every, D.every),
    lightMode: pick(r.lightMode, ['off', 'on', 'screen'] as const, D.lightMode),
    intro: bool(r.intro, D.intro),
    introOn: pick(r.introOn, INTRO_ON, D.introOn),
    introSec: num(r.introSec, R.introSec, D.introSec),
    introBoost: bool(r.introBoost, D.introBoost),
    paused: bool(r.paused, D.paused),
    quality: pick(r.quality, QUALITIES, D.quality),
  };
}

export function sanitizeGlass(raw: unknown): GlassSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const D = GLASS_DEFAULTS;
  const R = GLASS_RANGES;
  const cycle = Array.isArray(r.cycle) ? GLASS_SHAPES.filter((s) => (r.cycle as unknown[]).includes(s)) : [...D.cycle];
  return {
    on: bool(r.on, D.on),
    targets: targets(r.targets, D.targets),
    shape: pick(r.shape, ['element', ...GLASS_SHAPES] as const, D.shape),
    cycle: cycle.length ? cycle : [...GLASS_SHAPES],
    size: num(r.size, R.size, D.size),
    refraction: num(r.refraction, R.refraction, D.refraction),
    dispersion: num(r.dispersion, R.dispersion, D.dispersion),
    reflection: num(r.reflection, R.reflection, D.reflection),
    frost: num(r.frost, R.frost, D.frost),
    colors: pick(r.colors, EDGE_FX_COLORS, D.colors),
    color: hex(r.color, D.color),
    tint: num(r.tint, R.tint, D.tint),
    shadow: num(r.shadow, R.shadow, D.shadow),
    elevation: num(r.elevation, R.elevation, D.elevation),
    motion: pick(r.motion, ['glide', 'idle', 'still'] as const, D.motion),
    glideSec: num(r.glideSec, R.glideSec, D.glideSec),
    smoothness: num(r.smoothness, R.smoothness, D.smoothness),
    wobble: num(r.wobble, R.wobble, D.wobble),
    spin: num(r.spin, R.spin, D.spin),
    idle: bool(r.idle, D.idle),
    morph: bool(r.morph, D.morph),
    morphOn: pick(r.morphOn, TRIGGERS, D.morphOn),
    every: num(r.every, R.every, D.every),
    squash: bool(r.squash, D.squash),
    posX: num(r.posX, R.posX, D.posX),
    posY: num(r.posY, R.posY, D.posY),
    intro: bool(r.intro, D.intro),
    introOn: pick(r.introOn, INTRO_ON, D.introOn),
    depth: num(r.depth, R.depth, D.depth),
    hideElement: bool(r.hideElement, D.hideElement),
    smoothEdges: bool(r.smoothEdges, D.smoothEdges),
    quality: pick(r.quality, QUALITIES, D.quality),
  };
}

// ---- time helpers (pure) -------------------------------------------------------------------------------

/** All trigger times <= t (sorted): each line start, each word step, or every N s from 0 (at most `max`, newest kept). */
export function mgTriggerTimes(plan: EdgeFxPlanLike | null, mode: EdgeFxTrigger, every: number, t: number, max = 4000): number[] {
  const out: number[] = [];
  if (mode === 'interval') {
    const n = Math.max(0.5, every);
    const k1 = Math.floor(t / n + 1e-9);
    for (let k = Math.max(0, k1 - max + 1); k <= k1; k++) out.push(k * n);
    return out;
  }
  if (!plan) return out;
  const list = mode === 'step' ? plan.mirrors ?? [] : plan.lines.map((l) => l.start);
  for (const x of list) if (x <= t) out.push(x);
  return out.length > max ? out.slice(out.length - max) : out;
}

/** When the intro last started: the latest line start <= t ('line'), or 0 ('start'). -Infinity when none yet. */
export function mgIntroStart(plan: EdgeFxPlanLike | null, on: MgIntroOn, t: number): number {
  if (on === 'start') return 0;
  let best = -Infinity;
  for (const l of plan?.lines ?? []) if (l.start <= t && l.start > best) best = l.start;
  return best === -Infinity ? 0 : best;
}

/**
 * The source's pour-in: reveal = 1 - (1 - p)^3 over 1.6 s, and (while it pours) the bands run 2.4x
 * faster, fading out as (1 - p)^2. Returns the reveal and the extra time the boost has added.
 */
export function metalIntro(age: number, sec: number): { reveal: number; extra: number } {
  if (!(age >= 0)) return { reveal: 0, extra: 0 };
  const p = Math.min(1, age / Math.max(1e-3, sec));
  // integral of 2.4 (1 - p)^2 dt over the pour = 2.4 * sec * (1 - (1 - p)^3) / 3
  return { reveal: 1 - (1 - p) ** 3, extra: (2.4 * sec * (1 - (1 - p) ** 3)) / 3 };
}

/** Damped spring (omega, zeta) response at time `a` after a unit velocity kick (displacement). */
export function springKick(a: number, omega: number, zeta: number): number {
  if (!(a >= 0)) return 0;
  const wd = omega * Math.sqrt(Math.max(1e-6, 1 - zeta * zeta));
  return (Math.exp(-zeta * omega * a) * Math.sin(wd * a)) / wd;
}

/** Damped spring step response from 0 towards 1 at time `a` (0 before). */
export function springStep(a: number, omega: number, zeta: number): number {
  if (!(a >= 0)) return 0;
  const wd = omega * Math.sqrt(Math.max(1e-6, 1 - zeta * zeta));
  return 1 - Math.exp(-zeta * omega * a) * (Math.cos(wd * a) + ((zeta * omega) / wd) * Math.sin(wd * a));
}

/** Steady-state gain and lag of a damped spring (omega, zeta 0.86 as the source's body) following a sinusoid of angular rate w. */
export function springFollow(w: number, omega: number, zeta = 0.86): { gain: number; lag: number } {
  const re = omega * omega - w * w;
  const im = 2 * zeta * omega * w;
  return { gain: (omega * omega) / Math.max(1e-9, Math.hypot(re, im)), lag: Math.atan2(im, re) };
}

/** Metal tilt (the source's spring-smoothed mouse tilt) at t: [x, y] in the source's -1.2..1.2 pointer units x mouseTilt. */
export function metalTilt(s: Pick<MetalSettings, 'tilt' | 'mouseTilt' | 'swaySec' | 'tiltOn' | 'every'>, plan: EdgeFxPlanLike | null, t: number, salt: number): [number, number] {
  if (s.tilt === 'off' || s.mouseTilt <= 0) return [0, 0];
  if (s.tilt === 'sway') {
    const w = (Math.PI * 2) / Math.max(1, s.swaySec);
    // a slow Lissajous path, as if a pointer circled over it; the spring (60, 14) smooths it
    const omega = Math.sqrt(60);
    const zeta = 14 / (2 * omega);
    const a = springFollow(w, omega, zeta);
    const b = springFollow(w * 0.73, omega, zeta);
    return [s.mouseTilt * 0.9 * a.gain * Math.sin(w * t + salt - a.lag), s.mouseTilt * 0.7 * b.gain * Math.sin(w * 0.73 * t + salt * 1.7 + 1.1 - b.lag)];
  }
  // trigger: a pointer flick to a corner on each trigger, the spring (stiffness 60, damping 14) carries it back
  const omega = Math.sqrt(60);
  const zeta = 14 / (2 * omega);
  let x = 0;
  let y = 0;
  for (const tr of mgTriggerTimes(plan, s.tiltOn, s.every, t, 6)) {
    const k = springKick(t - tr, omega, zeta) * 6;
    const ang = (tr * 7.31 + salt) % (Math.PI * 2);
    x += Math.cos(ang) * k * s.mouseTilt;
    y += Math.sin(ang) * k * s.mouseTilt;
  }
  return [x, y];
}

// ---- Fluid glass motion (pure) --------------------------------------------------------------------------

/** Source tables (EXTENT / BASE / SPIN), plus the element shape (flat, no tumble). */
export const GLASS_EXTENT: Record<GlassShape, number> = { lens: 1.02, blob: 1.08, cube: 1.32, pill: 1.02, torus: 1.0, prism: 1.18, diamond: 1.05, element: 1 };
export const GLASS_BASE: Record<GlassShape, [number, number, number]> = {
  lens: [0, 0, 0],
  blob: [0.2, 0, 0],
  cube: [-0.48, 0.62, 0.0],
  pill: [0.0, 0.0, 0.0],
  torus: [-0.5, 0.18, 0.0],
  prism: [-0.3, 0.45, 0.0],
  diamond: [-0.35, 0.5, 0.0],
  element: [0, 0, 0],
};
export const GLASS_SPIN: Record<GlassShape, [number, number]> = { lens: [0, 0], blob: [1, 0], cube: [1, 0], pill: [0, 0], torus: [0, 1], prism: [1, 0], diamond: [1, 0], element: [0, 0] };
export const MORPH_SEC = 0.85;

export const smoother = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
};

/** The morph state at t: from / to shapes and progress, replaying the source's queue (one pending shape) over the triggers. */
export function glassMorphAt(s: Pick<GlassSettings, 'shape' | 'cycle' | 'morph' | 'morphOn' | 'every'>, plan: EdgeFxPlanLike | null, t: number): { from: GlassShape; to: GlassShape; t: number; starts: number[] } {
  const base = s.shape;
  if (!s.morph || base === 'element' || s.cycle.length < 2) return { from: base, to: base, t: 1, starts: [] };
  const cyc = s.cycle;
  const next = (x: GlassShape) => cyc[(Math.max(0, cyc.indexOf(x as GlassSourceShape)) + 1) % cyc.length];
  let from: GlassShape = base;
  let to: GlassShape = base;
  let start = -Infinity;
  let pending: GlassShape | null = null;
  const starts: number[] = [];
  for (const tr of mgTriggerTimes(plan, s.morphOn, s.every, t)) {
    if (pending && start + MORPH_SEC <= tr) {
      start += MORPH_SEC;
      from = to;
      to = pending;
      pending = null;
      starts.push(start);
    }
    if (tr >= start + MORPH_SEC) {
      from = to;
      to = next(to);
      start = tr;
      starts.push(start);
    } else pending = next(pending ?? to);
  }
  if (pending && start + MORPH_SEC <= t) {
    start += MORPH_SEC;
    from = to;
    to = pending;
    starts.push(start);
  }
  return { from, to, t: Math.min(1, Math.max(0, (t - start) / MORPH_SEC)), starts };
}

/** One sinusoid term of the glass's path: amplitude [ax, ay], angular rate, phase. */
interface Wave {
  ax: number;
  ay: number;
  w: number;
  ph: number;
}

/**
 * The glass body's position (CSS px, relative to its anchor) and velocity at t: the source's idle drift
 * (driftAt) and, for "glide", a sweep along the element (the pointer-follow stand-in), each sinusoid
 * passed through the source's body spring (omega = 24 x 0.18^smoothness, zeta 0.86) in closed form.
 */
export function glassPath(s: Pick<GlassSettings, 'motion' | 'idle' | 'glideSec' | 'smoothness'>, t: number, size: number, sweepX: number, sweepY: number, seed: number): { x: number; y: number; vx: number; vy: number } {
  const waves: Wave[] = [];
  if (s.motion !== 'still' && s.idle) {
    const c0 = seed * 20; // the source starts its idle clock at a random 0..20 s; here a fixed one per element
    waves.push({ ax: size * 0.35, ay: 0, w: 0.37, ph: c0 * 0.37 });
    waves.push({ ax: size * 0.12, ay: 0, w: 0.71, ph: c0 * 0.71 + 1.3 });
    waves.push({ ax: 0, ay: size * 0.2, w: 0.29, ph: c0 * 0.29 + 0.8 });
    waves.push({ ax: 0, ay: size * 0.08, w: 0.53, ph: c0 * 0.53 + Math.PI / 2 });
  }
  if (s.motion === 'glide' && (sweepX || sweepY)) waves.push({ ax: sweepX, ay: sweepY, w: (Math.PI * 2) / Math.max(1, s.glideSec), ph: seed * 6.283 });
  const omega = 24 * Math.pow(0.18, s.smoothness);
  let x = 0;
  let y = 0;
  let vx = 0;
  let vy = 0;
  for (const v of waves) {
    const f = springFollow(v.w, omega);
    const a = v.w * t + v.ph - f.lag;
    const sn = Math.sin(a) * f.gain;
    const cs = Math.cos(a) * f.gain * v.w;
    x += v.ax * sn;
    y += v.ay * sn;
    vx += v.ax * cs;
    vy += v.ay * cs;
  }
  return { x, y, vx, vy };
}

// quaternion helpers (source, verbatim)
export type Quat = [number, number, number, number];
export const quaternion = (x: number, y: number, z: number): Quat => {
  const cx = Math.cos(x / 2);
  const sx = Math.sin(x / 2);
  const cy = Math.cos(y / 2);
  const sy = Math.sin(y / 2);
  const cz = Math.cos(z / 2);
  const sz = Math.sin(z / 2);
  return [sx * cy * cz - cx * sy * sz, cx * sy * cz + sx * cy * sz, cx * cy * sz - sx * sy * cz, cx * cy * cz + sx * sy * sz];
};
export const qMultiply = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export const slerp = (a: Quat, b: Quat, t: number): Quat => {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const target = (dot < 0 ? b.map((v) => -v) : b) as Quat;
  dot = Math.abs(dot);
  if (dot > 0.9995) {
    const mixed = a.map((v, i) => v + (target[i] - v) * t);
    const len = Math.hypot(...mixed);
    return mixed.map((v) => v / len) as Quat;
  }
  const theta = Math.acos(dot);
  const sin = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sin;
  const wb = Math.sin(t * theta) / sin;
  return a.map((v, i) => v * wa + target[i] * wb) as Quat;
};
export const toMatrix = ([x, y, z, w]: Quat): number[] => [
  1 - 2 * (y * y + z * z),
  2 * (x * y + z * w),
  2 * (x * z - y * w),
  2 * (x * y - z * w),
  1 - 2 * (x * x + z * z),
  2 * (y * z + x * w),
  2 * (x * z + y * w),
  2 * (y * z - x * w),
  1 - 2 * (x * x + y * y),
];

/** Everything the glass shader needs for one body (CSS px, y up like the source's world). */
export interface GlassBody {
  from: GlassShape;
  to: GlassShape;
  /** Eased morph progress. */
  eased: number;
  /** Screen centre (y down) and radius (CSS px). */
  x: number;
  y: number;
  size: number;
  center: [number, number, number];
  inverse: Float32Array;
  scale: number;
  bound: number;
  ripple: number;
  presence: number;
  focal: number;
  unit: number;
  /** The object unit before the perspective fit (CSS px per object unit at scale 1). */
  baseUnit: number;
  /** The spin angle (radians) the body has turned (2D stand-in). */
  spinAngle: number;
  /** Vertical / horizontal stretch and the squash direction (for the 2D stand-in). */
  stretch: number;
  dirX: number;
  dirY: number;
}

/**
 * The source's per-frame body maths, as a pure function of t: morph, idle drift / glide, stretch from
 * speed and from the trigger squashes, tilt from velocity, spin, intro scale spring and fade, the
 * orientation quaternion and the inverse matrix the shader maps the world with.
 */
export function glassBodyAt(o: {
  s: GlassSettings;
  plan: EdgeFxPlanLike | null;
  t: number;
  view: [number, number];
  /** The element's box (CSS px, y down). */
  box: { x0: number; y0: number; x1: number; y1: number };
  seed: number;
  /** Element shape: the glass's half extent in CSS px is the box itself (radius = half the longer side). */
  elementRadius?: number;
  stateless?: boolean;
}): GlassBody {
  const { s, plan, t, view, box, seed } = o;
  const morph = glassMorphAt(s, plan, t);
  const bw = box.x1 - box.x0;
  const bh = box.y1 - box.y0;
  const long = Math.max(bw, bh);
  const element = morph.to === 'element';
  // source: radius = min(size / 2, min(view) * 0.36); here size is % of the element's longer side
  const size = element ? (o.elementRadius ?? long / 2) : Math.max(4, Math.min((long * s.size) / 200, Math.min(view[0], view[1]) * 0.36));
  const ax = box.x0 + bw * (element ? 0.5 : s.posX);
  const ay = box.y0 + bh * (element ? 0.5 : s.posY);
  const horizontal = bw >= bh;
  const sweep = element ? 0 : Math.max(0, (horizontal ? bw : bh) / 2 - size * 0.5);
  const path = element ? { x: 0, y: 0, vx: 0, vy: 0 } : glassPath(s, t, size, horizontal ? sweep : 0, horizontal ? 0 : sweep, seed);
  const bx = ax + path.x;
  const by = ay + path.y;
  const speed = Math.hypot(path.vx, path.vy);
  const dirX = speed > 1 ? path.vx / speed : 1;
  const dirY = speed > 1 ? path.vy / speed : 0;
  // stretch: from the speed, plus the squash kicks (morph start -2.5 x wobble, trigger -3 x wobble)
  let stretch = 1 + Math.min(0.55, Math.max(0, speed / 1800)) * s.wobble;
  for (const st of morph.starts.slice(-4)) stretch += -2.5 * s.wobble * springKick(t - st, 13, 0.32);
  if (s.squash) for (const tr of mgTriggerTimes(plan, s.morphOn, s.every, t, 4)) stretch += -3 * s.wobble * springKick(t - tr, 13, 0.32);
  const tiltX = element ? 0 : Math.max(-0.7, Math.min(0.7, -path.vy * 0.00045)); // source tilts by the y-down velocity
  const tiltY = element ? 0 : Math.max(-0.7, Math.min(0.7, path.vx * 0.00045));
  // intro: fade in over 0.5 s and the scale spring (11, 0.52) from 0 when the element appears
  let presence = 1;
  let scale = 1;
  if (s.intro && !o.stateless) {
    const age = t - mgIntroStart(plan, s.introOn, t);
    presence = Math.min(1, Math.max(0, age / 0.5));
    scale = springStep(age, 11, 0.52);
  }
  scale = Math.max(0.001, scale);
  const eased = smoother(morph.t);
  const extent = GLASS_EXTENT[morph.from] + (GLASS_EXTENT[morph.to] - GLASS_EXTENT[morph.from]) * eased;
  const unit = size / extent;
  const spinAngle = (t * (element ? 0 : s.spin)) % (Math.PI * 2);
  const qa = quaternion(...GLASS_BASE[morph.from]);
  const qb = quaternion(...GLASS_BASE[morph.to]);
  let orientation = slerp(qa, qb, eased);
  const tumble = GLASS_SPIN[morph.from][0] + (GLASS_SPIN[morph.to][0] - GLASS_SPIN[morph.from][0]) * eased;
  const sway = GLASS_SPIN[morph.from][1] + (GLASS_SPIN[morph.to][1] - GLASS_SPIN[morph.from][1]) * eased;
  const turnY = slerp([0, 0, 0, 1], quaternion(0, spinAngle, 0), tumble);
  const turnZ = slerp([0, 0, 0, 1], quaternion(0, 0, spinAngle), sway);
  orientation = qMultiply(qMultiply(quaternion(Math.sin(t * s.spin * 0.6) * 0.18 * tumble, 0, 0), turnY), orientation);
  orientation = qMultiply(turnZ, orientation);
  orientation = qMultiply(quaternion(tiltX, tiltY, 0), orientation);
  const r = toMatrix(orientation);
  const sx = Math.max(0.2, stretch);
  const q = 1 / Math.sqrt(sx);
  const ux = dirX;
  const uy = -dirY;
  const inv = [1 / q + (1 / sx - 1 / q) * ux * ux, (1 / sx - 1 / q) * ux * uy, 0, (1 / sx - 1 / q) * ux * uy, 1 / q + (1 / sx - 1 / q) * uy * uy, 0, 0, 0, 1 / q];
  const transposeR = [r[0], r[3], r[6], r[1], r[4], r[7], r[2], r[5], r[8]];
  const focal = Math.max(view[0], view[1]) * 1.6;
  // the elevation unit: the glass's own size, or (element shape) half the element's height so thin text floats low
  const elevUnit = element ? Math.min(bw, bh) / 2 : unit;
  const height = elevUnit * (0.35 + s.elevation);
  // element shape: shrink so its outline projects exactly onto the element below (perspective magnifies by focal / (focal - height))
  const persp = element ? (focal - height) / focal : 1;
  const combined = new Float32Array(9);
  for (let col = 0; col < 3; col++)
    for (let row = 0; row < 3; row++) {
      let sum = 0;
      for (let k = 0; k < 3; k++) sum += transposeR[k * 3 + row] * inv[col * 3 + k];
      combined[col * 3 + row] = sum / (unit * persp * scale);
    }
  const minScale = Math.min(sx, q);
  const maxScale = Math.max(sx, q);
  const worldY = view[1] - by;
  const cx = view[0] / 2 + (bx - view[0] / 2) * ((focal - height) / focal);
  const cy = view[1] / 2 + (worldY - view[1] / 2) * ((focal - height) / focal);
  const ripple = morph.t < 1 ? 0.05 * s.wobble * Math.sin(Math.PI * morph.t) : 0;
  return {
    from: morph.from,
    to: morph.to,
    eased,
    x: bx,
    y: by,
    size: size * scale,
    center: [cx, cy, height],
    inverse: combined,
    scale: unit * persp * scale * minScale,
    bound: size * persp * scale * maxScale * 1.08 + 2,
    ripple,
    presence,
    focal,
    unit: unit * persp,
    baseUnit: unit,
    spinAngle,
    stretch: sx,
    dirX,
    dirY,
  };
}
