import test from 'node:test';
import assert from 'node:assert/strict';
import { Cooldowns, ProviderError, ProviderLimitError, parseRetryAfter, retryAfterFromText, runWithFallback, trimMessages, type ChatMessage } from './cloudFallback.ts';
import type { ProviderId } from './cloudCatalog.ts';

test('Retry-After: seconds, HTTP date, junk and missing', () => {
  const now = Date.parse('2026-12-24T22:00:00Z');
  assert.equal(parseRetryAfter('45', 30, now), 45);
  assert.equal(parseRetryAfter('2.2', 30, now), 3);
  assert.equal(parseRetryAfter('Thu, 24 Dec 2026 22:01:00 GMT', 30, now), 60);
  assert.equal(parseRetryAfter('Thu, 24 Dec 2026 21:59:00 GMT', 30, now), 30, 'a date in the past uses the fallback');
  assert.equal(parseRetryAfter('soon', 30, now), 30);
  assert.equal(parseRetryAfter(null, 45, now), 45);
  assert.equal(parseRetryAfter('999999', 1, now), 86_400);
});

test('Retry wait read from an error message', () => {
  assert.equal(retryAfterFromText('Free limit reached: 1 reply every 45 seconds per network. Retry after 45s, or get…'), 45);
  assert.equal(retryAfterFromText('Please retry in 12.5s.'), 13);
  assert.equal(retryAfterFromText('nothing here'), null);
});

const msgs = (n: number, len: number): ChatMessage[] => [
  { role: 'system', content: `SYSTEM RULES ${'s'.repeat(len)}` },
  ...Array.from({ length: n }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', content: `turn${i} ${'x'.repeat(len)}` })),
];
const size = (m: ChatMessage[]) => m.reduce((n, x) => n + x.content.length + 16, 0);

test('trimMessages: under the limit nothing changes', () => {
  const m = msgs(3, 100);
  assert.deepEqual(trimMessages(m, 16_000), m);
});

test('trimMessages: drops the oldest turns first, keeps the system prompt and the newest message', () => {
  const m = msgs(20, 1500);
  const t = trimMessages(m, 16_000);
  assert.ok(size(t) <= 16_000, `size ${size(t)}`);
  assert.equal(t[0].role, 'system');
  assert.equal(t[0].content, m[0].content);
  assert.equal(t[t.length - 1].content, m[m.length - 1].content);
  assert.ok(t.length < m.length);
  assert.ok(t.some((x) => x.content.startsWith('turn18')), 'recent turns are kept');
  assert.ok(!t.some((x) => x.content.startsWith('turn0 ')), 'oldest turn dropped');
});

test('trimMessages: a huge system prompt and message are cut to fit (rules kept at the head, the question at the end)', () => {
  const m: ChatMessage[] = [
    { role: 'system', content: `RULES-AT-START ${'t'.repeat(30_000)} END-OF-TOOLS` },
    { role: 'user', content: `${'q'.repeat(30_000)} THE-QUESTION` },
  ];
  const t = trimMessages(m, 16_000);
  assert.ok(size(t) <= 16_000 + 64, `size ${size(t)}`);
  assert.ok(t[0].content.startsWith('RULES-AT-START'));
  assert.ok(t[1].content.endsWith('THE-QUESTION'));
});

function clock() {
  let t = 1_000_000;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
}

test('fallback: a 429 on Gemini moves to Pollinations and says so; Gemini then cools down', async () => {
  const c = clock();
  const cd = new Cooldowns(c.now);
  const notices: string[] = [];
  const calls: ProviderId[] = [];
  const r = await runWithFallback(
    async (p) => {
      calls.push(p);
      if (p === 'gemini') throw new ProviderLimitError('gemini', 'quota', 60);
      return `answer from ${p}`;
    },
    { order: ['gemini', 'pollinations', 'horde'], kind: 'text', cooldowns: cd, sleep: c.sleep, onNotice: (t) => notices.push(t) }
  );
  assert.deepEqual(r, { provider: 'pollinations', value: 'answer from pollinations' });
  assert.deepEqual(calls, ['gemini', 'pollinations']);
  assert.match(notices[0], /Gemini is at its free limit, using Pollinations/);
  assert.equal(cd.left('gemini:text'), 60);
  // next call skips Gemini while it cools down
  calls.length = 0;
  await runWithFallback(async (p) => (calls.push(p), 'ok'), { order: ['gemini', 'pollinations', 'horde'], kind: 'text', cooldowns: cd, sleep: c.sleep });
  assert.deepEqual(calls, ['pollinations']);
});

test('fallback: an error (not a limit) moves on; a fatal one disables the provider for the session', async () => {
  const c = clock();
  const cd = new Cooldowns(c.now);
  const disabled = new Set<ProviderId>();
  const r = await runWithFallback(
    async (p) => {
      if (p === 'gemini') throw new ProviderError('gemini', 'Sign in to use the app’s Gemini.', 401, true);
      if (p === 'pollinations') throw new ProviderError('pollinations', 'HTTP 500', 500);
      return 'horde says hi';
    },
    { order: ['gemini', 'pollinations', 'horde'], kind: 'text', cooldowns: cd, disabled, sleep: c.sleep }
  );
  assert.equal(r.provider, 'horde');
  assert.ok(disabled.has('gemini'));
  assert.ok(!disabled.has('pollinations'));
});

test('fallback: everyone cooling down → waits for the soonest with a countdown, then answers', async () => {
  const c = clock();
  const cd = new Cooldowns(c.now);
  cd.set('gemini:text', 600);
  cd.set('pollinations:text', 5);
  cd.set('horde:text', 300);
  const waits: number[] = [];
  const r = await runWithFallback(async (p) => `ok ${p}`, { order: ['gemini', 'pollinations', 'horde'], kind: 'text', cooldowns: cd, sleep: c.sleep, onWait: (_p, s) => waits.push(s) });
  assert.equal(r.provider, 'pollinations');
  assert.deepEqual(waits, [5, 4, 3, 2, 1, 0]);
});

test('fallback: a wait longer than allowed fails with the time left (no endless spinner)', async () => {
  const c = clock();
  const cd = new Cooldowns(c.now);
  await assert.rejects(
    runWithFallback(async () => {
      throw new ProviderLimitError('pollinations', 'Free limit reached', 3600);
    }, { order: ['pollinations'], kind: 'text', cooldowns: cd, sleep: c.sleep, maxWaitSec: 75 }),
    (e: unknown) => e instanceof ProviderLimitError && /about 60 min/.test(e.message)
  );
});

test('fallback: pinned provider at its 45 s limit waits and retries (Pollinations Retry-After)', async () => {
  const c = clock();
  const cd = new Cooldowns(c.now);
  let n = 0;
  const waits: number[] = [];
  const r = await runWithFallback(
    async () => {
      n++;
      if (n === 1) throw new ProviderLimitError('pollinations', 'FREE_LIMIT', 45, 402);
      return 'second try';
    },
    { order: ['pollinations'], kind: 'text', cooldowns: cd, sleep: c.sleep, onWait: (_p, s) => waits.push(s) }
  );
  assert.equal(r.value, 'second try');
  assert.equal(waits[0], 45);
  assert.equal(waits[waits.length - 1], 0);
});

test('fallback: stop during a wait ends at once', async () => {
  const c = clock();
  const cd = new Cooldowns(c.now);
  cd.set('pollinations:text', 30);
  let stopped = false;
  await assert.rejects(
    runWithFallback(async () => 'x', { order: ['pollinations'], kind: 'text', cooldowns: cd, sleep: async (ms) => { await c.sleep(ms); stopped = true; }, isStopped: () => stopped }),
    /Stopped/
  );
});
