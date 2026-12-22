/**
 * Vocal focus (Dec 2026): a vocals-forward copy of the upload for the speech models, made in the
 * browser with no model download.
 *
 * Why: on the user's example clip (a sped-up Euro-dance chorus) Whisper heard NOTHING on the full
 * mix ("🎶") - the beat and pads drown the voice. A Demucs vocal stem fixes that, but cannot run in
 * a phone browser. Three cheap cues get most of the way:
 *   1. Centre: lead vocals are mixed to the middle, so a time-frequency bin whose left and right
 *      channels are nearly identical is kept and a wide (stereo) bin is dropped.
 *   2. Band: only 150 Hz - 6 kHz (the voice's body and consonants).
 *   3. Sustained-sound suppression: each frequency's typical (median) level over the song is taken
 *      off, so held pads / bass that sit in the centre too fade, while the voice, which moves,
 *      stays.
 * With it, faster-whisper small heard 62 words of the clip (was 0) and medium 55; after alignment
 * to the official lyrics both vote word times (scripts/sync-eval/lyricAccuracyEval.ts).
 *
 * Pure (Float32Array in, Float32Array out), deterministic, ~O(n log n): a 3-minute stereo song is
 * one STFT pass (+ a strided pass for the medians).
 */
import { makeFft } from './audioRefine';

export interface VocalFocusOptions {
  lowHz?: number;
  highHz?: number;
  /** Output sample rate (default 16 kHz, what the speech models use). */
  outRate?: number;
  /** How hard sustained sounds are taken off (1 = the median level; default 1). */
  sustainCut?: number;
}

export interface VocalFocusResult {
  samples: Float32Array;
  sampleRate: number;
  /** 0..1: share of the vocal-band energy that sat in the centre (low on a mono-ish / very wide mix). */
  centreShare: number;
  stereo: boolean;
}

const nextPow2 = (n: number) => 2 ** Math.round(Math.log2(Math.max(64, n)));

/** Halve the rate with a [1 3 3 1]/8 low-pass (the voice band ends far below the new Nyquist). */
function halfRate(x: Float32Array): Float32Array {
  const n = Math.floor(x.length / 2);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const k = 2 * i;
    const a = x[k - 1] ?? x[k];
    const d = x[k + 2] ?? x[k + 1] ?? x[k];
    y[i] = (a + 3 * x[k] + 3 * (x[k + 1] ?? x[k]) + d) / 8;
  }
  return y;
}

export function vocalFocus(channels0: Float32Array[], sampleRate0: number, opts: VocalFocusOptions = {}): VocalFocusResult {
  // 44.1 / 48 kHz -> 22 / 24 kHz first: half the work, nothing lost below 6 kHz (phones stay responsive)
  const halve = sampleRate0 >= 32000;
  const channels = halve ? channels0.map(halfRate) : channels0;
  const sampleRate = halve ? sampleRate0 / 2 : sampleRate0;
  const outRate = opts.outRate ?? 16000;
  const lowHz = opts.lowHz ?? 150;
  const highHz = Math.min(opts.highHz ?? 6000, sampleRate / 2 - 1);
  const cut = opts.sustainCut ?? 1;
  const L = channels[0] || new Float32Array(0);
  const R = channels.length > 1 && channels[1].length === L.length ? channels[1] : null;
  const n = L.length;
  const N = nextPow2(sampleRate * 0.0464); // 1024 at 22 / 24 kHz (46 ms)
  const H = N / 4;
  const bins = N / 2 + 1;
  const fft = makeFft(N);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const binHz = sampleRate / N;
  const band = new Float64Array(bins);
  for (let k = 0; k < bins; k++) {
    const f = k * binHz;
    // soft edges (one octave below / a third above)
    band[k] = f < lowHz ? Math.max(0, (f - lowHz / 2) / (lowHz / 2)) : f > highHz ? Math.max(0, 1 - (f - highHz) / (highHz / 3)) : 1;
  }
  const frames = n > N ? Math.floor((n - N) / H) + 1 : 0;
  const empty: VocalFocusResult = { samples: new Float32Array(Math.round((n / sampleRate) * outRate)), sampleRate: outRate, centreShare: 0, stereo: Boolean(R) };
  if (!frames) return empty;

  const lr = new Float64Array(N);
  const li = new Float64Array(N);
  const rr = new Float64Array(N);
  const ri = new Float64Array(N);
  const spectrum = (f: number) => {
    const off = f * H;
    for (let i = 0; i < N; i++) {
      lr[i] = L[off + i] * win[i];
      li[i] = 0;
      if (R) {
        rr[i] = R[off + i] * win[i];
        ri[i] = 0;
      }
    }
    fft(lr, li);
    if (R) fft(rr, ri);
  };

  // pass 1 (strided): median centre magnitude per bin = the song's sustained level there
  const stride = Math.max(1, Math.floor(frames / 400));
  const samplesPerBin: number[][] = Array.from({ length: bins }, () => []);
  for (let f = 0; f < frames; f += stride) {
    spectrum(f);
    for (let k = 0; k < bins; k++) {
      const mr = R ? (lr[k] + rr[k]) / 2 : lr[k];
      const mi = R ? (li[k] + ri[k]) / 2 : li[k];
      samplesPerBin[k].push(Math.hypot(mr, mi));
    }
  }
  const median = new Float64Array(bins);
  for (let k = 0; k < bins; k++) {
    const a = samplesPerBin[k].sort((x, y) => x - y);
    median[k] = a.length ? a[Math.floor(a.length / 2)] : 0;
  }

  // pass 2: mask, inverse, overlap-add
  const out = new Float64Array(n + N);
  const wsum = new Float64Array(n + N);
  const yr = new Float64Array(N);
  const yi = new Float64Array(N);
  let centreE = 0;
  let totalE = 0;
  for (let f = 0; f < frames; f++) {
    spectrum(f);
    yr.fill(0);
    yi.fill(0);
    for (let k = 0; k < bins; k++) {
      if (band[k] <= 0) continue;
      let mr: number;
      let mi: number;
      let centre = 1;
      if (R) {
        mr = (lr[k] + rr[k]) / 2;
        mi = (li[k] + ri[k]) / 2;
        const pl = lr[k] * lr[k] + li[k] * li[k];
        const pr = rr[k] * rr[k] + ri[k] * ri[k];
        // |2 L R*| / (|L|^2 + |R|^2): 1 when both channels carry the same thing (centre)
        const cr = lr[k] * rr[k] + li[k] * ri[k];
        const ci = li[k] * rr[k] - lr[k] * ri[k];
        const sim = (2 * Math.hypot(cr, ci)) / (pl + pr + 1e-12);
        const c = Math.min(1, Math.max(0, (sim - 0.6) / 0.35));
        centre = c * c;
        totalE += pl + pr;
        centreE += (pl + pr) * centre;
      } else {
        mr = lr[k];
        mi = li[k];
      }
      const mag = Math.hypot(mr, mi);
      const keep = mag > 0 ? Math.max(0, mag - cut * median[k]) / mag : 0;
      const g = centre * band[k] * keep;
      yr[k] = mr * g;
      yi[k] = mi * g;
      if (k > 0 && k < N / 2) {
        yr[N - k] = yr[k];
        yi[N - k] = -yi[k];
      }
    }
    // inverse FFT via conjugation: ifft(X) = conj(fft(conj(X))) / N
    for (let i = 0; i < N; i++) yi[i] = -yi[i];
    fft(yr, yi);
    const off = f * H;
    for (let i = 0; i < N; i++) {
      out[off + i] += (yr[i] / N) * win[i];
      wsum[off + i] += win[i] * win[i];
    }
  }
  // resample to outRate (the signal is band-limited below 6 kHz: linear interpolation is enough)
  const m = Math.round((n / sampleRate) * outRate);
  const res = new Float32Array(m);
  let peak = 0;
  for (let i = 0; i < m; i++) {
    const x = (i * sampleRate) / outRate;
    const i0 = Math.floor(x);
    const fr = x - i0;
    const a = wsum[i0] > 1e-3 ? out[i0] / wsum[i0] : 0;
    const b = i0 + 1 < n && wsum[i0 + 1] > 1e-3 ? out[i0 + 1] / wsum[i0 + 1] : a;
    const v = a + (b - a) * fr;
    res[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  if (peak > 0) for (let i = 0; i < m; i++) res[i] = (res[i] / peak) * 0.9;
  return { samples: res, sampleRate: outRate, centreShare: totalE > 0 ? centreE / totalE : 0, stereo: Boolean(R) };
}

/** 16-bit PCM mono WAV bytes. */
export function encodeMonoWav(samples: Float32Array, sampleRate: number): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), true);
  return new Uint8Array(buf);
}
