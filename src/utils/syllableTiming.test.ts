/**
 * The ONE shared syllable timing (syllableTiming.ts) and every style that draws syllable steps.
 *
 *  - invariants on thousands of random words: steps inside [start, end], first at start, monotonic,
 *    at least the style's gap apart, the full word no later than end - gap, last text = full word;
 *  - Even / By syllable length / Follow vocals, the offset, dropping steps instead of drifting late;
 *  - Follow vocals on synthetic audio (tone bursts at known syllable onsets, with kick drums and
 *    noise): every internal boundary within 20 ms of the true onset, with and without a Reveal lead;
 *    falls back to syllable length without audio or when the onsets are not clear;
 *  - per style: each renderer's step times ARE the shared function's (word finisher / ourplaylist v1
 *    via applyWordFinisher, ourplaylist v2, thunderclouds v2, riri v3, riri v1, kenn fill, natlusmd,
 *    primo / evx sung ends, ourplaylist fill), and none leaks past its word.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  SYLLABLE_MIN_STEP,
  fitSteps,
  getSyllableTimingSettings,
  pieceWeight,
  sanitizeSyllableTiming,
  setSyllableTimingSettings,
  stepPieces,
  syllableSteps,
  syllableTimingKey,
} from './syllableTiming';
import { snapBoundariesToOnsets, vocalCalibration, vocalOnsetEnvelope, type VocalOnsets } from './vocalOnsets';
import { activeVocalCalibration, noteVocalLyrics, setVocalOnsetsForTest } from './vocalOnsetStore';
import { wordChunks } from './wordChunks';
import { applyWordFinisher, typingFinisherFor, typingSchedule } from './wordFinisher';
import { OP2_MIN_REVEAL_GAP, OP2_MIN_STEP, OP2_VERSION, buildOp2Plan, op2WordSteps, ourplaylist2Settings } from './ourplaylist2Style';
import { T2_MIN_PIECE_SEC, t2Pieces } from './thunder2Style';
import { buildRiri3Plan, riri3Settings } from './riri3Style';
import { buildRiriUnits, ririWords, splitChunks } from './ririStyle';
import { syllablePrefixAt } from './kennStyle';
import { NAT_SYLLABLE_MIN_GAP, natSyllableDelay, syllableSplit } from './natlusStyle';
import { primoWords } from './primoStyle';
import { opFillAt } from './ourplaylistShared';

const WORDS = ['perfection', 'extraordinary', 'paparazzi', 'cannibal', 'promise', 'until', 'baby', 'famous', 'cuckoo', 'everything', 'remember', 'beautiful', 'tomorrow', 'butterfly', 'nothing', 'dangerous', 'Perfection!', 'be-beez', 'SHADOW', 'immaturity', 'courtney', 'sensitive', 'unbelievable'];

let seed = 7;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};

test('settings: sanitised, default Follow vocals, offset clamped to +-150 ms', () => {
  assert.deepEqual(sanitizeSyllableTiming(null), { mode: 'vocals', offsetMs: 0 });
  assert.deepEqual(sanitizeSyllableTiming({ mode: 'length', offsetMs: 400 }), { mode: 'length', offsetMs: 150 });
  assert.deepEqual(sanitizeSyllableTiming({ mode: 'x', offsetMs: -1000 }), { mode: 'vocals', offsetMs: -150 });
  assert.equal(getSyllableTimingSettings().mode, 'vocals');
  const k0 = syllableTimingKey();
  setSyllableTimingSettings({ offsetMs: 30 }, false);
  assert.notEqual(syllableTimingKey(), k0, 'plan caches see the change');
  setSyllableTimingSettings({ offsetMs: 0 }, false);
});

test('invariants: steps inside the word, monotonic, spaced, the full word by end - gap (every mode)', () => {
  let checked = 0;
  for (let n = 0; n < 4000; n++) {
    const word = WORDS[Math.floor(rnd() * WORDS.length)];
    const texts = wordChunks(word).map((c) => c.text);
    if (texts.length < 2) continue;
    const start = rnd() * 100;
    const dur = 0.02 + rnd() * rnd() * 6;
    const end = start + dur;
    const gap = [SYLLABLE_MIN_STEP, OP2_MIN_STEP, 1 / 24, 0.06, 0.2][Math.floor(rnd() * 5)];
    const mode = (['even', 'length', 'vocals'] as const)[Math.floor(rnd() * 3)];
    const offsetMs = Math.round((rnd() * 2 - 1) * 150);
    const s = syllableSteps(texts, start, end, { minGap: gap, mode, offsetMs, onsets: null });
    assert.ok(s.idx.length >= 1);
    assert.equal(s.idx[s.idx.length - 1], texts.length - 1, 'ends on the full word');
    assert.equal(s.times[0], start, 'first step at the word start');
    for (let k = 0; k < s.times.length; k++) {
      assert.ok(s.times[k] >= start - 1e-9 && s.times[k] <= end + 1e-9, `${word} step ${k} inside [${start}, ${end}]`);
      if (k) {
        assert.ok(s.idx[k] > s.idx[k - 1], 'texts in order');
        assert.ok(s.times[k] - s.times[k - 1] >= gap - 1e-9, `${word} spaced by ${gap}`);
      }
    }
    if (s.times.length > 1) assert.ok(s.times[s.times.length - 1] <= end - gap + 1e-9, 'full word shows >= one gap while sung');
    checked++;
  }
  assert.ok(checked > 3000);
});

test('Even = equal share per syllable; By syllable length weights the syllables, the last held', () => {
  const texts = ['per', 'perfect', 'perfection'];
  const ev = syllableSteps(texts, 10, 11.2, { mode: 'even', minGap: 0, onsets: null, shares: [1 / 3, 1 / 3, 1 / 3] });
  assert.deepEqual(ev.times.map((x) => +x.toFixed(3)), [10, 10.4, 10.8]);
  assert.deepEqual(stepPieces(texts), ['per', 'fect', 'ion']);
  assert.ok(pieceWeight('fect') > pieceWeight('per'), 'more consonants, longer');
  assert.ok(pieceWeight('mous') > pieceWeight('fa'), 'long vowel');
  const ln = syllableSteps(texts, 10, 11.2, { mode: 'length', minGap: 0, onsets: null });
  assert.ok(ln.times[1] < 10.4 && ln.times[2] > 10.75, ln.times.join(' '));
  // a word held for 6 s sings its first syllables at a natural pace and holds the last one
  const held = syllableSteps(['noth', 'nothing'], 0, 6, { mode: 'length', onsets: null });
  assert.ok(held.times[1] < 1, String(held.times[1]));
});

test('offset moves internal boundaries but never the start, nor past end - gap', () => {
  const texts = ['ba', 'baby'];
  const base = syllableSteps(texts, 1, 1.5, { mode: 'length', onsets: null, offsetMs: 0 });
  const later = syllableSteps(texts, 1, 1.5, { mode: 'length', onsets: null, offsetMs: 100 });
  assert.equal(later.times[0], 1);
  assert.ok(Math.abs(later.times[1] - base.times[1] - 0.1) < 1e-9);
  const max = syllableSteps(texts, 1, 1.3, { mode: 'length', onsets: null, offsetMs: 150 });
  assert.ok(max.times[1] <= 1.3 - SYLLABLE_MIN_STEP + 1e-9);
  const early = syllableSteps(texts, 1, 1.3, { mode: 'length', onsets: null, offsetMs: -150 });
  assert.ok(early.times[1] >= 1 + SYLLABLE_MIN_STEP - 1e-9);
});

test('a word sung too fast drops middle steps (or comes whole) instead of drifting into the next word', () => {
  const texts = wordChunks('extraordinary').map((c) => c.text);
  assert.equal(texts.length, 5);
  const fast = syllableSteps(texts, 0, 0.3, { minGap: 0.09, onsets: null });
  assert.ok(fast.idx.length < 5 && fast.idx.length >= 2);
  assert.ok(fast.times[fast.times.length - 1] <= 0.3 - 0.09 + 1e-9);
  assert.deepEqual(syllableSteps(texts, 0, 0.1, { minGap: 0.09, onsets: null }), { idx: [4], times: [0] }, 'whole');
  assert.deepEqual(fitSteps([0, 0.05, 0.1, 0.5], 0, 0.6, 0.1).keep.length, 4);
  const f = fitSteps([0, 0.01, 0.02, 0.03], 0, 0.15, 0.1);
  assert.deepEqual(f.keep, [0, 3]);
  assert.deepEqual(f.times.map((x) => +x.toFixed(3)), [0, 0.1]);
});

// ---- synthetic vocals -------------------------------------------------------------------------------

const SR = 44100;
function synth(syllables: Array<{ t: number; end: number; f0: number }>, dur: number, opts: { noise?: number; kicks?: number[]; amp?: number[] } = {}): Float32Array {
  const x = new Float32Array(Math.ceil(SR * dur));
  let s = 3;
  const r = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff - 0.5;
  };
  const noise = opts.noise ?? 0.02;
  for (let i = 0; i < x.length; i++) x[i] = r() * noise;
  syllables.forEach(({ t, end, f0 }, k) => {
    const a0 = (opts.amp?.[k] ?? 1) * 0.3;
    for (let i = Math.floor(t * SR); i < Math.min(x.length, end * SR); i++) {
      const tt = i / SR - t;
      const env = Math.min(1, tt / 0.012) * Math.min(1, (end - i / SR) / 0.02) * a0;
      let v = 0;
      for (let h = 1; h <= 12; h++) v += Math.sin(2 * Math.PI * f0 * h * tt * (1 + 0.004 * Math.sin(2 * Math.PI * 5.5 * tt))) / h;
      x[i] += env * v;
    }
  });
  for (const kt of opts.kicks ?? []) for (let i = 0; i < 0.15 * SR && Math.floor(kt * SR) + i < x.length; i++) {
    const tt = i / SR;
    x[Math.floor(kt * SR) + i] += 0.7 * Math.sin(2 * Math.PI * 55 * tt) * Math.exp(-tt * 25);
  }
  return x;
}

/** Words with syllables at known (sung) times; boundaries the heuristic does not know. */
const SUNG = [
  { word: 'cannibal', on: [1.0, 1.21, 1.52], end: 1.95 },
  { word: 'paparazzi', on: [2.4, 2.93, 3.37, 3.87], end: 4.7 },
  { word: 'promise', on: [5.1, 5.55], end: 6.05 },
  { word: 'beautiful', on: [6.5, 6.92, 7.08], end: 7.6 },
  { word: 'tomorrow', on: [8.0, 8.2, 8.56], end: 9.1 },
];
function sungAudio(): { onsets: VocalOnsets; words: typeof SUNG } {
  const syl: Array<{ t: number; end: number; f0: number }> = [];
  const f0s = [220, 262, 196, 247, 294, 330, 175];
  let q = 0;
  for (const w of SUNG) w.on.forEach((t, k) => syl.push({ t, end: (w.on[k + 1] ?? w.end) - 0.025, f0: f0s[q++ % f0s.length] }));
  const x = synth(syl, 10, { kicks: [0.5, 1.1, 1.6, 2.6, 3.1, 4.0, 5.3, 6.7, 8.3, 9.4] });
  return { onsets: vocalOnsetEnvelope(x, SR), words: SUNG };
}

test('Follow vocals: snaps every internal boundary to the sung onset within 20 ms (kicks + noise ignored)', () => {
  const { onsets } = sungAudio();
  const errs: number[] = [];
  const heurErrs: number[] = [];
  for (const lead of [0, 0.04]) {
    for (const w of SUNG) {
      const texts = wordChunks(w.word).map((c) => c.text);
      assert.equal(texts.length, w.on.length, `${w.word}: ${texts.join(' ')}`);
      // word times carry the Reveal lead (moved earlier); the onsets are where the voice is
      const st = syllableSteps(texts, w.on[0] - lead, w.end - lead, { mode: 'vocals', onsets, leadSec: lead, minGap: 0.05 });
      const hz = syllableSteps(texts, w.on[0] - lead, w.end - lead, { mode: 'length', onsets: null, minGap: 0.05 });
      assert.equal(st.idx.length, texts.length);
      for (let k = 1; k < texts.length; k++) {
        errs.push(Math.abs(st.times[k] + lead - w.on[k]));
        heurErrs.push(Math.abs(hz.times[k] + lead - w.on[k]));
      }
    }
  }
  const max = Math.max(...errs);
  const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
  const hMean = heurErrs.reduce((a, b) => a + b, 0) / heurErrs.length;
  assert.ok(max <= 0.02, `max error ${(max * 1000).toFixed(1)} ms`);
  assert.ok(mean < hMean / 3, `snapped ${(mean * 1000).toFixed(1)} ms vs heuristic ${(hMean * 1000).toFixed(1)} ms`);
});

test('Follow vocals falls back to syllable length without audio, on silence and on unclear onsets', () => {
  const texts = ['can', 'canni', 'cannibal'];
  const len = syllableSteps(texts, 1, 1.95, { mode: 'length', onsets: null });
  assert.deepEqual(syllableSteps(texts, 1, 1.95, { mode: 'vocals', onsets: null }), len, 'no audio');
  setVocalOnsetsForTest(null);
  assert.deepEqual(syllableSteps(texts, 1, 1.95, { mode: 'vocals' }), len, 'no active song');
  const silence = vocalOnsetEnvelope(new Float32Array(SR * 3), SR);
  assert.deepEqual(syllableSteps(texts, 1, 1.95, { mode: 'vocals', onsets: silence }), len, 'silence');
  // one steady held tone across the whole word: nothing to snap to
  const steady = vocalOnsetEnvelope(synth([{ t: 0.9, end: 2.2, f0: 220 }], 3), SR);
  assert.deepEqual(syllableSteps(texts, 1, 1.95, { mode: 'vocals', onsets: steady }), len, 'held tone');
  // snapping never leaves the word or reorders
  const { onsets } = sungAudio();
  const b = snapBoundariesToOnsets([1, 1.3, 1.6, 1.95], onsets, 0);
  assert.ok(b[1] > 1 && b[1] < b[2] && b[2] < 1.95);
});

test('deterministic: the same audio gives the same onsets and the same steps (preview = export)', () => {
  const a = sungAudio().onsets;
  const b = sungAudio().onsets;
  assert.deepEqual(Array.from(a.env), Array.from(b.env));
  const texts = wordChunks('paparazzi').map((c) => c.text);
  assert.deepEqual(syllableSteps(texts, 2.4, 4.7, { mode: 'vocals', onsets: a }), syllableSteps(texts, 2.4, 4.7, { mode: 'vocals', onsets: b }));
});

test('calibration: offset = how the words sit on the onsets; unreliable when they do not line up (then no snapping)', () => {
  const { onsets } = sungAudio();
  const all = SUNG.flatMap((w) => w.on);
  const c0 = vocalCalibration(all, onsets)!;
  assert.ok(c0.reliable && Math.abs(c0.offset) <= 0.01, JSON.stringify(c0));
  // words shown 60 ms before the voice (a Reveal lead): offset 60 ms, still reliable
  const c1 = vocalCalibration(all.map((t) => t - 0.06), onsets)!;
  assert.ok(c1.reliable && Math.abs(c1.offset - 0.06) <= 0.01, JSON.stringify(c1));
  // word starts scattered against the onsets (the detector cannot follow this mix): not trusted
  const c2 = vocalCalibration(all.map((t, i) => t - [0.09, -0.05, 0.2, 0, 0.14, -0.08][i % 6]), onsets)!;
  assert.equal(c2.reliable, false, JSON.stringify(c2));
  setVocalOnsetsForTest(onsets);
  noteVocalLyrics([ln('x', all.map((t, i) => ['w', t - [0.09, -0.05, 0.2, 0, 0.14, -0.08][i % 6], t + 0.1] as [string, number, number]))]);
  const texts = wordChunks('paparazzi').map((c) => c.text);
  assert.deepEqual(syllableSteps(texts, 2.4, 4.7), syllableSteps(texts, 2.4, 4.7, { mode: 'length', onsets: null }), 'falls back to syllable length');
  setVocalOnsetsForTest(null);
  noteVocalLyrics(null);
});

// ---- every style reads the shared timing ------------------------------------------------------------

const ln = (id: string, words: Array<[string, number, number, number?]>): LyricLine => ({
  id,
  text: words.map((w) => w[0]).join(' '),
  start: words[0][1],
  end: words[words.length - 1][2],
  words: words.map(([text, start, end, sungEnd]) => ({ text, start, end, ...(sungEnd !== undefined ? { sungEnd } : {}) })),
});

/** The synthetic song pinned as the song being drawn, calibrated against words that start on its onsets. */
function withPinnedSong(fn: () => void): void {
  const { onsets } = sungAudio();
  setVocalOnsetsForTest(onsets);
  noteVocalLyrics([ln('cal', SUNG.flatMap((w) => w.on.map((t) => [w.word, t, t + 0.1] as [string, number, number])))]);
  try {
    assert.equal(activeVocalCalibration()?.reliable, true, 'calibrated');
    assert.ok(Math.abs(activeVocalCalibration()!.offset) <= 0.01, String(activeVocalCalibration()!.offset));
    // the styles below now snap: the shared steps differ from the plain syllable-length ones
    const w = SUNG[1];
    const texts = wordChunks(w.word).map((c) => c.text);
    assert.notDeepEqual(syllableSteps(texts, w.on[0], w.end).times, syllableSteps(texts, w.on[0], w.end, { mode: 'length', onsets: null }).times);
    fn();
  } finally {
    setVocalOnsetsForTest(null);
    noteVocalLyrics(null);
  }
}

test('word finisher (every standard style, ourplaylist v1, primo / evx / kenn / riri3 draw path): shared steps on the sung end', () => {
  withPinnedSong(() => {
    const w = SUNG[1];
    const texts = wordChunks(w.word).map((c) => c.text);
    const shared = syllableSteps(texts, w.on[0], w.end);
    const sched = typingSchedule(w.word, w.on[0], w.end, '-')!;
    assert.deepEqual(sched.times, shared.times, 'typingSchedule = shared');
    // held display end (word up for 3 s more) must not stretch the steps: they follow sungEnd
    const L = [ln('a', [[w.word, w.on[0], w.end + 3, w.end]])];
    const st = { finisher: { mode: 'typing' as const, symbol: '-' as const } };
    for (let k = 0; k < shared.times.length; k++) {
      const t = shared.times[k] + 0.001;
      const expect = k === shared.times.length - 1 ? w.word : texts[shared.idx[k]] + '-';
      assert.equal(applyWordFinisher(L, t, st)[0].words[0].text, expect, `step ${k}`);
    }
    // the pre-laid-out styles' finisher (primo, evx, kenn, riri3)
    const fin = typingFinisherFor(st)!;
    assert.equal(fin(w.word, w.on[0], w.end, shared.times[1] - 0.002), texts[0] + '-');
    assert.equal(fin(w.word, w.on[0], w.end, shared.times[1] + 0.002), texts[shared.idx[1]] + '-');
    // primo hands the sung end over (it used to pass the display hold end)
    const pw = primoWords(ln('p', [[w.word, w.on[0], w.end + 3, w.end]]));
    assert.equal(pw[0].sungEnd, w.end);
    assert.equal(pw[0].end, w.end + 3);
  });
});

test('ourplaylist v2: steps are the shared ones and stay inside each word, even with per-step swaps', () => {
  withPinnedSong(() => {
    const w = SUNG[0];
    const texts = wordChunks(w.word).map((c) => c.text);
    const shared = syllableSteps(texts, w.on[0], w.end, { minGap: OP2_MIN_STEP });
    assert.deepEqual(op2WordSteps(w.word, w.on[0], w.end, 'syllable', 0).map((s) => s.t), shared.times);
    // a crowded line: words sung back to back, long words, plus a held display end
    const L = [ln('a', [['perfection', 1, 1.6, 1.3], ['everybody', 1.3, 1.9, 1.75], ['wonderful', 1.75, 3, 2.2], ['a', 2.2, 2.25], ['extraordinary', 2.25, 4, 2.6]])];
    for (const flipOnWords of [true, false]) {
      const s = ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, flipOnWords, bigRule: 'none' } } as never);
      assert.equal(s.flipOnWords, flipOnWords);
      const plan = buildOp2Plan(L, s, 6, { mode: 'typing', sym: '-', keepMark: false });
      const sung = L[0].words.map((x) => x.sungEnd ?? x.end);
      let prev = -Infinity;
      for (const line of plan.lines) {
        for (const st of line.steps) {
          // the word index is per screen line: map back through the screen's words
          const wi = L[0].words.findIndex((x) => x.text === line.words[st.w] || x.text.toUpperCase() === line.words[st.w]?.toUpperCase());
          assert.ok(st.t <= Math.max(sung[wi], L[0].words[wi].start + (flipOnWords ? 2 * OP2_MIN_REVEAL_GAP : 0)) + 1e-9, `flip=${flipOnWords} step ${st.part} at ${st.t} past its word's sung end ${sung[wi]}`);
          assert.ok(st.t >= prev - 1e-9, 'time order');
          if (flipOnWords && prev > -Infinity) assert.ok(st.t - prev >= OP2_MIN_REVEAL_GAP - 1e-9, 'each step its own swap');
          prev = st.t;
        }
      }
    }
  });
});

test('thunderclouds v2: syllable pieces are the shared steps over the sung end (no 0.6 s cap, no hold stretch)', () => {
  withPinnedSong(() => {
    const w = SUNG[1];
    const L = ln('t', [[w.word, w.on[0], w.end + 2, w.end]]);
    const texts = wordChunks(w.word).map((c) => c.text);
    const shared = syllableSteps(texts, w.on[0], w.end, { minGap: T2_MIN_PIECE_SEC });
    const pieces = t2Pieces(L, 'syllable');
    assert.deepEqual(pieces.map((p) => p.t), shared.times);
    assert.ok(pieces[pieces.length - 1].t <= w.end);
    assert.equal(pieces[pieces.length - 1].text, w.word);
  });
});

test('riri v3: syllable steps from the shared timing, spaced, never past the word (plan = renderer input)', () => {
  const s = riri3Settings({ riri3: { videoMode: 'never', glitch: 'off', idleFlipSec: 0, flipOnWords: true } } as never);
  const L = [ln('r', [['remember', 1, 1.5], ['tomorrow', 1.5, 1.62], ['extraordinary', 1.62, 2.4]])];
  const steps = (text: string, start: number, end: number) => typingSchedule(text, start, end, '-')?.times.slice(1) ?? [];
  const plan = buildRiri3Plan(L, s, 4, steps);
  for (const p of plan.phrases) {
    for (const w of p.words) {
      if (!w.steps) continue;
      const sched = typingSchedule(w.text, w.start, w.end ?? NaN, '-')!;
      assert.equal(w.steps.length, sched.times.length, `${w.text}: renderer finds the plan's steps`);
      for (const t of w.steps) assert.ok(t <= (w.end ?? Infinity) + 1e-9, `${w.text} step ${t} <= ${w.end}`);
    }
  }
});

test('riri v1: chunk units are timed by the shared timing inside the sung word', () => {
  const words = ririWords(ln('v', [['motherfuckas', 2, 5, 2.8]]));
  assert.equal(words[0].sungEnd, 2.8);
  const units = buildRiriUnits(words);
  const chunks = splitChunks('motherfuckas');
  assert.ok(chunks.length > 1);
  assert.equal(units.map((u) => u.text).join(''), 'motherfuckas');
  for (const u of units) assert.ok(u.start >= 2 && u.start <= 2.8 - SYLLABLE_MIN_STEP + 1e-9);
});

test('kenn outline fill + ourplaylist fill + natlusmd second chunk: shared timing', () => {
  withPinnedSong(() => {
    const w = SUNG[2];
    const texts = wordChunks(w.word).map((c) => c.text);
    const shared = syllableSteps(texts, w.on[0], w.end, { shares: wordChunks(w.word).map((c) => c.share) });
    assert.equal(syllablePrefixAt(w.word, w.on[0], w.end, shared.times[1] - 0.002), texts[0]);
    assert.equal(syllablePrefixAt(w.word, w.on[0], w.end, shared.times[1] + 0.002), w.word);
    const ch = wordChunks(w.word);
    assert.equal(opFillAt({ text: w.word, start: w.on[0], end: w.end }, shared.times[1] - 0.002, 'syllable', ch).prefix, texts[0]);
    assert.equal(opFillAt({ text: w.word, start: w.on[0], end: w.end }, shared.times[1] + 0.002, 'syllable', ch).prefix, w.word);
  });
  const d = natSyllableDelay('courtney', 3, 3.6);
  const split = syllableSplit('courtney', 0.6);
  const shared = syllableSteps(['courtney'.slice(0, split), 'courtney'], 3, 3.6, { minGap: NAT_SYLLABLE_MIN_GAP });
  assert.ok(Math.abs(3 + d - shared.times[1]) < 1e-9);
  assert.ok(3 + d <= 3.6 - NAT_SYLLABLE_MIN_GAP + 1e-9, 'second chunk while the word is still sung');
});
