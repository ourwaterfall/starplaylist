import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  applyHeardWords,
  diffView,
  diffWithReference,
  fillFromReference,
  flattenWords,
  heardNotPresent,
  planListenWindows,
  referenceTokens,
  sanitizeTiming,
  undoFix,
  undoFixes,
  verifyLyrics,
  type ReviewLine,
} from './lyricsReview';

const chorusFx = JSON.parse(fs.readFileSync(new URL('./__fixtures__/lyric-accuracy-sped-up-chorus.json', import.meta.url), 'utf8')) as {
  durationSec: number;
  sung: string[];
  edit: number[];
  reference: { lrclibPlain: string };
};
const clipFx = JSON.parse(fs.readFileSync(new URL('./__fixtures__/improve-sync-sped-up-clip.json', import.meta.url), 'utf8')) as {
  durationSec: number;
  lines: Array<{ text: string; start: number; end: number; words: Array<{ text: string; start: number; end: number }> }>;
};

/** The sped-up chorus clip's sung lines, each word at the moment the example edit shows it. */
function chorusLines(): ReviewLine[] {
  let k = 0;
  return chorusFx.sung.map((text, li) => {
    const words = text.split(/\s+/).map((t) => {
      const s = chorusFx.edit[k++];
      return { text: t, start: s, end: s + 0.2 };
    });
    for (let i = 0; i + 1 < words.length; i++) words[i].end = Math.min(words[i].end, words[i + 1].start - 0.01);
    return { id: `c${li}`, text, start: words[0].start, end: words[words.length - 1].end, words };
  });
}

test('diff: the sped-up chorus clip is complete against the LRCLIB lyrics (the clip is a part of the song)', () => {
  const ref = referenceTokens(chorusFx.reference.lrclibPlain);
  const d = diffWithReference(chorusLines(), ref, chorusFx.durationSec);
  assert.equal(d.usable, true);
  assert.equal(d.coverage, 1);
  assert.equal(d.missing.filter((g) => !g.edge).length, 0);
});

test('diff: a collapsed repeat (one of the three "so far away" lines dropped) is found with its time slot', () => {
  const ref = referenceTokens(chorusFx.reference.lrclibPlain);
  const lines = chorusLines();
  const dropped = lines[3];
  const cut = lines.filter((l) => l !== dropped);
  const d = diffWithReference(cut, ref, chorusFx.durationSec);
  const inner = d.missing.filter((g) => !g.edge);
  assert.equal(inner.length, 1);
  assert.deepEqual(inner[0].words, dropped.text.split(' '));
  assert.ok(inner[0].start <= dropped.start + 0.01 && inner[0].end >= dropped.end - 0.25, `slot ${inner[0].start}-${inner[0].end} holds ${dropped.start}-${dropped.end}`);
  assert.ok(d.coverage < 1);
  const v = verifyLyrics(cut, { ref, durationSec: chorusFx.durationSec });
  assert.equal(v.ok, false);
  assert.equal(v.missingWords, 4);
});

test('re-listen of the slot restores the collapsed repeat on its heard times, in the official spelling', () => {
  const ref = referenceTokens(chorusFx.reference.lrclibPlain);
  const lines = chorusLines();
  const dropped = lines[3];
  const cut = lines.filter((l) => l !== dropped);
  const d = diffWithReference(cut, ref, chorusFx.durationSec);
  const [win] = planListenWindows({ missing: d.missing.filter((g) => !g.edge), gaps: [], durationSec: chorusFx.durationSec });
  // the re-listen hears the line, lower-case and without the comma
  const heard = flattenWords(lines).filter((w) => w.start >= win.start && w.start <= win.end).map((w) => ({ text: w.text.toLowerCase().replace(',', ''), start: w.start + 0.02, end: w.end }));
  const r = applyHeardWords(cut, win, heard, { durationSec: chorusFx.durationSec, round: 1, ref });
  assert.equal(r.fixes.filter((f) => f.kind === 'add').length, 1);
  const add = r.fixes[0];
  assert.deepEqual(add.words.map((w) => w.text), dropped.text.split(' '), 'official spelling');
  assert.ok(Math.abs(add.words[0].start - dropped.words[0].start - 0.02) < 0.001);
  assert.equal(verifyLyrics(r.lines, { ref, durationSec: chorusFx.durationSec }).completeness, 1);
  // undo puts it back exactly
  const undone = undoFix(r.lines, add);
  assert.deepEqual(flattenWords(undone).map((w) => w.text), flattenWords(cut).map((w) => w.text));
});

test('re-listen never adds a lone heard word the official lyrics do not have, nor doubles a word already there', () => {
  const ref = referenceTokens(chorusFx.reference.lrclibPlain);
  const lines = chorusLines();
  const win = { start: lines[2].start - 0.5, end: lines[2].end + 0.5, reason: 'check' as const, expected: [], groups: [] };
  const heard = [...lines[2].words.map((w) => ({ ...w })), { text: 'yeah', start: lines[2].end + 0.1, end: lines[2].end + 0.3 }];
  const r = applyHeardWords(lines, win, heard, { durationSec: chorusFx.durationSec, round: 1, ref });
  assert.equal(r.fixes.length, 0);
  assert.ok(r.skipped.some((s) => s.text === 'yeah'));
});

test('heardNotPresent: the same words in the line before do not hide a missing repeat', () => {
  const have = [
    { text: 'baby', start: 20, end: 20.3 },
    { text: 'i', start: 20.35, end: 20.5 },
    { text: 'remember', start: 26.0, end: 26.5 },
  ];
  const heard = [
    { text: 'baby', start: 25.2, end: 25.5 },
    { text: 'I', start: 25.55, end: 25.8 },
    { text: 'remember', start: 26.02, end: 26.5 },
  ];
  assert.deepEqual(heardNotPresent(have, heard, { start: 23, end: 27 }).map((w) => w.text), ['baby', 'I']);
});

test('verify: the user\'s sped-up clip export is structurally clean and the timing sits on the words', () => {
  const lines: ReviewLine[] = clipFx.lines.map((l, i) => ({ id: `l${i}`, ...l }));
  const v = verifyLyrics(lines, { durationSec: clipFx.durationSec });
  assert.equal(v.totalWords, lines.reduce((n, l) => n + l.words.length, 0));
  assert.equal(v.completeness, null);
  assert.equal(v.pastEnd, 0);
  assert.equal(v.outOfOrder, 0);
  assert.ok(v.timingConfidence > 0.9);
});

test('sanitizeTiming: zero-length, overlapping and past-the-end words fixed, locked lines left alone, every move undoable', () => {
  const lines: ReviewLine[] = [
    { id: 'a', text: 'one two three', start: 1, end: 3, words: [{ text: 'one', start: 1, end: 1 }, { text: 'two', start: 1.5, end: 2.6 }, { text: 'three', start: 2.2, end: 2.8 }] },
    { id: 'b', text: 'locked words', start: 3, end: 4, locked: true, words: [{ text: 'locked', start: 3, end: 3 }, { text: 'words', start: 3.5, end: 4 }] },
    { id: 'c', text: 'past end', start: 9.5, end: 11, words: [{ text: 'past', start: 9.5, end: 9.8 }, { text: 'end', start: 9.9, end: 11 }] },
  ];
  const before = verifyLyrics(lines, { durationSec: 10 });
  assert.ok(before.zeroLength >= 1 && before.overlaps >= 1 && before.pastEnd >= 1);
  const s = sanitizeTiming(lines, 10, 1);
  const after = verifyLyrics(s.lines, { durationSec: 10 });
  assert.equal(after.overlaps, 0);
  assert.equal(after.pastEnd, 0);
  assert.equal(after.zeroLength, 1, 'only the locked line still has its zero-length word');
  assert.deepEqual(s.lines.find((l) => l.id === 'b')!.words, lines[1].words);
  const undone = undoFixes(s.lines, s.fixes);
  assert.deepEqual(flattenWords(undone).map((w) => [w.start, w.end]), flattenWords(lines).map((w) => [w.start, w.end]));
});

test('fillFromReference: only anchored slots with room and singing; never a whole unheard line', () => {
  const ref = referenceTokens('baby i will find you\nno matter how far you go\nwalking down the street tonight');
  const lines: ReviewLine[] = [
    { id: 'a', text: 'baby will find you', start: 1, end: 3, words: [{ text: 'baby', start: 1, end: 1.3 }, { text: 'will', start: 1.8, end: 2.1 }, { text: 'find', start: 2.2, end: 2.5 }, { text: 'you', start: 2.6, end: 3 }] },
    { id: 'b', text: 'walking down the street tonight', start: 8, end: 10, words: ['walking', 'down', 'the', 'street', 'tonight'].map((t, k) => ({ text: t, start: 8 + k * 0.4, end: 8.3 + k * 0.4 })) },
  ];
  const singing = [{ start: 0.9, end: 3.1 }, { start: 7.9, end: 10.1 }];
  const r = fillFromReference(lines, ref, { durationSec: 12, round: 2, ref, vocalPhrases: singing });
  const adds = r.fixes.map((f) => f.words.map((w) => w.text).join(' '));
  assert.deepEqual(adds, ['i'], 'the anchored "i" goes in; the 6-word line nobody heard does not');
  assert.ok(r.fixes[0].words[0].start >= 1.3 && r.fixes[0].words[0].end <= 1.8);
  assert.equal(r.fixes[0].source, 'reference');
  // no singing where it would go: not added
  const quiet = fillFromReference(lines, ref, { durationSec: 12, round: 2, ref, vocalPhrases: [{ start: 1.9, end: 3.1 }, { start: 7.9, end: 10.1 }] });
  assert.equal(quiet.fixes.length, 0);
  assert.ok(quiet.skipped.some((s) => /no singing/.test(s.why)));
});

test('planListenWindows: touching slots merge, long stretches split, capped', () => {
  const wins = planListenWindows({
    missing: [
      { refFrom: 0, refTo: 1, words: ['a', 'b'], prevFlat: 0, nextFlat: 1, start: 10, end: 10.5, edge: false },
      { refFrom: 5, refTo: 5, words: ['c'], prevFlat: 3, nextFlat: 4, start: 11, end: 11.3, edge: false },
    ],
    gaps: [{ start: 30, end: 90 }],
    durationSec: 120,
  });
  assert.equal(wins[0].start, 9.2);
  assert.deepEqual(wins[0].expected, ['a', 'b', 'c']);
  assert.ok(wins.slice(1).every((w) => w.end - w.start <= 24.01));
  assert.ok(wins[wins.length - 1].end >= 90);
});

test('diffView marks added, fixed and re-timed words for the panel', () => {
  const lines: ReviewLine[] = [{ id: 'a', text: 'baby i knife', start: 1, end: 2, words: [{ text: 'baby', start: 1, end: 1.2 }, { text: 'i', start: 1.3, end: 1.4 }, { text: 'knife', start: 1.5, end: 2 }] }];
  const view = diffView(lines, [
    { id: 'f1', kind: 'add', lineId: 'a', words: [{ text: 'i', start: 1.3, end: 1.4 }], at: 1.3, source: 'heard+reference', round: 1, label: '' },
    { id: 'f2', kind: 'fix', lineId: 'a', words: [{ text: 'knife', start: 1.5, end: 2, beforeText: 'nice' }], at: 1.5, source: 'heard+reference', round: 1, label: '' },
  ]);
  assert.deepEqual(view[0].tokens.map((t) => [t.text, t.mark, t.before ?? '']), [['baby', 'same', ''], ['i', 'added', ''], ['knife', 'fixed', 'nice']]);
});
