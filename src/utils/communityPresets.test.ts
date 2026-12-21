import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { CommunityPreset } from '../types/studio';
import { ANIMATION_STYLES } from '../data/presets';
import { presetDefaults } from './styleSettings';
import { communityIdFor, communityToSavedPreset, filterCommunityPresets, isCommunityOwner, sanitizeCommunityPresetForCloud } from './communityPresets';

const cp = (id: string, styleId: CommunityPreset['styleId'], name: string, updatedAt: number, ownerName = 'Ana'): CommunityPreset => ({
  id,
  ownerId: `u_${id}`,
  ownerName,
  name,
  styleId,
  aspectRatio: '16:9',
  style: presetDefaults(styleId),
  createdAt: updatedAt,
  updatedAt,
});

test('re-uploading the same preset keeps one community entry; only the uploader owns it', () => {
  const a = communityIdFor('preset_abc', 'uid123');
  assert.equal(a, communityIdFor('preset_abc', 'uid123'));
  assert.notEqual(a, communityIdFor('preset_abc', 'uid999'));
  assert.match(a, /^[a-zA-Z0-9_-]{1,128}$/);
  assert.ok(isCommunityOwner({ ownerId: 'x' }, 'x'));
  assert.ok(!isCommunityOwner({ ownerId: 'x' }, 'y'));
  assert.ok(!isCommunityOwner({ ownerId: 'x' }, null));
});

test('filtering by style and search, newest first', () => {
  const list = [cp('1', 'natlusmd-v1', 'Plum dream', 1), cp('2', 'evxlyrics-v1', 'Pink packed', 3), cp('3', 'natlusmd-v1', 'Night drift', 2, 'Zed')];
  assert.deepEqual(filterCommunityPresets(list, { styleId: 'natlusmd-v1' }).map((p) => p.id), ['3', '1']);
  assert.deepEqual(filterCommunityPresets(list, { query: 'zed' }).map((p) => p.id), ['3']);
  assert.deepEqual(filterCommunityPresets(list, { query: 'evxlyrics' }).map((p) => p.id), ['2'], 'search by style name');
  assert.equal(filterCommunityPresets(list, {}).length, 3);
});

test('the upload payload matches the Firestore rules (keys, sizes, style ids)', () => {
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  const block = rules.slice(rules.indexOf('function isValidCommunityPreset'));
  const allowed = block.slice(block.indexOf('hasOnly(['), block.indexOf('])', block.indexOf('hasOnly(['))).match(/'([a-zA-Z]+)'/g)!.map((x) => x.replace(/'/g, ''));
  // style ids are checked by shape (isValidStyleId), so every style the app has is allowed
  assert.ok(block.includes('isValidStyleId(data.styleId)'));
  const m = /function isValidStyleId\(id\)[^}]*id\.size\(\) >= (\d+) && id\.size\(\) <= (\d+) && id\.matches\('([^']+)'\)/.exec(rules)!;
  const styleOk = (id: string) => id.length >= Number(m[1]) && id.length <= Number(m[2]) && new RegExp(m[3]).test(id);
  for (const s of ANIMATION_STYLES) assert.ok(styleOk(s.id), `rules allow ${s.id}`);
  const p = sanitizeCommunityPresetForCloud(
    { id: 'preset_1', name: '  My evx look  ', styleId: 'evxlyrics-v1', aspectRatio: '16:9', style: presetDefaults('evxlyrics-v1') },
    'uid1',
    { ownerName: 'Me', description: 'x'.repeat(400) }
  );
  for (const k of Object.keys(p)) assert.ok(allowed.includes(k), `rules allow key ${k}`);
  assert.equal(p.name, 'My evx look');
  assert.equal(p.description?.length, 140);
  assert.ok(Object.keys(p.style).length <= 80);
  const none = sanitizeCommunityPresetForCloud({ id: 'p', name: 'n', styleId: 'kenn-v1', aspectRatio: '16:9', style: presetDefaults('kenn-v1') }, 'u', {});
  assert.ok(!('description' in none) && !('ownerName' in none));
  const copy = communityToSavedPreset(cp('9', 'kenn-v1', 'Giant', 5), 'me', 'Me', 10);
  assert.equal(copy.ownerId, 'me');
  assert.equal(copy.styleId, 'kenn-v1');
  assert.notEqual(copy.id, '9');
});
