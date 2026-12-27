import test from 'node:test';
import assert from 'node:assert/strict';
import { describeSttFailure, diagnosticsFromError, mergeDiagnostics, summarizeAttempts } from './sttDiagnostics.ts';
import { runSttEnsemble } from './sttRun.ts';
import { SttError, STT_PROXY_ROUTE, workerFetch, type FetchFn } from './sttLadder.ts';
import { cloudflareAdapter } from './sttAdapters.ts';

test('each failure becomes a short plain reason', () => {
  assert.match(describeSttFailure({ kind: 'bad', message: 'Cloudflare whisper-large-v3-turbo refused the audio (403) {"ok":false,"error":"Origin not allowed.","code":"origin"}' }), /not allowed by the Worker \(403 Origin not allowed\)/);
  assert.match(describeSttFailure({ kind: 'network', message: 'Cloudflare whisper could not be reached (Failed to fetch)' }), /CORS/);
  assert.match(describeSttFailure({ kind: 'bad', message: 'Gemini refused the audio (503) {"error":"GEMINI_API_KEY is not set on the server.","code":"no_key"}' }), /no working API key/);
  assert.match(describeSttFailure({ kind: 'rate', message: 'OVH Whisper is rate-limited (429)' }), /429/);
  assert.equal(describeSttFailure({ kind: 'timeout', message: 'x timed out' }), 'timed out');
});

test('summarizeAttempts: one line per provider (its last failure), first-tried order, providers that answered left out', () => {
  const lines = summarizeAttempts([
    { provider: 'gemini', kind: 'rate', message: 'Gemini is rate-limited (429)' },
    { provider: 'cf-whisper-turbo', kind: 'network', message: 'Cloudflare could not be reached (Failed to fetch)' },
    { provider: 'gemini', kind: 'server', message: 'Gemini failed (502) boom' },
    { provider: 'hf-qwen3-asr-demo', kind: 'empty', message: 'no words' },
  ], { okProviders: ['hf-qwen3-asr-demo'] });
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Gemini: .*502/);
  assert.match(lines[1], /^Whisper large-v3-turbo \(Cloudflare\): could not be reached/);
});

test('an ensemble where every model fails throws with every attempt, and the card lines name each one', async () => {
  const fail = (id: string, err: SttError) => ({ id: id as never, transcribe: async () => { throw err; } });
  const err = await runSttEnsemble({
    windows: [{ index: 0, start: 0, end: 10, coreStart: 0, coreEnd: 10 }],
    adapters: [
      fail('gemini', new SttError('bad', 'Gemini refused the audio (503) GEMINI_API_KEY is not set on the server.', { status: 503 })),
      fail('cf-whisper-turbo', new SttError('bad', 'Cloudflare whisper-large-v3-turbo refused the audio (403) Origin not allowed.', { status: 403 })),
      fail('ovh-whisper-turbo', new SttError('rate', 'OVH Whisper is rate-limited (429)', { status: 429 })),
    ],
    parallel: 3,
    prepareWindow: async () => ({ audio: new Blob([new Uint8Array(10)]), mime: 'audio/wav' }),
    promptFor: () => '',
  }).then(() => null, (e) => e);
  assert.ok(err instanceof SttError);
  const lines = diagnosticsFromError(err, 'Free models');
  assert.equal(lines.length, 3);
  assert.match(lines.join('\n'), /Gemini: no working API key/);
  assert.match(lines.join('\n'), /Cloudflare\): this site is not allowed/);
  assert.match(lines.join('\n'), /OVH\): free limit reached/);
  // merged with the server path's line, deduplicated by provider name
  const merged = mergeDiagnostics([lines, ['Gemini (app server): timed out'], lines]);
  assert.equal(merged.length, 4);
});

test('workerFetch: the same-origin proxy is used; a server without it (404 / HTML) falls back to the Worker', async () => {
  const calls: string[] = [];
  const mk = (proxy: 'ok' | '404' | 'html' | 'down'): FetchFn => async (url) => {
    calls.push(url);
    if (url.startsWith(STT_PROXY_ROUTE)) {
      if (proxy === 'down') throw new TypeError('Failed to fetch');
      if (proxy === '404') return new Response('Not found', { status: 404 });
      if (proxy === 'html') return new Response('<html>cookie check</html>', { status: 200, headers: { 'content-type': 'text/html' } });
      return new Response(JSON.stringify({ ok: true, result: { text: 'via proxy', words: [{ word: 'via', start: 0, end: 0.3 }, { word: 'proxy', start: 0.3, end: 0.7 }] } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ ok: true, result: { text: 'direct', words: [{ word: 'direct', start: 0, end: 0.5 }] } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const run = async (mode: 'ok' | '404' | 'html' | 'down') => {
    calls.length = 0;
    const a = cloudflareAdapter('cf-whisper-turbo', { url: STT_PROXY_ROUTE, fetchFn: workerFetch(mk(mode), 'https://worker.example') });
    const t = await a.transcribe({ audio: new Blob([new Uint8Array(10)]), mime: 'audio/wav', prompt: '', durationSec: 5, windowStart: 0 });
    return { text: t.text, calls: calls.slice() };
  };
  const ok = await run('ok');
  assert.equal(ok.text, 'via proxy');
  assert.equal(ok.calls.length, 1);
  assert.match(ok.calls[0], /^\/api\/stt\/cf\?model=whisper-large-v3-turbo&vad=0$/);
  for (const m of ['404', 'html', 'down'] as const) {
    const r = await run(m);
    assert.equal(r.text, 'direct', m);
    assert.equal(r.calls[1], 'https://worker.example?model=whisper-large-v3-turbo&vad=0');
  }
});

test('a saved quality keeps its "tried" list', async () => {
  const { readQualityValue, makeQuality } = await import('./transcribeRescue.ts');
  const q = readQualityValue({ ...makeQuality('lrclib-synced', 'x'), tried: ['Gemini: timed out', 7, ''] });
  assert.deepEqual(q?.tried, ['Gemini: timed out']);
  assert.equal(readQualityValue(makeQuality('partial'))?.tried, undefined);
});
