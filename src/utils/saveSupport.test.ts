import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadCountsAsSaved, isEmbeddedFrame } from './exportQueue/saveSupport';

test('embedded detection: own tab, iframe, and a cross-origin parent that throws', () => {
  const w = {} as { self: unknown; top: unknown };
  w.self = w;
  w.top = w;
  assert.equal(isEmbeddedFrame(w), false);
  assert.equal(isEmbeddedFrame({ self: {}, top: {} }), true);
  const throwing = {
    self: {},
    get top(): unknown {
      throw new Error('SecurityError');
    },
  };
  assert.equal(isEmbeddedFrame(throwing), true);
  assert.equal(isEmbeddedFrame(undefined), false);
});

test('a download click only counts as saved outside an embedding frame', () => {
  assert.equal(downloadCountsAsSaved({ embedded: true }), false);
  assert.equal(downloadCountsAsSaved({ embedded: false }), true);
});
