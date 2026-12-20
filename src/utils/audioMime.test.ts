import test from 'node:test';
import assert from 'node:assert/strict';
import { ensurePlayableBlob, normalizePlaybackMime } from './audioMime';

test('normalizePlaybackMime maps non-standard mp3 types to audio/mpeg', () => {
  assert.equal(normalizePlaybackMime('audio/mp3'), 'audio/mpeg');
  assert.equal(normalizePlaybackMime('audio/MP3; codecs=mp3'), 'audio/mpeg');
  assert.equal(normalizePlaybackMime('audio/x-mpeg'), 'audio/mpeg');
  assert.equal(normalizePlaybackMime('audio/mpeg'), 'audio/mpeg');
});

test('normalizePlaybackMime normalizes wav, m4a, flac, and octet-stream via extension', () => {
  assert.equal(normalizePlaybackMime('audio/x-wav'), 'audio/wav');
  assert.equal(normalizePlaybackMime('audio/wave'), 'audio/wav');
  assert.equal(normalizePlaybackMime('audio/x-m4a'), 'audio/mp4');
  assert.equal(normalizePlaybackMime('audio/x-flac'), 'audio/flac');
  assert.equal(normalizePlaybackMime('application/octet-stream', 'song.mp3'), 'audio/mpeg');
  assert.equal(normalizePlaybackMime('', 'voice.m4a'), 'audio/mp4');
  assert.equal(normalizePlaybackMime('', 'clip.wav'), 'audio/wav');
  assert.equal(normalizePlaybackMime('video/mp4', 'video.mp4', true), 'video/mp4');
});

test('ensurePlayableBlob retypes non-standard audio/mp3 blob without changing size', () => {
  const raw = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/mp3' });
  const result = ensurePlayableBlob(raw, undefined, 'track.mp3');
  assert.equal(result.mimeType, 'audio/mpeg');
  assert.equal(result.blob.type, 'audio/mpeg');
  assert.equal(result.blob.size, 4);
});

test('ensurePlayableBlob leaves already valid blobs untouched', () => {
  const raw = new Blob([new Uint8Array([10, 20])], { type: 'audio/wav' });
  const result = ensurePlayableBlob(raw, 'audio/wav', 'track.wav');
  assert.equal(result.blob, raw);
  assert.equal(result.mimeType, 'audio/wav');
});
