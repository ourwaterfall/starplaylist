/**
 * natlusmd + evxlyrics "Auto invert" switch and "Invert by" (Line / Word, evx also Line + breaths).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { presetDefaults } from './styleSettings';
import { buildNatPlan, natBgLight, natlusSettings, NATLUS_DEFAULTS } from './natlusStyle';
import { buildEvxPlan, evxBgLight, evxSettings, EVX_DEFAULTS } from './evxStyle';
import { effectsFor, readPath, setEffect } from './styleEffects';

const W = (text: string, start: number, per: number, gapAt = -1): LyricLine => {
  let t = start;
  const words = text.split(' ').map((w, i) => {
    if (i === gapAt) t += 0.3;
    const o = { text: w, start: t, end: t + per * 0.9 };
    t += per;
    return o;
  });
  return { id: text, text, start, end: t + 0.3, words } as unknown as LyricLine;
};

// two lines, 4 + 3 words, a breath before "deserve", nothing long enough for "..."
const LINES = [W('i feel like you deserve me', 1, 0.3, 3), W('whatever you want i', 3.4, 0.35)];
const wordStarts = LINES.flatMap((l) => (l.words ?? []).map((w) => w.start));
const near = (flips: number[], x: number, tol = 1e-6) => flips.some((f) => Math.abs(f - x) <= tol);

test('saves without the new fields keep the old timing (auto invert on; natlusmd by line, evx line + breaths)', () => {
  const n = natlusSettings({ natlus: { v: 4, palette: 'plum' } } as unknown as LyricStyleConfig);
  assert.equal(n.autoInvert, true);
  assert.equal(n.invertBy, 'line');
  const e = evxSettings({ evx: { v: 6, palette: 'rose' } } as unknown as LyricStyleConfig);
  assert.equal(e.autoInvert, true);
  assert.equal(e.invertBy, 'auto');
  assert.equal(NATLUS_DEFAULTS.invertBy, 'line');
  assert.equal(EVX_DEFAULTS.invertBy, 'auto');
  // bad values fall back
  assert.equal(natlusSettings({ natlus: { invertBy: 'beat', autoInvert: 'yes' } } as unknown as LyricStyleConfig).invertBy, 'line');
  assert.equal(evxSettings({ evx: { invertBy: 7 } } as unknown as LyricStyleConfig).invertBy, 'auto');
  // the default plan is the exact plan the old code made (no autoInvert / invertBy passed at all)
  const s = natlusSettings(null);
  const legacy = { startLight: s.startLight, dots: s.dots, gapMin: s.gapMin, gapFlipSec: s.gapFlipSec, flipLeadMs: s.flipLeadMs };
  assert.deepEqual(buildNatPlan(LINES, s, 8).flips, buildNatPlan(LINES, legacy, 8).flips);
  const es = evxSettings(null);
  const { autoInvert: _a, invertBy: _b, ...evxLegacy } = es;
  assert.deepEqual(buildEvxPlan(LINES, es, 8).flips, buildEvxPlan(LINES, evxLegacy, 8).flips);
});

test('natlusmd Line: one flip per lyric line, flipLeadMs ahead of its first word', () => {
  const s = { ...natlusSettings(null), invertBy: 'line' as const, dots: false };
  const plan = buildNatPlan(LINES, s, 8);
  assert.equal(plan.flips.length, 2);
  assert.ok(near(plan.flips, 1 - 0.05));
  assert.ok(near(plan.flips, 3.4 - 0.05));
});

test('natlusmd Word: a flip on every word, flipLeadMs ahead (clamped to half the gap), colour alternates each word', () => {
  const s = { ...natlusSettings(null), invertBy: 'word' as const, dots: false, flipLeadMs: 50 };
  const plan = buildNatPlan(LINES, s, 8);
  assert.equal(plan.flips.length, wordStarts.length);
  for (const ws of wordStarts) assert.ok(near(plan.flips, ws - 0.05), `flip before word at ${ws}`);
  // each word lands on the other colour from the word before
  let prev: boolean | null = null;
  for (const ws of wordStarts) {
    const light = natBgLight(plan, ws + 0.01);
    if (prev !== null) assert.notEqual(light, prev, `word at ${ws} flips`);
    prev = light;
  }
  // the first word still lands on the chosen start colour
  assert.equal(natBgLight(plan, 1.01), s.startLight);
  // a big lead never reaches back past half the time since the previous word
  const big = buildNatPlan(LINES, { ...s, flipLeadMs: 500 }, 8);
  for (let i = 1; i < wordStarts.length; i++) {
    const half = (wordStarts[i] - wordStarts[i - 1]) / 2;
    assert.ok(near(big.flips, wordStarts[i] - Math.min(0.5, half)), `clamped lead at ${wordStarts[i]}`);
  }
});

test('Word: words sharing a start flip once (no one-frame flash)', () => {
  const l = { id: 'x', text: 'a b c', start: 1, end: 3, words: [{ text: 'a', start: 1, end: 1.5 }, { text: 'b', start: 1, end: 1.5 }, { text: 'c', start: 2, end: 3 }] } as unknown as LyricLine;
  const plan = buildNatPlan([l], { ...natlusSettings(null), invertBy: 'word', dots: false }, 4);
  assert.equal(plan.flips.length, 2);
  for (let i = 1; i < plan.flips.length; i++) assert.ok(plan.flips[i] - plan.flips[i - 1] >= 1 / 60);
});

test('Auto invert off: the background never flips (not even in "..." gaps)', () => {
  const lines = [W('i feel like', 1, 0.3), W('you deserve me', 9, 0.3)];
  for (const invertBy of ['line', 'word'] as const) {
    const s = { ...natlusSettings(null), autoInvert: false, invertBy };
    const plan = buildNatPlan(lines, s, 14);
    assert.equal(plan.flips.length, 0);
    for (let t = 0; t < 14; t += 0.25) assert.equal(natBgLight(plan, t), s.startLight);
  }
  const e = buildEvxPlan(lines, { ...evxSettings(null), autoInvert: false, gapFlipSec: 1 }, 14);
  assert.equal(e.flips.length, 0);
  // with it on, the gap does flip (control)
  assert.ok(buildNatPlan(lines, natlusSettings(null), 14).flips.length > 2);
});

test('evxlyrics: Line + breaths adds word flips in long lines, Line drops them, Word flips on every word', () => {
  const base = { ...evxSettings(null), dots: false };
  const auto = buildEvxPlan(LINES, { ...base, invertBy: 'auto' }, 8);
  const line = buildEvxPlan(LINES, { ...base, invertBy: 'line' }, 8);
  const word = buildEvxPlan(LINES, { ...base, invertBy: 'word' }, 8);
  assert.equal(line.flips.length, 2);
  assert.ok(auto.flips.length > line.flips.length, 'breath flip inside the long line');
  assert.ok(auto.flips.length < word.flips.length);
  assert.equal(word.flips.length, wordStarts.length);
  for (const ws of wordStarts) assert.ok(near(word.flips, ws - 0.04), `evx flip 40 ms before ${ws}`);
  // midFlipSec only matters for Line + breaths
  assert.deepEqual(buildEvxPlan(LINES, { ...base, invertBy: 'word', midFlipSec: 0 }, 8).flips, word.flips);
  // flips land before the word, so a flickering first word already flickers on its new colour
  for (const ws of wordStarts) {
    const before = evxBgLight(word, ws - 0.045);
    const at = evxBgLight(word, ws);
    assert.notEqual(before, at);
  }
});

test('Effects card: Auto invert switch for both styles, off then on gives the reference back', () => {
  for (const id of ['natlusmd-v1', 'evxlyrics-v1'] as const) {
    const e = effectsFor(id).find((x) => x.id === 'invert');
    assert.ok(e, `${id} has an Auto invert switch`);
    const d = presetDefaults(id);
    const path = e!.parts[0].path;
    assert.equal(readPath(d, path), true);
    const mem = new Map();
    const off = setEffect(d, e!, false, mem);
    assert.equal(readPath(off, path), false);
    // Invert by is kept while it is off
    const key = id === 'natlusmd-v1' ? 'natlus.invertBy' : 'evx.invertBy';
    assert.equal(readPath(off, key), readPath(d, key));
    assert.equal(readPath(setEffect(off, e!, true, mem), path), true);
  }
});
