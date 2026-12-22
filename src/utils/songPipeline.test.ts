import test from 'node:test';
import assert from 'node:assert/strict';
import { runStageOne, lyricsMatchScore } from './songPipeline.ts';
import { DEFAULT_SONG_PROVIDER_PREFS, normalizeProviderPrefs, type LyricsVersion, type ProviderCandidate } from './songProviders.ts';
import type { IdentifyOutcome, SongIdentity } from './songIdentify.ts';

const SUNG = 'I keep on running through the city lights\nNever stopping till the morning bright\nHold me close and never let me go tonight';
const OFFICIAL = SUNG + '\nOne more line that was not in the clip';

function identity(p: Partial<SongIdentity> = {}): SongIdentity {
  return { title: 'City Lights', artist: 'The Runners', confidence: 'low', score: 0.3, method: 'audio-guess', matchedLines: [], heardLineCount: 3, sources: [], note: '', ...p };
}
function outcome(p: Partial<IdentifyOutcome> = {}): IdentifyOutcome {
  return { identity: identity(), transcript: SUNG, correctedTranscript: SUNG, official: null, lrclibVerified: null, attempts: 1, ...p };
}
const shazamHit: ProviderCandidate = { provider: 'shazam', title: 'City Lights', artist: 'The Runners', confidence: 0.95, coverArt: 'https://img/c.jpg', speed: 1 };

test('order: Shazam → agent (Gemini/LRCLIB/web) → Genius → lyrics LRCLIB first; two providers agree = verified', async () => {
  const trace: string[] = [];
  const r = await runStageOne(DEFAULT_SONG_PROVIDER_PREFS, {
    shazam: async () => (trace.push('shazam'), { match: shazamHit, lyrics: 'shazam words', tried: 1 }),
    agent: async (hint) => {
      trace.push(`agent(hint=${hint?.title})`);
      return outcome();
    },
    genius: async () => (trace.push('genius'), [{ provider: 'genius', title: 'City Lights', artist: 'The Runners', confidence: 0.7, url: 'https://genius.com/x' }]),
    lyrics: async (p) => {
      trace.push(`lyrics:${p}`);
      return p === 'lrclib' ? [{ provider: 'lrclib', title: 'City Lights', artist: 'The Runners', text: OFFICIAL, synced: true, lrclibId: 7, match: null } as LyricsVersion] : [];
    },
  });
  assert.deepEqual(trace, ['shazam', 'agent(hint=City Lights)', 'genius', 'lyrics:lrclib']);
  assert.deepEqual(r.trace, ['shazam', 'agent', 'genius', 'lyrics:lrclib']);
  assert.equal(r.identity.confidence, 'verified');
  assert.equal(r.identity.method, 'providers');
  assert.equal(r.foundBy, 'shazam');
  assert.equal(r.lyrics?.provider, 'lrclib');
  assert.equal(r.lyrics?.synced, true);
  assert.ok((r.lyrics?.match ?? 0) > 0.9);
});

test('lyrics that do not match the sung words are skipped for the next provider in order', async () => {
  const r = await runStageOne(DEFAULT_SONG_PROVIDER_PREFS, {
    shazam: async () => ({ match: shazamHit, lyrics: null, tried: 1 }),
    agent: async () => outcome(),
    lyrics: async (p) =>
      p === 'lrclib'
        ? [{ provider: 'lrclib', title: 'x', artist: 'y', text: 'completely different words about the ocean and the sea and boats', synced: true, match: null }]
        : p === 'genius'
          ? [{ provider: 'genius', title: 'City Lights', artist: 'The Runners', text: OFFICIAL, synced: false, match: null, url: 'https://genius.com/x' }]
          : [],
  });
  assert.deepEqual(r.lyricsTried, ['lrclib', 'genius']);
  assert.equal(r.lyrics?.provider, 'genius');
  // Shazam + lyrics matching the sung lines = verified
  assert.equal(r.identity.confidence, 'verified');
});

test('a specific choice is used alone: identify=Genius (Shazam only for its lyrics); lyrics=Shazam only', async () => {
  const calls: string[] = [];
  const prefs = normalizeProviderPrefs({ identify: 'genius', lyrics: 'shazam' });
  const r = await runStageOne(prefs, {
    shazam: async () => (calls.push('shazam'), { match: shazamHit, lyrics: OFFICIAL, tried: 1 }),
    agent: async () => (calls.push('agent'), outcome()),
    genius: async () => (calls.push('genius'), [{ provider: 'genius', title: 'City Lights', artist: 'The Runners', confidence: 0.7 }]),
    lyrics: async (p, song) => (calls.push(`lyrics:${p}`), song.shazamLyrics ? [{ provider: p, title: song.title, artist: song.artist, text: song.shazamLyrics, synced: false, match: null }] : []),
  });
  assert.deepEqual(calls, ['shazam', 'agent', 'genius', 'lyrics:shazam']);
  assert.equal(r.identity.title, 'City Lights');
  assert.deepEqual(r.candidates.map((c) => c.provider), ['genius']);
  assert.equal(r.lyrics?.provider, 'shazam');
  // Genius named it and Shazam's lyrics match the sung lines → verified
  assert.equal(r.identity.confidence, 'verified');
});

test('nothing found by the providers: the agent answer stands (never blank)', async () => {
  const r = await runStageOne(DEFAULT_SONG_PROVIDER_PREFS, {
    shazam: async () => ({ match: null, lyrics: null, tried: 3, error: 'no match' }),
    agent: async () => outcome({ identity: identity({ title: 'running through the city lights', confidence: 'low', method: 'heard-hook' }) }),
    genius: async () => [],
    lyrics: async () => [],
  });
  assert.equal(r.identity.method, 'heard-hook');
  assert.equal(r.lyrics, null);
  assert.deepEqual(r.shazam, { tried: 3, matched: false, speed: undefined, error: 'no match' });
});

test('lyricsMatchScore: null when too little was heard', () => {
  assert.equal(lyricsMatchScore('la la', OFFICIAL), null);
  assert.ok((lyricsMatchScore(SUNG, OFFICIAL) ?? 0) > 0.9);
});
