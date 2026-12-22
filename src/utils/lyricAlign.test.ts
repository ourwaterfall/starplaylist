import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fitScaleOffset,
  forceAlignLyrics,
  linesFromTranscript,
  lineSyllableRate,
  placeLinesOnVoice,
  relaxRushedOnVoice,
  repairTextFromTranscripts,
  voicedSegments,
  type RefLyricLine,
} from './lyricAlign';
import { deepSyncLines, forceAlignReferences, heardAgreement, stripAdlibs } from './deepSync';
import { parseSyncedLrc } from './syncCore';
import { parseLrc } from './songProviders';
import { finalizeSyncedLines } from './syncPipeline';
import type { ImproveLine, SyncCandidate } from './improveSync';

/*
 * Synthetic timelines (Dec 2026): an intro gap, an instrumental break, a sped-up edit, a chorus that
 * repeats, an AI intro of made-up words, and LRC parsing edge cases. Every "heard" transcript is a
 * word list with times, like Groq Whisper / WhisperX return.
 */
type W = { text: string; start: number; end: number };

/** Words of `text` sung from `t0`, one every `step` s (a heard transcript). */
const sing = (text: string, t0: number, step = 0.35): W[] => text.split(/\s+/).map((w, k) => ({ text: w, start: +(t0 + k * step).toFixed(3), end: +(t0 + k * step + step * 0.9).toFixed(3) }));
const jitter = (ws: W[], d: number): W[] => ws.map((w, k) => ({ ...w, start: +(w.start + (k % 2 ? d : -d)).toFixed(3), end: +(w.end + (k % 2 ? d : -d)).toFixed(3) }));
const starts = (ls: Array<{ start: number }>) => ls.map((l) => l.start);
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

/** Vocal-band energy with the voice on in the given stretches (10 ms frames). */
function energy(dur: number, voiced: Array<[number, number]>) {
  const hop = 0.01;
  const n = Math.round(dur / hop);
  const e = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    const t = f * hop;
    e[f] = voiced.some(([a, b]) => t >= a && t < b) ? 0.8 : 0.05;
  }
  return { energy: e, hopSec: hop, activeThreshold: 0.3, durationSec: dur, onsets: [] as Array<{ t: number; strength: number; silenceBefore?: number }> };
}

/* ------------------------------------------ LRC ------------------------------------------ */

test('LRC: [mm:ss.xx], [mm:ss:xx], [mm:ss], 3-digit ms, several stamps per line', () => {
  const e = parseSyncedLrc('[00:01.50]a\n[00:02:25]b\n[00:03]c\n[00:04.125]d\n[00:10.00][00:20.00]chorus');
  assert.deepEqual(
    e.map((x) => [x.time, x.text]),
    [
      [1.5, 'a'],
      [2.25, 'b'],
      [3, 'c'],
      [4.125, 'd'],
      [10, 'chorus'],
      [20, 'chorus'],
    ]
  );
});

test('LRC: [offset] applies to the whole file, wherever it sits (positive = sooner)', () => {
  const late = parseSyncedLrc('[00:05.00]one\n[00:06.00]two\n[offset:+500]');
  assert.deepEqual(starts(late.map((x) => ({ start: x.time }))), [4.5, 5.5]);
  const neg = parseSyncedLrc('[offset:-250]\n[00:05.00]one');
  assert.equal(neg[0].time, 5.25);
});

test('LRC: metadata tags ignored, enhanced <mm:ss.xx> word stamps stripped, empty end markers kept', () => {
  const e = parseSyncedLrc('[ar:Someone]\n[ti:Song]\n[length:03:20]\n[00:01.00]<00:01.00>hey <00:01.40>you\n[00:03.00]');
  assert.deepEqual(
    e.map((x) => [x.time, x.text]),
    [
      [1, 'hey you'],
      [3, ''],
    ]
  );
});

test('LRC: the provider parser matches the sync parser (offset too)', () => {
  const lrc = '[offset:+1000]\n[00:12.34]a b\n[00:02:50]c';
  assert.deepEqual(
    parseLrc(lrc),
    parseSyncedLrc(lrc).map((x) => ({ time: +x.time.toFixed(3), text: x.text }))
  );
  assert.equal(parseLrc(lrc)[0].time, 1.5);
});

test('stripAdlibs drops bracketed backing vocals', () => {
  assert.equal(stripAdlibs('Before I make a move (ooh)'), 'Before I make a move');
  assert.equal(stripAdlibs('(ooh) (ah)'), '');
});

/* -------------------------------------- Fit and lines -------------------------------------- */

test('fitScaleOffset finds a sped-up edit and ignores an outlier', () => {
  // clip = 0.8 * lrc - 40 (1.25x edit starting 50 s into the song)
  const pairs = [50, 54, 58, 63, 70].map((x) => ({ x, y: 0.8 * x - 40 }));
  pairs.push({ x: 66, y: 30 }); // a match on the wrong line
  const f = fitScaleOffset(pairs)!;
  assert.ok(near(f.scale, 0.8, 0.01), `scale ${f.scale}`);
  assert.ok(near(f.offset, -40, 0.3), `offset ${f.offset}`);
  assert.equal(f.inliers, 5);
});

test('linesFromTranscript breaks at pauses and keeps lines short', () => {
  const ls = linesFromTranscript([...sing('one two three', 1), ...sing('four five', 4)]);
  assert.deepEqual(
    ls.map((l) => l.text),
    ['one two three', 'four five']
  );
});

/* ----------------------------------- Forced alignment ----------------------------------- */

const SONG: RefLyricLine[] = [
  { text: 'walking down the empty road tonight', time: 10 },
  { text: 'every light is fading out of sight', time: 14 },
  { text: 'hold me closer till the morning comes', time: 30 }, // after a 12 s instrumental break
  { text: 'we will dance until the morning sun', time: 34 },
];

test('forced alignment: an intro is left empty, the first line starts where the singing does', () => {
  // the clip has a 9.6 s intro: the song's 10 s line is sung at 9.6 s (offset -0.4)
  const heard = [...sing('walking down the empty road tonight', 9.6), ...sing('every light is fading out of sight', 13.6)];
  const cands: SyncCandidate[] = [
    { source: 'groq-whisper-plain', words: heard },
    { source: 'whisperx', words: jitter(heard, 0.04) },
  ];
  const r = forceAlignLyrics(SONG.slice(0, 2), cands, 20)!;
  assert.equal(r.report.applied, true);
  assert.ok(near(r.lines[0].start, 9.6, 0.1), `first line ${r.lines[0].start}`);
  assert.ok(near(r.lines[1].start, 13.6, 0.1), `second line ${r.lines[1].start}`);
  assert.ok(r.lines[0].words.every((w) => w.start >= 9.5), 'no word in the intro');
});

test('forced alignment: lines hold through an instrumental break and start after it on time', () => {
  // first verse and the line after the break are heard; the line right before the break was not
  const heard = [...sing('walking down the empty road tonight', 10), ...sing('hold me closer till the morning comes', 30), ...sing('we will dance until the morning sun', 34)];
  const cands: SyncCandidate[] = [
    { source: 'groq-whisper-plain', words: heard },
    { source: 'whisperx', words: jitter(heard, 0.03) },
  ];
  const r = forceAlignLyrics(SONG, cands, 40)!;
  assert.equal(r.report.applied, true);
  assert.deepEqual(
    r.lines.map((l) => l.text),
    SONG.map((l) => l.text)
  );
  // the unheard line starts at its LRC time, the break stays empty
  assert.ok(near(r.lines[1].start, 14, 0.15), `line 2 at ${r.lines[1].start}`);
  const l2 = r.lines[1];
  assert.ok(l2.words[l2.words.length - 1].start < 18, 'line 2 is not spread over the break');
  assert.ok(near(r.lines[2].start, 30, 0.1), `line after the break at ${r.lines[2].start}`);
  // nothing rushes: no line sung faster than a singer can
  for (const l of r.lines) assert.ok(lineSyllableRate(l as ImproveLine) < 7.5, `${l.text} rushed`);
});

test('forced alignment: a sped-up (1.25x) clip from the middle of the song is located by the words', () => {
  // clip time = 0.8 * song time - 6 -> the 10 s line at 2 s, the 30 s line at 18 s
  const heard = [
    ...sing('walking down the empty road tonight', 2, 0.28),
    ...sing('every light is fading out of sight', 5.2, 0.28),
    ...sing('hold me closer till the morning comes', 18, 0.28),
    ...sing('we will dance until the morning sun', 21.2, 0.28),
  ];
  const cands: SyncCandidate[] = [
    { source: 'groq-whisper-plain', words: heard },
    { source: 'whisperx', words: jitter(heard, 0.03) },
  ];
  const r = forceAlignLyrics(SONG, cands, 25)!;
  assert.ok(near(r.report.scale!, 0.8, 0.02), `scale ${r.report.scale}`);
  assert.ok(near(r.report.offset!, -6, 0.3), `offset ${r.report.offset}`);
  assert.deepEqual(
    starts(r.lines).map((t) => Math.round(t * 10) / 10),
    [2, 5.2, 18, 21.2]
  );
});

test('forced alignment: a repeated chorus is matched to the copy sung in the clip', () => {
  const song: RefLyricLine[] = [
    { text: 'say my name', time: 5 },
    { text: 'verse words go here now', time: 9 },
    { text: 'say my name', time: 40 },
    { text: 'bridge words come after', time: 44 },
  ];
  // the clip holds the second chorus (song 40 s -> clip 2 s) and the bridge
  const heard = [...sing('say my name', 2), ...sing('bridge words come after', 6)];
  const cands: SyncCandidate[] = [
    { source: 'groq-whisper-plain', words: heard },
    { source: 'whisperx', words: jitter(heard, 0.02) },
  ];
  const r = forceAlignLyrics(song, cands, 10)!;
  assert.equal(r.report.applied, true);
  assert.deepEqual(
    r.lines.map((l) => l.text),
    ['say my name', 'bridge words come after']
  );
  assert.ok(near(r.lines[0].start, 2, 0.1));
});

test('forced alignment: refuses a transcript of another song', () => {
  const heard = sing('completely different words about the sea and sky and stars', 1);
  const r = forceAlignLyrics(SONG, [{ source: 'groq-whisper-plain', words: heard }], 20);
  assert.ok(!r || !r.report.applied);
});

/* ------------------------------- Text repair (no official lyrics) ------------------------------- */

test('lines nobody heard (an AI intro of made-up words) are replaced by what the models heard', () => {
  // the import invented two intro lines and fired them off in 3 s; the real words are sung 0-5 s
  const lines: ImproveLine[] = [
    { text: 'a little bit honest little bit', start: 0.25, end: 1.5, words: sing('a little bit honest little bit', 0.25, 0.2) },
    { text: 'i wanna make love to you', start: 1.6, end: 3, words: sing('i wanna make love to you', 1.6, 0.2) },
    { text: 'hold me closer till the morning comes', start: 6, end: 8.5, words: sing('hold me closer till the morning comes', 6) },
  ];
  const heard = [...sing('been waiting for you to make a move', 0.3, 0.55), ...sing('hold me closer till the morning comes', 6)];
  const cands: SyncCandidate[] = [
    { source: 'groq-whisper-plain', words: heard },
    { source: 'whisperx', words: jitter(heard, 0.05) },
  ];
  const r = repairTextFromTranscripts(lines, cands, 10);
  assert.equal(r.report.applied, true);
  assert.equal(r.report.linesReplaced, 2);
  assert.equal(r.lines[0].text, 'been waiting for you to make a move');
  assert.equal(r.lines[r.lines.length - 1].text, 'hold me closer till the morning comes');
  // end to end: the deep sync output no longer rushes the intro
  const d = deepSyncLines({ lines, candidates: cands, durationSec: 10 });
  for (const l of d.lines) assert.ok(lineSyllableRate(l as ImproveLine) < 7.5, `${l.text} rushed`);
  assert.ok(d.report.textRepair?.applied);
});

test('text repair leaves heard lines and locked lines alone, and one model alone never adds lines', () => {
  const lines: ImproveLine[] = [{ text: 'hold me closer till the morning comes', start: 6, end: 8.5, words: sing('hold me closer till the morning comes', 6) }];
  const heard = [...sing('some words before it here', 1), ...sing('hold me closer till the morning comes', 6)];
  const one = repairTextFromTranscripts(lines, [{ source: 'groq-whisper-plain', words: heard }], 10);
  assert.equal(one.report.applied, false);
  const locked = repairTextFromTranscripts([{ ...lines[0], text: 'zzz qqq', words: sing('zzz qqq', 6), locked: true }], [{ source: 'a', words: heard }, { source: 'b', words: heard }], 10);
  assert.equal(locked.report.applied, false);
});

/* --------------------------------- Deep sync with the LRC --------------------------------- */

test('deep sync: synced lyrics + transcripts give the official lines at the heard times (wrong import text)', () => {
  const lrc = SONG.map((l) => `[00:${String(l.time).padStart(2, '0')}.00]${l.text}`).join('\n');
  const heard = [...sing('walking down the empty road tonight', 9.6), ...sing('every light is fading out of sight', 13.6), ...sing('hold me closer till the morning comes', 29.6), ...sing('we will dance until the morning sun', 33.6)];
  const cands: SyncCandidate[] = [
    { source: 'groq-whisper-plain', words: heard },
    { source: 'whisperx', words: jitter(heard, 0.04) },
  ];
  // the import: wrong words in the first line, everything squeezed into the first seconds
  const bad: ImproveLine[] = [
    { text: 'walking town empty rode', start: 0, end: 1, words: sing('walking town empty rode', 0, 0.2) },
    { text: 'every light fading out of sight', start: 1, end: 2, words: sing('every light fading out of sight', 1, 0.15) },
    { text: 'hold me closer till the morning comes', start: 2, end: 3, words: sing('hold me closer till the morning comes', 2, 0.12) },
    { text: 'we will dance until the morning sun', start: 3, end: 4, words: sing('we will dance until the morning sun', 3, 0.12) },
  ];
  const d = deepSyncLines({ lines: bad, candidates: cands, durationSec: 40, reference: { lrclib: { syncedLyrics: lrc } } });
  assert.deepEqual(
    d.lines.map((l) => l.text),
    SONG.map((l) => l.text)
  );
  const want = [9.6, 13.6, 29.6, 33.6];
  d.lines.forEach((l, i) => assert.ok(near(l.start, want[i], 0.12), `line ${i} at ${l.start}, sung at ${want[i]}`));
  assert.ok(heardAgreement(d.lines as ImproveLine[], cands) > 0.9);
});

test('forceAlignReferences: synced first (with times), then plain sheets, ad-libs dropped', () => {
  const refs = forceAlignReferences({ lrclib: { syncedLyrics: '[00:01.00]hello (hey)\n[00:02.00](ooh)\n[00:03.00]world', plainLyrics: 'hello\nworld' } });
  assert.deepEqual(refs[0], [
    { text: 'hello', time: 1 },
    { text: 'world', time: 3 },
  ]);
  assert.deepEqual(refs[1], [{ text: 'hello' }, { text: 'world' }]);
});

/* ------------------------------ No transcript: the voice decides ------------------------------ */

test('voicedSegments: bridges short gaps, keeps real pauses', () => {
  const a = energy(20, [
    [2, 4],
    [4.15, 6],
    [10, 12],
  ]);
  const segs = voicedSegments(a);
  assert.equal(segs.length, 2);
  assert.ok(near(segs[0].start, 2, 0.05) && near(segs[0].end, 6, 0.05));
  assert.ok(near(segs[1].start, 10, 0.05));
});

test('energy fallback: plain lines skip the intro and the instrumental break', () => {
  // intro 0-5 s, sung 5-9 s, break 9-16 s, sung 16-20 s
  const a = energy(24, [
    [5, 9],
    [16, 20],
  ]);
  const r = placeLinesOnVoice(['walking down the empty road tonight', 'hold me closer till the morning comes'], a, 24);
  assert.ok(near(r.lines[0].start, 5, 0.1), `line 1 at ${r.lines[0].start}`);
  assert.ok(near(r.lines[1].start, 16, 0.1), `line 2 at ${r.lines[1].start}`);
  assert.ok(r.lines[0].words.every((w) => w.start < 9), 'line 1 is not spread over the break');
});

test('energy fallback: four lines on two phrases each holding two lines', () => {
  const a = energy(30, [
    [2, 5],
    [5.6, 8.5],
    [15, 18],
    [18.6, 21.5],
  ]);
  const r = placeLinesOnVoice(['walking down the empty road tonight', 'every light is fading out of sight', 'hold me closer till the morning comes', 'we will dance until the morning sun'], a, 30);
  assert.deepEqual(
    starts(r.lines).map((t) => Math.round(t)),
    [2, 6, 15, 19]
  );
});

test('rushed lines (an intro fired off in 2 s) are re-laid on the voice; normal lines untouched', () => {
  const a = energy(20, [
    [1, 4.5],
    [5, 8],
    [10, 14],
  ]);
  const lines: ImproveLine[] = [
    { text: 'been waiting and waiting for you', start: 1, end: 1.8, words: sing('been waiting and waiting for you', 1, 0.12) },
    { text: 'to make a move before i make a move', start: 1.8, end: 2.6, words: sing('to make a move before i make a move', 1.8, 0.1) },
    { text: 'so baby come light me up', start: 10, end: 12.5, words: sing('so baby come light me up', 10, 0.4) },
  ];
  const r = relaxRushedOnVoice(lines, a, 20);
  assert.equal(r.relaxed, 2);
  for (const l of r.lines) assert.ok(lineSyllableRate(l) < 7.5, `${l.text} still rushed`);
  assert.ok(r.lines[1].words[r.lines[1].words.length - 1].start < 10, 'stays before the next line');
  assert.equal(r.lines[2], lines[2]);
  // the import pipeline applies it too (no transcript, audio analysis only)
  const f = finalizeSyncedLines({ rawLines: lines, durationSec: 20, analysis: { ...a, onsets: [] } as never });
  for (const l of f.lines.slice(0, 2)) assert.ok(lineSyllableRate(l as unknown as ImproveLine) < 7.5, `${l.text} rushed after finalize`);
});
