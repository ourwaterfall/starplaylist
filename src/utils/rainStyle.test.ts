import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMATION_STYLES } from '../data/presets';
import { STYLE_FAMILIES } from '../data/styleLibrary';
import { presetDefaults } from './styleSettings';
import {
  buildRainPlan,
  rainCircleR,
  rainFillIndex,
  rainGlitch,
  rainLineIsBig,
  rainLineText,
  rainScreenAt,
  rainSettings,
  rainStretchCount,
  rainSyllables,
  rainWrap,
} from './rainStyle';
import type { LyricLine } from '../types/studio';

function line(text: string, start: number, per = 0.35): LyricLine {
  const ws = text.split(' ').map((w, i) => ({ text: w, start: start + i * per, end: start + (i + 1) * per }));
  return { id: `l${start}`, text, start, end: start + ws.length * per, words: ws } as unknown as LyricLine;
}

test('rainlyrics v1 is registered and its knobs live in one field', () => {
  assert.ok(ANIMATION_STYLES.some((p) => p.id === 'rainlyrics-v1'));
  assert.ok(STYLE_FAMILIES.some((f) => f.styles.some((s) => s.id === 'rainlyrics-v1')));
  const d = presetDefaults('rainlyrics-v1');
  assert.equal(d.animationStyle, 'rainlyrics-v1');
  assert.ok(Object.keys(d).length < 80);
  const s = rainSettings(d);
  assert.equal(s.palette, 'navy');
  assert.equal(rainSettings({ rain: { glitch: 900, palette: 'nope' } } as never).glitch, 100);
  assert.equal(rainSettings({ rain: { palette: 'nope' } } as never).palette, 'navy');
});

test('the colour swaps on every word; long lines build small, short or CAPS lines go giant', () => {
  const s = { ...rainSettings(null), giantTail: 0 };
  const plan = buildRainPlan([line('the winner takes it', 0.5), line('ALL', 2.2, 1.0), line('so the winner', 5.5)], s, 20);
  const words = plan.screens.filter((x) => x.kind === 'line' || x.kind === 'big');
  for (let i = 1; i < plan.screens.length; i++) assert.notEqual(plan.screens[i].light, plan.screens[i - 1].light);
  assert.deepEqual(words.map((x) => x.kind), ['line', 'line', 'line', 'line', 'big', 'line', 'line', 'line']);
  assert.ok(rainLineIsBig([{ text: 'TAKES', start: 0, end: 1 }, { text: 'IT', start: 1, end: 2 }, { text: 'ALL', start: 2, end: 3 }], 'TAKES IT ALL', s));
  assert.ok(plan.screens.some((x) => x.kind === 'notes'), '♪♪♪ fills the gap');
  // a held last word of a longer line lands giant ("she was a FAIRY")
  const tail = buildRainPlan([line('she was a', 0, 0.3), { ...line('she was a fairy', 3, 0.3), words: [...line('she was a', 3, 0.3).words!, { text: 'fairy', start: 3.9, end: 4.8 }] } as never], s, 10);
  assert.equal(tail.screens.filter((x) => x.kind === 'big').length, 1);
  // a circle keeps growing over the words after it
  const circ = buildRainPlan([line('one two three four five six', 0, 0.3)], { ...s, circles: 100 }, 5);
  const cs = circ.screens.filter((x) => x.circle);
  assert.ok(cs.length >= 2 && cs[1].circleStart === cs[0].circleStart);
  const i = rainScreenAt(plan, 0.6);
  assert.equal(plan.screens[i].kind, 'line');
  assert.equal(rainScreenAt(plan, 0.1), -1);
});

test('a word being sung shows its first half with "~", then the whole word', () => {
  const sc = { words: [{ text: 'so', start: 0, end: 0.4 }, { text: 'winner', start: 0.4, end: 1.4 }], word: 1 };
  assert.equal(rainLineText(sc, 0.5, true), 'so win~');
  assert.equal(rainLineText(sc, 1.0, true), 'so winner');
  assert.equal(rainLineText(sc, 0.5, false), 'so winner');
  assert.deepEqual(rainWrap('a bb ccc dddd', 7, (x) => x.length), ['a bb', 'ccc', 'dddd']);
});

test('giant words: syllable fill, stretched held letters, circle growth, glitch frames', () => {
  assert.deepEqual(rainSyllables('FAIRY'), ['FAI', 'RY']);
  assert.equal(rainSyllables('EXTRAORDINARY').join(''), 'EXTRAORDINARY');
  assert.equal(rainFillIndex({ start: 0, end: 1 }, 0.1, 2), 0);
  assert.equal(rainFillIndex({ start: 0, end: 1 }, 0.7, 2), 1);
  assert.equal(rainFillIndex({ start: 0, end: 1 }, 1.2, 2), -1);
  assert.equal(rainStretchCount({ start: 0 }, 0.1), 0);
  assert.ok(rainStretchCount({ start: 0 }, 2) > 10);
  assert.ok(rainCircleR(0.1) < rainCircleR(0.6) && rainCircleR(0.6) < rainCircleR(2));
  const s = rainSettings(null);
  let n = 0;
  for (let w = 0; w < 200; w++) if (rainGlitch({ start: 0, end: 1, line: 1, word: w, kind: 'line' }, 0.01, s) > 0) n++;
  assert.ok(n > 60 && n < 160, `some words glitch on landing (${n})`);
  assert.equal(rainGlitch({ start: 0, end: 1, line: 1, word: 3, kind: 'line' }, 0.5, s), 0, 'only on the landing frames');
  assert.equal(rainGlitch({ start: 0, end: 1, line: 1, word: 3, kind: 'line' }, 0.01, { ...s, glitch: 0 }), 0);
});
