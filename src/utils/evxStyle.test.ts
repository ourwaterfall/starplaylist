import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { ANIMATION_STYLES } from '../data/presets';
import { presetDefaults } from './styleSettings';
import { STYLE_FAMILIES } from '../data/styleLibrary';
import {
  EVX_DEFAULTS,
  EVX_PALETTES,
  buildEvxPlan,
  evxCamera,
  evxSettings,
  evxTilt,
  evxTiltMatrix,
  evxTouch,
  evxWordIn,
  layoutEvx,
} from './evxStyle';

const measure = (text: string, px: number) => text.length * px * 0.44;

test('evxlyrics v1 is registered as a style with its own family and defaults', () => {
  assert.ok(ANIMATION_STYLES.some((p) => p.id === 'evxlyrics-v1'));
  assert.ok(STYLE_FAMILIES.some((f) => f.styles.some((s) => s.id === 'evxlyrics-v1')));
  const d = presetDefaults('evxlyrics-v1');
  assert.equal(d.animationStyle, 'evxlyrics-v1');
  assert.ok(Object.keys(d).length + 1 <= 80, 'Firestore style map cap');
  const s = evxSettings(d);
  assert.equal(s.palette, EVX_DEFAULTS.palette);
  assert.ok(EVX_PALETTES.length >= 20);
  assert.equal(evxSettings({ evx: { textSize: 9999 } }).textSize, 200, 'clamped');
});

test('words of a cluster never touch and every word is placed', () => {
  const s = evxSettings(null);
  const lines = ['and what the hell were we?', 'tell me we were just friends', 'i feel like you deserve me', "you're doing enough generous feeling so i'm", 'no need to persuade'];
  for (let seed = 1; seed < 40; seed++) {
    for (let li = 0; li < lines.length; li++) {
      const words = lines[li].split(' ');
      const lay = layoutEvx(words, { W: 1280, H: 720, u: 720, s: { ...s, seed }, line: li, measure });
      assert.equal(lay.boxes.length, words.length);
      for (let i = 0; i < lay.boxes.length; i++)
        for (let j = i + 1; j < lay.boxes.length; j++) assert.ok(!evxTouch(lay.boxes[i], lay.boxes[j], 0.02), `"${lay.boxes[i].text}" touches "${lay.boxes[j].text}"`);
      assert.equal(lay.steps.length, words.length);
    }
  }
});

test('the camera glides (no jump) when a word comes in, and settles on the full fit', () => {
  const s = evxSettings(null);
  const lay = layoutEvx('and what the hell were we?'.split(' '), { W: 1280, H: 720, u: 720, s, line: 0, measure });
  const starts = [0, 0.3, 0.6, 0.9, 1.2, 1.5];
  let prev = evxCamera(lay, starts, 0, 100);
  for (let t = 1 / 60; t < 3; t += 1 / 60) {
    const c = evxCamera(lay, starts, t, 100);
    assert.ok(Math.abs(c.cx - prev.cx) < 30 && Math.abs(c.cy - prev.cy) < 30, `camera jumped at ${t.toFixed(2)}`);
    prev = c;
  }
  const end = evxCamera(lay, starts, 5, 100);
  const last = lay.steps[lay.steps.length - 1];
  assert.ok(Math.abs(end.cx - last.cx) < 1e-6 && Math.abs(end.fit - last.fit) < 1e-6);
});

test('fade in is one smooth ramp (no flashing) and the tilt stays a few degrees', () => {
  let prev = 0;
  for (let t = 0; t < 0.3; t += 1 / 120) {
    const a = evxWordIn(0, t, 110);
    assert.ok(a >= prev - 1e-9, 'never dips');
    prev = a;
  }
  for (let line = 0; line < 50; line++) {
    const tl = evxTilt(3, line, 2, 100);
    assert.ok(Math.abs(tl.yaw) < 0.4 && Math.abs(tl.pitch) < 0.25 && Math.abs(tl.roll) < 0.1);
    const [a, , , d] = evxTiltMatrix(tl);
    assert.ok(a > 0.85 && d > 0.85);
  }
  assert.deepEqual(evxTilt(3, 1, 2, 0), { yaw: 0, pitch: 0, roll: 0 });
});

test('the plan flips the background every phrase', () => {
  const L = (text: string, start: number): LyricLine => ({ id: text, text, start, end: start + 1.5 }) as unknown as LyricLine;
  const plan = buildEvxPlan([L('i feel', 1), L('like you deserve', 3), L('me', 5)], evxSettings(null), 8);
  assert.ok(plan.phrases.filter((p) => p.kind === 'words').length === 3);
  assert.ok(plan.flips.length >= 3);
});
