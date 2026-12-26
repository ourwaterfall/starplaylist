/**
 * Where text was really drawn this frame (its ink boxes), for every style, without touching the style
 * renderers: the canvas 2D API is watched the same way "Keep lyrics sharp" does (rain/textIsolation).
 *
 *  - fillText / strokeText: the glyphs' real bounds (measureText's actualBoundingBox*, after
 *    textAlign / textBaseline / letter spacing / maxWidth, cached per string) mapped through the
 *    context's current transform, kept on the canvas they were drawn into with how strongly they show
 *    (globalAlpha x the fill / stroke colour's alpha). Faint text (a ghost word, a trail) and text
 *    smeared by a blur filter (glows, echoes) is not the line and is skipped without measuring;
 *  - drawImage of a canvas that holds ink (a text layer, a cached word sprite) copies its boxes onto
 *    the destination canvas through the source / destination rectangles and the transform, so text
 *    composed in layers still lands on the frame canvas;
 *  - clearRect over a whole canvas forgets its boxes (a scratch layer re-used next frame); a box list
 *    recorded at another canvas size is ignored (the canvas was resized, which clears it).
 *
 * Every box carries the frame it was drawn in (`beginInkFrame` starts a frame), so `frameInk(canvas)`
 * after the style is exactly the text that reached that canvas this frame (cached sprites included),
 * whether or not the canvas was cleared. Nothing is
 * stored but a few numbers per piece of text; the boxes are only read by the TikTok watermark (Watermark
 * v3) so it can sit right against the words on screen instead of the line's nominal layout box.
 */
import { textSuppressed } from './rain/textIsolation';

type Fn = (...args: unknown[]) => unknown;

export interface InkRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** How strongly it shows (0..1): globalAlpha x the colour's alpha. */
  a: number;
  /** Drawn through a blur filter wider than a fraction of its height (a glow / echo / ghost copy). */
  blur: boolean;
  /** The frame (see `beginInkFrame`) it was drawn in. */
  f: number;
}

interface InkList {
  w: number;
  h: number;
  rects: InkRect[];
}

const MAX_RECTS = 800;
/** Text fainter than this (globalAlpha x colour alpha) is a ghost / trail / fade, not the line: not recorded. */
export const INK_MIN_ALPHA = 0.2;
const inkOf = new WeakMap<object, InkList>();
const patched = new WeakSet<object>();
/** The rain's text-free background pass draws no text: nothing to record then. */
const suppressed = textSuppressed;
let frameNo = 0;

function canvasOf(ctx: unknown): { width: number; height: number } | null {
  const c = (ctx as { canvas?: unknown } | null)?.canvas;
  return c && typeof c === 'object' ? (c as { width: number; height: number }) : null;
}

function listFor(c: { width: number; height: number }, create: boolean): InkList | null {
  let l = inkOf.get(c) ?? null;
  if (l && (l.w !== c.width || l.h !== c.height)) {
    // resized since: its content (and boxes) are gone
    inkOf.delete(c);
    l = null;
  }
  if (!l && create) {
    l = { w: c.width, h: c.height, rects: [] };
    inkOf.set(c, l);
  }
  return l;
}

/** alpha of a CSS colour string (rgba / hsla / #rrggbbaa / 'transparent'); 1 for anything else. */
export function colourAlpha(v: unknown): number {
  if (typeof v !== 'string') return 1;
  const s = v.trim().toLowerCase();
  if (s === 'transparent') return 0;
  const m = /^(?:rgba|hsla)\(([^)]*)\)$/.exec(s) ?? /^(?:rgb|hsl)\(([^)]*)\)$/.exec(s);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length >= 4) {
      const p = parts[3];
      const n = p.endsWith('%') ? parseFloat(p) / 100 : parseFloat(p);
      return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
    }
    return 1;
  }
  if (/^#[0-9a-f]{8}$/.test(s)) return parseInt(s.slice(7, 9), 16) / 255;
  if (/^#[0-9a-f]{4}$/.test(s)) return parseInt(s[4] + s[4], 16) / 255;
  return 1;
}

function blurPx(filter: unknown): number {
  if (typeof filter !== 'string' || filter === 'none') return 0;
  const m = /blur\(\s*([\d.]+)px\s*\)/.exec(filter);
  return m ? parseFloat(m[1]) : 0;
}

type M = { a: number; b: number; c: number; d: number; e: number; f: number };

function mapRect(m: M | null, x0: number, y0: number, x1: number, y1: number): [number, number, number, number] {
  if (!m) return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
  let ox0 = Infinity;
  let oy0 = Infinity;
  let ox1 = -Infinity;
  let oy1 = -Infinity;
  for (const [x, y] of [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1],
  ]) {
    const fx = m.a * x + m.c * y + m.e;
    const fy = m.b * x + m.d * y + m.f;
    if (fx < ox0) ox0 = fx;
    if (fy < oy0) oy0 = fy;
    if (fx > ox1) ox1 = fx;
    if (fy > oy1) oy1 = fy;
  }
  return [ox0, oy0, ox1, oy1];
}

function transformOf(ctx: { getTransform?: () => DOMMatrix }): M | null {
  if (typeof ctx.getTransform !== 'function') return null;
  const m = ctx.getTransform();
  if (m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0 && m.f === 0) return null;
  return m;
}

function push(l: InkList, r: InkRect): void {
  if (!(r.x1 > r.x0 && r.y1 > r.y0) || ![r.x0, r.y0, r.x1, r.y1].every(Number.isFinite)) return;
  if (l.rects.length >= MAX_RECTS) {
    // a canvas drawn into frame after frame without ever being cleared: keep this frame's boxes
    l.rects = l.rects.filter((x) => x.f === frameNo);
    if (l.rects.length >= MAX_RECTS) return;
  }
  l.rects.push(r);
}

interface TextCtx {
  measureText(t: string): TextMetrics;
  getTransform?: () => DOMMatrix;
  globalAlpha: number;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  filter?: string;
  font: string;
}

/** measureText results (the same strings are drawn frame after frame): bounded, dropped whole when full. */
const metricsCache = new Map<string, [number, number, number, number, number]>();
const alphaCache = new Map<string, number>();

function cachedAlpha(v: unknown): number {
  if (typeof v !== 'string') return 1;
  let a = alphaCache.get(v);
  if (a === undefined) {
    if (alphaCache.size > 512) alphaCache.clear();
    a = colourAlpha(v);
    alphaCache.set(v, a);
  }
  return a;
}

function fontPx(font: string): number {
  const m = /([\d.]+)px/.exec(font);
  return m ? parseFloat(m[1]) : 0;
}

function recordText(ctx: TextCtx, text: unknown, x: unknown, y: unknown, maxWidth: unknown, stroke: boolean): void {
  const c = canvasOf(ctx);
  if (!c) return;
  // faint or smeared text (glows, echoes, ghost words) is never what the stamp sits against: not
  // measured at all (cheap), only remembered as such when it is a big part of a sprite
  const a = Math.max(0, Math.min(1, ctx.globalAlpha)) * cachedAlpha(stroke ? ctx.strokeStyle : ctx.fillStyle);
  if (a < INK_MIN_ALPHA) return;
  const bl = blurPx(ctx.filter);
  if (bl > 0 && bl > 0.12 * fontPx(ctx.font)) return;
  const str = String(text ?? '');
  if (!str.trim()) return;
  const px = Number(x);
  const py = Number(y);
  if (!Number.isFinite(px) || !Number.isFinite(py)) return;
  const t = ctx as TextCtx & { textAlign?: string; textBaseline?: string; letterSpacing?: string };
  const key = `${t.font}|${t.textAlign}|${t.textBaseline}|${t.letterSpacing ?? ''}|${str}`;
  let mm = metricsCache.get(key);
  if (!mm) {
    const m = ctx.measureText(str);
    mm = [m.actualBoundingBoxLeft, m.actualBoundingBoxRight, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent, m.width];
    if (metricsCache.size > 4096) metricsCache.clear();
    metricsCache.set(key, mm);
  }
  let [L, R] = mm;
  const [, , A, D, width] = mm;
  if (![L, R, A, D].every(Number.isFinite)) return;
  // maxWidth squeezes the run horizontally around its anchor
  const mw = Number(maxWidth);
  if (Number.isFinite(mw) && mw > 0 && width > mw) {
    const k = mw / width;
    L *= k;
    R *= k;
  }
  const pad = stroke ? Math.max(0, ctx.lineWidth || 0) / 2 : 0;
  const [x0, y0, x1, y1] = mapRect(transformOf(ctx), px - L - pad, py - A - pad, px + R + pad, py + D + pad);
  push(listFor(c, true) as InkList, { x0, y0, x1, y1, a, blur: false, f: frameNo });
}

function recordImage(ctx: TextCtx & { canvas?: unknown }, args: unknown[]): void {
  const src = args[0];
  if (!src || typeof src !== 'object') return;
  const sl = inkOf.get(src as object);
  if (!sl || sl.rects.length === 0) return;
  const s = src as { width?: number; height?: number };
  if (s.width !== sl.w || s.height !== sl.h) return;
  const c = canvasOf(ctx);
  if (!c || (c as unknown) === src) return;
  const n = args.slice(1).map(Number);
  let sx = 0;
  let sy = 0;
  let sw = sl.w;
  let sh = sl.h;
  let dx: number;
  let dy: number;
  let dw = sl.w;
  let dh = sl.h;
  if (n.length >= 8) [sx, sy, sw, sh, dx, dy, dw, dh] = n;
  else if (n.length >= 4) [dx, dy, dw, dh] = n;
  else [dx, dy] = n;
  if (![sx, sy, sw, sh, dx, dy, dw, dh].every(Number.isFinite) || sw === 0 || sh === 0) return;
  const kx = dw / sw;
  const ky = dh / sh;
  const m = transformOf(ctx);
  const ga = Math.max(0, Math.min(1, ctx.globalAlpha));
  // a faint copy of a text layer (a trail, an echo) is not the line
  if (ga < INK_MIN_ALPHA) return;
  const bl = blurPx(ctx.filter);
  const dl = listFor(c, true) as InkList;
  const sx1 = sx + sw;
  const sy1 = sy + sh;
  // a layer that got text this frame is a layer repainted every frame: only this frame's text is on
  // it (older boxes may have been painted over); a canvas with only older text is a cached sprite
  const fresh = sl.rects.some((r) => r.f === frameNo);
  for (const r of sl.rects) {
    if (fresh && r.f !== frameNo) continue;
    const cx0 = Math.max(r.x0, Math.min(sx, sx1));
    const cy0 = Math.max(r.y0, Math.min(sy, sy1));
    const cx1 = Math.min(r.x1, Math.max(sx, sx1));
    const cy1 = Math.min(r.y1, Math.max(sy, sy1));
    if (!(cx1 > cx0 && cy1 > cy0)) continue;
    const [x0, y0, x1, y1] = mapRect(m, dx + (cx0 - sx) * kx, dy + (cy0 - sy) * ky, dx + (cx1 - sx) * kx, dy + (cy1 - sy) * ky);
    push(dl, { x0, y0, x1, y1, a: r.a * ga, blur: r.blur || bl > 0.12 * (y1 - y0), f: frameNo });
  }
}

function patch(proto: Record<string, unknown>): void {
  if (!proto || patched.has(proto)) return;
  patched.add(proto);
  for (const name of ['fillText', 'strokeText'] as const) {
    const orig = proto[name] as Fn | undefined;
    if (typeof orig !== 'function') continue;
    const stroke = name === 'strokeText';
    proto[name] = function (this: TextCtx, text: unknown, x: unknown, y: unknown, maxWidth?: unknown) {
      // eslint-disable-next-line prefer-rest-params
      const out = orig.apply(this, arguments as unknown as unknown[]);
      if (!suppressed()) {
        try {
          recordText(this, text, x, y, maxWidth, stroke);
        } catch {
          /* measuring is best-effort; drawing already happened */
        }
      }
      return out;
    };
  }
  const drawImage = proto.drawImage as Fn | undefined;
  if (typeof drawImage === 'function') {
    proto.drawImage = function (this: TextCtx) {
      // eslint-disable-next-line prefer-rest-params
      const out = drawImage.apply(this, arguments as unknown as unknown[]);
      if (!suppressed()) {
        try {
          // eslint-disable-next-line prefer-rest-params
          recordImage(this, Array.from(arguments));
        } catch {
          /* best-effort */
        }
      }
      return out;
    };
  }
  const clearRect = proto.clearRect as Fn | undefined;
  if (typeof clearRect === 'function') {
    proto.clearRect = function (this: TextCtx & { getTransform?: () => DOMMatrix }, x: number, y: number, w: number, h: number) {
      // eslint-disable-next-line prefer-rest-params
      const out = clearRect.apply(this, arguments as unknown as unknown[]);
      const c = canvasOf(this);
      const l = c ? inkOf.get(c) : undefined;
      if (c && l) {
        const [x0, y0, x1, y1] = mapRect(transformOf(this), x, y, x + w, y + h);
        if (x0 <= 0 && y0 <= 0 && x1 >= c.width && y1 >= c.height) inkOf.delete(c);
        else l.rects = l.rects.filter((r) => !(r.x0 >= x0 && r.y0 >= y0 && r.x1 <= x1 && r.y1 <= y1));
      }
      return out;
    };
  }
}

/** Starts recording text ink on this context's kind of canvas (and the browser's 2D contexts). Cheap to call every frame. */
export function watchTextInk(ctx?: unknown): void {
  if (typeof CanvasRenderingContext2D !== 'undefined') patch(CanvasRenderingContext2D.prototype as unknown as Record<string, unknown>);
  if (typeof OffscreenCanvasRenderingContext2D !== 'undefined') patch(OffscreenCanvasRenderingContext2D.prototype as unknown as Record<string, unknown>);
  if (ctx && typeof ctx === 'object') patch(Object.getPrototypeOf(ctx) as Record<string, unknown>);
}

/** Forgets what was drawn on the frame canvas (call before the style draws a frame). */
export function beginInkFrame(ctx: unknown): void {
  frameNo++;
  const c = canvasOf(ctx);
  if (c) inkOf.delete(c);
}

/** The ink boxes drawn on this context's canvas since the last `beginInkFrame` (canvas px). */
export function frameInk(ctx: unknown): readonly InkRect[] {
  const c = canvasOf(ctx);
  if (!c) return [];
  return (listFor(c, false)?.rects ?? []).filter((r) => r.f === frameNo);
}
