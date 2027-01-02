/**
 * Painted CD cases tilt in real 3D perspective (regression for "most of the CDs aren't tilted at all").
 * Draws the gold case artwork with @napi-rs/canvas (set CANVAS_MOD to run) and checks the pixels: the
 * silhouette has to be the trapezoid erok2Project predicts for the artwork rectangle (the right side
 * taller and wider at the default 15 degree yaw), flat at 0/0, and wider at the bottom for a pitch.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EROK2_CASE, erok2Project, erok2Unproject } from './sirErokV2Style';

const W = 1440;
const H = 1080;
const R = 238.4;
const DISC_X = 1146.5;
const DISC_Y = 541.4;
/** Gold artwork geometry (sirErokV2CdArt CASE_ART.gold) and its visible (alpha > 0) design rectangle. */
const GOLD = { cx: 403.1, cy: 355.1, k: 0.0034713 };
const TRIM = { x0: 68, y0: 59, x1: 697, y1: 656 };

test('erok2Unproject is the exact inverse of erok2Project', () => {
  for (const yaw of [-40, -15, 0, 15, 40]) {
    for (const pitch of [-30, 0, 30]) {
      for (const [x, y] of [
        [0, 0],
        [1.3, -1.1],
        [-1.35, 1.25],
        [0.4, 0.7],
      ] as const) {
        const p = erok2Project(x, y, yaw, pitch);
        const q = erok2Unproject(p.x, p.y, yaw, pitch);
        assert.ok(Math.abs(q.x - x) < 1e-9 && Math.abs(q.y - y) < 1e-9, `${yaw}/${pitch} ${x},${y} -> ${q.x},${q.y}`);
      }
    }
  }
});

type Napi = { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D } };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Img = { Image: new () => any };

function loadNapi(t: { skip: (m: string) => void }): (Napi & Img) | null {
  try {
    return createRequire(import.meta.url)(process.env.CANVAS_MOD || '@napi-rs/canvas') as Napi & Img;
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return null;
  }
}

/** Silhouette bbox (pixels with alpha > 24) of the gold case drawn at a tilt. */
async function silhouette(napi: Napi, yaw: number, pitch: number): Promise<{ x0: number; x1: number; y0: number; y1: number; col: (x: number) => number; row: (y: number) => number }> {
  const cv = napi.createCanvas(W, H);
  const ctx = cv.getContext('2d') as unknown as CanvasRenderingContext2D & { getImageData: (x: number, y: number, w: number, h: number) => { data: Uint8ClampedArray } };
  ctx.clearRect(0, 0, W, H);
  const mod = await import('./sirErokV2CdArt');
  mod.drawErok2CdArt(ctx as never, {
    style: 'gold',
    discX: DISC_X,
    discY: DISC_Y,
    R,
    pxR: R,
    yaw,
    pitch,
    spin: 0.3,
    t: 0,
    ink: '#ffffff',
    light: false,
    src: null,
    print: true,
    mono: false,
    cdMono: false,
  });
  const d = ctx.getImageData(0, 0, W, H).data;
  let x0 = W;
  let x1 = -1;
  let y0 = H;
  let y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (d[(y * W + x) * 4 + 3] > 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  const col = (x: number) => {
    let n = 0;
    for (let y = 0; y < H; y++) if (d[(y * W + x) * 4 + 3] > 24) n++;
    return n;
  };
  const row = (y: number) => {
    let n = 0;
    for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 24) n++;
    return n;
  };
  return { x0, x1, y0, y1, col, row };
}

/** The projected bounding box of the gold artwork's visible rectangle at a tilt (stage px). */
function projectedBox(yaw: number, pitch: number): { x0: number; x1: number; y0: number; y1: number } {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const dx of [TRIM.x0, TRIM.x1]) {
    for (const dy of [TRIM.y0, TRIM.y1]) {
      const q = erok2Project((dx - GOLD.cx) * GOLD.k, (dy - GOLD.cy) * GOLD.k, yaw, pitch, EROK2_CASE.focal);
      const X = DISC_X + q.x * R;
      const Y = DISC_Y + q.y * R;
      x0 = Math.min(x0, X);
      x1 = Math.max(x1, X);
      y0 = Math.min(y0, Y);
      y1 = Math.max(y1, Y);
    }
  }
  return { x0, x1, y0, y1 };
}

test('painted case: the drawn silhouette is the projected artwork trapezoid, not a flat affine box', async (t) => {
  const napi = loadNapi(t);
  if (!napi) return;
  const Base = napi.Image;
  class ShimImage extends Base {
    set src(v: string) {
      super.src = typeof v === 'string' && v.startsWith('file://') ? decodeURIComponent(new URL(v).pathname) : v;
    }
    get src() {
      return super.src;
    }
  }
  (globalThis as { Image?: unknown }).Image = ShimImage;
  (globalThis as { window?: unknown }).window ??= { dispatchEvent() {} };
  (globalThis as { Event?: unknown }).Event ??= class {
    constructor(public type: string) {}
  };
  const { setScratchCanvasFactory } = await import('./scratchCanvas');
  setScratchCanvasFactory((w, h) => napi.createCanvas(w, h) as never);
  const { preloadErok2CaseArt } = await import('./sirErokV2CdArt');
  await preloadErok2CaseArt('gold');
  await new Promise((r) => setTimeout(r, 50));

  // default tilt (yaw 15, pitch 0): the right side is nearer -> taller, the outline is a trapezoid
  const s15 = await silhouette(napi, 15, 0);
  const p15 = projectedBox(15, 0);
  for (const [name, got, want] of [
    ['x0', s15.x0, p15.x0],
    ['x1', s15.x1, p15.x1],
    ['y0', s15.y0, p15.y0],
    ['y1', s15.y1, p15.y1],
  ] as const) {
    assert.ok(Math.abs(got - want) < 6, `yaw 15 ${name}: drawn ${got} vs projected ${want.toFixed(1)}`);
  }
  // a flat affine draw would put the right edge at ~1380 and keep both edges the same height
  const wSpan = s15.x1 - s15.x0;
  const hLeft = s15.col(Math.round(s15.x0 + wSpan * 0.2));
  const hRight = s15.col(Math.round(s15.x0 + wSpan * 0.8));
  assert.ok(hRight / hLeft > 1.1, `right/left height ratio ${(hRight / hLeft).toFixed(3)} (flat would be 1)`);
  assert.ok(s15.y1 - s15.y0 > 500, 'the case is tall');

  // yaw 0, pitch 0: no tilt at all -> both edges the same height
  const s0 = await silhouette(napi, 0, 0);
  const w0 = s0.x1 - s0.x0;
  const h0L = s0.col(Math.round(s0.x0 + w0 * 0.2));
  const h0R = s0.col(Math.round(s0.x0 + w0 * 0.8));
  assert.ok(Math.abs(h0L - h0R) <= 2, `flat: ${h0L} vs ${h0R}`);

  // pitch 20 (yaw 0): the bottom is nearer -> wider than the top
  const sp = await silhouette(napi, 0, 20);
  const hSpan = sp.y1 - sp.y0;
  const wTop = sp.row(Math.round(sp.y0 + hSpan * 0.2));
  const wBot = sp.row(Math.round(sp.y0 + hSpan * 0.8));
  assert.ok(wBot / wTop > 1.1, `pitch: bottom/top width ${(wBot / wTop).toFixed(3)}`);
  const pp = projectedBox(0, 20);
  assert.ok(Math.abs(sp.y1 - pp.y1) < 6 && Math.abs(sp.y0 - pp.y0) < 6, `pitch 20 y: ${sp.y0},${sp.y1} vs ${pp.y0.toFixed(1)},${pp.y1.toFixed(1)}`);
});
