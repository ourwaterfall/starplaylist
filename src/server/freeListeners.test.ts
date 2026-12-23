import test from 'node:test';
import assert from 'node:assert/strict';
import { transcribeAssemblyAi, transcribeDeepgram, transcribeElevenLabs, transcribeOvhWhisper } from './transcriptionModels.ts';

const audio = Buffer.from('RIFFxxxx');
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

test('Deepgram: Token auth, nova-3, words with times', async () => {
  let url = '';
  let auth = '';
  const f = (async (u: string, i: RequestInit) => {
    url = u;
    auth = String((i.headers as Record<string, string>).Authorization);
    return json({ results: { channels: [{ alternatives: [{ words: [{ word: 'shake', punctuated_word: 'Shake', start: 0.1, end: 0.4 }, { word: 'that', start: 0.4, end: 0.7 }] }] }] } });
  }) as unknown as typeof fetch;
  const t = await transcribeDeepgram({ audio, mimeType: 'audio/wav', apiKey: 'dg', title: 'Harvey', fetchFn: f });
  assert.match(url, /model=nova-3/);
  assert.equal(auth, 'Token dg');
  assert.deepEqual(t.words.map((w) => w.text), ['Shake', 'that']);
});

test('ElevenLabs Scribe: words only (no spacing / events), falls back to scribe_v1', async () => {
  const models: string[] = [];
  const f = (async (_u: string, i: RequestInit) => {
    const m = String((i.body as FormData).get('model_id'));
    models.push(m);
    if (m === 'scribe_v2') return json({ detail: 'model not found' }, 422);
    return json({ words: [{ text: 'nobody', start: 1, end: 1.3, type: 'word' }, { text: ' ', start: 1.3, end: 1.35, type: 'spacing' }, { text: 'knows', start: 1.35, end: 1.7, type: 'word' }] });
  }) as unknown as typeof fetch;
  const t = await transcribeElevenLabs({ audio, mimeType: 'audio/wav', apiKey: 'xi', fetchFn: f });
  assert.deepEqual(models, ['scribe_v2', 'scribe_v1']);
  assert.deepEqual(t.words.map((w) => w.text), ['nobody', 'knows']);
});

test('AssemblyAI: upload, start, poll; ms → s', async () => {
  let polls = 0;
  const f = (async (u: string) => {
    if (u.endsWith('/upload')) return json({ upload_url: 'https://cdn/x' });
    if (u.endsWith('/transcript')) return json({ id: 't1' });
    polls++;
    return polls < 2 ? json({ status: 'processing' }) : json({ status: 'completed', words: [{ text: 'stitches', start: 1500, end: 2100 }] });
  }) as unknown as typeof fetch;
  const t = await transcribeAssemblyAi({ audio, mimeType: 'audio/wav', apiKey: 'aa', fetchFn: f, pollMs: 1 });
  assert.equal(t.words[0].text, 'stitches');
  assert.equal(t.words[0].start, 1.5);
});

test('OVH Whisper: no key, no Authorization header', async () => {
  let headers: Record<string, string> = {};
  const f = (async (_u: string, i: RequestInit) => {
    headers = (i.headers || {}) as Record<string, string>;
    return json({ text: 'hi', words: [{ word: 'hi', start: 0, end: 0.3 }], segments: [] });
  }) as unknown as typeof fetch;
  const t = await transcribeOvhWhisper({ audio, mimeType: 'audio/wav', fetchFn: f });
  assert.equal(headers.Authorization, undefined);
  assert.equal(t.words.length, 1);
});
