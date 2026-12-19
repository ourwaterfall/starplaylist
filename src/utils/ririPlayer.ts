/**
 * "riri v1" artwork: the clear top-down CD player ("Discman"), the spinning disc, and the static
 * light (diffraction rainbow + specular streaks) that sits over the disc. The "Basic CD case" lives
 * in ririJewel.ts and the ornaments in ririOrnaments.ts.
 *
 * Everything is drawn ONCE into cached canvases at >= 2x the output scale (per player / tint / pixel
 * scale, per photo), finished with a baked edge-enhance + grain pass and a per-pixel colour grade,
 * so a frame only composites a few bitmaps (back, rotated disc, sheen, lid, ornament). Nothing here
 * runs per frame except `drawImage`.
 *
 * Geometry is in the 1920x1080 design space of ririStyle.ts, measured on a median of 120
 * camera-stabilised frames of the reference (the spinning disc averages out, the static player stays
 * sharp): body 1001..1637 x 232..852 with a rounded top-right corner and a semicircular notch on the
 * right wall, a hinge rail with tabs left of it, two bright edges on every wall (outer edge + inner
 * lip), a translucent shutter panel over the lower-left of the disc, a coloured label in the
 * bottom-left corner, screw holes / bosses on the top and bottom walls, an LED hole top right, the
 * mechanism (gears, spring, laser-sled rails) seen through the clear plastic.
 * Disc: centre (1333, 537), r 292; hole r 9, silver hub r 15-68, black clamp ring r 70-132 with a
 * bright ring at 114, the picture r 134-280, a bright edge ring at 280, a dark clear rim to 292.
 * No brand logos or text are drawn.
 */
import type { RiriPlayerStyle, RiriSettings, RiriTint } from '../types/studio';
import { RIRI_DISC } from './ririStyle';
import {
  circle,
  doubleEdgeRect,
  g,
  gear,
  makeCanvas,
  postProcess,
  rng,
  ringStroke,
  roundRectPath,
  scratchesAndDust,
  screw,
  screwHole,
  smallBlur,
  bakeBloom,
  spring,
  type AnyCanvas,
  type Ctx,
} from './ririDraw';
import { RIRI_JEWEL, drawJewelBack, drawJewelFront } from './ririJewel';

export type { AnyCanvas } from './ririDraw';
export { getRiriOrnament, type RiriOrnamentArt } from './ririOrnaments';
export { RIRI_JEWEL } from './ririJewel';

/** Region of design space the player bitmaps cover. */
export const RIRI_ART_BOX = { x: 950, y: 200, w: 720, h: 690 };
/** Body of the Discman (design px). */
export const RIRI_BODY = { x: 1001, y: 232, w: 636, h: 620 };
/** Cached art is drawn at this many pixels per output pixel (sharp at 1:1, no blur from upscaling). */
export const RIRI_ART_OVERSAMPLE = 2;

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


// ---- Discman shapes ----------------------------------------------------------------------------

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

/** Push button seen from the top: rounded cap with moulded grip ridges. */
function ridgedButton(ctx: Ctx, x: number, y: number, w: number, h: number, horizontalRidges = true) {
  roundRectPath(ctx, x, y, w, h, Math.min(w, h) / 2);
  const bg = ctx.createLinearGradient(x, y, x + w, y + h);
  bg.addColorStop(0, g(120));
  bg.addColorStop(0.5, g(70));
  bg.addColorStop(1, g(40));
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = g(245, 0.9);
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.save();
  roundRectPath(ctx, x + 1.5, y + 1.5, w - 3, h - 3, Math.min(w, h) / 2 - 1.5);
  ctx.clip();
  const n = horizontalRidges ? Math.floor(h / 4.2) : Math.floor(w / 4.2);
  for (let i = 1; i < n; i++) {
    const u = i / n;
    ctx.beginPath();
    if (horizontalRidges) {
      ctx.moveTo(x + 1, y + u * h);
      ctx.lineTo(x + w - 1, y + u * h);
    } else {
      ctx.moveTo(x + u * w, y + 1);
      ctx.lineTo(x + u * w, y + h - 1);
    }
    ctx.strokeStyle = g(i % 2 ? 230 : 20, i % 2 ? 0.55 : 0.6);
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  ctx.restore();
}

// ---- Discman: back (behind the disc) ----------------------------------------------------------

function drawDiscmanBack(ctx: Ctx) {
  const { x, y, w, h } = RIRI_BODY;
  const { cx, cy } = RIRI_DISC;
  const rnd = rng(4242);

  // hinge rail (left of the body), with tabs, knuckle ridges and pins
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
    roundRectPath(ctx, 976, ty, 30, th, 3);
    const tg = ctx.createLinearGradient(976, 0, 1006, 0);
    tg.addColorStop(0, g(70));
    tg.addColorStop(0.45, g(28));
    tg.addColorStop(1, g(50));
    ctx.fillStyle = tg;
    ctx.fill();
    ctx.strokeStyle = g(190, 0.9);
    ctx.lineWidth = 1.3;
    ctx.stroke();
    for (let yy = ty + 5; yy < ty + th - 3; yy += 4) {
      ctx.beginPath();
      ctx.moveTo(979, yy);
      ctx.lineTo(1003, yy);
      ctx.strokeStyle = g(160, 0.28);
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
    circle(ctx, 991, ty + th / 2, 3.2);
    ctx.fillStyle = g(210);
    ctx.fill();
  }

  // body: translucent moulded plastic
  discmanBodyPath(ctx);
  const body = ctx.createLinearGradient(x, y, x + w, y + h);
  body.addColorStop(0, g(44));
  body.addColorStop(0.5, g(36));
  body.addColorStop(1, g(46));
  ctx.fillStyle = body;
  ctx.fill();

  ctx.save();
  discmanBodyPath(ctx);
  ctx.clip();
  // walls: top band and bottom band read lighter (thicker plastic)
  ctx.fillStyle = g(54);
  ctx.fillRect(x, y, w, 42);
  ctx.fillStyle = g(112);
  ctx.fillRect(x, 816, w, 40);
  ctx.fillStyle = g(76);
  ctx.fillRect(x + 6, 826, w - 12, 20);
  // right wall
  ctx.fillStyle = g(40);
  ctx.fillRect(x + w - 26, y, 26, h);
  for (const [lx, ly, lr, la] of [
    [x + 30, y + 30, 460, 0.55],
    [x + w - 20, y + 20, 260, 0.4],
    [x + 20, y + h - 20, 300, 0.35],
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

  // moulding flow marks: faint long curves in the plastic
  for (let i = 0; i < 34; i++) {
    const sx = x + rnd() * w;
    const sy = y + rnd() * h;
    const len = 60 + rnd() * 200;
    const a = -0.6 + rnd() * 1.2;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.bezierCurveTo(sx + len * 0.3, sy + Math.sin(a) * 30, sx + len * 0.7, sy - Math.sin(a) * 30, sx + len, sy + Math.sin(a) * len * 0.2);
    ctx.strokeStyle = g(rnd() < 0.5 ? 140 : 20, 0.06 + rnd() * 0.06);
    ctx.lineWidth = 2 + rnd() * 5;
    ctx.stroke();
  }

  // top wall: moulded pockets between the bosses (double edges)
  for (const [px, pw] of [
    [1122, 92],
    [1226, 74],
    [1316, 96],
    [1424, 88],
  ] as Array<[number, number]>) {
    roundRectPath(ctx, px, 240, pw, 22, 5);
    ctx.fillStyle = g(26, 0.7);
    ctx.fill();
    doubleEdgeRect(ctx, px, 240, pw, 22, 5, 225, 3);
  }
  // bottom wall: ribbed recess between the boss rows
  roundRectPath(ctx, 1262, 826, 236, 20, 4);
  ctx.fillStyle = g(40, 0.8);
  ctx.fill();
  doubleEdgeRect(ctx, 1262, 826, 236, 20, 4, 230, 2.5);
  for (let rx = 1270; rx < 1494; rx += 7) {
    ctx.beginPath();
    ctx.moveTo(rx, 829);
    ctx.lineTo(rx, 843);
    ctx.strokeStyle = g(210, 0.45);
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // laser-sled guide rails (seen through the clear body, mostly hidden under the disc)
  const ang = Math.atan2(852 - cy, 1637 - cx);
  const ux = Math.cos(ang);
  const uy = Math.sin(ang);
  for (const off of [-46, 46]) {
    const ox = -uy * off;
    const oy = ux * off;
    ctx.beginPath();
    ctx.moveTo(cx + ux * 80 + ox, cy + uy * 80 + oy);
    ctx.lineTo(cx + ux * 430 + ox, cy + uy * 430 + oy);
    ctx.strokeStyle = g(18, 0.9);
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = g(225, 0.85);
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  // worm screw between the rails, with its thread
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(ang);
  ctx.fillStyle = g(90, 0.7);
  ctx.fillRect(300, -5, 120, 10);
  for (let tx = 302; tx < 420; tx += 4) {
    ctx.beginPath();
    ctx.moveTo(tx, -5);
    ctx.lineTo(tx + 3, 5);
    ctx.strokeStyle = g(230, 0.6);
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  ctx.restore();

  // disc well (dark) with stepped moulding rings and clip notches
  circle(ctx, cx, cy, 300);
  ctx.fillStyle = g(22);
  ctx.fill();
  ringStroke(ctx, cx, cy, 300, g(165, 0.95), 2);
  ringStroke(ctx, cx, cy, 304, g(30, 0.9), 2.2);
  ringStroke(ctx, cx, cy, 309, g(120, 0.6), 1.1);
  ringStroke(ctx, cx, cy, 316, g(200, 0.18), 3);
  for (const a of [0.35, 1.9, 2.9, 4.4, 5.6]) {
    ctx.save();
    ctx.translate(cx + Math.cos(a) * 302, cy + Math.sin(a) * 302);
    ctx.rotate(a);
    roundRectPath(ctx, -4, -9, 10, 18, 3);
    ctx.fillStyle = g(60, 0.8);
    ctx.fill();
    ctx.strokeStyle = g(230, 0.8);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  // mechanism, upper left: a gear train and a moulded slot
  gear(ctx, 1062, 334, 23, 18, 0.12);
  gear(ctx, 1040, 296, 12, 11, 0.3);
  gear(ctx, 1088, 306, 9, 9, 0.1);
  roundRectPath(ctx, 1010, 352, 12, 50, 4);
  ctx.strokeStyle = g(170, 0.8);
  ctx.lineWidth = 1.3;
  ctx.stroke();
  // spring on the left wall (shutter return)
  spring(ctx, 1018, 410, 1018, 436, 6, 9);
  spring(ctx, 1110, 452, 1196, 452, 11, 7);
  // moulded ribs
  ctx.strokeStyle = g(150, 0.6);
  ctx.lineWidth = 1.2;
  for (const [ax, ay, bx, by] of [
    [1006, 288, 1030, 288],
    [1030, 360, 1030, 440],
    [1060, 362, 1060, 400],
  ]) {
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }

  // right wall: two ridged buttons in their slots
  roundRectPath(ctx, 1603, 349, 18, 66, 7);
  ctx.fillStyle = g(10);
  ctx.fill();
  ridgedButton(ctx, 1606, 352, 12, 60);
  roundRectPath(ctx, 1605, 637, 16, 42, 6);
  ctx.fillStyle = g(10);
  ctx.fill();
  ridgedButton(ctx, 1608, 640, 10, 36);
  // small vent slots on the right wall
  for (let vy = 470; vy < 600; vy += 12) {
    roundRectPath(ctx, 1611, vy, 8, 6, 2);
    ctx.fillStyle = g(15, 0.9);
    ctx.fill();
    ctx.strokeStyle = g(190, 0.5);
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  ctx.restore();

  // screws (with slots), screw holes and bosses
  screw(ctx, 1046, 256, 9, 0.6, true);
  screwHole(ctx, 1094, 262, 16);
  screw(ctx, 1572, 254, 9, -0.4);
  screwHole(ctx, 1572, 302, 14);
  screw(ctx, 1612, 440, 5.5, 1.1);
  screw(ctx, 1612, 700, 6, 0.2);
  const bottom: Array<[number, number, number]> = [
    [1046, 830, 13],
    [1094, 830, 14],
    [1144, 828, 12],
    [1190, 830, 10],
    [1236, 828, 8],
    [1520, 806, 9],
    [1562, 790, 12],
    [1604, 792, 9],
  ];
  bottom.forEach(([bx, by, br], i) => {
    if (i === 1 || i === 6) screw(ctx, bx, by, br * 0.68, 0.3 + i, i === 6);
    else screwHole(ctx, bx, by, br, 225);
  });
  // small round pips along the top wall
  for (const px of [1160, 1260, 1460]) {
    circle(ctx, px, 251, 4.5);
    ctx.fillStyle = g(30);
    ctx.fill();
    ctx.strokeStyle = g(200, 0.85);
    ctx.lineWidth = 1.2;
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
  // halftone print texture
  const rnd = rng(77);
  for (let yy = 697; yy < 794; yy += 3.2) {
    for (let xx = 1038 + ((yy * 7) % 3); xx < 1226; xx += 3.2) {
      circle(ctx, xx, yy, 0.55 + rnd() * 0.55);
      ctx.fillStyle = g(110, 0.32);
      ctx.fill();
    }
  }
  // darker strip along the bottom where a name would print (left blank on purpose)
  ctx.fillStyle = g(110, 0.55);
  ctx.fillRect(1036, 762, 190, 32);
  ctx.restore();
  // planet doodle (white, over the label's right end)
  ctx.save();
  circle(ctx, 1178, 758, 14);
  const pg = ctx.createRadialGradient(1173, 752, 2, 1178, 758, 14);
  pg.addColorStop(0, g(255));
  pg.addColorStop(1, g(200));
  ctx.fillStyle = pg;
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
  for (const [sx, sy, sr] of [
    [1150, 730, 1.6],
    [1205, 744, 1.3],
    [1160, 780, 1.1],
  ] as Array<[number, number, number]>) {
    circle(ctx, sx, sy, sr);
    ctx.fillStyle = g(250);
    ctx.fill();
  }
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
  ctx.strokeStyle = g(245, 0.9);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.clip();
  // fine vertical moulding lines through the shutter (frosted texture)
  for (let sx = 1004; sx < 1244; sx += 3) {
    ctx.beginPath();
    ctx.moveTo(sx, 448);
    ctx.lineTo(sx, 796);
    ctx.strokeStyle = g(255, 0.025 + ((sx * 13) % 7) * 0.004);
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  // edge refraction: a bright band just inside the shutter's edge
  const er = ctx.createLinearGradient(1244, 0, 1226, 0);
  er.addColorStop(0, g(255, 0.22));
  er.addColorStop(1, g(255, 0));
  ctx.fillStyle = er;
  ctx.fillRect(1226, 446, 18, 352);
  ctx.restore();
  // inner edge of the shutter (double edge)
  ctx.beginPath();
  ctx.moveTo(1004, 452);
  ctx.lineTo(1224, 452);
  ctx.arcTo(1238, 452, 1238, 466, 14);
  ctx.lineTo(1238, 792);
  ctx.strokeStyle = g(200, 0.45);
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
  discmanBodyPath(ctx, 9);
  ctx.strokeStyle = g(255, 0.12);
  ctx.lineWidth = 2.5;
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
  ctx.moveTo(x + 8, 821);
  ctx.lineTo(x + w - 8, 821);
  ctx.strokeStyle = g(255, 0.3);
  ctx.lineWidth = 1;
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

  // the clear lid: wipe marks, scratches and dust, then its reflections
  ctx.save();
  discmanBodyPath(ctx);
  ctx.clip();
  scratchesAndDust(ctx, { x: RIRI_BODY.x, y: RIRI_BODY.y, w: RIRI_BODY.w, h: RIRI_BODY.h }, 9, 1, { cx, cy });
  const sheen = ctx.createLinearGradient(1080, 260, 1540, 820);
  sheen.addColorStop(0, g(255, 0));
  sheen.addColorStop(0.34, g(255, 0));
  sheen.addColorStop(0.42, g(255, 0.1));
  sheen.addColorStop(0.45, g(255, 0.03));
  sheen.addColorStop(0.5, g(255, 0.06));
  sheen.addColorStop(0.62, g(255, 0));
  sheen.addColorStop(1, g(255, 0));
  ctx.fillStyle = sheen;
  ctx.fillRect(x, 232, w, 620);
  // corner glint (top-left), where the lid edge catches the light
  const cg = ctx.createRadialGradient(1012, 242, 0, 1012, 242, 90);
  cg.addColorStop(0, g(255, 0.35));
  cg.addColorStop(1, g(255, 0));
  ctx.fillStyle = cg;
  ctx.fillRect(1001, 232, 100, 100);
  ctx.restore();
}

/** Discman static light: the lid's specular arc over the disc (drawn into the sheen layer). */
function discmanLidSpecular(ctx: Ctx) {
  const { cx, cy } = RIRI_DISC;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, 262, Math.PI * 1.08, Math.PI * 1.3);
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 7;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 250, Math.PI * 1.12, Math.PI * 1.22);
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

// ---- Player art cache -------------------------------------------------------------------------

export interface RiriPlayerArt {
  back: AnyCanvas;
  front: AnyCanvas;
  /** Small pre-blurred copy of back + lid, for the camera glow (drawn scaled up, 'lighter'). */
  glow: AnyCanvas | null;
  /** Pixels per design px the bitmaps were drawn at. */
  k: number;
}

const artCache = new Map<string, RiriPlayerArt>();

function tintKey(s: Pick<RiriSettings, 'tint' | 'tintColor'>) {
  return s.tint === 'custom' ? `custom:${s.tintColor}` : s.tint;
}

/** Quantised bitmap scale so tiny camera / resize changes never redraw (capped for memory). */
export function artScale(pxPerDesign: number): number {
  return Math.max(0.25, Math.min(2.5, Math.ceil(pxPerDesign * 8) / 8));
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
  const setT = (ctx: Ctx) => ctx.setTransform(k, 0, 0, k, -RIRI_ART_BOX.x * k, -RIRI_ART_BOX.y * k);
  for (const [c, fn] of [
    [back, player === 'jewel' ? drawJewelBack : drawDiscmanBack],
    [front, player === 'jewel' ? drawJewelFront : drawDiscmanFront],
  ] as Array<[AnyCanvas, (ctx: Ctx) => void]>) {
    const ctx = c.getContext('2d') as Ctx | null;
    if (!ctx) return null;
    setT(ctx);
    fn(ctx);
    // the reference's edge-enhanced moulded plastic (bright outlines, dark halos, grain), once
    if (c === back) postProcess(c, { unsharp: 1.6, radiusFrac: 0.006, edge: 1.3, grain: 8, curve: 0.5, seed: 11 });
    else postProcess(c, { unsharp: 0.6, radiusFrac: 0.003, edge: 0.25, seed: 12 });
    applyRamp(c, lut);
    // soft glow on the bright edges, baked in
    if (c === back) {
      bakeBloom(c, 120, 0.95, 4);
      bakeBloom(c, 170, 0.5, 16);
    } else {
      bakeBloom(c, 215, 0.6, 4);
    }
  }
  // colour accents drawn after the grade
  const bctx = back.getContext('2d') as Ctx;
  const fctx = front.getContext('2d') as Ctx;
  setT(bctx);
  setT(fctx);
  if (player === 'discman') {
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
  // bloom source: back + lid together, stepped down to 1/8 (a smooth blur when drawn back up)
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
  if (artCache.size > 6) artCache.delete(artCache.keys().next().value as string);
  const art = { back, front, glow, k };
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

function drawDiscStructure(ctx: Ctx, hasPicture: boolean) {
  const { hole, hub, clampOut, picOut, rim } = RIRI_DISC_RINGS;
  const rnd = rng(1337);
  // dark clear rim band with thin rings
  circle(ctx, 0, 0, rim);
  ctx.fillStyle = g(70, 0.45);
  ctx.fill();
  for (const [r, v, lw] of [
    [rim - 1, 160, 1.4],
    [rim - 3.5, 60, 0.8],
    [rim - 5, 105, 1],
    [rim - 9, 125, 1],
  ] as Array<[number, number, number]>) ringStroke(ctx, 0, 0, r, g(v), lw);
  if (!hasPicture) {
    // plain disc: silver data area with fine track banding and a soft light sweep
    circle(ctx, 0, 0, picOut);
    const rad = ctx.createRadialGradient(0, 0, clampOut, 0, 0, picOut);
    rad.addColorStop(0, g(150));
    rad.addColorStop(0.5, g(190));
    rad.addColorStop(1, g(130));
    ctx.fillStyle = rad;
    ctx.fill();
    for (let r = clampOut + 3; r < picOut; r += 1.6) ringStroke(ctx, 0, 0, r, g(rnd() < 0.5 ? 90 : 230, 0.05 + rnd() * 0.07), 0.8);
    // data / lead-in boundary rings
    ringStroke(ctx, 0, 0, clampOut + 14, g(240, 0.35), 1.2);
    ringStroke(ctx, 0, 0, 262, g(90, 0.35), 2);
  }
  ringStroke(ctx, 0, 0, picOut, g(215), 1.8);
  ringStroke(ctx, 0, 0, picOut + 3, g(40, 0.5), 1);
  // clamp ring: black with a mirror band, a bright ring at 114 and an edge at 130
  circle(ctx, 0, 0, clampOut);
  ctx.fillStyle = g(4);
  ctx.fill();
  for (let r = 98; r < 112; r += 1.25) ringStroke(ctx, 0, 0, r, g(rnd() < 0.5 ? 60 : 110, 0.35), 0.7);
  ringStroke(ctx, 0, 0, clampOut - 1, g(95), 1.6);
  ringStroke(ctx, 0, 0, clampOut - 5, g(35), 1);
  ringStroke(ctx, 0, 0, 114, g(185), 2.2);
  ringStroke(ctx, 0, 0, 117, g(90, 0.6), 0.8);
  ringStroke(ctx, 0, 0, 96, g(26), 3);
  ringStroke(ctx, 0, 0, 72, g(60), 1.4);
  // stacking ring: a moulded ring of small raised dashes (shows the spin)
  for (let i = 0; i < 90; i++) {
    const a = (i / 90) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 121, Math.sin(a) * 121);
    ctx.lineTo(Math.cos(a) * 126, Math.sin(a) * 126);
    ctx.strokeStyle = g(i % 2 ? 140 : 60, 0.6);
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }
  // printed micro-text ring (blocks of tiny marks, no readable text)
  for (let a = 0; a < Math.PI * 2 - 0.05; ) {
    const len = 0.02 + rnd() * 0.05;
    ctx.beginPath();
    ctx.arc(0, 0, 84, a, a + len);
    ctx.strokeStyle = g(150, 0.55);
    ctx.lineWidth = 3.2;
    ctx.stroke();
    a += len + 0.012 + (rnd() < 0.15 ? 0.06 : 0);
  }
  // silver hub: brushed concentric rings and a sparkle
  circle(ctx, 0, 0, hub);
  const hg = ctx.createRadialGradient(-14, -18, 4, 0, 0, hub);
  hg.addColorStop(0, g(220));
  hg.addColorStop(0.6, g(182));
  hg.addColorStop(1, g(158));
  ctx.fillStyle = hg;
  ctx.fill();
  for (let r = 16; r < hub - 1; r += 1.1) ringStroke(ctx, 0, 0, r, g(rnd() < 0.5 ? 90 : 255, 0.07 + rnd() * 0.12), 0.6);
  for (let i = 0; i < 1500; i++) {
    const a = rnd() * Math.PI * 2;
    const r = 16 + rnd() * (hub - 18);
    ctx.fillStyle = g(rnd() < 0.5 ? 70 : 255, 0.5);
    ctx.fillRect(Math.cos(a) * r, Math.sin(a) * r, 1 + rnd() * 1.2, 1 + rnd() * 1.2);
  }
  // printed ring on the hub (dashes at r 54-60)
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    if (i % 9 === 0) continue;
    ctx.beginPath();
    ctx.arc(0, 0, 57, a, a + 0.06);
    ctx.strokeStyle = g(70, 0.7);
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  ringStroke(ctx, 0, 0, hub, g(252), 2);
  ringStroke(ctx, 0, 0, hub - 3, g(60, 0.5), 0.8);
  ringStroke(ctx, 0, 0, hub - 8, g(120, 0.7), 1.4);
  ringStroke(ctx, 0, 0, 46, g(245), 1.6);
  ringStroke(ctx, 0, 0, 44, g(90, 0.6), 1.2);
  ringStroke(ctx, 0, 0, 34, g(230, 0.35), 0.8);
  ringStroke(ctx, 0, 0, 24, g(160, 0.8), 1.2);
  circle(ctx, 0, 0, hole);
  ctx.fillStyle = g(0);
  ctx.fill();
  ringStroke(ctx, 0, 0, hole + 1, g(130), 1.2);
  ringStroke(ctx, 0, 0, hole + 3.5, g(250, 0.5), 0.8);
}

/**
 * The disc bitmap (unrotated): the user's picture cover-cropped into the ring between the clamp ring
 * and the outer edge, edge-enhanced like the reference and graded with the player's tint. Drawn once
 * per photo / tint / scale.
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
      postProcess(pic, { unsharp: 1.5, radiusFrac: 0.006, edge: 0.55, grain: 9, curve: 0.55, seed: 21 });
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
    drawDiscStructure(sctx, hasPic);
    if (hasPic) {
      // punch the picture ring back out of the structure
      sctx.globalCompositeOperation = 'destination-out';
      sctx.beginPath();
      sctx.arc(0, 0, RIRI_DISC_RINGS.picOut - 1.3, 0, Math.PI * 2);
      sctx.arc(0, 0, RIRI_DISC_RINGS.clampOut + 0.5, 0, Math.PI * 2, true);
      sctx.fill('evenodd');
      sctx.globalCompositeOperation = 'source-over';
    }
    postProcess(st, { unsharp: 0.9, radiusFrac: 0.004, edge: 0.45, grain: 5, seed: 31 });
    applyRamp(st, lut);
    ctx.drawImage(st, 0, 0);
    st.width = 1;
    st.height = 1;
  }
  if (discCache.size > 6) discCache.delete(discCache.keys().next().value as string);
  discCache.set(key, c);
  return c;
}

const discGlowCache = new WeakMap<AnyCanvas, AnyCanvas | null>();

/** Small blurred copy of a disc bitmap (bloom source; rotated with the disc). */
export function getRiriDiscGlow(disc: AnyCanvas): AnyCanvas | null {
  if (discGlowCache.has(disc)) return discGlowCache.get(disc) ?? null;
  const gl = smallBlur(disc, 8);
  discGlowCache.set(disc, gl);
  return gl;
}

// ---- Static light over the disc --------------------------------------------------------------

export interface RiriSheenArt {
  canvas: AnyCanvas;
  /** Design-space origin of the bitmap. */
  x: number;
  y: number;
  k: number;
}

const sheenCache = new Map<string, RiriSheenArt>();

/** Light direction (radians, screen space): from the upper left, like the reference's highlights. */
const LIGHT_ANG = -2.35;

/**
 * The light that does NOT turn with the disc, so the disc visibly spins under it: the diffraction
 * rainbow of the data surface (two opposite fans along the light axis, hue running out along the
 * radius, strongest on the clear rim and, for a plain disc, over the whole data area), a soft
 * specular streak and the lid's specular arc. Screened over the disc each frame.
 */
export function getRiriSheen(
  player: RiriPlayerStyle,
  s: Pick<RiriSettings, 'tint' | 'tintColor'>,
  hasPicture: boolean,
  pxPerDesign: number
): RiriSheenArt | null {
  const k = artScale(pxPerDesign);
  const key = `${player}|${tintKey(s)}|${hasPicture ? 1 : 0}|${k}`;
  const hit = sheenCache.get(key);
  if (hit) return hit;
  const { cx, cy } = RIRI_DISC;
  const half = 310;
  const box = { x: cx - half, y: cy - half, w: 2 * half, h: 2 * half };
  const c = makeCanvas(box.w * k, box.h * k);
  const ctx = c?.getContext('2d') as Ctx | null;
  if (!c || !ctx) return null;
  ctx.setTransform(k, 0, 0, k, -box.x * k, -box.y * k);
  const { clampOut, picOut, rim } = RIRI_DISC_RINGS;
  const mono = s.tint === 'mono-red';
  const sat = s.tint === 'none' ? 95 : mono ? 80 : 70;
  const sector = (r0: number, r1: number, a0: number, a1: number, color: string) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r1, a0, a1);
    ctx.arc(cx, cy, r0, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };
  // diffraction fans: along the light axis and opposite it
  const dataA = hasPicture ? 0.08 : 0.42;
  const fanW = 0.42;
  const stepA = 0.02;
  const stepR = 3;
  for (const lobe of [LIGHT_ANG, LIGHT_ANG + Math.PI]) {
    for (let da = -fanW; da < fanW; da += stepA) {
      const prof = Math.cos((da / fanW) * (Math.PI / 2)) ** 2;
      for (let r = clampOut + 2; r < rim; r += stepR) {
        const onRim = r >= picOut - 1;
        const a = (onRim ? 0.85 : dataA) * prof;
        if (a < 0.01) continue;
        const hue = (((r - clampOut) / (rim - clampOut)) * 300 + da * 160 + (lobe === LIGHT_ANG ? 0 : 40) + 360) % 360;
        sector(r, Math.min(rim, r + stepR + 0.6), lobe + da, lobe + da + stepA + 0.004, `hsla(${hue.toFixed(0)},${sat}%,62%,${a.toFixed(3)})`);
      }
    }
  }
  // a faint rainbow all the way round the clear rim (hue follows the angle)
  for (let a = 0; a < Math.PI * 2; a += 0.03) {
    const hue = ((a / (Math.PI * 2)) * 720 + 30) % 360;
    sector(picOut + 1, rim - 1, a, a + 0.034, `hsla(${hue.toFixed(0)},${sat}%,60%,0.22)`);
  }
  // specular streak along the light axis (soft radial wedge) + a hot spot on the rim
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(LIGHT_ANG);
  const sg = ctx.createLinearGradient(0, -40, 0, 40);
  sg.addColorStop(0, 'rgba(255,255,255,0)');
  sg.addColorStop(0.5, `rgba(255,255,255,${hasPicture ? 0.12 : 0.22})`);
  sg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sg;
  ctx.beginPath();
  ctx.moveTo(clampOut, -10);
  ctx.lineTo(rim, -40);
  ctx.lineTo(rim, 40);
  ctx.lineTo(clampOut, 10);
  ctx.closePath();
  ctx.fill();
  const hs = ctx.createRadialGradient(rim - 6, 0, 0, rim - 6, 0, 22);
  hs.addColorStop(0, 'rgba(255,255,255,0.7)');
  hs.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hs;
  ctx.fillRect(rim - 30, -24, 48, 48);
  ctx.restore();
  // hub: a small static glint (the silver hub sparkles as it turns under it)
  const hg = ctx.createRadialGradient(cx - 22, cy - 26, 0, cx - 22, cy - 26, 30);
  hg.addColorStop(0, 'rgba(255,255,255,0.35)');
  hg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hg;
  ctx.fillRect(cx - 60, cy - 60, 80, 80);
  if (player === 'discman') discmanLidSpecular(ctx);
  // keep it inside the disc + lid
  ctx.globalCompositeOperation = 'destination-in';
  circle(ctx, cx, cy, rim + 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
  const art = { canvas: c, x: box.x, y: box.y, k };
  if (sheenCache.size > 6) sheenCache.delete(sheenCache.keys().next().value as string);
  sheenCache.set(key, art);
  return art;
}

/** Test hook: drop every cached bitmap. */
export function clearRiriArtCaches() {
  artCache.clear();
  discCache.clear();
  sheenCache.clear();
}
void RIRI_JEWEL;
export type { RiriTint };
