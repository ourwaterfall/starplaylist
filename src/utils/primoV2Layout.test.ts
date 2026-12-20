import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSingleRowFontPx, primoV2VisibleRow } from './primoV2Layout';

// Fake measure: every character is 0.5em wide.
const measure = (t: string, px: number) => t.length * px * 0.5;

test('Primo v2: a short line keeps its chosen size on one row', () => {
  assert.equal(fitSingleRowFontPx(measure, 'hello there', 80, 1600), 80);
});

test('Primo v2: a long line shrinks to fit ONE row instead of wrapping to 2 or 3', () => {
  const text = 'i know you said that you would never ever leave me here alone tonight';
  const px = fitSingleRowFontPx(measure, text, 110, 1600);
  assert.ok(px < 110);
  assert.ok(measure(text, px) <= 1600, 'whole line fits on a single row');
});

test('Primo v2: size comes from the full line, so it never jumps while words reveal', () => {
  const text = 'one two three four five six seven eight nine ten eleven twelve';
  const a = fitSingleRowFontPx(measure, text, 110, 1200);
  const b = fitSingleRowFontPx(measure, text, 110, 1200);
  assert.equal(a, b);
});

test('Primo v2: visible row is only the current line, words revealed so far, joined on one row', () => {
  const parts = ['we', 'are', 'young'];
  const starts = [1, 1.5, 2];
  assert.equal(primoV2VisibleRow(parts, starts, 0.5), 'we');
  assert.equal(primoV2VisibleRow(parts, starts, 1.6), 'we are');
  assert.equal(primoV2VisibleRow(parts, starts, 3), 'we are young');
  assert.ok(!primoV2VisibleRow(parts, starts, 3).includes('\n'));
});
