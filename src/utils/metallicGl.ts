/**
 * Metallic paint on WebGL2 (ourplaylist v2, 2026-12-27): the MetallicPaint component's fragment
 * shader, copied unchanged (METAL_FS), on its own offscreen raw WebGL2 canvas (no library). The source's
 * vertex shader fits the image into its own canvas (scale / rotation / aspect); here the image is the
 * picked element's box on the video frame, so a small vertex shader places one quad per element
 * (turned by `rotation` about its centre) with v_imageUV 0..1 from its top-left, as the source's
 * v_imageUV runs. Each packed image (metallicPaint.ts prepareMetal) is a mipmapped RGBA8 texture
 * cached per image. Returns false when WebGL2 is unavailable (the caller then uses the Canvas 2D
 * stand-in, metalPixels2d).
 */
import type { MetalImage, MetalUniforms } from './metallicPaint';

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
type Dst = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const VS = `#version 300 es
layout(location = 0) in vec2 a_position;
layout(location = 1) in vec2 a_uv;
out vec2 v_imageUV;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  v_imageUV = a_uv;
}`;

/** The source FRAGMENT, verbatim. */
export const METAL_FS = `#version 300 es
precision highp float;

uniform sampler2D u_image;
uniform vec2 u_resolution;
uniform float u_time;
uniform vec4 u_colorBack;
uniform vec4 u_colorTint;
uniform float u_softness;
uniform float u_repetition;
uniform float u_shiftRed;
uniform float u_shiftBlue;
uniform float u_distortion;
uniform float u_contour;
uniform float u_angle;
uniform vec2 u_tilt;
uniform float u_reveal;
uniform float u_light;

in vec2 v_imageUV;

out vec4 fragColor;

#define PI 3.14159265358979323846

vec2 rotate(vec2 uv, float th) {
  return mat2(cos(th), sin(th), -sin(th), cos(th)) * uv;
}

vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float getColorChanges(float c1, float c2, float stripe, vec3 w, float blur, float bump, float tint) {
  float ch = mix(c2, c1, smoothstep(0.0, 2.0 * blur, stripe));
  float border = w[0];
  ch = mix(ch, c2, smoothstep(border, border + 2.0 * blur, stripe));
  bump = smoothstep(0.2, 0.8, bump);
  border = w[0] + 0.4 * (1.0 - bump) * w[1];
  ch = mix(ch, c1, smoothstep(border, border + 2.0 * blur, stripe));
  border = w[0] + 0.5 * (1.0 - bump) * w[1];
  ch = mix(ch, c2, smoothstep(border, border + 2.0 * blur, stripe));
  border = w[0] + w[1];
  ch = mix(ch, c1, smoothstep(border, border + 2.0 * blur, stripe));
  float gradientT = (stripe - w[0] - w[1]) / w[2];
  float gradient = mix(c1, c2, smoothstep(0.0, 1.0, gradientT));
  ch = mix(ch, gradient, smoothstep(border, border + 0.5 * blur, stripe));
  ch = mix(ch, 1.0 - min(1.0, (1.0 - ch) / max(tint, 0.0001)), u_colorTint.a);
  return ch;
}

float getImgFrame(vec2 uv, float th) {
  float frame = 1.0;
  frame *= smoothstep(0.0, th, uv.y);
  frame *= 1.0 - smoothstep(1.0 - th, 1.0, uv.y);
  frame *= smoothstep(0.0, th, uv.x);
  frame *= 1.0 - smoothstep(1.0 - th, 1.0, uv.x);
  return frame;
}

float blurEdge3x3(sampler2D tex, vec2 uv, vec2 dudx, vec2 dudy, float radius, float centerSample) {
  vec2 texel = 1.0 / vec2(textureSize(tex, 0));
  vec2 r = radius * texel;
  float sum = 4.0 * centerSample;
  sum += 2.0 * textureGrad(tex, uv + vec2(0.0, -r.y), dudx, dudy).r;
  sum += 2.0 * textureGrad(tex, uv + vec2(0.0, r.y), dudx, dudy).r;
  sum += 2.0 * textureGrad(tex, uv + vec2(-r.x, 0.0), dudx, dudy).r;
  sum += 2.0 * textureGrad(tex, uv + vec2(r.x, 0.0), dudx, dudy).r;
  sum += textureGrad(tex, uv + vec2(-r.x, -r.y), dudx, dudy).r;
  sum += textureGrad(tex, uv + vec2(r.x, -r.y), dudx, dudy).r;
  sum += textureGrad(tex, uv + vec2(-r.x, r.y), dudx, dudy).r;
  sum += textureGrad(tex, uv + vec2(r.x, r.y), dudx, dudy).r;
  return sum / 16.0;
}

void main() {
  const float firstFrameOffset = 2.8;
  float t = 0.3 * (u_time + firstFrameOffset);

  vec2 uv = v_imageUV;
  vec2 dudx = dFdx(v_imageUV);
  vec2 dudy = dFdy(v_imageUV);
  vec4 img = textureGrad(u_image, uv, dudx, dudy);

  float cycleWidth = u_repetition;

  vec2 rotatedUV = uv - vec2(0.5);
  float angle = (-u_angle + 70.0) * PI / 180.0;
  float cosA = cos(angle);
  float sinA = sin(angle);
  rotatedUV = vec2(rotatedUV.x * cosA - rotatedUV.y * sinA, rotatedUV.x * sinA + rotatedUV.y * cosA) + vec2(0.5);

  float edge = blurEdge3x3(u_image, uv, dudx, dudy, 6.0, img.r);
  edge = pow(edge, 1.6);
  edge *= smoothstep(0.0, 0.4, u_contour);

  float opacity = img.g * getImgFrame(v_imageUV, 0.0);
  float depth = img.r;

  float diagBLtoTR = rotatedUV.x - rotatedUV.y;
  float diagTLtoBR = rotatedUV.x + rotatedUV.y;

  vec3 color1 = mix(vec3(0.98, 0.98, 1.0), vec3(0.9, 0.9, 0.93), u_light);
  vec3 color2 = vec3(0.1, 0.1, 0.1 + 0.1 * smoothstep(0.7, 1.3, diagTLtoBR));

  vec2 gradUV = uv - 0.5 - u_tilt * vec2(0.18, -0.12);
  float dist = length(gradUV + vec2(0.0, 0.2 * diagBLtoTR));
  gradUV = rotate(gradUV, (0.25 - 0.2 * diagBLtoTR) * PI);
  float direction = gradUV.x;

  float bump = pow(1.8 * dist, 1.2);
  bump = 1.0 - bump;
  bump *= pow(uv.y, 0.3);

  float thinStrip1 = 0.12 / cycleWidth * (1.0 - 0.4 * bump);
  float thinStrip2 = 0.07 / cycleWidth * (1.0 + 0.4 * bump);
  float wideStrip = 1.0 - thinStrip1 - thinStrip2;

  float noise = snoise(uv - t);
  edge += (1.0 - edge) * u_distortion * noise;

  direction += diagBLtoTR;
  direction -= 2.0 * noise * diagBLtoTR * (smoothstep(0.0, 1.0, edge) * (1.0 - smoothstep(0.0, 1.0, edge)));
  direction *= mix(1.0, 1.0 - edge, smoothstep(0.5, 1.0, u_contour));
  direction -= 1.7 * edge * smoothstep(0.5, 1.0, u_contour);
  direction += 0.2 * pow(u_contour, 4.0) * (1.0 - smoothstep(0.0, 1.0, edge));

  bump *= clamp(pow(uv.y, 0.1), 0.3, 1.0);
  direction *= 0.1 + (1.1 - edge) * bump;
  direction *= 0.4 + 0.6 * (1.0 - smoothstep(0.5, 1.0, edge));
  direction += 0.18 * (smoothstep(0.1, 0.2, uv.y) * (1.0 - smoothstep(0.2, 0.4, uv.y)));
  direction += 0.03 * (smoothstep(0.1, 0.2, 1.0 - uv.y) * (1.0 - smoothstep(0.2, 0.4, 1.0 - uv.y)));
  direction *= 0.5 + 0.5 * pow(uv.y, 2.0);
  direction *= cycleWidth;
  direction -= t + dot(u_tilt, vec2(0.35, 0.2));

  float colorDispersion = clamp(1.0 - bump, 0.0, 1.0);
  float dispersionRed = colorDispersion;
  dispersionRed += 0.03 * bump * noise;
  dispersionRed += 5.0 * (smoothstep(-0.1, 0.2, uv.y) * (1.0 - smoothstep(0.1, 0.5, uv.y))) * (smoothstep(0.4, 0.6, bump) * (1.0 - smoothstep(0.4, 1.0, bump)));
  dispersionRed -= diagBLtoTR;

  float dispersionBlue = colorDispersion * 1.3;
  dispersionBlue += (smoothstep(0.0, 0.4, uv.y) * (1.0 - smoothstep(0.1, 0.8, uv.y))) * (smoothstep(0.4, 0.6, bump) * (1.0 - smoothstep(0.4, 0.8, bump)));
  dispersionBlue -= 0.2 * edge;

  dispersionRed *= u_shiftRed / 20.0;
  dispersionBlue *= u_shiftBlue / 20.0;

  float softness = 0.05 * u_softness;
  float blur = softness + 0.5 * smoothstep(1.0, 10.0, u_repetition) * smoothstep(0.0, 1.0, edge);
  float smallCanvas = 1.0 - smoothstep(100.0, 500.0, min(u_resolution.x, u_resolution.y));
  blur += smallCanvas * smoothstep(0.0, 1.0, edge);
  float rExtraBlur = softness * (0.05 + 0.1 * (u_shiftRed / 20.0) * bump);
  float gExtraBlur = softness * 0.05 / max(0.001, abs(1.0 - diagBLtoTR));

  vec3 w = vec3(thinStrip1 * cycleWidth, thinStrip2 * cycleWidth, wideStrip);
  w[1] -= 0.02 * smoothstep(0.0, 1.0, edge + bump);
  float stripeR = fract(direction + dispersionRed);
  float r = getColorChanges(color1.r, color2.r, stripeR, w, blur + fwidth(stripeR) + rExtraBlur, bump, u_colorTint.r);
  float stripeG = fract(direction);
  float g = getColorChanges(color1.g, color2.g, stripeG, w, blur + fwidth(stripeG) + gExtraBlur, bump, u_colorTint.g);
  float stripeB = fract(direction - dispersionBlue);
  float b = getColorChanges(color1.b, color2.b, stripeB, w, blur + fwidth(stripeB), bump, u_colorTint.b);

  vec3 sheen = mix(vec3(1.0), u_colorTint.rgb, 0.45 * u_colorTint.a);
  r *= sheen.r;
  g *= sheen.g;
  b *= sheen.b;

  float rim = smoothstep(0.78, 1.0, depth) * u_light;
  r *= 1.0 - rim * 0.62;
  g *= 1.0 - rim * 0.62;
  b *= 1.0 - rim * 0.58;

  float pour = u_reveal * 1.25 - 0.1;
  opacity *= smoothstep(1.0 - pour, 1.15 - pour, depth) * smoothstep(0.0, 0.25, u_reveal);

  vec3 color = vec3(r, g, b) * opacity;
  vec3 back = u_colorBack.rgb * u_colorBack.a;
  color += back * (1.0 - opacity);
  opacity += u_colorBack.a * (1.0 - opacity);
  color += 1.0 / 256.0 * (fract(sin(dot(0.014 * gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453123) - 0.5);
  fragColor = vec4(color, opacity);
}`;

const UNIFORMS = ['u_image', 'u_resolution', 'u_time', 'u_colorBack', 'u_colorTint', 'u_softness', 'u_repetition', 'u_shiftRed', 'u_shiftBlue', 'u_distortion', 'u_contour', 'u_angle', 'u_tilt', 'u_reveal', 'u_light'] as const;
type U = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

interface GlState {
  canvas: AnyCanvas;
  gl: WebGL2RenderingContext;
  prog: WebGLProgram;
  u: U;
  vao: WebGLVertexArrayObject;
  buf: WebGLBuffer;
  tex: Map<MetalImage, WebGLTexture>;
}

let state: GlState | null = null;
let disabled = false;

/** Tests: force the Canvas 2D path. */
export function setMetalGlDisabled(v: boolean): void {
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
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, METAL_FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
    const u = {} as U;
    for (const n of UNIFORMS) u[n] = gl.getUniformLocation(prog, n);
    const vao = gl.createVertexArray()!;
    const buf = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(16), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    const st: GlState = { canvas, gl, prog, u, vao, buf, tex: new Map() };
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

const MAX_TEX = 24;

function texFor(st: GlState, img: MetalImage): WebGLTexture {
  const { gl } = st;
  const hit = st.tex.get(img);
  if (hit) {
    st.tex.delete(img);
    st.tex.set(img, hit);
    return hit;
  }
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, img.w, img.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, img.data);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  st.tex.set(img, t);
  while (st.tex.size > MAX_TEX) {
    const [k, v] = st.tex.entries().next().value as [MetalImage, WebGLTexture];
    gl.deleteTexture(v);
    st.tex.delete(k);
  }
  return t;
}

/** One element's metal pass: its packed image over its box (frame px), turned by `rotation` degrees. */
export interface MetalPass {
  img: MetalImage;
  box: { x: number; y: number; w: number; h: number };
  rotation: number;
  uniforms: MetalUniforms;
}

/** The four corners of a pass's quad (frame px), in strip order TL, TR, BL, BR. */
export function metalQuad(p: Pick<MetalPass, 'box' | 'rotation'>): Array<[number, number]> {
  const { x, y, w, h } = p.box;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const r = (p.rotation * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [-w / 2, h / 2],
    [w / 2, h / 2],
  ].map(([dx, dy]) => [cx + dx * c - dy * s, cy + dx * s + dy * c] as [number, number]);
}

/** Draws the metal passes onto `dst` (frame px), q = render scale (canvas px per frame px). False without WebGL2. */
export function renderMetalGl(dst: Dst, W: number, H: number, q: number, passes: MetalPass[]): boolean {
  const st = getGl();
  if (!st) return false;
  if (!passes.length) return true;
  try {
    const { gl, canvas, u } = st;
    const cw = Math.max(1, Math.round(W * q));
    const ch = Math.max(1, Math.round(H * q));
    if (canvas.width < cw || canvas.height < ch) {
      canvas.width = Math.max(canvas.width, cw);
      canvas.height = Math.max(canvas.height, ch);
    }
    const quads = passes.map(metalQuad);
    let x0 = W;
    let y0 = H;
    let x1 = 0;
    let y1 = 0;
    for (const qd of quads)
      for (const [x, y] of qd) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    const ux0 = Math.max(0, Math.floor(x0 * q) - 1);
    const uy0 = Math.max(0, Math.floor(y0 * q) - 1);
    const ux1 = Math.min(cw, Math.ceil(x1 * q) + 1);
    const uy1 = Math.min(ch, Math.ceil(y1 * q) + 1);
    if (ux1 <= ux0 || uy1 <= uy0) return true;
    // the GL canvas may be bigger than cw x ch: draw into its bottom-left cw x ch corner
    gl.viewport(0, 0, cw, ch);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(ux0, ch - uy1, ux1 - ux0, uy1 - uy0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(st.prog);
    gl.bindVertexArray(st.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, st.buf);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1i(u.u_image, 0);
    gl.activeTexture(gl.TEXTURE0);
    const uvs = [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ];
    passes.forEach((p, i) => {
      const data = new Float32Array(16);
      quads[i].forEach(([x, y], k) => {
        data[k * 4] = ((x * q) / cw) * 2 - 1;
        data[k * 4 + 1] = 1 - ((y * q) / ch) * 2;
        data[k * 4 + 2] = uvs[k][0];
        data[k * 4 + 3] = uvs[k][1];
      });
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      gl.bindTexture(gl.TEXTURE_2D, texFor(st, p.img));
      const U = p.uniforms;
      gl.uniform2f(u.u_resolution, U.resolution[0], U.resolution[1]);
      gl.uniform1f(u.u_time, U.time);
      gl.uniform4f(u.u_colorBack, U.colorBack[0], U.colorBack[1], U.colorBack[2], U.colorBack[3]);
      gl.uniform4f(u.u_colorTint, U.colorTint[0], U.colorTint[1], U.colorTint[2], U.colorTint[3]);
      gl.uniform1f(u.u_softness, U.softness);
      gl.uniform1f(u.u_repetition, U.repetition);
      gl.uniform1f(u.u_shiftRed, U.shiftRed);
      gl.uniform1f(u.u_shiftBlue, U.shiftBlue);
      gl.uniform1f(u.u_distortion, U.distortion);
      gl.uniform1f(u.u_contour, U.contour);
      gl.uniform1f(u.u_angle, U.angle);
      gl.uniform2f(u.u_tilt, U.tilt[0], U.tilt[1]);
      gl.uniform1f(u.u_reveal, U.reveal);
      gl.uniform1f(u.u_light, U.light);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    const sw = ux1 - ux0;
    const sh = uy1 - uy0;
    dst.save();
    dst.setTransform(1, 0, 0, 1, 0, 0);
    dst.globalAlpha = 1;
    dst.globalCompositeOperation = 'source-over';
    dst.imageSmoothingEnabled = true;
    dst.drawImage(canvas as CanvasImageSource, ux0, canvas.height - ch + uy0, sw, sh, ux0 / q, uy0 / q, sw / q, sh / q);
    dst.restore();
    return true;
  } catch {
    disabled = true;
    state = null;
    return false;
  }
}
