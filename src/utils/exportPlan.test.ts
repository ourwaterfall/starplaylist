import test from 'node:test';
import assert from 'node:assert/strict';
import {
  avcCodecString,
  avcLevel,
  buildExportPlan,
  encoderCandidates,
  exportDurationSec,
  exportProgress,
  frameCount,
  frameTimestampUs,
  isKeyframe,
  keyframeEvery,
  videoBitrate,
} from './exportPlan';

test('duration is the full audio length, not the project length', () => {
  assert.equal(exportDurationSec(187.43, 42), 187.43);
  assert.equal(exportDurationSec(null, 42), 42);
  assert.equal(exportDurationSec(0, 42), 42);
  assert.equal(exportDurationSec(Number.NaN, 0), 1);
  assert.equal(exportDurationSec(undefined, Number.NaN), 1);
});

test('frame count is round(duration * fps) for every fps', () => {
  assert.equal(frameCount(62.5, 30), 1875);
  assert.equal(frameCount(62.51, 30), 1875);
  assert.equal(frameCount(62.52, 30), 1876);
  assert.equal(frameCount(180, 24), 4320);
  assert.equal(frameCount(180, 60), 10800);
  assert.equal(frameCount(0.001, 30), 1);
});

test('timestamps are exact multiples of 1/fps and strictly increasing', () => {
  for (const fps of [24, 30, 60]) {
    let prev = -1;
    for (let i = 0; i < fps * 10; i++) {
      const ts = frameTimestampUs(i, fps);
      assert.ok(ts > prev);
      assert.ok(Math.abs(ts - (i * 1e6) / fps) <= 0.5);
      prev = ts;
    }
    assert.equal(frameTimestampUs(fps * 60, fps), 60_000_000);
  }
});

test('keyframe every 2 seconds', () => {
  assert.equal(keyframeEvery(30), 60);
  assert.equal(keyframeEvery(24), 48);
  assert.equal(keyframeEvery(60), 120);
  assert.ok(isKeyframe(0, 30));
  assert.ok(!isKeyframe(59, 30));
  assert.ok(isKeyframe(60, 30));
  assert.ok(isKeyframe(120, 60));
});

test('bitrates: ~10 Mbps at 1080p30, ~5 Mbps at 720p30', () => {
  assert.equal(videoBitrate('1080p', 30), 10_000_000);
  assert.equal(videoBitrate('720p', 30), 5_000_000);
  assert.ok(videoBitrate('1080p', 60) > videoBitrate('1080p', 30));
  assert.ok(videoBitrate('720p', 24) < videoBitrate('720p', 30));
});

test('plan ties it together', () => {
  const plan = buildExportPlan({ audioDurationSec: 63.2, projectDurationSec: 42, fps: 30, width: 1440, height: 1080, resolution: '1080p' });
  assert.equal(plan.durationSec, 63.2);
  assert.equal(plan.totalFrames, 1896);
  assert.equal(plan.keyframeEvery, 60);
  assert.equal(plan.frameDurationUs, 33_333);
  assert.equal(plan.videoBitrate, 10_000_000);
  assert.equal(plan.audioSampleRate, 48_000);
});

test('H.264 levels fit the frame size and rate', () => {
  assert.equal(avcLevel(1280, 720, 30), 31);
  assert.equal(avcLevel(1920, 1080, 30), 40);
  assert.equal(avcLevel(1080, 1920, 30), 40);
  assert.equal(avcLevel(1440, 1080, 30), 40);
  assert.equal(avcLevel(1920, 1080, 60), 42);
  assert.equal(avcCodecString('high', 40), 'avc1.640028');
  assert.equal(avcCodecString('main', 31), 'avc1.4D401F');
  assert.equal(avcCodecString('baseline', 42), 'avc1.42E02A');
});

test('codec try-order: hardware H.264 first, then any H.264, then VP9, then VP8', () => {
  const c = encoderCandidates(1920, 1080, 30);
  assert.deepEqual(
    c.map((x) => `${x.family}/${x.hardwareAcceleration}`),
    [
      'avc/prefer-hardware',
      'avc/prefer-hardware',
      'avc/prefer-hardware',
      'avc/no-preference',
      'avc/no-preference',
      'avc/no-preference',
      'vp9/no-preference',
      'vp8/no-preference',
    ]
  );
  assert.ok(c.filter((x) => x.family === 'avc').every((x) => x.container === 'mp4'));
  assert.ok(c.filter((x) => x.family !== 'avc').every((x) => x.container === 'webm'));
});

test('progress: percent, speed factor and ETA', () => {
  const p = exportProgress(900, 1800, 30, 10);
  assert.equal(p.pct, 50);
  assert.equal(p.mediaSec, 30);
  assert.equal(p.speed, 3);
  assert.equal(p.etaSec, 10);
  assert.equal(exportProgress(0, 1800, 30, 0).etaSec, null);
  assert.equal(exportProgress(1800, 1800, 30, 20).pct, 100);
});
