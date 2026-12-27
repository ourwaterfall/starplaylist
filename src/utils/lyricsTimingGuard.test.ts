/**
 * Improve sync / Re-sync timing guard: the user's text is never deleted or replaced, only timings
 * move, low-confidence or empty alignments keep the old timing, per-line where confident, tempo
 * mismatch and partial matches, and the undo snapshot stays intact.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignWordSequences, describeRetime, guardWordsMatch, lyricsTextKey, retimeKeepingText, wipesLyrics, type GuardLine } from './lyricsTimingGuard';

const TEXTS = [
  "Let me get this clear 'cause I had no idea",
  "I'm feeling like I did too much",
  "I'm feeling like I did too much",
  "Well, let's get naughtier",
  'Yeah, I need all of ya',
  "I'm feeling like I did too much",
];

function lines(texts: string[], from = 1, per = 0.3, gap = 0.4): GuardLine[] {
  let t = from;
  return texts.map((text, i) => {
    const words = text.split(/\s+/).map((w) => {
      const s = t;
      t += per;
      return { text: w, start: Math.round(s * 1000) / 1000, end: Math.round((s + per * 0.8) * 1000) / 1000 };
    });
    t += gap;
    return { id: `u${i}`, text, start: words[0].start, end: words[words.length - 1].end, words, ...(i === 3 ? { section: 'Bridge' } : {}) };
  });
}

const deep = <T>(x: T): T => JSON.parse(JSON.stringify(x));

test('guardWordsMatch / alignWordSequences: fuzzy, in order', () => {
  assert.ok(guardWordsMatch("I'm", 'im'));
  assert.ok(guardWordsMatch('naughtier', 'naughtiyer'));
  assert.ok(!guardWordsMatch('molly', 'naughtier'));
  assert.deepEqual(alignWordSequences(['a', 'b', 'c'], ['x', 'a', 'c']), [[0, 1], [2, 2]]);
});

test('retimeKeepingText: an empty alignment never removes the lyrics (old timing kept)', () => {
  const before = lines(TEXTS);
  const snap = deep(before);
  for (const cand of [[], null, undefined, [{ text: '', start: 0, end: 0, words: [] }]]) {
    const r = retimeKeepingText(before, cand as GuardLine[] | null, { durationSec: 30 });
    assert.equal(r.report.applied, false);
    assert.equal(r.report.reason, 'empty');
    assert.deepEqual(r.lines, snap);
  }
  assert.match(describeRetime(retimeKeepingText(before, [], {}).report), /kept/);
});

test('retimeKeepingText: a worse alignment (under 50% of words matched) keeps the old timing and says so', () => {
  const before = lines(TEXTS);
  const heard = lines(["Oh I had no idea", "don't wanna get too much", "Let's get Molly"], 2, 0.4);
  const r = retimeKeepingText(before, heard, { durationSec: 30 });
  assert.equal(r.report.applied, false);
  assert.equal(r.report.reason, 'low-match');
  assert.ok(r.report.matched < 0.5);
  assert.deepEqual(r.lines, before);
  assert.match(describeRetime(r.report), /matched only \d+% of your words, so your timing was kept/);
});

test('retimeKeepingText: a good alignment moves the words; text, ids, sections never change', () => {
  const before = lines(TEXTS);
  // the AI heard the same song 0.6 s later, respelled a few words and merged two lines into one
  const cand = lines(TEXTS, 1.6).map((l) => ({ ...l, words: l.words!.map((w) => ({ ...w, text: w.text.toLowerCase().replace(/[^a-z']/g, '') })) }));
  const merged = [{ ...cand[0], text: cand[0].text + ' ' + cand[1].text, words: [...cand[0].words!, ...cand[1].words!], end: cand[1].end }, ...cand.slice(2)];
  const r = retimeKeepingText(before, merged, { durationSec: 30 });
  assert.equal(r.report.applied, true);
  assert.equal(r.report.linesRetimed, TEXTS.length);
  assert.equal(r.lines.length, before.length, 'no line removed or added');
  assert.deepEqual(r.lines.map((l) => l.text), TEXTS);
  assert.deepEqual(r.lines.map((l) => l.id), before.map((l) => l.id));
  assert.equal(r.lines[3].section, 'Bridge');
  assert.deepEqual(r.lines.flatMap((l) => l.words!.map((w) => w.text)), before.flatMap((l) => l.words!.map((w) => w.text)), 'the user\'s spelling stays');
  assert.equal(lyricsTextKey(r.lines), lyricsTextKey(before));
  assert.ok(Math.abs(r.lines[0].words![0].start - 1.6) < 1e-6);
  assert.ok(Math.abs(r.lines[5].start - (before[5].start + 0.6)) < 1e-6);
});

test('retimeKeepingText: sped-up audio (tempo mismatch) and a partial match: per-line, only where confident', () => {
  const before = lines(TEXTS, 1, 0.4, 0.6);
  // the clip is a sped-up remix (times x0.8) and the models only heard the first four lines
  const heard = lines(TEXTS.slice(0, 4), 0.8, 0.32, 0.48);
  const r = retimeKeepingText(before, heard, { durationSec: 30 });
  assert.equal(r.report.applied, true);
  assert.ok(r.report.matched >= 0.5 && r.report.matched < 1);
  assert.deepEqual(r.lines.map((l) => l.text), TEXTS);
  for (let i = 0; i < 4; i++) assert.ok(Math.abs(r.lines[i].start - heard[i].start) < 1e-6, `line ${i} took the sped-up timing`);
  for (let i = 4; i < TEXTS.length; i++) assert.deepEqual(r.lines[i], before[i], `line ${i} was not heard: kept exactly`);
  assert.equal(r.report.linesKept, 2);
  assert.match(describeRetime(r.report), /re-timed 4 of 6 lines.*2 unsure lines kept their timing.*words unchanged/);
});

test('retimeKeepingText: locked lines and a line that would jump backwards keep their timing', () => {
  const before = lines(TEXTS).map((l, i) => (i === 1 ? { ...l, locked: true } : l));
  const cand = lines(TEXTS, 2);
  // line 4 is heard at the very start of the clip (out of order): not trusted
  cand[4] = { ...cand[4], words: cand[4].words!.map((w, k) => ({ ...w, start: 0.1 + k * 0.1, end: 0.15 + k * 0.1 })) };
  const r = retimeKeepingText(before, cand, { durationSec: 30 });
  assert.deepEqual(r.lines[1], before[1]);
  assert.deepEqual(r.lines[4], before[4]);
  assert.ok(r.lines[0].start !== before[0].start);
});

test('retimeKeepingText: does not touch the input (the undo snapshot) and undo restores exactly', () => {
  const before = lines(TEXTS);
  const snapshot = structuredClone(before); // what pushHistory(before) keeps
  const r = retimeKeepingText(before, lines(TEXTS, 3), { durationSec: 30 });
  assert.equal(r.report.applied, true);
  assert.deepEqual(before, snapshot, 'the lines given in are not mutated');
  // history: [snapshot] -> apply -> undo pops the snapshot back
  const history = [snapshot];
  let current = r.lines;
  assert.notDeepEqual(current, snapshot);
  current = history.pop()!;
  assert.deepEqual(current, lines(TEXTS));
});

test('retimeKeepingText: unmatched words inside a confident line are spread between matched neighbours', () => {
  const before = lines(['one two three four five six']);
  const cand = [{ text: 'one two xx four five six', start: 5, end: 7, words: [
    { text: 'one', start: 5, end: 5.2 }, { text: 'two', start: 5.3, end: 5.5 }, { text: 'xx', start: 5.6, end: 5.8 },
    { text: 'four', start: 6.2, end: 6.4 }, { text: 'five', start: 6.5, end: 6.7 }, { text: 'six', start: 6.8, end: 7 },
  ] }];
  const r = retimeKeepingText(before, cand, { durationSec: 30 });
  const w = r.lines[0].words!;
  assert.equal(w[2].text, 'three');
  assert.ok(w[2].start >= w[1].end - 1e-6 && w[2].end <= w[3].start + 1e-6, 'three sits between two and four');
});

test('wipesLyrics: refuses empty results and ones that lose most of the words', () => {
  const before = lines(TEXTS);
  assert.equal(wipesLyrics(before, []), true);
  assert.equal(wipesLyrics(before, null), true);
  assert.equal(wipesLyrics(before, before.slice(0, 2)), true);
  assert.equal(wipesLyrics(before, lines(['totally', 'different', 'words', 'here', 'and', 'there'])), true);
  assert.equal(wipesLyrics(before, before), false);
  // a few respelled words are fine for Accuracy
  assert.equal(wipesLyrics(before, before.map((l, i) => (i === 3 ? { ...l, text: "Well, let's get naughty" } : l))), false);
  assert.equal(wipesLyrics([], []), false);
});
