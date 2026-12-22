import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAlignmentPromptLines, HEARD_ONLY_RULES, readLyricsKind, verbatimTranscribePrompt, type AlignmentPromptParams } from './lyricPrompts';

const base: AlignmentPromptParams = {
  durationSec: 61.5,
  fileName: 'clip.mp3',
  titleHint: '',
  artistHint: '',
  languageHint: '',
  energySummaryText: '',
  verbatimTranscript: '',
};
const text = (p: Partial<AlignmentPromptParams>) => buildAlignmentPromptLines({ ...base, ...p }).join('\n');

test('every transcription prompt forbids filling lyrics in from memory', () => {
  const t = verbatimTranscribePrompt('en');
  assert.ok(t.includes(HEARD_ONLY_RULES));
  assert.match(t, /Never fill in/);
  assert.match(t, /sped up/);
  assert.match(t, /Primary language hint: en/);
  const a = text({});
  assert.match(a, /No transcript is available/);
  assert.match(a, /13\. ONLY WHAT IS SUNG/);
  assert.match(a, /the vocals win/);
});

test('unverified web notes are spelling hints, never a lyric source', () => {
  const unverified = text({ webVerifiedNotes: 'Title: Some Other Song\nCorrections: a line from another song', webNotesVerified: false });
  assert.match(unverified, /Unverified web notes \(may be about a DIFFERENT song\)/);
  assert.doesNotMatch(unverified, /Verified song identity/);
  assert.match(unverified, /Never copy a line from them/);
  // default is unverified
  assert.match(text({ webVerifiedNotes: 'x' }), /Unverified web notes/);
  assert.match(text({ webVerifiedNotes: 'Title: Real', webNotesVerified: true }), /Verified song identity/);
});

test('the reference wording is labelled by where it came from', () => {
  assert.match(text({ verbatimTranscript: 'my words', referenceKind: 'user' }), /Lyrics the user provided .*authoritative wording/);
  assert.match(text({ verbatimTranscript: 'real words', referenceKind: 'verified' }), /real lyrics, confirmed against this audio/);
  const draft = text({ verbatimTranscript: 'first two lines', referenceKind: 'draft' });
  assert.match(draft, /may be PARTIAL/);
  assert.match(draft, /including all the lines the draft is missing/);
  assert.doesNotMatch(draft, /authoritative/);
  assert.match(text({ verbatimTranscript: 'heard', referenceKind: 'transcript' }), /Verbatim vocal transcript from this exact audio/);
  assert.match(text({ verbatimTranscript: 'ocr', videoReferenceUsed: true, referenceKind: 'user' }), /On-screen lyrics/);
});

test('lyricsSource: explicit kinds, and the old clients\' meaning when absent', () => {
  assert.equal(readLyricsKind('draft', true, false), 'draft');
  assert.equal(readLyricsKind('VERIFIED', true, false), 'verified');
  assert.equal(readLyricsKind('', true, false), 'user');
  assert.equal(readLyricsKind(undefined, true, true), 'video');
  assert.equal(readLyricsKind('nonsense', false, false), 'transcript');
});
