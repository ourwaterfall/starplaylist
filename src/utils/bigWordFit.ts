/**
 * "Automatic" big-word size: each big punch word is drawn as large as it can be while its glyph
 * ink (measured with actualBoundingBox metrics, letter spacing included) stays fully inside the
 * frame's safe area. Ink width and height grow linearly with font size, so the word is measured
 * once at a reference size and scaled; the result is then checked against a measurement at the
 * final size by the renderer (see fitBigWordPx's `measureAt`).
 */

export const BIG_WORD_AUTO_MARGIN = 0.06;
/** The onset "pop" scales the word up to this much, so the fit leaves room for it. */
export const BIG_WORD_POP_MAX = 1.06;
export const BIG_WORD_REF_PX = 200;

export interface BigWordInk {
  /** Ink width (left edge of first glyph to right edge of last, tracking included). */
  inkW: number;
  /** Ink height (max ascent + max descent). */
  inkH: number;
}

export interface BigWordFitBox {
  frameW: number;
  frameH: number;
  /** Where the word's ink is centred vertically (it is always centred horizontally). */
  centerY: number;
  /** Lowest y the ink may reach (e.g. the top of the bottom symbol). Defaults to the frame. */
  bottomLimit?: number;
  /** Safe margin as a fraction of the frame (default 6%). */
  margin?: number;
  /** Largest scale the word is drawn at during its pop (default 1.06). */
  popMax?: number;
  minPx?: number;
  maxPx?: number;
}

/** The safe-area half-extents the ink may use around (frameW / 2, centerY). */
export function bigWordSafeHalfExtents(box: BigWordFitBox): { halfW: number; halfH: number } {
  const margin = box.margin ?? BIG_WORD_AUTO_MARGIN;
  const mx = box.frameW * margin;
  const my = box.frameH * margin;
  const halfW = Math.max(1, box.frameW / 2 - mx);
  const top = my;
  const bottom = Math.min(box.frameH - my, box.bottomLimit ?? Infinity);
  const halfH = Math.max(1, Math.min(box.centerY - top, bottom - box.centerY));
  return { halfW, halfH };
}

/**
 * Largest font size at which ink measured at `refPx` (scaled linearly) fits the safe area.
 * Pure math, no canvas.
 */
export function autoFitBigWordPx(inkAtRef: BigWordInk, refPx: number, box: BigWordFitBox): number {
  const { halfW, halfH } = bigWordSafeHalfExtents(box);
  const pop = Math.max(1, box.popMax ?? BIG_WORD_POP_MAX);
  const w = Math.max(1e-6, inkAtRef.inkW);
  const h = Math.max(1e-6, inkAtRef.inkH);
  const scale = Math.min((2 * halfW) / (w * pop), (2 * halfH) / (h * pop));
  const px = Math.floor(refPx * scale);
  const minPx = box.minPx ?? 12;
  const maxPx = box.maxPx ?? Math.max(minPx, Math.round(box.frameH * 2));
  return Math.max(minPx, Math.min(maxPx, px));
}

/**
 * Fit using a measuring function (canvas in the renderer, a fake in tests). Measures at the
 * reference size, scales, then re-measures at the result and shrinks if hinting or kerning made
 * the real ink a little wider than the linear estimate. Never returns a size whose measured ink
 * overflows the safe area (down to minPx).
 */
export function fitBigWordPx(measureAt: (px: number) => BigWordInk, box: BigWordFitBox, refPx = BIG_WORD_REF_PX): number {
  let px = autoFitBigWordPx(measureAt(refPx), refPx, box);
  const { halfW, halfH } = bigWordSafeHalfExtents(box);
  const pop = Math.max(1, box.popMax ?? BIG_WORD_POP_MAX);
  const minPx = box.minPx ?? 12;
  for (let i = 0; i < 4 && px > minPx; i++) {
    const ink = measureAt(px);
    const over = Math.max((ink.inkW * pop) / (2 * halfW), (ink.inkH * pop) / (2 * halfH));
    if (over <= 1) break;
    px = Math.max(minPx, Math.floor(px / over) - 1);
  }
  return px;
}

/** Bounded memo for fitted sizes, keyed by font + word + frame geometry. */
const FIT_CACHE = new Map<string, number>();
export function cachedBigWordFit(key: string, compute: () => number, max = 400): number {
  const hit = FIT_CACHE.get(key);
  if (hit !== undefined) return hit;
  const val = compute();
  if (FIT_CACHE.size >= max) {
    const first = FIT_CACHE.keys().next().value;
    if (first !== undefined) FIT_CACHE.delete(first);
  }
  FIT_CACHE.set(key, val);
  return val;
}
