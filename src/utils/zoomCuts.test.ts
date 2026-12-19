import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  bounceEase,
  bounceEaseSpeed,
  computeZoomCam,
  computeZoomTimeline,
  findZoomSegment,
  PHOTO_MIN_HOLD_SEC,
  SEG_MAX_SEC,
  SEG_MIN_SEC,
  ZOOM_HIGH,
} from './zoomCuts';

const line = (words: Array<[string, number, number]>): LyricLine => ({
  id: String(words[0][1]),
  text: words.map((w) => w[0]).join(' '),
  start: words[0][1],
  end: words[words.length - 1][2],
  words: words.map(([text, start, end]) => ({ text, start, end })),
});

const LYRICS = [
  line([["you're", 1.2, 1.45], ['my', 1.45, 1.6], ['flash', 1.6, 2.3]]),
  line([['OOOHHHHHH', 2.6, 4.3]]),
  line([['i', 4.9, 5.1], ['got', 5.1, 5.5], ['all', 5.5, 6.0], ['i', 6.0, 6.3], ['need', 6.3, 7.0]]),
];

test('fast–slow–fast ease: ends ~4–6x faster than the middle, monotonic', () => {
  assert.equal(bounceEase(0), 0);
  assert.ok(Math.abs(bounceEase(1) - 1) < 1e-9);
  const ratio = bounceEaseSpeed(0) / bounceEaseSpeed(0.5);
  assert.ok(ratio > 3.5 && ratio < 6.5, `ratio ${ratio}`);
  let prev = -1;
  for (let i = 0; i <= 100; i++) {
    const v = bounceEase(i / 100);
    assert.ok(v >= prev);
    prev = v;
  }
});

test('timeline: segments start on sung words, within the measured length range', () => {
  const segs = computeZoomTimeline(LYRICS, 3, 9);
  assert.equal(segs[0].start, 0);
  assert.equal(segs[segs.length - 1].end, 9);
  for (const s of segs) {
    if (s.kind !== 'hold') assert.ok(s.end - s.start <= SEG_MAX_SEC + 1e-6, 'never longer than the max (a held note keeps one shot)');
    if (s.shot > 0 && s.end < 9) assert.ok(s.end - s.start >= Math.min(SEG_MIN_SEC, 0.3) - 1e-6);
  }
  assert.ok(segs.some((s) => Math.abs(s.start - 1.2) < 1e-6), 'a cut on "you\u2019re"');
  // a held note is one slow push-in shot (never a shrink below cover)
  const held = segs[findZoomSegment(segs, 3.0)];
  assert.equal(held.kind, 'hold');
  // photos change at most every PHOTO_MIN_HOLD_SEC, cycling
  const cuts = segs.filter((s) => s.cut);
  assert.ok(cuts.length >= 2);
  for (let i = 1; i < cuts.length; i++) assert.ok(cuts[i].start - cuts[i - 1].start >= PHOTO_MIN_HOLD_SEC - 1e-6);
  assert.deepEqual(computeZoomTimeline(LYRICS, 3, 9), segs, 'deterministic');
});

test('camera: zoom spans ~1.0–2.3x per segment, blur peaks at boundaries, fades in/out', () => {
  const segs = computeZoomTimeline(LYRICS, 2, 9);
  const s = segs.find((x) => x.kind === 'in')!;
  const a = computeZoomCam(s, s.start + 0.001, 9);
  const b = computeZoomCam(s, s.end - 0.001, 9);
  assert.ok(b.zoom / a.zoom > 1.6 && b.zoom <= ZOOM_HIGH * 1.1);
  const mid = computeZoomCam(s, (s.start + s.end) / 2, 9);
  assert.ok(Math.abs(mid.speed) < Math.abs(b.speed), 'slow in the middle');
  assert.ok(b.blur > 0.5 && mid.blur < 0.2, 'radial blur at the boundary only');
  assert.ok(Math.abs(b.rot) < (3.2 * Math.PI) / 180);
  assert.ok(computeZoomCam(segs[0], 0.05, 9).fade < 0.3, 'opens from black');
  assert.ok(computeZoomCam(segs[segs.length - 1], 8.98, 9).fade < 0.1, 'closes to black');
  assert.equal(computeZoomCam(segs[0], 0, 9, 4 / 3, false).fade, 1, 'the editor preview never sits on black at 0:00');
  const hold = segs[findZoomSegment(segs, 3.5)];
  const z0 = computeZoomCam(hold, hold.start + 0.01, 9).zoom;
  const z1 = computeZoomCam(hold, 3.9, 9).zoom;
  assert.ok(z1 >= 1 && z1 > z0 && z1 < 1.2, `held note: gentle push-in, never below cover (${z0} -> ${z1})`);
});

test('camera: zoom never drops below cover anywhere (zoom-outs, held notes, outro)', () => {
  for (const fades of [true, false]) {
    const segs = computeZoomTimeline(LYRICS, 3, 9);
    for (let i = 0; i <= 9 * 60; i++) {
      const t = i / 60;
      const cam = computeZoomCam(segs[findZoomSegment(segs, t)], t, 9, 4 / 3, fades);
      assert.ok(cam.zoom >= 1, `t=${t} zoom ${cam.zoom}`);
      assert.ok(Math.abs(cam.rot) <= (3.2 * Math.PI) / 180, `t=${t} roll ${cam.rot}`);
    }
  }
});
