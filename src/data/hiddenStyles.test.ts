import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMATION_STYLES } from './presets';
import { HIDDEN_STYLES, isHiddenStyle, libraryItems, pickerFamilies, ungroupedPresets } from './styleLibrary';
import { pickerCards } from './stylePickerCards';
import { knownStyleId } from '../utils/styleSettings';

const TYPO = ['typography-edit-v1', 'typography-edit-v2', 'typography-edit-v3', 'typography-edit-v4', 'typography-edit-v5'] as const;

test('the five typography edits are out of the pickers but still registered (saved projects open)', () => {
  for (const id of TYPO) {
    assert.ok(HIDDEN_STYLES.has(id) && isHiddenStyle(id), id);
    assert.ok(!libraryItems().some((i) => i.id === id), `${id} offered`);
    assert.ok(libraryItems({ includeHidden: true }).some((i) => i.id === id), `${id} not registered`);
    assert.ok(ANIMATION_STYLES.some((p) => p.id === id), `${id} preset gone`);
    assert.ok(knownStyleId(id), `${id} unknown`);
  }
  assert.ok(!pickerFamilies().some((f) => f.id === 'typoedit'), 'empty family still shown');
  assert.ok(!pickerFamilies().some((f) => f.styles.some((s) => isHiddenStyle(s.id))));
  // hidden is not "ungrouped" (it would come back in the Other group)
  assert.ok(!ungroupedPresets().some((p) => isHiddenStyle(p.id)));
  const cards = pickerCards(libraryItems(), ungroupedPresets());
  assert.ok(!JSON.stringify(cards).includes('typography-edit-v'));
  // every other style is still offered
  assert.equal(libraryItems().length, libraryItems({ includeHidden: true }).length - TYPO.length);
  assert.ok(libraryItems().some((i) => i.id === 'sir-erok-v2'));
});
