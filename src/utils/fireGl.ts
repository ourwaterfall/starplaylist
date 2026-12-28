/**
 * Fire on WebGL2 (ourplaylist v2, 2026-12-27): the heat model of fireFx.ts as a fragment shader, one
 * pass per traced piece (its fuel grid, distance field and glow grid as float textures, cached per
 * shape), on its own offscreen WebGL2 canvas (raw WebGL2, no library), scissored to the piece's flame
 * region and composited onto the 2D frame (the heat shimmer is done on the 2D frame: fireShimmer).
 * Returns false when
 * WebGL2 is unavailable (the caller then uses the Canvas 2D stand-in).
 */
import { EDGE_CELL, type EdgeShape } from './edgeShape';

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
type Dst = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const VS = `#version 300 es
layout(location = 0) in vec2 position;
out vec2 vUv;
void main() {
  vUv = position * 0.5 + 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

export const FIRE_STEPS = 22;

export const FIRE_FS = `#version 300 es
precision highp float;

uniform sampler2D tFuel;
uniform sampler2D tField;
uniform sampler2D tGlow;
uniform vec4 uMap;      // field px -> CSS px: x * z + xy; w = glow grid offset (field px)
uniform vec4 uSize;     // field w, h; glow grid w, h
uniform vec2 uResolution;
uniform float uTime;
uniform float uRise;
uniform float uTongue;
uniform float uUnit;
uniform float uIntensity;
uniform float uDistortion;
uniform float uGlow;
uniform float uSeed;
uniform float uLevel;
uniform float uAdd;
uniform vec3 uTip;
uniform vec3 uBody;
uniform vec3 uCore;

in vec2 vUv;
out vec4 fragColor;

float hash(vec2 p) {
  p = fract((p + uSeed) * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}
// curl of an fbm potential: a divergence-free swirl for the rising heat
vec2 curl(vec2 p) {
  float e = 0.35;
  float n1 = fbm(p + vec2(0.0, e));
  float n2 = fbm(p - vec2(0.0, e));
  float n3 = fbm(p + vec2(e, 0.0));
  float n4 = fbm(p - vec2(e, 0.0));
  return vec2(n1 - n2, n4 - n3) / (2.0 * e);
}
float fuelAt(vec2 p) {
  vec2 f = (p - uMap.xy) / uMap.z;
  if (f.x < 0.5 || f.y < 0.5 || f.x > uSize.x - 0.5 || f.y > uSize.y - 0.5) return 0.0;
  return textureLod(tFuel, f / uSize.xy, 0.0).r;
}
float fieldAt(vec2 p) {
  vec2 f = (p - uMap.xy) / uMap.z;
  vec2 c = clamp(f, vec2(0.5), uSize.xy - 0.5);
  return (textureLod(tField, c / uSize.xy, 0.0).r + length(f - c)) * uMap.z;
}

void main() {
  vec2 p = vec2(vUv.x, 1.0 - vUv.y) * uResolution;
  float t = uTime;
  float S = uTongue;
  float v = uRise * 1.15;
  // turbulence carried up with the flames (its coordinates slide down = its shapes rise)
  vec2 q = vec2(p.x / S, (p.y + t * v) / (S * 1.6));
  vec2 cu = curl(q * 0.7 + vec2(0.0, t * 0.15));
  float n = fbm(q + cu * 0.3);
  float nf = fbm(q * 2.7 + vec2(11.0, 5.0));
  float nn = clamp((0.7 * n + 0.3 * nf - 0.5) * 2.6 + 0.5, 0.0, 1.0);
  float wob = fbm(q * 0.5 + vec2(3.7, -t * 0.4)) - 0.5;
  float heat = 0.0;
  // the look-back samples are dithered per pixel (no stair-steps of heat), and near the edge the
  // height above it comes from the distance field, so the base of the flames shades smoothly
  float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float above = (fieldAt(p) - uLevel) / uRise;
  for (int i = 0; i < ${FIRE_STEPS}; i++) {
    float a = (float(i) + jit) / ${FIRE_STEPS}.0;
    float dy = a * uRise;
    float sway = (wob * 1.6 + cu.x * 0.25) * a * uRise * 0.45 * (0.4 + uDistortion);
    vec2 s = p + vec2(-sway, dy);
    float f = fuelAt(s);
    if (f <= 0.002) continue;
    // tongues: the fuel burns harder in some places than others, drifting slowly
    f *= 0.4 + 0.75 * vnoise(vec2(s.x / (S * 1.3), t * 0.9 + 4.0));
    // uneven cooling: the higher it rose, the cooler, torn by the rising noise
    float ah = max(a - 1.0 / ${FIRE_STEPS}.0, clamp(above, 0.0, a));
    heat = max(heat, f - ah * (0.55 + 1.7 * nn) - ah * ah * 0.2);
  }
  heat *= uIntensity * 1.12 * (0.9 + 0.2 * vnoise(vec2(t * 3.1, p.x / (S * 3.0))));
  float h = clamp(heat, 0.0, 1.0);
  vec3 col = mix(uTip, uBody, smoothstep(0.12, 0.45, h));
  col = mix(col, uCore, smoothstep(0.62, 0.95, h));
  float alpha = smoothstep(0.06, 0.36, h);
  // glow: the soft halo of the burning edges (glow grid) and the flames' own haze
  vec2 g = textureLod(tGlow, ((p - uMap.xy) / uMap.z - uMap.w) / (uSize.zw * ${EDGE_CELL}.0), 0.0).rg;
  float bloom = (g.y * 0.08 * smoothstep(0.0, 0.05, heat + g.x * 0.02) + sqrt(h) * 0.25) * uGlow * uIntensity;
  vec3 rgb = col * alpha + mix(uTip, uBody, 0.35) * bloom * (1.0 - alpha);
  // on a dark screen the flames give light (partly additive, like the source on its dark theme)
  float A = (alpha + bloom * (1.0 - alpha) * 0.8) * (1.0 - uAdd * 0.45);
  fragColor = vec4(rgb, A);
}
`;

const UNIFORMS = ['tFuel', 'tField', 'tGlow', 'uMap', 'uSize', 'uResolution', 'uTime', 'uRise', 'uTongue', 'uUnit', 'uIntensity', 'uDistortion', 'uGlow', 'uSeed', 'uLevel', 'uAdd', 'uTip', 'uBody', 'uCore'] as const;
type U = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

interface Tex {
  field: WebGLTexture;
  glow: WebGLTexture;
  fuel: WebGLTexture;
  fuelData: Float32Array;
}

interface GlState {
  canvas: AnyCanvas;
  gl: WebGL2RenderingContext;
  prog: WebGLProgram;
  u: U;
  vao: WebGLVertexArrayObject;
  tex: Map<EdgeShape, Tex>;
}

let state: GlState | null = null;
let disabled = false;

function makeCanvas(): AnyCanvas | null {
  if (typeof document !== 'undefined') return document.createElement('canvas');
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(8, 8);
  return null;
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader');
  return sh;
}

function getGl(): GlState | null {
  if (state || disabled) return state;
  try {
    const canvas = makeCanvas();
    if (!canvas) {
      disabled = true;
      return null;
    }
    canvas.width = 8;
    canvas.height = 8;
    const gl = (canvas as HTMLCanvasElement).getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true }) as WebGL2RenderingContext | null;
    if (!gl) {
      disabled = true;
      return null;
    }
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FIRE_FS));
    gl.bindAttribLocation(prog, 0, 'position');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
    const u = {} as U;
    for (const n of UNIFORMS) u[n] = gl.getUniformLocation(prog, n);
    const vao = gl.createVertexArray()!;
    const buf = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const st: GlState = { canvas, gl, prog, u, vao, tex: new Map() };
    (canvas as HTMLCanvasElement).addEventListener?.(
      'webglcontextlost',
      (e: Event) => {
        e.preventDefault();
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

const MAX_TEX = 32;

function texFor(st: GlState, shape: EdgeShape, fuel: Float32Array): Tex {
  const { gl } = st;
  const mk = (internal: number, format: number, w: number, h: number, data: Float32Array) => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const hit = st.tex.get(shape);
  if (hit) {
    st.tex.delete(shape);
    st.tex.set(shape, hit);
    if (hit.fuelData !== fuel) {
      gl.deleteTexture(hit.fuel);
      hit.fuel = mk(gl.R16F, gl.RED, shape.width, shape.height, fuel);
      hit.fuelData = fuel;
    }
    return hit;
  }
  const t: Tex = {
    field: mk(gl.R16F, gl.RED, shape.width, shape.height, shape.field),
    glow: mk(gl.RG16F, gl.RG, shape.glowWidth, shape.glowHeight, shape.glow),
    fuel: mk(gl.R16F, gl.RED, shape.width, shape.height, fuel),
    fuelData: fuel,
  };
  st.tex.set(shape, t);
  while (st.tex.size > MAX_TEX) {
    const [k, v] = st.tex.entries().next().value as [EdgeShape, Tex];
    gl.deleteTexture(v.field);
    gl.deleteTexture(v.glow);
    gl.deleteTexture(v.fuel);
    st.tex.delete(k);
  }
  return t;
}

/** One piece's fire pass (CSS px). */
export interface FirePass {
  shape: EdgeShape;
  fuel: Float32Array;
  /** Field px -> CSS px: x * k + ox. */
  map: [number, number, number];
  rise: number;
  tongue: number;
  unit: number;
  seed: number;
  /** The fuel's distance out from the outline, CSS px. */
  level: number;
  region: { x0: number; y0: number; x1: number; y1: number };
}

export interface FireFrame {
  W: number;
  H: number;
  /** CSS px per frame px, and the render scale (canvas px per frame px, <= 1). */
  px: number;
  q: number;
  time: number;
  intensity: number;
  distortion: number;
  glow: number;
  /** 1 = flames lighter than the screen: partly additive. */
  add: number;
  tip: [number, number, number];
  body: [number, number, number];
  core: [number, number, number];
  passes: FirePass[];
}

/** Draws the fire passes onto `dst` (frame px). False when WebGL2 is unavailable. */
export function renderFireGl(dst: Dst, f: FireFrame): boolean {
  const st = getGl();
  if (!st) return false;
  if (!f.passes.length) return true;
  try {
    const { gl, canvas, u } = st;
    const cssW = f.W / f.px;
    const cssH = f.H / f.px;
    const cw = Math.max(1, Math.round(f.W * f.q));
    const ch = Math.max(1, Math.round(f.H * f.q));
    if (canvas.width < cw || canvas.height < ch) {
      canvas.width = Math.max(canvas.width, cw);
      canvas.height = Math.max(canvas.height, ch);
    }
    const k = cw / cssW;
    let ux0 = cw;
    let uy0 = ch;
    let ux1 = 0;
    let uy1 = 0;
    const rects = f.passes.map((p) => {
      const x0 = Math.max(0, Math.floor(p.region.x0 * k));
      const y0 = Math.max(0, Math.floor(p.region.y0 * k));
      const x1 = Math.min(cw, Math.ceil(p.region.x1 * k));
      const y1 = Math.min(ch, Math.ceil(p.region.y1 * k));
      if (x1 > x0 && y1 > y0) {
        ux0 = Math.min(ux0, x0);
        uy0 = Math.min(uy0, y0);
        ux1 = Math.max(ux1, x1);
        uy1 = Math.max(uy1, y1);
      }
      return { x0, y0, x1, y1 };
    });
    if (ux1 <= ux0 || uy1 <= uy0) return true;
    gl.viewport(0, 0, cw, ch);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(ux0, ch - uy1, ux1 - ux0, uy1 - uy0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(st.prog);
    gl.bindVertexArray(st.vao);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform2f(u.uResolution, cssW, cssH);
    gl.uniform1f(u.uTime, f.time);
    gl.uniform1f(u.uIntensity, f.intensity);
    gl.uniform1f(u.uDistortion, f.distortion);
    gl.uniform1f(u.uGlow, f.glow);
    gl.uniform1f(u.uAdd, f.add);
    gl.uniform3f(u.uTip, f.tip[0], f.tip[1], f.tip[2]);
    gl.uniform3f(u.uBody, f.body[0], f.body[1], f.body[2]);
    gl.uniform3f(u.uCore, f.core[0], f.core[1], f.core[2]);
    gl.uniform1i(u.tFuel, 0);
    gl.uniform1i(u.tField, 1);
    gl.uniform1i(u.tGlow, 2);
    f.passes.forEach((p, i) => {
      const r = rects[i];
      if (r.x1 <= r.x0 || r.y1 <= r.y0) return;
      gl.scissor(r.x0, ch - r.y1, r.x1 - r.x0, r.y1 - r.y0);
      const tx = texFor(st, p.shape, p.fuel);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tx.fuel);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, tx.field);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, tx.glow);
      gl.uniform4f(u.uMap, p.map[0], p.map[1], p.map[2], p.shape.glowOffset);
      gl.uniform4f(u.uSize, p.shape.width, p.shape.height, p.shape.glowWidth, p.shape.glowHeight);
      gl.uniform1f(u.uRise, p.rise);
      gl.uniform1f(u.uTongue, p.tongue);
      gl.uniform1f(u.uUnit, p.unit);
      gl.uniform1f(u.uSeed, p.seed);
      gl.uniform1f(u.uLevel, p.level);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    const sw = ux1 - ux0;
    const sh = uy1 - uy0;
    const fx = f.W / cw;
    const fy = f.H / ch;
    dst.save();
    dst.setTransform(1, 0, 0, 1, 0, 0);
    dst.globalAlpha = 1;
    dst.globalCompositeOperation = 'source-over';
    dst.imageSmoothingEnabled = true;
    dst.drawImage(canvas as CanvasImageSource, ux0, canvas.height - ch + uy0, sw, sh, ux0 * fx, uy0 * fy, sw * fx, sh * fy);
    dst.restore();
    return true;
  } catch {
    disabled = true;
    state = null;
    return false;
  }
}
