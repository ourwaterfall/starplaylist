/**
 * Electric on WebGL2: the ElectricLogo fragment shader, unchanged apart from its array sizes and the
 * Distance setting (2026-12-27: uHug scales the strands' wander, uLevel moves them out from the
 * outline; uHug 1 + uLevel 0 is the source exactly), drawn
 * without ogl on one shared offscreen WebGL2 canvas and composited onto the 2D frame.
 *
 * One pass per traced piece (its distance field + glow grid as R16F / RG16F textures, cached per
 * shape), scissored to the piece's reach, blended premultiplied-over; the drawn region is then copied
 * onto the frame. The canvas only grows (thumbnails and the player share it). The shader works in the
 * frame's CSS px (a 360 px wide frame is 1:1), like the source component. Returns false when WebGL2
 * is unavailable (the caller then uses the Canvas 2D stand-in).
 */
import { EDGE_CELL, type EdgeShape } from './edgeShape';
import { ELECTRIC_ARCS, ELECTRIC_PULSES } from './electricFx';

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

/** The source fragment shader (ElectricLogo), verbatim apart from uHug / uLevel (Distance). */
export const ELECTRIC_FS = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D tFieldFrom;
uniform sampler2D tGlowFrom;
uniform sampler2D tFieldTo;
uniform sampler2D tGlowTo;
uniform vec4 uMapFrom;
uniform vec4 uSizeFrom;
uniform vec4 uMapTo;
uniform vec4 uSizeTo;
uniform float uMorph;
uniform vec2 uResolution;
uniform float uUnit;
uniform float uTime;
uniform float uPresence;
uniform vec3 uHover;
uniform float uHoverRadius;
uniform vec4 uPulses[${ELECTRIC_PULSES}];
uniform float uPulseBoost;
uniform float uFlash;
uniform vec3 uColor;
uniform vec3 uGlowColor;
uniform float uIntensity;
uniform float uGlow;
uniform float uThickness;
uniform float uStrands;
uniform float uBend;
uniform float uCrackle;
uniform float uFlicker;
uniform float uFill;
uniform float uInk;
uniform float uHug;
uniform float uLevel;
uniform vec4 uArcEnds[${ELECTRIC_ARCS}];
uniform vec4 uArcShape[${ELECTRIC_ARCS}];

in vec2 vUv;
out vec4 fragColor;

uint scramble(uint x) {
  x ^= x >> 16u;
  x *= 0x7feb352du;
  x ^= x >> 15u;
  x *= 0x846ca68bu;
  x ^= x >> 16u;
  return x;
}

float fieldAt(sampler2D tex, vec4 map, vec4 size, vec2 p) {
  vec2 f = (p - map.xy) / map.z;
  vec2 c = clamp(f, vec2(0.5), size.xy - 0.5);
  return (textureLod(tex, c / size.xy, 0.0).r + length(f - c)) * map.z;
}

vec2 glowAt(sampler2D tex, vec4 map, vec4 size, vec2 p) {
  vec2 f = (p - map.xy) / map.z - map.w;
  return textureLod(tex, f / (size.zw * ${EDGE_CELL}.0), 0.0).rg;
}

float shape(vec2 p, float k) {
  float to = fieldAt(tFieldTo, uMapTo, uSizeTo, p);
  if (k >= 1.0) return to;
  return mix(fieldAt(tFieldFrom, uMapFrom, uSizeFrom, p), to, k);
}

vec2 aura(vec2 p, float k) {
  vec2 to = glowAt(tGlowTo, uMapTo, uSizeTo, p);
  if (k >= 1.0) return to;
  return mix(glowAt(tGlowFrom, uMapFrom, uSizeFrom, p), to, k);
}

vec4 corner(ivec2 c, uint seed) {
  uint h = scramble(uint(c.x) * 0x8da6b343u + uint(c.y) * 0xd8163841u + seed * 0xcb1ab31fu);
  return vec4(uvec4(h, h >> 8u, h >> 16u, h >> 24u) & 255u) / 127.5 - 1.0;
}

vec2 drift(vec2 p, uint seed, out mat2 jac) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  ivec2 c = ivec2(i);
  vec4 ga = corner(c, seed);
  vec4 gb = corner(c + ivec2(1, 0), seed);
  vec4 gc = corner(c + ivec2(0, 1), seed);
  vec4 gd = corner(c + ivec2(1, 1), seed);
  vec2 fb = f - vec2(1.0, 0.0);
  vec2 fc = f - vec2(0.0, 1.0);
  vec2 fd = f - vec2(1.0);
  vec2 va = vec2(dot(ga.xy, f), dot(ga.zw, f));
  vec2 vb = vec2(dot(gb.xy, fb), dot(gb.zw, fb));
  vec2 vc = vec2(dot(gc.xy, fc), dot(gc.zw, fc));
  vec2 vd = vec2(dot(gd.xy, fd), dot(gd.zw, fd));
  vec2 k = va - vb - vc + vd;
  vec4 g = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd);
  jac = mat2(
    g.xy + du * (u.yx * k.x + vec2(vb.x - va.x, vc.x - va.x)),
    g.zw + du * (u.yx * k.y + vec2(vb.y - va.y, vc.y - va.y))
  );
  return va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k;
}

float wobble(vec2 p, uint seed) {
  mat2 jac;
  return drift(p, seed, jac).x;
}

vec2 ripple(vec2 p, out float surge) {
  vec2 push = vec2(0.0);
  surge = 0.0;
  float width = uUnit * 10.0;
  for (int i = 0; i < ${ELECTRIC_PULSES}; i++) {
    vec4 pulse = uPulses[i];
    if (pulse.w <= 0.0) continue;
    vec2 d = p - pulse.xy;
    float dist = length(d);
    float front = (dist - pulse.z * uUnit * 150.0) / width;
    float env = exp(-front * front) * pulse.w * exp(-pulse.z * 1.7) * smoothstep(0.0, uUnit * 8.0, dist);
    push += d / max(dist, 1.0) * env * cos(front * 2.2) * uUnit * 7.5;
    surge += env;
  }
  return push;
}

vec2 wander(vec2 p, float t, uint seed, float reachScale, out mat2 jac, out vec2 sway) {
  vec2 q = p / uUnit;
  mat2 ja;
  mat2 jb;
  mat2 jc;
  mat2 jd;
  vec2 a = drift(q * 0.028 + vec2(t * 0.29, t * 0.21), seed, ja);
  vec2 b = drift(q * 0.085 + a * 0.4 + vec2(t * 0.83, -t * 0.61) + 17.0, seed + 1u, jb);
  vec2 c = drift(p / 9.0 + b * 0.6 + vec2(t * 1.9, t * 1.3) + 5.0, seed + 2u, jc);
  vec2 d = drift(p / 4.1 + vec2(-t * 2.7, t * 2.2) + 11.0, seed + 3u, jd);
  float bendAmp = uBend * 8.0 * reachScale * uHug;
  float rippleAmp = uBend * 3.2 * reachScale * uHug;
  float crinkleAmp = uCrackle * 1.5 * reachScale * uHug;
  jac = ja * (0.028 * bendAmp) + jb * (0.085 * rippleAmp) + jc * (crinkleAmp / 9.0) + jd * (crinkleAmp * 0.35 / 4.1);
  sway = (a * bendAmp + b * rippleAmp) * uUnit;
  return sway + (c + d * 0.35) * crinkleAmp;
}

vec2 glowShape(float line, float spread, float w) {
  float x = abs(line);
  float y = abs(spread);
  return vec2(exp(-x * x / (w * w * 0.5)) + exp(-y / (w * 2.2)) * 0.6, exp(-y / (w * 4.5)) * 0.5);
}

void addArc(vec2 p, vec4 ends, vec4 info, float t, inout vec3 light, inout float energy, inout float hot) {
  if (info.y < 0.002) return;
  vec2 ab = ends.zw - ends.xy;
  float len = max(length(ab), 1.0);
  vec2 dir = ab / len;
  vec2 rel = p - ends.xy;
  float s = dot(rel, dir);
  float h = dot(rel, vec2(-dir.y, dir.x));
  float margin = abs(info.x) + uCrackle * (2.0 + len * 0.08) + uThickness * 12.0 + 10.0;
  if (s < -margin || s > len + margin || abs(h) > margin) return;
  float u = clamp(s / len, 0.0, 1.0);
  float taper = sin(3.14159265 * u);
  float bendSlope = s > 0.0 && s < len ? 3.14159265 / len * cos(3.14159265 * u) : 0.0;
  float beyond = max(-s, 0.0) + max(s - len, 0.0);
  for (int c = 0; c < 2; c++) {
    uint seed = uint(info.z * 131.0) + uint(c) * 29u + 7u;
    float jag = 0.0;
    float jagSlope = 0.0;
    float wave = max(len * 0.3, 14.0);
    float weight = uCrackle * (1.5 + len * 0.05) * (c == 0 ? 1.0 : 1.5) * max(uHug, 0.3);
    for (int o = 0; o < 3; o++) {
      mat2 jac;
      float n = drift(vec2(s / wave + info.z * 3.0, t * (1.4 + float(o) * 1.1)), seed + uint(o), jac).x;
      jag += n * weight;
      jagSlope += jac[0].x * weight / wave;
      wave *= 0.42;
      weight *= 0.4;
    }
    float offset = (info.x + jag) * taper;
    float offsetSlope = (info.x + jag) * bendSlope + jagSlope * taper;
    float across = (h - offset) / sqrt(1.0 + offsetSlope * offsetSlope);
    float gap = length(vec2(beyond, across));
    float w = uThickness * (c == 0 ? 0.9 : 0.6);
    vec2 g = glowShape(gap, gap, w);
    float k = info.y * (c == 0 ? 1.0 : 0.45);
    light += (uColor * g.x + uGlowColor * g.y * uGlow) * k;
    energy += (g.x + g.y * uGlow) * k;
    hot += exp(-gap * gap / (w * w * 0.16)) * k * (c == 0 ? 1.0 : 0.0);
  }
}

void main() {
  vec2 p = vec2(vUv.x, 1.0 - vUv.y) * uResolution;
  float t = uTime;
  vec3 light = vec3(0.0);
  float energy = 0.0;
  float hot = 0.0;

  float surge;
  vec2 pr = p - ripple(p, surge);
  float k = uMorph >= 1.0 ? 1.0 : smoothstep(0.0, 1.0, clamp(uMorph * 1.7 - 0.35 + 0.35 * wobble(p / uUnit * 0.018, 41u), 0.0, 1.0));
  float transit = uMorph >= 1.0 ? 0.0 : sin(3.14159265 * uMorph);
  float base = shape(pr, k);

  vec2 toHover = p - uHover.xy;
  float heat = min(uHover.z * exp(-dot(toHover, toHover) / (uHoverRadius * uHoverRadius)) + surge * 1.4 + transit * 0.5, 2.0);
  float heatCap = min(uHover.z + uPulseBoost * 1.4 + transit * 0.5, 2.0);
  float breath = 1.0 + uFlicker * 0.6 * wobble(vec2(t * 2.1, 7.0), 3u);
  float grow = uPresence;

  float edge = abs(base - uLevel);
  vec2 halo = aura(pr, k);
  float ink = uInk;
  float bloom = (halo.x * 0.16 + halo.y * 0.08) * (1.0 - ink * 0.65) * uGlow * (1.0 + heat * 1.2);
  float body = smoothstep(0.75, -0.75, base) * uFill * (0.06 + 1.2 * min(halo.x, 1.0)) * (1.0 + heat * 0.5);
  light += uGlowColor * bloom * grow * grow;
  energy += bloom * grow * grow;

  float reachScale = mix(0.15, 1.0, grow) * (1.0 + heat * 0.9);
  float reach = (uUnit * uBend * 16.0 + uCrackle * 3.0) * uHug * (1.0 + heatCap * 0.9) + uThickness * 20.0 + 8.0;
  if (edge < reach && grow > 0.0) {
    float fade = smoothstep(reach, reach * 0.55, edge);
    vec2 q = pr / uUnit;
    float count = min(uStrands + heat * 2.5, 6.0);
    float limit = min(uStrands + heatCap * 2.5, 6.0);
    for (int i = 0; i < 6; i++) {
      float fi = float(i);
      if (fi >= limit) break;
      float present = clamp(count - fi, 0.0, 1.0);
      if (present <= 0.0) continue;
      uint seed = uint(i) * 7u + 3u;
      mat2 jac;
      vec2 sway;
      float lead = i == 0 ? 1.0 : 0.0;
      vec2 warped = pr + wander(pr, t * (1.0 + fi * 0.19), seed, reachScale * mix(0.6 + fi * 0.2, 0.7, lead), jac, sway);
      float dw = shape(warped, k) - uLevel;
      vec2 slope = vec2(shape(warped + vec2(1.0, 0.0), k), shape(warped + vec2(0.0, 1.0), k)) - uLevel - dw;
      float d = dw / max(length(slope + jac * slope), 0.3);
      float spread = shape(pr + sway, k) - uLevel;
      float swell = 0.5 + 0.5 * wobble(q * 0.06 + vec2(t * 0.9, fi * 5.1 - t * 0.6), seed + 8u);
      float w = uThickness * mix(0.5, 1.0, lead) * (0.5 + swell);
      float vis = mix(0.3 + 0.45 * smoothstep(-0.25, 0.2, wobble(q * 0.035 + vec2(t * 0.21, fi * 3.7), seed + 5u)), 1.0, lead);
      float spark = 1.0 - uFlicker * 0.3 * (0.5 + 0.5 * wobble(vec2(t * 6.0, fi * 2.3), seed + 6u));
      float weight = max(vis, heat * 0.85) * spark * fade * present * (0.7 + 0.6 * swell);
      vec2 g = glowShape(d, spread, w) * weight;
      float soft = mix(1.0, mix(0.5, 1.0, lead), ink);
      vec3 stroke = mix(uColor, uGlowColor, ink * (1.0 - lead) * 0.65);
      float haze = uGlow * (1.0 + heat) * (1.0 - ink * 0.7);
      light += stroke * g.x * soft + uGlowColor * g.y * haze;
      energy += g.x * soft + g.y * haze;
      hot += exp(-d * d / (w * w * 0.16)) * lead * weight;
    }
    light *= grow;
    energy *= grow;
  }

  for (int i = 0; i < ${ELECTRIC_ARCS}; i++) addArc(pr, uArcEnds[i], uArcShape[i], t, light, energy, hot);

  float gain = uIntensity * breath * (1.0 + heat * 0.45) * (1.0 + uFlash * 0.3) * 1.4;
  float alpha = 1.0 - exp(-energy * gain);
  vec3 color = mix(1.0 - exp(-light * gain), alpha * light / max(energy, 1e-4), ink);
  color = mix(color, vec3(alpha), clamp(hot * grow, 0.0, 1.0) * ink * 0.85);
  float tint = (1.0 - exp(-body * gain * 1.2)) * grow * grow * (1.0 - ink * 0.82);
  color += uGlowColor * tint * (1.0 - alpha);
  alpha += tint * (1.0 - alpha);
  float grain = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  alpha = clamp(alpha + grain, 0.0, 1.0);
  fragColor = vec4(clamp(color + grain, 0.0, alpha), alpha);
}
`;

const UNIFORMS = [
  'tFieldFrom', 'tGlowFrom', 'tFieldTo', 'tGlowTo', 'uMapFrom', 'uSizeFrom', 'uMapTo', 'uSizeTo', 'uMorph', 'uResolution', 'uUnit', 'uTime',
  'uPresence', 'uHover', 'uHoverRadius', 'uPulses', 'uPulseBoost', 'uFlash', 'uColor', 'uGlowColor', 'uIntensity', 'uGlow', 'uThickness',
  'uStrands', 'uBend', 'uCrackle', 'uFlicker', 'uFill', 'uInk', 'uArcEnds', 'uArcShape', 'uHug', 'uLevel',
] as const;
type U = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

interface Tex {
  field: WebGLTexture;
  glow: WebGLTexture;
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
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, ELECTRIC_FS));
    gl.bindAttribLocation(prog, 0, 'position');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
    const u = {} as U;
    for (const n of UNIFORMS) u[n] = gl.getUniformLocation(prog, n) ?? gl.getUniformLocation(prog, `${n}[0]`);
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

/** True when the WebGL2 electric renderer can be used. */
export function electricGlAvailable(): boolean {
  return Boolean(getGl());
}

const MAX_TEX = 48;

function texFor(st: GlState, shape: EdgeShape): Tex {
  const hit = st.tex.get(shape);
  if (hit) {
    st.tex.delete(shape);
    st.tex.set(shape, hit);
    return hit;
  }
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
  const t: Tex = {
    field: mk(gl.R16F, gl.RED, shape.width, shape.height, shape.field),
    glow: mk(gl.RG16F, gl.RG, shape.glowWidth, shape.glowHeight, shape.glow),
  };
  st.tex.set(shape, t);
  while (st.tex.size > MAX_TEX) {
    const [k, v] = st.tex.entries().next().value as [EdgeShape, Tex];
    gl.deleteTexture(v.field);
    gl.deleteTexture(v.glow);
    st.tex.delete(k);
  }
  return t;
}

/** One piece's pass (everything in frame CSS px). */
export interface ElectricPass {
  to: EdgeShape;
  /** Field px -> CSS px: x * k + ox (to). */
  map: [number, number, number];
  from?: EdgeShape | null;
  fromMap?: [number, number, number];
  morph: number;
  unit: number;
  /** Strand thickness / crackle for this piece (px). */
  thickness: number;
  crackle: number;
  /** Distance (electricHug): wander scale (1 = source) and the strands' offset from the outline, CSS px. */
  hug?: number;
  level?: number;
  time: number;
  presence: number;
  hover: [number, number, number];
  hoverRadius: number;
  /** Up to 3: x, y, age, on. */
  pulses: number[];
  pulseBoost: number;
  flash: number;
  /** Up to 5 arcs: ends (ax, ay, bx, by) and shape (bow, strength, seed, 0), CSS px. */
  arcEnds: number[];
  arcShape: number[];
  /** Region to draw (CSS px). */
  region: { x0: number; y0: number; x1: number; y1: number };
}

export interface ElectricFrame {
  /** Frame size (px) and CSS px per frame px. */
  W: number;
  H: number;
  px: number;
  /** Render scale (canvas px per frame px, <= 1). */
  q: number;
  color: [number, number, number];
  glowColor: [number, number, number];
  intensity: number;
  glow: number;
  strands: number;
  bend: number;
  flicker: number;
  fill: number;
  ink: number;
  passes: ElectricPass[];
}

/** Draws the passes onto `dst` (frame px, identity transform). False when WebGL2 is unavailable. */
export function renderElectricGl(dst: Dst, f: ElectricFrame): boolean {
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
    const k = cw / cssW; // canvas px per CSS px
    // the union of the passes' regions, canvas px (top-down within the cw x ch image)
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
    gl.uniform3f(u.uColor, f.color[0], f.color[1], f.color[2]);
    gl.uniform3f(u.uGlowColor, f.glowColor[0], f.glowColor[1], f.glowColor[2]);
    gl.uniform1f(u.uIntensity, f.intensity);
    gl.uniform1f(u.uGlow, f.glow);
    gl.uniform1f(u.uStrands, Math.max(1, Math.min(6, Math.round(f.strands))));
    gl.uniform1f(u.uBend, f.bend);
    gl.uniform1f(u.uFlicker, f.flicker);
    gl.uniform1f(u.uFill, f.fill);
    gl.uniform1f(u.uInk, f.ink);
    gl.uniform1i(u.tFieldFrom, 0);
    gl.uniform1i(u.tGlowFrom, 1);
    gl.uniform1i(u.tFieldTo, 2);
    gl.uniform1i(u.tGlowTo, 3);
    f.passes.forEach((p, i) => {
      const r = rects[i];
      if (r.x1 <= r.x0 || r.y1 <= r.y0) return;
      gl.scissor(r.x0, ch - r.y1, r.x1 - r.x0, r.y1 - r.y0);
      const to = texFor(st, p.to);
      const fromShape = p.from && p.morph < 1 ? p.from : p.to;
      const from = texFor(st, fromShape);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, from.field);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, from.glow);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, to.field);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, to.glow);
      const fm = p.from && p.morph < 1 && p.fromMap ? p.fromMap : p.map;
      gl.uniform4f(u.uMapTo, p.map[0], p.map[1], p.map[2], p.to.glowOffset);
      gl.uniform4f(u.uSizeTo, p.to.width, p.to.height, p.to.glowWidth, p.to.glowHeight);
      gl.uniform4f(u.uMapFrom, fm[0], fm[1], fm[2], fromShape.glowOffset);
      gl.uniform4f(u.uSizeFrom, fromShape.width, fromShape.height, fromShape.glowWidth, fromShape.glowHeight);
      gl.uniform1f(u.uMorph, p.from && p.morph < 1 ? p.morph : 1);
      gl.uniform1f(u.uUnit, p.unit);
      gl.uniform1f(u.uThickness, p.thickness);
      gl.uniform1f(u.uCrackle, p.crackle);
      gl.uniform1f(u.uHug, p.hug ?? 1);
      gl.uniform1f(u.uLevel, p.level ?? 0);
      gl.uniform1f(u.uTime, p.time);
      gl.uniform1f(u.uPresence, p.presence);
      gl.uniform3f(u.uHover, p.hover[0], p.hover[1], p.hover[2]);
      gl.uniform1f(u.uHoverRadius, p.hoverRadius);
      const pulses = new Float32Array(ELECTRIC_PULSES * 4);
      pulses.set(p.pulses.slice(0, ELECTRIC_PULSES * 4));
      gl.uniform4fv(u.uPulses, pulses);
      gl.uniform1f(u.uPulseBoost, p.pulseBoost);
      gl.uniform1f(u.uFlash, p.flash);
      const ends = new Float32Array(ELECTRIC_ARCS * 4);
      ends.set(p.arcEnds.slice(0, ELECTRIC_ARCS * 4));
      const shp = new Float32Array(ELECTRIC_ARCS * 4);
      shp.set(p.arcShape.slice(0, ELECTRIC_ARCS * 4));
      gl.uniform4fv(u.uArcEnds, ends);
      gl.uniform4fv(u.uArcShape, shp);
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
