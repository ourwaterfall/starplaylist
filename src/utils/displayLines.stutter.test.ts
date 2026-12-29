import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { displayChunkMeta, expandStutterWords, splitDisplayLyrics, stutterPieces, STUTTER_MAX_PER_LINE } from './displayLines';
import { heldDisplayLyrics } from './displayHold';
import { getSyllableTimingSettings, setSyllableTimingSettings } from './syllableTiming';

const word = (text: string, start: number, end: number) => ({ text, start, end });

const mkLine = (id: string, words: Array<{ text: string; start: number; end: number }>): LyricLine => ({
  id,
  text: words.map((w) => w.text).join(' '),
  start: words[0].start,
  end: words[words.length - 1].end,
  words,
});

test('stutter pieces: hyphenated stutters are split, ordinary hyphenated words stay whole', () => {
  assert.deepEqual(stutterPieces('tha-tha-tha-tha-tha-that'), ['tha-', 'tha-', 'tha-', 'tha-', 'tha-', 'that']);
  assert.deepEqual(stutterPieces('s-s-s-star'), ['s-', 's-', 's-', 'star']);
  assert.deepEqual(stutterPieces('b-b-b-baby'), ['b-', 'b-', 'b-', 'baby']);
  assert.deepEqual(stutterPieces('la-la-la'), ['la-', 'la-', 'la']);
  assert.deepEqual(stutterPieces('oh-oh-oh'), ['oh-', 'oh-', 'oh']);
  assert.deepEqual(stutterPieces('yeah-yeah-yeah-yeah'), ['yeah-', 'yeah-', 'yeah-', 'yeah']);
  assert.deepEqual(stutterPieces('Tha-tha-that,'), ['Tha-', 'tha-', 'that,']);
  for (const w of ['twenty-one', 'good-bye', 'rock-and-roll', 'bye-bye', 'S-', 'up-to-date', 'x-ray', 'well-known', 'star', 'than']) {
    assert.equal(stutterPieces(w), null, w);
  }
});

test('stutter expansion: one piece per sung syllable inside the word, spelling kept', () => {
  const line = mkLine('a', [word('tha-tha-tha-tha-tha-that', 16.2, 17.7)]);
  const exp = expandStutterWords(line.words);
  assert.equal(exp.changed, true);
  assert.equal(exp.words.length, 6);
  assert.ok(exp.stutter.every(Boolean));
  assert.equal(exp.words.map((w) => w.text).join(''), 'tha-tha-tha-tha-tha-that');
  assert.equal(exp.words[0].start, 16.2);
  assert.equal(exp.words[exp.words.length - 1].end, 17.7);
  for (let i = 1; i < exp.words.length; i++) {
    assert.ok(exp.words[i].start > exp.words[i - 1].start, `piece ${i} starts later: ${exp.words.map((w) => w.start).join(',')}`);
    assert.ok(exp.words[i].start >= exp.words[i - 1].end - 1e-9);
    assert.ok(exp.words[i].start < 17.7);
  }
  // an ordinary hyphenated word is not touched
  const plain = mkLine('b', [word('twenty-one', 1, 1.4), word('good-bye', 1.4, 1.8)]);
  const pe = expandStutterWords(plain.words);
  assert.equal(pe.changed, false);
  assert.deepEqual(pe.words, plain.words);
  assert.ok(pe.stutter.every((s) => !s));
});

test('stutter lines: the screenshot line breaks into short lines, timed to each syllable', () => {
  const raw: LyricLine[] = [
    mkLine('l1', [
      word('tha-tha-tha-tha-tha-that', 16.2, 17.7),
      word('My', 17.7, 18.0),
      word('S-', 18.0, 18.3),
      word("That's", 18.3, 18.8),
      word('My', 18.8, 19.2),
      word('Wave', 19.2, 19.6),
    ]),
  ];
  const before = raw[0].text;
  const held = heldDisplayLyrics(raw, 24.8);
  const out = splitDisplayLyrics(held);
  assert.deepEqual(
    out.map((l) => l.text),
    ['tha- tha-', 'tha- tha-', 'tha- that', 'My S- That\'s My Wave']
  );
  // the lyric data itself is never changed
  assert.equal(raw[0].text, before);
  assert.equal(raw[0].words.length, 6);
  assert.equal(raw[0].words[0].text, 'tha-tha-tha-tha-tha-that');
  // no display line holds more than STUTTER_MAX_PER_LINE pieces, and none of them overlaps the next
  const stutterChunks = out.filter((l) => displayChunkMeta(l)?.chunk !== 3);
  for (const c of stutterChunks) {
    assert.ok(c.words.length <= STUTTER_MAX_PER_LINE, c.text);
    assert.ok(c.words.every((w) => w.text.endsWith('-') || w.text === 'that'));
  }
  for (let i = 0; i < out.length; i++) {
    assert.equal(out[i].start, out[i].words[0].start, `line ${i} starts on its first syllable`);
    assert.ok(out[i].end > out[i].start);
    if (i + 1 < out.length) assert.equal(out[i].end, out[i + 1].start, 'each line hands over when the next syllable is sung');
  }
  // the stutter pieces run across the word's sung span, the phrase after it starts at its own word
  const pieces = out.slice(0, 3).flatMap((l) => l.words);
  assert.equal(pieces.length, 6);
  assert.equal(pieces[0].start, 16.2);
  assert.ok(pieces[pieces.length - 1].start > 17.0 && pieces[pieces.length - 1].start < 17.7);
  assert.equal(out[3].start, 17.7);
  // all four lines come from the one source line, numbered in order
  assert.deepEqual(out.map((l) => displayChunkMeta(l)), [0, 1, 2, 3].map((c) => ({ sourceIndex: 0, chunk: c, chunks: 4 })));
});

test('stutter lines: a short stutter still gets its own lines, and other words around it stay together', () => {
  const raw: LyricLine[] = [
    mkLine('a', [word('s-s-s-star', 1, 1.8)]),
    mkLine('b', [
      word('I', 3, 3.2),
      word('said', 3.2, 3.5),
      word('b-b-b-baby', 3.5, 4.1),
      word('I', 4.1, 4.3),
      word('love', 4.3, 4.6),
      word('you', 4.6, 5.0),
    ]),
  ];
  const out = splitDisplayLyrics(heldDisplayLyrics(raw, 20));
  assert.deepEqual(
    out.map((l) => l.text),
    ['s- s-', 's- star', 'I said', 'b- b-', 'b- baby', 'I love you']
  );
  // words that are not stutters keep the old balanced chunking
  const long = mkLine('c', 'a b c d e f g h i j k l m'.split(' ').map((t, i) => word(t, 10 + i * 0.3, 10 + i * 0.3 + 0.25)));
  const normal = splitDisplayLyrics(heldDisplayLyrics([long], 30));
  assert.equal(normal.length, 3);
  assert.ok(normal.every((l) => l.words.length <= 6));
});

test('stutter lines: each piece follows the shared syllable timing, and the cache follows its setting', () => {
  const prev = getSyllableTimingSettings();
  try {
    const raw: LyricLine[] = [mkLine('a', [word('la-la-la-la', 2, 3)])];
    const line = heldDisplayLyrics(raw, 10);
    setSyllableTimingSettings({ mode: 'even', offsetMs: 0 }, false);
    const even = splitDisplayLyrics(line).flatMap((l) => l.words.map((w) => w.start));
    setSyllableTimingSettings({ mode: 'length', offsetMs: 0 }, false);
    const length = splitDisplayLyrics(line).flatMap((l) => l.words.map((w) => w.start));
    assert.equal(even.length, 4);
    assert.equal(length.length, 4);
    assert.notDeepEqual(even, length, 'the piece times come from the syllable timing setting');
    assert.equal(even[0], 2);
    assert.ok(even.every((t, i) => i === 0 || t > even[i - 1]));
    setSyllableTimingSettings({ mode: 'vocals', offsetMs: 100 }, false);
    const shifted = splitDisplayLyrics(line).flatMap((l) => l.words.map((w) => w.start));
    assert.ok(shifted[1] > length[1], `the timing offset moves the internal piece boundaries: ${shifted[1]} vs ${length[1]}`);
  } finally {
    setSyllableTimingSettings(prev, false);
  }
});

test('stutter lines: a word sung too fast comes in whole instead of flashing single pieces', () => {
  const raw: LyricLine[] = [mkLine('a', [word('tha-tha-tha-that', 5, 5.06), word('now', 5.06, 5.5)])];
  const out = splitDisplayLyrics(heldDisplayLyrics(raw, 10));
  assert.equal(out.length, 1);
  assert.equal(out[0].words[0].text, 'tha-tha-tha-that');
  assert.equal(out[0].words[0].start, 5);
  // a line without word timings (text only) still splits its stutter evenly over the line
  const textOnly: LyricLine = { id: 't', text: 's-s-s-star', start: 1, end: 2, words: [] };
  const parts = splitDisplayLyrics([textOnly]);
  assert.deepEqual(parts.map((l) => l.text), ['s- s-', 's- star']);
  assert.ok(parts[0].start >= 1 && parts[1].end <= 2 + 1e-9);
});
