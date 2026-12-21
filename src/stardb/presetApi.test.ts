import test from 'node:test';
import assert from 'node:assert/strict';
import { createPresetApi, errorCodeForStatus } from './presetApi';
import { isTransientError } from './retry';
import { Outbox, memoryOutbox } from './outbox';

function fakeFetch(status: number, body: unknown, seen: Array<{ url: string; init?: RequestInit }> = []) {
  return async (url: string, init?: RequestInit) => {
    seen.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
}

test('saves go to /api/presets with the Google sign-in token', async () => {
  const seen: Array<{ url: string; init?: RequestInit }> = [];
  const api = createPresetApi({
    getToken: async () => 'tok123',
    fetchFn: fakeFetch(200, { ok: true, preset: { id: 'p1', name: 'A', styleId: 'editorial', aspectRatio: '16:9', style: {}, ownerId: 'u', createdAt: 1, updatedAt: 2 } }, seen),
  });
  const saved = await api.savePreset({ id: 'p1', name: 'A', styleId: 'editorial', aspectRatio: '16:9', style: {} as never, updatedAt: 2 });
  assert.equal(saved?.source, 'cloud');
  assert.equal(seen[0].url, '/api/presets');
  assert.equal(seen[0].init?.method, 'POST');
  assert.equal((seen[0].init?.headers as Record<string, string>).Authorization, 'Bearer tok123');
  assert.equal(JSON.parse(String(seen[0].init?.body)).updatedAt, 2);
});

test('the community list needs no sign-in', async () => {
  const seen: Array<{ url: string; init?: RequestInit }> = [];
  const api = createPresetApi({
    getToken: async () => {
      throw new Error('Sign in with Google first.');
    },
    fetchFn: fakeFetch(200, { presets: [{ id: 'cp1', name: 'X', styleId: 'editorial', aspectRatio: '16:9', style: {}, ownerId: 'u' }, { bad: true }] }, seen),
  });
  const list = await api.listCommunity();
  assert.equal(list.length, 1);
  assert.equal((seen[0].init?.headers as Record<string, string>).Authorization, undefined);
});

test('server answers map onto the outbox: 503/5xx/401 keep retrying, 403/400 are refusals', async () => {
  assert.equal(errorCodeForStatus(503), 'unavailable');
  for (const [status, transient] of [
    [503, true],
    [500, true],
    [401, true],
    [403, false],
    [400, false],
    [413, false],
  ] as const) {
    const api = createPresetApi({ getToken: async () => 't', fetchFn: fakeFetch(status, { error: status === 403 ? 'Only the account that saved this preset can change it.' : 'nope' }) });
    const err = await api.savePreset({ id: 'p', name: 'n', styleId: 'editorial', aspectRatio: '16:9', style: {} as never }).catch((e) => e);
    assert.ok(err instanceof Error);
    assert.equal(isTransientError(err), transient, `status ${status}`);
  }
});

test('a preset saved while the database is not set up waits in the outbox and lands later', async () => {
  let configured = false;
  const api = createPresetApi({
    getToken: async () => 't',
    fetchFn: async () =>
      configured
        ? new Response(JSON.stringify({ ok: true }), { status: 200 })
        : new Response(JSON.stringify({ error: 'The preset database is not set up yet: add the DATABASE_URL secret' }), { status: 503 }),
  });
  const box = new Outbox(memoryOutbox(), {
    preset: async (j) => {
      await api.savePreset((j.payload as { preset: never }).preset);
    },
  });
  box.enqueue('preset', 'preset:p', { preset: { id: 'p', name: 'n', styleId: 'editorial', aspectRatio: '16:9', style: {} } }, 0, { keep: true });
  let r = await box.flush(0);
  assert.equal(r.waiting, 1);
  assert.equal(r.dropped.length, 0);
  configured = true;
  r = await box.flush(10 * 60_000);
  assert.equal(r.done.length, 1);
  assert.equal(box.count(), 0);
});
