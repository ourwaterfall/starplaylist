/**
 * Section placement, "Wrong section?", translation and heard extras (2026-12-27, the user: "it
 * sometimes chooses the wrong song lyrics section even if the song is identified"; "translate it to
 * english or its selected language"; "if someone speaks it adds it").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatSection, heardWordsWithLineStarts, rankSections } from './sectionPlacement';
import { placeClip, pinStatusLine, runPinStage, sectionOf } from './pinStage';
import { estimateSongSecAtClipStart } from './lyricsPin';
import { translatedDisplayLyrics, translateLines, mergeTranslations, translateSettingsOf } from './lyricTranslate';
import { heardExtraLines } from './heardExtras';
import { parseGtx, translateTexts, type TranslateProvider } from '../server/translateRoutes';
import type { LrcEntry } from './syncCore';
import type { LyricLine } from '../types/studio';

// a song: verse 1, chorus, verse 2 (shares words with the chorus), chorus, bridge, last chorus
const SONG: LrcEntry[] = [
  [10, 'Walking down the empty road tonight'],
  [14, 'Every light is fading out of sight'],
  [18, 'Hold me closer never let me go'],
  [22, 'Shine on me like the morning glow'],
  [26, 'Hold me closer never let me go'],
  [30, 'Shine on me like the morning glow'],
  [40, 'Running from the shadows in my mind'],
  [44, 'Hold the memories I left behind'],
  [48, 'Hold me closer never let me go'],
  [52, 'Shine on me like the morning glow'],
  [56, 'Hold me closer never let me go'],
  [60, 'Shine on me like the morning glow'],
  [64, 'Every heartbeat calling out your name'],
  [70, 'Nothing in this world will be the same'],
  [80, 'Hold me closer never let me go'],
  [84, 'Shine on me like the morning glow'],
].map(([time, text]) => ({ time: time as number, text: text as string }));

/** Heard lines as a transcriber gives them: real line starts (clip time), words spread over each line. */
function heardAt(songStart: number, speed: number, dur: number, drop: string[] = []) {
  return SONG.filter((e) => (e.time - songStart) / speed > -0.2 && (e.time - songStart) / speed < dur - 1)
    .filter((e) => !drop.includes(e.text))
    .map((e, k) => {
      // a transcriber's line starts: a little late, never exactly regular
      const s = (e.time - songStart) / speed + 0.12 + ((k * 7) % 5) * 0.05;
      const ws = e.text.split(' ');
      // sung over most of the line's room (as word-timed transcripts give it)
      const next = SONG.find((x) => x.time > e.time);
      const len = (Math.min(6, (next ? next.time : e.time + 4) - e.time) * 0.75) / speed;
      return { text: e.text, start: s, end: s + len, words: ws.map((w, k) => ({ text: w, start: s + (len * k) / ws.length, end: s + (len * (k + 1)) / ws.length })) };
    });
}

test('rankSections: a clip from the 2nd verse + chorus is placed there, not at the first chorus', () => {
  const heard = heardWordsWithLineStarts(heardAt(38, 1, 22));
  const r = rankSections({ entries: SONG, heard, durationSec: 22 });
  assert.ok(r.best);
  assert.ok(Math.abs(r.best!.songSecAtClipStart - 38) < 1, `placed at ${r.best!.songSecAtClipStart}`);
  assert.equal(r.best!.speed, 1);
  assert.equal(r.confident, true);
  assert.ok(r.candidates.length >= 2, 'other places offered for the picker');
});

test('rankSections: a sped-up (1.25x) clip of the bridge + last chorus gets its place and speed', () => {
  const heard = heardWordsWithLineStarts(heardAt(62, 1.25, 20));
  const r = rankSections({ entries: SONG, heard, durationSec: 20 });
  assert.ok(r.best);
  assert.ok(Math.abs(r.best!.songSecAtClipStart - 62) < 2, `placed at ${r.best!.songSecAtClipStart}`);
  assert.ok(Math.abs(r.best!.speed - 1.25) < 0.06, `speed ${r.best!.speed}`);
});

test('rankSections: repeated chorus only (same words) ties are broken by the prior (Shazam position)', () => {
  const heard = heardWordsWithLineStarts(heardAt(47, 1, 15).filter((l) => /Hold me|Shine on/.test(l.text)));
  const r = rankSections({ entries: SONG, heard, durationSec: 15, prior: { songSecAtClipStart: 47.2, speed: 1 } });
  assert.ok(r.best && Math.abs(r.best.songSecAtClipStart - 47) < 1.5, `placed at ${r.best?.songSecAtClipStart}`);
});

test('placeClip: Shazam position on another recording timeline is overridden only when the heard words clearly sit elsewhere', () => {
  const heard = heardWordsWithLineStarts(heardAt(38, 1, 22));
  const ref = { entries: SONG, plain: SONG.map((e) => e.text), source: 'LRCLIB', title: 'x', artist: 'y' } as never;
  // Shazam says 0 s (a re-upload's timeline): the verse-2 words are heard -> moved to ~38 s
  const moved = placeClip({ ref, found: { songSecAtClipStart: 0, speed: 1 }, shazamSure: true, heard, heardIsOwnText: false, durationSec: 22, force: null });
  assert.equal(moved.how, 'heard');
  assert.ok(Math.abs((moved.at as number) - 38) < 1);
  // Shazam agrees with the heard words -> Shazam kept
  const kept = placeClip({ ref, found: { songSecAtClipStart: 38.1, speed: 1 }, shazamSure: true, heard, heardIsOwnText: false, durationSec: 22, force: null });
  assert.equal(kept.how, 'shazam');
  assert.equal(kept.at, 38.1);
  // the song agent's own lines (Gemini "verified") never move the clip
  const own = placeClip({ ref, found: { songSecAtClipStart: 0, speed: 1 }, shazamSure: true, heard, heardIsOwnText: true, durationSec: 22, force: null });
  assert.equal(own.how, 'shazam');
  assert.equal(own.at, 0);
  // the user's pick wins
  const user = placeClip({ ref, found: { songSecAtClipStart: 0, speed: 1 }, shazamSure: true, heard, heardIsOwnText: false, durationSec: 22, force: { songSecAtClipStart: 78, speed: 1 } });
  assert.deepEqual([user.how, user.at, user.sure], ['user', 78, true]);
});

test('estimateSongSecAtClipStart weighs every repeat (no longer the first occurrence)', () => {
  // lines of the LAST chorus (80 s) preceded by the bridge's 2nd line
  const lines = [
    { text: 'Nothing in this world will be the same', start: 0.1 },
    { text: 'Hold me closer never let me go', start: 10.1 },
    { text: 'Shine on me like the morning glow', start: 14.1 },
  ];
  const est = estimateSongSecAtClipStart(lines, SONG);
  assert.ok(est != null && Math.abs(est - 69.9) < 0.3, `estimated ${est}`);
});

test('section label + status line', () => {
  assert.equal(formatSection(102, 125), '1:42–2:05');
  const sec = sectionOf(102, 1.25, 18.4, 'shazam');
  assert.equal(sec.toSec, 125);
  const line = pinStatusLine({ title: 'T', artist: 'A', confidence: 0.9, signals: ['shazam'], pinned: 'shazam-lrc', lyricsSource: 'LRCLIB', lyricsSynced: true, section: sec }, { count: 0 });
  assert.match(line, /Section 1:42–2:05 of song at 1\.25x/);
});

test('runPinStage with a forced section ("Wrong section?") pins that part of the song', async () => {
  const lrc = SONG.map((e) => `[${String(Math.floor(e.time / 60)).padStart(2, '0')}:${(e.time % 60).toFixed(2).padStart(5, '0')}]${e.text}`).join('\n');
  const fetchFn = async (url: string) => {
    if (url.startsWith('/api/providers/lrclib/get') || url.startsWith('/api/providers/lrclib/search') || url.includes('lrclib')) {
      const t = { id: 1, trackName: 'Morning Glow', artistName: 'Test', duration: 90, plainLyrics: SONG.map((e) => e.text).join('\n'), syncedLyrics: lrc };
      return new Response(JSON.stringify(url.includes('search') ? { tracks: [t] } : t), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  const before = heardAt(38, 1, 22).map((l, i) => ({ id: `h${i}`, ...l })) as LyricLine[];
  let n = 0;
  const r = await runPinStage({ fetchFn, lines: before, heardLines: before, durationSec: 22, fileName: '', titleHint: 'Morning Glow', artistHint: 'Test', forceSection: { songSecAtClipStart: 46, speed: 1 }, newId: () => `n${n++}` });
  assert.ok(r.song?.pinned, r.status);
  {
    assert.equal(r.song!.section?.how, 'user');
    assert.ok(r.lines.some((l) => /Hold me closer/.test(l.text)));
    assert.ok(!r.lines.some((l) => /Running from the shadows/.test(l.text)), 'verse 2 is not shown at the picked last chorus');
  }
});

test('translatedDisplayLyrics: translation on the original timing; both; original; stale translations ignored', () => {
  const lines: LyricLine[] = [
    { id: 'a', text: '저 바라는 거 없어요', start: 1, end: 3, words: [{ text: '저', start: 1, end: 1.4 }, { text: '바라는', start: 1.4, end: 2 }, { text: '거', start: 2, end: 2.3 }, { text: '없어요', start: 2.3, end: 2.9 }], translation: "I don't want much", translationLang: 'en' },
    { id: 'b', text: 'Hey', start: 3.2, end: 4, words: [{ text: 'Hey', start: 3.2, end: 3.8 }] },
  ];
  const tr = translatedDisplayLyrics(lines, { on: true, to: 'en', show: 'translated' });
  assert.equal(tr[0].text, "I don't want much");
  assert.equal(tr[0].words[0].start, 1);
  assert.ok(Math.abs(tr[0].words[tr[0].words.length - 1].end - 2.9) < 1e-6);
  assert.equal(tr[1], lines[1]);
  const both = translatedDisplayLyrics(lines, { on: true, to: 'en', show: 'both' });
  assert.match(both[0].text, /^저 바라는 거 없어요 \(I don't want much\)$/);
  assert.deepEqual(both[0].words.slice(0, 4), lines[0].words);
  assert.equal(translatedDisplayLyrics(lines, { on: true, to: 'en', show: 'original' }), lines);
  assert.equal(translatedDisplayLyrics(lines, { on: false, to: 'en', show: 'translated' }), lines);
  assert.equal(translatedDisplayLyrics(lines, { on: true, to: 'es', show: 'translated' })[0].text, lines[0].text, 'no Spanish translation yet: original shown');
  assert.deepEqual(translateSettingsOf({}), { on: false, to: 'en', show: 'translated' });
});

test('translateLines + mergeTranslations through /api/translate (only missing lines sent)', async () => {
  const sent: string[][] = [];
  const fetchFn = async (_u: string, init?: RequestInit) => {
    const b = JSON.parse(String(init?.body));
    sent.push(b.texts);
    return new Response(JSON.stringify({ translations: b.texts.map((t: string) => `EN:${t}`), provider: 'mock' }), { status: 200 });
  };
  const lines = [
    { id: 'a', text: '키 조금 크고', start: 0, end: 1, words: [] },
    { id: 'b', text: 'done', start: 1, end: 2, words: [], translation: 'hecho', translationLang: 'es' },
  ] as LyricLine[];
  const r = await translateLines(lines, 'en', fetchFn);
  assert.equal(r.translated, 2);
  assert.equal(r.lines[0].translation, 'EN:키 조금 크고');
  assert.equal(r.lines[0].text, '키 조금 크고', 'original kept');
  const merged = mergeTranslations([{ ...lines[0] }, { ...lines[1], text: 'edited' }], r.lines);
  assert.equal(merged[0].translation, 'EN:키 조금 크고');
  assert.equal(merged[1].translation, 'hecho', 'an edited line keeps no new translation');
});

test('server translateTexts: falls back across providers, caches, parses gtx', async () => {
  assert.deepEqual(parseGtx([[['Hello ', '안녕', null], ['world', '세상', null]], null, 'ko']), { text: 'Hello world', src: 'ko' });
  let calls = 0;
  const providers: TranslateProvider[] = [
    { name: 'down', one: async () => { calls++; throw new Error('429'); } },
    { name: 'ok', one: async (_f, t, to) => `${to}:${t}` },
  ];
  const r = await translateTexts(fetch, ['uno-x1', 'dos-x1'], 'en', providers);
  assert.deepEqual(r.translations, ['en:uno-x1', 'en:dos-x1']);
  assert.equal(r.provider, 'ok');
  const again = await translateTexts(fetch, ['uno-x1'], 'en', [{ name: 'never', one: async () => null }]);
  assert.equal(again.provider, 'cache');
  await assert.rejects(translateTexts(fetch, ['nope-x1'], 'en', [{ name: 'none', one: async () => null }]));
  assert.ok(calls >= 2);
});

test('heardExtraLines: a confirmed spoken line outside the lyrics is kept; silence / lyrics / unconfirmed are not', () => {
  const official = 'Hold me closer never let me go\nShine on me like the morning glow';
  const lines = [{ start: 6, end: 9, text: 'Hold me closer never let me go' }];
  const speech = ['i', 'love', 'you', 'harvey', 'but', "it's", 'just', 'a', 'crime'].map((t, k) => ({ text: t, start: 0.4 + k * 0.4, end: 0.75 + k * 0.4 }));
  const energy = new Float32Array(1000).fill(0.5);
  const analysis = { durationSec: 10, hopSec: 0.01, energy, activeThreshold: 0.2, onsets: [] } as never;
  const extra = heardExtraLines({ lines, officialText: official, heardA: speech, heardB: speech.map((w) => ({ ...w, start: w.start + 0.05 })), durationSec: 10, analysis });
  assert.equal(extra.length, 1);
  assert.equal(extra[0].text, "i love you harvey but it's just a crime");
  assert.equal(extra[0].heard, true);
  // the same words over silence: not kept
  const quiet = { durationSec: 10, hopSec: 0.01, energy: new Float32Array(1000), activeThreshold: 0.2, onsets: [] } as never;
  assert.equal(heardExtraLines({ lines, officialText: official, heardA: speech, heardB: speech, durationSec: 10, analysis: quiet }).length, 0);
  // heard by only one transcription and no confidence: not kept
  assert.equal(heardExtraLines({ lines, officialText: official, heardA: speech, heardB: [], durationSec: 10, analysis }).length, 0);
  // a high model confidence confirms it alone
  assert.equal(heardExtraLines({ lines, officialText: official, heardA: speech.map((w) => ({ ...w, confidence: 0.95 })), heardB: [], durationSec: 10, analysis }).length, 1);
  // misheard lyrics (mostly official words) are not "speech"
  const lyr = ['shine', 'on', 'me', 'like', 'the'].map((t, k) => ({ text: t, start: 0.4 + k * 0.4, end: 0.7 + k * 0.4 }));
  assert.equal(heardExtraLines({ lines, officialText: official, heardA: lyr, heardB: lyr, durationSec: 10, analysis }).length, 0);
  // transcriber hallucinations never
  const hall = ['thank', 'you', 'for', 'watching'].map((t, k) => ({ text: t, start: 0.4 + k * 0.4, end: 0.7 + k * 0.4 }));
  assert.equal(heardExtraLines({ lines, officialText: official, heardA: hall, heardB: hall, durationSec: 10, analysis }).length, 0);
});
