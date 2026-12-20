import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignPlainTextToAudioHints,
  buildAudioChunks,
  formatFetchErrorMessage,
  GENERATION_MAX_EXISTING_LYRICS_CHARS,
  GENERATION_MAX_LINES,
  isNetworkFetchError,
  isRetryableHttpStatus,
  isSeamDuplicate,
  MAX_TRANSCRIBE_CHUNK_BYTES,
  mergeChunkTranscriptionLines,
  shouldUseOriginalFileForUpload,
  sliceEnergyHintsForChunk,
} from './transcriptionPlan';

test('exposes 25x expanded generation limits and safe <= 4 MB upload chunks', () => {
  assert.equal(GENERATION_MAX_LINES, 7500);
  assert.equal(GENERATION_MAX_EXISTING_LYRICS_CHARS, 375_000);
  assert.ok(MAX_TRANSCRIBE_CHUNK_BYTES <= 4 * 1024 * 1024);
});

test('shouldUseOriginalFileForUpload keeps compact compressed audio without inflating to WAV', () => {
  assert.equal(
    shouldUseOriginalFileForUpload({
      fileName: 'song.mp3',
      fileType: 'audio/mpeg',
      fileSizeBytes: 3 * 1024 * 1024,
      extractedWavBytes: 12 * 1024 * 1024,
      durationSec: 160,
    }),
    true
  );
  // Video must always extract audio first
  assert.equal(
    shouldUseOriginalFileForUpload({
      fileName: 'clip.mp4',
      fileType: 'video/mp4',
      fileSizeBytes: 2 * 1024 * 1024,
      extractedWavBytes: 6 * 1024 * 1024,
      durationSec: 90,
    }),
    false
  );
  // Long tracks (> 180s) should split into chunks instead of single upload
  assert.equal(
    shouldUseOriginalFileForUpload({
      fileName: 'long.mp3',
      fileType: 'audio/mpeg',
      fileSizeBytes: 4 * 1024 * 1024,
      extractedWavBytes: 16 * 1024 * 1024,
      durationSec: 420,
    }),
    false
  );
});

test('buildAudioChunks splits long or heavy audio into overlapping compact segments', () => {
  const shortChunks = buildAudioChunks({ durationSec: 120, estimatedWavBytes: 3.8 * 1024 * 1024 });
  assert.equal(shortChunks.length, 1);
  assert.equal(shortChunks[0].startSec, 0);
  assert.equal(shortChunks[0].endSec, 120);

  const longChunks = buildAudioChunks({
    durationSec: 450,
    estimatedWavBytes: 14.4 * 1024 * 1024,
    maxChunkBytes: 6 * 1024 * 1024,
    maxChunkDurationSec: 150,
    overlapSec: 4,
  });
  assert.ok(longChunks.length >= 3);
  assert.equal(longChunks[0].startSec, 0);
  assert.equal(longChunks[longChunks.length - 1].endSec, 450);
  // Adjacent chunks overlap slightly to protect split lines
  for (let i = 1; i < longChunks.length; i++) {
    assert.ok(longChunks[i].startSec < longChunks[i - 1].endSec);
  }
});

test('sliceEnergyHintsForChunk shifts phrase, gap, and onset timestamps into local chunk space', () => {
  const sliced = sliceEnergyHintsForChunk(
    {
      firstActiveSec: 5,
      lastActiveSec: 290,
      silenceGaps: [{ start: 10, end: 12 }, { start: 155, end: 158 }],
      energyOnsets: [10, 152, 160, 290],
      vocalPhrases: [{ start: 8, end: 20 }, { start: 148, end: 165 }],
      onsetResolutionMs: 25,
    },
    150,
    250
  );
  assert.ok(sliced);
  assert.deepEqual(sliced.energyOnsets, [2, 10]);
  assert.deepEqual(sliced.silenceGaps, [{ start: 5, end: 8 }]);
  assert.deepEqual(sliced.vocalPhrases, [{ start: 0, end: 15 }]);
});

test('mergeChunkTranscriptionLines offsets timestamps and removes overlap duplicates', () => {
  const chunks = buildAudioChunks({
    durationSec: 300,
    estimatedWavBytes: 9.6 * 1024 * 1024,
    maxChunkBytes: 6 * 1024 * 1024,
    maxChunkDurationSec: 150,
    overlapSec: 4,
  });
  assert.equal(chunks.length, 2);

  const merged = mergeChunkTranscriptionLines(
    [
      {
        chunk: chunks[0],
        lines: [
          { text: 'Opening line', start: 2, end: 5 },
          { text: 'Chorus seam line', start: 148.5, end: 150.5 },
        ],
      },
      {
        chunk: chunks[1],
        lines: [
          // local 0.5 + startSec 148 = 148.5 (duplicate of chunk 0's overlap line)
          { text: 'Chorus seam line!', start: 0.5, end: 2.5 },
          { text: 'Final line', start: 140, end: 145 },
        ],
      },
    ],
    300
  );
  assert.equal(merged.length, 3);
  assert.equal(merged[0].text, 'Opening line');
  assert.equal(merged[1].text, 'Chorus seam line');
  assert.equal(merged[2].text, 'Final line');
  assert.ok((merged[2].start ?? 0) > 280);
});

test('alignPlainTextToAudioHints preserves real lines and generates monotonic word timings', () => {
  const aligned = alignPlainTextToAudioHints({
    text: '[Verse 1]\nFirst real line\nSecond real line\nThird real line',
    durationSec: 30,
    vocalPhrases: [
      { start: 3, end: 8 },
      { start: 10, end: 16 },
      { start: 18, end: 25 },
    ],
  });
  assert.equal(aligned.length, 3);
  assert.equal(aligned[0].text, 'First real line');
  assert.equal(aligned[0].start, 3);
  assert.equal(aligned[2].end, 25);
  assert.equal(aligned[0].words?.length, 3);
  for (let i = 1; i < aligned.length; i++) {
    assert.ok((aligned[i].start ?? 0) >= (aligned[i - 1].end ?? 0));
  }
});

test('network fetch error helpers recognize browser fetch drops and format clear messages', () => {
  assert.equal(isNetworkFetchError(new TypeError('Failed to fetch')), true);
  assert.equal(isNetworkFetchError(new Error('Load failed')), true);
  assert.equal(isNetworkFetchError(new Error('NetworkError when attempting to fetch resource.')), true);
  const abortErr = new Error('The operation was aborted.');
  abortErr.name = 'AbortError';
  assert.equal(isNetworkFetchError(abortErr), false);

  assert.equal(isRetryableHttpStatus(502), true);
  assert.equal(isRetryableHttpStatus(503), true);
  assert.equal(isRetryableHttpStatus(429), true);
  assert.equal(isRetryableHttpStatus(400), false);

  const friendly = formatFetchErrorMessage(new TypeError('Failed to fetch'));
  assert.ok(!/^\s*failed to fetch\s*$/i.test(friendly));
  assert.ok(friendly.toLowerCase().includes('connection'));
});

test('isSeamDuplicate: same line, a line cut by the chunk edge, or a near-identical hearing', () => {
  const a = { text: 'I got all I need when I got you', start: 118, end: 121 };
  assert.equal(isSeamDuplicate(a, { text: 'i got all i need when i got you!', start: 118.4, end: 121 }), true);
  assert.equal(isSeamDuplicate(a, { text: 'when I got you', start: 119.6, end: 121 }), true);
  assert.equal(isSeamDuplicate(a, { text: 'I got all I need when I got ya', start: 118.2, end: 121 }), true);
  assert.equal(isSeamDuplicate(a, { text: 'A different line entirely now', start: 118.2, end: 121 }), false);
  assert.equal(isSeamDuplicate(a, { text: 'I got all I need when I got you', start: 140, end: 143 }), false);
});

test('mergeChunkTranscriptionLines: keeps the complete copy of a line cut by a chunk edge', () => {
  const chunks = buildAudioChunks({
    durationSec: 300,
    estimatedWavBytes: 9.6 * 1024 * 1024,
    maxChunkBytes: 6 * 1024 * 1024,
    maxChunkDurationSec: 150,
    overlapSec: 4,
  });
  const merged = mergeChunkTranscriptionLines(
    [
      // Chunk 0 ends at 150 s and only heard the start of the seam line.
      { chunk: chunks[0], lines: [{ text: 'Opening line', start: 2, end: 5 }, { text: 'Hold me close tonight', start: 148.6, end: 150 }] },
      // Chunk 1 (starts at 148 s) heard all of it.
      { chunk: chunks[1], lines: [{ text: 'Hold me close tonight and never let go', start: 0.6, end: 4 }, { text: 'Final line', start: 140, end: 145 }] },
    ],
    300
  );
  assert.deepEqual(merged.map((l) => l.text), ['Opening line', 'Hold me close tonight and never let go', 'Final line']);
});
