/**
 * ourplaylist v2 (v19): drawing of the five lyric effects (op2LiquidFx.ts has the timing and shapes).
 * One path for the live preview and the export: the renderer paints the line's text into a full-frame
 * layer, then composeOp2Fx builds the frame's text from it (word pop / reveal per word, the extend
 * trail, the v1 melt or smear, the v2 drips and the liquid drops as vector paths) and lays it on the
 * frame (with the v1 ghost copy and glow under it). Plain canvas 2D only: drawImage, paths, gradients,
 * one small getImageData per text state (the letters' bottom profile, cached) - no ctx.filter, so
 * Safari / Firefox and the node export harness draw the same frames.
 */
import { scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import type { Op2Line } from './ourplaylist2Style';
import {
  OP2_LIQ1_GHOST_ALPHA,
  OP2_LIQ1_GHOST_SCALE,
  OP2_LIQ1_SMEAR,
  clamp01,
  fxHash,
  op2DripSites,
  op2DropState,
  op2ExtendIndex,
  op2ExtendTrail,
  op2FxTargets,
  op2Liq1IsAccent,
  op2Liq1MeltLen,
  op2Liq1MeltP,
  op2Liq1Melts,
  op2Liq1Word,
  op2Liq2DropWidth,
  op2Liq2Hollow,
  op2Liq2Order,
  op2Liq2Phase,
  op2Liq2StubWidth,
  op2Liq2Width,
  op2PopFrame,
  op2PopParticles,
  op2SiteOrder,
  type Op2DripSite,
  type Op2LiquidSettings,
} from './op2LiquidFx';
import { BlobKind, OP2_GL_MAX_BLOBS, renderOp2Goo, renderOp2Melt, type GooBlob, type MeltRow } from './op2LiquidGl';

/** One run of text as the renderer drew it into the layer. */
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
const smoothstepFx = (a: number, b: number, x: number) => {
  const p = clamp01((x - a) / (b - a || 1));
  return p * p * (3 - 2 * p);
};

/** Relative brightness (0-1) of a #RRGGBB colour. */
function fxLuma(h: string): number {
  const n = parseInt(h.slice(1, 7), 16);
  if (!Number.isFinite(n)) return 1;
  return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
}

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

/** Soft copy of region b of `src` (progressive halving to 1/f, then back up), drawn onto dst. */
function drawBlurred(dst: Ctx, src: ScratchCanvas, b: Box, f: number, W: number, H: number, alpha: number, dx = 0, dy = 0, key = 'blur', op: GlobalCompositeOperation = 'source-over') {
  const x0 = Math.max(0, Math.floor(b.x0));
  const y0 = Math.max(0, Math.floor(b.top));
  const x1 = Math.min(W, Math.ceil(b.x1));
  const y1 = Math.min(H, Math.ceil(b.bottom));
  const bw = x1 - x0;
  const bh = y1 - y0;
  if (bw <= 2 || bh <= 2 || alpha <= 0.002) return;
  let cur: { canvas: ScratchCanvas; w: number; h: number; x: number; y: number } = { canvas: src, w: bw, h: bh, x: x0, y: y0 };
  let scale = 1;
  let step = 0;
  while (scale * 2 <= f && step < 5) {
    const w = Math.max(1, Math.round(cur.w / 2));
    const h = Math.max(1, Math.round(cur.h / 2));
    const sc = scratchCanvas(`op2-fx-${key}-${step}`, w + 2, h + 2);
    if (!sc) return;
    clearCanvas(sc.ctx, w + 2, h + 2);
    sc.ctx.imageSmoothingEnabled = true;
    sc.ctx.drawImage(img(cur.canvas), cur.x, cur.y, cur.w, cur.h, 1, 1, w, h);
    cur = { canvas: sc.canvas, w, h, x: 1, y: 1 };
    scale *= 2;
    step++;
  }
  dst.save();
  dst.setTransform(1, 0, 0, 1, 0, 0);
  dst.globalAlpha = alpha;
  dst.globalCompositeOperation = op;
  dst.imageSmoothingEnabled = true;
  // the halo spills past the box by a step or two
  const ex = scale;
  dst.drawImage(img(cur.canvas), cur.x - 1, cur.y - 1, cur.w + 2, cur.h + 2, x0 - ex + dx, y0 - ex + dy, bw + 2 * ex, bh + 2 * ex);
  dst.restore();
}

// ---- probe: the letters' bottom profile (drip sites), cached per text state -------------------------------

interface Probe {
  key: string;
  sites: Op2DripSite[];
  /** Site -> word index. */
  words: number[];
}
let probe: Probe | null = null;

function probeSites(layer: ScratchCanvas, runs: FxRun[], W: number, H: number): Probe {
  const key = `${W}x${H}|` + runs.map((r) => `${r.text}@${r.x.toFixed(1)},${r.baseline.toFixed(1)},${r.font},${r.sq.toFixed(3)},${r.ls.toFixed(2)}`).join('|');
  if (probe && probe.key === key) return probe;
  const out: Probe = { key, sites: [], words: [] };
  probe = out;
  if (!runs.length) return out;
  const cap = Math.max(...runs.map((r) => r.cap));
  const baseline = Math.max(...runs.map((r) => r.baseline));
  const b = unionBox(wordBoxes(runs, W));
  if (!b) return out;
  const x0 = Math.max(0, Math.floor(b.x0));
  const y0 = Math.max(0, Math.floor(b.top));
  const x1 = Math.min(W, Math.ceil(b.x1));
  const y1 = Math.min(H, Math.ceil(b.bottom));
  if (x1 <= x0 || y1 <= y0) return out;
  // probe at about 56 px a cap: cheap to read back, plenty for the bottom profile
  const f = Math.min(1, 56 / Math.max(1, cap));
  const pw = Math.max(1, Math.round((x1 - x0) * f));
  const ph = Math.max(1, Math.round((y1 - y0) * f));
  const pc = scratchCanvas('op2-fx-probe', pw, ph);
  if (!pc) return out;
  clearCanvas(pc.ctx, pw, ph);
  pc.ctx.drawImage(img(layer), x0, y0, x1 - x0, y1 - y0, 0, 0, pw, ph);
  let data: Uint8ClampedArray;
  try {
    data = pc.ctx.getImageData(0, 0, pw, ph).data;
  } catch {
    return out;
  }
  const bottoms = new Float64Array(pw).fill(NaN);
  const counters = new Uint8Array(pw);
  const a = (x: number, y: number) => data[(y * pw + x) * 4 + 3];
  const capP = cap * f;
  for (let x = 0; x < pw; x++) {
    let yb = -1;
    for (let y = ph - 1; y >= 0; y--) {
      if (a(x, y) > 110) {
        yb = y;
        break;
      }
    }
    if (yb < 0) continue;
    bottoms[x] = y0 + (yb + 1) / f;
    // a counter: ink (the bottom stroke), then a gap, then ink again within 0.75 caps
    let y = yb;
    while (y > 0 && a(x, y) > 110) y--;
    const wall = yb - y;
    let gap = 0;
    while (y > 0 && a(x, y) <= 110 && gap < capP * 0.75) {
      y--;
      gap++;
    }
    // (an open top, like a U's, counts too: its inside stretches into the drip the same way)
    if (wall < capP * 0.5 && gap >= capP * 0.15) counters[x] = 1;
  }
  out.sites = op2DripSites(bottoms, counters, x0, 1 / f, baseline, cap);
  out.words = out.sites.map((st) => {
    let best = 0;
    let bd = Infinity;
    runs.forEach((r) => {
      const d = st.x < r.x ? r.x - st.x : st.x > r.x + r.w ? st.x - r.x - r.w : 0;
      if (d < bd) {
        bd = d;
        best = r.word;
      }
    });
    return best;
  });
  return out;
}

// ---- liquid shapes (vector paths) ----------------------------------------------------------------------

/** A vertical blob: half-width hw(d) for d from d0 to d1 (px below y), centred on x. Adds a subpath. */
function addBlob(c: Ctx, x: number, y: number, d0: number, d1: number, hw: (d: number) => number, n = 40, reverse = false) {
  if (d1 <= d0) return;
  const left: Array<[number, number]> = [];
  const right: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const d = d0 + ((d1 - d0) * i) / n;
    const h = Math.max(0, hw(d));
    left.push([x - h, y + d]);
    right.push([x + h, y + d]);
  }
  const pts = [...left, ...right.reverse()];
  if (reverse) pts.reverse();
  c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
  c.closePath();
}

/** Liquid text v2 drips at time t as distance-field shapes for the WebGL2 goo pass (same timing as drawLiq2). */
export function liq2Blobs(sites: Op2DripSite[], t: number, t0: number, s: Pick<Op2LiquidSettings, 'liq2Every' | 'liq2Length' | 'liq2Width' | 'liq2Hollow'>, cap: number, H: number, seed: number): GooBlob[] {
  const out: GooBlob[] = [];
  if (!sites.length || t < t0) return out;
  const order = op2Liq2Order(sites.map((st) => st.x));
  const kNow = Math.floor((t - t0) / s.liq2Every);
  const wk = s.liq2Width / 100;
  for (let k = Math.max(0, kNow - 3); k <= kNow; k++) {
    const site = sites[order[k % sites.length]];
    const maxDepth = (H - site.bottom) / cap + 1;
    const ph = op2Liq2Phase(t, t0, k, s, maxDepth);
    if (!ph) continue;
    const hollow = s.liq2Hollow && site.counter;
    const base = { x: site.x, y: site.bottom, stroke: site.stroke, hollow };
    if (ph.kind === 'grow') {
      if (ph.depth * cap < 0.5) continue;
      out.push({ ...base, kind: BlobKind.Grow, a: ph.depth, b: ph.pinch, c: site.funnel / site.stroke, d: wk });
    } else {
      if (ph.stub > 0.01) out.push({ ...base, hollow: false, kind: BlobKind.Stub, a: ph.stub, b: 0, c: 0, d: wk });
      out.push({ ...base, kind: BlobKind.Spindle, a: ph.top, b: ph.len, c: 0, d: wk });
    }
  }
  return out;
}

/** Liquid drops at time t as distance-field shapes (same timing / sites as drawDrops). */
export function dropBlobs(sites: Op2DripSite[], words: number[], line: Op2Line, t: number, s: Pick<Op2LiquidSettings, 'dropsAmount' | 'dropsLength' | 'dropsSpeed' | 'dropsSize'> & { seed: number }, cap: number, H: number): GooBlob[] {
  const out: GooBlob[] = [];
  const byWord = new Map<number, number[]>();
  sites.forEach((_, i) => {
    const w = words[i];
    if (!byWord.has(w)) byWord.set(w, []);
    byWord.get(w)!.push(i);
  });
  for (const [w, idx] of byWord) {
    const order = op2SiteOrder(idx.length, s.seed + 31 + w * 7);
    const take = order.slice(0, Math.min(s.dropsAmount, idx.length));
    const t0 = fxWordStart(line, w);
    for (const j of take) {
      const site = sites[idx[j]];
      const id = w * 37 + j;
      const st = op2DropState(t, t0, id, s, s.seed);
      const R = st.bulb * cap;
      const x = site.x + (fxHash(s.seed, 73, id) - 0.5) * site.stroke * 0.3;
      const sw = Math.max(Math.min(site.stroke * 0.48, cap * 0.2), R * 1.15);
      const base = { x, y: site.bottom, stroke: site.stroke, hollow: false };
      if (st.hang * cap > 0.5) out.push({ ...base, kind: BlobKind.Hang, a: st.hang, b: st.bulb, c: st.neck, d: sw });
      for (const d of st.drops) {
        if (site.bottom + (d.y - d.r) * cap > H) continue;
        out.push({ ...base, kind: BlobKind.Drop, a: d.y, b: d.r, c: d.stretch, d: 0 });
      }
    }
  }
  return out;
}

/** Liquid text v2: the reference drips (one a beat, in a seeded order over the letters). */
function drawLiq2(c: Ctx, sites: Op2DripSite[], t: number, t0: number, s: FxInput['s'], cap: number, H: number, ink: string, seed: number) {
  if (!sites.length) return;
  void seed;
  const order = op2Liq2Order(sites.map((st) => st.x));
  const every = s.liq2Every;
  const kNow = Math.floor((t - t0) / every);
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = ink;
  // a drip lives ~2.5 intervals (grow + fall): draw the last few
  for (let k = Math.max(0, kNow - 3); k <= kNow; k++) {
    const site = sites[order[k % sites.length]];
    const maxDepth = (H - site.bottom) / cap + 1;
    const ph = op2Liq2Phase(t, t0, k, s, maxDepth);
    if (!ph) continue;
    const S = site.stroke;
    const y = site.bottom;
    const hollow = s.liq2Hollow && site.counter;
    c.beginPath();
    if (ph.kind === 'grow') {
      const depth = ph.depth;
      if (depth * cap < 0.5) continue;
      // up into the letter a little so the funnel joins it with no seam
      addBlob(c, site.x, y, -cap * 0.12, depth * cap, (d) => (S / 2) * op2Liq2Width(Math.max(0, d) / cap, depth, ph.pinch, s.liq2Width, site.funnel / S), 64);
      if (hollow) addBlob(c, site.x, y, 0, depth * cap, (d) => (S / 2) * op2Liq2Hollow(d / (depth * cap), depth) * (s.liq2Width / 100), 40, true);
    } else {
      if (ph.stub > 0.01) addBlob(c, site.x, y, -cap * 0.12, ph.stub * cap, (d) => (S / 2) * op2Liq2StubWidth(Math.max(0, d) / cap, ph.stub) * (s.liq2Width / 100), 24);
      const top = ph.top * cap;
      const len = ph.len * cap;
      addBlob(c, site.x, y + top, 0, len, (d) => (S / 2) * op2Liq2DropWidth(d / len, s.liq2Width), 48);
      // the hollow carries on in the drop (its lower part)
      if (hollow) addBlob(c, site.x, y + top, 0, len, (d) => (S / 2) * op2Liq2Hollow(0.35 + 0.6 * (d / len), 3.95) * 0.8 * (s.liq2Width / 100), 32, true);
    }
    c.fill('evenodd');
  }
  c.restore();
}

/** Liquid drops: gooey drips swelling under the letters, letting go as round drops. */
function drawDrops(c: Ctx, sites: Op2DripSite[], words: number[], line: Op2Line, t: number, s: FxInput['s'], cap: number, ink: string, H: number) {
  if (!sites.length) return;
  // pick up to `dropsAmount` sites per word, spread over its letters (seeded)
  const byWord = new Map<number, number[]>();
  sites.forEach((_, i) => {
    const w = words[i];
    if (!byWord.has(w)) byWord.set(w, []);
    byWord.get(w)!.push(i);
  });
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = ink;
  c.beginPath();
  for (const [w, idx] of byWord) {
    const order = op2SiteOrder(idx.length, s.seed + 31 + w * 7);
    const take = order.slice(0, Math.min(s.dropsAmount, idx.length));
    const t0 = fxWordStart(line, w);
    for (const j of take) {
      const site = sites[idx[j]];
      const id = w * 37 + j;
      const st = op2DropState(t, t0, id, s, s.seed);
      const R = st.bulb * cap;
      const hang = st.hang * cap;
      const x = site.x + (fxHash(s.seed, 73, id) - 0.5) * site.stroke * 0.3;
      const y = site.bottom;
      const sw = Math.max(Math.min(site.stroke * 0.48, cap * 0.2), R * 1.15);
      if (hang > 0.5) {
        const yc = y + hang;
        const nw = Math.max(R * 0.18, R * st.neck * 0.62);
        const y0 = y - cap * 0.1;
        if (st.neck > 0.02 && R > 0.3) {
          // shoulders -> neck -> bulb (smooth, metaball-like joins)
          c.moveTo(x - sw, y0);
          c.bezierCurveTo(x - sw * 0.5, y0 + cap * 0.06, x - nw, y + Math.min(hang * 0.25, cap * 0.12), x - nw, y + hang * 0.45);
          c.bezierCurveTo(x - nw, yc - R * 1.25, x - R, yc - R * 0.85, x - R, yc);
          c.arc(x, yc, R, Math.PI, 0, true);
          c.bezierCurveTo(x + R, yc - R * 0.85, x + nw, yc - R * 1.25, x + nw, y + hang * 0.45);
          c.bezierCurveTo(x + nw, y + Math.min(hang * 0.25, cap * 0.12), x + sw * 0.5, y0 + cap * 0.06, x + sw, y0);
          c.closePath();
        } else {
          // pinched off / springing back: a short rounded nub
          const nub = Math.max(hang, cap * 0.05);
          c.moveTo(x - sw, y0);
          c.bezierCurveTo(x - sw * 0.4, y0 + cap * 0.05, x - sw * 0.25, y + nub * 0.7, x, y + nub);
          c.bezierCurveTo(x + sw * 0.25, y + nub * 0.7, x + sw * 0.4, y0 + cap * 0.05, x + sw, y0);
          c.closePath();
        }
      }
      for (const d of st.drops) {
        const dy = y + d.y * cap;
        if (dy - d.r * cap > H) continue;
        const r = d.r * cap;
        c.moveTo(x + r, dy);
        c.ellipse(x, dy, r, r * d.stretch, 0, 0, Math.PI * 2);
      }
    }
  }
  c.fill();
  c.restore();
}

// ---- the frame's text ---------------------------------------------------------------------------------------

/** Paint one run (with letter spacing when set) - used for the extend trail. */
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

  // -- per-word looks: pop (scale + echoes), v1 reveal (opacity, white flash)
  interface Mod {
    scale: number;
    alpha: number;
    white: number;
    echoes: Array<{ scale: number; alpha: number }>;
    burst: number;
  }
  const mods = new Map<number, Mod>();
  const modFor = (i: number) => {
    let m = mods.get(i);
    if (!m) {
      m = { scale: 1, alpha: 1, white: 0, echoes: [], burst: -1 };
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
      m.burst = pf.p;
    });
  }
  const accent = s.liq1On && op2Liq1IsAccent(s, line.index);
  if (s.liq1On) {
    runs.forEach((r, i) => {
      const lw = op2Liq1Word(t, fxWordStart(line, r.word), accent, s.liq1Shine);
      if (lw.alpha >= 0.999 && lw.white <= 0.001) return;
      const m = modFor(i);
      m.alpha = lw.alpha;
      m.white = lw.white;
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
    if (m.burst >= 0 && s.popParticles > 0) {
      const ps = op2PopParticles(s.seed, line.index * 16 + r.word, Math.round((24 * s.popParticles) / 100), m.burst, s.popSize);
      tc.save();
      tc.fillStyle = ink;
      tc.strokeStyle = ink;
      tc.lineCap = 'round';
      const bw = r.w;
      const bh = r.cap;
      for (const p of ps) {
        const sx = r.x + p.u * bw;
        const sy = r.baseline - bh + p.v * bh;
        const ex = sx + Math.cos(p.ang) * p.dist * r.cap;
        const ey = sy + Math.sin(p.ang) * p.dist * r.cap;
        tc.globalAlpha = p.alpha;
        if (p.streak) {
          tc.lineWidth = Math.max(1, p.r * r.cap * 0.9);
          tc.beginPath();
          tc.moveTo(ex - Math.cos(p.ang) * p.r * r.cap * 3, ey - Math.sin(p.ang) * p.r * r.cap * 3);
          tc.lineTo(ex, ey);
          tc.stroke();
        } else {
          tc.beginPath();
          tc.arc(ex, ey, Math.max(0.6, p.r * r.cap), 0, Math.PI * 2);
          tc.fill();
        }
      }
      tc.restore();
    }
  }

  // -- 1. word extend: the trail of the held word's last letter
  if (s.extendOn) {
    const ri = runs.findIndex((r) => r.word === inp.word);
    const r = runs[ri];
    const wt = line.wordTimes[inp.word];
    const trimmed = r ? r.text.replace(/[\s.,!?;:"'’)\]-]+$/u, '') : '';
    const letters = Array.from(trimmed);
    const vi = op2ExtendIndex(trimmed, s.extendLetter);
    const ch = vi >= 0 ? letters[vi] : undefined;
    if (r && wt && ch) {
      tc.font = r.font;
      const wOf = (str: string) => (str ? tc.measureText(str).width * r.sq + r.ls * Array.from(str).length : 0);
      const before = letters.slice(0, vi).join('');
      // the letters after the stretched one ("N" of "MAN") ride at the end of the trail
      const after = letters.slice(vi + 1).join('');
      // where the stretched letter starts / its advance
      const startX = r.x + wOf(before);
      const adv = runAdvance(tc, r, ch) * 0.92;
      const xEnd = startX + adv / 0.92;
      const afterW = after ? r.x + r.w - xEnd : 0;
      const info: { head: number; pan?: number; tail?: number } = { head: xEnd, tail: afterW };
      const copies = op2ExtendTrail(s, { start: fxWordStart(line, inp.word), sungEnd: Math.max(wt.sungEnd, fxWordStart(line, inp.word)) }, t, xEnd, adv, W * 0.985 - xEnd - afterW, info);
      // with Follow, the view pans with a long row (reference video 3): the whole line moves left
      const pan = info.pan ?? 0;
      if (pan > 0.25) {
        const PN = scratchCanvas('op2-fx-pan', W, H);
        if (PN) {
          clearCanvas(PN.ctx, W, H);
          PN.ctx.drawImage(img(T.canvas), 0, 0);
          clearCanvas(tc, W, H);
          tc.drawImage(img(PN.canvas), -pan, 0);
        }
      }
      if (after && (copies.length || info.head > xEnd + 0.5)) {
        // lift the trailing letters off the text and put them back at the row's head (crisp, full strength)
        const top = r.baseline - r.cap * 1.45;
        const hgt = r.cap * 1.95;
        const x0 = Math.floor(xEnd);
        const x1 = Math.ceil(r.x + r.w + r.cap * 0.08);
        tc.clearRect(x0 - pan, top, x1 - x0, hgt);
        tc.drawImage(img(layer), x0, top, x1 - x0, hgt, x0 + (info.head - xEnd) - pan, top, x1 - x0, hgt);
      }
      const a0 = mods.get(ri)?.alpha ?? 1;
      const base = s.extendOpacity / 100;
      // the copies go on their own layer at full strength, then that layer goes on at the trail
      // opacity: overlapping copies never add up past it (the echo is exactly 50 % by default), and
      // the layer is clipped between the word's end and the trailing letters, so the word stays one
      // crisp copy
      const TL = copies.length ? scratchCanvas('op2-fx-trail', W, H) : null;
      if (TL) {
        const lc2 = TL.ctx;
        clearCanvas(lc2, W, H);
        lc2.fillStyle = ink;
        for (const cp of copies) {
          lc2.globalAlpha = Math.min(1, cp.alpha / Math.max(1e-3, base));
          paintGlyph(lc2, r, ch, cp.x - pan);
        }
        lc2.globalAlpha = 1;
        tc.save();
        tc.beginPath();
        tc.rect(xEnd - pan, 0, (after ? info.head : W + pan) - xEnd, H);
        tc.clip();
        tc.globalAlpha = base * a0;
        tc.drawImage(img(TL.canvas), 0, 0);
        tc.restore();
      }
    }
  }

  // -- 4. liquid text v1: melt at the end (accent lines) / sideways smear (the others)
  let src: ScratchCanvas = T.canvas;
  let srcCtx: Ctx = tc;
  if (s.liq1On) {
    const melts = op2Liq1Melts(s, line.index);
    const lastWord = line.wordTimes[line.wordTimes.length - 1];
    const sungEnd = lastWord ? Math.max(line.doneAt, lastWord.sungEnd) : line.doneAt;
    const mp = melts ? op2Liq1MeltP(t, line.end, s.liq1MeltMs, s.liq1MeltWhen, sungEnd) : 0;
    const sp = !melts && s.liq1Smear ? clamp01((t - (line.end - OP2_LIQ1_SMEAR)) / OP2_LIQ1_SMEAR) : 0;
    if (mp > 0 || sp > 0) {
      const x0g = all.x0 - cap * 1.2;
      const x1g = all.x1 + cap * 1.2;
      const rowsY = Array.from(new Set(runs.map((r) => Math.round(r.baseline)))).sort((a, b) => a - b);
      const meltRows: MeltRow[] = rowsY.map((by, ri) => {
        const rc = Math.max(...runs.filter((r) => Math.round(r.baseline) === by).map((r) => r.cap));
        const lower = ri === rowsY.length - 1;
        // reference: the lower (accent) row melts first; the row above grows taller, then runs ~0.3 s later
        const p = mp > 0 ? (lower ? clamp01(mp * 1.3) : clamp01((mp - 0.33) / 0.67)) : 0;
        return { top: by - rc * 1.25, bottom: by + rc * 0.3, x0: x0g, x1: x1g, cap: rc, p, seed: (s.seed % 997) + ri * 7.31 };
      });
      const glDone = renderOp2Melt(T.canvas, tc, {
        W,
        H,
        rows: meltRows,
        smear: sp,
        smearReach: cap * 1.6,
        region: { x0: sp > 0 ? x0g - cap * 1.7 : x0g, y0: all.top - cap * 0.3, x1: sp > 0 ? x1g + cap * 1.7 : x1g, y1: mp > 0 ? H : all.bottom + cap * 0.3 },
      });
      const M = glDone ? null : scratchCanvas('op2-fx-melt', W, H);
      if (M) {
        const mc = M.ctx;
        clearCanvas(mc, W, H);
        const top = Math.max(0, Math.floor(all.top));
        const bottom = Math.min(H, Math.ceil(all.bottom));
        const x0 = Math.max(0, Math.floor(all.x0 - cap * 0.3));
        const x1 = Math.min(W, Math.ceil(all.x1 + cap * 0.3));
        if (mp > 0) {
          // every thin column of each row stretches down by its own amount (the row's top kept):
          // the letters grow tall and run into vertical streaks, smearing and fading
          const sw = Math.max(2, Math.round(cap * 0.07));
          const rowsY = Array.from(new Set(runs.map((r) => Math.round(r.baseline)))).sort((a, b) => a - b);
          rowsY.forEach((by, ri) => {
            const rc = Math.max(...runs.filter((r) => Math.round(r.baseline) === by).map((r) => r.cap));
            const rTop = Math.max(0, Math.floor(by - rc * 1.25));
            const rBot = Math.min(H, Math.ceil(by + rc * 0.3));
            const h = rBot - rTop;
            if (h <= 0) return;
            // reference: the lower (emphasised) row melts first and runs off; the row above follows
            const lower = ri === rowsY.length - 1;
            const p = lower ? clamp01(mp * 1.3) : clamp01((mp - 0.12) / 0.88);
            if (p <= 0) {
              mc.globalAlpha = 1;
              mc.drawImage(img(T.canvas), x0, rTop, x1 - x0, h, x0, rTop, x1 - x0, h);
              return;
            }
            const fade = 1 - smoothstepFx(lower ? 0.55 : 0.72, 1, p);
            for (let pass = 0; pass < 4; pass++) {
              // the column itself, then soft smear copies further down (vertical motion blur)
              mc.globalAlpha = fade * (pass === 0 ? 1 : (0.32 * p) / pass);
              const off = pass * rc * 0.5 * p;
              for (let x = x0, i = 0; x < x1; x += sw, i++) {
                const len = op2Liq1MeltLen(p, i + ri * 997, s.seed) * rc;
                mc.drawImage(img(T.canvas), x, rTop, Math.min(sw, x1 - x), h, x, rTop + off, Math.min(sw, x1 - x), h + len);
              }
            }
          });
        } else {
          // the line leaves with a short sideways smear
          const n = 7;
          const fade = 1 - sp;
          for (let i = 0; i < n; i++) {
            const o = ((i / (n - 1)) * 2 - 1) * cap * 1.6 * sp;
            mc.globalAlpha = (fade * (i === (n >> 1) ? 1 : 1.6)) / (1 + 2.4 * sp * 3);
            mc.drawImage(img(T.canvas), x0, top, x1 - x0, bottom - top, x0 + o, top, x1 - x0, bottom - top);
          }
        }
        mc.globalAlpha = 1;
        src = M.canvas;
        srcCtx = mc;
      }
    }
  }

  // -- 5. liquid text v2 and 3. liquid drops (vector, on the frame's text so the v1 glow takes them too)
  const dripsV2 = s.liq2On && op2FxTargets(s.liq2Target, big);
  const drops = s.dropsOn && op2FxTargets(s.dropsTarget, big);
  if (dripsV2 || drops) {
    const pr = probeSites(layer, runs, W, H);
    const dc = srcCtx;
    // big words: each word drips from when it lands; normal lines once they are complete
    const t0 = big ? stepAt(line, t) : Math.max(line.doneAt, line.start);
    const blobs: GooBlob[] = [];
    if (dripsV2) blobs.push(...liq2Blobs(pr.sites, t, t0, s, cap, H, s.seed + line.index * 7));
    if (drops) blobs.push(...dropBlobs(pr.sites, pr.words, line, t, s, cap, H));
    // WebGL2: the drips grow out of the glyphs (distance fields + metaball fillets + the letters sag)
    const glDone =
      blobs.length === 0 ||
      (blobs.length <= OP2_GL_MAX_BLOBS &&
        renderOp2Goo(src, dc, { W, H, cap, blobs, region: { x0: all.x0 - cap, y0: all.top - cap * 0.2, x1: all.x1 + cap, y1: H } }));
    if (!glDone) {
      if (dripsV2 && t >= t0) drawLiq2(dc, pr.sites, t, t0, s, cap, H, ink, s.seed + line.index * 7);
      if (drops) drawDrops(dc, pr.sites, pr.words, line, t, s, cap, ink, H);
    }
  }

  // -- onto the frame: v1 ghost + glow under the text
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (s.liq1On) {
    const span = Math.max(0.5, line.end - line.start);
    const grow = 1 + 0.06 * clamp01((t - line.start) / span);
    const g = OP2_LIQ1_GHOST_SCALE * grow;
    const gx = (all.x0 + all.x1) / 2;
    const gy = Math.max(...runs.map((r) => r.baseline)) - cap * 0.62;
    const ghostA = OP2_LIQ1_GHOST_ALPHA * (s.liq1Ghost / 100);
    if (ghostA > 0.002) {
      // the huge soft copy behind the line (drawn from a softened copy of the text)
      const reg = { x0: all.x0 - cap, x1: all.x1 + cap, top: all.top - cap * 0.2, bottom: Math.min(H, all.bottom + cap * 6) };
      const gc = scratchCanvas('op2-fx-ghost', W, H);
      if (gc) {
        clearCanvas(gc.ctx, W, H);
        gc.ctx.imageSmoothingEnabled = true;
        drawRegion(gc.ctx, src, reg, g, gx, gy, W, H);
        drawBlurred(ctx, gc.canvas, { x0: 0, x1: W, top: 0, bottom: H }, Math.max(1, Math.round(cap / 10)), W, H, Math.min(1, ghostA), 0, 0, 'ghost');
      }
    }
    const glow = s.liq1Glow / 100;
    if (glow > 0.002) {
      const reg = { x0: all.x0 - cap, x1: all.x1 + cap, top: all.top - cap * 0.5, bottom: Math.min(H, all.bottom + cap * 6) };
      // light text on a dark screen: the halo adds light (like the reference); dark text: a soft shade
      const op: GlobalCompositeOperation = fxLuma(ink) > 0.45 ? 'lighter' : 'source-over';
      drawBlurred(ctx, src, reg, Math.max(2, Math.round(cap / 1.5)), W, H, Math.min(1, 0.75 * glow), 0, cap * 0.3, 'glowwide', op);
      drawBlurred(ctx, src, reg, Math.max(1, Math.round(cap / 8)), W, H, Math.min(1, 0.3 * glow), 0, 0, 'glowtight', op);
    }
  }
  ctx.drawImage(img(src), 0, 0);
  ctx.restore();
}

