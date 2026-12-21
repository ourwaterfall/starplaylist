import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { DEFAULT_DISPLAY_HOLD, heldDisplayLyrics, holdLyricsForDisplay, sanitizeDisplayHold } from './displayHold';
import { findActiveLyric } from './lyrics';
import { sanitizeSyncSettings } from './syncSettings';

const L = (id: string, starts: number[], lastEnd: number): LyricLine =>
  ({
    id,
    text: starts.map((_, i) => `w${i}`).join(' '),
    start: starts[0],
    end: lastEnd,
    words: starts.map((s, i) => ({ text: `w${i}`, start: s, end: i + 1 < starts.length ? Math.min(starts[i + 1], s + 0.2) : lastEnd })),
  }) as unknown as LyricLine;

const LINES = [L('a', [1, 1.3, 1.6], 1.9), L('b', [3, 3.4], 3.7), L('c', [12, 12.5], 12.8)];

test('a line holds until the next line starts (gap shorter than the cap)', () => {
  const out = holdLyricsForDisplay(LINES, 20, DEFAULT_DISPLAY_HOLD);
  assert.equal(out[0].end, 3);
  // never overlaps the next line, so the next line still starts on time
  const at = findActiveLyric(out, 2.99);
  assert.equal(at.lineIndex, 0);
  assert.equal(at.isInGap, false);
  assert.equal(findActiveLyric(out, 3.0).line?.id, 'a'); // boundary frame: still the held line
  assert.equal(findActiveLyric(out, 3.01).line?.id, 'b');
});

test('the last word of a held line stays the active word through the hold', () => {
  const out = holdLyricsForDisplay(LINES, 20, DEFAULT_DISPLAY_HOLD);
  const m = findActiveLyric(out, 2.5);
  assert.equal(m.wordIndex, 2);
  assert.equal(m.line?.words[2].end, 3);
  // each word is active until the next starts (no gaps between words of a line)
  const ws = out[0].words;
  assert.equal(ws[0].end, ws[1].start);
  assert.equal(ws[1].end, ws[2].start);
});

test('a long instrumental gap holds only up to the cap, then clears', () => {
  const out = holdLyricsForDisplay(LINES, 20, { ...DEFAULT_DISPLAY_HOLD, maxHoldSec: 4 });
  assert.equal(out[1].end, 3.7 + 4);
  assert.equal(findActiveLyric(out, 9).isInGap, true);
  assert.equal(findActiveLyric(out, 7.5).line?.id, 'b');
});

test('the last line holds through the end of the clip (setting on), or just the cap (off)', () => {
  assert.equal(holdLyricsForDisplay(LINES, 20, DEFAULT_DISPLAY_HOLD)[2].end, 20);
  assert.equal(holdLyricsForDisplay(LINES, 20, { ...DEFAULT_DISPLAY_HOLD, holdThroughEnd: false, maxHoldSec: 2 })[2].end, 14.8);
});

test('hold off (0) keeps the sung timing', () => {
  const out = holdLyricsForDisplay(LINES, 20, { maxHoldSec: 0, holdThroughEnd: false, minWordSec: 0 });
  assert.equal(out[0].end, 1.9);
  assert.equal(findActiveLyric(out, 2.5).isInGap, true);
});

test('words shorter than a frame still get on screen (min word time), in order, inside the line', () => {
  const squeezed = [L('s', [5, 5.005, 5.01, 5.02], 5.3)];
  const out = holdLyricsForDisplay(squeezed, 6, DEFAULT_DISPLAY_HOLD);
  const st = out[0].words.map((w) => w.start);
  for (let i = 1; i < st.length; i++) assert.ok(st[i] - st[i - 1] >= 0.05 - 1e-9, `gap ${i}`);
  // every word is the active word at some 60 fps frame
  const seen = new Set<number>();
  for (let f = 0; f < 120; f++) {
    const m = findActiveLyric(out, 5 + f / 60);
    if (m.line) seen.add(m.wordIndex);
  }
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3]);
});

test('squeezed words at the very end of a line are pulled back so none passes the line end', () => {
  const out = holdLyricsForDisplay([L('e', [19.6, 19.62, 19.64, 19.66], 19.7)], 19.7, { ...DEFAULT_DISPLAY_HOLD, holdThroughEnd: false, maxHoldSec: 0 });
  for (const w of out[0].words) assert.ok(w.start <= out[0].end);
  const st = out[0].words.map((w) => w.start);
  for (let i = 1; i < st.length; i++) assert.ok(st[i] > st[i - 1]);
});

test('lines that already overlap are left as they are; data is never mutated', () => {
  const a = L('a', [1, 1.5], 3.2);
  const b = L('b', [3, 3.4], 3.7);
  const before = JSON.stringify([a, b]);
  const out = holdLyricsForDisplay([a, b], 10, DEFAULT_DISPLAY_HOLD);
  assert.equal(out[0].end, 3.2);
  assert.equal(JSON.stringify([a, b]), before);
});

test('cached per array, re-derived when edited in place', () => {
  const lines = LINES.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w })) }));
  const a = heldDisplayLyrics(lines, 20, DEFAULT_DISPLAY_HOLD);
  assert.equal(heldDisplayLyrics(lines, 20, DEFAULT_DISPLAY_HOLD), a);
  lines[1].start = 3.5;
  lines[1].words[0].start = 3.5;
  const b = heldDisplayLyrics(lines, 20, DEFAULT_DISPLAY_HOLD);
  assert.notEqual(b, a);
  assert.equal(b[0].end, 3.5);
});

test('settings sanitize: defaults, bounds; sync quality is always precise (v3)', () => {
  assert.deepEqual(sanitizeDisplayHold({}), DEFAULT_DISPLAY_HOLD);
  assert.equal(sanitizeDisplayHold({ maxHoldSec: 99 }).maxHoldSec, 15);
  assert.equal(sanitizeDisplayHold({ maxHoldSec: -3 }).maxHoldSec, 0);
  const s = sanitizeSyncSettings({ quality: 'fast', holdMaxSec: 2, holdThroughEnd: false });
  assert.equal(s.quality, 'precise');
  assert.equal(s.holdMaxSec, 2);
  assert.equal(s.holdThroughEnd, false);
  assert.equal(sanitizeSyncSettings({}).holdMaxSec, DEFAULT_DISPLAY_HOLD.maxHoldSec);
});

test('self-planned styles hold too: natlusmd / evx phrases, kenn scenes and riri v3 screens last until the next line', async () => {
  const { buildNatPlan, NATLUS_DEFAULTS } = await import('./natlusStyle');
  const { buildRiri3Plan, riri3Settings } = await import('./riri3Style');
  const held = holdLyricsForDisplay(LINES, 20, DEFAULT_DISPLAY_HOLD);
  const nat = buildNatPlan(held, { ...NATLUS_DEFAULTS, dots: false });
  const words = nat.phrases.filter((p) => p.kind === 'words');
  assert.equal(words[0].end, 3, 'natlus phrase held to the next line');
  const r3 = buildRiri3Plan(held, riri3Settings({ riri3: { maxWords: 8 } } as never), 20);
  assert.equal(r3.phrases[0].until, 3, 'riri v3 screen held to the next line');
  // the sung time still drives syllable timing: the held word keeps its sung end
  assert.equal(held[0].words[2].sungEnd, 1.9);
});
