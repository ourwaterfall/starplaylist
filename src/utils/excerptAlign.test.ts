import test from 'node:test';
import assert from 'node:assert/strict';
import { alignExcerpt, bestTempoFit, buildExcerptLines, excerptConfident, heardWordsOf, localAlign, locateExcerpt, placeLrcOnClip, refLinesFromEntries, refWordsOf, robustLineFit } from './excerptAlign';
import { parseSyncedLrc } from './syncCore';
import { finalizeSyncV3, finalizeWithOfficialLyrics } from './syncEngineV3';
import { rankLrclib } from './songProviders';
import { checkLrclibCandidate } from './songVerify';

// A made-up song (no real lyrics): intro verse, chorus x3, a second verse, a bridge.
const LRC = [
  '[00:10.00] Morning light across the river',
  '[00:14.00] Paper boats are sailing slowly',
  '[00:18.00] Every window painted golden',
  '[00:22.00] Hold the lantern high tonight',
  '[00:26.00] Sing it loud and let it shine',
  '[00:30.00] Hold the lantern high tonight',
  '[00:34.00] Sing it loud and let it shine',
  '[00:40.00] Winter roads are cold and empty',
  '[00:44.00] Silver frost upon the meadow',
  '[00:48.00] Calling out your name in thunder',
  '[00:52.00] Hold the lantern high tonight',
  '[00:56.00] Sing it loud and let it shine',
  '[01:02.00] Every ember tells a story',
  '[01:06.00] Every story finds a home',
  '[01:10.00] Hold the lantern high tonight',
  '[01:14.00] Sing it loud and let it shine',
  '[01:18.00] ',
].join('\n');
const entries = parseSyncedLrc(LRC);
const refLines = refLinesFromEntries(entries);
const refWords = refWordsOf(refLines);

type W = { text: string; start: number; end: number };
/** "Heard" words of official lines (song times mapped onto the clip), with optional mishearings. */
function heardOf(lines: number[], scale: number, offset: number, swap: Record<string, string> = {}, drop: Set<string> = new Set()): W[] {
  return refWords
    .filter((w) => lines.includes(w.line))
    .filter((w) => !drop.has(w.text.toLowerCase()))
    .map((w) => {
      const t = scale * (w.t as number) + offset;
      return { text: swap[w.text.toLowerCase()] ?? w.text, start: t, end: t + 0.3 };
    });
}

test('local alignment finds a misheard phrase in the lyrics (sound-alike words match)', () => {
  const r = localAlign(['silva', 'frost', 'upon', 'the', 'medal', 'colling', 'out', 'your', 'name'], refWords.map((w) => w.text));
  assert.ok(r.pairs.length >= 6, `pairs ${r.pairs.length}`);
  const lines = new Set(r.pairs.map((p) => refWords[p.r].line));
  assert.deepEqual([...lines].sort(), [8, 9]);
});

test('the SECOND verse is picked when it is what the clip sings, not the first verse or first chorus', () => {
  // clip = song 38 s .. 60 s at normal speed: verse 2 + the chorus after it
  const heard = heardOf([7, 8, 9, 10, 11], 1, -38);
  const c = locateExcerpt(heard, refLines)[0];
  assert.equal(c.firstLine, 7);
  assert.equal(c.lastLine, 11);
  assert.ok(c.timeTrusted);
  assert.equal(c.scale, 1);
  assert.ok(Math.abs(c.offset + 38) < 0.2, `offset ${c.offset}`);
});

test('a repeated chorus goes to the repeat whose time fits the neighbouring words (the bridge chorus, not the first)', () => {
  // clip = bridge + last chorus, sung at 1.25x (nightcore): song 60 s .. 78 s
  const scale = 1 / 1.25;
  const heard = heardOf([12, 13, 14, 15], scale, -scale * 60);
  const r = alignExcerpt({ heardLines: [{ text: '', start: 0, end: 0, words: heard }], durationSec: 15, entries });
  assert.ok(r);
  assert.deepEqual(
    r.lines.map((l) => l.refLine),
    [12, 13, 14, 15]
  );
  assert.equal(r.speed, 1.25);
});

test('only official words come out: misheard words are replaced, nothing invented, nothing dropped inside the part', () => {
  const heard = heardOf([7, 8, 9], 1, -38, { winter: 'winner', meadow: 'medal', thunder: 'under', silver: 'silva' }, new Set(['roads', 'calling']));
  heard.splice(4, 0, { text: 'yeah', start: heard[3].start + 0.1, end: heard[3].start + 0.2 });
  const r = alignExcerpt({ heardLines: [{ text: '', start: 0, end: 0, words: heard }], durationSec: 16, entries });
  assert.ok(r);
  const words = r.lines.flatMap((l) => l.words.map((w) => w.text.toLowerCase()));
  const official = refWords.filter((w) => w.line >= 7 && w.line <= 9).map((w) => w.text.toLowerCase());
  assert.deepEqual(words.slice(0, official.length), official);
  assert.ok(!words.includes('yeah'));
  assert.ok(!words.includes('winner'));
  // words are in time order and inside the clip
  const starts = r.lines.flatMap((l) => l.words.map((w) => w.start));
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] > starts[i - 1]);
  assert.ok(starts.every((s) => s >= 0 && s <= 16));
});

test('lines the AI did not hear at the start of the clip are restored from the LRC timing (trusted fit)', () => {
  // clip = song 8 s .. 36 s; the AI heard only from the chorus on
  const heard = heardOf([3, 4, 5, 6], 1, -8);
  const r = alignExcerpt({ heardLines: [{ text: '', start: 0, end: 0, words: heard }], durationSec: 28, entries });
  assert.ok(r);
  assert.equal(r.lines[0].refLine, 0, 'the first verse lines inside the clip are back');
  const first = r.lines[0].words[0];
  assert.ok(Math.abs(first.start - 2) < 0.3, `restored line starts on its LRC time (${first.start})`);
  assert.equal(r.lines.length, 7);
});

test('a short heard phrase does not invent a tempo: normal speed unless a long stretch proves otherwise', () => {
  const pts: Array<[number, number]> = [
    [10, 0.2],
    [10.6, 0.75],
    [11.1, 1.4],
    [11.9, 2.0],
  ];
  assert.equal(bestTempoFit(pts)?.scale, 1);
  // 20 s of evidence at 1.25x
  const fast: Array<[number, number]> = [0, 4, 8, 12, 16, 20].map((t) => [t + 30, t / 1.25 + 0.5]);
  assert.equal(Number(bestTempoFit(fast)?.scale.toFixed(3)), Number((1 / 1.25).toFixed(3)));
  assert.equal(robustLineFit([[0, 1]]), null);
});

test('heard words with no confident place in the lyrics give no excerpt (another song)', () => {
  const heard: W[] = ['totally', 'different', 'words', 'about', 'cars', 'and', 'money', 'nothing', 'here'].map((t, i) => ({ text: t, start: i * 0.4, end: i * 0.4 + 0.3 }));
  assert.equal(alignExcerpt({ heardLines: [{ text: '', start: 0, end: 0, words: heard }], durationSec: 10, entries }), null);
  assert.equal(excerptConfident(null, 0), false);
});

test('heardWordsOf spreads a line without word times over the line by syllables', () => {
  const ws = heardWordsOf([{ text: 'hold the lantern', start: 1, end: 2 }]);
  assert.equal(ws.length, 3);
  assert.equal(ws[0].start, 1);
  assert.ok(ws[2].start > ws[1].start);
});

test('buildExcerptLines with plain lyrics (no LRC): the matched lines complete, timed from the heard words', () => {
  const plain = refLines.map((l) => ({ text: l.text, time: null, next: null }));
  const heard = heardOf([7, 8], 1, -38, {}, new Set(['empty']));
  const c = locateExcerpt(heard, plain)[0];
  const lines = buildExcerptLines(heard, plain, c, 20);
  assert.deepEqual(
    lines.map((l) => l.text),
    ['Winter roads are cold and empty', 'Silver frost upon the meadow']
  );
});

test('no transcript: the LRC is placed at Shazam\'s position, a mid-song clip without one gets nothing (not the intro)', () => {
  const at = placeLrcOnClip({ entries, durationSec: 20, songSecAtClipStart: 39 });
  assert.ok(at);
  assert.equal(at.how, 'shazam');
  assert.equal(at.lines[0].text, 'Winter roads are cold and empty');
  assert.ok(Math.abs(at.lines[0].start - 1) < 0.05);
  assert.equal(placeLrcOnClip({ entries, durationSec: 20 }), null);
  const whole = placeLrcOnClip({ entries, durationSec: 76 });
  assert.equal(whole?.how, 'whole-song');
  assert.equal(whole?.lines[0].start, 10);
  // untimed words heard while finding the song locate the part
  const byText = placeLrcOnClip({ entries, durationSec: 20, heardText: 'winter roads are cold and empty silver frost upon the meadow' });
  assert.equal(byText?.how, 'heard-text');
  assert.equal(byText?.lines.find((l) => l.words.length)?.text, 'Winter roads are cold and empty');
});

test('finalizeSyncV3 / finalizeWithOfficialLyrics use the located excerpt: official words of the sung part only', () => {
  const heard = heardOf([7, 8, 9, 10, 11], 1, -38, { meadow: 'medal', thunder: 'under' });
  const raw = [{ text: heard.map((w) => w.text).join(' '), start: heard[0].start, end: heard[heard.length - 1].end, words: heard }];
  const lrclib = { syncedLyrics: LRC, plainLyrics: refLines.map((l) => l.text).join('\n') };
  const r = finalizeSyncV3({ rawLines: raw, durationSec: 24, lrclib });
  assert.match(r.report.v3.candidate, /excerpt/);
  assert.equal(r.lines[0].text, 'Winter roads are cold and empty');
  assert.ok(r.lines.every((l) => !/\bmedal\b|\bunder\b/i.test(l.text)));
  const w = finalizeWithOfficialLyrics({ rawLines: raw, durationSec: 24, lrclib, officialText: 'Morning light across the river' }, () => ({ lines: raw, corrected: 0 }));
  assert.match(w.result.report.v3.candidate, /excerpt/);
  assert.equal(w.result.lines[0].text, 'Winter roads are cold and empty', 'a wrongly pre-cut "sung part" does not override the located part');
});

test('LRCLIB ranking without a known song length prefers the full-length entry over a snippet-length one', () => {
  const full = { id: 1, trackName: 'Lantern', artistName: 'Band', duration: 200, syncedLyrics: LRC };
  const snippet = { id: 2, trackName: 'Lantern', artistName: 'Band', duration: 30, syncedLyrics: LRC };
  assert.equal(rankLrclib([snippet, full], { title: 'Lantern', artist: 'Band' })[0].id, 1);
});

test('a clip whose AI transcript mishears a third of the words still verifies the song (long snippet); another song does not', () => {
  const lyrics = refLines.map((l) => l.text).join('\n');
  const misheard = 'winter roads are cold and empty silva frost upon the medal colling out your name in under hold the lantern high tonight sing it loud and let it shine';
  const ok = checkLrclibCandidate({ trackName: 'Lantern', artistName: 'Band', duration: 200, plainLyrics: lyrics }, { audioDurationSec: 25, snippet: misheard });
  assert.equal(ok.ok, true);
  const other = checkLrclibCandidate({ trackName: 'Lantern', artistName: 'Band', duration: 200, plainLyrics: lyrics }, { audioDurationSec: 25, snippet: 'we drive all night in a borrowed car with money in the glovebox and the radio on loud until the morning comes around again' });
  assert.equal(other.ok, false);
});

test('an official word heard as something else between two matched words takes the misheard word\'s time', () => {
  // "frost" sung 0.2 s later than the LRC's even spread and heard as "pizza"
  const heard = heardOf([7, 8, 9, 10, 11], 1, -38).map((w) => (w.text === 'frost' ? { text: 'pizza', start: w.start + 0.2, end: w.end + 0.2 } : w));
  const r = alignExcerpt({ heardLines: [{ text: heard.map((w) => w.text).join(' '), start: heard[0].start, end: heard[heard.length - 1].end, words: heard }], durationSec: 24, entries });
  assert.ok(r);
  const words = r!.lines.flatMap((l) => l.words);
  const frost = words.find((w) => w.text.toLowerCase() === 'frost');
  const heardPizza = heard.find((w) => w.text === 'pizza')!;
  assert.ok(frost, 'the official word is kept');
  assert.ok(!words.some((w) => /pizza/i.test(w.text)), 'the misheard word is not shown');
  assert.ok(Math.abs(frost!.start - heardPizza.start) < 0.02, `frost at ${frost!.start}, heard at ${heardPizza.start}`);
});

test('a single trailing syllable at clip end does not drag in an unsung next line or crush earlier anchors', () => {
  // Clip sings lines 12..15 cleanly, then catches one stray word "Hold" 0.2 s before clip end matching line 16 (not sung)
  const extraLrc = `${LRC}\n[01:18.00] Hold the lantern high tonight\n[01:22.00] `;
  const extEntries = parseSyncedLrc(extraLrc);
  const extRef = refLinesFromEntries(extEntries);
  const extWords = refWordsOf(extRef);
  const heard = extWords
    .filter((w) => w.line >= 12 && w.line <= 15)
    .map((w) => ({ text: w.text, start: (w.t as number) - 62, end: (w.t as number) - 61.7 }));
  // clip ends at 16.2 s; add one trailing stray word at 16.0 s matching line 16 word 0 ("Hold")
  heard.push({ text: 'Hold', start: 16.0, end: 16.15 });
  const r = alignExcerpt({ heardLines: [{ text: '', start: 0, end: 0, words: heard }], durationSec: 16.2, entries: extEntries });
  assert.ok(r);
  assert.deepEqual(
    r!.lines.map((l) => l.refLine),
    [12, 13, 14, 15]
  );
  // Last anchored word of line 15 stays at its real acoustic timestamp (~14.5 s), never crushed backwards
  const lastLine = r!.lines[r!.lines.length - 1];
  const expectedLast = heard[heard.length - 2].start;
  assert.ok(Math.abs(lastLine.words[lastLine.words.length - 1].start - expectedLast) < 0.15);
});

test('a mild speed-up (1.085x) over 25+ s is detected even when line-start words are misheard', () => {
  const speed = 1.085;
  const scale = 1 / speed;
  // Mishear the FIRST word of lines 4..9 so only mid/end words match cleanly
  const heard = refWords
    .filter((w) => w.line >= 3 && w.line <= 10)
    .map((w) => {
      const t = scale * ((w.t as number) - 22);
      const isFirst = w === refWords.find((x) => x.line === w.line);
      return { text: isFirst && w.line >= 4 ? 'mumble' : w.text, start: t, end: t + 0.25 };
    });
  const r = alignExcerpt({ heardLines: [{ text: '', start: 0, end: 0, words: heard }], durationSec: 32, entries });
  assert.ok(r);
  assert.ok(r!.speed && Math.abs(r!.speed - speed) < 0.04, `detected speed ${r!.speed} vs ${speed}`);
});

test('a multi-syllable official word split into 4-5 misheard words still gets the heard onset via gapHeard', () => {
  const longLrc = [
    '[00:00.00] Welcome home tonight',
    '[00:04.00] Supercalifragilistic so far away',
    '[00:08.00] Sing it loud again',
  ].join('\n');
  const e = parseSyncedLrc(longLrc);
  const heard: W[] = [
    { text: 'Welcome', start: 0.0, end: 0.5 },
    { text: 'home', start: 0.6, end: 1.0 },
    { text: 'tonight', start: 1.1, end: 1.6 },
    // 5 misheard short words starting at 3.55 s for the 1 long official word "Supercalifragilistic"
    { text: 'there', start: 3.55, end: 3.7 },
    { text: 'aint', start: 3.75, end: 3.9 },
    { text: 'no', start: 3.95, end: 4.1 },
    { text: 'bar', start: 4.15, end: 4.35 },
    { text: 'out', start: 4.4, end: 4.6 },
    { text: 'so', start: 5.0, end: 5.3 },
    { text: 'far', start: 5.4, end: 5.7 },
    { text: 'away', start: 5.8, end: 6.2 },
    { text: 'Sing', start: 8.0, end: 8.3 },
    { text: 'it', start: 8.35, end: 8.5 },
    { text: 'loud', start: 8.6, end: 8.9 },
    { text: 'again', start: 9.0, end: 9.5 },
  ];
  const r = alignExcerpt({ heardLines: [{ text: '', start: 0, end: 0, words: heard }], durationSec: 12, entries: e });
  assert.ok(r);
  const longWord = r!.lines[1].words[0];
  assert.equal(longWord.text, 'Supercalifragilistic');
  assert.ok(Math.abs(longWord.start - 3.55) < 0.05, `expected 3.55 got ${longWord.start}`);
});
