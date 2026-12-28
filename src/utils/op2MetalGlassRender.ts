/**
 * ourplaylist v2 Metallic paint + Fluid glass, drawing (2026-12-27).
 *
 * Each picked element (text, watermark, bottom symbol, corner symbols) is painted again, white, into a
 * mask by the style's own drawing code (the renderer passes `painters`, as for Star border / Electric /
 * Fire): first on a coarse whole-frame grid to find where it is, then sharper over its box. The text,
 * the watermark and the bottom symbol are one image each (their pieces' boxes merged); each corner
 * symbol is its own.
 *  - Metallic paint: the mask is the source's image (metallicPaint.ts prepareMetal: relax depth field,
 *    cached), the element's ink is cleared to the screen colour and the source shader paints the metal
 *    over its box (metallicGl.ts; the Canvas 2D stand-in runs the same maths on a coarse grid).
 *  - Fluid glass: a glass body over each element (fluidGlassGl.ts, the source shaders), refracting the
 *    frame drawn so far; "Element shape" makes the element itself glass (its distance field, cached).
 * Every value is a function of the song time (op2MetalGlass.ts), so the preview and the export match.
 */
import { elementRegions, scaledContext, type EdgeFxPainters } from './op2EdgeFxRender';
import { edgeFxColor, edgeFxLuma, edgeFxPx, parseColor, type EdgeFxPlanLike, type EdgeFxTarget } from './op2EdgeFx';
import { glassBodyAt, metalIntro, metalTilt, mgIntroStart, type GlassSettings, type MetalSettings } from './op2MetalGlass';
import { metalPixels2d, prepareMetal, type MetalImage, type MetalUniforms } from './metallicPaint';
import { renderMetalGl, metalQuad, type MetalPass } from './metallicGl';
import { renderGlassGl, type GlassPass } from './fluidGlassGl';
import { drawGlass2d, elementField } from './fluidGlass';
import { newCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';

type Ctx = CanvasRenderingContext2D;

const COARSE_BUDGET = 60_000;
/** The sharp mask over one element's box (px), the same in the preview and the export. */
const MASK_BUDGET = 240_000;
/** Render budgets (canvas px): export, and the editor preview per quality. */
const EXPORT_BUDGET = 4.2e6;
const METAL_PREVIEW = { low: 0.35e6, medium: 0.9e6, high: 2.2e6 } as const;
const GLASS_PREVIEW = { low: 0.25e6, medium: 0.6e6, high: 1.6e6 } as const;
/** Canvas 2D metal stand-in: shader samples per frame (all elements). */
const METAL_2D_SAMPLES = 36_000;

export interface MetalGlassInput {
  ctx: Ctx;
  W: number;
  H: number;
  t: number;
  plan: EdgeFxPlanLike | null;
  metal?: MetalSettings;
  glass?: GlassSettings;
  /** The screen's text / background colours now, and whether it is inverted (colour modes). */
  ink: string;
  bg: string;
  inverted?: boolean;
  painters: EdgeFxPainters;
  exporting?: boolean;
  stateless?: boolean;
}

// ---- masks -------------------------------------------------------------------------------------------------

export interface ElementMask {
  alpha: Uint8Array;
  w: number;
  h: number;
  /** Mask px per frame px, and the box (frame px). */
  ms: number;
  x: number;
  y: number;
  bw: number;
  bh: number;
}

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

function readMask(W: number, H: number, paint: (c: Ctx) => void, budget: number, r: { x0: number; y0: number; x1: number; y1: number } | null): ElementMask | null {
  const fx = r ? r.x0 : 0;
  const fy = r ? r.y0 : 0;
  const rw = r ? r.x1 - r.x0 : W;
  const rh = r ? r.y1 - r.y0 : H;
  if (rw < 1 || rh < 1) return null;
  const ms0 = Math.min(1, Math.sqrt(budget / (rw * rh)));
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
  let any = false;
  for (let i = 0; i < w * h; i++) {
    alpha[i] = data[i * 4 + 3];
    if (alpha[i]) any = true;
  }
  return any ? { alpha, w, h, ms, x: fx, y: fy, bw: rw, bh: rh } : null;
}

/** An element's images: one merged box (text / watermark / symbol) or one per piece group (corners). */
export function elementMasks(W: number, H: number, paint: (c: Ctx) => void, separate: boolean): ElementMask[] {
  const coarse = readMask(W, H, paint, COARSE_BUDGET, null);
  if (!coarse) return [];
  let regions = elementRegions(coarse.alpha, coarse.w, coarse.h, coarse.ms, W, H, 2 / coarse.ms + 2);
  if (!regions.length) return [];
  if (!separate) regions = [regions.reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }))];
  const out: ElementMask[] = [];
  for (const r of regions) {
    const m = readMask(W, H, paint, MASK_BUDGET / regions.length, r);
    if (m) out.push(m);
  }
  return out;
}

/** Clears an element's ink to the screen colour (alpha x 2, so the antialiased rim is cleared too). */
function clearInk(ctx: Ctx, m: ElementMask, bg: string): void {
  const rgb = parseColor(bg) ?? [0, 0, 0];
  const c = newCanvas(m.w, m.h);
  const x = c ? ((c as HTMLCanvasElement).getContext('2d') as CanvasRenderingContext2D | null) : null;
  if (!c || !x) return;
  const img = x.createImageData(m.w, m.h);
  for (let i = 0; i < m.w * m.h; i++) {
    img.data[i * 4] = rgb[0];
    img.data[i * 4 + 1] = rgb[1];
    img.data[i * 4 + 2] = rgb[2];
    img.data[i * 4 + 3] = Math.min(255, m.alpha[i] * 2);
  }
  x.putImageData(img, 0, 0);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(c as CanvasImageSource, 0, 0, m.w, m.h, m.x, m.y, m.bw, m.bh);
  ctx.restore();
}

function maskCanvas(m: ElementMask): ScratchCanvas | null {
  const c = newCanvas(m.w, m.h);
  const x = c ? ((c as HTMLCanvasElement).getContext('2d') as CanvasRenderingContext2D | null) : null;
  if (!c || !x) return null;
  const img = x.createImageData(m.w, m.h);
  for (let i = 0; i < m.w * m.h; i++) {
    img.data[i * 4] = 255;
    img.data[i * 4 + 1] = 255;
    img.data[i * 4 + 2] = 255;
    img.data[i * 4 + 3] = m.alpha[i];
  }
  x.putImageData(img, 0, 0);
  return c;
}

const unitRgb = (c: string, d: [number, number, number]): [number, number, number] => {
  const v = parseColor(c);
  return v ? [v[0] / 255, v[1] / 255, v[2] / 255] : d;
};
const TARGET_SALT: Record<EdgeFxTarget, number> = { text: 1, watermark: 2, symbol: 3, corners: 4 };

// ---- main ----------------------------------------------------------------------------------------------------

export function drawOp2MetalGlass(o: MetalGlassInput): void {
  if (o.metal?.on && o.metal.targets.length) drawMetal(o, o.metal);
  if (o.glass?.on && o.glass.targets.length) drawGlass(o, o.glass);
}

/** The source uniforms for one element (pure: same values in the preview and the export). */
export function metalUniforms(s: MetalSettings, o: Pick<MetalGlassInput, 'plan' | 't' | 'ink' | 'bg' | 'inverted'>, boxCss: { w: number; h: number }, salt: number): MetalUniforms {
  const tintHex = edgeFxColor(s.colors, s.color, { ink: o.ink, bg: o.bg, inverted: o.inverted === true });
  const tint = unitRgb(tintHex, [1, 1, 1]);
  const back = unitRgb(s.backColor, [0, 0, 0]);
  let reveal = 1;
  let extra = 0;
  if (s.intro) {
    const it = metalIntro(o.t - mgIntroStart(o.plan, s.introOn, o.t), s.introSec);
    reveal = it.reveal;
    if (s.introBoost) extra = it.extra;
  }
  const moving = !s.paused && s.speed !== 0;
  const time = moving ? o.t * s.speed + extra : 0;
  const light = s.lightMode === 'on' ? 1 : s.lightMode === 'screen' ? (edgeFxLuma(o.bg) > 0.35 ? 1 : 0) : 0;
  // the source's canvas is at least 2 device px per CSS px, and the image fills `scale` of it
  const res: [number, number] = [(boxCss.w * 2) / Math.max(0.05, s.scale), (boxCss.h * 2) / Math.max(0.05, s.scale)];
  return {
    resolution: res,
    time,
    colorBack: [back[0], back[1], back[2], s.backOpacity / 100],
    colorTint: [tint[0], tint[1], tint[2], s.tintAmount / 100],
    softness: s.softness,
    repetition: s.density,
    shiftRed: s.dispersion,
    shiftBlue: s.dispersion,
    distortion: s.distortion,
    contour: s.edgeBend,
    angle: s.angle,
    tilt: metalTilt(s, o.plan, o.t, salt),
    reveal,
    light,
  };
}

function drawMetal(o: MetalGlassInput, s: MetalSettings): void {
  const { ctx, W, H } = o;
  const px = edgeFxPx(W, H);
  const passes: MetalPass[] = [];
  for (const target of s.targets) {
    const paint = o.painters[target];
    if (!paint) continue;
    elementMasks(W, H, paint, target === 'corners').forEach((m, i) => {
      const img: MetalImage | null = prepareMetal(m);
      if (!img || img.bounds[2] < img.bounds[0]) return;
      clearInk(ctx, m, o.bg);
      passes.push({ img, box: { x: m.x, y: m.y, w: m.bw, h: m.bh }, rotation: s.rotation, uniforms: metalUniforms(s, o, { w: m.bw / px, h: m.bh / px }, TARGET_SALT[target] * 13 + i) });
    });
  }
  if (!passes.length) return;
  const budget = o.exporting ? EXPORT_BUDGET : METAL_PREVIEW[s.quality];
  const q = Math.min(1, Math.sqrt(budget / (W * H)));
  if (renderMetalGl(ctx, W, H, q, passes)) return;
  // Canvas 2D stand-in: the shader maths on a coarse grid per element, drawn smoothed over its (turned) box
  const area = passes.reduce((a, p) => a + p.box.w * p.box.h, 0);
  for (const p of passes) {
    const share = (p.box.w * p.box.h) / Math.max(1, area);
    const n = METAL_2D_SAMPLES * share;
    const k = Math.min(1, Math.sqrt(n / (p.box.w * p.box.h)));
    const gw = Math.max(2, Math.round(p.box.w * k));
    const gh = Math.max(2, Math.round(p.box.h * k));
    const bytes = metalPixels2d(p.img, p.uniforms, gw, gh);
    const c = newCanvas(gw, gh);
    const x = c ? ((c as HTMLCanvasElement).getContext('2d') as CanvasRenderingContext2D | null) : null;
    if (!c || !x) continue;
    const id = x.createImageData(gw, gh);
    // premultiplied -> straight for putImageData
    for (let i = 0; i < gw * gh; i++) {
      const a = bytes[i * 4 + 3];
      id.data[i * 4 + 3] = a;
      if (a > 0) {
        id.data[i * 4] = Math.min(255, (bytes[i * 4] * 255) / a);
        id.data[i * 4 + 1] = Math.min(255, (bytes[i * 4 + 1] * 255) / a);
        id.data[i * 4 + 2] = Math.min(255, (bytes[i * 4 + 2] * 255) / a);
      }
    }
    x.putImageData(id, 0, 0);
    const [tl, tr] = metalQuad(p);
    const ang = Math.atan2(tr[1] - tl[1], tr[0] - tl[0]);
    ctx.save();
    ctx.setTransform(Math.cos(ang), Math.sin(ang), -Math.sin(ang), Math.cos(ang), tl[0], tl[1]);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(c as CanvasImageSource, 0, 0, gw, gh, 0, 0, p.box.w, p.box.h);
    ctx.restore();
  }
}

function drawGlass(o: MetalGlassInput, s: GlassSettings): void {
  const { ctx, W, H, t } = o;
  const px = edgeFxPx(W, H);
  const view: [number, number] = [W / px, H / px];
  const passes: GlassPass[] = [];
  const masks: Array<ElementMask | null> = [];
  const tintHex = edgeFxColor(s.colors, s.color, { ink: o.ink, bg: o.bg, inverted: o.inverted === true });
  const tc = unitRgb(tintHex, [1, 1, 1]);
  for (const target of s.targets) {
    const paint = o.painters[target];
    if (!paint) continue;
    elementMasks(W, H, paint, target === 'corners').forEach((m, i) => {
      const box = { x0: m.x / px, y0: m.y / px, x1: (m.x + m.bw) / px, y1: (m.y + m.bh) / px };
      const seed = ((TARGET_SALT[target] * 37 + i * 11) % 97) / 97;
      const element = s.shape === 'element';
      const field = element ? elementField(m.alpha, m.w, m.h, 1 / (m.ms * px)) : null;
      if (element && !field) return;
      const body = glassBodyAt({ s, plan: o.plan, t, view, box, seed, elementRadius: Math.max(box.x1 - box.x0, box.y1 - box.y0) / 2, stateless: o.stateless });
      passes.push({
        body,
        element: field ? { field, halfW: (box.x1 - box.x0) / 2, halfH: (box.y1 - box.y0) / 2, depth: s.depth, baseUnit: body.baseUnit } : undefined,
      });
      masks.push(element ? m : null);
    });
  }
  if (!passes.length) return;
  // the element shape replaces the element: clear its ink first, so the glass refracts what is behind it
  if (s.shape === 'element' && s.hideElement) for (const m of masks) if (m) clearInk(ctx, m, o.bg);
  const budget = o.exporting ? EXPORT_BUDGET : GLASS_PREVIEW[s.quality];
  const q = Math.min(1, Math.sqrt(budget / (W * H)));
  const ok = renderGlassGl(ctx, {
    W,
    H,
    px,
    q,
    source: ctx.canvas as CanvasImageSource,
    time: t,
    ior: 1 + 0.5 * s.refraction,
    dispersion: s.dispersion,
    reflection: s.reflection,
    frost: s.frost,
    tint: [tc[0], tc[1], tc[2], s.tint * 1.6],
    shadow: s.shadow,
    smoothEdges: s.smoothEdges,
    passes,
  });
  if (ok) return;
  // Canvas 2D stand-in (needs a copy of the frame to refract)
  const copy = newCanvas(W, H);
  const cc = copy ? ((copy as HTMLCanvasElement).getContext('2d') as CanvasRenderingContext2D | null) : null;
  if (!copy || !cc) return;
  cc.drawImage(ctx.canvas as CanvasImageSource, 0, 0);
  passes.forEach((p, i) => {
    const m = masks[i];
    const mc = m ? maskCanvas(m) : null;
    drawGlass2d({
      ctx,
      frame: copy as CanvasImageSource,
      px,
      body: p.body,
      t,
      spin: p.body.spinAngle,
      ior: 1 + 0.5 * s.refraction,
      reflection: s.reflection,
      shadow: s.shadow,
      tint: [tc[0], tc[1], tc[2], s.tint * 1.6],
      elementMask: m && mc ? { canvas: mc as CanvasImageSource, x: m.x, y: m.y, w: m.bw, h: m.bh } : undefined,
    });
  });
}
