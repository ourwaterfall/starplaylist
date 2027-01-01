/**
 * Free on-device audio fingerprinting (2026-12-31): no key, no server, works offline.
 *
 *   - chroma frames (12 pitch classes) for detecting song changes (multiSong.ts) and for comparing a
 *     window against the free 30 s iTunes / Deezer previews (the "preview audio match" engine);
 *   - Dejavu / audfprint-style landmark hashes (spectral peaks paired with later peaks, hashed by
 *     frequency pair + time gap) for a local fingerprint database of songs this device has heard
 *     before (the "on-device fingerprint database" engine), matched by an offset histogram.
 *
 * Pure math on Float32Array PCM (16 kHz mono is what Shazam's sampler already gives us).
 */
import { fft2048 } from './shazamSignature.ts';

const N = 2048;
const HALF = N / 2;

const HANN = (() => {
  const h = new Float32Array(N);
  for (let i = 0; i < N; i++) h[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  return h;
})();

export interface SpectrumFrame {
  /** Linear magnitude of bins 0..1023. */
  mag: Float32Array;
}

/** Short-time spectra of 16 kHz mono PCM (Hann-windowed 2048-point FFT every hop samples). */
export function stftMagnitudes(pcm: ArrayLike<number>, sampleRate: number, hopSec: number): Float32Array[] {
  const hop = Math.max(1, Math.round(sampleRate * hopSec));
  const count = pcm.length >= N ? 1 + Math.floor((pcm.length - N) / hop) : 0;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const out: Float32Array[] = [];
  for (let f = 0; f < count; f++) {
    const base = f * hop;
    for (let i = 0; i < N; i++) {
      re[i] = (pcm[base + i] || 0) * HANN[i];
      im[i] = 0;
    }
    fft2048(re, im);
    const mag = new Float32Array(HALF);
    for (let b = 0; b < HALF; b++) mag[b] = Math.sqrt(re[b] * re[b] + im[b] * im[b]);
    out.push(mag);
  }
  return out;
}

/* ------------------------------------------- Chroma ---------------------------------------- */

export interface ChromaOptions {
  hopSec?: number;
  /** Lowest / highest frequency used (Hz). */
  minHz?: number;
  maxHz?: number;
}

/** 12-bin chroma (energy per pitch class, L2-normalised) per frame — good for "did the song change?" */
export function chromaFrames(pcm: ArrayLike<number>, sampleRate = 16000, opts: ChromaOptions = {}): Float32Array[] {
  const hopSec = opts.hopSec ?? 0.25;
  const minHz = opts.minHz ?? 55;
  const maxHz = opts.maxHz ?? 4000;
  const frames = stftMagnitudes(pcm, sampleRate, hopSec);
  const binHz = sampleRate / N;
  const lo = Math.max(1, Math.floor(minHz / binHz));
  const hi = Math.min(HALF - 1, Math.ceil(maxHz / binHz));
  const pitch = new Int8Array(HALF);
  for (let b = lo; b <= hi; b++) {
    const midi = 69 + 12 * Math.log2((b * binHz) / 440);
    pitch[b] = ((Math.round(midi) % 12) + 12) % 12;
  }
  return frames.map((mag) => {
    const ch = new Float32Array(12);
    for (let b = lo; b <= hi; b++) ch[pitch[b]] += mag[b] * mag[b];
    // compress loud frames so one bass note does not dominate
    let sum = 0;
    for (let i = 0; i < 12; i++) {
      ch[i] = Math.sqrt(ch[i]);
      sum += ch[i] * ch[i];
    }
    const norm = Math.sqrt(sum);
    if (norm > 1e-9) for (let i = 0; i < 12; i++) ch[i] /= norm;
    return ch;
  });
}

function unit(a: ArrayLike<number>): Float32Array {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  const n = Math.sqrt(s);
  const out = new Float32Array(a.length);
  if (n > 1e-9) for (let i = 0; i < a.length; i++) out[i] = a[i] / n;
  return out;
}

function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

export interface ChromaMatch {
  /** Best average similarity 0..1. */
  score: number;
  /** Where in the reference the query starts (seconds), when a shift was searched. */
  offsetSec: number;
  /** How many frames were compared. */
  frames: number;
}

/**
 * Compare a query chroma sequence with a reference (e.g. a song's preview): the query is slid over
 * the reference (and slightly before it) and the best average per-frame cosine similarity wins.
 */
export function chromaSimilarity(query: ArrayLike<number>[], reference: ArrayLike<number>[], hopSec = 0.25, maxShiftSec = 20): ChromaMatch {
  const q = query.map(unit);
  const r = reference.map(unit);
  if (q.length === 0 || r.length === 0) return { score: 0, offsetSec: 0, frames: 0 };
  const len = Math.min(q.length, r.length);
  const maxShift = Math.min(r.length - 1, Math.round(maxShiftSec / hopSec));
  let best = { score: -1, offset: 0, frames: len };
  for (let shift = -maxShift; shift <= maxShift; shift++) {
    // reference index = query index + shift
    let sum = 0;
    let n = 0;
    for (let i = 0; i < len; i++) {
      const j = i + shift;
      if (j < 0 || j >= r.length) continue;
      sum += dot(q[i], r[j]);
      n++;
    }
    if (n < Math.max(8, len * 0.5)) continue;
    const score = sum / n;
    if (score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && Math.abs(shift) < Math.abs(best.offset))) best = { score, offset: shift, frames: n };
  }
  return { score: Math.max(0, Number(best.score.toFixed(4))), offsetSec: Number((best.offset * hopSec).toFixed(2)), frames: best.frames };
}

/* ---------------------------------------- Landmarks ---------------------------------------- */

/** [hash, offsetSeconds] — JSON-friendly. */
export type LandmarkHash = [string, number];

export interface LandmarkOptions {
  hopSec?: number;
  /** Peaks kept per frame. */
  peaksPerFrame?: number;
  /** Targets paired with each anchor. */
  fanOut?: number;
  /** Time window for a target after an anchor (seconds). */
  minGapSec?: number;
  maxGapSec?: number;
  minHz?: number;
  maxHz?: number;
}

interface Peak {
  frame: number;
  bin: number;
  mag: number;
}

function pickPeaks(frames: Float32Array[], sampleRate: number, opts: LandmarkOptions): Peak[] {
  const binHz = sampleRate / N;
  const lo = Math.max(2, Math.floor((opts.minHz ?? 80) / binHz));
  const hi = Math.min(HALF - 2, Math.ceil((opts.maxHz ?? 5000) / binHz));
  // background level over all frames
  let sum = 0;
  let sum2 = 0;
  let n = 0;
  for (const f of frames) for (let b = lo; b <= hi; b++) { sum += f[b]; sum2 += f[b] * f[b]; n++; }
  const mean = n ? sum / n : 0;
  const std = n ? Math.sqrt(Math.max(0, sum2 / n - mean * mean)) : 0;
  const floor = mean + std * 1.1;
  const perFrame = opts.peaksPerFrame ?? 4;
  const out: Peak[] = [];
  for (let f = 1; f < frames.length - 1; f++) {
    const cur = frames[f];
    const prev = frames[f - 1];
    const next = frames[f + 1];
    const cands: Peak[] = [];
    for (let b = lo; b <= hi; b++) {
      const m = cur[b];
      if (m < floor) continue;
      if (m <= cur[b - 1] || m < cur[b + 1]) continue;
      if (m < prev[b] || m < next[b]) continue;
      cands.push({ frame: f, bin: b, mag: m });
    }
    cands.sort((a, b) => b.mag - a.mag);
    let kept = 0;
    let lastBin = -999;
    for (const c of cands) {
      if (Math.abs(c.bin - lastBin) < 2) continue;
      out.push(c);
      lastBin = c.bin;
      if (++kept >= perFrame) break;
    }
  }
  return out;
}

function quantFreq(bin: number, sampleRate: number): number {
  const hz = (bin * sampleRate) / N;
  return Math.round(24 * Math.log2(Math.max(30, hz) / 30));
}

/**
 * Dejavu / audfprint-style landmark hashes: every spectral peak (anchor) is paired with up to
 * `fanOut` peaks that follow it within [minGapSec, maxGapSec]; the pair becomes one hash
 * "freqA:freqB:gap", stored with the anchor's time as its offset.
 */
export function landmarkHashes(pcm: ArrayLike<number>, sampleRate = 16000, opts: LandmarkOptions = {}): LandmarkHash[] {
  const hopSec = opts.hopSec ?? 0.0625;
  const fanOut = opts.fanOut ?? 5;
  const minGap = opts.minGapSec ?? 0.05;
  const maxGap = opts.maxGapSec ?? 1.4;
  const frames = stftMagnitudes(pcm, sampleRate, hopSec);
  if (frames.length < 3) return [];
  const peaks = pickPeaks(frames, sampleRate, opts);
  const minGapF = Math.max(1, Math.round(minGap / hopSec));
  const maxGapF = Math.max(minGapF + 1, Math.round(maxGap / hopSec));
  const out: LandmarkHash[] = [];
  for (let i = 0; i < peaks.length; i++) {
    const a = peaks[i];
    const fa = quantFreq(a.bin, sampleRate);
    let paired = 0;
    for (let j = i + 1; j < peaks.length && paired < fanOut; j++) {
      const b = peaks[j];
      const dt = b.frame - a.frame;
      if (dt < minGapF) continue;
      if (dt > maxGapF) break;
      const fb = quantFreq(b.bin, sampleRate);
      const gap = Math.round(dt * hopSec * 100);
      out.push([`${fa}:${fb}:${gap}`, Number((a.frame * hopSec).toFixed(2))]);
      paired++;
    }
  }
  return out;
}

export interface LandmarkMatch {
  /** Number of aligned hash hits. */
  count: number;
  /** Time offset of the query inside the reference (seconds): referenceTime ≈ queryTime + offsetSec. */
  offsetSec: number;
  /** count / number of query hashes (0..1). */
  score: number;
  queryHashes: number;
}

/** Match query hashes against one reference by voting on the time offset (hash → offsets). */
export function matchLandmarkHashes(query: ReadonlyArray<LandmarkHash>, reference: ReadonlyArray<LandmarkHash>): LandmarkMatch {
  if (query.length === 0 || reference.length === 0) return { count: 0, offsetSec: 0, score: 0, queryHashes: query.length };
  const index = new Map<string, number[]>();
  for (const [h, t] of reference) {
    const list = index.get(h);
    if (list) list.push(t);
    else index.set(h, [t]);
  }
  const hist = new Map<number, number>();
  for (const [h, t] of query) {
    const list = index.get(h);
    if (!list) continue;
    for (const rt of list) {
      const key = Math.round((rt - t) * 10); // 0.1 s buckets
      hist.set(key, (hist.get(key) || 0) + 1);
    }
  }
  let bestKey = 0;
  let best = 0;
  for (const [k, v] of hist) if (v > best) { best = v; bestKey = k; }
  // add neighbouring buckets (±0.1 s) for tolerance
  const count = best + (hist.get(bestKey - 1) || 0) + (hist.get(bestKey + 1) || 0);
  return {
    count,
    offsetSec: Number((bestKey / 10).toFixed(1)),
    score: Number(Math.min(1, count / Math.max(1, query.length)).toFixed(4)),
    queryHashes: query.length,
  };
}

/* ----------------------------------- Local fingerprint DB ---------------------------------- */

export interface LocalFingerprintEntry {
  id: string;
  title: string;
  artist: string;
  createdAt: number;
  durationSec: number;
  hashes: LandmarkHash[];
}

export interface LocalDbMatch {
  entry: LocalFingerprintEntry;
  count: number;
  offsetSec: number;
  score: number;
}

const DB_KEY = 'cadence_local_fingerprints_v1';
const MAX_ENTRIES = 200;

/** Songs this device has fingerprinted before (localStorage; empty when unavailable). */
export function loadLocalFingerprintDb(): LocalFingerprintEntry[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(DB_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((e) => e && typeof e.title === 'string' && Array.isArray(e.hashes));
  } catch {
    return [];
  }
}

export function saveLocalFingerprintDb(entries: LocalFingerprintEntry[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(DB_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
  } catch {
    /* storage full or unavailable: the local engine just has no entries */
  }
}

/** Remember a song's landmarks so this device can recognise it again with no network. */
export function addLocalFingerprint(entry: Omit<LocalFingerprintEntry, 'id' | 'createdAt'> & { id?: string; createdAt?: number }): LocalFingerprintEntry[] {
  const db = loadLocalFingerprintDb().filter((e) => !(e.title.toLowerCase() === entry.title.toLowerCase() && e.artist.toLowerCase() === entry.artist.toLowerCase()));
  const next: LocalFingerprintEntry = {
    id: entry.id || `fp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: entry.createdAt || Date.now(),
    title: entry.title,
    artist: entry.artist,
    durationSec: entry.durationSec,
    hashes: entry.hashes,
  };
  const out = [...db, next].slice(-MAX_ENTRIES);
  saveLocalFingerprintDb(out);
  return out;
}

/**
 * Best local database match for a query's hashes. Needs at least `minCount` aligned hashes and a
 * score above `minScore` so random collisions are not called a match.
 */
export function matchLocalDatabase(query: ReadonlyArray<LandmarkHash>, db: ReadonlyArray<LocalFingerprintEntry>, opts: { minCount?: number; minScore?: number } = {}): LocalDbMatch | null {
  const minCount = opts.minCount ?? 6;
  const minScore = opts.minScore ?? 0.04;
  let best: LocalDbMatch | null = null;
  for (const entry of db) {
    const m = matchLandmarkHashes(query, entry.hashes);
    if (m.count < minCount || m.score < minScore) continue;
    if (!best || m.count > best.count) best = { entry, count: m.count, offsetSec: m.offsetSec, score: m.score };
  }
  return best;
}
