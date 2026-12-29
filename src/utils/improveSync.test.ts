import test from 'node:test';
import { revealPaceFloor, RUN_MAX_SHIFT, RUN_NEIGHBOUR_SHIFT } from './renderTimings';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { LyricLine } from '../types/studio';
import { alignCandidate, buildConsensus, describeImprove, flattenWords, improveSyncLines, MIN_WORD_SEC, type ImproveLine, type SyncCandidate } from './improveSync';
import { buildOp2Plan, OP2_DEFAULTS, OP2_MIN_REVEAL_GAP } from './ourplaylist2Style';
import { DEFAULT_DISPLAY_HOLD, heldDisplayLyrics } from './displayHold';
import { splitDisplayLyrics } from './displayLines';

/*
 * Regression fixture (2026-12-22): the user's sped-up edit, exported after PR 104. Old = the word
 * times that export shows; candidates = two Whisper models' word timestamps of the same audio; gt =
 * their mean where both heard the word. Lyrics / transcripts are ROT13 (edit distances unchanged).
 */
const fx = JSON.parse(readFileSync(new URL('./__fixtures__/improve-sync-sped-up-clip.json', import.meta.url), 'utf8')) as {
  durationSec: number;
  lines: ImproveLine[];
  gt: Array<number | null>;
  candidates: Record<string, Array<{ text: string; start: number; end: number }>>;
};
const small: SyncCandidate = { source: 'groq-whisper', words: fx.candidates['whisper-small'] };
const medium: SyncCandidate = { source: 'whisperx', words: fx.candidates['whisper-medium'] };

function errors(lines: ImproveLine[]): number[] {
  const starts = flattenWords(lines).map((w) => w.start);
  const out: number[] = [];
  fx.gt.forEach((g, j) => {
    if (g !== null) out.push(starts[j] - g);
  });
  return out;
}
const mae = (e: number[]) => e.reduce((a, x) => a + Math.abs(x), 0) / e.length;
const within = (e: number[], s: number) => e.filter((x) => Math.abs(x) <= s).length / e.length;

test('fixture: the exported timing is the reported bug (early first, then late)', () => {
  const e = errors(fx.lines);
  assert.ok(e.length >= 70);
  assert.ok(mae(e) > 0.9, `old MAE ${mae(e)}`);
  assert.ok(within(e, 0.15) < 0.3);
});

test('Improve sync on the fixture: every scored word within 150 ms of the vocals', () => {
  const r = improveSyncLines(fx.lines, [small, medium], { durationSec: fx.durationSec });
  const e = errors(r.lines);
  assert.ok(mae(e) < 0.05, `MAE ${mae(e)}`);
  assert.ok(within(e, 0.15) >= 0.97, `≤150 ms ${within(e, 0.15)}`);
  assert.ok(e.every((x) => x > -0.15), 'no word shows early');
  // the report names the early verse and the late ending
  assert.ok(r.report.offsetSections.some((s) => s.offsetSec <= -1 && s.from < 12), JSON.stringify(r.report.offsetSections));
  assert.ok(r.report.offsetSections.some((s) => s.offsetSec >= 0.8 && s.to > 35), JSON.stringify(r.report.offsetSections));
  assert.ok(r.report.confidenceAfter > r.report.confidenceBefore + 0.5);
  assert.ok(describeImprove(r.report).includes('confidence'));
});

test('Improve sync on the fixture: each model alone still fixes it (leave-one-out)', () => {
  for (const c of [small, medium]) {
    const e = errors(improveSyncLines(fx.lines, [c], { durationSec: fx.durationSec }).lines);
    assert.ok(mae(e) < 0.15, `${c.source} MAE ${mae(e)}`);
    assert.ok(within(e, 0.3) >= 0.9, `${c.source} ≤300 ms ${within(e, 0.3)}`);
  }
});

test('Improve sync on the fixture: a pass that repeats the old (wrong) timing is out-voted', () => {
  const wrong: SyncCandidate = { source: 'gemini-words', words: flattenWords(fx.lines) };
  for (const set of [[small, medium, wrong], [medium, wrong]]) {
    const e = errors(improveSyncLines(fx.lines, set, { durationSec: fx.durationSec }).lines);
    assert.ok(mae(e) < 0.1, `MAE ${mae(e)}`);
    assert.ok(within(e, 0.15) >= 0.85, `≤150 ms ${within(e, 0.15)}`);
  }
});

test('Improve sync never adds, drops or renames words or lines; keeps ids, order and locks', () => {
  const lines = fx.lines.map((l, i) => ({ ...l, id: `L${i}`, locked: i === 10 }));
  const r = improveSyncLines(lines, [small, medium], { durationSec: fx.durationSec });
  assert.equal(r.lines.length, lines.length);
  r.lines.forEach((l, i) => {
    assert.equal(l.id, lines[i].id);
    assert.equal(l.text, lines[i].text);
    assert.deepEqual(l.words.map((w) => w.text), lines[i].words.map((w) => w.text));
    assert.ok(l.start <= l.end);
    for (const w of l.words) assert.ok(w.end >= w.start + MIN_WORD_SEC - 1e-9);
  });
  assert.deepEqual(r.lines[10], lines[10], 'locked line untouched');
  const starts = flattenWords(r.lines).map((w) => w.start);
  for (let j = 1; j < starts.length; j++) assert.ok(starts[j] >= starts[j - 1], `word ${j} in order`);
  for (let i = 1; i < r.lines.length; i++) assert.ok(r.lines[i].start >= r.lines[i - 1].start);
  assert.equal(r.report.lockedLines, 1);
});

test('Improve sync with no usable source changes nothing', () => {
  const r = improveSyncLines(fx.lines, [{ source: 'groq-whisper', words: [] }], { durationSec: fx.durationSec });
  assert.deepEqual(
    flattenWords(r.lines).map((w) => w.start),
    flattenWords(fx.lines).map((w) => w.start)
  );
  assert.equal(r.report.sources.length, 0);
});

test('a line ends where its last word stops (no long hang before the next line)', () => {
  const r = improveSyncLines(fx.lines, [small, medium], { durationSec: fx.durationSec });
  // "just hate the crime" used to hang ~4.7 s; now it leaves within LINE_TAIL_SEC of its last word
  r.lines.forEach((l) => assert.ok(l.end - l.words[l.words.length - 1].end <= 0.25 + 1e-9));
});

test('a duplicated line goes to the first copy: nothing shows before it is sung', () => {
  const L = (text: string, t0: number): ImproveLine => {
    const ws = text.split(' ').map((w, k) => ({ text: w, start: t0 + k * 0.2, end: t0 + k * 0.2 + 0.15 }));
    return { text, start: t0, end: t0 + 1, words: ws };
  };
  const lines = [L('one two', 0), L('fly high now', 2), L('fly high now', 2.6), L('last word', 3.2)];
  const heard = [
    { text: 'one', start: 1, end: 1.2 },
    { text: 'two', start: 1.3, end: 1.5 },
    { text: 'fly', start: 4, end: 4.2 },
    { text: 'high', start: 4.3, end: 4.5 },
    { text: 'now', start: 4.6, end: 4.8 },
    { text: 'last', start: 6, end: 6.2 },
    { text: 'word', start: 6.3, end: 6.5 },
  ];
  const r = improveSyncLines(lines, [{ source: 'whisperx', words: heard }], { durationSec: 8 });
  assert.equal(r.lines[1].start, 4);
  assert.ok(r.lines[2].start >= 4.6 && r.lines[2].start < 6, `second copy after the first: ${r.lines[2].start}`);
  assert.deepEqual(r.report.unheardLines, [2]);
});

test('alignment keeps repeated words in order and tolerates mishearings', () => {
  const target = ['run', 'rabbit', 'run', 'rabid', 'run', 'run'].map((t, i) => ({ text: t, start: 10 + i }));
  const cand = [
    { text: 'Run,', start: 5, end: 5.3 },
    { text: 'rabbit,', start: 5.4, end: 5.7 },
    { text: 'run,', start: 5.8, end: 6 },
    { text: 'rabbit', start: 6.1, end: 6.4 },
    { text: 'run', start: 6.5, end: 6.7 },
    { text: 'run', start: 6.8, end: 7 },
  ];
  const a = alignCandidate(target, cand);
  assert.deepEqual(a.map((x) => x?.start), [5, 5.4, 5.8, 6.1, 6.5, 6.8]);
  const c = buildConsensus(target, [{ source: 'whisperx', words: cand }]);
  assert.ok(c.every((x) => x.start !== null));
});

test('the ourplaylist v2 renderer shows each word exactly when its time says (timing problems are in the data, not the renderer)', () => {
  const r = improveSyncLines(fx.lines, [small, medium], { durationSec: fx.durationSec });
  const lyrics = r.lines.map((l, i) => ({ ...l, id: `L${i}` })) as LyricLine[];
  const display = splitDisplayLyrics(heldDisplayLyrics(lyrics, fx.durationSec));
  const sung = flattenWords(r.lines).map((w) => w.start);
  const shownBy = (s: typeof OP2_DEFAULTS) => {
    const plan = buildOp2Plan(display, s, fx.durationSec);
    const shown: number[] = [];
    for (const l of plan.lines) for (let w = 0; w < l.words.length; w++) shown.push(l.steps.find((x) => x.w === w)!.t);
    assert.equal(shown.length, sung.length);
    return shown;
  };
  // Per screen: on time, except words sung faster than the minimum screen time (2026-12-25: no word
  // flashes for a frame any more), which follow the word before by DEFAULT_DISPLAY_HOLD.minWordSec
  // 2026-12-27 (the user's recording: whole sections racing at 1-4 frames a word): a run sung faster
  // than the song's own pace floor borrows time from the holds around it (renderTimings.ts
  // limitRevealPace), so those words may show up to RUN_MAX_SHIFT early or late; every other word is
  // still on time
  const F = revealPaceFloor(lyrics, DEFAULT_DISPLAY_HOLD.minWordSec);
  const crammed = sung.map((t, j) => (j > 0 && t - sung[j - 1] < F) || (j + 1 < sung.length && sung[j + 1] - t < F));
  const slack = (j: number) => (crammed[j] ? RUN_MAX_SHIFT : RUN_NEIGHBOUR_SHIFT) + 0.06;
  const ps = shownBy({ ...OP2_DEFAULTS, invertMode: 'screen', flipOnWords: false });
  ps.forEach((t, j) => {
    assert.ok(t >= sung[j] - slack(j), `word ${j}: shown ${t} before sung ${sung[j]}`);
    assert.ok(t <= Math.max(sung[j] + slack(j), (ps[j - 1] ?? -Infinity) + Math.max(F, DEFAULT_DISPLAY_HOLD.minWordSec) + 0.02), `word ${j}: shown ${t} sung ${sung[j]}`);
  });
  // the default (Smart, every step inverts): on time, except words sung almost together, which are
  // spread OP2_MIN_REVEAL_GAP (or the display's minimum word time, if longer) apart
  const st = shownBy(OP2_DEFAULTS);
  st.forEach((t, j) => {
    assert.ok(t >= sung[j] - slack(j), `word ${j}: shown ${t} before sung ${sung[j]}`);
    assert.ok(t <= Math.max(sung[j] + slack(j), (st[j - 1] ?? -Infinity) + Math.max(OP2_MIN_REVEAL_GAP, F, DEFAULT_DISPLAY_HOLD.minWordSec) + 0.02), `word ${j}: shown ${t} sung ${sung[j]}`);
  });
});

/* ---- Dec 2026: deep sync hardening ---- */
import { cleanCandidateWords, dropImplausibleVotes } from './improveSync';

test('cleanCandidateWords drops a hallucination clump (3+ words stamped at the same instant)', () => {
  const ws = [
    { text: 'so', start: 17.2, end: 17.4 },
    { text: "I'll", start: 17.84, end: 17.84 },
    { text: 'find', start: 17.84, end: 17.84 },
    { text: 'you', start: 17.845, end: 17.85 },
    { text: 'away', start: 18.8, end: 19 },
  ];
  assert.deepEqual(cleanCandidateWords(ws).map((w) => w.text), ['so', 'away']);
});

test('dropImplausibleVotes: a far-off match is dropped, a whole shifted section is kept', () => {
  const target = Array.from({ length: 10 }, (_, j) => ({ start: j }));
  const shifted = target.map((t) => ({ start: t.start + 1.5, end: t.start + 1.7 }));
  assert.equal(dropImplausibleVotes(target, shifted).filter(Boolean).length, 10);
  const stray = shifted.map((v, j) => (j === 5 ? { start: 14, end: 14.2 } : v));
  const out = dropImplausibleVotes(target, stray);
  assert.equal(out[5], null);
  assert.equal(out.filter(Boolean).length, 9);
});

test('two equally trusted sources do not shift each other (no one-on-one debias)', () => {
  const target = 'a b c d e f'.split(' ').map((t, j) => ({ text: `w${t}`, start: j }));
  const A: SyncCandidate = { source: 'groq-whisper-focus', words: target.map((w) => ({ text: w.text, start: w.start + 0.05, end: w.start + 0.3 })) };
  // B is 1 s late in the second half only
  const B: SyncCandidate = { source: 'whisperx-focus', words: target.map((w, j) => ({ text: w.text, start: w.start + (j >= 3 ? 1 : 0), end: w.start + (j >= 3 ? 1.3 : 0.3) })) };
  const cons = buildConsensus(target, [A, B]);
  // the first half: both agree, unchanged by B's late section
  assert.ok(Math.abs(cons[0].start! - 0.025) < 0.03);
});

test('fuzzy votes: a word heard in pieces votes with its first piece', () => {
  const target = "Terranova I'll find you".split(' ').map((t, j) => ({ text: t, start: j }));
  const v = alignCandidate(target, [
    { text: 'There', start: 0.02, end: 0.3 },
    { text: "I'm", start: 0.3, end: 0.6 },
    { text: 'over,', start: 0.66, end: 1.2 },
    { text: "I'll", start: 1.88, end: 2.2 },
    { text: 'find', start: 2.44, end: 2.9 },
    { text: 'you', start: 3.1, end: 3.6 },
  ]);
  assert.equal(v[0]!.start, 0.02);
  assert.equal(v[0]!.end, 1.2);
  assert.ok(v[0]!.q! < 1);
});

test('5x effort: many Gemini passes share their say and never outvote the word-timestamp models', async () => {
  const { balanceSourceWeights, SOURCE_WEIGHT } = await import('./improveSync');
  const w = [{ text: 'a', start: 1, end: 1.2 }];
  type C = { source: string; words: typeof w; weight?: number };
  const two = balanceSourceWeights<C>([{ source: 'gemini-words', words: w }, { source: 'gemini-words-b', words: w }]);
  assert.equal(two[0].weight, undefined, '2 passes: unchanged');
  const many = balanceSourceWeights<C>([
    { source: 'whisperx', words: w },
    ...Array.from({ length: 24 }, (_, k) => ({ source: k ? `gemini-words-${String.fromCharCode(97 + k)}` : 'gemini-words', words: w })),
  ]);
  assert.equal(many[0].weight, undefined, 'other sources keep their weight');
  const gem = many.slice(1).map((c) => c.weight as number);
  const total = gem.reduce((a, b) => a + b, 0);
  assert.ok(gem.every((x) => x < SOURCE_WEIGHT['gemini-words']));
  assert.ok(total > 2 * SOURCE_WEIGHT['gemini-words'] && total < 8 * SOURCE_WEIGHT['gemini-words'], `family weight ${total}`);
  // a weight the caller set is kept
  const kept = balanceSourceWeights<C>([{ source: 'gemini-words', words: w, weight: 2 }, { source: 'gemini-words-b', words: w }, { source: 'gemini-words-c', words: w }]);
  assert.equal(kept[0].weight, 2);
});
