import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyMediaFile,
  describeDecodeFailure,
  GALLERY_AUDIO_VIDEO_ACCEPT,
  GALLERY_BACKDROP_ACCEPT,
  GALLERY_IMAGE_ACCEPT,
  GALLERY_PHOTO_VIDEO_ACCEPT,
  GALLERY_VIDEO_ACCEPT,
  geminiAudioMime,
  isMimeOnlyAccept,
  MAX_MEDIA_FILE_BYTES,
  MEDIA_FILE_ACCEPT,
  serverAudioMime,
} from './uploadMedia';
import { shouldUseOriginalFileForUpload } from './transcriptionPlan';

const MB = 1024 * 1024;

test('file input accepts every song format Android pickers report oddly', () => {
  for (const ext of ['.m4a', '.opus', '.amr', '.3gp', '.aac', '.flac', '.mp4', '.mov', '.webm', '.ogg', '.wav', '.mp3']) {
    assert.ok(MEDIA_FILE_ACCEPT.split(',').includes(ext), ext);
  }
  assert.ok(MEDIA_FILE_ACCEPT.startsWith('audio/*,video/*'));
});

test('gallery pickers use plain MIME families (no extension lists, no capture) so Android shows Gallery / Photos', () => {
  assert.equal(GALLERY_IMAGE_ACCEPT, 'image/*');
  assert.equal(GALLERY_VIDEO_ACCEPT, 'video/*');
  assert.equal(GALLERY_PHOTO_VIDEO_ACCEPT, 'image/*,video/*');
  assert.equal(GALLERY_BACKDROP_ACCEPT, 'video/*,image/gif,image/webp,image/apng');
  assert.equal(GALLERY_AUDIO_VIDEO_ACCEPT, 'audio/*,video/*');
  for (const a of [GALLERY_IMAGE_ACCEPT, GALLERY_VIDEO_ACCEPT, GALLERY_PHOTO_VIDEO_ACCEPT, GALLERY_BACKDROP_ACCEPT, GALLERY_AUDIO_VIDEO_ACCEPT]) {
    assert.ok(isMimeOnlyAccept(a), a);
    assert.doesNotMatch(a, /(^|,)\s*\./, `${a} must not list extensions`);
    assert.doesNotMatch(a, /capture/i, a);
  }
  // the extension-heavy list stays only for the explicit "Browse all file types" fallback
  assert.equal(isMimeOnlyAccept(MEDIA_FILE_ACCEPT), false);
  assert.equal(isMimeOnlyAccept('image/jpeg,image/png,image/webp'), true, 'single MIME subtypes are MIME-only');
  assert.equal(isMimeOnlyAccept(''), false);
  // gallery-returned types still pass the import check
  assert.deepEqual(classifyMediaFile({ name: '1000000033.mp4', type: 'video/mp4', size: 9 * MB }), { ok: true, kind: 'video' });
  assert.deepEqual(classifyMediaFile({ name: '1000000034.m4a', type: 'audio/mp4', size: MB }), { ok: true, kind: 'audio' });
});

test('classify: empty / odd MIME types fall back to the extension (Android)', () => {
  assert.deepEqual(classifyMediaFile({ name: 'voice.m4a', type: '', size: 2 * MB }), { ok: true, kind: 'audio' });
  assert.deepEqual(classifyMediaFile({ name: 'song.opus', type: 'application/octet-stream', size: MB }), { ok: true, kind: 'audio' });
  assert.deepEqual(classifyMediaFile({ name: 'clip.mp4', type: '', size: 9 * MB }), { ok: true, kind: 'video' });
  assert.deepEqual(classifyMediaFile({ name: 'SnapTik.mp4', type: 'video/mp4', size: 9 * MB }), { ok: true, kind: 'video' });
  assert.deepEqual(classifyMediaFile({ name: 'track.m4a', type: 'audio/x-m4a', size: MB }), { ok: true, kind: 'audio' });
  assert.deepEqual(classifyMediaFile({ name: 'track.mp3', type: 'audio/mp3', size: MB }), { ok: true, kind: 'audio' });
  assert.deepEqual(classifyMediaFile({ name: 'rec.3gp', type: 'audio/3gpp', size: MB }), { ok: true, kind: 'audio' });
  // no extension, no type: let the decoder decide
  assert.deepEqual(classifyMediaFile({ name: 'document', type: '', size: MB }), { ok: true, kind: 'audio' });
});

test('classify: clear errors for empty, huge, and non-media files', () => {
  const empty = classifyMediaFile({ name: 'song.mp3', type: 'audio/mpeg', size: 0 });
  assert.equal(empty.ok, false);
  assert.match(empty.error || '', /empty/);
  const huge = classifyMediaFile({ name: 'film.mp4', type: 'video/mp4', size: MAX_MEDIA_FILE_BYTES + 1 });
  assert.equal(huge.ok, false);
  assert.match(huge.error || '', /MB/);
  const pic = classifyMediaFile({ name: 'cover.jpg', type: 'image/jpeg', size: MB });
  assert.equal(pic.ok, false);
  assert.match(pic.error || '', /not a song/);
});

test('Gemini MIME: only formats Gemini reads go as the original bytes; an empty-typed .m4a is never "MP3"', () => {
  assert.equal(geminiAudioMime('audio/mpeg', 'a.mp3'), 'audio/mp3');
  assert.equal(geminiAudioMime('audio/mp3', 'a.mp3'), 'audio/mp3');
  assert.equal(geminiAudioMime('', 'a.mp3'), 'audio/mp3');
  assert.equal(geminiAudioMime('audio/x-wav', 'a.wav'), 'audio/wav');
  assert.equal(geminiAudioMime('audio/ogg', 'a.ogg'), 'audio/ogg');
  assert.equal(geminiAudioMime('audio/flac', 'a.flac'), 'audio/flac');
  assert.equal(geminiAudioMime('audio/aac', 'a.aac'), 'audio/aac');
  assert.equal(geminiAudioMime('', 'voice.m4a'), null);
  assert.equal(geminiAudioMime('audio/mp4', 'voice.m4a'), null);
  assert.equal(geminiAudioMime('audio/x-m4a', 'voice.m4a'), null);
  assert.equal(geminiAudioMime('audio/mpeg', 'voice.m4a'), null, 'a mislabelled .m4a is not sent as MP3');
  assert.equal(geminiAudioMime('audio/aac', 'voice.m4a'), null);
  assert.equal(geminiAudioMime('audio/ogg; codecs=opus', 'x.ogg'), null);
  assert.equal(geminiAudioMime('', 'x.opus'), null);
  assert.equal(geminiAudioMime('video/mp4', 'clip.mp4'), null);
  assert.equal(geminiAudioMime('audio/webm', 'rec.webm'), null);
  assert.equal(geminiAudioMime('application/octet-stream', 'song.flac'), 'audio/flac');
});

test('server MIME: decoded WAV keeps wav even with the original name; m4a is labelled mp4, never mp3', () => {
  assert.equal(serverAudioMime('audio/wav', 'song.m4a'), 'audio/wav');
  assert.equal(serverAudioMime('', 'song.m4a'), 'audio/mp4');
  assert.equal(serverAudioMime('audio/x-m4a', 'song.m4a'), 'audio/mp4');
  assert.equal(serverAudioMime('audio/mpeg', 'song.mp3'), 'audio/mp3');
  assert.equal(serverAudioMime('', 'song.mp3'), 'audio/mp3');
  assert.equal(serverAudioMime('', 'track.wav'), 'audio/wav');
  assert.equal(serverAudioMime('', ''), 'audio/wav');
  assert.equal(serverAudioMime('audio/webm', 'rec.webm'), 'audio/webm');
});

test('original-file upload: only MP3 / AAC / OGG Vorbis go as-is; m4a, opus and empty-typed files go as WAV', () => {
  // a part up to 55 s (the chunk length) can go as the original file; longer songs go in WAV parts
  const base = { fileSizeBytes: 3 * MB, extractedWavBytes: 12 * MB, durationSec: 50 };
  assert.equal(shouldUseOriginalFileForUpload({ ...base, fileName: 'song.mp3', fileType: 'audio/mpeg' }), true);
  assert.equal(shouldUseOriginalFileForUpload({ ...base, fileName: 'song.mp3', fileType: '' }), true);
  assert.equal(shouldUseOriginalFileForUpload({ ...base, fileName: 'voice.m4a', fileType: '' }), false);
  assert.equal(shouldUseOriginalFileForUpload({ ...base, fileName: 'voice.m4a', fileType: 'audio/mp4' }), false);
  assert.equal(shouldUseOriginalFileForUpload({ ...base, fileName: 'rec.opus', fileType: 'audio/ogg' }), false);
  assert.equal(shouldUseOriginalFileForUpload({ ...base, fileName: 'rec.webm', fileType: 'audio/webm' }), false);
  assert.equal(shouldUseOriginalFileForUpload({ ...base, fileName: 'song.ogg', fileType: 'audio/ogg' }), true);
});

test('decode failure messages say what to do', () => {
  assert.match(describeDecodeFailure(new Error('EncodingError: Unable to decode audio data'), { name: 'rec.amr' }), /AMR.*Convert/);
  assert.match(describeDecodeFailure(new RangeError('Array buffer allocation failed'), { name: 'big.mov' }), /too large/);
  assert.match(describeDecodeFailure(Object.assign(new Error('x'), { name: 'NotReadableError' }), { name: 'drive.mp3' }), /download it to the phone/);
  assert.match(describeDecodeFailure(new Error('This file has no audio track.'), { name: 'silent.mp4' }), /no audio track/);
  assert.match(describeDecodeFailure(new Error('EncodingError'), { name: 'odd.xyz' }), /MP3, M4A or WAV/);
});
