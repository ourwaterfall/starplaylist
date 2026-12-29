/**
 * "The song file for this export is missing" (AI Studio preview, Dec 27 2026): a queued export's
 * song must stay reachable until its exports finish, whatever the browser's storage does, and Retry
 * must find the song again.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricProject } from '../types/studio';
import type { JobResultMeta } from './exportQueue/queueModel';
import { ExportQueueManager, type EnqueueItem, type JobExecutor } from './exportQueue/queueManager';
import { blobFingerprint, classifyStorageError, memoryQueueStorage, refusingQueueStorage, resilientQueueStorage, type QueueStorage } from './exportQueue/queueStore';
import { loadJobInputs, recoverSongBlob, SONG_MISSING_ERROR } from './exportQueue/jobInputs';
import { storageNoteFor } from './exportQueue/storageNote';
import { stashIdForKey } from './exportQueue/mediaStash';
import { clearSessionMedia, rememberSessionMedia, sessionMedia } from './sessionMedia';
import { loadLocalMediaBlob, saveLocalMediaBlob, deleteLocalMediaBlob } from './audioStore';
import { buildLabel } from './buildInfo';

const meta: JobResultMeta = { sizeBytes: 1, mimeType: 'video/mp4', ext: 'mp4', durationSec: 1, elapsedSec: 1, speed: 1, videoEncoder: 't', path: 'webcodecs', frameErrors: 0 };

function project(over: Partial<LyricProject> = {}): LyricProject {
  return {
    id: 'p1',
    ownerId: 'u',
    title: 'Get Low',
    artist: 'Lil Jon',
    language: 'en',
    durationSec: 10,
    sourceType: 'audio',
    aspectRatio: '16:9',
    timingOffsetMs: 0,
    lyrics: [],
    waveformPeaks: [],
    style: { animationStyle: 'kinetic-flip', fontSize: 40 } as unknown as LyricProject['style'],
    createdAt: 1,
    updatedAt: 1,
    ...over,
  } as LyricProject;
}

const item = (song: Blob, p = project()): EnqueueItem => ({
  snapshot: p,
  settings: { aspectRatio: '16:9', resolution: '1080p', fps: 60, qualityPct: 75, videoBitrateBps: 8_000_000 },
  styleLabel: 'ourplaylist v2',
  blobs: { media: song },
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A working store whose job saves can be made to hang (a busy phone / a stuck transaction). */
function stallableStore() {
  const inner = memoryQueueStorage();
  let stallJobs = false;
  const wrap: QueueStorage & { inner: typeof inner; setStall(v: boolean): void } = {
    inner,
    setStall(v) {
      stallJobs = v;
    },
    loadJobs: () => inner.loadJobs(),
    putJob: (j) => (stallJobs ? new Promise(() => undefined) : inner.putJob(j)),
    putJobs: (l) => (stallJobs ? new Promise(() => undefined) : inner.putJobs(l)),
    deleteJob: (id) => inner.deleteJob(id),
    putBlob: (k, b) => inner.putBlob(k, b),
    getBlob: (k) => inner.getBlob(k),
    hasBlob: (k) => inner.hasBlob(k),
    deleteBlob: (k) => inner.deleteBlob(k),
    listBlobKeys: () => inner.listBlobKeys(),
  };
  return wrap;
}

test('regression: one slow save no longer makes later exports of a saved song fail as "missing"', async () => {
  const primary = stallableStore();
  const kinds: string[] = [];
  const storage = resilientQueueStorage(primary, (_r, k) => kinds.push(k), { timeouts: { small: 40, big: 400, readWhileCooling: 200 }, coolOffMs: 60_000 });
  const song = new Blob(['get-low-song'], { type: 'audio/mpeg' });
  const rendered: string[] = [];
  let first = true;
  const exec: JobExecutor = async (job, ctx) => {
    const media = await ctx.getBlob(job.inputs.mediaKey!);
    if (!media) throw new Error(SONG_MISSING_ERROR);
    rendered.push(await media.text());
    if (first) {
      first = false;
      primary.setStall(true); // the "done" save of this job hangs past the limit
    }
    return { blob: new Blob(['video'], { type: 'video/mp4' }), meta };
  };
  const m = new ExportQueueManager(storage, exec);
  await m.becomeOwner();
  await m.enqueue([item(song), item(song), item(song)]);
  await m.idle();
  const st = m.getState().jobs.map((j) => [j.status, j.error]);
  assert.deepEqual(st, [['done', null], ['done', null], ['done', null]]);
  assert.deepEqual(rendered, ['get-low-song', 'get-low-song', 'get-low-song']);
  assert.ok(kinds.includes('slow'), 'the UI hears the store was slow');
});

test('after a hang, reads of files already saved still reach the store (a fresh page, nothing in memory)', async () => {
  const primary = stallableStore();
  const song = new Blob(['song-on-disk']);
  const key = await blobFingerprint(song);
  await primary.inner.putBlob(key, song);
  const storage = resilientQueueStorage(primary, undefined, { timeouts: { small: 30, big: 300, readWhileCooling: 200 } });
  primary.setStall(true);
  await storage.putJobs([{ id: 'x' } as never]); // hangs -> cooling off
  assert.equal(await (await storage.getBlob(key))?.text(), 'song-on-disk', 'not reported missing while the store cools off');
});

test('a store that is refused keeps inputs in memory and puts a backup copy on the server; a reloaded page reads it back', async () => {
  const server = new Map<string, Blob>();
  const backup = {
    put: async (k: string, b: Blob) => {
      server.set(k, b);
      return true;
    },
    get: async (k: string) => server.get(k) ?? null,
  };
  const kinds: string[] = [];
  const a = resilientQueueStorage(refusingQueueStorage(), (_r, k) => kinds.push(k), { backup });
  const song = new Blob(['naughter']);
  const key = await blobFingerprint(song);
  await a.putBlob(key, song);
  await sleep(0);
  assert.equal(await (await a.getBlob(key))?.text(), 'naughter');
  assert.ok(server.has(key), 'backed up on the server');
  assert.deepEqual(kinds, ['refused']);
  // the page reloads: memory is gone, IndexedDB still refused
  const b = resilientQueueStorage(refusingQueueStorage(), undefined, { backup });
  assert.equal(await (await b.getBlob(key))?.text(), 'naughter');
  // finished videos are never sent to the server
  await b.putBlob('out:job1', new Blob(['video']));
  assert.equal(server.has('out:job1'), false);
});

test('storage errors are told apart: refused, full, slow', () => {
  assert.equal(classifyStorageError(new DOMException('x', 'SecurityError')), 'refused');
  assert.equal(classifyStorageError(new DOMException('x', 'QuotaExceededError')), 'full');
  assert.equal(classifyStorageError(new Error('Export storage did not answer (save job).')), 'refused');
});

test('Retry finds the song again: session copy, then local copy, then cloud; same content wins', async () => {
  const right = new Blob(['the-right-song']);
  const other = new Blob(['a-newer-song']);
  const key = await blobFingerprint(right);
  const snap = { id: 'p1', mediaId: 'm1' };
  // session has a different (replaced) song, the local copy has the queued one: local wins
  assert.equal(await (await recoverSongBlob(snap, key, { session: () => other, local: async () => right, cloud: async () => null }))?.text(), 'the-right-song');
  // only the cloud has it
  assert.equal(await (await recoverSongBlob(snap, key, { session: () => null, local: async () => null, cloud: async (id) => (id === 'm1' ? right : null) }))?.text(), 'the-right-song');
  // nothing matches: the project's current song (what "remove and add again" would have queued)
  assert.equal(await (await recoverSongBlob(snap, key, { session: () => other, local: async () => null, cloud: async () => null }))?.text(), 'a-newer-song');
  // nothing at all
  assert.equal(await recoverSongBlob({ id: 'p1' }, key, { session: () => null, local: async () => null }), null);
});

test('loadJobInputs asks for the song again before failing, and the error says what to do', async () => {
  const job = { snapshot: project(), inputs: { mediaKey: 'in:1:abc', backdropVideoKey: null, photoKeys: {}, bgMediaKeys: {} } } as never;
  const signal = new AbortController().signal;
  const got = await loadJobInputs(job, async () => null, signal, async () => new Blob(['found']));
  assert.equal(await got.mediaBlob?.text(), 'found');
  await assert.rejects(loadJobInputs(job, async () => null, signal, async () => null), (e: Error) => e.message === SONG_MISSING_ERROR && /Retry/.test(e.message));
});

test('a song saved while the browser refuses storage is still there for this visit (batch songs)', async () => {
  clearSessionMedia();
  // node has no IndexedDB: like a frame where it is refused
  const blob = new Blob(['batch-song'], { type: 'video/mp4' });
  const saved = await saveLocalMediaBlob('proj_b_1', blob, 'video/mp4', 'media-1');
  assert.equal(saved, false, 'not stored on disk');
  assert.equal(await (await loadLocalMediaBlob('proj_b_1'))?.blob.text(), 'batch-song');
  assert.equal(await (await loadLocalMediaBlob('other-project', 'media-1'))?.blob.text(), 'batch-song', 'found by media id too');
  await deleteLocalMediaBlob('proj_b_1');
  assert.equal(sessionMedia('proj_b_1'), null);
  rememberSessionMedia('p', new Blob([]));
  assert.equal(sessionMedia('p'), null, 'empty files are not kept');
  clearSessionMedia();
});

test('the queue note is accurate and calm, and offers its own tab only inside a frame', () => {
  assert.equal(storageNoteFor(null, true), null);
  const framed = storageNoteFor('refused', true)!;
  assert.ok(framed.offerOwnTab);
  assert.match(framed.text, /Exports still work/);
  assert.match(framed.text, /own Chrome tab/);
  assert.equal(storageNoteFor('refused', false)!.offerOwnTab, false);
  assert.match(storageNoteFor('full', true)!.text, /full/);
  assert.doesNotMatch(storageNoteFor('full', true)!.text, /private/);
  assert.match(storageNoteFor('slow', false)!.text, /keep going/);
});

test('stash ids follow the queue keys; anything else is refused', () => {
  assert.equal(stashIdForKey('in:2731747:0123456789abcdef0123456789abcdef'), '2731747-0123456789abcdef0123456789abcdef');
  assert.equal(stashIdForKey('out:job1'), null);
  assert.equal(stashIdForKey('in:12:../../etc'), null);
});

test('build label shows the short commit and build time', () => {
  assert.match(buildLabel({ sha: '7df8334', time: '2026-12-27T17:51:00.000Z', dirty: false }, 'en-US'), /^7df8334 · Dec 27, \d\d:\d\d$/);
  assert.equal(buildLabel({ sha: 'dev', time: '', dirty: false }), 'dev');
  assert.match(buildLabel({ sha: 'abc1234', time: '', dirty: true }), /^abc1234\+$/);
});
