/**
 * Lyric generation speed work (2026-12-31): the faster pipeline must give exactly the lyrics the old
 * one gave. lyricsSpeedSnapshot.json was made by the code before the change (main df9730f) on fixed
 * scenarios (__fixtures__/lyricsSpeedScenario.ts); here the new code runs the same scenarios with
 * shuffled latencies and with the import's shared caches, and must match it word for word and time
 * for time (no tolerance needed: the times are identical).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transcribeStretchWithWhisper, stretchWindowSpans } from './sttClient.ts';
import { runSttEnsemble } from './sttRun.ts';
import { planSttWindows } from './sttLadder.ts';
import type { AsrAdapter } from './sttAdapters.ts';
import { memoIsolator, memoWindowAudio, once, warmStretchWindows } from './lyricsSpeed.ts';
import { createRateGuard, guardFetch, longRequest } from './rateGuard.ts';
import { runScenarios } from './__fixtures__/lyricsSpeedScenario.ts';

const snapshot = JSON.parse(readFileSync(new URL('./__fixtures__/lyricsSpeedSnapshot.json', import.meta.url), 'utf8')) as {
  results: Record<string, unknown>;
  calls: Record<string, string[]>;
};
const stretch = transcribeStretchWithWhisper as unknown as Parameters<typeof runScenarios>[0];
const sorted = (logs: Record<string, { calls: string[] }>) => Object.fromEntries(Object.entries(logs).map(([k, v]) => [k, [...v.calls].sort()]));
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
// The per-model transcript LIST is in the order the models answered (a Map filled as answers land),
// in the old code too; with latency that order varies run to run. Its contents are compared, in a
// fixed order. Words, times, lines and contributors are compared exactly as they are.
const byModel = (results: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(plain(results) as Record<string, { members?: Array<{ source: string }> | null }>).map(([k, v]) => [
      k,
      { ...v, members: v.members ? [...v.members].sort((a, b) => a.source.localeCompare(b.source)) : v.members },
    ])
  );

test('lyrics speed: same words and times as before the change (no latency)', async () => {
  const { results, logs } = await runScenarios(stretch);
  assert.deepEqual(plain(results), snapshot.results);
  assert.deepEqual(sorted(logs), snapshot.calls, 'the models were sent exactly the same audio and prompts');
});

test('lyrics speed: same result whichever call finishes first (shuffled latencies, 3 seeds)', async () => {
  for (const seed of [7, 99, 2026]) {
    let x = seed;
    const delay = () => {
      x = (x * 1103515245 + 12345) % 2147483648;
      return x % 9;
    };
    const { results, logs } = await runScenarios(stretch, { delay });
    assert.deepEqual(byModel(results), byModel(snapshot.results), `seed ${seed}`);
    assert.deepEqual(sorted(logs), snapshot.calls, `seed ${seed}`);
  }
});

test('lyrics speed: with the import caches (window audio + isolation made once, ahead) the result is the same', async () => {
  const ctrl = new AbortController();
  const { results, logs } = await runScenarios(stretch, {
    delay: (k) => (k.startsWith('iso') ? 6 : 2),
    wrapAudio: (f) => memoWindowAudio(f),
    wrapIsolate: (f) => memoIsolator(f, ctrl.signal),
  });
  assert.deepEqual(byModel(results), byModel(snapshot.results));
  assert.deepEqual(sorted(logs), snapshot.calls);
});

test('lyrics speed: warmed windows are the very ones the transcription asks for (cache hits, no second isolation)', async () => {
  let audioCalls = 0;
  let isoCalls = 0;
  const windowAudio = memoWindowAudio(async (a, b) => {
    audioCalls++;
    return new Blob([`mix:${a.toFixed(3)}-${b.toFixed(3)}`]);
  });
  const isolate = memoIsolator(async (blob) => {
    isoCalls++;
    return new Blob([`voc:${await blob.text()}${'.'.repeat(2100)}`]);
  });
  const spans = stretchWindowSpans(95, 190);
  assert.equal(await warmStretchWindows({ spans, windowAudio, isolate }), spans.length);
  assert.equal(audioCalls, spans.length);
  const out = await runScenarios(stretch, { wrapAudio: () => windowAudio, wrapIsolate: () => isolate });
  assert.deepEqual(plain(out.results).partVerified, snapshot.results.partVerified);
  // partVerified (95-190 s) found every window ready: no new render, no new isolation for it
  assert.equal(out.logs.partVerified.windowAudioCalls, 0);
  assert.equal(out.logs.partVerified.isolateCalls, 0);
  assert.equal(isoCalls, audioCalls, 'one isolation per window audio');
});

test('stretchWindowSpans: the exact numbers transcribeStretchWithWhisper renders', async () => {
  const asked: string[] = [];
  await transcribeStretchWithWhisper({
    startSec: 12.25,
    endSec: 151.5,
    providers: [],
    prepareAudio: async (a, b) => {
      asked.push(`${a}|${b}`);
      return new Blob(['x']);
    },
    ensemble: {
      adapters: [{ id: 'cf-whisper-turbo', transcribe: async () => ({ model: 'x', text: 'la la', words: [{ text: 'la', start: 1, end: 1.3 }, { text: 'la', start: 2, end: 2.3 }], segments: [] }) } as AsrAdapter],
      parallel: 1,
    },
  }).catch(() => null);
  assert.deepEqual(asked, stretchWindowSpans(12.25, 151.5).map((s) => `${s.start}|${s.end}`));
});

test('runSttEnsemble: the next window\'s audio and isolation are made while the models hear this one', async () => {
  const windows = planSttWindows(110, 30, 2.5);
  assert.equal(windows.length, 4);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const adapter = (id: string): AsrAdapter => ({
    id: id as AsrAdapter['id'],
    transcribe: async (req) => {
      await sleep(60);
      return { model: id, text: 'hello there my friend', words: ['hello', 'there', 'my', 'friend'].map((t, i) => ({ text: t, start: req.windowStart * 0 + 1 + i * 0.5, end: 1.3 + i * 0.5 })), segments: [] };
    },
  });
  const run = async (lookahead: number) => {
    const t0 = Date.now();
    const r = await runSttEnsemble({
      windows,
      adapters: [adapter('gemini'), adapter('cf-whisper-turbo')],
      parallel: 2,
      prepareWindow: async (w) => ({ audio: new Blob([`w${w.index}`]), mime: 'audio/wav' }),
      isolate: async (b) => {
        await sleep(60);
        return new Blob([await b.text(), '.'.repeat(2100)]);
      },
      promptFor: () => '',
      lookahead,
    });
    return { ms: Date.now() - t0, text: r.transcript.text, iso: r.vocalsIsolated };
  };
  const before = await run(0);
  const after = await run(1);
  assert.equal(after.text, before.text);
  assert.equal(after.iso, before.iso);
  // 4 windows x (60 ms isolation + 60 ms models) one after another ~ 480 ms; pipelined ~ 300 ms
  assert.ok(after.ms < before.ms - 100, `pipelined ${after.ms} ms vs ${before.ms} ms`);
});

test('memoIsolator: one call per audio; a failed isolation is not kept (the next caller retries)', async () => {
  let n = 0;
  let fail = true;
  const iso = memoIsolator(async () => {
    n++;
    return fail ? null : new Blob(['v']);
  });
  const a = new Blob(['a']);
  assert.equal(await iso(a), null);
  fail = false;
  await new Promise((r) => setTimeout(r, 0));
  const [x, y] = await Promise.all([iso(a), iso(a)]);
  assert.ok(x && x === y);
  assert.equal(n, 2);
});

test('memoWindowAudio: one render per exact span; a failed render is retried', async () => {
  let n = 0;
  const f = memoWindowAudio(async (a) => {
    n++;
    if (a < 0) throw new Error('bad');
    return new Blob([String(a)]);
  });
  const [p, q] = await Promise.all([f(1, 2), f(1, 2)]);
  assert.equal(p, q);
  await assert.rejects(f(-1, 2));
  await new Promise((r) => setTimeout(r, 0));
  await assert.rejects(f(-1, 2));
  assert.equal(n, 3);
});

test('warmStretchWindows: stops starting windows when told, never throws', async () => {
  let made = 0;
  let stop = false;
  const done = await warmStretchWindows({
    spans: [{ start: 0, end: 30 }, { start: 27, end: 57 }, { start: 54, end: 84 }],
    windowAudio: async (a) => {
      made++;
      if (a === 0) stop = true;
      return new Blob(['x']);
    },
    stop: () => stop,
  });
  assert.equal(made, 1);
  assert.equal(done, 0);
  assert.equal(await warmStretchWindows({ spans: [{ start: 0, end: 1 }], windowAudio: async () => Promise.reject(new Error('x')) }), 0);
});

test('once: computes on first use only', () => {
  let n = 0;
  const v = once(() => ++n);
  assert.equal(v(), 1);
  assert.equal(v(), 1);
  assert.equal(n, 1);
});

test('rate guard: long AI requests get their own lane (no queue behind 3 short slots); pacing and pauses still apply', async () => {
  const g = createRateGuard({ capacity: 50, refillPerSec: 1000 });
  let active = 0;
  let peak = 0;
  const releases: Array<() => void> = [];
  const base = (async () => {
    active++;
    peak = Math.max(peak, active);
    await new Promise<void>((r) => releases.push(r));
    active--;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  const f = guardFetch(base, 'https://app.example', g, { maxConcurrent: 3, maxConcurrentLong: 6 });
  const shorts = [f('/api/a'), f('/api/b'), f('/api/c'), f('/api/d')];
  const longs = Array.from({ length: 7 }, (_, i) => f(`/api/stt/model?${i}`, longRequest({ method: 'POST' })));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(active, 3 + 6, '3 short + 6 long in flight; the 4th short and 7th long wait');
  while (releases.length) releases.shift()!();
  await new Promise((r) => setTimeout(r, 20));
  while (releases.length) releases.shift()!();
  await Promise.all([...shorts, ...longs]);
  assert.equal(peak, 9);
  // a "Rate exceeded." pause holds long requests too
  const g2 = createRateGuard({ basePauseMs: 40 });
  g2.noteRateLimited();
  const f2 = guardFetch((async () => new Response('{}')) as typeof fetch, 'https://app.example', g2);
  const t0 = Date.now();
  await f2('/api/identify-song', longRequest({ method: 'POST' }));
  assert.ok(Date.now() - t0 >= 30, 'waited for the pause');
});

test('longRequest: copies the init (never marks a shared object) and keeps its fields', () => {
  const sig = new AbortController().signal;
  const init = { method: 'POST', signal: sig };
  const out = longRequest(init);
  assert.notEqual(out, init);
  assert.equal(out.method, 'POST');
  assert.equal(out.signal, sig);
  assert.deepEqual(longRequest(), {});
});
