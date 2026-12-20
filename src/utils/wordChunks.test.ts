import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_WORD_CHUNKS, wordChunks } from './wordChunks';

const steps = (w: string) => wordChunks(w).map((c) => c.text);

test('chunks: the examples from the brief', () => {
  assert.deepEqual(steps('perfection'), ['per', 'perfect', 'perfection']);
  assert.deepEqual(steps('nothing'), ['noth', 'nothing']);
  assert.deepEqual(steps('I'), ['I']);
  const ex = steps('extraordinary');
  assert.ok(ex.length >= 2 && ex.length <= MAX_WORD_CHUNKS, ex.join(' '));
  assert.equal(ex[ex.length - 1], 'extraordinary');
});

test('chunks: one-syllable and short words appear whole', () => {
  for (const w of ['I', 'the', 'love', 'smile', 'loved', 'trap,', "can't", "you're", 'beez', 'OOOHHHH', '2024', 'yeah']) {
    assert.deepEqual(steps(w), [w], w);
  }
});

test('chunks: split at syllables and endings, not letters', () => {
  const cases: Record<string, string[]> = {
    perfect: ['per', 'perfect'],
    everything: ['every', 'everything'],
    somebody: ['some', 'somebody'],
    together: ['to', 'togeth', 'together'],
    remember: ['re', 'remem', 'remember'],
    little: ['lit', 'little'],
    baby: ['ba', 'baby'],
    question: ['quest', 'question'],
    wanted: ['want', 'wanted'],
    saying: ['say', 'saying'],
    dangerous: ['dan', 'danger', 'dangerous'],
    butterfly: ['but', 'butter', 'butterfly'],
    'nothing,': ['noth', 'nothing,'],
    'Perfection!': ['Per', 'Perfect', 'Perfection!'],
    "somebody's": ['some', "somebody's"],
    'be-beez': ['be', 'be-beez'],
    EVERYTHING: ['EVERY', 'EVERYTHING'],
  };
  for (const [w, want] of Object.entries(cases)) assert.deepEqual(steps(w), want, w);
});

test('chunks: every word, 1-4 steps, growing prefixes, shares sum to 1, last = word', () => {
  const words = 'a I am the you perfection extraordinary unbelievable imagination beautiful supercalifragilistic everybody memories hello whatever forever lyrics be-be-beez mthafckas café niño 你好 ok OK!'.split(' ');
  for (const w of words) {
    const cs = wordChunks(w);
    assert.ok(cs.length >= 1 && cs.length <= MAX_WORD_CHUNKS, w);
    assert.equal(cs[cs.length - 1].text, w, w);
    let prev = '';
    for (const c of cs) {
      assert.ok(w.startsWith(c.text), `${w}: ${c.text}`);
      assert.ok(c.text.length > prev.length, `${w}: grows`);
      assert.ok(cs.length === 1 || c.text.replace(/[^\p{L}]/gu, '').length >= 2, `${w}: no 1-letter step`);
      prev = c.text;
    }
    assert.ok(Math.abs(cs.reduce((a, c) => a + c.share, 0) - 1) < 1e-9, w);
  }
});
