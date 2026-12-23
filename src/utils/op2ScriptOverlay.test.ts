/** v16 Script overlay on ourplaylist v2 big words (Italianno over the block word). */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { OP2_DEFAULTS, buildOp2Plan, op2InvertHex, op2ScriptColor, op2ScriptShows, ourplaylist2Settings } from './ourplaylist2Style';
import { ourplaylistFontLoads } from './ourplaylistShared';

const line = (ws: Array<[string, number, number]>): LyricLine =>
  ({ id: ws[0][0], start: ws[0][1], end: ws[ws.length - 1][2], text: ws.map((w) => w[0]).join(' '), words: ws.map(([text, start, end]) => ({ text, start, end, sungEnd: end })) }) as unknown as LyricLine;

test('off by default and for every old save; when switched on: red, 50 % block word, all big-word lines, all words', () => {
  assert.equal(OP2_DEFAULTS.scriptOn, false);
  for (const v of [undefined, 10, 13, 14, 15]) assert.equal(ourplaylist2Settings({ ourplaylist2: v === undefined ? {} : { v } } as never).scriptOn, false, `v${v}`);
  const s = ourplaylist2Settings({ ourplaylist2: { scriptOn: true } } as never);
  assert.equal(s.scriptColorMode, 'custom');
  assert.equal(s.scriptColor, '#E10600');
  assert.equal(s.scriptBgOpacity, 50);
  assert.equal(s.scriptFollowInvert, false);
  assert.equal(s.scriptRotate, 0);
  assert.equal(s.scriptOffsetX, 0);
  assert.equal(s.scriptOffsetY, 0);
  assert.equal(s.scriptLines, 'all');
  assert.equal(s.scriptWords, 'all');
  // out of range values are clamped, unknown ones fall back
  const c = ourplaylist2Settings({ ourplaylist2: { scriptOn: true, scriptCount: 9, scriptBgOpacity: 140, scriptRotate: 90, scriptLines: 'x', scriptColor: 'red' } } as never);
  assert.equal(c.scriptCount, 4);
  assert.equal(c.scriptBgOpacity, 100);
  assert.equal(c.scriptRotate, 20);
  assert.equal(c.scriptLines, 'all');
  assert.equal(c.scriptColor, '#E10600');
  // the script face is loaded up front (preview and export) only when it is on
  assert.ok(ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { scriptOn: true } }).some((f) => f.includes('Thunder Script')));
  assert.ok(!ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: {} }).some((f) => f.includes('Thunder Script')));
});

test('which lines / which words', () => {
  const on = { scriptOn: true, scriptLines: 'all', scriptWords: 'all', scriptCount: 1 } as const;
  assert.equal(op2ScriptShows({ ...on, scriptOn: false }, 0, 0, 2), false);
  assert.equal(op2ScriptShows(on, -1, 0, 2), false, 'never on normal lines');
  assert.deepEqual([0, 1].map((w) => op2ScriptShows(on, 0, w, 2)), [true, true]);
  assert.deepEqual([0, 1, 2, 3].map((b) => op2ScriptShows({ ...on, scriptLines: 'alternate' }, b, 0, 2)), [true, false, true, false]);
  assert.equal(op2ScriptShows({ ...on, scriptLines: 'none' }, 0, 0, 2), false);
  assert.deepEqual([0, 1, 2, 3, 4].map((w) => op2ScriptShows({ ...on, scriptWords: 'first', scriptCount: 2 }, 0, w, 5)), [true, true, false, false, false]);
  assert.deepEqual([0, 1, 2, 3, 4].map((w) => op2ScriptShows({ ...on, scriptWords: 'last', scriptCount: 3 }, 0, w, 5)), [false, false, true, true, true]);
  assert.deepEqual([0, 1].map((w) => op2ScriptShows({ ...on, scriptWords: 'last', scriptCount: 4 }, 0, w, 2)), [true, true]);
  // the plan numbers the big screens (normal, BIG, normal, BIG...)
  const s = ourplaylist2Settings({ ourplaylist2: { scriptOn: true } } as never);
  const plan = buildOp2Plan(
    [line([['so', 1, 1.4], ['many', 1.5, 2]]), line([['broken', 2.5, 3.2], ['lights', 3.3, 4]]), line([['in', 5, 5.3], ['the', 5.4, 5.6]]), line([['city', 6, 6.8], ['tonight', 7, 7.8]])],
    s,
    9
  );
  assert.deepEqual(plan.lines.map((l) => l.bigLine), [-1, 0, -1, 1]);
});

test('colour: own colour stays put (unless Follow invert), text colour inverts with every step', () => {
  const own = { scriptColorMode: 'custom' as const, scriptColor: '#E10600', scriptFollowInvert: false };
  assert.equal(op2ScriptColor(own, '#222222', false), '#E10600');
  assert.equal(op2ScriptColor(own, '#AFD3F5', true), '#E10600');
  assert.equal(op2ScriptColor({ ...own, scriptFollowInvert: true }, '#AFD3F5', true), op2InvertHex('#E10600'));
  assert.equal(op2InvertHex('#E10600'), '#1EF9FF');
  assert.equal(op2ScriptColor({ ...own, scriptColorMode: 'ink' }, '#AFD3F5', true), '#AFD3F5');
});
