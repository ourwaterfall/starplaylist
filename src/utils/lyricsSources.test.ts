import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cleanLrc,
  heardCoverage,
  lyricQueryFromHeard,
  neteaseSearchUrl,
  parseDeezerSearch,
  parseItunesSearch,
  parseKugouDownload,
  parseKugouSearch,
  parseLyricsOvh,
  parseMusicbrainz,
  parseNeteaseLyric,
  parseNeteaseSearch,
  parseQqLyric,
  parseQqSearch,
  rankSongHits,
  TtlCache,
  type SongHit,
} from './lyricsSources.ts';

const fx = (name: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/lyrics/${name}`, import.meta.url), 'utf8'));
const song = { title: 'No Idea', artist: 'Don Toliver', durationSec: 154.4 };

test('NetEase search by name and by lyric words (recorded) → hits with length', () => {
  const byName = parseNeteaseSearch(fx('netease-cloudsearch.json'));
  assert.equal(byName[0].title, 'No Idea');
  assert.equal(byName[0].artist, 'Don Toliver');
  assert.equal(byName[0].durationSec, 154.4);
  const byWords = parseNeteaseSearch(fx('netease-lyricsearch.json'));
  assert.ok(byWords.some((h) => h.artist === 'Don Toliver' && h.title === 'No Idea'));
  assert.match(neteaseSearchUrl('a b', 1006), /type=1006/);
});

test('NetEase lyric (recorded): synced LRC, credit lines removed', () => {
  const l = parseNeteaseLyric(fx('netease-lyric.json'), song)!;
  assert.ok(l.synced);
  assert.doesNotMatch(l.synced!, /作词|作曲/);
  assert.match(l.plain!, /I know, I know/);
});

test('Kugou search + download (recorded, base64 LRC) → synced, title card dropped', () => {
  const hits = parseKugouSearch(fx('kugou-krcs.json'));
  assert.equal(hits[0].title, 'No Idea');
  assert.ok(hits[0].accessKey);
  const l = parseKugouDownload(fx('kugou-download.json'), song)!;
  assert.ok(l.synced);
  assert.doesNotMatch(l.plain!, /No Idea \(Explicit\) - Don Toliver/);
  assert.match(l.plain!, /I know I know/);
});

test('QQ search + lyric (recorded)', () => {
  const hits = parseQqSearch(fx('qq-search.json'));
  assert.equal(hits[0].artist, 'Don Toliver');
  assert.equal(hits[0].durationSec, 154);
  const l = parseQqLyric(fx('qq-lyric.json'), song)!;
  assert.ok(l.synced);
  assert.doesNotMatch(l.synced!, /\[ti:/);
});

test('lyrics.ovh, iTunes, Deezer, MusicBrainz (recorded)', () => {
  assert.match(parseLyricsOvh(fx('lyricsovh.json'), song)!.plain!, /drunk/);
  assert.equal(parseLyricsOvh({ error: 'No lyrics found' }, song), null);
  assert.ok(parseItunesSearch(fx('itunes-search.json')).some((h) => h.title === 'No Idea' && h.artist === 'Don Toliver'));
  assert.equal(parseDeezerSearch(fx('deezer-search.json'))[0].durationSec, 154);
  const mb = parseMusicbrainz(fx('musicbrainz.json'));
  assert.equal(mb[0].title, 'No Idea');
  assert.equal(mb[0].durationSec, 154.424);
});

test('cleanLrc drops tags and credits', () => {
  assert.equal(cleanLrc('[ti:x]\n[00:00.00] 作词 : A\n[00:01.00]hello'), '[00:01.00]hello');
});

test('ranking: agreement across sources, originals over edits, and heard-word coverage decide', () => {
  const hits: SongHit[] = [
    { source: 'netease', id: '1', title: 'No Idea', artist: 'Don Toliver', durationSec: 154 },
    { source: 'itunes', id: '2', title: 'No Idea', artist: 'Don Toliver', durationSec: 154 },
    { source: 'deezer', id: '3', title: 'No Idea (Chopped and Screwed)', artist: 'Don Toliver', durationSec: 195 },
    { source: 'netease', id: '4', title: 'No Idea Latin', artist: 'Caleb Bryant' },
  ];
  const lyr: Record<string, string> = { '1': "Let me get this clear 'cause I had no idea Feeling like I did too much", '4': 'no idea where I am tonight' };
  const ranked = rankSongHits(hits, { heard: 'cause I had no idea feeling like I did too much' }, (h) => lyr[h.id]);
  assert.equal(ranked[0].hit.id, '1');
  assert.equal(ranked[0].agree, 2);
  assert.ok((ranked[0].coverage || 0) > 0.8);
  const byName = rankSongHits(hits, { title: 'No Idea', artist: 'Don Toliver' });
  assert.equal(byName[0].hit.title, 'No Idea');
  assert.ok(byName.findIndex((r) => /Chopped/.test(r.hit.title)) > 0);
});

test('heard coverage and the lyric query skip fillers', () => {
  assert.equal(heardCoverage('feeling like I did too much', "I'm feeling like I did too much (much)"), 1);
  assert.ok(heardCoverage('totally different words here', 'feeling like I did too much') < 0.3);
  assert.equal(lyricQueryFromHeard('yeah yeah oh feeling like I did too much'), 'feeling like i did too much');
});

test('TTL cache expires and caps', () => {
  const c = new TtlCache<number>(1000, 2);
  c.set('a', 1, 0);
  assert.equal(c.get('a', 500), 1);
  assert.equal(c.get('a', 1500), undefined);
  c.set('a', 1, 0);
  c.set('b', 2, 0);
  c.set('c', 3, 0);
  assert.equal(c.get('a', 1), undefined);
  assert.equal(c.get('c', 1), 3);
});

test('focus lines: the part of the lyrics a short clip sings; base title of an edit', async () => {
  const { focusOfficialLines, baseTitle } = await import('./lyricsSources.ts');
  const lines = ['I know that you are drunk', 'Tell me what you want', 'Uber ride to my house', "Let me get this clear 'cause I had no idea", 'Feeling like I did too much', 'Well let us get naughtier', 'Since you have been gone'];
  const f = focusOfficialLines(lines, 'cause I had no idea feeling like I did too much naughtier');
  assert.ok(f.includes('Feeling like I did too much'));
  assert.ok(!f.includes('I know that you are drunk'));
  assert.equal(baseTitle('No Idea (CHOPNOTSLOP REMIX)'), 'No Idea');
  assert.equal(baseTitle('Song - Sped Up'), 'Song');
  assert.equal(baseTitle('Plain'), 'Plain');
});
