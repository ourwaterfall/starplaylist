/**
 * "Still it won't let me choose another song, it still plays the same audio": every load trusted
 * whatever blob sat under a project id or a shared `media:<id>` alias, and stale background writers
 * could put the old song back. These tests pin the identity rules: a blob is played for a project
 * only when its content key matches the project's own audioKey, an unkeyed project never adopts a
 * shared alias copy, and a merge never lets an older song overwrite a newer one.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { audioKey } from './audioKey';
import {
  blobMatchesAudioKey,
  decideAudioBlob,
  normalizeAudioKey,
  preferredAudioSide,
  withPreferredAudio,
  type AudioIdentityFields,
} from './audioIdentity';
import { clearSessionMedia } from './sessionMedia';
import { loadLocalMediaBlob, saveLocalMediaBlob } from './audioStore';

function song(byte: number, size = 2048): Blob {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (byte + i * 7) & 0xff;
  return new Blob([bytes], { type: 'audio/mpeg' });
}

test('normalizeAudioKey accepts only size-hex keys and lowercases them', () => {
  assert.equal(normalizeAudioKey('12345-ABCDEF0123'), '12345-abcdef0123');
  assert.equal(normalizeAudioKey(' 7-deadbeef '), '7-deadbeef');
  assert.equal(normalizeAudioKey(''), null);
  assert.equal(normalizeAudioKey('0-deadbeef'), null);
  assert.equal(normalizeAudioKey('123-xyz'), null);
  assert.equal(normalizeAudioKey('123-short'), null);
  assert.equal(normalizeAudioKey(undefined), null);
  assert.equal(normalizeAudioKey(null), null);
});

test('a blob whose key differs from the project key is never accepted from any source', async () => {
  const songA = song(1);
  const songB = song(2);
  const keyA = await audioKey(songA);
  const keyB = await audioKey(songB);
  assert.notEqual(keyA, keyB);
  for (const source of ['project', 'alias', 'server'] as const) {
    const decision = decideAudioBlob({ projectKey: keyA, blobKey: keyB, source });
    assert.equal(decision.accept, false, `source ${source} must reject another song`);
    assert.equal(decision.reason, 'mismatch');
  }
  // Only a file the user just picked (the new song itself) is accepted regardless of the old key.
  assert.deepEqual(decideAudioBlob({ projectKey: keyA, blobKey: keyB, source: 'fresh' }), {
    accept: true,
    adoptKey: true,
  });
  assert.equal(await blobMatchesAudioKey(songA, keyA), true);
  assert.equal(await blobMatchesAudioKey(songB, keyA), false);
});

test('matching key is accepted without changing identity; fresh picks always win', () => {
  assert.deepEqual(decideAudioBlob({ projectKey: '10-aaaaaaaa', blobKey: '10-aaaaaaaa', source: 'project' }), {
    accept: true,
    adoptKey: false,
  });
  assert.deepEqual(decideAudioBlob({ projectKey: '10-aaaaaaaa', blobKey: '10-aaaaaaaa', source: 'alias' }), {
    accept: true,
    adoptKey: false,
  });
  assert.deepEqual(decideAudioBlob({ projectKey: '10-aaaaaaaa', blobKey: '20-bbbbbbbb', source: 'fresh' }), {
    accept: true,
    adoptKey: true,
  });
  // A blob with no computable key is never trusted.
  assert.equal(decideAudioBlob({ projectKey: undefined, blobKey: '', source: 'fresh' }).accept, false);
});

test('a legacy project with no key adopts its own record or the server copy, never a shared alias', () => {
  assert.deepEqual(decideAudioBlob({ projectKey: undefined, blobKey: '10-aaaaaaaa', source: 'project' }), {
    accept: true,
    adoptKey: true,
  });
  assert.deepEqual(decideAudioBlob({ projectKey: undefined, blobKey: '10-aaaaaaaa', source: 'server' }), {
    accept: true,
    adoptKey: true,
  });
  const alias = decideAudioBlob({ projectKey: undefined, blobKey: '10-aaaaaaaa', source: 'alias' });
  assert.equal(alias.accept, false);
  assert.equal(alias.reason, 'unverified');
});

test('shared alias left by another project holding the old song is rejected for the new song', async () => {
  clearSessionMedia();
  const oldSong = song(3);
  const newSong = song(4);
  const oldKey = await audioKey(oldSong);
  const newKey = await audioKey(newSong);
  // Project A saved the old song; its media id alias stays behind in the shared store.
  await saveLocalMediaBlob('proj_a', oldSong, 'audio/mpeg', 'med_shared_1');
  // Project B is now set to the new song but has no local copy; it must not pick up A's alias.
  const loaded = await loadLocalMediaBlob('proj_b', 'med_shared_1');
  assert.ok(loaded?.blob);
  assert.equal(loaded?.fromMediaAlias, true);
  const decision = decideAudioBlob({ projectKey: newKey, blobKey: await audioKey(loaded!.blob), source: 'alias' });
  assert.equal(decision.accept, false);
  assert.equal(decision.reason, 'mismatch');
  // Even an unkeyed (legacy) project B refuses the alias instead of adopting A's song.
  assert.equal(decideAudioBlob({ projectKey: undefined, blobKey: oldKey, source: 'alias' }).accept, false);
  // The same blob under B's own project key with B's key is fine.
  await saveLocalMediaBlob('proj_b', newSong, 'audio/mpeg', 'med_new_2');
  const own = await loadLocalMediaBlob('proj_b', 'med_new_2');
  assert.equal(own?.fromMediaAlias, false);
  assert.equal(decideAudioBlob({ projectKey: newKey, blobKey: await audioKey(own!.blob), source: 'project' }).accept, true);
});

test('server copy under a stale media id with another song is rejected by content key', () => {
  const decision = decideAudioBlob({ projectKey: '100-aaaaaaaa', blobKey: '99-bbbbbbbb', source: 'server' });
  assert.equal(decision.accept, false);
  assert.equal(decision.reason, 'mismatch');
});

test('a merge never lets a stale remote song overwrite a newer local re-attach', () => {
  const local: AudioIdentityFields = { audioKey: '10-aaaaaaaa', mediaId: 'med_new', updatedAt: 200, hasLocalAudio: true };
  const remote: AudioIdentityFields = { audioKey: '10-bbbbbbbb', mediaId: 'med_old', updatedAt: 100, hasLocalAudio: false };
  assert.equal(preferredAudioSide(local, remote), 'local');
  const merged = withPreferredAudio({ audioKey: '10-bbbbbbbb', mediaId: 'med_old', updatedAt: 100 }, local, remote);
  assert.equal(merged.audioKey, '10-aaaaaaaa');
  assert.equal(merged.mediaId, 'med_new');
  assert.equal(merged.hasLocalAudio, true);

  // Reverse: newer cloud side (re-attached on another device) wins over older local.
  const mergedRemote = withPreferredAudio(
    { audioKey: '10-aaaaaaaa', mediaId: 'med_new', updatedAt: 100 },
    { ...local, updatedAt: 100 },
    { ...remote, updatedAt: 300 }
  );
  assert.equal(mergedRemote.audioKey, '10-bbbbbbbb');
  assert.equal(mergedRemote.mediaId, 'med_old');
});

test('a keyed song always beats an unkeyed legacy record, even an older one', () => {
  const keyed: AudioIdentityFields = { audioKey: '10-aaaaaaaa', mediaId: 'med_a', updatedAt: 50 };
  const legacy: AudioIdentityFields = { mediaId: 'med_old', updatedAt: 999 };
  assert.equal(preferredAudioSide(keyed, legacy), 'local');
  assert.equal(preferredAudioSide(legacy, keyed), 'remote');
  const merged: AudioIdentityFields = withPreferredAudio({ mediaId: 'med_old', updatedAt: 999 }, keyed, legacy);
  assert.equal(merged.audioKey, '10-aaaaaaaa');
  assert.equal(merged.mediaId, 'med_a');
});

test('same song on both sides keeps the newer record, and a side without media id never wins a tie', () => {
  const key = '10-aaaaaaaa';
  assert.equal(preferredAudioSide({ audioKey: key, updatedAt: 10 }, { audioKey: key, updatedAt: 20 }), 'remote');
  assert.equal(preferredAudioSide({ audioKey: key, updatedAt: 20 }, { audioKey: key, updatedAt: 10 }), 'local');
  assert.equal(preferredAudioSide({ audioKey: key, updatedAt: 10 }, { audioKey: key, updatedAt: 10, mediaId: 'med_x' }), 'remote');
  assert.equal(preferredAudioSide({ audioKey: key, updatedAt: 10, mediaId: 'med_y' }, { audioKey: key, updatedAt: 10 }), 'local');
});

test('withPreferredAudio drops the losing side audioKey and mediaId when the winner has none', () => {
  const local: AudioIdentityFields = { audioKey: '10-aaaaaaaa', mediaId: 'med_new', updatedAt: 200 };
  const remote: AudioIdentityFields = { audioKey: undefined, mediaId: undefined, updatedAt: 100 };
  const merged = withPreferredAudio({ audioKey: '10-aaaaaaaa', mediaId: 'med_new', updatedAt: 200 }, local, remote);
  assert.equal(merged.audioKey, '10-aaaaaaaa');
  assert.equal(merged.mediaId, 'med_new');

  const winnerNoMedia: AudioIdentityFields = { audioKey: '10-cccccccc', mediaId: undefined, updatedAt: 300 };
  const loser: AudioIdentityFields = { audioKey: '10-aaaaaaaa', mediaId: 'med_new', updatedAt: 200 };
  const out = withPreferredAudio({ audioKey: '10-aaaaaaaa', mediaId: 'med_new', updatedAt: 200 }, loser, winnerNoMedia);
  assert.equal(out.audioKey, '10-cccccccc');
  assert.equal(out.mediaId, undefined);
  assert.equal('mediaId' in out, false);
});
