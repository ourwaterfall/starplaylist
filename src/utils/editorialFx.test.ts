import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCapFirst,
  capitalizeWord,
  editorialFontLoads,
  editorialFxSettings,
  editorialLineFont,
  EDITORIAL_FX_DEFAULTS,
  fadeInAlpha,
  glintProgress,
  lineFadeOut,
  RIRI4_FX_DEFAULTS,
  symbolTurnScaleX,
  wordInAt,
} from './editorialFx';
import { presetDefaults } from './styleSettings';
import { COLOR_COMBINATIONS, SYMBOL_OPTIONS } from '../data/presets';
import { hasLyricIntro, LYRIC_INTROS } from './lyricIntro';

test('editorialFx: Primo v1 fades words in, riri v4 fills an outline in (per-style defaults, bad values fall back)', () => {
  assert.deepEqual(editorialFxSettings(undefined, 'editorial'), EDITORIAL_FX_DEFAULTS);
  assert.deepEqual(editorialFxSettings({ v: 1 }, 'riri-v4'), RIRI4_FX_DEFAULTS);
  assert.equal(EDITORIAL_FX_DEFAULTS.fadeIn, true);
  assert.equal(RIRI4_FX_DEFAULTS.fill, true);
  const s = editorialFxSettings({ fadeInSec: 99, sweep: 'nope', capFirst: 'every', fontA: 7 }, 'editorial');
  assert.equal(s.fadeInSec, 1.5);
  assert.equal(s.sweep, EDITORIAL_FX_DEFAULTS.sweep);
  assert.equal(s.capFirst, 'every');
  assert.equal(s.fontA, '');
});

test('fade / fill timing: nothing before the word, eased in over the set time, line fades out at its end', () => {
  const fx = { fadeIn: true, fadeInSec: 0.27, fadeFrom: 25 };
  assert.equal(fadeInAlpha(fx, 0.99, 1), 0);
  assert.equal(fadeInAlpha(fx, 1, 1), 0.25);
  assert.equal(fadeInAlpha(fx, 1.3, 1), 1);
  assert.equal(fadeInAlpha({ ...fx, fadeIn: false }, 1, 1), 1);
  assert.equal(wordInAt(0.5, 1, 0.27), 0);
  assert.ok(wordInAt(1.1, 1, 0.27) > 0 && wordInAt(1.1, 1, 0.27) < 1);
  assert.equal(wordInAt(1.3, 1, 0.27), 1);
  assert.equal(lineFadeOut(0.25, 1, 3, 2), 1);
  assert.equal(lineFadeOut(0.25, 3, 3, 2), 0);
  assert.equal(lineFadeOut(0, 3, 3, 2), 1);
  assert.equal(glintProgress(0.9, 1, 0.5), null);
  assert.equal(glintProgress(1, 1, 0.5), 0);
  assert.equal(glintProgress(1.5, 1, 0.5), 1);
});

test('capital first word, font switch on every invert, 3D symbol turn never vanishes', () => {
  assert.deepEqual(applyCapFirst(['when', 'you', 'looked'], 'line'), ['When', 'you', 'looked']);
  assert.deepEqual(applyCapFirst(['"what\'s', 'up?"'], 'every'), ['"What\'s', 'Up?"']);
  assert.deepEqual(applyCapFirst(['a', 'b'], 'off'), ['a', 'b']);
  assert.equal(capitalizeWord('(asi)'), '(Asi)');
  const fx = { fontA: 'Berkshire Swash', fontB: 'Mickten', fontSwitch: true };
  assert.equal(editorialLineFont(fx, false), 'Berkshire Swash');
  assert.equal(editorialLineFont(fx, true), 'Mickten');
  assert.equal(editorialLineFont({ ...fx, fontSwitch: false }, true), 'Berkshire Swash');
  for (let a = 0; a < 7; a += 0.05) assert.ok(Math.abs(symbolTurnScaleX(a)) >= 0.12);
  assert.deepEqual(editorialFontLoads({ animationStyle: 'riri-v4', fontFamily: 'Berkshire Swash' }), ['400 48px "Berkshire Swash"', '400 48px "Mickten"']);
  assert.deepEqual(editorialFontLoads({ animationStyle: 'editorial', fontFamily: 'Fraunces' }), ['700 48px "VibeyV1 Fade"']);
});

test('riri v4 preset: its own style with the intro, 4:3, line invert, the planet; 30 Riri colour combos; 20+ symbols; 12+ intros', () => {
  const d = presetDefaults('riri-v4');
  assert.equal(d.animationStyle, 'riri-v4');
  assert.equal(d.aspectRatio, '4:3');
  assert.equal(d.invertMode, 'line');
  assert.equal(d.bottomSymbol, 'planet');
  assert.equal(d.fontFamily, 'Berkshire Swash');
  assert.ok(hasLyricIntro('riri-v4'));
  assert.ok(COLOR_COMBINATIONS.filter((c) => c.category === 'Riri').length >= 30);
  assert.ok(SYMBOL_OPTIONS.filter((s) => s.id !== 'none').length >= 20);
  assert.ok(LYRIC_INTROS.length >= 12);
});
