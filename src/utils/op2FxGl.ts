/**
 * One shared WebGL2 context for the ourplaylist v2 React Bits shader effects (Metallic paint, Fluid
 * glass; 2026-12-27): a single offscreen canvas, programs compiled lazily and cached by key, float /
 * byte textures cached per traced shape, and the shared pixel budget. Each effect renders its passes
 * here (scissored to its regions) and the result is drawn onto the 2D frame. Raw WebGL2, no library.
 * `getFxGl()` is null where WebGL2 is unavailable (node, old devices): the effects then use their
 * Canvas 2D stand-ins. Losing the context drops the state; the next frame makes a new one.
 */

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
type Dst = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const FX_VS = `#version 300 es
layout(location = 0) in vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

/**
 * The shared pixel budget (canvas px) of these shader effects: the export always renders at 4 MP
 * (full frame on a 1080 x 1920 export); the editor preview per Quality, and 'low' whenever the live
 * player is falling behind (as Galaxy does). Effects running together split it (`fxGlScale`).
 */
export const FX_EXPORT_BUDGET = 4e6;
export const FX_PREVIEW_BUDGET = { low: 0.3e6, medium: 0.8e6, high: 2e6 } as const;

/** Render scale (canvas px per frame px, <= 1) for a W x H frame shared by `share` effects. */
export function fxGlScale(W: number, H: number, quality: keyof typeof FX_PREVIEW_BUDGET, exporting: boolean, lowBudget: boolean, share = 1): number {
  const budget = exporting ? FX_EXPORT_BUDGET : FX_PREVIEW_BUDGET[lowBudget ? 'low' : quality] / Math.max(1, share);
  return Math.min(1, Math.sqrt(budget / Math.max(1, W * H)));
}

export interface FxProgram {
  prog: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

export interface FxGl {
  canvas: AnyCanvas;
  gl: WebGL2RenderingContext;
  vao: WebGLVertexArrayObject;
  programs: Map<string, FxProgram | null>;
  /** Per-shape textures (keyed by the object they were made from), most recent last. */
  tex: Map<object, WebGLTexture>;
  /** Scratch textures by name (the frame snapshot, the glass shadow map). */
  named: Map<string, WebGLTexture>;
  fbo: WebGLFramebuffer | null;
}

let state: FxGl | null = null;
let disabled = false;

function makeCanvas(): AnyCanvas | null {
  if (typeof document !== 'undefined') return document.createElement('canvas');
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(8, 8);
  return null;
}

export function getFxGl(): FxGl | null {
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
    const vao = gl.createVertexArray()!;
    const buf = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const st: FxGl = { canvas, gl, vao, programs: new Map(), tex: new Map(), named: new Map(), fbo: null };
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

/** Drops the shared context after a failure (the effects fall back to Canvas 2D from then on). */
export function disableFxGl(): void {
  disabled = true;
  state = null;
}

/** A program by key, compiled on first use (null when it fails to compile: the caller falls back). */
export function fxProgram(st: FxGl, key: string, fs: () => string, uniforms: readonly string[]): FxProgram | null {
  if (st.programs.has(key)) return st.programs.get(key) ?? null;
  const { gl } = st;
  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error(log || 'shader');
    }
    return sh;
  };
  let out: FxProgram | null = null;
  try {
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, FX_VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs()));
    gl.bindAttribLocation(prog, 0, 'position');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
    const u: FxProgram['u'] = {};
    for (const n of uniforms) u[n] = gl.getUniformLocation(prog, n);
    out = { prog, u };
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('op2 fx shader', key, e);
    out = null;
  }
  st.programs.set(key, out);
  return out;
}

const MAX_TEX = 48;

/** An RGBA8 texture made once per `owner` (a traced shape) from `make()`; LINEAR, clamped. */
export function fxShapeTexture(st: FxGl, owner: object, w: number, h: number, make: () => Uint8Array, mip = false): WebGLTexture {
  const { gl } = st;
  const hit = st.tex.get(owner);
  if (hit) {
    st.tex.delete(owner);
    st.tex.set(owner, hit);
    return hit;
  }
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, make());
  if (mip) gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  st.tex.set(owner, t);
  while (st.tex.size > MAX_TEX) {
    const [k, v] = st.tex.entries().next().value as [object, WebGLTexture];
    gl.deleteTexture(v);
    st.tex.delete(k);
  }
  return t;
}

/** A named scratch texture (made once; the caller uploads into it). */
export function fxNamedTexture(st: FxGl, name: string): WebGLTexture {
  const { gl } = st;
  let t = st.named.get(name);
  if (!t) {
    t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    st.named.set(name, t);
  }
  return t;
}

/** Sizes the shared canvas for a cw x ch render (it only grows). */
export function fxSize(st: FxGl, cw: number, ch: number): void {
  if (st.canvas.width < cw || st.canvas.height < ch) {
    st.canvas.width = Math.max(st.canvas.width, cw);
    st.canvas.height = Math.max(st.canvas.height, ch);
  }
}

/** Draws the rendered rect (canvas px, top-left origin of a cw x ch render) onto the 2D frame. */
export function fxComposite(st: FxGl, dst: Dst, W: number, H: number, cw: number, ch: number, r: { x0: number; y0: number; x1: number; y1: number }): void {
  const sw = r.x1 - r.x0;
  const sh = r.y1 - r.y0;
  if (sw <= 0 || sh <= 0) return;
  const fx = W / cw;
  const fy = H / ch;
  dst.save();
  dst.setTransform(1, 0, 0, 1, 0, 0);
  dst.globalAlpha = 1;
  dst.globalCompositeOperation = 'source-over';
  dst.imageSmoothingEnabled = true;
  dst.drawImage(st.canvas as CanvasImageSource, r.x0, st.canvas.height - ch + r.y0, sw, sh, r.x0 * fx, r.y0 * fy, sw * fx, sh * fy);
  dst.restore();
}

/** Canvas-px rects of CSS-px regions (k = canvas px per CSS px), clamped, with their union. */
export function fxRects(regions: Array<{ x0: number; y0: number; x1: number; y1: number }>, k: number, cw: number, ch: number) {
  let ux0 = cw;
  let uy0 = ch;
  let ux1 = 0;
  let uy1 = 0;
  const rects = regions.map((p) => {
    const x0 = Math.max(0, Math.floor(p.x0 * k));
    const y0 = Math.max(0, Math.floor(p.y0 * k));
    const x1 = Math.min(cw, Math.ceil(p.x1 * k));
    const y1 = Math.min(ch, Math.ceil(p.y1 * k));
    if (x1 > x0 && y1 > y0) {
      ux0 = Math.min(ux0, x0);
      uy0 = Math.min(uy0, y0);
      ux1 = Math.max(ux1, x1);
      uy1 = Math.max(uy1, y1);
    }
    return { x0, y0, x1, y1 };
  });
  return { rects, union: { x0: ux0, y0: uy0, x1: ux1, y1: uy1 } };
}

/** A piece's signed distance field as an R16F texture (made once per shape), LINEAR, clamped. */
export function fxFieldTexture(st: FxGl, shape: { field: Float32Array; width: number; height: number }): WebGLTexture {
  const { gl } = st;
  const hit = st.tex.get(shape.field);
  if (hit) {
    st.tex.delete(shape.field);
    st.tex.set(shape.field, hit);
    return hit;
  }
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, shape.width, shape.height, 0, gl.RED, gl.FLOAT, shape.field);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  st.tex.set(shape.field, t);
  while (st.tex.size > MAX_TEX) {
    const [k, v] = st.tex.entries().next().value as [object, WebGLTexture];
    gl.deleteTexture(v);
    st.tex.delete(k);
  }
  return t;
}
