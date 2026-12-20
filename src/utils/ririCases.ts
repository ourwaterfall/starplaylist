/**
 * riri v1 "CD case designs": ten fully drawn cases / frames, each with its own printed disc, static
 * holographic light and decorations (chrome, acrylic, stickers, tape, handwriting, ribbons, charms,
 * LEDs, shrink wrap). Every pixel is procedural (no bitmaps), drawn ONCE per design / accent / photo /
 * pixel scale into cached canvases at >= 2x the output scale:
 *
 *   back   the case / chassis / tray behind the disc            (static)
 *   disc   the printed disc, unrotated                           (turned every frame)
 *   sheen  rainbow + specular light over the disc               (screened, turned only slightly)
 *   front  lid plastic, frames, stickers, LEDs over the disc    (static)
 *
 * so a frame only composites four bitmaps. Geometry is the 1920x1080 design space of ririStyle.ts with
 * the disc at (1333, 537), r 292, shared by every design; each design's outer extent is declared in
 * RIRI_CASE_DESIGNS (ririStyle.ts), which the lyric layout keeps clear of.
 */
import type { RiriCaseDesign } from '../types/studio';
import { RIRI_DISC, ririCaseDesign, type Box } from './ririStyle';
import { bakeBloom, smallBlur, taperStroke, curl } from './ririDraw';
import {
  BLACK,
  DISC_R,
  MONO,
  NARROW,
  SANS,
  SERIF,
  TAU,
  WHITE,
  arcText,
  bakeGrain,
  barcode,
  bevelStroke,
  boltHead,
  brushedStreaks,
  chamferPath,
  chromeGradient,
  chromeStar,
  circle,
  drawDisc,
  drawSheen,
  fbm,
  glitter,
  glowDot,
  gunmetalGradient,
  hexRgb,
  jewelBack,
  jewelFront,
  makeCanvas,
  microCopy,
  mix,
  paintPixels,
  rgba,
  rng,
  roundRectPath,
  scribble,
  shrinkWrap,
  spacedText,
  sparkle,
  specIcon,
  stickerShape,
  tapeStrip,
  type AnyCanvas,
  type Ctx,
  type DiscOpts,
  type JewelOpts,
  type RGB,
  type SheenOpts,
} from './ririCaseKit';

const CX = RIRI_DISC.cx;
const CY = RIRI_DISC.cy;
const R = RIRI_DISC.r;
const DISC = { cx: CX, cy: CY, r: R };

type Pt = [number, number];
const polar = (r: number, a: number): Pt => [Math.cos(a) * r, Math.sin(a) * r];

/** What a design draws with. */
interface Paint {
  accent: RGB;
  /** Accent lightened toward white (print on dark, LED cores). */
  light: RGB;
  /** Accent darkened (shadows, panel tints). */
  dark: RGB;
}

interface Design {
  back: (ctx: Ctx, p: Paint) => void;
  front: (ctx: Ctx, p: Paint) => void;
  /** Disc face (disc-local coords, already clipped to the print annulus). */
  face: (ctx: Ctx, p: Paint) => void;
  /** Optional per-pixel face (disc-local design coords), painted under `face`. */
  facePixels?: (p: Paint) => (x: number, y: number, out: Float32Array) => void;
  /** Hub details drawn over the finished disc (turn with it). */
  hub?: (ctx: Ctx, p: Paint) => void;
  disc: Partial<Omit<DiscOpts, 'face' | 'R'>>;
  sheen: (p: Paint) => Omit<SheenOpts, 'R'>;
  /** Baked bloom on the front layer: [luma threshold, alpha, blur factor]. */
  bloom?: Array<[number, number, number]>;
  backBloom?: Array<[number, number, number]>;
  grain?: number;
}

// ---- Shared pieces ----------------------------------------------------------------------------

const SQUARE: Omit<JewelOpts, 'interior' | 'edge' | 'spine'> = { x: 1008, y: 212, w: 650, h: 650, radius: 8 };
const JEWEL: Omit<JewelOpts, 'interior' | 'edge' | 'spine'> = { x: 996, y: 238, w: 650, h: 600, radius: 6 };

/** Black moulded hub boss with four holes (seen through the disc's centre hole; static). */
function fourHoleHub(ctx: Ctx, tint: RGB = [230, 234, 240]) {
  circle(ctx, CX, CY, 50);
  const gr = ctx.createRadialGradient(CX - 12, CY - 14, 4, CX, CY, 50);
  gr.addColorStop(0, '#2a2b2e');
  gr.addColorStop(1, '#050505');
  ctx.fillStyle = gr;
  ctx.fill();
  ctx.strokeStyle = rgba(tint, 0.7);
  ctx.lineWidth = 1.4;
  circle(ctx, CX, CY, 50);
  ctx.stroke();
  ctx.strokeStyle = rgba(tint, 0.35);
  circle(ctx, CX, CY, 20);
  ctx.stroke();
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const [x, y] = polar(27, a);
    circle(ctx, CX + x, CY + y, 5.5);
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.strokeStyle = rgba(tint, 0.55);
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  circle(ctx, CX, CY, 11);
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.strokeStyle = rgba(tint, 0.8);
  ctx.stroke();
}

/** Outlined "techno" lettering: a bright outline with a dark core. */
function outlineText(ctx: Ctx, text: string, x: number, y: number, font: string, color: string, lw: number, align: CanvasTextAlign = 'center') {
  ctx.save();
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'miter';
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.strokeText(text, x, y);
  ctx.strokeStyle = 'rgba(0,0,0,0.92)';
  ctx.lineWidth = lw * 0.36;
  ctx.strokeText(text, x, y);
  ctx.restore();
}

/** Symmetric tribal "wings" mark (chrome), centred at 0, 0, about `s` px wide on each side. */
function tribalMark(ctx: Ctx, s: number, fill: string | CanvasGradient) {
  ctx.save();
  ctx.fillStyle = fill;
  const k = s / 230;
  for (const side of [-1, 1]) {
    const S = (x: number, y: number): Pt => [side * x * k, y * k];
    taperStroke(ctx, [[S(26, -6), S(80, -40), S(160, -96), S(236, -70)]], 18 * k, 22 * k, 1, 30);
    taperStroke(ctx, [[S(40, 6), S(110, 0), S(170, 30), S(214, 74)]], 14 * k, 14 * k, 1, 30);
    taperStroke(ctx, [[S(30, 14), S(60, 50), S(90, 90), S(98, 150)]], 12 * k, 10 * k, 1, 30);
    taperStroke(ctx, [[S(16, -24), S(24, -60), S(40, -96), S(70, -128)]], 10 * k, 9 * k, 1, 24);
    taperStroke(ctx, [[S(90, -44), S(120, -60), S(150, -58), S(178, -36)]], 7 * k, 6 * k, 1, 20);
    taperStroke(ctx, [[S(120, 14), S(140, 30), S(150, 50), S(150, 80)]], 7 * k, 6 * k, 1, 20);
  }
  taperStroke(ctx, [[[0, -40 * k], [0, -70 * k], [0, -110 * k], [0, -150 * k]]], 14 * k, 10 * k, 1, 20);
  taperStroke(ctx, [[[0, 20 * k], [0, 70 * k], [0, 120 * k], [0, 176 * k]]], 16 * k, 12 * k, 1, 20);
  ctx.beginPath();
  ctx.ellipse(0, 0, 42 * k, 30 * k, 0, 0, TAU);
  ctx.fill();
  ctx.restore();
}

/**
 * One arm of a gothic "cross fleury" along +x, as a union of sub-paths (all wound clockwise so the
 * nonzero fill merges them): a tapered stem, a trefoil of three lobes and a spear tip; `small` arms
 * are a slim spear with a crossbar.
 */
function crossArmPath(ctx: Ctx, r0: number, r1: number, w: number, small: boolean) {
  const L = r1 - r0;
  const X = (u: number) => r0 + u * L;
  if (small) {
    ctx.moveTo(X(0), -w * 0.45);
    ctx.lineTo(X(0.55), -w * 0.6);
    ctx.lineTo(X(1), 0);
    ctx.lineTo(X(0.55), w * 0.6);
    ctx.lineTo(X(0), w * 0.45);
    ctx.closePath();
    return;
  }
  // stem
  ctx.moveTo(X(0), -w * 0.62);
  ctx.lineTo(X(0.62), -w * 0.34);
  ctx.lineTo(X(0.62), w * 0.34);
  ctx.lineTo(X(0), w * 0.62);
  ctx.closePath();
  // trefoil
  const lobe = (u: number, v: number, rr: number) => {
    ctx.moveTo(X(u) + rr, v * w);
    ctx.arc(X(u), v * w, rr, 0, TAU);
    ctx.closePath();
  };
  lobe(0.74, 0, w * 0.5);
  lobe(0.62, -0.62, w * 0.42);
  lobe(0.62, 0.62, w * 0.42);
  // spear tip
  ctx.moveTo(X(0.8), -w * 0.3);
  ctx.lineTo(X(1), 0);
  ctx.lineTo(X(0.8), w * 0.3);
  ctx.closePath();
}

/** Stone texture pattern (grey fbm + speckle), 2 px per design px. */
let stonePatternCanvas: AnyCanvas | null = null;
function stonePattern(ctx: Ctx, tint: RGB): CanvasPattern | null {
  if (!stonePatternCanvas) {
    const c = makeCanvas(512, 512);
    if (!c) return null;
    paintPixels(c, 1, 0, 0, (x, y, out) => {
      const n = fbm(x * 0.03, y * 0.03, 5, 41);
      const m = fbm(x * 0.2, y * 0.2, 2, 43);
      const v = 70 + 150 * n + 40 * (m - 0.5);
      out[0] = v;
      out[1] = v;
      out[2] = v;
      out[3] = 255;
    });
    const cx = c.getContext('2d') as Ctx;
    const r = rng(77);
    for (let i = 0; i < 2600; i++) {
      cx.fillStyle = r() < 0.5 ? `rgba(0,0,0,${(r() * 0.5).toFixed(3)})` : `rgba(255,255,255,${(r() * 0.35).toFixed(3)})`;
      cx.fillRect(r() * 512, r() * 512, 1 + r() * 1.5, 1 + r() * 1.5);
    }
    stonePatternCanvas = c;
  }
  const pat = ctx.createPattern(stonePatternCanvas, 'repeat');
  if (pat && typeof DOMMatrix !== 'undefined') pat.setTransform(new DOMMatrix().scale(0.5));
  void tint;
  return pat;
}

/** Sakura blossom (5 petals) at x, y. */
function blossom(ctx: Ctx, x: number, y: number, r: number, rot: number, p: Paint, open = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  for (let i = 0; i < 5; i++) {
    ctx.save();
    ctx.rotate((i / 5) * TAU);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-r * 0.55 * open, -r * 0.25, -r * 0.62 * open, -r * 0.92, -r * 0.16, -r);
    ctx.lineTo(0, -r * 0.86);
    ctx.lineTo(r * 0.16, -r);
    ctx.bezierCurveTo(r * 0.62 * open, -r * 0.92, r * 0.55 * open, -r * 0.25, 0, 0);
    const gr = ctx.createRadialGradient(0, -r * 0.15, 0, 0, -r * 0.5, r);
    gr.addColorStop(0, 'rgba(255,250,248,1)');
    gr.addColorStop(0.45, rgba(mix(p.accent, WHITE, 0.55)));
    gr.addColorStop(1, rgba(mix(p.accent, BLACK, 0.05)));
    ctx.fillStyle = gr;
    ctx.fill();
    ctx.strokeStyle = rgba(mix(p.accent, BLACK, 0.45), 0.7);
    ctx.lineWidth = 0.8;
    ctx.stroke();
    // petal veins
    ctx.strokeStyle = rgba(mix(p.accent, BLACK, 0.3), 0.35);
    ctx.lineWidth = 0.5;
    for (const vx of [-0.18, 0, 0.18]) {
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.12);
      ctx.quadraticCurveTo(vx * r * 0.6, -r * 0.5, vx * r, -r * 0.82);
      ctx.stroke();
    }
    ctx.restore();
  }
  // stamens
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU + 0.2;
    const l = r * (0.32 + (i % 3) * 0.06);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * l, Math.sin(a) * l);
    ctx.strokeStyle = 'rgba(150,40,70,0.8)';
    ctx.lineWidth = 0.7;
    ctx.stroke();
    circle(ctx, Math.cos(a) * l, Math.sin(a) * l, 1.4);
    ctx.fillStyle = 'rgba(240,200,90,0.95)';
    ctx.fill();
  }
  circle(ctx, 0, 0, r * 0.09);
  ctx.fillStyle = 'rgba(190,60,90,0.9)';
  ctx.fill();
  ctx.restore();
}

function petal(ctx: Ctx, x: number, y: number, s: number, rot: number, p: Paint) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.bezierCurveTo(s * 0.7, -s * 0.6, s * 0.6, s * 0.6, 0, s);
  ctx.bezierCurveTo(-s * 0.5, s * 0.5, -s * 0.7, -s * 0.5, 0, -s);
  const gr = ctx.createLinearGradient(0, -s, 0, s);
  gr.addColorStop(0, rgba(mix(p.accent, WHITE, 0.6)));
  gr.addColorStop(1, rgba(p.accent));
  ctx.fillStyle = gr;
  ctx.fill();
  ctx.strokeStyle = rgba(mix(p.accent, BLACK, 0.4), 0.6);
  ctx.lineWidth = 0.6;
  ctx.stroke();
  ctx.restore();
}

/** Satin ribbon band across a corner with a bow. */
function ribbonBow(ctx: Ctx, p: Paint, x0: number, y0: number, x1: number, y1: number, bx: number, by: number) {
  const satin = (ax: number, ay: number, bx2: number, by2: number) => {
    const gr = ctx.createLinearGradient(ax, ay, bx2, by2);
    gr.addColorStop(0, rgba(mix(p.accent, BLACK, 0.35)));
    gr.addColorStop(0.3, rgba(mix(p.accent, WHITE, 0.45)));
    gr.addColorStop(0.5, rgba(p.accent));
    gr.addColorStop(0.75, rgba(mix(p.accent, WHITE, 0.25)));
    gr.addColorStop(1, rgba(mix(p.accent, BLACK, 0.4)));
    return gr;
  };
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  // band
  const a = Math.atan2(y1 - y0, x1 - x0);
  const n: Pt = [-Math.sin(a) * 17, Math.cos(a) * 17];
  ctx.beginPath();
  ctx.moveTo(x0 + n[0], y0 + n[1]);
  ctx.lineTo(x1 + n[0], y1 + n[1]);
  ctx.lineTo(x1 - n[0], y1 - n[1]);
  ctx.lineTo(x0 - n[0], y0 - n[1]);
  ctx.closePath();
  ctx.fillStyle = satin(x0 + n[0], y0 + n[1], x0 - n[0], y0 - n[1]);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  // bow loops
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.bezierCurveTo(bx + side * 30, by - 70, bx + side * 95, by - 52, bx + side * 72, by - 6);
    ctx.bezierCurveTo(bx + side * 62, by + 14, bx + side * 26, by + 8, bx, by);
    ctx.fillStyle = satin(bx, by - 60, bx + side * 80, by + 10);
    ctx.fill();
    ctx.strokeStyle = rgba(mix(p.accent, BLACK, 0.5), 0.5);
    ctx.lineWidth = 1;
    ctx.stroke();
    // inner fold shadow
    ctx.beginPath();
    ctx.moveTo(bx + side * 8, by - 4);
    ctx.quadraticCurveTo(bx + side * 44, by - 40, bx + side * 64, by - 10);
    ctx.strokeStyle = rgba(mix(p.accent, BLACK, 0.55), 0.55);
    ctx.lineWidth = 2;
    ctx.stroke();
    // tails
    ctx.beginPath();
    ctx.moveTo(bx + side * 4, by + 6);
    ctx.lineTo(bx + side * 40, by + 92);
    ctx.lineTo(bx + side * 30, by + 80);
    ctx.lineTo(bx + side * 20, by + 98);
    ctx.lineTo(bx - side * 6, by + 10);
    ctx.closePath();
    ctx.fillStyle = satin(bx, by, bx + side * 40, by + 90);
    ctx.fill();
  }
  // knot
  roundRectPath(ctx, bx - 13, by - 12, 26, 24, 8);
  ctx.fillStyle = satin(bx - 13, by - 12, bx + 13, by + 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.stroke();
  ctx.restore();
}

// ---- The designs ------------------------------------------------------------------------------

const DESIGNS: Record<RiriCaseDesign, Design> = {
  // 1) machined gunmetal chassis (Enigma reference): panels, cut-outs, bolts, amber LED vent
  'chrome-mech': {
    back(ctx, p) {
      const X = 976;
      const Y = 214;
      const W = 726;
      const H = 648;
      const outline = () => chamferPath(ctx, X, Y, W, H, 30);
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.8)';
      ctx.shadowBlur = 30;
      outline();
      ctx.fillStyle = gunmetalGradient(ctx, X, Y, X + W, Y + H);
      ctx.fill();
      ctx.restore();
      ctx.save();
      outline();
      ctx.clip();
      brushedStreaks(ctx, { x: X, y: Y, w: W, h: H }, 11, 0.02, 0.22);
      // structural cut-outs in the corners (triangles + trapezoids), dark with bevels
      const hole = (pts: Pt[]) => {
        const path = () => {
          ctx.beginPath();
          pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          ctx.closePath();
        };
        path();
        ctx.fillStyle = '#07080a';
        ctx.fill();
        bevelStroke(ctx, path, 2.4, 'rgba(0,0,0,0.85)', 'rgba(255,255,255,0.7)');
      };
      for (const [sx, sy] of [
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ]) {
        const ox = sx > 0 ? X : X + W;
        const oy = sy > 0 ? Y : Y + H;
        const P = (dx: number, dy: number): Pt => [ox + sx * dx, oy + sy * dy];
        hole([P(48, 22), P(150, 22), P(48, 124)]);
        hole([P(22, 160), P(50, 140), P(50, 250), P(22, 270)]);
        hole([P(176, 22), P(240, 22), P(212, 48), P(176, 48)]);
        // panel seams
        ctx.beginPath();
        ctx.moveTo(...P(0, 300));
        ctx.lineTo(...P(62, 300));
        ctx.lineTo(...P(62, 136));
        ctx.lineTo(...P(160, 62));
        ctx.lineTo(...P(300, 62));
        ctx.lineTo(...P(300, 0));
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 1;
        ctx.translate(-0.8, -0.8);
        ctx.stroke();
        ctx.translate(0.8, 0.8);
      }
      // top / bottom rails with X marks and crosshairs
      for (const ry of [Y + 6, Y + H - 34]) {
        roundRectPath(ctx, 1260, ry, 146, 28, 4);
        ctx.fillStyle = '#121418';
        ctx.fill();
        bevelStroke(ctx, () => roundRectPath(ctx, 1260, ry, 146, 28, 4), 1.6, 'rgba(0,0,0,0.8)', 'rgba(255,255,255,0.6)');
        for (const px of [1284, 1300]) {
          roundRectPath(ctx, px, ry + 8, 8, 12, 2);
          ctx.fillStyle = '#9aa1a9';
          ctx.fill();
        }
        ctx.strokeStyle = 'rgba(230,234,240,0.9)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(1370, ry + 7);
        ctx.lineTo(1384, ry + 21);
        ctx.moveTo(1384, ry + 7);
        ctx.lineTo(1370, ry + 21);
        ctx.stroke();
      }
      specIcon(ctx, 'cross', X + 40, Y + H / 2 - 120, 26, 'rgba(235,238,242,0.9)');
      specIcon(ctx, 'cross', X + 40, Y + H / 2 + 120, 26, 'rgba(235,238,242,0.9)');
      // right column: vent housing for the LED grille
      roundRectPath(ctx, X + W - 70, Y + H / 2 - 110, 54, 220, 8);
      ctx.fillStyle = '#0b0c0f';
      ctx.fill();
      bevelStroke(ctx, () => roundRectPath(ctx, X + W - 70, Y + H / 2 - 110, 54, 220, 8), 2.4, 'rgba(0,0,0,0.85)', 'rgba(255,255,255,0.65)');
      // left column: handle slots
      for (const hy of [Y + H / 2 - 40, Y + H / 2 + 14]) {
        roundRectPath(ctx, X + 16, hy, 22, 26, 4);
        ctx.fillStyle = '#0c0d10';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();
      // outer bevel
      bevelStroke(ctx, outline, 3, 'rgba(255,255,255,0.85)', 'rgba(0,0,0,0.9)');
      // disc well
      circle(ctx, CX, CY, R + 20);
      const wg = ctx.createRadialGradient(CX, CY, R - 40, CX, CY, R + 20);
      wg.addColorStop(0, '#050506');
      wg.addColorStop(1, '#1b1d21');
      ctx.fillStyle = wg;
      ctx.fill();
      // corner bolts
      for (const [bx, by] of [
        [X + 30, Y + 70],
        [X + W - 30, Y + 70],
        [X + 30, Y + H - 70],
        [X + W - 30, Y + H - 70],
      ]) boltHead(ctx, bx, by, 8, 'hex', 0.3);
      void p;
    },
    front(ctx, p) {
      // chrome bezel ring around the disc, with notches and four clamp blocks
      ctx.save();
      ctx.beginPath();
      ctx.arc(CX, CY, R + 20, 0, TAU);
      ctx.arc(CX, CY, R + 3, 0, TAU, true);
      ctx.fillStyle = chromeGradient(ctx, CX - R, CY - R, CX + R, CY + R, [200, 206, 214]);
      ctx.fill('evenodd');
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.2;
      circle(ctx, CX, CY, R + 20);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      circle(ctx, CX, CY, R + 3.5);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      circle(ctx, CX, CY, R + 12);
      ctx.stroke();
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * TAU;
        ctx.save();
        ctx.translate(CX, CY);
        ctx.rotate(a);
        ctx.fillStyle = i % 6 === 0 ? 'rgba(10,10,12,0.95)' : 'rgba(10,10,12,0.5)';
        ctx.fillRect(R + 6, -2, 12, 4);
        ctx.restore();
      }
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        ctx.save();
        ctx.translate(CX, CY);
        ctx.rotate(a);
        roundRectPath(ctx, R - 8, -20, 40, 40, 5);
        ctx.fillStyle = chromeGradient(ctx, R - 8, -20, R + 32, 20, [205, 210, 218]);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.75)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.fillStyle = '#0a0b0d';
        ctx.fillRect(R + 4, -8, 18, 16);
        ctx.restore();
      }
      ctx.restore();
      // the amber LED grille in the right column
      const gx = 1702 - 70;
      const gy = CY - 100;
      for (let i = 0; i < 9; i++) {
        roundRectPath(ctx, gx + 9, gy + 10 + i * 20, 36, 11, 4);
        const lg = ctx.createLinearGradient(gx + 9, 0, gx + 45, 0);
        lg.addColorStop(0, rgba(p.accent, 0.95));
        lg.addColorStop(0.5, rgba(p.light, 1));
        lg.addColorStop(1, rgba(p.accent, 0.95));
        ctx.fillStyle = lg;
        ctx.fill();
      }
      glowDot(ctx, gx + 27, CY, 70, p.accent, 0.5);
      // tiny status LEDs
      for (const [lx, ly] of [
        [1640, 248],
        [1656, 248],
      ]) glowDot(ctx, lx, ly, 9, p.accent, 1);
      // edge highlight of the chassis top
      const hl = ctx.createLinearGradient(976, 0, 1702, 0);
      hl.addColorStop(0, 'rgba(255,255,255,0)');
      hl.addColorStop(0.3, 'rgba(255,255,255,0.75)');
      hl.addColorStop(0.7, 'rgba(255,255,255,0.2)');
      hl.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = hl;
      ctx.fillRect(1010, 215, 660, 1.5);
    },
    face(ctx, p) {
      const gr = ctx.createRadialGradient(-60, -80, 20, 0, 0, R);
      gr.addColorStop(0, '#2b2c30');
      gr.addColorStop(1, '#141517');
      ctx.fillStyle = gr;
      ctx.fillRect(-R, -R, 2 * R, 2 * R);
      const r = rng(91);
      for (let i = 0; i < 5000; i++) {
        ctx.fillStyle = `rgba(255,255,255,${(r() * 0.05).toFixed(3)})`;
        ctx.fillRect(-R + r() * 2 * R, -R + r() * 2 * R, 1, 1);
      }
      // the outlined wordmark box
      roundRectPath(ctx, -165, -228, 330, 70, 4);
      ctx.strokeStyle = 'rgba(214,218,224,0.9)';
      ctx.lineWidth = 3;
      ctx.stroke();
      roundRectPath(ctx, -157, -220, 314, 54, 2);
      ctx.lineWidth = 1;
      ctx.stroke();
      outlineText(ctx, 'DISC·01', 0, -192, `900 46px ${NARROW}`, 'rgba(220,224,230,0.95)', 3.2);
      // spec copy
      spacedText(ctx, 'STEREO', -232, -4, `500 22px ${SANS}`, 'rgba(160,165,172,0.85)', 0.05);
      spacedText(ctx, '44.1 KHZ', -232, 24, `500 22px ${SANS}`, 'rgba(160,165,172,0.85)', 0.05);
      // logo: two interlocked arcs
      ctx.save();
      ctx.translate(196, 6);
      ctx.strokeStyle = 'rgba(200,205,212,0.9)';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(-6, -6, 16, Math.PI * 0.9, Math.PI * 2.1);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(6, 6, 16, -Math.PI * 0.1, Math.PI * 1.1);
      ctx.stroke();
      ctx.restore();
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(140,145,152,0.8)';
      ctx.font = `400 14px ${SANS}`;
      ctx.fillText('ALL RIGHTS OF THE PRODUCER AND OWNER RESERVED', 0, 168);
      ctx.fillText('UNAUTHORISED COPYING PROHIBITED  ·  2026', 0, 188);
      specIcon(ctx, 'ring', -22, 232, 20, 'rgba(160,165,172,0.85)');
      specIcon(ctx, 'bin', 22, 232, 16, 'rgba(160,165,172,0.85)');
      // iridescent ring just outside the mirror band
      for (let a = 0; a < TAU; a += 0.02) {
        ctx.beginPath();
        ctx.arc(0, 0, 118, a, a + 0.024);
        ctx.strokeStyle = `hsla(${((a / TAU) * 720) % 360},90%,65%,0.55)`;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      void p;
    },
    hub(ctx) {
      // chrome spindle clamp with four prongs
      ctx.save();
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI) / 2 + Math.PI / 4);
        roundRectPath(ctx, 14, -7, 34, 14, 4);
        ctx.fillStyle = chromeGradient(ctx, 14, -7, 48, 7);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }
      circle(ctx, 0, 0, 26);
      ctx.fillStyle = chromeGradient(ctx, -26, -26, 26, 26);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.stroke();
      circle(ctx, 0, 0, 14);
      ctx.fillStyle = chromeGradient(ctx, 14, -14, -14, 14);
      ctx.fill();
      circle(ctx, 0, 0, 5);
      ctx.fillStyle = '#0b0b0d';
      ctx.fill();
      ctx.restore();
    },
    disc: { printFrom: DISC_R.mirrorOut, grooves: 0.025 },
    sheen: () => ({ holo: 0.1, spec: 0.4 }),
    bloom: [[205, 0.75, 8]],
    grain: 0.16,
  },

  // 2) translucent red acrylic frame + chrome flame ring disc + light bar (Resident reference)
  ember: {
    back(ctx, p) {
      // spine with vertical print
      chamferPath(ctx, 960, 222, 46, 636, [0, 0, 0, 0]);
      ctx.fillStyle = '#0c0c0d';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.save();
      ctx.translate(990, 540);
      ctx.rotate(-Math.PI / 2);
      spacedText(ctx, 'ERA·26', 0, 0, `900 30px ${NARROW}`, 'rgba(240,240,240,0.95)', 0.05, 'center');
      spacedText(ctx, 'SIDE A   ·   STEREO', 0, 18, `500 10px ${SANS}`, 'rgba(200,200,200,0.8)', 0.2, 'center');
      ctx.restore();
      // acrylic frame
      const outer = () => chamferPath(ctx, 1004, 222, 690, 636, [34, 70, 40, 24]);
      ctx.save();
      outer();
      const ig = ctx.createLinearGradient(1004, 222, 1694, 858);
      ig.addColorStop(0, rgba(mix(p.accent, BLACK, 0.82), 0.96));
      ig.addColorStop(0.5, 'rgba(8,4,3,0.97)');
      ig.addColorStop(1, rgba(mix(p.accent, BLACK, 0.85), 0.96));
      ctx.fillStyle = ig;
      ctx.fill();
      ctx.clip();
      // thick acrylic walls: bright toward the outer edge
      for (let i = 0; i < 26; i++) {
        chamferPath(ctx, 1004 + i, 222 + i, 690 - 2 * i, 636 - 2 * i, [34, 70, 40, 24]);
        ctx.strokeStyle = rgba(p.accent, +(0.5 * Math.pow(1 - i / 26, 2.2)).toFixed(3));
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      // internal refraction bands
      ctx.globalCompositeOperation = 'lighter';
      for (const [y0, a] of [
        [252, 0.35],
        [828, 0.3],
      ] as Array<[number, number]>) {
        const bg = ctx.createLinearGradient(0, y0 - 8, 0, y0 + 8);
        bg.addColorStop(0, rgba(p.accent, 0));
        bg.addColorStop(0.5, rgba(p.light, a));
        bg.addColorStop(1, rgba(p.accent, 0));
        ctx.fillStyle = bg;
        ctx.fillRect(1004, y0 - 8, 690, 16);
      }
      ctx.globalCompositeOperation = 'source-over';
      // grey cables curving behind the disc (inside the frame)
      chamferPath(ctx, 1030, 248, 640, 584, [24, 50, 30, 16]);
      ctx.clip();
      for (const [rr, lw] of [
        [R + 22, 11],
        [R + 40, 8],
      ]) {
        ctx.beginPath();
        ctx.arc(CX, CY, rr, Math.PI * 0.62, Math.PI * 1.42);
        const cg = ctx.createLinearGradient(CX - rr, CY - rr, CX - rr + lw * 2, CY + rr);
        cg.addColorStop(0, '#4b4f55');
        cg.addColorStop(0.5, '#a9aeb5');
        cg.addColorStop(1, '#3b3e43');
        ctx.strokeStyle = cg;
        ctx.lineWidth = lw;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      ctx.restore();
      ctx.strokeStyle = rgba(p.light, 0.95);
      ctx.lineWidth = 2;
      outer();
      ctx.stroke();
    },
    front(ctx, p) {
      // acrylic edge glints
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const [x0, y0, x1, y1] of [
        [1040, 223, 1620, 223],
        [1693, 300, 1693, 820],
        [1005, 260, 1005, 830],
      ]) {
        const gr = ctx.createLinearGradient(x0, y0, x1, y1);
        gr.addColorStop(0, rgba(p.light, 0));
        gr.addColorStop(0.35, rgba(mix(p.light, WHITE, 0.5), 0.9));
        gr.addColorStop(0.6, rgba(p.light, 0.3));
        gr.addColorStop(1, rgba(p.light, 0));
        ctx.strokeStyle = gr;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
      ctx.restore();
      // light bar on the right wall
      ctx.save();
      ctx.shadowColor = rgba(p.accent, 1);
      ctx.shadowBlur = 30;
      roundRectPath(ctx, 1678, 420, 14, 240, 7);
      ctx.fillStyle = rgba(mix(p.light, WHITE, 0.7));
      ctx.fill();
      ctx.restore();
      roundRectPath(ctx, 1681, 430, 8, 220, 4);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      // corner LEDs
      for (const [x, y] of [
        [1032, 252],
        [1032, 830],
        [1652, 262],
        [1660, 830],
      ]) glowDot(ctx, x, y, 14, WHITE, 1);
      // tracklist plate
      const px = 1120;
      const py = 760;
      const pw = 430;
      const ph = 86;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.7)';
      ctx.shadowBlur = 12;
      chamferPath(ctx, px, py, pw, ph, [0, 10, 0, 10]);
      ctx.fillStyle = 'rgba(6,6,7,0.94)';
      ctx.fill();
      ctx.restore();
      chamferPath(ctx, px, py, pw, ph, [0, 10, 0, 10]);
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 1;
      ctx.stroke();
      spacedText(ctx, 'RESIDENT', px + 14, py + 30, `900 22px ${NARROW}`, '#f2f2f2', 0.04);
      spacedText(ctx, 'SST-7*', px + 14, py + 54, `900 22px ${NARROW}`, '#f2f2f2', 0.04);
      for (let c = 0; c < 3; c++) {
        const cx = px + 128 + c * 98;
        ctx.fillStyle = '#e6e6e6';
        ctx.fillRect(cx, py + 12, 88, 9);
        ctx.fillStyle = '#060606';
        ctx.font = `700 7px ${SANS}`;
        ctx.fillText(`SIDE ${'ABC'[c]}`, cx + 30, py + 19.5);
        microCopy(ctx, cx, py + 28, 88, 6, 8, 300 + c, 'rgba(230,230,230,0.75)', 0.4);
      }
      microCopy(ctx, px + 14, py + 68, 90, 1, 8, 333, 'rgba(230,230,230,0.6)', 0.5);
    },
    face(ctx, p) {
      const gr = ctx.createRadialGradient(0, 0, 40, 0, 0, R);
      gr.addColorStop(0, '#120c0b');
      gr.addColorStop(0.7, '#0a0707');
      gr.addColorStop(1, '#1b1312');
      ctx.fillStyle = gr;
      ctx.fillRect(-R, -R, 2 * R, 2 * R);
      // flame ring: chrome line-art flames licking outward, two layers
      const r = rng(55);
      const flame = (a: number, len: number, wid: number, sway: number, r0: number) => {
        const P = (rr: number, da: number): Pt => polar(rr, a + da);
        const seg: Array<[Pt, Pt, Pt, Pt]> = [
          [P(r0, 0), P(r0 + len * 0.35, sway * 0.6), P(r0 + len * 0.6, -sway * 0.9), P(r0 + len, sway * 0.8)],
        ];
        ctx.fillStyle = 'rgba(232,234,238,0.97)';
        taperStroke(ctx, seg, wid, wid * 0.75, 0.6, 30);
        const inner: Array<[Pt, Pt, Pt, Pt]> = [
          [P(r0 + 3, 0), P(r0 + len * 0.35, sway * 0.6), P(r0 + len * 0.6, -sway * 0.9), P(r0 + len * 0.86, sway * 0.72)],
        ];
        ctx.fillStyle = '#0b0807';
        taperStroke(ctx, inner, wid * 0.52, wid * 0.36, 0.1, 30);
      };
      for (let i = 0; i < 30; i++) {
        const a = (i / 30) * TAU + r() * 0.05;
        flame(a, 58 + r() * 26, 16 + r() * 6, (r() < 0.5 ? -1 : 1) * (0.05 + r() * 0.05), 194);
      }
      for (let i = 0; i < 30; i++) {
        const a = ((i + 0.5) / 30) * TAU + r() * 0.04;
        flame(a, 34 + r() * 16, 10 + r() * 3, (r() < 0.5 ? -1 : 1) * (0.06 + r() * 0.05), 200);
      }
      ctx.strokeStyle = 'rgba(226,228,232,0.85)';
      ctx.lineWidth = 2.2;
      circle(ctx, 0, 0, 192);
      ctx.stroke();
      ctx.lineWidth = 0.8;
      circle(ctx, 0, 0, 184);
      ctx.stroke();
      // chrome tribal mark across the centre
      const tg = ctx.createLinearGradient(0, -150, 0, 150);
      tg.addColorStop(0, '#ffffff');
      tg.addColorStop(0.35, '#b9bdc4');
      tg.addColorStop(0.5, '#f4f5f7');
      tg.addColorStop(0.7, '#8e939b');
      tg.addColorStop(1, '#e9eaee');
      tribalMark(ctx, 182, tg);
      // glowing "eyes" on the mark
      for (const sx of [-14, 14]) glowDot(ctx, sx, -12, 10, WHITE, 0.9);
      void p;
    },
    disc: { printFrom: DISC_R.clampOut, mirror: false, grooves: 0.1, clear: [230, 200, 190] },
    sheen: () => ({ holo: 0.16, spec: 0.4 }),
    bloom: [[200, 0.8, 8], [230, 0.6, 32]],
    backBloom: [[150, 0.6, 16]],
    grain: 0.14,
  },

  // 3) crisp clear square case, black disc carved with a silver fleur cross (gothic reference)
  gothic: {
    back(ctx) {
      jewelBack(ctx, { ...SQUARE, interior: 'rgba(4,4,4,0.97)', edge: 1, spine: true, rosette: false }, DISC);
      fourHoleHub(ctx);
    },
    front(ctx) {
      jewelFront(ctx, { ...SQUARE, interior: '', edge: 1, spine: true, seed: 8 });
    },
    face(ctx, p) {
      ctx.fillStyle = '#050505';
      ctx.fillRect(-R, -R, 2 * R, 2 * R);
      const pat = stonePattern(ctx, p.accent);
      const stone = pat ?? '#a0a0a0';
      const tintFill = () => {
        ctx.save();
        ctx.globalCompositeOperation = 'source-atop';
        ctx.fillStyle = rgba(p.accent, 0.22);
        ctx.fillRect(-R, -R, 2 * R, 2 * R);
        ctx.restore();
      };
      const carve = (path: () => void) => {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.9)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetX = 4;
        ctx.shadowOffsetY = 6;
        path();
        ctx.fillStyle = stone;
        ctx.fill();
        ctx.restore();
        ctx.save();
        path();
        ctx.clip();
        // emboss: light top-left inner edge, dark bottom-right
        ctx.translate(-2, -2);
        path();
        ctx.strokeStyle = 'rgba(0,0,0,0.65)';
        ctx.lineWidth = 6;
        ctx.stroke();
        ctx.translate(4, 4);
        path();
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.restore();
        path();
        ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      };
      // toothed outer ring
      carve(() => {
        ctx.beginPath();
        ctx.arc(0, 0, 284, 0, TAU);
        ctx.arc(0, 0, 258, 0, TAU, true);
      });
      for (let i = 0; i < 120; i++) {
        const a = (i / 120) * TAU;
        ctx.save();
        ctx.rotate(a);
        ctx.fillStyle = 'rgba(0,0,0,0.85)';
        ctx.fillRect(272, -2.4, 12, 4.8);
        ctx.restore();
      }
      // arms: four big cross-fleury arms + four slim spears between them
      for (let i = 0; i < 8; i++) {
        const big = i % 2 === 0;
        ctx.save();
        ctx.rotate((i / 8) * TAU - Math.PI / 2);
        carve(() => {
          ctx.beginPath();
          crossArmPath(ctx, 104, big ? 254 : 220, big ? 46 : 26, !big);
        });
        // crossbar band
        carve(() => {
          ctx.beginPath();
          roundRectPath(ctx, big ? 150 : 150, big ? -32 : -20, 12, big ? 64 : 40, 3);
        });
        ctx.restore();
      }
      // hub ring joining the arms
      carve(() => {
        ctx.beginPath();
        ctx.arc(0, 0, 112, 0, TAU);
        ctx.arc(0, 0, 94, 0, TAU, true);
      });
      tintFill();
      // fine scratches across the stone
      const r = rng(17);
      ctx.strokeStyle = 'rgba(255,255,255,0.1)';
      ctx.lineWidth = 0.6;
      for (let i = 0; i < 160; i++) {
        const a = r() * TAU;
        const rr = 100 + r() * 180;
        ctx.beginPath();
        ctx.moveTo(...polar(rr, a));
        ctx.lineTo(...polar(rr + (r() - 0.5) * 40, a + (r() - 0.5) * 0.2));
        ctx.stroke();
      }
    },
    disc: { printFrom: DISC_R.clampOut, mirror: false, grooves: 0.02 },
    sheen: () => ({ holo: 0.07, spec: 0.22 }),
    grain: 0.18,
  },

  // 4) sticker bomb: smoky case, marble disc, warning labels, tape, handwriting, holo seal
  sticker: {
    back(ctx) {
      jewelBack(ctx, { ...JEWEL, interior: 'rgba(10,10,11,0.97)', edge: 0.75, spine: true }, DISC);
    },
    front(ctx, p) {
      jewelFront(ctx, { ...JEWEL, interior: '', edge: 0.8, spine: true, seed: 21 });
      const ink = p.accent;
      const paper = rgba(ink);
      const onPaper = rgba(mix(ink, BLACK, 0.92));
      // booklet card on the left half
      const bx = 1018;
      const by = 252;
      const bw = 290;
      const bh = 572;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.8)';
      ctx.shadowBlur = 16;
      ctx.shadowOffsetX = 4;
      roundRectPath(ctx, bx, by, bw, bh, 4);
      ctx.fillStyle = '#0c0c0c';
      ctx.fill();
      ctx.restore();
      roundRectPath(ctx, bx, by, bw, bh, 4);
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 1;
      ctx.stroke();
      // warning label
      stickerShape(ctx, () => roundRectPath(ctx, bx + 10, by + 12, 150, 132, 8), paper);
      ctx.save();
      roundRectPath(ctx, bx + 16, by + 18, 138, 120, 6);
      ctx.strokeStyle = onPaper;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      spacedText(ctx, 'ENAMEL / ÉMAIL', bx + 22, by + 32, `700 9px ${SANS}`, onPaper, 0.02);
      spacedText(ctx, 'WARNING!', bx + 22, by + 54, `900 19px ${NARROW}`, onPaper, 0.01);
      spacedText(ctx, 'FLAMMABLE', bx + 104, by + 46, `700 7px ${SANS}`, onPaper);
      spacedText(ctx, 'SEE SIDES.', bx + 104, by + 55, `700 7px ${SANS}`, onPaper);
      spacedText(ctx, 'AVERTISSEMENT!', bx + 22, by + 74, `900 15px ${NARROW}`, onPaper);
      ctx.fillStyle = onPaper;
      ctx.fillRect(bx + 22, by + 82, 126, 14);
      spacedText(ctx, 'RM11031OOT 0611', bx + 30, by + 93, `700 9px ${MONO}`, paper, 0.05);
      // flame-in-diamond icon
      ctx.save();
      ctx.translate(bx + 44, by + 118);
      ctx.rotate(Math.PI / 4);
      ctx.strokeStyle = onPaper;
      ctx.lineWidth = 2;
      ctx.strokeRect(-12, -12, 24, 24);
      ctx.restore();
      ctx.beginPath();
      ctx.moveTo(bx + 44, by + 107);
      ctx.bezierCurveTo(bx + 54, by + 116, bx + 50, by + 128, bx + 44, by + 128);
      ctx.bezierCurveTo(bx + 37, by + 128, bx + 35, by + 118, bx + 44, by + 107);
      ctx.fillStyle = onPaper;
      ctx.fill();
      spacedText(ctx, '1/4', bx + 72, by + 122, `900 20px ${NARROW}`, onPaper);
      spacedText(ctx, 'FL. OZ', bx + 104, by + 114, `700 9px ${SANS}`, onPaper);
      spacedText(ctx, '7.4 ML', bx + 104, by + 128, `700 11px ${SANS}`, onPaper);
      ctx.restore();
      // spec table sticker
      stickerShape(ctx, () => roundRectPath(ctx, bx + 168, by + 12, 112, 132, 3), '#f4f4f2');
      spacedText(ctx, 'Nutrition Facts', bx + 174, by + 30, `900 13px ${NARROW}`, '#0b0b0b');
      ctx.fillStyle = '#0b0b0b';
      ctx.fillRect(bx + 174, by + 36, 100, 4);
      for (let i = 0; i < 9; i++) {
        ctx.fillRect(bx + 174, by + 46 + i * 10, 100, 0.8);
        microCopy(ctx, bx + 176, by + 48 + i * 10, 60, 1, 7, 600 + i, 'rgba(10,10,10,0.8)', 0.6);
        spacedText(ctx, `${(i * 7 + 3) % 40}%`, bx + 252, by + 54 + i * 10, `700 7px ${SANS}`, '#0b0b0b');
      }
      // "3 FREE" arrow tag
      stickerShape(ctx, () => {
        ctx.beginPath();
        ctx.moveTo(bx + 214, by + 154);
        ctx.lineTo(bx + 268, by + 154);
        ctx.lineTo(bx + 282, by + 172);
        ctx.lineTo(bx + 268, by + 190);
        ctx.lineTo(bx + 214, by + 190);
        ctx.closePath();
      }, paper);
      spacedText(ctx, '3', bx + 220, by + 184, `900 26px ${NARROW}`, onPaper);
      spacedText(ctx, 'FREE', bx + 236, by + 170, `900 10px ${SANS}`, onPaper);
      spacedText(ctx, 'TRACKS', bx + 236, by + 182, `700 7px ${SANS}`, onPaper);
      // pill-pack sticker
      stickerShape(ctx, () => roundRectPath(ctx, bx + 120, by + 154, 86, 38, 4), '#eeeeec');
      microCopy(ctx, bx + 126, by + 162, 74, 3, 9, 700, 'rgba(20,20,20,0.85)', 0.5);
      // big serif word
      spacedText(ctx, 'L O V E', bx + bw / 2, by + 270, `900 64px ${SERIF}`, '#f4f4f4', 0.02, 'center');
      ctx.fillStyle = 'rgba(244,244,244,0.9)';
      ctx.fillRect(bx + 12, by + 288, bw - 24, 1);
      spacedText(ctx, '20%UP', bx + 14, by + 306, `900 14px ${NARROW}`, '#f4f4f4');
      ['ring', 'tri', 'cross', 'bin', 'globe'].forEach((k, i) => specIcon(ctx, k as 'ring', bx + 92 + i * 34, by + 301, 16, 'rgba(240,240,240,0.9)'));
      // handwriting
      for (let i = 0; i < 4; i++) scribble(ctx, bx + (i < 2 ? 18 : 78), by + 352 + i * 46, i < 2 ? 240 - i * 30 : 170 - (i - 2) * 40, 17, 900 + i, 'rgba(244,244,244,0.95)', 1.7);
      // big outlined vertical text
      ctx.save();
      ctx.translate(bx + 40, by + bh - 20);
      ctx.rotate(-Math.PI / 2);
      outlineText(ctx, 'SIDE A', 0, 0, `900 44px ${NARROW}`, 'rgba(210,210,210,0.55)', 2.2, 'left');
      ctx.restore();
      scribble(ctx, bx + 120, by + bh - 34, 70, 20, 950, 'rgba(244,244,244,0.95)', 2);
      tapeStrip(ctx, bx + 18, by + 10, 96, 26, -0.6, 3);
      // holo seal on the lid
      const sx = 1572;
      const sy = 650;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 3;
      circle(ctx, sx, sy, 46);
      const cg = typeof ctx.createConicGradient === 'function' ? ctx.createConicGradient(0.3, sx, sy) : null;
      if (cg) {
        for (let i = 0; i <= 12; i++) cg.addColorStop(i / 12, `hsl(${(i * 67) % 360},60%,${i % 2 ? 82 : 66}%)`);
        ctx.fillStyle = cg;
      } else ctx.fillStyle = '#d8dce2';
      ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.translate(sx, sy);
      ctx.strokeStyle = 'rgba(30,30,34,0.85)';
      ctx.lineWidth = 1.4;
      circle(ctx, 0, 0, 33);
      ctx.stroke();
      arcText(ctx, '100% ORIGINAL PRODUCT ·', 39, -Math.PI / 2, `700 7px ${SANS}`, 'rgba(30,30,34,0.9)', 0.12);
      ctx.fillStyle = '#121216';
      ctx.fillRect(-36, -8, 72, 18);
      spacedText(ctx, 'ORIGINAL', 0, 6, `900 14px ${NARROW}`, '#f4f4f4', 0.04, 'center');
      spacedText(ctx, '100%', 0, -14, `900 10px ${SANS}`, '#18181c', 0.02, 'center');
      spacedText(ctx, 'QUALITY', 0, 24, `700 8px ${SANS}`, '#18181c', 0.1, 'center');
      ctx.restore();
      // "VOID IF REMOVED" holo strip
      ctx.save();
      ctx.translate(1470, 560);
      ctx.rotate(-0.04);
      const hg = ctx.createLinearGradient(-60, 0, 60, 0);
      ['#c8d0dc', '#f2e3ff', '#b8f0ff', '#fff3c2', '#c8d0dc'].forEach((c, i) => hg.addColorStop(i / 4, c));
      stickerShape(ctx, () => roundRectPath(ctx, -62, -12, 124, 24, 2), hg, { shadow: 0.4 });
      spacedText(ctx, 'VOID IF REMOVED', 8, 4, `900 9px ${SANS}`, 'rgba(40,40,48,0.85)', 0.08, 'center');
      microCopy(ctx, -56, -8, 24, 2, 7, 66, 'rgba(40,40,48,0.6)', 0.5);
      ctx.restore();
      // callout above the case
      ctx.strokeStyle = 'rgba(245,245,245,0.95)';
      ctx.lineWidth = 2.4;
      ctx.strokeRect(1452, 186, 238, 38);
      spacedText(ctx, 'TRACK 01', 1571, 214, `700 24px ${SANS}`, '#f5f5f5', 0.04, 'center');
      ctx.beginPath();
      ctx.moveTo(1520, 224);
      ctx.lineTo(1520, 238);
      ctx.lineTo(1478, 262);
      ctx.stroke();
      circle(ctx, 1470, 268, 10);
      ctx.stroke();
      // advisory box at the bottom
      const ax = 1300;
      const ay = 812;
      stickerShape(ctx, () => ctx.rect(ax, ay, 156, 64), '#f6f6f6');
      ctx.fillStyle = '#0a0a0a';
      ctx.fillRect(ax + 5, ay + 5, 146, 54);
      ctx.fillStyle = '#f6f6f6';
      ctx.fillRect(ax + 7, ay + 20, 142, 24);
      spacedText(ctx, 'PARENTAL', ax + 78, ay + 17, `900 12px ${SANS}`, '#f6f6f6', 0.18, 'center');
      spacedText(ctx, 'ADVISORY', ax + 78, ay + 40, `900 22px ${NARROW}`, '#0a0a0a', 0.06, 'center');
      spacedText(ctx, 'EXPLICIT CONTENT', ax + 78, ay + 55, `900 10px ${SANS}`, '#f6f6f6', 0.1, 'center');
    },
    facePixels: () => (x, y, out) => {
      const rr = Math.hypot(x, y);
      if (rr < DISC_R.clampOut - 2 || rr > R) return;
      const q = fbm(x * 0.005 + 3.1, y * 0.005, 4, 7);
      const w = fbm(x * 0.0045 + 4 * q, y * 0.0045 - 3 * q, 5, 11);
      const s = Math.sin((x * 0.003 + y * 0.004 + 6 * w) * 5.2);
      let c = Math.max(0, Math.min(1, (s + 0.15) * 1.8));
      // fine dark veins
      const v = Math.abs(Math.sin((y * 0.006 - x * 0.002 + 9 * w) * 9));
      if (v < 0.07) c *= 0.25 + v * 8;
      const grain = (fbm(x * 0.35, y * 0.35, 2, 5) - 0.5) * 30;
      const val = 14 + 228 * c + grain;
      out[0] = val;
      out[1] = val;
      out[2] = val + 4;
      out[3] = 255;
    },
    face(ctx) {
      // signature in marker on the disc
      ctx.save();
      ctx.translate(40, -150);
      ctx.rotate(-0.25);
      scribble(ctx, -10, 0, 170, 30, 4242, 'rgba(8,8,8,0.95)', 3.6);
      ctx.restore();
    },
    disc: { printFrom: DISC_R.clampOut, mirror: false, grooves: 0 },
    sheen: () => ({ holo: 0.1, spec: 0.32 }),
    grain: 0.16,
  },

  // 5) holographic silver disc in a printed white insert, shrink-wrapped (First Mass reference)
  holo: {
    back(ctx) {
      jewelBack(ctx, { x: 994, y: 222, w: 668, h: 630, interior: 'rgba(5,5,6,0.98)', edge: 0.5, spine: false, radius: 6 }, DISC);
    },
    front(ctx, p) {
      const X = 994;
      const Y = 222;
      const W = 668;
      const H = 630;
      // the printed insert: white card with a round window for the disc
      ctx.save();
      ctx.beginPath();
      ctx.rect(X + 8, Y + 8, W - 16, H - 16);
      ctx.arc(CX, CY, R + 6, 0, TAU, true);
      ctx.fillStyle = '#ecebe7';
      ctx.fill('evenodd');
      ctx.restore();
      ctx.strokeStyle = '#0d0d0d';
      ctx.lineWidth = 3;
      circle(ctx, CX, CY, R + 7);
      ctx.stroke();
      ctx.lineWidth = 1;
      circle(ctx, CX, CY, R + 14);
      ctx.stroke();
      const ink = '#0d0d0d';
      // header band
      ctx.fillStyle = ink;
      ctx.fillRect(X + 16, Y + 16, W - 32, 18);
      spacedText(ctx, '2026', X + 28, Y + 29, `700 10px ${SANS}`, '#ecebe7', 0.1);
      spacedText(ctx, 'STUDIO SESSION', X + W / 2 - 60, Y + 29, `700 10px ${SANS}`, '#ecebe7', 0.18, 'center');
      spacedText(ctx, 'VOLUME 01', X + W - 120, Y + 29, `700 10px ${SANS}`, '#ecebe7', 0.18);
      // top-left wordmark
      spacedText(ctx, 'HOLO', X + 24, Y + 92, `italic 900 46px ${NARROW}`, ink, -0.01);
      spacedText(ctx, 'PRESS', X + 24, Y + 132, `italic 900 46px ${NARROW}`, ink, -0.01);
      ctx.fillStyle = ink;
      ctx.fillRect(X + 24, Y + 140, 116, 14);
      spacedText(ctx, 'RECORDS', X + 82, Y + 151, `900 10px ${SANS}`, '#ecebe7', 0.3, 'center');
      // top-right logo tile
      roundRectPath(ctx, X + W - 86, Y + 50, 60, 60, 10);
      ctx.fillStyle = ink;
      ctx.fill();
      ctx.strokeStyle = '#ecebe7';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(X + W - 72, Y + 96);
      ctx.lineTo(X + W - 72, Y + 66);
      ctx.lineTo(X + W - 52, Y + 84);
      ctx.lineTo(X + W - 40, Y + 64);
      ctx.lineTo(X + W - 40, Y + 96);
      ctx.stroke();
      // right column icons
      (['tri', 'ring', 'bin', 'globe'] as const).forEach((k, i) => specIcon(ctx, k, X + W - 30, Y + 250 + i * 54, 22, ink));
      // left column
      ctx.save();
      ctx.translate(X + 32, Y + 360);
      ctx.rotate(-Math.PI / 2);
      spacedText(ctx, 'HOLOGRAPHIC · LIMITED PRESSING', 0, 0, `700 10px ${SANS}`, ink, 0.2, 'center');
      ctx.restore();
      sparkle(ctx, X + 34, Y + 250, 12, ink, 0.18);
      sparkle(ctx, X + 34, Y + 560, 12, ink, 0.18);
      // bottom-left tracklist
      for (let c = 0; c < 2; c++) microCopy(ctx, X + 22 + c * 70, Y + H - 84, 62, 8, 7, 120 + c, 'rgba(13,13,13,0.8)', 0.32);
      // bottom-right corner
      spacedText(ctx, 'VOL.01', X + W - 22, Y + H - 50, `italic 900 48px ${NARROW}`, ink, 0, 'right');
      ctx.fillRect(X + W - 160, Y + H - 44, 138, 2);
      spacedText(ctx, 'LIMITED-PRESS', X + W - 22, Y + H - 26, `900 14px ${SANS}`, ink, 0.12, 'right');
      // attention sticker (accent)
      ctx.save();
      ctx.translate(1572, 702);
      ctx.rotate(-0.08);
      stickerShape(ctx, () => roundRectPath(ctx, -66, -34, 132, 68, 3), rgba(p.accent));
      ctx.beginPath();
      ctx.moveTo(-50, 4);
      ctx.lineTo(-36, -22);
      ctx.lineTo(-22, 4);
      ctx.closePath();
      ctx.strokeStyle = '#121212';
      ctx.lineWidth = 2.2;
      ctx.stroke();
      spacedText(ctx, '!', -36, 1, `900 16px ${SANS}`, '#121212', 0, 'center');
      spacedText(ctx, 'ATTENTION', -14, -12, `900 14px ${SANS}`, '#121212', 0.02);
      spacedText(ctx, 'Contents', -14, 6, `700 11px ${SANS}`, '#121212');
      spacedText(ctx, 'Static Sensitive', -14, 20, `700 11px ${SANS}`, '#121212');
      ctx.restore();
      // shrink wrap over everything
      shrinkWrap(ctx, { x: X - 4, y: Y - 4, w: W + 8, h: H + 8 }, 31, 1.1);
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(X - 3, Y - 3, W + 6, H + 6);
    },
    face(ctx) {
      // mirror silver with a printed white hub ring
      const gr = ctx.createRadialGradient(0, 0, DISC_R.clampOut, 0, 0, R);
      gr.addColorStop(0, '#59606a');
      gr.addColorStop(0.35, '#8d949e');
      gr.addColorStop(0.6, '#3e444d');
      gr.addColorStop(0.85, '#7d848e');
      gr.addColorStop(1, '#4b515a');
      ctx.fillStyle = gr;
      ctx.fillRect(-R, -R, 2 * R, 2 * R);
      ctx.beginPath();
      ctx.arc(0, 0, 122, 0, TAU);
      ctx.fillStyle = '#f1f1ef';
      ctx.fill();
      ctx.strokeStyle = '#121212';
      ctx.lineWidth = 3;
      ctx.stroke();
      circle(ctx, 0, 0, 96);
      ctx.lineWidth = 1;
      ctx.stroke();
      arcText(ctx, 'HOLO PRESS · VOL.01 · SIDE A · STEREO ·', 108, -Math.PI / 2, `700 9px ${SANS}`, '#121212', 0.16);
      ctx.save();
      ctx.rotate(0.6);
      ctx.fillStyle = '#121212';
      ctx.beginPath();
      ctx.moveTo(-26, 88);
      ctx.lineTo(0, 60);
      ctx.lineTo(26, 88);
      ctx.lineTo(12, 88);
      ctx.lineTo(0, 76);
      ctx.lineTo(-12, 88);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    },
    disc: { printFrom: DISC_R.clampOut, mirror: false, grooves: 0.08 },
    sheen: () => ({ holo: 1, spec: 0.5, sat: 100, from: 124 }),
    grain: 0.12,
  },

  // 6) blue sci-fi HUD panel, etched disc, glowing arcs (Animal / Crow references)
  hud: {
    back(ctx, p) {
      const X = 1140;
      const Y = 198;
      const W = 568;
      const H = 590;
      const outline = () => chamferPath(ctx, X, Y, W, H, [0, 34, 26, 0]);
      outline();
      const gr = ctx.createLinearGradient(X, Y, X + W, Y + H);
      gr.addColorStop(0, rgba(mix(p.accent, BLACK, 0.86)));
      gr.addColorStop(1, rgba(mix(p.accent, BLACK, 0.94)));
      ctx.fillStyle = gr;
      ctx.fill();
      ctx.strokeStyle = rgba(p.light, 0.7);
      ctx.lineWidth = 2;
      ctx.stroke();
      chamferPath(ctx, X + 8, Y + 8, W - 16, H - 16, [0, 28, 20, 0]);
      ctx.strokeStyle = rgba(p.accent, 0.35);
      ctx.lineWidth = 1;
      ctx.stroke();
      // header
      ctx.fillStyle = rgba(p.light, 0.95);
      ctx.font = `700 11px ${SANS}`;
      spacedText(ctx, 'STUDIO ALBUM  ▸  SIDE A  ▸  2026  ▸  STEREO', X + 20, Y + 28, `700 11px ${SANS}`, rgba(mix(p.light, WHITE, 0.6)), 0.12);
      ctx.fillStyle = rgba(p.accent, 0.5);
      ctx.fillRect(X + 16, Y + 38, W - 70, 1);
      // right column: specs, vertical barcode, icons
      const rx = X + W - 74;
      ctx.save();
      ctx.translate(rx + 36, Y + 330);
      ctx.rotate(Math.PI / 2);
      barcode(ctx, -120, -18, 240, 26, 81, rgba(mix(p.light, WHITE, 0.5), 0.9));
      ctx.restore();
      spacedText(ctx, 'TOTAL', rx + 8, Y + 96, `700 10px ${SANS}`, rgba(p.light, 0.8), 0.15);
      spacedText(ctx, '41:08', rx + 8, Y + 118, `700 18px ${MONO}`, rgba(mix(p.light, WHITE, 0.6)), 0);
      for (let i = 0; i < 3; i++) sparkle(ctx, rx + 18 + i * 18, Y + 150, 6, rgba(p.light, 0.9), 0.2);
      (['cross', 'globe'] as const).forEach((k, i) => specIcon(ctx, k, rx + 36, Y + 500 + i * 40, 20, rgba(p.light, 0.85)));
      // top-right title block
      outlineText(ctx, 'A1', X + W - 150, Y + 92, `900 54px ${NARROW}`, rgba(mix(p.light, WHITE, 0.7)), 3, 'center');
      microCopy(ctx, X + W - 210, Y + 128, 120, 3, 9, 51, rgba(p.light, 0.7), 0.45);
    },
    front(ctx, p) {
      // header LED segments
      for (let i = 0; i < 4; i++) {
        roundRectPath(ctx, 1560 + i * 30, 206, 24, 8, 3);
        ctx.fillStyle = rgba(mix(p.light, WHITE, 0.5));
        ctx.fill();
      }
      glowDot(ctx, 1612, 210, 60, p.accent, 0.6);
      for (const [x, y, c] of [
        [1690, 238, WHITE],
        [1690, 256, [255, 80, 80] as RGB],
      ] as Array<[number, number, RGB]>) glowDot(ctx, x, y, 8, c, 1);
      // glowing segmented arcs around the disc (lower-left)
      const arc = (r: number, a0: number, a1: number, lw: number, alpha: number, dash?: [number, number]) => {
        ctx.save();
        ctx.beginPath();
        ctx.arc(CX, CY, r, a0, a1);
        if (dash) ctx.setLineDash(dash);
        ctx.strokeStyle = rgba(mix(p.light, WHITE, 0.4), alpha);
        ctx.lineWidth = lw;
        ctx.shadowColor = rgba(p.accent, 1);
        ctx.shadowBlur = 16;
        ctx.stroke();
        ctx.restore();
      };
      arc(R + 14, Math.PI * 0.55, Math.PI * 1.32, 9, 0.95, [42, 10]);
      arc(R + 30, Math.PI * 0.6, Math.PI * 1.2, 2, 0.8);
      arc(R + 44, Math.PI * 0.7, Math.PI * 1.05, 5, 0.6, [6, 8]);
      arc(R + 14, Math.PI * 1.86, Math.PI * 2.1, 4, 0.7);
      arc(R + 26, -Math.PI * 0.32, -Math.PI * 0.18, 2, 0.7);
      // ticks
      for (let i = 0; i < 40; i++) {
        const a = Math.PI * 0.62 + (i / 40) * Math.PI * 0.55;
        const l = i % 5 === 0 ? 12 : 6;
        ctx.beginPath();
        ctx.moveTo(CX + Math.cos(a) * (R + 52), CY + Math.sin(a) * (R + 52));
        ctx.lineTo(CX + Math.cos(a) * (R + 52 + l), CY + Math.sin(a) * (R + 52 + l));
        ctx.strokeStyle = rgba(p.light, 0.7);
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      // corner brackets round the disc
      ctx.strokeStyle = rgba(mix(p.light, WHITE, 0.5), 0.9);
      ctx.lineWidth = 2;
      for (const [sx, sy] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ]) {
        const x = CX + sx * (R + 4);
        const y = CY + sy * (R + 4);
        ctx.beginPath();
        ctx.moveTo(x, y - sy * 22);
        ctx.lineTo(x, y);
        ctx.lineTo(x - sx * 22, y);
        ctx.stroke();
      }
      specIcon(ctx, 'cross', CX - R + 20, CY - R + 20, 26, rgba(mix(p.light, WHITE, 0.5), 0.9));
      spacedText(ctx, 'REC ● 00:00:42', CX - R + 4, CY + R + 40, `700 12px ${MONO}`, rgba(mix(p.light, WHITE, 0.4), 0.9), 0.05);
    },
    facePixels: (p) => {
      const ink = mix(p.accent, BLACK, 0.9);
      const paper = mix(p.light, WHITE, 0.6);
      const ss = (a: number, b: number, v: number) => {
        const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
        return t * t * (3 - 2 * t);
      };
      return (x, y, out) => {
        const rr = Math.hypot(x, y);
        if (rr < DISC_R.clampOut - 2 || rr > R) return;
        // tone: big swirling shapes (an etched seascape feel), 1 = paper, 0 = ink
        const t1 = fbm(x * 0.0042 + 9, y * 0.0042 + 2, 5, 23);
        const t2 = fbm(x * 0.002 - 4, y * 0.002 + 7, 3, 37);
        const swirl = 0.5 + 0.5 * Math.sin(x * 0.008 - y * 0.005 + 7 * t2);
        const tone = ss(0.28, 0.72, 0.62 * t1 + 0.38 * swirl);
        // engraved lines that bend along the shapes; line weight follows the tone
        const h1 = 0.5 + 0.5 * Math.sin(y * 0.9 + 70 * t1 + 20 * t2);
        let c = Math.max(0, Math.min(1, (h1 - tone) / 0.16 + 0.5));
        if (tone < 0.42) {
          const h2 = 0.5 + 0.5 * Math.sin((x * 0.64 - y * 0.64) * 0.95 + 50 * t1);
          c = Math.max(c, Math.max(0, Math.min(1, (h2 - tone - 0.25) / 0.16 + 0.5)));
        }
        // a little stipple in the light areas
        if (tone > 0.75 && fbm(x * 0.6, y * 0.6, 1, 51) > 0.86) c = Math.max(c, 0.7);
        const vig = Math.min(1, Math.max(0, (R - rr) / 70));
        const col = mix(paper, ink, Math.min(1, c * 0.92 + (1 - vig) * 0.45));
        out[0] = col[0];
        out[1] = col[1];
        out[2] = col[2];
        out[3] = 255;
      };
    },
    face() {
      /* the engraving is the face */
    },
    hub(ctx, p) {
      circle(ctx, 0, 0, 62);
      ctx.fillStyle = 'rgba(4,8,16,0.85)';
      ctx.fill();
      ctx.save();
      ctx.shadowColor = rgba(p.accent, 1);
      ctx.shadowBlur = 18;
      ctx.strokeStyle = rgba(mix(p.light, WHITE, 0.6));
      ctx.lineWidth = 4;
      circle(ctx, 0, 0, 56);
      ctx.stroke();
      ctx.restore();
      chromeStar(ctx, 0, 0, 52, 8, 0.2, mix(p.light, WHITE, 0.5));
    },
    disc: { printFrom: DISC_R.clampOut, mirror: false, grooves: 0.02, clear: [200, 225, 255] },
    sheen: (p) => ({ holo: 0.12, spec: 0.35, specTint: mix(p.light, WHITE, 0.4) }),
    bloom: [[180, 0.8, 8], [210, 0.6, 32]],
    grain: 0.12,
  },

  // 7) brushed blue metal disc, square case with bolted corners, printed barcode (Midnight reference)
  midnight: {
    back(ctx, p) {
      const tint = mix(p.light, WHITE, 0.6);
      jewelBack(ctx, { ...SQUARE, interior: rgba(mix(p.accent, BLACK, 0.93), 0.98), edge: 0.8, spine: false, tint }, DISC);
      for (const [x, y] of [
        [1050, 254],
        [1616, 254],
        [1050, 820],
        [1616, 820],
      ]) {
        roundRectPath(ctx, x - 30, y - 30, 60, 60, 10);
        ctx.fillStyle = rgba(tint, 0.06);
        ctx.fill();
        ctx.strokeStyle = rgba(tint, 0.6);
        ctx.lineWidth = 1.2;
        ctx.stroke();
        roundRectPath(ctx, x - 25, y - 25, 50, 50, 8);
        ctx.strokeStyle = rgba(tint, 0.25);
        ctx.stroke();
        circle(ctx, x, y, 19);
        ctx.strokeStyle = rgba(tint, 0.5);
        ctx.stroke();
        boltHead(ctx, x, y, 12, 'dome');
      }
    },
    front(ctx, p) {
      jewelFront(ctx, { ...SQUARE, interior: '', edge: 0.85, spine: false, tint: mix(p.light, WHITE, 0.6), seed: 13 });
      spacedText(ctx, '315052', 1618, 852, `400 22px ${MONO}`, 'rgba(150,160,175,0.75)', 0.08, 'right');
    },
    face(ctx, p) {
      const dark = mix(p.accent, BLACK, 0.72);
      const mid = p.accent;
      const light = mix(p.accent, WHITE, 0.4);
      const gr = ctx.createRadialGradient(0, 0, DISC_R.clampOut, 0, 0, R);
      gr.addColorStop(0, rgba(mix(dark, BLACK, 0.5)));
      gr.addColorStop(0.18, rgba(dark));
      gr.addColorStop(0.55, rgba(mid));
      gr.addColorStop(0.8, rgba(mix(mid, light, 0.5)));
      gr.addColorStop(1, rgba(dark));
      ctx.fillStyle = gr;
      ctx.fillRect(-R, -R, 2 * R, 2 * R);
      // dark inner rings
      for (const [rr, lw, a] of [
        [104, 14, 0.85],
        [124, 3, 0.6],
        [130, 1.4, 0.5],
      ] as Array<[number, number, number]>) {
        circle(ctx, 0, 0, rr);
        ctx.strokeStyle = `rgba(4,8,16,${a})`;
        ctx.lineWidth = lw;
        ctx.stroke();
      }
      // fine brushed rings
      const r = rng(19);
      for (let rr = 136; rr < R - 2; rr += 0.9) {
        circle(ctx, 0, 0, rr);
        ctx.strokeStyle = r() < 0.5 ? `rgba(0,0,0,${(r() * 0.22).toFixed(3)})` : rgba(light, +(r() * 0.2).toFixed(3));
        ctx.lineWidth = 0.55;
        ctx.stroke();
      }
      barcode(ctx, 150, -26, 112, 44, 2024, 'rgba(235,242,255,0.95)', '012345878901');
    },
    disc: { printFrom: DISC_R.clampOut, mirror: false, grooves: 0, clear: [190, 205, 230] },
    sheen: (p) => ({ holo: 0.04, spec: 1, specTint: mix(p.light, WHITE, 0.55), lobes: 2 }),
    grain: 0.1,
  },

  // 8) pink blossom print, crisp clear case, satin ribbon bow (Sakura reference)
  sakura: {
    back(ctx) {
      jewelBack(ctx, { ...SQUARE, interior: 'rgba(8,8,8,0.97)', edge: 1, spine: true }, DISC);
    },
    front(ctx, p) {
      jewelFront(ctx, { ...SQUARE, interior: '', edge: 1, spine: true, seed: 33 });
      ribbonBow(ctx, p, 1500, 196, 1676, 372, 1606, 286);
    },
    facePixels: () => (x, y, out) => {
      const rr = Math.hypot(x, y);
      if (rr < DISC_R.clampOut - 2 || rr > R) return;
      // washi paper: warm cream, mottled, with fibres
      const m = fbm(x * 0.012, y * 0.012, 4, 61);
      const f = Math.abs(Math.sin(x * 0.21 + 30 * fbm(x * 0.02, y * 0.05, 2, 63))) < 0.04 ? -14 : 0;
      const v = 222 + 26 * m + f;
      out[0] = v + 6;
      out[1] = v - 4;
      out[2] = v - 6;
      out[3] = 255;
    },
    face(ctx, p) {
      // torn paper blocks in pinks
      const r = rng(8);
      const shades = [0.15, 0.35, 0.55, 0.75];
      for (let i = 0; i < 9; i++) {
        ctx.save();
        ctx.rotate(r() * TAU);
        ctx.beginPath();
        const x0 = -R + r() * R;
        const y0 = -R + r() * R;
        const w = 120 + r() * 220;
        const h = 80 + r() * 180;
        ctx.moveTo(x0, y0);
        for (let k = 0; k < 12; k++) ctx.lineTo(x0 + (w * k) / 11, y0 + (r() - 0.5) * 4);
        ctx.lineTo(x0 + w, y0 + h);
        ctx.lineTo(x0, y0 + h);
        ctx.closePath();
        ctx.fillStyle = rgba(mix(p.accent, WHITE, shades[i % 4]), 0.75);
        ctx.fill();
        ctx.restore();
      }
      // dark sweep
      ctx.save();
      ctx.rotate(-0.5);
      const dg = ctx.createLinearGradient(-R, 0, R, 0);
      dg.addColorStop(0, 'rgba(40,20,28,0.0)');
      dg.addColorStop(0.15, 'rgba(40,20,28,0.55)');
      dg.addColorStop(0.3, 'rgba(40,20,28,0.0)');
      ctx.fillStyle = dg;
      ctx.fillRect(-R, -R, 2 * R, 2 * R);
      ctx.restore();
      // music staff with notes
      ctx.save();
      ctx.rotate(0.35);
      for (let s = 0; s < 2; s++) {
        const y0 = 120 + s * 60;
        ctx.strokeStyle = 'rgba(40,30,34,0.7)';
        ctx.lineWidth = 0.8;
        for (let l = 0; l < 5; l++) {
          ctx.beginPath();
          ctx.moveTo(60, y0 + l * 6);
          ctx.lineTo(240, y0 + l * 6);
          ctx.stroke();
        }
        for (let n = 0; n < 7; n++) {
          const nx = 76 + n * 24;
          const ny = y0 + ((n * 5) % 5) * 3 + 3;
          ctx.save();
          ctx.translate(nx, ny);
          ctx.rotate(-0.4);
          ctx.beginPath();
          ctx.ellipse(0, 0, 4, 2.8, 0, 0, TAU);
          ctx.fillStyle = 'rgba(30,22,26,0.85)';
          ctx.fill();
          ctx.restore();
          ctx.fillRect(nx + 3, ny - 18, 1, 18);
        }
      }
      ctx.restore();
      // brush calligraphy: two columns of kanji-like glyphs (abstract strokes, no real text)
      ctx.fillStyle = 'rgba(30,20,24,0.86)';
      const stroke = (x0: number, y0: number, x1: number, y1: number, w: number, bend = 0) => {
        const mx = (x0 + x1) / 2 + bend;
        const my = (y0 + y1) / 2 - bend * 0.3;
        taperStroke(ctx, [[[x0, y0], [x0 + (mx - x0) * 0.7, y0 + (my - y0) * 0.7], [x1 + (mx - x1) * 0.7, y1 + (my - y1) * 0.7], [x1, y1]]], w, w * 0.8, w * 0.35, 12);
      };
      for (let col = 0; col < 2; col++) {
        for (let gI = 0; gI < 5; gI++) {
          const gx = -236 + col * 36;
          const gy = -150 + gI * 38 + col * 16;
          const cell = 26;
          const n = 3 + Math.floor(r() * 4);
          for (let sI = 0; sI < n; sI++) {
            const kind = r();
            const ox = gx + (r() - 0.5) * cell * 0.5;
            const oy = gy + (r() - 0.5) * cell * 0.7;
            if (kind < 0.38) stroke(ox - cell * 0.45, oy, ox + cell * 0.45, oy - 1.5, 3.2, 0);
            else if (kind < 0.62) stroke(ox, oy - cell * 0.45, ox + 1, oy + cell * 0.45, 3.4, 1.5);
            else if (kind < 0.8) stroke(ox + cell * 0.1, oy - cell * 0.3, ox - cell * 0.4, oy + cell * 0.4, 3, -3);
            else if (kind < 0.92) stroke(ox - cell * 0.1, oy - cell * 0.1, ox + cell * 0.45, oy + cell * 0.42, 3.2, 3);
            else {
              circle(ctx, ox, oy, 2.4);
              ctx.fill();
            }
          }
        }
      }
      // branch
      ctx.fillStyle = 'rgba(60,36,40,0.9)';
      taperStroke(ctx, [[[-260, 160], [-150, 60], [-60, 40], [40, -60]], [[40, -60], [90, -110], [140, -140], [210, -150]]], 11, 6, 1.5, 30);
      taperStroke(ctx, [[[-60, 40], [-40, 100], [-10, 140], [30, 170]]], 6, 4, 1, 20);
      // blossoms + buds + petals
      for (const [x, y, s, rot] of [
        [-60, -120, 58, 0.2],
        [-140, -40, 46, 1.1],
        [90, -150, 40, 0.7],
        [150, 60, 54, 2.1],
        [20, 150, 38, 0.4],
        [-170, 110, 34, 1.7],
      ] as Array<[number, number, number, number]>) {
        ctx.save();
        ctx.shadowColor = 'rgba(90,20,45,0.35)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 3;
        blossom(ctx, x, y, s, rot, p);
        ctx.restore();
      }
      for (let i = 0; i < 16; i++) {
        const a = r() * TAU;
        const rr = DISC_R.clampOut + 20 + r() * (R - DISC_R.clampOut - 30);
        petal(ctx, Math.cos(a) * rr, Math.sin(a) * rr, 7 + r() * 8, r() * TAU, p);
      }
      // paper grain
      for (let i = 0; i < 7000; i++) {
        ctx.fillStyle = r() < 0.5 ? `rgba(60,30,40,${(r() * 0.12).toFixed(3)})` : `rgba(255,255,255,${(r() * 0.2).toFixed(3)})`;
        ctx.fillRect(-R + r() * 2 * R, -R + r() * 2 * R, 1.2, 1.2);
      }
    },
    disc: { printFrom: DISC_R.clampOut, mirror: false, grooves: 0 },
    sheen: () => ({ holo: 0.12, spec: 0.28 }),
    grain: 0.14,
  },

  // 9) smoky MiniDisc shell, brushed shutter, glowing label (MiniDisc / Mirage references)
  minidisc: {
    back(ctx, p) {
      const X = 1012;
      const Y = 214;
      const W = 642;
      const H = 646;
      roundRectPath(ctx, X, Y, W, H, [26, 26, 26, 26]);
      const gr = ctx.createLinearGradient(X, Y, X + W, Y + H);
      gr.addColorStop(0, 'rgba(46,46,54,0.97)');
      gr.addColorStop(0.5, 'rgba(18,18,22,0.98)');
      gr.addColorStop(1, 'rgba(38,38,46,0.97)');
      ctx.fillStyle = gr;
      ctx.fill();
      ctx.save();
      roundRectPath(ctx, X, Y, W, H, 26);
      ctx.clip();
      // moulded features: bosses, slots, rails
      const r = rng(4);
      for (let i = 0; i < 30; i++) {
        const edge = i % 4;
        const t = 0.08 + r() * 0.84;
        const x = edge === 0 ? X + t * W : edge === 1 ? X + W - 22 : edge === 2 ? X + t * W : X + 22;
        const y = edge === 0 ? Y + 22 : edge === 1 ? Y + t * H : edge === 2 ? Y + H - 22 : Y + t * H;
        circle(ctx, x, y, 5 + r() * 6);
        ctx.strokeStyle = rgba(mix(p.light, WHITE, 0.5), 0.35);
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      for (const yy of [Y + 44, Y + H - 44]) {
        ctx.strokeStyle = 'rgba(255,255,255,0.18)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(X + 60, yy);
        ctx.lineTo(X + W - 60, yy);
        ctx.stroke();
      }
      ctx.restore();
      circle(ctx, CX, CY, R + 10);
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fill();
      ctx.strokeStyle = rgba(mix(p.light, WHITE, 0.4), 0.45);
      ctx.lineWidth = 1.4;
      ctx.stroke();
      // double moulded outline
      roundRectPath(ctx, X, Y, W, H, 26);
      ctx.strokeStyle = 'rgba(235,235,245,0.85)';
      ctx.lineWidth = 2;
      ctx.stroke();
      roundRectPath(ctx, X + 6, Y + 6, W - 12, H - 12, 22);
      ctx.strokeStyle = 'rgba(235,235,245,0.3)';
      ctx.lineWidth = 1;
      ctx.stroke();
    },
    front(ctx, p) {
      const X = 1012;
      const Y = 214;
      const W = 642;
      const H = 646;
      // brushed metal shutter over the lower-left of the disc
      const sx = X + 18;
      const sy = Y + 290;
      const sw = 296;
      const sh = 300;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetX = 3;
      roundRectPath(ctx, sx, sy, sw, sh, [4, 16, 16, 4]);
      const mg = ctx.createLinearGradient(sx, sy, sx + sw, sy + sh);
      mg.addColorStop(0, 'rgba(120,122,128,0.9)');
      mg.addColorStop(0.4, 'rgba(200,202,208,0.88)');
      mg.addColorStop(0.55, 'rgba(110,112,118,0.88)');
      mg.addColorStop(1, 'rgba(170,172,178,0.9)');
      ctx.fillStyle = mg;
      ctx.fill();
      ctx.restore();
      ctx.save();
      roundRectPath(ctx, sx, sy, sw, sh, [4, 16, 16, 4]);
      ctx.clip();
      brushedStreaks(ctx, { x: sx, y: sy, w: sw, h: sh }, 71, 0, 0.3);
      // see-through window into the shutter
      roundRectPath(ctx, sx + 20, sy + 168, sw - 40, 112, 6);
      ctx.fillStyle = 'rgba(30,30,36,0.55)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.stroke();
      ctx.restore();
      roundRectPath(ctx, sx, sy, sw, sh, [4, 16, 16, 4]);
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = 'rgba(30,30,34,0.85)';
      ctx.fillRect(sx + sw - 46, sy + 14, 22, 3);
      ctx.fillRect(sx + sw - 30, sy + 38, 3, 16);
      // glowing label top-left
      const lx = X + 24;
      const ly = Y + 26;
      roundRectPath(ctx, lx, ly, 150, 232, 10);
      ctx.fillStyle = 'rgba(10,8,18,0.92)';
      ctx.fill();
      ctx.save();
      ctx.shadowColor = rgba(p.accent, 1);
      ctx.shadowBlur = 18;
      ctx.strokeStyle = rgba(mix(p.light, WHITE, 0.4));
      ctx.lineWidth = 2;
      roundRectPath(ctx, lx, ly, 150, 232, 10);
      ctx.stroke();
      spacedText(ctx, 'MD', lx + 75, ly + 92, `italic 900 72px ${NARROW}`, rgba(mix(p.light, WHITE, 0.55)), 0, 'center');
      spacedText(ctx, '74 MIN', lx + 75, ly + 130, `900 20px ${SANS}`, rgba(mix(p.light, WHITE, 0.4)), 0.12, 'center');
      ctx.restore();
      microCopy(ctx, lx + 16, ly + 150, 118, 5, 12, 404, rgba(p.light, 0.75), 0.4);
      // write-protect tab
      roundRectPath(ctx, X + W - 74, Y + H - 66, 44, 26, 4);
      ctx.fillStyle = rgba(p.accent, 0.9);
      ctx.fill();
      // screws
      for (const [bx, by] of [
        [X + 34, Y + H - 30],
        [X + W - 34, Y + 34],
        [X + W - 34, Y + H - 30],
        [X + 196, Y + 34],
      ]) boltHead(ctx, bx, by, 10, 'cross', 0.5);
      // light leak glow from the label
      glowDot(ctx, lx + 75, ly + 110, 120, p.accent, 0.25);
    },
    face(ctx) {
      const gr = ctx.createRadialGradient(0, 0, DISC_R.clampOut, 0, 0, R);
      gr.addColorStop(0, '#2b2d32');
      gr.addColorStop(0.5, '#5b5e66');
      gr.addColorStop(0.8, '#3b3d43');
      gr.addColorStop(1, '#6a6d74');
      ctx.fillStyle = gr;
      ctx.fillRect(-R, -R, 2 * R, 2 * R);
    },
    hub(ctx) {
      // the metal hub plate of a MiniDisc
      circle(ctx, 0, 0, 74);
      ctx.fillStyle = 'rgba(0,0,0,0.85)';
      ctx.fill();
      circle(ctx, 0, 0, 62);
      ctx.fillStyle = chromeGradient(ctx, -62, -62, 62, 62, [210, 212, 216]);
      ctx.fill();
      const r = rng(5);
      for (let rr = 10; rr < 62; rr += 0.8) {
        circle(ctx, 0, 0, rr);
        ctx.strokeStyle = r() < 0.5 ? `rgba(0,0,0,${(r() * 0.2).toFixed(3)})` : `rgba(255,255,255,${(r() * 0.3).toFixed(3)})`;
        ctx.lineWidth = 0.5;
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.4;
      circle(ctx, 0, 0, 62);
      ctx.stroke();
      circle(ctx, 0, 0, 9);
      ctx.fillStyle = '#060606';
      ctx.fill();
    },
    disc: { printFrom: DISC_R.clampOut, mirror: false, grooves: 0.08, clear: [190, 190, 210] },
    sheen: () => ({ holo: 0.08, spec: 0.95 }),
    bloom: [[170, 0.7, 16]],
    grain: 0.14,
  },

  // 10) black glitter disc, crisp clear case, chrome star charm (Glitter reference)
  glitter: {
    back(ctx) {
      jewelBack(ctx, { ...SQUARE, interior: 'rgba(3,3,3,0.98)', edge: 1, spine: true, rosette: false }, DISC);
      fourHoleHub(ctx);
    },
    front(ctx, p) {
      jewelFront(ctx, { ...SQUARE, interior: '', edge: 1, spine: true, seed: 44 });
      // chrome star charm hanging from the top-right tab on a chain
      ctx.save();
      const links: Pt[] = [];
      for (let i = 0; i < 7; i++) links.push([1616 + Math.sin(i * 0.5) * 3, 224 + i * 11]);
      links.forEach(([x, y], i) => {
        ctx.beginPath();
        ctx.ellipse(x, y, i % 2 ? 3 : 4.5, 6.5, 0, 0, TAU);
        ctx.strokeStyle = chromeGradient(ctx, x - 5, y - 6, x + 5, y + 6);
        ctx.lineWidth = 2;
        ctx.stroke();
      });
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 4;
      chromeStar(ctx, 1618, 330, 38, 10, 0.32, mix(p.accent, WHITE, 0.6));
      ctx.restore();
      // sparkle glints on the lid
      for (const [x, y, s] of [
        [1080, 300, 16],
        [1560, 760, 22],
        [1120, 780, 10],
        [1480, 270, 9],
      ]) sparkle(ctx, x, y, s, rgba(mix(p.accent, WHITE, 0.6), 0.95), 0.1);
    },
    face(ctx, p) {
      ctx.fillStyle = '#060606';
      ctx.fillRect(-R, -R, 2 * R, 2 * R);
      glitter(ctx, R - 3, DISC_R.clampOut, 1212, 1.25, p.accent);
    },
    disc: { printFrom: DISC_R.clampOut, mirror: false, grooves: 0, clear: [225, 228, 235] },
    sheen: () => ({ holo: 0.14, spec: 0.35 }),
    bloom: [[230, 0.5, 4]],
    grain: 0.1,
  },
};

// ---- Cached bitmaps ---------------------------------------------------------------------------

export interface RiriCaseArt {
  back: AnyCanvas;
  front: AnyCanvas;
  /** Small pre-blurred back + front (camera glow source). */
  glow: AnyCanvas | null;
  /** Design box the back / front / glow bitmaps cover. */
  box: Box;
  /** Pixels per design px. */
  k: number;
}

export interface RiriCaseDisc {
  disc: AnyCanvas;
  sheen: AnyCanvas | null;
  /** Bitmaps are centred on the disc and cover 2 * half design px. */
  half: number;
  k: number;
}

export interface RiriCasePhoto {
  id: string;
  image: CanvasImageSource & { width: number; height: number };
}

const caseCache = new Map<string, RiriCaseArt>();
const discCache = new Map<string, RiriCaseDisc>();

function paintOf(accentHex: string): Paint {
  const accent = hexRgb(accentHex);
  return { accent, light: mix(accent, WHITE, 0.35), dark: mix(accent, BLACK, 0.6) };
}

/** Margin around the design's bounds for shadows and glow. */
const BOX_PAD = 48;

/** Case art (back + front + glow) of a design, built once per design / accent / scale. */
export function getRiriCaseArt(id: RiriCaseDesign, accentHex: string, k: number): RiriCaseArt | null {
  const key = `${id}|${accentHex}|${k}`;
  const hit = caseCache.get(key);
  if (hit) return hit;
  const d = DESIGNS[id];
  const info = ririCaseDesign(id);
  const box: Box = { x: info.bounds.x - BOX_PAD, y: info.bounds.y - BOX_PAD, w: info.bounds.w + 2 * BOX_PAD, h: info.bounds.h + 2 * BOX_PAD };
  const W = box.w * k;
  const H = box.h * k;
  const back = makeCanvas(W, H);
  const front = makeCanvas(W, H);
  if (!back || !front) return null;
  const p = paintOf(accentHex);
  const draw = (c: AnyCanvas, fn: (ctx: Ctx, p: Paint) => void) => {
    const ctx = c.getContext('2d') as Ctx | null;
    if (!ctx) return;
    ctx.setTransform(k, 0, 0, k, -box.x * k, -box.y * k);
    ctx.imageSmoothingQuality = 'high';
    fn(ctx, p);
  };
  draw(back, d.back);
  draw(front, d.front);
  if (d.grain) {
    bakeGrain(back, 101, d.grain);
    bakeGrain(front, 102, d.grain * 0.7);
  }
  for (const [th, a, f] of d.backBloom ?? []) bakeBloom(back, th, a, f);
  for (const [th, a, f] of d.bloom ?? []) bakeBloom(front, th, a, f);
  let glow: AnyCanvas | null = null;
  const comp = makeCanvas(W / 2, H / 2);
  const cctx = comp?.getContext('2d') as Ctx | null;
  if (comp && cctx) {
    cctx.drawImage(back, 0, 0, comp.width, comp.height);
    cctx.drawImage(front, 0, 0, comp.width, comp.height);
    glow = smallBlur(comp, 8);
    comp.width = 1;
    comp.height = 1;
  }
  const art: RiriCaseArt = { back, front, glow, box, k };
  if (caseCache.size > 4) caseCache.delete(caseCache.keys().next().value as string);
  caseCache.set(key, art);
  return art;
}

/** The disc + its sheen, built once per design / accent / photo / scale. */
export function getRiriCaseDisc(id: RiriCaseDesign, accentHex: string, photo: RiriCasePhoto | null, k: number): RiriCaseDisc | null {
  const key = `${id}|${accentHex}|${photo?.id ?? '-'}|${k}`;
  const hit = discCache.get(key);
  if (hit) return hit;
  const d = DESIGNS[id];
  const p = paintOf(accentHex);
  const half = R + 6;
  const size = Math.ceil(2 * half * k);
  const disc = makeCanvas(size, size);
  const dctx = disc?.getContext('2d') as Ctx | null;
  if (!disc || !dctx) return null;
  dctx.setTransform(k, 0, 0, k, size / 2, size / 2);
  dctx.imageSmoothingQuality = 'high';
  // per-pixel face first (its own layer), then the drawn face over it
  let pix: AnyCanvas | null = null;
  const hasPhoto = Boolean(photo && photo.image.width > 0 && photo.image.height > 0);
  if (!hasPhoto && d.facePixels) {
    pix = makeCanvas(size, size);
    if (pix) paintPixels(pix, k, -size / 2 / k, -size / 2 / k, d.facePixels(p), { x: -half, y: -half, w: 2 * half, h: 2 * half });
  }
  const opts: DiscOpts = {
    R,
    printFrom: DISC_R.mirrorOut,
    grooves: 0.04,
    ...d.disc,
    seed: 9,
    face: (ctx) => {
      if (hasPhoto && photo) {
        const iw = photo.image.width;
        const ih = photo.image.height;
        const sq = Math.min(iw, ih);
        try {
          ctx.drawImage(photo.image, (iw - sq) / 2, (ih - sq) / 2, sq, sq, -R, -R, 2 * R, 2 * R);
        } catch {
          ctx.fillStyle = '#111';
          ctx.fillRect(-R, -R, 2 * R, 2 * R);
        }
        return;
      }
      if (pix) ctx.drawImage(pix, -size / 2 / k, -size / 2 / k, size / k, size / k);
      d.face(ctx, p);
    },
  };
  drawDisc(dctx, opts);
  if (d.hub) {
    dctx.save();
    d.hub(dctx, p);
    dctx.restore();
  }
  if (pix) {
    pix.width = 1;
    pix.height = 1;
  }
  bakeGrain(disc, 103, (d.grain ?? 0.1) * 0.8);
  // the static light
  const sheen = makeCanvas(size, size);
  const sctx = sheen?.getContext('2d') as Ctx | null;
  if (sheen && sctx) {
    sctx.setTransform(k, 0, 0, k, size / 2, size / 2);
    drawSheen(sctx, { R, ...d.sheen(p), ...(hasPhoto ? { holo: Math.min(0.2, d.sheen(p).holo) } : {}) });
  }
  const out: RiriCaseDisc = { disc, sheen: sheen ?? null, half, k };
  if (discCache.size > 4) discCache.delete(discCache.keys().next().value as string);
  discCache.set(key, out);
  return out;
}

/** Test hook / memory: drop every cached case bitmap. */
export function clearRiriCaseCaches() {
  caseCache.clear();
  discCache.clear();
}
