import test from 'node:test';
import assert from 'node:assert/strict';
import { barsEdgeOffsets, BARS_DEFAULTS, smoothNoise, splitScreenAt, SPLIT_DEFAULTS, wordFxSettings, wordFxPreview, SPLIT_CTLS, VBARS_CTLS } from './wordFx';
import { barsPolys, splitLayout } from './wordFxRender';

const W = 1280;
const H = 720;

test('wavy bar edges (ref 1000033565): default on, tilted and waving, never closer to the text than the straight edge', () => {
  const bs = { ...BARS_DEFAULTS, on: true };
  assert.equal(bs.edge, 'wavy');
  const gap = { a: 260, b: 460 };
  for (let t = 0; t < 12; t += 0.037) {
    const [top, bot] = barsPolys(gap, bs, W, H, t);
    // the inner edge points are the polygon's points after its two outer corners
    const topEdge = top.slice(2).map((p) => p[1]);
    const botEdge = bot.slice(2).map((p) => p[1]);
    assert.ok(Math.max(...topEdge) <= gap.a + 1e-6, `top bar over the text at ${t}`);
    assert.ok(Math.min(...botEdge) >= gap.b - 1e-6, `bottom bar over the text at ${t}`);
    // it really is wavy / tilted (not a ruler line), but gently: under ~2 % of the height
    const spread = Math.max(...topEdge) - Math.min(...topEdge);
    assert.ok(spread < H * 0.04, `spread ${spread}`);
  }
  const some = barsPolys(gap, bs, W, H, 1.3)[0].slice(2).map((p) => p[1]);
  assert.ok(Math.max(...some) - Math.min(...some) > 2, 'edges tilt / wave');
  // straight edges = the two rectangles
  const st = barsPolys(gap, { ...bs, edge: 'straight' }, W, H, 1.3);
  assert.deepEqual(st[0], [[0, 0], [W, 0], [W, 260], [0, 260]]);
});

test('wavy edges move smoothly (time based, no jumps between frames at 60 fps)', () => {
  const bs = { ...BARS_DEFAULTS };
  let prev = barsEdgeOffsets(bs, 0, 0, W, H);
  for (let t = 1 / 60; t < 20; t += 1 / 60) {
    const e = barsEdgeOffsets(bs, t, 0, W, H);
    for (let k = 0; k < e.length; k++) assert.ok(Math.abs(e[k] - prev[k]) < 1.2, `edge jumped ${Math.abs(e[k] - prev[k])} px at ${t.toFixed(3)}`);
    prev = e;
  }
  for (let x = 0; x < 30; x += 0.01) assert.ok(Math.abs(smoothNoise(x, 3)) <= 1);
  assert.deepEqual(barsEdgeOffsets(bs, 4.2, 1, W, H), barsEdgeOffsets(bs, 4.2, 1, W, H));
});

test('Split big word (ref 1000039822): the normal screen right after a big one, every N changes', () => {
  const segs = [
    { big: false, start: 0, end: 1 },
    { big: true, start: 1, end: 2 },
    { big: false, start: 2, end: 3 },
    { big: true, start: 3, end: 4 },
    { big: false, start: 4, end: 5 },
    { big: false, start: 5, end: 6 },
  ];
  const on = { ...SPLIT_DEFAULTS, on: true };
  assert.equal(splitScreenAt(segs, 0.5, on), null);
  assert.equal(splitScreenAt(segs, 1.5, on), null, 'not on a big screen');
  assert.deepEqual(splitScreenAt(segs, 2.5, on), { i: 2, from: 1 });
  assert.deepEqual(splitScreenAt(segs, 4.2, on), { i: 4, from: 3 });
  assert.equal(splitScreenAt(segs, 5.5, on), null, 'only straight after a big word');
  assert.equal(splitScreenAt(segs, 2.5, { ...on, on: false }), null);
  assert.deepEqual(splitScreenAt(segs, 2.5, { ...on, every: 2 }), { i: 2, from: 1 });
  assert.equal(splitScreenAt(segs, 4.2, { ...on, every: 2 }), null);
});

test('Split big word layout: fills the width (never taller than the frame), the cut holds the whole line with room', () => {
  const measure = (_f: string, text: string) => ({ w: text.length * 50, asc: 72, desc: 0 });
  const line = { x0: 500, x1: 780, y0: 330, y1: 380 };
  const L = splitLayout(measure, { text: 'BOOTS', fontAt: (p) => `${p}px X`, color: '#000', line }, SPLIT_DEFAULTS, W, H);
  assert.ok(L.cut.x0 < line.x0 && L.cut.x1 > line.x1 && L.cut.y0 < line.y0 && L.cut.y1 > line.y1);
  assert.ok((L.px * 72) / 100 * L.sy <= H * 0.881);
  assert.ok(L.sy >= 1 && L.sy <= SPLIT_DEFAULTS.stretch / 100);
  const short = splitLayout(measure, { text: 'ME', fontAt: (p) => `${p}px X`, color: '#000', line }, SPLIT_DEFAULTS, W, H);
  assert.ok((short.px * 72) / 100 * short.sy <= H * 0.881, 'a short word is not taller than the frame');
});

test('settings: split defaults off, normalised, preview turns it on; new controls listed', () => {
  const s = wordFxSettings({ split: { on: true, gap: 999, every: 0 }, bars: { edge: 'nope', tilt: -5 } });
  assert.equal(s.split.on, true);
  assert.equal(s.split.gap, 30);
  assert.equal(s.split.every, 1);
  assert.equal(s.bars.edge, 'wavy');
  assert.equal(s.bars.tilt, 0);
  assert.equal(wordFxSettings({}).split.on, false);
  assert.equal(wordFxPreview(wordFxSettings({}), 'split').split.on, true);
  assert.ok(SPLIT_CTLS.length >= 5);
  assert.ok(VBARS_CTLS.some((c) => c.field === 'edge'));
});
