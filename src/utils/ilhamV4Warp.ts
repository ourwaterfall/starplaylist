/**
 * ilham v4: Wave Warp + Fractal Warp on a layer (the lyrics, or the whole video), in one pass.
 *
 * GPU (WebGL) when it is there, with premultiplied alpha so glows keep their soft edges; a CPU
 * fallback (same maths) for browsers without WebGL and the node frame harness. Inverse mapping:
 * every output pixel reads the source at (p - displacement(p)).
 *
 * Wave Warp follows Alight Motion's parameters (see ilhamV4Style.ts / waveWarpOffset): in layer
 * space unless Screen Space is on, so moving text carries its wave with it. Fractal Warp is
 * multi-octave gradient noise whose field evolves over time and drifts along `flow`.
 */
import type { IlhamV4Fractal, IlhamV4Wave } from './ilhamV4Style';
import { scratchCanvas, type ScratchCanvas } from './scratchCanvas';

export interface WarpLayerFrame {
  /** the layer's anchor in frame px (the text block's left / centre) and its pose */
  originX: number;
  originY: number;
  rot: number;
  scale: number;
  /** size of the layer content in frame px (damping distance, anchor %) */
  spanW: number;
  spanH: number;
  /** frame height / 720 */
  unit: number;
  t: number;
}

export interface WarpJob {
  wave: IlhamV4Wave | null;
  fractal: IlhamV4Fractal | null;
  frame: WarpLayerFrame;
  /** only pixels in this box can change (CPU fallback speed); null = everything */
  box?: { x: number; y: number; w: number; h: number } | null;
  /** whole frame: read the nearest edge pixel instead of transparency past the edge */
  clampEdges?: boolean;
}

export function warpActive(job: WarpJob): boolean {
  return Boolean((job.wave && job.wave.enabled && job.wave.magnitude > 0) || (job.fractal && job.fractal.enabled && job.fractal.magnitude > 0));
}

// ---- shared maths (CPU) ---------------------------------------------------------------------------

const PERM = new Uint8Array(512);
(() => {
  const b = new Uint8Array(256);
  for (let i = 0; i < 256; i++) b[i] = i;
  let s = 0x2545f491;
  for (let i = 255; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    const t = b[i];
    b[i] = b[j];
    b[j] = t;
  }
  for (let i = 0; i < 512; i++) PERM[i] = b[i & 255];
})();
const GX = [1, -1, 1, -1, 1, -1, 0, 0];
const GY = [1, 1, -1, -1, 0, 0, 1, -1];
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
function noise2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const X = xi & 255;
  const Y = yi & 255;
  const g = (h: number, dx: number, dy: number) => {
    const i = h & 7;
    return (GX[i] * dx + GY[i] * dy) * (i < 4 ? Math.SQRT1_2 : 1);
  };
  const aa = PERM[PERM[X] + Y];
  const ab = PERM[PERM[X] + Y + 1];
  const ba = PERM[PERM[X + 1] + Y];
  const bb = PERM[PERM[X + 1] + Y + 1];
  const u = fade(xf);
  const v = fade(yf);
  const x1 = g(aa, xf, yf) + (g(ba, xf - 1, yf) - g(aa, xf, yf)) * u;
  const x2 = g(ab, xf, yf - 1) + (g(bb, xf - 1, yf - 1) - g(ab, xf, yf - 1)) * u;
  return x1 + (x2 - x1) * v;
}

/** Fractal displacement (px) at a layer point. Exported for tests. */
export function fractalOffset(f: IlhamV4Fractal, lx: number, ly: number, t: number, unit: number): { dx: number; dy: number } {
  if (!f.enabled || f.magnitude <= 0) return { dx: 0, dy: 0 };
  const freq = (f.detail / 100) * (2.2 / (720 * unit));
  const ev = t * (f.evolution / 100) * 0.55;
  const fa = (f.flow * Math.PI) / 180;
  const fx = Math.cos(fa) * ev;
  const fy = Math.sin(fa) * ev;
  let ax = 0;
  let ay = 0;
  let amp = 1;
  let norm2 = 0;
  let px = lx * freq + fx;
  let py = ly * freq + fy;
  const c = 0.7986355;
  const s = 0.601815;
  for (let o = 0; o < f.octaves; o++) {
    ax += noise2(px + ev * 0.37, py) * amp;
    ay += noise2(px + 31.7, py - 17.3 - ev * 0.29) * amp;
    norm2 += amp * amp;
    amp *= 0.5;
    const nx = (px * c - py * s) * 2;
    const ny = (px * s + py * c) * 2;
    px = nx + 3.1;
    py = ny + 1.7;
  }
  // RMS normalization of independent octaves; unit-gradient Perlin peaks near ~0.42
  const m = (f.magnitude * unit) / Math.max(0.001, Math.sqrt(norm2)) / 0.42;
  return { dx: ax * m, dy: ay * m };
}

function toLayer(fr: WarpLayerFrame, x: number, y: number): { x: number; y: number } {
  const dx = x - fr.originX;
  const dy = y - fr.originY;
  const c = Math.cos(-fr.rot);
  const s = Math.sin(-fr.rot);
  const k = 1 / Math.max(0.05, fr.scale);
  return { x: (dx * c - dy * s) * k, y: (dx * s + dy * c) * k };
}

/** Total displacement (px, frame space) at frame point (x, y). Exported for tests. */
export function warpDisplacement(job: WarpJob, x: number, y: number): { dx: number; dy: number } {
  const fr = job.frame;
  let dx = 0;
  let dy = 0;
  const w = job.wave;
  if (w && w.enabled && w.magnitude > 0) {
    const anchor = { x: (w.anchorX / 100) * fr.spanW, y: (w.anchorY / 100 - 0.5) * fr.spanH };
    const span = Math.max(fr.spanW, fr.spanH);
    let lx: number;
    let ly: number;
    if (w.screenSpace) {
      lx = x - fr.originX;
      ly = y - fr.originY;
    } else {
      const l = toLayer(fr, x, y);
      lx = l.x;
      ly = l.y;
    }
    const dir = (w.direction * Math.PI) / 180;
    const along = (lx - anchor.x) * Math.cos(dir) + (ly - anchor.y) * Math.sin(dir);
    const phase = ((w.phase + w.phaseSpeed * fr.t) * Math.PI) / 180;
    const kk = (2 * Math.PI) / Math.max(1, w.spacing * fr.unit);
    let amt = Math.sin(along * kk - phase) * w.magnitude * fr.unit;
    if (w.damping > 0) {
      const d = Math.hypot(lx - anchor.x, ly - anchor.y) / Math.max(1, span);
      amt *= 1 - (w.damping / 100) * (1 - Math.min(1, d));
    }
    const pa = dir + (w.warpAngle * Math.PI) / 180;
    let ox = Math.cos(pa) * amt;
    let oy = Math.sin(pa) * amt;
    if (!w.screenSpace) {
      // layer-space push -> frame space (rotate + scale back)
      const c = Math.cos(fr.rot);
      const s = Math.sin(fr.rot);
      const rx = (ox * c - oy * s) * fr.scale;
      const ry = (ox * s + oy * c) * fr.scale;
      ox = rx;
      oy = ry;
    }
    dx += ox;
    dy += oy;
  }
  const f = job.fractal;
  if (f && f.enabled && f.magnitude > 0) {
    const l = toLayer(fr, x, y);
    const o = fractalOffset(f, l.x, l.y, fr.t, fr.unit);
    dx += o.dx;
    dy += o.dy;
  }
  return { dx, dy };
}

// ---- GPU -------------------------------------------------------------------------------------------

const VS = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FS = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_img;
uniform vec2 u_res;
uniform vec2 u_origin;
uniform float u_rot;
uniform float u_scale;
uniform vec2 u_span;
uniform float u_unit;
uniform float u_t;
// wave: enabled, dir, k, phase, mag, pushAngle, damping, screenSpace ; anchor
uniform float u_wOn;
uniform float u_wDir;
uniform float u_wK;
uniform float u_wPhase;
uniform float u_wMag;
uniform float u_wPush;
uniform float u_wDamp;
uniform float u_wScreen;
uniform vec2 u_wAnchor;
// fractal
uniform float u_fOn;
uniform float u_fFreq;
uniform float u_fEv;
uniform vec2 u_fFlow;
uniform float u_fMag;
uniform int u_fOct;
uniform float u_clamp;

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  vec2 h = -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
  return h * inversesqrt(max(0.0001, dot(h, h)));
}
float gnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(hash2(i), f);
  float b = dot(hash2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
  float c = dot(hash2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
  float d = dot(hash2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
vec2 toLayer(vec2 p) {
  vec2 d = p - u_origin;
  float c = cos(-u_rot);
  float s = sin(-u_rot);
  return vec2(d.x * c - d.y * s, d.x * s + d.y * c) / max(0.05, u_scale);
}
void main() {
  vec2 p = vec2(v_uv.x, 1.0 - v_uv.y) * u_res;
  vec2 disp = vec2(0.0);
  vec2 lp = toLayer(p);
  if (u_wOn > 0.5) {
    vec2 q = u_wScreen > 0.5 ? (p - u_origin) : lp;
    vec2 dv = vec2(cos(u_wDir), sin(u_wDir));
    float along = dot(q - u_wAnchor, dv);
    float amt = sin(along * u_wK - u_wPhase) * u_wMag;
    if (u_wDamp > 0.0) {
      float dd = length(q - u_wAnchor) / max(1.0, max(u_span.x, u_span.y));
      amt *= 1.0 - u_wDamp * (1.0 - min(1.0, dd));
    }
    vec2 o = vec2(cos(u_wPush), sin(u_wPush)) * amt;
    if (u_wScreen < 0.5) {
      float c = cos(u_rot);
      float s = sin(u_rot);
      o = vec2(o.x * c - o.y * s, o.x * s + o.y * c) * u_scale;
    }
    disp += o;
  }
  if (u_fOn > 0.5) {
    vec2 q = lp * u_fFreq + u_fFlow;
    vec2 acc = vec2(0.0);
    float amp = 1.0;
    float norm2 = 0.0;
    for (int o = 0; o < 8; o++) {
      if (o >= u_fOct) break;
      acc.x += gnoise(q + vec2(u_fEv * 0.37, 0.0)) * amp;
      acc.y += gnoise(q + vec2(31.7, -17.3 - u_fEv * 0.29)) * amp;
      norm2 += amp * amp;
      amp *= 0.5;
      q = mat2(0.7986355, 0.601815, -0.601815, 0.7986355) * q * 2.0 + vec2(3.1, 1.7);
    }
    disp += acc / max(0.001, sqrt(norm2)) / 0.42 * u_fMag;
  }
  vec2 src = (p - disp) / u_res;
  if (u_clamp > 0.5) src = clamp(src, 0.5 / u_res, 1.0 - 0.5 / u_res);
  if (src.x < 0.0 || src.y < 0.0 || src.x > 1.0 || src.y > 1.0) {
    gl_FragColor = vec4(0.0);
    return;
  }
  gl_FragColor = texture2D(u_img, src);
}`;

interface GlState {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  prog: WebGLProgram;
  tex: WebGLTexture;
  loc: Record<string, WebGLUniformLocation | null>;
  lost: boolean;
}
let glState: GlState | null | undefined;

function makeGl(): GlState | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true }) as WebGLRenderingContext | null;
    if (!gl) return null;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const names = ['u_img', 'u_res', 'u_origin', 'u_rot', 'u_scale', 'u_span', 'u_unit', 'u_t', 'u_wOn', 'u_wDir', 'u_wK', 'u_wPhase', 'u_wMag', 'u_wPush', 'u_wDamp', 'u_wScreen', 'u_wAnchor', 'u_fOn', 'u_fFreq', 'u_fEv', 'u_fFlow', 'u_fMag', 'u_fOct', 'u_clamp'];
    const loc: Record<string, WebGLUniformLocation | null> = {};
    for (const n of names) loc[n] = gl.getUniformLocation(prog, n);
    const st: GlState = { canvas, gl, prog, tex, loc, lost: false };
    canvas.addEventListener('webglcontextlost', () => {
      st.lost = true;
      glState = undefined;
    });
    return st;
  } catch {
    return null;
  }
}

function setUniforms(st: GlState, job: WarpJob, W: number, H: number) {
  const { gl, loc } = st;
  const fr = job.frame;
  gl.uniform1i(loc.u_img, 0);
  gl.uniform2f(loc.u_res, W, H);
  gl.uniform2f(loc.u_origin, fr.originX, fr.originY);
  gl.uniform1f(loc.u_rot, fr.rot);
  gl.uniform1f(loc.u_scale, fr.scale);
  gl.uniform2f(loc.u_span, fr.spanW, fr.spanH);
  gl.uniform1f(loc.u_unit, fr.unit);
  gl.uniform1f(loc.u_t, fr.t);
  gl.uniform1f(loc.u_clamp, job.clampEdges ? 1 : 0);
  const w = job.wave;
  const wOn = !!(w && w.enabled && w.magnitude > 0);
  gl.uniform1f(loc.u_wOn, wOn ? 1 : 0);
  if (w && wOn) {
    const dir = (w.direction * Math.PI) / 180;
    gl.uniform1f(loc.u_wDir, dir);
    gl.uniform1f(loc.u_wK, (2 * Math.PI) / Math.max(1, w.spacing * fr.unit));
    gl.uniform1f(loc.u_wPhase, ((w.phase + w.phaseSpeed * fr.t) * Math.PI) / 180);
    gl.uniform1f(loc.u_wMag, w.magnitude * fr.unit);
    gl.uniform1f(loc.u_wPush, dir + (w.warpAngle * Math.PI) / 180);
    gl.uniform1f(loc.u_wDamp, w.damping / 100);
    gl.uniform1f(loc.u_wScreen, w.screenSpace ? 1 : 0);
    gl.uniform2f(loc.u_wAnchor, (w.anchorX / 100) * fr.spanW, (w.anchorY / 100 - 0.5) * fr.spanH);
  }
  const f = job.fractal;
  const fOn = !!(f && f.enabled && f.magnitude > 0);
  gl.uniform1f(loc.u_fOn, fOn ? 1 : 0);
  if (f && fOn) {
    const ev = fr.t * (f.evolution / 100) * 0.55;
    const fa = (f.flow * Math.PI) / 180;
    gl.uniform1f(loc.u_fFreq, (f.detail / 100) * (2.2 / (720 * fr.unit)));
    gl.uniform1f(loc.u_fEv, ev);
    gl.uniform2f(loc.u_fFlow, Math.cos(fa) * ev, Math.sin(fa) * ev);
    gl.uniform1f(loc.u_fMag, f.magnitude * fr.unit);
    gl.uniform1i(loc.u_fOct, Math.max(1, Math.min(8, Math.round(f.octaves))));
  }
}

/** Test hook: force the CPU path (node has no WebGL anyway). */
let forceCpu = false;
export function setIlhamV4WarpCpu(on: boolean) {
  forceCpu = on;
}

/**
 * Draw `src` (a full-frame layer) onto `dst` through the warp. With nothing to warp it is a plain
 * drawImage.
 */
export function drawWarpedLayer(
  dst: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  src: ScratchCanvas,
  W: number,
  H: number,
  job: WarpJob
): void {
  if (!warpActive(job)) {
    dst.drawImage(src as CanvasImageSource, 0, 0, W, H);
    return;
  }
  if (!forceCpu) {
    if (glState === undefined) glState = makeGl();
    const st = glState;
    if (st && !st.lost && !st.gl.isContextLost()) {
      try {
        const { gl, canvas } = st;
        if (canvas.width !== W || canvas.height !== H) {
          canvas.width = W;
          canvas.height = H;
        }
        gl.viewport(0, 0, W, H);
        gl.useProgram(st.prog);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, st.tex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
        setUniforms(st, job, W, H);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        dst.drawImage(canvas, 0, 0, W, H);
        return;
      } catch {
        glState = null;
      }
    }
  }
  drawWarpedCpu(dst, src, W, H, job);
}

function drawWarpedCpu(dst: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, src: ScratchCanvas, W: number, H: number, job: WarpJob) {
  const sctx = (src as HTMLCanvasElement).getContext('2d') as CanvasRenderingContext2D | null;
  if (!sctx) {
    dst.drawImage(src as CanvasImageSource, 0, 0, W, H);
    return;
  }
  const b = job.box ?? { x: 0, y: 0, w: W, h: H };
  const bx = Math.max(0, Math.floor(b.x));
  const by = Math.max(0, Math.floor(b.y));
  const bw = Math.min(W - bx, Math.ceil(b.w));
  const bh = Math.min(H - by, Math.ceil(b.h));
  if (bw <= 0 || bh <= 0) return;
  const maxDisp =
    (job.wave && job.wave.enabled ? job.wave.magnitude : 0) +
    (job.fractal && job.fractal.enabled ? job.fractal.magnitude * 2 : 0);
  const pad = Math.ceil(Math.max(80, maxDisp + 24) * job.frame.unit);
  const sx = Math.max(0, bx - pad);
  const sy = Math.max(0, by - pad);
  const sw = Math.min(W - sx, bw + pad * 2);
  const sh = Math.min(H - sy, bh + pad * 2);
  const inp = sctx.getImageData(sx, sy, sw, sh);
  const out = sctx.createImageData(sw, sh);
  const I = inp.data;
  const O = out.data;
  // displacement on a coarse grid, bilinear in between (the field is smooth)
  const step = 4;
  const gw = Math.ceil(sw / step) + 1;
  const gh = Math.ceil(sh / step) + 1;
  const gx = new Float32Array(gw * gh);
  const gy = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++)
    for (let i = 0; i < gw; i++) {
      const d = warpDisplacement(job, sx + i * step, sy + j * step);
      gx[j * gw + i] = d.dx;
      gy[j * gw + i] = d.dy;
    }
  for (let y = 0; y < sh; y++) {
    const gj = y / step;
    const j0 = Math.floor(gj);
    const fj = gj - j0;
    for (let x = 0; x < sw; x++) {
      const gi = x / step;
      const i0 = Math.floor(gi);
      const fi = gi - i0;
      const k00 = j0 * gw + i0;
      const dx = (gx[k00] * (1 - fi) + gx[k00 + 1] * fi) * (1 - fj) + (gx[k00 + gw] * (1 - fi) + gx[k00 + gw + 1] * fi) * fj;
      const dy = (gy[k00] * (1 - fi) + gy[k00 + 1] * fi) * (1 - fj) + (gy[k00 + gw] * (1 - fi) + gy[k00 + gw + 1] * fi) * fj;
      const px = x - dx;
      const py = y - dy;
      const cxp = job.clampEdges ? Math.max(0, Math.min(sw - 1.001, px)) : px;
      const cyp = job.clampEdges ? Math.max(0, Math.min(sh - 1.001, py)) : py;
      const x0 = Math.floor(cxp);
      const y0 = Math.floor(cyp);
      if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) continue;
      const ax = cxp - x0;
      const ay = cyp - y0;
      const p00 = (y0 * sw + x0) * 4;
      const p10 = p00 + 4;
      const p01 = p00 + sw * 4;
      const p11 = p01 + 4;
      const w00 = (1 - ax) * (1 - ay);
      const w10 = ax * (1 - ay);
      const w01 = (1 - ax) * ay;
      const w11 = ax * ay;
      // premultiplied blend so glow edges stay soft
      const a00 = I[p00 + 3] * w00;
      const a10 = I[p10 + 3] * w10;
      const a01 = I[p01 + 3] * w01;
      const a11 = I[p11 + 3] * w11;
      const A = a00 + a10 + a01 + a11;
      const o = (y * sw + x) * 4;
      if (A <= 0.001) continue;
      O[o] = (I[p00] * a00 + I[p10] * a10 + I[p01] * a01 + I[p11] * a11) / A;
      O[o + 1] = (I[p00 + 1] * a00 + I[p10 + 1] * a10 + I[p01 + 1] * a01 + I[p11 + 1] * a11) / A;
      O[o + 2] = (I[p00 + 2] * a00 + I[p10 + 2] * a10 + I[p01 + 2] * a01 + I[p11 + 2] * a11) / A;
      O[o + 3] = A;
    }
  }
  const tmp = scratchCanvas('ilham-v4-warp-cpu', sw, sh);
  if (!tmp) return;
  tmp.ctx.putImageData(out, 0, 0);
  dst.drawImage(tmp.canvas as CanvasImageSource, sx, sy);
}
