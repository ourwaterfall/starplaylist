import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSungSection, instantResultOk, lyricLines } from './instantSync';

const OFFICIAL = `[Verse 1]
I've been walking down this empty road
Every light is fading into gold
Tell me where the river ends
[Chorus]
Oh I wanna be your lover tonight
Hold me close until the morning light
Oh I wanna be your lover tonight
[Verse 2]
Paper hearts are burning in the rain
Every word I say comes back again
[Chorus]
Oh I wanna be your lover tonight
Hold me close until the morning light`;

test('finds the part of the song the clip sings, in sung order, with the real words', () => {
  const heard = `oh i wanna be your lover tonight
hold me close until the morning lie
oh i wanna be your lover tonight
paper hearts are burning in the rain`;
  const s = findSungSection(OFFICIAL, heard)!;
  assert.ok(s);
  assert.deepEqual(s.lines, [
    'Oh I wanna be your lover tonight',
    'Hold me close until the morning light',
    'Oh I wanna be your lover tonight',
    'Paper hearts are burning in the rain',
  ]);
  assert.ok(s.matched > 0.9);
});

test('a line the listener missed between two heard lines is filled in', () => {
  const heard = `i've been walking down this empty road
tell me where the river ends`;
  assert.deepEqual(findSungSection(OFFICIAL, heard)!.lines, [
    "I've been walking down this empty road",
    'Every light is fading into gold',
    'Tell me where the river ends',
  ]);
});

test('a different song (little of what was heard is in the lyrics): no instant sync', () => {
  assert.equal(findSungSection(OFFICIAL, 'we will rock you\nbuddy you are a boy make a big noise\nplaying in the street'), null);
});

test('section headings and LRC timestamps are not lyric lines', () => {
  assert.deepEqual(lyricLines('[Chorus]\n[00:12.40] Hold me close\n(Instrumental)\nnext line'), ['Hold me close', 'next line']);
});

test('a word-timing answer is accepted only when it looks right', () => {
  const good = [
    { start: 1.2, end: 3.4 },
    { start: 3.9, end: 6.1 },
    { start: 6.3, end: 9.8 },
    { start: 10.6, end: 12.2 },
    { start: 13.1, end: 15.9 },
    { start: 16.0, end: 18.4 },
  ];
  assert.ok(instantResultOk(good, 6, 20));
  assert.ok(!instantResultOk(good.slice(0, 3), 6, 20), 'lines missing');
  assert.ok(!instantResultOk(good.map((l, i) => ({ start: i * 3, end: i * 3 + 2 })), 6, 20), 'evenly spaced = guessed');
  assert.ok(!instantResultOk(good.map(() => ({ start: 5, end: 5.2 })), 6, 20), 'piled up');
  assert.ok(!instantResultOk([...good].reverse(), 6, 20), 'out of order');
});
