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

/** A fresh (unpooled) canvas, e.g. for small cached sprites. Null when no canvas can be made. */
export function newCanvas(w: number, h: number): ScratchCanvas | null {
  return make(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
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

// ---- grain / dither ------------------------------------------------------------------------------

const GRAIN_TILE = 128;
let grainCanvas: ScratchCanvas | null = null;
let grainPattern: CanvasPattern | null = null;

function grainTile(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const tile = scratchCanvas('grain-tile', GRAIN_TILE, GRAIN_TILE);
  if (!tile) return null;
  if (grainCanvas !== tile.canvas || !grainPattern) {
    const img = tile.ctx.createImageData(GRAIN_TILE, GRAIN_TILE);
    let h = 0x9e3779b9;
    for (let i = 0; i < img.data.length; i += 4) {
      // xorshift noise: white or black specks with a random small alpha (plain source-over, no blend
      // mode, so it costs one pattern fill even on phones)
      h ^= h << 13;
      h ^= h >>> 17;
      h ^= h << 5;
      const r = (h >>> 0) / 4294967296;
      const v = r < 0.5 ? 0 : 255;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = Math.round(Math.abs(r - 0.5) * 2 * 255);
    }
    tile.ctx.putImageData(img, 0, 0);
    grainCanvas = tile.canvas;
    grainPattern = ctx.createPattern(tile.canvas as CanvasImageSource, 'repeat');
  }
  return grainPattern;
}

/**
 * Light film grain / dither over the frame (breaks up banding in blurred echoes and gradients).
 * `amount` 0-100; the pattern jumps 24 times a second, the same in the preview and the export.
 */
export function drawGrain(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, t: number, amount: number, seed: number): void {
  if (amount <= 0) return;
  const pat = grainTile(ctx);
  if (!pat) return;
  const slot = Math.floor(t * 24);
  const ox = (((slot * 7919 + seed * 31) % GRAIN_TILE) + GRAIN_TILE) % GRAIN_TILE;
  const oy = (((slot * 104729 + seed * 17) % GRAIN_TILE) + GRAIN_TILE) % GRAIN_TILE;
  const k = Math.max(1, u / 720);
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = Math.min(1, amount / 100) * 0.16;
  ctx.setTransform(k, 0, 0, k, -ox * k, -oy * k);
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, W / k + ox + 1, H / k + oy + 1);
  ctx.restore();
}
