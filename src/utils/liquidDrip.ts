/**
 * Liquid drips: the shared drawing of a drip that oozes out of the bottom of a letter, pinches off
 * and falls as a stretched drop while the stub springs back into the letter (liquid text v2, the
 * Liquid Drops word effect of ourplaylist v2).
 *
 * Everything is analytic: a drip is one filled path (a flared root that merges into the letter, a
 * tapering neck and a round bulb, drawn in the text colour so it reads as one gooey body with the
 * glyph) and a detached drop is one teardrop path. No blur + threshold pass, no getImageData per
 * frame: a frame costs a handful of path fills, so it stays inside the phone budget.
 *
 * The drip's life is a pure function of its own clock u (0..1 over one period), so preview and
 * export draw the same frame for the same time and nothing snaps: the length grows on an eased curve,
 * the neck thins continuously to the pinch, the drop leaves with the speed the drip had and then
 * accelerates (gravity), and the stub retracts on a damped spring.
 */
import type { ScratchCtx } from './scratchCanvas';

type Ctx = CanvasRenderingContext2D | ScratchCtx;

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => {
  const u = clamp01((x - a) / (b - a));
  return u * u * (3 - 2 * u);
};

/** Shape of one drip at one moment (all lengths in px). */
export interface DripState {
  /** Length of the attached drip below its root (0 = nothing hangs). */
  len: number;
  /** Bulb radius at the drip's tip. */
  bulb: number;
  /** Neck width just above the bulb (0 at the pinch). */
  neck: number;
  /** Width of the flared root where the drip leaves the letter. */
  root: number;
  /** Detached drop: its centre below the root and its half-length (null while attached). */
  drop: { y: number; rx: number; ry: number } | null;
}

export interface DripShape {
  /** Max drip length before it pinches off, px. */
  maxLen: number;
  /** Stem width at the root, px (the letter stroke the drip hangs from). */
  width: number;
  /** 0..1: more = thicker neck, bigger bulb, slower ooze (viscosity). */
  goo: number;
  /** Gravity for the falling drop, px/s². */
  gravity: number;
  /** Period of the whole cycle, seconds (to turn u into time for the fall). */
  period: number;
  /** Where in the cycle (0..1) the drop pinches off. */
  pinchAt?: number;
}

/**
 * The drip at cycle position u (0..1). Ooze: 0..pinchAt (length on an accelerating ease, bulb swelling,
 * neck thinning into the pinch over the last 12 % of it); then the drop falls (it keeps the drip's
 * speed, gains gravity and stretches with its speed) and the stub springs back into the letter.
 */
export function dripAt(u: number, sh: DripShape): DripState {
  const a = sh.pinchAt ?? 0.62;
  const w = sh.width;
  const goo = clamp01(sh.goo);
  const r0 = w * (0.36 + 0.16 * goo);
  if (u <= 0 || u >= 1) return { len: 0, bulb: 0, neck: 0, root: 0, drop: null };
  const lenOf = (x: number) => sh.maxLen * (0.12 * x + 0.88 * Math.pow(x, 1.7));
  if (u < a) {
    const x = u / a;
    // the root bulge appears first (the letter bottom sags), then the drip runs out of it
    const sag = smooth(0, 0.25, x);
    const len = lenOf(x);
    const bulb = r0 * (0.55 + 0.45 * smooth(0, 0.6, x)) * sag;
    const pinch = 1 - smooth(0.86, 1, x);
    const neck = Math.max(0, bulb * (1.25 + 0.5 * goo) * (1 - 0.55 * x) * pinch);
    return { len, bulb, neck, root: w * (0.95 + 0.35 * goo) * sag, drop: null };
  }
  // detached: the drop falls from where the bulb was, the stub springs back
  const tau = (u - a) * sh.period;
  const x1 = 1 - 1e-3;
  const v0 = ((lenOf(x1) - lenOf(x1 - 0.02)) / (0.02 * a)) / sh.period; // px/s at the pinch
  const y = lenOf(1) - r0 * 0.4 + v0 * tau + 0.5 * sh.gravity * tau * tau;
  const v = v0 + sh.gravity * tau;
  const bulb = r0;
  const ry = bulb * (1.1 + Math.min(5.5, (v / Math.max(1, sh.maxLen)) * 0.9));
  const rx = bulb * Math.max(0.42, 0.9 - (ry / bulb - 1) * 0.08);
  const k = Math.exp(-5.5 * tau) * Math.cos(10 * tau);
  const stub = Math.max(0, sh.maxLen * 0.32 * k);
  const rootK = smooth(0, 1, 1 - tau / Math.max(0.05, (1 - a) * sh.period));
  return {
    len: stub,
    bulb: bulb * 0.7 * clamp01(stub / (sh.maxLen * 0.2)),
    neck: bulb * 0.9 * clamp01(stub / (sh.maxLen * 0.2)),
    root: w * (0.95 + 0.35 * goo) * (0.35 + 0.65 * rootK),
    drop: { y, rx, ry },
  };
}

/**
 * Adds one attached drip hanging from (x, y) to the current path: a concave flared root (it merges
 * into the letter's bottom edge), a tapering neck and a round bulb at the tip.
 */
export function pathDrip(ctx: Ctx, x: number, y: number, d: DripState): void {
  const root = d.root;
  if (root <= 0.3) return;
  const len = d.len;
  const hr = root / 2;
  // the flare reaches a little up into the letter so the join never shows a seam
  const up = Math.max(1, root * 0.25);
  if (len < Math.max(1.5, d.bulb * 0.8)) {
    // only the sag: a soft bump under the letter
    const bump = Math.max(len, d.bulb * 0.6);
    ctx.moveTo(x - hr, y - up);
    ctx.lineTo(x - hr, y);
    ctx.bezierCurveTo(x - hr * 0.6, y + bump * 0.2, x - hr * 0.45, y + bump, x, y + bump);
    ctx.bezierCurveTo(x + hr * 0.45, y + bump, x + hr * 0.6, y + bump * 0.2, x + hr, y);
    ctx.lineTo(x + hr, y - up);
    ctx.closePath();
    return;
  }
  const b = Math.max(0.6, d.bulb);
  const n = Math.max(0, Math.min(d.neck, root * 0.7)) / 2;
  const tipY = y + len;
  const by = tipY - b; // bulb centre
  const neckY = Math.max(y + Math.min(len * 0.35, root * 0.9), by - b * 0.9);
  ctx.moveTo(x - hr, y - up);
  ctx.lineTo(x - hr, y);
  // left flare into the neck
  ctx.bezierCurveTo(x - hr * 0.55, y + (neckY - y) * 0.15, x - n * 1.2, neckY - (neckY - y) * 0.35, x - n, neckY);
  // neck down to the bulb (thin at the pinch)
  const pinchW = Math.max(0, n * 0.8);
  ctx.bezierCurveTo(x - n, (neckY + by) / 2, x - pinchW, by - b * 0.9, x - Math.min(b * 0.98, Math.max(pinchW, b * 0.55)), by - b * 0.2);
  // bulb (round bottom)
  ctx.bezierCurveTo(x - b * 1.02, by + b * 0.55, x - b * 0.56, tipY, x, tipY);
  ctx.bezierCurveTo(x + b * 0.56, tipY, x + b * 1.02, by + b * 0.55, x + Math.min(b * 0.98, Math.max(pinchW, b * 0.55)), by - b * 0.2);
  ctx.bezierCurveTo(x + pinchW, by - b * 0.9, x + n, (neckY + by) / 2, x + n, neckY);
  ctx.bezierCurveTo(x + n * 1.2, neckY - (neckY - y) * 0.35, x + hr * 0.55, y + (neckY - y) * 0.15, x + hr, y);
  ctx.lineTo(x + hr, y - up);
  ctx.closePath();
}

/** Adds a falling drop (a teardrop: pointed on top, round at the bottom) centred at (x, cy). */
export function pathDrop(ctx: Ctx, x: number, cy: number, rx: number, ry: number): void {
  const top = cy - ry;
  const bot = cy + ry * 0.55;
  ctx.moveTo(x, top);
  ctx.bezierCurveTo(x + rx * 0.35, top + ry * 0.5, x + rx, cy - ry * 0.05, x + rx, cy + ry * 0.12);
  ctx.bezierCurveTo(x + rx, bot, x + rx * 0.5, cy + ry * 0.75, x, cy + ry * 0.75);
  ctx.bezierCurveTo(x - rx * 0.5, cy + ry * 0.75, x - rx, bot, x - rx, cy + ry * 0.12);
  ctx.bezierCurveTo(x - rx, cy - ry * 0.05, x - rx * 0.35, top + ry * 0.5, x, top);
  ctx.closePath();
}

/** The thin light streak inside a falling drop (liquid text v2's specular). */
export function strokeDropShine(ctx: Ctx, x: number, cy: number, rx: number, ry: number, color: string, alpha: number): void {
  if (alpha <= 0.01 || rx < 1.2) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(0.6, rx * 0.22);
  ctx.beginPath();
  ctx.moveTo(x - rx * 0.32, cy - ry * 0.55);
  ctx.quadraticCurveTo(x - rx * 0.5, cy, x - rx * 0.34, cy + ry * 0.45);
  ctx.stroke();
  ctx.restore();
}

// ---- where a word can drip from ----------------------------------------------------------------

export interface DripColumn {
  /** Column centre as a fraction of the word's ink width (0 = left edge). */
  at: number;
  /** Stem width as a fraction of the cap height. */
  width: number;
  /** How far below the baseline the ink reaches there, fraction of cap height (round letters). */
  below: number;
}

const columnCache = new Map<string, DripColumn[]>();

/**
 * The places a word's letters touch the baseline (stems and round bottoms), read ONCE per word
 * sprite from its alpha (one getImageData, cached by `key`). A drip hangs from one of these, so it
 * always leaves a real letter bottom, never a gap between letters. `baseRow` is the baseline's row in
 * the canvas, `cap` the cap height in its pixels; the ink is read over [x0, x1).
 */
export function dripColumnsOf(key: string, canvas: { getContext: (k: '2d') => unknown }, w: number, h: number, baseRow: number, cap: number, x0 = 0, x1 = w): DripColumn[] {
  const hit = columnCache.get(key);
  if (hit) return hit;
  const out: DripColumn[] = [];
  const c = canvas.getContext('2d') as ScratchCtx | null;
  let img: ImageData | null = null;
  try {
    img = c ? (c.getImageData(0, 0, w, h) as ImageData) : null;
  } catch {
    img = null;
  }
  if (img && cap > 0) {
    const data = img.data;
    const alphaAt = (x: number, y: number) => (x < 0 || x >= w || y < 0 || y >= h ? 0 : data[(y * w + x) * 4 + 3]);
    const row1 = Math.round(baseRow - Math.max(1, cap * 0.04));
    const row2 = Math.round(baseRow - Math.max(2, cap * 0.1));
    let s = -1;
    const runs: Array<[number, number]> = [];
    for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(w, Math.ceil(x1)); x++) {
      const ink = x < w && alphaAt(x, row1) > 128 && alphaAt(x, row2) > 128;
      if (ink && s < 0) s = x;
      if (!ink && s >= 0) {
        runs.push([s, x - 1]);
        s = -1;
      }
    }
    const span = Math.max(1, x1 - x0);
    for (const [a, b] of runs) {
      const rw = b - a + 1;
      if (rw < cap * 0.06) continue;
      const cx = Math.round((a + b) / 2);
      let below = 0;
      for (let y = Math.round(baseRow); y < h; y++) if (alphaAt(cx, y) > 128) below = y - baseRow;
      out.push({ at: (cx - x0) / span, width: Math.min(rw, cap * 0.42) / cap, below: below / cap });
    }
  }
  if (columnCache.size > 400) columnCache.clear();
  columnCache.set(key, out);
  return out;
}
