import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessAlignment,
  buildAlignmentRetryNote,
  buildNumberedWordList,
  cleanTranscriptText,
  collapseRunawayRepeats,
  countLyricWords,
  parseModelJson,
  readVocalWindow,
  removeTrailingCommas,
  repairTruncatedJson,
} from './lyricsQuality.ts';

test('parseModelJson: plain, fenced and chatty JSON', () => {
  assert.deepEqual(parseModelJson('{"a":1}'), { value: { a: 1 }, repaired: false });
  assert.deepEqual(parseModelJson('```json\n{"a":[1,2]}\n```').value, { a: [1, 2] });
  const chatty = parseModelJson('Here is the alignment:\n{"lines":[{"text":"hi"}]}\nHope this helps!');
  assert.deepEqual(chatty.value, { lines: [{ text: 'hi' }] });
  assert.equal(chatty.repaired, true);
});

test('parseModelJson: trailing commas and braces inside strings', () => {
  assert.deepEqual(parseModelJson('{"lines":[{"text":"a, ]b }","start":1,},],}').value, { lines: [{ text: 'a, ]b }', start: 1 }] });
  assert.equal(removeTrailingCommas('{"x":"a,]",}'), '{"x":"a,]"}');
});

test('parseModelJson: output cut off mid-array keeps every complete line', () => {
  const cut =
    '{"title":"Song","lines":[{"text":"one two","start":1,"end":2,"words":[{"text":"one","start":1,"end":1.5},{"text":"two","start":1.5,"end":2}]},' +
    '{"text":"three four","start":3,"end":4,"words":[{"text":"three","start":3,"end":3.4},{"text":"fo';
  const { value, repaired } = parseModelJson(cut);
  assert.equal(repaired, true);
  const v = value as { title: string; lines: Array<{ text: string; words: unknown[] }> };
  assert.equal(v.title, 'Song');
  assert.ok(v.lines.length >= 1);
  assert.equal(v.lines[0].text, 'one two');
  assert.equal(v.lines[0].words.length, 2);
});

test('repairTruncatedJson / parseModelJson: hopeless input', () => {
  assert.equal(repairTruncatedJson('{"a'), null);
  assert.throws(() => parseModelJson(''));
  assert.throws(() => parseModelJson('no json here'));
});

test('parseModelJson: word-sync answer truncated mid-word', () => {
  const v = parseModelJson('{"words":[{"i":0,"s":100,"e":300},{"i":1,"s":320,"e":5').value as { words: unknown[] };
  // Complete fields of the cut element are kept; a half-written number never is.
  assert.deepEqual(v.words, [{ i: 0, s: 100, e: 300 }, { i: 1, s: 320 }]);
});

test('cleanTranscriptText: drops preamble, headers, directions, timestamps and markdown; keeps ad-libs', () => {
  const raw = [
    'Sure! Here are the lyrics of the song:',
    '',
    '**[Verse 1]**',
    '[00:12.30] I walk alone (alone)',
    'Every night I call your name',
    '[Instrumental]',
    'Chorus:',
    '(Pre-Chorus)',
    '- Hold me close, yeah',
    '♪',
    '```',
  ].join('\n');
  assert.equal(cleanTranscriptText(raw), 'I walk alone (alone)\nEvery night I call your name\nHold me close, yeah');
});

test('cleanTranscriptText: real lyric lines that look like words are kept', () => {
  const raw = "Here's to the night\nBreak!\nThe song in my head\nVerse after verse I write";
  assert.equal(cleanTranscriptText(raw), raw);
});

test('collapseRunawayRepeats: a model loop is capped, normal repeats stay', () => {
  const normal = ['na na na', 'na na na', 'na na na', 'hey'];
  assert.deepEqual(collapseRunawayRepeats(normal), normal);
  const loop = new Array(60).fill('baby baby');
  assert.equal(collapseRunawayRepeats(loop).length, 12);
  // 60 x 2 words = 120 words in 10 s is not singable: capped harder.
  assert.equal(collapseRunawayRepeats(loop, { durationSec: 10 }).length, 4);
  assert.equal(cleanTranscriptText(loop.join('\n'), { durationSec: 10 }).split('\n').length, 4);
});

test('countLyricWords ignores headers', () => {
  assert.equal(countLyricWords('[Chorus]\nI love you\n(Verse 2)\nyou love me too'), 7);
});

const mkLine = (text: string, start: number, end: number) => {
  const toks = text.split(' ');
  const d = (end - start) / toks.length;
  return { text, start, end, words: toks.map((t, i) => ({ text: t, start: start + i * d, end: start + (i + 1) * d })) };
};

test('assessAlignment: a good result passes', () => {
  const lines = [mkLine('one two three', 10, 12), mkLine('four five six', 13, 15), mkLine('seven eight nine', 160, 162)];
  const a = assessAlignment({ lines, durationSec: 180, referenceWords: 9, vocalStartSec: 9, vocalEndSec: 165 });
  assert.equal(a.needsRetry, false);
  assert.deepEqual(a.issues, []);
  assert.equal(a.score, 1);
});

test('assessAlignment: empty, missing verses, early stop, guessed spacing, crushed words', () => {
  assert.deepEqual(assessAlignment({ lines: [], durationSec: 100 }).issues, ['empty']);
  const few = [mkLine('one two three', 10, 12), mkLine('four five six', 13, 15)];
  const missing = assessAlignment({ lines: few, durationSec: 200, referenceWords: 80, vocalStartSec: 9, vocalEndSec: 190 });
  assert.ok(missing.needsRetry);
  assert.ok(missing.issues.includes('missing_lyrics'));
  assert.ok(missing.issues.includes('ends_early'));
  assert.ok(missing.score < 0.5);
  const lines4 = [mkLine('a b c d', 1, 3), mkLine('e f g h', 4, 6), mkLine('i j k l', 7, 9), mkLine('m n o p', 10, 12)];
  const even = assessAlignment({ lines: lines4, durationSec: 20, evenlySpaced: [true, true, true, false] });
  assert.ok(even.issues.includes('evenly_spaced') && even.needsRetry);
  const crushed = [mkLine('a b c', 1, 1.18), mkLine('d e f', 1.2, 1.38), mkLine('g h i', 5, 7)];
  assert.ok(assessAlignment({ lines: crushed, durationSec: 20 }).issues.includes('crushed_words'));
});

test('buildAlignmentRetryNote names the problems', () => {
  assert.equal(buildAlignmentRetryNote([]), '');
  const note = buildAlignmentRetryNote(['missing_lyrics', 'ends_early'], { words: 12, referenceWords: 90, vocalEndSec: 170 });
  assert.match(note, /only 12 words but about 90/);
  assert.match(note, /170\.0 s/);
});

test('readVocalWindow: phrases beat first/last active; junk gives null', () => {
  assert.deepEqual(readVocalWindow(JSON.stringify({ firstActiveSec: 1, lastActiveSec: 100, vocalPhrases: [{ start: 12, end: 20 }, { start: 30, end: 95 }] })), {
    startSec: 12,
    endSec: 95,
  });
  assert.deepEqual(readVocalWindow(JSON.stringify({ firstActiveSec: 2, lastActiveSec: 50 })), { startSec: 2, endSec: 50 });
  assert.equal(readVocalWindow('nope'), null);
  assert.equal(readVocalWindow(''), null);
});

test('buildNumberedWordList: global indices, line ends, gaps marked', () => {
  const tokens = ['a', 'b', 'c', 'd', 'e'];
  const lineOf = [0, 0, 1, 1, 2];
  assert.equal(buildNumberedWordList(tokens, lineOf), '0: a\n1: b /\n2: c\n3: d /\n4: e\n');
  assert.equal(buildNumberedWordList(tokens, lineOf, [0, 1, 4]), '0: a\n1: b /\n…\n4: e\n');
});
