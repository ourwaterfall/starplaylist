import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignLinesToVocals,
  analyzeVocalActivity,
  guaranteeDisplayable,
  looksEvenlySpacedLines,
  robustTimeFit,
  spreadWordsOverSegments,
} from './vocalAlign.ts';
import { finalizeSyncedLines } from './syncPipeline.ts';
import { corruptPriors, synthSong, type PriorScenario, type SynthSong } from './__fixtures__/synthSong.ts';

function assertDisplayable(lines: Array<{ text: string; start: number; end: number }>, texts: string[], dur: number) {
  assert.equal(lines.length, texts.length, 'every line is kept');
  lines.forEach((l, i) => {
    assert.equal(l.text, texts[i], `line ${i} keeps its text and order`);
    assert.ok(Number.isFinite(l.start) && Number.isFinite(l.end), `line ${i} finite`);
    assert.ok(l.start >= 0 && l.end <= dur + 1e-6, `line ${i} inside the song (${l.start}..${l.end})`);
    assert.ok(l.start < l.end, `line ${i} start < end`);
    if (i > 0) assert.ok(l.start >= lines[i - 1].end - 1e-6, `line ${i} does not overlap the previous one`);
  });
}

function rawFromPriors(song: SynthSong, priors: number[]) {
  return song.lines.map((l, i) => ({
    text: l.text,
    start: Number.isFinite(priors[i]) ? priors[i] : undefined,
    end: Number.isFinite(priors[i]) ? priors[i] + (l.end - l.start) : undefined,
  }));
}

const song = synthSong({ seed: 11, lineCount: 14, introSec: 14, vocalGain: 1 });
const vocal = analyzeVocalActivity([song.left, song.right], song.sampleRate);
const truth = song.lines.map((l) => l.start);

test('analyzeVocalActivity: finds the sung regions and nothing in the long intro is mostly silent', () => {
  assert.ok(vocal.units.length > song.lines.length, 'units cut finer than lines');
  // Every true line start has a unit start near it.
  const hits = truth.filter((t) => vocal.units.some((u) => Math.abs(u.start - t) < 0.15)).length;
  assert.ok(hits >= truth.length - 1, `line starts found: ${hits}/${truth.length}`);
});

for (const scenario of ['exact', 'drift10', 'offset+3', 'offset-3', 'drift10_offset-3', 'missing30', 'jitter1s', 'none'] as PriorScenario[]) {
  test(`finalizeSyncedLines + audio align recovers line starts from bad AI times: ${scenario}`, () => {
    const raw = rawFromPriors(song, corruptPriors(truth, scenario, 9));
    const res = finalizeSyncedLines({ rawLines: raw, durationSec: song.durationSec, revealLeadMs: 0, vocal });
    assertDisplayable(res.lines, song.lines.map((l) => l.text), song.durationSec);
    assert.equal(res.report.audioAlign?.applied, true);
    const err = res.lines.map((l, i) => Math.abs(l.start - truth[i]));
    const mean = err.reduce((s, v) => s + v, 0) / err.length;
    const within = err.filter((e) => e <= 0.3).length / err.length;
    assert.ok(mean < 0.3, `mean error ${mean.toFixed(3)} s`);
    assert.ok(within >= 0.85, `within 0.3 s: ${(within * 100).toFixed(0)} %`);
  });
}

test('garbage (shuffled / evenly spread) AI times never drop or reorder lines', () => {
  for (const sc of ['shuffled', 'even', 'random'] as PriorScenario[]) {
    const raw = rawFromPriors(song, corruptPriors(truth, sc, 3));
    const res = finalizeSyncedLines({ rawLines: raw, durationSec: song.durationSec, revealLeadMs: 40, vocal });
    assertDisplayable(res.lines, song.lines.map((l) => l.text), song.durationSec);
  }
});

test('alignLinesToVocals: silence (no vocals) leaves the lines alone', () => {
  const sr = 16000;
  const silent = new Float32Array(sr * 30);
  const act = analyzeVocalActivity([silent], sr);
  const lines = [
    { text: 'a b c', start: 1, end: 2, words: [] },
    { text: 'd e f', start: 3, end: 4, words: [] },
  ];
  const res = alignLinesToVocals(lines, act, { durationSec: 30 });
  assert.equal(res.report.applied, false);
  assert.equal(res.lines, lines);
});

test('LRCLIB-anchored lines stay near their anchors', () => {
  const lines = song.lines.map((l) => ({ text: l.text, start: l.start + 0.15, end: l.end, words: [] }));
  const res = alignLinesToVocals(lines, vocal, { durationSec: song.durationSec, anchored: lines.map(() => true) });
  res.lines.forEach((l, i) => assert.ok(Math.abs(l.start - truth[i]) < 0.4, `line ${i}: ${l.start} vs ${truth[i]}`));
});

test('guaranteeDisplayable: NaN, overlaps, past-the-end and crowded lines all stay visible in order', () => {
  const dur = 10;
  const input = [
    { text: 'a', start: NaN, end: NaN },
    { text: 'b', start: 3, end: 2 },
    { text: 'c', start: 2.5, end: 9 },
    { text: 'd', start: 12, end: 15 },
    { text: 'e', start: 30, end: 31 },
  ];
  const out = guaranteeDisplayable(input, dur);
  assertDisplayable(out, ['a', 'b', 'c', 'd', 'e'], dur);
  out.forEach((l) => assert.ok(l.end - l.start >= 0.3 - 1e-6, `${l.text} visible ${l.end - l.start}`));
  // More lines than the song has room for: squeezed, but still every line has start < end.
  const many = Array.from({ length: 100 }, (_, i) => ({ text: `l${i}`, start: 4.9, end: 5 }));
  assertDisplayable(guaranteeDisplayable(many, 5), many.map((l) => l.text), 5);
});

test('spreadWordsOverSegments: words land inside the voiced segments, in order', () => {
  const words = spreadWordsOverSegments('hold me closer tonight', [
    [10, 10.6],
    [11.5, 12.4],
  ]);
  assert.equal(words.length, 4);
  assert.equal(words[0].start, 10);
  for (let i = 1; i < words.length; i++) assert.ok(words[i].start >= words[i - 1].end - 1e-9);
  assert.ok(words[words.length - 1].end <= 12.4 + 1e-9);
  // Some word starts on the second phrase (snapped to its start).
  assert.ok(words.some((w) => w.start === 11.5));
});

test('robustTimeFit / looksEvenlySpacedLines', () => {
  const prior = [10, 20, 30, 40, 50, 60];
  const audio = prior.map((t) => t * 0.9 + 2);
  audio[3] = 5; // outlier
  const fit = robustTimeFit(prior, audio);
  assert.ok(fit && Math.abs(fit.scale - 0.9) < 0.01 && Math.abs(fit.offset - 2) < 0.1);
  assert.equal(looksEvenlySpacedLines([0, 5, 10, 15, 20, 25, 30]), true);
  assert.equal(looksEvenlySpacedLines([0, 3, 10, 12, 20, 27, 30]), false);
});
