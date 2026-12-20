/**
 * Audio-driven lyric line alignment.
 *
 * The AI (Gemini) gives us the lyric TEXT reliably, but its timestamps drift, jump and sometimes
 * are missing. This module times the lines from the audio itself:
 *
 *   1. analyzeVocalActivity  – one pass over the decoded song: a vocal-presence score per 10 ms
 *      frame (voice-band 200–4000 Hz energy above the running accompaniment level, weighted by
 *      how tonal the frame is – voices are harmonic, drums are noise – and, for stereo, by how
 *      centred it is – lead vocals sit in the middle, pads and guitars are wide), plus spectral-
 *      flux onsets. The active regions are cut into short "units" at silences and strong onsets.
 *
 *   2. alignLinesToVocals    – dynamic programming over (line, unit): every line, in order, gets
 *      a contiguous run of units whose length matches its syllable count; line starts prefer
 *      units that follow a silence or a strong onset; vocal units may be left unused (ad-libs,
 *      leakage) and a line may get no unit (then it is placed between its neighbours). The AI /
 *      LRCLIB times are only a soft prior: they are first fitted to a first audio-only pass with
 *      a robust line (offset + tempo), so a global offset or drift is removed, and wrong or
 *      shuffled times are simply outvoted. LRCLIB human line starts are strong anchors.
 *
 *   3. Word times inside a line are spread over the line's voiced time by syllable weight and
 *      snapped to unit starts nearby.
 *
 * Pure TypeScript, no Web Audio: pass channel data + sample rate. Fast enough for the browser
 * (a 4-minute stereo song analyses in well under 2 s).
 *
 * All times are SECONDS.
 */
import { tokenizeLine, wordWeight, type SyncLine, type SyncWord } from './syncCore.ts';

/* ------------------------------------------------------------------------------------------ */
/* Analysis                                                                                    */
/* ------------------------------------------------------------------------------------------ */

export interface VocalUnit {
  start: number;
  end: number;
  /** Silence before this unit (0 when it was cut from the previous unit at an onset). */
  gapBefore: number;
  /** 0..1 onset strength at the unit start. */
  onset: number;
  /** 0..1 mean vocal-presence score inside the unit (how sure we are it is singing). */
  strength: number;
}

export interface VocalActivity {
  durationSec: number;
  hopSec: number;
  /** 0..1 vocal presence per frame. */
  score: Float32Array;
  /** 0..1 onset strength per frame (vocal-band spectral flux, normalised). */
  onset: Float32Array;
  units: VocalUnit[];
  /** Seconds of detected vocal activity. */
  voicedSec: number;
  /** Milliseconds the analysis took. */
  analysisMs: number;
}

export interface AnalyzeVocalOptions {
  lowHz?: number;
  highHz?: number;
}

function makeFft(n: number) {
  const levels = Math.round(Math.log2(n));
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

function quantile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const a = values.slice().sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))];
}

/** Tunables (exported so the offline evaluation can sweep them). */
export const VOCAL_TUNING = {
  relCenter: 0.45,
  relWidth: 0.08,
  tonalFloor: 0.1,
  centreFloor: 0.3,
  onThreshold: 0.45,
  offThreshold: 0.3,
  minUnitSec: 0.08,
  lineStartCost: 1.4,
  missCost: 5,
  skipPerSec: 1.6,
  durCost: 1.2,
  gapFree: 0.25,
  gapSlope: 3,
  gapKnee: 1.2,
  gapSteep: 4,
  pass1Prior: 0.8,
  priorWeight: 3,
  priorSigma: 1.2,
  gridMinGain: 0.08,
  minPriorCoverage: 0.5,
  trustRatio: 0.7,
  maxExtraAudioCost: 0.4,
  sureRatio: 0.7,
  windowSec: 3,
  mapPenalty: 0.1,
  maxSkippedFrac: 0.2,
  weakStartCost: 2,
  weakRatio: 0.55,
};

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Vocal-presence envelope, onsets and vocal units of a song.
 * `channels`: one (mono) or two (stereo) Float32Arrays of equal length.
 */
export function analyzeVocalActivity(
  channels: Float32Array[],
  sampleRate: number,
  opts: AnalyzeVocalOptions = {}
): VocalActivity {
  const t0 = now();
  const lowHz = opts.lowHz ?? 200;
  const highHz = opts.highHz ?? 4000;
  const L = channels[0] || new Float32Array(0);
  const R = channels.length > 1 && channels[1] && channels[1].length === L.length ? channels[1] : null;

  // Decimate to ~16 kHz (box filter) – vocal band only needs 8 kHz Nyquist.
  const factor = Math.max(1, Math.round(sampleRate / 16000));
  const sr = sampleRate / factor;
  const n = Math.floor(L.length / factor);
  const mid = new Float32Array(n);
  const side = R ? new Float32Array(n) : null;
  for (let i = 0; i < n; i++) {
    let m = 0;
    let s = 0;
    const base = i * factor;
    for (let k = 0; k < factor; k++) {
      const l = L[base + k];
      const r = R ? R[base + k] : l;
      m += l + r;
      s += l - r;
    }
    mid[i] = (m * 0.5) / factor;
    if (side) side[i] = (s * 0.5) / factor;
  }

  const fftSize = sr > 11000 ? 512 : 256;
  const hop = Math.max(1, Math.round(sr * 0.01));
  const hopSec = hop / sr;
  const frames = Math.max(0, Math.floor((n - fftSize) / hop) + 1);
  const durationSec = L.length / sampleRate;
  const fft = makeFft(fftSize);
  const win = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (fftSize - 1));
  const binHz = sr / fftSize;
  const k0 = Math.max(1, Math.ceil(lowHz / binHz));
  const k1 = Math.min(fftSize / 2 - 1, Math.floor(highHz / binHz));
  const nb = k1 - k0 + 1;

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const sre = new Float64Array(fftSize);
  const sim = new Float64Array(fftSize);
  const prevLog = new Float64Array(nb);
  const logE = new Float32Array(frames);
  const flat = new Float32Array(frames);
  const midFrac = new Float32Array(frames);
  const flux = new Float32Array(frames);
  let sideTotal = 0;
  let midTotal = 0;

  for (let f = 0; f < frames; f++) {
    const off = f * hop;
    for (let i = 0; i < fftSize; i++) {
      re[i] = mid[off + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    let e = 0;
    let logSum = 0;
    let fl = 0;
    for (let k = k0; k <= k1; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      e += p;
      logSum += Math.log(p + 1e-12);
      const lm = Math.log1p(10 * Math.sqrt(p));
      const d = lm - prevLog[k - k0];
      if (f > 0 && d > 0) fl += d;
      prevLog[k - k0] = lm;
    }
    const mean = e / nb;
    logE[f] = Math.log10(e + 1e-10);
    // Spectral flatness: 0 = pure tones (voice harmonics), 1 = white noise (cymbals, snares).
    flat[f] = mean > 1e-12 ? Math.min(1, Math.exp(logSum / nb) / mean) : 1;
    flux[f] = fl / nb;
    midTotal += e;
    if (side) {
      for (let i = 0; i < fftSize; i++) {
        sre[i] = side[off + i] * win[i];
        sim[i] = 0;
      }
      fft(sre, sim);
      let es = 0;
      for (let k = k0; k <= k1; k++) es += sre[k] * sre[k] + sim[k] * sim[k];
      sideTotal += es;
      midFrac[f] = e / (e + es + 1e-12);
    } else {
      midFrac[f] = 1;
    }
  }
  // A (near) mono file has no side information: do not use it.
  const useSide = side !== null && sideTotal > midTotal * 0.02;

  // Accompaniment level: a low percentile of the band energy over a sliding ~8 s window,
  // computed on 100 ms blocks so it is cheap.
  const blockFrames = Math.max(1, Math.round(0.1 / hopSec));
  const nBlocks = Math.max(1, Math.ceil(frames / blockFrames));
  const blockVal: number[] = [];
  for (let b = 0; b < nBlocks; b++) {
    let s = 0;
    let c = 0;
    for (let f = b * blockFrames; f < Math.min(frames, (b + 1) * blockFrames); f++) {
      s += logE[f];
      c++;
    }
    blockVal.push(c ? s / c : -10);
  }
  const globalFloor = quantile(blockVal, 0.05);
  const globalCeil = quantile(blockVal, 0.97);
  const halfWin = 40; // blocks (4 s each side)
  const baseBlock = new Float32Array(nBlocks);
  for (let b = 0; b < nBlocks; b++) {
    const lo = Math.max(0, b - halfWin);
    const hi = Math.min(nBlocks - 1, b + halfWin);
    const vals: number[] = [];
    for (let k = lo; k <= hi; k += 2) vals.push(blockVal[k]);
    baseBlock[b] = quantile(vals, 0.12);
  }
  // Rough onset scale.
  const fluxScale = quantile(Array.from(flux.filter((_, i) => i % 3 === 0)), 0.98) || 1;

  const raw = new Float32Array(frames);
  const onset = new Float32Array(frames);
  const range = Math.max(0.3, globalCeil - globalFloor);
  for (let f = 0; f < frames; f++) {
    const b = Math.min(nBlocks - 1, Math.floor(f / blockFrames));
    // Relative level above the accompaniment (log10 units: 0.1 = 1 dB), and absolute loudness
    // (very quiet frames are never vocals).
    const rel = logE[f] - baseBlock[b];
    const abs = (logE[f] - globalFloor) / range;
    const loud = 1 / (1 + Math.exp(-(rel - VOCAL_TUNING.relCenter) / VOCAL_TUNING.relWidth));
    const audible = Math.min(1, Math.max(0, (abs - 0.15) / 0.25));
    const tonal = Math.min(1, Math.max(0, (0.55 - flat[f]) / 0.4));
    const centre = useSide ? Math.min(1, Math.max(0, (midFrac[f] - 0.55) / 0.3)) : 1;
    raw[f] = loud * audible * (VOCAL_TUNING.tonalFloor + (1 - VOCAL_TUNING.tonalFloor) * tonal) * (VOCAL_TUNING.centreFloor + (1 - VOCAL_TUNING.centreFloor) * centre);
    onset[f] = Math.min(1, flux[f] / fluxScale);
  }
  // Smooth the score over ~50 ms.
  const score = new Float32Array(frames);
  const sw = Math.max(1, Math.round(0.025 / hopSec));
  {
    let acc = 0;
    let cnt = 0;
    for (let f = 0; f < Math.min(frames, sw); f++) {
      acc += raw[f];
      cnt++;
    }
    for (let f = 0; f < frames; f++) {
      const add = f + sw;
      if (add < frames) {
        acc += raw[add];
        cnt++;
      }
      const rem = f - sw - 1;
      if (rem >= 0) {
        acc -= raw[rem];
        cnt--;
      }
      score[f] = acc / Math.max(1, cnt);
    }
  }

  const units = segmentUnits(score, onset, hopSec);
  const voicedSec = units.reduce((s, u) => s + (u.end - u.start), 0);
  return { durationSec, hopSec, score, onset, units, voicedSec, analysisMs: now() - t0 };
}

/** Cut the vocal-presence curve into units: active runs, split again at strong onsets/dips. */
export function segmentUnits(score: Float32Array, onset: Float32Array, hopSec: number): VocalUnit[] {
  const frames = score.length;
  const on = VOCAL_TUNING.onThreshold;
  const off = VOCAL_TUNING.offThreshold;
  const runs: Array<[number, number]> = [];
  let active = false;
  let s0 = 0;
  for (let f = 0; f < frames; f++) {
    const v = score[f];
    if (!active && v >= on) {
      active = true;
      // Walk back to where the rise began.
      let b = f;
      while (b > 0 && score[b - 1] >= off && score[b - 1] < score[b] + 1e-6 && f - b < Math.round(0.08 / hopSec)) b--;
      s0 = b;
    } else if (active && v < off) {
      active = false;
      runs.push([s0, f]);
    }
  }
  if (active) runs.push([s0, frames]);

  // Merge runs separated by tiny gaps (consonants), drop blips.
  const mergeGap = Math.round(0.07 / hopSec);
  const minLen = Math.round(VOCAL_TUNING.minUnitSec / hopSec);
  const merged: Array<[number, number]> = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && r[0] - last[1] <= mergeGap) last[1] = r[1];
    else merged.push([r[0], r[1]]);
  }
  const kept = merged.filter((r) => r[1] - r[0] >= minLen);

  const units: VocalUnit[] = [];
  const minPiece = Math.round(0.2 / hopSec);
  const nearOnset = (f: number) => {
    let best = 0;
    for (let k = Math.max(0, f - 3); k <= Math.min(frames - 1, f + 5); k++) best = Math.max(best, onset[k]);
    return best;
  };
  let prevEnd = 0;
  for (const [a, b] of kept) {
    // Candidate cut points inside the run: local onset peaks or score dips.
    const cuts: number[] = [];
    let last = a;
    for (let f = a + minPiece; f < b - minPiece; f++) {
      if (f - last < minPiece) continue;
      const o = onset[f];
      const isPeak = o >= 0.3 && o >= onset[f - 1] && o >= onset[f + 1];
      const dip = score[f] < 0.6 * Math.max(score[Math.max(a, f - 8)], score[Math.min(b - 1, f + 8)]) && score[f] <= score[f - 1] && score[f] <= score[f + 1];
      if (isPeak || dip) {
        cuts.push(f);
        last = f;
      }
    }
    const bounds = [a, ...cuts, b];
    for (let i = 0; i < bounds.length - 1; i++) {
      const fs = bounds[i];
      const fe = bounds[i + 1];
      const start = fs * hopSec;
      let sum = 0;
      for (let f = fs; f < fe; f++) sum += score[f];
      units.push({
        strength: Math.round((sum / Math.max(1, fe - fs)) * 100) / 100,
        start: Math.round(start * 1000) / 1000,
        end: Math.round(fe * hopSec * 1000) / 1000,
        gapBefore: i === 0 ? Math.max(0, Math.round((start - prevEnd) * 1000) / 1000) : 0,
        onset: Math.round(nearOnset(fs) * 100) / 100,
      });
    }
    prevEnd = b * hopSec;
  }
  return units;
}

/* ------------------------------------------------------------------------------------------ */
/* Alignment                                                                                   */
/* ------------------------------------------------------------------------------------------ */

export interface AlignLineIn extends SyncLine {}

export interface AlignOptions {
  durationSec: number;
  /** Per line: true when its time is a human (LRCLIB) line start – a strong anchor. */
  anchored?: boolean[];
  /** Per line: false when its time is missing / invented (ignored as a prior). */
  hasPrior?: boolean[];
}

export interface AlignReport {
  applied: boolean;
  reason?: string;
  lines: number;
  /** Lines that got their own vocal units. */
  matched: number;
  /** How the prior times were mapped onto the audio (audio = scale * prior + offset). */
  priorFit?: { scale: number; offset: number; inliers: number; used: number } | null;
  analysisMs?: number;
  alignMs: number;
  /** Diagnostics (fit quality numbers). */
  debug?: Record<string, number | undefined>;
}

interface PriorModel {
  t: Float64Array; // NaN = none
  weight: Float64Array;
  sigma: Float64Array;
  /** Optional hard limit: a line may not start further than this from its prior (seconds). */
  window?: Float64Array;
}

interface DpParams {
  rate: number; // seconds per weight unit
  prior: PriorModel | null;
}


function lineWeight(text: string): number {
  const toks = tokenizeLine(text);
  if (toks.length === 0) return 1;
  return toks.reduce((s, t) => s + wordWeight(t), 0);
}

interface DpResult {
  /** Per line: [firstUnit, lastUnitExclusive] or null (no unit). */
  spans: Array<[number, number] | null>;
  cost: number;
  /** Part of `cost` that came from the prior. */
  priorCost: number;
}

function runDp(units: VocalUnit[], weights: number[], p: DpParams): DpResult {
  const LINE_START_COST = VOCAL_TUNING.lineStartCost;
  const MISS_COST = VOCAL_TUNING.missCost;
  const SKIP_PER_SEC = VOCAL_TUNING.skipPerSec;
  const DUR_COST = VOCAL_TUNING.durCost;
  const { gapFree, gapSlope, gapKnee, gapSteep } = VOCAL_TUNING;
  const N = weights.length;
  const U = units.length;
  const W = U + 1;
  const INF = 1e18;
  const dp = new Float64Array((N + 1) * W).fill(INF);
  // back: 0 = skip unit, -1 = miss line, k>0 = line took k units
  const back = new Int32Array((N + 1) * W);
  dp[0] = 0;

  // Prefix sums of internal-gap penalties: gapPen[u] = cost of keeping unit u and u+1 in one line.
  const gapPen = new Float64Array(U);
  for (let u = 0; u < U - 1; u++) {
    const g = units[u + 1].start - units[u].end;
    gapPen[u] = g <= gapFree ? 0 : g <= gapKnee ? (g - gapFree) * gapSlope : (gapKnee - gapFree) * gapSlope + (g - gapKnee) * gapSteep;
  }
  const gapPrefix = new Float64Array(U + 1);
  for (let u = 0; u < U; u++) gapPrefix[u + 1] = gapPrefix[u] + gapPen[u];
  const startCost = new Float64Array(U);
  for (let u = 0; u < U; u++) {
    const q = Math.max(Math.min(1, units[u].gapBefore / 0.35), units[u].onset * 0.8);
    startCost[u] = LINE_START_COST * (1 - q) + VOCAL_TUNING.weakStartCost * (1 - units[u].strength);
  }
  // A line that ends inside a run (next unit glued to it) is as bad as starting inside one.
  const skipCost = units.map((u) => SKIP_PER_SEC * (u.end - u.start) * u.strength * u.strength + 0.05);

  for (let i = 0; i <= N; i++) {
    const row = i * W;
    for (let u = 0; u <= U; u++) {
      const cur = dp[row + u];
      if (cur >= INF) continue;
      if (u < U) {
        const c = cur + skipCost[u];
        if (c < dp[row + u + 1]) {
          dp[row + u + 1] = c;
          back[row + u + 1] = 0;
        }
      }
      if (i === N) continue;
      const nrow = row + W;
      // Missing line (no audible units).
      {
        const c = cur + MISS_COST;
        if (c < dp[nrow + u]) {
          dp[nrow + u] = c;
          back[nrow + u] = -1;
        }
      }
      if (u >= U) continue;
      const expected = Math.max(0.35, weights[i] * p.rate);
      const maxSpan = Math.max(8, expected * 3.5);
      const s = units[u].start;
      let priorCost = 0;
      if (p.prior && Number.isFinite(p.prior.t[i])) {
        const d = s - p.prior.t[i];
        if (p.prior.window && Math.abs(d) > p.prior.window[i]) continue;
        const sg = p.prior.sigma[i];
        priorCost = p.prior.weight[i] * ((d * d) / (d * d + sg * sg));
      }
      const base = cur + startCost[u] + priorCost;
      for (let b = u + 1; b <= U; b++) {
        const span = units[b - 1].end - s;
        if (span > maxSpan && b > u + 1) break;
        const lr = Math.log(Math.max(0.05, span) / expected);
        const durCost = DUR_COST * Math.min(4, lr * lr);
        const endGlue = b < U && units[b].gapBefore === 0 ? LINE_START_COST * 0.25 : 0;
        const c = base + durCost + (gapPrefix[b - 1] - gapPrefix[u]) + endGlue;
        if (c < dp[nrow + b]) {
          dp[nrow + b] = c;
          back[nrow + b] = b - u;
        }
      }
    }
  }

  const spans: Array<[number, number] | null> = new Array(N).fill(null);
  let i = N;
  let u = U;
  const cost = dp[N * W + U];
  while (i > 0 || u > 0) {
    const bk = back[i * W + u];
    if (i > 0 && bk === -1) {
      spans[i - 1] = null;
      i--;
    } else if (bk === 0) {
      u--;
    } else if (i > 0 && bk > 0) {
      spans[i - 1] = [u - bk, u];
      u -= bk;
      i--;
    } else {
      break;
    }
  }
  let priorCost = 0;
  if (p.prior) {
    spans.forEach((sp, li) => {
      if (!sp || !p.prior || !Number.isFinite(p.prior.t[li])) return;
      const d = units[sp[0]].start - p.prior.t[li];
      const sg = p.prior.sigma[li];
      priorCost += p.prior.weight[li] * ((d * d) / (d * d + sg * sg));
    });
  }
  return { spans, cost, priorCost };
}

/** Robust line fit audio ≈ scale * prior + offset over pairs (RANSAC-style, deterministic). */
export function robustTimeFit(
  prior: number[],
  audio: number[],
  opts: { inlierSec?: number; minScale?: number; maxScale?: number } = {}
): { scale: number; offset: number; inliers: number; used: number } | null {
  const tol = opts.inlierSec ?? 0.9;
  const minS = opts.minScale ?? 0.6;
  const maxS = opts.maxScale ?? 1.6;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < prior.length; i++) {
    if (Number.isFinite(prior[i]) && Number.isFinite(audio[i])) pts.push([prior[i], audio[i]]);
  }
  if (pts.length < 3) return null;
  let best: { scale: number; offset: number; count: number } | null = null;
  const consider = (scale: number, offset: number) => {
    if (!(scale >= minS && scale <= maxS)) return;
    let c = 0;
    for (const [x, y] of pts) if (Math.abs(y - (scale * x + offset)) <= tol) c++;
    if (!best || c > best.count) best = { scale, offset, count: c };
  };
  const n = pts.length;
  // Pure offsets (scale 1) and pairs a few lines apart or far apart.
  for (let i = 0; i < n; i++) consider(1, pts[i][1] - pts[i][0]);
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const trials = Math.min(600, n * n);
  for (let t = 0; t < trials; t++) {
    const a = Math.floor(rnd() * n);
    const b = Math.floor(rnd() * n);
    const dx = pts[b][0] - pts[a][0];
    if (Math.abs(dx) < 4) continue;
    const scale = (pts[b][1] - pts[a][1]) / dx;
    consider(scale, pts[a][1] - scale * pts[a][0]);
  }
  if (!best) return null;
  const b0 = best as { scale: number; offset: number; count: number };
  // Least squares on inliers.
  const inl = pts.filter(([x, y]) => Math.abs(y - (b0.scale * x + b0.offset)) <= tol);
  let scale = b0.scale;
  let offset = b0.offset;
  if (inl.length >= 3) {
    const mx = inl.reduce((s, p) => s + p[0], 0) / inl.length;
    const my = inl.reduce((s, p) => s + p[1], 0) / inl.length;
    let sxx = 0;
    let sxy = 0;
    for (const [x, y] of inl) {
      sxx += (x - mx) * (x - mx);
      sxy += (x - mx) * (y - my);
    }
    if (sxx > 1) {
      const s2 = sxy / sxx;
      if (s2 >= minS && s2 <= maxS) {
        scale = s2;
        offset = my - s2 * mx;
      }
    } else {
      offset = my - scale * mx;
    }
  }
  return { scale, offset, inliers: inl.length, used: n };
}

/**
 * How well line intervals sit on the vocals: mean vocal score inside each line minus half the
 * score just before it (a line should start as the voice comes in). Higher is better.
 */
export function makeAgreement(activity: VocalActivity, times: number[], durations: number[], idx: number[]) {
  const hop = activity.hopSec;
  const F = activity.score.length;
  const pre = new Float64Array(F + 1);
  for (let f = 0; f < F; f++) pre[f + 1] = pre[f] + activity.score[f];
  const mean = (a: number, b: number) => {
    const fa = Math.max(0, Math.min(F, Math.round(a / hop)));
    const fb = Math.max(0, Math.min(F, Math.round(b / hop)));
    if (fb <= fa) return 0;
    return (pre[fb] - pre[fa]) / (fb - fa);
  };
  const dur = activity.durationSec;
  return (scale: number, offset: number) => {
    let s = 0;
    let n = 0;
    for (const i of idx) {
      const st = scale * times[i] + offset;
      const d = Math.max(0.4, Math.min(8, durations[i] * scale));
      n++;
      if (st + d < 0 || st > dur) {
        s -= 0.3;
        continue;
      }
      s += mean(st, st + d) - 0.5 * mean(st - 0.35, st);
    }
    return s / Math.max(1, n);
  };
}

/**
 * Global search for the map audio = scale * prior + offset that puts the prior line intervals on
 * the most vocal activity (and line starts right after quieter frames). Independent of the DP,
 * so a drift or offset in the AI's times cannot lock the alignment onto the wrong lines.
 * Returns null when no mapping clearly beats the rest.
 */
export function gridFitPrior(
  activity: VocalActivity,
  prior: number[],
  durations: number[],
  opts: { minScale?: number; maxScale?: number; maxOffset?: number } = {}
): { scale: number; offset: number; gain: number; quality: number } | null {
  const idx = prior.map((t, i) => (Number.isFinite(t) ? i : -1)).filter((i) => i >= 0);
  if (idx.length < 3) return null;
  const evalMap = makeAgreement(activity, prior, durations, idx);
  const minS = opts.minScale ?? 0.78;
  const maxS = opts.maxScale ?? 1.3;
  const maxOff = opts.maxOffset ?? 20;
  let best = { scale: 1, offset: 0, v: -Infinity };
  const all: number[] = [];
  for (let ls = Math.log(minS); ls <= Math.log(maxS) + 1e-9; ls += 0.006) {
    const scale = Math.exp(ls);
    for (let off = -maxOff; off <= maxOff + 1e-9; off += 0.1) {
      const raw = evalMap(scale, off);
      all.push(raw);
      // Mild preference for small corrections: the AI's times are usually roughly right.
      const v = raw - VOCAL_TUNING.mapPenalty * (Math.abs(off) / 10 + Math.abs(ls) * 4);
      if (v > best.v) best = { scale, offset: off, v };
    }
  }
  // Refine around the best.
  for (let ls = Math.log(best.scale) - 0.006; ls <= Math.log(best.scale) + 0.006 + 1e-9; ls += 0.0015) {
    const scale = Math.exp(ls);
    for (let off = best.offset - 0.15; off <= best.offset + 0.15 + 1e-9; off += 0.02) {
      const v = evalMap(scale, off) - VOCAL_TUNING.mapPenalty * (Math.abs(off) / 10 + Math.abs(ls) * 4);
      if (v > best.v) best = { scale, offset: off, v };
    }
  }
  const median = quantile(all, 0.5);
  const quality = evalMap(best.scale, best.offset);
  const gain = quality - median;
  if (gain < VOCAL_TUNING.gridMinGain) return null;
  return { scale: best.scale, offset: best.offset, gain, quality };
}

function spansToStarts(units: VocalUnit[], spans: Array<[number, number] | null>): number[] {
  return spans.map((s) => (s ? units[s[0]].start : NaN));
}

/**
 * Align ordered lines to the vocal units. Returns new lines (same count, same order, same text)
 * with start/end/words from the audio. When the audio gives too little to go on, the input lines
 * come back unchanged and `report.applied` is false.
 */
export function alignLinesToVocals<T extends SyncLine>(
  lines: T[],
  activity: VocalActivity,
  opts: AlignOptions
): { lines: T[]; report: AlignReport } {
  const t0 = now();
  const N = lines.length;
  const dur = Math.max(0.5, opts.durationSec || activity.durationSec);
  let debugInfo: Record<string, number | undefined> = {};
  const units = activity.units.filter((u) => u.start < dur);
  const report = (extra: Partial<AlignReport>): AlignReport => ({
    applied: false,
    lines: N,
    matched: 0,
    analysisMs: activity.analysisMs,
    alignMs: now() - t0,
    ...extra,
  });
  if (N === 0) return { lines, report: report({ reason: 'no lines' }) };
  if (units.length < Math.max(2, Math.ceil(N * 0.5)) || activity.voicedSec < Math.min(8, dur * 0.06)) {
    return { lines, report: report({ reason: 'too little vocal activity detected' }) };
  }

  const weights = lines.map((l) => lineWeight(l.text));
  const totalW = weights.reduce((s, w) => s + w, 0) || 1;
  const rate = Math.min(0.6, Math.max(0.08, activity.voicedSec / totalW));
  const hasPrior = lines.map((l, i) => (opts.hasPrior ? opts.hasPrior[i] !== false : true) && Number.isFinite(l.start));
  const anchored = lines.map((_, i) => Boolean(opts.anchored?.[i]));
  const rawPrior = lines.map((l, i) => (hasPrior[i] ? Number(l.start) : NaN));
  // When most lines have no usable AI time (missing, or out of order and dropped by the repair),
  // the few that remain are not trusted either: align from the audio (and anchors) alone.
  const coverage = rawPrior.filter((t, i) => Number.isFinite(t) && !anchored[i]).length / Math.max(1, anchored.filter((a) => !a).length);
  const priorUsable = coverage >= VOCAL_TUNING.minPriorCoverage;

  // Durations the prior implies (for the grid fit): its own end when sane, else by weight.
  const priorDur = lines.map((l, i) => {
    const d = Number(l.end) - Number(l.start);
    return Number.isFinite(d) && d > 0.3 && d < 12 ? d : weights[i] * rate;
  });

  // 1) Global map of the prior onto the audio (offset + tempo), searched directly on the audio.
  const priorForFit = rawPrior.map((t, i) => (anchored[i] || !priorUsable ? NaN : t));
  const grid = gridFitPrior(activity, priorForFit, priorDur);

  // 2) Audio-only pass (anchors only), used for the rate and as a fallback fit.
  const anchorPrior: PriorModel = {
    t: Float64Array.from(rawPrior.map((t, i) => (anchored[i] ? t : NaN))),
    weight: Float64Array.from(anchored.map((a) => (a ? 3 : 0))),
    sigma: Float64Array.from(anchored.map(() => 1.0)),
  };
  let pass = runDp(units, weights, { rate, prior: anchorPrior });
  const audioStarts = spansToStarts(units, pass.spans);
  const audioDur = pass.spans.map((sp) => (sp ? units[sp[1] - 1].end - units[sp[0]].start : NaN));
  const audioIdx = audioStarts.map((t, i) => (Number.isFinite(t) ? i : -1)).filter((i) => i >= 0);
  const audioQuality = audioIdx.length ? makeAgreement(activity, audioStarts, audioDur, audioIdx)(1, 0) : 0;
  debugInfo = { gridGain: grid?.gain, gridQuality: grid?.quality, audioQuality, coverage };
  let fit: { scale: number; offset: number; inliers: number; used: number } | null = null;
  // How much to trust the prior: a mapped prior that puts lines on clearly less singing than the
  // audio-only solution is probably wrong (hallucinated / guessed times).
  const ratio = grid && audioQuality > 0 ? grid.quality / audioQuality : 0;
  let trust = grid ? (ratio >= VOCAL_TUNING.trustRatio ? 1 : ratio >= VOCAL_TUNING.weakRatio ? 0.35 : 0) : 0;
  if (grid && trust > 0) {
    fit = { scale: grid.scale, offset: grid.offset, inliers: -1, used: priorForFit.filter(Number.isFinite).length };
  } else if (!grid) {
    const f = robustTimeFit(priorForFit, spansToStarts(units, pass.spans));
    if (f && f.inliers >= Math.max(3, Math.ceil(f.used * 0.5))) {
      fit = f;
      trust = 0.35;
    }
  }
  let fitOk = fit !== null;
  const mapped = rawPrior.map((t, i) => (Number.isFinite(t) && (anchored[i] || fit) ? (anchored[i] || !fit ? t : fit.scale * t + fit.offset) : NaN));

  // Singing rate from what the audio-only pass matched.
  let matchedW = 0;
  let matchedSpan = 0;
  pass.spans.forEach((sp, i) => {
    if (!sp) return;
    matchedW += weights[i];
    matchedSpan += units[sp[1] - 1].end - units[sp[0]].start;
  });
  const rate2 = matchedW > 0 ? Math.min(0.6, Math.max(0.08, (matchedSpan / matchedW) * 0.9 + rate * 0.1)) : rate;

  // 3) Final pass: audio + the mapped prior (soft) + anchors (strong).
  if (fitOk) {
    const strongPrior: PriorModel = {
      t: Float64Array.from(mapped),
      weight: Float64Array.from(anchored.map((a) => (a ? 4 : VOCAL_TUNING.priorWeight * trust))),
      sigma: Float64Array.from(anchored.map((a) => (a ? 0.6 : VOCAL_TUNING.priorSigma / Math.max(0.5, trust)))),
      // A well-fitted prior also bounds how far a line may move: decoys (a lead instrument that
      // sounds like singing) can't drag a line across the song.
      window: Float64Array.from(anchored.map((a) => (a ? 1.5 : trust >= 1 ? VOCAL_TUNING.windowSec : VOCAL_TUNING.windowSec * 2))),
    };
    const withPrior = runDp(units, weights, { rate: rate2, prior: strongPrior });
    const audioOnly = runDp(units, weights, { rate: rate2, prior: anchorPrior });
    const audioCostWith = withPrior.cost - withPrior.priorCost;
    const audioCostWithout = audioOnly.cost - audioOnly.priorCost;
    debugInfo.extraAudioCost = (audioCostWith - audioCostWithout) / N;
    // The prior drags lines off the singing far more than it could cost: it is wrong, drop it.
    if (ratio < VOCAL_TUNING.sureRatio && (audioCostWith - audioCostWithout) / N > VOCAL_TUNING.maxExtraAudioCost) {
      pass = audioOnly;
      fit = null;
      fitOk = false;
    } else {
      pass = withPrior;
    }
  } else {
    pass = runDp(units, weights, { rate: rate2, prior: anchorPrior });
  }

  // How much clear singing between the first and last line the alignment left unused. A lot
  // means the vocal detection did not fit these lyrics (choir, brass, dense mix): without AI
  // times to hold it, the audio-only result is not trusted.
  const used = new Uint8Array(units.length);
  let firstU = units.length;
  let lastU = -1;
  pass.spans.forEach((sp) => {
    if (!sp) return;
    for (let u = sp[0]; u < sp[1]; u++) used[u] = 1;
    firstU = Math.min(firstU, sp[0]);
    lastU = Math.max(lastU, sp[1] - 1);
  });
  let inSpan = 0;
  let skipped = 0;
  for (let u = firstU; u <= lastU; u++) {
    const v = (units[u].end - units[u].start) * units[u].strength;
    inSpan += v;
    if (!used[u]) skipped += v;
  }
  const skippedFrac = inSpan > 0 ? skipped / inSpan : 1;
  debugInfo.skippedFrac = skippedFrac;
  if (!fitOk && !anchored.some(Boolean) && skippedFrac > VOCAL_TUNING.maxSkippedFrac) {
    return { lines, report: report({ reason: 'vocals did not fit the lyrics well enough without AI timing', matched: 0, debug: debugInfo }) };
  }
  const matched = pass.spans.filter(Boolean).length;
  if (matched < Math.max(1, Math.ceil(N * 0.4))) {
    return { lines, report: report({ reason: 'too few lines matched vocals', matched, priorFit: fitOk ? fit : null }) };
  }

  // Build times.
  const starts: number[] = new Array(N).fill(NaN);
  const ends: number[] = new Array(N).fill(NaN);
  pass.spans.forEach((sp, i) => {
    if (!sp) return;
    starts[i] = refineStart(activity, units[sp[0]].start);
    ends[i] = units[sp[1] - 1].end;
  });
  // Lines with no unit: place between neighbours, by mapped prior when it fits, else by weight.
  let i = 0;
  while (i < N) {
    if (Number.isFinite(starts[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j < N && !Number.isFinite(starts[j])) j++;
    const lo = i > 0 ? ends[i - 1] : 0;
    const hi = j < N ? starts[j] : dur;
    const room = Math.max(0, hi - lo);
    const wsum = weights.slice(i, j).reduce((s, w) => s + w, 0) || 1;
    let cursor = lo;
    for (let k = i; k < j; k++) {
      const share = (weights[k] / wsum) * room;
      const m = mapped[k];
      const want = Number.isFinite(m) && m >= cursor && m + Math.min(share, 0.6) <= hi ? m : cursor;
      starts[k] = want;
      ends[k] = Math.min(hi, want + Math.max(Math.min(share, weights[k] * rate2 * 1.2), Math.min(0.4, hi - want)));
      cursor = ends[k];
    }
    i = j;
  }

  const out = lines.map((ln, k) => {
    const s = starts[k];
    const e = Math.max(s + 0.05, ends[k]);
    const span = pass.spans[k];
    const segs = span ? units.slice(span[0], span[1]).map((u) => [u.start, u.end] as [number, number]) : [[s, e] as [number, number]];
    if (segs.length) segs[0] = [s, Math.max(s + 0.05, segs[0][1])];
    const words = spreadWordsOverSegments(ln.text, segs, ln.words);
    return { ...ln, start: r3(s), end: r3(e), words };
  });
  return {
    lines: out,
    report: { applied: true, lines: N, matched, priorFit: fitOk ? fit : null, analysisMs: activity.analysisMs, alignMs: now() - t0, debug: debugInfo },
  };
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Move a unit start onto the strongest onset in the 120 ms before / 50 ms after it. */
function refineStart(a: VocalActivity, t: number): number {
  const f0 = Math.max(0, Math.round((t - 0.12) / a.hopSec));
  const f1 = Math.min(a.onset.length - 1, Math.round((t + 0.05) / a.hopSec));
  let best = -1;
  let bf = -1;
  for (let f = f0; f <= f1; f++) {
    if (a.onset[f] > best) {
      best = a.onset[f];
      bf = f;
    }
  }
  if (bf < 0 || best < 0.25) return t;
  // The flux peak sits about a quarter FFT window after the true attack.
  return Math.max(0, bf * a.hopSec);
}

/**
 * Words of a line spread over its voiced segments (phrases) by syllable weight; a word mostly
 * sung in the next phrase starts with that phrase, and words never stay lit across a gap.
 */
export function spreadWordsOverSegments(text: string, segs: Array<[number, number]>, existing?: SyncWord[]): SyncWord[] {
  const tokens = existing && existing.length ? existing.map((w) => w.text) : tokenizeLine(text);
  if (tokens.length === 0 || segs.length === 0) return [];
  const voiced = segs.map(([a, b]) => Math.max(0.02, b - a));
  const totalVoiced = voiced.reduce((s, v) => s + v, 0);
  const at = (x: number): number => {
    // Position x (0..totalVoiced) on the voiced timeline -> seconds.
    let acc = 0;
    for (let k = 0; k < segs.length; k++) {
      if (x <= acc + voiced[k] + 1e-9) return segs[k][0] + (x - acc);
      acc += voiced[k];
    }
    return segs[segs.length - 1][1];
  };
  const segOf = (x: number): number => {
    let acc = 0;
    for (let k = 0; k < segs.length; k++) {
      if (x < acc + voiced[k] - 1e-9) return k;
      acc += voiced[k];
    }
    return segs.length - 1;
  };
  const w = tokens.map((t) => wordWeight(t));
  const tw = w.reduce((s, v) => s + v, 0) || 1;
  let cum = 0;
  const startsW: number[] = [];
  const segW: number[] = [];
  for (let k = 0; k < tokens.length; k++) {
    const x0 = (cum / tw) * totalVoiced;
    const x1 = ((cum + w[k]) / tw) * totalVoiced;
    const k0 = segOf(x0);
    const km = segOf((x0 + x1) / 2);
    // A word mostly sung in the next phrase starts with that phrase.
    if (km > k0) {
      startsW.push(segs[km][0]);
      segW.push(km);
    } else {
      startsW.push(at(x0));
      segW.push(k0);
    }
    cum += w[k];
  }
  startsW[0] = segs[0][0];
  const lineEnd = segs[segs.length - 1][1];
  const out: SyncWord[] = [];
  let prev = segs[0][0];
  for (let k = 0; k < tokens.length; k++) {
    const s = Math.max(prev, startsW[k]);
    let nextS = k + 1 < tokens.length ? Math.max(s + 0.04, startsW[k + 1]) : lineEnd;
    // The next word starts a later phrase: this one ends with its own phrase, not across the gap.
    if (k + 1 < tokens.length && segW[k + 1] > segW[k]) nextS = Math.max(s + 0.04, Math.min(nextS, segs[segW[k]][1]));
    const e = Math.max(s + 0.04, Math.min(nextS, lineEnd));
    out.push({ text: tokens[k], start: r3(s), end: r3(e) });
    prev = e;
  }
  return out;
}

/**
 * True when line starts are spread (nearly) evenly – the model guessed instead of listening.
 * Real lyrics vary a lot in length, so their line-to-line spacing does too.
 */
export function looksEvenlySpacedLines(starts: number[]): boolean {
  const s = starts.filter(Number.isFinite);
  if (s.length < 6) return false;
  const d: number[] = [];
  for (let i = 1; i < s.length; i++) d.push(s[i] - s[i - 1]);
  const mean = d.reduce((a, x) => a + x, 0) / d.length;
  if (mean <= 0) return false;
  const sd = Math.sqrt(d.reduce((a, x) => a + (x - mean) ** 2, 0) / d.length);
  return sd / mean < 0.08;
}

/** Short toast note so the user can see the audio alignment ran (and that this build has it). */
export function describeAudioAlign(r: AlignReport | undefined | null): string {
  if (!r) return '';
  if (!r.applied) return 'audio align skipped (no clear vocals)';
  return `${r.matched}/${r.lines} lines aligned to the vocals`;
}

/* ------------------------------------------------------------------------------------------ */
/* Display guarantee                                                                           */
/* ------------------------------------------------------------------------------------------ */

/**
 * Final guarantee before lines reach the screen: same lines, same order, finite times,
 * 0 <= start < end <= duration, no overlaps, and each line visible for at least `minSec`
 * where the song has room (otherwise squeezed evenly so none vanishes).
 */
export function guaranteeDisplayable<T extends { start: number; end: number; words?: SyncWord[] }>(
  lines: T[],
  durationSec: number,
  minSec = 0.3
): T[] {
  const N = lines.length;
  if (N === 0) return lines;
  const dur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : Math.max(1, ...lines.map((l) => Number(l.end) || 0));
  const min = Math.min(minSec, dur / N);
  const s = lines.map((l) => Number(l.start));
  const e = lines.map((l) => Number(l.end));
  // Fill non-finite.
  for (let i = 0; i < N; i++) {
    if (!Number.isFinite(s[i])) s[i] = i > 0 ? e[i - 1] : 0;
    if (!Number.isFinite(e[i]) || e[i] <= s[i]) e[i] = s[i] + min;
  }
  // Forward: monotonic, each line at least `min`, no overlap.
  for (let i = 0; i < N; i++) {
    s[i] = Math.max(0, s[i], i > 0 ? e[i - 1] : 0);
    e[i] = Math.max(e[i], s[i] + min);
  }
  // Backward: fit inside the song; lines pushed past the end are squeezed back in.
  let limit = dur;
  for (let i = N - 1; i >= 0; i--) {
    if (e[i] > limit) e[i] = limit;
    if (s[i] > e[i] - min) s[i] = Math.max(0, e[i] - min);
    limit = s[i];
  }
  for (let i = 1; i < N; i++) if (s[i] < e[i - 1]) e[i - 1] = s[i];
  return lines.map((l, i) => {
    const start = r3(s[i]);
    const end = r3(Math.max(start + 0.001, e[i]));
    if (start === l.start && end === l.end) return l;
    const words = Array.isArray(l.words)
      ? l.words.map((w) => {
          const ws = Math.min(end, Math.max(start, Number(w.start)));
          const we = Math.min(end, Math.max(ws, Number(w.end)));
          return { ...w, start: r3(ws), end: r3(we) };
        })
      : l.words;
    return { ...l, start, end, ...(words ? { words } : {}) };
  });
}
