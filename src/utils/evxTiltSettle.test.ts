import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EVX_SETTLE_SEC,
  evxCamera,
  evxSettings,
  evxSettleCurve,
  evxTilt,
  layoutEvx,
  type EvxTilt,
} from './evxStyle';

const measure = (text: string, px: number) => text.length * px * 0.44;
const mag = (a: EvxTilt) => Math.hypot(a.yaw, a.pitch, a.roll);
const diff = (a: EvxTilt, b: EvxTilt) => Math.hypot(a.yaw - b.yaw, a.pitch - b.pitch, a.roll - b.roll);

test('Settle before last word: on by default, old saves get it, an explicit off is kept', () => {
  assert.equal(evxSettings(null).tiltSettle, true);
  assert.equal(evxSettings({ evx: { v: 6, tilt: 140 } } as never).tiltSettle, true, 'saves without the field settle');
  assert.equal(evxSettings({ evx: { v: 6, tiltSettle: false } } as never).tiltSettle, false);
  assert.equal(evxSettings({ evx: { v: 6, tiltSettle: 'yes' } } as never).tiltSettle, true, 'junk falls back to the default');
});

test('settle curve: 0 -> 1, zero speed at both ends, never goes back', () => {
  assert.equal(evxSettleCurve(0), 0);
  assert.equal(evxSettleCurve(1), 1);
  assert.equal(evxSettleCurve(2), 1);
  const h = 1e-4;
  assert.ok(evxSettleCurve(h) / h < 1e-2, 'starts at rest');
  assert.ok((1 - evxSettleCurve(1 - h)) / h < 1e-6, 'arrives at rest');
  let prev = 0;
  for (let u = 0.001; u <= 1; u += 0.001) {
    const v = evxSettleCurve(u);
    assert.ok(v >= prev - 1e-12);
    prev = v;
  }
});

test('the tilt is still from (last word - margin) on and holds that pose until the line is replaced', () => {
  const s = evxSettings(null);
  // line timings (s from the first word to the last word's start), from 1-word lines to very long ones
  for (const lastAge of [0, 0.05, 0.12, 0.2, 0.35, 0.6, 0.9, 1.4, 2.5, 4, 9]) {
    const lineEnd = lastAge + 1.2;
    const rest = evxTilt(s, 0, Math.max(0, lastAge - EVX_SETTLE_SEC), lineEnd, lastAge);
    for (let age = Math.max(0, lastAge - EVX_SETTLE_SEC); age <= lineEnd + 3; age += 1 / 240) {
      const v = evxTilt(s, 0, age, lineEnd, lastAge);
      assert.ok(diff(v, rest) < 1e-9, `lastAge ${lastAge}: still at ${age.toFixed(3)} s`);
    }
    // the last word lands in a still cluster: angular speed at the last word's frame is ~0
    const dt = 1 / 60;
    const a = evxTilt(s, 0, lastAge - dt, lineEnd, lastAge);
    const b = evxTilt(s, 0, lastAge, lineEnd, lastAge);
    assert.ok(diff(a, b) < 1e-9, `lastAge ${lastAge}: no motion on the last word's frame`);
    // and approaching rest it slows down smoothly (speed just before the stop is tiny)
    if (lastAge > EVX_SETTLE_SEC + 0.1) {
      const t1 = lastAge - EVX_SETTLE_SEC;
      const len = Math.min(s.tiltSec, t1);
      const avg = mag(rest) / len;
      const v1 = diff(evxTilt(s, 0, t1 - 0.01, lineEnd, lastAge), evxTilt(s, 0, t1 - 0.02, lineEnd, lastAge)) / 0.01;
      assert.ok(v1 < avg * 0.1, `lastAge ${lastAge}: eases out to the stop (${v1.toFixed(4)} vs avg ${avg.toFixed(4)} rad/s)`);
    }
  }
});

test('the tilt actually turns on longer lines, keeps the amount, and a 1-word line stays flat', () => {
  const s = evxSettings(null);
  const turn = (30 * Math.PI) / 180;
  const full = evxTilt(s, 0, 5, 6, 3);
  assert.ok(Math.abs(Math.abs(full.yaw) - turn) < 1e-9, 'reference pose reached on a normal line');
  assert.ok(Math.abs(Math.abs(evxTilt({ ...s, tilt: 200 }, 0, 5, 6, 3).yaw) - 2 * turn) < 1e-9, 'Amount still scales it');
  assert.equal(mag(evxTilt(s, 1, 5, 6, 3)), 0, 'Tilt every still applies');
  assert.equal(mag(evxTilt(s, 0, 0.5, 1, 0)), 0, '1-word line: flat and still');
  // a very short line turns a little, not a fast jerk
  const short = evxTilt(s, 0, 1, 1, 0.3);
  assert.ok(mag(short) > 0 && Math.abs(short.yaw) < turn * 0.5);
  // long lines: Tilt time (max) caps how long the turn takes, then it holds well before the last word
  const capped = evxTilt({ ...s, tiltSec: 1 }, 0, 1, 10, 8);
  assert.ok(Math.abs(Math.abs(capped.yaw) - turn) < 1e-9);
});

test('no jumps, no jitter: smooth within a line, flat at the first word, and the held pose meets the next line cleanly', () => {
  const s = evxSettings(null);
  for (const lastAge of [0.2, 0.4, 0.7, 1.2, 2, 3.5]) {
    const end = lastAge + 0.8;
    let prev = evxTilt(s, 0, 0, end, lastAge);
    assert.equal(mag(prev), 0, 'flat as the first word appears (no jump from the previous line)');
    let maxStep = 0;
    let prevStep = 0;
    let maxJerk = 0;
    for (let t = 1 / 60; t <= end; t += 1 / 60) {
      const c = evxTilt(s, 0, t, end, lastAge);
      const step = diff(c, prev);
      maxStep = Math.max(maxStep, step);
      maxJerk = Math.max(maxJerk, Math.abs(step - prevStep));
      prevStep = step;
      prev = c;
    }
    assert.ok(maxStep < 0.03, `lastAge ${lastAge}: max step ${maxStep.toFixed(4)} rad per 60 fps frame`);
    assert.ok(maxJerk < 0.006, `lastAge ${lastAge}: speed changes smoothly (${maxJerk.toFixed(5)})`);
    // the held pose is what shows right up to the next line's first word
    const held = evxTilt(s, 0, end - 1e-3, end, lastAge);
    assert.ok(diff(held, evxTilt(s, 0, lastAge, end, lastAge)) < 1e-12);
    // next line (here line 3, also tilted) starts flat again at its own first word
    assert.equal(mag(evxTilt(s, 3, 0, end, lastAge)), 0);
  }
});

test('Settle off keeps the older drift-to-the-cut turn', () => {
  const s = { ...evxSettings(null), tiltSettle: false };
  for (const age of [0.2, 1, 2, 4]) assert.deepEqual(evxTilt(s, 0, age, 3, 2), evxTilt(s, 0, age, 3));
  const a = evxTilt(s, 0, 2.9, 3, 2);
  const b = evxTilt(s, 0, 3, 3, 2);
  assert.ok(diff(a, b) > 0, 'still moving at the end when off');
});

test('camera glide also settles before the last word and is continuous', () => {
  const s = evxSettings(null);
  const words = 'and what the hell were we?'.split(' ');
  const lay = layoutEvx(words, { W: 1280, H: 720, u: 720, s, line: 0, measure });
  const starts = [1, 1.25, 1.5, 1.8, 2.3, 2.6];
  const settleAt = starts[starts.length - 1] - EVX_SETTLE_SEC;
  const at = (t: number) => evxCamera(lay, starts, t, 100, 'smooth', 1, 0, settleAt);
  const rest = at(settleAt);
  for (let t = settleAt; t < 5; t += 1 / 240) {
    const c = at(t);
    assert.ok(Math.abs(c.cx - rest.cx) + Math.abs(c.cy - rest.cy) + Math.abs(c.fit - rest.fit) < 1e-9, `camera still at ${t.toFixed(3)}`);
  }
  // starts where the free glide starts, no jumps on the way
  const free0 = evxCamera(lay, starts, 1, 100, 'smooth', 1, 0);
  assert.ok(Math.abs(at(1).cx - free0.cx) < 1e-9 && Math.abs(at(1).cy - free0.cy) < 1e-9);
  let prev = at(1);
  let maxStep = 0;
  for (let t = 1 + 1 / 60; t < 3; t += 1 / 60) {
    const c = at(t);
    maxStep = Math.max(maxStep, Math.hypot(c.cx - prev.cx, c.cy - prev.cy));
    prev = c;
  }
  const free = (t: number) => evxCamera(lay, starts, t, 100, 'smooth', 1, 0);
  let freeMax = 0;
  let fp = free(1);
  for (let t = 1 + 1 / 60; t < 3; t += 1 / 60) {
    const c = free(t);
    freeMax = Math.max(freeMax, Math.hypot(c.cx - fp.cx, c.cy - fp.cy));
    fp = c;
  }
  assert.ok(maxStep <= freeMax + 1e-9, `no bigger jumps than the free glide (${maxStep.toFixed(2)} vs ${freeMax.toFixed(2)})`);
  // 'instant' keeps its cuts; no settle time = the free glide
  assert.deepEqual(evxCamera(lay, starts, 2.0, 100, 'instant', 1, 0, settleAt), evxCamera(lay, starts, 2.0, 100, 'instant', 1, 0));
  assert.deepEqual(evxCamera(lay, starts, 2.0, 100, 'smooth', 1, 0), free(2.0));
});
