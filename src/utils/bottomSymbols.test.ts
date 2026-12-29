import test from 'node:test';
import assert from 'node:assert/strict';
import { SYMBOL_OPTIONS } from '../data/presets';
import { SHARED_SHAPE_SYMBOLS, LEGACY_BOTTOM_SYMBOLS, resolveBottomSymbolId, bottomSymbolFlipShape } from './canvasSymbols';
import { VIBEY_SYMBOL_IDS, vibeySymbol, vibeySymbolPathData } from './vibeySymbols';
import { BOTTOM_TO_INTRO_SYMBOL, introSymbolFor, lyricIntroDef, lyricIntroSettings } from './lyricIntro';

const CLASSIC = new Set(['star', 'sparkle', 'heart', 'diamond', 'music-note', 'flower', 'bolt', 'moon', 'vinyl', 'cross', 'crown', 'sun', 'butterfly', 'flame', 'infinity', 'none']);

test('bottom symbols (2026-12-29): the 13 broken ids are gone, 78 new smooth ones are offered', () => {
  const ids = SYMBOL_OPTIONS.map((s) => s.id);
  for (const gone of ['moonstar', 'star4', 'clover', 'cherry', 'cloud', 'snowflake', 'lips', 'eye', 'smiley', 'spiral', 'peace', 'comet', 'yinyang']) {
    assert.equal(ids.includes(gone as never), false, `${gone} is removed`);
  }
  assert.equal(new Set(ids).size, ids.length, 'ids unique');
  assert.equal(new Set(SYMBOL_OPTIONS.map((s) => s.label)).size, SYMBOL_OPTIONS.length, 'labels unique');
  assert.ok(ids.length - 1 >= 90, `only ${ids.length - 1} symbols`);
  assert.equal(ids[ids.length - 1], 'none');
  for (const id of ids) assert.ok(id.length > 0);
});

test('every offered symbol draws something: classic hand-drawn or a complete shared vector shape', () => {
  const shared = new Set<string>(SHARED_SHAPE_SYMBOLS);
  for (const { id } of SYMBOL_OPTIONS) {
    if (id === 'none' || CLASSIC.has(id)) continue;
    assert.ok(shared.has(id), `${id} is in SHARED_SHAPE_SYMBOLS`);
    assert.ok(VIBEY_SYMBOL_IDS.includes(id), `${id} has a vector drawing`);
    const d = vibeySymbolPathData(vibeySymbol(id));
    assert.ok(d.startsWith('M') && d.length > 30, `${id} path data`);
  }
  for (const id of SHARED_SHAPE_SYMBOLS) assert.ok(VIBEY_SYMBOL_IDS.includes(id), `${id} exists in vibeySymbols`);
});

test('old saved bottom-symbol ids map to the closest remaining symbol', () => {
  const offered = new Set<string>(SYMBOL_OPTIONS.map((s) => s.id));
  for (const [old, next] of Object.entries(LEGACY_BOTTOM_SYMBOLS)) {
    assert.equal(offered.has(old), false, `${old} is not offered any more`);
    assert.ok(offered.has(next), `${old} -> ${next} is offered`);
    assert.equal(resolveBottomSymbolId(old), next);
    assert.deepEqual(bottomSymbolFlipShape(old), bottomSymbolFlipShape(next));
    const intro = introSymbolFor(lyricIntroDef('pop-glow'), lyricIntroSettings({ v: 1, symbol: 'bottom' }), old);
    assert.ok(VIBEY_SYMBOL_IDS.includes(intro) || intro === 'sparkleRef', `${old} intro shape ${intro}`);
  }
  assert.equal(resolveBottomSymbolId(undefined), 'none');
  assert.equal(resolveBottomSymbolId('planet'), 'planet');
});

test('every bottom symbol has an intro shape of its own for lyric intros', () => {
  for (const { id } of SYMBOL_OPTIONS) {
    if (id === 'none') continue;
    const shape = BOTTOM_TO_INTRO_SYMBOL[id];
    assert.ok(shape, `${id} maps to an intro shape`);
    assert.ok(shape === 'sparkleRef' || VIBEY_SYMBOL_IDS.includes(shape), `${id} -> ${shape} exists`);
  }
});
