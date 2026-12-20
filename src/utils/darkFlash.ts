/**
 * The dark "Flash" (strobe) at full quality (2026-12-20 request: it looked low quality).
 *
 * Before: a flat rgba(0,0,0,a) rectangle on the 8-bit frame, sampled once per frame from a pulse
 * that can run at up to 8 Hz, so at 30 fps it stepped and strobed unevenly, and dark gradients
 * crushed into visible bands.
 *
 * Now:
 *  - the pulse is integrated over a short shutter (lyrics.ts shutteredFlashAlpha, like a camera's
 *    motion blur), so fast flashes ramp smoothly from frame to frame instead of jumping;
 *  - the darkening layer is drawn at the frame's full resolution with a soft, wide vignette shape
 *    (edges go a little darker first, no hard edge anywhere) that turns uniform as the flash gets
 *    deep, so a full flash is still a clean black;
 *  - the layer carries a fixed triangular dither (±1.5 / 255 in alpha), which breaks up the 8-bit
 *    banding a large translucent fill produces on gradients and photos.
 * The WebGL paths (deepGlow, fractalWarp) do the same shaping and dithering in their shaders.
 */
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Per-pixel flash shape: `a` at the frame's edges, a little less in the middle while the flash is
 * light, exactly `a` everywhere once it is deep (so clip fades still reach black). `r` is the
 * distance from the centre in half-diagonals (0 centre … 1 corner).
 */
export function flashShape(a: number, r: number): number {
  const A = clamp01(a);
  const edge = clamp01((r - 0.1) / 0.75);
  const e = edge * edge * (3 - 2 * edge);
  return A * (1 - 0.16 * (1 - A) * (1 - e));
}

interface Template {
  w: number;
  h: number;
  /** The vignette-shaped, dithered layer for a light flash (alpha a ≈ 0.4), drawn scaled by a. */
  soft: HTMLCanvasElement;
  /** A flat, dithered black layer (deep flashes). */
  flat: HTMLCanvasElement;
}
let template: Template | null = null;

function hash(i: number): number {
  let h = Math.imul(i ^ 0x2c1b3c6d, 0x297a2d39);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 0xffffffff;
}

function makeLayer(w: number, h: number, shaped: boolean): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d');
  if (!x) return null;
  const img = x.createImageData(w, h);
  const d = img.data;
  const cx = w / 2;
  const cy = h / 2;
  const hd = Math.hypot(cx, cy) || 1;
  let p = 0;
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      // shape at a reference strength of 0.4, normalised so the edge is 1.0
      const base = shaped ? flashShape(0.4, Math.hypot(xx + 0.5 - cx, yy + 0.5 - cy) / hd) / 0.4 : 1;
      // triangular dither, ±1.5 LSB of the 0..255 alpha
      const n = (hash(p * 2 + 1) + hash(p * 2 + 7) - 1) * 1.5;
      d[p * 4 + 3] = Math.max(0, Math.min(255, Math.round(base * 252 + n)));
      p++;
    }
  }
  x.putImageData(img, 0, 0);
  return c;
}

function getTemplate(w: number, h: number): Template | null {
  if (template && template.w === w && template.h === h) return template;
  const soft = makeLayer(w, h, true);
  const flat = makeLayer(w, h, false);
  if (!soft || !flat) return null;
  template = { w, h, soft, flat };
  return template;
}

/**
 * Darken the frame on `ctx` by a dark flash of strength `alpha` (0..0.98). Full resolution, soft
 * vignette shape, dithered; cross-fades from the shaped layer to the flat one as the flash deepens.
 */
export function drawDarkFlash(ctx: CanvasRenderingContext2D, width: number, height: number, alpha: number): void {
  const a = Math.min(0.98, Math.max(0, Number.isFinite(alpha) ? alpha : 0));
  if (a <= 0.004) return;
  const W = Math.max(1, Math.round(width));
  const H = Math.max(1, Math.round(height));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  const tpl = W * H <= 4096 * 4096 ? getTemplate(W, H) : null;
  if (!tpl) {
    ctx.fillStyle = `rgba(0, 0, 0, ${a.toFixed(4)})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    return;
  }
  ctx.imageSmoothingEnabled = false;
  // 252/255 is baked into the layers (head-room for the dither); compensate here.
  const k = 255 / 252;
  // the shaped layer for light flashes, the flat one for deep ones (uniform black at the peak)
  const deep = clamp01((a - 0.35) / 0.55);
  const wDeep = deep * deep * (3 - 2 * deep);
  if (wDeep < 1) {
    ctx.globalAlpha = clamp01(a * (1 - wDeep) * k);
    ctx.drawImage(tpl.soft, 0, 0, width, height);
  }
  if (wDeep > 0) {
    // composite so the two parts add up to `a` overall: 1 - (1 - a1)(1 - a2) = a
    const a1 = a * (1 - wDeep);
    const a2 = a1 < 1 ? clamp01((a - a1) / (1 - a1)) : 0;
    ctx.globalAlpha = clamp01(a2 * k);
    ctx.drawImage(tpl.flat, 0, 0, width, height);
  }
  ctx.restore();
}
