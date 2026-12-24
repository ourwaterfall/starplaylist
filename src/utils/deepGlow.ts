/**
 * Deep Glow: an After Effects "Deep Glow" / Node Video style bloom for every lyric style.
 *
 * How it works (WebGL2 path, used on every modern phone and desktop browser):
 *  1. The frame is decoded from sRGB to LINEAR light (exact sRGB curve), so light adds up the way
 *     real light does: a blue glow over a white core turns white-hot, not muddy.
 *  2. Prefilter at half resolution: a 13-tap anti-aliased downsample with a Karis (luma-weighted)
 *     average, so single bright pixels never flicker, then a soft-knee threshold (Threshold /
 *     Smooth) and the colour controls (original or custom tint, saturation).
 *  3. A mip chain of up to 10 levels, each a 13-tap downsample (Jimenez / Call of Duty filter) in
 *     16-bit float, so there is no banding and no blockiness at any radius.
 *  4. Upsample back with 9-tap tent filters, adding each level with a physically plausible weight:
 *     equal energy per octave gives an inverse-square tail (the Deep Glow look); Falloff tilts it
 *     tighter or hazier, Radius sets where the tail ends (a smooth roll-off, never a hard edge).
 *     Aspect stretches the filter taps for anamorphic streaks.
 *  5. Composite in linear light over the untouched sharp frame (the crisp core is preserved),
 *     optional chromatic fringe, a soft highlight shoulder instead of hard clipping, back to sRGB,
 *     and a triangular-noise dither so the smooth gradients never band in 8-bit video.
 *
 * Radius is resolution independent (it is defined on a 1080 px tall frame and scaled), so the
 * preview and the full-resolution export look the same.
 *
 * Without WebGL2 a Canvas 2D fallback runs the same idea at quarter resolution (CPU soft-knee
 * threshold + several blurred octaves added together).
 */
import { carryTrackedText } from './textTrack';
import type { DeepGlowSettings, LyricStyleConfig } from '../types/studio';
import { drawDarkFlash } from './darkFlash';

export const DEEP_GLOW_MIN_RADIUS = 0;
export const DEEP_GLOW_MAX_RADIUS = 2000;
export const DEEP_GLOW_MIN_EXPOSURE = 0;
export const DEEP_GLOW_MAX_EXPOSURE = 10;
export const DEEP_GLOW_MIN_THRESHOLD = 0;
export const DEEP_GLOW_MAX_THRESHOLD = 200; // HDR > 100 glows only super-bright highlights
export const DEEP_GLOW_MIN_SMOOTH = 0;
export const DEEP_GLOW_MAX_SMOOTH = 100;
/** Bloom pyramid depth (levels at 1/2 … 1/1024 of the frame). */
export const DEEP_GLOW_MIP_COUNT = 10;
/** Radius is measured on a frame this tall and scaled with the real frame height. */
export const DEEP_GLOW_REFERENCE_HEIGHT = 1080;

export const DEEP_GLOW_DEFAULTS: DeepGlowSettings = {
  enabled: false,
  radius: 360,
  exposure: 1.5,
  threshold: 45,
  thresholdSmooth: 35,
  repeatEdgePixels: true,
  colorMode: 'original',
  glowColor: '#FFFFFF',
  falloff: 50,
  saturation: 100,
  aspect: 0,
  chromatic: 0,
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
    falloff: clampNum(d.falloff, 0, 100, DEEP_GLOW_DEFAULTS.falloff ?? 50),
    saturation: clampNum(d.saturation, 0, 200, DEEP_GLOW_DEFAULTS.saturation ?? 100),
    aspect: clampNum(d.aspect, -100, 100, DEEP_GLOW_DEFAULTS.aspect ?? 0),
    chromatic: clampNum(d.chromatic, 0, 100, DEEP_GLOW_DEFAULTS.chromatic ?? 0),
  };
}

export function getDeepGlowFromStyle(style: Pick<LyricStyleConfig, 'deepGlow'> | null | undefined): DeepGlowSettings {
  return normalizeDeepGlow(style?.deepGlow);
}

export function isDeepGlowActive(settings: DeepGlowSettings): boolean {
  return settings.enabled && settings.exposure > 0.001 && settings.radius > 0.5;
}

/**
 * Brightness the threshold is compared with, from a pixel's brightest sRGB channel (0..1).
 * Up to 90 % it is the channel value itself; above that it expands to 2.0 for pure white, so
 * Threshold values of 100–200 % ("HDR") isolate only the very brightest highlights.
 */
export function deepGlowBrightness(maxChannel: number): number {
  const b = Number.isFinite(maxChannel) ? Math.max(0, maxChannel) : 0;
  return b + Math.max(0, b - 0.9) * 10;
}

/**
 * Pure threshold-smoothness transfer curve matching After Effects Deep Glow:
 * - At smooth = 0, behaves as a hard on/off cutoff at `thresholdPct / 100`.
 * - At smooth > 0, softly feathers pixels sitting just below the cutoff with a smoothstep ramp.
 * - Supports HDR cutoff values above 100% (100..200) so only super-bright highlights glow.
 * The shaders use exactly this curve.
 */
export function computeDeepGlowThresholdGain(luma: number, thresholdPct: number, smoothPct: number): number {
  const safeLuma = Number.isFinite(luma) ? Math.max(0, luma) : 0;
  const thresh = Math.max(0, Math.min(2, thresholdPct / 100));
  const smooth = Math.max(0, Math.min(1, smoothPct / 100));

  if (smooth <= 0.0001) {
    return safeLuma >= thresh ? 1 : 0;
  }
  const knee = Math.max(0.015, smooth * 0.55);
  const lo = Math.max(0, thresh - knee);
  const hi = thresh + knee * 0.35;
  if (hi <= lo) return safeLuma >= thresh ? 1 : 0;
  const t = Math.max(0, Math.min(1, (safeLuma - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/**
 * Radius (0..2000) → reach of the glow in pixels on a frame `frameHeight` tall.
 * 360 (the default) reaches ~0.2 of the frame height; 2000 fills the frame.
 */
export function deepGlowRadiusPx(radius: number, frameHeight = DEEP_GLOW_REFERENCE_HEIGHT): number {
  const r = Math.max(0, Math.min(DEEP_GLOW_MAX_RADIUS, Number.isFinite(radius) ? radius : 0));
  return r * 0.6 * (Math.max(1, frameHeight) / DEEP_GLOW_REFERENCE_HEIGHT);
}

/**
 * Per-level bloom weights. Level i is blurred to roughly sigma = 2^(i+1) px of the full frame.
 * Equal weight per octave = an inverse-square (1/r²) tail, the physically plausible falloff of a
 * light scattering in a lens; `falloff` tilts it (0 tight … 100 hazy). Levels wider than the
 * radius roll off smoothly (log-gaussian), so there is never a visible edge.
 *
 * The weights are normalised on the CORE (the three tightest octaves sum to 1): the glow right
 * around a bright edge keeps the same strength at every radius, and a bigger radius adds a
 * longer tail on top, which is how Deep Glow's Radius behaves.
 *
 * `frameHeight` scales the radius; `levels` is how many pyramid levels exist for this frame.
 */
export function computeDeepGlowMipWeights(
  radius: number,
  falloff = 50,
  frameHeight = DEEP_GLOW_REFERENCE_HEIGHT,
  levels = DEEP_GLOW_MIP_COUNT
): number[] {
  const n = Math.max(1, Math.floor(levels));
  const reach = deepGlowRadiusPx(radius, frameHeight);
  if (reach <= 0.3) return new Array(n).fill(0);
  const f = Math.max(0, Math.min(100, Number.isFinite(falloff) ? falloff : 50)) / 100;
  // Octave tilt: 0 → each octave 0.66x the previous (tight); 0.5 → ~0.93x; 1 → 1.32x (hazy).
  const tilt = Math.pow(2, -(0.6 - f));
  const core = 1 + tilt + tilt * tilt;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const sigma = Math.pow(2, i + 1);
    let w = Math.pow(tilt, i);
    const over = sigma / Math.max(1, reach);
    if (over > 1) {
      const l = Math.log2(over);
      w *= Math.exp(-l * l * 1.6);
    }
    out.push(w / core);
  }
  return out;
}

export function hexToRgbNormalized(hex: string): [number, number, number] {
  const safe = HEX6_RE.test(hex) ? hex : '#FFFFFF';
  const r = parseInt(safe.slice(1, 3), 16) / 255;
  const g = parseInt(safe.slice(3, 5), 16) / 255;
  const b = parseInt(safe.slice(5, 7), 16) / 255;
  return [r, g, b];
}

/** Exact sRGB → linear transfer. */
export function srgbToLinear(c: number): number {
  const v = Math.max(0, Math.min(1, c));
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** Exact linear → sRGB transfer (input clamped to 0..1). */
export function linearToSrgb(c: number): number {
  const v = Math.max(0, Math.min(1, c));
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/**
 * Highlight shoulder used by the composite: values up to 0.8 pass unchanged (the sharp image
 * is untouched), brighter values roll smoothly towards 1 instead of clipping flat.
 */
export function deepGlowShoulder(x: number): number {
  const k = 0.8;
  if (!(x > k)) return Math.max(0, x);
  return k + (1 - k) * (1 - Math.exp(-(x - k) / (1 - k)));
}

/** Anamorphic tap scale for the blur filters: [x, y]. */
export function deepGlowAspectScale(aspect: number): [number, number] {
  const a = Math.max(-100, Math.min(100, Number.isFinite(aspect) ? aspect : 0)) / 100;
  if (a >= 0) return [1 + a * 2.2, Math.max(0.25, 1 - a * 0.75)];
  return [Math.max(0.25, 1 + a * 0.75), 1 - a * 2.2];
}

// ============================================================================
// WebGL2 pipeline
// ============================================================================

const VS = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const COMMON = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform int u_repeat;
vec3 toLin(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
float inside(vec2 uv) {
  if (u_repeat == 1) return 1.0;
  return (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? 0.0 : 1.0;
}
`;

// Source (sRGB, 8-bit) → half-res linear, thresholded, coloured.
const FS_PREFILTER = `${COMMON}
uniform sampler2D u_src;
uniform vec2 u_texel;      // source texel
uniform float u_thr;       // 0..2
uniform float u_smooth;    // 0..1
uniform float u_sat;       // 0..2
uniform int u_custom;
uniform vec3 u_tintLin;
uniform float u_enc;       // 1 = store sqrt-encoded (8-bit targets)
vec3 tap(vec2 uv) { vec4 c = texture(u_src, uv); return toLin(c.rgb) * c.a * inside(uv); }
float karis(vec3 c) { return 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)) * 4.0); }
float gainOf(vec3 lin) {
  vec3 s = toSrgb(lin);
  float b = max(s.r, max(s.g, s.b));
  b = b + max(0.0, b - 0.9) * 10.0;
  if (u_smooth <= 0.0001) return b >= u_thr ? 1.0 : 0.0;
  float knee = max(0.015, u_smooth * 0.55);
  float lo = max(0.0, u_thr - knee);
  float hi = u_thr + knee * 0.35;
  return smoothstep(lo, max(lo + 0.0001, hi), b);
}
void main() {
  vec2 t = u_texel;
  vec2 uv = v_uv;
  // 13-tap downsample (Jimenez 2014) in 5 overlapping 4-tap boxes, each Karis-weighted.
  vec3 A = tap(uv + t * vec2(-2.0, -2.0));
  vec3 B = tap(uv + t * vec2( 0.0, -2.0));
  vec3 C = tap(uv + t * vec2( 2.0, -2.0));
  vec3 D = tap(uv + t * vec2(-1.0, -1.0));
  vec3 E = tap(uv + t * vec2( 1.0, -1.0));
  vec3 F = tap(uv + t * vec2(-2.0,  0.0));
  vec3 G = tap(uv);
  vec3 H = tap(uv + t * vec2( 2.0,  0.0));
  vec3 I = tap(uv + t * vec2(-1.0,  1.0));
  vec3 J = tap(uv + t * vec2( 1.0,  1.0));
  vec3 K = tap(uv + t * vec2(-2.0,  2.0));
  vec3 L = tap(uv + t * vec2( 0.0,  2.0));
  vec3 M = tap(uv + t * vec2( 2.0,  2.0));
  // Threshold each tap before averaging so a dark background never leaks into the glow.
  A *= gainOf(A); B *= gainOf(B); C *= gainOf(C); D *= gainOf(D); E *= gainOf(E); F *= gainOf(F); G *= gainOf(G);
  H *= gainOf(H); I *= gainOf(I); J *= gainOf(J); K *= gainOf(K); L *= gainOf(L); M *= gainOf(M);
  vec3 b0 = (D + E + I + J) * 0.25;
  vec3 b1 = (A + B + F + G) * 0.25;
  vec3 b2 = (B + C + G + H) * 0.25;
  vec3 b3 = (F + G + K + L) * 0.25;
  vec3 b4 = (G + H + L + M) * 0.25;
  float w0 = karis(b0) * 0.5, w1 = karis(b1) * 0.125, w2 = karis(b2) * 0.125, w3 = karis(b3) * 0.125, w4 = karis(b4) * 0.125;
  vec3 c = (b0 * w0 + b1 * w1 + b2 * w2 + b3 * w3 + b4 * w4) / max(1e-5, w0 + w1 + w2 + w3 + w4);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(vec3(0.0), mix(vec3(l), c, u_sat));
  if (u_custom == 1) {
    float tl = max(0.02, dot(u_tintLin, vec3(0.2126, 0.7152, 0.0722)));
    float strength = max(l, max(c.r, max(c.g, c.b)) * 0.6);
    c = u_tintLin * (strength / tl);
  }
  if (u_enc > 0.5) c = sqrt(clamp(c * 0.25, 0.0, 1.0));
  o = vec4(c, 1.0);
}`;

// Level i → level i+1 (13-tap, anamorphic aware).
const FS_DOWN = `${COMMON}
uniform sampler2D u_src;
uniform vec2 u_texel;
uniform vec2 u_aspect;
uniform float u_enc;
vec3 dec(vec3 c) { return u_enc > 0.5 ? c * c * 4.0 : c; }
vec3 tap(vec2 uv) {
  vec2 cuv = u_repeat == 1 ? clamp(uv, u_texel * 0.5, 1.0 - u_texel * 0.5) : uv;
  return dec(texture(u_src, cuv).rgb) * inside(uv);
}
void main() {
  vec2 t = u_texel * u_aspect;
  vec2 uv = v_uv;
  vec3 A = tap(uv + t * vec2(-2.0, -2.0));
  vec3 B = tap(uv + t * vec2( 0.0, -2.0));
  vec3 C = tap(uv + t * vec2( 2.0, -2.0));
  vec3 D = tap(uv + t * vec2(-1.0, -1.0));
  vec3 E = tap(uv + t * vec2( 1.0, -1.0));
  vec3 F = tap(uv + t * vec2(-2.0,  0.0));
  vec3 G = tap(uv);
  vec3 H = tap(uv + t * vec2( 2.0,  0.0));
  vec3 I = tap(uv + t * vec2(-1.0,  1.0));
  vec3 J = tap(uv + t * vec2( 1.0,  1.0));
  vec3 K = tap(uv + t * vec2(-2.0,  2.0));
  vec3 L = tap(uv + t * vec2( 0.0,  2.0));
  vec3 M = tap(uv + t * vec2( 2.0,  2.0));
  vec3 c = (D + E + I + J) * 0.125;
  c += (A + B + F + G) * 0.03125;
  c += (B + C + G + H) * 0.03125;
  c += (F + G + K + L) * 0.03125;
  c += (G + H + L + M) * 0.03125;
  if (u_enc > 0.5) c = sqrt(clamp(c * 0.25, 0.0, 1.0));
  o = vec4(c, 1.0);
}`;

// acc_i = w_i * down_i + tent(acc_{i+1})
const FS_UP = `${COMMON}
uniform sampler2D u_down;   // this level
uniform sampler2D u_prev;   // accumulated smaller level
uniform vec2 u_prevTexel;
uniform vec2 u_aspect;
uniform float u_w;
uniform float u_hasPrev;
uniform float u_enc;
vec3 dec(vec3 c) { return u_enc > 0.5 ? c * c * 4.0 : c; }
vec3 tp(vec2 uv) { return dec(texture(u_prev, uv).rgb); }
void main() {
  vec3 acc = dec(texture(u_down, v_uv).rgb) * u_w;
  if (u_hasPrev > 0.5) {
    vec2 t = u_prevTexel * u_aspect;
    vec3 s = tp(v_uv) * 4.0;
    s += (tp(v_uv + vec2(-t.x, 0.0)) + tp(v_uv + vec2(t.x, 0.0)) + tp(v_uv + vec2(0.0, -t.y)) + tp(v_uv + vec2(0.0, t.y))) * 2.0;
    s += tp(v_uv + vec2(-t.x, -t.y)) + tp(v_uv + vec2(t.x, -t.y)) + tp(v_uv + vec2(-t.x, t.y)) + tp(v_uv + vec2(t.x, t.y));
    acc += s / 16.0;
  }
  if (u_enc > 0.5) acc = sqrt(clamp(acc * 0.25, 0.0, 1.0));
  o = vec4(acc, 1.0);
}`;

const FS_COMPOSITE = `${COMMON}
uniform sampler2D u_base;
uniform sampler2D u_bloom;
uniform vec2 u_bloomTexel;
uniform float u_exposure;
uniform float u_chroma;
uniform float u_flash;
uniform float u_enc;
uniform float u_seed;
vec3 dec(vec3 c) { return u_enc > 0.5 ? c * c * 4.0 : c; }
vec3 tent(vec2 uv) {
  vec2 t = u_bloomTexel;
  vec3 s = dec(texture(u_bloom, uv).rgb) * 4.0;
  s += (dec(texture(u_bloom, uv + vec2(-t.x, 0.0)).rgb) + dec(texture(u_bloom, uv + vec2(t.x, 0.0)).rgb)
     + dec(texture(u_bloom, uv + vec2(0.0, -t.y)).rgb) + dec(texture(u_bloom, uv + vec2(0.0, t.y)).rgb)) * 2.0;
  s += dec(texture(u_bloom, uv + vec2(-t.x, -t.y)).rgb) + dec(texture(u_bloom, uv + vec2(t.x, -t.y)).rgb)
     + dec(texture(u_bloom, uv + vec2(-t.x, t.y)).rgb) + dec(texture(u_bloom, uv + vec2(t.x, t.y)).rgb);
  return s / 16.0;
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + u_seed) * 43758.5453); }
float shoulder(float x) { float k = 0.8; return x <= k ? x : k + (1.0 - k) * (1.0 - exp(-(x - k) / (1.0 - k))); }
void main() {
  vec4 base = texture(u_base, v_uv);
  vec3 bl;
  if (u_chroma > 0.0001) {
    vec2 d = v_uv - 0.5;
    bl.r = tent(0.5 + d * (1.0 - u_chroma)).r;
    bl.g = tent(v_uv).g;
    bl.b = tent(0.5 + d * (1.0 + u_chroma)).b;
  } else {
    bl = tent(v_uv);
  }
  vec3 lin = toLin(base.rgb) + bl * u_exposure;
  lin = vec3(shoulder(lin.r), shoulder(lin.g), shoulder(lin.b));
  // dark flash: soft vignette shape while light, uniform when deep (same curve as darkFlash.ts flashShape)
  float fa = clamp(u_flash, 0.0, 0.98);
  float fe = smoothstep(0.1, 0.85, length(v_uv - 0.5) * 1.41421356);
  lin *= 1.0 - fa * (1.0 - 0.16 * (1.0 - fa) * (1.0 - fe));
  vec3 s = toSrgb(lin);
  // Triangular-PDF dither (+-1 LSB) kills banding in the soft tail.
  float n = hash(gl_FragCoord.xy) + hash(gl_FragCoord.yx + 17.0) - 1.0;
  s += n / 255.0;
  float a = clamp(base.a + max(bl.r, max(bl.g, bl.b)) * u_exposure, 0.0, 1.0);
  o = vec4(clamp(s, 0.0, 1.0) * a, a);
}`;

interface Level {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

interface Prog {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

interface GlState {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  vao: WebGLVertexArrayObject;
  baseTex: WebGLTexture;
  srcTex: WebGLTexture;
  down: Level[];
  up: Level[];
  pre: Prog;
  dn: Prog;
  upP: Prog;
  comp: Prog;
  floatTargets: boolean;
  lost: boolean;
  baseSize: [number, number];
  srcSize: [number, number];
}

let glState: GlState | null = null;
let glDisabled = false;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    if (typeof console !== 'undefined') console.warn('[deepGlow] shader:', gl.getShaderInfoLog(s));
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function program(gl: WebGL2RenderingContext, fs: string, names: string[]): Prog | null {
  const v = compile(gl, gl.VERTEX_SHADER, VS);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  if (!v || !f) return null;
  const p = gl.createProgram();
  if (!p) return null;
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.bindAttribLocation(p, 0, 'a_pos');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    gl.deleteProgram(p);
    return null;
  }
  const u: Record<string, WebGLUniformLocation | null> = {};
  for (const n of names) u[n] = gl.getUniformLocation(p, n);
  return { p, u };
}

function makeTex(gl: WebGL2RenderingContext): WebGLTexture | null {
  const t = gl.createTexture();
  if (!t) return null;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return t;
}

function sizeLevel(gl: WebGL2RenderingContext, lv: Level, w: number, h: number, float: boolean) {
  if (lv.w === w && lv.h === h) return;
  lv.w = w;
  lv.h = h;
  gl.bindTexture(gl.TEXTURE_2D, lv.tex);
  if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, lv.fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, lv.tex, 0);
}

function getGl(): GlState | null {
  if (glDisabled || typeof document === 'undefined') return null;
  if (glState && !glState.lost && !glState.gl.isContextLost()) return glState;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
    }) as WebGL2RenderingContext | null;
    if (!gl) {
      glDisabled = true;
      return null;
    }
    const floatTargets = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    gl.getExtension('OES_texture_float_linear');
    const pre = program(gl, FS_PREFILTER, ['u_src', 'u_texel', 'u_thr', 'u_smooth', 'u_sat', 'u_custom', 'u_tintLin', 'u_enc', 'u_repeat']);
    const dn = program(gl, FS_DOWN, ['u_src', 'u_texel', 'u_aspect', 'u_enc', 'u_repeat']);
    const upP = program(gl, FS_UP, ['u_down', 'u_prev', 'u_prevTexel', 'u_aspect', 'u_w', 'u_hasPrev', 'u_enc', 'u_repeat']);
    const comp = program(gl, FS_COMPOSITE, [
      'u_base', 'u_bloom', 'u_bloomTexel', 'u_exposure', 'u_chroma', 'u_flash', 'u_enc', 'u_seed', 'u_repeat',
    ]);
    const vao = gl.createVertexArray();
    const buf = gl.createBuffer();
    const baseTex = makeTex(gl);
    const srcTex = makeTex(gl);
    if (!pre || !dn || !upP || !comp || !vao || !buf || !baseTex || !srcTex) {
      glDisabled = true;
      return null;
    }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const mk = (): Level | null => {
      const fbo = gl.createFramebuffer();
      const tex = makeTex(gl);
      return fbo && tex ? { fbo, tex, w: 0, h: 0 } : null;
    };
    const down: Level[] = [];
    const up: Level[] = [];
    for (let i = 0; i < DEEP_GLOW_MIP_COUNT; i++) {
      const a = mk();
      const b = mk();
      if (!a || !b) {
        glDisabled = true;
        return null;
      }
      down.push(a);
      up.push(b);
    }
    const state: GlState = {
      canvas, gl, vao, baseTex, srcTex, down, up, pre, dn, upP, comp, floatTargets, lost: false,
      baseSize: [0, 0], srcSize: [0, 0],
    };
    // Float render targets must really be complete, else use 8-bit sqrt-encoded ones.
    if (floatTargets) {
      sizeLevel(gl, down[0], 4, 4, true);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        state.floatTargets = false;
        down[0].w = 0;
      }
    }
    canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault();
        state.lost = true;
        glState = null;
      },
      { once: true }
    );
    glState = state;
    return state;
  } catch {
    glDisabled = true;
    return null;
  }
}

/** True when the high-quality WebGL2 path is available (else the Canvas 2D fallback runs). */
export function isDeepGlowGpuAvailable(): boolean {
  return Boolean(getGl());
}

function upload(gl: WebGL2RenderingContext, tex: WebGLTexture, src: TexImageSource, size: [number, number], w: number, h: number) {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  if (size[0] !== w || size[1] !== h) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    size[0] = w;
    size[1] = h;
  } else {
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
  }
}

let frameSeed = 0;

function runGl(
  state: GlState,
  base: HTMLCanvasElement,
  glowSrc: HTMLCanvasElement,
  s: DeepGlowSettings,
  flash: number,
  exposureScale: number
): HTMLCanvasElement {
  const { gl, canvas } = state;
  const W = Math.max(8, base.width);
  const H = Math.max(8, base.height);
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  gl.bindVertexArray(state.vao);
  gl.disable(gl.BLEND);
  upload(gl, state.baseTex, base, state.baseSize, W, H);
  const sameSrc = glowSrc === base;
  if (!sameSrc) upload(gl, state.srcTex, glowSrc, state.srcSize, glowSrc.width, glowSrc.height);
  const srcTex = sameSrc ? state.baseTex : state.srcTex;
  const sw = sameSrc ? W : glowSrc.width;
  const sh = sameSrc ? H : glowSrc.height;

  // Pyramid sizes
  const sizes: Array<[number, number]> = [];
  let lw = Math.max(2, Math.round(W / 2));
  let lh = Math.max(2, Math.round(H / 2));
  for (let i = 0; i < DEEP_GLOW_MIP_COUNT; i++) {
    sizes.push([lw, lh]);
    if (Math.min(lw, lh) <= 3) break;
    lw = Math.max(2, Math.round(lw / 2));
    lh = Math.max(2, Math.round(lh / 2));
  }
  const n = sizes.length;
  const float = state.floatTargets;
  const enc = float ? 0 : 1;
  const repeat = s.repeatEdgePixels ? 1 : 0;
  const [ax, ay] = deepGlowAspectScale(s.aspect ?? 0);
  for (let i = 0; i < n; i++) {
    sizeLevel(gl, state.down[i], sizes[i][0], sizes[i][1], float);
    sizeLevel(gl, state.up[i], sizes[i][0], sizes[i][1], float);
  }

  // 1. prefilter
  const pre = state.pre;
  gl.useProgram(pre.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, state.down[0].fbo);
  gl.viewport(0, 0, sizes[0][0], sizes[0][1]);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, srcTex);
  gl.uniform1i(pre.u.u_src, 0);
  gl.uniform2f(pre.u.u_texel, 1 / sw, 1 / sh);
  gl.uniform1f(pre.u.u_thr, Math.max(0, Math.min(2, s.threshold / 100)));
  gl.uniform1f(pre.u.u_smooth, Math.max(0, Math.min(1, s.thresholdSmooth / 100)));
  gl.uniform1f(pre.u.u_sat, (s.saturation ?? 100) / 100);
  gl.uniform1i(pre.u.u_custom, s.colorMode === 'custom' ? 1 : 0);
  const [tr, tg, tb] = hexToRgbNormalized(s.glowColor);
  gl.uniform3f(pre.u.u_tintLin, srgbToLinear(tr), srgbToLinear(tg), srgbToLinear(tb));
  gl.uniform1f(pre.u.u_enc, enc);
  gl.uniform1i(pre.u.u_repeat, repeat);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  // 2. downsample chain
  const dn = state.dn;
  gl.useProgram(dn.p);
  gl.uniform1i(dn.u.u_src, 0);
  gl.uniform2f(dn.u.u_aspect, ax, ay);
  gl.uniform1f(dn.u.u_enc, enc);
  gl.uniform1i(dn.u.u_repeat, repeat);
  for (let i = 1; i < n; i++) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, state.down[i].fbo);
    gl.viewport(0, 0, sizes[i][0], sizes[i][1]);
    gl.bindTexture(gl.TEXTURE_2D, state.down[i - 1].tex);
    gl.uniform2f(dn.u.u_texel, 1 / sizes[i - 1][0], 1 / sizes[i - 1][1]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // 3. upsample + weighted accumulate
  const weights = computeDeepGlowMipWeights(s.radius, s.falloff ?? 50, H, n);
  const upP = state.upP;
  gl.useProgram(upP.p);
  gl.uniform1i(upP.u.u_down, 0);
  gl.uniform1i(upP.u.u_prev, 1);
  gl.uniform2f(upP.u.u_aspect, ax, ay);
  gl.uniform1f(upP.u.u_enc, enc);
  gl.uniform1i(upP.u.u_repeat, repeat);
  for (let i = n - 1; i >= 0; i--) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, state.up[i].fbo);
    gl.viewport(0, 0, sizes[i][0], sizes[i][1]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, state.down[i].tex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, i < n - 1 ? state.up[i + 1].tex : state.down[i].tex);
    gl.uniform1f(upP.u.u_hasPrev, i < n - 1 ? 1 : 0);
    if (i < n - 1) gl.uniform2f(upP.u.u_prevTexel, 1 / sizes[i + 1][0], 1 / sizes[i + 1][1]);
    gl.uniform1f(upP.u.u_w, weights[i]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // 4. composite
  const comp = state.comp;
  gl.useProgram(comp.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, W, H);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.baseTex);
  gl.uniform1i(comp.u.u_base, 0);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, state.up[0].tex);
  gl.uniform1i(comp.u.u_bloom, 1);
  gl.uniform2f(comp.u.u_bloomTexel, 1 / sizes[0][0], 1 / sizes[0][1]);
  gl.uniform1f(comp.u.u_exposure, s.exposure * exposureScale);
  gl.uniform1f(comp.u.u_chroma, ((s.chromatic ?? 0) / 100) * 0.06);
  gl.uniform1f(comp.u.u_flash, flash);
  gl.uniform1f(comp.u.u_enc, enc);
  gl.uniform1f(comp.u.u_seed, (frameSeed = (frameSeed + 1) % 97) * 0.37);
  gl.uniform1i(comp.u.u_repeat, repeat);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.activeTexture(gl.TEXTURE0);
  return canvas;
}

// ============================================================================
// Canvas 2D fallback (no WebGL2): quarter-res CPU threshold + summed blurred octaves
// ============================================================================

let fbSmall: HTMLCanvasElement | null = null;
let fbAcc: HTMLCanvasElement | null = null;
const fbLevels: HTMLCanvasElement[] = [];

function sizedCanvas(c: HTMLCanvasElement | null, w: number, h: number): HTMLCanvasElement {
  const out = c ?? document.createElement('canvas');
  if (out.width !== w || out.height !== h) {
    out.width = w;
    out.height = h;
  }
  return out;
}

function fallbackGlowLayer(src: HTMLCanvasElement, s: DeepGlowSettings, frameH: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const sw = Math.max(16, Math.round(src.width / 4));
  const sh = Math.max(16, Math.round(src.height / 4));
  fbSmall = sizedCanvas(fbSmall, sw, sh);
  const sctx = fbSmall.getContext('2d', { willReadFrequently: true });
  if (!sctx) return null;
  sctx.clearRect(0, 0, sw, sh);
  sctx.imageSmoothingEnabled = true;
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(src, 0, 0, sw, sh);
  try {
    const img = sctx.getImageData(0, 0, sw, sh);
    const d = img.data;
    const sat = (s.saturation ?? 100) / 100;
    const custom = s.colorMode === 'custom' ? hexToRgbNormalized(s.glowColor) : null;
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3] / 255;
      if (a <= 0) continue;
      const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
      const gain = computeDeepGlowThresholdGain(deepGlowBrightness(Math.max(r, g, b)), s.threshold, s.thresholdSmooth);
      if (gain <= 0) {
        d[i] = d[i + 1] = d[i + 2] = 0;
        continue;
      }
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      let nr = l + (r - l) * sat, ng = l + (g - l) * sat, nb = l + (b - l) * sat;
      if (custom) {
        const m = Math.max(l, Math.max(r, g, b) * 0.6);
        nr = custom[0] * m; ng = custom[1] * m; nb = custom[2] * m;
      }
      d[i] = Math.max(0, Math.min(255, nr * gain * a * 255));
      d[i + 1] = Math.max(0, Math.min(255, ng * gain * a * 255));
      d[i + 2] = Math.max(0, Math.min(255, nb * gain * a * 255));
      d[i + 3] = 255;
    }
    sctx.putImageData(img, 0, 0);
  } catch {
    // tainted canvas: glow the frame as is
  }
  fbAcc = sizedCanvas(fbAcc, sw, sh);
  const actx = fbAcc.getContext('2d');
  if (!actx) return null;
  actx.clearRect(0, 0, sw, sh);
  actx.globalCompositeOperation = 'lighter';
  const weights = computeDeepGlowMipWeights(s.radius, s.falloff ?? 50, frameH, 8);
  const filterOk = 'filter' in actx;
  let prev: HTMLCanvasElement = fbSmall;
  for (let i = 0; i < weights.length; i++) {
    // level i ~ sigma 2^(i+1) full-res px = 2^(i-1) quarter-res px
    const w = weights[i];
    const lw = Math.max(2, Math.round(sw / Math.pow(2, Math.max(0, i - 1))));
    const lh = Math.max(2, Math.round(sh / Math.pow(2, Math.max(0, i - 1))));
    fbLevels[i] = sizedCanvas(fbLevels[i] ?? null, lw, lh);
    const lctx = fbLevels[i].getContext('2d');
    if (!lctx) break;
    lctx.clearRect(0, 0, lw, lh);
    lctx.imageSmoothingEnabled = true;
    lctx.imageSmoothingQuality = 'high';
    if (filterOk) lctx.filter = 'blur(1px)';
    lctx.drawImage(prev, 0, 0, lw, lh);
    if (filterOk) lctx.filter = 'none';
    prev = fbLevels[i];
    if (w > 0.002) {
      actx.globalAlpha = Math.min(1, w * 2.2);
      actx.imageSmoothingEnabled = true;
      actx.drawImage(fbLevels[i], 0, 0, sw, sh);
    }
    if (Math.min(lw, lh) <= 3) break;
  }
  actx.globalAlpha = 1;
  actx.globalCompositeOperation = 'source-over';
  return fbAcc;
}

function drawFlash(ctx: CanvasRenderingContext2D, width: number, height: number, flash: number) {
  // full-res, soft-edged, dithered dark flash (darkFlash.ts)
  drawDarkFlash(ctx, width, height, flash);
}

function applyFallback(
  targetCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  base: HTMLCanvasElement,
  glowSrc: HTMLCanvasElement,
  s: DeepGlowSettings,
  exposureScale: number
) {
  const layer = fallbackGlowLayer(glowSrc, s, height);
  targetCtx.save();
  targetCtx.setTransform(1, 0, 0, 1, 0, 0);
  if (base !== targetCtx.canvas) {
    targetCtx.globalCompositeOperation = 'source-over';
    targetCtx.drawImage(base, 0, 0, width, height);
  }
  if (layer) {
    targetCtx.globalCompositeOperation = 'lighter';
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = 'high';
    let e = s.exposure * exposureScale * 0.8;
    while (e > 0.01) {
      targetCtx.globalAlpha = Math.min(1, e);
      targetCtx.drawImage(layer, 0, 0, width, height);
      e -= 1;
    }
  }
  targetCtx.restore();
}

export interface DeepGlowApplyOptions {
  blackFlashAlpha?: number;
  /**
   * Glow from this layer instead of the frame itself (e.g. only the lyrics), added onto the frame
   * in linear light. Must be the same size as the frame.
   */
  glowSource?: HTMLCanvasElement | null;
  /** Extra exposure multiplier (styles that drive the glow with their own animation). */
  exposureScale?: number;
}

/**
 * Applies Deep Glow to a composited frame canvas and draws the result into `targetCtx`
 * (which may be the source canvas's own context only via the fallback; normally it is the
 * visible / export canvas). Works for every style.
 */
export function applyDeepGlowToCanvas(
  targetCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceCanvas: HTMLCanvasElement,
  rawSettings: Partial<DeepGlowSettings> | null | undefined,
  options?: DeepGlowApplyOptions
): void {
  applyDeepGlowToCanvasImpl(targetCtx, width, height, sourceCanvas, rawSettings, options);
  // the glow pass is WebGL: hand the source's text positions on to the target (TikTok stamp tracking)
  carryTrackedText(sourceCanvas, targetCtx);
}

function applyDeepGlowToCanvasImpl(
  targetCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceCanvas: HTMLCanvasElement,
  rawSettings: Partial<DeepGlowSettings> | null | undefined,
  options?: DeepGlowApplyOptions
): void {
  const settings = normalizeDeepGlow(rawSettings);
  const flash = Math.max(0, Math.min(0.98, options?.blackFlashAlpha ?? 0));
  const exposureScale = Math.max(0, options?.exposureScale ?? 1);
  const glowSrc = options?.glowSource && options.glowSource.width === sourceCanvas.width && options.glowSource.height === sourceCanvas.height
    ? options.glowSource
    : sourceCanvas;

  if (!isDeepGlowActive(settings) || exposureScale <= 0.0001) {
    if (sourceCanvas !== targetCtx.canvas) {
      targetCtx.save();
      targetCtx.setTransform(1, 0, 0, 1, 0, 0);
      targetCtx.drawImage(sourceCanvas, 0, 0, width, height);
      targetCtx.restore();
    }
    drawFlash(targetCtx, width, height, flash);
    return;
  }

  const state = getGl();
  if (state) {
    try {
      if (state.gl.isContextLost()) throw new Error('lost');
      const out = runGl(state, sourceCanvas, glowSrc, settings, flash, exposureScale);
      targetCtx.save();
      targetCtx.setTransform(1, 0, 0, 1, 0, 0);
      targetCtx.globalCompositeOperation = 'source-over';
      targetCtx.globalAlpha = 1;
      targetCtx.clearRect(0, 0, width, height);
      targetCtx.imageSmoothingEnabled = true;
      targetCtx.imageSmoothingQuality = 'high';
      targetCtx.drawImage(out, 0, 0, width, height);
      targetCtx.restore();
      return;
    } catch {
      state.lost = true;
      glState = null;
    }
  }
  applyFallback(targetCtx, width, height, sourceCanvas, glowSrc, settings, exposureScale);
  drawFlash(targetCtx, width, height, flash);
}
