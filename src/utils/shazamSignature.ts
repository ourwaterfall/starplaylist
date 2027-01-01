/**
 * Shazam audio fingerprint ("signature") in pure TypeScript: no Python, no native code, runs in
 * the browser and on the Node server alike.
 *
 * A port of the algorithm ShazamIO uses (shazamio-core, Rust) which itself comes from SongRec
 * (https://github.com/marin-m/SongRec, GPL-3.0 algorithm description): 16 kHz mono 16-bit PCM →
 * 2048-point Hann-windowed FFT every 128 samples → peak spreading over frequency and time → peak
 * picking in 4 frequency bands (250-520, 520-1450, 1450-3500, 3500-5500 Hz) → a binary message
 * (magic 0xcafe2580, CRC32, TLV per band) → `data:audio/vnd.shazam.sig;base64,…`.
 *
 * The output was checked against shazamio-core on the same audio (see shazamSignature.test.ts)
 * and against Shazam's live API (it recognises a public CC-BY track).
 */

export const SHAZAM_SAMPLE_RATE = 16000;
export const SIG_DATA_URI_PREFIX = 'data:audio/vnd.shazam.sig;base64,';

/** The bands Shazam stores peaks in (ids as written in the signature, +0x60030040). */
export const FrequencyBand = {
  _250_520: 0,
  _520_1450: 1,
  _1450_3500: 2,
  _3500_5500: 3,
} as const;
export type FrequencyBand = (typeof FrequencyBand)[keyof typeof FrequencyBand];

const SAMPLE_RATE_IDS: Record<number, number> = { 8000: 1, 11025: 2, 16000: 3, 32000: 4, 44100: 5, 48000: 6 };

export interface FrequencyPeak {
  fftPassNumber: number;
  peakMagnitude: number;
  correctedPeakFrequencyBin: number;
}

export interface DecodedSignature {
  sampleRateHz: number;
  numberSamples: number;
  /** Peaks per band, in time order. */
  bands: Map<FrequencyBand, FrequencyPeak[]>;
}

/* ------------------------------------------- FFT ------------------------------------------- */

const N = 2048;
const HALF = N / 2;

/** np.hanning(2050)[1:-1] — the window SongRec / shazamio-core use. */
const HANN = (() => {
  const w = new Float64Array(N);
  for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 1)) / (N + 1));
  return w;
})();

const BITREV = (() => {
  const r = new Uint16Array(N);
  const bits = Math.log2(N);
  for (let i = 0; i < N; i++) {
    let x = i;
    let y = 0;
    for (let b = 0; b < bits; b++) {
      y = (y << 1) | (x & 1);
      x >>= 1;
    }
    r[i] = y;
  }
  return r;
})();

const COS = new Float64Array(HALF);
const SIN = new Float64Array(HALF);
for (let i = 0; i < HALF; i++) {
  COS[i] = Math.cos((2 * Math.PI * i) / N);
  SIN[i] = -Math.sin((2 * Math.PI * i) / N);
}

/** In-place iterative radix-2 complex FFT of length 2048. */
export function fft2048(re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < N; i++) {
    const j = BITREV[i];
    if (j > i) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1;
    const step = N / size;
    for (let start = 0; start < N; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = COS[k * step];
        const wi = SIN[k * step];
        const a = start + k;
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
}

/* --------------------------------------- Generator ----------------------------------------- */

const pyMod = (a: number, b: number) => ((a % b) + b) % b;

/**
 * Fingerprint 16 kHz mono PCM (Int16 values, or floats in −1..1 which are scaled to Int16).
 * Returns the decoded signature; use `encodeSignatureUri` for what Shazam's API takes.
 */
export function generateSignature(pcm16k: ArrayLike<number>, opts: { isFloat?: boolean } = {}): DecodedSignature {
  const isFloat = opts.isFloat ?? pcm16k instanceof Float32Array;
  const samples = new Int16Array(pcm16k.length);
  for (let i = 0; i < pcm16k.length; i++) {
    const v = isFloat ? Math.round(Math.max(-1, Math.min(1, pcm16k[i])) * 32767) : Math.round(pcm16k[i]);
    samples[i] = Math.max(-32768, Math.min(32767, v));
  }

  const ring = new Float64Array(N); // ring buffer of the last 2048 samples
  let ringPos = 0;
  const fftOut: Float64Array[] = Array.from({ length: 256 }, () => new Float64Array(HALF + 1));
  let fftPos = 0;
  const spread: Float64Array[] = Array.from({ length: 256 }, () => new Float64Array(HALF + 1));
  let spreadPos = 0;
  let spreadDone = 0;
  const bands = new Map<FrequencyBand, FrequencyPeak[]>();
  const re = new Float64Array(N);
  const im = new Float64Array(N);

  const doFft = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      ring[ringPos] = samples[i];
      ringPos = (ringPos + 1) % N;
    }
    for (let i = 0; i < N; i++) {
      re[i] = ring[(ringPos + i) % N] * HANN[i];
      im[i] = 0;
    }
    fft2048(re, im);
    const out = fftOut[pyMod(fftPos, 256)];
    fftPos++;
    for (let i = 0; i <= HALF; i++) out[i] = Math.max(1e-10, (re[i] * re[i] + im[i] * im[i]) / (1 << 17));
  };

  const doSpread = () => {
    const origin = fftOut[pyMod(fftPos - 1, 256)];
    const last = spread[pyMod(spreadPos, 256)];
    last.set(origin);
    for (let p = 0; p <= 1022; p++) last[p] = Math.max(last[p], last[p + 1], last[p + 2]);
    const f1 = spread[pyMod(spreadPos - 1, 256)];
    const f3 = spread[pyMod(spreadPos - 3, 256)];
    const f6 = spread[pyMod(spreadPos - 6, 256)];
    for (let p = 0; p <= HALF; p++) {
      const v = last[p];
      if (f1[p] < v) f1[p] = v;
      if (f3[p] < v) f3[p] = v;
      if (f6[p] < v) f6[p] = v;
    }
    spreadPos++;
    spreadDone++;
  };

  const NEIGHBOURS = [-10, -7, -4, -3, 1, 2, 5, 8];
  const OTHER = [-53, -45, 165, 172, 179, 186, 193, 200, 214, 221, 228, 235, 242, 249];
  const mag = (v: number) => Math.log(Math.max(1 / 64, v)) * 1477.3 + 6144;

  const doRecognize = () => {
    const m46 = fftOut[pyMod(fftPos - 46, 256)];
    const m49 = spread[pyMod(spreadPos - 49, 256)];
    for (let bin = 10; bin <= 1014; bin++) {
      const v = m46[bin];
      if (!(v >= 1 / 64 && v >= m49[bin - 1])) continue;
      let maxN = 0;
      for (const o of NEIGHBOURS) maxN = Math.max(maxN, m49[bin + o]);
      if (!(v > maxN)) continue;
      let maxOther = maxN;
      for (const o of OTHER) maxOther = Math.max(maxOther, spread[pyMod(spreadPos + o, 256)][bin - 1]);
      if (!(v > maxOther)) continue;
      const fftNumber = spreadDone - 46;
      const pm = mag(v);
      const before = mag(m46[bin - 1]);
      const after = mag(m46[bin + 1]);
      const var1 = pm * 2 - before - after;
      if (!(var1 > 0)) continue;
      const var2 = ((after - before) * 32) / var1;
      const corrected = Math.trunc(bin * 64 + var2);
      const hz = corrected * (SHAZAM_SAMPLE_RATE / 2 / 1024 / 64);
      let band: FrequencyBand;
      if (hz < 250) continue;
      else if (hz < 520) band = FrequencyBand._250_520;
      else if (hz < 1450) band = FrequencyBand._520_1450;
      else if (hz < 3500) band = FrequencyBand._1450_3500;
      else if (hz <= 5500) band = FrequencyBand._3500_5500;
      else continue;
      const list = bands.get(band) || [];
      list.push({ fftPassNumber: fftNumber, peakMagnitude: Math.trunc(pm) & 0xffff, correctedPeakFrequencyBin: corrected & 0xffff });
      bands.set(band, list);
    }
  };

  for (let i = 0; i + 128 <= samples.length; i += 128) {
    doFft(i, i + 128);
    doSpread();
    if (spreadDone >= 46) doRecognize();
  }
  return { sampleRateHz: SHAZAM_SAMPLE_RATE, numberSamples: samples.length, bands };
}

/* ---------------------------------------- Encoding ----------------------------------------- */

let CRC_TABLE: Uint32Array | null = null;
export function crc32(bytes: Uint8Array): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const n = (B64.indexOf(clean[i]) << 18) | (B64.indexOf(clean[i + 1]) << 12) | ((B64.indexOf(clean[i + 2] || 'A') & 63) << 6) | (B64.indexOf(clean[i + 3] || 'A') & 63);
    if (o < out.length) out[o++] = (n >> 16) & 0xff;
    if (o < out.length) out[o++] = (n >> 8) & 0xff;
    if (o < out.length) out[o++] = n & 0xff;
  }
  return out;
}

/** The binary signature message Shazam expects. */
export function encodeSignature(sig: DecodedSignature): Uint8Array {
  const contents: number[] = [];
  const u32 = (arr: number[], v: number) => arr.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  const u16 = (arr: number[], v: number) => arr.push(v & 0xff, (v >>> 8) & 0xff);
  const ordered = [...sig.bands.entries()].sort((a, b) => a[0] - b[0]);
  for (const [band, peaks] of ordered) {
    const buf: number[] = [];
    let pass = 0;
    for (const p of peaks) {
      if (p.fftPassNumber < pass) throw new Error('Shazam signature peaks are out of order');
      if (p.fftPassNumber - pass >= 0xff) {
        buf.push(0xff);
        u32(buf, p.fftPassNumber);
        pass = p.fftPassNumber;
      }
      buf.push(p.fftPassNumber - pass);
      u16(buf, p.peakMagnitude);
      u16(buf, p.correctedPeakFrequencyBin);
      pass = p.fftPassNumber;
    }
    u32(contents, 0x60030040 + band);
    u32(contents, buf.length);
    contents.push(...buf);
    while (contents.length % 4) contents.push(0);
  }
  const header: number[] = [];
  const sizeMinusHeader = contents.length + 8;
  u32(header, 0xcafe2580);
  u32(header, 0); // crc, filled below
  u32(header, sizeMinusHeader);
  u32(header, 0x94119c00);
  u32(header, 0);
  u32(header, 0);
  u32(header, 0);
  u32(header, (SAMPLE_RATE_IDS[sig.sampleRateHz] || 3) << 27);
  u32(header, 0);
  u32(header, 0);
  u32(header, Math.round(sig.numberSamples + sig.sampleRateHz * 0.24));
  u32(header, (15 << 19) + 0x40000);
  const tail: number[] = [];
  u32(tail, 0x40000000);
  u32(tail, sizeMinusHeader);
  const bytes = new Uint8Array(header.length + tail.length + contents.length);
  bytes.set(header, 0);
  bytes.set(tail, header.length);
  bytes.set(contents, header.length + tail.length);
  const crc = crc32(bytes.subarray(8));
  new DataView(bytes.buffer).setUint32(4, crc, true);
  return bytes;
}

export function encodeSignatureUri(sig: DecodedSignature): string {
  return SIG_DATA_URI_PREFIX + bytesToBase64(encodeSignature(sig));
}

/** Parse a signature data URI / message back into peaks (used by tests and for sanity checks). */
export function decodeSignature(uriOrBytes: string | Uint8Array): DecodedSignature {
  const bytes = typeof uriOrBytes === 'string' ? base64ToBytes(uriOrBytes.replace(SIG_DATA_URI_PREFIX, '')) : uriOrBytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0xcafe2580) throw new Error('Not a Shazam signature');
  const rateId = view.getUint32(28, true) >>> 27;
  const sampleRateHz = Number(Object.keys(SAMPLE_RATE_IDS).find((k) => SAMPLE_RATE_IDS[Number(k)] === rateId)) || 16000;
  const numberSamples = Math.round(view.getUint32(40, true) - sampleRateHz * 0.24);
  const bands = new Map<FrequencyBand, FrequencyPeak[]>();
  let off = 56;
  while (off + 8 <= bytes.length) {
    const band = view.getInt32(off, true) - 0x60030040;
    const size = view.getInt32(off + 4, true);
    off += 8;
    const end = off + size;
    const peaks: FrequencyPeak[] = [];
    let pass = 0;
    let p = off;
    while (p < end) {
      const step = bytes[p++];
      if (step === 0xff) {
        pass = view.getUint32(p, true);
        p += 4;
        continue;
      }
      pass += step;
      peaks.push({ fftPassNumber: pass, peakMagnitude: view.getUint16(p, true), correctedPeakFrequencyBin: view.getUint16(p + 2, true) });
      p += 4;
    }
    bands.set(band as FrequencyBand, peaks);
    off = end + ((4 - (size % 4)) % 4);
  }
  return { sampleRateHz, numberSamples, bands };
}

export function signatureCrcOk(uri: string): boolean {
  const bytes = base64ToBytes(uri.replace(SIG_DATA_URI_PREFIX, ''));
  if (bytes.length < 56) return false;
  return new DataView(bytes.buffer).getUint32(4, true) === crc32(bytes.subarray(8));
}

/* ----------------------------------- Audio preparation ------------------------------------- */

/** Mix channels to mono and resample to 16 kHz (linear interpolation; Shazam's bands stop at 5.5 kHz). */
export function toMono16k(channels: ArrayLike<number>[], sampleRate: number, opts: { speed?: number; startSec?: number; durationSec?: number } = {}): Float32Array {
  if (channels.length === 0 || channels[0].length === 0) return new Float32Array(0);
  // `speed` undoes a sped-up (speed > 1) or slowed (< 1) edit: the audio is read as if it had been
  // recorded at sampleRate / speed, which shifts pitch and tempo back together (nightcore-style edits).
  const speed = opts.speed && opts.speed > 0 ? opts.speed : 1;
  const srcRate = sampleRate / speed;
  const len = channels[0].length;
  const startIdx = Math.max(0, Math.floor((opts.startSec || 0) * sampleRate));
  const endIdx = opts.durationSec ? Math.min(len, startIdx + Math.ceil((opts.durationSec * sampleRate) / speed)) : len;
  const outLen = Math.max(0, Math.floor(((endIdx - startIdx) * SHAZAM_SAMPLE_RATE) / srcRate));
  const out = new Float32Array(outLen);
  const ratio = srcRate / SHAZAM_SAMPLE_RATE;
  // a crude box low-pass when downsampling a lot (keeps aliasing out of the 3.5-5.5 kHz band)
  const box = Math.max(1, Math.floor(ratio));
  const nCh = channels.length;
  for (let i = 0; i < outLen; i++) {
    const pos = startIdx + i * ratio;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    let acc = 0;
    for (let c = 0; c < nCh; c++) {
      const ch = channels[c];
      if (box > 1) {
        let s = 0;
        let n = 0;
        for (let k = 0; k < box && i0 + k < endIdx; k++) {
          s += ch[i0 + k];
          n++;
        }
        acc += n ? s / n : 0;
      } else {
        const a = ch[i0] ?? 0;
        const b = i0 + 1 < endIdx ? ch[i0 + 1] : a;
        acc += a + (b - a) * frac;
      }
    }
    out[i] = acc / nCh;
  }
  return out;
}

export interface ShazamSample {
  /** data:audio/vnd.shazam.sig;base64,… */
  uri: string;
  /** Length of the fingerprinted audio in ms (what Shazam calls samplems). */
  samplems: number;
  /** Where in the upload this sample starts (seconds). */
  atSec: number;
  /** Speed correction applied (1 = as uploaded). */
  speed: number;
}

/** Where to take samples from: a few points spread over the song (skipping a quiet intro / outro). */
export function sampleOffsets(durationSec: number, count = 3, sampleSec = 12): number[] {
  if (!(durationSec > 0)) return [];
  if (durationSec <= sampleSec + 1) return [0];
  const usable = durationSec - sampleSec;
  if (count <= 1) return [Math.max(0, Math.min(usable, durationSec * 0.3))];
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const at = usable * (0.18 + (0.62 * i) / (count - 1));
    out.push(Math.round(Math.max(0, Math.min(usable, at)) * 10) / 10);
  }
  return out.filter((v, i, all) => all.indexOf(v) === i);
}

/** Speed corrections tried after the as-is samples: undo common sped-up and slowed edits. */
// Each guess also catches edits within about ±4 % of it (Shazam reports the remaining skew, which
// gives the exact speed), so five guesses cover common sped-up (1.05-1.4×) and slowed (0.8-0.9×) edits.
export const EDIT_SPEEDS = [1.25, 1.15, 1.35, 1.08, 0.85];

/** Which samples to make: `points` as uploaded, then one per edit speed from the middle of the song. */
export function shazamSamplePlan(durationSec: number, opts: { points?: number; sampleSec?: number; speeds?: number[] } = {}): Array<{ atSec: number; speed: number }> {
  const sampleSec = opts.sampleSec ?? 12;
  const plan = sampleOffsets(durationSec, opts.points ?? 3, sampleSec).map((atSec) => ({ atSec, speed: 1 }));
  const mid = sampleOffsets(durationSec, 1, sampleSec * 1.4)[0] ?? 0;
  for (const speed of opts.speeds ?? EDIT_SPEEDS) plan.push({ atSec: mid, speed });
  return plan;
}

/** One signature (null for silence / too short). */
export function makeShazamSample(channels: ArrayLike<number>[], sampleRate: number, atSec: number, speed: number, sampleSec = 12): ShazamSample | null {
  const pcm = toMono16k(channels, sampleRate, { startSec: atSec, durationSec: sampleSec, speed });
  if (pcm.length < SHAZAM_SAMPLE_RATE * 3) return null;
  const sig = generateSignature(pcm, { isFloat: true });
  const peaks = [...sig.bands.values()].reduce((n, l) => n + l.length, 0);
  if (peaks < 20) return null; // silence
  return { uri: encodeSignatureUri(sig), samplems: Math.round((sig.numberSamples / SHAZAM_SAMPLE_RATE) * 1000), atSec, speed };
}

/**
 * Signatures for Shazam from decoded audio: `points` samples as uploaded, plus one sample per
 * edit speed in `speeds` (from the middle of the song) for sped-up / slowed edits.
 */
export function buildShazamSamples(
  channels: ArrayLike<number>[],
  sampleRate: number,
  opts: { points?: number; sampleSec?: number; speeds?: number[] } = {}
): ShazamSample[] {
  const durationSec = channels.length ? channels[0].length / sampleRate : 0;
  const out: ShazamSample[] = [];
  for (const p of shazamSamplePlan(durationSec, opts)) {
    const s = makeShazamSample(channels, sampleRate, p.atSec, p.speed, opts.sampleSec ?? 12);
    if (s) out.push(s);
  }
  return out;
}
