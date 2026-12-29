/**
 * Regression tests for the batch "FAILED 3/3 · The AI could not transcribe this song" bug
 * (2026-12-25, two short TikTok clips on Ultra Max while the Gemini prepayment credits were depleted).
 * One test per root cause; see docs/BATCH_UPLOADS.md "Why a song failed".
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BatchQueue, memoryFileStore, type BatchRunner, type RunContext } from './batchImport/batchQueue';
import { restoreBatch, type BatchItem } from './batchImport/queueModel';
import { retryStrategy } from './batchImport/retryPlan';
import {
  BILLING_MESSAGE,
  classifyFailure,
  failureFromAttempts,
  isSilent,
  NO_VOCALS_MESSAGE,
  rootCause,
  TranscriptionFailure,
  UNHEARD_MESSAGE,
} from './transcribeFailure';
import { ChainFailure, geminiGate, GEMINI_GATE_MS, noteProviderFailure, resetGeminiGate, runTranscribeChain } from './transcribeChain';
import { settleTranscribedParts } from './importPipeline';
import { consumeTranscriptionStreamResponse } from './transcribeStream';
import { transcribeResilient } from './transcribeRequest';

const billingErr = () => Object.assign(new Error('Your Gemini API prepayment credits are depleted. Add billing funds or select a funded API key in AI Studio > Settings > Secrets.'), { status: 402 });

// ---------------------------------------------------------------- classification

test('classify: depleted credits, rate limit (with its wait), connection, timeout, undecodable audio, no words', () => {
  const b = classifyFailure(new Error('402 PAYMENT_REQUIRED: Your prepayment credits are depleted'), 'gemini');
  assert.equal(b.reason, 'billing');
  assert.equal(b.message, BILLING_MESSAGE);
  assert.equal(b.transient, false);
  const r = classifyFailure(new Error('429 RESOURCE_EXHAUSTED {"retryDelay": "23s"}'));
  assert.equal(r.reason, 'rate_limit');
  assert.equal(r.retryAfterSec, 23);
  assert.match(r.message, /about 23 s/);
  assert.equal(r.transient, true);
  assert.equal(classifyFailure(new TypeError('Failed to fetch')).reason, 'network');
  assert.equal(classifyFailure(new Error('The transcription request timed out (went silent for 90 s).')).reason, 'timeout');
  assert.equal(classifyFailure(new Error('EncodingError: Unable to decode audio data')).reason, 'extract');
  assert.equal(classifyFailure(new Error('On-device Whisper heard no sung words.')).reason, 'unheard');
  assert.equal(classifyFailure(new Error('GEMINI_API_KEY is not configured on the server.')).reason, 'no_key');
});

test('root cause 1: depleted credits stay the reason even when the on-device backup fails last (it used to replace it)', () => {
  const f = failureFromAttempts({
    errors: [classifyFailure(billingErr(), 'gemini'), classifyFailure(new Error('On-device Whisper failed: model download failed'), 'on-device')],
    vocalPhraseCount: 6,
  });
  assert.equal(f.reason, 'billing');
  assert.ok(f.message.startsWith(BILLING_MESSAGE), f.message);
  assert.match(f.message, /backup listeners could not make the lyrics either/);
  assert.equal(f.permanent, true, 'not retried 3 times the same way');
  assert.doesNotMatch(f.message, /could not transcribe this song/);
});

test('root cause 2: never the generic sentence; no vocals only when the audio has none and nobody heard words', () => {
  const none = settleTranscribedParts({ total: 1, ok: 0, failed: 0 });
  assert.equal(none.kind, 'error');
  if (none.kind === 'error') assert.doesNotMatch(none.error.message, /could not transcribe this song/i);
  assert.equal(failureFromAttempts({ errors: [], vocalPhraseCount: 0 }).message, NO_VOCALS_MESSAGE);
  assert.equal(failureFromAttempts({ errors: [], vocalPhraseCount: 0 }).permanent, true);
  // singing in the audio but nothing written down: not "no vocals", and worth another (different) try
  const unheard = failureFromAttempts({ errors: [], vocalPhraseCount: 5 });
  assert.equal(unheard.message, UNHEARD_MESSAGE);
  assert.equal(unheard.permanent, false);
  // the on-device listener answered "no words" and the analysis found no singing: no vocals
  assert.equal(failureFromAttempts({ errors: [classifyFailure(new Error('On-device Whisper heard no sung words.'), 'on-device')], vocalPhraseCount: 0 }).reason, 'no_vocals');
  // a rate limit outranks "heard nothing" (waiting fixes it) and carries its wait
  const rl = failureFromAttempts({ errors: [classifyFailure(new Error('On-device Whisper heard no sung words.'), 'on-device'), classifyFailure(new Error('429 retry in 40s'), 'gemini')], vocalPhraseCount: 3 });
  assert.equal(rl.reason, 'rate_limit');
  assert.equal(rl.retryAfterSec, 40);
  assert.equal(rl.permanent, false);
  assert.equal(rootCause([]), null);
});

test('root cause 3: an empty / silent sound track is "no sound", not a transcription failure', () => {
  assert.equal(isSilent([new Float32Array(48_000)]), true);
  const tone = new Float32Array(48_000);
  tone[30_016] = 0.2;
  assert.equal(isSilent([tone]), false);
});

// ---------------------------------------------------------------- provider chain + Gemini gate

test('root cause 4: depleted Gemini credits fall straight to the next listener; the failure is kept, Gemini-only steps pause', async () => {
  resetGeminiGate();
  const seen: string[] = [];
  const out = await runTranscribeChain(
    [
      { id: 'gemini', run: async () => Promise.reject(billingErr()) },
      { id: 'on-device', run: async () => 'lyrics from the backup' },
    ],
    { onFailure: (i) => seen.push(`${i.source}:${i.reason}`) }
  );
  assert.equal(out, 'lyrics from the backup');
  assert.deepEqual(seen, ['gemini:billing']);
  assert.equal(geminiGate()?.reason, 'billing', 'instant sync etc. are skipped for the next songs');
  assert.equal(geminiGate(Date.now() + GEMINI_GATE_MS + 1), null, 'the gate expires');
  noteProviderFailure(classifyFailure(billingErr(), 'gemini'));
  resetGeminiGate();
  assert.equal(geminiGate(), null, 'a manual Retry asks Gemini again (credits may have been added)');
  // a backup that is not Gemini never closes the gate
  noteProviderFailure(classifyFailure(billingErr(), 'on-device'));
  assert.equal(geminiGate(), null);
});

test('provider chain: every listener failing gives the most useful reason; unavailable ones are skipped; abort stops', async () => {
  resetGeminiGate();
  await assert.rejects(
    runTranscribeChain([
      { id: 'gemini', run: async () => Promise.reject(billingErr()) },
      { id: 'cloud-x', available: () => false, run: async () => 'never' },
      { id: 'on-device', run: async () => Promise.reject(new Error('On-device Whisper failed: out of memory')) },
    ]),
    (e: unknown) => e instanceof ChainFailure && e.reason === 'billing' && e.failures.length === 2 && e.message === BILLING_MESSAGE
  );
  const ctrl = new AbortController();
  ctrl.abort();
  await assert.rejects(runTranscribeChain([{ id: 'gemini', run: async () => 'x' }], { signal: ctrl.signal }), /Aborted/);
  // an answer the caller rejects counts as that listener failing
  const out = await runTranscribeChain(
    [
      { id: 'gemini', run: async () => '' },
      { id: 'on-device', run: async () => 'words' },
    ],
    { check: (r) => (r ? null : new Error('On-device Whisper heard no sung words.')) }
  );
  assert.equal(out, 'words');
  resetGeminiGate();
});

test('root cause 5: the server says "not retryable" (depleted credits) -> one request, not 3 more of the same', async () => {
  const sse = `event: error\ndata: ${JSON.stringify({ error: BILLING_MESSAGE, status: 402, code: 'billing', retryable: false })}\n\n`;
  const calls: string[] = [];
  await assert.rejects(
    transcribeResilient({
      fetch: async (url) => {
        calls.push(url);
        return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      },
      body: () => 'x',
      authHeaders: async () => ({}),
      consumeStream: (resp) => consumeTranscriptionStreamResponse(resp, () => undefined),
      signal: new AbortController().signal,
      sleep: async () => undefined,
    }),
    (e: unknown) => (e as { permanent?: boolean }).permanent === true && classifyFailure(e).reason === 'billing'
  );
  assert.deepEqual(calls, ['/api/transcribe-stream']);
});

// ---------------------------------------------------------------- retry strategy

test('root cause 6: each retry changes strategy (Ultra Max -> Powerful -> Normal; one part at a time after a rate limit)', () => {
  assert.deepEqual(retryStrategy('max', 1), { syncEffort: 'max', label: null });
  const two = retryStrategy('max', 2, 'unheard');
  assert.equal(two.syncEffort, 'powerful');
  assert.equal(two.partsAtOnce, undefined);
  assert.match(String(two.label), /Powerful sync/);
  assert.equal(retryStrategy('max', 2, 'rate_limit').partsAtOnce, 1);
  const three = retryStrategy('max', 3, 'timeout');
  assert.equal(three.syncEffort, 'fastest');
  assert.equal(three.partsAtOnce, 1);
  assert.equal(retryStrategy('fastest', 2).syncEffort, 'fastest');
});

// ---------------------------------------------------------------- queue

function fakeTime() {
  let now = 1_000_000;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => {
      const id = ++seq;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimer: (h: unknown) => void timers.delete(h as number),
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
        await flush();
      }
      now = end;
      await flush();
    },
  };
}
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
  await new Promise((r) => setImmediate(r));
};
const file = (name: string) => new File([new Uint8Array(8)], name, { type: 'video/mp4' });

function setup(concurrency = 3) {
  const t = fakeTime();
  const calls: Array<{ item: BatchItem; ctx: RunContext; resolve: (v: { projectId: string; warning?: string }) => void; reject: (e: unknown) => void }> = [];
  const runner: BatchRunner = (item, _f, ctx) =>
    new Promise((resolve, reject) => {
      calls.push({ item, ctx, resolve, reject });
      ctx.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    });
  let n = 0;
  const retried: string[] = [];
  const q = new BatchQueue({
    files: memoryFileStore(),
    now: t.now,
    setTimer: t.setTimer,
    clearTimer: t.clearTimer,
    random: () => 0.5,
    createId: () => `it${++n}`,
    onManualRetry: (it) => retried.push(it.id),
  });
  q.setSettings({ concurrency, maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 60_000 });
  q.attach(runner);
  return { q, t, calls, retried };
}

test('queue: depleted credits fail at once with that exact reason (no 3/3), and Retry still works', async () => {
  const { q, calls, retried } = setup();
  await q.add([file('SnapTik-dot-Tech-a.mp4')], { syncEffort: 'max' });
  await flush();
  calls[0].reject(failureFromAttempts({ errors: [classifyFailure(billingErr(), 'gemini')] }));
  await flush();
  const it = q.get('it1')!;
  assert.equal(it.status, 'failed');
  assert.equal(it.attempts, 1);
  assert.equal(it.error, BILLING_MESSAGE);
  assert.equal(it.failureReason, 'billing');
  assert.equal(it.nextRetryAt, null, 'not resumed by itself: credits must be added first');
  q.retryNow('it1');
  await flush();
  assert.deepEqual(retried, ['it1']);
  assert.equal(calls.length, 2);
  assert.equal(q.get('it1')?.failureReason, null);
});

test('queue: a rate limit waits what the provider asked, does not use up a try, and throttles to one song at a time', async () => {
  const { q, t, calls } = setup(3);
  await q.add([file('a.mp4'), file('b.mp4'), file('c.mp4'), file('d.mp4')], { syncEffort: 'max' });
  await flush();
  assert.equal(calls.length, 3);
  calls[0].reject(new TranscriptionFailure({ reason: 'rate_limit', message: 'The AI is at its rate limit; it asked to wait about 30 s.', transient: true, retryAfterSec: 30 }));
  await flush();
  const it = q.get('it1')!;
  assert.equal(it.status, 'retrying');
  assert.equal(it.attempts, 0);
  assert.equal(it.failureReason, 'rate_limit');
  assert.ok(it.nextRetryAt! - t.now() >= 30_000, 'at least the provider\'s 30 s');
  assert.equal(calls.length, 3, 'd does not take the freed slot');
  // four rate limits in a row still never fail the song
  for (let k = 0; k < 3; k++) {
    const seen = calls.length;
    for (let r = 0; r < 6 && !calls.slice(seen).some((c) => c.item.id === 'it1'); r++) {
      await t.advance(31_000);
      for (const c of calls) if (c.item.id !== 'it1') c.resolve({ projectId: `p_${c.item.id}` });
      await flush();
    }
    assert.ok(calls.slice(seen).some((c) => c.item.id === 'it1'), 'it1 ran again');
    const mine = calls.filter((c) => c.item.id === 'it1').at(-1)!;
    mine.reject(new TranscriptionFailure({ reason: 'rate_limit', message: 'rate limit', transient: true }));
    await flush();
    assert.equal(q.get('it1')?.status, 'retrying', `wait ${k + 2}`);
  }
  assert.equal(q.get('it1')?.rateLimitWaits, 4);
});

test('queue: a transient failure after the last try resumes by itself; a finished song keeps its warning', async () => {
  const { q, t, calls } = setup(1);
  await q.add([file('a.mp4')], { syncEffort: 'powerful' });
  await flush();
  for (let k = 0; k < 3; k++) {
    calls.at(-1)!.reject(new TypeError('Failed to fetch'));
    await flush();
    await t.advance(70_000);
  }
  const it = q.get('it1')!;
  assert.equal(it.status, 'failed');
  assert.equal(it.failureReason, 'network');
  assert.match(it.stage, /trying again by itself/);
  assert.ok(it.nextRetryAt);
  const before = calls.length;
  await t.advance(5 * 60_000 + 10);
  assert.equal(calls.length, before + 1, 'started again by itself');
  assert.equal(q.get('it1')?.autoResumes, 1);
  calls.at(-1)!.resolve({ projectId: 'p', warning: 'Only part of the lyrics could be heard (3 words). Check them in the editor.' });
  await flush();
  assert.equal(q.get('it1')?.status, 'done');
  assert.match(q.get('it1')?.warning || '', /Only part of the lyrics/);
  // after a reload, a song waiting to resume by itself is queued again
  const restored = restoreBatch({ v: 1, items: [{ ...q.get('it1')!, status: 'failed', nextRetryAt: 123 }] });
  assert.equal(restored.items[0].status, 'queued');
});
