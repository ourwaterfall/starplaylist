import test from 'node:test';
import assert from 'node:assert/strict';
import { GeminiRotation, geminiLimitKind, geminiSttPrompt, isRefusal, msUntilPacificMidnight, parseGeminiWords, rankGeminiTranscribeModels, transcribeWithRotation, GEMINI_FALLBACK_ROTATION } from './geminiFreeModels.ts';

test('rotation order from models.list: Flash-Lite 3.5 / 3.1 first, no Pro / TTS / image / live models', () => {
  const listed = [
    { name: 'models/gemini-3.1-pro-preview', supportedActions: ['generateContent'] },
    { name: 'models/gemini-3.8-flash', supportedActions: ['generateContent'] },
    { name: 'models/gemini-3.1-flash-lite', supportedActions: ['generateContent'] },
    { name: 'models/gemini-3.5-flash-lite', supportedActions: ['generateContent', 'countTokens'] },
    { name: 'models/gemini-3.8-flash-tts', supportedActions: ['generateContent'] },
    { name: 'models/gemini-3.1-flash-image', supportedActions: ['generateContent'] },
    { name: 'models/gemini-embedding-2', supportedActions: ['embedContent'] },
    { name: 'models/gemini-4-live', supportedActions: ['bidiGenerateContent'] },
    { name: 'models/gemini-3.9-flash-lite-preview', supportedActions: ['generateContent'] },
    { name: 'models/gemini-helium', supportedActions: ['generateContent'] },
  ];
  const r = rankGeminiTranscribeModels(listed);
  assert.deepEqual(r.slice(0, 2), ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  assert.ok(r.includes('gemini-3.8-flash'));
  assert.ok(r.includes('gemini-3.9-flash-lite-preview')); // a newer Flash-Lite the list shows
  assert.ok(!r.some((n) => /pro|tts|image|embedding|live/.test(n)));
  assert.ok(r.length <= 6);
  assert.deepEqual(rankGeminiTranscribeModels([]), GEMINI_FALLBACK_ROTATION.slice(0, 6));
});

test('429 kinds: per-day rests until Pacific midnight, per-minute ~1 min', () => {
  assert.equal(geminiLimitKind(new Error('429 RESOURCE_EXHAUSTED quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier')), 'day');
  assert.equal(geminiLimitKind(new Error('429 Quota exceeded ... Please retry in 21.5s')), 'minute');
  let now = Date.UTC(2026, 11, 26, 20, 0, 0); // 12:00 PST
  const r = new GeminiRotation(() => now);
  r.rest('gemini-3.5-flash-lite', 'day');
  r.rest('gemini-3.1-flash-lite', 'minute');
  assert.deepEqual(r.usable(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash']), ['gemini-3.8-flash']);
  now += 70_000;
  assert.deepEqual(r.usable(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']), ['gemini-3.1-flash-lite']);
  now = Date.UTC(2026, 11, 27, 8, 0, 30); // just after midnight PST
  assert.deepEqual(r.usable(['gemini-3.5-flash-lite']), ['gemini-3.5-flash-lite']);
  assert.equal(Math.round(msUntilPacificMidnight(Date.UTC(2026, 11, 26, 20, 0, 0)) / 3600_000), 12);
});

test('parse Gemini word JSON (fenced, w/s/e, out of order, past the end)', () => {
  const t = parseGeminiWords('```json\n{"words":[{"w":"feeling","s":0.5,"e":0.9},{"w":"like","s":0.4,"e":1.1},{"w":"much","s":13.5,"e":14}]}\n```', 12.7, 'gemini:x');
  assert.deepEqual(t.words.map((w) => w.text), ['feeling', 'like', 'much']);
  assert.ok(t.words[1].start >= t.words[0].start);
  assert.ok(t.words[2].start <= 12.7);
  assert.equal(parseGeminiWords('[{"text":"hi","start":1,"end":1.2}]', 5, 'g').words[0].text, 'hi');
  assert.throws(() => parseGeminiWords('I cannot help with that', 5, 'g'));
});

test('prompt carries the song words only on the normal ask; refusals are recognised', () => {
  assert.match(geminiSttPrompt({ durationSec: 12, hint: 'No Idea - Don Toliver' }), /No Idea/);
  assert.doesNotMatch(geminiSttPrompt({ durationSec: 12, hint: 'No Idea - Don Toliver', phonetic: true }), /No Idea/);
  assert.ok(isRefusal('RECITATION', 'x'));
  assert.ok(isRefusal('STOP', ''));
  assert.ok(!isRefusal('STOP', '{"words":[]}'));
});

test('rotation run: RECITATION → phonetic ask on the same model; 429 → next model rests the first', async () => {
  const calls: string[] = [];
  const rot = new GeminiRotation(() => 0);
  const out = await transcribeWithRotation({
    chain: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash'],
    rotation: rot,
    durationSec: 10,
    call: async ({ model, prompt }) => {
      calls.push(`${model}${/phonetic/.test(prompt) ? ':p' : ''}`);
      if (model === 'gemini-3.5-flash-lite') throw Object.assign(new Error('429 RESOURCE_EXHAUSTED per day'), { status: 429 });
      if (model === 'gemini-3.1-flash-lite' && !/phonetic/.test(prompt)) return { text: '', finishReason: 'RECITATION' };
      return { text: '{"words":[{"w":"I","s":1,"e":1.2},{"w":"had","s":1.2,"e":1.4}]}', finishReason: 'STOP' };
    },
  });
  assert.equal(out.model, 'gemini-3.1-flash-lite');
  assert.deepEqual(calls, ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.1-flash-lite:p']);
  assert.equal(out.transcript.words.length, 2);
  assert.ok(rot.resting('gemini-3.5-flash-lite'));
});

test('rotation run: every model resting → a 429 error', async () => {
  const rot = new GeminiRotation(() => 0);
  rot.rest('a', 'day');
  await assert.rejects(transcribeWithRotation({ chain: ['a'], rotation: rot, durationSec: 5, call: async () => ({ text: '' }) }), (e: unknown) => (e as { status?: number }).status === 429);
});

test('parseGeminiWords: global millisecond scaling preserves early words (< 150 ms) instead of clamping everything to clip end', () => {
  const raw = JSON.stringify({
    words: [
      { w: 'first', s: 80, e: 260 },
      { w: 'second', s: 420, e: 900 },
      { w: 'third', s: 1200, e: 1650 },
      { w: 'fourth', s: 14500, e: 15100 },
    ],
  });
  const t = parseGeminiWords(raw, 30, 'gemini:test');
  assert.deepEqual(t.words.map((w) => w.start), [0.08, 0.42, 1.2, 14.5]);
  assert.ok(t.words[0].end <= 0.42);
});

test('parseGeminiWords: single glitch timestamp is interpolated instead of pinning all subsequent words', () => {
  const raw = JSON.stringify({
    words: [
      { w: 'one', s: 0.5, e: 0.8 },
      { w: 'two', s: 28.5, e: 29.0 }, // bogus spike
      { w: 'three', s: 1.5, e: 1.8 },
      { w: 'four', s: 2.0, e: 2.4 },
      { w: 'five', s: 2.5, e: 2.9 },
    ],
  });
  const t = parseGeminiWords(raw, 30, 'gemini:test');
  assert.equal(t.words[0].start, 0.5);
  assert.ok(t.words[1].start > 0.5 && t.words[1].start < 1.5, `interpolated outlier: ${t.words[1].start}`);
  assert.equal(t.words[2].start, 1.5);
  assert.equal(t.words[3].start, 2.0);
  assert.equal(t.words[4].start, 2.5);
});

test('parseGeminiWords: parses mm:ss, s, ms strings and trims overlapping ends without pushing next starts late', () => {
  const raw = JSON.stringify({
    words: [
      { w: 'hold', s: '0:01.00', e: '0:02.40' },
      { w: 'me', s: '1.60s', e: '2.10s' },
      { w: 'close', s: '2100ms', e: '2500ms' },
    ],
  });
  const t = parseGeminiWords(raw, 10, 'gemini:test');
  assert.equal(t.words[0].start, 1.0);
  assert.equal(t.words[0].end, 1.6);
  assert.equal(t.words[1].start, 1.6);
  assert.equal(t.words[2].start, 2.1);
});
