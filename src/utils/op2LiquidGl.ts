/**
 * ourplaylist v2 liquid effects on WebGL2 (v20): the liquid looks are drawn by warping the actual
 * rendered lyric text (the text layer the renderer painted), not by drawing shapes next to it.
 *
 *  - Liquid text v2 / Liquid drops ("goo" pass): every drip is a signed-distance shape (funnel ->
 *    body -> round tip, a long spindle once it lets go, a pointed stub springing back, bulb drops)
 *    joined to the letters with a smooth minimum (a metaball fillet, so the drip grows out of the
 *    glyph's own bottom edge), and the glyph itself sags: the pixels of the letter's lower part are
 *    pulled down over the drip (real displacement of the text). Anti-aliased from the distance field
 *    at any size. The drip's colour is read from the letter it hangs from.
 *  - Liquid text v1 ("melt" pass): each line's glyphs stretch down from the row's top by a smooth,
 *    column-varying amount (stems run into long streaks), with a vertical smear (motion blur in the
 *    stretch direction), a slight liquid sway, and a fade; lines that do not melt leave with a
 *    horizontal smear.
 *
 * Everything is a pure function of the song time (the uniforms come from op2LiquidFx.ts), so the live
 * preview and the export draw the same frames. One GL canvas at frame size; only the region that
 * changes is drawn (scissor) and copied back. Returns false when WebGL2 is unavailable: the caller
 * keeps the Canvas 2D approximation (op2LiquidFxRender.ts).
 */

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

/** Max drip shapes per goo pass. */
export const OP2_GL_MAX_BLOBS = 24;

/** Shape kinds (keep in sync with FS_GOO). */
export const BlobKind = {
  /** Liquid text v2 attached drip: a = depth (caps), b = pinch 0-1, c = funnel / stroke, d = width k. */
  Grow: 0,
  /** Liquid text v2 stub left on the letter: a = stub length (caps), d = width k. */
  Stub: 1,
  /** Liquid text v2 falling spindle: a = top (caps below the letter), b = length (caps), d = width k. */
  Spindle: 2,
  /** Liquid drops hanging drip: a = hang (caps), b = bulb radius (caps), c = neck 0-1, d = shoulder half-width (px). */
  Hang: 3,
  /** Liquid drops falling drop: a = centre (caps below the letter), b = radius (caps), c = vertical stretch. */
  Drop: 4,
} as const;
export type BlobKind = (typeof BlobKind)[keyof typeof BlobKind];

export interface GooBlob {
  kind: BlobKind;
  /** Centre x and the letter's bottom at that x (frame px, top-down). */
  x: number;
  y: number;
  /** The letter's stroke there (px). */
  stroke: number;
  a: number;
  b: number;
  c: number;
  d: number;
  /** Hollow (stretched counter) inside a v2 drip. */
  hollow: boolean;
}

export interface GooParams {
  W: number;
  H: number;
  /** Cap height, px. */
  cap: number;
  blobs: GooBlob[];
  /** Region to redraw (frame px). */
  region: { x0: number; y0: number; x1: number; y1: number };
}

export interface MeltRow {
  /** The row's band in the text layer (frame px). */
  top: number;
  bottom: number;
  x0: number;
  x1: number;
  /** Cap of the row, px. */
  cap: number;
  /** Melt progress 0-1 (0 = untouched). */
  p: number;
  /** Seed for the row's streak pattern. */
  seed: number;
}

export interface MeltParams {
  W: number;
  H: number;
  rows: MeltRow[];
  /** Sideways leave smear 0-1 (0 = none), and its reach (px). */
  smear: number;
  smearReach: number;
  region: { x0: number; y0: number; x1: number; y1: number };
}

const VS = `#version 300 es
layout(location = 0) in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_tex;   // the text layer, premultiplied, uploaded flipped (v = 0 is the bottom row)
uniform vec2 u_size;       // frame size, px
out vec4 o;
vec2 frag() { return vec2(gl_FragCoord.x, u_size.y - gl_FragCoord.y); } // frame px, top-down
vec4 tex(vec2 p) { return texture(u_tex, vec2(p.x / u_size.x, 1.0 - p.y / u_size.y)); }
float sstep(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
`;

// ---- goo: drips joined to the letters (Liquid text v2, Liquid drops) ---------------------------------
const FS_GOO = `${HEAD}
#define MAXB ${OP2_GL_MAX_BLOBS}
uniform int u_n;
uniform float u_cap;
uniform vec4 u_A[MAXB]; // kind, x, y (letter bottom), stroke
uniform vec4 u_B[MAXB]; // a, b, c, d
uniform float u_hol[MAXB];

const float PINCH = 0.6;

// half-width (fraction of the stroke) of an attached v2 drip at depth d (caps) - op2Liq2Width
float growW(float d, float depth, float pinch, float wk, float funnel) {
  if (d > depth) return 0.0;
  d = max(d, 0.0);
  float body = (1.0 - 0.34 * sstep(0.8, 2.2, depth)) * wk;
  float top = max(body, funnel);
  float shoulder = 1.0 - sstep(0.0, 0.45 + 0.3 * clamp(funnel - 1.0, 0.0, 1.0), d);
  float w = body + (top - body) * shoulder;
  float tip = 0.4 + 0.2 * depth;
  float fromTip = depth - d;
  if (fromTip < tip) w *= sqrt(max(0.0, fromTip / tip));
  if (pinch > 0.0) {
    float dist = abs(d - PINCH);
    float neck = 1.0 - pinch * exp(-pow(dist / (0.28 + (d > PINCH ? 0.25 : 0.0)), 2.0));
    w *= max(0.0, neck);
    if (d > PINCH) w *= 1.0 - 0.18 * pinch * exp(-pow((d - PINCH) / 0.5, 2.0));
  }
  return max(0.0, w);
}
float spindleW(float u, float wk) {
  if (u <= 0.0 || u >= 1.0) return 0.0;
  float m = 0.58 * wk;
  if (u < 0.45) return m * pow(u / 0.45, 0.62);
  if (u > 0.82) return m * sqrt((1.0 - u) / 0.18);
  return m;
}
float stubW(float d, float stub) {
  if (d > stub || stub <= 0.0) return 0.0;
  d = max(d, 0.0);
  return (1.0 - sstep(0.0, 0.45, d)) * 0.34 + 0.66 * pow(1.0 - d / stub, 1.3);
}
float hollowW(float u, float depth) {
  if (depth < 1.2) return 0.0;
  float g = sstep(1.2, 2.4, depth);
  if (u <= 0.36 || u >= 0.93) return 0.0;
  float v = (u - 0.36) / 0.57;
  return g * 0.34 * pow(sin(3.14159265 * pow(v, 0.8)), 0.9);
}

// half-width in px of blob i at depth dpx (px below its letter bottom); also its vertical extent
float halfW(int i, float dpx, out float lo, out float hi) {
  vec4 A = u_A[i];
  vec4 B = u_B[i];
  int kind = int(A.x + 0.5);
  float S = A.w;
  float cap = u_cap;
  if (kind == 0) {
    lo = -0.12 * cap; hi = B.x * cap;
    return 0.5 * S * growW(dpx / cap, B.x, B.y, B.w, B.z);
  }
  if (kind == 1) {
    lo = -0.12 * cap; hi = B.x * cap;
    return 0.5 * S * stubW(dpx / cap, B.x) * B.w;
  }
  if (kind == 2) {
    lo = B.x * cap; hi = (B.x + B.y) * cap;
    return 0.5 * S * spindleW((dpx - lo) / (hi - lo), B.w);
  }
  if (kind == 3) {
    // shoulders -> neck -> bulb (Liquid drops)
    float hang = B.x * cap, R = B.y * cap, neck = B.z, sw = B.w;
    lo = -0.1 * cap; hi = hang + R;
    if (hang <= 0.5) return 0.0;
    float yc = hang;
    float nw = max(R * 0.18, R * neck * 0.62);
    float w;
    if (neck > 0.02 && R > 0.3) {
      if (dpx > yc - R) { float q = (dpx - yc) / R; w = R * sqrt(max(0.0, 1.0 - q * q)); w = max(w, dpx < yc ? nw : 0.0); }
      else { float s = sstep(lo, hang * 0.45, dpx); w = mix(sw, nw, s); }
    } else {
      float nub = max(hang, cap * 0.05);
      hi = nub;
      w = sw * pow(max(0.0, 1.0 - (dpx - lo) / (nub - lo)), 0.7);
    }
    return w;
  }
  // kind 4: falling drop (ellipse)
  float R = B.y * cap;
  lo = B.x * cap - R * B.z; hi = B.x * cap + R * B.z;
  float q = (dpx - B.x * cap) / (R * B.z);
  return R * sqrt(max(0.0, 1.0 - q * q));
}

// signed distance (px) to blob i (negative inside)
float blobDist(int i, vec2 p) {
  vec4 A = u_A[i];
  float dpx = p.y - A.z;
  float lo, hi;
  float w = halfW(i, dpx, lo, hi);
  float dx = abs(p.x - A.y);
  float d;
  if (dpx < lo || dpx > hi) {
    // beyond the ends: distance to the end point (the shapes close to a point / round end there)
    float yEnd = dpx < lo ? lo : hi;
    float lo2, hi2;
    float wEnd = halfW(i, yEnd + (dpx < lo ? 0.5 : -0.5), lo2, hi2);
    d = length(vec2(max(dx - wEnd, 0.0), dpx - yEnd));
  } else {
    // slope-corrected horizontal distance
    float lo2, hi2;
    float w1 = halfW(i, dpx + 1.0, lo2, hi2);
    float g = w1 - w;
    d = (dx - w) / sqrt(1.0 + g * g);
  }
  // the hollow (a stretched counter) inside v2 drips
  if (u_hol[i] > 0.5) {
    int kind = int(A.x + 0.5);
    float hw = 0.0;
    if (kind == 0) { float dep = u_B[i].x * u_cap; hw = 0.5 * A.w * hollowW(dpx / max(dep, 1.0), u_B[i].x) * u_B[i].w; }
    else if (kind == 2) { float u = (dpx - u_B[i].x * u_cap) / (u_B[i].y * u_cap); if (u > 0.0 && u < 1.0) hw = 0.5 * A.w * hollowW(0.35 + 0.6 * u, 3.95) * 0.8 * u_B[i].w; }
    if (hw > 0.25) d = max(d, hw - dx);
  }
  return d;
}

float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

// distance (px) straight up to the letter's ink (alpha > 0.5), up to maxD; maxD+ when none
float upInk(vec2 p, float maxD) {
  float stepL = maxD / 20.0;
  float prev = tex(p).a;
  if (prev > 0.5) return 0.0;
  for (int k = 1; k <= 20; k++) {
    float y = p.y - float(k) * stepL;
    float a = tex(vec2(p.x, y)).a;
    if (a > 0.5) {
      float f = (0.5 - prev) / max(a - prev, 1e-3);
      return (float(k) - 1.0 + f) * stepL;
    }
    prev = a;
  }
  return maxD + 1.0;
}

void main() {
  vec2 p = frag();
  // 1. the glyphs sag over the drips that grow from them (real displacement of the text)
  float pull = 0.0;
  for (int i = 0; i < MAXB; i++) {
    if (i >= u_n) break;
    vec4 A = u_A[i];
    int kind = int(A.x + 0.5);
    if (kind != 0 && kind != 3) continue;
    float amt = kind == 0 ? min(u_B[i].x, 0.35) * (1.0 - u_B[i].y) : min(u_B[i].x, 0.3) * u_B[i].z;
    float sx = max(A.w * 0.55, 1.0);
    float gx = exp(-pow((p.x - A.y) / sx, 2.0));
    // only the lower part of the letter (0.45 caps above its bottom down to it) moves
    float gy = sstep(A.z - 0.45 * u_cap, A.z, p.y) * (1.0 - sstep(A.z, A.z + 0.5 * u_cap, p.y));
    pull += 0.16 * u_cap * amt * gx * gy;
  }
  vec4 text = tex(vec2(p.x, p.y - pull));
  // 2. the drips: smooth union of every shape, joined to the letter above with a metaball fillet
  float best = 1e5;
  float bestI = -1.0;
  float kF = 0.0;
  for (int i = 0; i < MAXB; i++) {
    if (i >= u_n) break;
    float d = blobDist(i, p);
    float k = max(2.0, u_A[i].w * 0.35);
    if (best > 1e4) { best = d; bestI = float(i); kF = k; }
    else { if (d < best) bestI = float(i); best = smin(best, d, k); kF = max(kF, k); }
  }
  vec4 col = text;
  if (bestI >= 0.0) {
    float aa = 0.75;
    float covD = clamp(0.5 - best / aa, 0.0, 1.0);
    // fillet with the letter: only below the ink, only near a drip
    float up = upInk(p, kF * 1.5);
    float fil = 0.0;
    if (up > 0.0 && up < kF * 1.5 && best < kF) {
      float sm = smin(best, up, kF);
      float covS = clamp(0.5 - sm / aa, 0.0, 1.0);
      float covL = clamp(0.5 - up / aa, 0.0, 1.0);
      fil = max(0.0, covS - covL);
    }
    float cov = max(covD, fil);
    if (cov > 0.0) {
      int bi = int(bestI);
      vec4 A = u_A[bi];
      // the drip takes the colour of the letter it hangs from
      vec4 ink = tex(vec2(A.y, A.z - 0.08 * u_cap));
      vec3 c = ink.a > 0.02 ? ink.rgb / ink.a : vec3(0.0);
      vec4 goo = vec4(c * cov, cov);
      col = text + goo * (1.0 - text.a);
    }
  }
  o = col;
}`;

// ---- melt: Liquid text v1 ---------------------------------------------------------------------------
const FS_MELT = `${HEAD}
#define MAXR 4
uniform int u_n;
uniform vec4 u_R[MAXR];   // top, bottom, x0, x1
uniform vec4 u_P[MAXR];   // cap, p, seed, -
uniform float u_smear, u_reach;
uniform float u_taps;

float h1(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }
// smooth value noise along x (one value per column of width 1)
float vnoise(float x, float seed) {
  float i = floor(x);
  float f = fract(x);
  float u = f * f * (3.0 - 2.0 * f);
  return mix(h1(i + seed * 17.0), h1(i + 1.0 + seed * 17.0), u);
}
// how many caps this column's streak runs down at melt progress p (reference, "HURT ME" at 30 fps: the
// letters sag ~0.8 caps over the first 0.13 s, then the streaks shoot down ~6 caps (past the frame's
// bottom) within the next 0.13 s and keep going); smooth across the letters, so each stem becomes one
// long streak and neighbouring columns differ a little
float meltLen(float x, float cap, float p, float seed) {
  float c = x / (cap * 0.07);
  float a = h1(seed + 81.0) * 6.28;
  float b = h1(seed + 82.0) * 6.28;
  float slow = 0.5 + 0.5 * sin(c * 0.31 + a) * sin(c * 0.097 + b);
  float fast = vnoise(c, seed);
  float n = 0.5 + 0.6 * slow + 0.2 * fast;
  return n * (0.8 * sstep(0.0, 0.2, p) + 7.5 * pow(sstep(0.16, 0.42, p), 1.4) + 3.0 * sstep(0.4, 1.0, p));
}

vec4 rowSample(int r, vec2 p) {
  vec4 R = u_R[r];
  vec4 P = u_P[r];
  float cap = P.x, pr = P.y, seed = P.z;
  float top = R.x, bot = R.y, h = bot - top;
  if (p.x < R.z - cap || p.x > R.w + cap) return vec4(0.0);
  if (pr <= 0.0) {
    if (p.y < top || p.y > bot) return vec4(0.0);
    return tex(p);
  }
  // taffy: the whole glyph grows taller (x1.55) and its lower part runs into a streak; the row drifts
  // down as it goes. Output offset from the row's top for source position u (0 top .. 1 bottom):
  //   D(u) = off + h * s1 * u + L * u^4   (monotonic), inverted per pixel with Newton steps
  float off = cap * (0.35 * pr * pr + 1.5 * pow(pr, 4.0));
  float s1 = 1.0 + 0.55 * sstep(0.05, 0.6, pr);
  float L = meltLen(p.x, cap, pr, seed) * cap;
  float dy = p.y - top;
  if (dy < off - 1.0) return vec4(0.0);
  float u = clamp((dy - off) / (h * s1 + L), 0.0, 1.0);
  for (int i = 0; i < 6; i++) {
    float f = off + h * s1 * u + L * u * u * u * u - dy;
    float fp = h * s1 + 4.0 * L * u * u * u;
    u = clamp(u - f / fp, 0.0, 1.0);
  }
  float D1 = off + h * s1 + L;
  if (dy > D1 + 1.0) return vec4(0.0);
  float ys = top + u * h;
  vec4 c = tex(vec2(p.x, ys));
  // vertical smear: the streak drags the colour above it down (motion blur along the stretch); longer
  // where the stretch is stronger
  float stretch = s1 + 4.0 * L * u * u * u / h;
  float sm = min(h * 0.6, cap * 0.12 * stretch * pr);
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int j = 1; j <= 10; j++) {
    float s = float(j) / 10.0;
    float y2 = ys - s * sm;
    if (y2 < top) break;
    float w = 1.0 - s;
    acc += tex(vec2(p.x, y2)) * w;
    wsum += w;
  }
  if (wsum > 0.0) acc /= wsum;
  vec4 outc = c + acc * (0.6 * pr) * (1.0 - c.a);
  // streak ends thin out softly; the whole row fades at the end
  float fadeEnd = 1.0 - sstep(0.72, 1.0, pr);
  float tail = 1.0 - 0.75 * sstep(0.55, 1.0, u) * sstep(0.2, 0.5, pr);
  return outc * fadeEnd * tail;
}

void main() {
  vec2 p = frag();
  vec4 col = vec4(0.0);
  for (int r = 0; r < MAXR; r++) {
    if (r >= u_n) break;
    vec4 c = rowSample(r, p);
    col = c + col * (1.0 - c.a);
  }
  if (u_smear > 0.0) {
    // sideways smear as the line leaves (the rows are not melting)
    vec4 acc = vec4(0.0);
    float ws = 0.0;
    for (int j = -7; j <= 7; j++) {
      float s = float(j) / 7.0;
      float w = 1.0 - abs(s) * 0.6;
      vec2 q = vec2(p.x + s * u_reach * u_smear, p.y);
      vec4 c = vec4(0.0);
      for (int r = 0; r < MAXR; r++) { if (r >= u_n) break; vec4 cr = rowSample(r, q); c = cr + c * (1.0 - cr.a); }
      acc += c * w;
      ws += w;
    }
    col = acc / ws * (1.0 - u_smear);
  }
  o = col;
}`;

interface Prog {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}
interface GlState {
  canvas: AnyCanvas;
  gl: WebGL2RenderingContext;
  vao: WebGLVertexArrayObject;
  tex: WebGLTexture;
  texSize: [number, number];
  goo: Prog;
  melt: Prog;
  lost: boolean;
}

let state: GlState | null = null;
let disabled = false;
/** Tests / harnesses: force the Canvas 2D path. */
let forceOff = false;
export function setOp2LiquidGlEnabled(on: boolean): void {
  forceOff = !on;
}

function shader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    if (typeof console !== 'undefined') console.warn('op2 liquid shader:', gl.getShaderInfoLog(s));
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function program(gl: WebGL2RenderingContext, fs: string, names: string[]): Prog | null {
  const v = shader(gl, gl.VERTEX_SHADER, VS);
  const f = shader(gl, gl.FRAGMENT_SHADER, fs);
  if (!v || !f) return null;
  const p = gl.createProgram();
  if (!p) return null;
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    gl.deleteProgram(p);
    return null;
  }
  const u: Record<string, WebGLUniformLocation | null> = {};
  for (const n of names) u[n] = gl.getUniformLocation(p, n);
  return { p, u };
}

function makeCanvas(): AnyCanvas | null {
  if (typeof document !== 'undefined') return document.createElement('canvas');
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(8, 8);
  return null;
}

function getGl(): GlState | null {
  if (disabled || forceOff) return null;
  if (state && !state.lost && !state.gl.isContextLost()) return state;
  try {
    const canvas = makeCanvas();
    if (!canvas || typeof (canvas as HTMLCanvasElement).getContext !== 'function') {
      disabled = true;
      return null;
    }
    const gl = (canvas as HTMLCanvasElement).getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
    }) as WebGL2RenderingContext | null;
    if (!gl) {
      disabled = true;
      return null;
    }
    const goo = program(gl, FS_GOO, ['u_tex', 'u_size', 'u_n', 'u_cap', 'u_A', 'u_B', 'u_hol']);
    const melt = program(gl, FS_MELT, ['u_tex', 'u_size', 'u_n', 'u_R', 'u_P', 'u_smear', 'u_reach']);
    const vao = gl.createVertexArray();
    const buf = gl.createBuffer();
    const tex = gl.createTexture();
    if (!goo || !melt || !vao || !buf || !tex) {
      disabled = true;
      return null;
    }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const st: GlState = { canvas, gl, vao, tex, texSize: [0, 0], goo, melt, lost: false };
    (canvas as HTMLCanvasElement).addEventListener?.(
      'webglcontextlost',
      (e: Event) => {
        e.preventDefault();
        st.lost = true;
        state = null;
      },
      { once: true }
    );
    state = st;
    return st;
  } catch {
    disabled = true;
    return null;
  }
}

/** True when the WebGL2 liquid renderer can be used. */
export function op2LiquidGlAvailable(): boolean {
  return Boolean(getGl());
}

type Region = { x0: number; y0: number; x1: number; y1: number };

function clampRegion(r: Region, W: number, H: number): Region | null {
  const x0 = Math.max(0, Math.floor(r.x0));
  const y0 = Math.max(0, Math.floor(r.y0));
  const x1 = Math.min(W, Math.ceil(r.x1));
  const y1 = Math.min(H, Math.ceil(r.y1));
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

/** Upload the text layer and set up the frame-size target, scissored to the region. */
function begin(st: GlState, src: AnyCanvas, W: number, H: number, r: Region): void {
  const { gl, canvas } = st;
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  gl.bindVertexArray(st.vao);
  gl.disable(gl.BLEND);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, st.tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  if (st.texSize[0] !== W || st.texSize[1] !== H) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
    st.texSize = [W, H];
  } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, W, H);
  gl.enable(gl.SCISSOR_TEST);
  // GL rows count from the bottom
  gl.scissor(r.x0, H - r.y1, r.x1 - r.x0, r.y1 - r.y0);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
}

/** Copy the region back over the text layer (`dst`'s 2D context; the region is replaced). */
function end(st: GlState, dst: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, r: Region): void {
  st.gl.disable(st.gl.SCISSOR_TEST);
  const w = r.x1 - r.x0;
  const h = r.y1 - r.y0;
  dst.save();
  dst.setTransform(1, 0, 0, 1, 0, 0);
  dst.globalAlpha = 1;
  dst.globalCompositeOperation = 'source-over';
  dst.clearRect(r.x0, r.y0, w, h);
  dst.drawImage(st.canvas as CanvasImageSource, r.x0, r.y0, w, h, r.x0, r.y0, w, h);
  dst.restore();
}

/**
 * Liquid text v2 / Liquid drops: replaces `region` of the text layer `layer` (drawn through `dst`) with
 * the text plus its drips. False when WebGL2 is unavailable (nothing drawn).
 */
export function renderOp2Goo(layer: AnyCanvas, dst: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, g: GooParams): boolean {
  const st = getGl();
  if (!st) return false;
  const r = clampRegion(g.region, g.W, g.H);
  if (!r) return true;
  try {
    begin(st, layer, g.W, g.H, r);
    const { gl } = st;
    const P = st.goo;
    gl.useProgram(P.p);
    gl.uniform1i(P.u.u_tex, 0);
    gl.uniform2f(P.u.u_size, g.W, g.H);
    const n = Math.min(OP2_GL_MAX_BLOBS, g.blobs.length);
    const A = new Float32Array(OP2_GL_MAX_BLOBS * 4);
    const B = new Float32Array(OP2_GL_MAX_BLOBS * 4);
    const Hh = new Float32Array(OP2_GL_MAX_BLOBS);
    for (let i = 0; i < n; i++) {
      const b = g.blobs[i];
      A.set([b.kind, b.x, b.y, b.stroke], i * 4);
      B.set([b.a, b.b, b.c, b.d], i * 4);
      Hh[i] = b.hollow ? 1 : 0;
    }
    gl.uniform1i(P.u.u_n, n);
    gl.uniform1f(P.u.u_cap, g.cap);
    gl.uniform4fv(P.u.u_A, A);
    gl.uniform4fv(P.u.u_B, B);
    gl.uniform1fv(P.u.u_hol, Hh);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    end(st, dst, r);
    return true;
  } catch {
    disabled = true;
    state = null;
    return false;
  }
}

/** Liquid text v1 melt / leave smear over `region` of the text layer. False when WebGL2 is unavailable. */
export function renderOp2Melt(layer: AnyCanvas, dst: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, m: MeltParams): boolean {
  const st = getGl();
  if (!st) return false;
  const r = clampRegion(m.region, m.W, m.H);
  if (!r) return true;
  try {
    begin(st, layer, m.W, m.H, r);
    const { gl } = st;
    const P = st.melt;
    gl.useProgram(P.p);
    gl.uniform1i(P.u.u_tex, 0);
    gl.uniform2f(P.u.u_size, m.W, m.H);
    const n = Math.min(4, m.rows.length);
    const R = new Float32Array(16);
    const Q = new Float32Array(16);
    for (let i = 0; i < n; i++) {
      const w = m.rows[i];
      R.set([w.top, w.bottom, w.x0, w.x1], i * 4);
      Q.set([w.cap, w.p, w.seed, 0], i * 4);
    }
    gl.uniform1i(P.u.u_n, n);
    gl.uniform4fv(P.u.u_R, R);
    gl.uniform4fv(P.u.u_P, Q);
    gl.uniform1f(P.u.u_smear, m.smear);
    gl.uniform1f(P.u.u_reach, m.smearReach);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    end(st, dst, r);
    return true;
  } catch {
    disabled = true;
    state = null;
    return false;
  }
}
