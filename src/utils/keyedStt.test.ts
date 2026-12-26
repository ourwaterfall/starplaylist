import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGladia, parseMistral, parseSpeechmatics, transcribeKeyed } from './keyedStt.ts';

// documented answer shapes (no keys were available to record live answers)

test('Mistral Voxtral segments → syllable-spread words', () => {
  const t = parseMistral({ text: 'I had no idea', segments: [{ text: 'I had no idea', start: 1, end: 2.5 }], language: 'en' });
  assert.equal(t.words.length, 4);
  assert.equal(t.words[0].start, 1);
  assert.equal(t.words[3].end, 2.5);
});

test('Gladia utterances → words with confidence', () => {
  const t = parseGladia({ status: 'done', result: { transcription: { utterances: [{ text: 'too much', start: 3, end: 3.6, words: [{ word: ' too', start: 3, end: 3.2, confidence: 0.9 }, { word: ' much', start: 3.2, end: 3.6, confidence: 0.8 }] }] } } });
  assert.deepEqual(t.words.map((w) => w.text), ['too', 'much']);
  assert.equal(t.words[1].confidence, 0.8);
});

test('Speechmatics json-v2 → words, punctuation attached', () => {
  const t = parseSpeechmatics({ results: [{ type: 'word', start_time: 1, end_time: 1.3, alternatives: [{ content: 'party', confidence: 0.95 }] }, { type: 'punctuation', start_time: 1.3, end_time: 1.3, alternatives: [{ content: ',' }] }, { type: 'word', start_time: 1.4, end_time: 1.6, alternatives: [{ content: 'yeah' }] }] });
  assert.deepEqual(t.words.map((w) => w.text), ['party,', 'yeah']);
});

test('Gladia flow: upload → job → poll until done (mock fetch)', async () => {
  let polls = 0;
  const fetchFn = async (url: string) => {
    if (url.endsWith('/v2/upload')) return new Response(JSON.stringify({ audio_url: 'https://x/a' }));
    if (url.endsWith('/v2/pre-recorded')) return new Response(JSON.stringify({ id: 'j', result_url: 'https://api.gladia.io/v2/pre-recorded/j' }));
    polls++;
    return new Response(JSON.stringify(polls < 2 ? { status: 'processing' } : { status: 'done', result: { transcription: { utterances: [{ text: 'hey', start: 0, end: 0.4, words: [{ word: 'hey', start: 0, end: 0.4 }] }] } } }));
  };
  const t = await transcribeKeyed('gladia', { audio: new Blob([new Uint8Array(10)]), fileName: 'a.wav', apiKey: 'k', fetchFn, sleep: async () => undefined });
  assert.equal(t.words[0].text, 'hey');
  assert.equal(polls, 2);
});

test('a refused key surfaces the HTTP status (429 → the ensemble moves on)', async () => {
  const fetchFn = async () => new Response('rate limited', { status: 429 });
  await assert.rejects(transcribeKeyed('mistral-voxtral', { audio: new Blob([]), fileName: 'a.wav', apiKey: 'k', fetchFn }), (e: unknown) => (e as { status?: number }).status === 429);
});
