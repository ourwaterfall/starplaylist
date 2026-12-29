import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import multer from 'multer';
import { createKeylessSttRouter } from './keylessSttRoutes.ts';
import { encodeMp3, looksLikeMp3, parseWav, toMp3 } from './mp3Encode.ts';
import { fetchMoreLyrics, MORE_LYRICS_ORDER } from './moreLyricsSources.ts';
import type { FetchFn } from '../utils/sttLadder.ts';

function wav(seconds: number, rate = 16000): Uint8Array<ArrayBuffer> {
  const n = Math.round(seconds * rate);
  const buf = new Uint8Array(44 + n * 2);
  const dv = new DataView(buf.buffer);
  const w = (o: number, s: string) => [...s].forEach((c, i) => (buf[o + i] = c.charCodeAt(0)));
  w(0, 'RIFF');
  dv.setUint32(4, 36 + n * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  w(36, 'data');
  dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.round(Math.sin((i / rate) * 2 * Math.PI * 440) * 8000), true);
  return buf;
}

test('WAV → MP3 (pure JS encoder): parses the app\'s 16 kHz mono windows', () => {
  const pcm = parseWav(wav(2));
  assert.equal(pcm?.sampleRate, 16000);
  assert.equal(pcm?.channels, 1);
  assert.equal(pcm?.samples.length, 32000);
  const mp3 = encodeMp3(pcm!);
  assert.ok(looksLikeMp3(mp3), 'frame sync');
  assert.ok(mp3.length > 1000 && mp3.length < 40_000, String(mp3.length));
  assert.equal(toMp3(mp3), mp3, 'MP3 passes through');
  assert.equal(toMp3(new Uint8Array([1, 2, 3])), null);
  assert.equal(parseWav(new Uint8Array(10)), null);
});

async function withServer(fetchFn: FetchFn, fn: (base: string) => Promise<void>) {
  const app = express();
  app.use(createKeylessSttRouter({ upload: multer({ storage: multer.memoryStorage() }), fetchFn }));
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    await fn(base);
  } finally {
    srv.close();
  }
}

const post = (base: string, model: string, audio = wav(1), durationSec = 1) => {
  const f = new FormData();
  f.append('audio', new Blob([audio], { type: 'audio/wav' }), 'audio.wav');
  f.append('model', model);
  f.append('durationSec', String(durationSec));
  return fetch(`${base}/api/stt/free`, { method: 'POST', body: f });
};

test('POST /api/stt/free: Cohere through a mocked Space → text-only result; GET lists the outcome', async () => {
  const spaceFetch: FetchFn = async (url) => {
    if (url.endsWith('/upload')) return new Response(JSON.stringify(['/tmp/x.wav']));
    if (url.endsWith('/call/transcribe')) return new Response(JSON.stringify({ event_id: 'e' }));
    return new Response('event: complete\ndata: ["Let me show you how to move."]\n\n');
  };
  await withServer(spaceFetch, async (base) => {
    const r = await post(base, 'hf-cohere-transcribe');
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.result.text, 'Let me show you how to move.');
    assert.equal(j.result.timed, false);
    const s = await (await fetch(`${base}/api/stt/free`)).json();
    const row = s.models.find((m: { model: string }) => m.model === 'hf-cohere-transcribe');
    assert.equal(row.ok, true);
    assert.match(row.reason, /text only/);
  });
});

test('POST /api/stt/free: unknown model 400, quota → 429 + cool-down with the reason', async () => {
  const quota: FetchFn = async (url) => {
    if (url.endsWith('/upload')) return new Response(JSON.stringify(['/tmp/x.wav']));
    if (/\/call\//.test(url) && !/\/call\/[^/]+\/e$/.test(url)) return new Response(JSON.stringify({ event_id: 'e' }));
    return new Response('event: error\ndata: {"error":"You have exceeded your free GPU quota"}\n\n');
  };
  await withServer(quota, async (base) => {
    assert.equal((await post(base, 'nope')).status, 400);
    const r = await post(base, 'hf-fun-asr-nano');
    assert.equal(r.status, 429);
    assert.match((await r.json()).error, /quota/);
    const again = await post(base, 'hf-fun-asr-nano');
    assert.equal(again.status, 429);
    assert.match((await again.json()).error, /cooling down/);
  });
});

test('POST /api/stt/free: Nemotron gets MP3 made from the WAV and returns timed words', async () => {
  let sentType = '';
  let sentMp3 = false;
  const nemo: FetchFn = async (url, init) => {
    if (url.endsWith('/api/demo/session')) return new Response(JSON.stringify({ session: 'disabled', admissionEnabled: false }));
    if (url.includes('/api/karaoke/upload-stream')) {
      sentType = String((init?.headers as Record<string, string>)['Content-Type']);
      const b = new Uint8Array(await new Response(init?.body as BodyInit).arrayBuffer());
      sentMp3 = looksLikeMp3(b);
      return new Response('event: progress\ndata: {"stage":"stems"}\n\nevent: result\ndata: {"words":[{"word":"Let","start":0.6,"end":0.8},{"word":"me","start":0.8,"end":0.95}],"track":{"lyrics":["Let me"]}}\n\n');
    }
    return new Response('{}', { status: 404 });
  };
  await withServer(nemo, async (base) => {
    const r = await post(base, 'nv-nemotron-karaoke', wav(2), 2);
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.equal(j.result.timed, true);
    assert.deepEqual(j.result.words.map((w: { text: string }) => w.text), ['Let', 'me']);
    assert.equal(sentType, 'audio/mpeg');
    assert.ok(sentMp3);
  });
});

test('fetchMoreLyrics: per-source rows, 401 BetterLyrics = not found, 429 cools the source', async () => {
  const calls: string[] = [];
  const f = async (url: string) => {
    calls.push(url);
    if (url.includes('megalobiz')) return new Response('slow down', { status: 429, headers: { 'retry-after': '120' } });
    if (url.includes('betterlyrics')) return new Response('{"error":"API key required"}', { status: 401 });
    if (url.includes('lrcmux')) return new Response(JSON.stringify({ track: { title: 'Cannibal', artist: 'Ke$ha', duration: 194 }, meta: { level: 'word' }, lines: [{ text: 'Rah!', start: 3637 }] }));
    return new Response('not found', { status: 404 });
  };
  const r = await fetchMoreLyrics(f, { title: 'Cannibal', artist: 'Kesha', durationSec: 193 });
  assert.equal(r.found.length, 1);
  assert.equal(r.found[0].source, 'lrcmux-deezer');
  assert.equal(r.tried.length, MORE_LYRICS_ORDER.length);
  const row = (s: string) => r.tried.find((t) => t.source === s)!;
  assert.match(row('megalobiz').reason, /failed: HTTP 429/);
  assert.equal(row('betterlyrics').reason, 'not found');
  assert.match(row('amll').reason, /NetEase/);
  assert.match(row('lrcmux-deezer').reason, /word-synced/);
  const r2 = await fetchMoreLyrics(f, { title: 'Cannibal', artist: 'Kesha' }, { sources: ['megalobiz'] });
  assert.match(r2.tried[0].reason, /cooling down/);
  assert.equal(calls.filter((c) => c.includes('megalobiz')).length, 1, 'no second call while cooling');
});
