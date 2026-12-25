/**
 * typography v1-v5: shared helpers for the 3D kinetic-type styles.
 *
 * Every typography style renders from its own module (typographyV1.ts ... typographyV5.ts) and only
 * builds a SCENE here: text quads placed in 3D (per word or per letter), seen through a perspective
 * camera. The scene is drawn by one of two backends that produce the same picture:
 *
 *   - WebGL (preferred, phones included): every text quad is a textured quad from one text atlas,
 *     projected on the CPU and drawn in ONE batched draw call with real perspective-correct texture
 *     mapping; depth blur uses the atlas mip chain. The GL canvas is then drawn onto the 2D frame.
 *   - Canvas 2D (fallback: no WebGL, node harnesses): each quad is drawn from the same atlas with
 *     affine strips (1-8 vertical strips per quad, more when the perspective is strong), depth blur
 *     with a cheap pre-blurred atlas copy.
 *
 * Everything is a pure function of the lyric clock (no state that depends on frame order), so the
 * preview and the export draw the same frame and any frame can be rendered alone.
 *
 * Sections: types / module contract, math (vec3, mat4, camera, projection), easing, seeded random,
 * lyric timing, settings normalising, text atlas + layout, the scene renderer (GL + 2D), 2D effects
 * (backgrounds, vignette, bloom/glow, bokeh, particles, outlined shapes).
 */
import type { LyricLine, LyricStyleConfig } from '../../types/studio';
import { newCanvas, type ScratchCanvas, type ScratchCtx } from '../scratchCanvas';
import type { StyleEffect } from '../styleEffects';
import type { EffectSetting } from '../effectSettings';

// =================================================================================================
// Module contract
// =================================================================================================

export type TypographyStyleId = 'typography-v1' | 'typography-v2' | 'typography-v3' | 'typography-v4' | 'typography-v5';
export type TypographySettingsField = 'typographyV1' | 'typographyV2' | 'typographyV3' | 'typographyV4' | 'typographyV5';

/** One lyric word, flattened over all lines, with where it sits. */
export interface TypoWord {
  text: string;
  start: number;
  end: number;
  /** Index of its line in `lyrics`. */
  line: number;
  /** Index inside its line. */
  index: number;
  /** Index over the whole song. */
  global: number;
}

/** A colour combo (the style's palette choice). */
export interface TypoCombo {
  id: string;
  label: string;
  /** Background. */
  bg: string;
  /** Main text. */
  text: string;
  /** Accent (coloured word, shapes, glow). */
  accent: string;
}

/**
 * Everything a style's draw function gets for one frame. The draw function must paint the WHOLE
 * frame (background included) and must be a pure function of these values.
 */
export interface TypographyFrame<S> {
  /** The frame (already cleared, identity transform). Restore any state you change. */
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Lyric clock in seconds (timing offset already applied). */
  timeSec: number;
  durationSec: number;
  /** Display lyrics: whole lines as timed, each held until the next starts, curse words masked when Censor is on. */
  lyrics: LyricLine[];
  /** The same words flattened in order (handy for word-by-word styles). */
  words: TypoWord[];
  /** This style's own settings, normalised (every key present and in range). */
  settings: S;
  /** settings.seed, for seeded randomness (rnd / hash01 below). */
  seed: number;
  /** The palette resolved from settings.combo. */
  colors: TypoCombo;
  /** The whole style config, read-only (top-level things like aspectRatio). */
  style: LyricStyleConfig;
  /** True while exporting (draw at full quality; never skip work). */
  exporting: boolean;
  /** The imported background video / photo, if the style wants one (may be null). */
  backdrop: CanvasImageSource | null;
}

/**
 * What every typographyVN.ts exports as `TYPOGRAPHY_VN` (the shared wiring only reads this object).
 * `effects` / `effectSettings` use the shapes of styleEffects.ts / effectSettings.ts (plain data).
 */
export interface TypographyStyleModule<S extends TypoBaseSettings> {
  id: TypographyStyleId;
  /** Nested settings field on LyricStyleConfig. */
  field: TypographySettingsField;
  label: string;
  defaults: S;
  combos: readonly TypoCombo[];
  /** Normalise a saved (partial, maybe old or broken) settings object. */
  settings: (style: Pick<LyricStyleConfig, TypographySettingsField> | null | undefined) => S;
  /** CSS font strings to load before drawing (document.fonts.load). */
  fontLoads: readonly string[];
  /** Effect switches shown for this style (Style tab Effects). */
  effects: StyleEffect[];
  /** Settings under each effect switch, by effect id. */
  effectSettings: Record<string, EffectSetting[]>;
  /** Paint one frame. */
  draw: (frame: TypographyFrame<S>) => void;
}

/** The settings every typography style has (the minimal settings hook). */
export interface TypoBaseSettings {
  /** Settings version (internal). */
  v: number;
  /** Colour combo id. */
  combo: string;
  /** Overall motion / effect intensity, 0-200 %. */
  intensity: number;
  /** Seed for every random choice (internal; a Reroll button may change it). */
  seed: number;
}

// =================================================================================================
// Math: vec3, mat4 (column-major, WebGL layout), camera, projection
// =================================================================================================

export type Vec3 = [number, number, number];
export type Mat4 = Float32Array;

export const v3 = {
  of: (x = 0, y = 0, z = 0): Vec3 => [x, y, z],
  add: (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a: Vec3): number => Math.hypot(a[0], a[1], a[2]),
  norm: (a: Vec3): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  lerp: (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
};

export const m4 = {
  identity(): Mat4 {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  },
  /** a * b (apply b first, then a). */
  mul(a: Mat4, b: Mat4): Mat4 {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return o;
  },
  /** Multiply left to right: chain(A, B, C) = A * B * C (C applies first). */
  chain(...ms: Mat4[]): Mat4 {
    let o = ms[0] ?? m4.identity();
    for (let i = 1; i < ms.length; i++) o = m4.mul(o, ms[i]);
    return o;
  },
  translate(x: number, y: number, z: number): Mat4 {
    const m = m4.identity();
    m[12] = x;
    m[13] = y;
    m[14] = z;
    return m;
  },
  scale(x: number, y = x, z = x): Mat4 {
    const m = m4.identity();
    m[0] = x;
    m[5] = y;
    m[10] = z;
    return m;
  },
  rotateX(a: number): Mat4 {
    const m = m4.identity();
    const c = Math.cos(a);
    const s = Math.sin(a);
    m[5] = c;
    m[6] = s;
    m[9] = -s;
    m[10] = c;
    return m;
  },
  rotateY(a: number): Mat4 {
    const m = m4.identity();
    const c = Math.cos(a);
    const s = Math.sin(a);
    m[0] = c;
    m[2] = -s;
    m[8] = s;
    m[10] = c;
    return m;
  },
  rotateZ(a: number): Mat4 {
    const m = m4.identity();
    const c = Math.cos(a);
    const s = Math.sin(a);
    m[0] = c;
    m[1] = s;
    m[4] = -s;
    m[5] = c;
    return m;
  },
  /**
   * Translate * rotateY * rotateX * rotateZ * scale: the usual way to place an object.
   * Angles in radians; `scale` a number or [x, y, z].
   */
  trs(pos: Vec3, rot: Vec3 = [0, 0, 0], scale: number | Vec3 = 1): Mat4 {
    const s = typeof scale === 'number' ? ([scale, scale, scale] as Vec3) : scale;
    return m4.chain(m4.translate(pos[0], pos[1], pos[2]), m4.rotateY(rot[1]), m4.rotateX(rot[0]), m4.rotateZ(rot[2]), m4.scale(s[0], s[1], s[2]));
  },
  /** OpenGL perspective (fovY in radians), right-handed, camera looks down -z. */
  perspective(fovY: number, aspect: number, near: number, far: number): Mat4 {
    const f = 1 / Math.tan(fovY / 2);
    const m = new Float32Array(16);
    m[0] = f / aspect;
    m[5] = f;
    m[10] = (far + near) / (near - far);
    m[11] = -1;
    m[14] = (2 * far * near) / (near - far);
    return m;
  },
  lookAt(eye: Vec3, target: Vec3, up: Vec3 = [0, 1, 0]): Mat4 {
    const z = v3.norm(v3.sub(eye, target));
    let x = v3.cross(up, z);
    if (v3.len(x) < 1e-6) x = v3.cross([0, 0, 1], z);
    x = v3.norm(x);
    const y = v3.cross(z, x);
    const m = new Float32Array(16);
    m[0] = x[0];
    m[4] = x[1];
    m[8] = x[2];
    m[1] = y[0];
    m[5] = y[1];
    m[9] = y[2];
    m[2] = z[0];
    m[6] = z[1];
    m[10] = z[2];
    m[12] = -v3.dot(x, eye);
    m[13] = -v3.dot(y, eye);
    m[14] = -v3.dot(z, eye);
    m[15] = 1;
    return m;
  },
  /** m * [x, y, z, 1] -> [x, y, z, w]. */
  apply(m: Mat4, p: Vec3): [number, number, number, number] {
    const [x, y, z] = p;
    return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], m[3] * x + m[7] * y + m[11] * z + m[15]];
  },
};

/**
 * A perspective camera. World units are arbitrary; a convenient convention (used by the helpers'
 * defaults) is: the camera at z = +10 looking at the origin with fov 40 deg sees a frame about
 * 7.3 units tall at z = 0.
 */
export interface Camera {
  pos: Vec3;
  target: Vec3;
  up?: Vec3;
  /** Vertical field of view in degrees. */
  fov: number;
  near?: number;
  far?: number;
  /** Roll around the view axis, radians (Dutch angle). */
  roll?: number;
}

export const DEFAULT_CAMERA: Camera = { pos: [0, 0, 10], target: [0, 0, 0], fov: 40, near: 0.1, far: 200 };

export interface CameraMatrices {
  view: Mat4;
  proj: Mat4;
  viewProj: Mat4;
  width: number;
  height: number;
}

export function cameraMatrices(cam: Camera, width: number, height: number): CameraMatrices {
  let view = m4.lookAt(cam.pos, cam.target, cam.up ?? [0, 1, 0]);
  if (cam.roll) view = m4.mul(m4.rotateZ(cam.roll), view);
  const proj = m4.perspective((cam.fov * Math.PI) / 180, width / Math.max(1, height), cam.near ?? 0.1, cam.far ?? 200);
  return { view, proj, viewProj: m4.mul(proj, view), width, height };
}

/** World height visible at distance `dist` in front of a camera with this fov (degrees). */
export function visibleHeightAt(fovDeg: number, dist: number): number {
  return 2 * dist * Math.tan((fovDeg * Math.PI) / 360);
}

export interface Projected {
  /** Pixels. */
  x: number;
  y: number;
  /** Distance in front of the camera (view-space depth, > 0 when visible). */
  depth: number;
  /** Clip w (for perspective-correct work). */
  w: number;
  /** Pixels per world unit at this depth (for sizing 2D things like glows or particles). */
  pxPerUnit: number;
  visible: boolean;
}

/** Project a world point to pixels. */
export function project(cm: CameraMatrices, p: Vec3): Projected {
  const [x, y, , w] = m4.apply(cm.viewProj, p);
  const visible = w > 1e-4;
  const iw = 1 / (visible ? w : 1e-4);
  return {
    x: (x * iw * 0.5 + 0.5) * cm.width,
    y: (1 - (y * iw * 0.5 + 0.5)) * cm.height,
    depth: w,
    w,
    pxPerUnit: (cm.proj[5] * 0.5 * cm.height) * iw,
    visible,
  };
}

// =================================================================================================
// Easing and small numeric helpers
// =================================================================================================

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const invLerp = (a: number, b: number, v: number) => (b === a ? 0 : (v - a) / (b - a));
/** Map v from [a0, a1] to [b0, b1], clamped. */
export const remap = (v: number, a0: number, a1: number, b0: number, b1: number) => lerp(b0, b1, clamp01(invLerp(a0, a1, v)));
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01(invLerp(a, b, v));
  return t * t * (3 - 2 * t);
};
export const deg = (d: number) => (d * Math.PI) / 180;

/** Easing functions on t in [0, 1] (input clamped). */
export const ease = {
  linear: (t: number) => clamp01(t),
  inQuad: (t: number) => clamp01(t) ** 2,
  outQuad: (t: number) => 1 - (1 - clamp01(t)) ** 2,
  inOutQuad: (t: number) => ((t = clamp01(t)) < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
  inCubic: (t: number) => clamp01(t) ** 3,
  outCubic: (t: number) => 1 - (1 - clamp01(t)) ** 3,
  inOutCubic: (t: number) => ((t = clamp01(t)) < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
  outQuart: (t: number) => 1 - (1 - clamp01(t)) ** 4,
  inExpo: (t: number) => ((t = clamp01(t)) === 0 ? 0 : 2 ** (10 * t - 10)),
  outExpo: (t: number) => ((t = clamp01(t)) === 1 ? 1 : 1 - 2 ** (-10 * t)),
  inOutExpo: (t: number) => {
    t = clamp01(t);
    if (t === 0 || t === 1) return t;
    return t < 0.5 ? 2 ** (20 * t - 10) / 2 : (2 - 2 ** (-20 * t + 10)) / 2;
  },
  outSine: (t: number) => Math.sin((clamp01(t) * Math.PI) / 2),
  inOutSine: (t: number) => -(Math.cos(Math.PI * clamp01(t)) - 1) / 2,
  /** Overshoots then settles (s = overshoot amount, 1.7 classic). */
  outBack: (t: number, s = 1.70158) => {
    t = clamp01(t) - 1;
    return 1 + (s + 1) * t ** 3 + s * t ** 2;
  },
  outElastic: (t: number) => {
    t = clamp01(t);
    if (t === 0 || t === 1) return t;
    return 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
  },
};

/**
 * Closed-form damped spring from 0 to 1: position after `t` seconds (no state, so it is safe for
 * pure-of-time rendering). freq in Hz, damping 0..1 (1 = no overshoot).
 */
export function spring(t: number, freq = 3, damping = 0.5): number {
  if (t <= 0) return 0;
  const w = 2 * Math.PI * freq;
  const z = clamp(damping, 0.01, 0.999);
  const wd = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
}

/** Progress 0..1 of [start, start + dur] at time t. */
export const progress = (t: number, start: number, dur: number) => (dur <= 0 ? (t >= start ? 1 : 0) : clamp01((t - start) / dur));

// =================================================================================================
// Seeded random (deterministic: same seed + same keys = same number, any frame order)
// =================================================================================================

/** Hash of a seed and up to 3 integer keys to [0, 1). */
export function hash01(seed: number, a = 0, b = 0, c = 0): number {
  let h = (seed | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (a | 0), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13) ^ (b | 0), 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16) ^ (c | 0), 0x27d4eb2f);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** A small seeded generator (mulberry32): rnd() in [0, 1), plus range / pick / sign helpers. */
export function rnd(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (a: number, b: number) => a + (b - a) * next(),
    int: (a: number, b: number) => Math.floor(a + (b - a + 1) * next()),
    pick: <T>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length) % arr.length],
    sign: () => (next() < 0.5 ? -1 : 1),
  };
}

/** Smooth 1D value noise in [-1, 1] (for camera shake, drift). */
export function noise1(seed: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return lerp(hash01(seed, i) * 2 - 1, hash01(seed, i + 1) * 2 - 1, u);
}

// =================================================================================================
// Lyric timing
// =================================================================================================

export function flattenWords(lyrics: readonly LyricLine[]): TypoWord[] {
  const out: TypoWord[] = [];
  lyrics.forEach((line, li) => {
    (line.words || []).forEach((w, wi) => {
      out.push({ text: w.text, start: w.start, end: w.end, line: li, index: wi, global: out.length });
    });
  });
  return out;
}

/** Index of the line on screen at t (the last line that has started), -1 before the first. */
export function lineIndexAt(lyrics: readonly LyricLine[], t: number): number {
  let idx = -1;
  for (let i = 0; i < lyrics.length; i++) {
    if (lyrics[i].start <= t) idx = i;
    else break;
  }
  return idx;
}

/** Index of the latest word that has started by t, -1 before the first. */
export function wordIndexAt(words: readonly TypoWord[], t: number): number {
  let lo = 0;
  let hi = words.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** When the line after `li` starts (or its own end + hold when it is the last). */
export function lineUntil(lyrics: readonly LyricLine[], li: number, hold = 1.5): number {
  return lyrics[li + 1]?.start ?? (lyrics[li] ? lyrics[li].end + hold : 0);
}

// =================================================================================================
// Settings normalising
// =================================================================================================

/** Numeric ranges and string choices for normaliseSettings. */
export type TypoSpec<S> = Partial<Record<keyof S, readonly [number, number] | readonly string[]>>;

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Normalise a saved settings object against defaults: each key takes the saved value when it has
 * the default's type and (per spec) is in range / one of the choices, else the default. Numbers are
 * clamped into their [min, max]; strings that look like '#rrggbb' must be hex colours; unknown keys
 * are dropped. `combo` must be one of `combos` (or 'custom').
 */
export function normaliseSettings<S extends TypoBaseSettings>(raw: unknown, defaults: S, spec: TypoSpec<S>, combos: readonly TypoCombo[]): S {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...defaults } as Record<string, unknown>;
  for (const k of Object.keys(defaults)) {
    const d = (defaults as unknown as Record<string, unknown>)[k];
    const v = r[k];
    const sp = spec[k as keyof S];
    if (typeof d === 'number') {
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = sp && typeof sp[0] === 'number' ? clamp(v, sp[0] as number, sp[1] as number) : v;
    } else if (typeof d === 'boolean') {
      if (typeof v === 'boolean') out[k] = v;
    } else if (typeof d === 'string') {
      if (typeof v !== 'string') continue;
      if (HEX.test(d)) {
        if (HEX.test(v)) out[k] = v;
      } else if (sp && typeof sp[0] === 'string') {
        if ((sp as readonly string[]).includes(v)) out[k] = v;
      } else out[k] = v;
    }
  }
  if (!(out.combo === 'custom' || combos.some((c) => c.id === out.combo))) out.combo = defaults.combo;
  out.v = defaults.v;
  return out as S;
}

/** The palette for a settings object (falls back to the first combo). */
export function comboColors(combos: readonly TypoCombo[], id: string): TypoCombo {
  return combos.find((c) => c.id === id) ?? combos[0];
}

// =================================================================================================
// Fonts, text atlas and layout
// =================================================================================================

/** A font face for atlas text. */
export interface TypoFont {
  family: string;
  weight?: number | string;
  italic?: boolean;
}

/** CSS font string at a pixel size. */
export function cssFont(f: TypoFont, px: number): string {
  return `${f.italic ? 'italic ' : ''}${f.weight ?? 400} ${Math.round(px)}px "${f.family}"`;
}

let measureCtx: ScratchCtx | null = null;
function mctx(): ScratchCtx | null {
  if (!measureCtx) {
    const c = newCanvas(8, 8);
    measureCtx = (c?.getContext('2d') as ScratchCtx | null) ?? null;
  }
  return measureCtx;
}

const measureCache = new Map<string, number>();
/** Advance width of `text` in em (width / font size), cached. */
export function measureEm(text: string, font: TypoFont): number {
  const key = `${font.family}|${font.weight}|${font.italic ? 1 : 0}|${text}`;
  const hit = measureCache.get(key);
  if (hit !== undefined) return hit;
  const c = mctx();
  let w = text.length * 0.55;
  if (c) {
    c.font = cssFont(font, 100);
    w = c.measureText(text).width / 100;
  }
  if (measureCache.size > 4000) measureCache.clear();
  measureCache.set(key, w);
  return w;
}

/** Letters of a word with their x offset (em, from the word's left edge) and width (em). */
export interface LetterBox {
  char: string;
  x: number;
  width: number;
}

/** Per-letter layout (kerning-aware: x_i = width of the prefix). */
export function layoutLetters(text: string, font: TypoFont): LetterBox[] {
  const out: LetterBox[] = [];
  const chars = Array.from(text);
  let prefix = '';
  let x = 0;
  for (const ch of chars) {
    prefix += ch;
    const nx = measureEm(prefix, font);
    out.push({ char: ch, x, width: nx - x });
    x = nx;
  }
  return out;
}

interface AtlasEntry {
  /** Pixel rect in the atlas (including padding). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Padding around the text box (px), for glow / blur bleed. */
  pad: number;
  /** Raster px size of the em. */
  px: number;
  /** Text box (without padding) in em: width, ascent and descent from the middle line. */
  wEm: number;
  stamp: number;
}

const ATLAS_SIZE = 2048;
/** Raster size of the em in the atlas: big enough for full-screen words on phones. */
export const ATLAS_EM_PX = 160;

/**
 * One shared text atlas (white text on transparent; tinted when drawn). Shelf packed; when full it
 * is wiped and refilled on demand (a scene uses far fewer glyph runs than fit).
 */
class TextAtlas {
  canvas: ScratchCanvas | null = null;
  ctx: ScratchCtx | null = null;
  entries = new Map<string, AtlasEntry>();
  shelfX = 0;
  shelfY = 0;
  shelfH = 0;
  /** Bumped when pixels change (GL re-uploads). */
  version = 0;
  /** Bumped when wiped (GL drops its copy). */
  generation = 0;
  stamp = 0;

  private ensure(): boolean {
    if (this.ctx) return true;
    this.canvas = newCanvas(ATLAS_SIZE, ATLAS_SIZE);
    this.ctx = (this.canvas?.getContext('2d') as ScratchCtx | null) ?? null;
    return Boolean(this.ctx);
  }

  private wipe() {
    this.entries.clear();
    this.shelfX = this.shelfY = this.shelfH = 0;
    this.ctx?.clearRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
    this.generation++;
    this.version++;
  }

  get(text: string, font: TypoFont, outline = 0): AtlasEntry | null {
    if (!this.ensure()) return null;
    const key = `${font.family}|${font.weight}|${font.italic ? 1 : 0}|${outline}|${text}`;
    const hit = this.entries.get(key);
    if (hit) {
      hit.stamp = ++this.stamp;
      return hit;
    }
    const px = ATLAS_EM_PX;
    const wEm = Math.max(0.05, measureEm(text, font));
    const pad = Math.ceil(px * 0.25);
    const w = Math.min(ATLAS_SIZE, Math.ceil(wEm * px) + pad * 2);
    const h = Math.ceil(px * 1.5) + pad * 2;
    if (this.shelfX + w > ATLAS_SIZE) {
      this.shelfX = 0;
      this.shelfY += this.shelfH;
      this.shelfH = 0;
    }
    if (this.shelfY + h > ATLAS_SIZE) this.wipe();
    const e: AtlasEntry = { x: this.shelfX, y: this.shelfY, w, h, pad, px, wEm, stamp: ++this.stamp };
    this.shelfX += w;
    this.shelfH = Math.max(this.shelfH, h);
    const c = this.ctx!;
    c.save();
    c.beginPath();
    c.rect(e.x, e.y, e.w, e.h);
    c.clip();
    c.font = cssFont(font, px);
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    const scale = Math.min(1, (w - pad * 2) / (wEm * px));
    c.translate(e.x + pad, e.y + e.h / 2);
    c.scale(scale, 1);
    if (outline > 0) {
      c.strokeStyle = '#fff';
      c.lineWidth = outline * px;
      c.lineJoin = 'round';
      c.strokeText(text, 0, 0);
    } else {
      c.fillStyle = '#fff';
      c.fillText(text, 0, 0);
    }
    c.restore();
    this.entries.set(key, e);
    this.version++;
    return e;
  }
}

const atlas = new TextAtlas();

/** Drop every cached raster (call after fonts finish loading so text re-rasterises in the real face). */
export function resetTextCache(): void {
  measureCache.clear();
  atlas.entries.clear();
  atlas.shelfX = atlas.shelfY = atlas.shelfH = 0;
  atlas.ctx?.clearRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  atlas.generation++;
  atlas.version++;
  blurAtlas.version = -1;
}

// =================================================================================================
// Scene: text quads in 3D
// =================================================================================================

/**
 * One run of text (a word, a letter, a line) on a plane in 3D.
 *
 * Local text space: x to the right, y up, the text box centred on the origin (or left/right aligned
 * at x = 0) and 1 unit = the font's em (so `size` world units tall per em after `model`). The plane
 * faces +z (towards a default camera).
 */
export interface TextQuad {
  text: string;
  font: TypoFont;
  /** World size of the em. */
  size: number;
  /** Places the text plane in the world (m4.trs(...)). */
  model: Mat4;
  /** CSS colour ('#rrggbb'). */
  color: string;
  /** 0..1. */
  alpha?: number;
  /** Horizontal anchor of the text box at the origin. Default 'center'. */
  align?: 'left' | 'center' | 'right';
  /** Horizontal squash / stretch of the glyphs (1 = as designed). */
  stretchX?: number;
  /** Depth / defocus blur 0..1 (0 sharp). */
  blur?: number;
  /** Outline only (stroke width as a fraction of the em, e.g. 0.03). 0 = filled. */
  outline?: number;
  /**
   * Extrusion by stacked layers behind the face, along the plane's local -z: `depth` in em,
   * `layers` copies (8-24 looks solid), side colour fading from `color` (near the face) to `back`.
   */
  extrude?: { depth: number; layers?: number; color: string; back?: string };
  /** Glow drawn behind the text (2D shadow pass after the scene): colour + radius in em. */
  glow?: { color: string; size: number; alpha?: number };
  /** Draw order tiebreak (higher draws later). Quads are otherwise sorted far-to-near. */
  layer?: number;
}

/** Corners of a quad's text box in world space: [top-left, top-right, bottom-right, bottom-left]. */
export function quadCorners(q: TextQuad, e: { w: number; h: number; pad: number; px: number }, zLocal = 0): Vec3[] {
  const s = q.size / e.px; // world units per atlas px
  const sx = s * (q.stretchX ?? 1);
  const halfW = (e.w / 2) * sx;
  const halfH = (e.h / 2) * s;
  const textW = (e.w - e.pad * 2) * sx;
  const cx = q.align === 'left' ? textW / 2 : q.align === 'right' ? -textW / 2 : 0;
  const pts: Vec3[] = [
    [cx - halfW, halfH, zLocal],
    [cx + halfW, halfH, zLocal],
    [cx + halfW, -halfH, zLocal],
    [cx - halfW, -halfH, zLocal],
  ];
  return pts.map((p) => {
    const r = m4.apply(q.model, p);
    return [r[0], r[1], r[2]] as Vec3;
  });
}

/** World centre of a quad (its local origin). */
export function quadOrigin(q: TextQuad): Vec3 {
  return [q.model[12], q.model[13], q.model[14]];
}

/** Width of a text run in world units at this em size. */
export function textWidth(text: string, font: TypoFont, size: number): number {
  return measureEm(text, font) * size;
}

/**
 * Split a word into per-letter quads laid out like the word (centred on the word's origin), each
 * placed by `place(letter, i, localX)` which returns the letter's model matrix given its centre x
 * in em relative to the word centre. Use it for letters that fly / scatter / assemble.
 */
export function letterQuads(base: Omit<TextQuad, 'text' | 'model' | 'align'>, text: string, place: (l: LetterBox, i: number, xEm: number) => { model: Mat4; alpha?: number; blur?: number } | null): TextQuad[] {
  const letters = layoutLetters(text, base.font);
  const total = letters.length ? letters[letters.length - 1].x + letters[letters.length - 1].width : 0;
  const out: TextQuad[] = [];
  letters.forEach((l, i) => {
    if (!l.char.trim()) return;
    const xEm = (l.x + l.width / 2 - total / 2) * (base.stretchX ?? 1);
    const p = place(l, i, xEm);
    if (!p) return;
    out.push({ ...base, text: l.char, model: p.model, align: 'center', alpha: p.alpha ?? base.alpha, blur: p.blur ?? base.blur });
  });
  return out;
}

/** Depth fade: 1 at `near` and closer, 0 at `far` and beyond (smooth). */
export function depthFade(depth: number, near: number, far: number): number {
  return 1 - smoothstep(near, far, depth);
}

/** Depth blur 0..1 from the distance to a focus plane (`range` = distance where blur is full). */
export function depthBlur(depth: number, focus: number, range: number): number {
  return clamp01(Math.abs(depth - focus) / Math.max(1e-3, range));
}

// ---- expanded draw list (after extrusion) --------------------------------------------------------

interface DrawItem {
  e: AtlasEntry;
  corners: Projected[];
  rgb: [number, number, number];
  alpha: number;
  blur: number;
  depth: number;
  layer: number;
  order: number;
  q: TextQuad;
}

function parseHex(c: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return [255, 255, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mixHex(a: string, b: string, t: number): string {
  const A = parseHex(a);
  const B = parseHex(b);
  const c = A.map((v, i) => Math.round(lerp(v, B[i], clamp01(t))));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function buildDrawList(quads: readonly TextQuad[], cm: CameraMatrices): DrawItem[] {
  const items: DrawItem[] = [];
  let order = 0;
  for (const q of quads) {
    const a = q.alpha ?? 1;
    if (a <= 0.003 || !q.text) continue;
    const e = atlas.get(q.text, q.font, q.outline ?? 0);
    if (!e) continue;
    const push = (zLocalEm: number, color: string, alpha: number, extraLayer: number) => {
      const pts = quadCorners(q, e, zLocalEm);
      const proj = pts.map((p) => project(cm, p));
      if (proj.every((p) => !p.visible)) return;
      const depth = (proj[0].depth + proj[1].depth + proj[2].depth + proj[3].depth) / 4;
      items.push({ e, corners: proj, rgb: parseHex(color), alpha, blur: clamp01(q.blur ?? 0), depth, layer: (q.layer ?? 0) + extraLayer, order: order++, q });
    };
    if (q.extrude && q.extrude.depth > 0) {
      const n = Math.max(2, Math.min(48, Math.round(q.extrude.layers ?? 14)));
      for (let i = n; i >= 1; i--) {
        const f = i / n;
        // local z is in model units: q.size per em, so depth in em -> z = -depth * size / scale; the
        // model matrix already carries scale, so z in local units = -depth * size
        push(-q.extrude.depth * q.size * f, mixHex(q.extrude.color, q.extrude.back ?? q.extrude.color, f), a, 0);
      }
    }
    push(0, q.color, a, 0.5);
  }
  // far to near; within the same object keep build order (extrusion back to front, then the face)
  items.sort((x, y) => x.layer - y.layer || y.depth - x.depth || x.order - y.order);
  return items;
}

// ---- WebGL backend ---------------------------------------------------------------------------------

const VS_GL = `
attribute vec4 a_pos;
attribute vec2 a_uv;
attribute vec4 a_col;
attribute float a_blur;
varying vec2 v_uv;
varying vec4 v_col;
varying float v_blur;
void main() {
  v_uv = a_uv;
  v_col = a_col;
  v_blur = a_blur;
  gl_Position = a_pos;
}`;

const FS_GL = `
precision mediump float;
uniform sampler2D u_tex;
varying vec2 v_uv;
varying vec4 v_col;
varying float v_blur;
void main() {
  float a = texture2D(u_tex, v_uv, v_blur * 5.0).a;
  gl_FragColor = vec4(v_col.rgb * v_col.a * a, v_col.a * a);
}`;

interface GlState {
  canvas: ScratchCanvas;
  gl: WebGLRenderingContext;
  prog: WebGLProgram;
  buf: WebGLBuffer;
  tex: WebGLTexture;
  loc: { pos: number; uv: number; col: number; blur: number };
  atlasVersion: number;
  lost: boolean;
}

let glState: GlState | null = null;
let glDisabled = false;

/** Force the 2D backend (tests, comparisons). */
export const typoRenderOptions = { forceCanvas2D: false };

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return null;
  return s;
}

function getGl(): GlState | null {
  if (glDisabled || typoRenderOptions.forceCanvas2D) return null;
  if (glState && !glState.lost && !glState.gl.isContextLost()) return glState;
  try {
    let canvas: ScratchCanvas | null = null;
    if (typeof document !== 'undefined') canvas = document.createElement('canvas');
    else if (typeof OffscreenCanvas !== 'undefined') canvas = new OffscreenCanvas(8, 8);
    if (!canvas) {
      glDisabled = true;
      return null;
    }
    const opts = { alpha: true, premultipliedAlpha: true, antialias: true, depth: false, stencil: false, preserveDrawingBuffer: true };
    const gl = (canvas.getContext('webgl', opts) ?? canvas.getContext('experimental-webgl' as 'webgl', opts)) as WebGLRenderingContext | null;
    if (!gl) {
      glDisabled = true;
      return null;
    }
    const vs = compile(gl, gl.VERTEX_SHADER, VS_GL);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FS_GL);
    const prog = gl.createProgram();
    const buf = gl.createBuffer();
    const tex = gl.createTexture();
    if (!vs || !fs || !prog || !buf || !tex) {
      glDisabled = true;
      return null;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      glDisabled = true;
      return null;
    }
    const st: GlState = {
      canvas,
      gl,
      prog,
      buf,
      tex,
      loc: { pos: gl.getAttribLocation(prog, 'a_pos'), uv: gl.getAttribLocation(prog, 'a_uv'), col: gl.getAttribLocation(prog, 'a_col'), blur: gl.getAttribLocation(prog, 'a_blur') },
      atlasVersion: -1,
      lost: false,
    };
    (canvas as HTMLCanvasElement).addEventListener?.(
      'webglcontextlost',
      (ev: Event) => {
        ev.preventDefault();
        st.lost = true;
        glState = null;
      },
      { once: true }
    );
    glState = st;
    return st;
  } catch {
    glDisabled = true;
    return null;
  }
}

/** True when the WebGL scene backend can run here. */
export function isTypoGlAvailable(): boolean {
  return Boolean(getGl());
}

const FLOATS_PER_VERT = 4 + 2 + 4 + 1;

function drawGl(items: DrawItem[], W: number, H: number): ScratchCanvas | null {
  const st = getGl();
  if (!st || !atlas.canvas) return null;
  const { gl } = st;
  if (st.canvas.width !== W || st.canvas.height !== H) {
    st.canvas.width = W;
    st.canvas.height = H;
  }
  gl.viewport(0, 0, W, H);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  if (!items.length) return st.canvas;
  gl.useProgram(st.prog);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, st.tex);
  if (st.atlasVersion !== atlas.version) {
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas as TexImageSource);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    st.atlasVersion = atlas.version;
  }
  gl.uniform1i(gl.getUniformLocation(st.prog, 'u_tex'), 0);
  const data = new Float32Array(items.length * 6 * FLOATS_PER_VERT);
  let o = 0;
  const inv = 1 / ATLAS_SIZE;
  for (const it of items) {
    const { e } = it;
    const u0 = e.x * inv;
    const v0 = e.y * inv;
    const u1 = (e.x + e.w) * inv;
    const v1 = (e.y + e.h) * inv;
    const uv = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
    const r = it.rgb[0] / 255;
    const g = it.rgb[1] / 255;
    const b = it.rgb[2] / 255;
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const p = it.corners[k];
      // back to clip space from pixels, keeping w for perspective-correct interpolation
      const w = Math.max(1e-4, p.w);
      data[o++] = ((p.x / W) * 2 - 1) * w;
      data[o++] = (1 - (p.y / H) * 2) * w;
      data[o++] = 0;
      data[o++] = w;
      data[o++] = uv[k][0];
      data[o++] = uv[k][1];
      data[o++] = r;
      data[o++] = g;
      data[o++] = b;
      data[o++] = it.alpha;
      data[o++] = it.blur;
    }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, st.buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  const stride = FLOATS_PER_VERT * 4;
  const { loc } = st;
  gl.enableVertexAttribArray(loc.pos);
  gl.vertexAttribPointer(loc.pos, 4, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(loc.uv);
  gl.vertexAttribPointer(loc.uv, 2, gl.FLOAT, false, stride, 16);
  gl.enableVertexAttribArray(loc.col);
  gl.vertexAttribPointer(loc.col, 4, gl.FLOAT, false, stride, 24);
  gl.enableVertexAttribArray(loc.blur);
  gl.vertexAttribPointer(loc.blur, 1, gl.FLOAT, false, stride, 40);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.drawArrays(gl.TRIANGLES, 0, items.length * 6);
  return st.canvas;
}

// ---- Canvas 2D backend -----------------------------------------------------------------------------

/** A pre-blurred copy of the atlas for the 2D backend's depth blur. */
const blurAtlas: { canvas: ScratchCanvas | null; version: number } = { canvas: null, version: -1 };

function blurredAtlas(): ScratchCanvas | null {
  if (!atlas.canvas) return null;
  if (blurAtlas.version === atlas.version && blurAtlas.canvas) return blurAtlas.canvas;
  // downscale x4 then back up: a cheap, portable blur (no ctx.filter needed)
  const small = newCanvas(ATLAS_SIZE / 4, ATLAS_SIZE / 4);
  const sc = small?.getContext('2d') as ScratchCtx | null;
  if (!blurAtlas.canvas) blurAtlas.canvas = newCanvas(ATLAS_SIZE, ATLAS_SIZE);
  const bc = blurAtlas.canvas?.getContext('2d') as ScratchCtx | null;
  if (!small || !sc || !bc) return null;
  sc.imageSmoothingEnabled = true;
  sc.clearRect(0, 0, small.width, small.height);
  sc.drawImage(atlas.canvas as CanvasImageSource, 0, 0, small.width, small.height);
  bc.clearRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  bc.imageSmoothingEnabled = true;
  bc.drawImage(small as CanvasImageSource, 0, 0, ATLAS_SIZE, ATLAS_SIZE);
  blurAtlas.version = atlas.version;
  return blurAtlas.canvas;
}

/** Tinted copies of atlas rects are expensive; tint per item through a small reusable canvas. */
let tintCanvas: ScratchCanvas | null = null;

function tinted(src: ScratchCanvas, e: AtlasEntry, rgb: [number, number, number]): ScratchCanvas | null {
  if (!tintCanvas || tintCanvas.width < e.w || tintCanvas.height < e.h) tintCanvas = newCanvas(Math.max(e.w, tintCanvas?.width ?? 0), Math.max(e.h, tintCanvas?.height ?? 0));
  const c = tintCanvas?.getContext('2d') as ScratchCtx | null;
  if (!tintCanvas || !c) return null;
  c.save();
  c.globalCompositeOperation = 'copy';
  c.drawImage(src as CanvasImageSource, e.x, e.y, e.w, e.h, 0, 0, e.w, e.h);
  c.globalCompositeOperation = 'source-in';
  c.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
  c.fillRect(0, 0, e.w, e.h);
  c.restore();
  return tintCanvas;
}

/**
 * Draw one projected quad with affine strips. The source rect is split into `n` vertical strips; each
 * strip's top-left / top-right / bottom-left corners (bilinear on the projected corners) define its
 * affine map. n grows with how far the projection is from a parallelogram.
 */
function drawQuad2D(ctx: CanvasRenderingContext2D, img: ScratchCanvas, sx: number, sy: number, sw: number, sh: number, c: Projected[]) {
  const [p0, p1, p2, p3] = c;
  const dev = Math.hypot(p0.x + p2.x - p1.x - p3.x, p0.y + p2.y - p1.y - p3.y);
  const size = Math.max(1, Math.hypot(p1.x - p0.x, p1.y - p0.y));
  const n = clamp(Math.ceil((dev / size) * 12), 1, 8);
  const at = (u: number, v: number) => {
    // bilinear (good enough inside a strip)
    const tx = lerp(p0.x, p1.x, u);
    const ty = lerp(p0.y, p1.y, u);
    const bx = lerp(p3.x, p2.x, u);
    const by = lerp(p3.y, p2.y, u);
    return { x: lerp(tx, bx, v), y: lerp(ty, by, v) };
  };
  for (let i = 0; i < n; i++) {
    const u0 = i / n;
    const u1 = (i + 1) / n;
    const a = at(u0, 0);
    const b = at(u1, 0);
    const d = at(u0, 1);
    const stripW = sw / n;
    const overlap = n > 1 ? 0.6 : 0;
    const ssx = sx + i * stripW;
    // map (0,0)->a, (stripW,0)->b, (0,sh)->d
    const m11 = (b.x - a.x) / stripW;
    const m12 = (b.y - a.y) / stripW;
    const m21 = (d.x - a.x) / sh;
    const m22 = (d.y - a.y) / sh;
    ctx.setTransform(m11, m12, m21, m22, a.x, a.y);
    ctx.drawImage(img as CanvasImageSource, ssx, sy, stripW + (i < n - 1 ? overlap : 0), sh, 0, 0, stripW + (i < n - 1 ? overlap : 0), sh);
  }
}

function draw2D(ctx: CanvasRenderingContext2D, items: DrawItem[]) {
  if (!atlas.canvas) return;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  for (const it of items) {
    if (it.corners.some((p) => !p.visible)) continue;
    const src = it.blur > 0.35 ? (blurredAtlas() ?? atlas.canvas) : atlas.canvas;
    const t = tinted(src, it.e, it.rgb);
    if (!t) continue;
    ctx.globalAlpha = clamp01(it.alpha);
    drawQuad2D(ctx, t, 0, 0, it.e.w, it.e.h, it.corners);
  }
  ctx.restore();
}

// ---- glows (shared by both backends: a 2D pass under the text) ---------------------------------------

function drawGlows(ctx: CanvasRenderingContext2D, items: DrawItem[], W: number, H: number) {
  const glowing = items.filter((it) => it.q.glow && it.layer % 1 !== 0);
  if (!glowing.length) return;
  ctx.save();
  for (const it of glowing) {
    const g = it.q.glow!;
    const c = it.corners;
    if (c.some((p) => !p.visible)) continue;
    const cx = (c[0].x + c[1].x + c[2].x + c[3].x) / 4;
    const cy = (c[0].y + c[1].y + c[2].y + c[3].y) / 4;
    const ppu = (c[0].pxPerUnit + c[2].pxPerUnit) / 2;
    const r = Math.max(2, g.size * it.q.size * ppu);
    const w = Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y);
    const h = Math.hypot(c[3].x - c[0].x, c[3].y - c[0].y);
    if (cx < -w || cx > W + w || cy < -h || cy > H + h) continue;
    const rgb = parseHex(g.color);
    const grd = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) / 2 + r);
    const a = clamp01((g.alpha ?? 0.5) * it.alpha);
    grd.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`);
    grd.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = grd;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const ang = Math.atan2(c[1].y - c[0].y, c[1].x - c[0].x);
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    ctx.scale(1, clamp((h + r * 2) / (w + r * 2), 0.15, 1));
    ctx.rotate(-ang);
    ctx.translate(-cx, -cy);
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(w, h) / 2 + r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export interface RenderSceneOptions {
  /** Draw the soft glow halos of quads with `glow` (default true). */
  glows?: boolean;
}

/** Which backend drew the last scene (for tests / debugging). */
export const typoRenderStats = { backend: 'none' as 'webgl' | 'canvas2d' | 'none', quads: 0 };

/**
 * Draw text quads seen through a camera onto ctx (on top of what is there). Sorted far to near.
 * WebGL when available, else Canvas 2D (same layout, same colours).
 */
export function renderScene(ctx: CanvasRenderingContext2D, quads: readonly TextQuad[], camera: Camera | CameraMatrices, width: number, height: number, opts: RenderSceneOptions = {}): void {
  const cm = 'viewProj' in camera ? camera : cameraMatrices(camera, width, height);
  const items = buildDrawList(quads, cm);
  typoRenderStats.quads = items.length;
  if (opts.glows !== false) drawGlows(ctx, items, width, height);
  const W = Math.max(1, Math.round(width));
  const H = Math.max(1, Math.round(height));
  const glCanvas = drawGl(items, W, H);
  if (glCanvas) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(glCanvas as CanvasImageSource, 0, 0, width, height);
    ctx.restore();
    typoRenderStats.backend = 'webgl';
  } else {
    draw2D(ctx, items);
    typoRenderStats.backend = 'canvas2d';
  }
}

// =================================================================================================
// 2D effects: backgrounds, vignette, bloom, bokeh, particles, shapes
// =================================================================================================

export function fillBackground(ctx: CanvasRenderingContext2D, W: number, H: number, color: string): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

/** Radial background: `inner` at the centre to `outer` at the corners. */
export function radialBackground(ctx: CanvasRenderingContext2D, W: number, H: number, inner: string, outer: string, cx = 0.5, cy = 0.5): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const g = ctx.createRadialGradient(W * cx, H * cy, 0, W * cx, H * cy, Math.hypot(W, H) * 0.6);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

/** Darken the corners (amount 0..1). */
export function vignette(ctx: CanvasRenderingContext2D, W: number, H: number, amount: number, color = '#000000'): void {
  if (amount <= 0) return;
  const rgb = parseHex(color);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) * 0.62);
  g.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
  g.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${clamp01(amount)})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

/**
 * Bloom / glow over the whole frame: a blurred copy of the frame added back ('lighter' or 'screen').
 * The blur is a chain of half-size downsamples then one smooth upscale (portable, no ctx.filter,
 * cheap on phones). strength 0..2, radius ~ how many halvings (2-5).
 */
export function bloom(ctx: CanvasRenderingContext2D, W: number, H: number, strength: number, radius = 3, mode: 'lighter' | 'screen' = 'screen'): void {
  if (strength <= 0) return;
  const levels = clamp(Math.round(radius), 1, 6);
  let src: CanvasImageSource = ctx.canvas as CanvasImageSource;
  let w = W;
  let h = H;
  for (let i = 0; i < levels; i++) {
    w = Math.max(1, Math.round(w / 2));
    h = Math.max(1, Math.round(h / 2));
    const c = bloomCanvas(i, w, h);
    if (!c) return;
    const cc = c.getContext('2d') as ScratchCtx;
    cc.globalCompositeOperation = 'copy';
    cc.imageSmoothingEnabled = true;
    cc.drawImage(src, 0, 0, w, h);
    src = c as CanvasImageSource;
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = mode;
  ctx.imageSmoothingEnabled = true;
  let a = strength;
  while (a > 0) {
    ctx.globalAlpha = Math.min(1, a);
    ctx.drawImage(src, 0, 0, W, H);
    a -= 1;
  }
  ctx.restore();
}

const bloomPool: Array<ScratchCanvas | null> = [];
function bloomCanvas(i: number, w: number, h: number): ScratchCanvas | null {
  let c = bloomPool[i];
  if (!c) c = bloomPool[i] = newCanvas(w, h);
  if (c && (c.width !== w || c.height !== h)) {
    c.width = w;
    c.height = h;
  }
  return c;
}

/** Soft round sprite (white, alpha falloff) for bokeh / particles, cached by softness. */
const spriteCache = new Map<number, ScratchCanvas | null>();
function softDot(softness: number): ScratchCanvas | null {
  const key = Math.round(clamp01(softness) * 10);
  if (spriteCache.has(key)) return spriteCache.get(key) ?? null;
  const S = 64;
  const c = newCanvas(S, S);
  const cc = c?.getContext('2d') as ScratchCtx | null;
  if (c && cc) {
    const g = cc.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    const hard = 1 - key / 10;
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(clamp(hard * 0.85, 0, 0.95), 'rgba(255,255,255,0.9)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    cc.fillStyle = g;
    cc.fillRect(0, 0, S, S);
  }
  spriteCache.set(key, c);
  return c;
}

export interface BokehOptions {
  count: number;
  seed: number;
  color?: string;
  /** Radius range as a fraction of the frame's short side. */
  minR?: number;
  maxR?: number;
  /** Max opacity. */
  alpha?: number;
  /** 0 = crisp discs, 1 = very soft. */
  softness?: number;
  /** Drift speed (frame short sides per second). */
  drift?: number;
  /** Twinkle amount 0..1. */
  twinkle?: number;
}

/** Drifting bokeh discs (deterministic in t). */
export function drawBokeh(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, o: BokehOptions): void {
  const S = Math.min(W, H);
  const rgb = parseHex(o.color ?? '#ffffff');
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < o.count; i++) {
    const r = lerp(o.minR ?? 0.004, o.maxR ?? 0.03, hash01(o.seed, i, 1) ** 2) * S;
    const sp = (o.drift ?? 0.02) * S * lerp(0.3, 1, hash01(o.seed, i, 2));
    const ang = hash01(o.seed, i, 3) * Math.PI * 2;
    const x = (((hash01(o.seed, i, 4) * W + Math.cos(ang) * sp * t) % (W + 2 * r)) + W + 2 * r) % (W + 2 * r) - r;
    const y = (((hash01(o.seed, i, 5) * H + Math.sin(ang) * sp * t) % (H + 2 * r)) + H + 2 * r) % (H + 2 * r) - r;
    const tw = 1 - (o.twinkle ?? 0.3) * (0.5 + 0.5 * Math.sin(t * lerp(1, 4, hash01(o.seed, i, 6)) + i));
    const a = (o.alpha ?? 0.5) * lerp(0.3, 1, hash01(o.seed, i, 7)) * tw;
    const soft = lerp(o.softness ?? 0.5, 1, hash01(o.seed, i, 8) * 0.4);
    const spr = softDot(soft);
    if (!spr) continue;
    ctx.globalAlpha = clamp01(a);
    // tint: draw the white sprite, then colour through 'lighter' only works for white; for other
    // colours draw an arc with a gradient instead
    if (rgb[0] === 255 && rgb[1] === 255 && rgb[2] === 255) ctx.drawImage(spr as CanvasImageSource, x - r, y - r, r * 2, r * 2);
    else {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},1)`);
      g.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

export interface Particles3DOptions {
  count: number;
  seed: number;
  /** Box the particles live in (world units), centred on `center`. */
  box: Vec3;
  center?: Vec3;
  color?: string;
  /** World radius. */
  size?: number;
  alpha?: number;
  /** World velocity (units / s), particles wrap inside the box. */
  velocity?: Vec3;
  softness?: number;
}

/** 3D particles (dust, snow, sparks) projected through the camera, size and fade by depth. */
export function drawParticles3D(ctx: CanvasRenderingContext2D, cm: CameraMatrices, t: number, o: Particles3DOptions): void {
  const c = o.center ?? [0, 0, 0];
  const vel = o.velocity ?? [0, 0, 0];
  const spr = softDot(o.softness ?? 0.6);
  if (!spr) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  const rgb = parseHex(o.color ?? '#ffffff');
  const white = rgb[0] === 255 && rgb[1] === 255 && rgb[2] === 255;
  for (let i = 0; i < o.count; i++) {
    const p: Vec3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const span = o.box[k];
      const raw = hash01(o.seed, i, k) * span + vel[k] * t;
      p[k] = c[k] - span / 2 + (((raw % span) + span) % span);
    }
    const pr = project(cm, p);
    if (!pr.visible) continue;
    const r = Math.max(0.5, (o.size ?? 0.03) * pr.pxPerUnit * lerp(0.5, 1.2, hash01(o.seed, i, 9)));
    if (pr.x < -r || pr.x > cm.width + r || pr.y < -r || pr.y > cm.height + r) continue;
    ctx.globalAlpha = clamp01((o.alpha ?? 0.6) * lerp(0.4, 1, hash01(o.seed, i, 10)));
    if (white) ctx.drawImage(spr as CanvasImageSource, pr.x - r, pr.y - r, r * 2, r * 2);
    else {
      ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, r * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Path of a star with `points` tips (outer radius r, inner radius r * inner), rotated by rot. */
export function starPath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, points = 5, inner = 0.45, rot = 0): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const rr = i % 2 === 0 ? r : r * inner;
    const a = rot - Math.PI / 2 + (i * Math.PI) / points;
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/** Regular polygon path (3 = triangle). */
export function polygonPath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, sides = 3, rot = 0): void {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = rot - Math.PI / 2 + (i * 2 * Math.PI) / sides;
    if (i === 0) ctx.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    else ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
}

/** Heart path, centred, `r` ~ half width. */
export function heartPath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot = 0): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  ctx.moveTo(0, r * 0.35);
  ctx.bezierCurveTo(-r * 1.2, -r * 0.4, -r * 0.5, -r * 1.1, 0, -r * 0.45);
  ctx.bezierCurveTo(r * 0.5, -r * 1.1, r * 1.2, -r * 0.4, 0, r * 0.35);
  ctx.closePath();
  ctx.restore();
}

/** Six-armed snowflake (stroked lines). */
export function snowflakePath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot = 0): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = rot + (i * Math.PI) / 3;
    const ex = x + Math.cos(a) * r;
    const ey = y + Math.sin(a) * r;
    ctx.moveTo(x, y);
    ctx.lineTo(ex, ey);
    for (const f of [0.5, 0.75]) {
      const bx = x + Math.cos(a) * r * f;
      const by = y + Math.sin(a) * r * f;
      for (const s of [-1, 1]) {
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(a + s * 0.7) * r * 0.22, by + Math.sin(a + s * 0.7) * r * 0.22);
      }
    }
  }
}

/**
 * Stroke the current path with a neon glow: a few wide soft strokes under a crisp core
 * (no shadowBlur, which is slow on phones).
 */
export function glowStroke(ctx: CanvasRenderingContext2D, color: string, width: number, glow = 1, alpha = 1): void {
  const rgb = parseHex(color);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (glow > 0) {
    for (const [mul, a] of [
      [6, 0.06],
      [3.5, 0.12],
      [2, 0.22],
    ] as const) {
      ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a * glow * alpha})`;
      ctx.lineWidth = width * mul;
      ctx.stroke();
    }
  }
  ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.restore();
}

/** Full-frame flash (white / grey frames between cuts), alpha 0..1. */
export function flash(ctx: CanvasRenderingContext2D, W: number, H: number, color: string, alpha: number): void {
  if (alpha <= 0) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = clamp01(alpha);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

// =================================================================================================
// Placeholder scene (what every style draws until its builder replaces it)
// =================================================================================================

export interface PlaceholderOptions {
  font: TypoFont;
  /** Text colour (default colors.text). */
  color?: string;
  /** Word em size in world units (default ~0.9 = big words). */
  size?: number;
  /** Extra extrusion (em) for a 3D look. */
  extrude?: number;
  /** Glow radius (em); 0 = none. */
  glow?: number;
  /** Uppercase the words. */
  upper?: boolean;
  /** Camera drift 0..1 (default 0.5). */
  drift?: number;
}

/**
 * A simple, working 3D lyric scene: the current line's words appear one at a time, centred, each
 * popping in from behind (scale + z) with a slight rotateY, the camera drifting gently. Uses only the
 * shared helpers, so it runs on both backends.
 */
export function drawPlaceholderScene<S extends TypoBaseSettings>(f: TypographyFrame<S>, o: PlaceholderOptions): void {
  const { ctx, width: W, height: H, timeSec: t, lyrics, colors, settings } = f;
  fillBackground(ctx, W, H, colors.bg);
  const k = clamp(settings.intensity / 100, 0, 2);
  const li = lineIndexAt(lyrics, t);
  if (li < 0) return;
  const line = lyrics[li];
  const until = lineUntil(lyrics, li);
  const out = 1 - smoothstep(until - 0.18, until, t);
  const size = o.size ?? 0.9;
  if (!line.words.some((w) => w.start <= t + 1e-6)) return;
  const texts = line.words.map((w) => (o.upper ? w.text.toUpperCase() : w.text));
  // lay the whole line out (so words don't jump) and fit it to ~86 % of the visible width
  const cam: Camera = {
    ...DEFAULT_CAMERA,
    pos: [Math.sin(t * 0.4) * 1.2 * (o.drift ?? 0.5), Math.cos(t * 0.33) * 0.6 * (o.drift ?? 0.5), 10],
  };
  const visH = visibleHeightAt(cam.fov, 10);
  const visW = visH * (W / Math.max(1, H));
  const gap = 0.28;
  const widths = texts.map((x) => measureEm(x, o.font));
  const totalEm = widths.reduce((a, b) => a + b, 0) + gap * (texts.length - 1);
  const em = Math.min(size, (visW * 0.86) / Math.max(0.1, totalEm));
  let x = (-totalEm * em) / 2;
  const quads: TextQuad[] = [];
  line.words.forEach((w, i) => {
    const wEm = widths[i];
    const cx = x + (wEm * em) / 2;
    x += (wEm + gap) * em;
    if (w.start > t + 1e-6) return;
    const p = ease.outBack(progress(t, w.start, 0.28));
    const z = lerp(-4 * k, 0, p);
    const rotY = lerp(deg(50) * k * (hash01(f.seed, li, i) < 0.5 ? -1 : 1), 0, ease.outCubic(progress(t, w.start, 0.35)));
    quads.push({
      text: texts[i],
      font: o.font,
      size: em,
      model: m4.trs([cx, 0, z], [0, rotY, 0], lerp(0.6, 1, p)),
      color: o.color ?? colors.text,
      alpha: clamp01(progress(t, w.start, 0.12)) * out,
      extrude: o.extrude && o.extrude > 0.005 ? { depth: o.extrude, layers: 12, color: mixHex(o.color ?? colors.text, colors.bg, 0.45), back: mixHex(o.color ?? colors.text, colors.bg, 0.85) } : undefined,
      glow: o.glow && o.glow > 0.005 ? { color: colors.accent, size: o.glow, alpha: 0.35 } : undefined,
    });
  });
  renderScene(ctx, quads, cam, W, H);
}
