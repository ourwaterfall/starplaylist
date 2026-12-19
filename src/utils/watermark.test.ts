import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMATION_STYLES, DEFAULT_STYLE_CONFIG } from '../data/presets';
import {
  WM_BLINK_HALF_SEC,
  WM_IDLE_SEC,
  computeTypingState,
  computeWatermarkPlacement,
} from './watermark';
import { presetDefaults } from './styleSettings';

test('watermark text defaults to blank for every style (no preset handle anywhere)', () => {
  assert.equal(DEFAULT_STYLE_CONFIG.watermarkText, '');
  for (const p of ANIMATION_STYLES) {
    assert.equal(presetDefaults(p.id).watermarkText, '', `${p.id} default watermark must be blank`);
    assert.notEqual(p.patch.watermarkText, '@ilhmzhm');
  }
});

test('typing watermark: 60–90ms per char, 530ms crisp blink, loops deterministically', () => {
  const text = '@yourhandle';
  // idle: cursor blinks at 530 ms
  assert.equal(computeTypingState(0.1, text).cursorOn, true);
  assert.equal(computeTypingState(WM_BLINK_HALF_SEC + 0.05, text).cursorOn, false);
  assert.equal(computeTypingState(0.1, text).visibleChars, 0);
  // all 11 characters are typed within 11 * 90 ms after the idle
  const typedBy = WM_IDLE_SEC + 11 * 0.09 + 0.01;
  assert.equal(computeTypingState(typedBy, text).visibleChars, 11);
  assert.ok(computeTypingState(WM_IDLE_SEC + 11 * 0.06 - 0.05, text).visibleChars < 11);
  // characters only ever increase while typing (no stutter), one at a time
  let prev = 0;
  for (let t = WM_IDLE_SEC; t < WM_IDLE_SEC + 1; t += 1 / 60) {
    const s = computeTypingState(t, text);
    if (s.phase !== 'typing') break;
    assert.ok(s.visibleChars >= prev && s.visibleChars - prev <= 1);
    assert.equal(s.cursorOn, true);
    prev = s.visibleChars;
  }
  assert.deepEqual(computeTypingState(7.31, text), computeTypingState(7.31, text));
  assert.deepEqual(computeTypingState(0, ''), { visibleChars: 0, cursorOn: false, phase: 'idle' });
});

test('watermark placement around the lyric block and in the frame', () => {
  const block = { centerX: 500, centerY: 400, left: 420, right: 580, top: 370, bottom: 430 };
  const base = { width: 1000, height: 800, wmPx: 20, textWidth: 100, block };
  const below = computeWatermarkPlacement({ ...base, position: 'block-below' });
  assert.ok(below.y > block.bottom && below.y < block.bottom + 40);
  assert.equal(below.left, 450);
  const above = computeWatermarkPlacement({ ...base, position: 'block-above' });
  assert.ok(above.y < block.top && above.y > block.top - 40);
  const follow = computeWatermarkPlacement({ ...base, position: 'follow', followPoint: { x: 560, y: 410 } });
  assert.equal(follow.left, 510);
  const bc = computeWatermarkPlacement({ ...base, position: 'frame-bottom-center' });
  assert.ok(bc.y > 700);
  const tr = computeWatermarkPlacement({ ...base, position: 'frame-top-right' });
  assert.ok(tr.left + 100 <= 1000 && tr.left > 800 && tr.y < 80);
});

test('ilham typing profile matches the reference rhythm (~0.15 s/char, solid idle caret)', () => {
  const text = '@ilhmzhm';
  const idle = computeTypingState(0.6, text, 'ilham');
  assert.equal(idle.visibleChars, 0);
  assert.equal(idle.cursorOn, true, 'caret stays solid while waiting');
  // 8 characters take 0.96–1.44 s after the 0.8 s wait
  assert.ok(computeTypingState(0.8 + 0.9, text, 'ilham').visibleChars < 8);
  assert.equal(computeTypingState(0.8 + 1.45, text, 'ilham').visibleChars, 8);
  // still fully typed a second later (hold lasts 2.6 s), erasing ~2.7 s after typing
  assert.equal(computeTypingState(0.8 + 1.45 + 1.0, text, 'ilham').visibleChars, 8);
  assert.equal(computeTypingState(0.8 + 1.45 + 2.7, text, 'ilham').phase, 'erasing');
  // the default profile is unchanged
  assert.equal(computeTypingState(0.1, text).cursorOn, true);
  assert.equal(computeTypingState(WM_BLINK_HALF_SEC + 0.05, text).cursorOn, false);
});
