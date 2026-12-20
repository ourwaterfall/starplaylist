import type { DeepGlowSettings, LyricStyleConfig } from '../types/studio';

export const DEEP_GLOW_MIN_RADIUS = 0;
export const DEEP_GLOW_MAX_RADIUS = 2000;
export const DEEP_GLOW_MIN_EXPOSURE = 0;
export const DEEP_GLOW_MAX_EXPOSURE = 10;
export const DEEP_GLOW_MIN_THRESHOLD = 0;
export const DEEP_GLOW_MAX_THRESHOLD = 200; // HDR > 100 glows only super-bright highlights
export const DEEP_GLOW_MIN_SMOOTH = 0;
export const DEEP_GLOW_MAX_SMOOTH = 100;
export const DEEP_GLOW_MIP_COUNT = 6;

export const DEEP_GLOW_DEFAULTS: DeepGlowSettings = {
  enabled: false,
  radius: 360,
  exposure: 1.5,
  threshold: 45,
  thresholdSmooth: 35,
  repeatEdgePixels: true,
  colorMode: 'original',
  glowColor: '#FFFFFF',
};

export const DEEP_GLOW_SWATCHES: readonly { label: string; color: string }[] = [
  { label: 'White', color: '#FFFFFF' },
  { label: 'Gold', color: '#F8DB9B' },
  { label: 'Amber', color: '#FFA94D' },
  { label: 'Rose', color: '#FF6B9E' },
  { label: 'Crimson', color: '#FF4545' },
  { label: 'Violet', color: '#A78BFA' },
  { label: 'Cyan', color: '#38BDF8' },
  { label: 'Lime', color: '#A3E635' },
];

const HEX6_RE = /^#[0-9a-fA-F]{6}$/;

function clampNum(v: unknown, lo: number, hi: number, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.max(lo, Math.min(hi, n));
}

export function normalizeDeepGlow(raw: Partial<DeepGlowSettings> | null | undefined): DeepGlowSettings {
  const d = raw ?? {};
  const colorMode = d.colorMode === 'custom' ? 'custom' : 'original';
  const glowColor =
    typeof d.glowColor === 'string' && HEX6_RE.test(d.glowColor.trim())
      ? d.glowColor.trim().toUpperCase()
      : DEEP_GLOW_DEFAULTS.glowColor;
  return {
    enabled: Boolean(d.enabled),
    radius: clampNum(d.radius, DEEP_GLOW_MIN_RADIUS, DEEP_GLOW_MAX_RADIUS, DEEP_GLOW_DEFAULTS.radius),
    exposure: clampNum(d.exposure, DEEP_GLOW_MIN_EXPOSURE, DEEP_GLOW_MAX_EXPOSURE, DEEP_GLOW_DEFAULTS.exposure),
    threshold: clampNum(d.threshold, DEEP_GLOW_MIN_THRESHOLD, DEEP_GLOW_MAX_THRESHOLD, DEEP_GLOW_DEFAULTS.threshold),
    thresholdSmooth: clampNum(
      d.thresholdSmooth,
      DEEP_GLOW_MIN_SMOOTH,
      DEEP_GLOW_MAX_SMOOTH,
      DEEP_GLOW_DEFAULTS.thresholdSmooth
    ),
    repeatEdgePixels: d.repeatEdgePixels !== false,
    colorMode,
    glowColor,
  };
}

export function getDeepGlowFromStyle(style: Pick<LyricStyleConfig, 'deepGlow'> | null | undefined): DeepGlowSettings {
  return normalizeDeepGlow(style?.deepGlow);
}

export function isDeepGlowActive(settings: DeepGlowSettings): boolean {
  return settings.enabled && settings.exposure > 0.001 && settings.radius > 0.5;
}

/**
 * Pure threshold-smoothness transfer curve matching After Effects Deep Glow:
 * - At smooth = 0, behaves as a hard on/off cutoff at `thresholdPct / 100`.
 * - At smooth > 0, softly feathers pixels sitting just below the cutoff with a smoothstep ramp.
 * - Supports HDR cutoff values above 100% (100..200) so only super-bright highlights glow.
 */
export function computeDeepGlowThresholdGain(
  luma: number,
  thresholdPct: number,
  smoothPct: number
): number {
  const safeLuma = Number.isFinite(luma) ? Math.max(0, luma) : 0;
  const thresh = Math.max(0, Math.min(2, thresholdPct / 100));
  const smooth = Math.max(0, Math.min(1, smoothPct / 100));

  if (smooth <= 0.0001) {
    return safeLuma >= thresh ? 1 : 0;
  }

  // Feather band spans below threshold (and gently into highlights) so edges never pop or flicker
  const knee = Math.max(0.015, smooth * 0.55);
  const lo = Math.max(0, thresh - knee);
  const hi = thresh + knee * 0.35;
  if (hi <= lo) return safeLuma >= thresh ? 1 : 0;
  const t = Math.max(0, Math.min(1, (safeLuma - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/**
 * Physically-inspired inverse-square multi-octave bloom weights across 6 mip levels.
 * Maps Radius (0..2000) smoothly from a tight crisp edge halo at low values to a
 * lush full-frame atmospheric glow at high values.
 */
export function computeDeepGlowMipWeights(radius: number): number[] {
  const r = Math.max(0, Math.min(DEEP_GLOW_MAX_RADIUS, Number.isFinite(radius) ? radius : 0));
  if (r <= 0.5) return [0, 0, 0, 0, 0, 0];

  // Normalized perceptual spread in [0, 1] using sqrt curve so 20..400px feels super responsive
  const spread = Math.pow(r / DEEP_GLOW_MAX_RADIUS, 0.58);
  const activeCenter = spread * (DEEP_GLOW_MIP_COUNT - 0.5);
  const raw: number[] = [];

  for (let i = 0; i < DEEP_GLOW_MIP_COUNT; i++) {
    // Low mips (tight core) always stay present slightly so text never detaches from its halo
    const falloff = i <= activeCenter
      ? Math.pow(0.84, Math.max(0, activeCenter - i) * 0.45)
      : Math.exp(-Math.pow((i - activeCenter) / Math.max(0.55, 0.75 + spread * 0.6), 2) * 2.4);
    // Gentle inverse-square weighting gives classic AE Deep Glow luminous core + silky tail
    const coreBoost = i === 0 ? 0.95 : i === 1 ? 0.9 : i === 2 ? 0.78 : i === 3 ? 0.62 : i === 4 ? 0.46 : 0.34;
    raw.push(falloff * coreBoost);
  }

  const sum = raw.reduce((a, b) => a + b, 0) || 1;
  // Scale energy up gently as radius grows so broad glows stay luminous
  const energy = 0.85 + spread * 0.85;
  return raw.map((w) => (w / sum) * energy);
}

export function hexToRgbNormalized(hex: string): [number, number, number] {
  const safe = HEX6_RE.test(hex) ? hex : '#FFFFFF';
  const r = parseInt(safe.slice(1, 3), 16) / 255;
  const g = parseInt(safe.slice(3, 5), 16) / 255;
  const b = parseInt(safe.slice(5, 7), 16) / 255;
  return [r, g, b];
}

// ============================================================================
// GPU WebGL1 6-Level Dual-Kawase / Tent-Filter Deep Glow Compositor
// ============================================================================

const DG_VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = vec2(a_pos.x * 0.5 + 0.5, a_pos.y * 0.5 + 0.5);
}
`;

// Pass 1: Perceptual luma threshold (with smoothstep feathering) + Exposure + Original/Custom color
const DG_PREFILTER_FRAG_SRC = `
precision highp float;
uniform sampler2D u_tex;
uniform float u_threshold;
uniform float u_smooth;
uniform float u_exposure;
uniform int u_useCustomColor;
uniform vec3 u_glowColor;
uniform int u_repeatEdge;
varying vec2 v_uv;

void main() {
  vec4 src = texture2D(u_tex, v_uv);
  // Decode slightly into quasi-linear energy so brights bloom naturally and darks stay dark
  vec3 lin = pow(max(src.rgb, vec3(0.0)), vec3(1.85));
  float luma = dot(lin, vec3(0.2126, 0.7152, 0.0722));
  // Treat saturated bright colors faithfully using max-channel perceptual blend
  float maxC = max(lin.r, max(lin.g, lin.b));
  float energy = mix(luma, maxC, 0.42);

  // HDR-aware cutoff: threshold in [0..2], >1 targets super-bright highlights
  float effEnergy = energy * (1.0 + max(0.0, u_threshold - 0.85) * 0.15);
  float gain = 0.0;
  if (u_smooth <= 0.0001) {
    gain = effEnergy >= u_threshold ? 1.0 : 0.0;
  } else {
    float knee = max(0.015, u_smooth * 0.55);
    float lo = max(0.0, u_threshold - knee);
    float hi = u_threshold + knee * 0.35;
    gain = smoothstep(lo, max(lo + 0.001, hi), effEnergy);
  }

  // Keep edge attenuation optional: repeat edge pixels ON = border glows cleanly
  if (u_repeatEdge == 0) {
    vec2 edge = smoothstep(vec2(0.0), vec2(0.03), v_uv) * smoothstep(vec2(0.0), vec2(0.03), 1.0 - v_uv);
    gain *= edge.x * edge.y;
  }

  // Subtract partial cutoff floor so HDR highlights glow crisply without lighting up dark backdrops
  float excess = max(0.0, energy - u_threshold * 0.32);
  float intensity = gain * (excess / max(0.001, energy));
  vec3 bloomColor = lin * intensity;
  if (u_useCustomColor == 1) {
    float bluma = dot(bloomColor, vec3(0.2126, 0.7152, 0.0722));
    float bmax = max(bloomColor.r, max(bloomColor.g, bloomColor.b));
    float bStrength = mix(bluma, bmax, 0.55);
    vec3 tintLin = pow(max(u_glowColor, vec3(0.0)), vec3(1.85));
    bloomColor = tintLin * bStrength;
  }

  // Store scaled HDR radiance compressed smoothly into 8-bit FBO range (re-expanded during composite)
  vec3 hdr = bloomColor * u_exposure * 0.25;
  gl_FragColor = vec4(clamp(hdr, 0.0, 1.0), 1.0);
}
`;

// Pass 2: High-quality 13-tap-inspired smooth downsample blur (zero ringing, zero blockiness)
const DG_DOWN_FRAG_SRC = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_texel;
uniform float u_spread;
uniform int u_repeatEdge;
varying vec2 v_uv;

vec3 sampleSafe(vec2 uv) {
  if (u_repeatEdge == 1) {
    return texture2D(u_tex, clamp(uv, u_texel * 0.5, 1.0 - u_texel * 0.5)).rgb;
  }
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec3(0.0);
  return texture2D(u_tex, uv).rgb;
}

void main() {
  vec2 o = u_texel * u_spread;
  vec3 sum = sampleSafe(v_uv) * 0.25;
  sum += sampleSafe(v_uv + vec2( o.x,  0.0)) * 0.125;
  sum += sampleSafe(v_uv + vec2(-o.x,  0.0)) * 0.125;
  sum += sampleSafe(v_uv + vec2( 0.0,  o.y)) * 0.125;
  sum += sampleSafe(v_uv + vec2( 0.0, -o.y)) * 0.125;
  sum += sampleSafe(v_uv + vec2( o.x,  o.y)) * 0.0625;
  sum += sampleSafe(v_uv + vec2(-o.x,  o.y)) * 0.0625;
  sum += sampleSafe(v_uv + vec2( o.x, -o.y)) * 0.0625;
  sum += sampleSafe(v_uv + vec2(-o.x, -o.y)) * 0.0625;
  gl_FragColor = vec4(sum, 1.0);
}
`;

// Pass 3: Smooth tent upsample + weighted sum across all 6 mip levels + soft-knee HDR composite
const DG_COMPOSITE_FRAG_SRC = `
precision highp float;
uniform sampler2D u_base;
uniform sampler2D u_m0;
uniform sampler2D u_m1;
uniform sampler2D u_m2;
uniform sampler2D u_m3;
uniform sampler2D u_m4;
uniform sampler2D u_m5;
uniform float u_w0;
uniform float u_w1;
uniform float u_w2;
uniform float u_w3;
uniform float u_w4;
uniform float u_w5;
uniform float u_blackFlash;
varying vec2 v_uv;

void main() {
  vec4 base = texture2D(u_base, v_uv);
  vec3 bloom = vec3(0.0);
  bloom += texture2D(u_m0, v_uv).rgb * u_w0;
  bloom += texture2D(u_m1, v_uv).rgb * u_w1;
  bloom += texture2D(u_m2, v_uv).rgb * u_w2;
  bloom += texture2D(u_m3, v_uv).rgb * u_w3;
  bloom += texture2D(u_m4, v_uv).rgb * u_w4;
  bloom += texture2D(u_m5, v_uv).rgb * u_w5;

  // Expand back from FBO packing
  bloom *= 4.0;
  // Cinematic filmic soft-knee tone rolloff so Exposure 10 looks lush instead of flat clipped white
  bloom = bloom / (1.0 + bloom * 0.35);

  vec3 baseLin = pow(max(base.rgb, vec3(0.0)), vec3(1.85));
  vec3 combinedLin = baseLin + bloom;
  // Gentle ACES-like highlight shoulder
  combinedLin = combinedLin / (1.0 + max(vec3(0.0), combinedLin - 0.85) * 0.28);
  vec3 outRgb = pow(clamp(combinedLin, 0.0, 1.0), vec3(1.0 / 1.85));

  float flashDim = 1.0 - clamp(u_blackFlash, 0.0, 0.98);
  gl_FragColor = vec4(outRgb * flashDim, base.a);
}
`;

interface FboTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

interface DeepGlowGlState {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  baseTex: WebGLTexture;
  baseW: number;
  baseH: number;
  mips: FboTarget[];
  prefilterProg: WebGLProgram;
  downProg: WebGLProgram;
  compProg: WebGLProgram;
  preLocs: {
    tex: WebGLUniformLocation | null;
    threshold: WebGLUniformLocation | null;
    smooth: WebGLUniformLocation | null;
    exposure: WebGLUniformLocation | null;
    useCustomColor: WebGLUniformLocation | null;
    glowColor: WebGLUniformLocation | null;
    repeatEdge: WebGLUniformLocation | null;
  };
  downLocs: {
    tex: WebGLUniformLocation | null;
    texel: WebGLUniformLocation | null;
    spread: WebGLUniformLocation | null;
    repeatEdge: WebGLUniformLocation | null;
  };
  compLocs: {
    base: WebGLUniformLocation | null;
    m: Array<WebGLUniformLocation | null>;
    w: Array<WebGLUniformLocation | null>;
    blackFlash: WebGLUniformLocation | null;
  };
  contextLost: boolean;
}

let cachedDgState: DeepGlowGlState | null = null;
let dgGlDisabled = false;

function compileDgShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function linkDgProgram(gl: WebGLRenderingContext, vertSrc: string, fragSrc: string): WebGLProgram | null {
  const vs = compileDgShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileDgShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) return null;
  const p = gl.createProgram();
  if (!p) return null;
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    gl.deleteProgram(p);
    return null;
  }
  return p;
}

function createLinearTex(gl: WebGLRenderingContext): WebGLTexture | null {
  const t = gl.createTexture();
  if (!t) return null;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return t;
}

function ensureFbo(gl: WebGLRenderingContext, target: FboTarget, w: number, h: number): void {
  const sw = Math.max(2, w);
  const sh = Math.max(2, h);
  if (target.w === sw && target.h === sh) return;
  target.w = sw;
  target.h = sh;
  gl.bindTexture(gl.TEXTURE_2D, target.tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, sw, sh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.tex, 0);
}

function getDeepGlowGl(): DeepGlowGlState | null {
  if (dgGlDisabled || typeof document === 'undefined') return null;
  if (cachedDgState && !cachedDgState.contextLost && !cachedDgState.gl.isContextLost()) {
    return cachedDgState;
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
      dgGlDisabled = true;
      return null;
    }

    const prefilterProg = linkDgProgram(gl, DG_VERT_SRC, DG_PREFILTER_FRAG_SRC);
    const downProg = linkDgProgram(gl, DG_VERT_SRC, DG_DOWN_FRAG_SRC);
    const compProg = linkDgProgram(gl, DG_VERT_SRC, DG_COMPOSITE_FRAG_SRC);
    if (!prefilterProg || !downProg || !compProg) {
      dgGlDisabled = true;
      return null;
    }

    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    for (const prog of [prefilterProg, downProg, compProg]) {
      gl.useProgram(prog);
      const loc = gl.getAttribLocation(prog, 'a_pos');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    }

    const baseTex = createLinearTex(gl);
    if (!baseTex) {
      dgGlDisabled = true;
      return null;
    }

    const mips: FboTarget[] = [];
    for (let i = 0; i < DEEP_GLOW_MIP_COUNT; i++) {
      const fbo = gl.createFramebuffer();
      const tex = createLinearTex(gl);
      if (!fbo || !tex) {
        dgGlDisabled = true;
        return null;
      }
      mips.push({ fbo, tex, w: 0, h: 0 });
    }

    const state: DeepGlowGlState = {
      canvas,
      gl,
      baseTex,
      baseW: 0,
      baseH: 0,
      mips,
      prefilterProg,
      downProg,
      compProg,
      preLocs: {
        tex: gl.getUniformLocation(prefilterProg, 'u_tex'),
        threshold: gl.getUniformLocation(prefilterProg, 'u_threshold'),
        smooth: gl.getUniformLocation(prefilterProg, 'u_smooth'),
        exposure: gl.getUniformLocation(prefilterProg, 'u_exposure'),
        useCustomColor: gl.getUniformLocation(prefilterProg, 'u_useCustomColor'),
        glowColor: gl.getUniformLocation(prefilterProg, 'u_glowColor'),
        repeatEdge: gl.getUniformLocation(prefilterProg, 'u_repeatEdge'),
      },
      downLocs: {
        tex: gl.getUniformLocation(downProg, 'u_tex'),
        texel: gl.getUniformLocation(downProg, 'u_texel'),
        spread: gl.getUniformLocation(downProg, 'u_spread'),
        repeatEdge: gl.getUniformLocation(downProg, 'u_repeatEdge'),
      },
      compLocs: {
        base: gl.getUniformLocation(compProg, 'u_base'),
        m: Array.from({ length: DEEP_GLOW_MIP_COUNT }, (_, i) => gl.getUniformLocation(compProg, `u_m${i}`)),
        w: Array.from({ length: DEEP_GLOW_MIP_COUNT }, (_, i) => gl.getUniformLocation(compProg, `u_w${i}`)),
        blackFlash: gl.getUniformLocation(compProg, 'u_blackFlash'),
      },
      contextLost: false,
    };

    canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault();
        state.contextLost = true;
        cachedDgState = null;
      },
      { once: true }
    );

    cachedDgState = state;
    return state;
  } catch {
    dgGlDisabled = true;
    return null;
  }
}

let dgFallbackCanvas: HTMLCanvasElement | null = null;
let dgFallbackWork: HTMLCanvasElement | null = null;

function applyDeepGlowFallback(
  targetCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceCanvas: HTMLCanvasElement,
  settings: DeepGlowSettings
): void {
  if (typeof document === 'undefined') {
    targetCtx.drawImage(sourceCanvas, 0, 0, width, height);
    return;
  }
  const blurRadius = Math.max(4, Math.min(180, (settings.radius / 2000) * Math.min(width, height) * 0.28));
  if (!dgFallbackCanvas) dgFallbackCanvas = document.createElement('canvas');
  if (!dgFallbackWork) dgFallbackWork = document.createElement('canvas');
  const ds = Math.max(0.2, Math.min(0.5, 360 / Math.max(width, height)));
  const sw = Math.max(32, Math.round(width * ds));
  const sh = Math.max(32, Math.round(height * ds));
  if (dgFallbackCanvas.width !== sw || dgFallbackCanvas.height !== sh) {
    dgFallbackCanvas.width = sw;
    dgFallbackCanvas.height = sh;
  }
  if (dgFallbackWork.width !== sw || dgFallbackWork.height !== sh) {
    dgFallbackWork.width = sw;
    dgFallbackWork.height = sh;
  }
  const wctx = dgFallbackWork.getContext('2d');
  const bctx = dgFallbackCanvas.getContext('2d');
  if (!wctx || !bctx) {
    targetCtx.drawImage(sourceCanvas, 0, 0, width, height);
    return;
  }
  wctx.clearRect(0, 0, sw, sh);
  wctx.drawImage(sourceCanvas, 0, 0, sw, sh);
  bctx.clearRect(0, 0, sw, sh);
  bctx.filter = `blur(${(blurRadius * ds).toFixed(1)}px)`;
  bctx.drawImage(dgFallbackWork, 0, 0);
  bctx.filter = 'none';

  targetCtx.save();
  targetCtx.drawImage(sourceCanvas, 0, 0, width, height);
  targetCtx.globalCompositeOperation = 'screen';
  targetCtx.globalAlpha = Math.max(0.05, Math.min(0.95, settings.exposure / 6));
  targetCtx.drawImage(dgFallbackCanvas, 0, 0, width, height);
  targetCtx.restore();
}

/**
 * Applies high-quality GPU Deep Glow to a composited frame canvas across any of the 5 styles.
 * Uses a 6-level multi-octave mip pyramid so even Radius 2000 renders in a few milliseconds
 * with smooth exponential light falloff and zero blocky edges.
 */
export function applyDeepGlowToCanvas(
  targetCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceCanvas: HTMLCanvasElement,
  rawSettings: Partial<DeepGlowSettings> | null | undefined,
  options?: { blackFlashAlpha?: number }
): void {
  const settings = normalizeDeepGlow(rawSettings);
  const flashAlpha = Math.max(0, Math.min(0.98, options?.blackFlashAlpha ?? 0));

  if (!isDeepGlowActive(settings)) {
    if (sourceCanvas !== targetCtx.canvas) {
      targetCtx.drawImage(sourceCanvas, 0, 0, width, height);
    }
    if (flashAlpha > 0.004) {
      targetCtx.save();
      targetCtx.fillStyle = `rgba(0, 0, 0, ${flashAlpha.toFixed(4)})`;
      targetCtx.fillRect(0, 0, width, height);
      targetCtx.restore();
    }
    return;
  }

  const state = getDeepGlowGl();
  if (!state) {
    applyDeepGlowFallback(targetCtx, width, height, sourceCanvas, settings);
    if (flashAlpha > 0.004) {
      targetCtx.save();
      targetCtx.fillStyle = `rgba(0, 0, 0, ${flashAlpha.toFixed(4)})`;
      targetCtx.fillRect(0, 0, width, height);
      targetCtx.restore();
    }
    return;
  }

  const { gl, canvas } = state;
  const rw = Math.max(64, sourceCanvas.width || width);
  const rh = Math.max(64, sourceCanvas.height || height);

  try {
    if (gl.isContextLost()) {
      state.contextLost = true;
      cachedDgState = null;
      applyDeepGlowFallback(targetCtx, width, height, sourceCanvas, settings);
      return;
    }

    if (canvas.width !== rw || canvas.height !== rh) {
      canvas.width = rw;
      canvas.height = rh;
    }

    // Upload source canvas once
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, state.baseTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    if (state.baseW !== rw || state.baseH !== rh) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
      state.baseW = rw;
      state.baseH = rh;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
    }

    // Size 6-level mip pyramid (each level halves dimensions down to ~1/64)
    let mw = Math.max(2, rw >> 1);
    let mh = Math.max(2, rh >> 1);
    for (let i = 0; i < DEEP_GLOW_MIP_COUNT; i++) {
      ensureFbo(gl, state.mips[i], mw, mh);
      mw = Math.max(2, mw >> 1);
      mh = Math.max(2, mh >> 1);
    }

    const [gr, gg, gb] = hexToRgbNormalized(settings.glowColor);
    const repeatInt = settings.repeatEdgePixels ? 1 : 0;

    // Pass 1: Threshold + Exposure + Color tint -> mip[0]
    gl.bindFramebuffer(gl.FRAMEBUFFER, state.mips[0].fbo);
    gl.viewport(0, 0, state.mips[0].w, state.mips[0].h);
    gl.useProgram(state.prefilterProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, state.baseTex);
    gl.uniform1i(state.preLocs.tex, 0);
    gl.uniform1f(state.preLocs.threshold, settings.threshold / 100);
    gl.uniform1f(state.preLocs.smooth, settings.thresholdSmooth / 100);
    gl.uniform1f(state.preLocs.exposure, settings.exposure);
    gl.uniform1i(state.preLocs.useCustomColor, settings.colorMode === 'custom' ? 1 : 0);
    gl.uniform3f(state.preLocs.glowColor, gr, gg, gb);
    gl.uniform1i(state.preLocs.repeatEdge, repeatInt);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Pass 2: Smooth multi-scale blur pyramid down mip[1..5]
    const spreadScale = 1.0 + Math.min(2.2, (settings.radius / 2000) * 1.9);
    gl.useProgram(state.downProg);
    gl.uniform1i(state.downLocs.tex, 0);
    gl.uniform1i(state.downLocs.repeatEdge, repeatInt);

    for (let i = 1; i < DEEP_GLOW_MIP_COUNT; i++) {
      const prev = state.mips[i - 1];
      const curr = state.mips[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, curr.fbo);
      gl.viewport(0, 0, curr.w, curr.h);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, prev.tex);
      gl.uniform2f(state.downLocs.texel, 1 / prev.w, 1 / prev.h);
      gl.uniform1f(state.downLocs.spread, spreadScale * (i === 1 ? 1.1 : 1.35));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    // Pass 3: Combine base + 6 weighted bloom mips -> screen
    const weights = computeDeepGlowMipWeights(settings.radius);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, rw, rh);
    gl.useProgram(state.compProg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, state.baseTex);
    gl.uniform1i(state.compLocs.base, 0);

    for (let i = 0; i < DEEP_GLOW_MIP_COUNT; i++) {
      gl.activeTexture(gl.TEXTURE1 + i);
      gl.bindTexture(gl.TEXTURE_2D, state.mips[i].tex);
      gl.uniform1i(state.compLocs.m[i], 1 + i);
      gl.uniform1f(state.compLocs.w[i], weights[i]);
    }
    gl.uniform1f(state.compLocs.blackFlash, flashAlpha);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    targetCtx.save();
    targetCtx.setTransform(1, 0, 0, 1, 0, 0);
    targetCtx.clearRect(0, 0, width, height);
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = 'high';
    targetCtx.drawImage(canvas, 0, 0, width, height);
    targetCtx.restore();
  } catch {
    state.contextLost = true;
    cachedDgState = null;
    applyDeepGlowFallback(targetCtx, width, height, sourceCanvas, settings);
    if (flashAlpha > 0.004) {
      targetCtx.save();
      targetCtx.fillStyle = `rgba(0, 0, 0, ${flashAlpha.toFixed(4)})`;
      targetCtx.fillRect(0, 0, width, height);
      targetCtx.restore();
    }
  }
}
