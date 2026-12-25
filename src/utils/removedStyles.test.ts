import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProjectStyles, isRemovedStyleId, presetDefaults, switchProjectStyle } from './styleSettings';
import { ANIMATION_STYLES, DEFAULT_STYLE_CONFIG } from '../data/presets';
import { STYLE_FAMILIES, libraryItems } from '../data/styleLibrary';

const REMOVED = ['dhanlyrics-v1', 'vibeylyrics-v1', 'rainlyrics-v1'];

test('dhan lyrics and vibey lyrics are gone from the presets and the library', () => {
  for (const id of REMOVED) {
    assert.ok(isRemovedStyleId(id), id);
    assert.ok(!ANIMATION_STYLES.some((p) => p.id === id), id);
    assert.ok(!libraryItems().some((i) => i.id === (id as never)), id);
  }
  assert.ok(!STYLE_FAMILIES.some((f) => /dhan|vibeylyrics|vibey lyrics/i.test(f.id + f.name)));
  // the new vibey v1 (fresh id + its own settings field) never collides with the removed one
  assert.ok(!isRemovedStyleId('vibey-v1'));
  assert.ok(ANIMATION_STYLES.some((p) => p.id === 'vibey-v1'));
});

test('a saved project on dhan lyrics opens on the default style without its old look', () => {
  const saved = {
    id: 'p1',
    aspectRatio: '16:9',
    style: {
      animationStyle: 'dhanlyrics-v1',
      fontFamily: 'Dhan Sans',
      solidColor: '#640000',
      activeColor: '#140000',
      backdropMode: 'solid',
      watermarkText: '@me',
      backgroundPhotoIds: ['photo_1'],
      dhan: { v: 2, palette: 'wine' },
      styleSettings: { 'vibeylyrics-v1': { animationStyle: 'vibeylyrics-v1', vibey: { v: 1 } }, 'kenn-v1': { animationStyle: 'kenn-v1', kenn: { v: 1 } } },
    },
  };
  const p = normalizeProjectStyles(JSON.parse(JSON.stringify(saved)));
  const def = presetDefaults(DEFAULT_STYLE_CONFIG.animationStyle);
  assert.equal(p.style.animationStyle, DEFAULT_STYLE_CONFIG.animationStyle);
  assert.equal(p.style.fontFamily, def.fontFamily);
  assert.equal(p.style.solidColor, def.solidColor);
  assert.deepEqual(p.style.backgroundPhotoIds, ['photo_1']);
  assert.equal(p.style.watermarkText, '@me');
  assert.ok(!('dhan' in p.style));
  // the removed style's saved settings are dropped, other styles keep theirs
  assert.ok(!('vibeylyrics-v1' in p.styleSettings));
  assert.ok('kenn-v1' in p.styleSettings);
  // and the project can switch styles normally afterwards
  const switched = switchProjectStyle(p, 'kenn-v1');
  assert.equal(switched.style.animationStyle, 'kenn-v1');
});

test('a vibey project with nothing of the user\'s keeps a blank watermark', () => {
  const p = normalizeProjectStyles({ style: { animationStyle: 'vibeylyrics-v1', watermarkText: '', vibey: { v: 1 } }, styleSettings: {} });
  assert.equal(p.style.animationStyle, DEFAULT_STYLE_CONFIG.animationStyle);
  assert.equal(p.style.watermarkText, '');
  assert.ok(!('vibey' in p.style));
});

test('typography edit v1-v5 are removed: saved projects open on the default style', () => {
  for (const n of [1, 2, 3, 4, 5]) {
    const id = `typography-edit-v${n}`;
    assert.ok(isRemovedStyleId(id), id);
    assert.ok(!ANIMATION_STYLES.some((p) => p.id === id), id);
    assert.ok(!libraryItems().some((i) => i.id === (id as never)), id);
    const p = normalizeProjectStyles({
      style: { animationStyle: id, watermarkText: '@me', [`typographyEditV${n}`]: { v: 1, palette: 'x' } },
      styleSettings: { [id]: { animationStyle: id }, 'kenn-v1': { animationStyle: 'kenn-v1', kenn: { v: 1 } } },
    } as unknown as Parameters<typeof normalizeProjectStyles>[0]);
    assert.equal(p.style.animationStyle, DEFAULT_STYLE_CONFIG.animationStyle);
    assert.equal(p.style.watermarkText, '@me');
    assert.ok(!(`typographyEditV${n}` in p.style));
    assert.ok(!(id in p.styleSettings));
    assert.ok('kenn-v1' in p.styleSettings);
  }
  assert.ok(!STYLE_FAMILIES.some((f) => /typography ?edit/i.test(f.id + f.name)));
});
