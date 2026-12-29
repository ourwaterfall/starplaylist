/**
 * Display regressions from the user's vibey v1 recordings (2026-12-25), through the real display
 * pipeline (holdLyricsForDisplay, which every style draws from). Fixture times are the clips' own
 * word times (faster-whisper on the recordings' audio) with the defect each recording showed.
 * These fail on main before the timing doctor (lyricTimingDoctor.ts) and pass after.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { DEFAULT_DISPLAY_HOLD, holdLyricsForDisplay } from './displayHold';

const line = (id: string, words: Array<[string, number, number]>, end?: number): LyricLine => ({
  id,
  text: words.map((w) => w[0]).join(' '),
  start: words[0][1],
  end: end ?? words[words.length - 1][2],
  words: words.map(([text, start, e]) => ({ text, start, end: e })),
});

/** Seconds each word is the newest word on screen, sampled at 60 fps like the export. */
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

test('clip 1000033787: "you don\'t need no papers" is not cut off by the "hey, hey, oh" backing line', () => {
  const lines = [
    line('a', [['you', 13.76, 14.42], ["don't", 14.42, 14.78], ['need', 14.78, 14.92], ['no', 14.92, 15.16], ['papers', 15.16, 15.52]]),
    line('b', [['Hey,', 15.0, 15.17], ['hey,', 15.17, 15.33], ['oh', 15.33, 15.5]]),
    line('c', [['That', 15.52, 16.16], ['man', 16.16, 16.5], ['is', 16.5, 16.68], ['not', 16.68, 16.92], ['your', 16.92, 17.14], ['maker', 17.14, 17.5]]),
  ];
  const shown = screenTime(holdLyricsForDisplay(lines, 18, DEFAULT_DISPLAY_HOLD), 18);
  for (const w of ['a:3:no', 'a:4:papers']) assert.ok((shown.get(w) || 0) >= 0.1, `${w} on screen ${(shown.get(w) || 0).toFixed(3)} s`);
  for (const [k, v] of shown) assert.ok(v >= 0.1 - 1e-9, `${k} flashes for ${v.toFixed(3)} s`);
});

test('clip 1000033788: "I\'M" does not sit alone on screen for 4 s before "in love with your body"', () => {
  const lines = [
    line('body', [["I'm", 11.44, 12.3], ['in', 12.3, 12.42], ['love', 12.42, 12.76], ['with', 12.76, 12.98], ['your', 12.98, 13.12], ['body', 13.12, 13.84]]),
    line('again', [["I'm", 13.84, 14.38], ['in', 18.1, 18.24], ['love', 18.24, 18.58], ['with', 18.58, 18.8], ['your', 18.8, 18.96], ['body', 18.96, 19.66]]),
  ];
  const shown = screenTime(holdLyricsForDisplay(lines, 22, DEFAULT_DISPLAY_HOLD), 22);
  assert.ok((shown.get("again:0:I'm") || 0) < 1, `"I'm" alone on screen ${(shown.get("again:0:I'm") || 0).toFixed(2)} s`);
});

test('clip 1000033787: squeezed words ("everybody get up", "I know you want it") no longer flash for a frame', () => {
  const lines = [
    line('every', [['Everybody', 22.3, 22.33], ['get', 22.33, 22.36], ['up', 22.36, 22.4]], 22.42),
    line('know', [['I', 23.6, 23.62], ['know', 23.64, 23.66], ['you', 23.68, 23.7], ['want', 23.72, 23.74], ['it', 23.76, 23.8]], 24.6),
  ];
  const shown = screenTime(holdLyricsForDisplay(lines, 25, DEFAULT_DISPLAY_HOLD), 25);
  assert.equal(shown.size, 8);
  for (const [k, v] of shown) assert.ok(v >= 0.1 - 1e-9, `${k} flashes for ${v.toFixed(3)} s`);
});
