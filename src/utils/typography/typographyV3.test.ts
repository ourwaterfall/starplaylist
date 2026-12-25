import test from 'node:test';
import assert from 'node:assert/strict';
import { TYPOGRAPHY_V3, TYPOGRAPHY_V3_DEFAULTS, typographyV3Settings } from './typographyV3';

// Owned by the typography v3 builder: add this style's own tests here.

test('typography v3: settings normalise (defaults, ranges, unknown combo)', () => {
  assert.deepEqual(typographyV3Settings(undefined), TYPOGRAPHY_V3_DEFAULTS);
  const s = typographyV3Settings({ typographyV3: { intensity: 999, combo: 'nope', seed: 5 } });
  assert.equal(s.intensity, 200);
  assert.equal(s.combo, TYPOGRAPHY_V3_DEFAULTS.combo);
  assert.equal(s.seed, 5);
});

test('typography v3: module wiring', () => {
  assert.equal(TYPOGRAPHY_V3.id, 'typography-v3');
  assert.equal(TYPOGRAPHY_V3.field, 'typographyV3');
  assert.ok(TYPOGRAPHY_V3.combos.some((c) => c.id === TYPOGRAPHY_V3_DEFAULTS.combo));
  assert.ok(TYPOGRAPHY_V3.fontLoads.length > 0);
});
