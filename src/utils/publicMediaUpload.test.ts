/**
 * "Some audios are getting stuck as another audio over and over no matter what audio I pick":
 * a project's existing media id was reused as soon as the server had *a* file under that id, so a
 * replaced song was never uploaded and every load that fell back to the server played the old one.
 * These tests pin down the rule: an existing media id is reused only when the server holds exactly
 * the bytes being saved, and replacing a project's audio never overwrites the shared media cache.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { audioKey } from './audioKey';
import {
  compareMediaContentKey,
  normalizeMediaContentKey,
  uploadPublicMediaWithContentCheck,
  type PublicMediaTransport,
} from './publicMediaUpload';
import { clearSessionMedia } from './sessionMedia';
import { loadLocalMediaBlob, saveLocalMediaBlob } from './audioStore';

/** The server's own key calculation (server.ts publicMediaContentKeyOfBuffer). */
function serverContentKey(buf: Buffer): string {
  const cut = 512 * 1024;
  const hash = crypto.createHash('sha256');
  if (buf.length <= cut * 2) hash.update(buf);
  else {
    hash.update(buf.subarray(0, cut));
    hash.update(buf.subarray(buf.length - cut));
  }
  return `${buf.length}-${hash.digest('hex')}`;
}

/** A stand-in for POST/HEAD /api/public-media: stores bytes under fresh ids, reports their key. */
function fakeServer() {
  const files = new Map<string, { buf: Buffer; contentKey: string | null }>();
  let seq = 0;
  let uploads = 0;
  const transport: PublicMediaTransport = {
    async probe(mediaId) {
      const file = files.get(mediaId);
      if (!file) return { ok: false, contentKey: null };
      return { ok: true, contentKey: file.contentKey };
    },
    async upload({ blob }) {
      uploads += 1;
      const buf = Buffer.from(await blob.arrayBuffer());
      const mediaId = `med_test_${++seq}`;
      files.set(mediaId, { buf, contentKey: serverContentKey(buf) });
      return { mediaId, mimeType: 'audio/mpeg', sizeBytes: buf.length };
    },
  };
  return { files, transport, uploads: () => uploads };
}

function song(text: string, type = 'audio/mpeg'): Blob {
  return new Blob([text], { type });
}

test('re-attaching a different song uploads it fresh instead of reusing the old media id', async () => {
  const server = fakeServer();
  const first = await uploadPublicMediaWithContentCheck(server.transport, song('song A'), 'a.mp3', 'audio/mpeg');
  assert.equal(first.mediaId, 'med_test_1');
  assert.equal(server.files.get(first.mediaId)?.buf.toString(), 'song A');

  // Brody picks a different audio for the same project: the old media id is offered as preferred.
  const second = await uploadPublicMediaWithContentCheck(
    server.transport,
    song('song B'),
    'b.mp3',
    'audio/mpeg',
    first.mediaId
  );
  assert.notEqual(second.mediaId, first.mediaId, 'a replaced song must get its own media id');
  assert.equal(server.uploads(), 2);
  assert.equal(server.files.get(second.mediaId)?.buf.toString(), 'song B');
  assert.equal(server.files.get(first.mediaId)?.buf.toString(), 'song A', 'the old file keeps the old song');
  assert.equal(second.sizeBytes, 'song B'.length, 'the reported size is the new song, not the old one');
});

test('saving the same song again reuses its media id without uploading', async () => {
  const server = fakeServer();
  const first = await uploadPublicMediaWithContentCheck(server.transport, song('song A'), 'a.mp3', 'audio/mpeg');
  const again = await uploadPublicMediaWithContentCheck(
    server.transport,
    song('song A'),
    'a.mp3',
    'audio/mpeg',
    first.mediaId
  );
  assert.equal(again.mediaId, first.mediaId);
  assert.equal(server.uploads(), 1);
});

test('a file stored before content keys existed is never assumed to be the right song', async () => {
  const server = fakeServer();
  server.files.set('med_legacy', { buf: Buffer.from('old song'), contentKey: null });
  const uploaded = await uploadPublicMediaWithContentCheck(
    server.transport,
    song('new song'),
    'new.mp3',
    'audio/mpeg',
    'med_legacy'
  );
  assert.notEqual(uploaded.mediaId, 'med_legacy');
  assert.equal(server.uploads(), 1);
});

test('when the server cannot be asked (offline), the picked file is still uploaded', async () => {
  const server = fakeServer();
  server.transport.probe = async () => {
    throw new Error('Failed to fetch');
  };
  const uploaded = await uploadPublicMediaWithContentCheck(
    server.transport,
    song('song A'),
    'a.mp3',
    'audio/mpeg',
    'med_unknown'
  );
  assert.equal(uploaded.mediaId, 'med_test_1');
  assert.equal(server.uploads(), 1);
});

test('an empty file is refused before anything is uploaded', async () => {
  const server = fakeServer();
  await assert.rejects(
    uploadPublicMediaWithContentCheck(server.transport, new Blob([]), 'a.mp3', 'audio/mpeg', 'med_1'),
    /empty/i
  );
  assert.equal(server.uploads(), 0);
});

test('content key comparison is tri-state, so a missing key never reads as a match', () => {
  assert.equal(compareMediaContentKey('100-abc', '100-abc'), 'match');
  assert.equal(compareMediaContentKey('100-abc', '100-def'), 'mismatch');
  assert.equal(compareMediaContentKey(null, '100-abc'), 'unknown');
  assert.equal(compareMediaContentKey('', '100-abc'), 'unknown');
  assert.equal(normalizeMediaContentKey(' bad key! '), null);
  assert.equal(normalizeMediaContentKey('12345-abcdef'), '12345-abcdef');
});

test('the client key matches the key the server computes for the stored bytes', async () => {
  const small = Buffer.from('a short song');
  assert.equal(await audioKey(new Blob([small])), serverContentKey(small));

  // Bigger than 2 x 512 KB: only the first and last 512 KB are hashed, on both sides.
  const big = Buffer.alloc(2 * 1024 * 1024 + 17);
  for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 0xff;
  assert.equal(await audioKey(new Blob([big])), serverContentKey(big));
});

test('replacing a project audio never overwrites the shared cache for the old media id', async () => {
  clearSessionMedia();
  const oldSong = song('song A');
  const newSong = song('song B');
  // Project saved with its media id: stored for the project and under the shared media:<id> cache.
  await saveLocalMediaBlob('proj_1', oldSong, 'audio/mpeg', 'med_old');
  // Re-attach: the new file is saved for this project only (no media id yet).
  await saveLocalMediaBlob('proj_1', newSong, 'audio/mpeg');

  assert.equal(await (await loadLocalMediaBlob('proj_1', 'med_old'))?.blob.text(), 'song B', 'project plays what was picked');
  assert.equal(
    await (await loadLocalMediaBlob('other_proj', 'med_old'))?.blob.text(),
    'song A',
    'another project reading the old media id still gets the old song'
  );
  // A copy found only under the shared media:<id> cache (even the in-memory one kept for this
  // visit) is flagged as an alias, so the caller checks it against the server before trusting it;
  // the project's own copy is not.
  assert.equal((await loadLocalMediaBlob('proj_1', 'med_old'))?.fromMediaAlias, false, 'project’s own copy is not an alias');
  assert.equal((await loadLocalMediaBlob('other_proj', 'med_old'))?.fromMediaAlias, true, 'shared cache copy is an alias');
  assert.equal(await (await loadLocalMediaBlob('other_proj', 'med_old'))?.blob.text(), 'song A');
  clearSessionMedia();
});
