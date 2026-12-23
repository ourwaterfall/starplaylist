import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeWav16, toIso639_1, transcribeGeminiTranscribe1, transcribeGroqWhisper, transcribeWhisperx, wavTo16kMonoChunks } from './transcriptionModels.ts';

type Call = { url: string; init?: RequestInit };
function mockFetch(handler: (url: string, init?: RequestInit) => { status?: number; json: unknown; headers?: Record<string, string> }) {
  const calls: Call[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const r = handler(String(url), init);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { 'content-type': 'application/json', ...(r.headers || {}) } });
  }) as unknown as typeof fetch;
  return { f, calls };
}
const wav = encodeWav16(new Float32Array(16000).fill(0.1), 16000);

test('Gemini Transcribe 1: verbatim + word timestamps + custom vocabulary in the request', async () => {
  const { f, calls } = mockFetch(() => ({
    json: { steps: [{ content: [{ type: 'text', text: 'hi there', annotations: [{ type: 'word_info', text: 'hi', start_offset: '0.1s', end_offset: '0.3s' }, { type: 'word_info', text: 'there', start_offset: '0.4s', end_offset: '0.9s' }] }] }] },
  }));
  const t = await transcribeGeminiTranscribe1({ audio: wav, mimeType: 'audio/wav', apiKey: 'k', title: 'Song', artist: 'Band', officialLyrics: 'hi there', language: 'en-US', fetchFn: f });
  assert.equal(t.words.length, 2);
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal((calls[0].init!.headers as Record<string, string>)['x-goog-api-key'], 'k');
  const body = JSON.parse(String(calls[0].init!.body));
  assert.equal(body.model, 'gemini-transcribe-1');
  assert.equal(body.input[0].type, 'audio');
  assert.equal(body.input[0].mime_type, 'audio/wav');
  assert.deepEqual(body.generation_config.transcription_config.mode, { type: 'verbatim', timestamp_granularities: ['word'] });
  assert.deepEqual(body.generation_config.transcription_config.custom_vocabulary.slice(0, 2), ['Song', 'Band']);
  assert.deepEqual(body.generation_config.transcription_config.language_codes, ['en-US']);
});

test('Groq Whisper: multipart with model, verbose_json, word+segment granularities, prompt', async () => {
  const { f, calls } = mockFetch(() => ({ json: { text: 'hi', words: [{ word: 'hi', start: 0.2, end: 0.5 }], segments: [{ start: 0, end: 1, text: 'hi' }] } }));
  const t = await transcribeGroqWhisper({ audio: wav, mimeType: 'audio/wav', apiKey: 'gsk_x', title: 'Song', officialLyrics: 'hi', language: 'en-US', fetchFn: f });
  assert.equal(t.words[0].text, 'hi');
  assert.equal(calls[0].url, 'https://api.groq.com/openai/v1/audio/transcriptions');
  const form = calls[0].init!.body as FormData;
  assert.equal(form.get('model'), 'whisper-large-v3');
  assert.equal(form.get('response_format'), 'verbose_json');
  assert.deepEqual(form.getAll('timestamp_granularities[]'), ['word', 'segment']);
  assert.equal(form.get('language'), 'en');
  assert.match(String(form.get('prompt')), /Song/);
  assert.equal((calls[0].init!.headers as Record<string, string>).Authorization, 'Bearer gsk_x');
});

test('Groq Whisper: a big WAV is shrunk to 16 kHz mono pieces and the times are offset', async () => {
  const big = encodeWav16(new Float32Array(16000 * 4).fill(0.2), 16000);
  const chunks = wavTo16kMonoChunks(big, 16000 * 2 + 44);
  assert.equal(chunks?.length, 4);
  assert.equal(chunks?.[1].offsetSec, 1);
  let n = 0;
  const { f } = mockFetch(() => ({ json: { text: 'x', words: [{ word: `w${n++}`, start: 0.1, end: 0.2 }] } }));
  // (a real >24 MB upload goes through the same chunker; here the small file is sent as one piece)
  const t = await transcribeGroqWhisper({ audio: big, mimeType: 'audio/wav', apiKey: 'k', fetchFn: f });
  assert.equal(t.words.length, 1);
});

test('WhisperX on Replicate: version lookup, upload, prediction with align_output, polling', async () => {
  let polls = 0;
  const { f, calls } = mockFetch((url, init) => {
    if (url.endsWith('/v1/models/victor-upmeet/whisperx')) return { json: { latest_version: { id: 'ver123' } } };
    if (url.endsWith('/v1/files')) return { json: { urls: { get: 'https://api.replicate.com/v1/files/f1/download' } } };
    if (url.endsWith('/v1/predictions') && init?.method === 'POST') return { status: 201, json: { id: 'p1', status: 'starting', urls: { get: 'https://api.replicate.com/v1/predictions/p1' } } };
    polls++;
    return polls < 2
      ? { json: { id: 'p1', status: 'processing', urls: { get: 'https://api.replicate.com/v1/predictions/p1' } } }
      : { json: { id: 'p1', status: 'succeeded', output: { detected_language: 'en', segments: [{ start: 0, end: 1, text: 'hi', words: [{ word: 'hi', start: 0.1, end: 0.6, score: 0.9 }] }] } } };
  });
  delete process.env.REPLICATE_WHISPERX_VERSION;
  const t = await transcribeWhisperx({ audio: wav, mimeType: 'audio/wav', apiKey: 'r8_x', title: 'Song', fetchFn: f, pollMs: 1 });
  assert.equal(t.words[0].text, 'hi');
  const create = calls.find((c) => c.url.endsWith('/v1/predictions') && c.init?.method === 'POST')!;
  const body = JSON.parse(String(create.init!.body));
  assert.equal(body.version, 'ver123');
  assert.equal(body.input.align_output, true);
  assert.equal(body.input.audio_file, 'https://api.replicate.com/v1/files/f1/download');
  assert.match(body.input.initial_prompt, /Song/);
  assert.ok(polls >= 2);
});

test('a provider error surfaces with its status', async () => {
  const { f } = mockFetch(() => ({ status: 401, json: { error: { message: 'Invalid API Key' } } }));
  await assert.rejects(transcribeGroqWhisper({ audio: wav, mimeType: 'audio/wav', apiKey: 'bad', fetchFn: f }), /HTTP 401 — Invalid API Key/);
});

test('OpenRouter Whisper: OpenAI-compatible multipart to OpenRouter, words come back timed', async () => {
  const { transcribeOpenRouterWhisper } = await import('./transcriptionModels.ts');
  const calls: Array<{ url: string; model: unknown }> = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, model: (init.body as FormData).get('model') });
    return new Response(JSON.stringify({ text: 'hello there', words: [{ word: 'hello', start: 0.5, end: 0.9 }, { word: 'there', start: 1, end: 1.4 }], segments: [{ text: 'hello there', start: 0.5, end: 1.4 }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  const t = await transcribeOpenRouterWhisper({ audio: Buffer.from('RIFF'), mimeType: 'audio/wav', apiKey: 'k', fetchFn: f });
  assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/audio/transcriptions');
  assert.equal(calls[0].model, 'openai/whisper-large-v3');
  assert.equal(t.model, 'openrouter-whisper');
  assert.equal(t.words.length, 2);
});

test('toIso639_1 maps 3-letter ISO-639-2 codes to 2-letter codes and drops unknown 3-letter codes', () => {
  assert.equal(toIso639_1('eng'), 'en');
  assert.equal(toIso639_1('en-US'), 'en');
  assert.equal(toIso639_1('fra'), 'fr');
  assert.equal(toIso639_1('tgl'), 'tl');
  assert.equal(toIso639_1('zzz'), '');
  assert.equal(toIso639_1(undefined), '');
});

test('Groq Whisper normalizes eng → en and retries once without language on HTTP 400 unsupported language', async () => {
  let attempt = 0;
  const { f, calls } = mockFetch((_url, init) => {
    attempt++;
    const lang = (init?.body as FormData).get('language');
    if (attempt === 1) {
      assert.equal(lang, 'en');
      return { status: 400, json: { error: { message: 'unsupported language: en' } } };
    }
    assert.equal(lang, null);
    return { json: { text: 'hello world', words: [{ word: 'hello', start: 0.1, end: 0.4 }, { word: 'world', start: 0.5, end: 0.9 }] } };
  });
  const t = await transcribeGroqWhisper({ audio: wav, mimeType: 'audio/wav', apiKey: 'gsk_x', language: 'eng', fetchFn: f });
  assert.equal(calls.length, 2);
  assert.equal(t.words.length, 2);
});
