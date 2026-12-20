import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVideoSampleTimestamps,
  formatVideoReferenceLyrics,
  normalizeDetectedVideoLyrics,
  parseSafeFrameDataUrl,
  resolveReferenceLyrics,
  shouldUseVideoLyricsAsReference,
} from './videoLyricsDetect.ts';

test('buildVideoSampleTimestamps spaces frames cleanly inside video bounds', () => {
  const short = buildVideoSampleTimestamps(2, 24);
  assert.equal(short.length, 3);
  assert.ok(short.every((t) => t > 0 && t < 2));

  const clip = buildVideoSampleTimestamps(30, 24);
  assert.ok(clip.length >= 10 && clip.length <= 24);
  assert.ok(clip[0] > 0 && clip[clip.length - 1] < 30);
  for (let i = 1; i < clip.length; i++) {
    assert.ok(clip[i] > clip[i - 1]);
  }

  const long = buildVideoSampleTimestamps(240, 24);
  assert.equal(long.length, 24);
  assert.ok(long[long.length - 1] < 240);
});

test('normalizeDetectedVideoLyrics strips watermarks/junk, merges consecutive duplicates, and keeps typed expansion', () => {
  const lines = normalizeDetectedVideoLyrics(
    [
      { text: '@creator_handle', approxTimeSec: 1 },
      { text: '♪ Hold me close ♪', approxTimeSec: 2 },
      { text: 'Hold me close', approxTimeSec: 4.5 },
      { text: 'Subscribe', approxTimeSec: 5 },
      { text: '0:12 / 3:00', approxTimeSec: 6 },
      { text: 'under the', approxTimeSec: 10 },
      { text: 'under the neon lights', approxTimeSec: 11.5 },
      { text: 'Hold me close', approxTimeSec: 25 }, // repeated chorus later must stay
    ],
    60
  );

  assert.deepEqual(
    lines.map((l) => l.text),
    ['Hold me close', 'under the neon lights', 'Hold me close']
  );
  assert.equal(formatVideoReferenceLyrics(lines), 'Hold me close\nunder the neon lights\nHold me close');
});

test('shouldUseVideoLyricsAsReference rejects low confidence and single short title cards', () => {
  assert.equal(
    shouldUseVideoLyricsAsReference({
      hasOnScreenLyrics: false,
      confidence: 0.9,
      lines: [{ text: 'Some text', approxTimeSec: 1 }, { text: 'More text', approxTimeSec: 3 }],
    }),
    false
  );
  assert.equal(
    shouldUseVideoLyricsAsReference({
      hasOnScreenLyrics: true,
      confidence: 0.25,
      lines: [{ text: 'First line', approxTimeSec: 1 }, { text: 'Second line', approxTimeSec: 3 }],
    }),
    false
  );
  assert.equal(
    shouldUseVideoLyricsAsReference({
      hasOnScreenLyrics: true,
      confidence: 0.9,
      lines: [{ text: 'Song Title', approxTimeSec: 1 }],
    }),
    false
  );
  assert.equal(
    shouldUseVideoLyricsAsReference({
      hasOnScreenLyrics: true,
      confidence: 0.85,
      lines: [
        { text: 'We are running out of time', approxTimeSec: 2 },
        { text: 'Leave the shadows far behind', approxTimeSec: 5 },
      ],
    }),
    true
  );
});

test('resolveReferenceLyrics always prioritizes user-pasted lyrics over video OCR', () => {
  const detection = {
    hasOnScreenLyrics: true,
    confidence: 0.92,
    detectedTitle: 'Neon Lights',
    detectedArtist: 'Luna',
    reason: 'Found scrolling captions',
    lines: [
      { text: 'First line from video', approxTimeSec: 2 },
      { text: 'Second line from video', approxTimeSec: 5 },
    ],
    referenceText: 'First line from video\nSecond line from video',
  };

  assert.deepEqual(resolveReferenceLyrics({ userExistingLyrics: 'My pasted lyrics', videoDetection: detection }), {
    lyrics: 'My pasted lyrics',
    source: 'user',
  });
  assert.deepEqual(resolveReferenceLyrics({ userExistingLyrics: '', videoDetection: detection }), {
    lyrics: 'First line from video\nSecond line from video',
    source: 'video',
  });
  assert.deepEqual(
    resolveReferenceLyrics({
      userExistingLyrics: '',
      videoDetection: { ...detection, hasOnScreenLyrics: false, lines: [], referenceText: '' },
    }),
    { lyrics: '', source: 'none' }
  );
});

test('parseSafeFrameDataUrl accepts compact JPEG/WebP data URLs and rejects invalid payloads', () => {
  const validPayload = 'A'.repeat(160);
  const parsed = parseSafeFrameDataUrl(`data:image/jpeg;base64,${validPayload}`);
  assert.ok(parsed);
  assert.equal(parsed.mimeType, 'image/jpeg');
  assert.equal(parsed.data.length, 160);

  assert.equal(parseSafeFrameDataUrl('https://example.com/frame.jpg'), null);
  assert.equal(parseSafeFrameDataUrl(`data:image/svg+xml;base64,${validPayload}`), null);
  assert.equal(parseSafeFrameDataUrl('data:image/jpeg;base64,short'), null);
});
