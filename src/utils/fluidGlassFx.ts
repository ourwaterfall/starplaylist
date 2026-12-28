/**
 * "Fluid glass" for ourplaylist v2 (2026-12-27): a port of the React Bits FluidGlass component
 * (src/vendor/reactbits-pasted/FluidGlass.jsx) over each picked element.
 *
 * The source ray-marches a glass body (lens, blob, cube, pill, torus, prism, diamond: signed distance
 * functions, morphing between two) above its content and shades it with refraction through the body
 * (IOR 1 + refraction / 2, up to three internal bounces), red / blue dispersion, a fresnel mirror of
 * its studio light, frost, a tint by the distance travelled inside, a rim light and a soft shadow with
 * caustics (a 160 px shadow-map pass). Its body springs after the pointer, wobbles on clicks, spins,
 * drifts when idle and morphs to the next shape on a click.
 *
 * Here the content behind the glass is the video frame itself (uploaded each frame), and the body
 * sits on the picked element: "Its own shape" (the default) extrudes the element's traced distance
 * field (edgeShape.ts) into a glass slab, so the letters / symbol themselves become glass bending the
 * frame (and themselves) behind them; the other shapes put the source's body, sized to the element,
 * on it. The shader is the source's (content / map swapped, see below), driven by the song time:
 * spin and idle drift run at a steady rate; the shape morph + wobble on a trigger only runs with
 * "Speed-ups & bursts" on (off by default). `drawFluidGlass2d` is the Canvas 2D stand-in.
 */
import type { EdgeShape } from './edgeShape';
import { FLUID_GLASS_SHAPES, type FluidGlassSettings, type FluidGlassShape } from './op2EdgeFx';
import { disableFxGl, fxComposite, fxFieldTexture, fxNamedTexture, fxProgram, fxRects, fxSize, getFxGl } from './op2FxGl';

type Dst = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const GLASS_SHADOW_SIZE = 160;
/** Source EXTENT / BASE / SPIN per shape ('element' = the element's own glass: no turn, no spin). */
export const GLASS_EXTENT: Record<FluidGlassShape, number> = { element: 1, lens: 1.02, blob: 1.08, cube: 1.32, pill: 1.02, torus: 1.0, prism: 1.18, diamond: 1.05 };
const BASE: Record<FluidGlassShape, [number, number, number]> = {
  element: [0, 0, 0],
  lens: [0, 0, 0],
  blob: [0.2, 0, 0],
  cube: [-0.48, 0.62, 0.0],
  pill: [0.0, 0.0, 0.0],
  torus: [-0.5, 0.18, 0.0],
  prism: [-0.3, 0.45, 0.0],
  diamond: [-0.35, 0.5, 0.0],
};
const SPIN: Record<FluidGlassShape, [number, number]> = { element: [0, 0], lens: [0, 0], blob: [1, 0], cube: [1, 0], pill: [0, 0], torus: [0, 1], prism: [1, 0], diamond: [1, 0] };


// ---- the source's body maths (quaternions, drift), as pure functions of the song time --------------------

type Quat = [number, number, number, number];
const quaternion = (x: number, y: number, z: number): Quat => {
  const cx = Math.cos(x / 2);
  const sx = Math.sin(x / 2);
  const cy = Math.cos(y / 2);
  const sy = Math.sin(y / 2);
  const cz = Math.cos(z / 2);
  const sz = Math.sin(z / 2);
  return [sx * cy * cz - cx * sy * sz, cx * sy * cz + sx * cy * sz, cx * cy * sz - sx * sy * cz, cx * cy * cz + sx * sy * sz];
};
const multiply = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const slerp = (a: Quat, b: Quat, t: number): Quat => {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const target = (dot < 0 ? b.map((v) => -v) : b) as Quat;
  dot = Math.abs(dot);
  if (dot > 0.9995) {
    const mixed = a.map((v, i) => v + (target[i] - v) * t);
    const len = Math.hypot(...mixed);
    return mixed.map((v) => v / len) as Quat;
  }
  const theta = Math.acos(dot);
  const sin = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sin;
  const wb = Math.sin(t * theta) / sin;
  return a.map((v, i) => v * wa + target[i] * wb) as Quat;
};
const toMatrix = ([x, y, z, w]: Quat) => [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)];
const smoother = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
};
/** Source driftAt(clock, size): the idle drift. */
export const glassDrift = (clock: number, size: number): [number, number] => [Math.sin(clock * 0.37) * size * 0.35 + Math.sin(clock * 0.71 + 1.3) * size * 0.12, Math.sin(clock * 0.29 + 0.8) * size * 0.2 + Math.cos(clock * 0.53) * size * 0.08];
/** A damped spring kicked with velocity v0 at rest (source step(), solved): displacement after tau s. */
const kick = (v0: number, omega: number, zeta: number, tau: number) => {
  if (tau < 0 || tau > 20 || !Number.isFinite(tau)) return 0;
  const wd = omega * Math.sqrt(1 - zeta * zeta);
  return (v0 / wd) * Math.exp(-zeta * omega * tau) * Math.sin(wd * tau);
};
/** A damped spring's step response from 0 to 1 after tau s (the source's intro scale spring). */
const rise = (omega: number, zeta: number, tau: number) => {
  if (tau <= 0) return 0;
  if (tau > 20 || !Number.isFinite(tau)) return 1;
  const wd = omega * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * omega * tau) * (Math.cos(wd * tau) + (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(wd * tau));
};

/** The glass body's shape morph at song time t: from -> to and the eased share (the source's morph, 0.85 s). */
export function glassMorph(s: Pick<FluidGlassSettings, 'shape' | 'bursts'>, count: number, lastTrigger: number, t: number): { from: FluidGlassShape; to: FluidGlassShape; k: number; since: number } {
  if (!s.bursts || count <= 0) return { from: s.shape, to: s.shape, k: 1, since: Infinity };
  const start = FLUID_GLASS_SHAPES.indexOf(s.shape);
  const at = (n: number) => FLUID_GLASS_SHAPES[(((start + n) % FLUID_GLASS_SHAPES.length) + FLUID_GLASS_SHAPES.length) % FLUID_GLASS_SHAPES.length];
  const since = t - lastTrigger;
  const k = Math.min(1, Math.max(0, since / 0.85));
  return { from: at(count - 1), to: at(count), k, since };
}

/** One piece's glass pass (CSS px, y down), from glassBody(). */
export interface GlassPass {
  a: FluidGlassShape;
  b: FluidGlassShape;
  shape: EdgeShape;
  /** Field px -> CSS px: x * k + ox. */
  map: [number, number, number];
  /** The body's centre on screen (CSS px, y down) and height above the frame. */
  cx: number;
  cy: number;
  height: number;
  inverse: Float32Array;
  scale: number;
  bound: number;
  morph: number;
  ripple: number;
  halfDepth: number;
  presence: number;
  region: { x0: number; y0: number; x1: number; y1: number };
}

/**
 * The source's per-frame body state for one piece, solved in song time: its place (the element's
 * centre, plus the idle drift for the source shapes), size, turn (base pose, spin, tumble), the
 * stretch wobble and ripple of a morph, and the intro (presence + scale spring).
 */
export function glassBody(s: FluidGlassSettings, shape: EdgeShape, map: [number, number, number], t: number, appear: number, morph: ReturnType<typeof glassMorph>, view: { w: number; h: number }): GlassPass {
  const k = map[2];
  const bx0 = (shape.ox + shape.pad) * k;
  const by0 = (shape.oy + shape.pad) * k;
  const ew = shape.logoWidth * k;
  const eh = shape.logoHeight * k;
  const ecx = bx0 + ew / 2;
  const ecy = by0 + eh / 2;
  const element = morph.from === 'element' && morph.to === 'element';
  const radius = Math.max(4, Math.min((Math.max(ew, eh) / 2) * (s.size / 100), Math.min(view.w, view.h) * 0.45));
  const halfDepth = Math.max(0.5, s.depth / 2);
  const eased = smoother(morph.k);
  const extent = GLASS_EXTENT[morph.from] + (GLASS_EXTENT[morph.to] - GLASS_EXTENT[morph.from]) * eased;
  const unit = (element ? Math.max(ew, eh) / 2 : radius) / extent;
  // intro: presence over 0.5 s, the scale spring (11, 0.52)
  const age = t - appear;
  const presence = s.intro ? Math.min(1, Math.max(0, age / 0.5)) : 1;
  const scale = Math.max(0.001, s.intro ? Math.min(1.25, rise(11, 0.52, age)) : 1);
  // spin (steady), idle drift (source shapes only: the element's own glass stays on it)
  const spinAngle = (t * s.spin) % (Math.PI * 2);
  const drift = s.idle && !element ? glassDrift(t, radius) : [0, 0];
  // the morph's wobble (vstretch -= 2.5 wobble at its start) and ripple
  const stretch = morph.since < 4 ? 1 + kick(-2.5 * s.wobble, 13, 0.32, morph.since) : 1;
  const ripple = morph.k < 1 ? 0.05 * s.wobble * Math.sin(Math.PI * morph.k) : 0;
  const qa = quaternion(...BASE[morph.from]);
  const qb = quaternion(...BASE[morph.to]);
  let orientation = slerp(qa, qb, eased);
  const tumble = SPIN[morph.from][0] + (SPIN[morph.to][0] - SPIN[morph.from][0]) * eased;
  const sway = SPIN[morph.from][1] + (SPIN[morph.to][1] - SPIN[morph.from][1]) * eased;
  const turnY = slerp([0, 0, 0, 1], quaternion(0, spinAngle, 0), tumble);
  const turnZ = slerp([0, 0, 0, 1], quaternion(0, 0, spinAngle), sway);
  orientation = multiply(multiply(quaternion(Math.sin(t * s.spin * 0.6) * 0.18 * tumble, 0, 0), turnY), orientation);
  orientation = multiply(turnZ, orientation);
  const r = toMatrix(orientation);
  const sx = Math.max(0.2, stretch);
  const q = 1 / Math.sqrt(sx);
  const ux = 1;
  const uy = 0;
  const inv = [1 / q + (1 / sx - 1 / q) * ux * ux, (1 / sx - 1 / q) * ux * uy, 0, (1 / sx - 1 / q) * ux * uy, 1 / q + (1 / sx - 1 / q) * uy * uy, 0, 0, 0, 1 / q];
  const transposeR = [r[0], r[3], r[6], r[1], r[4], r[7], r[2], r[5], r[8]];
  const combined = new Float32Array(9);
  for (let col = 0; col < 3; col++)
    for (let row = 0; row < 3; row++) {
      let sum = 0;
      for (let j = 0; j < 3; j++) sum += transposeR[j * 3 + row] * inv[col * 3 + j];
      combined[col * 3 + row] = sum / (unit * scale);
    }
  const minScale = Math.min(sx, q);
  const maxScale = Math.max(sx, q);
  const focal = Math.max(view.w, view.h) * 1.6;
  const height = element ? halfDepth * (1 + s.elevation) : unit * (0.35 + s.elevation);
  const px = ecx + drift[0];
  const py = ecy + drift[1];
  const worldY = view.h - py;
  const cx = view.w / 2 + (px - view.w / 2) * ((focal - height) / focal);
  const cy = view.h / 2 + (worldY - view.h / 2) * ((focal - height) / focal);
  const bound = element ? Math.hypot(ew, eh) / 2 + halfDepth * 2 + 4 : radius * scale * maxScale * 1.08 + 2;
  // what it covers: the body, and its shadow cast towards the light's far side
  const shift = (0.42 / 1) * height;
  const reach = bound * 1.6 + 2;
  const sy = view.h - cy;
  const region = {
    x0: Math.min(cx - bound, cx - shift - reach * (s.shadow > 0 ? 1 : 0)) - 2,
    y0: Math.min(sy - bound, sy) - 2,
    x1: cx + bound + 2,
    y1: Math.max(sy + bound, sy + 0.55 * height + (s.shadow > 0 ? reach : 0)) + 2,
  };
  return { a: morph.from, b: morph.to, shape, map, cx, cy, height, inverse: combined, scale: unit * scale * minScale, bound, morph: eased, ripple, halfDepth, presence, region };
}

const UNIFORMS = ['uView', 'uRatio', 'uFocal', 'uCenter', 'uInverse', 'uScale', 'uBound', 'uMorph', 'uRipple', 'uTime', 'uIor', 'uDispersion', 'uReflection', 'uFrost', 'uTint', 'uShadow', 'uLight', 'uPresence', 'uFrame', 'uField', 'uFieldMap', 'uFieldSize', 'uHalfDepth', 'uPass', 'uShadowMap', 'uShadowBox', 'uShadowSize'] as const;

export interface GlassFrame {
  W: number;
  H: number;
  px: number;
  q: number;
  time: number;
  s: FluidGlassSettings;
  tint: [number, number, number];
  /** The source's supersampled rims (export). */
  supersample: boolean;
  passes: GlassPass[];
}

/** Renders the glass passes over `dst` (the frame so far is their content). False without WebGL2. */
export function renderFluidGlassGl(dst: Dst, f: GlassFrame): boolean {
  const st = getFxGl();
  if (!st) return false;
  if (!f.passes.length) return true;
  const source = (dst as CanvasRenderingContext2D).canvas as HTMLCanvasElement | OffscreenCanvas | undefined;
  if (!source || !source.width) return false;
  try {
    const { gl } = st;
    const cssW = f.W / f.px;
    const cssH = f.H / f.px;
    const cw = Math.max(1, Math.round(f.W * f.q));
    const ch = Math.max(1, Math.round(f.H * f.q));
    // the programs first (a failed compile falls back before anything is drawn)
    const progs = f.passes.map((p) => fxProgram(st, `glass:${p.a}>${p.b}>${f.supersample ? 1 : 0}`, () => fluidGlassFragment(p.a, p.b, f.supersample), UNIFORMS));
    if (progs.some((p) => !p)) return false;
    fxSize(st, cw, ch);
    const k = cw / cssW;
    const { rects, union } = fxRects(
      f.passes.map((p) => p.region),
      k,
      cw,
      ch
    );
    if (union.x1 <= union.x0 || union.y1 <= union.y0) return true;
    // the content: the frame drawn so far
    const frame = fxNamedTexture(st, 'glassFrame');
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, frame);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    // the shadow map target
    const shadowTex = fxNamedTexture(st, 'glassShadow');
    gl.bindTexture(gl.TEXTURE_2D, shadowTex);
    if (!st.fbo) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, GLASS_SHADOW_SIZE, GLASS_SHADOW_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      st.fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, st.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shadowTex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.bindVertexArray(st.vao);
    gl.disable(gl.BLEND);
    // clear the union once
    gl.viewport(0, 0, cw, ch);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(union.x0, ch - union.y1, union.x1 - union.x0, union.y1 - union.y0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.SCISSOR_TEST);
    const s = f.s;
    const light = [-0.42, 0.55, 1];
    const ll = Math.hypot(light[0], light[1], light[2]);
    f.passes.forEach((p, i) => {
      const r = rects[i];
      if (r.x1 <= r.x0 || r.y1 <= r.y0) return;
      const prog = progs[i]!;
      const u = prog.u;
      gl.useProgram(prog.prog);
      gl.uniform2f(u.uView, cssW, cssH);
      gl.uniform1f(u.uRatio, k);
      gl.uniform1f(u.uFocal, Math.max(cssW, cssH) * 1.6);
      gl.uniform3f(u.uCenter, p.cx, p.cy, p.height);
      gl.uniformMatrix3fv(u.uInverse, false, p.inverse);
      gl.uniform1f(u.uScale, p.scale);
      gl.uniform1f(u.uBound, p.bound);
      gl.uniform1f(u.uMorph, p.morph);
      gl.uniform1f(u.uRipple, p.ripple);
      gl.uniform1f(u.uTime, f.time);
      gl.uniform1f(u.uIor, 1 + 0.5 * s.refraction);
      gl.uniform1f(u.uDispersion, s.dispersion);
      gl.uniform1f(u.uReflection, s.reflection);
      gl.uniform1f(u.uFrost, s.frost);
      gl.uniform4f(u.uTint, f.tint[0], f.tint[1], f.tint[2], s.tint * 1.6);
      gl.uniform1f(u.uShadow, s.shadow);
      gl.uniform3f(u.uLight, light[0] / ll, light[1] / ll, light[2] / ll);
      gl.uniform1f(u.uPresence, p.presence);
      gl.uniform1i(u.uFrame, 0);
      gl.uniform1i(u.uField, 1);
      gl.uniform1i(u.uShadowMap, 2);
      gl.uniform4f(u.uFieldMap, p.map[0], p.map[1], p.map[2], 0);
      gl.uniform2f(u.uFieldSize, p.shape.width, p.shape.height);
      gl.uniform1f(u.uHalfDepth, p.halfDepth);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, frame);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, fxFieldTexture(st, p.shape));
      const footprint = p.bound * 1.6 * (GLASS_SHADOW_SIZE / (GLASS_SHADOW_SIZE - 6)) + 1;
      const footX = p.cx + (light[0] / light[2]) * p.height;
      const footY = p.cy + (light[1] / light[2]) * p.height;
      gl.uniform4f(u.uShadowBox, footX - footprint, footY - footprint, footprint * 2, footprint * 2);
      gl.uniform2f(u.uShadowSize, GLASS_SHADOW_SIZE, GLASS_SHADOW_SIZE);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, null);
      if (s.shadow > 0) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, st.fbo);
        gl.viewport(0, 0, GLASS_SHADOW_SIZE, GLASS_SHADOW_SIZE);
        gl.uniform1f(u.uPass, 1);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, shadowTex);
      }
      gl.viewport(0, 0, cw, ch);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(r.x0, ch - r.y1, r.x1 - r.x0, r.y1 - r.y0);
      gl.uniform1f(u.uPass, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disable(gl.SCISSOR_TEST);
    });
    fxComposite(st, dst, f.W, f.H, cw, ch, union);
    return true;
  } catch {
    disableFxGl();
    return false;
  }
}

// ---- Canvas 2D stand-in ----------------------------------------------------------------------------------

/**
 * Without WebGL2: a glassy look on the element (CSS px units in `ctx`): the frame under it nudged as
 * if refracted, a soft sheen and a light rim, inside the element's own shape (its coverage from the
 * traced field) or the source body's circle.
 */
let glassScratch: { a: HTMLCanvasElement | OffscreenCanvas; b: HTMLCanvasElement | OffscreenCanvas } | null = null;
export function drawFluidGlass2d(ctx: Dst, p: GlassPass, s: FluidGlassSettings, tint: [number, number, number], view: { w: number; h: number }, px: number, make?: (w: number, h: number) => HTMLCanvasElement | OffscreenCanvas | null): void {
  const sy = view.h - p.cy;
  const element = p.a === 'element' && p.b === 'element';
  const canvas = (ctx as CanvasRenderingContext2D).canvas as CanvasImageSource | undefined;
  const c = (a: number) => `rgba(${Math.round(255 * (0.7 + 0.3 * tint[0]))}, ${Math.round(255 * (0.7 + 0.3 * tint[1]))}, ${Math.round(255 * (0.7 + 0.3 * tint[2]))}, ${a.toFixed(3)})`;
  const shift = 1.5 + s.refraction * 1.5;
  if (element && make) {
    const { shape, map } = p;
    const w = shape.width;
    const h = shape.height;
    if (!glassScratch || glassScratch.a.width < w || glassScratch.a.height < h) {
      const a = make(Math.max(w, glassScratch?.a.width ?? 0), Math.max(h, glassScratch?.a.height ?? 0));
      const b = make(Math.max(w, glassScratch?.a.width ?? 0), Math.max(h, glassScratch?.a.height ?? 0));
      if (!a || !b) return;
      glassScratch = { a, b };
    }
    const xa = (glassScratch.a as HTMLCanvasElement).getContext('2d') as CanvasRenderingContext2D | null;
    const xb = (glassScratch.b as HTMLCanvasElement).getContext('2d') as CanvasRenderingContext2D | null;
    if (!xa || !xb) return;
    // the coverage mask
    xb.setTransform(1, 0, 0, 1, 0, 0);
    xb.clearRect(0, 0, glassScratch.b.width, glassScratch.b.height);
    const img = xb.createImageData(w, h);
    for (let i = 0; i < w * h; i++) img.data[i * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0, 0.5 - shape.field[i])));
    xb.putImageData(img, 0, 0);
    // the frame under it, nudged, with the sheen
    xa.setTransform(1, 0, 0, 1, 0, 0);
    xa.globalCompositeOperation = 'source-over';
    xa.globalAlpha = 1;
    xa.clearRect(0, 0, glassScratch.a.width, glassScratch.a.height);
    if (canvas) {
      const k = map[2] * px; // frame px per field px
      try {
        xa.drawImage(canvas, map[0] * px + shift * px, map[1] * px - shift * px * 0.7, w * k, h * k, 0, 0, w, h);
      } catch {
        /* sheen only */
      }
    }
    const g = xa.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, c(0.55 * s.reflection));
    g.addColorStop(0.4, c(0.08));
    g.addColorStop(0.6, c(0.03));
    g.addColorStop(1, c(0.3 * s.reflection));
    xa.fillStyle = g;
    xa.fillRect(0, 0, w, h);
    xa.globalCompositeOperation = 'destination-in';
    xa.drawImage(glassScratch.b as CanvasImageSource, 0, 0);
    xa.globalCompositeOperation = 'source-over';
    ctx.save();
    ctx.globalAlpha = p.presence;
    ctx.drawImage(glassScratch.a as CanvasImageSource, 0, 0, w, h, map[0], map[1], w * map[2], h * map[2]);
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(p.cx, sy, p.bound / 1.08, 0, Math.PI * 2);
  ctx.clip();
  const r = p.region;
  if (canvas) {
    ctx.globalAlpha = 0.55 * p.presence;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const sx0 = Math.max(0, Math.floor(r.x0 * px));
    const sy0 = Math.max(0, Math.floor(r.y0 * px));
    const sw = Math.max(1, Math.floor((r.x1 - r.x0) * px));
    const sh = Math.max(1, Math.floor((r.y1 - r.y0) * px));
    try {
      ctx.drawImage(canvas, sx0, sy0, sw, sh, sx0 + shift * px, sy0 - shift * px * 0.6, sw, sh);
    } catch {
      /* a canvas that cannot be drawn into itself: sheen only */
    }
    ctx.restore();
  }
  ctx.globalAlpha = p.presence;
  const g = ctx.createLinearGradient(p.cx - p.bound, sy - p.bound, p.cx + p.bound, sy + p.bound);
  g.addColorStop(0, c(0.45 * s.reflection));
  g.addColorStop(0.35, c(0.06));
  g.addColorStop(0.65, c(0.02));
  g.addColorStop(1, c(0.25 * s.reflection));
  ctx.fillStyle = g;
  ctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  ctx.restore();
}

// ---- the source shaders (SDF, supersampling, fragment), with the content and the map swapped ----------------

const SDF: Record<FluidGlassShape, string> = {
  element: `{
    return elementField(gW) / uScale;
  }`,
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


export const fluidGlassFragment = (a: FluidGlassShape, b: FluidGlassShape, supersample: boolean) => `#version 300 es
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
// ourplaylist v2: the frame itself is the content behind the glass; the element's distance field shapes 'element' glass
uniform sampler2D uFrame;
uniform sampler2D uField;
uniform vec4 uFieldMap;
uniform vec2 uFieldSize;
uniform float uHalfDepth;
uniform float uPass;
uniform sampler2D uShadowMap;
uniform vec4 uShadowBox;
uniform vec2 uShadowSize;
out vec4 fragColor;

vec3 gW;

// the element's glass (CSS px): its 2D signed distance (field texture, x k) extruded to a slab with rounded edges
float elementField(vec3 w) {
  vec2 g = (vec2(w.x, uView.y - w.y) - uFieldMap.xy) / uFieldMap.z;
  vec2 c = clamp(g, vec2(0.5), uFieldSize - 0.5);
  // a small blur of the field: smooth glass normals on a coarse grid (no stair steps on thin spikes)
  vec2 tx = 0.75 / uFieldSize;
  vec2 uvf = c / uFieldSize;
  float d2 = (texture(uField, uvf).r * 2.0 + texture(uField, uvf + vec2(tx.x, 0.0)).r + texture(uField, uvf - vec2(tx.x, 0.0)).r + texture(uField, uvf + vec2(0.0, tx.y)).r + texture(uField, uvf - vec2(0.0, tx.y)).r) / 6.0;
  d2 = (d2 + length(g - c)) * uFieldMap.z;
  float r = uHalfDepth * 0.95;
  vec2 q = vec2(d2 + r, abs(w.z - uCenter.z) - uHalfDepth + r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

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
  gW = w;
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
  return textureGrad(uFrame, clamp(uv, vec2(0.0), vec2(1.0)), dx, dy);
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
  // only the glass and its shadow are drawn over the frame
  vec2 lit = lighting(w, 1.0);
  if (tr.mode < 0.5 && lit.x <= 0.0005 && lit.y <= 0.0005) discard;
  fragColor = vec4(color.rgb, 1.0);
}`;

