import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricProject } from '../types/studio';
import {
  addJobs,
  applyProgress,
  blobKeysInUse,
  clearFinished,
  countVariants,
  deserializeJob,
  EMPTY_QUEUE,
  expandVariants,
  formatEta,
  getJob,
  jobBaseName,
  loadState,
  markCancelled,
  markDone,
  markFailed,
  markStarted,
  mergeNewJobs,
  moveJob,
  nextRunnable,
  removeJob,
  resumeAfterReload,
  retryJob,
  serializeJob,
  snapshotProject,
  summarize,
  uniqueName,
  type JobResultMeta,
  type JobSettings,
  type NewJobInput,
  type QueueState,
} from './exportQueue/queueModel';
import { ExportQueueManager, type EnqueueItem, type JobExecutor } from './exportQueue/queueManager';
import { blobFingerprint, memoryQueueStorage, resilientQueueStorage, type QueueStorage } from './exportQueue/queueStore';
import { ExportStallError, withTimeout } from './videoExport';

function project(over: Partial<LyricProject> = {}): LyricProject {
  return {
    id: 'p1',
    ownerId: 'u',
    title: 'My Song',
    artist: 'Me',
    language: 'en',
    durationSec: 10,
    sourceType: 'audio',
    aspectRatio: '16:9',
    timingOffsetMs: 0,
    lyrics: [{ id: 'l1', text: 'hello world', startSec: 0, endSec: 2, words: [] } as unknown as LyricProject['lyrics'][number]],
    waveformPeaks: [0.1, 0.2],
    style: { animationStyle: 'kinetic-flip', fontSize: 40, kenn: { a: 1 } } as unknown as LyricProject['style'],
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

const settings = (over: Partial<JobSettings> = {}): JobSettings => ({
  aspectRatio: '16:9',
  resolution: '1080p',
  fps: 30,
  qualityPct: 75,
  videoBitrateBps: 8_000_000,
  ...over,
});

const input = (over: Partial<NewJobInput> = {}): NewJobInput => ({
  snapshot: project(),
  settings: settings(),
  inputs: { mediaKey: 'in:a', backdropVideoKey: null, photoKeys: {}, bgMediaKeys: {} },
  styleLabel: 'Primo v2',
  ...over,
});

const meta: JobResultMeta = {
  sizeBytes: 3,
  mimeType: 'video/mp4',
  ext: 'mp4',
  durationSec: 10,
  elapsedSec: 4,
  speed: 2.5,
  videoEncoder: 'test',
  path: 'webcodecs',
  frameErrors: 0,
};

const ids = (s: QueueState) => s.jobs.map((j) => j.id);

// ---------------------------------------------------------------- model

test('jobs run in queue order; front adds go right after the job that is rendering', () => {
  let { state, added } = addJobs(EMPTY_QUEUE, [input(), input(), input()], 100);
  const [a, b, c] = added;
  assert.equal(nextRunnable(state)?.id, a.id);
  state = markStarted(state, a.id, 101);
  assert.equal(nextRunnable(state)?.id, b.id);
  const r = addJobs(state, [input()], 102, { front: true });
  state = r.state;
  const d = r.added[0];
  assert.deepEqual(ids(state), [a.id, d.id, b.id, c.id], 'front job sits behind the running one, ahead of the waiting ones');
  assert.equal(nextRunnable(state)?.id, d.id);
});

test('file names are unique and descriptive', () => {
  const { added } = addJobs(EMPTY_QUEUE, [input(), input(), input({ settings: settings({ aspectRatio: '9:16', resolution: '720p', fps: 60 }) })], 1);
  assert.equal(added[0].fileName, 'my-song-16x9-1080p-30fps');
  assert.equal(added[1].fileName, 'my-song-16x9-1080p-30fps-2');
  assert.equal(added[2].fileName, 'my-song-9x16-720p-60fps');
  assert.equal(added[2].snapshot.aspectRatio, '9:16', 'the snapshot carries the job aspect ratio');
  assert.equal(added[2].label, '9:16 · 720p · 60 fps · Primo v2');
  assert.equal(jobBaseName('Ünïcode / Song!!', settings(), 'Kenn v1'), 'n-code-song-16x9-1080p-30fps-kenn-v1');
  assert.equal(uniqueName('x', ['x', 'x-2']), 'x-3');
});

test('status transitions: start → progress → done; done adds the extension once', () => {
  let { state, added } = addJobs(EMPTY_QUEUE, [input()], 1);
  const id = added[0].id;
  assert.equal(applyProgress(state, id, { phase: 'rendering', pct: 50, mediaSec: 5, durationSec: 10, etaSec: 3, speed: 2 }), state, 'progress ignored before start');
  state = markStarted(state, id, 2);
  assert.equal(getJob(state, id)?.status, 'preparing');
  assert.equal(getJob(state, id)?.attempts, 1);
  state = applyProgress(state, id, { phase: 'rendering', pct: 49.6, mediaSec: 5, durationSec: 10, etaSec: 3, speed: 2 });
  assert.equal(getJob(state, id)?.status, 'rendering');
  assert.equal(getJob(state, id)?.progressPct, 50);
  state = applyProgress(state, id, { phase: 'finishing', pct: 100, mediaSec: 10, durationSec: 10, etaSec: 0, speed: 0 });
  assert.equal(getJob(state, id)?.status, 'saving');
  state = markDone(state, id, meta, 'out:x', 3);
  const j = getJob(state, id)!;
  assert.equal(j.status, 'done');
  assert.equal(j.fileName, 'my-song-16x9-1080p-30fps.mp4');
  assert.equal(markDone(state, id, meta, 'out:x', 4), state, 'done is final');
  assert.equal(markStarted(state, id, 5), state, 'a done job is not started again without Retry');
});

test('cancel works for waiting and running jobs only; retry re-queues at the end', () => {
  let { state, added } = addJobs(EMPTY_QUEUE, [input(), input(), input()], 1);
  const [a, b, c] = added;
  state = markStarted(state, a.id, 2);
  state = markCancelled(state, a.id, 3);
  state = markCancelled(state, b.id, 3);
  assert.equal(getJob(state, a.id)?.status, 'cancelled');
  assert.equal(getJob(state, b.id)?.status, 'cancelled');
  assert.equal(nextRunnable(state)?.id, c.id);
  state = retryJob(state, a.id);
  assert.equal(getJob(state, a.id)?.status, 'queued');
  assert.deepEqual(ids(state).slice(-1), [a.id], 'retried job goes to the back');
  state = markStarted(state, c.id, 4);
  state = markFailed(state, c.id, 'boom', 5);
  assert.equal(getJob(state, c.id)?.error, 'boom');
  state = retryJob(state, c.id);
  assert.equal(getJob(state, c.id)?.error, null);
  assert.equal(retryJob(state, c.id), state, 'retry of a waiting job is a no-op');
});

test('retrying a done job renders it again and forgets the old file', () => {
  let { state, added } = addJobs(EMPTY_QUEUE, [input()], 1);
  const id = added[0].id;
  state = markDone(markStarted(state, id, 1), id, meta, 'out:1', 2);
  state = retryJob(state, id);
  const j = getJob(state, id)!;
  assert.equal(j.status, 'queued');
  assert.equal(j.outputKey, null);
  assert.equal(j.fileName, 'my-song-16x9-1080p-30fps');
});

test('reorder only moves waiting jobs, never ahead of the running one', () => {
  let { state, added } = addJobs(EMPTY_QUEUE, [input(), input(), input(), input()], 1);
  const [a, b, c, d] = added;
  state = markStarted(state, a.id, 2);
  state = moveJob(state, d.id, -1);
  assert.deepEqual(ids(state), [a.id, b.id, d.id, c.id]);
  state = moveJob(state, d.id, -1);
  assert.deepEqual(ids(state), [a.id, d.id, b.id, c.id]);
  assert.equal(moveJob(state, d.id, -1), state, 'first waiting job cannot pass the running one');
  assert.equal(moveJob(state, a.id, 1), state, 'the running job does not move');
  assert.equal(moveJob(state, c.id, 1), state, 'last stays last');
  assert.equal(nextRunnable(markDone(state, a.id, meta, 'o', 3))?.id, d.id);
});

test('clear finished keeps waiting and running jobs', () => {
  let { state, added } = addJobs(EMPTY_QUEUE, [input(), input(), input(), input()], 1);
  const [a, b, c, d] = added;
  state = markDone(markStarted(state, a.id, 1), a.id, meta, 'o', 2);
  state = markFailed(markStarted(state, b.id, 2), b.id, 'x', 3);
  state = markStarted(state, c.id, 4);
  const r = clearFinished(state);
  assert.deepEqual(r.removed.sort(), [a.id, b.id].sort());
  assert.deepEqual(ids(r.state), [c.id, d.id]);
  assert.equal(removeJob(r.state, 'nope'), r.state);
});

test('after a reload, interrupted jobs restart from the beginning; done files stay', () => {
  let { state, added } = addJobs(EMPTY_QUEUE, [input(), input(), input()], 1);
  const [a, b, c] = added;
  state = markDone(markStarted(state, a.id, 1), a.id, meta, 'out:a', 2);
  state = applyProgress(markStarted(state, b.id, 3), b.id, { phase: 'rendering', pct: 60, mediaSec: 6, durationSec: 10, etaSec: 2, speed: 2 });
  const stored = state.jobs.map(serializeJob);
  const { state: back, resumedIds } = resumeAfterReload(loadState(stored));
  assert.deepEqual(resumedIds, [b.id]);
  assert.equal(getJob(back, b.id)?.status, 'queued');
  assert.equal(getJob(back, b.id)?.progressPct, 0);
  assert.equal(getJob(back, b.id)?.resumed, true);
  assert.equal(getJob(back, a.id)?.status, 'done');
  assert.equal(getJob(back, c.id)?.status, 'queued');
  assert.equal(nextRunnable(back)?.id, b.id, 'the interrupted job keeps its place');
});

test('a done job whose file only lived in memory is failed after a reload (Retry offered)', () => {
  let { state, added } = addJobs(EMPTY_QUEUE, [input()], 1);
  state = markDone(markStarted(state, added[0].id, 1), added[0].id, meta, null, 2);
  const back = resumeAfterReload(loadState(state.jobs.map(serializeJob))).state;
  assert.equal(back.jobs[0].status, 'failed');
  assert.match(back.jobs[0].error ?? '', /Retry/);
});

test('stored records round-trip; broken records are skipped', () => {
  const { state } = addJobs(EMPTY_QUEUE, [input({ inputs: { mediaKey: 'in:m', backdropVideoKey: 'in:v', photoKeys: { ph1: 'in:p' }, bgMediaKeys: { bg: 'in:b' } } })], 1);
  const rec = serializeJob(state.jobs[0]);
  assert.deepEqual(deserializeJob(rec), state.jobs[0]);
  const loaded = loadState([rec, rec, null, { id: 'x' }, { id: 'y', snapshot: {}, settings: {} }, 'junk']);
  assert.equal(loaded.jobs.length, 1, 'duplicates and invalid records dropped');
  const partial = deserializeJob({ id: 'z', snapshot: project(), settings: { fps: 99, resolution: 'weird' } })!;
  assert.equal(partial.settings.fps, 60);
  assert.equal(partial.settings.resolution, '1080p');
  assert.equal(partial.status, 'queued');
  assert.deepEqual([...blobKeysInUse(state.jobs)].sort(), ['in:b', 'in:m', 'in:p', 'in:v']);
});

test('snapshots are deep copies', () => {
  const p = project();
  const snap = snapshotProject(p);
  (p.style as unknown as { kenn: { a: number } }).kenn.a = 99;
  p.lyrics[0].text = 'changed';
  p.title = 'Other';
  assert.equal((snap.style as unknown as { kenn: { a: number } }).kenn.a, 1);
  assert.equal(snap.lyrics[0].text, 'hello world');
  assert.equal(snap.title, 'My Song');
});

test('variants: every combination of ticked options, capped', () => {
  const choice = { aspectRatios: ['16:9', '9:16', '9:16'] as const, resolutions: ['1080p', '720p'] as const, fps: [30] as const, styles: [] };
  const { variants, truncated } = expandVariants({ ...choice, aspectRatios: [...choice.aspectRatios], resolutions: [...choice.resolutions], fps: [...choice.fps] });
  assert.equal(variants.length, 4);
  assert.equal(truncated, false);
  assert.deepEqual(variants.map((v) => `${v.aspectRatio}/${v.resolution}/${v.style}`), ['16:9/1080p/null', '16:9/720p/null', '9:16/1080p/null', '9:16/720p/null']);
  const big = expandVariants({ aspectRatios: ['16:9', '9:16', '1:1', '4:3'], resolutions: ['1080p', '720p'], fps: [24, 30, 60], styles: ['kinetic-flip'] }, 10);
  assert.equal(big.variants.length, 10);
  assert.equal(big.truncated, true);
  assert.equal(countVariants({ aspectRatios: ['16:9', '9:16'], resolutions: ['1080p'], fps: [30, 60], styles: ['kinetic-flip', 'kenn-v1'] }), 8);
});

test('summary: counts, overall progress and ETA', () => {
  let { state, added } = addJobs(EMPTY_QUEUE, [input(), input(), input()], 1);
  const [a] = added;
  state = applyProgress(markStarted(state, a.id, 1), a.id, { phase: 'rendering', pct: 50, mediaSec: 5, durationSec: 10, etaSec: 2.5, speed: 2 });
  const s = summarize(state);
  assert.equal(s.pending, 3);
  assert.equal(s.active, 1);
  assert.equal(s.waiting, 2);
  assert.equal(s.running?.id, a.id);
  assert.equal(s.overallPct, 17);
  assert.equal(s.overallEtaSec, 2.5 + 5 + 5);
  assert.equal(formatEta(75), '1m 15s');
  assert.equal(formatEta(3700), '1h 01m');
  assert.equal(formatEta(null), '…');
});

test('mergeNewJobs adds unknown jobs without touching live ones', () => {
  let { state, added } = addJobs(EMPTY_QUEUE, [input()], 1);
  state = applyProgress(markStarted(state, added[0].id, 1), added[0].id, { phase: 'rendering', pct: 40, mediaSec: 4, durationSec: 10, etaSec: 3, speed: 2 });
  const other = addJobs(EMPTY_QUEUE, [input()], 2).added[0];
  const stale = { ...state.jobs[0], status: 'queued' as const, progressPct: 0 };
  const merged = mergeNewJobs(state, [stale, other]);
  assert.equal(merged.jobs.length, 2);
  assert.equal(getJob(merged, added[0].id)?.progressPct, 40);
});

// ---------------------------------------------------------------- manager

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const item = (over: Partial<EnqueueItem> = {}): EnqueueItem => ({
  snapshot: project(),
  settings: settings(),
  styleLabel: 'Primo v2',
  blobs: { media: new Blob(['song-bytes'], { type: 'audio/mpeg' }) },
  ...over,
});

const tick = () => new Promise((r) => setTimeout(r, 0));

test('manager renders jobs one at a time in order and stores the finished files', async () => {
  const storage = memoryQueueStorage();
  const order: string[] = [];
  let running = 0;
  let maxRunning = 0;
  const exec: JobExecutor = async (job, ctx) => {
    running++;
    maxRunning = Math.max(maxRunning, running);
    order.push(job.fileName);
    const media = await ctx.getBlob(job.inputs.mediaKey!);
    assert.equal(await media?.text(), 'song-bytes', 'the executor reads the queued copy of the song');
    ctx.onProgress({ phase: 'rendering', pct: 50, mediaSec: 5, durationSec: 10, etaSec: 1, speed: 2 });
    await tick();
    running--;
    return { blob: new Blob([`video:${job.fileName}`], { type: 'video/mp4' }), meta };
  };
  const finished: string[] = [];
  const m = new ExportQueueManager(storage, exec, { onJobFinished: (j) => finished.push(`${j.fileName}:${j.status}`) });
  await m.becomeOwner();
  await m.enqueue([item(), item({ settings: settings({ aspectRatio: '9:16' }) })]);
  await m.idle();
  assert.equal(maxRunning, 1, 'never two renders at once');
  assert.deepEqual(order, ['my-song-16x9-1080p-30fps', 'my-song-9x16-1080p-30fps']);
  assert.deepEqual(finished, ['my-song-16x9-1080p-30fps.mp4:done', 'my-song-9x16-1080p-30fps.mp4:done']);
  const [a, b] = m.getState().jobs;
  assert.equal(await (await m.getOutput(a.id))?.text(), 'video:my-song-16x9-1080p-30fps');
  assert.equal((await m.getOutput(b.id))?.type, 'video/mp4');
  const media = [...storage.blobs.keys()].filter((k) => k.startsWith('in:'));
  assert.equal(media.length, 1, 'the same song is stored once for both variants');
  assert.equal(storage.jobs.get(a.id)?.status, 'done', 'final state persisted');
});

test('editing the project after queueing does not change the queued job', async () => {
  const storage = memoryQueueStorage();
  const gate = deferred();
  const seen: string[] = [];
  const exec: JobExecutor = async (job) => {
    await gate.promise;
    seen.push(`${job.snapshot.title}|${job.snapshot.lyrics[0].text}|${(job.snapshot.style as unknown as { fontSize: number }).fontSize}`);
    return { blob: new Blob(['v']), meta };
  };
  const m = new ExportQueueManager(storage, exec);
  await m.becomeOwner();
  const p = project();
  const pending = m.enqueue([item({ snapshot: p })]);
  // edits right after pressing "Add to queue"
  p.title = 'Edited';
  p.lyrics[0].text = 'new words';
  (p.style as unknown as { fontSize: number }).fontSize = 99;
  await pending;
  gate.resolve();
  await m.idle();
  assert.deepEqual(seen, ['My Song|hello world|40']);
});

test('cancelling the running job aborts it and the queue moves on', async () => {
  const storage = memoryQueueStorage();
  const started = deferred();
  let aborted = false;
  const exec: JobExecutor = async (job, ctx) => {
    if (job.fileName.includes('9x16')) return { blob: new Blob(['b']), meta };
    started.resolve();
    await new Promise<void>((_, reject) => {
      ctx.signal.addEventListener('abort', () => {
        aborted = true;
        reject(new DOMException('Export cancelled', 'AbortError'));
      });
    });
    throw new Error('unreachable');
  };
  const m = new ExportQueueManager(storage, exec);
  await m.becomeOwner();
  const [a, b] = await m.enqueue([item(), item({ settings: settings({ aspectRatio: '9:16' }) })]);
  await started.promise;
  m.run({ name: 'cancel', id: a.id });
  await m.idle();
  assert.equal(aborted, true);
  assert.equal(getJob(m.getState(), a.id)?.status, 'cancelled');
  assert.equal(getJob(m.getState(), b.id)?.status, 'done');
  // retry renders it again
  m.run({ name: 'retry', id: b.id });
  await m.idle();
  assert.equal(getJob(m.getState(), b.id)?.status, 'done');
});

test('a failing job is marked failed with its message; the next one still runs', async () => {
  const m = new ExportQueueManager(memoryQueueStorage(), async (job) => {
    if (job.fileName.endsWith('16x9-1080p-30fps')) throw new Error('Encoder crashed');
    return { blob: new Blob(['ok']), meta };
  });
  await m.becomeOwner();
  const [a, b] = await m.enqueue([item(), item({ settings: settings({ resolution: '720p' }) })]);
  await m.idle();
  assert.equal(getJob(m.getState(), a.id)?.status, 'failed');
  assert.equal(getJob(m.getState(), a.id)?.error, 'Encoder crashed');
  assert.equal(getJob(m.getState(), b.id)?.status, 'done');
});

test('jobs survive a reload: the interrupted one restarts, finished files stay downloadable', async () => {
  const storage = memoryQueueStorage();
  const hang = deferred();
  const first = new ExportQueueManager(storage, async (job, ctx) => {
    if (job.settings.aspectRatio === '16:9') return { blob: new Blob(['done-one']), meta };
    ctx.onProgress({ phase: 'rendering', pct: 30, mediaSec: 3, durationSec: 10, etaSec: 5, speed: 1 });
    await hang.promise; // the app is closed while this renders
    return { blob: new Blob(['never']), meta };
  });
  await first.becomeOwner();
  const [a, b, c] = await first.enqueue([item(), item({ settings: settings({ aspectRatio: '9:16' }) }), item({ settings: settings({ aspectRatio: '1:1' }) })]);
  while (getJob(first.getState(), b.id)?.status !== 'rendering') await tick();

  // "next open": a fresh manager on the same storage
  const ran: string[] = [];
  const second = new ExportQueueManager(storage, async (job) => {
    ran.push(job.id);
    return { blob: new Blob(['again']), meta };
  });
  await second.load();
  assert.equal(getJob(second.getState(), b.id)?.status, 'preparing', 'a viewer shows what was stored');
  const resumed = await second.becomeOwner();
  assert.deepEqual(resumed, [b.id]);
  await second.idle();
  assert.deepEqual(ran, [b.id, c.id], 'interrupted job first, then the rest');
  assert.equal(await (await second.getOutput(a.id))?.text(), 'done-one');
  assert.ok(second.getState().jobs.every((j) => j.status === 'done'));
});

test('remove / clear finished delete files no remaining job needs', async () => {
  const storage = memoryQueueStorage();
  const m = new ExportQueueManager(storage, async () => ({ blob: new Blob(['v']), meta }));
  await m.becomeOwner();
  const song = new Blob(['shared-song']);
  const other = new Blob(['other-song']);
  const [a, , c] = await m.enqueue([item({ blobs: { media: song } }), item({ blobs: { media: song }, settings: settings({ fps: 60 }) }), item({ blobs: { media: other } })]);
  await m.idle();
  assert.equal(storage.blobs.size, 2 + 3, 'two songs + three videos');
  m.run({ name: 'remove', id: a.id });
  await m.idle();
  assert.equal(storage.blobs.size, 2 + 2, 'shared song kept for the other job; its video deleted');
  m.run({ name: 'remove', id: c.id });
  await m.idle();
  assert.equal(storage.blobs.size, 1 + 1);
  m.run({ name: 'clearFinished' });
  await m.idle();
  assert.equal(storage.blobs.size, 0);
  assert.equal(storage.jobs.size, 0);
});

test('a finished file the store refuses is kept for the session', async () => {
  const storage = memoryQueueStorage();
  const put = storage.putBlob.bind(storage);
  storage.putBlob = async (key, blob) => {
    if (key.startsWith('out:')) throw new DOMException('full', 'QuotaExceededError');
    return put(key, blob);
  };
  const logs: string[] = [];
  const m = new ExportQueueManager(storage, async () => ({ blob: new Blob(['mem']), meta }), { log: (s) => logs.push(s) });
  await m.becomeOwner();
  const [a] = await m.enqueue([item()]);
  await m.idle();
  assert.equal(getJob(m.getState(), a.id)?.status, 'done');
  assert.equal(await (await m.getOutput(a.id))?.text(), 'mem');
  assert.ok(logs.some((l) => l.includes('storage full')));
});

test('a tab that does not run the queue forwards commands and adds jobs through storage', async () => {
  const storage = memoryQueueStorage();
  const forwarded: string[] = [];
  const viewer = new ExportQueueManager(storage, async () => {
    throw new Error('viewers never render');
  }, { forward: (c) => forwarded.push(c.name) });
  await viewer.load();
  const [j] = await viewer.enqueue([item()]);
  assert.equal(storage.jobs.get(j.id)?.status, 'queued');
  viewer.run({ name: 'cancel', id: j.id });
  assert.deepEqual(forwarded, ['cancel']);
  assert.equal(getJob(viewer.getState(), j.id)?.status, 'queued', 'viewer does not change state itself');

  const runner = new ExportQueueManager(storage, async () => ({ blob: new Blob(['v']), meta }));
  await runner.becomeOwner();
  await runner.idle();
  assert.equal(getJob(runner.getState(), j.id)?.status, 'done');
  await viewer.onRemoteChange('changed');
  assert.equal(getJob(viewer.getState(), j.id)?.status, 'done');
});

test('fingerprints match for equal content and differ otherwise', async () => {
  const a = await blobFingerprint(new Blob(['abc']));
  const b = await blobFingerprint(new Blob(['abc']));
  const c = await blobFingerprint(new Blob(['abd']));
  assert.equal(a, b);
  assert.notEqual(a, c);
  const big = new Uint8Array(600 * 1024);
  big[400 * 1024] = 1; // a change in the middle is not seen (by design: only size + head + tail)
  assert.match(await blobFingerprint(new Blob([big])), /^in:614400:/);
});

test('a job added while the tab is still taking over the queue is not lost (Export now right after opening)', async () => {
  const storage = memoryQueueStorage();
  // Storage that answers the take-over read slowly, the way IndexedDB can on a phone / in an iframe.
  let releaseRead: (() => void) | null = null;
  const slow = {
    ...storage,
    loadJobs: async () => {
      const snapshot = await storage.loadJobs();
      await new Promise<void>((r) => (releaseRead = r));
      return snapshot;
    },
  };
  const rendered: string[] = [];
  const m = new ExportQueueManager(slow, async (job) => {
    rendered.push(job.id);
    return { blob: new Blob(['v']), meta };
  });
  const taking = m.becomeOwner();
  const [j] = await m.enqueue([item()]);
  assert.ok(getJob(m.getState(), j.id), 'shown right after adding');
  (releaseRead as unknown as () => void)();
  await taking;
  assert.ok(getJob(m.getState(), j.id), 'still in the queue after the take-over read');
  await m.idle();
  assert.equal(getJob(m.getState(), j.id)?.status, 'done');
  assert.deepEqual(rendered, [j.id], 'rendered exactly once');
});

test('storage that refuses or hangs never blocks the queue: jobs still add, render and keep their file', async () => {
  const notes: string[] = [];
  const never = () => new Promise<never>(() => undefined);
  const refusing: QueueStorage = {
    loadJobs: async () => {
      throw new DOMException('denied', 'SecurityError');
    },
    putJob: never,
    putJobs: never,
    deleteJob: never,
    putBlob: async () => {
      throw new DOMException('full', 'QuotaExceededError');
    },
    getBlob: never,
    hasBlob: never,
    deleteBlob: never,
    listBlobKeys: never,
  };
  const storage = resilientQueueStorage(refusing, (why) => notes.push(why));
  const exec: JobExecutor = async (job, ctx) => {
    const media = await ctx.getBlob(job.inputs.mediaKey!);
    assert.equal(await media?.text(), 'song-bytes');
    return { blob: new Blob(['video'], { type: 'video/mp4' }), meta };
  };
  const m = new ExportQueueManager(storage, exec);
  await m.becomeOwner();
  const t0 = Date.now();
  await m.enqueue([item()]);
  await m.idle();
  const [j] = m.getState().jobs;
  assert.equal(j.status, 'done');
  assert.equal(await (await m.getOutput(j.id))?.text(), 'video');
  assert.ok(notes.length >= 1 && notes.length <= 3 && new Set(notes).size === notes.length, 'the UI is told once per kind of trouble (refused / full / slow)');
  assert.ok(Date.now() - t0 < 30_000);
});

test('a tab that loses the runner lock resigns: it stops the job without saving anything about it', async () => {
  const storage = memoryQueueStorage();
  let aborted = false;
  const exec: JobExecutor = (_job, ctx) =>
    new Promise((_, reject) => {
      ctx.signal.addEventListener('abort', () => {
        aborted = true;
        reject(new DOMException('stop', 'AbortError'));
      });
    });
  const m = new ExportQueueManager(storage, exec);
  await m.becomeOwner();
  await m.enqueue([item()]);
  await tick();
  const id = m.getState().jobs[0].id;
  assert.equal(m.getState().jobs[0].status, 'preparing');
  m.resign();
  await m.idle();
  assert.equal(aborted, true);
  assert.equal(m.isOwner(), false);
  assert.equal(storage.jobs.get(id)?.status, 'preparing', 'not marked cancelled: the new runner restarts it');
  // the tab that takes over resumes it from the stored copy
  const m2 = new ExportQueueManager(storage, async () => ({ blob: new Blob(['v'], { type: 'video/mp4' }), meta }));
  await m2.becomeOwner();
  await m2.idle();
  assert.equal(m2.getState().jobs[0].status, 'done');
});

test('a step that never answers (stalled hardware encoder) fails with a stall error instead of hanging', async () => {
  await assert.rejects(withTimeout(new Promise(() => undefined), 20, 'video encoder'), (e: unknown) => e instanceof ExportStallError && /video encoder/.test((e as Error).message));
  assert.equal(await withTimeout(Promise.resolve(5), 1000, 'x'), 5);
});
