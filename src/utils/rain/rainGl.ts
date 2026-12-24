/**
 * WebGL2 renderer shared by Raindrops v2 and v3 (and the "keep lyrics sharp" mix for v1).
 *
 * One context for the whole app, created on first use and reused for every frame of the preview
 * and the export; textures and framebuffers are kept and only re-made when a size changes, and the
 * instance buffer only grows. Per frame:
 *   1. upload the finished frame (and, with lyrics kept sharp, the same frame drawn without lyrics),
 *   2. blur pyramid of the background at the work resolution (raindrop-fx's 4-tap down / up blur),
 *   3. the drops into small work-resolution textures (instanced quads),
 *   4. one composite at the output resolution: background blur / mist, refraction through the drops,
 *      then the original lyric pixels put back on top where the two uploads differ.
 * Returns null when WebGL2 is missing or fails (the caller falls back to Raindrops v1).
 */
import { FX_FS_BLUR, FX_FS_COMPOSE, FX_FS_SPRITE, FX_VS_QUAD, FX_VS_SPRITE } from '../../vendor/raindrop-fx/shaders';
import { RAINDROP_SPRITE_RGA_BASE64, RAINDROP_SPRITE_SIZE } from '../../vendor/raindrop-fx/sprite';
import { INST_FLOATS, type InstanceList } from './rainCore';

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

/**
 * Lyric protection: where the finished frame differs from the frame drawn without lyrics (the
 * lyrics, their outline / shadow / glow and anti-aliased edges, grown by ~1.5 px) the original
 * pixel is put back, so rain never blurs, bends or covers the text.
 */
const PROTECT_GLSL = `
// ---- water look (every version; raindrops.ts waterLook) ----
uniform int u_clear;          // 1 = clear glass: outside the drops the frame is untouched
uniform float u_mag, u_rimD, u_hi, u_shadow, u_flat;
// how much a drop shows: u_flat over a flat colour (nothing to bend), 1 where it bends detail
float lensVis(vec3 bent, vec3 direct) {
  vec3 d = abs(bent - direct);
  return mix(u_flat, 1.0, smoothstep(0.025, 0.16, max(d.r, max(d.g, d.b))));
}
float diffAt(vec2 uv) {
  vec3 d = abs(texture(u_full, uv).rgb - texture(u_bg, uv).rgb);
  return max(d.r, max(d.g, d.b));
}
float protectMask(vec2 uv) {
  if (u_protect == 0) return 0.0;
  vec2 px = 1.5 / u_out;
  float m = diffAt(uv);
  float n = max(max(diffAt(uv + vec2(px.x, 0.0)), diffAt(uv - vec2(px.x, 0.0))),
                max(diffAt(uv + vec2(0.0, px.y)), diffAt(uv - vec2(0.0, px.y))));
  return smoothstep(0.018, 0.08, max(m, n * 0.8));
}`;

// ---- v2 (original shaders, written for Cadence) ----------------------------------------------------

/**
 * v2 water map: each drop is a sphere cap. R = cap height scaled by the drop radius (so overlapping
 * drops merge into one surface under MAX blending), G = coverage, B = drop size (refraction depth).
 */
const V2_FS_WATER = `#version 300 es
precision highp float;
in vec2 vUV;
in vec2 vAB;
uniform float u_rref; // reference radius (virtual px): R = height * r / rref
out vec4 o;
void main() {
  vec2 q = vUV * 2.0 - 1.0;
  // a little pointier at the top, fuller at the bottom: a drop hanging on glass
  float qy = q.y > 0.0 ? q.y * (1.0 + 0.16 * q.y) : q.y * 0.97;
  float d2 = q.x * q.x + qy * qy;
  if (d2 >= 1.0) discard;
  float d = sqrt(d2);
  float h = sqrt(1.0 - d2);
  float cov = smoothstep(1.0, 0.9, d) * vAB.x;
  o = vec4(h * vAB.y * vAB.x, cov, vAB.y, 1.0);
}`;

const V2_FS_COMPOSE = `#version 300 es
precision highp float;
uniform vec2 u_out;
uniform vec2 u_work;     // water texture size
uniform vec2 u_virt;     // virtual frame size
uniform sampler2D u_water;
uniform sampler2D u_blurA, u_blurB, u_fgA, u_fgB;
uniform float u_blurT, u_fgT;
uniform sampler2D u_full, u_bg;
uniform int u_protect;
uniform float u_rref;    // virtual px
uniform float u_refr;    // refraction strength (1 = default)
uniform float u_mood;    // rainy grade 0..1
out vec4 o;

__PROTECT__

vec3 grade(vec3 c, float lift) {
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(c, vec3(l), 0.32 * u_mood);
  c *= 1.0 + lift;
  return mix(c, vec3(0.83, 0.92, 0.95), 0.16 * u_mood);
}
float heightAt(vec2 uv) { return texture(u_water, uv).r; }

void main() {
  vec2 p = vec2(gl_FragCoord.x, u_out.y - gl_FragCoord.y);
  vec2 uv = vec2(p.x / u_out.x, 1.0 - p.y / u_out.y);
  vec4 w = texture(u_water, uv);
  float alpha = smoothstep(0.42, 0.62, w.g);
  // this drop's own radius (virtual px): the lens only reaches what is directly behind / near it
  float rad = w.b * u_rref;
  // micro droplets (drizzle) on clear glass: softer, so they do not speckle the edges of the text
  float tiny = smoothstep(2.5, 11.0, rad);
  if (u_clear == 1) alpha *= mix(0.55, 1.0, tiny);
  // the finished frame (lyrics, watermark, video) straight behind this pixel
  vec3 direct = texture(u_full, uv).rgb;

  // background: clear glass = the frame as it is; misted = blurred with a touch of rainy grade.
  // A soft shadow falls just under each drop's lower rim (on clear glass only where it lands on detail).
  vec3 bg = u_clear == 1 ? direct : grade(mix(texture(u_blurA, uv).rgb, texture(u_blurB, uv).rgb, u_blurT), 0.06 * u_mood);
  float below = texture(u_water, uv + vec2(-1.5 / u_virt.x, 5.0 / u_virt.y)).g;
  if (below > 0.01) {
    float sv = u_clear == 1 ? lensVis(texture(u_full, uv - vec2(0.0, 6.0 / u_out.y)).rgb, direct) : 1.0;
    bg *= 1.0 - (u_clear == 1 ? 0.34 * u_shadow : 0.22) * smoothstep(0.3, 0.8, below) * (1.0 - alpha) * sv;
  }

  vec3 col = bg;
  if (alpha > 0.001) {
    // surface normal from the height field (one work texel either side)
    vec2 t = 1.0 / u_work;
    float hx = heightAt(uv + vec2(t.x, 0.0)) - heightAt(uv - vec2(t.x, 0.0));
    float hy = heightAt(uv + vec2(0.0, t.y)) - heightAt(uv - vec2(0.0, t.y));
    // dh per virtual px, times the reference radius = slope of the unit sphere cap
    vec2 g = vec2(hx / (2.0 * t.x * u_virt.x), hy / (2.0 * t.y * u_virt.y)) * u_rref;
    vec3 n = normalize(vec3(-g, 1.0));
    // a drop is a tiny wide-angle lens: it shows the scene behind it upside down
    float depth = w.b;
    // misted glass keeps the original wide lens (over a blurred background); clear glass bends by the
    // drop's own size, so a drop shows (flipped) only what sits within about two radii of it
    vec2 off = u_clear == 1
      ? -n.xy * rad * 2.1 * u_refr * u_mag / u_virt
      : -n.xy * (110.0 + 300.0 * depth) * u_refr * u_mag / u_virt;
    // mirrored at the frame edges (clamping would smear the edge row into stripes)
    vec2 ruv = 1.0 - abs(1.0 - abs(uv + off));
    // the lens samples the FINISHED frame (lyrics and watermark included), sharp like a real drop
    vec3 fg = texture(u_full, ruv).rgb;
    if (u_clear == 0) fg = grade(mix(fg, mix(texture(u_fgA, ruv).rgb, texture(u_fgB, ruv).rgb, u_fgT), 0.35), 0.16);
    float vis = lensVis(fg, u_clear == 1 ? direct : bg);
    if (u_clear == 1) vis *= mix(0.45, 1.0, tiny);
    // darker rim (most at the bottom), faint upper-left rim light, bright glint up-left
    float edge = 1.0 - n.z;
    fg *= 1.0 - u_rimD * vis * edge * (0.3 + 0.95 * smoothstep(-0.1, 0.8, -n.y));
    fg += 0.22 * vis * edge * smoothstep(0.2, 0.9, dot(n.xy, normalize(vec2(-0.6, 0.8))));
    vec3 L = normalize(vec3(-0.45, 0.6, 1.0));
    vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
    fg += vec3(1.25 * u_hi) * pow(max(dot(n, H), 0.0), 90.0) * mix(vis, 1.0, 0.25 * u_flat);
    col = mix(bg, fg, alpha);
  }
  float pm = protectMask(uv);
  if (u_protect == 2) pm *= 1.0 - alpha; // misted glass: lyrics sharp between the drops, bent inside them
  col = mix(col, texture(u_full, uv).rgb, pm);
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

/** v1 with lyrics kept sharp: the rained frame (made from the frame without lyrics) + the lyrics. */
const MIX_FS = `#version 300 es
precision highp float;
uniform vec2 u_out;
uniform sampler2D u_full, u_bg, u_rained;
uniform int u_protect;
out vec4 o;
__PROTECT__
void main() {
  vec2 p = vec2(gl_FragCoord.x, u_out.y - gl_FragCoord.y);
  vec2 uv = vec2(p.x / u_out.x, 1.0 - p.y / u_out.y);
  vec3 col = mix(texture(u_rained, uv).rgb, texture(u_full, uv).rgb, protectMask(uv));
  o = vec4(col, 1.0);
}`;

// ---- GL plumbing ---------------------------------------------------------------------------------

interface Prog {
  p: WebGLProgram;
  u: Map<string, WebGLUniformLocation | null>;
}
interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}
interface St {
  canvas: AnyCanvas;
  gl: WebGL2RenderingContext;
  floatWater: boolean;
  quadVao: WebGLVertexArrayObject;
  instVao: WebGLVertexArrayObject;
  instBuf: WebGLBuffer;
  instCap: number;
  progs: Map<string, Prog>;
  full: { tex: WebGLTexture; w: number; h: number };
  bg: { tex: WebGLTexture; w: number; h: number };
  rained: { tex: WebGLTexture; w: number; h: number };
  sprite: WebGLTexture;
  mist: { tex: WebGLTexture; w: number; h: number };
  targets: Map<string, Target>;
  lost: boolean;
}

let st: St | null = null;
let disabled = false;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    if (typeof console !== 'undefined') console.warn('rain shader:', gl.getShaderInfoLog(s));
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function prog(s: St, key: string, vs: string, fs: string): Prog {
  const hit = s.progs.get(key);
  if (hit) return hit;
  const gl = s.gl;
  const v = compile(gl, gl.VERTEX_SHADER, vs);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs.replace('__PROTECT__', PROTECT_GLSL));
  if (!v || !f) throw new Error('rain: shader compile failed');
  const p = gl.createProgram();
  if (!p) throw new Error('rain: no program');
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('rain: link failed ' + gl.getProgramInfoLog(p));
  gl.deleteShader(v);
  gl.deleteShader(f);
  const out: Prog = { p, u: new Map() };
  s.progs.set(key, out);
  return out;
}

function uloc(gl: WebGL2RenderingContext, p: Prog, name: string): WebGLUniformLocation | null {
  let l = p.u.get(name);
  if (l === undefined) {
    l = gl.getUniformLocation(p.p, name);
    p.u.set(name, l);
  }
  return l;
}

function makeTex(gl: WebGL2RenderingContext, filter: number = gl.LINEAR): WebGLTexture {
  const t = gl.createTexture();
  if (!t) throw new Error('rain: no texture');
  gl.activeTexture(gl.TEXTURE15);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  return t;
}

function decodeSprite(): Uint8Array {
  const n = RAINDROP_SPRITE_SIZE * RAINDROP_SPRITE_SIZE;
  const bin = typeof atob === 'function' ? atob(RAINDROP_SPRITE_RGA_BASE64) : Buffer.from(RAINDROP_SPRITE_RGA_BASE64, 'base64').toString('binary');
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    out[i * 4] = bin.charCodeAt(i * 3);
    out[i * 4 + 1] = bin.charCodeAt(i * 3 + 1);
    out[i * 4 + 2] = 0;
    out[i * 4 + 3] = bin.charCodeAt(i * 3 + 2);
  }
  return out;
}

function makeCanvas(): AnyCanvas | null {
  if (typeof document !== 'undefined') return document.createElement('canvas');
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(8, 8);
  return null;
}

function init(): St | null {
  if (disabled) return null;
  if (st && !st.lost && !st.gl.isContextLost()) return st;
  st = null;
  try {
    const canvas = makeCanvas();
    if (!canvas) {
      disabled = true;
      return null;
    }
    const gl = (canvas as HTMLCanvasElement).getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    }) as WebGL2RenderingContext | null;
    if (!gl) {
      disabled = true;
      return null;
    }
    const floatWater = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    const quadVao = gl.createVertexArray()!;
    gl.bindVertexArray(quadVao);
    const qb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, qb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const instVao = gl.createVertexArray()!;
    gl.bindVertexArray(instVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, qb);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const instBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    const instCap = 4096;
    gl.bufferData(gl.ARRAY_BUFFER, instCap * INST_FLOATS * 4, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, INST_FLOATS * 4, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, INST_FLOATS * 4, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);

    const sprite = makeTex(gl);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, RAINDROP_SPRITE_SIZE, RAINDROP_SPRITE_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, decodeSprite());

    const s: St = {
      canvas,
      gl,
      floatWater,
      quadVao,
      instVao,
      instBuf,
      instCap,
      progs: new Map(),
      full: { tex: makeTex(gl), w: 0, h: 0 },
      bg: { tex: makeTex(gl), w: 0, h: 0 },
      rained: { tex: makeTex(gl), w: 0, h: 0 },
      sprite,
      mist: { tex: makeTex(gl), w: 0, h: 0 },
      targets: new Map(),
      lost: false,
    };
    (canvas as HTMLCanvasElement).addEventListener?.(
      'webglcontextlost',
      (e: Event) => {
        e.preventDefault();
        s.lost = true;
        if (st === s) st = null;
      },
      { once: true }
    );
    // compile everything up front: a shader problem shows now, not halfway through an export
    prog(s, 'blur', FX_VS_QUAD, FX_FS_BLUR);
    prog(s, 'sprite', FX_VS_SPRITE, FX_FS_SPRITE);
    prog(s, 'v3', FX_VS_QUAD, FX_FS_COMPOSE);
    prog(s, 'v2water', FX_VS_SPRITE, V2_FS_WATER);
    prog(s, 'v2', FX_VS_QUAD, V2_FS_COMPOSE);
    prog(s, 'mix', FX_VS_QUAD, MIX_FS);
    st = s;
    return s;
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('Raindrops v2 / v3 unavailable, using v1:', e);
    disabled = true;
    return null;
  }
}

/** True when the shared rain WebGL2 renderer works here. */
export function isRainGlAvailable(): boolean {
  return Boolean(init());
}

/** Tests: forget the context (and the "disabled" flag). */
export function _resetRainGl(): void {
  st = null;
  disabled = false;
}

function target(s: St, key: string, w: number, h: number, kind: 'rgba8' | 'water' = 'rgba8'): Target {
  const gl = s.gl;
  let t = s.targets.get(key);
  if (t && t.w === w && t.h === h) return t;
  if (!t) {
    const tex = makeTex(gl);
    const fbo = gl.createFramebuffer()!;
    t = { tex, fbo, w: 0, h: 0 };
    s.targets.set(key, t);
  }
  // a spare unit, so a texture bound for the next draw is never swapped out (feedback loops)
  gl.activeTexture(gl.TEXTURE15);
  gl.bindTexture(gl.TEXTURE_2D, t.tex);
  if (kind === 'water' && s.floatWater) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
  if (kind === 'water' && s.floatWater && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    s.floatWater = false;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }
  t.w = w;
  t.h = h;
  return t;
}

function upload(gl: WebGL2RenderingContext, slot: { tex: WebGLTexture; w: number; h: number }, src: AnyCanvas): void {
  gl.activeTexture(gl.TEXTURE15);
  gl.bindTexture(gl.TEXTURE_2D, slot.tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  if (slot.w !== src.width || slot.h !== src.height) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
    slot.w = src.width;
    slot.h = src.height;
  } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
}

function drawQuad(gl: WebGL2RenderingContext, s: St): void {
  gl.bindVertexArray(s.quadVao);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

function bindTex(gl: WebGL2RenderingContext, p: Prog, name: string, unit: number, tex: WebGLTexture): void {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.uniform1i(uloc(gl, p, name), unit);
}

/** One 4-tap blur pass (raindrop-fx blur.glsl) from `src` (w x h) into `dst`. */
function blurPass(s: St, src: WebGLTexture, sw: number, sh: number, dst: Target): void {
  const gl = s.gl;
  const p = prog(s, 'blur', FX_VS_QUAD, FX_FS_BLUR);
  gl.useProgram(p.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
  gl.viewport(0, 0, dst.w, dst.h);
  bindTex(gl, p, 'uMainTex', 0, src);
  gl.uniform4f(uloc(gl, p, 'uTexSize'), sw, sh, 1 / sw, 1 / sh);
  gl.uniform1f(uloc(gl, p, 'uSampleOffset'), 1);
  drawQuad(gl, s);
}

/** Pyramid of the background at the work size: level 0 = work size, level i = half of i - 1. */
function buildPyramid(s: St, bg: Slot, ww: number, wh: number, maxLevel: number): Target[] {
  const levels: Target[] = [];
  let w = ww;
  let h = wh;
  let src = bg.tex;
  let sw = bg.w;
  let sh = bg.h;
  for (let i = 0; i <= maxLevel; i++) {
    const t = target(s, `lvl${i}`, Math.max(1, w), Math.max(1, h));
    blurPass(s, src, sw, sh, t);
    levels.push(t);
    src = t.tex;
    sw = t.w;
    sh = t.h;
    w = Math.floor(w / 2);
    h = Math.floor(h / 2);
    if (w < 2 || h < 2) break;
  }
  return levels;
}

/** Blur level L at the work size: down to level L, then up again step by step (raindrop-fx). */
function blurChain(s: St, levels: Target[], L: number, made: Map<number, WebGLTexture>): WebGLTexture {
  const l = Math.min(L, levels.length - 1);
  if (l <= 0) return levels[0].tex;
  const hit = made.get(l);
  if (hit) return hit;
  let src = levels[l];
  for (let i = l - 1; i >= 0; i--) {
    const t = target(s, `up${l}_${i}`, levels[i].w, levels[i].h);
    blurPass(s, src.tex, src.w, src.h, t);
    src = t;
  }
  made.set(l, src.tex);
  return src.tex;
}

/** Blur chains made this frame (reused map, cleared per frame). */
const chainMade = new Map<number, WebGLTexture>();

/** Highest pyramid level a blur of `steps` full-resolution steps needs. */
function levelsFor(workScale: number, steps: number): number {
  const off = Math.max(1, -Math.log2(Math.max(1e-3, workScale)));
  return Math.max(0, Math.ceil(steps - off));
}

/**
 * Picks the two textures (and the mix) for a background blur of `steps` full-resolution steps:
 * 0 = the sharp frame, level L of the work-size pyramid = L + log2(1 / workScale) steps.
 */
function blurPick(s: St, bg: Slot, levels: Target[], workScale: number, steps: number, made: Map<number, WebGLTexture>): [WebGLTexture, WebGLTexture, number] {
  const off = Math.max(1, -Math.log2(Math.max(1e-3, workScale))); // full-res steps of the work-size level 0
  if (steps <= 0) return [bg.tex, bg.tex, 0];
  if (steps <= off) return [bg.tex, levels[0].tex, steps / off];
  const x = steps - off;
  const a = Math.min(Math.floor(x), levels.length - 1);
  const b = Math.min(a + 1, levels.length - 1);
  const ta = blurChain(s, levels, a, made);
  const tb = b === a ? ta : blurChain(s, levels, b, made);
  return [ta, tb, b === a ? 0 : Math.min(1, x - a)];
}

function uploadInstances(s: St, list: InstanceList): void {
  const gl = s.gl;
  gl.bindBuffer(gl.ARRAY_BUFFER, s.instBuf);
  if (list.count > s.instCap) {
    while (s.instCap < list.count) s.instCap *= 2;
    gl.bufferData(gl.ARRAY_BUFFER, s.instCap * INST_FLOATS * 4, gl.DYNAMIC_DRAW);
  }
  if (list.count > 0) gl.bufferSubData(gl.ARRAY_BUFFER, 0, list.data, 0, list.count * INST_FLOATS);
}

function drawInstances(s: St, list: InstanceList): void {
  if (list.count === 0) return;
  const gl = s.gl;
  uploadInstances(s, list);
  gl.bindVertexArray(s.instVao);
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, list.count);
}

function finishToCanvas(s: St, W: number, H: number): void {
  const gl = s.gl;
  if (s.canvas.width !== W || s.canvas.height !== H) {
    s.canvas.width = W;
    s.canvas.height = H;
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, W, H);
}

export interface FrameInputs {
  /** The finished frame (lyrics included). */
  full: AnyCanvas;
  /** The same frame drawn without lyrics (null: lyrics are not kept sharp, the frame is the background). */
  bg: AnyCanvas | null;
  width: number;
  height: number;
  /** Virtual frame size the drops are positioned in. */
  vw: number;
  vh: number;
  /** Work (drop texture / blur) size as a fraction of the virtual frame. */
  workScale: number;
  /** Lyric protection when `bg` is given: 'full' = kept out of the rain, 'outside' = only between the drops. */
  protect?: 'full' | 'outside';
  /** Water look (raindrops.ts waterLook). */
  water: WaterUniforms;
}

export interface WaterUniforms {
  clear: boolean;
  magnify: number;
  rimDark: number;
  highlight: number;
  shadow: number;
  flat: number;
}

function setWater(gl: WebGL2RenderingContext, p: Prog, w: WaterUniforms): void {
  gl.uniform1i(uloc(gl, p, 'u_clear'), w.clear ? 1 : 0);
  gl.uniform1f(uloc(gl, p, 'u_mag'), w.magnify);
  gl.uniform1f(uloc(gl, p, 'u_rimD'), w.rimDark);
  gl.uniform1f(uloc(gl, p, 'u_hi'), w.highlight);
  gl.uniform1f(uloc(gl, p, 'u_shadow'), w.shadow);
  gl.uniform1f(uloc(gl, p, 'u_flat'), w.flat);
}

function protectCode(f: FrameInputs): number {
  if (!f.bg) return 0;
  return f.protect === 'outside' ? 2 : 1;
}

type Slot = { tex: WebGLTexture; w: number; h: number };

function startFrame(s: St, f: FrameInputs): { ww: number; wh: number; protect: boolean; bg: Slot } {
  const gl = s.gl;
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  upload(gl, s.full, f.full);
  // without lyric protection the background is the finished frame itself (one upload)
  if (f.bg) upload(gl, s.bg, f.bg);
  const ww = Math.max(8, Math.round(f.vw * f.workScale));
  const wh = Math.max(8, Math.round(f.vh * f.workScale));
  return { ww, wh, protect: Boolean(f.bg), bg: f.bg ? s.bg : s.full };
}

// ---- v3 ------------------------------------------------------------------------------------------

export interface V3Params {
  /** Background blur in full-resolution raindrop-fx steps (original 3). */
  blurSteps: number;
  refractBase: number;
  refractScale: number;
  /** 0..1 mist strength (original mist colour alpha 1). */
  mistAmount: number;
  raindrops: InstanceList;
  droplets: InstanceList;
  /** Mist per wipe-grid cell (0..255), cols x rows, first row = bottom of the frame. */
  mist: Uint8Array;
  mistCols: number;
  mistRows: number;
}

export function renderV3Gl(f: FrameInputs, p: V3Params): AnyCanvas | null {
  const s = init();
  if (!s) return null;
  try {
    const gl = s.gl;
    const { ww, wh, protect, bg } = startFrame(s, f);
    const ws = ww / f.vw;
    // clear glass needs no blur at all
    const levels = f.water.clear ? [] : buildPyramid(s, bg, ww, wh, levelsFor(ws, p.blurSteps + 1));
    const made = chainMade;
    made.clear();
    const [bA, bB, bT] = blurPick(s, bg, levels, ws, p.blurSteps, made);
    const [mA, mB, mT] = p.mistAmount > 0 ? blurPick(s, bg, levels, ws, p.blurSteps + 1, made) : [bA, bB, bT];

    // raindrops / droplets into their textures, with the original "smoother" blend
    const sp = prog(s, 'sprite', FX_VS_SPRITE, FX_FS_SPRITE);
    gl.useProgram(sp.p);
    gl.uniform2f(uloc(gl, sp, 'u_virt'), f.vw, f.vh);
    bindTex(gl, sp, 'uMainTex', 0, s.sprite);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFuncSeparate(gl.ONE_MINUS_DST_COLOR, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const rt = target(s, 'v3drops', ww, wh);
    gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fbo);
    gl.viewport(0, 0, ww, wh);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1i(uloc(gl, sp, 'u_mode'), 0);
    drawInstances(s, p.raindrops);
    const dt = target(s, 'v3droplets', ww, wh);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dt.fbo);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(sp.p);
    gl.uniform1i(uloc(gl, sp, 'u_mode'), 1);
    drawInstances(s, p.droplets);
    gl.disable(gl.BLEND);

    // mist (wipe grid -> R8)
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, s.mist.tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (s.mist.w !== p.mistCols || s.mist.h !== p.mistRows) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, p.mistCols, p.mistRows, 0, gl.RED, gl.UNSIGNED_BYTE, p.mist);
      s.mist.w = p.mistCols;
      s.mist.h = p.mistRows;
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, p.mistCols, p.mistRows, gl.RED, gl.UNSIGNED_BYTE, p.mist);

    finishToCanvas(s, f.width, f.height);
    const cp = prog(s, 'v3', FX_VS_QUAD, FX_FS_COMPOSE);
    gl.useProgram(cp.p);
    gl.uniform2f(uloc(gl, cp, 'u_out'), f.width, f.height);
    bindTex(gl, cp, 'uRaindropTex', 0, rt.tex);
    bindTex(gl, cp, 'uDropletTex', 1, dt.tex);
    bindTex(gl, cp, 'uMistTex', 2, s.mist.tex);
    bindTex(gl, cp, 'u_blurA', 3, bA);
    bindTex(gl, cp, 'u_blurB', 4, bB);
    bindTex(gl, cp, 'u_mistA', 5, mA);
    bindTex(gl, cp, 'u_mistB', 6, mB);
    bindTex(gl, cp, 'u_full', 7, s.full.tex);
    bindTex(gl, cp, 'u_bg', 8, bg.tex);
    gl.uniform1f(uloc(gl, cp, 'u_blurT'), bT);
    gl.uniform1f(uloc(gl, cp, 'u_mistT'), mT);
    gl.uniform1i(uloc(gl, cp, 'u_protect'), protect ? protectCode(f) : 0);
    setWater(gl, cp, f.water);
    // raindrop-fx defaults (src/index.ts)
    gl.uniform2f(uloc(gl, cp, 'uSmoothRaindrop'), 0.96, 0.99);
    gl.uniform2f(uloc(gl, cp, 'uRefractParams'), p.refractBase, p.refractScale);
    gl.uniform2f(uloc(gl, cp, 'u_virt'), f.vw, f.vh);
    gl.uniform4f(uloc(gl, cp, 'uLightPos'), -1, 1, 2, 0);
    gl.uniform4f(uloc(gl, cp, 'uDiffuseColor'), 0.2, 0.2, 0.2, 0.8);
    gl.uniform4f(uloc(gl, cp, 'uSpecularParams'), 0, 0, 0, 256);
    gl.uniform2f(uloc(gl, cp, 'uEraserSmooth'), 0.93, 1.0);
    gl.uniform4f(uloc(gl, cp, 'uMistColor'), 0.01, 0.01, 0.01, 1);
    gl.uniform1f(uloc(gl, cp, 'u_mistAmount'), p.mistAmount);
    drawQuad(gl, s);
    return s.canvas;
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('Raindrops v3 frame failed:', e);
    return null;
  }
}

// ---- v2 ------------------------------------------------------------------------------------------

export interface V2Params {
  blurSteps: number;
  fgSteps: number;
  refraction: number;
  mood: number;
  /** Reference radius (virtual px) the water heights are scaled by. */
  rref: number;
  drops: InstanceList;
}

export function renderV2Gl(f: FrameInputs, p: V2Params): AnyCanvas | null {
  const s = init();
  if (!s) return null;
  try {
    const gl = s.gl;
    const { ww, wh, protect, bg } = startFrame(s, f);
    const ws = ww / f.vw;
    const levels = f.water.clear ? [] : buildPyramid(s, bg, ww, wh, levelsFor(ws, Math.max(p.blurSteps, p.fgSteps)));
    const made = chainMade;
    made.clear();
    const [bA, bB, bT] = blurPick(s, bg, levels, ws, p.blurSteps, made);
    const [fA, fB, fT] = blurPick(s, bg, levels, ws, p.fgSteps, made);

    const wt = target(s, 'v2water', ww, wh, 'water');
    const wp = prog(s, 'v2water', FX_VS_SPRITE, V2_FS_WATER);
    gl.useProgram(wp.p);
    gl.uniform2f(uloc(gl, wp, 'u_virt'), f.vw, f.vh);
    gl.uniform1f(uloc(gl, wp, 'u_rref'), p.rref);
    gl.bindFramebuffer(gl.FRAMEBUFFER, wt.fbo);
    gl.viewport(0, 0, ww, wh);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
    drawInstances(s, p.drops);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);

    finishToCanvas(s, f.width, f.height);
    const cp = prog(s, 'v2', FX_VS_QUAD, V2_FS_COMPOSE);
    gl.useProgram(cp.p);
    gl.uniform2f(uloc(gl, cp, 'u_out'), f.width, f.height);
    gl.uniform2f(uloc(gl, cp, 'u_work'), ww, wh);
    gl.uniform2f(uloc(gl, cp, 'u_virt'), f.vw, f.vh);
    bindTex(gl, cp, 'u_water', 0, wt.tex);
    bindTex(gl, cp, 'u_blurA', 1, bA);
    bindTex(gl, cp, 'u_blurB', 2, bB);
    bindTex(gl, cp, 'u_fgA', 3, fA);
    bindTex(gl, cp, 'u_fgB', 4, fB);
    bindTex(gl, cp, 'u_full', 5, s.full.tex);
    bindTex(gl, cp, 'u_bg', 6, bg.tex);
    gl.uniform1f(uloc(gl, cp, 'u_blurT'), bT);
    gl.uniform1f(uloc(gl, cp, 'u_fgT'), fT);
    gl.uniform1i(uloc(gl, cp, 'u_protect'), protect ? protectCode(f) : 0);
    setWater(gl, cp, f.water);
    gl.uniform1f(uloc(gl, cp, 'u_rref'), p.rref);
    gl.uniform1f(uloc(gl, cp, 'u_refr'), p.refraction);
    gl.uniform1f(uloc(gl, cp, 'u_mood'), p.mood);
    drawQuad(gl, s);
    return s.canvas;
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('Raindrops v2 frame failed:', e);
    return null;
  }
}

// ---- v1 with lyrics kept sharp ---------------------------------------------------------------------

/** Puts the lyrics of `full` back over `rained` (v1 run on the frame without lyrics). */
export function protectMixGl(full: AnyCanvas, bg: AnyCanvas, rained: AnyCanvas, W: number, H: number): AnyCanvas | null {
  const s = init();
  if (!s) return null;
  try {
    const gl = s.gl;
    gl.disable(gl.BLEND);
    upload(gl, s.full, full);
    upload(gl, s.bg, bg);
    upload(gl, s.rained, rained);
    finishToCanvas(s, W, H);
    const p = prog(s, 'mix', FX_VS_QUAD, MIX_FS);
    gl.useProgram(p.p);
    gl.uniform2f(uloc(gl, p, 'u_out'), W, H);
    bindTex(gl, p, 'u_full', 0, s.full.tex);
    bindTex(gl, p, 'u_bg', 1, s.bg.tex);
    bindTex(gl, p, 'u_rained', 2, s.rained.tex);
    gl.uniform1i(uloc(gl, p, 'u_protect'), 1);
    drawQuad(gl, s);
    return s.canvas;
  } catch {
    return null;
  }
}
