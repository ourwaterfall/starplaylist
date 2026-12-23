/**
 * "Syllables count as beats" (2026-12 request): in styles that invert / swap colours on every word,
 * a word that comes in by syllables flips on each syllable step too.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyWordFinisher, invertBeatIndex, typingSchedule } from './wordFinisher';
import { buildNatPlan, natFlipCount, NATLUS_DEFAULTS, natSyllableDelay } from './natlusStyle';
import { buildRiri3Plan, riri3Settings } from './riri3Style';

const line = (id: string, words: Array<[string, number, number]>): LyricLine =>
  ({ id, text: words.map((w) => w[0]).join(' '), start: words[0][1], end: words[words.length - 1][2], words: words.map(([text, start, end]) => ({ text, start, end })) }) as unknown as LyricLine;

const LYR = [line('a', [['you', 1, 1.3], ['remember', 1.3, 2.2], ['me', 2.2, 2.5]]), line('b', [['together', 3, 4]])];
const typing = { finisher: { mode: 'typing', symbol: '-', custom: '', keepMark: false } } as unknown as LyricStyleConfig;

test('without syllable typing the beat is the plain global word index (old behaviour)', () => {
  assert.equal(invertBeatIndex(LYR, 0, 0, 1.1, null), 0);
  assert.equal(invertBeatIndex(LYR, 0, 2, 2.3, null), 2);
  assert.equal(invertBeatIndex(LYR, 1, 0, 3.1, null), 3);
});

test('with syllable typing every syllable step is its own beat (so it flips the invert)', () => {
  const sched = typingSchedule('remember', 1.3, 2.2, '-')!;
  assert.ok(sched.times.length >= 2, 'remember types in steps');
  const shown = (t: number) => applyWordFinisher(LYR, t, typing);
  const at = (t: number, wi: number) => invertBeatIndex(shown(t), 0, wi, t, typing);
  const first = at(sched.times[0] + 0.01, 1);
  const second = at(sched.times[1] + 0.01, 1);
  assert.equal(second, first + 1, 'second syllable = next beat');
  assert.notEqual(first % 2, second % 2, 'colour flips on the syllable');
  // the next word continues after all the steps of the typed word
  const meBeat = at(2.3, 2);
  assert.equal(meBeat, 1 + sched.times.length);
  // and the next line after that
  assert.equal(invertBeatIndex(shown(3.01), 1, 0, 3.01, typing), 2 + sched.times.length);
});

test('natlusmd / evx "Invert by: Word": a word split into syllables flips again on its second chunk', () => {
  const base = { ...NATLUS_DEFAULTS, invertBy: 'word' as const, autoInvert: true, dots: false };
  const ls = [line('x', [['go', 1, 1.3], ['courtney', 1.4, 2.4]])];
  const withSyl = buildNatPlan(ls, { ...base, syllables: true });
  const without = buildNatPlan(ls, { ...base, syllables: false });
  assert.equal(withSyl.flips.length, without.flips.length + 1);
  const t2 = 1.4 + natSyllableDelay('courtney', 1.4, 2.4);
  assert.ok(t2 > 1.4 + 0.2 - 1e-9 && t2 <= 2.4 - 0.2 + 1e-9, 'second chunk inside the word');
  assert.ok(withSyl.flips.some((f) => Math.abs(f - t2) < 1e-6));
  assert.notEqual(natFlipCount(withSyl, t2 - 0.01) % 2, natFlipCount(withSyl, t2 + 0.01) % 2);
  // per line (the reference) is unchanged
  assert.deepEqual(buildNatPlan(ls, { ...base, invertBy: 'line', syllables: true }).flips, buildNatPlan(ls, { ...base, invertBy: 'line', syllables: false }).flips);
});

test('riri v3 colour swaps: each syllable step of a typed word swaps too', () => {
  const s = riri3Settings({ riri3: { videoMode: 'never', glitch: 'off', idleFlipSec: 0 } } as never);
  const ls = [line('r', [['remember', 1, 2], ['me', 2, 2.4]])];
  const plain = buildRiri3Plan(ls, s, 5);
  const steps = (text: string, start: number, end: number) => typingSchedule(text, start, end, '-')?.times.slice(1) ?? [];
  const syl = buildRiri3Plan(ls, s, 5, steps);
  assert.equal(syl.flips.length, plain.flips.length + steps('remember', 1, 2).length);
});
