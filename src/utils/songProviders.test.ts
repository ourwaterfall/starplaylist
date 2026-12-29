import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  acceptShazamMatch,
  crossVerify,
  DEFAULT_SONG_PROVIDER_PREFS,
  effectiveTranscriptionModel,
  extractGeniusLyrics,
  identifyOrder,
  isGeniusBlocked,
  lrclibText,
  lyricsOrder,
  normalizeProviderPrefs,
  parseGeniusSearch,
  parseLrc,
  parseShazamResponse,
  pickLyricsVersion,
  rankLrclib,
  sameSong,
  shazamRequestBody,
  shazamTagUrl,
  stripSectionHeaders,
} from './songProviders.ts';

const fx = (f: string) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__', f), 'utf8');

test('prefs: defaults, cleaning, and Auto orders (identify: Shazam first; lyrics: LRCLIB first)', () => {
  assert.deepEqual(normalizeProviderPrefs(null), DEFAULT_SONG_PROVIDER_PREFS);
  const p = normalizeProviderPrefs({ identify: 'nope', lyrics: 'genius', enabled: { shazam: false, x: true }, transcription: 'groq-whisper' });
  assert.equal(p.identify, 'auto');
  assert.equal(p.lyrics, 'genius');
  assert.equal(p.enabled.shazam, false);
  assert.equal(p.transcription, 'groq-whisper');
  assert.deepEqual(identifyOrder(DEFAULT_SONG_PROVIDER_PREFS), ['shazam', 'genius', 'lrclib', 'gemini']);
  assert.deepEqual(lyricsOrder(DEFAULT_SONG_PROVIDER_PREFS), ['lrclib', 'genius', 'shazam', 'gemini']);
  assert.deepEqual(identifyOrder(p), ['genius', 'lrclib', 'gemini']);
  assert.deepEqual(lyricsOrder(p), ['genius']);
  // all switched off → defaults back on (Auto must be able to find something)
  assert.ok(normalizeProviderPrefs({ enabled: { shazam: false, genius: false, lrclib: false, gemini: false } }).enabled.shazam);
});

test('transcription model falls back to the free Auto chain when its key is missing', () => {
  const p = { ...DEFAULT_SONG_PROVIDER_PREFS, transcription: 'whisperx' as const };
  assert.equal(effectiveTranscriptionModel(p, {}), 'auto');
  assert.equal(effectiveTranscriptionModel(p, { replicate: true }), 'whisperx');
  assert.equal(effectiveTranscriptionModel({ ...p, transcription: 'gemini-transcribe-1' }, {}), 'gemini-transcribe-1');
});

test('Shazam: request matches ShazamIO, reply parses title/artist/album/cover/key/lyrics', () => {
  const url = shazamTagUrl('a-b', 'c-d');
  assert.match(url, /^https:\/\/amp\.shazam\.com\/discovery\/v5\/en-US\/US\/iphone\/-\/tag\/A-B\/C-D\?sync=true&webv3=true&sampling=true/);
  const body = shazamRequestBody('data:audio/vnd.shazam.sig;base64,AAAA', 12000, 5);
  assert.deepEqual(body, { timezone: 'America/New_York', signature: { uri: 'data:audio/vnd.shazam.sig;base64,AAAA', samplems: 12000 }, timestamp: 5, context: {}, geolocation: {} });
  const r = parseShazamResponse(JSON.parse(fx('shazam-tag-response.json')));
  assert.equal(r.match?.title, 'Monkeys Spinning Monkeys');
  assert.equal(r.match?.artist, 'Kevin MacLeod');
  assert.equal(r.match?.album, 'Monkeys Spinning Monkeys - Single');
  assert.equal(r.match?.shazamKey, '218585963');
  assert.match(r.match?.coverArt || '', /mzstatic/);
  assert.equal(r.lyrics, 'Line one of the song\nLine two of the song');
  assert.equal(parseShazamResponse({ matches: [], track: null }).match, null);
});

test('Shazam skew check: rejects a wrong song, measures a sped-up edit', () => {
  const m = { provider: 'shazam' as const, title: 'X', artist: 'Y', confidence: 0.95 };
  // live values seen from the sandbox: exact match / wrong song on a 1.25× edit / right song one guess off
  assert.deepEqual(acceptShazamMatch({ match: m, timeSkew: -0.00005, frequencySkew: 0 }), { speed: 1 });
  assert.equal(acceptShazamMatch({ match: m, timeSkew: 0.01311, frequencySkew: -0.0069 }), null);
  const off = acceptShazamMatch({ match: m, timeSkew: 0.04142, frequencySkew: 0.04139 }, 1.2);
  assert.ok(off && Math.abs(off.speed - 1.25) < 0.005, JSON.stringify(off));
  assert.equal(acceptShazamMatch({ match: null }), null);
});

test('Genius: lyrics come from every data-lyrics-container, without the header / footer / scripts', () => {
  const text = extractGeniusLyrics(fx('genius-song-page.html'));
  const lines = text.split('\n');
  assert.equal(lines[0], '[Verse 1]');
  assert.ok(lines.includes('Twinkle, twinkle, little star'));
  assert.ok(lines.includes('How I wonder what you "are"'));
  assert.ok(lines.includes("Twinkle, twinkle, all the night's"));
  assert.ok(!/Contributors|Translations|Read More|Español|not this|How to Format/.test(text), text);
  const sung = stripSectionHeaders(text);
  assert.ok(!sung.includes('[Chorus]') && !sung.includes('[Verse 2]'));
  assert.ok(sung.startsWith('Twinkle, twinkle, little star'));
  assert.equal(extractGeniusLyrics('<html><body>nothing</body></html>'), '');
  assert.ok(isGeniusBlocked(403, ''));
  assert.ok(isGeniusBlocked(200, '<title>Just a moment...</title>'));
  assert.ok(!isGeniusBlocked(200, fx('genius-song-page.html')));
});

test('Genius search: official API hits and genius.com multi search (lyric matches first)', () => {
  const api = parseGeniusSearch({ response: { hits: [{ type: 'song', result: { id: 1, title: 'Song A', artist_names: 'Artist A', url: 'https://genius.com/a', song_art_image_url: 'https://img/a.jpg' } }] } });
  assert.deepEqual(api[0], { id: 1, title: 'Song A', artist: 'Artist A', url: 'https://genius.com/a', coverArt: 'https://img/a.jpg' });
  const multi = parseGeniusSearch({
    response: {
      sections: [
        { type: 'top_hit', hits: [{ type: 'artist', result: { id: 9, url: 'https://genius.com/artists/x' } }] },
        { type: 'song', hits: [{ type: 'song', result: { id: 2, title: 'B', primary_artist: { name: 'PB' }, url: 'https://genius.com/b' } }] },
        { type: 'lyric', hits: [{ type: 'song', result: { id: 3, title: 'C', artist_names: 'PC', url: 'https://genius.com/c' } }] },
      ],
    },
  });
  assert.deepEqual(multi.map((h) => h.id), [3, 2]);
  assert.equal(multi[1].artist, 'PB');
});

test('LRCLIB: LRC parsing, synced-first text, ranking by name + duration', () => {
  const lrc = '[ar:Someone]\n[00:12.50] First line\n[00:15.00][01:15.00] Chorus line\n[00:20.123]\n';
  const lines = parseLrc(lrc);
  assert.deepEqual(lines.map((l) => [l.time, l.text]), [
    [12.5, 'First line'],
    [15, 'Chorus line'],
    [20.123, ''],
    [75, 'Chorus line'],
  ]);
  assert.deepEqual(lrclibText({ syncedLyrics: lrc, plainLyrics: 'x' }), { text: 'First line\nChorus line\nChorus line', synced: true });
  assert.deepEqual(lrclibText({ plainLyrics: ' plain ' }), { text: 'plain', synced: false });
  const ranked = rankLrclib(
    [
      { id: 1, trackName: 'Blinding Lights', artistName: 'The Weeknd', duration: 260, plainLyrics: 'x' },
      { id: 2, trackName: 'Blinding Lights', artistName: 'The Weeknd', duration: 200, syncedLyrics: '[00:01.00] x' },
      { id: 3, trackName: 'Other Song', artistName: 'Nobody', duration: 200 },
      { id: 4, trackName: 'Blinding Lights', artistName: 'The Weeknd', duration: 200, instrumental: true },
    ],
    { title: 'Blinding Lights', artist: 'The Weeknd', durationSec: 201 }
  );
  assert.deepEqual(ranked.map((t) => t.id), [2, 1]);
});

test('agreement: same song across providers despite feat./brackets; two providers = verified', () => {
  assert.ok(sameSong({ title: 'Blinding Lights (Sped Up)', artist: 'The Weeknd' }, { title: 'Blinding Lights', artist: 'The Weeknd feat. Someone' }));
  assert.ok(!sameSong({ title: 'Blinding Lights', artist: 'The Weeknd' }, { title: 'Save Your Tears', artist: 'The Weeknd' }));
  const v = crossVerify([
    { provider: 'shazam', title: 'Blinding Lights', artist: 'The Weeknd', confidence: 0.95 },
    { provider: 'genius', title: 'Blinding Lights', artist: 'The Weeknd', confidence: 0.7 },
    { provider: 'gemini', title: 'Other', artist: 'X', confidence: 0.5 },
  ]);
  assert.equal(v?.confidence, 'verified');
  assert.equal(v?.foundBy, 'shazam');
  assert.deepEqual(v?.providers, ['shazam', 'genius']);
  assert.equal(crossVerify([{ provider: 'shazam', title: 'A', artist: 'B', confidence: 0.95 }])?.confidence, 'likely');
  assert.equal(crossVerify([{ provider: 'genius', title: 'A', artist: 'B', confidence: 0.7 }], true)?.confidence, 'verified');
  assert.equal(crossVerify([]), null);
});

test('lyrics version pick follows the order and skips lyrics that do not match what is sung', () => {
  const v = (provider: 'lrclib' | 'genius' | 'shazam', match: number | null, synced = false) => ({ provider, title: 't', artist: 'a', text: 'la la', synced, match });
  assert.equal(pickLyricsVersion([v('genius', 0.9), v('lrclib', 0.8, true)], ['lrclib', 'genius'])?.provider, 'lrclib');
  assert.equal(pickLyricsVersion([v('genius', 0.9), v('lrclib', 0.2, true)], ['lrclib', 'genius'])?.provider, 'genius');
  assert.equal(pickLyricsVersion([v('shazam', null)], ['lrclib', 'shazam'])?.provider, 'shazam');
  assert.equal(pickLyricsVersion([v('genius', 0.1)], ['genius']), null);
});

test('free providers (Dec 2026): Auto is the default; an old plain "gemini" save becomes Auto, a pinned one stays', () => {
  assert.equal(DEFAULT_SONG_PROVIDER_PREFS.transcription, 'auto');
  assert.equal(normalizeProviderPrefs({ transcription: 'gemini' }).transcription, 'auto');
  const pinned = normalizeProviderPrefs({ transcription: 'gemini', transcriptionPinned: true });
  assert.equal(pinned.transcription, 'gemini');
  assert.equal(pinned.transcriptionPinned, true);
  assert.equal(normalizeProviderPrefs({ transcription: 'cloudflare-whisper' }).transcription, 'cloudflare-whisper');
  assert.equal(effectiveTranscriptionModel({ ...DEFAULT_SONG_PROVIDER_PREFS, transcription: 'cloudflare-whisper' }, {}), 'auto');
  assert.equal(effectiveTranscriptionModel({ ...DEFAULT_SONG_PROVIDER_PREFS, transcription: 'cloudflare-whisper' }, { cloudflare: true }), 'cloudflare-whisper');
});
