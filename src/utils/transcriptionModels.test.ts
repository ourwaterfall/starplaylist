import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseGpuServerOutput,
  parseGpuServerSecret,
  buildCustomVocabulary,
  buildWhisperPrompt,
  fillMissingTimes,
  parseGeminiTranscribe,
  parseGroqVerbose,
  parseOffset,
  parseWhisperxOutput,
  transcriptToParsed,
  wordsToLines,
  type ModelTranscript,
} from './transcriptionModels.ts';
import { mergeOfficialIntoTimedLines } from './songIdentify.ts';

test('offsets: "1.500s", numbers and {seconds,nanos}', () => {
  assert.equal(parseOffset('1.500s'), 1.5);
  assert.equal(parseOffset('2s'), 2);
  assert.equal(parseOffset(3.25), 3.25);
  assert.equal(parseOffset({ seconds: '4', nanos: 500000000 }), 4.5);
  assert.equal(parseOffset('x'), null);
});

test('Gemini Transcribe 1 (Interactions API, verbatim + word timestamps) → common words', () => {
  const reply = {
    id: 'interactions/abc',
    status: 'completed',
    steps: [
      {
        type: 'model_output',
        content: [
          {
            type: 'text',
            text: 'twinkle twinkle little star',
            annotations: [
              { type: 'word_info', text: 'twinkle', language_code: 'en', start_offset: '0.100s', end_offset: '0.400s' },
              { type: 'word_info', text: 'twinkle', start_offset: '0.500s', end_offset: '0.800s' },
              { type: 'word_info', text: 'little', start_offset: '0.900s', end_offset: '1.200s' },
              { type: 'word_info', text: 'star', start_offset: '1.300s', end_offset: '1.900s' },
              { type: 'other', text: 'ignored' },
            ],
          },
        ],
      },
    ],
  };
  const t = parseGeminiTranscribe(reply);
  assert.equal(t.model, 'gemini-transcribe-1');
  assert.equal(t.text, 'twinkle twinkle little star');
  assert.equal(t.language, 'en');
  assert.deepEqual(t.words.map((w) => [w.text, w.start, w.end]), [
    ['twinkle', 0.1, 0.4],
    ['twinkle', 0.5, 0.8],
    ['little', 0.9, 1.2],
    ['star', 1.3, 1.9],
  ]);
});

test('Groq whisper-large-v3 verbose_json (word + segment) → common words', () => {
  const t = parseGroqVerbose({
    task: 'transcribe',
    language: 'english',
    text: ' Twinkle twinkle little star. How I wonder',
    words: [
      { word: 'Twinkle', start: 0.1, end: 0.4 },
      { word: 'twinkle', start: 0.5, end: 0.8 },
      { word: ' ', start: 0.8, end: 0.8 },
      { word: 'star.', start: 1.3, end: 1.9 },
    ],
    segments: [{ id: 0, start: 0, end: 2, text: ' Twinkle twinkle little star.' }],
  });
  assert.equal(t.words.length, 3);
  assert.equal(t.words[2].text, 'star.');
  assert.equal(t.segments[0].text, 'Twinkle twinkle little star.');
  assert.equal(t.language, 'english');
});

test('WhisperX on Replicate (align_output) → common words; untimed words get neighbour times', () => {
  const t = parseWhisperxOutput({
    status: 'succeeded',
    output: {
      detected_language: 'en',
      segments: [
        {
          start: 0.1,
          end: 2.0,
          text: ' Twinkle twinkle 2 stars',
          words: [
            { word: 'Twinkle', start: 0.1, end: 0.4, score: 0.9 },
            { word: 'twinkle', start: 0.5, end: 0.8, score: 0.8 },
            { word: '2' },
            { word: 'stars', start: 1.3, end: 2.0, score: 0.7 },
          ],
        },
        { start: 3, end: 4, text: 'no alignment here' },
      ],
    },
  });
  assert.equal(t.language, 'en');
  assert.deepEqual(t.words[2], { text: '2', start: 0.8, end: 1.3 });
  assert.equal(t.words[0].confidence, 0.9);
  // unaligned segment spread over its words
  assert.deepEqual(t.words.slice(4).map((w) => w.text), ['no', 'alignment', 'here']);
  assert.ok(t.words[4].start === 3 && Math.abs(t.words[6].end - 4) < 1e-9);
  assert.deepEqual(fillMissingTimes([{ text: 'a', start: null, end: null }]), [{ text: 'a', start: 0, end: 0.25 }]);
});

test('custom vocabulary: title, artist, rare official words first, ≤ 1,000 terms', () => {
  const v = buildCustomVocabulary({ title: 'Twinkle Star', artist: 'Traditional', officialLyrics: '[Verse]\nTwinkle twinkle little star\nHow I wonder what you are\nthe the the' });
  assert.deepEqual(v.slice(0, 2), ['Twinkle Star', 'Traditional']);
  assert.ok(v.includes('wonder'));
  assert.ok(!v.includes('the') && !v.includes('[Verse]'));
  const many = Array.from({ length: 3000 }, (_, i) => `word${i}`).join(' ');
  assert.equal(buildCustomVocabulary({ officialLyrics: many }).length, 1000);
});

test('whisper prompt: song name + first official lines, capped', () => {
  const p = buildWhisperPrompt({ title: 'T', artist: 'A', officialLyrics: '[Chorus]\nline one\nline two' });
  assert.equal(p, 'Song lyrics: "T" by A. line one / line two');
  assert.ok(buildWhisperPrompt({ officialLyrics: 'x '.repeat(2000) }).length <= 700);
});

const heard: ModelTranscript = {
  model: 'groq-whisper',
  text: '',
  segments: [],
  words: [
    ['twinkle', 0.1, 0.4],
    ['twinkle', 0.5, 0.8],
    ['little', 0.9, 1.2],
    ['star', 1.3, 1.9],
    ['how', 2.1, 2.3],
    ['i', 2.3, 2.4],
    ['wander', 2.4, 2.9],
    ['what', 3.0, 3.2],
    ['you', 3.2, 3.4],
    ['are', 3.4, 4.0],
    ['twinkle', 9.0, 9.3],
    ['twinkle', 9.4, 9.7],
    ['little', 9.8, 10.1],
    ['star', 10.2, 10.8],
  ].map(([text, start, end]) => ({ text: text as string, start: start as number, end: end as number })),
};
const OFFICIAL = '[Verse 1]\nTwinkle, twinkle, little star\nHow I wonder what you are\nUp above the world so high\n[Chorus]\nTwinkle, twinkle, little star';

test('lines follow the official lyrics; unsung lines are left out; the repeat is its own line', () => {
  const lines = wordsToLines(heard, OFFICIAL);
  assert.deepEqual(lines.map((l) => l.text), ['twinkle twinkle little star', 'how i wander what you are', 'twinkle twinkle little star']);
  assert.equal(lines[1].start, 2.1);
  assert.equal(lines[2].start, 9);
});

test('then the official words go on the heard timings (the existing correction)', () => {
  const parsed = transcriptToParsed(heard, { officialLyrics: OFFICIAL, title: 'Twinkle', artist: 'Traditional' });
  const merged = mergeOfficialIntoTimedLines(parsed.lines, OFFICIAL);
  assert.equal(merged.lines[1].text, 'How I wonder what you are');
  const w = merged.lines[1].words!.find((x) => x.text === 'wonder')!;
  assert.deepEqual([w.start, w.end], [2.4, 2.9]);
  assert.equal(parsed.syncMeta.transcriptionModel, 'groq-whisper');
});

test('without official lyrics, lines come from pauses / segments', () => {
  const lines = wordsToLines(heard);
  // no pause inside the first 10 words (cut at 10 words), then a long pause before the repeat
  assert.deepEqual(lines.map((l) => l.words.length), [10, 4]);
  assert.equal(lines[1].text, 'twinkle twinkle little star');
  const seg = wordsToLines({ ...heard, segments: [{ text: 'a', start: 0, end: 1.95 }] });
  assert.equal(seg[0].text, 'twinkle twinkle little star');
});

test('parseGroqVerbose falls back to spreading timed non-silent segments when words are empty', () => {
  const t = parseGroqVerbose({
    text: 'Hello bright world',
    words: [],
    segments: [
      { start: 1.0, end: 2.5, text: 'Hello bright world' },
      { start: 3.0, end: 4.0, text: 'quiet', no_speech_prob: 0.95 },
    ],
  });
  assert.deepEqual(t.words.map((w) => w.text), ['Hello', 'bright', 'world']);
  assert.equal(t.words[0].start, 1.0);
  assert.ok(Math.abs(t.words[2].end - 2.5) < 1e-9);
});

test('parseGeminiTranscribe falls back to timed segments when word_info offsets are missing', () => {
  const t = parseGeminiTranscribe({
    steps: [{ content: [{ type: 'text', text: 'sing along now' }] }],
    segments: [{ text: 'sing along now', start_offset: '2.0s', end_offset: '3.5s' }],
  });
  assert.deepEqual(t.words.map((w) => w.text), ['sing', 'along', 'now']);
  assert.equal(t.words[0].start, 2.0);
  assert.ok(Math.abs(t.words[2].end - 3.5) < 1e-9);
});

/* ----------------------- My GPU server (2026-12-25) ----------------------- */

test('GPU server secret: "URL token" → url + token; https only (http for localhost)', () => {
  assert.deepEqual(parseGpuServerSecret('https://me--cadence-stt-web.modal.run/ tok_12345678'), { url: 'https://me--cadence-stt-web.modal.run', token: 'tok_12345678' });
  assert.deepEqual(parseGpuServerSecret('https://x.modal.run/v1'), { url: 'https://x.modal.run', token: '' });
  assert.deepEqual(parseGpuServerSecret('http://localhost:8000 abc'), { url: 'http://localhost:8000', token: 'abc' });
  assert.equal(parseGpuServerSecret('http://evil.example.com tok'), null);
  assert.equal(parseGpuServerSecret(''), null);
});

test('GPU server reply: words (text or word) → common transcript; segments only → words spread inside', () => {
  const t = parseGpuServerOutput({ model: 'gpu-whisper', language: 'en', words: [{ text: 'hello', start: 0.5, end: 0.9 }, { word: 'world', start: 1, end: 1.4, confidence: 0.8 }], segments: [] }, 'gpu-whisper');
  assert.equal(t.model, 'gpu-whisper');
  assert.deepEqual(t.words.map((w) => w.text), ['hello', 'world']);
  assert.equal(t.words[1].confidence, 0.8);
  assert.equal(t.language, 'en');
  const v = parseGpuServerOutput({ words: [], segments: [{ text: 'one two three four', start: 2, end: 4 }] }, 'gpu-vibevoice');
  assert.equal(v.words.length, 4);
  assert.equal(v.words[0].start, 2);
  assert.equal(v.words[3].end, 4);
  assert.equal(v.segments.length, 1);
  assert.equal(parseGpuServerOutput(null).words.length, 0);
});

test('wordsToLines on a short clip against a full song sheet keeps clip line structure intact', () => {
  const fullSong = [
    ...Array.from({ length: 20 }, (_, i) => `verse one filler words number ${i}`),
    'Silver frost upon the meadow',
    'Calling out your name in thunder',
    ...Array.from({ length: 20 }, (_, i) => `outro filler words number ${i}`),
  ].join('\n');
  const clip: ModelTranscript = {
    model: 'cf-whisper-turbo',
    text: 'Silver frost upon the meadow Calling out your name in thunder',
    segments: [],
    words: [
      ['Silver', 0.2, 0.6],
      ['frost', 0.7, 1.0],
      ['upon', 1.1, 1.4],
      ['the', 1.5, 1.7],
      ['meadow', 1.8, 2.3],
      ['Calling', 2.8, 3.2],
      ['out', 3.3, 3.5],
      ['your', 3.6, 3.8],
      ['name', 3.9, 4.2],
      ['in', 4.3, 4.5],
      ['thunder', 4.6, 5.1],
    ].map(([text, start, end]) => ({ text: text as string, start: start as number, end: end as number })),
  };
  const lines = wordsToLines(clip, fullSong);
  assert.deepEqual(
    lines.map((l) => l.text),
    ['Silver frost upon the meadow', 'Calling out your name in thunder']
  );
});
