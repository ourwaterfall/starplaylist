import test from 'node:test';
import assert from 'node:assert/strict';
import { candidateCount, describePrecision, describeTimingChange, runPrecisionOnBuffer, runPrecisionSync, timingChange, type PrecisionLine } from './precisionSync';
import { runDeepSync } from './deepSyncClient';

const SR = 16000;

/** A synthetic "song": sung notes (harmonics of 200 - 300 Hz, 8 ms attack) starting at `onsets`, soft noise under it. */
function sungTrack(onsets: number[], dur: number, seed = 7): Float32Array {
  const x = new Float32Array(Math.round(dur * SR));
  let s = seed;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  for (let i = 0; i < x.length; i++) x[i] = 0.004 * rnd();
  onsets.forEach((t0, n) => {
    const f0 = 200 + (n % 5) * 25;
    const end = Math.min(onsets[n + 1] ?? dur, t0 + 0.6) - 0.03;
    for (let i = Math.round(t0 * SR); i < Math.min(x.length, Math.round(end * SR)); i++) {
      const t = i / SR - t0;
      const env = Math.min(1, t / 0.008) * Math.min(1, (end - t0 - t) / 0.02);
      let v = 0;
      for (let h = 1; h <= 10; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h;
      x[i] += 0.2 * env * v;
    }
  });
  return x;
}

/** Truth: 4 lines x 5 words, 0.42 s apart, lines 2.6 s apart. */
const TRUTH: number[][] = [0, 1, 2, 3].map((l) => [0, 1, 2, 3, 4].map((k) => 0.5 + l * 2.6 + k * 0.42));

function aiLines(err: (l: number, k: number) => number, lockedLine = -1): PrecisionLine[] {
  return TRUTH.map((ws, l) => {
    const words = ws.map((t, k) => ({ text: `w${l}${k}`, start: t + err(l, k), end: t + err(l, k) + 0.3 }));
    return { text: words.map((w) => w.text).join(' '), start: words[0].start, end: words[4].end, words, locked: l === lockedLine };
  });
}

const jitter = (l: number, k: number) => [0.06, -0.05, 0.07, -0.04, 0.05][(l * 2 + k) % 5];
const meanErr = (lines: PrecisionLine[]) => {
  let e = 0;
  let n = 0;
  lines.forEach((ln, l) => ln.words.forEach((w, k) => ((e += Math.abs(w.start - TRUTH[l][k])), n++)));
  return e / n;
};

test('plans: Powerful casts 3 votes per word, Ultra Max 10x that (10 onset curves x 3 prior widths)', () => {
  assert.equal(candidateCount('power'), 3);
  assert.equal(candidateCount('ultra'), 30);
});

test('Powerful and Ultra Max re-time every word onto the sung onsets (clearly better than the AI times)', async () => {
  const track = sungTrack(TRUTH.flat(), 11.5);
  const ai = aiLines(jitter);
  const before = meanErr(ai);
  for (const level of ['power', 'ultra'] as const) {
    const r = await runPrecisionSync({ samples: track, sampleRate: SR, lines: ai, level });
    const after = meanErr(r.lines);
    assert.ok(after < before * 0.5, `${level}: ${(after * 1000).toFixed(1)} ms vs AI ${(before * 1000).toFixed(1)} ms`);
    assert.equal(r.report.words, 20);
    assert.ok(r.report.moved >= 18, `${level} moved ${r.report.moved}`);
    assert.ok(r.report.audioTrust > 0);
    assert.match(describePrecision(r.report), /^moved \d+ of 20 words, avg \d+ ms(, \d+ lines re-anchored onto the voice)?$/);
    // nothing added or removed, the input is not mutated
    assert.deepEqual(r.lines.map((l) => l.words.map((w) => w.text)), ai.map((l) => l.words.map((w) => w.text)));
    assert.equal(ai[0].words[0].start, TRUTH[0][0] + jitter(0, 0));
  }
});

test('the result is in order: starts increase, ends after starts and never past the next word', async () => {
  const track = sungTrack(TRUTH.flat(), 11.5);
  // a crowded AI answer: words 30 ms apart, some swapped
  const ai = aiLines((l, k) => (k === 2 ? 0.45 : k === 3 ? -0.38 : jitter(l, k)));
  for (const level of ['power', 'ultra'] as const) {
    const r = await runPrecisionSync({ samples: track, sampleRate: SR, lines: ai, level });
    const flat = r.lines.flatMap((l) => l.words);
    for (let i = 1; i < flat.length; i++) assert.ok(flat[i].start >= flat[i - 1].start + 0.049, `${level}: word ${i} at ${flat[i].start} after ${flat[i - 1].start}`);
    r.lines.forEach((l) =>
      l.words.forEach((w, k) => {
        assert.ok(w.end > w.start);
        if (l.words[k + 1]) assert.ok(w.end <= l.words[k + 1].start + 1e-9);
      })
    );
    r.lines.forEach((l) => assert.ok(l.start <= l.words[0].start + 1e-9 && l.end >= l.words[l.words.length - 1].end - 1e-9));
  }
});

test('locked lines never move', async () => {
  const track = sungTrack(TRUTH.flat(), 11.5);
  const ai = aiLines(jitter, 1);
  const r = await runPrecisionSync({ samples: track, sampleRate: SR, lines: ai, level: 'ultra' });
  assert.equal(r.lines[1], ai[1]);
  assert.notDeepEqual(r.lines[0].words.map((w) => w.start), ai[0].words.map((w) => w.start));
});

test('audio that does not mark the words (steady noise): every word keeps its AI time, and the summary says why', async () => {
  const x = new Float32Array(SR * 11);
  let s = 3;
  for (let i = 0; i < x.length; i++) x[i] = 0.1 * (((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1);
  const ai = aiLines(jitter);
  const r = await runPrecisionSync({ samples: x, sampleRate: SR, lines: ai, level: 'power' });
  assert.equal(r.report.audioTrust, 0);
  assert.equal(r.report.moved, 0);
  assert.deepEqual(r.lines.map((l) => l.words.map((w) => w.start)), ai.map((l) => l.words.map((w) => w.start)));
  assert.match(describePrecision(r.report), /too blended/);
});

test('cancel: an aborted run rejects with an AbortError (before it starts and part-way through)', async () => {
  const track = sungTrack(TRUTH.flat(), 11.5);
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(runPrecisionSync({ samples: track, sampleRate: SR, lines: aiLines(jitter), level: 'power', signal: pre.signal }), (e: Error) => e.name === 'AbortError');
  const mid = new AbortController();
  let seen = 0;
  await assert.rejects(
    runPrecisionSync({
      samples: sungTrack(TRUTH.flat(), 40),
      sampleRate: SR,
      lines: aiLines(jitter),
      level: 'ultra',
      signal: mid.signal,
      onProgress: (_l, p) => {
        seen = p;
        if (p > 0.1) mid.abort();
      },
    }),
    (e: Error) => e.name === 'AbortError'
  );
  assert.ok(seen > 0.1 && seen < 1, `stopped at ${seen}`);
});

test('progress goes up to 1 with readable labels', async () => {
  const track = sungTrack(TRUTH.flat(), 11.5);
  const seen: Array<[string, number]> = [];
  await runPrecisionSync({ samples: track, sampleRate: SR, lines: aiLines(jitter), level: 'ultra', onProgress: (l, p) => seen.push([l, p]) });
  assert.ok(seen.some(([l]) => /^Ultra Max: listening/.test(l)));
  assert.ok(seen.some(([l]) => /^Ultra Max: aligning every word/.test(l)));
  assert.equal(seen[seen.length - 1][1], 1);
});

test('runPrecisionOnBuffer: a stereo AudioBuffer at 44.1 kHz (Ultra Max adds the vocal-focus copy) is re-timed', async () => {
  const mono = sungTrack(TRUTH.flat(), 11.5);
  // up to 44.1 kHz, the voice in the centre and a different noise on each side
  const n = Math.round((mono.length * 44100) / SR);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  let s = 11;
  for (let i = 0; i < n; i++) {
    const v = mono[Math.min(mono.length - 1, Math.floor((i * SR) / 44100))];
    L[i] = v + 0.01 * (((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1);
    R[i] = v + 0.01 * (((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1);
  }
  const buffer = { numberOfChannels: 2, sampleRate: 44100, length: n, getChannelData: (c: number) => (c ? R : L) };
  const ai = aiLines(jitter);
  const r = await runPrecisionOnBuffer(buffer, ai, 'ultra');
  assert.ok(r);
  assert.ok(meanErr(r!.lines) < meanErr(ai) * 0.5);
  assert.equal(await runPrecisionOnBuffer(null, ai, 'power'), null);
});

test('timingChange: the before / after summary of a whole Improve sync', () => {
  const a = aiLines(() => 0);
  const b = aiLines((l, k) => (l === 0 ? 0.08 : k === 0 ? -0.05 : 0));
  const c = timingChange(a, b);
  assert.equal(c.words, 20);
  assert.equal(c.moved, 8);
  assert.equal(c.meanShiftMs, Math.round(((5 * 0.08 + 3 * 0.05) / 8) * 1000));
  assert.equal(c.wordsChanged, false);
  assert.equal(describeTimingChange(c), `moved 8 of 20 words, avg ${c.meanShiftMs} ms`);
  assert.match(describeTimingChange(timingChange(a, a)), /none needed to move/);
});

test('deep sync sends the effort to the server (Powerful 3 / Ultra Max 6 Gemini windowings)', async () => {
  const calls: FormData[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (_u: unknown, init?: { body?: unknown }) => {
    calls.push(init?.body as FormData);
    return new Response(JSON.stringify({ candidates: [], skipped: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const lines = aiLines(() => 0).map((l) => ({ ...l, locked: false }));
    await runDeepSync({ audio: new Blob([new Uint8Array(10)], { type: 'audio/wav' }), durationSec: 11, fileName: 'a.wav', lines, effort: 'ultra' });
    await runDeepSync({ audio: new Blob([new Uint8Array(10)], { type: 'audio/wav' }), durationSec: 11, fileName: 'a.wav', lines, effort: 'power' });
    assert.equal(calls[0].get('effort'), 'ultra');
    assert.equal(calls[1].get('effort'), 'power');
  } finally {
    globalThis.fetch = orig;
  }
});
