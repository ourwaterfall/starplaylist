import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModelChain, isModelUnavailableError, LYRICS_FALLBACK_MODEL, withModelFallback } from './modelFallback.ts';

test('fallback model id is gemini-3.5-flash-lite and goes last', () => {
  assert.equal(LYRICS_FALLBACK_MODEL, 'gemini-3.5-flash-lite');
  assert.deepEqual(buildModelChain('gemini-helium'), ['gemini-helium', 'gemini-3.5-flash-lite']);
  assert.deepEqual(buildModelChain('gemini-3.5-transcribe', 'gemini-helium', 'gemini-helium'), [
    'gemini-3.5-transcribe',
    'gemini-helium',
    'gemini-3.5-flash-lite',
  ]);
  assert.deepEqual(buildModelChain('gemini-3.5-flash-lite'), ['gemini-3.5-flash-lite']);
});

test('unavailable errors are recognised, auth and input errors are not', () => {
  for (const msg of [
    '404 NOT_FOUND: models/gemini-helium is not found for API version v1beta',
    '429 RESOURCE_EXHAUSTED: quota exceeded',
    '503 UNAVAILABLE: The model is overloaded. Please try again later.',
    '500 INTERNAL error',
    '408 Request timeout',
    'DEADLINE_EXCEEDED: timed out waiting for model',
  ]) {
    assert.equal(isModelUnavailableError(new Error(msg)), true, msg);
  }
  for (const msg of ['400 API_KEY_INVALID', '403 PERMISSION_DENIED', '400 INVALID_ARGUMENT: bad schema']) {
    assert.equal(isModelUnavailableError(new Error(msg)), false, msg);
  }
});

test('withModelFallback keeps order and only falls back on unavailable errors', async () => {
  const tried: string[] = [];
  const out = await withModelFallback(
    buildModelChain('gemini-3.5-transcribe', 'gemini-helium'),
    async (model) => {
      tried.push(model);
      if (model !== 'gemini-3.5-flash-lite') throw new Error('503 UNAVAILABLE overloaded');
      return 'lyrics';
    },
    'test',
    () => {}
  );
  assert.equal(out, 'lyrics');
  assert.deepEqual(tried, ['gemini-3.5-transcribe', 'gemini-helium', 'gemini-3.5-flash-lite']);

  const tried2: string[] = [];
  await assert.rejects(
    withModelFallback(
      buildModelChain('gemini-helium'),
      async (model) => {
        tried2.push(model);
        throw new Error('400 INVALID_ARGUMENT');
      },
      'test',
      () => {}
    ),
    /INVALID_ARGUMENT/
  );
  assert.deepEqual(tried2, ['gemini-helium']);

  // primary succeeds -> fallback never called
  const tried3: string[] = [];
  await withModelFallback(buildModelChain('gemini-helium'), async (m) => (tried3.push(m), 1), 'test', () => {});
  assert.deepEqual(tried3, ['gemini-helium']);
});
