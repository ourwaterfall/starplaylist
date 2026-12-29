/**
 * ourplaylist v2 (v19+): drawing of the lyric effects (op2LiquidFx.ts has the timing and shapes). One
 * path for the live preview and the export: the renderer paints the line's text into a full-frame
 * layer, then composeOp2Fx builds the frame's text from it (word pop / reveal per word, the extend
 * trail, Liquid text v2) and lays it on the frame. Liquid text v2 (v23) keeps the letters as they are
 * and grows drips out of their bottom edges: on WebGL2 (op2LiquidGl.ts, with a slight sag of the
 * letter's bottom) or, without it, on Canvas 2D from the same distance field (op2Liq2Cover).
 */
import { scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import type { Op2Line } from './ourplaylist2Style';
import {
  op2DripSites,
  op2ExtendHeld,
  op2ExtendIndex,
  op2ExtendRow,
  op2ExtendShift,
  OP2_EXTEND_REF,
  op2FxTargets,
  op2Liq2AutoCount,
  op2Liq2BodyCaps,
  op2Liq2Cover,
  op2Liq2Geom,
  op2Liq2Plan,
  op2TextHash,
  op2PopFrame,
  type Op2DripSite,
  type Op2LiquidSettings,
} from './op2LiquidFx';
import { OP2_GL_MAX_DRIPS, liqRegion, renderOp2Liquid, type LiqDrip } from './op2LiquidGl';

export interface FxRun {
  text: string;
  /** Left edge and drawn width, px. */
  x: number;
  w: number;
  baseline: number;
  /** Cap height, px. */
  cap: number;
  font: string;
  /** Horizontal squeeze the run was drawn with. */
  sq: number;
  /** Letter spacing, px (0 = none). */
  ls: number;
  /** Word index in the line. */
  word: number;
  /**
   * The run was drawn stretched (the first word landing tall): frame = c + (unstretched - c) * s.
   * Absent: drawn as laid out.
   */
  st?: { sx: number; sy: number; cx: number; cy: number };
}

export interface FxInput {
  ctx: CanvasRenderingContext2D;
  W: number;
  H: number;
  t: number;
  line: Op2Line;
  s: Op2LiquidSettings & { seed: number };
  /** The text layer (full frame, transparent, text only). */
  layer: ScratchCanvas;
  runs: FxRun[];
  /** Colour the text was painted in (drips and the trail use it). */
  ink: string;
  /** Visible word index (op2Visible). */
  word: number;
}

type Ctx = CanvasRenderingContext2D | ScratchCtx;
type Box = { x0: number; x1: number; top: number; bottom: number };

const img = (c: ScratchCanvas) => c as unknown as CanvasImageSource;

/** When word w first shows on this line. */
export function fxWordStart(line: Op2Line, w: number): number {
  for (const st of line.steps) if (st.w === w) return st.t;
  return line.start;
}

/** When the text on screen last changed (the step showing at t). */
function stepAt(line: Op2Line, t: number): number {
  let at = line.start;
  for (const st of line.steps) if (st.t <= t) at = st.t;
  return at;
}

/** The reveal step showing at t (the first one before it). */
function stepAt2(line: Op2Line, t: number) {
  let at: Op2Line['steps'][number] | null = null;
  for (const st of line.steps) if (st.t <= t + 1e-9) at = st;
  return at ?? line.steps[0] ?? null;
}

/** `part` in the case the drawn run `like` was shown in (upper / lower / as is). */
function caseLike(part: string, like: string): string {
  if (like !== like.toLowerCase() && like === like.toUpperCase()) return part.toUpperCase();
  if (like !== like.toUpperCase() && like === like.toLowerCase()) return part.toLowerCase();
  return part;
}

function wordBoxes(runs: FxRun[], W: number): Box[] {
  return runs.map((r, i) => {
    const pad = r.cap * 0.22;
    // neighbours on the same row only (Liquid text v1 lays a line out in two rows)
    const same = (o: FxRun | undefined) => (o && Math.abs(o.baseline - r.baseline) < 0.5 ? o : undefined);
    const prev = same(runs[i - 1]);
    const next = same(runs[i + 1]);
    let x0 = r.x - pad;
    let x1 = r.x + r.w + pad;
    if (prev) x0 = Math.max(x0, (prev.x + prev.w + r.x) / 2);
    if (next) x1 = Math.min(x1, (r.x + r.w + next.x) / 2);
    return { x0: Math.max(0, x0), x1: Math.min(W, x1), top: r.baseline - r.cap * 1.45, bottom: r.baseline + r.cap * 0.5 };
  });
}

function unionBox(bs: Box[]): Box | null {
  if (!bs.length) return null;
  return bs.reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) }));
}

function clearCanvas(c: Ctx, W: number, H: number) {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.clearRect(0, 0, W, H);
}

/** Draw `src` (full-frame) region `b` onto `dst`, scaled by k about (cx, cy). */
function drawRegion(dst: Ctx, src: ScratchCanvas, b: Box, k: number, cx: number, cy: number, W: number, H: number) {
  const x0 = Math.max(0, Math.floor(b.x0));
  const y0 = Math.max(0, Math.floor(b.top));
  const x1 = Math.min(W, Math.ceil(b.x1));
  const y1 = Math.min(H, Math.ceil(b.bottom));
  if (x1 <= x0 || y1 <= y0) return;
  dst.drawImage(img(src), x0, y0, x1 - x0, y1 - y0, cx + (x0 - cx) * k, cy + (y0 - cy) * k, (x1 - x0) * k, (y1 - y0) * k);
}

// ---- probe: the letters' bottom profile (drip sites), cached per text state -------------------------------

interface Probe {
  key: string;
  sites: Op2DripSite[];
}
let probe: Probe | null = null;

/** The rows of a line (runs sharing a baseline), top to bottom. */
function rowsOf(runs: FxRun[]): FxRun[][] {
  const rows = new Map<number, FxRun[]>();
  for (const r of runs) {
    const k = Math.round(r.baseline);
    let key = k;
    for (const ex of rows.keys()) if (Math.abs(ex - k) <= 1) key = ex;
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key)!.push(r);
  }
  return Array.from(rows.entries())
    .sort((a, b) => a[0] - b[0])
    .map((e) => e[1]);
}

/**
 * Drip sites of the text in `layer`: each row of the line is read on its own (its own baseline and
 * cap, only its own band, so a row above or below never mixes in), at about 64 px a cap.
 */
export function probeSites(layer: ScratchCanvas, runs: FxRun[], W: number, H: number): Probe {
  const key = `${W}x${H}|` + runs.map((r) => `${r.text}@${r.x.toFixed(1)},${r.baseline.toFixed(1)},${r.font},${r.sq.toFixed(3)},${r.ls.toFixed(2)},${r.cap.toFixed(2)}`).join('|');
  if (probe && probe.key === key) return probe;
  const out: Probe = { key, sites: [] };
  probe = out;
  for (const row of rowsOf(runs)) {
    const cap = Math.max(...row.map((r) => r.cap));
    const baseline = Math.max(...row.map((r) => r.baseline));
    const b = unionBox(wordBoxes(row, W));
    if (!b) continue;
    const found = probeRow(layer, b.x0, b.x1, baseline - cap * 1.5, baseline + cap * 0.35, baseline, cap, W, H, Math.min(1, 64 / Math.max(1, cap)));
    // which word each letter is in (the first drip lands on a random word)
    for (const st of found) {
      const r = row.find((q) => st.x >= q.x - q.cap * 0.1 && st.x <= q.x + q.w + q.cap * 0.1);
      st.word = r ? r.word : -1;
    }
    out.sites.push(...found);
  }
  return out;
}

/**
 * Drip sites of the ink in `src` inside x0-x1, y0-y1 on the row at `baseline` (cap `cap`), read at
 * scale `f` (about 64 px a cap). Site positions in `src` px.
 */
function probeRow(src: ScratchCanvas, bx0: number, bx1: number, by0: number, by1: number, baseline: number, cap: number, W: number, H: number, f: number): Op2DripSite[] {
  const x0 = Math.max(0, Math.floor(bx0));
  const y0 = Math.max(0, Math.floor(by0));
  const x1 = Math.min(W, Math.ceil(bx1));
  const y1 = Math.min(H, Math.ceil(by1));
  if (x1 <= x0 || y1 <= y0) return [];
  const pw = Math.max(1, Math.round((x1 - x0) * f));
  const ph = Math.max(1, Math.round((y1 - y0) * f));
  const pc = scratchCanvas('op2-fx-probe', pw, ph);
  if (!pc) return [];
  clearCanvas(pc.ctx, pw, ph);
  pc.ctx.drawImage(img(src), x0, y0, x1 - x0, y1 - y0, 0, 0, pw, ph);
  let data: Uint8ClampedArray;
  try {
    data = pc.ctx.getImageData(0, 0, pw, ph).data;
  } catch {
    return [];
  }
  const bottoms = new Float64Array(pw).fill(NaN);
  const counters = new Uint8Array(pw);
  const inked = new Uint8Array(pw);
  const walls = new Float64Array(pw);
  const a = (x: number, y: number) => data[(y * pw + x) * 4 + 3];
  const capP = cap * f;
  // the baseline in probe rows: only ink above it (and a little below) counts for the profile
  const baseP = Math.min(ph - 1, Math.round((baseline - y0) * f + capP * 0.06));
  // v23: a stroke that runs on below the baseline (the tail of a y, g, p, j) is no drip site: the
  // drip would grow out of the middle of the stroke (v22: a "y" pulled into a dashed bar)
  // (a column beside one is skipped too: the edge of a descender's stroke is no bottom either)
  const below = Math.min(ph - 1, baseP + Math.max(1, Math.round(capP * 0.1)));
  const descCol = new Uint8Array(pw);
  for (let x = 0; x < pw; x++) for (let y = baseP + 1; y <= below; y++) if (a(x, y) > 110) descCol[x] = 1;
  const near = Math.max(1, Math.round(capP * 0.1));
  for (let x = 0; x < pw; x++) {
    let yb = -1;
    for (let y = baseP; y >= 0; y--) {
      if (a(x, y) > 110) {
        yb = y;
        break;
      }
    }
    if (yb < 0) continue;
    inked[x] = 1;
    let desc = false;
    for (let q = Math.max(0, x - near); q <= Math.min(pw - 1, x + near); q++) if (descCol[q]) desc = true;
    if (desc) continue;
    bottoms[x] = y0 + (yb + 1) / f;
    // a counter: ink (the bottom stroke), then a gap, then ink again within 0.75 caps
    let y = yb;
    while (y > 0 && a(x, y) > 110) y--;
    const wall = yb - y;
    walls[x] = wall / f;
    let gap = 0;
    while (y > 0 && a(x, y) <= 110 && gap < capP * 0.75) {
      y--;
      gap++;
    }
    if (wall < capP * 0.5 && gap >= capP * 0.15) counters[x] = 1;
  }
  return op2DripSites(bottoms, counters, x0, 1 / f, baseline, cap, inked, walls);
}

// ---- the letters' drip sites, laid out once per word (the 2026-12-26 fix) --------------------------------
//
// Before, the sites were read off the frame's own text layer every time the text changed, and the drip
// plan (which letter, how long it hangs) was rebuilt from them on every frame. But the same letters read
// a little differently each time the line moves: a line re-centres on every new word (a sub-pixel shift
// changes the 64 px-a-cap probe by a column, so a stem read 0.219 caps wide reads 0.234), and the first
// word lands stretched tall, where its letters merge into fewer sites. So a drip already hanging changed
// its length mid-drip (3.1 -> 3.3 caps as "feeling" came in) or jumped to another letter (the "i" to the
// "m" when the stretch settled) - the user's sliver that "grows as more words appear" under the first
// word. Now each word's sites are read ONCE, from the word drawn alone at a fixed origin (no stretch, no
// re-centring), and placed under the word wherever it is drawn: a letter's drip keeps its letter and its
// length for its whole life, whatever the line does around it.

/** A word's drip sites, relative to its run (x from run.x, bottom from its baseline), by font + text. */
const canonCache = new Map<string, Op2DripSite[]>();

export function canonSites(r: Pick<FxRun, 'text' | 'font' | 'sq' | 'ls' | 'cap' | 'w'>): Op2DripSite[] {
  const key = `${r.font}|${r.sq.toFixed(4)}|${r.ls.toFixed(2)}|${r.cap.toFixed(2)}|${r.text}`;
  const hit = canonCache.get(key);
  if (hit) return hit;
  // read at a whole-number step (k px of the word per probe column) on a canvas a multiple of k
  // wide and tall, so a word and the same word with more letters ("feel" -> "feeling") are sampled on
  // the same grid: the letters they share get exactly the same sites
  const k = Math.max(1, Math.ceil(r.cap / 64));
  const up = (v: number) => Math.ceil(v / k) * k;
  const pad = up(r.cap * 0.5 + 2);
  const top = up(r.cap * 1.5 + 2);
  const w = Math.max(k, up(r.w + Math.abs(r.ls) * Array.from(r.text).length + pad * 2));
  const h = top + up(r.cap * 0.35 + 2);
  const c = scratchCanvas('op2-fx-canon', w, h);
  let out: Op2DripSite[] = [];
  if (c) {
    clearCanvas(c.ctx, w, h);
    c.ctx.fillStyle = '#000';
    if (r.ls) {
      let x = pad;
      for (const ch of Array.from(r.text)) {
        paintGlyph(c.ctx, { ...r, baseline: top } as FxRun, ch, x);
        x += runAdvance(c.ctx, r as FxRun, ch);
      }
    } else paintGlyph(c.ctx, { ...r, baseline: top } as FxRun, r.text, pad);
    out = probeRow(c.canvas, 0, w, 0, h, top, r.cap, w, h, 1 / k).map((st) => ({ ...st, x: st.x - pad, bottom: st.bottom - top }));
  }
  if (canonCache.size > 96) canonCache.delete(canonCache.keys().next().value as string);
  canonCache.set(key, out);
  return out;
}

/**
 * The line's drip sites in reading order (word by word, left to right in a word), each placed under
 * its run as drawn this frame (stretch included). `owner[i]` = the run of site i, `rel[i]` its x
 * within the run (unstretched), for "which letters were on screen when this drip started".
 */
export function placedSites(runs: FxRun[], canonOf: (r: FxRun) => Op2DripSite[] = canonSites): { sites: Op2DripSite[]; owner: number[]; rel: number[]; metrics: Op2Liq2SiteMetrics[] } {
  const sites: Op2DripSite[] = [];
  const owner: number[] = [];
  const rel: number[] = [];
  const metrics: Op2Liq2SiteMetrics[] = [];
  runs.forEach((r, ri) => {
    const st = r.st;
    const sx = st ? st.sx : 1;
    const X = (x: number) => (st ? st.cx + (x - st.cx) * st.sx : x);
    const Y = (y: number) => (st ? st.cy + (y - st.cy) * st.sy : y);
    // free space up to the neighbouring words on the same row (the word was probed alone)
    const same = (o: FxRun | undefined) => (o && Math.abs(o.baseline - r.baseline) < 0.5 ? o : undefined);
    const prev = same(runs[ri - 1]);
    const next = same(runs[ri + 1]);
    for (const c of canonOf(r)) {
      const x = X(r.x + c.x);
      const funnel = c.funnel * sx;
      let gapL = c.gapL * sx;
      let gapR = c.gapR * sx;
      if (!Number.isFinite(gapL) && prev) gapL = Math.max(0, x - funnel / 2 - (prev.x + prev.w));
      if (!Number.isFinite(gapR) && next) gapR = Math.max(0, next.x - (x + funnel / 2));
      sites.push({ ...c, x, bottom: Y(r.baseline + c.bottom), stroke: c.stroke * sx, contact: c.contact * sx, wall: c.wall * (st ? st.sy : 1), funnel, gapL, gapR, word: r.word });
      owner.push(ri);
      rel.push(c.x);
      // the plan (how long it hangs) reads the letter as laid out, never as stretched on its way in
      metrics.push(siteMetrics(c));
    }
  });
  return { sites, owner, rel, metrics };
}

/** What a drip's plan reads of its letter: funnel and body width, caps. */
export interface Op2Liq2SiteMetrics {
  funnelCaps: number;
  bodyCaps: number;
}

function siteMetrics(st: Op2DripSite): Op2Liq2SiteMetrics {
  // the body's width caps the length: a thin stem (a small lower-case line) drips a short drop, not
  // a hairline down the frame
  return { funnelCaps: st.funnel / st.cap, bodyCaps: op2Liq2BodyCaps(st.stroke / st.cap, st.funnel / st.cap) };
}

/**
 * Liquid text v2 at time t: the drips (shapes, px) planned for the line's letters (op2Liq2Plan: the first
 * on a random word, then seeded letters over the whole line, `liq2Count` at a time, overlapping or one
 * after another, each finished before the text leaves), each somewhere in its life.
 */
export function liq2Drips(
  sites: Op2DripSite[],
  t: number,
  t0: number,
  s: Pick<Op2LiquidSettings, 'liq2Every' | 'liq2Length' | 'liq2MaxLen' | 'liq2Width' | 'liq2Count' | 'liq2Timing'>,
  H: number,
  seed: number,
  wordsPerSec = 2,
  /** v22: the text grows (word / syllable steps): letters it will have, and sites on screen at a time. */
  grow?: { letters: number; avail: (start: number) => number },
  /** v23: when the text leaves (every drip is over by then) and when each word is fully in. */
  timing?: { end?: number; words?: ReadonlyArray<{ id: number; land: number }> },
  /** What the plan reads of each site (default: the site as given). */
  metrics?: Op2Liq2SiteMetrics[]
): LiqDrip[] {
  const out: LiqDrip[] = [];
  if (!sites.length || !(t >= t0)) return out;
  const count = s.liq2Count > 0 ? s.liq2Count : op2Liq2AutoCount(grow ? grow.letters : sites.length, wordsPerSec);
  const plan = op2Liq2Plan(
    (metrics ?? sites.map(siteMetrics)).map((m, i) => ({ ...m, word: sites[i].word })),
    t0,
    t,
    {
      count,
      timing: s.liq2Timing,
      pace: s.liq2Every,
      lengthPct: s.liq2Length,
      maxLen: s.liq2MaxLen,
      seed,
      avail: grow?.avail,
      end: timing?.end,
      words: timing?.words,
    }
  );
  const wk = s.liq2Width / 100;
  // only the last few can still be on screen
  for (const p of plan.slice(-24)) {
    if (!(t > p.start && t < p.end)) continue;
    const site = sites[p.site];
    if (!site) continue;
    const cap = site.cap;
    const lenPx = Math.max(0, Math.min(p.len * cap, H - site.bottom - 2));
    const g = op2Liq2Geom((t - p.start) / p.life, { contact: site.contact, stroke: site.stroke, wall: site.wall, cap }, lenPx, p.life, wk);
    if (!g) continue;
    out.push({ x: site.x, y: site.bottom, cap, g });
  }
  return out.slice(-OP2_GL_MAX_DRIPS);
}

/** The text's colour as 0-1 RGB (hex or rgb()), for the shader's fallback; black when unreadable. */
export function inkRgb(ink: string): [number, number, number] {
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(ink.trim());
  if (h) {
    const v = h[1].length === 3 ? h[1].split('').map((c) => c + c).join('') : h[1];
    return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255) as [number, number, number];
  }
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(ink);
  if (m) return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255];
  return [0, 0, 0];
}

/**
 * Without WebGL2: the same drips on Canvas 2D, from the same distance field (op2Liq2Cover), in the
 * text's colour, behind the letters (`text`: the frame's text, never changed; no sag - it is at most
 * ~2 % of a cap on WebGL2). Above the letter's bottom a drip only shows where the letter has ink.
 */
export function drawDrips2d(tc: Ctx, text: ScratchCanvas, drips: LiqDrip[], ink: string, W: number, H: number): void {
  for (const d of drips) {
    const x0 = Math.max(0, Math.floor(d.x - d.g.halfW));
    const x1 = Math.min(W, Math.ceil(d.x + d.g.halfW));
    const y0 = Math.max(0, Math.floor(d.y - 0.3 * d.cap));
    const y1 = Math.min(H, Math.ceil(d.y + d.g.reach));
    const w = x1 - x0;
    const h = y1 - y0;
    if (w <= 0 || h <= 0) continue;
    const sc = scratchCanvas('op2-fx-drip', w, h);
    if (!sc) return;
    const c = sc.ctx;
    clearCanvas(c, w, h);
    const im = c.createImageData(w, h);
    const px = im.data;
    let any = false;
    for (let y = 0; y < h; y++) {
      const yy = y0 + y + 0.5 - d.y;
      for (let x = 0; x < w; x++) {
        // (above the bottom: as if the letter had ink everywhere, masked by its real ink below)
        const cv = op2Liq2Cover(d.g, x0 + x + 0.5 - d.x, yy, yy < 0 ? 1 : 0);
        if (cv <= 0) continue;
        const i = (y * w + x) * 4;
        px[i] = px[i + 1] = px[i + 2] = 255;
        px[i + 3] = Math.round(cv * 255);
        any = true;
      }
    }
    if (!any) continue;
    c.putImageData(im, 0, 0);
    // above the bottom: only where the letter has ink (its coverage doubled, like the shader)
    const top = Math.max(0, Math.min(h, Math.ceil(d.y - y0)));
    if (top > 0) {
      const mk = scratchCanvas('op2-fx-drip-mask', w, h);
      if (mk) {
        clearCanvas(mk.ctx, w, h);
        mk.ctx.fillStyle = '#fff';
        mk.ctx.fillRect(0, top, w, h - top);
        mk.ctx.drawImage(img(text), x0, y0, w, top, 0, 0, w, top);
        mk.ctx.drawImage(img(text), x0, y0, w, top, 0, 0, w, top);
        c.globalCompositeOperation = 'destination-in';
        c.drawImage(img(mk.canvas), 0, 0);
      }
    }
    c.globalCompositeOperation = 'source-in';
    c.fillStyle = ink;
    c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = 'source-over';
    tc.save();
    tc.setTransform(1, 0, 0, 1, 0, 0);
    tc.globalAlpha = 1;
    tc.globalCompositeOperation = 'destination-over';
    tc.drawImage(img(sc.canvas), 0, 0, w, h, x0, y0, w, h);
    tc.restore();
  }
}

function runAdvance(c: Ctx, r: FxRun, ch: string): number {
  c.font = r.font;
  return c.measureText(ch).width * r.sq + r.ls;
}

function paintGlyph(c: Ctx, r: FxRun, ch: string, x: number) {
  c.font = r.font;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  c.setTransform(r.sq, 0, 0, 1, x, r.baseline);
  c.fillText(ch, 0, 0);
  c.setTransform(1, 0, 0, 1, 0, 0);
}

export function composeOp2Fx(inp: FxInput): void {
  const { ctx, W, H, t, line, s, layer, runs, ink } = inp;
  if (!runs.length) return;
  const boxes = wordBoxes(runs, W);
  const all = unionBox(boxes)!;
  const cap = Math.max(...runs.map((r) => r.cap));
  const big = line.big;
  const T = scratchCanvas('op2-fx-text', W, H);
  if (!T) {
    ctx.drawImage(img(layer), 0, 0);
    return;
  }
  const tc = T.ctx;
  clearCanvas(tc, W, H);

  // -- per-word looks: pop (scale + one echo), v1 reveal (opacity, white flash)
  interface Mod {
    scale: number;
    alpha: number;
    white: number;
    echoes: Array<{ scale: number; alpha: number }>;
  }
  const mods = new Map<number, Mod>();
  const modFor = (i: number) => {
    let m = mods.get(i);
    if (!m) {
      m = { scale: 1, alpha: 1, white: 0, echoes: [] };
      mods.set(i, m);
    }
    return m;
  };
  if (s.popOn) {
    runs.forEach((r, i) => {
      const last = line.words.length - 1;
      const ok = s.popTarget === 'all' ? r.word === inp.word : s.popTarget === 'last' ? r.word === last && r.word === inp.word : big && r.word === inp.word;
      if (!ok) return;
      const pf = op2PopFrame(s, fxWordStart(line, r.word), t);
      if (!pf) return;
      const m = modFor(i);
      m.scale = pf.scale;
      m.echoes = pf.echoes;
    });
  }
  // base: everything but the words drawn on their own
  tc.save();
  if (mods.size) {
    tc.beginPath();
    tc.rect(0, 0, W, H);
    for (const i of mods.keys()) {
      const b = boxes[i];
      tc.rect(b.x1, b.top, -(b.x1 - b.x0), b.bottom - b.top);
    }
    tc.clip('evenodd');
  }
  tc.drawImage(img(layer), 0, 0);
  tc.restore();
  for (const [i, m] of mods) {
    const b = boxes[i];
    const r = runs[i];
    const cx = (r.x + r.x + r.w) / 2;
    const cy = r.baseline - r.cap / 2;
    // the word drawn on its own: echoes behind, the word, a white flash over it
    for (let j = m.echoes.length - 1; j >= 0; j--) {
      const e = m.echoes[j];
      tc.globalAlpha = e.alpha * m.alpha;
      drawRegion(tc, layer, b, e.scale, cx, cy, W, H);
    }
    tc.globalAlpha = m.alpha;
    drawRegion(tc, layer, b, m.scale, cx, cy, W, H);
    tc.globalAlpha = 1;
    if (m.white > 0.002) {
      const wc = scratchCanvas('op2-fx-white', W, H);
      if (wc) {
        clearCanvas(wc.ctx, W, H);
        drawRegion(wc.ctx, layer, b, m.scale, cx, cy, W, H);
        wc.ctx.globalCompositeOperation = 'source-in';
        wc.ctx.fillStyle = '#FFFFFF';
        wc.ctx.fillRect(0, 0, W, H);
        wc.ctx.globalCompositeOperation = 'source-over';
        tc.globalAlpha = m.white * m.alpha;
        tc.drawImage(img(wc.canvas), 0, 0);
        tc.globalAlpha = 1;
      }
    }
  }

  // -- 1. word extend (v22, rebuilt to the user's clip; timing and shapes in op2LiquidFx.ts): a
  // genuinely long-held word is laid out again as ONE row with its vowel repeated ("MAAAAAAAN"), tight
  // and at full opacity, that lands with its first letter at 69 % of the width, scrolls left at a
  // steady pace and brakes to a stop with its last letter at 84 %; it stays until the next word cuts in
  let extending = false;
  if (s.extendOn) {
    const ri = runs.findIndex((r) => r.word === inp.word);
    const r = runs[ri];
    const wt = line.wordTimes[inp.word];
    const full = r ? caseLike(line.words[inp.word] ?? '', r.text) : '';
    const trimmed = full.replace(/[\s.,!?;:"'’)\]-]+$/u, '');
    const vi = op2ExtendIndex(trimmed, s.extendLetter);
    if (r && wt && vi >= 0 && op2ExtendHeld(s, wt.sungEnd - wt.start, line.wordMedian ?? 0)) {
      extending = true;
      const t0 = fxWordStart(line, inp.word);
      const letters = Array.from(full);
      tc.font = r.font;
      const gl = letters.map((ch) => {
        const m = tc.measureText(ch);
        const l = (m.actualBoundingBoxLeft ?? 0) * r.sq;
        const w = Math.max(1, ((m.actualBoundingBoxLeft ?? 0) + (m.actualBoundingBoxRight ?? m.width)) * r.sq);
        return { ch, l, w };
      });
      const gap = OP2_EXTEND_REF.gapCaps * r.cap;
      const pitch = gl[vi].w + gap;
      const baseW = gl.reduce((a, g) => a + g.w, 0) + gap * (gl.length - 1);
      // big screen: the row lands at the clip's spot; a normal line: where the word already is
      const startInk = big ? W * OP2_EXTEND_REF.startX : r.x - gl[0].l;
      const row = op2ExtendRow(s, Math.max(0.05, wt.sungEnd - t0), pitch, baseW, startInk, W * OP2_EXTEND_REF.endX);
      const shift = op2ExtendShift(row, t - t0);
      // the word as the style drew it comes off; the rest of a normal line moves with the row
      const b = boxes[ri];
      tc.clearRect(b.x0, b.top, b.x1 - b.x0, b.bottom - b.top);
      const pan = big ? 0 : shift;
      if (pan > 0.25) {
        const PN = scratchCanvas('op2-fx-pan', W, H);
        if (PN) {
          clearCanvas(PN.ctx, W, H);
          PN.ctx.drawImage(img(T.canvas), 0, 0);
          clearCanvas(tc, W, H);
          tc.drawImage(img(PN.canvas), -pan, 0);
        }
      }
      const a0 = mods.get(ri)?.alpha ?? 1;
      const copyA = s.extendAlpha / 100;
      tc.save();
      tc.fillStyle = ink;
      let x = startInk - shift;
      const place = (g: { ch: string; l: number; w: number }, alpha: number) => {
        // only what can be on screen
        if (x < W && x + g.w > 0) {
          tc.globalAlpha = alpha * a0;
          paintGlyph(tc, r, g.ch, x + g.l);
        }
        x += g.w + gap;
      };
      gl.forEach((g, i) => {
        if (i !== vi) return place(g, 1);
        for (let k = 0; k < row.count; k++) place(g, k ? copyA : 1);
      });
      tc.restore();
    }
  }

  // -- 3. liquid text v2 (v23): drips grow out of the letters' bottoms, the letters stay intact
  // (not while a held word's row scrolls: its letters are no longer where the drips were found)
  if (s.liq2On && !extending && op2FxTargets(s.liq2Target, big)) {
    // each word's sites read once from the word alone (canonSites), placed under it as drawn now
    const pr = placedSites(runs);
    // a big word's screen from when it lands, a normal line from its first word; as the text grows
    // each drip only picks letters already on screen (and settled, after a word pop) when it starts
    const t0 = big ? fxWordStart(line, inp.word) : line.start;
    // seeded by the line's text (and the screen's word on big screens): preview == export
    const seed = (s.seed + op2TextHash(line.words.join(' ')) + (big ? Math.round(t0 * 30) : 0)) % 1000003;
    const span = Math.max(0.3, line.doneAt - line.start);
    const letters = Array.from((big ? (line.words[inp.word] ?? '') : line.words.join('')).replace(/[^\p{L}\p{N}]/gu, '')).length;
    const settle = s.popOn ? s.popMs / 1000 : 0;
    // letters on screen when a drip starts: whole words before that moment's word, and the part of
    // that word shown then - from the text and the word's own metrics only, never from where the line
    // happens to sit now, so a later word or a re-centring never changes an earlier pick
    const avail = (start: number) => {
      const st = stepAt2(line, Math.max(start - settle, t0));
      if (!st) return pr.sites.length;
      let n = 0;
      for (let i = 0; i < pr.sites.length; i++) {
        const r = runs[pr.owner[i]];
        if (r.word < st.w) n++;
        else if (r.word === st.w) {
          tc.font = r.font;
          const part = caseLike(st.part, r.text);
          const right = tc.measureText(part).width * r.sq + r.ls * Array.from(part).length;
          if (pr.rel[i] < right + 0.5) n++;
        }
      }
      return n;
    };
    // when the text leaves: every drip has finished by then (never cut mid-drip)
    let end = line.end;
    if (big) {
      for (const st of line.steps) if (st.t > t0 + 1e-6 && st.w !== inp.word) {
        end = Math.min(end, st.t);
        break;
      }
    } else if (s.extendOn) {
      // a word that extends later in the line takes the line over: the drips are done by then
      line.words.forEach((_, i) => {
        const wt = line.wordTimes[i];
        const ws = fxWordStart(line, i);
        if (wt && ws > t0 && op2ExtendHeld(s, wt.sungEnd - wt.start, line.wordMedian ?? 0)) end = Math.min(end, ws);
      });
    }
    // when each word is fully in (its last reveal step): the first drip picks a random one
    const landOf = (w: number) => {
      let at = fxWordStart(line, w);
      for (const st of line.steps) if (st.w === w) at = st.t;
      return at + settle;
    };
    const words = big ? [{ id: inp.word, land: t0 + settle }] : line.words.map((_, i) => ({ id: i, land: landOf(i) }));
    const drips = liq2Drips(pr.sites, t, t0, s, H, seed, line.words.length / span, { letters: Math.max(1, letters), avail }, { end, words }, pr.metrics);
    if (drips.length) {
      const region = liqRegion(drips)!;
      if (!renderOp2Liquid(T.canvas, tc, { W, H, drips, region, ink: inkRgb(ink) })) drawDrips2d(tc, T.canvas, drips, ink, W, H);
    }
  }

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(img(T.canvas), 0, 0);
  ctx.restore();
}
