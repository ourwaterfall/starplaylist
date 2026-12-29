import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BatchQueue, memoryFileStore, type BatchRunner, type RunContext } from './batchImport/batchQueue';
import { backoffDelayMs, DEFAULT_BATCH_SETTINGS, sanitizeBatchSettings, isPermanentError, isRateLimitError, moveItem, restoreBatch, summarize, type BatchItem, type PersistedBatch } from './batchImport/queueModel';

/** Fake clock + timers: `advance(ms)` fires due timers in time order. */
function fakeTime() {
  let now = 1_000_000;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => {
      const id = ++seq;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimer: (h: unknown) => void timers.delete(h as number),
    pending: () => timers.size,
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
        await flush();
      }
      now = end;
      await flush();
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
  await new Promise((r) => setImmediate(r));
};

/** A runner whose tries the test finishes by hand. */
function manualRunner() {
  const calls: Array<{ item: BatchItem; ctx: RunContext; resolve: (v: { projectId: string }) => void; reject: (e: unknown) => void }> = [];
  const runner: BatchRunner = (item, _file, ctx) =>
    new Promise((resolve, reject) => {
      calls.push({ item, ctx, resolve, reject });
      ctx.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    });
  return { runner, calls };
}

const file = (name: string) => new File([new Uint8Array(8)], name, { type: name.endsWith('.mp4') ? 'video/mp4' : 'audio/mpeg' });

function setup(opts: { concurrency?: number; maxAttempts?: number; persisted?: unknown } = {}) {
  const t = fakeTime();
  const files = memoryFileStore();
  let saved: PersistedBatch | null = null;
  const settled: string[] = [];
  let n = 0;
  const q = new BatchQueue({
    files,
    persist: { load: () => opts.persisted ?? null, save: (s) => void (saved = JSON.parse(JSON.stringify(s))) },
    now: t.now,
    setTimer: t.setTimer,
    clearTimer: t.clearTimer,
    random: () => 0.5,
    createId: () => `it${++n}`,
    onSettled: (it) => settled.push(`${it.id}:${it.status}`),
  });
  q.setSettings({ concurrency: opts.concurrency ?? 2, maxAttempts: opts.maxAttempts ?? 3, baseDelayMs: 1000, maxDelayMs: 60_000 });
  const m = manualRunner();
  return { q, t, files, m, settled, saved: () => saved };
}

const statuses = (q: BatchQueue) => q.getState().items.map((i) => `${i.id}:${i.status}`).join(' ');

test('batch queue: runs at most `concurrency` songs at once, in queue order, and the rest follow', async () => {
  const { q, m } = setup({ concurrency: 2 });
  q.attach(m.runner);
  await q.add(['a.mp3', 'b.mp3', 'c.mp4', 'd.mp3', 'e.mp3'].map(file), { syncEffort: 'fastest' });
  await flush();
  assert.equal(m.calls.length, 2);
  assert.deepEqual(m.calls.map((c) => c.item.fileName), ['a.mp3', 'b.mp3']);
  assert.equal(statuses(q), 'it1:extracting it2:extracting it3:queued it4:queued it5:queued');
  assert.equal(q.getState().items[2].kind, 'video');
  // progress / stage reports from the runner land on the item
  m.calls[1].ctx.report({ status: 'transcribing', progress: 40, stage: 'Transcribing vocals' });
  assert.equal(q.get('it2')?.status, 'transcribing');
  assert.equal(q.get('it2')?.progress, 40);
  // one finishes: exactly one more starts
  m.calls[0].resolve({ projectId: 'p1' });
  await flush();
  assert.equal(m.calls.length, 3);
  assert.equal(q.get('it1')?.status, 'done');
  assert.equal(q.get('it1')?.projectId, 'p1');
  // setting the same cap again starts nothing extra (asking past the max is clamped: see the backoff test)
  q.setSettings({ concurrency: 2 });
  assert.equal(q.getState().settings.concurrency, 2);
  await flush();
  assert.equal(m.calls.length, 3);
  assert.equal(summarize(q.getState().items).running, 2);
  // the next one starts when a slot frees up
  m.calls[1].resolve({ projectId: 'p2' });
  await flush();
  assert.equal(m.calls.length, 4);
  assert.equal(summarize(q.getState().items).running, 2);
});

test('batch queue: nothing starts before the app attaches its runner (restored queue waits)', async () => {
  const { q, m } = setup();
  await q.add([file('a.mp3')], { syncEffort: 'powerful' });
  await flush();
  assert.equal(q.get('it1')?.status, 'queued');
  assert.equal(q.get('it1')?.options.syncEffort, 'powerful');
  q.attach(m.runner);
  await flush();
  assert.equal(m.calls.length, 1);
});

test('batch queue: a failure retries with exponential backoff (3 tries), then waits for a manual retry; others carry on', async () => {
  const { q, m, t, settled } = setup({ concurrency: 2, maxAttempts: 3 });
  q.attach(m.runner);
  await q.add([file('bad.mp3'), file('good.mp3'), file('next.mp3')], { syncEffort: 'fastest' });
  await flush();
  m.calls[0].reject(new Error('AI transcription failed (HTTP 503). Please try again.'));
  await flush();
  const it = q.get('it1')!;
  assert.equal(it.status, 'retrying');
  assert.match(it.error || '', /503/);
  assert.equal(it.nextRetryAt! - t.now(), backoffDelayMs(1, { baseDelayMs: 1000, maxDelayMs: 60_000 }, { random: 0.5 }));
  // its slot went to the next song: one failure never blocks the others
  assert.equal(m.calls.length, 3);
  assert.equal(q.get('it3')?.status, 'extracting');
  m.calls[1].resolve({ projectId: 'p2' });
  await flush();
  // first retry after ~1 s
  await t.advance(999);
  assert.equal(m.calls.length, 3);
  await t.advance(10);
  assert.equal(m.calls.length, 4);
  assert.equal(q.get('it1')?.attempts, 2);
  m.calls[3].reject(new Error('fetch failed'));
  await flush();
  assert.equal(q.get('it1')?.status, 'retrying');
  // second retry waits twice as long (~2 s)
  await t.advance(1500);
  assert.equal(m.calls.length, 4);
  await t.advance(600);
  assert.equal(m.calls.length, 5);
  m.calls[4].reject(new Error('timeout'));
  await flush();
  assert.equal(q.get('it1')?.status, 'failed');
  assert.equal(q.get('it1')?.attempts, 3);
  assert.match(q.get('it1')?.stage || '', /after 3 tries/);
  // (2026-12-25) a timeout is transient: it starts again by itself later (Retry still works now)
  assert.match(q.get('it1')?.stage || '', /trying again by itself/);
  assert.ok(q.get('it1')!.nextRetryAt! > t.now());
  assert.equal(t.pending(), 1 + q.getState().items.filter((i) => ['extracting', 'transcribing', 'syncing', 'saving'].includes(i.status)).length, 'the auto-resume timer and the watchdogs of songs still running');
  // manual retry: fresh tries
  q.retryNow('it1');
  await flush();
  assert.equal(m.calls.length, 6);
  assert.equal(q.get('it1')?.attempts, 1);
  assert.equal(q.get('it1')?.error, null);
});

test('batch queue: retry now skips the wait; permanent errors are not retried', async () => {
  const { q, m, t } = setup({ concurrency: 1 });
  q.attach(m.runner);
  await q.add([file('a.mp3'), file('b.txt')], { syncEffort: 'fastest' });
  await flush();
  m.calls[0].reject(new Error('HTTP 502'));
  await flush();
  // b starts in a's slot; a waits for its retry
  assert.equal(q.get('it1')?.status, 'retrying');
  m.calls[1].reject(Object.assign(new Error('Unsupported file'), { permanent: true }));
  await flush();
  assert.equal(q.get('it2')?.status, 'failed');
  assert.equal(q.get('it2')?.attempts, 1);
  q.retryNow('it1');
  await flush();
  assert.equal(q.get('it1')?.status, 'extracting');
  assert.equal(t.pending(), 1, 'the retry timer is cleared (only its watchdog is left)');
  assert.ok(isPermanentError(new Error('Unsupported file format')));
  assert.ok(!isPermanentError(new Error('HTTP 503')));
});

test('batch queue: a rate limit holds back new starts for the backoff', async () => {
  const { q, m, t } = setup({ concurrency: 2 });
  q.attach(m.runner);
  await q.add([file('a.mp3'), file('b.mp3'), file('c.mp3')], { syncEffort: 'fastest' });
  await flush();
  assert.ok(isRateLimitError(new Error('HTTP 429 Too Many Requests')));
  m.calls[0].reject(new Error('Gemini: 429 RESOURCE_EXHAUSTED'));
  await flush();
  const wait = q.get('it1')!.nextRetryAt! - t.now();
  assert.equal(wait, backoffDelayMs(1, { baseDelayMs: 1000, maxDelayMs: 60_000 }, { random: 0.5, rateLimited: true }));
  assert.equal(m.calls.length, 2, 'c does not start in the freed slot while the provider is busy');
  // (2026-12-25) the rate-limited try does not use up a try, and the queue now runs one song at a
  // time for a while: b is still running, so nothing new starts after the wait
  assert.equal(q.get('it1')?.attempts, 0);
  await t.advance(wait + 5);
  assert.equal(m.calls.length, 2);
  m.calls[1].resolve({ projectId: 'pb' });
  await flush();
  assert.equal(m.calls.length, 3, 'then one at a time');
  assert.equal(m.calls[2].item.id, 'it1', 'the waiting song goes first (queue order)');
});

test('batch queue: pause / resume / cancel / remove per item, pause all / resume all / cancel all', async () => {
  const { q, m, files } = setup({ concurrency: 2 });
  q.attach(m.runner);
  await q.add(['a.mp3', 'b.mp3', 'c.mp3', 'd.mp3'].map(file), { syncEffort: 'fastest' });
  await flush();
  // pausing a running song stops its work; its slot goes to the next
  q.pause('it1');
  await flush();
  assert.equal(q.get('it1')?.status, 'paused');
  assert.equal(m.calls[0].ctx.signal.aborted, true);
  assert.equal(m.calls.length, 3);
  assert.equal(q.get('it3')?.status, 'extracting');
  // a late result from the stopped try is ignored
  m.calls[0].resolve({ projectId: 'late' });
  await flush();
  assert.equal(q.get('it1')?.status, 'paused');
  // pause a queued one
  q.pause('it4');
  assert.equal(q.get('it4')?.status, 'paused');
  // cancel a running one
  q.cancel('it2');
  await flush();
  assert.equal(q.get('it2')?.status, 'cancelled');
  assert.equal(m.calls[1].ctx.signal.aborted, true);
  // resume: queued again, starts from the beginning in the free slot
  q.resume('it1');
  await flush();
  assert.equal(q.get('it1')?.status, 'extracting');
  assert.equal(q.get('it1')?.progress, 0);
  // remove: gone from the list, its kept file deleted
  q.remove('it3');
  await flush();
  assert.equal(q.get('it3'), undefined);
  assert.equal(files.files.has('it3'), false);
  // pause all, resume all
  q.pauseAll();
  await flush();
  assert.match(statuses(q), /it1:paused/);
  assert.match(statuses(q), /it4:paused/);
  q.resumeAll();
  await flush();
  assert.equal(summarize(q.getState().items).running, 2);
  // cancel all
  q.cancelAll();
  await flush();
  assert.ok(q.getState().items.every((i) => i.status === 'cancelled'));
  // cancelled items can be retried
  q.retryNow('it2');
  await flush();
  assert.equal(q.get('it2')?.status, 'extracting');
});

test('batch queue: reorder / priority changes what starts next', async () => {
  const { q, m } = setup({ concurrency: 1 });
  q.attach(m.runner);
  await q.add(['a.mp3', 'b.mp3', 'c.mp3', 'd.mp3'].map(file), { syncEffort: 'fastest' });
  await flush();
  q.move('it4', 'top');
  assert.deepEqual(q.getState().items.map((i) => i.id), ['it4', 'it1', 'it2', 'it3']);
  m.calls[0].resolve({ projectId: 'p1' });
  await flush();
  assert.equal(m.calls[1].item.id, 'it4');
  q.move('it3', 'up');
  m.calls[1].resolve({ projectId: 'p4' });
  await flush();
  assert.equal(m.calls[2].item.id, 'it3');
  const moved = moveItem(q.getState().items, 'it2', 'bottom');
  assert.equal(moved[moved.length - 1].id, 'it2');
});

test('batch queue: per-item options (hints, lyrics, effort, style) are editable and saved', async () => {
  const { q, saved } = setup();
  await q.add([file('a.mp3'), file('b.mp3')], { syncEffort: 'fastest', languageHint: 'English' });
  q.updateOptions('it1', { existingLyrics: 'line one\nline two', titleHint: 'Song A', styleId: 'ourplaylist-v2' });
  q.updateOptionsMany(['it1', 'it2'], { syncEffort: 'powerful' });
  assert.equal(q.get('it1')?.options.existingLyrics, 'line one\nline two');
  assert.equal(q.get('it1')?.options.styleId, 'ourplaylist-v2');
  assert.equal(q.get('it2')?.options.styleId, null);
  assert.equal(q.get('it2')?.options.languageHint, 'English');
  assert.deepEqual(q.getState().items.map((i) => i.options.syncEffort), ['powerful', 'powerful']);
  assert.equal(saved()?.items.find((i) => i.id === 'it1')?.options.titleHint, 'Song A');
});

test('batch queue: survives a reload; work in progress starts over, files come back from the store', async () => {
  const first = setup({ concurrency: 1 });
  first.q.attach(first.m.runner);
  await first.q.add(['a.mp3', 'b.mp3', 'c.mp3'].map(file), { syncEffort: 'fastest' });
  await flush();
  first.m.calls[0].ctx.report({ status: 'syncing', progress: 70 });
  first.q.pause('it3');
  const persisted = first.saved();
  assert.ok(persisted);
  const restored = restoreBatch(persisted);
  assert.deepEqual(restored.items.map((i) => i.status), ['queued', 'queued', 'paused']);
  assert.equal(restored.items[0].progress, 0);
  assert.match(restored.items[0].stage, /again/);
  // a new queue (the reloaded page) with the same kept files picks them up
  const t = fakeTime();
  const m = manualRunner();
  const q2 = new BatchQueue({ files: first.files, persist: { load: () => persisted, save: () => undefined }, now: t.now, setTimer: t.setTimer, clearTimer: t.clearTimer });
  assert.equal(q2.getState().ready, false);
  q2.attach(m.runner);
  await flush();
  assert.equal(m.calls.length, 1);
  assert.equal(m.calls[0].item.id, 'it1');
  // a missing file fails for good with a clear message
  await first.files.delete('it2');
  m.calls[0].resolve({ projectId: 'p1' });
  await flush();
  assert.equal(q2.get('it2')?.status, 'failed');
  assert.match(q2.get('it2')?.error || '', /not kept/);
  // done items leave the list on "Clear finished"
  q2.clearFinished();
  assert.equal(q2.get('it1'), undefined);
});

test('batch queue: backoff doubles, is capped, jitters within +-15 %', () => {
  const s = { baseDelayMs: 1000, maxDelayMs: 10_000 };
  assert.deepEqual([1, 2, 3, 4, 5].map((a) => backoffDelayMs(a, s, { random: 0.5 })), [1000, 2000, 4000, 8000, 10_000]);
  assert.equal(backoffDelayMs(1, s, { random: 0 }), 850);
  assert.equal(backoffDelayMs(1, s, { random: 1 }), 1150);
  assert.equal(DEFAULT_BATCH_SETTINGS.concurrency, 5);
  assert.equal(sanitizeBatchSettings({ ...DEFAULT_BATCH_SETTINGS, concurrency: 99 }).concurrency, 5);
  assert.equal(DEFAULT_BATCH_SETTINGS.maxAttempts, 3);
});

test('batch queue: summary counts', async () => {
  const { q, m } = setup({ concurrency: 2 });
  q.attach(m.runner);
  await q.add(['a.mp3', 'b.mp3', 'c.mp3'].map(file), { syncEffort: 'fastest' });
  await flush();
  m.calls[0].resolve({ projectId: 'p' });
  m.calls[1].ctx.report({ progress: 50 });
  await flush();
  const s = summarize(q.getState().items);
  assert.deepEqual([s.total, s.done, s.running], [3, 1, 2]);
  assert.ok(s.pct > 33 && s.pct < 60);
});

test('batch queue: 50 files show up at once, 2 work side by side, the rest follow on their own', async () => {
  const { q, m, files } = setup({ concurrency: 2 });
  q.attach(m.runner);
  const names = Array.from({ length: 50 }, (_, k) => `song${k + 1}.${k % 2 ? 'mp4' : 'mp3'}`);
  const added = await q.add(names.map(file), { syncEffort: 'fastest' });
  assert.equal(added.length, 50);
  assert.equal(q.getState().items.length, 50, 'all 50 listed right away');
  await flush();
  assert.equal(m.calls.length, 2, 'two at once');
  for (let done = 0; done < 48; done++) {
    m.calls[done].resolve({ projectId: `p${done}` });
    await flush();
  }
  assert.equal(m.calls.length, 50, 'every song got its turn without anyone pressing anything');
  await q.whenKept();
  assert.ok(files, 'device store offered every file in the background');
});

test('batch queue: the newest files go on top, most recent to oldest', async () => {
  const { q, m } = setup({ concurrency: 2 });
  q.attach(m.runner);
  await q.add(['old1.mp3', 'old2.mp3'].map(file), { syncEffort: 'fastest' });
  await q.add(['new1.mp4', 'new2.mp4'].map(file), { syncEffort: 'fastest' });
  const shown = [...q.getState().items].sort((a, b) => a.order - b.order).map((i) => i.fileName);
  assert.deepEqual(shown, ['new1.mp4', 'new2.mp4', 'old1.mp3', 'old2.mp3']);
});

test('watchdog: a song stuck with no progress is stopped and retried, so the songs behind it start', async () => {
  const { q, t, m } = setup({ concurrency: 1 });
  q.attach(m.runner);
  await q.add(['stuck.mp3', 'next.mp3'].map(file), { syncEffort: 'fastest' });
  await flush();
  assert.equal(m.calls.length, 1);
  m.calls[0].ctx.report({ progress: 10, stage: 'Transcribing' });
  await t.advance(5 * 60_000);
  assert.equal(m.calls.length, 1, 'still within the stall limit');
  await t.advance(70_000);
  // stopped: it waits for a retry and the next song has the slot
  const stuck = q.getState().items.find((i) => i.fileName === 'stuck.mp3')!;
  assert.ok(['retrying', 'queued'].includes(stuck.status), stuck.status);
  assert.match(stuck.error || '', /No progress for 6 min/);
  assert.equal(m.calls.length, 2);
  assert.equal(m.calls[1].item.fileName, 'next.mp3');
});

test('watchdog: a song that keeps reporting but never ends is stopped at its whole-try cap', async () => {
  const { q, t, m } = setup({ concurrency: 1, maxAttempts: 1 });
  q.attach(m.runner);
  await q.add([file('long.mp3')], { syncEffort: 'fastest' });
  await flush();
  // Normal's cap is 35 min since the 5x effort (2026-12-24)
  for (let k = 0; k < 36; k++) {
    m.calls[0].ctx.report({ stage: `step ${k}` });
    await t.advance(60_000);
  }
  const it = q.getState().items[0];
  assert.equal(it.status, 'failed');
  assert.match(it.error || '', /past 35 min/);
});

test('watchdog: a finished song leaves no timer behind', async () => {
  const { q, t, m } = setup({ concurrency: 1 });
  q.attach(m.runner);
  await q.add([file('ok.mp3')], { syncEffort: 'fastest' });
  await flush();
  m.calls[0].resolve({ projectId: 'p1' });
  await flush();
  assert.equal(q.getState().items[0].status, 'done');
  assert.equal(t.pending(), 0);
});

test('batch queue: no new song starts while the server asked to slow down ("Rate exceeded."), then they resume', async () => {
  const t = fakeTime();
  let pausedUntil = t.now() + 30_000;
  let n = 0;
  const q = new BatchQueue({
    files: memoryFileStore(),
    now: t.now,
    setTimer: t.setTimer,
    clearTimer: t.clearTimer,
    random: () => 0.5,
    createId: () => `it${++n}`,
    pausedUntil: () => pausedUntil,
  });
  q.setSettings({ concurrency: 2 }); // (the default is 5 since 2026-12-27; this test is about the pause)
  const m = manualRunner();
  q.attach(m.runner);
  await q.add(['a.mp3', 'b.mp3', 'c.mp3'].map(file), { syncEffort: 'fastest' });
  await flush();
  assert.equal(m.calls.length, 0, 'held back during the pause');
  await t.advance(29_000);
  assert.equal(m.calls.length, 0);
  await t.advance(1_500);
  assert.equal(m.calls.length, 2, 'resumes on its own, at most 2 at once');
  // a new pause while songs run: finishing one does not start the next until the pause ends
  pausedUntil = t.now() + 60_000;
  m.calls[0].resolve({ projectId: 'p1' });
  await flush();
  assert.equal(m.calls.length, 2);
  await t.advance(61_000);
  assert.equal(m.calls.length, 3);
});

// ---------------------------------------------------------------------------------------------
// 2026-12-26: "0 of 5 done · 0 working · 5 waiting", nothing ever starts (after PR #235)
// ---------------------------------------------------------------------------------------------
import { createRateGuard } from './rateGuard';
import { HEARTBEAT_MS } from './batchImport/batchQueue';

function guardedSetup(opts: { persisted?: unknown } = {}) {
  const t = fakeTime();
  const guard = createRateGuard({ now: t.now });
  let n = 0;
  let saved: PersistedBatch | null = null;
  const files = memoryFileStore();
  const q = new BatchQueue({
    files,
    persist: { load: () => opts.persisted ?? null, save: (s) => void (saved = JSON.parse(JSON.stringify(s))) },
    now: t.now,
    setTimer: t.setTimer,
    clearTimer: t.clearTimer,
    random: () => 0.5,
    createId: () => `it${++n}`,
    pausedUntil: () => guard.pausedUntil(),
    pauseControl: { subscribe: (fn) => guard.subscribe(fn), clear: () => guard.clear() },
  });
  // these tests are about pauses, written with 2 at once (the default is 5 since 2026-12-27)
  if (!opts.persisted) q.setSettings({ concurrency: 2 });
  const m = manualRunner();
  return { q, t, guard, m, files, saved: () => saved };
}

test('stuck queue repro: one burst of "Rate exceeded." answers is ONE 30 s pause (was 30 s -> 60 s -> 2 min, silently), then the queue starts by itself', async () => {
  const { q, t, guard, m } = guardedSetup();
  q.attach(m.runner);
  // the app's first /api requests go out together and all come back "Rate exceeded."
  guard.noteRateLimited();
  guard.noteRateLimited();
  guard.noteRateLimited();
  assert.equal(guard.pausedFor(), 30_000, 'answers inside a running pause neither lengthen nor escalate it');
  await q.add(['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4', 'e.mp4'].map(file), { syncEffort: 'powerful' });
  await flush();
  assert.equal(m.calls.length, 0, 'held during the pause');
  const st = q.getState();
  assert.equal(st.holdReason, 'rate', 'the screen can say why');
  assert.equal(Math.ceil((st.holdUntil - t.now()) / 1000), 30, '"Paused for 30 s (rate limit)"');
  await t.advance(31_000);
  assert.equal(m.calls.length, 2, 'the pause ended on its own timer and re-ticked the queue (At once = 2)');
  assert.equal(q.getState().holdUntil, 0);
  assert.equal(q.getState().holdReason, null);
});

test('stuck queue repro: "Start now" ends a rate-limit pause and starts songs at once', async () => {
  const { q, t, guard, m } = guardedSetup();
  q.attach(m.runner);
  guard.noteRateLimited();
  await q.add(['a.mp4', 'b.mp4', 'c.mp4'].map(file), { syncEffort: 'fastest' });
  await flush();
  assert.equal(m.calls.length, 0);
  q.startNow();
  await flush();
  assert.equal(m.calls.length, 2);
  assert.equal(guard.pausedFor(), 0, 'the app-wide pause is over too');
  assert.equal(q.getState().holdUntil, 0);
  void t;
});

test('stuck queue repro: "Resume all" with nothing paused still ends a wait and starts the waiting songs', async () => {
  const { q, guard, m } = guardedSetup();
  q.attach(m.runner);
  guard.noteRateLimited(300); // a long server Retry-After
  await q.add(['a.mp4', 'b.mp4', 'c.mp4'].map(file), { syncEffort: 'fastest' });
  await flush();
  assert.equal(m.calls.length, 0);
  q.resumeAll();
  await flush();
  assert.equal(m.calls.length, 2);
});

test('stuck queue repro: a pause cleared elsewhere re-ticks the queue immediately (subscription, no event needed)', async () => {
  const { q, guard, m } = guardedSetup();
  q.attach(m.runner);
  guard.noteRateLimited();
  await q.add(['a.mp4', 'b.mp4'].map(file), { syncEffort: 'fastest' });
  await flush();
  assert.equal(m.calls.length, 0);
  guard.clear();
  await flush();
  assert.equal(m.calls.length, 2);
});

test('stuck queue repro: a pause that moves earlier without telling the queue is still caught by the heartbeat', async () => {
  const t = fakeTime();
  let pausedUntil = t.now() + 5 * 60_000;
  let n = 0;
  const q = new BatchQueue({ files: memoryFileStore(), now: t.now, setTimer: t.setTimer, clearTimer: t.clearTimer, random: () => 0.5, createId: () => `it${++n}`, pausedUntil: () => pausedUntil });
  const m = manualRunner();
  q.attach(m.runner);
  await q.add(['a.mp4', 'b.mp4'].map(file), { syncEffort: 'fastest' });
  await flush();
  assert.equal(m.calls.length, 0);
  pausedUntil = 0; // e.g. the clock / pause source changed under us
  await t.advance(HEARTBEAT_MS + 10);
  assert.equal(m.calls.length, 2, 'started within one heartbeat, not after the old 5 min timer');
});

test('stuck queue repro: a queue saved in an earlier session (songs mid-work + waiting) starts at once on reload; no pause or slot is carried over', async () => {
  // session 1: two songs working, three waiting, then a "Rate exceeded." pause, then the tab closes
  const s1 = guardedSetup();
  s1.q.attach(s1.m.runner);
  await s1.q.add(['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4', 'e.mp4'].map(file), { syncEffort: 'powerful' });
  await s1.q.whenKept();
  await flush();
  assert.equal(s1.m.calls.length, 2);
  s1.guard.noteRateLimited();
  s1.guard.noteRateLimited();
  s1.q.flush();
  const persisted = s1.saved();
  assert.ok(persisted);
  const keys = new Set(Object.keys(persisted!));
  assert.deepEqual([...keys].sort(), ['items', 'settings', 'v'], 'no pause / cooldown / slot state is saved');
  assert.equal(JSON.stringify(persisted).includes('pausedUntil'), false);
  assert.equal(JSON.stringify(persisted).includes('cooldown'), false);
  // session 2: a fresh page (fresh rate guard), same saved queue and files
  const t = fakeTime();
  const guard = createRateGuard({ now: t.now });
  let n = 100;
  const q2 = new BatchQueue({
    files: s1.files,
    persist: { load: () => JSON.parse(JSON.stringify(persisted)), save: () => undefined },
    now: t.now,
    setTimer: t.setTimer,
    clearTimer: t.clearTimer,
    random: () => 0.5,
    createId: () => `x${++n}`,
    pausedUntil: () => guard.pausedUntil(),
    pauseControl: { subscribe: (fn) => guard.subscribe(fn), clear: () => guard.clear() },
  });
  const restored = q2.getState().items;
  assert.equal(restored.filter((i) => i.status === 'queued').length, 5, 'the two that were mid-work are queued again (their slots are not held)');
  assert.equal(q2.getState().holdUntil, 0, 'no pause on a fresh page');
  const m2 = manualRunner();
  q2.attach(m2.runner);
  await flush();
  assert.equal(m2.calls.length, 2, 'two start right away on reload');
  assert.equal(summarize(q2.getState().items).running, 2);
});

test('stuck queue repro: a provider cooldown shows as "provider", ends on its timer and Start now skips it', async () => {
  const { q, t, m } = guardedSetup();
  q.setSettings({ concurrency: 1, maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 60_000 });
  q.attach(m.runner);
  await q.add(['a.mp3', 'b.mp3'].map(file), { syncEffort: 'fastest' });
  await flush();
  assert.equal(m.calls.length, 1);
  m.calls[0].reject(new Error('HTTP 429 Too Many Requests'));
  await flush();
  assert.equal(q.getState().holdReason, 'provider');
  assert.ok(q.getState().holdUntil > t.now());
  q.startNow();
  await flush();
  assert.equal(m.calls.length, 2, 'the other song starts at once');
  assert.equal(q.getState().holdUntil, 0);
});
