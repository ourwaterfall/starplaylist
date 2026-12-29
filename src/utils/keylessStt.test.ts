import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cleanKeylessText,
  gradioFnIndex,
  isKeylessSttId,
  KEYLESS_STT_IDS,
  KEYLESS_TIMEOUT_MS,
  parseMusicToLyrics,
  parseNemotronStream,
  parseOnnxAsrTable,
  parseQueueMessages,
  queueResult,
  transcribeKeyless,
} from './keylessStt.ts';
import { keylessToTranscript, keylessServerAdapter } from './keylessSttClient.ts';
import { isUntimed, parseGradioSse } from './sttAdapters.ts';
import { SttError } from './sttLadder.ts';
import { FREE_SOURCES, SOURCE_BY_ID } from './sttProviders.ts';

const fx = (name: string) => readFileSync(new URL(`./__fixtures__/stt/${name}`, import.meta.url), 'utf8');

test('every keyless model is in the Models registry, server-side, no setup, live-verified', () => {
  for (const id of KEYLESS_STT_IDS) {
    const info = SOURCE_BY_ID[id];
    assert.ok(info, id);
    assert.equal(info.category, 'asr');
    assert.equal(info.runsOn, 'server');
    assert.equal(info.setup, 'none');
    assert.equal(info.verified, 'live');
    assert.ok(KEYLESS_TIMEOUT_MS[id] >= 30_000 && KEYLESS_TIMEOUT_MS[id] <= 120_000);
  }
  assert.equal(new Set(FREE_SOURCES.map((s) => s.id)).size, FREE_SOURCES.length, 'ids unique');
  assert.ok(isKeylessSttId('hf-cohere-transcribe'));
  assert.ok(!isKeylessSttId('gemini'));
  // only Nemotron gives its own word times
  assert.deepEqual(KEYLESS_STT_IDS.filter((id) => SOURCE_BY_ID[id].wordTimes), ['nv-nemotron-karaoke']);
});

test('Cohere Transcribe (recorded rap verse) → its text', () => {
  const out = parseGradioSse(fx('keyless-cohere.sse'), 'cohere');
  assert.match(String(out[0]), /let me show you how to move/i);
});

test('onnx-asr table: Parakeet v2 and Canary v2 rows from one answer', () => {
  const out = parseGradioSse(fx('keyless-onnx-asr.sse'), 'onnx');
  const p = parseOnnxAsrTable(out, 'nemo-parakeet-tdt-0.6b-v2');
  const c = parseOnnxAsrTable(out, 'nemo-canary-1b-v2');
  assert.match(String(p), /show you how to move/);
  assert.match(String(c), /show you how to move/i);
  assert.equal(parseOnnxAsrTable(out, 'no-such-model'), null);
  assert.equal(parseOnnxAsrTable([], 'nemo-parakeet-tdt-0.6b-v2'), null);
});

test('Music-To-Lyrics: [vocals file, lyrics] → the lyric lines', () => {
  const out = parseGradioSse(fx('keyless-music-to-lyrics.sse'), 'm2l');
  const t = parseMusicToLyrics(out);
  assert.match(t, /show you how to move/);
  assert.ok(!/gradio/.test(t));
});

test('Fun-ASR answer → text without the timing emoji line', () => {
  const out = parseGradioSse(fx('keyless-fun-asr.sse'), 'fun');
  assert.match(cleanKeylessText(out[0]), /^Let me show you how to move/);
  assert.equal(cleanKeylessText('⏱️ 4.00s [Music] <|en|> hi'), '4.00s hi');
});

test('k2 queue stream: fn_index lookup + the finished output', () => {
  assert.equal(gradioFnIndex({ dependencies: [{ api_name: 'a', id: 3 }, { api_name: 'process_uploaded_file', id: 7 }] }, 'process_uploaded_file'), 7);
  assert.equal(gradioFnIndex({ dependencies: [{ api_name: 'x' }, { api_name: 'y' }] }, 'y'), 1);
  assert.equal(gradioFnIndex({}, 'y'), null);
  const msgs = parseQueueMessages(fx('keyless-k2-queue.sse'));
  assert.equal(msgs.length, 4);
  const out = queueResult(msgs, 'b5588', 'k2');
  assert.match(String(out?.[0]), /^Sugar honey, sexy baby/);
  assert.equal(queueResult(msgs.slice(0, 2), 'b5588', 'k2'), null, 'not finished yet');
  assert.throws(() => queueResult([{ msg: 'process_completed', event_id: 'e', success: false, output: { error: 'GPU quota exceeded' } }], 'e', 'k2'), (e: unknown) => e instanceof SttError && e.kind === 'rate');
  assert.throws(() => queueResult([{ msg: 'queue_full' }], 'e', 'k2'), (e: unknown) => e instanceof SttError && e.kind === 'rate');
});

test('Nemotron karaoke stream (recorded) → word times from the vocal stem', () => {
  const r = parseNemotronStream(fx('keyless-nemotron.sse'));
  assert.equal(r.words.length, 8);
  assert.equal(r.words[0].text, 'Let');
  assert.ok(r.words[0].start > 0.5 && r.words[0].start < 0.8);
  assert.ok(r.words.every((w, i) => w.end >= w.start && (i === 0 || w.start >= r.words[i - 1].start)));
  assert.match(r.text, /show you how to move/i);
});

test('Nemotron error events become the right failure kinds', () => {
  const err = (msg: string, extra = '') => `event: error\ndata: {"message":${JSON.stringify(msg)}${extra}}\n\n`;
  assert.throws(() => parseNemotronStream(err('Please upload a valid MP3 recording.')), (e: unknown) => e instanceof SttError && e.kind === 'bad');
  assert.throws(() => parseNemotronStream(err('The demo is busy.', ',"retryAfterSeconds":30')), (e: unknown) => e instanceof SttError && e.kind === 'rate' && e.retryAfterSec === 30);
  assert.throws(() => parseNemotronStream('event: progress\ndata: {}\n\n'), (e: unknown) => e instanceof SttError && /no timeline/.test(e.message));
});

test('Nemotron refuses a part longer than its 45 s preview before calling out', async () => {
  let called = false;
  const fetchFn = async () => {
    called = true;
    return new Response('{}');
  };
  await assert.rejects(transcribeKeyless('nv-nemotron-karaoke', { audio: new Blob([new Uint8Array(10)]), fileName: 'a.wav', durationSec: 60, mp3: async () => new Blob([]) }, fetchFn), (e: unknown) => e instanceof SttError && e.kind === 'bad');
  assert.equal(called, false);
});

test('one onnx-asr call feeds both rows (shared for the same audio)', async () => {
  let uploads = 0;
  const sse = fx('keyless-onnx-asr.sse');
  const fetchFn = async (url: string) => {
    if (url.endsWith('/upload')) {
      uploads++;
      return new Response(JSON.stringify(['/tmp/a.wav']));
    }
    if (/\/call\/recognize_en$/.test(url)) return new Response(JSON.stringify({ event_id: 'e1' }));
    return new Response(sse);
  };
  const audio = new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: 'audio/wav' });
  const [p, c] = await Promise.all([
    transcribeKeyless('hf-onnx-parakeet-v2', { audio, fileName: 'audio.wav', durationSec: 14 }, fetchFn),
    transcribeKeyless('hf-onnx-canary-v2', { audio, fileName: 'audio.wav', durationSec: 14 }, fetchFn),
  ]);
  assert.equal(uploads, 1);
  assert.notEqual(p.text, c.text);
  assert.equal(p.timed, false);
});

test('client: text-only answers are spread and flagged untimed; Nemotron keeps its times', () => {
  const t = keylessToTranscript({ model: 'hf-cohere-transcribe', text: 'let me show you how to move', words: [], timed: false }, 'hf-cohere-transcribe', 10);
  assert.ok(isUntimed(t));
  assert.equal(t.words.length, 7);
  assert.ok(t.words[t.words.length - 1].end <= 10);
  const n = keylessToTranscript({ model: 'nv-nemotron-karaoke', text: 'a b', words: [{ text: 'a', start: 1, end: 1.2 }, { text: 'b', start: 1.3, end: 1.5 }], timed: true }, 'nv-nemotron-karaoke', 10);
  assert.ok(!isUntimed(n));
  assert.equal(n.words[1].start, 1.3);
  assert.throws(() => keylessToTranscript({ model: 'hf-fun-asr-nano', text: '  ', words: [], timed: false }, 'hf-fun-asr-nano', 5), (e: unknown) => e instanceof SttError && e.kind === 'empty');
  assert.throws(() => keylessToTranscript(undefined, 'hf-fun-asr-nano', 5), (e: unknown) => e instanceof SttError);
});

test('client adapter: the server\'s failure reason reaches the card (429 → rate)', async () => {
  const fetchFn = async () => new Response(JSON.stringify({ error: 'hf-cohere-transcribe is cooling down after its free limit (40 s left)', code: 'rate' }), { status: 429, headers: { 'retry-after': '40' } });
  const a = keylessServerAdapter('hf-cohere-transcribe', { fetchFn });
  await assert.rejects(a.transcribe({ audio: new Blob([new Uint8Array(4)]), mime: 'audio/wav', prompt: '', durationSec: 5, windowStart: 0 }), (e: unknown) => e instanceof SttError && e.kind === 'rate' && e.retryAfterSec === 40);
  const bad = keylessServerAdapter('nv-nemotron-karaoke', { fetchFn: async () => new Response(JSON.stringify({ error: 'Nemotron takes at most 45 s', code: 'bad' }), { status: 422 }) });
  await assert.rejects(bad.transcribe({ audio: new Blob([new Uint8Array(4)]), mime: 'audio/wav', prompt: '', durationSec: 50, windowStart: 0 }), (e: unknown) => e instanceof SttError && e.kind === 'bad' && /45 s/.test(e.message));
});
