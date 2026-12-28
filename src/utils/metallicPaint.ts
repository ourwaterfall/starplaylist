/**
 * Metallic paint (ourplaylist v2, 2026-12-27): the MetallicPaint component's shape preprocessing and
 * its Canvas 2D stand-in.
 *
 * Preprocessing is the source's processShape: the shape's mask on a working grid (WORKING_SIZE on the
 * short side), a Poisson "relax" (40 red / black SOR sweeps, omega 1.9, source 0.01) inside it, the
 * field normalised by its peak into a depth (white at the edge, dark in the middle), scaled back up
 * to the mask with smoothing and packed as R = depth, G = the mask's alpha (opacity), B = A = 255.
 *
 * Caching (so text that does not change is not recomputed): the whole packed image by a hash of the
 * mask; and, inside it, each 4-connected piece of the working mask (a letter, a symbol) by a hash of
 * its own cells, since the relax never crosses between pieces. A lyric line revealing word by word
 * only relaxes the new word. The peak is the largest over all pieces, as the source's global peak.
 * Deviation: the working grid is capped at WORK_BUDGET cells (the source has no cap and works off the
 * main thread in slices); a wide lyric line gets a short side under 512.
 */

export const WORKING_SIZE = 512;
/** Working-grid cap (cells), the same in the preview and the export so a frame computes the same. */
export const WORK_BUDGET = 160_000;

export interface MetalMask {
  alpha: Uint8Array;
  w: number;
  h: number;
}

export interface MetalImage {
  /** RGBA, w x h: R = depth (255 at the edge), G = opacity, B = A = 255. */
  data: Uint8Array;
  w: number;
  h: number;
  /** Bounds of the opaque pixels [x0, y0, x1, y1] (x1 < x0 when empty). */
  bounds: [number, number, number, number];
  key: number;
}

// ---- hashing / caches ------------------------------------------------------------------------------

function hashCells(get: (i: number) => number, n: number, salt: number): number {
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < n; i++) {
    h ^= get(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

class Lru<K, V> {
  private m = new Map<K, V>();
  constructor(private max: number) {}
  get(k: K): V | undefined {
    const v = this.m.get(k);
    if (v !== undefined) {
      this.m.delete(k);
      this.m.set(k, v);
    }
    return v;
  }
  set(k: K, v: V): void {
    this.m.set(k, v);
    while (this.m.size > this.max) this.m.delete(this.m.keys().next().value as K);
  }
  get size() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
}

const imageCache = new Lru<string, MetalImage>(24);
const pieceCache = new Lru<string, Float32Array>(600);
/** Counters for tests: how many pieces were relaxed and how many images built. */
export const metalStats = { relaxed: 0, built: 0 };
export function clearMetalCaches(): void {
  imageCache.clear();
  pieceCache.clear();
}

// ---- working mask ----------------------------------------------------------------------------------

/** The source's working size: short side WORKING_SIZE, capped to WORK_BUDGET cells. */
export function workSize(w: number, h: number): { ww: number; wh: number } {
  let fit = WORKING_SIZE / Math.min(w, h);
  let ww = Math.max(2, Math.round(w * fit));
  let wh = Math.max(2, Math.round(h * fit));
  if (ww * wh > WORK_BUDGET) {
    fit *= Math.sqrt(WORK_BUDGET / (ww * wh));
    ww = Math.max(2, Math.round(w * fit));
    wh = Math.max(2, Math.round(h * fit));
  }
  return { ww, wh };
}

/** The mask on the working grid: 1 where the smoothed alpha is > 0 (the source's drawImage + alpha > 0). */
function workMask(m: MetalMask, ww: number, wh: number): Uint8Array {
  const out = new Uint8Array(ww * wh);
  const sx = m.w / ww;
  const sy = m.h / wh;
  if (sx > 1 || sy > 1) {
    // downscale: any coverage in the cell's footprint
    for (let y = 0; y < wh; y++) {
      const y0 = Math.floor(y * sy);
      const y1 = Math.min(m.h, Math.max(y0 + 1, Math.ceil((y + 1) * sy)));
      for (let x = 0; x < ww; x++) {
        const x0 = Math.floor(x * sx);
        const x1 = Math.min(m.w, Math.max(x0 + 1, Math.ceil((x + 1) * sx)));
        let on = 0;
        for (let yy = y0; yy < y1 && !on; yy++) {
          const row = yy * m.w;
          for (let xx = x0; xx < x1; xx++)
            if (m.alpha[row + xx] > 0) {
              on = 1;
              break;
            }
        }
        out[y * ww + x] = on;
      }
    }
    return out;
  }
  // upscale: bilinear sample > 0
  for (let y = 0; y < wh; y++) {
    const fy = Math.min(m.h - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(m.h - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < ww; x++) {
      const fx = Math.min(m.w - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(m.w - 1, x0 + 1);
      const tx = fx - x0;
      const a = m.alpha[y0 * m.w + x0] * (1 - tx) * (1 - ty) + m.alpha[y0 * m.w + x1] * tx * (1 - ty) + m.alpha[y1 * m.w + x0] * (1 - tx) * ty + m.alpha[y1 * m.w + x1] * tx * ty;
      out[y * ww + x] = a > 0.5 ? 1 : 0;
    }
  }
  return out;
}

// ---- relax (source preparePoisson / solvePoisson) ------------------------------------------------------

/** The source's relax on one grid (mask cells 0/1), red / black by the parity of x + y + `parity`. */
export function relaxField(mask: Uint8Array, width: number, height: number, parity = 0): Float32Array {
  const field = new Float32Array(width * height);
  const red: number[] = [];
  const black: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!mask[i]) continue;
      const boundary =
        x === 0 ||
        y === 0 ||
        x === width - 1 ||
        y === height - 1 ||
        !mask[i - 1] ||
        !mask[i + 1] ||
        !mask[i - width] ||
        !mask[i + width] ||
        !mask[i - width - 1] ||
        !mask[i - width + 1] ||
        !mask[i + width - 1] ||
        !mask[i + width + 1];
      if (!boundary) ((x + y + parity) % 2 === 0 ? red : black).push(i);
    }
  }
  const relax = (list: number[]) => {
    for (let k = 0; k < list.length; k++) {
      const i = list[k];
      const sum = field[i + 1] + field[i - 1] + field[i - width] + field[i + width];
      field[i] = 1.9 * ((0.01 + sum) / 4) - 0.9 * field[i];
    }
  };
  for (let iteration = 0; iteration < 40; iteration++) {
    relax(red);
    relax(black);
  }
  return field;
}

/** 4-connected pieces of the working mask: each piece's bbox (padded by 1, inside the grid). */
function pieces(mask: Uint8Array, w: number, h: number): { list: Array<{ x0: number; y0: number; x1: number; y1: number; label: number }>; lab: Int32Array } {
  const lab = new Int32Array(w * h);
  const out: Array<{ x0: number; y0: number; x1: number; y1: number; label: number }> = [];
  const stack: number[] = [];
  let next = 0;
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || lab[i]) continue;
    next++;
    lab[i] = next;
    stack.push(i);
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    while (stack.length) {
      const j = stack.pop()!;
      const x = j % w;
      const y = (j / w) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && mask[j - 1] && !lab[j - 1]) {
        lab[j - 1] = next;
        stack.push(j - 1);
      }
      if (x < w - 1 && mask[j + 1] && !lab[j + 1]) {
        lab[j + 1] = next;
        stack.push(j + 1);
      }
      if (y > 0 && mask[j - w] && !lab[j - w]) {
        lab[j - w] = next;
        stack.push(j - w);
      }
      if (y < h - 1 && mask[j + w] && !lab[j + w]) {
        lab[j + w] = next;
        stack.push(j + w);
      }
    }
    out.push({ x0, y0, x1: x1 + 1, y1: y1 + 1, label: next });
  }
  return { list: out, lab };
}

/**
 * The relaxed field of the whole working mask, piece by piece (cached by each piece's cells and the
 * parity of its position, which decides the red / black order). Same values as one relax of the
 * whole grid: pieces never exchange values (boundary cells stay 0).
 */
export function relaxPieces(mask: Uint8Array, w: number, h: number): { field: Float32Array; peak: number } {
  const field = new Float32Array(w * h);
  const { list, lab } = pieces(mask, w, h);
  let peak = 0;
  for (const p of list) {
    // pad by one cell, but keep the grid's own edges as edges (a cell on the image edge is a boundary)
    const px0 = p.x0 - 1;
    const py0 = p.y0 - 1;
    const pw = p.x1 - p.x0 + 2;
    const ph = p.y1 - p.y0 + 2;
    const sub = new Uint8Array(pw * ph);
    for (let y = p.y0; y < p.y1; y++)
      for (let x = p.x0; x < p.x1; x++) if (lab[y * w + x] === p.label) sub[(y - py0) * pw + (x - px0)] = 1;
    const parity = ((px0 % 2) + (py0 % 2) + 2) % 2;
    const key = `${pw}x${ph}:${parity}:${hashCells((i) => sub[i], sub.length, pw * 31 + ph)}`;
    let f = pieceCache.get(key);
    if (!f) {
      f = relaxField(sub, pw, ph, parity);
      metalStats.relaxed++;
      pieceCache.set(key, f);
    }
    for (let y = p.y0; y < p.y1; y++)
      for (let x = p.x0; x < p.x1; x++) {
        const v = f[(y - py0) * pw + (x - px0)];
        if (lab[y * w + x] === p.label) {
          field[y * w + x] = v;
          if (v > peak) peak = v;
        }
      }
  }
  return { field, peak: peak || 1 };
}

// ---- packed image (source drawDepth + packChannels) ---------------------------------------------------

/** Builds (or fetches) the packed metal image of a mask. */
export function prepareMetal(m: MetalMask): MetalImage | null {
  if (m.w < 2 || m.h < 2) return null;
  const key = hashCells((i) => m.alpha[i] >> 1, m.alpha.length, m.w * 7919 + m.h);
  const ck = `${m.w}x${m.h}:${key}`;
  const hit = imageCache.get(ck);
  if (hit) return hit;
  const { ww, wh } = workSize(m.w, m.h);
  const mask = workMask(m, ww, wh);
  const { field, peak } = relaxPieces(mask, ww, wh);
  // depth on the working grid, premultiplied (outside: white, alpha 0)
  const depth = new Float32Array(ww * wh);
  for (let i = 0; i < depth.length; i++) depth[i] = mask[i] ? 255 * (1 - field[i] / peak) : 255;
  const data = new Uint8Array(m.w * m.h * 4);
  const sx = ww / m.w;
  const sy = wh / m.h;
  const bounds: [number, number, number, number] = [m.w, m.h, -1, -1];
  for (let y = 0; y < m.h; y++) {
    const fy = Math.min(wh - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(wh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < m.w; x++) {
      const i = y * m.w + x;
      const p = i * 4;
      const alpha = m.alpha[i];
      if (alpha === 0) {
        data[p] = 255;
        data[p + 1] = 0;
      } else {
        const fx = Math.min(ww - 1, Math.max(0, (x + 0.5) * sx - 0.5));
        const x0 = Math.floor(fx);
        const x1 = Math.min(ww - 1, x0 + 1);
        const tx = fx - x0;
        const w00 = (1 - tx) * (1 - ty) * mask[y0 * ww + x0];
        const w10 = tx * (1 - ty) * mask[y0 * ww + x1];
        const w01 = (1 - tx) * ty * mask[y1 * ww + x0];
        const w11 = tx * ty * mask[y1 * ww + x1];
        const a = w00 + w10 + w01 + w11;
        // the smoothed (premultiplied) depth un-premultiplied; 0 where the working mask has nothing (as the source)
        data[p] = a <= 1e-6 ? 0 : Math.round((w00 * depth[y0 * ww + x0] + w10 * depth[y0 * ww + x1] + w01 * depth[y1 * ww + x0] + w11 * depth[y1 * ww + x1]) / a);
        data[p + 1] = alpha;
        if (x < bounds[0]) bounds[0] = x;
        if (x > bounds[2]) bounds[2] = x;
        if (y < bounds[1]) bounds[1] = y;
        bounds[3] = y;
      }
      data[p + 2] = 255;
      data[p + 3] = 255;
    }
  }
  const img: MetalImage = { data, w: m.w, h: m.h, bounds, key };
  metalStats.built++;
  imageCache.set(ck, img);
  return img;
}

// ---- uniforms -----------------------------------------------------------------------------------------

export interface MetalUniforms {
  /** Source u_resolution (the canvas the shader thinks it draws on, device px). */
  resolution: [number, number];
  time: number;
  colorBack: [number, number, number, number];
  colorTint: [number, number, number, number];
  softness: number;
  repetition: number;
  shiftRed: number;
  shiftBlue: number;
  distortion: number;
  contour: number;
  angle: number;
  tilt: [number, number];
  reveal: number;
  light: number;
}

// ---- Canvas 2D stand-in: the fragment shader's main() on the CPU, on a coarse grid ----------------------

const PI = Math.PI;
const fract = (x: number) => x - Math.floor(x);
const mod289 = (x: number) => x - 289 * Math.floor(x / 289);
const smoothstep = (a: number, b: number, x: number) => {
  if (a === b) return x < a ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const permute = (x: number) => mod289((x * 34 + 1) * x);

/** Source snoise (2D simplex), ported. */
export function snoise(vx: number, vy: number): number {
  const Cx = 0.211324865405187;
  const Cy = 0.366025403784439;
  const Cz = -0.577350269189626;
  const Cw = 0.024390243902439;
  let ix = Math.floor(vx + (vx + vy) * Cy);
  let iy = Math.floor(vy + (vx + vy) * Cy);
  const x0x = vx - ix + (ix + iy) * Cx;
  const x0y = vy - iy + (ix + iy) * Cx;
  const i1x = x0x > x0y ? 1 : 0;
  const i1y = x0x > x0y ? 0 : 1;
  const x12x = x0x + Cx - i1x;
  const x12y = x0y + Cx - i1y;
  const x12z = x0x + Cz;
  const x12w = x0y + Cz;
  ix = mod289(ix);
  iy = mod289(iy);
  const p0 = permute(permute(iy) + ix);
  const p1 = permute(permute(iy + i1y) + ix + i1x);
  const p2 = permute(permute(iy + 1) + ix + 1);
  let m0 = Math.max(0.5 - (x0x * x0x + x0y * x0y), 0);
  let m1 = Math.max(0.5 - (x12x * x12x + x12y * x12y), 0);
  let m2 = Math.max(0.5 - (x12z * x12z + x12w * x12w), 0);
  m0 *= m0 * m0 * m0;
  m1 *= m1 * m1 * m1;
  m2 *= m2 * m2 * m2;
  const g = (p: number, m: number, ax: number, ay: number) => {
    const x = 2 * fract(p * Cw) - 1;
    const h = Math.abs(x) - 0.5;
    const ox = Math.floor(x + 0.5);
    const a0 = x - ox;
    const mm = m * (1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h));
    return mm * (a0 * ax + h * ay);
  };
  return 130 * (g(p0, m0, x0x, x0y) + g(p1, m1, x12x, x12y) + g(p2, m2, x12z, x12w));
}

function colorChanges(c1: number, c2: number, stripe: number, w0: number, w1: number, w2: number, blur: number, bump: number, tint: number, tintA: number): number {
  let ch = mix(c2, c1, smoothstep(0, 2 * blur, stripe));
  let border = w0;
  ch = mix(ch, c2, smoothstep(border, border + 2 * blur, stripe));
  bump = smoothstep(0.2, 0.8, bump);
  border = w0 + 0.4 * (1 - bump) * w1;
  ch = mix(ch, c1, smoothstep(border, border + 2 * blur, stripe));
  border = w0 + 0.5 * (1 - bump) * w1;
  ch = mix(ch, c2, smoothstep(border, border + 2 * blur, stripe));
  border = w0 + w1;
  ch = mix(ch, c1, smoothstep(border, border + 2 * blur, stripe));
  const gradientT = (stripe - w0 - w1) / w2;
  const gradient = mix(c1, c2, smoothstep(0, 1, gradientT));
  ch = mix(ch, gradient, smoothstep(border, border + 0.5 * blur, stripe));
  ch = mix(ch, 1 - Math.min(1, (1 - ch) / Math.max(tint, 0.0001)), tintA);
  return ch;
}

/** Bilinear sample of the packed image channel c (0 R, 1 G) at uv (0..1, top-left), clamped. */
function sample(img: MetalImage, u: number, v: number, c: number): number {
  const fx = clamp(u * img.w - 0.5, 0, img.w - 1);
  const fy = clamp(v * img.h - 0.5, 0, img.h - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(img.w - 1, x0 + 1);
  const y1 = Math.min(img.h - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const d = img.data;
  const a = d[(y0 * img.w + x0) * 4 + c];
  const b = d[(y0 * img.w + x1) * 4 + c];
  const e = d[(y1 * img.w + x0) * 4 + c];
  const f = d[(y1 * img.w + x1) * 4 + c];
  return (a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + e * (1 - tx) * ty + f * tx * ty) / 255;
}

/**
 * The fragment shader on a gw x gh grid over the image box (uv 0..1): premultiplied RGBA bytes. The
 * texture blur (6 texels) reads the packed image at its own resolution; fwidth is the grid's own
 * finite difference. Used when WebGL2 is unavailable.
 */
export function metalPixels2d(img: MetalImage, U: MetalUniforms, gw: number, gh: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(gw * gh * 4);
  const t = 0.3 * (U.time + 2.8);
  const cycleWidth = U.repetition;
  const angle = ((-U.angle + 70) * PI) / 180;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const rx = 6 / img.w;
  const ry = 6 / img.h;
  const smallCanvas = 1 - smoothstep(100, 500, Math.min(U.resolution[0], U.resolution[1]));
  const softness = 0.05 * U.softness;
  const [tr, tg, tb, ta] = U.colorTint;
  // stripes first (for fwidth), then colour
  const N = gw * gh;
  const sR = new Float32Array(N);
  const sG = new Float32Array(N);
  const sB = new Float32Array(N);
  const meta = new Float32Array(N * 6); // bump, edge, diag, opacity, depth, uvy
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const i = gy * gw + gx;
      const u = (gx + 0.5) / gw;
      const v = (gy + 0.5) / gh;
      const imgR = sample(img, u, v, 0);
      const opacity0 = sample(img, u, v, 1);
      let edge =
        (4 * imgR +
          2 * (sample(img, u, v - ry, 0) + sample(img, u, v + ry, 0) + sample(img, u - rx, v, 0) + sample(img, u + rx, v, 0)) +
          sample(img, u - rx, v - ry, 0) +
          sample(img, u + rx, v - ry, 0) +
          sample(img, u - rx, v + ry, 0) +
          sample(img, u + rx, v + ry, 0)) /
        16;
      edge = Math.pow(edge, 1.6) * smoothstep(0, 0.4, U.contour);
      const ru = u - 0.5;
      const rv = v - 0.5;
      const rotX = ru * cosA - rv * sinA + 0.5;
      const rotY = ru * sinA + rv * cosA + 0.5;
      const diagBLtoTR = rotX - rotY;
      let gx2 = u - 0.5 - U.tilt[0] * 0.18;
      let gy2 = v - 0.5 - U.tilt[1] * -0.12;
      const dist = Math.hypot(gx2, gy2 + 0.2 * diagBLtoTR);
      const th = (0.25 - 0.2 * diagBLtoTR) * PI;
      // rotate(uv, th) = mat2(cos, sin, -sin, cos) * uv (column-major): x' = cos x - sin y
      const nx = Math.cos(th) * gx2 - Math.sin(th) * gy2;
      gy2 = Math.sin(th) * gx2 + Math.cos(th) * gy2;
      gx2 = nx;
      let direction = gx2;
      let bump = 1 - Math.pow(1.8 * dist, 1.2);
      bump *= Math.pow(v, 0.3);
      const noise = snoise(u - t, v - t);
      edge += (1 - edge) * U.distortion * noise;
      direction += diagBLtoTR;
      direction -= 2 * noise * diagBLtoTR * (smoothstep(0, 1, edge) * (1 - smoothstep(0, 1, edge)));
      direction *= mix(1, 1 - edge, smoothstep(0.5, 1, U.contour));
      direction -= 1.7 * edge * smoothstep(0.5, 1, U.contour);
      direction += 0.2 * Math.pow(U.contour, 4) * (1 - smoothstep(0, 1, edge));
      bump *= clamp(Math.pow(v, 0.1), 0.3, 1);
      direction *= 0.1 + (1.1 - edge) * bump;
      direction *= 0.4 + 0.6 * (1 - smoothstep(0.5, 1, edge));
      direction += 0.18 * (smoothstep(0.1, 0.2, v) * (1 - smoothstep(0.2, 0.4, v)));
      direction += 0.03 * (smoothstep(0.1, 0.2, 1 - v) * (1 - smoothstep(0.2, 0.4, 1 - v)));
      direction *= 0.5 + 0.5 * Math.pow(v, 2);
      direction *= cycleWidth;
      direction -= t + (U.tilt[0] * 0.35 + U.tilt[1] * 0.2);
      const colorDispersion = clamp(1 - bump, 0, 1);
      let dispersionRed = colorDispersion + 0.03 * bump * noise;
      dispersionRed += 5 * (smoothstep(-0.1, 0.2, v) * (1 - smoothstep(0.1, 0.5, v))) * (smoothstep(0.4, 0.6, bump) * (1 - smoothstep(0.4, 1, bump)));
      dispersionRed -= diagBLtoTR;
      let dispersionBlue = colorDispersion * 1.3;
      dispersionBlue += smoothstep(0, 0.4, v) * (1 - smoothstep(0.1, 0.8, v)) * (smoothstep(0.4, 0.6, bump) * (1 - smoothstep(0.4, 0.8, bump)));
      dispersionBlue -= 0.2 * edge;
      dispersionRed *= U.shiftRed / 20;
      dispersionBlue *= U.shiftBlue / 20;
      sR[i] = direction + dispersionRed;
      sG[i] = direction;
      sB[i] = direction - dispersionBlue;
      const m = i * 6;
      meta[m] = bump;
      meta[m + 1] = edge;
      meta[m + 2] = diagBLtoTR;
      meta[m + 3] = opacity0;
      meta[m + 4] = imgR;
      meta[m + 5] = rotX + rotY;
    }
  }
  const fw = (a: Float32Array, i: number, gx: number, gy: number) => {
    const fr = (x: number) => fract(x);
    const c = fr(a[i]);
    const dx = gx + 1 < gw ? fr(a[i + 1]) - c : c - fr(a[i - 1]);
    const dy = gy + 1 < gh ? fr(a[i + gw]) - c : c - fr(a[i - gw]);
    // fract wraps: take the short way round
    const w = (d: number) => Math.abs(d > 0.5 ? d - 1 : d < -0.5 ? d + 1 : d);
    return w(dx) + w(dy);
  };
  const back = U.colorBack;
  const pour = U.reveal * 1.25 - 0.1;
  const revealK = smoothstep(0, 0.25, U.reveal);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const i = gy * gw + gx;
      const m = i * 6;
      const bump = meta[m];
      const edge = meta[m + 1];
      const diag = meta[m + 2];
      const depth = meta[m + 4];
      const diagTLtoBR = meta[m + 5];
      const thin1 = (0.12 / cycleWidth) * (1 - 0.4 * bump);
      const thin2 = (0.07 / cycleWidth) * (1 + 0.4 * bump);
      const w0 = thin1 * cycleWidth;
      const w1 = thin2 * cycleWidth - 0.02 * smoothstep(0, 1, edge + bump);
      const w2 = 1 - thin1 - thin2;
      let blur = softness + 0.5 * smoothstep(1, 10, U.repetition) * smoothstep(0, 1, edge);
      blur += smallCanvas * smoothstep(0, 1, edge);
      const rExtra = softness * (0.05 + 0.1 * (U.shiftRed / 20) * bump);
      const gExtra = (softness * 0.05) / Math.max(0.001, Math.abs(1 - diag));
      const c1 = mix(0.98, 0.9, U.light);
      const c1b = mix(1, 0.93, U.light);
      const c2b = 0.1 + 0.1 * smoothstep(0.7, 1.3, diagTLtoBR);
      let r = colorChanges(c1, 0.1, fract(sR[i]), w0, w1, w2, blur + fw(sR, i, gx, gy) + rExtra, bump, tr, ta);
      let g = colorChanges(c1, 0.1, fract(sG[i]), w0, w1, w2, blur + fw(sG, i, gx, gy) + gExtra, bump, tg, ta);
      let b = colorChanges(c1b, c2b, fract(sB[i]), w0, w1, w2, blur + fw(sB, i, gx, gy), bump, tb, ta);
      r *= mix(1, tr, 0.45 * ta);
      g *= mix(1, tg, 0.45 * ta);
      b *= mix(1, tb, 0.45 * ta);
      const rim = smoothstep(0.78, 1, depth) * U.light;
      r *= 1 - rim * 0.62;
      g *= 1 - rim * 0.62;
      b *= 1 - rim * 0.58;
      let opacity = meta[m + 3] * smoothstep(1 - pour, 1.15 - pour, depth) * revealK;
      let R = r * opacity + back[0] * back[3] * (1 - opacity);
      let G = g * opacity + back[1] * back[3] * (1 - opacity);
      let B = b * opacity + back[2] * back[3] * (1 - opacity);
      opacity += back[3] * (1 - opacity);
      const p = i * 4;
      R = clamp(R, 0, opacity);
      G = clamp(G, 0, opacity);
      B = clamp(B, 0, opacity);
      out[p] = R * 255;
      out[p + 1] = G * 255;
      out[p + 2] = B * 255;
      out[p + 3] = opacity * 255;
    }
  }
  return out;
}
