/**
 * AI error handling + batch upload fixes (Dec 2026): readable AI errors, model JSON repair, the
 * 50-file pick cap, crash-loop guard, stable project ids, a long song with one failed part, the
 * permanent-error stops, and the Gemini SDK retry fix (against a local fake Gemini, like
 * work/aifix/mockGemini.mjs).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { GoogleGenAI } from '@google/genai';
import { GeminiBillingGuard, humanizeAiError, isBillingAiError, isPermanentAiError, isQuietSkipReason, readRetryAfterSec } from './aiErrors';
import { ModelJsonError, parseModelJson } from './modelJson';
import { batchProjectId, describeSkippedFiles, planBatchAdd } from './batchImport/browserBatch';
import { isPermanentError, MAX_CONCURRENCY, MAX_FILES_PER_UPLOAD, MAX_INTERRUPTIONS, restoreBatch, sanitizeBatchSettings } from './batchImport/queueModel';
import { lrcEntriesToRawLines, retryWaitMs, settleTranscribedParts } from './importPipeline';
import { parseSyncedLrc } from './syncCore';
import { describeNoTiming } from './deepSyncClient';
import { transcribeResilient, type TranscribeDeps } from './transcribeRequest';
import { disableInteractionsSdkRetries } from '../server/sdkRetries';

// ---------- aiErrors ----------

test('aiErrors: provider failures become short plain messages, never raw JSON', () => {
  const overloaded = new Error('{"error":{"code":503,"message":"The model is overloaded. Please try again later.","status":"UNAVAILABLE"}}');
  const h = humanizeAiError(overloaded);
  assert.equal(h.code, 'busy');
  assert.equal(h.retryable, true);
  assert.doesNotMatch(h.message, /[{}]/);

  const rl = humanizeAiError(new Error('429 RESOURCE_EXHAUSTED {"retryDelay": "17s"}'));
  assert.equal(rl.code, 'rate_limit');
  assert.equal(rl.status, 429);
  assert.equal(rl.retryAfterSec, 17);
  assert.equal(readRetryAfterSec('please retry in 4.2s'), 5);

  assert.equal(humanizeAiError(new Error('GEMINI_API_KEY is not configured on the server.')).code, 'no_key');
  assert.equal(humanizeAiError(new Error('API_KEY_INVALID')).code, 'bad_key');
  assert.equal(humanizeAiError(new Error('DEADLINE_EXCEEDED')).code, 'timeout');
  assert.equal(humanizeAiError(new TypeError('fetch failed')).code, 'network');
  assert.equal(humanizeAiError(new Error('Unexpected end of JSON input')).code, 'bad_output');
  // "403" inside an unrelated message is no longer read as permission denied
  assert.notEqual(humanizeAiError(new Error('Line 403 could not be placed')).code, 'permission');
  assert.equal(humanizeAiError(Object.assign(new Error('nope'), { status: 403 })).code, 'permission');
});

test('aiErrors: missing / refused keys, depleted credits and content refusals are permanent; busy and rate limits are not', () => {
  assert.equal(isPermanentAiError(new Error('GEMINI_API_KEY is not configured on the server.')), true);
  assert.equal(isPermanentAiError(new Error('API_KEY_INVALID')), true);
  assert.equal(isPermanentAiError(new Error('finish_reason: "SAFETY"')), true);
  const depleted = new Error('402 Your prepayment credits are depleted. Adding funds can also move you to a higher tier with higher rate limits.');
  const dh = humanizeAiError(depleted);
  assert.equal(dh.code, 'billing');
  assert.equal(dh.status, 402);
  assert.equal(dh.retryable, false);
  assert.equal(isPermanentAiError(depleted), true);
  assert.equal(isBillingAiError(depleted), true);
  assert.equal(isBillingAiError(new Error('429 quota')), false);
  assert.equal(isPermanentError(depleted), true);
  assert.equal(isPermanentAiError(new Error('503 UNAVAILABLE')), false);
  assert.equal(isPermanentAiError(new Error('429 quota')), false);
  assert.equal(isQuietSkipReason('not available'), true);
  assert.equal(isQuietSkipReason('503 overloaded'), false);

  let now = 10_000;
  let key = 'key-a';
  const guard = new GeminiBillingGuard(() => now, () => key, 60_000);
  assert.equal(guard.isPaused(), false);
  assert.equal(guard.noteError(new Error('503 UNAVAILABLE')), false);
  assert.equal(guard.isPaused(), false);
  assert.equal(guard.noteError(depleted), true);
  assert.equal(guard.isPaused(), true);
  assert.equal(guard.noteError(depleted), false, 'second 402 inside cooldown does not re-trigger first-transition log');
  assert.equal(guard.createPausedError().status, 402);
  // Updating the API key clears the cooldown immediately
  key = 'key-b';
  assert.equal(guard.isPaused(), false);
  // Cooldown also expires after cooldownMs
  assert.equal(guard.noteError(depleted), true);
  now += 61_000;
  assert.equal(guard.isPaused(), false);
});

test('deep sync: "no timing" never lists keyless optional models or raw JSON', () => {
  const msg = describeNoTiming([
    { source: 'groq', reason: 'not available' },
    { source: 'whisperx', reason: 'not available' },
    { source: 'gemini-words', reason: '{"error":{"code":503,"message":"The model is overloaded.","status":"UNAVAILABLE"}}' },
  ]);
  assert.doesNotMatch(msg, /groq|whisperx|[{}]/);
  assert.match(msg, /busy/i);
  assert.match(describeNoTiming([{ source: 'gemini-words', reason: 'GEMINI_API_KEY is not configured on the server.' }]), /no Gemini key/);
});

// ---------- modelJson ----------

test('modelJson: fenced, chatty, trailing-comma and truncated answers are repaired', () => {
  assert.deepEqual(parseModelJson('```json\n{"a":1,"b":[1,2]}\n```'), { a: 1, b: [1, 2] });
  assert.deepEqual(parseModelJson('Here you go:\n```\n{"a":1}\n```\nHope it helps!'), { a: 1 });
  assert.deepEqual(parseModelJson('{"lines":[{"t":"x","s":1,},],}'), { lines: [{ t: 'x', s: 1 }] });
  const cut = parseModelJson<{ lines: Array<{ text: string; start?: number }> }>('{"lines":[{"text":"one","start":1},{"text":"two","start":2},{"text":"thr');
  assert.deepEqual(cut.lines.map((l) => l.text), ['one', 'two']);
  const cutKey = parseModelJson<{ title: string }>('{"title":"Again","artist":');
  assert.equal(cutKey.title, 'Again');
  assert.throws(() => parseModelJson(''), ModelJsonError);
  assert.throws(() => parseModelJson('sorry, I cannot help'), ModelJsonError);
});

// ---------- batch caps ----------

const f = (name: string, type = 'audio/mpeg') => ({ name, type, size: 1000 });

test('batch: one pick adds at most 50 supported files; the rest are counted, not dropped silently', () => {
  assert.equal(MAX_FILES_PER_UPLOAD, 50);
  const files = [...Array.from({ length: 60 }, (_, i) => f(`s${i}.mp3`)), f('notes.txt', 'text/plain')];
  const plan = planBatchAdd(files);
  assert.equal(plan.take.length, 50);
  assert.equal(plan.take[0].name, 's0.mp3');
  assert.equal(plan.overLimit, 10);
  assert.deepEqual(plan.unsupported, ['notes.txt']);
  const note = describeSkippedFiles(plan) || '';
  assert.match(note, /Up to 50/);
  assert.match(note, /other 10/);
  assert.match(note, /notes\.txt/);
  assert.equal(describeSkippedFiles({ overLimit: 0, unsupported: [] }), null);
  assert.equal(planBatchAdd(files.slice(0, 50)).overLimit, 0);
});

test('batch: up to 5 songs at once, 5 by default (2026-12-27); old saves move to 5 once', () => {
  assert.equal(MAX_CONCURRENCY, 5);
  assert.equal(sanitizeBatchSettings({ concurrency: 3 }).concurrency, 3);
  assert.equal(sanitizeBatchSettings({ concurrency: 50 }).concurrency, 5);
  assert.equal(sanitizeBatchSettings({}).concurrency, 5);
  assert.equal(sanitizeBatchSettings({ concurrency: 1 }).concurrency, 1);
  // a queue saved by the 1-2 control (no concurrencyV) starts at 5; a choice made with the 1-5 control is kept
  assert.equal(restoreBatch({ v: 1, items: [], settings: { concurrency: 2 } }).settings.concurrency, 5);
  assert.equal(restoreBatch({ v: 1, items: [], settings: { concurrency: 2, concurrencyV: 2 } }).settings.concurrency, 2);
});

// ---------- crash-loop guard ----------

const saved = (status: string, interruptions = 0) => ({
  v: 1,
  items: [{ id: 'batch_a1', fileName: 'big.mov', status, interruptions, attempts: 1, order: 0, progress: 40, stage: 'Transcribing', options: {} }],
  settings: {},
});

test('batch: a song the app closed on mid-work restarts, but stops after 3 crashes', () => {
  let state = restoreBatch(saved('transcribing'));
  assert.equal(state.items[0].status, 'queued');
  assert.equal(state.items[0].interruptions, 1);
  assert.equal(state.items[0].progress, 0);
  // two more crashes while it runs again
  for (let k = 0; k < MAX_INTERRUPTIONS - 1; k++) {
    state = restoreBatch({ ...state, items: state.items.map((i) => ({ ...i, status: 'syncing' })) });
  }
  assert.equal(state.items[0].interruptions, MAX_INTERRUPTIONS);
  assert.equal(state.items[0].status, 'failed');
  assert.match(String(state.items[0].error), /closed 3 times/);
  // a planned retry wait or a queued item is not a crash
  assert.equal(restoreBatch(saved('retrying')).items[0].interruptions, 0);
  assert.equal(restoreBatch(saved('queued', 2)).items[0].status, 'queued');
});

// ---------- stable ids ----------

test('batch: the same queue item always saves to the same project id (no duplicates on retry / reload)', () => {
  assert.equal(batchProjectId('batch_abc123'), batchProjectId('batch_abc123'));
  assert.notEqual(batchProjectId('batch_abc123'), batchProjectId('batch_abc124'));
  assert.match(batchProjectId('batch_x/../y'), /^proj_b_[A-Za-z0-9_-]+$/);
  assert.equal(batchProjectId('///'), 'proj_b_item');
});

// ---------- permanent errors ----------

test('batch: undecodable files and missing keys are not retried', () => {
  assert.equal(isPermanentError(new Error('This audio could not be decoded. Convert it to MP3 and try again.')), true);
  assert.equal(isPermanentError(new Error('AI lyrics are not set up on this server yet: the Gemini API key is missing')), true);
  assert.equal(isPermanentError(new Error('The AI is busy right now.')), false);
});

// ---------- long song with one failed part ----------

test('long song: one failed part keeps the song; all failed falls back to official synced lyrics, else a plain error', () => {
  const one = settleTranscribedParts({ total: 4, ok: 3, failed: 1, firstError: new Error('503 UNAVAILABLE') });
  assert.equal(one.kind, 'parts');
  assert.match(String(one.note), /1 of 4 parts/);
  assert.equal(settleTranscribedParts({ total: 2, ok: 2, failed: 0 }).note, null);

  const lrc = '[00:01.00]first line\n[00:04.50]second line\n[02:00.00]past the end';
  const viaLrc = settleTranscribedParts({ total: 3, ok: 0, failed: 3, firstError: new Error('503'), syncedLrc: lrc });
  assert.equal(viaLrc.kind, 'lrc');
  const lines = lrcEntriesToRawLines(parseSyncedLrc(lrc), 60);
  assert.deepEqual(lines.map((l) => l.text), ['first line', 'second line']);
  assert.equal(lines[0].end, 4.5);
  const second = lines[1]!;
  assert.ok(Number(second.end) <= 60 && Number(second.end) > Number(second.start));

  const none = settleTranscribedParts({ total: 3, ok: 0, failed: 3, firstError: new Error('GEMINI_API_KEY is not configured on the server.') });
  assert.equal(none.kind, 'error');
  if (none.kind === 'error') {
    assert.equal(none.error.permanent, true);
    assert.match(none.error.message, /Gemini API key is missing/);
  }
});

test('retry waits: a rate limit waits what the server said (at least 4 s), capped at 30 s', () => {
  assert.equal(retryWaitMs(429, 0, null, 17), 17_000);
  assert.equal(retryWaitMs(429, 0, '2'), 4000);
  assert.equal(retryWaitMs(429, 0, null, 300), 30_000);
  assert.equal(retryWaitMs(503, 0), 900);
});

// ---------- transcribe request: permanent answers stop at once ----------

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function deps(script: Array<() => Response>, over: Partial<TranscribeDeps> = {}) {
  const calls: string[] = [];
  const sleeps: number[] = [];
  const d: TranscribeDeps = {
    fetch: async (url) => {
      calls.push(url);
      const step = script.shift();
      if (!step) throw new Error('no more scripted responses');
      return step();
    },
    body: () => 'x',
    authHeaders: async () => ({}),
    consumeStream: async (resp) => (await resp.json()) as never,
    signal: new AbortController().signal,
    sleep: async (ms) => void sleeps.push(ms),
    ...over,
  };
  return { d, calls, sleeps };
}

test('transcribe: a server answer marked retryable:false (no key) is not asked again', async () => {
  const noKey = { error: 'AI lyrics are not set up on this server yet.', code: 'no_key', retryable: false };
  const { d, calls } = deps([() => json(noKey, 503)]);
  await assert.rejects(transcribeResilient(d), (e: Error & { permanent?: boolean }) => e.permanent === true && /not set up/.test(e.message));
  assert.equal(calls.length, 1);
});

test('transcribe: a rate limit waits what the server asked before trying again', async () => {
  const ok = { result: { title: 'x', lines: [] } };
  const { d, calls, sleeps } = deps([
    () => json({ error: 'busy' }, 503), // stream: falls back to the one-shot request
    () => json({ error: 'rate limit', code: 'rate_limit', retryable: true, retryAfterSec: 12 }, 429),
    () => json(ok, 200),
  ]);
  const r = await transcribeResilient(d);
  assert.equal(r.result?.title, 'x');
  assert.deepEqual(calls, ['/api/transcribe-stream', '/api/transcribe', '/api/transcribe']);
  assert.equal(sleeps[0], 12_000);
});

// ---------- Gemini SDK retry fix ----------

test('Gemini SDK: a 429 makes ONE request with the retry fix (the SDK alone made 5)', async () => {
  let n = 0;
  const srv = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      n++;
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).', status: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '17s' }] } }));
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  try {
    const port = (srv.address() as AddressInfo).port;
    const ai = new GoogleGenAI({ apiKey: 'test', httpOptions: { baseUrl: `http://127.0.0.1:${port}`, retryOptions: { attempts: 1 } } });
    disableInteractionsSdkRetries(ai);
    const t0 = Date.now();
    let caught: unknown = null;
    try {
      await ai.interactions.create({ model: 'gemini-test', input: 'hi' } as never);
    } catch (e) {
      caught = e;
    }
    assert.ok(caught, 'the 429 reaches our code');
    assert.equal(n, 1);
    assert.ok(Date.now() - t0 < 3000, 'no SDK backoff');
    assert.equal(humanizeAiError(caught).code, 'rate_limit');
  } finally {
    srv.close();
  }
});
