import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCamera, computePhotoTimeline, findPhotoFrame, valueNoise, cameraMoveForSegment, shotProgress } from './cameraMotion';

test('value noise is continuous (no jitter between 60fps frames)', () => {
  let prev = valueNoise(0, 3);
  for (let i = 1; i < 2000; i++) {
    const v = valueNoise(i / 60, 3);
    assert.ok(Math.abs(v - prev) < 0.06);
    assert.ok(v >= -1 && v <= 1);
    prev = v;
  }
});

test('camera: small, smooth, always covering, deterministic', () => {
  let prev = computeCamera(0, { seed: 5, aspect: 9 / 16 });
  for (let i = 1; i < 60 * 20; i++) {
    const t = i / 60;
    const c = computeCamera(t, { seed: 5, aspect: 9 / 16, beat: Math.max(0, Math.sin(t)) });
    assert.ok(Math.abs(c.dx) < 0.08 && Math.abs(c.dy) < 0.06);
    assert.ok(Math.abs(c.rot) < 0.02, 'roll stays under ~1.1 degrees');
    assert.ok(c.zoom >= 1);
    assert.ok(Math.abs(c.dx - prev.dx) < 0.004 && Math.abs(c.rot - prev.rot) < 0.001, 'no frame-to-frame jumps');
    prev = c;
  }
  assert.deepEqual(computeCamera(3.3, { seed: 1 }), computeCamera(3.3, { seed: 1 }));
});

test('photo timeline cycles photos on phrase starts with a minimum hold', () => {
  const lines = [{ start: 1 }, { start: 3.5 }, { start: 4 }, { start: 7 }, { start: 9.5 }];
  const segs = computePhotoTimeline(lines, 3, 12);
  assert.equal(segs[0].start, 0);
  assert.deepEqual(segs.map((s) => s.photo), segs.map((_, i) => i % 3));
  for (let i = 1; i < segs.length; i++) assert.ok(segs[i].start - segs[i - 1].start >= 2 || i === segs.length - 1);
  // 4.0 is too close to 3.5 → no cut there
  assert.ok(!segs.some((s) => Math.abs(s.start - 3.7) < 0.01));
  const mid = findPhotoFrame(segs, segs[1].start + 0.25)!;
  assert.ok(mid.previous && mid.mix > 0.2 && mid.mix < 0.8);
  assert.equal(findPhotoFrame(segs, segs[1].start + 1)!.previous, null);
  assert.ok(shotProgress(segs[1], segs[1].start) === 0);
  assert.ok(['push-in', 'pull-out', 'pan-left', 'pan-right', 'drift'].includes(cameraMoveForSegment(4)));
});
