import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  buildIlhamTokens,
  computeIlhamGlitch,
  computeIlhamWatermarkState,
  findIlhamPhrase,
  ilhamDisplayText,
  isCapsPhrase,
  layoutIlhamRows,
  styleUsesVideoBackdrop,
} from './ilhamStyle';

const line = (id: string, words: Array<[string, number]>, end: number): LyricLine => ({
  id,
  text: words.map((w) => w[0]).join(' '),
  start: words[0][1],
  end,
  words: words.map(([text, start], i) => ({ text, start, end: words[i + 1]?.[1] ?? end })),
});

// ~0.42em per character: a rough stand-in for a condensed face
const measure = (fontPx: number) => (text: string) => (text === ' ' ? fontPx * 0.22 : text.length * fontPx * 0.42);

test('tokens tag [backing vocals], shouted and held words', () => {
  const toks = buildIlhamTokens(line('a', [['I', 0], ["CAN'T", 0.2], ['[wake', 0.4], ['me', 0.5], ['up]', 0.6], ['OOOHHHHH', 0.8]], 2));
  assert.deepEqual(toks.map((t) => t.bracket), [false, false, true, true, true, false]);
  assert.equal(toks[1].caps, true);
  assert.equal(toks[0].caps, false, 'a lone "I" is not a shout');
  assert.equal(toks[5].held, true);
  assert.equal(isCapsPhrase(toks), true);
});

test('rows wrap short and keep backing vocals under the main words', () => {
  const toks = buildIlhamTokens(
    line('b', [['I', 0], ['[wake', 0], ['me', 0], ['up', 0], ['inside]', 0], ["CAN'T", 0.1], ['WAKE', 0.3], ['UP', 0.5]], 1)
  );
  const rows = layoutIlhamRows(toks, measure(40), 40);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].bracket, false);
  assert.deepEqual(rows[0].tokenIdx, [0, 5, 6, 7]);
  assert.equal(rows[1].bracket, true);

  const lower = buildIlhamTokens(line('c', [['i', 0], ['got', 0.2], ['all', 0.4], ['i', 0.6], ['need', 0.8], ['when', 1], ['i', 1.2], ['got', 1.4]], 2));
  const lowerRows = layoutIlhamRows(lower, measure(40), 40);
  assert.ok(lowerRows.length >= 2, 'long lowercase phrases stack into short rows');
});

test('phrase holds until the next one and blurs out just before it', () => {
  const lines = [line('a', [['one', 1]], 2), line('b', [['two', 3]], 4)];
  assert.equal(findIlhamPhrase(lines, 0.5).visible, false);
  assert.equal(findIlhamPhrase(lines, 1.5).exitT, 0);
  const exiting = findIlhamPhrase(lines, 2.85);
  assert.equal(exiting.lineIndex, 0);
  assert.ok(exiting.exitT > 0 && exiting.exitT < 1);
  assert.equal(findIlhamPhrase(lines, 3.01).lineIndex, 1);
  assert.equal(findIlhamPhrase(lines, 10).visible, false);
});

test('typewriter watermark types, holds and erases on a loop', () => {
  const text = '@ilhmzhm';
  assert.equal(computeIlhamWatermarkState(0.5, text).visibleChars, 0);
  const typing = computeIlhamWatermarkState(1.6 + 0.17 * 3 + 0.01, text);
  assert.equal(typing.phase, 'typing');
  assert.equal(typing.visibleChars, 4);
  assert.equal(typing.cursorOn, true);
  assert.equal(computeIlhamWatermarkState(1.6 + 0.17 * 8 + 1, text).visibleChars, 8);
  const erasing = computeIlhamWatermarkState(1.6 + 0.17 * 8 + 2.2 + 0.5, text);
  assert.equal(erasing.phase, 'erasing');
  assert.ok(erasing.visibleChars < 8);
  // deterministic: same time → same state (preview and export match)
  assert.deepEqual(computeIlhamWatermarkState(7.3, text), computeIlhamWatermarkState(7.3, text));
});

test('held notes grow letter by letter; glitch fires on shouted words only', () => {
  const [held] = buildIlhamTokens(line('h', [['OOOHHHHHHHHH', 0]], 3));
  assert.ok(ilhamDisplayText(held, 0).length < ilhamDisplayText(held, 2.5).length);
  assert.equal(ilhamDisplayText(held, 2.9), 'OOOHHHHHHHHH');

  const shout = buildIlhamTokens(line('s', [['BRING', 0], ['ME', 0.3]], 1));
  assert.ok(computeIlhamGlitch(shout, 0, 0.02) > 0.5);
  const calm = buildIlhamTokens(line('c', [['bring', 0], ['me', 0.3]], 1));
  assert.equal(computeIlhamGlitch(calm, 0, 0.02), 0);
});

test('ilham v1 draws the video backdrop', () => {
  assert.equal(styleUsesVideoBackdrop({ animationStyle: 'ilham-v1', backdropMode: 'solid' }), true);
  assert.equal(styleUsesVideoBackdrop({ animationStyle: 'kinetic-flip', backdropMode: 'solid' }), false);
});
