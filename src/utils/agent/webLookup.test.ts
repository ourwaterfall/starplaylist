import test from 'node:test';
import assert from 'node:assert/strict';
import { contentWords, lyricOverlap, rankLrclibHits, searchPhrases } from './webLookup.ts';
import { fitFontSize, thumbnailSize, wrapText } from './thumbnail.ts';

test('content words drop fillers', () => {
  assert.deepEqual(contentWords("Oh yeah, I'm running to the city lights"), ['running', 'city', 'lights']);
});

test('search phrases are spread through the transcript', () => {
  const t = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen';
  const p = searchPhrases(t, 3);
  assert.ok(p.length >= 2);
  assert.ok(p.every((x) => x.split(' ').length >= 5));
});

test('LRCLIB hits ranked by heard-word overlap, duplicates dropped', () => {
  const heard = 'running through the city lights tonight baby';
  const hits = [
    { id: 1, trackName: 'Other', artistName: 'B', plainLyrics: 'something else entirely', duration: 200 },
    { id: 2, trackName: 'City Lights', artistName: 'A', plainLyrics: 'running through the city lights tonight', duration: 180, syncedLyrics: '[00:01.00] x' },
    { id: 3, trackName: 'city lights', artistName: 'a', plainLyrics: 'running', duration: 180 },
  ];
  const r = rankLrclibHits(hits, heard, 181);
  assert.equal(r[0].lrclibId, 2);
  assert.equal(r.length, 2);
  assert.ok(r[0].score > 0.7 && r[0].hasSynced);
  assert.equal(lyricOverlap('', 'x'), 0);
});

test('thumbnail sizes and text wrapping', () => {
  assert.deepEqual(thumbnailSize('9:16'), { width: 1080, height: 1920 });
  assert.deepEqual(thumbnailSize(undefined), { width: 1920, height: 1080 });
  const measure = (s: string) => s.length * 10;
  assert.deepEqual(wrapText('aa bb cc dd', 50, measure), ['aa bb', 'cc dd']);
  assert.deepEqual(wrapText('aa bb cc dd ee ff', 50, measure, 2), ['aa bb', 'cc dd…']);
  const px = fitFontSize('hello world', 300, 1, (s, p) => s.length * p * 0.5);
  assert.ok(px <= 54 && px >= 50, `px ${px}`);
});
