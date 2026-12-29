/**
 * TikTok watermark (Watermark v3) hugging the words on screen: the real ink of the text (textInk),
 * the rows it sits against, a clear space that scales with the text, safe margins, the no-lyric
 * fallback (never a fixed spot on the middle left), and a glide that is a pure function of time.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricStyleConfig } from '../types/studio';
import {
  beginTikTokFrame,
  drawTikTokWatermark,
  noteTikTokAnchor,
  noteTikTokAvoid,
  tiktokFollowStep,
  tiktokGap,
  tiktokGlideEase,
  tiktokIdleBox,
  tiktokPlace,
  tiktokStats,
  tiktokTextLayout,
  _resetTikTokFollow,
  type TikTokBox,
  type TikTokFollowTrack,
} from './tiktokWatermark';
import { beginInkFrame, colourAlpha, frameInk, watchTextInk } from './textInk';
import { setScratchCanvasFactory, type ScratchCanvas } from './scratchCanvas';

// ---- a tiny 2D context that measures text like a 0.7 em cap / 0.2 em descender font ---------------

type Mat = { a: number; b: number; c: number; d: number; e: number; f: number };

class FakeCtx {
  canvas: { width: number; height: number; getContext: () => FakeCtx };
  globalAlpha = 1;
  fillStyle: unknown = '#fff';
  strokeStyle: unknown = '#fff';
  lineWidth = 1;
  filter = 'none';
  font = '100px sans-serif';
  textAlign = 'left';
  globalCompositeOperation = 'source-over';
  shadowColor = '';
  shadowBlur = 0;
  m: Mat = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  constructor(w: number, h: number) {
    this.canvas = { width: w, height: h, getContext: () => this };
  }
  private px(): number {
    return parseFloat(/([\d.]+)px/.exec(this.font)?.[1] ?? '10');
  }
  measureText(t: string) {
    const px = this.px();
    const w = t.length * 0.5 * px;
    const left = this.textAlign === 'center' ? w / 2 : this.textAlign === 'right' ? w : 0;
    return { width: w, actualBoundingBoxLeft: left, actualBoundingBoxRight: w - left, actualBoundingBoxAscent: 0.7 * px, actualBoundingBoxDescent: 0.2 * px } as unknown as TextMetrics;
  }
  getTransform() {
    return { ...this.m } as unknown as DOMMatrix;
  }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.m = { a, b, c, d, e, f };
  }
  translate(x: number, y: number) {
    this.m = { ...this.m, e: this.m.e + this.m.a * x + this.m.c * y, f: this.m.f + this.m.b * x + this.m.d * y };
  }
  scale(k: number) {
    this.m = { ...this.m, a: this.m.a * k, b: this.m.b * k, c: this.m.c * k, d: this.m.d * k };
  }
  fillText(..._args: unknown[]) {
    void _args;
  }
  strokeText(..._args: unknown[]) {
    void _args;
  }
  drawImage(..._args: unknown[]) {
    void _args;
  }
  clearRect(..._args: unknown[]) {
    void _args;
  }
  fillRect(..._args: unknown[]) {
    void _args;
  }
  save() {}
  restore() {}
  createLinearGradient() {
    return { addColorStop() {} };
  }
  createRadialGradient() {
    return { addColorStop() {} };
  }
  quadraticCurveTo() {}
  bezierCurveTo() {}
  setLineDash() {}
  arcTo() {}
  beginPath() {}
  arc() {}
  fill() {}
  stroke() {}
  moveTo() {}
  lineTo() {}
  closePath() {}
  clip() {}
  rect() {}
  ellipse() {}
}

const fakeCanvas = (w: number, h: number) => new FakeCtx(w, h).canvas as unknown as ScratchCanvas;

function overlaps(a: TikTokBox, b: TikTokBox): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

// ---- textInk ---------------------------------------------------------------------------------------

test('textInk: text drawn on the frame, through a transform, and through a cached sprite lands on the frame', () => {
  const frame = new FakeCtx(1000, 1000);
  watchTextInk(frame);
  beginInkFrame(frame);
  frame.font = '100px x';
  frame.fillText('ab', 100, 200); // 100 wide, cap 70 above, 20 below
  let ink = frameInk(frame);
  assert.equal(ink.length, 1);
  assert.deepEqual([ink[0].x0, ink[0].y0, ink[0].x1, ink[0].y1], [100, 130, 200, 220]);
  // a sprite made in an earlier frame (cached), drawn at half size somewhere else this frame
  const sprite = new FakeCtx(200, 100);
  sprite.font = '100px x';
  sprite.fillText('ab', 0, 70);
  beginInkFrame(frame);
  assert.equal(frameInk(frame).length, 0, 'a new frame starts empty');
  frame.translate(500, 500);
  frame.drawImage(sprite.canvas, 0, 0, 100, 50);
  ink = frameInk(frame);
  assert.equal(ink.length, 1);
  assert.deepEqual([ink[0].x0, ink[0].y0, ink[0].x1, ink[0].y1], [500, 500, 550, 545]);
  // faint and blurred text (ghost words, glows, echoes) is not the line: not recorded
  frame.setTransform(1, 0, 0, 1, 0, 0);
  frame.globalAlpha = 0.5;
  frame.fillStyle = 'rgba(255,255,255,0.3)';
  frame.fillText('x', 0, 100);
  frame.globalAlpha = 1;
  frame.fillStyle = '#fff';
  frame.filter = 'blur(30px)';
  frame.fillText('y', 0, 300);
  frame.filter = 'none';
  assert.equal(frameInk(frame).length, 1);
  // a faint copy of a text layer neither
  frame.globalAlpha = 0.1;
  frame.drawImage(sprite.canvas, 0, 0);
  frame.globalAlpha = 1;
  assert.equal(frameInk(frame).length, 1);
  // a whole-canvas clear forgets a scratch layer's text
  sprite.clearRect(0, 0, 200, 100);
  beginInkFrame(frame);
  frame.drawImage(sprite.canvas, 0, 0);
  assert.equal(frameInk(frame).length, 0);
});

test('textInk: colour alpha parsing', () => {
  assert.equal(colourAlpha('#fff'), 1);
  assert.equal(colourAlpha('rgba(0,0,0,0.25)'), 0.25);
  assert.equal(colourAlpha('rgb(0 0 0 / 50%)'), 0.5);
  assert.equal(colourAlpha('transparent'), 0);
  assert.ok(Math.abs(colourAlpha('#ffffff80') - 128 / 255) < 1e-9);
});

// ---- the text the stamp sits against --------------------------------------------------------------

test('layout: the drawn words, not the nominal line box (words not sung yet), and the last row of a block', () => {
  // the renderer reports the whole two-row line; only "we were" is drawn so far
  const ref = { x0: 100, y0: 400, x1: 700, y1: 560 };
  const solid = { a: 1, blur: false };
  const ink = [
    { x0: 260, y0: 410, x1: 380, y1: 470, ...solid }, // we
    { x0: 400, y0: 410, x1: 540, y1: 470, ...solid }, // were
    { x0: 0, y0: 0, x1: 1080, y1: 300, a: 0.15, blur: false }, // a faint ghost word behind
    { x0: 200, y0: 380, x1: 600, y1: 600, a: 1, blur: true }, // a glow copy
    { x0: 900, y0: 1800, x1: 1050, y1: 1850, ...solid }, // the style's own handle far away
  ];
  const L = tiktokTextLayout(ref, false, ink, 1080, 1920);
  assert.ok(L);
  assert.deepEqual(L.box, { x0: 260, y0: 410, x1: 540, y1: 470 });
  // second row appears: the last row is the lower one, the first row stays
  const L2 = tiktokTextLayout(ref, false, [...ink, { x0: 300, y0: 490, x1: 500, y1: 550, ...solid }], 1080, 1920);
  assert.ok(L2);
  assert.deepEqual(L2.last, { x0: 300, y0: 490, x1: 500, y1: 550 });
  assert.deepEqual(L2.first, { x0: 260, y0: 410, x1: 540, y1: 470 });
  // nothing drawn on the line: no layout (the reported box is used as it is)
  assert.equal(tiktokTextLayout(ref, false, [ink[4]], 1080, 1920), null);
  // a big word animating a little past its nominal box still counts whole
  const big = tiktokTextLayout(ref, false, [{ x0: 80, y0: 380, x1: 720, y1: 575, ...solid }], 1080, 1920);
  assert.deepEqual(big?.box, { x0: 80, y0: 380, x1: 720, y1: 575 });
});

test('placement: below spots line up with the last row, above spots with the first row, a gap that scales with the text', () => {
  const box = { x0: 200, y0: 400, x1: 800, y1: 560 };
  const first = { x0: 200, y0: 400, x1: 800, y1: 470 };
  const last = { x0: 350, y0: 490, x1: 650, y1: 560 };
  const base = { W: 1080, H: 1920, box, first, last, lineY: 460, lineCap: 50, sw: 160, r: 14, margin: 30, screen: 0 };
  const gap = tiktokGap(70, 1080);
  const br = tiktokPlace({ ...base, gap, place: 'below-right' });
  assert.equal(br.x0, last.x1 - 160, 'right edge of the last row');
  assert.ok(Math.abs(br.cy - (box.y1 + gap + 14)) < 1e-9, 'just under the block');
  const bl = tiktokPlace({ ...base, gap, place: 'below-left' });
  assert.equal(bl.x0, last.x0);
  const ar = tiktokPlace({ ...base, gap, place: 'above-right' });
  assert.equal(ar.x0, first.x1 - 160);
  // the gap grows with the text, never under 3 px, a giant word counts as a big line at most
  assert.ok(tiktokGap(40, 1080) < tiktokGap(80, 1080));
  assert.ok(Math.abs(tiktokGap(100, 1080) / 100 - 0.35 * 0.72) < 1e-9, '0.35 x cap height');
  assert.equal(tiktokGap(2, 1080), 3);
  assert.equal(tiktokGap(5000, 1080), tiktokGap(0.12 * 1080 / 0.72, 1080));
});

test('placement: stays inside the safe margins and off an overlay (the paw print)', () => {
  const W = 1080;
  const H = 1920;
  // text hugging the bottom-right corner: below does not fit, it flips and stays inside
  const box = { x0: 700, y0: 1780, x1: 1060, y1: 1880 };
  const p = tiktokPlace({ W, H, box, lineY: 1860, lineCap: 70, sw: 200, r: 16, gap: 12, margin: 30, place: 'below-right', screen: 0 });
  assert.ok(p.fits);
  assert.ok(p.x0 >= 30 && p.x0 + 200 <= W - 30 && p.cy - 16 >= 30 && p.cy + 16 <= H - 30);
  assert.ok(!overlaps({ x0: p.x0, y0: p.cy - 16, x1: p.x0 + 200, y1: p.cy + 16 }, box));
  // a paw print right under the text: the stamp takes another side
  const t = { x0: 400, y0: 1500, x1: 700, y1: 1600 };
  const paw = { x0: 380, y0: 1610, x1: 720, y1: 1700 };
  const q = tiktokPlace({ W, H, box: t, lineY: 1580, lineCap: 70, sw: 200, r: 16, gap: 12, margin: 30, place: 'below-centre', screen: 0, avoid: [paw] });
  assert.ok(!overlaps({ x0: q.x0, y0: q.cy - 16, x1: q.x0 + 200, y1: q.cy + 16 }, paw), `kept off the paw (${q.spot})`);
});

// ---- no lyric on screen ------------------------------------------------------------------------------

test('no lyric yet (Always): waits centred under the middle of the frame, never on the middle left', () => {
  setScratchCanvasFactory(fakeCanvas);
  _resetTikTokFollow();
  try {
    for (const [W, H] of [
      [1080, 1920],
      [1920, 1080],
    ]) {
      const frame = new FakeCtx(W, H) as unknown as CanvasRenderingContext2D;
      const style = { animationStyle: 'kenn-v1', tiktokWm: { show: 'always', float: 0 } } as unknown as LyricStyleConfig;
      beginTikTokFrame();
      drawTikTokWatermark(frame, W, H, 1, style);
      assert.ok(tiktokStats.drawn);
      const cx = tiktokStats.x + tiktokStats.w / 2;
      assert.ok(Math.abs(cx - W / 2) < 0.02 * W, `centred (${cx} of ${W})`);
      const idle = tiktokIdleBox(W, H).box;
      assert.ok(tiktokStats.y > idle.y1 && tiktokStats.y < H * 0.62, `just under the middle (${tiktokStats.y})`);
      assert.ok(!(tiktokStats.x < 0.2 * W && Math.abs(tiktokStats.y - 0.42 * H) < 0.1 * H), 'not the old middle-left spot');
    }
  } finally {
    setScratchCanvasFactory(null);
  }
});

test('a gap after a line (Always): holds at the line\'s spot while it fades, never jumps; a new stream starts fresh', () => {
  setScratchCanvasFactory(fakeCanvas);
  _resetTikTokFollow();
  try {
    const W = 1080;
    const H = 1920;
    const frame = new FakeCtx(W, H) as unknown as CanvasRenderingContext2D;
    const style = { animationStyle: 'kenn-v1', tiktokWm: { show: 'always', float: 0, place: 'below-left' } } as unknown as LyricStyleConfig;
    const box = { x0: 300, y0: 1200, x1: 800, y1: 1300 };
    let at: { x: number; y: number } | null = null;
    for (let f = 0; f < 30; f++) {
      const t = 2 + f / 30;
      beginTikTokFrame();
      noteTikTokAnchor(null, { x: 300, y: 1280, cap: 70, screen: 0, start: 2, end: 3.2, box });
      drawTikTokWatermark(frame, W, H, t, style);
      at = { x: tiktokStats.x, y: tiktokStats.y };
    }
    // the renderer stops reporting before the screen's end (its text left early): held in place, fading
    let lastAlpha = 1;
    for (let f = 0; f < 6; f++) {
      const t = 3.0 + f / 30;
      beginTikTokFrame();
      drawTikTokWatermark(frame, W, H, t, style);
      if (!tiktokStats.drawn) break;
      assert.ok(at && Math.abs(tiktokStats.x - at.x) < 1e-6 && Math.abs(tiktokStats.y - at.y) < 1e-6, 'held at the last spot');
      assert.ok(tiktokStats.alpha <= lastAlpha + 1e-9, 'fading, never brighter');
      lastAlpha = tiktokStats.alpha;
    }
    // after the screen ended: gone (until the next line)
    beginTikTokFrame();
    drawTikTokWatermark(frame, W, H, 3.6, style);
    assert.equal(tiktokStats.drawn, false);
    // the export at another size has its own memory: its intro is the centred waiting spot, not the preview's line
    beginTikTokFrame();
    drawTikTokWatermark(new FakeCtx(720, 1280) as unknown as CanvasRenderingContext2D, 720, 1280, 0.5, style);
    // (a fixed 'Below left' keeps its side: the left edge of the line-sized box in the middle)
    assert.ok(tiktokStats.drawn && Math.abs(tiktokStats.x - tiktokIdleBox(720, 1280).box.x0) < 1, `own stream: its waiting spot (${tiktokStats.x})`);
  } finally {
    setScratchCanvasFactory(null);
  }
});

test('the stamp sits against the words really drawn this frame (ink), not the nominal line box', () => {
  setScratchCanvasFactory(fakeCanvas);
  _resetTikTokFollow();
  try {
    const W = 1080;
    const H = 1920;
    const frame = new FakeCtx(W, H);
    watchTextInk(frame);
    const style = { animationStyle: 'kenn-v1', tiktokWm: { float: 0, place: 'below-right' } } as unknown as LyricStyleConfig;
    // the renderer reports the full line "we were young" laid out centred; only "we were" is drawn
    const ref = { x0: 240, y0: 900, x1: 840, y1: 990 };
    beginInkFrame(frame);
    beginTikTokFrame();
    frame.font = '100px x';
    frame.fillText('we were', 240, 970); // 350 wide
    noteTikTokAnchor(null, { x: 240, y: 970, cap: 70, screen: 0, start: 0, end: 5, box: ref });
    drawTikTokWatermark(frame as unknown as CanvasRenderingContext2D, W, H, 1, style);
    const right = tiktokStats.x + tiktokStats.w;
    assert.ok(Math.abs(right - 590) < 1, `right-aligned to the drawn words (${right}), not the line's end (840)`);
    const gapPx = tiktokStats.y - tiktokStats.r - 990;
    assert.ok(gapPx >= 3 && gapPx < 0.6 * 70, `just under the line (${gapPx} px)`);
  } finally {
    setScratchCanvasFactory(null);
  }
});

test('overlay reported by the style (paw) keeps the stamp off it', () => {
  setScratchCanvasFactory(fakeCanvas);
  _resetTikTokFollow();
  try {
    const W = 1080;
    const H = 1920;
    const frame = new FakeCtx(W, H) as unknown as CanvasRenderingContext2D;
    const style = { animationStyle: 'kenn-v1', tiktokWm: { float: 0, place: 'below-centre' } } as unknown as LyricStyleConfig;
    const box = { x0: 400, y0: 1500, x1: 700, y1: 1600 };
    const paw = { x0: 380, y0: 1605, x1: 720, y1: 1720 };
    beginTikTokFrame();
    noteTikTokAvoid(null, paw);
    noteTikTokAnchor(null, { x: 400, y: 1580, cap: 70, screen: 0, start: 0, end: 5, box });
    drawTikTokWatermark(frame, W, H, 1, style);
    assert.ok(tiktokStats.drawn);
    assert.ok(!overlaps({ x0: tiktokStats.x, y0: tiktokStats.y - tiktokStats.r, x1: tiktokStats.x + tiktokStats.w, y1: tiktokStats.y + tiktokStats.r }, paw));
  } finally {
    setScratchCanvasFactory(null);
  }
});

// ---- following: pure in time, bounded speed ------------------------------------------------------------

test('glide: critically damped (leaves at once, no overshoot, lands on time) with a bounded speed', () => {
  assert.equal(tiktokGlideEase(0), 0);
  assert.equal(tiktokGlideEase(1), 1);
  assert.equal(tiktokGlideEase(2), 1);
  let prev = 0;
  let maxSlope = 0;
  for (let i = 1; i <= 1000; i++) {
    const v = tiktokGlideEase(i / 1000);
    assert.ok(v >= prev - 1e-12 && v <= 1 + 1e-12, 'monotone, never past the spot');
    maxSlope = Math.max(maxSlope, (v - prev) * 1000);
    prev = v;
  }
  assert.ok(tiktokGlideEase(0.25) > 0.3, 'most of the way early: no lag behind the words');
  assert.ok(maxSlope < 2.5, `speed bounded: at most ${maxSlope.toFixed(2)} x distance / glide time`);
});

test('glide: the same video times give the same spots (export == preview), 30 fps and 60 fps agree within a frame', () => {
  const run = (fps: number) => {
    let tr: TikTokFollowTrack | null = null;
    const out = new Map<number, number>();
    for (let f = 0; f <= 2 * fps; f++) {
      const t = 1 + f / fps;
      // the word grows the line at 1.5 s: the spot jumps 200 px right
      const x = t < 1.5 ? 300 : 500;
      const r = tiktokFollowStep(tr, { t, visible: true, key: 0, side: 'below-right', x, y: 900, r: 12, minWH: 1080, shownAt: 1, follow: 'smooth', glide: 0.22 });
      tr = r.track;
      out.set(Math.round(t * 1000), r.x);
    }
    return out;
  };
  const a = run(30);
  const b = run(30);
  assert.deepEqual([...a.entries()], [...b.entries()], 'deterministic');
  const c = run(60);
  for (const [ms, x] of a) {
    const y = c.get(ms);
    if (y === undefined) continue;
    // a move is seen at the first frame after it: at most one 30 fps frame of glide apart
    const maxStep = 200 * (tiktokGlideEase(1 / 30 / 0.22) - tiktokGlideEase(0)) + 1e-6;
    assert.ok(Math.abs(x - y) <= maxStep, `${ms} ms: ${x} vs ${y}`);
  }
  assert.equal(a.get(1800), 500, 'landed well within the glide (0.22 s)');
});
