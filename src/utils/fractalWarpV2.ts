/**
 * Fractal warp v2 — Alight Motion–grade "Fractal Warp" (Distortion / Warp).
 *
 * A separate, higher-quality sibling of fractalWarp.ts (v1 stays untouched):
 *  - GPU fragment shader (WebGL2 preferred, WebGL1 fallback) with true 2D Simplex noise (isotropic,
 *    no grid artifacts) and a real fBm loop (octaves 1..6, lacunarity as the frequency multiplier,
 *    gain 0.5 persistence, 37° per-octave rotation so no axis-aligned banding).
 *  - Independent X / Y displacement fields (offset sample domains → organic vector field, not a
 *    diagonal smear), signed Magnitude (negative reverses the push; 0 = no distortion), sub-pixel
 *    UV displacement, mirror-repeat edge handling, premultiplied-alpha upload + anti-ringing 16-tap
 *    Catmull-Rom bicubic reconstruction so text layers and transparent frames warp cleanly.
 *  - Position (static pattern offset + optional drift), Parallax (flowing current over time),
 *    Screen space toggle (pattern locked to the canvas vs the layer).
 *  - High-quality CPU fallback when WebGL is unavailable.
 *
 * Settings live in ONE nested style field `fractalWarpV2` (Firestore 80-key style map cap); missing
 * fields fall back to FRACTAL_WARP_V2_DEFAULTS so old saves load unchanged.
 */
import type { LyricStyleConfig } from '../types/studio';
import { drawDarkFlash } from './darkFlash';

export const FRACTAL_WARP_V2_MIN_OCTAVES = 1;
export const FRACTAL_WARP_V2_MAX_OCTAVES = 6;

/** Nested settings saved on the style (`style.fractalWarpV2`). */
export interface FractalWarpV2Settings {
  enabled: boolean;
  posXEnabled: boolean;
  posYEnabled: boolean;
  parallaxXEnabled: boolean;
  parallaxYEnabled: boolean;
  posX: number; // -200..200
  posY: number; // -200..200
  posXSpeed: number; // -300..300 (displayed as -3.0x..3.0x)
  posYSpeed: number; // -300..300 (displayed as -3.0x..3.0x)
  parallaxX: number; // -200..200
  parallaxY: number; // -200..200
  parallaxXSpeed: number; // 0..300 (displayed as 0.0x..3.0x)
  parallaxYSpeed: number; // 0..300 (displayed as 0.0x..3.0x)
  magnitude: number; // -100..100 (signed displacement amplitude)
  detail: number; // 10..400 (displayed as 0.10..4.00 base frequency)
  lacunarity: number; // 100..400 (displayed as 1.00..4.00)
  octaves: number; // 1..6
  screenSpace: boolean;
}

/** Render parameters (filled settings). */
export type FractalWarpV2Params = FractalWarpV2Settings;

export interface FractalWarpV2FieldContext {
  width: number;
  height: number;
  layerCenterX: number;
  layerCenterY: number;
  layerScale: number;
  currentTimeSec: number;
}

export type RenderQualityV2 = 'preview' | 'export';

/** v2 defaults: switching it on gives a gentle, continuously flowing warp right away. */
export const FRACTAL_WARP_V2_DEFAULTS: FractalWarpV2Settings = {
  enabled: false,
  posXEnabled: false,
  posYEnabled: false,
  parallaxXEnabled: true,
  parallaxYEnabled: true,
  posX: 0,
  posY: 0,
  posXSpeed: 0,
  posYSpeed: 0,
  parallaxX: 18,
  parallaxY: 14,
  parallaxXSpeed: 110,
  parallaxYSpeed: 130,
  magnitude: 20,
  detail: 100,
  lacunarity: 200,
  octaves: 3,
  screenSpace: false,
};

export interface FractalWarpV2Preset {
  id: 'gentle' | 'water' | 'heat' | 'liquid';
  label: string;
  tagline: string;
  patch: Partial<FractalWarpV2Settings>;
}

/** Quick v2 looks (all keep the gentle flowing motion; the user can fine-tune everything). */
export const FRACTAL_WARP_V2_PRESETS: readonly FractalWarpV2Preset[] = [
  {
    id: 'gentle',
    label: 'Gentle',
    tagline: 'Soft flowing current',
    patch: { ...FRACTAL_WARP_V2_DEFAULTS, enabled: true },
  },
  {
    id: 'water',
    label: 'Water',
    tagline: 'Fluid underwater ripple',
    patch: {
      ...FRACTAL_WARP_V2_DEFAULTS,
      enabled: true,
      magnitude: 32,
      detail: 78,
      lacunarity: 185,
      octaves: 2,
      parallaxX: 22,
      parallaxY: 16,
      parallaxXSpeed: 120,
      parallaxYSpeed: 90,
    },
  },
  {
    id: 'heat',
    label: 'Heat',
    tagline: 'Rising thermal shimmer',
    patch: {
      ...FRACTAL_WARP_V2_DEFAULTS,
      enabled: true,
      parallaxXEnabled: false,
      parallaxYEnabled: true,
      magnitude: 22,
      detail: 140,
      lacunarity: 215,
      octaves: 3,
      parallaxX: 0,
      parallaxY: 44,
      parallaxXSpeed: 100,
      parallaxYSpeed: 150,
    },
  },
  {
    id: 'liquid',
    label: 'Liquid',
    tagline: 'Rich multi-octave glass wave',
    patch: {
      ...FRACTAL_WARP_V2_DEFAULTS,
      enabled: true,
      magnitude: 30,
      detail: 95,
      lacunarity: 220,
      octaves: 4,
      parallaxX: 24,
      parallaxY: 20,
      parallaxXSpeed: 95,
      parallaxYSpeed: 115,
    },
  },
];

/** Every field of FractalWarpV2Settings (order used by the panel, presets and preset matching). */
export const FRACTAL_WARP_V2_SETTING_KEYS = [
  'enabled',
  'posXEnabled',
  'posYEnabled',
  'parallaxXEnabled',
  'parallaxYEnabled',
  'posX',
  'posY',
  'posXSpeed',
  'posYSpeed',
  'parallaxX',
  'parallaxY',
  'parallaxXSpeed',
  'parallaxYSpeed',
  'magnitude',
  'detail',
  'lacunarity',
  'octaves',
  'screenSpace',
] as const;

/** The id of the quick v2 preset this look matches, or null. */
export function findMatchingFractalWarpV2PresetId(settings: FractalWarpV2Settings): FractalWarpV2Preset['id'] | null {
  for (const preset of FRACTAL_WARP_V2_PRESETS) {
    const full = { ...FRACTAL_WARP_V2_DEFAULTS, ...preset.patch };
    if (FRACTAL_WARP_V2_SETTING_KEYS.every((k) => full[k] === settings[k])) return preset.id;
  }
  return null;
}

const clampNum = (v: number, min: number, max: number) => (v < min ? min : v > max ? max : v);
const finiteOr = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** The filled-in v2 settings of a style (missing fields use the defaults; values clamped to ranges). */
export function fractalWarpV2Settings(style: Partial<LyricStyleConfig> | undefined): FractalWarpV2Settings {
  const raw = (style?.fractalWarpV2 ?? {}) as Partial<FractalWarpV2Settings>;
  const d = FRACTAL_WARP_V2_DEFAULTS;
  return {
    enabled: Boolean(raw.enabled ?? d.enabled),
    posXEnabled: Boolean(raw.posXEnabled ?? d.posXEnabled),
    posYEnabled: Boolean(raw.posYEnabled ?? d.posYEnabled),
    parallaxXEnabled: Boolean(raw.parallaxXEnabled ?? d.parallaxXEnabled),
    parallaxYEnabled: Boolean(raw.parallaxYEnabled ?? d.parallaxYEnabled),
    posX: clampNum(finiteOr(raw.posX, d.posX), -200, 200),
    posY: clampNum(finiteOr(raw.posY, d.posY), -200, 200),
    posXSpeed: clampNum(finiteOr(raw.posXSpeed, d.posXSpeed), -300, 300),
    posYSpeed: clampNum(finiteOr(raw.posYSpeed, d.posYSpeed), -300, 300),
    parallaxX: clampNum(finiteOr(raw.parallaxX, d.parallaxX), -200, 200),
    parallaxY: clampNum(finiteOr(raw.parallaxY, d.parallaxY), -200, 200),
    parallaxXSpeed: clampNum(finiteOr(raw.parallaxXSpeed, d.parallaxXSpeed), 0, 300),
    parallaxYSpeed: clampNum(finiteOr(raw.parallaxYSpeed, d.parallaxYSpeed), 0, 300),
    magnitude: clampNum(finiteOr(raw.magnitude, d.magnitude), -100, 100),
    detail: clampNum(finiteOr(raw.detail, d.detail), 10, 400),
    lacunarity: clampNum(finiteOr(raw.lacunarity, d.lacunarity), 100, 400),
    octaves: Math.round(clampNum(finiteOr(raw.octaves, d.octaves), FRACTAL_WARP_V2_MIN_OCTAVES, FRACTAL_WARP_V2_MAX_OCTAVES)),
    screenSpace: Boolean(raw.screenSpace ?? d.screenSpace),
  };
}

/** True when v2 should warp the frame (switched on and Magnitude not zero). */
export function isFractalWarpV2Active(style: Partial<LyricStyleConfig> | undefined): boolean {
  const s = fractalWarpV2Settings(style);
  return s.enabled && Math.abs(s.magnitude) > 0.001;
}

// ============================================================================
// 2D Simplex noise + fBm (JS twin of the GLSL shader, shared by CPU fallback / tests)
// ============================================================================

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const mod289 = (x: number) => x - Math.floor(x * (1 / 289)) * 289;
const permute289 = (x: number) => mod289((x * 34 + 1) * x);
const fract = (x: number) => x - Math.floor(x);

/**
 * Isotropic 2D Simplex noise (Gustavson / Ashima construction), deterministic, ~[-1, 1].
 * The GLSL shader computes the exact same formula, so GPU and CPU fallback match.
 */
export function simplexNoise2D(vx: number, vy: number): number {
  const s = (vx + vy) * F2;
  const ix = Math.floor(vx + s);
  const iy = Math.floor(vy + s);
  const t = (ix + iy) * G2;
  const x0x = vx - (ix - t);
  const x0y = vy - (iy - t);
  const i1x = x0x > x0y ? 1 : 0;
  const i1y = x0x > x0y ? 0 : 1;
  const x1x = x0x + G2 - i1x;
  const x1y = x0y + G2 - i1y;
  const x2x = x0x + 2 * G2 - 1;
  const x2y = x0y + 2 * G2 - 1;

  const ii = mod289(ix);
  const jj = mod289(iy);
  const p0 = permute289(permute289(jj) + ii);
  const p1 = permute289(permute289(jj + i1y) + ii + i1x);
  const p2 = permute289(permute289(jj + 1) + ii + 1);

  let m0 = 0.5 - x0x * x0x - x0y * x0y;
  let m1 = 0.5 - x1x * x1x - x1y * x1y;
  let m2 = 0.5 - x2x * x2x - x2y * x2y;
  if (m0 < 0) m0 = 0;
  if (m1 < 0) m1 = 0;
  if (m2 < 0) m2 = 0;
  m0 *= m0;
  m1 *= m1;
  m2 *= m2;
  m0 *= m0;
  m1 *= m1;
  m2 *= m2;

  const grad = (p: number, gx: number, gy: number): number => {
    const x = 2 * fract(p * 0.024390243902439) - 1;
    const h = Math.abs(x) - 0.5;
    const a0 = x - Math.floor(x + 0.5);
    const k = 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
    return k * (a0 * gx + h * gy);
  };

  const g0 = grad(p0, x0x, x0y);
  const g1 = grad(p1, x1x, x1y);
  const g2 = grad(p2, x2x, x2y);
  return 130 * (m0 * g0 + m1 * g1 + m2 * g2);
}

const OCT_COS = 0.79863551;
const OCT_SIN = 0.60181502;
export const FRACTAL_WARP_V2_GAIN = 0.5;

/** Amplitude of octave `i` in the fBm stack (1, gain, gain², …). */
export function fbmOctaveAmplitude(i: number, gain = FRACTAL_WARP_V2_GAIN): number {
  return Math.pow(gain, i);
}

/**
 * Multi-octave fBm built on Simplex noise. Octaves 1..6, lacunarity multiplies the frequency of each
 * octave, gain (0.5) shrinks its amplitude. A mild slope/Nyquist rolloff keeps very high Detail ×
 * Octaves settings smooth instead of aliasing; the result is normalized to [-1, 1].
 */
export function sampleFractalNoiseV2(
  x: number,
  y: number,
  octaves: number,
  lacunarity: number,
  basePixelStep = 0,
  gain = FRACTAL_WARP_V2_GAIN
): number {
  const octs = Math.round(clampNum(octaves, FRACTAL_WARP_V2_MIN_OCTAVES, FRACTAL_WARP_V2_MAX_OCTAVES));
  const lac = clampNum(lacunarity, 1, 4);
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let px = x;
  let py = y;
  let step = Math.max(0, basePixelStep);
  for (let i = 0; i < octs; i++) {
    const slopeDamper = 1 / (1 + step * 9);
    const nyquist = 1 - smoothstep(0.55, 1.15, step);
    const effAmp = amp * slopeDamper * nyquist;
    if (effAmp > 0.0008) {
      sum += simplexNoise2D(px + i * 17.13, py - i * 9.71) * effAmp;
      norm += effAmp;
    }
    const rx = (OCT_COS * px - OCT_SIN * py) * lac;
    const ry = (OCT_SIN * px + OCT_COS * py) * lac;
    px = rx;
    py = ry;
    step *= lac;
    amp *= gain;
  }
  return norm > 0 ? clampNum((sum / norm) * 1.15, -1, 1) : 0;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clampNum((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// ============================================================================
// Uniforms / displacement
// ============================================================================

export interface ComputedWarpV2Uniforms {
  active: boolean;
  /** Signed displacement in canvas pixels at |magnitude| = 100 (negative = reversed push). */
  maxDispPx: number;
  baseFreq: number;
  lacunarity: number;
  octaves: number;
  gain: number;
  shiftX: number;
  shiftY: number;
  originX: number;
  originY: number;
  invScale: number;
}

const FLOW_K = 0.55;
// Tuning: displacement as a share of the frame's short side at Magnitude 100, and how many noise
// wavelengths of Detail 100 span the short side. Chosen so the default look flows smoothly (the
// displacement field's slope stays below 1: no folded pixels) and the presets stay fold-free too.
const WARP_V2_DISP_SCALE = 0.14;
const WARP_V2_BASE_CYCLES = 1.8;

export function computeWarpV2Uniforms(
  params: FractalWarpV2Params,
  ctx: FractalWarpV2FieldContext
): ComputedWarpV2Uniforms {
  const inactive: ComputedWarpV2Uniforms = {
    active: false,
    maxDispPx: 0,
    baseFreq: 0,
    lacunarity: 2,
    octaves: 3,
    gain: FRACTAL_WARP_V2_GAIN,
    shiftX: 0,
    shiftY: 0,
    originX: ctx.width * 0.5,
    originY: ctx.height * 0.5,
    invScale: 1,
  };
  const magnitude = clampNum(finiteOr(params.magnitude, 0), -100, 100);
  if (!params.enabled || Math.abs(magnitude) <= 0.001) return inactive;

  const refDim = Math.max(1, Math.min(ctx.width, ctx.height));
  const maxDispPx = (magnitude / 100) * refDim * WARP_V2_DISP_SCALE;
  const detailFreq = clampNum(finiteOr(params.detail, 100), 10, 400) / 100;
  const baseFreq = (WARP_V2_BASE_CYCLES * detailFreq) / refDim;
  const lacunarity = clampNum(finiteOr(params.lacunarity, 200), 100, 400) / 100;
  const octaves = Math.round(clampNum(finiteOr(params.octaves, 3), FRACTAL_WARP_V2_MIN_OCTAVES, FRACTAL_WARP_V2_MAX_OCTAVES));
  const time = Math.max(0, ctx.currentTimeSec);

  const posXActive = params.posXEnabled !== false;
  const posYActive = params.posYEnabled !== false;
  const posXSpeed = clampNum(finiteOr(params.posXSpeed, 0), -300, 300) / 100;
  const posYSpeed = clampNum(finiteOr(params.posYSpeed, 0), -300, 300) / 100;
  const posShiftX = posXActive ? (clampNum(finiteOr(params.posX, 0), -200, 200) / 100) * 1.8 + posXSpeed * time * 1.15 : 0;
  const posShiftY = posYActive ? (clampNum(finiteOr(params.posY, 0), -200, 200) / 100) * 1.8 + posYSpeed * time * 1.15 : 0;

  const parXActive = params.parallaxXEnabled !== false;
  const parYActive = params.parallaxYEnabled !== false;
  const parX = parXActive ? clampNum(finiteOr(params.parallaxX, 0), -200, 200) / 100 : 0;
  const parY = parYActive ? clampNum(finiteOr(params.parallaxY, 0), -200, 200) / 100 : 0;
  const parXSpeed = clampNum(finiteOr(params.parallaxXSpeed, 100), 0, 300) / 100;
  const parYSpeed = clampNum(finiteOr(params.parallaxYSpeed, 100), 0, 300) / 100;
  // Parallax: the field flows across the layer at a continuous speed (starts moving at t = 0).
  const parallaxShiftX = parX * (0.25 + time * parXSpeed * FLOW_K);
  const parallaxShiftY = parY * (0.25 + time * parYSpeed * FLOW_K);

  const originX = params.screenSpace ? ctx.width * 0.5 : ctx.layerCenterX;
  const originY = params.screenSpace ? ctx.height * 0.5 : ctx.layerCenterY;
  const invScale = params.screenSpace ? 1 : 1 / Math.max(0.2, ctx.layerScale);

  return {
    active: true,
    maxDispPx,
    baseFreq,
    lacunarity,
    octaves,
    gain: FRACTAL_WARP_V2_GAIN,
    shiftX: posShiftX + parallaxShiftX,
    shiftY: posShiftY + parallaxShiftY,
    originX,
    originY,
    invScale,
  };
}

/**
 * Pixel displacement (dx, dy) at canvas coordinate (px, py). Pure function used by unit tests and
 * the CPU fallback. The output samples the source at (px + dx, py + dy).
 */
export function computeFractalWarpV2Displacement(
  px: number,
  py: number,
  params: FractalWarpV2Params,
  ctx: FractalWarpV2FieldContext
): { dx: number; dy: number } {
  const u = computeWarpV2Uniforms(params, ctx);
  if (!u.active) return { dx: 0, dy: 0 };
  const nx = (px - u.originX) * u.invScale * u.baseFreq - u.shiftX;
  const ny = (py - u.originY) * u.invScale * u.baseFreq - u.shiftY;
  const step = u.baseFreq * u.invScale;
  const dx = sampleFractalNoiseV2(nx + 11.7, ny - 7.3, u.octaves, u.lacunarity, step, u.gain) * u.maxDispPx;
  const dy = sampleFractalNoiseV2(nx - 23.4, ny + 31.9, u.octaves, u.lacunarity, step, u.gain) * u.maxDispPx;
  return { dx, dy };
}

// ============================================================================
// GPU WebGL2 (preferred) / WebGL1 fragment-shader compositor
// ============================================================================

const VERTEX_SHADER_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
}
`;

// 2D Simplex noise + 6-octave rotated fBm + independent X/Y fields + mirror-repeat + anti-ringing
// 16-tap Catmull-Rom bicubic reconstruction. GLSL ES 1.00 (runs on WebGL2 and WebGL1).
const FRAGMENT_SHADER_SRC = `
precision highp float;

uniform sampler2D u_image;
uniform vec2 u_resolution;
uniform vec2 u_origin;
uniform float u_invScale;
uniform float u_baseFreq;
uniform vec2 u_shift;
uniform float u_maxDispPx;
uniform float u_lacunarity;
uniform int u_octaves;
uniform int u_fastSample;
uniform float u_blackFlash;

varying vec2 v_uv;

vec3 mod289v3(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289v2(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute3(vec3 x) { return mod289v3(((x * 34.0) + 1.0) * x); }

// Isotropic 2D Simplex noise (Ashima / Gustavson), ~[-1, 1]
float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289v2(i);
  vec3 p = permute3(permute3(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

vec2 rot37(vec2 p) {
  return vec2(0.79863551 * p.x - 0.60181502 * p.y, 0.60181502 * p.x + 0.79863551 * p.y);
}

float fbmV2(vec2 p, float lac, int octs, float basePixelStep) {
  float gain = 0.5;
  float sum = 0.0;
  float amp = 1.0;
  float norm = 0.0;
  vec2 pos = p;
  float pixelStep = basePixelStep;
  for (int i = 0; i < 6; i++) {
    if (i < octs) {
      float slopeDamper = 1.0 / (1.0 + pixelStep * 9.0);
      float nyquist = 1.0 - smoothstep(0.55, 1.15, pixelStep);
      float effAmp = amp * slopeDamper * nyquist;
      if (effAmp > 0.0008) {
        float fi = float(i);
        sum += snoise(pos + vec2(fi * 17.13, -fi * 9.71)) * effAmp;
        norm += effAmp;
      }
      pos = rot37(pos) * lac;
      pixelStep *= lac;
      amp *= gain;
    }
  }
  return norm > 0.0 ? clamp((sum / norm) * 1.15, -1.0, 1.0) : 0.0;
}

// Seamless mirror repeat: large warps near the edges fold back instead of streaking or going transparent.
vec2 mirrorUV(vec2 uv) {
  vec2 m = abs(mod(uv + 2.0, 2.0) - 1.0);
  return 1.0 - m;
}

vec2 mirrorPix(vec2 k, vec2 n) {
  vec2 period = n * 2.0;
  vec2 m = mod(k, period);
  return mix(m, period - 1.0 - m, step(n, m));
}

vec4 catmullRomWeights(float t) {
  float t2 = t * t;
  float t3 = t2 * t;
  return vec4(
    -0.5 * t + t2 - 0.5 * t3,
    1.0 - 2.5 * t2 + 1.5 * t3,
    0.5 * t + 2.0 * t2 - 1.5 * t3,
    -0.5 * t2 + 0.5 * t3
  );
}

vec4 texelAt(vec2 pix, vec2 n) {
  vec2 p = mirrorPix(pix, n);
  return texture2D(u_image, (p + 0.5) / n);
}

// Anti-ringing 16-tap Catmull-Rom bicubic sample in pixel space (premultiplied alpha).
vec4 sampleSmooth(vec2 pix, vec2 n) {
  vec2 pos = pix - 0.5;
  vec2 base = floor(pos);
  vec2 f = pos - base;
  vec4 wx = catmullRomWeights(f.x);
  vec4 wy = catmullRomWeights(f.y);
  vec4 sum = vec4(0.0);
  vec4 c11 = vec4(0.0);
  vec4 c21 = vec4(0.0);
  vec4 c12 = vec4(0.0);
  vec4 c22 = vec4(0.0);
  for (int j = 0; j < 4; j++) {
    float fj = float(j) - 1.0;
    vec4 s0 = texelAt(vec2(base.x - 1.0, base.y + fj), n);
    vec4 s1 = texelAt(vec2(base.x + 0.0, base.y + fj), n);
    vec4 s2 = texelAt(vec2(base.x + 1.0, base.y + fj), n);
    vec4 s3 = texelAt(vec2(base.x + 2.0, base.y + fj), n);
    if (j == 1) {
      c11 = s1;
      c21 = s2;
    }
    if (j == 2) {
      c12 = s1;
      c22 = s2;
    }
    float wj = (j == 0) ? wy.x : (j == 1) ? wy.y : (j == 2) ? wy.z : wy.w;
    sum += (s0 * wx.x + s1 * wx.y + s2 * wx.z + s3 * wx.w) * wj;
  }
  vec4 lo = min(min(c11, c21), min(c12, c22));
  vec4 hi = max(max(c11, c21), max(c12, c22));
  return clamp(sum, lo, hi);
}

void main() {
  vec2 px = v_uv * u_resolution;
  vec2 coord = (px - u_origin) * u_invScale * u_baseFreq - u_shift;
  float basePixelStep = u_baseFreq * u_invScale;

  float nx = fbmV2(coord + vec2(11.7, -7.3), u_lacunarity, u_octaves, basePixelStep);
  float ny = fbmV2(coord + vec2(-23.4, 31.9), u_lacunarity, u_octaves, basePixelStep);
  vec2 disp = vec2(nx, ny) * u_maxDispPx;

  vec2 warpedUV = mirrorUV((px + disp) / u_resolution);
  vec2 halfTexel = 0.5 / u_resolution;
  vec4 sampled;
  if (u_fastSample == 1) {
    sampled = texture2D(u_image, clamp(warpedUV, halfTexel, 1.0 - halfTexel));
  } else {
    sampled = sampleSmooth(warpedUV * u_resolution, u_resolution);
  }

  // dark flash: soft vignette shape while light, uniform when deep (same shaping as v1), dithered
  float fa = clamp(u_blackFlash, 0.0, 0.98);
  float fe = smoothstep(0.1, 0.85, length(v_uv - 0.5) * 1.41421356);
  float flashDim = 1.0 - fa * (1.0 - 0.16 * (1.0 - fa) * (1.0 - fe));
  vec3 rgb = sampled.rgb * flashDim;
  if (fa > 0.004) {
    float d1 = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    float d2 = fract(sin(dot(gl_FragCoord.yx + 17.0, vec2(12.9898, 78.233))) * 43758.5453);
    rgb += (d1 + d2 - 1.0) / 255.0 * sampled.a;
  }
  // Texture is uploaded premultiplied, so the sampled colour already has alpha applied; the GL
  // canvas is premultiplied too: output straight through so transparent lyric layers stay clean.
  gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), sampled.a);
}
`;

interface GlWarpV2State {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  isWebGL2: boolean;
  program: WebGLProgram;
  texture: WebGLTexture;
  uImage: WebGLUniformLocation | null;
  uResolution: WebGLUniformLocation | null;
  uOrigin: WebGLUniformLocation | null;
  uInvScale: WebGLUniformLocation | null;
  uBaseFreq: WebGLUniformLocation | null;
  uShift: WebGLUniformLocation | null;
  uMaxDispPx: WebGLUniformLocation | null;
  uLacunarity: WebGLUniformLocation | null;
  uOctaves: WebGLUniformLocation | null;
  uFastSample: WebGLUniformLocation | null;
  uBlackFlash: WebGLUniformLocation | null;
  texWidth: number;
  texHeight: number;
  contextLost: boolean;
}

let cachedGlV2State: GlWarpV2State | null = null;
let glV2Disabled = false;

function compileShaderV2(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function getGlWarpV2State(): GlWarpV2State | null {
  if (glV2Disabled || typeof document === 'undefined') return null;
  if (cachedGlV2State && !cachedGlV2State.contextLost && !cachedGlV2State.gl.isContextLost()) return cachedGlV2State;

  try {
    const canvas = document.createElement('canvas');
    const attrs: WebGLContextAttributes = {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      premultipliedAlpha: true,
    };
    let gl: WebGLRenderingContext | null = null;
    let isWebGL2 = false;
    try {
      const gl2 = canvas.getContext('webgl2', attrs) as unknown as WebGLRenderingContext | null;
      if (gl2) {
        gl = gl2;
        isWebGL2 = true;
      }
    } catch {
      gl = null;
    }
    if (!gl) gl = (canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs)) as WebGLRenderingContext | null;
    if (!gl) {
      glV2Disabled = true;
      return null;
    }

    const vs = compileShaderV2(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = compileShaderV2(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
    if (!vs || !fs) {
      glV2Disabled = true;
      return null;
    }
    const program = gl.createProgram();
    if (!program) {
      glV2Disabled = true;
      return null;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      glV2Disabled = true;
      return null;
    }
    gl.useProgram(program);

    const quadBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(program, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const texture = gl.createTexture();
    if (!texture) {
      glV2Disabled = true;
      return null;
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const state: GlWarpV2State = {
      canvas,
      gl,
      isWebGL2,
      program,
      texture,
      uImage: gl.getUniformLocation(program, 'u_image'),
      uResolution: gl.getUniformLocation(program, 'u_resolution'),
      uOrigin: gl.getUniformLocation(program, 'u_origin'),
      uInvScale: gl.getUniformLocation(program, 'u_invScale'),
      uBaseFreq: gl.getUniformLocation(program, 'u_baseFreq'),
      uShift: gl.getUniformLocation(program, 'u_shift'),
      uMaxDispPx: gl.getUniformLocation(program, 'u_maxDispPx'),
      uLacunarity: gl.getUniformLocation(program, 'u_lacunarity'),
      uOctaves: gl.getUniformLocation(program, 'u_octaves'),
      uFastSample: gl.getUniformLocation(program, 'u_fastSample'),
      uBlackFlash: gl.getUniformLocation(program, 'u_blackFlash'),
      texWidth: 0,
      texHeight: 0,
      contextLost: false,
    };
    canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault();
        state.contextLost = true;
        cachedGlV2State = null;
      },
      { once: true }
    );
    cachedGlV2State = state;
    return state;
  } catch {
    glV2Disabled = true;
    return null;
  }
}

export function isWebGLWarpV2Available(): boolean {
  return !glV2Disabled && Boolean(getGlWarpV2State());
}

// ============================================================================
// CPU fallback (only runs when WebGL is unavailable)
// ============================================================================

let fbWork: HTMLCanvasElement | null = null;
let fbOut: HTMLCanvasElement | null = null;
let fbGridDX: Float32Array = new Float32Array(0);
let fbGridDY: Float32Array = new Float32Array(0);

function ensureCanvasV2(existing: HTMLCanvasElement | null, w: number, h: number): HTMLCanvasElement {
  const canvas = existing ?? document.createElement('canvas');
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return canvas;
}

export function getCpuFallbackDimensionsV2(width: number, height: number, quality: RenderQualityV2 = 'preview'): { width: number; height: number } {
  const total = Math.max(1, width * height);
  const maxPreviewPixels = 640_000;
  const ratio = quality === 'export' ? 1 : Math.min(1, Math.sqrt(maxPreviewPixels / total));
  return { width: Math.max(64, Math.floor(width * ratio)), height: Math.max(64, Math.floor(height * ratio)) };
}

function mirrorCoord(v: number, maxVal: number): number {
  const period = maxVal * 2;
  const m = ((v % period) + period) % period;
  return m > maxVal ? period - m : m;
}

function renderWarpedV2CPUFallback(
  targetCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceCanvas: HTMLCanvasElement,
  fieldCtx: FractalWarpV2FieldContext,
  params: FractalWarpV2Params,
  fastSample = false,
  quality: RenderQualityV2 = 'preview'
): void {
  const size = getCpuFallbackDimensionsV2(width, height, quality);
  const w = size.width;
  const h = size.height;
  fbWork = ensureCanvasV2(fbWork, w, h);
  fbOut = ensureCanvasV2(fbOut, w, h);
  const workCtx = fbWork.getContext('2d', { willReadFrequently: true });
  const outCtx = fbOut.getContext('2d');
  if (!workCtx || !outCtx) {
    targetCtx.drawImage(sourceCanvas, 0, 0, width, height);
    return;
  }
  workCtx.clearRect(0, 0, w, h);
  workCtx.drawImage(sourceCanvas, 0, 0, w, h);
  const srcImg = workCtx.getImageData(0, 0, w, h);
  const srcData = srcImg.data;
  const dstImg = outCtx.createImageData(w, h);
  const dstData = dstImg.data;

  const gridStep = Math.max(3, Math.round(Math.min(w, h) / 110));
  const gw = Math.ceil(w / gridStep) + 1;
  const gh = Math.ceil(h / gridStep) + 1;
  const gridLen = gw * gh;
  if (fbGridDX.length < gridLen) {
    fbGridDX = new Float32Array(gridLen);
    fbGridDY = new Float32Array(gridLen);
  }
  const invScaleX = width / w;
  const invScaleY = height / h;
  for (let gy = 0; gy < gh; gy++) {
    const sy = Math.min(h - 1, gy * gridStep);
    const rowOff = gy * gw;
    for (let gx = 0; gx < gw; gx++) {
      const sx = Math.min(w - 1, gx * gridStep);
      const { dx, dy } = computeFractalWarpV2Displacement(sx * invScaleX, sy * invScaleY, params, fieldCtx);
      fbGridDX[rowOff + gx] = dx / invScaleX;
      fbGridDY[rowOff + gx] = dy / invScaleY;
    }
  }
  const maxX = w - 1;
  const maxY = h - 1;
  const invStep = 1 / gridStep;
  for (let y = 0; y < h; y++) {
    const gyf = y * invStep;
    const gy0 = gyf | 0;
    const gy1 = gy0 + 1 < gh ? gy0 + 1 : gy0;
    const ty = gyf - gy0;
    const row0 = gy0 * gw;
    const row1 = gy1 * gw;
    for (let x = 0; x < w; x++) {
      const gxf = x * invStep;
      const gx0 = gxf | 0;
      const gx1 = gx0 + 1 < gw ? gx0 + 1 : gx0;
      const tx = gxf - gx0;
      const i00 = row0 + gx0;
      const i10 = row0 + gx1;
      const i01 = row1 + gx0;
      const i11 = row1 + gx1;
      const dxTop = fbGridDX[i00] + (fbGridDX[i10] - fbGridDX[i00]) * tx;
      const dxBot = fbGridDX[i01] + (fbGridDX[i11] - fbGridDX[i01]) * tx;
      const dx = dxTop + (dxBot - dxTop) * ty;
      const dyTop = fbGridDY[i00] + (fbGridDY[i10] - fbGridDY[i00]) * tx;
      const dyBot = fbGridDY[i01] + (fbGridDY[i11] - fbGridDY[i01]) * tx;
      const dy = dyTop + (dyBot - dyTop) * ty;
      const sx = clampNum(mirrorCoord(x + dx, maxX - 0.001), 0, maxX - 0.001);
      const sy = clampNum(mirrorCoord(y + dy, maxY - 0.001), 0, maxY - 0.001);
      const sx0 = sx | 0;
      const sy0 = sy | 0;
      const fx = sx - sx0;
      const fy = sy - sy0;
      const p00 = (sy0 * w + sx0) * 4;
      const p10 = p00 + 4;
      const p01 = p00 + w * 4;
      const p11 = p01 + 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const di = (y * w + x) * 4;
      dstData[di] = (srcData[p00] * w00 + srcData[p10] * w10 + srcData[p01] * w01 + srcData[p11] * w11) | 0;
      dstData[di + 1] = (srcData[p00 + 1] * w00 + srcData[p10 + 1] * w10 + srcData[p01 + 1] * w01 + srcData[p11 + 1] * w11) | 0;
      dstData[di + 2] = (srcData[p00 + 2] * w00 + srcData[p10 + 2] * w10 + srcData[p01 + 2] * w01 + srcData[p11 + 2] * w11) | 0;
      dstData[di + 3] = (srcData[p00 + 3] * w00 + srcData[p10 + 3] * w10 + srcData[p01 + 3] * w01 + srcData[p11 + 3] * w11) | 0;
    }
  }
  outCtx.putImageData(dstImg, 0, 0);
  targetCtx.save();
  targetCtx.imageSmoothingEnabled = true;
  targetCtx.imageSmoothingQuality = fastSample ? 'medium' : 'high';
  targetCtx.drawImage(fbOut, 0, 0, width, height);
  targetCtx.restore();
}

export interface RenderWarpedFrameV2Options {
  fastSample?: boolean;
  blackFlashAlpha?: number;
  quality?: RenderQualityV2;
}

function applyFlashV2(targetCtx: CanvasRenderingContext2D, width: number, height: number, alpha: number) {
  drawDarkFlash(targetCtx, width, height, Math.min(0.98, alpha));
}

/**
 * Warps the whole composited frame through the v2 Alight Motion–grade fractal field on the GPU.
 * `sourceCanvas` may be opaque (full frame) or transparent (lyric-only layer); alpha is premultiplied.
 */
export function renderWarpedFullFrameV2(
  targetCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceCanvas: HTMLCanvasElement,
  fieldCtx: FractalWarpV2FieldContext,
  params: FractalWarpV2Params,
  options?: RenderWarpedFrameV2Options
): void {
  const fastSample = Boolean(options?.fastSample);
  const blackFlashAlpha = clampNum(options?.blackFlashAlpha ?? 0, 0, 0.98);
  const quality = options?.quality ?? 'preview';
  const u = computeWarpV2Uniforms(params, fieldCtx);
  if (!u.active) {
    targetCtx.drawImage(sourceCanvas, 0, 0, width, height);
    applyFlashV2(targetCtx, width, height, blackFlashAlpha);
    return;
  }

  const state = getGlWarpV2State();
  if (!state) {
    renderWarpedV2CPUFallback(targetCtx, width, height, sourceCanvas, fieldCtx, params, fastSample, quality);
    applyFlashV2(targetCtx, width, height, blackFlashAlpha);
    return;
  }

  const { gl, canvas } = state;
  const renderW = Math.max(64, sourceCanvas.width || width);
  const renderH = Math.max(64, sourceCanvas.height || height);
  try {
    if (gl.isContextLost()) {
      state.contextLost = true;
      cachedGlV2State = null;
      renderWarpedV2CPUFallback(targetCtx, width, height, sourceCanvas, fieldCtx, params, fastSample, quality);
      applyFlashV2(targetCtx, width, height, blackFlashAlpha);
      return;
    }
    if (canvas.width !== renderW || canvas.height !== renderH) {
      canvas.width = renderW;
      canvas.height = renderH;
    }
    gl.viewport(0, 0, renderW, renderH);
    gl.useProgram(state.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, state.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    if (state.texWidth !== renderW || state.texHeight !== renderH) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
      state.texWidth = renderW;
      state.texHeight = renderH;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
    }
    gl.uniform1i(state.uImage, 0);
    gl.uniform2f(state.uResolution, renderW, renderH);
    gl.uniform2f(state.uOrigin, u.originX, u.originY);
    gl.uniform1f(state.uInvScale, u.invScale);
    gl.uniform1f(state.uBaseFreq, u.baseFreq);
    gl.uniform2f(state.uShift, u.shiftX, u.shiftY);
    gl.uniform1f(state.uMaxDispPx, u.maxDispPx);
    gl.uniform1f(state.uLacunarity, u.lacunarity);
    gl.uniform1i(state.uOctaves, u.octaves);
    if (state.uFastSample) gl.uniform1i(state.uFastSample, fastSample ? 1 : 0);
    if (state.uBlackFlash) gl.uniform1f(state.uBlackFlash, blackFlashAlpha);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    targetCtx.save();
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = fastSample ? 'medium' : 'high';
    targetCtx.drawImage(canvas, 0, 0, width, height);
    targetCtx.restore();
    if (!state.uBlackFlash) applyFlashV2(targetCtx, width, height, blackFlashAlpha);
  } catch {
    state.contextLost = true;
    cachedGlV2State = null;
    try {
      renderWarpedV2CPUFallback(targetCtx, width, height, sourceCanvas, fieldCtx, params, fastSample, quality);
    } catch {
      targetCtx.drawImage(sourceCanvas, 0, 0, width, height);
    }
    applyFlashV2(targetCtx, width, height, blackFlashAlpha);
  }
}
