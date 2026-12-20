/**
 * "Fractal Ridges" (Alight Motion's procedural effect, shader id ridges2), rebuilt for the
 * ilham v1 colour row.
 *
 * Per pixel: p = rotate(screen position + offset + parallax + drift·t, angle) × scale × stretch,
 * a ridged multifractal
 * of smooth 3D gradient noise in [-1, 1] over (p, evolution + seed):
 *   ridge_o = (1 − |noise(p · 2^o)|)^sharp,  value = Σ ridge_o · 0.5^o / Σ 0.5^o  (octaves 1..9)
 * then a contrast cut (value' = clamp((value − c) / (1 − c))) so the valleys go dark and only the
 * crests light up, colour = mix(color1 (valley), color2 (ridge), value'), multiplied by the text layer's alpha
 * so it only shows inside the glyphs. WebGL2 when available, Canvas 2D (CPU, reduced resolution,
 * same maths) otherwise. Deterministic in its inputs, so preview and export match.
 */

export interface FractalRidgesSettings {
  enabled: boolean;
  /** 0..100: how strongly the ridges are blended over the glyph colour. */
  opacity: number;
  /** How the ridges combine with the glyph colour. */
  blend: 'overlay' | 'screen' | 'add' | 'soft-light' | 'normal' | 'difference';
  parallaxX: number;
  parallaxY: number;
  offsetX: number;
  offsetY: number;
  /** -50..50: evolution (noise time) at media time 0. */
  evolution: number;
  /** Evolution added per second of media time (animates the ridges). */
  evolutionSpeed: number;
  /** 0.01..50 */
  scale: number;
  /** 0.01..10 */
  stretchX: number;
  stretchY: number;
  /** 0.1..1.5 */
  intensity: number;
  /** 0..5 */
  seed: number;
  color1: string;
  color2: string;
  /** 1..9 */
  octaves: number;
  /** Offset drift per second of media time (same units as offset: % of the frame height). */
  driftX: number;
  driftY: number;
  /** -180..180°: rotates the noise field (diagonal streaks like the reference). */
  angle: number;
  /** 0..100: how much of the valley level is cut away (higher = thinner, brighter crests). */
  contrast: number;
}

/**
 * Fitted to the reference's colour row and tuned so the ridges read clearly in the preview: bright
 * white crests, diagonal like the letter strokes, that flow steadily through the blue letters
 * (drift sideways ~12 % of the frame height per second and evolve slowly; nothing reseeds or steps
 * between frames, so they never flash). Added on top of the glyph colour with a high contrast cut,
 * so the valleys stay blue and only the crests light up white.
 */
export const FRACTAL_RIDGES_DEFAULTS: FractalRidgesSettings = {
  enabled: true,
  opacity: 100,
  blend: 'add',
  parallaxX: 0,
  parallaxY: 0,
  offsetX: 0,
  offsetY: 0,
  evolution: 0,
  evolutionSpeed: 0.8,
  scale: 1.3,
  stretchX: 0.4,
  stretchY: 1.3,
  intensity: 1.5,
  seed: 0,
  color1: '#000000',
  color2: '#FFFFFF',
  octaves: 2,
  driftX: 12,
  driftY: -3,
  angle: 62,
  contrast: 72,
};

/**
 * Settings saved before the flowing-ridges rework (no `contrast` / `angle` keys) carried the old
 * faint, fast-reseeding look (intensity 0.55, evolution 1.4 / s) that read as flashing. Those are
 * replaced by the current defaults, keeping only whether the effect is on.
 */
export function isLegacyFractalRidges(raw: unknown): boolean {
  return !!raw && typeof raw === 'object' && !('contrast' in (raw as object)) && !('angle' in (raw as object));
}

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const num = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.max(lo, Math.min(hi, n));
};

export function normalizeFractalRidges(raw: unknown): FractalRidgesSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<FractalRidgesSettings>;
  const d = FRACTAL_RIDGES_DEFAULTS;
  const hex = (v: unknown, def: string) => (typeof v === 'string' && HEX6.test(v.trim()) ? v.trim().toUpperCase() : def);
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : d.enabled,
    opacity: num(r.opacity, 0, 100, d.opacity),
    blend: r.blend === 'add' || r.blend === 'normal' || r.blend === 'screen' || r.blend === 'overlay' || r.blend === 'soft-light' || r.blend === 'difference' ? r.blend : d.blend,
    parallaxX: num(r.parallaxX, -10, 10, d.parallaxX),
    parallaxY: num(r.parallaxY, -10, 10, d.parallaxY),
    offsetX: num(r.offsetX, -100, 100, d.offsetX),
    offsetY: num(r.offsetY, -100, 100, d.offsetY),
    evolution: num(r.evolution, -50, 50, d.evolution),
    evolutionSpeed: num(r.evolutionSpeed, -10, 10, d.evolutionSpeed),
    scale: num(r.scale, 0.01, 50, d.scale),
    stretchX: num(r.stretchX, 0.01, 10, d.stretchX),
    stretchY: num(r.stretchY, 0.01, 10, d.stretchY),
    intensity: num(r.intensity, 0.1, 1.5, d.intensity),
    seed: num(r.seed, 0, 5, d.seed),
    color1: hex(r.color1, d.color1),
    color2: hex(r.color2, d.color2),
    octaves: Math.round(num(r.octaves, 1, 9, d.octaves)),
    driftX: num(r.driftX, -50, 50, d.driftX),
    driftY: num(r.driftY, -50, 50, d.driftY),
    angle: num(r.angle, -180, 180, d.angle),
    contrast: num(r.contrast, 0, 100, d.contrast),
  };
}

/** Features per frame height at scale 1 (so scale 1 reads like Alight Motion's default on 720p). */
export const RIDGES_BASE_FREQ = 4.0;

/** Ridge sharpening exponent for an Intensity (1 → 2, the classic squared ridge; higher = softer). */
export function ridgeSharpness(intensity: number): number {
  return 2 / Math.max(0.1, intensity);
}

// ---- CPU noise (identical maths to the shader) -------------------------------------------------

function hash3(x: number, y: number, z: number): number {
  // integer lattice hash → [0, 1)
  let h = Math.imul(x | 0, 0x8da6b343) ^ Math.imul(y | 0, 0xd8163841) ^ Math.imul(z | 0, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const G3: ReadonlyArray<[number, number, number]> = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1],
  [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];

function grad(ix: number, iy: number, iz: number, x: number, y: number, z: number): number {
  const g = G3[Math.floor(hash3(ix, iy, iz) * 12) % 12];
  return g[0] * x + g[1] * y + g[2] * z;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** 3D gradient (Perlin) noise, roughly in [-1, 1]. */
export function perlin3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fade(fx), v = fade(fy), w = fade(fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const n000 = grad(ix, iy, iz, fx, fy, fz);
  const n100 = grad(ix + 1, iy, iz, fx - 1, fy, fz);
  const n010 = grad(ix, iy + 1, iz, fx, fy - 1, fz);
  const n110 = grad(ix + 1, iy + 1, iz, fx - 1, fy - 1, fz);
  const n001 = grad(ix, iy, iz + 1, fx, fy, fz - 1);
  const n101 = grad(ix + 1, iy, iz + 1, fx - 1, fy, fz - 1);
  const n011 = grad(ix, iy + 1, iz + 1, fx, fy - 1, fz - 1);
  const n111 = grad(ix + 1, iy + 1, iz + 1, fx - 1, fy - 1, fz - 1);
  return Math.max(-1, Math.min(1, l(l(l(n000, n100, u), l(n010, n110, u), v), l(l(n001, n101, u), l(n011, n111, u), v), w)));
}

/**
 * Ridged multifractal value (0..1) at a point already in noise space; `z` carries evolution + seed.
 */
export function ridgedValue(px: number, py: number, z: number, octaves: number, sharp: number): number {
  let sum = 0;
  let norm = 0;
  let amp = 1;
  let f = 1;
  const n = Math.max(1, Math.min(9, Math.round(octaves)));
  for (let o = 0; o < n; o++) {
    const r = Math.pow(1 - Math.abs(perlin3(px * f + o * 17.13, py * f - o * 9.71, z * (1 + o * 0.15) + o * 3.7)), sharp);
    sum += r * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

/** Offset (frame heights) at media time `t`: static offset + parallax + drift · t. Continuous in t. */
export function ridgesOffset(s: FractalRidgesSettings, t: number): [number, number] {
  const tt = Number.isFinite(t) ? t : 0;
  const dx = Number.isFinite(s.driftX) ? s.driftX : 0;
  const dy = Number.isFinite(s.driftY) ? s.driftY : 0;
  return [(s.offsetX + s.parallaxX + dx * tt) * 0.01, (s.offsetY + s.parallaxY + dy * tt) * 0.01];
}

/** Contrast cut level 0..0.8 for contrast 0..100. */
export function ridgesCut(s: FractalRidgesSettings): number {
  return (Math.max(0, Math.min(100, Number.isFinite(s.contrast) ? s.contrast : 0)) / 100) * 0.8;
}

/** Applies the contrast cut to a ridge value. */
export function ridgesContrast(v: number, cut: number): number {
  return Math.max(0, Math.min(1, (v - cut) / Math.max(1e-3, 1 - cut)));
}

/**
 * Noise-space coordinates of a frame pixel at media time `t` (frame-height units, then
 * offset + drift, rotation, scale and stretch).
 */
export function ridgeCoords(x: number, y: number, frameH: number, s: FractalRidgesSettings, t = 0): [number, number] {
  const [ox, oy] = ridgesOffset(s, t);
  const bx = x / frameH + ox;
  const by = y / frameH + oy;
  const a = ((Number.isFinite(s.angle) ? s.angle : 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const sn = Math.sin(a);
  const rx = c * bx + sn * by;
  const ry = -sn * bx + c * by;
  return [rx * RIDGES_BASE_FREQ * s.scale * s.stretchX, ry * RIDGES_BASE_FREQ * s.scale * s.stretchY];
}

export function ridgesEvolution(s: FractalRidgesSettings, t: number): number {
  return s.evolution + s.evolutionSpeed * (Number.isFinite(t) ? t : 0) + s.seed * 37.31;
}

/**
 * One ridges pixel as RGBA 0..255: colour mixed valley → ridge by `value`, alpha = the text
 * layer's alpha at that pixel (0..1), so nothing shows outside the glyphs. The GPU path does the
 * same mix in the shader and the same masking with a destination-in composite.
 */
export function ridgesPixel(value: number, textAlpha: number, c1: [number, number, number], c2: [number, number, number]): [number, number, number, number] {
  const v = Math.max(0, Math.min(1, value));
  const a = Math.max(0, Math.min(1, textAlpha));
  return [
    Math.round(255 * (c1[0] + (c2[0] - c1[0]) * v)),
    Math.round(255 * (c1[1] + (c2[1] - c1[1]) * v)),
    Math.round(255 * (c1[2] + (c2[2] - c1[2]) * v)),
    Math.round(255 * a),
  ];
}

// ---- rendering -------------------------------------------------------------------------------

const VERT = `#version 300 es
in vec2 aPos;
void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 uOrigin;   // frame pixel of the canvas' top-left
uniform float uFrameH;
uniform vec2 uOffset;   // (offset + parallax + drift * t) * 0.01
uniform vec2 uRot;      // cos, sin of the angle
uniform float uCut;     // contrast cut
uniform vec2 uFreq;     // base freq * scale * stretch
uniform float uZ;
uniform float uSharp;
uniform int uOct;
uniform vec3 uC1;
uniform vec3 uC2;
uniform float uH;
out vec4 outColor;

uint hash3(ivec3 p){
  uint h = uint(p.x) * 0x8da6b343u ^ uint(p.y) * 0xd8163841u ^ uint(p.z) * 0xcb1ab31fu;
  h = (h ^ (h >> 13u)) * 0x5bd1e995u;
  h ^= h >> 15u;
  return h;
}
float grad(ivec3 i, vec3 f){
  uint g = uint(floor(float(hash3(i)) / 4294967296.0 * 12.0)) % 12u;
  vec3 v;
  if (g == 0u) v = vec3(1,1,0); else if (g == 1u) v = vec3(-1,1,0); else if (g == 2u) v = vec3(1,-1,0);
  else if (g == 3u) v = vec3(-1,-1,0); else if (g == 4u) v = vec3(1,0,1); else if (g == 5u) v = vec3(-1,0,1);
  else if (g == 6u) v = vec3(1,0,-1); else if (g == 7u) v = vec3(-1,0,-1); else if (g == 8u) v = vec3(0,1,1);
  else if (g == 9u) v = vec3(0,-1,1); else if (g == 10u) v = vec3(0,1,-1); else v = vec3(0,-1,-1);
  return dot(v, f);
}
vec3 fade3(vec3 t){ return t*t*t*(t*(t*6.0-15.0)+10.0); }
float perlin3(vec3 p){
  vec3 fl = floor(p); ivec3 i = ivec3(fl); vec3 f = p - fl; vec3 u = fade3(f);
  float n000 = grad(i, f);
  float n100 = grad(i+ivec3(1,0,0), f-vec3(1,0,0));
  float n010 = grad(i+ivec3(0,1,0), f-vec3(0,1,0));
  float n110 = grad(i+ivec3(1,1,0), f-vec3(1,1,0));
  float n001 = grad(i+ivec3(0,0,1), f-vec3(0,0,1));
  float n101 = grad(i+ivec3(1,0,1), f-vec3(1,0,1));
  float n011 = grad(i+ivec3(0,1,1), f-vec3(0,1,1));
  float n111 = grad(i+ivec3(1,1,1), f-vec3(1,1,1));
  float v = mix(mix(mix(n000,n100,u.x), mix(n010,n110,u.x), u.y), mix(mix(n001,n101,u.x), mix(n011,n111,u.x), u.y), u.z);
  return clamp(v, -1.0, 1.0);
}
void main(){
  vec2 pix = uOrigin + vec2(gl_FragCoord.x, uH - gl_FragCoord.y);
  vec2 b = pix / uFrameH + uOffset;
  vec2 p = vec2(uRot.x * b.x + uRot.y * b.y, -uRot.y * b.x + uRot.x * b.y) * uFreq;
  float sum = 0.0, norm = 0.0, amp = 1.0, f = 1.0;
  for (int o = 0; o < 9; o++) {
    if (o >= uOct) break;
    float fo = float(o);
    float r = pow(1.0 - abs(perlin3(vec3(p.x*f + fo*17.13, p.y*f - fo*9.71, uZ*(1.0+fo*0.15) + fo*3.7))), uSharp);
    sum += r*amp; norm += amp; amp *= 0.5; f *= 2.0;
  }
  float v = clamp((sum / norm - uCut) / max(0.001, 1.0 - uCut), 0.0, 1.0);
  outColor = vec4(mix(uC1, uC2, v), 1.0);
}`;

interface GlState {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  prog: WebGLProgram;
  loc: Record<string, WebGLUniformLocation | null>;
}

let glState: GlState | null | undefined;

function initGl(): GlState | null {
  if (glState !== undefined) return glState;
  glState = null;
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
    if (!gl) return null;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const loc: GlState['loc'] = {};
    for (const n of ['uOrigin', 'uFrameH', 'uOffset', 'uRot', 'uCut', 'uFreq', 'uZ', 'uSharp', 'uOct', 'uC1', 'uC2', 'uH']) loc[n] = gl.getUniformLocation(prog, n);
    glState = { canvas, gl, prog, loc };
  } catch {
    glState = null;
  }
  return glState;
}

const rgb01 = (hex: string): [number, number, number] => {
  const h = HEX6.test(hex) ? hex : '#FFFFFF';
  return [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
};

let cpuCanvas: HTMLCanvasElement | null = null;

/** Force the Canvas 2D path (tests / comparison). */
export const fractalRidgesDebug = { forceCpu: false };

/**
 * Renders the ridges for the frame rectangle (x, y, w, h) of a frame `frameH` pixels tall at media
 * time `t`. Returns a canvas exactly w × h (CSS px), or null when it cannot draw.
 */
export function renderFractalRidges(
  x: number,
  y: number,
  w: number,
  h: number,
  frameH: number,
  t: number,
  s: FractalRidgesSettings
): HTMLCanvasElement | null {
  const W = Math.max(1, Math.ceil(w));
  const H = Math.max(1, Math.ceil(h));
  const z = ridgesEvolution(s, t);
  const sharp = ridgeSharpness(s.intensity);
  const g = fractalRidgesDebug.forceCpu ? null : initGl();
  if (g) {
    const { gl, canvas, prog, loc } = g;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    gl.viewport(0, 0, W, H);
    gl.useProgram(prog);
    gl.uniform2f(loc.uOrigin, x, y);
    gl.uniform1f(loc.uFrameH, frameH);
    const [ox, oy] = ridgesOffset(s, t);
    const ang = ((Number.isFinite(s.angle) ? s.angle : 0) * Math.PI) / 180;
    gl.uniform2f(loc.uOffset, ox, oy);
    gl.uniform2f(loc.uRot, Math.cos(ang), Math.sin(ang));
    gl.uniform1f(loc.uCut, ridgesCut(s));
    gl.uniform2f(loc.uFreq, RIDGES_BASE_FREQ * s.scale * s.stretchX, RIDGES_BASE_FREQ * s.scale * s.stretchY);
    gl.uniform1f(loc.uZ, z);
    gl.uniform1f(loc.uSharp, sharp);
    gl.uniform1i(loc.uOct, s.octaves);
    gl.uniform3fv(loc.uC1, rgb01(s.color1));
    gl.uniform3fv(loc.uC2, rgb01(s.color2));
    gl.uniform1f(loc.uH, H);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return canvas;
  }
  // Canvas 2D fallback: same maths at reduced resolution (≈2 px per sample at 720p), scaled up smoothly.
  if (typeof document === 'undefined') return null;
  const q = Math.max(2, Math.round(frameH / 360));
  const sw = Math.max(1, Math.ceil(W / q));
  const shh = Math.max(1, Math.ceil(H / q));
  const small = document.createElement('canvas');
  small.width = sw;
  small.height = shh;
  const sctx = small.getContext('2d');
  if (!sctx) return null;
  const img = sctx.createImageData(sw, shh);
  const c1 = rgb01(s.color1);
  const c2 = rgb01(s.color2);
  const cut = ridgesCut(s);
  for (let j = 0; j < shh; j++) {
    for (let i = 0; i < sw; i++) {
      const [nx, ny] = ridgeCoords(x + (i + 0.5) * q, y + (j + 0.5) * q, frameH, s, t);
      const v = ridgesContrast(ridgedValue(nx, ny, z, s.octaves, sharp), cut);
      const o = (j * sw + i) * 4;
      img.data.set(ridgesPixel(v, 1, c1, c2), o);
    }
  }
  sctx.putImageData(img, 0, 0);
  if (!cpuCanvas) cpuCanvas = document.createElement('canvas');
  cpuCanvas.width = W;
  cpuCanvas.height = H;
  const c = cpuCanvas.getContext('2d');
  if (!c) return null;
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  c.drawImage(small, 0, 0, W, H);
  return cpuCanvas;
}
