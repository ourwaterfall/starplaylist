import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMATION_STYLES } from '../data/presets';
import { STYLE_FAMILIES } from '../data/styleLibrary';
import { presetDefaults } from './styleSettings';
import { DHAN_PALETTES, buildDhanPlan, dhanColors, dhanLetterPlay, dhanScreenAt, dhanSettings } from './dhanStyle';
import type { LyricLine } from '../types/studio';

const line = (text: string, start: number, per = 0.3): LyricLine =>
  ({ id: `l${start}`, text, start, end: start + text.split(' ').length * per, words: text.split(' ').map((w, i) => ({ text: w, start: start + i * per, end: start + (i + 1) * per })) }) as unknown as LyricLine;

test('dhan lyrics v1 is registered with its own settings and 30+ colour combos', () => {
  assert.ok(ANIMATION_STYLES.some((p) => p.id === 'dhanlyrics-v1'));
  assert.ok(STYLE_FAMILIES.some((f) => f.styles.some((s) => s.id === 'dhanlyrics-v1')));
  assert.equal(presetDefaults('dhanlyrics-v1').animationStyle, 'dhanlyrics-v1');
  assert.ok(DHAN_PALETTES.length >= 30);
  assert.equal(new Set(DHAN_PALETTES.map((p) => p.id)).size, DHAN_PALETTES.length);
  assert.deepEqual(dhanColors(dhanSettings(null)), { a: '#640000', b: '#140000' }, 'the reference reds by default');
  assert.deepEqual(dhanColors(dhanSettings({ dhan: { palette: 'custom', a: '#112233', b: '#000000' } })), { a: '#112233', b: '#000000' });
});

test('one-word lines go giant, long lines build small, a repeated line comes back in CAPS on the other colour', () => {
  const s = { ...dhanSettings(null), stack: 0, scatter: 0 };
  const plan = buildDhanPlan([line('night', 0.5), line("i'mma fight a man tonight", 2), line("i'mma fight a man tonight", 5)], s, 10);
  assert.equal(plan.screens[0].kind, 'giant');
  const small = plan.screens.filter((x) => x.kind === 'small');
  assert.equal(small.length, 10, 'one screen per word, both lines');
  const first = small.filter((x) => x.line === 1);
  const again = small.filter((x) => x.line === 2);
  assert.ok(first.every((x) => !x.upper) && again.every((x) => x.upper));
  assert.notEqual(first[0].bright, again[0].bright);
  // screens never leave a hole while a line is held
  for (let t = 0.5; t < 7; t += 0.05) assert.ok(dhanScreenAt(plan, t) >= 0);
});

test('a held giant word plays with its letters (MAN -> A -> MA -> A -> AN), a quick one does not', () => {
  const seq = [0.6, 0.9, 1.2, 1.5].map((a) => {
    const p = dhanLetterPlay('MAN', a, 3);
    return 'MAN'.slice(p.from, p.to);
  });
  assert.deepEqual(seq, ['A', 'MA', 'A', 'AN']);
  assert.deepEqual(dhanLetterPlay('NIGHT', 0.8, 0.4), { from: 0, to: 5, step: 0 });
});

test('settings are clamped and old / bad values fall back', () => {
  const s = dhanSettings({ dhan: { palette: 'nope', textSize: 9999, grain: -5, a: 'red' } as never });
  assert.equal(s.palette, 'blood');
  assert.equal(s.textSize, 220);
  assert.equal(s.grain, 0);
  assert.equal(s.a, '#640000');
});
