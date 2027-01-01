import test from 'node:test';
import assert from 'node:assert/strict';
import { describePrecision, runPrecisionSync, type PrecisionLine } from './precisionSync';
import { improveSyncLines, naturalWordSec, type ImproveLine, type SyncCandidate } from './improveSync';
import { syllableSteps } from './syllableTiming';
import { guardWordsMatch, retimeKeepingText, type GuardLine } from './lyricsTimingGuard';
import { honestWordEnd } from './syncCore';
import type { VocalOnsets } from './vocalOnsets';

/*
 * Regression tests (2026-12-31) for the user's "difficult songs" clips (ourplaylist v2):
 *   - words held for many seconds ("ALL" sat on screen 3.0 s -> 9.0 s),
 *   - stray syllable fragments ("KI-", "TA-", "ABDUCT-", "PROB-" ... "PROBLEMS" 6 s later),
 *   - lines arriving early / late and Improve sync (Powerful / Ultra Max) handing back the same timing.
 */

const SR = 16000;

/** A synthetic "song": sung notes (harmonics of 200 - 300 Hz, 8 ms attack) starting at `onsets`. */
function sungTrack(onsets: number[], dur: number, seed = 7): Float32Array {
  const x = new Float32Array(Math.round(dur * SR));
  let s = seed;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  for (let i = 0; i < x.length; i++) x[i] = 0.004 * rnd();
  onsets.forEach((t0, n) => {
    const f0 = 200 + (n % 5) * 25;
    const end = Math.min(onsets[n + 1] ?? dur, t0 + 0.6) - 0.03;
    for (let i = Math.round(t0 * SR); i < Math.min(x.length, Math.round(end * SR)); i++) {
      const t = i / SR - t0;
      const env = Math.min(1, t / 0.008) * Math.min(1, (end - t0 - t) / 0.02);
      let v = 0;
      for (let h = 1; h <= 10; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h;
      x[i] += 0.2 * env * v;
    }
  });
  return x;
}

/** The song: 4 lines x 5 words sung at 0.42 s per word, a 0.74 s gap between lines. */
const SUNG: number[][] = [0, 1, 2, 3].map((l) => [0, 1, 2, 3, 4].map((k) => 0.6 + l * 2.6 + k * 0.42));

/** What the AI handed back on a hard song: lines packed evenly from 0 s, every word 0.5 s, wrong place. */
function guessedLines(): PrecisionLine[] {
  return SUNG.map((_, l) => {
    const words = [0, 1, 2, 3, 4].map((k) => ({ text: `word${l}${k}`, start: l * 2.2 + k * 0.5, end: l * 2.2 + k * 0.5 + 0.5 }));
    return { text: words.map((w) => w.text).join(' '), start: words[0].start, end: words[4].end, words };
  });
}

const meanErr = (lines: PrecisionLine[]) => {
  let e = 0;
  let n = 0;
  lines.forEach((ln, l) => ln.words.forEach((w, k) => ((e += Math.abs(w.start - SUNG[l][k])), n++)));
  return e / n;
};

test('Improve sync (Powerful / Ultra Max) moves guessed, evenly spaced lines onto the voice', async () => {
  const track = sungTrack(SUNG.flat(), 12);
  const ai = guessedLines();
  const before = meanErr(ai);
  assert.ok(before > 1.0, `the guessed timing is far off (${(before * 1000).toFixed(0)} ms)`);
  for (const level of ['power', 'ultra'] as const) {
    const r = await runPrecisionSync({ samples: track, sampleRate: SR, lines: ai, level });
    const after = meanErr(r.lines);
    assert.ok(r.report.reanchored >= 3, `${level}: re-anchored ${r.report.reanchored} lines`);
    assert.ok(after < before * 0.35, `${level}: ${(after * 1000).toFixed(0)} ms after vs ${(before * 1000).toFixed(0)} ms before`);
    assert.match(describePrecision(r.report), /re-anchored onto the voice/);
    // text kept, input untouched
    assert.deepEqual(r.lines.map((l) => l.words.map((w) => w.text)), ai.map((l) => l.words.map((w) => w.text)));
    assert.equal(ai[0].words[0].start, 0);
  }
});

test('a word is never held across a gap to the next word (Improve sync vote + line ends)', () => {
  // one line "kiss me" sung 5 s apart, and a line "all" whose heard end was stretched to 6 s
  const lines: ImproveLine[] = [
    { id: 'b', text: 'all', start: 2.5, end: 8.5, words: [{ text: 'all', start: 2.5, end: 8.5 }] },
    { id: 'a', text: 'kiss me', start: 10, end: 15.3, words: [{ text: 'kiss', start: 10, end: 10.3 }, { text: 'me', start: 15, end: 15.3 }] },
  ];
  const cand = (source: string): SyncCandidate => ({
    source,
    words: [
      { text: 'all', start: 2.5, end: 8.5 },
      { text: 'kiss', start: 10.0, end: 10.3 },
      { text: 'me', start: 15.0, end: 15.3 },
    ],
  });
  const r = improveSyncLines(lines, [cand('groq-whisper'), cand('whisperx')], { durationSec: 20 });
  const all = r.lines[0].words[0];
  const kiss = r.lines[1].words[0];
  assert.ok(kiss.end < 11.2, `kiss ended ${kiss.end} (stretched to the next word at 15 s)`);
  assert.ok(all.end < 3.6, `all ended ${all.end}`);
  assert.ok(r.lines[0].end < 3.9, `line "all" ended ${r.lines[0].end}`);
});

test('honestWordEnd: continuous inside a line, capped across a pause, capped at the next line', () => {
  assert.equal(honestWordEnd(10, 10.3, 10.42, 'kiss'), 10.42);
  assert.ok(honestWordEnd(10, 10.3, 15, 'kiss') < 11.2);
  assert.ok(honestWordEnd(10, 25, 30, 'kiss') < 11.2);
  assert.ok(honestWordEnd(2.5, 8.5, Infinity, 'all', true) <= 2.5 + naturalWordSec('all') * 1.6 + 1e-9);
});

test('syllable steps of a word with a stretched end stay on the word (no "PROB-" ... "PROBLEMS" 6 s later)', () => {
  // a word whose end ran to the next line: "prob-" at 4.0, end 10.0, a strong unrelated onset at 9.4
  const env = new Uint8Array(1100);
  env[400] = 255; // the word's own onset (4.0 s)
  env[430] = 120; // its second syllable (4.3 s)
  env[940] = 255; // a loud unrelated onset at 9.4 s
  const onsets: VocalOnsets = { t0: 0, fps: 100, env };
  for (const mode of ['length', 'vocals'] as const) {
    const s = syllableSteps(['prob', 'problems'], 4.0, 10.0, { mode, onsets, leadSec: 0, minGap: 0.07 });
    assert.equal(s.idx[s.idx.length - 1], 1);
    const full = s.times[s.times.length - 1] as number;
    assert.ok(full >= 4.05 && full < 5.0, `${mode}: full word at ${full} (stretched to the far onset)`);
  }
  // and the same with a boundary that could snap to an onset seconds later: still inside the word
  const s = syllableSteps(['ki', 'kiss'], 10.0, 16.0, { mode: 'vocals', onsets: null });
  const kissAt = s.times[s.times.length - 1] as number;
  assert.ok(kissAt < 11.2, `kiss at ${kissAt}`);
});

test('the timing guard accepts sung fragments ("ki-", "ta-", "abduct-") and a line moved earlier than a stretched end', () => {
  assert.ok(guardWordsMatch('ki-', 'kiss'));
  assert.ok(guardWordsMatch('ta-', 'take'));
  assert.ok(guardWordsMatch('abduct-', 'abduction'));
  assert.ok(guardWordsMatch('KI-', 'kiss'));
  assert.ok(!guardWordsMatch('up', 'under'));
  const before: GuardLine[] = [
    { id: '1', text: 'for you', start: 0, end: 2.5, words: [{ text: 'for', start: 0, end: 1.5 }, { text: 'you', start: 1.5, end: 2.5 }] },
    // the stretched line: its last word ran to 9.0 s
    { id: '2', text: 'it all', start: 2.5, end: 9.0, words: [{ text: 'it', start: 2.5, end: 3.0 }, { text: 'all', start: 3.0, end: 9.0 }] },
    // a line of stutter fragments, timed by guesswork late
    { id: '3', text: 'ki- kiss ta- take', start: 14.0, end: 17.0, words: [{ text: 'ki-', start: 14.0, end: 14.5 }, { text: 'kiss', start: 14.5, end: 15.0 }, { text: 'ta-', start: 15.0, end: 16.0 }, { text: 'take', start: 16.0, end: 17.0 }] },
  ];
  // the new alignment: line 3 really lands at 10.0 s (before the old stretched end of line 2)
  const cand: GuardLine[] = [
    { text: 'for you', start: 0, end: 1.5, words: [{ text: 'for', start: 0, end: 0.5 }, { text: 'you', start: 0.5, end: 1.2 }] },
    { text: 'it all', start: 1.5, end: 3.0, words: [{ text: 'it', start: 1.5, end: 2.0 }, { text: 'all', start: 2.0, end: 2.8 }] },
    { text: 'ki- kiss ta- take', start: 10.0, end: 11.6, words: [{ text: 'ki-', start: 10.0, end: 10.3 }, { text: 'kiss', start: 10.3, end: 10.7 }, { text: 'ta-', start: 10.7, end: 11.0 }, { text: 'take', start: 11.0, end: 11.6 }] },
  ];
  const r = retimeKeepingText(before, cand);
  assert.equal(r.report.applied, true);
  assert.ok(r.report.linesRetimed >= 2, `retimed ${r.report.linesRetimed}`);
  assert.equal(r.lines[2]!.words![0]!.start, 10.0);
  assert.equal(r.lines[2]!.start, 10.0);
  assert.equal(r.lines[2]!.text, 'ki- kiss ta- take');
});
