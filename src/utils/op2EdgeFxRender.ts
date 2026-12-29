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
import { boxOutline, findPieces, maskHash, shapeOutlines, traceEdgePiece, EDGE_CELL, type EdgePiece, type EdgeShape, type Outline, type OutlineStartRule } from './edgeShape';
import { FIRE_DEFAULTS, edgeFxColor, edgeFxLineStart, edgeFxIsLight, edgeFxPx, electricFit, electricHug, edgeFxTriggers, parseColor, type EdgeFxPlanLike, type EdgeFxTarget, type ElectricSettings, type FireSettings, type StarBorderSettings } from './op2EdgeFx';
import { drawEmbers, drawFire2d, fireColors, fireEmbers, fireFuel, fireFuelKey, fireRiseLen, fireShimmer, fireTongue } from './fireFx';
import { renderFireGl, FIRE_STEPS, type FirePass } from './fireGl';
import { drawStarBorder, starColors, starState } from './starBorderFx';
import { drawElectric2d, electricPieceState } from './electricFx';
import { renderElectricGl, type ElectricPass } from './electricGl';
import { newCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import {
  ELECTRIC_BORDER_DEFAULTS,
  FLUID_GLASS_DEFAULTS,
  LIGHTNING_DEFAULTS,
  METALLIC_DEFAULTS,
  edgeFxLuma,
  edgeFxTriggerCount,
  hash01,
  type ElectricBorderSettings,
  type FluidGlassSettings,
  type LightningSettings,
  type MetallicSettings,
} from './op2EdgeFx';
import { drawElectricBorder, ebState } from './electricBorderFx';
import { drawBolt, lightningFlicker, lightningPhase, strikeEnvelope, LT_LIFE, type LtBolt } from './lightningFx';
import { drawMetallic2d, metallicDepth, renderMetallicGl, type MetalPass } from './metallicFx';
import { drawFluidGlass2d, glassBody, glassMorph, renderFluidGlassGl, type GlassPass } from './fluidGlassFx';
import { fxGlScale } from './op2FxGl';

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
  /** The React Bits effects (2026-12-27): off when missing. */
  electricBorder?: ElectricBorderSettings;
  fluidGlass?: FluidGlassSettings;
  lightning?: LightningSettings;
  metallic?: MetallicSettings;
  /** The live player is falling behind (fast sampling, never in an export): the GPU effects render at the 'low' budget (as Galaxy does). */
  lowBudget?: boolean;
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
function readMask(W: number, H: number, paint: (c: Ctx) => void, budget: number, r: { x0: number; y0: number; x1: number; y1: number } | null = null, msMax = 1, poses?: SymbolPose[]): Mask | null {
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
    const view = scaledContext(sc as Ctx, ms, -fx * ms, -fy * ms);
    paint(poses ? poseProbe(view, ms, -fx * ms, -fy * ms, poses) : view);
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

/**
 * Where a drawn symbol sits and which way its "up" points (frame px / radians), read from the
 * transform the style's drawing code paints it with (opApplyPose), so the Star border can count its
 * laps from a spot fixed on the turning symbol instead of from the screen's top.
 */
export interface SymbolPose {
  x: number;
  y: number;
  /** Screen angle of the symbol's own up direction (atan2, y down). */
  up: number;
}

/** A view of `ctx` that notes the transform of every fill / stroke (one pose per distinct centre). */
export function poseProbe<T extends object>(ctx: T, k: number, tx: number, ty: number, out: SymbolPose[]): T {
  const note = () => {
    const m = (ctx as unknown as Ctx).getTransform?.();
    if (!m) return;
    const x = (m.e - tx) / k;
    const y = (m.f - ty) / k;
    if (out.some((p) => Math.abs(p.x - x) < 0.5 && Math.abs(p.y - y) < 0.5)) return;
    out.push({ x, y, up: Math.atan2(-m.d, -m.c) });
  };
  return new Proxy(ctx, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target);
      if (prop === 'fill' || prop === 'stroke' || prop === 'fillRect' || prop === 'drawImage')
        return (...a: unknown[]) => {
          note();
          return (v as (...x: unknown[]) => unknown).apply(target, a);
        };
      return typeof v === 'function' ? v.bind(target) : v;
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
  });
}

/** An element's sharp masks: coarse find, then each region painted again (budget shared by area). */
function readMasks(W: number, H: number, paint: (c: Ctx) => void, fine: number, poses?: SymbolPose[]): Mask[] {
  const coarse = readMask(W, H, paint, COARSE_BUDGET, null, 1, poses);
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
  const eb = o.electricBorder ?? ELECTRIC_BORDER_DEFAULTS;
  const fg = o.fluidGlass ?? FLUID_GLASS_DEFAULTS;
  const lt = o.lightning ?? LIGHTNING_DEFAULTS;
  const mt = o.metallic ?? METALLIC_DEFAULTS;
  const wanted = new Set<EdgeFxTarget>([
    ...(sb.on ? sb.targets : []),
    ...(el.on ? el.targets : []),
    ...(fire.on ? fire.targets : []),
    ...(eb.on ? eb.targets : []),
    ...(fg.on ? fg.targets : []),
    ...(lt.on ? lt.targets : []),
    ...(mt.on ? mt.targets : []),
  ]);
  if (!wanted.size || W < 4 || H < 4) return;
  const px = edgeFxPx(W, H);
  const mem = memoryFor(`${W}x${H}${o.exporting ? 'e' : ''}`, t, o.stateless === true);
  const traced = new Map<EdgeFxTarget, Traced[]>();
  const poses = new Map<EdgeFxTarget, SymbolPose[]>();
  const msRef = Math.min(1, Math.sqrt(REF_BUDGET / (W * H)));
  for (const target of wanted) {
    const paint = o.painters[target];
    if (!paint) continue;
    const list: Traced[] = [];
    const ps: SymbolPose[] = [];
    if (target === 'symbol' || target === 'corners') poses.set(target, ps);
    for (const mask of readMasks(W, H, paint, FINE_BUDGET, target === 'symbol' || target === 'corners' ? ps : undefined)) {
      // the field must reach out as far as the farthest outline any effect on this target draws at
      const far = Math.max(
        sb.on && sb.targets.includes(target) && sb.outline === 'shape' ? sb.distance : 0,
        eb.on && eb.targets.includes(target) && eb.outline === 'shape' ? eb.distance : 0,
        lt.on && lt.targets.includes(target) ? lt.distance : 0
      );
      const gapMask = far * px * mask.ms;
      const detail = (el.on && el.targets.includes(target)) || (fire.on && fire.targets.includes(target));
      list.push(...traceAll(mask, gapMask + 1, detail, msRef));
    }
    traced.set(target, list);
  }
  // memory: appearance (grow-in) and morph sources
  const presence = new Map<EdgeFxTarget, number>();
  const morphs = new Map<EdgeFxTarget, TargetMemory['morph']>();
  // when each element appeared (the React Bits effects' intros): the text with each new line, the rest when first drawn
  const appear = new Map<EdgeFxTarget, number>();
  const lineStart = edgeFxLineStart(o.plan, t);
  for (const target of wanted) {
    const list = traced.get(target) ?? [];
    const prev = mem?.targets[target];
    const shownSince = prev ? (prev.present || !list.length ? prev.appearT : t) : -Infinity;
    appear.set(target, target === 'text' ? Math.max(lineStart, shownSince) : shownSince);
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

  const glShare = (mt.on ? 1 : 0) + (fg.on ? 1 : 0);
  if (mt.on) drawMetallic(o, mt, traced, appear, px, glShare);
  if (fire.on) drawFire(o, fire, traced, px);
  if (el.on) drawElectric(o, traced, presence, morphs, px);
  if (eb.on) drawElectricBorderFx(o, eb, traced, appear, px, poses);
  if (lt.on) drawLightningFx(o, lt, traced, appear, px);
  if (sb.on) drawStar(o, traced, px, poses);
  if (fg.on) drawGlass(o, fg, traced, appear, px, glShare);
}

function drawStar(o: EdgeFxInput, traced: Map<EdgeFxTarget, Traced[]>, px: number, poses: Map<EdgeFxTarget, SymbolPose[]>): void {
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
      // text / watermark: each outline starts at its top-left (a fixed spot on the letter); a turning
      // symbol's at the point its own "up" points to, so the start turns with it (no jumps from spike to spike)
      const ps = poses.get(target) ?? [];
      for (const tr of list) {
        const k = tr.inv / px;
        const level = sb.distance / k;
        let start: OutlineStartRule = target === 'text' || target === 'watermark' ? 'corner' : 'top';
        if (ps.length) {
          // the pose whose centre is nearest this piece's box centre (field px of this piece)
          const b = boxOf(tr);
          const bx = (b[0] + b[2]) / 2;
          const by = (b[1] + b[3]) / 2;
          let best = ps[0];
          for (const p of ps) if (Math.hypot(p.x - bx, p.y - by) < Math.hypot(best.x - bx, best.y - by)) best = p;
          start = { x: best.x / tr.inv - tr.shape.ox, y: best.y / tr.inv - tr.shape.oy, angle: best.up };
        }
        outlines.push(...shapeOutlines(tr.shape, level, k, tr.shape.ox * k, tr.shape.oy * k, start));
      }
    }
    if (!outlines.length) continue;
    const triggers = edgeFxTriggers(o.plan, sb.trigger, sb.every, t, 4, 12);
    const state = starState(sb, triggers, t);
    drawStarBorder({ ctx, outlines, s: sb, state, colors, t, triggers, salt: TARGET_SALT[target], pace: starPace(o, target, px) });
  }
  ctx.restore();
}

/**
 * The Star border's constant speed on the lyric text (shape outline): `STAR_TEXT_LAPS` letter heights
 * per Lap time, about one lap of a lyric letter (a letter's outline is ~3.2 x its height), counted
 * from the line start. The other elements keep a lap per Lap time of their own outline (a symbol or
 * a watermark keeps its shape, so that is steady already).
 */
const STAR_TEXT_LAPS = 3.2;
function starPace(o: EdgeFxInput, target: EdgeFxTarget, px: number): { v: number; t0: number } | null {
  const sb = o.sb;
  if (target !== 'text' || sb.outline !== 'shape') return null;
  const tb = o.painters.textBox?.();
  if (!tb) return null;
  const h = Math.max(4, (tb.y1 - tb.y0) / px);
  return { v: (STAR_TEXT_LAPS * h) / Math.max(0.3, sb.duration), t0: edgeFxLineStart(o.plan, o.t) };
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
  const budget = o.exporting ? EXPORT_BUDGET : PREVIEW_BUDGET[o.lowBudget ? 'low' : el.quality];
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
  const budget = o.exporting ? EXPORT_BUDGET : FIRE_PREVIEW_BUDGET[o.lowBudget ? 'low' : fire.quality];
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

// ---- React Bits effects (2026-12-27) ----------------------------------------------------------------------

const unit01 = (hex: string, d: [number, number, number]) => unitRgb(hex, d);
const screenOf = (o: EdgeFxInput) => ({ ink: o.ink, bg: o.bg, inverted: o.inverted === true });
/** Outline sample spacing (CSS px) per preview quality; the export draws finest. */
const STEP: Record<'low' | 'medium' | 'high', number> = { low: 3, medium: 1.8, high: 1.2 };
/** The export draws like High (so a High preview is the export, frame for frame). */
const stepFor = (o: EdgeFxInput, q: 'low' | 'medium' | 'high') => (o.exporting ? STEP.high : STEP[o.lowBudget ? 'low' : q]);
/** Element box of a traced piece (CSS px). */
function pieceBox(tr: Traced, px: number) {
  const b = boxOf(tr);
  return { x0: b[0] / px, y0: b[1] / px, x1: b[2] / px, y1: b[3] / px, w: (b[2] - b[0]) / px, h: (b[3] - b[1]) / px };
}
/** The outlines of a piece at `distance` CSS px (text / watermark from their top-left, symbols from their own top). */
function pieceOutlines(tr: Traced, px: number, distance: number, target: EdgeFxTarget): Outline[] {
  const k = tr.inv / px;
  return shapeOutlines(tr.shape, distance / k, k, tr.shape.ox * k, tr.shape.oy * k, target === 'text' || target === 'watermark' ? 'corner' : 'top');
}

/** Electric border: the source's strands along each outline (or round the box), Canvas 2D (electricBorderFx.ts). */
function drawElectricBorderFx(o: EdgeFxInput, eb: ElectricBorderSettings, traced: Map<EdgeFxTarget, Traced[]>, appear: Map<EdgeFxTarget, number>, px: number, _poses: Map<EdgeFxTarget, SymbolPose[]>): void {
  const { ctx, t } = o;
  const scr = screenOf(o);
  const baseHex = edgeFxColor(eb.colors, eb.color, scr);
  const base = unit01(baseHex, [0.49, 0.98, 1]);
  // source: the core is the colour lifted 55 % towards white; the glow the colour (or its own)
  const core: [number, number, number] = [base[0] + (1 - base[0]) * 0.55, base[1] + (1 - base[1]) * 0.55, base[2] + (1 - base[2]) * 0.55];
  const glow = eb.colors !== 'match' && eb.glowOwn ? unit01(edgeFxColor(eb.colors, eb.glowColor, scr), base) : base;
  const ink = edgeFxIsLight(baseHex, o.bg);
  const triggers = eb.bursts ? edgeFxTriggers(o.plan, eb.trigger, eb.every, t, 2.3, 6) : [];
  ctx.save();
  ctx.setTransform(px, 0, 0, px, 0, 0);
  for (const target of eb.targets) {
    const list = traced.get(target);
    if (!list || !list.length) continue;
    const since = t - (appear.get(target) ?? -Infinity);
    const reveal = eb.intro ? Math.min(1, Math.max(0, since / 0.9)) : 1;
    list.forEach((tr, i) => {
      const b = pieceBox(tr, px);
      const fit = Math.min(1, Math.max(0.3, Math.min(b.w, b.h) / 80));
      const outlines =
        eb.outline === 'box'
          ? [boxOutline(b.x0 - eb.distance, b.y0 - eb.distance, b.w + 2 * eb.distance, b.h + 2 * eb.distance, eb.radius)]
          : pieceOutlines(tr, px, eb.distance, target);
      outlines.forEach((outline, j) => {
        const st = ebState(eb, outline.total, t, triggers, TARGET_SALT[target] * 131 + i * 17 + j, fit);
        drawElectricBorder({ ctx, outline, s: eb, st, core, glowColor: glow, ink, fit, reveal, step: stepFor(o, eb.quality), hoverRadius: Math.max(1, eb.cursorRadius) * fit });
      });
    });
  }
  ctx.restore();
}

/** Lightning: bolts pinned to each picked element's outline (lightningFx.ts). */
function drawLightningFx(o: EdgeFxInput, lt: LightningSettings, traced: Map<EdgeFxTarget, Traced[]>, appear: Map<EdgeFxTarget, number>, px: number): void {
  const { ctx, t, W, H } = o;
  const colorHex = edgeFxColor(lt.colors, lt.color, screenOf(o));
  const color = unit01(colorHex, [0.3, 0.42, 1]);
  const ink = edgeFxIsLight(colorHex, o.bg);
  const phase = lightningPhase(lt, t);
  const triggers = lt.bursts ? edgeFxTriggers(o.plan, lt.trigger, lt.every, t, LT_LIFE + 0.1, 4) : [];
  const step = stepFor(o, lt.quality);
  const octaves = o.exporting || (lt.quality === 'high' && !o.lowBudget) ? 8 : 7;
  const cssMin = Math.min(W, H) / px;
  // strikes (Speed-ups & bursts): their flash brightens every bolt (source uFlash)
  let flash = 0;
  for (const tr of triggers) flash += strikeEnvelope(t - tr).flash;
  flash = Math.min(1, flash);
  ctx.save();
  ctx.setTransform(px, 0, 0, px, 0, 0);
  const point = { x: 0, y: 0, nx: 0, ny: -1 };
  for (const target of lt.targets) {
    const list = traced.get(target);
    if (!list || !list.length) continue;
    const intro = Math.min(1, Math.max(0, (t - (appear.get(target) ?? -Infinity)) / 0.42));
    list.forEach((tr, i) => {
      const outlines = pieceOutlines(tr, px, lt.distance, target);
      const total = outlines.reduce((a, x) => a + x.total, 0);
      if (!(total > 4)) return;
      const at = (f: number) => {
        let d = (((f % 1) + 1) % 1) * total;
        for (const ol of outlines) {
          if (d <= ol.total) return ol.pointAt(d, point);
          d -= ol.total;
        }
        return outlines[outlines.length - 1].pointAt(0, point);
      };
      const b = pieceBox(tr, px);
      // bolt length: reach x half the element's long side; the glow keeps a readable width on small elements
      const length = Math.min(cssMin * 0.5, Math.max(16, lt.reach * Math.max(b.w, b.h) * 0.5));
      const unit = length / 2;
      const salt = TARGET_SALT[target] * 97 + i;
      const turn = (lt.angle * Math.PI) / 180;
      const dirOf = (nx: number, ny: number) => {
        const [x, y] = lt.aim === 'up' ? [0, -1] : [nx, ny];
        return [x * Math.cos(turn) - y * Math.sin(turn), x * Math.sin(turn) + y * Math.cos(turn)];
      };
      // the hot spot of the last trigger (source pointer heat, Speed-ups & bursts)
      let hot: { x: number; y: number; power: number } | null = null;
      if (triggers.length) {
        const last = triggers[triggers.length - 1];
        const p = at(hash01(last, salt, 7));
        hot = { x: p.x, y: p.y, power: Math.max(0, 1 - (t - last) / 0.9) * Math.min(2, lt.strength) };
      }
      const bolts: LtBolt[] = [];
      const n = Math.max(1, Math.min(4, Math.round(lt.bolts)));
      for (let j = 0; j < n; j++) {
        const f = hash01(salt, 1) + (j / n) * (0.25 + 0.75 * lt.spread);
        const p = at(f);
        const [dx, dy] = dirOf(p.nx, p.ny);
        const seed = j * 7.13 + 0.37 + salt * 0.01;
        const heat = hot ? hot.power * Math.exp(-((p.x - hot.x) ** 2 + (p.y - hot.y) ** 2) / (unit * unit * 0.36)) : 0;
        bolts.push({ x: p.x, y: p.y, dx, dy, unit, glowUnit: Math.max(unit, cssMin * 0.1), seed, strike: false, strength: lightningFlicker(phase, seed, lt.flicker) * intro * (1 + heat * 1.4) * (1 + flash), front: 0, rangeTop: 1.7, heat });
      }
      for (const tg of triggers) {
        const e = strikeEnvelope(t - tg);
        if (e.env <= 0.001) continue;
        const p = at(hash01(tg, salt, 3));
        const [dx, dy] = dirOf(p.nx, p.ny);
        bolts.push({ x: p.x, y: p.y, dx, dy, unit, glowUnit: Math.max(unit, cssMin * 0.1), seed: hash01(tg, salt, 5) * 100, strike: true, strength: e.env, front: 2 * (1 - e.progress ** 1.6), rangeTop: 1.8, heat: 0 });
      }
      for (const bolt of bolts) drawBolt(ctx, bolt, lt, phase, color, ink, step, octaves);
    });
  }
  ctx.restore();
}

/** Metallic paint: each picked element's shape as the mask of the source shader (metallicFx.ts). */
function drawMetallic(o: EdgeFxInput, mt: MetallicSettings, traced: Map<EdgeFxTarget, Traced[]>, appear: Map<EdgeFxTarget, number>, px: number, share: number): void {
  const { ctx, t, W, H } = o;
  if (mt.amount <= 0) return;
  const tint = unit01(edgeFxColor(mt.colors, mt.color, screenOf(o)), [1, 1, 1]);
  const light = mt.light === 'on' ? 1 : mt.light === 'off' ? 0 : edgeFxLuma(o.bg) > 0.35 ? 1 : 0;
  // the source's mouse tilt, as a swing towards a hashed direction on each trigger (Speed-ups & bursts)
  let tx = 0;
  let ty = 0;
  if (mt.bursts && mt.tilt > 0) {
    const omega = Math.sqrt(60);
    const zeta = 14 / (2 * omega);
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    const rise = (tau: number) => (tau <= 0 ? 0 : 1 - Math.exp(-zeta * omega * tau) * (Math.cos(wd * tau) + (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(wd * tau)));
    for (const tr of edgeFxTriggers(o.plan, mt.trigger, mt.every, t, 2.5, 4)) {
      const amt = (rise(t - tr) - rise(t - tr - 0.6)) * mt.tilt;
      tx += (hash01(tr, 1) * 2 - 1) * amt;
      ty += (hash01(tr, 2) * 2 - 1) * amt;
    }
  }
  const passes: MetalPass[] = [];
  for (const target of mt.targets) {
    const list = traced.get(target);
    if (!list) continue;
    const since = t - (appear.get(target) ?? -Infinity);
    const prog = mt.intro ? Math.min(1, Math.max(0, since / 1.6)) : 1;
    const reveal = 1 - (1 - prog) ** 3;
    for (const tr of list) {
      const shape = tr.shape;
      const k = tr.inv / px;
      // the metal covers the element's anti-aliased edge: its mask grown by ~0.7 frame px
      const depth = metallicDepth(shape, 0.7 / Math.max(1e-3, tr.inv));
      passes.push({ shape, depth, map: [shape.ox * k, shape.oy * k, k], reveal, region: { x0: shape.ox * k, y0: shape.oy * k, x1: (shape.ox + shape.width) * k, y1: (shape.oy + shape.height) * k } });
    }
  }
  if (!passes.length) return;
  const frame = {
    W,
    H,
    px,
    q: fxGlScale(W, H, mt.quality, o.exporting === true, o.lowBudget === true, share),
    time: mt.paused ? 0 : t * mt.speed,
    tint,
    softness: mt.softness,
    density: mt.density,
    dispersion: mt.dispersion,
    distortion: mt.distortion,
    edgeBend: mt.edgeBend,
    angle: mt.angle,
    tilt: [tx, ty] as [number, number],
    light,
    amount: mt.amount,
    scale: mt.scale,
    rotation: mt.rotation,
    passes,
  };
  if (renderMetallicGl(ctx, frame)) return;
  ctx.save();
  ctx.setTransform(px, 0, 0, px, 0, 0);
  for (const p of passes) drawMetallic2d(ctx, p, frame, (w, h) => newCanvas(w, h) as HTMLCanvasElement | OffscreenCanvas | null);
  ctx.restore();
}

/** Fluid glass: the source's glass body on (or in the shape of) each picked element (fluidGlassFx.ts). */
function drawGlass(o: EdgeFxInput, fg: FluidGlassSettings, traced: Map<EdgeFxTarget, Traced[]>, appear: Map<EdgeFxTarget, number>, px: number, share: number): void {
  const { ctx, t, W, H } = o;
  const tint = unit01(edgeFxColor(fg.colors, fg.color, screenOf(o)), [1, 1, 1]);
  const count = fg.bursts ? edgeFxTriggerCount(o.plan, fg.trigger, fg.every, t) : 0;
  const lastList = fg.bursts ? edgeFxTriggers(o.plan, fg.trigger, fg.every, t, 4, 1) : [];
  const morph = glassMorph(fg, count, lastList.length ? lastList[0] : -Infinity, t);
  const view = { w: W / px, h: H / px };
  const passes: GlassPass[] = [];
  for (const target of fg.targets) {
    const list = traced.get(target);
    if (!list) continue;
    const ap = appear.get(target) ?? -Infinity;
    for (const tr of list) {
      const k = tr.inv / px;
      passes.push(glassBody(fg, tr.shape, [tr.shape.ox * k, tr.shape.oy * k, k], t, ap, morph, view));
    }
  }
  if (!passes.length) return;
  const ok = renderFluidGlassGl(ctx, { W, H, px, q: fxGlScale(W, H, fg.quality, o.exporting === true, o.lowBudget === true, share), time: t, s: fg, tint, supersample: o.exporting === true, passes });
  if (ok) return;
  ctx.save();
  ctx.setTransform(px, 0, 0, px, 0, 0);
  for (const p of passes) drawFluidGlass2d(ctx, p, fg, tint, view, px, (w, h) => newCanvas(w, h) as HTMLCanvasElement | OffscreenCanvas | null);
  ctx.restore();
}
