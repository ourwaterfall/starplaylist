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

// ---- offline queue + first-login merge ----
import {
  applyPendingPresetOps,
  isOfflineError,
  parsePendingPresetOps,
  planPendingPresetSync,
  queuePresetOp,
  type PendingPresetOp,
} from './presetMerge';

const up = (p: SavedStylePreset, queuedAt = 1): PendingPresetOp => ({ kind: 'upsert', preset: p, queuedAt });
const del = (id: string, queuedAt = 1): PendingPresetOp => ({ kind: 'delete', id, queuedAt });

test('presets queue: newest op per preset wins; deleting a device-only preset drops it', () => {
  let q: PendingPresetOp[] = [];
  q = queuePresetOp(q, up(mk('a', 'me', 1)));
  q = queuePresetOp(q, up(mk('a', 'me', 2, { fontSize: 90 })));
  assert.equal(q.length, 1);
  assert.equal((q[0] as { preset: SavedStylePreset }).preset.updatedAt, 2);
  q = queuePresetOp(q, del('a'), false);
  assert.equal(q.length, 0);
  q = queuePresetOp(q, del('b'), true);
  assert.deepEqual(q, [del('b')]);
});

test('presets first login: device-only presets are uploaded once, never duplicated', () => {
  const cloud = [mk('c1', 'me', 10, { fontSize: 80 })];
  // Same name + settings as a cloud preset under a different id -> duplicate, skipped.
  const dupe = { ...mk('local-dupe', 'me', 5, { fontSize: 80 }), name: 'C1' };
  const fresh = mk('local-new', 'me', 6, { fontSize: 99 });
  const freshTwin = { ...mk('local-new-2', 'me', 7, { fontSize: 99 }), name: 'local-new' };
  const plan = planPendingPresetSync([up(dupe), up(fresh), up(freshTwin)], cloud, 'me');
  assert.deepEqual(plan.upload.map((p) => p.id), ['local-new']);
  assert.equal(plan.dropped.length, 2);
});

test('presets sync: offline update goes up only if newer than the cloud copy; deletes only own', () => {
  const cloud = [mk('a', 'me', 10, { fontSize: 1 }), mk('b', 'me', 10), mk('x', 'other', 10)];
  const plan = planPendingPresetSync(
    [up(mk('a', 'me', 20, { fontSize: 2 })), up(mk('b', 'me', 5, { fontSize: 3 })), del('x'), del('gone'), del('b')],
    cloud,
    'me'
  );
  assert.deepEqual(plan.upload.map((p) => p.id), ['a']);
  assert.deepEqual(plan.remove, ['b']);
  assert.equal(plan.dropped.length, 3);
});

test('presets sync: never writes a preset owned by another account', () => {
  const plan = planPendingPresetSync([up(mk('z', 'other', 99))], [], 'me');
  assert.equal(plan.upload.length, 0);
});

test('presets display: queued changes show on top of the cloud list', () => {
  const list = applyPendingPresetOps([mk('a', 'me', 1), mk('b', 'me', 2)], [del('a'), up(mk('n', 'me', 3))]);
  assert.deepEqual(list.map((p) => p.id), ['n', 'b']);
  assert.equal(list[0].source, 'local');
});

test('presets: offline errors are recognised; permission errors are not', () => {
  assert.equal(isOfflineError(new Error('x'), false), true);
  assert.equal(isOfflineError(new Error('Failed to get document because the client is offline.')), true);
  assert.equal(isOfflineError(new Error('Preset sync timed out (network)')), true);
  assert.equal(isOfflineError(new Error('Missing or insufficient permissions.')), false);
});

test('presets: queue parsing ignores junk', () => {
  assert.deepEqual(parsePendingPresetOps('nope'), []);
  assert.deepEqual(parsePendingPresetOps(JSON.stringify([{ kind: 'delete', id: 'a', queuedAt: 1 }, { kind: 'bad' }, null])), [
    { kind: 'delete', id: 'a', queuedAt: 1 },
  ]);
});
