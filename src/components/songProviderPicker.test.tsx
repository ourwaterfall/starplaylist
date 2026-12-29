import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SongProviderPicker } from './SongProviderPicker';
import { SongAgentPanel } from './SongAgentPanel';
import { DEFAULT_SONG_PROVIDER_PREFS, normalizeProviderPrefs } from '../utils/songProviders';

test('picker: Auto + every provider, Auto checkboxes, and models without a key are greyed "needs key"', () => {
  const html = renderToStaticMarkup(<SongProviderPicker prefs={DEFAULT_SONG_PROVIDER_PREFS} onChange={() => undefined} keys={{ groq: false, replicate: true }} />);
  for (const label of ['Auto (recommended)', 'Shazam', 'Genius', 'LRCLIB', 'Gemini web search', 'Auto uses']) assert.ok(html.includes(label), label);
  assert.match(html, /<option value="groq-whisper" disabled="">Groq Whisper large-v3 — needs key<\/option>/);
  assert.match(html, /<option value="whisperx">WhisperX/);
  // Auto (free providers first) is the default since the free AI providers (Dec 2026); Gemini is still offered
  assert.match(html, /<option value="auto" selected="">Auto: free providers first \(recommended\)/);
  assert.match(html, /<option value="cloudflare-whisper" disabled="">Cloudflare Whisper large-v3 turbo \(free daily\) — needs key<\/option>/);
  assert.match(html, /<option value="gemini">Gemini/);
});

test('picker: a specific choice for both hides the Auto checkboxes', () => {
  const html = renderToStaticMarkup(<SongProviderPicker prefs={normalizeProviderPrefs({ identify: 'shazam', lyrics: 'lrclib' })} onChange={() => undefined} />);
  assert.ok(!html.includes('Auto uses'));
  assert.match(html, /<option value="shazam" selected="">Shazam<\/option>/);
});

test('panel shows who found the song, where the lyrics came from, and the cover art', () => {
  const html = renderToStaticMarkup(
    <SongAgentPanel
      match={{
        title: 'City Lights',
        artist: 'The Runners',
        source: 'shazam',
        confirmed: true,
        lyricScore: 0.9,
        hasSynced: true,
        confidence: 'verified',
        candidates: [],
        foundBy: 'shazam',
        lyricsProvider: 'lrclib',
        lyricsSynced: true,
        coverArt: 'https://img.example/c.jpg',
        providerCandidates: [{ provider: 'genius', title: 'City Lights', artist: 'The Runners', confidence: 0.7 }],
        updatedAt: 1,
      }}
      busy={false}
      stage=""
      hasMedia
      projectTitle="City Lights"
      projectArtist="The Runners"
      onRun={() => undefined}
      providerPrefs={DEFAULT_SONG_PROVIDER_PREFS}
      onProviderPrefsChange={() => undefined}
    />
  );
  assert.ok(html.includes('Found by Shazam'));
  assert.ok(html.includes('Lyrics from LRCLIB (synced)'));
  assert.ok(html.includes('https://img.example/c.jpg'));
  assert.ok(html.includes('Providers: Auto'));
});
