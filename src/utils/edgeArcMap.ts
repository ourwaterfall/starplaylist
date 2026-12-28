/**
 * Arc-length map of a traced piece (2026-12-27, for Electric border and Lightning): for every cell of
 * the piece's distance field, where along its nearest outline it is. The source components work in
 * a border's (along, across) coordinates: ElectricBorder's `frameAt` gives the arc length round its
 * rounded rect and the signed distance from it; Lightning's bolt runs along one axis. For an arbitrary
 * shape (the glyphs of a lyric line, a symbol) the signed distance is the traced field, and this map
 * supplies the "along" part.
 *
 * Per cell (RGBA): cos and sin of 2 pi s / P (interpolates smoothly across the lap's start, unlike s
 * itself), the loop's length P (field px) and the loop's index (-1: no loop near). Loops include the
 * holes (the inside of an O). Built once per traced shape (nearest loop point, two chamfer sweeps)
 * and cached with it. Pure: no canvas.
 */
import { fieldContours, type EdgeShape } from './edgeShape';

export interface ArcMap {
  /** width x height x 4 (cos, sin, P, loop). */
  data: Float32Array;
  width: number;
  height: number;
  /** Loop lengths (field px). */
  lengths: number[];
}

const cache = new WeakMap<EdgeShape, ArcMap>();

/** At most this many loops in a map (more are dropped, shortest first). */
const MAX_LOOPS = 48;

export function arcMapOf(shape: Pick<EdgeShape, 'field' | 'width' | 'height'> & object): ArcMap {
  const hit = cache.get(shape as EdgeShape);
  if (hit) return hit;
  const map = buildArcMap(shape);
  cache.set(shape as EdgeShape, map);
  return map;
}

export function buildArcMap(shape: Pick<EdgeShape, 'field' | 'width' | 'height'>): ArcMap {
  const { width: w, height: h } = shape;
  const n = w * h;
  let loops = fieldContours(shape, 0, 4, true);
  const lens = loops.map((l) => {
    let s = 0;
    for (let i = 0; i < l.length; i += 2) {
      const j = (i + 2) % l.length;
      s += Math.hypot(l[j] - l[i], l[j + 1] - l[i + 1]);
    }
    return s;
  });
  let order = loops.map((_, i) => i);
  if (loops.length > MAX_LOOPS) order = order.sort((a, b) => lens[b] - lens[a]).slice(0, MAX_LOOPS);
  loops = order.map((i) => loops[i]);
  const lengths = order.map((i) => lens[i]);
  // nearest seed per cell: its point (field px), arc length and loop
  const sx = new Float32Array(n);
  const sy = new Float32Array(n);
  const ss = new Float32Array(n);
  const sl = new Int32Array(n).fill(-1);
  const dist = new Float32Array(n).fill(Infinity);
  const seed = (x: number, y: number, s: number, loop: number) => {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    if (cx < 0 || cy < 0 || cx >= w || cy >= h) return;
    const i = cy * w + cx;
    const d = (x - cx - 0.5) ** 2 + (y - cy - 0.5) ** 2;
    if (d < dist[i]) {
      dist[i] = d;
      sx[i] = x;
      sy[i] = y;
      ss[i] = s;
      sl[i] = loop;
    }
  };
  loops.forEach((l, li) => {
    let s = 0;
    for (let i = 0; i < l.length; i += 2) {
      const j = (i + 2) % l.length;
      const x0 = l[i];
      const y0 = l[i + 1];
      const dx = l[j] - x0;
      const dy = l[j + 1] - y0;
      const len = Math.hypot(dx, dy);
      const steps = Math.max(1, Math.ceil(len / 0.5));
      for (let k = 0; k < steps; k++) {
        const u = k / steps;
        seed(x0 + dx * u, y0 + dy * u, s + len * u, li);
      }
      s += len;
    }
  });
  // two chamfer sweeps each way, carrying the nearest seed
  const relax = (i: number, j: number) => {
    if (sl[j] < 0) return;
    const x = (i % w) + 0.5;
    const y = ((i / w) | 0) + 0.5;
    const d = (x - sx[j]) ** 2 + (y - sy[j]) ** 2;
    if (d < dist[i]) {
      dist[i] = d;
      sx[i] = sx[j];
      sy[i] = sy[j];
      ss[i] = ss[j];
      sl[i] = sl[j];
    }
  };
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (x > 0) relax(i, i - 1);
        if (y > 0) {
          relax(i, i - w);
          if (x > 0) relax(i, i - w - 1);
          if (x < w - 1) relax(i, i - w + 1);
        }
      }
    for (let y = h - 1; y >= 0; y--)
      for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x;
        if (x < w - 1) relax(i, i + 1);
        if (y < h - 1) {
          relax(i, i + w);
          if (x < w - 1) relax(i, i + w + 1);
          if (x > 0) relax(i, i + w - 1);
        }
      }
  }
  const data = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const l = sl[i];
    if (l < 0) {
      data[i * 4] = 1;
      data[i * 4 + 3] = -1;
      continue;
    }
    const P = lengths[l];
    const a = (ss[i] / P) * Math.PI * 2;
    data[i * 4] = Math.cos(a);
    data[i * 4 + 1] = Math.sin(a);
    data[i * 4 + 2] = P;
    data[i * 4 + 3] = l;
  }
  return { data, width: w, height: h, lengths };
}

/** The map at a field cell: arc length s (field px), loop length P and loop index (-1 = none). */
export function arcAt(map: ArcMap, x: number, y: number): { s: number; P: number; loop: number } {
  const cx = Math.min(map.width - 1, Math.max(0, Math.floor(x)));
  const cy = Math.min(map.height - 1, Math.max(0, Math.floor(y)));
  const i = (cy * map.width + cx) * 4;
  const P = map.data[i + 2];
  const a = Math.atan2(map.data[i + 1], map.data[i]);
  return { s: (((a / (Math.PI * 2)) % 1) + 1) % 1 * P, P, loop: map.data[i + 3] };
}
