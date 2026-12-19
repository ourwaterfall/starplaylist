import { clamp } from './lyrics';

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
  octaves: number; // 1..4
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
 * Alight Motion's Fractal Warp Detail / Lacunarity / Octaves controls.
 * Uses Pythagorean 3-4-5 per-octave rotation (0.8, -0.6; 0.6, 0.8) so wave
 * fronts never align artificially along horizontal or vertical axes.
 */
export function sampleFractalNoise2D(
  x: number,
  y: number,
  octaves: number,
  lacunarity: number
): number {
  const safeOctaves = Math.round(clamp(octaves, 1, 4));
  const safeLacunarity = clamp(lacunarity, 1, 4);
  const gain = clamp(0.41 + (safeLacunarity - 1) * 0.055, 0.41, 0.58);

  let sum = 0;
  let amp = 1;
  let norm = 0;
  let px = x;
  let py = y;

  for (let i = 0; i < safeOctaves; i++) {
    sum += gradientNoise2D(px + i * 17.31, py - i * 11.47) * amp;
    norm += amp;
    // Rotate + scale coordinates for organic fluid swirling across octaves
    const rx = (0.8 * px - 0.6 * py) * safeLacunarity;
    const ry = (0.6 * px + 0.8 * py) * safeLacunarity;
    px = rx;
    py = ry;
    amp *= gain;
  }

  return norm > 0 ? clamp((sum / norm) * 1.48, -1, 1) : 0;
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
  const maxDispPx = (clamp(params.magnitude, 0, 100) / 100) * refDim * 0.135;
  const detailFreq = clamp(params.detail, 10, 400) / 100;
  const baseFreq = (3.1 * detailFreq) / refDim;
  const lacunarity = clamp(params.lacunarity, 100, 400) / 100;
  const octaves = Math.round(clamp(params.octaves, 1, 4));

  const time = Math.max(0, ctx.currentTimeSec);

  const posXActive = params.posXEnabled !== false;
  const posYActive = params.posYEnabled !== false;
  const posXSpeed = clamp(params.posXSpeed ?? 0, -300, 300) / 100;
  const posYSpeed = clamp(params.posYSpeed ?? 0, -300, 300) / 100;
  const posShiftX = posXActive
    ? (clamp(params.posX, -200, 200) / 100) * 1.8 + posXSpeed * (0.25 + time) * 1.25
    : 0;
  const posShiftY = posYActive
    ? (clamp(params.posY, -200, 200) / 100) * 1.8 + posYSpeed * (0.25 + time) * 1.25
    : 0;

  const parXActive = params.parallaxXEnabled !== false;
  const parYActive = params.parallaxYEnabled !== false;
  const parXSpeed = clamp(params.parallaxXSpeed ?? 100, 0, 300) / 100;
  const parYSpeed = clamp(params.parallaxYSpeed ?? 100, 0, 300) / 100;
  const parX = parXActive ? clamp(params.parallaxX, -200, 200) / 100 : 0;
  const parY = parYActive ? clamp(params.parallaxY, -200, 200) / 100 : 0;
  const parallaxShiftX = parX * (1.0 + time * 0.9 * parXSpeed);
  const parallaxShiftY = parY * (1.0 + time * 0.9 * parYSpeed);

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

  const dx = sampleFractalNoise2D(nx, ny, u.octaves, u.lacunarity) * u.maxDispPx;
  const dy = sampleFractalNoise2D(nx + 43.17, ny + 29.83, u.octaves, u.lacunarity) * u.maxDispPx;
  return { dx, dy };
}

// ============================================================================
// GPU WebGL1 Per-Pixel Fractal Warp Compositor (Alight Motion–grade quality)
// ============================================================================

const VERTEX_SHADER_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  // Map NDC (-1..1, +1 top) -> Canvas UV (0..1, 0 top)
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
}
`;

// Smooth Ashima-style 2D Perlin gradient noise + rotated fBm + 4-bilinear-tap
// cubic reconstruction so typography, watermarks, symbols, and backgrounds stay razor sharp.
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

vec4 mod289(vec4 x) {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}

vec4 permute(vec4 x) {
  return mod289(((x * 34.0) + 1.0) * x);
}

vec4 taylorInvSqrt(vec4 r) {
  return 1.79284291400159 - 0.85373472095314 * r;
}

vec2 fade2(vec2 t) {
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

float perlinNoise(vec2 P) {
  vec4 Pi = floor(P.xyxy) + vec4(0.0, 0.0, 1.0, 1.0);
  vec4 Pf = fract(P.xyxy) - vec4(0.0, 0.0, 1.0, 1.0);
  Pi = mod289(Pi);
  vec4 ix = Pi.xzxz;
  vec4 iy = Pi.yyww;
  vec4 fx = Pf.xzxz;
  vec4 fy = Pf.yyww;

  vec4 i = permute(permute(ix) + iy);
  vec4 gx = fract(i * (1.0 / 41.0)) * 2.0 - 1.0;
  vec4 gy = abs(gx) - 0.5;
  vec4 tx = floor(gx + 0.5);
  gx = gx - tx;

  vec2 g00 = vec2(gx.x, gy.x);
  vec2 g10 = vec2(gx.y, gy.y);
  vec2 g01 = vec2(gx.z, gy.z);
  vec2 g11 = vec2(gx.w, gy.w);

  vec4 norm = taylorInvSqrt(vec4(dot(g00, g00), dot(g01, g01), dot(g10, g10), dot(g11, g11)));
  g00 *= norm.x;
  g01 *= norm.y;
  g10 *= norm.z;
  g11 *= norm.w;

  float n00 = dot(g00, vec2(fx.x, fy.x));
  float n10 = dot(g10, vec2(fx.y, fy.y));
  float n01 = dot(g01, vec2(fx.z, fy.z));
  float n11 = dot(g11, vec2(fx.w, fy.w));

  vec2 fade_xy = fade2(Pf.xy);
  vec2 n_x = mix(vec2(n00, n01), vec2(n10, n11), fade_xy.x);
  float n_xy = mix(n_x.x, n_x.y, fade_xy.y);
  return 2.15 * n_xy;
}

float fbm(vec2 p, float lac, int octs, float basePixelStep) {
  float gain = clamp(0.41 + (lac - 1.0) * 0.055, 0.41, 0.58);
  float sum = 0.0;
  float amp = 1.0;
  float norm = 0.0;
  vec2 pos = p;
  float pixelStep = basePixelStep;

  for (int i = 0; i < 4; i++) {
    if (i < octs) {
      // Smooth Nyquist anti-aliasing: fade out octaves smaller than ~2px so extreme Detail+Lacunarity stays liquid
      float nyquistFade = 1.0 - smoothstep(0.18, 0.48, pixelStep);
      float effAmp = amp * nyquistFade;
      if (effAmp > 0.001) {
        float fi = float(i);
        sum += perlinNoise(pos + vec2(fi * 17.31, -fi * 11.47)) * effAmp;
        norm += effAmp;
      }
      pos = vec2(0.8 * pos.x - 0.6 * pos.y, 0.6 * pos.x + 0.8 * pos.y) * lac;
      pixelStep *= lac;
      amp *= gain;
    }
  }
  return norm > 0.0 ? clamp((sum / norm) * 1.15, -1.0, 1.0) : 0.0;
}

// Crisp GPU-Gems 4-bilinear-tap cubic filter prevents blur/jaggies on curved text
vec4 cubicWeights(float v) {
  vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v;
  vec4 s = n * n * n;
  float x = s.x;
  float y = s.y - 4.0 * s.x;
  float z = s.z - 4.0 * s.y + 6.0 * s.x;
  float w = 6.0 - x - y - z;
  return vec4(x, y, z, w) * (1.0 / 6.0);
}

vec4 sampleSmooth(sampler2D tex, vec2 texCoord, vec2 texSize) {
  vec2 invTexSize = 1.0 / texSize;
  vec2 tc = texCoord * texSize - 0.5;
  vec2 fxy = fract(tc);
  tc -= fxy;

  vec4 xcubic = cubicWeights(fxy.x);
  vec4 ycubic = cubicWeights(fxy.y);

  vec4 c = tc.xxyy + vec2(-0.5, 1.5).xyxy;
  vec4 s = vec4(xcubic.xz + xcubic.yw, ycubic.xz + ycubic.yw);
  vec4 offset = c + vec4(xcubic.yw, ycubic.yw) / s;
  offset *= invTexSize.xxyy;

  vec2 uv00 = clamp(offset.xz, invTexSize * 0.5, 1.0 - invTexSize * 0.5);
  vec2 uv10 = clamp(offset.yz, invTexSize * 0.5, 1.0 - invTexSize * 0.5);
  vec2 uv01 = clamp(offset.xw, invTexSize * 0.5, 1.0 - invTexSize * 0.5);
  vec2 uv11 = clamp(offset.yw, invTexSize * 0.5, 1.0 - invTexSize * 0.5);

  vec4 sample0 = texture2D(tex, uv00);
  vec4 sample1 = texture2D(tex, uv10);
  vec4 sample2 = texture2D(tex, uv01);
  vec4 sample3 = texture2D(tex, uv11);

  float sx = s.x / (s.x + s.y);
  float sy = s.z / (s.z + s.w);

  return mix(mix(sample3, sample2, sx), mix(sample1, sample0, sx), sy);
}

void main() {
  vec2 px = v_uv * u_resolution;
  vec2 coord = (px - u_origin) * u_invScale * u_baseFreq - u_shift;
  float basePixelStep = u_baseFreq * u_invScale;

  float dx = fbm(coord, u_lacunarity, u_octaves, basePixelStep) * u_maxDispPx;
  float dy = fbm(coord + vec2(43.17, 29.83), u_lacunarity, u_octaves, basePixelStep) * u_maxDispPx;

  vec2 warpedUV = (px + vec2(dx, dy)) / u_resolution;
  vec2 halfTexel = 0.5 / u_resolution;
  vec2 safeUV = clamp(warpedUV, halfTexel, 1.0 - halfTexel);

  // Adaptive crisp sampling: fast bilinear during stressed live preview, 4-tap cubic otherwise
  vec4 sampled = (u_fastSample == 1)
    ? texture2D(u_image, safeUV)
    : sampleSmooth(u_image, safeUV, u_resolution);
  float flashDim = 1.0 - clamp(u_blackFlash, 0.0, 0.98);
  gl_FragColor = vec4(sampled.rgb * flashDim, sampled.a);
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
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );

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

      const sx = clamp(x + dx, 0, maxX - 0.001);
      const sy = clamp(y + dy, 0, maxY - 0.001);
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
      dstData[di + 3] = 255;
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
  if (blackFlashAlpha > 0.004) {
    targetCtx.save();
    targetCtx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.98, blackFlashAlpha).toFixed(4)})`;
    targetCtx.fillRect(0, 0, width, height);
    targetCtx.restore();
  }
}

/**
 * Warps the entire composited video frame (background + lyrics + watermark + symbol)
 * through one unified Alight Motion–style Fractal Warp field on the GPU via WebGL,
 * guaranteeing 100% synced distortion across all elements with zero-alloc texture streaming.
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
