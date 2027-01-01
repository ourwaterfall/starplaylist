/**
 * ourplaylist v2, Liquid text v2 on WebGL2 (v23 rebuild). The letters stay as they are: every pixel of
 * the text is the text layer's own pixel, except right under a drip, where
 *  - the letter's bottom sags a few px (at most ~2 % of a cap, op2LiquidFx.OP2_LIQ2_SAG) in a small
 *    window around the drip's axis and recovers - nothing above the bottom ~0.4 cap ever moves;
 *  - the drip (op2LiquidFx.op2Liq2Geom: a ground box along the letter's bottom edge, the stub, the
 *    thread and the bead, joined by a smooth minimum) is laid BEHIND the letter, its colour the letter's
 *    own read just above the root, its edge anti-aliased from the signed distance (1 px).
 * The same field as op2LiquidFx.op2Liq2Cover (the Canvas 2D path, the tests). A pure function of the
 * song time: preview == export. One GL canvas at frame size; only the drips' region is drawn
 * (scissor) and copied back. Returns false when WebGL2 is unavailable: the caller draws the drips on
 * Canvas 2D instead.
 */

import type { Op2Liq2Geom } from './op2LiquidFx';

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

/** Max drips per pass. */
export const OP2_GL_MAX_DRIPS = 8;

export interface LiqDrip {
  /** Drip axis x and the letter's bottom there (frame px, top-down). */
  x: number;
  y: number;
  /** Cap of the letter's row, px. */
  cap: number;
  /** The shape at this moment (px, relative to x / y). */
  g: Op2Liq2Geom;
}

export interface LiqParams {
  W: number;
  H: number;
  drips: LiqDrip[];
  /** Region to redraw (frame px). */
  region: { x0: number; y0: number; x1: number; y1: number };
  /** Colour of the text (used where the root's own pixel cannot be read), 0-1 RGB. */
  ink?: [number, number, number];
}

const VS = `#version 300 es
layout(location = 0) in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

export const FS_LIQ = `#version 300 es
precision highp float;
precision highp int;
#define MAXD ${OP2_GL_MAX_DRIPS}
uniform sampler2D u_tex;   // the text layer, premultiplied, uploaded flipped (v = 0 is the bottom row)
uniform vec2 u_size;       // frame size, px
uniform int u_n;
uniform vec3 u_ink;
uniform vec4 u_S[MAXD];    // cx, bottom, cap, k
uniform vec4 u_G[MAXD];    // ground half width, ground half height, sag, sag half width
uniform vec4 u_A[MAXD];    // stub: y0, r0, y1, r1
uniform vec4 u_N[MAXD];    // thread
uniform vec4 u_B[MAXD];    // bead
uniform vec4 u_E[MAXD];    // drop alpha, root join radius, -, -
out vec4 o;

vec2 frag() { return vec2(gl_FragCoord.x, u_size.y - gl_FragCoord.y); } // frame px, top-down
vec4 texAt(vec2 p) {
  if (p.x < 0.0 || p.y < 0.0 || p.x > u_size.x || p.y > u_size.y) return vec4(0.0);
  return texture(u_tex, vec2(p.x / u_size.x, 1.0 - p.y / u_size.y));
}
float sstep(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float sdCap(vec2 p, vec4 c) {
  float h = c.z - c.x;
  p.x = abs(p.x);
  float py = p.y - c.x;
  if (!(h > abs(c.y - c.w) + 1.0e-4)) return min(length(vec2(p.x, py)) - c.y, length(vec2(p.x, p.y - c.z)) - c.w);
  float b = (c.y - c.w) / h;
  float a = sqrt(1.0 - b * b);
  float k = -b * p.x + a * py;
  if (k < 0.0) return length(vec2(p.x, py)) - c.y;
  if (k > a * h) return length(vec2(p.x, py - h)) - c.w;
  return a * p.x + b * py - c.y;
}
float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / max(k, 1.0e-6);
  return min(a, b) - h * h * k * 0.25;
}
// the letter's sag at p: how far up to read the text (px)
float sagAt(int i, vec2 p) {
  vec4 S = u_S[i];
  vec4 G = u_G[i];
  if (G.z <= 0.0) return 0.0;
  vec2 o = p - S.xy;
  float wx = 1.0 - sstep(0.5 * G.w, G.w, abs(o.x));
  float wy = sstep(-0.4 * S.z, -0.08 * S.z, o.y);
  return G.z * wx * wy;
}
// drip i at p: premultiplied colour
vec4 dripAt(int i, vec2 p, float ta) {
  vec4 S = u_S[i];
  vec4 G = u_G[i];
  vec2 o = p - S.xy;
  float yy = o.y - G.z * (1.0 - sstep(0.5 * G.w, G.w, abs(o.x)));
  vec2 q = vec2(o.x, yy);
  float dBox = sdRoundBox(q + vec2(0.0, G.y), G.xy, min(G.x, G.y) * 0.9);
  float stub = smin(dBox, sdCap(q, u_A[i]), u_E[i].y);
  float drop = smin(sdCap(q, u_N[i]), sdCap(q, u_B[i]), 0.5 * S.w);
  float all = smin(stub, drop, S.w);
  float c = max(clamp(0.5 - stub, 0.0, 1.0), u_E[i].x * clamp(0.5 - all, 0.0, 1.0));
  // above the (sagged) bottom only where the letter has ink: the join fills its edge, nothing sticks out
  c *= max(clamp(yy + 0.5, 0.0, 1.0), clamp(2.0 * ta, 0.0, 1.0));
  if (c <= 0.0) return vec4(0.0);
  // the letter's own colour just above the root (inside its bottom stroke)
  vec2 sp = vec2(S.x + clamp(o.x, -0.8 * G.x, 0.8 * G.x), S.y - max(1.5, min(0.06 * S.z, 0.5 * (G.y * 2.0 + 1.0))));
  vec4 lc = texAt(sp);
  vec3 col = lc.a > 0.5 ? lc.rgb / lc.a : u_ink;
  return vec4(col * c, c);
}

void main() {
  vec2 p = frag();
  float sag = 0.0;
  for (int i = 0; i < MAXD; i++) {
    if (i >= u_n) break;
    sag = max(sag, sagAt(i, p));
  }
  vec4 txt = texAt(vec2(p.x, p.y - sag));
  vec4 acc = vec4(0.0);
  for (int i = 0; i < MAXD; i++) {
    if (i >= u_n) break;
    vec4 d = dripAt(i, p, txt.a);
    acc = acc + d * (1.0 - acc.a);
  }
  // the letters stay on top: the drips are behind them
  o = txt + acc * (1.0 - txt.a);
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

/** Dev harness switch (scripts/style-frames/liquid-frames.mjs --backend canvas2d). */
function harnessOff(): boolean {
  return typeof window !== 'undefined' && Boolean((window as unknown as { __op2LiquidGlOff?: boolean }).__op2LiquidGlOff);
}

function getGl(): GlState | null {
  if (disabled || forceOff || harnessOff()) return null;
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
    const liq = program(gl, FS_LIQ, ['u_tex', 'u_size', 'u_n', 'u_ink', 'u_S', 'u_G', 'u_A', 'u_N', 'u_B', 'u_E']);
    const vao = gl.createVertexArray();
    const buf = gl.createBuffer();
    const tex = gl.createTexture();
    if (!liq || !vao || !buf || !tex) {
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
    const st: GlState = { canvas, gl, vao, tex, texSize: [0, 0], liq, lost: false };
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
export function liqUniforms(drips: LiqDrip[]): { n: number; S: Float32Array; G: Float32Array; A: Float32Array; N: Float32Array; B: Float32Array; E: Float32Array } {
  const M = OP2_GL_MAX_DRIPS;
  const mk = () => new Float32Array(M * 4);
  const U = { n: Math.min(M, drips.length), S: mk(), G: mk(), A: mk(), N: mk(), B: mk(), E: mk() };
  for (let i = 0; i < U.n; i++) {
    const { x, y, cap, g } = drips[i];
    U.S.set([x, y, cap, g.k], i * 4);
    U.G.set([g.gw, g.gh, g.sag, g.sagW], i * 4);
    U.A.set([g.a0, g.ra0, g.a1, g.ra1], i * 4);
    U.N.set([g.n0, g.rn0, g.n1, g.rn1], i * 4);
    U.B.set([g.b0, g.rb0, g.b1, g.rb1], i * 4);
    U.E.set([g.alpha, g.kr, 0, 0], i * 4);
  }
  return U;
}

/** The frame region a set of drips can touch (the sag window above the bottom down to the drop). */
export function liqRegion(drips: LiqDrip[]): Region | null {
  if (!drips.length) return null;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const d of drips) {
    x0 = Math.min(x0, d.x - d.g.halfW);
    x1 = Math.max(x1, d.x + d.g.halfW);
    y0 = Math.min(y0, d.y - 0.45 * d.cap);
    y1 = Math.max(y1, d.y + d.g.reach);
  }
  return { x0, y0, x1, y1 };
}

/**
 * Liquid text v2: replaces `region` of the text layer `layer` (drawn through `dst`) with the text and
 * its drips. False when WebGL2 is unavailable (nothing drawn: the caller uses the Canvas 2D path).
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
    gl.viewport(0, 0, W, H);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(r.x0, H - r.y1, r.x1 - r.x0, r.y1 - r.y0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const P = st.liq;
    gl.useProgram(P.p);
    const U = liqUniforms(g.drips);
    gl.uniform1i(P.u.u_tex, 0);
    gl.uniform2f(P.u.u_size, W, H);
    gl.uniform1i(P.u.u_n, U.n);
    const ink = g.ink ?? [0, 0, 0];
    gl.uniform3f(P.u.u_ink, ink[0], ink[1], ink[2]);
    gl.uniform4fv(P.u.u_S, U.S);
    gl.uniform4fv(P.u.u_G, U.G);
    gl.uniform4fv(P.u.u_A, U.A);
    gl.uniform4fv(P.u.u_N, U.N);
    gl.uniform4fv(P.u.u_B, U.B);
    gl.uniform4fv(P.u.u_E, U.E);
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
