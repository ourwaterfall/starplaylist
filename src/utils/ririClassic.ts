/**
 * "Classic" riri player: the clear moulded Discman and the disc exactly as in the reference clips.
 *
 * The artwork is built from three bitmaps measured on the reference footage (1 px per design px):
 * the body with its hinge rail, screws, bosses and bottom well; the translucent shutter panel that
 * sits in front of the disc (clear window with ribs, halftone dots, printed label with the planet
 * doodle); and the disc (clear rim, mirror clamp ring, brushed hub). The user's picture is printed
 * in the label annulus at render time. Tints are applied as luma ramps; purple is the reference's
 * own colour and is used as sampled. If the bitmaps cannot be loaded the original procedural
 * drawing below is used instead. No brand logos or brand text.
 *
 * Geometry: art box 950..1670 x 200..890, disc centre (1333, 537), disc radius 309.5 (design px).
 */
import type { RiriSettings, RiriTint } from '../types/studio';
import { RIRI_DISC } from './ririStyle';

type AnyCanvas = HTMLCanvasElement;
type Ctx = CanvasRenderingContext2D;

/** Region of design space the player bitmaps cover. */
const RIRI_ART_BOX = { x: 950, y: 200, w: 720, h: 690 };
/** Body of the Discman (design px). */
const RIRI_BODY = { x: 1001, y: 232, w: 636, h: 620 };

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
function tintRamp(tint: RiriTint, custom = '#B07CC6'): Uint8ClampedArray | null {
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
const RIRI_JEWEL = { x: 996, y: 238, w: 650, h: 600 };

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

/**
 * Bitmap layers measured from the reference clips (design px, 1 px per design px):
 *  - body:    the clear moulded Discman body (720 x 690, art box) with the disc cut out;
 *  - shutter: the translucent shutter panel that sits in front of the disc (label, halftone, ribs);
 *  - disc:    the disc itself (clear rim, mirror clamp ring, brushed hub), the printed label
 *             annulus is transparent so the user's picture shows through.
 */
const CLASSIC_URLS = {
  body: new URL('../assets/riri/classic_body.webp', import.meta.url).href,
  shutter: new URL('../assets/riri/classic_shutter.webp', import.meta.url).href,
  disc: new URL('../assets/riri/classic_disc.webp', import.meta.url).href,
};
/** Box of the shutter-panel overlay (design px); matches classic_shutter.webp. */
const RIRI_SHUTTER_BOX = { x: 1004, y: 438, w: 246, h: 352 };
/** Side of the disc bitmap in design px (centred on the disc centre, radius 309.5). */
const RIRI_DISC_BITMAP = 619;

interface ClassicImage {
  img: HTMLImageElement | null;
  ready: boolean;
  failed: boolean;
  promise: Promise<void>;
}
const classicImages = new Map<string, ClassicImage>();
function loadClassicImage(url: string): ClassicImage {
  const hit = classicImages.get(url);
  if (hit) return hit;
  const st: ClassicImage = { img: null, ready: false, failed: false, promise: Promise.resolve() };
  if (typeof Image === 'undefined') {
    st.failed = true;
    classicImages.set(url, st);
    return st;
  }
  const img = new Image();
  img.decoding = 'async';
  st.img = img;
  st.promise = new Promise<void>((resolve) => {
    img.onload = () => {
      st.ready = true;
      resolve();
      try {
        window.dispatchEvent(new Event('cadence-art-ready'));
      } catch {
        /* ignore */
      }
    };
    img.onerror = () => {
      st.failed = true;
      resolve();
    };
  });
  img.src = url;
  classicImages.set(url, st);
  return st;
}
/** Starts loading the classic bitmaps (resolves once they are usable or failed). */
export function preloadRiriClassic(): Promise<void> {
  return Promise.all([
    loadClassicImage(CLASSIC_URLS.body).promise,
    loadClassicImage(CLASSIC_URLS.shutter).promise,
    loadClassicImage(CLASSIC_URLS.disc).promise,
  ]).then(() => undefined);
}

const NEUTRAL_LUT = ramp([
  [0, [0, 0, 0]],
  [1, [255, 255, 255]],
]);
/**
 * Grade for the sampled bitmaps. Purple is the reference's own colour (used as sampled); every
 * other tint goes through its luma ramp, 'none' becomes neutral grey like the drawn player was.
 */
function textureLut(s: Pick<RiriSettings, 'tint' | 'tintColor'>): Uint8ClampedArray | null {
  if (s.tint === 'purple') return null;
  return tintRamp(s.tint, s.tintColor) ?? NEUTRAL_LUT;
}

export interface RiriClassicArt {
  back: AnyCanvas;
  front: AnyCanvas | null;
  /** Where the front overlay is drawn (design px). */
  frontBox: { x: number; y: number; w: number; h: number };
  /** Pixels per design px the bitmaps were drawn at. */
  k: number;
}

const artCache = new Map<string, RiriClassicArt>();

function tintKey(s: Pick<RiriSettings, 'tint' | 'tintColor'>) {
  return s.tint === 'custom' ? `custom:${s.tintColor}` : s.tint;
}

/** Quantised bitmap scale so tiny camera / resize changes never redraw. */
function artScale(pxPerDesign: number): number {
  return Math.max(0.25, Math.min(2, Math.ceil(pxPerDesign * 8) / 8));
}

/** Original procedural drawing (fallback when the bitmaps cannot be loaded). */
function buildClassicArtDrawn(s: Pick<RiriSettings, 'tint' | 'tintColor'>, k: number): RiriClassicArt | null {
  const W = RIRI_ART_BOX.w * k;
  const H = RIRI_ART_BOX.h * k;
  const back = makeCanvas(W, H);
  const front = makeCanvas(W, H);
  if (!back || !front) return null;
  const lut = tintRamp(s.tint, s.tintColor);
  for (const [c, fn] of [
    [back, drawDiscmanBack],
    [front, drawDiscmanFront],
  ] as Array<[AnyCanvas, (ctx: Ctx) => void]>) {
    const ctx = c.getContext('2d') as Ctx | null;
    if (!ctx) return null;
    ctx.setTransform(k, 0, 0, k, -RIRI_ART_BOX.x * k, -RIRI_ART_BOX.y * k);
    fn(ctx);
    if (c === back) enhancePicture(c, 0.9);
    applyRamp(c, lut);
  }
  const bctx = back.getContext('2d') as Ctx;
  const fctx = front.getContext('2d') as Ctx;
  bctx.setTransform(k, 0, 0, k, -RIRI_ART_BOX.x * k, -RIRI_ART_BOX.y * k);
  fctx.setTransform(k, 0, 0, k, -RIRI_ART_BOX.x * k, -RIRI_ART_BOX.y * k);
  drawRimIridescence(fctx, s.tint === 'mono-red' ? 1 : 0.8);
  if (s.tint === 'none') {
    fctx.save();
    fctx.globalCompositeOperation = 'source-atop';
    fctx.fillStyle = 'rgba(240,90,170,0.55)';
    fctx.fillRect(1036, 694, 150, 100);
    fctx.restore();
  }
  return { back, front, frontBox: RIRI_ART_BOX, k };
}

export function getRiriClassicArt(
  s: Pick<RiriSettings, 'tint' | 'tintColor'>,
  pxPerDesign: number
): RiriClassicArt | null {
  const k = artScale(pxPerDesign);
  const key = `discman|${tintKey(s)}|${k}`;
  const hit = artCache.get(key);
  if (hit) return hit;
  const bodyImg = loadClassicImage(CLASSIC_URLS.body);
  const shutterImg = loadClassicImage(CLASSIC_URLS.shutter);
  let art: RiriClassicArt | null = null;
  if (bodyImg.ready && bodyImg.img) {
    const W = RIRI_ART_BOX.w * k;
    const H = RIRI_ART_BOX.h * k;
    const back = makeCanvas(W, H);
    const bctx = back?.getContext('2d') as Ctx | null;
    if (!back || !bctx) return null;
    const lut = textureLut(s);
    bctx.imageSmoothingQuality = 'high';
    bctx.drawImage(bodyImg.img, 0, 0, W, H);
    if (lut) applyRamp(back, lut);
    // shutter panel in front of the disc (its own, smaller box)
    const fb = RIRI_SHUTTER_BOX;
    let front: AnyCanvas | null = null;
    if (shutterImg.ready && shutterImg.img) {
      front = makeCanvas(fb.w * k, fb.h * k);
      const fctx0 = front?.getContext('2d') as Ctx | null;
      if (front && fctx0) {
        fctx0.imageSmoothingQuality = 'high';
        fctx0.drawImage(shutterImg.img, 0, 0, fb.w * k, fb.h * k);
        if (lut) applyRamp(front, lut);
      } else {
        front = null;
      }
    }
    art = { back, front, frontBox: fb, k };
    // colour accents drawn after the grade
    bctx.setTransform(k, 0, 0, k, -RIRI_ART_BOX.x * k, -RIRI_ART_BOX.y * k);
    const fctx = front ? (front.getContext('2d') as Ctx) : null;
    if (fctx) fctx.setTransform(k, 0, 0, k, -fb.x * k, -fb.y * k);
    if (s.tint === 'mono-red') {
      // clip 3: red glow along the hinge wall, red label
      bctx.save();
      bctx.globalCompositeOperation = 'source-atop';
      const rg = bctx.createLinearGradient(980, 0, 1050, 0);
      rg.addColorStop(0, 'rgba(255,20,20,0.6)');
      rg.addColorStop(1, 'rgba(255,20,20,0)');
      bctx.fillStyle = rg;
      bctx.fillRect(975, 250, 80, 600);
      bctx.restore();
      if (fctx) {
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
    }
    if (s.tint === 'mono-red' || s.tint === 'none') {
      // LED in the hole at top right (red in clip 3)
      bctx.save();
      bctx.globalCompositeOperation = 'source-atop';
      const lg = bctx.createRadialGradient(1572, 302, 0, 1572, 302, 16);
      lg.addColorStop(0, 'rgba(255,40,40,1)');
      lg.addColorStop(0.5, 'rgba(255,40,40,0.4)');
      lg.addColorStop(1, 'rgba(255,0,0,0)');
      bctx.fillStyle = lg;
      circle(bctx, 1572, 302, 16);
      bctx.fill();
      bctx.restore();
    }
    if (s.tint === 'none' && fctx) {
      // neutral grade: give the label a pink print like the reference
      fctx.save();
      fctx.globalCompositeOperation = 'source-atop';
      fctx.fillStyle = 'rgba(240,90,170,0.55)';
      fctx.fillRect(1036, 694, 150, 100);
      fctx.restore();
    }
  } else if (!bodyImg.failed) {
    return null; // still loading: the player appears as soon as the bitmap is ready
  } else {
    art = buildClassicArtDrawn(s, k);
    if (!art) return null;
  }
  if (artCache.size > 8) artCache.delete(artCache.keys().next().value as string);
  artCache.set(key, art);
  return art;
}

// ---- Disc ---------------------------------------------------------------------------------------

interface RiriDiscSource {
  id: string;
  image: CanvasImageSource & { width: number; height: number };
}

const discCache = new Map<string, AnyCanvas>();

/** Ring radii of the disc (design px). */
const RIRI_DISC_RINGS = { hole: 9, hubIn: 15, hub: 68, clampOut: 132, picOut: 280, rim: 292 };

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

/** Plain silver data area (no picture): radial banding + a light sweep. */
function drawPlainLabel(ctx: Ctx, ctr: number, kk: number) {
  const R = RIRI_DISC_RINGS;
  ctx.save();
  ctx.beginPath();
  ctx.arc(ctr, ctr, (R.picOut + 1) * kk, 0, Math.PI * 2);
  ctx.arc(ctr, ctr, (R.clampOut - 1) * kk, 0, Math.PI * 2, true);
  ctx.clip('evenodd');
  const rad = ctx.createRadialGradient(ctr, ctr, R.clampOut * kk, ctr, ctr, (R.picOut + 1) * kk);
  rad.addColorStop(0, g(150));
  rad.addColorStop(0.5, g(190));
  rad.addColorStop(1, g(130));
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, ctr * 2, ctr * 2);
  const anyCtx = ctx as Ctx & { createConicGradient?: (a: number, x: number, y: number) => CanvasGradient };
  if (typeof anyCtx.createConicGradient === 'function') {
    const cg = anyCtx.createConicGradient(-0.4, ctr, ctr);
    const stops: Array<[number, number, number]> = [
      [0, 250, 0.5], [0.08, 150, 0.1], [0.25, 60, 0.35], [0.42, 150, 0.1], [0.5, 245, 0.45], [0.58, 150, 0.1], [0.75, 70, 0.3], [0.92, 150, 0.1], [1, 250, 0.5],
    ];
    for (const [o, v, al] of stops) cg.addColorStop(o, g(v, al));
    ctx.fillStyle = cg;
    ctx.fillRect(0, 0, ctr * 2, ctr * 2);
  }
  ctx.restore();
}

/** Original procedural disc (fallback when the bitmap cannot be loaded). */
function buildClassicDiscDrawn(src: RiriDiscSource | null, s: Pick<RiriSettings, 'tint' | 'tintColor'>, k: number): AnyCanvas | null {
  const R = RIRI_DISC_RINGS.rim;
  const size = Math.ceil(2 * R * k) + 4;
  const c = makeCanvas(size, size);
  if (!c) return null;
  const ctx = c.getContext('2d') as Ctx | null;
  if (!ctx) return null;
  const lut = tintRamp(s.tint, s.tintColor);
  if (src && src.image.width > 0 && src.image.height > 0) {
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
  const st = makeCanvas(size, size);
  const sctx = st?.getContext('2d') as Ctx | null;
  if (st && sctx) {
    sctx.setTransform(k, 0, 0, k, size / 2, size / 2);
    drawDiscStructure(sctx, R, Boolean(src));
    if (src) {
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
  return c;
}

/**
 * The disc bitmap (unrotated): the disc artwork (clear rim, mirror clamp ring, brushed hub) with the
 * user's picture printed in the label annulus between the clamp ring and the outer ring, graded with
 * the tint. Drawn once per photo / tint / scale.
 */
export function getRiriClassicDisc(src: RiriDiscSource | null, s: Pick<RiriSettings, 'tint' | 'tintColor'>, pxPerDesign: number): AnyCanvas | null {
  const k = artScale(pxPerDesign);
  const key = `${src?.id ?? 'plain'}|${tintKey(s)}|${k}`;
  const hit = discCache.get(key);
  if (hit) return hit;
  const ringsImg = loadClassicImage(CLASSIC_URLS.disc);
  let c: AnyCanvas | null = null;
  if (ringsImg.ready && ringsImg.img) {
    const size = Math.round(RIRI_DISC_BITMAP * k);
    c = makeCanvas(size, size);
    const ctx = c?.getContext('2d') as Ctx | null;
    if (!c || !ctx) return null;
    const ctr = size / 2;
    const kk = size / RIRI_DISC_BITMAP; // actual px per design px
    const photoLut = tintRamp(s.tint, s.tintColor);
    const ringLut = textureLut(s);
    // 1) the picture, printed on the label annulus
    if (src && src.image.width > 0 && src.image.height > 0) {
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
        applyRamp(pic, photoLut);
        ctx.save();
        ctx.beginPath();
        ctx.arc(ctr, ctr, 271 * kk, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(pic, 0, 0);
        ctx.restore();
        pic.width = 1;
        pic.height = 1;
      }
    } else {
      // no picture: plain silver data area (graded on its own)
      const pl = makeCanvas(size, size);
      const plctx = pl?.getContext('2d') as Ctx | null;
      if (pl && plctx) {
        drawPlainLabel(plctx, ctr, kk);
        applyRamp(pl, photoLut);
        ctx.drawImage(pl, 0, 0);
        pl.width = 1;
        pl.height = 1;
      }
    }
    // 2) the disc artwork on top (its label annulus is transparent, edges feathered)
    const st = makeCanvas(size, size);
    const sctx = st?.getContext('2d') as Ctx | null;
    if (st && sctx) {
      sctx.imageSmoothingQuality = 'high';
      sctx.drawImage(ringsImg.img, 0, 0, size, size);
      if (ringLut) applyRamp(st, ringLut);
      ctx.drawImage(st, 0, 0);
      st.width = 1;
      st.height = 1;
    }
  } else if (ringsImg.failed) {
    c = buildClassicDiscDrawn(src, s, k);
    if (!c) return null;
  } else {
    return null; // still loading
  }
  if (discCache.size > 6) discCache.delete(discCache.keys().next().value as string);
  discCache.set(key, c);
  return c;
}

// ---- Ornaments (white, soft glow; not tinted, as in the reference) ----------------------------
