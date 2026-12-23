/**
 * ourplaylist v2 v14 (2026-12-23, the user: "sometimes it gets STUCK in big-word mode for the rest of
 * the song"). Root cause: v13 put every word after the 4th of a lyric line on ONE big screen, and a
 * long line on a big turn went big whole, so a lyric line holding a whole verse (merged lines, an
 * import without line breaks, 'Add missing words') showed big words for minutes. Now long lines
 * keep the normal / BIG alternation in capped screens (op2SplitLine) and are cut at long gaps.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import { OP2_LINE_GAP_SPLIT, buildOp2Plan, op2IsMarkerWord, op2LineAt, op2SplitAtGaps, op2SplitLine, ourplaylist2Settings, type Op2Plan } from './ourplaylist2Style';

const S = (o: Record<string, unknown> = {}) => ourplaylist2Settings({ ourplaylist2: { v: 14, ...o } } as never);

function rnd(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}
const VOCAB = 'baby tonight running back to you every night i keep on dancing under neon lights we were young and never stop the music oh yeah hold me closer'.split(' ');

/** A real-world-like song: 120+ lines, 1-30 words, instrumental gaps, '...' / empty lines, a merged verse. */
function song(seed: number): { lines: LyricLine[]; dur: number } {
  const r = rnd(seed);
  const lines: LyricLine[] = [];
  let t = 4;
  for (let i = 0; i < 130; i++) {
    if (i % 25 === 12) t += 15 + r() * 10; // instrumental break
    const kind = r();
    const n = kind < 0.12 ? 1 : kind < 0.22 ? 12 + Math.floor(r() * 20) : 2 + Math.floor(r() * 7);
    const words = [] as Array<{ text: string; start: number; end: number }>;
    let wt = t;
    for (let k = 0; k < n; k++) {
      const d = 0.12 + r() * 0.45;
      words.push({ text: VOCAB[Math.floor(r() * VOCAB.length)], start: wt, end: wt + d });
      wt += d;
    }
    if (r() < 0.04) lines.push({ id: `dots${i}`, text: '...', start: t, end: t + 1, words: [] } as unknown as LyricLine);
    else if (r() < 0.04) lines.push({ id: `empty${i}`, text: '', start: t, end: t + 0.5, words: [] } as unknown as LyricLine);
    lines.push({ id: `l${i}`, text: words.map((w) => w.text).join(' '), start: t, end: wt, words } as LyricLine);
    t = wt + 0.2 + r() * 1.2;
  }
  // a whole verse merged into one line (40 words across a 6 s gap), as an import / 'Add missing words' can leave it
  const merged: Array<{ text: string; start: number; end: number }> = [];
  let wt = t + 2;
  for (let k = 0; k < 40; k++) {
    if (k === 20) wt += 6;
    merged.push({ text: VOCAB[k % VOCAB.length], start: wt, end: wt + 0.3 });
    wt += 0.32;
  }
  lines.push({ id: 'merged', text: merged.map((w) => w.text).join(' '), start: merged[0].start, end: wt, words: merged } as LyricLine);
  // the tail: more normal-length lines after it
  for (let i = 0; i < 6; i++) {
    const ws = ['we', 'never', 'stop', 'now'].map((x, k) => ({ text: x, start: wt + 1 + k * 0.3, end: wt + 1.28 + k * 0.3 }));
    lines.push({ id: `tail${i}`, text: 'we never stop now', start: ws[0].start, end: ws[3].end, words: ws } as LyricLine);
    wt += 2.5;
  }
  return { lines, dur: wt + 5 };
}

/** Longest run of big words in a row (over the screens) and the time of the last normal screen. */
function stats(plan: Op2Plan) {
  let run = 0;
  let worst = 0;
  for (const l of plan.lines) {
    if (l.big) {
      run += l.words.length;
      worst = Math.max(worst, run);
    } else run = 0;
  }
  const lastNormal = [...plan.lines].reverse().find((l) => !l.big);
  return { worst, lastNormal };
}

test('stuck big words: a 300-word line (a whole song in one line) keeps coming back to normal screens', () => {
  const words = Array.from({ length: 300 }, (_, k) => ({ text: VOCAB[k % VOCAB.length], start: 1 + k * 0.4, end: 1 + k * 0.4 + 0.35 }));
  const plan = buildOp2Plan([{ id: 'all', text: '', start: 1, end: 125, words } as LyricLine], S(), 130);
  const st = stats(plan);
  assert.ok(st.worst <= 8, `at most 2 x 4 big words in a row, got ${st.worst}`);
  assert.ok(st.lastNormal && st.lastNormal.start > 110, 'normal screens until the end');
  assert.deepEqual(plan.lines.flatMap((l) => l.words), words.map((w) => w.text), 'every word, in order');
  for (const l of plan.lines) if (!l.big) assert.ok(l.words.length <= 4);
});

test('stuck big words: 130+ real-world-like lines with gaps, one-word, very long, "..." and empty lines: normal screens to the end', () => {
  for (const seed of [1, 7, 42, 99]) {
    const { lines, dur } = song(seed);
    for (const o of [{}, { flipOnWords: true }, { normalMaxWords: 2 }, { normalMaxWords: 6 }, { bigEvery: 3 }, { bigRule: 'short' }] as Array<Record<string, unknown>>) {
      const plan = buildOp2Plan(lines, S(o), dur);
      const st = stats(plan);
      const m = S(o).normalMaxWords;
      // ('short' makes every short line big by choice, so only its long lines are capped)
      if (o.bigRule !== 'short') assert.ok(st.worst <= 2 * m + 6, `seed ${seed} ${JSON.stringify(o)}: ${st.worst} big words in a row`);
      const short = o.bigRule === 'short';
      assert.ok(short || (st.lastNormal && st.lastNormal.start > dur - 20), `seed ${seed} ${JSON.stringify(o)}: last normal screen at ${st.lastNormal?.start.toFixed(1)} of ${dur.toFixed(1)}`);
      // time order (every lookup relies on it)
      for (let i = 1; i < plan.lines.length; i++) assert.ok(plan.lines[i].start >= plan.lines[i - 1].start, 'screens in time order');
      // over time: in every 30 s window with lyrics a normal screen shows
      const tail = plan.lines.filter((l) => l.start > dur - 40);
      if (short) continue;
      assert.ok(tail.some((l) => !l.big), 'normal screens in the last 40 s');
      let lastN = -Infinity;
      for (let t = plan.lines[0].start; t < dur - 6; t += 0.1) {
        const l = op2LineAt(plan, t);
        if (!l) {
          lastN = t; // a gap resets the wait
          continue;
        }
        if (!l.big) lastN = t;
        assert.ok(t - lastN < 12, `seed ${seed} ${JSON.stringify(o)}: no normal screen for ${(t - lastN).toFixed(1)} s at ${t.toFixed(1)}`);
      }
      // preview = export: the same plan from a copy
      const again = buildOp2Plan(lines.map((l) => ({ ...l, words: l.words?.map((w) => ({ ...w })) })) as LyricLine[], S(o), dur);
      assert.deepEqual(again.lines.map((l) => [l.big, l.words.join(' ')]), plan.lines.map((l) => [l.big, l.words.join(' ')]));
    }
  }
});

test('stuck big words: strict normal / BIG alternation is kept, a merged verse is cut at its gap, the line after it still alternates', () => {
  const { lines, dur } = song(3);
  const plan = buildOp2Plan(lines, S(), dur);
  const real = plan.lines.filter((l) => !l.words.every(op2IsMarkerWord));
  for (let i = 1; i < real.length; i++) assert.notEqual(real[i].big, real[i - 1].big, `screens ${i - 1} / ${i}: ${real[i - 1].words.join(' ')} | ${real[i].words.join(' ')}`);
  // the merged 40-word line was cut at its 6 s gap: no screen spans it
  for (const l of plan.lines) {
    const ts = l.wordTimes;
    for (let k = 1; k < ts.length; k++) assert.ok(ts[k].start - ts[k - 1].sungEnd < OP2_LINE_GAP_SPLIT, 'no screen across a long gap');
  }
  assert.ok(plan.lines.some((l) => l.words.join(' ') === 'we never stop now' && !l.big), 'the lines after the merged verse still get normal screens');
});

test('op2SplitLine: caps, alternation, the turn after it; op2SplitAtGaps; marker words', () => {
  assert.deepEqual(op2SplitLine('alternate', 0, 10, 5, 2, 4), { chunks: [{ n: 4, big: false }, { n: 6, big: true }], screen: 1 });
  assert.deepEqual(op2SplitLine('alternate', 1, 10, 5, 2, 4).chunks, [{ n: 8, big: true }, { n: 2, big: false }]);
  assert.equal(op2SplitLine('alternate', 1, 10, 5, 2, 4).screen, 2 - 2 + 0, 'after a normal last screen the next turn is big');
  assert.deepEqual(op2SplitLine('alternate', 0, 3, 5, 2, 4).chunks, [{ n: 3, big: false }]);
  assert.deepEqual(op2SplitLine('alternate', 1, 3, 5, 2, 4).chunks, [{ n: 3, big: true }]);
  assert.ok(op2SplitLine('alternate', 0, 30, 5, 2, 4).chunks.every((c) => (c.big ? c.n <= 8 : c.n <= 4)));
  assert.ok(op2SplitLine('all', 0, 9, 5, 2, 4).chunks.every((c) => c.big && c.n <= 4));
  assert.ok(op2SplitLine('none', 0, 9, 5, 2, 4).chunks.every((c) => !c.big && c.n <= 4));
  const w = (s: number) => ({ start: s, end: s + 0.3 });
  assert.equal(op2SplitAtGaps([w(0), w(0.4), w(3), w(3.4)]).length, 2);
  assert.equal(op2SplitAtGaps([w(0), w(0.4), w(1.5)]).length, 1);
  for (const x of ['...', '…', '♪', '-', '♪♪']) assert.ok(op2IsMarkerWord(x), x);
  for (const x of ['oh', 'a', '1', 'é']) assert.ok(!op2IsMarkerWord(x), x);
});
