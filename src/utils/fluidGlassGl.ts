/**
 * Fluid glass on WebGL2 (ourplaylist v2, 2026-12-27): the FluidGlass component's shaders, copied
 * unchanged (VERTEX, SDF, SUPERSAMPLE, fragmentFor), on an offscreen raw WebGL2 canvas (no library).
 *
 * The source's content (a background, a media src and a text texture) is the video frame here: the
 * frame drawn so far is uploaded as the media texture (uMediaRect = the whole view), uTextOn = 0. Per
 * glass body: the source's shadow pass (160 x 160) and then its main pass, scissored to the body and its
 * shadow, and copied back over the frame. One extra SDF, "element", turns a picked element into glass:
 * its signed distance field (CSS px, a float texture cached per element shape) extruded with rounded
 * edges, as the source's pill extrudes its outline; its uniforms are declared only in the programs
 * that use it. Returns false when WebGL2 is unavailable (the caller then uses fluidGlass2d.ts).
 */
import type { GlassBody, GlassShape } from './op2MetalGlass';

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
type Dst = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const SHADOW_SIZE = 160;

// ---- source shaders (verbatim) --------------------------------------------------------------------------

const VERTEX = `#version 300 es
const vec2 corners[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() {
  gl_Position = vec4(corners[gl_VertexID], 0.0, 1.0);
}`;

const SDF: Record<string, string> = {
  lens: `{
    float a = length(p - vec3(0.0, 0.0, -1.85)) - 2.13;
    float b = length(p - vec3(0.0, 0.0, 1.85)) - 2.13;
    float h = clamp(0.5 - 0.5 * (b - a) / 0.2, 0.0, 1.0);
    return mix(b, a, h) + 0.2 * h * (1.0 - h);
  }`,
  blob: `{
    vec3 q = p * 1.6;
    float t = uTime;
    float n = sin(q.x + t * 1.1) * sin(q.y * 1.15 - t * 0.9) * sin(q.z * 0.95 + t * 0.8);
    n += 0.45 * sin(q.x * 1.6 - t * 0.6 + q.z) * sin(q.y * 1.9 + t * 1.2 + q.x * 0.5);
    return (length(p) - 0.92 - 0.085 * n) * 0.78;
  }`,
  cube: `{
    vec3 q = abs(p) - vec3(0.6);
    return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - 0.16;
  }`,
  pill: `{
    float outline = length(vec2(max(abs(p.x) - 0.58, 0.0), p.y)) - 0.42;
    vec2 q = vec2(outline + 0.16, abs(p.z) - 0.16);
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.16;
  }`,
  torus: `{
    vec2 q = vec2(length(p.xy) - 0.68, p.z);
    return length(q) - 0.3;
  }`,
  prism: `{
    vec3 q = abs(p);
    float side = max(q.x * 0.866025 + p.y * 0.5, -p.y) - 0.5;
    float d = max(q.z - 0.34, side);
    return d - 0.08;
  }`,
  diamond: `{
    vec3 q = abs(p);
    return (q.x + q.y * 0.92 + q.z * 1.25 - 0.98) * 0.5;
  }`
};

const SUPERSAMPLE = `
  float rim = tr.mode > 1.5 ? 1.0 - smoothstep(0.3, 0.55, clamp(-dot(rd, tr.n), 0.0, 1.0)) : tr.mode;
  if (rim > 0.0) {
    vec2 offsets[3] = vec2[3](vec2(0.33, 0.33), vec2(-0.33, 0.25), vec2(0.25, -0.33));
    float scatter = (length(tx) + length(ty)) / max(uBound, 1.0);
    for (int k = 0; k < 3; k++) {
      vec2 sub = w + offsets[k] * pixel;
      vec3 subDir = normalize(vec3(sub, 0.0) - camera);
      Trace st = traceSurface(ro, subDir, eps, pixel);
      if (st.mode > 1.5 && (uTint.a > 0.0 || bandOf(clamp(-dot(subDir, st.n), 0.0, 1.0), scatter) < 1.0)) {
        traceInterior(st, subDir, eps);
      }
      color += shadeTrace(st, subDir, background, tone, sub, tx, ty, rx, ry);
    }
    color *= 0.25;
  }`;

const fragmentFor = (a: string, b: string, supersample: boolean) => `#version 300 es
precision highp float;
uniform vec2 uView;
uniform float uRatio;
uniform float uFocal;
uniform vec3 uCenter;
uniform mat3 uInverse;
uniform float uScale;
uniform float uBound;
uniform float uMorph;
uniform float uRipple;
uniform float uTime;
uniform float uIor;
uniform float uDispersion;
uniform float uReflection;
uniform float uFrost;
uniform vec4 uTint;
uniform float uShadow;
uniform vec3 uLight;
uniform float uPresence;
uniform sampler2D uMedia;
uniform vec4 uMediaRect;
uniform float uMediaOn;
uniform sampler2D uText;
uniform float uTextOn;
uniform vec4 uBackground;
uniform float uPass;
uniform sampler2D uShadowMap;
uniform vec4 uShadowBox;
uniform vec2 uShadowSize;
out vec4 fragColor;

float shapeA(vec3 p) ${SDF[a]}
float shapeB(vec3 p) ${SDF[b]}

float field(vec3 p) {
  float d = shapeA(p);
  ${a !== b ? 'd = mix(d, shapeB(p), uMorph);' : ''}
  if (uRipple > 0.0) {
    d += uRipple * sin(p.x * 3.1 + uTime * 2.3) * sin(p.y * 3.4 - uTime * 1.9) * sin(p.z * 2.9 + uTime * 1.6);
  }
  return d;
}

float map(vec3 w) {
  return field(uInverse * (w - uCenter)) * uScale;
}

vec3 normalAt(vec3 w) {
  float e = 0.35;
  vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * map(w + k.xyy * e) +
    k.yyx * map(w + k.yyx * e) +
    k.yxy * map(w + k.yxy * e) +
    k.xxx * map(w + k.xxx * e)
  );
}

vec4 content(vec2 w, vec2 gx, vec2 gy) {
  vec2 uv = vec2(w.x, uView.y - w.y) / uView;
  vec2 dx = vec2(gx.x, -gx.y) / uView;
  vec2 dy = vec2(gy.x, -gy.y) / uView;
  vec4 color = uBackground;
  if (uMediaOn > 0.5) {
    vec2 m = (uv - uMediaRect.xy) / uMediaRect.zw;
    vec2 inside = step(vec2(0.0), m) * step(m, vec2(1.0));
    vec4 media = textureGrad(uMedia, m, dx / uMediaRect.zw, dy / uMediaRect.zw) * inside.x * inside.y;
    color = media + color * (1.0 - media.a);
  }
  if (uTextOn > 0.5) {
    vec4 text = textureGrad(uText, uv, dx, dy);
    color = text + color * (1.0 - text.a);
  }
  return color;
}

vec4 frosted(vec2 w, vec2 gx, vec2 gy) {
  if (uFrost <= 0.0) return content(w, gx, gy);
  float r = uFrost * 16.0;
  vec2 bx = gx + vec2(r * 0.35, 0.0);
  vec2 by = gy + vec2(0.0, r * 0.35);
  vec4 sum = content(w, bx, by) * 0.2;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398 + 0.3;
    sum += content(w + vec2(cos(a), sin(a)) * r * (0.55 + 0.45 * float(i & 1)), bx, by) * 0.1;
  }
  return sum;
}

vec3 studio(vec3 d) {
  vec2 a = vec2(atan(d.x, d.z), d.y);
  float key = smoothstep(0.42, 0.22, abs(a.x + 0.62)) * smoothstep(0.3, 0.12, abs(a.y - 0.5));
  float strip = smoothstep(0.12, 0.05, abs(a.x - 0.95)) * smoothstep(0.8, 0.35, abs(a.y - 0.05));
  float dome = smoothstep(0.0, 1.0, d.z) * 0.04;
  return vec3(18.0) * key + vec3(8.0) * strip + vec3(dome);
}

vec4 light(vec3 d, float weight) {
  vec3 c = studio(d) * weight;
  float a = clamp(max(c.r, max(c.g, c.b)), 0.0, 1.0);
  return vec4(min(c, vec3(a)), a);
}

vec2 landing(vec3 o, vec3 d, vec2 fallback) {
  if (d.z > -0.0005) return fallback;
  return o.xy + d.xy * (-o.z / d.z);
}

float shadowAt(vec2 w, out float caustic) {
  caustic = 0.0;
  if (uShadow <= 0.0) return 0.0;
  vec3 p = vec3(w, 0.0);
  vec2 footprint = uCenter.xy + uLight.xy / uLight.z * uCenter.z;
  if (length(w - footprint) > uBound * 1.6) return 0.0;
  float t = 2.0;
  float occlusion = 1.0;
  float deepest = 1e5;
  for (int i = 0; i < 28; i++) {
    float h = map(p + uLight * t);
    deepest = min(deepest, h);
    if (h > 0.0) occlusion = min(occlusion, 6.0 * h / t);
    if (t > uCenter.z * 2.6 + uBound * 2.0) break;
    t += clamp(abs(h) * 0.8, 2.0, uBound * 0.25);
  }
  if (deepest > 0.0) return (1.0 - clamp(occlusion, 0.0, 1.0)) * 0.36;
  float depth = -deepest / max(uBound, 1.0);
  caustic = smoothstep(0.12, 0.5, depth) * (uIor - 1.0) * 2.0;
  return exp(-depth * 14.0) * 0.42;
}

vec2 shadowSample(vec2 w) {
  if (uShadow <= 0.0) return vec2(0.0);
  vec2 uv = (w - uShadowBox.xy) / uShadowBox.zw;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec2(0.0);
  vec2 s = textureLod(uShadowMap, uv, 0.0).rg;
  return vec2(s.x * 0.42, s.y * 2.0);
}

vec2 lighting(vec2 w, float under) {
  vec2 s = shadowSample(w);
  float dark = s.x * uShadow * uPresence;
  float glow = clamp(s.y * uShadow * uPresence, 0.0, 1.0) * mix(0.12, 0.3, under);
  return vec2(dark * mix(0.45, 1.0, under), glow);
}

vec4 shade(vec4 color, vec2 factors) {
  vec3 rgb = color.rgb * (1.0 - factors.x);
  float alpha = color.a + factors.x - color.a * factors.x;
  rgb = vec3(factors.y) + rgb * (1.0 - factors.y);
  alpha = factors.y + alpha * (1.0 - factors.y);
  return vec4(rgb, alpha);
}

struct Trace {
  float mode;
  float cover;
  vec3 p;
  vec3 n;
  vec3 q;
  vec3 inside;
  vec3 exitNormal;
  vec3 exitDir;
  float escaped;
  float travel;
  float bounces;
};

Trace traceSurface(vec3 ro, vec3 rd, float eps, float pixel) {
  Trace tr;
  tr.mode = 0.0;
  tr.cover = 0.0;
  tr.p = vec3(0.0);
  tr.n = vec3(0.0, 0.0, 1.0);
  tr.q = vec3(0.0);
  tr.inside = vec3(0.0, 0.0, -1.0);
  tr.exitNormal = vec3(0.0, 0.0, 1.0);
  tr.exitDir = vec3(0.0, 0.0, -1.0);
  tr.escaped = 0.0;
  tr.travel = 0.0;
  tr.bounces = 0.0;
  vec3 oc = ro - uCenter;
  float b = dot(oc, rd);
  float c = dot(oc, oc) - uBound * uBound;
  float disc = b * b - c;
  if (disc <= 0.0 || uPresence <= 0.0) return tr;
  float sq = sqrt(disc);
  float t = max(-b - sq, 0.0);
  float tEnd = -b + sq;
  float closest = 1e5;
  float closestT = t;
  bool hit = false;
  for (int i = 0; i < 96; i++) {
    float d = map(ro + rd * t);
    if (d < closest) {
      closest = d;
      closestT = t;
    }
    if (d < eps) {
      hit = true;
      break;
    }
    t += d * 0.9;
    if (t > tEnd) break;
  }
  if (!hit && closest < pixel * 0.35) {
    hit = true;
    t = closestT;
  }
  if (!hit) {
    tr.cover = clamp(1.0 - closest / (pixel * 1.2), 0.0, 1.0) * uPresence;
    if (tr.cover > 0.0) {
      tr.mode = 1.0;
      tr.p = ro + rd * closestT;
      tr.n = normalAt(tr.p);
    }
    return tr;
  }
  tr.mode = 2.0;
  tr.p = ro + rd * t;
  tr.n = normalAt(tr.p);
  return tr;
}

void traceInterior(inout Trace tr, vec3 rd, float eps) {
  vec3 inside = refract(rd, tr.n, 1.0 / uIor);
  vec3 q = tr.p + inside * eps * 4.0;
  vec3 exitDir = inside;
  bool escaped = false;
  for (int bounce = 0; bounce < 3; bounce++) {
    for (int i = 0; i < 64; i++) {
      float d = map(q);
      if (d > -eps) break;
      float stepLength = max(-d * 0.9, eps);
      q += inside * stepLength;
      tr.travel += stepLength;
    }
    vec3 n2 = normalAt(q);
    tr.exitNormal = n2;
    vec3 out1 = refract(inside, -n2, uIor);
    if (dot(out1, out1) > 0.0) {
      exitDir = out1;
      escaped = true;
      break;
    }
    inside = reflect(inside, -n2);
    q += inside * eps * 4.0;
    tr.bounces += 1.0;
  }
  if (!escaped) exitDir = inside;
  if (exitDir.z > -0.2) exitDir = normalize(vec3(exitDir.xy, -0.2 - abs(exitDir.z)));
  tr.q = q;
  tr.inside = inside;
  tr.exitDir = exitDir;
  tr.escaped = escaped ? 1.0 : 0.0;
}

float bandOf(float cosi, float scatter) {
  return max(smoothstep(0.42, 0.12, cosi), smoothstep(0.06, 0.24, scatter));
}

vec4 shadeTrace(Trace tr, vec3 rd, vec4 background, vec4 tone, vec2 w, vec2 tx, vec2 ty, vec2 rx, vec2 ry) {
  if (tr.mode < 0.5) return background;
  vec3 mirrorDir = reflect(rd, tr.n);
  if (tr.mode < 1.5) {
    vec4 edgeTone = tone * uReflection * 0.8 + light(mirrorDir, uReflection) * 0.5;
    return mix(background, edgeTone + background * (1.0 - edgeTone.a), tr.cover * 0.7);
  }
  float cosi = clamp(-dot(rd, tr.n), 0.0, 1.0);
  float f0 = pow((uIor - 1.0) / (uIor + 1.0), 2.0);
  float fresnel = f0 + (1.0 - f0) * pow(1.0 - cosi, 5.0);
  float band = bandOf(cosi, (length(tx) + length(ty)) / max(uBound, 1.0));

  vec4 mirror = tone * uReflection;
  vec4 transmitted = tone;
  if (band < 1.0) {
    mirror = mirrorDir.z < -0.0005 ? frosted(landing(tr.p, mirrorDir, w), rx, ry) * uReflection : light(mirrorDir, uReflection);
    vec2 hitT = landing(tr.q, tr.exitDir, w);
    vec4 green = frosted(hitT, tx, ty);
    vec4 red = green;
    vec4 blue = green;
    if (tr.escaped > 0.5 && uDispersion > 0.0) {
      vec3 spread = vec3(-1.0, 0.0, 1.0) * uDispersion * 0.06;
      vec3 dirR = refract(tr.inside, -tr.exitNormal, uIor + spread.x);
      vec3 dirB = refract(tr.inside, -tr.exitNormal, uIor + spread.z);
      if (dot(dirR, dirR) > 0.0 && dirR.z < -0.2) red = frosted(landing(tr.q, dirR, hitT), tx, ty);
      if (dot(dirB, dirB) > 0.0 && dirB.z < -0.2) blue = frosted(landing(tr.q, dirB, hitT), tx, ty);
    }
    vec2 factors = lighting(hitT, 0.0);
    red = shade(red, factors);
    green = shade(green, factors);
    blue = shade(blue, factors);
    transmitted = mix(vec4(red.r, green.g, blue.b, green.a), tone, band);
    mirror = mix(mirror, tone * uReflection, band);
  }

  vec3 tint = pow(max(uTint.rgb, vec3(0.001)), vec3(uTint.a * tr.travel / max(uBound, 1.0)));
  transmitted.rgb *= tint;
  float body = (1.0 - dot(tint, vec3(0.3333))) * 0.7;
  transmitted += vec4(uTint.rgb * body, body) * (1.0 - transmitted.a);

  vec4 reflected = mirrorDir.z < -0.0005 ? mirror * fresnel : light(mirrorDir, uReflection * fresnel);
  vec4 glass = reflected + transmitted * (1.0 - reflected.a);
  float edge = 1.0 - smoothstep(0.04, 0.3, cosi);
  glass = mix(glass, mirror + background * (1.0 - mirror.a), edge);
  vec2 facing = normalize(vec2(-0.42, 0.55));
  float rimLight = pow(1.0 - cosi, 3.0) * (0.25 + 0.75 * abs(dot(normalize(tr.n.xy + 1e-5), facing))) * 0.55 * uReflection;
  rimLight *= smoothstep(0.0, 0.08, cosi);
  glass = vec4(rimLight) + glass * (1.0 - rimLight);
  return mix(background, glass, uPresence);
}

void main() {
  if (uPass > 0.5) {
    float caustic;
    float dark = shadowAt(uShadowBox.xy + gl_FragCoord.xy / uShadowSize * uShadowBox.zw, caustic);
    fragColor = vec4(dark / 0.42, caustic * 0.5, 0.0, 1.0);
    return;
  }
  vec2 w = gl_FragCoord.xy / uRatio;
  vec3 camera = vec3(uView * 0.5, uFocal);
  vec3 ro = camera;
  vec3 rd = normalize(vec3(w, 0.0) - camera);
  float pixel = 1.0 / uRatio;
  float eps = 0.25 * pixel;

  Trace tr = traceSurface(ro, rd, eps, pixel);
  if (tr.mode > 1.5) traceInterior(tr, rd, eps);
  vec2 hitT = tr.mode > 1.5 ? landing(tr.q, tr.exitDir, w) : w;
  vec2 hitR = tr.mode > 0.5 ? landing(tr.p, reflect(rd, tr.n), w) : w;
  vec2 tx = dFdx(hitT);
  vec2 ty = dFdy(hitT);
  vec2 rx = dFdx(hitR);
  vec2 ry = dFdy(hitR);
  vec2 wx = dFdx(w);
  vec2 wy = dFdy(w);

  vec4 background = shade(content(w, wx, wy), lighting(w, 1.0));
  vec4 tone = tr.mode > 0.5 ? content(uCenter.xy, vec2(uBound * 1.4, 0.0), vec2(0.0, uBound * 1.4)) : vec4(0.0);
  vec4 color = shadeTrace(tr, rd, background, tone, w, tx, ty, rx, ry);
  ${supersample ? SUPERSAMPLE : ''}
  fragColor = color;
}`;

// ---- the element shape ------------------------------------------------------------------------------------

/** "Element shape": the element's own 2D signed distance (texture, CSS px -> object units) extruded with rounded edges. */
SDF.element = `{
    vec2 euv = vec2(0.5 + p.x / (2.0 * uElem.x), 0.5 - p.y / (2.0 * uElem.y));
    vec2 cuv = clamp(euv, vec2(0.0), vec2(1.0));
    float d2 = texture(uElemTex, cuv).r * uElem.z + length((euv - cuv) * 2.0 * uElem.xy);
    vec2 q = vec2(d2 + uElem.w, abs(p.z) - uElem.w);
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uElem.w;
  }`;

/** The program source for a morph pair (the element SDF's uniforms added only where it is used). */
export function glassFragment(a: GlassShape, b: GlassShape, supersample: boolean): string {
  const src = fragmentFor(a, b, supersample);
  if (a !== 'element' && b !== 'element') return src;
  return src.replace('precision highp float;\n', 'precision highp float;\nuniform sampler2D uElemTex;\nuniform vec4 uElem;\n');
}
export const GLASS_VERTEX = VERTEX;

// ---- GL state ---------------------------------------------------------------------------------------------

const UNIFORMS = [
  'uView', 'uRatio', 'uFocal', 'uCenter', 'uInverse', 'uScale', 'uBound', 'uMorph', 'uRipple', 'uTime', 'uIor', 'uDispersion', 'uReflection', 'uFrost', 'uTint', 'uShadow', 'uLight', 'uPresence',
  'uMedia', 'uMediaRect', 'uMediaOn', 'uText', 'uTextOn', 'uBackground', 'uPass', 'uShadowMap', 'uShadowBox', 'uShadowSize', 'uElemTex', 'uElem',
] as const;
type U = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
interface Prog {
  prog: WebGLProgram;
  u: U;
}
interface GlState {
  canvas: AnyCanvas;
  gl: WebGL2RenderingContext;
  vs: WebGLShader;
  vao: WebGLVertexArrayObject;
  progs: Map<string, Prog | null>;
  media: WebGLTexture;
  blank: WebGLTexture;
  shadowMap: WebGLTexture;
  shadowTarget: WebGLFramebuffer;
  elem: Map<object, WebGLTexture>;
}

let state: GlState | null = null;
let disabled = false;

/** Tests: force the Canvas 2D path. */
export function setGlassGlDisabled(v: boolean): void {
  disabled = v;
  if (v) state = null;
}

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

function tex2d(gl: WebGL2RenderingContext, mip: boolean): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  if (mip) gl.generateMipmap(gl.TEXTURE_2D);
  return t;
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
    const gl = (canvas as HTMLCanvasElement).getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true }) as WebGL2RenderingContext | null;
    if (!gl) {
      disabled = true;
      return null;
    }
    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const vao = gl.createVertexArray()!;
    const media = tex2d(gl, true);
    const blank = tex2d(gl, true);
    const shadowMap = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, shadowMap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SHADOW_SIZE, SHADOW_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const shadowTarget = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shadowMap, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const st: GlState = { canvas, gl, vs, vao, progs: new Map(), media, blank, shadowMap, shadowTarget, elem: new Map() };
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

function program(st: GlState, a: GlassShape, b: GlassShape, ss: boolean): Prog | null {
  const key = `${a}>${b}>${ss ? 1 : 0}`;
  if (st.progs.has(key)) return st.progs.get(key) ?? null;
  const { gl } = st;
  let out: Prog | null = null;
  try {
    const prog = gl.createProgram()!;
    gl.attachShader(prog, st.vs);
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, glassFragment(a, b, ss)));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
    const u = {} as U;
    for (const n of UNIFORMS) u[n] = gl.getUniformLocation(prog, n);
    out = { prog, u };
  } catch (e) {
    console.error('fluid glass shader', e);
  }
  st.progs.set(key, out);
  return out;
}

/** An element's signed distance field (CSS px, negative inside) over its box. */
export interface GlassElementField {
  sdf: Float32Array;
  w: number;
  h: number;
  /** Half the stroke width: the deepest inside distance, CSS px. */
  halfStroke: number;
}

function elemTex(st: GlassState, f: GlassElementField): WebGLTexture {
  const { gl } = st;
  const hit = st.elem.get(f);
  if (hit) {
    st.elem.delete(f);
    st.elem.set(f, hit);
    return hit;
  }
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, f.w, f.h, 0, gl.RED, gl.FLOAT, f.sdf);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  st.elem.set(f, t);
  while (st.elem.size > 16) {
    const [k, v] = st.elem.entries().next().value as [object, WebGLTexture];
    gl.deleteTexture(v);
    st.elem.delete(k);
  }
  return t;
}
type GlassState = GlState;

/** One glass body to draw (CSS px). */
export interface GlassPass {
  body: GlassBody;
  element?: { field: GlassElementField; halfW: number; halfH: number; depth: number; baseUnit: number };
}

export interface GlassFrame {
  W: number;
  H: number;
  /** Frame px per CSS px, and the render scale (canvas px per frame px, <= 1). */
  px: number;
  q: number;
  /** The frame drawn so far (the content the glass refracts). */
  source: CanvasImageSource;
  time: number;
  ior: number;
  dispersion: number;
  reflection: number;
  frost: number;
  tint: [number, number, number, number];
  shadow: number;
  smoothEdges: boolean;
  passes: GlassPass[];
}

const LIGHT = (() => {
  const l = [-0.42, 0.55, 1];
  const n = Math.hypot(...l);
  return [l[0] / n, l[1] / n, l[2] / n];
})();

/** The screen rect (CSS px, y down) a body's main pass covers: the glass and its shadow. */
export function glassRegion(b: GlassBody, viewH: number): { x0: number; y0: number; x1: number; y1: number } {
  const [cx, cy, h] = b.center;
  const footprint = b.bound * 1.6 * (SHADOW_SIZE / (SHADOW_SIZE - 6)) + 1;
  const footX = cx + (LIGHT[0] / LIGHT[2]) * h;
  const footY = cy + (LIGHT[1] / LIGHT[2]) * h;
  // the glass itself projects round its screen centre, magnified by focal / (focal - h)
  const r = (b.bound * b.focal) / Math.max(1, b.focal - h) + 2;
  const sx = b.x;
  const sy = b.y;
  // the shadow box, world y up -> screen y down
  const shX0 = footX - footprint;
  const shX1 = footX + footprint;
  const shY0 = viewH - (footY + footprint);
  const shY1 = viewH - (footY - footprint);
  return { x0: Math.min(sx - r, shX0), y0: Math.min(sy - r, shY0), x1: Math.max(sx + r, shX1), y1: Math.max(sy + r, shY1) };
}

let scratch: { canvas: AnyCanvas; ctx: CanvasRenderingContext2D } | null = null;

/** Draws the glass passes over `dst` (frame px). False when WebGL2 is unavailable. */
export function renderGlassGl(dst: Dst, f: GlassFrame): boolean {
  const st = getGl();
  if (!st) return false;
  if (!f.passes.length) return true;
  try {
    const { gl, canvas } = st;
    const viewW = f.W / f.px;
    const viewH = f.H / f.px;
    const cw = Math.max(1, Math.round(f.W * f.q));
    const ch = Math.max(1, Math.round(f.H * f.q));
    if (canvas.width < cw || canvas.height < ch) {
      canvas.width = Math.max(canvas.width, cw);
      canvas.height = Math.max(canvas.height, ch);
    }
    const ratio = cw / viewW;
    // the content: the frame so far, at the render size
    let src: CanvasImageSource = f.source;
    const sw0 = (f.source as { width?: number }).width ?? f.W;
    const sh0 = (f.source as { height?: number }).height ?? f.H;
    if (f.q < 0.999 || sw0 !== cw || sh0 !== ch) {
      if (!scratch) {
        const c = makeCanvas();
        const x = c ? ((c as HTMLCanvasElement).getContext('2d') as CanvasRenderingContext2D | null) : null;
        if (!c || !x) return false;
        scratch = { canvas: c, ctx: x };
      }
      if (scratch.canvas.width !== cw || scratch.canvas.height !== ch) {
        scratch.canvas.width = cw;
        scratch.canvas.height = ch;
      }
      scratch.ctx.setTransform(1, 0, 0, 1, 0, 0);
      scratch.ctx.imageSmoothingEnabled = true;
      scratch.ctx.drawImage(f.source, 0, 0, f.W, f.H, 0, 0, cw, ch);
      src = scratch.canvas as CanvasImageSource;
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, st.media);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    const supersample = f.smoothEdges && ratio < 1.75;
    gl.bindVertexArray(st.vao);
    gl.disable(gl.BLEND);
    const rects: Array<[number, number, number, number]> = [];
    for (const p of f.passes) {
      const b = p.body;
      if (b.presence <= 0) continue;
      const pr = program(st, b.from, b.to, supersample);
      if (!pr) return false;
      const u = pr.u;
      gl.useProgram(pr.prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, st.media);
      gl.uniform1i(u.uMedia, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, st.blank);
      gl.uniform1i(u.uText, 1);
      gl.uniform2f(u.uView, viewW, viewH);
      gl.uniform1f(u.uRatio, ratio);
      gl.uniform4f(u.uMediaRect, 0, 0, 1, 1);
      gl.uniform1f(u.uMediaOn, 1);
      gl.uniform1f(u.uTextOn, 0);
      gl.uniform4f(u.uBackground, 0, 0, 0, 0);
      if (p.element) {
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, elemTex(st, p.element.field));
        gl.uniform1i(u.uElemTex, 3);
        const e = p.element;
        gl.uniform4f(u.uElem, e.halfW / e.baseUnit, e.halfH / e.baseUnit, 1 / e.baseUnit, (e.depth * 0.5 * e.field.halfStroke) / e.baseUnit);
      }
      gl.uniform1f(u.uFocal, b.focal);
      gl.uniform3f(u.uCenter, b.center[0], b.center[1], b.center[2]);
      gl.uniformMatrix3fv(u.uInverse, false, b.inverse);
      gl.uniform1f(u.uScale, b.scale);
      gl.uniform1f(u.uBound, b.bound);
      gl.uniform1f(u.uMorph, b.eased);
      gl.uniform1f(u.uRipple, b.ripple);
      gl.uniform1f(u.uTime, f.time);
      gl.uniform1f(u.uIor, f.ior);
      gl.uniform1f(u.uDispersion, f.dispersion);
      gl.uniform1f(u.uReflection, f.reflection);
      gl.uniform1f(u.uFrost, f.frost);
      gl.uniform4f(u.uTint, f.tint[0], f.tint[1], f.tint[2], f.tint[3]);
      gl.uniform1f(u.uShadow, f.shadow);
      gl.uniform3f(u.uLight, LIGHT[0], LIGHT[1], LIGHT[2]);
      gl.uniform1f(u.uPresence, b.presence);
      const footprint = b.bound * 1.6 * (SHADOW_SIZE / (SHADOW_SIZE - 6)) + 1;
      const footX = b.center[0] + (LIGHT[0] / LIGHT[2]) * b.center[2];
      const footY = b.center[1] + (LIGHT[1] / LIGHT[2]) * b.center[2];
      gl.uniform4f(u.uShadowBox, footX - footprint, footY - footprint, footprint * 2, footprint * 2);
      gl.uniform2f(u.uShadowSize, SHADOW_SIZE, SHADOW_SIZE);
      gl.uniform1i(u.uShadowMap, 2);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.disable(gl.SCISSOR_TEST);
      if (f.shadow > 0) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, st.shadowTarget);
        gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
        gl.uniform1f(u.uPass, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, st.shadowMap);
      }
      const r = glassRegion(b, viewH);
      const x0 = Math.max(0, Math.floor(r.x0 * ratio));
      const y0 = Math.max(0, Math.floor(r.y0 * ratio));
      const x1 = Math.min(cw, Math.ceil(r.x1 * ratio));
      const y1 = Math.min(ch, Math.ceil(r.y1 * ratio));
      if (x1 <= x0 || y1 <= y0) continue;
      gl.viewport(0, 0, cw, ch);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(x0, ch - y1, x1 - x0, y1 - y0);
      gl.uniform1f(u.uPass, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.SCISSOR_TEST);
      rects.push([x0, y0, x1, y1]);
    }
    // copy each body's region back over the frame (opaque: the pass redraws the content under it too)
    const fx = f.W / cw;
    const fy = f.H / ch;
    dst.save();
    dst.setTransform(1, 0, 0, 1, 0, 0);
    dst.globalAlpha = 1;
    dst.globalCompositeOperation = 'source-over';
    dst.imageSmoothingEnabled = true;
    for (const [x0, y0, x1, y1] of rects) dst.drawImage(canvas as CanvasImageSource, x0, canvas.height - ch + y0, x1 - x0, y1 - y0, x0 * fx, y0 * fy, (x1 - x0) * fx, (y1 - y0) * fy);
    dst.restore();
    return true;
  } catch (e) {
    console.error('fluid glass', e);
    disabled = true;
    state = null;
    return false;
  }
}
