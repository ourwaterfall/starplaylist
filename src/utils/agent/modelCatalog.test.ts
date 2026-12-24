import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog, customModelFromId, deviceFit, familyOf, filterCatalog, formatMB, fromWebLlmRecord, memoryBudgetMB, paramsFromId, recommendChatModel, type DeviceInfo, type WebLlmRecord } from './modelCatalog.ts';

const lib = (id: string) => `https://example.com/${id}.wasm`;
const LIST: WebLlmRecord[] = [
  { model: 'https://huggingface.co/mlc-ai/Qwen3-4B-q4f16_1-MLC', model_id: 'Qwen3-4B-q4f16_1-MLC', model_lib: lib('q3'), vram_required_MB: 3431.59, low_resource_required: true },
  { model: 'x', model_id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', model_lib: lib('q15'), vram_required_MB: 1629.75, low_resource_required: true },
  { model: 'x', model_id: 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC', model_lib: lib('q15f32'), vram_required_MB: 1888.97, low_resource_required: true },
  { model: 'x', model_id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC', model_lib: lib('l1'), vram_required_MB: 879.04, low_resource_required: true },
  { model: 'x', model_id: 'Llama-3.2-1B-Instruct-q4f32_1-MLC', model_lib: lib('l1f32'), vram_required_MB: 1128.82, low_resource_required: true },
  { model: 'x', model_id: 'SmolLM2-360M-Instruct-q4f16_1-MLC', model_lib: lib('s'), vram_required_MB: 376.06, required_features: ['shader-f16'] },
  { model: 'x', model_id: 'Llama-3.1-8B-Instruct-q4f16_1-MLC', model_lib: lib('l8'), vram_required_MB: 5001 },
  { model: 'x', model_id: 'snowflake-arctic-embed-m-q0f32-MLC-b32', model_lib: lib('e'), vram_required_MB: 1407, model_type: 1 },
];
const phone: DeviceInfo = { webgpu: true, shaderF16: true, memoryGB: 8, mobile: true };
const desktop: DeviceInfo = { webgpu: true, shaderF16: true, memoryGB: 8, mobile: false };
const noGpu: DeviceInfo = { webgpu: false, shaderF16: false, memoryGB: 4, mobile: true };

test('names: family, parameters, sizes', () => {
  assert.equal(familyOf('Qwen2.5-1.5B-Instruct-q4f16_1-MLC'), 'Qwen 2.5');
  assert.equal(familyOf('Hermes-3-Llama-3.2-3B-q4f16_1-MLC'), 'Hermes');
  assert.equal(familyOf('HuggingFaceTB/SmolLM2-360M-Instruct'), 'SmolLM 2');
  assert.equal(paramsFromId('SmolLM2-360M-Instruct-q4f16_1-MLC'), 0.36);
  assert.equal(paramsFromId('Qwen2.5-1.5B-Instruct-q4f16_1-MLC'), 1.5);
  assert.equal(paramsFromId('gemma-4-E2B-it-q4f16_1-MLC'), 2);
  const m = fromWebLlmRecord(LIST[3]);
  assert.equal(m.vramMB, 879);
  assert.ok(m.downloadMB > 500 && m.downloadMB < 800, `llama 1B download ${m.downloadMB}`);
  assert.equal(fromWebLlmRecord(LIST[7]).kind, 'embedding');
  assert.equal(formatMB(1630), '1.6 GB');
  assert.equal(formatMB(376), '376 MB');
});

test('device fit: shader-f16, WebGPU and memory', () => {
  const smol = fromWebLlmRecord(LIST[5]);
  assert.equal(deviceFit(smol, phone), 'fits');
  assert.equal(deviceFit(smol, { ...phone, shaderF16: false }), 'unsupported');
  assert.equal(deviceFit(smol, noGpu), 'unsupported');
  assert.equal(deviceFit(fromWebLlmRecord(LIST[6]), phone), 'too-big');
  assert.ok(memoryBudgetMB(desktop) >= 6000);
});

test('recommendation: phone gets a ~1.5B model, desktop the 4B, no-f16 the q4f32 build, no WebGPU a WASM model', () => {
  const cat = buildCatalog(LIST);
  assert.equal(recommendChatModel(cat, phone)?.id, 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC');
  assert.equal(recommendChatModel(cat, desktop)?.id, 'Qwen3-4B-q4f16_1-MLC');
  assert.equal(recommendChatModel(cat, { ...phone, shaderF16: false })?.id, 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC');
  assert.equal(recommendChatModel(cat, { ...phone, memoryGB: 4 })?.id, 'Llama-3.2-1B-Instruct-q4f16_1-MLC');
  const wasm = recommendChatModel(cat, noGpu);
  assert.equal(wasm?.runtime, 'transformers');
  assert.equal(wasm?.needsWebGPU, false);
});

test('filtering: query, kind, fits-only; fitting models first', () => {
  const cat = buildCatalog(LIST);
  const chat = filterCatalog(cat, { kind: 'chat' }, phone);
  assert.ok(chat.every((m) => m.kind === 'chat'));
  assert.notEqual(chat[chat.length - 1].id, 'SmolLM2-360M-Instruct-q4f16_1-MLC');
  const fits = filterCatalog(cat, { fitsOnly: true, runtime: 'webllm' }, phone);
  assert.ok(!fits.some((m) => m.id.startsWith('Llama-3.1-8B')));
  assert.deepEqual(filterCatalog(cat, { query: 'llama 1b' }, phone).map((m) => m.id).sort(), ['Llama-3.2-1B-Instruct-q4f16_1-MLC', 'Llama-3.2-1B-Instruct-q4f32_1-MLC']);
  assert.ok(filterCatalog(cat, { kind: 'speech' }, noGpu).every((m) => m.family === 'Whisper'));
});

test('custom models: MLC ids reuse a matching model lib, others run with transformers.js', () => {
  const mlc = customModelFromId('https://huggingface.co/someone/Qwen2.5-1.5B-Instruct-abliterated-q4f16_1-MLC', LIST);
  assert.equal(mlc, null); // no lib with that base name and none given
  const given = customModelFromId('someone/MyModel-1B-q4f16_1-MLC', LIST, 'https://x/lib.wasm');
  assert.equal(given?.runtime, 'webllm');
  assert.equal(given?.custom?.model_lib, 'https://x/lib.wasm');
  const reuse = customModelFromId('mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC', LIST);
  assert.equal(reuse?.custom?.model_lib, lib('q15'));
  const onnx = customModelFromId('onnx-community/Qwen2.5-0.5B-Instruct', LIST);
  assert.equal(onnx?.runtime, 'transformers');
  assert.equal(customModelFromId('not a repo', LIST), null);
});
