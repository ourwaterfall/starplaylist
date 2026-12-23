import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLocalFallbackAlignment, parseEnergyHintsLite } from './localFallbackSync.ts';

test('buildLocalFallbackAlignment parses synced LRC with empty end markers', () => {
  const lrc = [
    '[00:05.00] Hello world tonight',
    '[00:08.50]',
    '[00:10.00] We are running free',
  ].join('\n');

  const out = buildLocalFallbackAlignment({
    syncedLyrics: lrc,
    durationSec: 60,
    title: 'Tonight',
    artist: 'Tester',
  });

  assert.ok(out);
  assert.equal(out.stageUsed, 'lrclib_synced_fallback');
  assert.equal(out.isIdentified, true);
  assert.equal(out.lines.length, 2);
  assert.equal(out.lines[0].text, 'Hello world tonight');
  assert.equal(out.lines[0].start, 5);
  assert.ok(out.lines[0].end > 5 && out.lines[0].end <= 8.5);
  assert.equal(out.lines[0].words.length, 3);
  assert.equal(out.lines[1].text, 'We are running free');
  assert.equal(out.lines[1].start, 10);
  assert.equal(out.lines[1].words.length, 4);
  assert.ok(out.lines[1].words[3].end <= 60);
});

test('buildLocalFallbackAlignment distributes plain lyrics across active span and strips headers', () => {
  const plain = [
    '[Verse 1]',
    'First line of song',
    'Second line right here',
    '[Chorus]',
    'Sing it loud now',
  ].join('\n');

  const out = buildLocalFallbackAlignment({
    plainLyrics: plain,
    durationSec: 30,
    energyHints: { firstActiveSec: 2, lastActiveSec: 26 },
  });

  assert.ok(out);
  assert.equal(out.stageUsed, 'local_energy_fallback');
  assert.equal(out.lines.length, 3);
  assert.ok(out.lines[0].start >= 2);
  assert.ok(out.lines[2].end <= 26.01);
  for (let i = 0; i < out.lines.length; i++) {
    assert.ok(out.lines[i].words.length >= 4);
    assert.ok(out.lines[i].end > out.lines[i].start);
    if (i > 0) assert.ok(out.lines[i].start >= out.lines[i - 1].end - 0.01);
  }
});

test('buildLocalFallbackAlignment snaps 1:1 to vocalPhrases when counts match', () => {
  const out = buildLocalFallbackAlignment({
    plainLyrics: 'Line one\nLine two',
    durationSec: 20,
    energyHints: {
      vocalPhrases: [
        { start: 3.2, end: 6.4 },
        { start: 9.0, end: 13.5 },
      ],
    },
  });

  assert.ok(out);
  assert.equal(out.lines.length, 2);
  assert.equal(out.lines[0].start, 3.2);
  assert.equal(out.lines[0].end, 6.4);
  assert.equal(out.lines[1].start, 9);
  assert.equal(out.lines[1].end, 13.5);
});

test('buildLocalFallbackAlignment returns null when no lyrics exist', () => {
  assert.equal(buildLocalFallbackAlignment({ durationSec: 60 }), null);
  assert.equal(parseEnergyHintsLite('{bad json'), null);
});
