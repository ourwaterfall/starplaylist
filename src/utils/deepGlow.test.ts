import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDeepGlowMipWeights,
  computeDeepGlowThresholdGain,
  deepGlowAspectScale,
  deepGlowBrightness,
  deepGlowRadiusPx,
  deepGlowShoulder,
  linearToSrgb,
  srgbToLinear,
  DEEP_GLOW_DEFAULTS,
  DEEP_GLOW_MAX_EXPOSURE,
  DEEP_GLOW_MAX_RADIUS,
  DEEP_GLOW_MAX_SMOOTH,
  DEEP_GLOW_MAX_THRESHOLD,
  DEEP_GLOW_MIP_COUNT,
  hexToRgbNormalized,
  isDeepGlowActive,
  normalizeDeepGlow,
} from './deepGlow';

test('normalizes and clamps all four Deep Glow core settings and color options safely', () => {
  const defaults = normalizeDeepGlow(undefined);
  assert.deepEqual(defaults, DEEP_GLOW_DEFAULTS);
  assert.equal(defaults.repeatEdgePixels, true);
  assert.equal(defaults.colorMode, 'original');

  const clampedHigh = normalizeDeepGlow({
    enabled: true,
    radius: 5000,
    exposure: 99,
    threshold: 500,
    thresholdSmooth: 250,
    repeatEdgePixels: false,
    colorMode: 'custom',
    glowColor: '#38bdf8',
  });
  assert.equal(clampedHigh.radius, DEEP_GLOW_MAX_RADIUS);
  assert.equal(clampedHigh.exposure, DEEP_GLOW_MAX_EXPOSURE);
  assert.equal(clampedHigh.threshold, DEEP_GLOW_MAX_THRESHOLD);
  assert.equal(clampedHigh.thresholdSmooth, DEEP_GLOW_MAX_SMOOTH);
  assert.equal(clampedHigh.repeatEdgePixels, false);
  assert.equal(clampedHigh.colorMode, 'custom');
  assert.equal(clampedHigh.glowColor, '#38BDF8');

  const clampedLow = normalizeDeepGlow({
    enabled: true,
    radius: -50,
    exposure: -2,
    threshold: -10,
    thresholdSmooth: -5,
    glowColor: 'invalid',
  });
  assert.equal(clampedLow.radius, 0);
  assert.equal(clampedLow.exposure, 0);
  assert.equal(clampedLow.threshold, 0);
  assert.equal(clampedLow.thresholdSmooth, 0);
  assert.equal(clampedLow.glowColor, '#FFFFFF');
  assert.equal(isDeepGlowActive(clampedLow), false);
  assert.equal(isDeepGlowActive(clampedHigh), true);
});

test('computes hard cutoff at smooth=0, feathered ramp at smooth>0, and supports HDR threshold > 100', () => {
  // Hard cutoff at 50% threshold with 0% smooth
  assert.equal(computeDeepGlowThresholdGain(0.49, 50, 0), 0);
  assert.equal(computeDeepGlowThresholdGain(0.5, 50, 0), 1);
  assert.equal(computeDeepGlowThresholdGain(0.95, 50, 0), 1);

  // Feathered cutoff lets pixels slightly below threshold glow softly
  const belowFeathered = computeDeepGlowThresholdGain(0.38, 50, 60);
  assert.ok(belowFeathered > 0 && belowFeathered < 0.85, `Expected feathered gain, got ${belowFeathered}`);
  assert.ok(computeDeepGlowThresholdGain(0.9, 50, 60) > 0.99);

  // HDR threshold > 100% ignores standard SDR midtones and isolates super-bright highlights
  assert.equal(computeDeepGlowThresholdGain(0.9, 150, 0), 0);
  assert.equal(computeDeepGlowThresholdGain(1.6, 150, 0), 1);
});

test('shifts mip bloom weights smoothly from tight halo (low radius) to wide bloom (2000)', () => {
  const zero = computeDeepGlowMipWeights(0);
  assert.deepEqual(zero, new Array(DEEP_GLOW_MIP_COUNT).fill(0));

  const tight = computeDeepGlowMipWeights(20);
  const wide = computeDeepGlowMipWeights(2000);
  assert.equal(tight.length, DEEP_GLOW_MIP_COUNT);
  assert.equal(wide.length, DEEP_GLOW_MIP_COUNT);

  const weightedMean = (w: number[]) => {
    const sum = w.reduce((a, b) => a + b, 0) || 1;
    return w.reduce((acc, v, i) => acc + v * i, 0) / sum;
  };
  assert.ok(
    weightedMean(wide) > weightedMean(tight) + 1.5,
    `Expected wide radius to push energy to higher mip levels: tight=${weightedMean(tight)}, wide=${weightedMean(wide)}`
  );

  const [r, g, b] = hexToRgbNormalized('#FF0080');
  assert.equal(r, 1);
  assert.equal(g, 0);
  assert.ok(Math.abs(b - 128 / 255) < 0.001);
});

test('new Deep Glow defaults keep old saved settings working and add falloff / colour / streak controls', () => {
  // A project saved before the rewrite only has the original 8 keys.
  const old = normalizeDeepGlow({
    enabled: true,
    radius: 600,
    exposure: 2,
    threshold: 60,
    thresholdSmooth: 20,
    repeatEdgePixels: true,
    colorMode: 'original',
    glowColor: '#FFFFFF',
  });
  assert.equal(old.radius, 600);
  assert.equal(old.exposure, 2);
  assert.equal(old.falloff, 50);
  assert.equal(old.saturation, 100);
  assert.equal(old.aspect, 0);
  assert.equal(old.chromatic, 0);
  const clamped = normalizeDeepGlow({ falloff: 400, saturation: -3, aspect: -900, chromatic: 1e9 });
  assert.equal(clamped.falloff, 100);
  assert.equal(clamped.saturation, 0);
  assert.equal(clamped.aspect, -100);
  assert.equal(clamped.chromatic, 100);
});

test('bloom weights keep the core constant, follow an inverse-square tail and roll off past the radius', () => {
  let prevSum = 0;
  for (const r of [120, 360, 900, 2000]) {
    const w = computeDeepGlowMipWeights(r);
    const sum = w.reduce((a, b) => a + b, 0);
    for (const v of w) assert.ok(v >= 0 && Number.isFinite(v));
    // a bigger radius only ADDS a longer tail
    assert.ok(sum >= prevSum - 1e-9, `radius ${r}: ${sum} < ${prevSum}`);
    prevSum = sum;
  }
  const a = computeDeepGlowMipWeights(900);
  const b = computeDeepGlowMipWeights(2000);
  assert.ok(Math.abs(a[0] - b[0]) < 1e-9, 'core weight does not depend on the radius');
  // falloff 50: neighbouring octaves inside the radius are within a gentle ratio (no hard steps)
  const w = computeDeepGlowMipWeights(2000, 50);
  for (let i = 1; i < 6; i++) {
    const ratio = w[i] / w[i - 1];
    assert.ok(ratio > 0.6 && ratio < 1.2, `octave ratio ${ratio}`);
  }
  // tighter falloff puts more energy into the core
  assert.ok(computeDeepGlowMipWeights(800, 0)[0] > computeDeepGlowMipWeights(800, 100)[0]);
  // levels far beyond the radius carry almost nothing
  const tight = computeDeepGlowMipWeights(40);
  assert.ok(tight[DEEP_GLOW_MIP_COUNT - 1] < 1e-4);
  // radius scales with the frame: the same setting reaches the same share of the frame
  assert.equal(deepGlowRadiusPx(360, 2160), deepGlowRadiusPx(360, 1080) * 2);
});

test('linear-light helpers, HDR brightness and highlight shoulder', () => {
  for (const v of [0, 0.02, 0.2, 0.5, 0.9, 1]) {
    assert.ok(Math.abs(linearToSrgb(srgbToLinear(v)) - v) < 1e-6);
  }
  assert.ok(Math.abs(srgbToLinear(0.5) - 0.214) < 0.001);
  assert.equal(deepGlowBrightness(0.5), 0.5);
  assert.ok(Math.abs(deepGlowBrightness(1) - 2) < 1e-9);
  // HDR thresholds isolate near-white
  assert.equal(computeDeepGlowThresholdGain(deepGlowBrightness(0.85), 150, 0), 0);
  assert.equal(computeDeepGlowThresholdGain(deepGlowBrightness(1), 150, 0), 1);
  // shoulder: identity in the normal range, smooth and below 1 above it
  assert.equal(deepGlowShoulder(0.5), 0.5);
  assert.ok(deepGlowShoulder(5) < 1 && deepGlowShoulder(5) > 0.99);
  assert.ok(deepGlowShoulder(1.2) > deepGlowShoulder(1.0));
  const [x, y] = deepGlowAspectScale(100);
  assert.ok(x > 1 && y < 1);
  const [x2, y2] = deepGlowAspectScale(-100);
  assert.ok(x2 < 1 && y2 > 1);
  assert.deepEqual(deepGlowAspectScale(0), [1, 1]);
});
