/**
 * "riri v1" ornaments: white vector flourishes around the player (not tinted, as in the reference),
 * drawn once with tapered calligraphic strokes and a filter-free soft glow, then cached.
 *  - ornate: the reference's top rule with an 8-petal flower and spiral scrolls, and the bottom double
 *    rule with a scallop shell between S-scrolls (positions measured on the stabilised reference)
 *  - sleigh: sleigh + rider + three galloping reindeer with a sparkle trail over the player
 *  - crown: a jewelled crown on the player's top-right corner
 */
import type { RiriOrnament } from '../types/studio';
import { circle, curl, drawWithGlow, makeCanvas, rng, taperStroke, type AnyCanvas, type Ctx } from './ririDraw';

export interface RiriOrnamentArt {
  canvas: AnyCanvas;
  /** Design-space origin of the bitmap. */
  x: number;
  y: number;
  k: number;
}

type Pt = [number, number];
type Seg = [Pt, Pt, Pt, Pt];

const ornCache = new Map<string, RiriOrnamentArt>();

function dot(ctx: Ctx, x: number, y: number, r: number) {
  circle(ctx, x, y, r);
  ctx.fill();
}

/** Mirror a segment chain about x = cx. */
const mirror = (segs: Seg[], cx: number): Seg[] => segs.map((s) => s.map(([x, y]) => [2 * cx - x, y]) as Seg);

/** Pointed (lanceolate) petal from the centre outward along angle a. */
function petal(ctx: Ctx, cx: number, cy: number, a: number, r0: number, r1: number, wid: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(a);
  ctx.beginPath();
  ctx.moveTo(r0, 0);
  ctx.bezierCurveTo(r0 + (r1 - r0) * 0.3, -wid, r0 + (r1 - r0) * 0.7, -wid * 0.8, r1, 0);
  ctx.bezierCurveTo(r0 + (r1 - r0) * 0.7, wid * 0.8, r0 + (r1 - r0) * 0.3, wid, r0, 0);
  ctx.fill();
  ctx.restore();
}

/** A rule (line) that swells slightly toward the middle, with end dots. */
function rule(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, wEnd: number, wMid: number, dotR: number) {
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  taperStroke(
    ctx,
    [
      [[x0, y0], [x0 + (mx - x0) / 3, y0 + (my - y0) / 3], [x0 + (2 * (mx - x0)) / 3, y0 + (2 * (my - y0)) / 3], [mx, my]],
      [[mx, my], [mx + (x1 - mx) / 3, my + (y1 - my) / 3], [mx + (2 * (x1 - mx)) / 3, my + (2 * (y1 - my)) / 3], [x1, y1]],
    ],
    wEnd,
    wMid,
    wEnd,
    20
  );
  if (dotR > 0) {
    dot(ctx, x0, y0, dotR);
    dot(ctx, x1, y1, dotR);
  }
}

function drawOrnate(ctx: Ctx) {
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  // ---- top rule: line through an 8-petal flower, spiral scrolls riding on it
  const y0 = 176;
  const y1 = 162;
  const yAt = (x: number) => y0 + ((x - 996) / (1624 - 996)) * (y1 - y0);
  rule(ctx, 996, y0, 1624, y1, 2.2, 4.2, 5.5);
  // small spindle swellings either side of the flower
  for (const sx of [1262, 1352]) {
    ctx.beginPath();
    ctx.ellipse(sx, yAt(sx), 9, 2.6, Math.atan2(y1 - y0, 628), 0, Math.PI * 2);
    ctx.fill();
  }
  const fx = 1307;
  const fy = yAt(fx);
  for (let i = 0; i < 8; i++) petal(ctx, fx, fy, (i / 8) * Math.PI * 2 - Math.PI / 2, 6, 31, 8.5);
  // flower eye: dark ring round a bright pistil
  ctx.fillStyle = '#000';
  dot(ctx, fx, fy, 7.5);
  ctx.fillStyle = '#fff';
  dot(ctx, fx, fy, 4.2);
  // scrolls: a C-curve leaving the rule and winding into a spiral, plus a smaller inner curl
  ctx.globalAlpha = 0.82;
  for (const dir of [-1, 1] as const) {
    const sx = fx + dir * 58;
    const base = yAt(sx);
    const tip: Pt = [fx + dir * 128, yAt(fx + dir * 128) - 22];
    taperStroke(
      ctx,
      [[[sx, base - 1], [sx + dir * 20, base - 26], [tip[0] - dir * 36, tip[1] - 22], tip]],
      1.2,
      3.4,
      2.4,
      30
    );
    curl(ctx, tip[0], tip[1], 13, dir === 1 ? -Math.PI / 2 : -Math.PI / 2, 0.85, dir === 1 ? 1 : -1, 2.4, 1);
    // the outer tail drooping back onto the rule
    const ox = fx + dir * 210;
    taperStroke(
      ctx,
      [[[tip[0] + dir * 6, tip[1] - 4], [tip[0] + dir * 40, tip[1] - 26], [ox - dir * 20, yAt(ox) - 34], [ox, yAt(ox) - 6]]],
      2.6,
      3,
      1,
      30
    );
    curl(ctx, fx + dir * 96, yAt(fx + dir * 96) - 8, 6.5, Math.PI / 2, 0.8, dir === 1 ? -1 : 1, 1.8, 0.8);
  }
  ctx.globalAlpha = 1;

  // ---- bottom: double rule, then a scallop shell between two S-scrolls
  // (traced on a tilted reference frame: parallel to the top rule; the renderer levels all three)
  rule(ctx, 1004, 911, 1644, 896.7, 2.4, 3.6, 4.2);
  for (const xx of [1020, 1031, 1617, 1628]) dot(ctx, xx, 911 - ((xx - 1004) / 640) * 12, 2.4);
  rule(ctx, 1064, 921, 1580, 909.5, 1.6, 2.4, 3.2);
  const cx = 1324;
  const cy = 942;
  // S-scrolls: from beside the shell up over a crest, down through a trough, out into a spiral
  for (const dir of [-1, 1] as const) {
    const seg: Seg[] = [
      [[cx + 16, cy - 2], [cx + 30, cy - 22], [cx + 52, cy - 24], [cx + 66, cy - 12]],
      [[cx + 66, cy - 12], [cx + 82, cy + 2], [cx + 96, cy + 24], [cx + 120, cy + 18]],
      [[cx + 120, cy + 18], [cx + 138, cy + 13], [cx + 142, cy - 4], [cx + 132, cy - 9]],
    ];
    const segs = dir === 1 ? seg : mirror(seg, cx);
    taperStroke(ctx, segs, 2, 5, 2.2, 26);
    const end = segs[2][3];
    curl(ctx, end[0], end[1], 7, dir === 1 ? -Math.PI * 0.85 : -Math.PI * 0.15, 0.85, dir === 1 ? -1 : 1, 2.2, 1);
    // a small leaf curling under the shell
    const leaf: Seg[] = [[[cx + 8, cy + 10], [cx + 20, cy + 14], [cx + 30, cy + 22], [cx + 26, cy + 30]]];
    taperStroke(ctx, dir === 1 ? leaf : mirror(leaf, cx), 4.5, 4, 0.8, 18);
  }
  // scallop shell: fan of ribs under a rounded crown, with a small hinge below
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(0, 20);
  ctx.bezierCurveTo(-24, 6, -22, -20, 0, -22);
  ctx.bezierCurveTo(22, -20, 24, 6, 0, 20);
  ctx.fill();
  ctx.fillStyle = '#000';
  for (let i = -3; i <= 3; i++) {
    const a = -Math.PI / 2 + i * 0.27;
    ctx.save();
    ctx.translate(0, 16);
    ctx.rotate(a + Math.PI / 2);
    ctx.beginPath();
    ctx.ellipse(0, -18, 1.3, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.ellipse(0, -21, 8, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-7, 18);
  ctx.lineTo(7, 18);
  ctx.lineTo(0, 30);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// ---- Sleigh --------------------------------------------------------------------------------------

/** Galloping reindeer silhouette facing right, origin mid-body, ~110 px wide at s = 1. */
function reindeer(ctx: Ctx, x: number, y: number, s: number, phase = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.fillStyle = '#fff';
  // body: deep chest, arched back, tucked rump
  ctx.beginPath();
  ctx.moveTo(24, -10);
  ctx.bezierCurveTo(14, -15, -12, -14, -28, -11);
  ctx.bezierCurveTo(-36, -9, -38, 0, -33, 6);
  ctx.bezierCurveTo(-24, 11, -6, 10, 8, 10);
  ctx.bezierCurveTo(20, 10, 30, 5, 30, -2);
  ctx.closePath();
  ctx.fill();
  // tail tuft
  ctx.beginPath();
  ctx.ellipse(-37, -11, 5, 3, -0.7, 0, Math.PI * 2);
  ctx.fill();
  // neck rising to the head
  taperStroke(ctx, [[[18, -6], [26, -16], [32, -26], [37, -34]]], 16, 11, 9, 16);
  // head with snout and a lifted nose
  ctx.beginPath();
  ctx.moveTo(33, -40);
  ctx.bezierCurveTo(40, -44, 48, -40, 56, -35);
  ctx.bezierCurveTo(59, -33, 58, -29, 54, -29);
  ctx.bezierCurveTo(48, -28, 42, -27, 36, -28);
  ctx.bezierCurveTo(31, -30, 30, -37, 33, -40);
  ctx.fill();
  // ear
  ctx.beginPath();
  ctx.ellipse(31, -41, 6, 2.4, -0.5, 0, Math.PI * 2);
  ctx.fill();
  // antlers: curved main beams with forward tines
  for (const [ox, sc] of [
    [0, 1],
    [-5, 0.86],
  ] as Array<[number, number]>) {
    const bx = 36 + ox;
    taperStroke(ctx, [[[bx, -42], [bx - 6 * sc, -54 * sc - 4], [bx - 14 * sc, -64 * sc - 4], [bx - 8 * sc, -76 * sc - 4]]], 3.6, 2.6, 1.2, 16);
    for (const [u, len] of [
      [0.35, 9],
      [0.6, 11],
      [0.85, 7],
    ] as Array<[number, number]>) {
      const px = bx - 6 * sc - (14 * sc - 6 * sc) * u;
      const py = -42 - (34 * sc) * u;
      taperStroke(ctx, [[[px, py], [px + len * 0.4 * sc, py - 2], [px + len * 0.8 * sc, py - 5], [px + len * sc, py - 9]]], 2.2, 1.6, 0.8, 10);
    }
  }
  // legs: two reaching forward, two kicking back (a flying gallop); hooves at the ends
  const sw = Math.sin(phase) * 3;
  const legs: Seg[] = [
    [[16, 4], [26, 12], [36, 16 + sw], [48, 13 + sw]],
    [[10, 6], [16, 18], [22, 24], [16, 32]],
    [[-24, 2], [-36, 12], [-46, 18 - sw], [-60, 20 - sw]],
    [[-18, 6], [-22, 18], [-26, 24], [-20, 34]],
  ];
  for (const l of legs) {
    taperStroke(ctx, [l], 9, 4.6, 3.2, 14);
    ctx.beginPath();
    ctx.ellipse(l[3][0], l[3][1], 3.4, 2.4, 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawSleigh(ctx: Ctx) {
  ctx.fillStyle = '#fff';
  // sparkle trail from the top-left corner of the player: dots + a few 4-point stars
  const rnd = rng(99);
  for (let i = 0; i < 70; i++) {
    const u = i / 69;
    const x = 996 + u * 200 + (rnd() - 0.5) * 8;
    const y = 204 - u * 8 + (rnd() - 0.5) * 22 * (1 - u * 0.5);
    ctx.globalAlpha = 0.3 + 0.7 * rnd();
    dot(ctx, x, y, 0.8 + rnd() * 2.8 * (0.4 + u * 0.6));
  }
  for (const [sx, sy, sr] of [
    [1030, 196, 8],
    [1090, 210, 6],
    [1150, 194, 9],
  ] as Array<[number, number, number]>) {
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const r = i % 2 ? sr * 0.22 : sr;
      ctx.lineTo(sx + Math.cos(a) * r, sy + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // sleigh: high scrolled front, seat back, curved body
  ctx.beginPath();
  ctx.moveTo(1198, 150);
  ctx.bezierCurveTo(1196, 140, 1206, 134, 1214, 140);
  ctx.lineTo(1222, 168);
  ctx.lineTo(1286, 170);
  ctx.bezierCurveTo(1300, 168, 1306, 154, 1304, 140);
  ctx.bezierCurveTo(1303, 130, 1312, 126, 1318, 132);
  ctx.bezierCurveTo(1322, 150, 1316, 184, 1294, 196);
  ctx.lineTo(1222, 198);
  ctx.bezierCurveTo(1206, 196, 1200, 176, 1198, 150);
  ctx.fill();
  // body ornament cut-out (a swirl on the side panel)
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.ellipse(1258, 184, 18, 4, -0.05, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  curl(ctx, 1312, 136, 7, Math.PI, 0.9, -1, 2.6, 1.2);
  // runner with a curled front and struts
  taperStroke(ctx, [[[1192, 210], [1240, 212], [1290, 212], [1318, 206]], [[1318, 206], [1334, 200], [1336, 184], [1326, 182]]], 3.2, 4, 2.2, 20);
  curl(ctx, 1326, 182, 5, Math.PI * 0.6, 0.8, -1, 2.2, 1);
  for (const sx of [1216, 1256, 1292]) taperStroke(ctx, [[[sx, 197], [sx, 201], [sx, 205], [sx, 210]]], 3, 3, 3, 4);
  // rider: coat, head, beard, hat with a flopping pompom, arm holding the reins
  ctx.beginPath();
  ctx.moveTo(1232, 168);
  ctx.bezierCurveTo(1228, 148, 1236, 134, 1250, 132);
  ctx.bezierCurveTo(1262, 132, 1268, 146, 1268, 168);
  ctx.closePath();
  ctx.fill();
  dot(ctx, 1251, 122, 10);
  ctx.beginPath();
  ctx.moveTo(1242, 114);
  ctx.bezierCurveTo(1246, 100, 1262, 96, 1270, 106);
  ctx.lineTo(1260, 116);
  ctx.closePath();
  ctx.fill();
  dot(ctx, 1272, 108, 4);
  ctx.beginPath();
  ctx.moveTo(1244, 126);
  ctx.bezierCurveTo(1248, 140, 1258, 142, 1262, 128);
  ctx.fill();
  taperStroke(ctx, [[[1262, 146], [1274, 140], [1284, 138], [1292, 140]]], 7, 5, 4, 12);
  // sack behind the rider
  ctx.beginPath();
  ctx.moveTo(1214, 168);
  ctx.bezierCurveTo(1206, 150, 1212, 128, 1226, 128);
  ctx.bezierCurveTo(1238, 128, 1240, 150, 1234, 168);
  ctx.closePath();
  ctx.fill();
  dot(ctx, 1224, 124, 4);
  // reins to the lead reindeer
  ctx.globalAlpha = 0.85;
  taperStroke(ctx, [[[1292, 140], [1400, 128], [1500, 124], [1600, 112]]], 1.4, 1.6, 1.2, 30);
  ctx.globalAlpha = 1;
  reindeer(ctx, 1388, 162, 0.9, 0);
  reindeer(ctx, 1488, 155, 0.9, 1.4);
  reindeer(ctx, 1586, 144, 0.9, 2.6);
}

// ---- Crown -------------------------------------------------------------------------------------

function drawCrown(ctx: Ctx) {
  ctx.save();
  ctx.translate(1612, 214);
  ctx.rotate(-0.22);
  ctx.fillStyle = '#fff';
  // body: band + five points joined by scalloped arches
  ctx.beginPath();
  ctx.moveTo(-58, 34);
  ctx.quadraticCurveTo(0, 46, 58, 34);
  ctx.lineTo(60, 16);
  ctx.lineTo(70, -30);
  ctx.quadraticCurveTo(52, -6, 36, -4);
  ctx.lineTo(24, -48);
  ctx.quadraticCurveTo(14, -14, 0, -10);
  ctx.quadraticCurveTo(-14, -14, -24, -48);
  ctx.lineTo(-36, -4);
  ctx.quadraticCurveTo(-52, -6, -70, -30);
  ctx.lineTo(-60, 16);
  ctx.closePath();
  ctx.fill();
  // centre point with a cross
  ctx.beginPath();
  ctx.moveTo(-9, -6);
  ctx.quadraticCurveTo(0, -30, 0, -48);
  ctx.quadraticCurveTo(0, -30, 9, -6);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(-2.2, -66, 4.4, 18);
  ctx.fillRect(-7, -60, 14, 4.4);
  // orbs on the points
  for (const [x, y, r] of [
    [-70, -34, 6],
    [-24, -53, 6],
    [24, -53, 6],
    [70, -34, 6],
    [0, -46, 4],
  ] as Array<[number, number, number]>) dot(ctx, x, y, r);
  // dark detail: band edges, jewels, pearl rows, fleur cut-outs
  ctx.fillStyle = '#000';
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-58, 20);
  ctx.quadraticCurveTo(0, 32, 58, 20);
  ctx.stroke();
  for (let i = -6; i <= 6; i++) {
    const x = i * 9;
    const yy = 25 + 6 * (1 - (x / 60) ** 2);
    dot(ctx, x, yy + 9, 1.4);
  }
  for (const [x, kind] of [
    [-38, 'o'],
    [-19, 'd'],
    [0, 'o'],
    [19, 'd'],
    [38, 'o'],
  ] as Array<[number, string]>) {
    const yy = 27 + 6 * (1 - (x / 60) ** 2);
    ctx.beginPath();
    if (kind === 'o') ctx.ellipse(x, yy, 5.5, 4.2, 0, 0, Math.PI * 2);
    else {
      ctx.moveTo(x, yy - 5);
      ctx.lineTo(x + 4.5, yy);
      ctx.lineTo(x, yy + 5);
      ctx.lineTo(x - 4.5, yy);
      ctx.closePath();
    }
    ctx.fill();
  }
  // jewel glints
  ctx.fillStyle = '#fff';
  for (const x of [-38, 0, 38]) dot(ctx, x - 1.6, 25.5 + 6 * (1 - (x / 60) ** 2), 1.1);
  ctx.fillStyle = '#000';
  // arches: a row of pearls inside each scallop
  for (const [ax, ay] of [
    [-48, -2],
    [-14, -10],
    [14, -10],
    [48, -2],
  ] as Array<[number, number]>) {
    for (let i = 0; i < 3; i++) dot(ctx, ax + (i - 1) * 6, ay + 6 + Math.abs(i - 1) * 2, 1.5);
  }
  // fleur-de-lis cut-out at the centre front
  ctx.beginPath();
  ctx.moveTo(0, 2);
  ctx.bezierCurveTo(-4, 6, -3, 12, 0, 15);
  ctx.bezierCurveTo(3, 12, 4, 6, 0, 2);
  ctx.fill();
  for (const d of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(d * 1.5, 12);
    ctx.bezierCurveTo(d * 8, 8, d * 9, 14, d * 5, 16);
    ctx.lineTo(d * 1.5, 14);
    ctx.fill();
  }
  ctx.restore();
}

/** Ornament bitmap with a soft white glow (drawn once, no ctx.filter). */
export function getRiriOrnament(orn: RiriOrnament, pxPerDesign: number): RiriOrnamentArt | null {
  if (orn === 'none') return null;
  const k = Math.max(0.25, Math.min(2.5, Math.ceil(pxPerDesign * 8) / 8));
  const key = `${orn}|${k}`;
  const hit = ornCache.get(key);
  if (hit) return hit;
  const box =
    orn === 'ornate' ? { x: 970, y: 120, w: 700, h: 860 } : orn === 'sleigh' ? { x: 970, y: 60, w: 700, h: 180 } : { x: 1515, y: 110, w: 205, h: 185 };
  const tmp = makeCanvas(box.w * k, box.h * k);
  const c = makeCanvas(box.w * k, box.h * k);
  if (!c || !tmp) return null;
  const tctx = tmp.getContext('2d') as Ctx;
  tctx.setTransform(k, 0, 0, k, -box.x * k, -box.y * k);
  if (orn === 'ornate') drawOrnate(tctx);
  else if (orn === 'sleigh') drawSleigh(tctx);
  else drawCrown(tctx);
  const ctx = c.getContext('2d') as Ctx;
  drawWithGlow(ctx, tmp, 0.75, 4);
  tmp.width = 1;
  tmp.height = 1;
  const art = { canvas: c, x: box.x, y: box.y, k };
  if (ornCache.size > 6) ornCache.delete(ornCache.keys().next().value as string);
  ornCache.set(key, art);
  return art;
}
