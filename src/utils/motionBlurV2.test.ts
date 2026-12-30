import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { LyricStyleConfig } from '../types/studio';
import {
  MOTION_BLUR_DEFAULTS,
  MOTION_BLUR_SPEC,
  MOTION_BLUR_V2_DIRECTIONS,
  MOTION_BLUR_V2_QUALITIES,
  MOTION_BLUR_V2_CUT_SHARE,
  MOTION_BLUR_V2_THUMB_H,
  MOTION_BLUR_V2_THUMB_W,
  MOTION_BLUR_V2_TIMES,
  MOTION_BLUR_VERSIONS,
  motionBlurActive,
  motionBlurGpuWanted,
  motionBlurSettings,
  motionBlurTimes,
  v2BlendMix,
  v2CutRange,
  v2CutScore,
  v2GapWeight,
  v2Gate,
  v2GateThresholds,
  v2GhostCount,
  v2GhostFractions,
  v2GhostSpacing,
  v2QualitySpec,
  v2StackWeights,
  v2StepSec,
  v2SubFrameTimes,
  v2ThumbChangedShare,
  v2ThumbDiff,
  v2ThumbFromPixels,
} from './motionBlur';

const st = (motionBlur: unknown) => ({ motionBlur }) as unknown as LyricStyleConfig;
const src = (f: string) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

test('settings: v1 saves stay v1 exactly; old v2 (JFA) and v3 (streak) saves migrate to the new v2', () => {
  // a save made before any v2 existed: same v1 settings, version v1
  const old = motionBlurSettings(st({ enabled: true, amount: 0.75, samples: 12, weighting: 'equal', preview: false }));
  assert.equal(old.version, 'v1');
  assert.deepEqual([old.enabled, old.amount, old.samples, old.weighting, old.preview], [true, 0.75, 12, 'equal', false]);
  assert.equal(motionBlurSettings(null).enabled, false, 'off by default');
  assert.deepEqual(motionBlurSettings(null), MOTION_BLUR_DEFAULTS);
  // the removed JFA keys are gone from the defaults and ignored on load
  for (const k of ['v2Samples', 'v2Perpen', 'v2TileSize', 'v2StepExp', 'v2Passes', 'v2Jitter', 'shutterFps', 'velDetail', 'velScale', 'velLower', 'velUpper', 'v3Blur', 'v3Blend', 'v3Direction', 'v3Times', 'v3Range', 'v3Start', 'v3End'])
    assert.equal(k in (MOTION_BLUR_DEFAULTS as unknown as Record<string, unknown>), false, `removed key ${k}`);
  // old JFA v2 save -> new v2 optical flow, keeping Intensity
  const jfa = motionBlurSettings(st({ enabled: true, version: 'v2', v2Intensity: 0.6, v2Samples: 32, v2Passes: 4 }));
  assert.equal(jfa.version, 'v2');
  assert.equal(jfa.v2Intensity, 0.6);
  assert.equal(jfa.v2Times, 1);
  assert.equal(jfa.v2Direction, 'backward');
  // old v3 (CapCut streak) save -> new v2 optical flow with Direction / Blend / Times / Blur kept
  const v3 = motionBlurSettings(st({ enabled: true, version: 'v3', v3Blur: 100, v3Blend: 30, v3Direction: 'both', v3Times: 4, v3Range: true }));
  assert.equal(v3.version, 'v2');
  assert.equal(v3.v2Intensity, 2, 'Blur 100 -> Intensity 2');
  assert.equal(v3.v2Blend, 30);
  assert.equal(v3.v2Direction, 'both');
  assert.equal(v3.v2Times, 4);
  assert.equal(motionBlurSettings(st({ version: 'v3', v3Blur: 50 })).v2Intensity, 1, 'Blur 50 -> Intensity 1');
  // unknown version -> v1; garbage values clamp
  const bad = motionBlurSettings(st({ enabled: true, version: 'v9', v2Intensity: 99, v2Blend: -4, v2Times: 3, v2Direction: 'up', v2Quality: 'ultra' }));
  assert.equal(bad.version, 'v1');
  assert.equal(bad.v2Intensity, MOTION_BLUR_SPEC.v2Intensity.max);
  assert.equal(bad.v2Blend, 0);
  assert.equal(bad.v2Times, 1, 'Times only 1 / 2 / 4 / 6');
  assert.equal(bad.v2Direction, 'backward');
  assert.equal(bad.v2Quality, 'balanced');
  assert.equal(motionBlurSettings(st('nope' as never)).version, 'v1');
  assert.deepEqual(MOTION_BLUR_VERSIONS.map(([v]) => v), ['v1', 'v2']);
  assert.deepEqual(MOTION_BLUR_V2_TIMES.map(([n]) => n), [1, 2, 4, 6]);
  assert.deepEqual(MOTION_BLUR_V2_DIRECTIONS.map(([d]) => d), ['forward', 'backward', 'both']);
  assert.deepEqual(MOTION_BLUR_V2_QUALITIES.map(([q]) => q), ['fast', 'balanced', 'high']);
});

test('off = zero cost; v1 and v2 never run each other', () => {
  const r = src('canvasRenderer.ts');
  assert.match(r, /export function renderLyricFrame\(opts: RenderFrameOptions\) \{[\s\S]{0,200}const mb = motionBlurSettings\(opts\.style\);\s*if \(mb\.enabled\) \{/);
  const v2 = motionBlurSettings(st({ enabled: true, version: 'v2' }));
  assert.equal(motionBlurGpuWanted({ ...v2, enabled: false }), false);
  assert.equal(motionBlurGpuWanted(v2), true);
  assert.equal(motionBlurGpuWanted({ ...v2, version: 'v1' }), false, 'v1 never touches the v2 engine');
  assert.equal(motionBlurGpuWanted({ ...v2, v2Intensity: 0 }), false, 'no shutter: sharp');
  assert.equal(motionBlurGpuWanted({ ...v2, v2Blend: 100 }), false, 'Blend 100 = the sharp frame, skip the work');
  assert.equal(motionBlurGpuWanted({ ...v2, v2Blend: 99 }), true);
  assert.equal(motionBlurActive(v2, 30), false, 'the v2 engine never runs the v1 export path');
  assert.equal(motionBlurActive({ ...v2, version: 'v1' }, 30), true);
  // the old JFA / v3 renderer is gone
  assert.equal(r.includes('renderMotionBlurV23'), false);
  assert.equal(r.includes('prepareMotionBlurReference'), false);
  assert.equal(r.includes('renderMotionBlurGpu('), false);
  assert.ok(r.includes('renderMotionBlurOpticalFlow'), 'v2 renderer');
  assert.ok(r.includes('renderMotionBlurV2Cpu'), 'CPU fallback when WebGL2 float targets are unavailable');
});

test('v2 sub-frame times: Times extra real sub-frames along the motion path, per Direction, clamped at 0', () => {
  const I = 1 / 30; // Intensity 1 = one 30 fps frame per step
  const s = (o: Partial<{ v2Intensity: number; v2Times: number; v2Direction: 'forward' | 'backward' | 'both' }>) => ({ v2Intensity: 1, v2Times: 1, v2Direction: 'backward' as const, ...o });
  assert.equal(v2StepSec(s({ v2Intensity: 1 })), I);
  assert.equal(v2StepSec(s({ v2Intensity: 2 })), 2 * I);
  // backward: past frames, t last
  const back = v2SubFrameTimes(5, s({ v2Times: 2 }));
  assert.equal(back.length, 3);
  assert.deepEqual(back.map((x) => +x.toFixed(6)), [+(5 - 2 * I).toFixed(6), +(5 - I).toFixed(6), 5]);
  // forward: t first, then upcoming frames
  const fwd = v2SubFrameTimes(5, s({ v2Times: 2, v2Direction: 'forward' }));
  assert.equal(fwd.length, 3);
  assert.equal(fwd[0], 5);
  assert.ok(close(fwd[1], 5 + I) && close(fwd[2], 5 + 2 * I));
  // both: centred around t, oldest -> newest, t in the middle
  const both = v2SubFrameTimes(5, s({ v2Times: 2, v2Direction: 'both' }));
  assert.equal(both.length, 3);
  assert.equal(both[1], 5);
  assert.ok(close(both[0], 5 - I) && close(both[2], 5 + I));
  const both1 = v2SubFrameTimes(5, s({ v2Times: 1, v2Direction: 'both' }));
  assert.equal(both1.length, 3, 'Times 1 Both = one half-step each side');
  assert.ok(close(both1[0], 5 - I / 2) && both1[1] === 5 && close(both1[2], 5 + I / 2));
  for (const [n] of MOTION_BLUR_V2_TIMES) {
    const b = v2SubFrameTimes(5, s({ v2Times: n }));
    assert.equal(b.length, n + 1, `Times ${n} = ${n} extra sub-frames`);
    assert.equal(b[b.length - 1], 5);
    for (let i = 1; i < b.length; i++) assert.ok(b[i] > b[i - 1], 'oldest -> newest');
    // Intensity 2 doubles the shutter: the whole span is n * 2 * I
    const wide = v2SubFrameTimes(5, s({ v2Times: n, v2Intensity: 2 }));
    assert.ok(close(5 - wide[0], n * 2 * I));
  }
  // never before 0: the duplicated clamped times collapse, t is kept
  const at0 = v2SubFrameTimes(0, s({ v2Times: 4 }));
  assert.deepEqual(at0, [0], 'every past time clamps to 0 and collapses into t');
  const early = v2SubFrameTimes(1.5 * I, s({ v2Times: 4 }));
  assert.equal(early.length, 3, 'clamped duplicates removed');
  assert.ok(close(early[0], 0) && close(early[1], 0.5 * I) && close(early[2], 1.5 * I));
  assert.equal(v2SubFrameTimes(0.5 * I, s({ v2Times: 2 })).length, 2, 'one clamped duplicate removed');
  assert.deepEqual(v2SubFrameTimes(3, s({ v2Intensity: 0, v2Times: 2 })), [3], 'Intensity 0: no blur');
});

test('v2 stack weights: trapezoid shutter weights over the stack, sum to 1, endpoints half', () => {
  for (const R of [2, 3, 5, 7]) {
    for (const G of [0, 1, 2, 3]) {
      const ws = v2StackWeights(R, G);
      assert.equal(ws.length, R + (R - 1) * G);
      assert.ok(close(ws.reduce((a, b) => a + b, 0), 1), `R=${R} G=${G}`);
      const unit = 1 / ((R - 1) * (G + 1));
      assert.ok(close(ws[0], 0.5 * unit) && close(ws[ws.length - 1], 0.5 * unit), 'shutter window ends weigh half');
      for (let i = 1; i < ws.length - 1; i++) assert.ok(close(ws[i], unit), 'interior samples full');
    }
  }
  // order: real 0, ghosts of gap 0, real 1, ghosts of gap 1, ..., real R-1
  const w = v2StackWeights(3, 2);
  assert.equal(w.length, 3 + 2 * 2);
  const unit = 1 / (2 * 3);
  assert.ok(close(w[0], unit / 2) && close(w[1], unit) && close(w[2], unit) && close(w[3], unit) && close(w[4], unit) && close(w[5], unit) && close(w[6], unit / 2));
  assert.deepEqual(v2StackWeights(1, 2), v2StackWeights(2, 2), 'at least two real frames');
  // no ghosts: equal weight for the interior real frames, half at the ends (trapezoid)
  assert.ok(close(v2StackWeights(3, 0)[0], 0.25) && close(v2StackWeights(3, 0)[1], 0.5));
});

test('v2 ghosts: fractions inside each gap; quality presets trade flow resolution for ghost density', () => {
  assert.deepEqual(v2GhostFractions(0), []);
  assert.deepEqual(v2GhostFractions(1), [0.5]);
  assert.deepEqual(v2GhostFractions(2), [1 / 3, 2 / 3]);
  assert.deepEqual(v2GhostFractions(3), [0.25, 0.5, 0.75]);
  assert.deepEqual(v2QualitySpec('fast'), { level: 2, kMax: 10, spacing: 5 });
  assert.deepEqual(v2QualitySpec('balanced'), { level: 1, kMax: 30, spacing: 2.5 });
  assert.deepEqual(v2QualitySpec('high'), { level: 0, kMax: 48, spacing: 2 });
  // the GLSL uses the same gap weighting and dense ghost sampling
  const gl = src('motionBlurGl.ts');
  for (const k of ['u_kMax', 'u_spacing', 'u_gapW', 'v2GapWeight(n)', 'v2GhostSpacing(q, Math.min(W, H))', 'accGap(', 'v2GateThresholds(']) assert.ok(gl.includes(k), `engine uses ${k}`);
});

test('v2 ghost density: samples along the motion path are at most ~spacing px apart and scale with the motion', () => {
  // no motion: no ghost samples (the two real sub-frames alone)
  assert.equal(v2GhostCount(0, 2.5, 30), 0);
  assert.equal(v2GhostCount(0.5, 2.5, 30), 0, 'a sub-pixel motion needs no subdivision');
  // k ghosts split the gap into k + 1 intervals: the step between samples is disp / (k + 1) <= spacing
  for (const disp of [3, 10, 30, 90, 200]) {
    const k = v2GhostCount(disp, 2.5, 1000);
    assert.ok(k >= 1 && disp / (k + 1) <= 2.5, `disp=${disp} k=${k}`);
    assert.ok(disp / k > 2.5, 'one fewer sample would be too coarse');
  }
  // more motion -> more samples; capped by the quality level
  assert.ok(v2GhostCount(90, 2.5, 1000) > v2GhostCount(30, 2.5, 1000));
  assert.equal(v2GhostCount(10000, 2.5, 30), 30);
  assert.equal(v2GhostCount(90, 2.5, 30), 30);
  // a long shutter (Times 4x / 6x) does not change the per-gap density: the trail grows with the
  // number of gaps, each gap is still sampled every <= spacing px, so the trail stays continuous
  for (const times of [1, 2, 4, 6]) {
    const R = times + 1;
    const k = v2GhostCount(90, 2.5, 30);
    const samples = (R - 1) * (k + 1) + 1;
    assert.ok(samples >= 2 * (R - 1) + 1, `Times ${times}: ${samples} samples over the shutter`);
  }
  // spacing scales with the frame: 2x the frame, 2x the px between samples
  const q = v2QualitySpec('balanced');
  assert.equal(v2GhostSpacing(q, 360), 2.5);
  assert.equal(v2GhostSpacing(q, 720), 5);
  assert.equal(v2GhostSpacing(q, 1080), 7.5);
  // gap weights: the R - 1 gaps of the shutter each weigh 1 / (R - 1) and sum to 1
  for (const R of [2, 3, 5, 7]) {
    assert.ok(close(v2GapWeight(R) * (R - 1), 1));
  }
  assert.equal(v2GapWeight(1), 1);
  // the GLSL computes the same per-pixel count and averages the gap with the trapezoid rule
  const gl = src('motionBlurGl.ts');
  assert.ok(gl.includes('ceil(max(lenF, lenB) * conf / u_spacing) - 1.0'), 'per-pixel ghost count from the motion length');
  assert.ok(gl.includes('vec3 sum = 0.5 * (a0 + b0);') && gl.includes('vec3 gap = sum / float(k + 1);'), 'trapezoid average of the gap (endpoints half)');
  assert.ok(gl.includes('o = vec4(prev + gap * u_gapW, 1.0);'), 'gap added with its weight');
});

test('v2 disocclusion: no hole, black or out-of-frame sample is ever splatted into a ghost', () => {
  const gl = src('motionBlurGl.ts');
  // both flows must agree at the pixel; when they disagree only the moving side is warped, and when
  // neither is usable the ghost is the plain mix of the real sub-frames
  assert.ok(gl.includes('float same = step(length(F + B), max(2.0, 0.25 * max(lenF, lenB)));'), 'the two flows are compared at the pixel');
  assert.ok(gl.includes('float mA = wa * mix(step(lenB + 1.0, lenF), 1.0, same);') && gl.includes('float mB = wb * mix(step(lenF + 1.0, lenB), 1.0, same);'), 'disocclusion: the moving side wins');
  assert.ok(gl.includes('vec3 real = mix(a0, b0, fr);') && gl.includes('sum += mix(real, warped, conf);'), 'fallback to the real sub-frames (conf 0 = real mix)');
  // each warp sample is bounds-checked where it is taken: a path that leaves the frame drops that
  // side's weight and renormalises onto the other side, or falls back to the real sub-frame mix
  assert.ok(gl.includes('vec2 qa = uv - F * fr / u_size;') && gl.includes('vec2 qb = uv - B * (1.0 - fr) / u_size;'), 'per-sample warp coordinates');
  assert.ok(gl.includes('float va = step(0.0, qa.x) * step(qa.x, 1.0) * step(0.0, qa.y) * step(qa.y, 1.0);'), 'A sample rejected outside the frame');
  assert.ok(gl.includes('float vb = step(0.0, qb.x) * step(qb.x, 1.0) * step(0.0, qb.y) * step(qb.y, 1.0);'), 'B sample rejected outside the frame');
  assert.ok(gl.includes('float wA = mA * (1.0 - fr) * va;') && gl.includes('float wB = mB * fr * vb;'), 'only valid warps carry weight');
  assert.ok(gl.includes('vec3 warped = den > 1e-3 ? (ca * wA + cb * wB) / den : (mA > mB ? b0 : a0);'), 'renormalised over the valid side, else the other frame\'s own pixel');
  assert.ok(gl.includes('float wa = f.z;') && gl.includes('float wb = bk.z;'), 'both flows reliability-gated');
  // the B sample is on the correct side: Bk is pos_A - x, so the ghost samples B at x - (1-f) Bk
  assert.ok(gl.includes('vec3 cb = textureLod(u_b, clamp(qb, 0.0, 1.0), 0.0).rgb;'), 'B warped back along its own backward flow');
  assert.equal(gl.includes('uv + B * (1.0 - u_frac)'), false, 'the old wrong-side B sample is gone');
  // flow fill: flat interiors / failed matches of a moved object adopt a neighbour's reliable flow
  assert.ok(gl.includes('const FS_FILL') && gl.includes('fill: FS_FILL'), 'flow fill pass');
  assert.ok(gl.includes('if (v.z > 0.5 && length(v.xy) > u_minMove) { o = vec4(v.xy, v.z, 0.0); return; }'), 'reliable motion is kept');
  assert.ok(gl.includes('if (d < u_diffTol) { o = vec4(vec2(0.0), 1.0, 0.0); return; }'), 'unchanged pixels stay still (static background, a fade)');
  assert.ok(gl.includes('o = n > 0.0 ? vec4(s / n, 1.0, 0.0) : vec4(vec2(0.0), 0.0, 0.0);'), 'changed but unmatched pixels take the neighbours\' motion');
  assert.ok(gl.includes('fillFlow(postFlow(rawF, rawB, slots[i].tex, slots[i + 1].tex, \'postF\')') && gl.includes('flowFillIters(Math.min(W, H))'), 'fill runs on every gap flow before the motion map and the ghost pass');
});

test('v2 gate (subject segmentation): 0 below lower, 1 above upper, smooth in between, scaled by frame size', () => {
  assert.equal(v2Gate(0), 0);
  assert.equal(v2Gate(0.99, 1, 5), 0, 'static pixels stay exactly the sharp frame');
  assert.equal(v2Gate(5, 1, 5), 1);
  assert.equal(v2Gate(50, 1, 5), 1);
  assert.ok(close(v2Gate(3, 1, 5), 0.5), 'smoothstep midpoint');
  let prev = 0;
  for (let m = 1; m <= 5; m += 0.25) {
    const g = v2Gate(m);
    assert.ok(g >= prev, 'monotonic');
    prev = g;
  }
  assert.equal(v2Gate(2, 4, 4), 0, 'degenerate thresholds: hard cut at lower');
  assert.equal(v2Gate(4, 4, 4), 1);
  assert.deepEqual(v2GateThresholds(1080), { lower: 1, upper: 5 });
  assert.deepEqual(v2GateThresholds(540), { lower: 0.5, upper: 2.5 }, 'px scale with the frame');
});

test('v2 blend: 0 = all blur, 100 = the sharp frame, 50 = halfway', () => {
  assert.equal(v2BlendMix(200, 100, 0), 200);
  assert.equal(v2BlendMix(200, 100, 100), 100);
  assert.equal(v2BlendMix(200, 100, 50), 150);
  assert.equal(v2BlendMix(200, 100, 999), 100, 'clamped');
  assert.equal(v2BlendMix(200, 100, -5), 200);
  const gl = src('motionBlurGl.ts');
  assert.ok(gl.includes('mix(mix(blurred, sharp, u_blend), sharp, 1.0 - g)'), 'finish shader: blur gated by motion, then Blend');
});

test('v2 scene-cut guard: the shutter never spans a cut (a flash / a fade), it keeps the run around the sharp frame', () => {
  // no cut: the whole shutter
  assert.deepEqual(v2CutRange([0.01, 0.02, 0.03, 0.01], 4), [0, 4]);
  // a dark flash frame at index 1 (backward shutter: 0 = oldest ... 3 = the sharp frame t)
  const diffs = [0.01, 0.45, 0.02];
  assert.deepEqual(v2CutRange(diffs, 3), [2, 3], 'frames before the cut are dropped');
  assert.deepEqual(v2CutRange(diffs, 0), [0, 1], 'a cut after the sharp frame drops the newer frames');
  assert.deepEqual(v2CutRange([0.5, 0.01, 0.02], 3), [1, 3]);
  // forward shutter with a cut between the sharp frame and the next one: only the sharp frame is left
  assert.deepEqual(v2CutRange([0.6, 0.01, 0.01], 0), [0, 0]);
  // the threshold is strict: exactly at the limit is not a cut
  assert.deepEqual(v2CutRange([0.2, 0.2], 2), [0, 2]);
  assert.deepEqual(v2CutRange([0.21, 0.2], 2), [1, 2]);
  // the engine applies the guard before uploading / blurring anything
  const gl = src('motionBlurGl.ts');
  assert.ok(gl.includes('v2CutRange(diffs, sharpIndex)') && gl.includes('v2CutScore(thumbs[i]!, thumbs[i + 1]!)'), 'cut guard applied to the sub-frame run');
  // a cut right beside the sharp frame leaves the frame sharp instead of falling back to the CPU
  assert.ok(gl.includes('accReal(slots[0], 1);') && gl.includes('if (n === 1) {') && !gl.includes('if (n < 2) return null;'), 'single sub-frame after a cut = sharp frame');
  const cr = src('canvasRenderer.ts');
  assert.ok(cr.includes('v2CutScore(drawn[i].thumb, drawn[i + 1].thumb)') && cr.includes('v2CutRange(diffs, sharpIndex)'), 'CPU fallback has the same cut guard');
});

test('v2 scene-cut score: moving words / camera motion are not cuts, a flash or a new picture is', () => {
  const W = 64;
  const H = 36;
  const frame = (draw: (x: number, y: number) => [number, number, number]) => {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const [r, g, b] = draw(x, y);
        const p = (y * W + x) * 4;
        d[p] = r;
        d[p + 1] = g;
        d[p + 2] = b;
        d[p + 3] = 255;
      }
    return v2ThumbFromPixels(d, W, H);
  };
  const word = (cx: number, bg: [number, number, number], fg: [number, number, number]) => frame((x, y) => (Math.abs(x - cx) < 6 && Math.abs(y - 18) < 8 ? fg : bg));
  const a0 = word(20, [20, 20, 20], [250, 250, 250]);
  const a1 = word(26, [20, 20, 20], [250, 250, 250]);
  const dark = word(20, [20, 20, 20], [250, 250, 250]);
  const flipped = word(20, [245, 216, 153], [30, 10, 8]);
  const black = frame(() => [0, 0, 0]);
  const bright = frame(() => [235, 235, 235]);
  const other = frame((x, y) => (x < 32 ? [10, 10, 240] : [240, 40, 10]));
  assert.equal(a0.length, MOTION_BLUR_V2_THUMB_W * MOTION_BLUR_V2_THUMB_H * 3);
  assert.equal(v2CutScore(a0, a0), 0);
  assert.equal(v2CutScore(a0, a1), 0, 'a word moving is not a cut');
  assert.equal(v2CutScore(dark, black), 0, 'a small dark word is not a cut');
  assert.ok(v2CutScore(a0, flipped) >= MOTION_BLUR_V2_CUT_SHARE, 'a full-frame palette flip is a cut');
  assert.ok(v2CutScore(bright, black) >= MOTION_BLUR_V2_CUT_SHARE, 'a flash to black is a cut');
  assert.ok(v2CutScore(a0, other) >= MOTION_BLUR_V2_CUT_SHARE, 'a jump to another picture is a cut');
  assert.ok(v2ThumbDiff(a0, a1) > 0 && v2ThumbDiff(a0, black) > 0);
  assert.ok(v2ThumbChangedShare(a0, a1) < 0.2, 'only a small part of the picture changed when the word moved');
});

test('v2 engine: optical-flow passes exist and no JFA / directional streak code remains', () => {
  const gl = src('motionBlurGl.ts');
  // optical flow: coarse-to-fine block matching, Lucas-Kanade refinement, vector median + forward-backward consistency
  for (const k of ['u_lod', 'cost(uv', 'u_hasPrev', 'u_prevSize', 'Lucas-Kanade', 'u_damp', 'u_fwd', 'u_bwd', 'u_consist', 'FS_MAXMAG', 'FS_GAP', 'u_gateLo', 'u_gateHi', 'u_flip', 'EXT_color_buffer_float'])
    assert.ok(gl.includes(k), `optical flow engine has ${k}`);
  // multi-frame ghosting: forward + backward flow warp of both real sub-frames
  assert.ok(gl.includes('uv - F * fr / u_size') && gl.includes('uv - B * (1.0 - fr) / u_size'), 'ghost interpolated along the optical flow path (A warped back by f F, B warped back by (1-f) Bk)');
  // nothing left of the removed JFA (v2) and CapCut directional streak (v3)
  for (const k of ['JFA', 'jfa', 'jump flood', 'Jump Flood', 'z_compare', 'perpen_error_thresh', 'FS_JFA', 'FS_V3', 'v3Direction', 'v3SampleOffsets', 'v3StreakScale', 'u_dir', 'frameNoiseIndex', 'MOTION_BLUR_V2_TILES', 'MOTION_BLUR_V3'])
    assert.equal(gl.includes(k), false, `removed from engine: ${k}`);
  const mb = src('motionBlur.ts');
  for (const k of ['jfaStepSizes', 'jfaMaxDilationRadius', 'pickReference', 'velocityGate', 'v3Mix', 'v3PassPhase', 'v3SampleOffsets', 'v3StreakScale', 'frameNoiseIndex', 'MOTION_BLUR_V2_TILES', 'MOTION_BLUR_V3_TIMES'])
    assert.equal(mb.includes(k), false, `removed from motionBlur.ts: ${k}`);
  // the context-loss guard stays (uiStability checks it too)
  assert.match(gl, /if \(gl\.isContextLost\(\)\) \{\s*st\.lost = true;\s*return null;/);
});

test('v1 still works the same (sub-frame times unchanged by the new settings)', () => {
  const s = motionBlurSettings(st({ enabled: true, amount: 0.5, samples: 5, v2Times: 4, v2Intensity: 2 }));
  assert.equal(s.version, 'v1');
  const ts = motionBlurTimes(2, 30, s);
  assert.equal(ts.length, 5);
  assert.equal(ts[4], 2);
  assert.ok(Math.abs(ts[0] - (2 - 0.5 / 30)) < 1e-12);
});

test('the section offers v1 / v2 and every v2 setting, with no removed v2/v3 controls', () => {
  const ui = readFileSync(new URL('../components/MotionBlurSection.tsx', import.meta.url), 'utf8');
  for (const k of ['version', 'amount', 'samples', 'weighting', 'preview', 'v2Intensity', 'v2Blend', 'v2Times', 'v2Direction', 'v2Quality']) assert.ok(ui.includes(k), `UI sets ${k}`);
  for (const k of ['v2Samples', 'v2Passes', 'v2TileSize', 'v2StepExp', 'v2Perpen', 'v2Jitter', 'v3Blur', 'v3Blend', 'v3Direction', 'v3Times', 'v3Range', 'v3Start', 'v3End', 'velDetail', 'shutterFps', 'velScale', 'velLower', 'velUpper', 'jfaMaxDilationRadius'])
    assert.equal(ui.includes(k), false, `UI no longer has ${k}`);
  const mb = src('motionBlur.ts');
  for (const l of ["'v1 Frame blend'", "'v2 Optical flow'", "'1x'", "'2x'", "'4x'", "'6x'", "'Forward'", "'Backward'", "'Both'", "'Fast'", "'Balanced'", "'High'"]) assert.ok(mb.includes(l), l);
});
