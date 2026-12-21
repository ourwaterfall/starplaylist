import test from 'node:test';
import assert from 'node:assert/strict';
import { alignTokenSequences, reconcileWithReference, refLinesFromPlain, tokenSimilarity } from './lyricReconcile.ts';
import type { SyncLine } from './syncCore.ts';

// Invented lyrics (not from any real song).
const REF = [
  'paper lanterns over the harbor',
  'we keep the night awake',
  'hold my hand and count to seven',
  'paper lanterns over the harbor',
  'nothing left for us to break',
];

function line(text: string, start: number, step = 0.4): SyncLine {
  const words = text.split(' ').map((t, i) => ({ text: t, start: start + i * step, end: start + i * step + step * 0.9 }));
  return { text, start: words[0].start, end: words[words.length - 1].end, words };
}

test('tokenSimilarity: exact, contractions, sung spellings, unrelated', () => {
  assert.equal(tokenSimilarity("let's", 'lets'), 1);
  assert.ok(tokenSimilarity('lovin', 'loving') >= 0.9);
  assert.ok(tokenSimilarity('wanna', 'wanna') === 1);
  assert.ok(tokenSimilarity('harbour', 'harbor') > 0.7);
  assert.equal(tokenSimilarity('night', 'seven'), 0);
});

test('alignTokenSequences: the clip is a window of the reference', () => {
  const { ops, matched } = alignTokenSequences(['keep', 'the', 'night', 'awake'], 'a b we keep the night awake c d'.split(' '));
  assert.equal(matched, 4);
  assert.deepEqual(ops.filter((o) => o.a >= 0).map((o) => o.r), [3, 4, 5, 6]);
});

test('reconcile restores a dropped short word with a readable duration', () => {
  // AI dropped "to" from line 3 and stretched "count" over it.
  const ai = [line('we keep the night awake', 1), { ...line('hold my hand and count seven', 4) }];
  ai[1].words[4].end = ai[1].words[5].start; // count runs into seven
  const { lines, report } = reconcileWithReference(ai, REF.map((text) => ({ text })), { durationSec: 10 });
  assert.equal(report.applied, true);
  assert.equal(report.wordsAdded, 1);
  const l3 = lines.find((l) => l.text.startsWith('hold'))!;
  assert.equal(l3.text, 'hold my hand and count to seven');
  const to = l3.words[5];
  assert.ok(to.end - to.start >= 0.1, `"to" lasts ${to.end - to.start}`);
  assert.ok(to.start > l3.words[4].start && to.end <= l3.words[6].start + 1e-6);
});

test('reconcile restores a whole skipped repeated line between two heard lines', () => {
  const ai = [line('hold my hand and count to seven', 1), line('nothing left for us to break', 9)];
  const { lines, report } = reconcileWithReference(ai, REF.map((text) => ({ text })), { durationSec: 14 });
  assert.equal(report.applied, true);
  assert.deepEqual(
    lines.map((l) => l.text),
    ['hold my hand and count to seven', 'paper lanterns over the harbor', 'nothing left for us to break']
  );
  const mid = lines[1];
  assert.ok(mid.start >= lines[0].end && mid.end <= lines[2].start, 'placed in the gap');
});

test('reconcile uses LRC times for a line skipped at the end of the clip', () => {
  const ai = [line('we keep the night awake', 0.5), line('hold my hand and count to seven', 3.5)];
  const ref = REF.map((text, i) => ({ text, start: -2.5 + i * 3 })); // line i sung at -2.5 + 3i on the clip
  const { lines, report } = reconcileWithReference(ai, ref, { durationSec: 9 });
  assert.equal(report.linesAdded, 1);
  assert.equal(lines.length, 3);
  assert.ok(Math.abs(lines[2].start - 6.5) < 0.05, `line 3 at ${lines[2].start}`);
});

test('reconcile respells misheard words but keeps their times', () => {
  const ai = [line('paper lantern over the harbour', 2)];
  const { lines, report } = reconcileWithReference(ai, REF.map((text) => ({ text })), { durationSec: 6 });
  assert.equal(report.applied, true);
  assert.equal(lines[0].text, 'paper lanterns over the harbor');
  assert.equal(lines[0].words[1].start, ai[0].words[1].start);
});

test('reconcile keeps ad-libs and lines the reference does not have', () => {
  const ai = [line('we keep the night awake (yeah)', 1), line('oh oh oh oh', 3.6), line('hold my hand and count to seven', 5.5)];
  const { lines } = reconcileWithReference(ai, REF.map((text) => ({ text })), { durationSec: 10 });
  assert.ok(lines.some((l) => l.text.includes('(yeah)')));
  assert.ok(lines.some((l) => l.text === 'oh oh oh oh'));
});

test('reconcile leaves a different song alone', () => {
  const ai = [line('completely different words in here today', 1)];
  const { lines, report } = reconcileWithReference(ai, REF.map((text) => ({ text })), { durationSec: 6 });
  assert.equal(report.applied, false);
  assert.equal(lines[0].text, ai[0].text);
});

test('a clip that starts mid-line keeps only the sung part of the first line', () => {
  const ai = [line('the night awake', 0.2), line('hold my hand and count to seven', 2)];
  const { lines } = reconcileWithReference(ai, REF.map((text) => ({ text })), { durationSec: 6 });
  assert.equal(lines[0].text, 'the night awake');
});

test('words stay monotonic with no overlaps', () => {
  const ai = [line('we keep night', 1, 0.2), line('hold hand count seven', 2, 0.2)];
  const { lines } = reconcileWithReference(ai, REF.map((text) => ({ text })), { durationSec: 6 });
  const flat = lines.flatMap((l) => l.words);
  for (let i = 1; i < flat.length; i++) assert.ok(flat[i].start >= flat[i - 1].end - 1e-6, `${flat[i - 1].text}->${flat[i].text}`);
});

test('refLinesFromPlain drops section headers and timestamps', () => {
  assert.deepEqual(refLinesFromPlain('[Chorus]\n[00:12.30] la la\n\nhey'), [{ text: 'la la' }, { text: 'hey' }]);
});
