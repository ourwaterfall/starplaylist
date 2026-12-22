/**
 * ourplaylist v1 / v2 drawing helpers shared by both renderers: the big-word face (12 bundled fonts
 * or an uploaded one, measured from the real glyphs), the Coolvetica Rg line face (Onest until the
 * device has Coolvetica or the user uploads it, as kenn v1) and the corner decorations.
 * Geometry and timing live in ourplaylistShared.ts (pure, tested).
 */
import { canvasFontReady } from './fonts';
import { kennLineFace, type LineFace } from './kennRenderer';
import type { ScratchCtx } from './scratchCanvas';
import { OP_BIG_FONT_USER, opBigFontById, opDecoCentre, opDecoCorners, opDecoPolygon, type OpDecoSettings } from './ourplaylistShared';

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

function measuredCap(c: ScratchCtx, font: string, d: number): number {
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
  const f = opBigFontById(choice) ?? opBigFontById(fallbackId)!;
  const stack = `"${f.family}", ${FALLBACK}`;
  const probe = `${f.weight} 100px ${stack}`;
  if (!canvasFontReady(probe)) kick(`${f.weight} 96px "${f.family}"`);
  return { stack, weight: f.weight, cap: measuredCap(c, probe, f.capEm), squeeze: f.squeeze };
}

/** Outer radius of a corner decoration at size 100 %, share of the layout unit. */
export const OP_DECO_R = 0.055;

/** Draws the corner decorations (filled shapes, or stroked ring / cross / asterisk). */
export function drawCornerDecos(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  u: number,
  t: number,
  d: OpDecoSettings,
  color: string,
  switchIndex: number,
  alpha = 1
): void {
  if (!d.decoOn || alpha <= 0.003) return;
  const r = OP_DECO_R * u * (d.decoSize / 100);
  const corners = opDecoCorners(d.decoMode, d.decoPair, switchIndex);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const corner of corners) {
    const [cx, cy] = opDecoCentre(corner, W, H, u, d.decoInset);
    // the two diagonals spin opposite ways (mirror look)
    const dir = corner === 'tl' || corner === 'br' ? 1 : -1;
    const angle = ((t * d.decoSpin * Math.PI) / 180) * dir;
    ctx.setTransform(1, 0, 0, 1, cx, cy);
    const poly = opDecoPolygon(d.decoShape, r, angle);
    if (poly) {
      ctx.beginPath();
      poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fill();
      continue;
    }
    ctx.lineWidth = Math.max(1, r * 0.2);
    ctx.beginPath();
    if (d.decoShape === 'ring') ctx.arc(0, 0, r * 0.8, 0, Math.PI * 2);
    else {
      const arms = d.decoShape === 'asterisk' ? 3 : 2;
      for (let i = 0; i < arms; i++) {
        const a = angle + (i * Math.PI) / arms;
        ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        ctx.lineTo(-Math.cos(a) * r, -Math.sin(a) * r);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}
