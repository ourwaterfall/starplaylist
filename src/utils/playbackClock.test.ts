import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceClockTime, computeAdaptivePreviewBudget, sampleWaveformEnergy } from './playbackClock';

test('advanceClockTime steps forward at playbackRate and ends cleanly at duration', () => {
  const step1 = advanceClockTime(1.0, 0.016, 10, 1.5);
  assert.equal(step1.ended, false);
  assert.ok(Math.abs(step1.nextTimeSec - 1.024) < 1e-6);

  const stepCap = advanceClockTime(1.0, 5.0, 10, 1.0);
  // Delta is clamped to 0.25s so background tab wakes do not jump abruptly
  assert.equal(stepCap.ended, false);
  assert.ok(Math.abs(stepCap.nextTimeSec - 1.25) < 1e-6);

  const stepEnd = advanceClockTime(9.95, 0.1, 10, 1.0);
  assert.equal(stepEnd.ended, true);
  assert.equal(stepEnd.nextTimeSec, 10);
});

test('computeAdaptivePreviewBudget relaxes scale and sets frame interval under load', () => {
  const idle = computeAdaptivePreviewBudget(30, 0.6, false);
  assert.equal(idle.scale, 1);
  assert.equal(idle.minFrameIntervalMs, 0);
  assert.equal(idle.fastSample, false);

  const heavy = computeAdaptivePreviewBudget(44, 1.0, true);
  assert.ok(heavy.scale < 1);
  assert.equal(heavy.minFrameIntervalMs, 40);
  assert.equal(heavy.fastSample, false);

  const recovered = computeAdaptivePreviewBudget(5, 0.7, true);
  assert.ok(recovered.scale > 0.7);
  assert.equal(recovered.minFrameIntervalMs, 0);

  let overloaded = computeAdaptivePreviewBudget(60, 1, true);
  for (let i = 0; i < 10; i++) {
    overloaded = computeAdaptivePreviewBudget(60, overloaded.scale, true);
  }
  assert.equal(overloaded.scale, 0.82);
  assert.equal(overloaded.fastSample, true);
});

test('sampleWaveformEnergy interpolates peak amplitude smoothly across track duration', () => {
  assert.equal(sampleWaveformEnergy(undefined, 2, 10), 0);
  assert.equal(sampleWaveformEnergy([0.2, 0.8], 0, 10), 0.2);
  assert.ok(Math.abs(sampleWaveformEnergy([0.2, 0.8], 5, 10) - 0.5) < 1e-6);
  assert.equal(sampleWaveformEnergy([0.2, 0.8], 20, 10), 0.8);
});

test('smooth playhead: steady between coarse audio samples, re-anchors on a seek, never steps back', async () => {
  const { smoothAudioTime } = await import('./playbackClock');
  let clock = null as ReturnType<typeof smoothAudioTime>['clock'] | null;
  let last = -1;
  let audio = 10;
  const deltas: number[] = [];
  for (let f = 0; f < 240; f++) {
    const now = 1000 + f * (1000 / 60);
    // the audio clock only moves every 4th frame (~66 ms), like many phones
    const changed = f % 4 === 0 && f > 0;
    if (changed) audio = 10 + (now - 1000) / 1000;
    const r = smoothAudioTime(clock, audio, changed, now, 1);
    clock = r.clock;
    if (last >= 0) deltas.push(r.t - last);
    last = r.t;
  }
  for (const d of deltas.slice(10)) assert.ok(d >= 0 && Math.abs(d - 1 / 60) < 0.006, `uneven step ${d}`);
  const seek = smoothAudioTime(clock, 42, true, 1000 + 241 * (1000 / 60), 1);
  assert.ok(Math.abs(seek.t - 42) < 1e-9);
});

test('smoothAudioTime handles playbackRate changes without jumping and converges drift promptly', async () => {
  const { smoothAudioTime } = await import('./playbackClock');
  let r = smoothAudioTime(null, 5.0, true, 1000, 1.0);
  // Advance 2 seconds at 1.0x -> ~7.0s
  r = smoothAudioTime(r.clock, 7.0, true, 3000, 1.0);
  assert.ok(Math.abs(r.t - 7.0) < 0.02);
  // Switch playbackRate to 1.5x at t=3016ms: must NOT jump backwards or leap by 2s * 0.5
  const afterRate = smoothAudioTime(r.clock, 7.024, false, 3016, 1.5);
  assert.ok(afterRate.t >= r.t && afterRate.t - r.t < 0.05, `rate switch jumped: ${r.t} -> ${afterRate.t}`);
});
