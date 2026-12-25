/**
 * ilham v4 was removed (2026-12-24): projects saved on it open on ilham v5 without crashing, keep the
 * user's own content, and draw.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { LyricProject, LyricStyleConfig } from '../types/studio';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { STYLE_FAMILIES } from '../data/styleLibrary';
import { knownStyleId, normalizeProjectStyles, presetDefaults, resolveStyleId, successorStyleId, switchProjectStyle } from './styleSettings';
import { ilhamV5Settings } from './ilhamV5Style';
import { STYLE_EFFECTS } from './styleEffects';

// what an ilham v4 project looked like in storage (v4 preset patch + its nested settings)
const v4Style = (extra: Record<string, unknown> = {}) => ({
  animationStyle: 'ilham-v4',
  fontFamily: 'Mickten',
  textAlign: 'left',
  aspectRatio: '16:9',
  solidColor: '#060608',
  accentColor: '#C21BFF',
  watermarkText: '@mine',
  backgroundPhotoIds: ['photo_1'],
  blurProfanity: false,
  ilhamV4: { v: 1, glow: 72, flower: true, wave: { enabled: true, magnitude: 20 } },
  ...extra,
});

test('ilham v4 is gone from the style list, the library and the effects', () => {
  assert.ok(!ANIMATION_STYLES.some((p) => (p.id as string) === 'ilham-v4'));
  assert.ok(!STYLE_FAMILIES.some((f) => f.styles.some((s) => (s.id as string) === 'ilham-v4')));
  assert.ok(!('ilham-v4' in STYLE_EFFECTS));
  assert.equal(knownStyleId('ilham-v4'), false);
  assert.equal(successorStyleId('ilham-v4'), 'ilham-v5');
  assert.equal(resolveStyleId('ilham-v4'), 'ilham-v5');
  assert.equal(resolveStyleId('ilham-v5'), 'ilham-v5');
  assert.equal(resolveStyleId('nope'), null);
  assert.equal(successorStyleId('toString'), null, 'no prototype keys');
});

test('a project saved on ilham v4 opens on ilham v5 with v5 defaults, keeping photos, handle, ratio and censor switch', () => {
  const raw = { ...createDemoProject(), style: v4Style(), styleSettings: {} } as unknown as LyricProject;
  const p = normalizeProjectStyles(raw);
  assert.equal(p.style.animationStyle, 'ilham-v5');
  assert.ok(!('ilhamV4' in p.style), 'the v4 settings are dropped');
  assert.equal(p.style.fontFamily, presetDefaults('ilham-v5').fontFamily, 'v5 look, not v4 Mickten');
  assert.equal(p.style.textAlign, 'center');
  assert.deepEqual(p.style.backgroundPhotoIds, ['photo_1']);
  assert.equal(p.style.watermarkText, '@mine');
  assert.equal(p.style.aspectRatio, '16:9', 'the frame the user had');
  assert.equal(p.style.blurProfanity, false);
  assert.deepEqual(ilhamV5Settings(p.style), ilhamV5Settings(presetDefaults('ilham-v5')));
});

test('legacy shape (no per-style map) and the cloud shape (style.styleSettings) both migrate', () => {
  const legacy = normalizeProjectStyles({ ...createDemoProject(), styleSettings: undefined, style: v4Style() } as unknown as LyricProject & { styleSettings?: unknown });
  assert.equal(legacy.style.animationStyle, 'ilham-v5');
  const { styleSettings: _drop, ...demo } = createDemoProject() as LyricProject;
  void _drop;
  const cloud = normalizeProjectStyles({ ...demo, style: { ...v4Style(), styleSettings: { 'kinetic-flip': { animationStyle: 'kinetic-flip', normalTextSize: 77 } } } } as unknown as LyricProject);
  assert.equal(cloud.style.animationStyle, 'ilham-v5');
  assert.equal(cloud.styleSettings['kinetic-flip']?.normalTextSize, 77, 'other styles keep their saved settings');
});

test('the project\'s own saved ilham v5 settings win when v4 was active', () => {
  const raw = {
    ...createDemoProject(),
    style: v4Style(),
    styleSettings: { 'ilham-v5': { ...presetDefaults('ilham-v5'), ilhamV5: { combo: 'black-red', textSize: 140 } } },
  } as unknown as LyricProject;
  const p = normalizeProjectStyles(raw);
  assert.equal(p.style.animationStyle, 'ilham-v5');
  assert.equal(ilhamV5Settings(p.style).combo, 'black-red');
  assert.equal(ilhamV5Settings(p.style).textSize, 140);
  assert.deepEqual(p.style.backgroundPhotoIds, ['photo_1']);
  assert.ok(!('ilham-v5' in p.styleSettings), 'not kept twice');
});

test('ilham v4 saved as an inactive style becomes ilham v5 settings (unless v5 settings exist); switching works', () => {
  const raw = { ...createDemoProject(), style: presetDefaults('kinetic-flip'), styleSettings: { 'ilham-v4': v4Style() } } as unknown as LyricProject;
  let p = normalizeProjectStyles(raw);
  assert.ok(!('ilham-v4' in p.styleSettings));
  assert.equal(p.styleSettings['ilham-v5']?.animationStyle, 'ilham-v5');
  p = switchProjectStyle(p, 'ilham-v5');
  assert.equal(p.style.animationStyle, 'ilham-v5');
  assert.deepEqual(p.style.backgroundPhotoIds, ['photo_1']);
  const withV5 = normalizeProjectStyles({
    ...createDemoProject(),
    style: presetDefaults('kinetic-flip'),
    styleSettings: { 'ilham-v4': v4Style(), 'ilham-v5': { ...presetDefaults('ilham-v5'), ilhamV5: { combo: 'black-gold' } } },
  } as unknown as LyricProject);
  assert.equal(ilhamV5Settings(withV5.styleSettings['ilham-v5'] as LyricStyleConfig).combo, 'black-gold');
});

test('a migrated ilham v4 project draws an ilham v5 frame without throwing (needs @napi-rs/canvas)', async (t) => {
  const req = createRequire(import.meta.url);
  let napi: { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D } };
  try {
    napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return;
  }
  const { renderLyricFrame } = await import('./canvasRenderer');
  const { setScratchCanvasFactory } = await import('./scratchCanvas');
  setScratchCanvasFactory((w, h) => napi.createCanvas(w, h) as never);
  try {
    const p = normalizeProjectStyles({ ...createDemoProject(), style: v4Style(), styleSettings: {} } as unknown as LyricProject);
    const cv = napi.createCanvas(320, 180);
    const ctx = cv.getContext('2d');
    for (const time of [0, 1.2, 3.5, 8]) {
      assert.doesNotThrow(() => renderLyricFrame({ ctx, width: 320, height: 180, currentTimeSec: time, lyrics: p.lyrics, style: p.style, durationSec: 20 } as never));
    }
  } finally {
    setScratchCanvasFactory(null);
  }
});
