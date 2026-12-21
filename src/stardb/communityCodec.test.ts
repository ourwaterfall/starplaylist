import test from 'node:test';
import assert from 'node:assert/strict';
import { communityFileName, decodeCommunityPreset, encodeCommunityPreset, mergeCommunityLists } from './communityCodec';

test('a community preset round-trips through the media store bytes', () => {
  const style = { animationStyle: 'evxlyrics-v1', evx: { v: 3, seed: 7 } } as never;
  const bytes = encodeCommunityPreset({ name: 'smooth Mr ego', styleId: 'evxlyrics-v1', aspectRatio: '4:3', style, ownerName: 'S', description: 'lol' });
  const p = decodeCommunityPreset(bytes, { id: 'cp_u_1', ownerId: 'u', createdAt: 1, updatedAt: 2 });
  assert.ok(p);
  assert.equal(p.name, 'smooth Mr ego');
  assert.equal(p.styleId, 'evxlyrics-v1');
  assert.equal(p.aspectRatio, '4:3');
  assert.deepEqual(p.style, style);
  assert.equal(p.description, 'lol');
  assert.equal(decodeCommunityPreset(new TextEncoder().encode('nope'), { id: 'x', ownerId: 'u', createdAt: 0, updatedAt: 0 }), null);
  assert.ok(communityFileName({ name: 'x'.repeat(400), styleId: 'kenn-v1' }).length <= 240);
});

test('lists merge newest first, newest copy of an id wins', () => {
  const mk = (id: string, updatedAt: number) => ({ id, updatedAt } as never);
  const out = mergeCommunityLists([mk('a', 1), mk('b', 5)], [mk('a', 9)]);
  assert.deepEqual(out.map((p: { id: string; updatedAt: number }) => [p.id, p.updatedAt]), [['a', 9], ['b', 5]]);
});
