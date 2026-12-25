import test from 'node:test';
import assert from 'node:assert/strict';
import { TYPOGRAPHY_V1, TYPOGRAPHY_V1_DEFAULTS, typographyV1Settings } from './typographyV1';

// Owned by the typography v1 builder: add this style's own tests here.

test('typography v1: settings normalise (defaults, ranges, unknown combo)', () => {
  assert.deepEqual(typographyV1Settings(undefined), TYPOGRAPHY_V1_DEFAULTS);
  const s = typographyV1Settings({ typographyV1: { intensity: 999, combo: 'nope', seed: 5 } });
  assert.equal(s.intensity, 200);
  assert.equal(s.combo, TYPOGRAPHY_V1_DEFAULTS.combo);
  assert.equal(s.seed, 5);
});

test('typography v1: module wiring', () => {
  assert.equal(TYPOGRAPHY_V1.id, 'typography-v1');
  assert.equal(TYPOGRAPHY_V1.field, 'typographyV1');
  assert.ok(TYPOGRAPHY_V1.combos.some((c) => c.id === TYPOGRAPHY_V1_DEFAULTS.combo));
  assert.ok(TYPOGRAPHY_V1.fontLoads.length > 0);
});
