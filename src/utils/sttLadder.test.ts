import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWindowPrompt,
  cleanSttTranscript,
  cloudflareProvider,
  collapseRepeatLoops,
  countSyllables,
  enforceMonotonic,
  groqServerProvider,
  isApproximateTiming,
  ovhProvider,
  parseCloudflareWhisper,
  parseOpenAiVerbose,
  parseVttSegments,
  planSttWindows,
  resolveSttWorkerUrl,
  runSttLadder,
  spreadBySyllables,
  stitchWindowTranscripts,
  SttError,
  type FetchFn,
  type SttProvider,
} from './sttLadder.ts';
import { preprocessVoiceBand } from './sttAudio.ts';
import { heardMatchesOfficial, officialRef, transcribeStretchWithWhisper } from './sttClient.ts';
import type { ModelTranscript } from './transcriptionModels.ts';

const blob = () => new Blob([new Uint8Array(1024)], { type: 'audio/wav' });
const jsonResp = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const req = (over: Partial<Parameters<SttProvider['transcribe']>[0]> = {}) => ({ audio: blob(), mime: 'audio/wav', prompt: '', durationSec: 30, windowStart: 0, ...over });

const CF_TURBO = {
  ok: true,
  model: '@cf/openai/whisper-large-v3-turbo',
  result: {
    text: 'I see the lights tonight',
    transcription_info: { language: 'en' },
    segments: [
      { start: 1, end: 3, text: 'I see the lights', no_speech_prob: 0.01, avg_logprob: -0.2, compression_ratio: 1.1, words: [{ word: 'I', start: 1, end: 1.3 }, { word: 'see', start: 1.3, end: 1.8 }, { word: 'the', start: 1.8, end: 2 }, { word: 'lights', start: 2, end: 3 }] },
      { start: 3.2, end: 4.5, text: 'tonight', no_speech_prob: 0.02, avg_logprob: -0.3, compression_ratio: 1.0 },
    ],
  },
};
const OVH_VERBOSE = {
  text: 'hold me close',
  language: 'en',
  segments: [{ start: 0.5, end: 2, text: 'hold me close', no_speech_prob: 0.01, avg_logprob: -0.2, compression_ratio: 1 }],
  words: [{ word: 'hold', start: 0.5, end: 0.9 }, { word: 'me', start: 0.9, end: 1.2 }, { word: 'close', start: 1.2, end: 2 }],
};

/* ---------------- parsing ---------------- */

test('Cloudflare turbo: segment words kept, a segment without words gets syllable timing', () => {
  const t = parseCloudflareWhisper(CF_TURBO);
  assert.deepEqual(t.words.map((w) => w.text), ['I', 'see', 'the', 'lights', 'tonight']);
  assert.equal(t.words[1].start, 1.3);
  const tonight = t.words[4];
  assert.ok(tonight.start >= 3.2 - 1e-9 && tonight.end <= 4.5 + 1e-9);
  assert.equal(t.model, 'cf-whisper');
  assert.equal(t.language, 'en');
});

test('Cloudflare whisper (base): top-level words; VTT only → cues spread', () => {
  const a = parseCloudflareWhisper({ ok: true, result: { text: 'la la', words: [{ word: 'hello', start: 0, end: 0.5 }, { word: 'world', start: 0.5, end: 1 }] } });
  assert.deepEqual(a.words.map((w) => w.text), ['hello', 'world']);
  const b = parseCloudflareWhisper({ result: { text: 'x', vtt: 'WEBVTT\n\n00:01.000 --> 00:03.000\nfeel the beat\n\n00:04.000 --> 00:05.000\nagain' } });
  assert.deepEqual(b.words.map((w) => w.text), ['feel', 'the', 'beat', 'again']);
  assert.equal(b.words[0].start, 1);
  assert.throws(() => parseCloudflareWhisper({ ok: false, error: 'boom' }), SttError);
});

test('VTT parser handles hours', () => {
  const s = parseVttSegments('WEBVTT\n\n01:00:01.500 --> 01:00:02.000\nhi');
  assert.equal(s[0].start, 3601.5);
});

test('OVH verbose_json: words, or syllable-spread segments', () => {
  assert.deepEqual(parseOpenAiVerbose(OVH_VERBOSE, 'ovh-whisper').words.map((w) => w.text), ['hold', 'me', 'close']);
  const segOnly = parseOpenAiVerbose({ segments: [{ start: 0, end: 3, text: 'beautiful day', no_speech_prob: 0, avg_logprob: -0.1, compression_ratio: 1 }] }, 'ovh-whisper');
  assert.equal(segOnly.words.length, 2);
  // "beautiful" (3 syllables) gets more time than "day" (1)
  assert.ok(segOnly.words[0].end - segOnly.words[0].start > segOnly.words[1].end - segOnly.words[1].start);
});

test('syllables and syllable spread', () => {
  assert.equal(countSyllables('beautiful'), 3);
  assert.equal(countSyllables('love'), 1);
  assert.equal(countSyllables('the'), 1);
  assert.equal(countSyllables('tonight'), 2);
  const w = spreadBySyllables('I love you tonight', 10, 12);
  assert.equal(w[0].start, 10);
  assert.equal(w[w.length - 1].end, 12);
  for (let i = 1; i < w.length; i++) assert.ok(w[i].start >= w[i - 1].end - 1e-9);
});

/* ---------------- hallucination filter ---------------- */

const T = (words: Array<[string, number, number]>, segments: ModelTranscript['segments'] = []): ModelTranscript => ({ model: 'x', text: '', words: words.map(([text, start, end]) => ({ text, start, end })), segments });

test('hallucinations: [Music], ♪, credits, lone "you", past-the-end words', () => {
  const t = cleanSttTranscript(
    T([
      ['[Music]', 0, 1],
      ['♪', 1, 1.2],
      ['baby', 2, 2.4],
      ['come', 2.4, 2.7],
      ['home', 2.7, 3],
      ['Thanks', 4, 4.2],
      ['for', 4.2, 4.4],
      ['watching', 4.4, 5],
      ['ghost', 40, 41],
    ]),
    30
  );
  assert.deepEqual(t.words.map((w) => w.text), ['baby', 'come', 'home']);
  assert.equal(cleanSttTranscript(T([['you', 1, 1.2]]), 30).words.length, 0);
  // a music tag segment drops the words inside it
  const seg = cleanSttTranscript(T([['la', 1, 1.5], ['real', 5, 5.5]], [{ text: '[Music]', start: 0, end: 3 }]), 30);
  assert.deepEqual(seg.words.map((w) => w.text), ['real']);
  // "Subtitles by" credit
  assert.equal(cleanSttTranscript(T([['Subtitles', 1, 1.2], ['by', 1.2, 1.4], ['the', 1.4, 1.6], ['Amara.org', 1.6, 2], ['community', 2, 2.5]]), 30).words.length, 0);
});

test('repeat loops collapse, real lyric repeats stay', () => {
  const loop = Array.from({ length: 20 }, (_, i) => ({ text: i % 2 ? 'you' : 'love', start: i, end: i + 0.5 }));
  assert.equal(collapseRepeatLoops(loop).length, 8); // "love you" x4
  const chorus = ['na', 'na', 'na', 'na', 'hey'].map((text, i) => ({ text, start: i, end: i + 0.5 }));
  assert.equal(collapseRepeatLoops(chorus).length, 5);
  const single = Array.from({ length: 15 }, (_, i) => ({ text: 'oh', start: i, end: i + 0.5 }));
  assert.equal(collapseRepeatLoops(single).length, 8);
});

test('enforceMonotonic: ordered, no overlaps, min length', () => {
  const w = enforceMonotonic([
    { text: 'b', start: 2, end: 2.5 },
    { text: 'a', start: 1, end: 2.2 },
    { text: 'c', start: 2.4, end: 2.41 },
  ]);
  assert.deepEqual(w.map((x) => x.text), ['a', 'b', 'c']);
  for (let i = 1; i < w.length; i++) assert.ok(w[i].start >= w[i - 1].end - 1e-9);
  assert.ok(w.every((x) => x.end - x.start >= 0.04 - 1e-9));
});

/* ---------------- windows and stitching ---------------- */

test('planSttWindows: one window for a clip, ~30 s overlapping windows for a song', () => {
  assert.equal(planSttWindows(28).length, 1);
  const ws = planSttWindows(185);
  assert.ok(ws.length >= 6 && ws.length <= 8);
  assert.equal(ws[0].start, 0);
  assert.equal(ws[ws.length - 1].end, 185);
  for (let i = 1; i < ws.length; i++) {
    assert.ok(ws[i].start < ws[i - 1].end, 'overlap');
    assert.ok(Math.abs(ws[i].coreStart - ws[i - 1].coreEnd) < 1e-6, 'cores touch');
    assert.ok(ws[i].end - ws[i].start <= 30.5);
  }
});

test('stitch: shifted by window start, overlap duplicates kept once, in order', () => {
  const ws = planSttWindows(60);
  const a = ws[0];
  const b = ws[1];
  // the word "fire" sits in the overlap and both windows hear it
  const fireAbs = a.coreEnd - 0.2;
  const t1 = T([['into', 5, 5.5], ['the', fireAbs - 0.8, fireAbs - 0.5], ['fire', fireAbs, fireAbs + 0.4]]);
  const t2 = T([['fire', fireAbs - b.start, fireAbs - b.start + 0.4], ['tonight', fireAbs - b.start + 1, fireAbs - b.start + 1.5]]);
  const out = stitchWindowTranscripts([
    { window: b, transcript: t2 },
    { window: a, transcript: t1 },
  ]);
  assert.deepEqual(out.words.map((w) => w.text), ['into', 'the', 'fire', 'tonight']);
  assert.ok(Math.abs(out.words[3].start - (fireAbs + 1)) < 1e-6);
});

/* ---------------- prompts ---------------- */

test('prompt: title + the official lines this window sings (synced, whole song)', () => {
  const synced = [
    { time: 5, text: 'Verse one line' },
    { time: 20, text: 'Second line here' },
    { time: 70, text: 'Chorus goes up' },
    { time: 95, text: 'Bridge falls down' },
  ];
  const p = buildWindowPrompt({ title: 'Song', artist: 'Band', official: { synced, songDurationSec: 120 }, window: { start: 60, end: 90 }, durationSec: 120 });
  assert.match(p, /Song lyrics: "Song" by Band/);
  assert.match(p, /Chorus goes up/);
  assert.doesNotMatch(p, /Verse one line/);
  // sped-up edit (clip 100 s of a 120 s song): times scaled
  const fast = buildWindowPrompt({ title: 'Song', official: { synced, songDurationSec: 120 }, window: { start: 75, end: 100 }, durationSec: 100 });
  assert.match(fast, /Bridge falls down/);
});

test('prompt: plain lyrics share, no lyrics → title only, nothing → empty; length capped', () => {
  const plain = Array.from({ length: 40 }, (_, i) => `line number ${i}`);
  const p = buildWindowPrompt({ title: 'T', official: { plainLines: plain }, window: { start: 150, end: 180 }, durationSec: 180 });
  assert.match(p, /line number 3[0-9]/);
  assert.doesNotMatch(p, /line number 2 /);
  assert.equal(buildWindowPrompt({ title: 'T', window: { start: 0, end: 30 }, durationSec: 30 }), 'Song lyrics: "T".');
  assert.equal(buildWindowPrompt({ window: { start: 0, end: 30 }, durationSec: 30 }), '');
  const long = buildWindowPrompt({ title: 'T', official: { plainLines: Array.from({ length: 200 }, () => 'a very long lyric line indeed') }, window: { start: 0, end: 30 }, durationSec: 30 });
  assert.ok(long.length <= 600);
});

test('worker URL: env, then the constant, then the same-origin route on ourstarplaylist.us', () => {
  assert.equal(resolveSttWorkerUrl('https://ourstarplaylist-stt.x.workers.dev/', 'a.goog'), 'https://ourstarplaylist-stt.x.workers.dev');
  // the deployed Worker is the default everywhere
  assert.equal(resolveSttWorkerUrl('', 'www.ourstarplaylist.us'), 'https://ourstarplaylist-stt.ourstarplaylist.workers.dev');
  assert.equal(resolveSttWorkerUrl(undefined, 'abc.goog'), 'https://ourstarplaylist-stt.ourstarplaylist.workers.dev');
});

/* ---------------- providers (mocked fetch) ---------------- */

test('cloudflare provider: raw audio, prompt header, language query', async () => {
  let seen: { url: string; init: RequestInit } | null = null;
  const fetchFn: FetchFn = async (url, init) => {
    seen = { url, init };
    return jsonResp(CF_TURBO);
  };
  const t = await cloudflareProvider({ url: 'https://w.example', fetchFn }).transcribe(req({ prompt: 'Song lyrics: "Ünïcode"', language: 'en-US' }));
  assert.equal(t.words.length, 5);
  assert.match(seen!.url, /language=en/);
  assert.match(seen!.url, /model=whisper-large-v3-turbo/);
  assert.equal(decodeURIComponent((seen!.init.headers as Record<string, string>)['X-STT-Prompt']), 'Song lyrics: "Ünïcode"');
});

test('ovh provider: verbose_json form with word + segment timestamps', async () => {
  let form: FormData | null = null;
  const fetchFn: FetchFn = async (_u, init) => {
    form = init.body as FormData;
    return jsonResp(OVH_VERBOSE);
  };
  const t = await ovhProvider({ fetchFn }).transcribe(req({ prompt: 'p' }));
  assert.equal(t.words.length, 3);
  assert.equal(form!.get('response_format'), 'verbose_json');
  assert.deepEqual(form!.getAll('timestamp_granularities[]'), ['word', 'segment']);
  assert.equal(form!.get('model'), 'whisper-large-v3-turbo');
  assert.equal(form!.get('prompt'), 'p');
});

test('groq server provider: { transcript } answer', async () => {
  const fetchFn: FetchFn = async () => jsonResp({ transcript: { model: 'groq-whisper', text: 'a b', words: [{ text: 'a', start: 0, end: 0.5 }, { text: 'b', start: 0.5, end: 1 }], segments: [] } });
  const t = await groqServerProvider({ fetchFn }).transcribe(req());
  assert.equal(t.words.length, 2);
});

test('errors: 429 (with Retry-After), 5xx, CORS TypeError, timeout', async () => {
  const p429 = ovhProvider({ fetchFn: async () => jsonResp({ message: 'API rate limit exceeded' }, 429, { 'retry-after': '120' }) });
  await assert.rejects(p429.transcribe(req()), (e: SttError) => e.kind === 'rate' && e.retryAfterSec === 120);
  const p502 = cloudflareProvider({ url: 'https://w', fetchFn: async () => jsonResp({ ok: false }, 502) });
  await assert.rejects(p502.transcribe(req()), (e: SttError) => e.kind === 'server');
  const cors = cloudflareProvider({ url: 'https://w', fetchFn: async () => { throw new TypeError('Failed to fetch'); } });
  await assert.rejects(cors.transcribe(req()), (e: SttError) => e.kind === 'network');
  const slow = ovhProvider({ timeoutMs: 20, fetchFn: (_u, init) => new Promise((_, rej) => init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))) });
  await assert.rejects(slow.transcribe(req()), (e: SttError) => e.kind === 'timeout');
});

/* ---------------- the ladder ---------------- */

const fake = (id: SttProvider['id'], fn: (r: Parameters<SttProvider['transcribe']>[0]) => Promise<ModelTranscript>): SttProvider & { calls: number } => {
  const p = { id, label: id, calls: 0, transcribe: async (r: Parameters<SttProvider['transcribe']>[0]) => { p.calls++; return fn(r); } };
  return p;
};
const words = (n: number, base = 1): ModelTranscript => T(Array.from({ length: n }, (_, i) => [`w${base}x${i}`, 1 + i * 0.6, 1.4 + i * 0.6] as [string, number, number]));

test('ladder: Cloudflare 429 → OVH answers, Cloudflare skipped for later windows', async () => {
  const cf = fake('cloudflare', async () => { throw new SttError('rate', '429', { status: 429 }); });
  const ovh = fake('ovh', async (r) => words(5, Math.round(r.windowStart)));
  const ws = planSttWindows(90);
  const out = await runSttLadder({ windows: ws, providers: [cf, ovh], prepareWindow: async () => ({ audio: blob(), mime: 'audio/wav' }), promptFor: () => '' });
  assert.equal(cf.calls, 1);
  assert.equal(ovh.calls, ws.length);
  assert.equal(out.provider, 'ovh');
  assert.equal(out.providerLabel, 'Whisper (OVH)');
  assert.equal(out.failedWindows.length, 0);
});

test('ladder: 5xx / CORS move the window to the next provider; Groq then local', async () => {
  const cf = fake('cloudflare', async () => { throw new SttError('network', 'cors'); });
  const ovh = fake('ovh', async () => { throw new SttError('server', '503', { status: 503 }); });
  const groq = fake('groq', async (r) => (r.windowStart > 0 ? Promise.reject(new SttError('timeout', 't')) : words(4)));
  const local = fake('local', async () => words(3, 9));
  const out = await runSttLadder({ windows: planSttWindows(60), providers: [cf, ovh, groq, local], prepareWindow: async () => ({ audio: blob(), mime: 'audio/wav' }), promptFor: () => '' });
  assert.equal(cf.calls, 1, 'a network / CORS refusal is not retried this run');
  assert.equal(out.wordsBy.groq, 4);
  assert.ok((out.wordsBy.local || 0) > 0);
});

test('ladder: a window nobody can do is left empty; all failing throws (rate when all 429)', async () => {
  let n = 0;
  const flaky = fake('ovh', async () => (n++ === 0 ? words(4) : Promise.reject(new SttError('server', 'x'))));
  const out = await runSttLadder({ windows: planSttWindows(60), providers: [flaky], prepareWindow: async () => ({ audio: blob(), mime: 'audio/wav' }), promptFor: () => '' });
  assert.ok(out.failedWindows.length >= 1);
  const limited = fake('cloudflare', async () => { throw new SttError('rate', '429'); });
  await assert.rejects(runSttLadder({ windows: planSttWindows(20), providers: [limited], prepareWindow: async () => ({ audio: blob(), mime: 'audio/wav' }), promptFor: () => '' }), (e: SttError) => e.kind === 'rate');
});

test('ladder: an answer that is only hallucination counts as empty and the next provider is asked', async () => {
  const cf = fake('cloudflare', async () => T([['Thanks', 1, 1.3], ['for', 1.3, 1.5], ['watching', 1.5, 2]]));
  const ovh = fake('ovh', async () => words(4));
  const out = await runSttLadder({ windows: planSttWindows(20), providers: [cf, ovh], prepareWindow: async () => ({ audio: blob(), mime: 'audio/wav' }), promptFor: () => '' });
  assert.equal(out.provider, 'ovh');
});

test('ladder passes the prompt and the heard text so far', async () => {
  const prompts: string[] = [];
  const p = fake('ovh', async (r) => {
    prompts.push(r.prompt);
    return words(3, Math.round(r.windowStart));
  });
  await runSttLadder({ windows: planSttWindows(70), providers: [p], prepareWindow: async () => ({ audio: blob(), mime: 'audio/wav' }), promptFor: (w, heard) => `${w.index}|${heard.split(' ').length}` });
  assert.equal(prompts[0], '0|1');
  assert.match(prompts[1], /^1\|[1-9]/);
});

/* ---------------- official lyrics guard + stretch ---------------- */

const LYRICS = ['I walk alone through empty streets tonight', 'The city sleeps but I am wide awake', 'Every light reminds me of your face', 'And I keep running back to you'];

test('guard: >= 60 % of heard words matching the official lyrics → used, a different song → not', () => {
  const ref = officialRef({ plainLyrics: LYRICS.join('\n') });
  const heard = T('I walk alone through empty street tonight the city sleep but I am wide awake'.split(' ').map((w, i) => [w, i * 0.4, i * 0.4 + 0.3] as [string, number, number]));
  assert.equal(heardMatchesOfficial(heard, ref, 30), true);
  const other = T('pizza on the beach with my dog and a red balloon flying'.split(' ').map((w, i) => [w, i * 0.4, i * 0.4 + 0.3] as [string, number, number]));
  assert.equal(heardMatchesOfficial(other, ref, 30), false);
});

test('stretch: LRCLIB search by the first heard words → its lyrics guide the next windows; official line cuts', async () => {
  const prompts: string[] = [];
  const heardText = 'I walk alone through empty streets tonight the city sleeps but I am wide awake';
  const ovh = fake('ovh', async (r) => {
    prompts.push(r.prompt);
    return T(heardText.split(' ').map((w, i) => [w, 1 + i * 0.5, 1.4 + i * 0.5] as [string, number, number]));
  });
  let searched = '';
  const out = await transcribeStretchWithWhisper({
    startSec: 0,
    endSec: 60,
    providers: [ovh],
    prepareAudio: async () => blob(),
    title: '',
    searchByLyrics: async (q) => {
      searched = q;
      return [{ title: 'Wrong', plainLyrics: 'totally different words here\nnothing alike at all' }, { title: 'Empty Streets', artist: 'Band', plainLyrics: LYRICS.join('\n') }];
    },
  });
  assert.match(searched, /^I walk alone/);
  assert.equal(out.official?.title, 'Empty Streets');
  assert.equal(prompts[0], '');
  assert.match(prompts[1], /Empty Streets/);
  assert.ok(out.parsed.lines.length >= 2);
  assert.equal(out.providerLabel, 'Whisper (OVH)');
});

/* ---------------- audio ---------------- */

test('voice band + loudness: rumble and hiss cut, quiet audio raised, peak under 1', () => {
  const rate = 16000;
  const n = rate;
  const mk = (hz: number, amp: number) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));
  const rms = (x: Float32Array, from = 2000) => Math.sqrt(x.slice(from).reduce((a, b) => a + b * b, 0) / (x.length - from));
  const voice = preprocessVoiceBand(mk(1000, 0.01), rate);
  assert.ok(rms(voice) > 0.05, 'quiet voice raised');
  assert.ok(Math.max(...voice.map(Math.abs)) <= 0.971);
  const rumbleIn = mk(30, 0.01);
  const mixed = Float32Array.from(rumbleIn, (v, i) => v + 0.01 * Math.sin((2 * Math.PI * 1000 * i) / rate));
  const out = preprocessVoiceBand(mixed, rate);
  // the 30 Hz part is mostly gone: the output looks like the 1 kHz tone alone
  const toneOnly = preprocessVoiceBand(mk(1000, 0.01), rate);
  assert.ok(Math.abs(rms(out) - rms(toneOnly)) / rms(toneOnly) < 0.2);
  const silent = preprocessVoiceBand(new Float32Array(1000), rate);
  assert.equal(silent.every((v) => v === 0), true);
});

test('enforceMonotonic trims a long previous end instead of cascading later word starts late', () => {
  const w = enforceMonotonic([
    { text: 'a', start: 1.0, end: 2.2 },
    { text: 'b', start: 1.6, end: 2.5 },
    { text: 'c', start: 2.0, end: 2.4 },
  ]);
  assert.equal(w[0].start, 1.0);
  assert.equal(w[0].end, 1.6);
  assert.equal(w[1].start, 1.6);
  assert.equal(w[1].end, 2.0);
  assert.equal(w[2].start, 2.0);
});

test('approximate timing flag distinguishes real word timestamps from VTT/segment syllable spread', () => {
  const realCf = parseCloudflareWhisper(CF_TURBO);
  const vttCf = parseCloudflareWhisper({ result: { text: 'feel the beat', vtt: 'WEBVTT\n\n00:01.000 --> 00:03.000\nfeel the beat' } });
  assert.equal(isApproximateTiming(realCf), false);
  assert.equal(isApproximateTiming(vttCf), true);
  const realOvh = parseOpenAiVerbose(OVH_VERBOSE, 'ovh-whisper');
  const segOvh = parseOpenAiVerbose({ segments: [{ start: 0, end: 2, text: 'feel the beat' }] }, 'ovh-whisper');
  assert.equal(isApproximateTiming(realOvh), false);
  assert.equal(isApproximateTiming(segOvh), true);
});

test('buildWindowPrompt uses Shazam clip offset when known and never leaks verse 1 onto an unlocated short clip', () => {
  const synced = [
    { time: 5, text: 'Intro verse one line' },
    { time: 20, text: 'Intro verse two line' },
    { time: 70, text: 'Chorus line alpha' },
    { time: 80, text: 'Chorus line beta' },
  ];
  // With Shazam offset = 68 s, a 25 s clip gets the chorus lines
  const withOffset = buildWindowPrompt({
    title: 'Song',
    artist: 'Band',
    official: { synced, songDurationSec: 180, songSecAtClipStart: 68, speedHint: 1 },
    window: { start: 0, end: 25 },
    durationSec: 25,
  });
  assert.match(withOffset, /Chorus line alpha/);
  assert.doesNotMatch(withOffset, /Intro verse one/);
  // Without Shazam offset on a 25 s clip of a 40-line unfocused song: do NOT prompt with intro lines
  const plain = Array.from({ length: 40 }, (_, i) => `song line ${i}`);
  const unlocated = buildWindowPrompt({
    title: 'Song',
    official: { plainLines: plain, songDurationSec: 180 },
    window: { start: 0, end: 25 },
    durationSec: 25,
  });
  assert.doesNotMatch(unlocated, /song line 0/);
});
