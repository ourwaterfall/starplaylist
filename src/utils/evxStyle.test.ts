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
  evxProject,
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

test('with camera follow turned up it glides (no jump) and settles on the full fit', () => {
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

test('the camera stays still by default and old saves lose the follow, push-in and grain', () => {
  const s = evxSettings(null);
  assert.equal(s.camera, 0);
  assert.equal(s.pushIn, 0);
  assert.ok(!('grain' in s));
  const old = evxSettings({ evx: { v: 1, camera: 100, pushIn: 35, grain: 10 } } as never);
  assert.equal(old.camera, 0);
  assert.equal(old.pushIn, 0);
  const lay = layoutEvx('and what the hell were we?'.split(' '), { W: 1280, H: 720, u: 720, s, line: 0, measure });
  const a = evxCamera(lay, [0, 0.3, 0.6, 0.9, 1.2, 1.5], 0.1, s.camera);
  const b = evxCamera(lay, [0, 0.3, 0.6, 0.9, 1.2, 1.5], 2, s.camera);
  assert.deepEqual(a, b, 'no camera move while words come in');
});

test('the tilt is real perspective: the side turned towards you is bigger, and it holds still', () => {
  const tl = { yaw: 0.25, pitch: 0, roll: 0 };
  const f = 1.35 * 1280;
  const hL = evxProject(tl, f, -300, 50)[1] - evxProject(tl, f, -300, -50)[1];
  const hR = evxProject(tl, f, 300, 50)[1] - evxProject(tl, f, 300, -50)[1];
  assert.ok(hL > hR * 1.05, 'left (near) edge taller than right (far) edge');
  assert.deepEqual(evxTilt(3, 2, 0, 100), evxTilt(3, 2, 6, 100));
  for (let line = 0; line < 40; line++) assert.ok(Math.abs(evxTilt(3, line, 0, 100).yaw) >= (6.9 * Math.PI) / 180);
});

test('long phrases also flip the background on a word, short ones only at the start', () => {
  const W = (text: string, start: number, per: number, gapAt = -1) => {
    let t = start;
    const words = text.split(' ').map((w, i) => {
      if (i === gapAt) t += 0.3;
      const o = { text: w, start: t, end: t + per * 0.9 };
      t += per;
      return o;
    });
    return { id: text, text, start, end: t + 0.3, words } as unknown as LyricLine;
  };
  const s = evxSettings(null);
  const short = buildEvxPlan([W('i feel', 1, 0.3)], s, 4);
  const long = buildEvxPlan([W('i feel like you deserve me', 1, 0.3, 3), W('whatever you want i will give you right now', 5, 0.35)], s, 12);
  const inside = (pl: typeof long, a: number, b: number) => pl.flips.filter((f) => f > a + 0.05 && f < b).length;
  assert.equal(inside(short, 1, 4), 0);
  assert.ok(inside(long, 1, 4.9) >= 1, 'flip on the word after the breath');
  assert.ok(inside(long, 5, 12) >= 1);
  assert.equal(buildEvxPlan([W('i feel like you deserve me', 1, 0.3, 3)], { ...s, midFlipSec: 0 }, 6).flips.filter((f) => f > 1.05).length, 0);
});
