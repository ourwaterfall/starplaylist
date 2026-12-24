import test from 'node:test';
import assert from 'node:assert/strict';
import { applyLyricsChanges, diffLyrics, diffSummary, diffWords, retimeWords } from './lyricsDiff.ts';
import type { LyricLine } from '../../types/studio';

function line(id: string, text: string, start: number, step = 0.5, locked = false): LyricLine {
  const words = text.split(' ').map((t, i) => ({ text: t, start: start + i * step, end: start + i * step + step * 0.9 }));
  return { id, text, start, end: words[words.length - 1].end, words, ...(locked ? { locked: true } : {}) };
}

test('word diff ignores case and punctuation', () => {
  assert.deepEqual(diffWords('Hello, world', 'hello world!').map((o) => o.op), ['same', 'same']);
  assert.deepEqual(diffWords('I walk alone', 'I walked alone'), [
    { op: 'same', text: 'I' },
    { op: 'del', text: 'walk' },
    { op: 'add', text: 'walked' },
    { op: 'same', text: 'alone' },
  ]);
});

test('line diff finds edits, adds and deletes', () => {
  const old = ['midnight on the highway', 'we were young', 'nothing else', 'the end'];
  const neu = ['midnight on the highway', 'we were so young', 'and the stars were out', 'the end'];
  const ch = diffLyrics(old, neu);
  const kinds = ch.map((c) => c.kind);
  assert.deepEqual(kinds, ['same', 'edit', 'edit', 'same']);
  const s = diffSummary(ch);
  assert.equal(s.edited, 2);
  const add = diffLyrics(['a b c', 'x y z'], ['a b c', 'new line here', 'x y z']);
  assert.deepEqual(add.map((c) => c.kind), ['same', 'add', 'same']);
  const del = diffLyrics(['a b c', 'gone line', 'x y z'], ['a b c', 'x y z']);
  assert.deepEqual(del.map((c) => c.kind), ['same', 'del', 'same']);
});

test('applying keeps unchanged + locked lines exactly and retimes edited words', () => {
  const lines = [line('1', 'we were young', 1), line('2', 'running wild', 4, 0.5, true), line('3', 'under the sky', 8)];
  const ch = diffLyrics(lines.map((l) => l.text), ['we were so young', 'running free', 'under the sky', 'forever more']);
  let n = 0;
  const out = applyLyricsChanges(lines, ch, () => `new${++n}`, 20);
  assert.equal(out.length, 4);
  assert.equal(out[0].id, '1');
  assert.equal(out[0].text, 'we were so young');
  assert.equal(out[0].words[0].start, lines[0].words[0].start); // kept word keeps its time
  assert.deepEqual(out[1], lines[1]); // locked
  assert.deepEqual(out[2], lines[2]);
  assert.equal(out[3].text, 'forever more');
  assert.ok(out[3].start >= out[2].end);
});

test('added lines go where they were heard when a hint is given', () => {
  const lines = [line('1', 'first line', 1), line('2', 'last line', 20)];
  const ch = diffLyrics(['first line', 'last line'], ['first line', 'heard in the gap', 'last line']);
  const out = applyLyricsChanges(lines, ch, () => 'n', 30, (t) => (t === 'heard in the gap' ? { start: 10, end: 12 } : undefined));
  assert.equal(out[1].start, 10);
  assert.equal(out[1].end, 12);
});

test('retimeWords fills new words between kept neighbours', () => {
  const l = line('1', 'one two four', 0, 1);
  const w = retimeWords(l, 'one two three four');
  assert.equal(w.length, 4);
  assert.equal(w[0].start, 0);
  assert.equal(w[3].start, 2);
  assert.ok(w[2].start >= w[1].end - 1e-6 && w[2].end <= 2 + 1e-6);
});
