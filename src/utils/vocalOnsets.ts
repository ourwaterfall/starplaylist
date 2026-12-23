/**
 * Vocal onsets for syllable timing (syllableTiming.ts 'Follow vocals'). Pure and synchronous on a mono
 * Float32Array, so it runs the same in a Web Worker, on the main thread and in tests; the preview and
 * the export read the same cached result (vocalOnsetStore.ts).
 *
 * Onset strength focused on the voice: 22 050 Hz mono, 512-point Hann STFT, hop 110 (~200 frames/s,
 * 5 ms), log-compressed magnitudes log(1 + 100|X|) of the 200-4000 Hz bins only (kick drums and bass
 * below, hats and air above stay out), SuperFlux-style positive flux against the frame 2 hops back
 * with a 3-bin maximum filter (vibrato does not read as an onset), high-passed by its local mean over
 * +-0.1 s and scaled to unit standard deviation. Stored as bytes (1/32 std per step, clipped at ~8 std).
 *
 * `snapBoundariesToOnsets` moves each internal syllable boundary of a word to the strongest onset
 * within +-40 % of its slot when that onset clearly stands out of the word's own onset level;
 * otherwise the boundary keeps its heuristic time.
 */

export const ONSET_SR = 22050;
export const ONSET_FFT = 512;
export const ONSET_HOP = 110;
export const ONSET_FPS = ONSET_SR / ONSET_HOP;
/** Envelope bytes per standard deviation. */
export const ONSET_SCALE = 32;
const LO_HZ = 200;
const HI_HZ = 4000;
/**
 * Time from a sound's onset to its flux peak frame centre, s (calibrated on synthetic tone bursts with
 * a 10 ms attack over noise: see vocalOnsets.test.ts). Subtracted from the frame centre.
 */
export const ONSET_LAG = -0.0045;

export interface VocalOnsets {
  /** Onset strength per frame, ONSET_SCALE per std. */
  env: Uint8Array;
  fps: number;
  /** Time of frame 0 (its centre, lag removed), s. */
  t0: number;
}

/** Mono samples at `sr` resampled (linear) to ONSET_SR. */
export function resampleMono(x: Float32Array, sr: number, target = ONSET_SR): Float32Array {
  if (Math.abs(sr - target) < 1) return x;
  const n = Math.floor((x.length * target) / sr);
  const out = new Float32Array(n);
  const r = sr / target;
  for (let i = 0; i < n; i++) {
    const p = i * r;
    const k = Math.floor(p);
    const f = p - k;
    out[i] = (x[k] ?? 0) * (1 - f) + (x[k + 1] ?? x[k] ?? 0) * f;
  }
  return out;
}

// radix-2 FFT with precomputed twiddles and bit reversal (n = ONSET_FFT)
function makeFft(n: number) {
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
  return (re: Float64Array, im: Float64Array) => {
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
}

/** Vocal-band onset strength of mono samples at `sr`. */
export function vocalOnsetEnvelope(samples: Float32Array, sr: number): VocalOnsets {
  const x = resampleMono(samples, sr);
  const n = ONSET_FFT;
  const frames = Math.max(0, Math.floor((x.length - n) / ONSET_HOP) + 1);
  const kLo = Math.ceil((LO_HZ * n) / ONSET_SR);
  const kHi = Math.min(n / 2, Math.floor((HI_HZ * n) / ONSET_SR));
  const nb = kHi - kLo + 1;
  const win = new Float64Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  const fft = makeFft(n);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  // ring of the last 3 compressed spectra (max-filtered) for the 2-hop difference
  const hist = [new Float64Array(nb), new Float64Array(nb), new Float64Array(nb)];
  const cur = new Float64Array(nb);
  const flux = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    const o = f * ONSET_HOP;
    for (let i = 0; i < n; i++) {
      re[i] = x[o + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < nb; k++) {
      const q = kLo + k;
      cur[k] = Math.log1p(100 * Math.sqrt(re[q] * re[q] + im[q] * im[q]));
    }
    const ref = hist[(f + 1) % 3]; // spectrum of frame f - 2
    if (f >= 2) {
      let sum = 0;
      for (let k = 0; k < nb; k++) {
        const m = Math.max(ref[k], k > 0 ? ref[k - 1] : 0, k + 1 < nb ? ref[k + 1] : 0);
        const d = cur[k] - m;
        if (d > 0) sum += d;
      }
      flux[f] = sum / nb;
    }
    hist[f % 3].set(cur);
  }
  // high-pass: minus the local mean over +-0.1 s, negatives clipped, unit std
  const half = Math.round(0.1 * ONSET_FPS);
  const pre = new Float64Array(frames + 1);
  for (let i = 0; i < frames; i++) pre[i + 1] = pre[i] + flux[i];
  const env = new Float64Array(frames);
  let ss = 0;
  for (let i = 0; i < frames; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(frames, i + half + 1);
    const v = Math.max(0, flux[i] - (pre[b] - pre[a]) / (b - a));
    env[i] = v;
    ss += v * v;
  }
  const sd = Math.sqrt(ss / Math.max(1, frames)) || 1;
  const out = new Uint8Array(frames);
  for (let i = 0; i < frames; i++) out[i] = Math.min(255, Math.round((env[i] / sd) * ONSET_SCALE));
  // flux at frame f compares against f - 2: the change sits between them, at frame f - 1's centre
  const t0 = (n / 2 - ONSET_HOP) / ONSET_SR - ONSET_LAG;
  return { env: out, fps: ONSET_FPS, t0 };
}

/** Boundary snapping thresholds. */
export const SNAP_WINDOW = 0.4;
/** The onset must reach this many std ... */
export const SNAP_MIN_STD = 1.2;
/** ... and this many times the word's own mean onset level (+ a floor). */
export const SNAP_MIN_RATIO = 1.8;
/** Peaks at the window's edge count this much less than at the heuristic slot. */
export const SNAP_PRIOR = 0.35;

/**
 * `b` = [start, b_1 .. b_{n-1}, end] in display time (word times already moved earlier by `leadSec`,
 * the Reveal lead); returns the same array with each internal boundary snapped to the strongest vocal
 * onset within +-40 % of its slot when it is confident, else unchanged. Monotonic.
 */
export interface SnapParams {
  minStd?: number;
  minRatio?: number;
  /** How strongly a peak far from the heuristic slot is discounted (0 = not at all). */
  prior?: number;
}

export function snapBoundariesToOnsets(b: number[], on: VocalOnsets, leadSec = 0, params: SnapParams = {}): number[] {
  const minStd = params.minStd ?? SNAP_MIN_STD;
  const minRatio = params.minRatio ?? SNAP_MIN_RATIO;
  const prior = params.prior ?? SNAP_PRIOR;
  const out = b.slice();
  const n = b.length - 1;
  if (n < 2 || !on || !on.env || on.env.length < 3) return out;
  const env = on.env;
  const fr = (t: number) => (t + leadSec - on.t0) * on.fps;
  const tm = (f: number) => on.t0 + f / on.fps - leadSec;
  const val = (i: number) => (i >= 0 && i < env.length ? env[i] / ONSET_SCALE : 0);
  // the word's own onset level (mean over its span)
  const a0 = Math.max(0, Math.floor(fr(b[0])));
  const a1 = Math.min(env.length - 1, Math.ceil(fr(b[n])));
  if (a1 <= a0) return out;
  let sum = 0;
  for (let i = a0; i <= a1; i++) sum += val(i);
  const mean = sum / (a1 - a0 + 1);
  for (let k = 1; k < n; k++) {
    const lo = Math.max(out[k - 1], b[k] - SNAP_WINDOW * (b[k] - b[k - 1]));
    const hi = b[k] + SNAP_WINDOW * (b[k + 1] - b[k]);
    const halfW = Math.max(1e-6, (hi - lo) / 2);
    const f0 = Math.max(1, Math.ceil(fr(lo)));
    const f1 = Math.min(env.length - 2, Math.floor(fr(hi)));
    let best = -1;
    let bestScore = 0;
    for (let i = f0; i <= f1; i++) {
      const v = val(i);
      if (v <= 0 || v < val(i - 1) || v < val(i + 1)) continue; // local peaks only
      const d = (tm(i) - b[k]) / halfW;
      const score = v * (1 - prior * d * d);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best < 0) continue;
    const v = val(best);
    if (v < minStd || v < minRatio * (mean + 0.15)) continue;
    // sub-frame peak (parabola through the peak and its neighbours)
    const y0 = val(best - 1);
    const y2 = val(best + 1);
    const den = y0 - 2 * v + y2;
    const off = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0;
    const t = tm(best + off);
    if (t > out[k - 1] && t < b[k + 1]) out[k] = t;
  }
  return out;
}

/** Words needed before the word-to-onset calibration is trusted. */
export const OFFSET_MIN_WORDS = 6;
/**
 * Largest spread (median absolute deviation) of word-to-onset offsets that still trusts snapping, s.
 * On the user's reference clips (dense full mixes) a 20 ms spread still snapped syllables 60-90 ms late
 * against the visible steps (the detector finds a voiced syllable at its vowel, later than a word's
 * plosive start), so only very consistent songs (clean or isolated vocals) are snapped.
 */
export const CALIB_MAX_SPREAD = 0.015;

export interface VocalCalibration {
  /** Median (onset - word start), s: audio time = display time + offset. */
  offset: number;
  /** Median absolute deviation of those offsets, s. */
  spread: number;
  /** Words with a clear onset near their start. */
  words: number;
  /** Snapping is trusted: enough words and the onsets line up with the word starts consistently. */
  reliable: boolean;
}

/**
 * How the project's word times sit against the detected vocal onsets, from the words themselves: for
 * each word start, the strongest clear onset within -100..+250 ms; the median offset folds in the
 * Reveal lead baked into the word times, the sync's own bias and the detector's latency on real voices
 * (on the user's reference clips the text leads the detected onsets by 45-90 ms), so snapped syllable
 * boundaries sit against the onsets exactly the way the word starts do. When the detector cannot find
 * the word starts consistently (a dense full mix: spread over 15 ms) the syllables are not snapped
 * either ('Follow vocals' falls back to syllable length). Rounded to 5 ms (stable cache keys).
 */
export function vocalCalibration(starts: number[], on: VocalOnsets | null): VocalCalibration | null {
  if (!on || !on.env || on.env.length < 3) return null;
  const env = on.env;
  const ds: number[] = [];
  for (const s of starts) {
    if (!Number.isFinite(s)) continue;
    const f0 = Math.max(1, Math.ceil((s - 0.1 - on.t0) * on.fps));
    const f1 = Math.min(env.length - 2, Math.floor((s + 0.25 - on.t0) * on.fps));
    let best = -1;
    let bv = 0;
    for (let i = f0; i <= f1; i++) {
      const v = env[i];
      if (v > bv && v >= env[i - 1] && v >= env[i + 1]) {
        bv = v;
        best = i;
      }
    }
    if (best >= 0 && bv / ONSET_SCALE >= 1.5) ds.push(on.t0 + best / on.fps - s);
  }
  if (!ds.length) return null;
  const med = (xs: number[]) => {
    const v = xs.slice().sort((a, b) => a - b);
    const m = v.length >> 1;
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  };
  const offset = med(ds);
  const spread = med(ds.map((d) => Math.abs(d - offset)));
  const r5 = (x: number) => Math.round(x * 200) / 200;
  return {
    offset: r5(Math.max(-0.05, Math.min(0.25, offset))),
    spread: r5(spread),
    words: ds.length,
    reliable: ds.length >= OFFSET_MIN_WORDS && spread <= CALIB_MAX_SPREAD,
  };
}
