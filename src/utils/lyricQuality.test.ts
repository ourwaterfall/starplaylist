import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessLyricsText,
  assessTimedLyrics,
  chooseVerifiedLines,
  cleanLyricsText,
  cleanTimedLines,
  enforceOfficialWords,
  isPlaceholderLyrics,
  officialLines,
  readsAsOfficial,
} from './lyricQuality';

const SONG = [
  'i thought you were the one',
  'but no one ever told me',
  'your words cut deeper than a knife',
  'now i need someone to breathe me back to life',
  'needle and the thread gotta get you out of my head',
  'needle and the thread gonna wind up dead',
].join('\n');

const timedFrom = (text: string, t0 = 1, wordSec = 0.4) => {
  let t = t0;
  return text.split('\n').map((line) => {
    const words = line.split(/\s+/).filter(Boolean).map((w) => {
      const x = { text: w, start: t, end: t + wordSec * 0.9 };
      t += wordSec;
      return x;
    });
    t += 0.6;
    return { text: line, start: words[0].start, end: words[words.length - 1].end, words };
  });
};

test('placeholder answers are never lyrics', () => {
  for (const junk of ['[Music]', '[music]', '(instrumental)', '♪', '♪ ♪ ♪', '[Music]\n[Applause]', 'Thanks for watching!', 'la la la la la la', 'yeah yeah yeah yeah', '', '   ', 'No lyrics', 'This song is an instrumental', 'Lyrics not available', '(inaudible)', '[Instrumental Break]\n♪']) {
    assert.equal(isPlaceholderLyrics(junk), true, `should reject ${JSON.stringify(junk)}`);
  }
  assert.equal(isPlaceholderLyrics(SONG), false);
  assert.equal(isPlaceholderLyrics('oh baby please stay'), false);
});

test('tags are stripped from text but sung words stay', () => {
  const t = cleanLyricsText('[Verse 1]\n♪ i thought you were the one ♪\n[Music]\nbut no one (oh yeah) ever told me\n[00:12.34] your words cut deeper');
  assert.equal(t, 'i thought you were the one\nbut no one (oh yeah) ever told me\nyour words cut deeper');
});

test('a one-line "[music]" result fails the check, a short clip with real words passes', () => {
  const junk = [{ text: '[Music]', start: 0, end: 30, words: [{ text: '[Music]', start: 0, end: 30 }] }];
  const a = assessTimedLyrics(junk, { durationSec: 30 });
  assert.equal(a.ok, false);
  assert.equal(a.words, 0);
  // a 15 s clip with one real line is fine
  assert.equal(assessTimedLyrics(timedFrom('your words cut deeper than a knife'), { durationSec: 15 }).ok, true);
  // a 3 min song with two short lines is not
  assert.equal(assessTimedLyrics(timedFrom('oh yeah baby\ncome on now'), { durationSec: 180 }).ok, false);
  // far fewer words than the official sung part
  assert.equal(assessTimedLyrics(timedFrom('i thought you were the one'), { expectedWords: 50 }).ok, false);
});

test('cleanTimedLines drops tag words and caption lines but keeps word times', () => {
  const lines = [
    { id: 'a', text: '[Music] i thought you were', start: 0, end: 3, words: [{ text: '[Music]', start: 0, end: 1 }, { text: 'i', start: 1, end: 1.2 }, { text: 'thought', start: 1.2, end: 1.6 }, { text: 'you', start: 1.6, end: 1.8 }, { text: 'were', start: 1.8, end: 2.1 }] },
    { id: 'b', text: 'Thank you for watching', start: 4, end: 6, words: [] },
    { id: 'c', text: '♪', start: 6, end: 7, words: [{ text: '♪', start: 6, end: 7 }] },
  ];
  const out = cleanTimedLines(lines);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'a');
  assert.equal(out[0].text, 'i thought you were');
  assert.equal(out[0].start, 1);
  assert.deepEqual(out[0].words.map((w) => w.start), [1, 1.2, 1.6, 1.8]);
});

test('officialLines rejects provider placeholders', () => {
  assert.deepEqual(officialLines('[Instrumental]'), []);
  assert.deepEqual(officialLines(''), []);
  assert.equal(officialLines(`[Chorus]\n${SONG}`).length, 6);
});

test('chooseVerifiedLines: a "[music]" listen no longer throws the official lyrics away for a full song', () => {
  // old behaviour: the heard text was "[Music]", so the sung part was unknown and the official lyrics were dropped
  const full = chooseVerifiedLines({ official: SONG, heard: '[Music]', durationSec: 200, officialDurationSec: 205 });
  assert.ok(full);
  assert.equal(full!.how, 'whole-song');
  assert.equal(full!.lines.length, 6);
  // a sped-up whole song (0.8x length) still counts
  assert.ok(chooseVerifiedLines({ official: SONG, heard: '', durationSec: 164, officialDurationSec: 205 }));
  // a 25 s clip with no usable listen: cannot place the words safely
  assert.equal(chooseVerifiedLines({ official: SONG, heard: '[Music]', durationSec: 25, officialDurationSec: 205 }), null);
  // a clip with a real listen gets only its part
  const part = chooseVerifiedLines({ official: SONG, heard: 'needle and the thread gotta get you out my head\nneedle and the thread gonna wind up dead', durationSec: 25, officialDurationSec: 205 });
  assert.ok(part);
  assert.equal(part!.how, 'sung-part');
  assert.deepEqual(part!.lines, SONG.split('\n').slice(4));
  // an instrumental provider entry is never used
  assert.equal(chooseVerifiedLines({ official: '[Instrumental]', heard: SONG, durationSec: 200, officialDurationSec: 200 }), null);
});

test('enforceOfficialWords: the official words win, the heard words only give the timing', () => {
  const official = SONG.split('\n');
  // what the AI heard: misheard words, a missed word, an extra tag
  const heardText = ['i thought you was the one', 'but no one ever told me', 'your words cut deeper than a nice', 'now i need someone to breathe me back to life', '[Music]', 'needle in the thread gotta get you out of my head', 'needle and the thread gonna wind up dead'].join('\n');
  const timed = timedFrom(heardText);
  const r = enforceOfficialWords(timed, official, 60);
  assert.ok(r);
  assert.equal(readsAsOfficial(r!.lines, official), true);
  assert.equal(r!.lines.length, 6);
  assert.ok(r!.matched > 0.85);
  assert.ok(r!.respelled >= 2);
  // the timing comes from the heard words: "knife" sits where "nice" was heard
  const nice = timed[2].words[6];
  const knife = r!.lines[2].words[6];
  assert.equal(knife.text, 'knife');
  assert.ok(Math.abs(knife.start - nice.start) < 0.002);
  // words are in order and never overlap
  const flat = r!.lines.flatMap((l) => l.words);
  for (let i = 1; i < flat.length; i++) assert.ok(flat[i].start > flat[i - 1].start);
});

test('enforceOfficialWords fills words nobody timed between their neighbours', () => {
  const official = ['your words cut deeper than a knife'];
  const timed = [{ text: 'your words deeper knife', start: 1, end: 4, words: [{ text: 'your', start: 1, end: 1.3 }, { text: 'words', start: 1.4, end: 1.8 }, { text: 'deeper', start: 2.4, end: 2.9 }, { text: 'knife', start: 3.6, end: 4 }] }];
  const r = enforceOfficialWords(timed, official, 10);
  assert.ok(r);
  const ws = r!.lines[0].words;
  assert.deepEqual(ws.map((w) => w.text), official[0].split(' '));
  const cut = ws[2];
  assert.ok(cut.start >= 1.8 && cut.end <= 2.4 + 1e-6, `cut placed between words and deeper (${cut.start}-${cut.end})`);
});

test('enforceOfficialWords refuses a mapping that does not match', () => {
  const r = enforceOfficialWords(timedFrom('completely different words sung here tonight baby'), SONG.split('\n'), 30);
  assert.equal(r, null);
  assert.equal(enforceOfficialWords([], SONG.split('\n'), 30), null);
});

test('assessLyricsText counts only sung words', () => {
  const a = assessLyricsText('[Music]\n♪\n[Applause]\nhello');
  assert.equal(a.words, 1);
  assert.equal(a.ok, false);
});

test('chooseVerifiedLines uses Shazam offset + synced LRC to slice the exact sung section of a clip', () => {
  const lrc = [
    '[00:10.00] Intro verse line one',
    '[00:15.00] Intro verse line two',
    '[01:10.00] Bridge line one here',
    '[01:15.00] Bridge line two here',
    '[01:20.00] Bridge line three here',
  ].join('\n');
  const plain = lrc.replace(/\[\d{2}:\d{2}\.\d{2}\]\s*/g, '');
  const chosen = chooseVerifiedLines({
    official: plain,
    heard: '[Music]',
    durationSec: 18,
    officialDurationSec: 180,
    syncedLyrics: lrc,
    songSecAtClipStart: 69,
    speedHint: 1,
  });
  assert.ok(chosen);
  assert.equal(chosen!.how, 'sung-part');
  assert.deepEqual(chosen!.lines, ['Bridge line one here', 'Bridge line two here', 'Bridge line three here']);
});
