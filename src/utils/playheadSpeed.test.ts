/**
 * The live preview playhead never plays in bursts (the user: "lyrics speed rapidly then back to
 * normal"). Simulates the audio clocks phones really give (coarse, jittery, stalling, seeking, a
 * hidden tab) and checks the shown time frame by frame.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { backdropResyncAction, smoothAudioTime, SMOOTH_MAX_SPEEDUP, type SmoothClock } from './playbackClock';

interface Scenario {
  frameMs: (f: number) => number;
  sampleEverySec: (f: number) => number;
  jitterSec?: number;
  seconds?: number;
  rate?: number;
  /** audio stalls (stops advancing) over these [from, to] audio-seconds windows */
  stalls?: Array<[number, number]>;
}

function run(sc: Scenario) {
  let seed = 11;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const rate = sc.rate ?? 1;
  let clock: SmoothClock | null = null;
  let now = 0;
  let audio = 0;
  let sample = 0;
  let nextSampleAt = 0;
  let lastSample = -1;
  let prevOut = 0;
  let f = 0;
  const frames: Array<{ dWall: number; dOut: number; out: number; audio: number; stalled: boolean }> = [];
  while (audio < (sc.seconds ?? 30)) {
    const gap = sc.frameMs(f);
    now += gap;
    const stalledNow = (sc.stalls ?? []).some(([a, b]) => audio >= a && audio < b);
    if (!stalledNow) audio += (gap / 1000) * rate;
    if (audio >= nextSampleAt || stalledNow) {
      sample = audio + (sc.jitterSec ? (rnd() - 0.5) * 2 * sc.jitterSec : 0);
      nextSampleAt = audio + sc.sampleEverySec(f) * (0.6 + rnd() * 0.8);
    }
    const changed = Math.abs(sample - lastSample) > 0.001;
    if (changed) lastSample = sample;
    const r = smoothAudioTime(clock, sample, changed, now, rate, { stalled: stalledNow });
    clock = r.clock;
    if (f > 3) frames.push({ dWall: gap / 1000, dOut: r.t - prevOut, out: r.t, audio, stalled: stalledNow });
    prevOut = r.t;
    f++;
  }
  return frames;
}

const maxSpeed = (fr: ReturnType<typeof run>, rate = 1) => Math.max(...fr.map((x) => x.dOut / x.dWall / rate));

test('coarse phone audio clock (100-250 ms steps): no freeze-then-burst', () => {
  const fr = run({ frameMs: () => 16.7, sampleEverySec: () => 0.175 });
  const top = maxSpeed(fr);
  assert.ok(top <= 1 + SMOOTH_MAX_SPEEDUP + 1e-6, `speed burst ${top.toFixed(2)}x`);
  // no frozen frames either (old code froze ~160 ms then jumped)
  assert.equal(fr.filter((x) => x.dOut <= 0).length, 0);
  // stays in sync
  assert.ok(Math.max(...fr.map((x) => Math.abs(x.out - x.audio))) < 0.2);
});

test('jittery audio clock (+-40 ms, Bluetooth): speed stays within 0.5x-1.12x', () => {
  const fr = run({ frameMs: () => 16.7, sampleEverySec: () => 0.03, jitterSec: 0.04 });
  const speeds = fr.map((x) => x.dOut / x.dWall);
  assert.ok(Math.max(...speeds) <= 1.12 + 1e-6, `max ${Math.max(...speeds)}`);
  assert.ok(Math.min(...speeds) >= 0.5 - 1e-6, `min ${Math.min(...speeds)}`);
});

test('budget phone at 30 fps with coarse, jittery samples and 1.5x rate', () => {
  const fr = run({ frameMs: () => 33, sampleEverySec: () => 0.25, jitterSec: 0.03, rate: 1.5 });
  assert.ok(maxSpeed(fr, 1.5) <= 1 + SMOOTH_MAX_SPEEDUP + 1e-6);
});

test('main-thread jank (long frames) shows the true time, never a catch-up burst after it', () => {
  const fr = run({ frameMs: (f) => (f % 90 === 45 ? 320 : 16.7), sampleEverySec: () => 0.04 });
  // the frame after a long frame moves by exactly the time that passed, not more
  for (const x of fr) assert.ok(x.dOut <= x.dWall * (1 + SMOOTH_MAX_SPEEDUP) + 1e-6, `burst ${x.dOut} in ${x.dWall}`);
});

test('buffering stall: holds while the audio is stalled, then resumes without a burst', () => {
  const fr = run({ frameMs: () => 16.7, sampleEverySec: () => 0.04, stalls: [[5, 5.0001]], seconds: 12 });
  void fr;
  // explicit stall: the audio clock stops for 1.2 s of wall time
  let clock: SmoothClock | null = null;
  let now = 0;
  let audio = 0;
  let prev = 0;
  const speeds: number[] = [];
  for (let f = 0; f < 600; f++) {
    now += 16.7;
    const stalled = f >= 200 && f < 272;
    if (!stalled) audio += 0.0167;
    const r = smoothAudioTime(clock, audio, !stalled, now, 1, { stalled });
    clock = r.clock;
    if (f > 3) speeds.push((r.t - prev) / 0.0167);
    if (stalled && f > 205) assert.ok(r.t - audio <= 0.1, `ran ${r.t - audio}s past a stalled audio`);
    prev = r.t;
  }
  assert.ok(Math.max(...speeds) <= 1 + SMOOTH_MAX_SPEEDUP + 1e-6, `burst after stall ${Math.max(...speeds)}`);
});

test('seek and coming back to a hidden tab are clean cuts (no fast-forward through the gap)', () => {
  let r = smoothAudioTime(null, 10, true, 1000, 1);
  for (let f = 1; f <= 30; f++) r = smoothAudioTime(r.clock, 10 + f * 0.0167, true, 1000 + f * 16.7, 1);
  const before = r.t;
  // seek to 40 s
  r = smoothAudioTime(r.clock, 40, true, 1000 + 31 * 16.7, 1);
  assert.ok(Math.abs(r.t - 40) < 1e-9);
  // tab hidden for 8 s (no frames), audio kept playing
  const r2 = smoothAudioTime(r.clock, 48.02, true, 1000 + 31 * 16.7 + 8000, 1);
  assert.ok(Math.abs(r2.t - 48.02) < 0.05);
  assert.ok(before < 11);
});

test('back from the wall clock: continues from the shown time when close, cuts when far', () => {
  const near = smoothAudioTime(null, 20.1, false, 0, 1, { seedT: 20 });
  assert.equal(near.t, 20);
  const far = smoothAudioTime(null, 25, false, 0, 1, { seedT: 20 });
  assert.equal(far.t, 25);
});

test('backdrop video re-sync: no seek storms', () => {
  assert.equal(backdropResyncAction(10, 10.2, false, 5000), 'none');
  assert.equal(backdropResyncAction(10, 10.5, true, 5000), 'none');
  assert.equal(backdropResyncAction(10, 10.5, false, 500), 'none');
  assert.equal(backdropResyncAction(10, 10.5, false, 2000), 'seek');
  assert.equal(backdropResyncAction(10, 14, false, 500), 'seek');
  assert.equal(backdropResyncAction(10, 14, false, 100), 'none');
});
