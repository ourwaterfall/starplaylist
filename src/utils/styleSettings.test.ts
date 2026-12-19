import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricProject } from '../types/studio';
import { createDemoProject } from '../data/presets';
import {
  normalizeProjectStyles,
  patchActiveStyle,
  presetDefaults,
  resetActiveStyle,
  switchProjectStyle,
} from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';

const fresh = (): LyricProject => ({ ...createDemoProject(), style: presetDefaults('kinetic-flip'), styleSettings: {} });

test('each style keeps its own settings; edits never leak into another style', () => {
  let p = fresh();
  p = patchActiveStyle(p, { normalTextSize: 99, watermarkText: '@kinetic', activeColor: '#123456' });
  p = switchProjectStyle(p, 'ilham-v1');
  // ilham v1 starts from ITS defaults, not from kinetic's edits
  assert.equal(p.style.animationStyle, 'ilham-v1');
  assert.equal(p.style.normalTextSize, presetDefaults('ilham-v1').normalTextSize);
  assert.equal(p.style.watermarkText, '');
  assert.notEqual(p.style.activeColor, '#123456');
  p = patchActiveStyle(p, { normalTextSize: 40, backgroundPhotoIds: ['photo_a'] });
  p = switchProjectStyle(p, 'kinetic-flip');
  assert.equal(p.style.normalTextSize, 99);
  assert.equal(p.style.watermarkText, '@kinetic');
  assert.deepEqual(p.style.backgroundPhotoIds, []);
  p = switchProjectStyle(p, 'ilham-v1');
  assert.equal(p.style.normalTextSize, 40);
  assert.deepEqual(p.style.backgroundPhotoIds, ['photo_a']);
  // a third style untouched by both
  p = switchProjectStyle(p, 'boxed-narrow');
  assert.deepEqual(p.style, presetDefaults('boxed-narrow'));
});

test('saved settings are copies: mutating one style object does not alter the stored one', () => {
  let p = fresh();
  p = patchActiveStyle(p, { backgroundPhotoIds: ['x'] });
  p = switchProjectStyle(p, 'ilham-v1');
  p.styleSettings!['kinetic-flip']!.backgroundPhotoIds!.push('y');
  p = switchProjectStyle(p, 'kinetic-flip');
  assert.ok(Array.isArray(p.style.backgroundPhotoIds));
});

test('reset this style restores only the active style', () => {
  let p = fresh();
  p = patchActiveStyle(p, { normalTextSize: 77 });
  p = switchProjectStyle(p, 'ilham-v1');
  p = patchActiveStyle(p, { normalTextSize: 30, watermarkText: '@me' });
  p = resetActiveStyle(p);
  assert.deepEqual(p.style, presetDefaults('ilham-v1'));
  p = switchProjectStyle(p, 'kinetic-flip');
  assert.equal(p.style.normalTextSize, 77);
});

test('old saved projects load (backward compatible) and the old preset handle is blanked', () => {
  const old = { ...createDemoProject(), style: { animationStyle: 'ilham-v1', watermarkText: '@ilhmzhm', normalTextSize: 50 } } as unknown as LyricProject;
  delete (old as Partial<LyricProject>).styleSettings;
  const n = normalizeProjectStyles(old);
  assert.equal(n.style.animationStyle, 'ilham-v1');
  assert.equal(n.style.normalTextSize, 50);
  assert.equal(n.style.watermarkText, '');
  assert.deepEqual(n.styleSettings, {});
  // once a project uses per-style settings, a typed handle is kept as-is
  const typed = normalizeProjectStyles({ ...n, style: { ...n.style, watermarkText: '@ilhmzhm' } });
  assert.equal(typed.style.watermarkText, '@ilhmzhm');
});

test('cloud round trip keeps per-style settings inside the style map', () => {
  let p = fresh();
  p = patchActiveStyle(p, { normalTextSize: 61 });
  p = switchProjectStyle(p, 'ilham-v1');
  p = patchActiveStyle(p, { watermarkText: '@me', backgroundPhotoIds: ['photo_1'] });
  const cloud = sanitizeProjectForCloud(p, 'uid1');
  assert.ok(Object.keys(cloud.style).length <= 80, 'Firestore rules cap the style map at 80 keys');
  const back = normalizeProjectStyles({ ...cloud, styleSettings: undefined } as unknown as LyricProject);
  assert.equal(back.style.watermarkText, '@me');
  assert.deepEqual(back.style.backgroundPhotoIds, ['photo_1']);
  assert.equal(back.styleSettings['kinetic-flip']?.normalTextSize, 61);
  assert.equal((back.style as unknown as Record<string, unknown>).styleSettings, undefined);
});

test('ilham v1 defaults to 4:3 and regular (not condensed) Arial; ratios travel with each style', () => {
  const d = presetDefaults('ilham-v1');
  assert.equal(d.aspectRatio, '4:3');
  assert.equal(d.fontFamily, 'Arial');
  assert.equal(d.textWidthPct, 100);
  let p = fresh();
  p.aspectRatio = '9:16';
  p = switchProjectStyle(p, 'ilham-v1');
  assert.equal(p.aspectRatio, '4:3', 'switching to ilham v1 opens it in 4:3');
  p = { ...p, aspectRatio: '1:1', style: { ...p.style, aspectRatio: '1:1' } };
  p = switchProjectStyle(p, 'kinetic-flip');
  assert.equal(p.aspectRatio, '9:16', 'kinetic gets its own ratio back');
  p = switchProjectStyle(p, 'ilham-v1');
  assert.equal(p.aspectRatio, '1:1', 'ilham keeps the ratio the user picked for it');
  p = resetActiveStyle(p);
  assert.equal(p.aspectRatio, '4:3');
  // a style that never had a ratio keeps the project's current one
  p = switchProjectStyle(p, 'boxed-narrow');
  assert.equal(p.aspectRatio, '4:3');
});

test('old ilham v1 settings move off the condensed defaults, user choices stay', () => {
  const old = normalizeProjectStyles({
    style: { ...presetDefaults('ilham-v1'), fontFamily: 'Arial Narrow', normalTextSize: 66, lineSpacing: 1.25, textWidthPct: undefined },
    styleSettings: {},
  } as unknown as LyricProject);
  // presetDefaults includes textWidthPct, so simulate a stored object without the key
  const raw = { ...presetDefaults('ilham-v1') } as Record<string, unknown>;
  delete raw.textWidthPct;
  raw.fontFamily = 'Arial Narrow';
  raw.normalTextSize = 66;
  raw.lineSpacing = 1.25;
  const migrated = normalizeProjectStyles({ style: raw, styleSettings: {} } as unknown as LyricProject);
  assert.equal(migrated.style.fontFamily, 'Arial');
  assert.equal(migrated.style.normalTextSize, 70);
  assert.equal(migrated.style.lineSpacing, 1.16);
  const custom = { ...raw, normalTextSize: 80, customFontFamily: 'MyFont' };
  const kept = normalizeProjectStyles({ style: custom, styleSettings: {} } as unknown as LyricProject);
  assert.equal(kept.style.fontFamily, 'Arial Narrow', 'an uploaded font keeps its base choice');
  assert.equal(kept.style.normalTextSize, 80);
  assert.ok(old.style);
});
