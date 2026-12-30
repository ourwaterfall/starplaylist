/**
 * Sync regressions from the user's second pair of recordings (2026-12-25 20:31 EST, "Still issues
 * everywhere"), through the real display pipeline (holdLyricsForDisplay, which every style draws
 * from). Word times are the ones the recordings show on screen (read frame by frame at 60 fps).
 *
 *  - 1000033805 (ourplaylist v2, "Angel"): the "love you, love you…" hook stacked into the last 1.9 s
 *    of the clip (a word every 1-7 frames) after 4.6 s of empty screen while it was sung.
 *  - 1000033806 (ilham v5, "Gabriela"): "hands" alone on screen from 0.00 s, the rest of its line
 *    ("off, Gabriela-la-la, …") 3 s later: its time had been clamped to the clip start.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { DEFAULT_DISPLAY_HOLD, holdLyricsForDisplay } from './displayHold';
import { measureTimingHealth } from './lyricTimingDoctor';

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
test('import: a heard section whose last lines map past the clip end keeps only the sung words (no tail crammed into the last frames)', async () => {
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
  // the hook lines are mapped 9.5 s and 11.5 s into a 6 s clip: they are not in this cut, so they are
  // dropped instead of being squeezed into the clip's last frames at 0.08 s a word
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, 'Every man in sight');
  assert.equal(words.length, 4);
  assert.equal(words[0].start, 0.5, 'the heard words keep their own times');
  for (let i = 1; i < words.length; i++) assert.ok(words[i].start - words[i - 1].start >= 0.12 - 1e-6, `words ${i - 1}/${i} ${words[i - 1].start} → ${words[i].start}`);
  assert.ok(words[words.length - 1].end <= 6);
});

test('clip 1000033805: a long first word that is really sung ("Neutralize", 2.4 s) is not moved to the next word', () => {
  const held = holdLyricsForDisplay(ANGEL, ANGEL_DUR, DEFAULT_DISPLAY_HOLD);
  const neut = held.find((l) => l.id === 'neut')!;
  assert.equal(neut.words[0].start, 11.4);
  assert.equal(measureTimingHealth(ANGEL, { minWordSec: 0.1 }).strays, 0);
});

// ---- 1000040070: ourplaylist v2, "La Seine (and I)", 21.504 s -------------------------------------
// The clip cuts the song mid-phrase. Five lines are sung; the LRC's next three lines ("...so don't
// ask me why" and two "That's how we are, the Seine and I") come after the cut. The export showed all
// eight: from 19.3 s to the end, two full repeats (about 38 words) in 2.2 s, 0.03-0.15 s a screen.

/** The clip's lyrics as the import builds them (LRC + heard words -> excerpt align -> display). */
async function seineLines(): Promise<LyricLine[]> {
  const { parseSyncedLrc } = await import('./syncCore');
  const { alignExcerpt } = await import('./excerptAlign');
  const { CLIP_1000040070_LRC, CLIP_1000040070_HEARD, CLIP_1000040070_DURATION } = await import('./__fixtures__/clip1000040070');
  const entries = parseSyncedLrc(CLIP_1000040070_LRC);
  const heardLines = [{ start: 4.6, end: CLIP_1000040070_DURATION, words: CLIP_1000040070_HEARD.map(([text, start, end]) => ({ text, start, end })) }];
  const r = alignExcerpt({ heardLines, durationSec: CLIP_1000040070_DURATION, entries });
  assert.ok(r, 'the clip is located in the LRC');
  return r.lines.map((l, i) => ({ id: 's' + i, text: l.text, start: l.start, end: l.end, words: l.words.map((w) => ({ text: w.text, start: w.start, end: w.end })) }));
}

test('clip 1000040070: only the five sung lines show; the lines past the clip end never appear', async () => {
  const { CLIP_1000040070_DURATION } = await import('./__fixtures__/clip1000040070');
  const held = holdLyricsForDisplay(await seineLines(), CLIP_1000040070_DURATION, DEFAULT_DISPLAY_HOLD);
  assert.deepEqual(
    held.map((l) => l.text),
    ["I feel alive when I'm beside", 'La Seine, La Seine, La Seine', 'From this angle like an angel', 'La Seine, La Seine, La Seine', "I don't know,"]
  );
  const all = held.map((l) => l.text).join(' / ');
  assert.doesNotMatch(all, /ask me why|That's how we are|Seine and I/i, 'no un-sung tail words');
  // the two "La Seine" hooks and the last line sit on the heard times
  assert.ok(Math.abs(held[1].start - 8.58) < 0.05, `hook 1 at ${held[1].start}`);
  assert.ok(Math.abs(held[3].start - 17.04) < 0.05, `hook 2 at ${held[3].start}`);
  assert.ok(Math.abs(held[4].start - 20.8) < 0.05, `"I don't know," at ${held[4].start}`);
  assert.ok(held[4].end <= CLIP_1000040070_DURATION + 1e-6);
});

test('clip 1000040070: no line starts before its first word is sung and no screen is shorter than 0.1 s', async () => {
  const { CLIP_1000040070_DURATION } = await import('./__fixtures__/clip1000040070');
  const held = holdLyricsForDisplay(await seineLines(), CLIP_1000040070_DURATION, DEFAULT_DISPLAY_HOLD);
  for (const l of held) assert.ok(l.start >= l.words[0].start - 1e-6, `"${l.text}" starts at ${l.start}, sung at ${l.words[0].start}`);
  // what ourplaylist v2 draws: one screen per word reveal, sampled at 60 fps like the export
  const { buildOp2Plan, ourplaylist2Settings, op2Visible } = await import('./ourplaylist2Style');
  const plan = buildOp2Plan(held, ourplaylist2Settings(null), CLIP_1000040070_DURATION);
  const seen = new Map<string, number>();
  for (let f = 0; f < CLIP_1000040070_DURATION * 60; f++) {
    const t = f / 60;
    const l = plan.lines.find((x) => t >= x.start && t < x.end);
    const txt = l ? `${l.big ? 'B' : 'N'}:${op2Visible(l, t).text}` : '';
    seen.set(txt, (seen.get(txt) || 0) + 1 / 60);
  }
  seen.delete('');
  const short = [...seen].filter(([, v]) => v < 0.1 - 1e-9);
  assert.deepEqual(short.map(([k, v]) => `${k} ${v.toFixed(3)}`), [], 'no screen flashes');
  // no screen of the un-sung repeats ever appears, and the whole last line (3 words) is shown
  for (const k of seen.keys()) assert.doesNotMatch(k, /why|ask|That's|how we are|Seine and/i, `screen "${k}"`);
  const shown = [...seen.keys()].join(' | ');
  assert.match(shown, /I don't know,/);
  // every word of the five sung lines reaches the screen (nothing is dropped on this clip)
  const words = held.flatMap((l) => l.words);
  assert.equal(words.length, 6 + 6 + 6 + 6 + 3);
  for (const w of words) assert.ok(shown.includes(w.text.replace(/[.,]$/, '')), `"${w.text}" reaches the screen`);
});
