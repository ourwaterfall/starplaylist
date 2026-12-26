import test from 'node:test';
import assert from 'node:assert/strict';
import { doctorAsFixes, estimateSongOffset, fitLinesToVocals, isReady, lrclibReference, phrasesFromVocals, playThroughIssues, qualityScore, runFreeReview, type VocalEnergy } from './freeReviewAgent';
import { undoFixes, verifyLyrics, type ReviewLine } from './lyricsReview';
import { initialReviewState, reduceReviewEvent } from './lyricsReviewState';
import type { ReviewEvent } from '../server/lyricsReview';
import { measureTimingHealth } from './lyricTimingDoctor';
import type { LyricLine } from '../types/studio';

const line = (id: string, words: Array<[string, number, number]>, end?: number): ReviewLine => ({
  id,
  text: words.map((w) => w[0]).join(' '),
  start: words[0][1],
  end: end ?? words[words.length - 1][2],
  words: words.map(([text, start, e]) => ({ text, start, end: e })),
});

/** Vocal energy that is "singing" exactly over the given spans (10 ms frames), with phrase onsets. */
function vocalsOver(spans: Array<[number, number]>, dur: number): VocalEnergy {
  const hop = 0.01;
  const energy = new Float32Array(Math.ceil(dur / hop));
  for (const [a, b] of spans) for (let i = Math.floor(a / hop); i < Math.min(energy.length, Math.ceil(b / hop)); i++) energy[i] = 1;
  return { hopSec: hop, energy, activeThreshold: 0.5, onsets: spans.map(([a]) => ({ t: a, strength: 0.8, silenceBefore: 0.9 })) };
}

// the clip-1000033787 defects together: a backing line cutting a sung line, squeezed words, a stray word
const SONG = (): ReviewLine[] => [
  line('a', [['you', 13.76, 14.42], ["don't", 14.42, 14.78], ['need', 14.78, 14.92], ['no', 14.92, 15.16], ['papers', 15.16, 15.52]]),
  line('b', [['Hey,', 15.0, 15.17], ['hey,', 15.17, 15.33], ['oh', 15.33, 15.5]]),
  line('c', [['That', 15.52, 16.16], ['man', 16.16, 16.5], ['is', 16.5, 16.68], ['not', 16.68, 16.92], ['your', 16.92, 17.14], ['maker', 17.14, 17.5]]),
  line('d', [["I'm", 17.6, 17.7], ['gonna', 20.6, 20.62], ['take', 20.62, 20.64], ['a', 20.64, 20.66], ['good', 20.66, 20.68], ['girl', 20.68, 21.4]]),
];
const SINGING: Array<[number, number]> = [
  [13.7, 15.55],
  [15.55, 17.55],
  [20.2, 21.5],
];

test('free review: fixes cut-off, flashing and stray words, shows each step, ends "Ready" with a better score', async () => {
  const events: ReviewEvent[] = [];
  const out = await runFreeReview({ lines: SONG(), durationSec: 22, vocals: vocalsOver(SINGING, 22), reference: null, onEvent: (e) => events.push(e) });
  const h = measureTimingHealth(out.lines as unknown as LyricLine[], { minWordSec: 0.1 });
  assert.equal(h.hidden, 0);
  assert.equal(h.overlaps, 0);
  assert.equal(h.strays, 0);
  assert.equal(h.flashing, 0);
  const papers = out.lines.find((l) => l.id === 'a')!;
  assert.deepEqual(papers.words.map((w) => w.text), ['you', "don't", 'need', 'no', 'papers'], 'no sung word is dropped');
  assert.ok(out.fixes.some((f) => f.issue === 'stray'), 'the stray "I\'m" was fixed');
  assert.ok(out.fixes.some((f) => f.issue === 'backing' || f.issue === 'overlap'), 'the backing line no longer cuts the sung line');
  const girl = out.lines.find((l) => l.id === 'd')!;
  for (let i = 1; i < girl.words.length; i++) assert.ok(girl.words[i].start - girl.words[i - 1].start >= 0.1 - 1e-9, 'squeezed words spread');
  assert.equal(out.report.engine, 'free');
  assert.ok(out.report.quality!.score > out.report.quality!.scoreBefore, `${out.report.quality!.scoreBefore} -> ${out.report.quality!.score}`);
  assert.equal(out.report.quality!.ready, true, out.report.remaining.join('; '));
  // the panel: timing step first, one report at the very end, status done
  const steps = events.filter((e) => e.type === 'step').map((e) => (e as { id: string; status: string }).id + ':' + (e as { status: string }).status);
  assert.equal(steps[0], 'timing:active');
  assert.equal(events.filter((e) => e.type === 'report').length, 1);
  assert.equal(events[events.length - 1].type, 'report');
  let st = initialReviewState(SONG(), 'free');
  for (const e of events) st = reduceReviewEvent(st, e);
  assert.equal(st.status, 'done');
  assert.equal(st.steps.verify.status, 'done');
  assert.match(st.steps.verify.label, /Ready ✓ video prepared/);
});

test('free review: every change can be taken back (Undo all restores the words and times)', async () => {
  const before = SONG();
  const out = await runFreeReview({ lines: SONG(), durationSec: 22, vocals: vocalsOver(SINGING, 22), reference: null, onEvent: () => {} });
  const undone = undoFixes(out.lines, out.fixes);
  const key = (ls: ReviewLine[]) => ls.flatMap((l) => l.words.map((w) => `${w.text}@${w.start.toFixed(2)}`)).sort().join(' ');
  assert.equal(key(undone), key(before));
});

test('free review: a missing official word heard by the on-device listener is added; a wrong word is respelled', async () => {
  const lines = [
    line('a', [['you', 13.76, 14.42], ["don't", 14.42, 14.78], ['need', 14.78, 14.92], ['papers', 15.16, 15.52]]),
    line('c', [['That', 15.6, 16.16], ['man', 16.16, 16.5], ['is', 16.5, 16.68], ['not', 16.68, 16.92], ['your', 16.92, 17.14], ['baker', 17.14, 17.5]]),
    line('e', [['and', 17.6, 18.2], ["that's", 18.22, 18.56], ['why', 18.56, 18.78]]),
  ];
  const heard = [
    { text: 'you', start: 13.76, end: 14.42 },
    { text: "don't", start: 14.42, end: 14.78 },
    { text: 'need', start: 14.78, end: 14.92 },
    { text: 'no', start: 14.93, end: 15.15 },
    { text: 'papers', start: 15.16, end: 15.52 },
    { text: 'that', start: 15.6, end: 16.16 },
    { text: 'man', start: 16.16, end: 16.5 },
    { text: 'is', start: 16.5, end: 16.68 },
    { text: 'not', start: 16.68, end: 16.92 },
    { text: 'your', start: 16.92, end: 17.14 },
    { text: 'maker', start: 17.14, end: 17.5 },
  ];
  let listened = 0;
  const out = await runFreeReview({
    lines,
    durationSec: 19,
    vocals: vocalsOver([[13.7, 18.8]], 19),
    reference: async () => ({ text: "You don't need no papers\nThat man is not your maker\nAnd that's why", source: 'test' }),
    listen: async (req) => {
      listened++;
      return heard.filter((w) => w.end > req.start && w.start < req.end);
    },
    onEvent: () => {},
  });
  assert.ok(listened > 0, 'the on-device listener was asked');
  const words = out.lines.flatMap((l) => l.words.map((w) => w.text.toLowerCase()));
  assert.ok(words.includes('no'), `"no" added: ${words.join(' ')}`);
  assert.ok(words.includes('maker') && !words.includes('baker'), `"baker" respelled: ${words.join(' ')}`);
  assert.ok(out.fixes.some((f) => f.kind === 'add'));
  assert.ok(out.fixes.some((f) => f.kind === 'fix'));
});

test('a line sitting on silence next to its singing is moved onto the vocals; a song-wide delay is detected', () => {
  const v = vocalsOver([[2, 3], [5, 6], [8, 9], [11, 12], [14, 15], [17, 18]], 20);
  const late = [2, 5, 8, 11, 14, 17].map((s, i) => line(`l${i}`, [['la', s + 0.3, s + 0.6], ['di', s + 0.6, s + 0.95]]));
  const off = estimateSongOffset(late, v)!;
  assert.ok(off && Math.abs(off.offset + 0.3) < 0.02, JSON.stringify(off));
  const one = [line('x', [['hello', 6.4, 6.8], ['there', 6.8, 7.3]])];
  const fit = fitLinesToVocals(one, vocalsOver([[5.2, 6.3]], 10), 10, 1);
  assert.equal(fit.fixes.length, 1);
  assert.ok(fit.lines[0].start < 6.0, `moved to ${fit.lines[0].start}`);
  assert.equal(fit.fixes[0].issue, 'line-shift');
});

test('play-through check flags singing with no words and lines on silence', () => {
  const v = vocalsOver([[1, 3], [6, 9]], 10);
  const issues = playThroughIssues([line('a', [['one', 1, 1.5], ['two', 1.5, 2.5]]), line('b', [['in', 4, 4.4], ['silence', 4.4, 5]])], v, phrasesFromVocals(v), 10);
  assert.ok(issues.some((i) => i.type === 'missing' && i.start >= 5.9));
  assert.ok(issues.some((i) => i.type === 'timing' && /no singing/.test(i.note || '')));
});

test('quality score and the ready rule', () => {
  const clean = [line('a', [['hello', 1, 1.4], ['there', 1.5, 1.9]], 2.2)];
  const v = verifyLyrics(clean, { durationSec: 3 });
  const h = measureTimingHealth(clean as unknown as LyricLine[]);
  const s = qualityScore(v, h);
  assert.ok(s >= 95, String(s));
  assert.equal(isReady(v, h, s), true);
  const bad = doctorAsFixes(SONG(), 22, 1);
  assert.ok(bad.fixes.length >= 2);
});

test('official lyrics from LRCLIB (free, no key), by id or by search; nothing when the title is unknown', async () => {
  const calls: string[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(url);
    if (url.includes('/get/42')) return { ok: true, json: async () => ({ plainLyrics: 'one two three four' }) };
    return { ok: true, json: async () => [{ syncedLyrics: '[00:01.00] five six seven eight' }] };
  }) as unknown as typeof fetch;
  assert.equal((await lrclibReference({ lrclibId: 42, fetchImpl }))?.text, 'one two three four');
  assert.equal((await lrclibReference({ title: 'Song', artist: 'Band', fetchImpl }))?.text, 'five six seven eight');
  assert.equal(await lrclibReference({ title: 'Untitled project', fetchImpl }), null);
  assert.equal(calls.length, 2);
});
