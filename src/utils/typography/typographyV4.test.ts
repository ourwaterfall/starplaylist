import test from 'node:test';
import assert from 'node:assert/strict';
import { TYPOGRAPHY_V4, TYPOGRAPHY_V4_DEFAULTS, typographyV4Settings } from './typographyV4';

// Owned by the typography v4 builder: add this style's own tests here.

test('typography v4: settings normalise (defaults, ranges, unknown combo)', () => {
  assert.deepEqual(typographyV4Settings(undefined), TYPOGRAPHY_V4_DEFAULTS);
  const s = typographyV4Settings({ typographyV4: { intensity: 999, combo: 'nope', seed: 5 } });
  assert.equal(s.intensity, 200);
  assert.equal(s.combo, TYPOGRAPHY_V4_DEFAULTS.combo);
  assert.equal(s.seed, 5);
});

test('typography v4: module wiring', () => {
  assert.equal(TYPOGRAPHY_V4.id, 'typography-v4');
  assert.equal(TYPOGRAPHY_V4.field, 'typographyV4');
  assert.ok(TYPOGRAPHY_V4.combos.some((c) => c.id === TYPOGRAPHY_V4_DEFAULTS.combo));
  assert.ok(TYPOGRAPHY_V4.fontLoads.length > 0);
});
