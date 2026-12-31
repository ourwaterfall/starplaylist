import test from 'node:test';
import assert from 'node:assert/strict';
import { decideAliasCopy, resolveStoredMedia } from './mediaLookup';
import { loadLocalMediaBlob, saveLocalMediaBlob } from './audioStore';
import { clearSessionMedia, rememberSessionMedia, sessionAliasMedia, sessionProjectMedia } from './sessionMedia';
import { recoverSongBlob } from './exportQueue/jobInputs';

const song = (name: string, size = 64) => new Blob([new Uint8Array(size).fill(name.charCodeAt(0))], { type: 'audio/mpeg' });
const none = () => null;

test('stored media: the project\'s own IndexedDB copy beats a shared media id copy kept this visit (2026-12-31 stuck audio)', async () => {
  const own = song('C');
  const shared = song('B');
  const hit = await resolveStoredMedia({
    sessionProject: none,
    storedProject: async () => ({ blob: own, mimeType: 'audio/mpeg' }),
    sessionAlias: () => ({ blob: shared }),
    storedAlias: async () => ({ blob: shared }),
  });
  assert.equal(hit?.blob, own);
  assert.equal(hit?.fromMediaAlias, false);
});

test('stored media: order is session project, stored project, session alias, stored alias; later sources are not read', async () => {
  const reads: string[] = [];
  const src = (name: string, blob: Blob | null) => () => {
    reads.push(name);
    return blob ? { blob } : null;
  };
  const a = song('A');
  let hit = await resolveStoredMedia({
    sessionProject: src('sp', a),
    storedProject: src('st', song('X')),
    sessionAlias: src('sa', song('Y')),
    storedAlias: src('sta', song('Z')),
  });
  assert.equal(hit?.blob, a);
  assert.deepEqual(reads, ['sp']);

  reads.length = 0;
  const alias = song('B');
  hit = await resolveStoredMedia({
    sessionProject: src('sp', null),
    storedProject: src('st', new Blob([])),
    sessionAlias: src('sa', alias),
    storedAlias: src('sta', song('Z')),
  });
  assert.equal(hit?.blob, alias);
  assert.equal(hit?.fromMediaAlias, true, 'a shared copy is flagged so the caller checks it against the server');
  assert.deepEqual(reads, ['sp', 'st', 'sa']);

  hit = await resolveStoredMedia({
    sessionProject: none,
    storedProject: () => {
      throw new Error('IndexedDB refused');
    },
    sessionAlias: none,
    storedAlias: none,
  });
  assert.equal(hit, null, 'a refused store and no copies: nothing (the caller downloads)');
});

test('loadLocalMediaBlob: two videos sharing a media id each play their own song (no IndexedDB, this visit only)', async () => {
  clearSessionMedia();
  const songB = song('B');
  const songC = song('C', 80);
  // B was downloaded from the server under mB; its duplicate B2 (same media id) got its own file
  await saveLocalMediaBlob('pB', songB, 'audio/mpeg', 'mB');
  await saveLocalMediaBlob('pB2', songC, 'audio/mpeg');
  const b2 = await loadLocalMediaBlob('pB2', 'mB');
  assert.equal(b2?.blob.size, songC.size, 'B2 plays its own song, not the one cached under the shared id');
  assert.equal(b2?.fromMediaAlias, false);
  const b = await loadLocalMediaBlob('pB', 'mB');
  assert.equal(b?.blob.size, songB.size);
  // a third video with only the media id falls back to the shared copy, flagged for checking
  const other = await loadLocalMediaBlob('pOther', 'mB');
  assert.equal(other?.blob.size, songB.size);
  assert.equal(other?.fromMediaAlias, true);
  assert.equal(sessionProjectMedia('pOther'), null);
  assert.equal(sessionAliasMedia('mB')?.size, songB.size);
  clearSessionMedia();
});

test('export recovery: a project\'s own song is found before the shared media id copy', async () => {
  clearSessionMedia();
  const own = song('C', 90);
  const shared = song('B', 70);
  rememberSessionMedia('pB2', own);
  rememberSessionMedia('pB', shared, 'mB');
  const found = await recoverSongBlob({ id: 'pB2', mediaId: 'mB' }, 'no-such-key', {
    local: async () => null,
    cloud: async () => null,
    fingerprint: async () => 'x',
  });
  assert.equal(found, own);
  clearSessionMedia();
});

test('alias copy: only a server file with different bytes makes the video download its song', async () => {
  assert.deepEqual(await decideAliasCopy(async () => 'mismatch', 500), { decision: 'download', verdict: 'mismatch' });
  assert.deepEqual(await decideAliasCopy(async () => 'match', 500), { decision: 'attach', verdict: 'match' });
  assert.deepEqual(await decideAliasCopy(async () => 'unknown', 500), { decision: 'attach', verdict: 'unknown' });
  assert.deepEqual(await decideAliasCopy(async () => Promise.reject(new Error('offline')), 500), { decision: 'attach', verdict: 'unknown' });
});

test('alias copy: a slow check never holds Play up past the timeout', async () => {
  const t0 = Date.now();
  const r = await decideAliasCopy(() => new Promise((resolve) => setTimeout(() => resolve('mismatch'), 400)), 40);
  assert.deepEqual(r, { decision: 'attach', verdict: 'timeout' });
  assert.ok(Date.now() - t0 < 300, 'answered at the timeout, not when the check finished');
});
