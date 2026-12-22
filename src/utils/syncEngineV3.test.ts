import test from 'node:test';
import assert from 'node:assert/strict';
import type { VocalAnalysis } from './audioRefine';
import { finalizeSyncV3, heardSpeedConsistent, plausibleVsAi, polishLines, scoreAgainstAudio } from './syncEngineV3';
import { finalizeSyncedLines } from './syncPipeline';
import type { LyricLine } from '../types/studio';

// A song at its original tempo: 6 lines, 4 words each, a line every 4 s from 40 s.
const SONG = Array.from({ length: 6 }, (_, i) => ({ time: 40 + i * 4, text: `alpha${i} bravo${i} charlie${i} delta${i}` }));
const lrc = (entries: Array<{ time: number; text: string }>) => entries.map((e) => `[${String(Math.floor(e.time / 60)).padStart(2, '0')}:${(e.time % 60).toFixed(2).padStart(5, '0')}] ${e.text}`).join('\n');
const SPEED = 1.25; // the upload is sped up 1.25x; the clip starts at song 40 s
const truth = SONG.map((e) => {
  const s = (e.time - 40) / SPEED + 1;
  return { text: e.text, words: e.text.split(' ').map((t, k) => ({ text: t, start: s + k * 0.5, end: s + k * 0.5 + 0.4 })), start: s, end: s + 1.9 };
});
const DUR = 22;

/** Vocal energy: 1 while a truth word is sung, 0.1 otherwise (10 ms hop). */
function analysisFor(lines: typeof truth): VocalAnalysis {
  const hop = 0.01;
  const energy = new Float32Array(Math.ceil(DUR / hop));
  energy.fill(0.1);
  for (const l of lines) for (const w of l.words) for (let f = Math.floor(w.start / hop); f < Math.ceil(w.end / hop); f++) energy[f] = 1;
  return { durationSec: DUR, hopSec: hop, energy, activeThreshold: 0.5, onsets: [] };
}
const A = analysisFor(truth);
const meanErr = (lines: LyricLine[]) => {
  const got = lines.flatMap((l) => l.words);
  const want = truth.flatMap((l) => l.words);
  let s = 0;
  let n = 0;
  for (const w of want) {
    const g = got.find((x) => x.text === w.text);
    if (g) {
      s += Math.abs(g.start - w.start);
      n++;
    }
  }
  return s / Math.max(1, n);
};

test('audio agreement: right timing scores far above a timing placed at the wrong tempo', () => {
  const wrong = truth.map((l) => ({ ...l, start: 1 + (l.start - 1) * SPEED, words: l.words.map((w) => ({ ...w, start: 1 + (w.start - 1) * SPEED, end: 1 + (w.end - 1) * SPEED })) }));
  const good = scoreAgainstAudio(truth, A, DUR);
  const bad = scoreAgainstAudio(wrong, A, DUR);
  assert.ok(good.score > bad.score + 0.3, `${good.score} vs ${bad.score}`);
  assert.ok(good.lineOnsets > 0.5);
});

test('the post-PR-94 failure: AI times right, AI says 1.0x on a sped-up clip -> v3 keeps the AI timing (old pipeline moved every line)', () => {
  const params = { rawLines: truth, durationSec: DUR, lrclib: { syncedLyrics: lrc(SONG) }, speedHint: 1, analysis: A, revealLeadMs: 0 };
  const old = finalizeSyncedLines(params);
  const v3 = finalizeSyncV3(params);
  assert.ok(meanErr(old.lines) > 1, `old error ${meanErr(old.lines)}`);
  assert.ok(meanErr(v3.lines) < 0.1, `v3 error ${meanErr(v3.lines)}`);
  assert.equal(v3.report.v3.engine, 'v3');
  assert.ok(v3.report.v3.warnings.some((w) => /disagrees/.test(w)));
  assert.ok(v3.report.v3.confidence > 0.6);
});

test('AI times at the original tempo and no speed heard: the audio picks the right speed', () => {
  const stretched = truth.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w, start: 1 + (w.start - 1) * SPEED, end: 1 + (w.start - 1) * SPEED + 0.4 })) }));
  const v3 = finalizeSyncV3({ rawLines: stretched, durationSec: DUR, lrclib: { syncedLyrics: lrc(SONG) }, speedHint: 1, analysis: A, revealLeadMs: 0 });
  assert.ok(meanErr(v3.lines) < 0.35, `v3 error ${meanErr(v3.lines)} via ${v3.report.v3.candidate}`);
  assert.ok(Math.abs((v3.report.v3.speed ?? 1) - SPEED) < 0.08);
});

test('no audio: the pre-v3 behaviour for a heard speed-up is kept', () => {
  const stretched = truth.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w, start: 1 + (w.start - 1) * SPEED, end: 1 + (w.start - 1) * SPEED + 0.4 })) }));
  const p = { rawLines: stretched, durationSec: DUR, lrclib: { syncedLyrics: lrc(SONG) }, speedHint: SPEED, analysis: null, revealLeadMs: 0 };
  assert.deepEqual(finalizeSyncV3(p).lines.map((l) => +l.start.toFixed(3)), finalizeSyncedLines(p).lines.map((l) => +l.start.toFixed(3)));
});

test('heard speed vs the AI line times', () => {
  assert.equal(heardSpeedConsistent(truth, lrc(SONG), 1), false);
  assert.equal(heardSpeedConsistent(truth, lrc(SONG), SPEED), true);
});

test('plausibility: a whole-clip shift or a reordering is not a tempo fix', () => {
  assert.equal(plausibleVsAi(truth, truth).ok, true);
  const shifted = truth.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w, start: w.start + 1.5 })) }));
  assert.equal(plausibleVsAi(shifted, truth).ok, false);
  const stretched = truth.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w, start: 1 + (w.start - 1) * 1.25 })) }));
  assert.equal(plausibleVsAi(stretched, truth).ok, true);
});

test('polish: monotonic, min / max word durations, no overlapping lines, inside the clip', () => {
  const messy = [
    { id: 'a', text: 'a b c', start: 1, end: 9, words: [{ text: 'a', start: 1, end: 9 }, { text: 'b', start: 1.01, end: 1.02 }, { text: 'c', start: 0.9, end: 1.1 }] },
    { id: 'b', text: 'd e', start: 2, end: 30, words: [{ text: 'd', start: 2, end: 2.5 }, { text: 'e', start: 29.99, end: 30 }] },
  ] as unknown as LyricLine[];
  const out = polishLines(messy, 30);
  const ws = out.flatMap((l) => l.words);
  for (let i = 1; i < ws.length; i++) assert.ok(ws[i].start >= ws[i - 1].start, 'monotonic');
  for (const l of out) for (let i = 1; i < l.words.length; i++) assert.ok(l.words[i].start - l.words[i - 1].start >= 0.06 - 1e-9, 'min duration');
  for (const w of ws) assert.ok(w.end - w.start <= 4 + 1e-9 && w.end <= 30 && w.end >= w.start, 'max duration / clip end');
  assert.ok(out[0].end <= out[1].start + 1e-9, 'no overlap');
});

test('garbage AI output never throws and reports no lines', () => {
  for (const raw of [null, [], 'nope', [{ text: '', words: [] }]]) {
    const r = finalizeSyncV3({ rawLines: raw, durationSec: 10, analysis: A });
    assert.ok(Array.isArray(r.lines));
    assert.equal(r.report.v3.engine, 'v3');
  }
});

test('polish 2026-12-22: a line starts with its first sung word (never on screen before the voice)', () => {
  const early = [{ id: 'a', text: 'put on a smile', start: 0.4, end: 2.2, words: [{ text: 'put', start: 1, end: 1.2 }, { text: 'on', start: 1.3, end: 1.5 }, { text: 'a', start: 1.6, end: 1.7 }, { text: 'smile', start: 1.8, end: 2.2 }] }] as unknown as LyricLine[];
  const out = polishLines(early, 10);
  assert.equal(out[0].start, 1);
  for (let i = 1; i < out[0].words.length; i++) assert.ok(out[0].words[i].start >= out[0].words[i - 1].start);
});
