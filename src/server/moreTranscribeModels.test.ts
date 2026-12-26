/**
 * More transcription models (2026-12-25): Groq large-v3-turbo, Cohere Transcribe 2, Hugging Face
 * Inference Providers and the user's own GPU server - requests checked on mocked HTTP.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeWav16, transcribeCohere, transcribeGpuServer, transcribeGroqWhisperTurbo, transcribeHuggingFace } from './transcriptionModels.ts';
import { maskKey } from './apiKeys.ts';

type Call = { url: string; init?: RequestInit };
function mockFetch(handler: (url: string, init: RequestInit | undefined, n: number) => { status?: number; json: unknown; headers?: Record<string, string> }) {
  const calls: Call[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const r = handler(String(url), init, calls.length - 1);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { 'content-type': 'application/json', ...(r.headers || {}) } });
  }) as unknown as typeof fetch;
  return { f, calls };
}
const wav = encodeWav16(new Float32Array(16000).fill(0.1), 16000);
const verbose = { text: 'hi there', words: [{ word: 'hi', start: 0.1, end: 0.3 }, { word: 'there', start: 0.4, end: 0.9 }] };

test('Groq turbo: whisper-large-v3-turbo on the Groq endpoint, its own model tag', async () => {
  const { f, calls } = mockFetch(() => ({ json: verbose }));
  const t = await transcribeGroqWhisperTurbo({ audio: wav, mimeType: 'audio/wav', apiKey: 'gsk_x', fetchFn: f });
  assert.equal(t.model, 'groq-whisper-turbo');
  assert.equal(calls[0].url, 'https://api.groq.com/openai/v1/audio/transcriptions');
  assert.equal((calls[0].init!.body as FormData).get('model'), 'whisper-large-v3-turbo');
});

test('Groq: a used-up quota (long retry-after) is not waited on - it fails at once so the next free model runs', async () => {
  const { f, calls } = mockFetch(() => ({ status: 429, json: { error: { message: 'Rate limit reached' } }, headers: { 'retry-after': '3600' } }));
  await assert.rejects(transcribeGroqWhisperTurbo({ audio: wav, mimeType: 'audio/wav', apiKey: 'k', fetchFn: f }), (e: Error & { status?: number }) => e.status === 429);
  assert.equal(calls.length, 1);
});

test('Cohere Transcribe 2: cohere-transcribe-2.0, verbose_json + word timestamps, language auto, verbatim, no Whisper prompt', async () => {
  const { f, calls } = mockFetch(() => ({ json: { ...verbose, language: 'en', segments: [] } }));
  const t = await transcribeCohere({ audio: wav, mimeType: 'audio/wav', apiKey: 'co_key', title: 'Song', officialLyrics: 'hi there', fetchFn: f });
  assert.deepEqual(t.words.map((w) => w.text), ['hi', 'there']);
  assert.equal(t.model, 'cohere-transcribe');
  assert.equal(calls[0].url, 'https://api.cohere.com/v2/audio/transcriptions');
  const form = calls[0].init!.body as FormData;
  assert.equal(form.get('model'), 'cohere-transcribe-2.0');
  assert.equal(form.get('response_format'), 'verbose_json');
  assert.deepEqual(form.getAll('timestamp_granularities[]'), ['word']);
  assert.equal(form.get('language'), 'auto');
  assert.equal(form.get('transcript_mode'), 'verbatim');
  assert.equal(form.get('prompt'), null);
  assert.equal((calls[0].init!.headers as Record<string, string>).Authorization, 'Bearer co_key');
  // a known language goes as ISO-639-1
  const m2 = mockFetch(() => ({ json: verbose }));
  await transcribeCohere({ audio: wav, mimeType: 'audio/wav', apiKey: 'k', language: 'es-MX', fetchFn: m2.f });
  assert.equal((m2.calls[0].init!.body as FormData).get('language'), 'es');
});

test('Cohere: an m4a upload is refused before any request (the endpoint takes flac / mp3 / ogg / wav)', async () => {
  const { f, calls } = mockFetch(() => ({ json: verbose }));
  await assert.rejects(transcribeCohere({ audio: wav, mimeType: 'audio/mp4', fileName: 'song.m4a', apiKey: 'k', fetchFn: f }), /FLAC, MP3, OGG or WAV/);
  assert.equal(calls.length, 0);
});

test('Hugging Face: OpenAI-compatible router with the model id; a 400 retries once with the bare form', async () => {
  const { f, calls } = mockFetch((_u, _i, n) => (n === 0 ? { status: 400, json: { error: 'unsupported parameter: prompt' } } : { json: { text: 'hi', segments: [{ start: 0, end: 1, text: 'hi there' }] } }));
  const t = await transcribeHuggingFace({ audio: wav, mimeType: 'audio/wav', apiKey: 'hf_abc', title: 'Song', fetchFn: f }, 'hf-whisper-large-v3-turbo');
  assert.equal(calls[0].url, 'https://router.huggingface.co/v1/audio/transcriptions');
  assert.equal((calls[0].init!.body as FormData).get('model'), 'openai/whisper-large-v3-turbo');
  assert.ok((calls[0].init!.body as FormData).get('prompt'));
  const bare = calls[1].init!.body as FormData;
  assert.equal(bare.get('prompt'), null);
  assert.deepEqual(bare.getAll('timestamp_granularities[]'), ['word']);
  // only segment times → words spread over the segment
  assert.deepEqual(t.words.map((w) => w.text), ['hi', 'there']);
  assert.equal(t.model, 'hf-whisper-large-v3-turbo');
});

test('Hugging Face: a provider that returns text without any times fails (→ next free model)', async () => {
  const { f } = mockFetch(() => ({ json: { text: 'hi there' } }));
  await assert.rejects(transcribeHuggingFace({ audio: wav, mimeType: 'audio/wav', apiKey: 'hf_abc', fetchFn: f }, 'hf-parakeet'), /no word timestamps/);
});

test('My GPU server: POST <url>/v1/<route> with the token, audio, language, prompt and lyrics', async () => {
  const { f, calls } = mockFetch(() => ({ json: { model: 'gpu-whisper', words: [{ text: 'hi', start: 0.1, end: 0.3 }], segments: [] } }));
  const t = await transcribeGpuServer({ audio: wav, mimeType: 'audio/wav', apiKey: 'https://me--cadence-stt-web.modal.run/ tok_12345678', title: 'Song', officialLyrics: '[Verse]\nhi there', language: 'en-US', fetchFn: f }, 'gpu-whisper');
  assert.equal(t.words[0].text, 'hi');
  assert.equal(calls[0].url, 'https://me--cadence-stt-web.modal.run/v1/whisper');
  assert.equal((calls[0].init!.headers as Record<string, string>).Authorization, 'Bearer tok_12345678');
  const form = calls[0].init!.body as FormData;
  assert.equal(form.get('language'), 'en');
  assert.match(String(form.get('prompt')), /Song/);
  assert.equal(form.get('lyrics'), 'hi there');
});

test('My GPU server: align needs the official lyrics and sends no Whisper prompt; a bad STT_SERVER is explained', async () => {
  const { f, calls } = mockFetch(() => ({ json: { words: [{ text: 'Hi', start: 0.1, end: 0.3 }] } }));
  await assert.rejects(transcribeGpuServer({ audio: wav, mimeType: 'audio/wav', apiKey: 'https://x.modal.run t', fetchFn: f }, 'gpu-align'), /official lyrics/);
  assert.equal(calls.length, 0);
  await transcribeGpuServer({ audio: wav, mimeType: 'audio/wav', apiKey: 'https://x.modal.run t', officialLyrics: 'Hi', title: 'S', fetchFn: f }, 'gpu-align');
  assert.equal(calls[0].url, 'https://x.modal.run/v1/align');
  assert.equal((calls[0].init!.body as FormData).get('prompt'), null);
  await assert.rejects(transcribeGpuServer({ audio: wav, mimeType: 'audio/wav', apiKey: 'not a url', fetchFn: f }, 'gpu-whisper'), /STT_SERVER/);
});

test('API key preview: the GPU server shows its host, never the token', () => {
  assert.equal(maskKey('https://me--cadence-stt-web.modal.run tok_abcdefgh1234'), 'me--cadence-stt-web.modal.run · token …1234');
  assert.equal(maskKey('gsk_abcdefghijklmnop1234'), 'gsk_…1234');
});
