import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateGuard, guardFetch, isProxyRateLimit } from './rateGuard';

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
