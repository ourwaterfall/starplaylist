import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateOurplaylist, ourplaylistSettings, OURPLAYLIST_VERSION } from './ourplaylistStyle';
import { ourDisplayWord, ourFlashWord } from './ourplaylistRenderer';

test('ourplaylist v1: the Case picker drives lines, last-word grow (same words) and, when asked, the flash word', () => {
  const style = { blurProfanity: false };
  for (const [mode, want] of [['lower', 'hello world'], ['upper', 'HELLO WORLD'], ['title', 'Hello World'], ['none', 'heLLo World']] as const) {
    const s = ourplaylistSettings({ ourplaylist: { v: OURPLAYLIST_VERSION, textCase: mode } });
    assert.equal(s.textCase, mode);
    assert.equal('heLLo World'.split(' ').map((w) => ourDisplayWord(w, style, s)).join(' '), want);
  }
  const lower = ourplaylistSettings({ ourplaylist: { v: OURPLAYLIST_VERSION, textCase: 'lower' } });
  assert.equal(ourFlashWord('Hello', style, lower), 'HELLO', 'flash word stays CAPITALS by default (reference)');
  assert.equal(ourFlashWord('Hello', style, { ...lower, flashFollowsCase: true }), 'hello');
  assert.equal(ourFlashWord('hello', style, { textCase: 'title', flashFollowsCase: true }), 'Hello');
});

test('ourplaylist v1: the shared Style textCase no longer overrides the style own case', () => {
  const s = ourplaylistSettings({ textCase: 'upper', ourplaylist: { v: OURPLAYLIST_VERSION, textCase: 'lower' } });
  assert.equal(s.textCase, 'lower');
});

test('ourplaylist v1 v4 -> v5 migration keeps each save looking the same', () => {
  // default v4 (CAPITALS switch on, also when never saved): everything in capitals, flash too
  const a = ourplaylistSettings({ textCase: 'lower', ourplaylist: { v: 4, smallCaps: true } as never });
  assert.equal(a.textCase, 'upper');
  assert.equal(a.flashFollowsCase, false);
  const b = ourplaylistSettings({ textCase: 'title', ourplaylist: { v: 4 } as never });
  assert.equal(b.textCase, 'upper');
  // CAPITALS off: v4 read the shared case for lines and the flash word
  const c = ourplaylistSettings({ textCase: 'title', ourplaylist: { v: 4, smallCaps: false } as never });
  assert.equal(c.textCase, 'title');
  assert.equal(c.flashFollowsCase, true);
  assert.equal(ourFlashWord('hey', {}, c), 'Hey');
  const d = ourplaylistSettings({ ourplaylist: { v: 4, smallCaps: false } as never });
  assert.equal(d.textCase, 'lower', 'v4 fell back to lower case');
  assert.ok(!('smallCaps' in migrateOurplaylist({ v: 4, smallCaps: false } as never)));
  // a fresh style (no saved block) = the reference look
  const e = ourplaylistSettings({});
  assert.equal(e.textCase, 'upper');
  assert.equal(ourFlashWord('hey', {}, e), 'HEY');
});
