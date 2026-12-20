import test from 'node:test';
import assert from 'node:assert/strict';
import { autoFitBigWordPx, bigWordSafeHalfExtents, cachedBigWordFit, fitBigWordPx } from './bigWordFit';

// Fake font: each glyph is 0.6em wide, ink is 0.72em tall, tracking -0.01em between glyphs.
const fakeMeasure = (word: string) => (px: number) => {
  const n = Array.from(word).length;
  return { inkW: n * 0.6 * px + Math.max(0, n - 1) * -0.01 * px, inkH: 0.72 * px };
};

const box = { frameW: 1920, frameH: 1080, centerY: 540 };

test('big words auto: long words are width-limited and fit inside the 6% margins incl. the pop', () => {
  const word = 'UNBELIEVABLE';
  const px = fitBigWordPx(fakeMeasure(word), box);
  const ink = fakeMeasure(word)(px);
  const { halfW } = bigWordSafeHalfExtents(box);
  assert.ok(ink.inkW * 1.06 <= 2 * halfW + 1e-6, 'fits width');
  assert.ok(ink.inkW * 1.06 > 2 * halfW * 0.98, 'uses (almost) all the width');
});

test('big words auto: short words are height-limited, never taller than the safe area', () => {
  const px = fitBigWordPx(fakeMeasure('I'), box);
  const ink = fakeMeasure('I')(px);
  const { halfH } = bigWordSafeHalfExtents(box);
  assert.ok(ink.inkH * 1.06 <= 2 * halfH + 1e-6);
  assert.ok(ink.inkH * 1.06 > 2 * halfH * 0.98);
});

test('big words auto: shorter words get bigger, longer words smaller', () => {
  const a = fitBigWordPx(fakeMeasure('GO'), box);
  const b = fitBigWordPx(fakeMeasure('GOODBYE'), box);
  const c = fitBigWordPx(fakeMeasure('GOODBYEFOREVER'), box);
  assert.ok(a > b && b > c);
});

test('big words auto: respects a bottom limit (symbol) and an off-centre position', () => {
  const free = bigWordSafeHalfExtents({ frameW: 1080, frameH: 1920, centerY: 960 });
  const withSymbol = bigWordSafeHalfExtents({ frameW: 1080, frameH: 1920, centerY: 900, bottomLimit: 1600 });
  assert.ok(withSymbol.halfH < free.halfH);
  assert.equal(withSymbol.halfH, Math.min(900 - 1920 * 0.06, 1600 - 900));
});

test('big words auto: re-measure shrinks when real ink is wider than the linear estimate', () => {
  // Non-linear font: ink grows a bit faster than linear at large sizes (hinting/kerning).
  const measure = (px: number) => ({ inkW: 3 * px * (1 + px / 4000), inkH: 0.7 * px });
  const px = fitBigWordPx(measure, box);
  const { halfW } = bigWordSafeHalfExtents(box);
  assert.ok(measure(px).inkW * 1.06 <= 2 * halfW);
});

test('big words auto: pure scaling math and minimum size', () => {
  // 100 px wide at 200 px ref, safe width 1920*0.88 = 1689.6 -> scale 16.896 / 1.06 pop
  const px = autoFitBigWordPx({ inkW: 100, inkH: 10 }, 200, { ...box, frameH: 100000, centerY: 50000, maxPx: 1e9 });
  assert.equal(px, Math.floor(200 * (1689.6 / (100 * 1.06))));
  assert.equal(autoFitBigWordPx({ inkW: 1e9, inkH: 1 }, 200, { ...box, minPx: 12 }), 12);
});

test('big words auto: fitted sizes are cached', () => {
  let calls = 0;
  const f = () => {
    calls++;
    return 123;
  };
  assert.equal(cachedBigWordFit('k-test', f), 123);
  assert.equal(cachedBigWordFit('k-test', f), 123);
  assert.equal(calls, 1);
});
