/**
 * Drawing for Word explode + Closing bars (wordFx.ts v2), shared by Primo v2 and ourplaylist v2.
 *
 * Raw Canvas2D, no new dependencies, no offscreen layers:
 *  - the explode draws each letter (whole glyph) with one fillText under its own transform, or the
 *    word ring's copies;
 *  - the bars are two rectangles. 'Invert colours' swaps the screen's two colours A and B inside them
 *    exactly (p -> A + B - p per channel, so the text and any blend between the two colours swap too):
 *    a 'difference' with white (255 - p), then 'lighter' adds (A + B - 255) where positive and a
 *    difference / lighter / difference sandwich takes it off where negative. 3 to 5 fills of two
 *    rectangles, cheap on a phone.
 */
import { setLetterSpacing } from './scratchCanvas';
import { burstPose, letterPose, ringPose, RING_COPIES, type BarsGap, type BarsSettings, type WordExplodeSettings } from './wordFx';

/** One word to explode, as the style drew it when its line left the screen. */
export interface ExplodeWordItem {
  text: string;
  /** Canvas font string (weight, px, family). */
  font: string;
  /** Font size, px. */
  fontPx: number;
  /** Letter spacing, px (0 = none). */
  ls: number;
  /** Horizontal squeeze (1 = none), about the word's left edge. */
  sq: number;
  /** Left edge and alphabetic baseline, px. */
  x: number;
  baseline: number;
  /** Drawn width, px. */
  w: number;
  /** Seconds since its explosion started. */
  age: number;
  /** The explosion's length, s (v3: Duration, or shorter so it is gone when the next line appears). */
  dur?: number;
  seed: number;
}

/** Where an exploding word sits on its line, frame px: its words are not drawn there while it explodes. */
export function explodeHideRect(it: ExplodeWordItem): [number, number, number, number] {
  const pad = it.fontPx * 0.09;
  return [it.x - pad, it.baseline - it.fontPx * 1.15, it.w + pad * 2, it.fontPx * 1.5];
}

/**
 * Clips everything drawn after it (until the caller's restore) to outside the rectangles: the line's
 * exploding words disappear the moment their letters burst out, the other words stay.
 */
export function clipOutRects(ctx: CanvasRenderingContext2D, W: number, H: number, rects: ReadonlyArray<readonly [number, number, number, number]>): void {
  if (!rects.length) return;
  ctx.beginPath();
  ctx.rect(-W, -H, W * 3, H * 3);
  for (const [x, y, w, h] of rects) {
    // the inner rectangles wound the other way: 'evenodd' and 'nonzero' both cut them out
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x + w, y);
    ctx.closePath();
  }
  ctx.clip('evenodd');
}

/** [r, g, b] 0-255 of a #rgb / #rrggbb / rgb(a)() colour (null when it cannot be read). */
export function parseRgb(c: string): [number, number, number] | null {
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(c).trim());
  if (h) {
    const x = h[1].length === 3 ? h[1].split('').map((q) => q + q).join('') : h[1];
    return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16)];
  }
  const m = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(String(c));
  if (!m) return null;
  return [Math.round(+m[1]), Math.round(+m[2]), Math.round(+m[3])];
}

/** 0..1 luminance of a colour (0.5 when it cannot be read). */
export function colorLuma(c: string): number {
  const p = parseRgb(c);
  if (!p) return 0.5;
  return (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255;
}

const LETTER_CACHE = new Map<string, Array<{ ch: string; cx: number; w: number }>>();
const CAP_CACHE = new Map<string, number>();

/** The font's cap height, px ('H' ink ascent; 0.7 em when the canvas cannot say) - cached per font. */
function capHeightOf(ctx: CanvasRenderingContext2D, font: string, fontPx: number): number {
  const hit = CAP_CACHE.get(font);
  if (hit !== undefined) return hit;
  ctx.save();
  ctx.font = font;
  const m = ctx.measureText('H');
  ctx.restore();
  const a = typeof m.actualBoundingBoxAscent === 'number' && m.actualBoundingBoxAscent > 0 ? m.actualBoundingBoxAscent : fontPx * 0.7;
  const cap = Math.min(fontPx * 1.2, Math.max(fontPx * 0.4, a));
  CAP_CACHE.set(font, cap);
  while (CAP_CACHE.size > 64) CAP_CACHE.delete(CAP_CACHE.keys().next().value as string);
  return cap;
}

/** The word's letters (graphemes) and each one's centre x from the word's left edge, px (cached). */
function lettersOf(ctx: CanvasRenderingContext2D, it: ExplodeWordItem): Array<{ ch: string; cx: number; w: number }> {
  const key = `${it.font}|${it.ls.toFixed(2)}|${it.sq.toFixed(3)}|${it.text}`;
  const hit = LETTER_CACHE.get(key);
  if (hit) return hit;
  const chars = Array.from(it.text);
  ctx.save();
  ctx.font = it.font;
  setLetterSpacing(ctx, it.ls);
  const out: Array<{ ch: string; cx: number; w: number }> = [];
  let prefix = '';
  for (const ch of chars) {
    const x0 = prefix ? ctx.measureText(prefix).width : 0;
    const w = ctx.measureText(ch).width;
    out.push({ ch, cx: (x0 + w / 2) * it.sq, w: w * it.sq });
    prefix += ch;
  }
  ctx.restore();
  LETTER_CACHE.set(key, out);
  while (LETTER_CACHE.size > 200) LETTER_CACHE.delete(LETTER_CACHE.keys().next().value as string);
  return out;
}

/**
 * Draws the exploding words (frame coordinates) in `color`: each letter flying to its random spot, or
 * the word ring. Returns the number of glyphs drawn (tests).
 */
export function drawWordExplosions(ctx: CanvasRenderingContext2D, W: number, H: number, items: readonly ExplodeWordItem[], ex: WordExplodeSettings, color: string): number {
  if (!items.length) return 0;
  const u = Math.min(W, H);
  let drawn = 0;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if (ex.pattern === 'ring') {
    // one ring per line (its exploding words share the line's age): the copies cycle through the
    // line's words, round the middle of those words
    const groups = new Map<string, ExplodeWordItem[]>();
    for (const it of items) {
      const key = `${it.age.toFixed(5)}|${it.baseline.toFixed(1)}`;
      const g = groups.get(key);
      if (g) g.push(it);
      else groups.set(key, [it]);
    }
    for (const g of groups.values()) {
      const it0 = g[0];
      const p = ringPose(it0.age, u, { ...ex, duration: it0.dur ?? ex.duration });
      if (p.alpha <= 0.004) continue;
      const cx = (Math.min(...g.map((q) => q.x)) + Math.max(...g.map((q) => q.x + q.w))) / 2;
      const midY = it0.baseline - it0.fontPx * 0.36;
      ctx.globalAlpha = p.alpha;
      for (let j = 0; j < RING_COPIES; j++) {
        const it = g[j % g.length];
        // the copies are never bigger than the word itself, nor than a big word's ring copy (ref ~0.07 u cap)
        const k = Math.min(it.fontPx, u * 0.1) / it.fontPx;
        ctx.font = it.font;
        setLetterSpacing(ctx, it.ls);
        const th = (j / RING_COPIES) * Math.PI * 2 + p.rot;
        ctx.save();
        ctx.translate(cx + Math.cos(th) * p.r, midY + Math.sin(th) * p.r);
        // the text runs round the ring, upright at the bottom (rotation = angle - 90 deg)
        ctx.rotate(th - Math.PI / 2);
        ctx.scale(k * it.sq, k);
        ctx.fillText(it.text, 0, it.fontPx * 0.36);
        ctx.restore();
        drawn++;
      }
    }
    ctx.restore();
    return drawn;
  }
  for (const it of items) {
    ctx.font = it.font;
    // the glyph's optical middle sits ~0.36 em above the baseline
    const midY = it.baseline - it.fontPx * 0.36;
    setLetterSpacing(ctx, 0);
    const dur = it.dur ?? ex.duration;
    const exD = { ...ex, duration: dur };
    const letters = lettersOf(ctx, it);
    const n = letters.filter((g) => g.ch.trim()).length;
    const cap = ex.pattern === 'burst' ? capHeightOf(ctx, it.font, it.fontPx) : 0;
    let li = -1;
    letters.forEach((g, i) => {
      if (!g.ch.trim()) return;
      li++;
      const p = ex.pattern === 'burst' ? burstPose(li, n, it.x + g.cx, midY, it.age, dur, cap, ex, it.seed) : letterPose(i, it.x + g.cx, midY, it.age, W, H, exD, it.seed);
      if (p.alpha <= 0.004) return;
      ctx.globalAlpha = p.alpha;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(p.scale * it.sq, p.scale);
      ctx.fillText(g.ch, 0, it.fontPx * 0.36);
      ctx.restore();
      drawn++;
    });
  }
  ctx.restore();
  return drawn;
}

/** The bars' rectangles [x, y, w, h], frame px. */
export function barsRects(gap: BarsGap, dir: BarsSettings['dir'], W: number, H: number): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  if (dir === 'vertical') {
    if (gap.a > 0.3) out.push([0, 0, gap.a, H]);
    if (W - gap.b > 0.3) out.push([gap.b, 0, W - gap.b, H]);
  } else {
    if (gap.a > 0.3) out.push([0, 0, W, gap.a]);
    if (H - gap.b > 0.3) out.push([0, gap.b, W, H - gap.b]);
  }
  return out;
}

/**
 * Swaps colours A and B inside the rectangles (p -> A + B - p per channel): the background turns into
 * the text colour and the text into the background colour, blends in between swap too.
 */
export function swapColorsIn(ctx: CanvasRenderingContext2D, rects: ReadonlyArray<readonly [number, number, number, number]>, A: string, B: string): void {
  if (!rects.length) return;
  const a = parseRgb(A) ?? [0, 0, 0];
  const b = parseRgb(B) ?? [255, 255, 255];
  const sum = [a[0] + b[0] - 255, a[1] + b[1] - 255, a[2] + b[2] - 255];
  const pos = sum.map((v) => Math.max(0, v));
  const neg = sum.map((v) => Math.max(0, -v));
  // in the caller's transform (a scaled scene canvas stays right)
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.beginPath();
  for (const [x, y, w, h] of rects) ctx.rect(x, y, w, h);
  ctx.clip();
  const fill = (op: GlobalCompositeOperation, rgb: number[]) => {
    ctx.globalCompositeOperation = op;
    ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
    for (const [x, y, w, h] of rects) ctx.fillRect(x, y, w, h);
  };
  const W255 = [255, 255, 255];
  fill('difference', W255);
  if (pos.some((v) => v > 0)) fill('lighter', pos);
  if (neg.some((v) => v > 0)) {
    fill('difference', W255);
    fill('lighter', neg);
    fill('difference', W255);
  }
  ctx.restore();
}

/**
 * Draws the two bars: with 'Invert colours' the screen's two colours (bg, ink) swap inside them (call
 * it after the lyrics are drawn); otherwise solid bars in `color` at the set opacity.
 */
export function drawBars(ctx: CanvasRenderingContext2D, W: number, H: number, gap: BarsGap | null, bs: BarsSettings, colors: { bg: string; ink: string; bar: string }): void {
  if (!gap) return;
  const rects = barsRects(gap, bs.dir, W, H);
  if (!rects.length) return;
  if (bs.invert) {
    swapColorsIn(ctx, rects, colors.bg, colors.ink);
    return;
  }
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.globalAlpha = bs.opacity / 100;
  ctx.fillStyle = colors.bar;
  for (const [x, y, w, h] of rects) ctx.fillRect(x, y, w, h);
  ctx.restore();
}
