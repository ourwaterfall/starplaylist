import { test } from 'node:test';
import assert from 'node:assert/strict';
import { droppedHeardLines, findUncoveredVocalSpans, isBoundaryDuplicate, linesFromRepair, wordOverlap } from './lyricCoverage';
import { buildAudioChunks, mergeChunkTranscriptionLines, type RawAlignedLine } from './transcriptionPlan';

// a 3:20 song: a sung line every 6 s from 8 s, each 5.4 s long (long lines cross splits)
const SONG = 200;
const truth = Array.from({ length: 31 }, (_, i) => ({ text: `line ${i} la la la`, start: 8 + i * 6, end: 8 + i * 6 + 5.4 }));
const phrases = truth.map((l) => ({ start: l.start, end: l.end }));

/** A model that only returns lines it heard whole inside the part, with part-local times. */
function fakeModel(startSec: number, endSec: number): RawAlignedLine[] {
  return truth.filter((l) => l.start >= startSec && l.end <= endSec).map((l) => ({ text: l.text, start: l.start - startSec, end: l.end - startSec }));
}

function run(overlapSec?: number) {
  const chunks = buildAudioChunks({ durationSec: SONG, estimatedWavBytes: SONG * 32000, maxChunkDurationSec: 55, overlapSec });
  return { chunks, merged: mergeChunkTranscriptionLines(chunks.map((c) => ({ chunk: c, lines: fakeModel(c.startSec, c.endSec) })), SONG) };
}

test('splits: equal parts (no tiny last scrap) that hear 6 s past each edge', () => {
  const { chunks } = run();
  assert.ok(chunks.length >= 4);
  const cores = chunks.map((c) => c.coreEndSec - c.coreStartSec);
  assert.ok(Math.max(...cores) - Math.min(...cores) < 1, `equal cores ${cores}`);
  assert.equal(chunks.at(-1)!.endSec, SONG, 'the last part runs to the very end');
  for (const c of chunks.slice(1)) assert.ok(c.coreStartSec - c.startSec >= 5.9, 'hears 6 s before its core');
});

test('every line of the song survives the splits, none twice (the old 4 s overlap lost lines)', () => {
  const { merged } = run();
  assert.deepEqual(merged.map((l) => l.text), truth.map((l) => l.text));
  const old = run(4).merged;
  assert.ok(old.length < truth.length, `old overlap lost ${truth.length - old.length} lines`);
});

test('a part that came back cut short: the boundary twin keeps the fuller line', () => {
  assert.ok(isBoundaryDuplicate({ text: 'i wanna be your', start: 50, end: 52 }, { text: 'i wanna be your lover', start: 50.2, end: 53 }));
  assert.ok(!isBoundaryDuplicate({ text: 'i wanna be your lover', start: 50, end: 53 }, { text: 'you know i got the code', start: 53.1, end: 56 }));
  const chunks = buildAudioChunks({ durationSec: 120, estimatedWavBytes: 120 * 32000, maxChunkDurationSec: 55 });
  const a = chunks[0];
  const b = chunks[1];
  const edge = a.coreEndSec;
  const merged = mergeChunkTranscriptionLines(
    [
      { chunk: a, lines: [{ text: 'i wanna be your', start: edge - 1 - a.startSec, end: edge + 0.2 - a.startSec }] },
      { chunk: b, lines: [{ text: 'i wanna be your lover', start: edge - 1 - b.startSec, end: edge + 1.5 - b.startSec }] },
    ],
    120
  );
  assert.deepEqual(merged.map((l) => l.text), ['i wanna be your lover']);
});

test('repeats inside one part (a chorus) are kept', () => {
  const c = buildAudioChunks({ durationSec: 30, estimatedWavBytes: 30 * 32000 })[0];
  const merged = mergeChunkTranscriptionLines([{ chunk: c, lines: [{ text: 'oh oh', start: 1, end: 2 }, { text: 'oh oh', start: 3, end: 4 }] }], 30);
  assert.equal(merged.length, 2);
});

test('the lyrics stop before the end: the missing end is found as a gap to fill', () => {
  const heard = truth.filter((l) => l.end < 160); // the AI stopped at 2:40
  const spans = findUncoveredVocalSpans(heard, phrases, SONG);
  assert.ok(spans.length >= 1);
  const last = spans.at(-1)!;
  assert.ok(last.start <= 161 && last.end >= 196, `end gap ${JSON.stringify(last)}`);
  assert.ok(spans.every((s) => s.end - s.start <= 55));
});

test('a verse lost in the middle is found; full coverage and instrumental gaps find nothing', () => {
  const heard = truth.filter((l) => l.start < 60 || l.start > 80);
  const spans = findUncoveredVocalSpans(heard, phrases, SONG);
  assert.equal(spans.length, 1);
  assert.ok(spans[0].start <= 60 && spans[0].end >= 80);
  assert.deepEqual(findUncoveredVocalSpans(truth, phrases, SONG), []);
  // no singing in the gap: nothing to fill
  assert.deepEqual(findUncoveredVocalSpans(heard, phrases.filter((p) => p.start < 60 || p.start > 80), SONG), []);
});

test('filling a gap: lines heard again land on the song timeline, no duplicates of what is already there', () => {
  const span = { start: 157, end: 200 };
  const again = fakeModel(span.start, span.end);
  const existing = truth.filter((l) => l.end < 160);
  const added = linesFromRepair(again, span, existing, SONG);
  const all = [...existing, ...added].sort((a, b) => Number(a.start) - Number(b.start));
  assert.deepEqual(all.map((l) => l.text), truth.map((l) => l.text));
  assert.ok(Math.abs(Number(added.at(-1)!.start) - truth.at(-1)!.start) < 1e-9);
});

test('a later step that dropped heard lines: they are found to put back; reworded lines are not', () => {
  const final = truth.slice(0, 40).map((l, i) => (i === 3 ? { ...l, text: 'line 3 la la laa' } : l));
  const lost = droppedHeardLines(final, truth);
  assert.deepEqual(lost.map((l) => l.text), truth.slice(40).map((l) => l.text));
  assert.ok(wordOverlap('line 3 la la la', 'line 3 la la laa') >= 0.6);
});
