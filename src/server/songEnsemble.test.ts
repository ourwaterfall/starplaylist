import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  runServerEngines,
  bestLyricsForSong,
  parseFileNameSong,
  isAllowedPreviewHost,
  type EnsembleRunContext,
} from './songEnsemble.ts';
import { clearProviderCache, type FetchLike } from './songProviders.ts';
import { voteSongEnsemble } from '../utils/songEnsemble.ts';

const MAC_LRC = '[00:10.00] Dale a tu cuerpo macarena\n[00:13.00] que tu cuerpo es pa darle alegria y cosa buena\n[00:17.00] Dale a tu cuerpo macarena\n[00:20.00] hey macarena';
const MAC_PLAIN = 'Dale a tu cuerpo macarena\nque tu cuerpo es pa darle alegria y cosa buena\nDale a tu cuerpo macarena\nhey macarena';
const HEARD = 'dale a tu cuerpo macarena que tu cuerpo es pa darle alegria y cosa buena';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Fake network: every free engine answers with Macarena, anything unknown is a 404. */
const mockFetch: FetchLike = async (input) => {
  const url = String(typeof input === 'string' ? input : (input as Request).url || input);
  if (url.startsWith('https://lrclib.net/api/search')) {
    return json([{ id: 4242, trackName: 'Macarena', artistName: 'Los del Río', duration: 230, syncedLyrics: MAC_LRC, plainLyrics: MAC_PLAIN }]);
  }
  if (url.startsWith('https://lrclib.net/api/get')) return json({}, 404);
  if (url.startsWith('https://music.163.com/api/cloudsearch')) {
    return json({ result: { songs: [{ id: 100, name: 'Macarena', ar: [{ name: 'Los del Río' }], al: { name: 'Macarena', picUrl: '' }, dt: 230000 }] } });
  }
  if (url.startsWith('https://music.163.com/api/song/lyric')) return json({ lrc: { lyric: MAC_LRC } });
  if (url.startsWith('https://genius.com/api/search/multi')) {
    return json({
      response: {
        sections: [
          { type: 'song', hits: [{ type: 'song', result: { id: 5, title: 'Macarena', artist_names: 'Los del Río', url: 'https://genius.com/Los-del-rio-macarena-lyrics', primary_artist: { name: 'Los del Río' } } }] },
        ],
      },
    });
  }
  if (url.startsWith('https://api.lyrics.ovh/v1/')) return json({ lyrics: MAC_PLAIN });
  if (url.startsWith('https://itunes.apple.com/search')) {
    return json({
      results: [
        { trackId: 9, trackName: 'Macarena (Original Version)', artistName: 'Los del Río', collectionName: 'A', trackTimeMillis: 230000, artworkUrl100: 'https://is1.mzstatic.com/a.jpg', previewUrl: 'https://audio-ssl.itunes.apple.com/preview.m4a' },
      ],
    });
  }
  if (url.startsWith('https://api.deezer.com/search')) {
    return json({ data: [{ id: 7, title: 'Macarena', artist: { name: 'Los del Río' }, album: { title: 'A', cover_medium: 'https://cdn.deezer.com/a.jpg' }, duration: 230, preview: 'https://cdns-preview-1.dzcdn.net/p.mp3' }] });
  }
  if (url.startsWith('https://musicbrainz.org/ws/2/recording')) {
    return json({ recordings: [{ id: 'mb-1', title: 'Macarena', 'artist-credit': [{ name: 'Los del Río' }], length: 230000 }] });
  }
  return json({ error: 'not found' }, 404);
};

beforeEach(() => clearProviderCache());

test('all server engines vote, agree and verify Macarena (no keys)', async () => {
  const ctx: EnsembleRunContext = { title: 'Macarena', artist: 'Los del Río', heard: HEARD, durationSec: 230, fileName: 'Los del Rio - Macarena (Official Audio).mp3' };
  const { votes, statuses } = await runServerEngines(ctx, { fetchFn: mockFetch });
  const ids = votes.map((v) => v.engine).sort();
  assert.deepEqual(ids, ['deezer', 'filename', 'genius', 'itunes', 'lrclib', 'lyricsovh', 'musicbrainz', 'netease']);
  for (const s of statuses) {
    if (s.engine === 'gemini') {
      assert.equal(s.ok, false);
      assert.match(s.detail, /Gemini listen is off/);
    } else assert.equal(s.ok, true, `${s.engine}: ${s.detail}`);
  }
  const lrclib = votes.find((v) => v.engine === 'lrclib')!;
  assert.ok((lrclib.lyricMatch ?? 0) > 0.8, `lyric match ${lrclib.lyricMatch}`);
  assert.equal(lrclib.lrclibId, 4242);
  const itunes = votes.find((v) => v.engine === 'itunes')!;
  assert.equal(itunes.previewUrl, 'https://audio-ssl.itunes.apple.com/preview.m4a');
  assert.equal(votes.find((v) => v.engine === 'deezer')!.previewUrl, 'https://cdns-preview-1.dzcdn.net/p.mp3');
  assert.equal(votes.find((v) => v.engine === 'filename')!.artist, 'Los del Rio');

  const verdict = voteSongEnsemble(votes)!;
  assert.equal(verdict.title, 'Macarena');
  assert.equal(verdict.artist, 'Los del Río');
  assert.equal(verdict.confidence, 'verified');
  assert.ok(verdict.score <= 0.99 && verdict.score >= 0.85);
  assert.ok(verdict.engines.includes('lrclib') && verdict.engines.includes('itunes') && verdict.engines.includes('deezer'));
  assert.ok(verdict.families.includes('lyrics') && verdict.families.includes('metadata'));
});

test('heard lyric words alone (no name) let the lyric engines find the song; wrong words are rejected', async () => {
  const ok = await runServerEngines({ heard: HEARD }, { fetchFn: mockFetch });
  const lr = ok.votes.find((v) => v.engine === 'lrclib')!;
  assert.equal(lr.title, 'Macarena');
  assert.equal(lr.via, 'lyrics-search');
  assert.ok(lr.confidence > 0.7);
  assert.ok(ok.votes.some((v) => v.engine === 'netease' && v.via === 'lyrics-search'));

  clearProviderCache();
  // the fake catalogue only knows Macarena, so unrelated heard words must not produce votes
  const bad = await runServerEngines({ heard: 'puttin my defenses up cause i wanna fall in love' }, { fetchFn: mockFetch });
  assert.equal(bad.votes.some((v) => v.engine === 'lrclib'), false, 'LRCLIB must reject a lyric search that does not match');
  assert.equal(bad.votes.some((v) => v.engine === 'netease'), false, 'NetEase must reject a lyric search that does not match');
  for (const id of ['lrclib', 'netease', 'lyricsovh', 'itunes', 'deezer', 'musicbrainz']) {
    assert.equal(bad.votes.some((v) => v.engine === id), false, `${id} must not vote for a song it cannot confirm`);
  }
  const lrStatus = bad.statuses.find((s) => s.engine === 'lrclib')!;
  assert.equal(lrStatus.ok, false);
  assert.match(lrStatus.detail, /did not match/);
});

test('a file name alone gives only the low-confidence hint; nothing else is invented', async () => {
  const { votes } = await runServerEngines({ fileName: 'Los del Rio - Macarena.mp3' }, { fetchFn: mockFetch });
  assert.deepEqual(votes.map((v) => v.engine), ['filename']);
  const verdict = voteSongEnsemble(votes)!;
  assert.equal(verdict.confidence, 'low');
  assert.ok(verdict.score <= 0.4);
  const empty = await runServerEngines({}, { fetchFn: mockFetch });
  assert.equal(empty.votes.length, 0);
  assert.equal(voteSongEnsemble(empty.votes), null);
});

test('bestLyricsForSong: LRCLIB synced lyrics win and are checked against the heard words', async () => {
  const best = await bestLyricsForSong(mockFetch, { title: 'Macarena', artist: 'Los del Río', heard: HEARD, durationSec: 230 });
  assert.ok(best);
  assert.equal(best!.provider, 'lrclib');
  assert.equal(best!.synced.length, 4);
  assert.equal(best!.synced[0].time, 10);
  assert.ok((best!.lyricMatch ?? 0) > 0.8);
  assert.ok(best!.syncedLyrics?.includes('[00:10.00]'));
  assert.equal(best!.lrclibId, 4242);
});

test('bestLyricsForSong: falls back to NetEase when LRCLIB has nothing, and returns null for an unknown song', async () => {
  const noLrclib: FetchLike = async (input) => {
    const url = String(typeof input === 'string' ? input : (input as Request).url || input);
    if (url.startsWith('https://lrclib.net')) return json([], 404);
    if (url.startsWith('https://genius.com')) return json({ error: 'blocked' }, 403);
    return mockFetch(url);
  };
  const best = await bestLyricsForSong(noLrclib, { title: 'Macarena', artist: 'Los del Río', heard: HEARD });
  assert.ok(best);
  assert.equal(best!.provider, 'netease');
  assert.equal(best!.synced.length, 4);
  assert.equal(await bestLyricsForSong(async () => json({}, 404), { title: 'Nothing At All', artist: 'Nobody' }), null);
});

test('parseFileNameSong handles the usual names and rejects junk', () => {
  assert.deepEqual(parseFileNameSong('Los del Río - Macarena (Official Audio).mp3'), { title: 'Macarena', artist: 'Los del Río' });
  assert.deepEqual(parseFileNameSong('Demi Lovato – Heart Attack.m4a'), { title: 'Heart Attack', artist: 'Demi Lovato' });
  assert.deepEqual(parseFileNameSong('Macarena.mp3'), { title: 'Macarena', artist: '' });
  assert.deepEqual(parseFileNameSong('macarena_heart_attack_mashup.mp3'), { title: 'macarena heart attack mashup', artist: '' });
  assert.equal(parseFileNameSong('a629469e-a8b7-d339-b242-9e85f861ca80.mp3'), null);
  assert.equal(parseFileNameSong('12345.mp3'), null);
  assert.equal(parseFileNameSong(''), null);
  assert.equal(parseFileNameSong(undefined), null);
});

test('preview proxy only allows Apple and Deezer preview hosts', () => {
  assert.equal(isAllowedPreviewHost('audio-ssl.itunes.apple.com'), true);
  assert.equal(isAllowedPreviewHost('cdns-preview-1.dzcdn.net'), true);
  assert.equal(isAllowedPreviewHost('cdnt-preview.dzcdn.net'), true);
  assert.equal(isAllowedPreviewHost('audio-ssl.itunes.apple.com.evil.com'), false);
  assert.equal(isAllowedPreviewHost('evil.com'), false);
  assert.equal(isAllowedPreviewHost('localhost'), false);
});
