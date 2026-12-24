import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloudAgent, DEFAULT_CLOUD_PREFS, normalizeOrder, providersFor } from './cloudAgent.ts';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

test('provider order: saved orders are repaired; a pinned provider is used alone', () => {
  assert.deepEqual(normalizeOrder(['horde', 'bogus', 'horde']), ['horde', 'gemini', 'pollinations']);
  assert.deepEqual(normalizeOrder(undefined), ['gemini', 'pollinations', 'horde']);
  assert.deepEqual(providersFor({ mode: 'auto', order: ['pollinations', 'gemini', 'horde'] }), ['pollinations', 'gemini', 'horde']);
  assert.deepEqual(providersFor({ mode: 'horde', order: ['gemini', 'pollinations', 'horde'] }), ['horde']);
});

test('Auto: Gemini 429 → Pollinations answers; the second turn skips Gemini and waits out Pollinations’ 45 s, or uses Horde', async () => {
  let t = 0;
  let pollinationsCalls = 0;
  const seen: string[] = [];
  const agent = createCloudAgent({
    net: {
      now: () => t,
      sleep: async (ms) => void (t += ms),
      fetch: async (url) => {
        seen.push(url.replace(/\?.*$/, ''));
        if (url === '/api/agent-chat') return json({ error: 'quota', retryAfterSec: 3600 }, 429);
        if (url.startsWith('https://text.pollinations.ai')) {
          pollinationsCalls++;
          return pollinationsCalls === 1 ? json({ choices: [{ message: { content: 'first' } }] }) : json({ error: { message: 'Retry after 45s' } }, 402, { 'retry-after': '45' });
        }
        if (url.endsWith('/generate/text/async')) return json({ id: 'h' }, 202);
        if (url.endsWith('/generate/text/status/h')) return json({ done: true, generations: [{ text: 'from horde' }] });
        throw new Error(url);
      },
    },
    authHeaders: async () => ({ Authorization: 'Bearer x' }),
    hordeDefaultTextModel: () => 'koboldcpp/Llama-3.2-3B-Instruct',
  });
  const notices: string[] = [];
  const a = await agent.chat([{ role: 'user', content: 'hi' }], DEFAULT_CLOUD_PREFS, { onNotice: (n) => notices.push(n) });
  assert.deepEqual(a, { text: 'first', provider: 'pollinations' });
  assert.match(notices.join(' '), /Gemini is at its free limit, using Pollinations/);
  assert.ok(agent.cooldownLeft('gemini') > 3000);
  const b = await agent.chat([{ role: 'user', content: 'again' }], DEFAULT_CLOUD_PREFS, { onNotice: (n) => notices.push(n) });
  assert.deepEqual(b, { text: 'from horde', provider: 'horde' });
  assert.equal(seen.filter((u) => u === '/api/agent-chat').length, 1, 'Gemini not asked again while cooling down');
  assert.equal(agent.cooldownLeft('pollinations'), 45);
});

test('pictures: Pollinations first when Gemini has no image model; falls back to Horde on its limit', async () => {
  let t = 0;
  const agent = createCloudAgent({
    net: {
      now: () => t,
      sleep: async (ms) => void (t += ms),
      fetch: async (url) => {
        if (url.startsWith('https://image.pollinations.ai')) return json({ error: 'limit' }, 402, { 'retry-after': '45' });
        if (url.endsWith('/generate/async')) return json({ id: 'i' }, 202);
        if (url.endsWith('/generate/check/i')) return json({ done: true });
        if (url.endsWith('/generate/status/i')) return json({ generations: [{ img: 'https://r2.example/x.webp' }] });
        if (url === 'https://r2.example/x.webp') return new Response(new Uint8Array([7]), { headers: { 'content-type': 'image/webp' } });
        throw new Error(url);
      },
    },
    authHeaders: async () => ({}),
  });
  const r = await agent.image('cover', { width: 1080, height: 1080 }, { ...DEFAULT_CLOUD_PREFS, order: ['pollinations', 'horde'] });
  assert.equal(r.provider, 'horde');
  assert.equal(r.blob.size, 1);
});

test('after a Pollinations reply its 45 s window is known: the next turn goes to the next provider without a wasted 402', async () => {
  let t = 0;
  const hits: string[] = [];
  const agent = createCloudAgent({
    net: {
      now: () => t,
      sleep: async (ms) => void (t += ms),
      fetch: async (url) => {
        hits.push(url);
        if (url === '/api/agent-chat') return json({ error: 'Authentication required.' }, 401);
        return json({ choices: [{ message: { content: 'ok' } }] });
      },
    },
    authHeaders: async () => ({}),
  });
  const prefs = { ...DEFAULT_CLOUD_PREFS, order: ['gemini', 'pollinations', 'horde'] as Array<'gemini' | 'pollinations' | 'horde'> };
  assert.equal(agent.nextProvider(prefs), 'gemini');
  await agent.chat([{ role: 'user', content: 'hi' }], prefs);
  assert.ok(agent.isDisabled('gemini'), 'signed out: Gemini off for the session');
  assert.equal(agent.nextProvider(prefs), 'horde');
  assert.equal(agent.nextProvider({ mode: 'pollinations', order: prefs.order }), null);
  t += 45_000;
  assert.equal(agent.nextProvider(prefs), 'pollinations');
  assert.equal(hits.filter((h) => h.includes('pollinations')).length, 1);
});
