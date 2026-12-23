import test from 'node:test';
import assert from 'node:assert/strict';
import { findMissingSpans, mergeFilledLines, pickBestFill, type ExistingLine } from './missingWords';
import { runAddMissingWords } from './missingWordsClient';

const sing = (text: string, t0: number, step = 0.4) => text.split(' ').map((w, k) => ({ text: w, start: t0 + k * step, end: t0 + k * step + step * 0.9 }));
const line = (id: string, text: string, t0: number, extra: Partial<ExistingLine> = {}): ExistingLine => {
  const words = sing(text, t0);
  return { id, text, start: words[0].start, end: words[words.length - 1].end, words, ...extra };
};

test('findMissingSpans: a whole missing line and the missing half of a line are both found', () => {
  // line 1 has only its first half timed (0-1.6 s) while the singing goes on to 4 s; 10-14 s has no line at all
  const lines = [line('a', 'me quedo contigo hoy', 0), line('b', 'y nada mas', 6)];
  const phrases = [{ start: 0, end: 4 }, { start: 6, end: 7.2 }, { start: 10, end: 14 }];
  const spans = findMissingSpans(lines, phrases, 20);
  assert.equal(spans.length, 2);
  assert.ok(spans[0].start < 2 && spans[0].end > 3.5, JSON.stringify(spans));
  assert.ok(spans[1].start <= 10 && spans[1].end >= 14);
});

test('pickBestFill: the answer the other models agree with wins; made-up captions never do', () => {
  const real = [{ text: 'aunque se caiga el cielo', start: 0, end: 2, words: sing('aunque se caiga el cielo', 0) }];
  const best = pickBestFill([
    { source: 'groq-whisper', lines: real },
    { source: 'openrouter-whisper', lines: [{ text: 'aunque se caiga el cielo', start: 0.05, end: 2, words: sing('aunque se caiga el cielo', 0.05) }] },
    { source: 'whisperx', lines: [{ text: 'Subtítulos por la comunidad de Amara.org', start: 0, end: 2, words: sing('Subtítulos por la comunidad de Amara.org', 0) }] },
  ]);
  assert.ok(best && best.source !== 'whisperx');
  assert.equal(best!.lines[0].text, 'aunque se caiga el cielo');
  assert.equal(pickBestFill([{ source: 'groq-whisper', lines: [{ text: 'Thank you for watching!', start: 0, end: 1 }] }]), null);
});

test('mergeFilledLines: missing half joins its line, a missing line is added, nothing doubled, locked untouched', () => {
  const lines = [line('a', 'me quedo', 0), line('b', 'y nada mas', 6), line('c', 'no tocar', 12, { locked: true })];
  const heard = [
    { text: 'me quedo contigo hoy', words: sing('me quedo contigo hoy', 0) }, // first two already there
    { text: 'aunque se caiga el cielo', words: sing('aunque se caiga el cielo', 9) },
    { text: 'otra cosa', words: sing('otra cosa', 12.1) }, // inside the locked line
  ];
  const r = mergeFilledLines(lines, heard, 20);
  const texts = r.lines.map((l) => l.text);
  assert.deepEqual(texts, ['me quedo contigo hoy', 'y nada mas', 'aunque se caiga el cielo', 'no tocar']);
  assert.equal(r.wordsAdded, 2 + 5);
  assert.equal(r.linesAdded, 1);
  assert.ok(r.lines.every((l, i, a) => i === 0 || a[i - 1].start <= l.start));
});

test('runAddMissingWords: asks the server for each stretch, adds the agreed words, falls back to on-device', async () => {
  const lines = [line('a', 'me quedo', 0), line('b', 'y nada mas', 6)];
  const phrases = [{ start: 0, end: 1 }, { start: 6, end: 7.2 }, { start: 10, end: 14 }];
  const calls: string[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(url);
    // times are from the stretch start (the stretch starts 2 s before the singing)
    return new Response(JSON.stringify({ results: [{ source: 'groq-whisper', lines: [{ text: 'aunque se caiga el cielo', start: 2, end: 4, words: sing('aunque se caiga el cielo', 2) }] }], skipped: [{ source: 'whisperx', reason: 'needs REPLICATE_API_TOKEN' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  const r = await runAddMissingWords({ lines, audioBuffer: {} as AudioBuffer, durationSec: 20, vocalPhrases: phrases, fetchImpl, encode: async () => new Blob([new Uint8Array(4)]), local: null, mode: 'gaps' });
  assert.deepEqual(calls, ['/api/fill-missing']);
  assert.equal(r.wordsAdded, 5);
  assert.deepEqual(r.models, ['groq-whisper']);
  const added = r.lines.find((l) => l.text === 'aunque se caiga el cielo')!;
  assert.ok(Math.abs(added.start - 10) < 0.01, `added at ${added.start}`);

  // nothing from the server: on-device Whisper fills it
  const empty = (async () => new Response(JSON.stringify({ results: [], skipped: [] }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
  const local = (async () => ({ lines: [{ text: 'aunque se caiga', start: 2, end: 3.2, words: sing('aunque se caiga', 2) }] })) as never;
  const r2 = await runAddMissingWords({ lines, audioBuffer: {} as AudioBuffer, durationSec: 20, vocalPhrases: phrases, fetchImpl: empty, encode: async () => new Blob([new Uint8Array(4)]), local, mode: 'gaps' });
  assert.deepEqual(r2.models, ['local-whisper']);
  assert.equal(r2.wordsAdded, 3);
});

// 2026-12-23 user clip: "it inside, don't fake that s-." held for 4 s while more is sung
test('full listen: words the lyrics lack are added in time even when a stretched word covers the gap (no vocal phrases needed)', async () => {
  const held = line('a', 'put it inside dont fake that s', 1.6);
  held.words[held.words.length - 1].end = 7; // last word held over the missing words
  held.end = 7;
  const after = line('b', 'shake that s', 8.0);
  const heardAll = [...sing('put it inside dont fake that s', 1.6), ...sing('break it down and take it slow', 4.6), ...sing('shake that s', 8.0)];
  const reply = { results: [
    { source: 'gemini-agent', lines: [{ text: 'x', start: 0, end: 9, words: heardAll }] },
    { source: 'groq-whisper', lines: [{ text: 'x', start: 0, end: 9, words: heardAll.map((w) => ({ ...w, start: w.start + 0.05 })) }] },
  ], skipped: [] };
  let posts = 0;
  const fetchImpl = (async () => { posts++; return new Response(JSON.stringify(reply)); }) as unknown as typeof fetch;
  const r = await runAddMissingWords({ lines: [held, after], audioBuffer: {} as AudioBuffer, durationSec: 10, vocalPhrases: undefined, fetchImpl, encode: async () => new Blob([new Uint8Array(4)]), local: null });
  assert.equal(posts, 1);
  assert.equal(r.wordsAdded, 7, JSON.stringify(r.lines.map((l) => l.text)));
  const all = r.lines.flatMap((l) => l.words);
  // never doubled, in order, never overlapping
  assert.equal(all.filter((w) => w.text === 'shake').length, 1);
  for (let i = 1; i < all.length; i++) assert.ok(all[i].start >= all[i - 1].start && all[i - 1].end <= all[i].start + 0.05, `${all[i - 1].text} ${all[i].text}`);
  assert.ok(r.lines.some((l) => /break it down and take it slow/.test(l.text)));
});

test('full listen: a word only one of two models heard between lyric words is not added', async () => {
  const lines = [line('a', 'shake that thing', 0)];
  const reply = { results: [
    { source: 'groq-whisper', lines: [{ text: 'x', start: 0, end: 2, words: sing('shake that big thing', 0, 0.3) }] },
    { source: 'whisperx', lines: [{ text: 'x', start: 0, end: 2, words: sing('shake that thing', 0) }] },
  ] };
  const fetchImpl = (async () => new Response(JSON.stringify(reply))) as unknown as typeof fetch;
  const r = await runAddMissingWords({ lines, audioBuffer: {} as AudioBuffer, durationSec: 3, vocalPhrases: undefined, fetchImpl, encode: async () => new Blob([new Uint8Array(4)]), local: null });
  assert.equal(r.wordsAdded, 0);
});

test('listenWindows: long audio in overlapping ~40 s parts, each second kept once', async () => {
  const { listenWindows } = await import('./missingWords');
  const w = listenWindows(185);
  assert.ok(w.length >= 5);
  assert.equal(w[0].keepFrom, 0);
  assert.equal(w[w.length - 1].keepTo, 185);
  for (let i = 1; i < w.length; i++) assert.ok(Math.abs(w[i].keepFrom - w[i - 1].keepTo) < 1e-9);
});

test('finish to the end: lyrics that stop half-way get the rest, a repeated chorus included', async () => {
  const { unfinishedRanges } = await import('./missingWords');
  const { finishLyricsToEnd } = await import('./missingWordsClient');
  const lines = [line('a', 'nobody knows what i see', 0), line('b', 'everyone thinks im crazy', 2.5)];
  // audio is 12 s; lyrics stop at ~4 s
  const ranges = unfinishedRanges(lines, 12, undefined);
  assert.equal(ranges.length, 1);
  assert.ok(ranges[0].start < 4.5 && ranges[0].end === 12, JSON.stringify(ranges));
  const tail = [...sing('nobody knows what i see', 5), ...sing('nobody knows im waiting', 8)];
  let posts = 0;
  const fetchImpl = (async () => {
    posts++;
    // the first ask gets nothing; asked again it answers
    if (posts === 1) return new Response(JSON.stringify({ results: [], skipped: [{ source: 'gemini-agent', reason: 'busy' }] }));
    return new Response(JSON.stringify({ results: [{ source: 'groq-whisper', lines: [{ text: 'x', start: 0, end: 9, words: tail.map((w) => ({ ...w, start: w.start - ranges[0].start, end: w.end - ranges[0].start })) }] }] }));
  }) as unknown as typeof fetch;
  const r = await finishLyricsToEnd({ lines, audioBuffer: {} as AudioBuffer, durationSec: 12, vocalPhrases: undefined, fetchImpl, encode: async () => new Blob([new Uint8Array(4)]), local: null });
  assert.equal(posts, 2);
  assert.equal(r!.wordsAdded, 9, JSON.stringify(r!.lines.map((l) => l.text)));
  assert.ok(r!.lines[r!.lines.length - 1].end > 9);
});

test('finish to the end: nothing to do when the lyrics already reach the end or the rest has no singing', async () => {
  const { unfinishedRanges } = await import('./missingWords');
  const lines = [line('a', 'nobody knows what i see', 0)];
  assert.equal(unfinishedRanges(lines, 3, undefined).length, 0);
  assert.equal(unfinishedRanges(lines, 12, [{ start: 0, end: 2 }]).length, 0);
});
