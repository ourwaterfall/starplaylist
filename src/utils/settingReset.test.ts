/**
 * Per-setting reset (utils/settingReset.ts): resetting one path writes only that path, to the active
 * style's own default, nested objects cloned (never mutated); probe capture finds the path an
 * onChange writes without touching the real style.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { presetDefaults } from './styleSettings';
import { sirErokV2Settings } from './sirErokV2Style';
import { normalizeDeepGlow } from './deepGlow';
import {
  captureStyleUpdates,
  changedSettingPaths,
  resetSettingPatch,
  resetSettingsPatch,
  settingDefault,
  settingIsDefault,
  settingValue,
  styleUpdateIsCaptured,
  withStyleUpdateCapture,
  writeSettingPath,
} from './settingReset';
import type { LyricStyleConfig } from '../types/studio';

test('resetSettingPatch resets a top-level setting to the style default and nothing else', () => {
  const base = presetDefaults('kenn-v1');
  const style: LyricStyleConfig = { ...base, fontSize: 99, lineSpacing: 2.4 };
  const patch = resetSettingPatch(style, 'fontSize');
  assert.deepEqual(Object.keys(patch), ['fontSize']);
  assert.equal(patch.fontSize, presetDefaults('kenn-v1').fontSize);
  assert.equal(style.fontSize, 99, 'original style untouched');
  assert.equal(patch.lineSpacing, undefined, 'another changed setting is not in the patch');
  assert.equal(resetSettingPatch({ ...style, fontSize: base.fontSize }, 'fontSize').fontSize, undefined, 'already default: no patch');
  assert.deepEqual(resetSettingPatch(style, 'notARealSetting'), {}, 'unknown path: no patch');
});

test('resetSettingPatch resets a nested setting only, immutably, and keeps sibling values', () => {
  const base = presetDefaults('sir-erok-v2');
  const defaults = presetDefaults('sir-erok-v2');
  const cur = { ...sirErokV2Settings(base), stretchIntensity: 90, stretchSpeed: 140, cdMono: true };
  const style: LyricStyleConfig = { ...base, sirErokV2: cur };
  const patch = resetSettingPatch(style, 'sirErokV2.stretchIntensity');
  assert.deepEqual(Object.keys(patch), ['sirErokV2'], 'only the nested style field is in the patch');
  const next = (patch.sirErokV2 ?? {}) as Record<string, unknown>;
  assert.equal(next.stretchIntensity, settingValue(defaults, 'sirErokV2.stretchIntensity'));
  assert.equal(next.stretchSpeed, 140, 'sibling keeps the user value');
  assert.equal(next.cdMono, true, 'sibling keeps the user value');
  assert.equal(cur.stretchIntensity, 90, 'the original nested object is not mutated');
  assert.equal(settingIsDefault({ ...style, ...patch }, 'sirErokV2.stretchIntensity'), true);
  assert.equal(settingIsDefault(style, 'sirErokV2.stretchIntensity'), false);
});

test('resetSettingPatch reaches deeper nested paths (deepGlow.radius)', () => {
  const base = presetDefaults('kinetic-flip');
  const cur = { ...normalizeDeepGlow(base.deepGlow), radius: 99, enabled: true };
  const style: LyricStyleConfig = { ...base, deepGlow: cur };
  const def = settingDefault(style, 'deepGlow.radius');
  assert.notEqual(def, 99);
  const patch = resetSettingPatch(style, 'deepGlow.radius');
  const next = patch.deepGlow as unknown as Record<string, unknown>;
  assert.equal(next.radius, def);
  assert.equal(next.enabled, true, 'sibling kept');
  assert.equal(cur.radius, 99, 'original nested object not mutated');
});

test('the default is the active style\'s own default, not a global one', () => {
  const a = presetDefaults('sir-erok-v2');
  const b = presetDefaults('evxlyrics-v2');
  // a key whose preset default differs between two styles (font weight: 400 vs 700)
  const key = 'fontWeight';
  assert.notEqual(a[key], b[key], 'test needs two styles with different defaults');
  const sa = { ...a, [key]: 800 } as LyricStyleConfig;
  const sb = { ...b, [key]: 800 } as LyricStyleConfig;
  assert.equal(resetSettingPatch(sa, key)[key], a[key]);
  assert.equal(resetSettingPatch(sb, key)[key], b[key]);
  assert.equal(settingDefault(sa, key), a[key]);
  assert.equal(settingDefault(sb, key), b[key]);
});

test('resetSettingsPatch combines several paths into one patch', () => {
  const base = presetDefaults('evxlyrics-v2');
  const cur = { ...(base.evx2 as Record<string, unknown> | undefined), textSize: 150, spacing: 200 };
  const style: LyricStyleConfig = { ...base, evx2: cur as never, watermarkText: 'someone' };
  const patch = resetSettingsPatch(style, ['evx2.textSize', 'evx2.spacing', 'watermarkText', 'evx2.unknownKey']);
  const next = patch.evx2 as unknown as Record<string, unknown>;
  assert.equal(next.textSize, settingValue(base, 'evx2.textSize'));
  assert.equal(next.spacing, settingValue(base, 'evx2.spacing'));
  assert.equal(patch.watermarkText, presetDefaults('evxlyrics-v2').watermarkText);
  assert.equal((next as Record<string, unknown>).unknownKey, undefined, 'path with no default skipped');
});

test('writeSettingPath clones nested objects and arrays immutably', () => {
  const base = presetDefaults('sir-erok-v2');
  const style: LyricStyleConfig = { ...base, sirErokV2: { ...sirErokV2Settings(base), stretchIntensity: 80 } };
  const next = writeSettingPath(style, 'sirErokV2.stretchIntensity', 35);
  assert.notEqual(next, style);
  assert.notEqual(next.sirErokV2, style.sirErokV2);
  assert.equal((next.sirErokV2 as unknown as Record<string, unknown>).stretchIntensity, 35);
  assert.equal((style.sirErokV2 as unknown as Record<string, unknown>).stretchIntensity, 80);
});

test('changedSettingPaths reports only the key a handler wrote, even when it rewrites the whole nested object', () => {
  const style = presetDefaults('sir-erok-v2'); // raw style has no sirErokV2 object at all
  const filled = sirErokV2Settings(style);
  const patch = { sirErokV2: { ...filled, stretchIntensity: 60 } };
  assert.deepEqual(changedSettingPaths(style, patch), ['sirErokV2.stretchIntensity']);
  // a patch touching two top-level settings reports both
  assert.deepEqual(changedSettingPaths(style, { ...patch, watermarkText: 'me' }).sort(), ['sirErokV2.stretchIntensity', 'watermarkText']);
  // unchanged patch reports nothing
  assert.deepEqual(changedSettingPaths(style, { sirErokV2: { ...filled } }), []);
});

test('probe capture intercepts onUpdateStyle and returns the patches without applying them', () => {
  const applied: Partial<LyricStyleConfig>[] = [];
  const update = withStyleUpdateCapture((p) => applied.push(p));
  const patches = captureStyleUpdates(() => {
    update({ fontSize: 50 });
    update({ watermarkText: 'probe' });
  });
  assert.equal(applied.length, 0, 'real update not called while probing');
  assert.deepEqual(patches, [{ fontSize: 50 }, { watermarkText: 'probe' }]);
  assert.equal(styleUpdateIsCaptured({ fontSize: 1 }), false, 'capture off again');
  update({ fontSize: 70 });
  assert.deepEqual(applied, [{ fontSize: 70 }], 'normal updates pass through');
});
