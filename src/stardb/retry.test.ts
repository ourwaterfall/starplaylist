import test from 'node:test';
import assert from 'node:assert/strict';
import { isTransientError, withTimeout } from './retry';

test('a write that never answers fails fast instead of hanging (and is retryable)', async () => {
  const never = new Promise<number>(() => undefined);
  await assert.rejects(withTimeout(never, 30, 'The cloud'), (e: Error) => /did not answer/.test(e.message) && isTransientError(e));
  assert.equal(await withTimeout(Promise.resolve(5), 30), 5);
});
