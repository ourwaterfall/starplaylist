import test from 'node:test';
import assert from 'node:assert/strict';
import { countLyricWords, makeFocusAudio, runDeepSync, runDeepSyncUltra } from './deepSyncClient';

const lines = [
  { text: "Terranova I'll find you", start: 0, end: 3.4, words: "Terranova I'll find you".split(' ').map((t, k) => ({ text: t, start: k * 0.8, end: k * 0.8 + 0.6 })) },
  { text: "I don't mind if you're far away", start: 4, end: 7, words: "I don't mind if you're far away".split(' ').map((t, k) => ({ text: t, start: 4 + k * 0.4, end: 4.3 + k * 0.4 })) },
];

function stubFetch(answer: (form: FormData) => unknown) {
  const calls: FormData[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    const form = init?.body as FormData;
    calls.push(form);
    return new Response(JSON.stringify(answer(form)), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = orig) };
}

test('runDeepSync: no key on the server -> the lines are kept and the reasons reported', async () => {
  const f = stubFetch(() => ({ candidates: [], skipped: [{ source: 'groq-whisper', reason: 'needs GROQ_API_KEY' }] }));
  try {
    const out = await runDeepSync({ audio: new Blob([new Uint8Array(10)], { type: 'audio/wav' }), durationSec: 8, fileName: 'a.wav', lines });
    assert.equal(out.changed, false);
    assert.equal(out.lines, lines);
    assert.match(out.summary, /GROQ_API_KEY/);
  } finally {
    f.restore();
  }
});

test('runDeepSync: sends the vocal-focus copy and votes the answers (close-up skipped on import)', async () => {
  const heard = (d: number) => lines.flatMap((l) => l.words.map((w) => ({ text: w.text, start: w.start + d, end: w.end + d })));
  const f = stubFetch(() => ({ candidates: [{ source: 'groq-whisper', words: heard(0.1) }, { source: 'whisperx-focus', words: heard(0.12) }], skipped: [] }));
  const SR = 22050;
  const ch = new Float32Array(SR * 8);
  for (let i = 0; i < ch.length; i++) ch[i] = 0.2 * Math.sin((2 * Math.PI * 330 * i) / SR) * (Math.floor(i / SR) % 2);
  const buffer = { numberOfChannels: 2, sampleRate: SR, getChannelData: () => ch };
  try {
    const out = await runDeepSync({ audio: new Blob([new Uint8Array(10)], { type: 'audio/wav' }), audioBuffer: buffer, durationSec: 8, fileName: 'a.wav', lines, skipCloseUp: true });
    assert.equal(f.calls.length, 1);
    assert.ok(f.calls[0].get('vocalAudio') instanceof Blob);
    assert.equal(f.calls[0].get('stage'), 'gather');
    assert.equal(out.changed, true);
    assert.deepEqual(out.sources.sort(), ['groq-whisper', 'whisperx-focus']);
    const first = out.lines[0].words[0].start;
    assert.ok(Math.abs(first - 0.11) < 0.03, `first word at ${first}`);
  } finally {
    f.restore();
  }
});

test('makeFocusAudio: null without audio, a WAV + onsets with it', () => {
  assert.equal(makeFocusAudio(null), null);
  const SR = 16000;
  const ch = new Float32Array(SR * 2);
  for (let i = SR / 2; i < SR; i++) ch[i] = 0.3 * Math.sin((2 * Math.PI * 300 * i) / SR);
  const r = makeFocusAudio({ numberOfChannels: 1, sampleRate: SR, getChannelData: () => ch });
  assert.ok(r && r.wav.size > 44 && Array.isArray(r.onsets));
});

test('Ultra Max: two full rounds, both with the close-up pass, round 2 listens to the round-1 lines', async () => {
  const heard = (d: number) => lines.flatMap((l) => l.words.map((w) => ({ text: w.text, start: w.start + d, end: w.end + d })));
  const f = stubFetch((form) => (form.get('stage') === 'closeup' ? { candidates: [{ source: 'gemini-closeup', words: heard(0.11) }] } : { candidates: [{ source: 'groq-whisper', words: heard(0.1) }, { source: 'whisperx', words: heard(0.12) }], skipped: [] }));
  const stages: string[] = [];
  try {
    const out = await runDeepSyncUltra({ audio: new Blob([new Uint8Array(10)], { type: 'audio/wav' }), durationSec: 8, fileName: 'a.wav', lines, onStage: (l) => stages.push(l) });
    const kinds = f.calls.map((c) => c.get('stage'));
    assert.deepEqual(kinds, ['gather', 'closeup', 'gather', 'closeup']);
    // round 2 got round 1's (moved) lines, not the originals
    const r2Lines = JSON.parse(String(f.calls[2].get('linesJson')));
    assert.ok(Math.abs(r2Lines[0].words[0].start - 0) > 0.05, 'round 2 starts from the round-1 timing');
    assert.equal(out.changed, true);
    assert.match(out.summary, /^Ultra Max/);
    assert.equal(countLyricWords(out.lines), countLyricWords(lines));
    assert.ok(stages.some((s) => s.startsWith('Round 1 of 2')) && stages.some((s) => s.startsWith('Round 2 of 2')));
  } finally {
    f.restore();
  }
});

test('Ultra Max: a failing round 2 keeps round 1 (never worse than one round)', async () => {
  const heard = (d: number) => lines.flatMap((l) => l.words.map((w) => ({ text: w.text, start: w.start + d, end: w.end + d })));
  let n = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = (async (_u: unknown, init?: { body?: unknown }) => {
    n++;
    const form = init?.body as FormData;
    if (n > 2) return new Response(JSON.stringify({ error: 'boom' }), { status: 400, headers: { 'content-type': 'application/json' } });
    const body = form.get('stage') === 'closeup' ? { candidates: [] } : { candidates: [{ source: 'groq-whisper', words: heard(0.1) }, { source: 'whisperx', words: heard(0.12) }] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const out = await runDeepSyncUltra({ audio: new Blob([new Uint8Array(10)], { type: 'audio/wav' }), durationSec: 8, fileName: 'a.wav', lines });
    assert.equal(out.changed, true);
    assert.match(out.summary, /^Ultra Max · /);
    assert.equal(countLyricWords(out.lines), countLyricWords(lines));
  } finally {
    globalThis.fetch = orig;
  }
});

test('Ultra Max: a slow round 2 is stopped at its time budget and round 1 is kept', async () => {
  const heard = (d: number) => lines.flatMap((l) => l.words.map((w) => ({ text: w.text, start: w.start + d, end: w.end + d })));
  let n = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = (async (_u: unknown, init?: { body?: unknown; signal?: AbortSignal }) => {
    n++;
    const form = init?.body as FormData;
    if (n > 2)
      return await new Promise<Response>((_, rej) => init?.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    const body = form.get('stage') === 'closeup' ? { candidates: [] } : { candidates: [{ source: 'groq-whisper', words: heard(0.1) }, { source: 'whisperx', words: heard(0.12) }] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const t0 = Date.now();
    const out = await runDeepSyncUltra({ audio: new Blob([new Uint8Array(10)], { type: 'audio/wav' }), durationSec: 8, fileName: 'a.wav', lines }, { roundMs: 300 });
    assert.ok(Date.now() - t0 < 5000);
    assert.equal(out.changed, true);
    assert.equal(countLyricWords(out.lines), countLyricWords(lines));
  } finally {
    globalThis.fetch = orig;
  }
});

test('keepWords (verified lyrics): the models only time the words, they never rewrite them', async () => {
  // every model hears other words ("there are no va" for "Terranova", "far way" ...) and more of them
  const heardWrong = [
    { text: 'there', start: 0.1, end: 0.3 }, { text: 'are', start: 0.3, end: 0.5 }, { text: 'no', start: 0.5, end: 0.6 }, { text: 'va', start: 0.6, end: 0.8 },
    { text: "I'll", start: 0.9, end: 1.4 }, { text: 'find', start: 1.7, end: 2.2 }, { text: 'you', start: 2.5, end: 3 },
    ...lines[1].words.map((w) => ({ text: w.text === 'away' ? 'way' : w.text, start: w.start + 0.1, end: w.end + 0.1 })),
    { text: 'extra', start: 7.2, end: 7.5 }, { text: 'words', start: 7.5, end: 7.8 }, { text: 'heard', start: 7.8, end: 8 },
  ];
  const f = stubFetch(() => ({ candidates: [{ source: 'groq-whisper', words: heardWrong }, { source: 'whisperx', words: heardWrong.map((w) => ({ ...w, start: w.start + 0.02, end: w.end + 0.02 })) }], skipped: [], reference: { plainLyrics: 'there are no va I will find you' } }));
  try {
    const out = await runDeepSync({ audio: new Blob([new Uint8Array(10)], { type: 'audio/wav' }), durationSec: 8, fileName: 'a.wav', lines, skipCloseUp: true, keepWords: true, referenceText: 'something else entirely' });
    assert.equal(out.changed, true);
    assert.deepEqual(out.lines.map((l) => l.text), lines.map((l) => l.text));
    assert.deepEqual(out.lines.flatMap((l) => (l.words || []).map((w) => w.text)), lines.flatMap((l) => l.words.map((w) => w.text)));
  } finally {
    f.restore();
  }
});

test('runDeepSync: fuses extraCandidates and gatherExtra alongside server and still works when server has no keys', async () => {
  const heard = (d: number) => lines.flatMap((l) => l.words.map((w) => ({ text: w.text, start: w.start + d, end: w.end + d })));
  const f = stubFetch(() => ({ candidates: [], skipped: [{ source: 'groq-whisper', reason: 'needs GROQ_API_KEY' }] }));
  try {
    const out = await runDeepSync({
      audio: new Blob([new Uint8Array(10)], { type: 'audio/wav' }),
      durationSec: 8,
      fileName: 'a.wav',
      lines,
      skipCloseUp: true,
      extraCandidates: [{ source: 'cf-whisper-turbo', words: heard(0.14) }],
      gatherExtra: async () => [{ source: 'cf-whisper-turbo-focus', words: heard(0.16) }],
    });
    assert.equal(out.changed, true);
    assert.deepEqual(out.sources.sort(), ['cf-whisper-turbo', 'cf-whisper-turbo-focus']);
    assert.ok(Math.abs(out.lines[0].words[0].start - 0.15) < 0.03, `got ${out.lines[0].words[0].start}`);
  } finally {
    f.restore();
  }
});
