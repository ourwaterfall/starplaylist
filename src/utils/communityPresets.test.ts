import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { CommunityPreset } from '../types/studio';
import { ANIMATION_STYLES } from '../data/presets';
import { presetDefaults } from './styleSettings';
import { communityRowForUpload, communityToSavedPreset, filterCommunityPresets, isCommunityOwner, rowToCommunityPreset } from './communityPresets';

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

test('only the uploader owns an entry', () => {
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

test('the upload row matches the Supabase table and reads back the same preset', () => {
  const sql = readFileSync(new URL('../../supabase/community_presets.sql', import.meta.url), 'utf8');
  const row = communityRowForUpload(
    { id: 'preset_1', name: '  My evx look  ', styleId: 'evxlyrics-v1', aspectRatio: '16:9', style: presetDefaults('evxlyrics-v1') },
    'uid1',
    { ownerName: 'Me', description: 'x'.repeat(400) },
    '2026-12-21T00:00:00.000Z'
  );
  for (const k of Object.keys(row)) assert.match(sql, new RegExp(`\\n  ${k} `), `table has column ${k}`);
  assert.match(sql, /unique \(owner, source_id\)/, 're-uploads update one row');
  assert.match(sql, /enable row level security/);
  assert.match(sql, /for delete to authenticated using \(owner = auth\.uid\(\)\)/);
  assert.equal(row.name, 'My evx look');
  assert.equal(row.note.length, 140);
  assert.equal(row.source_id, 'preset_1');
  assert.ok(Object.keys(row.config.style).length <= 80);
  const back = rowToCommunityPreset({ ...row, id: 'r1', created_at: row.updated_at } as never)!;
  assert.equal(back.ownerId, 'uid1');
  assert.equal(back.styleId, 'evxlyrics-v1');
  assert.equal(back.style.animationStyle, 'evxlyrics-v1');
  assert.equal(back.description?.length, 140);
  assert.equal(back.sourcePresetId, 'preset_1');
  assert.equal(back.updatedAt, Date.parse('2026-12-21T00:00:00.000Z'));
  assert.equal(rowToCommunityPreset({ id: 'x', owner: 'o', style: 'not-a-style' } as never), null, 'unknown styles are skipped');
  const plain = communityRowForUpload({ id: 'p', name: 'n', styleId: 'kenn-v1', aspectRatio: '16:9', style: presetDefaults('kenn-v1') }, 'u', {}, 'now');
  assert.equal(plain.note, '');
  assert.ok(!('description' in rowToCommunityPreset({ ...plain, id: 'q', created_at: '' } as never)!));
  for (const s of ANIMATION_STYLES) assert.ok(rowToCommunityPreset({ id: 'i', owner: 'o', style: s.id, config: {} } as never), `reads ${s.id}`);
  const copy = communityToSavedPreset(cp('9', 'kenn-v1', 'Giant', 5), 'me', 'Me', 10);
  assert.equal(copy.ownerId, 'me');
  assert.equal(copy.styleId, 'kenn-v1');
  assert.notEqual(copy.id, '9');
});
