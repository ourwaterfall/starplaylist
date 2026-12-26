/**
 * Regression tests for the user's five vibey v1 recordings (2026-12-25): words flashing for one or
 * two frames, lines cut off and skipped to the next line, a first word sitting on screen seconds
 * before the rest of its line. The fixtures are the clips' real word times (faster-whisper small on
 * the recordings' audio) with the defect the recording showed put back in; the lyric text is
 * shortened to what each defect needs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { doctorLyricTiming, isBackingLine, isInterjection, measureTimingHealth } from './lyricTimingDoctor';
import { DEFAULT_DISPLAY_HOLD, holdLyricsForDisplay } from './displayHold';
import { findActiveLyric } from './lyrics';

const line = (id: string, words: Array<[string, number, number]>, end?: number, extra: Partial<LyricLine> = {}): LyricLine => ({
  id,
  text: words.map((w) => w[0]).join(' '),
  start: words[0][1],
  end: end ?? words[words.length - 1][2],
  words: words.map(([text, start, e]) => ({ text, start, end: e })),
  ...extra,
});

/** Seconds each word of `lineId` is the newest word on screen, sampled at 60 fps like the export. */
function screenTime(lines: LyricLine[], dur: number): Map<string, number> {
  const seen = new Map<string, number>();
  for (let f = 0; f < dur * 60; f++) {
    const t = f / 60;
    const l = lines.find((x) => t >= x.start && t < x.end);
    if (!l) continue;
    let k = -1;
    l.words.forEach((w, i) => w.start <= t && (k = i));
    if (k < 0) continue;
    const key = `${l.id}:${k}:${l.words[k].text}`;
    seen.set(key, (seen.get(key) || 0) + 1 / 60);
  }
  return seen;
}

// clip 1000033787 (13.8–17.5 s): a "hey, hey, oh" backing line stamped inside "you don't need no
// papers". The old display cut the line at the backing line's start: "no" got one frame, "papers"
// none, and the screen jumped to "HEY".
const PAPERS = [
  line('a', [['you', 13.76, 14.42], ["don't", 14.42, 14.78], ['need', 14.78, 14.92], ['no', 14.92, 15.16], ['papers', 15.16, 15.52]]),
  line('b', [['Hey,', 15.0, 15.17], ['hey,', 15.17, 15.33], ['oh', 15.33, 15.5]]),
  line('c', [['That', 15.52, 16.16], ['man', 16.16, 16.5], ['is', 16.5, 16.68], ['not', 16.68, 16.92], ['your', 16.92, 17.14], ['maker', 17.14, 17.5]]),
];

test('cut-off line: every word of "you don\'t need no papers" gets real screen time (was: "papers" never shown)', () => {
  const shown = screenTime(holdLyricsForDisplay(PAPERS, 18, DEFAULT_DISPLAY_HOLD), 18);
  for (let i = 0; i < 5; i++) {
    const key = [...shown.keys()].find((k) => k.startsWith(`a:${i}:`));
    assert.ok(key, `word ${i} of line a was never on screen`);
    assert.ok((shown.get(key!) || 0) >= 0.1, `${key} on screen only ${(shown.get(key!) || 0).toFixed(3)} s`);
  }
});

test('cut-off line: the backing line waits for the sung line instead of cutting it', () => {
  const { lines, changes } = doctorLyricTiming(PAPERS, { durationSec: 18 });
  const a = lines.find((l) => l.id === 'a')!;
  const b = lines.find((l) => l.id === 'b')!;
  assert.equal(a.words[4].start, 15.16, 'the sung words keep their times');
  assert.ok(b.start >= 15.16 + 0.1, 'the "hey" line starts after "papers"');
  assert.ok(changes.some((c) => c.kind === 'overlap' && c.lineId === 'b'));
  assert.equal(measureTimingHealth(lines).overlaps, 0);
  assert.equal(measureTimingHealth(lines).hidden, 0);
});

// clip 1000033788 (13.8–19 s): "I'm" of "I'm in love with your body" stamped at the start of the
// "oh-I, oh-I" ad-libs, so "I'M" sat alone on screen for 4 s.
const STRAY = [
  line('body', [["I'm", 11.44, 12.3], ['in', 12.3, 12.42], ['love', 12.42, 12.76], ['with', 12.76, 12.98], ['your', 12.98, 13.12], ['body', 13.12, 13.84]]),
  line('again', [["I'm", 13.84, 14.38], ['in', 18.1, 18.24], ['love', 18.24, 18.58], ['with', 18.58, 18.8], ['your', 18.8, 18.96], ['body', 18.96, 19.66]]),
];

test('stray first word: "I\'M" no longer sits on screen 4 s before "in love with your body"', () => {
  const held = holdLyricsForDisplay(STRAY, 22, DEFAULT_DISPLAY_HOLD);
  const again = held.find((l) => l.id === 'again')!;
  assert.ok(again.words[0].start >= 17.5, `"I'm" shows at ${again.words[0].start}`);
  assert.ok(again.words[0].start < again.words[1].start);
  assert.equal(measureTimingHealth(doctorLyricTiming(STRAY).lines).strays, 0);
});

// clip 1000033787 (22.3 s): official words filled into a slot with no room: each one flashed for a
// single frame ("EVERYBODY", "GET", "UP"), then "KNOW", "WANT" flashed too.
const SQUEEZED = [
  line('every', [['Everybody', 22.3, 22.33], ['get', 22.33, 22.36], ['up', 22.36, 22.4]], 22.42),
  line('know', [['I', 23.6, 23.62], ['know', 23.64, 23.66], ['you', 23.68, 23.7], ['want', 23.72, 23.74], ['it', 23.76, 23.8]], 24.6),
];

test('flashing words: every word is on screen at least 0.1 s (was one frame each)', () => {
  const shown = screenTime(holdLyricsForDisplay(SQUEEZED, 25, DEFAULT_DISPLAY_HOLD), 25);
  assert.equal(shown.size, 8, 'all 8 words are drawn');
  for (const [k, v] of shown) assert.ok(v >= 0.1 - 1e-9, `${k} flashes for ${v.toFixed(3)} s`);
  assert.equal(measureTimingHealth(doctorLyricTiming(SQUEEZED, { durationSec: 25 }).lines).flashing, 0);
});

test('words never move before they are sung, and a squeezed run that can not fit is spread evenly', () => {
  const tight = [line('t', [['a', 1, 1.01], ['b', 1.01, 1.02], ['c', 1.02, 1.03], ['d', 1.03, 1.04]], 1.05), line('n', [['next', 1.3, 1.6]])];
  const { lines } = doctorLyricTiming(tight, { minWordSec: 0.14 });
  const s = lines[0].words.map((w) => w.start);
  s.forEach((v, i) => assert.ok(v >= tight[0].words[i].start - 1e-9));
  for (let i = 1; i < s.length; i++) assert.ok(s[i] > s[i - 1]);
  assert.ok(s[3] <= 1.3 - 0.14 + 1e-6, 'the run stays before the next line');
  assert.ok(Math.abs(s[1] - s[0] - (s[3] - s[2])) < 0.02, 'evenly spread');
});

test('two copies of a word at the same instant: spread apart by default (never dropped), merged on request', () => {
  const dup = [line('d', [['oh', 1, 1.2], ['oh', 1.02, 1.2], ['oh', 1.4, 1.6], ['yeah', 1.8, 2]])];
  const kept = doctorLyricTiming(dup).lines[0];
  assert.equal(kept.words.length, 4);
  assert.ok(kept.words[1].start - kept.words[0].start >= 0.14 - 1e-9);
  const { lines } = doctorLyricTiming(dup, { mergeDuplicates: true });
  assert.deepEqual(lines[0].words.map((w) => w.text), ['oh', 'oh', 'yeah']);
  assert.equal(lines[0].text, 'oh oh yeah');
});

test('out-of-order words wait for the word before them; locked lines are never moved', () => {
  const o = [line('o', [['one', 2, 2.3], ['two', 1.5, 1.8], ['three', 2.6, 2.9]])];
  assert.deepEqual(doctorLyricTiming(o).lines[0].words.map((w) => w.start).slice(0, 2).map((x) => x >= 2), [true, true]);
  const locked = [line('L', [['a', 1, 1.01], ['b', 1.01, 1.02]], 1.05, { locked: true }), line('m', [['m', 1.02, 1.5]])];
  const r = doctorLyricTiming(locked);
  assert.equal(r.lines[0], locked[0]);
  assert.ok(r.lines[1].start >= 1.01 + 0.14 - 1e-9, 'the free neighbour moves around the locked line');
});

test('a line stays until its last word is sung (+ tail) and never covers the next line', () => {
  const ls = [line('x', [['hold', 1, 3.2]], 2.0), line('y', [['next', 3.4, 3.8]])];
  const { lines } = doctorLyricTiming(ls);
  assert.ok(lines[0].end >= 3.2 && lines[0].end <= 3.4);
  assert.equal(findActiveLyric(lines, 3.1).line?.id, 'x');
  assert.equal(findActiveLyric(lines, 3.5).line?.id, 'y');
});

test('clean lyrics come back untouched (same array)', () => {
  const clean = [line('a', [['hello', 1, 1.4], ['there', 1.5, 1.9]], 2.2), line('b', [['friend', 3, 3.5]], 3.8)];
  assert.equal(doctorLyricTiming(clean, { durationSec: 10 }).lines.length, 2);
  assert.equal(doctorLyricTiming(clean.slice(0, 1).concat([{ ...clean[1], end: 10 }]), { durationSec: 10 }).changes.length, 0);
});

test('interjection detection', () => {
  assert.ok(isInterjection('Hey,'));
  assert.ok(isInterjection('oh-oh-oh'));
  assert.ok(!isInterjection('papers'));
  assert.ok(isBackingLine(PAPERS[1]));
  assert.ok(!isBackingLine(PAPERS[0]));
});
