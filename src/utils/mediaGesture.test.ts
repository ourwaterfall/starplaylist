import test from 'node:test';
import assert from 'node:assert/strict';
import { primeMediaInGesture } from './mediaGesture';

function fakeMedia(opts: { paused?: boolean; muted?: boolean; playThrows?: boolean } = {}) {
  const calls: string[] = [];
  const el = {
    paused: opts.paused ?? true,
    muted: opts.muted ?? false,
    play() {
      calls.push(`play muted=${el.muted}`);
      if (opts.playThrows) throw new Error('no source');
      return Promise.reject(new DOMException('interrupted', 'AbortError'));
    },
    pause() {
      calls.push('pause');
    },
  };
  return { el: el as unknown as HTMLMediaElement, calls, raw: el };
}

test('primeMediaInGesture: muted play() then pause() inside the tap, muted state put back', () => {
  const { el, calls, raw } = fakeMedia({ muted: false });
  primeMediaInGesture(el);
  assert.deepEqual(calls, ['play muted=true', 'pause']);
  assert.equal(raw.muted, false);
});

test('primeMediaInGesture: leaves a playing element alone, survives a throwing play(), keeps a muted user muted', () => {
  const playing = fakeMedia({ paused: false });
  primeMediaInGesture(playing.el);
  assert.deepEqual(playing.calls, []);

  const broken = fakeMedia({ playThrows: true, muted: false });
  assert.doesNotThrow(() => primeMediaInGesture(broken.el));
  assert.equal(broken.raw.muted, false);

  const muted = fakeMedia({ muted: true });
  primeMediaInGesture(muted.el);
  assert.equal(muted.raw.muted, true);
  primeMediaInGesture(null);
});
