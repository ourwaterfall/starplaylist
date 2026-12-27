import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildModelChain,
  generationConfigFor,
  isModelUnavailableError,
  LYRICS_FALLBACK_MODEL,
  LYRICS_LAST_RESORT_MODEL,
  prioritizeAvailableModels,
  usualModels,
  withModelFallback,
  wordSyncAttemptTimeoutMs,
  wordSyncThinkingLevel,
} from './modelFallback.ts';

test('order: configured models, then gemini-3.5-flash-lite, then gemini-3.8-flash last', () => {
  assert.equal(LYRICS_FALLBACK_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(LYRICS_LAST_RESORT_MODEL, 'gemini-3.8-flash');
  assert.deepEqual(buildModelChain('gemini-helium'), ['gemini-helium', 'gemini-3.5-flash-lite', 'gemini-3.8-flash']);
  assert.deepEqual(buildModelChain('gemini-3.5-transcribe', 'gemini-helium', 'gemini-helium'), [
    'gemini-3.5-transcribe',
    'gemini-helium',
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
  ]);
  assert.deepEqual(buildModelChain('gemini-3.5-flash-lite'), ['gemini-3.5-flash-lite', 'gemini-3.8-flash']);
  assert.deepEqual(buildModelChain('gemini-3.5-flash-lite', 'gemini-helium'), ['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-3.8-flash']);
  assert.deepEqual(usualModels(buildModelChain('gemini-helium')), ['gemini-helium', 'gemini-3.5-flash-lite']);
});

test('gemini-3.8-flash never gets a minimal thinking level or a thinking budget', () => {
  assert.deepEqual(generationConfigFor('gemini-3.8-flash', { thinking_level: 'minimal', thinking_budget: 0, temperature: 0.2 }), {
    thinking_level: 'low',
    temperature: 0.2,
  });
  assert.deepEqual(generationConfigFor('gemini-3.8-flash', { thinkingConfig: { thinkingBudget: 128, thinkingLevel: 'minimal' } }), {
    thinkingConfig: { thinkingLevel: 'low' },
  });
  assert.deepEqual(generationConfigFor('gemini-3.8-flash', { thinking_level: 'medium' }), { thinking_level: 'medium' });
  // other models get their config untouched
  const cfg = { thinking_level: 'minimal', thinking_budget: 0 };
  assert.equal(generationConfigFor('gemini-3.5-flash-lite', cfg), cfg);
});

test('gemini-3.8-flash is reached only after every usual model is unavailable', async () => {
  for (const msg of ['404 NOT_FOUND', '429 RESOURCE_EXHAUSTED quota', '500 INTERNAL', '502 Bad Gateway', '503 UNAVAILABLE', '504 Gateway Timeout']) {
    const tried: string[] = [];
    const out = await withModelFallback(
      buildModelChain('gemini-helium'),
      async (model) => {
        tried.push(model);
        if (model !== 'gemini-3.8-flash') throw new Error(msg);
        return 'ok';
      },
      'test',
      () => {}
    );
    assert.equal(out, 'ok', msg);
    assert.deepEqual(tried, ['gemini-helium', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'], msg);
  }
  for (const msg of ['401 UNAUTHENTICATED', '403 PERMISSION_DENIED', '400 API_KEY_INVALID', '400 INVALID_ARGUMENT: bad schema']) {
    const tried: string[] = [];
    await assert.rejects(
      withModelFallback(buildModelChain('gemini-helium'), async (m) => {
        tried.push(m);
        throw new Error(msg);
      }, 'test', () => {})
    );
    assert.deepEqual(tried, ['gemini-helium'], msg);
  }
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
  for (const msg of [
    '400 API_KEY_INVALID',
    '402 {"error":{"code":402,"message":"Your prepayment credits are depleted. Adding funds can also move you to a higher tier with higher rate limits."}}',
    '403 PERMISSION_DENIED',
    '400 INVALID_ARGUMENT: bad schema',
  ]) {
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

test('wordSyncThinkingLevel and wordSyncAttemptTimeoutMs keep helium fast and leave fallback budget', () => {
  assert.equal(wordSyncThinkingLevel('gemini-helium', 'chunk'), 'medium');
  assert.equal(wordSyncThinkingLevel('gemini-helium', 'closeup'), 'medium');
  assert.equal(wordSyncThinkingLevel('gemini-3.5-flash-lite', 'chunk'), 'low');
  assert.equal(wordSyncThinkingLevel('gemini-3.5-flash-lite', 'closeup'), 'low');
  assert.ok(wordSyncAttemptTimeoutMs('gemini-helium', 'chunk') < 30_000);
  assert.ok(wordSyncAttemptTimeoutMs('gemini-3.5-flash-lite', 'chunk') < wordSyncAttemptTimeoutMs('gemini-helium', 'chunk'));
  assert.ok(wordSyncAttemptTimeoutMs('gemini-helium', 'closeup') <= 15_000);
});

test('prioritizeAvailableModels moves cooling models to the back and withModelFallback stops when aborted', async () => {
  const chain = buildModelChain('gemini-helium');
  assert.deepEqual(
    prioritizeAvailableModels(chain, (m) => m === 'gemini-helium'),
    ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-helium']
  );

  const ctrl = new AbortController();
  const tried: string[] = [];
  const unavailable: string[] = [];
  await assert.rejects(
    withModelFallback(
      chain,
      async (m) => {
        tried.push(m);
        ctrl.abort(new Error('chunk cancelled'));
        throw new Error('Request timed out');
      },
      'Word sync',
      () => {},
      {
        signal: ctrl.signal,
        onUnavailable: (m) => unavailable.push(m),
      }
    )
  );
  assert.deepEqual(tried, ['gemini-helium'], 'must not invoke fallback model after outer signal aborted');
  assert.deepEqual(unavailable, []);
});
