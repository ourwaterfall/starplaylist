/**
 * ourplaylist v2 v23 (2027-01-01): the effect patterns (which lines / words an effect takes) and the
 * pattern maths: Normal words / Big words / Both, then Every word / First word / Last word / Every Nth
 * word / Picked words (line-level effects count lines instead of words).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OP2_FX_KINDS,
  OP2_FX_KIND_LABELS,
  OP2_FX_PATTERN_BIG,
  OP2_FX_PATTERN_BOTH,
  OP2_FX_PATTERN_DEFAULT,
  OP2_FX_PATTERN_MAX_PICKED,
  OP2_FX_PATTERN_NORMAL,
  OP2_FX_PATTERN_RANGES,
  OP2_FX_PICKS,
  OP2_FX_PICK_LABELS,
  OP2_FX_PICK_LABELS_LINE,
  formatOp2PickedWords,
  op2FxKindMatch,
  op2FxLineApplies,
  op2FxLineCounts,
  op2FxPickMatch,
  op2FxWordApplies,
  parseOp2PickedWords,
  sanitizeOp2FxPattern,
  sanitizeOp2PickedWords,
  type Op2FxPattern,
} from './op2FxPattern';

const pat = (p: Partial<Op2FxPattern>): Op2FxPattern => ({ ...OP2_FX_PATTERN_DEFAULT, ...p });
type L = { big: boolean; words: string[] };
const ln = (big: boolean, words = ['a', 'b', 'c']): L => ({ big, words });
// normal, big, normal, big, normal
const PLAN = { lines: [ln(false), ln(true, ['x', 'y']), ln(false), ln(true, ['z']), ln(false)] };

test('picked words: "1, 3, 5-7" reads as a list and writes back as ranges', () => {
  assert.deepEqual(parseOp2PickedWords('1, 3, 5-7'), [1, 3, 5, 6, 7]);
  assert.deepEqual(parseOp2PickedWords('7-5'), [5, 6, 7]);
  assert.deepEqual(parseOp2PickedWords('2;2; 2'), [2]);
  assert.deepEqual(parseOp2PickedWords('abc, 0, -3, 4x, '), []);
  assert.deepEqual(parseOp2PickedWords('1-999'), Array.from({ length: OP2_FX_PATTERN_MAX_PICKED }, (_, i) => i + 1));
  assert.equal(formatOp2PickedWords([1, 3, 4, 5, 9]), '1, 3-5, 9');
  assert.equal(formatOp2PickedWords([]), '');
  assert.equal(formatOp2PickedWords(parseOp2PickedWords('2, 4-6')), '2, 4-6');
  // the list as saved: whole numbers 1 - 99, sorted, no repeats, at most 40
  assert.deepEqual(sanitizeOp2PickedWords(['3', 1, 1, 0, 100, 2.4, null]), [1, 2, 3]);
  assert.deepEqual(sanitizeOp2PickedWords('5-6'), [5, 6]);
  assert.deepEqual(sanitizeOp2PickedWords(undefined, [4]), [4]);
  assert.equal(sanitizeOp2PickedWords(Array.from({ length: 90 }, (_, i) => i + 1)).length, OP2_FX_PATTERN_MAX_PICKED);
});

test('kind: Normal words / Big words / Both (labels and match)', () => {
  assert.deepEqual(OP2_FX_KINDS, ['normal', 'big', 'both']);
  assert.equal(OP2_FX_KIND_LABELS.normal, 'Normal words');
  assert.equal(OP2_FX_KIND_LABELS.big, 'Big words');
  assert.equal(OP2_FX_KIND_LABELS.both, 'Both');
  assert.equal(op2FxKindMatch('normal', false), true);
  assert.equal(op2FxKindMatch('normal', true), false);
  assert.equal(op2FxKindMatch('big', true), true);
  assert.equal(op2FxKindMatch('big', false), false);
  assert.equal(op2FxKindMatch('both', true) && op2FxKindMatch('both', false), true);
});

test('pick: every / first / last / every Nth / picked over 5 items', () => {
  const hit = (pick: Op2FxPattern['pick'], idx1: number, every = 2, picked: number[] = [2, 4]) => op2FxPickMatch({ pick, every, picked }, idx1, 5);
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => hit('all', i)), [true, true, true, true, true]);
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => hit('first', i)), [true, false, false, false, false]);
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => hit('last', i)), [false, false, false, false, true]);
  // every Nth counts from the first: 1st, 3rd, 5th
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => hit('every', i)), [true, false, true, false, true]);
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => hit('every', i, 1)), [true, true, true, true, true]);
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => hit('picked', i)), [false, true, false, true, false]);
  assert.equal(hit('all', 0), false);
  assert.equal(hit('all', 6), true);
  assert.equal(hit('all', NaN), false);
  assert.deepEqual(OP2_FX_PICKS, ['all', 'first', 'last', 'every', 'picked']);
  assert.equal(OP2_FX_PICK_LABELS.picked, 'Picked words');
  assert.equal(OP2_FX_PICK_LABELS_LINE.picked, 'Picked lines');
  assert.equal(OP2_FX_PICK_LABELS.every, 'Every Nth word');
  assert.equal(OP2_FX_PICK_LABELS_LINE.every, 'Every Nth line');
});

test('line counts: normal lines, big screens, big words', () => {
  assert.deepEqual(op2FxLineCounts(PLAN), { normal: 3, big: 2, bigWords: 3 });
  assert.deepEqual(op2FxLineCounts({ lines: [] }), { normal: 0, big: 0, bigWords: 0 });
});

test('line-level pattern: counts the lines of its kind over the song', () => {
  const hit = (p: Partial<Op2FxPattern>) => PLAN.lines.map((l) => op2FxLineApplies(pat(p), PLAN, l));
  // kind normal: every normal line (as before)
  assert.deepEqual(hit({ kind: 'normal', pick: 'all' }), [true, false, true, false, true]);
  // kind big: only the big screens
  assert.deepEqual(hit({ kind: 'big', pick: 'all' }), [false, true, false, true, false]);
  // both: every line
  assert.deepEqual(hit({ kind: 'both', pick: 'all' }), [true, true, true, true, true]);
  // first / last among the normal lines (indices 0 and 4), among the big screens (1 and 3)
  assert.deepEqual(hit({ kind: 'normal', pick: 'first' }), [true, false, false, false, false]);
  assert.deepEqual(hit({ kind: 'normal', pick: 'last' }), [false, false, false, false, true]);
  assert.deepEqual(hit({ kind: 'big', pick: 'first' }), [false, true, false, false, false]);
  assert.deepEqual(hit({ kind: 'big', pick: 'last' }), [false, false, false, true, false]);
  // both + first = the very first line; both + last = the very last
  assert.deepEqual(hit({ kind: 'both', pick: 'first' }), [true, false, false, false, false]);
  assert.deepEqual(hit({ kind: 'both', pick: 'last' }), [false, false, false, false, true]);
  // every Nth line of that kind: the 3 normal lines (1st and 3rd = indices 0 and 4), the 2 big screens (1st)
  assert.deepEqual(hit({ kind: 'normal', pick: 'every', every: 2 }), [true, false, false, false, true]);
  assert.deepEqual(hit({ kind: 'big', pick: 'every', every: 2 }), [false, true, false, false, false]);
  // picked lines (1-based): the 2nd normal line (index 2), the 2nd big screen (index 3)
  assert.deepEqual(hit({ kind: 'normal', pick: 'picked', picked: [2] }), [false, false, true, false, false]);
  assert.deepEqual(hit({ kind: 'big', pick: 'picked', picked: [2] }), [false, false, false, true, false]);
  // a line that is not in the plan (a preview / a test) counts as the first
  assert.equal(op2FxLineApplies(pat({ kind: 'normal', pick: 'first' }), PLAN, { big: false }), true);
  assert.equal(op2FxLineApplies(pat({ kind: 'normal', pick: 'last' }), PLAN, { big: false }), false);
  assert.equal(op2FxLineApplies(pat({ kind: 'big', pick: 'all' }), PLAN, { big: false }), false);
});

test('word-level pattern: counts the words inside the line', () => {
  const hit = (p: Partial<Op2FxPattern>, big = false, n = 4) => [0, 1, 2, 3].map((w) => op2FxWordApplies(pat(p), big, w, n));
  assert.deepEqual(hit({ kind: 'normal', pick: 'all' }), [true, true, true, true]);
  assert.deepEqual(hit({ kind: 'big', pick: 'all' }), [false, false, false, false]);
  assert.deepEqual(hit({ kind: 'big', pick: 'all' }, true), [true, true, true, true]);
  assert.deepEqual(hit({ kind: 'both', pick: 'first' }, true), [true, false, false, false]);
  assert.deepEqual(hit({ kind: 'normal', pick: 'last' }), [false, false, false, true]);
  assert.deepEqual(hit({ kind: 'normal', pick: 'every', every: 2 }), [true, false, true, false]);
  assert.deepEqual(hit({ kind: 'normal', pick: 'picked', picked: [2, 4] }), [false, true, false, true]);
  // out of the line's words: never
  assert.equal(op2FxWordApplies(pat({ pick: 'all' }), false, -1, 4), false);
  assert.equal(op2FxWordApplies(pat({ pick: 'all' }), false, 4, 4), false);
  // the presets
  assert.deepEqual(OP2_FX_PATTERN_NORMAL, { kind: 'normal', pick: 'all', every: 2, picked: [] });
  assert.deepEqual(OP2_FX_PATTERN_BIG, { kind: 'big', pick: 'all', every: 2, picked: [] });
  assert.deepEqual(OP2_FX_PATTERN_BOTH, { kind: 'both', pick: 'all', every: 2, picked: [] });
});

test('sanitize: unknown kinds / picks fall back, numbers clamp, picked list cleaned', () => {
  assert.deepEqual(sanitizeOp2FxPattern(undefined), OP2_FX_PATTERN_DEFAULT);
  assert.deepEqual(sanitizeOp2FxPattern({ kind: 'nope', pick: 'nope', every: 99, picked: '1, 3-4' }), { kind: 'both', pick: 'all', every: OP2_FX_PATTERN_RANGES.every[1], picked: [1, 3, 4] });
  assert.deepEqual(sanitizeOp2FxPattern({ kind: 'big', pick: 'picked', every: 0, picked: [3, 1, 1, 0, 500] }), { kind: 'big', pick: 'picked', every: OP2_FX_PATTERN_RANGES.every[0], picked: [1, 3] });
  assert.deepEqual(sanitizeOp2FxPattern({ kind: 'normal' }, { kind: 'big', pick: 'last', every: 3, picked: [2] }), { kind: 'normal', pick: 'last', every: 3, picked: [2] });
  // never shares the default's arrays
  const a = sanitizeOp2FxPattern(undefined);
  a.picked.push(7);
  assert.deepEqual(OP2_FX_PATTERN_DEFAULT.picked, []);
});
