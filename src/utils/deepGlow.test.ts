import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDeepGlowMipWeights,
  computeDeepGlowThresholdGain,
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

test('shifts 6-level mip bloom weights smoothly from tight halo (low radius) to wide bloom (2000)', () => {
  const zero = computeDeepGlowMipWeights(0);
  assert.deepEqual(zero, [0, 0, 0, 0, 0, 0]);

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
