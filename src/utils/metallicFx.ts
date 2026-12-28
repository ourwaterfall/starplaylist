/**
 * "Metallic paint" for ourplaylist v2 (2026-12-27): a port of the React Bits MetallicPaint component
 * (src/vendor/reactbits-pasted/MetallicPaint.jsx) with each picked element's own rendered shape as its
 * image mask, so the lyrics / watermark / symbols look like flowing liquid metal.
 *
 * The source turns its image into a depth map (a Poisson solve over the mask: 40 red-black SOR sweeps,
 * normalised by the peak; red = 1 - field / peak, green = the mask's alpha) and shades it in a fragment
 * shader: bent metal stripes (thin / thin / wide bands of a light and a dark tone) flowing along a
 * rotated diagonal over time, bending round the shape's edge (edgeBend = u_contour) and its dome
 * (bump), with simplex-noise distortion, red / blue dispersion, a tint, a light mode with a darker rim,
 * a pour-in intro and a mouse tilt. Here the mask is the element's traced shape (edgeShape.ts: its
 * signed distance field gives the coverage), the solve runs on that grid (cached per shape), and the
 * shader is the source's with the image placed over the element; the source's `scale` / `rotation`
 * move the stripe pattern instead of the image. Time is the song time; the tilt swings on triggers
 * only with "Speed-ups & bursts" on. `drawMetallic2d` is the Canvas 2D stand-in without WebGL2.
 */
import type { EdgeShape } from './edgeShape';
import { fxComposite, fxProgram, fxRects, fxShapeTexture, fxSize, getFxGl, disableFxGl } from './op2FxGl';

type Dst = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * The source's depth image for a traced piece, RGBA8 on its field grid: R = depth (0 deep inside ..
 * 255 at the edge), G = coverage (the mask, grown by `grow` field px so the metal covers the
 * element's anti-aliased edge), B = A = 255. Cached per shape and grow.
 */
const depthCache = new WeakMap<EdgeShape, Map<number, Uint8Array>>();
export function metallicDepth(shape: Pick<EdgeShape, 'field' | 'width' | 'height'>, grow = 0.6): Uint8Array {
  const key = Math.round(grow * 20);
  let m = depthCache.get(shape as EdgeShape);
  if (!m) depthCache.set(shape as EdgeShape, (m = new Map()));
  const hit = m.get(key);
  if (hit) return hit;
  const { field, width: w, height: h } = shape;
  const n = w * h;
  const cov = new Float32Array(n);
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const c = Math.min(1, Math.max(0, 0.5 - field[i] + grow));
    cov[i] = c;
    mask[i] = c > 0 ? 1 : 0;
  }
  // source preparePoisson / solvePoisson: interior cells (all 8 neighbours inside), red-black SOR x 40
  const red: number[] = [];
  const black: number[] = [];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      if (!mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w] || !mask[i - w - 1] || !mask[i - w + 1] || !mask[i + w - 1] || !mask[i + w + 1]) continue;
      ((x + y) % 2 === 0 ? red : black).push(i);
    }
  const f = new Float32Array(n);
  const relax = (list: number[]) => {
    for (let k = 0; k < list.length; k++) {
      const i = list[k];
      const sum = f[i + 1] + f[i - 1] + f[i - w] + f[i + w];
      f[i] = 1.9 * ((0.01 + sum) / 4) - 0.9 * f[i];
    }
  };
  for (let it = 0; it < 40; it++) {
    relax(red);
    relax(black);
  }
  let peak = 0;
  for (const i of red) if (f[i] > peak) peak = f[i];
  for (const i of black) if (f[i] > peak) peak = f[i];
  peak = peak || 1;
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    out[o] = mask[i] ? Math.round(255 * (1 - f[i] / peak)) : 255;
    out[o + 1] = Math.round(cov[i] * 255);
    out[o + 2] = 255;
    out[o + 3] = 255;
  }
  m.set(key, out);
  return out;
}

/** The source's fragment shader, with the image placed over the element and the pattern moved by scale / rotation. */
export const METALLIC_FS = `#version 300 es
precision highp float;

uniform sampler2D u_image;
uniform vec2 u_resolution;
uniform float u_time;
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
uniform float u_amount;
// element placement: CSS px -> field px ((css - xy) / z), canvas px per CSS px (w); grid size; canvas height
uniform vec4 u_map;
uniform vec2 u_grid;
uniform float u_canvasH;
// the source's scale / rotation, applied to the stripe pattern (scale 0.6 = as drawn)
uniform vec2 u_pattern;
// the edge blur radius in texels (the source's 6 on its 512 px working image, scaled to this grid)
uniform float u_blur;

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

  vec2 css = vec2(gl_FragCoord.x, u_canvasH - gl_FragCoord.y) / u_map.w;
  vec2 imageUV = (css - u_map.xy) / u_map.z / u_grid;
  vec2 dudx = dFdx(imageUV);
  vec2 dudy = dFdy(imageUV);
  vec4 img = textureGrad(u_image, imageUV, dudx, dudy);
  if (img.g <= 0.0) discard;
  // the stripe pattern's own uv (the source's scale / rotation)
  float aspect = u_grid.x / max(u_grid.y, 1.0);
  vec2 uv = (imageUV - 0.5) * vec2(aspect, 1.0);
  uv = rotate(uv, u_pattern.y) / u_pattern.x;
  uv = uv / vec2(aspect, 1.0) + 0.5;

  float cycleWidth = u_repetition;

  vec2 rotatedUV = uv - vec2(0.5);
  float angle = (-u_angle + 70.0) * PI / 180.0;
  float cosA = cos(angle);
  float sinA = sin(angle);
  rotatedUV = vec2(rotatedUV.x * cosA - rotatedUV.y * sinA, rotatedUV.x * sinA + rotatedUV.y * cosA) + vec2(0.5);

  float edge = blurEdge3x3(u_image, imageUV, dudx, dudy, u_blur, img.r);
  edge = pow(edge, 1.6);
  edge *= smoothstep(0.0, 0.4, u_contour);

  float opacity = img.g * getImgFrame(imageUV, 0.0);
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
  bump *= pow(max(uv.y, 0.0), 0.3);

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

  bump *= clamp(pow(max(uv.y, 0.0), 0.1), 0.3, 1.0);
  direction *= 0.1 + (1.1 - edge) * bump;
  direction *= 0.4 + 0.6 * (1.0 - smoothstep(0.5, 1.0, edge));
  direction += 0.18 * (smoothstep(0.1, 0.2, uv.y) * (1.0 - smoothstep(0.2, 0.4, uv.y)));
  direction += 0.03 * (smoothstep(0.1, 0.2, 1.0 - uv.y) * (1.0 - smoothstep(0.2, 0.4, 1.0 - uv.y)));
  direction *= 0.5 + 0.5 * pow(max(uv.y, 0.0), 2.0);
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
  opacity *= u_amount;

  vec3 color = vec3(r, g, b) * opacity;
  color += 1.0 / 256.0 * (fract(sin(dot(0.014 * gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453123) - 0.5);
  fragColor = vec4(clamp(color, 0.0, opacity), opacity);
}
`;

const UNIFORMS = ['u_image', 'u_resolution', 'u_time', 'u_colorTint', 'u_softness', 'u_repetition', 'u_shiftRed', 'u_shiftBlue', 'u_distortion', 'u_contour', 'u_angle', 'u_tilt', 'u_reveal', 'u_light', 'u_amount', 'u_map', 'u_grid', 'u_canvasH', 'u_pattern', 'u_blur'] as const;

/** One piece's metal pass (CSS px). */
export interface MetalPass {
  shape: EdgeShape;
  depth: Uint8Array;
  /** Field px -> CSS px: x * k + ox. */
  map: [number, number, number];
  reveal: number;
  region: { x0: number; y0: number; x1: number; y1: number };
}

export interface MetalFrame {
  W: number;
  H: number;
  px: number;
  q: number;
  time: number;
  tint: [number, number, number];
  softness: number;
  density: number;
  dispersion: number;
  distortion: number;
  edgeBend: number;
  angle: number;
  tilt: [number, number];
  light: number;
  amount: number;
  scale: number;
  rotation: number;
  passes: MetalPass[];
}

/** Draws the metal passes onto `dst`. False when WebGL2 (or the shader) is unavailable. */
export function renderMetallicGl(dst: Dst, f: MetalFrame): boolean {
  const st = getFxGl();
  if (!st) return false;
  const p = fxProgram(st, 'metallic', () => METALLIC_FS, UNIFORMS);
  if (!p) return false;
  if (!f.passes.length) return true;
  try {
    const { gl } = st;
    const cssW = f.W / f.px;
    const cssH = f.H / f.px;
    const cw = Math.max(1, Math.round(f.W * f.q));
    const ch = Math.max(1, Math.round(f.H * f.q));
    fxSize(st, cw, ch);
    const k = cw / cssW;
    const { rects, union } = fxRects(
      f.passes.map((x) => x.region),
      k,
      cw,
      ch
    );
    if (union.x1 <= union.x0 || union.y1 <= union.y0) return true;
    gl.viewport(0, 0, cw, ch);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(union.x0, ch - union.y1, union.x1 - union.x0, union.y1 - union.y0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(p.prog);
    gl.bindVertexArray(st.vao);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const u = p.u;
    gl.uniform1f(u.u_time, f.time);
    gl.uniform4f(u.u_colorTint, f.tint[0], f.tint[1], f.tint[2], 1);
    gl.uniform1f(u.u_softness, f.softness);
    gl.uniform1f(u.u_repetition, f.density);
    gl.uniform1f(u.u_shiftRed, f.dispersion);
    gl.uniform1f(u.u_shiftBlue, f.dispersion);
    gl.uniform1f(u.u_distortion, f.distortion);
    gl.uniform1f(u.u_contour, f.edgeBend);
    gl.uniform1f(u.u_angle, f.angle);
    gl.uniform2f(u.u_tilt, f.tilt[0], f.tilt[1]);
    gl.uniform1f(u.u_light, f.light);
    gl.uniform1f(u.u_amount, f.amount);
    gl.uniform1f(u.u_canvasH, ch);
    gl.uniform2f(u.u_pattern, Math.max(0.05, f.scale) / 0.6, (f.rotation * Math.PI) / 180);
    gl.uniform1i(u.u_image, 0);
    f.passes.forEach((ps, i) => {
      const r = rects[i];
      if (r.x1 <= r.x0 || r.y1 <= r.y0) return;
      gl.scissor(r.x0, ch - r.y1, r.x1 - r.x0, r.y1 - r.y0);
      const tex = fxShapeTexture(st, ps.depth, ps.shape.width, ps.shape.height, () => ps.depth);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform4f(u.u_map, ps.map[0], ps.map[1], ps.map[2], k);
      gl.uniform2f(u.u_grid, ps.shape.width, ps.shape.height);
      gl.uniform1f(u.u_blur, Math.min(6, Math.max(1, (6 * Math.min(ps.shape.logoWidth, ps.shape.logoHeight)) / 160)));
      // the source's "small canvas" softening reads the element's size on screen (canvas px)
      gl.uniform2f(u.u_resolution, Math.max(500, (ps.region.x1 - ps.region.x0) * k * 2), Math.max(500, (ps.region.y1 - ps.region.y0) * k * 2));
      gl.uniform1f(u.u_reveal, ps.reveal);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    fxComposite(st, dst, f.W, f.H, cw, ch, union);
    return true;
  } catch {
    disableFxGl();
    return false;
  }
}

// ---- Canvas 2D stand-in --------------------------------------------------------------------------------

let scratch: { c: HTMLCanvasElement | OffscreenCanvas; x: CanvasRenderingContext2D } | null = null;

/**
 * Without WebGL2: the element's coverage filled with the source's two metal tones in diagonal stripes
 * (thin / thin / wide, its density and angle) flowing with time, tinted, CSS px units in `ctx`.
 */
export function drawMetallic2d(ctx: Dst, p: MetalPass, f: Pick<MetalFrame, 'time' | 'tint' | 'density' | 'angle' | 'light' | 'amount'>, make: (w: number, h: number) => HTMLCanvasElement | OffscreenCanvas | null): void {
  const { shape, depth } = p;
  const w = shape.width;
  const h = shape.height;
  if (!scratch || scratch.c.width < w || scratch.c.height < h) {
    const c = make(Math.max(w, scratch?.c.width ?? 0), Math.max(h, scratch?.c.height ?? 0));
    const x = c ? ((c as HTMLCanvasElement).getContext('2d') as CanvasRenderingContext2D | null) : null;
    if (!c || !x) return;
    scratch = { c, x };
  }
  const { c, x } = scratch;
  x.save();
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalCompositeOperation = 'source-over';
  x.clearRect(0, 0, c.width, c.height);
  const img = x.createImageData(w, h);
  const pour = p.reveal * 1.25 - 0.1;
  for (let i = 0; i < w * h; i++) {
    const d = depth[i * 4] / 255;
    const sm = Math.min(1, Math.max(0, (d - (1 - pour)) / 0.15));
    img.data[i * 4 + 3] = Math.round(depth[i * 4 + 1] * f.amount * sm * sm * (3 - 2 * sm));
  }
  x.putImageData(img, 0, 0);
  x.globalCompositeOperation = 'source-in';
  const a = ((-f.angle + 70 + 90) * Math.PI) / 180;
  const len = Math.hypot(w, h);
  const cx = w / 2;
  const cy = h / 2;
  const g = x.createLinearGradient(cx - (Math.cos(a) * len) / 2, cy - (Math.sin(a) * len) / 2, cx + (Math.cos(a) * len) / 2, cy + (Math.sin(a) * len) / 2);
  const light = f.light > 0.5 ? 0.92 : 0.98;
  const tone = (v: number) => `rgb(${Math.round(v * f.tint[0] * 255)}, ${Math.round(v * f.tint[1] * 255)}, ${Math.round(v * f.tint[2] * 255)})`;
  const bands = Math.max(1, f.density);
  const shift = ((0.3 * f.time) % 1 + 1) % 1;
  for (let b = -1; b <= bands + 1; b++) {
    const o = (b + shift) / bands;
    const stop = (u: number, v: number) => {
      const s = o + u / bands;
      if (s >= 0 && s <= 1) g.addColorStop(s, tone(v));
    };
    stop(0, light);
    stop(0.1, 0.12);
    stop(0.16, light);
    stop(0.22, 0.12);
    stop(0.99, light * 0.75);
  }
  x.fillStyle = g;
  x.fillRect(0, 0, w, h);
  x.restore();
  ctx.drawImage(c as CanvasImageSource, 0, 0, w, h, p.map[0], p.map[1], w * p.map[2], h * p.map[2]);
}
