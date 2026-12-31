import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRateGuard,
  guardFetch,
  guardedFetch,
  installFetchGuardOn,
  interactiveRequest,
  isProxyRateLimit,
  RATE_GUARD_STORAGE_KEY,
  type RateGuardStorage,
} from './rateGuard';

function memoryStorage(): RateGuardStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

test('rate guard: "Rate exceeded." pauses 30 s, doubling to a 5 min cap; Retry-After wins when longer', () => {
  let now = 0;
  const g = createRateGuard({ now: () => now });
  assert.equal(g.pausedFor(), 0);
  assert.equal(g.noteRateLimited(), 30_000);
  assert.equal(g.pausedFor(), 30_000);
  now += 30_000;
  assert.equal(g.pausedFor(), 0);
  assert.equal(g.noteRateLimited(), 60_000);
  now += 60_000;
  assert.equal(g.noteRateLimited(), 120_000);
  now += 120_000;
  assert.equal(g.noteRateLimited(), 240_000);
  now += 240_000;
  assert.equal(g.noteRateLimited(), 300_000, 'capped at 5 min');
  now += 300_000;
  assert.equal(g.noteRateLimited(900), 300_000, 'Retry-After is capped too');
  // a long clean run forgets earlier hits
  now += 11 * 60_000;
  assert.equal(g.noteRateLimited(), 30_000);
  now += 30_000;
  assert.equal(g.noteRateLimited(90), 90_000, 'server Retry-After longer than the backoff');
});

test('rate guard: token bucket lets a small burst through, then paces at refillPerSec', () => {
  let now = 0;
  const g = createRateGuard({ now: () => now, capacity: 4, refillPerSec: 2 });
  const waits = Array.from({ length: 8 }, () => g.takeSlot());
  assert.deepEqual(waits.slice(0, 4), [0, 0, 0, 0]);
  assert.deepEqual(waits.slice(4), [500, 1000, 1500, 2000]);
  now += 10_000;
  assert.equal(g.takeSlot(), 0, 'refilled after a quiet spell');
});

test('rate guard: cross-tab storage shares cooldowns and clear() removes it across tabs', () => {
  let now = 1000;
  const store = memoryStorage();
  const tabA = createRateGuard({ now: () => now, storage: store });
  const tabB = createRateGuard({ now: () => now, storage: store });

  const seenB: number[] = [];
  tabB.subscribe((u) => seenB.push(u));

  assert.equal(tabA.noteRateLimited(), 30_000);
  assert.equal(store.getItem(RATE_GUARD_STORAGE_KEY), String(31_000));
  tabB.syncExternalPause(31_000);
  assert.equal(tabB.pausedFor(), 30_000, 'second tab observes stored cooldown immediately');

  tabA.clear();
  assert.equal(store.getItem(RATE_GUARD_STORAGE_KEY), null);
  tabB.syncExternalPause(0);
  assert.equal(tabB.pausedFor(), 0);
  assert.deepEqual(seenB, [31_000, 0]);
});

test('rate guard: only the proxy\'s plain-text answer counts, not our server\'s JSON 429 (AI quota)', () => {
  assert.equal(isProxyRateLimit(429, 'text/plain', 'Rate exceeded.'), true);
  assert.equal(isProxyRateLimit(429, 'text/html', ''), true);
  assert.equal(isProxyRateLimit(503, 'text/plain', 'Rate exceeded.'), true);
  assert.equal(isProxyRateLimit(429, 'application/json; charset=utf-8', '{"error":"Gemini quota"}'), false);
  assert.equal(isProxyRateLimit(500, 'text/plain', 'boom'), false);
  assert.equal(isProxyRateLimit(200, 'application/json', '{"lyrics":"rate exceeded my expectations ... a long line of lyrics here to be long"}'), false);
});

test('guardFetch: a "Rate exceeded." answer pauses the next /api request; other origins and non-API paths pass straight through', async () => {
  let now = 0;
  const g = createRateGuard({ now: () => now, basePauseMs: 40, capacity: 100 });
  const calls: Array<{ url: string; at: number }> = [];
  let answer: () => Response = () => new Response('Rate exceeded.', { status: 429, headers: { 'content-type': 'text/plain' } });
  const base = (async (input: RequestInfo | URL) => {
    calls.push({ url: String(input), at: Date.now() });
    return answer();
  }) as typeof fetch;
  const f = guardFetch(base, 'https://app.example', g);
  const r1 = await f('/api/stt/cf');
  assert.equal(r1.status, 429);
  assert.equal(g.pausedFor(), 40);
  answer = () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  // external + static requests are not held back
  const t0 = Date.now();
  await f('https://fonts.googleapis.com/css2');
  await f('/assets/index.js');
  assert.ok(Date.now() - t0 < 30);
  // the next /api request waits out the pause (real timers: 40 ms)
  const t1 = Date.now();
  await f('https://app.example/api/agent-models');
  assert.ok(Date.now() - t1 >= 35, `waited ${Date.now() - t1} ms`);
  assert.equal(calls.length, 4);
  // our own JSON 429 does not pause
  now += 1000;
  answer = () => new Response('{"error":"quota"}', { status: 429, headers: { 'content-type': 'application/json' } });
  await f('/api/transcribe');
  assert.equal(g.pausedFor(), 0);
});

test('guardFetch: enforces maxConcurrent in-flight limit for same-origin /api requests', async () => {
  const g = createRateGuard({ capacity: 100, refillPerSec: 100 });
  let active = 0;
  let peak = 0;
  const releases: Array<() => void> = [];
  const base = (async () => {
    active++;
    peak = Math.max(peak, active);
    await new Promise<void>((resolve) => releases.push(resolve));
    active--;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  const f = guardFetch(base, 'https://app.example', g, { maxConcurrent: 2 });
  const p1 = f('/api/a');
  const p2 = f('/api/b');
  const p3 = f('/api/c');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(active, 2, 'third request waits while 2 are in flight');
  assert.equal(peak, 2);

  releases.shift()!();
  await p1;
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(active, 2, 'third request started once a slot opened');
  assert.equal(peak, 2);

  while (releases.length) releases.shift()!();
  await Promise.all([p2, p3]);
  assert.equal(active, 0);
});

test('guardFetch: an aborted request stops waiting for the pause', async () => {
  const g = createRateGuard({ basePauseMs: 60_000 });
  g.noteRateLimited();
  const f = guardFetch((async () => new Response('ok')) as typeof fetch, 'https://app.example', g);
  const ctrl = new AbortController();
  const p = f('/api/projects', { signal: ctrl.signal });
  ctrl.abort();
  await assert.rejects(p);
});

test('rate guard: a burst of "Rate exceeded." answers is one strike; clear() ends the pause and tells listeners (2026-12-26 stuck queue)', () => {
  let now = 0;
  const g = createRateGuard({ now: () => now });
  const seen: number[] = [];
  g.subscribe((u) => seen.push(u));
  assert.equal(g.noteRateLimited(), 30_000);
  now += 100;
  g.noteRateLimited();
  g.noteRateLimited();
  g.noteRateLimited(120);
  assert.equal(g.pausedFor(), 29_900, 'answers inside the pause do not lengthen or escalate it');
  assert.equal(seen.length, 1);
  g.clear();
  assert.equal(g.pausedFor(), 0);
  assert.deepEqual(seen, [30_000, 0]);
  assert.equal(g.takeSlot(), 0, 'a request may go out right after Start now');
  assert.equal(g.noteRateLimited(), 30_000, 'after clear() the next hit starts again at 30 s');
});

test('installFetchGuardOn: handles writable, getter-only configurable, inherited getter-only, and non-configurable targets safely', async () => {
  const dummyBase = (async () => new Response('{}', { status: 200 })) as typeof fetch;

  // 1. Getter-only configurable own property (like sandboxed iframe shims)
  const t1: { fetch?: unknown; location: { origin: string } } = { location: { origin: 'https://app.example' } };
  Object.defineProperty(t1, 'fetch', {
    get: () => dummyBase,
    configurable: true,
    enumerable: true,
  });
  assert.equal(installFetchGuardOn(t1, createRateGuard()), true);
  assert.notEqual(t1.fetch, dummyBase);

  // 2. Inherited getter-only property on prototype
  const proto = {};
  Object.defineProperty(proto, 'fetch', {
    get: () => dummyBase,
    configurable: true,
    enumerable: true,
  });
  const t2 = Object.assign(Object.create(proto), { location: { origin: 'https://app.example' } });
  assert.equal(installFetchGuardOn(t2, createRateGuard()), true);
  assert.notEqual(t2.fetch, dummyBase);

  // 3. Non-configurable getter-only property (returns false without throwing)
  const t3: { fetch?: unknown; location: { origin: string } } = { location: { origin: 'https://app.example' } };
  Object.defineProperty(t3, 'fetch', {
    get: () => dummyBase,
    configurable: false,
    enumerable: true,
  });
  assert.equal(installFetchGuardOn(t3, createRateGuard()), false);
  assert.equal(t3.fetch, dummyBase);
});

test('guardedFetch: works directly even when globalThis.fetch is not wrapped, without double-wrapping when it is', async () => {
  const origFetch = globalThis.fetch;
  const origLoc = (globalThis as { location?: unknown }).location;
  let calls = 0;
  try {
    (globalThis as { location?: unknown }).location = { origin: 'https://app.example' };
    globalThis.fetch = (async () => {
      calls++;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const r1 = await guardedFetch('/api/ping');
    assert.equal(r1.status, 200);
    assert.equal(calls, 1);

    // Wrapping globalThis.fetch once: guardedFetch calls it directly without double-wrapping
    const wrapped = guardFetch(globalThis.fetch, 'https://app.example', createRateGuard());
    globalThis.fetch = wrapped;
    const r2 = await guardedFetch('/api/ping');
    assert.equal(r2.status, 200);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = origFetch;
    if (origLoc === undefined) delete (globalThis as { location?: unknown }).location;
    else (globalThis as { location?: unknown }).location = origLoc;
  }
});

test('guardFetch: an interactive request (the opened video\'s song) skips the queue and the pacing (2026-12-31 Play delay)', async () => {
  const g = createRateGuard({ capacity: 1, refillPerSec: 0.5 });
  const started: string[] = [];
  let releaseFirst: () => void = () => undefined;
  const base = (async (input: RequestInfo | URL) => {
    started.push(String(input));
    if (started.length === 1) await new Promise<void>((resolve) => (releaseFirst = resolve));
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  const f = guardFetch(base, 'https://app.example', g, { maxConcurrent: 1 });
  const bg1 = f('/api/presets');
  const ctrl = new AbortController();
  const bg2 = f('/api/public-songs', { signal: ctrl.signal }).catch((e) => e); // waits for the slot and a token
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(started, ['/api/presets']);
  const t0 = Date.now();
  await f('/api/public-media/med_1', interactiveRequest({ method: 'GET' }));
  assert.ok(Date.now() - t0 < 500, 'the song download did not wait for the queue or a token');
  assert.deepEqual(started, ['/api/presets', '/api/public-media/med_1']);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(started.length, 2, 'finishing the song does not hand the busy slot to the queued request');
  releaseFirst();
  await bg1;
  ctrl.abort();
  await bg2;
});

test('guardFetch: an interactive request waits only briefly for a "Rate exceeded." pause', async () => {
  const g = createRateGuard({ capacity: 10, refillPerSec: 10 });
  g.noteRateLimited(30);
  assert.ok(g.pausedFor() > 20_000);
  let sent = 0;
  const f = guardFetch((async () => {
    sent++;
    return new Response('ok');
  }) as typeof fetch, 'https://app.example', g);
  const t0 = Date.now();
  await f('/api/public-media/med_1', interactiveRequest({ method: 'HEAD' }));
  const waited = Date.now() - t0;
  assert.equal(sent, 1);
  assert.ok(waited >= 1000 && waited < 3000, `waited ${waited} ms`);
});
