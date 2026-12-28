/**
 * Fluid glass helpers (ourplaylist v2, 2026-12-27): the element shape's signed distance field (cached
 * per element shape, so unchanged text is not recomputed) and the Canvas 2D stand-in used when WebGL2
 * is unavailable (a simplified look: the shadow, a magnified view of the frame through the glass's
 * silhouette, a tint, the rim and the studio highlight - no ray marching).
 */
import type { GlassBody, GlassShape } from './op2MetalGlass';
import type { GlassElementField } from './fluidGlassGl';
import { newCanvas } from './scratchCanvas';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** SDF grid cap (cells). */
export const SDF_BUDGET = 48_000;

// ---- signed distance (Felzenszwalb squared EDT) ----------------------------------------------------------

function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/** Squared distance (cells) from each cell to the nearest cell where `on` is true. */
export function edt2d(on: (i: number) => boolean, w: number, h: number): Float64Array {
  const INF = 1e20;
  const g = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = on(i) ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = g[y * w + x];
    edt1d(f, h, d, v, z);
    for (let y = 0; y < h; y++) g[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = g[y * w + x];
    edt1d(f, w, d, v, z);
    for (let x = 0; x < w; x++) g[y * w + x] = d[x];
  }
  return g;
}

const fieldCache = new Map<string, GlassElementField>();
export const glassStats = { fields: 0 };

/**
 * The signed distance field (CSS px, negative inside) of a mask over its box: alpha >= 128 is inside,
 * on a grid of at most SDF_BUDGET cells. `cssPerPx` = CSS px per mask px. Cached by the mask.
 */
export function elementField(alpha: Uint8Array, mw: number, mh: number, cssPerPx: number): GlassElementField | null {
  if (mw < 2 || mh < 2) return null;
  let hsh = 2166136261 >>> 0;
  for (let i = 0; i < alpha.length; i++) {
    hsh ^= alpha[i] >> 2;
    hsh = Math.imul(hsh, 16777619) >>> 0;
  }
  const key = `${mw}x${mh}:${hsh}:${cssPerPx.toFixed(4)}`;
  const hit = fieldCache.get(key);
  if (hit) {
    fieldCache.delete(key);
    fieldCache.set(key, hit);
    return hit;
  }
  const s = Math.min(1, Math.sqrt(SDF_BUDGET / (mw * mh)));
  const w = Math.max(2, Math.round(mw * s));
  const h = Math.max(2, Math.round(mh * s));
  const sx = mw / w;
  const sy = mh / h;
  // coverage per cell (box average)
  const cov = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.min(mh, Math.max(y0 + 1, Math.round((y + 1) * sy)));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.min(mw, Math.max(x0 + 1, Math.round((x + 1) * sx)));
      let a = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) a += alpha[yy * mw + xx];
      cov[y * w + x] = a / ((y1 - y0) * (x1 - x0) * 255);
    }
  }
  const dOut = edt2d((i) => cov[i] >= 0.5, w, h);
  const dIn = edt2d((i) => cov[i] < 0.5, w, h);
  const cell = sx * cssPerPx; // CSS px per cell
  const sdf = new Float32Array(w * h);
  let deepest = 0;
  for (let i = 0; i < w * h; i++) {
    const inside = cov[i] >= 0.5;
    // half-cell offsets put the zero level on the cell boundary
    const v = inside ? -(Math.sqrt(dIn[i]) - 0.5) : Math.sqrt(dOut[i]) - 0.5;
    sdf[i] = v * cell;
    if (-sdf[i] > deepest) deepest = -sdf[i];
  }
  const out: GlassElementField = { sdf, w, h, halfStroke: Math.max(cell, deepest) };
  glassStats.fields++;
  fieldCache.set(key, out);
  while (fieldCache.size > 24) fieldCache.delete(fieldCache.keys().next().value as string);
  return out;
}

// ---- Canvas 2D stand-in -----------------------------------------------------------------------------------

/** The glass's silhouette seen from above (CSS px, about 0, 0), turned by `spin`. */
export function silhouette(c: Ctx, shape: GlassShape, r: number, spin: number, t: number): void {
  c.beginPath();
  switch (shape) {
    case 'cube': {
      const s = r * 0.78;
      const k = Math.cos(spin);
      const w = s * (0.75 + 0.25 * Math.abs(k));
      c.roundRect ? c.roundRect(-w, -s, w * 2, s * 2, r * 0.2) : c.rect(-w, -s, w * 2, s * 2);
      break;
    }
    case 'pill':
      c.roundRect ? c.roundRect(-r, -r * 0.42, r * 2, r * 0.84, r * 0.42) : c.rect(-r, -r * 0.42, r * 2, r * 0.84);
      break;
    case 'prism':
    case 'diamond': {
      const n = shape === 'prism' ? 3 : 4;
      for (let i = 0; i < n; i++) {
        const a = spin + (i / n) * Math.PI * 2 - Math.PI / 2;
        const rr = shape === 'diamond' && i % 2 ? r * 0.75 : r;
        if (i) c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else c.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      c.closePath();
      break;
    }
    case 'blob':
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        const rr = r * (0.9 + 0.06 * Math.sin(a * 3 + t * 1.1) + 0.04 * Math.sin(a * 5 - t * 0.9));
        if (i) c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else c.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      c.closePath();
      break;
    case 'torus':
      c.arc(0, 0, r * 0.98, 0, Math.PI * 2);
      c.moveTo(r * 0.38, 0);
      c.arc(0, 0, r * 0.38, 0, Math.PI * 2, true);
      break;
    default:
      c.arc(0, 0, r, 0, Math.PI * 2);
  }
}

export interface Glass2dInput {
  ctx: Ctx;
  /** A copy of the frame so far (frame px). */
  frame: CanvasImageSource;
  px: number;
  body: GlassBody;
  t: number;
  spin: number;
  ior: number;
  reflection: number;
  shadow: number;
  tint: [number, number, number, number];
  /** Element shape: its mask as a canvas over `box` (frame px). */
  elementMask?: { canvas: CanvasImageSource; x: number; y: number; w: number; h: number };
}

/** The simplified glass for one body. */
export function drawGlass2d(o: Glass2dInput): void {
  const { ctx, px, body: b } = o;
  if (b.presence <= 0) return;
  const shape = b.eased < 0.5 ? b.from : b.to;
  const h = b.center[2];
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  if (o.elementMask) {
    const m = o.elementMask;
    const offX = 0.42 * h * px * 0.6;
    const offY = 0.55 * h * px * 0.6;
    const tmp = newCanvas(m.w + 4, m.h + 4);
    const tc = tmp ? ((tmp as HTMLCanvasElement).getContext('2d') as CanvasRenderingContext2D | null) : null;
    if (tmp && tc) {
      // shadow: the mask, dark, offset away from the light
      tc.drawImage(m.canvas, 0, 0, m.w, m.h);
      tc.globalCompositeOperation = 'source-in';
      tc.fillStyle = '#000';
      tc.fillRect(0, 0, m.w + 4, m.h + 4);
      ctx.globalAlpha = 0.36 * o.shadow * b.presence;
      ctx.drawImage(tmp as CanvasImageSource, m.x + offX, m.y + offY, m.w, m.h);
      // body: a tint and the refracted frame (slightly magnified) inside the mask
      tc.globalCompositeOperation = 'source-over';
      tc.clearRect(0, 0, m.w + 4, m.h + 4);
      const mag = 1 + (o.ior - 1) * 0.12;
      tc.drawImage(o.frame, m.x - (m.w * (mag - 1)) / 2, m.y - (m.h * (mag - 1)) / 2, m.w * mag, m.h * mag, 0, 0, m.w, m.h);
      if (o.tint[3] > 0) {
        tc.fillStyle = `rgba(${o.tint[0] * 255},${o.tint[1] * 255},${o.tint[2] * 255},${Math.min(0.6, o.tint[3] * 0.35)})`;
        tc.fillRect(0, 0, m.w, m.h);
      }
      tc.globalCompositeOperation = 'destination-in';
      tc.drawImage(m.canvas, 0, 0, m.w, m.h);
      ctx.globalAlpha = b.presence;
      ctx.drawImage(tmp as CanvasImageSource, m.x, m.y, m.w, m.h);
      // rim: the mask's up-left edge lit, its down-right edge dark
      const e = Math.max(1, px * 1.2);
      for (const [dx, dy, col, a] of [
        [e, e, '#ffffff', 0.55 * o.reflection],
        [-e, -e, '#000000', 0.25],
      ] as Array<[number, number, string, number]>) {
        tc.globalCompositeOperation = 'source-over';
        tc.clearRect(0, 0, m.w + 4, m.h + 4);
        tc.drawImage(m.canvas, 0, 0, m.w, m.h);
        tc.globalCompositeOperation = 'destination-out';
        tc.drawImage(m.canvas, dx, dy, m.w, m.h);
        tc.globalCompositeOperation = 'source-in';
        tc.fillStyle = col;
        tc.fillRect(0, 0, m.w + 4, m.h + 4);
        ctx.globalAlpha = Math.min(1, a) * b.presence;
        ctx.drawImage(tmp as CanvasImageSource, m.x, m.y, m.w, m.h);
      }
    }
    ctx.restore();
    return;
  }
  const r = b.size * px;
  const sx = b.x * px;
  const sy = b.y * px;
  const spin = o.spin;
  // shadow, away from the light (down-right), softened with a second wider pass
  ctx.setTransform(1, 0, 0, 1, sx + 0.42 * h * px, sy + 0.55 * h * px);
  for (const [k, a] of [
    [1.08, 0.12],
    [0.96, 0.24],
  ]) {
    ctx.save();
    ctx.scale(k, k);
    silhouette(ctx, shape, r, spin, o.t);
    ctx.globalAlpha = a * o.shadow * b.presence;
    ctx.fillStyle = '#000';
    ctx.fill('evenodd');
    ctx.restore();
  }
  // the frame seen through the glass: magnified about the centre, inside the silhouette
  ctx.setTransform(1, 0, 0, 1, sx, sy);
  ctx.save();
  silhouette(ctx, shape, r, spin, o.t);
  ctx.clip('evenodd');
  const mag = 1 + (o.ior - 1) * 0.6;
  ctx.globalAlpha = b.presence;
  ctx.drawImage(o.frame, sx - r / mag, sy - r / mag, (2 * r) / mag, (2 * r) / mag, -r, -r, 2 * r, 2 * r);
  if (o.tint[3] > 0) {
    ctx.fillStyle = `rgba(${o.tint[0] * 255},${o.tint[1] * 255},${o.tint[2] * 255},${Math.min(0.6, o.tint[3] * 0.35)})`;
    ctx.fillRect(-r, -r, 2 * r, 2 * r);
  }
  // studio key light (up-left) and the fresnel darkening towards the rim
  const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, 0, -r * 0.35, -r * 0.4, r * 0.55);
  g.addColorStop(0, `rgba(255,255,255,${0.45 * Math.min(1, o.reflection)})`);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(-r, -r, 2 * r, 2 * r);
  const rim = ctx.createRadialGradient(0, 0, r * 0.6, 0, 0, r);
  rim.addColorStop(0, 'rgba(0,0,0,0)');
  rim.addColorStop(1, `rgba(0,0,0,${0.18 * o.reflection})`);
  ctx.fillStyle = rim;
  ctx.fillRect(-r, -r, 2 * r, 2 * r);
  ctx.restore();
  silhouette(ctx, shape, r, spin, o.t);
  ctx.globalAlpha = 0.55 * Math.min(1, o.reflection) * b.presence;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1, px * 1.1);
  ctx.stroke();
  ctx.restore();
}
