import test from 'node:test';
import assert from 'node:assert/strict';
import { isPlaceholderKey, resolveGeminiKeyFromEnv } from './geminiKey.ts';

test('GEMINI_API_KEY wins; API_KEY / GOOGLE_API_KEY are used when it is missing', () => {
  assert.equal(resolveGeminiKeyFromEnv({ GEMINI_API_KEY: 'AIzaSyGemini0000000000', API_KEY: 'AIzaSyOther00000000000' }), 'AIzaSyGemini0000000000');
  assert.equal(resolveGeminiKeyFromEnv({ API_KEY: 'AIzaSyOther00000000000' }), 'AIzaSyOther00000000000');
  assert.equal(resolveGeminiKeyFromEnv({ GOOGLE_API_KEY: '"AIzaSyQuoted0000000000"' }), 'AIzaSyQuoted0000000000');
});

test('the .env.example placeholder is no key', () => {
  assert.ok(isPlaceholderKey('MY_GEMINI_API_KEY'));
  assert.ok(isPlaceholderKey(''));
  assert.ok(isPlaceholderKey(undefined));
  assert.equal(resolveGeminiKeyFromEnv({ GEMINI_API_KEY: 'MY_GEMINI_API_KEY' }), '');
  assert.equal(resolveGeminiKeyFromEnv({ GEMINI_API_KEY: 'MY_GEMINI_API_KEY', API_KEY: 'AIzaSyReal000000000000' }), 'AIzaSyReal000000000000');
});
