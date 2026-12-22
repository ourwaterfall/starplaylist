/**
 * Client-side audio refinement of lyric timing. Runs on the phone after the AI (or the user)
 * produced word times: a vocal-band (≈200–4000 Hz) energy envelope and spectral-flux onsets are
 * computed once, then every word start is pulled onto the nearest confident vocal onset, line
 * starts prefer onsets that follow a silence, word ends follow the vocal energy decay, and the
 * result is kept monotonic with no overlaps and a minimum word length.
 *
 * Pure TypeScript (no Web Audio needed): pass mono samples + sample rate. A 3-minute song
 * analyses in well under a second on a budget phone (512-point FFT, 10 ms hop at 16 kHz).
 */
import {
  backingVocalFlags,
  distributeBySyllables,
  enforceTimingConstraints,
  isHeldSpelling,
  looksEvenlySpaced,
  tokenizeLine,
  type SyncLine,
} from './syncCore.ts';

export interface VocalOnset {
  /** Seconds. */
  t: number;
  /** 0..1 relative onset strength. */
  strength: number;
  /** 0..1: how quiet the 150 ms before it were (1 = silence → a likely phrase start). */
  silenceBefore: number;
}

export interface VocalAnalysis {
  durationSec: number;
  hopSec: number;
  /** Vocal-band log energy per frame, normalised 0..1. */
  energy: Float32Array;
  /** Energy level above which the voice counts as active. */
  activeThreshold: number;
  onsets: VocalOnset[];
}

export interface AnalyzeOptions {
  lowHz?: number;
  highHz?: number;
  /** Analysis hop in seconds (default 10 ms). */
  hopSec?: number;
}

/* --------------------------------- FFT (radix-2, in place) --------------------------------- */

export function makeFft(n: number) {
  const levels = Math.log2(n);
  if (!Number.isInteger(levels)) throw new Error('FFT size must be a power of two');
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let x = i;
    let y = 0;
    for (let b = 0; b < levels; b++) {
      y = (y << 1) | (x & 1);
      x >>>= 1;
    }
    rev[i] = y;
  }
  return (re: Float64Array, im: Float64Array) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >>> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = i, k = 0; j < i + half; j++, k += step) {
          const l = j + half;
          const tre = re[l] * cos[k] + im[l] * sin[k];
          const tim = -re[l] * sin[k] + im[l] * cos[k];
          re[l] = re[j] - tre;
          im[l] = im[j] - tim;
          re[j] += tre;
          im[j] += tim;
        }
      }
    }
  };
}

function percentile(arr: ArrayLike<number>, p: number): number {
  const a = Array.from(arr).sort((x, y) => x - y);
  if (a.length === 0) return 0;
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))];
}

/** Mix an AudioBuffer-like object down to mono. */
export function mixToMono(buffer: { numberOfChannels: number; getChannelData(c: number): Float32Array; length?: number }): Float32Array {
  const ch0 = buffer.getChannelData(0);
  if (buffer.numberOfChannels < 2) return ch0;
  const out = new Float32Array(ch0.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += d[i] / buffer.numberOfChannels;
  }
  return out;
}

/**
 * Vocal-band energy envelope + spectral-flux onsets.
 */
export function analyzeVocalOnsets(samples: Float32Array, sampleRate: number, opts: AnalyzeOptions = {}): VocalAnalysis {
  const lowHz = opts.lowHz ?? 200;
  const highHz = opts.highHz ?? 4000;
  // Decimate to ~16 kHz (box filter) so phones do a quarter of the work on 48 kHz audio.
  const factor = Math.max(1, Math.round(sampleRate / 16000));
  const sr = sampleRate / factor;
  const n = Math.floor(samples.length / factor);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const base = i * factor;
    for (let k = 0; k < factor; k++) s += samples[base + k];
    x[i] = s / factor;
  }
  const fftSize = sr > 12000 ? 512 : 256;
  const hop = Math.max(1, Math.round(sr * (opts.hopSec ?? 0.01)));
  const hopSec = hop / sr;
  const frames = Math.max(0, Math.floor((n - fftSize) / hop) + 1);
  const durationSec = samples.length / sampleRate;
  const fft = makeFft(fftSize);
  const win = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (fftSize - 1));
  const binHz = sr / fftSize;
  const k0 = Math.max(1, Math.ceil(lowHz / binHz));
  const k1 = Math.min(fftSize / 2 - 1, Math.floor(highHz / binHz));
  const nb = k1 - k0 + 1;

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const prevLog = new Float64Array(nb);
  const energyRaw = new Float32Array(frames);
  const flux = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const off = f * hop;
    for (let i = 0; i < fftSize; i++) {
      re[i] = x[off + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    let e = 0;
    let fl = 0;
    for (let k = k0; k <= k1; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      e += p;
      const lm = Math.log1p(10 * Math.sqrt(p));
      const d = lm - prevLog[k - k0];
      if (f > 0 && d > 0) fl += d;
      prevLog[k - k0] = lm;
    }
    energyRaw[f] = Math.log(1e-10 + e);
    flux[f] = fl / nb;
  }

  // Normalise energy to 0..1 between its quiet floor and loud ceiling.
  const lo = percentile(energyRaw, 0.05);
  const hi = percentile(energyRaw, 0.98);
  const energy = new Float32Array(frames);
  for (let f = 0; f < frames; f++) energy[f] = Math.min(1, Math.max(0, (energyRaw[f] - lo) / Math.max(1e-6, hi - lo)));
  const floor = percentile(energy, 0.2);
  const activeThreshold = Math.min(0.85, floor + 0.18);

  // Onset detection function: lightly smoothed flux, adaptive median threshold, local maxima.
  const odf = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    odf[f] = (flux[Math.max(0, f - 1)] * 0.25 + flux[f] * 0.5 + flux[Math.min(frames - 1, f + 1)] * 0.25);
  }
  const fluxScale = percentile(odf, 0.99) || 1;
  for (let f = 0; f < frames; f++) odf[f] /= fluxScale;
  const medHalf = Math.max(3, Math.round(0.25 / hopSec));
  const localMax = Math.max(1, Math.round(0.03 / hopSec));
  const minSpacing = Math.max(1, Math.round(0.05 / hopSec));
  const beforeFrames = Math.max(1, Math.round(0.15 / hopSec));
  const raw: VocalOnset[] = [];
  let lastPick = -1e9;
  // Sliding median via sampled window (cheap and good enough for thresholds).
  for (let f = 1; f < frames - 1; f++) {
    const v = odf[f];
    if (v < 0.08) continue;
    let isMax = true;
    for (let k = Math.max(0, f - localMax); k <= Math.min(frames - 1, f + localMax); k++) {
      if (odf[k] > v) {
        isMax = false;
        break;
      }
    }
    if (!isMax) continue;
    const w0 = Math.max(0, f - medHalf);
    const w1 = Math.min(frames - 1, f + medHalf);
    const sample: number[] = [];
    const stride = Math.max(1, Math.floor((w1 - w0) / 24));
    for (let k = w0; k <= w1; k += stride) sample.push(odf[k]);
    sample.sort((a, b) => a - b);
    const med = sample[Math.floor(sample.length / 2)];
    const strength = v - med;
    if (strength < 0.05) continue;
    // Onsets need some vocal-band energy right after them (skip noise in silence).
    const after = energy[Math.min(frames - 1, f + 3)];
    if (after < activeThreshold * 0.8) continue;
    if (f - lastPick < minSpacing) {
      const prev = raw[raw.length - 1];
      if (prev && strength > prev.strength) raw.pop();
      else continue;
    }
    let eb = 0;
    for (let k = Math.max(0, f - beforeFrames); k < f; k++) eb += energy[k];
    eb /= Math.max(1, Math.min(f, beforeFrames));
    const silenceBefore = Math.min(1, Math.max(0, (activeThreshold - eb) / Math.max(0.05, activeThreshold)) * 1.5);
    // Window centre is where the flux peak sits relative to the true attack.
    // Flux peaks as the attack enters the window; a quarter window matches measured attacks best.
    const t = f * hopSec + (fftSize / sr) / 4;
    raw.push({ t, strength, silenceBefore });
    lastPick = f;
  }
  const sScale = percentile(raw.map((o) => o.strength), 0.95) || 1;
  const onsets = raw.map((o) => ({
    t: Math.round(o.t * 1000) / 1000,
    strength: Math.min(1, o.strength / sScale),
    silenceBefore: Math.round(o.silenceBefore * 100) / 100,
  }));
  return { durationSec, hopSec, energy, activeThreshold, onsets };
}

/* ------------------------------------ Refinement ------------------------------------------ */

export interface RefineOptions {
  durationSec: number;
  /** Fine snap window around each word start (default ±120 ms). */
  windowSec?: number;
  /** Search range used to measure a line's overall offset / drift (default ±350 ms). */
  driftSearchSec?: number;
  minWordSec?: number;
  /** Gap left between words separated by a real breath / pause. */
  minGapSec?: number;
  /** Show each word this many ms before it is sung (baked in, default 0). */
  revealLeadMs?: number;
  /** Per line, per word confidence from the AI repair (1 = from model, lower = guessed). */
  confidence?: number[][];
  /** Per line: the AI spaced the words evenly (guessing) → redistribute by syllables first. */
  evenlySpaced?: boolean[];
  /** Lines whose start is a human-made anchor (LRCLIB): don't move their first word much. */
  anchoredLines?: boolean[];
  /** Longest a held note may be extended to the energy decay (default 4 s). */
  maxHoldSec?: number;
  /** Tuning knobs (evaluation / experiments). */
  tuning?: Partial<RefineTuning>;
}

export interface RefineTuning {
  /** Slide whole lines over the onset curve (fixes offset / drift). */
  lineMatch: boolean;
  /** Per-word DP snap. */
  wordSnap: boolean;
  /** Prior weight per word against moving a line by the full search range. */
  linePrior: number;
  /** Minimum improvement per word to accept a line move. */
  lineAccept: number;
  /** Bonus when a word lands where the voice is active. */
  voicedBonus: number;
  /** Allowed line stretch (fraction, e.g. 0.05 = ±5 %). */
  maxStretch: number;
  /** Tempo-consistency penalty weight in the DP. */
  tempoWeight: number;
  /** Onset score needed for a full (not half) snap. */
  fullSnapScore: number;
  /** Only snap a line's first word, and only onto a strong onset right after silence. */
  lineStartsOnly: boolean;
  /** Redistribute lines the AI spaced evenly by syllables. */
  redistributeEven: boolean;
}

/**
 * Defaults are deliberately conservative: on our reference clips (full mixes with drums) the
 * whole-line slide and even-spacing redistribution made timing worse, so they are off.
 * See scripts/sync-eval for the numbers.
 */
export const DEFAULT_TUNING: RefineTuning = {
  lineMatch: false,
  wordSnap: true,
  linePrior: 0.2,
  lineAccept: 0.1,
  voicedBonus: 0.1,
  maxStretch: 0.05,
  tempoWeight: 0.35,
  fullSnapScore: 0.3,
  lineStartsOnly: false,
  redistributeEven: false,
}

export interface RefineStats {
  words: number;
  snapped: number;
  partiallySnapped: number;
  meanShiftMs: number;
  lineShiftsMs: number[];
}

function energyAt(a: VocalAnalysis, t: number): number {
  const f = Math.round(t / a.hopSec);
  if (f < 0 || f >= a.energy.length) return 0;
  return a.energy[f];
}

/** First time at/after `from` (and before `limit`) where vocal energy stays below threshold for 60 ms. */
export function findEnergyDecay(a: VocalAnalysis, from: number, limit: number): number | null {
  const hold = Math.max(1, Math.round(0.06 / a.hopSec));
  const f0 = Math.max(0, Math.round(from / a.hopSec));
  const f1 = Math.min(a.energy.length - 1, Math.round(limit / a.hopSec));
  let run = 0;
  for (let f = f0; f <= f1; f++) {
    if (a.energy[f] < a.activeThreshold) {
      run++;
      if (run >= hold) return (f - hold + 1) * a.hopSec;
    } else run = 0;
  }
  return null;
}

function onsetsIn(a: VocalAnalysis, lo: number, hi: number): VocalOnset[] {
  // Binary search for the first onset >= lo.
  let l = 0;
  let h = a.onsets.length;
  while (l < h) {
    const m = (l + h) >> 1;
    if (a.onsets[m].t < lo) l = m + 1;
    else h = m;
  }
  const out: VocalOnset[] = [];
  for (let i = l; i < a.onsets.length && a.onsets[i].t <= hi; i++) out.push(a.onsets[i]);
  return out;
}

/**
 * Refine word / line timing against the vocal analysis. Keeps text untouched.
 */
export function refineLinesWithAudio<T extends SyncLine>(
  input: T[],
  analysis: VocalAnalysis,
  opts: RefineOptions
): { lines: T[]; stats: RefineStats } {
  const dur = Math.max(0.5, opts.durationSec);
  const W = opts.windowSec ?? 0.12;
  const driftW = opts.driftSearchSec ?? 0.35;
  const minW = opts.minWordSec ?? 0.06;
  const gap = opts.minGapSec ?? 0.02;
  const maxHold = opts.maxHoldSec ?? 4;
  const tune: RefineTuning = { ...DEFAULT_TUNING, ...(opts.tuning || {}) };
  const stats: RefineStats = { words: 0, snapped: 0, partiallySnapped: 0, meanShiftMs: 0, lineShiftsMs: [] };
  let shiftSum = 0;

  // 0. Make sure words match the line text; redistribute guessed (evenly spaced) lines.
  let lines = input.map((ln, li) => {
    const tokens = tokenizeLine(ln.text);
    const wordsOk = ln.words.length === tokens.length && ln.words.every((w) => Number.isFinite(w.start) && Number.isFinite(w.end));
    const even = tune.redistributeEven && (opts.evenlySpaced?.[li] ?? (wordsOk && looksEvenlySpaced(ln.words.map((w) => w.start))));
    if (!wordsOk || even) {
      const s = wordsOk ? ln.words[0].start : ln.start;
      const e = wordsOk ? ln.words[ln.words.length - 1].end : ln.end;
      return { ...ln, words: distributeBySyllables(tokens, s, Math.max(e, s + 0.1 * tokens.length)) };
    }
    return { ...ln, words: ln.words.map((w) => ({ ...w })) };
  });
  lines = enforceTimingConstraints(lines, { durationSec: dur, minWordSec: minW });
  const original = lines.map((ln) => ln.words.map((w) => w.start));

  // 1. Line template match (fixes AI offset / drift / tempo): slide and slightly stretch the
  //    line's whole word pattern over the onset strength curve and keep the best fit. Using all
  //    words at once is far more robust than snapping each word alone when onsets are dense.
  const sigmaT = 0.05;
  const lineScore = (ln: SyncLine, li: number, delta: number, stretch: number) => {
    const s0 = ln.words[0].start;
    let total = 0;
    ln.words.forEach((w, wi) => {
      const p = s0 + delta + (w.start - s0) * stretch;
      let best = 0;
      for (const o of onsetsIn(analysis, p - 3 * sigmaT, p + 3 * sigmaT)) {
        let sc = o.strength * Math.exp(-0.5 * ((o.t - p) / sigmaT) ** 2);
        if (wi === 0) sc *= 1 + 0.6 * o.silenceBefore;
        if (sc > best) best = sc;
      }
      // Words should start where the voice is (or becomes) active.
      const ePrev = energyAt(analysis, p - 0.03);
      const eNext = energyAt(analysis, p + 0.04);
      const voiced = eNext >= analysis.activeThreshold ? tune.voicedBonus * (1 + Math.max(0, eNext - ePrev)) : 0;
      total += best + voiced;
    });
    void li;
    return total;
  };
  const stretches = [1 - tune.maxStretch, 1 - tune.maxStretch / 2, 1, 1 + tune.maxStretch / 2, 1 + tune.maxStretch];
  lines = lines.map((ln, li) => {
    if (ln.words.length === 0 || !tune.lineMatch) {
      stats.lineShiftsMs.push(0);
      return ln;
    }
    const range = opts.anchoredLines?.[li] ? 0.08 : driftW;
    const base = lineScore(ln, li, 0, 1);
    let best = { d: 0, s: 1, sc: base };
    for (const st of ln.words.length >= 4 && tune.maxStretch > 0 ? stretches : [1]) {
      for (let d = -range; d <= range + 1e-9; d += 0.01) {
        // Prior towards the model's own timing: only clear evidence moves a whole line.
        const sc = lineScore(ln, li, d, st) - tune.linePrior * ln.words.length * ((d / Math.max(0.1, range)) ** 2 + ((st - 1) / 0.05) ** 2 * 0.5);
        if (sc > best.sc) best = { d, s: st, sc };
      }
    }
    const improvement = best.sc - base;
    const accept = improvement > tune.lineAccept * ln.words.length;
    stats.lineShiftsMs.push(accept ? Math.round(best.d * 1000) : 0);
    if (!accept) return ln;
    const s0 = ln.words[0].start;
    return {
      ...ln,
      words: ln.words.map((w) => {
        const ns = s0 + best.d + (w.start - s0) * best.s;
        const ne = s0 + best.d + (w.end - s0) * best.s;
        return { ...w, start: ns, end: ne };
      }),
    };
  });

  // 2. Fine snap per line: order-preserving assignment of words to onsets (DP), rewarding onset
  //    strength and closeness, and penalising gaps that disagree with the line's syllable tempo.
  lines = lines.map((ln, li) => {
    const words = ln.words;
    const n = words.length;
    if (n === 0 || !tune.wordSnap) return ln;
    const backing = backingVocalFlags(words.map((w) => w.text));
    const conf = opts.confidence?.[li];
    const lo = words[0].start - W * 1.6;
    const hi = words[n - 1].start + W * 1.6;
    const cands = onsetsIn(analysis, lo, hi);
    const m = cands.length;
    const winFor = (j: number) => (conf && conf[j] !== undefined && conf[j] < 0.6 ? W * 1.5 : W);
    const score = (j: number, k: number) => {
      const o = cands[k];
      const wj = winFor(j);
      const d = o.t - words[j].start;
      if (Math.abs(d) > wj) return 0;
      if (tune.lineStartsOnly && (j > 0 || o.silenceBefore < 0.5 || o.strength < 0.4)) return 0;
      let s = o.strength * Math.exp(-0.5 * (d / (wj * 0.5)) ** 2);
      if (j === 0) s *= 1 + 0.6 * o.silenceBefore;
      if (backing[j]) s *= 0.5;
      if (j === 0 && opts.anchoredLines?.[li]) s *= Math.exp(-0.5 * (d / 0.06) ** 2);
      return s;
    };
    // Interval between two snapped words vs what the predicted rhythm says.
    const tempoPenalty = (ja: number, ka: number, jb: number, kb: number) => {
      const predicted = Math.max(0.04, words[jb].start - words[ja].start);
      const actual = cands[kb].t - cands[ka].t;
      if (actual <= 0) return 10;
      const lr = Math.log(actual / predicted);
      return tune.tempoWeight * lr * lr;
    };
    const TH = 0.12;
    type St = { total: number; path: number[]; lastJ: number };
    let prev = new Map<number, St>();
    prev.set(-1, { total: 0, path: [], lastJ: -1 });
    for (let j = 0; j < n; j++) {
      const next = new Map<number, St>();
      const put = (k: number, st: St) => {
        const cur = next.get(k);
        if (!cur || st.total > cur.total) next.set(k, st);
      };
      for (const [lastK, st] of prev) {
        put(lastK, { total: st.total, path: [...st.path, -1], lastJ: st.lastJ });
        for (let k = lastK + 1; k < m; k++) {
          const sc = score(j, k);
          if (sc < TH) continue;
          let tot = st.total + sc;
          if (lastK >= 0) {
            if (cands[k].t - cands[lastK].t < minW * (j - st.lastJ)) continue;
            tot -= tempoPenalty(st.lastJ, lastK, j, k);
          }
          put(k, { total: tot, path: [...st.path, k], lastJ: j });
        }
      }
      prev = next;
    }
    let bestPath: number[] = new Array(n).fill(-1);
    let bestTot = -Infinity;
    for (const st of prev.values()) if (st.total > bestTot) {
      bestTot = st.total;
      bestPath = st.path;
    }
    const newStarts = words.map((w) => w.start);
    const anchored: boolean[] = new Array(n).fill(false);
    bestPath.forEach((k, j) => {
      if (k < 0) return;
      const sc = score(j, k);
      const target = cands[k].t;
      if (sc >= tune.fullSnapScore) {
        newStarts[j] = target;
        stats.snapped++;
      } else {
        newStarts[j] = words[j].start + (target - words[j].start) * 0.5;
        stats.partiallySnapped++;
      }
      anchored[j] = true;
    });
    // 3. Unsnapped words: keep their rhythm, re-mapped between the moved neighbours.
    for (let j = 0; j < n; j++) {
      if (anchored[j]) continue;
      let a = j - 1;
      while (a >= 0 && !anchored[a]) a--;
      let b = j + 1;
      while (b < n && !anchored[b]) b++;
      if (a >= 0 && b < n) {
        const o0 = words[a].start;
        const o1 = words[b].start;
        const fr = o1 > o0 ? (words[j].start - o0) / (o1 - o0) : (j - a) / (b - a);
        newStarts[j] = newStarts[a] + (newStarts[b] - newStarts[a]) * Math.min(1, Math.max(0, fr));
      } else if (a >= 0) newStarts[j] = words[j].start + (newStarts[a] - words[a].start);
      else if (b < n) newStarts[j] = words[j].start + (newStarts[b] - words[b].start);
    }
    const out = words.map((w, j) => ({ ...w, start: newStarts[j], end: Math.max(newStarts[j] + minW, w.end + (newStarts[j] - w.start)) }));
    return { ...ln, words: out };
  });
  lines = enforceTimingConstraints(lines, { durationSec: dur, minWordSec: minW });

  // 4. Ends: follow the vocal decay; legato words run to the next word; hold sustained notes.
  const flat: Array<{ li: number; wi: number }> = [];
  lines.forEach((ln, li) => ln.words.forEach((_, wi) => flat.push({ li, wi })));
  lines = lines.map((ln) => ({ ...ln, words: ln.words.map((w) => ({ ...w })) }));
  for (let k = 0; k < flat.length; k++) {
    const { li, wi } = flat[k];
    const w = lines[li].words[wi];
    const nextStart = k < flat.length - 1 ? lines[flat[k + 1].li].words[flat[k + 1].wi].start : dur;
    const isLineEnd = wi === lines[li].words.length - 1;
    const limit = Math.min(nextStart - gap, w.start + (isLineEnd || isHeldSpelling(w.text) ? maxHold : 2));
    const decay = findEnergyDecay(analysis, w.start + minW, Math.max(w.start + minW, limit));
    let end: number;
    if (decay === null) {
      // Voice still going: legato into the next word (mid-line) or hold to the limit (line end).
      end = isLineEnd ? Math.max(w.end, Math.min(limit, w.end + 1.5)) : nextStart - gap;
      if (!isLineEnd && energyAt(analysis, nextStart - 0.03) < analysis.activeThreshold) end = Math.min(end, Math.max(w.end, w.start + minW));
    } else {
      end = decay;
      // A short dip inside a phrase is not a pause: close tiny gaps so words don't flicker.
      if (!isLineEnd && nextStart - decay < 0.12) end = nextStart - gap;
    }
    w.end = Math.max(w.start + minW, Math.min(end, nextStart - (isLineEnd ? gap * 2 : 0)));
  }
  lines = enforceTimingConstraints(lines, { durationSec: dur, minWordSec: minW });

  // 5. Reveal lead: show each word a touch before it is sung.
  const lead = (opts.revealLeadMs ?? 0) / 1000;
  if (lead !== 0) lines = applyRevealLead(lines, lead * 1000, dur);

  lines.forEach((ln, li) =>
    ln.words.forEach((w, wi) => {
      stats.words++;
      const o = original[li]?.[wi];
      if (o !== undefined) shiftSum += Math.abs(w.start + lead - o);
    })
  );
  stats.meanShiftMs = stats.words ? Math.round((shiftSum / stats.words) * 1000) : 0;
  return { lines, stats };
}

/** Shift every word (and line) earlier by `leadMs` (negative = later), kept inside the song. */
export function applyRevealLead<T extends SyncLine>(lines: T[], leadMs: number, durationSec: number): T[] {
  const lead = leadMs / 1000;
  if (!lead) return lines;
  const shifted = lines.map((ln) => ({
    ...ln,
    words: ln.words.map((w) => ({ ...w, start: Math.max(0, w.start - lead), end: Math.max(0.001, w.end - lead) })),
  }));
  return enforceTimingConstraints(shifted, { durationSec, minWordSec: 0.04 });
}
