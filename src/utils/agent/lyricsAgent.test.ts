import test from 'node:test';
import assert from 'node:assert/strict';
import { alignLinesToHeard, buildImprovePrompt, closestOfficialLine, heardForLine, missingLineCandidates, parseImproveReply, proposedTexts } from './lyricsAgent.ts';
import type { LyricLine } from '../../types/studio';

function line(id: string, text: string, start: number, step = 0.5, locked = false): LyricLine {
  const words = text.split(' ').map((t, i) => ({ text: t, start: start + i * step, end: start + i * step + step * 0.9 }));
  return { id, text, start, end: words[words.length - 1].end, words, ...(locked ? { locked: true } : {}) };
}
const heard = (text: string, start: number, step = 0.4) => text.split(' ').map((t, i) => ({ text: t, start: start + i * step, end: start + i * step + step * 0.8 }));

test('alignment moves lines onto the heard words and keeps locked / unheard lines', () => {
  const lines = [line('a', 'midnight on the highway', 1), line('b', 'we were young', 5, 0.5, true), line('c', 'nobody sings this', 12)];
  const H = [...heard('midnight on the highway', 2.2), ...heard('we were young', 6)];
  const r = alignLinesToHeard(lines, H, 30);
  assert.equal(r.lines[0].start, 2.2);
  assert.equal(r.lines[0].words[3].start, 3.4);
  assert.deepEqual(r.lines[1], lines[1]);
  assert.deepEqual(r.lines[2].start, 12);
  assert.equal(r.linesMoved, 1);
  assert.equal(r.matched, 4);
});

test('alignment matches sound-alike words and spreads unheard words', () => {
  const lines = [line('a', 'I wanna hold your hand tonight', 0)];
  const H = heard('i want to hold your hand', 10, 0.5);
  const r = alignLinesToHeard(lines, H, 30);
  const w = r.lines[0].words;
  assert.equal(w.length, 6);
  assert.ok(w[2].start >= 11.4 && w[2].start <= 11.6, `hold at ${w[2].start}`);
  for (let k = 1; k < w.length; k++) assert.ok(w[k].start >= w[k - 1].start);
});

test('missing lines: heard stretches no line covers', () => {
  const lines = [line('a', 'one two three', 0), line('b', 'seven eight', 20)];
  const H = [...heard('one two three', 0), ...heard('four five six more', 8), ...heard('seven eight', 20)];
  assert.deepEqual(missingLineCandidates(lines, H).map((m) => m.text), ['four five six more']);
  assert.equal(heardForLine(H, lines[1]).length, 2);
});

test('improve: prompt and safe reply parsing (no invented lines)', () => {
  const items = [
    { i: 0, text: 'we was young', heard: 'we were young' },
    { i: 1, text: 'running wild', heard: 'running wild and free' },
    { i: 2, text: 'under the sky', heard: 'under the sky' },
  ];
  const p = buildImprovePrompt(items, 'keep slang');
  assert.ok(p.includes('0. lyric: we was young') && p.includes('keep slang'));
  const reply = '```json\n{"lines": [{"i": 0, "text": "we were young"}, {"i": 1, "text": "running wild and free"}, {"i": 2, "text": "a totally made up dragon story line"}, {"i": 9, "text": "x"}]}\n```';
  const m = parseImproveReply(reply, items);
  assert.equal(m.get(0), 'we were young');
  assert.equal(m.get(1), 'running wild and free');
  assert.equal(m.has(2), false);
  assert.equal(m.has(9), false);
  assert.equal(parseImproveReply('[{"i":0,"text":"we were young"}]', items).get(0), 'we were young');
});

test('official line lookup and proposed order', () => {
  assert.equal(closestOfficialLine('we was young', ['under the sky', 'we were young']), 'we were young');
  assert.equal(closestOfficialLine('nothing alike', ['under the sky']), undefined);
  const lines = [line('a', 'one', 0), line('b', 'three', 10)];
  assert.deepEqual(proposedTexts(lines, new Map([[1, 'three!']]), [{ text: 'two', start: 5 }]), ['one', 'two', 'three!']);
});
