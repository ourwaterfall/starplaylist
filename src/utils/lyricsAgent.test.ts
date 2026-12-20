import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectSongGuesses,
  describeTempo,
  estimateTempoRatio,
  lyricMatchScore,
  rankLrclibCandidates,
  scaleOriginalTime,
} from './lyricsAgent';
import { finalizeSyncedLines } from './syncPipeline';

const LRC = [
  '[00:10.00] intro words nobody sings here',
  '[00:47.30] I got all I need',
  '[00:49.10] when I got you and I',
  '[00:51.40] I look around me and see the sweet life',
  '[00:55.00] stuck in the dark but you are my flashlight',
  '[00:59.00] you are getting me getting me through the night',
  '[01:03.00]',
].join('\n');
const LRC_TIMES = [47.3, 49.1, 51.4, 55.0, 59.0];
const LRC_TEXT = [
  'I got all I need',
  'when I got you and I',
  'I look around me and see the sweet life',
  'stuck in the dark but you are my flashlight',
  'you are getting me getting me through the night',
];

for (const speed of [1, 1.25, 1.5]) {
  test(`tempo: a ${speed}x edit is detected and original times map onto the clip`, () => {
    const clipStart = 0.8;
    const clip = LRC_TIMES.map((t, i) => ({ text: LRC_TEXT[i].toLowerCase(), start: clipStart + (t - LRC_TIMES[0]) / speed }));
    const est = estimateTempoRatio(clip, LRC);
    assert.ok(est, 'fit found');
    assert.ok(Math.abs(est!.speed - speed) < 0.02, `speed ${est!.speed}`);
    assert.equal(est!.kind, speed === 1 ? 'normal' : 'sped-up');
    // The original 55.0 s line lands where the clip sings it.
    assert.ok(Math.abs(scaleOriginalTime(55.0, est!) - (clipStart + (55.0 - 47.3) / speed)) < 0.05);
  });
}

test('tempo: nightcore 1.5x sync anchors lines and reports the speed', () => {
  const speed = 1.5;
  const raw = LRC_TIMES.map((t, i) => {
    const s = 0.5 + (t - LRC_TIMES[0]) / speed + (i % 2 ? 0.12 : -0.1); // AI timing a bit off
    const words = LRC_TEXT[i].split(' ');
    return {
      text: LRC_TEXT[i],
      start: s,
      end: s + 1.2,
      words: words.map((w, k) => ({ text: w, start: s + k * 0.15, end: s + k * 0.15 + 0.12 })),
    };
  });
  const out = finalizeSyncedLines({ rawLines: raw, durationSec: 12, lrclib: { syncedLyrics: LRC } });
  assert.ok(out.report.lrcAnchoredLines >= 4, `anchored ${out.report.lrcAnchoredLines}`);
  assert.ok(out.report.speed && Math.abs(out.report.speed - 1.5) < 0.05, `speed ${out.report.speed}`);
  const expected = 0.5 + (55.0 - 47.3) / speed;
  assert.ok(Math.abs(out.lines[3].start - expected) < 0.2, `line 4 at ${out.lines[3].start}, expected ~${expected}`);
});

test('describeTempo reads naturally', () => {
  assert.equal(describeTempo(1), 'original speed');
  assert.equal(describeTempo(1.25), 'sped up 1.25×');
  assert.equal(describeTempo(0.8), 'slowed 0.80×');
});

test('lyric match: the real song scores high, a different song near zero', () => {
  const heard = 'i got all i need when i got you and i\ni look around me and see a sweet life';
  assert.ok(lyricMatchScore(heard, LRC_TEXT.join('\n')) > 0.6);
  assert.ok(lyricMatchScore(heard, 'bring me to life wake me up inside save me') < 0.15);
});

test('ranking: lyrics that match the audio beat a same-name song with other words', () => {
  const transcript = 'i got all i need when i got you and i i look around me and see the sweet life';
  const ranked = rankLrclibCandidates({
    candidates: [
      { id: 1, trackName: 'Flashlight', artistName: 'Someone Else', plainLyrics: 'shine a light on the road tonight we ride' },
      { id: 2, trackName: 'Flashlight', artistName: 'Jessie J', syncedLyrics: LRC, plainLyrics: LRC_TEXT.join('\n') },
    ],
    guesses: collectSongGuesses([{ title: 'Flashlight', artist: 'Someone Else', source: 'filename' }]),
    transcript,
    clipDurationSec: 30,
  });
  assert.equal(ranked[0].candidate.id, 2);
  assert.equal(ranked[0].confirmed, true);
  assert.equal(ranked[1].confirmed, false);
});

test('guesses: user input first, junk and duplicates dropped', () => {
  const g = collectSongGuesses([
    { title: 'Flashlight', artist: 'Jessie J', source: 'user' },
    { title: 'flashlight', artist: 'jessie j', source: 'audio' },
    { title: 'Unknown', artist: '', source: 'audio' },
    { title: 'Other', artist: 'Unknown Artist', source: 'filename' },
  ]);
  assert.deepEqual(g.map((x) => x.source), ['user', 'filename']);
  assert.equal(g[1].artist, '');
});
