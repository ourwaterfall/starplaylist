import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeProfanityBlurPx,
  containsCurseWord,
  isCurseWord,
  maskCurseWord,
  maskProfanityInText,
  shouldBlurLyricWord,
} from './profanity';

test('detects common curse words across cases, punctuation, and masked spellings', () => {
  const curses = [
    'fuck',
    'FUCK',
    'Fucking',
    "fuckin'",
    'motherfucker',
    'shit',
    'bullshit,',
    '"bitch!"',
    'bitches',
    'bitch-ass',
    'ass',
    'asshole',
    'dumbass',
    'dick',
    'cock',
    'pussy',
    'cunt',
    'whore',
    'slut',
    'bastard',
    'damn',
    'goddamn',
    'f*ck',
    'f**k',
    's**t',
    'b*tch',
  ];

  for (const word of curses) {
    assert.equal(isCurseWord(word), true, `Expected curse word match for: ${word}`);
    assert.equal(shouldBlurLyricWord(word, true), true);
    assert.equal(shouldBlurLyricWord(word, false), false, `Respects disabled toggle for: ${word}`);
  }
});

test('never false-positives on clean English words containing substrings', () => {
  const cleanWords = [
    'class',
    'classic',
    'glass',
    'grass',
    'pass',
    'passion',
    'bass',
    'mass',
    'sass',
    'assume',
    'assist',
    'assassin',
    'hello',
    'shell',
    'bell',
    'dwell',
    'cocktail',
    'peacock',
    'cockpit',
    'scunthorpe',
    'therapist',
    'snicker',
    'dickens',
    'title',
    'titanic',
    'push',
    'compass',
    'the',
    'and',
    'baby',
    'girl',
    'bonnie',
  ];

  for (const word of cleanWords) {
    assert.equal(isCurseWord(word), false, `Unexpected false-positive on clean word: ${word}`);
    assert.equal(maskCurseWord(word), word, `Should leave clean word untouched: ${word}`);
  }
});

test('masks curse words to first-letter dashed shorthand while preserving case and punctuation', () => {
  assert.equal(maskCurseWord('bitch'), 'b-');
  assert.equal(maskCurseWord('BITCH!'), 'B-!');
  assert.equal(maskCurseWord('"shit,"'), '"s-,"');
  assert.equal(maskCurseWord('fucking'), 'f-');
  assert.equal(maskCurseWord('bitch-ass'), 'b--a-');
  assert.equal(maskCurseWord('fuck/shit'), 'f-/s-');
  assert.equal(
    maskProfanityInText('what the fuck is that bitch doing, classic!', true),
    'what the f- is that b- doing, classic!'
  );
  assert.equal(
    maskProfanityInText('what the fuck is that bitch doing', false),
    'what the fuck is that bitch doing'
  );
});

test('detects whether a lyric line contains a curse word and scales blur radius cleanly', () => {
  assert.equal(containsCurseWord('what the fuck is going on', true), true);
  assert.equal(containsCurseWord('what the fuck is going on', false), false);
  assert.equal(containsCurseWord('hey baby girl we classic tonight', true), false);

  assert.ok(computeProfanityBlurPx(24) >= 7);
  assert.ok(computeProfanityBlurPx(140) > computeProfanityBlurPx(40));
  assert.ok(computeProfanityBlurPx(400) <= 72);
});
