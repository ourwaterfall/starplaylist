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

export type CrystalVariant = 'hero' | 'badge';

/** Seconds per star cycle: a sway facing the viewer, then one eased full turn. */
export const STAR_CYCLE = 8;
const SPIN_SHARE = 0.3;

/** The star's yaw (radians) at time `t`: mostly facing front, one smooth 360° turn per cycle. */
export function starSpin(t: number): number {
  const cycle = Math.floor(t / STAR_CYCLE);
  const p = (t / STAR_CYCLE) - cycle;
  const s = Math.max(0, (p - (1 - SPIN_SHARE)) / SPIN_SHARE);
  // ease in-out (cubic) so the turn starts and lands softly
  const e = s < 0.5 ? 4 * s * s * s : 1 - Math.pow(-2 * s + 2, 3) / 2;
  return (cycle + e) * Math.PI * 2 + Math.sin(t * 0.85) * 0.42 * (1 - Math.sin(Math.PI * s));
}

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

/**
 * Glass shading. With `OES_standard_derivatives` the facet edges are drawn with `fwidth`, so every
 * edge is the same ~1 px anti-aliased line whatever the triangle's size (the old barycentric
 * threshold made long thin faces draw fat, jagged edges and tiny faces none at all).
 */
function fragSource(derivatives: boolean): string {
  return `${derivatives ? '#extension GL_OES_standard_derivatives : enable\n' : ''}precision mediump float;
varying vec3 vN;
varying vec3 vV;
varying vec3 vB;
uniform vec3 uIce;
uniform vec3 uSky;
uniform vec3 uDeep;
uniform float uAlpha;
uniform float uEdge;
uniform float uBack;
vec3 env(vec3 d) {
  float y = d.y;
  vec3 c = mix(uDeep * 0.06, uDeep * 0.5, smoothstep(-1.0, 0.2, y));
  c = mix(c, uSky * 0.9, smoothstep(0.05, 0.85, y) * 0.7);
  // a tall softbox to the upper left and a thin strip light to the right
  float box = smoothstep(0.80, 0.97, 1.0 - abs(d.x + 0.42)) * smoothstep(0.0, 0.5, y);
  float box2 = smoothstep(0.93, 0.995, 1.0 - abs(d.x - 0.62)) * smoothstep(-0.2, 0.4, y);
  c += vec3(1.0) * box * 0.9 + uIce * box2 * 0.55;
  c += uIce * exp(-abs(y + 0.05) * 14.0) * 0.4;
  return c;
}
float edgeMask() {
  float m = min(min(vB.x, vB.y), vB.z);
${derivatives
    ? '  float w = max(fwidth(m), 1e-4);\n  return 1.0 - smoothstep(w * 0.35, w * 1.35, m);'
    : '  return 1.0 - smoothstep(0.012, 0.03, m);'}
}
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(vV);
  if (!gl_FrontFacing) N = -N;
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fres = pow(1.0 - ndv, 2.2);
  vec3 refl = env(reflect(-V, N));
  vec3 tr = refract(-V, N, 0.64);
  vec3 tg = refract(-V, N, 0.67);
  vec3 tb = refract(-V, N, 0.70);
  vec3 refr = vec3(env(tr).r, env(tg).g, env(tb).b);
  refr = mix(refr, refr * uIce, 0.4) * 1.1 + uDeep * 0.1;
  // three lights so each facet reads as its own plane: a cool key, a soft fill, an ice rim
  vec3 L1 = normalize(vec3(-0.5, 0.75, 0.6));
  vec3 L2 = normalize(vec3(0.7, -0.15, 0.45));
  vec3 L3 = normalize(vec3(0.1, 0.4, -0.9));
  float d1 = max(dot(N, L1), 0.0);
  float d2 = max(dot(N, L2), 0.0);
  float d3 = max(dot(N, L3), 0.0);
  float spec = pow(max(dot(N, normalize(L1 + V)), 0.0), 90.0);
  float spec2 = pow(max(dot(N, normalize(L2 + V)), 0.0), 36.0);
  vec3 body = uDeep * 0.16 + uSky * (d1 * 0.62 + d2 * 0.2) + uIce * (pow(d1, 3.0) * 0.55 + d3 * 0.3);
  vec3 col = mix(body * 0.8 + refr * 0.32, refl, 0.14 + 0.6 * fres);
  col += vec3(1.0) * spec * 1.6 + uIce * spec2 * 0.45 + uSky * fres * 0.4;
  float e = edgeMask();
  col += mix(uIce, vec3(1.0), 0.35) * e * uEdge;
  col = col / (1.0 + col * 0.18); // soft shoulder so highlights never clip to flat white
  float a = clamp(mix(uBack > 0.5 ? 0.5 : 0.9, 1.0, fres) + e * 0.2 + spec * 0.3, 0.0, 1.0) * uAlpha;
  gl_FragColor = vec4(col * a, a);
}`;
}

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
    // a depth buffer is required: the star is not convex, so its faces must be depth-sorted
    gl = canvas.getContext('webgl', { alpha: true, antialias: true, depth: true, stencil: false, premultipliedAlpha: true, powerPreference: 'low-power', preserveDrawingBuffer: false }) as WebGLRenderingContext | null;
  } catch {
    gl = null;
  }
  if (!gl) return null;
  const g = gl;
  let prog: WebGLProgram;
  let dustProg: WebGLProgram;
  try {
    const derivatives = !!g.getExtension('OES_standard_derivatives');
    prog = program(g, VERT, fragSource(derivatives));
    dustProg = program(g, DUST_VERT, DUST_FRAG);
  } catch {
    return null;
  }

  const meshes = {
    star: buildStar(5, 1, 0.47, 0.42),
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
    back: g.getUniformLocation(prog, 'uBack'),
  };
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
      g.clearDepth(1);
      g.depthMask(true);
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

      // far objects first; one shared depth buffer, so a shard passing behind the star is hidden by it
      g.enable(g.DEPTH_TEST);
      const placed = objs.map((o) => {
        if (o.mesh === 'star') {
          // faces you, swaying so the facets catch the light, then every ~8 s turns once all the
          // way round on an eased spin (so it is never caught edge-on for long); a tap adds a spin
          const ry = starSpin(t) + spinBoost;
          const model = mat4Compose(0, Math.sin(t * 0.9) * 0.05, 0, -0.1 + Math.sin(t * 0.42) * 0.16, ry, Math.sin(t * 0.3) * 0.06, o.scale);
          return { o, model, z: 0 };
        }
        const a = o.phase + t * o.speed;
        const x = Math.cos(a) * o.orbit;
        const z = Math.sin(a) * o.orbit * 0.7;
        // the orbit ring is tilted, so a satellite dips below the star as it swings in front of it
        const y = o.height + Math.sin(t * 0.8 + o.phase) * 0.12 - Math.sin(a) * o.orbit * 0.32;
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
        const far = p.z < -0.3 ? 0.65 : 1;
        // Each side is drawn in two steps: depth only, then colour where the depth matches, so only
        // the nearest face of that side shows (no far tip bleeding through a near one, which is
        // what made the old star look sheared and full of crossing lines).
        for (const side of [0, 1]) {
          g.cullFace(side === 0 ? g.FRONT : g.BACK);
          g.colorMask(false, false, false, false);
          g.depthMask(true);
          g.depthFunc(g.LESS);
          g.drawArrays(g.TRIANGLES, 0, count);
          g.colorMask(true, true, true, true);
          g.depthMask(false);
          g.depthFunc(g.LEQUAL);
          // back faces: the far inside of the glass, dim, with faint edges; front faces: the surface
          g.uniform1f(loc.alpha, (side === 0 ? 0.34 : 0.96) * far);
          g.uniform1f(loc.edge, side === 0 ? 0.08 : 0.42);
          g.uniform1f(loc.back, side === 0 ? 1 : 0);
          g.drawArrays(g.TRIANGLES, 0, count);
        }
      }
      g.depthMask(true);
      g.disable(g.DEPTH_TEST);
    },
    dispose() {
      for (const b of Object.values(buffers)) {
        g.deleteBuffer(b.pos);
        g.deleteBuffer(b.nrm);
        g.deleteBuffer(b.bry);
      }
      g.deleteBuffer(dustBuf);
      g.deleteProgram(prog);
      g.deleteProgram(dustProg);
    },
  };
}
