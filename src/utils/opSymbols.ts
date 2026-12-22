/**
 * The ourplaylist symbol set: vector shapes drawn with plain canvas paths (no images, so they stay
 * sharp at any size up to 800 % and any DPR, and cost a handful of path calls per frame on a phone).
 *
 * Used by the ourplaylist v2 bottom symbol and by the side / corner symbols of ourplaylist v1 + v2.
 * Every shape is drawn centred on 0,0, pointing up, fitting a circle of radius `r`, in the caller's
 * current transform (rotation / mirror / scale).
 *
 * 2026-12-22 rebuild (the user: "remove low quality ones ... make them more complete and smooth",
 * "a thickness slider so I can make the decorations thinner"):
 *  - every area is ONE closed path (no overlapping blobs, no cut-out layers): crisp edges, no seams
 *    at joins, and an outline traces exactly one contour;
 *  - each shape takes a weight 0..1 (the Thickness slider): the stroke width of outlines and line
 *    shapes (down to a hairline) and, for stars / bursts / sparkles / the moon, how fat the arms are
 *    when filled;
 *  - three paint modes: filled, outline only, or both (a soft fill under a full outline);
 *  - the jagged / lumpy / incomplete shapes were removed; old saves map to the closest kept shape
 *    (OP_SYMBOL_ALIASES).
 */

export interface OpSymbolInfo {
  id: string;
  label: string;
  /** Has a left / right (a moon, a bolt): drawn mirrored on the right-hand side. */
  directional?: boolean;
  /** Takes the Points setting (the rounded star). */
  points?: boolean;
}

/** Every symbol, in picker order. `star-n` is the reference star with its own point count. */
export const OP_SYMBOLS: OpSymbolInfo[] = [
  { id: 'star-n', label: 'Star (points)', points: true },
  { id: 'star', label: 'Star' },
  { id: 'star6', label: 'Six-point star' },
  { id: 'star7', label: '7-point star' },
  { id: 'sparkle', label: 'Sparkle' },
  { id: 'sparkle8', label: 'Twinkle (8 rays)' },
  { id: 'nova', label: 'Nova (8 equal rays)' },
  { id: 'flare', label: 'Flare (needle cross)' },
  { id: 'compass', label: 'Compass star' },
  { id: 'spike-burst', label: 'Spiky burst' },
  { id: 'starburst', label: 'Starburst' },
  { id: 'sun', label: 'Sun' },
  { id: 'asterisk', label: 'Asterisk' },
  { id: 'cross', label: 'Cross' },
  { id: 'snowflake', label: 'Snowflake' },
  { id: 'diamond', label: 'Diamond' },
  { id: 'hexagon', label: 'Hexagon' },
  { id: 'ring', label: 'Ring' },
  { id: 'dot', label: 'Dot' },
  { id: 'heart', label: 'Heart' },
  { id: 'flower', label: 'Flower' },
  { id: 'moon', label: 'Crescent moon', directional: true },
  { id: 'lightning', label: 'Lightning', directional: true },
  { id: 'infinity', label: 'Infinity' },
];

export const OP_SYMBOL_IDS: string[] = OP_SYMBOLS.map((s) => s.id);

/**
 * Symbols removed in the 2026-12-22 rebuild -> the closest kept one. Old saves keep every other
 * setting. `outline: true` = the old shape was an outline version (it opens in outline mode).
 */
export const OP_SYMBOL_ALIASES: Record<string, { to: string; outline?: boolean }> = {
  'sparkle-dots': { to: 'sparkle' },
  'star-outline': { to: 'star-n', outline: true },
  'heart-open': { to: 'heart', outline: true },
  'moon-star': { to: 'moon' },
  daisy: { to: 'flower' },
  clover: { to: 'flower' },
  butterfly: { to: 'flower' },
  note: { to: 'star' },
  notes: { to: 'star' },
  eye: { to: 'diamond' },
  'triangle-eye': { to: 'diamond' },
  gem: { to: 'diamond' },
  flame: { to: 'diamond' },
  atom: { to: 'ring' },
  planet: { to: 'ring' },
  peace: { to: 'ring' },
  yinyang: { to: 'ring' },
  spiral: { to: 'ring' },
  smiley: { to: 'dot' },
  hearts: { to: 'heart' },
  maltese: { to: 'cross' },
  shuriken: { to: 'compass' },
  pinwheel: { to: 'compass' },
  crown: { to: 'star' },
};

export function opSymbolInfo(id: string): OpSymbolInfo | undefined {
  return OP_SYMBOLS.find((s) => s.id === id);
}

/** A saved symbol id -> a symbol of the set: kept ids as they are, removed ones to their closest kept one, else `d`. */
export function sanitizeSymbol(v: unknown, d: string, allowed: readonly string[] = OP_SYMBOL_IDS): string {
  if (typeof v !== 'string') return d;
  if (allowed.includes(v)) return v;
  const a = OP_SYMBOL_ALIASES[v];
  return a && allowed.includes(a.to) ? a.to : d;
}

/** True when a saved id was an outline-only shape that was folded into outline mode of another one. */
export function opSymbolWasOutline(v: unknown): boolean {
  return typeof v === 'string' && OP_SYMBOL_ALIASES[v]?.outline === true;
}

export type OpSymbolPaintMode = 'fill' | 'outline' | 'both';
export const OP_SYMBOL_PAINT_MODES: readonly OpSymbolPaintMode[] = ['fill', 'outline', 'both'];

/** What a shape asks for: paint the current path as an area (filled / outlined per mode) or as a line. */
export interface SymbolPaint {
  /** The current path is a closed area. `evenOdd` for rings with a hole. */
  area(evenOdd?: boolean): void;
  /** The current path is an open line (always stroked with the pen). */
  line(): void;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const TAU = Math.PI * 2;
const lerp = (a: number, b: number, w: number) => a + (b - a) * w;
const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.35);

/**
 * Stroke width (share of r) at weight w: hairline at 0, a bold pen at 1. Callers keep at least one
 * device pixel (drawOpSymbol), so 0 is a clean hairline at any DPR.
 */
export function opSymbolPen(w: number): number {
  const q = clamp01(w);
  return 0.004 + 0.2 * q * q + 0.04 * q;
}

/** Sharp star: tips on rOut (one value per tip, cycled), valleys on rIn. Straight edges, closed. */
function polyStar(c: Ctx, n: number, rOut: number[], rIn: number, rot = 0) {
  c.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const rr = i % 2 === 0 ? rOut[(i / 2) % rOut.length] : rIn;
    const a = rot - Math.PI / 2 + (i * Math.PI) / n;
    const x = Math.cos(a) * rr;
    const y = Math.sin(a) * rr;
    if (i) c.lineTo(x, y);
    else c.moveTo(x, y);
  }
  c.closePath();
}

/**
 * Concave star (sparkle / twinkle): tips on rOut, each side a cubic pulled toward the centre by
 * `k` (0 = needle-thin arms, 0.5 = plump). Tangents meet at the tips, so the points stay sharp
 * and the sides smooth.
 */
function concaveStar(c: Ctx, n: number, rOut: number[], k: number, rot = 0) {
  const tip = (i: number): [number, number] => {
    const a = rot - Math.PI / 2 + (i * TAU) / n;
    const rr = rOut[i % rOut.length];
    return [Math.cos(a) * rr, Math.sin(a) * rr];
  };
  c.beginPath();
  const p0 = tip(0);
  c.moveTo(p0[0], p0[1]);
  for (let i = 0; i < n; i++) {
    const a = tip(i);
    const b = tip((i + 1) % n);
    c.bezierCurveTo(a[0] * k, a[1] * k, b[0] * k, b[1] * k, b[0], b[1]);
  }
  c.closePath();
}

/** Star with rounded tips (the reference v2 star): each corner a quadratic through the vertex. */
function softStarPath(c: Ctx, n: number, rOut: number, rIn: number, round = 0.16) {
  const verts: Array<[number, number]> = [];
  for (let i = 0; i < n * 2; i++) {
    const rr = i % 2 === 0 ? rOut : rIn;
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    verts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
  }
  const total = verts.length;
  const cut = (i: number): [number, number, number, number] => {
    const p = verts[(i - 1 + total) % total];
    const v = verts[i];
    const q = verts[(i + 1) % total];
    const k = i % 2 === 0 ? round : 0.06;
    return [v[0] + (p[0] - v[0]) * k, v[1] + (p[1] - v[1]) * k, v[0] + (q[0] - v[0]) * k, v[1] + (q[1] - v[1]) * k];
  };
  c.beginPath();
  const s0 = cut(0);
  c.moveTo(s0[0], s0[1]);
  for (let i = 0; i < total; i++) {
    const [sx, sy, ex, ey] = cut(i);
    if (i) c.lineTo(sx, sy);
    c.quadraticCurveTo(verts[i][0], verts[i][1], ex, ey);
  }
  c.closePath();
}

function circle(c: Ctx, x: number, y: number, rr: number) {
  c.beginPath();
  c.arc(x, y, rr, 0, TAU);
  c.closePath();
}

/** Polar curve sampled finely (smooth at 800 %), closed. */
function polar(c: Ctx, rho: (a: number) => number, steps = 240) {
  c.beginPath();
  for (let i = 0; i < steps; i++) {
    const a = -Math.PI / 2 + (i / steps) * TAU;
    const rr = rho(a);
    const x = Math.cos(a) * rr;
    const y = Math.sin(a) * rr;
    if (i) c.lineTo(x, y);
    else c.moveTo(x, y);
  }
  c.closePath();
}

/** Spike lengths (share of r) of the spiky burst, alternating long / short, evenly spaced. */
export const SPIKE_BURST_LENGTHS = [1, 0.64];
export const SPIKE_BURST_RAYS = 12;

/** Shapes drawn with miter joins (straight-sided, no acute tips); every other one uses round joins. */
const MITER = new Set(['hexagon']);

/**
 * Draws symbol `id` at 0,0 with radius r and weight w (0..1) through `paint`. `points` is used by
 * 'star-n'. Returns false for an unknown id (nothing drawn).
 */
export function traceOpSymbol(c: Ctx, id: string, r: number, paint: SymbolPaint, points = 7, weight = 0.35, outlinePen = 0): boolean {
  const w = clamp01(weight);
  // outlined: keep arms at least ~1.5 pens wide so the two sides of a thin ray never merge into a blot
  const minIn = Math.max(0, outlinePen) * 1.5;
  const rin = (q: number) => r * Math.max(q, minIn);
  const kin = (q: number) => Math.max(q, minIn * 1.3);
  switch (id) {
    case 'star-n': {
      const n = Math.max(3, Math.min(16, Math.round(points)));
      softStarPath(c, n, r, rin(lerp(0.24, 0.72, w)), 0.14);
      paint.area();
      return true;
    }
    case 'star':
      polyStar(c, 5, [r], rin(lerp(0.2, 0.56, w)));
      paint.area();
      return true;
    case 'star6':
      polyStar(c, 6, [r], rin(lerp(0.26, 0.66, w)));
      paint.area();
      return true;
    case 'star7':
      polyStar(c, 7, [r], rin(lerp(0.3, 0.72, w)));
      paint.area();
      return true;
    case 'sparkle':
      concaveStar(c, 4, [r], kin(lerp(0.04, 0.34, w)));
      paint.area();
      return true;
    case 'sparkle8':
      concaveStar(c, 8, [r, r * 0.5], kin(lerp(0.04, 0.3, w)));
      paint.area();
      return true;
    case 'nova':
      concaveStar(c, 8, [r], kin(lerp(0.03, 0.26, w)));
      paint.area();
      return true;
    case 'flare':
      polyStar(c, 8, [r, r * 0.34], rin(lerp(0.03, 0.16, w)));
      paint.area();
      return true;
    case 'compass':
      polyStar(c, 8, [r, r * 0.56], rin(lerp(0.07, 0.3, w)));
      paint.area();
      return true;
    case 'spike-burst':
      polyStar(c, SPIKE_BURST_RAYS, SPIKE_BURST_LENGTHS.map((q) => q * r), rin(lerp(0.05, 0.3, w)));
      paint.area();
      return true;
    case 'starburst':
      polyStar(c, 16, [r], r * lerp(0.5, 0.86, w));
      paint.area();
      return true;
    case 'sun': {
      circle(c, 0, 0, r * 0.4);
      paint.area();
      c.beginPath();
      for (let i = 0; i < 12; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 6;
        const r0 = r * 0.56;
        const r1 = i % 2 ? r * 0.82 : r * 0.97;
        c.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        c.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      }
      paint.line();
      return true;
    }
    case 'asterisk':
    case 'cross': {
      const arms = id === 'asterisk' ? 3 : 2;
      const len = r * 0.95;
      c.beginPath();
      for (let i = 0; i < arms; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / arms;
        c.moveTo(Math.cos(a) * len, Math.sin(a) * len);
        c.lineTo(-Math.cos(a) * len, -Math.sin(a) * len);
      }
      paint.line();
      return true;
    }
    case 'snowflake': {
      const len = r * 0.95;
      c.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 3;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        c.moveTo(0, 0);
        c.lineTo(ca * len, sa * len);
        for (const [d, l] of [
          [0.42, 0.26],
          [0.7, 0.2],
        ] as const) {
          const bx = ca * r * d;
          const by = sa * r * d;
          for (const s of [-1, 1]) {
            const b = a + s * (Math.PI / 4);
            c.moveTo(bx, by);
            c.lineTo(bx + Math.cos(b) * r * l, by + Math.sin(b) * r * l);
          }
        }
      }
      paint.line();
      return true;
    }
    case 'diamond': {
      const hw = rin(lerp(0.3, 0.72, w));
      c.beginPath();
      c.moveTo(0, -r);
      c.lineTo(hw, 0);
      c.lineTo(0, r);
      c.lineTo(-hw, 0);
      c.closePath();
      paint.area();
      return true;
    }
    case 'hexagon':
      c.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + (i * TAU) / 6;
        const x = Math.cos(a) * r * 0.9;
        const y = Math.sin(a) * r * 0.9;
        if (i) c.lineTo(x, y);
        else c.moveTo(x, y);
      }
      c.closePath();
      paint.area();
      return true;
    case 'ring':
      circle(c, 0, 0, r * 0.82);
      paint.line();
      return true;
    case 'dot':
      circle(c, 0, 0, r * 0.5);
      paint.area();
      return true;
    case 'heart': {
      // symmetric, two cubics per side, tangent-continuous lobes, sharp bottom point and top cusp
      const s = r * 0.98;
      c.beginPath();
      c.moveTo(0, s * 0.92);
      c.bezierCurveTo(-s * 0.32, s * 0.62, -s * 1.0, s * 0.2, -s * 0.98, -s * 0.3);
      c.bezierCurveTo(-s * 0.96, -s * 0.78, -s * 0.36, -s * 0.98, 0, -s * 0.52);
      c.bezierCurveTo(s * 0.36, -s * 0.98, s * 0.96, -s * 0.78, s * 0.98, -s * 0.3);
      c.bezierCurveTo(s * 1.0, s * 0.2, s * 0.32, s * 0.62, 0, s * 0.92);
      c.closePath();
      paint.area();
      return true;
    }
    case 'flower': {
      // five round petals as one smooth contour (no overlapping circles)
      const inner = lerp(0.28, 0.62, w);
      polar(c, (a) => r * (inner + (0.98 - inner) * Math.pow(0.5 + 0.5 * Math.cos(5 * (a + Math.PI / 2)), 0.55)));
      paint.area();
      return true;
    }
    case 'moon': {
      // crescent: outer circle minus an equal circle shifted right by d (the thickness)
      const R = r * 0.92;
      const d = Math.max(R * lerp(0.16, 0.78, w), r * minIn * 1.5);
      const h = Math.sqrt(Math.max(0, R * R - (d / 2) * (d / 2)));
      c.save();
      c.rotate(-0.35);
      c.beginPath();
      c.arc(0, 0, R, Math.atan2(h, d / 2), Math.atan2(-h, d / 2) + TAU, false);
      c.arc(d, 0, R, Math.atan2(-h, -d / 2), Math.atan2(h, -d / 2), true);
      c.closePath();
      c.restore();
      paint.area();
      return true;
    }
    case 'lightning': {
      const k = lerp(0.7, 1.15, w);
      c.beginPath();
      c.moveTo(r * 0.22, -r);
      c.lineTo(-r * 0.5 * k, r * 0.12);
      c.lineTo(-r * 0.02, r * 0.12);
      c.lineTo(-r * 0.22, r);
      c.lineTo(r * 0.5 * k, -r * 0.16);
      c.lineTo(r * 0.04, -r * 0.16);
      c.closePath();
      paint.area();
      return true;
    }
    case 'infinity': {
      // lemniscate of Bernoulli, sampled finely, closed
      const a = r * 0.96;
      c.beginPath();
      const steps = 200;
      for (let i = 0; i < steps; i++) {
        const t = (i / steps) * TAU;
        const den = 1 + Math.sin(t) ** 2;
        const x = (a * Math.cos(t)) / den;
        const y = (a * Math.sin(t) * Math.cos(t)) / den;
        if (i) c.lineTo(x, y);
        else c.moveTo(x, y);
      }
      c.closePath();
      paint.line();
      return true;
    }
    default:
      return false;
  }
}

export interface DrawSymbolStyle {
  color: string;
  /** Thickness 0..1: pen width of outlines / lines (0 = hairline) and arm width of filled stars. Default 0.35. */
  weight?: number;
  /** Filled, outline only, or both (a soft fill under the outline). Default 'fill'. */
  mode?: OpSymbolPaintMode;
  /** Opacity of the fill in 'both' mode, 0..1. */
  fillOpacity?: number;
  /** Glow 0..1 (a soft halo in the symbol colour). */
  glow?: number;
  points?: number;
  /** Kept for callers of the old API; symbols no longer have cut-outs, so it is not needed. */
  holeColor?: string;
}

/** Device pixels per path unit of the current transform (so a hairline is one real pixel). */
function deviceScale(c: Ctx): number {
  const getT = (c as { getTransform?: () => DOMMatrix }).getTransform;
  if (typeof getT !== 'function') return 1;
  const m = getT.call(c);
  return Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
}

/**
 * Draws a symbol at 0,0 of the current transform (which may rotate, mirror and scale it). Pens never
 * go below one device pixel (a hairline stays visible and anti-aliased at any DPR).
 */
export function drawOpSymbol(c: Ctx, id: string, r: number, st: DrawSymbolStyle): void {
  const w = clamp01(st.weight ?? 0.35);
  const mode = st.mode ?? 'fill';
  const px = 1 / deviceScale(c);
  const pen = Math.max(px, opSymbolPen(w) * r);
  c.save();
  c.fillStyle = st.color;
  c.strokeStyle = st.color;
  c.lineWidth = pen;
  c.lineCap = 'round';
  c.lineJoin = MITER.has(id) ? 'miter' : 'round';
  c.miterLimit = 4;
  const glow = clamp01(st.glow ?? 0);
  if (glow > 0) {
    c.shadowColor = st.color;
    c.shadowBlur = glow * r * 0.7 * deviceScale(c);
    c.shadowOffsetX = 0;
    c.shadowOffsetY = 0;
  }
  const fo = Math.min(1, Math.max(0, st.fillOpacity ?? 0.35));
  const paint: SymbolPaint = {
    area(evenOdd) {
      const rule: CanvasFillRule = evenOdd ? 'evenodd' : 'nonzero';
      if (mode === 'fill') c.fill(rule);
      else if (mode === 'outline') c.stroke();
      else {
        if (fo > 0) {
          const ga = c.globalAlpha;
          c.globalAlpha = ga * fo;
          c.fill(rule);
          c.globalAlpha = ga;
        }
        c.stroke();
      }
    },
    line() {
      c.stroke();
    },
  };
  traceOpSymbol(c, id, r, paint, st.points ?? 7, w, mode === 'fill' ? 0 : pen / r);
  c.restore();
}
