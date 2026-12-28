/**
 * Moving line on WebGL2 (ourplaylist v2, 2026-12-28): the ribbon samples (movingLineFx.ts) become one
 * triangle strip, wide enough for the core plus its glow; the fragment shader draws the material from
 * the signed distance across the ribbon: Plain (solid, anti-aliased), Glow (hot core + soft bloom),
 * Forcefield (bright rims, shimmering energy bands and noise inside), Fluid (a shaded liquid / metallic
 * tube with highlights flowing along it). Rendered on the shared offscreen context (op2FxGl.ts) at the
 * shared pixel budget, with MAX blending (a loop crossing itself or the glow folding on a tight bend
 * never doubles up), then drawn onto the 2D frame. Returns false without WebGL2 (the caller then uses
 * the Canvas 2D stand-in). Raw WebGL2, no library.
 */
import { fxComposite, fxGlScale, fxSize, getFxGl, disableFxGl, type FxGl } from './op2FxGl';
import type { MlRibbon, MovingLineSettings } from './movingLineFx';

type Dst = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const ML_VS = `#version 300 es
layout(location = 0) in vec2 aPos;   // frame px
layout(location = 1) in vec4 aRib;   // across (frame px, signed), half width, arc s, v (0 tail .. 1 head)
uniform vec2 uFrame;                 // W, H (frame px)
out vec4 vRib;
void main() {
  vRib = aRib;
  vec2 c = aPos / uFrame * 2.0 - 1.0;
  gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
}
`;

export const ML_FS = `#version 300 es
precision highp float;
in vec4 vRib;
out vec4 fragColor;
uniform vec3 uCol;
uniform float uAlpha;
uniform float uGlowR;
uniform float uGlow;
uniform float uTime;
uniform float uMat;     // 0 plain, 1 glow, 2 forcefield, 3 fluid
uniform float uPx;      // frame px per CSS px
uniform float uAA;      // frame px per render px
uniform float uWhite;   // 1 = light colour on a dark screen (whiter hot core)
uniform float uSeed;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

void main() {
  float d = abs(vRib.x);
  float hw = max(vRib.y, 0.0001);
  float s = vRib.z / uPx;
  float aa = max(0.6, uAA);
  float core = smoothstep(hw + aa, hw - aa, d);
  float g = 0.0;
  if (uGlowR > 0.0) {
    float x = max(d - hw, 0.0) / uGlowR;
    g = exp(-x * x * 3.2) * (1.0 - smoothstep(0.85, 1.0, x));
  }
  vec3 white = vec3(1.0);
  vec3 col = uCol;
  float a = 0.0;
  if (uMat < 0.5) {
    a = core;
  } else if (uMat < 1.5) {
    float hot = 1.0 - smoothstep(0.0, hw, d);
    a = max(core, g * 0.8 * min(1.5, uGlow));
    col = mix(uCol, white, hot * 0.6 * uWhite * core);
  } else if (uMat < 2.5) {
    float r = clamp(d / hw, 0.0, 1.0);
    float n = noise(vec2(s * 0.09 - uTime * 2.4 + uSeed, vRib.x / hw * 1.7 + uTime * 0.8));
    float n2 = noise(vec2(s * 0.031 + uTime * 1.3, uSeed * 3.1 + uTime * 0.4));
    float bands = 0.5 + 0.5 * sin(s * 0.42 - uTime * 9.0 + n * 5.0);
    float rim = smoothstep(0.45, 0.95, r) * core;
    float inner = core * (0.14 + 0.42 * n * bands + 0.2 * n2);
    float halo = g * 0.65 * min(1.5, uGlow) * (0.6 + 0.4 * n2);
    a = max(max(rim, inner), halo);
    col = mix(uCol, white, (rim * 0.4 + inner * 0.25) * uWhite);
  } else {
    float nx = clamp(vRib.x / hw, -1.0, 1.0);
    float nz = sqrt(max(0.0, 1.0 - nx * nx));
    vec3 N = normalize(vec3(nx, 0.0, nz));
    float diff = 0.42 + 0.58 * max(0.0, dot(N, normalize(vec3(-0.45, 0.0, 1.0))));
    float flow = s * 0.05 - uTime * 2.2;
    float band = pow(max(0.0, sin(flow + nx * 1.3)), 10.0);
    float spec = pow(clamp(1.0 - abs(nx + 0.38) / 0.22, 0.0, 1.0), 2.0) * (0.55 + 0.45 * sin(flow * 0.6 + 1.3));
    float fres = pow(abs(nx), 3.0);
    vec3 body = uCol * diff * (0.88 + 0.12 * sin(flow * 0.7)) + uCol * fres * 0.25;
    vec3 lit = body + white * (spec * 0.75 + band * 0.45);
    a = max(core, g * 0.4 * min(1.5, uGlow));
    col = mix(uCol, lit, core);
  }
  // the comet tail fades out
  a *= smoothstep(0.0, 0.5, vRib.w) * uAlpha;
  fragColor = vec4(col * a, a);
}
`;

interface MlGl {
  prog: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
  vao: WebGLVertexArrayObject;
  buf: WebGLBuffer;
}

const progs = new WeakMap<FxGl, MlGl | null>();
const UNIFORMS = ['uFrame', 'uCol', 'uAlpha', 'uGlowR', 'uGlow', 'uTime', 'uMat', 'uPx', 'uAA', 'uWhite', 'uSeed'] as const;

function setup(st: FxGl): MlGl | null {
  if (progs.has(st)) return progs.get(st) ?? null;
  const { gl } = st;
  let out: MlGl | null = null;
  try {
    const sh = (type: number, src: string) => {
      const x = gl.createShader(type)!;
      gl.shaderSource(x, src);
      gl.compileShader(x);
      if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x) || 'shader');
      return x;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, ML_VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, ML_FS));
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.bindAttribLocation(prog, 1, 'aRib');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
    const u: MlGl['u'] = {};
    for (const n of UNIFORMS) u[n] = gl.getUniformLocation(prog, n);
    const vao = gl.createVertexArray()!;
    const buf = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);
    gl.bindVertexArray(st.vao);
    out = { prog, u, vao, buf };
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('moving line shader', e);
    out = null;
  }
  progs.set(st, out);
  return out;
}

const MAT: Record<MovingLineSettings['material'], number> = { plain: 0, glow: 1, forcefield: 2, fluid: 3 };

export interface MlGlInput {
  W: number;
  H: number;
  rb: MlRibbon;
  s: MovingLineSettings;
  rgb: [number, number, number];
  lightOnDark: boolean;
  alpha: number;
  glowR: number;
  t: number;
  px: number;
  seed: number;
  exporting: boolean;
  lowBudget: boolean;
}

/** Draws the ribbon onto `dst` with WebGL2; false when unavailable (use the 2D stand-in). */
export function renderMovingLineGl(dst: Dst, o: MlGlInput): boolean {
  const st = getFxGl();
  if (!st) return false;
  const P = setup(st);
  if (!P) return false;
  const { gl } = st;
  try {
    const k = fxGlScale(o.W, o.H, o.s.quality, o.exporting, o.lowBudget);
    const cw = Math.max(1, Math.round(o.W * k));
    const ch = Math.max(1, Math.round(o.H * k));
    fxSize(st, cw, ch);
    const { rb } = o;
    const data = new Float32Array(rb.n * 2 * 6);
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < rb.n; i++) {
      const R = rb.hw[i] + o.glowR + 1.5 / k;
      for (let side = 0; side < 2; side++) {
        const sg = side ? -1 : 1;
        const x = rb.x[i] + rb.nx[i] * R * sg;
        const y = rb.y[i] + rb.ny[i] * R * sg;
        const j = (i * 2 + side) * 6;
        data[j] = x;
        data[j + 1] = y;
        data[j + 2] = R * sg;
        data[j + 3] = rb.hw[i];
        data[j + 4] = rb.s[i];
        data[j + 5] = rb.v[i];
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
    }
    const rx0 = Math.max(0, Math.floor(x0 * k) - 2);
    const ry0 = Math.max(0, Math.floor(y0 * k) - 2);
    const rx1 = Math.min(cw, Math.ceil(x1 * k) + 2);
    const ry1 = Math.min(ch, Math.ceil(y1 * k) + 2);
    if (rx1 <= rx0 || ry1 <= ry0) return true;
    const top = st.canvas.height - ch;
    gl.viewport(0, top, cw, ch);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(rx0, top + (ch - ry1), rx1 - rx0, ry1 - ry0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(P.prog);
    gl.bindVertexArray(P.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, P.buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
    const u = P.u;
    gl.uniform2f(u.uFrame, o.W, o.H);
    gl.uniform3f(u.uCol, o.rgb[0] / 255, o.rgb[1] / 255, o.rgb[2] / 255);
    gl.uniform1f(u.uAlpha, o.alpha);
    gl.uniform1f(u.uGlowR, o.glowR);
    gl.uniform1f(u.uGlow, o.s.glow);
    gl.uniform1f(u.uTime, o.t);
    gl.uniform1f(u.uMat, MAT[o.s.material]);
    gl.uniform1f(u.uPx, o.px);
    gl.uniform1f(u.uAA, 0.75 / k);
    gl.uniform1f(u.uWhite, o.lightOnDark ? 1 : 0);
    gl.uniform1f(u.uSeed, (o.seed % 997) / 97);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, rb.n * 2);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindVertexArray(st.vao);
    gl.useProgram(null);
    fxComposite(st, dst, o.W, o.H, cw, ch, { x0: rx0, y0: ry0, x1: rx1, y1: ry1 });
    return true;
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('moving line gl', e);
    disableFxGl();
    return false;
  }
}
