import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deepSyncLines, lyricCheck, referenceLines, sungWordsFrom, wordDiffCounts } from './deepSync';
import { finalizeWithOfficialLyrics } from './syncEngineV3';
import { mergeOfficialIntoTimedLines } from './songIdentify';
import { flattenWords, type ImproveLine, type SyncCandidate } from './improveSync';

/*
 * Regression fixture (2026-12-22): the example clip the user sent (a sped-up Euro-dance chorus, 28.8 s).
 * Lyrics / transcripts are ROT13 on disk and decoded here (sound-alike matching needs the real
 * spelling). gt = sung word starts from the example edit's reveals and forced alignment on a vocal
 * stem (independent of the Whisper candidates).
 */
type W = { text: string; start: number; end: number };
const rot13 = (s: string) => s.replace(/[a-z]/gi, (c) => String.fromCharCode(((c.toLowerCase().charCodeAt(0) - 97 + 13) % 26) + (c === c.toLowerCase() ? 97 : 65)));
const raw = JSON.parse(readFileSync(new URL('./__fixtures__/lyric-accuracy-sped-up-chorus.json', import.meta.url), 'utf8'));
const fx = {
  dur: raw.durationSec as number,
  sung: (raw.sung as string[]).map(rot13).flatMap((l) => l.split(/\s+/)),
  gt: raw.gt as Array<number | null>,
  cand: Object.fromEntries(Object.entries(raw.candidates as Record<string, W[]>).map(([k, v]) => [k, v.map((w) => ({ ...w, text: rot13(w.text) }))])) as Record<string, W[]>,
  ref: Object.fromEntries(Object.entries(raw.reference as Record<string, string>).map(([k, v]) => [k, rot13(v)])) as Record<string, string>,
  onsets: (raw.onsets.focus as number[][]).map((o) => ({ t: o[0], strength: o[1], silenceBefore: o[2] })),
};
const lrclib = { syncedLyrics: fx.ref.lrclibSynced, plainLyrics: fx.ref.lrclibPlain };
const key = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Whisper words -> lines at pauses (what an AI transcript looks like). */
function toLines(ws: W[]): ImproveLine[] {
  const out: ImproveLine[] = [];
  let cur: W[] = [];
  const flush = () => {
    if (cur.length) out.push({ text: cur.map((w) => w.text).join(' '), start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
    cur = [];
  };
  for (const w of ws) {
    if (cur.length && (w.start - cur[cur.length - 1].end > 0.6 || cur.length >= 8)) flush();
    cur.push({ ...w });
  }
  flush();
  return out;
}
const importFrom = (name: string) =>
  finalizeWithOfficialLyrics(
    { rawLines: toLines(fx.cand[name]), durationSec: fx.dur, lrclib, referenceText: null, officialText: fx.ref.sheetPlain, speedHint: null, analysis: null, revealLeadMs: 0 },
    (ls, text) => mergeOfficialIntoTimedLines(ls as Parameters<typeof mergeOfficialIntoTimedLines>[0], text)
  ).result.lines as ImproveLine[];
const focus: SyncCandidate[] = [
  { source: 'groq-whisper-focus', words: fx.cand['whisper-small-focus'] },
  { source: 'whisperx-focus', words: fx.cand['whisper-medium-focus'] },
];
const words = (ls: ImproveLine[]) => flattenWords(ls).map((w) => w.text);
function timing(ls: ImproveLine[]) {
  const st = flattenWords(ls).map((w) => w.start);
  const e: number[] = [];
  fx.gt.forEach((g, j) => {
    if (g !== null) e.push(Math.abs(st[j] - g));
  });
  return { mae: e.reduce((a, b) => a + b, 0) / e.length, w150: e.filter((x) => x <= 0.15).length / e.length, worst: Math.max(...e) };
}

test('referenceLines expands repeat markers and drops section headers', () => {
  assert.deepEqual(referenceLines('[Chorus]\nso far away (x2)\nDam dam x3\n(Chorus)\nend'), ['so far away', 'so far away', 'Dam dam', 'Dam dam', 'Dam dam', 'end']);
});

test('wordDiffCounts counts added / removed / changed words', () => {
  assert.deepEqual(wordDiffCounts(['a', 'b', 'c'], ['a', 'x', 'c', 'd']), { added: 1, removed: 0, respelled: 1 });
});

test('example clip: the import reconciles a badly misheard transcript to exactly the sung words', () => {
  // Whisper medium on the vocal-focus audio heard "There ain't no bar out by you", "there on the moonlight"…
  const ls = importFrom('whisper-medium-focus');
  assert.deepEqual(words(ls).map(key), fx.sung.map(key));
  // official spelling (incl. the comma words and the apostrophes) and the sung repeat "far, far"
  assert.ok(words(ls).includes("I'll") && words(ls).includes("you're"));
  assert.equal(words(ls).filter((w) => key(w) === 'far').length, 6);
});

test('example clip: deep sync fixes the words of a worse import (missing lines) to 100 %', () => {
  const bad = importFrom('whisper-small-focus');
  assert.ok(words(bad).length < fx.sung.length, 'the small model import misses the last lines');
  const d = deepSyncLines({ lines: bad, candidates: focus, durationSec: fx.dur, reference: { lrclib, referenceText: fx.ref.sheetPlain }, onsets: fx.onsets });
  assert.equal(d.report.lyricCheck.applied, true);
  assert.deepEqual(words(d.lines as ImproveLine[]).map(key), fx.sung.map(key));
});

test('example clip: deep sync timing on the vocal-focus votes (offline floor)', () => {
  const d = deepSyncLines({ lines: importFrom('whisper-medium-focus'), candidates: focus, durationSec: fx.dur, reference: { lrclib, referenceText: fx.ref.sheetPlain }, onsets: fx.onsets });
  const t = timing(d.lines as ImproveLine[]);
  assert.ok(t.mae <= 0.1, `MAE ${t.mae}`);
  assert.ok(t.w150 >= 0.78, `within 150 ms ${t.w150}`);
  assert.ok(t.worst <= 0.6, `worst ${t.worst}`);
});

test('lyric check never swaps good lines for a sheet missing a sung repeat', () => {
  const good = importFrom('whisper-medium-focus');
  // only the lyric-site sheet (4th chorus line written without the repeated "far")
  const r = lyricCheck(good, focus, fx.dur, { referenceText: fx.ref.sheetPlain });
  const out = words(r.lines as ImproveLine[]).map(key);
  assert.deepEqual(out, fx.sung.map(key));
});

const heardSeq = (text: string, d = 0) => text.split(' ').map((t, k) => ({ text: t, start: 1 + k * 0.4 + d, end: 1.3 + k * 0.4 + d }));

test('lyric check removes a written repeat nobody sang (both neighbours heard back to back)', () => {
  const res = sungWordsFrom(['Terranova, so far, far away'], [heardSeq('Terranova so far away'), heardSeq('Terranova so far away', 0.02)]);
  assert.ok(res);
  assert.deepEqual(res!.words.map((w) => key(w.text)), ['terranova', 'so', 'far', 'away']);
  assert.equal(res!.unsungRemoved, 1);
});

test('lyric check adds a repeat the sheet writes once when most sources heard it', () => {
  const res = sungWordsFrom(['Terranova, so far away', 'Dam dam di di di di'], [heardSeq('Terranova so far far away'), heardSeq('Terranova so far far away', 0.02), heardSeq('Terranova so far away', 0.01)]);
  assert.ok(res);
  assert.deepEqual(res!.words.map((w) => key(w.text)), ['terranova', 'so', 'far', 'far', 'away']);
  assert.equal(res!.repeatsAdded, 1);
});

test('lyric check leaves locked lines alone', () => {
  const good = importFrom('whisper-small-focus').map((l, i) => (i === 0 ? { ...l, locked: true } : l));
  const r = lyricCheck(good, focus, fx.dur, { lrclib, referenceText: fx.ref.sheetPlain });
  assert.equal(r.report.applied, false);
  assert.equal(r.lines, good);
});

test('earlier sped-up clip fixture: deep sync keeps the two-model timing (no lyrics there)', () => {
  const f1 = JSON.parse(readFileSync(new URL('./__fixtures__/improve-sync-sped-up-clip.json', import.meta.url), 'utf8'));
  const dl = (l: ImproveLine) => ({ ...l, text: rot13(l.text), words: l.words.map((w) => ({ ...w, text: rot13(w.text) })) });
  const lines = (f1.lines as ImproveLine[]).map(dl);
  const c = (k: string, source: string) => ({ source, words: (f1.candidates[k] as W[]).map((w) => ({ ...w, text: rot13(w.text) })) });
  const onsets = (f1.onsets.focus as number[][]).map((o) => ({ t: o[0], strength: o[1], silenceBefore: o[2] }));
  const d = deepSyncLines({ lines, candidates: [c('whisper-small', 'groq-whisper'), c('whisper-medium', 'whisperx')], durationSec: f1.durationSec, onsets });
  const st = flattenWords(d.lines as ImproveLine[]).map((w) => w.start);
  const e: number[] = [];
  (f1.gt as Array<number | null>).forEach((g, j) => {
    if (g !== null) e.push(Math.abs(st[j] - g));
  });
  assert.ok(e.filter((x) => x <= 0.15).length / e.length >= 0.97);
  assert.deepEqual(words(d.lines as ImproveLine[]), words(lines));
});
