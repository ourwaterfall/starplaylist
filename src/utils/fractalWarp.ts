import { clamp } from './lyrics';
import { drawDarkFlash } from './darkFlash';

export const FRACTAL_WARP_MIN_OCTAVES = 1;
export const FRACTAL_WARP_MAX_OCTAVES = 9;

export interface FractalWarpParams {
  enabled: boolean;
  posXEnabled?: boolean;
  posYEnabled?: boolean;
  parallaxXEnabled?: boolean;
  parallaxYEnabled?: boolean;
  posX: number; // -200..200
  posY: number; // -200..200
  posXSpeed?: number; // -300..300 (displayed as -3.0x..3.0x)
  posYSpeed?: number; // -300..300 (displayed as -3.0x..3.0x)
  parallaxX: number; // -200..200
  parallaxY: number; // -200..200
  parallaxXSpeed?: number; // 0..300 (displayed as 0.0x..3.0x)
  parallaxYSpeed?: number; // 0..300 (displayed as 0.0x..3.0x)
  magnitude: number; // 0..100
  detail: number; // 10..400 (displayed as 0.10..4.00)
  lacunarity: number; // 100..400 (displayed as 1.00..4.00)
  octaves: number; // 1..9
  screenSpace: boolean;
}

export interface FractalWarpFieldContext {
  width: number;
  height: number;
  layerCenterX: number;
  layerCenterY: number;
  layerScale: number;
  currentTimeSec: number;
}

export type RenderQuality = 'preview' | 'export';

// Fast deterministic 8-direction unit gradient table for smooth isotropic 2D Perlin noise
const GRAD_X = new Float32Array([1, -1, 1, -1, 1, -1, 0, 0]);
const GRAD_Y = new Float32Array([1, 1, -1, -1, 0, 0, 1, -1]);
const GRAD_INV_SQRT2 = Math.SQRT1_2;

// Golden-ish non-axis-aligned rotation (cos 37 deg, sin 37 deg) so waves stay organic across 9 octaves
const OCT_COS = 0.7986355;
const OCT_SIN = 0.601815;

const PERM = new Uint8Array(512);
(function initPermutation() {
  const base = new Uint8Array(256);
  for (let i = 0; i < 256; i++) base[i] = i;
  let seed = 0x5f3759df;
  for (let i = 255; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    const tmp = base[i];
    base[i] = base[j];
    base[j] = tmp;
  }
  for (let i = 0; i < 512; i++) PERM[i] = base[i & 255];
})();

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function gradDot(hash: number, x: number, y: number): number {
  const idx = hash & 7;
  const gx = GRAD_X[idx];
  const gy = GRAD_Y[idx];
  const norm = idx < 4 ? GRAD_INV_SQRT2 : 1;
  return (gx * x + gy * y) * norm;
}

/**
 * Smooth 2D gradient (Perlin) noise returning values in [-1, 1].
 */
export function gradientNoise2D(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;

  const X = xi & 255;
  const Y = yi & 255;

  const u = fade(xf);
  const v = fade(yf);

  const aa = PERM[PERM[X] + Y];
  const ab = PERM[PERM[X] + Y + 1];
  const ba = PERM[PERM[X + 1] + Y];
  const bb = PERM[PERM[X + 1] + Y + 1];

  const x1 = lerp(gradDot(aa, xf, yf), gradDot(ba, xf - 1, yf), u);
  const x2 = lerp(gradDot(ab, xf, yf - 1), gradDot(bb, xf - 1, yf - 1), u);
  return lerp(x1, x2, v);
}

/**
 * Normalized multi-octave fractional Brownian motion (fBm) noise matching
 * Alight Motion's Fractal Warp Detail / Lacunarity / Octaves (1..9) controls.
 * Per-octave rotation prevents horizontal/vertical grid banding even at 9 octaves.
 */
export function sampleFractalNoise2D(
  x: number,
  y: number,
  octaves: number,
  lacunarity: number,
  basePixelStep = 0.003
): number {
  const safeOctaves = Math.round(clamp(octaves, FRACTAL_WARP_MIN_OCTAVES, FRACTAL_WARP_MAX_OCTAVES));
  const safeLacunarity = clamp(lacunarity, 1, 4);
  const gain = clamp(0.45 - Math.max(0, safeLacunarity - 1.8) * 0.06, 0.28, 0.48);

  let sum = 0;
  let amp = 1;
  let norm = 0;
  let px = x;
  let py = y;
  let pixelStep = Math.max(0, basePixelStep);

  for (let i = 0; i < safeOctaves; i++) {
    const slopeDamper = 1 / (1 + pixelStep * 14);
    const effAmp = amp * slopeDamper;
    sum += gradientNoise2D(px + i * 19.19, py - i * 13.73) * effAmp;
    norm += effAmp;
    const rx = (OCT_COS * px - OCT_SIN * py) * safeLacunarity;
    const ry = (OCT_SIN * px + OCT_COS * py) * safeLacunarity;
    px = rx;
    py = ry;
    pixelStep *= safeLacunarity;
    amp *= gain;
  }

  return norm > 0 ? clamp((sum / norm) * 1.38, -1, 1) : 0;
}

export interface ComputedWarpUniforms {
  active: boolean;
  maxDispPx: number;
  baseFreq: number;
  lacunarity: number;
  octaves: number;
  shiftX: number;
  shiftY: number;
  originX: number;
  originY: number;
  invScale: number;
}

export function computeWarpUniforms(
  params: FractalWarpParams,
  ctx: FractalWarpFieldContext
): ComputedWarpUniforms {
  if (!params.enabled || params.magnitude <= 0) {
    return {
      active: false,
      maxDispPx: 0,
      baseFreq: 0,
      lacunarity: 2,
      octaves: 3,
      shiftX: 0,
      shiftY: 0,
      originX: ctx.width * 0.5,
      originY: ctx.height * 0.5,
      invScale: 1,
    };
  }

  const refDim = Math.max(1, Math.min(ctx.width, ctx.height));
  // Alight Motion–calibrated displacement amplitude & fluid spatial scale
  const maxDispPx = (clamp(params.magnitude, 0, 100) / 100) * refDim * 0.145;
  const detailFreq = clamp(params.detail, 10, 400) / 100;
  const baseFreq = (2.15 * detailFreq) / refDim;
  const lacunarity = clamp(params.lacunarity, 100, 400) / 100;
  const octaves = Math.round(clamp(params.octaves, FRACTAL_WARP_MIN_OCTAVES, FRACTAL_WARP_MAX_OCTAVES));

  const time = Math.max(0, ctx.currentTimeSec);

  const posXActive = params.posXEnabled !== false;
  const posYActive = params.posYEnabled !== false;
  const posXSpeed = clamp(params.posXSpeed ?? 0, -300, 300) / 100;
  const posYSpeed = clamp(params.posYSpeed ?? 0, -300, 300) / 100;
  const posShiftX = posXActive
    ? (clamp(params.posX, -200, 200) / 100) * 1.85 + posXSpeed * (0.25 + time) * 1.3
    : 0;
  const posShiftY = posYActive
    ? (clamp(params.posY, -200, 200) / 100) * 1.85 + posYSpeed * (0.25 + time) * 1.3
    : 0;

  const parXActive = params.parallaxXEnabled !== false;
  const parYActive = params.parallaxYEnabled !== false;
  const parXSpeed = clamp(params.parallaxXSpeed ?? 100, 0, 300) / 100;
  const parYSpeed = clamp(params.parallaxYSpeed ?? 100, 0, 300) / 100;
  const parX = parXActive ? clamp(params.parallaxX, -200, 200) / 100 : 0;
  const parY = parYActive ? clamp(params.parallaxY, -200, 200) / 100 : 0;
  const parallaxShiftX = parX * (1.0 + time * 0.95 * parXSpeed);
  const parallaxShiftY = parY * (1.0 + time * 0.95 * parYSpeed);

  const originX = params.screenSpace ? ctx.width * 0.5 : ctx.layerCenterX;
  const originY = params.screenSpace ? ctx.height * 0.5 : ctx.layerCenterY;
  const invScale = params.screenSpace ? 1 : 1 / Math.max(0.2, ctx.layerScale);

  return {
    active: true,
    maxDispPx,
    baseFreq,
    lacunarity,
    octaves,
    shiftX: posShiftX + parallaxShiftX,
    shiftY: posShiftY + parallaxShiftY,
    originX,
    originY,
    invScale,
  };
}

/**
 * Computes the (dx, dy) pixel displacement vector at canvas coordinate (px, py).
 * Pure function shared by unit tests and the adaptive CPU fallback.
 */
export function computeFractalWarpDisplacement(
  px: number,
  py: number,
  params: FractalWarpParams,
  ctx: FractalWarpFieldContext
): { dx: number; dy: number } {
  const u = computeWarpUniforms(params, ctx);
  if (!u.active) return { dx: 0, dy: 0 };

  const nx = (px - u.originX) * u.invScale * u.baseFreq - u.shiftX;
  const ny = (py - u.originY) * u.invScale * u.baseFreq - u.shiftY;

  const step = u.baseFreq * u.invScale;
  const dx = sampleFractalNoise2D(nx, ny, u.octaves, u.lacunarity, step) * u.maxDispPx;
  const dy = sampleFractalNoise2D(nx + 43.17, ny + 29.83, u.octaves, u.lacunarity, step) * u.maxDispPx;
  return { dx, dy };
}

// ============================================================================
// GPU WebGL1 Per-Pixel Fractal Warp Compositor (Alight Motion–grade, 9 octaves)
// ============================================================================

const VERTEX_SHADER_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
}
`;

// Isotropic 2D circular-gradient Perlin noise + 9-octave rotated fBm + seamless mirror wrap +
// anti-ringing 16-tap Catmull-Rom bicubic reconstruction for Alight Motion-grade sharpness.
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

vec2 fade2(vec2 t) {
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

// High-entropy precision-safe 2D gradient hash returning exact unit-circle vectors (zero diamond bias)
vec2 grad2(vec2 cell) {
  vec2 wrapped = mod(cell, 512.0);
  vec3 p3 = fract(vec3(wrapped.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  float angle = fract((p3.x + p3.y) * p3.z) * 6.28318530718;
  return vec2(cos(angle), sin(angle));
}

float perlinNoise(vec2 P) {
  vec2 Pi = floor(P);
  vec2 Pf = P - Pi;

  vec2 g00 = grad2(Pi);
  vec2 g10 = grad2(Pi + vec2(1.0, 0.0));
  vec2 g01 = grad2(Pi + vec2(0.0, 1.0));
  vec2 g11 = grad2(Pi + vec2(1.0, 1.0));

  float n00 = dot(g00, Pf);
  float n10 = dot(g10, Pf - vec2(1.0, 0.0));
  float n01 = dot(g01, Pf - vec2(0.0, 1.0));
  float n11 = dot(g11, Pf - vec2(1.0, 1.0));

  vec2 u = fade2(Pf);
  float nx0 = mix(n00, n10, u.x);
  float nx1 = mix(n01, n11, u.x);
  // 1.414 scales [-0.707, 0.707] gradient dot products to natural [-1, 1]
  return 1.41421356 * mix(nx0, nx1, u.y);
}

float fbm(vec2 p, float lac, int octs, float basePixelStep) {
  float gain = clamp(0.45 - max(0.0, lac - 1.8) * 0.06, 0.28, 0.48);
  float sum = 0.0;
  float amp = 1.0;
  float norm = 0.0;
  vec2 pos = p;
  float pixelStep = basePixelStep;

  for (int i = 0; i < 9; i++) {
    if (i < octs) {
      // Slope-damped Nyquist rolloff: octaves 1..9 add buttery organic texture without folding/tearing strokes
      float slopeDamper = 1.0 / (1.0 + pixelStep * 14.0);
      float nyquistFade = 1.0 - smoothstep(0.35, 0.85, pixelStep);
      float effAmp = amp * slopeDamper * nyquistFade;
      if (effAmp > 0.0005) {
        float fi = float(i);
        sum += perlinNoise(pos + vec2(fi * 19.19, -fi * 13.73)) * effAmp;
        norm += effAmp;
      } else {
        break;
      }
      pos = vec2(0.7986355 * pos.x - 0.601815 * pos.y, 0.601815 * pos.x + 0.7986355 * pos.y) * lac;
      pixelStep *= lac;
      amp *= gain;
    }
  }
  return norm > 0.0 ? clamp((sum / norm) * 1.24, -1.0, 1.0) : 0.0;
}

// Seamless mirrored UV wrap so large warps near edges never streak flat border lines (Alight Motion style)
vec2 mirrorUV(vec2 uv) {
  vec2 m = abs(mod(uv + 2.0, 2.0) - 1.0);
  return 1.0 - m;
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

// Crisp anti-ringing 16-tap Catmull-Rom bicubic filter (zero blur on sharp typography edges, zero halos)
vec4 sampleSmooth(sampler2D tex, vec2 texCoord, vec2 texSize) {
  vec2 invTex = 1.0 / texSize;
  vec2 halfTex = invTex * 0.5;
  vec2 pos = texCoord * texSize - 0.5;
  vec2 f = fract(pos);
  vec2 base = floor(pos);

  vec4 wx = catmullRomWeights(f.x);
  vec4 wy = catmullRomWeights(f.y);

  float x0 = clamp((base.x - 0.5) * invTex.x, halfTex.x, 1.0 - halfTex.x);
  float x1 = clamp((base.x + 0.5) * invTex.x, halfTex.x, 1.0 - halfTex.x);
  float x2 = clamp((base.x + 1.5) * invTex.x, halfTex.x, 1.0 - halfTex.x);
  float x3 = clamp((base.x + 2.5) * invTex.x, halfTex.x, 1.0 - halfTex.x);

  vec4 sum = vec4(0.0);
  vec4 c11 = vec4(0.0);
  vec4 c21 = vec4(0.0);
  vec4 c12 = vec4(0.0);
  vec4 c22 = vec4(0.0);

  for (int j = 0; j < 4; j++) {
    float fj = float(j) - 1.0;
    float y = clamp((base.y + fj + 0.5) * invTex.y, halfTex.y, 1.0 - halfTex.y);
    vec4 s0 = texture2D(tex, vec2(x0, y));
    vec4 s1 = texture2D(tex, vec2(x1, y));
    vec4 s2 = texture2D(tex, vec2(x2, y));
    vec4 s3 = texture2D(tex, vec2(x3, y));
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

  float nx = fbm(coord, u_lacunarity, u_octaves, basePixelStep);
  float ny = fbm(coord + vec2(43.17, 29.83), u_lacunarity, u_octaves, basePixelStep);
  vec2 disp = vec2(nx, ny) * u_maxDispPx;

  vec2 warpedUV = mirrorUV((px + disp) / u_resolution);
  vec2 halfTexel = 0.5 / u_resolution;
  vec2 safeUV = clamp(warpedUV, halfTexel, 1.0 - halfTexel);

  vec4 sampled = (u_fastSample == 1)
    ? texture2D(u_image, safeUV)
    : sampleSmooth(u_image, safeUV, u_resolution);
  // dark flash: soft vignette shape while light, uniform when deep (darkFlash.ts flashShape), dithered
  float fa = clamp(u_blackFlash, 0.0, 0.98);
  float fe = smoothstep(0.1, 0.85, length(v_uv - 0.5) * 1.41421356);
  float flashDim = 1.0 - fa * (1.0 - 0.16 * (1.0 - fa) * (1.0 - fe));
  vec3 rgb = sampled.rgb * flashDim;
  if (fa > 0.004) {
    float d1 = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    float d2 = fract(sin(dot(gl_FragCoord.yx + 17.0, vec2(12.9898, 78.233))) * 43758.5453);
    rgb += (d1 + d2 - 1.0) / 255.0 * sampled.a;
  }
  // the texture holds straight (un-premultiplied) colour and the GL canvas is premultiplied: output
  // premultiplied colour so a transparent layer (the lyrics alone, see textCtx) composites cleanly
  gl_FragColor = vec4(clamp(rgb, 0.0, 1.0) * sampled.a, sampled.a);
}
`;

interface GlWarpState {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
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

let cachedGlState: GlWarpState | null = null;
let glDisabled = false;

export function isWebGLWarpAvailable(): boolean {
  return !glDisabled && Boolean(getGlWarpState());
}

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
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

function getGlWarpState(): GlWarpState | null {
  if (glDisabled || typeof document === 'undefined') return null;
  if (cachedGlState && !cachedGlState.contextLost && !cachedGlState.gl.isContextLost()) {
    return cachedGlState;
  }

  try {
    const canvas = document.createElement('canvas');
    const gl = (
      canvas.getContext('webgl', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: true,
        premultipliedAlpha: true,
      }) ||
      canvas.getContext('experimental-webgl', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: true,
        premultipliedAlpha: true,
      })
    ) as WebGLRenderingContext | null;

    if (!gl) {
      glDisabled = true;
      return null;
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
    if (!vs || !fs) {
      glDisabled = true;
      return null;
    }

    const program = gl.createProgram();
    if (!program) {
      glDisabled = true;
      return null;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      glDisabled = true;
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
      glDisabled = true;
      return null;
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const state: GlWarpState = {
      canvas,
      gl,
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
        cachedGlState = null;
      },
      { once: true }
    );

    cachedGlState = state;
    return state;
  } catch {
    glDisabled = true;
    return null;
  }
}

// ============================================================================
// Freeze-Proof Adaptive CPU Fallback (only runs if WebGL is unavailable)
// ============================================================================

let fallbackWorkCanvas: HTMLCanvasElement | null = null;
let fallbackOutCanvas: HTMLCanvasElement | null = null;
let fallbackGridDX: Float32Array = new Float32Array(0);
let fallbackGridDY: Float32Array = new Float32Array(0);

function ensureCanvas(existing: HTMLCanvasElement | null, w: number, h: number): HTMLCanvasElement {
  const canvas = existing ?? document.createElement('canvas');
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return canvas;
}

export function getCpuFallbackDimensions(
  width: number,
  height: number,
  quality: RenderQuality = 'preview'
): { width: number; height: number } {
  const totalPixels = Math.max(1, width * height);
  const maxPreviewPixels = 640_000;
  const scaleRatio = quality === 'export' ? 1 : Math.min(1, Math.sqrt(maxPreviewPixels / totalPixels));
  return {
    width: Math.max(64, Math.floor(width * scaleRatio)),
    height: Math.max(64, Math.floor(height * scaleRatio)),
  };
}

function mirrorCoord(v: number, maxVal: number): number {
  const period = maxVal * 2;
  const m = ((v % period) + period) % period;
  return m > maxVal ? period - m : m;
}

function renderWarpedFrameCPUFallback(
  targetCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceCanvas: HTMLCanvasElement,
  fieldCtx: FractalWarpFieldContext,
  params: FractalWarpParams,
  fastSample = false,
  quality: RenderQuality = 'preview'
): void {
  const fallbackSize = getCpuFallbackDimensions(width, height, quality);
  const w = fallbackSize.width;
  const h = fallbackSize.height;

  fallbackWorkCanvas = ensureCanvas(fallbackWorkCanvas, w, h);
  fallbackOutCanvas = ensureCanvas(fallbackOutCanvas, w, h);

  const workCtx = fallbackWorkCanvas.getContext('2d', { willReadFrequently: true });
  const outCtx = fallbackOutCanvas.getContext('2d');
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

  const gridStep = Math.max(4, Math.round(Math.min(w, h) / 72));
  const gw = Math.ceil(w / gridStep) + 1;
  const gh = Math.ceil(h / gridStep) + 1;
  const gridLen = gw * gh;
  if (fallbackGridDX.length < gridLen) {
    fallbackGridDX = new Float32Array(gridLen);
    fallbackGridDY = new Float32Array(gridLen);
  }

  const invScaleX = width / w;
  const invScaleY = height / h;
  for (let gy = 0; gy < gh; gy++) {
    const sy = Math.min(h - 1, gy * gridStep);
    const rowOff = gy * gw;
    for (let gx = 0; gx < gw; gx++) {
      const sx = Math.min(w - 1, gx * gridStep);
      const { dx, dy } = computeFractalWarpDisplacement(sx * invScaleX, sy * invScaleY, params, fieldCtx);
      fallbackGridDX[rowOff + gx] = dx / invScaleX;
      fallbackGridDY[rowOff + gx] = dy / invScaleY;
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
    const dstRow = y * w;

    for (let x = 0; x < w; x++) {
      const gxf = x * invStep;
      const gx0 = gxf | 0;
      const gx1 = gx0 + 1 < gw ? gx0 + 1 : gx0;
      const tx = gxf - gx0;

      const i00 = row0 + gx0;
      const i10 = row0 + gx1;
      const i01 = row1 + gx0;
      const i11 = row1 + gx1;

      const dxTop = fallbackGridDX[i00] + (fallbackGridDX[i10] - fallbackGridDX[i00]) * tx;
      const dxBot = fallbackGridDX[i01] + (fallbackGridDX[i11] - fallbackGridDX[i01]) * tx;
      const dx = dxTop + (dxBot - dxTop) * ty;

      const dyTop = fallbackGridDY[i00] + (fallbackGridDY[i10] - fallbackGridDY[i00]) * tx;
      const dyBot = fallbackGridDY[i01] + (fallbackGridDY[i11] - fallbackGridDY[i01]) * tx;
      const dy = dyTop + (dyBot - dyTop) * ty;

      const sx = clamp(mirrorCoord(x + dx, maxX - 0.001), 0, maxX - 0.001);
      const sy = clamp(mirrorCoord(y + dy, maxY - 0.001), 0, maxY - 0.001);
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

      const di = (dstRow + x) * 4;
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
  targetCtx.drawImage(fallbackOutCanvas, 0, 0, width, height);
  targetCtx.restore();
}

export interface RenderWarpedFrameOptions {
  fastSample?: boolean;
  blackFlashAlpha?: number;
  quality?: RenderQuality;
}

function applyFallbackFlash(targetCtx: CanvasRenderingContext2D, width: number, height: number, blackFlashAlpha: number) {
  drawDarkFlash(targetCtx, width, height, Math.min(0.98, blackFlashAlpha));
}

/**
 * Warps the entire composited video frame (background + lyrics + watermark + symbol)
 * through one unified Alight Motion–style 9-octave Fractal Warp field on the GPU via WebGL.
 */
export function renderWarpedFullFrame(
  targetCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceCanvas: HTMLCanvasElement,
  fieldCtx: FractalWarpFieldContext,
  params: FractalWarpParams,
  options?: RenderWarpedFrameOptions
): void {
  const fastSample = Boolean(options?.fastSample);
  const blackFlashAlpha = clamp(options?.blackFlashAlpha ?? 0, 0, 0.98);
  const quality = options?.quality ?? 'preview';
  const u = computeWarpUniforms(params, fieldCtx);
  if (!u.active) {
    targetCtx.drawImage(sourceCanvas, 0, 0, width, height);
    applyFallbackFlash(targetCtx, width, height, blackFlashAlpha);
    return;
  }

  const state = getGlWarpState();
  if (!state) {
    renderWarpedFrameCPUFallback(targetCtx, width, height, sourceCanvas, fieldCtx, params, fastSample, quality);
    applyFallbackFlash(targetCtx, width, height, blackFlashAlpha);
    return;
  }

  const { gl, canvas } = state;
  const renderW = Math.max(64, sourceCanvas.width || width);
  const renderH = Math.max(64, sourceCanvas.height || height);

  try {
    if (gl.isContextLost()) {
      state.contextLost = true;
      cachedGlState = null;
      renderWarpedFrameCPUFallback(targetCtx, width, height, sourceCanvas, fieldCtx, params, fastSample, quality);
      applyFallbackFlash(targetCtx, width, height, blackFlashAlpha);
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
    if (state.uFastSample) {
      gl.uniform1i(state.uFastSample, fastSample ? 1 : 0);
    }
    if (state.uBlackFlash) {
      gl.uniform1f(state.uBlackFlash, blackFlashAlpha);
    }

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    targetCtx.save();
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = fastSample ? 'medium' : 'high';
    targetCtx.drawImage(canvas, 0, 0, width, height);
    targetCtx.restore();
    if (!state.uBlackFlash) {
      applyFallbackFlash(targetCtx, width, height, blackFlashAlpha);
    }
  } catch {
    state.contextLost = true;
    cachedGlState = null;
    try {
      renderWarpedFrameCPUFallback(targetCtx, width, height, sourceCanvas, fieldCtx, params, fastSample, quality);
    } catch {
      targetCtx.drawImage(sourceCanvas, 0, 0, width, height);
    }
    applyFallbackFlash(targetCtx, width, height, blackFlashAlpha);
  }
}
