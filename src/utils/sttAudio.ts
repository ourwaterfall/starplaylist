/**
 * Audio for the Whisper services (2026-12-26): mono 16 kHz, band-passed to the voice
 * (~100 Hz - 7.8 kHz, the top just under 16 kHz's Nyquist) and loudness-normalized, so a quiet or
 * bass-heavy mix reaches Whisper at a level it hears well. No dependencies: WebAudio resamples
 * (browser only), the filters and the gain are pure and tested.
 */
import { encodeMonoWav } from './vocalFocus.ts';

export const STT_RATE = 16000;

/** One RBJ biquad (Butterworth Q) run over the samples in place. */
function biquad(x: Float32Array, rate: number, type: 'highpass' | 'lowpass', freq: number, q = Math.SQRT1_2): void {
  const w0 = (2 * Math.PI * Math.min(freq, rate * 0.49)) / rate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0: number, b1: number, b2: number;
  if (type === 'lowpass') {
    b0 = (1 - cos) / 2;
    b1 = 1 - cos;
    b2 = (1 - cos) / 2;
  } else {
    b0 = (1 + cos) / 2;
    b1 = -(1 + cos);
    b2 = (1 + cos) / 2;
  }
  const a0 = 1 + alpha;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i];
    const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    x[i] = y0;
  }
}

/**
 * Band-pass (two high-pass + two low-pass stages, 24 dB/oct) then gain to `targetDb` RMS
 * (measured on the louder half of 50 ms frames, so silence doesn't count), peak kept under 0.97.
 * Returns a new array; the input is not changed.
 */
export function preprocessVoiceBand(samples: Float32Array, rate = STT_RATE, opts: { lowHz?: number; highHz?: number; targetDb?: number } = {}): Float32Array {
  const x = new Float32Array(samples);
  const low = opts.lowHz ?? 100;
  const high = opts.highHz ?? 7800;
  biquad(x, rate, 'highpass', low);
  biquad(x, rate, 'highpass', low);
  biquad(x, rate, 'lowpass', high);
  biquad(x, rate, 'lowpass', high);
  const frame = Math.max(1, Math.round(rate * 0.05));
  const energies: number[] = [];
  for (let i = 0; i < x.length; i += frame) {
    let s = 0;
    const end = Math.min(x.length, i + frame);
    for (let k = i; k < end; k++) s += x[k] * x[k];
    energies.push(s / Math.max(1, end - i));
  }
  energies.sort((a, b) => b - a);
  const loud = energies.slice(0, Math.max(1, Math.ceil(energies.length / 2)));
  const rms = Math.sqrt(loud.reduce((a, b) => a + b, 0) / loud.length);
  if (!(rms > 1e-6)) return x;
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  const target = Math.pow(10, (opts.targetDb ?? -20) / 20);
  const gain = Math.min(target / rms, 0.97 / Math.max(1e-6, peak), 30);
  for (let i = 0; i < x.length; i++) x[i] *= gain;
  return x;
}

/** A window of the decoded song as a Whisper-ready 16 kHz mono WAV (browser: OfflineAudioContext). */
export async function sttWindowWav(decoded: AudioBuffer, startSec: number, endSec: number): Promise<Blob> {
  const s = Math.max(0, Math.min(decoded.duration - 0.05, startSec));
  const e = Math.max(s + 0.05, Math.min(decoded.duration, endSec));
  const frames = Math.max(1, Math.ceil((e - s) * STT_RATE));
  const offline = new OfflineAudioContext(1, frames, STT_RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start(0, s, e - s);
  const rendered = await offline.startRendering();
  const voiced = preprocessVoiceBand(rendered.getChannelData(0), STT_RATE);
  return new Blob([encodeMonoWav(voiced, STT_RATE)], { type: 'audio/wav' });
}
