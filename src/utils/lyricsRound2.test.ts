/**
 * Lyric accuracy, round 2 (2026-12-27): Shazam-placed synced lyrics as the line skeleton (Diamonds
 * remix), remix tempo from heard anchors, mashups pinned per song (WannaBe x Macarena), and the extra
 * keyless lyric sources (#239) in the song finder's reference lookup.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { heardTimesSynthetic, lrcCoversClip, paceLines, pinReferenceLyrics, refineShazamPlacement, retimeWithHeard, shazamSkeleton } from './lyricsPin';
import { fetchReferenceLyrics, lrcTimesPlausible, withoutBackingVocals } from './songFinder';
import { artistForPart, dropUnsupportedLines, mashupParts, pinMashup } from './mashupPin';
import { hasPinnedOfficialLyrics, runPinStage } from './pinStage';
import { parseSyncedLrc } from './syncCore';

// Rihanna "Diamonds (Remix) [feat. Kanye West]" (LRCLIB 16083636) around the user's clip (starts 258.3 s in)
const DIAMONDS_LRC = `[04:12.47]Eye to eye so alive
[04:18.28]We're beautiful like diamonds in the sky
[04:22.07]Shine bright like a diamond
[04:24.53]Shine bright like a diamond
[04:27.12]Shine bright like a diamond
[04:30.18]
[04:32.37]Shine bright like a diamond
[04:34.96]Shine bright like a diamond
[04:37.55]Shine bright like a diamond
[04:39.76]Shine bright like a diamond
[04:41.48]
[04:50.00]So shine bright tonight, you and I
[04:55.00]Shining bright like a diamond
[05:00.00]We're beautiful like diamonds in the sky`;
const DIAMONDS_AT = 258.296;
const DIAMONDS_DUR = 23.47;

const words = (spec: string) =>
  spec.split(' ').map((x) => {
    const [t, s] = x.split('@');
    return { text: t, start: Number(s), end: Number(s) + 0.25 };
  });

test('Diamonds remix: the Shazam skeleton keeps exactly the synced lines of the clip, no album-chorus lines', () => {
  const entries = parseSyncedLrc(DIAMONDS_LRC);
  // what the transcriber heard: the album chorus mixed in ("Shining bright", an extra "We're beautiful")
  const heard = words(
    'We\'re@0.4 beautiful@0.8 like@1.9 diamonds@2.3 in@3.0 the@3.3 sky@3.6 Shine@4.2 bright@4.5 like@4.9 a@5.2 diamond@5.5 Shine@6.6 bright@7.0 like@7.3 a@7.6 diamond@8.0 Shining@9.2 bright@9.6 like@9.9 a@10.2 diamond@10.5 We\'re@10.9 beautiful@11.2 like@11.6 diamonds@12.0 in@12.3 the@12.5 sky@12.8 Shine@14.5 bright@14.8 like@15.2 a@15.5 diamond@15.8 Shine@17.1 bright@17.4 like@17.8 a@18.1 diamond@18.4 Shine@19.7 bright@20.0 like@20.3 a@20.6 diamond@20.9'
  );
  const heardLines = [{ text: heard.map((w) => w.text).join(' '), start: 0.4, end: 21, words: heard }];
  const pin = pinReferenceLyrics({ heardLines, durationSec: DIAMONDS_DUR, ref: { entries, plain: entries.map((e) => e.text).filter(Boolean) }, songSecAtClipStart: DIAMONDS_AT, speed: 1, shazamSure: true });
  assert.ok(pin);
  assert.equal(pin!.how, 'shazam-lrc');
  const texts = pin!.lines.map((l) => l.text);
  assert.equal(texts.filter((t) => t === 'Shine bright like a diamond').length, 7, texts.join(' | '));
  assert.equal(texts.filter((t) => /beautiful/.test(t)).length, 1);
  assert.ok(!texts.some((t) => /Shining|tonight/.test(t)));
  // the heard line starts are ~0.4 s late everywhere: that is the transcriber's delay, the LRC starts stay
  const shine = pin!.lines.filter((l) => l.text.startsWith('Shine'));
  const lrcStarts = [3.774, 6.234, 8.824, 14.074, 16.664, 19.254, 21.464];
  shine.forEach((l, i) => assert.ok(Math.abs(l.start - lrcStarts[i]) <= 0.3, `line ${i} at ${l.start}`));
  // no word runs faster than 0.15 s
  for (const l of pin!.lines) for (let k = 1; k < l.words.length; k++) assert.ok(l.words[k].start - l.words[k - 1].start >= 0.149);
});

test('without shazamSure the heard alignment path is unchanged (name / lyric-search matches)', () => {
  const entries = parseSyncedLrc(DIAMONDS_LRC);
  assert.equal(lrcCoversClip(entries, DIAMONDS_AT, 1, DIAMONDS_DUR), true);
  assert.equal(lrcCoversClip(entries, 400, 1, DIAMONDS_DUR), false, 'past the end of the lyrics');
});

test('made-up heard times (even spacing) are not used for timing', () => {
  const even = Array.from({ length: 20 }, (_, i) => ({ text: 'w' + i, start: i * 0.727, end: i * 0.727 + 0.5 }));
  assert.equal(heardTimesSynthetic(even), true);
  const real = words('a@0.1 b@0.42 c@0.61 d@1.3 e@1.52 f@2.4 g@2.62 h@2.99 i@3.8 j@4.05');
  assert.equal(heardTimesSynthetic(real), false);
  const entries = parseSyncedLrc(DIAMONDS_LRC);
  const sk = shazamSkeleton({ entries, durationSec: DIAMONDS_DUR, songSecAtClipStart: DIAMONDS_AT, speed: 1, heard: even.map((w, i) => ({ ...w, text: i % 2 ? 'shine' : 'bright' })) });
  assert.ok(sk);
  assert.equal(sk!.anchored, 0);
  assert.ok(Math.abs(sk!.lines[1].start - 3.774) < 0.05);
});

test('remix tempo: a sped-up clip is refined from 5+ heard line starts; 3 starts are not enough', () => {
  const lrc = Array.from({ length: 12 }, (_, i) => `[00:${String(10 + i * 3).padStart(2, '0')}.00]Line number ${i} goes here`).join('\n');
  const entries = parseSyncedLrc(lrc);
  const speed = 1.25;
  const at = 10;
  // clip time = (song - at) / 1.25; Shazam said speed 1.2 (close but wrong)
  const heard = entries.flatMap((e) => {
    const t = (e.time - at) / speed + 0.05;
    return [{ text: 'Line', start: t, end: t + 0.2 }, { text: 'number', start: t + 0.25, end: t + 0.45 }];
  }).filter((w) => w.start < 25);
  const r = refineShazamPlacement(entries, heard, at, 1.2, 25);
  assert.equal(r.refined, true);
  assert.ok(Math.abs(r.speed - 1.25) < 0.02, String(r.speed));
  const few = refineShazamPlacement(entries, heard.slice(0, 6), at, 1.2, 25);
  assert.equal(few.refined, false);
});

test('retimeWithHeard: words after a moved anchor take that anchor\'s offset (not 0)', () => {
  const lines = [
    { text: 'Rage, love, lust, on fire', start: 11.53, end: 13.5, words: ['Rage,', 'love,', 'lust,', 'on', 'fire'].map((t, k) => ({ text: t, start: 11.53 + k * 0.39, end: 11.9 + k * 0.39 })) },
    { text: 'Forgive me', start: 18.15, end: 19, words: [{ text: 'Forgive', start: 18.15, end: 18.5 }, { text: 'me', start: 18.5, end: 18.8 }] },
  ];
  const heard = words('Raise,@11.94 love,@12.44 lust,@12.94 all@13.59 fire@14.24 God@17.70 give@18.20 me@18.46');
  const out = retimeWithHeard(lines, heard, 1.0).lines;
  const fire = out[0].words[4].start;
  assert.ok(fire > 13.3 && fire < 14.0, `fire at ${fire}`);
  assert.ok(Math.abs(out[1].words[0].start - 18.15) < 0.15, `Forgive at ${out[1].words[0].start}`);
  // order inside every line is kept
  for (const l of out) for (let k = 1; k < l.words.length; k++) assert.ok(l.words[k].start > l.words[k - 1].start);
});

test('paceLines: no two words of a line under 0.16 s apart, and never past the next line', () => {
  const ls = paceLines(
    [
      { text: 'a b c d', start: 1, end: 2, words: [1, 1.05, 1.1, 1.15].map((s, k) => ({ text: 'abcd'[k], start: s, end: s + 0.05 })) },
      { text: 'e', start: 1.8, end: 2.2, words: [{ text: 'e', start: 1.8, end: 2.2 }] },
    ],
    10
  );
  const w = ls[0].words;
  for (let k = 1; k < w.length; k++) assert.ok(w[k].start - w[k - 1].start >= 0.159);
  assert.ok(w[w.length - 1].start < 1.8);
});

test('LRC with every line at the same timestamp (Megalobiz) is plain text', () => {
  assert.equal(lrcTimesPlausible(parseSyncedLrc('[00:00.00]a b\n[00:00.00]c d\n[00:00.00]e f\n[00:00.00]g h')), false);
  assert.equal(lrcTimesPlausible(parseSyncedLrc(DIAMONDS_LRC)), true);
});

test('mashup titles split into their songs; plain titles do not', () => {
  assert.deepEqual(mashupParts('WannaBe X Macarena mashup'), ['WannaBe', 'Macarena']);
  assert.deepEqual(mashupParts('Wannabe / Macarena'), ['Wannabe', 'Macarena']);
  assert.deepEqual(mashupParts('Mashup of Toxic vs Gasolina'), ['Toxic', 'Gasolina']);
  assert.deepEqual(mashupParts('Diamonds (Remix) [feat. Kanye West]'), []);
  assert.deepEqual(mashupParts('Me and Bobby McGee'), []);
  assert.deepEqual(mashupParts('Rock & Roll (Radio Edit)'), []);
  assert.equal(artistForPart('Macarena', [{ title: 'Macarena', artist: 'Los del Rio' }, { title: 'WannaBe X Macarena mashup', artist: 'ProSound' }]), 'Los del Rio');
  assert.equal(artistForPart('WannaBe', [{ title: 'WannaBe X Macarena mashup', artist: 'ProSound' }]), '');
});

const WANNABE = `[00:20.00]I'll tell you what I want, what I really, really want
[00:22.50]So tell me what you want, what you really, really want
[00:25.00]I wanna, I wanna, I wanna, I wanna, I wanna really
[00:27.50]Really, really wanna zigazig ah`;
const MACARENA = `[00:10.00]Dale a tu cuerpo alegría Macarena
[00:13.00]Que tu cuerpo es pa' darle alegría y cosa buena
[00:16.00]Dale a tu cuerpo alegría, Macarena
[00:19.00]Hey Macarena`;

test('pinMashup: each line pinned to the song its heard words match; hallucinations dropped', () => {
  const heard = words(
    "I'll@0.3 tell@0.55 you@0.8 what@1.0 I@1.25 want@1.5 what@1.8 I@2.0 really@2.3 really@2.6 want@2.9 So@3.1 tell@3.3 me@3.5 what@3.8 you@4.0 want@4.3 She's@6.0 right@6.3 now@6.6 Dale@10.2 a@10.5 tu@10.7 cuerpo@11.0 alegría@11.5 Macarena@12.1 Que@13.2 tu@13.5 cuerpo@13.8 es@14.1 pa'@14.3 darle@14.6 alegría@15.0"
  );
  const heardLines = [{ text: heard.map((w) => w.text).join(' '), start: 0.3, end: 15.3, words: heard }];
  const ref = (lrc: string) => {
    const e = parseSyncedLrc(lrc);
    return { entries: e, plain: e.map((x) => x.text).filter(Boolean) };
  };
  const mp = pinMashup({ heardLines, durationSec: 18, parts: [{ part: 'WannaBe', ref: ref(WANNABE) }, { part: 'Macarena', ref: ref(MACARENA) }] });
  assert.ok(mp);
  const texts = mp!.lines.map((l) => l.text);
  assert.ok(texts.some((t) => /tell you what I want/.test(t)), texts.join(' | '));
  assert.ok(texts.some((t) => /Dale a tu cuerpo/.test(t)), texts.join(' | '));
  assert.ok(!texts.some((t) => /She's|right now/.test(t)));
  assert.ok(mp!.parts.includes('WannaBe') && mp!.parts.includes('Macarena'));
  for (let i = 1; i < mp!.lines.length; i++) assert.ok(mp!.lines[i].start >= mp!.lines[i - 1].start);
  // without any timing to trust, lines that no song contains are dropped
  const kept = dropUnsupportedLines([{ text: 'I love you, Macarena, that your body.' }, { text: 'Dale a tu cuerpo alegría Macarena' }, { text: "She's right now!" }], [ref(WANNABE), ref(MACARENA)]);
  assert.deepEqual(kept.map((l) => l.text), ['Dale a tu cuerpo alegría Macarena']);
});

type Json = Record<string, unknown>;
const resp = (j: Json, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });

test('reference lookup asks the extra sources once (/api/free-lyrics/more with the NetEase id), drops credit lines, keeps LRCLIB first on a tie', async () => {
  const urls: string[] = [];
  const syncedA = '[00:01.00]Pro Sound\n[00:02.00]First sung line here\n[00:05.00]Second sung line here\n[00:08.00]Third sung line here';
  const fetchFn = async (url: string) => {
    urls.push(url);
    if (url.startsWith('/api/providers/lrclib/get')) return resp({ track: null });
    if (url.startsWith('/api/providers/lrclib/search')) return resp({ tracks: [] });
    if (url.startsWith('/api/free-lyrics/search')) return resp({ hits: [{ hit: { source: 'netease', id: '123', title: 'Song', artist: 'Pro Sound' } }], lyrics: [] });
    if (url.startsWith('/api/free-lyrics/more'))
      return resp({
        found: [
          { source: 'music-utils', title: 'Song', artist: 'Pro Sound', synced: syncedA, plain: null },
          { source: 'lyricsplus', title: 'Song', artist: 'Pro Sound', synced: syncedA, plain: null, wordLevel: true },
          { source: 'megalobiz', title: 'Song', artist: 'Pro Sound', synced: '[00:00.00]First sung line here\n[00:00.00]Second sung line here\n[00:00.00]Third sung line here', plain: null },
        ],
      });
    return resp({}, 404);
  };
  const r = await fetchReferenceLyrics({ fetchFn, title: 'Song', artist: 'Pro Sound', heardText: 'first sung line here second sung line' });
  const search = urls.find((u) => u.startsWith('/api/free-lyrics/search'))!;
  assert.match(search, /more=0/);
  const more = urls.find((u) => u.startsWith('/api/free-lyrics/more'))!;
  assert.match(more, /neteaseId=123/);
  assert.equal(r.best?.source, 'lyricsplus', 'word-synced first among line-synced sources');
  assert.equal(r.best?.wordLevel, true);
  assert.ok(!r.best!.plain.some((l) => /Pro Sound/.test(l)), 'credit line dropped');
  assert.equal(r.all.find((x) => x.source === 'megalobiz')?.entries, null, 'all-zero timestamps are plain');
});

test('pin stage: a mashup without its own lyrics is pinned from its songs', async () => {
  const heard = words(
    "I'll@0.3 tell@0.55 you@0.8 what@1.0 I@1.25 want@1.5 what@1.8 I@2.0 really@2.3 really@2.6 want@2.9 So@3.1 tell@3.3 me@3.5 what@3.8 you@4.0 want@4.3 Dale@10.2 a@10.5 tu@10.7 cuerpo@11.0 alegría@11.5 Macarena@12.1"
  );
  const heardLines = [{ text: heard.map((w) => w.text).join(' '), start: 0.3, end: 12.4, words: heard }];
  const fetchFn = async (url: string) => {
    const u = decodeURIComponent(url);
    if (u.startsWith('/api/providers/lrclib/get')) return resp({ track: null });
    if (u.startsWith('/api/providers/lrclib/search')) {
      if (/track_name=WannaBe&/i.test(u)) return resp({ tracks: [{ trackName: 'Wannabe', artistName: 'Spice Girls', syncedLyrics: WANNABE, plainLyrics: null }] });
      if (/track_name=Macarena&/i.test(u)) return resp({ tracks: [{ trackName: 'Macarena', artistName: 'Los del Rio', syncedLyrics: MACARENA, plainLyrics: null }] });
      return resp({ tracks: [] });
    }
    return resp({}, 404);
  };
  let n = 0;
  const r = await runPinStage({
    fetchFn,
    lines: [{ id: 'x', text: 'I love you, Macarena, that your body.', start: 10, end: 12, words: [] }],
    heardLines,
    durationSec: 18,
    fileName: 'clip.mp4',
    shazam: { title: 'WannaBe X Macarena mashup', artist: 'ProSound', songSecAtClipStart: 0, speed: 1 },
    newId: () => `l${n++}`,
  });
  assert.equal(r.song?.pinned, 'mashup');
  const texts = r.lines.map((l) => l.text).join(' | ');
  assert.match(texts, /tell you what I want/);
  assert.match(texts, /Dale a tu cuerpo/);
  assert.doesNotMatch(texts, /I love you/);
});

test('pin stage runs even when the song agent "verified" the words (the deployed Gemini path used to skip it)', async () => {
  const entries = DIAMONDS_LRC;
  // Gemini's instant sync: album-chorus words, verified at 0.9
  const gem = [
    { text: "We're beautiful like diamonds in the sky", start: 0.4, end: 3.6 },
    { text: 'Shine bright like a diamond', start: 4.2, end: 6.0 },
    { text: 'Shining bright like a diamond', start: 6.6, end: 8.4 },
    { text: "We're beautiful like diamonds in the sky", start: 9.0, end: 12.0 },
  ].map((l, i) => ({ id: 'g' + i, ...l, words: l.text.split(' ').map((w, k, a) => ({ text: w, start: l.start + ((l.end - l.start) * k) / a.length, end: l.start + ((l.end - l.start) * (k + 1)) / a.length })) }));
  const fetchFn = async (url: string) => {
    const u = decodeURIComponent(url);
    if (u.startsWith('/api/providers/shazam')) return resp({ match: { title: 'Diamonds (Remix) [feat. Kanye West]', artist: 'Rihanna', speed: 1 }, offsetSec: DIAMONDS_AT + 2, sample: { atSec: 2, speed: 1 } });
    if (u.startsWith('/api/providers/lrclib/get')) return resp({ track: { trackName: 'Diamonds (Remix) [feat. Kanye West]', artistName: 'Rihanna', syncedLyrics: entries, plainLyrics: null } });
    return resp({}, 404);
  };
  let n = 0;
  const r = await runPinStage({
    fetchFn,
    lines: gem,
    heardLines: gem,
    durationSec: DIAMONDS_DUR,
    fileName: 'clip.mp4',
    shazamSamples: [{ uri: 'x', atSec: 2 }],
    pipelineSong: { title: 'Diamonds', artist: 'Rihanna', confidence: 0.9 },
    wordsAreOfficial: true,
    newId: () => `l${n++}`,
  });
  assert.equal(r.song?.pinned, 'shazam-lrc');
  const texts = r.lines.map((l) => l.text);
  assert.equal(texts.filter((t) => t === 'Shine bright like a diamond').length, 7, texts.join(' | '));
  assert.ok(!texts.some((t) => /Shining/.test(t)));
  assert.match(r.status, /Pinned ✓/);
  assert.match(r.status, /Lyrics: LRCLIB synced/);
});

test('status line says why nothing was pinned', async () => {
  const fetchFn = async () => resp({}, 404);
  const r = await runPinStage({ fetchFn, lines: [], heardLines: [], durationSec: 10, fileName: 'x.mp4', titleHint: 'Some Song', artistHint: 'Someone', newId: () => 'x' });
  assert.match(r.status, /Not pinned: no lyrics found for "Some Song"/);
});

test('pinned official lyrics are only re-timed by AI Resync / Improve sync', () => {
  assert.equal(hasPinnedOfficialLyrics({ song: { title: 'Diamonds', artist: 'Rihanna', confidence: 0.9, signals: ['shazam'], pinned: 'shazam-lrc' } }, [{ text: 'Shine bright like a diamond' }]), true);
  assert.equal(hasPinnedOfficialLyrics({ song: { title: 'Diamonds', artist: 'Rihanna', confidence: 0.9, signals: ['shazam'] } }, [{ text: 'x' }]), false);
  assert.equal(hasPinnedOfficialLyrics(null), false);
  assert.equal(hasPinnedOfficialLyrics({ song: { title: 'D', artist: '', confidence: 1, signals: [], pinned: 'aligned' } }, [{ text: '  ' }]), false);
});

test('stage notes in asterisks are not sung lines; line starts stay near the LRC; clip-end words are cut, not squeezed', () => {
  assert.equal(withoutBackingVocals('*Speed up!*'), '');
  assert.equal(withoutBackingVocals('Rage *Speed up!*'), 'Rage');
  const line = (text: string, start: number, end: number) => {
    const ws = text.split(' ');
    return { text, start, end, words: ws.map((w, i) => ({ text: w, start: start + ((end - start) * i) / ws.length, end: start + ((end - start) * (i + 1)) / ws.length })) };
  };
  // a heard first word 0.45 s after the LRC line start: the line start stays on the LRC time
  const re = retimeWithHeard([line('Rage love lust on fire', 3.8, 6.0)], [{ text: 'Rage', start: 4.25, end: 4.5 }, { text: 'love', start: 4.6, end: 4.9 }], 1.0, 1.5, true, 0.35);
  assert.ok(Math.abs(re.lines[0].words[0].start - 3.8) < 0.01, String(re.lines[0].words[0].start));
  // 10 words in the clip's last 1.3 s: the ones past the end are cut, no word < 0.16 s apart
  const paced = paceLines([line('Pop that ass to the left and the right ay ay', 14.4, 15.7)], 15.7);
  const st = paced[0].words.map((w) => w.start);
  assert.ok(st.every((t, i) => i === 0 || t - st[i - 1] >= 0.159), st.join(','));
  assert.ok(paced[0].words.length < 10);
});
