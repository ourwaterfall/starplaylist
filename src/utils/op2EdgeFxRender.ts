/**
 * ourplaylist v2 edge effects, drawing (Star border + Electric).
 *
 * Each picked element (text, watermark, bottom symbol, corner symbols) is painted again, white, into a
 * mask by the style's own drawing code (op2 renderer passes `painters`): first into a small whole-frame
 * grid to find where it is, then again, sharper, into a grid over just its region(s) (FINE_BUDGET px
 * shared by the regions, 2026-12-27: the old single 200k px whole-frame grid was ~3 frame px a cell
 * on a 1080 x 1920 export, so the traced edge was blocky), split into pieces and traced (edgeShape.ts: distance field, glow, edges,
 * outlines). A traced piece is cached by a hash of its mask, so a line of text that does not change is
 * traced once; a turning symbol is small and cheap to trace every frame.
 *  - Star border runs its comet round each piece's outline at `distance` (or round its box).
 *  - Electric draws the source shader per piece on WebGL2 (electricGl.ts), or the Canvas 2D stand-in.
 * The few things the source keeps from frame to frame (the strands growing in when an element
 * appears, the old text shape melting into the new one) are kept per output size and reset when the
 * time jumps (a seek), so an export rendered from the start draws the same frames every time.
 */
import { boxOutline, findPieces, maskHash, shapeOutlines, traceEdgePiece, EDGE_CELL, type EdgePiece, type EdgeShape, type Outline } from './edgeShape';
import { FIRE_DEFAULTS, edgeFxColor, edgeFxIsLight, edgeFxPx, electricFit, electricHug, edgeFxTriggers, parseColor, type EdgeFxPlanLike, type EdgeFxTarget, type ElectricSettings, type FireSettings, type StarBorderSettings } from './op2EdgeFx';
import { drawEmbers, drawFire2d, fireColors, fireEmbers, fireFuel, fireFuelKey, fireRiseLen, fireShimmer, fireTongue } from './fireFx';
import { renderFireGl, FIRE_STEPS, type FirePass } from './fireGl';
import { drawStarBorder, starColors, starState } from './starBorderFx';
import { drawElectric2d, electricPieceState } from './electricFx';
import { renderElectricGl, type ElectricPass } from './electricGl';
import { newCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { electricBorderHug, lightningGeom, type ElectricBorderSettings, type LightningSettings } from './op2BoltFx';
import { arcMapOf } from './edgeArcMap';
import { renderElectricBorderGl, renderLightningGl, type EbPass, type LtPass, type Region } from './boltGl';
import { boxPath, drawElectricBorder2d, ebArcStrength, ebBox, ebColors, electricBorderState, shapePath, type EbPath } from './electricBorderFx';
import { drawLightning2d, lightningPhase as lightningStatePhase, lightningState } from './lightningFx';

type Ctx = CanvasRenderingContext2D;

/** The whole-frame grid that finds where an element is (px), and the grid the old trace used (pieces join as before). */
const COARSE_BUDGET = 60_000;
const REF_BUDGET = 200_000;
/** The sharp grid over the element's region(s), px (the same in the preview and the export, so a frame traces the same). */
const FINE_BUDGET = 240_000;
/** Electric render budget (canvas px): export, and the editor preview per quality. */
const EXPORT_BUDGET = 4e6;
const PREVIEW_BUDGET = { low: 0.35e6, medium: 0.9e6, high: 2.2e6 } as const;

export interface EdgeFxPainters {
  text?: (c: Ctx) => void;
  watermark?: (c: Ctx) => void;
  symbol?: (c: Ctx) => void;
  corners?: (c: Ctx) => void;
  /** The text's stable box (frame px) for the Star border's box outline. */
  textBox?: () => { x0: number; y0: number; x1: number; y1: number } | null;
}

export interface EdgeFxInput {
  ctx: Ctx;
  W: number;
  H: number;
  t: number;
  plan: EdgeFxPlanLike | null;
  sb: StarBorderSettings;
  el: ElectricSettings;
  /** Fire (Wensity SVG Fire, rebuilt): off when missing. */
  fire?: FireSettings;
  /** Electric border (ElectricBorder port, op2BoltFx.ts): off when missing. */
  eb?: ElectricBorderSettings;
  /** Lightning (Lightning port, op2BoltFx.ts): off when missing. */
  lt?: LightningSettings;
  /** The screen's text and background colours now. */
  ink: string;
  bg: string;
  /** The screen is inverted now (odd number of swaps, strobe included): the "Custom, inverted with screen" colours flip. */
  inverted?: boolean;
  painters: EdgeFxPainters;
  exporting?: boolean;
  /** Thumbnails: no frame-to-frame memory (no grow-in, no morph). */
  stateless?: boolean;
}

interface Traced {
  shape: EdgeShape;
  /** Mask px -> frame px. */
  inv: number;
  piece: EdgePiece;
}

// ---- masks -----------------------------------------------------------------------------------------

let small: { canvas: ScratchCanvas; ctx: ScratchCtx } | null = null;

function smallCanvas(w: number, h: number): ScratchCtx | null {
  if (!small) {
    const c = newCanvas(w, h);
    if (!c) return null;
    const x = (c as HTMLCanvasElement).getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings) as ScratchCtx | null;
    if (!x) return null;
    small = { canvas: c, ctx: x };
  }
  if (small.canvas.width !== w || small.canvas.height !== h) {
    small.canvas.width = w;
    small.canvas.height = h;
  }
  return small.ctx;
}

/**
 * A view of a small context that draws as if it were the full-size frame: every transform the style's
 * drawing code sets (absolute setTransform calls included) is scaled by `k` first. So an element is
 * painted straight into the small coverage grid, without a full-size canvas or a downscale.
 */
export function scaledContext<T extends object>(ctx: T, k: number, tx = 0, ty = 0): T {
  return new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'setTransform')
        return (a: number | DOMMatrix2DInit, b?: number, c?: number, d?: number, e?: number, f?: number) => {
          const m = typeof a === 'object' ? a : { a, b: b!, c: c!, d: d!, e: e!, f: f! };
          (target as unknown as Ctx).setTransform((m.a ?? 1) * k, (m.b ?? 0) * k, (m.c ?? 0) * k, (m.d ?? 1) * k, (m.e ?? 0) * k + tx, (m.f ?? 0) * k + ty);
        };
      if (prop === 'resetTransform') return () => (target as unknown as Ctx).setTransform(k, 0, 0, k, tx, ty);
      const v = Reflect.get(target, prop, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
  });
}

interface Mask {
  alpha: Uint8Array;
  w: number;
  h: number;
  /** Mask px per frame px. */
  ms: number;
  /** The grid's (0, 0) in frame px. */
  fx: number;
  fy: number;
}

/**
 * Paints one element white into a coverage grid over the frame region `r` (frame px; the whole frame
 * when null) at `ms` mask px per frame px (at most `budget` px), and reads it back.
 */
function readMask(W: number, H: number, paint: (c: Ctx) => void, budget: number, r: { x0: number; y0: number; x1: number; y1: number } | null = null, msMax = 1): Mask | null {
  const fx = r ? r.x0 : 0;
  const fy = r ? r.y0 : 0;
  const rw = r ? r.x1 - r.x0 : W;
  const rh = r ? r.y1 - r.y0 : H;
  if (rw < 1 || rh < 1) return null;
  const ms0 = Math.min(msMax, Math.sqrt(budget / (rw * rh)));
  const w = Math.max(2, Math.round(rw * ms0));
  const h = Math.max(2, Math.round(rh * ms0));
  const ms = w / rw;
  const sc = smallCanvas(w, h);
  if (!sc) return null;
  sc.save();
  sc.setTransform(1, 0, 0, 1, 0, 0);
  sc.globalCompositeOperation = 'source-over';
  sc.globalAlpha = 1;
  sc.filter = 'none';
  sc.clearRect(0, 0, w, h);
  sc.setTransform(ms, 0, 0, ms, -fx * ms, -fy * ms);
  try {
    paint(scaledContext(sc as Ctx, ms, -fx * ms, -fy * ms));
  } catch {
    sc.restore();
    return null;
  }
  sc.restore();
  const data = sc.getImageData(0, 0, w, h).data;
  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) alpha[i] = data[i * 4 + 3];
  return { alpha, w, h, ms, fx, fy };
}

/**
 * Where an element is: its pieces on a coarse whole-frame grid, as at most 4 regions (frame px, with a
 * margin), each to be painted again sharper. Null when nothing is drawn.
 */
export function elementRegions(alpha: ArrayLike<number>, w: number, h: number, ms: number, W: number, H: number, margin: number): Array<{ x0: number; y0: number; x1: number; y1: number }> {
  const P = findPieces(alpha, w, h, 4, 1, 64);
  if (!P.pieces.length) return [];
  let boxes = P.pieces.map((p) => ({
    x0: Math.max(0, Math.floor(p.x0 / ms - margin)),
    y0: Math.max(0, Math.floor(p.y0 / ms - margin)),
    x1: Math.min(W, Math.ceil(p.x1 / ms + margin)),
    y1: Math.min(H, Math.ceil(p.y1 / ms + margin)),
  }));
  // merge overlapping boxes, then everything into one when there are still more than 4
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < boxes.length && !merged; i++)
      for (let j = i + 1; j < boxes.length && !merged; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1) {
          boxes[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
          boxes.splice(j, 1);
          merged = true;
        }
      }
  }
  if (boxes.length > 4) boxes = [boxes.reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }))];
  return boxes;
}

/** An element's sharp masks: coarse find, then each region painted again (budget shared by area). */
function readMasks(W: number, H: number, paint: (c: Ctx) => void, fine: number): Mask[] {
  const coarse = readMask(W, H, paint, COARSE_BUDGET);
  if (!coarse) return [];
  const regions = elementRegions(coarse.alpha, coarse.w, coarse.h, coarse.ms, W, H, 2 / coarse.ms + 2);
  const area = regions.reduce((a, r) => a + (r.x1 - r.x0) * (r.y1 - r.y0), 0);
  const out: Mask[] = [];
  for (const r of regions) {
    const share = area > 0 ? ((r.x1 - r.x0) * (r.y1 - r.y0)) / area : 1;
    // never coarser than the whole-frame grid
    const m = readMask(W, H, paint, Math.max(fine * share, COARSE_BUDGET * ((r.x1 - r.x0) * (r.y1 - r.y0)) / (W * H)), r);
    if (m) out.push(m);
  }
  return out;
}

// ---- traced-shape cache ------------------------------------------------------------------------------

const shapeCache = new Map<number, EdgeShape>();
const SHAPE_CACHE_MAX = 64;

function traceAll(mask: Mask, minPadMask: number, detail: boolean, msRef: number): Traced[] {
  const { alpha, w, h, ms } = mask;
  // pieces join over the same frame distance as on the old whole-frame grid (a line of text stays one piece)
  const join = Math.max(1, Math.round((3 * ms) / Math.max(1e-3, msRef)));
  const P = findPieces(alpha, w, h, EDGE_CELL, join, 12);
  const offX = mask.fx * ms;
  const offY = mask.fy * ms;
  const out: Traced[] = [];
  for (const piece of P.pieces) {
    const key = maskHash(alpha, w, piece.x0, piece.y0, piece.x1, piece.y1, Math.round(minPadMask * 4) * 7919 + piece.id * 2 + (detail ? 1 : 0) + Math.round(offX) * 104729 + Math.round(offY) * 1299709 + Math.round(ms * 1e4) * 15485863);
    let shape = shapeCache.get(key);
    if (shape) {
      shapeCache.delete(key);
      shapeCache.set(key, shape);
    } else {
      shape = traceEdgePiece(alpha, w, h, P, piece, minPadMask, detail) ?? undefined;
      if (!shape) continue;
      // to the frame-wide mask px of this scale (x mask px = frame px x ms)
      shape.ox += offX;
      shape.oy += offY;
      shapeCache.set(key, shape);
      while (shapeCache.size > SHAPE_CACHE_MAX) shapeCache.delete(shapeCache.keys().next().value as number);
    }
    out.push({ shape, inv: 1 / ms, piece });
  }
  return out;
}

// ---- frame-to-frame memory (grow-in, morph) --------------------------------------------------------

interface MemShape {
  shape: EdgeShape;
  box: [number, number, number, number];
  inv: number;
}
interface TargetMemory {
  present: boolean;
  appearT: number;
  shapes: MemShape[];
  morph: { start: number; from: MemShape[] } | null;
}
interface StreamMemory {
  lastT: number;
  targets: Partial<Record<EdgeFxTarget, TargetMemory>>;
}
const streams = new Map<string, StreamMemory>();

function memoryFor(key: string, t: number, stateless: boolean): StreamMemory | null {
  if (stateless) return null;
  let m = streams.get(key);
  if (!m || t < m.lastT - 1e-6 || t - m.lastT > 1) {
    // first frame / a seek: start fresh, with everything already "grown in"
    m = { lastT: t, targets: {} };
    streams.set(key, m);
    if (streams.size > 6) streams.delete(streams.keys().next().value as string);
  }
  return m;
}

const boxOf = (tr: Traced): [number, number, number, number] => {
  const s = tr.shape;
  return [(s.ox + s.pad) * tr.inv, (s.oy + s.pad) * tr.inv, (s.ox + s.pad + s.logoWidth) * tr.inv, (s.oy + s.pad + s.logoHeight) * tr.inv];
};
const overlap = (a: [number, number, number, number], b: [number, number, number, number]) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

// ---- main ------------------------------------------------------------------------------------------

const TARGET_SALT: Record<EdgeFxTarget, number> = { text: 1, watermark: 2, symbol: 3, corners: 4 };

export function drawOp2EdgeFx(o: EdgeFxInput): void {
  const { ctx, W, H, t, sb, el } = o;
  const fire = o.fire ?? FIRE_DEFAULTS;
  const eb = o.eb?.on ? o.eb : null;
  const lt = o.lt?.on ? o.lt : null;
  const wanted = new Set<EdgeFxTarget>([...(sb.on ? sb.targets : []), ...(el.on ? el.targets : []), ...(fire.on ? fire.targets : []), ...(eb ? eb.targets : []), ...(lt ? lt.targets : [])]);
  if (!wanted.size || W < 4 || H < 4) return;
  const px = edgeFxPx(W, H);
  const mem = memoryFor(`${W}x${H}${o.exporting ? 'e' : ''}`, t, o.stateless === true);
  const traced = new Map<EdgeFxTarget, Traced[]>();
  const msRef = Math.min(1, Math.sqrt(REF_BUDGET / (W * H)));
  for (const target of wanted) {
    const paint = o.painters[target];
    if (!paint) continue;
    const list: Traced[] = [];
    for (const mask of readMasks(W, H, paint, FINE_BUDGET)) {
      let gapMask = sb.on && sb.targets.includes(target) && sb.outline === 'shape' ? sb.distance * px * mask.ms : 0;
      // Electric border / Lightning: room round the shape for their arc-length map (close to the outline)
      if (eb && eb.targets.includes(target)) gapMask = Math.max(gapMask, (eb.distance + 10) * px * mask.ms);
      if (lt && lt.targets.includes(target)) gapMask = Math.max(gapMask, (lt.distance + 10) * px * mask.ms);
      const detail = (el.on && el.targets.includes(target)) || (fire.on && fire.targets.includes(target));
      list.push(...traceAll(mask, gapMask + 1, detail, msRef));
    }
    traced.set(target, list);
  }
  // memory: appearance (grow-in) and morph sources
  const presence = new Map<EdgeFxTarget, number>();
  /** When each target last appeared (the intros); -Infinity = from the first frame / a seek on. */
  const appear = new Map<EdgeFxTarget, number>();
  const morphs = new Map<EdgeFxTarget, TargetMemory['morph']>();
  for (const target of wanted) {
    const list = traced.get(target) ?? [];
    if (!mem) {
      presence.set(target, 1);
      continue;
    }
    let tm = mem.targets[target];
    const present = list.length > 0;
    if (!tm) {
      tm = { present, appearT: -Infinity, shapes: [], morph: null };
      mem.targets[target] = tm;
    } else if (present && !tm.present) tm.appearT = t;
    tm.present = present;
    appear.set(target, tm.appearT);
    const now = list.map((x) => ({ shape: x.shape, box: boxOf(x), inv: x.inv }));
    // text / watermark: a new shape melts from the old one (symbols turn every frame: never)
    if ((target === 'text' || target === 'watermark') && el.on && el.morphSec > 0 && tm.shapes.length && now.length) {
      const same = now.length === tm.shapes.length && now.every((n, i) => n.shape === tm!.shapes[i].shape);
      if (!same) tm.morph = { start: t, from: tm.shapes };
    }
    if (tm.morph && t - tm.morph.start >= el.morphSec) tm.morph = null;
    tm.shapes = now;
    morphs.set(target, tm.morph);
    const g = el.growSec > 0 ? Math.min(1, Math.max(0, (t - tm.appearT) / el.growSec)) : 1;
    presence.set(target, g * g * (3 - 2 * g));
  }
  if (mem) mem.lastT = t;

  if (fire.on) drawFire(o, fire, traced, px);
  if (el.on) drawElectric(o, traced, presence, morphs, px);
  if (lt) drawLightning(o, lt, traced, appear, px);
  if (eb) drawElectricBorder(o, eb, traced, appear, px);
  if (sb.on) drawStar(o, traced, px);
}

function drawStar(o: EdgeFxInput, traced: Map<EdgeFxTarget, Traced[]>, px: number): void {
  const { ctx, sb, t } = o;
  const colors = starColors(sb, { ink: o.ink, bg: o.bg, inverted: o.inverted === true });
  ctx.save();
  ctx.setTransform(px, 0, 0, px, 0, 0);
  for (const target of sb.targets) {
    const list = traced.get(target);
    if (!list || !list.length) continue;
    const outlines: Outline[] = [];
    const g = sb.distance;
    if (sb.outline === 'box') {
      const tb = target === 'text' ? o.painters.textBox?.() : null;
      if (tb) outlines.push(boxOutline(tb.x0 / px - g, tb.y0 / px - g, (tb.x1 - tb.x0) / px + 2 * g, (tb.y1 - tb.y0) / px + 2 * g, sb.radius));
      else
        for (const tr of list) {
          const b = boxOf(tr);
          outlines.push(boxOutline(b[0] / px - g, b[1] / px - g, (b[2] - b[0]) / px + 2 * g, (b[3] - b[1]) / px + 2 * g, sb.radius));
        }
    } else {
      for (const tr of list) {
        const k = tr.inv / px;
        const level = sb.distance / k;
        outlines.push(...shapeOutlines(tr.shape, level, k, tr.shape.ox * k, tr.shape.oy * k));
      }
    }
    if (!outlines.length) continue;
    const triggers = edgeFxTriggers(o.plan, sb.trigger, sb.every, t, 4, 12);
    const state = starState(sb, triggers, t);
    drawStarBorder({ ctx, outlines, s: sb, state, colors, t, triggers, salt: TARGET_SALT[target] });
  }
  ctx.restore();
}

const unitRgb = (c: string, d: [number, number, number]): [number, number, number] => {
  const v = parseColor(c);
  return v ? [v[0] / 255, v[1] / 255, v[2] / 255] : d;
};

/**
 * Electric's core / glow colours on a screen: both the screen's text colour (Match invert colours: a
 * light glow on the dark screens, the dark colour on the light ones), the own colours as they are, or
 * the own colours inverted on the inverted screens. Light look (dark ink) = the core is darker than the screen.
 */
export function electricColors(el: Pick<ElectricSettings, 'colors' | 'color' | 'glowColor'>, scr: { ink: string; bg: string; inverted: boolean }): { coreHex: string; glowHex: string; light: boolean } {
  const coreHex = edgeFxColor(el.colors, el.color, scr);
  const glowHex = edgeFxColor(el.colors, el.glowColor, scr);
  return { coreHex, glowHex, light: edgeFxIsLight(coreHex, scr.bg) };
}

function drawElectric(o: EdgeFxInput, traced: Map<EdgeFxTarget, Traced[]>, presence: Map<EdgeFxTarget, number>, morphs: Map<EdgeFxTarget, TargetMemory['morph']>, px: number): void {
  const { ctx, el, t, W, H } = o;
  const { coreHex, glowHex, light } = electricColors(el, { ink: o.ink, bg: o.bg, inverted: o.inverted === true });
  const passes: ElectricPass[] = [];
  const fallback: Array<() => void> = [];
  const triggers = edgeFxTriggers(o.plan, el.reactOn, el.every, t, 2.5, 6);
  for (const target of el.targets) {
    const list = traced.get(target);
    if (!list || !list.length) continue;
    const pres = presence.get(target) ?? 1;
    if (pres <= 0) continue;
    const morph = morphs.get(target) ?? null;
    list.forEach((tr, i) => {
      const k = tr.inv / px; // CSS px per field px
      const shape = tr.shape;
      const ox = shape.ox * k;
      const oy = shape.oy * k;
      const unit = ((shape.size * k) / 100) * (el.arcScale / 100);
      const fit = electricFit(el.fitSmall, shape.size * k);
      const elp = fit === 1 ? el : { ...el, thickness: el.thickness * fit, crackle: el.crackle * fit };
      const salt = TARGET_SALT[target] * 97 + i;
      // Distance: how far the strands may wander from the outline (CSS px)
      const { hug, level } = electricHug(el.distance, el.bend, elp.crackle, unit, elp.thickness);
      const st = electricPieceState(el, shape, t, triggers, salt, pres, k, hug);
      // morph source: the old piece overlapping this one most
      let from: MemShape | null = null;
      let mk = 1;
      if (morph && el.morphSec > 0) {
        const b = boxOf(tr);
        let best = 0;
        for (const f of morph.from) {
          const ov = overlap(b, f.box);
          if (ov > best) {
            best = ov;
            from = f;
          }
        }
        mk = Math.min(1, (t - morph.start) / el.morphSec);
      }
      const reach = (unit * el.bend * 16 + elp.crackle * 3) * hug * 2.8 + elp.thickness * 20 + 8 + level + 150 * unit * 0.2;
      const gx0 = (shape.ox + shape.glowOffset) * k;
      const gy0 = (shape.oy + shape.glowOffset) * k;
      const region = {
        x0: Math.min(ox, gx0) - reach,
        y0: Math.min(oy, gy0) - reach,
        x1: Math.max(ox + shape.width * k, gx0 + shape.glowWidth * EDGE_CELL * k) + reach,
        y1: Math.max(oy + shape.height * k, gy0 + shape.glowHeight * EDGE_CELL * k) + reach,
      };
      const pulses: number[] = [];
      for (const p of st.pulses) pulses.push(p.x * k + ox, p.y * k + oy, p.age, 1);
      const arcEnds: number[] = [];
      const arcShape: number[] = [];
      const tau = t * el.speed;
      for (const a of st.arcs) {
        arcEnds.push(ox + a.ax * k, oy + a.ay * k, ox + a.bx * k, oy + a.by * k);
        arcShape.push(a.bow * k, Math.sin(Math.PI * Math.min(1, Math.max(0, (tau - a.born) / a.life))) * pres, a.seed, 0);
      }
      const fk = from ? from.inv / px : 1;
      passes.push({
        to: shape,
        map: [ox, oy, k],
        from: from && mk < 1 ? from.shape : null,
        fromMap: from ? [from.shape.ox * fk, from.shape.oy * fk, fk] : undefined,
        morph: mk,
        unit,
        thickness: elp.thickness,
        crackle: elp.crackle,
        hug,
        level,
        time: tau,
        presence: pres,
        hover: [st.hover.x * k + ox, st.hover.y * k + oy, st.hover.power * Math.max(0, el.cursorIntensity)],
        hoverRadius: Math.max(1, el.cursorRadius),
        pulses,
        pulseBoost: st.boost,
        flash: st.flash,
        arcEnds,
        arcShape,
        region,
      });
      fallback.push(() => drawElectric2d({ ctx, shape, k, dx: ox, dy: oy, s: elp, st, t, unit, presence: pres, light, color: coreHex, glowColor: glowHex, hug, level }));
    });
  }
  if (!passes.length) return;
  const budget = o.exporting ? EXPORT_BUDGET : PREVIEW_BUDGET[el.quality];
  const q = Math.min(1, Math.sqrt(budget / (W * H)));
  const ok = renderElectricGl(ctx, {
    W,
    H,
    px,
    q,
    color: unitRgb(coreHex, [0.93, 0.78, 1]),
    glowColor: unitRgb(glowHex, [0.68, 0.43, 1]),
    intensity: el.intensity,
    glow: el.glow,
    strands: el.strands,
    bend: el.bend,
    flicker: el.flicker,
    fill: el.fill,
    ink: light ? 1 : 0,
    passes,
  });
  if (!ok) {
    ctx.save();
    ctx.setTransform(px, 0, 0, px, 0, 0);
    for (const f of fallback) f();
    ctx.restore();
  }
}

// ---- Fire ----------------------------------------------------------------------------------------------

/** Fire render budget (canvas px) in the editor preview per quality; the export uses EXPORT_BUDGET. */
const FIRE_PREVIEW_BUDGET = { low: 0.3e6, medium: 0.8e6, high: 2e6 } as const;
/** Canvas 2D stand-in: heat cells per frame (all pieces). */
const FIRE_2D_CELLS = 24_000;

function drawFire(o: EdgeFxInput, fire: FireSettings, traced: Map<EdgeFxTarget, Traced[]>, px: number): void {
  const { ctx, t, W, H } = o;
  if (fire.intensity <= 0) return;
  const cols = fireColors(fire, { ink: o.ink, bg: o.bg, inverted: o.inverted === true });
  const time = fire.paused ? 0 : t * fire.speed;
  const passes: FirePass[] = [];
  const embers: ReturnType<typeof fireEmbers> = [];
  const shimmers: Array<() => void> = [];
  for (const target of fire.targets) {
    const list = traced.get(target);
    if (!list) continue;
    list.forEach((tr, i) => {
      const shape = tr.shape;
      const k = tr.inv / px; // CSS px per field px
      const ox = shape.ox * k;
      const oy = shape.oy * k;
      const unit = (shape.size * k) / 100;
      const rise = fireRiseLen(fire.rise, shape.logoHeight * k, shape.size * k);
      const tongue = fireTongue(unit);
      const level = fire.distance / k;
      // the look-back step (field px): the shader's FIRE_STEPS samples over the flame height
      const step = rise / FIRE_STEPS / k;
      const fuel = fireFuel(shape, level, fire.sides, step);
      const lx0 = (shape.ox + shape.pad) * k;
      const ly0 = (shape.oy + shape.pad) * k;
      const lx1 = lx0 + shape.logoWidth * k;
      const ly1 = ly0 + shape.logoHeight * k;
      const side = tongue * 2 + rise * 0.45 * (0.4 + fire.distortion) * 1.2 + fire.distance + 4;
      const seed = (TARGET_SALT[target] * 31 + i * 7) % 97;
      passes.push({
        shape,
        fuel,
        map: [ox, oy, k],
        rise,
        tongue,
        unit,
        seed,
        level: fire.distance,
        region: { x0: lx0 - side, y0: ly0 - rise * 1.15 - fire.distance - 4, x1: lx1 + side, y1: ly1 + 4 + unit * 3 },
      });
      if (fire.shimmer && fire.distortion > 0) {
        // the element's box with a little margin, frame px; nudges up to ~1.3 CSS px on a line of text
        const m = tongue * 0.5;
        const amp = fire.distortion * fire.intensity * (0.8 + unit * 0.4) * px;
        shimmers.push(() => fireShimmer(ctx, { x0: (lx0 - m) * px, y0: (ly0 - m) * px, x1: (lx1 + m) * px, y1: (ly1 + m) * px }, W, H, amp, Math.max(1, px * 1.5), time, tongue * px, seed));
      }
      embers.push(...fireEmbers({ shape, fuel, fuelKey: fireFuelKey(level, fire.sides, step), ox, oy, k, time, rise, tongue, amount: fire.embers, intensity: fire.intensity, distortion: fire.distortion, salt: TARGET_SALT[target] * 97 + i }));
    });
  }
  if (!passes.length) return;
  for (const sh of shimmers) sh();
  const budget = o.exporting ? EXPORT_BUDGET : FIRE_PREVIEW_BUDGET[fire.quality];
  const q = Math.min(1, Math.sqrt(budget / (W * H)));
  const ok = renderFireGl(ctx, {
    W,
    H,
    px,
    q,
    time,
    intensity: fire.intensity,
    distortion: fire.distortion,
    glow: fire.glow,
    add: cols.light ? 0 : 1,
    tip: unitRgb(cols.tip, [0.85, 0.2, 0.06]),
    body: unitRgb(cols.body, [1, 0.48, 0.11]),
    core: unitRgb(cols.core, [1, 0.9, 0.66]),
    passes,
  });
  ctx.save();
  ctx.setTransform(px, 0, 0, px, 0, 0);
  if (!ok) {
    const per = FIRE_2D_CELLS / passes.length;
    for (const p of passes) drawFire2d(ctx, { fuel: p.fuel, w: p.shape.width, h: p.shape.height, ox: p.map[0], oy: p.map[1], k: p.map[2], rise: p.rise, tongue: p.tongue, time, intensity: fire.intensity, distortion: fire.distortion, seed: p.seed, steps: FIRE_STEPS }, p.region, cols, fire.glow, per);
  }
  drawEmbers(ctx, embers, cols, fire.glow);
  ctx.restore();
}

// ---- Electric border + Lightning (2026-12-27) -------------------------------------------------------------

/** Render budgets (canvas px) in the editor preview per quality; the export uses EXPORT_BUDGET. */
const BOLT_PREVIEW_BUDGET = { low: 0.35e6, medium: 0.9e6, high: 2.2e6 } as const;
const LT_OCTAVES = { low: 5, medium: 6, high: 7 } as const;

const grow = (r: Region, m: number): Region => ({ x0: r.x0 - m, y0: r.y0 - m, x1: r.x1 + m, y1: r.y1 + m });
const logoBox = (tr: Traced, px: number): Region => {
  const b = boxOf(tr);
  return { x0: b[0] / px, y0: b[1] / px, x1: b[2] / px, y1: b[3] / px };
};
const introOf = (on: boolean, appearT: number | undefined, t: number, sec: number) => (on && appearT !== undefined && Number.isFinite(appearT) ? Math.min(1, Math.max(0, (t - appearT) / sec)) : 1);

function drawElectricBorder(o: EdgeFxInput, eb: ElectricBorderSettings, traced: Map<EdgeFxTarget, Traced[]>, appear: Map<EdgeFxTarget, number>, px: number): void {
  const { ctx, t, W, H } = o;
  const scr = { ink: o.ink, bg: o.bg, inverted: o.inverted === true };
  const baseHex = edgeFxColor(eb.colors, eb.color, scr);
  const glowHex = eb.glowOwn && eb.colors !== 'match' ? edgeFxColor(eb.colors, eb.glowColor, scr) : baseHex;
  const light = edgeFxIsLight(baseHex, scr.bg);
  const cols = ebColors(unitRgb(baseHex, [0.49, 0.98, 1]), unitRgb(glowHex, [0.49, 0.98, 1]));
  const hex = (c: [number, number, number]) => '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
  const triggers = eb.hotSpot || eb.surges ? edgeFxTriggers(o.plan, eb.trigger, eb.every, t, 2.5, 6) : [];
  const { hug, level } = electricBorderHug(eb.distance, eb.spread, eb.chaos);
  const wander = (eb.spread * 22 + eb.chaos * 4.5) * 1.35 * hug;
  const passes: EbPass[] = [];
  const fallback: Array<() => void> = [];
  for (const target of eb.targets) {
    const list = traced.get(target);
    if (!list || !list.length) continue;
    const reveal = introOf(eb.intro, appear.get(target), t, 0.9);
    const add = (path: EbPath, pass: Omit<EbPass, 'time' | 'arcs' | 'arcEnds' | 'arcShape' | 'hover' | 'pulses' | 'region' | 'power' | 'reveal' | 'hug' | 'hoverRadius'>, area: Region, salt: number, lvl: number) => {
      const st = electricBorderState(eb, path, t, triggers, salt, hug, reveal);
      const arcEnds: number[] = [];
      const arcShape: number[] = [];
      let region = grow(area, wander * 1.3 + eb.thickness * 14 + 8 + lvl + 24);
      for (const a of st.arcs) {
        arcEnds.push(a.ax, a.ay, a.bx, a.by);
        arcShape.push(a.bow, ebArcStrength(a, st.time, 1), a.seed, 0);
        const m = Math.abs(a.bow) + (0.6 + eb.chaos) * 8 * Math.max(0.3, hug) + eb.thickness * 12 + 10;
        region = { x0: Math.min(region.x0, Math.min(a.ax, a.bx) - m), y0: Math.min(region.y0, Math.min(a.ay, a.by) - m), x1: Math.max(region.x1, Math.max(a.ax, a.bx) + m), y1: Math.max(region.y1, Math.max(a.ay, a.by) + m) };
      }
      passes.push({ ...pass, hug, time: st.time, power: 1, reveal, hover: [st.hover.x, st.hover.y, st.hover.power], hoverRadius: eb.cursorRadius, pulses: st.pulses, arcEnds, arcShape, region });
      fallback.push(() => drawElectricBorder2d({ ctx, outlines: path.outlines, s: eb, st, hug, reveal, light, core: hex(cols.core), glow: hex(cols.glow) }));
    };
    if (eb.outline === 'box') {
      const tb = target === 'text' ? o.painters.textBox?.() : null;
      const boxes: Region[] = tb ? [{ x0: tb.x0 / px, y0: tb.y0 / px, x1: tb.x1 / px, y1: tb.y1 / px }] : list.map((tr) => logoBox(tr, px));
      boxes.forEach((r, i) => {
        const b = ebBox((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2, r.x1 - r.x0, r.y1 - r.y0, eb.radius, eb.distance);
        add(boxPath(b), { shape: null, box: b, map: [0, 0, 1], level: 0 }, { x0: b.cx - b.hx, y0: b.cy - b.hy, x1: b.cx + b.hx, y1: b.cy + b.hy }, TARGET_SALT[target] * 97 + i, 0);
      });
    } else {
      list.forEach((tr, i) => {
        const k = tr.inv / px;
        const shape = tr.shape;
        const ox = shape.ox * k;
        const oy = shape.oy * k;
        const outlines = shapeOutlines(shape, level / k, k, ox, oy);
        if (!outlines.length) return;
        const path = shapePath(outlines, arcMapOf(shape), k, ox, oy);
        add(path, { shape, map: [ox, oy, k], level }, logoBox(tr, px), TARGET_SALT[target] * 97 + i, level);
      });
    }
  }
  if (!passes.length) return;
  const budget = o.exporting ? EXPORT_BUDGET : BOLT_PREVIEW_BUDGET[eb.quality];
  const ok = renderElectricBorderGl(ctx, {
    W,
    H,
    px,
    q: Math.min(1, Math.sqrt(budget / (W * H))),
    core: cols.core,
    glowColor: cols.glow,
    intensity: eb.intensity,
    glow: eb.glow,
    thickness: eb.thickness,
    strands: eb.strands,
    chaos: eb.chaos,
    spread: eb.spread,
    flicker: eb.flicker,
    ink: light ? 1 : 0,
    passes,
  });
  if (!ok) {
    ctx.save();
    ctx.setTransform(px, 0, 0, px, 0, 0);
    for (const f of fallback) f();
    ctx.restore();
  }
}

function drawLightning(o: EdgeFxInput, lt: LightningSettings, traced: Map<EdgeFxTarget, Traced[]>, appear: Map<EdgeFxTarget, number>, px: number): void {
  const { ctx, t, W, H } = o;
  if (lt.opacity <= 0) return;
  const scr = { ink: o.ink, bg: o.bg, inverted: o.inverted === true };
  const colorHex = edgeFxColor(lt.colors, lt.color, scr);
  const light = edgeFxIsLight(colorHex, scr.bg);
  const triggers = lt.hotSpot || lt.strikes ? edgeFxTriggers(o.plan, lt.trigger, lt.every, t, 2, 6) : [];
  const passes: LtPass[] = [];
  const fallback: Array<() => void> = [];
  for (const target of lt.targets) {
    const list = traced.get(target);
    if (!list || !list.length) continue;
    const intro = introOf(lt.intro, appear.get(target), t, 0.42);
    list.forEach((tr, i) => {
      const k = tr.inv / px;
      const shape = tr.shape;
      const ox = shape.ox * k;
      const oy = shape.oy * k;
      const { unit, hug, level } = lightningGeom(lt.distance, shape.size * k, lt.scale);
      // the glow / core widths' unit (the source: half the canvas height, ~320 px on a phone): smaller on smaller elements
      const widthUnit = Math.min(240, Math.max(40, shape.size * k * 0.6));
      const outlines = shapeOutlines(shape, level / k, k, ox, oy);
      if (!outlines.length) return;
      const map = arcMapOf(shape);
      const salt = TARGET_SALT[target] * 97 + i;
      const st = lightningState(lt, outlines, map, k, ox, oy, t, triggers, salt);
      const laneK = (lt.distance + 2) / unit;
      const bolts = Math.max(1, Math.min(4, Math.round(lt.bolts)));
      const across = (Math.abs(lt.xOffset) + lt.spread * laneK * (bolts - 1) * 0.5 + hug * 1.3 + 0.35 + (lt.branches > 0 ? 0.95 : 0)) * unit;
      const glowPx = 0.07 * lt.glow * widthUnit * 5 * (lt.hotSpot ? 1.6 : 1);
      const margin = across + glowPx + level + 4;
      let region = grow(logoBox(tr, px), margin);
      const strikes: number[] = [];
      const info: number[] = [];
      const dir: number[] = [];
      for (const s of st.strikes) {
        strikes.push(s.x, s.y, s.front, s.env);
        info.push(s.seed, s.reach, s.hit ? 1 : 0, 0);
        dir.push(s.nx, s.ny, 0, 0);
        const m = unit * 0.9 + glowPx;
        const ex = s.x + s.nx * s.reach * unit;
        const ey = s.y + s.ny * s.reach * unit;
        region = { x0: Math.min(region.x0, Math.min(s.x, ex) - m), y0: Math.min(region.y0, Math.min(s.y, ey) - m), x1: Math.max(region.x1, Math.max(s.x, ex) + m), y1: Math.max(region.y1, Math.max(s.y, ey) + m) };
      }
      passes.push({ shape, map: [ox, oy, k], unit, widthUnit, hug, level, laneK, reach: (margin - level - 2) / unit, pointer: st.pointer, pointerLoop: st.pointerLoop, strikes, strikeInfo: info, strikeDir: dir, flash: st.flash, intro, region });
      fallback.push(() => drawLightning2d({ ctx, outlines, s: lt, st, unit, hug, intro, light, color: colorHex, salt }));
    });
  }
  if (!passes.length) return;
  const budget = o.exporting ? EXPORT_BUDGET : BOLT_PREVIEW_BUDGET[lt.quality];
  const phase = passes.length ? lightningStatePhase(lt, t) : 0;
  const ok = renderLightningGl(ctx, {
    W,
    H,
    px,
    q: Math.min(1, Math.sqrt(budget / (W * H))),
    phase,
    color: unitRgb(colorHex, [0.3, 0.42, 1]),
    intensity: lt.intensity,
    size: lt.size,
    thickness: lt.thickness,
    glow: lt.glow,
    flicker: lt.flicker,
    branches: lt.branches,
    xOffset: lt.xOffset,
    turn: lt.angle / 360,
    spread: lt.spread,
    bolts: lt.bolts,
    light: light ? 1 : 0,
    fade: lt.fade,
    opacity: lt.opacity,
    octaves: o.exporting ? 7 : LT_OCTAVES[lt.quality],
    passes,
  });
  if (!ok) {
    ctx.save();
    ctx.setTransform(px, 0, 0, px, 0, 0);
    for (const f of fallback) f();
    ctx.restore();
  }
}
