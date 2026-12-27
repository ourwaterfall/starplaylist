import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import multer from 'multer';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createFreeSttRouter, IpBudget } from './freeSttRoutes.ts';

const fx = (name: string) => readFileSync(new URL(`../utils/__fixtures__/lyrics/${name}`, import.meta.url), 'utf8');

let server: Server;
let base = '';
const geminiCalls: string[] = [];
const outsideCalls: string[] = [];

/** Outside world: the recorded answers of each lyric source. */
async function fakeFetch(url: string): Promise<Response> {
  outsideCalls.push(url);
  const body = url.includes('music.163.com/api/cloudsearch') ? fx(url.includes('type=1006') ? 'netease-lyricsearch.json' : 'netease-cloudsearch.json')
    : url.includes('music.163.com/api/song/lyric') ? fx('netease-lyric.json')
      : url.includes('client_search_cp') ? fx('qq-search.json')
        : url.includes('fcg_query_lyric_new') ? fx('qq-lyric.json')
          : url.includes('itunes.apple.com') ? fx('itunes-search.json')
            : url.includes('api.deezer.com') ? fx('deezer-search.json')
              : url.includes('musicbrainz.org') ? fx('musicbrainz.json')
                : url.includes('krcs.kugou.com') ? fx('kugou-krcs.json')
                  : url.includes('lyrics.kugou.com') ? fx('kugou-download.json')
                    : url.includes('lyrics.ovh') ? fx('lyricsovh.json')
                      : '{}';
  return new Response(body, { status: 200 });
}

before(async () => {
  const app = express();
  app.use(
    createFreeSttRouter({
      upload: multer({ storage: multer.memoryStorage() }),
      fetchFn: fakeFetch,
      hasGeminiKey: () => true,
      listGeminiModels: async () => [{ name: 'models/gemini-3.5-flash-lite', supportedActions: ['generateContent'] }, { name: 'models/gemini-3.1-flash-lite', supportedActions: ['generateContent'] }, { name: 'models/gemini-3.1-pro-preview', supportedActions: ['generateContent'] }],
      geminiGenerate: async ({ model, prompt }) => {
        geminiCalls.push(model);
        if (model === 'gemini-3.5-flash-lite') throw Object.assign(new Error('429 RESOURCE_EXHAUSTED PerDay'), { status: 429 });
        return { text: JSON.stringify({ words: [{ w: 'I', s: 1, e: 1.2 }, { w: 'had', s: 1.2, e: 1.4 }, { w: /phonetic/.test(prompt) ? 'x' : 'idea', s: 1.4, e: 2 }] }), finishReason: 'STOP' };
      },
      uid: async () => null,
      resolveKey: async (name) => (name === 'groq' ? 'gk' : undefined),
      runExistingModel: async (id) => ({ model: id, text: 'hey', words: [{ text: 'hey', start: 0, end: 0.4 }], segments: [] }),
      existingModelKey: { 'groq-whisper': 'groq', deepgram: 'deepgram' },
    })
  );
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      resolve();
    });
  });
});

after(() => server?.close());

const audioForm = (fields: Record<string, string>) => {
  const f = new FormData();
  f.append('audio', new Blob([new Uint8Array(4000)], { type: 'audio/wav' }), 'a.wav');
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};

test('POST /api/stt/gemini rotates past a model at its daily limit and returns timed words', async () => {
  const r = await fetch(`${base}/api/stt/gemini`, { method: 'POST', body: audioForm({ durationSec: '12', mimeType: 'audio/wav' }) });
  assert.equal(r.status, 200);
  const j = (await r.json()) as { model: string; transcript: { words: unknown[] } };
  assert.equal(j.model, 'gemini:gemini-3.1-flash-lite');
  assert.equal(j.transcript.words.length, 3);
  // the 3.5 model now rests until Pacific midnight: the next window goes straight to 3.1
  geminiCalls.length = 0;
  await fetch(`${base}/api/stt/gemini`, { method: 'POST', body: audioForm({ durationSec: '12' }) });
  assert.deepEqual(geminiCalls, ['gemini-3.1-flash-lite']);
});

test('GET /api/stt/status: keys and the Gemini rotation with its limits', async () => {
  const j = (await (await fetch(`${base}/api/stt/status`)).json()) as { keys: Record<string, boolean>; gemini: { models: Array<{ model: string; status: string }> } };
  assert.equal(j.keys.groq, true);
  assert.equal(j.keys.deepgram, false);
  assert.equal(j.keys.MISTRAL_API_KEY, false);
  assert.deepEqual(j.gemini.models.map((m) => `${m.model}:${m.status}`), ['gemini-3.5-flash-lite:limit', 'gemini-3.1-flash-lite:ready']);
});

test('POST /api/stt/model: a keyed model with its key; without it → no_key', async () => {
  const ok = await fetch(`${base}/api/stt/model`, { method: 'POST', body: audioForm({ model: 'groq-whisper' }) });
  assert.equal(ok.status, 200);
  const no = await fetch(`${base}/api/stt/model`, { method: 'POST', body: audioForm({ model: 'deepgram' }) });
  assert.equal(no.status, 503);
  assert.equal(((await no.json()) as { code: string }).code, 'no_key');
  const bad = await fetch(`${base}/api/stt/model`, { method: 'POST', body: audioForm({ model: 'gemini' }) });
  assert.equal(bad.status, 400);
});

test('GET /api/free-lyrics/search: heard words find the song across sources, with synced lyrics; cached after', async () => {
  outsideCalls.length = 0;
  const q = new URLSearchParams({ heard: "cause I had no idea I know that you're drunk", title: 'No Idea', artist: 'Don Toliver' });
  const j = (await (await fetch(`${base}/api/free-lyrics/search?${q}`)).json()) as { hits: Array<{ hit: { title: string; artist: string }; agree: number }>; lyrics: Array<{ source: string; synced: string | null }> };
  assert.equal(j.hits[0].hit.title, 'No Idea');
  assert.equal(j.hits[0].hit.artist, 'Don Toliver');
  assert.ok(j.hits[0].agree >= 3);
  assert.ok(j.lyrics.some((l) => l.source === 'netease' && l.synced));
  assert.ok(j.lyrics.some((l) => l.source === 'kugou'));
  assert.ok(outsideCalls.some((u) => u.includes('type=1006')));
  const n = outsideCalls.length;
  const again = (await (await fetch(`${base}/api/free-lyrics/search?${q}`)).json()) as { cached?: boolean };
  assert.equal(again.cached, true);
  assert.equal(outsideCalls.length, n);
});

test('per-IP budget', () => {
  let t = 0;
  const b = new IpBudget(2, () => t);
  assert.ok(b.take('a') && b.take('a'));
  assert.equal(b.take('a'), false);
  assert.ok(b.take('b'));
  t = 61_000;
  assert.ok(b.take('a'));
});

test('/api/stt/cf proxies raw audio + X-STT headers to the Worker server to server (no Origin), and GET health', async () => {
  const seen: Array<{ url: string; init?: RequestInit }> = [];
  const app = express();
  app.use(express.json({ limit: '2mb' })); // like server.ts: JSON parser in front must not eat audio
  app.use(
    createFreeSttRouter({
      upload: multer({ storage: multer.memoryStorage() }),
      fetchFn: async (url, init) => {
        seen.push({ url, init });
        if (init?.method === 'GET') return new Response(JSON.stringify({ ok: true, service: 'ourstarplaylist-stt', models: ['whisper-large-v3-turbo'] }), { status: 200 });
        // a real Worker takes a moment: the proxy must not abort its own call once the body is read
        await new Promise((r) => setTimeout(r, 50));
        if (init?.signal?.aborted) throw new Error('aborted by the proxy');
        return new Response(JSON.stringify({ ok: true, model: 'whisper-large-v3-turbo', result: { text: 'hey', words: [{ word: 'hey', start: 0, end: 0.4 }] } }), { status: 200 });
      },
      sttWorkerUrl: 'https://worker.example/',
      hasGeminiKey: () => false,
      listGeminiModels: async () => [],
      geminiGenerate: async () => ({ text: '' }),
      uid: async () => null,
      resolveKey: async () => undefined,
      runExistingModel: async (id) => ({ model: id, text: '', words: [], segments: [] }),
      existingModelKey: {},
    })
  );
  const srv = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const b = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const audio = new Uint8Array(3000).fill(7);
    const r = await fetch(`${b}/api/stt/cf?model=whisper-large-v3-turbo&vad=0&language=en&evil=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav', 'X-STT-Prompt': encodeURIComponent('Bad Romance, Lady Gaga'), Origin: 'https://ais-dev-abc-123.us-east1.run.app' },
      body: audio,
    });
    assert.equal(r.status, 200);
    const j = (await r.json()) as { ok: boolean; result: { text: string } };
    assert.equal(j.result.text, 'hey');
    const call = seen.find((c) => c.init?.method === 'POST')!;
    assert.equal(call.url, 'https://worker.example?model=whisper-large-v3-turbo&language=en&vad=0');
    const h = call.init!.headers as Record<string, string>;
    assert.equal(h['content-type'], 'audio/wav');
    assert.equal(decodeURIComponent(h['x-stt-prompt']), 'Bad Romance, Lady Gaga');
    assert.equal(h.origin, undefined, 'no Origin upstream: the Worker allow-list does not apply');
    assert.equal((call.init!.body as Uint8Array).length, 3000);
    const g = await fetch(`${b}/api/stt/cf`);
    assert.deepEqual(((await g.json()) as { models: string[] }).models, ['whisper-large-v3-turbo']);
    const empty = await fetch(`${b}/api/stt/cf`, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: new Uint8Array(0) });
    assert.equal(empty.status, 400);
  } finally {
    srv.close();
  }
});
