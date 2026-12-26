import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SONG_PROVIDER_PREFS,
  FREE_TRANSCRIPTION_ORDER,
  QuotaCooldown,
  TRANSCRIPTION_MODELS,
  effectiveTranscriptionModel,
  freeRotationOrder,
  isQuotaError,
  migrateTranscriptionDefault,
  normalizeProviderPrefs,
} from './songProviders.ts';

test('default: "Free models first", Gemini Transcribe 1 off, on-device base', () => {
  assert.equal(DEFAULT_SONG_PROVIDER_PREFS.transcription, 'free-auto');
  assert.equal(DEFAULT_SONG_PROVIDER_PREFS.geminiTranscribe1, false);
  assert.equal(DEFAULT_SONG_PROVIDER_PREFS.localModel, 'base');
  assert.equal(TRANSCRIPTION_MODELS[0].id, 'free-auto');
  // Gemini stays in the list (opt-in), last
  const ids = TRANSCRIPTION_MODELS.map((m) => m.id);
  assert.ok(ids.indexOf('gemini') > ids.indexOf('ovh-whisper'));
  assert.ok(ids.includes('gemini-transcribe-1'));
});

test('one-time migration: a save from the Gemini-default days moves to "Free models first"; a later deliberate Gemini stays', () => {
  // old saves (no version) that say gemini / gemini-transcribe-1 / nothing
  assert.equal(normalizeProviderPrefs({ transcription: 'gemini' }).transcription, 'free-auto');
  assert.equal(normalizeProviderPrefs({ transcription: 'gemini-transcribe-1' }).transcription, 'free-auto');
  assert.equal(normalizeProviderPrefs({}).transcription, 'free-auto');
  // a non-Gemini pick is always kept
  assert.equal(normalizeProviderPrefs({ transcription: 'deepgram' }).transcription, 'deepgram');
  // after the move (version 2) Gemini is a deliberate choice
  const migrated = normalizeProviderPrefs({ transcription: 'gemini' });
  assert.equal(migrated.defaultsVersion, 3);
  assert.equal(normalizeProviderPrefs({ ...migrated, transcription: 'gemini' }).transcription, 'gemini');
  assert.equal(migrateTranscriptionDefault('gemini-transcribe-1', 2), 'gemini-transcribe-1');
  assert.equal(migrateTranscriptionDefault('nonsense', 2), 'free-auto');
});

test('prefs keep the on-device size and the Gemini Transcribe 1 opt-in, and clean bad values', () => {
  const p = normalizeProviderPrefs({ localModel: 'large-v3-turbo', geminiTranscribe1: true, defaultsVersion: 2 });
  assert.equal(p.localModel, 'large-v3-turbo');
  assert.equal(p.geminiTranscribe1, true);
  const bad = normalizeProviderPrefs({ localModel: 'huge', geminiTranscribe1: 'yes' });
  assert.equal(bad.localModel, 'base');
  assert.equal(bad.geminiTranscribe1, false);
});

test('a picked keyed model without its key → "Free models first"; free-auto / on-device need no key', () => {
  const p = { ...DEFAULT_SONG_PROVIDER_PREFS };
  assert.equal(effectiveTranscriptionModel({ ...p, transcription: 'cohere-transcribe' }, {}), 'free-auto');
  assert.equal(effectiveTranscriptionModel({ ...p, transcription: 'cohere-transcribe' }, { cohere: true }), 'cohere-transcribe');
  assert.equal(effectiveTranscriptionModel({ ...p, transcription: 'gpu-align' }, { gpuserver: true }), 'gpu-align');
  assert.equal(effectiveTranscriptionModel({ ...p, transcription: 'local-whisper' }, {}), 'local-whisper');
  assert.equal(effectiveTranscriptionModel({ ...p, transcription: 'free-auto' }, {}), 'free-auto');
});

test('free rotation: only models with their key, in order, OVH (no key) last; the aligner first only with lyrics', () => {
  assert.deepEqual(freeRotationOrder({}), ['ovh-whisper']);
  assert.deepEqual(freeRotationOrder({ groq: true }), ['groq-whisper', 'groq-whisper-turbo', 'ovh-whisper']);
  const all = freeRotationOrder({ groq: true, cohere: true, elevenlabs: true, deepgram: true, assemblyai: true, gpuserver: true, huggingface: true }, { hasOfficialLyrics: true });
  assert.deepEqual(all, FREE_TRANSCRIPTION_ORDER);
  assert.equal(freeRotationOrder({ gpuserver: true }, { hasOfficialLyrics: false })[0], 'gpu-whisper');
  assert.equal(freeRotationOrder({ gpuserver: true }, { hasOfficialLyrics: true })[0], 'gpu-align');
  // Gemini and paid models are never in the free rotation
  assert.ok(!all.includes('gemini') && !all.includes('gemini-transcribe-1') && !all.includes('openrouter-whisper') && !all.includes('whisperx'));
});

test('free rotation skips a model that just ran out of quota, until its cooldown ends', () => {
  let now = 1000;
  const cd = new QuotaCooldown(() => now);
  cd.mark('groq-whisper', 'key1', 60_000);
  const order = () => freeRotationOrder({ groq: true }, { coolingDown: (m) => cd.active(m, 'key1') });
  assert.deepEqual(order(), ['groq-whisper-turbo', 'ovh-whisper']);
  // another key is not affected
  assert.equal(cd.active('groq-whisper', 'key2'), false);
  now += 61_000;
  assert.deepEqual(order(), ['groq-whisper', 'groq-whisper-turbo', 'ovh-whisper']);
});

test('quota errors: 429 / 402 / "quota" / "rate limit" rotate', () => {
  assert.ok(isQuotaError(Object.assign(new Error('Groq Whisper: HTTP 429'), { status: 429 })));
  assert.ok(isQuotaError(Object.assign(new Error('x'), { status: 402 })));
  assert.ok(isQuotaError(new Error('Cohere Transcribe: HTTP 429 — You are using a Trial key, which is limited to 1000 API calls / month')));
  assert.ok(isQuotaError(new Error('Rate limit reached for model whisper-large-v3-turbo')));
  assert.ok(isQuotaError(new Error('You have exceeded your monthly included credits')));
  assert.ok(!isQuotaError(new Error('Cohere Transcribe: HTTP 400 — bad file')));
});
