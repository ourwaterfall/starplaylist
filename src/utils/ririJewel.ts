/**
 * "riri v1" Basic CD case (jewel case), top-down: hinge spine on the left, black disc tray under a
 * thick clear lid. Drawn once into the cached player bitmaps by ririPlayer.ts (back = tray under the
 * disc, front = rosette + clear lid over it). Design px, 1920x1080 space.
 */
import { RIRI_DISC } from './ririStyle';
import { circle, doubleEdgeRect, g, rng, ringStroke, roundRectPath, scratchesAndDust, type Ctx } from './ririDraw';

/** Jewel case: 142x125 mm, top-down, hinge spine on the left, disc tray inside. */
export const RIRI_JEWEL = { x: 996, y: 238, w: 650, h: 600 };

export function drawJewelBack(ctx: Ctx) {
  const { x, y, w, h } = RIRI_JEWEL;
  const { cx, cy } = RIRI_DISC;
  const rnd = rng(606);
  // clear base under the tray (seen at the edges)
  roundRectPath(ctx, x + 2, y + 2, w - 4, h - 4, 7);
  ctx.fillStyle = g(36);
  ctx.fill();
  // tray (matte black plastic) with a stippled texture
  const tx = x + 30;
  const ty = y + 6;
  const tw = w - 36;
  const th = h - 12;
  roundRectPath(ctx, tx, ty, tw, th, 8);
  const tg = ctx.createLinearGradient(tx, ty, tx + tw, ty + th);
  tg.addColorStop(0, g(30));
  tg.addColorStop(1, g(18));
  ctx.fillStyle = tg;
  ctx.fill();
  ctx.save();
  ctx.clip();
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = g(rnd() < 0.5 ? 70 : 0, 0.35);
    ctx.fillRect(tx + rnd() * tw, ty + rnd() * th, 1.1, 1.1);
  }
  // corner pads: ribbed triangles in the four corners of the tray
  for (const [ax, ay, sx, sy] of [
    [tx + 6, ty + 6, 1, 1],
    [tx + tw - 6, ty + 6, -1, 1],
    [tx + 6, ty + th - 6, 1, -1],
    [tx + tw - 6, ty + th - 6, -1, -1],
  ]) {
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax + sx * 96, ay);
    ctx.lineTo(ax, ay + sy * 96);
    ctx.closePath();
    ctx.fillStyle = g(42);
    ctx.fill();
    ctx.strokeStyle = g(170, 0.7);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    for (let k = 14; k < 92; k += 9) {
      ctx.beginPath();
      ctx.moveTo(ax + sx * k, ay);
      ctx.lineTo(ax, ay + sy * k);
      ctx.strokeStyle = g(150, 0.35);
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
  }
  ctx.restore();
  ctx.strokeStyle = g(140, 0.85);
  ctx.lineWidth = 1.5;
  roundRectPath(ctx, tx, ty, tw, th, 8);
  ctx.stroke();
  doubleEdgeRect(ctx, tx + 4, ty + 4, tw - 8, th - 8, 6, 160, 3);
  // tray finger notches left/right of the disc (scooped, lit from the top)
  for (const nx of [x + 46, x + w - 16]) {
    ctx.beginPath();
    ctx.ellipse(nx, cy, 12, 50, 0, 0, Math.PI * 2);
    const ng = ctx.createLinearGradient(nx, cy - 50, nx, cy + 50);
    ng.addColorStop(0, g(10));
    ng.addColorStop(1, g(70));
    ctx.fillStyle = ng;
    ctx.fill();
    ctx.strokeStyle = g(200, 0.75);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(nx, cy, 8, 44, 0, Math.PI * 0.1, Math.PI * 0.9);
    ctx.strokeStyle = g(230, 0.35);
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  // the tray's disc seat: stepped rings
  circle(ctx, cx, cy, 306);
  ctx.fillStyle = g(26);
  ctx.fill();
  ringStroke(ctx, cx, cy, 306, g(170, 0.85), 1.6);
  ringStroke(ctx, cx, cy, 301, g(10, 0.9), 2);
  ringStroke(ctx, cx, cy, 297, g(120, 0.6), 1);
  // raised support ring under the disc's clamp area
  ringStroke(ctx, cx, cy, 120, g(120, 0.7), 1.4);
  ringStroke(ctx, cx, cy, 116, g(20, 0.8), 1.4);
}

export function drawJewelFront(ctx: Ctx) {
  const { x, y, w, h } = RIRI_JEWEL;
  const { cx, cy } = RIRI_DISC;
  // the rosette hub: 12 springy teeth through the disc hole, with a central button
  circle(ctx, cx, cy, 40);
  ctx.fillStyle = g(25, 0.85);
  ctx.fill();
  ringStroke(ctx, cx, cy, 40, g(220, 0.7), 1.2);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(15, -4.2);
    ctx.lineTo(36, -2.2);
    ctx.quadraticCurveTo(38.5, 0, 36, 2.2);
    ctx.lineTo(15, 4.2);
    ctx.closePath();
    const tg = ctx.createLinearGradient(0, -4, 0, 4);
    tg.addColorStop(0, g(250));
    tg.addColorStop(0.5, g(140));
    tg.addColorStop(1, g(60));
    ctx.fillStyle = tg;
    ctx.fill();
    ctx.strokeStyle = g(255, 0.85);
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.restore();
  }
  circle(ctx, cx, cy, 15);
  const bg = ctx.createRadialGradient(cx - 4, cy - 5, 1, cx, cy, 15);
  bg.addColorStop(0, g(240));
  bg.addColorStop(1, g(90));
  ctx.fillStyle = bg;
  ctx.fill();
  ringStroke(ctx, cx, cy, 15, g(255), 1.2);
  ringStroke(ctx, cx, cy, 9, g(60, 0.7), 0.8);

  // clear lid with a thick edge: outer line, a dark refraction line, a bright inner wall
  roundRectPath(ctx, x, y, w, h, 7);
  ctx.fillStyle = g(220, 0.06);
  ctx.fill();
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 7);
  roundRectPath(ctx, x + 10, y + 10, w - 20, h - 20, 4, false);
  ctx.clip('evenodd');
  // edge band: brighter toward the outside (the thickness of the plastic catching light)
  for (const [ins, a] of [
    [0, 0.2],
    [4, 0.1],
    [7, 0.16],
  ] as Array<[number, number]>) {
    roundRectPath(ctx, x + ins, y + ins, w - 2 * ins, h - 2 * ins, Math.max(2, 7 - ins / 2));
    ctx.fillStyle = g(255, a);
    ctx.fill();
  }
  ctx.restore();
  roundRectPath(ctx, x, y, w, h, 7);
  ctx.strokeStyle = g(252);
  ctx.lineWidth = 2.6;
  ctx.stroke();
  roundRectPath(ctx, x + 3.5, y + 3.5, w - 7, h - 7, 6);
  ctx.strokeStyle = g(10, 0.55);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  roundRectPath(ctx, x + 7, y + 7, w - 14, h - 14, 5);
  ctx.strokeStyle = g(225, 0.6);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  roundRectPath(ctx, x + 10, y + 10, w - 20, h - 20, 4);
  ctx.strokeStyle = g(255, 0.22);
  ctx.lineWidth = 0.8;
  ctx.stroke();
  // corner glints
  for (const [gx, gy] of [
    [x + 6, y + 6],
    [x + w - 6, y + 6],
    [x + 6, y + h - 6],
    [x + w - 6, y + h - 6],
  ]) {
    const gl = ctx.createRadialGradient(gx, gy, 0, gx, gy, 18);
    gl.addColorStop(0, g(255, 0.28));
    gl.addColorStop(1, g(255, 0));
    ctx.fillStyle = gl;
    ctx.fillRect(gx - 18, gy - 18, 36, 36);
  }

  // spine: ribbed clear strip with two cylindrical hinge knuckles and their pins
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, 26, h);
  ctx.clip();
  const sg = ctx.createLinearGradient(x, 0, x + 26, 0);
  sg.addColorStop(0, g(255, 0.28));
  sg.addColorStop(0.4, g(120, 0.12));
  sg.addColorStop(1, g(255, 0.2));
  ctx.fillStyle = sg;
  ctx.fillRect(x, y, 26, h);
  for (let rx = x + 5; rx < x + 24; rx += 3.5) {
    ctx.beginPath();
    ctx.moveTo(rx, y + 44);
    ctx.lineTo(rx, y + h - 44);
    ctx.strokeStyle = g(255, 0.12);
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(x + 26, y + 4);
  ctx.lineTo(x + 26, y + h - 4);
  ctx.strokeStyle = g(245, 0.9);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + 29.5, y + 8);
  ctx.lineTo(x + 29.5, y + h - 8);
  ctx.strokeStyle = g(255, 0.3);
  ctx.lineWidth = 0.8;
  ctx.stroke();
  for (const ky of [y + 2, y + h - 40]) {
    roundRectPath(ctx, x - 8, ky, 30, 38, 6);
    const kg = ctx.createLinearGradient(x - 8, 0, x + 22, 0);
    kg.addColorStop(0, g(90, 0.7));
    kg.addColorStop(0.35, g(250, 0.8));
    kg.addColorStop(0.6, g(130, 0.6));
    kg.addColorStop(1, g(60, 0.7));
    ctx.fillStyle = kg;
    ctx.fill();
    ctx.strokeStyle = g(250, 0.95);
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // knuckle rings
    for (let ry = ky + 6; ry < ky + 34; ry += 7) {
      ctx.beginPath();
      ctx.moveTo(x - 6, ry);
      ctx.lineTo(x + 20, ry);
      ctx.strokeStyle = g(30, 0.4);
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
    circle(ctx, x + 7, ky + 19, 3.2);
    ctx.fillStyle = g(20);
    ctx.fill();
    ringStroke(ctx, x + 7, ky + 19, 3.2, g(255, 0.9), 0.9);
  }
  // booklet tabs: two on the right inner edge, two by the spine (they hold the cover insert)
  for (const ty of [y + 54, y + h - 92]) {
    ctx.beginPath();
    ctx.moveTo(x + w - 10, ty);
    ctx.lineTo(x + w - 24, ty + 6);
    ctx.lineTo(x + w - 24, ty + 32);
    ctx.lineTo(x + w - 10, ty + 38);
    ctx.closePath();
    ctx.fillStyle = g(230, 0.22);
    ctx.fill();
    ctx.strokeStyle = g(250, 0.9);
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + w - 13, ty + 5);
    ctx.lineTo(x + w - 13, ty + 33);
    ctx.strokeStyle = g(255, 0.45);
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  for (const ty of [y + 70, y + h - 106]) {
    roundRectPath(ctx, x + 30, ty, 12, 36, 3);
    ctx.fillStyle = g(230, 0.18);
    ctx.fill();
    ctx.strokeStyle = g(245, 0.8);
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }
  // lid tabs on the right edge (the snap that keeps it shut)
  for (const ty of [y + 40, y + h - 70]) {
    roundRectPath(ctx, x + w - 4, ty, 8, 30, 3);
    ctx.fillStyle = g(200, 0.3);
    ctx.fill();
    ctx.strokeStyle = g(240, 0.85);
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  // lid: wear, then reflections
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 7);
  ctx.clip();
  scratchesAndDust(ctx, { x, y, w, h }, 23, 1.1, { cx, cy });
  const sheen = ctx.createLinearGradient(x + 80, y, x + w - 80, y + h);
  sheen.addColorStop(0, g(255, 0));
  sheen.addColorStop(0.3, g(255, 0));
  sheen.addColorStop(0.38, g(255, 0.13));
  sheen.addColorStop(0.41, g(255, 0.04));
  sheen.addColorStop(0.44, g(255, 0.08));
  sheen.addColorStop(0.5, g(255, 0));
  sheen.addColorStop(0.7, g(255, 0));
  sheen.addColorStop(0.76, g(255, 0.07));
  sheen.addColorStop(0.8, g(255, 0));
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}
