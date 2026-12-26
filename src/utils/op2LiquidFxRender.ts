/**
 * ourplaylist v2 (v19+): drawing of the lyric effects (op2LiquidFx.ts has the timing and shapes). One
 * path for the live preview and the export: the renderer paints the line's text into a full-frame
 * layer, then composeOp2Fx builds the frame's text from it (word pop / reveal per word, the extend
 * trail, Liquid text v2) and lays it on the frame. Liquid text v2 warps the text's own pixels on
 * WebGL2 (op2LiquidGl.ts); without WebGL2 the text is simply drawn clean (no added shapes).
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
  op2Liq2Plan,
  op2Liq2State,
  op2TextHash,
  op2PopFrame,
  type Op2DripSite,
  type Op2LiquidSettings,
} from './op2LiquidFx';
import { OP2_GL_MAX_DRIPS, renderOp2Liquid, type LiqDrip } from './op2LiquidGl';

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
    const x0 = Math.max(0, Math.floor(b.x0));
    // only this row's band: a cap and a half above its baseline to a third of a cap below
    const y0 = Math.max(0, Math.floor(baseline - cap * 1.5));
    const x1 = Math.min(W, Math.ceil(b.x1));
    const y1 = Math.min(H, Math.ceil(baseline + cap * 0.35));
    if (x1 <= x0 || y1 <= y0) continue;
    const f = Math.min(1, 64 / Math.max(1, cap));
    const pw = Math.max(1, Math.round((x1 - x0) * f));
    const ph = Math.max(1, Math.round((y1 - y0) * f));
    const pc = scratchCanvas('op2-fx-probe', pw, ph);
    if (!pc) continue;
    clearCanvas(pc.ctx, pw, ph);
    pc.ctx.drawImage(img(layer), x0, y0, x1 - x0, y1 - y0, 0, 0, pw, ph);
    let data: Uint8ClampedArray;
    try {
      data = pc.ctx.getImageData(0, 0, pw, ph).data;
    } catch {
      continue;
    }
    const bottoms = new Float64Array(pw).fill(NaN);
    const counters = new Uint8Array(pw);
    const inked = new Uint8Array(pw);
    const walls = new Float64Array(pw);
    const gaps = new Float64Array(pw);
    const cHalf = new Float64Array(pw);
    const a = (x: number, y: number) => data[(y * pw + x) * 4 + 3];
    const capP = cap * f;
    // the baseline in probe rows: only ink above it (and a little below) counts for the profile
    const baseP = Math.min(ph - 1, Math.round((baseline - y0) * f + capP * 0.06));
    // counters: a white region of the probe that is enclosed by ink (the hole of an O, D, e, a ...).
    // White that reaches the probe's border is an open gap (the space above the bar of an E or L
    // reaches out to the side), never a counter: only enclosed holes become a hollow drip.
    const WHITE = 110;
    const open = new Uint8Array(pw * ph);
    const stack = new Int32Array(pw * ph);
    let sp = 0;
    const seed = (i: number) => {
      if (!open[i] && data[i * 4 + 3] <= WHITE) {
        open[i] = 1;
        stack[sp++] = i;
      }
    };
    for (let x = 0; x < pw; x++) {
      seed(x);
      seed((ph - 1) * pw + x);
    }
    for (let y = 0; y < ph; y++) {
      seed(y * pw);
      seed(y * pw + pw - 1);
    }
    while (sp > 0) {
      const i = stack[--sp];
      const x = i % pw;
      const y = (i - x) / pw;
      if (x > 0) seed(i - 1);
      if (x + 1 < pw) seed(i + 1);
      if (y > 0) seed(i - pw);
      if (y + 1 < ph) seed(i + pw);
    }
    // label the enclosed white components: height (px) and half-width at their widest row (px)
    const label = new Int32Array(pw * ph).fill(-1);
    const compH: number[] = [];
    const compW: number[] = [];
    for (let y = 0; y < ph; y++) {
      for (let x = 0; x < pw; x++) {
        const i0 = y * pw + x;
        if (open[i0] || label[i0] >= 0 || data[i0 * 4 + 3] > WHITE) continue;
        const id = compH.length;
        let top = y;
        let bot = y;
        label[i0] = id;
        sp = 0;
        stack[sp++] = i0;
        while (sp > 0) {
          const i = stack[--sp];
          const cx = i % pw;
          const cy = (i - cx) / pw;
          if (cy < top) top = cy;
          if (cy > bot) bot = cy;
          const nbs = [cx > 0 ? i - 1 : -1, cx + 1 < pw ? i + 1 : -1, cy > 0 ? i - pw : -1, cy + 1 < ph ? i + pw : -1];
          for (const j of nbs) {
            if (j >= 0 && label[j] < 0 && !open[j] && data[j * 4 + 3] <= WHITE) {
              label[j] = id;
              stack[sp++] = j;
            }
          }
        }
        compH.push((bot - top + 1) / f);
        compW.push(0);
      }
    }
    for (let y = 0; y < ph; y++) {
      let x = 0;
      while (x < pw) {
        const id = label[y * pw + x];
        if (id < 0) {
          x++;
          continue;
        }
        let e = x;
        while (e + 1 < pw && label[y * pw + e + 1] === id) e++;
        const half = (e - x + 1) / 2 / f;
        if (half > compW[id]) compW[id] = half;
        x = e + 1;
      }
    }
    // ink components (each letter is one): which letter a column's lowest ink belongs to
    const icomp = new Int32Array(pw * ph).fill(-1);
    let nComp = 0;
    for (let i0 = 0; i0 < pw * ph; i0++) {
      if (icomp[i0] >= 0 || data[i0 * 4 + 3] <= WHITE) continue;
      const id = nComp++;
      icomp[i0] = id;
      sp = 0;
      stack[sp++] = i0;
      while (sp > 0) {
        const i = stack[--sp];
        const cx = i % pw;
        const cy = (i - cx) / pw;
        const nbs = [cx > 0 ? i - 1 : -1, cx + 1 < pw ? i + 1 : -1, cy > 0 ? i - pw : -1, cy + 1 < ph ? i + pw : -1];
        for (const j of nbs) {
          if (j >= 0 && icomp[j] < 0 && data[j * 4 + 3] > WHITE) {
            icomp[j] = id;
            stack[sp++] = j;
          }
        }
      }
    }
    const bottomComp = new Int32Array(pw).fill(-1);
    for (let x = 0; x < pw; x++) {
      for (let y = ph - 1; y >= 0; y--) {
        if (a(x, y) > WHITE) {
          bottomComp[x] = icomp[y * pw + x];
          break;
        }
      }
    }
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
      bottoms[x] = y0 + (yb + 1) / f;
      // the bottom stroke's own thickness, and the enclosed counter sitting right on top of it
      let y = yb;
      while (y > 0 && a(x, y) > 110) y--;
      const wall = yb - y;
      walls[x] = wall / f;
      if (wall < capP * 0.5 && y >= 0) {
        const id = label[y * pw + x];
        if (id >= 0 && compH[id] >= cap * 0.12) {
          counters[x] = 1;
          gaps[x] = compH[id];
          cHalf[x] = compW[id];
        }
      }
    }
    out.sites.push(...op2DripSites(bottoms, counters, x0, 1 / f, baseline, cap, inked, walls, gaps, cHalf, bottomComp));
  }
  return out;
}

/**
 * Liquid text v2 at time t: the drips (warp parameters, px) planned for the line's letters
 * (op2Liq2Plan: seeded letters over the whole line, `liq2Count` at a time, overlapping or one after
 * another), each still hanging or falling.
 */
export function liq2Drips(
  sites: Op2DripSite[],
  t: number,
  t0: number,
  s: Pick<Op2LiquidSettings, 'liq2Every' | 'liq2Length' | 'liq2Width' | 'liq2Hollow' | 'liq2Count' | 'liq2Timing'>,
  H: number,
  seed: number,
  wordsPerSec = 2,
  /** v22: the text grows (word / syllable steps): letters it will have, and sites on screen at a time. */
  grow?: { letters: number; avail: (start: number) => number }
): LiqDrip[] {
  const out: LiqDrip[] = [];
  if (!sites.length || !(t >= t0)) return out;
  const pace = s.liq2Every / 1.02;
  const count = s.liq2Count > 0 ? s.liq2Count : op2Liq2AutoCount(grow ? grow.letters : sites.length, wordsPerSec);
  const plan = op2Liq2Plan(
    sites.map((st) => ({ funnelCaps: st.funnel / st.cap })),
    t0,
    t,
    { count, timing: s.liq2Timing, pace, lengthPct: s.liq2Length, seed, avail: grow?.avail }
  );
  const wk = s.liq2Width / 100;
  // only the last few can still be on screen
  for (const p of plan.slice(-24)) {
    const site = sites[p.site];
    const cap = site.cap;
    const maxDepth = (H - site.bottom) / cap + 1;
    const d = op2Liq2State(t, p.start, p.len, pace, maxDepth);
    if (!d) continue;
    if (!d.fall && d.depth * cap < 0.05) continue;
    // the body (reference, side by side): an I's stem thins to ~0.62 of itself, a bowl (D, U, Q)
    // narrows to a tube ~0.42 of its width
    // (a foot's drip is cut at 0.8 of its drawn-in funnel, so its body is set 1/0.8 wider)
    const body = Math.min(site.funnel, (Math.max(0.62 * site.stroke, 0.42 * site.funnel) * wk) / (site.band > 0 ? 0.8 : 1));
    // the smooth pendant's own sizes: thread half-width, bulb radius, bottom stroke thickness and,
    // for a letter with an enclosed counter (O, D, e, a ...), the ring's wall and the counter's size
    const wall = site.wall > 0 ? site.wall : 0.12 * cap;
    const hollow = s.liq2Hollow && site.counter && site.counterH > 0 && site.counterW > 0 && site.band <= 0;
    // a solid thread never grows wider than the stroke it comes out of (a stem's wall is the whole
    // letter, so stems are untouched); a hollow tube may be wider, it is a ring of liquid
    const thr = hollow ? Math.max(body / 2, 0.03 * cap) : Math.min(Math.max(body / 2, 0.035 * cap), 0.42 * wall);
    const bulb = Math.max(1.55 * thr, 0.06 * cap);
    const ringWall = hollow ? Math.min(wall, 0.3 * body) : wall;
    out.push({
      x: site.x,
      y: site.bottom,
      funnel: site.funnel,
      body: 2 * thr,
      thr,
      bulb,
      gapL: site.gapL,
      gapR: site.gapR,
      nearL: site.nearL,
      nearR: site.nearR,
      cap,
      hollow,
      band: site.band,
      wall: ringWall,
      counterH: hollow ? site.counterH : 0,
      counterW: hollow ? site.counterW : 0,
      fall: d.fall,
      depth: d.depth * cap,
      pinch: d.pinch,
      neck: d.neck * cap,
      shift: d.shift * cap,
      stretch: d.stretch,
      m: d.m,
      stub: d.stub * cap,
    });
  }
  return out.slice(-OP2_GL_MAX_DRIPS);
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

  // -- 3. liquid text v2: the letters themselves drip (a warp of the text's own pixels, WebGL2);
  // without WebGL2 the text stays clean and undistorted
  // (not while a held word's row scrolls: its letters are no longer where the drips were found)
  if (s.liq2On && !extending && op2FxTargets(s.liq2Target, big)) {
    const pr = probeSites(layer, runs, W, H);
    // v22 (the user: "it takes forever before dripping"): drips start the moment the text lands - a
    // big word from when it lands, a normal line from its first word (no longer once it is complete);
    // as the text grows each drip only picks letters already on screen when it starts
    const t0 = big ? fxWordStart(line, inp.word) : line.start;
    // seeded by the line's text (and the screen's word on big screens): preview == export
    const seed = (s.seed + op2TextHash(line.words.join(' ')) + (big ? Math.round(t0 * 30) : 0)) % 1000003;
    const span = Math.max(0.3, line.doneAt - line.start);
    const letters = Array.from((big ? (line.words[inp.word] ?? '') : line.words.join('')).replace(/[^\p{L}\p{N}]/gu, '')).length;
    const avail = (start: number) => {
      const st = stepAt2(line, Math.max(start, t0));
      if (!st) return pr.sites.length;
      const r = runs.find((q) => q.word === st.w) ?? runs[runs.length - 1];
      tc.font = r.font;
      const part = caseLike(st.part, r.text);
      const right = r.x + tc.measureText(part).width * r.sq + r.ls * Array.from(part).length;
      let n = 0;
      for (const site of pr.sites) if (site.x < right + 0.5) n++;
      return n;
    };
    const drips = liq2Drips(pr.sites, t, t0, s, H, seed, line.words.length / span, { letters: Math.max(1, letters), avail });
    if (drips.length) {
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      for (const d of drips) {
        const reach =
          Math.max(d.funnel / 2, d.bulb + 0.02 * d.cap) +
          Math.max(Number.isFinite(d.gapL) ? d.gapL : d.cap, Number.isFinite(d.gapR) ? d.gapR : d.cap, 0.08 * d.cap) +
          0.12 * d.cap +
          4;
        x0 = Math.min(x0, d.x - reach);
        x1 = Math.max(x1, d.x + reach);
        y0 = Math.min(y0, d.y - d.cap);
      }
      renderOp2Liquid(T.canvas, tc, { W, H, drips, region: { x0, y0, x1, y1: H }, ink });
    }
  }

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(img(T.canvas), 0, 0);
  ctx.restore();
}
