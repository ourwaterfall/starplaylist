import test from 'node:test';
import assert from 'node:assert/strict';
import { TYPOGRAPHY_V2, TYPOGRAPHY_V2_DEFAULTS, typographyV2Settings } from './typographyV2';

// Owned by the typography v2 builder: add this style's own tests here.

test('typography v2: settings normalise (defaults, ranges, unknown combo)', () => {
  assert.deepEqual(typographyV2Settings(undefined), TYPOGRAPHY_V2_DEFAULTS);
  const s = typographyV2Settings({ typographyV2: { intensity: 999, combo: 'nope', seed: 5 } });
  assert.equal(s.intensity, 200);
  assert.equal(s.combo, TYPOGRAPHY_V2_DEFAULTS.combo);
  assert.equal(s.seed, 5);
});

test('typography v2: module wiring', () => {
  assert.equal(TYPOGRAPHY_V2.id, 'typography-v2');
  assert.equal(TYPOGRAPHY_V2.field, 'typographyV2');
  assert.ok(TYPOGRAPHY_V2.combos.some((c) => c.id === TYPOGRAPHY_V2_DEFAULTS.combo));
  assert.ok(TYPOGRAPHY_V2.fontLoads.length > 0);
});
