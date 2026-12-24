/**
 * WebGL2 renderer for Raindrops v1 ("Raindrops on glass"; see raindrops.ts for the credits and the shared maths;
 * the GLSL below mirrors raindropField / lightning / wipeFactor there line for line).
 *
 * Pass 1 (field): lens height + trail of every drop at full or half resolution into an RGBA8
 *   target (height split over two channels for 16-bit precision).
 * Pass 2 (composite, full resolution): normals from the field's central differences, refraction,
 *   mip-mapped blur of the frame (sharp through drops, blurred on the glass, clearer trails), fog
 *   tint, rim light, specular, lightning, auto-wipe.
 *
 * Returns null when WebGL2 is unavailable (the caller then uses the Canvas 2D renderer).
 */
import type { RainFrame } from './raindrops';
import { compositeUniforms, fieldScale } from './raindrops';

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

const VS = `#version 300 es
layout(location = 0) in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

const COMMON = `#version 300 es
precision highp float;
precision highp int;
float sstep(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float saw(float b, float t) { return sstep(0.0, b, t) * sstep(1.0, b, t); }
float h1(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
vec3 h3(float p) {
  float x = fract(p * 0.1031); float y = fract(p * 0.103); float z = fract(p * 0.0973);
  float d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  x += d; y += d; z += d;
  return fract(vec3((x + y) * z, (x + z) * y, (y + z) * x));
}
`;

const FS_FIELD = `${COMMON}
uniform vec2 u_out;      // output size (px)
uniform vec2 u_field;    // field size (px)
uniform float u_uv;      // uv per output px
uniform float u_t, u_stick, u_seed, u_l0, u_l1, u_l2;
out vec4 o;

vec2 dropLayer(vec2 uv, float t, float seed) {
  float x = uv.x;
  float y = uv.y - t * 0.75;
  float col = floor(x * 12.0);
  y += h1(col * 3.17 + seed * 1.31 + 7.0);
  float row = floor(y * 2.0);
  float rowM = row - 97.0 * floor(row / 97.0);
  vec3 n = h3(col * 3.71 + rowM * 17.3 + seed * 0.37 + 11.0);
  float stx = x * 12.0 - col - 0.5;
  float sty = y * 2.0 - row;
  float x0 = n.x - 0.5;
  float wy = uv.y * 20.0;
  float wig = sin(wy + sin(wy));
  float dx = (x0 + wig * (0.5 - abs(x0)) * (n.z - 0.5)) * 0.7;
  float dy;
  if (n.y < u_stick) {
    float b = 0.6 + 0.25 * fract(n.z * 7.3);
    dy = 0.5 - (saw(b, fract(t + n.z)) - 0.5) * 0.9;
  } else dy = 0.5 + (n.z - 0.5) * 0.3;
  float ex = stx - dx;
  float ey = (sty - dy) * 6.0;
  float drop = sstep(0.4, 0.0, sqrt(ex * ex + ey * ey));
  float r = sqrt(sstep(0.0, dy, sty));
  float front = sstep(0.02, -0.02, sty - dy);
  float cd = abs(ex);
  float trail = sstep(0.23 * r + 1e-4, 0.15 * r * r, cd) * front * r * r;
  float ry = uv.y * 10.0;
  float rowD = floor(ry);
  float present = h1(rowD * 1.71 + col * 3.13 + seed * 0.53 + 3.0) > 0.35 ? 1.0 : 0.0;
  float fy = (ry - rowD - 0.5) * 1.2;
  float droplet = sstep(0.3, 0.0, sqrt(ex * ex + fy * fy)) * present * r * front;
  return vec2(drop + droplet, trail);
}

float staticDrops(vec2 uv, float t, float seed) {
  vec2 s = uv * 40.0;
  vec2 id = floor(s);
  vec3 n = h3(id.x * 7.37 + id.y * 41.13 + seed * 0.29 + 101.0);
  vec2 p = s - id - 0.5 - (n.xy - 0.5) * 0.7;
  float fade = saw(0.025, fract(t + n.z));
  return sstep(0.3, 0.0, length(p)) * fract(n.z * 10.0) * fade;
}

void main() {
  // y down, like the 2D canvas
  vec2 fp = vec2(gl_FragCoord.x, u_field.y - gl_FragCoord.y);
  vec2 px = fp / u_field * u_out;
  vec2 uv = (px - 0.5 * u_out) * u_uv;
  float s = u_l0 > 0.0 ? staticDrops(uv, u_t, u_seed) * u_l0 : 0.0;
  vec2 m1 = u_l1 > 0.0 ? dropLayer(uv, u_t, u_seed) * u_l1 : vec2(0.0);
  vec2 m2 = u_l2 > 0.0 ? dropLayer(uv * 1.85, u_t, u_seed + 5.0) * u_l2 : vec2(0.0);
  float c = sstep(0.3, 1.0, s + m1.x + m2.x);
  float tr = max(m1.y, m2.y);
  float hi = floor(c * 255.0) / 255.0;
  o = vec4(hi, clamp(tr, 0.0, 1.0), fract(c * 255.0), 1.0);
}`;

const FS_COMP = `${COMMON}
uniform sampler2D u_src;   // the frame (mip-mapped, flipped: v = 1 - y / H)
uniform sampler2D u_fieldTex;
uniform vec2 u_out, u_field;
uniform float u_pxPerUv, u_refr, u_rim, u_spec, u_clarity, u_fog, u_lodLo, u_lodHi, u_flash, u_time;
uniform vec3 u_tint;
uniform int u_wipe;
uniform float u_wipeEvery, u_wipeFade;
uniform float u_lensMax;
uniform float u_mag, u_rimD, u_hi, u_shadow, u_flat; // water look (raindrops.ts waterLook)
out vec4 o;

// How much a drop shows here: u_flat over a flat colour (nothing to bend), 1 where it bends detail.
float lensVis(vec3 bent, vec3 direct) {
  vec3 d = abs(bent - direct);
  return mix(u_flat, 1.0, sstep(0.025, 0.16, max(d.r, max(d.g, d.b))));
}

float fieldC(vec2 px) {
  vec4 f = texture(u_fieldTex, vec2(px.x / u_out.x, 1.0 - px.y / u_out.y));
  return f.r + f.b / 255.0;
}

vec3 blurAt(vec2 px, float lod) {
  vec2 uv = vec2(px.x / u_out.x, 1.0 - px.y / u_out.y);
  if (lod < 0.05) return textureLod(u_src, uv, 0.0).rgb;
  vec2 d = exp2(lod) * 0.5 / u_out;
  return 0.25 * (textureLod(u_src, uv + vec2(d.x, d.y), lod).rgb + textureLod(u_src, uv + vec2(-d.x, d.y), lod).rgb +
                 textureLod(u_src, uv + vec2(d.x, -d.y), lod).rgb + textureLod(u_src, uv + vec2(-d.x, -d.y), lod).rgb);
}

float wipeFactor(vec2 p) {
  float sweep = min(1.2, u_wipeEvery * 0.5);
  float ang = atan(p.x - u_out.x * 0.5, u_out.y * 1.05 - p.y);
  float a = ang / 1.4;
  if (a < -1.0 || a > 1.0) return 1.0;
  float k = floor((u_time - sweep * (a + 1.0) * 0.5) / u_wipeEvery);
  if (k < 1.0) return 1.0;
  float pass = k * u_wipeEvery + sweep * (a + 1.0) * 0.5;
  return sstep(0.0, u_wipeFade, u_time - pass);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, u_out.y - gl_FragCoord.y);
  vec4 f = texture(u_fieldTex, vec2(p.x / u_out.x, 1.0 - p.y / u_out.y));
  float c = f.r + f.b / 255.0;
  float tr = f.g;
  vec2 step = u_out / u_field; // one field cell in output px
  vec2 g = vec2(fieldC(p + vec2(step.x, 0.0)) - fieldC(p - vec2(step.x, 0.0)),
                fieldC(p + vec2(0.0, step.y)) - fieldC(p - vec2(0.0, step.y))) / (2.0 * step);
  float w = 1.0;
  if (u_wipe == 1) { w = wipeFactor(p); c *= w; tr *= w; g *= w; }
  float focus = u_lodHi * (1.0 - tr * u_clarity);
  focus = focus + (u_lodLo - focus) * sstep(0.1, 0.2, c);
  focus = u_lodLo + (focus - u_lodLo) * w;
  float span = u_lodHi - u_lodLo;
  float k = span > 0.05 ? clamp((focus - u_lodLo) / span, 0.0, 1.0) : 0.0;
  // a drop bends by its own size (raindrops.ts lensMax): never further than about one drop radius
  vec2 off = g * u_refr * u_mag;
  float ml = u_lensMax * (0.25 + 0.75 * c);
  float ol = length(off);
  if (ol > ml) off *= ml / ol;
  vec2 q = clamp(p + off, vec2(0.5), u_out - 0.5);
  vec3 col = blurAt(q, focus);
  vec3 direct = blurAt(p, focus);
  float vis = lensVis(col, direct);
  // soft shadow just under / right of a drop (light from the upper left), only where it lands on detail
  if (u_shadow > 0.0 && c < 0.25) {
    vec2 so = vec2(0.35, 1.0) * max(step.x, step.y) * 2.5;
    float above = sstep(0.12, 0.6, fieldC(p - so));
    if (above > 0.0) {
      vec3 near = blurAt(clamp(p + vec2(0.0, 6.0), vec2(0.5), u_out - 0.5), focus);
      vec3 dd = abs(near - direct);
      float sv = mix(u_flat, 1.0, sstep(0.025, 0.16, max(dd.r, max(dd.g, dd.b))));
      col *= 1.0 - u_shadow * 0.32 * above * (1.0 - sstep(0.05, 0.25, c)) * sv * w;
    }
  }
  if (u_fog > 0.0) col += (u_tint - col) * (u_fog * k * 0.42);
  vec2 gu = g * u_pxPerUv;
  float gl = length(gu);
  if (gl > 1e-4) {
    float edge = min(1.0, gl * 0.02);
    vec2 dn = -gu / gl;
    float lit = dot(dn, vec2(-0.7071));
    if (u_rim > 0.0) {
      float add = u_rim * edge * max(0.0, lit) * 0.35 * vis;
      float shade = 1.0 - u_rim * edge * max(0.0, -lit) * 0.25 * vis;
      col = (col + add) * shade;
    }
    // dark rim all round the drop's edge (light bent away at the steep edge)
    if (u_rimD > 0.0) col *= 1.0 - u_rimD * 0.6 * edge * edge * vis;
    if (u_spec > 0.0) {
      vec3 N = normalize(vec3(-gu * 0.03, 1.0));
      vec3 H = normalize(normalize(vec3(-0.42, -0.52, 1.0)) + vec3(0.0, 0.0, 1.0));
      col += u_spec * u_hi * pow(max(0.0, dot(N, H)), 80.0) * sstep(0.05, 0.35, c) * 1.6 * mix(vis, 1.0, 0.25 * u_flat);
    }
  }
  if (u_flash > 0.0) col = col * (1.0 + u_flash * 1.6) * vec3(1.0 - u_flash * 0.08, 1.0 - u_flash * 0.03, 1.0 + u_flash * 0.12);
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

interface Prog {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}
interface GlState {
  canvas: AnyCanvas;
  gl: WebGL2RenderingContext;
  vao: WebGLVertexArrayObject;
  srcTex: WebGLTexture;
  fieldTex: WebGLTexture;
  fieldFbo: WebGLFramebuffer;
  field: Prog;
  comp: Prog;
  srcSize: [number, number];
  fieldSize: [number, number];
  lost: boolean;
}

let state: GlState | null = null;
let disabled = false;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    if (typeof console !== 'undefined') console.warn('raindrops shader:', gl.getShaderInfoLog(s));
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function program(gl: WebGL2RenderingContext, fs: string, names: string[]): Prog | null {
  const v = compile(gl, gl.VERTEX_SHADER, VS);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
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
  if (disabled) return null;
  if (state && !state.lost && !state.gl.isContextLost()) return state;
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
    const field = program(gl, FS_FIELD, ['u_out', 'u_field', 'u_uv', 'u_t', 'u_stick', 'u_seed', 'u_l0', 'u_l1', 'u_l2']);
    const comp = program(gl, FS_COMP, [
      'u_src', 'u_fieldTex', 'u_out', 'u_field', 'u_pxPerUv', 'u_refr', 'u_rim', 'u_spec', 'u_clarity', 'u_fog',
      'u_lodLo', 'u_lodHi', 'u_flash', 'u_time', 'u_tint', 'u_wipe', 'u_wipeEvery', 'u_wipeFade',
      'u_mag', 'u_rimD', 'u_hi', 'u_shadow', 'u_flat', 'u_lensMax',
    ]);
    const vao = gl.createVertexArray();
    const buf = gl.createBuffer();
    const srcTex = gl.createTexture();
    const fieldTex = gl.createTexture();
    const fieldFbo = gl.createFramebuffer();
    if (!field || !comp || !vao || !buf || !srcTex || !fieldTex || !fieldFbo) {
      disabled = true;
      return null;
    }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, srcTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, fieldTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const st: GlState = { canvas, gl, vao, srcTex, fieldTex, fieldFbo, field, comp, srcSize: [0, 0], fieldSize: [0, 0], lost: false };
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

/** True when the WebGL2 renderer is available. */
export function isRaindropsGpuAvailable(): boolean {
  return Boolean(getGl());
}

/** Draws the rain over `src` into the GL canvas and returns it (null: use the CPU renderer). */
export function renderRaindropsGl(src: AnyCanvas, f: RainFrame): AnyCanvas | null {
  const st = getGl();
  if (!st) return null;
  try {
    const { gl, canvas } = st;
    const W = f.width;
    const H = f.height;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    gl.bindVertexArray(st.vao);
    gl.disable(gl.BLEND);

    // the frame, with mips for the glass blur
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, st.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (st.srcSize[0] !== W || st.srcSize[1] !== H) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
      st.srcSize = [W, H];
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
    gl.generateMipmap(gl.TEXTURE_2D);

    // pass 1: field
    const fs = fieldScale(f.s.quality, W, H, true);
    const fw = Math.max(8, Math.round(W * fs));
    const fh = Math.max(8, Math.round(H * fs));
    gl.bindTexture(gl.TEXTURE_2D, st.fieldTex);
    if (st.fieldSize[0] !== fw || st.fieldSize[1] !== fh) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, fw, fh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      st.fieldSize = [fw, fh];
      gl.bindFramebuffer(gl.FRAMEBUFFER, st.fieldFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, st.fieldTex, 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, st.fieldFbo);
    gl.viewport(0, 0, fw, fh);
    const fp = st.field;
    gl.useProgram(fp.p);
    gl.uniform2f(fp.u.u_out, W, H);
    gl.uniform2f(fp.u.u_field, fw, fh);
    gl.uniform1f(fp.u.u_uv, f.uvPerPx);
    gl.uniform1f(fp.u.u_t, f.fp.t);
    gl.uniform1f(fp.u.u_stick, f.fp.stickP);
    gl.uniform1f(fp.u.u_seed, f.fp.seed);
    gl.uniform1f(fp.u.u_l0, f.fp.l0);
    gl.uniform1f(fp.u.u_l1, f.fp.l1);
    gl.uniform1f(fp.u.u_l2, f.fp.l2);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // pass 2: composite to the canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    const cp = st.comp;
    const cu = compositeUniforms(f);
    gl.useProgram(cp.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, st.srcTex);
    gl.uniform1i(cp.u.u_src, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, st.fieldTex);
    gl.uniform1i(cp.u.u_fieldTex, 1);
    gl.uniform2f(cp.u.u_out, W, H);
    gl.uniform2f(cp.u.u_field, fw, fh);
    gl.uniform1f(cp.u.u_pxPerUv, f.pxPerUv);
    gl.uniform1f(cp.u.u_refr, cu.refr);
    gl.uniform1f(cp.u.u_rim, cu.rim);
    gl.uniform1f(cp.u.u_spec, cu.spec);
    gl.uniform1f(cp.u.u_clarity, cu.clarity);
    gl.uniform1f(cp.u.u_fog, cu.fog);
    gl.uniform1f(cp.u.u_lodLo, f.lodLo);
    gl.uniform1f(cp.u.u_lodHi, f.lodHi);
    gl.uniform1f(cp.u.u_flash, f.flash);
    gl.uniform1f(cp.u.u_time, f.timeSec);
    gl.uniform3f(cp.u.u_tint, f.tint[0], f.tint[1], f.tint[2]);
    gl.uniform1i(cp.u.u_wipe, f.s.autoWipe ? 1 : 0);
    gl.uniform1f(cp.u.u_wipeEvery, f.s.wipeEvery);
    gl.uniform1f(cp.u.u_wipeFade, f.s.wipeFade);
    gl.uniform1f(cp.u.u_mag, cu.magnify);
    gl.uniform1f(cp.u.u_lensMax, cu.lensMax);
    gl.uniform1f(cp.u.u_rimD, cu.rimDark);
    gl.uniform1f(cp.u.u_hi, cu.highlight);
    gl.uniform1f(cp.u.u_shadow, cu.shadow);
    gl.uniform1f(cp.u.u_flat, cu.flat);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.activeTexture(gl.TEXTURE0);
    return canvas;
  } catch {
    return null;
  }
}
