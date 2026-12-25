/**
 * Regression tests for the root causes of "the lyrics are always missing words" (Dec 2026).
 * Each test fails on the code before the fix.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { findSungSection } from './instantSync';
import { enforceOfficialWords, officialLines } from './lyricQuality';
import { expandRepeatMarks, trailingRepeat } from './lyricRepeats';
import { buildAudioChunks, mergeChunkTranscriptionLines, sameSungStretch } from './transcriptionPlan';
import { sungPartOfLyrics } from './sungSection';

const fixture = JSON.parse(fs.readFileSync(new URL('./__fixtures__/lyric-accuracy-sped-up-chorus.json', import.meta.url), 'utf8')) as {
  sung: string[];
  reference: { lrclibPlain: string; sheetPlain: string };
};

const timed = (lines: string[], t0 = 0.5, wordSec = 0.35, gap = 0.5) => {
  let t = t0;
  return lines.map((line) => {
    const words = line.split(/\s+/).filter(Boolean).map((w) => {
      const x = { text: w, start: Number(t.toFixed(3)), end: Number((t + wordSec * 0.85).toFixed(3)) };
      t += wordSec;
      return x;
    });
    t += gap;
    return { text: line, start: words[0].start, end: words[words.length - 1].end, words };
  });
};

/* 1. findSungSection collapsed a line sung twice in a row when the 2nd hearing had one wrong word */

test('root cause 1: a line sung 3x in a row survives one misheard word in a repeat (sped-up chorus fixture)', () => {
  // what Gemini heard: the 2nd and 3rd "Greenabin, fb sne njnl" each with one misheard word
  const heard = [
    "Greenabin V'yy svaq lbh",
    "V qba'g zvaq vs lbh'er sne njnl",
    'Greenabin fb sne njnl',
    'Greenabin fb sne jnl',
    'Greenabin gb sne njnl',
    'Greenabin fb sne sne njnl',
    'Qnz qnz qv qv qv qv',
    'Qnz qnz qv qv qv qv',
  ].join('\n');
  const sec = findSungSection(fixture.reference.lrclibPlain, heard, { minMatched: 0.5 });
  assert.ok(sec);
  const far = sec!.lines.filter((l) => /^Greenabin, fb sne njnl$/.test(l)).length;
  const far2 = sec!.lines.filter((l) => /^Greenabin, fb sne, sne njnl$/.test(l)).length;
  assert.equal(far + far2, 4, `all four "so far away" lines kept: ${JSON.stringify(sec!.lines)}`);
  assert.deepEqual(sec!.lines.slice(0, 6), fixture.sung.slice(0, 6));
  // and the sung part used for the clip keeps them too
  const part = sungPartOfLyrics(fixture.reference.lrclibPlain, heard);
  assert.ok(part && part.split('\n').filter((l) => l.startsWith('Greenabin,')).length === 4);
});

test('root cause 1: one line heard in two pieces is still kept once', () => {
  const official = 'everywhere you go you got to know\nthat all the people love you so\nsomething else here';
  const heard = 'everywhere you go\nyou got to know\nthat all the people love you so';
  const sec = findSungSection(official, heard);
  assert.deepEqual(sec!.lines, ['everywhere you go you got to know', 'that all the people love you so']);
});

/* 2. enforceOfficialWords threw away every heard word the sheet does not have */

test('root cause 2: a chorus the sheet writes once but the singer sings twice keeps both copies', () => {
  const chorus = ['baby i love you so', 'never let me go tonight'];
  const verse = ['walking down the empty street', 'thinking of the things you said'];
  const sung = [...verse, ...chorus, ...chorus];
  const heardLines = timed(sung);
  const r = enforceOfficialWords(heardLines, [...verse, ...chorus], 60);
  assert.ok(r);
  const words = r!.lines.flatMap((l) => l.words.map((w) => w.text));
  assert.equal(words.length, sung.join(' ').split(' ').length, `every sung word kept: ${r!.lines.map((l) => l.text).join(' / ')}`);
  assert.deepEqual(r!.lines.map((l) => l.text), sung, 'official spelling, sung order, both choruses');
  // each word keeps its heard time, in order, no overlaps
  const flat = r!.lines.flatMap((l) => l.words);
  for (let i = 1; i < flat.length; i++) assert.ok(flat[i].start >= flat[i - 1].end - 1e-6, `order at ${i}`);
});

test('root cause 2: an echoed word ("so far, far away") the sheet writes once is kept', () => {
  // the lyric-site sheet of the fixture writes the 4th line without the repeated word
  const sheet = officialLines(fixture.reference.sheetPlain).slice(3, 9);
  const sungLines = fixture.sung.slice(0, 6);
  const r = enforceOfficialWords(timed(sungLines), sheet, 30);
  assert.ok(r);
  const last = r!.lines[r!.lines.length - 1];
  assert.equal(last.words.map((w) => w.text.replace(/[,]/g, '')).join(' '), 'Greenabin fb sne sne njnl');
});

test('root cause 2: heard ad-libs sung between two official lines (not on the sheet) are kept on their times', () => {
  const official = ['walking down the empty street', 'thinking of the things you said'];
  const heardLines = timed([official[0], 'oh yeah oh yeah', official[1]]);
  const r = enforceOfficialWords(heardLines, official, 30);
  assert.ok(r);
  assert.equal(r!.added, 4);
  assert.deepEqual(r!.lines.map((l) => l.text), [official[0], 'oh yeah oh yeah', official[1]]);
  assert.equal(r!.lines[1].words[0].start, heardLines[1].words[0].start);
});

test('root cause 2: misheard official words are NOT kept as extras (no doubled words)', () => {
  const official = ['your words cut deeper than a knife'];
  const heard = timed(['your words cut deeper than a nice']);
  const r = enforceOfficialWords(heard, official, 10);
  assert.equal(r!.added, undefined);
  assert.deepEqual(r!.lines[0].words.map((w) => w.text), official[0].split(' '));
});

test('root cause 2: a heard run sitting where untimed official words go is not added', () => {
  // the AI garbled "cut deeper than" into other words: those official words fill that hole
  const official = ['your words cut deeper than a knife'];
  const heard = timed(['your words gut keeper fan a knife']);
  const r = enforceOfficialWords(heard, official, 10);
  assert.ok(r);
  assert.deepEqual(r!.lines.flatMap((l) => l.words.map((w) => w.text)), official[0].split(' '));
});

/* 3. repeat marks: "(x2)", "[Chorus x2]" and empty "[Chorus]" headers vanished in cleaning */

test('root cause 3: repeat marks are written out before the sheet is cleaned', () => {
  assert.deepEqual(trailingRepeat('Baby I love you (x2)'), { text: 'Baby I love you', times: 2 });
  assert.deepEqual(trailingRepeat('Malcolm X'), { text: 'Malcolm X', times: 1 });
  assert.deepEqual(trailingRepeat('Area 51'), { text: 'Area 51', times: 1 });
  const sheet = ['[Verse 1]', 'walking down the street', '[Chorus]', 'baby i love you so', 'never let me go (x2)', '[Verse 2]', 'thinking of you', '[Chorus]', '', '[Outro x2]', 'goodbye my love'].join('\n');
  const lines = officialLines(sheet);
  assert.deepEqual(lines, [
    'walking down the street',
    'baby i love you so',
    'never let me go',
    'never let me go',
    'thinking of you',
    'baby i love you so',
    'never let me go',
    'never let me go',
    'goodbye my love',
    'goodbye my love',
  ]);
  // text with no marks is unchanged
  assert.equal(expandRepeatMarks(fixture.reference.lrclibPlain), fixture.reference.lrclibPlain);
});

/* 4. chunk merge dropped a line sung again right after, when the repeat fell on a split */

test('root cause 4: a chant repeated every 2 s survives a chunk split', () => {
  const chunks = buildAudioChunks({ durationSec: 120, estimatedWavBytes: 120 * 32000, maxChunkDurationSec: 55 });
  const [a, b] = chunks;
  const edge = a.coreEndSec;
  const chant = 'qnz qnz qv qv qv qv';
  // chunk A hears the chant ending just before its core edge, chunk B hears the next one (1.96 s later)
  const merged = mergeChunkTranscriptionLines(
    [
      { chunk: a, lines: [{ text: chant, start: edge - 1.9 - a.startSec, end: edge - 0.1 - a.startSec }] },
      { chunk: b, lines: [{ text: chant, start: edge + 0.06 - b.startSec, end: edge + 1.86 - b.startSec }] },
    ],
    120
  );
  assert.equal(merged.length, 2, 'both chant lines kept');
  assert.ok(!sameSungStretch({ start: 10, end: 11.8 }, { start: 11.96, end: 13.76 }));
  assert.ok(sameSungStretch({ start: 10, end: 11.2 }, { start: 10.1, end: 12 }));
});
