import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFocusAudio, runDeepSync } from './deepSyncClient';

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
