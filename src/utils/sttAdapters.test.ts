import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cleanAsrText,
  cloudflareAdapter,
  gradioRun,
  isUntimed,
  keytermsFromPrompt,
  parseCloudflareAny,
  parseDataframeSegments,
  parseGradioSse,
  parseTimestampJson,
  parseWordTimesText,
  SPACE_SPECS,
  spaceHost,
  textOnlyTranscript,
  vocalStemUrl,
} from './sttAdapters.ts';
import { cleanSttTranscript, SttError } from './sttLadder.ts';

const fx = (name: string) => readFileSync(new URL(`./__fixtures__/stt/${name}`, import.meta.url), 'utf8');
const fxJson = (name: string) => JSON.parse(fx(name));

test('Cloudflare turbo answer (recorded on the isolated vocals of the test song) → timed words', () => {
  const t = parseCloudflareAny(fxJson('cf-whisper-large-v3-turbo-vocals.json'), 'cf-whisper-turbo');
  assert.equal(t.model, 'cf-whisper-turbo');
  assert.ok(t.words.length >= 30);
  assert.equal(t.words[0].text, 'I');
  assert.ok(t.words.every((w) => w.end >= w.start));
  assert.match(t.text, /too much/i);
});

test('Cloudflare turbo with its VAD on heard only "Oh" on the full mix (why the app sends vad=0)', () => {
  const t = parseCloudflareAny(fxJson('cf-whisper-large-v3-turbo.json'), 'cf-whisper-turbo');
  assert.ok(t.words.length <= 2);
});

test('the original Whisper loops on music; the hallucination cleaner collapses the loop', () => {
  const t = parseCloudflareAny(fxJson('cf-whisper-loop.json'), 'cf-whisper');
  assert.ok(t.words.length >= 30);
  const clean = cleanSttTranscript(t, 12.7);
  assert.ok(clean.words.length <= t.words.length / 2, `${clean.words.length} of ${t.words.length}`);
});

test('nova-3 (mapped by the Worker, or raw Deepgram) → words with confidence', () => {
  const mapped = parseCloudflareAny({ ok: true, result: { text: 'feeling like I did too much', words: [{ word: 'feeling', start: 0.5, end: 0.9, confidence: 0.91 }, { word: 'like', start: 0.9, end: 1.1, confidence: 0.8 }] } }, 'cf-nova-3');
  assert.equal(mapped.words.length, 2);
  assert.equal(mapped.words[0].confidence, 0.91);
  const raw = parseCloudflareAny({ ok: true, result: { results: { channels: [{ alternatives: [{ transcript: 'let us party', words: [{ word: 'let', punctuated_word: 'Let', start: 1, end: 1.2, confidence: 0.7 }] }] }] } } }, 'cf-nova-3');
  assert.equal(raw.words[0].text, 'Let');
});

test('cloudflare adapter asks the Worker with vad=0, the model name and no keyterms for nova-3 (Workers AI refuses them: 400 8007)', async () => {
  const seen: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchFn = async (url: string, init: RequestInit) => {
    seen.push({ url, headers: init.headers as Record<string, string> });
    return new Response(JSON.stringify({ ok: true, result: { text: 'hi there', words: [{ word: 'hi', start: 0, end: 0.3 }, { word: 'there', start: 0.3, end: 0.7 }] } }), { status: 200 });
  };
  const a = cloudflareAdapter('cf-nova-3', { url: 'https://w.example', fetchFn });
  const t = await a.transcribe({ audio: new Blob([new Uint8Array(2000)]), mime: 'audio/wav', prompt: 'No Idea Don Toliver naughtier', durationSec: 10, windowStart: 0 });
  assert.equal(t.words.length, 2);
  assert.match(seen[0].url, /model=nova-3/);
  assert.match(seen[0].url, /vad=0/);
  assert.equal(seen[0].headers['X-STT-Keyterms'], undefined);
  assert.equal(seen[0].headers['X-STT-Prompt'], undefined);
});

test('keyterms: distinct words of 4+ letters', () => {
  assert.equal(keytermsFromPrompt('No Idea, Don Toliver: naughtier naughtier yeah'), 'idea,toliver,naughtier,yeah');
});

test('Gradio event streams: Qwen3-ASR and SenseVoice answers (recorded) and ZeroGPU refusals', () => {
  const q = parseGradioSse(fx('hf-qwen3-demo-vocals.sse'), 'qwen');
  assert.match(String(q[0]), /I had no idea/);
  const sv = parseGradioSse(fx('hf-sensevoice-cpu.sse'), 'sv');
  assert.equal(cleanAsrText(sv[0]), 'I had no idea.');
  assert.throws(() => parseGradioSse(fx('hf-fast-turbo.sse'), 'turbo'), (e: unknown) => e instanceof SttError && e.kind === 'rate');
  // a bare "error: null" (ZeroGPU quota used up) is a rate limit too, so the ensemble moves on
  assert.throws(() => parseGradioSse(fx('hf-parakeet-v3.sse'), 'parakeet'), (e: unknown) => e instanceof SttError && e.kind === 'rate');
  assert.throws(() => parseGradioSse(fx('hf-crisper2.sse'), 'crisper'), (e: unknown) => e instanceof SttError && e.kind === 'rate');
  assert.throws(() => parseGradioSse('event: error\ndata: {"error": "CUDA crashed"}\n', 'x'), (e: unknown) => e instanceof SttError && e.kind === 'server');
});

test('text-only answers get made-up times and are marked untimed', () => {
  const t = textOnlyTranscript('🎼Cause I had no idea.', 12, 'hf-qwen3-asr-demo');
  assert.equal(t.words.length, 5);
  assert.ok(isUntimed(t));
  assert.ok(t.words[4].end <= 12);
  assert.equal(isUntimed({ model: 'x', text: '', words: [], segments: [] }), false);
});

test('word-time texts and JSON from Spaces', () => {
  assert.deepEqual(parseWordTimesText('[0.00s -> 0.42s] feeling\n[0.42s -> 0.80s] like'), [
    { text: 'feeling', start: 0, end: 0.42 },
    { text: 'like', start: 0.42, end: 0.8 },
  ]);
  assert.equal(parseWordTimesText('much (3.1 - 3.6)')[0].start, 3.1);
  assert.equal(parseTimestampJson([{ text: 'much', start_time: 3.1, end_time: 3.6 }])[0].end, 3.6);
  assert.equal(parseTimestampJson({ chunks: [{ text: ' too', timestamp: [2.5, 2.8] }] })[0].text, 'too');
  assert.equal(parseTimestampJson([{ word: 'ms', start: 1500, end: 1900 }])[0].start, 1.5);
  const segs = parseDataframeSegments({ headers: ['Start (s)', 'End (s)', 'Segment'], data: [['0.00', '1.50', 'I had no idea'], ['0:01.50', '0:03.00', 'too much']] });
  assert.equal(segs.length, 2);
  assert.equal(segs[1].start, 1.5);
});

test('Space specs: inputs match the live /gradio_api/info of each Space', () => {
  const f = { path: '/tmp/x.wav' };
  const req = { audio: new Blob([]), mime: 'audio/wav', prompt: 'Song: No Idea', language: 'en', durationSec: 10, windowStart: 0 };
  assert.deepEqual(SPACE_SPECS['hf-qwen3-asr-demo']!.call(req).data(f), [f, 'Song: No Idea', 'en', false]);
  assert.deepEqual(SPACE_SPECS['hf-sensevoice']!.call(req).data(f), [f, 'en']);
  assert.deepEqual(SPACE_SPECS['hf-crisper-whisper-2']!.call(req).data(f), [f, 'en', 'verbatim', true, '']);
  assert.equal(SPACE_SPECS['hf-whisper-large-v3']!.call(req).endpoint, '/transcribe_1');
  assert.equal(spaceHost('nvidia/parakeet-tdt-0.6b-v3'), 'https://nvidia-parakeet-tdt-0-6b-v3.hf.space');
  assert.equal(spaceHost('Qwen/Qwen3-ASR-Demo'), 'https://qwen-qwen3-asr-demo.hf.space');
});

test('gradioRun: upload → call → event stream, all through the injected fetch', async () => {
  const calls: string[] = [];
  const fetchFn = async (url: string, init: RequestInit) => {
    calls.push(`${init.method || 'GET'} ${url}`);
    if (url.endsWith('/upload')) return new Response(JSON.stringify(['/tmp/gradio/abc/audio.wav']), { status: 200 });
    if (url.endsWith('/call/asr_inference')) return new Response(JSON.stringify({ event_id: 'e1' }), { status: 200 });
    return new Response(fx('hf-qwen3-demo-vocals-ctx.sse'), { status: 200 });
  };
  const out = await gradioRun(fetchFn, SPACE_SPECS['hf-qwen3-asr-demo']!.call({ audio: new Blob([]), mime: 'audio/wav', prompt: '', durationSec: 12, windowStart: 0 }), new Blob([new Uint8Array(10)]), { label: 'q' });
  assert.match(String(out[0]), /naughty/);
  assert.deepEqual(calls.map((c) => c.split(' ')[0]), ['POST', 'POST', 'GET']);
  assert.match(calls[0], /qwen-qwen3-asr-demo\.hf\.space\/gradio_api\/upload$/);
});

test('vocal isolation answer (recorded): the vocals stem URL is host + /file=<path>', () => {
  const out = parseGradioSse(fx('hf-csukuangfj-sep.sse'), 'sep');
  const url = vocalStemUrl(out, 'https://csukuangfj-music-source-separation.hf.space');
  assert.match(url, /^https:\/\/csukuangfj-music-source-separation\.hf\.space\/file=\/tmp\/gradio\/.+-vocals\.mp3$/);
});
