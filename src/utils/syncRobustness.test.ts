/**
 * Regression tests for "some lyrics don't show up at their time / off sync / off beat".
 * Each test feeds realistic fake model output (3-4 min songs, repeated choruses, mm:ss strings,
 * chunk-relative times, missing word times) through the real pipeline functions.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyIndexedWordTimes,
  applyLrcAnchors,
  fitLrcToClip,
  holdLinesUntilNext,
  parseSyncedLrc,
  parseTimeValue,
  repairAlignedLines,
  selectChunkWordIndices,
  stitchIndexedChunks,
  type SyncLine,
} from './syncCore';
import { mergeChunkTranscriptionLines, type AudioChunkSpec } from './transcriptionPlan';
import { findActiveLyric, normalizeLyricLines, normalizeWordTimings } from './lyrics';
import { finalizeSyncedLines, isFullSongAtNormalSpeed } from './syncPipeline';

/* ------------------------------------------------------------------------------------------ */
/* A fake 3:30 song                                                                            */
/* ------------------------------------------------------------------------------------------ */

const VERSE = ['Walking down the empty street tonight', 'Every light is fading out of sight', 'I keep on calling but you never write', 'Still I hear your voice inside my head'];
const CHORUS = ['Hold me closer', 'Hold me closer now', 'Never let me go', 'Never let me go'];
const BRIDGE = ['And if the morning never comes', 'I will be waiting where the river runs', 'Counting every second on my thumbs'];

/** The true sung timeline (about 3:20, 46 lines): intro 12 s, verses, choruses, a bridge, an 8 s break. */
function trueSong(): Array<{ text: string; start: number; end: number }> {
  const out: Array<{ text: string; start: number; end: number }> = [];
  let t = 12;
  const sing = (lines: string[], len = 3.2, gap = 0.6) => {
    for (const text of lines) {
      out.push({ text, start: t, end: t + len });
      t += len + gap;
    }
  };
  sing([...VERSE, ...VERSE.map((l) => `${l} oh`)], 3.8, 0.9);
  sing(CHORUS, 2.4, 0.4);
  t += 4;
  sing([...VERSE.map((l) => l.replace('tonight', 'again')), ...VERSE.map((l) => `${l} yeah`)], 3.8, 0.9);
  sing(CHORUS, 2.4, 0.4);
  sing([...BRIDGE, ...BRIDGE], 4.2, 1.0);
  t += 8; // instrumental break
  sing(CHORUS, 2.4, 0.4);
  sing(CHORUS, 2.4, 0.4);
  sing(CHORUS, 2.4, 0.4);
  sing(CHORUS, 2.4, 0.4);
  return out;
}
const DURATION = Math.ceil(trueSong()[trueSong().length - 1].end + 3);

function withWords(l: { text: string; start: number; end: number }, map: (v: number) => unknown = (v) => v) {
  const toks = l.text.split(' ');
  const step = (l.end - l.start) / toks.length;
  return {
    text: l.text,
    start: map(l.start),
    end: map(l.end),
    words: toks.map((w, i) => ({ text: w, start: map(l.start + i * step * 1.03 + (i % 2) * 0.05), end: map(l.start + (i + 0.85) * step) })),
  };
}

function assertPlayable(lines: Array<{ text: string; start: number; end: number; words: Array<{ start: number; end: number }> }>, dur: number) {
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    assert.ok(Number.isFinite(l.start) && Number.isFinite(l.end), `line ${i} finite`);
    assert.ok(l.end - l.start >= 0.2, `line ${i} "${l.text}" visible (span ${l.end - l.start})`);
    assert.ok(l.start >= 0 && l.end <= dur + 1e-6, `line ${i} inside the song`);
    if (i > 0) assert.ok(l.start >= lines[i - 1].start, `line ${i} in order`);
    for (const w of l.words) {
      assert.ok(w.end > w.start, `word in line ${i} has a positive span`);
      assert.ok(w.start >= l.start - 1e-6 && w.end <= l.end + 1e-6, `word inside line ${i}`);
    }
  }
}

/* ------------------------------------------------------------------------------------------ */
/* Lines missing                                                                               */
/* ------------------------------------------------------------------------------------------ */

test('a timeline that drifts 6 % long keeps every line (last lines are not dropped as "past the end")', () => {
  const truth = trueSong();
  const raw = truth.map((l) => withWords({ ...l, start: l.start * 1.06, end: l.end * 1.06 }));
  assert.ok(raw.filter((l) => (l.start as number) > DURATION).length >= 2, 'fixture has lines past the end');
  const { lines, report } = repairAlignedLines(raw, DURATION);
  assert.equal(lines.length, truth.length, 'no line dropped');
  assert.equal(report.linesDroppedPastEnd, 0);
  assert.ok((report.timelineScale ?? 1) < 1);
  assertPlayable(lines, DURATION);
  // Compressing back removes most of the drift (it was proportional).
  const before = truth[truth.length - 1].start * 0.06;
  const lastErr = Math.abs(lines[lines.length - 1].start - truth[truth.length - 1].start);
  assert.ok(lastErr < before * 0.5, `last line drift reduced from ${before.toFixed(1)} s to ${lastErr.toFixed(2)} s`);
});

test('unknown duration (0 / NaN) never drops or clamps a 4-minute song to a guessed 180 s', () => {
  const raw = Array.from({ length: 50 }, (_, i) => ({ text: `line number ${i} here`, start: 10 + i * 4.5, end: 13 + i * 4.5 }));
  for (const d of [NaN, 0]) {
    const { lines } = repairAlignedLines(raw, d);
    assert.equal(lines.length, 50);
    assert.ok(Math.abs(lines[49].start - (10 + 49 * 4.5)) < 0.01, 'late lines keep their time');
  }
});

test('repeated choruses (same text, different moments) are all kept', () => {
  const truth = trueSong();
  const { lines } = repairAlignedLines(truth.map((l) => withWords(l)), DURATION);
  const count = (t: string) => lines.filter((l) => l.text === t).length;
  assert.equal(count('Hold me closer'), 6);
  assert.equal(count('Never let me go'), 12);
});

test('one wrong timestamp no longer moves a line to the wrong place (order kept, line visible)', () => {
  const truth = trueSong().slice(0, 12);
  const raw = truth.map((l) => withWords(l));
  // The model wrote 3.0 instead of 33.0 for line 7 (and its words).
  const bad = raw[7];
  const delta = 30;
  raw[7] = { ...bad, start: (bad.start as number) - delta, end: (bad.end as number) - delta, words: bad.words.map((w) => ({ ...w, start: (w.start as number) - delta, end: (w.end as number) - delta })) };
  const { lines, report } = repairAlignedLines(raw, DURATION);
  assert.deepEqual(lines.map((l) => l.text), truth.map((l) => l.text));
  assert.equal(report.linesRetimed, 1);
  assert.ok(lines[7].start >= lines[6].end - 1e-6 && lines[7].end <= lines[8].start + 1e-6);
  assert.ok(lines[7].end - lines[7].start > 0.5);
  assertPlayable(lines, DURATION);
});

test('merge of chunked results keeps a repeated hook inside one chunk (only seam copies are merged)', () => {
  const chunks: AudioChunkSpec[] = [
    { index: 0, startSec: 0, endSec: 122, coreStartSec: 0, coreEndSec: 120, durationSec: 122 },
    { index: 1, startSec: 118, endSec: 210, coreStartSec: 120, coreEndSec: 210, durationSec: 92 },
  ];
  const merged = mergeChunkTranscriptionLines(
    [
      {
        chunk: chunks[0],
        lines: [
          { text: 'I want it', start: 10, end: 11.2 },
          { text: 'I want it, I want it', start: 11.3, end: 13 },
          { text: 'I want it', start: 13.1, end: 14 },
          { text: 'Never let me go', start: 116, end: 118 },
          { text: 'Never let me go', start: 118.4, end: 120.5 },
        ],
      },
      {
        chunk: chunks[1],
        lines: [
          // chunk-relative: 0.4 s into chunk 2 = 118.4 s, the same line heard at the seam
          { text: 'Never let me go', start: 0.4, end: 2.5 },
          { text: 'Hold me closer', start: 4, end: 6 },
        ],
      },
    ],
    DURATION
  );
  assert.deepEqual(merged.map((l) => l.text), ['I want it', 'I want it, I want it', 'I want it', 'Never let me go', 'Never let me go', 'Hold me closer']);
  assert.equal(merged[5].start, 122, 'chunk-relative 4 s + chunk start 118 s');
});

test('merge: words without times are not stacked on the line start (and none are lost)', () => {
  const chunk: AudioChunkSpec = { index: 0, startSec: 0, endSec: 60, coreStartSec: 0, coreEndSec: 60, durationSec: 60 };
  const merged = mergeChunkTranscriptionLines(
    [{ chunk, lines: [{ text: 'hold me closer now', start: 20, end: 22, words: [
      { text: 'hold', start: 20, end: 20.4 },
      { text: 'me' },
      { text: 'closer' },
      { text: 'now', start: 21.4, end: 22 },
    ] }] }],
    60
  );
  const lines = normalizeLyricLines(merged as never, 60);
  const ws = lines[0].words;
  assert.deepEqual(ws.map((w) => w.text), ['hold', 'me', 'closer', 'now']);
  assert.ok(ws[1].start > 20.3 && ws[2].start > ws[1].start && ws[2].start < 21.4, 'missing words placed between neighbours');
  assert.ok(ws.every((w) => w.end - w.start >= 0.1), 'no crushed word');
});

test('normalizeWordTimings keeps untimed words and never lets an overlong word push the rest late', () => {
  const ws = normalizeWordTimings('a b c d', 10, 14, [
    { text: 'a', start: 10, end: 11.5 }, // runs into b
    { text: 'b', start: 11, end: 12 },
    { text: 'c', start: NaN, end: NaN },
    { text: 'd', start: 13, end: 14 },
  ]);
  assert.deepEqual(ws.map((w) => w.text), ['a', 'b', 'c', 'd']);
  assert.equal(ws[1].start, 11, 'b starts when sung, not when a was said to end');
  assert.equal(ws[3].start, 13);
});

/* ------------------------------------------------------------------------------------------ */
/* Timestamp formats                                                                           */
/* ------------------------------------------------------------------------------------------ */

test('parseTimeValue reads the formats models actually write', () => {
  assert.equal(parseTimeValue(65.3), 65.3);
  assert.equal(parseTimeValue('65.3'), 65.3);
  assert.equal(parseTimeValue('65,3'), 65.3);
  assert.equal(parseTimeValue('65.3s'), 65.3);
  assert.equal(parseTimeValue('65300ms'), 65.3);
  assert.equal(parseTimeValue('1:05.3'), 65.3);
  assert.equal(parseTimeValue('01:05.300'), 65.3);
  assert.equal(parseTimeValue('0:01:05.3'), 65.3);
  assert.ok(Math.abs(parseTimeValue('1m05.3s') - 65.3) < 1e-9);
  assert.ok(Math.abs(parseTimeValue('[01:05.30]') - 65.3) < 1e-9);
  assert.ok(Number.isNaN(parseTimeValue('soon')));
});

test('a whole song answered as "mm:ss.xx" strings lands at the right seconds', () => {
  const truth = trueSong();
  const mmss = (v: number) => `${Math.floor(v / 60)}:${(v % 60).toFixed(2).padStart(5, '0')}`;
  const { lines } = repairAlignedLines(truth.map((l) => withWords(l, mmss)), DURATION);
  assert.equal(lines.length, truth.length);
  lines.forEach((l, i) => assert.ok(Math.abs(l.start - truth[i].start) < 0.1, `line ${i}`));
});

test('minutes.seconds written as decimals (1.05 = 65 s) is detected and converted', () => {
  const truth = trueSong();
  const mdot = (v: number) => Math.floor(v / 60) + Math.round(v % 60) / 100;
  const { lines, report } = repairAlignedLines(truth.map((l) => ({ text: l.text, start: mdot(l.start), end: mdot(l.end) })), DURATION);
  assert.equal(report.timeFormat, 'minsec');
  lines.forEach((l, i) => assert.ok(Math.abs(l.start - truth[i].start) < 1, `line ${i}: ${l.start} vs ${truth[i].start}`));
});

test('milliseconds are still detected', () => {
  const truth = trueSong();
  const { lines, report } = repairAlignedLines(truth.map((l) => withWords(l, (v) => Math.round(v * 1000))), DURATION);
  assert.equal(report.timeFormat, 'ms');
  lines.forEach((l, i) => assert.ok(Math.abs(l.start - truth[i].start) < 0.1));
});

/* ------------------------------------------------------------------------------------------ */
/* Chunked word sync                                                                           */
/* ------------------------------------------------------------------------------------------ */

test('chunk word times in seconds with one outlier are not divided by 1000 (whole chunk crushed)', () => {
  const plan = { index: 1, startSec: 54, endSec: 114 };
  const words = Array.from({ length: 30 }, (_, k) => ({ i: k, s: 2 + k * 1.5, e: 2.9 + k * 1.5 }));
  words[29] = { i: 29, s: 75, e: 76 }; // one bogus value past the chunk end
  const times = stitchIndexedChunks([{ plan, words }], 30, 210);
  assert.ok(Math.abs((times[0]?.start ?? 0) - 56) < 0.01, 'chunk-relative 2 s -> absolute 56 s');
  assert.ok(Math.abs((times[10]?.start ?? 0) - 71) < 0.01);
  assert.equal(times[29], null, 'the outlier alone is ignored');
});

test('chunk word times in ms and as "m:ss" strings both convert to absolute seconds', () => {
  const plan = { index: 2, startSec: 108, endSec: 168 };
  const ms = stitchIndexedChunks([{ plan, words: [{ i: 0, s: 1500, e: 1900 }, { i: 1, s: 30500, e: 31000 }, { i: 2, s: 50000, e: 50400 }] }], 3, 210);
  assert.equal(ms[0]?.start, 109.5);
  assert.equal(ms[1]?.start, 138.5);
  const str = stitchIndexedChunks([{ plan, words: [{ i: 0, s: '0:01.50', e: '0:01.90' }, { i: 1, s: '0:30.50', e: '0:31.00' }] }], 2, 210);
  assert.equal(str[1]?.start, 138.5);
});

test('a chunk answered in song time instead of chunk time is shifted back, not thrown away', () => {
  const plan = { index: 2, startSec: 108, endSec: 168 };
  const words = Array.from({ length: 10 }, (_, k) => ({ i: k, s: 110 + k * 5, e: 111 + k * 5 }));
  const times = stitchIndexedChunks([{ plan, words }], 10, 210);
  assert.equal(times[0]?.start, 110);
  assert.equal(times[9]?.start, 155);
});

test('word-list window tolerates line-level drift of 15 s', () => {
  // Line-level pass put the chorus 15 s late; its words are really sung inside chunk 0.
  const lines = [{ start: 20, end: 24 }, { start: 75, end: 79 }, { start: 140, end: 144 }];
  const sel = selectChunkWordIndices(lines, [0, 0, 1, 1, 2, 2], { index: 0, startSec: 0, endSec: 60 });
  assert.deepEqual(sel, [0, 1, 2, 3]);
});

test('a line the word pass missed is re-placed between its timed neighbours, not left at a drifted time', () => {
  const lines = [
    { text: 'one two three', start: 20, end: 22 },
    { text: 'four five six', start: 40, end: 43 }, // line-level pass drifted +14 s
    { text: 'seven eight nine', start: 44, end: 46 },
  ];
  const times = [
    { start: 10, end: 10.5 }, { start: 10.6, end: 11 }, { start: 11.1, end: 12 },
    null, null, null,
    { start: 30, end: 30.4 }, { start: 30.5, end: 31 }, { start: 31.1, end: 32 },
  ];
  const { lines: out } = applyIndexedWordTimes(lines, times, 210);
  assert.deepEqual(out.map((l) => l.text), lines.map((l) => l.text));
  assert.ok(out[1].start >= out[0].end - 1e-6 && out[1].end <= out[2].start + 1e-6, `line 2 between: ${out[1].start}-${out[1].end}`);
  assert.ok(out[1].end - out[1].start > 1, 'line 2 has real room, not crushed');
});

/* ------------------------------------------------------------------------------------------ */
/* Playback                                                                                    */
/* ------------------------------------------------------------------------------------------ */

test('lines stay on screen until the next line in short gaps, clear in real breaks', () => {
  const lines = [
    { text: 'a', start: 10, end: 12 },
    { text: 'b', start: 13.2, end: 15 }, // 1.2 s gap -> held
    { text: 'c', start: 21, end: 23 }, // 6 s gap -> real break
  ];
  const held = holdLinesUntilNext(lines, { durationSec: 60 });
  assert.equal(held[0].end, 13.2);
  assert.ok(held[1].end > 15 && held[1].end < 16);
  const asLyric = normalizeLyricLines(held as never, 60);
  assert.equal(findActiveLyric(asLyric, 12.6).line?.text, 'a', 'no blank between a and b');
  assert.equal(findActiveLyric(asLyric, 18).line, null, 'instrumental break clears');
});

test('full pipeline: realistic 3:30 song, partial word times, drift past the end -> every line playable', () => {
  const truth = trueSong();
  const raw = truth.map((l, i) => {
    const w = withWords({ ...l, start: l.start * 1.05, end: l.end * 1.05 }, (v) => Number(v.toFixed(2)));
    // every third line lost its word times
    return i % 3 === 0 ? { ...w, words: w.words.map((x) => ({ text: x.text })) } : w;
  });
  const res = finalizeSyncedLines({ rawLines: raw, durationSec: DURATION, revealLeadMs: 40 });
  assert.equal(res.lines.length, truth.length, 'no line disappears');
  assertPlayable(res.lines, DURATION);
  for (let i = 0; i < res.lines.length; i++) {
    const l = res.lines[i];
    const mid = (l.start + l.end) / 2;
    assert.equal(findActiveLyric(res.lines, mid).lineIndex, i, `line ${i} shows at its own time`);
    assert.equal(l.words.length, l.text.split(' ').length, `line ${i} keeps all its words`);
    if (i > 0) {
      const gap = l.start - res.lines[i - 1].end;
      assert.ok(gap < 1e-6 || gap > 2, `no short blink between line ${i - 1} and ${i} (gap ${gap.toFixed(2)})`);
    }
  }
});

test('LRCLIB anchors: a full-length normal-speed upload is anchored at scale 1, so AI drift is removed', () => {
  const truth = trueSong();
  const lrc = truth.map((l) => `[${String(Math.floor(l.start / 60)).padStart(2, '0')}:${(l.start % 60).toFixed(2).padStart(5, '0')}] ${l.text}`).join('\n');
  // AI drifted 4 % late, plus an ad-lib line LRCLIB does not have.
  const ai = truth.map((l) => withWords({ ...l, start: l.start * 1.04, end: l.end * 1.04 }));
  ai.splice(6, 0, withWords({ text: '(yeah yeah)', start: truth[5].end * 1.04 + 0.05, end: truth[5].end * 1.04 + 0.35 }));
  const { lines } = repairAlignedLines(ai, DURATION);
  assert.ok(isFullSongAtNormalSpeed(DURATION + 0.5, DURATION));
  const entries = parseSyncedLrc(lrc);
  const fit = fitLrcToClip(lines, entries, { fullSongNormalSpeed: true });
  assert.ok(fit, 'fit found');
  assert.equal(fit!.scale, 1);
  const anchored = applyLrcAnchors(lines as SyncLine[], entries, fit!, DURATION);
  const byText = anchored.filter((l) => l.text !== '(yeah yeah)');
  byText.forEach((l, i) => assert.ok(Math.abs(l.start - truth[i].start) < 0.15, `line ${i}: ${l.start} vs ${truth[i].start}`));
  const adlib = anchored.find((l) => l.text === '(yeah yeah)')!;
  assert.ok(adlib.start > byText[5].start && adlib.start < byText[6].start, 'unmatched ad-lib moved with its neighbours');
});
