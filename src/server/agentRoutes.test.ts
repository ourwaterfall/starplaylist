/** The AI tab's Gemini routes: sign-in required, per-user rate limit, model list, 429 passed on. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { cleanMessages, createAgentRoutes, createRateLimiter, retryDelayFromError, toGeminiContents, type AgentGenAi } from './agentRoutes.ts';

async function verifyUser(req: express.Request) {
  const m = /^Bearer user:([a-z0-9]+)$/.exec(String(req.headers.authorization || ''));
  if (!m) throw Object.assign(new Error('Authentication required.'), { status: 401 });
  return { uid: m[1] };
}

const calls: Array<{ model: string; config?: Record<string, unknown>; contents: unknown }> = [];
let quota = false;
const fakeAi: AgentGenAi = {
  models: {
    list: async () =>
      (async function* () {
        yield { name: 'models/gemini-2.5-pro', supportedActions: ['generateContent'] };
        yield { name: 'models/gemini-3.5-flash-lite', supportedActions: ['generateContent'] };
        yield { name: 'models/gemini-3.5-flash', supportedActions: ['generateContent'] };
        yield { name: 'models/text-embedding-004', supportedActions: ['embedContent'] };
        yield { name: 'models/gemini-2.5-flash-image', supportedActions: ['generateContent'] };
      })(),
    generateContent: async (p) => {
      calls.push(p);
      if (quota) throw Object.assign(new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","details":[{"retryDelay":"37s"}]}}'), { status: 429 });
      if (p.config?.responseModalities) return { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }] } }] };
      return { text: '{"final":"ok"}' };
    },
  },
};

let server: Server;
let base = '';
let t = 1_000_000;
before(async () => {
  const app = express();
  app.use(createAgentRoutes({ ai: fakeAi, verifyUser, now: () => t }).router);
  await new Promise<void>((r) => {
    server = app.listen(0, '127.0.0.1', () => r());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const post = (path: string, body: unknown, user = 'alice') =>
  fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: `Bearer user:${user}` } : {}) }, body: JSON.stringify(body) });

test('signed-out callers get 401 (not an open proxy)', async () => {
  assert.equal((await post('/api/agent-chat', { messages: [{ role: 'user', content: 'hi' }] }, '')).status, 401);
  assert.equal((await fetch(`${base}/api/agent-models`)).status, 401);
  assert.equal((await post('/api/agent-image', { prompt: 'x' }, '')).status, 401);
});

test('model list: ranked live, Flash-Lite default, image model found', async () => {
  const r = await fetch(`${base}/api/agent-models`, { headers: { Authorization: 'Bearer user:alice' } });
  const j = (await r.json()) as { text: Array<{ id: string }>; image: Array<{ id: string }>; defaultText: string; defaultImage: string };
  assert.equal(r.status, 200);
  assert.equal(j.defaultText, 'gemini-3.5-flash-lite');
  assert.deepEqual(j.text.map((m) => m.id), ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-pro']);
  assert.equal(j.defaultImage, 'gemini-2.5-flash-image');
});

test('chat: system prompt as systemInstruction, chosen model honoured, unknown model → default', async () => {
  calls.length = 0;
  let r = await post('/api/agent-chat', { model: 'gemini-3.5-flash', messages: [{ role: 'system', content: 'RULES' }, { role: 'user', content: 'hi' }] });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { text: '{"final":"ok"}', model: 'gemini-3.5-flash' });
  assert.equal(calls[0].config?.systemInstruction, 'RULES');
  r = await post('/api/agent-chat', { model: 'evil-model', messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(((await r.json()) as { model: string }).model, 'gemini-3.5-flash-lite');
  assert.equal((await post('/api/agent-chat', { messages: [] })).status, 400);
});

test('chat: Gemini 429 is passed on with retryAfterSec', async () => {
  quota = true;
  const r = await post('/api/agent-chat', { messages: [{ role: 'user', content: 'hi' }] }, 'bob');
  quota = false;
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('retry-after'), '37');
  const j = (await r.json()) as { code: string; retryAfterSec: number };
  assert.equal(j.code, 'QUOTA');
  assert.equal(j.retryAfterSec, 37);
});

test('per-user rate limit: 20 a minute per user, others unaffected', async () => {
  t += 10 * 60_000;
  for (let i = 0; i < 20; i++) assert.equal((await post('/api/agent-chat', { messages: [{ role: 'user', content: 'hi' }] }, 'carol')).status, 200);
  const r = await post('/api/agent-chat', { messages: [{ role: 'user', content: 'hi' }] }, 'carol');
  assert.equal(r.status, 429);
  assert.equal(((await r.json()) as { code: string }).code, 'RATE_LIMIT');
  assert.equal((await post('/api/agent-chat', { messages: [{ role: 'user', content: 'hi' }] }, 'dave')).status, 200);
  t += 61_000;
  assert.equal((await post('/api/agent-chat', { messages: [{ role: 'user', content: 'hi' }] }, 'carol')).status, 200);
});

test('image: returns base64 from the Gemini image model with the right aspect', async () => {
  calls.length = 0;
  const r = await post('/api/agent-image', { prompt: 'neon city', width: 1080, height: 1920 }, 'erin');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { mime: 'image/png', data: 'AAAA', model: 'gemini-2.5-flash-image' });
  assert.deepEqual(calls[0].config?.imageConfig, { aspectRatio: '9:16' });
});

test('limiter, message cleaning and Gemini contents', () => {
  let now = 0;
  const l = createRateLimiter({ perMinute: 2, perDay: 3 }, () => now);
  assert.equal(l.take('u'), null);
  assert.equal(l.take('u'), null);
  assert.equal(l.take('u'), 60);
  now += 60_000;
  assert.equal(l.take('u'), null);
  now += 60_000;
  assert.ok((l.take('u') || 0) > 80_000, 'daily cap');
  assert.deepEqual(cleanMessages([{ role: 'tool', content: 'x' }, { role: 'user', content: 5 }, { role: 'user', content: 'ok' }]), [{ role: 'user', content: 'ok' }]);
  const g = toGeminiContents(
    [
      { role: 'system', content: 'S' },
      { role: 'assistant', content: 'a' },
      { role: 'user', content: 'u1' },
      { role: 'user', content: 'u2' },
    ],
    true
  );
  assert.equal(g.system, 'S');
  assert.deepEqual(g.contents.map((c) => c.role), ['user', 'model', 'user']);
  assert.equal(g.contents[0].parts[0].text, 'S\n\n(start)');
  assert.equal(g.contents[2].parts[0].text, 'u1\n\nu2');
  assert.equal(retryDelayFromError(new Error('Please retry in 12.3s.')), 13);
  assert.equal(retryDelayFromError(new Error('nope'), 60), 60);
});
