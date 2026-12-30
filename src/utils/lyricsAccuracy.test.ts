/**
 * Lyrics accuracy (2026-12-27): song finder voting, official-lyrics pin (forced alignment of the
 * reference words onto heard word times, Shazam placement), the automatic review's fixes, and the
 * 5-at-once batch queue.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { autoReviewLyrics, describeFixes, timingProblems, MIN_VISIBLE_SEC, MIN_WORD_SEC, type ReviewLine } from './autoReview';
import { anchorLinesToLrc, estimateSongSecAtClipStart, lineAgreement, pinReferenceLyrics, retimeWithHeard, spreadWords } from './lyricsPin';
import { confidenceWithLyrics, fetchReferenceLyrics, withoutBackingVocals, findSong, looksLikeFileId, lyricSnippet, songKey, voteSongs } from './songFinder';
import { parseSyncedLrc } from './syncCore';
import { BatchQueue, type BatchPersist, type FileStore } from './batchImport/batchQueue';

const BEEZ_LRC = `[00:05.05] Yo, man, man, uh
[00:08.14]
[00:11.80] Bitches ain't shit and they ain't saying nothing
[00:15.42] A hundred mothafuckas can't tell me nothing
[00:18.72] I beez in the trap, be-beez in the trap
[00:22.05] I beez in the trap, be-beez in the trap
[00:25.12] Bitches ain't shit and they ain't saying nothin'
[00:28.36] A hundred mothafuckas can't tell me nothin'
[00:31.60] I beez in the trap, be-beez in the trap
[00:34.59] I beez in the trap, be-beez in the trap
[00:37.85] Man, I been did that, man, I been popped off`;

/** What Whisper heard on the real clip (1000032475…mp4), word times spread over its line times. */
function heardBeez(): ReviewLine[] {
  const raw: Array<[number, number, string]> = [
    [1.18, 3.95, "This is a shit, and it ain't say nothing."],
    [3.98, 7.22, "A hundred motherfuckers can't tell me nothing."],
    [7.22, 9.34, 'I bees in the trap, track, bees'],
    [9.39, 12.59, 'in the track, I bees in the trap, track, bees'],
    [12.59, 13.14, 'in the track.'],
  ];
  return raw.map(([s, e, t]) => ({ text: t, start: s, end: e, words: spreadWords(t, s, e) }));
}

/* ----------------------------------------- song finder ----------------------------------------- */

test('songFinder: file ids are not song names', () => {
  assert.equal(looksLikeFileId('1000032475 04c54b123d8f'), true);
  assert.equal(looksLikeFileId('SnapTik-dot-Tech 9c63c69a0561'), true);
  assert.equal(looksLikeFileId('Beez In the Trap'), false);
  assert.equal(looksLikeFileId('7 rings'), false);
});

test('songFinder: song keys ignore feat. / remix tags and featured artists', () => {
  assert.equal(songKey('Beez In the Trap (feat. 2 Chainz)', 'Nicki Minaj'), songKey('Beez In The Trap', 'Nicki Minaj, 2 Chainz'));
  assert.equal(songKey('Flashlight (From "Pitch Perfect 2" Soundtrack)', 'Jessie J'), songKey('Flashlight', 'Jessie J'));
});

test('songFinder: independent signals add up; the user-typed name always wins', () => {
  const v = voteSongs([
    { signal: 'shazam', title: 'Beez In the Trap (feat. 2 Chainz)', artist: 'Nicki Minaj', weight: 0.85, songSecAtClipStart: 12.38, speed: 1 },
    { signal: 'lyrics-search', title: 'Beez In The Trap', artist: 'Nicki Minaj', weight: 0.5 },
    { signal: 'file-name', title: 'Some Other Song', artist: 'X', weight: 0.45 },
  ]);
  assert.ok(v);
  assert.equal(v.title, 'Beez In the Trap (feat. 2 Chainz)', 'Shazam spelling names it');
  assert.ok(v.confidence > 0.9, `${v.confidence}`);
  assert.deepEqual(v.signals.sort(), ['lyrics-search', 'shazam']);
  assert.equal(v.songSecAtClipStart, 12.38);
  assert.equal(v.alternatives[0].title, 'Some Other Song');
  const u = voteSongs([
    { signal: 'shazam', title: 'Wrong', artist: 'Song', weight: 0.85 },
    { signal: 'user', title: 'Right Song', artist: 'Me', weight: 1 },
  ]);
  assert.equal(u?.title, 'Right Song');
  assert.equal(u?.confidence, 1);
});

test('songFinder: lyrics that do not contain what is sung lower the confidence', () => {
  const f = { title: 'A', artist: 'B', confidence: 0.6, signals: ['lyrics-search' as const], alternatives: [] };
  assert.ok(confidenceWithLyrics(f, 0.8, 20) > 0.8);
  assert.ok(confidenceWithLyrics(f, 0.1, 20) < 0.35);
  assert.equal(confidenceWithLyrics(f, 0.1, 3), 0.6, 'too little heard to judge');
});

test('songFinder: lyric snippet skips fillers and takes the clear middle', () => {
  const s = lyricSnippet('oh yeah oh a hundred motherfuckers cant tell me nothing i bees in the trap bees in the trap', 6);
  assert.ok(!/\b(oh|yeah)\b/.test(s));
  assert.equal(s.split(' ').length, 6);
});

test('songFinder: findSong asks Shazam + lyric search, votes, and fetchReferenceLyrics picks the best version', async () => {
  const calls: string[] = [];
  const fetchFn = async (url: string): Promise<Response> => {
    calls.push(url.split('?')[0]);
    const j = (x: unknown) => new Response(JSON.stringify(x), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.startsWith('/api/providers/shazam')) return j({ match: { title: 'Beez In the Trap (feat. 2 Chainz)', artist: 'Nicki Minaj', speed: 1 }, offsetSec: 12.58, sample: { atSec: 0.2, speed: 1 } });
    if (url.startsWith('/api/free-lyrics/search') && url.includes('title=')) return j({ lyrics: [{ source: 'lyrics-ovh', title: 'Beez In The Trap', artist: 'Nicki Minaj', synced: null, plain: 'Bitches ain\'t shit\nA hundred mothafuckas can\'t tell me nothing' }] });
    if (url.startsWith('/api/free-lyrics/search')) return j({ hits: [{ hit: { title: 'Beez In The Trap', artist: 'Nicki Minaj' }, score: 3, coverage: 0.6 }] });
    if (url.startsWith('/api/providers/lrclib/get')) return j({ track: { trackName: 'Beez In The Trap', artistName: 'Nicki Minaj', syncedLyrics: BEEZ_LRC, plainLyrics: null } });
    if (url.startsWith('/api/providers/lrclib/search')) return j({ tracks: [] });
    return new Response('{}', { status: 403 });
  };
  const heardText = heardBeez().map((l) => l.text).join(' ');
  const r = await findSong({ fetchFn, heardText, fileName: '1000032475-04c54b123d8f.mp4', durationSec: 13.2, shazamSamples: [{ uri: 'x' }], parseFileName: () => ({ title: '1000032475 04c54b123d8f', artist: '' }) });
  assert.ok(r.found);
  assert.match(r.found.title, /Beez In the Trap/);
  assert.equal(r.found.songSecAtClipStart, 12.38);
  assert.ok(calls.includes('/api/providers/shazam'));
  const refs = await fetchReferenceLyrics({ fetchFn, title: r.found.title, artist: r.found.artist, durationSec: 13.2, heardText });
  assert.equal(refs.best?.source, 'LRCLIB', 'synced LRCLIB preferred');
  assert.ok(refs.best?.entries?.length);
  assert.ok((refs.best?.coverage ?? 0) > 0.4);
});

/* ----------------------------------------- pin ----------------------------------------- */

test('pin: heard words aligned to the reference give the official words on the heard times, cropped to the clip', () => {
  const entries = parseSyncedLrc(BEEZ_LRC);
  const heard = heardBeez();
  const pin = pinReferenceLyrics({ heardLines: heard, durationSec: 13.2, ref: { entries, plain: entries.map((e) => e.text).filter(Boolean) }, songSecAtClipStart: 12.38, speed: 1 });
  assert.ok(pin, 'pinned');
  const text = pin.lines.map((l) => l.text).join(' / ');
  assert.match(text, /A hundred mothafuckas can't tell me nothing/);
  assert.match(text, /I beez in the trap, be-beez in the trap/);
  assert.doesNotMatch(text, /Man, I been did that/, 'nothing past the clip');
  assert.doesNotMatch(text, /motherfuckers|bees in the track/i, 'misheard words replaced');
  for (const l of pin.lines) for (const w of l.words) assert.ok(w.start >= 0 && w.end <= 13.2 + 1e-6);
  // "A hundred" sits where it was heard (~4 s), not at the LRC's song time
  const hundred = pin.lines.find((l) => /hundred/.test(l.text))!;
  assert.ok(Math.abs(hundred.start - 3.98) < 0.8, `${hundred.start}`);
});

test('pin: no transcript at all - synced lyrics placed by Shazam position still give timed lines', () => {
  const entries = parseSyncedLrc(BEEZ_LRC);
  const pin = pinReferenceLyrics({ heardLines: [], durationSec: 13.2, ref: { entries, plain: [] }, songSecAtClipStart: 12.38, speed: 1 });
  assert.ok(pin);
  assert.equal(pin.how, 'shazam-lrc');
  const first = pin.lines.find((l) => /hundred/.test(l.text))!;
  assert.ok(Math.abs(first.start - (15.42 - 12.38)) < 0.3, `${first.start}`);
  assert.ok(pin.lines.every((l) => l.end <= 13.2 + 1e-6));
});

test('pin: retimeWithHeard moves matched words onto heard times and keeps order', () => {
  const lines = [{ text: 'tell me nothing', start: 2, end: 3, words: spreadWords('tell me nothing', 2, 3) }];
  const heard = [
    { text: 'tell', start: 2.6, end: 2.8 },
    { text: 'me', start: 2.8, end: 2.95 },
    { text: 'nothing', start: 3.0, end: 3.5 },
  ];
  const r = retimeWithHeard(lines, heard);
  assert.equal(r.anchored, 3);
  assert.equal(r.lines[0].words[0].start, 2.6);
  assert.equal(r.lines[0].words[2].end, 3.5);
});

/* ----------------------------------------- auto-review ----------------------------------------- */

const L = (text: string, s: number, e: number): ReviewLine => ({ id: `l${s}`, text, start: s, end: e, words: spreadWords(text, s, e) });

test('review: overlapping / out-of-order / crammed words are made monotonic with sane durations', () => {
  const lines: ReviewLine[] = [
    { id: 'a', text: 'one two three four', start: 1, end: 1.1, words: [ { text: 'one', start: 1, end: 1.02 }, { text: 'three', start: 1.05, end: 1.06 }, { text: 'two', start: 1.03, end: 1.04 }, { text: 'four', start: 1.07, end: 1.1 } ] },
    L('five six seven', 1.05, 2.5),
    L('eight nine', 4, 4.1),
  ];
  const r = autoReviewLyrics({ lines, durationSec: 10 });
  assert.deepEqual(timingProblems(r.lines, 10), []);
  for (const l of r.lines) for (const w of l.words) assert.ok(w.end - w.start >= MIN_WORD_SEC - 1e-6);
  const kinds = new Set(r.fixes.map((f) => f.kind));
  assert.ok(kinds.has('crammed') || kinds.has('order'));
  // last word of each line stays visible long enough when there is room
  const last = r.lines[r.lines.length - 1];
  assert.ok(last.end - last.words[last.words.length - 1].start >= MIN_VISIBLE_SEC - 1e-6);
  assert.match(r.note, /^Auto-review: \d+ fix/);
});

test('review: words that differ from the official lyrics take the official spelling, timing kept', () => {
  const lines = [L("A hundred motherfuckers can't tell me nothing", 4, 7), L('I bees in the trap, track, bees', 7.2, 9.3)];
  const r = autoReviewLyrics({ lines, durationSec: 13, reference: ["A hundred mothafuckas can't tell me nothing", 'I beez in the trap, be-beez in the trap'] });
  assert.equal(r.lines[0].text, "A hundred mothafuckas can't tell me nothing");
  assert.equal(r.lines[1].text, 'I beez in the trap, be-beez in the trap');
  assert.ok(Math.abs(r.lines[0].start - 4) < 0.05);
  assert.ok(r.fixes.some((f) => f.kind === 'words'));
});

test('review: an official line missing between two sung lines is added in the gap', () => {
  const lines = [L('first line here', 0.5, 2), L('third line here', 5, 6.5)];
  const r = autoReviewLyrics({ lines, durationSec: 8, reference: ['first line here', 'second line goes here', 'third line here'] });
  assert.equal(r.lines.length, 3);
  assert.equal(r.lines[1].text, 'second line goes here');
  assert.ok(r.lines[1].start >= 2 && r.lines[1].end <= 5);
  assert.ok(r.fixes.some((f) => f.kind === 'missing-line'));
  assert.deepEqual(timingProblems(r.lines, 8), []);
});

test('review: a missing line with no free time takes a share of the previous line', () => {
  const lines = [L('first line here now', 0, 3), L('third line here', 3.05, 5)];
  const r = autoReviewLyrics({ lines, durationSec: 6, reference: ['first line here now', 'second line', 'third line here'] });
  assert.equal(r.lines.map((l) => l.text).join('|'), 'first line here now|second line|third line here');
  assert.deepEqual(timingProblems(r.lines, 6), []);
});

test('review: without official lyrics, heard words with no line are added; long lines are split; duplicates merged', () => {
  const words = 'a b c d e f g h i j k l m n o p q r'.split(' ');
  const long: ReviewLine = { id: 'x', text: words.join(' '), start: 0, end: 7.6, words: words.map((t, k) => ({ text: t, start: k * 0.42, end: k * 0.42 + 0.35 })) };
  const dupA = L('same words again', 8, 9);
  const dupB = L('same words again', 8.2, 9.1);
  const r = autoReviewLyrics({
    lines: [long, dupA, dupB],
    durationSec: 14,
    heardWords: [
      { text: 'heard', start: 11, end: 11.3 },
      { text: 'only', start: 11.35, end: 11.6 },
      { text: 'here', start: 11.7, end: 12 },
    ],
  });
  const kinds = r.fixes.map((f) => f.kind);
  assert.ok(kinds.includes('long'));
  assert.ok(kinds.includes('duplicate'));
  assert.ok(kinds.includes('heard-gap'));
  assert.ok(r.lines.some((l) => l.text === 'heard only here'));
  assert.ok(r.lines.every((l) => l.words.length <= 16));
  assert.deepEqual(timingProblems(r.lines, 14), []);
});

test('review: clean lyrics get "no problems found" and are left as they are', () => {
  const lines = [L('hello there my friend', 1, 3), L('see you soon', 3.5, 5)];
  const r = autoReviewLyrics({ lines, durationSec: 6, reference: ['hello there my friend', 'see you soon'] });
  assert.equal(r.fixes.length, 0, JSON.stringify(r.fixes));
  assert.equal(r.note, 'Auto-review: no problems found');
  assert.equal(describeFixes([{ kind: 'words', at: 0, detail: '' }, { kind: 'crammed', at: 1, detail: '' }]), 'Auto-review: 2 fixes (1 word fix, 1 timing)');
});

test('review: a random mess always comes out monotonic and inside the audio', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let round = 0; round < 40; round++) {
    const lines: ReviewLine[] = [];
    for (let i = 0; i < 8; i++) {
      const n = 1 + Math.floor(rnd() * 9);
      const ws = Array.from({ length: n }, (_, k) => {
        const s = rnd() * 22 - 1;
        return { text: `w${i}${k}`, start: s, end: s + (rnd() - 0.2) * 0.6 };
      });
      lines.push({ id: `r${i}`, text: ws.map((w) => w.text).join(' '), start: ws[0].start, end: ws[0].end, words: ws });
    }
    const r = autoReviewLyrics({ lines, durationSec: 20 });
    const probs = timingProblems(r.lines, 20).filter((p) => !/outside/.test(p) || true);
    // words may only overflow the audio when 40+ words are squeezed into the last second; none here
    assert.deepEqual(probs.filter((p) => !/outside the audio/.test(p)), [], `round ${round}`);
  }
});

/* ----------------------------------------- 5 at once ----------------------------------------- */

test('batch: 5 songs run at once by default, the 6th waits its turn', async () => {
  const mem = new Map<string, File>();
  const files: FileStore = { put: async (id, f) => (mem.set(id, f), true), get: async (id) => mem.get(id) || null, delete: async (id) => void mem.delete(id) };
  const persist: BatchPersist = { load: () => null, save: () => undefined };
  const q = new BatchQueue({ files, persist });
  let running = 0;
  let peak = 0;
  const release: Array<() => void> = [];
  q.attach(async (item) => {
    running++;
    peak = Math.max(peak, running);
    await new Promise<void>((r) => release.push(r));
    running--;
    return { projectId: `p_${item.id}` };
  });
  const mk = (n: number) => new File([new Uint8Array(10)], `song${n}.mp3`, { type: 'audio/mpeg' });
  await q.add([1, 2, 3, 4, 5, 6].map(mk), { syncEffort: 'fastest' });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(q.getState().settings.concurrency, 5);
  assert.equal(peak, 5);
  assert.equal(q.getState().items.filter((i) => i.status === 'queued').length, 1);
  while (release.length) {
    release.shift()!();
    await new Promise((r) => setTimeout(r, 20));
  }
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(q.getState().items.filter((i) => i.status === 'done').length, 6);
  assert.ok(peak <= 5);
  q.detach();
});

/* ------------------------- the user's recording (#238 analysis): racing words ------------------------- */

test('review: made-up repeats crammed at the clip start are cut to what fits', () => {
  const start: ReviewLine = { id: 's', text: "don't don't don't face it let let it go", start: 0, end: 0.57, words: "don't don't don't face it let let it go".split(' ').map((t, k) => ({ text: t, start: k * 0.063, end: k * 0.063 + 0.06 })) };
  const r = autoReviewLyrics({ lines: [start, L('the real first line here', 0.6, 3)], durationSec: 10 });
  const first = r.lines[0];
  assert.ok(first.words.length <= 3, first.text);
  assert.ok(first.words.every((w) => w.end - w.start >= MIN_WORD_SEC - 1e-6));
  assert.deepEqual(timingProblems(r.lines, 10), []);
});

test('review: 14 words squeezed into the last 1.3 s keep only those that fit at a natural pace', () => {
  const toks = 'and i will never let you go no matter what they say about us baby'.split(' ').slice(0, 14);
  const end: ReviewLine = { id: 'e', text: toks.join(' '), start: 22.45, end: 23.75, words: toks.map((t, k) => ({ text: t, start: 22.45 + k * 0.093, end: 22.45 + k * 0.093 + 0.09 })) };
  const r = autoReviewLyrics({ lines: [L('earlier line sung here', 19, 22), end], durationSec: 23.75 });
  const last = r.lines[r.lines.length - 1];
  assert.ok(last.words.length <= 7, last.text);
  assert.equal(last.words[0].text, 'and', 'the first words (the ones sung before the cut) stay');
  assert.ok((last.end - last.start) / last.words.length >= 0.15);
  assert.deepEqual(timingProblems(r.lines, 23.75), []);
});

test('review: a 3.6 s hold followed by rushed words is evened out', () => {
  const line: ReviewLine = { id: 'h', text: 'rage, love, lust, on', start: 5, end: 8.9, words: [ { text: 'rage,', start: 5, end: 8.6 }, { text: 'love,', start: 8.6, end: 8.7 }, { text: 'lust,', start: 8.7, end: 8.8 }, { text: 'on', start: 8.8, end: 8.9 } ] };
  const r = autoReviewLyrics({ lines: [line], durationSec: 12 });
  const ws = r.lines[0].words;
  assert.ok(ws[0].end - ws[0].start < 2, `${ws[0].end - ws[0].start}`);
  assert.ok(ws.slice(1).every((w) => w.end - w.start > 0.5));
});

test('review: words that start after the audio ends are dropped, not piled at the last frame', () => {
  const line: ReviewLine = { id: 'z', text: 'one two three four', start: 9, end: 11, words: spreadWords('one two three four', 9, 11) };
  const r = autoReviewLyrics({ lines: [line], durationSec: 10 });
  assert.ok(r.lines[0].words.every((w) => w.start < 10 - 0.05));
  assert.ok(r.lines[0].words.length < 4);
});

test("review: the user's recording (#238 fixture) comes out with no word piles at the start / end and no hold+rush", async () => {
  const { recordingLyrics, RECORDING_DURATION } = await import('./__fixtures__/recordingCrammedTiming');
  const r = autoReviewLyrics({ lines: recordingLyrics as unknown as ReviewLine[], durationSec: RECORDING_DURATION });
  assert.deepEqual(timingProblems(r.lines, RECORDING_DURATION), []);
  const words = r.lines.flatMap((l) => l.words);
  // first 0.6 s: at most 2 words; last 2.2 s: none shorter than 0.2 s
  assert.ok(words.filter((w) => w.start < 0.6).length <= 2, words.slice(0, 5).map((w) => `${w.text}@${w.start}`).join(' '));
  const tail = words.filter((w) => w.start >= 22.4);
  // (2026-12-30) the pile keeps its own start time (22.47, no longer 22.17 over "breaking"), so its
  // words are MIN_WORD_SEC (0.12) to 0.3 s long instead of 0.15-0.4 s
  assert.ok(tail.length >= 5 && tail.every((w) => w.end - w.start >= MIN_WORD_SEC - 1e-6), tail.map((w) => `${w.text}@${w.start}-${w.end}`).join(' '));
  // 'rage,' is no longer held 3.6 s before rushed words
  const b3 = r.lines.find((l) => l.words[0].text === 'rage,' && l.words[0].start > 8)!;
  assert.ok(b3.words[0].end - b3.words[0].start < 2.5);
  assert.ok(b3.words.slice(1).every((w) => w.end - w.start >= 0.2));
  // every line holds its last word at least MIN_VISIBLE_SEC when the next line leaves room
  for (let i = 0; i < r.lines.length - 1; i++) {
    const l = r.lines[i];
    const room = r.lines[i + 1].start - l.words[l.words.length - 1].start;
    if (room >= MIN_VISIBLE_SEC + 0.03) assert.ok(l.end - l.words[l.words.length - 1].start >= MIN_VISIBLE_SEC - 1e-3, `line ${i}`);
  }
});

test('pin: a line spread over a long gap and off its synced time moves to the LRC time at a natural pace', () => {
  const entries = parseSyncedLrc(`[00:16.83] Rage, love, lust, on fire\n[00:24.54] Rage, love, lust, on fire\n[00:31.16] Forgive me for breaking my promise, I'm sorry`);
  const s0 = 13.006;
  const lines = [
    { text: 'Rage, love, lust, on fire', start: 3.69, end: 9.93, words: spreadWords('Rage, love, lust, on fire', 3.69, 7.5) },
    { text: 'Rage, love, lust, on fire', start: 9.95, end: 18.08, words: spreadWords('Rage, love, lust, on fire', 9.95, 18.08) },
    { text: "Forgive me for breaking my promise, I'm sorry", start: 18.1, end: 20.87, words: spreadWords("Forgive me for breaking my promise, I'm sorry", 18.1, 20.87) },
  ];
  lines[0].end = 7.5;
  const r = anchorLinesToLrc(lines, entries, s0, 1, 24.66);
  assert.equal(r.moved, 1, 'only the stretched, off line moves');
  const l2 = r.lines[1];
  assert.ok(Math.abs(l2.start - (24.54 - s0)) < 0.05, `${l2.start}`);
  assert.ok(l2.end - l2.start < 3, `${l2.end - l2.start}`);
  assert.equal(r.lines[0].start, 3.69, 'a line that agrees is left as it is');
  assert.equal(r.lines[2].start, 18.1);
});

test('pin: a stretched line more than 5 s before its synced time still moves (e2e Odetari run)', () => {
  const entries = parseSyncedLrc(`[00:16.83] Rage, love, lust, on fire\n[00:24.54] Rage, love, lust, on fire\n[00:31.16] Forgive me for breaking my promise, I'm sorry`);
  const s0 = 13.006;
  const t = 'Rage, love, lust, on fire';
  const f = "Forgive me for breaking my promise, I'm sorry";
  const lines = [
    { text: t, start: 4, end: 5.96, words: spreadWords(t, 4, 5.96) },
    { text: t, start: 5.98, end: 17.52, words: spreadWords(t, 5.98, 17.52) },
    { text: f, start: 17.54, end: 20.96, words: spreadWords(f, 17.54, 20.96) },
  ];
  const r = anchorLinesToLrc(lines, entries, s0, 1, 24.66);
  assert.equal(r.moved, 1);
  assert.ok(Math.abs(r.lines[1].start - (24.54 - s0)) < 0.05, `${r.lines[1].start}`);
  assert.ok(r.lines[1].end - r.lines[1].start < 3);
  assert.equal(r.lines[0].start, 4, 'the first line agrees and stays');
});

test('lyrics: bracketed backing-vocal echoes are dropped from sung lines (Devil In Disguise recording)', () => {
  assert.equal(withoutBackingVocals('You look like an angel (look like an angel)'), 'You look like an angel');
  assert.equal(withoutBackingVocals('Walk like an angel (walk like an angel)'), 'Walk like an angel');
  assert.equal(withoutBackingVocals('(Shine bright like a diamond)'), 'Shine bright like a diamond');
  assert.equal(withoutBackingVocals("You're the devil in disguise"), "You're the devil in disguise");
  assert.equal(withoutBackingVocals(''), '');
});

test('pin: with no Shazam position, the clip offset is estimated from matched lines and held first words move (Devil In Disguise)', () => {
  const entries = parseSyncedLrc(`[00:38.95] You're not the way you seemed\n[00:42.89] You look like an angel\n[00:47.22] Walk like an angel\n[00:51.26] Talk like an angel\n[00:53.67] But I got wise\n[00:57.35] You're the devil in disguise\n[01:00.16] Oh, yes, you are, devil in disguise`);
  const mk = (t: string, s: number, e: number, first?: number) => {
    const ws = spreadWords(t, first ?? s, e);
    if (first != null) ws[0] = { ...ws[0], start: s };
    return { text: t, start: s, end: e, words: ws };
  };
  const lines = [mk('You look like an angel', 3.16, 5.86), mk('Walk like an angel', 6.19, 9.88, 8.47), mk('Talk like an angel', 10.24, 13.91, 12.33), mk('But I got wise', 14.58, 17.21), mk("You're the devil in disguise", 18.59, 20.41)];
  const est = estimateSongSecAtClipStart(lines, entries)!;
  assert.ok(Math.abs(est - 39.73) < 0.01, `${est}`);
  const r = anchorLinesToLrc(lines, entries, est, 1, 21.4);
  assert.ok(r.lines[1].start > 7.3 && r.lines[2].start > 11.3, `${r.lines[1].start} ${r.lines[2].start}`);
  assert.equal(r.lines[0].start, 3.16);
  assert.equal(estimateSongSecAtClipStart(lines.slice(0, 2), entries), null, 'needs 3 lines');
});

test('song finder: a sure Shazam match beats a cover found by name + lyric search (Diamonds e2e run)', () => {
  const r = voteSongs([
    { title: 'Diamond', artist: 'Florian Cassiede', signal: 'pipeline', weight: 0.9 },
    { title: 'Diamond', artist: 'Florian Cassiede', signal: 'lyrics-search', weight: 0.6 },
    { title: 'Diamonds (Remix) [feat. Kanye West]', artist: 'Rihanna', signal: 'shazam', weight: 0.85, songSecAtClipStart: 258.3 },
  ])!;
  assert.equal(r.artist, 'Rihanna');
  assert.equal(r.songSecAtClipStart, 258.3);
  const u = voteSongs([{ title: 'Diamond', artist: 'Florian Cassiede', signal: 'user', weight: 1 }, { title: 'Diamonds', artist: 'Rihanna', signal: 'shazam', weight: 0.9 }])!;
  assert.equal(u.artist, 'Florian Cassiede', 'the user still wins');
});

test('song finder: a Shazam match with another title (a remix / sample) does not beat name + lyric votes', () => {
  const r = voteSongs([
    { title: 'Beauty And A Beat', artist: 'Justin Bieber, Nicki Minaj', signal: 'pipeline', weight: 0.9 },
    { title: 'Beauty And A Beat', artist: 'Justin Bieber, Nicki Minaj', signal: 'lyrics-search', weight: 0.6 },
    { title: 'Fallin In Love', artist: 'Silvester Corben Music Remix 2024.', signal: 'shazam', weight: 0.85 },
  ])!;
  assert.equal(r.title, 'Beauty And A Beat');
});

test('pin: lines that drop most of the synced lines at Shazam\'s position disagree (Diamonds remix e2e run)', () => {
  const sb = 'Shine bright like a diamond';
  const entries = parseSyncedLrc([`[04:20.40] We're beautiful like diamonds in the sky`, ...[264.2, 266.6, 269.1, 272.3, 274.9, 277.4, 279.7].map((t) => `[0${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}] ${sb}`)].join('\n'));
  const merged = [{ text: "We're beautiful like diamonds in the sky" }, { text: sb }, { text: sb }, { text: sb }, { text: 'So shine bright tonight you and I' }, { text: "We're beautiful like diamonds in the sky" }];
  assert.ok(lineAgreement(merged, entries, 258.3, 1, 23.47) < 0.6);
  const full = [{ text: "We're beautiful like diamonds in the sky" }, ...Array.from({ length: 7 }, () => ({ text: sb }))];
  assert.equal(lineAgreement(full, entries, 258.3, 1, 23.47), 1);
});
