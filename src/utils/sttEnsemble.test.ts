import test from 'node:test';
import assert from 'node:assert/strict';
import { ensembleBadge, mergeTranscripts, normWord, wordsMatch, type EnsembleMember } from './sttEnsemble.ts';
import { runSttEnsemble } from './sttRun.ts';
import { SttError, planSttWindows } from './sttLadder.ts';
import { textOnlyTranscript, type AsrAdapter } from './sttAdapters.ts';
import type { ModelTranscript } from './transcriptionModels.ts';

const T = (model: string, words: Array<[string, number, number]>): ModelTranscript => ({ model, text: words.map((w) => w[0]).join(' '), words: words.map(([text, start, end]) => ({ text, start, end })), segments: [] });
const m = (id: string, weight: number, t: ModelTranscript, timed = true): EnsembleMember => ({ id, weight, timed, transcript: t });

test('normWord / wordsMatch fold sung spellings and small misspellings', () => {
  assert.equal(normWord("'Cause"), 'because');
  assert.equal(normWord('nothin’'), 'nothing');
  assert.ok(wordsMatch('naughtier', 'naughtiar'));
  assert.ok(!wordsMatch('much', 'mush')); // short words must match exactly
  assert.ok(wordsMatch('feeling', 'Feeling,'));
});

test('voting: two models outvote one on a misheard word, times from timed voters', () => {
  const a = T('gemini', [['feeling', 0.5, 0.9], ['like', 0.9, 1.1], ['I', 1.1, 1.2], ['did', 1.2, 1.4], ['too', 1.4, 1.6], ['much', 1.6, 2.0]]);
  const b = T('turbo', [['feeling', 0.52, 0.88], ['like', 0.88, 1.08], ['I', 1.1, 1.2], ['need', 1.2, 1.4], ['too', 1.42, 1.6], ['much', 1.6, 2.1]]);
  const c = T('nova', [['feelin', 0.5, 0.9], ['like', 0.9, 1.1], ['I', 1.1, 1.2], ['did', 1.21, 1.41], ['too', 1.4, 1.6], ['much', 1.6, 2.0]]);
  const r = mergeTranscripts([m('gemini', 1.25, a), m('turbo', 1, b), m('nova', 1, c)]);
  assert.equal(r.transcript.text.toLowerCase(), 'feeling like i did too much');
  const did = r.transcript.words[3];
  assert.ok(did.by.includes('gemini') && did.by.includes('nova'));
  assert.ok(Math.abs(did.start - 1.205) < 0.02);
  assert.equal(r.lowConfidence, 0);
  assert.deepEqual(r.members.sort(), ['gemini', 'nova', 'turbo']);
});

test('no missing words: a word only one model heard is kept (low confidence) when the others had a gap', () => {
  const a = T('gemini', [['well', 0, 0.3], ["let's", 0.3, 0.5], ['get', 0.5, 0.7], ['naughtier', 0.7, 1.3]]);
  const b = T('turbo', [["let's", 0.31, 0.5], ['get', 0.5, 0.7], ['naughtier', 0.7, 1.2]]);
  const r = mergeTranscripts([m('gemini', 1.25, a), m('turbo', 1, b)]);
  assert.equal(r.transcript.words.map((w) => w.text).join(' '), "well let's get naughtier");
  assert.equal(r.transcript.words[0].low, true);
  assert.equal(r.lowConfidence, 1);
});

test('an inserted word that most of the weight did not hear is dropped', () => {
  const a = T('cf-whisper', [['yeah', 0, 0.2], ['party', 0.3, 0.7]]);
  const b = T('gemini', [['party', 0.31, 0.7]]);
  const c = T('nova', [['party', 0.3, 0.72]]);
  const r = mergeTranscripts([m('cf-whisper', 0.55, a), m('gemini', 1.25, b), m('nova', 1, c)]);
  assert.equal(r.transcript.text, 'party');
});

test('text-only voters change the words but never the times; untimed gaps are filled between neighbours', () => {
  const timed = T('turbo', [['I', 1, 1.2], ['had', 1.2, 1.4], ['idea', 2.0, 2.4]]);
  const qwen = textOnlyTranscript('Cause I had no idea', 12, 'hf-qwen3-asr-demo');
  const sense = textOnlyTranscript('I had no idea', 12, 'hf-sensevoice');
  const r = mergeTranscripts([m('turbo', 1, timed), m('hf-qwen3-asr-demo', 0.95, qwen, false), m('hf-sensevoice', 0.45, sense, false)], { durationSec: 12 });
  const words = r.transcript.words.map((w) => w.text);
  assert.ok(words.includes('no'), words.join(' '));
  const no = r.transcript.words.find((w) => w.text === 'no')!;
  assert.ok(no.start >= 1.4 && no.end <= 2.0 + 1e-6, `${no.start}-${no.end}`);
  const had = r.transcript.words.find((w) => w.text === 'had')!;
  assert.equal(had.start, 1.2);
  // monotonic
  for (let i = 1; i < r.transcript.words.length; i++) assert.ok(r.transcript.words[i].start >= r.transcript.words[i - 1].end - 1e-9);
});

test('a repeated chorus word aligns to the right repeat (time-aware alignment)', () => {
  const a = T('gemini', [['much', 1, 1.3], ['much', 5, 5.3], ['much', 9, 9.3]]);
  const b = T('turbo', [['much', 5.02, 5.3], ['much', 9.01, 9.3]]);
  const r = mergeTranscripts([m('gemini', 1.25, a), m('turbo', 1, b)]);
  assert.equal(r.transcript.words.length, 3);
  assert.deepEqual(r.transcript.words.map((w) => w.by.length), [1, 2, 2]);
});

test('one member alone passes through; no members gives an empty result', () => {
  const r = mergeTranscripts([m('turbo', 1, T('turbo', [['hello', 0, 0.4]]))]);
  assert.equal(r.transcript.text, 'hello');
  assert.equal(mergeTranscripts([]).transcript.words.length, 0);
  assert.equal(ensembleBadge({ gemini: 10, 'cf-whisper-turbo': 4, x: 0 }, (id) => id.toUpperCase()), 'GEMINI + CF-WHISPER-TURBO');
});

/* ------------------------------- the runner: parallel + fallbacks ------------------------------- */

const adapter = (id: AsrAdapter['id'], fn: () => Promise<ModelTranscript>): AsrAdapter => ({ id, transcribe: fn });
const wav = async () => ({ audio: new Blob([new Uint8Array(100)]), mime: 'audio/wav' });

test('runner: the first N run side by side, a rate-limited one hands its place to the next, result is voted', async () => {
  const calls: string[] = [];
  const words: Array<[string, number, number]> = [['I', 1, 1.2], ['had', 1.2, 1.4], ['no', 1.4, 1.6], ['idea', 1.6, 2.0]];
  const adapters = [
    adapter('gemini', async () => (calls.push('gemini'), T('g', words))),
    adapter('cf-whisper-turbo', async () => {
      calls.push('turbo');
      throw new SttError('rate', 'limit', { status: 429 });
    }),
    adapter('ovh-whisper-turbo', async () => (calls.push('ovh'), T('o', words))),
    adapter('hf-sensevoice', async () => (calls.push('sense'), T('s', words))),
  ];
  const cooled: string[] = [];
  const r = await runSttEnsemble({ windows: planSttWindows(12), adapters, parallel: 2, minAnswers: 2, prepareWindow: wav, promptFor: () => '', onCool: (id) => cooled.push(id) });
  assert.deepEqual(calls, ['gemini', 'turbo', 'ovh']);
  assert.equal(r.transcript.text, 'I had no idea');
  assert.deepEqual(r.contributors.sort(), ['gemini', 'ovh-whisper-turbo']);
  assert.deepEqual(cooled, ['cf-whisper-turbo']);
  assert.match(r.badge, /Gemini/);
});

test('runner: never fails while one model answers; skips a cooled model in the next window', async () => {
  let turboCalls = 0;
  const adapters = [
    adapter('cf-whisper-turbo', async () => {
      turboCalls++;
      throw new SttError('rate', '429', { status: 429, retryAfterSec: 300 });
    }),
    adapter('hf-qwen3-asr-demo', async () => textOnlyTranscript('feeling like I did too much', 30, 'q')),
  ];
  const r = await runSttEnsemble({ windows: planSttWindows(70), adapters, parallel: 2, prepareWindow: wav, promptFor: () => '' });
  assert.equal(turboCalls, 1);
  assert.ok(r.transcript.words.length >= 10);
  assert.deepEqual(r.failedWindows, []);
});

test('runner: every model failing throws a rate SttError when all were limits (caller rescues)', async () => {
  const adapters = [adapter('gemini', async () => Promise.reject(new SttError('rate', 'x'))), adapter('cf-whisper-turbo', async () => Promise.reject(new SttError('rate', 'y')))];
  await assert.rejects(runSttEnsemble({ windows: planSttWindows(10), adapters, prepareWindow: wav, promptFor: () => '' }), (e: unknown) => e instanceof SttError && e.kind === 'rate');
});

test('runner: isolated vocals go to Whisper-family models, the full mix to Gemini', async () => {
  const got: Record<string, number> = {};
  const words: Array<[string, number, number]> = [['hey', 0, 0.5]];
  const spy = (id: AsrAdapter['id'], t: ModelTranscript): AsrAdapter => ({ id, transcribe: async (req) => ((got[id] = req.audio.size), t) });
  const adapters = [spy('gemini', T('g', words)), spy('cf-whisper-turbo', T('t', words))];
  const r = await runSttEnsemble({ windows: planSttWindows(5), adapters, prepareWindow: wav, promptFor: () => '', isolate: async () => new Blob([new Uint8Array(7)], { type: 'audio/mpeg' }) });
  assert.equal(got.gemini, 100);
  assert.equal(got['cf-whisper-turbo'], 7);
  assert.equal(r.vocalsIsolated, 1);
  assert.ok(r.memberTranscripts && r.memberTranscripts.some((mt) => mt.source === 'cf-whisper-turbo' && mt.timed));
});

test('timing debiasing + outlier rejection: systematically lagging LLM does not pull acoustic word onsets late', () => {
  const base: Array<[string, number, number]> = [
    ['every', 1.0, 1.3],
    ['single', 1.4, 1.8],
    ['night', 1.9, 2.3],
    ['we', 2.4, 2.6],
    ['dance', 2.7, 3.2],
  ];
  const turbo = T('cf-whisper-turbo', base);
  const nova = T('cf-nova-3', base.map(([w, s, e]) => [w, s + 0.02, e + 0.02]));
  // Gemini lags by +0.35 s everywhere AND has a +2.0 s glitch on "we"
  const gemini = T(
    'gemini',
    base.map(([w, s, e], i) => [w, s + (i === 3 ? 2.0 : 0.35), e + (i === 3 ? 2.0 : 0.35)])
  );
  const r = mergeTranscripts([
    { id: 'gemini', weight: 1.25, timeWeight: 0.55, timed: true, transcript: gemini },
    { id: 'cf-whisper-turbo', weight: 1, timeWeight: 1.15, timed: true, transcript: turbo },
    { id: 'cf-nova-3', weight: 1, timeWeight: 1.2, timed: true, transcript: nova },
  ]);
  assert.equal(r.transcript.words.length, 5);
  for (let i = 0; i < base.length; i++) {
    assert.ok(Math.abs(r.transcript.words[i].start - base[i][1]) < 0.05, `word ${i} drifted: ${r.transcript.words[i].start} vs ${base[i][1]}`);
  }
});

test('non-cascading monotonicity: a long previous end is trimmed instead of pushing the next word start late', () => {
  const a = T('turbo', [
    ['hold', 1.0, 2.2],
    ['on', 1.5, 1.8],
    ['tight', 1.9, 2.3],
  ]);
  const r = mergeTranscripts([m('turbo', 1, a)]);
  assert.equal(r.transcript.words[0].start, 1.0);
  assert.equal(r.transcript.words[0].end, 1.5);
  assert.equal(r.transcript.words[1].start, 1.5);
  assert.equal(r.transcript.words[2].start, 1.9);
});

test('unrelated words seconds apart are not collapsed into one substitution slot', () => {
  const a = T('turbo', [['hello', 1.0, 1.4], ['goodbye', 12.0, 12.5]]);
  const b = T('nova', [['hello', 1.02, 1.4], ['midnight', 6.0, 6.5], ['goodbye', 12.01, 12.5]]);
  const r = mergeTranscripts([m('turbo', 1, a), m('nova', 1, b)]);
  assert.deepEqual(r.transcript.words.map((w) => w.text), ['hello', 'midnight', 'goodbye']);
  assert.ok(Math.abs(r.transcript.words[1].start - 6.0) < 0.05);
});
