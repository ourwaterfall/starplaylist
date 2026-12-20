import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyIndexedWordTimes,
  applyLrcAnchors,
  backingVocalFlags,
  collapseElongation,
  detectTimeUnitScale,
  distributeBySyllables,
  enforceTimingConstraints,
  estimateSyllables,
  fitLrcToClip,
  isHeldSpelling,
  keepMonotonicWordTimes,
  selectChunkWordIndices,
  lineSimilarity,
  lineStartMatch,
  looksEvenlySpaced,
  matchTokenSequences,
  parseSyncedLrc,
  planAudioChunks,
  repairAlignedLines,
  stitchIndexedChunks,
  type SyncLine,
} from './syncCore.ts';

const allWords = (lines: SyncLine[]) => lines.flatMap((l) => l.words);
function assertValidTiming(lines: SyncLine[], dur: number, minW = 0.06) {
  const ws = allWords(lines);
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    assert.ok(Number.isFinite(w.start) && Number.isFinite(w.end), `finite ${w.text}`);
    assert.ok(w.start >= 0 && w.end <= dur + 1e-9, `inside song ${w.text} ${w.start}-${w.end}`);
    assert.ok(w.end - w.start >= minW - 1e-3, `min duration ${w.text} ${w.end - w.start}`);
    if (i > 0) assert.ok(w.start >= ws[i - 1].end - 1e-9, `no overlap ${ws[i - 1].text}->${w.text}`);
  }
}

test('estimateSyllables: common English lyric words', () => {
  const cases: Array<[string, number]> = [
    ['the', 1], ['life', 1], ['fire', 1], ['baby', 2], ['little', 2], ['wanted', 2], ['named', 1], ['comes', 1],
    ['places', 2], ['beautiful', 3], ['being', 2], ['going', 2], ['saying', 2], ["didn't", 2], ["wouldn't", 2],
    ["can't", 1], ["ain't", 1], ['nothing', 2], ['flashlight', 2], ['hundred', 2], ['inside', 2], ['become', 2],
    ['imagination', 5], ['dinosaur', 3], ['everything', 3], ["you're", 1], ["I'm", 1], ['yesterday', 3],
    ['tonight', 2], ['forget', 2], ['world', 1], ['party', 2], ['around', 2], ['sweet', 1], ['stuck', 1],
  ];
  const wrong = cases.filter(([w, n]) => estimateSyllables(w) !== n);
  assert.ok(wrong.length <= 2, `too many misses: ${wrong.map(([w, n]) => `${w}=${estimateSyllables(w)}≠${n}`).join(', ')}`);
});

test('estimateSyllables: elongations, stutters, numbers, punctuation', () => {
  assert.equal(estimateSyllables('OOOHHHH'), 1);
  assert.equal(estimateSyllables('MEEEEE'), 1);
  assert.equal(estimateSyllables('be-beez'), 2);
  assert.equal(estimateSyllables('ayy-ayy'), 2);
  assert.ok(estimateSyllables('3012') >= 3);
  assert.equal(estimateSyllables('life,'), 1);
  assert.equal(estimateSyllables(''), 1);
  assert.equal(collapseElongation('Bringgg').base, 'bring');
  assert.ok(isHeldSpelling('TOOOO'));
  assert.ok(!isHeldSpelling('too'));
});

test('distributeBySyllables: longer words get more time, exact span, monotonic, punctuation pause', () => {
  const ws = distributeBySyllables(['I', 'imagination', 'be'], 10, 12);
  assert.equal(ws[0].start, 10);
  assert.equal(ws[2].end, 12);
  assert.ok(ws[1].end - ws[1].start > (ws[0].end - ws[0].start) * 3);
  for (let i = 1; i < ws.length; i++) assert.ok(ws[i].start >= ws[i - 1].end - 1e-9);
  const p = distributeBySyllables(['stop,', 'go'], 0, 1);
  assert.ok(p[1].start - p[0].end > 0.01, 'comma leaves a breath');
});

test('enforceTimingConstraints: fixes overlaps, negative/NaN durations, order, bounds', () => {
  const lines: SyncLine[] = [
    { text: 'a b c', start: 0, end: 1, words: [
      { text: 'a', start: -0.5, end: 0.2 },
      { text: 'b', start: 0.1, end: 0.05 },
      { text: 'c', start: NaN, end: NaN },
    ] },
    { text: 'd e', start: 0.5, end: 2, words: [
      { text: 'd', start: 0.15, end: 0.9 },
      { text: 'e', start: 9.9, end: 14 },
    ] },
  ];
  const out = enforceTimingConstraints(lines, { durationSec: 10 });
  assertValidTiming(out, 10);
  assert.equal(out[0].start, out[0].words[0].start);
  assert.equal(out[1].end, out[1].words[1].end);
  assert.deepEqual(allWords(out).map((w) => w.text), ['a', 'b', 'c', 'd', 'e']);
});

test('enforceTimingConstraints: squeezes words that run past the end of the song', () => {
  const words = Array.from({ length: 5 }, (_, i) => ({ text: `w${i}`, start: 9.95, end: 9.99 }));
  const out = enforceTimingConstraints([{ text: 'w0 w1 w2 w3 w4', start: 9.95, end: 10, words }], { durationSec: 10 });
  assertValidTiming(out, 10);
});

test('detectTimeUnitScale + repair: milliseconds are converted to seconds', () => {
  assert.equal(detectTimeUnitScale([1200, 5400, 9000], 12), 0.001);
  assert.equal(detectTimeUnitScale([1.2, 5.4, 9], 12), 1);
  const { lines, report } = repairAlignedLines(
    [{ text: 'hello there', start: 1000, end: 2000, words: [{ text: 'hello', start: 1000, end: 1400 }, { text: 'there', start: 1500, end: 2000 }] }],
    12
  );
  assert.equal(report.unitScale, 0.001);
  assert.equal(lines[0].words[0].start, 1);
  assert.equal(lines[0].words[1].start, 1.5);
});

test('repairAlignedLines: words always equal the line tokens; misspelt/missing/extra/out-of-order handled', () => {
  const { lines, report } = repairAlignedLines(
    [
      // out of chronological order + string numbers + mm:ss
      { text: 'second line here', start: '0:05.0', end: '0:06.5', words: [
        { text: 'second', start: '5.0', end: '5.4' },
        { text: 'lines', start: 5.5, end: 5.9 }, // misspelt -> still matched by prefix
        // "here" missing -> interpolated
      ] },
      { text: "I can't wake up", start: 1, end: 3, words: [
        { text: 'I', start: 1, end: 1.2 },
        { text: 'cant', start: 1.3, end: 1.6 },
        { text: 'wake', start: 2.6, end: 2.8 }, // out of order vs next
        { text: 'up', start: 1.9, end: 2.2 },
        { text: 'extra', start: 2.9, end: 3 }, // not in the text -> dropped
      ] },
    ],
    10
  );
  // Lines keep the order the model wrote them in (a backwards time is a timestamp error and is
  // re-placed), so the song's text order can never be scrambled by one bad timestamp.
  assert.deepEqual(lines.map((l) => l.text), ['second line here', "I can't wake up"]);
  assert.deepEqual(lines[1].words.map((w) => w.text), ['I', "can't", 'wake', 'up']);
  assert.deepEqual(lines[0].words.map((w) => w.text), ['second', 'line', 'here']);
  assert.ok(report.wordsInterpolated >= 1);
  assert.ok(report.wordsReordered >= 1);
  assert.equal(report.linesRetimed, 1);
  assert.ok(lines[0].confidence[2] < 1, 'interpolated word has lower confidence');
  assert.ok(lines[0].end <= lines[1].start + 1e-9, 'still monotonic');
  assertValidTiming(lines, 10);
});

test('repairAlignedLines: words far outside their line are ignored, lines missing times are interpolated', () => {
  const { lines } = repairAlignedLines(
    [
      { text: 'one two', start: 1, end: 2, words: [{ text: 'one', start: 1, end: 1.4 }, { text: 'two', start: 40, end: 41 }] },
      { text: 'no times at all' },
      { text: 'three four', start: 6, end: 7 },
    ],
    60
  );
  assert.equal(lines.length, 3);
  assert.ok(lines[0].words[1].start < 3, 'hallucinated far time dropped');
  assert.ok(lines[1].start >= lines[0].end && lines[1].end <= lines[2].start + 1e-9);
  assertValidTiming(lines, 60);
});

test('repairAlignedLines: flags evenly spaced (guessed) lines', () => {
  const words = 'a b c d e'.split(' ').map((t, i) => ({ text: t, start: 1 + i * 0.4, end: 1.38 + i * 0.4 }));
  const { lines } = repairAlignedLines([{ text: 'a b c d e', start: 1, end: 3, words }], 5);
  assert.equal(lines[0].evenlySpaced, true);
  assert.ok(looksEvenlySpaced([0, 0.4, 0.8, 1.2]));
  assert.ok(!looksEvenlySpaced([0, 0.2, 0.9, 1.0]));
});

test('repairAlignedLines: garbage input never throws', () => {
  for (const bad of [null, undefined, 42, 'x', [null], [{ words: 'nope' }], [{ text: '   ' }]]) {
    const { lines } = repairAlignedLines(bad as unknown, 10);
    assert.ok(Array.isArray(lines));
  }
});

test('matchTokenSequences + lineSimilarity + backing vocal flags', () => {
  assert.deepEqual(matchTokenSequences(['wake', 'me', 'up'], ['wake', 'me', 'up', 'inside']), [0, 1, 2, -1]);
  assert.ok(lineSimilarity("I can't wake up", 'i cant wake up') > 0.99);
  assert.ok(lineSimilarity('bring me to life', 'save me from the nothing') < 0.5);
  assert.deepEqual(backingVocalFlags(['LIFE', '[wake', 'me', 'up]', 'now']), [false, true, true, true, false]);
});

test('lineStartMatch: a phrase that begins a longer LRC line matches; a middle piece does not', () => {
  assert.ok(lineStartMatch('i got all i need', 'I got all I need when I got you and I') >= 0.75);
  assert.equal(lineStartMatch('when i got', 'I got all I need when I got you and I'), 0);
  assert.equal(lineStartMatch('oh', 'oh what a night it was'), 0);
});

test('planAudioChunks: overlapping 60 s chunks, short audio is one chunk', () => {
  assert.equal(planAudioChunks(30).length, 1);
  const p = planAudioChunks(200, 60, 6);
  assert.equal(p[0].startSec, 0);
  assert.equal(p[p.length - 1].endSec, 200);
  for (let i = 1; i < p.length; i++) assert.ok(p[i].startSec < p[i - 1].endSec, 'chunks overlap');
});

test('stitchIndexedChunks: overlap words come from the chunk where they sit furthest from an edge', () => {
  const plans = [{ index: 0, startSec: 0, endSec: 60 }, { index: 1, startSec: 54, endSec: 114 }];
  const times = stitchIndexedChunks(
    [
      { plan: plans[0], words: [{ i: 0, s: 1000, e: 1500 }, { i: 1, s: 58000, e: 58500 }] },
      { plan: plans[1], words: [{ i: 1, s: 4100, e: 4600 }, { i: 2, s: 20000, e: 20400 }, { i: 99, s: 1, e: 2 }] },
    ],
    3,
    114
  );
  assert.deepEqual(times[0], { start: 1, end: 1.5 });
  assert.equal(times[1]?.start, 58.1); // from chunk 1 (4.1 s from its edge vs 2 s in chunk 0)
  assert.equal(times[2]?.start, 74);
});

test('stitchIndexedChunks: a model that answered in seconds is detected', () => {
  const times = stitchIndexedChunks([{ plan: { index: 0, startSec: 0, endSec: 20 }, words: [{ i: 0, s: 2.5, e: 3 }, { i: 1, s: 4, e: 4.5 }] }], 2, 20);
  assert.equal(times[0]?.start, 2.5);
});

test('applyIndexedWordTimes: maps by index, interpolates missing words, keeps ids', () => {
  const { lines } = applyIndexedWordTimes(
    [{ id: 'a1', text: 'one two three', start: 0, end: 3 }, { id: 'b2', text: 'four five', start: 4, end: 6 }],
    [{ start: 0.5, end: 0.9 }, null, { start: 1.8, end: 2.2 }, { start: 4.2, end: 4.6 }, { start: 5, end: 5.6 }],
    10
  );
  assert.equal(lines[0].id, 'a1');
  assert.equal(lines[1].id, 'b2');
  assert.ok(lines[0].words[1].start >= 0.9 && lines[0].words[1].end <= 1.8 + 1e-9);
  assertValidTiming(lines, 10);
});

test('parseSyncedLrc: multiple tags, offset, empty end markers, sorted', () => {
  const e = parseSyncedLrc('[ar:x]\n[offset:+500]\n[00:12.50][01:02.00] chorus line\n[00:05.10] first\n[00:08.00]\n');
  assert.deepEqual(e.map((x) => x.text), ['first', '', 'chorus line', 'chorus line']);
  assert.ok(Math.abs(e[0].time - 4.6) < 1e-9);
});

const LRC = parseSyncedLrc([
  '[00:10.00] intro words nobody sings here',
  '[00:47.30] I got all I need',
  '[00:49.10] when I got you and I',
  '[00:51.40] I look around me and see the sweet life',
  '[00:55.00] stuck in the dark but you are my flashlight',
  '[00:59.00]',
].join('\n'));

test('fitLrcToClip: finds a snippet that starts mid-song (offset only)', () => {
  const clip = [
    { text: 'i got all i need', start: 2.42 },
    { text: 'when i got you and i', start: 4.15 },
    { text: 'i look around me and see the sweet life', start: 6.5 },
  ];
  const fit = fitLrcToClip(clip, LRC);
  assert.ok(fit);
  assert.equal(fit!.scale, 1);
  assert.ok(Math.abs(fit!.offset - -44.9) < 0.1, `offset ${fit!.offset}`);
  assert.deepEqual(fit!.lineToEntry, [1, 2, 3]);
});

test('fitLrcToClip: sped-up edit (1.25x) is fitted with a scale', () => {
  const t0 = 47.3;
  const clip = [47.3, 49.1, 51.4, 55.0].map((t, i) => ({
    text: LRC[i + 1].text,
    start: 1 + (t - t0) / 1.25,
  }));
  const fit = fitLrcToClip(clip, LRC);
  assert.ok(fit);
  assert.ok(Math.abs(fit!.scale - 0.8) < 0.01, `scale ${fit!.scale}`);
});

test('fitLrcToClip: unrelated lyrics give null', () => {
  assert.equal(fitLrcToClip([{ text: 'bring me to life', start: 1 }, { text: 'wake me up inside', start: 4 }], LRC), null);
});

test('applyLrcAnchors: moves a line onto its human start, keeps word rhythm, never overlaps', () => {
  const lines: SyncLine[] = [
    { text: 'i got all i need', start: 2.8, end: 4, words: 'i got all i need'.split(' ').map((t, i) => ({ text: t, start: 2.8 + i * 0.25, end: 2.8 + i * 0.25 + 0.2 })) },
    { text: 'when i got you and i', start: 4.5, end: 6, words: 'when i got you and i'.split(' ').map((t, i) => ({ text: t, start: 4.5 + i * 0.2, end: 4.5 + i * 0.2 + 0.15 })) },
  ];
  const clip = lines.map((l) => ({ text: l.text, start: l.start }));
  const fit = fitLrcToClip(clip, LRC, { maxResidualSec: 0.6 })!;
  assert.ok(fit);
  const out = applyLrcAnchors(lines, LRC, fit, 20);
  const gap0 = lines[0].words[1].start - lines[0].words[0].start;
  const gap1 = out[0].words[1].start - out[0].words[0].start;
  assert.ok(Math.abs(gap0 - gap1) < 0.002, 'rhythm kept');
  assertValidTiming(out, 20);
});

test('keepMonotonicWordTimes: a word placed in the wrong chorus is dropped, not followed', () => {
  const t = (s: number) => ({ start: s, end: s + 0.3 });
  const times = [t(1), t(2), t(95), t(3), null, t(4), t(5)];
  const { times: out, dropped } = keepMonotonicWordTimes(times);
  assert.equal(dropped, 1);
  assert.equal(out[2], null);
  assert.deepEqual(out.filter(Boolean).map((x) => x!.start), [1, 2, 3, 4, 5]);
  assert.equal(out[4], null);
  // Ties are fine; nothing to drop.
  assert.equal(keepMonotonicWordTimes([t(1), t(1), t(2)]).dropped, 0);
  assert.equal(keepMonotonicWordTimes([]).dropped, 0);
});

test('applyIndexedWordTimes: an out-of-place word no longer reorders lines', () => {
  const lines = [
    { id: 'a', text: 'one two', start: 1, end: 2 },
    { id: 'b', text: 'three four', start: 3, end: 4 },
    { id: 'c', text: 'five six', start: 5, end: 6 },
  ];
  const t = (s: number) => ({ start: s, end: s + 0.3 });
  // "three" was pinned 50 s later (a repeat of the line elsewhere in the song).
  const { lines: out } = applyIndexedWordTimes(lines, [t(1), t(1.5), t(53), t(3.5), t(5), t(5.5)], 60);
  assert.deepEqual(out.map((l) => l.text), ['one two', 'three four', 'five six']);
  assert.deepEqual(out.map((l) => l.id), ['a', 'b', 'c']);
  assert.ok(out[1].words[0].start >= 2.9 && out[1].words[0].start < 3.3, `three at ${out[1].words[0].start}`);
  assert.ok(out[1].words[0].end - out[1].words[0].start > 0.2, 'three not crushed');
  assertValidTiming(out, 60);
});

test('selectChunkWordIndices: only words of lines near the chunk; unusable timing asks for all', () => {
  const lines = [
    { start: 5, end: 8 },
    { start: 40, end: 44 },
    { start: 70, end: 74 },
    { start: 130, end: 135 },
  ];
  const lineOf = [0, 0, 1, 1, 2, 2, 3, 3];
  assert.deepEqual(selectChunkWordIndices(lines, lineOf, { index: 0, startSec: 0, endSec: 60 }, 8), [0, 1, 2, 3]);
  assert.deepEqual(selectChunkWordIndices(lines, lineOf, { index: 1, startSec: 54, endSec: 114 }, 8), [4, 5]);
  assert.deepEqual(selectChunkWordIndices(lines, lineOf, { index: 2, startSec: 108, endSec: 168 }, 8), [6, 7]);
  assert.equal(selectChunkWordIndices(lines.map(() => ({ start: 0, end: 0 })), lineOf, { index: 0, startSec: 0, endSec: 60 }), null);
  assert.equal(selectChunkWordIndices([{ start: NaN, end: 1 }], [0], { index: 0, startSec: 0, endSec: 60 }), null);
  assert.equal(selectChunkWordIndices(lines, lineOf, { index: 5, startSec: 300, endSec: 360 }), null);
  const backwards = [{ start: 100, end: 101 }, { start: 10, end: 11 }, { start: 5, end: 6 }, { start: 1, end: 2 }];
  assert.equal(selectChunkWordIndices(backwards, [0, 1, 2, 3], { index: 0, startSec: 0, endSec: 60 }), null);
});

test('repairAlignedLines: hallucinated lines after the audio ends are dropped, not crushed', () => {
  const raw = [
    { text: 'first line here', start: 10, end: 13 },
    { text: 'second line here', start: 20, end: 23 },
    { text: 'third line here', start: 50, end: 54 },
    { text: 'last real line', start: 56, end: 59 },
    { text: 'ghost line one', start: 75, end: 78 },
  ];
  const { lines, report } = repairAlignedLines(raw, 60);
  assert.equal(report.linesDroppedPastEnd, 1);
  assert.deepEqual(lines.map((l) => l.text), ['first line here', 'second line here', 'third line here', 'last real line']);
  assert.ok(lines[3].start >= 55.9, `last line kept its time ${lines[3].start}`);
  assertValidTiming(lines, 60);
  // Most lines past the end: the timeline is wrong, keep every line.
  const shifted = raw.map((l) => ({ ...l, start: l.start + 40, end: l.end + 40 }));
  const kept = repairAlignedLines(shifted, 60);
  assert.equal(kept.report.linesDroppedPastEnd, 0);
  assert.equal(kept.lines.length, 5);
});

test('repairAlignedLines: exact duplicate lines are dropped; real repeats and known lyrics kept', () => {
  const raw = [
    { text: 'Hold on', start: 5, end: 6 },
    { text: 'hold on!', start: 5.01, end: 6 },
    { text: 'Hold on', start: 7, end: 8 },
  ];
  const { lines, report } = repairAlignedLines(raw, 30);
  assert.equal(report.duplicateLinesDropped, 1);
  assert.equal(lines.length, 2);
  const kept = repairAlignedLines(raw, 30, { keepAllLines: true });
  assert.equal(kept.lines.length, 3);
});
