/**
 * Drawing for Word explode + Vertical bars (wordFx.ts), shared by Primo v2 and ourplaylist v2.
 *
 * Raw Canvas2D, no new dependencies. A word is rendered once as a white mask, cut into its Voronoi
 * shards and packed into a small atlas (cached per word / font / shard count / seed), so a frame only
 * draws each shard with one drawImage (no clipping per frame). The shards (and sparks) go into one
 * frame-size white layer that is tinted to the colour and composited with a cheap downsampled glow
 * (1/4 and 1/10 size), which keeps a budget Android phone inside its pixel budget.
 */
import { newCanvas, scratchCanvas, setLetterSpacing, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { hash3 } from './textSpriteCache';
import { EXPLODE_CRACK, explodeImpact, shardPose, voronoiShards, type BarState, type Pt, type VBarsSettings, type WordExplodeSettings } from './wordFx';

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
  /** Seconds since its line left. */
  age: number;
  seed: number;
}

interface Slot {
  /** Atlas rect. */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Top-left of the rect in box coordinates. */
  ox: number;
  oy: number;
  cx: number;
  cy: number;
  area: number;
}

interface WordAtlas {
  mask: ScratchCanvas;
  atlas: ScratchCanvas;
  slots: Slot[];
  /** Box size and its top-left relative to (x, baseline). */
  bw: number;
  bh: number;
  offX: number;
  offY: number;
  impact: Pt;
}

const ATLAS_CACHE = new Map<string, WordAtlas | null>();
const ATLAS_MAX = 24;

function buildAtlas(it: ExplodeWordItem, shards: number): WordAtlas | null {
  const pad = Math.ceil(it.fontPx * 0.12) + 2;
  const asc = it.fontPx * 1.02;
  const desc = it.fontPx * 0.34;
  const bw = Math.ceil(it.w + pad * 2);
  const bh = Math.ceil(asc + desc + pad * 2);
  if (bw < 2 || bh < 2 || bw * bh > 4_000_000) return null;
  const mask = newCanvas(bw, bh);
  const mc = mask?.getContext('2d') as ScratchCtx | null;
  if (!mask || !mc) return null;
  mc.clearRect(0, 0, bw, bh);
  mc.font = it.font;
  setLetterSpacing(mc, it.ls);
  mc.textAlign = 'left';
  mc.textBaseline = 'alphabetic';
  mc.fillStyle = '#ffffff';
  mc.setTransform(it.sq, 0, 0, 1, pad, pad + asc);
  mc.fillText(it.text, 0, 0);
  mc.setTransform(1, 0, 0, 1, 0, 0);
  const impact = explodeImpact(bw, bh, it.seed);
  const cells = voronoiShards(bw, bh, shards, it.seed, impact);
  // shelf-pack the cells' boxes (each with a 1 px gutter) into one atlas
  const aw = Math.max(64, Math.ceil(Math.sqrt(bw * bh * 1.6)), Math.ceil(bw * 0.6));
  const place: Array<{ x: number; y: number; w: number; h: number; ox: number; oy: number }> = [];
  let cx = 0;
  let cy = 0;
  let rowH = 0;
  for (const c of cells) {
    const ox = Math.floor(c.x0) - 1;
    const oy = Math.floor(c.y0) - 1;
    const w = Math.ceil(c.x1) + 1 - ox;
    const h = Math.ceil(c.y1) + 1 - oy;
    if (cx + w > aw) {
      cx = 0;
      cy += rowH + 1;
      rowH = 0;
    }
    place.push({ x: cx, y: cy, w, h, ox, oy });
    cx += w + 1;
    rowH = Math.max(rowH, h);
  }
  const ah = Math.max(1, cy + rowH + 1);
  const atlas = newCanvas(aw, ah);
  const ac = atlas?.getContext('2d') as ScratchCtx | null;
  if (!atlas || !ac) return null;
  ac.clearRect(0, 0, aw, ah);
  cells.forEach((c, i) => {
    const p = place[i];
    ac.save();
    ac.translate(p.x - p.ox, p.y - p.oy);
    ac.beginPath();
    c.poly.forEach(([x, y], k) => (k ? ac.lineTo(x, y) : ac.moveTo(x, y)));
    ac.closePath();
    ac.clip();
    ac.drawImage(mask as CanvasImageSource, 0, 0);
    ac.restore();
  });
  // drop the cells with (almost) no ink in them
  let data: Uint8ClampedArray | null = null;
  try {
    data = ac.getImageData(0, 0, aw, ah).data;
  } catch {
    data = null;
  }
  const slots: Slot[] = [];
  cells.forEach((c, i) => {
    const p = place[i];
    let ink = 0;
    if (data) {
      for (let y = p.y; y < p.y + p.h; y += 2) for (let x = p.x; x < p.x + p.w; x += 2) ink += data[(y * aw + x) * 4 + 3];
      if (ink < 255 * 1.5) return;
    }
    slots.push({ sx: p.x, sy: p.y, sw: p.w, sh: p.h, ox: p.ox, oy: p.oy, cx: c.cx, cy: c.cy, area: c.area });
  });
  return { mask, atlas, slots, bw, bh, offX: -pad, offY: -(pad + asc), impact };
}

function atlasFor(it: ExplodeWordItem, shards: number): WordAtlas | null {
  const key = [it.text, it.font, it.ls.toFixed(2), it.sq.toFixed(3), it.w.toFixed(1), shards, it.seed].join('|');
  if (ATLAS_CACHE.has(key)) {
    const v = ATLAS_CACHE.get(key)!;
    ATLAS_CACHE.delete(key);
    ATLAS_CACHE.set(key, v);
    return v;
  }
  const a = buildAtlas(it, shards);
  ATLAS_CACHE.set(key, a);
  while (ATLAS_CACHE.size > ATLAS_MAX) ATLAS_CACHE.delete(ATLAS_CACHE.keys().next().value as string);
  return a;
}

/** 0..1 luminance of a #rrggbb / #rgb / rgb(a)() colour (0.5 when it cannot be read). */
export function colorLuma(c: string): number {
  let r = 0;
  let g = 0;
  let b = 0;
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (h) {
    const x = h[1].length === 3 ? h[1].split('').map((q) => q + q).join('') : h[1];
    r = parseInt(x.slice(0, 2), 16);
    g = parseInt(x.slice(2, 4), 16);
    b = parseInt(x.slice(4, 6), 16);
  } else {
    const m = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(c);
    if (!m) return 0.5;
    r = +m[1];
    g = +m[2];
    b = +m[3];
  }
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** A glow in a dark colour reads as a dirty shadow: it is dimmed for dark colours. */
const glowFor = (color: string) => 0.3 + 0.7 * Math.min(1, Math.max(0, (colorLuma(color) - 0.2) / 0.4));

interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const grow = (b: Bounds, x: number, y: number, r: number) => {
  b.x0 = Math.min(b.x0, x - r);
  b.y0 = Math.min(b.y0, y - r);
  b.x1 = Math.max(b.x1, x + r);
  b.y1 = Math.max(b.y1, y + r);
};

/**
 * Tints a white layer (the `b` rect of it) to `color`, then draws it onto ctx with a soft glow under
 * it (the layer downsampled to 1/4 and 1/10 and scaled back up).
 */
function compositeLayer(ctx: CanvasRenderingContext2D, layer: { canvas: ScratchCanvas; ctx: ScratchCtx }, W: number, H: number, b: Bounds, color: string, glow01: number, alpha: number, tag: string, lowBudget = false): void {
  const x0 = Math.max(0, Math.floor(b.x0));
  const y0 = Math.max(0, Math.floor(b.y0));
  const x1 = Math.min(W, Math.ceil(b.x1));
  const y1 = Math.min(H, Math.ceil(b.y1));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return;
  const lc = layer.ctx;
  lc.save();
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.globalAlpha = 1;
  lc.globalCompositeOperation = 'source-in';
  lc.fillStyle = color;
  lc.fillRect(x0, y0, w, h);
  lc.restore();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  if (glow01 > 0.005) {
    const smooth = ctx as CanvasRenderingContext2D & { imageSmoothingQuality?: string };
    ctx.imageSmoothingEnabled = true;
    smooth.imageSmoothingQuality = 'low';
    const levels: Array<[number, number]> = lowBudget
      ? [[10, 1]]
      : [
          [4, 0.55],
          [10, 0.75],
        ];
    for (const [div, a] of levels) {
      const sw = Math.max(1, Math.round(w / div));
      const sh = Math.max(1, Math.round(h / div));
      // a fixed-size canvas per level (a canvas resized every frame is reallocated every frame)
      const g = scratchCanvas(`wfx-glow-${tag}-${div}`, Math.ceil(W / div) + 4, Math.ceil(H / div) + 4);
      if (!g) continue;
      const gc = g.ctx;
      gc.setTransform(1, 0, 0, 1, 0, 0);
      gc.globalCompositeOperation = 'source-over';
      gc.globalAlpha = 1;
      gc.clearRect(0, 0, sw + 2, sh + 2);
      (gc as CanvasRenderingContext2D).imageSmoothingEnabled = true;
      gc.drawImage(layer.canvas as CanvasImageSource, x0, y0, w, h, 1, 1, sw, sh);
      ctx.globalAlpha = Math.min(1, glow01 * a * alpha);
      const px = w / sw;
      const py = h / sh;
      // drawn slightly larger so the halo spreads past the shapes
      ctx.drawImage(g.canvas as CanvasImageSource, 0, 0, sw + 2, sh + 2, x0 - px * 1.6, y0 - py * 1.6, w + px * 3.2, h + py * 3.2);
    }
  }
  ctx.globalAlpha = alpha;
  ctx.drawImage(layer.canvas as CanvasImageSource, x0, y0, w, h, x0, y0, w, h);
  ctx.restore();
}

/**
 * Draws the exploding words (frame coordinates) in `color`. `u` = the frame's short side. Returns the
 * number of shards drawn (tests / budget).
 */
export function drawWordExplosions(ctx: CanvasRenderingContext2D, W: number, H: number, items: readonly ExplodeWordItem[], ex: WordExplodeSettings, color: string, opts: { lowBudget?: boolean } = {}): number {
  if (!items.length) return 0;
  const layer = scratchCanvas('wfx-explode-layer', W, H);
  if (!layer) return 0;
  const u = Math.min(W, H);
  const lc = layer.ctx;
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.globalCompositeOperation = 'source-over';
  lc.globalAlpha = 1;
  lc.clearRect(0, 0, W, H);
  const b: Bounds = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const shardsN = opts.lowBudget ? Math.max(12, Math.round(ex.shards * 0.6)) : ex.shards;
  const blur = (ex.blur / 100) * (opts.lowBudget ? 0.5 : 1);
  let drawn = 0;
  let flash = 0;
  for (const it of items) {
    // the Shards setting is for a word 3.2 em wide: shorter words get fewer, bigger pieces
    const nW = Math.round(Math.min(shardsN * 1.6, Math.max(8, (shardsN * it.w) / Math.max(1, it.fontPx * 3.2))));
    const A = atlasFor(it, nW);
    if (!A) continue;
    const bx = it.x + A.offX;
    const by = it.baseline + A.offY;
    if (it.age < EXPLODE_CRACK) {
      // the crack: the intact word swells a touch and flashes, then breaks
      const q = Math.sin((Math.PI * it.age) / EXPLODE_CRACK);
      const sc = 1 + 0.045 * q;
      flash = Math.max(flash, q);
      const cx = bx + A.impact[0];
      const cy = by + A.impact[1];
      lc.setTransform(sc, 0, 0, sc, cx - A.impact[0] * sc, cy - A.impact[1] * sc);
      lc.globalAlpha = 1;
      lc.drawImage(A.mask as CanvasImageSource, 0, 0);
      grow(b, bx - 4, by - 4, 0);
      grow(b, bx + A.bw * 1.06 + 4, by + A.bh * 1.06 + 4, 0);
      drawn++;
      continue;
    }
    const capPx = it.fontPx * 0.7;
    const box = { w: A.bw, h: A.bh };
    A.slots.forEach((sl, i) => {
      const pose = shardPose(sl, i, it.age, A.impact, box, ex, it.seed, u, capPx);
      if (pose.alpha <= 0.004) return;
      // motion blur: a short exposure (1/90 s) sampled densely enough (<= ~1.2 px apart) to read as a
      // smear, never as separate copies; only while the shard is moving fast
      const travel = pose.speed / 90;
      const ghosts = blur > 0.01 && travel > 1.5 ? Math.min(opts.lowBudget ? 3 : 6, Math.ceil(travel / 1.4)) : 0;
      for (let gq = ghosts; gq >= 0; gq--) {
        const p = gq ? shardPose(sl, i, Math.max(0, it.age - (gq / ghosts) * (1 / 90)), A.impact, box, ex, it.seed, u, capPx) : pose;
        const a = gq ? pose.alpha * blur * (1.6 / (ghosts + 1)) * (1 - gq / (ghosts + 1)) : pose.alpha;
        if (a <= 0.004) continue;
        const X = bx + sl.cx + p.dx;
        const Y = by + sl.cy + p.dy;
        const c = Math.cos(p.rot);
        const s = Math.sin(p.rot);
        const fx = p.flip * p.scale;
        const fy = p.scale;
        lc.setTransform(c * fx, s * fx, -s * fy, c * fy, X, Y);
        lc.globalAlpha = a;
        lc.drawImage(A.atlas as CanvasImageSource, sl.sx, sl.sy, sl.sw, sl.sh, sl.ox - sl.cx, sl.oy - sl.cy, sl.sw, sl.sh);
        grow(b, X, Y, Math.max(sl.sw, sl.sh) * 0.75 + 2);
      }
      drawn++;
    });
    // sparks: thin streaks thrown fast from the impact, gone in a few tenths of a second
    const nS = Math.round((ex.sparks / 100) * (opts.lowBudget ? 10 : 20));
    if (nS > 0) {
      lc.setTransform(1, 0, 0, 1, 0, 0);
      lc.lineCap = 'round';
      lc.strokeStyle = '#ffffff';
      const ix = bx + A.impact[0];
      const iy = by + A.impact[1];
      const g = (ex.gravity / 100) * 1.35 * u;
      for (let k = 0; k < nS; k++) {
        const tau = it.age - EXPLODE_CRACK - hash3(it.seed, 300 + k, 1) * 0.03;
        const life = (0.22 + 0.3 * hash3(it.seed, 300 + k, 2)) * Math.min(1.4, ex.duration);
        if (tau <= 0 || tau >= life) continue;
        const ang = hash3(it.seed, 300 + k, 3) * Math.PI * 2;
        const sp = (ex.strength / 100) * (0.9 * u + 2 * capPx) * (0.6 + 0.8 * hash3(it.seed, 300 + k, 4));
        const kd = 4.2;
        const pos = (tt: number) => {
          const e = (1 - Math.exp(-kd * tt)) / kd;
          return [ix + Math.cos(ang) * sp * 1.3 * e + (hash3(it.seed, 300 + k, 5) - 0.5) * A.bw * 0.6, iy + Math.sin(ang) * sp * 0.75 * e + 0.5 * g * tt * tt] as const;
        };
        const [x1, y1] = pos(tau);
        const [x0, y0] = pos(Math.max(0, tau - 0.022));
        const a = 1 - tau / life;
        lc.globalAlpha = a * a;
        lc.lineWidth = Math.max(0.8, capPx * 0.035);
        lc.beginPath();
        lc.moveTo(x0, y0);
        lc.lineTo(x1, y1);
        lc.stroke();
        grow(b, x0, y0, 3);
        grow(b, x1, y1, 3);
      }
    }
  }
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.globalAlpha = 1;
  if (!(b.x1 > b.x0)) return drawn;
  const pad = u * 0.06;
  const bb = { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad };
  compositeLayer(ctx, layer, W, H, bb, color, Math.min(1, (ex.glow / 100) * glowFor(color) * (1 + 0.5 * flash)), 1, 'ex', Boolean(opts.lowBudget));
  return drawn;
}

/**
 * Draws the vertical bars (behind the lyrics) in `color`: each bar hangs from the top edge and / or
 * rises from the bottom edge, with a rounded inner end.
 */
export function drawVBars(ctx: CanvasRenderingContext2D, W: number, H: number, bars: readonly BarState[], bs: VBarsSettings, color: string, opts: { lowBudget?: boolean } = {}): void {
  if (!bars.some((s) => s.top * H > 0.4 || s.bottom * H > 0.4)) return;
  const n = bars.length;
  const slot = W / n;
  // one path for every bar (drawn straight onto the frame: no full-size layer)
  const path = (c: CanvasRenderingContext2D | ScratchCtx, k: number) => {
    c.beginPath();
    bars.forEach((s, i) => {
      const xc = (i + 0.5) * slot * k;
      const bw = Math.min(slot * 0.98, slot * (bs.width / 100) * s.widen) * k;
      const x0 = xc - bw / 2;
      const x1 = xc + bw / 2;
      const r = bw / 2;
      const top = s.top * H * k;
      if (top > 0.4 * k) {
        const rr = Math.min(r, top);
        c.moveTo(x0, -1);
        c.lineTo(x0, top - rr);
        c.ellipse(xc, top - rr, r, rr, 0, Math.PI, 0, true);
        c.lineTo(x1, -1);
        c.closePath();
      }
      const bot = s.bottom * H * k;
      if (bot > 0.4 * k) {
        const rr = Math.min(r, bot);
        const Hk = H * k;
        c.moveTo(x0, Hk + 1);
        c.lineTo(x0, Hk - bot + rr);
        c.ellipse(xc, Hk - bot + rr, r, rr, 0, Math.PI, Math.PI * 2, false);
        c.lineTo(x1, Hk + 1);
        c.closePath();
      }
    });
  };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  const glow = (bs.glow / 100) * glowFor(color);
  if (glow > 0.005) {
    // the glow: the bars drawn small (1/6 and 1/14 size) and scaled back up, slightly wider
    const smooth = ctx as CanvasRenderingContext2D & { imageSmoothingQuality?: string };
    ctx.imageSmoothingEnabled = true;
    smooth.imageSmoothingQuality = 'low';
    // only the bands the bars are in are blitted back (the middle of the frame is left alone)
    const topPx = Math.max(...bars.map((b) => b.top)) * H;
    const botPx = Math.max(...bars.map((b) => b.bottom)) * H;
    const levels: ReadonlyArray<readonly [number, number]> = opts.lowBudget ? [[14, 0.9]] : [
      [6, 0.5],
      [14, 0.7],
    ];
    for (const [div, a] of levels) {
      const k = 1 / div;
      const sw = Math.max(2, Math.ceil(W * k));
      const sh = Math.max(2, Math.ceil(H * k));
      const g = scratchCanvas(`wfx-bars-glow-${div}`, sw, sh);
      if (!g) continue;
      const gc = g.ctx;
      gc.setTransform(1, 0, 0, 1, 0, 0);
      gc.globalAlpha = 1;
      gc.globalCompositeOperation = 'source-over';
      gc.clearRect(0, 0, sw, sh);
      gc.fillStyle = color;
      path(gc, k);
      gc.fill();
      ctx.globalAlpha = Math.min(1, glow * a * (bs.opacity / 100));
      const pad = div * 2.5;
      const blit = (y0: number, y1: number) => {
        const a0 = Math.max(0, y0);
        const a1 = Math.min(H, y1);
        if (a1 - a0 < 1) return;
        // destination rect [a0, a1] of the slightly enlarged glow image
        const scaleY = (sh * div + div * 1.6) / sh;
        const syy0 = (a0 + div * 0.8) / scaleY;
        const syy1 = (a1 + div * 0.8) / scaleY;
        ctx.drawImage(g.canvas as CanvasImageSource, 0, syy0, sw, syy1 - syy0, -div * 0.8, a0, sw * div + div * 1.6, a1 - a0);
      };
      if (topPx > 0.4) blit(0, topPx + pad);
      if (botPx > 0.4) blit(Math.max(topPx + pad, H - botPx - pad), H);
    }
  }
  ctx.globalAlpha = bs.opacity / 100;
  ctx.fillStyle = color;
  path(ctx, 1);
  ctx.fill();
  ctx.restore();
}
