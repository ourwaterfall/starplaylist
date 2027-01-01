/**
 * Precision sync (2026-12-24): the audio-level word alignment behind the Powerful and Ultra Max sync
 * modes. Runs in the browser on the decoded track, after the AI timing (deep sync) and before the
 * reveal lead.
 *
 * Why it exists: Powerful / Ultra Max used to be "the same AI models again" (deep sync, then a second
 * deep-sync round). With only a Gemini key (Groq / WhisperX etc. skipped as "not available") every
 * vote came from Gemini passes that hear the song the same way the import already did, so the vote
 * landed on the same times; the onset snap only touched words fewer than two sources agreed on
 * (none, with three agreeing Gemini passes). Nothing ever listened to the waveform itself, so the
 * timing could not get finer than Gemini's own (~0.1 s) and the modes looked like no-ops.
 *
 * What it does:
 *   1. Onset strength of the voice, several ways: STFTs of the mix at 16 kHz (2 - 4 window sizes),
 *      vocal-band spectral flux (SuperFlux style), band log-energy rise, high-frequency-weighted flux
 *      (consonants) and harmonic-contrast flux (a sung note's partials, not a drum's broadband hit);
 *      high-passed, unit std; each curve's own delay calibrated on a synthetic sung note.
 *   2. Per song, each curve is weighed by how well it agrees with the AI's word starts (onset strength
 *      at the words vs around them). Curves that do not see the words get no say; when none does
 *      (a dense, blended mix) the words keep the AI times - measured: forcing onsets there made the
 *      timing worse (see scripts/sync-eval/precisionEval.ts).
 *   3. Each word: a soft vote (posterior mean) of the weighted onsets near its AI time under a
 *      Gaussian prior, for several prior widths; the widths' median / inlier mean is the new start.
 *   4. Word order (min gap), locked lines untouched, ends follow the starts.
 * Tested and NOT used: hard peak picking with a Viterbi pass and whole-line / section slides - on
 * the reference clips they moved words onto beats (worse than the AI on every scenario).
 *
 * Power: 3 onset curves x 1 prior width, 1 pass. Ultra Max: 10 curves on 3 STFT sizes at finer hops
 * (+3 on the vocal-focus copy when the track is stereo) x 3 prior widths. (A second pass from the
 * first's result was tested and dropped: it compounded the pull, 50 -> 55 ms on the rap clip.) Locked
 * lines never move. Pure (no DOM); async
 * only to yield to the UI between chunks; an AbortSignal stops it (throws an AbortError).
 */

import { mixToMono } from './audioRefine';
import { vocalFocus } from './vocalFocus';
import { REANCHOR_POWER, REANCHOR_ULTRA, reanchorLines } from './onsetReanchor';

export type PrecisionLevel = 'power' | 'ultra';

interface StftSpec {
  n: number;
  hop: number;
}
type FeatureKind = 'superflux' | 'energy' | 'hfc' | 'tonal';
interface FeatureSpec {
  stft: number;
  kind: FeatureKind;
  lo: number;
  hi: number;
  lag: number;
}

export interface PrecisionPlan {
  level: PrecisionLevel;
  title: string;
  stfts: StftSpec[];
  features: FeatureSpec[];
  /** Gaussian prior widths (s) on how far a word may move from its time. */
  sigmas: number[];
  passes: number;
}

/** Analysis rate (Hz): voice up to 8 kHz, a quarter of the work of 44.1 kHz. */
export const PRECISION_SR = 16000;
/** Candidates must agree within this (s) for a word to move. */
export const CONSENSUS_SEC = 0.04;
/** Shortest gap between two word starts after alignment (s). */
export const MIN_GAP_SEC = 0.05;

const F = (stft: number, kind: FeatureKind, lo: number, hi: number, lag = 2): FeatureSpec => ({ stft, kind, lo, hi, lag });

export const PRECISION_PLANS: Record<PrecisionLevel, PrecisionPlan> = {
  power: {
    level: 'power',
    title: 'Powerful',
    stfts: [
      { n: 512, hop: 48 },
      { n: 1024, hop: 80 },
    ],
    features: [F(0, 'superflux', 200, 4000, 2), F(0, 'hfc', 1500, 7000, 2), F(1, 'tonal', 200, 4000, 2)],
    sigmas: [0.06],
    passes: 1,
  },
  ultra: {
    level: 'ultra',
    title: 'Ultra Max',
    stfts: [
      { n: 256, hop: 32 },
      { n: 512, hop: 32 },
      { n: 1024, hop: 64 },
    ],
    features: [
      F(0, 'superflux', 200, 4000, 2),
      F(0, 'hfc', 1000, 6000, 1),
      F(1, 'superflux', 200, 4000, 2),
      F(1, 'superflux', 300, 3000, 1),
      F(1, 'energy', 200, 4000, 2),
      F(1, 'hfc', 1500, 7000, 2),
      F(2, 'superflux', 150, 5000, 2),
      F(2, 'tonal', 200, 4000, 2),
      F(2, 'superflux', 500, 2500, 1),
      F(0, 'tonal', 150, 3000, 2),
    ],
    sigmas: [0.05, 0.08, 0.12],
    passes: 1,
  },
};

/** Scoring knobs (exported for the offline evaluation; the defaults are the shipped values). */
export const PRECISION_TUNING = {
  /** A curve whose informativeness (see curveInformativeness) is below this gets no say. */
  minInformativeness: 1.1,
  /** Trust per unit of summed informativeness above the floor ... */
  kappaPerInfo: 3,
  /** ... capped here. */
  kappaMax: 1.5,
};

/** How many onset-curve x prior-width votes a level casts per word (Power 3, Ultra Max 60, plus the vocal-focus copy). */
export function candidateCount(level: PrecisionLevel): number {
  const p = PRECISION_PLANS[level];
  return p.features.length * p.sigmas.length * p.passes;
}

export interface PrecisionWord {
  text: string;
  start: number;
  end: number;
}
export interface PrecisionLine {
  text: string;
  start: number;
  end: number;
  words: PrecisionWord[];
  locked?: boolean;
}

export interface PrecisionReport {
  level: PrecisionLevel;
  words: number;
  /** Words whose start moved by 10 ms or more. */
  moved: number;
  /** Mean / median |shift| of the moved words (ms). */
  meanShiftMs: number;
  medianShiftMs: number;
  maxShiftMs: number;
  /**
   * How much the audio's onsets were trusted on this song (0 = they do not mark the words: every word
   * keeps its AI time; up to PRECISION_TUNING.kappaMax).
   */
  audioTrust: number;
  /** Share of words where every prior width agreed (0..1). */
  agreement: number;
  /** Lines the wide onset search moved back onto the voice (see onsetReanchor.ts). */
  reanchored: number;
  candidates: number;
  runtimeMs: number;
}

export interface PrecisionInput<T extends PrecisionLine> {
  samples: Float32Array;
  sampleRate: number;
  lines: T[];
  level: PrecisionLevel;
  /** Optional vocals-forward copy (vocalFocus.ts, any rate): Ultra Max adds its features as extra candidates. */
  focus?: { samples: Float32Array; sampleRate: number } | null;
  signal?: AbortSignal;
  onProgress?: (label: string, progress: number) => void;
}

export interface PrecisionResult<T extends PrecisionLine> {
  lines: T[];
  report: PrecisionReport;
}

// ------------------------------------------------------------------------------------------------
// helpers
// ------------------------------------------------------------------------------------------------

const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
const sleep0 = () => new Promise<void>((r) => setTimeout(r, 0));

function abortError(): Error {
  const e = new Error('Sync cancelled');
  e.name = 'AbortError';
  return e;
}

/** Yields to the UI when the current slice ran past ~12 ms, and throws when cancelled. */
class Slicer {
  private t = now();
  constructor(private signal?: AbortSignal) {}
  async tick(): Promise<void> {
    if (this.signal?.aborted) throw abortError();
    if (now() - this.t > 12) {
      await sleep0();
      if (this.signal?.aborted) throw abortError();
      this.t = now();
    }
  }
}

/** Linear resample to `target` Hz. */
export function resampleTo(x: Float32Array, sr: number, target = PRECISION_SR): Float32Array {
  if (Math.abs(sr - target) < 1) return x;
  const n = Math.floor((x.length * target) / sr);
  const out = new Float32Array(n);
  const r = sr / target;
  // a crude anti-alias (box over the ratio) when going down
  const box = r > 1.5 ? Math.round(r) : 1;
  for (let i = 0; i < n; i++) {
    const p = i * r;
    const k = Math.floor(p);
    if (box > 1) {
      let s = 0;
      let c = 0;
      for (let j = 0; j < box; j++) {
        const v = x[k + j];
        if (v !== undefined) {
          s += v;
          c++;
        }
      }
      out[i] = c ? s / c : 0;
    } else {
      const f = p - k;
      out[i] = (x[k] ?? 0) * (1 - f) + (x[k + 1] ?? x[k] ?? 0) * f;
    }
  }
  return out;
}

const fftCache = new Map<number, (re: Float64Array, im: Float64Array) => void>();
function fftOf(n: number) {
  const hit = fftCache.get(n);
  if (hit) return hit;
  const rev = new Uint32Array(n);
  const bits = Math.log2(n) | 0;
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((-2 * Math.PI * i) / n);
    sin[i] = Math.sin((-2 * Math.PI * i) / n);
  }
  const fn = (re: Float64Array, im: Float64Array) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (i < j) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * step];
          const wi = sin[k * step];
          const a = i + k;
          const b = a + half;
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  };
  fftCache.set(n, fn);
  return fn;
}

/** One onset-strength curve: z-scored values per frame and the time of frame 0 / frame step (s). */
export interface OnsetCurve {
  z: Float32Array;
  t0: number;
  dt: number;
}

/**
 * Every feature of one STFT size, in one pass over the audio (no spectrogram is kept: a 4-minute song
 * at 16 kHz needs a few MB, not tens). Returns raw (not yet normalised) curves.
 */
async function stftFeatures(x: Float32Array, spec: StftSpec, feats: FeatureSpec[], slicer: Slicer | null, onFrac?: (f: number) => void): Promise<Float32Array[]> {
  const { n, hop } = spec;
  const frames = Math.max(0, Math.floor((x.length - n) / hop) + 1);
  const fft = fftOf(n);
  const win = new Float64Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const kMax = n / 2;
  const binOf = (hz: number) => Math.max(1, Math.min(kMax, Math.round((hz * n) / PRECISION_SR)));
  const maxLag = feats.reduce((m, f) => Math.max(m, f.lag), 1);
  const ring = Array.from({ length: maxLag + 1 }, () => new Float64Array(kMax + 1));
  const eRing = feats.map(() => new Float64Array(maxLag + 1));
  const out = feats.map(() => new Float32Array(frames));
  const ranges = feats.map((f) => [binOf(f.lo), binOf(f.hi)] as const);
  const tRing = feats.map((f, q) => (f.kind === 'tonal' ? Array.from({ length: maxLag + 1 }, () => new Float64Array(ranges[q][1] - ranges[q][0] + 1)) : []));
  for (let f = 0; f < frames; f++) {
    if (slicer && (f & 255) === 0) {
      await slicer.tick();
      onFrac?.(f / Math.max(1, frames));
    }
    const o = f * hop;
    for (let i = 0; i < n; i++) {
      re[i] = x[o + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    const cur = ring[f % (maxLag + 1)];
    for (let k = 0; k <= kMax; k++) cur[k] = Math.log1p(100 * Math.sqrt(re[k] * re[k] + im[k] * im[k]));
    for (let q = 0; q < feats.length; q++) {
      const ft = feats[q];
      const [a, b] = ranges[q];
      const nb = b - a + 1;
      if (ft.kind === 'energy') {
        let e = 0;
        for (let k = a; k <= b; k++) e += re[k] * re[k] + im[k] * im[k];
        const le = Math.log(1e-9 + e / nb);
        const er = eRing[q];
        er[f % (maxLag + 1)] = le;
        if (f >= ft.lag) out[q][f] = Math.max(0, le - er[(f - ft.lag) % (maxLag + 1)]);
        continue;
      }
      if (ft.kind === 'tonal') {
        // harmonic contrast: each bin above its +-6-bin mean (a sung note's partials stand out, a
        // drum hit's broadband rise does not); flux of the contrast
        const tc = tRing[q];
        const curC = tc[f % (maxLag + 1)];
        let acc = 0;
        const W = 6;
        for (let k = Math.max(0, a - W); k <= Math.min(kMax, a + W); k++) acc += cur[k];
        for (let k = a; k <= b; k++) {
          const lo = Math.max(0, k - W);
          const hi = Math.min(kMax, k + W);
          // running window sum over [lo, hi]
          if (k > a) {
            if (k + W <= kMax) acc += cur[k + W];
            if (k - W - 1 >= 0) acc -= cur[k - W - 1];
          }
          curC[k - a] = Math.max(0, cur[k] - acc / (hi - lo + 1));
        }
        if (f >= ft.lag) {
          const refC = tc[(f - ft.lag) % (maxLag + 1)];
          let sum = 0;
          for (let k = 0; k < nb; k++) {
            const m = Math.max(refC[k], refC[k - 1] ?? 0, refC[k + 1] ?? 0);
            const d = curC[k] - m;
            if (d > 0) sum += d;
          }
          out[q][f] = sum / nb;
        }
        continue;
      }
      if (f < ft.lag) continue;
      const ref = ring[(f - ft.lag) % (maxLag + 1)];
      let sum = 0;
      for (let k = a; k <= b; k++) {
        const m = ft.kind === 'superflux' ? Math.max(ref[k], ref[k - 1] ?? 0, ref[k + 1] ?? 0) : ref[k];
        const d = cur[k] - m;
        if (d > 0) sum += ft.kind === 'hfc' ? d * (k / b) : d;
      }
      out[q][f] = sum / nb;
    }
  }
  return out;
}

/** High-pass (minus the local mean over +-0.1 s), negatives clipped, unit std. */
function normaliseCurve(raw: Float32Array, dt: number): Float32Array {
  const frames = raw.length;
  const half = Math.max(1, Math.round(0.1 / dt));
  const pre = new Float64Array(frames + 1);
  for (let i = 0; i < frames; i++) pre[i + 1] = pre[i] + raw[i];
  const env = new Float32Array(frames);
  let ss = 0;
  for (let i = 0; i < frames; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(frames, i + half + 1);
    const v = Math.max(0, raw[i] - (pre[b] - pre[a]) / (b - a));
    env[i] = v;
    ss += v * v;
  }
  const sd = Math.sqrt(ss / Math.max(1, frames)) || 1;
  for (let i = 0; i < frames; i++) env[i] = Math.min(8, env[i] / sd);
  return env;
}

/**
 * Each feature's delay from a sung note's start to its curve's peak (s), measured on a synthetic
 * note (harmonics of 220 Hz, 10 ms attack, at 0.6 s over soft noise). Cached per feature.
 */
const biasCache = new Map<string, number>();
async function featureBias(spec: StftSpec, ft: FeatureSpec): Promise<number> {
  const key = `${spec.n}/${spec.hop}/${ft.kind}/${ft.lo}/${ft.hi}/${ft.lag}`;
  const hit = biasCache.get(key);
  if (hit !== undefined) return hit;
  const sr = PRECISION_SR;
  const len = Math.round(1.4 * sr);
  const x = new Float32Array(len);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  const T = 0.6;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let v = 0.003 * rnd();
    if (t >= T) {
      const env = Math.min(1, (t - T) / 0.01);
      for (let h = 1; h <= 12; h++) v += (env * 0.25 * Math.sin(2 * Math.PI * 220 * h * t)) / h;
    }
    x[i] = v;
  }
  const [raw] = await stftFeatures(x, spec, [ft], null);
  const t0 = timeOfFrame0(spec, ft);
  const dt = spec.hop / sr;
  let best = 0;
  for (let i = 1; i < raw.length; i++) if (raw[i] > raw[best]) best = i;
  // parabolic peak
  const y0 = raw[best - 1] ?? raw[best];
  const y1 = raw[best];
  const y2 = raw[best + 1] ?? raw[best];
  const den = y0 - 2 * y1 + y2;
  const off = den < 0 ? (0.5 * (y0 - y2)) / den : 0;
  const bias = t0 + (best + off) * dt - T;
  const b = Number.isFinite(bias) ? bias : 0;
  biasCache.set(key, b);
  return b;
}

/** Frame f's centre, with a lag-d difference placed between frames f - d and f. */
function timeOfFrame0(spec: StftSpec, ft: FeatureSpec): number {
  return (spec.n / 2 - (ft.lag * spec.hop) / 2) / PRECISION_SR;
}

/** All onset curves of a plan (delay-corrected). */
export async function onsetCurves(samples: Float32Array, sampleRate: number, plan: PrecisionPlan, signal?: AbortSignal, onFrac?: (f: number) => void): Promise<OnsetCurve[]> {
  const slicer = new Slicer(signal);
  const x = resampleTo(samples, sampleRate, PRECISION_SR);
  await slicer.tick();
  const out: OnsetCurve[] = [];
  for (let s = 0; s < plan.stfts.length; s++) {
    const spec = plan.stfts[s];
    const feats = plan.features.filter((f) => f.stft === s);
    if (!feats.length) continue;
    const raws = await stftFeatures(x, spec, feats, slicer, (f) => onFrac?.((s + f) / plan.stfts.length));
    const dt = spec.hop / PRECISION_SR;
    for (let q = 0; q < feats.length; q++) {
      const bias = await featureBias(spec, feats[q]);
      out.push({ z: normaliseCurve(raws[q], dt), t0: timeOfFrame0(spec, feats[q]) - bias, dt });
    }
  }
  onFrac?.(1);
  return out;
}

/** Peaks of a curve in [a, b] (s): local maxima over +-20 ms with z >= minZ, refined by a parabola. */
export function peaksIn(c: OnsetCurve, a: number, b: number, minZ = 1): Array<{ t: number; z: number }> {
  const i0 = Math.max(1, Math.floor((a - c.t0) / c.dt));
  const i1 = Math.min(c.z.length - 2, Math.ceil((b - c.t0) / c.dt));
  const nms = Math.max(1, Math.round(0.02 / c.dt));
  const out: Array<{ t: number; z: number }> = [];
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
    out.push({ t: c.t0 + (i + off) * c.dt, z: v });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// alignment
// ------------------------------------------------------------------------------------------------

interface FlatWord {
  line: number;
  k: number;
  start: number;
  locked: boolean;
}

/** Linear-interpolated curve value at t (s). */
function valueAt(c: OnsetCurve, t: number): number {
  const p = (t - c.t0) / c.dt;
  const i = Math.floor(p);
  if (i < 0 || i + 1 >= c.z.length) return 0;
  const f = p - i;
  return c.z[i] * (1 - f) + c.z[i + 1] * f;
}

/** Strongest curve value within +-r (s) of t (5 ms steps), capped at 4. */
function strengthNear(c: OnsetCurve, t: number, r = 0.025): number {
  let m = 0;
  for (let e = -r; e <= r + 1e-9; e += 0.005) {
    const v = valueAt(c, t + e);
    if (v > m) m = v;
  }
  return Math.min(4, m);
}

/**
 * How well one onset curve agrees with the current word starts on THIS song: the onset strength at
 * the words (+-60 ms, the AI's own error) over the strength around them (+-0.35 s). About 1 when the
 * curve does not see the words (a dense mix, strings, a pad): then it gets no say. Measured on the
 * reference clips: 2.5 - 2.8 on a rap verse (onsets do mark the words), 0.8 - 1.2 on sung pop clips
 * (they do not).
 */
export function curveInformativeness(c: OnsetCurve, starts: number[]): number {
  let a = 0;
  let b = 0;
  for (const p of starts) {
    a += strengthNear(c, p, 0.06);
    let s = 0;
    let n = 0;
    for (let t = p - 0.35; t <= p + 0.35 + 1e-9; t += 0.03) {
      s += strengthNear(c, t, 0.06);
      n++;
    }
    b += s / n;
  }
  return b > 1e-6 ? a / b : 0;
}

/**
 * Each curve's weight (sums to 1 over the curves that see the words) and the overall trust (kappa,
 * 0 = the audio cannot tell, keep the AI times).
 */
export function curveWeights(curves: OnsetCurve[], starts: number[]): { weights: number[]; kappa: number; informativeness: number[] } {
  const inf = curves.map((c) => curveInformativeness(c, starts));
  const raw = inf.map((v) => Math.max(0, v - PRECISION_TUNING.minInformativeness));
  const tot = raw.reduce((a, b) => a + b, 0);
  return { weights: tot ? raw.map((w) => w / tot) : raw, kappa: Math.min(PRECISION_TUNING.kappaMax, tot * PRECISION_TUNING.kappaPerInfo), informativeness: inf };
}

/**
 * One word's start from the audio: the posterior mean over t of
 *   exp(-(t - prior)^2 / 2 sigma^2 + kappa * sum_k w_k * onset_k(t))
 * (a soft vote: a strong onset near the AI time pulls the word onto it, a field of equal onsets - a
 * beat - leaves it where it was). 5 ms grid over +-3 sigma.
 */
export function softOnsetTime(curves: OnsetCurve[], weights: number[], prior: number, sigma: number, kappa: number): number {
  if (kappa <= 0) return prior;
  let sw = 0;
  let st = 0;
  let lmax = -Infinity;
  const ts: number[] = [];
  const ls: number[] = [];
  for (let t = prior - 3 * sigma; t <= prior + 3 * sigma + 1e-9; t += 0.005) {
    let l = 0;
    for (let k = 0; k < curves.length; k++) if (weights[k]) l += weights[k] * strengthNear(curves[k], t, 0.01);
    const v = -((t - prior) * (t - prior)) / (2 * sigma * sigma) + kappa * l;
    ts.push(t);
    ls.push(v);
    if (v > lmax) lmax = v;
  }
  for (let i = 0; i < ts.length; i++) {
    const w = Math.exp(ls[i] - lmax);
    sw += w;
    st += w * ts[i];
  }
  return sw > 0 ? st / sw : prior;
}

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function flatten(lines: PrecisionLine[]): FlatWord[] {
  const out: FlatWord[] = [];
  lines.forEach((l, li) => (l.words || []).forEach((w, k) => Number.isFinite(w.start) && out.push({ line: li, k, start: w.start, locked: Boolean(l.locked) })));
  return out;
}

/** Word order kept: every start at least MIN_GAP_SEC after the previous (locked words fixed). */
export function keepOrder(words: FlatWord[], starts: number[], prior: number[]): number[] {
  const out = starts.slice();
  for (let i = 1; i < out.length; i++) {
    if (words[i].locked) continue;
    if (out[i] < out[i - 1] + MIN_GAP_SEC) out[i] = Math.max(out[i - 1] + MIN_GAP_SEC, Math.min(prior[i], out[i - 1] + MIN_GAP_SEC));
  }
  // a word pushed into a locked word after it: pull back (never past the previous one)
  for (let i = out.length - 2; i >= 0; i--) {
    if (words[i].locked) continue;
    if (out[i] > out[i + 1] - MIN_GAP_SEC) out[i] = Math.max(i > 0 ? out[i - 1] + 0.001 : 0, out[i + 1] - MIN_GAP_SEC);
  }
  return out;
}

/**
 * One pass: the curve weights for this song, then every word's soft time for every prior width;
 * the widths vote (median, inliers within CONSENSUS_SEC, mean) and the vote is what the word takes.
 */
async function precisionPass(curves: OnsetCurve[], words: FlatWord[], prior: number[], sigmas: number[], slicer: Slicer, onFrac: (f: number) => void): Promise<{ starts: number[]; kappa: number; agreed: boolean[] }> {
  const free = words.map((w, i) => (w.locked ? -1 : i)).filter((i) => i >= 0);
  const { weights, kappa } = curveWeights(curves, free.map((i) => prior[i]));
  const starts = prior.slice();
  const agreed = words.map(() => false);
  if (kappa <= 0) {
    onFrac(1);
    return { starts, kappa, agreed };
  }
  for (let n = 0; n < free.length; n++) {
    const i = free[n];
    const votes = sigmas.map((sg) => softOnsetTime(curves, weights, prior[i], sg, kappa));
    const m = median(votes);
    const inl = votes.filter((v) => Math.abs(v - m) <= CONSENSUS_SEC);
    starts[i] = inl.reduce((a, b) => a + b, 0) / inl.length;
    agreed[i] = inl.length === votes.length;
    if ((n & 15) === 15) {
      onFrac(n / free.length);
      await slicer.tick();
    }
  }
  onFrac(1);
  return { starts: keepOrder(words, starts, prior), kappa, agreed };
}

/** Rebuild the lines with the new word starts (ends follow, nothing added or removed). */
export function applyStarts<T extends PrecisionLine>(lines: T[], words: FlatWord[], starts: number[]): T[] {
  const byLine = new Map<number, Map<number, number>>();
  words.forEach((w, i) => {
    if (!byLine.has(w.line)) byLine.set(w.line, new Map());
    byLine.get(w.line)!.set(w.k, starts[i]);
  });
  return lines.map((l, li) => {
    const m = byLine.get(li);
    if (!m || l.locked) return l;
    const ws = l.words.map((w, k) => {
      const s = m.get(k);
      if (s === undefined) return { ...w };
      const dur = Math.max(0.06, (Number.isFinite(w.end) ? w.end : w.start + 0.25) - w.start);
      return { ...w, start: s, end: s + dur };
    });
    // ends never run past the next word's start; at least 60 ms
    for (let k = 0; k < ws.length; k++) {
      const next = ws[k + 1];
      if (next && ws[k].end > next.start) ws[k].end = Math.max(ws[k].start + 0.04, next.start);
      if (ws[k].end < ws[k].start + 0.04) ws[k].end = ws[k].start + 0.04;
    }
    const first = ws[0];
    const last = ws[ws.length - 1];
    const startDelta = first ? first.start - (l.words[0]?.start ?? first.start) : 0;
    const endDelta = last ? last.end - (l.words[l.words.length - 1]?.end ?? last.end) : 0;
    return {
      ...l,
      words: ws,
      start: first ? Math.min(first.start, l.start + startDelta) : l.start,
      end: last ? Math.max(last.end, l.end + endDelta) : l.end,
    };
  });
}

/**
 * The Powerful / Ultra Max audio alignment. Every word of every unlocked line is re-timed against
 * the audio; the result keeps every word and line (only times change).
 */
export async function runPrecisionSync<T extends PrecisionLine>(input: PrecisionInput<T>): Promise<PrecisionResult<T>> {
  const t0 = now();
  const plan = PRECISION_PLANS[input.level];
  const slicer = new Slicer(input.signal);
  const say = (label: string, p: number) => input.onProgress?.(label, Math.max(0, Math.min(1, p)));
  const origWords = flatten(input.lines);
  const origStarts = origWords.map((w) => w.start);
  const report = (lines: T[], starts: number[], agreed: boolean[], trust: number, reanchored = 0): PrecisionResult<T> => {
    const shifts = starts.map((t, i) => (i < origStarts.length ? Math.abs(t - origStarts[i]) : 0)).filter((d) => d >= 0.01);
    return {
      lines,
      report: {
        level: input.level,
        words: starts.length,
        moved: shifts.length,
        meanShiftMs: shifts.length ? Math.round((shifts.reduce((a, b) => a + b, 0) / shifts.length) * 1000) : 0,
        medianShiftMs: Math.round(median(shifts) * 1000),
        maxShiftMs: Math.round(Math.max(0, ...shifts) * 1000),
        audioTrust: Math.round(trust * 100) / 100,
        agreement: starts.length ? agreed.filter(Boolean).length / starts.length : 0,
        reanchored,
        candidates: candidateCount(input.level),
        runtimeMs: Math.round(now() - t0),
      },
    };
  };
  if (!origWords.length || !input.samples.length) return report(input.lines, origStarts, [], 0);
  say(`${plan.title}: listening to the voice…`, 0.02);
  const curves = await onsetCurves(input.samples, input.sampleRate, plan, input.signal, (f) => say(`${plan.title}: listening to the voice…`, 0.02 + f * 0.43));
  if (input.level === 'ultra' && input.focus?.samples?.length) {
    // the vocals-forward copy adds its own candidates (three of its strongest features)
    const fp: PrecisionPlan = { ...plan, stfts: [plan.stfts[1]], features: [F(0, 'superflux', 200, 4000, 2), F(0, 'superflux', 300, 3000, 1), F(0, 'energy', 200, 4000, 2)] };
    curves.push(...(await onsetCurves(input.focus.samples, input.focus.sampleRate, fp, input.signal)));
  }
  // wide search first (onsetReanchor.ts): a line the AI put seconds away, or whose words were
  // spaced evenly by guesswork, is moved onto the voice's syllable onsets before the fine pass
  let work: T[] = input.lines;
  let reanchored = 0;
  if (curves.length) {
    const dur = Math.max(input.samples.length / input.sampleRate, ...work.map((l) => (Number.isFinite(l.end) ? l.end : 0)));
    const re = await reanchorLines(work, curves, { ...(input.level === 'ultra' ? REANCHOR_ULTRA : REANCHOR_POWER), durationSec: dur, signal: input.signal });
    if (re.report.reanchored) {
      work = re.lines;
      reanchored = re.report.reanchored;
      say(`${plan.title}: moved ${reanchored} ${reanchored === 1 ? 'line' : 'lines'} back onto the voice…`, 0.47);
    }
  }
  const words = flatten(work);
  let prior = words.map((w) => w.start);
  let agreed: boolean[] = words.map(() => false);
  let trust = 0;
  for (let p = 0; p < plan.passes; p++) {
    // a later pass starts from the earlier result with narrower priors (a finer, second look)
    const sigmas = p === 0 ? plan.sigmas : plan.sigmas.map((sg) => sg * 0.7);
    const span = 0.51 / plan.passes;
    const label = plan.passes > 1 ? `${plan.title}: aligning every word (pass ${p + 1} of ${plan.passes})…` : `${plan.title}: aligning every word…`;
    const r = await precisionPass(curves, words, prior, sigmas, slicer, (f) => say(label, 0.47 + span * (p + f)));
    prior = r.starts;
    trust = Math.max(trust, r.kappa);
    agreed = agreed.map((a, i) => a || r.agreed[i]);
  }
  say(`${plan.title}: done`, 1);
  return report(applyStarts(work, words, prior), prior, agreed, trust, reanchored);
}

/** "moved 143 of 160 words, avg 82 ms" (or why nothing moved). */
export function describePrecision(r: PrecisionReport): string {
  if (!r.words) return 'no words to align';
  if (!r.moved) {
    if (r.reanchored) return `re-anchored ${r.reanchored} ${r.reanchored === 1 ? 'line' : 'lines'} onto the voice`;
    return r.audioTrust > 0
      ? `checked all ${r.words} words against the vocals: every word already sits on its onset`
      : `checked all ${r.words} words against the vocals: the voice is too blended into this mix to beat the AI timing, so the AI times were kept`;
  }
  const re = r.reanchored ? `, ${r.reanchored} ${r.reanchored === 1 ? 'line' : 'lines'} re-anchored onto the voice` : '';
  return `moved ${r.moved} of ${r.words} words, avg ${r.meanShiftMs} ms${re}`;
}

// ------------------------------------------------------------------------------------------------
// app helpers
// ------------------------------------------------------------------------------------------------

type BufferLike = { numberOfChannels: number; sampleRate: number; getChannelData(c: number): Float32Array; length?: number };

/** The precision stage on a decoded track (AudioBuffer): mono mix, plus the vocal-focus copy for Ultra Max. */
export async function runPrecisionOnBuffer<T extends PrecisionLine>(
  buffer: BufferLike | null | undefined,
  lines: T[],
  level: PrecisionLevel,
  opts: { signal?: AbortSignal; onProgress?: (label: string, progress: number) => void } = {}
): Promise<PrecisionResult<T> | null> {
  if (!buffer || !buffer.numberOfChannels || !lines.length) return null;
  const samples = mixToMono(buffer);
  let focus: PrecisionInput<T>['focus'] = null;
  if (level === 'ultra' && buffer.numberOfChannels >= 2) {
    try {
      const r = vocalFocus([buffer.getChannelData(0), buffer.getChannelData(1)], buffer.sampleRate);
      // a near-mono track has no centre to pull out: its focus copy would only repeat the mix
      if (r.samples.length && r.centreShare < 0.97) focus = { samples: r.samples, sampleRate: r.sampleRate };
    } catch {
      focus = null;
    }
  }
  return runPrecisionSync({ samples, sampleRate: buffer.sampleRate, lines, level, focus, signal: opts.signal, onProgress: opts.onProgress });
}

export interface TimingChange {
  words: number;
  /** Words whose start moved by 10 ms or more. */
  moved: number;
  meanShiftMs: number;
  maxShiftMs: number;
  /** The word list itself changed (lyric check / restored words): compared by position where it matches. */
  wordsChanged: boolean;
}

/** Before / after of a whole Improve sync (AI vote + audio), word by word in order. */
export function timingChange(before: ReadonlyArray<{ words?: ReadonlyArray<{ text: string; start: number }> }>, after: ReadonlyArray<{ words?: ReadonlyArray<{ text: string; start: number }> }>): TimingChange {
  const flat = (ls: typeof before) => ls.flatMap((l) => (l.words || []).filter((w) => Number.isFinite(w.start)));
  const a = flat(before);
  const b = flat(after);
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f']/g, '');
  const n = Math.min(a.length, b.length);
  const shifts: number[] = [];
  for (let i = 0; i < n; i++) {
    if (a.length !== b.length && norm(a[i].text) !== norm(b[i].text)) continue;
    const d = Math.abs(b[i].start - a[i].start);
    if (d >= 0.01) shifts.push(d);
  }
  return {
    words: b.length,
    moved: shifts.length,
    meanShiftMs: shifts.length ? Math.round((shifts.reduce((x, y) => x + y, 0) / shifts.length) * 1000) : 0,
    maxShiftMs: Math.round(Math.max(0, ...shifts) * 1000),
    wordsChanged: a.length !== b.length || a.some((w, i) => norm(w.text) !== norm(b[i]?.text || '')),
  };
}

/** "moved 143 of 160 words, avg 82 ms" for the whole change. */
export function describeTimingChange(c: TimingChange): string {
  if (!c.words) return 'no words';
  if (!c.moved) return `all ${c.words} words checked, none needed to move`;
  return `moved ${c.moved} of ${c.words} words, avg ${c.meanShiftMs} ms${c.maxShiftMs > c.meanShiftMs * 2 ? ` (max ${c.maxShiftMs} ms)` : ''}`;
}
