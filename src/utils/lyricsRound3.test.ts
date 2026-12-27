/**
 * Lyric accuracy, round 3 (2026-12-27): cross-source timing agreement between synced versions (Lil Jon
 * "Get Low": NetEase read closest to the heard words but sat ~3 s off every other source), the exact
 * remix version Shazam named ("No Idea (CHOPNOTSLOP REMIX)"), and the clip's first / last line when the
 * heard word times are made up.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { linesMatch, lineTokens, lrcTimingAgreement, sameVersionTitle, versionTitleParts } from './lrcAgreement';
import { referenceTrust } from './songFinder';
import { runPinStage } from './pinStage';
import { shazamSkeleton } from './lyricsPin';
import { parseSyncedLrc } from './syncCore';

const resp = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// LRCLIB "Get Low (feat. Ying Yang Twins)" around the user's clip (Shazam: 125.51 s in, 15.72 s long)
const GETLOW_LRC = `[01:59.33]'Til all skeet-skeet, motherfucker
[02:01.73]'Til all skeet-skeet, goddamn
[02:04.04]Let me see you get low
[02:06.47]Drop that ass to the floor
[02:08.85]Let me see you get low
[02:11.29]Drop that ass to the floor
[02:13.58]Twerk that ass, ay, shake it fast, ay
[02:15.83]Pop that ass, to the left and the right, ay
[02:18.06]Twerk that ass, ay, shake it fast, ay
[02:20.40]Pop that ass, to the left and the right, ay
[02:22.98]Now, back, back, back it up
[02:25.48]Ay, back, back, back it up`;
// the same part on another site, 0.1 s apart (LyricsPlus / Deezer read the same recording)
const shift = (lrc: string, by: number) =>
  lrc.replace(/\[(\d+):(\d+\.\d+)\]/g, (_m, mm: string, ss: string) => {
    const t = Math.max(0, Number(mm) * 60 + Number(ss) + by);
    return `[${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}]`;
  });
// NetEase's version: the "you scared" ad-libs glued on (closer to the heard words), its lines ~2-3 s off
const NETEASE_LRC = `[02:06.21]Let me see you get low you scared you, scared you
[02:07.97]Drop dat ass to the floor you scared you, scared you
[02:10.26]Turn dat ass shake it fast ya
[02:12.37]Pop dat ass to the left and the right ya
[02:15.06]Turn dat ass shake it fast ya
[02:17.29]Pop dat ass to the left and the right ya
[02:19.59]Now back, back, back it up`;
const AT = 125.513;
const DUR = 15.72;

test('exact version title: the remix Shazam named, not the album version (feat. tags do not count)', () => {
  assert.deepEqual(versionTitleParts('Diamonds (Remix) [feat. Kanye West]'), { base: 'diamonds', tag: 'remix' });
  assert.equal(sameVersionTitle('No Idea (CHOPNOTSLOP REMIX)', 'No Idea (CHOPNOTSLOP REMIX)'), true);
  assert.equal(sameVersionTitle('No Idea (CHOPNOTSLOP REMIX)', 'No Idea'), false);
  assert.equal(sameVersionTitle('Diamonds (Remix) [feat. Kanye West]', 'Diamonds (Remix) (feat. Kanye West)'), true);
  assert.equal(sameVersionTitle('Song - Sped Up', 'Song (Sped Up)'), true);
  assert.equal(sameVersionTitle('Get Low (feat. Ying Yang Twins)', 'Get Low (feat. Ying Yang Twins)'), false, 'no version tag: not an exact-version case');
  assert.equal(sameVersionTitle('NARCISSISTIC PERSONALITY DISORDER', 'NARCISSISTIC PERSONALITY DISORDER (Slowed & Reverbed|Explicit)'), false);
});

test('line matching copes with spellings and glued ad-libs', () => {
  assert.deepEqual(lineTokens("Drop dat a** to the floor, feelin' it"), ['drop', 'that', 'a', 'to', 'the', 'floor', 'feeling', 'it']);
  assert.equal(linesMatch(lineTokens('Drop that ass to the floor'), lineTokens('Drop dat ass to the floor you scared you, scared you')), true);
  assert.equal(linesMatch(lineTokens('Let me see you get low'), lineTokens('Pop that ass to the left')), false);
});

test('timing agreement: a version ~3 s off the others is an outlier; versions that agree are not', () => {
  const v = [
    { source: 'netease', entries: parseSyncedLrc(NETEASE_LRC) },
    { source: 'LRCLIB', entries: parseSyncedLrc(GETLOW_LRC) },
    { source: 'lyricsplus', entries: parseSyncedLrc(shift(GETLOW_LRC, 0.1)) },
    { source: 'lrcmux-deezer', entries: parseSyncedLrc(shift(GETLOW_LRC, -0.15)) },
    { source: 'qq', entries: parseSyncedLrc(shift(GETLOW_LRC, -0.15)) }, // the same LRC twice counts once
    { source: 'popcat', entries: null },
  ];
  const a = lrcTimingAgreement(v, { songSecAtClipStart: AT, speed: 1, durationSec: DUR });
  assert.equal(a[0].outlier, true, JSON.stringify(a));
  assert.equal(a[0].support, 0);
  assert.ok(a.slice(1, 5).every((x) => !x.outlier && x.support >= 2), JSON.stringify(a));
  assert.deepEqual(a[5], { support: 0, disagree: 0, outlier: false });
  // only two versions that disagree: nobody to side with, nobody is an outlier
  const two = lrcTimingAgreement(v.slice(0, 2), { songSecAtClipStart: AT, speed: 1, durationSec: DUR });
  assert.ok(two.every((x) => !x.outlier));
});

test('LRCLIB keeps its lead in the heard-text tie-break; censored words cost', () => {
  assert.equal(referenceTrust({ source: 'LRCLIB', plain: ['Drop that ass to the floor'] }), 0.06);
  assert.equal(referenceTrust({ source: 'qq', plain: ['Drop dat a** to the floor'] }), -0.05);
  assert.equal(referenceTrust({ source: 'kugou', plain: ['Drop dat body to the floor'] }), 0);
});

test('pin stage: the version whose times disagree with the other sources does not win on text (Get Low)', async () => {
  // made-up even word times (nothing to time by), words closest to NetEase's ad-lib lines
  const heardText = 'let me see you get low you scared you scared drop that ass to the floor you scared you scared shake it fast pop that ass to the left and the right';
  const heard = heardText.split(' ').map((w, i) => ({ text: w, start: i * 0.4, end: i * 0.4 + 0.3 }));
  const heardLines = [{ text: heardText, start: 0, end: heard[heard.length - 1].end, words: heard }];
  const fetchFn = async (url: string) => {
    const u = decodeURIComponent(url);
    if (u.startsWith('/api/providers/shazam')) return resp({ match: { title: 'Get Low (feat. Ying Yang Twins)', artist: 'Lil Jon & The East Side Boyz', speed: 1 }, offsetSec: AT + 2, sample: { atSec: 2, speed: 1 } });
    if (u.startsWith('/api/providers/lrclib/get')) return resp({ track: { trackName: 'Get Low (feat. Ying Yang Twins)', artistName: 'Lil Jon & The East Side Boyz', syncedLyrics: GETLOW_LRC, plainLyrics: null } });
    if (u.startsWith('/api/free-lyrics/search'))
      return resp({ hits: [{ hit: { source: 'netease', id: '1', title: 'Get Low', artist: 'Lil Jon' }, score: 1, coverage: 0.7 }], lyrics: [{ source: 'netease', title: 'Get Low', artist: 'Lil Jon', synced: NETEASE_LRC, plain: null }] });
    if (u.startsWith('/api/free-lyrics/more'))
      return resp({
        found: [
          { source: 'lyricsplus', title: 'Get Low', artist: 'Lil Jon', synced: shift(GETLOW_LRC, 0.1), plain: null },
          { source: 'lrcmux-deezer', title: 'Get Low', artist: 'Lil Jon', synced: shift(GETLOW_LRC, -0.15), plain: null },
        ],
      });
    return resp({}, 404);
  };
  let n = 0;
  const r = await runPinStage({ fetchFn, lines: [], heardLines, durationSec: DUR, fileName: 'clip.mp4', shazamSamples: [{ uri: 'x', atSec: 2 }], newId: () => `l${n++}` });
  assert.equal(r.song?.pinned, 'shazam-lrc');
  assert.notEqual(r.song?.lyricsSource, 'netease', r.status);
  assert.ok(r.tried.some((t) => /timing outliers skipped: netease/.test(t)), r.tried.join(' | '));
  const floor = r.lines.find((l) => /^Drop that ass to the floor/.test(l.text));
  assert.ok(floor && Math.abs(floor.start - (126.47 - AT)) < 0.35, JSON.stringify(r.lines.map((l) => [l.start, l.text])));
  assert.ok(!r.lines.some((l) => /scared/.test(l.text)));
});

test('pin stage: the exact remix version Shazam named beats the album lyrics that read closer to the heard words', async () => {
  const ALBUM = `[01:00.00]Yeah, I need all of ya\n[01:02.00]I'm feeling like I did too much\n[01:04.00]I'm feeling like I did too much\n[01:06.00]Yeah, let's party, yeah\n[01:08.00]Yeah, I need all of ya\n[01:11.00]Uh, uh, uh, uh, yeah`;
  const REMIX = `[01:00.00]Yeah, let's party, yeah\n[01:01.50]Yeah, I need all of ya\n[01:03.50]Uh, uh, uh, uh, yeah\n[01:05.00]Uh, uh, uh, uh, yeah\n[01:06.70]Uh, uh, uh, uh, yeah\n[01:08.50]Uh, uh, uh, uh, yeah\n[01:10.10]Uh, uh, uh, uh, yeah`;
  const heardText = "yeah i need all of ya i'm feeling like i did too much feeling like i did too much";
  const heard = heardText.split(' ').map((w, i) => ({ text: w, start: i * 0.5, end: i * 0.5 + 0.4 }));
  const fetchFn = async (url: string) => {
    const u = decodeURIComponent(url);
    if (u.startsWith('/api/providers/shazam')) return resp({ match: { title: 'No Idea (CHOPNOTSLOP REMIX)', artist: 'Don Toliver', speed: 1 }, offsetSec: 62, sample: { atSec: 2, speed: 1 } });
    if (u.startsWith('/api/providers/lrclib/get') && /CHOPNOTSLOP/.test(u)) return resp({ track: { trackName: 'No Idea (CHOPNOTSLOP REMIX)', artistName: 'Don Toliver', syncedLyrics: REMIX, plainLyrics: null } });
    if (u.startsWith('/api/providers/lrclib')) return resp({ track: null, tracks: [] });
    if (u.startsWith('/api/free-lyrics/search')) return resp({ hits: [], lyrics: [{ source: 'lyricsplus', title: 'No Idea', artist: 'Don Toliver', synced: ALBUM, plain: null }, { source: 'netease', title: 'No Idea', artist: 'Don Toliver', synced: ALBUM, plain: null }] });
    return resp({}, 404);
  };
  let n = 0;
  const r = await runPinStage({ fetchFn, lines: [], heardLines: [{ text: heardText, start: 0, end: 10, words: heard }], durationSec: 12, fileName: 'clip.mp4', shazamSamples: [{ uri: 'x', atSec: 2 }], newId: () => `l${n++}` });
  assert.equal(r.song?.lyricsSource, 'LRCLIB', r.status);
  assert.equal(r.reference?.title, 'No Idea (CHOPNOTSLOP REMIX)');
  assert.ok(!r.lines.some((l) => /too much/.test(l.text)), JSON.stringify(r.lines.map((l) => l.text)));
});

test('made-up heard times: a first line sung mostly before the clip goes; a clip-end line keeps the song pace and is cut', () => {
  const entries = parseSyncedLrc(GETLOW_LRC);
  const even = Array.from({ length: 30 }, (_, i) => ({ text: i % 2 ? 'floor' : 'low', start: i * 0.5, end: i * 0.5 + 0.4 }));
  const sk = shazamSkeleton({ entries, durationSec: DUR, songSecAtClipStart: AT, speed: 1, heard: even });
  assert.ok(sk);
  const lines = sk!.lines;
  assert.equal(lines[0].text, 'Drop that ass to the floor', lines.map((l) => l.text).join(' | '));
  const last = lines[lines.length - 1];
  assert.ok(Math.abs(last.start - (140.4 - AT)) < 0.35, String(last.start));
  assert.ok(last.words.length < 10 && last.words.length >= 2, last.text);
  const st = last.words.map((w) => w.start);
  assert.ok(st.every((t, i) => i === 0 || t - st[i - 1] >= 0.15), st.join(','));
  assert.ok(st[st.length - 1] < DUR);
});
