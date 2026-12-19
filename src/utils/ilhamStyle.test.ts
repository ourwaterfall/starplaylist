import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  buildIlhamTokens,
  computeIlhamGlitch,
  computeWordReveal,
  ILHAM_WORD_ENTER_SEC,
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

test('word reveal: blur-in to sharp in ~200ms, neighbours soften briefly then return sharp', () => {
  assert.ok(ILHAM_WORD_ENTER_SEC >= 0.15 && ILHAM_WORD_ENTER_SEC <= 0.25);
  const start = computeWordReveal(1, 1, 1.0);
  assert.equal(start.alpha, 0);
  assert.equal(start.blur, 1);
  const mid = computeWordReveal(1, 1, 1.08);
  assert.ok(mid.alpha > 0.3 && mid.alpha < 1 && mid.blur > 0 && mid.blur < 0.7);
  assert.deepEqual(computeWordReveal(1, 1, 1.3), { alpha: 1, blur: 0 });
  // an older word while a newer word lands: slightly soft, never hidden, sharp again afterwards
  const soft = computeWordReveal(0.5, 1, 1.15);
  assert.equal(soft.alpha, 1);
  assert.ok(soft.blur > 0.1 && soft.blur <= 0.35);
  assert.deepEqual(computeWordReveal(0.5, 1, 1.5), { alpha: 1, blur: 0 });
  // smooth: no big jumps between 60fps frames
  let prev = computeWordReveal(1, 1, 1);
  for (let f = 1; f < 30; f++) {
    const cur = computeWordReveal(1, 1, 1 + f / 60);
    assert.ok(Math.abs(cur.alpha - prev.alpha) < 0.25 && Math.abs(cur.blur - prev.blur) < 0.25);
    prev = cur;
  }
});

test('held notes grow letter by letter; glitch fires on shouted words only', () => {
  const [held] = buildIlhamTokens(line('h', [['OOOHHHHHHHHH', 0]], 3));
  assert.ok(ilhamDisplayText(held, 0).length < ilhamDisplayText(held, 2.5).length);
  assert.equal(ilhamDisplayText(held, 2.9), 'OOOHHHHHHHHH');

  const shout = buildIlhamTokens(line('s', [['BRING', 0], ['ME', 0.3]], 1));
  const g = computeIlhamGlitch(shout, 0, 0.02);
  assert.ok(g > 0.2 && g <= 0.6, 'toned-down glitch on the shouted onset');
  assert.equal(computeIlhamGlitch(shout, 0, 0.9), 0, 'no random bursts while the phrase holds');
  const calm = buildIlhamTokens(line('c', [['bring', 0], ['me', 0.3]], 1));
  assert.equal(computeIlhamGlitch(calm, 0, 0.02), 0);
});

test('ilham v1 draws the video backdrop', () => {
  assert.equal(styleUsesVideoBackdrop({ animationStyle: 'ilham-v1', backdropMode: 'solid' }), true);
  assert.equal(styleUsesVideoBackdrop({ animationStyle: 'kinetic-flip', backdropMode: 'solid' }), false);
});
