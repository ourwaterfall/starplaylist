/**
 * Reusable offscreen canvases for renderers that compose a frame in layers (kenn v1, natlusmd v1).
 * Uses a DOM canvas in the browser, an OffscreenCanvas in a worker, and a factory registered with
 * `setScratchCanvasFactory` elsewhere (tests / frame harnesses).
 */
export type ScratchCanvas = HTMLCanvasElement | OffscreenCanvas;
export type ScratchCtx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

type Factory = (w: number, h: number) => ScratchCanvas;
let factory: Factory | null = null;

/** Override how scratch canvases are made (node harnesses without a DOM). */
export function setScratchCanvasFactory(f: Factory | null): void {
  factory = f;
  pool.clear();
}

const pool = new Map<string, ScratchCanvas>();

function make(w: number, h: number): ScratchCanvas | null {
  if (factory) return factory(w, h);
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  return null;
}

/** A canvas of at least this size for `key` (cleared by the caller). Null when no canvas can be made. */
export function scratchCanvas(key: string, w: number, h: number): { canvas: ScratchCanvas; ctx: ScratchCtx } | null {
  const W = Math.max(1, Math.round(w));
  const H = Math.max(1, Math.round(h));
  let c = pool.get(key) ?? null;
  if (!c) {
    c = make(W, H);
    if (!c) return null;
    pool.set(key, c);
  }
  if (c.width !== W || c.height !== H) {
    c.width = W;
    c.height = H;
  }
  const ctx = c.getContext('2d') as ScratchCtx | null;
  if (!ctx) return null;
  return { canvas: c, ctx };
}

/** Sets letter spacing when the canvas supports it; returns false when it does not. */
export function setLetterSpacing(ctx: ScratchCtx | CanvasRenderingContext2D, px: number): boolean {
  const c = ctx as unknown as { letterSpacing?: string };
  if (typeof c.letterSpacing !== 'string') return false;
  const v = `${Math.round(px * 100) / 100}px`;
  if (c.letterSpacing !== v) c.letterSpacing = v;
  return true;
}
