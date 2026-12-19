/**
 * Background photos prepared once for fast per-frame drawing on low-end phones:
 * - `sharp`: decoded (EXIF-rotated), down-scaled to at most `maxDim`, slightly desaturated, on a
 *   canvas so the GPU texture is uploaded once instead of re-decoding the JPEG every frame.
 * - `soft`: a tiny heavily blurred copy; drawn scaled up it gives a cheap full-frame blur for the
 *   cross-fade transitions (no ctx.filter per frame).
 */
export interface PreparedPhoto {
  id: string;
  sharp: HTMLCanvasElement;
  soft: HTMLCanvasElement;
  width: number;
  height: number;
}

let filterSupport: boolean | null = null;

/** True when CanvasRenderingContext2D.filter works (it is a no-op on older Safari). */
export function canvasFilterSupported(): boolean {
  if (filterSupport !== null) return filterSupport;
  try {
    const c = document.createElement('canvas').getContext('2d');
    if (!c || !('filter' in c)) return (filterSupport = false);
    c.filter = 'blur(2px)';
    filterSupport = c.filter === 'blur(2px)';
  } catch {
    filterSupport = false;
  }
  return filterSupport;
}

async function decode(blob: Blob): Promise<{ src: CanvasImageSource; w: number; h: number; close?: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' } as ImageBitmapOptions);
      return { src: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close() };
    } catch {
      // fall through to <img>
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { src: img, w: img.naturalWidth, h: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function preparePhoto(id: string, blob: Blob, maxDim = 1920): Promise<PreparedPhoto> {
  const d = await decode(blob);
  const k = Math.min(1, maxDim / Math.max(d.w, d.h));
  const w = Math.max(2, Math.round(d.w * k));
  const h = Math.max(2, Math.round(d.h * k));
  const sharp = document.createElement('canvas');
  sharp.width = w;
  sharp.height = h;
  const sctx = sharp.getContext('2d', { alpha: false })!;
  sctx.imageSmoothingQuality = 'high';
  if (canvasFilterSupported()) sctx.filter = 'saturate(0.82) contrast(1.04)';
  sctx.drawImage(d.src, 0, 0, w, h);
  sctx.filter = 'none';

  const ks = Math.min(1, 160 / Math.max(w, h));
  const soft = document.createElement('canvas');
  soft.width = Math.max(2, Math.round(w * ks));
  soft.height = Math.max(2, Math.round(h * ks));
  const tctx = soft.getContext('2d', { alpha: false })!;
  tctx.imageSmoothingQuality = 'high';
  if (canvasFilterSupported()) {
    // Blur at small size from a separate canvas (never draw a canvas onto itself), with an
    // oversized draw so the edges do not pull in transparent black.
    const small = document.createElement('canvas');
    small.width = soft.width;
    small.height = soft.height;
    small.getContext('2d')!.drawImage(sharp, 0, 0, small.width, small.height);
    tctx.drawImage(small, 0, 0);
    tctx.filter = 'blur(3px)';
    tctx.drawImage(small, -6, -6, soft.width + 12, soft.height + 12);
    tctx.filter = 'none';
  } else {
    const tiny = document.createElement('canvas');
    tiny.width = Math.max(2, Math.round(soft.width / 4));
    tiny.height = Math.max(2, Math.round(soft.height / 4));
    tiny.getContext('2d')!.drawImage(sharp, 0, 0, tiny.width, tiny.height);
    tctx.drawImage(tiny, 0, 0, soft.width, soft.height);
  }
  d.close?.();
  return { id, sharp, soft, width: w, height: h };
}
