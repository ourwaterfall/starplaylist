/**
 * Lyrics stay in the song's own language (2026-12-28, the user's report: an English song came out with
 * Chinese translation lines mixed in, "on every audio I upload"). Every lyric below is made up for the
 * test; the Chinese / Korean / Spanish lines are our own translations of those made-up lines.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectTextLanguage,
  dropTranslationLines,
  guessLatinLanguage,
  keepSongScriptMembers,
  languageFromHint,
  lyricsMatchSong,
  scriptOf,
  songLanguage,
  stripAlternatingTranslation,
  stripTranslationRows,
} from './lyricLanguage.ts';
import { enforceOfficialWords } from './lyricQuality.ts';
import { heardExtraLines } from './heardExtras.ts';
import { parseNeteaseLyric } from './lyricsSources.ts';
import { fetchReferenceLyrics } from './songFinder.ts';
import { runSttEnsemble } from './sttRun.ts';
import { planSttWindows } from './sttLadder.ts';
import type { AsrAdapter } from './sttAdapters.ts';
import type { ModelTranscript } from './transcriptionModels.ts';
import { styleWithoutTranslate } from './importPipeline.ts';
import { sanitizeLoadedLyricLines, sanitizePreferencesForCloud } from './lyrics.ts';

/* made-up English lyrics and our own Chinese translation of each line */
const EN = [
  'we run across the silver bridge tonight',
  'the city lights are calling out your name',
  'hold my hand until the morning comes',
  'nothing in the world can slow us down',
  'every heartbeat sounds like thunder in the rain',
  'we never stop we never look behind',
];
const ZH = ['今晚我们跑过银色的桥', '城市的灯光在呼唤你的名字', '握住我的手直到清晨来临', '世界上没有什么能让我们慢下来', '每一次心跳都像雨中的雷声', '我们从不停下从不回头'];
const ES = [
  'corremos por el puente de plata esta noche',
  'las luces de la ciudad te llaman por tu nombre',
  'toma mi mano hasta que llegue la mañana',
  'nada en el mundo nos puede detener',
  'cada latido suena como un trueno en la lluvia',
  'nunca paramos y nunca miramos atrás',
];
const stamp = (s: number) => `[${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}]`;

test('scripts: Latin, Han, Japanese (kana + kanji), Hangul', () => {
  assert.equal(scriptOf(EN[0]), 'latin');
  assert.equal(scriptOf(ZH[0]), 'han');
  assert.equal(scriptOf('夜の街を走る'), 'kana');
  assert.equal(scriptOf('우리는 밤을 달려'), 'hangul');
  assert.equal(scriptOf('...!!'), null);
  assert.equal(detectTextLanguage(EN.join('\n')).lang, 'en');
  assert.equal(detectTextLanguage(ES.join('\n')).lang, 'es');
  assert.equal(guessLatinLanguage('too short'), null);
  assert.deepEqual(languageFromHint('Spanish'), { script: 'latin', lang: 'es' });
  assert.deepEqual(languageFromHint('zh-CN'), { script: 'han', lang: 'zh' });
  assert.equal(languageFromHint('Auto-detect'), null);
});

test('bilingual LRC (original + Chinese translation on the same timestamp) keeps the English original only', () => {
  const rows: string[] = [];
  EN.forEach((l, i) => {
    rows.push(`${stamp(10 + i * 4)}${l}`);
    rows.push(`${stamp(10 + i * 4)}${ZH[i]}`);
  });
  rows.push(`${stamp(40)}oh oh oh`); // no translation: stays
  const out = stripTranslationRows(rows.join('\n'));
  assert.equal(/\p{Script=Han}/u.test(out), false);
  for (const l of EN) assert.ok(out.includes(l));
  assert.ok(out.includes('oh oh oh'));
});

test('bilingual LRC of a Chinese song with English translation rows keeps the Chinese original', () => {
  const rows: string[] = [];
  ZH.forEach((l, i) => {
    rows.push(`${stamp(5 + i * 3)}${l}`);
    rows.push(`${stamp(5 + i * 3)}${EN[i]}`);
  });
  const out = stripTranslationRows(rows.join('\n'), { script: 'han', lang: 'zh' });
  for (const l of ZH) assert.ok(out.includes(l));
  for (const l of EN) assert.ok(!out.includes(l));
});

test('bilingual LRC of a Spanish song with English rows keeps Spanish (same script, told apart by language)', () => {
  const rows: string[] = [];
  ES.forEach((l, i) => {
    rows.push(`${stamp(5 + i * 3)}${EN[i]}`); // translation written first on purpose
    rows.push(`${stamp(5 + i * 3)}${l}`);
  });
  const out = stripTranslationRows(rows.join('\n'), { script: 'latin', lang: 'es' });
  for (const l of ES) assert.ok(out.includes(l));
  for (const l of EN) assert.ok(!out.includes(l));
});

test('plain LRC and genuinely mixed songs are left alone', () => {
  const plain = EN.map((l, i) => `${stamp(i * 3)}${l}`).join('\n');
  assert.equal(stripTranslationRows(plain), plain);
  // a K-pop style song: Korean lines and real English lines, each on its own time
  const kpop = [`${stamp(1)}우리는 밤을 달려`, `${stamp(4)}hold my hand tonight`, `${stamp(7)}너의 이름을 불러`, `${stamp(10)}we never stop`].join('\n');
  assert.equal(stripTranslationRows(kpop), kpop);
});

test('plain lyrics alternating original / translation keep the original lines', () => {
  const alt = EN.flatMap((l, i) => [l, ZH[i]]).join('\n');
  const out = stripAlternatingTranslation(alt);
  assert.equal(out.split('\n').filter(Boolean).length, EN.length);
  assert.equal(/\p{Script=Han}/u.test(out), false);
  const mixed = ['우리는 밤을 달려', 'hold my hand tonight', 'we never stop', '너의 이름을 불러', '끝까지 가자', 'oh oh oh', 'yeah yeah'].join('\n');
  assert.equal(stripAlternatingTranslation(mixed), mixed);
});

test('NetEase answer with translation rows comes back as the original only', () => {
  const lrc = EN.flatMap((l, i) => [`${stamp(i * 4)}${l}`, `${stamp(i * 4)}${ZH[i]}`]).join('\n');
  const hit = parseNeteaseLyric({ lrc: { lyric: lrc } }, { title: 'Silver Bridge', artist: 'Test Band' });
  assert.ok(hit?.synced);
  assert.equal(/\p{Script=Han}/u.test(hit!.synced!), false);
  assert.equal(/\p{Script=Han}/u.test(hit!.plain || ''), false);
});

test('lyricsMatchSong: a translated version is rejected, the song-language one (and mixed K-pop) accepted', () => {
  const en = { script: 'latin' as const, lang: 'en' };
  assert.equal(lyricsMatchSong(ZH.join('\n'), en), false);
  assert.equal(lyricsMatchSong(EN.join('\n'), en), true);
  assert.equal(lyricsMatchSong(EN.join('\n'), { script: 'latin', lang: 'es' }), false);
  assert.equal(lyricsMatchSong(ES.join('\n'), { script: 'latin', lang: 'es' }), true);
  const kpop = ['우리는 밤을 달려', '너의 이름을 불러', 'hold my hand tonight', '끝까지 가자 우리 둘이서', 'we never stop'].join('\n');
  assert.equal(lyricsMatchSong(kpop, { script: 'hangul', lang: 'ko' }), true);
  assert.equal(lyricsMatchSong(EN.join('\n'), { script: 'hangul', lang: 'ko' }), false);
  assert.equal(lyricsMatchSong(ZH.join('\n'), null), true);
});

test('songLanguage: typed language, then heard words, then the candidates majority', () => {
  assert.equal(songLanguage({ hint: 'Korean', heard: EN.join(' ') })?.script, 'hangul');
  assert.equal(songLanguage({ heard: EN.join(' ') })?.lang, 'en');
  assert.equal(songLanguage({ candidates: [EN.join('\n'), EN.join('\n'), ZH.join('\n')] })?.lang, 'en');
  assert.equal(songLanguage({ candidates: [EN.join('\n'), ZH.join('\n')] }), null); // 1:1 can't tell
});

const T = (model: string, text: string, t0 = 0): ModelTranscript => {
  const toks = text.split(/\s+/).filter(Boolean);
  return { model, text, words: toks.map((w, i) => ({ text: w, start: t0 + i * 0.4, end: t0 + i * 0.4 + 0.35 })), segments: [] };
};

test('speech models: an answer translated into another script is left out of the vote', () => {
  const members = [
    { id: 'gemini', weight: 1.25, transcript: T('g', EN[0]) },
    { id: 'cf-whisper-turbo', weight: 1, transcript: T('w', ZH[0]) },
    { id: 'cf-nova-3', weight: 1, transcript: T('n', EN[0]) },
  ];
  const r = keepSongScriptMembers(members);
  assert.deepEqual(r.dropped.map((m) => m.id), ['cf-whisper-turbo']);
  // a lone answer in another script than the known song language
  const lone = keepSongScriptMembers([members[1]], { script: 'latin', lang: 'en' });
  assert.equal(lone.kept.length, 0);
  // a Korean song: Korean answers with English words are all kept
  const ko = keepSongScriptMembers([
    { id: 'a', weight: 1, transcript: T('a', '우리는 밤을 달려 hold my hand') },
    { id: 'b', weight: 1, transcript: T('b', '우리는 밤을 달려 hold my hand tonight') },
  ]);
  assert.equal(ko.dropped.length, 0);
});

test('ensemble runner: the translated answer never reaches the transcript', async () => {
  const wav = async () => ({ audio: new Blob([new Uint8Array(100)]), mime: 'audio/wav' });
  const adapter = (id: AsrAdapter['id'], t: ModelTranscript): AsrAdapter => ({ id, transcribe: async () => t });
  const r = await runSttEnsemble({
    windows: planSttWindows(10),
    adapters: [adapter('gemini', T('g', EN[2], 1)), adapter('cf-whisper-turbo', T('w', ZH[2].split('').join(' '), 1)), adapter('ovh-whisper-turbo', T('o', EN[2], 1))],
    parallel: 3,
    minAnswers: 2,
    prepareWindow: wav,
    promptFor: () => '',
  });
  assert.equal(/\p{Script=Han}/u.test(r.transcript.text), false);
  assert.ok(r.transcript.text.toLowerCase().includes('morning'));
  assert.ok(!(r.memberTranscripts || []).some((m) => m.source === 'cf-whisper-turbo'));
});

/* the user's screenshot, in shape (made-up words): English lines with tiny Chinese lines, each twice */
const line = (text: string, start: number, end: number) => ({ id: `l${start}`, text, start, end, words: [] as Array<{ text: string; start: number; end: number }> });

test('timed lines: squeezed / echoed translation lines go, the English lines stay', () => {
  const lines = [
    line(EN[0], 8.0, 10.9),
    line(ZH[0], 11.1, 11.3),
    line(ZH[0], 11.3, 11.6),
    line(EN[1], 11.6, 14.3),
    line(ZH[1], 14.3, 14.5),
    line('oh oh', 14.5, 14.8),
    line(ZH[1], 14.8, 15.0),
    line(EN[2], 16.3, 18.9),
  ];
  const r = dropTranslationLines(lines);
  assert.equal(r.dropped, 4);
  assert.deepEqual(r.lines.map((l) => l.text), [EN[0], EN[1], 'oh oh', EN[2]]);
});

test('timed lines: a genuine Korean verse in a mostly-English song stays; same-slot English under Chinese goes', () => {
  const mostlyEnglish = [line(EN[0], 0, 3), line(EN[1], 3.2, 6), line('우리는 밤을 달려 끝까지 가자', 6.3, 9.5), line(EN[2], 9.8, 12.5), line(EN[3], 12.8, 15)];
  assert.equal(dropTranslationLines(mostlyEnglish).dropped, 0);
  const chinese = [line(ZH[0], 0, 3), line(EN[0], 0.05, 3), line(ZH[1], 3.2, 6), line(EN[1], 3.2, 6), line(ZH[2], 6.2, 9), line('oh yeah', 9.4, 10.2)];
  const r = dropTranslationLines(chinese);
  assert.deepEqual(r.lines.map((l) => l.text), [ZH[0], ZH[1], ZH[2], 'oh yeah']);
});

test('timed lines: with the official lyrics known, a foreign line they do not have goes', () => {
  const lines = [line(EN[0], 0, 3), line(ZH[0], 3.2, 6.5), line(EN[1], 7, 10)];
  const r = dropTranslationLines(lines, { official: EN.join('\n') });
  assert.deepEqual(r.lines.map((l) => l.text), [EN[0], EN[1]]);
  // the typed language decides too
  assert.equal(dropTranslationLines([line(EN[0], 0, 3), line(ZH[0], 3.1, 3.3), line(EN[1], 4, 7)], { expected: languageFromHint('English') }).dropped, 1);
});

test('official-words merge: heard words in another script are not kept as "extras"', () => {
  const words = (text: string, t0: number) => text.split(' ').map((w, i) => ({ text: w, start: t0 + i * 0.3, end: t0 + i * 0.3 + 0.25 }));
  const heard = [
    { text: EN[0], start: 0, end: 2.4, words: words(EN[0], 0) },
    // a model's translation of the line, heard twice in the gap (the echo pair the merge used to keep)
    { text: `${ZH[0]} ${ZH[0]}`, start: 2.6, end: 3.0, words: [{ text: ZH[0], start: 2.6, end: 2.8 }, { text: ZH[0], start: 2.8, end: 3.0 }] },
    { text: EN[1], start: 3.2, end: 5.6, words: words(EN[1], 3.2) },
  ];
  const r = enforceOfficialWords(heard, [EN[0], EN[1]], 10);
  assert.ok(r);
  assert.equal(/\p{Script=Han}/u.test(r!.lines.map((l) => l.text).join(' ')), false);
  // an English echo the sheet does not have is still kept (ad-libs are real)
  const heard2 = [heard[0], { text: 'yeah yeah', start: 2.6, end: 3.0, words: [{ text: 'yeah', start: 2.6, end: 2.8 }, { text: 'yeah', start: 2.8, end: 3.0 }] }, heard[2]];
  const r2 = enforceOfficialWords(heard2, [EN[0], EN[1]], 10);
  assert.ok(r2 && r2.lines.map((l) => l.text).join(' ').includes('yeah'));
});

test('heard extra lines: confident Chinese words clear of the English lines are not added', () => {
  const zhWords = ['我们', '跑过', '银色', '的桥', '今晚'].map((t, i) => ({ text: t, start: 20 + i * 0.4, end: 20.35 + i * 0.4, confidence: 0.95 }));
  const out = heardExtraLines({ lines: [{ text: EN[0], start: 0, end: 3 }], officialText: EN.join('\n'), heardA: zhWords, heardB: zhWords, durationSec: 30 });
  assert.equal(out.length, 0);
  const enWords = ['thank', 'everybody', 'for', 'coming', 'out'].map((t, i) => ({ text: t, start: 20 + i * 0.4, end: 20.35 + i * 0.4, confidence: 0.95 }));
  assert.equal(heardExtraLines({ lines: [{ text: EN[0], start: 0, end: 3 }], officialText: EN.join('\n'), heardA: enWords, heardB: enWords, durationSec: 30 }).length, 1);
});

test('reference lyrics: a Chinese translated version never beats (or replaces) the English lyrics', async () => {
  const zhLrc = ZH.map((l, i) => `${stamp(i * 4)}${l}`).join('\n');
  const enLrc = EN.map((l, i) => `${stamp(i * 4)}${l}`).join('\n');
  const mk = (withEnglish: boolean) => async (url: string) => {
    const body = (j: unknown) => new Response(JSON.stringify(j), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.startsWith('/api/providers/lrclib/get')) return body({ track: withEnglish ? { trackName: 'Silver Bridge', artistName: 'Test Band', syncedLyrics: enLrc, plainLyrics: EN.join('\n') } : null });
    if (url.startsWith('/api/providers/lrclib/search')) return body({ tracks: [] });
    if (url.startsWith('/api/free-lyrics/search')) return body({ hits: [], lyrics: [{ source: 'netease', title: 'Silver Bridge', artist: 'Test Band', synced: zhLrc, plain: ZH.join('\n') }] });
    if (url.startsWith('/api/free-lyrics/more')) return body({ found: [] });
    return body({});
  };
  const a = await fetchReferenceLyrics({ fetchFn: mk(true), title: 'Silver Bridge', artist: 'Test Band' });
  assert.equal(a.best?.source, 'LRCLIB');
  assert.ok(a.all.every((r) => !/\p{Script=Han}/u.test(r.plain.join(' '))));
  // only the translated version, and the audio was heard in English: nothing (the heard words stay)
  const b = await fetchReferenceLyrics({ fetchFn: mk(false), title: 'Silver Bridge', artist: 'Test Band', heardText: `${EN[0]} ${EN[1]} ${EN[2]}` });
  assert.equal(b.best, null);
});

test('Translate lyrics is never inherited by new uploads from the default style', () => {
  const style = { animationStyle: 'kinetic-flip', lyricsTranslate: { on: true, to: 'en', show: 'translated' } } as const;
  assert.equal('lyricsTranslate' in styleWithoutTranslate(style), false);
  const prefs = sanitizePreferencesForCloud({ ownerId: 'u', theme: 'default', defaultAspectRatio: '16:9', defaultTimingOffsetMs: 0, autoSaveEnabled: true, defaultExportResolution: '1080p', defaultExportFps: 60, defaultStyle: style } as never, 'u');
  assert.equal('lyricsTranslate' in (prefs.defaultStyle as Record<string, unknown>), false);
});

test('loading an older project removes its translation lines (genuine lines untouched)', () => {
  const raw = [
    { id: 'a', text: EN[0], start: 8, end: 10.9 },
    { id: 'b', text: ZH[0], start: 11.1, end: 11.3 },
    { id: 'c', text: ZH[0], start: 11.3, end: 11.6 },
    { id: 'd', text: EN[1], start: 11.6, end: 14.3 },
  ];
  const out = sanitizeLoadedLyricLines(raw, 30);
  assert.deepEqual(out.map((l) => l.text), [EN[0], EN[1]]);
  const clean = sanitizeLoadedLyricLines([raw[0], raw[3]], 30);
  assert.equal(clean.length, 2);
});
