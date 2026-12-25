import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PREFERENCES } from '../data/presets';
import { DEFAULT_EXPORT_FPS, upgradeExportFpsDefault } from './exportFpsDefault';
import { sanitizePreferencesForCloud } from './lyrics';

test('60 fps is the default export frame rate', () => {
  assert.equal(DEFAULT_EXPORT_FPS, 60);
  assert.equal(DEFAULT_PREFERENCES.defaultExportFps, 60);
});

test('preferences saved on the old 30 fps default move to 60 once', () => {
  const old = { ...DEFAULT_PREFERENCES, defaultExportFps: 30 as const };
  assert.equal(upgradeExportFpsDefault(old, false).defaultExportFps, 60);
  // after the one-time move a deliberate 30 stays 30
  assert.equal(upgradeExportFpsDefault(old, true).defaultExportFps, 30);
  // 24 is always a deliberate choice
  assert.equal(upgradeExportFpsDefault({ ...old, defaultExportFps: 24 }, false).defaultExportFps, 24);
});

test('a missing or broken saved frame rate falls back to 60', () => {
  const broken = { ...DEFAULT_PREFERENCES, defaultExportFps: 45 as unknown as 30 };
  assert.equal(sanitizePreferencesForCloud(broken, 'u').defaultExportFps, 60);
});
