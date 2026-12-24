/**
 * Ice crystal 3D scene (interface only, never drawn into a video): the brand star as a faceted
 * glass solid with a few small sparkles and ice shards orbiting it, plus a drift of ice dust.
 *
 * Raw WebGL 1 (no library): ~30 triangles per object, two draw passes (back faces, then front
 * faces) so it reads as glass, and a fragment shader that fakes refraction with a tiny analytic
 * "studio" environment (three IORs for a hint of dispersion), a Fresnel rim and lit facet edges.
 * The caller owns the frame loop (CrystalScene.tsx), so this file is just maths + drawing.
 */

export type Mat4 = Float32Array;

export function mat4Identity(): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

/** out = a * b (column-major). `out` may alias neither input. */
export function mat4Multiply(a: Mat4, b: Mat4, out: Mat4 = new Float32Array(16)): Mat4 {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

export function mat4Perspective(fovy: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovy / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

/** Translation, then rotation Y·X·Z, then uniform scale. */
export function mat4Compose(tx: number, ty: number, tz: number, rx: number, ry: number, rz: number, s: number): Mat4 {
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  // R = Ry * Rx * Rz
  const m00 = cy * cz + sy * sx * sz;
  const m01 = -cy * sz + sy * sx * cz;
  const m02 = sy * cx;
  const m10 = cx * sz;
  const m11 = cx * cz;
  const m12 = -sx;
  const m20 = -sy * cz + cy * sx * sz;
  const m21 = sy * sz + cy * sx * cz;
  const m22 = cy * cx;
  const m = new Float32Array(16);
  m[0] = m00 * s; m[1] = m10 * s; m[2] = m20 * s;
  m[4] = m01 * s; m[5] = m11 * s; m[6] = m21 * s;
  m[8] = m02 * s; m[9] = m12 * s; m[10] = m22 * s;
  m[12] = tx; m[13] = ty; m[14] = tz; m[15] = 1;
  return m;
}

/** Upper-left 3×3 of a 4×4 (rotation part; the shader normalises, so uniform scale is fine). */
export function mat3FromMat4(m: Mat4, out: Float32Array = new Float32Array(9)): Float32Array {
  out[0] = m[0]; out[1] = m[1]; out[2] = m[2];
  out[3] = m[4]; out[4] = m[5]; out[5] = m[6];
  out[6] = m[8]; out[7] = m[9]; out[8] = m[10];
  return out;
}

export interface Mesh {
  /** xyz per vertex, non-indexed triangles */
  positions: Float32Array;
  /** flat face normal per vertex */
  normals: Float32Array;
  /** barycentric corner per vertex (for lit facet edges) */
  bary: Float32Array;
  count: number;
}

/**
 * A faceted star solid: a ring of `points` outer tips (radius `outer`) and inner notches
 * (radius `inner`) in the z = 0 plane, joined to a front apex (0, 0, depth) and a back apex
 * (0, 0, -depth). With `points` = 5 it is the brand star; 4 with a small inner radius is a
 * sparkle; equal radii give a bipyramid crystal.
 */
export function buildStar(points: number, outer: number, inner: number, depth: number): Mesh {
  const ring: Array<[number, number]> = [];
  const n = Math.max(3, Math.round(points));
  for (let i = 0; i < n * 2; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / n;
    const rad = i % 2 === 0 ? outer : inner;
    ring.push([Math.cos(a) * rad, Math.sin(a) * rad]);
  }
  const tris: number[][] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    tris.push([0, 0, depth, a[0], a[1], 0, b[0], b[1], 0]);
    tris.push([0, 0, -depth, b[0], b[1], 0, a[0], a[1], 0]);
  }
  const count = tris.length * 3;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const bary = new Float32Array(count * 3);
  tris.forEach((t, ti) => {
    const ux = t[3] - t[0], uy = t[4] - t[1], uz = t[5] - t[2];
    const vx = t[6] - t[0], vy = t[7] - t[1], vz = t[8] - t[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    for (let k = 0; k < 3; k++) {
      const o = (ti * 3 + k) * 3;
      positions[o] = t[k * 3];
      positions[o + 1] = t[k * 3 + 1];
      positions[o + 2] = t[k * 3 + 2];
      normals[o] = nx;
      normals[o + 1] = ny;
      normals[o + 2] = nz;
      bary[o + k] = 1;
    }
  });
  return { positions, normals, bary, count };
}

/**
 * The brand star as a cut gem: a bevelled 5-point solid with a raised front crown (apex at
 * `depth`), a polished side wall `thick` deep all the way round, and a shallower back pavilion.
 * Flat facets (cut glass), every face wound counter-clockwise from outside.
 */
export function buildGemStar(points: number, outer: number, inner: number, depth: number, thick: number, backDepth = depth * 0.7): Mesh {
  const n = Math.max(3, Math.round(points));
  const ring: Array<[number, number]> = [];
  for (let i = 0; i < n * 2; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / n;
    const rad = i % 2 === 0 ? outer : inner;
    ring.push([Math.cos(a) * rad, Math.sin(a) * rad]);
  }
  const tris: number[][] = [];
  const zf = thick / 2;
  const zb = -thick / 2;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    // crown
    tris.push([0, 0, depth, a[0], a[1], zf, b[0], b[1], zf]);
    // pavilion
    tris.push([0, 0, -backDepth, b[0], b[1], zb, a[0], a[1], zb]);
    // side wall (two triangles)
    tris.push([a[0], a[1], zf, a[0], a[1], zb, b[0], b[1], zb]);
    tris.push([a[0], a[1], zf, b[0], b[1], zb, b[0], b[1], zf]);
  }
  const count = tris.length * 3;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const bary = new Float32Array(count * 3);
  tris.forEach((t, ti) => {
    const ux = t[3] - t[0], uy = t[4] - t[1], uz = t[5] - t[2];
    const vx = t[6] - t[0], vy = t[7] - t[1], vz = t[8] - t[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    for (let k = 0; k < 3; k++) {
      const o = (ti * 3 + k) * 3;
      positions[o] = t[k * 3];
      positions[o + 1] = t[k * 3 + 1];
      positions[o + 2] = t[k * 3 + 2];
      normals[o] = nx;
      normals[o + 1] = ny;
      normals[o + 2] = nz;
      bary[o + k] = 1;
    }
  });
  return { positions, normals, bary, count };
}

/** Where the star's tips are (model space), for the glints that flare on them. */
export function starTips(points: number, outer: number): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = [];
  for (let i = 0; i < points; i++) {
    const a = Math.PI / 2 + (i * 2 * Math.PI) / points;
    out.push([Math.cos(a) * outer, Math.sin(a) * outer, 0]);
  }
  return out;
}

/**
 * The star's pose at time t: it faces you, breathes a gentle sway (never more than ~20 deg, so it
 * always reads as a star and never as a sliver), and every 9 s makes one smooth full turn
 * (ease in-out over 1.8 s) so the light runs across every facet. Exported for tests.
 */
export function starPose(t: number, spinBoost = 0): { rx: number; ry: number; rz: number; y: number } {
  const period = 9;
  const turn = 1.8;
  const local = ((t - 3) % period + period) % period;
  let spin = 0;
  if (t >= 3 && local < turn) {
    const p = local / turn;
    spin = (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2) * Math.PI * 2;
  }
  const ry = Math.sin(t * 0.55) * 0.3 + Math.sin(t * 0.21 + 1) * 0.08 + spin + spinBoost;
  const rx = -0.06 + Math.sin(t * 0.37) * 0.12;
  const rz = Math.sin(t * 0.29) * 0.05;
  const y = Math.sin(t * 0.9) * 0.045;
  return { rx, ry, rz, y };
}

export type CrystalVariant = 'hero' | 'badge';

interface SceneObject {
  mesh: 'star' | 'sparkle' | 'shard';
  orbit: number;
  phase: number;
  speed: number;
  height: number;
  scale: number;
  spin: number;
}

/** The objects in each variant (deterministic, so screenshots and tests are stable). */
export function sceneObjects(variant: CrystalVariant): SceneObject[] {
  const objs: SceneObject[] = [{ mesh: 'star', orbit: 0, phase: 0, speed: 0, height: 0, scale: 1, spin: 0.32 }];
  if (variant === 'hero') {
    objs.push(
      { mesh: 'sparkle', orbit: 1.55, phase: 0.4, speed: 0.22, height: 0.75, scale: 0.24, spin: 0.9 },
      { mesh: 'sparkle', orbit: 1.7, phase: 2.6, speed: 0.18, height: -0.55, scale: 0.19, spin: -0.7 },
      { mesh: 'sparkle', orbit: 1.55, phase: 4.4, speed: 0.25, height: 0.15, scale: 0.15, spin: 1.1 },
      { mesh: 'shard', orbit: 1.85, phase: 1.5, speed: 0.15, height: -0.15, scale: 0.22, spin: 0.5 },
      { mesh: 'shard', orbit: 1.7, phase: 3.5, speed: 0.2, height: 0.5, scale: 0.18, spin: -0.6 },
      { mesh: 'shard', orbit: 1.9, phase: 5.4, speed: 0.13, height: -0.8, scale: 0.15, spin: 0.8 }
    );
  } else {
    objs.push(
      { mesh: 'sparkle', orbit: 1.5, phase: 0.6, speed: 0.3, height: 0.55, scale: 0.2, spin: 1 },
      { mesh: 'sparkle', orbit: 1.6, phase: 3.6, speed: 0.26, height: -0.45, scale: 0.15, spin: -0.8 }
    );
  }
  return objs;
}

const VERT = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec3 aBary;
uniform mat4 uModelView;
uniform mat4 uProj;
uniform mat3 uNormalMat;
varying vec3 vN;
varying vec3 vV;
varying vec3 vB;
void main() {
  vec4 v = uModelView * vec4(aPos, 1.0);
  vN = uNormalMat * aNormal;
  vV = -v.xyz;
  vB = aBary;
  gl_Position = uProj * v;
}`;

const FRAG = `
precision mediump float;
varying vec3 vN;
varying vec3 vV;
varying vec3 vB;
uniform vec3 uIce;
uniform vec3 uSky;
uniform vec3 uDeep;
uniform float uAlpha;
uniform float uEdge;
uniform float uSweep;
vec3 env(vec3 d) {
  float y = d.y;
  vec3 c = mix(uDeep * 0.06, uDeep * 0.5, smoothstep(-1.0, 0.2, y));
  c = mix(c, uSky * 0.9, smoothstep(0.0, 0.9, y) * 0.7);
  // studio: a tall softbox upper left, a strip light right, a warm-white kicker below
  float box = smoothstep(0.78, 0.97, 1.0 - abs(d.x + 0.42)) * smoothstep(-0.05, 0.55, y);
  float box2 = smoothstep(0.92, 0.995, 1.0 - abs(d.x - 0.62)) * smoothstep(-0.25, 0.45, y);
  float kick = smoothstep(0.9, 1.0, 1.0 - abs(d.x - 0.1)) * smoothstep(-0.2, -0.75, y);
  c += vec3(1.0) * box * 1.05 + uIce * box2 * 0.6 + vec3(1.0, 0.96, 0.9) * kick * 0.35;
  // the horizon
  c += uIce * exp(-abs(y + 0.04) * 13.0) * 0.5;
  return c;
}
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(vV);
  if (!gl_FrontFacing) N = -N;
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fres = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
  vec3 refl = env(reflect(-V, N));
  // dispersion: three IORs
  vec3 tr = refract(-V, N, 0.62);
  vec3 tg = refract(-V, N, 0.66);
  vec3 tb = refract(-V, N, 0.71);
  vec3 refr = vec3(env(tr).r, env(tg).g, env(tb).b);
  refr = mix(refr, refr * uIce, 0.4) * 1.3 + uDeep * 0.14;
  vec3 L = normalize(vec3(-0.45, 0.8, 0.55));
  float spec = pow(max(dot(N, normalize(L + V)), 0.0), 90.0);
  float spec2 = pow(max(dot(N, normalize(normalize(vec3(0.7, -0.2, 0.6)) + V)), 0.0), 45.0);
  vec3 col = mix(refr * 0.92, refl, 0.25 + 0.7 * fres) + spec * 1.4 + spec2 * uSky * 0.55 + pow(1.0 - ndv, 2.2) * uSky * 0.4;
  // a diagonal light sweep that crosses the whole star now and then (screen space, "/" lean)
  vec2 sp = gl_FragCoord.xy;
  float band = (sp.x + sp.y * 0.42) * 0.0019 - uSweep;
  float sw = exp(-band * band * 90.0) * step(-1.0, uSweep);
  col += vec3(1.0) * sw * 0.85;
  float e = 1.0 - smoothstep(0.0, 0.04, min(min(vB.x, vB.y), vB.z));
  col += uIce * e * uEdge * (0.7 + 0.6 * sw);
  float a = clamp(mix(0.6, 0.97, pow(1.0 - ndv, 2.0)) + e * 0.25 + spec * 0.45 + sw * 0.2, 0.0, 1.0) * uAlpha;
  gl_FragColor = vec4(col * a, a);
}`;

const FLARE_VERT = `
attribute vec4 aFlare;
uniform mat4 uProj;
uniform float uSize;
varying float vA;
void main() {
  gl_Position = uProj * vec4(aFlare.xyz, 1.0);
  gl_PointSize = uSize * (0.4 + aFlare.w);
  vA = aFlare.w;
}`;

const FLARE_FRAG = `
precision mediump float;
uniform vec3 uIce;
varying float vA;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d);
  // a four-ray star flare with a soft core
  float rays = exp(-abs(d.x) * 60.0) * exp(-abs(d.y) * 4.0) + exp(-abs(d.y) * 60.0) * exp(-abs(d.x) * 4.0);
  float core = exp(-r * r * 140.0);
  float a = clamp((rays * 0.9 + core) * vA, 0.0, 1.0) * smoothstep(0.5, 0.3, r);
  gl_FragColor = vec4(mix(uIce, vec3(1.0), 0.6) * a, a);
}`;

const DUST_VERT = `
attribute vec3 aSeed;
uniform float uTime;
uniform mat4 uProj;
uniform mat4 uView;
uniform float uSize;
varying float vA;
void main() {
  float a = aSeed.x * 6.2831 + uTime * (0.03 + aSeed.z * 0.05);
  float r = 1.5 + aSeed.y * 2.6;
  vec3 p = vec3(cos(a) * r, (aSeed.z - 0.5) * 3.6 + sin(uTime * 0.25 + aSeed.x * 9.0) * 0.18, sin(a) * r);
  vec4 v = uView * vec4(p, 1.0);
  gl_Position = uProj * v;
  float near = clamp((8.0 + v.z) / 5.0, 0.0, 1.0);
  gl_PointSize = uSize * (0.6 + near * 1.6);
  vA = (0.25 + 0.75 * near) * (0.55 + 0.45 * sin(uTime * (0.7 + aSeed.y) + aSeed.x * 20.0));
}`;

const DUST_FRAG = `
precision mediump float;
uniform vec3 uIce;
varying float vA;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float f = smoothstep(0.5, 0.0, length(d));
  float a = f * f * vA * 0.75;
  gl_FragColor = vec4(uIce * a, a);
}`;

export interface CrystalColors {
  ice: [number, number, number];
  sky: [number, number, number];
  deep: [number, number, number];
}

export interface CrystalFrame {
  /** seconds */
  t: number;
  /** camera parallax, -1..1 each (pointer / device tilt) */
  tiltX: number;
  tiltY: number;
  /** extra spin of the star (radians), from a tap */
  spinBoost: number;
}

export interface CrystalRenderer {
  resize(cssW: number, cssH: number, dpr: number): void;
  render(f: CrystalFrame): void;
  setColors(c: CrystalColors): void;
  dispose(): void;
}

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type);
  if (!s) throw new Error('shader');
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(`crystal shader: ${log}`);
  }
  return s;
}

function program(gl: WebGLRenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram();
  if (!p) throw new Error('program');
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`crystal link: ${gl.getProgramInfoLog(p)}`);
  return p;
}

/** Parse "#rrggbb" / "rgb(r, g, b)" / "r, g, b" into 0..1 floats. */
export function parseColor(input: string, fallback: [number, number, number]): [number, number, number] {
  const s = (input || '').trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(s);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const nums = s.match(/-?\d+(\.\d+)?/g);
  if (nums && nums.length >= 3) {
    const v = nums.slice(0, 3).map((x) => Math.min(255, Math.max(0, Number(x))) / 255);
    return [v[0], v[1], v[2]];
  }
  return fallback;
}

/** Creates the renderer, or returns null when WebGL is not available (the caller draws the SVG star). */
export function createCrystalRenderer(canvas: HTMLCanvasElement, variant: CrystalVariant, colors: CrystalColors): CrystalRenderer | null {
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'low-power', preserveDrawingBuffer: false }) as WebGLRenderingContext | null;
  } catch {
    gl = null;
  }
  if (!gl) return null;
  const g = gl;
  let prog: WebGLProgram;
  let dustProg: WebGLProgram;
  let flareProg: WebGLProgram;
  try {
    prog = program(g, VERT, FRAG);
    dustProg = program(g, DUST_VERT, DUST_FRAG);
    flareProg = program(g, FLARE_VERT, FLARE_FRAG);
  } catch {
    return null;
  }

  const meshes = {
    star: buildGemStar(5, 1, 0.47, 0.34, 0.16, 0.22),
    sparkle: buildStar(4, 1, 0.2, 0.16),
    shard: buildStar(6, 0.42, 0.42, 1),
  };
  const buffers: Record<string, { pos: WebGLBuffer; nrm: WebGLBuffer; bry: WebGLBuffer; count: number }> = {};
  for (const [k, m] of Object.entries(meshes)) {
    const mk = (data: Float32Array) => {
      const b = g.createBuffer()!;
      g.bindBuffer(g.ARRAY_BUFFER, b);
      g.bufferData(g.ARRAY_BUFFER, data, g.STATIC_DRAW);
      return b;
    };
    buffers[k] = { pos: mk(m.positions), nrm: mk(m.normals), bry: mk(m.bary), count: m.count };
  }
  const DUST = variant === 'hero' ? 90 : 36;
  const seeds = new Float32Array(DUST * 3);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < seeds.length; i++) seeds[i] = rnd();
  const dustBuf = g.createBuffer()!;
  g.bindBuffer(g.ARRAY_BUFFER, dustBuf);
  g.bufferData(g.ARRAY_BUFFER, seeds, g.STATIC_DRAW);

  const loc = {
    pos: g.getAttribLocation(prog, 'aPos'),
    nrm: g.getAttribLocation(prog, 'aNormal'),
    bry: g.getAttribLocation(prog, 'aBary'),
    mv: g.getUniformLocation(prog, 'uModelView'),
    proj: g.getUniformLocation(prog, 'uProj'),
    nm: g.getUniformLocation(prog, 'uNormalMat'),
    ice: g.getUniformLocation(prog, 'uIce'),
    sky: g.getUniformLocation(prog, 'uSky'),
    deep: g.getUniformLocation(prog, 'uDeep'),
    alpha: g.getUniformLocation(prog, 'uAlpha'),
    edge: g.getUniformLocation(prog, 'uEdge'),
    sweep: g.getUniformLocation(prog, 'uSweep'),
  };
  const floc = {
    flare: g.getAttribLocation(flareProg, 'aFlare'),
    proj: g.getUniformLocation(flareProg, 'uProj'),
    size: g.getUniformLocation(flareProg, 'uSize'),
    ice: g.getUniformLocation(flareProg, 'uIce'),
  };
  const TIPS = starTips(5, 1);
  const flareData = new Float32Array(TIPS.length * 4);
  const flareBuf = g.createBuffer()!;
  const dloc = {
    seed: g.getAttribLocation(dustProg, 'aSeed'),
    time: g.getUniformLocation(dustProg, 'uTime'),
    proj: g.getUniformLocation(dustProg, 'uProj'),
    view: g.getUniformLocation(dustProg, 'uView'),
    size: g.getUniformLocation(dustProg, 'uSize'),
    ice: g.getUniformLocation(dustProg, 'uIce'),
  };

  const objs = sceneObjects(variant);
  let cols = colors;
  let aspect = 1;
  let pxScale = 1;
  const nm = new Float32Array(9);
  const mv = new Float32Array(16);

  const bindMesh = (key: string) => {
    const b = buffers[key];
    g.bindBuffer(g.ARRAY_BUFFER, b.pos);
    g.enableVertexAttribArray(loc.pos);
    g.vertexAttribPointer(loc.pos, 3, g.FLOAT, false, 0, 0);
    g.bindBuffer(g.ARRAY_BUFFER, b.nrm);
    g.enableVertexAttribArray(loc.nrm);
    g.vertexAttribPointer(loc.nrm, 3, g.FLOAT, false, 0, 0);
    g.bindBuffer(g.ARRAY_BUFFER, b.bry);
    g.enableVertexAttribArray(loc.bry);
    g.vertexAttribPointer(loc.bry, 3, g.FLOAT, false, 0, 0);
    return b.count;
  };

  return {
    resize(cssW, cssH, dpr) {
      const w = Math.max(1, Math.round(cssW * dpr));
      const h = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      aspect = w / h;
      pxScale = dpr;
      g.viewport(0, 0, w, h);
    },
    setColors(c) {
      cols = c;
    },
    render({ t, tiltX, tiltY, spinBoost }) {
      g.clearColor(0, 0, 0, 0);
      g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
      g.enable(g.BLEND);
      g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
      g.disable(g.DEPTH_TEST);
      g.enable(g.CULL_FACE);

      // fit: keep the whole star (and its orbit) in frame on tall and wide canvases
      const span = variant === 'hero' ? 2.2 : 1.75;
      const fovy = 0.62;
      const dist = (span / Math.tan(fovy / 2)) / Math.min(1, aspect);
      const proj = mat4Perspective(fovy, aspect, 0.1, 60);
      const view = mat4Compose(0, 0, -dist, tiltY * 0.22, tiltX * 0.32, 0, 1);

      // dust first (behind everything)
      g.useProgram(dustProg);
      g.bindBuffer(g.ARRAY_BUFFER, dustBuf);
      g.enableVertexAttribArray(dloc.seed);
      g.vertexAttribPointer(dloc.seed, 3, g.FLOAT, false, 0, 0);
      g.uniform1f(dloc.time, t);
      g.uniformMatrix4fv(dloc.proj, false, proj);
      g.uniformMatrix4fv(dloc.view, false, view);
      g.uniform1f(dloc.size, (variant === 'hero' ? 3.2 : 2.4) * pxScale);
      g.uniform3fv(dloc.ice, cols.ice);
      g.drawArrays(g.POINTS, 0, DUST);
      g.disableVertexAttribArray(dloc.seed);

      g.useProgram(prog);
      g.uniformMatrix4fv(loc.proj, false, proj);
      g.uniform3fv(loc.ice, cols.ice);
      g.uniform3fv(loc.sky, cols.sky);
      g.uniform3fv(loc.deep, cols.deep);
      // the light sweep: every 6 s a soft band crosses the star in ~1.1 s (-1 = off)
      {
        const per = 6;
        const loc6 = ((t - 1.2) % per + per) % per;
        const dur = 1.1;
        const w = canvas.width + canvas.height * 0.42;
        g.uniform1f(loc.sweep, t >= 1.2 && loc6 < dur ? ((loc6 / dur) * 1.3 - 0.15) * w * 0.0019 : -2);
      }

      // far objects first so near ones paint over them
      const placed = objs.map((o) => {
        if (o.mesh === 'star') {
          // faces you with a gentle sway, a smooth full turn every 9 s; a tap spins it round
          const ps = starPose(t, spinBoost);
          const model = mat4Compose(0, ps.y, 0, ps.rx, ps.ry, ps.rz, o.scale);
          return { o, model, z: 0 };
        }
        const a = o.phase + t * o.speed;
        const x = Math.cos(a) * o.orbit;
        const z = Math.sin(a) * o.orbit * 0.7;
        const y = o.height + Math.sin(t * 0.8 + o.phase) * 0.12;
        const rx = o.mesh === 'shard' ? Math.PI / 2 + Math.sin(t * 0.5 + o.phase) * 0.4 : Math.sin(t * 0.6 + o.phase) * 0.5;
        const model = mat4Compose(x, y, z, rx, t * o.spin + o.phase, o.phase, o.scale);
        return { o, model, z };
      });
      placed.sort((a, b) => a.z - b.z);
      for (const p of placed) {
        mat4Multiply(view, p.model, mv);
        mat3FromMat4(mv, nm);
        g.uniformMatrix4fv(loc.mv, false, mv);
        g.uniformMatrix3fv(loc.nm, false, nm);
        const count = bindMesh(p.o.mesh);
        const far = p.z < -0.3 ? 0.6 : 1;
        // back faces: the far inside of the glass, dim
        g.cullFace(g.FRONT);
        g.uniform1f(loc.alpha, 0.42 * far);
        g.uniform1f(loc.edge, 0.35);
        g.drawArrays(g.TRIANGLES, 0, count);
        // front faces
        g.cullFace(g.BACK);
        g.uniform1f(loc.alpha, 0.92 * far);
        g.uniform1f(loc.edge, 0.75);
        g.drawArrays(g.TRIANGLES, 0, count);
      }
      g.disableVertexAttribArray(loc.pos);
      g.disableVertexAttribArray(loc.nrm);
      g.disableVertexAttribArray(loc.bry);

      // glints flaring on the star's tips, one after another, brightest when the tip faces the light
      const starP = placed.find((p) => p.o.mesh === 'star');
      if (starP) {
        mat4Multiply(view, starP.model, mv);
        let any = false;
        TIPS.forEach((tp, i) => {
          const x = mv[0] * tp[0] + mv[4] * tp[1] + mv[8] * tp[2] + mv[12];
          const y = mv[1] * tp[0] + mv[5] * tp[1] + mv[9] * tp[2] + mv[13];
          const z = mv[2] * tp[0] + mv[6] * tp[1] + mv[10] * tp[2] + mv[14];
          const ph = (t * 0.55 + i * 0.37) % 1;
          const pulse = Math.pow(Math.max(0, Math.sin(ph * Math.PI)), 14);
          flareData[i * 4] = x;
          flareData[i * 4 + 1] = y;
          flareData[i * 4 + 2] = z + 0.05;
          flareData[i * 4 + 3] = pulse;
          if (pulse > 0.01) any = true;
        });
        if (any) {
          g.useProgram(flareProg);
          g.bindBuffer(g.ARRAY_BUFFER, flareBuf);
          g.bufferData(g.ARRAY_BUFFER, flareData, g.DYNAMIC_DRAW);
          g.enableVertexAttribArray(floc.flare);
          g.vertexAttribPointer(floc.flare, 4, g.FLOAT, false, 0, 0);
          g.uniformMatrix4fv(floc.proj, false, proj);
          g.uniform1f(floc.size, (variant === 'hero' ? 46 : 30) * pxScale);
          g.uniform3fv(floc.ice, cols.ice);
          g.blendFunc(g.ONE, g.ONE);
          g.drawArrays(g.POINTS, 0, TIPS.length);
          g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
          g.disableVertexAttribArray(floc.flare);
        }
      }
    },
    dispose() {
      for (const b of Object.values(buffers)) {
        g.deleteBuffer(b.pos);
        g.deleteBuffer(b.nrm);
        g.deleteBuffer(b.bry);
      }
      g.deleteBuffer(dustBuf);
      g.deleteBuffer(flareBuf);
      g.deleteProgram(flareProg);
      g.deleteProgram(prog);
      g.deleteProgram(dustProg);
    },
  };
}
