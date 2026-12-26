import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RIRI_DEFAULTS, RIRI_PLAYER_IDS, RIRI_REAL_PLAYERS, ririArtBounds, ririPlayerGeometry, ririSettings, ririTextZone, unitReveal } from './ririStyle';

test('players: reference Discman (default) + realistic four; removed case designs migrate to a realistic player', () => {
  assert.deepEqual([...RIRI_PLAYER_IDS].sort(), ['classic', 'crystal', 'deck', 'discman', 'jewel']);
  assert.equal(RIRI_DEFAULTS.player, 'classic');
  assert.equal(ririSettings({ riri: { player: 'chrome-mech' as never } }).player, 'deck');
  assert.equal(ririSettings({ riri: { player: 'glitter' as never } }).player, 'jewel');
  assert.equal(ririSettings({ riri: { player: 'minidisc' as never } }).player, 'crystal');
  assert.equal(ririSettings({ riri: { player: 'nope' as never } }).player, 'classic');
  assert.equal(ririSettings({ riri: { player: 'discman' } }).player, 'discman');
  assert.equal('caseColor' in ririSettings({ riri: { caseColor: '#FF0000' } as never }), false);
  assert.equal(RIRI_DEFAULTS.spinRpm, 4.45);
  assert.equal(RIRI_DEFAULTS.spinDirection, 'cw');
});

test('every player: the disc sits inside the body, the lyric zone stays clear of the art', () => {
  for (const id of RIRI_PLAYER_IDS) {
    const g = ririPlayerGeometry(id);
    const b = g.body;
    assert.ok(g.disc.cx - g.disc.r >= b.x - 1 && g.disc.cx + g.disc.r <= b.x + b.w + 1, `${id} disc x`);
    assert.ok(g.disc.cy - g.disc.r >= b.y - 1 && g.disc.cy + g.disc.r <= b.y + b.h + 1, `${id} disc y`);
    assert.ok(g.disc.r > 180, `${id} disc big enough`);
    for (const ornament of ['ornate', 'sleigh', 'crown', 'none'] as const) {
      const s = { ...RIRI_DEFAULTS, player: id, ornament };
      const art = ririArtBounds(s);
      const z = ririTextZone(s, false);
      assert.ok(z.x + z.w <= art.x, `${id}/${ornament}: lyrics left of the art`);
      assert.ok(z.w >= 400, `${id}/${ornament}: room for lyrics`);
    }
  }
});

test('photo layers exist, are WebP and small enough for a budget phone', () => {
  const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../assets/riri');
  let total = 0;
  for (const [id, p] of Object.entries(RIRI_REAL_PLAYERS)) {
    const files = [`${id}_body.webp`, ...(p.hubBox ? [`${id}_hub.webp`] : [])];
    for (const f of files) {
      const buf = fs.readFileSync(path.join(dir, f));
      assert.equal(buf.subarray(8, 12).toString('ascii'), 'WEBP', f);
      assert.ok(buf.length < 160_000, `${f} ${buf.length} bytes`);
      total += buf.length;
    }
  }
  assert.ok(total < 500_000, `all players ${total} bytes`);
});

test('lyric reveal: fade eases in, word type is fully there the moment it is sung', () => {
  assert.equal(ririSettings({}).reveal, 'fade');
  assert.equal(ririSettings({ riri: { reveal: 'type' } }).reveal, 'type');
  assert.ok((unitReveal(0.01, 'fade')?.alpha ?? 1) < 0.5);
  assert.deepEqual(unitReveal(0, 'type'), { alpha: 1, offsetEm: 0, smear: 0, bloom: 0 });
  assert.equal(unitReveal(-0.01, 'type'), null);
});
