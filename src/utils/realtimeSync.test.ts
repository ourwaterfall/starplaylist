import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ModelCooldownTracker,
  buildInitialRefiningProgress,
  extractCompactStreamLines,
  isTimeoutOrAbortError,
  parseCompactAlignmentObject,
  parseCompactIndexedWords,
  parseCompactWordToken,
  pickRealtimeOrder,
  runWithPool,
} from './realtimeSync.ts';

test('parseCompactWordToken parses compact strings and legacy objects', () => {
  assert.deepEqual(parseCompactWordToken('hello|1250|1600'), { text: 'hello', start: 1.25, end: 1.6 });
  assert.deepEqual(parseCompactWordToken('a|b|500|750'), { text: 'a|b', start: 0.5, end: 0.75 });
  assert.deepEqual(parseCompactWordToken({ text: 'world', start: 2.1, end: 2.5 }), { text: 'world', start: 2.1, end: 2.5 });
  assert.equal(parseCompactWordToken('bad'), null);
});

test('parseCompactIndexedWords handles compact and object entries', () => {
  const out = parseCompactIndexedWords(['0|100|300', '1|320|500', { i: 2, s: 520, e: 800 }, 'invalid']);
  assert.deepEqual(out, [
    { i: 0, s: 100, e: 300 },
    { i: 1, s: 320, e: 500 },
    { i: 2, s: 520, e: 800 },
  ]);
});

test('parseCompactAlignmentObject prevents runaway line end from sticking over next line', () => {
  const parsed = parseCompactAlignmentObject(
    {
      title: 'Test',
      artist: 'Artist',
      l: [
        { t: 'first line', s: 1000, e: 90000, w: ['first|1000|1500', 'line|1500|90000'] },
        { t: 'second line', s: 4000, e: 7000, w: ['second|4000|5000', 'line|5000|7000'] },
        { t: 'third line', s: 8000, e: 11000, w: ['third|8000|9000', 'line|9000|11000'] },
      ],
    },
    120
  );
  assert.equal(parsed.lines.length, 3);
  assert.equal(parsed.lines[0].end, 4);
  assert.equal(parsed.lines[1].start, 4);
  assert.equal(parsed.lines[2].start, 8);
});

test('extractCompactStreamLines extracts live lines from partial JSON stream', () => {
  const partial =
    '{"title":"Song","artist":"Singer","l":[{"t":"hello world","s":500,"e":1800,"w":["hello|500|1000","world|1000|1800"]},{"t":"partial';
  const preview = extractCompactStreamLines(partial);
  assert.equal(preview.title, 'Song');
  assert.equal(preview.artist, 'Singer');
  assert.equal(preview.lines.length, 1);
  assert.equal(preview.lines[0].text, 'hello world');
  assert.equal(preview.wordsCount, 2);
});

test('ModelCooldownTracker and pickRealtimeOrder prioritize fast low then helium medium', () => {
  const cd = new ModelCooldownTracker(30_000);
  const initial = pickRealtimeOrder(cd, 1000);
  assert.equal(initial[0].model, 'gemini-3.5-flash-lite');
  assert.equal(initial[0].thinkingLevel, 'low');
  assert.equal(initial[1].model, 'gemini-helium');
  assert.equal(initial[1].thinkingLevel, 'medium');

  cd.markFailure('gemini-3.5-flash-lite', 1000);
  const afterFail = pickRealtimeOrder(cd, 2000);
  assert.deepEqual(afterFail.map((a) => a.model), ['gemini-helium']);

  const afterRecover = pickRealtimeOrder(cd, 32_000);
  assert.equal(afterRecover[0].model, 'gemini-3.5-flash-lite');
});

test('runWithPool preserves order and bounds concurrency', async () => {
  let active = 0;
  let maxActive = 0;
  const out = await runWithPool([30, 10, 20, 5], 2, async (ms, i) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, ms));
    active -= 1;
    return i * 10;
  });
  assert.deepEqual(out, [0, 10, 20, 30]);
  assert.equal(maxActive, 2);
});

test('isTimeoutOrAbortError detects timeout/abort/504 errors accurately', () => {
  assert.equal(isTimeoutOrAbortError(new Error('The operation was aborted due to timeout')), true);
  assert.equal(isTimeoutOrAbortError(new Error('Stream alignment timed out after 24s.')), true);
  assert.equal(isTimeoutOrAbortError(new Error('HTTP 504 Gateway Timeout')), true);
  assert.equal(isTimeoutOrAbortError(new Error('Bad API key')), false);
});

test('buildInitialRefiningProgress preserves existing line and word counts', () => {
  const p = buildInitialRefiningProgress(
    [
      { text: 'one two', start: 0, end: 1 },
      { text: 'three four five', start: 1, end: 2 },
    ],
    4
  );
  assert.equal(p.phase, 'refining');
  assert.equal(p.linesDone, 2);
  assert.equal(p.wordsDone, 5);
  assert.equal(p.chunkDone, 0);
  assert.equal(p.chunkTotal, 4);
});
