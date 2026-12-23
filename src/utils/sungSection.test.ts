import test from 'node:test';
import assert from 'node:assert/strict';
import { grewPastHeard, sungPartOfLyrics } from './sungSection';
import { onlySungReference } from './deepSyncClient';

// a song's whole lyrics; the clip (25 s, sped up) sings only the chorus part
const SONG = [
  'i thought you were the one',
  'but no one ever told me',
  'your words cut deeper than a knife',
  'now i need someone to breathe me back to life',
  'needle and the thread gotta get you out of my head',
  'needle and the thread gonna wind up dead',
  'falling onto my knees',
  'and i will be needing stitches',
  'tripping over myself',
  'aching begging you to come help',
].join('\n');

test('sungPartOfLyrics: a clip gets only the lines it sings, not the whole song', () => {
  const heard = 'needle in the bread gotta get you out of my head\nneedle in the bread gonna wind up dead';
  const part = sungPartOfLyrics(SONG, heard)!;
  assert.deepEqual(part.split('\n'), ['needle and the thread gotta get you out of my head', 'needle and the thread gonna wind up dead']);
});

test('sungPartOfLyrics: a full-song upload keeps everything; nothing heard or no match gives null', () => {
  assert.equal(sungPartOfLyrics(SONG, SONG), SONG);
  assert.equal(sungPartOfLyrics(SONG, ''), null);
  assert.equal(sungPartOfLyrics(SONG, 'completely different words here\nnothing like that song at all'), null);
});

test('grewPastHeard: flags the whole song squeezed into a short clip', () => {
  const heard = [{ text: 'needle and the thread gotta get you out of my head' }, { text: 'needle and the thread gonna wind up dead' }];
  const crammed = SONG.split('\n').map((text) => ({ text }));
  assert.equal(grewPastHeard(heard, crammed), true);
  assert.equal(grewPastHeard(heard, [...heard, { text: 'falling onto my knees' }]), false);
});

test('onlySungReference: deep sync checks words only against the sung part', () => {
  const heard = 'needle and the thread gotta get you out of my head\nneedle and the thread gonna wind up dead';
  const r = onlySungReference({ lrclib: { plainLyrics: SONG, syncedLyrics: '[00:01.00] x' }, referenceText: SONG }, heard);
  assert.equal(r.lrclib?.syncedLyrics, null);
  assert.equal(r.lrclib?.plainLyrics?.split('\n').length, 2);
  assert.equal(r.referenceText?.split('\n').length, 2);
  const full = onlySungReference({ lrclib: { plainLyrics: SONG, syncedLyrics: '[00:01.00] x' }, referenceText: null }, SONG);
  assert.equal(full.lrclib?.syncedLyrics, '[00:01.00] x');
});
