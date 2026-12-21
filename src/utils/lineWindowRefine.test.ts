import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeWindowTimes, planLineWindows, validateWindowAnswer, type WindowLine } from './lineWindowRefine';

const LINE = (s: number, n = 4): WindowLine => ({ text: 'a b c d'.split(' ').slice(0, n).join(' '), start: s, end: s + n * 0.4, words: Array.from({ length: n }, (_, k) => ({ text: 'abcd'[k], start: s + k * 0.4, end: s + k * 0.4 + 0.3 })) });

test('windows: padded, clamped to the clip, capped in length', () => {
  const w = planLineWindows([LINE(0.2), LINE(10)], 11);
  assert.deepEqual(w.map((x) => x.line), [0, 1]);
  assert.equal(w[0].startSec, 0);
  assert.equal(w[1].endSec, 11);
  const long = { ...LINE(1), end: 40 };
  assert.ok(planLineWindows([long], 60)[0].endSec - planLineWindows([long], 60)[0].startSec <= 14);
});

test('a good answer is accepted and mapped to clip time', () => {
  const l = LINE(5);
  const win = { line: 0, startSec: 4.2, endSec: 7.4 };
  const ans = { words: [0, 1, 2, 3].map((i) => ({ i, s: 850 + i * 420, e: 850 + i * 420 + 300 })) };
  const ok = validateWindowAnswer(ans, 4, win, l)!;
  assert.ok(ok);
  assert.ok(Math.abs(ok[0]!.start - 5.05) < 1e-9);
});

test('bad answers are refused: out of order, outside the window, too few words, a jump to another phrase, not JSON-shaped', () => {
  const l = LINE(5);
  const win = { line: 0, startSec: 4.2, endSec: 7.4 };
  assert.equal(validateWindowAnswer({ words: [{ i: 1, s: 100, e: 200 }, { i: 0, s: 300, e: 400 }] }, 4, win, l), null);
  assert.equal(validateWindowAnswer({ words: [0, 1, 2, 3].map((i) => ({ i, s: 9000 + i, e: 9100 + i })) }, 4, win, l), null);
  assert.equal(validateWindowAnswer({ words: [{ i: 0, s: 800, e: 900 }] }, 4, win, l), null);
  assert.equal(validateWindowAnswer({ words: [0, 1, 2, 3].map((i) => ({ i, s: 2900 + i * 50, e: 2950 + i * 50 })) }, 4, { line: 0, startSec: 4.2, endSec: 7.4 }, LINE(1)), null);
  assert.equal(validateWindowAnswer('nope', 4, win, l), null);
  assert.equal(validateWindowAnswer({ words: [{ i: 0, s: 'x', e: 1 }] }, 4, win, l), null);
});

test('merge: refined lines take the close-up times, missing words follow their neighbour, order is kept', () => {
  const lines = [LINE(1), LINE(5)];
  const ans = new Map([[1, [{ start: 5.1, end: 5.4 }, null, { start: 5.95, end: 6.2 }, { start: 6.3, end: 6.6 }]]]);
  const { lines: out, refinedLines } = mergeWindowTimes(lines, ans);
  assert.equal(refinedLines, 1);
  assert.equal(out[0], lines[0]);
  assert.equal(out[1].words[0].start, 5.1);
  assert.ok(Math.abs(out[1].words[1].start - 5.5) < 1e-9);
  for (let k = 1; k < 4; k++) assert.ok(out[1].words[k].start >= out[1].words[k - 1].start);
});
