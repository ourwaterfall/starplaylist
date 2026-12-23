import { test } from 'node:test';
import assert from 'node:assert/strict';
import { childController, StepTimeoutError, withTimeout } from './stepTimeout';

test('a step past its cap rejects and calls onTimeout (which aborts the work)', async () => {
  const { ctrl } = childController();
  await assert.rejects(withTimeout(new Promise(() => {}), 20, 'Song search', () => ctrl.abort()), (e: unknown) => e instanceof StepTimeoutError && /Song search took longer/.test((e as Error).message));
  assert.ok(ctrl.signal.aborted);
});

test('a step that finishes in time passes its result / error through', async () => {
  assert.equal(await withTimeout(Promise.resolve(7), 50, 'x'), 7);
  await assert.rejects(withTimeout(Promise.reject(new Error('boom')), 50, 'x'), /boom/);
});

test('a child controller follows its parent', () => {
  const parent = new AbortController();
  const { ctrl, done } = childController(parent.signal);
  parent.abort();
  assert.ok(ctrl.signal.aborted);
  done();
});
