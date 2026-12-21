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
  evxFlickers,
  evxProject,
  evxWordVis,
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
        for (let j = i + 1; j < lay.boxes.length; j++) assert.ok(!evxTouch(lay.boxes[i], lay.boxes[j], 0.01), `"${lay.boxes[i].text}" touches "${lay.boxes[j].text}"`);
      assert.equal(lay.steps.length, words.length);
    }
  }
});

test('fade in is one smooth ramp (no flashing) and the tilt stays a few degrees', () => {
  let prev = 0;
  for (let t = 0; t < 0.3; t += 1 / 120) {
    const a = evxWordIn(0, t, 110);
    assert.ok(a >= prev - 1e-9, 'never dips');
    prev = a;
  }
  const s = evxSettings(null);
  for (let line = 0; line < 50; line++) {
    const tl = evxTilt(s, line, 3);
    assert.ok(Math.abs(tl.yaw) < 0.45 && Math.abs(tl.pitch) < 0.1 && Math.abs(tl.roll) < 0.1);
    const [a, , , d] = evxTiltMatrix(tl);
    assert.ok(a > 0.85 && d > 0.85);
  }
  assert.deepEqual(evxTilt({ ...s, tilt: 0 }, 0, 2), { yaw: 0, pitch: 0, roll: 0 });
});

test('the plan flips the background every phrase', () => {
  const L = (text: string, start: number): LyricLine => ({ id: text, text, start, end: start + 1.5 }) as unknown as LyricLine;
  const plan = buildEvxPlan([L('i feel', 1), L('like you deserve', 3), L('me', 5)], evxSettings(null), 8);
  assert.ok(plan.phrases.filter((p) => p.kind === 'words').length === 3);
  assert.ok(plan.flips.length >= 3);
});

test('camera: smooth glides with no jump, instant cuts on the word, still never moves; old saves get the new look', () => {
  const s = evxSettings(null);
  assert.equal(s.cameraMode, 'smooth');
  assert.equal(s.fadeMs, 0, 'words land at once (no slide-in)');
  assert.ok(s.flicker);
  assert.ok(!('grain' in s));
  const old = evxSettings({ evx: { v: 2, camera: 0, fadeMs: 110, flicker: false } } as never);
  assert.equal(old.camera, 100);
  assert.equal(old.fadeMs, 0);
  assert.ok(old.flicker);
  assert.equal(evxSettings({ evx: { v: 3, cameraMode: 'instant' } } as never).cameraMode, 'instant');
  assert.equal(evxSettings({ evx: { v: 3, cameraMode: 'zoom' } } as never).cameraMode, 'smooth');
  const lay = layoutEvx('and what the hell were we?'.split(' '), { W: 1280, H: 720, u: 720, s, line: 0, measure });
  const starts = [0, 0.3, 0.6, 0.9, 1.2, 1.5];
  let prev = evxCamera(lay, starts, 0, 100, 'smooth', 1, 0);
  let moved = 0;
  for (let t = 1 / 60; t < 4; t += 1 / 60) {
    const c = evxCamera(lay, starts, t, 100, 'smooth', 1, 0);
    const d = Math.hypot(c.cx - prev.cx, c.cy - prev.cy);
    assert.ok(d < 4, `smooth camera jumped ${d.toFixed(1)} px at ${t.toFixed(2)}`);
    assert.ok(Math.abs(c.yaw - prev.yaw) < 0.01);
    moved += d;
    prev = c;
  }
  assert.ok(moved > 1, 'smooth camera does move');
  const before = evxCamera(lay, starts, 0.599, 100, 'instant', 1, 0);
  const at = evxCamera(lay, starts, 0.6, 100, 'instant', 1, 0);
  const later = evxCamera(lay, starts, 0.9 - 1e-3, 100, 'instant', 1, 0);
  assert.deepEqual(at, later, 'instant holds between words');
  void before;
  let cuts = 0;
  for (const w of starts.slice(1)) {
    const b0 = evxCamera(lay, starts, w - 1e-3, 100, 'instant', 1, 0);
    const b1 = evxCamera(lay, starts, w, 100, 'instant', 1, 0);
    if (Math.hypot(b1.cx - b0.cx, b1.cy - b0.cy) > 0 || b1.fit !== b0.fit) cuts++;
  }
  assert.ok(cuts > 0, 'instant cuts on a word');
  assert.deepEqual(evxCamera(lay, starts, 0.1, 100, 'still'), evxCamera(lay, starts, 3, 100, 'still'));
});

test('words land in place with the reference flicker (on, on, dim, off, off, dim, on)', () => {
  const s = evxSettings(null);
  const f = 1 / 30;
  const seq = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5].map((n) => evxWordVis(10, 10 + n * f, s.fadeMs, true));
  assert.deepEqual(seq, [1, 1, 0.45, 0, 0, 0.45, 1, 1]);
  assert.equal(evxWordVis(10, 10 + 2.5 * f, 0, false), 1, 'no flicker when off');
  assert.ok(evxFlickers(s, 3, 0), 'first word of a phrase flickers');
  assert.ok(!evxFlickers({ ...s, flicker: false }, 3, 0));
  let n = 0;
  for (let i = 1; i < 400; i++) if (evxFlickers(s, 5, i)) n++;
  assert.ok(n > 80 && n < 200, `about a third of later words flicker (${n})`);
});

test('the tilt is real perspective: the side turned towards you is bigger, and it holds still', () => {
  const tl = { yaw: 0.25, pitch: 0, roll: 0 };
  const f = 1.35 * 1280;
  const hL = evxProject(tl, f, -300, 50)[1] - evxProject(tl, f, -300, -50)[1];
  const hR = evxProject(tl, f, 300, 50)[1] - evxProject(tl, f, 300, -50)[1];
  assert.ok(hL > hR * 1.05, 'left (near) edge taller than right (far) edge');
});

test('tilt: only every Nth line turns, smoothly (no jolt), to the same pose, always one side by default', () => {
  const s = evxSettings(null);
  assert.equal(s.tiltEvery, 3);
  for (let n = 1; n <= 6; n++) {
    const tilted = Array.from({ length: 18 }, (_, line) => Math.abs(evxTilt({ ...s, tiltEvery: n }, line, 5).yaw) > 0);
    tilted.forEach((v, line) => assert.equal(v, line % n === 0, `every ${n}: line ${line}`));
  }
  // flat at the first word, then one eased turn: never a step bigger than a hair per 60 fps frame
  assert.ok(evxTilt(s, 0, 0).yaw === 0);
  let prev = evxTilt(s, 0, 0);
  let maxStep = 0;
  for (let t = 1 / 60; t < 6; t += 1 / 60) {
    const c = evxTilt(s, 0, t);
    maxStep = Math.max(maxStep, Math.abs(c.yaw - prev.yaw), Math.abs(c.roll - prev.roll));
    prev = c;
  }
  assert.ok(maxStep < 0.012, `smooth (max step ${maxStep.toFixed(4)} rad)`);
  // not random: every tilted line lands on the same angle, sides alternating
  // v5 default: always the same side
  const a = evxTilt(s, 0, 9);
  for (const line of [3, 6, 9, 12]) assert.deepEqual(evxTilt(s, line, 9), a, 'same side every tilted line');
  assert.equal(s.tiltSide, 'right');
  assert.equal(evxSettings({ evx: { v: 4, tiltSide: 'alternate' } } as never).tiltSide, 'right', 'v4 saves stop alternating');
  const alt = { ...s, tiltSide: 'alternate' as const };
  assert.ok(Math.abs(evxTilt(alt, 0, 9).yaw + evxTilt(alt, 3, 9).yaw) < 1e-9, 'Alternate still available');
  assert.ok(Math.abs(a.yaw) >= (30 * Math.PI) / 180 - 1e-6 && Math.abs(a.yaw) <= (30 * 1.26 * Math.PI) / 180);
  const right = evxTilt({ ...s, tiltSide: 'right' }, 3, 9);
  assert.ok(right.yaw < 0 && right.roll < 0, 'right side towards you, rows rising to the right');
  // old saves move to the v4 look
  const old = evxSettings({ evx: { v: 3, tilt: 180, spacing: 200 } } as never);
  assert.equal(old.tilt, 100);
  assert.equal(old.spacing, 100);
  assert.equal(evxSettings({ evx: { v: 4, tiltEvery: 9 } } as never).tiltEvery, 6);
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

test('watermark flickers in, then blinks now and then; off when Watermark flickers is off', async () => {
  const { evxWmBlink } = await import('./evxStyle');
  assert.equal(evxSettings(null).wmFlicker, true);
  let off = 0;
  let total = 0;
  for (let a = 0; a < 20; a += 1 / 30) {
    const v = evxWmBlink(1, 2, a);
    assert.ok(v === 1 || v === 0.45 || v === 0);
    if (v < 1) off++;
    total++;
  }
  assert.ok(off > 10 && off < total * 0.15, `blinks sometimes (${off}/${total})`);
  assert.equal(evxWmBlink(1, 2, 0.2), 1);
});

test('v6: the tilt eases in from the first word and keeps turning to the cut (reference curve); regular Arial Narrow by default', async () => {
  const { evxTiltCurve } = await import('./evxStyle');
  const s = evxSettings(null);
  assert.equal(s.bold, false);
  assert.equal(evxSettings({ evx: { v: 5, bold: true } } as never).bold, false, 'old saves move to the reference weight');
  assert.equal(evxSettings({ evx: { v: 6, bold: true } } as never).bold, true);
  // zero speed at the first word, still moving at the end, never back, no jumps
  assert.equal(evxTiltCurve(0), 0);
  assert.ok(evxTiltCurve(0.01) < 1e-3);
  assert.ok(Math.abs(evxTiltCurve(1) - 1) < 1e-9);
  let prev = 0;
  for (let u = 0.01; u < 3; u += 0.01) {
    const v = evxTiltCurve(u);
    assert.ok(v > prev && v - prev < 0.016, `smooth and always moving (u=${u.toFixed(2)})`);
    prev = v;
  }
  assert.ok(prev < 1.26);
  const turn = (Math.PI / 180) * 30;
  for (const len of [1, 2, 3.5]) {
    assert.ok(Math.abs(Math.abs(evxTilt(s, 0, len, len).yaw) - turn) < 1e-9, `reference pose at the end of a ${len} s line`);
    assert.ok(Math.abs(evxTilt(s, 0, len * 0.5, len).yaw) < turn * 0.45, 'most of the turn comes late in the line');
  }
});
