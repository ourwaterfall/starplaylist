/**
 * TikTok watermark placement: smart random (seeded per lyric screen, never the same spot twice in a
 * row), fixed spots, always inside the frame, never on the text box, and following the text.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricStyleConfig } from '../types/studio';
import {
  TIKTOK_WM_DEFAULTS,
  TIKTOK_WM_SPOTS,
  smartNudge,
  beginTikTokFrame,
  drawTikTokWatermark,
  extendTikTokBox,
  noteTikTokAnchor,
  tiktokPlace,
  tiktokFollowStep,
  tiktokSmartSpot,
  tiktokStats,
  tiktokWmSettings,
  _tiktokAnchor,
  type TikTokBox,
  type TikTokPlaceInput,
  type TikTokWmPlace,
} from './tiktokWatermark';
import { setScratchCanvasFactory, type ScratchCanvas } from './scratchCanvas';

const W = 1080;
const H = 1920;

/** Seeded PRNG for the property tests (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function input(box: TikTokBox, screen: number, place: TikTokWmPlace = 'smart', extra: Partial<TikTokPlaceInput> = {}): TikTokPlaceInput {
  return { W, H, box, lineY: box.y0 + 60, lineCap: 60, sw: 220, r: 20, gap: 14, margin: 30, place, screen, ...extra };
}

function rect(x0: number, cy: number, o: TikTokPlaceInput): TikTokBox {
  return { x0, y0: cy - o.r, x1: x0 + o.sw, y1: cy + o.r };
}

function overlaps(a: TikTokBox, b: TikTokBox): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

test('smart random: deterministic per screen, never the same spot twice in a row, uses every spot', () => {
  const seen = new Set<string>();
  for (let k = 0; k < 600; k++) {
    const a = tiktokSmartSpot(k);
    assert.equal(tiktokSmartSpot(k), a, 'same screen, same spot');
    assert.ok(TIKTOK_WM_SPOTS.includes(a));
    if (k > 0) assert.notEqual(a, tiktokSmartSpot(k - 1), `screen ${k} repeats screen ${k - 1}`);
    seen.add(a);
  }
  assert.equal(seen.size, TIKTOK_WM_SPOTS.length);
  // spread: no spot takes more than half of the screens
  const counts = new Map<string, number>();
  for (let k = 0; k < 600; k++) counts.set(tiktokSmartSpot(k), (counts.get(tiktokSmartSpot(k)) ?? 0) + 1);
  for (const [, n] of counts) assert.ok(n > 600 * 0.08 && n < 300);
  // asking out of order (seek / export from the middle) gives the same answers
  assert.equal(tiktokSmartSpot(37), tiktokSmartSpot(37));
  const b = { x0: 300, y0: 800, x1: 800, y1: 1000 };
  assert.deepEqual(tiktokPlace(input(b, 12)), tiktokPlace(input(b, 12)));
});

test('placed spots: a screen that has room keeps its own pick, so repeats only happen when the frame edge forces a flip', () => {
  const r = rng(7);
  let prev: { spot: string; own: boolean } | null = null;
  let flips = 0;
  for (let k = 0; k < 400; k++) {
    const w = 200 + r() * 600;
    const h = 80 + r() * 400;
    const x0 = 40 + r() * (W - 80 - w);
    const y0 = 40 + r() * (H - 80 - h);
    const p = tiktokPlace(input({ x0, y0, x1: x0 + w, y1: y0 + h }, k));
    const own = p.spot === tiktokSmartSpot(k);
    if (!own) flips++;
    if (prev && prev.spot === p.spot) assert.ok(!own || !prev.own, `screen ${k}: a repeat without a forced flip`);
    prev = { spot: p.spot, own };
  }
  assert.ok(flips < 400 * 0.35, `most screens keep their own pick (${flips} flipped)`);
});

test('always fully inside the frame (with the margin) and never on the text box', () => {
  const r = rng(42);
  for (const place of ['smart', 'below-left', 'below-right', 'above-left', 'above-right', 'beside'] as TikTokWmPlace[]) {
    for (let i = 0; i < 300; i++) {
      const w = 120 + r() * 700;
      const h = 60 + r() * 600;
      const x0 = r() * (W - w);
      const y0 = r() * (H - h);
      const box = { x0, y0, x1: x0 + w, y1: y0 + h };
      const o = input(box, i, place);
      const p = tiktokPlace(o);
      const s = rect(p.x0, p.cy, o);
      assert.ok(p.fits, `${place} #${i}: a spot fits around a ${w.toFixed(0)}x${h.toFixed(0)} block`);
      assert.ok(s.x0 >= o.margin - 0.5 && s.x1 <= W - o.margin + 0.5, `${place} #${i} x in frame`);
      assert.ok(s.y0 >= o.margin - 0.5 && s.y1 <= H - o.margin + 0.5, `${place} #${i} y in frame`);
      const grown = { x0: box.x0 - o.gap + 0.5, y0: box.y0 - o.gap + 0.5, x1: box.x1 + o.gap - 0.5, y1: box.y1 + o.gap - 0.5 };
      assert.ok(!overlaps(s, grown), `${place} #${i} (${p.spot}) keeps a gap from the text`);
    }
  }
});

test('fixed spots sit where they say, and flip to another side at the frame edge', () => {
  const box = { x0: 300, y0: 800, x1: 780, y1: 1000 };
  const bl = tiktokPlace(input(box, 0, 'below-left'));
  assert.equal(bl.spot, 'below-left');
  assert.equal(bl.x0, box.x0);
  assert.ok(bl.cy > box.y1);
  const ar = tiktokPlace(input(box, 0, 'above-right'));
  assert.equal(ar.spot, 'above-right');
  assert.equal(ar.x0 + 220, box.x1);
  assert.ok(ar.cy < box.y0);
  const bs = tiktokPlace(input(box, 0, 'beside', { sw: 160 }));
  assert.equal(bs.spot, 'beside');
  assert.ok(bs.x0 > box.x1);
  // block at the bottom: below flips above
  const low = { x0: 300, y0: 1700, x1: 780, y1: 1880 };
  const f = tiktokPlace(input(low, 0, 'below-left'));
  assert.equal(f.spot, 'above-left');
  assert.ok(f.cy < low.y0);
  // block at the right edge: beside flips to the left side
  const right = { x0: 700, y0: 800, x1: 1050, y1: 900 };
  const g = tiktokPlace(input(right, 0, 'beside', { sw: 160 }));
  assert.equal(g.spot, 'beside-left');
  assert.ok(g.x0 + 160 < right.x0);
});

test('follows the text: moving the block moves the stamp by exactly the same amount (no lag)', () => {
  const box = { x0: 300, y0: 800, x1: 700, y1: 1000 };
  for (let k = 0; k < 20; k++) {
    const a = tiktokPlace(input(box, k));
    for (const [dx, dy] of [
      [40, 0],
      [0, -60],
      [-25, 35],
    ]) {
      const moved = { x0: box.x0 + dx, y0: box.y0 + dy, x1: box.x1 + dx, y1: box.y1 + dy };
      const b = tiktokPlace(input(moved, k, 'smart', { lineY: box.y0 + 60 + dy }));
      assert.equal(b.spot, a.spot);
      assert.ok(Math.abs(b.x0 - a.x0 - dx) < 1e-9 && Math.abs(b.cy - a.cy - dy) < 1e-9);
    }
  }
});

test('anchor box: the transform is applied (scale / rotation -> bounding box), and it can grow', () => {
  beginTikTokFrame();
  const rot = Math.PI / 2;
  const m = { a: Math.cos(rot) * 2, b: Math.sin(rot) * 2, c: -Math.sin(rot) * 2, d: Math.cos(rot) * 2, e: 500, f: 600 } as DOMMatrix;
  noteTikTokAnchor({ getTransform: () => m }, { x: 0, y: 0, cap: 10, screen: 2, start: 0, end: 5, box: { x0: 0, y0: -10, x1: 100, y1: 2 } });
  const a = _tiktokAnchor()!;
  assert.ok(a.fbox);
  // (x, y) -> (500 - 2y, 600 + 2x)
  assert.ok(Math.abs(a.fbox!.x0 - 496) < 1e-9 && Math.abs(a.fbox!.x1 - 520) < 1e-9);
  assert.ok(Math.abs(a.fbox!.y0 - 600) < 1e-9 && Math.abs(a.fbox!.y1 - 800) < 1e-9);
  extendTikTokBox(null, { x0: 100, y0: 900, x1: 120, y1: 950 });
  assert.deepEqual(_tiktokAnchor()!.fbox, { x0: 100, y0: 600, x1: 520, y1: 950 });
  beginTikTokFrame();
  extendTikTokBox(null, { x0: 0, y0: 0, x1: 1, y1: 1 });
  assert.equal(_tiktokAnchor(), null, 'nothing to grow before the anchor');
});

// ---- the whole draw path, with a stand-in canvas (records nothing, measures text 10 px / char) ----

function fakeCanvas(w: number, h: number): ScratchCanvas {
  const noop = () => undefined;
  const ctx: Record<string, unknown> = new Proxy(
    {
      measureText: (s: string) => ({ width: Array.from(s).length * 10 }),
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    } as Record<string, unknown>,
    {
      get: (t, k: string) => (k in t ? t[k] : noop),
      set: (t, k: string, v) => {
        t[k] = v;
        return true;
      },
    }
  );
  return { width: w, height: h, getContext: () => ctx } as unknown as ScratchCanvas;
}

test('drawn stamp: sticks next to the reported text every frame, a new spot per screen, never on the text', () => {
  setScratchCanvasFactory(fakeCanvas);
  try {
    const frame = fakeCanvas(W, H).getContext('2d') as unknown as CanvasRenderingContext2D;
    const style = { animationStyle: 'riri-v3', tiktokWm: { float: 0 } } as unknown as LyricStyleConfig;
    assert.equal(tiktokWmSettings(style).place, 'smart');
    const spots: string[] = [];
    for (let screen = 0; screen < 8; screen++) {
      const start = screen * 3;
      // the text drifts while the screen is on: the stamp moves with it, frame by frame
      let first: { x: number; y: number } | null = null;
      for (let f = 0; f < 6; f++) {
        const t = start + 0.6 + f * 0.2;
        const dx = f * 7;
        const dy = -f * 4;
        const box = { x0: 260 + dx + screen * 10, y0: 820 + dy, x1: 820 + dx, y1: 1040 + dy };
        beginTikTokFrame();
        noteTikTokAnchor(null, { x: box.x0, y: box.y0 + 70, cap: 70, screen, start, end: start + 3, box });
        drawTikTokWatermark(frame, W, H, t, style);
        assert.ok(tiktokStats.drawn, `screen ${screen} frame ${f} drawn`);
        const s = { x0: tiktokStats.x, y0: tiktokStats.y - tiktokStats.r, x1: tiktokStats.x + tiktokStats.w, y1: tiktokStats.y + tiktokStats.r };
        assert.ok(!overlaps(s, box), 'never on the text');
        assert.ok(s.x0 >= 0 && s.x1 <= W && s.y0 >= 0 && s.y1 <= H, 'inside the frame');
        if (!first) first = { x: tiktokStats.x - dx, y: tiktokStats.y - dy };
        else {
          assert.ok(Math.abs(tiktokStats.x - dx - first.x) < 1e-6 && Math.abs(tiktokStats.y - dy - first.y) < 1e-6, 'moves exactly with the text');
        }
      }
      spots.push(String(tiktokStats.spot));
    }
    for (let i = 1; i < spots.length; i++) assert.notEqual(spots[i], spots[i - 1]);
    assert.ok(new Set(spots).size >= 3, `varied spots: ${spots.join(', ')}`);
    // preview == export: drawing the same frame again gives the same spot
    beginTikTokFrame();
    const box = { x0: 300, y0: 800, x1: 800, y1: 1000 };
    noteTikTokAnchor(null, { x: 300, y: 870, cap: 70, screen: 5, start: 15, end: 18, box });
    drawTikTokWatermark(frame, W, H, 16, style);
    const a = { x: tiktokStats.x, y: tiktokStats.y };
    beginTikTokFrame();
    noteTikTokAnchor(null, { x: 300, y: 870, cap: 70, screen: 5, start: 15, end: 18, box });
    drawTikTokWatermark(frame, W, H, 16, style);
    assert.deepEqual({ x: tiktokStats.x, y: tiktokStats.y }, a);
  } finally {
    setScratchCanvasFactory(null);
  }
});

test('old saves: no place -> smart random; offsets still nudge from the chosen spot', () => {
  assert.equal(tiktokWmSettings({ animationStyle: 'kenn-v1' }).place, 'smart');
  assert.equal(tiktokWmSettings({ animationStyle: 'kenn-v1', tiktokWm: { place: 'nowhere' as never } }).place, 'smart');
  assert.equal(tiktokWmSettings({ animationStyle: 'kenn-v1', tiktokWm: { place: 'above-right' } }).place, 'above-right');
  assert.equal(TIKTOK_WM_DEFAULTS.place, 'smart');
  setScratchCanvasFactory(fakeCanvas);
  try {
    const frame = fakeCanvas(W, H).getContext('2d') as unknown as CanvasRenderingContext2D;
    const box = { x0: 300, y0: 800, x1: 800, y1: 1000 };
    const at = (wm: Record<string, unknown>) => {
      beginTikTokFrame();
      noteTikTokAnchor(null, { x: 300, y: 870, cap: 70, screen: 1, start: 0, end: 5, box });
      drawTikTokWatermark(frame, W, H, 1, { animationStyle: 'kenn-v1', tiktokWm: { float: 0, place: 'below-left', ...wm } } as unknown as LyricStyleConfig);
      return { x: tiktokStats.x, y: tiktokStats.y, D: tiktokStats.r * 2 };
    };
    const base = at({});
    const moved = at({ offsetX: 50, offsetY: 100 });
    assert.ok(Math.abs(moved.x - base.x - 0.5 * base.D) < 1e-6);
    assert.ok(Math.abs(moved.y - base.y - 1.0 * base.D) < 1e-6);
  } finally {
    setScratchCanvasFactory(null);
  }
});

test('Always mode: fades out with the old screen and in at the new spot (no slide across the frame)', async () => {
  const { tiktokWmState } = await import('./tiktokWatermark');
  const s = { ...TIKTOK_WM_DEFAULTS, show: 'always' as const };
  const a = { screen: 3, start: 10, end: 13 };
  assert.ok(tiktokWmState(s, 12.99, a).alpha < 0.1, 'gone just before the screen changes');
  const b = { screen: 4, start: 13, end: 16 };
  assert.ok(tiktokWmState(s, 13.0, b).alpha < 0.05, 'starts invisible at the new spot');
  assert.ok(tiktokWmState(s, 13.25, b).alpha > 0.99, 'fully in shortly after');
  assert.ok(tiktokWmState(s, 11.5, a).alpha > 0.99);
});

test('smart random: a seeded slide along the chosen edge, never off the text span, same every frame', () => {
  const box = { x0: 200, y0: 300, x1: 700, y1: 420 };
  const xs = new Set<number>();
  for (let screen = 0; screen < 12; screen++) {
    for (const spot of ['below-left', 'below-centre', 'below-right', 'above-left', 'above-right'] as const) {
      const p = smartNudge(spot, spot.endsWith('right') ? box.x1 - 120 : box.x0, 0, { box, sw: 120, r: 15, screen });
      assert.ok(p.x0 >= box.x0 - 1e-6 && p.x0 + 120 <= box.x1 + 1e-6, `${spot} ${screen} stays on the text's span`);
      assert.deepEqual(p, smartNudge(spot, spot.endsWith('right') ? box.x1 - 120 : box.x0, 0, { box, sw: 120, r: 15, screen }));
      xs.add(Math.round(p.x0));
    }
    const b = smartNudge('beside', box.x1 + 10, 0, { box, sw: 120, r: 15, screen });
    assert.ok(b.cy >= box.y0 + 15 - 1e-6 && b.cy <= box.y1 - 15 + 1e-6, 'beside stays level with the text');
  }
  assert.ok(xs.size > 10, 'lands in many different places along the text');
});

test('rain v1 v3 stamp: fixed spot tight under the text, centred in gaps, glides between them', () => {
  // direct placement: `center` always puts the middle of the stamp in the middle of the frame
  const c = tiktokPlace(input({ x0: 100, y0: 200, x1: 500, y1: 400 }, 0, 'smart', { center: true }));
  assert.equal(c.spot, 'below-centre');
  assert.equal(c.cy, H / 2);
  assert.equal(c.x0, (W - 220) / 2);

  setScratchCanvasFactory(fakeCanvas);
  try {
    const W2 = 900;
    const H2 = 1600;
    const frame = fakeCanvas(W2, H2).getContext('2d') as unknown as CanvasRenderingContext2D;
    const style = {
      animationStyle: 'rain-lyrics-v1',
      rainLyricsV1: { wmMode: 'v3', wmShow: true, wmText: '@test' },
      tiktokWm: { float: 0, place: 'smart', follow: 'smooth', username: '@test' },
    } as unknown as LyricStyleConfig;
    assert.equal(tiktokWmSettings(style).place, 'smart');
    const box = { x0: 250, y0: 650, x1: 650, y1: 850 };
    const cap = 70;
    const draw = (t: number, a: Parameters<typeof noteTikTokAnchor>[1]) => {
      beginTikTokFrame();
      noteTikTokAnchor(null, a);
      drawTikTokWatermark(frame, W2, H2, t, style);
      return { x: tiktokStats.x, y: tiktokStats.y, r: tiktokStats.r, w: tiktokStats.w, spot: String(tiktokStats.spot), drawn: tiktokStats.drawn };
    };
    const textAnchor = (screen: number, start: number, end: number) => ({
      x: box.x0,
      y: box.y0 + cap,
      cap,
      screen,
      start,
      end,
      box,
      fixedSpot: 'below-centre' as const,
      tightGap: true,
    });
    // text on screen: one fixed spot, centred under the words, hugging them with the small gap
    const a = draw(3.1, textAnchor(0, 0, 3.2));
    assert.ok(a.drawn);
    assert.equal(a.spot, 'below-centre');
    const stamp = { x0: a.x, y0: a.y - a.r, x1: a.x + a.w, y1: a.y + a.r };
    assert.ok(!overlaps(stamp, box), 'never on the text');
    assert.ok(Math.abs((stamp.x0 + stamp.x1) / 2 - (box.x0 + box.x1) / 2) < 1.5, 'centred under the text');
    const gap = stamp.y0 - box.y1;
    assert.ok(Math.abs(gap - 0.075 * cap) < 0.6, `tight gap (${gap})`);

    // gap: no lyric text -> the middle of the frame, gliding there from the text
    const gapAnchor = { x: W2 / 2, y: H2 / 2, cap: 64, screen: 100001, start: 3.2, end: 4.2, box: { x0: W2 / 2, y0: H2 / 2, x1: W2 / 2, y1: H2 / 2 }, followSpot: 'below-centre' as const, center: true, tightGap: true };
    draw(3.25, gapAnchor); // starts the glide from the text
    const half = draw(3.425, gapAnchor);
    assert.ok(half.drawn);
    assert.ok(half.y > H2 / 2 + 20 && half.y < a.y - 10, `mid-glide between text and middle (${a.y} -> ${half.y})`);
    const mid = draw(3.7, gapAnchor);
    assert.ok(mid.drawn);
    assert.equal(mid.spot, 'below-centre');
    assert.ok(Math.abs(mid.x + mid.w / 2 - W2 / 2) < 1.5, 'centred in the frame');
    assert.ok(Math.abs(mid.y - H2 / 2) < 1.5, 'middle height in the frame');
    draw(3.9, gapAnchor);

    // text comes back: it moves straight to the spot under the words and hugs them tightly
    const first = draw(4.05, textAnchor(1, 4.0, 6));
    assert.ok(first.drawn);
    assert.ok(first.y > box.y1, `under the words (${first.y})`);
    const landed = draw(4.45, textAnchor(1, 4.0, 6));
    assert.ok(landed.drawn);
    assert.equal(landed.spot, 'below-centre');
    const st2 = { x0: landed.x, y0: landed.y - landed.r, x1: landed.x + landed.w, y1: landed.y + landed.r };
    assert.ok(!overlaps(st2, box));
    assert.ok(Math.abs(st2.y0 - box.y1 - 0.075 * cap) < 0.6, 'tight gap as soon as text is back');
    assert.ok(Math.abs(st2.y0 - box.y1 - 0.075 * cap) < 0.6, 'tight gap after the glide');
  } finally {
    setScratchCanvasFactory(null);
  }
});

test('rain v3 tight placement: strictSpot only keeps the spot under (or above) the text', () => {
  const wide = { x0: 80, y0: 500, x1: 1000, y1: 620 };
  const below = tiktokPlace(input(wide, 0, 'follow', { followSpot: 'below-centre', strictSpot: true }));
  assert.equal(below.spot, 'below-centre');
  assert.ok(below.fits);
  assert.ok(below.cy - 20 >= wide.y1 + 14 - 1e-6, 'clear below the box');
  // no room below: strict mode flips to the vertical opposite, never to a beside/inside fallback
  const low = { x0: 80, y0: 1750, x1: 1000, y1: 1880 };
  const above = tiktokPlace(input(low, 0, 'follow', { followSpot: 'below-centre', strictSpot: true }));
  assert.equal(above.spot, 'above-centre');
  assert.ok(above.cy + 20 <= low.y0 - 14 + 1e-6, 'clear above the box');
});
test('rain v3 tight stamp: snaps onto the new text on a move instead of gliding far from it', () => {
  const base = { visible: true, side: 'below-centre', r: 20, minWH: 1080, shownAt: 1, follow: 'smooth' as const, glide: 0.35 };
  const first = tiktokFollowStep(null, { ...base, t: 1, key: 0, x: 100, y: 900 });
  const moved = { ...base, key: 0, x: 500, y: 400 };
  const jump = tiktokFollowStep(first.track, { ...moved, t: 1.2 });
  const glide = tiktokFollowStep(jump.track, { ...moved, t: 1.3 });
  assert.ok(glide.x > 100 && glide.x < 500, 'normal smooth mode glides');
  const snap = tiktokFollowStep(first.track, { ...moved, t: 1.2, snapMoves: true });
  assert.equal(snap.x, 500);
  assert.equal(snap.y, 400);
  assert.ok(snap.arrived);
});
