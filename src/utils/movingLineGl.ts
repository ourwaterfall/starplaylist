/**
 * Moving line on WebGL2 (ourplaylist v2, 2026-12-28; v2 the same day: higher quality). The ribbon
 * samples (movingLineFx.ts) become one triangle strip, wide enough for the core plus its glow, with
 * two extra vertices past the head for its round cap. Every fragment knows its signed distance across
 * the ribbon and how far past the head it is, so the edge is an analytic distance field: anti-aliased
 * with fwidth (one render pixel of soft edge at any scale), the tail tapers to nothing, the head is a
 * true half circle. Materials, from that distance:
 *  - Plain: a crisp clean ribbon (a touch brighter at the head).
 *  - Glow: a white-hot core, an inner bloom and a wide soft halo.
 *  - Forcefield: shimmering energy, flowing noise bands inside, a bright flickering rim, a soft halo.
 *  - Fluid: a liquid-metal / glass tube: shaded body, environment bands sliding along it, a specular
 *    highlight and a glint flowing down its length, a fresnel rim and a refraction-like caustic core.
 * Rendered on the shared offscreen context (op2FxGl.ts) at the frame's full resolution (the line is
 * thin, so a scaled-down render would blur its edge; only its own strip is shaded), with MAX blending
 * (a loop crossing itself never doubles up), then drawn onto the 2D frame. Returns false without
 * WebGL2 (the caller then uses the Canvas 2D stand-in). Raw WebGL2, no library.
 */
import { FX_EXPORT_BUDGET, fxComposite, fxSize, getFxGl, disableFxGl, type FxGl } from './op2FxGl';
import type { MlRibbon, MovingLineSettings } from './movingLineFx';

type Dst = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const ML_VS = `#version 300 es
layout(location = 0) in vec2 aPos;   // frame px
layout(location = 1) in vec4 aRib;   // across (frame px, signed), half width, arc s, v (0 tail .. 1 head)
layout(location = 2) in vec2 aEx;    // distance past the head (round cap), alpha
uniform vec2 uFrame;                 // W, H (frame px)
out vec4 vRib;
out vec2 vEx;
void main() {
  vRib = aRib;
  vEx = aEx;
  vec2 c = aPos / uFrame * 2.0 - 1.0;
  gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
}
`;

export const ML_FS = `#version 300 es
precision highp float;
in vec4 vRib;
in vec2 vEx;
out vec4 fragColor;
uniform vec3 uCol;
uniform float uAlpha;
uniform float uGlowR;
uniform float uGlow;
uniform float uTime;
uniform float uMat;     // 0 plain, 1 glow, 2 forcefield, 3 fluid
uniform float uPx;      // frame px per CSS px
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
float fbm(vec2 p) {
  float a = 0.5;
  float r = 0.0;
  for (int i = 0; i < 3; i++) {
    r += a * noise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return r / 0.875;
}

void main() {
  float across = vRib.x;
  float hw = max(vRib.y, 0.0001);
  float past = max(vEx.x, 0.0);
  float d = length(vec2(across, past));
  // analytic edge: one render pixel of anti-aliasing at any scale
  float aa = max(max(fwidth(across), fwidth(past)), 0.0005);
  float core = clamp((hw - d) / aa + 0.5, 0.0, 1.0);
  // a tail thinner than a pixel fades instead of breaking up
  core *= clamp(hw * 2.0 / aa, 0.0, 1.0);
  float s = vRib.z / uPx;
  float v = vRib.w;
  float headK = smoothstep(0.8, 1.0, v) * (1.0 - smoothstep(0.0, 1.0, past / hw) * 0.5);
  float x = max(d - hw, 0.0);
  float bloom = exp(-pow(x / (hw * 1.3 + 1.2 * uPx), 2.0));
  float halo = 0.0;
  if (uGlowR > 0.0) halo = exp(-x / (uGlowR * 0.3)) * (1.0 - smoothstep(0.55, 1.0, x / uGlowR));
  float gk = min(1.5, uGlow);
  vec3 white = vec3(1.0);
  vec3 rgb;
  float a;
  if (uMat < 0.5) {
    vec3 c = mix(uCol, white, 0.3 * headK * uWhite);
    a = core;
    rgb = c * core;
  } else if (uMat < 1.5) {
    float hot = 1.0 - smoothstep(0.0, hw * 0.8, d);
    vec3 c = mix(uCol, white, clamp((0.6 * hot + 0.35 * headK) * uWhite + 0.12 * hot, 0.0, 1.0));
    float g = clamp((0.6 * bloom + 0.38 * halo) * gk * (1.0 + 0.4 * headK), 0.0, 1.0);
    a = core + (1.0 - core) * g;
    rgb = c * core + uCol * (1.0 - core) * g;
  } else if (uMat < 2.5) {
    float r = clamp(d / hw, 0.0, 1.0);
    float n1 = fbm(vec2(s * 0.055 - uTime * 1.9 + uSeed, across / hw * 1.3 + uTime * 0.6));
    float n2 = noise(vec2(s * 0.021 + uTime * 1.1, uSeed * 3.1 - uTime * 0.5));
    float bands = 0.5 + 0.5 * sin(s * 0.3 - uTime * 7.5 + n1 * 6.0 + across / hw * 1.4);
    float flick = 0.82 + 0.18 * sin(s * 0.7 - uTime * 13.0 + n2 * 4.0);
    float rim = smoothstep(0.58, 0.9, r) * core * flick;
    float inner = core * (0.12 + 0.85 * pow(n1, 1.3) * bands + 0.4 * pow(bands, 6.0) * n2);
    float body = clamp(rim + inner, 0.0, 1.0);
    float g = clamp((0.35 * bloom + 0.42 * halo) * gk * (0.65 + 0.35 * n2 + 0.3 * headK), 0.0, 1.0);
    a = body + (1.0 - body) * g;
    vec3 c = mix(uCol, white, clamp((rim * 0.5 + inner * 0.3 + headK * 0.25) * uWhite, 0.0, 1.0));
    rgb = c * body + uCol * (1.0 - body) * g;
  } else {
    float nx = clamp(across / hw, -1.0, 1.0);
    float nz = sqrt(max(0.0, 1.0 - nx * nx));
    vec3 N = normalize(vec3(nx, 0.0, nz));
    vec3 Ld = normalize(vec3(-0.5, 0.0, 1.0));
    float diff = 0.35 + 0.65 * max(0.0, dot(N, Ld));
    // environment bands reflected in the tube, sliding along it
    vec3 Rf = vec3(2.0 * nx * nz, 0.0, 2.0 * nz * nz - 1.0);
    float env = 0.5 + 0.5 * sin(Rf.x * 2.4 + s * 0.016 - uTime * 1.3);
    // a soft specular highlight off-centre, brighter where it flows
    float flow = 0.6 + 0.4 * sin(s * 0.045 - uTime * 3.0);
    float spec = pow(max(0.0, dot(N, normalize(Ld + vec3(0.0, 0.0, 1.0)))), 48.0) * flow;
    // a glint travelling down the length
    float gl = fract(s * 0.0035 - uTime * 0.42 + uSeed);
    float glint = exp(-pow((gl - 0.5) * 9.0, 2.0)) * pow(nz, 3.0);
    float fres = pow(1.0 - nz, 2.5);
    // refraction-like caustic through the middle
    float caus = (0.5 + 0.5 * sin(s * 0.08 + nx * 3.0 - uTime * 2.2)) * pow(nz, 4.0);
    vec3 body = uCol * diff * (0.72 + 0.28 * env) + uCol * caus * 0.25;
    vec3 c = body + white * (spec * 0.85 + glint * 0.55 + fres * 0.22 + headK * 0.12) + mix(uCol, white, 0.5) * env * 0.12;
    float g = clamp((0.28 * bloom + 0.2 * halo) * gk, 0.0, 1.0);
    float ca = core * (0.86 + 0.14 * fres);
    a = ca + (1.0 - ca) * g;
    rgb = min(c, vec3(1.0)) * ca + uCol * (1.0 - ca) * g;
  }
  float A = vEx.y * uAlpha;
  fragColor = vec4(rgb * A, a * A);
}
`;

interface MlGl {
  prog: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
  vao: WebGLVertexArrayObject;
  buf: WebGLBuffer;
}

const progs = new WeakMap<FxGl, MlGl | null>();
const UNIFORMS = ['uFrame', 'uCol', 'uAlpha', 'uGlowR', 'uGlow', 'uTime', 'uMat', 'uPx', 'uWhite', 'uSeed'] as const;
const STRIDE = 8;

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
    gl.bindAttribLocation(prog, 2, 'aEx');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
    const u: MlGl['u'] = {};
    for (const n of UNIFORMS) u[n] = gl.getUniformLocation(prog, n);
    const vao = gl.createVertexArray()!;
    const buf = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, STRIDE * 4, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, STRIDE * 4, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, STRIDE * 4, 24);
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

/**
 * Render scale of the line (canvas px per frame px): the frame's full resolution (it already is the
 * device-pixel size), up to the export budget; Low quality 0.75, a falling-behind player 0.6.
 */
export function mlGlScale(W: number, H: number, quality: MovingLineSettings['quality'], exporting: boolean, lowBudget: boolean): number {
  const cap = Math.min(1, Math.sqrt(FX_EXPORT_BUDGET / Math.max(1, W * H)));
  if (exporting) return cap;
  return Math.min(cap, lowBudget ? 0.6 : quality === 'low' ? 0.75 : 1);
}

/** The strip's vertex data: 2 vertices per sample plus 2 past the head (round cap). */
export function mlStripData(rb: MlRibbon, glowR: number, pad: number): Float32Array {
  const n = rb.n;
  const data = new Float32Array((n + 1) * 2 * STRIDE);
  for (let i = 0; i < n; i++) {
    const R = rb.hw[i] + glowR + pad;
    for (let side = 0; side < 2; side++) {
      const sg = side ? -1 : 1;
      const j = (i * 2 + side) * STRIDE;
      data[j] = rb.x[i] + rb.nx[i] * R * sg;
      data[j + 1] = rb.y[i] + rb.ny[i] * R * sg;
      data[j + 2] = R * sg;
      data[j + 3] = rb.hw[i];
      data[j + 4] = rb.s[i];
      data[j + 5] = rb.v[i];
      data[j + 6] = 0;
      data[j + 7] = rb.a[i];
    }
  }
  // the cap: the last sample pushed forward along the head tangent by R
  const h = n - 1;
  const R = rb.hw[h] + glowR + pad;
  for (let side = 0; side < 2; side++) {
    const sg = side ? -1 : 1;
    const j = (n * 2 + side) * STRIDE;
    data[j] = rb.x[h] + rb.tx * R + rb.nx[h] * R * sg;
    data[j + 1] = rb.y[h] + rb.ty * R + rb.ny[h] * R * sg;
    data[j + 2] = R * sg;
    data[j + 3] = rb.hw[h];
    data[j + 4] = rb.s[h];
    data[j + 5] = rb.v[h];
    data[j + 6] = R;
    data[j + 7] = rb.a[h];
  }
  return data;
}

/** Draws the ribbon onto `dst` with WebGL2; false when unavailable (use the 2D stand-in). */
export function renderMovingLineGl(dst: Dst, o: MlGlInput): boolean {
  const st = getFxGl();
  if (!st) return false;
  const P = setup(st);
  if (!P) return false;
  const { gl } = st;
  try {
    const k = mlGlScale(o.W, o.H, o.s.quality, o.exporting, o.lowBudget);
    const cw = Math.max(1, Math.round(o.W * k));
    const ch = Math.max(1, Math.round(o.H * k));
    fxSize(st, cw, ch);
    const { rb } = o;
    const data = mlStripData(rb, o.glowR, 2 / k);
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let j = 0; j < data.length; j += STRIDE) {
      const x = data[j];
      const y = data[j + 1];
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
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
    gl.uniform1f(u.uWhite, o.lightOnDark ? 1 : 0);
    gl.uniform1f(u.uSeed, (o.seed % 997) / 97);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, (rb.n + 1) * 2);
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
