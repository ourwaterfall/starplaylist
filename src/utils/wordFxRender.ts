/**
 * Drawing for Word explode + Closing bars (wordFx.ts v2), shared by Primo v2 and ourplaylist v2.
 *
 * Raw Canvas2D, no new dependencies, no offscreen layers:
 *  - the explode draws each letter (whole glyph) with one fillText under its own transform, or the
 *    word ring's copies;
 *  - the bars are two solid rectangles in one colour; 'Invert colours' draws the frame's content again
 *    inside them in the swapped colours (2026-12-29: no blend-mode passes, see drawBars).
 */
import { scratchCanvas, setLetterSpacing } from './scratchCanvas';
import { edgeFxColor } from './op2EdgeFx';
import { burstPose, letterPose, ringPose, RING_COPIES, type BarsGap, type BarsSettings, type WordExplodeSettings, type WordFxColors } from './wordFx';
import { barsEdgeOffsets } from './wordFx';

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

/** A closed polygon, frame px. */
export type BarsPoly = Array<[number, number]>;

/**
 * The bars as polygons at time `t` (2026-12-29): straight edges give the two rectangles; 'wavy' edges
 * (ref 1000033565) give each bar an inner edge that tilts slightly and gently waves. The wave is
 * shifted AWAY from the text by its largest bulge, so the edge never comes closer to the text than the
 * straight edge would (never touches the words).
 */
export function barsPolys(gap: BarsGap | null, bs: BarsSettings, W: number, H: number, t: number): BarsPoly[] {
  if (!gap) return [];
  if (bs.edge !== 'wavy' || (bs.tilt <= 0 && bs.wave <= 0)) return barsRects(gap, bs.dir, W, H).map(([x, y, w, h]) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
  const vertical = bs.dir === 'vertical';
  const len = vertical ? H : W;
  const axis = vertical ? W : H;
  const short = Math.min(W, H);
  const n = 48;
  const out: BarsPoly[] = [];
  const pt = (along: number, across: number): [number, number] => (vertical ? [across, along] : [along, across]);
  if (gap.a > 1.5) {
    const e = barsEdgeOffsets(bs, t, 0, len, short, n);
    const mx = Math.max(...e);
    const poly: BarsPoly = [pt(0, 0), pt(len, 0)];
    for (let k = n; k >= 0; k--) poly.push(pt((k / n) * len, Math.max(0, gap.a + e[k] - mx)));
    out.push(poly);
  }
  if (axis - gap.b > 1.5) {
    const e = barsEdgeOffsets(bs, t, 1, len, short, n);
    const mn = Math.min(...e);
    const poly: BarsPoly = [pt(0, axis), pt(len, axis)];
    for (let k = n; k >= 0; k--) poly.push(pt((k / n) * len, Math.min(axis, gap.b + e[k] - mn)));
    out.push(poly);
  }
  return out;
}

/** Adds the polygons to the current path. */
export function tracePolys(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, polys: readonly BarsPoly[]): void {
  for (const p of polys) {
    if (!p.length) continue;
    ctx.moveTo(p[0][0], p[0][1]);
    for (let k = 1; k < p.length; k++) ctx.lineTo(p[k][0], p[k][1]);
    ctx.closePath();
  }
}

/** The bars' rectangles [x, y, w, h], frame px. */
export function barsRects(gap: BarsGap, dir: BarsSettings['dir'], W: number, H: number): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  // a bar thinner than 1.5 px is gone (v4: no hairline left at the edge as a bar leaves)
  if (dir === 'vertical') {
    if (gap.a > 1.5) out.push([0, 0, gap.a, H]);
    if (W - gap.b > 1.5) out.push([gap.b, 0, W - gap.b, H]);
  } else {
    if (gap.a > 1.5) out.push([0, 0, W, gap.a]);
    if (H - gap.b > 1.5) out.push([0, gap.b, W, H - gap.b]);
  }
  return out;
}

/** The screen an effect colour is picked on: its text colour now and whether it is inverted. */
export interface WordFxScreen {
  ink: string;
  inverted: boolean;
}

/**
 * An effect's colour (letters / bars) by its colour mode, like the other effects (edgeFxColor):
 * Match = the screen's text colour now, Custom = the own colour, Custom inverted = its RGB inverse on
 * the inverted screens.
 */
export function wordFxColor(mode: WordFxColors, own: string, scr: WordFxScreen): string {
  return edgeFxColor(mode, own, { ink: scr.ink, bg: scr.ink, inverted: scr.inverted });
}

/** Whole-pixel copies of the rectangles (bars edges on pixel boundaries: no half-covered rows). */
function snapRects(rects: ReadonlyArray<readonly [number, number, number, number]>): Array<[number, number, number, number]> {
  return rects.map(([x, y, w, h]) => {
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    return [x0, y0, Math.round(x + w) - x0, Math.round(y + h) - y0] as [number, number, number, number];
  });
}

/** Clips everything drawn after it (until the caller's restore) to inside the rectangles. */
export function clipToRects(ctx: CanvasRenderingContext2D, rects: ReadonlyArray<readonly [number, number, number, number]>): void {
  ctx.beginPath();
  for (const [x, y, w, h] of rects) ctx.rect(x, y, w, h);
  ctx.clip();
}

/** A clean drawing state: plain source-over, no alpha / filter / shadow left over from earlier drawing. */
function plainState(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): void {
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.shadowColor = 'rgba(0,0,0,0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
}

/**
 * Draws the two Closing bars (2026-12-29 rewrite). Both bars are the same solid colour `bar` (the colour
 * mode's colour: Match = the screen's text colour). With 'Invert colours' on, `paintInside` then draws
 * the frame's content again inside the bars in the swapped colours (the text in the screen's background
 * colour), so the inside is inverted exactly - only plain source-over fills, no 'difference' / 'lighter'
 * blend passes (those stacked passes read the frame back and came out wrong on phones: one bar dark, the
 * other light grey, colours tinted). Off = solid bars at the set opacity over what is under them.
 * Rectangles are in the caller's transform; edges snapped to whole pixels when the transform is 1:1.
 */
export function drawBars(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  gap: BarsGap | null,
  bs: BarsSettings,
  colors: { bar: string },
  paintInside?: (c: CanvasRenderingContext2D) => void,
  t = 0
): Array<[number, number, number, number]> {
  if (!gap) return [];
  const raw = barsRects(gap, bs.dir, W, H);
  if (!raw.length) return [];
  const rects = snapRects(raw);
  // wavy edges (2026-12-29): the same, through the bars' polygons (anti-aliased, smooth edges)
  const polys = bs.edge === 'wavy' ? barsPolys(gap, bs, W, H, t) : null;
  ctx.save();
  plainState(ctx);
  const fillShape = () => {
    if (polys) {
      ctx.beginPath();
      tracePolys(ctx, polys);
      ctx.fill();
    } else for (const [x, y, w, h] of rects) ctx.fillRect(x, y, w, h);
  };
  if (bs.invert) {
    if (polys) {
      ctx.beginPath();
      tracePolys(ctx, polys);
      ctx.clip();
    } else clipToRects(ctx, rects);
    ctx.fillStyle = colors.bar;
    fillShape();
    if (paintInside) {
      ctx.save();
      paintInside(ctx);
      ctx.restore();
    }
  } else {
    ctx.globalAlpha = bs.opacity / 100;
    ctx.fillStyle = colors.bar;
    fillShape();
  }
  ctx.restore();
  return rects;
}

/**
 * Draws `src` (a frame-sized canvas: the swapped-colour copy of the frame) into `ctx` inside the bars
 * only - used after a Fractal warp, where the bars go on the warped frame so their edges stay straight.
 */
export function drawImageInRects(ctx: CanvasRenderingContext2D, src: CanvasImageSource, W: number, H: number, rects: ReadonlyArray<readonly [number, number, number, number]>, polys?: readonly BarsPoly[] | null): void {
  if (!rects.length) return;
  ctx.save();
  plainState(ctx);
  if (polys && polys.length) {
    ctx.beginPath();
    tracePolys(ctx, polys);
    ctx.clip();
  } else clipToRects(ctx, rects);
  ctx.drawImage(src, 0, 0, W, H);
  ctx.restore();
}

/**
 * `layer` (transparent, the content drawn in one colour) recoloured to `color` into the scratch canvas
 * `key`, for drawing the content again inside the bars (Primo v2: its lyrics only ever use the text colour).
 * Porter-Duff source-in only.
 */
export function tintedLayer(key: string, layer: CanvasImageSource & { width: number; height: number }, color: string): HTMLCanvasElement | null {
  const sc = scratchCanvas(key, layer.width, layer.height);
  if (!sc) return null;
  const c = sc.canvas;
  const x = sc.ctx as CanvasRenderingContext2D;
  x.save();
  x.setTransform(1, 0, 0, 1, 0, 0);
  plainState(x);
  x.clearRect(0, 0, c.width, c.height);
  x.drawImage(layer, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = color;
  x.fillRect(0, 0, c.width, c.height);
  x.restore();
  return c as HTMLCanvasElement;
}

// ---- Split big word (2026-12-29, ref 1000039822) -------------------------------------------------------

export interface SplitWordJob {
  /** The big word as shown (cased, masked). */
  text: string;
  /** Canvas font string at `px` px. */
  fontAt: (px: number) => string;
  /** Horizontal squeeze of the face (1 = none). */
  sq?: number;
  color: string;
  /** The normal line's full box (the cut is opened round it). */
  line: { x0: number; x1: number; y0: number; y1: number };
}

/** Geometry of a split: the big word's size / stretch and the cut, frame px (pure apart from measuring). */
export function splitLayout(
  measure: (font: string, text: string) => { w: number; asc: number; desc: number },
  job: SplitWordJob,
  ss: { gap: number; margin: number; size: number; stretch: number },
  W: number,
  H: number
): { px: number; sx: number; sy: number; baselineOff: number; cut: { x0: number; x1: number; y0: number; y1: number } } {
  const m = measure(job.fontAt(100), job.text);
  const sq = job.sq ?? 1;
  const w100 = Math.max(1, m.w * sq);
  // as wide as Big word width, but never taller than 88 % of the frame (a short word like ME)
  const ink100 = Math.max(1, m.asc + m.desc);
  const px = Math.min(((W * ss.size) / 100 / w100) * 100, ((H * 0.88) / ink100) * 100);
  const inkH = Math.max(1, (ink100 * px) / 100);
  const sy = Math.max(1, Math.min(ss.stretch / 100, (H * 0.88) / inkH));
  // the ink's vertical middle on the frame's middle
  const baselineOff = (((m.asc - m.desc) / 2) * px) / 100;
  const lineH = job.line.y1 - job.line.y0;
  const cy = (job.line.y0 + job.line.y1) / 2;
  const half = Math.max((H * ss.gap) / 200, lineH / 2 + H * 0.02);
  const mx = (W * ss.margin) / 100;
  const cut = { x0: Math.max(0, job.line.x0 - mx), x1: Math.min(W, job.line.x1 + mx), y0: cy - half, y1: cy + half };
  return { px, sx: sq, sy, baselineOff, cut };
}

/**
 * Draws the huge big word with the cut through it (everything inside the cut left as it is under it),
 * before the normal line is drawn on top. Returns the cut.
 */
export function drawSplitBigWord(ctx: CanvasRenderingContext2D, job: SplitWordJob, ss: { gap: number; margin: number; size: number; stretch: number }, W: number, H: number): { x0: number; x1: number; y0: number; y1: number } | null {
  if (!job.text) return null;
  const L = splitLayout(
    (font, text) => {
      ctx.save();
      ctx.font = font;
      setLetterSpacing(ctx, 0);
      const m = ctx.measureText(text);
      ctx.restore();
      return { w: m.width, asc: m.actualBoundingBoxAscent ?? 70, desc: m.actualBoundingBoxDescent ?? 0 };
    },
    job,
    ss,
    W,
    H
  );
  ctx.save();
  plainState(ctx);
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.rect(L.cut.x0, L.cut.y0, L.cut.x1 - L.cut.x0, L.cut.y1 - L.cut.y0);
  ctx.clip('evenodd');
  ctx.translate(W / 2, H / 2);
  ctx.scale(L.sx, L.sy);
  ctx.font = job.fontAt(L.px);
  setLetterSpacing(ctx, 0);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = job.color;
  ctx.fillText(job.text, 0, L.baselineOff);
  ctx.restore();
  return L.cut;
}
