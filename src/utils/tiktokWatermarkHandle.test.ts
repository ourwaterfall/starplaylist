/**
 * The TikTok stamp (Watermark v3) draws the handle the user typed, wherever they typed it.
 * Regression: on ourplaylist v2 (and the other styles with their own watermark box) the handle
 * typed in the style's Watermark text box never reached the stamp, which kept drawing the
 * style's creator handle ("@ourplaylist").
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricAnimationStyle, LyricStyleConfig } from '../types/studio';
import { TIKTOK_WM_STYLES, tiktokWmHandle, tiktokWmSettings } from './tiktokWatermark';
import { cleanStyleForCloudMap, capStyleKeysForCloud } from './lyrics';
import { normalizeProjectStyles } from './styleSettings';

const NESTED: Partial<Record<LyricAnimationStyle, string>> = {
  'primo-v1': 'primo',
  'kenn-v1': 'kenn',
  'rincvz-v1': 'rincvzV1',
  'natlusmd-v1': 'natlus',
  'evxlyrics-v1': 'evx',
  'thunderclouds-v1': 'thunder1',
  'thunderclouds-v2': 'thunder2',
  'ourplaylist-v2': 'ourplaylist2',
  'riri-v3': 'riri3',
  'rain-lyrics-v1': 'rainLyricsV1',
  'ilham-v5': 'ilhamV5',
  'sir-erok-v1': 'sirErokV1',
};

/** A style of this kind with `handle` typed in the box its own Watermark section shows. */
function typedIn(id: LyricAnimationStyle, handle: string): LyricStyleConfig {
  const key = NESTED[id];
  const base = { animationStyle: id } as Record<string, unknown>;
  if (key) base[key] = { wmText: handle };
  else base.watermarkText = handle;
  return base as unknown as LyricStyleConfig;
}

test('ourplaylist v2, Watermark v3: the handle typed in the Watermark text box shows, not @ourplaylist', () => {
  const style = { animationStyle: 'ourplaylist-v2', ourplaylist2: { wmMode: 'v3', wmText: 'sp3d_up' } } as unknown as LyricStyleConfig;
  const s = tiktokWmSettings(style);
  assert.equal(s.enabled, true);
  assert.equal(tiktokWmHandle(s, style), '@sp3d_up');
});

test('every stamp style: the handle typed in its watermark box reaches the stamp', () => {
  for (const id of TIKTOK_WM_STYLES) {
    assert.equal(tiktokWmHandle({ username: '' }, typedIn(id, 'sp3d_up')), '@sp3d_up', id);
    assert.equal(tiktokWmHandle({ username: '' }, typedIn(id, '@sp3d_up')), '@sp3d_up', `${id} keeps one @`);
  }
});

test('the v3 username box wins over the style box; blank boxes fall back to the creator', () => {
  for (const id of TIKTOK_WM_STYLES) {
    assert.equal(tiktokWmHandle({ username: ' myhandle ' }, typedIn(id, 'other')), '@myhandle', id);
    const blank = tiktokWmHandle({ username: '   ' }, typedIn(id, '  '));
    assert.match(blank, /^@\S/, `${id}: creator default when everything is blank`);
  }
  assert.equal(tiktokWmHandle({ username: '' }, typedIn('ourplaylist-v2', '')), '@ourplaylist');
});

test('a typed handle survives the cloud save (style key cap) and reload', () => {
  const style: Record<string, unknown> = { animationStyle: 'ourplaylist-v2', ourplaylist2: { wmMode: 'v3', wmText: '' } };
  // pad past the cap with keys that are not defaults so the cap has to drop something; the
  // watermark keys come last (the cap drops from the end)
  for (let i = 0; i < 120; i++) style[`zzPad${i}`] = i + 0.5;
  style.tiktokWm = { enabled: true, username: 'sp3d_up' };
  style.watermarkText = 'sp3d_up';
  const saved = capStyleKeysForCloud(cleanStyleForCloudMap(style as unknown as LyricStyleConfig) as unknown as Record<string, unknown>);
  const back = JSON.parse(JSON.stringify(saved)) as LyricStyleConfig;
  assert.equal(tiktokWmHandle(tiktokWmSettings(back), back), '@sp3d_up');
  assert.equal((back as { watermarkText?: string }).watermarkText, 'sp3d_up');
});

test('a project saved with a typed handle reopens with it (every stamp style, both boxes)', () => {
  for (const id of TIKTOK_WM_STYLES) {
    const viaStyleBox = normalizeProjectStyles({ style: JSON.parse(JSON.stringify(typedIn(id, 'sp3d_up'))), styleSettings: {} }).style;
    assert.equal(tiktokWmHandle(tiktokWmSettings(viaStyleBox), viaStyleBox), '@sp3d_up', `${id}: style box`);
    const raw = { ...typedIn(id, ''), tiktokWm: { username: 'sp3d_up' } };
    const viaStamp = normalizeProjectStyles({ style: JSON.parse(JSON.stringify(raw)), styleSettings: {} }).style;
    assert.equal(tiktokWmHandle(tiktokWmSettings(viaStamp), viaStamp), '@sp3d_up', `${id}: stamp box`);
  }
});
