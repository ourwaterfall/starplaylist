import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeWithLockedLines } from './lyricLocks.ts';

function line(id: string, text: string, start: number, step = 0.4, locked = false) {
  const words = text.split(' ').map((t, i) => ({ text: t, start: start + i * step, end: start + i * step + step * 0.9 }));
  return { id, text, start: words[0].start, end: words[words.length - 1].end, words, ...(locked ? { locked: true } : {}) };
}

test('no locked lines: the AI version replaces everything', () => {
  const prev = [line('a', 'one two three', 1)];
  const next = [line('x', 'one two three four', 1.2)];
  const { lines, report } = mergeWithLockedLines(prev, next, { durationSec: 10 });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, 'one two three four');
  assert.equal(report.fixedLines, 0);
});

test('a locked line is kept exactly and its AI duplicate is dropped', () => {
  const locked = line('a', 'paper boats tonight', 1, 0.4, true);
  const prev = [locked, line('b', 'we drift away', 3)];
  const next = [line('x', 'paper boats tonight', 1.6), line('y', 'and we drift away', 3.1)];
  const { lines, report } = mergeWithLockedLines(prev, next, { durationSec: 10 });
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0], locked);
  assert.equal(lines[1].text, 'and we drift away');
  assert.equal(report.droppedDuplicates, 1);
});

test('words spilling into a locked line are squeezed out of it', () => {
  const locked = line('b', 'hold on', 3, 0.4, true);
  const prev = [line('a', 'first words here', 1), locked];
  const next = [line('x', 'first words here now', 1.5, 0.5)]; // runs to ~3.45, into the locked line
  const { lines } = mergeWithLockedLines(prev, next, { durationSec: 10 });
  const first = lines[0];
  assert.ok(first.end <= locked.start + 1e-6, `ends ${first.end}`);
  assert.deepEqual(lines[1], locked);
});

test('scoped run: only the selected line changes', () => {
  const prev = [line('a', 'one two', 1), line('b', 'three four', 3), line('c', 'five six', 5)];
  const next = [line('x', 'one two', 1.3), line('y', 'three and four', 3.05), line('z', 'five six', 4.6)];
  const { lines } = mergeWithLockedLines(prev, next, { durationSec: 10, scopeIds: ['b'] });
  assert.deepEqual(lines.map((l) => l.text), ['one two', 'three and four', 'five six']);
  assert.equal(lines[0].start, 1);
  assert.equal(lines[2].start, 5);
});
