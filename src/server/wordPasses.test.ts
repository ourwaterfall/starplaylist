import test from 'node:test';
import assert from 'node:assert/strict';
import { geminiWordPasses, WORD_PASS_COUNT } from './wordPasses';

test('5x effort: Normal 6, Powerful 12, Ultra Max 24 Gemini word passes on different windows', () => {
  assert.deepEqual(WORD_PASS_COUNT, { normal: 6, power: 12, ultra: 24 });
  for (const [effort, n] of [['', 6], ['power', 12], ['ultra', 24]] as const) {
    const passes = geminiWordPasses(effort, 240);
    assert.equal(passes.length, n);
    // every pass has its own name and its own audio windows (independent votes)
    assert.equal(new Set(passes.map((p) => p[0])).size, n);
    assert.equal(new Set(passes.map((p) => `${p[1]}/${p[2]}`)).size, n);
    assert.equal(passes[0][0], 'gemini-words');
    assert.equal(passes[1][0], 'gemini-words-b');
  }
});

test('a short clip does not repeat the same whole-clip window more than 3 times', () => {
  const passes = geminiWordPasses('ultra', 20);
  const whole = passes.filter((p) => p[1] >= 20);
  assert.ok(whole.length <= 3);
  assert.ok(passes.length >= 5, 'the shorter windows still run');
});
