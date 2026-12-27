import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { renderSafeLyrics, spreadStarts, MIN_WORD_STEP, MIN_WORD_DUR } from './renderTimings';
import { heldDisplayLyrics } from './displayHold';
import { splitDisplayLyrics } from './displayLines';

const W = (text: string, start: number, end: number) => ({ text, start, end });
const L = (id: string, start: number, end: number, words: ReturnType<typeof W>[], locked = false): LyricLine => ({
  id,
  text: words.map((w) => w.text).join(' '),
  start,
  end,
  words,
  ...(locked ? { locked: true } : {}),
});

/** fastest word-by-word step anywhere in what the renderers draw */
function minStep(lines: LyricLine[]) {
  let m = Infinity;
  for (const l of lines) for (let i = 1; i < l.words.length; i++) m = Math.min(m, l.words[i].start - l.words[i - 1].start);
  return m;
}
const shown = (lyr: LyricLine[]) => splitDisplayLyrics(heldDisplayLyrics(lyr, 10));

test('clean lyrics pass through as the same array', () => {
  const lyr = [L('a', 1, 3, [W('one', 1, 1.5), W('two', 1.6, 2.2), W('three', 2.3, 3)])];
  assert.equal(renderSafeLyrics(lyr), lyr);
  assert.equal(renderSafeLyrics(lyr), renderSafeLyrics(lyr));
});

test('words crushed into the last frames of a line no longer race (was 10 ms apart)', () => {
  // normalizeWordTimings clamps late words to end - 0.02: three words inside 20 ms
  const lyr = [
    L('a', 1, 2.5, [W('one', 1, 1.4), W('two', 1.5, 1.9), W('three', 2.46, 2.48), W('four', 2.48, 2.5), W('five', 2.48, 2.5)]),
    L('b', 2.5, 4, [W('x', 2.5, 3), W('y', 3.2, 4)]),
  ];
  assert.ok(minStep(shown(lyr)) >= MIN_WORD_STEP - 1e-6, `step ${minStep(shown(lyr))}`);
});

test('locked lines get the same race guard (the timing doctor skips them)', () => {
  const lyr = [L('a', 1, 2.5, [W('one', 1, 1.4), W('two', 2.46, 2.48), W('three', 2.48, 2.5), W('four', 2.48, 2.5)], true), L('b', 2.6, 4, [W('x', 2.6, 4)])];
  assert.ok(minStep(shown(lyr)) >= MIN_WORD_STEP - 1e-6);
});

test('a word with a missing time is placed between its neighbours, never NaN', () => {
  const lyr = [L('a', 1, 3, [W('a', 1, 1.5), W('b', NaN, NaN), W('c', 2, 2.5)])];
  const out = shown(lyr);
  for (const l of out) for (const w of l.words) assert.ok(Number.isFinite(w.start) && Number.isFinite(w.end));
  assert.ok(out[0].words[1].start > 1 && out[0].words[1].start < 2);
});

test('out-of-order lines are drawn in time order', () => {
  const lyr = [L('b', 4, 6, [W('x', 4, 5), W('y', 5, 6)]), L('a', 1, 3, [W('a', 1, 2), W('b', 2, 3)])];
  const out = renderSafeLyrics(lyr);
  assert.deepEqual(out.map((l) => l.id), ['a', 'b']);
});

test('every word keeps a minimum duration and stays inside its line; no gap opens between touching words', () => {
  const lyr = [L('a', 1, 1.2, [W('a', 1, 1), W('b', 1, 1), W('c', 1, 1), W('d', 1.2, 1.2)])];
  const out = renderSafeLyrics(lyr, MIN_WORD_STEP);
  const ws = out[0].words;
  for (let i = 0; i < ws.length; i++) {
    assert.ok(ws[i].start >= 1 - 1e-9 && ws[i].end <= 1.2 + 1e-9);
    assert.ok(ws[i].end - ws[i].start >= Math.min(MIN_WORD_DUR, 0.2 / 4) - 1e-6);
    if (i) assert.ok(ws[i].start >= ws[i - 1].start);
  }
});

test('spreadStarts delays crowded words first and only reaches back when the line runs out', () => {
  assert.deepEqual(spreadStarts([1, 1, 1], 0.1, 0, 5).map((x) => +x.toFixed(3)), [1, 1.1, 1.2]);
  assert.deepEqual(spreadStarts([1, 4.9, 4.9, 4.9], 0.1, 0, 5).map((x) => +x.toFixed(3)), [1, 4.8, 4.9, 5]);
  // no room: even spread over the span
  assert.deepEqual(spreadStarts([0, 0, 0], 0.1, 0, 0.1).map((x) => +x.toFixed(3)), [0, 0.05, 0.1]);
});
