import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { cleanLyricLineBrackets, cleanLyricLinesBrackets, cleanLyricTextBrackets, hasBracketOrNote, isNonSungGroup, lyricsTextForSync } from './lyricClean';
import { holdLyricsForDisplay, DEFAULT_DISPLAY_HOLD } from './displayHold';
import { exportToEnhancedLRC, exportToLRC, exportToSRT, exportToTXT, exportToVTT, normalizeLyricLines, sanitizeLoadedLyricLines } from './lyrics';
import { buildIlhamTokens, layoutIlhamRows } from './ilhamStyle';

const BRACKETS = /[[\](){}\uFF08\uFF09\uFF3B\uFF3D\u3010\u3011\uFF5B\uFF5D<>]/;

// words left out: an untimed text line (older saves / pasted text can have none)
const line = (text: string, words?: Array<[string, number, number]>, extra: Partial<LyricLine> = {}): LyricLine => ({
  id: 'l1',
  text,
  start: words?.length ? words[0][1] : 0,
  end: words?.length ? words[words.length - 1][2] : 3,
  ...(words ? { words: words.map(([t, s, e]) => ({ text: t, start: s, end: e })) } : {}),
  ...extra,
}) as LyricLine;

test('tag and header lines are dropped whole', () => {
  for (const t of ['[Chorus]', '[Verse 1]', '[Verse 2: Drake]', '[Pre-Chorus]', '(Chorus)', '[Music]', '(instrumental)', '♪', '♪ ♪', '[Ariana Grande]', '(x2)', '{Outro}', '（Intro）', '[?]', '()', '(spoken)']) {
    assert.equal(cleanLyricTextBrackets(t), '', t);
  }
});

test('tags inside a line go, the sung words stay', () => {
  assert.equal(cleanLyricTextBrackets('Hello [Music] world'), 'Hello world');
  assert.equal(cleanLyricTextBrackets('♪ la la love you ♪'), 'la la love you');
  assert.equal(cleanLyricTextBrackets('Stay (feat. Rihanna)'), 'Stay');
  assert.equal(cleanLyricTextBrackets('I love you, [Chorus]'), 'I love you');
  assert.equal(cleanLyricTextBrackets('{whispering} come here'), 'come here');
  assert.equal(cleanLyricTextBrackets('Why ( ) not'), 'Why not');
  assert.equal(cleanLyricTextBrackets('[?] words here'), 'words here');
});

test('sung words in brackets keep their words without the brackets', () => {
  assert.equal(cleanLyricTextBrackets('Baby (oh-oh), come on'), 'Baby oh-oh, come on');
  assert.equal(cleanLyricTextBrackets('I want it that way (I want it that way)'), 'I want it that way I want it that way');
  assert.equal(cleanLyricTextBrackets('(Ooh) yeah'), 'Ooh yeah');
  assert.equal(cleanLyricTextBrackets('You and me (yeah),'), 'You and me yeah');
  // an echo of the word just sung is a backing vocal, even when the word looks like a direction
  assert.equal(cleanLyricTextBrackets('Why you always talking (talking)'), 'Why you always talking talking');
  assert.equal(cleanLyricTextBrackets('I keep crying (crying)'), 'I keep crying crying');
  // a bracket inside a word
  assert.equal(cleanLyricTextBrackets('girl(s) like me'), 'girls like me');
  assert.equal(cleanLyricTextBrackets('Me(oh) hey'), 'Me oh hey');
  // stray, unmatched brackets
  assert.equal(cleanLyricTextBrackets('hold on) to me'), 'hold on to me');
  assert.equal(cleanLyricTextBrackets('[wake me up'), 'wake me up');
});

test('what counts as not sung', () => {
  for (const c of ['Chorus', 'Verse 2', 'Verse 1: Drake', 'x3', '2x', 'feat. SZA', 'Instrumental break', 'laughs', 'whispering', 'Repeat chorus', '?', '']) assert.equal(isNonSungGroup(c), true, c);
  for (const c of ['oh-oh', 'yeah', 'wake me up', 'I want it that way', 'ooh', 'into you']) assert.equal(isNonSungGroup(c), false, c);
});

test('timed words: brackets removed, each word keeps its own time, backing marked', () => {
  const l = line('Hold on (wake me up), [Music]', [
    ['Hold', 0, 0.5],
    ['on', 0.5, 1],
    ['(wake', 1.2, 1.6],
    ['me', 1.6, 2],
    ['up),', 2, 2.4],
    ['[Music]', 2.5, 3],
  ]);
  const c = cleanLyricLineBrackets(l)!;
  assert.equal(c.text, 'Hold on wake me up');
  assert.deepEqual(
    c.words!.map((w) => [w.text, w.start, w.end, w.backing === true]),
    [
      ['Hold', 0, 0.5, false],
      ['on', 0.5, 1, false],
      ['wake', 1.2, 1.6, true],
      ['me', 1.6, 2, true],
      ['up', 2, 2.4, true],
    ]
  );
  assert.equal(c.start, 0);
  assert.equal(c.end, 2.4);
  assert.equal(c.id, 'l1');
});

test('timed words: a word split by a bracket shares its time; AI square-bracket ad-libs are sung', () => {
  const c = cleanLyricLineBrackets(line('[ayy] Me(oh)', [['[ayy]', 0, 0.5], ['Me(oh)', 0.5, 1.5]]))!;
  assert.equal(c.text, 'ayy Me oh');
  assert.deepEqual(c.words!.map((w) => [w.text, w.start, w.end, !!w.backing]), [
    ['ayy', 0, 0.5, true],
    ['Me', 0.5, 1, false],
    ['oh', 1, 1.5, true],
  ]);
});

test('timed line: a bracketed word with no real timing is dropped, untimed text keeps it', () => {
  const l: LyricLine = { id: 'x', text: 'go (go) now', start: 0, end: 2, words: [{ text: 'go', start: 0, end: 0.5 }, { text: '(go)', start: NaN, end: NaN }, { text: 'now', start: 1, end: 1.5 }] };
  const c = cleanLyricLineBrackets(l)!;
  // NaN words make the line not word-timed: sung group words are kept, placed on the line span
  assert.equal(c.text, 'go go now');
  assert.equal(cleanLyricTextBrackets('go (go) now'), 'go go now');
});

test('a whole line of only tags is dropped, lines without brackets are untouched (same object)', () => {
  const keep = line('just a normal line', [['just', 0, 0.3], ['a', 0.3, 0.5], ['normal', 0.5, 1], ['line', 1, 1.4]]);
  assert.equal(cleanLyricLineBrackets(keep), keep);
  assert.equal(cleanLyricLineBrackets(line('[Instrumental]', [['[Instrumental]', 0, 3]])), null);
  const arr = [keep];
  assert.equal(cleanLyricLinesBrackets(arr), arr);
  const mixed = cleanLyricLinesBrackets([line('[Chorus]'), keep, line('(oh-oh) yeah')]);
  assert.deepEqual(mixed.map((l) => l.text), ['just a normal line', 'oh-oh yeah']);
});

test('never a bracket or note in the output (any input)', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const bits = ['(', ')', '[', ']', '{', '}', '♪', 'oh', 'yeah', 'Chorus', 'love', ',', '-', ' ', ' ', 'x2', ':', 'music', 'baby', '（', '）'];
  for (let i = 0; i < 2000; i++) {
    let s = '';
    const n = 1 + Math.floor(rnd() * 14);
    for (let k = 0; k < n; k++) s += bits[Math.floor(rnd() * bits.length)];
    const out = cleanLyricTextBrackets(s);
    assert.equal(hasBracketOrNote(out), false, `${JSON.stringify(s)} -> ${JSON.stringify(out)}`);
    assert.ok(!/\s{2}/.test(out) && out === out.trim(), `spaces: ${JSON.stringify(out)}`);
  }
});

test('display (every style, preview and video export): no brackets on screen', () => {
  const lines: LyricLine[] = [
    line('Into you (into you)', [['Into', 0, 0.4], ['you', 0.4, 0.8], ['(into', 0.9, 1.2], ['you)', 1.2, 1.5]], { id: 'a' }),
    line('[Chorus]', [['[Chorus]', 1.6, 2]], { id: 'b' }),
    line('so baby come light me up', undefined, { id: 'c', start: 2.2, end: 4 }),
  ];
  const shown = holdLyricsForDisplay(lines, 6, DEFAULT_DISPLAY_HOLD);
  assert.deepEqual(shown.map((l) => l.text), ['Into you into you', 'so baby come light me up']);
  for (const l of shown) for (const w of l.words || []) assert.ok(!BRACKETS.test(w.text), w.text);
  // the "[Chorus]" tag still stops the line before from holding into it
  assert.ok(shown[0].end <= 1.6 + 1e-9);
});

test('exports (SRT / VTT / LRC / enhanced LRC / TXT): lyric text has no brackets', () => {
  const lyrics: LyricLine[] = [
    line('[Verse 1]', undefined, { id: 'h', start: 0, end: 1, section: 'Verse 1' }),
    line('Baby (oh-oh) come on', [['Baby', 1, 1.4], ['(oh-oh)', 1.4, 1.9], ['come', 2, 2.3], ['on', 2.3, 2.6]], { id: 'a', section: 'Verse 1' }),
    line('Hello ♪ [Music]', undefined, { id: 'b', start: 3, end: 4, section: 'Chorus' }),
  ];
  const project = { title: 'T', artist: 'A', album: '', lyrics, timingOffsetMs: 0 };
  const stripFormatTags = (s: string) => s.replace(/ --> /g, ' ').replace(/\[(?:\d{2}:\d{2}\.\d{2}|ti:[^\]]*|ar:[^\]]*|al:[^\]]*|offset:[^\]]*)\]/g, '').replace(/<\d{2}:\d{2}\.\d{2}>/g, '');
  for (const out of [stripFormatTags(exportToSRT(lyrics)), stripFormatTags(exportToVTT(lyrics)), stripFormatTags(exportToLRC(project)), stripFormatTags(exportToEnhancedLRC(project)), exportToTXT(project)]) {
    assert.ok(!BRACKETS.test(out), out);
    assert.ok(!out.includes('Verse 1') && !out.includes('Music') && !out.includes('♪'), out);
    assert.ok(out.includes('oh-oh'), out);
  }
});

test('saved projects from before are clean once loaded; backing survives normalize', () => {
  const loaded = sanitizeLoadedLyricLines(
    [
      { id: 'a', text: '[Chorus]', start: 0, end: 1 },
      { id: 'b', text: 'Into you (into you)', start: 1, end: 3, words: [{ text: 'Into', start: 1, end: 1.4 }, { text: 'you', start: 1.4, end: 1.8 }, { text: '(into', start: 2, end: 2.4 }, { text: 'you)', start: 2.4, end: 2.8 }] },
    ],
    10
  );
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].text, 'Into you into you');
  assert.deepEqual(loaded[0].words!.map((w) => !!w.backing), [false, false, true, true]);
  const again = normalizeLyricLines(loaded, 10);
  assert.deepEqual(again[0].words!.map((w) => !!w.backing), [false, false, true, true]);
});

test('the sync models still see backing vocals in brackets', () => {
  const l = cleanLyricLineBrackets(line('Hold on (wake me up)', [['Hold', 0, 0.5], ['on', 0.5, 1], ['(wake', 1.2, 1.6], ['me', 1.6, 2], ['up)', 2, 2.4]]))!;
  assert.equal(lyricsTextForSync([l, line('plain line')]), 'Hold on (wake me up)\nplain line');
});

test('ilham still puts backing vocals on their own row (no brackets in the text)', () => {
  const l = cleanLyricLineBrackets(line('Hold on (wake me up)', [['Hold', 0, 0.5], ['on', 0.5, 1], ['(wake', 1.2, 1.6], ['me', 1.6, 2], ['up)', 2, 2.4]]))!;
  const toks = buildIlhamTokens(l);
  assert.deepEqual(toks.map((t) => t.bracket), [false, false, true, true, true]);
  assert.ok(toks.every((t) => !BRACKETS.test(t.text)));
  const rows = layoutIlhamRows(toks, (s) => s.length * 10, 40);
  assert.ok(rows.some((r) => r.bracket) && rows.some((r) => !r.bracket));
});
test('stretched spellings show the plain word (ne-e-ed -> need)', () => {
  // the user's screenshot: "i got everythin' you ne-e-ed" -> "i got everythin' you need"
  assert.equal(cleanLyricTextBrackets("i got everythin' you ne-e-ed"), "i got everythin' you need");
  const pairs: Array<[string, string]> = [
    ['ne-e-ed', 'need'], ['ne-e-e-ed', 'need'], ['lo-o-ove', 'love'], ['lo-o-o-ove', 'love'], ['ye-e-es', 'yes'],
    ['ba-a-ack', 'back'], ['ple-e-ease', 'please'], ['go-o-oone', 'gone'], ['co-o-ome', 'come'], ['ba-a-ad', 'bad'],
    ['fore-e-ever', 'forever'], ['fee-e-el', 'feel'], ['be-e-elieve', 'believe'], ['see-e-e', 'see'], ['me-e-e', 'me'],
    ['he-e-art', 'heart'], ['swee-e-et', 'sweet'], ['ba-a-by', 'baby'], ['cra-a-azy', 'crazy'], ['mi-i-ine', 'mine'],
    ['ti-i-ime', 'time'], ['li-i-ife', 'life'], ['gi-i-irl', 'girl'], ['wo-o-orld', 'world'], ['sta-a-ay', 'stay'],
    ['te-e-ell', 'tell'], ['ye-e-ah', 'yeah'], ['NE-E-ED', 'NEED'], ['Ne-e-ed', 'Need'], ['ne-e-ed,', 'need'], ['ne-e-ed and', 'need and'],
  ];
  for (const [a, b] of pairs) assert.equal(cleanLyricTextBrackets(a), b, a);
  // word-timed line: the word is fixed, its timing kept
  const l = line("i got everythin' you ne-e-ed", [['i', 0, 0.2], ['got', 0.2, 0.4], ["everythin'", 0.4, 1], ['you', 1, 1.4], ['ne-e-ed', 1.4, 2]]);
  const c = cleanLyricLineBrackets(l)!;
  assert.equal(c.text, "i got everythin' you need");
  assert.deepEqual(c.words!.map((w) => w.text), ['i', 'got', "everythin'", 'you', 'need']);
  assert.deepEqual(c.words!.map((w) => [w.start, w.end]), [[0, 0.2], [0.2, 0.4], [0.4, 1], [1, 1.4], [1.4, 2]]);
  assert.deepEqual(cleanLyricLinesBrackets([l]).map((x) => x.text), ["i got everythin' you need"]);
  // display hold (every style) shows the plain word too
  const shown = holdLyricsForDisplay([c], 5, DEFAULT_DISPLAY_HOLD);
  assert.equal(shown[0].text, "i got everythin' you need");
});
test('real stutters and ordinary hyphenated words are left alone', () => {
  for (const t of ['tha-tha-tha-that', 's-s-s-star', 'b-b-b-baby', 'la-la-la', 'oh-oh-oh', 'o-o-oh', 'go-go-go', 'bye-bye', 'yeah-yeah', 'twenty-one', 'good-bye', 'rock-and-roll', 'up-to-date', 'well-known', 'x-ray', 'jack-o-lantern', 'rock-a-billy', 'man-o-war', 'ne-ne-need', 'g-g-going', 'lo-lo-love']) {
    assert.equal(cleanLyricTextBrackets(t), t, t);
  }
  const keep = line('just a normal line', [['just', 0, 0.3], ['a', 0.3, 0.5], ['normal', 0.5, 1], ['line', 1, 1.4]]);
  assert.equal(cleanLyricLineBrackets(keep), keep);
});
