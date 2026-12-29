/**
 * Browser side of the Lyrics Review agent on a mocked server stream: the real agent loop runs with a
 * mocked Gemini, its events are sent as SSE in odd-sized chunks, and the client follows them, re-times
 * the changed lines (stubbed precision alignment), verifies and reports. The panel reducer is fed the
 * same events.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runLyricsReview, type ReviewEvent } from '../server/lyricsReview';
import { parseListenAnswer } from '../server/lyricsReviewPrompts';
import { runLyricsReviewClient, LyricsReviewError, reviewSampleRate } from './lyricsReviewClient';
import { initialReviewState, reduceReviewEvent, fixCounts } from './lyricsReviewState';
import { flattenWords, type ReviewLine } from './lyricsReview';

const fx = JSON.parse(fs.readFileSync(new URL('./__fixtures__/lyrics-review-dropped-chorus.json', import.meta.url), 'utf8')) as {
  durationSec: number;
  truth: Array<{ words: Array<{ text: string; start: number; end: number }> }>;
  generated: ReviewLine[];
  vocalPhrases: Array<{ start: number; end: number }>;
  reference: { lrclibSynced: string };
};
const truth = fx.truth.flatMap((l) => l.words);
const lrc = fx.reference.lrclibSynced.split('\n').map((l) => l.replace(/^\[[^\]]*\]/, '')).join('\n');

async function serverEvents(): Promise<ReviewEvent[]> {
  const events: ReviewEvent[] = [];
  await runLyricsReview(
    { lines: fx.generated, durationSec: fx.durationSec, vocalPhrases: fx.vocalPhrases },
    {
      reference: async () => ({ text: lrc, source: 'LRCLIB synced' }),
      listen: async (r) => parseListenAnswer({ words: truth.filter((w) => w.start >= r.start && w.end <= r.end).map((w) => ({ w: w.text, s: Math.round((w.start - r.start) * 1000), e: Math.round((w.end - r.start) * 1000) })) }, r),
      finalCheck: async () => [],
      sleep: async () => undefined,
    },
    (e) => events.push(e)
  );
  return events;
}

function sseResponse(events: ReviewEvent[], chunk = 97): Response {
  const text = events.map(({ type, ...data }) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`).join(': ping\n\n');
  const bytes = new TextEncoder().encode(text);
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      if (i >= bytes.length) return ctrl.close();
      ctrl.enqueue(bytes.slice(i, i + chunk));
      i += chunk;
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

const fakeBuffer = { numberOfChannels: 1, sampleRate: 16000, length: 16000, duration: fx.durationSec, getChannelData: () => new Float32Array(16) } as unknown as AudioBuffer;

test('client follows the live stream, re-times the changed lines on the device, verifies, and the panel shows it all', async () => {
  const events = await serverEvents();
  const seen: ReviewEvent[] = [];
  let sent = null as FormData | null;
  let precisionLines = 0;
  const out = await runLyricsReviewClient({
    lines: fx.generated,
    audioBuffer: fakeBuffer,
    durationSec: fx.durationSec,
    vocalPhrases: fx.vocalPhrases,
    title: 'Song',
    onEvent: (e) => seen.push(e),
    fetchImpl: (async (_u: unknown, init?: RequestInit) => {
      sent = init?.body as FormData;
      return sseResponse(events);
    }) as unknown as typeof fetch,
    encode: async () => new Blob([new Uint8Array(44)], { type: 'audio/wav' }),
    authHeaders: async () => ({}),
    precision: (async (_b: unknown, lines: ReviewLine[]) => {
      precisionLines = lines.length;
      // the precision alignment nudges every word 12 ms later
      return { lines: lines.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w, start: w.start + 0.012, end: w.end + 0.012 })) })), report: {} };
    }) as never,
  });
  assert.ok(sent);
  assert.equal(JSON.parse(String(sent!.get('linesJson'))).length, fx.generated.length);
  assert.equal(out.report.completeness, 1);
  assert.equal(out.report.ok, true, out.report.remaining.join('; '));
  assert.ok(precisionLines >= 4, `re-timed ${precisionLines} changed lines`);
  assert.ok(out.fixes.some((f) => f.kind === 'retime' && /to the vocals/.test(f.label)));
  assert.equal(flattenWords(out.lines).length, truth.length);
  // the panel: every step reached, fixes listed, report card numbers
  let st = initialReviewState(fx.generated);
  for (const e of seen) st = reduceReviewEvent(st, e);
  assert.equal(st.status, 'done');
  assert.equal(st.report?.completeness, 1);
  assert.ok(st.steps.relisten.status === 'done' && st.steps.verify.status === 'done' && st.steps.retime.status === 'done');
  assert.ok(st.log.some((l) => /^Added "baby i will find you"/.test(l.text) && l.fixId), 'fix entries link to their fix');
  assert.ok(!st.log.some((l, i) => i > 0 && l.text === st.log[i - 1].text && l.tone === 'fix'), 'no doubled fix lines');
  const c = fixCounts(st.fixes);
  assert.equal(c.added, truth.length - flattenWords(fx.generated).length);
  assert.equal(c.fixed, 1);
});

test('client: a server error event becomes a clear LyricsReviewError (and the panel shows it)', async () => {
  const seen: ReviewEvent[] = [];
  await assert.rejects(
    runLyricsReviewClient({
      lines: fx.generated,
      audioBuffer: fakeBuffer,
      durationSec: fx.durationSec,
      onEvent: (e) => seen.push(e),
      fetchImpl: (async () => sseResponse([{ type: 'error', message: 'Gemini is at its rate limit for the moment (about 20 s).', code: 'rate_limit', retryAfterSec: 20 }])) as unknown as typeof fetch,
      encode: async () => new Blob([]),
      authHeaders: async () => ({}),
      precision: null,
    }),
    (err: unknown) => err instanceof LyricsReviewError && err.code === 'rate_limit' && err.retryAfterSec === 20
  );
  let st = initialReviewState(fx.generated);
  for (const e of seen) st = reduceReviewEvent(st, e);
  assert.equal(st.status, 'error');
  assert.match(st.error!.message, /rate limit/);
});

test('client: no network and a dropped stream are clear messages, never silent', async () => {
  await assert.rejects(
    runLyricsReviewClient({ lines: fx.generated, audioBuffer: fakeBuffer, durationSec: 10, onEvent: () => undefined, fetchImpl: (async () => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch, encode: async () => new Blob([]), authHeaders: async () => ({}), precision: null }),
    /Could not reach the server/
  );
  await assert.rejects(
    runLyricsReviewClient({ lines: fx.generated, audioBuffer: fakeBuffer, durationSec: 10, onEvent: () => undefined, fetchImpl: (async () => sseResponse([{ type: 'log', text: 'hi', tone: 'info' }])) as unknown as typeof fetch, encode: async () => new Blob([]), authHeaders: async () => ({}), precision: null }),
    /stopped before it finished/
  );
  await assert.rejects(
    runLyricsReviewClient({ lines: fx.generated, audioBuffer: fakeBuffer, durationSec: 10, onEvent: () => undefined, fetchImpl: (async () => new Response(JSON.stringify({ error: 'There are no lyrics to review yet.' }), { status: 400, headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch, encode: async () => new Blob([]), authHeaders: async () => ({}), precision: null }),
    /no lyrics to review/
  );
});

test('clip audio is sent small enough for long songs', () => {
  assert.equal(reviewSampleRate(60), 16000);
  assert.equal(reviewSampleRate(600), 8000);
});
