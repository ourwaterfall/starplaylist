/**
 * ourplaylist v1 / v2 drawing helpers shared by both renderers: the big-word face (12 bundled fonts
 * or an uploaded one, measured from the real glyphs), the Coolvetica Rg line face (Onest until the
 * device has Coolvetica or the user uploads it, as kenn v1) and the corner decorations.
 * Geometry and timing live in ourplaylistShared.ts (pure, tested).
 */
import { canvasFontReady } from './fonts';
import { kennLineFace, type LineFace } from './kennRenderer';
import type { ScratchCtx } from './scratchCanvas';
import { opApplyPose, opFlipPose } from './opSymbolFlip';
import { OP_BIG_FONT_USER, opBigFontById, opDecoCorners, opDecoNudge, opDecoPlaceFor, opDecoRadius, opDecoSpin, type OpDecoSettings, type OpRect } from './ourplaylistShared';
import { drawOpSymbol } from './opSymbols';
import { sharedFont } from './fontCatalogue';

export type { LineFace };

/** The Coolvetica Rg line face (Onest fallback), re-checked until Coolvetica shows up (e.g. after an upload). */
export function opLineFace(c: ScratchCtx, custom: string): LineFace {
  return kennLineFace(c, custom);
}

export interface BigFace {
  /** CSS font-family list (quoted). */
  stack: string;
  weight: number;
  /** Cap height per em. */
  cap: number;
  /** Squeeze at "Big width 100 %". */
  squeeze: number;
}

const FALLBACK = '"League Gothic", "Oswald", Impact, "Arial Narrow", sans-serif';
const capCache = new Map<string, number>();
const kicked = new Set<string>();

/** Starts loading a face that has not been drawn yet; the preview repaints when it arrives. */
function kick(font: string): void {
  if (kicked.has(font) || typeof document === 'undefined') return;
  kicked.add(font);
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts?.load) return;
  void fonts.load(font).then(
    () => {
      capCache.clear();
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('cadence-art-ready'));
    },
    () => undefined
  );
}

export function measuredCap(c: ScratchCtx, font: string, d: number): number {
  const hit = capCache.get(font);
  if (hit !== undefined) return hit;
  c.save();
  c.font = font;
  const m = c.measureText('H') as TextMetrics;
  c.restore();
  const px = parseFloat(font.replace(/^\d+\s+/, ''));
  const v = m.actualBoundingBoxAscent / px;
  const cap = Number.isFinite(v) && v > 0.4 && v < 1.1 ? v : d;
  if (canvasFontReady(font)) capCache.set(font, cap);
  return cap;
}

/** The big-word face for a saved choice (`fallbackId` when the choice is not a bundled / uploaded face). */
export function opBigFace(c: ScratchCtx, choice: string, fallbackId = 'anton'): BigFace {
  if (choice.startsWith(OP_BIG_FONT_USER)) {
    const fam = choice.slice(OP_BIG_FONT_USER.length).replace(/"/g, '');
    const stack = `"${fam}", ${FALLBACK}`;
    return { stack, weight: 400, cap: measuredCap(c, `400 100px ${stack}`, 0.72), squeeze: 1 };
  }
  // 2026-12-31 any face of the shared list (fontCatalogue.ts) draws from its own catalogue entry
  const sf = sharedFont(choice);
  if (sf) {
    const probe = `${sf.weight} 100px ${sf.stack}`;
    if (!canvasFontReady(probe)) kick(sf.load);
    return { stack: sf.stack, weight: sf.weight, cap: measuredCap(c, probe, sf.capEm), squeeze: sf.squeeze };
  }
  const f = opBigFontById(choice) ?? opBigFontById(fallbackId)!;
  const stack = `"${f.family}", ${FALLBACK}`;
  const probe = `${f.weight} 100px ${stack}`;
  if (!canvasFontReady(probe)) kick(`${f.weight} 96px "${f.family}"`);
  return { stack, weight: f.weight, cap: measuredCap(c, probe, f.capEm), squeeze: f.squeeze };
}

/** Outer radius of a corner decoration at size 100 %, share of the layout unit. */
export const OP_DECO_R = 0.055;

/**
 * Draws the side / corner symbols (any shape of the symbol set). Mirror pair (decoMirror): the
 * left-hand symbol turns right, the right-hand one is its mirror image turning left. `holeColor`
 * (the flat background behind them, v2) lets shapes with cut-outs skip their isolated layer.
 * Corner bleed (v2 default): the centre is the frame corner, the symbol is cropped by the edges and
 * spins around that point. Inset: each symbol sits in its own corner and is shrunk, when needed, to keep clear of `avoid` (the
 * lyric text box) and inside its quarter of the frame (opDecoPlace).
 */
export function drawCornerDecos(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  u: number,
  t: number,
  d: OpDecoSettings,
  color: string,
  switchIndex: number,
  alpha = 1,
  holeColor?: string,
  avoid?: OpRect | null,
  flipTimes?: readonly number[]
): void {
  if (!d.decoOn || alpha <= 0.003) return;
  const r = opDecoRadius(d, W, H, u, OP_DECO_R);
  const corners = opDecoCorners(d.decoMode, d.decoPair, switchIndex);
  ctx.save();
  ctx.globalAlpha = alpha * (d.decoOpacity / 100);
  ctx.globalCompositeOperation = 'source-over';
  const base = (d.decoRotate * Math.PI) / 180;
  for (const corner of corners) {
    const at = opDecoPlaceFor(d, corner, W, H, u, r, avoid);
    if (at.r < 0.5) continue;
    const [nx, ny] = opDecoNudge(corner, d.decoOffsetX, d.decoOffsetY, W, H);
    const { flipX } = opDecoSpin(corner, t, d.decoSpin, d.decoMirror);
    // screen angle with no step flips (the left / right pair's own mirror is flipX)
    const phi0 = (x: number) => (flipX ? -1 : 1) * (opDecoSpin(corner, x, d.decoSpin, d.decoMirror).angle + base);
    // ourplaylist v2 'Mirror symbols on each step': one mirror per reveal step (opSymbolFlip.ts)
    const pose = flipTimes && flipTimes.length ? opFlipPose(flipTimes, t, phi0, d.decoShape, d.decoPoints) : { phi: phi0(t), count: 0 };
    opApplyPose(ctx, at.x + nx, at.y + ny, pose.phi, flipX !== (pose.count % 2 === 1));
    drawOpSymbol(ctx, d.decoShape, at.r, {
      color,
      holeColor,
      weight: d.decoWeight / 100,
      mode: d.decoFill,
      fillOpacity: d.decoFillOpacity / 100,
      glow: d.decoGlow / 100,
      points: d.decoPoints,
    });
  }
  ctx.restore();
}
