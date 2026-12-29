import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMATION_STYLES } from './presets';
import {
  HIDDEN_STYLES,
  STYLE_EXAMPLES,
  STYLE_FAMILIES,
  buildExampleLyrics,
  exampleForStyle,
  familyOf,
  libraryItems,
  matchesLibraryQuery,
  ungroupedPresets,
} from './styleLibrary';

test('every video style preset appears in exactly one library family', () => {
  for (const preset of ANIMATION_STYLES) {
    const homes = STYLE_FAMILIES.filter((f) => f.styles.some((s) => s.id === preset.id));
    assert.equal(homes.length, 1, `${preset.id} (${preset.label}) is in ${homes.length} families`);
    assert.equal(homes[0].styles.filter((s) => s.id === preset.id).length, 1, `${preset.id} listed twice in ${homes[0].id}`);
  }
  assert.deepEqual(ungroupedPresets(), []);
});

test('the library lists only real presets, each once', () => {
  const ids = STYLE_FAMILIES.flatMap((f) => f.styles.map((s) => s.id));
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.ok(ANIMATION_STYLES.some((p) => p.id === id), `${id} is not a preset`);
  assert.equal(libraryItems({ includeHidden: true }).length, ANIMATION_STYLES.length);
  assert.equal(libraryItems().length, ANIMATION_STYLES.length - HIDDEN_STYLES.size);
});

test('families have unique ids, a name, a tagline and example lyrics', () => {
  const fids = STYLE_FAMILIES.map((f) => f.id);
  assert.equal(new Set(fids).size, fids.length);
  for (const f of STYLE_FAMILIES) {
    assert.ok(f.name && f.tagline, f.id);
    assert.ok(f.styles.length > 0, f.id);
    assert.ok(STYLE_EXAMPLES[f.exampleId], `${f.id} example`);
    for (const s of f.styles) assert.ok(s.description.length > 10 && s.version, s.id);
  }
});

test('versions of one style stay together in version order', () => {
  assert.equal(familyOf('ilham-v1')?.id, 'ilham');
  assert.equal(familyOf('ilham-v1-glow')?.id, 'ilham');
  assert.equal(familyOf('ilham-v2')?.id, 'ilham');
  assert.deepEqual(familyOf('riri-v1')?.styles.map((s) => s.id), ['riri-v1', 'riri-v2', 'riri-v3', 'riri-v4']);
  assert.deepEqual(familyOf('kinetic-flip')?.styles.map((s) => s.id), ['editorial', 'kinetic-flip', 'primo-v1', 'boxed-narrow']);
});

test('example lyrics get ordered, non-overlapping word timings', () => {
  for (const ex of Object.values(STYLE_EXAMPLES)) {
    const { lyrics, durationSec } = buildExampleLyrics(ex);
    assert.equal(lyrics.length, ex.lines.length);
    let prev = 0;
    for (const line of lyrics) {
      assert.ok(line.words.length > 0);
      assert.equal(line.text, line.words.map((w) => w.text).join(' '));
      assert.ok(!line.text.includes('~'));
      for (const w of line.words) {
        assert.ok(w.start >= prev - 1e-9 && w.end > w.start, `${w.text} ${w.start}-${w.end}`);
        prev = w.end;
      }
    }
    assert.ok(durationSec > prev);
  }
});

test('full examples run about 15-20 s, card loops are short', () => {
  for (const item of libraryItems()) {
    const full = exampleForStyle(item.id, 'full');
    const card = exampleForStyle(item.id, 'card');
    assert.ok(full.durationSec >= 14 && full.durationSec <= 24, `${item.id} full ${full.durationSec}`);
    assert.ok(card.durationSec >= 3 && card.durationSec <= 9, `${item.id} card ${card.durationSec}`);
  }
});

test('library search matches names, families and look words', () => {
  const items = libraryItems();
  const find = (q: string) => items.filter((i) => matchesLibraryQuery(i, q)).map((i) => i.id);
  assert.ok(find('glow').includes('ilham-v1-glow'));
  assert.deepEqual(find('primo'), ['editorial', 'kinetic-flip', 'primo-v1', 'boxed-narrow']);
  assert.ok(find('').length === items.length);
  assert.deepEqual(find('zzzz-nothing'), []);
});
