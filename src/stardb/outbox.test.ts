import test from 'node:test';
import assert from 'node:assert/strict';
import { Outbox, memoryOutbox } from './outbox';
import { backoffMs, isTransientError, withRetry } from './retry';

test('a save that fails while offline stays queued and lands later; nothing is lost', async () => {
  let online = false;
  const saved: string[] = [];
  const box = new Outbox(memoryOutbox(), {
    preset: async (j) => {
      if (!online) throw new Error('Failed to fetch (offline)');
      saved.push((j.payload as { name: string }).name);
    },
  });
  box.enqueue('preset', 'preset:a', { name: 'A' }, 0);
  let r = await box.flush(0);
  assert.equal(r.waiting, 1);
  assert.equal(box.pending()[0].tries, 1);
  r = await box.flush(1);
  assert.equal(r.done.length, 0, 'waits for its backoff');
  online = true;
  r = await box.flush(10 * 60_000);
  assert.deepEqual(saved, ['A']);
  assert.equal(box.count(), 0);
});

test('the newest save of the same thing wins; different things all save', async () => {
  const saved: string[] = [];
  const box = new Outbox(memoryOutbox(), { preset: async (j) => void saved.push((j.payload as { v: string }).v) });
  box.enqueue('preset', 'preset:a', { v: 'old' }, 0);
  box.enqueue('preset', 'preset:a', { v: 'new' }, 1);
  box.enqueue('preset', 'preset:b', { v: 'b' }, 2);
  await box.flush(5);
  assert.deepEqual(saved.sort(), ['b', 'new']);
});

test('a job that can never succeed (no permission) is dropped and reported', async () => {
  const box = new Outbox(memoryOutbox(), { community: async () => Promise.reject(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' })) });
  box.enqueue('community', 'c:1', {}, 0);
  const r = await box.flush(0);
  assert.equal(r.dropped.length, 1);
  assert.equal(box.count(), 0);
});

test('retry helper: passing errors are retried, permanent ones are not', async () => {
  let n = 0;
  const v = await withRetry(async () => {
    if (n++ < 2) throw new Error('deadline-exceeded');
    return 7;
  }, { sleep: async () => undefined });
  assert.equal(v, 7);
  let m = 0;
  await assert.rejects(withRetry(async () => {
    m++;
    throw new Error('Missing or insufficient permissions.');
  }, { sleep: async () => undefined }));
  assert.equal(m, 1);
  assert.ok(isTransientError(new Error('unavailable')));
  assert.ok(isTransientError(new Error('Sign in with Google first.')), 'kept until the user signs in');
  assert.ok(backoffMs(20) <= 10 * 60_000);
});

test('a kept save the cloud refuses (stale rules) stays on the device, retries slowly, and lands once allowed', async () => {
  let allowed = false;
  const saved: string[] = [];
  const box = new Outbox(memoryOutbox(), {
    preset: async (j) => {
      if (!allowed) throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
      saved.push((j.payload as { name: string }).name);
    },
  });
  box.enqueue('preset', 'preset:mine', { name: 'Mine' }, 0, { keep: true });
  let r = await box.flush(0);
  assert.equal(r.dropped.length, 0, 'never dropped');
  assert.equal(r.blocked.length, 1, 'reported as refused');
  assert.equal(r.blocked[0].job.refusals, 1);
  assert.equal(box.count(), 1);
  r = await box.flush(30_000);
  assert.equal(r.blocked.length, 0, 'waits at least a minute before asking again');
  r = await box.flush(61_000);
  assert.equal(r.blocked.length, 1);
  assert.equal(r.blocked[0].job.refusals, 2);
  allowed = true;
  r = await box.flush(60 * 60_000);
  assert.deepEqual(saved, ['Mine']);
  assert.equal(box.count(), 0);
});

test('preferences can be queued like presets', async () => {
  const box = new Outbox(memoryOutbox(), { prefs: async () => undefined });
  box.enqueue('prefs', 'prefs:u1', { uid: 'u1' }, 0, { keep: true });
  const r = await box.flush(0);
  assert.equal(r.done.length, 1);
  assert.equal(box.count(), 0);
});
