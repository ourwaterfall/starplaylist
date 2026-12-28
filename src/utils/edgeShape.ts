/**
 * Shape analysis for the ourplaylist v2 edge effects (Star border, Electric): from an element's
 * coverage mask (alpha) to
 *  - its pieces (connected components, nearby pieces joined),
 *  - per piece: a signed distance field, a two-level glow grid and edge points (a port of
 *    ElectricLogo's traceShape: Felzenszwalb distance transform, 3-pass box blur), and
 *  - closed outlines at any distance from the shape (marching squares on the field), walked by arc
 *    length like StarBorder's rounded-rect outline.
 * Pure: no canvas, so it runs (and is tested) anywhere.
 */

const FAR = 1e20;
/** Glow grid cell (source CELL). */
export const EDGE_CELL = 4;
/** At most this many edge points per piece (source 3000; fewer is plenty on a phone). */
const MAX_EDGES = 1500;

// ---- distance transform (source transformLine / transformGrid / blurLine / blurGrid) ---------------

function transformLine(f: Float64Array, d: Float64Array, v: Int32Array, z: Float64Array, n: number): void {
  let k = 0;
  v[0] = 0;
  z[0] = -FAR;
  z[1] = FAR;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = FAR;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/** Squared Euclidean distance transform in place (0 = on the shape, FAR = off it). */
export function transformGrid(grid: Float32Array, w: number, h: number): void {
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    transformLine(f, d, v, z, h);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
    transformLine(f, d, v, z, w);
    for (let x = 0; x < w; x++) grid[y * w + x] = d[x];
  }
}

function blurLine(src: Float32Array, dst: Float32Array, offset: number, stride: number, n: number, r: number): void {
  const scale = 1 / (2 * r + 1);
  let sum = 0;
  for (let i = 0; i <= r && i < n; i++) sum += src[offset + i * stride];
  for (let i = 0; i < n; i++) {
    dst[offset + i * stride] = sum * scale;
    if (i + r + 1 < n) sum += src[offset + (i + r + 1) * stride];
    if (i - r >= 0) sum -= src[offset + (i - r) * stride];
  }
}

function blurGrid(grid: Float32Array, w: number, h: number, r: number): void {
  const tmp = new Float32Array(w * h);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) blurLine(grid, tmp, y * w, 1, w, r);
    for (let x = 0; x < w; x++) blurLine(tmp, grid, x, w, h, r);
  }
}

// ---- pieces ---------------------------------------------------------------------------------------

export interface EdgePiece {
  id: number;
  /** Bounds in mask px (inclusive x0 / y0, exclusive x1 / y1). */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Covered cells (a size measure). */
  cells: number;
}

export interface EdgePieces {
  pieces: EdgePiece[];
  /** Piece id of each cell (0 = none), gw x gh cells of `cell` px. */
  labels: Int32Array;
  gw: number;
  gh: number;
  cell: number;
}

/**
 * Splits a coverage mask into pieces: cells of `cell` px that hold any coverage, joined when they are
 * within `join` cells of each other. The biggest `max` pieces are kept.
 */
export function findPieces(alpha: ArrayLike<number>, w: number, h: number, cell = 4, join = 3, max = 12): EdgePieces {
  const gw = Math.ceil(w / cell);
  const gh = Math.ceil(h / cell);
  const occ = new Uint8Array(gw * gh);
  const cx = new Int32Array(w);
  for (let x = 0; x < w; x++) cx[x] = (x / cell) | 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const gy = ((y / cell) | 0) * gw;
    for (let x = 0; x < w; x++) if (alpha[row + x] > 8) occ[gy + cx[x]] = 1;
  }
  // dilate (square, separable) so nearby bits join
  const tmp = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      let on = 0;
      for (let k = Math.max(0, x - join); k <= Math.min(gw - 1, x + join) && !on; k++) on = occ[y * gw + k];
      tmp[y * gw + x] = on;
    }
  }
  const dil = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      let on = 0;
      for (let k = Math.max(0, y - join); k <= Math.min(gh - 1, y + join) && !on; k++) on = tmp[k * gw + x];
      dil[y * gw + x] = on;
    }
  }
  const lab = new Int32Array(gw * gh);
  const stack: number[] = [];
  let next = 0;
  for (let i = 0; i < gw * gh; i++) {
    if (!dil[i] || lab[i]) continue;
    next++;
    lab[i] = next;
    stack.push(i);
    while (stack.length) {
      const c = stack.pop()!;
      const cx = c % gw;
      const cy = (c / gw) | 0;
      if (cx > 0 && dil[c - 1] && !lab[c - 1]) (lab[c - 1] = next), stack.push(c - 1);
      if (cx < gw - 1 && dil[c + 1] && !lab[c + 1]) (lab[c + 1] = next), stack.push(c + 1);
      if (cy > 0 && dil[c - gw] && !lab[c - gw]) (lab[c - gw] = next), stack.push(c - gw);
      if (cy < gh - 1 && dil[c + gw] && !lab[c + gw]) (lab[c + gw] = next), stack.push(c + gw);
    }
  }
  const box = new Map<number, EdgePiece>();
  const labels = new Int32Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) {
    if (!occ[i]) continue;
    const id = lab[i];
    labels[i] = id;
    const cx = i % gw;
    const cy = (i / gw) | 0;
    let b = box.get(id);
    if (!b) {
      b = { id, x0: cx, y0: cy, x1: cx + 1, y1: cy + 1, cells: 0 };
      box.set(id, b);
    }
    b.x0 = Math.min(b.x0, cx);
    b.y0 = Math.min(b.y0, cy);
    b.x1 = Math.max(b.x1, cx + 1);
    b.y1 = Math.max(b.y1, cy + 1);
    b.cells++;
  }
  const pieces = [...box.values()]
    .sort((a, b) => b.cells - a.cells)
    .slice(0, max)
    .map((b) => ({ ...b, x0: b.x0 * cell, y0: b.y0 * cell, x1: Math.min(w, b.x1 * cell), y1: Math.min(h, b.y1 * cell) }));
  return { pieces, labels, gw, gh, cell };
}

// ---- trace a piece (source traceShape) -------------------------------------------------------------

export interface EdgeShape {
  /** Signed distance (px of the mask; < 0 inside), width x height. */
  field: Float32Array;
  width: number;
  height: number;
  pad: number;
  /** The field's (0, 0) in mask px. */
  ox: number;
  oy: number;
  logoWidth: number;
  logoHeight: number;
  /** The piece's working size (its longer side, at most 3x its shorter one), mask px. */
  size: number;
  /** Edge points (field px, x / y pairs). */
  edges: Float32Array;
  glow: Float32Array;
  glowWidth: number;
  glowHeight: number;
  glowOffset: number;
  /** Centre of the piece (field px). */
  cx: number;
  cy: number;
  /** Outlines at a distance, cached by level (field px). */
  outlines: Map<number, Outline[]>;
}

/** The working size of a w x h piece: its long side, but no more than 3x the short one (a long line of text). */
export const edgeSize = (w: number, h: number) => Math.max(2, Math.min(Math.max(w, h), 3 * Math.min(w, h)));

/**
 * Traces piece `p` of a mask (`alpha` 0-255, w x h): the source's traceShape on the piece's own
 * cells. `minPad` keeps at least that much room round it (a star border's gap). Null when empty.
 */
export function traceEdgePiece(alpha: ArrayLike<number>, w: number, h: number, P: EdgePieces, p: EdgePiece, minPad = 0, detail = true): EdgeShape | null {
  const { labels, gw, cell } = P;
  const cov = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return 0;
    if (labels[((y / cell) | 0) * gw + ((x / cell) | 0)] !== p.id) return 0;
    return alpha[y * w + x] / 255;
  };
  let left = p.x1;
  let top = p.y1;
  let right = -1;
  let bottom = -1;
  for (let y = p.y0; y < p.y1; y++) {
    for (let x = p.x0; x < p.x1; x++) {
      if (cov(x, y) <= 0.01) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return null;
  const logoWidth = right - left + 1;
  const logoHeight = bottom - top + 1;
  const size = edgeSize(logoWidth, logoHeight);
  const glowPad = Math.ceil((size * 0.7) / EDGE_CELL);
  // the field runs a little past the shape (the source: a quarter of its size): beyond it fieldAt /
  // sampleField extend it by the distance to its border, which is plenty for strands that now stay
  // close (Distance), and keeps the finer trace (2026-12-27) cheap
  const pad = Math.min(Math.max(Math.ceil(size * 0.1) + 2, Math.ceil(minPad) + 3), (glowPad - 1) * EDGE_CELL + Math.ceil(minPad) + 3);
  const gpad = Math.max(glowPad, Math.ceil(pad / EDGE_CELL) + 1);
  const width = logoWidth + pad * 2;
  const height = logoHeight + pad * 2;
  const outer = new Float32Array(width * height);
  const inner = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = cov(x - pad + left, y - pad + top);
      const i = y * width + x;
      if (a >= 1) {
        outer[i] = 0;
        inner[i] = FAR;
      } else if (a <= 0) {
        outer[i] = FAR;
        inner[i] = 0;
      } else {
        const e = 0.5 - a;
        outer[i] = e > 0 ? e * e : 0;
        inner[i] = e < 0 ? e * e : 0;
      }
    }
  }
  transformGrid(outer, width, height);
  transformGrid(inner, width, height);
  const field = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) field[i] = Math.sqrt(outer[i]) - Math.sqrt(inner[i]);
  smoothField(field, width, height);

  // the outline only (Star border): no edge points / glow grid
  const points: number[] = [];
  for (let y = 1; detail && y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const d = field[i];
      if (d > 0) continue;
      if (field[i - 1] <= 0 && field[i + 1] <= 0 && field[i - width] <= 0 && field[i + width] <= 0) continue;
      const gx = field[i + 1] - field[i - 1];
      const gy = field[i + width] - field[i - width];
      const len = Math.hypot(gx, gy) || 1;
      points.push(x + 0.5 - (d * gx) / len, y + 0.5 - (d * gy) / len);
    }
  }
  const stride = Math.max(1, Math.ceil(points.length / 2 / MAX_EDGES)) * 2;
  const ed: number[] = [];
  for (let i = 0; i + 1 < points.length; i += stride) ed.push(points[i], points[i + 1]);

  const glowWidth = detail ? Math.ceil(logoWidth / EDGE_CELL) + gpad * 2 : 1;
  const glowHeight = detail ? Math.ceil(logoHeight / EDGE_CELL) + gpad * 2 : 1;
  const tight = new Float32Array(glowWidth * glowHeight);
  for (let y = 0; detail && y < height; y++) {
    const gy = Math.floor((y - pad) / EDGE_CELL) + gpad;
    if (gy < 0 || gy >= glowHeight) continue;
    for (let x = 0; x < width; x++) {
      const gx = Math.floor((x - pad) / EDGE_CELL) + gpad;
      if (gx < 0 || gx >= glowWidth) continue;
      tight[gy * glowWidth + gx] += Math.exp(-Math.abs(field[y * width + x]) / 1.5) / (EDGE_CELL * EDGE_CELL);
    }
  }
  const wide = tight.slice();
  const tightRadius = Math.max(1, Math.round((size * 0.035) / EDGE_CELL));
  const wideRadius = Math.max(2, Math.round((size * 0.13) / EDGE_CELL));
  if (detail) {
    blurGrid(tight, glowWidth, glowHeight, tightRadius);
    blurGrid(wide, glowWidth, glowHeight, wideRadius);
  }
  const tightNorm = (Math.sqrt(2 * Math.PI * (tightRadius * tightRadius + tightRadius)) * EDGE_CELL) / 3;
  const wideNorm = (Math.sqrt(2 * Math.PI * (wideRadius * wideRadius + wideRadius)) * EDGE_CELL) / 3;
  const glow = new Float32Array(glowWidth * glowHeight * 2);
  for (let i = 0; i < glowWidth * glowHeight; i++) {
    glow[i * 2] = tight[i] * tightNorm;
    glow[i * 2 + 1] = wide[i] * wideNorm;
  }
  return {
    field,
    width,
    height,
    pad,
    ox: left - pad,
    oy: top - pad,
    logoWidth,
    logoHeight,
    size,
    edges: new Float32Array(ed),
    glow,
    glowWidth,
    glowHeight,
    glowOffset: pad - gpad * EDGE_CELL,
    cx: pad + logoWidth / 2,
    cy: pad + logoHeight / 2,
    outlines: new Map(),
  };
}

/**
 * One light [1 2 1] / 4 blur of a distance field, each way (2026-12-27, "smooth"): takes the
 * last staircase out of the traced edge so outlines and strands follow the glyph curves. A straight
 * edge's zero level does not move; a sharp corner rounds by well under a pixel.
 */
export function smoothField(field: Float32Array, w: number, h: number): void {
  if (w < 3 || h < 3) return;
  const tmp = new Float32Array(field.length);
  for (let y = 0; y < h; y++) {
    const r = y * w;
    tmp[r] = field[r];
    tmp[r + w - 1] = field[r + w - 1];
    for (let x = 1; x < w - 1; x++) tmp[r + x] = (field[r + x - 1] + 2 * field[r + x] + field[r + x + 1]) * 0.25;
  }
  for (let x = 0; x < w; x++) {
    field[x] = tmp[x];
    field[(h - 1) * w + x] = tmp[(h - 1) * w + x];
    for (let y = 1; y < h - 1; y++) field[y * w + x] = (tmp[(y - 1) * w + x] + 2 * tmp[y * w + x] + tmp[(y + 1) * w + x]) * 0.25;
  }
}

/**
 * Smooths a closed polyline (x / y pairs) with `passes` rounds of Taubin smoothing (shrink, then
 * grow back), so a marching-squares outline loses its pixel steps without pulling in from the shape.
 */
export function smoothLoop(pts: number[], passes = 2, spacing = 2): number[] {
  if (pts.length / 2 < 5) return pts;
  let a = resampleLoop(pts, spacing);
  const n = a.length / 2;
  let b = new Array<number>(pts.length);
  for (let pass = 0; pass < passes * 2; pass++) {
    const f = pass % 2 === 0 ? 0.5 : -0.53;
    for (let i = 0; i < n; i++) {
      const p = ((i + n - 1) % n) * 2;
      const q = ((i + 1) % n) * 2;
      b[i * 2] = a[i * 2] + f * ((a[p] + a[q]) / 2 - a[i * 2]);
      b[i * 2 + 1] = a[i * 2 + 1] + f * ((a[p + 1] + a[q + 1]) / 2 - a[i * 2 + 1]);
    }
    [a, b] = [b, a];
  }
  return a;
}

/** A closed polyline resampled at an even `spacing` (at least 24 points): marching-squares points sit on grid lines, unevenly. */
export function resampleLoop(pts: number[], spacing: number): number[] {
  const n = pts.length / 2;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    total += Math.hypot(pts[j * 2] - pts[i * 2], pts[j * 2 + 1] - pts[i * 2 + 1]);
  }
  const m = Math.max(24, Math.round(total / Math.max(0.25, spacing)));
  if (!(total > 0) || m >= n) return pts.slice();
  const out: number[] = [];
  const step = total / m;
  let seg = 0;
  let segStart = 0;
  let segLen = Math.hypot(pts[2] - pts[0], pts[3] - pts[1]);
  for (let k = 0; k < m; k++) {
    const d = k * step;
    while (segStart + segLen < d && seg < n - 1) {
      segStart += segLen;
      seg++;
      const j = (seg + 1) % n;
      segLen = Math.hypot(pts[j * 2] - pts[seg * 2], pts[j * 2 + 1] - pts[seg * 2 + 1]);
    }
    const j = (seg + 1) % n;
    const u = segLen > 0 ? Math.min(1, Math.max(0, (d - segStart) / segLen)) : 0;
    out.push(pts[seg * 2] + (pts[j * 2] - pts[seg * 2]) * u, pts[seg * 2 + 1] + (pts[j * 2 + 1] - pts[seg * 2 + 1]) * u);
  }
  return out;
}

/** Bilinear field sample with the source's off-grid extension (sampleField). */
export function sampleField(shape: Pick<EdgeShape, 'field' | 'width' | 'height'>, x: number, y: number): number {
  const { field, width, height } = shape;
  const cx = Math.min(Math.max(x, 0.5), width - 0.5);
  const cy = Math.min(Math.max(y, 0.5), height - 0.5);
  const x0 = Math.min(Math.floor(cx - 0.5), width - 2);
  const y0 = Math.min(Math.floor(cy - 0.5), height - 2);
  const tx = cx - 0.5 - x0;
  const ty = cy - 0.5 - y0;
  const i = y0 * width + x0;
  const top = field[i] + (field[i + 1] - field[i]) * tx;
  const bottom = field[i + width] + (field[i + width + 1] - field[i + width]) * tx;
  return top + (bottom - top) * ty + Math.hypot(x - cx, y - cy);
}

/** A stable 32-bit hash of a mask region (to reuse a traced shape while the element does not change). */
export function maskHash(alpha: ArrayLike<number>, w: number, x0: number, y0: number, x1: number, y1: number, salt = 0): number {
  let h = (2166136261 ^ salt) >>> 0;
  h = Math.imul(h ^ (x0 * 73856093) ^ (y0 * 19349663) ^ ((x1 - x0) << 16) ^ (y1 - y0), 16777619) >>> 0;
  for (let y = y0; y < y1; y++) {
    const row = y * w;
    for (let x = x0; x < x1; x++) {
      h ^= alpha[row + x] >> 2;
      h = Math.imul(h, 16777619) >>> 0;
    }
  }
  return h >>> 0;
}

// ---- outlines ---------------------------------------------------------------------------------------

/**
 * Where an outline starts (its arc length 0): 'top' = the point straight up from its centre (follows
 * a turning symbol round), 'corner' = its furthest point up-left (stays on the same spot of a letter).
 */
export type OutlineStart = 'top' | 'corner';
/** Or start at the point nearest the direction `angle` (screen radians) from (x, y), field px: a turning symbol's own "up". */
export type OutlineStartRule = OutlineStart | { x: number; y: number; angle: number };

/** The most outlines one traced piece gives (a long lyric line has one per letter; was 8, which left letters bare). */
export const MAX_PIECE_OUTLINES = 64;

/** A closed path walked by arc length (StarBorder's pointAt), clockwise on screen. */
export interface Outline {
  total: number;
  pointAt(distance: number, out: { x: number; y: number; nx: number; ny: number }): { x: number; y: number; nx: number; ny: number };
  /** For drawing the faint track. */
  trace(ctx: { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; closePath(): void }): void;
}

const wrap = (value: number, total: number) => ((value % total) + total) % total;

/** A closed polyline (x / y pairs) as an Outline. */
export function polylineOutline(pts: ArrayLike<number>): Outline | null {
  const n = pts.length / 2;
  if (n < 3) return null;
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    cum[i + 1] = cum[i] + Math.hypot(pts[j * 2] - pts[i * 2], pts[j * 2 + 1] - pts[i * 2 + 1]);
  }
  const total = cum[n];
  if (!(total > 1e-3)) return null;
  return {
    total,
    pointAt(distance, out) {
      const s = wrap(distance, total);
      let a = 0;
      let b = n;
      while (a < b) {
        const m = (a + b) >> 1;
        if (cum[m + 1] < s) a = m + 1;
        else b = m;
      }
      const i = Math.min(a, n - 1);
      const j = (i + 1) % n;
      const seg = cum[i + 1] - cum[i] || 1;
      const k = (s - cum[i]) / seg;
      const dx = pts[j * 2] - pts[i * 2];
      const dy = pts[j * 2 + 1] - pts[i * 2 + 1];
      out.x = pts[i * 2] + dx * k;
      out.y = pts[i * 2 + 1] + dy * k;
      const len = Math.hypot(dx, dy) || 1;
      out.nx = dy / len;
      out.ny = -dx / len;
      return out;
    },
    trace(ctx) {
      ctx.moveTo(pts[0], pts[1]);
      for (let i = 1; i < n; i++) ctx.lineTo(pts[i * 2], pts[i * 2 + 1]);
      ctx.closePath();
    },
  };
}

/** StarBorder's rounded-rect outline (source `outline` + `pointAt`), offset to (x, y). */
export function boxOutline(x: number, y: number, width: number, height: number, radius: number): Outline {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  const arc = (Math.PI * r) / 2;
  const across = Math.max(0, width - 2 * r);
  const down = Math.max(0, height - 2 * r);
  const segments = [
    { length: across, x: r, y: 0, dx: 1, dy: 0, angle: null as number | null },
    { length: arc, x: width - r, y: r, dx: 0, dy: 0, angle: -Math.PI / 2 },
    { length: down, x: width, y: r, dx: 0, dy: 1, angle: null },
    { length: arc, x: width - r, y: height - r, dx: 0, dy: 0, angle: 0 },
    { length: across, x: width - r, y: height, dx: -1, dy: 0, angle: null },
    { length: arc, x: r, y: height - r, dx: 0, dy: 0, angle: Math.PI / 2 },
    { length: down, x: 0, y: height - r, dx: 0, dy: -1, angle: null },
    { length: arc, x: r, y: r, dx: 0, dy: 0, angle: Math.PI },
  ];
  const total = Math.max(1, segments.reduce((sum, s) => sum + s.length, 0));
  return {
    total,
    pointAt(distance, point) {
      let s = wrap(distance, total);
      for (const segment of segments) {
        if (segment.length > 0 && s <= segment.length) {
          if (segment.angle === null) {
            point.x = x + segment.x + segment.dx * s;
            point.y = y + segment.y + segment.dy * s;
            point.nx = segment.dy;
            point.ny = -segment.dx;
          } else {
            const angle = segment.angle + s / r;
            point.nx = Math.cos(angle);
            point.ny = Math.sin(angle);
            point.x = x + segment.x + point.nx * r;
            point.y = y + segment.y + point.ny * r;
          }
          return point;
        }
        s -= segment.length;
      }
      return point;
    },
    trace(ctx) {
      const c = ctx as unknown as CanvasRenderingContext2D;
      if (typeof c.roundRect === 'function') c.roundRect(x, y, width, height, r);
      else {
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + width - r, y);
        ctx.lineTo(x + width, y + r);
        ctx.lineTo(x + width, y + height - r);
        ctx.lineTo(x + width - r, y + height);
        ctx.lineTo(x + r, y + height);
        ctx.lineTo(x, y + height - r);
        ctx.lineTo(x, y + r);
        ctx.closePath();
      }
    },
  };
}

/**
 * Closed outlines of a field at `level` (field px; 0 = the shape's edge, > 0 = that far outside it),
 * by marching squares on the cell centres. Outer outlines only (no holes, e.g. the inside of an O),
 * clockwise on screen, starting at the top (so the star's start point stays put as a symbol turns),
 * at least `minLen` long. Points are in field px.
 */
export function fieldContours(shape: Pick<EdgeShape, 'field' | 'width' | 'height'>, level: number, minLen = 6, start: OutlineStart = 'top'): number[][] {
  const { field, width: W, height: H } = shape;
  // vertex (x, y) = cell centre (x + 0.5, y + 0.5); inside = field < level
  const ex = (x: number, y: number) => 2 * (y * W + x); // edge (x, y)-(x + 1, y)
  const ey = (x: number, y: number) => 2 * (y * W + x) + 1; // edge (x, y)-(x, y + 1)
  const pos = new Map<number, [number, number]>();
  const adj = new Map<number, number[]>();
  const point = (key: number): [number, number] => {
    let p = pos.get(key);
    if (p) return p;
    const horiz = (key & 1) === 0;
    const c = key >> 1;
    const x = c % W;
    const y = (c / W) | 0;
    const a = field[c] - level;
    const b = (horiz ? field[c + 1] : field[c + W]) - level;
    const k = a === b ? 0.5 : Math.min(1, Math.max(0, a / (a - b)));
    p = horiz ? [x + 0.5 + k, y + 0.5] : [x + 0.5, y + 0.5 + k];
    pos.set(key, p);
    return p;
  };
  const link = (a: number, b: number) => {
    point(a);
    point(b);
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
  };
  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      const i = y * W + x;
      const tl = field[i] < level ? 1 : 0;
      const tr = field[i + 1] < level ? 1 : 0;
      const br = field[i + W + 1] < level ? 1 : 0;
      const bl = field[i + W] < level ? 1 : 0;
      const code = tl * 8 + tr * 4 + br * 2 + bl;
      if (code === 0 || code === 15) continue;
      const T = ex(x, y);
      const B = ex(x, y + 1);
      const L = ey(x, y);
      const R = ey(x + 1, y);
      switch (code) {
        case 1: case 14: link(L, B); break;
        case 2: case 13: link(B, R); break;
        case 3: case 12: link(L, R); break;
        case 4: case 11: link(T, R); break;
        case 6: case 9: link(T, B); break;
        case 7: case 8: link(L, T); break;
        case 5: {
          // saddle: decide by the centre value
          const c = (field[i] + field[i + 1] + field[i + W] + field[i + W + 1]) / 4 < level;
          if (c) { link(L, T); link(B, R); } else { link(L, B); link(T, R); }
          break;
        }
        case 10: {
          const c = (field[i] + field[i + 1] + field[i + W] + field[i + W + 1]) / 4 < level;
          if (c) { link(L, B); link(T, R); } else { link(L, T); link(B, R); }
          break;
        }
      }
    }
  }
  const seen = new Set<number>();
  const loops: number[][] = [];
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const loop: number[] = [];
    let prev = -1;
    let cur = start;
    let closed = false;
    for (let guard = 0; guard < 200000; guard++) {
      seen.add(cur);
      const p = pos.get(cur)!;
      loop.push(p[0], p[1]);
      const nb = adj.get(cur)!;
      const nx = nb[0] !== prev ? nb[0] : nb[1];
      if (nx === undefined) break;
      if (nx === start) {
        closed = true;
        break;
      }
      if (seen.has(nx)) break;
      prev = cur;
      cur = nx;
    }
    if (closed && loop.length >= 6) loops.push(loop);
  }
  // keep outer loops (even containment depth) of some length; clockwise; start at the top
  const area = (l: number[]) => {
    let s = 0;
    for (let i = 0; i < l.length; i += 2) {
      const j = (i + 2) % l.length;
      s += l[i] * l[j + 1] - l[j] * l[i + 1];
    }
    return s / 2;
  };
  const inside = (l: number[], px: number, py: number) => {
    let c = false;
    for (let i = 0, j = l.length - 2; i < l.length; j = i, i += 2) {
      const yi = l[i + 1];
      const yj = l[j + 1];
      if (yi > py !== yj > py && px < ((l[j] - l[i]) * (py - yi)) / (yj - yi) + l[i]) c = !c;
    }
    return c;
  };
  const len = (l: number[]) => {
    let s = 0;
    for (let i = 0; i < l.length; i += 2) {
      const j = (i + 2) % l.length;
      s += Math.hypot(l[j] - l[i], l[j + 1] - l[i + 1]);
    }
    return s;
  };
  const out: number[][] = [];
  for (const l of loops) {
    if (len(l) < minLen) continue;
    let depth = 0;
    for (const o of loops) if (o !== l && inside(o, l[0], l[1])) depth++;
    if (depth % 2 === 1) continue;
    let pts = l;
    if (area(pts) < 0) {
      const r: number[] = [];
      for (let i = pts.length - 2; i >= 0; i -= 2) r.push(pts[i], pts[i + 1]);
      pts = r;
    }
    if (start === 'corner') {
      // the outline's furthest point up and a little left (2026-12-27): it stays on the same spot of a
      // letter however the line around it is laid out, so a star counted from it never jumps (the
      // "straight up from the centre" point flips between the tops of a W, a Y or an M as the text moves)
      let best = 0;
      let bestV = Infinity;
      for (let i = 0; i < pts.length; i += 2) {
        const v = pts[i + 1] + pts[i] * 0.35;
        if (v < bestV - 1e-9) {
          bestV = v;
          best = i;
        }
      }
      out.push(best ? [...pts.slice(best), ...pts.slice(0, best)] : pts);
      continue;
    }
    // start at the top (the point nearest straight up from the centre)
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < pts.length; i += 2) {
      cx += pts[i];
      cy += pts[i + 1];
    }
    cx /= pts.length / 2;
    cy /= pts.length / 2;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      const a = Math.atan2(pts[i + 1] - cy, pts[i] - cx);
      const d = Math.abs(wrap(a + Math.PI / 2 + Math.PI, Math.PI * 2) - Math.PI);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    out.push(best ? [...pts.slice(best), ...pts.slice(0, best)] : pts);
  }
  return out;
}

/** Outlines of a traced piece at `level` field px from it, mapped by (x, y) -> (x * k + dx, y * k + dy), cached per level. */
export function shapeOutlines(shape: EdgeShape, level: number, k: number, dx: number, dy: number, rule: OutlineStartRule = 'top'): Outline[] {
  if (typeof rule === 'object') {
    // the cached outlines (from the top), each started again at the point nearest the direction
    const base = shapeLoops(shape, level, 'top');
    const out: Outline[] = [];
    for (const pts of base) {
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < pts.length; i += 2) {
        const a = Math.atan2(pts[i + 1] - rule.y, pts[i] - rule.x);
        const d = Math.abs(wrap(a - rule.angle + Math.PI, Math.PI * 2) - Math.PI);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      const o = polylineOutline(best ? [...pts.slice(best), ...pts.slice(0, best)] : pts);
      if (o) out.push(k === 1 && dx === 0 && dy === 0 ? o : mapOutline(o, k, dx, dy));
    }
    return out;
  }
  const start = rule;
  const lv = Math.round(level * 4) / 4;
  // the cache key: the level, and the start rule in the sign of a tiny offset
  const key = start === 'corner' ? -1 - lv : lv;
  let list = shape.outlines.get(key);
  if (!list) {
    list = [];
    // small loops (an i's dot, a full stop) are kept too: only specks under 6 field px are dropped (was 15 % of the piece, which dropped dots)
    for (const pts of shapeLoops(shape, lv, start)) {
      const o = polylineOutline(pts);
      if (o) list.push(o);
    }
    shape.outlines.set(key, list);
  }
  if (k === 1 && dx === 0 && dy === 0) return list;
  return list.map((o) => mapOutline(o, k, dx, dy));
}

/** The smoothed outline polylines of a piece at a level (cached on the shape). */
const loopCache = new WeakMap<EdgeShape, Map<number, number[][]>>();
function shapeLoops(shape: EdgeShape, level: number, start: OutlineStart): number[][] {
  const lv = Math.round(level * 4) / 4;
  const key = start === 'corner' ? -1 - lv : lv;
  let m = loopCache.get(shape);
  if (!m) loopCache.set(shape, (m = new Map()));
  let loops = m.get(key);
  if (!loops) {
    // small loops (an i's dot, a full stop) are kept too: only specks under ~6 field px are dropped (was 15 % of the piece, which dropped dots)
    loops = fieldContours(shape, lv, Math.max(6, Math.min(shape.size * 0.15, 6 + shape.size * 0.02)), start)
      .slice(0, MAX_PIECE_OUTLINES)
      .map((l) => smoothLoop(l));
    m.set(key, loops);
  }
  return loops;
}

function mapOutline(o: Outline, k: number, dx: number, dy: number): Outline {
  return {
    total: o.total * k,
    pointAt(d, out) {
      o.pointAt(d / k, out);
      out.x = out.x * k + dx;
      out.y = out.y * k + dy;
      return out;
    },
    trace(ctx) {
      o.trace({ moveTo: (x, y) => ctx.moveTo(x * k + dx, y * k + dy), lineTo: (x, y) => ctx.lineTo(x * k + dx, y * k + dy), closePath: () => ctx.closePath() });
    },
  };
}
