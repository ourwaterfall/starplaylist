import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLyricsSyncSnippet,
  computeWordSyncStats,
  extractStreamedLyricLines,
  parseSongHintFromFileName,
} from './songSearch.ts';

describe('parseSongHintFromFileName', () => {
  it('parses track number, artist, title, and noise tags', () => {
    const res = parseSongHintFromFileName('01 - Frank Ocean - Pink + White (Official Audio).mp3');
    assert.equal(res.artist, 'Frank Ocean');
    assert.equal(res.title, 'Pink + White');
  });

  it('ignores SnapTik downloader UUID hashes', () => {
    const res = parseSongHintFromFileName('SnapTik-dot-Tech-9c63c69a056118badeda3b32a0d55e30_83fa4a9c.mp4');
    assert.deepEqual(res, { title: '', artist: '' });
  });

  it('strips featured tags and bracketed tags from artist and title', () => {
    const res = parseSongHintFromFileName('Kendrick Lamar - Luther [Lyrics] (feat. SZA).wav');
    assert.equal(res.artist, 'Kendrick Lamar');
    assert.equal(res.title, 'Luther');
  });

  it('returns empty hint for generic filenames', () => {
    assert.deepEqual(parseSongHintFromFileName('track_01.mp3'), { title: '', artist: '' });
    assert.deepEqual(parseSongHintFromFileName('audio.wav'), { title: '', artist: '' });
    assert.deepEqual(parseSongHintFromFileName(''), { title: '', artist: '' });
  });
});

describe('buildLyricsSyncSnippet', () => {
  it('deduplicates repeated chorus lines and skips single-word filler when substantial lines exist', () => {
    const transcript = [
      'Ooh',
      'We danced beneath the midnight sky',
      'Yeah',
      'We danced beneath the midnight sky',
      'Holding onto echoes fading slow',
      'Whoa',
      'Every heartbeat knows the way back home',
    ].join('\n');

    const snippet = buildLyricsSyncSnippet(transcript, 200);
    const lines = snippet.split('\n');
    assert.equal(lines.length, 3);
    assert.equal(lines[0], 'We danced beneath the midnight sky');
    assert.equal(lines[1], 'Holding onto echoes fading slow');
    assert.equal(lines[2], 'Every heartbeat knows the way back home');
  });

  it('respects maxChars limit', () => {
    const transcript = Array.from({ length: 20 }, (_, i) => `Line number ${i} with distinctive lyric words`).join('\n');
    const snippet = buildLyricsSyncSnippet(transcript, 100);
    assert.ok(snippet.length <= 100);
    assert.ok(snippet.length > 0);
  });

  it('falls back to raw lines when all lines are single words', () => {
    const snippet = buildLyricsSyncSnippet('One\nTwo\nThree\nFour\nFive', 100);
    assert.ok(snippet.includes('One'));
  });
});

describe('extractStreamedLyricLines', () => {
  it('extracts title, artist, and completed lines from truncated partial JSON', () => {
    const partial =
      '{"title":"Midnight Run","artist":"The Echoes","lines":[' +
      '{"text":"Running through the neon rain","section":"Verse 1","start":1.2,"end":3.4,"words":[{"text":"Running","start":1.2,"end":1.8},{"text":"through","start":1.8,"end":2.2},{"text":"the","start":2.2,"end":2.4},{"text":"neon","start":2.4,"end":2.9},{"text":"rain","start":2.9,"end":3.4}]},' +
      '{"text":"No words array here","start":4.0,"end":6.0},' +
      '{"text":"Incomplete trailing li';

    const preview = extractStreamedLyricLines(partial);
    assert.equal(preview.title, 'Midnight Run');
    assert.equal(preview.artist, 'The Echoes');
    assert.equal(preview.lines.length, 2);
    assert.equal(preview.lines[0].text, 'Running through the neon rain');
    assert.equal(preview.lines[0].section, 'Verse 1');
    assert.equal(preview.lines[0].words.length, 5);
    assert.equal(preview.lines[1].text, 'No words array here');
    assert.equal(preview.lines[1].words.length, 4); // synthesized proportionally
    assert.equal(preview.wordsCount, 9);
  });

  it('handles escaped quotes inside strings and ignores malformed objects', () => {
    const partial =
      '{"title":"Say \\"Yes\\"","lines":[' +
      '{bad json},' +
      '{"text":"She said \\"stay\\"","start":2,"end":4,"words":[]}' +
      ']}';

    const preview = extractStreamedLyricLines(partial);
    assert.equal(preview.title, 'Say "Yes"');
    assert.equal(preview.lines.length, 1);
    assert.equal(preview.lines[0].text, 'She said "stay"');
    assert.equal(preview.lines[0].words.length, 3);
  });

  it('returns empty result for non-JSON or missing lines key', () => {
    assert.deepEqual(extractStreamedLyricLines(''), { lines: [], wordsCount: 0 });
    assert.deepEqual(extractStreamedLyricLines('{"title":"Only Title"}'), {
      lines: [],
      wordsCount: 0,
      title: 'Only Title',
    });
  });
});

describe('computeWordSyncStats', () => {
  it('handles 0 lines, partial progress, time ratio, and completion', () => {
    const zero = computeWordSyncStats({ linesDone: 0, wordsDone: 0, estimatedTotalLines: 0 });
    assert.equal(zero.progressPct, 4);
    assert.equal(zero.estimatedTotalLines, 1);

    const mid = computeWordSyncStats({
      linesDone: 5,
      wordsDone: 32,
      estimatedTotalLines: 20,
      lastLineEndSec: 60,
      durationSec: 120,
    });
    // max(5/20 = 0.25, 60/120 = 0.5) => 50%
    assert.equal(mid.progressPct, 50);
    assert.equal(mid.wordsDone, 32);

    const capped = computeWordSyncStats({
      linesDone: 20,
      wordsDone: 140,
      estimatedTotalLines: 20,
    });
    assert.equal(capped.progressPct, 98);

    const done = computeWordSyncStats({
      linesDone: 20,
      wordsDone: 140,
      estimatedTotalLines: 20,
      isComplete: true,
    });
    assert.equal(done.progressPct, 100);
  });
});
