import test from 'node:test';
import assert from 'node:assert/strict';
import { OURPLAYLIST_VERSION, migrateOurplaylist, ourplaylistSettings } from './ourplaylistStyle';
import { ourDisplayWord, ourFlashWord, ourTitleCase } from './ourplaylistRenderer';
import { ourplaylist2Settings } from './ourplaylist2Style';
import {
  ShadowSpriteCache,
  TEXT_SHADOW_DEFAULTS,
  TEXT_SHADOW_PRESETS,
  applyTextShadowPreset,
  editTextShadow,
  resolveTextShadow,
  sanitizeTextShadow,
  shadowPad,
  shadowSpriteQuality,
  textShadowVisible,
} from './textShadow';


// ---- Case -------------------------------------------------------------------------------------------

test('case: Title Case also changes lyrics typed in CAPITALS; apostrophes stay lower case', () => {
  assert.equal(ourTitleCase('BREAK'), 'Break');
  assert.equal(ourTitleCase("don't"), "Don't");
  assert.equal(ourTitleCase('self-MADE'), 'Self-Made');
  assert.equal(ourTitleCase('(hey'), '(Hey');
  const s = ourplaylistSettings({ ourplaylist: { v: OURPLAYLIST_VERSION, textCase: 'title' } });
  assert.equal(ourDisplayWord('TONIGHT', {}, s), 'Tonight');
});

test('case: one picker drives every word once the flash word follows (the panel sets both)', () => {
  const s = ourplaylistSettings({ ourplaylist: { v: OURPLAYLIST_VERSION, textCase: 'lower', flashFollowsCase: true } });
  assert.equal(ourDisplayWord('BREAK', {}, s), 'break');
  assert.equal(ourFlashWord('BREAK', {}, s), 'break');
});

test('case: a picked case survives save -> reload (normalisation never re-forces UPPER)', () => {
  const saved = JSON.parse(JSON.stringify({ ...ourplaylistSettings({ ourplaylist: { v: 4, smallCaps: true } as never }), textCase: 'lower' }));
  const again = ourplaylistSettings({ textCase: 'upper', ourplaylist: saved });
  assert.equal(again.textCase, 'lower');
  assert.deepEqual(migrateOurplaylist(saved, 'upper'), saved, 'a current block passes through untouched');
});

// ---- Black flash: see op1BlackStrobe.test.ts (v7 hard-cut strobe) ----------------------------------

test('black flash v5 -> v6 -> v7 migration keeps each save choice', () => {
  const fresh = ourplaylistSettings({ ourplaylist: { v: 5 } as never });
  assert.equal(fresh.blackOn, false, 'v5 default (Where: End fade) had no dips');
  assert.equal(fresh.endFadeSec, 0.52);
  const both = ourplaylistSettings({ ourplaylist: { v: 5, blackOn: true, blackWhere: 'both', blackMs: 80, blackIntensity: 60, endFadeSec: 1 } as never });
  assert.deepEqual([both.blackOn, both.blackWhen, both.blackFrames, both.blackIntensity, both.endFadeSec], [true, 'lines', 2, 60, 1]);
  const lines = ourplaylistSettings({ ourplaylist: { v: 5, blackWhere: 'lines' } as never });
  assert.deepEqual([lines.blackOn, lines.endFadeSec, lines.blackFrames, lines.blackIntensity], [true, 0, 1, 100]);
  const off = ourplaylistSettings({ ourplaylist: { v: 5, blackOn: false, blackWhere: 'both' } as never });
  assert.deepEqual([off.blackOn, off.endFadeSec, off.blackWhen], [false, 0, 'continuous']);
  assert.ok(!('blackWhere' in migrateOurplaylist({ v: 5, blackWhere: 'both' } as never)));
});

// ---- Text shadow ------------------------------------------------------------------------------------

test('text shadow: None by default for ourplaylist v1 and v2 (old saves keep their look)', () => {
  assert.equal(ourplaylistSettings({}).textShadow.preset, 'none');
  assert.equal(ourplaylistSettings({ ourplaylist: { v: 3 } as never }).textShadow.preset, 'none');
  assert.equal(ourplaylist2Settings({}).textShadow.preset, 'none');
  assert.equal(resolveTextShadow(TEXT_SHADOW_DEFAULTS, 720), null);
  assert.equal(sanitizeTextShadow(null).watermark, false, 'watermark keeps its usual look unless asked');
});

test('text shadow: presets, full settings edits and sanitising', () => {
  const soft = applyTextShadowPreset(TEXT_SHADOW_DEFAULTS, 'soft');
  assert.equal(soft.preset, 'soft');
  assert.ok(textShadowVisible(soft));
  const custom = editTextShadow(soft, { blur: 3 });
  assert.equal(custom.preset, 'custom');
  assert.equal(custom.opacity, TEXT_SHADOW_PRESETS.soft.opacity);
  const fromNone = editTextShadow(TEXT_SHADOW_DEFAULTS, { angle: 45 });
  assert.ok(textShadowVisible(fromNone), 'editing a value from None starts from a visible shadow');
  const bad = sanitizeTextShadow({ preset: 'zzz', opacity: 999, blur: -4, color: 'red', lyrics: false });
  assert.equal(bad.preset, 'none');
  assert.equal(bad.opacity, 100);
  assert.equal(bad.blur, 0);
  assert.equal(bad.color, '#000000');
  assert.equal(bad.lyrics, false);
  for (const id of ['soft', 'strong', 'glow', 'hard', 'long'] as const) assert.ok(resolveTextShadow(applyTextShadowPreset(TEXT_SHADOW_DEFAULTS, id), 720), id);
});

test('text shadow: pixels scale with the frame; long shadow is a run of stamps; cheap sprite sizes', () => {
  const hard = applyTextShadowPreset(TEXT_SHADOW_DEFAULTS, 'hard');
  const a = resolveTextShadow(hard, 720)!;
  const b = resolveTextShadow(hard, 1440)!;
  assert.equal(a.offsets.length, 1);
  assert.ok(Math.abs(b.offsets[0].x - 2 * a.offsets[0].x) < 1e-9);
  const long = resolveTextShadow(applyTextShadowPreset(TEXT_SHADOW_DEFAULTS, 'long'), 720)!;
  assert.ok(long.offsets.length >= 8 && long.offsets.length <= 48);
  const lastOff = long.offsets[long.offsets.length - 1];
  assert.ok(Math.abs(Math.hypot(lastOff.x, lastOff.y) - 22) < 1e-6);
  const pad = shadowPad(long);
  assert.ok(pad.right >= lastOff.x && pad.bottom >= lastOff.y);
  assert.equal(shadowSpriteQuality(0), 1, 'hard edges at full resolution');
  assert.ok(shadowSpriteQuality(20) < 0.5, 'big blurs are built small');
});

test('text shadow: the sprite cache builds once per text state', () => {
  const cache = new ShadowSpriteCache(2);
  let builds = 0;
  const b = () => {
    builds++;
    return null;
  };
  cache.get('a', b);
  cache.get('a', b);
  cache.get('a', b);
  assert.equal(builds, 1);
  cache.get('b', b);
  cache.get('c', b);
  cache.get('a', b);
  assert.equal(builds, 4, 'evicts the oldest');
});
