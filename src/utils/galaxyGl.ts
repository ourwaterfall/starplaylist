/**
 * Galaxy particles on the GPU: ONE WebGL2 context for the whole app (an offscreen canvas, reused every
 * frame and resized only when the render size changes), running the React Bits "Galaxy" shader
 * unchanged (src/vendor/reactbits-galaxy/shader.ts) with the original's program variants (PALETTE /
 * REPEL / WARP #defines), each compiled once on first use. The caller draws the returned canvas into
 * the 2D frame. Null when WebGL2 is missing or fails (the caller then uses the CPU twin in galaxy.ts).
 *
 * Programs are compiled synchronously (the original compiles warp / repel variants in the background
 * and draws the base program until they are ready): a video frame must never depend on how fast a
 * shader compiled, or the preview and the export would differ.
 */
import { GALAXY_VERTEX, galaxyFragment } from '../vendor/reactbits-galaxy/shader';
import type { GalaxyFrame } from './galaxy';

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

interface Prog {
  program: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}
interface St {
  canvas: AnyCanvas;
  gl: WebGL2RenderingContext;
  vao: WebGLVertexArrayObject;
  buffer: WebGLBuffer;
  progs: Map<number, Prog | null>;
  lost: boolean;
}

let st: St | null = null;
let disabled = false;

function makeCanvas(): AnyCanvas | null {
  if (typeof document !== 'undefined') return document.createElement('canvas');
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(8, 8);
  return null;
}

/** The original's start() + finish(): compile, link, read every active uniform's location. */
function build(gl: WebGL2RenderingContext, palette: boolean, repel: boolean, warp: boolean): Prog | null {
  const program = gl.createProgram();
  const vertex = gl.createShader(gl.VERTEX_SHADER);
  const fragment = gl.createShader(gl.FRAGMENT_SHADER);
  if (!program || !vertex || !fragment) return null;
  gl.shaderSource(vertex, GALAXY_VERTEX);
  gl.shaderSource(fragment, galaxyFragment(palette, repel, warp));
  gl.compileShader(vertex);
  gl.compileShader(fragment);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.bindAttribLocation(program, 0, 'aPosition');
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    if (typeof console !== 'undefined') console.warn('galaxy shader:', gl.getShaderInfoLog(fragment) || gl.getProgramInfoLog(program));
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.deleteProgram(program);
    return null;
  }
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  const u: Record<string, WebGLUniformLocation | null> = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    if (info) u[info.name.replace('[0]', '')] = gl.getUniformLocation(program, info.name);
  }
  return { program, u };
}

const keyOf = (palette: boolean, repel: boolean, warp: boolean) => (palette ? 4 : 0) + (repel ? 2 : 0) + (warp ? 1 : 0);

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
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      // the 2D frame copies it right after the draw (and the export reads it back)
      preserveDrawingBuffer: true,
    }) as WebGL2RenderingContext | null;
    if (!gl) {
      disabled = true;
      return null;
    }
    // the original's full-screen triangle
    const buffer = gl.createBuffer()!;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    const s: St = { canvas, gl, vao, buffer, progs: new Map(), lost: false };
    (canvas as HTMLCanvasElement).addEventListener?.(
      'webglcontextlost',
      (e: Event) => {
        e.preventDefault();
        s.lost = true;
        if (st === s) st = null;
      },
      { once: true }
    );
    // the base program now: a shader problem shows here (and falls back), not halfway through an export
    const base = build(gl, false, false, false);
    if (!base) {
      disabled = true;
      return null;
    }
    s.progs.set(0, base);
    st = s;
    return s;
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('Galaxy particles: WebGL2 unavailable, using the CPU renderer:', e);
    disabled = true;
    return null;
  }
}

/** True when the galaxy's WebGL2 renderer works here. */
export function isGalaxyGlAvailable(): boolean {
  return Boolean(init());
}

/** Tests: forget the context (and the "disabled" flag). */
export function _resetGalaxyGl(): void {
  st = null;
  disabled = false;
}

function variant(s: St, palette: boolean, repel: boolean, warp: boolean): Prog | null {
  const key = keyOf(palette, repel, warp);
  if (!s.progs.has(key)) s.progs.set(key, build(s.gl, palette, repel, warp));
  return s.progs.get(key) ?? null;
}

/** Draws one frame (the original's render()) at w x h; returns the GL canvas, or null. */
export function renderGalaxyGl(f: GalaxyFrame, w: number, h: number): AnyCanvas | null {
  const s = init();
  if (!s) return null;
  try {
    const gl = s.gl;
    if (s.canvas.width !== w || s.canvas.height !== h) {
      s.canvas.width = w;
      s.canvas.height = h;
    }
    const base = variant(s, f.palette, false, false);
    if (!base) return null;
    const p = (f.repel || f.warped ? variant(s, f.palette, f.repel, f.warped) : null) ?? base;
    const u = p.u;
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(p.program);
    gl.bindVertexArray(s.vao);
    gl.uniform1f(u.uTime, f.time);
    gl.uniform2f(u.uResolution, w, h);
    gl.uniform2f(u.uFocal, f.focal[0], f.focal[1]);
    gl.uniform2f(u.uRotation, f.rotation[0], f.rotation[1]);
    gl.uniform1f(u.uGloss, f.gloss);
    gl.uniform1f(u.uDepth, f.depth);
    gl.uniform1f(u.uDensity, f.density);
    gl.uniform1f(u.uHueShift, f.hueShift);
    gl.uniform1f(u.uSpeed, f.speed);
    gl.uniform2f(u.uMouse, f.mouse[0], f.mouse[1]);
    gl.uniform1f(u.uStarGlow, f.starGlow);
    gl.uniform1f(u.uFlareGain, f.flareGain);
    gl.uniform1f(u.uSquash, f.squash);
    gl.uniform1f(u.uSaturation, f.saturation);
    gl.uniform1f(u.uMouseRepulsion, f.mouseRepulsion);
    gl.uniform1f(u.uTwinkleIntensity, f.twinkle);
    gl.uniform1f(u.uRotationAngle, f.angle);
    gl.uniform1f(u.uRepulsionStrength, f.repulsionStrength);
    gl.uniform1f(u.uMouseActiveFactor, f.mouseActive);
    gl.uniform1f(u.uAutoCenterRepulsion, f.autoCenterRepulsion);
    gl.uniform1i(u.uLayers, f.layers);
    gl.uniform3fv(u.uColors, f.colors);
    gl.uniform1i(u.uColorCount, f.colorCount);
    gl.uniform1f(u.uWarp, f.warp);
    gl.uniform1f(u.uReveal, f.reveal);
    gl.uniform1f(u.uMode, f.mode);
    gl.uniform3fv(u.uBackground, f.background);
    gl.uniform1f(u.uOpacity, f.opacity);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    return s.canvas;
  } catch {
    return null;
  }
}
