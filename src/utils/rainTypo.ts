/**
 * rain lyrics v1: the six kinetic typography compositions (pure, DOM-free, unit-tested). Each one is a
 * line effect like random words / big words / circle / bars: a whole-frame layout where the words, the
 * colour blocks, the shapes and the inversion move together, picked per line by the planner (or forced
 * with "Effect for every line") and drawn by rainLyricsV1Renderer.ts. The background still swaps
 * cloud / black on every word, the shapes take the other ink, the text on a shape is knocked out.
 *
 *  - split   Split screen: a full-height ink panel whose edge (the seam) glides to the middle of the word
 *            being sung; the line straddles it, its letters inverting across the seam.
 *  - stack   Stacked blocks: one solid block per word, stacked in a zigzag, each wiping in from
 *            alternating sides with its word knocked out of it.
 *  - iris    Iris: every word irises open as a circle of the new background from the centre, the giant
 *            word inverting where the circle has passed; the line so far sits small under it.
 *  - grid    Grid: thin poster grid, one cell per word; the sung word's cell fills, the others hold
 *            their word (or only their number, still to come).
 *  - slash   Diagonal slash: the line set on a tilted axis, a band gliding over it like a highlighter
 *            up to the word being sung, the text inside the band inverted.
 *  - tunnel  Box tunnel: the word being sung sits in a solid box that glides along the line; on every
 *            word outlined boxes zoom out from it to the frame edges.
 *
 * Every motion is a function of time (preview = export) and of the word timings: a new word starts a
 * shape / colour event, each event eases out and ends exactly at rest (no stepped ticks, no trails,
 * no echo copies). Layouts take measured advances (em per px) and fit 9:16 and 16:9.
 */

export type RainTypoEffect = 'split' | 'stack' | 'iris' | 'grid' | 'slash' | 'tunnel';
export const RAIN_TYPO_EFFECTS: readonly RainTypoEffect[] = ['split', 'stack', 'iris', 'grid', 'slash', 'tunnel'];
export const RAIN_TYPO_LABELS: Record<RainTypoEffect, string> = {
  split: 'Split screen',
  stack: 'Stacked blocks',
  iris: 'Iris',
  grid: 'Grid',
  slash: 'Diagonal slash',
  tunnel: 'Box tunnel',
};
export const RAIN_TYPO_HINTS: Record<RainTypoEffect, string> = {
  split: 'An ink panel slides in; its edge follows the word being sung and the letters invert across it.',
  stack: 'Every word lands in its own solid block, wiping in from alternating sides, the word knocked out.',
  iris: 'Every word irises open from the centre in the other colour, the giant word inverting as it passes.',
  grid: 'A thin poster grid, one cell per word: the sung word’s cell fills, the rest keep their words.',
  slash: 'The line on a tilted axis; a band glides over it up to the word being sung, inverting it.',
  tunnel: 'The sung word sits in a solid box gliding along the line; outlined boxes zoom out from it.',
};
export const isRainTypo = (e: string): e is RainTypoEffect => (RAIN_TYPO_EFFECTS as readonly string[]).includes(e);

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const outPow = (u: number, p: number) => 1 - Math.pow(1 - clamp01(u), p);
const smooth = (x: number) => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};

// ---- timing ------------------------------------------------------------------------------------------------

/** Event ease: 0 before the event, a quartic ease-out over `sec`, exactly 1 from then on. */
export function rainTypoEase(dt: number, sec: number): number {
  if (!(dt > 0)) return 0;
  if (sec <= 0 || dt >= sec) return 1;
  return outPow(dt / sec, 4);
}

/** The word being sung at t (the last that started) and how long ago it started; -1 before the first. */
export function rainTypoActive(starts: readonly number[], t: number): { i: number; dt: number } {
  let i = -1;
  for (let k = 0; k < starts.length; k++) if (starts[k] <= t + 1e-9) i = k;
  return { i, dt: i >= 0 ? t - starts[i] : 0 };
}

/**
 * A value gliding from `from` through targets[k] as each word k starts: every step eases on its own
 * (rainTypoEase) and the steps add up, so the value is continuous, always moving towards the newest
 * target and resting exactly on the last one.
 */
export function rainTypoGlide(targets: readonly number[], starts: readonly number[], t: number, sec: number, from: number): number {
  let v = from;
  let prev = from;
  for (let k = 0; k < targets.length && k < starts.length; k++) {
    if (starts[k] > t + 1e-9) break;
    v += (targets[k] - prev) * rainTypoEase(t - starts[k], sec);
    prev = targets[k];
  }
  return v;
}

/** Opacity of the composition at t: solid into the next line, a short fade when a gap follows. */
export function rainTypoExit(t: number, until: number, joined: boolean, fadeSec = 0.22): number {
  if (joined) return t < until ? 1 : 0;
  if (t >= until) return 0;
  return 1 - smooth((t - (until - fadeSec)) / fadeSec);
}

// ---- layouts -----------------------------------------------------------------------------------------------

export interface TypoBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** One line of words, centred on (W/2, cy): font px, cap height px, each word's centre x and width. */
export interface TypoLine {
  px: number;
  cap: number;
  cy: number;
  words: Array<{ x: number; w: number }>;
}

/**
 * Lays the words out on one centred line: cap height `capFrac` of H, shrunk so the line is at most
 * maxFrac of the frame width. adv1 = each word's advance at 1 px, space = the gap in em.
 */
export function rainTypoLine(adv1: readonly number[], space: number, capEm: number, W: number, H: number, capFrac: number, cy: number, maxFrac = 0.86): TypoLine {
  let cap = capFrac * H;
  let px = cap / Math.max(0.1, capEm);
  const total = (p: number) => adv1.reduce((a, b) => a + b * p, 0) + Math.max(0, adv1.length - 1) * space * p;
  const tw = total(px);
  if (tw > maxFrac * W) {
    px *= (maxFrac * W) / tw;
    cap = px * capEm;
  }
  let x = W / 2 - total(px) / 2;
  const words = adv1.map((a) => {
    const w = a * px;
    const o = { x: x + w / 2, w };
    x += w + space * px;
    return o;
  });
  return { px, cap, cy, words };
}

/** Words wrapped into centred rows around cy: font px, cap px, row pitch, each word's centre and width. */
export interface TypoWrap {
  px: number;
  cap: number;
  pitch: number;
  rows: number;
  words: Array<{ x: number; y: number; w: number; row: number }>;
}

/**
 * Wraps the words into centred rows (at most maxFrac of the width each, at most perRow words a row)
 * with a cap of capFrac x H, shrunk until the block fits 74 % of the height (and one word fits the width).
 */
export function rainTypoWrap(adv1: readonly number[], space: number, capEm: number, W: number, H: number, capFrac: number, cy: number, maxFrac = 0.86, perRow = 99, pitchEm = 1.42): TypoWrap {
  const build = (cap: number): TypoWrap => {
    const px = cap / Math.max(0.1, capEm);
    const maxW = maxFrac * W;
    const rowsIdx: number[][] = [];
    let cur = 0;
    adv1.forEach((a, i) => {
      const w = a * px;
      const last = rowsIdx[rowsIdx.length - 1];
      if (last && last.length < perRow && cur + space * px + w <= maxW) {
        last.push(i);
        cur += space * px + w;
      } else {
        rowsIdx.push([i]);
        cur = w;
      }
    });
    const pitch = cap * pitchEm;
    const nr = Math.max(1, rowsIdx.length);
    const words: TypoWrap['words'] = adv1.map(() => ({ x: 0, y: 0, w: 0, row: 0 }));
    rowsIdx.forEach((ids, r) => {
      const tw = ids.reduce((p, i) => p + adv1[i] * px, 0) + (ids.length - 1) * space * px;
      let x = W / 2 - tw / 2;
      const y = cy + (r - (nr - 1) / 2) * pitch;
      for (const i of ids) {
        const w = adv1[i] * px;
        words[i] = { x: x + w / 2, y, w, row: r };
        x += w + space * px;
      }
    });
    return { px, cap, pitch, rows: nr, words };
  };
  const maxAdv = Math.max(0.01, ...adv1);
  let cap = Math.min(capFrac * H, (maxFrac * W * Math.max(0.1, capEm)) / maxAdv);
  let L = build(cap);
  for (let pass = 0; pass < 4; pass++) {
    const h = (L.rows - 1) * L.pitch + L.cap;
    if (h <= 0.74 * H) break;
    cap *= ((0.74 * H) / h) * 0.98;
    L = build(cap);
  }
  // keep the block inside the frame (clear of the paw at the bottom) when cy is near an edge
  const top = L.words.reduce((m, w) => Math.min(m, w.y), Infinity) - L.cap / 2;
  const bot = L.words.reduce((m, w) => Math.max(m, w.y), -Infinity) + L.cap / 2;
  const dy = top < 0.1 * H ? 0.1 * H - top : bot > 0.86 * H ? 0.86 * H - bot : 0;
  if (dy) for (const w of L.words) w.y += dy;
  return L;
}

/** Stacked blocks: one block per word, rows stacked around cy, zigzagging left / right. */
export interface TypoStack {
  px: number;
  cap: number;
  rows: Array<{ x: number; w: number; y: number; block: TypoBox; fromLeft: boolean }>;
}

export const STACK_PAD_X = 0.42;
export const STACK_PAD_Y = 0.34;
export const STACK_GAP = 0.14;
export const STACK_ZIG = 0.32;

export function rainTypoStack(adv1: readonly number[], capEm: number, W: number, H: number, capFrac: number, cy: number): TypoStack {
  const n = Math.max(1, adv1.length);
  const maxAdv = Math.max(0.01, ...adv1);
  const rowEm = 1 + 2 * STACK_PAD_Y;
  // fit: the widest block (+ zigzag) in 88 % of the width, the stack in 80 % of the height
  let cap = capFrac * H;
  const widthCap = (0.88 * W) / ((maxAdv / Math.max(0.1, capEm)) + 2 * STACK_PAD_X + 2 * STACK_ZIG);
  const heightCap = (0.72 * H) / (n * rowEm + (n - 1) * STACK_GAP);
  cap = Math.min(cap, widthCap, heightCap);
  const px = cap / Math.max(0.1, capEm);
  const total = cap * (n * rowEm + (n - 1) * STACK_GAP);
  const top = Math.max(0.1 * H, Math.min(0.85 * H - total, cy - total / 2));
  const rows = adv1.map((a, i) => {
    const w = a * px;
    const zig = (i % 2 === 0 ? -1 : 1) * STACK_ZIG * cap * (n > 1 ? 1 : 0);
    const x = W / 2 + zig;
    const y = top + i * cap * (rowEm + STACK_GAP) + (cap * rowEm) / 2;
    const block = { x0: x - w / 2 - STACK_PAD_X * cap, x1: x + w / 2 + STACK_PAD_X * cap, y0: y - (cap * rowEm) / 2, y1: y + (cap * rowEm) / 2 };
    return { x, w, y, block, fromLeft: i % 2 === 0 };
  });
  return { px, cap, rows };
}

/** Grid: the poster area, its columns / rows and one cell per word (an odd last word spans its row). */
export interface TypoGrid {
  area: TypoBox;
  cols: number;
  rows: number;
  cells: TypoBox[];
}

export function rainTypoGridShape(n: number, W: number, H: number): { cols: number; rows: number } {
  const k = Math.max(1, n);
  if (H >= W) {
    if (k === 1) return { cols: 1, rows: 1 };
    if (k <= 8) return { cols: 2, rows: Math.ceil(k / 2) };
    return { cols: 3, rows: Math.ceil(k / 3) };
  }
  if (k <= 3) return { cols: k, rows: 1 };
  if (k <= 8) return { cols: Math.ceil(k / 2), rows: 2 };
  return { cols: Math.ceil(k / 3), rows: 3 };
}

export function rainTypoGrid(n: number, W: number, H: number): TypoGrid {
  const m = 0.07 * Math.min(W, H);
  // clear of the paw print at the bottom
  const area = { x0: m, y0: 0.1 * H, x1: W - m, y1: 0.86 * H };
  const { cols, rows } = rainTypoGridShape(n, W, H);
  const cw = (area.x1 - area.x0) / cols;
  const ch = (area.y1 - area.y0) / rows;
  const cells: TypoBox[] = [];
  for (let i = 0; i < Math.max(1, n); i++) {
    const r = Math.floor(i / cols);
    const cIdx = i % cols;
    const last = i === n - 1;
    // the last word spans the rest of its row
    const span = last ? cols - cIdx : 1;
    cells.push({ x0: area.x0 + cIdx * cw, y0: area.y0 + r * ch, x1: area.x0 + (cIdx + span) * cw, y1: area.y0 + (r + 1) * ch });
  }
  return { area, cols, rows, cells };
}

/** A word's px in a grid cell: at most 80 % of the cell width, its cap at most 30 % of the cell height and capMax. */
export function rainTypoCellPx(adv1: number, capEm: number, cell: TypoBox, capMax: number): number {
  const cw = cell.x1 - cell.x0;
  const ch = cell.y1 - cell.y0;
  const cap = Math.min(capMax, 0.3 * ch, 0.32 * cw);
  let px = cap / Math.max(0.1, capEm);
  if (adv1 * px > 0.8 * cw) px = (0.8 * cw) / Math.max(1e-6, adv1);
  return px;
}

/** Diagonal slash: words in rows on an axis tilted by `deg`, coordinates in the tilted frame about (cx, cy). */
export interface TypoSlash {
  px: number;
  cap: number;
  pitch: number;
  /** row of each word, its centre x (tilted frame, from the centre) and width */
  words: Array<{ x: number; w: number; row: number }>;
  rows: Array<{ y: number; x0: number; x1: number }>;
}

export function rainTypoSlash(adv1: readonly number[], space: number, capEm: number, W: number, H: number, capFrac: number, deg: number): TypoSlash {
  const a = (Math.abs(deg) * Math.PI) / 180;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const build = (cap: number) => {
    const px = cap / Math.max(0.1, capEm);
    const pitch = cap * 1.9;
    // a row may be as long as the tilted axis stays well inside the frame
    const axis = Math.min(W / Math.max(0.2, ca), sa > 0.05 ? H / sa : Infinity) * 0.72;
    const rowsW: number[][] = [[]];
    let cur = 0;
    adv1.forEach((v, i) => {
      const w = v * px;
      const need = rowsW[rowsW.length - 1].length ? cur + space * px + w : w;
      if (rowsW[rowsW.length - 1].length && need > axis) {
        rowsW.push([i]);
        cur = w;
      } else {
        rowsW[rowsW.length - 1].push(i);
        cur = need;
      }
    });
    const nr = rowsW.length;
    const words: TypoSlash['words'] = adv1.map(() => ({ x: 0, w: 0, row: 0 }));
    const rows: TypoSlash['rows'] = [];
    rowsW.forEach((ids, r) => {
      const ws = ids.map((i) => adv1[i] * px);
      const tw = ws.reduce((p, q) => p + q, 0) + Math.max(0, ids.length - 1) * space * px;
      // rows step right as they go down the slant (a staggered, tilted block)
      const shift = (r - (nr - 1) / 2) * cap * 0.9;
      let x = -tw / 2 + shift;
      const y = (r - (nr - 1) / 2) * pitch;
      rows.push({ y, x0: x, x1: x + tw });
      ids.forEach((i, j) => {
        words[i] = { x: x + ws[j] / 2, w: ws[j], row: r };
        x += ws[j] + space * px;
      });
    });
    return { px, cap, pitch, words, rows };
  };
  let L = build(capFrac * H);
  // fit the rotated block (with the band's padding) inside 90 % x 76 % of the frame
  for (let pass = 0; pass < 3; pass++) {
    const e = slashExtent(L, deg);
    const k = Math.min(1, (0.9 * W) / Math.max(1, e.w), (0.76 * H) / Math.max(1, e.h));
    if (k >= 0.999) break;
    L = build(L.cap * k * 0.98);
  }
  return L;
}

/** Width / height of a slash layout's rotated bounding box (rows padded like the band). */
export function slashExtent(L: TypoSlash, deg: number): { w: number; h: number } {
  const a = (deg * Math.PI) / 180;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  const ph = L.cap * SLASH_BAND / 2;
  const padX = L.cap * 0.5;
  for (const r of L.rows) {
    for (const [x, y] of [
      [r.x0 - padX, r.y - ph],
      [r.x1 + padX, r.y - ph],
      [r.x0 - padX, r.y + ph],
      [r.x1 + padX, r.y + ph],
    ]) {
      const X = x * ca - y * sa;
      const Y = x * sa + y * ca;
      x0 = Math.min(x0, X);
      x1 = Math.max(x1, X);
      y0 = Math.min(y0, Y);
      y1 = Math.max(y1, Y);
    }
  }
  return { w: x1 - x0, h: y1 - y0 };
}

/** The slash band's height in cap heights. */
export const SLASH_BAND = 1.7;

// ---- motion of each composition -------------------------------------------------------------------------

/** Iris radius at dt after the word started: from 0 to past the farthest corner, over 1.3 x sec. */
export function rainTypoIris(dt: number, sec: number, W: number, H: number, cx: number, cy: number): number {
  const R = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy)) * 1.02;
  if (!(dt > 0)) return 0;
  const d = Math.max(0.05, sec * 1.3);
  return dt >= d ? R : R * outPow(dt / d, 3);
}

/** Block wipe of a stacked word at dt after it started: share of the block shown (0..1). */
export function rainTypoWipe(dt: number, sec: number): number {
  return rainTypoEase(dt, Math.max(0.05, sec * 0.8));
}

/** Grid: how much of the sung cell is filled at dt after its word started (grows from the middle). */
export function rainTypoCellFill(dt: number, sec: number): number {
  return rainTypoEase(dt, Math.max(0.05, sec * 0.6));
}

export interface TypoRing {
  /** How far the ring has grown out of the box on every side, px. */
  grow: number;
  alpha: number;
}

export const TUNNEL_RINGS = 3;
export const TUNNEL_DELAY = 0.1;

/**
 * Box tunnel rings at dt after a word started: TUNNEL_RINGS outlines leave the box one after another
 * and zoom out past the frame edges (reach px), fading as they go; none left once they are out.
 */
export function rainTypoRings(dt: number, sec: number, reach: number): TypoRing[] {
  const out: TypoRing[] = [];
  if (!(dt > 0)) return out;
  const dur = Math.max(0.3, sec * 2.4);
  for (let k = 0; k < TUNNEL_RINGS; k++) {
    const u = (dt - k * TUNNEL_DELAY) / dur;
    if (u <= 0 || u >= 1) continue;
    out.push({ grow: reach * outPow(u, 2), alpha: Math.pow(1 - u, 1.4) });
  }
  return out;
}

/** Ghost opacity of the words still to be sung (split screen). */
export const SPLIT_GHOST = 0.32;
