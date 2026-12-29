import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignOfficialToHeard,
  officialLinesFromLrclib,
  tidyTimings,
  wordSimilarity,
  finishReasonOf,
  isRefusalReason,
  lrcToClipLines,
  parseLenientLyrics,
  parseLrcText,
  placeholderLines,
  planSegments,
  plainLyricsToClipLines,
  qualityBadge,
  readQualityValue,
  rescuePrompt,
  runRescueLadder,
  stitchSegments,
  synthesizeTimings,
  worseQuality,
  makeQuality,
  type RescueStep,
} from './transcribeRescue';

test('lenient parse: clean JSON with lines', () => {
  const r = parseLenientLyrics('{"lines":[{"text":"hello there","start":1,"end":2.5},{"text":"second line","start":3,"end":4}]}', 20);
  assert.ok(r);
  assert.equal(r.format, 'json');
  assert.equal(r.timed, true);
  assert.equal(r.lines.length, 2);
  assert.equal(r.lines[0].start, 1);
});

test('lenient parse: fenced, truncated JSON keeps complete lines', () => {
  const raw = 'Here you go:\n```json\n{"title":"x","lines":[{"text":"one two","start":0.5,"end":1.5},{"text":"three four","start":2,"end":3},{"text":"cut of';
  const r = parseLenientLyrics(raw, 10);
  assert.ok(r);
  assert.equal(r.lines.length, 2);
  assert.equal(r.lines[1].text, 'three four');
});

test('lenient parse: milliseconds are scaled to seconds', () => {
  const r = parseLenientLyrics('[{"text":"a b","start":1000,"end":2000},{"text":"c d","start":5000,"end":6500}]', 10);
  assert.ok(r);
  assert.equal(r.lines[1].start, 5);
});

test('lenient parse: JSON without times gets synthesized timings', () => {
  const r = parseLenientLyrics('{"lines":[{"text":"no times here"},{"text":"nor here"}]}', 12, [{ start: 2, end: 10 }]);
  assert.ok(r);
  assert.equal(r.timed, false);
  assert.ok(r.lines[0].start >= 2 && r.lines[1].end <= 10.01);
});

test('lenient parse: LRC lines', () => {
  const r = parseLenientLyrics('[00:01.20] first words\n[00:04.00] next words\n[00:07.50] last words', 10);
  assert.ok(r);
  assert.equal(r.format, 'lrc');
  assert.deepEqual(r.lines.map((l) => l.start), [1.2, 4, 7.5]);
  assert.equal(r.lines[0].end, 4);
});

test('lenient parse: "0:12 - words" timestamps', () => {
  const r = parseLenientLyrics('0:01 - hey there\n0:05 - how are you\n0:09 - fine thanks', 12);
  assert.ok(r);
  assert.equal(r.format, 'timestamps');
  assert.equal(r.lines[1].start, 5);
  assert.equal(r.lines[1].text, 'how are you');
});

test('lenient parse: plain text drops prose and spreads lines', () => {
  const r = parseLenientLyrics('Here are the lyrics:\nI walk alone\nOn the empty road', 10);
  assert.ok(r);
  assert.equal(r.format, 'plain');
  assert.equal(r.lines.length, 2);
  assert.ok(r.lines[0].start < r.lines[1].start);
});

test('lenient parse: tags only / empty is null', () => {
  assert.equal(parseLenientLyrics('', 10), null);
  assert.equal(parseLenientLyrics('[00:00.00] (instrumental)', 10), null);
  assert.equal(parseLenientLyrics('♪ ♪ ♪', 10), null);
});

test('synthesizeTimings stays inside vocal phrases and in order', () => {
  const lines = synthesizeTimings(['a b c', 'd e', 'f'], 30, [{ start: 5, end: 10 }, { start: 20, end: 25 }]);
  assert.equal(lines.length, 3);
  for (const l of lines) assert.ok((l.start >= 5 && l.start <= 10.01) || (l.start >= 20 && l.start <= 25.01));
  assert.ok(lines[0].start < lines[1].start && lines[1].start < lines[2].start);
});

test('planSegments covers the clip with overlaps and respects the cap', () => {
  const s = planSegments(70, 25, 4);
  assert.equal(s.length, 3);
  assert.equal(s[0].start, 0);
  assert.equal(s[s.length - 1].end, 70);
  assert.ok(s[1].start < s[0].end);
  assert.equal(planSegments(300, 25, 4).length, 4);
});

test('stitchSegments offsets times and drops overlap duplicates', () => {
  const out = stitchSegments(
    [
      { offsetSec: 0, endSec: 21.5, lines: [{ text: 'first line', start: 2, end: 4 }, { text: 'on the cut', start: 20, end: 21.4 }] },
      { offsetSec: 20, endSec: 40, lines: [{ text: 'On the cut!', start: 0.2, end: 1.4 }, { text: 'later line', start: 5, end: 7 }] },
    ],
    40
  );
  assert.deepEqual(out.map((l) => l.text), ['first line', 'on the cut', 'later line']);
  assert.equal(out[2].start, 25);
});

test('LRCLIB fallback: whole-song (sped up) clip scales the LRC times', () => {
  const entries = parseLrcText('[00:10.00] line one\n[00:20.00] line two\n[00:30.00] line three');
  const r = lrcToClipLines(entries, 32, 40);
  assert.ok(r);
  assert.equal(r.how, 'scaled');
  assert.equal(r.lines[0].start, 8);
});

test('LRCLIB fallback: short clip spreads the first lines', () => {
  const entries = parseLrcText(Array.from({ length: 40 }, (_, i) => `[${String(Math.floor((i * 4) / 60)).padStart(2, '0')}:${String((i * 4) % 60).padStart(2, '0')}.00] line ${i}`).join('\n'));
  const r = lrcToClipLines(entries, 15, 180, [{ start: 1, end: 14 }]);
  assert.ok(r);
  assert.equal(r.how, 'spread');
  assert.ok(r.lines.length >= 2 && r.lines.length <= 5);
  assert.ok(r.lines.every((l) => l.end <= 15));
});

test('plain lyrics fitted to a clip skip section headers', () => {
  const lines = plainLyricsToClipLines('[Chorus]\nla di da\nsing it now\n\nagain', 12);
  assert.ok(lines.length >= 1);
  assert.ok(!lines.some((l) => l.text.startsWith('[')));
});

test('placeholder lines follow the vocal phrases and are editable', () => {
  const p = placeholderLines(30, [{ start: 1, end: 3 }, { start: 3.3, end: 5 }, { start: 10, end: 26 }]);
  assert.ok(p.length >= 3);
  assert.ok(p.every((l) => l.text === '…' && l.words?.length === 1));
  const none = placeholderLines(20, []);
  assert.ok(none.length >= 4);
});

test('finishReasonOf finds RECITATION in several shapes', () => {
  assert.equal(finishReasonOf({ candidates: [{ finishReason: 'RECITATION' }] }), 'RECITATION');
  assert.equal(finishReasonOf({ status: 'incomplete', incomplete_details: { reason: 'x', finish_reason: 'SAFETY' } }), 'incomplete:SAFETY');
  assert.equal(finishReasonOf({ status: 'completed', outputs: [] }), '');
  assert.ok(isRefusalReason('RECITATION'));
  assert.ok(!isRefusalReason('STOP'));
});

test('quality helpers', () => {
  assert.equal(qualityBadge(makeQuality('lrclib-synced')), 'From LRCLIB');
  assert.equal(qualityBadge(makeQuality('placeholder')), 'Add lyrics');
  assert.equal(worseQuality(makeQuality('segments'), makeQuality('transcript'))?.source, 'transcript');
  assert.equal(readQualityValue({ level: 'partial', source: 'segments' })?.level, 'partial');
  assert.equal(readQualityValue({ level: 'bogus', source: 'x' }), null);
  assert.match(rescuePrompt({ durationSec: 20 }), /\[mm:ss\.xx\]/);
});

/* ----------------------- the ladder against mocked Gemini answers ----------------------- */

type Answer = { kind: 'ok'; text: string } | { kind: 'empty' } | { kind: 'recitation' } | { kind: '429' } | { kind: 'malformed' };

function mockGemini(answers: Answer[]) {
  let i = 0;
  const calls: number[] = [];
  const ask = async (): Promise<string> => {
    const a = answers[Math.min(i, answers.length - 1)];
    calls.push(i++);
    if (a.kind === 'ok') return a.text;
    if (a.kind === 'empty') return '';
    if (a.kind === 'malformed') return '{"lines":[{"text": , ]';
    if (a.kind === 'recitation') throw new Error('Candidate was blocked due to RECITATION');
    throw Object.assign(new Error('429 RESOURCE_EXHAUSTED quota'), { status: 429 });
  };
  return { ask, calls };
}

function geminiSteps(ask: () => Promise<string>, durationSec: number, extra: RescueStep[] = []): RescueStep[] {
  return [
    {
      source: 'rephrased',
      minCalls: 1,
      run: async (ctx) => parseLenientLyrics(await ctx.call(ask), durationSec)?.lines || null,
    },
    {
      source: 'segments',
      minCalls: 2,
      run: async (ctx) => {
        const segs = planSegments(durationSec, 10, Math.min(3, ctx.remaining()));
        const parts = [];
        for (const s of segs) {
          try {
            const txt = await ctx.call(ask);
            parts.push({ offsetSec: s.start, endSec: s.end, lines: parseLenientLyrics(txt, s.end - s.start)?.lines || [] });
          } catch {
            /* a failed segment leaves a gap */
          }
        }
        return stitchSegments(parts, durationSec);
      },
    },
    ...extra,
  ];
}

test('ladder: success on the re-worded ask', async () => {
  const g = mockGemini([{ kind: 'ok', text: '[00:01.00] hello world\n[00:03.00] again' }]);
  const out = await runRescueLadder(geminiSteps(g.ask, 20), { durationSec: 20, maxCalls: 3 });
  assert.ok(out);
  assert.equal(out.quality.source, 'rephrased');
  assert.equal(out.calls, 1);
});

test('ladder: RECITATION then segments succeed (stitched with offsets)', async () => {
  const g = mockGemini([{ kind: 'recitation' }, { kind: 'ok', text: '[00:01.00] part one words' }, { kind: 'ok', text: '[00:02.00] part two words' }]);
  const out = await runRescueLadder(geminiSteps(g.ask, 20), { durationSec: 20, maxCalls: 3, reason: 'RECITATION' });
  assert.ok(out);
  assert.equal(out.quality.source, 'segments');
  assert.equal(out.quality.level, 'partial');
  assert.equal(out.quality.reason, 'RECITATION');
  assert.equal(out.lines.length, 2);
  assert.ok(out.lines[1].start > 10);
  assert.ok(out.calls <= 3);
});

test('ladder: empty and malformed answers fall through to LRCLIB', async () => {
  const g = mockGemini([{ kind: 'empty' }, { kind: 'malformed' }, { kind: 'empty' }]);
  const lrc: RescueStep = {
    source: 'lrclib-synced',
    minCalls: 0,
    run: async () => lrcToClipLines(parseLrcText('[00:02.00] official one\n[00:08.00] official two'), 20, 21)?.lines || null,
  };
  const out = await runRescueLadder(geminiSteps(g.ask, 20, [lrc]), { durationSec: 20, maxCalls: 3 });
  assert.ok(out);
  assert.equal(out.quality.source, 'lrclib-synced');
  assert.equal(out.quality.level, 'lrclib');
  assert.ok(out.calls <= 3, `calls ${out.calls}`);
});

test('ladder: 429 stops further Gemini calls (no quota storm)', async () => {
  const g = mockGemini([{ kind: '429' }]);
  const transcript: RescueStep = { source: 'transcript', minCalls: 0, run: async () => synthesizeTimings(['heard words here'], 20) };
  let slept = 0;
  const out = await runRescueLadder(geminiSteps(g.ask, 20, [transcript]), { durationSec: 20, maxCalls: 6, sleep: async (ms) => void (slept += ms) });
  assert.ok(out);
  assert.equal(out.quality.source, 'transcript');
  assert.ok(g.calls.length <= 2, `made ${g.calls.length} calls after a 429`);
  assert.ok(slept > 0, 'backed off once');
});

test('ladder: already rate limited skips AI steps entirely', async () => {
  const g = mockGemini([{ kind: 'ok', text: '[00:01.00] never used' }]);
  const out = await runRescueLadder(geminiSteps(g.ask, 20), { durationSec: 20, maxCalls: 3, rateLimited: true });
  assert.equal(out, null);
  assert.equal(g.calls.length, 0);
});

test('ladder: budget cap is honoured', async () => {
  const g = mockGemini([{ kind: 'empty' }]);
  await runRescueLadder(geminiSteps(g.ask, 40), { durationSec: 40, maxCalls: 3 });
  assert.ok(g.calls.length <= 3, `made ${g.calls.length} calls`);
});

/* ------------------------- merge / align: official words on heard timing ------------------------- */


const OFFICIAL = [
  'In the morning light I wake',
  'Every promise that we make',
  'Hold me closer, never break',
  'We are dancing in the rain',
  'Washing all away the pain',
  'Nothing ever stays the same',
];

test('align: misheard words are corrected, heard timing kept', () => {
  // the clip sings lines 3-4 of the song (mid-song TikTok clip), with mishearings
  const heard = [
    { text: 'hold me closer never brake', start: 1.0, end: 3.0, words: [
      { text: 'hold', start: 1.0, end: 1.3 }, { text: 'me', start: 1.3, end: 1.5 }, { text: 'closer', start: 1.5, end: 2.1 },
      { text: 'never', start: 2.1, end: 2.5 }, { text: 'brake', start: 2.5, end: 3.0 } ] },
    { text: 'we are dancin in the reign', start: 4.0, end: 6.0, words: [
      { text: 'we', start: 4.0, end: 4.2 }, { text: 'are', start: 4.2, end: 4.4 }, { text: 'dancin', start: 4.4, end: 5.0 },
      { text: 'in', start: 5.0, end: 5.2 }, { text: 'the', start: 5.2, end: 5.4 }, { text: 'reign', start: 5.4, end: 6.0 } ] },
  ];
  const r = alignOfficialToHeard(heard, OFFICIAL, 10);
  assert.ok(r);
  assert.deepEqual(r.officialRange, [2, 3]);
  assert.deepEqual(r.lines.map((l) => l.text), [OFFICIAL[2], OFFICIAL[3]]);
  const closer = r.lines[0].words!.find((w) => w.text.startsWith('closer'))!;
  assert.equal(closer.start, 1.5, 'matched word keeps its heard time');
  const brk = r.lines[0].words!.at(-1)!;
  assert.equal(brk.text, 'break');
  assert.ok(brk.start >= 2.4 && brk.start <= 2.6, `unmatched word placed between neighbours (${brk.start})`);
  assert.equal(r.lines[1].start, 4.0);
});

test('align: a different song (few matches) returns null', () => {
  const heard = [{ text: 'completely other words entirely different song', start: 0, end: 4 }];
  assert.equal(alignOfficialToHeard(heard, OFFICIAL, 10), null);
});

test('align: output is monotonic with no overlaps', () => {
  const heard = synthesizeTimings(['in the morning light i wake', 'every promise that we make', 'hold me closer never break'], 9);
  const r = alignOfficialToHeard(heard, OFFICIAL, 9);
  assert.ok(r);
  for (let i = 0; i < r.lines.length; i++) {
    const l = r.lines[i];
    if (i) assert.ok(l.start >= r.lines[i - 1].end, 'lines do not overlap');
    for (let k = 1; k < l.words!.length; k++) assert.ok(l.words![k].start >= l.words![k - 1].end - 1e-9, 'words in order');
    assert.ok(l.words![0].start >= l.start - 1e-9 && l.words!.at(-1)!.end <= l.end + 1e-9);
  }
});

test('tidyTimings fixes overlaps, out-of-order words and snaps to phrase onsets', () => {
  const out = tidyTimings(
    [
      { text: 'a b', start: 1.1, end: 3.5, words: [{ text: 'a', start: 1.1, end: 2 }, { text: 'b', start: 1.5, end: 3.5 }] },
      { text: 'c d', start: 3.0, end: 5, words: [{ text: 'c', start: 3.0, end: 4 }, { text: 'd', start: 3.9, end: 5 }] },
    ],
    10,
    [{ start: 1.0, end: 3 }]
  );
  assert.equal(out[0].start, 1.0, 'snapped to the phrase onset');
  assert.ok(out[0].end <= out[1].start, 'no overlap');
  assert.ok(out[0].words![1].start >= out[0].words![0].end - 1e-9);
});

test('wordSimilarity and official lines from LRCLIB', () => {
  assert.equal(wordSimilarity('Rain', 'rain,'), 1);
  assert.ok(wordSimilarity('dancin', 'dancing') >= 0.7);
  assert.ok(wordSimilarity('cat', 'house') < 0.5);
  assert.deepEqual(officialLinesFromLrclib({ syncedLyrics: '[00:01.00] one\n[00:02.00] two' }), ['one', 'two']);
  assert.deepEqual(officialLinesFromLrclib({ plainLyrics: '[Chorus]\nthree\n\nfour' }), ['three', 'four']);
});
