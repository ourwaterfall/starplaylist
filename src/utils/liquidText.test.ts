import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { LIQUID_V1_DEFAULTS, LIQUID_V1_PALETTES, liquidTextV1Settings, liquidTextV1FontLoads, liquidV1IsAccent, liquidV1LineAt, liquidV1Melt, liquidV1Rows } from './liquidTextV1Style';
import { LIQUID_V2_DEFAULTS, LIQUID_V2_PALETTES, liquidDripOrder, liquidLineAt, liquidRows, liquidTextV2Settings, liquidTextV2FontLoads } from './liquidTextV2Style';
import { dripAt } from './liquidDrip';
import { handleText } from './liquidTextV2Renderer';
import { ANIMATION_STYLES } from '../data/presets';
import { familyCreator, familyOf } from '../data/styleLibrary';
import { presetDefaults } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';

const L = (ws: Array<[string, number]>, end: number): LyricLine => {
  const words = ws.map(([text, start], i) => ({ text, start, end: ws[i + 1]?.[1] ?? end }));
  return { id: `l${ws[0][1]}`, text: words.map((w) => w.text).join(' '), start: words[0].start, end, words } as unknown as LyricLine;
};
const W = (t: string) => t.split(' ').map((text) => ({ text }));

test('liquid text v1 / v2 are registered with their aspect, family and settings field', () => {
  const v1 = ANIMATION_STYLES.find((p) => p.id === 'liquid-text-v1');
  const v2 = ANIMATION_STYLES.find((p) => p.id === 'liquid-text-v2');
  assert.ok(v1 && v2);
  assert.equal(presetDefaults('liquid-text-v1').aspectRatio, '1:1');
  assert.equal(presetDefaults('liquid-text-v2').aspectRatio, '9:16');
  assert.equal(familyOf('liquid-text-v1')?.id, 'liquid');
  assert.equal(familyOf('liquid-text-v2')?.id, 'liquid');
  assert.equal(familyCreator('liquid-text-v2'), '@nomadvikas');
  assert.equal(handleText('@nomadvikas'), 'NOMAD VIKAS');
  assert.equal(handleText('@my.handle'), 'MY HANDLE');
});

test('empty / old / junk saves fill in the reference defaults (backward compatible)', () => {
  assert.deepEqual(liquidTextV1Settings({}), LIQUID_V1_DEFAULTS);
  assert.deepEqual(liquidTextV2Settings({}), LIQUID_V2_DEFAULTS);
  const j = liquidTextV1Settings({ liquidTextV1: { textSize: 9999, palette: 'nope', meltOn: 'x', glow: 'a' } as never });
  assert.equal(j.textSize, 250);
  assert.equal(j.palette, LIQUID_V1_DEFAULTS.palette);
  assert.equal(j.meltOn, 'accent');
  assert.equal(j.glow, LIQUID_V1_DEFAULTS.glow);
  const k = liquidTextV2Settings({ liquidTextV2: { dripEvery: -1, font: 'custom:My Font', topText: 'x'.repeat(200) } as never });
  assert.equal(k.dripEvery, 0.4);
  assert.equal(k.font, 'custom:My Font');
  assert.equal(k.topText.length, 64);
  assert.ok(LIQUID_V1_PALETTES.length >= 10 && LIQUID_V2_PALETTES.length >= 10);
  assert.ok(liquidTextV1FontLoads({ animationStyle: 'liquid-text-v1' }).some((f) => f.includes('Playfair')));
  assert.ok(liquidTextV2FontLoads({ animationStyle: 'liquid-text-v2' }).some((f) => f.includes('Liquid Gabarito')));
  assert.deepEqual(liquidTextV2FontLoads({ animationStyle: 'kenn-v1' }), []);
});

test('the nested settings survive the cloud save', () => {
  const style = { ...presetDefaults('liquid-text-v2'), liquidTextV2: { ...LIQUID_V2_DEFAULTS, palette: 'blood' } };
  const out = sanitizeProjectForCloud({ id: 'p', name: 'p', lyrics: [], style, styleSettings: {} } as never, 'u') as unknown as { style: Record<string, unknown> };
  assert.equal((out.style.liquidTextV2 as { palette: string }).palette, 'blood');
});

test('v1 rows split like the reference', () => {
  const rows = (t: string) => liquidV1Rows(W(t), 3).map((r) => r.map((w) => w.text).join(' '));
  assert.deepEqual(rows('WAIT FOR ME TO COME HOME'), ['WAIT FOR ME', 'TO COME HOME']);
  assert.deepEqual(rows('AND IF YOU HURT ME'), ['AND IF YOU', 'HURT ME']);
  assert.deepEqual(rows("THAT'S OKAY BABY,"), ["THAT'S", 'OKAY BABY,']);
  assert.deepEqual(rows('ONLY WORDS BLEED'), ['ONLY WORDS', 'BLEED']);
  assert.deepEqual(rows('LET YOU GO'), ['LET YOU GO']);
  assert.deepEqual(rows('YOU JUST HOLD ME'), ['YOU JUST', 'HOLD ME']);
});

test('v1 alternates white / green lines and melts smoothly after the last word', () => {
  assert.equal(liquidV1IsAccent(0, LIQUID_V1_DEFAULTS), false);
  assert.equal(liquidV1IsAccent(1, LIQUID_V1_DEFAULTS), true);
  assert.equal(liquidV1IsAccent(1, { alternate: false, startAccent: false }), false);
  assert.equal(liquidV1Melt(11, LIQUID_V1_DEFAULTS, 11.1), 0);
  let prev = 0;
  for (let t = 11; t < 13; t += 1 / 60) {
    const m = liquidV1Melt(11, LIQUID_V1_DEFAULTS, t);
    assert.ok(m >= prev - 1e-9 && m - prev < 0.06, `melt jumps at ${t}`);
    prev = m;
  }
  const lines = [L([['WAIT', 4.7], ['FOR', 4.9]], 9.1), L([['AND', 9.6]], 12)];
  assert.equal(liquidV1LineAt(lines, 3, 0.25), null);
  assert.equal(liquidV1LineAt(lines, 5, 0.25)?.index, 0);
  assert.ok((liquidV1LineAt(lines, 9.5, 0.25)?.exit ?? 0) > 0.5);
  assert.equal(liquidV1LineAt(lines, 10, 0.25)?.index, 1);
});

test('v2 drips: reference order, continuous life, a drop that falls faster and faster', () => {
  assert.deepEqual(liquidDripOrder([0.4, 0.15, 0.3, 0.35, 0.15, 0.4]), [0, 5, 3, 2, 4, 1]);
  assert.deepEqual(liquidRows([1, 2, 3, 4, 5], 3), [[1, 2, 3], [4, 5]]);
  const sh = { maxLen: 100, width: 20, goo: 0.55, gravity: 2000, period: 1.6, pinchAt: 0.56 };
  let prevLen = 0;
  for (let u = 0.01; u < 0.555; u += 0.005) {
    const d = dripAt(u, sh);
    assert.ok(d.len >= prevLen - 1e-9, 'the drip only grows while it oozes');
    assert.ok(d.len - prevLen < 4, `drip length jumps at ${u}`);
    assert.equal(d.drop, null);
    prevLen = d.len;
  }
  const a = dripAt(0.6, sh).drop!;
  const b = dripAt(0.7, sh).drop!;
  const c = dripAt(0.8, sh).drop!;
  assert.ok(a && b && c && c.y - b.y > b.y - a.y, 'the drop accelerates');
  assert.ok(Math.abs(a.y - 100) < 30, 'the drop leaves where the bulb was');
  assert.equal(dripAt(1, sh).root, 0);
  const lines = [L([['LIQUID', 0]], 5)];
  assert.equal(liquidLineAt(lines, 1)?.index, 0);
  assert.equal(liquidLineAt(lines, 7), null);
});
