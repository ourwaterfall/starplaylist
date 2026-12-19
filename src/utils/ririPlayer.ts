/**
 * "riri v1" artwork: the clear top-down CD player ("Discman"), a "Basic CD case" (jewel case)
 * alternative, the spinning disc and the white ornaments.
 *
 * Everything is drawn ONCE into cached canvases (per player / tint / pixel scale, per photo), the
 * colour grade is applied once with a per-pixel lookup table, and a frame only composites a few
 * bitmaps (back, rotated disc, lid, ornament). Nothing here runs per frame except `drawImage`.
 *
 * Geometry is in the 1920x1080 design space of ririStyle.ts, measured on a median of 120
 * camera-stabilised frames of the reference (the spinning disc averages out, the static player stays
 * sharp): body 1001..1637 x 232..852 with a rounded top-right corner and a semicircular notch on the
 * right wall, a hinge rail with tabs left of it, two bright edges on every wall (outer edge + inner
 * lip), a translucent shutter panel over the lower-left of the disc, a coloured label in the
 * bottom-left corner behind the disc, screw holes on the top / bottom walls, an LED hole top right.
 * Disc: centre (1333, 537), r 292; hole r 9, silver hub r 15-68, black clamp ring r 70-132 with a
 * bright ring at 114, the picture r 134-280, a bright edge ring at 280, a dark clear rim to 292.
 * No brand logos or text are drawn.
 */
import type { RiriOrnament, RiriPlayerStyle, RiriSettings, RiriTint } from '../types/studio';
import { RIRI_DISC } from './ririStyle';

export type AnyCanvas = HTMLCanvasElement;
type Ctx = CanvasRenderingContext2D;

/** Region of design space the player bitmaps cover. */
export const RIRI_ART_BOX = { x: 950, y: 200, w: 720, h: 690 };
/** Body of the Discman (design px). */
export const RIRI_BODY = { x: 1001, y: 232, w: 636, h: 620 };

function makeCanvas(w: number, h: number): AnyCanvas | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

// ---- Tint lookup tables -----------------------------------------------------------------------

type RGB = [number, number, number];

function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
}

/** Piecewise-linear luma -> colour ramp. */
function ramp(stops: Array<[number, RGB]>): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    let j = 0;
    while (j < stops.length - 2 && v > stops[j + 1][0]) j++;
    const [a, ca] = stops[j];
    const [b, cb] = stops[j + 1];
    const k = Math.max(0, Math.min(1, (v - a) / Math.max(1e-6, b - a)));
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = ca[c] + (cb[c] - ca[c]) * k;
  }
  return lut;
}

/**
 * Colour ramp per tint. Purple is sampled on the reference (body 80/44/74, disc 109/93/120,
 * label 216/202/216, edges near white with a lilac cast); gold/sepia on clip 2; mono on clip 3.
 * 'none' returns null (keep the art neutral and the photo in its own colours).
 */
export function tintRamp(tint: RiriTint, custom = '#B07CC6'): Uint8ClampedArray | null {
  switch (tint) {
    case 'purple':
      return ramp([
        [0, [0, 0, 0]],
        [0.1, [16, 5, 16]],
        [0.2, [52, 22, 50]],
        [0.3, [78, 40, 72]],
        [0.45, [110, 92, 122]],
        [0.75, [196, 176, 204]],
        [0.9, [232, 220, 236]],
        [1, [252, 246, 255]],
      ]);
    case 'gold':
      return ramp([
        [0, [0, 0, 0]],
        [0.14, [34, 18, 4]],
        [0.32, [96, 58, 16]],
        [0.52, [176, 118, 48]],
        [0.75, [232, 186, 112]],
        [0.9, [250, 226, 176]],
        [1, [255, 250, 236]],
      ]);
    case 'mono-red':
      // clip 3: dark clear plastic, bright edges, white hub
      return ramp([
        [0, [0, 0, 0]],
        [0.25, [16, 16, 16]],
        [0.5, [104, 104, 104]],
        [0.8, [226, 226, 226]],
        [1, [255, 255, 255]],
      ]);
    case 'custom': {
      const c = hexToRgb(custom);
      const dark: RGB = [c[0] * 0.35, c[1] * 0.35, c[2] * 0.35];
      const light: RGB = [c[0] + (255 - c[0]) * 0.8, c[1] + (255 - c[1]) * 0.8, c[2] + (255 - c[2]) * 0.8];
      return ramp([
        [0, [0, 0, 0]],
        [0.3, dark],
        [0.55, c],
        [0.85, light],
        [1, [255, 255, 255]],
      ]);
    }
    default:
      return null;
  }
}

/** Grades a canvas in place: luma through the ramp (alpha kept). */
function applyRamp(c: AnyCanvas, lut: Uint8ClampedArray | null, contrast = 0) {
  const ctx = c.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings) as Ctx | null;
  if (!ctx) return;
  let img: ImageData;
  try {
    img = ctx.getImageData(0, 0, c.width, c.height);
  } catch {
    return;
  }
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    let y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (contrast) y = Math.max(0, Math.min(255, (y - 128) * (1 + contrast) + 128));
    if (lut) {
      const k = Math.round(y) * 3;
      d[i] = lut[k];
      d[i + 1] = lut[k + 1];
      d[i + 2] = lut[k + 2];
    } else if (contrast) {
      const g = y / Math.max(1, 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      d[i] = Math.min(255, d[i] * g);
      d[i + 1] = Math.min(255, d[i + 1] * g);
      d[i + 2] = Math.min(255, d[i + 2] * g);
    }
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * The reference's picture looks edge-enhanced (bright outlines, crushed mid shadows): luma local
 * contrast = luma + amount * (luma - blurred luma), then a gentle S-curve. Runs once per photo.
 */
function enhancePicture(c: AnyCanvas, amount = 1.4) {
  const ctx = c.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings) as Ctx | null;
  if (!ctx) return;
  const w = c.width;
  const h = c.height;
  let img: ImageData;
  try {
    img = ctx.getImageData(0, 0, w, h);
  } catch {
    return;
  }
  const d = img.data;
  const L = new Float32Array(w * h);
  for (let i = 0, p = 0; p < L.length; i += 4, p++) L[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  // separable box blur, radius ~ 0.6% of the size, two passes
  const r = Math.max(1, Math.round(Math.min(w, h) * 0.006));
  const tmp = new Float32Array(w * h);
  const B = new Float32Array(w * h);
  const box = (src: Float32Array, dst: Float32Array, horiz: boolean) => {
    const n = horiz ? w : h;
    const m = horiz ? h : w;
    for (let j = 0; j < m; j++) {
      let acc = 0;
      const idx = (k: number) => (horiz ? j * w + k : k * w + j);
      for (let k = -r; k <= r; k++) acc += src[idx(Math.min(n - 1, Math.max(0, k)))];
      for (let k = 0; k < n; k++) {
        dst[idx(k)] = acc / (2 * r + 1);
        acc += src[idx(Math.min(n - 1, k + r + 1))] - src[idx(Math.max(0, k - r))];
      }
    }
  };
  box(L, tmp, true);
  box(tmp, B, false);
  for (let i = 0, p = 0; p < L.length; i += 4, p++) {
    let y = L[p] + amount * (L[p] - B[p]);
    y = Math.max(0, Math.min(255, y));
    // S-curve
    const v = y / 255;
    const s = v < 0.5 ? 2 * v * v : 1 - 2 * (1 - v) * (1 - v);
    const y2 = 255 * (0.45 * v + 0.55 * s);
    const g = y2 / Math.max(1, L[p]);
    d[i] = Math.min(255, d[i] * g);
    d[i + 1] = Math.min(255, d[i + 1] * g);
    d[i + 2] = Math.min(255, d[i + 2] * g);
  }
  ctx.putImageData(img, 0, 0);
}

// ---- Small drawing helpers (all in design px; caller set the transform) ---------------------

const g = (v: number, a = 1) => `rgba(${v},${v},${v},${a})`;

function circle(ctx: Ctx, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

function ringStroke(ctx: Ctx, x: number, y: number, r: number, color: string, lw: number) {
  circle(ctx, x, y, r);
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.stroke();
}

/** Moulded screw boss: dark hole, bright rim, a second faint rim (double edge). */
function screwHole(ctx: Ctx, x: number, y: number, r: number, bright = 235) {
  circle(ctx, x, y, r * 1.45);
  ctx.fillStyle = g(70, 0.55);
  ctx.fill();
  ringStroke(ctx, x, y, r * 1.45, g(bright, 0.55), 1.2);
  circle(ctx, x, y, r);
  ctx.fillStyle = g(8);
  ctx.fill();
  ringStroke(ctx, x, y, r, g(bright), 2.2);
  ringStroke(ctx, x - r * 0.12, y - r * 0.12, r * 0.55, g(bright, 0.35), 1);
}

function roundRectPath(ctx: Ctx, x: number, y: number, w: number, h: number, r: number | [number, number, number, number]) {
  const [tl, tr, br, bl] = Array.isArray(r) ? r : [r, r, r, r];
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

/** Discman body outline: rounded top-right corner, semicircular notch in the right wall. */
function discmanBodyPath(ctx: Ctx, inset = 0) {
  const { x, y, w, h } = RIRI_BODY;
  const x0 = x + inset;
  const y0 = y + inset;
  const x1 = x + w - inset;
  const y1 = y + h - inset;
  const rTR = 24 - inset * 0.6;
  const notchY = 300;
  const notchR = 15 - inset * 0.3;
  ctx.beginPath();
  ctx.moveTo(x0 + 6, y0);
  ctx.lineTo(x1 - rTR, y0);
  ctx.arcTo(x1, y0, x1, y0 + rTR, rTR);
  ctx.lineTo(x1, notchY - notchR);
  ctx.arc(x1, notchY, notchR, -Math.PI / 2, Math.PI / 2, true);
  ctx.lineTo(x1, y1 - 6);
  ctx.arcTo(x1, y1, x1 - 6, y1, 6);
  ctx.lineTo(x0 + 6, y1);
  ctx.arcTo(x0, y1, x0, y1 - 6, 6);
  ctx.lineTo(x0, y0 + 6);
  ctx.arcTo(x0, y0, x0 + 6, y0, 6);
  ctx.closePath();
}

// ---- Discman: back (behind the disc) ----------------------------------------------------------

function drawDiscmanBack(ctx: Ctx) {
  const { x, y, w, h } = RIRI_BODY;
  const { cx, cy } = RIRI_DISC;

  // hinge rail (left of the body), with tabs
  ctx.fillStyle = g(14);
  roundRectPath(ctx, 984, 258, 20, 578, 3);
  ctx.fill();
  ctx.strokeStyle = g(120, 0.8);
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(991, 266);
  ctx.lineTo(991, 828);
  ctx.strokeStyle = g(70, 0.8);
  ctx.lineWidth = 1;
  ctx.stroke();
  for (const [ty, th] of [
    [380, 46],
    [470, 34],
    [590, 44],
    [690, 30],
  ] as Array<[number, number]>) {
    ctx.fillStyle = g(34);
    roundRectPath(ctx, 976, ty, 30, th, 3);
    ctx.fill();
    ctx.strokeStyle = g(170, 0.85);
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }

  // body: translucent moulded plastic
  discmanBodyPath(ctx);
  const body = ctx.createLinearGradient(x, y, x + w, y + h);
  body.addColorStop(0, g(52));
  body.addColorStop(0.5, g(46));
  body.addColorStop(1, g(56));
  ctx.fillStyle = body;
  ctx.fill();

  // walls: top band and bottom band read lighter (thicker plastic)
  ctx.save();
  discmanBodyPath(ctx);
  ctx.clip();
  ctx.fillStyle = g(50);
  ctx.fillRect(x, y, w, 42);
  ctx.fillStyle = g(132);
  ctx.fillRect(x, 816, w, 40);
  // bottom wall moulding: darker recesses between bosses
  ctx.fillStyle = g(92);
  ctx.fillRect(x + 6, 826, w - 12, 20);
  // right wall
  ctx.fillStyle = g(40);
  ctx.fillRect(x + w - 26, y, 26, h);
  for (const [lx, ly, lr, la] of [
    [x + 30, y + 30, 460, 0.85],
    [x + w - 20, y + 20, 260, 0.6],
    [x + 20, y + h - 20, 300, 0.5],
  ] as Array<[number, number, number, number]>) {
    const lit = ctx.createRadialGradient(lx, ly, 10, lx, ly, lr);
    lit.addColorStop(0, g(150, la));
    lit.addColorStop(1, g(150, 0));
    ctx.fillStyle = lit;
    ctx.fillRect(x, y, w, h);
  }
  // left section behind the shutter: darker
  const lg = ctx.createLinearGradient(x, 0, x + 260, 0);
  lg.addColorStop(0, g(62));
  lg.addColorStop(1, g(50));
  ctx.fillStyle = lg;
  ctx.fillRect(x, 440, 250, 380);

  // disc well (dark), with the bright lip of the well
  circle(ctx, cx, cy, 300);
  ctx.fillStyle = g(24);
  ctx.fill();
  ringStroke(ctx, cx, cy, 300, g(150, 0.9), 2);
  ringStroke(ctx, cx, cy, 306, g(90, 0.6), 1.2);

  // mechanism hints, upper-left (moulded ribs and a slot)
  ctx.strokeStyle = g(150, 0.7);
  ctx.lineWidth = 1.4;
  for (const [ax, ay, bx, by] of [
    [1006, 300, 1060, 300],
    [1006, 330, 1040, 330],
    [1030, 290, 1030, 440],
    [1060, 300, 1060, 380],
    [1006, 410, 1040, 410],
  ]) {
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }
  roundRectPath(ctx, 1012, 348, 14, 50, 4);
  ctx.stroke();

  // right-wall slots
  ctx.strokeStyle = g(170, 0.8);
  roundRectPath(ctx, 1606, 352, 12, 60, 5);
  ctx.stroke();
  roundRectPath(ctx, 1608, 640, 10, 36, 4);
  ctx.stroke();
  ctx.restore();

  // screw holes and bosses
  screwHole(ctx, 1046, 256, 13);
  screwHole(ctx, 1094, 262, 16);
  screwHole(ctx, 1572, 254, 13);
  screwHole(ctx, 1572, 302, 14);
  screwHole(ctx, 1612, 440, 7);
  screwHole(ctx, 1612, 700, 8);
  for (const [bx, by, br] of [
    [1046, 830, 13],
    [1094, 830, 14],
    [1144, 828, 12],
    [1190, 830, 10],
    [1236, 828, 8],
    [1520, 806, 9],
    [1562, 790, 12],
    [1604, 792, 9],
  ] as Array<[number, number, number]>) {
    screwHole(ctx, bx, by, br, 225);
  }
  // small round pips along the top wall
  for (const px of [1160, 1260, 1460]) {
    circle(ctx, px, 246, 5);
    ctx.strokeStyle = g(190, 0.8);
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }
}

// ---- Discman: front (the transparent lid over the disc) --------------------------------------

function drawDiscmanFront(ctx: Ctx) {
  const { x, w } = RIRI_BODY;
  const { cx, cy } = RIRI_DISC;
  // label printed on the shutter (over the disc edge), bottom-left, with a doodle planet (no text / logos)
  ctx.save();
  ctx.globalAlpha = 0.8;
  roundRectPath(ctx, 1036, 694, 190, 100, 3);
  const lab = ctx.createLinearGradient(1036, 694, 1226, 794);
  lab.addColorStop(0, g(190));
  lab.addColorStop(0.6, g(215));
  lab.addColorStop(1, g(160, 0.4));
  ctx.fillStyle = lab;
  ctx.fill();
  ctx.clip();
  // screen-door print texture
  ctx.fillStyle = g(120, 0.35);
  for (let yy = 696; yy < 794; yy += 4) ctx.fillRect(1036, yy, 190, 1.3);
  for (let xx = 1038; xx < 1226; xx += 5) ctx.fillRect(xx, 694, 1, 100);
  // darker strip along the bottom where a name would print (left blank on purpose)
  ctx.fillStyle = g(110, 0.55);
  ctx.fillRect(1036, 762, 190, 32);
  ctx.restore();
  // planet doodle (white, over the label's right end)
  ctx.save();
  circle(ctx, 1178, 758, 14);
  ctx.fillStyle = g(245);
  ctx.fill();
  ringStroke(ctx, 1178, 758, 14, g(80), 1.4);
  ctx.beginPath();
  ctx.ellipse(1178, 760, 30, 8, -0.22, -0.1, Math.PI + 0.1);
  ctx.strokeStyle = g(250);
  ctx.lineWidth = 3;
  ctx.stroke();
  circle(ctx, 1186, 735, 7);
  ctx.fillStyle = g(235);
  ctx.fill();
  ringStroke(ctx, 1186, 735, 7, g(110), 1.2);
  ctx.restore();

  // translucent shutter panel over the lower-left of the disc (rounded top-right corner)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(1000, 446);
  ctx.lineTo(1226, 446);
  ctx.arcTo(1244, 446, 1244, 464, 18);
  ctx.lineTo(1244, 798);
  ctx.lineTo(1000, 798);
  ctx.closePath();
  ctx.fillStyle = g(200, 0.12);
  ctx.fill();
  ctx.strokeStyle = g(245, 0.85);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
  // inner edge of the shutter (double edge)
  ctx.beginPath();
  ctx.moveTo(1004, 452);
  ctx.lineTo(1224, 452);
  ctx.arcTo(1238, 452, 1238, 466, 14);
  ctx.lineTo(1238, 792);
  ctx.strokeStyle = g(200, 0.4);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // shutter step reaching to the hinge
  ctx.beginPath();
  ctx.moveTo(972, 446);
  ctx.lineTo(1000, 446);
  ctx.moveTo(972, 438);
  ctx.lineTo(1000, 438);
  ctx.strokeStyle = g(230, 0.8);
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // double bright edges: outer outline + inner lip of every wall
  discmanBodyPath(ctx);
  ctx.strokeStyle = g(250);
  ctx.lineWidth = 2.6;
  ctx.stroke();
  discmanBodyPath(ctx, 5);
  ctx.strokeStyle = g(210, 0.55);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + 40, 274);
  ctx.lineTo(cx - 170, 274);
  ctx.moveTo(cx + 170, 274);
  ctx.lineTo(x + w - 30, 274);
  ctx.strokeStyle = g(245, 0.9);
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + 8, 816);
  ctx.lineTo(x + w - 8, 816);
  ctx.strokeStyle = g(255);
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + w - 26, 320);
  ctx.lineTo(x + w - 26, 806);
  ctx.strokeStyle = g(220, 0.8);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.lineCap = 'butt';

  // disc well lip over the disc edge: thin bright ring
  ringStroke(ctx, cx, cy, 295, g(220, 0.45), 1.3);

  // soft lid reflections: a broad diagonal sheen and a small specular streak
  ctx.save();
  discmanBodyPath(ctx);
  ctx.clip();
  const sheen = ctx.createLinearGradient(1080, 260, 1540, 820);
  sheen.addColorStop(0, g(255, 0));
  sheen.addColorStop(0.36, g(255, 0));
  sheen.addColorStop(0.44, g(255, 0.09));
  sheen.addColorStop(0.5, g(255, 0.02));
  sheen.addColorStop(0.62, g(255, 0));
  sheen.addColorStop(1, g(255, 0));
  ctx.fillStyle = sheen;
  ctx.fillRect(x, 232, w, 620);
  ctx.beginPath();
  ctx.arc(cx, cy, 262, Math.PI * 1.08, Math.PI * 1.3);
  ctx.strokeStyle = g(255, 0.22);
  ctx.lineWidth = 7;
  ctx.stroke();
  ctx.restore();
}

/** Iridescent rim at the top of the disc (gold -> pink -> teal), drawn in colour after the grade. */
function drawRimIridescence(ctx: Ctx, alpha: number) {
  const { cx, cy } = RIRI_DISC;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const grad = ctx.createLinearGradient(cx - 260, cy - 290, cx + 260, cy - 290);
  grad.addColorStop(0, `rgba(255,190,90,0)`);
  grad.addColorStop(0.2, `rgba(255,190,90,${0.75 * alpha})`);
  grad.addColorStop(0.45, `rgba(255,150,170,${0.6 * alpha})`);
  grad.addColorStop(0.7, `rgba(120,230,220,${0.45 * alpha})`);
  grad.addColorStop(1, `rgba(140,160,255,0)`);
  ctx.beginPath();
  ctx.arc(cx, cy, 288, Math.PI * 1.12, Math.PI * 1.88);
  ctx.strokeStyle = grad;
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 281, Math.PI * 1.2, Math.PI * 1.8);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

// ---- Basic CD case (jewel case) ---------------------------------------------------------------

/** Jewel case: 142x125 mm, top-down, hinge spine on the left, disc tray inside. */
export const RIRI_JEWEL = { x: 996, y: 238, w: 650, h: 600 };

function drawJewelBack(ctx: Ctx) {
  const { x, y, w, h } = RIRI_JEWEL;
  const { cx, cy } = RIRI_DISC;
  // tray (black plastic) under the clear lid
  roundRectPath(ctx, x + 30, y + 6, w - 36, h - 12, 8);
  ctx.fillStyle = g(22);
  ctx.fill();
  ctx.strokeStyle = g(130, 0.8);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // tray finger notches left/right of the disc
  for (const nx of [x + 44, x + w - 16]) {
    ctx.beginPath();
    ctx.ellipse(nx, cy, 10, 46, 0, 0, Math.PI * 2);
    ctx.fillStyle = g(40);
    ctx.fill();
    ctx.strokeStyle = g(160, 0.7);
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  // tray's disc seat
  circle(ctx, cx, cy, 298);
  ctx.fillStyle = g(30);
  ctx.fill();
  ringStroke(ctx, cx, cy, 298, g(140, 0.8), 1.6);
  // corner ribs
  ctx.strokeStyle = g(120, 0.6);
  ctx.lineWidth = 1.2;
  for (const [ax, ay] of [
    [x + 40, y + 16],
    [x + w - 20, y + 16],
    [x + 40, y + h - 16],
    [x + w - 20, y + h - 16],
  ]) {
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax + (ax < cx ? 46 : -46), ay + (ay < cy ? 46 : -46));
    ctx.stroke();
  }
}

function drawJewelFront(ctx: Ctx) {
  const { x, y, w, h } = RIRI_JEWEL;
  const { cx, cy } = RIRI_DISC;
  // the "rosette" hub teeth that hold the disc (over the hub, static)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a - 0.12) * 20, cy + Math.sin(a - 0.12) * 20);
    ctx.lineTo(cx + Math.cos(a) * 34, cy + Math.sin(a) * 34);
    ctx.lineTo(cx + Math.cos(a + 0.12) * 20, cy + Math.sin(a + 0.12) * 20);
    ctx.strokeStyle = g(235, 0.8);
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  ringStroke(ctx, cx, cy, 36, g(220, 0.6), 1.2);
  // clear lid
  roundRectPath(ctx, x, y, w, h, 7);
  ctx.fillStyle = g(220, 0.07);
  ctx.fill();
  ctx.strokeStyle = g(250);
  ctx.lineWidth = 2.6;
  ctx.stroke();
  roundRectPath(ctx, x + 6, y + 6, w - 12, h - 12, 5);
  ctx.strokeStyle = g(210, 0.5);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // spine + hinge knuckles on the left
  ctx.fillStyle = g(200, 0.18);
  ctx.fillRect(x, y, 26, h);
  ctx.beginPath();
  ctx.moveTo(x + 26, y + 4);
  ctx.lineTo(x + 26, y + h - 4);
  ctx.strokeStyle = g(240, 0.85);
  ctx.lineWidth = 2;
  ctx.stroke();
  for (const ky of [y + 2, y + h - 40]) {
    roundRectPath(ctx, x - 8, ky, 30, 38, 6);
    ctx.fillStyle = g(120, 0.5);
    ctx.fill();
    ctx.strokeStyle = g(245, 0.9);
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  // lid tabs on the right edge
  for (const ty of [y + 40, y + h - 70]) {
    roundRectPath(ctx, x + w - 4, ty, 8, 30, 3);
    ctx.strokeStyle = g(240, 0.8);
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  // lid reflections
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 7);
  ctx.clip();
  const sheen = ctx.createLinearGradient(x + 80, y, x + w - 80, y + h);
  sheen.addColorStop(0, g(255, 0));
  sheen.addColorStop(0.3, g(255, 0));
  sheen.addColorStop(0.38, g(255, 0.12));
  sheen.addColorStop(0.44, g(255, 0.02));
  sheen.addColorStop(0.7, g(255, 0));
  sheen.addColorStop(0.76, g(255, 0.07));
  sheen.addColorStop(0.8, g(255, 0));
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

// ---- Player art cache -------------------------------------------------------------------------

export interface RiriPlayerArt {
  back: AnyCanvas;
  front: AnyCanvas;
  /** Pixels per design px the bitmaps were drawn at. */
  k: number;
}

const artCache = new Map<string, RiriPlayerArt>();

function tintKey(s: Pick<RiriSettings, 'tint' | 'tintColor'>) {
  return s.tint === 'custom' ? `custom:${s.tintColor}` : s.tint;
}

/** Quantised bitmap scale so tiny camera / resize changes never redraw. */
export function artScale(pxPerDesign: number): number {
  return Math.max(0.25, Math.min(2, Math.ceil(pxPerDesign * 8) / 8));
}

export function getRiriPlayerArt(
  player: RiriPlayerStyle,
  s: Pick<RiriSettings, 'tint' | 'tintColor'>,
  pxPerDesign: number
): RiriPlayerArt | null {
  const k = artScale(pxPerDesign);
  const key = `${player}|${tintKey(s)}|${k}`;
  const hit = artCache.get(key);
  if (hit) return hit;
  const W = RIRI_ART_BOX.w * k;
  const H = RIRI_ART_BOX.h * k;
  const back = makeCanvas(W, H);
  const front = makeCanvas(W, H);
  if (!back || !front) return null;
  const lut = tintRamp(s.tint, s.tintColor);
  for (const [c, fn] of [
    [back, player === 'jewel' ? drawJewelBack : drawDiscmanBack],
    [front, player === 'jewel' ? drawJewelFront : drawDiscmanFront],
  ] as Array<[AnyCanvas, (ctx: Ctx) => void]>) {
    const ctx = c.getContext('2d') as Ctx | null;
    if (!ctx) return null;
    ctx.setTransform(k, 0, 0, k, -RIRI_ART_BOX.x * k, -RIRI_ART_BOX.y * k);
    fn(ctx);
    // the reference's edge-enhanced look (bright outlines on moulded plastic), once
    if (c === back) enhancePicture(c, 0.9);
    applyRamp(c, lut);
  }
  // colour accents drawn after the grade
  const bctx = back.getContext('2d') as Ctx;
  const fctx = front.getContext('2d') as Ctx;
  bctx.setTransform(k, 0, 0, k, -RIRI_ART_BOX.x * k, -RIRI_ART_BOX.y * k);
  fctx.setTransform(k, 0, 0, k, -RIRI_ART_BOX.x * k, -RIRI_ART_BOX.y * k);
  if (player === 'discman') {
    drawRimIridescence(fctx, s.tint === 'mono-red' ? 1 : 0.8);
    if (s.tint === 'mono-red') {
      // clip 3: red glow along the hinge wall, red label, red LED
      bctx.save();
      bctx.globalCompositeOperation = 'source-atop';
      const rg = bctx.createLinearGradient(980, 0, 1050, 0);
      rg.addColorStop(0, 'rgba(255,20,20,0.6)');
      rg.addColorStop(1, 'rgba(255,20,20,0)');
      bctx.fillStyle = rg;
      bctx.fillRect(975, 250, 80, 600);
      bctx.restore();
      fctx.save();
      fctx.globalCompositeOperation = 'source-atop';
      const lr = fctx.createLinearGradient(1036, 0, 1226, 0);
      lr.addColorStop(0, 'rgba(235,25,45,0.85)');
      lr.addColorStop(0.6, 'rgba(235,25,45,0.55)');
      lr.addColorStop(1, 'rgba(235,25,45,0)');
      fctx.fillStyle = lr;
      fctx.fillRect(1036, 694, 190, 100);
      fctx.restore();
    }
    // LED in the hole at top right (red in clip 3, a soft tinted glint otherwise)
    const led = s.tint === 'mono-red' ? 'rgba(255,40,40,1)' : s.tint === 'none' ? 'rgba(255,90,90,0.9)' : 'rgba(255,255,255,0.5)';
    fctx.save();
    const lg = fctx.createRadialGradient(1572, 302, 0, 1572, 302, 16);
    lg.addColorStop(0, led);
    lg.addColorStop(0.5, led.replace(/[\d.]+\)$/, '0.4)'));
    lg.addColorStop(1, 'rgba(255,0,0,0)');
    fctx.fillStyle = lg;
    circle(fctx, 1572, 302, 16);
    fctx.fill();
    fctx.restore();
    if (s.tint === 'none') {
      // neutral grade: give the label a pink print like the reference
      fctx.save();
      fctx.globalCompositeOperation = 'source-atop';
      fctx.fillStyle = 'rgba(240,90,170,0.55)';
      fctx.fillRect(1036, 694, 150, 100);
      fctx.restore();
    }
  }
  if (artCache.size > 8) artCache.delete(artCache.keys().next().value as string);
  const art = { back, front, k };
  artCache.set(key, art);
  return art;
}

// ---- Disc ---------------------------------------------------------------------------------------

export interface RiriDiscSource {
  id: string;
  image: CanvasImageSource & { width: number; height: number };
}

const discCache = new Map<string, AnyCanvas>();

/** Ring radii of the disc (design px). */
export const RIRI_DISC_RINGS = { hole: 9, hubIn: 15, hub: 68, clampOut: 132, picOut: 280, rim: 292 };

function drawDiscStructure(ctx: Ctx, R: number, hasPicture: boolean) {
  const { hole, hub, clampOut, picOut, rim } = RIRI_DISC_RINGS;
  // dark clear rim band with thin rings
  circle(ctx, 0, 0, rim);
  ctx.fillStyle = g(70, 0.45);
  ctx.fill();
  for (const [r, v, lw] of [
    [rim - 1, 150, 1.4],
    [rim - 5, 95, 1],
    [rim - 9, 120, 1],
  ] as Array<[number, number, number]>) ringStroke(ctx, 0, 0, r, g(v), lw);
  if (!hasPicture) {
    // plain disc: silver data area with soft concentric banding
    circle(ctx, 0, 0, picOut);
    const rad = ctx.createRadialGradient(0, 0, clampOut, 0, 0, picOut);
    rad.addColorStop(0, g(150));
    rad.addColorStop(0.5, g(190));
    rad.addColorStop(1, g(130));
    ctx.fillStyle = rad;
    ctx.fill();
    // soft light sweep (the way a CD catches light): conic where supported
    const anyCtx = ctx as Ctx & { createConicGradient?: (a: number, x: number, y: number) => CanvasGradient };
    if (typeof anyCtx.createConicGradient === 'function') {
      const cg = anyCtx.createConicGradient(-0.4, 0, 0);
      const stops: Array<[number, number, number]> = [
        [0, 250, 0.5], [0.08, 150, 0.1], [0.25, 60, 0.35], [0.42, 150, 0.1], [0.5, 245, 0.45], [0.58, 150, 0.1], [0.75, 70, 0.3], [0.92, 150, 0.1], [1, 250, 0.5],
      ];
      for (const [o, v, al] of stops) cg.addColorStop(o, g(v, al));
      circle(ctx, 0, 0, picOut);
      ctx.fillStyle = cg;
      ctx.fill();
    }
    for (let r = clampOut + 10; r < picOut; r += 14) ringStroke(ctx, 0, 0, r, g(110, 0.18), 1);
  }
  ringStroke(ctx, 0, 0, picOut, g(205), 1.8);
  // clamp ring: black with a bright ring at 114 and an edge at 130
  circle(ctx, 0, 0, clampOut);
  ctx.fillStyle = g(3);
  ctx.fill();
  ringStroke(ctx, 0, 0, clampOut - 1, g(90), 1.6);
  ringStroke(ctx, 0, 0, 114, g(175), 2.2);
  ringStroke(ctx, 0, 0, 96, g(26), 3);
  ringStroke(ctx, 0, 0, 72, g(60), 1.4);
  // silver hub with a sparkly brushed texture
  circle(ctx, 0, 0, hub);
  const hg = ctx.createRadialGradient(-14, -18, 4, 0, 0, hub);
  hg.addColorStop(0, g(215));
  hg.addColorStop(0.6, g(180));
  hg.addColorStop(1, g(160));
  ctx.fillStyle = hg;
  ctx.fill();
  // deterministic speckle
  let seed = 1337;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < 1400; i++) {
    const a = rnd() * Math.PI * 2;
    const r = 16 + rnd() * (hub - 18);
    ctx.fillStyle = g(rnd() < 0.5 ? 70 : 255, 0.55);
    ctx.fillRect(Math.cos(a) * r, Math.sin(a) * r, 1.4 + rnd() * 1.4, 1.4 + rnd() * 1.4);
  }
  ringStroke(ctx, 0, 0, hub, g(250), 2);
  ringStroke(ctx, 0, 0, hub - 8, g(120, 0.7), 1.4);
  ringStroke(ctx, 0, 0, 46, g(245), 1.6);
  ringStroke(ctx, 0, 0, 44, g(90, 0.6), 1.2);
  ringStroke(ctx, 0, 0, 24, g(160, 0.8), 1.2);
  circle(ctx, 0, 0, hole);
  ctx.fillStyle = g(0);
  ctx.fill();
  ringStroke(ctx, 0, 0, hole + 1, g(120), 1.2);
  void R;
}

/**
 * The disc bitmap (unrotated): the user's picture cover-cropped into the ring between the clamp ring
 * and the outer edge, graded with the player's tint. Drawn once per photo / tint / scale.
 */
export function getRiriDisc(src: RiriDiscSource | null, s: Pick<RiriSettings, 'tint' | 'tintColor'>, pxPerDesign: number): AnyCanvas | null {
  const k = artScale(pxPerDesign);
  const key = `${src?.id ?? 'plain'}|${tintKey(s)}|${k}`;
  const hit = discCache.get(key);
  if (hit) return hit;
  const R = RIRI_DISC_RINGS.rim;
  const size = Math.ceil(2 * R * k) + 4;
  const c = makeCanvas(size, size);
  if (!c) return null;
  const ctx = c.getContext('2d') as Ctx | null;
  if (!ctx) return null;
  const lut = tintRamp(s.tint, s.tintColor);
  if (src && src.image.width > 0 && src.image.height > 0) {
    // picture layer first (cover crop to the disc's square), enhanced + graded on its own
    const pic = makeCanvas(size, size);
    const pctx = pic?.getContext('2d') as Ctx | null;
    if (pic && pctx) {
      const iw = src.image.width;
      const ih = src.image.height;
      const sq = Math.min(iw, ih);
      pctx.imageSmoothingQuality = 'high';
      try {
        pctx.drawImage(src.image, (iw - sq) / 2, (ih - sq) / 2, sq, sq, 0, 0, size, size);
      } catch {
        // unreadable source: plain disc below
      }
      enhancePicture(pic, 1.3);
      applyRamp(pic, lut);
      ctx.save();
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, RIRI_DISC_RINGS.picOut * k, 0, Math.PI * 2);
      ctx.arc(size / 2, size / 2, RIRI_DISC_RINGS.clampOut * k, 0, Math.PI * 2, true);
      ctx.clip('evenodd');
      ctx.drawImage(pic, 0, 0);
      ctx.restore();
      pic.width = 1;
      pic.height = 1;
    }
  }
  // structure on a separate layer (graded) so the picture is never ramped twice
  const st = makeCanvas(size, size);
  const sctx = st?.getContext('2d') as Ctx | null;
  if (st && sctx) {
    sctx.setTransform(k, 0, 0, k, size / 2, size / 2);
    const hasPic = Boolean(src);
    drawDiscStructure(sctx, R, hasPic);
    if (hasPic) {
      // punch the picture ring back out of the structure
      sctx.globalCompositeOperation = 'destination-out';
      sctx.beginPath();
      sctx.arc(0, 0, RIRI_DISC_RINGS.picOut - 1.3, 0, Math.PI * 2);
      sctx.arc(0, 0, RIRI_DISC_RINGS.clampOut + 0.5, 0, Math.PI * 2, true);
      sctx.fill('evenodd');
      sctx.globalCompositeOperation = 'source-over';
    }
    applyRamp(st, lut);
    ctx.drawImage(st, 0, 0);
    st.width = 1;
    st.height = 1;
  }
  if (discCache.size > 6) discCache.delete(discCache.keys().next().value as string);
  discCache.set(key, c);
  return c;
}

// ---- Ornaments (white, soft glow; not tinted, as in the reference) ----------------------------

export interface RiriOrnamentArt {
  canvas: AnyCanvas;
  /** Design-space origin of the bitmap. */
  x: number;
  y: number;
  k: number;
}

const ornCache = new Map<string, RiriOrnamentArt>();

function scroll(ctx: Ctx, x: number, y: number, s: number, dir: 1 | -1) {
  // a small C-scroll with a curl
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.bezierCurveTo(x + dir * 18 * s, y - 14 * s, x + dir * 40 * s, y - 8 * s, x + dir * 42 * s, y + 2 * s);
  ctx.bezierCurveTo(x + dir * 44 * s, y + 12 * s, x + dir * 30 * s, y + 14 * s, x + dir * 27 * s, y + 5 * s);
  ctx.bezierCurveTo(x + dir * 25 * s, y - 1 * s, x + dir * 33 * s, y - 2 * s, x + dir * 34 * s, y + 3 * s);
  ctx.stroke();
}

function dot(ctx: Ctx, x: number, y: number, r: number) {
  circle(ctx, x, y, r);
  ctx.fill();
}

function drawOrnate(ctx: Ctx) {
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineCap = 'round';
  // top: line with end dots and an 8-petal flower, scrolls either side (y ~ 176)
  const ty = 176;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(996, ty);
  ctx.lineTo(1624, ty - 14);
  ctx.stroke();
  dot(ctx, 996, ty, 6);
  dot(ctx, 1624, ty - 14, 6);
  const fx = 1305;
  const fy = ty - 7;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    ctx.save();
    ctx.translate(fx, fy);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.ellipse(0, -21, 9, 19, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = '#000';
  dot(ctx, fx, fy, 6);
  ctx.fillStyle = '#fff';
  dot(ctx, fx, fy, 3.5);
  ctx.lineWidth = 2;
  scroll(ctx, 1250, fy - 6, 1.1, -1);
  scroll(ctx, 1206, fy - 10, 0.8, -1);
  scroll(ctx, 1360, fy - 9, 1.1, 1);
  scroll(ctx, 1404, fy - 13, 0.8, 1);
  // bottom: double line with end dots, scroll flourish below (y ~ 911-942)
  const by = 911;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(1004, by);
  ctx.lineTo(1644, by - 12);
  ctx.stroke();
  dot(ctx, 1004, by, 4);
  dot(ctx, 1644, by - 12, 4);
  for (const xx of [1020, 1030, 1620, 1630]) dot(ctx, xx, by - ((xx - 1004) / 640) * 12, 2.6);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(1064, by + 10);
  ctx.lineTo(1580, by);
  ctx.stroke();
  dot(ctx, 1064, by + 10, 3.5);
  dot(ctx, 1580, by, 3.5);
  // central flourish
  const cx = 1325;
  const cy = 940;
  ctx.lineWidth = 2.4;
  for (const dir of [-1, 1] as const) {
    ctx.beginPath();
    ctx.moveTo(cx + dir * 14, cy);
    ctx.bezierCurveTo(cx + dir * 50, cy - 22, cx + dir * 90, cy + 18, cx + dir * 120, cy - 2);
    ctx.bezierCurveTo(cx + dir * 132, cy - 12, cx + dir * 118, cy - 24, cx + dir * 108, cy - 14);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + dir * 30, cy + 6);
    ctx.bezierCurveTo(cx + dir * 46, cy + 22, cx + dir * 70, cy + 14, cx + dir * 66, cy + 4);
    ctx.stroke();
  }
  // centre shell / leaf
  ctx.beginPath();
  ctx.moveTo(cx, cy - 18);
  ctx.bezierCurveTo(cx + 18, cy - 10, cx + 16, cy + 14, cx, cy + 24);
  ctx.bezierCurveTo(cx - 16, cy + 14, cx - 18, cy - 10, cx, cy - 18);
  ctx.fill();
  ctx.fillStyle = '#000';
  for (const dx of [-6, 0, 6]) {
    ctx.beginPath();
    ctx.ellipse(cx + dx, cy - 2, 1.6, 9, dx * 0.04, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#fff';
}

function reindeer(ctx: Ctx, x: number, y: number, s: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.lineCap = 'round';
  // body
  ctx.beginPath();
  ctx.ellipse(0, 0, 30, 13, -0.1, 0, Math.PI * 2);
  ctx.fill();
  // neck + head
  ctx.beginPath();
  ctx.moveTo(18, -6);
  ctx.lineTo(32, -32);
  ctx.lineTo(42, -30);
  ctx.lineTo(28, -2);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(40, -34, 11, 6, 0.3, 0, Math.PI * 2);
  ctx.fill();
  // antlers
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(34, -38);
  ctx.lineTo(28, -60);
  ctx.moveTo(30, -50);
  ctx.lineTo(20, -58);
  ctx.moveTo(29, -55);
  ctx.lineTo(36, -66);
  ctx.moveTo(38, -38);
  ctx.lineTo(44, -60);
  ctx.moveTo(42, -52);
  ctx.lineTo(52, -58);
  ctx.moveTo(43, -57);
  ctx.lineTo(40, -68);
  ctx.stroke();
  // legs (galloping)
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.moveTo(18, 8);
  ctx.lineTo(34, 26);
  ctx.moveTo(12, 9);
  ctx.lineTo(20, 32);
  ctx.moveTo(-18, 8);
  ctx.lineTo(-34, 22);
  ctx.moveTo(-22, 6);
  ctx.lineTo(-24, 32);
  ctx.stroke();
  // tail
  ctx.beginPath();
  ctx.ellipse(-31, -6, 6, 4, -0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSleigh(ctx: Ctx) {
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  // sparkle trail from the top-left corner of the player
  let seed = 99;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < 46; i++) {
    const u = i / 45;
    const x = 996 + u * 200;
    const y = 204 - u * 6 + (rnd() - 0.5) * 18;
    ctx.globalAlpha = 0.35 + 0.65 * rnd();
    dot(ctx, x, y, 1.5 + rnd() * 3.5 * (1 - u * 0.4));
  }
  ctx.globalAlpha = 1;
  // sleigh with a rider (simple silhouette)
  ctx.beginPath();
  ctx.moveTo(1200, 150);
  ctx.lineTo(1214, 196);
  ctx.lineTo(1290, 196);
  ctx.quadraticCurveTo(1318, 194, 1314, 172);
  ctx.lineTo(1300, 176);
  ctx.lineTo(1268, 170);
  ctx.lineTo(1250, 146);
  ctx.lineTo(1232, 142);
  ctx.quadraticCurveTo(1218, 138, 1214, 152);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(1236, 136, 12, 11, 0, 0, Math.PI * 2); // rider head
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(1258, 150, 16, 12, 0.3, 0, Math.PI * 2); // sack
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath(); // runner
  ctx.moveTo(1196, 206);
  ctx.lineTo(1300, 206);
  ctx.quadraticCurveTo(1322, 204, 1320, 190);
  ctx.stroke();
  // harness line
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(1314, 176);
  ctx.quadraticCurveTo(1440, 168, 1590, 150);
  ctx.stroke();
  reindeer(ctx, 1388, 158, 0.95);
  reindeer(ctx, 1488, 152, 0.95);
  reindeer(ctx, 1582, 140, 0.95);
}

function drawCrown(ctx: Ctx) {
  ctx.save();
  ctx.translate(1612, 214);
  ctx.rotate(-0.22);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  // band
  ctx.beginPath();
  ctx.moveTo(-58, 18);
  ctx.quadraticCurveTo(0, 30, 58, 18);
  ctx.lineTo(56, 34);
  ctx.quadraticCurveTo(0, 46, -56, 34);
  ctx.closePath();
  ctx.fill();
  // points
  ctx.beginPath();
  ctx.moveTo(-58, 18);
  ctx.lineTo(-66, -30);
  ctx.lineTo(-34, 2);
  ctx.lineTo(-22, -46);
  ctx.lineTo(0, 0);
  ctx.lineTo(22, -46);
  ctx.lineTo(34, 2);
  ctx.lineTo(66, -30);
  ctx.lineTo(58, 18);
  ctx.quadraticCurveTo(0, 30, -58, 18);
  ctx.closePath();
  ctx.fill();
  for (const [x, y] of [
    [-66, -34],
    [-22, -51],
    [0, -4],
    [22, -51],
    [66, -34],
  ]) {
    circle(ctx, x, y, 6);
    ctx.fill();
  }
  // jewels (dark cut-outs) on the band
  ctx.fillStyle = '#000';
  for (const x of [-34, 0, 34]) {
    ctx.beginPath();
    ctx.ellipse(x, 29, 6, 5, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Ornament bitmap with a soft white glow (drawn once). */
export function getRiriOrnament(orn: RiriOrnament, pxPerDesign: number): RiriOrnamentArt | null {
  if (orn === 'none') return null;
  const k = artScale(pxPerDesign);
  const key = `${orn}|${k}`;
  const hit = ornCache.get(key);
  if (hit) return hit;
  const box = orn === 'ornate' ? { x: 970, y: 120, w: 700, h: 860 } : orn === 'sleigh' ? { x: 970, y: 60, w: 700, h: 170 } : { x: 1520, y: 140, w: 180, h: 140 };
  const c = makeCanvas(box.w * k, box.h * k);
  const tmp = makeCanvas(box.w * k, box.h * k);
  if (!c || !tmp) return null;
  const tctx = tmp.getContext('2d') as Ctx;
  tctx.setTransform(k, 0, 0, k, -box.x * k, -box.y * k);
  if (orn === 'ornate') drawOrnate(tctx);
  else if (orn === 'sleigh') drawSleigh(tctx);
  else drawCrown(tctx);
  const ctx = c.getContext('2d') as Ctx;
  // glow: blurred copy under the sharp art (filter where supported, else a few offset copies)
  try {
    ctx.filter = `blur(${Math.max(1, 4 * k)}px)`;
    ctx.globalAlpha = 0.8;
    ctx.drawImage(tmp, 0, 0);
    ctx.filter = 'none';
  } catch {
    // no filter support: skip the glow
  }
  ctx.globalAlpha = 1;
  ctx.drawImage(tmp, 0, 0);
  tmp.width = 1;
  tmp.height = 1;
  const art = { canvas: c, x: box.x, y: box.y, k };
  if (ornCache.size > 8) ornCache.delete(ornCache.keys().next().value as string);
  ornCache.set(key, art);
  return art;
}
