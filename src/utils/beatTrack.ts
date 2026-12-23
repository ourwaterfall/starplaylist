/**
 * Beat tracker (2026-12-23, ourplaylist v2 'Smart' auto invert: invert on the beat while no lyrics
 * play). Pure and synchronous on a mono Float32Array, so it runs the same in a Web Worker, on the
 * main thread and in tests (preview and export use the same cached result: beatStore.ts).
 *
 *  1. Onset strength: log-mel spectral flux. 22 050 Hz mono, 1024-point Hann STFT, hop 220 (~100
 *     frames / s), 40 mel bands 30 Hz - 8 kHz in dB; per frame the sum of the positive band
 *     increases, minus its local mean (a high-pass), normalised to unit standard deviation.
 *  2. Tempo: autocorrelation of the onset strength over 40 - 240 BPM, weighted by a log-normal
 *     prior around 120 BPM (1 octave wide); the peak is refined by parabolic interpolation.
 *  3. Beats: Ellis-style dynamic programming ("Beat tracking by dynamic programming", 2007): each
 *     frame's score is its (Gaussian-smoothed) onset strength plus the best earlier score at a
 *     distance near one beat period, penalised by tightness x log(distance / period)^2; the beat
 *     sequence is backtracked from the best frame of the last period, weak leading / trailing
 *     beats trimmed, and each beat snapped to the onset peak within +-30 ms.
 */

export const BEAT_SR = 22050;
export const BEAT_FFT = 1024;
export const BEAT_HOP = 220;
export const BEAT_MELS = 40;
/** Onset-to-flux-peak lag, s (measured on click tracks at 90 - 150 BPM: the mean error was -14 ms before this). */
export const BEAT_ONSET_LAG = 0.009;
/** Frames per second of the onset envelope. */
export const BEAT_FPS = BEAT_SR / BEAT_HOP;

export interface BeatTrackOptions {
  /** Tempo prior centre, BPM (120). */
  priorBpm?: number;
  /** DP tightness (larger = steadier tempo). */
  tightness?: number;
  /** Lowest / highest tempo considered, BPM. */
  minBpm?: number;
  maxBpm?: number;
}

export interface BeatTrackResult {
  /** Beat times, s (sorted). */
  beats: number[];
  bpm: number;
}

// ---- FFT -----------------------------------------------------------------------------------------

function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

const hz2mel = (f: number) => 2595 * Math.log10(1 + f / 700);
const mel2hz = (m: number) => 700 * (10 ** (m / 2595) - 1);

/** Triangular mel filters over the FFT bins: [band][bin weights] as (start bin, weights). */
function melBank(sr: number, n: number, bands: number, fmin: number, fmax: number): Array<{ lo: number; w: Float64Array }> {
  const mlo = hz2mel(fmin);
  const mhi = hz2mel(Math.min(fmax, sr / 2));
  const pts = Array.from({ length: bands + 2 }, (_, i) => mel2hz(mlo + ((mhi - mlo) * i) / (bands + 1)));
  const bin = (f: number) => (f * n) / sr;
  const out: Array<{ lo: number; w: Float64Array }> = [];
  for (let b = 0; b < bands; b++) {
    const a = bin(pts[b]);
    const c = bin(pts[b + 1]);
    const d = bin(pts[b + 2]);
    const lo = Math.max(0, Math.floor(a));
    const hi = Math.min(n / 2, Math.ceil(d));
    const w = new Float64Array(Math.max(1, hi - lo + 1));
    for (let k = lo; k <= hi; k++) {
      const v = k < c ? (k - a) / Math.max(1e-9, c - a) : (d - k) / Math.max(1e-9, d - c);
      w[k - lo] = Math.max(0, v);
    }
    out.push({ lo, w });
  }
  return out;
}

/** Mono samples at `sr` resampled (linear) to BEAT_SR. */
export function resampleTo(x: Float32Array, sr: number, target = BEAT_SR): Float32Array {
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

/**
 * Onset strength envelope (log-mel spectral flux, high-passed, unit std). Frame i is centred at
 * sample i x HOP + FFT / 2. `onProgress` (0..1) lets a caller yield between chunks.
 */
export function onsetEnvelope(x: Float32Array): Float64Array {
  const n = BEAT_FFT;
  const frames = Math.max(0, Math.floor((x.length - n) / BEAT_HOP) + 1);
  const win = new Float64Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  const bank = melBank(BEAT_SR, n, BEAT_MELS, 30, 8000);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const prev = new Float64Array(BEAT_MELS);
  const flux = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    const o = f * BEAT_HOP;
    for (let i = 0; i < n; i++) {
      re[i] = x[o + i] * win[i];
      im[i] = 0;
    }
    fftInPlace(re, im);
    let sum = 0;
    for (let b = 0; b < BEAT_MELS; b++) {
      const { lo, w } = bank[b];
      let e = 0;
      for (let k = 0; k < w.length; k++) {
        const q = lo + k;
        e += w[k] * (re[q] * re[q] + im[q] * im[q]);
      }
      const db = 10 * Math.log10(1e-10 + e);
      if (f > 0) sum += Math.max(0, db - prev[b]);
      prev[b] = db;
    }
    flux[f] = f > 0 ? sum / BEAT_MELS : 0;
  }
  // high-pass: minus the local mean over ~0.4 s, negatives clipped
  const half = Math.round(0.2 * BEAT_FPS);
  const pre = new Float64Array(frames + 1);
  for (let i = 0; i < frames; i++) pre[i + 1] = pre[i] + flux[i];
  const env = new Float64Array(frames);
  for (let i = 0; i < frames; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(frames, i + half + 1);
    env[i] = Math.max(0, flux[i] - (pre[b] - pre[a]) / (b - a));
  }
  let ss = 0;
  for (let i = 0; i < frames; i++) ss += env[i] * env[i];
  const sd = Math.sqrt(ss / Math.max(1, frames)) || 1;
  for (let i = 0; i < frames; i++) env[i] /= sd;
  return env;
}

/** Tempo period in frames (fractional) from the onset envelope. */
export function estimatePeriod(env: Float64Array, opts: BeatTrackOptions = {}): number {
  const prior = opts.priorBpm ?? 120;
  const minB = opts.minBpm ?? 40;
  const maxB = opts.maxBpm ?? 240;
  const lo = Math.max(2, Math.floor((60 * BEAT_FPS) / maxB));
  const hi = Math.min(env.length - 1, Math.ceil((60 * BEAT_FPS) / minB));
  const L0 = (60 * BEAT_FPS) / prior;
  if (hi <= lo) return L0;
  let mean = 0;
  for (const v of env) mean += v;
  mean /= env.length || 1;
  // autocorrelation up to 4 x the longest period (the metrical support below reads 2 and 4 periods)
  const top = Math.min(env.length - 2, 4 * hi + 4);
  const ac = new Float64Array(top + 2);
  for (let L = 1; L <= top + 1 && L < env.length; L++) {
    let s = 0;
    for (let i = L; i < env.length; i++) s += (env[i] - mean) * (env[i - L] - mean);
    ac[L] = s / (env.length - L);
  }
  // smooth it (timing jitter spreads its peaks over a few frames), then score each lag with its
  // metrical support: a real beat period also repeats at 2 and 4 beats (a bar), while a half-beat
  // (offbeat hats) or a 1.5x period does not line up with them
  const acs = new Float64Array(ac.length);
  for (let L = 1; L < ac.length; L++) {
    let s = 0;
    let wsum = 0;
    for (let k = -3; k <= 3; k++) {
      const q = L + k;
      if (q < 1 || q >= ac.length) continue;
      const w = Math.exp(-0.5 * (k / 1.5) ** 2);
      s += w * ac[q];
      wsum += w;
    }
    acs[L] = s / (wsum || 1);
  }
  const acAt = (L: number): number => {
    const q = Math.round(L);
    return q >= 1 && q < acs.length ? acs[q] : 0;
  };
  const support = (L: number) => acAt(L) + 0.5 * acAt(2 * L) + 0.25 * acAt(4 * L);
  let best = lo;
  let bestV = -Infinity;
  for (let L = lo; L <= hi; L++) {
    if (!(acs[L] >= acs[L - 1] && acs[L] >= acs[L + 1])) continue;
    const v = support(L) * Math.exp(-0.5 * (Math.log2(L / L0) / 1.0) ** 2);
    if (v > bestV) {
      bestV = v;
      best = L;
    }
  }
  // parabolic refinement
  const y0 = ac[best - 1];
  const y1 = ac[best];
  const y2 = ac[best + 1];
  const den = y0 - 2 * y1 + y2;
  const d = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0;
  return best + d;
}

/** Ellis dynamic-programming beat tracker on the onset envelope with period `p` (frames). Beat frames. */
export function dpBeats(env: Float64Array, p: number, tightness = 100): number[] {
  const N = env.length;
  if (N < 4 || !(p > 1)) return [];
  // local score: the onset strength smoothed with a Gaussian of sigma p / 32 (Ellis)
  const sig = Math.max(0.5, p / 32);
  const r = Math.ceil(3 * sig);
  const g = Array.from({ length: 2 * r + 1 }, (_, k) => Math.exp(-0.5 * ((k - r) / sig) ** 2));
  const local = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let s = 0;
    for (let k = -r; k <= r; k++) {
      const j = i + k;
      if (j >= 0 && j < N) s += env[j] * g[k + r];
    }
    local[i] = s;
  }
  const score = new Float64Array(N);
  const back = new Int32Array(N).fill(-1);
  const minD = Math.max(1, Math.round(p / 2));
  const maxD = Math.round(2 * p);
  // penalty per distance, precomputed
  const pen = new Float64Array(maxD + 1);
  for (let d = minD; d <= maxD; d++) pen[d] = -tightness * Math.log(d / p) ** 2;
  for (let i = 0; i < N; i++) {
    let best = -Infinity;
    let arg = -1;
    for (let d = minD; d <= maxD && i - d >= 0; d++) {
      const v = score[i - d] + pen[d];
      if (v > best) {
        best = v;
        arg = i - d;
      }
    }
    score[i] = local[i] + (arg >= 0 && best > 0 ? best : 0);
    back[i] = arg >= 0 && best > 0 ? arg : -1;
  }
  // end on the best frame of the last period
  let end = N - 1;
  let endV = -Infinity;
  for (let i = Math.max(0, N - Math.ceil(p)); i < N; i++) {
    if (score[i] > endV) {
      endV = score[i];
      end = i;
    }
  }
  const out: number[] = [];
  for (let i = end; i >= 0; i = back[i]) {
    out.push(i);
    if (back[i] < 0) break;
  }
  out.reverse();
  // trim weak beats at both ends (librosa-style: below half the RMS of the local score)
  let ss = 0;
  for (const b of out) ss += local[b] * local[b];
  const thr = 0.5 * Math.sqrt(ss / Math.max(1, out.length));
  let a = 0;
  let z = out.length;
  while (a < z && local[out[a]] < thr) a++;
  while (z > a && local[out[z - 1]] < thr) z--;
  return out.slice(a, z);
}

/** Beats (s) and tempo of mono samples `x` at `sr`. */
export function trackBeats(x: Float32Array, sr: number, opts: BeatTrackOptions = {}): BeatTrackResult {
  const y = resampleTo(x, sr);
  const env = onsetEnvelope(y);
  if (env.length < BEAT_FPS * 2) return { beats: [], bpm: 0 };
  const p = estimatePeriod(env, opts);
  const frames = dpBeats(env, p, opts.tightness ?? 100);
  // snap each beat to the strongest onset within +-30 ms (the DP grid is whole frames on a smoothed score)
  const w = Math.max(1, Math.round(0.03 * BEAT_FPS));
  const centre = BEAT_FFT / 2 / BEAT_SR;
  const beats = frames.map((f) => {
    let best = f;
    for (let k = f - w; k <= f + w; k++) if (k >= 0 && k < env.length && env[k] > env[best]) best = k;
    // the flux peaks a little before the onset reaches the frame's centre (calibrated on click tracks)
    return Math.max(0, best / BEAT_FPS + centre + BEAT_ONSET_LAG);
  });
  return { beats, bpm: (60 * BEAT_FPS) / p };
}

/** Beat-hit F-measure with a +-`tol` s window (each reference beat matched at most once). */
export function beatFMeasure(est: number[], ref: number[], tol = 0.05): { f: number; precision: number; recall: number } {
  const used = new Uint8Array(ref.length);
  let hit = 0;
  let j = 0;
  for (const e of est) {
    while (j < ref.length && ref[j] < e - tol) j++;
    for (let k = j; k < ref.length && ref[k] <= e + tol; k++) {
      if (!used[k]) {
        used[k] = 1;
        hit++;
        break;
      }
    }
  }
  const precision = est.length ? hit / est.length : 0;
  const recall = ref.length ? hit / ref.length : 0;
  return { f: precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0, precision, recall };
}
