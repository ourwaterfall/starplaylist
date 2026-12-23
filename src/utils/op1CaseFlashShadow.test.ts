import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { OURPLAYLIST_DEFAULTS, OURPLAYLIST_VERSION, blackFlashAlpha, migrateOurplaylist, ourplaylistSettings } from './ourplaylistStyle';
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

const mk = (id: string, words: Array<[string, number]>, end: number): LyricLine => {
  const ws = words.map(([text, start], i) => ({ text, start, end: words[i + 1]?.[1] ?? end }));
  return { id, text: ws.map((w) => w.text).join(' '), start: ws[0].start, end, words: ws };
};
const LINES: LyricLine[] = [
  mk('a', [['let', 1], ['me', 1.5], ['show', 2]], 2.5),
  mk('b', [['break', 3], ['that', 3.5], ['back', 4]], 4.5),
];
const ON = { ...OURPLAYLIST_DEFAULTS, blackOn: true, blackMs: 50, blackIntensity: 80, endFadeSec: 0 };
const opts = { endFade: true, durationSec: 8 };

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

// ---- Black flash ------------------------------------------------------------------------------------

test('black flash: off by default; fresh / reference look unchanged (end fade only)', () => {
  const d = ourplaylistSettings({});
  assert.equal(d.blackOn, false);
  assert.equal(blackFlashAlpha(LINES, 2.98, d, opts), 0);
  assert.ok(d.endFadeSec > 0);
});

test('black flash: between lines = right before each line after the first', () => {
  const s = { ...ON, blackWhen: 'lines' as const };
  assert.equal(blackFlashAlpha(LINES, 2.97, s, opts), 0.8);
  assert.equal(blackFlashAlpha(LINES, 3.0, s, opts), 0);
  assert.equal(blackFlashAlpha(LINES, 0.97, s, opts), 0, 'never before the first line');
  assert.equal(blackFlashAlpha(LINES, 1.47, s, opts), 0, 'not on words');
});

test('black flash: each word = right before every word except the very first one', () => {
  const s = { ...ON, blackWhen: 'words' as const };
  assert.equal(blackFlashAlpha(LINES, 0.97, s, opts), 0);
  assert.equal(blackFlashAlpha(LINES, 1.47, s, opts), 0.8);
  assert.equal(blackFlashAlpha(LINES, 3.97, s, opts), 0.8);
  assert.equal(blackFlashAlpha(LINES, 2.97, s, opts), 0.8, 'line starts too');
  assert.equal(blackFlashAlpha(LINES, 1.2, s, opts), 0);
});

test('black flash: on the white flash = straight after the wash; plain first line / flash off = at the line start', () => {
  const s = { ...ON, blackWhen: 'white' as const, flashOn: true, flashMs: 66.6, firstLinePlain: true };
  assert.equal(blackFlashAlpha(LINES, 3.0 + 0.0666 + 0.01, s, opts), 0.8);
  assert.equal(blackFlashAlpha(LINES, 3.01, s, opts), 0, 'the white wash itself stays white');
  assert.equal(blackFlashAlpha(LINES, 1.01, s, opts), 0.8, 'plain first line: at its start');
  assert.equal(blackFlashAlpha(LINES, 3.01, { ...s, flashOn: false }, opts), 0.8);
});

test('black flash: speed = length, intensity = darkness, end fade independent', () => {
  const s = { ...ON, blackWhen: 'lines' as const, blackMs: 200, blackIntensity: 35 };
  assert.equal(blackFlashAlpha(LINES, 2.85, s, opts), 0.35);
  assert.equal(blackFlashAlpha(LINES, 2.75, s, opts), 0);
  const end = 4.5 + 0.3 + 0.6;
  assert.equal(blackFlashAlpha(LINES, end, { ...s, blackOn: false, endFadeSec: 0.5 }, opts), 1);
});

test('black flash v5 -> v6 migration keeps every save looking the same', () => {
  const fresh = ourplaylistSettings({ ourplaylist: { v: 5 } as never });
  assert.equal(fresh.blackOn, false, 'v5 default (Where: End fade) had no dips');
  assert.equal(fresh.endFadeSec, 0.52);
  const both = ourplaylistSettings({ ourplaylist: { v: 5, blackOn: true, blackWhere: 'both', blackMs: 80, blackIntensity: 60, endFadeSec: 1 } as never });
  assert.deepEqual([both.blackOn, both.blackWhen, both.blackMs, both.blackIntensity, both.endFadeSec], [true, 'lines', 80, 60, 1]);
  const lines = ourplaylistSettings({ ourplaylist: { v: 5, blackWhere: 'lines' } as never });
  assert.deepEqual([lines.blackOn, lines.endFadeSec, lines.blackMs], [true, 0, 40]);
  const off = ourplaylistSettings({ ourplaylist: { v: 5, blackOn: false, blackWhere: 'both' } as never });
  assert.deepEqual([off.blackOn, off.endFadeSec], [false, 0]);
  assert.ok(!('blackWhere' in migrateOurplaylist({ v: 5, blackWhere: 'both' } as never)));
  // frames: an old "both" save dips exactly where it used to
  assert.equal(blackFlashAlpha(LINES, 2.97, both, opts), 0.6);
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
