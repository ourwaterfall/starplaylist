import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  linesToLrc,
  lrcStamp,
  lrcmuxUrl,
  lyricsPlusUrl,
  megalobizSearchUrl,
  parseBetterLyrics,
  parseLrcmux,
  parseLyricsPlus,
  parseMegalobizLrc,
  parseMusicUtils,
  parsePopcat,
  parseTtml,
  pickMegalobiz,
  sameSong,
  ttmlAnswer,
  ttmlTime,
} from './moreLyrics.ts';
import { parseLrcText } from './transcribeRescue.ts';
import { SOURCE_BY_ID } from './sttProviders.ts';

const raw = (name: string) => readFileSync(new URL(`./__fixtures__/lyrics/${name}`, import.meta.url), 'utf8');
const json = (name: string) => JSON.parse(raw(name));
const cannibal = { title: 'Cannibal', artist: 'Kesha', durationSec: 193 };

test('LRC helpers', () => {
  assert.equal(lrcStamp(0), '[00:00.00]');
  assert.equal(lrcStamp(67.456), '[01:07.46]');
  assert.equal(linesToLrc([{ start: 2, text: ' b ' }, { start: 1, text: 'a' }, { start: 3, text: '' }]), '[00:01.00]a\n[00:02.00]b');
  assert.equal(linesToLrc([]), null);
  assert.ok(sameSong('Cannibal', 'Kesha - Cannibal (Official Lyric Video)'));
  assert.ok(sameSong('DÁKITI', 'Dakiti'));
  assert.ok(!sameSong('Tuberose', 'Starving'));
});

test('URL builders keep the first artist and the length', () => {
  assert.match(megalobizSearchUrl({ title: 'No Idea', artist: 'Don Toliver, Travis Scott', durationSec: 154.4 }), /title=No%20Idea&artist=Don%20Toliver&duration=154/);
  assert.match(lyricsPlusUrl('https://h', cannibal), /\/v2\/lyrics\/get\?title=Cannibal&artist=Kesha&duration=193&source=apple,lyricsplus,spotify,qq,deezer$/);
  assert.ok(!/musixmatch/.test(lyricsPlusUrl('https://h', cannibal)));
  assert.match(lrcmuxUrl(cannibal), /sources=deezer&format=json$/);
});

test('Megalobiz (recorded): pick the same song, closest length → synced LRC', () => {
  const pick = pickMegalobiz(json('more-megalobiz-search.json'), cannibal);
  assert.ok(pick);
  assert.equal(pick!.title, 'Cannibal');
  assert.equal(pickMegalobiz(json('more-megalobiz-search.json'), { title: 'Something Else', artist: 'Kesha' }), null);
  const a = parseMegalobizLrc(json('more-megalobiz-lrc.json'));
  assert.ok(a?.synced);
  const lines = parseLrcText(a!.synced);
  assert.equal(lines.length, 8);
  assert.ok(Math.abs(lines[0].time - 6.78) < 0.01);
});

test('LyricsPlus (recorded): Apple word-synced and line-synced answers', () => {
  const w = parseLyricsPlus(json('more-lyricsplus-word.json'), { title: 'Blinding Lights', artist: 'The Weeknd', durationSec: 200 });
  assert.equal(w?.wordLevel, true);
  assert.equal(parseLrcText(w!.synced).length, 5);
  assert.ok(Math.abs(parseLrcText(w!.synced)[0].time - 27.395) < 0.01);
  const l = parseLyricsPlus(json('more-lyricsplus-line.json'), cannibal);
  assert.equal(l?.wordLevel, false);
  assert.ok(l?.synced);
  assert.equal(parseLyricsPlus(json('more-lyricsplus-line.json'), { title: 'Blinding Lights', artist: 'x' }), null, 'wrong song refused');
  assert.equal(parseLyricsPlus({}, cannibal), null);
});

test('lrcmux Deezer (recorded): word-level lines → LRC', () => {
  const a = parseLrcmux(json('more-lrcmux-deezer.json'), cannibal);
  assert.equal(a?.source, 'lrcmux-deezer');
  assert.equal(a?.wordLevel, true);
  const lines = parseLrcText(a!.synced);
  assert.equal(lines[0].text, 'Rah!');
  assert.ok(Math.abs(lines[0].time - 3.637) < 0.01);
});

test('music-utils (recorded, LRCLIB shape)', () => {
  const a = parseMusicUtils(json('more-gru0.json'), cannibal);
  assert.equal(parseLrcText(a!.synced).length, 6);
  assert.ok(a?.plain?.startsWith('I have a heart'));
  assert.equal(parseMusicUtils({ instrumental: true, plainLyrics: 'x' }, cannibal), null);
});

test('popcat (recorded): plain lyrics only when title and artist match', () => {
  const a = parsePopcat(json('more-popcat.json'), cannibal);
  assert.equal(a?.synced, null);
  assert.match(a!.plain!, /I have a heart/);
  assert.equal(parsePopcat(json('more-popcat.json'), { title: 'Cannibal', artist: 'Static-X' }), null, 'other artist refused');
  assert.equal(parsePopcat({ error: true, message: 'x' }, cannibal), null);
});

test('TTML: AMLL word spans (translations dropped) and BetterLyrics line TTML', () => {
  assert.equal(ttmlTime('1:02.5'), 62.5);
  assert.equal(ttmlTime('27.173'), 27.173);
  assert.equal(ttmlTime('00:01:00.0'), 60);
  const t = parseTtml(raw('more-amll.ttml'));
  assert.equal(t.wordLevel, true);
  assert.equal(t.lines.length, 4);
  assert.equal(t.lines[0].text, "I've been tryna call");
  assert.ok(!/[\u4e00-\u9fff]/.test(t.lines.map((l) => l.text).join('')), 'Chinese translation spans removed');
  const a = ttmlAnswer('amll', raw('more-amll.ttml'), { title: 'Blinding Lights', artist: 'The Weeknd' });
  assert.ok(Math.abs(parseLrcText(a!.synced)[0].time - 27.173) < 0.01);
  assert.equal(ttmlAnswer('amll', raw('more-amll.ttml'), { title: 'Cannibal', artist: 'Kesha' }), null, 'metadata title must match');
  const b = parseBetterLyrics(json('more-betterlyrics.json'), { title: 'No Idea', artist: 'Don Toliver' });
  assert.equal(b?.wordLevel, false);
  assert.equal(parseLrcText(b!.synced)[0].text, "I know, I know, I know that you're drunk");
});

test('every extra lyric source is listed in the Models registry', () => {
  for (const id of ['megalobiz', 'lyricsplus', 'lrcmux-deezer', 'music-utils', 'popcat', 'amll', 'betterlyrics']) {
    assert.equal(SOURCE_BY_ID[id]?.category, 'lyrics', id);
    assert.equal(SOURCE_BY_ID[id]?.verified, 'live');
  }
});
