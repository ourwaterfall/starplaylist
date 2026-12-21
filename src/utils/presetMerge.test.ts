import test from 'node:test';
import assert from 'node:assert/strict';
import { canEditStylePreset, isStylePresetDirty, legacyPresetsToMigrate, mergeStylePresetLists } from './presetMerge';
import type { LyricStyleConfig, SavedStylePreset } from '../types/studio';

const mk = (id: string, ownerId: string, updatedAt: number, style: Partial<LyricStyleConfig> = {}): SavedStylePreset => ({
  id,
  ownerId,
  name: id,
  styleId: 'kinetic-flip',
  aspectRatio: '16:9',
  style: style as LyricStyleConfig,
  createdAt: updatedAt,
  updatedAt,
});

test('presets: shared + older per-account presets are both shown, shared copy wins, newest first', () => {
  const shared = [mk('a', 'u1', 5), mk('b', 'u2', 9)];
  const legacy = [mk('a', 'u1', 1), mk('c', 'u1', 7)];
  const merged = mergeStylePresetLists(shared, legacy);
  assert.deepEqual(merged.map((p) => p.id), ['b', 'c', 'a']);
  assert.equal(merged.find((p) => p.id === 'a')?.source, 'shared');
  assert.equal(merged.find((p) => p.id === 'c')?.source, 'legacy');
});

test('presets: a preset saved on another account is visible but only its owner can edit it', () => {
  const other = mk('x', 'someone-else', 1);
  assert.equal(canEditStylePreset(other, 'me'), false);
  assert.equal(canEditStylePreset(mk('y', 'me', 1), 'me'), true);
  assert.equal(canEditStylePreset(undefined, 'me'), false);
});

test('presets: only this account\'s older presets without a shared copy are migrated', () => {
  const out = legacyPresetsToMigrate([mk('a', 'u1', 1)], [mk('a', 'u1', 1), mk('c', 'u1', 1), mk('d', 'u2', 1)], 'u1');
  assert.deepEqual(out.map((p) => p.id), ['c']);
});

test('presets: update button only lights up when the style really changed', () => {
  const p = mk('a', 'u1', 1, { activeColor: '#FFFFFF', fontSize: 80 });
  assert.equal(isStylePresetDirty(p, { activeColor: '#FFFFFF', fontSize: 80 } as LyricStyleConfig, '16:9'), false);
  assert.equal(isStylePresetDirty(p, { activeColor: '#000000', fontSize: 80 } as LyricStyleConfig, '16:9'), true);
  assert.equal(isStylePresetDirty(p, { activeColor: '#FFFFFF', fontSize: 80 } as LyricStyleConfig, '9:16'), true);
});

test('presets: a newer copy on the account path wins over an older shared copy (a refused shared update)', () => {
  const shared = [mk('a', 'u1', 5)];
  const legacy = [mk('a', 'u1', 9)];
  const merged = mergeStylePresetLists(shared, legacy);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].source, 'legacy');
  assert.equal(merged[0].updatedAt, 9);
  // and it is offered for copying back into the shared collection
  assert.deepEqual(legacyPresetsToMigrate(shared, legacy, 'u1').map((p) => p.id), ['a']);
  assert.deepEqual(legacyPresetsToMigrate([mk('a', 'u1', 9)], legacy, 'u1'), []);
});
