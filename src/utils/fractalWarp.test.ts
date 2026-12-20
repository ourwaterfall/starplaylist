import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFractalWarpDisplacement,
  getCpuFallbackDimensions,
  gradientNoise2D,
  sampleFractalNoise2D,
  type FractalWarpFieldContext,
  type FractalWarpParams,
} from './fractalWarp';

const baseParams: FractalWarpParams = {
  enabled: true,
  posX: 0,
  posY: 0,
  parallaxX: 0,
  parallaxY: 0,
  magnitude: 30,
  detail: 100,
  lacunarity: 200,
  octaves: 3,
  screenSpace: false,
};

const baseCtx: FractalWarpFieldContext = {
  width: 1280,
  height: 720,
  layerCenterX: 640,
  layerCenterY: 360,
  layerScale: 1,
  currentTimeSec: 0,
};

test('keeps CPU preview warp legible and preserves full output resolution for exports', () => {
  const preview = getCpuFallbackDimensions(1920, 1080, 'preview');
  assert.ok(preview.width * preview.height <= 640_000);
  assert.ok(preview.width * preview.height > 600_000);
  assert.ok(Math.abs(preview.width / preview.height - 16 / 9) < 0.01);

  assert.deepEqual(getCpuFallbackDimensions(1920, 1080, 'export'), {
    width: 1920,
    height: 1080,
  });
});

test('produces smooth, deterministic, bounded 2D gradient and fBm noise', () => {
  const a = gradientNoise2D(1.25, 2.5);
  const b = gradientNoise2D(1.25, 2.5);
  assert.equal(a, b);
  assert.ok(a >= -1 && a <= 1);

  // Smoothness check: tiny coordinate step changes noise gently
  const nearby = gradientNoise2D(1.255, 2.505);
  assert.ok(Math.abs(a - nearby) < 0.05);

  // Normalized fBm stays strictly bounded across octave counts 1..9
  for (const oct of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    const val = sampleFractalNoise2D(3.14, -1.72, oct, 2.5);
    assert.ok(val >= -1 && val <= 1, `octave ${oct} escaped [-1, 1]: ${val}`);
  }
});

test('returns zero displacement when Fractal Warp is disabled or magnitude is zero', () => {
  const off = computeFractalWarpDisplacement(700, 390, { ...baseParams, enabled: false }, baseCtx);
  assert.deepEqual(off, { dx: 0, dy: 0 });

  const zeroMag = computeFractalWarpDisplacement(700, 390, { ...baseParams, magnitude: 0 }, baseCtx);
  assert.deepEqual(zeroMag, { dx: 0, dy: 0 });
});

test('applies Position, Parallax flow, Magnitude, Detail, and Lacunarity faithfully', () => {
  const ref = computeFractalWarpDisplacement(720, 410, baseParams, baseCtx);
  const shiftedPos = computeFractalWarpDisplacement(
    720,
    410,
    { ...baseParams, posX: 60, posY: -40 },
    baseCtx
  );
  assert.ok(Math.hypot(shiftedPos.dx - ref.dx, shiftedPos.dy - ref.dy) > 0.5);

  // Parallax animates smoothly over time when non-zero
  const par0 = computeFractalWarpDisplacement(
    720,
    410,
    { ...baseParams, parallaxY: 40 },
    { ...baseCtx, currentTimeSec: 0 }
  );
  const par1 = computeFractalWarpDisplacement(
    720,
    410,
    { ...baseParams, parallaxY: 40 },
    { ...baseCtx, currentTimeSec: 1.5 }
  );
  assert.ok(Math.hypot(par1.dx - par0.dx, par1.dy - par0.dy) > 1.0);

  // Zero parallax keeps wave static over time
  const static0 = computeFractalWarpDisplacement(720, 410, baseParams, { ...baseCtx, currentTimeSec: 0 });
  const static2 = computeFractalWarpDisplacement(720, 410, baseParams, { ...baseCtx, currentTimeSec: 2.0 });
  assert.deepEqual(static0, static2);

  // Magnitude scales displacement linearly
  const dblMag = computeFractalWarpDisplacement(720, 410, { ...baseParams, magnitude: 60 }, baseCtx);
  assert.ok(Math.abs(dblMag.dx - ref.dx * 2) < 0.001);
  assert.ok(Math.abs(dblMag.dy - ref.dy * 2) < 0.001);

  // Detail & lacunarity genuinely modify the wave shape
  const highDetail = computeFractalWarpDisplacement(720, 410, { ...baseParams, detail: 260 }, baseCtx);
  const highLac = computeFractalWarpDisplacement(720, 410, { ...baseParams, lacunarity: 360 }, baseCtx);
  assert.ok(Math.hypot(highDetail.dx - ref.dx, highDetail.dy - ref.dy) > 0.5);
  assert.ok(Math.hypot(highLac.dx - ref.dx, highLac.dy - ref.dy) > 0.1);
});

test('distinguishes Screen Space locked to viewport vs Layer Space moving with the text', () => {
  const movedCtx: FractalWarpFieldContext = {
    ...baseCtx,
    layerCenterX: 740,
    layerCenterY: 420,
    layerScale: 1.08,
  };

  // Screen Space ON: same canvas pixel gets IDENTICAL displacement even when text moves/scales
  const ssA = computeFractalWarpDisplacement(700, 380, { ...baseParams, screenSpace: true }, baseCtx);
  const ssB = computeFractalWarpDisplacement(700, 380, { ...baseParams, screenSpace: true }, movedCtx);
  assert.deepEqual(ssA, ssB);

  // Screen Space OFF: same canvas pixel changes because the warp pattern travels with the text layer
  const lsA = computeFractalWarpDisplacement(700, 380, { ...baseParams, screenSpace: false }, baseCtx);
  const lsB = computeFractalWarpDisplacement(700, 380, { ...baseParams, screenSpace: false }, movedCtx);
  assert.ok(Math.hypot(lsA.dx - lsB.dx, lsA.dy - lsB.dy) > 0.5);
});

test('supports independent enable toggles and speeds for Position X/Y and Parallax X/Y', () => {
  const staticRef = computeFractalWarpDisplacement(
    720,
    410,
    {
      ...baseParams,
      posXEnabled: false,
      posYEnabled: false,
      parallaxXEnabled: false,
      parallaxYEnabled: false,
      posX: 80,
      posY: 80,
      posXSpeed: 150,
      posYSpeed: 150,
      parallaxX: 60,
      parallaxY: 60,
      parallaxXSpeed: 200,
      parallaxYSpeed: 200,
    },
    { ...baseCtx, currentTimeSec: 1.5 }
  );
  // All 4 disabled => exact match to neutral baseline regardless of values/speeds/time
  const neutral = computeFractalWarpDisplacement(720, 410, baseParams, baseCtx);
  assert.deepEqual(staticRef, neutral);

  // Position X speed animates over time even when posX offset is 0
  const px0 = computeFractalWarpDisplacement(
    720,
    410,
    { ...baseParams, posXEnabled: true, posX: 0, posXSpeed: 150 },
    { ...baseCtx, currentTimeSec: 0 }
  );
  const px1 = computeFractalWarpDisplacement(
    720,
    410,
    { ...baseParams, posXEnabled: true, posX: 0, posXSpeed: 150 },
    { ...baseCtx, currentTimeSec: 1.2 }
  );
  assert.ok(Math.hypot(px1.dx - px0.dx, px1.dy - px0.dy) > 0.5);

  // Position Y speed animates over time when enabled, and freezes at 0 speed
  const pyFreeze = computeFractalWarpDisplacement(
    720,
    410,
    { ...baseParams, posYEnabled: true, posY: 0, posYSpeed: 0 },
    { ...baseCtx, currentTimeSec: 1.2 }
  );
  assert.deepEqual(pyFreeze, neutral);

  // Parallax X/Y speed scales travel distance independently
  const slowPar = computeFractalWarpDisplacement(
    720,
    410,
    { ...baseParams, parallaxXEnabled: true, parallaxX: 30, parallaxXSpeed: 50 },
    { ...baseCtx, currentTimeSec: 1.0 }
  );
  const fastPar = computeFractalWarpDisplacement(
    720,
    410,
    { ...baseParams, parallaxXEnabled: true, parallaxX: 30, parallaxXSpeed: 250 },
    { ...baseCtx, currentTimeSec: 1.0 }
  );
  assert.ok(Math.hypot(fastPar.dx - slowPar.dx, fastPar.dy - slowPar.dy) > 0.5);

  const slowParY = computeFractalWarpDisplacement(
    720,
    410,
    { ...baseParams, parallaxYEnabled: true, parallaxY: 30, parallaxYSpeed: 50 },
    { ...baseCtx, currentTimeSec: 1.0 }
  );
  const fastParY = computeFractalWarpDisplacement(
    720,
    410,
    { ...baseParams, parallaxYEnabled: true, parallaxY: 30, parallaxYSpeed: 250 },
    { ...baseCtx, currentTimeSec: 1.0 }
  );
  assert.ok(Math.hypot(fastParY.dx - slowParY.dx, fastParY.dy - slowParY.dy) > 0.5);

  // Extreme settings (max magnitude, max detail, max lacunarity, max octaves, max speed) stay bounded & finite
  const extreme = computeFractalWarpDisplacement(
    720,
    410,
    {
      ...baseParams,
      posXEnabled: true,
      posYEnabled: true,
      parallaxXEnabled: true,
      parallaxYEnabled: true,
      posX: 200,
      posY: -200,
      posXSpeed: 300,
      posYSpeed: -300,
      parallaxX: 200,
      parallaxY: -200,
      parallaxXSpeed: 300,
      parallaxYSpeed: 300,
      magnitude: 100,
      detail: 400,
      lacunarity: 400,
      octaves: 9,
    },
    { ...baseCtx, width: 1920, height: 1080, currentTimeSec: 120 }
  );
  assert.ok(Number.isFinite(extreme.dx) && Number.isFinite(extreme.dy));
  assert.ok(Math.abs(extreme.dx) <= 1080 * 0.145 + 1);
  assert.ok(Math.abs(extreme.dy) <= 1080 * 0.145 + 1);
});
