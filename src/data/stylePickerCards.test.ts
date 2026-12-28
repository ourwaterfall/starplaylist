import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ANIMATION_STYLES } from './presets';
import { isHiddenStyle, libraryItems, ungroupedPresets } from './styleLibrary';
import { pickerCards } from './stylePickerCards';

test('style picker cards: every style is one card, families kept together in library order', () => {
  const cards = pickerCards(libraryItems(), ungroupedPresets());
  const ids = cards.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, 'one card per style');
  for (const p of ANIMATION_STYLES.filter((x) => !isHiddenStyle(x.id))) assert.ok(ids.includes((p.patch.animationStyle ?? p.id) as never) || ids.includes(p.id as never), `${p.id} has a card`);
  // a family's cards sit next to each other (the chips jump to its first card)
  const seen = new Set<string>();
  cards.forEach((c, i) => {
    if (i > 0 && cards[i - 1].groupId !== c.groupId) {
      assert.ok(!seen.has(c.groupId), `${c.groupId} split in two`);
    }
    seen.add(c.groupId);
  });
  for (const c of cards) {
    assert.ok(c.label && c.groupName, `${c.id} has a name and family`);
    assert.match(c.swatchBg, /^#|^rgb|^hsl|^[a-z]/i);
  }
});
