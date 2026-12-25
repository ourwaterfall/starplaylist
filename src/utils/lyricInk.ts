/**
 * Lyric ink registry: where the lyrics were drawn on the current frame.
 *
 * Each style's renderer notes the rectangles of the lyric words it draws (in whatever canvas and
 * transform it is drawing with); they are mapped to frame pixels here. renderLyricFrame opens a
 * frame before the style draws and reads the rectangles afterwards, so overlays such as the glass
 * TikTok watermark can sit "near the text" without ever covering it.
 *
 * Recording is a few multiplications per word and only happens while a frame is open (no frame
 * open = no work, so renderers called directly by tests or tools are unaffected).
 */

export interface InkRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

type AnyCtx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

interface InkFrame {
  W: number;
  H: number;
  rects: InkRect[];
  /** The flat background colour behind the lyrics this frame, when the style knows it. */
  bg: string | null;
}

let frame: InkFrame | null = null;

/** Starts collecting lyric rectangles for a frame of W x H frame pixels. */
export function beginLyricInk(W: number, H: number): void {
  frame = { W, H, rects: [], bg: null };
}

/** Stops collecting and returns what was noted (frame pixels). */
export function endLyricInk(): InkRect[] {
  return endLyricInkFrame().rects;
}

/** Stops collecting and returns the rectangles and the background colour noted for the frame. */
export function endLyricInkFrame(): { rects: InkRect[]; bg: string | null } {
  const r = frame ? { rects: frame.rects, bg: frame.bg } : { rects: [], bg: null };
  frame = null;
  return r;
}

/** Notes the flat colour the style painted behind its lyrics (CSS colour), so overlays can keep contrast. */
export function noteLyricBackground(color: string | null | undefined): void {
  if (!frame || typeof color !== 'string' || !color) return;
  frame.bg = color;
}

/** Relative luminance (0..1) of a #rgb / #rrggbb / rgb() colour; null when it cannot be read. */
export function colorLuminance(color: string | null | undefined): number | null {
  if (!color) return null;
  let r: number;
  let g: number;
  let b: number;
  const c = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((x) => x + x).join('') : hex[1];
    r = parseInt(h.slice(0, 2), 16);
    g = parseInt(h.slice(2, 4), 16);
    b = parseInt(h.slice(4, 6), 16);
  } else {
    const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(c);
    if (!m) return null;
    r = +m[1];
    g = +m[2];
    b = +m[3];
  }
  const lin = (v: number) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** True while a frame is collecting (callers can skip measuring work otherwise). */
export function lyricInkActive(): boolean {
  return frame !== null;
}

/** Adds a rectangle already in frame pixels. */
export function noteLyricFrameRect(x0: number, y0: number, x1: number, y1: number): void {
  if (!frame) return;
  if (![x0, y0, x1, y1].every(Number.isFinite)) return;
  if (x1 < x0) [x0, x1] = [x1, x0];
  if (y1 < y0) [y0, y1] = [y1, y0];
  if (x1 - x0 < 0.5 || y1 - y0 < 0.5) return;
  if (frame.rects.length > 400) return;
  frame.rects.push({ x0, y0, x1, y1 });
}

/**
 * Adds a rectangle given in the context's current user space: it is mapped through the context's
 * transform and, when the context draws on a canvas of another size (an offscreen layer at a
 * different resolution, a DPR-scaled preview), scaled to frame pixels.
 */
export function noteLyricRect(ctx: AnyCtx, x: number, y: number, w: number, h: number): void {
  if (!frame) return;
  let m: DOMMatrix | null = null;
  try {
    m = ctx.getTransform();
  } catch {
    m = null;
  }
  const cw = (ctx.canvas as { width?: number }).width || frame.W;
  const ch = (ctx.canvas as { height?: number }).height || frame.H;
  const kx = frame.W / cw;
  const ky = frame.H / ch;
  const pts: Array<[number, number]> = [
    [x, y],
    [x + w, y],
    [x, y + h],
    [x + w, y + h],
  ];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [px, py] of pts) {
    const tx = m ? m.a * px + m.c * py + m.e : px;
    const ty = m ? m.b * px + m.d * py + m.f : py;
    x0 = Math.min(x0, tx * kx);
    x1 = Math.max(x1, tx * kx);
    y0 = Math.min(y0, ty * ky);
    y1 = Math.max(y1, ty * ky);
  }
  noteLyricFrameRect(x0, y0, x1, y1);
}

/**
 * Notes `text` as drawn by fillText(text, x, y) with the context's current font, alignment and
 * baseline (and transform). `sx` is an extra horizontal squeeze applied by the caller around the draw.
 */
export function noteLyricText(ctx: AnyCtx, text: string, x: number, y: number, sx = 1): void {
  if (!frame || !text) return;
  const m = ctx.measureText(text);
  const left = Number.isFinite(m.actualBoundingBoxLeft) ? m.actualBoundingBoxLeft : 0;
  const right = Number.isFinite(m.actualBoundingBoxRight) ? m.actualBoundingBoxRight : m.width;
  const px = parseFloat(/(\d+(?:\.\d+)?)px/.exec(ctx.font)?.[1] ?? '16');
  const asc = Number.isFinite(m.actualBoundingBoxAscent) ? m.actualBoundingBoxAscent : px * 0.75;
  const desc = Number.isFinite(m.actualBoundingBoxDescent) ? m.actualBoundingBoxDescent : px * 0.2;
  noteLyricRect(ctx, x - left * sx, y - asc, (left + right) * sx, asc + desc);
}
