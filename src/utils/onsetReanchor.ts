/**
 * Onset re-anchoring (2026-12-31): the wide audio search that moves a WHOLE LINE back onto the
 * voice when the AI's timing is simply in the wrong place.
 *
 * Why it exists: the user's "difficult" songs come out with lines that are seconds off (a word
 * held across a long gap, the next line arriving late, every word of a line spaced evenly by
 * guesswork). Improve sync did not change them: the AI vote hears the same song the same way and
 * precisionSync.ts only nudged each word inside +-3 sigma (0.15 - 0.36 s) of its AI time, and only
 * when the onsets already agreed with the AI times (kappa = 0 otherwise -> the AI times were kept).
 * Nothing could ever move a line by a second or re-derive a guessed rhythm.
 *
 * What it does, per unlocked line (in order):
 *   1. One combined onset curve (the mean of every onset curve of the plan, 10 ms grid), its peaks
 *      = sung syllable nuclei.
 *   2. The line's syllables (estimateSyllables, so "abduction" is 3, "KI-" is 1) are matched to a
 *      chain of peaks by dynamic programming: strongest peaks, gaps near a sung syllable (~0.3 s)
 *      and no gap longer than `maxSyllableGap`. The search window reaches `maxShiftSec` before the
 *      line's old start and `maxShiftSec` + the line's old span after it, never into its
 *      neighbours, so a line can move by seconds but stays in order. A mild prior keeps the line
 *      near its old place when the audio is ambiguous.
 *   3. The chain is accepted only when it is clearly better than the old placement (gain per
 *      syllable >= `minGain`), the peaks are strong (`minPeakZ`) and the onsets at the new
 *      syllable times stand out from their surroundings (`minInformativeness`, the same measure
 *      precisionSync.ts uses): a blended mix or steady noise leaves every word where it was.
 *   4. Words take the peaks of their own syllables; ends are estimated from the syllable count
 *      (never stretched to the next line), and the line's start / end follow its words.
 *
 * Locked lines are returned untouched and act as walls for their neighbours. Pure; node:test runs it.
 */
import { estimateSyllables } from './syncCore';

export interface OnsetCurveLike {
  z: Float32Array;
  t0: number;
  dt: number;
}

export interface ReanchorWord {
  text: string;
  start: number;
  end: number;
}

export interface ReanchorLine {
  text: string;
  start: number;
  end: number;
  words: ReanchorWord[];
  locked?: boolean;
}

export interface ReanchorOptions {
  /** How far (s) a line's first syllable may move from its old start. */
  maxShiftSec: number;
  /**
   * How far a line whose words are spaced evenly (a guess, not a heard rhythm) may move: such a
   * line has no trustworthy rhythm to keep, so the search reaches much further.
   */
  guessedShiftSec: number;
  /** Shortest gap between two syllables (s). */
  minSyllableGap: number;
  /** Longest gap between two syllables of one line (s): a breath / held note, not a new line. */
  maxSyllableGap: number;
  /** Expected gap between two sung syllables (s) and its spread, for the rhythm prior. */
  syllableSec: number;
  syllableSpread: number;
  /** Mean onset strength (z) the chosen peaks must reach. */
  minPeakZ: number;
  /** Minimum gain in summed onset strength per syllable over the old placement. */
  minGain: number;
  /** Minimum "onsets at the new times vs around them" contrast (1 = no contrast). */
  minInformativeness: number;
  /** Prior weight pulling a line towards its old start (0 = none). */
  prior: number;
  /** Shortest word / longest final word (s). */
  minWordSec: number;
  durationSec?: number;
  signal?: AbortSignal;
}

export const REANCHOR_POWER: ReanchorOptions = {
  maxShiftSec: 2,
  guessedShiftSec: 6,
  minSyllableGap: 0.07,
  maxSyllableGap: 1,
  syllableSec: 0.3,
  syllableSpread: 0.34,
  minPeakZ: 2.6,
  minGain: 1,
  minInformativeness: 1.5,
  prior: 0.45,
  minWordSec: 0.06,
};

export const REANCHOR_ULTRA: ReanchorOptions = {
  ...REANCHOR_POWER,
  maxShiftSec: 3,
  guessedShiftSec: 8,
  syllableSec: 0.28,
  syllableSpread: 0.3,
  minPeakZ: 2.3,
  minGain: 0.8,
  minInformativeness: 1.4,
};

export interface ReanchorReport {
  lines: number;
  /** Lines moved onto the voice. */
  reanchored: number;
  words: number;
  /** Words whose start moved by 10 ms or more. */
  moved: number;
  meanShiftMs: number;
  maxShiftMs: number;
}

export interface ReanchorResult<T extends ReanchorLine> {
  lines: T[];
  report: ReanchorReport;
}

const sleep0 = () => new Promise<void>((r) => setTimeout(r, 0));

/** Linear-interpolated value of a curve at t (s). */
export function curveAt(c: OnsetCurveLike, t: number): number {
  const p = (t - c.t0) / c.dt;
  const i = Math.floor(p);
  if (i < 0 || i + 1 >= c.z.length) return 0;
  const f = p - i;
  return c.z[i] * (1 - f) + c.z[i + 1] * f;
}

/** Strongest value within +-r (s) of t. */
export function curvePeakNear(c: OnsetCurveLike, t: number, r = 0.03): number {
  let m = 0;
  for (let e = -r; e <= r + 1e-9; e += 0.01) {
    const v = curveAt(c, t + e);
    if (v > m) m = v;
  }
  return m;
}

/** Mean of all onset curves on a common 10 ms grid (each curve is already z-scored). */
export function combineCurves(curves: OnsetCurveLike[], durationSec: number, dt = 0.01): OnsetCurveLike {
  const n = Math.max(2, Math.ceil(durationSec / dt) + 2);
  const z = new Float32Array(n);
  const cs = curves.filter((c) => c && c.z && c.z.length > 1 && c.dt > 0);
  if (!cs.length) return { z, t0: 0, dt };
  for (const c of cs) {
    for (let i = 0; i < n; i++) {
      const p = (i * dt - c.t0) / c.dt;
      const k = Math.floor(p);
      if (k < 0 || k + 1 >= c.z.length) continue;
      const f = p - k;
      z[i] += c.z[k] * (1 - f) + c.z[k + 1] * f;
    }
  }
  const inv = 1 / cs.length;
  for (let i = 0; i < n; i++) z[i] = Math.min(8, z[i] * inv);
  return { z, t0: 0, dt };
}

export interface OnsetPeak {
  t: number;
  z: number;
}

/** Local maxima of the curve at least `sep` s apart with z >= minZ (parabola refined). */
export function curvePeaks(c: OnsetCurveLike, a: number, b: number, minZ = 0.7, sep = 0.07): OnsetPeak[] {
  const i0 = Math.max(1, Math.floor((a - c.t0) / c.dt));
  const i1 = Math.min(c.z.length - 2, Math.ceil((b - c.t0) / c.dt));
  const nms = Math.max(1, Math.round(sep / 2 / c.dt));
  const out: OnsetPeak[] = [];
  for (let i = i0; i <= i1; i++) {
    const v = c.z[i];
    if (v < minZ) continue;
    let isMax = true;
    for (let j = Math.max(0, i - nms); j <= Math.min(c.z.length - 1, i + nms); j++) {
      if (c.z[j] > v || (c.z[j] === v && j < i)) {
        isMax = false;
        break;
      }
    }
    if (!isMax) continue;
    const y0 = c.z[i - 1];
    const y2 = c.z[i + 1];
    const den = y0 - 2 * v + y2;
    const off = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0;
    const t = c.t0 + (i + off) * c.dt;
    const last = out[out.length - 1];
    if (last && t - last.t < sep) {
      if (v > last.z) out[out.length - 1] = { t, z: v };
      continue;
    }
    out.push({ t, z: v });
  }
  return out;
}

/** Onset strength at `times` (+-60 ms) over the strength around them (+-0.35 s): ~1 = no contrast. */
export function timesInformativeness(c: OnsetCurveLike, times: number[]): number {
  if (!times.length) return 0;
  let a = 0;
  let b = 0;
  for (const p of times) {
    a += curvePeakNear(c, p, 0.06);
    let s = 0;
    let n = 0;
    for (let t = p - 0.35; t <= p + 0.35 + 1e-9; t += 0.03) {
      s += curvePeakNear(c, t, 0.06);
      n++;
    }
    b += s / Math.max(1, n);
  }
  return b > 1e-6 ? a / b : 0;
}

interface Chain {
  times: number[];
  z: number[];
  score: number;
}

/**
 * Best chain of `count` peaks: strongest peaks, gaps near `syllableSec` (rhythm prior), no gap
 * under `minGap` or over `maxGap`. `startCost(t)` is subtracted for the first peak only.
 */
export function bestPeakChain(peaks: OnsetPeak[], count: number, opt: Pick<ReanchorOptions, 'minSyllableGap' | 'maxSyllableGap' | 'syllableSec' | 'syllableSpread'>, startCost: (t: number) => number): Chain | null {
  const P = peaks.length;
  if (count < 1 || P < count) return null;
  const NEG = -1e9;
  let prev = new Float64Array(P);
  let cur = new Float64Array(P);
  const back: Int32Array[] = [];
  for (let p = 0; p < P; p++) prev[p] = peaks[p].z - startCost(peaks[p].t);
  const rhythm = (g: number) => {
    const d = (g - opt.syllableSec) / Math.max(0.05, opt.syllableSpread);
    let c = 0.5 * d * d;
    if (g > 0.6) c += (0.6 * (g - 0.6)) / 0.3;
    return Math.min(5, c);
  };
  for (let k = 1; k < count; k++) {
    const bp = new Int32Array(P).fill(-1);
    cur.fill(NEG);
    for (let p = 0; p < P; p++) {
      const tp = peaks[p].t;
      let best = NEG;
      let bi = -1;
      for (let q = p - 1; q >= 0; q--) {
        const g = tp - peaks[q].t;
        if (g < opt.minSyllableGap) continue;
        if (g > opt.maxSyllableGap) break;
        if (prev[q] <= NEG / 2) continue;
        const v = prev[q] - rhythm(g);
        if (v > best) {
          best = v;
          bi = q;
        }
      }
      if (bi >= 0) {
        cur[p] = best + peaks[p].z;
        bp[p] = bi;
      }
    }
    back.push(bp);
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }
  let top = -1;
  let topV = NEG;
  for (let p = 0; p < P; p++) {
    if (prev[p] > topV) {
      topV = prev[p];
      top = p;
    }
  }
  if (top < 0 || topV <= NEG / 2) return null;
  const idx: number[] = [];
  let at = top;
  for (let k = count - 1; k >= 0; k--) {
    idx.push(at);
    if (k > 0) at = back[k - 1][at];
  }
  idx.reverse();
  return { times: idx.map((i) => peaks[i].t), z: idx.map((i) => peaks[i].z), score: topV };
}

/** Sung length of a word from its syllables (s): a rough sung note per syllable. */
export function sungWordSec(syllables: number): number {
  return Math.max(0.18, Math.min(1.1, 0.1 + 0.24 * Math.max(1, syllables)));
}

/** True when a line's word starts are evenly spaced (a guessed rhythm, not a heard one). */
export function evenlySpacedLine(words: Array<{ start: number }>): boolean {
  const d: number[] = [];
  for (let i = 1; i < words.length; i++) {
    const g = words[i].start - words[i - 1].start;
    if (g > 0) d.push(g);
  }
  if (d.length < 2) return false;
  const m = d.reduce((a, b) => a + b, 0) / d.length;
  if (m < 0.1) return false;
  const sd = Math.sqrt(d.reduce((a, b) => a + (b - m) * (b - m), 0) / d.length);
  return sd <= Math.max(0.035, m * 0.12);
}

function abortError(): Error {
  const e = new Error('Sync cancelled');
  e.name = 'AbortError';
  return e;
}

/**
 * Move badly placed lines onto the voice (see the file comment). Same lines, words and order;
 * only times change. Locked lines are returned as they are.
 */
export async function reanchorLines<T extends ReanchorLine>(lines: T[], curves: OnsetCurveLike[], opts: ReanchorOptions): Promise<ReanchorResult<T>> {
  const o = opts;
  const dur = Number.isFinite(o.durationSec) && (o.durationSec as number) > 0 ? (o.durationSec as number) : Math.max(0, ...lines.map((l) => (Number.isFinite(l?.end) ? l.end : 0)), ...lines.flatMap((l) => (l?.words || []).map((w) => w.end || 0))) + 1;
  const combined = combineCurves(curves, dur);
  const out: T[] = lines.slice();
  const idxs = lines.map((l, i) => i).filter((i) => lines[i] && Array.isArray(lines[i].words) && lines[i].words.length > 0);
  let words = 0;
  for (const i of idxs) words += lines[i].words.length;
  if (idxs.length && curves.length) {
    // work in time order so each line's window respects the line before it
    const ordered = idxs.slice().sort((a, b) => lines[a].words[0].start - lines[b].words[0].start || a - b);
    let t0 = Date.now();
    // Up to three passes over the lines: a line whose neighbour was seconds off cannot reach its real
    // place while the neighbour's OLD start blocks the window; once that neighbour has moved (pass
    // 1) the window opens and the line lands on the voice (pass 2). Stops as soon as a pass moves
    // nothing (every line either on the voice or rejected by the audio checks).
    for (let pass = 0; pass < 3; pass++) {
      let prevEnd = Number.NEGATIVE_INFINITY;
      let changed = 0;
      for (let n = 0; n < ordered.length; n++) {
        if (o.signal?.aborted) throw abortError();
        if (Date.now() - t0 > 10) {
          await sleep0();
          if (o.signal?.aborted) throw abortError();
          t0 = Date.now();
        }
        const li = ordered[n];
        const line = out[li];
        const ws = line.words;
        if (line.locked) {
          prevEnd = Math.max(prevEnd, ws[ws.length - 1].end, ws[ws.length - 1].start);
          continue;
        }
        const syl = ws.map((w) => Math.max(1, estimateSyllables(w.text)));
        const total = syl.reduce((a, b) => a + b, 0);
        const oldStart = ws[0].start;
        const oldEnd = Math.max(line.end, ws[ws.length - 1].end, oldStart + 0.1);
        const oldSpan = Math.max(0.3, oldEnd - oldStart);
        let nextStart = Number.POSITIVE_INFINITY;
        let nextLocked = false;
        for (let q = n + 1; q < ordered.length; q++) {
          const nl = out[ordered[q]];
          const ns = nl.words[0].start;
          if (ns > oldStart) {
            nextStart = ns;
            nextLocked = Boolean(nl.locked);
            break;
          }
        }
        const guessed = evenlySpacedLine(ws);
        const shift = guessed ? Math.max(o.maxShiftSec, o.guessedShiftSec) : o.maxShiftSec;
        const lo = Math.max(Number.isFinite(prevEnd) ? prevEnd + 0.02 : 0, oldStart - shift);
        // the line may reach to the next line's (current) start, and a little past it when the next
        // line is not locked: a line whose own span is longer than the guess can end past it
        const hi = Math.min(nextStart - o.minSyllableGap + (nextLocked ? 0 : 0.5), oldStart + shift + oldSpan);
        if (!(hi > lo)) {
          prevEnd = Math.max(prevEnd, ws[ws.length - 1].end);
          continue;
        }
        const peaks = curvePeaks(combined, lo, hi, 0.55, o.minSyllableGap);
        if (peaks.length < total) {
          prevEnd = Math.max(prevEnd, ws[ws.length - 1].end);
          continue;
        }
        const priorW = guessed ? o.prior * 0.25 : o.prior;
        const startCost = (t: number) => priorW * Math.min(1, Math.abs(t - oldStart) / Math.max(0.05, shift));
        const chain = bestPeakChain(peaks, total, o, startCost);
        if (!chain) {
          prevEnd = Math.max(prevEnd, ws[ws.length - 1].end);
          continue;
        }
        // the old placement: each word's syllables spread over the word's own (possibly stretched) time
        const oldSylTimes: number[] = [];
        ws.forEach((w, i) => {
          const d = Math.max(0.06, (Number.isFinite(w.end) ? w.end : w.start + 0.3) - w.start);
          const per = Math.min(0.4, d / syl[i]);
          for (let k = 0; k < syl[i]; k++) oldSylTimes.push(w.start + k * per);
        });
        const oldScore = oldSylTimes.reduce((a, t) => a + curvePeakNear(combined, t, 0.03), 0);
        const gainPerSyl = (chain.score - oldScore) / total;
        const meanZ = chain.z.reduce((a, b) => a + b, 0) / total;
        const info = timesInformativeness(combined, chain.times);
        if (!(gainPerSyl >= o.minGain && meanZ >= o.minPeakZ && info >= o.minInformativeness)) {
          prevEnd = Math.max(prevEnd, ws[ws.length - 1].end);
          continue;
        }
        // words take their own syllables' peaks
        const starts: number[] = [];
        let c = 0;
        for (let i = 0; i < ws.length; i++) {
          starts.push(chain.times[c]);
          c += syl[i];
        }
        // keep order inside the line and off the previous line
        for (let i = 0; i < starts.length; i++) {
          const floor = i === 0 ? (Number.isFinite(prevEnd) ? prevEnd + 0.02 : 0) : starts[i - 1] + o.minWordSec;
          if (starts[i] < floor) starts[i] = floor;
        }
        const ends = starts.map((st, i) => {
          const nat = sungWordSec(syl[i]);
          if (i + 1 < starts.length) return Math.max(st + o.minWordSec, Math.min(starts[i + 1], st + nat * 1.35));
          const nextLim = Number.isFinite(nextStart) ? nextStart - o.minWordSec : dur;
          return Math.max(st + o.minWordSec, Math.min(nextLim, st + nat * 1.6));
        });
        const newWords = ws.map((w, i) => ({ ...w, start: Math.round(starts[i] * 1000) / 1000, end: Math.round(Math.max(ends[i], starts[i] + o.minWordSec) * 1000) / 1000 }));
        if (!ws.some((w, i) => Math.abs(newWords[i].start - w.start) >= 0.01)) {
          prevEnd = Math.max(prevEnd, ws[ws.length - 1].end);
          continue;
        }
        out[li] = { ...line, words: newWords, start: newWords[0].start, end: newWords[newWords.length - 1].end };
        prevEnd = Math.max(prevEnd, newWords[newWords.length - 1].end);
        changed++;
      }
      if (!changed) break;
    }
  }
  // report against the input the caller handed in
  let reanchored = 0;
  let moved = 0;
  const wordShifts: number[] = [];
  for (const li of idxs) {
    const a = lines[li].words;
    const b = out[li].words;
    let any = false;
    for (let i = 0; i < a.length && i < b.length; i++) {
      const d = Math.abs(b[i].start - a[i].start);
      if (d >= 0.01) {
        moved++;
        wordShifts.push(d);
        any = true;
      }
    }
    if (any) reanchored++;
  }
  const meanShiftMs = wordShifts.length ? Math.round((wordShifts.reduce((a, b) => a + b, 0) / wordShifts.length) * 1000) : 0;
  const maxShiftMs = wordShifts.length ? Math.round(Math.max(...wordShifts) * 1000) : 0;
  return { lines: out, report: { lines: idxs.length, reanchored, words, moved, meanShiftMs, maxShiftMs } };
}
