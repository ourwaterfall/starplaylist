/**
 * Lyrics Review agent loop on mocked Gemini / reference answers (no network, no key).
 * The mock "Gemini" answers each re-listen from the fixture's ground truth in the same JSON shape the
 * real model is asked for ({ words: [{ w, s, e }] } in ms of the excerpt), parsed by the real parser.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';
import multer from 'multer';
import type { AddressInfo } from 'node:net';
import { runLyricsReview, type ReviewDeps, type ReviewEvent } from './lyricsReview.ts';
import { createLyricsReviewRouter } from './lyricsReviewRoute.ts';
import { buildCheckPrompt, buildListenPrompt, checkPieces, parseCheckAnswer, parseListenAnswer } from './lyricsReviewPrompts.ts';
import { flattenWords, referenceTokens, undoFixes, verifyLyrics, type ReviewLine } from '../utils/lyricsReview.ts';
import { extractSseFrames } from '../utils/transcribeStream.ts';

interface Fixture {
  durationSec: number;
  truth: Array<{ text: string; start: number; end: number; words: Array<{ text: string; start: number; end: number }> }>;
  generated: ReviewLine[];
  vocalPhrases: Array<{ start: number; end: number }>;
  reference: { lrclibSynced: string; sheetPlain: string };
}
const fx = JSON.parse(fs.readFileSync(new URL('../utils/__fixtures__/lyrics-review-dropped-chorus.json', import.meta.url), 'utf8')) as Fixture;
const truthWords = fx.truth.flatMap((l) => l.words);
const lrcPlain = fx.reference.lrclibSynced.split('\n').map((l) => l.replace(/^\[[^\]]*\]/, '')).join('\n');

/** A fake Gemini: what is sung in the window, as the model's JSON (ms of the excerpt, small jitter). */
function fakeGeminiAnswer(start: number, end: number, opts: { misspell?: Record<string, string>; drop?: (w: string) => boolean } = {}) {
  return {
    words: truthWords
      .filter((w) => w.start >= start - 0.05 && w.end <= end + 0.05)
      .filter((w) => !opts.drop?.(w.text))
      .map((w, k) => ({ w: opts.misspell?.[w.text] ?? w.text, s: Math.round((w.start - start) * 1000) + (k % 3) * 7 - 7, e: Math.round((w.end - start) * 1000) })),
  };
}

function mockDeps(over: Partial<ReviewDeps> & { calls?: Array<{ start: number; end: number }> } = {}): ReviewDeps {
  const calls = over.calls;
  return {
    reference: async () => ({ text: lrcPlain, source: 'LRCLIB synced' }),
    listen: async (req) => {
      calls?.push({ start: req.start, end: req.end });
      return parseListenAnswer(fakeGeminiAnswer(req.start, req.end), { start: req.start, end: req.end });
    },
    finalCheck: async () => [],
    sleep: async () => undefined,
    ...over,
  };
}

const textOf = (ls: ReadonlyArray<ReviewLine>) => flattenWords(ls).map((w) => w.text.toLowerCase().replace(/[^a-z']/g, '')).join(' ');
const truthText = truthWords.map((w) => w.text.toLowerCase().replace(/[^a-z']/g, '')).join(' ');

test('the agent restores the chorus Gemini dropped, every missing word, the misheard word, and verifies 100%', async () => {
  const events: ReviewEvent[] = [];
  const calls: Array<{ start: number; end: number }> = [];
  const before = verifyLyrics(fx.generated, { ref: referenceTokens(lrcPlain), vocalPhrases: fx.vocalPhrases, durationSec: fx.durationSec });
  assert.ok(before.completeness! < 0.8, `before: ${before.completeness}`);
  const report = await runLyricsReview({ lines: fx.generated, durationSec: fx.durationSec, vocalPhrases: fx.vocalPhrases }, mockDeps({ calls }), (e) => events.push(e));
  assert.ok(report, JSON.stringify(events.filter((e) => e.type === 'error')));
  assert.equal(report!.completeness, 1);
  assert.equal(report!.verify.ok, true, report!.verify.problems.join('; '));
  assert.equal(report!.ok, true);
  assert.equal(textOf(report!.lines), truthText, 'exactly the sung words, in order');
  // the restored chorus sits on its sung times
  const after = flattenWords(report!.lines);
  for (const tw of truthWords) {
    const w = after.find((x) => Math.abs(x.start - tw.start) < 0.06 && x.text.toLowerCase().replace(/[^a-z']/g, '') === tw.text.toLowerCase().replace(/[^a-z']/g, ''));
    assert.ok(w, `"${tw.text}" at ${tw.start} restored on its time`);
  }
  // only the broken parts were re-heard (not the whole song)
  const heardSec = calls.reduce((n, c) => n + (c.end - c.start), 0);
  assert.ok(heardSec < fx.durationSec * 0.6, `re-heard ${heardSec.toFixed(1)} s of ${fx.durationSec} s`);
  // the live stream: steps, findings, each fix, verification
  const logs = events.filter((e) => e.type === 'log').map((e) => (e as { text: string }).text);
  assert.ok(logs.some((t) => /Found \d+ missing words/.test(t)), 'reports what is missing');
  assert.ok(logs.some((t) => /collapsed/.test(t)), 'names the collapsed repeat');
  assert.ok(logs.some((t) => /^Re-listening \d+:\d\d–\d+:\d\d/.test(t)));
  assert.ok(logs.some((t) => /^Added "baby i" at /i.test(t)), logs.join('\n'));
  assert.ok(logs.some((t) => /^Fixed "nice" → "knife"/.test(t)));
  assert.ok(logs.some((t) => /^Verified: 100% of official words present, 0 gaps/.test(t)));
  const fixes = events.filter((e) => e.type === 'fix');
  assert.equal(fixes.length, report!.fixes.length);
  assert.ok(report!.fixes.some((f) => f.kind === 'retime'), 'zero-length / overlapping words re-timed');
  assert.ok(events.some((e) => e.type === 'lines'), 'lines streamed while fixing');
  const steps = events.filter((e) => e.type === 'step').map((e) => `${(e as { id: string }).id}:${(e as { status: string }).status}`);
  for (const s of ['reference:done', 'compare:done', 'gaps:done', 'relisten:done', 'retime:done', 'final:done', 'verify:done']) assert.ok(steps.includes(s), `${s} in ${steps.join(',')}`);
  // Undo all gives back exactly the lyrics before
  const undone = undoFixes(report!.lines, report!.fixes);
  assert.equal(textOf(undone), textOf(fx.generated));
});

test('a reference that only MARKS the repeat ("[Chorus]" with no body, "(x2)") still restores the dropped chorus', async () => {
  const report = await runLyricsReview(
    { lines: fx.generated, durationSec: fx.durationSec, vocalPhrases: fx.vocalPhrases },
    mockDeps({ reference: async () => ({ text: fx.reference.sheetPlain, source: 'Genius' }) }),
    () => undefined
  );
  assert.ok(report);
  assert.equal(report!.completeness, 1);
  assert.equal(textOf(report!.lines), truthText);
});

test('never invents: a word the reference expects but nobody heard is only added into an anchored slot with singing', async () => {
  // Gemini never hears "the" (sung softly): it still goes in from the official lyrics (marked), nothing else does
  const deps = mockDeps({ listen: async (req) => parseListenAnswer(fakeGeminiAnswer(req.start, req.end, { drop: (w) => w === 'the' }), req) });
  const report = await runLyricsReview({ lines: fx.generated, durationSec: fx.durationSec, vocalPhrases: fx.vocalPhrases }, deps, () => undefined);
  assert.ok(report);
  const refFix = report!.fixes.filter((f) => f.source === 'reference');
  assert.ok(refFix.length >= 1 && refFix.every((f) => f.words.every((w) => w.text === 'the')), JSON.stringify(refFix.map((f) => f.label)));
  assert.equal(report!.completeness, 1);
});

test('without a reference, a heard word is added only where the audio has singing with no words', async () => {
  const events: ReviewEvent[] = [];
  const report = await runLyricsReview({ lines: fx.generated, durationSec: fx.durationSec, vocalPhrases: fx.vocalPhrases }, mockDeps({ reference: async () => null }), (e) => events.push(e));
  assert.ok(report);
  assert.equal(report!.completeness, null);
  // the dropped chorus is a vocal gap: heard and restored
  assert.ok(textOf(report!.lines).includes('my heart baby i will find you no matter how far you go baby i will find you so far far away dam dam'));
  assert.ok(report!.fixes.filter((f) => f.kind === 'add').every((f) => f.source === 'heard' && !/official/.test(f.label)));
  assert.ok(report!.verify.uncoveredVocal.length === 0);
});

test('locked lines are never changed', async () => {
  const lines = fx.generated.map((l) => (l.id === 'g10' ? { ...l, locked: true } : l));
  const report = await runLyricsReview({ lines, durationSec: fx.durationSec, vocalPhrases: fx.vocalPhrases }, mockDeps(), () => undefined);
  const locked = report!.lines.find((l) => l.id === 'g10')!;
  assert.equal(locked.text, fx.generated.find((l) => l.id === 'g10')!.text, 'still says "nice"');
  assert.ok(report!.remaining.length > 0, 'and the report says something is left');
});

test('rate limit: waits (Retry-After honoured), tells the user, then succeeds', async () => {
  const events: ReviewEvent[] = [];
  const waits: number[] = [];
  let n = 0;
  const deps = mockDeps({
    sleep: async (ms) => {
      waits.push(ms);
    },
    listen: async (req) => {
      if (n++ < 2) throw Object.assign(new Error('429 RESOURCE_EXHAUSTED: quota exceeded. retryDelay": "12s'), { status: 429 });
      return parseListenAnswer(fakeGeminiAnswer(req.start, req.end), req);
    },
  });
  const report = await runLyricsReview({ lines: fx.generated, durationSec: fx.durationSec, vocalPhrases: fx.vocalPhrases, parallel: 1 }, deps, (e) => events.push(e));
  assert.ok(report);
  assert.equal(report!.completeness, 1);
  assert.ok(waits.includes(12_000), `waits ${waits}`);
  assert.ok(events.some((e) => e.type === 'log' && /rate limit: waiting 12 s/.test((e as { text: string }).text)));
});

test('bad key: stops with a clear error event (never a silent failure)', async () => {
  const events: ReviewEvent[] = [];
  const report = await runLyricsReview(
    { lines: fx.generated, durationSec: fx.durationSec, vocalPhrases: fx.vocalPhrases },
    mockDeps({ listen: async () => Promise.reject(new Error('API_KEY_INVALID')) }),
    (e) => events.push(e)
  );
  assert.equal(report, null);
  const err = events.find((e) => e.type === 'error') as { message: string; code: string } | undefined;
  assert.ok(err && err.code === 'bad_key' && /Gemini API key/.test(err.message));
});

test('no key on the server: the review still runs on the official lyrics + audio analysis and says so', async () => {
  const events: ReviewEvent[] = [];
  const report = await runLyricsReview({ lines: fx.generated, durationSec: fx.durationSec, vocalPhrases: fx.vocalPhrases }, mockDeps({ listen: undefined, finalCheck: undefined }), (e) => events.push(e));
  assert.ok(report);
  assert.ok(events.some((e) => e.type === 'log' && /AI listening is not set up on this server \(no Cloudflare \/ Groq \/ Gemini key\)/.test((e as { text: string }).text)));
  assert.ok(events.some((e) => e.type === 'step' && (e as { id: string }).id === 'relisten' && (e as { status: string }).status === 'failed'));
  // "baby i" and "the" sit in anchored slots: filled from the official lyrics; the dropped chorus cannot be (not anchored inside a line)
  assert.ok(report!.fixes.some((f) => f.source === 'reference'));
  assert.equal(report!.ok, false, 'not verified: the chorus still needs a listen');
});

test('network down: windows are skipped with a message, the run still reports', async () => {
  const events: ReviewEvent[] = [];
  const report = await runLyricsReview(
    { lines: fx.generated, durationSec: fx.durationSec, vocalPhrases: fx.vocalPhrases, maxRounds: 1, finalCheck: false },
    mockDeps({ listen: async () => Promise.reject(new Error('fetch failed ECONNREFUSED')) }),
    (e) => events.push(e)
  );
  assert.ok(report);
  assert.ok(events.some((e) => e.type === 'log' && /^Skipped .*Could not reach the AI/.test((e as { text: string }).text)));
  assert.equal(report!.ok, false);
});

test('final check: a spot the whole-clip listen flags is re-heard', async () => {
  // round listens hear nothing new for the outro; only the final check points at it
  const outro = fx.truth[fx.truth.length - 1];
  const lines = [...fx.truth.slice(0, -1).map((l, i) => ({ ...l, id: `t${i}` }))];
  const calls: Array<{ start: number; end: number }> = [];
  const deps = mockDeps({ calls, finalCheck: async () => [{ type: 'missing', start: outro.start, end: outro.end, heard: outro.text }] });
  const report = await runLyricsReview({ lines, durationSec: fx.durationSec, maxRounds: 1 }, deps, () => undefined);
  assert.ok(report);
  assert.ok(calls.some((c) => c.start <= outro.start && c.end >= outro.end - 0.5));
  assert.ok(textOf(report!.lines).endsWith('dam dam di di di di dam dam di di di di'));
});

test('long songs: the final check is done in 2-minute pieces; listen windows are capped', () => {
  assert.deepEqual(checkPieces(200), [{ start: 0, end: 200 }]);
  const p = checkPieces(600);
  assert.ok(p.length >= 5 && p.every((x) => x.end - x.start <= 120));
});

test('listen answer parsing: ms or seconds, tags and captions dropped, words outside the window dropped', () => {
  const win = { start: 10, end: 14 };
  const ms = parseListenAnswer({ words: [{ w: '[Music]', s: 0, e: 300 }, { w: 'baby', s: 500, e: 800 }, { w: 'I', s: 820, e: 900 }, { w: 'far', s: 9000, e: 9100 }] }, win);
  assert.deepEqual(ms.map((w) => [w.text, w.start]), [['baby', 10.5], ['I', 10.82]]);
  const sec = parseListenAnswer({ words: [{ w: 'baby', s: 0.5, e: 0.8 }, { w: 'I', s: 0.82, e: 0.9 }] }, win);
  assert.deepEqual(sec.map((w) => w.start), [10.5, 10.82]);
  assert.deepEqual(parseListenAnswer({ nope: 1 }, win), []);
  const prompt = buildListenPrompt({ start: 10, end: 14, totalSec: 60, context: '[0:09.0] i will find', expected: ['baby', 'i'] });
  assert.ok(/EVERY word/.test(prompt) && /"baby i"/.test(prompt) && /Never write a word you do not hear/.test(prompt));
});

test('final check parsing: issues on the clip timeline', () => {
  const issues = parseCheckAnswer({ complete: false, issues: [{ type: 'missing', start_ms: 1000, end_ms: 2500, heard: 'baby i' }, { type: 'weird', start_ms: 3000, end_ms: 3500 }] }, 120, 120);
  assert.deepEqual(issues.map((i) => [i.type, i.start, i.end]), [['missing', 121, 122.5], ['other', 123, 123.5]]);
  assert.ok(/\[0:01\.0\]/.test(buildCheckPrompt({ lines: [{ id: 'a', text: 'hi there', start: 121, end: 122, words: [] }], start: 120, end: 240, totalSec: 600 })));
});

test('POST /api/lyrics-review streams the agent as SSE (mocked Gemini)', async () => {
  const app = express();
  app.use(createLyricsReviewRouter({ upload: multer({ storage: multer.memoryStorage() }), makeDeps: () => mockDeps(), heartbeatMs: 50 }));
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const form = new FormData();
    form.append('audio', new Blob([new Uint8Array(64)], { type: 'audio/wav' }), 'clip.wav');
    form.append('linesJson', JSON.stringify(fx.generated));
    form.append('durationSec', String(fx.durationSec));
    form.append('vocalPhrasesJson', JSON.stringify(fx.vocalPhrases));
    const resp = await fetch(`${base}/api/lyrics-review`, { method: 'POST', body: form });
    assert.equal(resp.status, 200);
    assert.match(resp.headers.get('content-type') || '', /text\/event-stream/);
    const body = await resp.text();
    const { frames } = extractSseFrames(body, true);
    const names = frames.map((f) => f.event);
    assert.ok(names.includes('step') && names.includes('fix') && names.includes('lines') && names.includes('verify'));
    const report = JSON.parse(frames.find((f) => f.event === 'report')!.data).report;
    assert.equal(report.completeness, 1);
    // no lyrics: a plain 400 with a sentence
    const empty = new FormData();
    empty.append('audio', new Blob([new Uint8Array(64)]), 'clip.wav');
    empty.append('linesJson', '[]');
    const r2 = await fetch(`${base}/api/lyrics-review`, { method: 'POST', body: empty });
    assert.equal(r2.status, 400);
    assert.match((await r2.json()).error, /no lyrics/);
  } finally {
    server.close();
  }
});
