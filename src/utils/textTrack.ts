/**
 * Live text tracking for the TikTok watermark (tiktokWatermark.ts): where the lyric text REALLY is on
 * this frame, after every bounce, pop, scale, camera shake, zoom, sway and screen transition a style
 * applies, without touching the style renderers.
 *
 * While tracking is on (only on frames that draw the stamp), the canvas 2D API is watched:
 *  - fillText / strokeText record the drawn text's ink box, its left-baseline point, its cap height
 *    and its rotation, through the context's current transform, on the canvas it was drawn into;
 *  - drawImage carries the boxes of a source canvas (a cached word sprite, a layer, a scene buffer)
 *    into the destination through the draw's own source -> destination mapping and transform, so text
 *    drawn into sprites and layers ends up on the frame canvas where it was finally put;
 *  - clearRect drops the boxes it clears, and a full-canvas opaque fill or image drops them all (a
 *    canvas repainted from scratch). putImageData keeps them: styles use it for pixel effects on
 *    what is already there (glitch, grain), not to replace it.
 *
 * Nothing is kept but the boxes (WeakMap per canvas, capped), and the wrappers cost one branch when
 * tracking is off.
 */
type Fn = (...args: unknown[]) => unknown;
type AnyCtx = {
  canvas?: unknown;
  getTransform?: () => DOMMatrix;
  measureText?: (t: string) => TextMetrics;
  font?: string;
  globalAlpha?: number;
  globalCompositeOperation?: string;
  filter?: string;
};

const BLUR = /blur\(\s*([\d.]+)px/;
/** The draw is blurred by more than a few % of the text's cap height (canvas px), or nearly transparent. */
function isSoft(ctx: AnyCtx, capPx: number): boolean {
  if ((ctx.globalAlpha ?? 1) < 0.3) return true;
  const f = typeof ctx.filter === 'string' ? BLUR.exec(ctx.filter) : null;
  return Boolean(f && Number(f[1]) > Math.max(0.6, 0.05 * capPx));
}

export interface TrackedText {
  /** Axis-aligned ink box (canvas px). */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Left end of the baseline (canvas px). */
  bx: number;
  by: number;
  /** Cap height (canvas px). */
  cap: number;
  /** Rotation of the text (radians). */
  ang: number;
  text: string;
  /** Drawn blurred or very faint (an echo, a ghost, a motion-blur copy), not the readable line. */
  soft?: boolean;
}

interface List {
  w: number;
  h: number;
  items: TrackedText[];
}

const MAX = 600;
const lists = new WeakMap<object, List>();
const patched = new WeakSet<object>();
let tracking = false;

function canvasOf(ctx: unknown): (object & { width?: number; height?: number }) | null {
  const c = (ctx as { canvas?: unknown } | null)?.canvas;
  return c && typeof c === 'object' ? (c as object & { width?: number; height?: number }) : null;
}

function listOf(c: object & { width?: number; height?: number }, create: boolean): List | null {
  const w = Number(c.width) || 0;
  const h = Number(c.height) || 0;
  let l = lists.get(c);
  if (l && (l.w !== w || l.h !== h)) {
    // resized: a resize clears a canvas
    l = undefined;
    lists.delete(c);
  }
  if (!l && create) {
    l = { w, h, items: [] };
    lists.set(c, l);
  }
  return l ?? null;
}

function push(l: List, it: TrackedText): void {
  if (l.items.length >= MAX) l.items.splice(0, l.items.length - MAX + 1);
  l.items.push(it);
}

type M = { a: number; b: number; c: number; d: number; e: number; f: number };
const ID: M = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
function tf(ctx: AnyCtx): M {
  try {
    const m = ctx.getTransform?.();
    return m ? { a: m.a, b: m.b, c: m.c, d: m.d, e: m.e, f: m.f } : ID;
  } catch {
    return ID;
  }
}
const ap = (m: M, x: number, y: number): [number, number] => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];

function boxThrough(m: M, x0: number, y0: number, x1: number, y1: number): [number, number, number, number] {
  const p = [ap(m, x0, y0), ap(m, x1, y0), ap(m, x0, y1), ap(m, x1, y1)];
  let a = Infinity;
  let b = Infinity;
  let c = -Infinity;
  let d = -Infinity;
  for (const [x, y] of p) {
    if (x < a) a = x;
    if (y < b) b = y;
    if (x > c) c = x;
    if (y > d) d = y;
  }
  return [a, b, c, d];
}

const PX = /(\d*\.?\d+)px/;

function recordText(ctx: AnyCtx, text: unknown, x: unknown, y: unknown): void {
  const c = canvasOf(ctx);
  if (!c || typeof text !== 'string' || !text.trim()) return;
  const X = Number(x);
  const Y = Number(y);
  if (!Number.isFinite(X) || !Number.isFinite(Y) || !ctx.measureText) return;
  let mt: TextMetrics;
  try {
    mt = ctx.measureText(text);
  } catch {
    return;
  }
  const left = X - (mt.actualBoundingBoxLeft || 0);
  const right = X + (mt.actualBoundingBoxRight || mt.width || 0);
  const top = Y - (mt.actualBoundingBoxAscent || 0);
  const bottom = Y + (mt.actualBoundingBoxDescent || 0);
  if (!(right > left) || !(bottom > top)) return;
  const base = Y - (Number.isFinite(mt.alphabeticBaseline) ? mt.alphabeticBaseline : 0);
  const fm = PX.exec(String(ctx.font || ''));
  const px = fm ? Number(fm[1]) : 0;
  const capLocal = px > 0 ? px * 0.716 : Math.max(1, base - top);
  const m = tf(ctx);
  const [x0, y0, x1, y1] = boxThrough(m, left, top, right, bottom);
  const [bx, by] = ap(m, left, base);
  const k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
  push(listOf(c, true) as List, { x0, y0, x1, y1, bx, by, cap: capLocal * k, ang: Math.atan2(m.b, m.a), text, soft: isSoft(ctx, capLocal * k) });
}

function carryImage(ctx: AnyCtx, args: unknown[]): void {
  const c = canvasOf(ctx);
  const src = args[0] as (object & { width?: number; height?: number }) | null;
  if (!c || !src || typeof src !== 'object') return;
  const sw0 = Number(src.width) || 0;
  const sh0 = Number(src.height) || 0;
  let sx = 0;
  let sy = 0;
  let sw = sw0;
  let sh = sh0;
  let dx: number;
  let dy: number;
  let dw: number;
  let dh: number;
  const n = args.map(Number);
  if (args.length >= 9) {
    [sx, sy, sw, sh, dx, dy, dw, dh] = n.slice(1, 9);
  } else if (args.length >= 5) {
    [dx, dy, dw, dh] = n.slice(1, 5);
  } else {
    [dx, dy] = n.slice(1, 3);
    dw = sw0;
    dh = sh0;
  }
  if (![sx, sy, sw, sh, dx, dy, dw, dh].every(Number.isFinite) || !(sw > 0) || !(sh > 0)) return;
  const m = tf(ctx);
  const sl = lists.get(src);
  const srcList = sl && sl.w === sw0 && sl.h === sh0 ? sl : null;
  if (!srcList || !srcList.items.length) {
    // an opaque full-canvas image (a backdrop, a video frame) paints over everything under it
    if ((ctx.globalAlpha ?? 1) >= 0.99 && (ctx.globalCompositeOperation ?? 'source-over') === 'source-over') {
      const [a, b, cc, d] = boxThrough(m, dx, dy, dx + dw, dy + dh);
      const W = Number(c.width) || 0;
      const H = Number(c.height) || 0;
      if (a <= 1 && b <= 1 && cc >= W - 1 && d >= H - 1 && !lists.has(src)) {
        const l = listOf(c, false);
        if (l && !isTransparentSource(src)) l.items.length = 0;
      }
    }
    return;
  }
  const kx = dw / sw;
  const ky = dh / sh;
  const l = listOf(c, true) as List;
  const k = Math.sqrt(Math.abs((m.a * m.d - m.b * m.c) * kx * ky)) || 1;
  const rot = Math.atan2(m.b * Math.sign(kx || 1), m.a * Math.sign(kx || 1));
  for (const it of srcList.items) {
    // only what lies inside the source rectangle
    if (it.x1 < sx || it.x0 > sx + sw || it.y1 < sy || it.y0 > sy + sh) continue;
    const lx = (v: number) => dx + (v - sx) * kx;
    const ly = (v: number) => dy + (v - sy) * ky;
    const [x0, y0, x1, y1] = boxThrough(m, lx(it.x0), ly(it.y0), lx(it.x1), ly(it.y1));
    const [bx, by] = ap(m, lx(it.bx), ly(it.by));
    push(l, { x0, y0, x1, y1, bx, by, cap: it.cap * k, ang: it.ang + rot, text: it.text, soft: it.soft || isSoft(ctx, it.cap * k) });
  }
}

/** Canvases are usually layers (transparent); images / videos / bitmaps are taken as opaque. */
function isTransparentSource(src: object): boolean {
  const name = (src as { constructor?: { name?: string } }).constructor?.name ?? '';
  return /Canvas/.test(name);
}

function clearArea(ctx: AnyCtx, args: unknown[], fill: boolean): void {
  const c = canvasOf(ctx);
  if (!c) return;
  const l = listOf(c, false);
  if (!l || !l.items.length) return;
  const [x, y, w, h] = args.map(Number);
  if (![x, y, w, h].every(Number.isFinite)) return;
  if (fill) {
    const style = (ctx as { fillStyle?: unknown }).fillStyle;
    const opaque = typeof style === 'string' && !/rgba|hsla|transparent|#[0-9a-f]{8}\b|#[0-9a-f]{4}\b/i.test(style);
    if (!opaque || (ctx.globalAlpha ?? 1) < 0.99 || (ctx.globalCompositeOperation ?? 'source-over') !== 'source-over') return;
  }
  const [a, b, cc, d] = boxThrough(tf(ctx), x, y, x + w, y + h);
  if (fill) {
    // only a fill over the whole canvas counts as a repaint
    if (!(a <= 1 && b <= 1 && cc >= l.w - 1 && d >= l.h - 1)) return;
    l.items.length = 0;
    return;
  }
  l.items = l.items.filter((it) => {
    const mx = (it.x0 + it.x1) / 2;
    const my = (it.y0 + it.y1) / 2;
    return !(mx >= a && mx <= cc && my >= b && my <= d);
  });
}

function patch(proto: Record<string, unknown> | undefined): void {
  if (!proto || patched.has(proto)) return;
  patched.add(proto);
  for (const name of ['fillText', 'strokeText'] as const) {
    const orig = proto[name] as Fn | undefined;
    if (typeof orig !== 'function') continue;
    proto[name] = function (this: AnyCtx, ...args: unknown[]) {
      if (tracking) recordText(this, args[0], args[1], args[2]);
      return orig.apply(this, args);
    };
  }
  const drawImage = proto.drawImage as Fn | undefined;
  if (typeof drawImage === 'function') {
    proto.drawImage = function (this: AnyCtx, ...args: unknown[]) {
      if (tracking) carryImage(this, args);
      return drawImage.apply(this, args);
    };
  }
  const clearRect = proto.clearRect as Fn | undefined;
  if (typeof clearRect === 'function') {
    proto.clearRect = function (this: AnyCtx, ...args: unknown[]) {
      if (tracking) clearArea(this, args, false);
      return clearRect.apply(this, args);
    };
  }
  const fillRect = proto.fillRect as Fn | undefined;
  if (typeof fillRect === 'function') {
    proto.fillRect = function (this: AnyCtx, ...args: unknown[]) {
      if (tracking) clearArea(this, args, true);
      return fillRect.apply(this, args);
    };
  }
}

/** Installs the watchers on the 2D context prototypes this context uses (idempotent). */
export function installTextTrack(ctx?: object | null): void {
  const g = globalThis as unknown as Record<string, { prototype?: Record<string, unknown> } | undefined>;
  patch(g.CanvasRenderingContext2D?.prototype);
  patch(g.OffscreenCanvasRenderingContext2D?.prototype);
  if (ctx) patch(Object.getPrototypeOf(ctx) as Record<string, unknown>);
}

/** Turns recording on / off (on only for frames that need it). */
export function setTextTracking(on: boolean): void {
  tracking = on;
}

export function isTextTracking(): boolean {
  return tracking;
}

/** Forgets what a canvas holds (the frame canvas, at the start of every frame). */
export function resetTrackedText(canvas: object | null | undefined): void {
  if (canvas) lists.delete(canvas);
}

/** The text drawn on a canvas so far (canvas px). */
export function trackedText(canvas: object | null | undefined): readonly TrackedText[] {
  if (!canvas) return [];
  const c = canvas as object & { width?: number; height?: number };
  return listOf(c, false)?.items ?? [];
}

/**
 * A canvas was copied onto another by something the 2D watchers cannot see (a WebGL pass such as
 * Deep glow): carry its text boxes along, scaled from the source's size to `width` x `height` of the
 * destination's own pixels.
 */
export function carryTrackedText(src: object | null | undefined, dstCtx: { canvas?: unknown } | null | undefined): void {
  if (!tracking || !src || !dstCtx) return;
  const s = src as object & { width?: number; height?: number };
  const c = canvasOf(dstCtx);
  if (!c || c === src) return;
  const from = listOf(s, false);
  if (!from || !from.items.length) return;
  const kx = (Number(c.width) || 1) / (Number(s.width) || 1);
  const ky = (Number(c.height) || 1) / (Number(s.height) || 1);
  const k = Math.sqrt(kx * ky);
  const l = listOf(c, true) as List;
  for (const it of from.items) push(l, { ...it, x0: it.x0 * kx, x1: it.x1 * kx, y0: it.y0 * ky, y1: it.y1 * ky, bx: it.bx * kx, by: it.by * ky, cap: it.cap * k });
}

/** Tests: record by hand. */
export function _recordTextForTest(ctx: object, text: string, x: number, y: number): void {
  recordText(ctx as AnyCtx, text, x, y);
}
