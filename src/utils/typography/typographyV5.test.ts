import test from 'node:test';
import assert from 'node:assert/strict';
import { TYPOGRAPHY_V5, TYPOGRAPHY_V5_DEFAULTS, typographyV5Settings } from './typographyV5';

// Owned by the typography v5 builder: add this style's own tests here.

test('typography v5: settings normalise (defaults, ranges, unknown combo)', () => {
  assert.deepEqual(typographyV5Settings(undefined), TYPOGRAPHY_V5_DEFAULTS);
  const s = typographyV5Settings({ typographyV5: { intensity: 999, combo: 'nope', seed: 5 } });
  assert.equal(s.intensity, 200);
  assert.equal(s.combo, TYPOGRAPHY_V5_DEFAULTS.combo);
  assert.equal(s.seed, 5);
});

test('typography v5: module wiring', () => {
  assert.equal(TYPOGRAPHY_V5.id, 'typography-v5');
  assert.equal(TYPOGRAPHY_V5.field, 'typographyV5');
  assert.ok(TYPOGRAPHY_V5.combos.some((c) => c.id === TYPOGRAPHY_V5_DEFAULTS.combo));
  assert.ok(TYPOGRAPHY_V5.fontLoads.length > 0);
});
