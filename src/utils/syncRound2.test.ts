/**
 * Sync regressions from the user's second pair of recordings (2026-12-25 20:31 EST, "Still issues
 * everywhere"), through the real display pipeline (holdLyricsForDisplay, which every style draws
 * from) and the Free Review & Fix agent. Word times are the ones the recordings show on screen (read
 * frame by frame at 60 fps), with the audio's vocal energy measured by the app's own analysis
 * (analyzeVocalOnsets) on the clips (only the energy envelope is kept, no audio).
 *
 *  - 1000033805 (ourplaylist v2, "Angel"): the "love you, love you…" hook stacked into the last 1.9 s
 *    of the clip (a word every 1-7 frames) after 4.6 s of empty screen while it was sung.
 *  - 1000033806 (ilham v5, "Gabriela"): "hands" alone on screen from 0.00 s, the rest of its line
 *    ("off, Gabriela-la-la, …") 3 s later: its time had been clamped to the clip start.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { LyricLine } from '../types/studio';
import { DEFAULT_DISPLAY_HOLD, holdLyricsForDisplay } from './displayHold';
import { measureTimingHealth } from './lyricTimingDoctor';
import { runFreeReview, type VocalEnergy } from './freeReviewAgent';
import type { ReviewLine } from './lyricsReview';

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

const fixture = (name: string): VocalEnergy => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8'));

// ---- 1000033805: ourplaylist v2, 36.27 s ----------------------------------------------------------
const ANGEL_DUR = 36.27;
const hook = (id: string, t0: number) =>
  line(id, ['Love', 'you,', 'love', 'you,', 'love', 'you'].map((w, i) => [w, +(t0 + i * 0.08).toFixed(2), +(t0 + (i + 1) * 0.08).toFixed(2)] as [string, number, number]));
const ANGEL: LyricLine[] = [
  line('eyes', [['Her', 1.2, 1.6], ['eyes', 1.6, 3.0]]),
  line('dark', [["She's", 4.0, 5.4], ['on', 5.6, 5.8], ['the', 5.8, 6.2], ['dark', 6.2, 6.8], ['side', 6.8, 7.9]]),
  line('neut', [['Neutralize', 11.4, 13.8], ['every', 16.7, 17.4], ['man', 17.4, 17.7], ['in', 17.7, 18.3], ['sight', 18.3, 18.8]]),
  line('echo', [['every', 18.9, 19.8], ['man', 19.8, 20.1], ['in', 20.1, 20.5], ['sight', 20.5, 24.7]]),
  hook('love1', 34.35),
  hook('love2', 34.83),
  hook('love3', 35.31),
];

test('clip 1000033805: the "love you" hook crammed into the last 1.9 s no longer flashes', () => {
  const held = holdLyricsForDisplay(ANGEL, ANGEL_DUR, DEFAULT_DISPLAY_HOLD);
  const shown = screenTime(held, ANGEL_DUR);
  const hookWords = [...shown].filter(([k]) => k.startsWith('love'));
  assert.equal(hookWords.length, 18, `all 18 hook words reach the screen (${hookWords.length})`);
  for (const [k, v] of shown) assert.ok(v >= 0.1 - 1e-9, `${k} flashes for ${v.toFixed(3)} s`);
  // the hook gets real time: at least 4 s for its 18 words (it had 1.9 s)
  const first = held.find((l) => l.id === 'love1')!;
  assert.ok(ANGEL_DUR - first.start >= 4, `hook starts at ${first.start.toFixed(2)} s`);
  // and it never starts before the line before it has been sung
  assert.ok(first.start >= 20.5 + 0.12);
});

test('clip 1000033805: the free review puts the hook on the singing (no 7 s of singing with no words)', async () => {
  const vocals = fixture('vocals-1000033805.json');
  const out = await runFreeReview({ lines: ANGEL as unknown as ReviewLine[], durationSec: ANGEL_DUR, vocals, reference: null, onEvent: () => {} });
  const love1 = out.lines.find((l) => l.id === 'love1')!;
  // vocals of the hook: 26.7 s → 36.2 s (energy), sung from ~25.4 s (faster-whisper on the clip)
  assert.ok(love1.start <= 28.5, `hook starts at ${love1.start.toFixed(2)} s`);
  assert.ok(love1.start >= 24.0, `hook starts at ${love1.start.toFixed(2)} s`);
  const h = measureTimingHealth(out.lines as unknown as LyricLine[], { minWordSec: 0.1 });
  assert.equal(h.flashing, 0);
  assert.ok(out.fixes.some((f) => f.issue === 'crammed' || f.issue === 'silent-singing'));
});

// ---- 1000033806: ilham v5, 12.22 s ------------------------------------------------------------------
const GAB_DUR = 12.22;
const GAB: LyricLine[] = [
  line('hands', [['Hands', 0.0, 0.42], ['off,', 3.0, 3.4], ['Gabriela-la-la,', 3.4, 5.1], ['la-la-la-la', 5.1, 6.8], ['(la-la-la-la)', 6.8, 7.2]]),
  line('lala', [['La-la-la-la', 8.9, 9.9], ['(la-la-la-la)', 9.9, 11.9]]),
];

test('clip 1000033806: "Hands" pinned at 0.00 s does not sit alone for 3 s before "off, Gabriela"', () => {
  const held = holdLyricsForDisplay(GAB, GAB_DUR, DEFAULT_DISPLAY_HOLD);
  const shown = screenTime(held, GAB_DUR);
  assert.ok((shown.get('hands:0:Hands') || 0) < 1, `"Hands" alone on screen ${(shown.get('hands:0:Hands') || 0).toFixed(2)} s`);
});

test('clip 1000033806: pinned at the clip start, even with a longer first-word time (pause under 1.5 s)', () => {
  const lines = [line('hands', [['Hands', 0.0, 1.8], ['off,', 3.0, 3.4], ['Gabriela', 3.4, 5.1]])];
  const shown = screenTime(holdLyricsForDisplay(lines, GAB_DUR, DEFAULT_DISPLAY_HOLD), GAB_DUR);
  assert.ok((shown.get('hands:0:Hands') || 0) < 1, `"Hands" alone on screen ${(shown.get('hands:0:Hands') || 0).toFixed(2)} s`);
});

test('a real first word sung from the clip start and held is left alone', () => {
  const lines = [line('ooh', [['Ooh', 0.0, 2.6], ['baby', 2.7, 3.2]])];
  const held = holdLyricsForDisplay(lines, 6, DEFAULT_DISPLAY_HOLD);
  assert.equal(held[0].words[0].start, 0);
});

test('fast but singable words (0.12 s apart) are not treated as crammed', () => {
  const ws: Array<[string, number, number]> = ['I', 'got', 'it', 'like', 'that', 'yeah'].map((w, i) => [w, 10 + i * 0.12, 10 + (i + 1) * 0.12]);
  const lines = [line('a', [['before', 2, 2.5]]), line('rap', ws)];
  const held = holdLyricsForDisplay(lines, 20, DEFAULT_DISPLAY_HOLD);
  assert.equal(held[1].words[0].start, 10);
});

// ---- import (excerptAlign): the tail past the clip end ---------------------------------------------
test('import: a heard section whose last lines map past the clip end is not stacked 0.08 s apart in the last frames', async () => {
  const { buildExcerptLines } = await import('./excerptAlign');
  const refLines = [
    { text: 'Every man in sight', time: 10, next: 18 },
    { text: 'Love you, love you, love you', time: 19, next: 21 },
    { text: 'Love you, love you, love you', time: 21, next: 23 },
  ];
  const heard = [
    { text: 'every', start: 0.5, end: 1.2 },
    { text: 'man', start: 1.2, end: 1.6 },
    { text: 'in', start: 1.6, end: 1.9 },
    { text: 'sight', start: 1.9, end: 3.0 },
  ];
  // the LRC places the hook 9-13 s after "every" (it is sung right after it in this cut): past a 6 s clip
  const cand = { firstLine: 0, lastLine: 2, scale: 1, offset: -9.5, pairs: heard.map((_, i) => ({ h: i, r: i, sim: 1 })), textScore: 8, heardCoverage: 1, refCoverage: 0.3, residual: 0.1, inliers: 4, timeTrusted: true };
  const lines = buildExcerptLines(heard, refLines, cand as never, 6);
  const words = lines.flatMap((l) => l.words);
  const hookStarts = words.slice(4).map((w) => w.start);
  assert.equal(hookStarts.length, 12);
  for (let i = 1; i < hookStarts.length; i++) assert.ok(hookStarts[i] - hookStarts[i - 1] >= 0.12 - 1e-6, `words ${i - 1}/${i} ${hookStarts[i - 1]} → ${hookStarts[i]}`);
  assert.ok(hookStarts[hookStarts.length - 1] <= 6);
});

test('clip 1000033805: a long first word that is really sung ("Neutralize", 2.4 s) is not moved to the next word', () => {
  const held = holdLyricsForDisplay(ANGEL, ANGEL_DUR, DEFAULT_DISPLAY_HOLD);
  const neut = held.find((l) => l.id === 'neut')!;
  assert.equal(neut.words[0].start, 11.4);
  assert.equal(measureTimingHealth(ANGEL, { minWordSec: 0.1 }).strays, 0);
});
