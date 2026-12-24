import test from 'node:test';
import assert from 'node:assert/strict';
import { geminiImageModels, parseHordeModels, pickHordeImageModels, pickHordeTextModel, rankGeminiTextModels } from './cloudCatalog.ts';

const GEN = ['generateContent', 'countTokens'];

test('Gemini: newest stable Flash-Lite is the default, then Flash; previews, Pro and Gemma after; non-chat models dropped', () => {
  const ranked = rankGeminiTextModels([
    { name: 'models/gemini-2.5-pro', supportedActions: GEN },
    { name: 'models/gemini-2.5-flash', supportedActions: GEN },
    { name: 'models/gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite', supportedActions: GEN },
    { name: 'models/gemini-3.5-flash', supportedActions: GEN },
    { name: 'models/gemini-3.8-flash-preview', supportedActions: GEN },
    { name: 'models/gemini-2.5-flash-lite', supportedActions: GEN },
    { name: 'models/gemma-3-27b-it', supportedActions: GEN },
    { name: 'models/gemini-1.5-flash', supportedActions: GEN },
    { name: 'models/text-embedding-004', supportedActions: ['embedContent'] },
    { name: 'models/gemini-embedding-001', supportedActions: ['embedContent'] },
    { name: 'models/gemini-2.5-flash-preview-tts', supportedActions: GEN },
    { name: 'models/gemini-2.5-flash-image', supportedActions: GEN },
    { name: 'models/gemini-live-2.5-flash', supportedActions: ['bidiGenerateContent'] },
    { name: 'models/gemini-3.5-flash-lite', supportedActions: GEN },
  ]);
  const ids = ranked.map((m) => m.id);
  assert.equal(ids[0], 'gemini-3.5-flash-lite');
  assert.equal(ranked[0].label, 'Gemini 3.5 Flash-Lite');
  assert.equal(ids[1], 'gemini-2.5-flash-lite');
  assert.equal(ids[2], 'gemini-3.5-flash');
  assert.ok(ids.indexOf('gemini-3.8-flash-preview') > ids.indexOf('gemini-2.5-flash'));
  assert.ok(ids.indexOf('gemma-3-27b-it') > ids.indexOf('gemini-2.5-pro'));
  for (const bad of ['gemini-1.5-flash', 'text-embedding-004', 'gemini-embedding-001', 'gemini-2.5-flash-preview-tts', 'gemini-2.5-flash-image', 'gemini-live-2.5-flash']) assert.ok(!ids.includes(bad), bad);
  assert.equal(new Set(ids).size, ids.length, 'no duplicates');
  assert.ok(ranked.every((m) => m.provider === 'gemini' && m.kind === 'text'));
});

test('Gemini image models: only generateContent "image" models, stable first', () => {
  const imgs = geminiImageModels([
    { name: 'models/gemini-3.5-flash-image-preview', supportedActions: GEN },
    { name: 'models/gemini-2.5-flash-image', supportedActions: GEN },
    { name: 'models/imagen-4.0-generate-001', supportedActions: ['predict'] },
    { name: 'models/gemini-3.5-flash', supportedActions: GEN },
  ]);
  assert.deepEqual(imgs.map((m) => m.id), ['gemini-2.5-flash-image', 'gemini-3.5-flash-image-preview']);
  assert.deepEqual(geminiImageModels([{ name: 'models/gemini-3.5-flash', supportedActions: GEN }]), []);
});

// shapes as AI Horde returned them on 2026-12-24 (/api/v2/status/models?type=text)
const HORDE_TEXT = [
  { performance: 74.9, queued: 0, jobs: 0, eta: 0, type: 'text', name: 'koboldcpp/Llama-3-Lumimaid-8B-v0.1', count: 8 },
  { performance: 3.9, queued: 0, jobs: 0, eta: 0, type: 'text', name: 'koboldcpp/gemma-4-31B-it-heretic', count: 8 },
  { performance: 20.8, queued: 5354, jobs: 12, eta: 42, type: 'text', name: 'aphrodite/TheDrummer/Skyfall-31B-v4.2', count: 6 },
  { performance: 11.2, queued: 0, jobs: 0, eta: 0, type: 'text', name: 'koboldcpp/Llama-3.2-3B-Instruct', count: 5 },
  { performance: 18.6, queued: 14052, jobs: 12, eta: 151, type: 'text', name: 'Qwen/Qwen3.8-Flash-Next', count: 5 },
  { performance: 3.6, queued: 0, jobs: 0, eta: 0, type: 'text', name: 'koboldcpp/gemma-4-31B-it-heretic', count: 4 },
  { performance: 0, queued: 0, jobs: 0, eta: 0, type: 'text', name: 'koboldcpp/offline-model', count: 0 },
];

test('Horde: live list parsed, duplicates merged, offline models dropped, busiest first', () => {
  const ms = parseHordeModels(HORDE_TEXT, 'text');
  assert.equal(ms.length, 5);
  const heretic = ms.find((m) => m.id === 'koboldcpp/gemma-4-31B-it-heretic')!;
  assert.equal(heretic.workers, 12);
  assert.equal(ms[0].id, 'koboldcpp/gemma-4-31B-it-heretic');
  const qwen = ms.find((m) => m.id === 'Qwen/Qwen3.8-Flash-Next')!;
  assert.equal(qwen.etaSec, 151);
  assert.equal(qwen.queued, 14052);
  assert.match(qwen.speed, /very slow/);
  assert.equal(qwen.label, 'Qwen3.8-Flash-Next');
  assert.deepEqual(parseHordeModels({ nope: 1 }, 'text'), []);
  assert.deepEqual(parseHordeModels(null, 'image'), []);
});

test('Horde: default text model is an instruct model with a short queue, never a roleplay finetune', () => {
  const pick = pickHordeTextModel(parseHordeModels(HORDE_TEXT, 'text'));
  assert.equal(pick?.id, 'koboldcpp/Llama-3.2-3B-Instruct');
  assert.equal(pickHordeTextModel([]), null);
});

test('Horde: image models with the shortest wait first', () => {
  const ms = parseHordeModels(
    [
      { name: 'Z-Image-Turbo', count: 5, eta: 1399 },
      { name: 'AlbedoBase XL 3.1', count: 4, eta: 34 },
      { name: 'Anima-Turbo-v1.1', count: 4, eta: 91 },
      { name: 'Some NSFW model', count: 9, eta: 1 },
    ],
    'image'
  );
  assert.deepEqual(pickHordeImageModels(ms, 2), ['AlbedoBase XL 3.1', 'Anima-Turbo-v1.1']);
});
