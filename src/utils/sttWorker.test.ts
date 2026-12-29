/**
 * The Cloudflare Worker (scripts/stt-worker/worker-stt.js) run with a fake Workers AI binding:
 * the model ids it accepts, nova-3 mapping, and vad=0 for songs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

const workerPath = '../../scripts/stt-worker/worker-stt.js';
type WorkerModule = { default: { fetch: (req: Request, env: Record<string, unknown>) => Promise<Response> } };
const load = async () => (await import(workerPath as string)) as WorkerModule;

const wav = () => {
  const b = new Uint8Array(4000);
  b.set([0x52, 0x49, 0x46, 0x46]);
  return b;
};

test('GET lists every model, nova-3 included', async () => {
  const w = await load();
  const r = await w.default.fetch(new Request('https://w.example/'), {});
  const j = (await r.json()) as { models: string[] };
  assert.deepEqual(j.models, ['whisper-large-v3-turbo', 'whisper', 'nova-3']);
});

test('turbo with vad=0 sends vad_filter false; default keeps it on', async () => {
  const w = await load();
  const seen: Array<{ model: string; input: Record<string, unknown> }> = [];
  const env = { RATE_PER_MIN: '0', AI: { run: async (model: string, input: Record<string, unknown>) => (seen.push({ model, input }), { text: 'hi', segments: [] }) } };
  await w.default.fetch(new Request('https://w.example/?model=whisper-large-v3-turbo&vad=0', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav() }), env);
  await w.default.fetch(new Request('https://w.example/', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav() }), env);
  assert.equal(seen[0].model, '@cf/openai/whisper-large-v3-turbo');
  assert.equal(seen[0].input.vad_filter, false);
  assert.equal(seen[1].input.vad_filter, true);
});

test('nova-3: audio as a stream with its content type, keyterms, answer mapped to words', async () => {
  const w = await load();
  let input: Record<string, unknown> = {};
  const env = {
    RATE_PER_MIN: '0',
    AI: {
      run: async (model: string, inp: Record<string, unknown>) => {
        assert.equal(model, '@cf/deepgram/nova-3');
        input = inp;
        return { results: { channels: [{ alternatives: [{ transcript: 'too much', confidence: 0.9, words: [{ word: 'too', punctuated_word: 'Too', start: 1, end: 1.2, confidence: 0.95 }, { word: 'much', start: 1.2, end: 1.6, confidence: 0.85 }] }] }] } };
      },
    },
  };
  const r = await w.default.fetch(new Request('https://w.example/?model=nova-3', { method: 'POST', headers: { 'Content-Type': 'audio/wav', 'X-STT-Keyterms': encodeURIComponent('naughtier,toliver') }, body: wav() }), env);
  const j = (await r.json()) as { ok: boolean; result: { words: Array<{ word: string; confidence: number }> } };
  assert.equal(j.ok, true);
  assert.deepEqual(j.result.words.map((x) => x.word), ['Too', 'much']);
  assert.equal(j.result.words[1].confidence, 0.85);
  const audio = input.audio as { body: unknown; contentType: string };
  assert.equal(audio.contentType, 'audio/wav');
  assert.ok(audio.body && typeof (audio.body as ReadableStream).getReader === 'function');
  assert.equal(input.keyterm, 'naughtier toliver');
});

test('a daily-neuron error from Workers AI becomes a 429 so the app moves on', async () => {
  const w = await load();
  const env = { RATE_PER_MIN: '0', AI: { run: async () => Promise.reject(new Error('3036: account limit of 10000 neurons reached')) } };
  const r = await w.default.fetch(new Request('https://w.example/?model=nova-3', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav() }), env);
  assert.equal(r.status, 429);
});

test('CORS: the AI Studio Cloud Run previews (ais-dev / ais-pre *.run.app) are allowed; other run.app sites are not', async () => {
  const w = await load();
  const env = { RATE_PER_MIN: '0', AI: { run: async () => ({ text: 'hi', segments: [] }) } };
  const post = (origin: string) => w.default.fetch(new Request('https://w.example/', { method: 'POST', headers: { 'Content-Type': 'audio/wav', Origin: origin }, body: wav() }), env);
  for (const o of ['https://ais-dev-oa5iigrwyrrvklpqaag7tk-200078015985.asia-northeast1.run.app', 'https://ais-pre-pdjbx44yuet7q2ha7drzd6-628429809448.asia-east1.run.app']) {
    const r = await post(o);
    assert.equal(r.status, 200, o);
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), o);
  }
  const evil = await post('https://evil-123.us-east1.run.app');
  assert.equal(evil.status, 403);
  // the app's server proxy: no Origin at all
  const proxied = await w.default.fetch(new Request('https://w.example/', { method: 'POST', headers: { 'Content-Type': 'audio/wav', 'X-STT-Client-IP': '1.2.3.4' }, body: wav() }), env);
  assert.equal(proxied.status, 200);
});

test('rate limit: proxied calls (no Origin) are counted per visitor IP', async () => {
  const w = await load();
  const env = { RATE_PER_MIN: '1', AI: { run: async () => ({ text: 'hi', segments: [] }) } };
  const call = (ip: string) => w.default.fetch(new Request('https://w.example/', { method: 'POST', headers: { 'Content-Type': 'audio/wav', 'CF-Connecting-IP': '9.9.9.9', 'X-STT-Client-IP': ip }, body: wav() }), env);
  assert.equal((await call('10.0.0.1')).status, 200);
  assert.equal((await call('10.0.0.2')).status, 200);
  assert.equal((await call('10.0.0.1')).status, 429);
});
