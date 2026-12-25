import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { LyricStyleConfig } from '../types/studio';
import {
  MOTION_BLUR_DEFAULTS,
  frameNoiseIndex,
  jfaMaxDilationRadius,
  jfaStepSizes,
  motionBlurGpuWanted,
  motionBlurSettings,
  motionBlurTimes,
  pickReference,
  v3Mix,
  v3PassPhase,
  v3SampleOffsets,
  v3StreakScale,
  velocityGate,
} from './motionBlur';

const st = (motionBlur: unknown) => ({ motionBlur }) as unknown as LyricStyleConfig;
const src = (f: string) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');

test('settings: old saves stay v1 exactly; v2 / v3 defaults mirror the demo; values clamped', () => {
  // a save made before v2 / v3 existed: same v1 settings as before, version v1
  const old = motionBlurSettings(st({ enabled: true, amount: 0.75, samples: 12, weighting: 'equal', preview: false }));
  assert.equal(old.version, 'v1');
  assert.deepEqual([old.enabled, old.amount, old.samples, old.weighting, old.preview], [true, 0.75, 12, 'equal', false]);
  assert.equal(motionBlurSettings(null).enabled, false, 'off by default');
  // the demo's defaults (SphynxSimpleJumpFloodMotionBlur / MotionBlurCompositor / PreBlurProcessor)
  const D = MOTION_BLUR_DEFAULTS;
  assert.deepEqual([D.v2Samples, D.v2Intensity, D.v2Perpen, D.v2TileSize, D.v2StepExp, D.v2Passes, D.shutterFps, D.velScale, D.velLower, D.velUpper], [16, 1, 0.5, 16, 1, 3, 30, 1, 0, 0]);
  const s = motionBlurSettings(
    st({ enabled: true, version: 'v9', v2Samples: 500, v2Passes: 0, v2TileSize: 15, velDetail: 3, v3Times: 3, v3Direction: 'up', v3Blur: -5, v3Blend: 300, v3Start: 20, v3End: 5, shutterFps: 1 })
  );
  assert.equal(s.version, 'v1', 'unknown version falls back to v1');
  assert.equal(s.v2Samples, 64);
  assert.equal(s.v2Passes, 1);
  assert.equal(s.v2TileSize, 16, 'tile size only from the list');
  assert.equal(s.velDetail, 4);
  assert.equal(s.v3Times, 1, 'Times only 1 / 2 / 4 / 6');
  assert.equal(s.v3Direction, 'both');
  assert.equal(s.v3Blur, 0);
  assert.equal(s.v3Blend, 100);
  assert.equal(s.v3End, 20, 'end never before start');
  assert.equal(s.shutterFps, 12);
  assert.equal(motionBlurSettings(st({ version: 'v3', v3Times: 6 })).v3Times, 6);
});

test('JFA step schedule and max dilation radius follow the demo formulas', () => {
  // round(pow(2 + m, last - i)), largest first
  assert.deepEqual(jfaStepSizes(3, 1), [9, 3, 1]);
  assert.deepEqual(jfaStepSizes(4, 0), [8, 4, 2, 1]);
  assert.deepEqual(jfaStepSizes(1, 1), [1]);
  assert.deepEqual(jfaStepSizes(3, 0.5), [6, 3, 1]);
  // pow(2 + m, last_iteration_index) * sample_step_multiplier
  assert.equal(jfaMaxDilationRadius(3, 1, 16), 144);
  assert.equal(jfaMaxDilationRadius(4, 0, 8), 64);
  // the GLSL uses the same step formula and the demo's fitness / neighbour max / gather code
  const gl = src('motionBlurGl.ts');
  for (const k of ['perpen_error_thresh * motion_blur_intensity', 'mid_point = motion_blur_intensity / 2.0', 'z_compare(-zy, -zx, 20000.)', 'vec3(0.06711056, 0.00583715, 52.9829189)', 'step(T, vy_length * wa)', 'sum = mix(nai_sum, sum, weight)', 'MIT License'])
    assert.ok(gl.includes(k), `shader / credit has ${k}`);
});

test('off = zero cost: renderLyricFrame checks enabled before anything; v2 / v3 only when wanted', () => {
  const r = src('canvasRenderer.ts');
  assert.match(r, /export function renderLyricFrame\(opts: RenderFrameOptions\) \{[\s\S]{0,200}const mb = motionBlurSettings\(opts\.style\);\s*if \(mb\.enabled\) \{/);
  const base = motionBlurSettings(st({ enabled: true, version: 'v2' }));
  assert.equal(motionBlurGpuWanted({ ...base, enabled: false }, 1), false);
  assert.equal(motionBlurGpuWanted(base, 1), true);
  assert.equal(motionBlurGpuWanted({ ...base, version: 'v1' }, 1), false, 'v1 never touches the GPU path');
  assert.equal(motionBlurGpuWanted({ ...base, v2Intensity: 0 }, 1), false);
  const v3 = motionBlurSettings(st({ enabled: true, version: 'v3', v3Range: true, v3Start: 10, v3End: 20 }));
  assert.equal(motionBlurGpuWanted(v3, 9.9), false, 'outside the range: nothing runs');
  assert.equal(motionBlurGpuWanted(v3, 15), true);
  assert.equal(motionBlurGpuWanted(v3, 20.1), false);
  assert.equal(motionBlurGpuWanted({ ...v3, v3Range: false }, 99), true, 'no range: the whole video');
  assert.equal(motionBlurGpuWanted({ ...v3, v3Blend: 100 }, 15), false, 'Blend 100 = the sharp frame, skip the work');
  assert.equal(motionBlurGpuWanted({ ...v3, v3Blur: 0 }, 15), false);
});

test('v1 still works the same (sub-frame times unchanged by the new settings)', () => {
  const s = motionBlurSettings(st({ enabled: true, amount: 0.5, samples: 5, v2Samples: 40, v3Times: 4 }));
  assert.equal(s.version, 'v1');
  const ts = motionBlurTimes(2, 30, s);
  assert.equal(ts.length, 5);
  assert.equal(ts[4], 2);
  assert.ok(Math.abs(ts[0] - (2 - 0.5 / 30)) < 1e-12);
});

test('reference frame: the cached frame closest to one shutter interval back, within 0.5x..1.5x', () => {
  const I = 1 / 30;
  assert.equal(pickReference([1 - I], 1, I), 0, 'export at 30 fps: the previous frame');
  assert.equal(pickReference([1 - 2 / 60, 1 - 1 / 60], 1, I), 0, '60 fps: two frames back');
  assert.equal(pickReference([1 - 1 / 24], 1, I), 0, '24 fps: the previous frame (scaled)');
  assert.equal(pickReference([1 - 1 / 120], 1, I), -1, 'too close: draw a reference');
  assert.equal(pickReference([0.5], 1, I), -1, 'a seek: draw a reference');
  assert.equal(pickReference([1.2], 1, I), -1, 'a later frame (seek back) never counts');
  assert.equal(pickReference([], 1, I), -1);
});

test('velocity gate mirrors pre_blur_processor sharp_step (multiplier, lower / upper threshold)', () => {
  const s = { velScale: 1, velLower: 0, velUpper: 0 };
  assert.equal(velocityGate(5, s), 1);
  assert.equal(velocityGate(0, s), 0, 'no motion, no blur');
  assert.equal(velocityGate(3, { ...s, velLower: 4 }), 0, 'hard cut below the lower threshold');
  assert.equal(velocityGate(6, { velScale: 1, velLower: 4, velUpper: 8 }), 0.5, 'ramps between the thresholds');
  assert.equal(velocityGate(10, { velScale: 2, velLower: 0, velUpper: 0 }), 2);
});

test('v3 direction: backward trails behind the motion (gathers ahead, +M), forward leads (-M), both centred', () => {
  const back = v3SampleOffsets('backward', 8);
  const fwd = v3SampleOffsets('forward', 8);
  const both = v3SampleOffsets('both', 8);
  assert.ok(back.every((u) => u > 0 && u < 1));
  assert.ok(fwd.every((u) => u < 0 && u > -1));
  assert.deepEqual(fwd, back.map((u) => -u));
  assert.ok(Math.abs(both.reduce((a, b) => a + b, 0)) < 1e-12, 'both is symmetric');
  assert.ok(both.some((u) => u < 0) && both.some((u) => u > 0));
  // the GLSL uses the same signs
  const gl = src('motionBlurGl.ts');
  assert.ok(gl.includes('float s = u_dir == 0 ? u : (u_dir == 1 ? -u : u - 0.5);'));
  assert.ok(gl.includes("s.v3Direction === 'backward' ? 0 : s.v3Direction === 'forward' ? 1 : 2"));
  // content moved +20 px (M = +20) and now sits 10 px ahead of a pixel in its wake: backward gathers it
  // (y = x + M u reaches x + 10), forward never looks ahead
  const M = 20;
  const reaches = (offs: number[]) => offs.some((u) => Math.abs(u * M - 10) <= M / 16);
  assert.equal(reaches(back), true);
  assert.equal(reaches(fwd), false);
  assert.equal(v3StreakScale(50), 1);
  assert.equal(v3StreakScale(100), 2);
  assert.equal(v3StreakScale(0), 0);
});

test('v3 Times: stacked passes interleave their samples (new positions, not repeats)', () => {
  for (const n of [1, 2, 4, 6]) {
    const phases = Array.from({ length: n }, (_, k) => v3PassPhase(k, n));
    assert.equal(new Set(phases).size, n);
    assert.ok(phases.every((p) => p > 0 && p < 1));
    const all = phases.flatMap((p) => v3SampleOffsets('backward', 16, p));
    assert.equal(new Set(all.map((u) => u.toFixed(9))).size, 16 * n, `${n} passes give ${16 * n} distinct positions`);
  }
  assert.equal(v3PassPhase(0, 1), 0.5);
});

test('v3 Blend: 0 = all blur, 100 = the sharp frame, 50 = halfway', () => {
  assert.equal(v3Mix(200, 100, 0), 200);
  assert.equal(v3Mix(200, 100, 100), 100);
  assert.equal(v3Mix(200, 100, 50), 150);
  assert.ok(src('motionBlurGl.ts').includes('res = mix(res, texture(u_sharp, x), u_blend)'));
});

test('v2 noise index comes from song time (preview = export), 0..7 like the demo', () => {
  assert.equal(frameNoiseIndex(0, 30), 0);
  assert.equal(frameNoiseIndex(1, 30), 30 % 8);
  for (let t = 0; t < 3; t += 0.037) {
    const k = frameNoiseIndex(t, 30);
    assert.ok(k >= 0 && k < 8 && Number.isInteger(k));
  }
});

test('the section offers Off / v1 / v2 / v3 and every v2 / v3 setting', () => {
  const ui = readFileSync(new URL('../components/MotionBlurSection.tsx', import.meta.url), 'utf8');
  for (const k of ['version', 'v2Intensity', 'v2Samples', 'v2Passes', 'v2TileSize', 'v2StepExp', 'v2Perpen', 'v2Jitter', 'v3Blur', 'v3Blend', 'v3Direction', 'v3Times', 'v3Range', 'v3Start', 'v3End', 'velDetail', 'shutterFps', 'velScale', 'velLower', 'velUpper'])
    assert.ok(ui.includes(k), `UI sets ${k}`);
  const mb = src('motionBlur.ts');
  for (const l of ["'v1 Frame blend'", "'v2 JFA'", "'v3 CapCut'", "'Once'", "'Twice'", "'4 times'", "'6 times'", "'Forward'", "'Backward'", "'Both'"]) assert.ok(mb.includes(l), l);
});
