import test from 'node:test';
import assert from 'node:assert/strict';
import { clampImageSize, geminiChat, hordeChat, hordeImage, hordeModels, hordePrompt, pollinationsChat, pollinationsImage, pollinationsImageUrl, type NetDeps } from './cloudProviders.ts';
import { ProviderError, ProviderLimitError, type ChatMessage } from './cloudFallback.ts';

type Call = { url: string; init?: RequestInit };
function net(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): NetDeps & { calls: Call[] } {
  const calls: Call[] = [];
  let t = 0;
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return handler(url, init);
    },
    sleep: async (ms) => void (t += ms),
    now: () => t,
  };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const chat: ChatMessage[] = [
  { role: 'system', content: 'You are the helper.' },
  { role: 'user', content: 'make it gold' },
];

test('Pollinations text: OpenAI shape in, reply out; prompt fits 16k', async () => {
  const n = net(() => json({ choices: [{ message: { role: 'assistant', content: '{"final":"hi"}' } }] }));
  const big: ChatMessage[] = [{ role: 'system', content: 'S'.repeat(30_000) }, { role: 'user', content: 'q' }];
  assert.equal(await pollinationsChat(big, { temperature: 0.2 }, n), '{"final":"hi"}');
  assert.equal(n.calls[0].url, 'https://text.pollinations.ai/openai');
  const body = JSON.parse(String(n.calls[0].init?.body));
  assert.equal(body.model, 'openai-fast');
  assert.equal(body.private, true);
  assert.ok(JSON.stringify(body.messages).length <= 16_000, 'under the 16k prompt limit');
});

test('Pollinations text: 402 FREE_LIMIT with Retry-After → limit error with the wait', async () => {
  // the body Pollinations sent on 2026-12-24 for a second reply inside 45 s
  const n = net(() =>
    json({ status: 402, success: false, error: { code: 'FREE_LIMIT', message: 'Free limit reached: 1 reply every 45 seconds per network. Retry after 45s, or get unlimited replies with a Pollinations API key' } }, 402, { 'retry-after': '45' })
  );
  await assert.rejects(pollinationsChat(chat, {}, n), (e: unknown) => e instanceof ProviderLimitError && e.provider === 'pollinations' && e.retryAfterSec === 45 && e.status === 402);
  // header hidden (CORS) → the wait is read from the message
  const n2 = net(() => json({ error: { code: 'FREE_LIMIT', message: 'Retry after 38s' } }, 402));
  await assert.rejects(pollinationsChat(chat, {}, n2), (e: unknown) => e instanceof ProviderLimitError && e.retryAfterSec === 38);
  const n3 = net(() => new Response('busy', { status: 503 }));
  await assert.rejects(pollinationsChat(chat, {}, n3), (e: unknown) => e instanceof ProviderLimitError && e.retryAfterSec === 20);
});

test('Pollinations image: 768 px cap keeps the shape; URL has nologo and the model', async () => {
  assert.deepEqual(clampImageSize(1280, 720), { width: 768, height: 432 });
  assert.deepEqual(clampImageSize(1080, 1920), { width: 432, height: 768 });
  assert.deepEqual(clampImageSize(512, 512), { width: 512, height: 512 });
  const url = pollinationsImageUrl('neon city / night?', { width: 1080, height: 1920 }, 42);
  assert.match(url, /^https:\/\/image\.pollinations\.ai\/prompt\/neon%20city%20%2F%20night%3F\?/);
  assert.match(url, /width=432&height=768&nologo=true/);
  assert.match(url, /model=sana/);
  assert.match(url, /seed=42$/);
  const n = net(() => new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { 'content-type': 'image/jpeg' } }));
  const blob = await pollinationsImage('cat', { width: 768, height: 768 }, n, 1);
  assert.equal(blob.size, 3);
  const n2 = net(() => json({ error: 'limit' }, 429, { 'retry-after': '45' }));
  await assert.rejects(pollinationsImage('cat', { width: 768, height: 768 }, n2), (e: unknown) => e instanceof ProviderLimitError && e.retryAfterSec === 45);
});

test('Gemini via the server: sends the signed-in token; 429 → limit; 401 → disabled for the session', async () => {
  const auth = async () => ({ Authorization: 'Bearer tok' });
  const ok = net(() => json({ text: 'done', model: 'gemini-3.5-flash-lite' }));
  assert.equal(await geminiChat(chat, { model: 'gemini-3.5-flash-lite', temperature: 0.3, maxTokens: 512 }, ok, auth), 'done');
  assert.equal(ok.calls[0].url, '/api/agent-chat');
  assert.equal((ok.calls[0].init?.headers as Record<string, string>).Authorization, 'Bearer tok');
  assert.equal(JSON.parse(String(ok.calls[0].init?.body)).model, 'gemini-3.5-flash-lite');
  const quota = net(() => json({ error: 'quota', code: 'QUOTA', retryAfterSec: 37 }, 429));
  await assert.rejects(geminiChat(chat, { model: '', temperature: 0.3, maxTokens: 512 }, quota, auth), (e: unknown) => e instanceof ProviderLimitError && e.retryAfterSec === 37);
  const signedOut = net(() => json({ error: 'Authentication required.' }, 401));
  await assert.rejects(geminiChat(chat, { model: '', temperature: 0.3, maxTokens: 512 }, signedOut, auth), (e: unknown) => e instanceof ProviderError && e.fatal);
});

test('Horde text: anonymous key + Client-Agent, submit then poll until done', async () => {
  let polls = 0;
  const progress: number[] = [];
  const n = net((url, init) => {
    if (url.endsWith('/generate/text/async')) {
      const h = init?.headers as Record<string, string>;
      assert.equal(h.apikey, '0000000000');
      assert.equal(h['Client-Agent'], 'ourstarplaylist:1.0:ourstarplaylist@gmail.com');
      const b = JSON.parse(String(init?.body));
      assert.deepEqual(b.models, ['koboldcpp/Llama-3.2-3B-Instruct']);
      assert.match(b.prompt, /System: You are the helper\.\n\nUser: make it gold\n\nAssistant:$/);
      return json({ id: 'job1', kudos: 0 }, 202);
    }
    if (url.endsWith('/generate/text/status/job1')) {
      polls++;
      if (polls < 3) return json({ done: false, faulted: false, is_possible: true, queue_position: 3 - polls, wait_time: 4, processing: 0 });
      return json({ done: true, generations: [{ text: ' {"final":"Gold it is."}\nUser: more' }] });
    }
    throw new Error(`unexpected ${url}`);
  });
  const text = await hordeChat(chat, { model: 'koboldcpp/Llama-3.2-3B-Instruct', maxTokens: 300, temperature: 0.3, onProgress: (p) => progress.push(p.queuePosition) }, n);
  assert.equal(text, '{"final":"Gold it is."}');
  assert.deepEqual(progress, [2, 1]);
});

test('Horde text: a queue past the limit cancels the job and reports a limit', async () => {
  const n = net((url, init) => {
    if (url.endsWith('/generate/text/async')) return json({ id: 'slow' }, 202);
    if (init?.method === 'DELETE') return json({});
    return json({ done: false, is_possible: true, queue_position: 900, wait_time: 3000 });
  });
  await assert.rejects(hordeChat(chat, { maxTokens: 300, temperature: 0.3, maxWaitMs: 10_000 }, n), (e: unknown) => e instanceof ProviderLimitError && e.provider === 'horde');
  assert.ok(n.calls.some((c) => c.init?.method === 'DELETE' && c.url.endsWith('/generate/text/status/slow')));
  const impossible = net((url) => (url.endsWith('/async') ? json({ id: 'x' }, 202) : json({ done: false, is_possible: false })));
  await assert.rejects(hordeChat(chat, { maxTokens: 100, temperature: 0.3 }, impossible), /no worker/);
});

test('Horde image: submit, check, read the r2 URL, download', async () => {
  let checks = 0;
  const n = net((url) => {
    if (url.endsWith('/generate/async')) return json({ id: 'img1', kudos: 6 }, 202);
    if (url.endsWith('/generate/check/img1')) return json(++checks < 2 ? { done: false, is_possible: true, queue_position: 5, wait_time: 30 } : { done: true });
    if (url.endsWith('/generate/status/img1')) return json({ done: true, generations: [{ img: 'https://example.r2.cloudflarestorage.com/a.webp', censored: false }] });
    if (url.startsWith('https://example.r2')) return new Response(new Uint8Array([1, 2]), { headers: { 'content-type': 'image/webp' } });
    throw new Error(url);
  });
  const b = await hordeImage('neon city', { models: ['AlbedoBase XL 3.1'], width: 1080, height: 1920 }, n);
  assert.equal(b.size, 2);
  const body = JSON.parse(String(n.calls[0].init?.body));
  assert.deepEqual(body.params, { width: 288, height: 512, steps: 20, n: 1 });
  assert.equal(body.r2, true);
  assert.equal(body.nsfw, false);
});

test('Horde model list and chat prompt', async () => {
  const n = net(() => json([{ name: 'koboldcpp/Llama-3.2-3B-Instruct', count: 5, eta: 0, queued: 0 }]));
  const ms = await hordeModels('text', n);
  assert.equal(n.calls[0].url, 'https://aihorde.net/api/v2/status/models?type=text');
  assert.equal(ms[0].workers, 5);
  assert.ok(hordePrompt([{ role: 'system', content: 'S'.repeat(20_000) }, { role: 'user', content: 'hi' }]).length < 9_100);
});
