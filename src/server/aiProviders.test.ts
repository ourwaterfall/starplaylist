/**
 * Free AI providers (Cloudflare Workers AI, Groq) and the fallback chain, on mocked HTTP only:
 * no real keys exist in CI, so the live request/response shapes come from the providers' docs
 * (developers.cloudflare.com/workers-ai, console.groq.com/docs) as of Dec 2026.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AllProvidersFailedError,
  classifyProviderError,
  cloudflarePieces,
  guardGeminiClient,
  nextUtcMidnight,
  parseDurationMs,
  ProviderError,
  ProviderHealth,
  providerStatusRows,
  resetFromAnswer,
  runChain,
  testSampleWav,
  textWithFallback,
  transcribeCloudflareWhisper,
  transcribeGroqChain,
} from './aiProviders.ts';
import { encodeWav16 } from './transcriptionModels.ts';
import { dropRepeatLoops } from '../utils/whisperHallucination.ts';

type Reply = { status?: number; json: unknown; headers?: Record<string, string> };
function mockFetch(handler: (url: string, init: RequestInit | undefined, n: number) => Reply) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const r = handler(String(url), init, calls.length);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { 'content-type': 'application/json', ...(r.headers || {}) } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const creds = { accountId: '0123456789abcdef0123456789abcdef', token: 'cf_token_abcdefghijklmnopqrstuvwxyz' };
const wav2s = encodeWav16(new Float32Array(32000).fill(0.05), 16000);
const cfOk = (words: Array<[string, number, number]>, extra: Record<string, unknown> = {}) => ({
  success: true,
  errors: [],
  result: {
    text: words.map((w) => w[0]).join(' '),
    transcription_info: { language: 'en', duration: 2 },
    segments: [{ start: words[0]?.[1] ?? 0, end: words.at(-1)?.[2] ?? 0, text: words.map((w) => w[0]).join(' '), no_speech_prob: 0.01, avg_logprob: -0.2, compression_ratio: 1.2, words: words.map(([word, start, end]) => ({ word, start, end })) }],
    ...extra,
  },
});

/* ------------------------------------------- Cloudflare ------------------------------------- */

test('Cloudflare Whisper: REST url, bearer token, base64 audio, anti-hallucination options, word timestamps, neuron estimate', async () => {
  const health = new ProviderHealth();
  const { f, calls } = mockFetch(() => ({ json: cfOk([['hello', 0.2, 0.5], ['world', 0.6, 1.1]]) }));
  const t = await transcribeCloudflareWhisper({ audio: wav2s, mimeType: 'audio/wav', creds, title: 'Song', officialLyrics: 'hello world', language: 'en-US', fetchFn: f, health });
  assert.equal(calls[0].url, `https://api.cloudflare.com/client/v4/accounts/${creds.accountId}/ai/run/@cf/openai/whisper-large-v3-turbo`);
  assert.equal((calls[0].init!.headers as Record<string, string>).Authorization, `Bearer ${creds.token}`);
  const body = JSON.parse(String(calls[0].init!.body));
  assert.equal(Buffer.from(body.audio, 'base64').length, wav2s.length);
  assert.equal(body.language, 'en');
  assert.equal(body.condition_on_previous_text, false);
  assert.match(body.initial_prompt, /Song/);
  assert.deepEqual(t.words.map((w) => [w.text, w.start]), [['hello', 0.2], ['world', 0.6]]);
  assert.equal(t.model, 'cloudflare-whisper');
  const q = health.snapshot().quota.cloudflare;
  assert.ok(q && q.dailyLimit === 10000 && Math.abs((q.usedToday || 0) - 1.55) < 0.05, JSON.stringify(q));
});

test('Cloudflare Whisper: daily free allocation used up (429 / code 4006) → quota until 00:00 UTC', async () => {
  const { f } = mockFetch(() => ({ status: 429, json: { success: false, errors: [{ code: 4006, message: 'you have used up your daily free allocation of 10,000 neurons, please upgrade to Cloudflare\'s Workers Paid plan' }] } }));
  await assert.rejects(transcribeCloudflareWhisper({ audio: wav2s, mimeType: 'audio/wav', creds, fetchFn: f, health: new ProviderHealth() }), (err: unknown) => {
    assert.ok(err instanceof ProviderError);
    assert.equal(err.kind, 'quota');
    assert.equal(err.resetAt, nextUtcMidnight());
    return true;
  });
});

test('Cloudflare Whisper: bad token (401 / 10000 Authentication error) → bad_key', async () => {
  const { f } = mockFetch(() => ({ status: 401, json: { success: false, errors: [{ code: 10000, message: 'Authentication error' }] } }));
  await assert.rejects(transcribeCloudflareWhisper({ audio: wav2s, mimeType: 'audio/wav', creds, fetchFn: f, health: new ProviderHealth() }), (e: unknown) => e instanceof ProviderError && e.kind === 'bad_key');
});

test('Cloudflare Whisper: oversized WAV is cut into ≤ 6 MB 16 kHz mono pieces, word times offset per piece', async () => {
  const big = encodeWav16(new Float32Array(16000 * 200).fill(0.05), 16000); // 200 s ≈ 6.4 MB
  const pieces = cloudflarePieces(big, 'audio/wav');
  assert.equal(pieces.length, 2);
  assert.ok(pieces.every((p) => p.audio.length <= 6 * 1024 * 1024));
  const { f, calls } = mockFetch(() => ({ json: cfOk([['la', 1, 1.4]]) }));
  const t = await transcribeCloudflareWhisper({ audio: big, mimeType: 'audio/wav', creds, fetchFn: f, health: new ProviderHealth() });
  assert.equal(calls.length, 2);
  assert.equal(t.words.length, 2);
  assert.equal(t.words[0].start, 1);
  assert.ok(Math.abs(t.words[1].start - (1 + pieces[1].offsetSec)) < 1e-6);
});

test('Cloudflare Whisper: oversized non-WAV → too_large (the chain moves on, nothing sent)', () => {
  assert.throws(() => cloudflarePieces(Buffer.alloc(7 * 1024 * 1024), 'audio/mpeg', 'song.mp3'), (e: unknown) => e instanceof ProviderError && e.kind === 'too_large');
});

test('Cloudflare Whisper: hallucinated captions and silent segments are dropped; nothing left → no_words', async () => {
  const { f } = mockFetch(() => ({
    json: {
      success: true,
      result: { text: 'Thanks for watching!', segments: [{ start: 0, end: 2, text: ' Thanks for watching!', no_speech_prob: 0.9, avg_logprob: -1.2, words: [{ word: 'Thanks', start: 0, end: 0.5 }, { word: 'for', start: 0.5, end: 0.7 }, { word: 'watching!', start: 0.7, end: 1.2 }] }] },
    },
  }));
  await assert.rejects(transcribeCloudflareWhisper({ audio: wav2s, mimeType: 'audio/wav', creds, fetchFn: f, health: new ProviderHealth() }), (e: unknown) => e instanceof ProviderError && e.kind === 'no_words');
});

/* ---------------------------------------------- Groq ---------------------------------------- */

const groqOk = { text: 'hi', words: [{ word: 'hi', start: 0.2, end: 0.5 }], segments: [{ start: 0, end: 1, text: 'hi' }] };

test('Groq: whisper-large-v3 answers; remaining-quota headers are recorded', async () => {
  const health = new ProviderHealth();
  const { f, calls } = mockFetch(() => ({ json: groqOk, headers: { 'x-ratelimit-remaining-requests': '87', 'x-ratelimit-remaining-audio-seconds': '6900' } }));
  const t = await transcribeGroqChain({ audio: wav2s, mimeType: 'audio/wav', apiKey: 'gsk_test_key_123456789012', fetchFn: f, health });
  assert.equal(t.groqModel, 'whisper-large-v3');
  assert.equal((calls[0].init!.body as FormData).get('model'), 'whisper-large-v3');
  const q = Object.entries(health.snapshot().quota).find(([k]) => k.startsWith('groq:'))?.[1];
  assert.deepEqual(q?.remaining, { requests: '87', 'audio-seconds': '6900' });
});

test('Groq: 429 on v3 → turbo at once (no sleep, no identical retry), v3 remembered until its reset', async () => {
  const health = new ProviderHealth();
  const { f, calls } = mockFetch((_u, init) => {
    const model = (init!.body as FormData).get('model');
    if (model === 'whisper-large-v3') return { status: 429, json: { error: { message: 'Rate limit reached for model `whisper-large-v3` on audio seconds per hour (ASH): Limit 1800, Used 1795. Please try again in 1m30s.' } }, headers: { 'retry-after': '90' } };
    return { json: groqOk };
  });
  const t0 = Date.now();
  const t = await transcribeGroqChain({ audio: wav2s, mimeType: 'audio/wav', apiKey: 'gsk_test_key_123456789012', fetchFn: f, health });
  assert.ok(Date.now() - t0 < 1500, 'no backoff sleep');
  assert.equal(t.groqModel, 'whisper-large-v3-turbo');
  assert.deepEqual(calls.map((c) => (c.init!.body as FormData).get('model')), ['whisper-large-v3', 'whisper-large-v3-turbo']);
  const ex = Object.entries(health.snapshot().exhausted).find(([k]) => k.endsWith(':whisper-large-v3'))?.[1];
  assert.ok(ex && ex.until - Date.now() > 85_000 && ex.until - Date.now() <= 90_500, JSON.stringify(ex));
  // next song: v3 is skipped without a call
  const again = mockFetch(() => ({ json: groqOk }));
  await transcribeGroqChain({ audio: wav2s, mimeType: 'audio/wav', apiKey: 'gsk_test_key_123456789012', fetchFn: again.f, health });
  assert.deepEqual(again.calls.map((c) => (c.init!.body as FormData).get('model')), ['whisper-large-v3-turbo']);
});

test('Groq: daily cap on both models → one quota error with the earliest reset', async () => {
  const health = new ProviderHealth();
  const { f } = mockFetch(() => ({ status: 429, json: { error: { message: 'Rate limit reached on audio seconds per day (ASD): Limit 7200, Used 7200. Please try again in 7m12s.' } } }));
  await assert.rejects(transcribeGroqChain({ audio: wav2s, mimeType: 'audio/wav', apiKey: 'gsk_test_key_123456789012', fetchFn: f, health }), (e: unknown) => {
    assert.ok(e instanceof ProviderError);
    assert.equal(e.kind, 'quota');
    assert.ok(e.resetAt && Math.abs(e.resetAt - (Date.now() + 432_000)) < 3000);
    return true;
  });
});

test('Groq: refused key → bad_key; billing → billing', async () => {
  const bad = mockFetch(() => ({ status: 401, json: { error: { message: 'Invalid API Key' } } }));
  await assert.rejects(transcribeGroqChain({ audio: wav2s, mimeType: 'audio/wav', apiKey: 'gsk_bad_key_000000000000', fetchFn: bad.f, health: new ProviderHealth() }), (e: unknown) => e instanceof ProviderError && e.kind === 'bad_key');
  assert.equal(bad.calls.length, 1, 'a refused key is not tried again on the turbo model');
  const billing = mockFetch(() => ({ status: 402, json: { error: { message: 'Payment required: insufficient balance' } } }));
  await assert.rejects(transcribeGroqChain({ audio: wav2s, mimeType: 'audio/wav', apiKey: 'gsk_bill_key_00000000000', fetchFn: billing.f, health: new ProviderHealth() }), (e: unknown) => e instanceof ProviderError && e.kind === 'billing');
  assert.equal(billing.calls.length, 1);
});

/* --------------------------------------- Classification ------------------------------------- */

test('errors: Gemini "prepayment credits are depleted" is billing; quota / 429 / 5xx / timeouts sorted', () => {
  assert.equal(classifyProviderError(new Error('Your Gemini API prepayment credits are depleted. Add billing funds…')).kind, 'billing');
  assert.equal(classifyProviderError(Object.assign(new Error('x'), { status: 402 })).kind, 'billing');
  assert.equal(classifyProviderError(new Error('429 RESOURCE_EXHAUSTED quota exceeded')).kind, 'quota');
  assert.equal(classifyProviderError(Object.assign(new Error('Too Many Requests'), { status: 429 })).kind, 'rate_limit');
  assert.equal(classifyProviderError(Object.assign(new Error('boom'), { status: 503 })).kind, 'server');
  assert.equal(classifyProviderError(new Error('Groq timed out after 120 s')).kind, 'timeout');
  assert.equal(classifyProviderError(new Error('API_KEY_INVALID')).kind, 'bad_key');
  assert.equal(parseDurationMs('7m12.5s'), 432_500);
  assert.equal(parseDurationMs('2h3m'), 7_380_000);
  assert.equal(parseDurationMs('450ms'), 450);
  assert.equal(parseDurationMs('17'), 17_000);
  const h = new Headers({ 'x-ratelimit-reset-requests': '2m59.56s' });
  assert.equal(resetFromAnswer(h, '', 0), 179_560);
});

/* --------------------------------------------- Chain ---------------------------------------- */

test('chain: default order, missing key skipped without a call, failures fall through at once and are remembered until reset', async () => {
  let now = 1_000_000;
  const health = new ProviderHealth(() => now);
  const ran: string[] = [];
  const steps = (cfFails: boolean) => [
    { id: 'cloudflare-whisper', label: 'Cloudflare', configured: true, run: async () => (ran.push('cf'), cfFails ? Promise.reject(new ProviderError('neurons', 'quota', 429, now + 3600_000)) : 'cf') },
    { id: 'groq-whisper', label: 'Groq', configured: false, run: async () => (ran.push('groq'), 'groq') },
    { id: 'gemini', label: 'Gemini', configured: true, run: async () => (ran.push('gemini'), 'gemini') },
  ];
  const r1 = await runChain(steps(true), { health });
  assert.equal(r1.provider, 'gemini');
  assert.deepEqual(ran, ['cf', 'gemini']);
  assert.deepEqual(r1.attempts.map((a) => [a.id, a.outcome]), [['cloudflare-whisper', 'failed'], ['groq-whisper', 'skipped'], ['gemini', 'ok']]);
  assert.equal(r1.attempts[1].reason, 'no key set');
  ran.length = 0;
  const r2 = await runChain(steps(false), { health });
  assert.equal(r2.provider, 'gemini', 'Cloudflare is remembered as out of quota');
  assert.deepEqual(ran, ['gemini']);
  assert.match(r2.attempts[0].reason || '', /free quota used up until/);
  now += 3600_001;
  ran.length = 0;
  const r3 = await runChain(steps(false), { health });
  assert.equal(r3.provider, 'cloudflare-whisper', 'tried again after its reset');
});

test('chain: everything out → AllProvidersFailedError naming each provider and why', async () => {
  const health = new ProviderHealth();
  await assert.rejects(
    runChain(
      [
        { id: 'a', label: 'Cloudflare', configured: true, run: async () => Promise.reject(Object.assign(new Error('Your Gemini API prepayment credits are depleted'), { status: 402 })) },
        { id: 'b', label: 'Groq', configured: false, run: async () => 'x' },
      ],
      { health }
    ),
    (e: unknown) => e instanceof AllProvidersFailedError && /Cloudflare failed \(no credit left/.test(e.message) && /Groq skipped \(no key set\)/.test(e.message)
  );
});

test('text chain: Cloudflare gpt-oss out of neurons → Groq gpt-oss answers; Gemini not called', async () => {
  const health = new ProviderHealth();
  let geminiCalled = false;
  const { f, calls } = mockFetch((url) => {
    if (url.includes('cloudflare.com')) return { status: 429, json: { success: false, errors: [{ code: 4006, message: 'you have used up your daily free allocation of 10,000 neurons' }] } };
    return { json: { choices: [{ message: { content: '{"complete":true,"issues":[]}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } } };
  });
  const r = await textWithFallback(
    { system: 's', prompt: 'p', json: true, fetchFn: f },
    { cloudflare: creds, groq: 'gsk_test_key_123456789012', gemini: async () => ((geminiCalled = true), '{}') },
    { health }
  );
  assert.equal(r.text, '{"complete":true,"issues":[]}');
  assert.match(r.label, /Groq gpt-oss-120b/);
  assert.equal(geminiCalled, false);
  // one Cloudflare call only: its second model shares the same (now exhausted) neuron budget
  assert.equal(calls.filter((c) => c.url.includes('cloudflare.com')).length, 1);
  assert.equal(calls[0].url, `https://api.cloudflare.com/client/v4/accounts/${creds.accountId}/ai/v1/chat/completions`);
  const body = JSON.parse(String(calls[0].init!.body));
  assert.equal(body.model, '@cf/openai/gpt-oss-120b');
  assert.equal(calls[1].url, 'https://api.groq.com/openai/v1/chat/completions');
});

test('Gemini guard: credits depleted once → later calls fail at once without reaching Gemini', async () => {
  const health = new ProviderHealth();
  let calls = 0;
  const client = {
    interactions: {
      create: async () => {
        calls++;
        throw Object.assign(new Error('Your Gemini API prepayment credits are depleted.'), { status: 429 });
      },
    },
    models: { generateContent: async () => ((calls++), { text: 'ok' }) },
  };
  guardGeminiClient(client, health);
  await assert.rejects(client.interactions.create(), /prepayment credits/);
  await assert.rejects(client.interactions.create(), /Gemini skipped: .*prepayment credits/);
  await assert.rejects(client.models.generateContent(), /Gemini skipped/);
  assert.equal(calls, 1);
  assert.ok(health.isExhausted('gemini'));
});

test('status rows: chain order, configured flags, paused provider with its reset', () => {
  const health = new ProviderHealth();
  health.markExhausted('cloudflare-whisper:abc', Date.now() + 60_000, 'quota', 'neurons');
  const rows = providerStatusRows({ cloudflare: true, cloudflareTag: 'abc', groq: false, groqTag: 'nokey', gemini: true, health });
  assert.deepEqual(rows.map((r) => r.id), ['cloudflare', 'groq', 'gemini', 'local-whisper']);
  assert.equal(rows[0].exhausted?.kind, 'quota');
  assert.equal(rows[1].configured, false);
  assert.equal(rows[3].configured, true);
});

test('test sample: a valid 2 s 16 kHz mono WAV', () => {
  const w = testSampleWav(2);
  assert.equal(w.toString('ascii', 0, 4), 'RIFF');
  assert.equal(w.length, 44 + 2 * 32000);
});

/* --------------------------------------- Hallucination -------------------------------------- */

const timed = (texts: string[], step = 0.4, start = 0) => texts.map((text, i) => ({ text, start: start + i * step, end: start + i * step + step * 0.9 }));

test('repeat loops: Whisper writing one word 20 times is cut; the song\'s own repeats are kept', () => {
  const loop = timed(['I', 'love', 'you', ...Array(20).fill('yeah')]);
  assert.equal(dropRepeatLoops(loop).length, 3 + 6);
  // the official lyrics repeat "baby" 5 times: all 5 (plus ad-lib slack) stay
  const song = timed(['baby', 'baby', 'baby', 'baby', 'baby', 'oh']);
  assert.equal(dropRepeatLoops(song, { officialLyrics: 'baby baby baby baby baby oh' }).length, 6);
  // a phrase loop beyond the lyrics' count is cut to the count + slack
  const phrase = timed(Array(10).fill(['go', 'on']).flat());
  assert.equal(dropRepeatLoops(phrase, { officialLyrics: 'go on go on' }).length, 8);
  // squeezed into impossibly short words: only the first copy stays
  const squeezed = timed(Array(8).fill('na'), 0.03);
  assert.equal(dropRepeatLoops(squeezed).length, 1);
});
