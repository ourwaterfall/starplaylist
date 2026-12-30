/**
 * ourplaylist v2, Liquid text v2 on WebGL2 (v21 rebuild): the LETTERS THEMSELVES drip. Nothing is
 * drawn next to the text: every output pixel is a sample of the text layer the renderer painted, read
 * through a smooth, time-continuous inverse warp (a displacement field), so all the liquid's mass,
 * colour, fill and outline come from the glyphs.
 *
 * Per drip (a site at the bottom of a letter: centre cx, bottom B, funnel width F, row cap):
 *  - Horizontal: below the letter's middle the material is drawn in towards the drip's axis (the
 *    funnel narrows to the drip's body width; a U turns into a V, an I's stem thins), monotonic and
 *    confined to the letter and the free space beside it, so the neighbouring letters never move.
 *  - Vertical: a taffy stretch. Source height σ (0 = the letter's bottom) goes to σ + D·prof(x)·w(s),
 *    s the position in the lower band of the letter, w a smooth monotonic weight: the lower part of the
 *    letter (its counter too, which becomes the hollow inside the drip, like the reference) is pulled
 *    down to the tip D, the centre columns furthest (a round tip). Inverted per pixel by bisection.
 *  - Neck: in the last frames the drawing-in closes completely 0.6 caps under the letter: the thread
 *    thins to nothing. After it lets go the material under the neck (frozen as it was) falls,
 *    accelerating and stretching (narrower as it stretches: the same volume), while the stub left on
 *    the letter springs back into the letter's own shape.
 * Edges: the warped text is thresholded at half coverage and anti-aliased with fwidth, so a stretched
 * edge stays crisp at any size. Away from the drips the original pixels are kept exactly.
 *
 * A pure function of the song time (op2LiquidFx.op2Liq2Drip): preview == export. One GL canvas at
 * frame size; only the drips' region is drawn (scissor) and copied back. Returns false when WebGL2 is
 * unavailable: the caller keeps the clean, undistorted text.
 */

import { OP2_LIQ2_STUB_FRAMES } from './op2LiquidFx';

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

/** Max drips per pass. */
export const OP2_GL_MAX_DRIPS = 8;

export interface LiqDrip {
  /** Drip axis x and the letter's bottom there (frame px, top-down). */
  x: number;
  y: number;
  /** Funnel width (the letter's bottom the drip pulls in), px. */
  funnel: number;
  /** Body width the funnel narrows to, px. */
  body: number;
  /** Free space beside the funnel (px). */
  gapL: number;
  gapR: number;
  /** Cap of the letter's row, px. */
  cap: number;
  /** The counter stretches into a hollow (on) or only the bottom stroke runs (off). */
  hollow: boolean;
  /** A foot (bar of an L / E): how much of the letter flows, px; 0 = the default band. */
  band: number;
  /** Height of the letter's bottom band that flows into the drip, px (0 = default: 0.5 cap solid, 0.72 hollow). */
  hb?: number;
  /** Hollow drips only: width of the counter that becomes the bore, px. The walls beside it keep their
   *  own thickness; the bore takes the squeeze. */
  bore?: number;
  /** Phase: grow (false) / fall (true). Lengths in px. */
  fall: boolean;
  depth: number;
  pinch: number;
  neck: number;
  /** Fall only: how far the drop has fallen / stretched, frames since it let go. */
  shift: number;
  stretch: number;
  m: number;
}

export interface LiqParams {
  W: number;
  H: number;
  drips: LiqDrip[];
  /** Region to redraw (frame px). */
  region: { x0: number; y0: number; x1: number; y1: number };
}

const VS = `#version 300 es
layout(location = 0) in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

const STUB_F = OP2_LIQ2_STUB_FRAMES.toFixed(1);

export const FS_LIQ = `#version 300 es
precision highp float;
precision highp int;
#define MAXD ${OP2_GL_MAX_DRIPS}
uniform sampler2D u_tex;   // the text layer, premultiplied, uploaded flipped (v = 0 is the bottom row)
uniform sampler2D u_fld;   // its coverage, softened (Gaussian): a smooth distance-like field for the edges
uniform vec2 u_size;       // frame size, px
uniform int u_n;
uniform vec4 u_S[MAXD];    // cx, bottom, funnel half-width, cap
uniform vec4 u_G[MAXD];    // gapL, gapR, body half-width, hollow
uniform vec4 u_P[MAXD];    // fall (0/1), depth, pinch, neck
uniform vec4 u_F[MAXD];    // shift, stretch, m, band (px; 0 = default)
uniform vec4 u_H[MAXD];    // flow band height px (0 = default), foot, hollow bore half-width px, -
out vec4 o;

const vec2 FAR = vec2(-1.0e6);

vec2 frag() { return vec2(gl_FragCoord.x, u_size.y - gl_FragCoord.y); } // frame px, top-down
vec4 texAt(vec2 p) {
  if (p.x < 0.0 || p.y < 0.0 || p.x > u_size.x || p.y > u_size.y) return vec4(0.0);
  return texture(u_tex, vec2(p.x / u_size.x, 1.0 - p.y / u_size.y));
}
float fldAt(vec2 p) {
  if (p.x < 0.0 || p.y < 0.0 || p.x > u_size.x || p.y > u_size.y) return 0.0;
  return texture(u_fld, vec2(p.x / u_size.x, 1.0 - p.y / u_size.y)).r;
}
float sstep(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }

// stretch weight of the source position s (0 = top of the band .. 1 = the column's own bottom): the
// lower part of the band is pulled, the very bottom moves as one piece (the drip's round end)
float wS(float s, float hol) {
  s = clamp(s, 0.0, 1.0);
  return hol > 0.5 ? sstep(0.2, 0.84, s) : sstep(0.55, 0.96, s);
}

// set by growMap: signed distance (px, + inside) to the drip's own outline below the letter, so its
// silhouette is a smooth curve anti-aliased in screen space (not the texel grid of the funnel's edge)
float g_side;

// height (px) of the source column's ink bottom above the site's bottom line y0: 0 on a flat bottom,
// more where a round bowl's curve rises; read from the soft coverage field (its 0.5 crossing)
float colBottom(float xa, float y0, float hmax) {
  float dh = max(hmax, 1.0) / 8.0;
  float hp = 0.0;
  float fp = fldAt(vec2(xa, y0)) - 0.5;
  if (fp >= 0.0) return 0.0;
  for (int k = 1; k <= 8; k++) {
    float h = float(k) * dh;
    float f = fldAt(vec2(xa, y0 - h)) - 0.5;
    if (f >= 0.0) return clamp(mix(hp, h, -fp / max(f - fp, 1.0e-4)), 0.0, hmax);
    hp = h;
    fp = f;
  }
  return hmax;
}

// The warp of one drip in its "grow" form: output point o (relative to the site org = cx / bottom,
// px) -> source point (frame px). D tip depth, pinch 0-1 at depth P, Hb the band height (px).
//
// Below the letter the drip's outline is one smooth curve (wHalf): the funnel's own width hw where
// it leaves the letter's own bottom contour (a fillet: horizontal tangent off the contour, so no
// step where a flat base or a round bowl turns into its drip), narrowing down the neck (bodyHalf),
// swelling into a round bulb and closing on a circular end at the tip D. The outline only clips:
// every pixel inside it is a sample of the letter's own bottom band, squeezed horizontally to the
// outline's width at that depth and stretched down by the taffy map (each source column from its
// own ink bottom up, so a bowl's curve flows as well as a flat base). Inverted by bisection.
// pinch > 1.5: a fallen drop: the tube and bulb below its top P, rounded off at P.
// cg: hollow drips only, half-width of the counter that becomes the bore (px, 0 = solid drip).
vec2 growMap(vec2 o, float hw, float bodyHalf, float hol, float cap, float D, float pinch, float P, float band, float Hb, vec2 org, float cg) {
  g_side = 1.0e4;
  if (D < 0.02) return org + o;
  if (band > 0.0) hol = 0.0;
  if (!(Hb > 0.0)) Hb = (hol > 0.5 ? 0.72 : 0.5) * cap;
  float u = abs(o.x);
  if (o.y <= -Hb || u > hw + 1.5) return org + o;
  // the letter's own bottom contour at this column: the drip's outline leaves it (not a straight
  // line across the mouth), so a round bowl or a sloped leg flows into its drip
  float b0 = min(colBottom(org.x + u, org.y, 0.72 * Hb), 0.72 * Hb);
  float raw = o.y + b0;
  // a strip just above the contour is warped too: the letter's own bottom anti-aliasing row is
  // replaced by the drip's ink, no hairline seam across the mouth
  if (raw <= -1.5) return org + o;
  // depth below the contour; the contour's rise fades out down the neck so the bulb stays round
  float ds = max(0.6 * hw, 1.5);
  float d = o.y + b0 * (1.0 - sstep(0.0, ds, max(raw, 0.0)));
  // the outline's half-width at depth d
  float Rb = min(1.6 * bodyHalf, 0.96 * hw);
  float R = min(Rb, 0.55 * D);
  float dc = D - R;
  float w;
  // the shoulder: a fillet off the contour (horizontal tangent at d = 0: no step), then a long
  // slow taper down the neck: the mouth is hw, the neck is bodyHalf just above the bulb
  float L = max(0.14 * D, 1.5);
  float wu = bodyHalf + (hw - bodyHalf) * exp(-sqrt(max(d, 0.0) / L));
  float z0 = max(0.0, dc - 0.85 * R);
  float sb = sstep(z0, max(dc, z0 + 1.0e-3), d);
  float tq = (d - dc) / max(R, 1.0e-3);
  float wc = R * sqrt(max(1.0 - tq * tq, 0.0));
  w = mix(wu, wc, sb);
  if (pinch > 1.5) {
    // the fallen drop: the same tube and bulb, below its top P, the top rounding off over about the
    // tube's own width (a round cap, no thread or needle trailing behind the drop)
    float ht = max(min(bodyHalf, R), 0.5);
    float x = clamp((d - P) / ht, 0.0, 1.0);
    w *= sqrt(max(1.0 - (1.0 - x) * (1.0 - x), 0.0));
  } else if (pinch > 0.0) {
    float nw = 0.45 * P + 0.04 * cap;
    w *= 1.0 - pinch * exp(-((d - P) * (d - P)) / (nw * nw));
  }
  w = max(w, 0.0);
  float g = w - u;
  if (d > dc) g = min(g, R - length(vec2(u, d - dc)));
  g_side = g;
  if (g < -1.5) return org + o;
  float xs;
  if (hol > 0.5 && cg > 0.5 && cg < hw - 0.5) {
    // hollow: the counter becomes the bore and takes the squeeze; the walls beside it are the
    // letter's own side strokes and keep their thickness (they thin only once the tube is too
    // narrow to hold a wall and a bore, so a hollow drip never draws as two hairlines)
    float wallSrc = hw - cg;
    float wallOut = min(wallSrc, max(w - max(0.12 * hw, 1.0), 0.0));
    float boreOut = max(w - wallOut, 1.0e-3);
    float a = min(u, w);
    xs = a <= boreOut ? a * (cg / boreOut) : cg + (a - boreOut) * (wallSrc / max(wallOut, 1.0e-3));
    xs = min(xs, hw);
  } else {
    xs = min(u / max(w / hw, 1.0e-4), hw);
  }
  // the source column's own ink bottom, then the taffy inverse: d = sigma + (D + b) wS((sigma + Hb)/(Hb - b))
  float b = min(colBottom(org.x + xs, org.y, 0.72 * Hb), 0.72 * Hb);
  float span = max(Hb - b, 0.05 * cap);
  float lo = -Hb;
  float hi = -b;
  for (int i = 0; i < 20; i++) {
    float m = 0.5 * (lo + hi);
    float f = m + (D + b) * wS((m + Hb) / span, hol) - d;
    if (f > 0.0) hi = m; else lo = m;
  }
  float sg = 0.5 * (lo + hi);
  return vec2(org.x + (o.x < 0.0 ? -xs : xs), org.y + sg);
}

// One drip's warp at output point p (frame px) -> source point (frame px), or FAR (nothing there)
float g_dm;

vec2 dripMap(int i, vec2 p) {
  vec4 S = u_S[i];
  vec4 G = u_G[i];
  vec4 P = u_P[i];
  vec4 F = u_F[i];
  float cap = S.w;
  float hw = max(S.z, 0.5);
  float gl = max(G.x, 0.03 * cap);
  float gr = max(G.y, 0.03 * cap);
  vec2 org = S.xy;
  vec2 o = p - org;
  if (abs(o.x) > hw + max(gl, gr) + 2.0 || o.y < -0.9 * cap) return p;
  float Hb = u_H[i].x;
  vec2 q;
  if (P.x < 0.5) {
    q = growMap(o, hw, G.z, G.w, cap, P.y, P.z, P.w, F.w, Hb, org, u_H[i].z);
    g_dm = min(g_dm, g_side);
  } else {
    float Pn = P.w;
    float shift = F.x;
    float split = Pn + 0.5 * shift;
    if (o.y < split) {
      // the stub left on the letter springs back: the break point retracts up into the letter and
      // the torn end rounds off at once (the surface tension of the drop, not a point or a cone):
      // the same pulled band, a shorter depth, a round tip
      float m = F.z;
      // reference: 0.1 of the drip's length right after, 0.03 ten frames later, settled by ~16
      float lam = pow(m + 1.0, -0.6) * (1.0 - sstep(${STUB_F} - 6.0, ${STUB_F}, m));
      float Ds = Pn * lam;
      q = growMap(o, hw, G.z, G.w, cap, Ds, 0.0, Pn, F.w, Hb, org, u_H[i].z);
      g_dm = min(g_dm, g_side);
    } else {
      // the drop: the material under the closed neck, as it was when it let go, fallen and stretched
      float sv = max(F.y, 1.0);
      float m = F.z;
      float R = min(min(1.6 * G.z, 0.96 * hw), 0.55 * P.y);
      float dc = P.y - R;
      // the thread it hung by has let go: the drop's tail pulls back into its bulb in a few frames
      // (surface tension), leaving a teardrop - not a thread of liquid trailing behind it
      float top = dc - mix(max(dc - Pn, 0.6 * R), 1.9 * R, sstep(0.0, 1.0, m));
      float d2 = Pn + (o.y - Pn - shift) / sv;
      if (d2 <= top) return FAR;
      q = growMap(vec2(o.x * sqrt(sv), d2), hw, G.z, G.w, cap, P.y, 2.0, top, F.w, Hb, org, u_H[i].z);
      g_dm = min(g_dm, g_side / sqrt(sv));
    }
  }
  return q;
}

// coverage of the warped text at a source point: hw-coverage threshold, anti-aliased with fwidth
float cover(float a) {
  // (capped: where the warp folds between neighbouring pixels - a drip's side meeting a bar - fwidth
  // spikes and would leave a hairline seam inside solid ink)
  float fw = clamp(fwidth(a), 1.0e-3, 0.45);
  return clamp((a - 0.5) / fw + 0.5, 0.0, 1.0);
}

void main() {
  vec2 p = frag();
  vec2 q = p;
  g_dm = 1.0e4;
  // under a drip's own letter row, whatever else is there (another row of the text) stays on top
  float under = 0.0;
  for (int i = 0; i < MAXD; i++) {
    if (i >= u_n) break;
    vec2 o = p - u_S[i].xy;
    float win = u_S[i].z + max(u_G[i].x, u_G[i].y) + 2.0;
    if (o.y > 0.45 * u_S[i].w && abs(o.x) <= win) under = 1.0;
    q = dripMap(i, q);
  }
  vec4 orig = texAt(p);
  vec4 col = orig;
  if (g_dm < 9.0e3) {
    // inside the drip (and in the pulled band of the letter itself): the letter's own pixels, warped;
    // outside the outline: the original pixels (nothing below the letter, the text above stays)
    float fw = clamp(fwidth(g_dm), 1.0e-3, 1.5);
    float aa = clamp(g_dm / fw + 0.5, 0.0, 1.0);
    vec4 sm = texAt(q);
    float cm = cover(fldAt(q)) * aa;
    vec3 colM = sm.a > 0.003 ? sm.rgb / sm.a : orig.a > 0.003 ? orig.rgb / orig.a : vec3(0.0);
    vec4 warped = vec4(colM * cm, cm);
    col = mix(orig, warped, aa);
    if (under > 0.5 && aa > 0.0) col = orig + col * (1.0 - orig.a);
  }
  o = col;
}`;

// separable Gaussian of the text's coverage (sigma ~1.6 px), written to a single-channel field
const FS_BLUR = `#version 300 es
precision highp float;
uniform sampler2D u_src;
uniform vec2 u_size;
uniform vec2 u_dir;    // (1,0) then (0,1), in px
uniform int u_alpha;   // 1: read the text layer's alpha; 0: read the field (red)
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  const float W[5] = float[5](0.2496, 0.1924, 0.0882, 0.0240, 0.0039);
  float acc = 0.0;
  for (int k = -4; k <= 4; k++) {
    vec4 c = texture(u_src, uv + u_dir * float(k) / u_size);
    acc += W[k < 0 ? -k : k] * (u_alpha == 1 ? c.a : c.r);
  }
  o = vec4(acc / 1.0001, 0.0, 0.0, 1.0);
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
  liq: Prog;
  blur: Prog;
  /** Ping-pong field textures and their framebuffers (frame size). */
  fld: [WebGLTexture, WebGLTexture];
  fb: [WebGLFramebuffer, WebGLFramebuffer];
  fldSize: [number, number];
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
    const liq = program(gl, FS_LIQ, ['u_tex', 'u_fld', 'u_size', 'u_n', 'u_S', 'u_G', 'u_P', 'u_F', 'u_H']);
    const blur = program(gl, FS_BLUR, ['u_src', 'u_size', 'u_dir', 'u_alpha']);
    const vao = gl.createVertexArray();
    const buf = gl.createBuffer();
    const tex = gl.createTexture();
    const f0 = gl.createTexture();
    const f1 = gl.createTexture();
    const b0 = gl.createFramebuffer();
    const b1 = gl.createFramebuffer();
    if (!liq || !blur || !vao || !buf || !tex || !f0 || !f1 || !b0 || !b1) {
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
    for (const t of [f0, f1]) {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
    const st: GlState = { canvas, gl, vao, tex, texSize: [0, 0], liq, blur, fld: [f0, f1], fb: [b0, b1], fldSize: [0, 0], lost: false };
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

/** The uniforms of a pass (exported for tests). */
export function liqUniforms(drips: LiqDrip[]): { n: number; S: Float32Array; G: Float32Array; P: Float32Array; F: Float32Array; H: Float32Array } {
  const N = OP2_GL_MAX_DRIPS;
  const S = new Float32Array(N * 4);
  const G = new Float32Array(N * 4);
  const P = new Float32Array(N * 4);
  const F = new Float32Array(N * 4);
  const H = new Float32Array(N * 4);
  const n = Math.min(N, drips.length);
  for (let i = 0; i < n; i++) {
    const d = drips[i];
    S.set([d.x, d.y, d.funnel / 2, d.cap], i * 4);
    G.set([Number.isFinite(d.gapL) ? d.gapL : d.cap, Number.isFinite(d.gapR) ? d.gapR : d.cap, d.body / 2, d.hollow ? 1 : 0], i * 4);
    P.set([d.fall ? 1 : 0, d.depth, d.pinch, d.neck], i * 4);
    F.set([d.shift, d.stretch, d.m, d.band || 0], i * 4);
    H.set([d.hb && Number.isFinite(d.hb) ? d.hb : 0, d.band > 0 ? 1 : 0, d.bore && Number.isFinite(d.bore) && d.bore > 0 ? d.bore / 2 : 0, 0], i * 4);
  }
  return { n, S, G, P, F, H };
}

/**
 * Liquid text v2: replaces `region` of the text layer `layer` (drawn through `dst`) with the text,
 * warped by its drips. False when WebGL2 is unavailable (nothing drawn: the text stays clean).
 */
export function renderOp2Liquid(layer: AnyCanvas, dst: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, g: LiqParams): boolean {
  const st = getGl();
  if (!st) return false;
  const r = clampRegion(g.region, g.W, g.H);
  if (!r || !g.drips.length) return true;
  try {
    const { gl, canvas } = st;
    const { W, H } = g;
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
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layer as TexImageSource);
      st.texSize = [W, H];
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, layer as TexImageSource);
    // the soft coverage field, only over the region (+ the blur's reach): two separable passes
    if (st.fldSize[0] !== W || st.fldSize[1] !== H) {
      for (let k = 0; k < 2; k++) {
        gl.bindTexture(gl.TEXTURE_2D, st.fld[k]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, st.fb[k]);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, st.fld[k], 0);
      }
      st.fldSize = [W, H];
    }
    gl.viewport(0, 0, W, H);
    gl.enable(gl.SCISSOR_TEST);
    const pad = 8;
    const sx0 = Math.max(0, r.x0 - pad);
    const sy0 = Math.max(0, H - r.y1 - pad);
    const sx1 = Math.min(W, r.x1 + pad);
    const sy1 = Math.min(H, H - r.y0 + pad);
    gl.scissor(sx0, sy0, sx1 - sx0, sy1 - sy0);
    const B = st.blur;
    gl.useProgram(B.p);
    gl.uniform2f(B.u.u_size, W, H);
    gl.uniform1i(B.u.u_src, 0);
    // pass 1: text alpha -> field 0, horizontally
    gl.bindFramebuffer(gl.FRAMEBUFFER, st.fb[0]);
    gl.bindTexture(gl.TEXTURE_2D, st.tex);
    gl.uniform2f(B.u.u_dir, 1, 0);
    gl.uniform1i(B.u.u_alpha, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // pass 2: field 0 -> field 1, vertically
    gl.bindFramebuffer(gl.FRAMEBUFFER, st.fb[1]);
    gl.bindTexture(gl.TEXTURE_2D, st.fld[0]);
    gl.uniform2f(B.u.u_dir, 0, 1);
    gl.uniform1i(B.u.u_alpha, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // the warp, into the canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.scissor(r.x0, H - r.y1, r.x1 - r.x0, r.y1 - r.y0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, st.fld[1]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, st.tex);
    const P = st.liq;
    gl.useProgram(P.p);
    const U = liqUniforms(g.drips);
    gl.uniform1i(P.u.u_tex, 0);
    gl.uniform1i(P.u.u_fld, 1);
    gl.uniform2f(P.u.u_size, W, H);
    gl.uniform1i(P.u.u_n, U.n);
    gl.uniform4fv(P.u.u_S, U.S);
    gl.uniform4fv(P.u.u_G, U.G);
    gl.uniform4fv(P.u.u_P, U.P);
    gl.uniform4fv(P.u.u_F, U.F);
    gl.uniform4fv(P.u.u_H, U.H);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.SCISSOR_TEST);
    const w = r.x1 - r.x0;
    const h = r.y1 - r.y0;
    dst.save();
    dst.setTransform(1, 0, 0, 1, 0, 0);
    dst.globalAlpha = 1;
    dst.globalCompositeOperation = 'source-over';
    dst.clearRect(r.x0, r.y0, w, h);
    dst.drawImage(canvas as CanvasImageSource, r.x0, r.y0, w, h, r.x0, r.y0, w, h);
    dst.restore();
    return true;
  } catch {
    disabled = true;
    state = null;
    return false;
  }
}
