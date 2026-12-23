import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropHallucinatedWords, isHallucinationText, isSilentSegment } from './whisperHallucination';
import { parseGroqVerbose } from './transcriptionModels';
import { deepSyncLines } from './deepSync';
import type { ImproveLine, SyncCandidate } from './improveSync';

const timed = (text: string, t0: number, step = 0.4) => text.split(' ').map((w, k) => ({ text: w, start: t0 + k * step, end: t0 + k * step + step * 0.9 }));

test('made-up Whisper captions are recognised, real lyrics are not', () => {
  assert.ok(isHallucinationText('Subtítulos por la comunidad de Subtitulado.'));
  assert.ok(isHallucinationText('Subtítulos realizados por la comunidad de Amara.org'));
  assert.ok(isHallucinationText('Thank you for listening!'));
  assert.ok(isHallucinationText('Thanks for watching.'));
  assert.ok(!isHallucinationText('me quedo contigo'));
  assert.ok(!isHallucinationText('thank you for loving me when nobody else would ever stay'));
});

test('caption words are dropped from a timed word list, the sung words stay in place', () => {
  const ws = [...timed('me quedo contigo', 1), ...timed('Subtítulos por la comunidad de Subtitulado.', 3)];
  assert.deepEqual(dropHallucinatedWords(ws).map((w) => w.text), ['me', 'quedo', 'contigo']);
});

test('Groq/OpenRouter verbose JSON: silent or made-up segments lose their words', () => {
  const t = parseGroqVerbose({
    text: 'me quedo contigo Subtítulos por la comunidad de Amara.org',
    segments: [
      { text: 'me quedo contigo', start: 1, end: 2.2, no_speech_prob: 0.05, avg_logprob: -0.3 },
      { text: 'Subtítulos por la comunidad de Amara.org', start: 14.5, end: 14.8, no_speech_prob: 0.8, avg_logprob: -1.2 },
    ],
    words: [...timed('me quedo contigo', 1), { word: 'Subtítulos', start: 14.5, end: 14.6 }, { word: 'por', start: 14.6, end: 14.7 }].map((w) => ('word' in w ? w : { word: w.text, start: w.start, end: w.end })),
  });
  assert.deepEqual(t.words.map((w) => w.text), ['me', 'quedo', 'contigo']);
  assert.equal(t.segments.length, 1);
  assert.ok(isSilentSegment({ no_speech_prob: 0.9, avg_logprob: -1.5, text: 'hm' }));
});

test('Improve sync keeps the lyrics: Whisper passes that only "hear" a caption never replace them', () => {
  const lines: ImproveLine[] = [
    { text: 'me quedo contigo', start: 1, end: 2.2, words: timed('me quedo contigo', 1) },
    { text: 'aunque se caiga el cielo', start: 3, end: 5, words: timed('aunque se caiga el cielo', 3) },
    { text: 'yo me quedo aqui', start: 6, end: 7.5, words: timed('yo me quedo aqui', 6) },
  ];
  const caption = timed('Subtítulos por la comunidad de Subtitulado.', 0.5, 1.2);
  const thanks = timed('thank you for listening', 2, 1.5);
  const cands: SyncCandidate[] = [
    { source: 'groq-whisper', words: caption },
    { source: 'groq-whisper-plain', words: caption },
    { source: 'groq-whisper-focus', words: thanks },
  ];
  const d = deepSyncLines({ lines, candidates: cands, durationSec: 10 });
  const text = (d.lines as ImproveLine[]).map((l) => l.text).join(' | ');
  assert.equal(text, 'me quedo contigo | aunque se caiga el cielo | yo me quedo aqui');
});

test('three passes of the same model never count as independent agreement for new words', () => {
  const lines: ImproveLine[] = [
    { text: 'me quedo contigo', start: 1, end: 2.2, words: timed('me quedo contigo', 1) },
    { text: 'aunque se caiga el cielo', start: 3, end: 5, words: timed('aunque se caiga el cielo', 3) },
  ];
  const junk = timed('la la la la la la', 1, 0.6);
  const d = deepSyncLines({
    lines,
    candidates: [
      { source: 'groq-whisper', words: junk },
      { source: 'groq-whisper-plain', words: junk },
      { source: 'groq-whisper-focus', words: junk },
    ],
    durationSec: 10,
  });
  assert.equal((d.lines as ImproveLine[]).map((l) => l.text).join(' | '), 'me quedo contigo | aunque se caiga el cielo');
});
