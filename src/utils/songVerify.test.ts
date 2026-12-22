import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyGroundedCorrections,
  buildVerificationSnippet,
  checkLrclibCandidate,
  describeVerification,
  groundingSourceUrls,
  inOrderOverlap,
  orderCandidates,
  parseCorrections,
  parseGroundedIdentify,
  snapLinesToVerifiedLyrics,
  verifyRealSong,
  type FetchFn,
  type LrclibRecord,
} from './songVerify';

const REAL_LYRICS = [
  'Walking down the empty boulevard tonight',
  'Every window holding on to borrowed light',
  'I keep your number written on my hand',
  'Tell me something only you would understand',
  'Oh oh the river runs to you',
  'Oh oh the river runs to you',
].join('\n');

const OTHER_LYRICS = [
  'I need you baby you know I want you',
  'All the time I think about the night and you',
  'Dance with me under the summer sky',
  'We will never say goodbye',
].join('\n');

// What Gemini heard in the upload (with two mishearings).
const TRANSCRIPT = [
  'walking down the empty boulevard tonight',
  'every window holding onto borrowed lights',
  'i keep your number written on my hands',
  'tell me something only you would understand',
].join('\n');

const REAL: LrclibRecord = {
  id: 101,
  trackName: 'Borrowed Light',
  artistName: 'Real Artist',
  albumName: 'Real Album',
  duration: 201,
  plainLyrics: REAL_LYRICS,
  syncedLyrics: '[00:12.00] Walking down the empty boulevard tonight\n[00:16.50] Every window holding on to borrowed light',
};

type Routes = Record<string, unknown>;

/** Mock fetch: the first route whose key is contained in the URL answers. Records every URL. */
function mockFetch(routes: Routes, calls: string[] = []): FetchFn {
  return async (url: string) => {
    calls.push(url);
    for (const [key, body] of Object.entries(routes)) {
      if (url.includes(key)) return { ok: true, status: 200, json: async () => body };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

test('overlap: the right lyrics score high in order, a different song scores low', () => {
  const snip = buildVerificationSnippet(TRANSCRIPT);
  assert.ok(inOrderOverlap(snip, REAL_LYRICS) >= 0.85, `real ${inOrderOverlap(snip, REAL_LYRICS)}`);
  assert.ok(inOrderOverlap(snip, OTHER_LYRICS) < 0.3, `other ${inOrderOverlap(snip, OTHER_LYRICS)}`);
  // Same words, scrambled order: not "in order".
  const scrambled = REAL_LYRICS.split(/\s+/).reverse().join(' ');
  assert.ok(inOrderOverlap(snip, scrambled) < 0.5, `scrambled ${inOrderOverlap(snip, scrambled)}`);
});

test('verified match: grounded suggestion confirmed by LRCLIB (duration ±4 s + lyric overlap)', async () => {
  const calls: string[] = [];
  const fetchFn = mockFetch({ 'lrclib.net/api/get?': REAL, 'lrclib.net/api/search': [REAL] }, calls);
  const v = await verifyRealSong({
    fetchFn,
    audioDurationSec: 203.4,
    transcript: TRANSCRIPT,
    suggestions: [{ title: 'Borrowed Light', artist: 'Real Artist', confidence: 0.8, origin: 'grounded-audio' }],
    sourceUrls: ['https://example.com/borrowed-light-lyrics'],
  });
  assert.equal(v.status, 'verified');
  if (v.status !== 'verified') return;
  assert.equal(v.title, 'Borrowed Light');
  assert.equal(v.artist, 'Real Artist');
  assert.equal(v.source, 'LRCLIB');
  assert.equal(v.plainLyrics, REAL_LYRICS);
  assert.ok(v.syncedLyrics?.startsWith('[00:12.00]'));
  assert.ok(v.overlap >= 0.5);
  assert.ok(v.sourceUrls.includes('https://lrclib.net/api/get/101'));
  assert.equal(describeVerification(v), 'Verified: Real Artist – Borrowed Light (LRCLIB)');
  assert.ok(calls.some((u) => u.includes('/api/get?') && u.includes('duration=203')));
});

test('duration mismatch without strong word evidence is rejected', async () => {
  // Only 6 heard words: too little to accept a version whose length does not match.
  const shortSnippet = 'walking down the empty boulevard tonight';
  const fetchFn = mockFetch({ 'lrclib.net/api/search': [{ ...REAL, duration: 240 }] });
  const v = await verifyRealSong({
    fetchFn,
    audioDurationSec: 201,
    transcript: shortSnippet,
    suggestions: [{ title: 'Borrowed Light', artist: 'Real Artist', confidence: 0.9, origin: 'grounded-audio' }],
    useLyricsOvh: false,
  });
  assert.equal(v.status, 'not_identified');
  if (v.status === 'not_identified') assert.equal(v.rejected[0].reason, 'duration_mismatch');
  assert.equal(describeVerification(v), 'Not identified – transcribed from audio');

  const check = checkLrclibCandidate({ ...REAL, duration: 205.5 }, { audioDurationSec: 201, snippet: shortSnippet });
  assert.equal(check.ok, false);
  assert.equal(check.reason, 'duration_mismatch');
  assert.equal(checkLrclibCandidate({ ...REAL, duration: 204.9 }, { audioDurationSec: 201, snippet: TRANSCRIPT }).ok, true);

  // Strong words but the audio is far longer than any slowed edit of the song: rejected.
  const tooLong = checkLrclibCandidate({ ...REAL, duration: 120 }, { audioDurationSec: 201, snippet: TRANSCRIPT });
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.reason, 'duration_mismatch');

  // Strong words, wrong song: still rejected (the words decide, not the length).
  const other = checkLrclibCandidate({ ...REAL, plainLyrics: OTHER_LYRICS, syncedLyrics: null, duration: 160 }, { audioDurationSec: 201 * 0.8, snippet: TRANSCRIPT });
  assert.equal(other.ok, false);
});

test('sped-up, slowed and clipped edits keep the real song when the words clearly match', async () => {
  // A 1.25x sped-up / nightcore edit of the 201 s song (161 s), and a 40 s clip of it.
  for (const audioDurationSec of [201 / 1.25, 40, 201 / 0.8]) {
    const check = checkLrclibCandidate(REAL, { audioDurationSec, snippet: TRANSCRIPT });
    assert.equal(check.ok, true, `edit of ${audioDurationSec.toFixed(1)} s`);
    assert.equal(check.edit, true);
  }
  const v = await verifyRealSong({
    fetchFn: mockFetch({ 'lrclib.net/api/search': [REAL] }),
    audioDurationSec: 201 / 1.25,
    transcript: TRANSCRIPT,
    suggestions: [{ title: 'Borrowed Light', artist: 'Real Artist', confidence: 0.9, origin: 'grounded-audio' }],
    useLyricsOvh: false,
  });
  assert.equal(v.status, 'verified');
  if (v.status !== 'verified') return;
  assert.equal(v.edit, true);
  assert.equal(v.plainLyrics, REAL_LYRICS);
  assert.ok(v.syncedLyrics, 'the synced lyrics come along (the sync step fits them to the edit\'s speed)');

  // A version of the same length is preferred over an edit match.
  const both = await verifyRealSong({
    fetchFn: mockFetch({ 'lrclib.net/api/search': [{ ...REAL, id: 1, duration: 300 }, { ...REAL, id: 2, duration: 201, syncedLyrics: null }] }),
    audioDurationSec: 201,
    transcript: TRANSCRIPT,
    suggestions: [{ title: 'Borrowed Light', artist: 'Real Artist', confidence: 0.9, origin: 'grounded-audio' }],
    useLyricsOvh: false,
  });
  assert.equal(both.status, 'verified');
  if (both.status === 'verified') {
    assert.equal(both.lrclib?.id, 2);
    assert.equal(both.edit, undefined);
  }
});

test('hallucinated title: a made-up song that LRCLIB does not have, or whose lyrics differ, is rejected', async () => {
  // 1) LRCLIB has nothing for the invented title.
  const none = await verifyRealSong({
    fetchFn: mockFetch({}),
    audioDurationSec: 201,
    transcript: TRANSCRIPT,
    suggestions: [{ title: 'Midnight Boulevard Dreams', artist: 'The Invented Band', confidence: 0.95, origin: 'grounded-audio' }],
    useLyricsOvh: false,
  });
  assert.equal(none.status, 'not_identified');
  if (none.status === 'not_identified') assert.equal(none.rejected[0].reason, 'not_found');

  // 2) A real track with the same length exists under that name, but its words are not what was sung.
  const wrong = await verifyRealSong({
    fetchFn: mockFetch({ 'lrclib.net/api/search': [{ ...REAL, id: 7, trackName: 'Summer Sky', plainLyrics: OTHER_LYRICS, syncedLyrics: null }] }),
    audioDurationSec: 201,
    transcript: TRANSCRIPT,
    suggestions: [{ title: 'Summer Sky', artist: 'Someone', confidence: 0.9, origin: 'grounded-audio' }],
    useLyricsOvh: false,
  });
  assert.equal(wrong.status, 'not_identified');
  if (wrong.status === 'not_identified') assert.equal(wrong.rejected[0].reason, 'lyrics_mismatch');
});

test('fallback path: first suggestion fails, grounded lyric search finds the real song', async () => {
  const fetchFn = mockFetch({ 'Borrowed+Light': [REAL], 'Borrowed%20Light': [REAL] });
  let webCalls = 0;
  const v = await verifyRealSong({
    fetchFn,
    audioDurationSec: 199,
    transcript: TRANSCRIPT,
    suggestions: [{ title: 'Fake Song', artist: 'Nobody', confidence: 0.7, origin: 'grounded-audio' }],
    identifyFromLyrics: async (snippet) => {
      webCalls++;
      assert.ok(snippet.includes('boulevard'));
      return {
        candidates: [{ title: 'Borrowed Light', artist: 'Real Artist', confidence: 0.8, origin: 'grounded-lyrics' }],
        sourceUrls: ['https://lyrics.example/borrowed-light'],
      };
    },
  });
  assert.equal(webCalls, 1);
  assert.equal(v.status, 'verified');
  if (v.status === 'verified') {
    assert.equal(v.origin, 'grounded-lyrics');
    assert.ok(v.sourceUrls.includes('https://lyrics.example/borrowed-light'));
  }
});

test('fallback path: nothing verifies -> not identified, no title or lyrics returned', async () => {
  const v = await verifyRealSong({
    fetchFn: mockFetch({ 'api.lyrics.ovh': { lyrics: OTHER_LYRICS } }),
    audioDurationSec: 201,
    transcript: TRANSCRIPT,
    suggestions: [{ title: 'Guess', artist: 'Guesser', confidence: 0.6, origin: 'grounded-audio' }],
    identifyFromLyrics: async () => ({ candidates: [], sourceUrls: [] }),
  });
  assert.equal(v.status, 'not_identified');
  assert.equal('title' in v, false);
  assert.equal('plainLyrics' in v, false);
});

test('lyrics.ovh fallback counts only when its text passes the overlap check', async () => {
  const v = await verifyRealSong({
    fetchFn: mockFetch({ 'api.lyrics.ovh/v1/Real%20Artist/Borrowed%20Light': { lyrics: REAL_LYRICS } }),
    audioDurationSec: 201,
    transcript: TRANSCRIPT,
    suggestions: [{ title: 'Borrowed Light', artist: 'Real Artist', confidence: 0.6, origin: 'grounded-audio' }],
  });
  assert.equal(v.status, 'verified');
  if (v.status === 'verified') {
    assert.equal(v.source, 'lyrics.ovh');
    assert.equal(v.syncedLyrics, null);
  }
});

test('no usable transcript (instrumental / failed) never verifies', async () => {
  const v = await verifyRealSong({
    fetchFn: mockFetch({ 'lrclib.net/api/search': [REAL] }),
    audioDurationSec: 201,
    transcript: 'oh oh',
    suggestions: [{ title: 'Borrowed Light', artist: 'Real Artist', confidence: 1, origin: 'user' }],
    useLyricsOvh: false,
  });
  assert.equal(v.status, 'not_identified');
});

test('grounded reply parsing: candidates, heard lines and cited web sources', () => {
  const parsed = parseGroundedIdentify(
    '```json\n{"candidates":[{"title":"Borrowed Light","artist":"Real Artist","confidence":0.8},{"title":"Unknown","artist":"","confidence":0.1}],"heardLyrics":"walking down"}\n```',
    'grounded-audio'
  );
  assert.equal(parsed.candidates.length, 2);
  assert.equal(parsed.heardLyrics, 'walking down');
  const ordered = orderCandidates([
    { title: 'File Guess', artist: '', confidence: 0, origin: 'filename' },
    ...parsed.candidates,
    { title: 'Typed', artist: 'Me', confidence: 1, origin: 'user' },
  ]);
  assert.deepEqual(ordered.map((c) => c.title), ['Typed', 'Borrowed Light', 'File Guess']);
  assert.deepEqual(
    groundingSourceUrls({ groundingChunks: [{ web: { uri: 'https://a.example/x' } }, { web: { uri: 'https://a.example/x' } }, { web: {} }] }),
    ['https://a.example/x']
  );
});

test('word corrections apply only when a cited web source backs them and they are small fixes', () => {
  const corrections = parseCorrections(
    JSON.stringify({
      corrections: [
        { heard: 'every window holding onto borrowed lights', corrected: 'Every window holding on to borrowed light' },
        { heard: 'i keep your number written on my hands', corrected: 'I keep your number written on my hand' },
        { heard: 'walking down the empty boulevard tonight', corrected: 'a completely different invented line here' },
      ],
    })
  );
  const meta = {
    groundingSupports: [
      { segment: { text: '"corrected": "Every window holding on to borrowed light"' }, groundingChunkIndices: [0] },
      // Not tied to any found page: must not be applied.
      { segment: { text: '"corrected": "I keep your number written on my hand"' }, groundingChunkIndices: [] },
      { segment: { text: 'a completely different invented line here' }, groundingChunkIndices: [1] },
    ],
  };
  const out = applyGroundedCorrections(TRANSCRIPT, corrections, meta);
  assert.equal(out.applied, 1);
  assert.equal(out.rejected, 2);
  const lines = out.text.split('\n');
  assert.equal(lines[1], 'Every window holding on to borrowed light');
  assert.equal(lines[2], 'i keep your number written on my hands');
  assert.equal(lines[0], 'walking down the empty boulevard tonight');
});

test('verified words replace misheard ones without changing any word time', () => {
  const aligned = [
    {
      text: 'every window holding onto borrowed lights',
      start: 16.5,
      end: 19.9,
      words: ['every', 'window', 'holding', 'onto', 'borrowed', 'lights'].map((t, i) => ({ text: t, start: 16.5 + i * 0.5, end: 16.9 + i * 0.5 })),
    },
    { text: 'some ad lib nobody wrote', start: 21, end: 22, words: [] },
  ];
  const { lines, replaced } = snapLinesToVerifiedLyrics(aligned, REAL_LYRICS);
  // Line 1 has 6 words but the verified line has 7 ("on to"): left alone so timing stays exact.
  assert.equal(replaced, 0);
  assert.equal(lines[0].text, aligned[0].text);

  const aligned2 = [
    {
      text: 'i keep your number written on my hands',
      start: 20,
      end: 23,
      words: 'i keep your number written on my hands'.split(' ').map((t, i) => ({ text: t, start: 20 + i * 0.3, end: 20.2 + i * 0.3 })),
    },
  ];
  const out2 = snapLinesToVerifiedLyrics(aligned2, REAL_LYRICS);
  assert.equal(out2.replaced, 1);
  assert.equal(out2.lines[0].text, 'I keep your number written on my hand');
  assert.deepEqual(out2.lines[0].words.map((w) => w.start), aligned2[0].words.map((w) => w.start));
  assert.deepEqual(out2.lines[0].words.map((w) => w.end), aligned2[0].words.map((w) => w.end));
  assert.equal(out2.lines[0].words[7].text, 'hand');
});
