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
  const r = await runAddMissingWords({ lines, audioBuffer: {} as AudioBuffer, durationSec: 20, vocalPhrases: phrases, fetchImpl, encode: async () => new Blob([new Uint8Array(4)]), local: null });
  assert.deepEqual(calls, ['/api/fill-missing']);
  assert.equal(r.wordsAdded, 5);
  assert.deepEqual(r.models, ['groq-whisper']);
  const added = r.lines.find((l) => l.text === 'aunque se caiga el cielo')!;
  assert.ok(Math.abs(added.start - 10) < 0.01, `added at ${added.start}`);

  // nothing from the server: on-device Whisper fills it
  const empty = (async () => new Response(JSON.stringify({ results: [], skipped: [] }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
  const local = (async () => ({ lines: [{ text: 'aunque se caiga', start: 2, end: 3.2, words: sing('aunque se caiga', 2) }] })) as never;
  const r2 = await runAddMissingWords({ lines, audioBuffer: {} as AudioBuffer, durationSec: 20, vocalPhrases: phrases, fetchImpl: empty, encode: async () => new Blob([new Uint8Array(4)]), local });
  assert.deepEqual(r2.models, ['local-whisper']);
  assert.equal(r2.wordsAdded, 3);
});
