import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FRACTAL_RIDGES_DEFAULTS,
  RIDGE_WIDTH_MAX,
  RIDGE_WIDTH_MIN,
  contrastRatio,
  contrastRidgeColor,
  normalizeFractalRidges,
  ridgeCoords,
  ridgeProfile,
  ridgeSharpness,
  ridgeWidthOf,
  ridgedValue,
  ridgesContrast,
  ridgesCut,
  ridgesEvolution,
} from './fractalRidges.ts';
import { ILHAM_RIDGES, ILHAM_V2_RIDGES, ilhamFxSettings, isOldV1RidgeDefaults, ridgeDefaultsFor, RIRI_V2_RIDGES } from './ilhamFx.ts';
import { ANIMATION_STYLES } from '../data/presets.ts';
import { presetDefaults } from './styleSettings.ts';

/** Ridge field values on a grid of a 720p frame at time t. */
function field(s: typeof ILHAM_RIDGES, t: number, pix = 0) {
  const out: number[] = [];
  const z = ridgesEvolution(s, t);
  const sharp = ridgeSharpness(s.intensity);
  for (let y = 200; y < 520; y += 4) {
    for (let x = 300; x < 980; x += 4) {
      const [nx, ny] = ridgeCoords(x, y, 720, s, t);
      out.push(ridgesContrast(ridgedValue(nx, ny, z, s.octaves, sharp, s.width, pix), ridgesCut(s)));
    }
  }
  return out;
}
const mean = (a: number[]) => a.reduce((p, v) => p + v, 0) / a.length;

test('line width: default 1 is exactly the classic ridge, clamped 0.25..4, missing = 1', () => {
  assert.equal(FRACTAL_RIDGES_DEFAULTS.width, 1);
  assert.equal(ILHAM_RIDGES.width, 1);
  for (const n of [-1, -0.6, -0.03, 0, 0.2, 0.77, 1]) {
    for (const sharp of [1.33, 2, 16.7]) {
      assert.equal(ridgeProfile(n, sharp, 1, 0.5), Math.pow(1 - Math.abs(n), sharp), 'width 1 ignores anti-aliasing too');
    }
  }
  // the classic call (no width) and width 1 give identical fields
  const s = ILHAM_RIDGES;
  const z = ridgesEvolution(s, 1.3);
  assert.equal(ridgedValue(0.4, 1.7, z, 2, 16.7), ridgedValue(0.4, 1.7, z, 2, 16.7, 1, 0.02));
  assert.equal(normalizeFractalRidges({ width: 99 }).width, RIDGE_WIDTH_MAX);
  assert.equal(normalizeFractalRidges({ width: 0 }).width, RIDGE_WIDTH_MIN);
  assert.equal(normalizeFractalRidges({}).width, 1);
  assert.equal(ridgeWidthOf({}), 1);
  assert.equal(ridgeWidthOf({ width: 2.5 }), 2.5);
});

test('line width: wider lines cover more of the letters, thinner less; monotonic', () => {
  const s = ILHAM_RIDGES;
  const cover = (w: number) => {
    const f = field({ ...s, width: w }, 2);
    return f.filter((v) => v > 0.25).length / f.length;
  };
  const ws = [0.25, 0.5, 1, 2, 3, 4];
  const cs = ws.map(cover);
  for (let i = 1; i < cs.length; i++) assert.ok(cs[i] >= cs[i - 1], `coverage grows with width ${ws[i]}: ${cs.join(', ')}`);
  assert.ok(cs[3] > cs[2] * 1.5, 'width 2 clearly wider than 1');
  assert.ok(cs[5] < 0.9, 'width 4 still leaves gaps between lines');
});

test('line width: thin lines are anti-aliased (never sub-pixel spikes) and keep light proportional to width', () => {
  // profile across a crest: at width 0.25 with a coarse pixel footprint the peak is dimmed, not a 1-sample spike
  const sharp = ridgeSharpness(ILHAM_RIDGES.intensity);
  const fw = 0.05;
  const thin = ridgeProfile(0, sharp, 0.25, fw);
  assert.ok(thin < 1 && thin > 0, 'thin line dims instead of aliasing');
  // its footprint is at least ~a pixel wide: still lit one pixel-step from the crest
  assert.ok(ridgeProfile(fw, sharp, 0.25, fw) > 0.05);
  // light integral ~ proportional to the width
  const integ = (w: number) => {
    let a = 0;
    for (let n = -1; n <= 1; n += 0.0005) a += ridgeProfile(n, sharp, w, fw) * 0.0005;
    return a;
  };
  const r = integ(0.25) / integ(1);
  assert.ok(r > 0.15 && r < 0.4, `light at 0.25x ≈ a quarter of 1x (got ${r.toFixed(3)})`);
  // continuous in time: no flashing at any width
  for (const w of [0.25, 1, 4]) {
    const a = field({ ...ILHAM_RIDGES, width: w }, 1, 0.01);
    const b = field({ ...ILHAM_RIDGES, width: w }, 1 + 1 / 30, 0.01);
    assert.ok(Math.abs(mean(a) - mean(b)) < 0.03, `width ${w} steady frame to frame`);
  }
});

test('auto-contrast lines stay visible on white, light, saturated and dark letters', () => {
  const cols: Record<string, [number, number, number]> = {
    white: [1, 1, 1],
    black: [0, 0, 0],
    blue: [0x2f / 255, 0x7b / 255, 1],
    red: [1, 0x2b / 255, 0x2b / 255],
    yellow: [1, 0xd0 / 255, 0],
    grey: [0.5, 0.5, 0.5],
    navy: [0.05, 0.1, 0.3],
    green: [0x2f / 255, 0xe0 / 255, 0x8a / 255],
    purple: [0xa6 / 255, 0x4d / 255, 1],
  };
  for (const [name, c] of Object.entries(cols)) {
    const lc = contrastRidgeColor(c);
    const r = contrastRatio(c, lc);
    assert.ok(r >= 3, `${name}: line contrast ${r.toFixed(2)} >= 3`);
  }
  // the old difference blend failed on mid tones (grey letter, white crest → grey line)
  const grey: [number, number, number] = [0.5, 0.5, 0.5];
  assert.ok(contrastRatio(grey, [0.5, 0.5, 0.5]) < 1.1);
});

test('ilham v1, ilham v1 glow and ilham v2 share exactly the same ridges (defaults, migration, reset)', () => {
  assert.equal(ILHAM_V2_RIDGES, ILHAM_RIDGES);
  for (const id of ['ilham-v1', 'ilham-v1-glow', 'ilham-v2'] as const) {
    assert.deepEqual(ilhamFxSettings({ animationStyle: id, ilhamFx: undefined }).fractal, ILHAM_RIDGES, `${id} default ridges`);
    assert.deepEqual(ridgeDefaultsFor(id), ILHAM_RIDGES, `${id} reset target`);
    // the style's preset (what "Reset this style" restores) resolves to the same ridges
    const p = presetDefaults(id);
    assert.deepEqual(ilhamFxSettings(p).fractal, ILHAM_RIDGES, `${id} preset ridges`);
  }
  assert.equal(ILHAM_RIDGES.enabled, true);
  assert.equal(ILHAM_RIDGES.blend, 'contrast');
  assert.deepEqual(ridgeDefaultsFor('riri-v2'), RIRI_V2_RIDGES, 'riri v2 keeps its own');
  // untouched old saves move to the shared ridges (keeping on/off and width)
  const oldV1 = { ...FRACTAL_RIDGES_DEFAULTS, enabled: false };
  delete (oldV1 as Partial<typeof oldV1>).width;
  assert.ok(isOldV1RidgeDefaults(oldV1, 'ilham-v1-glow'));
  const m = ilhamFxSettings({ animationStyle: 'ilham-v1-glow', ilhamFx: { fractal: oldV1 } as never }).fractal;
  assert.deepEqual(m, { ...ILHAM_RIDGES, enabled: false });
  const oldV2 = { ...ILHAM_RIDGES, blend: 'difference' as const, scale: 1.2, octaves: 2, width: 2 };
  const m2 = ilhamFxSettings({ animationStyle: 'ilham-v2', ilhamFx: { hud: 60, fractal: oldV2 } as never }).fractal;
  assert.deepEqual(m2, { ...ILHAM_RIDGES, width: 2 });
  // a user's own tuning is kept, per style
  const mine = { ...ILHAM_RIDGES, width: 3, angle: 10 };
  assert.deepEqual(ilhamFxSettings({ animationStyle: 'ilham-v1', ilhamFx: { fractal: mine } as never }).fractal, mine);
  assert.ok(!isOldV1RidgeDefaults(mine, 'ilham-v1'));
  assert.ok(!isOldV1RidgeDefaults(FRACTAL_RIDGES_DEFAULTS, 'riri-v2'));
  // turning ridges off on v2 sticks
  assert.equal(ilhamFxSettings({ animationStyle: 'ilham-v2', ilhamFx: { hud: 60, fractal: { ...ILHAM_RIDGES, enabled: false } } as never }).fractal.enabled, false);
});

test('ridge settings stay nested: no style exceeds the Firestore 80-field cap', () => {
  for (const p of ANIMATION_STYLES) {
    const keys = Object.keys(presetDefaults(p.id)).length;
    assert.ok(keys <= 80, `${p.id} has ${keys}`);
  }
});
