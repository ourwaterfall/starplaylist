import test from 'node:test';
import assert from 'node:assert/strict';
import { COLOR_COMBINATIONS, REMOVED_COLOR_COMBINATIONS, resolveColorCombination } from '../data/presets';
import { COMBO_DUPLICATE_THRESHOLD, comboDistance, dedupeColorCombos, hexDeltaE } from './colorDedupe';

test('colour combos: no two combos look the same (CIEDE2000 under the threshold)', () => {
  for (let i = 0; i < COLOR_COMBINATIONS.length; i++) {
    for (let j = i + 1; j < COLOR_COMBINATIONS.length; j++) {
      const a = COLOR_COMBINATIONS[i];
      const b = COLOR_COMBINATIONS[j];
      const d = comboDistance(a, b);
      assert.ok(d >= COMBO_DUPLICATE_THRESHOLD, `${a.id} and ${b.id} look the same (ΔE ${d.toFixed(1)})`);
    }
  }
  assert.equal(dedupeColorCombos(COLOR_COMBINATIONS).removed.length, 0);
});

test('colour combos: ids are unique and every category still has combos', () => {
  const ids = COLOR_COMBINATIONS.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const cat of ['Editorial', 'Cinema', 'Pop & Y2K', 'Pastel', 'Earth', 'Mono']) {
    assert.ok(COLOR_COMBINATIONS.some((c) => c.category === cat), `${cat} is empty`);
  }
});

test('colour combos: a removed id falls back to the nearest remaining combo, never crashes', () => {
  assert.ok(REMOVED_COLOR_COMBINATIONS.length > 0);
  for (const gone of REMOVED_COLOR_COMBINATIONS) {
    assert.equal(COLOR_COMBINATIONS.some((c) => c.id === gone.id), false, `${gone.id} still listed`);
    const r = resolveColorCombination(gone.id);
    assert.ok(r, `${gone.id} resolves`);
    assert.ok(comboDistance(r!, gone) < COMBO_DUPLICATE_THRESHOLD * 1.6, `${gone.id} -> ${r!.id} is close`);
  }
  assert.equal(resolveColorCombination('oxblood-cream')?.id, 'oxblood-cream');
  assert.equal(resolveColorCombination('no-such-combo'), null);
  assert.equal(resolveColorCombination(undefined), null);
});

test('deltaE2000: identical colours are 0, black vs white is large', () => {
  assert.equal(hexDeltaE('#330704', '#330704'), 0);
  assert.ok(hexDeltaE('#000000', '#FFFFFF') > 90);
  assert.equal(hexDeltaE('nope', '#FFFFFF'), Infinity);
});

test('dedupe keeps the first of look-alikes', () => {
  const r = dedupeColorCombos([
    { id: 'a', bg: '#330704', fg: '#F8DB9B' },
    { id: 'b', bg: '#340805', fg: '#F7DA9A' },
    { id: 'c', bg: '#0E1C36', fg: '#F7EFE0' },
  ]);
  assert.deepEqual(r.kept.map((x) => x.id), ['a', 'c']);
  assert.equal(r.removed[0].duplicateOf.id, 'a');
});
