import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASR_SOURCES,
  DEFAULT_FREE_SOURCE_PREFS,
  FREE_SOURCES,
  isSourceOn,
  moveAsr,
  normalizeFreeSourcePrefs,
  orderedAsr,
  SOURCE_BY_ID,
  sourceCounts,
  sourceStatus,
  usableAsr,
} from './sttProviders.ts';
import { SPACE_SPECS, CF_MODEL } from './sttAdapters.ts';
import { DEFAULT_SONG_PROVIDER_PREFS, geminiTranscriptionAllowed, migrateGeminiFallback, normalizeProviderPrefs } from './songProviders.ts';
import { keysToEnvNames } from './sttStatus.ts';

test('registry: unique ids, every no-setup source on by default, keyed ones name their key', () => {
  const ids = FREE_SOURCES.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of FREE_SOURCES) {
    if (s.setup === 'key') assert.ok(s.keyName, s.id);
    if (s.category === 'asr') assert.ok(typeof s.weight === 'number', s.id);
  }
  assert.ok(FREE_SOURCES.filter((s) => s.setup !== 'key' && s.id !== 'sep-bs-roformer').every((s) => s.defaultOn));
  // every Space source has a spec, every Worker source a model name
  for (const s of ASR_SOURCES) {
    if (s.space) assert.ok(SPACE_SPECS[s.id as keyof typeof SPACE_SPECS], s.id);
    if (s.runsOn === 'worker') assert.ok(CF_MODEL[s.id as keyof typeof CF_MODEL], s.id);
  }
  const c = sourceCounts();
  assert.equal(c.total, FREE_SOURCES.length);
  assert.ok(c.liveVerified >= 15);
});

test('default order starts Gemini + Cloudflare turbo, and prefs normalise / reorder', () => {
  const order = orderedAsr(DEFAULT_FREE_SOURCE_PREFS);
  assert.deepEqual(order.slice(0, 2), ['gemini', 'cf-whisper-turbo']);
  const p = normalizeFreeSourcePrefs({ enabled: { 'hf-moonshine': false, bogus: true, gemini: 'yes' }, order: ['cf-whisper-turbo', 'cf-whisper-turbo', 'shazam', 'gemini'], parallel: 9 });
  assert.deepEqual(p.enabled, { 'hf-moonshine': false });
  assert.deepEqual(p.order, ['cf-whisper-turbo', 'gemini']);
  assert.equal(p.parallel, 4);
  assert.equal(isSourceOn(p, 'hf-moonshine'), false);
  const moved = moveAsr(DEFAULT_FREE_SOURCE_PREFS, 'cf-whisper-turbo', -1);
  assert.deepEqual(orderedAsr(moved).slice(0, 2), ['cf-whisper-turbo', 'gemini']);
  assert.equal(moveAsr(DEFAULT_FREE_SOURCE_PREFS, 'gemini', -1), DEFAULT_FREE_SOURCE_PREFS);
});

test('status: needs free key / needs Worker update / limit reached / busy / off', () => {
  const p = DEFAULT_FREE_SOURCE_PREFS;
  assert.equal(sourceStatus(SOURCE_BY_ID.gladia, p, {}), 'needs-key');
  assert.equal(sourceStatus(SOURCE_BY_ID.gladia, p, { keys: { GLADIA_API_KEY: true } }), 'ready');
  assert.equal(sourceStatus(SOURCE_BY_ID['cf-nova-3'], p, { workerModels: ['whisper-large-v3-turbo', 'whisper'] }), 'needs-redeploy');
  assert.equal(sourceStatus(SOURCE_BY_ID['cf-nova-3'], p, { workerModels: ['whisper-large-v3-turbo', 'whisper', 'nova-3'] }), 'ready');
  assert.equal(sourceStatus(SOURCE_BY_ID.gemini, p, { coolUntil: { gemini: 2000 }, now: 1000 }), 'limit');
  assert.equal(sourceStatus(SOURCE_BY_ID.gemini, p, { missing: new Set(['gemini']) }), 'needs-key');
  assert.equal(sourceStatus(SOURCE_BY_ID['hf-qwen3-asr-demo'], p, { busy: new Set(['hf-qwen3-asr-demo']) }), 'busy');
  assert.equal(sourceStatus(SOURCE_BY_ID.gemini, { ...p, enabled: { gemini: false } }, {}), 'off');
  const usable = usableAsr(p, { workerModels: ['whisper-large-v3-turbo', 'whisper'] });
  assert.ok(usable.includes('gemini') && !usable.includes('cf-nova-3') && !usable.includes('groq-whisper'));
});

test('Gemini transcription is ON by default again; older saves migrate to ON; a v3 "off" is kept', () => {
  assert.equal(DEFAULT_SONG_PROVIDER_PREFS.geminiFallback, true);
  assert.equal(geminiTranscriptionAllowed(DEFAULT_SONG_PROVIDER_PREFS), true);
  assert.equal(normalizeProviderPrefs({ geminiFallback: false, defaultsVersion: 2 }).geminiFallback, true);
  assert.equal(normalizeProviderPrefs({ geminiFallback: false }).geminiFallback, true);
  const off = normalizeProviderPrefs({ geminiFallback: false, defaultsVersion: 3 });
  assert.equal(off.geminiFallback, false);
  assert.equal(geminiTranscriptionAllowed(off), false);
  assert.equal(migrateGeminiFallback(undefined, 3), true);
  // the Models list prefs ride along and are normalised
  assert.equal(normalizeProviderPrefs({ freeSources: { parallel: 2 } }).freeSources.parallel, 2);
  assert.equal(normalizeProviderPrefs({}).enabled.gemini, true); // Gemini may find the song again
});

test('server key names map to the env names the registry uses', () => {
  assert.deepEqual(keysToEnvNames({ groq: true, deepgram: false, MISTRAL_API_KEY: true }), { GROQ_API_KEY: true, DEEPGRAM_API_KEY: false, MISTRAL_API_KEY: true });
});
